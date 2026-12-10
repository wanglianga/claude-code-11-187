// 轻量外部 store（useSyncExternalStore）+ 全部应用动作。
// 已确认的种子方案在 IndexedDB 中保持锁定快照；编辑只改内存工作副本，
// 只有显式“保存报价并确认”才把方案（含报价快照）写入 IndexedDB。

import { useSyncExternalStore } from 'react';
import {
  buildDefaultConfig,
  computeQuote,
  evaluateConfig,
  makeQuoteNo,
  type Bootstrap,
  type Catalog,
  type CatalogMeta,
  type Plan,
  type Product,
  type SystemConfig,
  unifyPanelLines,
  withReplacement,
} from '../domain/core';
import {
  loadBootstrap,
  loadCatalog,
  loadMeta,
  persistPlan,
  seedPlansIfNeeded,
} from '../data/api';
import { login as accountLogin, loadSession, logout as accountLogout, type Session } from '../data/accounts';
import { kvGet, kvSet } from '../data/db';
import { metrics, netLog } from '../metrics';

export type Stage = 'booting' | 'login' | 'ready' | 'error';

export type PickerTarget =
  | { kind: 'panel-line'; lineId: string }
  | { kind: 'inverter' }
  | { kind: 'battery' };

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'err' | 'info';
}

export interface State {
  stage: Stage;
  bootError: string | null;
  session: Session | null;
  bootstrap: Bootstrap | null;
  meta: CatalogMeta | null;
  catalog: Catalog | null;
  catalogVersion: number;
  catalogFrom: 'network' | 'idb' | null;
  catalogLoading: boolean;
  plans: Plan[];
  currentPlanId: string | null;
  picker: { target: PickerTarget } | null;
  planDrawerOpen: boolean;
  metricsOpen: boolean;
  newPlanOpen: boolean;
  online: boolean;
  updateAvailable: number | null;
  toasts: Toast[];
  coldRecorded: boolean;
  bootMs: number | null;
}

const initialState: State = {
  stage: 'booting',
  bootError: null,
  session: null,
  bootstrap: null,
  meta: null,
  catalog: null,
  catalogVersion: 1,
  catalogFrom: null,
  catalogLoading: false,
  plans: [],
  currentPlanId: null,
  picker: null,
  planDrawerOpen: false,
  metricsOpen: false,
  newPlanOpen: false,
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  updateAvailable: null,
  toasts: [],
  coldRecorded: false,
  bootMs: null,
};

class AppStore {
  state: State = initialState;
  private listeners = new Set<() => void>();
  private toastSeq = 0;

  getState = (): State => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  toast(text: string, tone: Toast['tone'] = 'info', ttl = 3200): void {
    const id = ++this.toastSeq;
    this.set({ toasts: [...this.state.toasts, { id, text, tone }] });
    window.setTimeout(() => this.dismissToast(id), ttl);
  }

  dismissToast(id: number): void {
    this.set({ toasts: this.state.toasts.filter((t) => t.id !== id) });
  }
}

export const store = new AppStore();

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.state),
    () => selector(store.state),
  );
}

/** 当前方案对象（引用稳定，除非 plans 被替换）。 */
export function useCurrentPlan(): Plan | null {
  const id = useStore((s) => s.currentPlanId);
  const plans = useStore((s) => s.plans);
  return plans.find((p) => p.id === id) ?? null;
}

/** 替换/切换计时桥：由动作写入起点，由结果面板 layout effect 读取并上报。 */
export const perfBridge = {
  replaceStart: 0,
  replaceContext: '' as string,
  switchStart: 0,
};

/* ----------------------------- 启动 ----------------------------- */

let initStarted = false;

export async function initApp(): Promise<void> {
  if (initStarted) return;
  initStarted = true;
  metrics.hydrate().catch(() => undefined);

  window.addEventListener('online', () => store.set({ online: true }));
  window.addEventListener('offline', () => {
    store.set({ online: false });
    store.toast('网络已断开：可继续核对本机已缓存的方案与目录', 'info', 4200);
  });

  const bootT0 = performance.now();
  try {
    const [{ bootstrap, from: bootFrom }, meta] = await Promise.all([
      loadBootstrap(),
      loadMeta().catch(() => null),
    ]);
    const plans = await seedPlansIfNeeded(bootstrap.plans);
    const session = loadSession();
    const savedVersion = (await kvGet<number>('activeCatalogVersion').catch(() => undefined)) ?? 1;

    store.set({
      bootstrap,
      meta,
      plans,
      session,
      catalogVersion: savedVersion,
      stage: session ? 'ready' : 'login',
      currentPlanId: plans[0]?.id ?? null,
      updateAvailable: meta && meta.latestVersion > savedVersion ? meta.latestVersion : null,
      bootMs: Math.round(performance.now() - bootT0),
    });
    metrics.add('boot-data', {
      bootstrapFrom: bootFrom,
      planCount: plans.length,
      bootLoadMs: store.state.bootMs,
      sessionRestored: !!session,
    }, { durationMs: store.state.bootMs ?? undefined, attachRequests: true });

    void ensureCatalog(savedVersion);
  } catch (err) {
    store.set({ stage: 'error', bootError: err instanceof Error ? err.message : String(err) });
  }
}

