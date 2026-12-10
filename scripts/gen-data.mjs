// 确定性数据生成器：产出静态发布所需的全部数据文件。
// 运行：node scripts/gen-data.mjs  （或 npm run gen:data）
//
// 产物（public/data/，Vite 构建时原样拷贝到 dist/data/）：
//   meta.json            目录版本清单（两版）
//   bootstrap.json       计价/兼容规则 + 三种屋顶（含编号接口）+ 12 份已确认方案（含报价快照）
//   catalog-v1.pack.json 第一版目录：18,000 款板/逆变器/储能（列存压缩包）
//   catalog-v2.pack.json 第二版目录：调价/停售/新增与继任型号
//
// 设计要点：
//  - 固定随机种子，任何人重建出的字节一致（可复现构建）。
//  - 目录采用“字典 + 列存行数组”的紧凑包，18k 款的原始 JSON 体积可控。
//  - 12 份方案内嵌报价快照（价格、型号、容量、规则版本），与当前目录版本解耦，
//    目录升级后已确认报价仍按当时设备与价格复演。

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'public', 'data');
mkdirSync(OUT, { recursive: true });

const GENERATED_AT = '2026-12-10T00:00:00.000Z';
const SEED = 20261210;

// 确定性哈希 -> [0,1)
function hash01(n) {
  const x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return ((x ^ (x >>> 13)) >>> 0) / 4294967296;
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const writeJson = (name, obj) => {
  const text = JSON.stringify(obj);
  writeFileSync(resolve(OUT, name), text, 'utf8');
  const gz = gzipSync(Buffer.from(text, 'utf8'), { level: 9 });
  console.log(
    `  ${name.padEnd(22)} raw=${(Buffer.byteLength(text) / 1024).toFixed(1).padStart(8)} KiB  gzip=${(gz.length / 1024).toFixed(1).padStart(7)} KiB`,
  );
  return { bytes: Buffer.byteLength(text), gzip: gz.length };
};

/* ------------------------------------------------------------------ */
/* 字典：接口（带编号 id）、品牌、系列、面板尺寸                          */
/* ------------------------------------------------------------------ */

const INTERFACES = [
  { id: 1, code: 'PV-MC4-1000', name: 'MC4 光伏直流 1000V', kind: 'pv', voltage: 1000 },
  { id: 2, code: 'PV-MC4-1500', name: 'MC4 光伏直流 1500V', kind: 'pv', voltage: 1500 },
  { id: 3, code: 'AC-230-1P', name: '230V 单相交流', kind: 'ac', voltage: 230 },
  { id: 4, code: 'AC-400-3P', name: '400V 三相交流', kind: 'ac', voltage: 400 },
  { id: 5, code: 'BAT-LV48', name: '48V 低压储能接口', kind: 'bat', voltage: 48 },
  { id: 6, code: 'BAT-HV400', name: '400V 高压储能接口', kind: 'bat', voltage: 400 },
];

const BRANDS = [
  { name: 'SunFrost', short: 'SF' },
  { name: 'VoltArc', short: 'VA' },
  { name: 'HelioCore', short: 'HC' },
  { name: 'NorthPeak', short: 'NP' },
  { name: 'LumenRack', short: 'LR' },
  { name: 'AxiomPV', short: 'AP' },
  { name: 'SolarisPro', short: 'SP' },
  { name: 'KiteEnergy', short: 'KE' },
  { name: 'TerraVolt', short: 'TV' },
  { name: 'BluePeak', short: 'BP' },
  { name: 'ZenithSun', short: 'ZS' },
  { name: 'CobaltCell', short: 'CC' },
];

const PANEL_SERIES = [
  { code: 'AUR', name: 'Aurora 极光' },
  { code: 'VTX', name: 'Vertex 顶点' },
  { code: 'HLX', name: 'Helix 螺旋' },
  { code: 'CRS', name: 'Crest 峰脊' },
  { code: 'MNX', name: 'MonoX 单晶' },
  { code: 'PWV', name: 'PowerWave 功率波' },
  { code: 'STR', name: 'SunTerra 大地' },
  { code: 'BLR', name: 'BlueRay 蓝射线' },
  { code: 'ZNT', name: 'Zenith 天顶' },
  { code: 'FRG', name: 'Forge 锻造' },
];

const INVERTER_SERIES = [
  { code: 'STR', name: 'Stream 流' },
  { code: 'FLW', name: 'Flow 涌' },
  { code: 'GLK', name: 'GridLink 并网' },
  { code: 'PWC', name: 'PowerCore 核' },
  { code: 'VLM', name: 'VoltMaster 压控' },
  { code: 'SYN', name: 'Sync 同步' },
  { code: 'PHS', name: 'Phase 相' },
  { code: 'EDG', name: 'Edge 锐' },
];

const BATTERY_SERIES = [
  { code: 'STO', name: 'Store 仓' },
  { code: 'RSV', name: 'Reserve 备' },
  { code: 'VLT', name: 'Vault 库' },
  { code: 'CPK', name: 'CellPack 电芯包' },
  { code: 'EBK', name: 'EnergyBank 能量银行' },
  { code: 'HBR', name: 'Harbor 港湾' },
  { code: 'ATL', name: 'Atlas 擎' },
  { code: 'KEP', name: 'Keep 恒' },
];

// 面板外形尺寸（毫米，宽×高），按功率档选取
const PANEL_DIMS = [
  [1722, 1134],
  [1762, 1134],
  [1850, 1160],
  [1950, 1134],
  [2094, 1134],
  [2278, 1134],
  [2384, 1303],
];

/* ------------------------------------------------------------------ */
/* 业务规则（同时序列化进 bootstrap，前端与验证脚本共用同一份常量）        */
/* ------------------------------------------------------------------ */

const RULES = {
  compat: {
    // 直流侧/逆变器额定功率允许区间：超配上限 1.3，低配下限 0.3
    dcMaxRatio: 1.3,
    dcMinRatio: 0.3,
  },
  pricing: {
    currency: 'CNY',
    laborPerPanelFen: 12000, // 每块板安装人工 ¥120
    laborPerInverterFen: 35000, // 每台逆变器 ¥350
    laborPerBatteryFen: 20000, // 每台储能 ¥200
    accessoriesFen: { 'R-S': 68000, 'R-M': 128000, 'R-L': 198000 }, // 辅材/并网手续
  },
};

/* ------------------------------------------------------------------ */
/* 三种屋顶：网格槽位 + 带编号接口（含接口类型与功率规格）               */
/* ------------------------------------------------------------------ */

function makeSlots({ cols, rows, x0, y0, slotW, slotH, gapX, gapY, regionByCell }) {
  const slots = [];
  let n = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      n += 1;
      const id = `SL${String(n).padStart(2, '0')}`;
      slots.push({
        id,
        x: x0 + c * (slotW + gapX),
        y: y0 + r * (slotH + gapY),
        w: slotW,
        h: slotH,
        portNo: regionByCell(r, c),
        row: r,
        col: c,
      });
    }
  }
  return slots;
}

