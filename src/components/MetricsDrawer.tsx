import { useEffect, useState } from 'react';
import { Drawer } from './BootScreen';
import { metrics, netLog, snapshotMemory, snapshotStorage, type MetricEvent } from '../metrics';
import { dbEstimateBytes, resetAllLocalData } from '../data/db';
import { setMetricsOpen, useStore } from '../state/store';

const KIND_LABEL: Record<string, string> = {
  'cold-start': '冷开就绪',
  login: '登录',
  'plan-switch': '方案切换',
  replace: '设备替换',
  'drag-frames': '拖动帧率',
  'quote-save': '报价保存',
  'catalog-update': '目录更新',
  'offline-recheck': '断网回查',
  'boot-data': '启动数据',
  reset: '重置',
};

type Tab = 'events' | 'requests' | 'storage';

function EventRow({ ev }: { ev: MetricEvent }) {
  const [open, setOpen] = useState(false);
  const time = new Date(ev.at);
  const p = (n: number) => String(n).padStart(2, '0');
  const timeStr = `${p(time.getHours())}:${p(time.getMinutes())}:${p(time.getSeconds())}.${String(time.getMilliseconds()).padStart(3, '0')}`;
  return (
    <div className="metric-event" data-testid={`metric-event-${ev.kind}`}>
      <div className="me-head">
        <span className="badge badge-info">{KIND_LABEL[ev.kind] ?? ev.kind}</span>
        {typeof ev.durationMs === 'number' && <span className="me-dur mono">{ev.durationMs.toFixed(0)} ms</span>}
        <span className="me-time mono">{timeStr} · {ev.online ? '在线' : '离线'}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen((v) => !v)} aria-label="展开详情">{open ? '收起' : '详情'}</button>
      </div>
      {open && (
        <pre>{JSON.stringify({ detail: ev.detail, requests: ev.requests?.map((r) => ({ p: r.path, s: r.status, kb: Math.round(r.bytes / 1024), ms: r.ms, cache: r.cached })), storage: ev.storage, memory: ev.memory ?? snapshotMemory() }, null, 2)}</pre>
      )}
    </div>
  );
}

function StorageTab() {
  const [snap, setSnap] = useState<Awaited<ReturnType<typeof snapshotStorage>> | null>(null);
  const [mem] = useState(snapshotMemory());
  const refresh = async () => setSnap(await snapshotStorage(await dbEstimateBytes()));
  useEffect(() => {
    void refresh();
    const t = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div>
      <div className="stat-grid">
        <div className="stat-cell"><div className="v mono">{snap ? `${snap.usageMiB} MiB` : '…'}</div><div className="l">站点存储已用（navigator.storage）</div></div>
        <div className="stat-cell"><div className="v mono">{snap ? `${snap.quotaMiB >= 1024 ? `${(snap.quotaMiB / 1024).toFixed(1)} GiB` : `${snap.quotaMiB} MiB`}` : '…'}</div><div className="l">存储配额</div></div>
        <div className="stat-cell"><div className="v mono">{snap ? `${(snap.idbLogicalBytes / 1048576).toFixed(2)} MiB` : '…'}</div><div className="l">IndexedDB 逻辑数据（两版目录+方案+事件）</div></div>
        <div className="stat-cell"><div className="v mono">{snap?.cacheEntries ?? '…'}</div><div className="l">Cache Storage 条目（SW 离线壳）</div></div>
        <div className="stat-cell"><div className="v mono">{mem.usedJSHeapMiB ? `${mem.usedJSHeapMiB} MiB` : '不支持'}</div><div className="l">JS 堆已用（performance.memory）</div></div>
        <div className="stat-cell"><div className="v mono">{mem.jsHeapLimitMiB ? `${mem.jsHeapLimitMiB} MiB` : '—'}</div><div className="l">JS 堆上限</div></div>
      </div>
      <button className="btn btn-outline btn-sm" onClick={() => void refresh()} data-testid="storage-refresh">刷新存储占用</button>
      <p className="small muted" style={{ marginTop: 12, lineHeight: 1.7 }}>
        目录以“字典 + 列存行”紧凑包保存两版（gzip 后各约 155 KiB）；12 份方案与报价快照仅 28 KiB；
        多方案共享同一份产品资料，不按方案重复存设备全文。
      </p>
    </div>
  );
}

export default function MetricsDrawer() {
  const open = useStore((s) => s.metricsOpen);
  const [tab, setTab] = useState<Tab>('events');
  const [, force] = useState(0);

  useEffect(() => metrics.subscribe(() => force((x) => x + 1)), []);

  const events = metrics.all().slice().reverse();
  const requests = netLog.all().slice().reverse();

  const exportJson = async () => {
    const storage = await snapshotStorage(await dbEstimateBytes());
    const report = {
      exportedAt: new Date().toISOString(),
      url: location.href,
      userAgent: navigator.userAgent,
      online: navigator.onLine,
      storage,
      memory: snapshotMemory(),
      events: metrics.all(),
      requests: netLog.all(),
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `solar-console-metrics-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const resetData = async () => {
    if (!window.confirm('将清空本机 IndexedDB、缓存与登录态并刷新，用于复现冷开。确定？')) return;
    await resetAllLocalData();
    location.reload();
  };

  return (
    <Drawer
      open={open}
      onClose={() => setMetricsOpen(false)}
      variant="right"
      title="验证记录 · 请求 / 存储 / 等待"
      icon={<span style={{ fontSize: 20 }}>📊</span>}
      testId="metrics-drawer"
    >
      <div className="metric-tabs" role="tablist">
        {([['events', `事件 ${metrics.all().length}`], ['requests', `请求 ${netLog.all().length}`], ['storage', '存储']] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={`metric-tab ${tab === key ? 'active' : ''}`}
            onClick={() => setTab(key)}
            data-testid={`metric-tab-${key}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'events' && (
        <div data-testid="metrics-events-list">
          {events.length === 0 && <div className="empty-state"><div className="e-ico">📭</div>暂无记录，进行一次冷开/切换/替换后在此查看</div>}
          {events.map((ev) => <EventRow key={ev.id} ev={ev} />)}
        </div>
      )}

      {tab === 'requests' && (
        <div data-testid="metrics-requests-list">
          {requests.length === 0 && <div className="empty-state">暂无请求记录</div>}
          <div style={{ overflowX: 'auto' }}>
            <table className="req-table">
              <thead>
                <tr><th>#</th><th>路径</th><th>状态</th><th>字节</th><th>耗时</th><th>缓存</th></tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.seq} data-testid="request-row">
                    <td className="mono">{r.seq}</td>
                    <td className="path">{r.path}</td>
                    <td className="mono">{r.status}</td>
                    <td className="mono">{r.bytes >= 1024 ? `${(r.bytes / 1024).toFixed(1)}KB` : r.bytes}</td>
                    <td className="mono">{r.ms}ms</td>
                    <td>{r.cached ? '✓' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'storage' && <StorageTab />}

      <div className="metric-actions">
        <button className="btn btn-primary btn-sm" onClick={() => void exportJson()} data-testid="metrics-export-btn">导出 JSON 记录</button>
        <button className="btn btn-outline btn-sm" onClick={() => void resetData()} data-testid="metrics-reset-btn">清空本机数据复现冷开</button>
      </div>
    </Drawer>
  );
}
