import { Drawer } from './BootScreen';
import { selectPlan, setNewPlanOpen, setPlanDrawerOpen, useStore } from '../state/store';
import { formatFenCompact } from '../domain/core';

export default function PlanDrawer() {
  const open = useStore((s) => s.planDrawerOpen);
  const plans = useStore((s) => s.plans);
  const currentId = useStore((s) => s.currentPlanId);
  const roofs = useStore((s) => s.bootstrap?.roofs ?? []);
  const online = useStore((s) => s.online);

  return (
    <Drawer
      open={open}
      onClose={() => setPlanDrawerOpen(false)}
      variant="bottom"
      title={`方案库（${plans.length}）`}
      icon={<span style={{ fontSize: 22 }}>📁</span>}
      testId="plan-drawer"
      footer={
        <button
          className="btn btn-primary btn-block"
          onClick={() => {
            setPlanDrawerOpen(false);
            setNewPlanOpen(true);
          }}
          data-testid="plan-drawer-new"
        >
          ＋ 新建现场配置（选择屋顶尺寸）
        </button>
      }
    >
      <p className="small muted" style={{ marginBottom: 12 }}>
        12 份已确认方案随包内置并写入本机；离线可完整核对型号、容量、布局与报价版本。
        {!online && <strong style={{ color: '#92600a' }}> 当前离线，以下全部来自本机存储。</strong>}
      </p>
      {plans.map((p) => {
        const roof = roofs.find((r) => r.id === p.roofId);
        return (
          <button
            key={p.id}
            className={`plan-item ${p.id === currentId ? 'active' : ''}`}
            onClick={() => selectPlan(p.id)}
            data-testid={`plan-item-${p.id}`}
          >
            <span className="pi-ico">{roof?.size === 'L' ? '🏭' : roof?.size === 'M' ? '🏠' : '🏡'}</span>
            <span className="pi-main">
              <span className="pi-name">
                {p.name}
                <span className={`badge ${p.status === 'confirmed' ? 'badge-ok' : 'badge-warn'}`}>
                  {p.status === 'confirmed' ? '已确认' : '草稿'}
                </span>
                {p.source === 'seed' && <span className="badge badge-neutral">内置</span>}
              </span>
              <span className="pi-meta">
                {p.planNo} · {p.customer} · {roof?.name ?? p.roofId}
                <br />
                {p.capacity.kwp}kWp · AC {p.capacity.acKw}kW{p.capacity.kwh ? ` · 储能 ${p.capacity.kwh}kWh` : ''}
                {p.quote ? ` · ${p.quote.items.length} 项设备` : ''}
              </span>
            </span>
            <span className="pi-right">
              {p.quote ? <span className="pi-quote">{formatFenCompact(p.quote.totalFen)}</span> : <span className="badge badge-warn">未报价</span>}
              <span className="pi-ver">报价版本 v{p.quote?.catalogVersion ?? p.catalogVersion}{p.quote ? ` · ${p.quote.quoteNo.slice(-6)}` : ''}</span>
            </span>
          </button>
        );
      })}
    </Drawer>
  );
}