export async function ensureCatalog(version: number = store.state.catalogVersion): Promise<Catalog> {
  const st = store.state;
  if (st.catalog && st.catalog.version === version) return st.catalog;
  store.set({ catalogLoading: true });
  try {
    const meta = st.meta;
    const ver = meta?.versions.find((v) => v.version === version);
    const file = ver?.file ?? `catalog-v${version}.pack.json`;
    const { catalog, from } = await loadCatalog(version, file);
    store.set({ catalog, catalogVersion: version, catalogFrom: from, catalogLoading: false });
    return catalog;
  } catch (err) {
    store.set({ catalogLoading: false });
    store.toast(`目录加载失败：${err instanceof Error ? err.message : String(err)}（将使用本机缓存）`, 'err', 5000);
    // 尝试回退任意已缓存版本
    const fallback = await loadCatalog(version, `catalog-v${version}.pack.json`, false).catch(() => null);
    if (fallback) {
      store.set({ catalog: fallback.catalog, catalogVersion: version, catalogFrom: fallback.from });
      return fallback.catalog;
    }
    throw err;
  }
}

/* ----------------------------- 登录 ----------------------------- */

export function signIn(loginId: string, password: string): boolean {
  const session = accountLogin(loginId, password);
  if (!session) {
    store.toast('账号或密码不正确（演示账号见 README / 登录页提示）', 'err');
    return false;
  }
  const firstId = store.state.currentPlanId ?? store.state.plans[0]?.id ?? null;
  store.set({ session, stage: 'ready', currentPlanId: firstId });
  metrics.add('login', { login: session.login, name: session.name });
  if (!store.state.catalog) void ensureCatalog();
  return true;
}

export function signOut(): void {
  accountLogout();
  store.set({ session: null, stage: 'login', picker: null, planDrawerOpen: false, metricsOpen: false, newPlanOpen: false });
}

/* ----------------------------- 方案切换 ----------------------------- */

export function selectPlan(id: string): void {
  if (id === store.state.currentPlanId) {
    store.set({ planDrawerOpen: false });
    return;
  }
  perfBridge.switchStart = performance.now();
  store.set({ currentPlanId: id, planDrawerOpen: false, picker: null });
}

export function setPlanDrawerOpen(open: boolean): void {
  store.set({ planDrawerOpen: open });
}

export function setMetricsOpen(open: boolean): void {
  store.set({ metricsOpen: open });
}

export function setNewPlanOpen(open: boolean): void {
  store.set({ newPlanOpen: open });
}

/* ----------------------------- 新建 / 复制方案 ----------------------------- */

export async function createPlan(roofId: string): Promise<Plan | null> {
  const roof = store.state.bootstrap?.roofs.find((r) => r.id === roofId);
  if (!roof || !store.state.bootstrap) return null;
  const catalog = store.state.catalog ?? (await ensureCatalog(store.state.catalogVersion));
  const config = buildDefaultConfig(roof, catalog, store.state.bootstrap.rules);
  const now = new Date().toISOString();
  const seq = store.state.plans.length + 1;
  const plan: Plan = {
    id: `U-${Date.now().toString(36)}-${seq}`,
    planNo: `USR-${Date.now().toString(36).toUpperCase()}`,
    name: `${roof.name} 新配置`,
    customer: '现场客户',
    roofId,
    catalogVersion: catalog.version,
    status: 'draft',
    source: 'user',
    createdAt: now,
    updatedAt: now,
    note: '由安装员在现场配置台新建。',
    config,
    quote: null,
    capacity: evaluateConfig(config, roof, catalog, store.state.bootstrap.rules).capacity,
  };
  await persistPlan(plan).catch(() => undefined);
  store.set({
    plans: [plan, ...store.state.plans],
    currentPlanId: plan.id,
    newPlanOpen: false,
    picker: null,
  });
  store.toast(`已在 ${roof.name} 上创建新方案，可替换设备并查看兼容结果`, 'ok');
  metrics.add('plan-switch', { action: 'create', planId: plan.id, roofId });
  return plan;
}

