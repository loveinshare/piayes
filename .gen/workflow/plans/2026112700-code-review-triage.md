---
id: plan-2026112700-code-review-triage
kind: plan
title: 切片计划 · 代码评审后的优化方向落地
created: 2026-11-27T00:55:00+08:00
updated: 2026-11-27T00:55:00+08:00
status: doing
feature: code-review
links: [D-2026112700-code-review-triage]
author: agent
---

# 切片计划 · 代码评审后的优化方向落地

> 依据：`.gen/reports/2026112603-代码评审与优化方向.html`（82 条独立问题）
> 决策：`.gen/decisions/D-2026112700-code-review-triage/`（17 问逐个拍板）
> 本计划是**决策的落地清单** —— 顺序由用户在决策里定死，实施时不再重排。

## 目标（可验收）

用户拍板的 **12 个切片全部落地**，且：① 每片有验收证据（命令 + 输出摘要）进 `tests/LEDGER.md`；
② 全量 `npx vitest run` 与 `npx tsc --noEmit` 保持绿；③ `node .gen/scripts/gen.mjs lint` 无 error；
④ 推迟的 5 项在 `ambiguities.md` 里有解锁条件。

## 非目标（明确不做）

- **不做推迟的 5 项**：点阵屏令牌链（Q2）、进 git 的备份产物（Q6）、治理闸门与 CI（Q7）、判定口径 perfect/good（Q8）、服务端安全 7 条（Q14）。**已批切片里若碰到这些位置，显式写「此处不动」并说明** —— 不得顺手改掉等于绕过决策。
- **不动 `src/engine/Scoring.ts` 的阈值数值** —— S-fix-transpose-01 与 S-fix-engine-01 只改「用哪个音高 / 怎么表达 delta」，不改窗口大小。
- **不改对外契约**：不动 `/api/score-profile` 的形状、不动点阵屏 op 词表、不动 SQLite schema、不动公开乐库格式。
- **不重启树莓派**（除 S-archive-pi-led-01 需要 `systemctl disable --now` 与 S-perf-screen-01 需要重装 `matrix_server.py`）；改 Pi 上文件前先备份。

## 依赖图

```
S-fix-ignore-01 ──┐
S-fix-prefs-01  ──┤
S-fix-transpose-01 ─┤
S-fix-musicxml-01 ─┤        （前 4 个互不依赖，可并行）
S-perf-screen-01 ──┤
S-fix-engine-01 ──┤
S-hygiene-01    ──┤
S-archive-pi-led-01 ─┤
S-fix-robust-01 ─┤
S-archive-staffview-01 ─┤
S-test-01 ──────┤
                  └──► S-refactor-leadcursor-01（排最后，且依赖 S-test-01 的抢先模式测试先补上）
```

**唯一有强制顺序关系的是最后一片**：`S-refactor-leadcursor-01` 的前提是「先补 LeadCursor 单元测试」，
那批测试属于 `S-test-01` 的一部分 —— 所以 `S-test-01` 必须先落地。

## 切片

### S-fix-ignore-01 「忽略」功能两个 bug

- 状态：`todo`
- 验收：① wait 模式下把已到点的音标忽略 → 不再冻结、弹它不计 hits/perfect/连击；② 同音高的忽略音不再吞掉正常音的提前按
- blocked_by：无
- touch：`src/engine/PlayAlong.ts`、`tests/ignore_notes.test.ts`
- 做法要点：`setIgnored` 要把已在 `required` 里的音摘掉（复用 `releaseNote`）；`userPress` 里 `ignoredPressMatch` 排到 `recent` 之后
- 回滚：`git revert <sha>`
- 停止规则：若摘掉 `required` 的音导致冻结逻辑不再收敛 → 停，转 repair
- 证据：（完成后填）

### S-fix-prefs-01 偏好落盘 + 删死 setter

- 状态：`todo`
- 验收：① 改音量/移调/节拍器/倒计时 → 刷新后保持；② `grep setVolumePersistent` 等 8 个死 setter 全仓零命中；③ `waitMs` 已从 `UIState`/`PrefsState`/`PersistedPrefs` 移除
- blocked_by：无
- touch：`src/store.ts`、`src/ui/RightDock.tsx`、`src/ui/SettingsDrawer.tsx`、`src/ui/CountdownToggle.tsx`、`tests/prefs_sync.test.ts`
- 做法要点：把 `savePrefs` 并进 `setVolume`/`setTranspose`/`setMetronome`/`setUseCountdown`（照抄 `setHand` 的写法）；删 `*Persistent` 家族 + `setWait` + `setWaitMs`
- 回滚：`git revert <sha>`
- 停止规则：若某个调用点依赖旧 setter 名字 → 停，改计划
- 证据：（完成后填）

