---
id: mod-input
kind: arch
title: 输入层
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["src/input/**"]
depends_on: ["mod-engine"]
depended_by: ["mod-engine", "mod-led"]
key_refs: ["K-song-clock"]
---

# 输入层

## 职责

- 采集键盘与 Web MIDI 的按键事件，产出**带时间戳**的统一事件。
- 把事件广播给引擎（判定）与灯带（点亮）。

## 不负责

- 不做判定，不改时间戳语义。
- 不决定"该弹哪个键"。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 键盘输入 | 类 | DOM 事件 | `NoteEvent`（type / midi / t / source） | 非 secure context 下 Web MIDI 不可用，键盘不受影响 |
| MIDI 输入 | 类 | `MIDIMessage` | `NoteEvent` | 设备未授权 → 静默忽略 |
| 事件总线 | 类 `InputBus` | 订阅者 | 广播 | — |

## 内部结构

| 文件 | 职责 |
|---|---|
| `src/input/InputBus.ts` | 事件总线（`src/led/emit.ts` 的 `_bus` 就是它） |
| `src/input/KeyboardInput.ts` | 电脑键盘映射到 MIDI 音高 |
| `src/input/MidiInput.ts` | Web MIDI 接入 |

## 数据与状态

- 持久化：无。
- 生命周期：App 挂载时创建，卸载时销毁并解除 MIDI 监听。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| 页面非 secure context | `requestMIDIAccess` 被浏览器禁用 | 只能用电脑键盘 | 界面提示 |
| MIDI 设备中途断开 | 不再有消息 | 判定只剩键盘输入 | 静默，不打断弹奏 |

## 不变量

- INV-2：同一时刻任意一个输入事件只归属一只手、只判一次（验证：`tests/input.test.ts`）。
- 输入事件的 `t` 取**事件自带的时间戳**，不是处理时刻（守护：`src/engine/Clock.ts`，验证：`tests/clock.test.ts`）。

## 已知限制

- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
