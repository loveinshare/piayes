---
id: F-2026112604-gen-test-exit-code
kind: failure
title: 工具链自测没跑起来时命令却报成功 —— 退出码把 spawn 失败当成通过
created: 2026-11-26T04:36:00+08:00
updated: 2026-11-26T04:36:00+08:00
status: open
severity: medium
feature: gen-toolchain
links: [S-code-review-01]
author: agent
---

# F-2026112604-gen-test-exit-code · 自测没跑起来，命令却报成功

## 1. 现象

`node .gen/scripts/gen.mjs test` 在**子进程根本没起来**的情况下仍然返回退出码 **0**（= "通过"）。

这不是本次观察到的失败，而是同一条命令上的**潜在缺陷**：当前之所以能看到红灯，是因为子进程**确实起来了**并跑了 56 个用例（55 过 1 挂）。只要子进程起不来（例如路径不对、进程被信号杀死），这条命令会**假绿**。

## 2. 复现

```bash
# 直接验证 exit code 语义（不改仓库文件）
node -e "const {spawnSync}=require('child_process'); \
  const r=spawnSync(process.execPath,['--test','C:\\no\\such\\path.mjs'],{stdio:'inherit'}); \
  console.log('status =',r.status,'| signal =',r.signal,'| error =',r.error&&r.error.code)"
```

- 频率：`1/1`（语义缺陷，必然成立）
- 环境：`win11/node22`（见 `tests/matrix.md`）
- 前置数据：无

## 3. 期望 vs 实际

| 输入 | 期望 | 实际 |
|---|---|---|
| 子进程正常跑完且全过 | exit 0 | exit 0 ✅ |
| 子进程被信号杀死 | exit ≠ 0 | **exit 0** ❌ |
| spawn 本身失败（ENOENT 等） | exit ≠ 0（按文件头约定应为 `3=环境错误`） | **exit 0** ❌ |

## 4. 影响面

- 影响谁：任何依赖 `gen.mjs test` 当闸门的地方 —— 包括**准备接进 CI 的那条 workflow**（`.gen/templates/ci/gen-lint.yml:24` 的 `run: node .gen/scripts/gen.mjs test`）。GitHub Actions 会把假绿判成 green。
- 严重度理由：不产生错误数据，但**闸门可以在它根本没执行的情况下显示通过** —— 这类假绿比红灯更危险，因为人会开始信任它。
- 是否已有 workaround：有 —— CI 里改成检查输出里有没有 `fail 1` 之类的文本；但那只是绕开症状。

## 5. 根因

> 一句话：因为用了 `r.status || 0`，而 `status` 在子进程被信号杀死或 spawn 失败时是 `null`，`null || 0` 求值为 `0`。

`.gen/scripts/gen.mjs:1833-1838`：

```js
case 'test': {
  const r = spawnSync(process.execPath, ['--test', path.join(HERE, 'gen.test.mjs')], { stdio: 'inherit' });
  code = r.status || 0;          // ← status 为 null 时（信号杀死 / spawn 失败）→ 0
  break;
}
```

`gen.mjs` 文件头自己声明了退出码语义：`0=通过 / 1=有错误 / 2=用法错误 / 3=环境错误` —— **`3=环境错误` 这一档目前没有任何地方用得上**，正好对应本条。

| # | 假设 | 验证方式 | 结果 |
|---|---|---|---|
| H1 | `spawnSync` 在 spawn 失败时 `status` 为 `null` | 实测打印 `status / signal / error` | **成立**（`status = null \| signal = null \| error = ENOENT`） |
| H2 | `null \|\| 0` 求值为 0 | Node 语义 | **成立** |
| H3 | 子进程被信号杀死时同样为 `null` | `spawnSync` 文档 + 同理 | **成立** |
| H4 | 是 `gen.test.mjs` 的问题 | 该文件本身跑起来是正常的（55/56 过） | 排除 —— 问题在**外层退出码处理** |

**定位过程**：读 `gen.mjs` 的 `case 'test'` → 发现 `|| 0` → 用 `node -e` 实测 `spawnSync` 的返回结构确认 `status === null`。

## 6. 修复与回归

- 修复提交：（待 —— 属 `S-gate-01` 切片，**尚未实施**）
- 改动文件：（待）`.gen/scripts/gen.mjs`（`code = r.status ?? (r.error ? 3 : 1)`，并在 `r.error` 时把错误打到 stderr）
- 回归测试：暂无现成用例；建议加一条「spawn 失败时退出码 ≠ 0」的自测
- 是否触碰 key：否
- **注意**：本条与 `F-2026112604-gen-test-crlf` 是**两个独立缺陷**，修一条不影响另一条，两条都要修。

## 7. 证据

- 原始日志：本地 `node -e` 实测输出（未入库）
- 关键输出：

```
ENOENT case: status = null | signal = null | error = ENOENT
gen.mjs logic -> code = r.status || 0 = 0
```

- 相关失败档案：`F-2026112604-gen-test-crlf`（同一命令上的第一个缺陷）
- 相关切片：`S-gate-01`

## 复跑记录（flaky 必填，≥3 次）

不适用 —— 非 flaky，语义缺陷必然成立。
