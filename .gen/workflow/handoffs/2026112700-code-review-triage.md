---
id: handoff-2026112700-code-review-triage
kind: handoff
title: 交接 · 12 个切片的实施顺序已定，从 S-fix-ignore-01 开始
created: 2026-11-27T00:54:00+08:00
updated: 2026-11-27T00:58:00+08:00
status: final
feature: code-review
links: [S-fix-ignore-01, D-2026112700-code-review-triage]
author: agent
---

# 交接 2026112700

## 1. 我们在哪

- 阶段：code-review-01 已收束 → 进入 **fix-ignore-01 / 落地评审结论（12 个切片）**
- 上一个收束：`S-code-review-01`（评审 + 复核 + 拍板）
- 已完成（本次会话）：
  - 合并 `backup/main` 的 5 个提交 → `92d5126`（用户改了 LED 归档 + 「忽略」功能）
  - 四个 agent 并行**复核**评审结论 → 12 条作废 / 62 条存活 / 新挖出 6 条
  - 17 个问题**逐个**问用户 → 决策 `D-2026112700-code-review-triage`（`resolved`）
  - 写出 12 个切片的计划 `workflow/plans/2026112700-code-review-triage.md`
- 当前 diff 状态：`干净`（本次只动 `.gen/` 下的过程文件；合并进来的用户代码已提交在 `92d5126`）

## 2. 为什么在这里

评审只出**方向**不定**顺序**，而 82 条里有 10 条公网可利用的安全洞、18 条用户可见正确性问题、15 条性能 —— 不排优先级的话，下一步就会是「挑个看着顺眼的改」，安全洞继续开着、而「忽略」功能刚写完的两个 bug 继续烂着。

用户也明确要求「优化和要我决策的做成问题**一个一个**问我」→ 所以先逐个拍板，再动手。

## 3. 下一步（只写一个）

**做 `S-fix-ignore-01`** —— 修「忽略」功能的两个 bug：

- Bug 1：`PlayAlong.setIgnored`（`src/engine/PlayAlong.ts:194-208`）只重建 `ignored`/`ignoredByMidi`/`optional`，**从不碰 `required`**；能摘掉 required 的 `releaseNote`（`:364-368`）全项目零调用（死代码）。→ wait 模式下播放头已冻在音 N，用户右键标忽略 → **忽略无效（仍冻着）**，且弹它时 `userPress` 先查 required → 判 `late` → `Player.markHit` → **照常加 hits/perfect/连击**，直接违反 `PlayAlong.ts:23-32` 写下的「弹对了也不进成绩」。
- Bug 2：`userPress` 的顺序是 required → `optionalMatch` → `ignoredPressMatch`（`:226-238`）→ recent。`ignoredPressMatch` 窗口 `[t-win, t+dur+win]`，按下的键只要与忽略音**同音高**且落在窗口内 → 返回 `'ignored-hit'` 且**不写 `recent`** → 同音高的正常音还没到点时这次提前按被吞掉 → 可能被判漏弹。

改法：`setIgnored` 要把已在 `required` 里的音摘掉（复用 `releaseNote`）；`userPress` 里把 `ignoredPressMatch` 排到 `recent` 之后。

验证：`npx vitest run tests/ignore_notes.test.ts tests/lead_mode.test.ts` 全绿 + `npx tsc --noEmit` EXIT=0 + `node .gen/scripts/gen.mjs lint` 通过。

之后可能是：按计划顺序往下走（见 `current-phase.md` 的 12 个切片列表）。

## 4. 未关闭决策（阻塞实现）

| decision_id | 未关闭项 | 卡点 | 页面 |
|---|---|---|---|
| 无 | — | — | — |

> 看板两条决策都 `resolved`：`D-2026112002-lead-mode-accel`、`D-2026112700-code-review-triage`。
> `node .gen/scripts/gen.mjs status` → 闸门通过，exit 0。

## 5. 需要重新确认的假设

| 假设 | 如果错了会怎样 | 怎么快速验证 |
|---|---|---|
| 用户 2026-11-27 的 17 个批复仍然有效 | 按错顺序做，返工 | 用户下一句提到「顺序不对」就停 |
| 推迟的 5 项真的可以放着 | 安全洞继续开着（尤其 `ensureAdminUser` fail-open 提权） | 已登记 `ambiguities.md` A-002~A-007，含解锁条件与约束 |
| 树莓派可达（`S-archive-pi-led-01` 要 `systemctl disable --now`） | 停用做不了 | 先 `ssh` 探一下；不可达就把该片标 `blocked` |
| `ScreenRenderer` 的帧缓冲乒乓（`S-perf-screen-01`）改完画面不冻结 | 画面直接黑屏 | 现有 4 个不变性测试 + 面板实机复测 |
| 111 生产仍停在旧构建 | 评审结论对不上生产，用户看到的界面与本地不同 | 查 111 的 `dist/assets/index-*.js` |

## 6. 一致性检查结果

| 检查项 | 结果 | 证据 |
|---|---|---|
| 合并后测试仍绿 | ok | `npx vitest run` 58 文件 / 642 用例全绿；`npx tsc --noEmit` EXIT=0 |
| 合并冲突已解决 | ok | 4 个冲突全取上游（`git status` 干净），依据见 `progress.md` 的 2026112700 行 |
| 评审结论已按新代码复核 | ok | 4 个 agent 复核报告；12 条作废 / 62 条存活 / 新挖 6 条 |
| 决策已落盘 | ok | `decisions/D-2026112700-code-review-triage/`（thread 17 轮 + response-r1 + page 存档页）；`decisions/INDEX.md` 已更新 |
| 推迟项已登记 | ok | `workflow/state/ambiguities.md` A-001 ~ A-007，含解锁条件与「不得顺手改掉」的约束 |
| 闸门 | ok | `gen.mjs status` exit 0；`gen.mjs lint` ✔ 全部通过 |
| `firmware/` 未 gitignore | **drift** | 975 个 PlatformIO vendor 文件，untracked 且没被忽略 → `git add -A` 会入库。已排进 `S-hygiene-01` |
| 归档物 18 处悬空 import | **drift** | vitest include 只认 `tests/**`、tsconfig include 只有 `["src","tests"]` → `archive/` 既不跑也不 typecheck，坏到什么程度都无声。已排进 `S-hygiene-01` + `S-test-01` |

## 7. 上次活动

- 时间：2026-11-27T00:00 ~ 00:58
- 工具/会话：DSH（本次会话连续）
- 中断原因：**正常收尾** —— 12 个切片的顺序与范围已定，尚未开始实施

## 8. 下一次会话要做的

1. 读 `workflow/state/current-phase.md` → 下一步 = `S-fix-ignore-01`
2. 读 `workflow/plans/2026112700-code-review-triage.md` 的「切片」节 → 那个切片有 touch list、验收、回滚、停止规则
3. `implement` 前确认闸门通过（`gen.mjs status`）—— 现在通过
4. **碰到推迟的 5 项要停下开决策页**（计划里的停止规则第 5 条）
