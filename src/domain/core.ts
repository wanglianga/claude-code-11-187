// 领域核心：类型、目录包解码与索引、兼容校验引擎、报价引擎、格式化与目录 diff。
// 该文件不依赖 React / DOM，可被 UI、数据层与验证脚本共用同一套规则。

/* ============================== 类型 ============================== */

export type Cat = 0 | 1 | 2; // 0 光伏板 / 1 逆变器 / 2 储能

export interface IfaceDef {
  id: number;
  code: string;
  name: string;
  kind: 'pv' | 'ac' | 'bat';
  voltage: number;
}

export interface BrandDef {
  name: string;
  short: string;
}

export interface SeriesDef {
  code: string;
  name: string;
}

export interface PackDicts {
  brands: BrandDef[];
  panelSeries: SeriesDef[];
  inverterSeries: SeriesDef[];
  batterySeries: SeriesDef[];
  interfaces: IfaceDef[];
  dims: [number, number][];
}

/**
 * 列存行：
 * 0 id（类目内序号） 1 cat 2 brandIdx 3 seriesIdx
 * 4 power（板 W / 逆变器 AC W / 储能 Wh）
 * 5 if1（板=连接器；逆变器=直流 PV 口；储能=电池接口）
 * 6 if2（逆变器交流口，其余 0）
 * 7 if3（逆变器电池口，0=无）
 * 8 voltageClass 9 priceFen 10 status(1 在售/0 停售)
 * 11 dimIdx（板尺寸） 12 flags(bit0=该版本新增) 13 batPowerW（储能额定功率 W）
 */
export type PackRow = number[];

export interface CatalogPack {
  format: string;
  version: number;
  label: string;
  generatedAt: string;
  seed: number;
  counts: { panel: number; inverter: number; battery: number };
  dicts: PackDicts;
  rows: PackRow[];
}

export interface Product {
  code: string;
  id: number;
  cat: Cat;
  brandIdx: number;
  brand: string;
  brandShort: string;
  seriesCode: string;
  seriesName: string;
  model: string;
  name: string;
  power: number;
  if1: number;
  if2: number;
  if3: number;
  voltage: number;
  priceFen: number;
  status: 0 | 1;
  dimIdx: number;
  flags: number;
  batPowerW: number;
  dim: [number, number] | null;
  hay?: string;
}

export interface Port {
  no: number;
  code: string;
  name: string;
  kind: 'pv' | 'ac' | 'bat';
  ifaceId: number;
  maxPvW?: number;
  maxAcW?: number;
  maxPowerW?: number;
  maxEnergyWh?: number;
  x: number;
  y: number;
}

export interface Slot {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  portNo: number;
  row: number;
  col: number;
}

export interface Roof {
  id: string;
  code: string;
  name: string;
  size: 'S' | 'M' | 'L';
  widthM: number;
  depthM: number;
  areaM2: number;
  desc: string;
  viewBox: { w: number; h: number };
  slots: Slot[];
  ports: Port[];
}

export interface Rules {
  compat: { dcMaxRatio: number; dcMinRatio: number };
  pricing: {
    currency: string;
    laborPerPanelFen: number;
    laborPerInverterFen: number;
    laborPerBatteryFen: number;
    accessoriesFen: Record<string, number>;
  };
}

export interface PanelLine {
  id: string;
  portNo: number;
  code: string;
  slotIds: string[];
}

export interface SystemConfig {
  panelLines: PanelLine[];
  inverterCode: string | null;
  acPortNo: number | null;
  batteryCode: string | null;
  batPortNo: number | null;
}

export type QuoteRole = 'panel' | 'inverter' | 'battery';

export interface QuoteItem {
  role: QuoteRole;
  lineKey: string;
  code: string;
  name: string;
  model: string;
  qty: number;
  unitPriceFen: number;
  lineFen: number;
  spec: string;
}