export function duplicateCurrentPlan(): void {
  const plan = store.state.plans.find((p) => p.id === store.state.currentPlanId);
  if (!plan || !store.state.bootstrap) return;
  const roof = store.state.bootstrap.roofs.find((r) => r.id === plan.roofId);
  if (!roof) return;
  const now = new Date().toISOString();
  const copy: Plan = {
    ...structuredClone(plan),
    id: `U-${Date.now().toString(36)}`,
    planNo: `USR-${Date.now().toString(36).toUpperCase()}`,
    name: `${plan.name} · 副本`,
    status: 'draft',
    source: 'user',
    createdAt: now,
    updatedAt: now,
    quote: null,
    note: `复制自已确认方案 ${plan.planNo}（目录 v${plan.catalogVersion} 锁定快照保留在原方案）。`,
  };
  void persistPlan(copy).catch(() => undefined);
  perfBridge.switchStart = performance.now();
  store.set({ plans: [copy, ...store.state.plans], currentPlanId: copy.id, planDrawerOpen: false });
  store.toast('已复制为可编辑草稿；原已确认方案的报价快照保持不变', 'ok', 4200);
}

/* ----------------------------- 设备替换 / 布局拖动 ----------------------------- */

export function openPicker(target: PickerTarget): void {
  store.set({ picker: { target } });
}

export function closePicker(): void {
  store.set({ picker: null });
}

function updateCurrentPlan(mutate: (p: Plan) => Plan): Plan | null {
  const st = store.state;
  const idx = st.plans.findIndex((p) => p.id === st.currentPlanId);
  if (idx < 0) return null;
  const next = mutate(st.plans[idx]);
  const plans = st.plans.slice();
  plans[idx] = next;
  store.set({ plans });
  return next;
}

/** 选中候选型号：更新配置；兼容结果与报价由面板在渲染后计时上报。 */
export function replaceDevice(product: Product): void {
  const st = store.state;
  const plan = st.plans.find((p) => p.id === st.currentPlanId);
  const roof = st.bootstrap?.roofs.find((r) => r.id === plan?.roofId);
  const catalog = st.catalog;
  const target = st.picker?.target;
  if (!plan || !roof || !catalog || !target || !st.bootstrap) return;

  perfBridge.replaceStart = performance.now();
  perfBridge.replaceContext = `${target.kind}:${product.code}`;

  updateCurrentPlan((p) => ({
    ...p,
    config: withReplacement(p.config, target, product, roof, catalog),
    updatedAt: new Date().toISOString(),
  }));
  store.set({ picker: null });
}

/** 一键把所有光伏串统一为指定型号（消除混装错误）。 */
export function unifyAllPanels(code: string): void {
  const st = store.state;
  if (!st.catalog) return;
  perfBridge.replaceStart = performance.now();
  perfBridge.replaceContext = `unify:${code}`;
  updateCurrentPlan((p) => ({ ...p, config: unifyPanelLines(p.config, code), updatedAt: new Date().toISOString() }));
  store.toast('已将所有光伏串统一为同一型号', 'ok');
}

/** 拖动：把某槽位上的面板移动到同区域的空槽位。 */
export function reassignSlot(fromSlotId: string, toSlotId: string): boolean {
  const st = store.state;
  const plan = st.plans.find((p) => p.id === st.currentPlanId);
  const roof = st.bootstrap?.roofs.find((r) => r.id === plan?.roofId);
  if (!plan || !roof) return false;
  const fromSlot = roof.slots.find((s) => s.id === fromSlotId);
  const toSlot = roof.slots.find((s) => s.id === toSlotId);
  if (!fromSlot || !toSlot) return false;
  if (fromSlot.portNo !== toSlot.portNo) {
    store.toast('只能在同一编号接口的板位区域内拖动', 'err');
    return false;
  }
  const used = new Set(plan.config.panelLines.flatMap((l) => l.slotIds));
  if (used.has(toSlotId) || !used.has(fromSlotId)) return false;
  updateCurrentPlan((p) => ({
    ...p,
    config: {
      ...p.config,
      panelLines: p.config.panelLines.map((l) =>
        l.slotIds.includes(fromSlotId)
          ? { ...l, slotIds: l.slotIds.map((s) => (s === fromSlotId ? toSlotId : s)) }
          : l),
    },
    updatedAt: new Date().toISOString(),
  }));
  return true;
}

