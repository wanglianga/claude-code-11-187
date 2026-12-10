import { useMemo, useRef } from 'react';
import type { Catalog, PanelLine, Roof, Slot, SystemConfig } from '../domain/core';
import { metrics, FrameMeter } from '../metrics';
import { reassignSlot } from '../state/store';

const LINE_COLORS = ['#2563eb', '#0891b2', '#7c3aed', '#0d9488'];
const PORT_COLORS: Record<string, string> = { pv: '#2563eb', ac: '#157347', bat: '#d97706' };

interface DragState {
  fromSlotId: string;
  lineId: string;
}

export default function RoofCanvas({
  roof,
  config,
  catalog,
  interactive,
}: {
  roof: Roof;
  config: SystemConfig;
  catalog: Catalog | null;
  interactive: boolean;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const ghostRef = useRef<SVGGElement | null>(null);
  const ghostRectRef = useRef<SVGRectElement | null>(null);
  const hintRef = useRef<SVGRectElement | null>(null);
  const meterRef = useRef<FrameMeter | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const slotOwner = useMemo(() => {
    const m = new Map<string, PanelLine>();
    for (const line of config.panelLines) for (const id of line.slotIds) m.set(id, line);
    return m;
  }, [config.panelLines]);

  const lineColor = useMemo(() => {
    const m = new Map<string, string>();
    config.panelLines.forEach((l, i) => m.set(l.id, LINE_COLORS[i % LINE_COLORS.length]));
    return m;
  }, [config.panelLines]);

  // 每个 PV 分区的背景包围盒。
  const regions = useMemo(() => {
    const byPort = new Map<number, Slot[]>();
    for (const s of roof.slots) {
      const arr = byPort.get(s.portNo) ?? [];
      arr.push(s);
      byPort.set(s.portNo, arr);
    }
    return [...byPort.entries()].map(([portNo, slots]) => {
      const minX = Math.min(...slots.map((s) => s.x)) - 10;
      const minYTop = Math.min(...slots.map((s) => s.y));
      const maxX = Math.max(...slots.map((s) => s.x + s.w)) + 10;
      const maxY = Math.max(...slots.map((s) => s.y + s.h)) + 10;
      // 顶部多留 26 单位给分区标签，避免与首行板位重叠。
      const y = minYTop - 26;
      const port = roof.ports.find((p) => p.no === portNo);
      return { portNo, x: minX, y, w: maxX - minX, h: maxY - y, kind: port?.kind ?? 'pv' };
    });
  }, [roof]);

  const toSvgPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: pt.x, y: pt.y };
  };

  const slotAt = (p: { x: number; y: number }): Slot | undefined =>
    roof.slots.find((s) => p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h);

  const setHint = (slot: Slot | null, valid: boolean) => {
    const h = hintRef.current;
    if (!h) return;
    if (!slot) {
      h.setAttribute('visibility', 'hidden');
      return;
    }
    h.setAttribute('x', String(slot.x - 2));
    h.setAttribute('y', String(slot.y - 2));
    h.setAttribute('width', String(slot.w + 4));
    h.setAttribute('height', String(slot.h + 4));
    h.setAttribute('visibility', 'visible');
    h.style.stroke = valid ? 'var(--green-600)' : 'var(--red-600)';
    h.style.fill = valid ? 'rgba(34,160,107,0.28)' : 'rgba(220,38,38,0.18)';
  };

  const onSlotPointerDown = (e: React.PointerEvent<SVGRectElement>, slot: Slot) => {
    if (!interactive) return;
    const owner = slotOwner.get(slot.id);
    if (!owner) return; // 空格不能作为拖拽源
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    dragRef.current = { fromSlotId: slot.id, lineId: owner.id };

    const meter = new FrameMeter();
    meterRef.current = meter;
    meter.start();

    // 拖拽幽灵：直接操作 DOM 属性，不触发 React 重渲染，保证逐帧更新。
    const ghost = ghostRef.current;
    const ghostRect = ghostRectRef.current;
    if (ghost && ghostRect) {
      ghostRect.setAttribute('width', String(slot.w));
      ghostRect.setAttribute('height', String(slot.h));
      ghostRect.setAttribute('fill', lineColor.get(owner.id) ?? '#2563eb');
      ghost.setAttribute('transform', `translate(${slot.x},${slot.y})`);
      ghost.setAttribute('visibility', 'visible');
    }
    setHint(null, false);

    const move = (ev: PointerEvent) => {
      ev.preventDefault();
      const d = dragRef.current;
      if (!d) return;
      const p = toSvgPoint(ev.clientX, ev.clientY);
      ghost?.setAttribute('transform', `translate(${p.x - slot.w / 2},${p.y - slot.h / 2})`);
      const target = slotAt(p);
      if (target) {
        const occupied = slotOwner.has(target.id);
        const sameRegion = target.portNo === slot.portNo;
        setHint(target, sameRegion && !occupied && target.id !== slot.id);
      } else {
        setHint(null, false);
      }
    };

    const finish = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointercancel', finish);
      const stats = meter.stop();
      meterRef.current = null;
      ghost?.setAttribute('visibility', 'hidden');
      setHint(null, false);
      const d = dragRef.current;
      dragRef.current = null;
      metrics.add('drag-frames', {
        ...stats,
        sourceSlot: slot.id,
        interactive: true,
      }, { durationMs: stats.avgMs * stats.frames });

      if (d && ev.type === 'pointerup') {
        const p = toSvgPoint(ev.clientX, ev.clientY);
        const target = slotAt(p);
        if (target && target.id !== d.fromSlotId) {
          reassignSlot(d.fromSlotId, target.id);
        }
      }
    };

    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  return (
    <div className="roof-wrap" data-testid="roof-canvas" data-roof={roof.id}>
      <svg
        ref={svgRef}
        className="roof-svg"
        viewBox={`0 0 ${roof.viewBox.w} ${roof.viewBox.h}`}
        role="img"
        aria-label={`${roof.name}屋顶布局，${roof.slots.length} 个板位与 ${roof.ports.length} 个编号接口`}
        data-testid="roof-svg"
      >
        {/* 屋顶底板 */}
        <rect x={14} y={14} width={roof.viewBox.w - 28} height={roof.viewBox.h - 28} rx={22} fill="#f4f8f6" stroke="#d3e0d9" strokeWidth={2} />

        {/* 分区背景 */}
        {regions.map((r) => (
          <rect
            key={`region-${r.portNo}`}
            x={r.x} y={r.y} width={r.w} height={r.h} rx={14}
            fill={r.kind === 'pv' ? 'rgba(37,99,235,0.055)' : 'rgba(21,115,71,0.05)'}
            stroke={r.kind === 'pv' ? 'rgba(37,99,235,0.25)' : 'rgba(21,115,71,0.22)'}
            strokeWidth={1.4}
          />
        ))}
        {regions.map((r) => {
          const port = roof.ports.find((p) => p.no === r.portNo);
          return (
            <text key={`region-label-${r.portNo}`} x={r.x + 8} y={r.y + 16} className="region-label">
              {port?.code ?? `J${r.portNo}`} 区域
            </text>
          );
        })}

        {/* 板位 */}
        {roof.slots.map((s) => {
          const owner = slotOwner.get(s.id);
          const product = owner ? catalog?.byCode.get(owner.code) : undefined;
          const color = owner ? lineColor.get(owner.id) ?? '#2563eb' : undefined;
          return (
            <rect
              key={s.id}
              x={s.x} y={s.y} width={s.w} height={s.h} rx={6}
              className={owner ? 'slot-filled' : 'slot-empty'}
              fill={owner ? color : undefined}
              data-slot-id={s.id}
              data-occupied={owner ? 'true' : 'false'}
              data-port-no={s.portNo}
              data-line-id={owner?.id ?? ''}
              onPointerDown={(e) => onSlotPointerDown(e, s)}
              style={interactive && owner ? { cursor: 'grab', touchAction: 'none' } : { cursor: owner ? 'default' : 'default', touchAction: 'manipulation' }}
            >
              <title>{`${s.id} · J${s.portNo}${owner ? ` · ${owner.code}${product ? ` ${product.power}W` : ''}` : ' · 空位'}`}</title>
            </rect>
          );
        })}
        {/* 板面网格线与功率标签（独立图层，不参与指针） */}
        {roof.slots.map((s) => {
          const owner = slotOwner.get(s.id);
          if (!owner) return null;
          const product = catalog?.byCode.get(owner.code);
          const label = product ? `${product.power}W` : owner.code.slice(-4);
          const cx = s.x + s.w / 2;
          const cy = s.y + s.h / 2;
          return (
            <g key={`deco-${s.id}`} pointerEvents="none">
              <line className="slot-inner" x1={s.x + 6} y1={cy} x2={s.x + s.w - 6} y2={cy} stroke="rgba(255,255,255,0.5)" strokeWidth={1} />
              <line className="slot-inner" x1={cx} y1={s.y + 5} x2={cx} y2={s.y + s.h - 5} stroke="rgba(255,255,255,0.35)" strokeWidth={1} />
              <text className="slot-label" x={cx} y={cy + 4} fontSize={s.w < 100 ? 10.5 : 12}>{label}</text>
            </g>
          );
        })}

        {/* 编号接口点 */}
        {roof.ports.map((p) => {
          const iface = catalog?.iface(p.ifaceId);
          const spec =
            p.kind === 'pv' ? `≤${((p.maxPvW ?? 0) / 1000).toFixed(0)}kW`
            : p.kind === 'ac' ? `≤${((p.maxAcW ?? 0) / 1000).toFixed(0)}kW`
            : `${((p.maxEnergyWh ?? 0) / 1000).toFixed(0)}kWh/${((p.maxPowerW ?? 0) / 1000).toFixed(0)}kW`;
          return (
            <g key={`port-${p.no}`} data-port-marker={p.code}>
              <circle className="port-circle" cx={p.x} cy={p.y} r={19} fill={PORT_COLORS[p.kind]} stroke="#fff" />
              <text className="port-code" x={p.x} y={p.y + 1} fill="#fff">{p.code}</text>
              <text x={p.x + 27} y={p.y - 3} fontSize={12} fontWeight={800} fill="var(--ink-700)">
                {iface?.code ?? `IF#${p.ifaceId}`}
              </text>
              <text x={p.x + 27} y={p.y + 12} fontSize={10.5} fill="var(--ink-500)">
                {p.name} · {spec}
              </text>
            </g>
          );
        })}

        {/* 拖拽提示与幽灵（直接 DOM 驱动） */}
        <rect ref={hintRef} className="drop-hint" rx={8} visibility="hidden" pointerEvents="none" />
        <g ref={ghostRef} className="drag-ghost" visibility="hidden" pointerEvents="none">
          <rect ref={ghostRectRef} x={0} y={0} rx={6} stroke="#fff" strokeWidth={1.6} />
        </g>
      </svg>
    </div>
  );
}
