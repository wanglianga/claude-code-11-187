import { useState } from 'react';
import type { Catalog, Plan, QuoteResult } from '../domain/core';
import { formatDateTime, formatFen } from '../domain/core';
import { duplicateCurrentPlan, saveQuote } from '../state/store';

export default function QuotePanel({ plan, liveQuote, catalog }: {
  plan: Plan;
  liveQuote: QuoteResult;
  catalog: Catalog;
}) {
  const [saving, setSaving] = useState(false);
  const locked = plan.status === 'confirmed' && !!plan.quote;
  const snapshot = plan.quote;
  const displayed = locked && snapshot ? snapshot : liveQuote;
  const delta = locked && snapshot ? liveQuote.totalFen - snapshot.totalFen : 0;

  const onSave = async () => {
    setSaving(true);
    try {
      await saveQuote();
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card" data-testid="quote-card">
      <div className="card-head">
        <h2>报价</h2>
        {locked ? (
          <span className="badge badge-ok" data-testid="quote-lock-badge">🔒 已锁定快照</span>
        ) : (
          <span className="badge badge-warn" data-testid="quote-draft-badge">草稿实时价</span>
        )}
      </div>

      {locked && snapshot && (
        <div className="lock-note" data-testid="quote-version-box">
          <span aria-hidden>🧾</span>
          <div>
            <strong>{snapshot.quoteNo}</strong> · 报价版本（目录）v{snapshot.catalogVersion} · 规则 v{snapshot.rulesVersion}
            <br />
            确认时间 {formatDateTime(snapshot.pricedAt)}。设备与价格按当时目录固化；联网更新目录后，本报价仍按此快照复演。
          </div>
        </div>
      )}

      <div className="quote-total-row">
        <div>
          <div className="quote-total mono" data-testid="quote-total">{formatFen(displayed.totalFen)}</div>
          <div className="tiny muted">含设备、安装人工与辅材/并网手续</div>
        </div>
        <div className="quote-version" data-testid="quote-catalog-version">
          当前目录 v{catalog.version}
          <br />
          {locked ? `快照 v${snapshot?.catalogVersion}` : '保存时锁定版本'}
        </div>
      </div>

      <div className="quote-rows" data-testid="quote-items">
        {displayed.items.map((it) => (
          <div className="quote-row" key={`${it.lineKey}-${it.code}`} data-testid="quote-item" data-code={it.code}>
            <div className="qr-label">
              {it.name} <span className="mono">{it.code} · ×{it.qty}</span>
              <span>{it.spec}</span>
            </div>
            <div className="qr-val mono">{formatFen(it.lineFen)}</div>
          </div>
        ))}
        <div className="quote-divider" />
        <div className="quote-row"><span className="qr-label">设备小计</span><span className="qr-val mono">{formatFen(displayed.equipmentFen)}</span></div>
        <div className="quote-row"><span className="qr-label">安装人工</span><span className="qr-val mono">{formatFen(displayed.laborFen)}</span></div>
        <div className="quote-row"><span className="qr-label">辅材 / 并网手续</span><span className="qr-val mono">{formatFen(displayed.accessoriesFen)}</span></div>
      </div>

      {locked && snapshot && (
        <div className="reprice-box" data-testid="reprice-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span>按当前目录 v{catalog.version} 同配置重估</span>
            <strong className="mono" data-testid="reprice-total">{formatFen(liveQuote.totalFen)}</strong>
          </div>
          <div style={{ marginTop: 4 }}>
            {delta === 0 ? (
              <span className="muted" data-testid="reprice-delta">与锁定报价完全一致（目录价格未变）</span>
            ) : (
              <span data-testid="reprice-delta" className={delta > 0 ? 'reprice-delta-up' : 'reprice-delta-down'}>
                较锁定报价 {delta > 0 ? '上浮' : '下浮'} {formatFen(Math.abs(delta))}（{delta > 0 ? '+' : '−'}{((delta / snapshot.totalFen) * 100).toFixed(2)}%）；已确认报价不变
              </span>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
        {locked ? (
          <button className="btn btn-outline btn-block" onClick={duplicateCurrentPlan} data-testid="duplicate-plan-btn">
            复制为新草稿，按当前目录继续配置
          </button>
        ) : (
          <button
            className="btn btn-amber btn-block"
            onClick={() => void onSave()}
            disabled={saving || !liveQuote.items.length}
            aria-busy={saving}
            data-testid="save-quote-btn"
          >
            {saving ? '正在保存…' : '保存报价并确认方案'}
          </button>
        )}
      </div>
    </section>
  );
}
