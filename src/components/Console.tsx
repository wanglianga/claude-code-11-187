import { useEffect, useMemo, useRef } from 'react';
import TopBar from './TopBar';
import PlanBar from './PlanBar';
import PlanDrawer from './PlanDrawer';
import Picker from './Picker';
import MetricsDrawer from './MetricsDrawer';
import NewPlanDialog from './NewPlanDialog';
import Toasts from './Toasts';
import RoofCard from './RoofCard';
import CompatPanel from './CompatPanel';
import BomPanel from './BomPanel';
import QuotePanel from './QuotePanel';
import { computeQuote, evaluateConfig } from '../domain/core';
import { metrics } from '../metrics';
import { perfBridge, store, useCurrentPlan, useStore } from '../state/store';

export default function Console() {
  const online = useStore((s) => s.online);
  const catalog = useStore((s) => s.catalog);
  const catalogLoading = useStore((s) => s.catalogLoading);
  const rules = useStore((s) => s.bootstrap?.rules);
  const roofs = useStore((s) => s.bootstrap?.roofs ?? []);
  const coldRecorded = useStore((s) => s.coldRecorded);

  const plan = useCurrentPlan();
  const roof = plan ? roofs.find((r) => r.id === plan.roofId) ?? null : null;

  const report = useMemo(
    () => (plan && roof && catalog && rules ? evaluateConfig(plan.config, roof, catalog, rules) : null),
    [plan, roof, catalog, rules],
  );
  const liveQuote = useMemo(
    () => (plan && roof && catalog && rules ? computeQuote(plan.config, roof, catalog, rules) : null),
    [plan, roof, catalog, rules],
  );

  /* 冷开就绪计时：工作区所需数据（引导数据 + 目录索引）与首屏渲染齐备时记录一次。 */
  useEffect(() => {
    if (!plan || !roof || !catalog || !rules || coldRecorded) return;
    const bootT0 = (window as unknown as { __BOOT_T0__?: number }).__BOOT_T0__ ?? performance.now();
    const ms = Math.round(performance.now() - bootT0);
    store.set({ coldRecorded: true });
    metrics.add('cold-start', {
      durationMs: ms,
      planId: plan.id,
      planStatus: plan.status,
      planCount: store.state.plans.length,
      catalogVersion: catalog.version,
      catalogFrom: store.state.catalogFrom,
      catalogProductCount: catalog.products.length,
      online: navigator.onLine,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    }, { durationMs: ms, attachRequests: true });
    if (!navigator.onLine) {
      metrics.add('offline-recheck', {
        durationMs: ms,
        planId: plan.id,
        planCount: store.state.plans.length,
        reason: 'reload-while-offline',
      }, { durationMs: ms, attachRequests: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, roof, catalog, rules]);

  /* 方案切换等待：动作写入 perfBridge.switchStart，切换后首帧效果上报。 */
  const firstPlanRef = useRef(true);
  useEffect(() => {
    if (firstPlanRef.current) {
      firstPlanRef.current = false;
      return;
    }
    if (!perfBridge.switchStart || !plan) return;
    const ms = Math.round(performance.now() - perfBridge.switchStart);
    perfBridge.switchStart = 0;
    metrics.add('plan-switch', {
      planId: plan.id,
      planNo: plan.planNo,
      status: plan.status,
      ok: report?.ok ?? null,
      errorCount: report?.errors.length ?? null,
    }, { durationMs: ms, attachRequests: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id]);

  /* 替换等待：配置变化后（结果/报价已随 React 提交到 DOM）上报点击→呈现耗时。 */
  const resultSig = report
    ? `${report.ok}|${report.errors.map((e) => e.code).join(',')}|${report.warnings.map((e) => e.code).join(',')}|${report.capacity.kwp}|${liveQuote?.totalFen ?? 0}`
    : 'none';
  useEffect(() => {
    if (!perfBridge.replaceStart) return;
    const ms = Math.round(performance.now() - perfBridge.replaceStart);
    const ctx = perfBridge.replaceContext;
    perfBridge.replaceStart = 0;
    metrics.add('replace', {
      context: ctx,
      planId: plan?.id ?? null,
      ok: report?.ok ?? null,
      errorCodes: report?.errors.map((e) => e.code) ?? [],
      warningCodes: report?.warnings.map((e) => e.code) ?? [],
      totalFen: liveQuote?.totalFen ?? null,
      kwp: report?.capacity.kwp ?? null,
    }, { durationMs: ms });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultSig]);

  const displayItems = plan?.status === 'confirmed' && plan.quote ? plan.quote.items : liveQuote?.items ?? [];

  return (
    <>
      <TopBar />
      <PlanBar />

      {!online && (
        <div className="offline-banner" role="status" data-testid="offline-banner">
          <span>📵</span>
          离线模式：目录与 12 份已确认方案来自本机 IndexedDB / Service Worker 缓存，型号、容量、布局与报价快照可完整核对。
        </div>
      )}

      <main className="workspace" data-testid="workspace" data-ready={catalog && report && liveQuote ? 'true' : 'false'}>
        {!catalog || !report || !liveQuote || !plan || !roof ? (
          <section className="card" style={{ gridColumn: '1 / -1', padding: '48px 20px', textAlign: 'center' }} data-testid="catalog-loading">
            <div className="spinner" style={{ margin: '0 auto 16px' }} />
            <div style={{ fontWeight: 800, fontSize: 16 }}>
              {catalogLoading || !catalog ? '正在加载 18,000 款设备目录索引…' : '正在装配方案视图…'}
            </div>
            <p className="small muted" style={{ marginTop: 8 }}>
              紧凑列存包 gzip 约 154 KiB；引导数据（屋顶 + 12 方案）已先行渲染。
            </p>
          </section>
        ) : (
          <>
            <div className="col-left">
              <RoofCard plan={plan} roof={roof} catalog={catalog} />
              <CompatPanel report={report} plan={plan} catalog={catalog} />
            </div>
            <div className="col-right">
              <BomPanel plan={plan} roof={roof} catalog={catalog} items={displayItems} />
              <QuotePanel plan={plan} liveQuote={liveQuote} catalog={catalog} />
            </div>
          </>
        )}
      </main>

      <footer className="footer-note">
        阳工屋顶太阳能配置台 · React 18 + TypeScript + Vite 静态构建 · 数据为确定性生成的演示目录（两版）与 12 份已确认方案
        <br />
        性能目标：冷开可配置 ≤1.5s（4Mbps/100ms）· 替换结果+报价 ≤250ms · 拖动主视图 p95 ≤55ms · 进程树增量 ≤220MiB（验证报告见 reports/）
      </footer>

      <PlanDrawer />
      <Picker />
      <MetricsDrawer />
      <NewPlanDialog />
      <Toasts />
    </>
  );
}
