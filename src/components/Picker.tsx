import { useEffect, useMemo, useRef, useState } from 'react';
import { Drawer } from './BootScreen';
import {
  evaluateConfig,
  formatFen,
  withReplacement,
  type Catalog,
  type Product,
  type Rules,
  type Roof,
  type SystemConfig,
} from '../domain/core';
import { closePicker, replaceDevice, useCurrentPlan, useStore, type PickerTarget } from '../state/store';

const ROW_H = 82;
const OVERSCAN = 6;

const CAT_OF_TARGET: Record<PickerTarget['kind'], 0 | 1 | 2> = {
  'panel-line': 0,
  inverter: 1,
  battery: 2,
};

const TITLE_OF_TARGET: Record<PickerTarget['kind'], string> = {
  'panel-line': '替换光伏板',
  inverter: '替换逆变器',
  battery: '选择储能',
};

function ProductRow({
  product,
  index,
  baseConfig,
  target,
  roof,
  catalog,
  rules,
  onSelect,
}: {
  product: Product;
  index: number;
  baseConfig: SystemConfig;
  target: PickerTarget;
  roof: Roof;
  catalog: Catalog;
  rules: Rules;
  onSelect: (p: Product) => void;
}) {
  // 每行只在挂载/产品变化时做一次整配置兼容推演；虚拟列表只挂载可见行。
  const report = useMemo(
    () => evaluateConfig(withReplacement(baseConfig, target, product, roof, catalog), roof, catalog, rules),
    [baseConfig, target, product, roof, catalog, rules],
  );
  const firstErr = report.errors[0];
  const badge = report.ok
    ? { cls: 'ok', text: '✓ 兼容可替换' }
    : firstErr
      ? { cls: 'bad', text: `${firstErr.code}` }
      : { cls: 'warn', text: '有提醒' };
  const statusTag = product.status === 0 ? <span className="pr-badge warn">已停售</span> : null;

  return (
    <button
      className="product-row"
      style={{ height: ROW_H, transform: `translateY(${index * ROW_H}px)` }}
      onClick={() => onSelect(product)}
      data-product-code={product.code}
      data-testid={`product-row-${product.code}`}
      title={report.ok ? '该型号替换后整体兼容' : report.issues.map((i) => i.message).join('；')}
    >
      <span className="pr-main">
        <span className="pr-name">{product.name}</span>
        <span className="pr-code mono">
          {product.code} · {product.model}
          {product.cat === 0 && product.dim ? ` · ${product.dim[0]}×${product.dim[1]}mm` : ''}
        </span>
        <span className="line-tags">
          <span className={`tag ${product.cat === 2 ? 'if-bat' : product.cat === 1 ? 'if-ac' : 'if-pv'}`}>
            {catalog.ifaceCode(product.if1)}
          </span>
          {product.cat === 1 && product.if2 !== 0 && <span className="tag if-ac">AC {catalog.ifaceCode(product.if2)}</span>}
          {product.cat === 1 && product.if3 !== 0 && <span className="tag if-bat">BAT {catalog.ifaceCode(product.if3)}</span>}
          <span className="tag">{product.cat === 0 ? `${product.power}W` : product.cat === 1 ? `${product.power / 1000}kW` : `${product.power / 1000}kWh`}</span>
        </span>
      </span>
      <span className="pr-right">
        <span className="pr-price mono">{formatFen(product.priceFen)}</span>
        <span className={`pr-badge ${badge.cls}`} data-row-badge={badge.cls}>{badge.text}</span>
        {statusTag}
      </span>
    </button>
  );
}