export interface Capacity {
  kwp: number;
  acKw: number;
  kwh: number;
  panelCount: number;
  dcTotalW: number;
}

export interface QuoteSnapshot {
  quoteNo: string;
  catalogVersion: number;
  rulesVersion: number;
  pricedAt: string;
  currency: string;
  items: QuoteItem[];
  equipmentFen: number;
  laborFen: number;
  accessoriesFen: number;
  totalFen: number;
  capacity: Capacity;
}

export interface Plan {
  id: string;
  planNo: string;
  name: string;
  customer: string;
  roofId: string;
  catalogVersion: number;
  status: 'confirmed' | 'draft';
  source: 'seed' | 'user';
  createdAt: string;
  confirmedAt?: string;
  updatedAt: string;
  note?: string;
  config: SystemConfig;
  quote: QuoteSnapshot | null;
  capacity: Capacity;
}

export interface Bootstrap {
  app: string;
  dataFormat: number;
  generatedAt: string;
  rules: Rules;
  roofs: Roof[];
  plans: Plan[];
}

export interface MetaVersion {
  version: number;
  file: string;
  label: string;
  productCount: number;
  note?: string;
  changes?: {
    priceChanged: number;
    discontinued: number;
    added: number;
    successorCode: string;
    heroCode: string;
  };
}

export interface CatalogMeta {
  app: string;
  dataFormat: number;
  generatedAt: string;
  seed: number;
  latestVersion: number;
  versions: MetaVersion[];
  bootstrap: string;
}

export interface Issue {
  level: 'error' | 'warn';
  code: string;
  message: string;
  lineId?: string;
}

export interface CompatReport {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  issues: Issue[];
  capacity: Capacity;
}

/* ============================== 目录解码与索引 ============================== */

const CAT_PREFIX = ['PV', 'IV', 'BT'] as const;

export class Catalog {
  readonly pack: CatalogPack;
  readonly version: number;
  readonly products: Product[];
  readonly byCode = new Map<string, Product>();
  readonly byCat: [Product[], Product[], Product[]];
  readonly ifaces = new Map<number, IfaceDef>();
  private hayBuilt = 0;

  constructor(pack: CatalogPack) {
    this.pack = pack;
    this.version = pack.version;
    for (const d of pack.dicts.interfaces) this.ifaces.set(d.id, d);
    const buckets: [Product[], Product[], Product[]] = [[], [], []];
    this.products = pack.rows.map((row) => decodeRow(row, pack.dicts));
    for (const p of this.products) {
      this.byCode.set(p.code, p);
      buckets[p.cat].push(p);
    }
    this.byCat = buckets;
  }

  iface(id: number): IfaceDef | undefined {
    return this.ifaces.get(id);
  }

  ifaceCode(id: number): string {
    return this.ifaces.get(id)?.code ?? `IF#${id}`;
  }

  /** 小写搜索串（懒构建，避免冷启动时一次性为 18k 字符串付内存/CPU）。 */
  private haystack(p: Product): string {
    if (p.hay !== undefined) return p.hay;
    const parts = [
      p.code, p.model, p.name, p.brand, p.brandShort, p.seriesCode, p.seriesName,
      String(p.power), String(p.power / 1000),
      this.ifaceCode(p.if1), this.ifaceCode(p.if2), this.ifaceCode(p.if3),
      p.cat === 2 ? String(p.batPowerW) : '',
    ];
    p.hay = parts.join(' ').toLowerCase();
    this.hayBuilt += 1;
    return p.hay;
  }