/* ----------------------------- 报价保存 ----------------------------- */

export async function saveQuote(): Promise<Plan | null> {
  const st = store.state;
  const plan = st.plans.find((p) => p.id === st.currentPlanId);
  const roof = st.bootstrap?.roofs.find((r) => r.id === plan?.roofId);
  const catalog = st.catalog;
  if (!plan || !roof || !catalog || !st.bootstrap) return null;

  const result = computeQuote(plan.config, roof, catalog, st.bootstrap.rules);
  const quoteNo = makeQuoteNo(plan.id);
  const now = new Date().toISOString();
  const saved: Plan = {
    ...plan,
    status: 'confirmed',
    catalogVersion: catalog.version,
    confirmedAt: now,
    updatedAt: now,
    quote: {
      quoteNo,
      catalogVersion: catalog.version,
      rulesVersion: 1,
      pricedAt: now,
      currency: st.bootstrap.rules.pricing.currency,
      ...result,
    },
    capacity: result.capacity,
  };
  await persistPlan(saved).catch(() => undefined);
  updateCurrentPlan(() => saved);
  metrics.add('quote-save', {
    planId: saved.id,
    planNo: saved.planNo,
    quoteNo,
    catalogVersion: saved.catalogVersion,
    totalFen: result.totalFen,
    equipmentFen: result.equipmentFen,
    kwp: result.capacity.kwp,
    acKw: result.capacity.acKw,
    kwh: result.capacity.kwh,
    itemCount: result.items.length,
  }, { attachRequests: true });
  store.toast(`报价 ${quoteNo} 已保存并确认（锁定目录 v${catalog.version} 与当时价格）`, 'ok', 4600);
  return saved;
}

/* ----------------------------- 目录版本更新 ----------------------------- */

export async function updateCatalog(): Promise<void> {
  const st = store.state;
  if (!st.meta || st.catalogLoading) return;
  const targetVersion = st.meta.latestVersion;
  const ver = st.meta.versions.find((v) => v.version === targetVersion);
  if (!ver) return;
  const t0 = performance.now();
  store.set({ catalogLoading: true });
  try {
    const { catalog } = await loadCatalog(targetVersion, ver.file, true);
    const old = st.catalog;
    const diff = old ? old.diff(catalog) : null;
    await kvSet('activeCatalogVersion', targetVersion).catch(() => undefined);
    store.set({
      catalog,
      catalogVersion: targetVersion,
      catalogFrom: 'network',
      catalogLoading: false,
      updateAvailable: null,
    });
    metrics.add('catalog-update', {
      fromVersion: old?.version ?? st.catalogVersion,
      toVersion: targetVersion,
      ms: Math.round(performance.now() - t0),
      priceChanged: diff?.priceChanged.length ?? 0,
      discontinued: diff?.discontinued.length ?? 0,
      added: diff?.added.length ?? 0,
      samplePriceChanges: diff?.priceChanged.slice(0, 5).map((c) => ({ code: c.code, from: c.fromFen, to: c.toFen })) ?? [],
      successorCode: st.meta.versions.find((v) => v.version === targetVersion)?.changes?.successorCode ?? null,
    }, { durationMs: Math.round(performance.now() - t0), attachRequests: true });
    store.toast(
      `目录已更新到 v${targetVersion}：调价 ${diff?.priceChanged.length ?? 0} 款、停售 ${diff?.discontinued.length ?? 0} 款、新增 ${diff?.added.length ?? 0} 款；旧方案报价快照不变`,
      'ok', 6000,
    );
  } catch (err) {
    store.set({ catalogLoading: false });
    store.toast(`目录更新失败：${err instanceof Error ? err.message : String(err)}`, 'err', 5000);
  }
}

/** 供验证脚本读取的调试/核对接口。 */
export function debugSnapshot() {
  const st = store.state;
  const plan = st.plans.find((p) => p.id === st.currentPlanId) ?? null;
  return {
    stage: st.stage,
    online: st.online,
    catalogVersion: st.catalogVersion,
    catalogFrom: st.catalogFrom,
    catalogLoaded: !!st.catalog,
    planCount: st.plans.length,
    currentPlanId: st.currentPlanId,
    currentPlan: plan ? structuredClone(plan) : null,
    requestCount: netLog.all().length,
  };
}
