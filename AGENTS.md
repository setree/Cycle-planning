# CP (Cycle planning) (v0.1.9.8) — Antigravity 架构交接书与开发规则

本项目是 **CP (Cycle planning)（当前版本 v0.1.9.8）**：单文件、零后端、纯前端的骑行 + 射箭自适应训练规划系统，直连 Intervals.icu API，基于佳明数据体系与智能骑行台，支持室内外骑行、补给计算器、本周海报截图分享与反曲/复合弓射箭跨项负荷管理。

## 一、五条开发铁律（修改前必读）

1. **唯一源码真相**：所有 HTML/CSS/JS 改动必须在 `src/` 模块化源码（`build_cad_app.py`、`styles/`、`templates/`、`js/`）完成，严禁直接手改 `dist/cad_planning.html`。修改后运行 `python3 src/build_cad_app.py` 重新编译。
2. **保持单文件零后端**：禁止引入需要打包器（Webpack/Vite）或后端服务器的运行时依赖；Chart.js 等外部 CDN 必须保留 `chartReady` 离线降级保护，确保断网或本地 `file://` 双击可正常打开。
3. **保护核心数据契约**：
   - `WORKOUT_CATALOG` 必须保持 136 堂课（133 Riduck + 3 户外课，常规池上限 132），0 DSL 错误，0 韩文残留。
   - `auditPlanInvariants()` 的 12 项独立审计 ID 不可随意删减或弱化。
   - 云端同步命名与 ID 契约不可破坏：新写 `[CP Wx/Y] 课程名` 与 `external_id = cp_plan_{id}_w{X}of{Y}_{date}`，并兼容读取/识别旧 `[CAD Wx/Y]` 与 `cad_plan_...`；本地存储新键 `CP_PLANNING_V21_STATE` / `CP_PLANNING_SESSION_SECRETS`（为空时平滑回退迁移旧 `CAD_PLANNING_*`）。
4. **尊重硬件与训练边界**：
   - Intervals.icu 推送默认采用 **±3% 且总宽度 ≤15W** 的对称功率区间（`Math.floor(7.5/ftp*100)` 封顶），并保留 `singlePointPower` 单点开关；`FTP_RAMP_*` 台阶输出精确单点 `%`，`FTP_TEST_20` 主段保持 `freeride`，短 `SPRINT` 固定单点功率（适配佳明数据体系与智能骑行台 ERG）。
   - 课程库中 91/136 堂为原生自由踏频课（45 堂带目标踏频），`#set-auto-cadence` 自动补踏频默认关闭，不可强制改写原库踏频意图。
   - 绝不向用户隐藏关键调整（所有高影响修改走 M8 非静默提案确认，禁止静默覆盖已同步课表）。
5. **每次改动必跑回归**：每次修改并编译后，必须执行 `node tests/regression.mjs` 全部通过方可交付。
6. **强制遵守工程门禁规则**：所有改动与验收必须同步对照 [`.agents/rules/cp-engineering-gates.md`](.agents/rules/cp-engineering-gates.md)（根因全量排查、单一写入门禁、规范事件账本、全入口 allowlist 校验、诚实模型说明、非空对抗性测试与发布同步）。

## 二、构建与验收命令

```bash
python3 src/build_cad_app.py   # 按显式清单拼接 src/{templates,styles,js} + 压缩 data/riduck_workout_catalog.json -> dist/cad_planning.html
node tests/regression.mjs      # 运行自检 + 30组排课矩阵 + 射箭A-TSS验收 + R1~R4云端续写测试
```

### `src/` 模块化目录结构（v0.1.9.2 无损拆解）

