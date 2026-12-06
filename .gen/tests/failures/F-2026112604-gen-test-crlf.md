---
id: F-2026112604-gen-test-crlf
kind: failure
title: 工具链自测在 Windows 上必挂 —— E35 用例的表格正则写死了 LF
created: 2026-11-26T04:35:00+08:00
updated: 2026-11-26T04:35:00+08:00
status: open
severity: medium
feature: gen-toolchain
links: [S-code-review-01]
author: agent
---

# F-2026112604-gen-test-crlf · 工具链自测在 Windows 上必挂

## 1. 现象

`node .gen/scripts/gen.mjs test` 退出码 1，唯一失败用例是 `E35 INDEX 里有、磁盘上没有`：

```
ℹ suites 14
ℹ pass 55
ℹ fail 1
✖ failing tests:
test at .gen\scripts\gen.test.mjs:264:3
✖ E35 INDEX 里有、磁盘上没有 (126.0712ms)
  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:
    assert.ok(codesOf(root).includes('E35'))
      at TestContext.<anonymous> (file:///D:/code/piano-follow/.gen/scripts/gen.test.mjs:269:14)
```

## 2. 复现

```bash
node .gen/scripts/gen.mjs test
```

- 频率：`1/1`（每次必挂）
- 环境：`win11/node22`（本机 Node v24.14.0；见 `tests/matrix.md`）
- 前置数据：无 —— 用 `.gen/templates/` 在临时目录里现搭的项目
- 前置条件（本机）：`git config core.autocrlf` = `true`，且仓库**没有** `.gitattributes`

## 3. 期望 vs 实际

| 输入 | 期望 | 实际 |
|---|---|---|
| 模板 `.gen/templates/decision/INDEX.md`（LF） | 幽灵行插进去 → lint 报 E35 → 断言通过 | ✅ 通过 |
| 模板 `.gen/templates/decision/INDEX.md`（CRLF，本机实际） | 同上 | ❌ 正则匹配不上 → 幽灵行没插进去 → lint 不报 E35 → 断言失败 |

实测本机模板的行尾分布：**CRLF 31 行 / 裸 LF 0 行**。

## 4. 影响面

- 影响谁：Windows 上的开发者（CI 是 Linux，不受影响）。
- 严重度理由：**不产生错误数据，但唯一的自测闸门在 Windows 上长期是红的**，且没人知道 —— `node .gen/scripts/gen.mjs test` **根本没有接进 CI**（`.github/workflows/` 下只有 `ci.yml`，只跑 `npm ci → typecheck → build → test`）。所以这是一条「本地红、CI 绿」的隐性平台分叉：改 `gen.mjs` 的 lint 规则时，Windows 上跑不出真实反馈。
- 是否已有 workaround：有 —— 把仓库加上 `.gitattributes`（`*.md text eol=lf`）即可让 Windows 也用 LF；但那只是绕开症状，正则本身仍写死了 `\n`。

## 5. 根因

> 一句话：因为模板文件在 Windows 上被 `core.autocrlf` 转成 CRLF，而 `.gen/scripts/gen.test.mjs:268` 的表格正则用 `\n` 锚定，导致「插入幽灵行」这步静默不生效。

失败的正则在 `gen.test.mjs:268`：

```js
s.replace(/(\| decision_id \|.*\n\|[-|]+\|\n)/, `$1| D-2026111503-ghost | open | 1 | ... |\n`)
```

- `\| decision_id \|.*\n` —— `.` 不匹配 `\n` 但**匹配 `\r`**，所以表头行的 `\r` 被 `.*` 吃掉，这一段能过；
- `\|[-|]+\|` —— 匹配分隔行 `|---|---|...|`，`[-|]` 匹配不到 `\r`；
- 末尾的 `\|\n` —— 分隔行末尾是 `|\r\n`，`\|` 之后需要紧跟 `\n`，实际隔着一个 `\r` → **整个正则不匹配** → `replace` 原样返回 → 幽灵行没插进去 → `codesOf(root)` 不含 `E35` → 断言失败。

| # | 假设 | 验证方式 | 结果 |
|---|---|---|---|
| H1 | 模板文件是 CRLF | 数模板的 `\r\n` 与裸 `\n` | **成立**（31 / 0） |
| H2 | 正则写死 `\n` 锚点 | 读 `gen.test.mjs:268` | **成立** |
| H3 | 把正则换成 `\r?\n` 就能过 | CRLF 文件上跑 CRLF 感知正则 | **成立**（`regex matched = true`） |
| H4 | 是 lint 逻辑本身错了 | lint 在 CRLF 目录上跑一次 | 排除 —— lint 正常，是**测试**没把数据送进去 |
| H5 | Node 版本差异 | 同一条正则在 LF 上跑 | 排除 —— LF 环境下同一份代码通过 |

**定位过程**：从 `gen.mjs test` 的失败用例名反推用例 → 读 `gen.test.mjs:264-271` → 读模板行尾 → 数 `\r\n` → 手工比对正则行为。**没有改动任何业务代码**。

## 6. 修复与回归

- 修复提交：（待 —— 属 `S-gate-01` 切片，**尚未实施**）
- 改动文件：（待）`.gen/scripts/gen.test.mjs`（正则改 `\r?\n`）+ `.gitattributes`（新增，钉死行尾）+ `.github/workflows/gen-lint.yml`（新增，装上现成模板）
- 回归测试：`.gen/scripts/gen.test.mjs::E35 INDEX 里有、磁盘上没有`
- 是否触碰 key：否
- **注意顺序**：必须先修本条（或先加 `.gitattributes`），才能把 `gen.mjs test` 接进 CI —— 否则 CI 立刻红。

## 7. 证据

- 原始日志：本地 `node .gen/scripts/gen.mjs test` 输出（未入库；`.gen/tests/runs/` 默认 gitignore）
- 关键输出：

```
ℹ suites 14
ℹ pass 55
ℹ fail 1
✖ E35 INDEX 里有、磁盘上没有
  assert.ok(codesOf(root).includes('E35'))
    at .gen/scripts/gen.test.mjs:269:14
```

```
git config --get core.autocrlf   -> true
Test-Path .gitattributes          -> NOT PRESENT
template INDEX.md -> CRLF lines: 31 ; bare LF lines: 0
```

- 相关失败档案：`F-2026112604-gen-test-exit-code`（同一命令上的第二个独立缺陷）
- 相关切片：`S-gate-01`

## 复跑记录（flaky 必填，≥3 次）

不适用 —— 非 flaky，每次必挂（确定性失败）。