export default function ProductPicker() {
  const picker = useStore((s) => s.picker);
  const catalog = useStore((s) => s.catalog);
  const rules = useStore((s) => s.bootstrap?.rules);
  const roofs = useStore((s) => s.bootstrap?.roofs ?? []);
  const plan = useCurrentPlan();

  const [query, setQuery] = useState('');
  const [ifaceFilter, setIfaceFilter] = useState<number | 0>(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(520);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef(0);

  const target = picker?.target ?? null;
  const cat = target ? CAT_OF_TARGET[target.kind] : 0;
  const roof = plan ? roofs.find((r) => r.id === plan.roofId) ?? null : null;

  // 打开不同目标时重置搜索。
  const targetKey = target ? JSON.stringify(target) : '';
  useEffect(() => {
    setQuery('');
    setIfaceFilter(0);
    setScrollTop(0);
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  }, [targetKey]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, [picker?.target]);

  const results = useMemo(() => {
    if (!catalog) return [] as Product[];
    return catalog.search(query, cat, ifaceFilter);
  }, [catalog, query, cat, ifaceFilter]);

  const ifaceChips = useMemo(() => {
    if (!catalog) return [];
    const kind = cat === 2 ? 'bat' : 'pv';
    return catalog.pack.dicts.interfaces.filter((i) => i.kind === kind);
  }, [catalog, cat]);

  const onScroll = () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (viewportRef.current) setScrollTop(viewportRef.current.scrollTop);
    });
  };

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  // 查询/过滤变化时回到顶部。
  useEffect(() => {
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [query, ifaceFilter]);

  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const endIdx = Math.min(results.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);
  const visible = results.slice(startIdx, endIdx);

  const currentCode = (() => {
    if (!plan || !target) return '';
    if (target.kind === 'panel-line') return plan.config.panelLines.find((l) => l.id === target.lineId)?.code ?? '';
    if (target.kind === 'inverter') return plan.config.inverterCode ?? '';
    return plan.config.batteryCode ?? '';
  })();
  const currentProduct = catalog && currentCode ? catalog.byCode.get(currentCode) : undefined;

  return (
    <Drawer
      open={!!picker}
      onClose={closePicker}
      variant="full"
      title={target ? `${TITLE_OF_TARGET[target.kind]} · ${target.kind === 'panel-line' ? target.lineId : ''}` : '选择设备'}
      icon={<span style={{ fontSize: 22 }}>🔎</span>}
      testId="product-picker"
    >
      <div style={{ maxWidth: 780, margin: '0 auto' }}>
        <div className="picker-search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--ink-400)" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
          <input
            data-testid="picker-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`搜索型号 / 品牌 / 编号 / 功率，如 600、PV-000265、MC4-1500`}
            autoFocus
            aria-label="搜索设备"
          />
          {query && <button className="icon-btn dark" style={{ width: 32, height: 32 }} onClick={() => setQuery('')} aria-label="清空搜索">✕</button>}
        </div>

        <div className="filter-row">
          <button className={`filter-chip ${ifaceFilter === 0 ? 'active' : ''}`} onClick={() => setIfaceFilter(0)}>全部接口</button>
          {ifaceChips.map((i) => (
            <button
              key={i.id}
              className={`filter-chip ${ifaceFilter === i.id ? 'active' : ''}`}
              onClick={() => setIfaceFilter(ifaceFilter === i.id ? 0 : i.id)}
              data-testid={`iface-filter-${i.id}`}
            >
              {i.code}
            </button>
          ))}
          <span className="small muted" style={{ marginLeft: 'auto' }} data-testid="picker-result-count">
            {results.length.toLocaleString()} 款{currentProduct ? ` · 当前 ${currentProduct.code}` : ''}
          </span>
        </div>

        {!catalog || !plan || !roof || !rules ? (
          <div className="picker-loading">目录索引加载中…</div>
        ) : (
          <>
            <div
              className="virtual-viewport"
              ref={viewportRef}
              onScroll={onScroll}
              data-testid="picker--viewport"
              style={{ height: '56vh', minHeight: 320 }}
            >
              <div className="virtual-inner" style={{ height: results.length * ROW_H }}>
                {visible.map((p, i) => {
                  const index = startIdx + i;
                  return (
                    <ProductRow
                      key={p.code}
                      product={p}
                      index={index}
                      baseConfig={plan.config}
                      target={target!}
                      roof={roof}
                      catalog={catalog}
                      rules={rules}
                      onSelect={(prod) => replaceDevice(prod)}
                    />
                  );
                })}
                {results.length === 0 && (
                  <div className="empty-state" style={{ position: 'absolute', inset: 0 }}>
                    <div className="e-ico">🔍</div>
                    没有匹配型号，试试更短的关键词或清除接口筛选
                  </div>
                )}
              </div>
            </div>
            <p className="picker-foot">
              列表为虚拟化渲染（仅挂载可见行）；每行徽标按替换后的整方案实时推演。接口或额定功率不同的相似型号会标红并在主视图给出混装/不兼容原因。
            </p>
          </>
        )}
      </div>
    </Drawer>
  );
}