```text
src/
  build_cad_app.py              # 240 行：压缩 136 堂课程库、按显式 BUILD_PARTS 顺序拼接 -> dist/cad_planning.html
  styles/app.css                # 主题变量 + 离线兜底 CSS
  templates/
    shell_head.html             # DOCTYPE / head / Tailwind guard / <style> 开头
    shell_nav.html              # </style> / sidebar / mobile header / <main> 开头
    tab_workouts.html           # Tab 1 课程（含伤痛详情条）
    tab_planner.html            # Tab 2 排课
    tab_history.html            # Tab 3 复盘
    tab_analytics.html          # Tab 4 状态（4 子 Tab）
    tab_settings.html           # Tab 5 设置
    tab_coach.html              # Tab 6 AI 教练
    tab_fueling.html            # Tab 补给计算
    shell_footer.html           # </main> / mobile nav / modal / toast / <script> 开头
  js/
    01_state_injury.js          # STATE、清洗、injuryLog / 三级拦截
    02_archery_atss.js          # 射箭 A-TSS 负荷引擎 + defaultState/loadState + toast/modal
    03_catalog_compiler.js      # 课程池过滤与 ±5 RPM DSL 编译
    04_readiness.js             # computeProductiveState & 负荷焦点
    05_scheduler.js             # 长周期确定性排课器
    06_tab_renderers.js         # Tab 1/2/3/4 核心渲染器
    07_remote_audit_m8.js       # R1-R4 云端对账 + M4/M5/M8/M9
    08_analytics_models.js      # 蝶形分布 / EF Trend / 峰值功率模型
    09_hrdc.js                  # HRDC v2 心率持续时间曲线
    10_metabolic_lab.js         # 乳酸 / Mader / Durability 实验室
    11_icu_sync.js              # Intervals.icu API 同步与推送
    12_ai_coach.js              # DecisionPacket + LLM Coach（默认关闭）
    13_fueling.js               # 补给计算器引擎与事件绑定
    14_events_nav.js            # 导航与全局事件绑定
    15_poster.js                # 本周分享海报 2× Retina Canvas
    16_init_selftest.js         # renderAll / runSelfTest / init
```

## 三、v10–v15 核心能力总览（补充早期白皮书）

### 1. 生理准备度、防过载与执行度引擎（M1–M5, M8, M9）
- **M1 准备度模型**：中位数 HRV/RHR + SD 偏离评估，基线计算排除近 4 天并引入 `steps` 信号。
- **M2 四重负荷护栏**：G1 单调性（Monotony）、G2 48h 内 Z5+ ≤ 25m、G3 Treff 极化指数（PI）、G4 ACWR（覆盖 W1–W2 与排课联动）。
- **M3 Pmax 能力封顶**：`applyPmaxCapacityCap` 仅向下封顶短冲刺目标，不盲目拔高。
- **M4 执行度评分**：`computeExecutionScore`（0–100 TiZ），v15 起采用云端优先回读链：`paired_activity_id → remote date → local plan`。
- **M5 12 项独立审计**：`auditPlanInvariants` 校验高强 48h 间距、周负荷上限、`<50%` 欠交付、非训练日留空、单日时长帽、课程 ID 有效性、轻松槽无高强渗透、周高强上限、减量周低于前周、周预测 ACWR ≤1.50（跳过稀疏锁定周）及无空周；`window.runSelfTest()` 另校验周 TSS/h ≤ 65、3:1 减量比与赛前 Taper（`APP_OPENER_RACE`）。
- **M8 非静默调整提案**：涵盖欠练/高疲劳/优先级裁剪（`#btn-adj-prio-trim`）及云端漂移提案（`remote_sync_drift`）。
- **M9 能力地板衰减**：`computeCapacityFloorFtp` 基于 90d PDC 计算能力地板。

