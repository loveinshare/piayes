---
id: mod-led
kind: arch
title: 灯带与点阵屏
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["src/led/**"]
depends_on: ["mod-engine", "mod-render"]
depended_by: ["mod-ui", "mod-device"]
key_refs: ["K-led-op-vocab", "K-led-playback-exclusive", "K-note-bar-lifetime"]
---

# 灯带与点阵屏

## 职责

- 把"该弹哪个键"翻译成灯带像素与点阵屏画面。
- 管理与设备的连接、配色方案、双色带布局与屏幕几何。

## 不负责

- 不做判定（消费引擎事件）。
- 不实现设备端协议细节（固件与树莓派侧在 `mod-device`）。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 播放源灯光 | 事件通道 | song 域扫描结果 | 灯带像素 | 设备断连 → 静默丢弃 |
| 输入源灯光 | 事件通道 | 按键事件 | 立即点亮 | 同上 |
| 命中脉冲 | 事件通道 | 判定命中 | 短脉冲 | 同上 |
| 抢先提示灯 | 事件通道 | 抢先模式状态 | 提示灯 | 同上 |
| 点阵屏 | 类 `ScreenController` | 画面内容 | 屏幕帧 | 同上 |

详见 `architecture/agent/ARCHITECTURE.md` §3 F3。

## 内部结构

| 文件 | 职责 |
|---|---|
| `src/led/emit.ts` | 模块级 LED 事件广播（播放源被抑制，输入源与命中脉冲放行） |
| `src/led/scanCursor.ts` | 预扫描游标：按音条寿命决定何时亮、何时灭（播放源独占） |
| `src/led/LedFollower.ts` | 跟随器：把音符映射成像素、渐亮与亮度策略 |
| `src/led/LedController.ts` | 与设备通信的控制器（RPC、批量写、重连） |
| `src/led/LedTransport.ts` / `src/led/transport/` | 传输层（`WsTransport` —— 唯一一条）与设备选择配置（`ledConfig.ts`） |
| `src/led/dualStrip.ts` / `leadStrip.ts` | 双色带与"只点亮一侧"布局 |
| `src/led/schemes.ts` | 配色方案（带版本号） |
| `src/led/screen/` | 点阵屏：控制器、渲染器、帧闸门、几何与自检图案 |

## 数据与状态

- 持久化：无（灯带配置在 `mod-store`，随账号同步）。
- 生命周期：App 挂载时建连，断线自动重试；退出时释放。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| 设备断连 | 灯不动 | 无灯指引 | 静默降级为纯视觉练习，不打断弹奏 |
| 固件老版本 | `set_many` 自己会 show | 灯被推两遍 | 连接时读 `init` 回执里的 `set_many_shows` 标志决定是否补 `show` |
| 灯数不匹配 | 画面与灯带对不上 | 指错位置 | `led.init` count 白名单（176 / 352），不合法直接报错 |

## 不变量

- INV-7：灯带灭灯时刻 = 音条消失时刻（验证：`tests/led_score_vs_lights.test.ts`）。
- INV-8：播放源的灯只由 pre-scanner 产生（验证：`tests/led_score_vs_lights.test.ts`）。
- INV-9：发往设备的 op 必须在设备认识的词表内（验证：`tests/led_esp32_pi_parity.test.ts`）。

## 已知限制

- 前端只有**一套裸 op**（`init` / `set` / `set_many` / `show` / `off` / `marquee` / `ping` / `status`），树莓派与 ESP32 都吃这套；ESP32 固件在 `ble_led.cpp:500-505` 内部把裸 op 补成 `led.` 前缀后分派。改协议前先确认改的是前端还是固件 —— 见 `.claude/skills/led-strip/protocol/SKILL.md`。
- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