  /**
   * 多 token 包含搜索；返回按相关度/编号排序的结果（调用方负责虚拟化与截断）。
   * 18k 行线性扫描 + 少量 token，桌面/手机均为毫秒级。
   */
  search(query: string, cat: Cat, ifaceId?: number | 0): Product[] {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = this.byCat[cat];
    const out: Product[] = [];
    for (const p of list) {
      if (ifaceId && p.if1 !== ifaceId) continue;
      if (tokens.length === 0) {
        out.push(p);
        continue;
      }
      const hay = this.haystack(p);
      let hit = true;
      for (const t of tokens) {
        if (!hay.includes(t)) {
          hit = false;
          break;
        }
      }
      if (hit) out.push(p);
    }
    if (tokens.length > 0) {
      // 编号/型号前缀精确命中优先，其次功率接近，最后保持编号顺序。
      out.sort((a, b) => {
        const aq = a.code.toLowerCase().startsWith(tokens[0]) || a.model.toLowerCase().startsWith(tokens[0]);
        const bq = b.code.toLowerCase().startsWith(tokens[0]) || b.model.toLowerCase().startsWith(tokens[0]);
        if (aq !== bq) return aq ? -1 : 1;
        return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
      });
    }
    return out;
  }

  diff(other: Catalog): CatalogDiff {
    const priceChanged: CatalogDiff['priceChanged'] = [];
    const discontinued: Product[] = [];
    const added: Product[] = [];
    for (const p of other.products) {
      const old = this.byCode.get(p.code);
      if (!old) {
        added.push(p);
      } else {
        if (old.priceFen !== p.priceFen) {
          priceChanged.push({ code: p.code, name: p.name, fromFen: old.priceFen, toFen: p.priceFen });
        }
        if (old.status === 1 && p.status === 0) discontinued.push(p);
      }
    }
    return { priceChanged, discontinued, added };
  }
}

export interface CatalogDiff {
  priceChanged: { code: string; name: string; fromFen: number; toFen: number }[];
  discontinued: Product[];
  added: Product[];
}

function decodeRow(row: PackRow, dicts: PackDicts): Product {
  const [id, cat, brandIdx, seriesIdx, power, if1, if2, if3, voltage, priceFen, status, dimIdx, flags, batPowerW] = row;
  const brand = dicts.brands[brandIdx];
  const seriesList = cat === 0 ? dicts.panelSeries : cat === 1 ? dicts.inverterSeries : dicts.batterySeries;
  const series = seriesList[seriesIdx];
  const code = `${CAT_PREFIX[cat]}-${String(id).padStart(6, '0')}`;
  let model: string;
  let name: string;
  if (cat === 0) {
    model = `${brand.short}-${series.code}-${power}`;
    name = `${brand.name} ${series.name} ${power}W 光伏板`;
  } else if (cat === 1) {
    model = `${brand.short}-${series.code}-${power / 1000}K`;
    name = `${brand.name} ${series.name} ${power / 1000}kW 逆变器`;
  } else {
    model = `${brand.short}-${series.code}-${power / 1000}H`;
    name = `${brand.name} ${series.name} ${power / 1000}kWh 储能`;
  }
  return {
    code, id, cat: cat as Cat, brandIdx, brand: brand.name, brandShort: brand.short,
    seriesCode: series.code, seriesName: series.name, model, name,
    power, if1, if2, if3, voltage, priceFen, status: status === 0 ? 0 : 1,
    dimIdx: dimIdx ?? 0, flags: flags ?? 0, batPowerW: batPowerW ?? 0,
    dim: cat === 0 ? dicts.dims[dimIdx] ?? null : null,
  };
}

/* ============================== 格式化 ============================== */

export function fenToYuan(fen: number): number {
  return fen / 100;
}