### S-fix-transpose-01 移调统一到「移调后」【L3】

- 状态：`todo`
- 验收：① 移调 +2 时，音条位置、宽度、键盘高亮三者一致；② 判定按 `midi+transpose` 匹配（弹画面指的那个键判对）；③ 点阵屏与网页表现一致
- blocked_by：无（决策 `D-2026112700-code-review-triage` Round 4 已 `resolved`，即人签字）
- touch：`src/render/FallingNotes.tsx`、`src/engine/Player.ts`、`src/engine/PlayAlong.ts`
- 做法要点：`noteWidth(midi, whiteKeyW, transpose)` 内部用 `midi+transpose` 判黑键（对齐 `ScreenRenderer.tsx:540`）；键盘高亮去掉 `+transpose`（`pressed` 装的就是物理键）；判定与 `pressedNotes` 匹配时加同一个 transpose
- 回滚：`git revert <sha>` —— **注意这会回滚判定路径的改动，需重跑 `tests/lead_mode.test.ts`**
- 停止规则：若改动判定匹配后 `tests/scoring.test.ts` 的窗口断言失败 → 停（说明阈值也隐式被动了）→ 转 repair
- 证据：（完成后填）
- ⚠ 触 `K-timing-window`（critical）。本次决策批复覆盖**本切片的取舍**，不等于 key 登记签字（`REGISTRY.md` 的 `confirmed_by` 仍 `pending`）

### S-fix-musicxml-01 MusicXML 时值 / tempo / divisions

- 状态：`todo`
- 验收：① 带休止符的 MusicXML，音符时值等于自己的 `<duration>`；② 多 part 文件的全曲 bpm 不被别的 part 污染；③ 异构 `divisions` 的多 part 文件时间轴不错位
- blocked_by：无
- touch：`src/parser/parseXml.ts`、`tests/parser.test.ts`
- 做法要点：用 `<duration>` 算 `noteEnd`（`ticksToSeconds` 现成）；tempo 只取 part1 + 排序 + 同 ticks 保留第一条；`divisions` 改成 per-part 读
- 回滚：`git revert <sha>`
- 停止规则：若发现 `<voice>` 是修好时值的前置条件 → 停（那是数据模型扩展，L3，另开决策）
- 证据：（完成后填）

### S-perf-screen-01 点阵屏链路性能

- 状态：`todo`
- 验收：① `mirror_chain_bands` 每行从 256 次 Python 切片降到 2 次 C 调用，**4 个不变性测试全绿**（像素顺序反了、RGB 序不动、每口独立、帧长不变）；② 帧缓冲乒乓后画面不冻结（内容相同跳过、内容变化立刻发）；③ `drawNotes` 不再每音符扫 4 遍
- blocked_by：无
- touch：`scripts/bt_pi/pi/matrix_server.py`、`src/led/screen/ScreenRenderer.ts`、`src/led/screen/ScreenController.ts`、`src/led/screen/frameGate.ts`、`scripts/bt_pi/tests/test_matrix_server.py`、`tests/led_screen_render.test.ts`
- 做法要点：`bytearray.reverse()` + 扩展切片换 R/B；**帧缓冲必须两块交替**（`frameGate.ts:56` 的 `a === b` 早退会把帧全跳过 → 画面冻结）；`resolveHand` 只算一次 + 四桶绘制
- 回滚：`git revert <sha>`
- 停止规则：若乒乓后出现画面冻结 → 立刻回滚这一项（多半是只用了单块 buffer）
- 证据：（完成后填）
- ⚠ 需在树莓派上重装 `matrix_server.py` 并复测面板画面

### S-fix-engine-01 引擎记账一致性【L3】

