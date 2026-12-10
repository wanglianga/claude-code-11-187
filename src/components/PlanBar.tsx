import { setNewPlanOpen, setPlanDrawerOpen, useCurrentPlan, useStore } from '../state/store';
import { formatFenCompact } from '../domain/core';

export default function PlanBar() {
  const plan = useCurrentPlan();
  const roofs = useStore((s) => s.bootstrap?.roofs ?? []);
  const roof = roofs.find((r) => r.id === plan?.roofId);

  return (
    <div className="plan-bar">
      <button className="plan-select-btn" onClick={() => setPlanDrawerOpen(true)} data-testid="plan-select-btn">
        <span className="p-ico">📋</span>
        <span className="p-text">
          <span className="p-title" data-testid="current-plan-name">
            {plan ? `${plan.planNo} · ${plan.name}` : '选择方案'}
          </span>
          <span className="p-meta">
            {plan && roof
              ? `${roof.name}（${roof.size}） · ${plan.capacity.kwp}kWp / ${plan.capacity.acKw}kW${plan.capacity.kwh ? ` / ${plan.capacity.kwh}kWh` : ''} · ${
                  plan.status === 'confirmed' ? `已确认 · 报价 ${formatFenCompact(plan.quote?.totalFen ?? 0)} · 目录v${plan.catalogVersion}` : '草稿（未保存报价）'
                }`
              : '加载方案中…'}
          </span>
        </span>
        <span className="chev" aria-hidden>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </span>
      </button>
      <button className="btn btn-primary btn-new-plan" onClick={() => setNewPlanOpen(true)} data-testid="new-plan-btn" aria-label="新建配置">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        <span className="hide-xs">新建配置</span>
      </button>
    </div>
  );
}