export function formatFen(fen: number): string {
  return `¥${(fen / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
}

export function formatFenCompact(fen: number): string {
  const yuan = fen / 100;
  if (yuan >= 10000) return `¥${(yuan / 10000).toFixed(2)}万`;
  return `¥${yuan.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ============================== 兼容校验引擎 ============================== */

export function roofById(roofs: Roof[], id: string): Roof {
  const r = roofs.find((x) => x.id === id);
  if (!r) throw new Error(`未知屋顶 ${id}`);
  return r;
}

/**
 * 对一份可移植配置做完整兼容校验。
 * 规则覆盖题目核心约束：
 *  - 同一方案内所有光伏串必须使用同型号板；接口或额定功率不同的相似型号严禁混装；
 *  - 板接口必须与所接入屋顶编号 PV 接口、逆变器直流口一致，且功率不超接口规格；
 *  - 逆变器交流口必须匹配所分配的屋顶编号 AC 接口与功率上限；
 *  - 直流总功率相对逆变器额定功率满足超配/低配区间；
 *  - 储能接口必须匹配逆变器电池口；在 L 屋顶还须匹配编号 BAT 接口的功率/容量规格。
 */
export function evaluateConfig(
  cfg: SystemConfig,
  roof: Roof,
  catalog: Catalog,
  rules: Rules,
): CompatReport {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const push = (list: Issue[], code: string, message: string, lineId?: string) =>
    list.push({ level: list === errors ? 'error' : 'warn', code, message, lineId });

  const panelProducts: Product[] = [];
  let panelCount = 0;
  let dcTotalW = 0;

  for (const line of cfg.panelLines) {
    const p = catalog.byCode.get(line.code);
    const port = roof.ports.find((x) => x.no === line.portNo);
    if (!p) {
      push(errors, 'PRODUCT_MISSING', `光伏串 ${line.id} 的型号 ${line.code} 不在当前目录中`);
      continue;
    }
    panelProducts.push(p);
    panelCount += line.slotIds.length;
    dcTotalW += p.power * line.slotIds.length;

    if (p.status === 0) {
      push(warnings, 'PRODUCT_DISCONTINUED', `${p.code}（${p.model}）在当前目录已停售；已确认方案仍按锁定快照复演`);
    }
    if (!port || port.kind !== 'pv') {
      push(errors, 'PORT_NOT_PV', `光伏串 ${line.id} 分配的 J${line.portNo} 不是光伏接口`, line.id);
    } else {
      if (p.if1 !== port.ifaceId) {
        push(errors, 'PORT_INTERFACE_MISMATCH',
          `接口不匹配：${p.model} 为 ${catalog.ifaceCode(p.if1)}，屋顶 ${port.code} 要求 ${catalog.ifaceCode(port.ifaceId)}`, line.id);
      }
      const lineW = p.power * line.slotIds.length;
      if (port.maxPvW && lineW > port.maxPvW) {
        push(errors, 'PORT_OVER_POWER',
          `J${port.no} 功率超限：本串 ${(lineW / 1000).toFixed(2)}kW，接口上限 ${(port.maxPvW / 1000).toFixed(1)}kW`, line.id);
      }
    }
  }

  // 混装检测：跨光伏串比对型号 / 接口 / 额定功率
  if (panelProducts.length > 1) {
    const first = panelProducts[0];
    cfg.panelLines.forEach((line, idx) => {
      if (idx === 0) return;
      const p = panelProducts[idx];
      if (p.code !== first.code) {
        if (p.if1 !== first.if1) {
          push(errors, 'MIX_INTERFACE',
            `严禁混装：${line.id} 的 ${p.model} 接口为 ${catalog.ifaceCode(p.if1)}，与首串 ${first.model} 的 ${catalog.ifaceCode(first.if1)} 不同`,
            line.id);
        }
        if (p.power !== first.power) {
          push(errors, 'MIX_POWER',
            `严禁混装：${line.id} 的 ${p.model} 额定 ${p.power}W，与首串 ${first.model} 的 ${first.power}W 不同`,
            line.id);
        }
        if (p.if1 === first.if1 && p.power === first.power) {
          push(errors, 'MIX_MODEL',
            `同接口同功率但型号不同：${p.model} 与 ${first.model} 不得混装，建议整阵列统一`, line.id);
        }
      }
    });
  }

  const inv = cfg.inverterCode ? catalog.byCode.get(cfg.inverterCode) : undefined;
  let acKw = 0;
  if (!cfg.inverterCode || !inv) {
    push(errors, 'NO_INVERTER', '尚未选择逆变器');
  } else {
    acKw = inv.power;
    if (inv.status === 0) {
      push(warnings, 'PRODUCT_DISCONTINUED', `${inv.code}（${inv.model}）在当前目录已停售`);
    }
    // 板 -> 逆变器直流口
    for (const p of panelProducts) {
      if (p.if1 !== inv.if1) {
        push(errors, 'INV_DC_INTERFACE_MISMATCH',
          `逆变器直流口为 ${catalog.ifaceCode(inv.if1)}，光伏板 ${p.model} 接口为 ${catalog.ifaceCode(p.if1)}`);
        break;
      }
      if (p.voltage > inv.voltage) {
        push(errors, 'INV_DC_VOLTAGE',
          `光伏系统电压 ${p.voltage}V 超过逆变器直流上限 ${inv.voltage}V`);
        break;
      }
    }
    // 直流功率配比
    if (panelCount > 0) {
      const ratio = dcTotalW / inv.power;
      if (dcTotalW > inv.power * rules.compat.dcMaxRatio) {
        push(errors, 'DC_OVERSIZE',
          `直流侧 ${(dcTotalW / 1000).toFixed(2)}kW 超过逆变器额定 ${(inv.power / 1000).toFixed(1)}kW 的 ${rules.compat.dcMaxRatio} 倍（配比 ${ratio.toFixed(2)}）`);
      } else if (dcTotalW < inv.power * rules.compat.dcMinRatio) {
        push(warnings, 'DC_UNDERSIZE',
          `直流侧 ${(dcTotalW / 1000).toFixed(2)}kW 偏低（配比 ${ratio.toFixed(2)}），逆变器容量利用率不足`);
      }
    }
    // 逆变器 -> 屋顶编号 AC 接口
    const acPort = cfg.acPortNo != null ? roof.ports.find((x) => x.no === cfg.acPortNo) : undefined;
    if (!acPort || acPort.kind !== 'ac') {
      push(errors, 'NO_AC_PORT', `未为逆变器分配屋顶编号交流接口（${roof.name} 可用 AC 接口：${roof.ports.filter((p) => p.kind === 'ac').map((p) => `J${p.no}`).join('、')}）`);
    } else {
      if (inv.if2 !== acPort.ifaceId) {
        push(errors, 'INV_AC_INTERFACE_MISMATCH',
          `逆变器交流口为 ${catalog.ifaceCode(inv.if2)}，${acPort.code} 要求 ${catalog.ifaceCode(acPort.ifaceId)}`);
      }
      if (acPort.maxAcW && inv.power > acPort.maxAcW) {
        push(errors, 'AC_PORT_OVER_POWER',
          `逆变器 ${(inv.power / 1000).toFixed(1)}kW 超过 ${acPort.code} 上限 ${(acPort.maxAcW / 1000).toFixed(1)}kW`);
      }
    }
  }

  const bat = cfg.batteryCode ? catalog.byCode.get(cfg.batteryCode) : undefined;
  let kwh = 0;
  if (cfg.batteryCode) {
    if (!bat) {
      push(errors, 'PRODUCT_MISSING', `储能型号 ${cfg.batteryCode} 不在当前目录中`);
    } else {
      kwh = bat.power;
      if (bat.status === 0) {
        push(warnings, 'PRODUCT_DISCONTINUED', `${bat.code}（${bat.model}）在当前目录已停售`);
      }
      if (!inv) {
        push(errors, 'BAT_NO_INVERTER', '配置储能需要先选择带电池口的逆变器');
      } else if (inv.if3 === 0) {
        push(errors, 'BAT_INV_NO_PORT', `逆变器 ${inv.model} 无电池接口，无法接入储能 ${bat.model}`);
      } else if (bat.if1 !== inv.if3) {
        push(errors, 'BAT_INV_INTERFACE',
          `储能接口 ${catalog.ifaceCode(bat.if1)} 与逆变器电池口 ${catalog.ifaceCode(inv.if3)} 不同，不能混接`);
      }
      if (inv && bat.batPowerW > inv.power) {
        push(warnings, 'BAT_POWER_EXCEEDS_INV',
          `储能额定功率 ${(bat.batPowerW / 1000).toFixed(1)}kW 高于逆变器额定 ${(inv.power / 1000).toFixed(1)}kW`);
      }
      const batPort = cfg.batPortNo != null ? roof.ports.find((x) => x.no === cfg.batPortNo) : undefined;
      if (batPort) {
        if (batPort.kind !== 'bat' || bat.if1 !== batPort.ifaceId) {
          push(errors, 'BAT_PORT_INTERFACE',
            `储能接口 ${catalog.ifaceCode(bat.if1)} 与屋顶 ${batPort.code} 要求 ${catalog.ifaceCode(batPort.ifaceId)} 不一致`);
        }
        if (batPort.maxPowerW && bat.batPowerW > batPort.maxPowerW) {
          push(errors, 'BAT_PORT_POWER',
            `储能功率 ${(bat.batPowerW / 1000).toFixed(1)}kW 超过 ${batPort.code} 上限 ${(batPort.maxPowerW / 1000).toFixed(1)}kW`);
        }
        if (batPort.maxEnergyWh && bat.power > batPort.maxEnergyWh) {
          push(errors, 'BAT_PORT_ENERGY',
            `储能容量 ${(bat.power / 1000).toFixed(1)}kWh 超过 ${batPort.code} 上限 ${(batPort.maxEnergyWh / 1000).toFixed(0)}kWh`);
        }
      } else if (roof.ports.some((p) => p.kind === 'bat')) {
        push(warnings, 'BAT_PORT_UNASSIGNED', '屋顶带有编号储能接口但未分配，储能将仅经逆变器接入');
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    issues: [...errors, ...warnings],
    capacity: {
      kwp: Math.round((dcTotalW / 1000) * 100) / 100,
      acKw: acKw / 1000,
      kwh: kwh / 1000,
      panelCount,
      dcTotalW,
    },
  };
}

/* ============================== 报价引擎 ============================== */

export interface QuoteResult {
  items: QuoteItem[];
  equipmentFen: number;
  laborFen: number;
  accessoriesFen: number;
  totalFen: number;
  capacity: Capacity;
}

export function computeQuote(cfg: SystemConfig, roof: Roof, catalog: Catalog, rules: Rules): QuoteResult {
  const items: QuoteItem[] = [];
  for (const line of cfg.panelLines) {
    const p = catalog.byCode.get(line.code);
    if (!p) continue;
    items.push({
      role: 'panel', lineKey: line.id, code: p.code, name: p.name, model: p.model,
      qty: line.slotIds.length, unitPriceFen: p.priceFen, lineFen: p.priceFen * line.slotIds.length,
      spec: `${p.power}W · ${catalog.ifaceCode(p.if1)}${p.dim ? ` · ${p.dim[0]}×${p.dim[1]}mm` : ''}`,
    });
  }
  if (cfg.inverterCode) {
    const p = catalog.byCode.get(cfg.inverterCode);
    if (p) {
      items.push({
        role: 'inverter', lineKey: 'inv', code: p.code, name: p.name, model: p.model,
        qty: 1, unitPriceFen: p.priceFen, lineFen: p.priceFen,
        spec: `${p.power / 1000}kW · DC ${catalog.ifaceCode(p.if1)} / AC ${catalog.ifaceCode(p.if2)}${p.if3 ? ` / BAT ${catalog.ifaceCode(p.if3)}` : ''}`,
      });
    }
  }
  if (cfg.batteryCode) {
    const p = catalog.byCode.get(cfg.batteryCode);
    if (p) {
      items.push({
        role: 'battery', lineKey: 'bat', code: p.code, name: p.name, model: p.model,
        qty: 1, unitPriceFen: p.priceFen, lineFen: p.priceFen,
        spec: `${p.power / 1000}kWh · ${catalog.ifaceCode(p.if1)} · ${p.batPowerW / 1000}kW`,
      });
    }
  }
  const equipmentFen = items.reduce((s, i) => s + i.lineFen, 0);
  const panelCount = cfg.panelLines.reduce((s, l) => s + l.slotIds.length, 0);
  const laborFen =
    panelCount * rules.pricing.laborPerPanelFen
    + (cfg.inverterCode ? rules.pricing.laborPerInverterFen : 0)
    + (cfg.batteryCode ? rules.pricing.laborPerBatteryFen : 0);
  const accessoriesFen = rules.pricing.accessoriesFen[roof.id] ?? 0;
  const report = evaluateConfig(cfg, roof, catalog, rules);
  return {
    items, equipmentFen, laborFen, accessoriesFen,
    totalFen: equipmentFen + laborFen + accessoriesFen,
    capacity: report.capacity,
  };
}

/** 用当前目录价格重估一份方案（不修改已保存快照），用于版本对比。 */
export function repricePlan(plan: Plan, roof: Roof, catalog: Catalog, rules: Rules): QuoteResult {
  return computeQuote(plan.config, roof, catalog, rules);
}

/* ============================== 新方案默认配置 ============================== */

/**
 * 为指定屋顶生成一份默认可用配置：每个 PV 编号接口一个光伏串（同型号板铺满该区域槽位），
 * 自动选配接口/功率匹配的逆变器与（L 屋顶）储能。
 */
export function buildDefaultConfig(roof: Roof, catalog: Catalog, rules: Rules): SystemConfig {
  const pvPorts = roof.ports.filter((p) => p.kind === 'pv').sort((a, b) => a.no - b.no);
  const panelLines: PanelLine[] = [];
  let chosenPanel: Product | null = null;

  for (const port of pvPorts) {
    const regionSlots = roof.slots.filter((s) => s.portNo === port.no);
    // 默认铺设约 85% 槽位，保留空位供现场拖动调整（也便于验证拖拽帧率）。
    const qty = Math.max(1, Math.floor(regionSlots.length * 0.85));
    if (!chosenPanel) {
      const candidates = catalog.byCat[0].filter(
        (p) => p.status === 1 && p.if1 === port.ifaceId && qty * p.power <= (port.maxPvW ?? Infinity),
      );
      // 选利用率最高且价格适中的：在不超限前提下取功率最大的一档中编号最小者。
      candidates.sort((a, b) => b.power - a.power || (a.code < b.code ? -1 : 1));
      chosenPanel = candidates[0] ?? null;
    }
    if (chosenPanel) {
      panelLines.push({
        id: `L${port.no}`,
        portNo: port.no,
        code: chosenPanel.code,
        slotIds: regionSlots.slice(0, qty).map((s) => s.id),
      });
    }
  }

  const dcTotalW = panelLines.reduce((s, l) => {
    const p = catalog.byCode.get(l.code);
    return s + (p ? p.power * l.slotIds.length : 0);
  }, 0);
  const panelIface = chosenPanel?.if1 ?? 1;

  // 逆变器：直流口匹配；功率满足配比下限；交流口能在屋顶 AC 接口中找到归属。
  const acPorts = roof.ports.filter((p) => p.kind === 'ac');
  const invCandidates = catalog.byCat[1].filter((p) => {
    if (p.status !== 1 || p.if1 !== panelIface) return false;
    if (dcTotalW > p.power * rules.compat.dcMaxRatio) return false;
    if (dcTotalW < p.power * rules.compat.dcMinRatio) return false;
    return acPorts.some((ap) => ap.ifaceId === p.if2 && (ap.maxAcW ?? Infinity) >= p.power);
  });
  invCandidates.sort((a, b) => {
    // 优先额定功率最接近 dcTotal/1.15 的，其次无电池口的通用机型，最后编号。
    const target = dcTotalW / 1.15;
    const da = Math.abs(a.power - target) + (a.if3 === 0 ? 0 : 1200);
    const db = Math.abs(b.power - target) + (b.if3 === 0 ? 0 : 1200);
    return da - db || (a.code < b.code ? -1 : 1);
  });
  const inv = invCandidates[0] ?? null;

  let acPortNo: number | null = null;
  if (inv) {
    const ap = acPorts
      .filter((p) => p.ifaceId === inv.if2 && (p.maxAcW ?? Infinity) >= inv.power)
      .sort((a, b) => a.no - b.no)[0];
    acPortNo = ap?.no ?? null;
  }

  // L 屋顶带编号 BAT 接口时，默认配一台匹配的高压储能。
  let batteryCode: string | null = null;
  let batPortNo: number | null = null;
  const batPort = roof.ports.find((p) => p.kind === 'bat');
  if (batPort && inv && inv.if3 !== 0) {
    const bats = catalog.byCat[2].filter((p) =>
      p.status === 1 && p.if1 === batPort.ifaceId
      && p.if1 === inv.if3
      && p.batPowerW <= (batPort.maxPowerW ?? Infinity)
      && p.power <= (batPort.maxEnergyWh ?? Infinity));
    bats.sort((a, b) => Math.abs(a.power - 15000) - Math.abs(b.power - 15000) || (a.code < b.code ? -1 : 1));
    const bat = bats[0];
    if (bat) {
      batteryCode = bat.code;
      batPortNo = batPort.no;
    }
  }

  return { panelLines, inverterCode: inv?.code ?? null, acPortNo, batteryCode, batPortNo };
}

/** 替换设备时给出候选配置的自动归属（AC/BAT 接口重选），供 Picker 预览与 action 使用。 */
export function withReplacement(
  cfg: SystemConfig,
  target: { kind: 'panel-line'; lineId: string } | { kind: 'inverter' } | { kind: 'battery' },
  product: Product,
  roof: Roof,
  catalog: Catalog,
): SystemConfig {
  const next: SystemConfig = structuredClone(cfg);
  if (target.kind === 'panel-line') {
    const line = next.panelLines.find((l) => l.id === target.lineId);
    if (line) line.code = product.code;
    return next;
  }
  if (target.kind === 'inverter') {
    next.inverterCode = product.code;
    const acPort = roof.ports
      .filter((p) => p.kind === 'ac' && p.ifaceId === product.if2 && (p.maxAcW ?? Infinity) >= product.power)
      .sort((a, b) => a.no - b.no)[0];
    next.acPortNo = acPort?.no ?? null;
    // 新逆变器没有电池口时，移除储能归属但保留选择会触发校验错误；这里清空储能。
    if (product.if3 === 0) {
      next.batteryCode = null;
      next.batPortNo = null;
    } else if (next.batteryCode) {
      const bat = catalog.byCode.get(next.batteryCode);
      if (bat && bat.if1 !== product.if3) {
        next.batteryCode = null;
        next.batPortNo = null;
      }
    }
    return next;
  }
  // battery
  next.batteryCode = product.code;
  const batPort = roof.ports.find((p) => p.kind === 'bat' && p.ifaceId === product.if1
    && (p.maxPowerW ?? Infinity) >= product.batPowerW
    && (p.maxEnergyWh ?? Infinity) >= product.power);
  next.batPortNo = batPort?.no ?? null;
  return next;
}

/** 把所有光伏串统一为指定型号（混装纠错的一键操作）。 */
export function unifyPanelLines(cfg: SystemConfig, code: string): SystemConfig {
  const next = structuredClone(cfg);
  for (const l of next.panelLines) l.code = code;
  return next;
}

export function makeQuoteNo(planId: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `QT-${stamp}-${planId.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`;
}
