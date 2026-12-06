---
id: state-current-phase
kind: state
title: 当前阶段
created: 2026-11-18T01:49:51+08:00
updated: 2026-12-05T11:05:00+08:00
status: doing
---

# 当前阶段

| 字段 | 值 |
|---|---|
| 阶段 | **cloud-truth-local-cache（3 个切片全部 done）→ 发布上线** |
| 阶段目标 | 所有数据以云端（111）为唯一真源；大文件按内容 hash 缓存，「换的时候和更改的时候才从云端拉」；不做局域网/公网双路路由 |
| 当前切片 | `S-cloud-truth-local-cache-01` / `-02` / `-03` —— **全部 `done`**（提交 `e57040f` / `a1b316e` / `6988164`，2026-12-05）✅ |
| 切片开始时间 | 2026120410（决策）→ 2026120510（实现） |
| 计划文件 | `workflow/plans/2026120510-cloud-truth-local-cache.md`（3 切片 + 依赖图 + 停止规则）；决策 `decisions/D-2026120410-cloud-data-unification/`（`resolved`）；规格 `specs/cloud-truth-local-cache/spec.md`（13 条 AC 全 `pass`） |
| 上次报告 | `reports/2026112603-代码评审与优化方向.html`（phase，`draft` —— 拍板项已定，结论段落待补） |
| 阻塞项 | 无。闸门通过（`node .gen/scripts/gen.mjs status` exit 0）。⚠ **推迟 5 项**（令牌 / 进 git 的备份产物 / 治理闸门与 CI / 判定口径 / 服务端安全）已登记 `ambiguities.md` A-002~A-007 —— **碰到这些位置要停下开决策页，不得顺手改掉** |

## 下一步（只写一个）

**发布上线并验证** —— 三个切片已在 feature 分支做完（`e57040f` / `a1b316e` / `6988164`），需要：
cherry-pick 到 `deploy/public` → `npm run release` → 部署到 111 → 真机点一遍（登录 → 打开曲子 → 确认第二次打开**不下载** → 管理界面存一首公共曲 → 确认 git 工作树干净）。

之后可能是：

1. **A-008 落地后的用户反馈** —— 注册口默认关了；用户要给家人开账号时在 systemd 单元加 `REGISTRATION_OPEN=1`
2. `1e133ca` 把用户私有谱子文件（`server-data/uploads/1/*.mid`）**加进了 git 跟踪** —— 这正是推迟项 A-003 说的事，现在变成了既成事实，要单独确认（要不要从跟踪里摘掉）
3. 按 12 个切片的顺序继续：`S-fix-prefs-01` → `S-fix-transpose-01` → `S-fix-musicxml-01` → `S-perf-screen-01` → `S-fix-engine-01` → `S-hygiene-01` → `S-archive-pi-led-01` → `S-fix-robust-01` → `S-archive-staffview-01` → `S-test-01` → `S-refactor-leadcursor-01`
4. 桌面版（Electron / PWA）—— **已调研完毕，结论是「不必做也能解决延迟」**（Chrome/Edge ≥147 授权 LNA 后直连即可），要不要做取决于「官网下载安装包」这个体验值不值那些代价（签名、200MB 体积、Web MIDI 的 Chromium WinMM 坑）
5. 人签字 `architecture/agent/key/REGISTRY.md` 里 11 条候选 key 的级别与 `confirmed_by`

## 未关闭决策（影响当前推进的）

| decision_id | 未关闭项 | 卡点 |
|---|---|---|
| 无 | — | — |

## 交接备注

