---
id: state-project-snapshot
kind: state
title: 项目快照
created: 2026-11-18T01:49:51+08:00
updated: 2026-11-18T02:10:00+08:00
status: generated
---

# 项目快照

> 只写**事实**，不写计划与设想。事实变了就更新本页（就地改），历史变化交给 `progress.md`。

## 一句话

浏览器里的钢琴跟弹练习工具：乐谱下落渲染 + 实时判定 + LED 灯带指引。

## 技术栈（从锁文件读，不猜）

| 层 | 选择 | 版本 | 依据 |
|---|---|---|---|
| 语言/运行时 | TypeScript（前端）+ JavaScript ESM（后端/脚本） | TS 5.6 / Node ≥22（CI 用 22） | `package.json`、`tsconfig.json`、`.github/workflows/ci.yml` |
| 框架 | React + Vite | React 18.3 / Vite 5.4 | `package.json` |
| 状态管理 | Zustand（只放 UI 状态；引擎状态留在 Player 类字段） | 5.0 | `package.json`、`src/store.ts` |
| 音频 / 乐谱 | Tone.js、MIDI 解析 `@tonejs/midi`、五线谱 VexFlow | 15.1 / 2.0 / 5.0 | `package.json` |
| 数据库 | SQLite（Node 22 内置 `node:sqlite`，零外部依赖） | 随 Node | `scripts/server/db.mjs` |
| 构建/包管理 | Vite + `tsc -b` / npm | — | `package-lock.json` |
| 部署形态 | 静态 `dist/` + Node 伺服（同进程提供 `/api` 与 WSS 反代）；公网为 ECS nginx → frps → frpc | — | `scripts/serve-dist.mjs` |
| 硬件侧 | ESP32-S3（BLE，PlatformIO）/ 树莓派（WebSocket + Python daemon） | — | `firmware/esp32s3/`、`scripts/bt_pi/` |

## 命令（实际验证过的才写"已验证"）

| 用途 | 命令 | 状态 |
|---|---|---|
| 安装 | `npm ci` | 已验证（CI 在跑） |
| 运行（前后端） | `npm run dev:all`（前端 5173 + API 8131） | 已验证 |
| 运行（仅前端） | `npm run dev` | 已验证 |
| 生产伺服 | `npm run serve` | 已验证 |
| 测试 | `npm test`（vitest，73 个测试文件） | 已验证 |
| 静态检查 | `npm run typecheck`（`tsc -b --force`） | 已验证 |
| 构建 | `npm run build`（先 `tsc -b` 再 `vite build`） | 已验证 |

## 目录地图（≤15 条，只列"改了会影响别人"的）

| 路径 | 职责 | 备注 |
|---|---|---|
| `src/engine/` | 播放引擎：歌曲时钟、lookahead 排程、判定、计分、伴奏 | 判定口径唯一真源在 `Scoring.ts` |
| `src/parser/` | MIDI / MusicXML 解析、左右手推断 | 手别推断是启发式，改动影响判读 |
| `src/input/` | 键盘与 MIDI 输入总线 | 输入事件时间戳是判定精度前提 |
| `src/render/` | 下落音条、五线谱、音符时值 | 与灯带共享 `NOTE_BAR_LIFETIME_S` |
| `src/led/` | 灯带与点阵屏：控制器、跟随器、扫描游标、配色、传输 | 前端只发一套裸 op；ESP32 固件内部补 `led.` 前缀，见 `.claude/skills/led-strip/protocol/` |
| `src/ui/` | React 界面组件 | 纯展示，不含引擎状态 |
| `src/store.ts` | Zustand 全局 UI 状态 | 60fps 状态不进 store |
| `scripts/server/` | HTTP API、账号认证、SQLite 数据层 | 同一进程还兼静态站点与 WSS 反代 |
| `scripts/bt_pi/` | 树莓派侧：WS 桥、BLE daemon、标定与诊断脚本 | Python |
| `firmware/esp32s3/` | ESP32 固件：BLE/WiFi 链路、WS2811 点灯 | C++ / PlatformIO |
| `tests/` | vitest 用例 + `node:test` 服务端用例 + 假设备 | 假 ESP32 在 `tests/helpers/` |
| `docs/` | 需求、审计、走查、硬件 playbook | 历史规格，非真源 |
| `.claude/skills/led-strip/` | 灯带硬件的项目内操作规程 | 五个子技能 |

## 外部依赖

| 服务/API | 用途 | 凭证变量名（只写名字） | 不可用时的降级 |
|---|---|---|---|
| 无第三方云服务 | — | — | — |
| 本机 SQLite 文件 | 用户 / 会话 / 私有谱子 / 配置 | `DATA_DIR` | 后端不可用则账号与私有谱子功能全挂，前端其余功能照常 |
| 局域网 LED 设备 | 灯带与点阵屏指引 | `LED_WS_TARGET_PI` / `LED_WS_TARGET_ESP32` | 灯带断开 → 前端静默降级为纯视觉练习 |
| `node:sqlite` | 后端数据层 | — | Node < 22.5 无此模块 → 后端起不来 |

## 环境矩阵

见 `tests/matrix.md`。

## 已知边界

- 不做云端同步 / 协作谱库：私有谱子只存本机服务端目录 + SQLite 元数据。
- 不做电钢 MIDI 输出到外部设备：MIDI 输入只用于判定，输出仅用于播放。
- LED 功能必须有自备硬件（ESP32-S3 或树莓派 + WS2811 灯带），无硬件时软件仍完整可用。
- Web MIDI 输入只在 secure context（HTTPS 或 localhost）可用 —— 这是浏览器的限制，不是缺陷。
- 左手/右手自动推断是启发式（单 track 靠声部聚类），复杂谱子会误判；用户可在界面手动切换。
