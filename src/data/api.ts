// 数据访问：静态 JSON 经 trackedFetch 加载，版本化目录与引导数据写入 IndexedDB；
// 网络失败时回退本机缓存，保证现场断网可核对。

import type { Bootstrap, CatalogMeta, CatalogPack } from '../domain/core';
import { Catalog } from '../domain/core';
import { netLog, type RequestRec } from '../metrics';
import { idbGet, idbGetAll, idbPut, kvGet, kvSet } from './db';
import type { Plan } from '../domain/core';

const DATA_BASE = `${import.meta.env.BASE_URL}data/`;

function classify(url: string): RequestRec['kind'] {
  if (url.includes('/data/')) return 'data';
  if (url.includes('/assets/')) return 'asset';
  if (url.includes('/sw.js')) return 'sw';
  if (url.endsWith('.html') || url.endsWith('/')) return 'doc';
  return 'other';
}

export interface FetchResult<T> {
  data: T;
  bytes: number;
  ms: number;
  cached: boolean;
}

/** 带请求日志的 JSON 加载：记录状态、字节、耗时与缓存命中。 */
export async function trackedFetchJson<T>(url: string): Promise<FetchResult<T>> {
  const t0 = performance.now();
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} @ ${url}`);
  const buf = await res.clone().arrayBuffer();
  const ms = performance.now() - t0;
  let cached = false;
  try {
    const entries = performance.getEntriesByName(url) as PerformanceResourceTiming[];
    const e = entries[entries.length - 1];
    if (e && e.transferSize === 0 && e.decodedBodySize > 0) cached = true;
  } catch {
    /* ResourceTiming 不可用时忽略 */
  }
  const path = (() => {
    try {
      return new URL(url, location.href).pathname;
    } catch {
      return url;
    }
  })();
  netLog.add({
    url, path, method: 'GET', status: res.status, bytes: buf.byteLength,
    ms: Math.round(ms), kind: classify(url), cached,
  });
  return { data: JSON.parse(new TextDecoder().decode(buf)) as T, bytes: buf.byteLength, ms, cached };
}

export async function loadMeta(): Promise<CatalogMeta> {
  const { data } = await trackedFetchJson<CatalogMeta>(`${DATA_BASE}meta.json`);
  return data;
}

export async function loadBootstrap(): Promise<{ bootstrap: Bootstrap; from: 'network' | 'idb' }> {
  try {
    const { data } = await trackedFetchJson<Bootstrap>(`${DATA_BASE}bootstrap.json`);
    await kvSet('bootstrap', data).catch(() => undefined);
    return { bootstrap: data, from: 'network' };
  } catch (err) {
    const cached = await kvGet<Bootstrap>('bootstrap');
    if (cached) return { bootstrap: cached, from: 'idb' };
    throw err;
  }
}

interface CatalogRecord {
  version: number;
  pack: CatalogPack;
  savedAt: number;
}

export async function loadCatalog(
  version: number,
  file: string,
  forceNetwork = false,
): Promise<{ catalog: Catalog; from: 'network' | 'idb' }> {
  if (!forceNetwork) {
    const rec = await idbGet<CatalogRecord>('catalogs', version);
    if (rec?.pack) return { catalog: new Catalog(rec.pack), from: 'idb' };
  }
  const { data } = await trackedFetchJson<CatalogPack>(`${DATA_BASE}${file}`);
  await idbPut('catalogs', { version, pack: data, savedAt: Date.now() } satisfies CatalogRecord).catch(() => undefined);
  return { catalog: new Catalog(data), from: 'network' };
}

export async function persistPlan(plan: Plan): Promise<void> {
  await idbPut('plans', plan);
}

export async function loadStoredPlans(): Promise<Plan[]> {
  return idbGetAll<Plan>('plans');
}

/** 首次启动把 12 份已确认方案写入方案库；种子版本升级时按 id 覆盖种子方案，不影响用户方案。 */
export async function seedPlansIfNeeded(seedPlans: Plan[]): Promise<Plan[]> {
  const seedVersion = 1;
  const current = await kvGet<number>('seedVersion').catch(() => undefined);
  if (current !== seedVersion) {
    for (const p of seedPlans) await idbPut('plans', p);
    await kvSet('seedVersion', seedVersion).catch(() => undefined);
  }
  return loadStoredPlans();
}
