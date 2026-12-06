---
id: mod-engine
kind: arch
title: 播放与判定引擎
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["src/engine/**"]
depends_on: ["mod-parser"]
depended_by: ["mod-input", "mod-render", "mod-led", "mod-ui"]
key_refs: ["K-song-clock", "K-timing-window", "K-score-accuracy", "K-scheduler-lookahead"]
---

# 播放与判定引擎

## 职责

- 播放：把曲谱排程到 Web Audio 时间轴上发声。
- 判定：把用户输入与应弹音符比对，产出 hit / miss / error / perfect / good。
- 计分：准确率、连击、最高连击。

## 不负责

- 不碰 UI（结果通过回调交给 `mod-store`）。
- 不直接控制灯带（只广播事件，灯由 `mod-led` 消费）。
- 不做输入采集（输入在 `mod-input`）。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 歌曲时钟 | 类 `SongClock` | 音频时钟 / 输入时间戳 | song 域时间 | ctx 被挂起 → 退化为 logical 模式 |
| lookahead 排程 | 类 `Scheduler` | 音符数组 + 时间视界 | 待发声的音符 | — |
| 判定窗口 | 函数 | bpm + 用户容差 | hit / perfect / good 三个窗口（ms） | — |
| 判定 | 方法 | 输入事件 + 当前应弹音符 | 判定结果 + 分数 | 超出窗口 → miss |
| 伴奏 | 类 `Accompaniment` | 曲谱 | 伴奏声部排程 | — |

详见 `architecture/agent/ARCHITECTURE.md` §3 F1、F2。

## 内部结构

| 文件 | 职责 |
|---|---|
| `src/engine/Clock.ts` | 三个时间域的换算（perf / ctx / song） |
| `src/engine/Scheduler.ts` | lookahead：决定哪些 note 该排了 |
| `src/engine/Player.ts` | 播放主控：排程、发声、状态推进 |
| `src/engine/PlayAlong.ts` | 跟弹判定主流程 |
| `src/engine/Scoring.ts` | 判定窗口与准确率口径（唯一真源） |
| `src/engine/Synthesizer.ts` / `PianoSampler.ts` | 音色发声 |
| `src/engine/Countdown.ts` / `Metronome.ts` / `Accompaniment.ts` | 预备拍 / 节拍器 / 伴奏 |

## 数据与状态

- 持久化：无。
- 生命周期：`mod-store` 选中曲目时创建 Player，播放结束或换曲时销毁；引擎内部状态（playingNotes / hitNotes / lateNotes）留在类字段，**不进 store**（避免 60fps setState 触发整树重渲染）。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| AudioContext 被浏览器挂起 | 时钟无 ctx | 判定漂移 | 退化 logical 模式，精度下降但不崩 |
| 主线程卡顿（GC / 批量刷灯 / React 渲染） | 到达即发声会迟到十几到几十毫秒 | 节拍不稳 | lookahead 提前排到 ctx 时间轴 |
| 曲子中段变速 | 固定 BPM 算小节 | 小节线错位、节拍器跑偏 | 用 `TempoMap` |

## 不变量

- INV-1：判定时间戳来自输入事件自带时间戳经 song 域换算（验证：`tests/clock.test.ts`）。
- INV-3：判定窗口随 bpm 变化且不超过用户容差上限（验证：`tests/scoring.test.ts`）。
- INV-4：准确率 = hits / (hits + misses + errors)（验证：`tests/scoring.test.ts`）。
- INV-5：发声时刻落在 note.time 对应的 ctx 时刻上（验证：`tests/lookahead.test.ts`）。

## 已知限制

- 输出延迟补偿默认关闭（practice 模式被判定的手不发声，用户靠画面对齐）；戴蓝牙耳机的用户可开自动补偿，但视觉对齐与听觉对齐不能同时满足。
- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