- 状态：`todo`
- 验收：① 冻结后不会对同一音发两次 NoteOff；② 同音高并发声部不互相掐断、NoteOff 不早于自己的 NoteOn；③ 播放中改移调后 NoteOff 打在正确的音高；④ 键盘判定用事件时间戳；⑤ 提前按不再一律记 perfect、`playedDelta` 保留真实提前量
- blocked_by：无（决策 Round 10 已 `resolved`）
- touch：`src/engine/Player.ts`、`src/engine/Accompaniment.ts`、`src/engine/PlayAlong.ts`、`src/input/KeyboardInput.ts`、`tests/lead_mode.test.ts`、`tests/player.test.ts`、`tests/playAlong.test.ts`
- 做法要点：`freezeAt` 停音时同步 `playingNotes`/`noteRoutes`（**「灯灭」与「发声停」要拆成两件事**）；`activeNotes` 改按 (midi, voice) 记账（照搬合成器 P1-13 的修法）；NoteOff 用发声时记下的音高；键盘用 `e.timeStamp`；负 dt 改按绝对偏差取最小
- 回滚：`git revert <sha>`
- 停止规则：若 ⑤ 的改动让 `tests/scoring.test.ts` 的窗口断言失败 → 停 → 说明阈值被隐式改动 → 转 repair
- 证据：（完成后填）
- ⚠ 触 `K-scheduler-lookahead` / `K-timing-window`（critical）

### S-hygiene-01 归档留下的账

- 状态：`todo`
- 验收：① `git check-ignore firmware/` 有输出；② 全仓无指向 `src/led/scanCursor.ts` 等已归档文件的引用；③ `getRequiredIndices` / `cursorNoteOn` / `releaseNote` / 3 个残留灯带字段全仓零命中；④ `archive/led-strip/README.md` 写明复活前提
- blocked_by：无
- touch：`.gitignore`、`src/engine/Player.ts`、`src/engine/PlayAlong.ts`、`src/store.ts`、`src/App.tsx`、`archive/led-strip/README.md`
- 做法要点：⚠ `releaseNote` 的功能会被 S-fix-ignore-01 复用 —— **两片都在 `PlayAlong.ts` 上动它，顺序上 S-fix-ignore-01 在前**，本片只删 `cursorNoteOn` 与确认 `releaseNote` 已不再死代码
- 回滚：`git revert <sha>`
- 停止规则：若删 `releaseNote` 后发现还有调用点 → 停
- 证据：（完成后填）

### S-archive-pi-led-01 树莓派侧灯带归档 + 停用

- 状态：`todo`
- 验收：① 灯带脚本与 3 个 systemd 单元进 `archive/led-strip/`；② `install.sh` 不再安装/enable；③ 生产上 `systemctl is-enabled` 三个服务 = disabled；④ `test_led_reliability.py` 已删，Python 用例数从 88 变为 64；⑤ 点阵屏不受影响（`led-matrix.service` 仍 active，面板仍能推帧）
- blocked_by：无
- touch：`scripts/bt_pi/pi/`、`scripts/bt_pi/tests/test_led_reliability.py`、`archive/led-strip/`、`docs/led-matrix-playbook.md`
- 做法要点：⚠ **`led-matrix.service` 的 `LED_TOKEN_FILE` 要保留** —— 点阵屏在用；只有 `led-remote`/`ws-led-bridge`/`bt-gpio` 三个停掉
- 回滚：`git revert <sha>` + `systemctl enable --now` 三个服务
- 停止规则：若停用后点阵屏连不上 → 停（多半是 `Conflicts=led-remote.service` 的依赖写错了）
- 证据：（完成后填）
- ⚠ 涉及生产硬件操作（systemd），动手前先确认树莓派可达

### S-fix-robust-01 健壮性小修

- 状态：`todo`
- 验收：① manifest 里 `tracks` 是未知值 → 乐库面板不崩，显示「—」；② 500 响应不含内部路径/SQL 片段，且带 `X-Request-Id`；③ `Cookie: pf_session=%ZZ` → 401 而不是 500
- blocked_by：无
- touch：`src/library.ts`、`src/ui/Library.tsx`、`scripts/server/api.mjs`、`scripts/server/auth.mjs`、`scripts/server/handler.mjs`、`tests/`
- 做法要点：`TRACK_BADGE` 加兜底 + `loadManifest()` 后 item 级清洗；500 回固定文案 + `crypto.randomUUID()` 作 `X-Request-Id`；`parseCookies` 的 `decodeURIComponent` 套 try/catch
- 回滚：`git revert <sha>`
- 停止规则：若统一 500 文案后前端依赖 `e.message` 的分支判断 → 停，改计划
- 证据：（完成后填）

### S-archive-staffview-01 五线谱归档

- 状态：`todo`
- 验收：① 纯逻辑进 `src/render/staffModel.ts`；② `src/App.tsx` 无 `StaffView` 引用；③ `tests/staffview.test.ts` 仍全绿；④ 组件本体的 3 个 bug（附点时值 / 上色空操作 / 10Hz 游标）随组件一起消失
- blocked_by：无
- touch：`src/render/StaffView.tsx`、`src/render/staffModel.ts`（新）、`tests/staffview.test.ts`、`tests/staffview_render.test.ts`
- 做法要点：`tests/staffview.test.ts` 已在用 `__test__` 窄导出面 —— 迁移成本低
- 回滚：`git revert <sha>`
- 停止规则：若 `staffview_render.test.ts` 依赖组件而非纯逻辑 → 停，一起挪
- 证据：（完成后填）