### 2. 排课器与日历推送契约（v11–v14）
- **CTL 周响应反演**：`CTL_INV_K ≈ 6.52`，维持期支持 `ctl_floor`，三层 Net CTL 补齐 + 双向 Net CTL 向下裁剪（12 周目标 `maintain 0 / build +4 / breakthrough +7`）。
- **节假日与第三方保护**：遵循 Intervals.icu 独占 `end_date_local`（`cur < eDt`）；推送时自动跳过已完成骑行、节假日和第三方非 CP/CAD 课表，支持可选 0-TSS 节假日 NOTE 占位。
- **中途周与补给**：正确处理 `d.past` / `wk.partial`；≥90 分钟课程自动提示 60–90 g/h 碳水补给卡片。
- **SVG 交互预览**：课程功率图支持悬停提示 `#svg-seg-tooltip`。

### 3. 射箭负荷测算模块（A-TSS，v13–v14）
- 详见 `docs/射箭负荷测算模块_设计说明_v1.md`。
- 核心函数：`calcArcheryLoad`、`migrateArcheryItem`、`applyArcheryNextDayProtection`。
- 四分量模型（箭数/磅数/距离强度/持弓疲劳）按 0.30 CTL（由 `#arch-count-ctl` 勾选开关控制，默认开启）与 0.60 ATL 融入 `computeProductiveState()`，并在高负荷射箭次日触发保护。

### 4. 云端课表镜像、对账与延续排课（R1–R4，v15）
- **R1 云端镜像**：同步时并行拉取 `-28d ~ +28d` 的 `WORKOUT` 事件至 `STATE.remotePlannedEvents`。
- **R2 标题与 ID 标记**：推送课表带 `[CP Wx/Y]` 前缀与 `cp_plan_` `external_id`，回读时同时兼容识别旧 `[CAD Wx/Y]` / `cad_plan_` 并自动提取当前周序号与总周期。
- **R3 非静默漂移检测**：当 Intervals.icu 当周课表与本地不一致时，弹出 `remote_sync_drift` 提案，不静默覆写。
- **R4 延续排课与 v16 加固**：`openContinueFromRemoteModal` + `continuePlanFromRemote`：
  - 按真实日历周差对齐锚定周（自动排除 `<W1` 历史旧周与重叠周），`REMOTE_*` 临时课表持久化至 `STATE.remoteWorkoutStubs`；
  - 统一 `getActiveWeek()` / `getWeekByNum()` 解耦 `weekNum` 与数组下标，周日滚动刷新保留 `cycleStartDate`；
  - 推送采用「先 POST 并校验全部返回 `id`，再清理旧 `cp_plan_` / `cad_plan_` 未配对事件」零丢课机制；
  - 支持 JSON 档案导出与导入恢复（自动保留现有 API Key）、离线 CSS 兜底、强正则 `validateDsl` 语法校验。

## 四、关键函数索引（位于 `src/js/` 各模块）

