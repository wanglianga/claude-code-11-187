// 端到端验证：Playwright + 移动 Chromium 模拟 4Mbps/100ms，
// 覆盖：冷开、12 方案切换核对（型号/容量/布局/报价版本）、设备替换 250ms、
// 连续拖动 p95 帧率、报价保存、断网回访、两版目录更新与 v2 新库存方案。
// 产物：reports/metrics.json + reports/verification-report.md + reports/shots/*.png
// 运行：npm run build && node scripts/verify.mjs

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, createWriteStream } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_DIR = join(ROOT, 'reports');
const SHOT_DIR = join(REPORT_DIR, 'shots');
mkdirSync(SHOT_DIR, { recursive: true });

const PORT = Number(process.env.VERIFY_PORT ?? 4188);
const BASE = `http://127.0.0.1:${PORT}`;
const THRESHOLDS = { coldMs: 1500, replaceMs: 250, dragP95Ms: 55, rssDeltaMiB: 220 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtFen = (fen) => `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const bootstrap = JSON.parse(readFileSync(join(ROOT, 'public/data/bootstrap.json'), 'utf8'));
const meta = JSON.parse(readFileSync(join(ROOT, 'public/data/meta.json'), 'utf8'));
const packV1 = JSON.parse(readFileSync(join(ROOT, 'public/data/catalog-v1.pack.json'), 'utf8'));
const packV2 = JSON.parse(readFileSync(join(ROOT, 'public/data/catalog-v2.pack.json'), 'utf8'));

/* ---------------- 独立数据复算（不依赖前端代码） ---------------- */

const CAT_PREFIX = ['PV', 'IV', 'BT'];
function productMap(pack) {
  const m = new Map();
  for (const r of pack.rows) {
    const [id, cat, , , power, if1, if2, if3, , priceFen, status, , , batPowerW] = r;
    m.set(`${CAT_PREFIX[cat]}-${String(id).padStart(6, '0')}`, {
      code: `${CAT_PREFIX[cat]}-${String(id).padStart(6, '0')}`, cat, power, if1, if2, if3,
      priceFen, status, batPowerW: batPowerW ?? 0,
    });
  }
  return m;
}
const mapV1 = productMap(packV1);
const mapV2 = productMap(packV2);

function recomputeQuote(plan, map, rules) {
  let equipment = 0;
  let panelCount = 0;
  let panelW = 0;
  for (const l of plan.config.panelLines) {
    const p = map.get(l.code);
    if (!p) throw new Error(`unknown panel ${l.code}`);
    const q = l.slotIds.length;
    equipment += p.priceFen * q;
    panelCount += q;
    panelW += p.power * q;
  }
  let hasInv = false, hasBat = false;
  if (plan.config.inverterCode) {
    const p = map.get(plan.config.inverterCode);
    if (!p) throw new Error(`unknown inverter ${plan.config.inverterCode}`);
    equipment += p.priceFen;
    hasInv = true;
  }
  if (plan.config.batteryCode) {
    const p = map.get(plan.config.batteryCode);
    if (!p) throw new Error(`unknown battery ${plan.config.batteryCode}`);
    equipment += p.priceFen;
    hasBat = true;
  }
  const labor = panelCount * rules.pricing.laborPerPanelFen
    + (hasInv ? rules.pricing.laborPerInverterFen : 0)
    + (hasBat ? rules.pricing.laborPerBatteryFen : 0);
  const accessories = rules.pricing.accessoriesFen[plan.roofId];
  return { totalFen: equipment + labor + accessories, equipmentFen: equipment, laborFen: labor, accessoriesFen: accessories, panelCount, kwp: Math.round((panelW / 1000) * 100) / 100 };
}

const dataChecks = [];
for (const p of bootstrap.plans) {
  const r = recomputeQuote(p, mapV1, bootstrap.rules);
  dataChecks.push({
    planId: p.id,
    quoteMatch: r.totalFen === p.quote.totalFen,
    expectedTotal: p.quote.totalFen,
    recomputedTotal: r.totalFen,
    occupiedSlots: p.config.panelLines.reduce((s, l) => s + l.slotIds.length, 0),
    capacityKwp: p.capacity.kwp,
    recomputedKwp: r.kwp,
  });
}

/* ---------------- 进程树 RSS 采样（/proc） ---------------- */

function readProc(pid) {
  try {
    const s = readFileSync(`/proc/${pid}/status`, 'utf8');
    const rss = Number((s.match(/VmRSS:\s+(\d+)\s+kB/) || [])[1] ?? 0);
    const ppid = Number((s.match(/PPid:\s+(\d+)/) || [])[1] ?? 0);
    return { rss, ppid };
  } catch {
    return null;
  }
}
// 进程树内存：rss = VmRSS 求和（共享页会被各进程重复计入）；
// pss = smaps_rollup 的 Pss 求和（共享页按比例分摊，等同 Android meminfo 口径）。
function treeMemKb(rootPid) {
  const procs = new Map();
  for (const name of readdirSafe('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    const st = readProc(Number(name));
    if (!st) continue;
    let pss = 0;
    try {
      const roll = readFileSync(`/proc/${name}/smaps_rollup`, 'utf8');
      pss = Number((roll.match(/^Pss:\s+(\d+)\s+kB/m) || [])[1] ?? 0);
    } catch { /* 某些进程不可读 */ }
    procs.set(Number(name), { rss: st.rss, pss, ppid: st.ppid });
  }
  const walk = (pid, seen) => {
    if (seen.has(pid)) return { rss: 0, pss: 0 };
    seen.add(pid);
    const self = procs.get(pid) ?? { rss: 0, pss: 0 };
    let rss = self.rss;
    let pss = self.pss;
    for (const [c, st] of procs) {
      if (st.ppid === pid) {
        const ch = walk(c, seen);
        rss += ch.rss;
        pss += ch.pss;
      }
    }
    return { rss, pss };
  };
  return walk(rootPid, new Set());
}
function treeRssKb(rootPid) {
  return treeMemKb(rootPid).rss;
}
function readdirSafe(path) {
  try { return readdirSyncLocal(path); } catch { return []; }
}
import { readdirSync as readdirSyncLocal } from 'node:fs';

// Playwright 客户端不暴露浏览器子进程句柄；按 /proc 命令行定位 Chromium 主进程
// （argv[0] 为 chrome 可执行文件且不含 --type= 的即浏览器根进程）。
function findBrowserRootPid() {
  for (const name of readdirSafe('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    let cmd = '';
    try {
      cmd = readFileSync(`/proc/${name}/cmdline`, 'utf8').replaceAll('\0', ' ');
    } catch { continue; }
    if (/ms-playwright\/chromium-\d+\/chrome-linux\/chrome/.test(cmd) && !cmd.includes('--type=')) {
      return Number(name);
    }
  }
  return null;
}

/* ---------------- 静态服务器 ---------------- */

function startServer() {
  const log = createWriteStream(join(REPORT_DIR, 'server.log'));
  const child = spawn(process.execPath, [join(ROOT, 'scripts/serve-dist.mjs'), String(PORT)], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => log.write(`[out] ${d}`));
  child.stderr.on('data', (d) => log.write(`[err] ${d}`));
  return child;
}
async function waitHealthz(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/healthz`);
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error('static server did not become healthy');
}

