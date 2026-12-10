import type { Catalog, Plan, Roof } from '../domain/core';
import RoofCanvas from './RoofCanvas';

const LINE_COLORS = ['#2563eb', '#0891b2', '#7c3aed', '#0d9488'];
const PORT_DOT: Record<string, string> = { pv: '#2563eb', ac: '#157347', bat: '#d97706' };

export default function RoofCard({ plan, roof, catalog }: { plan: Plan; roof: Roof; catalog: Catalog }) {
  const interactive = plan.status === 'draft';
  return (
    <section className="card roof-card" data-testid="roof-card">
      <div className="card-head">
        <h2>屋顶布局与编号接口</h2>
        <span className="badge badge-neutral">{roof.name} · {roof.size} · {roof.areaM2}㎡</span>
      </div>
      <p className="small muted" style={{ marginBottom: 10 }}>{roof.desc}</p>
      {!interactive && (
        <div className="lock-note" style={{ marginBottom: 10 }} data-testid="roof-locked-hint">
          <span aria-hidden>🔒</span>
          <span>已确认方案的布局为锁定快照；点击报价区“复制为新草稿”后即可拖动调整板位。</span>
        </div>
      )}
      <RoofCanvas roof={roof} config={plan.config} catalog={catalog} interactive={interactive} />

      <div className="roof-legend" data-testid="roof-legend">
        {plan.config.panelLines.map((l, i) => {
          const p = catalog.byCode.get(l.code);
          return (
            <span className="legend-item" key={l.id}>
              <span className="legend-swatch" style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} />
              {l.id} · J{l.portNo} · {p?.model ?? l.code}（{l.slotIds.length} 块）
            </span>
          );
        })}
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#ffffff', border: '1.5px dashed #b9c9c0' }} />空位（草稿中可拖动面板到此）</span>
      </div>

      <div className="port-list" data-testid="port-list">
        {roof.ports.map((p) => (
          <div className="port-row" key={p.no} data-testid={`port-row-J${p.no}`}>
            <span className="port-no-badge" style={{ background: PORT_DOT[p.kind] }}>{p.code}</span>
            <span style={{ minWidth: 0 }}>
              <span className="p-name">{p.name}</span>
              <span className="p-spec" style={{ display: 'block' }}>
                {catalog.ifaceCode(p.ifaceId)} ·{' '}
                {p.kind === 'pv' && `直流上限 ${(p.maxPvW! / 1000).toFixed(1)} kW`}
                {p.kind === 'ac' && `交流上限 ${(p.maxAcW! / 1000).toFixed(1)} kW`}
                {p.kind === 'bat' && `储能上限 ${(p.maxEnergyWh! / 1000).toFixed(0)} kWh / ${(p.maxPowerW! / 1000).toFixed(1)} kW`}
              </span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