### S-test-01 补 7 组测试盲区

- 状态：`todo`
- 验收：① `scoreProfile.ts` 的 8 个导出 + store 的 4 个 setter + 换曲竞态守卫 + App 接线有断言；② `ScreenController` 的 8 个公开 API 有断言；③ `sanitizeScreenColors`/`clampNoteScale`/`clampNoteDim` 有断言（**两个 clamp 先改成 export**）；④ 唤醒接线有断言；⑤ `autoConnect` 有断言；⑥ `wakeLock` 有断言；⑦ `diag_all_downloads` 不再出现在测试统计里
- blocked_by：无
- touch：`tests/`、`src/scoreProfile.ts`、`src/store.ts`、`src/led/screen/screenConfig.ts`、`src/midi/autoConnect.ts`、`src/util/wakeLock.ts`
- 做法要点：`FakeWebSocket` 已在 `tests/led_screen_sleep.test.ts` 里，抽到 `tests/helpers/` 复用；**抢先模式（LeadCursor）的单元测试也归这一片** —— 它是 `S-refactor-leadcursor-01` 的前提
- 回滚：`git revert <sha>`
- 停止规则：若某个待测模块无法在 jsdom 下测（需真机）→ 标 `blocked` 并记进 `ambiguities.md`，不用目测替代
- 证据：（完成后填）

### S-refactor-leadcursor-01 抽 LeadCursor【排最后】

- 状态：`todo`
- 验收：① `src/engine/LeadCursor.ts` 存在，持有 13 个字段 + 16 个方法；② `Player.ts` ≤ 1200 行；③ 抢先模式全部关键行为（组推进 / `leadPress` 匹配 / `freezeTarget` / 倍率上限 / 冻结点精度）有引擎级单测；④ `tests/lead_mode.test.ts` 40 例仍全绿
- blocked_by：`S-test-01`（抢先模式单元测试是前提）
- touch：`src/engine/Player.ts`、`src/engine/LeadCursor.ts`（新）、`tests/`
- 做法要点：**纯搬迁，不改任何外部契约、不改判定口径**；⚠ 风险最大的一项 —— 搬漏字段表现为「抢先模式某个行为不对」，且没有引擎级测试时极难发现，**所以测试必须先补**
- 回滚：`git revert <sha>`
- 停止规则：若搬完后 `tests/lead_mode.test.ts` 有任何一条不过 → **立刻回滚**，不要试图现场修
- 证据：（完成后填）

## 停止修复规则（全计划级）

1. 同一失败连续 2 次修复无效 → 停，回 `analyze` 补证据。
2. 发现需改契约 / key → 停，开 `decision-page`。
3. 测试环境不可用 → 停，标 `blocked`，不用目测替代。
4. 需要超出 touch list 的文件 → 停，改计划并记录原因。
5. **碰到推迟的 5 项（Q2/Q6/Q7/Q8/Q14）→ 停**，确认它确实不在本切片范围内；若发现必须在该切片里改（比如 S-fix-transpose-01 绕不开 `Scoring.ts`），停下开决策页，不要顺手做。

## 里程碑

| 里程碑 | 包含切片 | 达成判据 | 预计 |
|---|---|---|---|
| M1 用户可见的 bug 全修 | S-fix-ignore-01、S-fix-prefs-01、S-fix-transpose-01、S-fix-musicxml-01、S-fix-engine-01、S-fix-robust-01 | 6 片的 AC 全 pass，全量测试绿 | — |
| M2 减负与归档 | S-hygiene-01、S-archive-pi-led-01、S-archive-staffview-01 | 仓库无悬空引用；Pi 上三个灯带服务 disabled；五线谱已归档 | — |
| M3 性能与覆盖 | S-perf-screen-01、S-test-01 | 面板 Python 镜像向量化且 4 个不变性测试绿；7 组盲区有断言 | — |
| M4 重构收尾 | S-refactor-leadcursor-01 | Player ≤1200 行；抢先模式有引擎级单测 | — |

## 修订记录（只追加）

| 时间 | 改了什么 | 原因 |
|---|---|---|
| 2026112700 | 初始版本 —— 12 个切片，顺序按用户 17 问拍板结果 | 决策 `D-2026112700-code-review-triage` |
