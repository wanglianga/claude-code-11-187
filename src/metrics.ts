// 验证指标记录：冷开 / 方案切换 / 替换 / 拖动帧 / 报价保存 / 目录更新 / 断网回查。
// 事件同时保存在内存（UI 实时查看）与 IndexedDB（跨刷新/断网重载后仍可汇总）。

import { dbEstimateBytes, idbGetAll, idbPut } from './data/db';

export type MetricKind =
  | 'cold-start'
  | 'login'
  | 'plan-switch'
  | 'replace'
  | 'drag-frames'
  | 'quote-save'
  | 'catalog-update'
  | 'offline-recheck'
  | 'boot-data'
  | 'reset';

export interface RequestRec {
  seq: number;
  url: string;
  path: string;
  method: string;
  status: number;
  bytes: number;
  ms: number;
  kind: 'data' | 'asset' | 'sw' | 'doc' | 'other';
  cached: boolean;
  at: number;
}

export interface StorageSnap {
  quota: number;
  usage: number;
  usageMiB: number;
  quotaMiB: number;
  idbLogicalBytes: number;
  cacheEntries: number;
}

export interface MemSnap {
  usedJSHeapMiB?: number;
  totalJSHeapMiB?: number;
  jsHeapLimitMiB?: number;
}

export interface MetricEvent {
  id: string;
  kind: MetricKind;
  at: number;
  durationMs?: number;
  online: boolean;
  detail: Record<string, unknown>;
  requests?: RequestRec[];
  storage?: StorageSnap;
  memory?: MemSnap;
}

class NetLog {
  private recs: RequestRec[] = [];
  private seq = 0;
  all(): RequestRec[] {
    return this.recs;
  }
  add(r: Omit<RequestRec, 'seq' | 'at'>): RequestRec {
    const rec: RequestRec = { ...r, seq: ++this.seq, at: Date.now() };
    this.recs.push(rec);
    if (this.recs.length > 160) this.recs.splice(0, this.recs.length - 160);
    return rec;
  }
  since(seq: number): RequestRec[] {
    return this.recs.filter((r) => r.seq > seq);
  }
  get currentSeq(): number {
    return this.seq;
  }
  clear(): void {
    this.recs = [];
  }
}

export const netLog = new NetLog();

let eventSeq = 0;

class MetricsLog {
  private events: MetricEvent[] = [];
  private listeners = new Set<() => void>();
  hydrated = false;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  all(): MetricEvent[] {
    return this.events;
  }

  byKind(kind: MetricKind): MetricEvent[] {
    return this.events.filter((e) => e.kind === kind);
  }

  last(kind: MetricKind): MetricEvent | undefined {
    for (let i = this.events.length - 1; i >= 0; i -= 1) {
      if (this.events[i].kind === kind) return this.events[i];
    }
    return undefined;
  }

  async hydrate(): Promise<void> {
    if (this.hydrated) return;
    try {
      const rows = await idbGetAll<MetricEvent>('events');
      this.events = rows.sort((a, b) => a.at - b.at).slice(-600);
    } catch {
      this.events = [];
    }
    this.hydrated = true;
    this.emit();
  }

  add(
    kind: MetricKind,
    detail: Record<string, unknown> = {},
    opts: { durationMs?: number; attachRequests?: boolean } = {},
  ): MetricEvent {
    eventSeq += 1;
    const ev: MetricEvent = {
      id: `EV-${Date.now().toString(36)}-${eventSeq}`,
      kind,
      at: Date.now(),
      durationMs: opts.durationMs,
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      detail,
      requests: opts.attachRequests ? netLog.all().slice(-40) : undefined,
      memory: snapshotMemory(),
    };
    this.events.push(ev);
    if (this.events.length > 600) this.events.splice(0, this.events.length - 600);
    this.emit();
    void idbPut('events', ev).catch(() => undefined);
    void attachStorage(ev);
    return ev;
  }

  async clear(): Promise<void> {
    this.events = [];
    this.emit();
  }
}

export const metrics = new MetricsLog();

export function snapshotMemory(): MemSnap {
  const m = (performance as unknown as {
    memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapLimitSize?: number };
  }).memory;
  if (!m) return {};
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    usedJSHeapMiB: round1(m.usedJSHeapSize / 1048576),
    totalJSHeapMiB: round1(m.totalJSHeapSize / 1048576),
    jsHeapLimitMiB: Number.isFinite(m.jsHeapLimitSize) ? round1((m.jsHeapLimitSize as number) / 1048576) : undefined,
  };
}

export async function snapshotStorage(idbBytes?: number): Promise<StorageSnap> {
  let quota = 0;
  let usage = 0;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      quota = est.quota ?? 0;
      usage = est.usage ?? 0;
    }
  } catch {
    /* 某些环境不支持 */
  }
  let cacheEntries = 0;
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      for (const k of keys) {
        const c = await caches.open(k);
        cacheEntries += (await c.keys()).length;
      }
    }
  } catch {
    /* ignore */
  }
  return {
    quota,
    usage,
    usageMiB: Math.round((usage / 1048576) * 100) / 100,
    quotaMiB: Math.round((quota / 1048576) * 10) / 10,
    idbLogicalBytes: idbBytes ?? 0,
    cacheEntries,
  };
}

async function attachStorage(ev: MetricEvent): Promise<void> {
  try {
    ev.storage = await snapshotStorage(await dbEstimateBytes());
    // 事件对象已入 IDB（不含 storage），补写一次以便导出完整记录。
    void idbPut('events', ev).catch(() => undefined);
  } catch {
    /* ignore */
  }
}

export function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.ceil((p / 100) * sortedAsc.length) - 1);
  return sortedAsc[Math.max(0, idx)];
}

/** 拖动期间的 rAF 帧间隔采样器：start()/stop() 返回 p95 等统计。 */
export class FrameMeter {
  private raf = 0;
  private last = 0;
  private gaps: number[] = [];
  private running = false;

  start(): void {
    this.gaps = [];
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.gaps.push(now - this.last);
      this.last = now;
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): { frames: number; p95Ms: number; maxMs: number; avgMs: number; over55: number } {
    this.running = false;
    cancelAnimationFrame(this.raf);
    const sorted = [...this.gaps].sort((a, b) => a - b);
    const sum = this.gaps.reduce((s, x) => s + x, 0);
    return {
      frames: this.gaps.length,
      p95Ms: Math.round(percentile(sorted, 95) * 100) / 100,
      maxMs: Math.round((sorted[sorted.length - 1] ?? 0) * 100) / 100,
      avgMs: this.gaps.length ? Math.round((sum / this.gaps.length) * 100) / 100 : 0,
      over55: this.gaps.filter((g) => g > 55).length,
    };
  }
}
