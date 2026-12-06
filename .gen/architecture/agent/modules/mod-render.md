---
id: mod-render
kind: arch
title: 渲染层
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["src/render/**"]
depends_on: ["mod-engine", "mod-parser"]
depended_by: ["mod-ui"]
key_refs: ["K-note-bar-lifetime"]
---

# 渲染层

## 职责

- 渲染从屏幕上方下落的音条、钢琴键位高亮与五线谱。
- 依据 song 域时间决定每个音条的当前位置与生死。

## 不负责

- 不发声、不判定、不控制灯带。
- 不自己决定音条"活多久" —— 用 `types.ts` 的共享常量。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 下落音条 | React 组件 | 当前 song 时间 + 音符 | 屏幕元素 | — |
| 五线谱 | React 组件 | 曲谱 + 速度表 | VexFlow 渲染 | — |
| 键位标号 | 函数 | 音高 + 标号模式 | 标号文本 | — |

## 内部结构

| 文件 | 职责 |
|---|---|
| `src/render/FallingNotes.tsx` | 下落音条（与灯带共享"音条寿命"语义） |
| `src/render/StaffView.tsx` | 五线谱渲染 |
| `src/render/keyLabels.ts` | 虚拟键盘音名标号（C / 全八度 / 不标） |
| `src/render/timeSource.ts` | 取当前时间（供渲染用） |
| `src/render/colors.ts` | 配色 |

## 数据与状态

- 持久化：无。
- 生命周期：随播放状态存在；不进入 store 的高频状态由组件本地持有。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| 主线程掉帧 | 音条位置跳变 | 视觉不平滑 | 与判定无关（判定走 song 域） |
| 变速段 | 五线谱小节线错位 | 读谱困难 | 用 `TempoMap` 换算 |

## 不变量

- INV-7：灯带灭灯时刻 = 音条消失时刻，两侧共用 `NOTE_BAR_LIFETIME_S`（验证：`tests/led_score_vs_lights.test.ts`）。

## 已知限制

- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
