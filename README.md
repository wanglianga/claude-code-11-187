# 阳工 · 屋顶太阳能配置台（Solar Config Console）

安装人员在客户家里用手机浏览器配置屋顶太阳能设备的**纯前端静态应用**：React 18 + TypeScript + Vite 构建，产物是可由任意静态服务器 / nginx / Docker 托管的纯静态文件，**不依赖自建应用服务、不依赖后端数据库**。

覆盖题目场景：

- 目录含 **18,000 款**光伏板 / 逆变器 / 储能（v1 基线），三种屋顶尺寸（S/M/L）与**带编号接口**（J1…J6，含接口类型与功率/容量规格）。
- **12 份已确认方案**随数据内置，设备资料在方案间高度复用（同一份列存目录包 + 方案引用型号 + 报价快照）。
- 替换设备后即时给出**真实兼容结果与报价**：接口不一致、额定功率不同的相似型号禁止混装，引擎逐规则报错。
- 屋顶 SVG 布局支持触摸/鼠标连续拖动改位，拖拽走直接 DOM 变换 + rAF 帧采样。
- 现场断网可完整核对已确认方案（IndexedDB + Service Worker 双层离线）。
- **两版目录**：v1（18,000 款）与 v2（调价 703、停售 87、新增 48，含旗舰板继任型号 `PV-011001`）。联网更新后新方案使用 v2 新库存；已确认报价永久按当时目录版本与价格快照复演，并可与当前目录重估做差额对比。
- 应用内置「验证记录」抽屉：冷开 / 切换 / 替换 / 拖动 / 保存 / 更新 / 断网回查的等待、请求、存储占用、JS 堆与帧统计，可导出 JSON。
- 提供可复现的 Playwright 端到端验证脚本与报告（弱网节流、移动 Chromium、进程树内存采样）。

## 一键启动（Docker / Compose）

仓库已包含 `Dockerfile` 与 `docker-compose.yml`（多阶段构建：Node 构建 → nginx 托管静态产物）：

```bash
docker compose up --build
# 浏览器打开 http://localhost:8080
```

健康检查：`http://localhost:8080/healthz` 返回 `ok`。nginx 已开启 gzip、哈希资源 immutable 缓存、`/data/` 与 `sw.js` 不缓存。

> 若本机没有 Docker，使用下面的本地 Node 方式，产物与 Docker 内完全一致。

## 本地开发与静态发布

要求 Node.js 22（仓库在 Node 22.14 验证；npm 源已配置为 npmmirror）。

```bash
npm install            # 安装依赖（Playwright 浏览器在验证时单独安装）
npm run gen:data       # （构建会自动执行）确定性生成 public/data 下两版目录与 12 方案
npm run dev            # 开发服务器 http://localhost:5173 （--host 0.0.0.0）
npm run build          # 生成数据 + tsc 类型检查 + vite 生产构建到 dist/
npm run serve:dist     # 零依赖静态服务器托管 dist/（gzip + 缓存头），http://localhost:4173
npm run preview        # 等价的 vite preview（http://localhost:4173）
```

从静态发布文件启动的最小方式：

```bash
npm run build
npm run serve:dist      # 或：npx vite preview --port 4173；或把 dist/ 交给 nginx / python3 -m http.server
```

## 测试账号

登录为**纯本地校验**（无后端），登录页已预填并提供一键填入按钮：

| 角色 | 账号 | 口令 |
| --- | --- | --- |
| 安装工程师（林晓峰，阳光乡服安装队） | `installer@sunfield.cn` | `solar2026` |
| 方案审核员（陈敏，SunField 运维中心） | `reviewer@sunfield.cn` | `solar2026` |

登录态保存在 `localStorage`（`solar-console.session.v1`）；验证脚本会预置该会话模拟回访安装员的冷开。

## 验证方式与实测结论

### 一键 E2E 验证（可复现）