const ROOFS = [
  {
    id: 'R-S',
    code: 'ROOF-S',
    name: '青瓦小院 · S',
    size: 'S',
    widthM: 7.2,
    depthM: 5.4,
    areaM2: 38.9,
    desc: '单层小院坡屋顶，12 个板位，单路光伏接口。',
    viewBox: { w: 980, h: 640 },
    slots: makeSlots({
      cols: 6, rows: 2, x0: 85, y0: 96, slotW: 120, slotH: 78, gapX: 18, gapY: 24,
      regionByCell: () => 1,
    }),
    ports: [
      { no: 1, code: 'J1', name: '光伏串接口 J1', kind: 'pv', ifaceId: 1, maxPvW: 8000, x: 130, y: 560 },
      { no: 2, code: 'J2', name: '并网交流接口 J2', kind: 'ac', ifaceId: 3, maxAcW: 8000, x: 850, y: 560 },
    ],
  },
  {
    id: 'R-M',
    code: 'ROOF-M',
    name: '双坡民居 · M',
    size: 'M',
    widthM: 10.8,
    depthM: 7.2,
    areaM2: 77.8,
    desc: '双坡屋顶，24 个板位分左右两串，备三相/单相交流接口。',
    viewBox: { w: 980, h: 640 },
    slots: makeSlots({
      cols: 6, rows: 4, x0: 90, y0: 74, slotW: 120, slotH: 70, gapX: 16, gapY: 18,
      regionByCell: (_r, c) => (c < 3 ? 1 : 2),
    }),
    ports: [
      { no: 1, code: 'J1', name: '左坡光伏串 J1', kind: 'pv', ifaceId: 2, maxPvW: 12000, x: 150, y: 566 },
      { no: 2, code: 'J2', name: '右坡光伏串 J2', kind: 'pv', ifaceId: 2, maxPvW: 12000, x: 400, y: 566 },
      { no: 3, code: 'J3', name: '三相并网 J3', kind: 'ac', ifaceId: 4, maxAcW: 15000, x: 650, y: 566 },
      { no: 4, code: 'J4', name: '单相并网 J4', kind: 'ac', ifaceId: 3, maxAcW: 8000, x: 868, y: 566 },
    ],
  },
  {
    id: 'R-L',
    code: 'ROOF-L',
    name: '厂房屋顶 · L',
    size: 'L',
    widthM: 16.2,
    depthM: 9.6,
    areaM2: 155.5,
    desc: '厂房大屋顶，40 个板位分三串，含三相并网与高压储能接口。',
    viewBox: { w: 980, h: 680 },
    slots: makeSlots({
      cols: 8, rows: 5, x0: 73, y0: 60, slotW: 92, slotH: 62, gapX: 14, gapY: 16,
      regionByCell: (r) => (r <= 1 ? 1 : r === 2 ? 2 : 3),
    }),
    ports: [
      { no: 1, code: 'J1', name: '一区光伏串 J1', kind: 'pv', ifaceId: 2, maxPvW: 12000, x: 190, y: 520 },
      { no: 2, code: 'J2', name: '二区光伏串 J2', kind: 'pv', ifaceId: 2, maxPvW: 12000, x: 430, y: 520 },
      { no: 3, code: 'J3', name: '三区光伏串 J3', kind: 'pv', ifaceId: 2, maxPvW: 12000, x: 670, y: 520 },
      { no: 4, code: 'J4', name: '三相并网 J4', kind: 'ac', ifaceId: 4, maxAcW: 20000, x: 230, y: 628 },
      { no: 5, code: 'J5', name: '高压储能 J5', kind: 'bat', ifaceId: 6, maxPowerW: 10000, maxEnergyWh: 30000, x: 490, y: 628 },
      { no: 6, code: 'J6', name: '单相并网 J6', kind: 'ac', ifaceId: 3, maxAcW: 10000, x: 750, y: 628 },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* 生成 18,000 款基础目录行（v1 = 基础行；v2 在其上做确定性演进）          */
/* 行数组列定义见 src/domain/core.ts 的 PackRow 注释。                   */
/* ------------------------------------------------------------------ */

const PANEL_COUNT = 11000;
const INVERTER_COUNT = 3500;
const BATTERY_COUNT = 3500;
const RATING_W = [3000, 3600, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 20000];
const BAT_WH = [5000, 7500, 10000, 12000, 15000, 20000, 25000, 30000];
const BAT_POWER_W = [3000, 5000, 6000, 8000, 10000];

function generateBaseRows() {
  const rows = [];

  // 光伏板 11,000（属性沿独立模轴分配，保证任意 功率×接口×品牌 组合都有货）
  for (let j = 0; j < PANEL_COUNT; j += 1) {
    const power = 380 + (j % 55) * 5; // 380..650W，步长 5
    const if1 = j % 3 === 0 ? 2 : 1; // 约 1/3 为 1500V
    const dimIdx = Math.min(PANEL_DIMS.length - 1, Math.max(0, Math.floor(power / 50) - 7));
    // priceFen = 功率W × 每瓦单价(0.88~1.30 元/W) × 100
    const priceFen = Math.round(power * (88 + hash01(j + 1) * 42)) + (j % BRANDS.length) * 200;
    rows.push([j + 1, 0, j % BRANDS.length, Math.floor(j / BRANDS.length) % PANEL_SERIES.length,
      power, if1, 0, 0, INTERFACES[if1 - 1].voltage, priceFen, 1, dimIdx, 0, 0]);
  }

  // 逆变器 3,500（k = 同功率档内序号；三个接口沿 k 的独立模轴分配，保证方案所需组合可构造）
  for (let j = 0; j < INVERTER_COUNT; j += 1) {
    const power = RATING_W[j % RATING_W.length];
    const k = Math.floor(j / RATING_W.length);
    const if1 = k % 2 === 0 ? 2 : 1; // 直流口 1000/1500
    const if2 = power <= 6000
      ? (k % 5 === 0 ? 4 : 3) // 小功率以单相为主
      : (k % 5 === 0 ? 3 : 4); // 大功率以三相为主
    const t = k % 7;
    const if3 = t === 0
      ? 0 // 无电池接口
      : (power > 8000 ? 6 : (t <= 3 ? 5 : 6)); // 小功率混合机部分带 48V 口
    const brandIdx = j % BRANDS.length;
    const priceYuan = (power / 1000) * (900 + hash01(j + 2) * 1100) + 800 + brandIdx * 60;
    const priceFen = Math.round(priceYuan * 100);
    rows.push([j + 1, 1, brandIdx, Math.floor(j / BRANDS.length) % INVERTER_SERIES.length,
      power, if1, if2, if3, INTERFACES[if1 - 1].voltage, priceFen, 1, 0, 0, 0]);
  }

  // 储能 3,500（容量沿 j%8，额定功率沿块序号 k%5，接口以原生电压为主、少量交叉）
  for (let j = 0; j < BATTERY_COUNT; j += 1) {
    const wh = BAT_WH[j % BAT_WH.length];
    const k = Math.floor(j / BAT_WH.length);
    const nativeIface = wh <= 12000 ? 5 : 6;
    const crossIface = wh <= 12000 ? 6 : 5;
    const if1 = k % 4 === 0 ? crossIface : nativeIface;
    const powerW = BAT_POWER_W[k % BAT_POWER_W.length];
    const brandIdx = j % BRANDS.length;
    const priceYuan = (wh / 1000) * (750 + hash01(j + 3) * 650) + 600 + brandIdx * 80;
    const priceFen = Math.round(priceYuan * 100);
    rows.push([j + 1, 2, brandIdx, Math.floor(j / BRANDS.length) % BATTERY_SERIES.length,
      wh, if1, 0, 0, INTERFACES[if1 - 1].voltage, priceFen, 1, 0, 0, powerW]);
  }

  return rows;
}

/* 与前端 decoder 保持一致的行 -> 产品对象（仅生成器内部使用） */
const CAT_PREFIX = ['PV', 'IV', 'BT'];
const CAT_SERIES = [PANEL_SERIES, INVERTER_SERIES, BATTERY_SERIES];

function decodeRow(row) {
  const [id, cat, brandIdx, seriesIdx, power, if1, if2, if3, voltage, priceFen, status, dimIdx, flags, batPowerW] = row;
  const brand = BRANDS[brandIdx];
  const series = CAT_SERIES[cat][seriesIdx];
  const code = `${CAT_PREFIX[cat]}-${String(id).padStart(6, '0')}`;
  let model;
  let name;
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
    code, id, cat, brandIdx, brand: brand.name, brandShort: brand.short,
    seriesCode: series.code, seriesName: series.name, model, name,
    power, if1, if2, if3, voltage, priceFen, status, dimIdx, flags: flags ?? 0,
    batPowerW: cat === 2 ? batPowerW ?? 0 : 0,
    dim: cat === 0 ? PANEL_DIMS[dimIdx] : null,
  };
}

function makePack(version, label, rows) {
  return {
    format: 'solar-catalog-pack/1',
    version,
    label,
    generatedAt: GENERATED_AT,
    seed: SEED,
    counts: { panel: PANEL_COUNT, inverter: INVERTER_COUNT, battery: BATTERY_COUNT },
    dicts: {
      brands: BRANDS,
      panelSeries: PANEL_SERIES,
      inverterSeries: INVERTER_SERIES,
      batterySeries: BATTERY_SERIES,
      interfaces: INTERFACES,
      dims: PANEL_DIMS,
    },
    rows,
  };
}

/* ------------------------------------------------------------------ */
/* 报价计算（与 src/domain/core.ts 的 computeQuote 同规则）              */
/* ------------------------------------------------------------------ */

function computeQuote(planLike, productsByCode, rules) {
  const items = [];
  for (const line of planLike.config.panelLines) {
    const p = productsByCode.get(line.code);
    items.push({
      role: 'panel', lineKey: line.id, code: p.code, name: p.name, model: p.model,
      qty: line.slotIds.length, unitPriceFen: p.priceFen,
      lineFen: p.priceFen * line.slotIds.length,
      spec: `${p.power}W · ${INTERFACES[p.if1 - 1].code}`,
    });
  }
  if (planLike.config.inverterCode) {
    const p = productsByCode.get(planLike.config.inverterCode);
    items.push({
      role: 'inverter', lineKey: 'inv', code: p.code, name: p.name, model: p.model,
      qty: 1, unitPriceFen: p.priceFen, lineFen: p.priceFen,
      spec: `${p.power / 1000}kW · DC ${INTERFACES[p.if1 - 1].code} / AC ${INTERFACES[p.if2 - 1].code}${p.if3 ? ` / BAT ${INTERFACES[p.if3 - 1].code}` : ''}`,
    });
  }
  if (planLike.config.batteryCode) {
    const p = productsByCode.get(planLike.config.batteryCode);
    items.push({
      role: 'battery', lineKey: 'bat', code: p.code, name: p.name, model: p.model,
      qty: 1, unitPriceFen: p.priceFen, lineFen: p.priceFen,
      spec: `${p.power / 1000}kWh · ${INTERFACES[p.if1 - 1].code} · ${p.batPowerW ? p.batPowerW / 1000 + 'kW' : ''}`,
    });
  }
  const equipmentFen = items.reduce((s, i) => s + i.lineFen, 0);
  const panelCount = planLike.config.panelLines.reduce((s, l) => s + l.slotIds.length, 0);
  const laborFen = panelCount * rules.pricing.laborPerPanelFen
    + (planLike.config.inverterCode ? rules.pricing.laborPerInverterFen : 0)
    + (planLike.config.batteryCode ? rules.pricing.laborPerBatteryFen : 0);
  const accessoriesFen = rules.pricing.accessoriesFen[planLike.roofId];
  const totalFen = equipmentFen + laborFen + accessoriesFen;

  const panelW = planLike.config.panelLines.reduce((s, l) => {
    const p = productsByCode.get(l.code);
    return s + p.power * l.slotIds.length;
  }, 0);
  const inv = planLike.config.inverterCode ? productsByCode.get(planLike.config.inverterCode) : null;
  const bat = planLike.config.batteryCode ? productsByCode.get(planLike.config.batteryCode) : null;
  return {
    items, equipmentFen, laborFen, accessoriesFen, totalFen,
    capacity: {
      kwp: Math.round((panelW / 1000) * 100) / 100,
      acKw: inv ? inv.power / 1000 : 0,
      kwh: bat ? bat.power / 1000 : 0,
    },
  };
}

/* ------------------------------------------------------------------ */
/* 12 份已确认方案                                                      */
/* ------------------------------------------------------------------ */

const PLAN_SPECS = [
  {
    id: 'PL-01', planNo: 'FA-2026-1103-01', name: '周家小院', customer: '周建国', roofId: 'R-S',
    confirmedAt: '2026-11-03T10:24:00+08:00',
    panels: [{ portNo: 1, power: 500, iface: 1, count: 12 }],
    inverter: { power: 6000, if1: 1, if2: 3, if3: 0 }, battery: null,
    note: '首套样板：纯光伏 + 单相并网，无储能。',
  },
  {
    id: 'PL-02', planNo: 'FA-2026-1105-02', name: '林记杂货铺', customer: '林秀兰', roofId: 'R-S',
    confirmedAt: '2026-11-05T15:02:00+08:00',
    panels: [{ portNo: 1, power: 580, iface: 1, count: 10 }],
    inverter: { power: 5000, if1: 1, if2: 3, if3: 5 },
    battery: { wh: 10000, if1: 5, maxPowerW: 5000 },
    note: '商铺白天营业，配 10kWh 低压储能应对晚间用电。',
  },
  {
    id: 'PL-03', planNo: 'FA-2026-1106-03', name: '河畔民宿', customer: '沈一舟', roofId: 'R-S',
    confirmedAt: '2026-11-06T09:41:00+08:00',
    panels: [{ portNo: 1, power: 400, iface: 1, count: 12 }],
    inverter: { power: 4000, if1: 1, if2: 3, if3: 5 },
    battery: { wh: 5000, if1: 5, maxPowerW: 4000 },
    note: '预算敏感型民宿，满铺低成本小板 + 5kWh 备电。',
  },
  {
    id: 'PL-04', planNo: 'FA-2026-1108-04', name: '青禾农场', customer: '赵青禾', roofId: 'R-M',
    confirmedAt: '2026-11-08T14:18:00+08:00',
    panels: [{ portNo: 1, power: 600, iface: 2, count: 12, brandIdx: 0 }, { portNo: 2, power: 600, iface: 2, count: 12, brandIdx: 0 }],
    inverter: { power: 15000, if1: 2, if2: 4, if3: 6 },
    battery: { wh: 20000, if1: 6, maxPowerW: 10000 },
    note: '双坡各一串 12 块 600W 1500V 板，三相并网 + 20kWh 高压储能。',
    hero: true, // 该方案主力板在 v2 中调价、停售并出现继任型号
  },
  {
    id: 'PL-05', planNo: 'FA-2026-1110-05', name: '山景民宿', customer: '何山', roofId: 'R-M',
    confirmedAt: '2026-11-10T11:07:00+08:00',
    panels: [{ portNo: 1, power: 550, iface: 2, count: 10 }, { portNo: 2, power: 550, iface: 2, count: 10 }],
    inverter: { power: 10000, if1: 2, if2: 4, if3: 6 },
    battery: { wh: 15000, if1: 6, maxPowerW: 8000 },
    note: '两串各 10 块，山地天气波动大，配 15kWh 储能。',
  },
  {
    id: 'PL-06', planNo: 'FA-2026-1112-06', name: '老街咖啡', customer: '吴咖啡', roofId: 'R-M',
    confirmedAt: '2026-11-12T16:30:00+08:00',
    panels: [{ portNo: 1, power: 450, iface: 2, count: 10 }, { portNo: 2, power: 450, iface: 2, count: 10 }],
    inverter: { power: 8000, if1: 2, if2: 3, if3: 0 }, battery: null,
    note: '老街物业只批单相并网，使用 J4 接口。',
  },
  {
    id: 'PL-07', planNo: 'FA-2026-1115-07', name: '灯塔工坊', customer: '郑灯塔', roofId: 'R-L',
    confirmedAt: '2026-11-15T10:05:00+08:00',
    panels: [{ portNo: 1, power: 600, iface: 2, count: 16 }, { portNo: 2, power: 600, iface: 2, count: 8 }, { portNo: 3, power: 600, iface: 2, count: 16 }],
    inverter: { power: 20000, if1: 2, if2: 4, if3: 6 },
    battery: { wh: 30000, if1: 6, maxPowerW: 10000 },
    note: '厂房满铺 40 块，24kWp + 20kW 三相 + 30kWh 高压储能，对接 J4/J5。',
  },
  {
    id: 'PL-08', planNo: 'FA-2026-1118-08', name: '云海度假村', customer: '云海度假集团', roofId: 'R-L',
    confirmedAt: '2026-11-18T13:52:00+08:00',
    panels: [{ portNo: 1, power: 550, iface: 2, count: 16 }, { portNo: 2, power: 550, iface: 2, count: 8 }, { portNo: 3, power: 550, iface: 2, count: 16 }],
    inverter: { power: 20000, if1: 2, if2: 4, if3: 6 },
    battery: { wh: 20000, if1: 6, maxPowerW: 8000 },
    note: '度假村客房负荷稳定，22kWp 配 20kWh。',
  },
  {
    id: 'PL-09', planNo: 'FA-2026-1120-09', name: '城南汽修', customer: '马奔', roofId: 'R-M',
    confirmedAt: '2026-11-20T08:58:00+08:00',
    panels: [{ portNo: 1, power: 500, iface: 2, count: 12 }, { portNo: 2, power: 500, iface: 2, count: 12 }],
    inverter: { power: 12000, if1: 2, if2: 4, if3: 0 }, battery: null,
    note: '汽修车间设备功率大，12kW 三相逆变器无储能。',
  },
  {
    id: 'PL-10', planNo: 'FA-2026-1122-10', name: '果园冷库', customer: '田蜜', roofId: 'R-S',
    confirmedAt: '2026-11-22T17:20:00+08:00',
    panels: [{ portNo: 1, power: 620, iface: 1, count: 12 }],
    inverter: { power: 8000, if1: 1, if2: 3, if3: 5 },
    battery: { wh: 12000, if1: 5, maxPowerW: 8000 },
    note: '冷库 24 小时运行，高功率板 + 12kWh 低压储能。',
  },
  {
    id: 'PL-11', planNo: 'FA-2026-1125-11', name: '山顶观测站', customer: '市天文台', roofId: 'R-L',
    confirmedAt: '2026-11-25T12:12:00+08:00',
    panels: [{ portNo: 1, power: 580, iface: 2, count: 10 }, { portNo: 2, power: 580, iface: 2, count: 6 }],
    inverter: { power: 10000, if1: 2, if2: 4, if3: 6 },
    battery: { wh: 10000, if1: 6, maxPowerW: 6000 },
    note: '偏远站点，仅使用两个光伏分区，储能保障观测设备。',
  },
  {
    id: 'PL-12', planNo: 'FA-2026-1128-12', name: '老街书院', customer: '文书院', roofId: 'R-S',
    confirmedAt: '2026-11-28T10:00:00+08:00',
    panels: [{ portNo: 1, power: 450, iface: 1, count: 8 }],
    inverter: { power: 3600, if1: 1, if2: 3, if3: 5 },
    battery: { wh: 5000, if1: 5, maxPowerW: 3600 },
    note: '文保建筑限装 8 块板，微光静音方案。',
  },
];

function buildPlans(products) {
  const byCode = new Map(products.map((p) => [p.code, p]));
  const findProduct = (cat, pred, label) => {
    const found = products.find((p) => p.cat === cat && pred(p));
    if (!found) throw new Error('生成方案时未找到匹配产品: ' + (label ?? JSON.stringify({ cat })));
    return found;
  };

  const plans = [];
  let heroPanelCode = null;

  for (const spec of PLAN_SPECS) {
    const roof = ROOFS.find((r) => r.id === spec.roofId);
    if (!roof) throw new Error('未知屋顶 ' + spec.roofId);

    const panelLines = [];
    let lineSeq = 0;
    for (const pg of spec.panels) {
      const slots = roof.slots.filter((s) => s.portNo === pg.portNo);
      if (slots.length < pg.count) {
        throw new Error(`${spec.id} 端口 J${pg.portNo} 槽位不足: ${slots.length} < ${pg.count}`);
      }
      const picked = findProduct(0, (p) =>
        p.power === pg.power && p.if1 === pg.iface
        && (pg.brandIdx === undefined || p.brandIdx === pg.brandIdx),
      `${spec.id} 光伏板 ${JSON.stringify(pg)}`);
      if (spec.hero && !heroPanelCode) heroPanelCode = picked.code;
      lineSeq += 1;
      panelLines.push({
        id: `PL${spec.id.slice(3)}-L${lineSeq}`,
        portNo: pg.portNo,
        code: picked.code,
        slotIds: slots.slice(0, pg.count).map((s) => s.id),
      });
    }

    const invSpec = spec.inverter;
    const inverter = findProduct(1, (p) =>
      p.power === invSpec.power && p.if1 === invSpec.if1 && p.if2 === invSpec.if2 && p.if3 === invSpec.if3,
      `${spec.id} 逆变器 ${JSON.stringify(invSpec)}`);

    let batteryCode = null;
    if (spec.battery) {
      const b = spec.battery;
      const battery = findProduct(2, (p) =>
        p.power === b.wh && p.if1 === b.if1 && (p.batPowerW ?? 0) <= b.maxPowerW,
      `${spec.id} 储能 ${JSON.stringify(b)}`);
      batteryCode = battery.code;
    }

    const acPort = roof.ports
      .filter((p) => p.kind === 'ac' && p.ifaceId === inverter.if2 && p.maxAcW >= inverter.power)
      .sort((a, b) => a.no - b.no)[0];
    if (!acPort) throw new Error(`${spec.id} 逆变器 ${inverter.code} 找不到匹配交流接口`);

    let batPortNo = null;
    if (batteryCode) {
      const bat = byCode.get(batteryCode);
      const bp = roof.ports.find((p) =>
        p.kind === 'bat' && p.ifaceId === bat.if1
        && p.maxPowerW >= (bat.batPowerW ?? 0) && p.maxEnergyWh >= bat.power);
      if (bp) batPortNo = bp.no;
    }

    const planLike = { roofId: roof.id, config: { panelLines, inverterCode: inverter.code, acPortNo: acPort.no, batteryCode, batPortNo } };
    const quote = computeQuote(planLike, byCode, RULES);

    plans.push({
      id: spec.id,
      planNo: spec.planNo,
      name: spec.name,
      customer: spec.customer,
      roofId: roof.id,
      catalogVersion: 1,
      status: 'confirmed',
      source: 'seed',
      createdAt: spec.confirmedAt,
      confirmedAt: spec.confirmedAt,
      updatedAt: spec.confirmedAt,
      note: spec.note,
      config: planLike.config,
      quote: {
        quoteNo: spec.planNo.replace('FA-', 'QT-'),
        catalogVersion: 1,
        rulesVersion: 1,
        pricedAt: spec.confirmedAt,
        currency: RULES.pricing.currency,
        ...quote,
      },
      capacity: quote.capacity,
    });
  }

  return { plans, heroPanelCode };
}

/* ------------------------------------------------------------------ */
/* 组装两版目录与引导数据                                                */
/* ------------------------------------------------------------------ */

const baseRows = generateBaseRows();
const v1Pack = makePack(1, '2026-11 基线目录 · 18,000 款', baseRows);
const v1Products = baseRows.map((r) => decodeRow(r));

const { plans, heroPanelCode } = buildPlans(v1Products);
const heroProduct = v1Products.find((p) => p.code === heroPanelCode);
console.log(`  方案生成完成：${plans.length} 份；v2 旗舰继任对象：${heroPanelCode}（${heroProduct.model}）`);

// v2：在 v1 行的副本上做确定性演进
const PRICE_UP_MOD = 41;
const PRICE_DOWN_MOD = 67;
const DISC_MOD = 211;
const v2Rows = baseRows.map((r, i) => {
  const row = r.slice();
  if (i % PRICE_UP_MOD === 0) row[9] = Math.round(row[9] * 1.06);
  else if (i % PRICE_DOWN_MOD === 0) row[9] = Math.round(row[9] * 0.94);
  if (i % DISC_MOD === 7) row[10] = 0;
  return row;
});

// 显式处理旗舰板：调价 + 停售
const heroV2Row = v2Rows.find((r) => r[0] === heroProduct.id && r[1] === 0);
heroV2Row[9] = Math.round(heroV2Row[9] * 1.04);
heroV2Row[10] = 0;

// v2 新增 SKU（48 款），其中包含旗舰板的同接口同功率继任型号
const rng = mulberry32(SEED ^ 0x5151);
let nextPanelId = PANEL_COUNT;
let nextInvId = INVERTER_COUNT;
let nextBatId = BATTERY_COUNT;
const addedCodes = [];

// 继任型号：同品牌、同系列、同功率、同接口，价格 +5%，标记 flags=1
nextPanelId += 1;
const successorCode = `PV-${String(nextPanelId).padStart(6, '0')}`;
v2Rows.push([
  nextPanelId, 0, heroProduct.brandIdx,
  PANEL_SERIES.findIndex((s) => s.code === heroProduct.seriesCode),
  heroProduct.power, heroProduct.if1, 0, 0, heroProduct.voltage,
  Math.round(heroProduct.priceFen * 1.05), 1, heroProduct.dimIdx, 1, 0,
]);
addedCodes.push(successorCode);

for (let k = 0; k < 23; k += 1) {
  nextPanelId += 1;
  const power = 380 + Math.floor(rng() * 55) * 5;
  const if1 = rng() < 0.5 ? 2 : 1;
  const brandIdx = Math.floor(rng() * BRANDS.length);
  const seriesIdx = Math.floor(rng() * PANEL_SERIES.length);
  const dimIdx = Math.min(PANEL_DIMS.length - 1, Math.max(0, Math.floor(power / 50) - 7));
  const priceFen = Math.round(power * (95 + rng() * 40)) + brandIdx * 200;
  v2Rows.push([nextPanelId, 0, brandIdx, seriesIdx, power, if1, 0, 0, INTERFACES[if1 - 1].voltage, priceFen, 1, dimIdx, 1, 0]);
  addedCodes.push(`PV-${String(nextPanelId).padStart(6, '0')}`);
}
for (let k = 0; k < 12; k += 1) {
  nextInvId += 1;
  const power = RATING_W[Math.floor(rng() * RATING_W.length)];
  const if1 = rng() < 0.5 ? 2 : 1;
  const if2 = power <= 6000 ? (rng() < 0.8 ? 3 : 4) : (rng() < 0.8 ? 4 : 3);
  const if3 = rng() < 0.35 ? 0 : (power <= 8000 ? (rng() < 0.5 ? 5 : 6) : 6);
  const brandIdx = Math.floor(rng() * BRANDS.length);
  const seriesIdx = Math.floor(rng() * INVERTER_SERIES.length);
  const priceFen = Math.round(((power / 1000) * (950 + rng() * 1000) + 800 + brandIdx * 60) * 100);
  v2Rows.push([nextInvId, 1, brandIdx, seriesIdx, power, if1, if2, if3, INTERFACES[if1 - 1].voltage, priceFen, 1, 0, 1, 0]);
  addedCodes.push(`IV-${String(nextInvId).padStart(6, '0')}`);
}
for (let k = 0; k < 12; k += 1) {
  nextBatId += 1;
  const wh = BAT_WH[Math.floor(rng() * BAT_WH.length)];
  const if1 = wh <= 12000 ? (rng() < 0.7 ? 5 : 6) : (rng() < 0.8 ? 6 : 5);
  const powerW = BAT_POWER_W[Math.floor(rng() * BAT_POWER_W.length)];
  const brandIdx = Math.floor(rng() * BRANDS.length);
  const seriesIdx = Math.floor(rng() * BATTERY_SERIES.length);
  const priceFen = Math.round(((wh / 1000) * (800 + rng() * 600) + 600 + brandIdx * 80) * 100);
  v2Rows.push([nextBatId, 2, brandIdx, seriesIdx, wh, if1, 0, 0, INTERFACES[if1 - 1].voltage, priceFen, 1, 0, 1, powerW]);
  addedCodes.push(`BT-${String(nextBatId).padStart(6, '0')}`);
}

const v2Pack = makePack(2, '2026-12 目录更新 · 新库存与调价', v2Rows);
v2Pack.counts = { panel: nextPanelId, inverter: nextInvId, battery: nextBatId };

// 变更统计（供 meta 与前端更新说明使用）
const v1Price = new Map(baseRows.map((r) => [`${CAT_PREFIX[r[1]]}-${String(r[0]).padStart(6, '0')}`, r[9]]));
let priceChanged = 0;
let discontinued = 0;
for (const r of v2Rows) {
  const code = `${CAT_PREFIX[r[1]]}-${String(r[0]).padStart(6, '0')}`;
  const oldPrice = v1Price.get(code);
  if (oldPrice !== undefined && oldPrice !== r[9]) priceChanged += 1;
  if (r[10] === 0) discontinued += 1;
}

const meta = {
  app: 'solar-config-console',
  dataFormat: 1,
  generatedAt: GENERATED_AT,
  seed: SEED,
  latestVersion: 2,
  versions: [
    {
      version: 1,
      file: 'catalog-v1.pack.json',
      label: v1Pack.label,
      productCount: baseRows.length,
      note: '初始基线目录，12 份已确认方案均锁定此版本。',
    },
    {
      version: 2,
      file: 'catalog-v2.pack.json',
      label: v2Pack.label,
      productCount: v2Rows.length,
      changes: { priceChanged, discontinued, added: addedCodes.length, successorCode, heroCode: heroPanelCode },
      note: '联网更新后的新库存：调价、停售、新增 SKU 与继任型号；旧方案快照不受影响。',
    },
  ],
  bootstrap: 'bootstrap.json',
};

const bootstrap = {
  app: 'solar-config-console',
  dataFormat: 1,
  generatedAt: GENERATED_AT,
  rules: RULES,
  roofs: ROOFS,
  plans,
};

console.log('写入数据文件 …');
const sizes = {};
sizes['meta.json'] = writeJson('meta.json', meta);
sizes['bootstrap.json'] = writeJson('bootstrap.json', bootstrap);
sizes['catalog-v1.pack.json'] = writeJson('catalog-v1.pack.json', v1Pack);
sizes['catalog-v2.pack.json'] = writeJson('catalog-v2.pack.json', v2Pack);

// 简单自检：方案引用的产品全部存在于 v1，且报价可按规则复算一致
const v1CodeSet = new Set(v1Products.map((p) => p.code));
const v1ByCode = new Map(v1Products.map((p) => [p.code, p]));
for (const p of plans) {
  for (const l of p.config.panelLines) {
    if (!v1CodeSet.has(l.code)) throw new Error(`方案 ${p.id} 引用未知板 ${l.code}`);
  }
  if (!v1CodeSet.has(p.config.inverterCode)) throw new Error(`方案 ${p.id} 引用未知逆变器`);
  if (p.config.batteryCode && !v1CodeSet.has(p.config.batteryCode)) throw new Error(`方案 ${p.id} 引用未知储能`);
  const recomputed = computeQuote({ roofId: p.roofId, config: p.config }, v1ByCode, RULES);
  if (recomputed.totalFen !== p.quote.totalFen) throw new Error(`方案 ${p.id} 报价复算不一致`);
}
console.log(`自检通过：12 份方案引用完整，报价复算一致。v2 变更：调价 ${priceChanged}，停售 ${discontinued}，新增 ${addedCodes.length}。`);
console.log('数据生成完成。');
