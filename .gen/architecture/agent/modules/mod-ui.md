---
id: mod-ui
kind: arch
title: 界面层
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["src/ui/**", "src/App.tsx"]
depends_on: ["mod-store", "mod-engine", "mod-led"]
depended_by: []
key_refs: []
---

# 界面层

## 职责

- 呈现乐谱、判定结果、统计、灯带设置、账号与乐库。
- 收集用户操作（选曲、变速、调容差、切手、开关灯带、登录上传）。

## 不负责

- 不含判定逻辑、不含音频排程、不直接发设备命令。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 主界面 | React 组件 | store 状态 | 页面 | — |
| 设置抽屉 | 组件 | 配置项 | store 更新 | — |
| 统计弹窗 | 组件 | 分数快照 | 成绩展示 | — |
| 谱面编辑器 | 组件 | 曲谱 | 导出 .mid / .musicxml / .mxl | 导出失败 → 提示 |

## 内部结构

| 文件 | 职责 |
|---|---|
| `src/App.tsx` | 应用根：装配引擎、输入、灯带、渲染与路由式布局 |
| `src/ui/controls.tsx` / `icons.tsx` | 通用控件与图标 |
| `src/ui/Library.tsx` / `FilePicker.tsx` | 谱库与文件选择 |
| `src/ui/StatsPopup.tsx` / `StatusBar.tsx` | 成绩与状态条 |
| `src/ui/LedDock.tsx` / `LedScreenDock.tsx` / `LedSettings.tsx` | 灯带与点阵屏设置 |
| `src/ui/AuthModal.tsx` / `Favourites.tsx` | 账号与收藏 |
| `src/ui/ScoreEditor.tsx` / `NoteInspector.tsx` | 谱面编辑 |

## 数据与状态

- 持久化：无（经 `mod-store` 落到 localStorage / 账号）。
- 生命周期：随页面。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| 组件重渲染过密 | 掉帧 | 视觉卡顿 | 高频状态不进 store |
| 灯带后端不可用 | 设置项无响应 | — | 提示并保持纯视觉模式 |

## 不变量

- 界面层不直接改引擎内部状态。

## 已知限制

- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
