---
id: tests-ledger
kind: ledger
title: 测试总账 2026-11
created: 2026-11-18T01:49:51+08:00
updated: 2026-11-26T04:45:00+08:00
status: generated
---

# 测试总账 · 2026-11

> append-only。每次执行测试追加一行。月末分卷到 `history/LEDGER-202611.md`。
> 列不可增减；字段缺失写 `—`。

| 时间 | 切片/阶段 | 触发原因 | 范围（命令） | 结果 | 失败数 | 失败链接 | 环境 | 对应决策/修订 |
|---|---|---|---|---|---|---|---|---|
| 2026111801 | S-bootstrap-01 | 回归 | `npm test`（vitest，73 文件 / 759 用例） | pass | 0 | — | win11/node22 | — |
| 2026111901 | S-bootstrap-01 | 回归 | `npm test`（vitest，73 文件 / 780 用例） | pass | 0 | — | win11/node22 | — |
| 2026112002 | S-lead-mode-acceleration-01 | 实现后自检 | `npm test`（vitest，73 文件 / 786 用例）+ `npx tsc --noEmit` + `node .gen/scripts/gen.mjs lint` | pass | 0 | — | win11/node22 | D-2026112002-lead-mode-accel |
| 2026112604 | S-code-review-01 | 回归 | `npx vitest run`（vitest，76 文件 / 812 用例，21.83s） | pass | 0 | — | win11/node22 | — |
| 2026112604 | S-code-review-01 | 回归 | `npx vitest run --exclude "**/tests/repro_chopin.test.ts"`（CI 真实覆盖面，75 文件 / 807 用例） | pass | 0 | — | win11/node22 | — |
| 2026112604 | S-code-review-01 | 回归 | `npx tsc --noEmit` + `npm run typecheck` + `node .gen/scripts/gen.mjs lint` | pass | 0 | — | win11/node22 | — |
| 2026112604 | S-code-review-01 | 回归 | `python -m unittest discover -s scripts/bt_pi/tests`（5 文件 / 88 用例） | pass | 0 | — | win11/py314 | — |
| 2026112604 | S-code-review-01 | 回归 | `node .gen/scripts/gen.mjs test`（工具链自测，suites 14 / pass 55 / fail 1） | fail | 1 | F-2026112604-gen-test-crlf, F-2026112604-gen-test-exit-code | win11/node22 | — |
| 202611280412 | S-fix-led-latency-01 | 回归 | `npx vitest run`（vitest，61 文件 / 665 用例）+ `npx tsc --noEmit` + `node .gen/scripts/gen.mjs lint` | pass | 0 | — | win11/node22 | D-2026112700-code-review-triage |
| 202611270844 | S-fix-ignore-01 | 实现后自检 | `npx vitest run`（vitest，58 文件 / 646 用例）+ `npx tsc --noEmit` + `node .gen/scripts/gen.mjs lint` | pass | 0 | — | win11/node22 | D-2026112700-code-review-triage |

> **漏记说明**（2026-11-26 补）：2026112400~2026112508 之间还有 **13 次**全量测试运行没有登记进本表 —— 它们的记录只散在 `workflow/state/progress.md` 里（"改了什么"），而本表记的是"跑了什么、结果如何"。按 R3，**不得凭转述补 `pass`**（没有亲自跑过 = 没有证据），故本次**只补录本次会话亲自跑过、有真实输出的 5 行**；那 13 次需在 `S-test-01` 切片里重跑后再补，或由人确认后按 `progress.md` 转述补录并在「对应决策/修订」列注明依据。

> 本表初始为空（表头下不放假数据）。**每次执行测试追加一行**，时间列必须是 `2026111801` 形式，否则不会被统计成一次执行。
> 示例（**不是数据**，仅供格式参考；放在代码块里以免被统计工具误读）：

```text
| 2026111503 | S-auth-03 | 实现后自检 | `npm test -- tests/led.follower.test.ts` | fail | 2 | F-2026111503-login-500, F-2026111503-token-exp | win11/node22 | D-2026111502 |
```

## 结果取值

`pass` / `fail` / `flaky` / `skipped` / `blocked`（仅此五种）

## 触发原因取值

`实现后自检` / `回归` / `发版前` / `用户报告` / `CI` / `排查 flaky` / `性能`

## 分卷记录

| 月份 | 归档文件 | 行数 | fail 数 | 分卷时间 |
|---|---|---|---|---|
| — | — | — | — | — |