```bash
npm run build
npm run verify:setup   # 首次：安装 Playwright Chromium（如已装可跳过）
npm run verify          # 启动静态服务器(端口 4188)并执行完整场景
```

`scripts/verify.mjs` 使用 Playwright 启动移动模拟 Chromium（412×915、touch、Android UA），通过 CDP 施加 **4 Mbps（500 KB/s）+ 100 ms RTT** 节流，并自动完成：

1. 冷开 → 记录应用侧「导航→配置台就绪」耗时、资源请求/字节/耗时、存储与 JS 堆；
2. 依次切换 12 份已确认方案，独立用 `public/data` 复算报价，逐项核对**型号编码、容量 kWp/kW/kWh、已铺槽位数、报价总额、报价版本标记**；
3. 新建 R-M 双串草稿：搜索异接口型号 `PV-000080` → 断言 `PORT_INTERFACE_MISMATCH / MIX_INTERFACE / MIX_POWER / INV_DC_INTERFACE_MISMATCH`；再换异功率 `PV-000145` → 断言 `MIX_POWER`；一键统一 → 恢复兼容；
4. 连续拖动板位（26 步插值、约 0.5 s），读取应用内 rAF 帧统计 p95，并断言槽位归属更新；
5. 保存报价 → 校验快照号、目录版本 v1、金额与独立复算一致；
6. `context.setOffline(true)` 后重载 → 断网横幅、`offline-recheck` 事件、逐份核对 12 方案与已保存方案；
7. 恢复联网并在线重载 → 点击「更新目录到 v2」→ 校验变更计数；打开 PL-04 确认 v1 锁定报价不变且出现 v2 重估差额；新建 R-M v2 方案、替换为继任型号 `PV-011001`、统一并保存为 v2 报价；
8. 独立上下文验证测试账号登录；
9. 采样 Chromium 进程树 `/proc` 内存（RSS 求和与 PSS 求和两种口径）。

产物：

- `reports/verification-report.md` — 人读报告（阈值表、12 方案核对表、替换时序、断言明细、请求清单、截图索引）；
- `reports/metrics.json` — 全部事件、请求、存储、内存、检查项的机器可读结果；
- `reports/shots/*.png` — 关键场景截图；`reports/server.log` — 静态服务器日志。

> 验证结论只描述本机实际执行的结果；最新一次运行的数字见 `reports/verification-report.md` 与下文「实测结果」。

### 实测结果（最终一轮 `npm run verify`，报告 `reports/verification-report.md`）

环境：Playwright Chromium 131，移动视口 412×915 / touch / Android UA，CDP 节流 4 Mbps + 100 ms RTT，静态服务器为本仓库 `scripts/serve-dist.mjs`（gzip）。**102 项断言全部通过，退出码 0。**