- 仓库原本没有 `.gen/`。2026-11-18 首次引入：`.gen/`（工具链 + 12 个 skill）+ 根 `AGENTS.md`（宪法），skill 已装进 `.claude/skills/`（原有的 `deploy` 与 `led-strip` 未动）。
- **既有代码不受影响**：2026-11-18 那次只新增过程文件，没有改任何 `src/`、`scripts/`、`firmware/` 下的文件。
- key 登记目前全部是 `pending`（AI 提名，等人签字）。签字之前这些位置不受 `key-check` 强制拦截。
- 项目里已有一套灯带规程 `.claude/skills/led-strip/`，它与 `.gen/skills/key-guard` 职责重叠但更细（硬件细节），两者都要用：前者管怎么做，后者管改之前要不要先决策。
- **2026-11-19 补记**：`led-strip` 技能树原先停留在 2026-11-10「删蓝牙」之前的状态（说 op 翻译在浏览器 `BleTransport.ts`、链路图里还有 BLE 分支、ESP32 只有 BLE、`marquee` 只有 ESP32 有、测试基线 41/424）。已按现行代码逐条订正 —— 主文件 + protocol / esp32 / frontend / triage 四个子技能。**业务代码一行没动。**
- **2026-11-20**：`S-bootstrap-01` 收束，进入第一个实质功能切片 `S-lead-mode-acceleration-01`（L2）。这次**改了业务代码**（`src/engine/Player.ts`）—— 是 `.gen` 引入以来第一次动 `src/`。决策记录在 `decisions/D-2026112002-lead-mode-accel/`；交互在对话里一轮完成，`page.html` 存为存档页（理由写在 `progress.md`）。
- **2026-11-20（收尾）**：`S-lead-mode-acceleration-01` 切片 `done` —— 改动 = `src/engine/Player.ts`（抢先倍率）+ `tests/lead_mode.test.ts`（34 → 40 例）+ `docs/spec-2026-10-20-code-audit.md` §R23。验证 = `npx vitest run` 73 文件 / 786 用例全绿、`npx tsc --noEmit` EXIT=0、`node .gen/scripts/gen.mjs lint` 全部通过。**代码未提交**（用户没要求提交/推送）。
- **2026-11-24 ~ 11-25（点阵屏工作线）**：切片 `S-panel-order-diag-01` → `S-panel-colortest-01` → `S-panel-zoom-01` → `S-panel-sleep-01` → `S-layout-fixed-01`，全部 `done`。改动集中在 `src/led/screen/`（`ScreenRenderer` / `ScreenController` / `screenConfig` / 新增 `sleepTimer`）、`src/led/emit.ts`、`src/store.ts`、`src/ui/LedScreenSettings.tsx`、`src/ui/controls.tsx`、`src/ui/LedSettings.tsx`、`src/index.css`、`scripts/bt_pi/pi/matrix_server.py`、`docs/led-matrix-playbook.md`。最后一次验证 = `npx vitest run` 76 文件 / 812 用例全绿、`npx tsc --noEmit` EXIT=0、`node .gen/scripts/gen.mjs lint` 通过。已推 `backup/main`（`3020fce`），**111 生产待部署**。
- **2026-11-26（本会话）**：`current-phase.md` 从 2026-11-20 起一直没人刷新过 —— 阶段字段还指着 `S-lead-mode-acceleration-01`，而实际进度已走到 `S-layout-fixed-01`。本次接管按 `continuation-planner` 流程刷新，并做了一致性抽查：快照里的 16 个模块路径全部存在；11 条 key 的 `path` 全部存在且行号锚点仍在文件范围内（3 条尾锚点略超：`K-song-clock` 227>225、`K-hand-inference` 338>326、`K-scheduler-lookahead` 49>47，属轻微漂移，不影响定位）；决策目录与 INDEX 一致。
- **仍然挂着的账**（不属于本次切片）：
  - `specs/lead-mode-acceleration/spec.md` 状态仍是 `active`，AC-7（UI 与面板同步变快）= `unknown`，要人在硬件上确认后才能改成 `done`。
  - 11 条 key 候选全 `pending`，等人签字。
  - `tests/LEDGER.md` 只记到 `2026112002` 那一次 —— 11-24/11-25 的多轮测试运行**漏记**，跨月前要补。
