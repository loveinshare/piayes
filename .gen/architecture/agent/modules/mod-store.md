---
id: mod-store
kind: arch
title: 状态与共享类型
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["src/store.ts", "src/types.ts", "src/hand.ts", "src/library.ts", "src/share.ts", "src/auth.ts"]
depends_on: []
depended_by: ["mod-ui", "mod-engine", "mod-led"]
key_refs: []
---

# 状态与共享类型

## 职责

- 定义跨层共享的领域类型（`Song`、`SongNote`、`Hand`、配置项）。
- 持有全局 UI 状态（Zustand）与账号相关状态。

## 不负责

- 不持有引擎内部的高频状态（playingNotes / hitNotes / lateNotes 在 Player 类字段）。
- 不做业务判定。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 全局 UI 状态 | Zustand store | 各处 dispatch | 组件订阅 | — |
| 领域类型 | TS 接口 | — | `Song` / `SongNote` / `Bpm` / `SongMeasure` | — |
| 谱库元数据 | 模块 | 后端返回 | 列表项 | 后端不通 → 空列表 |
| 账号登录态 | 模块 | `/api/auth/*` | 用户 + 会话 cookie | 后端不通 → 登录失败并提示 |
| 分享 | 模块 | 分享 payload | 短码 / 链接 | — |

## 内部结构

| 文件 | 职责 |
|---|---|
| `src/types.ts` | 跨层共享类型 + `NOTE_BAR_LIFETIME_S` 等共享常量 |
| `src/store.ts` | Zustand store（UI 状态、灯带配置、谱库、账号） |
| `src/hand.ts` | 手别解析与切换（`noteHand` / `resolveHand`） |
| `src/library.ts` | 谱库加载、上传、删除 |
| `src/share.ts` | 谱子分享 |
| `src/auth.ts` | 前端账号与会话 |

## 数据与状态

- 持久化：localStorage（前端配置）+ 账号 `prefs`（跨设备同步副本）。
- 生命周期：整个页面生命周期。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| 后端不可用 | `/api` 404 | 账号与私有谱子不可用 | 弹奏功能不受影响，界面提示 |
| localStorage 被清 | 配置回默认 | — | 登录后从账号副本恢复 |

## 不变量

- 引擎高频状态不进 store（避免 60fps setState 触发整树重渲染）。

## 已知限制

- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