| 指标 | 目标 | 最终轮实测 | 结论 |
| --- | --- | --- | --- |
| 冷开可开始配置（导航→配置台就绪，应用内计时） | ≤ 1.5 s | **653 ms**（节点墙钟 865 ms；多轮运行 602–934 ms） | ✅ |
| 替换设备→兼容结果+报价（5 次替换/统一动作最大值） | ≤ 250 ms | **7 ms**（各动作 2–7 ms；多轮 4–16 ms） | ✅ |
| 连续拖动主视图帧间隔 p95（54–55 个 rAF 帧） | ≤ 55 ms | **16.8 ms**，max 16.8 ms，超 55 ms 帧 0 | ✅ |
| 核心交互窗口进程树内存增量（PSS 求和，空白页基线→保存） | ≤ 220 MiB | **144 MiB**（RSS 求和口径 202 MiB；多轮 PSS 87–150） | ✅ |
| 全流程进程树 PSS 增量（含断网重载、v2、第二登录上下文、截图） | 参考 | 175 MiB | — |
| JS 堆（`performance.memory`，冷开目录解码后） | — | used **9.5 MiB** | — |
| 方案切换等待（12 次） | 记录 | avg 9 ms / p95 14 ms / max 14 ms | ✅ |
| 断网重载回查 | 方案完整可用 | `offline-recheck` 218 ms；离线切换 max 19 ms；12 方案 + 已存方案逐项核对通过 | ✅ |
| 目录 v1→v2 在线更新 | 新库存生效、旧报价不变 | 更新耗时 280 ms；调价 703 / 停售 87 / 新增 48；PL-04 v1 快照 ¥58,923.41 不变，v2 重估 ¥59,460.53（上浮 ¥537.12，与独立复算一致） | ✅ |
| 存储占用（`navigator.storage.estimate` + IDB 逻辑字节） | 手机空间有限 | 最终站点已用 **3.19 MiB**；IndexedDB 逻辑 **1.59 MiB**（两版 18k 列存包 + 12 方案 + 事件）；Cache Storage 10 条（SW 壳） | ✅ |
| 12 方案型号/容量/布局/报价/版本核对 | 全部一致 | 12/12 报价与脚本独立复算分毫不差，槽位数与 kWp/kW/kWh 全对，报价版本均标记 v1 | ✅ |
| 测试账号登录（安装员预置会话冷开 + 审核员 UI 登录） | 可用 | `reviewer@sunfield.cn` 登录进入、方案数 12；错误口令有提示 | ✅ |

性能设计与测量口径说明：

- 冷开关键路径只加载单包 JS（gzip 70 KB）+ CSS（gzip 5.9 KB）+ `bootstrap.json`（gzip 5.2 KB）；18,000 款目录包（gzip 154 KB）后台加载，不阻塞配置台首屏。冷开 Resource Timing 中目录包显示 `transferSize=0` 是 Service Worker/缓存命中的资源计时口径，Playwright 采集的完整请求清单（`reports/metrics.json` 的 `requests`）记录了全部网络请求与阶段。
- 内存同时给出 **PSS 求和**（`/proc/<pid>/smaps_rollup`，共享页按比例分摊，对应 Android `dumpsys meminfo` 口径）与 **RSS 求和**（`/proc/<pid>/status` VmRSS，共享页重复计入，数值偏高）。判定门槛采用 PSS 核心窗口增量；采样为 500 ms 间隔、相对 `about:blank` 同浏览器基线。
- 应用内「验证记录」抽屉可实时查看同类事件、请求表与存储/内存；`reports/metrics.json` 含全部事件、请求、采样与 102 项断言明细，`reports/shots/` 为关键场景截图。

> 本沙箱没有 Docker 守护进程，因此未实际构建镜像；Dockerfile/Compose/nginx 配置按多阶段静态发布编写，本地已用等价的 `scripts/serve-dist.mjs`（gzip + 缓存头）托管同一 `dist/` 产物并完成上述全部验证。

## 架构与性能设计

```
index.html                内联 __BOOT_T0__ 计时起点 + 启动 splash
src/
  domain/core.ts          类型、列存包解码与索引/搜索、兼容引擎、报价引擎、默认配置、目录 diff
  data/db.ts              IndexedDB 封装（kv / catalogs / plans / events）+ 逻辑字节估算
  data/api.ts             trackedFetch（请求日志/字节/耗时/缓存判定）、引导与目录加载、种子方案
  data/accounts.ts        本地演示账号与会话
  metrics.ts              指标事件环、netLog、存储/内存快照、rAF FrameMeter
  state/store.ts          useSyncExternalStore 轻量 store + 全部动作 + 计时桥
  components/             Login / TopBar / PlanBar / PlanDrawer / RoofCanvas(拖拽) / RoofCard
                          CompatPanel / BomPanel / QuotePanel / Picker(虚拟化) / MetricsDrawer
                          NewPlanDialog / BootScreen(Drawer) / Toasts
  styles.css              移动优先设计系统（无 UI 框架）
public/
  sw.js                   离线 SW：导航/数据网络优先回退缓存，哈希资源缓存优先，预缓存入口
  manifest.webmanifest、icon.svg
scripts/
  gen-data.mjs            确定性数据生成（固定种子，字节可复现）→ public/data/*.json
  serve-dist.mjs         零依赖静态服务器（gzip/缓存头/healthz）
  verify.mjs              Playwright 全场景验证 + 报告
Dockerfile / docker-compose.yml / nginx.conf
```