/* ---------------- Playwright 辅助 ---------------- */

const checks = [];
const check = (name, cond, detail = '') => {
  checks.push({ name, pass: !!cond, detail: detail === '' ? '' : String(detail).slice(0, 500) });
  if (!cond) console.error(`  ✗ CHECK FAIL: ${name} :: ${detail}`);
  else console.log(`  ✓ ${name}${detail ? ` — ${String(detail).slice(0, 160)}` : ''}`);
};

async function metricsLen(page) {
  return page.evaluate(() => window.__SOLAR__.metrics().length);
}
async function waitAppEvent(page, kind, since = 0, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const ev = await page.evaluate(({ kind, since }) => {
      const fresh = window.__SOLAR__.metrics().slice(since);
      const f = fresh.filter((e) => e.kind === kind);
      return f.length ? f[f.length - 1] : null;
    }, { kind, since });
    if (ev) return ev;
    await sleep(120);
  }
  throw new Error(`timeout waiting app event ${kind}`);
}
async function waitEventAfter(page, kind, afterAt, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const ev = await page.evaluate(({ kind, afterAt }) => {
      const f = window.__SOLAR__.metrics().filter((e) => e.kind === kind && e.at >= afterAt);
      return f.length ? f[f.length - 1] : null;
    }, { kind, afterAt });
    if (ev) return ev;
    await sleep(150);
  }
  throw new Error(`timeout waiting event ${kind} after ${afterAt}`);
}
async function readDomSnapshot(page) {
  return page.evaluate(() => ({
    name: document.querySelector('[data-testid="current-plan-name"]')?.textContent?.trim() ?? null,
    quote: document.querySelector('[data-testid="quote-total"]')?.textContent?.trim() ?? null,
    kwp: document.querySelector('[data-testid="cap-kwp"]')?.textContent?.trim() ?? null,
    ac: document.querySelector('[data-testid="cap-ac"]')?.textContent?.trim() ?? null,
    kwh: document.querySelector('[data-testid="cap-kwh"]')?.textContent?.trim() ?? null,
    locked: !!document.querySelector('[data-testid="quote-lock-badge"]'),
    draftBadge: !!document.querySelector('[data-testid="quote-draft-badge"]'),
    versionBox: document.querySelector('[data-testid="quote-version-box"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
    repriceDelta: document.querySelector('[data-testid="reprice-delta"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
    repriceTotal: document.querySelector('[data-testid="reprice-total"]')?.textContent?.trim() ?? null,
    compatOk: document.querySelector('[data-testid="compat-status"]')?.dataset.ok ?? null,
    issueCodes: [...document.querySelectorAll('[data-testid="issue-item"]')].map((e) => e.dataset.code),
    occupied: document.querySelectorAll('rect[data-slot-id][data-occupied="true"]').length,
    bomCodes: [...document.querySelectorAll('[data-testid^="bom-line-"]')].map((el) => el.dataset.code),
    chip: document.querySelector('[data-testid="catalog-version-chip"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
    net: document.querySelector('[data-testid="net-pill"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
  }));
}

/* ---------------- 主流程 ---------------- */

const report = {
  startedAt: new Date().toISOString(),
  thresholds: THRESHOLDS,
  dataChecks,
  cold: null,
  planSwitches: [],
  planAudit: [],
  replaces: [],
  drag: null,
  quoteSave: null,
  offline: null,
  catalogUpdate: null,
  v2PlanSave: null,
  loginFlow: null,
  storage: null,
  memory: null,
  rss: null,
  requests: [],
  resourceTimingCold: [],
  screenshots: [],
  checks,
  fatal: null,
};

let server, browser, mainPage, mainContext, cdp, rssTimer, rssSamples = [];
let coreEndAt = 0;

try {
  server = startServer();
  await waitHealthz();
  console.log(`静态服务器已启动 ${BASE}`);

  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-sync'],
  });
  report.browserVersion = browser.version();
  await sleep(300);
  const rootPid = findBrowserRootPid() ?? 0;
  report.browserRootPid = rootPid;

  mainContext = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  });
  // 模拟回访安装员：预置登录会话（冷开性能测的是“打开即配置台”）。
  await mainContext.addInitScript(() => {
    try {
      localStorage.setItem('solar-console.session.v1', JSON.stringify({
        login: 'installer@sunfield.cn', name: '林晓峰', role: '安装工程师', org: '阳光乡服安装队', loginAt: new Date().toISOString(),
      }));
    } catch { /* ignore */ }
  });
  mainPage = await mainContext.newPage();
  cdp = await mainContext.newCDPSession(mainPage);
  await cdp.send('Network.enable');
  // 4 Mbps = 500_000 B/s；RTT 100ms。
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 100, downloadThroughput: 500_000, uploadThroughput: 500_000,
  });

  let phase = 'cold';
  mainPage.on('request', (req) => report.requests.push({ phase, method: req.method(), url: req.url(), type: req.resourceType() }));
  mainPage.on('response', (res) => {
    const rec = report.requests.find((r) => r.url === res.url() && r.status === undefined);
    if (rec) rec.status = res.status();
  });
  mainPage.on('requestfailed', (req) => {
    const rec = report.requests.find((r) => r.url === req.url() && r.status === undefined);
    if (rec) rec.failed = req.failure()?.errorText ?? 'failed';
  });

  // 空白页基线（同浏览器/上下文），内存增量归因于配置台应用。
  await mainPage.goto('about:blank');
  await sleep(1200);
  const baselineMem = treeMemKb(rootPid);
  rssSamples = [{ t: 0, rssMiB: Math.round(baselineMem.rss / 1024), pssMiB: Math.round(baselineMem.pss / 1024) }];
  rssTimer = setInterval(() => {
    const m = treeMemKb(rootPid);
    rssSamples.push({ t: Date.now(), rssMiB: Math.round(m.rss / 1024), pssMiB: Math.round(m.pss / 1024) });
  }, 500);

  /* ---- A. 冷开 ---- */
  phase = 'cold';
  const navT0 = Date.now();
  await mainPage.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  const coldEv = await waitAppEvent(mainPage, 'cold-start', 0, 30000);
  const coldWallMs = Date.now() - navT0;
  await mainPage.waitForSelector('[data-testid="workspace"][data-ready="true"]', { timeout: 10000 });
  await sleep(400);
  report.resourceTimingCold = await mainPage.evaluate(() =>
    performance.getEntriesByType('resource').map((e) => ({
      name: e.name.split('/').slice(-2).join('/'), durationMs: Math.round(e.duration),
      transferKiB: Math.round(e.transferSize / 1024), decodedKiB: Math.round(e.decodedBodySize / 1024),
      cached: e.transferSize === 0 && e.decodedBodySize > 0,
    })));
  report.cold = {
    appReadyMs: coldEv.durationMs,
    nodeWallMs: coldWallMs,
    event: coldEv,
    resourceTiming: report.resourceTimingCold,
  };
  check('冷开 1.5s 内可开始配置（应用侧计时）', coldEv.durationMs <= THRESHOLDS.coldMs, `${coldEv.durationMs} ms`);
  check('冷开节点墙钟（含 Playwright 调度）≤ 1.8s', coldWallMs <= 1800, `${coldWallMs} ms`);
  await mainPage.screenshot({ path: join(SHOT_DIR, '01-cold-workspace.png'), scale: 'css' });
  report.screenshots.push('shots/01-cold-workspace.png');
  report.storage = await mainPage.evaluate(() => window.__SOLAR__.storage());
  report.memory = coldEv.memory ?? null;
  console.log(`冷开就绪 ${coldEv.durationMs} ms（墙钟 ${coldWallMs} ms）`);

  /* ---- B. 12 份方案切换与核对 ---- */
  phase = 'switch';
  const auditPlan = async (p, isFirst) => {
    if (!isFirst) {
      const since = await metricsLen(mainPage);
      await mainPage.click('[data-testid="plan-select-btn"]');
      await mainPage.waitForSelector('[data-testid="plan-drawer"]', { state: 'visible' });
      await mainPage.click(`[data-testid="plan-item-${p.id}"]`);
      const ev = await waitAppEvent(mainPage, 'plan-switch', since, 8000);
      report.planSwitches.push({ planId: p.id, durationMs: ev.durationMs, ok: ev.detail.ok });
      await sleep(120);
    }
    const snap = await readDomSnapshot(mainPage);
    const expected = recomputeQuote(p, mapV1, bootstrap.rules);
    const occExpected = p.config.panelLines.reduce((s, l) => s + l.slotIds.length, 0);
    const panelCodes = p.config.panelLines.map((l) => l.code);
    const codeOk = panelCodes.every((c) => snap.bomCodes.includes(c))
      && snap.bomCodes.includes(p.config.inverterCode)
      && (!p.config.batteryCode || snap.bomCodes.includes(p.config.batteryCode));
    const quoteOk = snap.quote === fmtFen(p.quote.totalFen);
    const capOk = snap.kwp === p.capacity.kwp.toFixed(2) && Number(snap.ac) === p.capacity.acKw;
    const layoutOk = snap.occupied === occExpected;
    const versionOk = !!snap.locked && (snap.versionBox ?? '').includes(`报价版本（目录）v${p.catalogVersion}`);
    const quoteRecomputeOk = expected.totalFen === p.quote.totalFen;
    const row = {
      planId: p.id, name: p.name, domName: snap.name,
      codeOk, quoteOk, capOk, layoutOk, versionOk, quoteRecomputeOk,
      domQuote: snap.quote, expectedQuote: fmtFen(p.quote.totalFen),
      domKwp: snap.kwp, expectedKwp: p.capacity.kwp.toFixed(2),
      occupied: snap.occupied, occupiedExpected: occExpected,
      compatOk: snap.compatOk, issues: snap.issueCodes,
      switchMs: report.planSwitches.find((s) => s.planId === p.id)?.durationMs ?? null,
    };
    report.planAudit.push(row);
    check(`方案 ${p.id} ${p.name} 型号齐全`, codeOk, `bom=${snap.bomCodes.join(',')}`);
    check(`方案 ${p.id} 报价与锁定快照一致`, quoteOk && quoteRecomputeOk, `dom=${snap.quote} expected=${fmtFen(p.quote.totalFen)}`);
    check(`方案 ${p.id} 容量一致`, capOk, `kwp=${snap.kwp}/${p.capacity.kwp} ac=${snap.ac}/${p.capacity.acKw}`);
    check(`方案 ${p.id} 布局槽位完整`, layoutOk, `occupied=${snap.occupied} expected=${occExpected}`);
    check(`方案 ${p.id} 报价版本标记 v${p.catalogVersion}`, versionOk, snap.versionBox?.slice(0, 120));
  };

  await auditPlan(bootstrap.plans[0], true);
  await mainPage.screenshot({ path: join(SHOT_DIR, '02-plan-PL01.png'), scale: 'css' });
  report.screenshots.push('shots/02-plan-PL01.png');
  for (const p of bootstrap.plans.slice(1)) await auditPlan(p, false);
  // 切回 PL-01 再记一次切换。
  {
    const since = await metricsLen(mainPage);
    await mainPage.click('[data-testid="plan-select-btn"]');
    await mainPage.waitForSelector('[data-testid="plan-drawer"]', { state: 'visible' });
    await mainPage.click('[data-testid="plan-item-PL-01"]');
    const ev = await waitAppEvent(mainPage, 'plan-switch', since, 8000);
    report.planSwitches.push({ planId: 'PL-01', durationMs: ev.durationMs, ok: ev.detail.ok });
  }
  const switchDurs = report.planSwitches.map((s) => s.durationMs).filter((x) => typeof x === 'number');
  report.planSwitchStats = {
    count: switchDurs.length,
    maxMs: Math.max(...switchDurs),
    p95Ms: percentile(switchDurs, 95),
    avgMs: Math.round(switchDurs.reduce((a, b) => a + b, 0) / switchDurs.length),
  };
  console.log('方案切换耗时统计', report.planSwitchStats);

  /* ---- C. 新建 R-M 草稿（双光伏串，用于混装/替换/拖动） ---- */
  phase = 'configure';
  await mainPage.click('[data-testid="new-plan-btn"]');
  await mainPage.waitForSelector('[data-testid="new-plan-dialog"]', { state: 'visible' });
  await mainPage.click('[data-testid="roof-choice-R-M"]');
  const createSince = await metricsLen(mainPage);
  await mainPage.click('[data-testid="create-plan-submit"]');
  await waitAppEvent(mainPage, 'plan-switch', createSince, 10000);
  await mainPage.waitForSelector('[data-testid="workspace"][data-ready="true"]');
  await sleep(200);
  let state = await mainPage.evaluate(() => window.__SOLAR__.state());
  const rmDraftId = state.currentPlanId;
  check('新建 R-M 草稿默认兼容', state.currentPlan && (await readDomSnapshot(mainPage)).compatOk === 'true', rmDraftId);
  const domRM = await readDomSnapshot(mainPage);
  check('R-M 草稿含两条光伏串与 20 个已铺槽位', domRM.occupied === 20, `occupied=${domRM.occupied}`);

  /* ---- D. 替换：错误接口 -> 错误功率 -> 一键统一 -> 单串有效替换 ---- */
  const replaceViaPicker = async (trigger, code) => {
    const since = await metricsLen(mainPage);
    await mainPage.click(`[data-testid="${trigger}"]`);
    await mainPage.waitForSelector('[data-testid="product-picker"]', { state: 'visible' });
    const input = mainPage.locator('[data-testid="picker-search-input"]');
    await input.fill(code);
    const row = mainPage.locator(`[data-testid="product-row-${code}"]`);
    await row.waitFor({ state: 'visible', timeout: 10000 });
    const t0 = Date.now();
    await row.click();
    await mainPage.waitForSelector('[data-testid="product-picker"]', { state: 'detached', timeout: 6000 });
    const ev = await waitAppEvent(mainPage, 'replace', since, 8000);
    ev.nodeClickToEventMs = Date.now() - t0;
    report.replaces.push(ev);
    return ev;
  };

  // D1：换成 500W/1000V 的 PV-000080（与 R-M 的 1500V 接口、逆变器及另一串冲突）。
  const r1 = await replaceViaPicker('replace-panel-L1', 'PV-000080');
  let snap = await readDomSnapshot(mainPage);
  check('替换为异接口型号后 250ms 内出结果', r1.durationMs <= THRESHOLDS.replaceMs, `${r1.durationMs} ms`);
  check('异接口替换被判定不兼容（MIX_INTERFACE/PORT/INV）',
    snap.compatOk === 'false' && snap.issueCodes.some((c) => ['MIX_INTERFACE', 'PORT_INTERFACE_MISMATCH', 'INV_DC_INTERFACE_MISMATCH'].includes(c)),
    snap.issueCodes.join(','));
  check('替换后报价同步刷新（事件带 totalFen）', typeof r1.detail.totalFen === 'number' && snap.quote === fmtFen(r1.detail.totalFen), `${snap.quote}`);
  await mainPage.screenshot({ path: join(SHOT_DIR, '03-replace-interface-error.png'), scale: 'css' });
  report.screenshots.push('shots/03-replace-interface-error.png');

  // D2：换成同 1500V 但 550W 的 PV-000145（另一串为默认 650W）-> 额定功率混装。
  const r2 = await replaceViaPicker('replace-panel-L1', 'PV-000145');
  snap = await readDomSnapshot(mainPage);
  check('异功率替换 250ms 内出结果', r2.durationMs <= THRESHOLDS.replaceMs, `${r2.durationMs} ms`);
  check('额定功率不同触发 MIX_POWER', snap.issueCodes.includes('MIX_POWER'), snap.issueCodes.join(','));

  // D3：一键统一为 PV-000145。
  {
    const since = await metricsLen(mainPage);
    await mainPage.click('[data-testid="unify-panels-btn"]');
    const ev = await waitAppEvent(mainPage, 'replace', since, 8000);
    report.replaces.push(ev);
    await sleep(150);
    snap = await readDomSnapshot(mainPage);
    check('一键统一混装后恢复兼容', snap.compatOk === 'true', `issues=${snap.issueCodes.join(',')}`);
    check('统一操作计时 ≤250ms', ev.durationMs <= THRESHOLDS.replaceMs, `${ev.durationMs} ms`);
    await mainPage.screenshot({ path: join(SHOT_DIR, '04-unified-compatible.png'), scale: 'css' });
    report.screenshots.push('shots/04-unified-compatible.png');
  }

  /* ---- E. 连续拖动：直接 DOM 拖拽 + rAF 帧采样 ---- */
  await mainPage.evaluate(() => document.querySelector('[data-testid="roof-card"]')?.scrollIntoView({ block: 'center' }));
  await sleep(500);
  const dragInfo = await mainPage.evaluate(() => {
    const svg = document.querySelector('[data-testid="roof-svg"]');
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const toClient = (el) => {
      const x = el.x.baseVal.value + el.width.baseVal.value / 2;
      const y = el.y.baseVal.value + el.height.baseVal.value / 2;
      const p = new DOMPoint(x, y).matrixTransform(ctm);
      return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
    };
    const slots = [...svg.querySelectorAll('rect[data-slot-id]')];
    const occ = slots.filter((r) => r.dataset.occupied === 'true');
    const empty = slots.filter((r) => r.dataset.occupied === 'false');
    for (const o of occ) {
      const target = empty.find((e) => e.dataset.portNo === o.dataset.portNo);
      if (target) {
        return { fromId: o.dataset.slotId, toId: target.dataset.slotId, from: toClient(o), to: toClient(target) };
      }
    }
    return null;
  });
  check('找到同区域可拖动槽位且坐标在视口内',
    !!dragInfo && dragInfo.from.y > 0 && dragInfo.from.y < 915 && dragInfo.to.y > 0 && dragInfo.to.y < 915,
    JSON.stringify(dragInfo));
  if (dragInfo) {
    const since = await metricsLen(mainPage);
    await mainPage.mouse.move(dragInfo.from.x, dragInfo.from.y);
    await mainPage.mouse.down();
    const STEPS = 26;
    for (let i = 1; i <= STEPS; i += 1) {
      const t = i / STEPS;
      // 略带弧度的连续路径，模拟手指拖动。
      const x = dragInfo.from.x + (dragInfo.to.x - dragInfo.from.x) * t;
      const y = dragInfo.from.y + (dragInfo.to.y - dragInfo.from.y) * t - Math.sin(t * Math.PI) * 14;
      await mainPage.mouse.move(x, y);
      await sleep(18);
    }
    await mainPage.mouse.up();
    const dragEv = await waitAppEvent(mainPage, 'drag-frames', since, 8000);
    report.drag = dragEv.detail;
    check('拖动主视图帧更新 p95 ≤ 55ms', dragEv.detail.p95Ms <= THRESHOLDS.dragP95Ms,
      `p95=${dragEv.detail.p95Ms}ms max=${dragEv.detail.maxMs}ms frames=${dragEv.detail.frames} over55=${dragEv.detail.over55}`);
    await mainPage.waitForFunction(
      ({ toId }) => document.querySelector(`rect[data-slot-id="${toId}"]`)?.dataset.occupied === 'true',
      { toId: dragInfo.toId }, { timeout: 5000 },
    );
    check('拖放后槽位归属更新（布局完整）', true, `${dragInfo.fromId} -> ${dragInfo.toId}`);
    await mainPage.screenshot({ path: join(SHOT_DIR, '05-after-drag.png'), scale: 'css' });
    report.screenshots.push('shots/05-after-drag.png');
  }

  /* ---- F. 保存 R-M 报价（v1 快照） ---- */
  {
    const since = await metricsLen(mainPage);
    await mainPage.click('[data-testid="save-quote-btn"]');
    const ev = await waitAppEvent(mainPage, 'quote-save', since, 10000);
    report.quoteSave = ev;
    state = await mainPage.evaluate(() => window.__SOLAR__.state());
    const saved = state.currentPlan;
    check('报价保存事件与快照生成', !!ev.detail.quoteNo && saved.status === 'confirmed', ev.detail.quoteNo);
    check('保存的报价锁定目录 v1', saved.quote.catalogVersion === 1, `v${saved.quote.catalogVersion}`);
    const nodeExpected = recomputeQuote(saved, mapV1, bootstrap.rules);
    check('保存报价金额与独立复算一致', saved.quote.totalFen === nodeExpected.totalFen && ev.detail.totalFen === nodeExpected.totalFen,
      `snapshot=${saved.quote.totalFen} recompute=${nodeExpected.totalFen}`);
    await sleep(300);
    report.storageAfterSave = await mainPage.evaluate(() => window.__SOLAR__.storage());
    coreEndAt = Date.now(); // 核心性能窗口（冷开/切换/替换/拖动/保存）结束
  }

  /* ---- G. 新建 R-S 草稿并做一次“干净兼容”替换 ---- */
  await mainPage.click('[data-testid="new-plan-btn"]');
  await mainPage.waitForSelector('[data-testid="new-plan-dialog"]', { state: 'visible' });
  await mainPage.click('[data-testid="roof-choice-R-S"]');
  const cSince = await metricsLen(mainPage);
  await mainPage.click('[data-testid="create-plan-submit"]');
  await waitAppEvent(mainPage, 'plan-switch', cSince, 10000);
  await sleep(200);
  const r4 = await replaceViaPicker('replace-panel-L1', 'PV-000041'); // 580W/1000V，与 R-S J1 匹配
  snap = await readDomSnapshot(mainPage);
  check('R-S 单串有效替换后兼容且 ≤250ms', r4.durationMs <= THRESHOLDS.replaceMs && snap.compatOk === 'true',
    `${r4.durationMs}ms ok=${snap.compatOk} issues=${snap.issueCodes.join(',')}`);

  /* ---- H. 断网回访：重载 + 核对 12 方案与已保存方案 ---- */
  phase = 'offline';
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
  await mainContext.setOffline(true);
  const reloadAt = Date.now();
  await mainPage.reload({ waitUntil: 'load', timeout: 30000 });
  const offEv = await waitEventAfter(mainPage, 'offline-recheck', reloadAt - 3000, 20000);
  report.offline = { recheck: offEv };
  await mainPage.waitForSelector('[data-testid="offline-banner"]', { timeout: 8000 });
  check('断网重载后进入离线横幅与配置台', !!offEv, `offline-recheck ${offEv.durationMs} ms`);
  await sleep(500);
  await mainPage.screenshot({ path: join(SHOT_DIR, '06-offline-reload.png'), scale: 'css' });
  report.screenshots.push('shots/06-offline-reload.png');

  const offlineAudit = [];
  for (const p of bootstrap.plans) {
    await mainPage.click('[data-testid="plan-select-btn"]');
    await mainPage.waitForSelector('[data-testid="plan-drawer"]', { state: 'visible' });
    await mainPage.click(`[data-testid="plan-item-${p.id}"]`);
    await sleep(180);
    const s = await readDomSnapshot(mainPage);
    const expected = fmtFen(p.quote.totalFen);
    offlineAudit.push({ planId: p.id, quoteOk: s.quote === expected, locked: s.locked, occupied: s.occupied === p.config.panelLines.reduce((a, l) => a + l.slotIds.length, 0), quote: s.quote });
    check(`[离线] ${p.id} 报价/布局可核对`, s.quote === expected && s.locked && offlineAudit.at(-1).occupied, `${s.quote}`);
  }
  // 已保存的用户方案
  await mainPage.click('[data-testid="plan-select-btn"]');
  await mainPage.waitForSelector('[data-testid="plan-drawer"]', { state: 'visible' });
  await mainPage.click(`[data-testid="plan-item-${rmDraftId}"]`);
  await sleep(250);
  const offSaved = await readDomSnapshot(mainPage);
  const savedTotal = report.quoteSave.detail.totalFen;
  check('[离线] 已保存 R-M 方案报价与布局完整', offSaved.locked && offSaved.quote === fmtFen(savedTotal) && offSaved.occupied === 20,
    `quote=${offSaved.quote} expected=${fmtFen(savedTotal)} occupied=${offSaved.occupied}`);
  report.offline.audit = offlineAudit;
  report.offline.storage = await mainPage.evaluate(() => window.__SOLAR__.storage());
  const offSwitchEvents = (await mainPage.evaluate(() => window.__SOLAR__.metrics())).filter((e) => e.kind === 'plan-switch' && e.online === false);
  report.offline.switchCount = offSwitchEvents.length;
  report.offline.switchMaxMs = Math.max(0, ...offSwitchEvents.map((e) => e.durationMs ?? 0));
  await mainPage.screenshot({ path: join(SHOT_DIR, '07-offline-PL04.png'), scale: 'css' });
  report.screenshots.push('shots/07-offline-PL04.png');

  /* ---- I. 恢复联网 + 在线重载 + 目录 v2 更新 ---- */
  phase = 'catalog-v2';
  await mainContext.setOffline(false);
  await mainPage.reload({ waitUntil: 'load', timeout: 30000 });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 100, downloadThroughput: 500_000, uploadThroughput: 500_000,
  }).catch(() => {});
  await mainPage.waitForSelector('[data-testid="catalog-update-btn"]', { state: 'visible', timeout: 15000 });
  const updSince = await metricsLen(mainPage);
  await mainPage.click('[data-testid="catalog-update-btn"]');
  const updEv = await waitAppEvent(mainPage, 'catalog-update', updSince, 20000);
  report.catalogUpdate = updEv;
  snap = await readDomSnapshot(mainPage);
  check('目录更新到 v2（703 调价/87 停售/48 新增）',
    updEv.detail.toVersion === 2 && updEv.detail.priceChanged === meta.versions[1].changes.priceChanged
    && updEv.detail.discontinued === meta.versions[1].changes.discontinued
    && updEv.detail.added === meta.versions[1].changes.added,
    JSON.stringify(updEv.detail));
  check('顶栏显示 v2 与 18,048 款', (snap.chip ?? '').includes('v2') && (snap.chip ?? '').includes('18,048'), snap.chip);

  // 旧确认方案 PL-04：锁定报价不变，出现与当前 v2 目录的差额复演。
  await mainPage.click('[data-testid="plan-select-btn"]');
  await mainPage.waitForSelector('[data-testid="plan-drawer"]', { state: 'visible' });
  await mainPage.click('[data-testid="plan-item-PL-04"]');
  await sleep(300);
  const pl04 = await readDomSnapshot(mainPage);
  const pl04Expected = fmtFen(bootstrap.plans.find((p) => p.id === 'PL-04').quote.totalFen);
  check('v2 后 PL-04 已确认报价仍按 v1 快照复演', pl04.quote === pl04Expected && (pl04.versionBox ?? '').includes('报价版本（目录）v1'),
    `dom=${pl04.quote} expected=${pl04Expected} version=${(pl04.versionBox ?? '').slice(0, 60)}`);
  check('PL-04 显示 v2 当前目录重估差额（旗舰板调价/停售）', !!pl04.repriceDelta && pl04.repriceDelta.includes('上浮'), pl04.repriceDelta);
  const pl04V2Recompute = recomputeQuote(bootstrap.plans.find((p) => p.id === 'PL-04'), mapV2, bootstrap.rules);
  check('PL-04 的 v2 重估金额与独立复算一致', pl04.repriceTotal === fmtFen(pl04V2Recompute.totalFen),
    `dom=${pl04.repriceTotal} node=${fmtFen(pl04V2Recompute.totalFen)}`);
  await mainPage.screenshot({ path: join(SHOT_DIR, '08-v2-PL04-replay.png'), scale: 'css' });
  report.screenshots.push('shots/08-v2-PL04-replay.png');

  // 新方案使用 v2 新库存：R-M 草稿 -> 继任型号 PV-011001 -> 统一 -> 保存（v2 快照）。
  await mainPage.click('[data-testid="new-plan-btn"]');
  await mainPage.waitForSelector('[data-testid="new-plan-dialog"]', { state: 'visible' });
  await mainPage.click('[data-testid="roof-choice-R-M"]');
  const v2CreateSince = await metricsLen(mainPage);
  await mainPage.click('[data-testid="create-plan-submit"]');
  await waitAppEvent(mainPage, 'plan-switch', v2CreateSince, 10000);
  await sleep(200);
  const v2Replace = await replaceViaPicker('replace-panel-L1', 'PV-011001');
  snap = await readDomSnapshot(mainPage);
  check('v2 继任型号可被搜索并替换（先暴露功率混装）', v2Replace.durationMs <= THRESHOLDS.replaceMs && snap.issueCodes.includes('MIX_POWER'),
    `${v2Replace.durationMs}ms issues=${snap.issueCodes.join(',')}`);
  {
    const since = await metricsLen(mainPage);
    await mainPage.click('[data-testid="unify-panels-btn"]');
    await waitAppEvent(mainPage, 'replace', since, 8000);
    await sleep(150);
    snap = await readDomSnapshot(mainPage);
    check('继任型号统一后兼容', snap.compatOk === 'true', snap.issueCodes.join(','));
  }
  const v2SaveSince = await metricsLen(mainPage);
  await mainPage.click('[data-testid="save-quote-btn"]');
  const v2SaveEv = await waitAppEvent(mainPage, 'quote-save', v2SaveSince, 10000);
  report.v2PlanSave = v2SaveEv;
  state = await mainPage.evaluate(() => window.__SOLAR__.state());
  const v2Plan = state.currentPlan;
  const v2Node = recomputeQuote(v2Plan, mapV2, bootstrap.rules);
  check('v2 新方案保存为目录 v2 报价且含继任型号 PV-011001',
    v2Plan.quote.catalogVersion === 2 && v2Plan.quote.items.some((i) => i.code === 'PV-011001')
    && v2Plan.quote.totalFen === v2Node.totalFen,
    `v${v2Plan.quote.catalogVersion} total=${v2Plan.quote.totalFen} node=${v2Node.totalFen}`);
  await mainPage.screenshot({ path: join(SHOT_DIR, '09-v2-new-plan-successor.png'), scale: 'css' });
  report.screenshots.push('shots/09-v2-new-plan-successor.png');

  /* ---- J. 登录页测试账号功能验证（独立上下文） ---- */
  phase = 'login';
  const loginCtx = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  });
  const loginPage = await loginCtx.newPage();
  await loginPage.goto(BASE, { waitUntil: 'load' });
  await loginPage.waitForSelector('[data-testid="login-submit"]', { timeout: 10000 });
  await loginPage.click('[data-testid="login-fill-1"]'); // 审核员账号
  await loginPage.click('[data-testid="login-submit"]');
  await loginPage.waitForSelector('[data-testid="plan-select-btn"]', { timeout: 10000 });
  const loginState = await loginPage.evaluate(() => window.__SOLAR__.state());
  report.loginFlow = { login: 'reviewer@sunfield.cn', entered: loginState.stage === 'ready', planCount: loginState.planCount };
  check('测试账号（审核员）可登录进入配置台', loginState.stage === 'ready' && loginState.planCount === 12, `plans=${loginState.planCount}`);
  await loginPage.screenshot({ path: join(SHOT_DIR, '10-login-and-workspace.png'), scale: 'css' });
  report.screenshots.push('shots/10-login-and-workspace.png');
  await loginCtx.close();

  /* ---- 最终采集 ---- */
  phase = 'collect';
  report.events = await mainPage.evaluate(() => window.__SOLAR__.metrics());
  report.storageFinal = await mainPage.evaluate(() => window.__SOLAR__.storage());
  report.finalState = await mainPage.evaluate(() => window.__SOLAR__.state());
  report.resourceTimingAll = await mainPage.evaluate(() =>
    performance.getEntriesByType('resource').map((e) => ({ name: e.name, durationMs: Math.round(e.duration), transferKiB: Math.round(e.transferSize / 1024) })));

} catch (err) {
  report.fatal = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  console.error('VERIFY FATAL:', report.fatal);
  try { await mainPage?.screenshot({ path: join(SHOT_DIR, '99-fatal.png'), fullPage: true, scale: 'css' }); report.screenshots.push('shots/99-fatal.png'); } catch { /* ignore */ }
} finally {
  if (rssTimer) clearInterval(rssTimer);
  await sleep(300);
  if (browser && rssSamples.length) {
    const baseRss = rssSamples[0].rssMiB;
    const basePss = rssSamples[0].pssMiB;
    const peakRss = Math.max(...rssSamples.map((s) => s.rssMiB));
    const peakPss = Math.max(...rssSamples.map((s) => s.pssMiB));
    // 核心交互窗口：采样起点（空白页基线后）到报价保存后 1.5s，使用全部 500ms 采样。
    const core = rssSamples.filter((s) => s.t !== 0 && coreEndAt > 0 && s.t <= coreEndAt + 1500);
    const corePeakPss = core.length ? Math.max(...core.map((s) => s.pssMiB)) : peakPss;
    const corePeakRss = core.length ? Math.max(...core.map((s) => s.rssMiB)) : peakRss;
    report.rss = {
      baselineRssMiB: baseRss, peakRssMiB: peakRss, deltaRssMiB: peakRss - baseRss,
      baselinePssMiB: basePss, peakPssMiB: peakPss, deltaPssMiB: peakPss - basePss,
      core: {
        samples: core.length,
        baselinePssMiB: basePss, peakPssMiB: corePeakPss, deltaPssMiB: corePeakPss - basePss,
        baselineRssMiB: baseRss, peakRssMiB: corePeakRss, deltaRssMiB: corePeakRss - baseRss,
      },
      samples: rssSamples.filter((_, i) => i % 4 === 0),
    };
    check('核心交互窗口进程树 PSS 内存增量 ≤ 220 MiB（冷开/切换/替换/拖动/保存）',
      report.rss.core.deltaPssMiB <= THRESHOLDS.rssDeltaMiB,
      `核心 PSS delta=${report.rss.core.deltaPssMiB} MiB（基线 ${basePss}→峰值 ${corePeakPss}，${core.length} 个 500ms 采样）；全流程 PSS delta=${report.rss.deltaPssMiB} MiB，RSS 求和核心 delta=${report.rss.core.deltaRssMiB} MiB`);
  }
  try { await mainContext?.close(); } catch { /* ignore */ }
  try { await browser?.close(); } catch { /* ignore */ }
  if (server) {
    server.kill('SIGTERM');
    await sleep(300);
    try { process.kill(server.pid, 'SIGKILL'); } catch { /* ignore */ }
  }
}

