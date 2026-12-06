---
id: plan-2026112002-lead-mode-acceleration
kind: plan
title: 切片计划 · lead-mode-acceleration
created: 2026-11-20T02:18:33+08:00
updated: 2026-11-20T02:30:00+08:00
status: done
feature: lead-mode-acceleration
links: [F-lead-mode-acceleration]
author: agent
---

# 切片计划 · lead-mode-acceleration

## 目标（可验收）

抢先模式 (双手) 下, 玩家抢拍时播放头加速追他 (上限 2×, 平滑), 跟得上时倍率回到 1×; 电脑 UI 与 LED 面板同时变快。

## 非目标（明确不做）

- 不做「落后就放慢」 (老实现下限 0.5×; 本次下限 1× —— 用户要「跟得上就回原速」)。
- 不改渲染层 (`src/render/**` 与 `src/led/screen/**`) 一行 —— 两端共用同一个歌曲时间, 倍率一改自动跟着变。
- 不改 `SongClock` 的 rate 夹取范围 [0.25, 4] 与 speed 的关系。
- 不做 UI 开关 —— 倍率是抢先模式的内在行为, 不暴露给用户。
- 单手模式不加倍率。

## 依赖图

```
S-lead-mode-acceleration-01 (实现 + 测试 + 文档 + 验证)
   └── blocked_by: D-2026112002-lead-mode-accel (已 resolved)
```

## 切片

### S-lead-mode-acceleration-01 抢先倍率恢复

- 状态：`done`（2026-11-20；AC-7 硬件人工验仍为 `unknown`，等用户确认）
- 验收：AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-8（AC-7 硬件人工验, 标 `unknown`）
- blocked_by：无（`D-2026112002-lead-mode-accel` 已 resolved）
- touch：`src/engine/Player.ts`, `tests/lead_mode.test.ts`, `docs/spec-2026-10-20-code-audit.md`, `.gen/**`（过程文件）
- 做法要点：
  1. `Player.ts` 加倍率常量与状态；`stepLoop` 里把写死的 `clock.setRate(1)` 换成「双手抢先 → 指数平滑拉向目标倍率；否则 → 1×」。
  2. 在 `syncLead()` 的「整组弹全」分支挂一次加速结算（**不是**每次按键），算「超前量」与「相对播放头的玩家速度」。
  3. 两只手各维护一个目标倍率, 总体取 max；`resetLeadState()` 把倍率与锚点清回 1×。
  4. 测试重写「倍率恒为 1」那条 + 新增 5 条；文档 §R23 改成新结论。
- 回滚：`git revert <sha>`（改动只在 Player.ts + 一个测试文件 + 一段文档, 无数据迁移）
- 停止规则：若倍率出现振荡（单测里倍率在两个值之间反复）或回不到 1×, 停止并回 `analyze` 补证据；若发现需要改 `SongClock` 的契约, 停止并开新决策。
- 证据：`npx vitest run` → 73 文件 / 786 用例全绿；`npx tsc --noEmit` EXIT=0；`node .gen/scripts/gen.mjs lint` → 全部通过（无 error 无 warning）；`tests/lead_mode.test.ts` 40 例（含新增 describe 4b 七例）；台账行 `2026112002`；提交 sha —— **未提交**（用户未要求提交/推送）

## 停止修复规则（全计划级别）

1. 同一失败连续 2 次修复无效 → 停，回 `analyze` 补证据。
2. 发现需改契约 / key → 停，开 `decision-page`。
3. 测试环境不可用 → 停，标 `blocked`，不用目测替代。
4. 需要超出 touch list 的文件 → 停，改计划并记录原因。

## 里程碑

| 里程碑 | 包含切片 | 达成判据 | 预计 |
|---|---|---|---|
| M1 可用 | S-…-01 | 单测全绿 + tsc 干净 + lint 无 error; 硬件观感待用户确认 (AC-7) | — |

## 修订记录（只追加）

| 时间 | 改了什么 | 原因 |
|---|---|---|
| 2026112002 | 初始版本 | — |
| 2026112002 | 切片收束：状态 `doing` → `done`，补证据 | 实现 + 测试 + 文档 + 验证全做完；AC-7 硬件观感仍 `unknown` |
