import { useState } from 'react';
import { Drawer } from './BootScreen';
import { createPlan, setNewPlanOpen, useStore } from '../state/store';
import type { Roof } from '../domain/core';

export default function NewPlanDialog() {
  const open = useStore((s) => s.newPlanOpen);
  const roofs = useStore((s) => s.bootstrap?.roofs ?? []);
  const catalogReady = useStore((s) => !!s.catalog);
  const [selected, setSelected] = useState<string>('R-M');
  const [busy, setBusy] = useState(false);

  const close = () => {
    if (!busy) setNewPlanOpen(false);
  };

  const submit = async () => {
    setBusy(true);
    try {
      await createPlan(selected);
    } finally {
      setBusy(false);
    }
  };

  const iconFor = (r: Roof) => (r.size === 'L' ? '🏭' : r.size === 'M' ? '🏠' : '🏡');

  return (
    <Drawer open={open} onClose={close} variant="full" title="新建现场配置" icon={<span style={{ fontSize: 22 }}>🧭</span>} testId="new-plan-dialog">
      <p className="small muted" style={{ marginBottom: 14 }}>
        选择客户屋顶尺寸。系统会按当前目录自动选配接口与功率匹配的板/逆变器（L 屋顶含高压储能接口），
        之后可逐件替换并实时校验兼容与报价。
        {!catalogReady && <strong> 目录索引正在加载，创建将等待就绪…</strong>}
      </p>
      {roofs.map((r) => (
        <button
          key={r.id}
          className={`roof-choice ${selected === r.id ? 'active' : ''}`}
          onClick={() => setSelected(r.id)}
          data-testid={`roof-choice-${r.id}`}
        >
          <span className="rc-ico">{iconFor(r)}</span>
          <span className="rc-main">
            <span className="rc-name">{r.name}（{r.size}）</span>
            <span className="rc-meta">
              {r.widthM}×{r.depthM}m · {r.slots.length} 个板位 · {r.ports.length} 个编号接口（
              {r.ports.map((p) => `J${p.no}`).join('/')}）
            </span>
          </span>
          <span className={`badge ${selected === r.id ? 'badge-ok' : 'badge-neutral'}`}>{selected === r.id ? '已选' : '选择'}</span>
        </button>
      ))}
      <div style={{ height: 8 }} />
      <button className="btn btn-primary btn-block" onClick={() => void submit()} disabled={busy} aria-busy={busy} data-testid="create-plan-submit">
        {busy ? '正在生成默认配置…' : '按当前目录生成默认配置'}
      </button>
    </Drawer>
  );
}