关键工程决策：

1. **冷开不加载 18k 全量对象阻塞首屏**：首包只有 React+业务单包（gzip ≈ 70 KB）+ CSS（gzip ≈ 5.7 KB）；`bootstrap.json`（屋顶+12 方案+规则，gzip ≈ 5.2 KB）先行渲染方案视图；目录采用「字典 + 列存行数组」紧凑包（v1 raw 769 KB / **gzip 154 KB**），后台并行加载并建索引，不阻塞「开始配置」。
2. **18k 目录的查找与校验**：列存解码为共享字典引用的紧凑对象 + `Map<code,Product>` 与按类目分桶；搜索为多 token 线性扫描 + 编号前缀排序（毫秒级）；选择器使用自研虚拟列表（仅挂载可见行），每行徽标只对可见行做一次整方案推演。
3. **替换 ≤250ms**：兼容引擎是纯函数、按编号接口与功率规格做 O(线路数) 规则检查；替换动作在事件处理中同步更新 store，结果面板在 effect 中上报「点击→呈现」耗时；无网络请求（目录已在本机）。
4. **拖动帧率**：pointer 事件中直接写 SVG `transform`/提示矩形属性，不触发 React 重渲染；rAF 采样帧间隔并在松手时输出 p95。
5. **空间复用与离线完整**：两版目录各只存一份列存包到 IndexedDB（合计逻辑占用 < 2 MiB）；12 方案只引用型号并内嵌报价快照（bootstrap 仅 28 KB）。打开/保存方案时所需信息全部可从本机目录包与快照解析；SW 缓存应用壳，IndexedDB 缓存数据与方案，断网重载可用。
6. **报价版本冻结**：已确认方案的 `quote` 是不可变快照（报价号、目录版本、规则版本、逐项单价/数量/总额、容量）。目录升级只影响新草稿/新方案与「当前目录重估」对比，绝不回写已确认报价。

## 数据模型要点

- 接口（带数字 id 与编号 code）：`PV-MC4-1000(1)`、`PV-MC4-1500(2)`、`AC-230-1P(3)`、`AC-400-3P(4)`、`BAT-LV48(5)`、`BAT-HV400(6)`。
- 屋顶编号接口示例：R-S = J1 PV-MC4-1000 ≤8kW + J2 AC-230 ≤8kW；R-M = J1/J2 PV-MC4-1500 ≤12kW（左右两串分区）+ J3 AC-400 三相 ≤15kW + J4 AC-230 ≤8kW；R-L = J1–J3 三个 PV 分区 + J4 三相 20kW + J5 高压储能 30kWh/10kW + J6 单相 10kW。
- 兼容规则：同方案所有光伏串必须同型号；接口 id 必须与屋顶 PV 接口、逆变器直流口一致；串功率不超接口上限；直流总功率在逆变器额定的 0.3–1.3 倍区间；逆变器交流口匹配屋顶 AC 接口；储能接口匹配逆变器电池口与（L 屋顶）J5 功率/容量。

## 说明与边界

- 数据为 `scripts/gen-data.mjs` 以固定种子生成的**演示目录**（品牌/型号均为虚构），用于满足题目规模与两版演进验证；价格单位为分（CNY fen）。
- 应用无任何网络后端；「联网更新目录」是对同源静态 `catalog-v2.pack.json` 的版本切换与 IndexedDB 更新，模拟现场联网后的目录推送。
- 本仓库不执行 Git 提交/推送；`reports/` 为验证产物目录。