- `computeZoneButterflyModel(activities, opts)`：v19.0 纯函数，汇总 4W/12W 有效骑行功率 7 区与心率 5 区分布并返回标准信封
- `computeEfTrendModel(activities, opts)`：v19.0 纯函数，稳态有氧初筛 + 同日时长加权聚合 + 单次异常日初筛 + 时长加权最小二乘回归（EF Trend）
- `sanitizeLactateTests(arr)`：v0.1.9.2 共享乳酸样本清洗函数（仅保留有限 `50–600 W` / `0.4–20 mmol/L` 有效条目，防止 DOM XSS 与空指针）
- `computeActivityHrCurve(hrArr, timeArr, opts)` / `aggregateHrDurationCurve(cacheActs, activities, opts)`：v0.1.9.2 HRDC v2（真实时间戳 1Hz 重采样、固定宽生理边界 `[20, 250]`、缓存 schema v2 指纹失效、排除幽灵活动、阈值努力门槛 LTHR 推算）
- `computeLactateFitModel(rawPoints)` / `computeMaderMetabolicModel(opts)` / `computeDurabilitySim(opts)`：v0.1.9.2 代谢与耐久实验室（≥5 点与病态过冲护栏、Mader 无平衡根返回 `outside_model_range`、扁平 PDC 仅看 `!vlaOvr`、糖原动态功率与外源糖守恒）
- `isValidIsoDate(s)` / `evaluateInjuryStatus(bodyStatus, injuryLog, todayStr)` / `getInjuryChronicStatus(injuryLog, site, todayStr)` / `recordInjuryLog(entry)` / `clearInjuryRedFlags(todayStr)` / `sanitizeInjuryLog(arr)` / `sanitizeBodyStatus(bs)`：v0.1.9.5 骑行高频伤痛三级拦截、UTC 往返日历校验与原型键防护、粘性 RED（无 7 日自动过期、优先于 `pendingDetail`、含慢性劳损）+ 显式恢复确认、同日已清除记录不复活、AI 7 日恢复窗门禁（含 `mod` 跨入 `LONG` 拦截与 `hasOwnKey`）、锁定周只读保护、医学红线（`neck_down`）硬阻断推送、`postDeloadCap` 持久化、预算裁剪二次缩钠与 `exoDualRatio` 连续透传
- `zoneSec(z)`：v0.1.9.3 共享分区时长适配器（兼容数值秒数组与 `{secs}` 对象）
- `switchAnalyticsSubtab(subtab)` / `renderAnalyticsTab()`：数据分析 4 子 Tab（体能与负荷 / 功率档案 / 心率与效率 / 代谢与耐久）与惰性 Chart.js 渲染
- `calcArcheryLoad(o)`：射箭 A-TSS 四分量计算
- `calcFuelingPlan(cfg, weightKg, ftp)`：v18.2 纯本地确定性补给计算引擎（室内/室外/比赛三模式、共享二维碳水矩阵 `getCarbMatrixPerHr`、SGLT1 每小时单糖当量护栏、水壶碳水封顶与清水瓶拆分、随车水壶上限与补水点一键修正、骑后净脱水补液上限 ≤3000ml 与三档恢复分级、赛前/途中早餐与上管补给贴纸）
- `renderWeekShareCanvas(wk, opts)` / `openShareWeekModal()`：v18.2 纯原生 2× Retina Canvas 本周课表分享海报（浅/暗双主题、4 格 KPI、教练说、真实 Coggan 多区功率柱状图、PNG 下载与剪贴板复制）
- `computeProductiveState()`：CTL/ATL/TSB + 射箭负荷融合
- `generateFullPlan()`：长期周期计划生成主入口
- `continuePlanFromRemote(...)`：基于云端课表的延续排课引擎
- `computeExecutionScore(act, plan, remoteEvents)`：云端优先执行度评分
- `auditPlanInvariants(plan, cfg)`：12 项独立计划不变量审计
- `window.runSelfTest()`：内置全库与核心不变量自检

## 五、隐私与安全边界

- 切勿在源码、测试脚本或 Git 提交中硬编码任何 Intervals.icu `athleteId` 或 `API_KEY`。
- 如需离线调试真实数据，请将导出的 JSON 放在 `.gitignore` 忽略的路径（如 `fixtures/private/`）下。

## 六、多 Agent 协作分工（5+1 架构，位于 `.agents/`）

项目已按 **总控（Coordinator）+ 5 专职 Agent** 拆分，详见 `.agents/README.md`：
- `cad-dev`（`.agents/agents/cad-dev.md`）：程序开发工程师（**唯一**业务源码写者，负责 `src/` 模块源码与构建）
- `cad-qa`（`.agents/agents/cad-qa.md`）：程序测试与安全审计（仅写 `tests/` 与运行回归/安全扫描，不改业务源码）
- `cycling-coach`（`.agents/agents/cycling-coach.md`）：运动教练（只读评审：周期化、负荷护栏、射箭 A-TSS、医学红旗）
- `sports-nutritionist`（`.agents/agents/sports-nutritionist.md`）：运动营养师（只读评审：补给计算器、碳水/水钠/渗透压/早餐）
- `rider-tester`（`.agents/agents/rider-tester.md`）：试用者 & UX 体验官（只读评审：新手空白态与进阶骑友双视角体验）