/* ---------------- 阈值汇总与报告 ---------------- */

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
const replaceDurs = (report.replaces ?? []).map((e) => e.durationMs).filter((x) => typeof x === 'number');
const perfSummary = {
  coldAppMs: report.cold?.appReadyMs ?? null,
  coldGate: report.cold ? report.cold.appReadyMs <= THRESHOLDS.coldMs : false,
  replaceMaxMs: replaceDurs.length ? Math.max(...replaceDurs) : null,
  replaceP95Ms: replaceDurs.length ? percentile(replaceDurs, 95) : null,
  replaceGate: replaceDurs.length > 0 && replaceDurs.every((d) => d <= THRESHOLDS.replaceMs),
  dragP95Ms: report.drag?.p95Ms ?? null,
  dragGate: report.drag ? report.drag.p95Ms <= THRESHOLDS.dragP95Ms : false,
  rssDeltaPssMiB: report.rss?.core?.deltaPssMiB ?? null,
  rssDeltaRssMiB: report.rss?.core?.deltaRssMiB ?? null,
  rssFullDeltaPssMiB: report.rss?.deltaPssMiB ?? null,
  rssGate: report.rss?.core ? report.rss.core.deltaPssMiB <= THRESHOLDS.rssDeltaMiB : false,
};
report.perfSummary = perfSummary;
report.allChecksPass = checks.every((c) => c.pass) && !report.fatal
  && perfSummary.coldGate && perfSummary.replaceGate && perfSummary.dragGate && perfSummary.rssGate;
