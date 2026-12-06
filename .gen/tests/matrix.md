---
id: tests-matrix
kind: state
title: 测试环境矩阵
created: 2026-11-18T01:49:51+08:00
updated: 2026-11-26T04:40:00+08:00
status: generated
---

# 环境矩阵

> 台账里的"环境"列必须能在这里找到对应行。新增环境先登记，再写台账。

| 代号 | OS | 运行时 | 包管理 | 数据库/服务 | 备注 | 上次验证 |
|---|---|---|---|---|---|---|
| win11/node22 | Windows 11 | Node 22（CI 基线）/ 本机 Node 24（v24.14.0） | npm | SQLite（`node:sqlite`） | 开发机 + CI 同平台族 | 2026112604 |
| linux/ci | Ubuntu (GitHub Actions) | Node 22 | npm | SQLite（`node:sqlite`） | CI：`npm ci` → `typecheck` → `build` → `test` | — |
| win11/py314 | Windows 11 | Python 3.14.3 | pip | 树莓派 WS 桥协议层（不接硬件） | `scripts/bt_pi/tests/`（5 文件 / 88 例）—— **CI 不跑**，见 `S-gate-01` | 2026112604 |
| win11/led-pi | Windows 11 | Node 22 | npm | SQLite + 树莓派 WS 桥 | 带硬件：树莓派 + WS2811 灯带 | — |
| win11/led-esp32 | Windows 11 | Node 22 | npm | SQLite + ESP32-S3 BLE | 带硬件：ESP32-S3 + 灯带 | — |

> 说明：测试主体是纯前端逻辑（vitest，jsdom 假环境 + `tests/helpers/` 里的假设备），**不需要硬件**；
> 需要硬件的是灯带端到端验证，走上面后两行。

## 已知环境差异

| 现象 | 只在哪出现 | 结论 | 关联失败 |
|---|---|---|---|
| 路径大小写敏感 | linux | 代码里统一用 `path.join` | — |
| `node:sqlite` 不可用 | Node < 22.5 | 后端必须 Node ≥ 22；CI 固定 22 | — |
| Web MIDI 不可用 | 非 secure context（http:// 且非 localhost） | 局域网访问必须 HTTPS | — |
| `node:sqlite` 打印 ExperimentalWarning | 全部 | 正常现象，功能不受影响 | — |
| 工具链自测 CRLF 分叉 | Windows（`core.autocrlf=true` 且仓库无 `.gitattributes`） | `gen.mjs test` 的 E35 用例必挂；同一条正则在 Linux CI（LF）通过 → 「本地红、CI 绿」 | `F-2026112604-gen-test-crlf` |
| `node:sqlite` 在 Node 22 与 24 上的差异 | 本机 24 vs CI 22 | 目前未观察到行为差异；**但矩阵没有机制保证两者一致** | — |

## 不可用环境（记录阻塞）

| 环境 | 缺什么 | 影响哪些验收 | 补齐条件 |
|---|---|---|---|
| macos | 无开发机 | 跨平台一致性未验证 | 有 macOS 机器后补一条 |
