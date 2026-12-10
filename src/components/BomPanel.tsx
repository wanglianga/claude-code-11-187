import type { Catalog, Plan, QuoteItem, Roof } from '../domain/core';
import { formatFen } from '../domain/core';
import { openPicker } from '../state/store';

function RoleIcon({ role }: { role: QuoteItem['role'] }) {
  if (role === 'panel') return <span aria-hidden>🔆</span>;
  if (role === 'inverter') return <span aria-hidden>⚡</span>;
  return <span aria-hidden>🔋</span>;
}

function ReplaceButton({ testId, onClick, locked, label }: { testId: string; onClick: () => void; locked: boolean; label: string }) {
  return (
    <button
      className="btn btn-outline btn-sm"
      onClick={onClick}
      disabled={locked}
      title={locked ? '已确认方案为报价快照，请先“复制为草稿”再替换' : label}
      data-testid={testId}
    >
      替换
    </button>
  );
}

export default function BomPanel({ plan, roof, catalog, items }: {
  plan: Plan;
  roof: Roof;
  catalog: Catalog;
  items: QuoteItem[];
}) {
  const locked = plan.status === 'confirmed';
  const itemByKey = new Map(items.map((i) => [i.lineKey, i]));
  const portCode = (no: number | null) => roof.ports.find((p) => p.no === no)?.code ?? `J${no}`;

  return (
    <section className="card" data-testid="bom-card">
      <div className="card-head">
        <h2>设备清单</h2>
        <span className="badge badge-neutral">{items.length} 个计价行 · {plan.config.panelLines.reduce((s, l) => s + l.slotIds.length, 0)} 块板</span>
      </div>

      {/* 光伏串 */}
      {plan.config.panelLines.map((line, idx) => {
        const p = catalog.byCode.get(line.code);
        const item = itemByKey.get(line.id);
        return (
          <div className="bom-line" key={line.id} data-testid={`bom-line-${line.id}`} data-code={line.code}>
            <span className="bom-ico panel"><RoleIcon role="panel" /></span>
            <span className="bom-main">
              <span className="bom-name" data-testid={`bom-name-${line.id}`}>{p?.name ?? item?.name ?? line.code}</span>
              <span className="bom-spec">
                {line.id} · 接入屋顶 {portCode(line.portNo)} · {line.slotIds.length} 块
                <span className="line-tags">
                  <span className="tag if-pv">{p ? catalog.ifaceCode(p.if1) : item?.spec}</span>
                  {p && <span className="tag">{p.power}W/块</span>}
                  {p?.status === 0 && <span className="tag" style={{ background: 'var(--red-100)', color: 'var(--red-600)' }}>已停售</span>}
                </span>
              </span>
            </span>
            <span className="bom-qty mono">×{line.slotIds.length}</span>
            <span className="bom-price mono" data-testid={`bom-price-${line.id}`}>{formatFen(item?.lineFen ?? (p ? p.priceFen * line.slotIds.length : 0))}</span>
            <span className="bom-actions">
              <ReplaceButton
                testId={`replace-panel-${line.id}`}
                locked={locked}
                label={`替换 ${line.id} 的光伏板`}
                onClick={() => openPicker({ kind: 'panel-line', lineId: line.id })}
              />
            </span>
          </div>
        );
      })}

      {/* 逆变器 */}
      {plan.config.inverterCode ? (
        (() => {
          const p = catalog.byCode.get(plan.config.inverterCode);
          const item = itemByKey.get('inv');
          return (
            <div className="bom-line" data-testid="bom-line-inv" data-code={plan.config.inverterCode}>
              <span className="bom-ico inverter"><RoleIcon role="inverter" /></span>
              <span className="bom-main">
                <span className="bom-name" data-testid="bom-name-inv">{p?.name ?? item?.name ?? plan.config.inverterCode}</span>
                <span className="bom-spec">
                  交流接入 {portCode(plan.config.acPortNo)}
                  <span className="line-tags">
                    {p && <><span className="tag if-pv">DC {catalog.ifaceCode(p.if1)}</span><span className="tag if-ac">AC {catalog.ifaceCode(p.if2)}</span>{p.if3 !== 0 && <span className="tag if-bat">BAT {catalog.ifaceCode(p.if3)}</span>}</>}
                  </span>
                </span>
              </span>
              <span className="bom-qty mono">×1</span>
              <span className="bom-price mono" data-testid="bom-price-inv">{formatFen(item?.lineFen ?? p?.priceFen ?? 0)}</span>
              <span className="bom-actions">
                <ReplaceButton testId="replace-inverter" locked={locked} label="替换逆变器" onClick={() => openPicker({ kind: 'inverter' })} />
              </span>
            </div>
          );
        })()
      ) : (
        <div className="empty-line" style={{ marginBottom: 8 }}>
          <span>⚡</span><span>未配置逆变器</span>
        </div>
      )}

      {/* 储能 */}
      {plan.config.batteryCode ? (
        (() => {
          const p = catalog.byCode.get(plan.config.batteryCode);
          const item = itemByKey.get('bat');
          return (
            <div className="bom-line" data-testid="bom-line-bat" data-code={plan.config.batteryCode}>
              <span className="bom-ico battery"><RoleIcon role="battery" /></span>
              <span className="bom-main">
                <span className="bom-name" data-testid="bom-name-bat">{p?.name ?? item?.name ?? plan.config.batteryCode}</span>
                <span className="bom-spec">
                  {plan.config.batPortNo != null ? `接入屋顶 ${portCode(plan.config.batPortNo)}` : '经逆变器电池口接入'}
                  <span className="line-tags">
                    {p && <><span className="tag if-bat">{catalog.ifaceCode(p.if1)}</span><span className="tag">{p.power / 1000}kWh</span><span className="tag">{p.batPowerW / 1000}kW</span></>}
                  </span>
                </span>
              </span>
              <span className="bom-qty mono">×1</span>
              <span className="bom-price mono" data-testid="bom-price-bat">{formatFen(item?.lineFen ?? p?.priceFen ?? 0)}</span>
              <span className="bom-actions">
                <ReplaceButton testId="replace-battery" locked={locked} label="替换储能" onClick={() => openPicker({ kind: 'battery' })} />
              </span>
            </div>
          );
        })()
      ) : (
        <div className="empty-line">
          <span>🔋</span>
          <span style={{ flex: 1 }}>未配置储能（可按逆变器电池口与屋顶 J5 接口添加）</span>
          {!locked && (
            <button className="btn btn-outline btn-sm" onClick={() => openPicker({ kind: 'battery' })} data-testid="add-battery-btn">
              添加储能
            </button>
          )}
        </div>
      )}
    </section>
  );
}