report.finishedAt = new Date().toISOString();

writeFileSync(join(REPORT_DIR, 'metrics.json'), JSON.stringify(report, null, 2), 'utf8');
writeFileSync(join(REPORT_DIR, 'verification-report.md'), renderMarkdown(report), 'utf8');
console.log('\n===== 验证结论 =====');
console.log(JSON.stringify(perfSummary, null, 2));
console.log(`检查项 ${checks.filter((c) => c.pass).length}/${checks.length} 通过；ALL_PASS=${report.allChecksPass}`);
console.log(`报告：reports/verification-report.md / reports/metrics.json`);
process.exit(report.allChecksPass ? 0 : 1);

function renderMarkdown(r) {
  const L = [];
  L.push('# 太阳能配置台 · 端到端验证报告');
  L.push('');
  L.push(`- 执行时间：${r.startedAt} → ${r.finishedAt}`);
  L.push(`- 浏览器：Playwright Chromium ${r.browserVersion ?? '?'}，移动视口 412×915 / touch / Android UA`);
  L.push(`- 网络节流：4 Mbps（500 KB/s）、RTT 100 ms（CDP Network.emulateNetworkConditions）`);
  L.push(`- 静态服务：scripts/serve-dist.mjs（gzip + 缓存头），等价于 Docker/nginx 发布`);
  L.push(`- **总体结论：${r.allChecksPass ? '✅ ALL PASS' : '❌ 存在未通过项'}**`);
  if (r.fatal) L.push(`- ⚠️ 执行中断：${r.fatal.split('\n')[0]}`);
  L.push('');
  L.push('## 1. 性能阈值');
  L.push('');
  L.push('| 指标 | 目标 | 实测 | 结论 |');
  L.push('| --- | --- | --- | --- |');
  const row = (name, target, val, pass, unit = 'ms') => `| ${name} | ${target} | ${val ?? '—'}${unit} | ${pass ? '✅' : '❌'} |`;
  L.push(row('冷开可开始配置（导航→配置台就绪，应用计时）', `≤ ${THRESHOLDS.coldMs} ms`, r.perfSummary.coldAppMs, r.perfSummary.coldGate));
  L.push(row('替换设备→兼容结果+报价（全部替换动作最大值）', `≤ ${THRESHOLDS.replaceMs} ms`, r.perfSummary.replaceMaxMs, r.perfSummary.replaceGate));
  L.push(row('替换动作 p95', '参考', r.perfSummary.replaceP95Ms, true));
  L.push(row('连续拖动主视图帧间隔 p95', `≤ ${THRESHOLDS.dragP95Ms} ms`, r.perfSummary.dragP95Ms, r.perfSummary.dragGate));
  L.push(row('核心交互窗口进程树内存增量（PSS，冷开→保存）', `≤ ${THRESHOLDS.rssDeltaMiB} MiB`, r.perfSummary.rssDeltaPssMiB, r.perfSummary.rssGate, ' MiB'));
  L.push(`| 参考：核心窗口 RSS 求和增量（共享页重复计） | — | ${r.perfSummary.rssDeltaRssMiB ?? '—'} MiB | — |`);
  L.push(`| 参考：全流程 PSS 增量（含断网重载/v2/登录上下文/截图） | — | ${r.perfSummary.rssFullDeltaPssMiB ?? '—'} MiB | — |`);
  L.push('');
  if (r.cold) {
    L.push('### 冷开请求与资源');
    L.push('');
    L.push(`应用侧就绪 ${r.cold.appReadyMs} ms；节点墙钟 ${r.cold.nodeWallMs} ms。冷开事件携带的存储/内存：`);
    L.push('');
    L.push('| 资源 | 耗时 ms | 传输 KiB | 解码 KiB | 缓存 |');
    L.push('| --- | --- | --- | --- | --- |');
    for (const e of r.cold.resourceTiming) L.push(`| ${e.name} | ${e.durationMs} | ${e.transferKiB} | ${e.decodedKiB} | ${e.cached ? '是' : ''} |`);
    L.push('');
    if (r.cold.event.storage) L.push(`存储估算：已用 ${r.cold.event.storage.usageMiB} MiB / 配额 ${r.cold.event.storage.quotaMiB} MiB；IndexedDB 逻辑 ${(r.cold.event.storage.idbLogicalBytes / 1048576).toFixed(2)} MiB；Cache 条目 ${r.cold.event.storage.cacheEntries}。`);
    if (r.memory?.usedJSHeapMiB) {
      const limit = Number.isFinite(r.memory.jsHeapLimitMiB) ? ` / limit ${r.memory.jsHeapLimitMiB} MiB` : '';
      L.push(`JS 堆：used ${r.memory.usedJSHeapMiB} MiB${limit}（Chromium performance.memory）。`);
    }
    L.push('');
  }
  L.push('## 2. 两版目录与 12 份方案数据自检');
  L.push('');
  L.push(`目录 v1：${packV1.rows.length} 款；v2：${packV2.rows.length} 款（调价 ${meta.versions[1].changes.priceChanged}、停售 ${meta.versions[1].changes.discontinued}、新增 ${meta.versions[1].changes.added}、继任型号 ${meta.versions[1].changes.successorCode}）。`);
  L.push('生成器自检与验证脚本独立复算：');
  L.push('');
  L.push('| 方案 | 报价复算一致 | 快照总额(元) | 槽位 | 容量 kWp |');
  L.push('| --- | --- | --- | --- | --- |');
  for (const d of r.dataChecks) L.push(`| ${d.planId} | ${d.quoteMatch ? '✅' : '❌'} | ${(d.expectedTotal / 100).toFixed(2)} | ${d.occupiedSlots} | ${d.capacityKwp} |`);
  L.push('');
  L.push('## 3. 方案切换核对（型号 / 容量 / 布局 / 报价版本）');
  L.push('');
  L.push('| 方案 | 型号齐全 | 报价一致 | 容量 | 布局槽位 | 报价版本 | DOM 报价 | 切换 ms |');
  L.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const a of r.planAudit) {
    L.push(`| ${a.planId} ${a.name} | ${a.codeOk ? '✅' : '❌'} | ${a.quoteOk && a.quoteRecomputeOk ? '✅' : '❌'} | ${a.capOk ? '✅' : '❌'} | ${a.layoutOk ? `✅ ${a.occupied}/${a.occupiedExpected}` : `❌ ${a.occupied}/${a.occupiedExpected}`} | ${a.versionOk ? '✅' : '❌'} | ${a.domQuote} | ${a.switchMs ?? '—'} |`);
  }
  L.push('');
  if (r.planSwitchStats) L.push(`方案切换等待：${r.planSwitchStats.count} 次，avg ${r.planSwitchStats.avgMs} ms，p95 ${r.planSwitchStats.p95Ms} ms，max ${r.planSwitchStats.maxMs} ms。`);
  L.push('');
  L.push('## 4. 设备替换时序与兼容判定');
  L.push('');
  L.push('| 上下文 | 耗时 ms | 结果 | 错误码 | 报价(元) |');
  L.push('| --- | --- | --- | --- | --- |');
  for (const e of r.replaces ?? []) {
    L.push(`| ${e.detail.context} | ${e.durationMs} | ${e.detail.ok ? '兼容' : '不兼容'} | ${(e.detail.errorCodes ?? []).join(',') || '—'} | ${e.detail.totalFen != null ? (e.detail.totalFen / 100).toFixed(2) : '—'} |`);
  }
  L.push('');
  if (r.drag) L.push(`拖动帧统计：${r.drag.frames} 帧，p95 ${r.drag.p95Ms} ms，avg ${r.drag.avgMs} ms，max ${r.drag.maxMs} ms，超过 55ms 的帧 ${r.drag.over55}。`);
  L.push('');
  L.push('## 5. 报价保存 / 断网回查 / 目录更新');
  L.push('');
  if (r.quoteSave) L.push(`- 报价保存：${r.quoteSave.detail.quoteNo}，目录 v${r.quoteSave.detail.catalogVersion}，总额 ¥${(r.quoteSave.detail.totalFen / 100).toFixed(2)}（本地计算 + IndexedDB 持久化，事件已记录）。`);
  if (r.offline) {
    L.push(`- 断网重载回查事件：${r.offline.recheck.durationMs} ms；离线核对方案 ${r.offline.audit?.length ?? 0} 份；离线切换事件 ${r.offline.switchCount ?? 0} 次，max ${r.offline.switchMaxMs ?? 0} ms。`);
    if (r.offline.storage) L.push(`- 离线存储：已用 ${r.offline.storage.usageMiB} MiB，IndexedDB 逻辑 ${(r.offline.storage.idbLogicalBytes / 1048576).toFixed(2)} MiB，Cache 条目 ${r.offline.storage.cacheEntries}。`);
  }
  if (r.catalogUpdate) L.push(`- 目录更新：v${r.catalogUpdate.detail.fromVersion} → v${r.catalogUpdate.detail.toVersion}，耗时 ${r.catalogUpdate.detail.ms} ms；调价 ${r.catalogUpdate.detail.priceChanged}、停售 ${r.catalogUpdate.detail.discontinued}、新增 ${r.catalogUpdate.detail.added}。`);
  if (r.v2PlanSave) L.push(`- v2 新方案保存：${r.v2PlanSave.detail.quoteNo}，目录 v${r.v2PlanSave.detail.catalogVersion}，含继任型号 PV-011001，总额 ¥${(r.v2PlanSave.detail.totalFen / 100).toFixed(2)}。`);
  if (r.loginFlow) L.push(`- 测试账号登录：${r.loginFlow.login} → stage=${r.loginFlow.entered ? 'ready' : 'fail'}，方案数 ${r.loginFlow.planCount}。`);
  L.push('');
  L.push('## 6. 全部断言');
  L.push('');
  L.push('| 检查项 | 结果 | 详情 |');
  L.push('| --- | --- | --- |');
  for (const c of r.checks) L.push(`| ${c.name} | ${c.pass ? '✅' : '❌'} | ${(c.detail ?? '').replace(/\|/g, '/')} |`);
  L.push('');
  L.push('## 7. 截图');
  for (const s of r.screenshots) L.push(`- \`${s}\``);
  L.push('');
  L.push('## 8. 请求清单（Playwright 采集，按阶段）');
  L.push('');
  const byPhase = {};
  for (const q of r.requests) {
    byPhase[q.phase] ??= { count: 0, urls: new Set(), failed: 0 };
    byPhase[q.phase].count += 1;
    byPhase[q.phase].urls.add(q.url.split('?')[0].replace(BASE, ''));
    if (q.failed) byPhase[q.phase].failed += 1;
  }
  for (const [ph, st] of Object.entries(byPhase)) {
    L.push(`### ${ph}（${st.count} 请求，失败 ${st.failed}）`);
    for (const u of [...st.urls].slice(0, 40)) L.push(`- ${u || '/'}`);
    L.push('');
  }
  return L.join('\n');
}
