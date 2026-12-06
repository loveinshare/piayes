---
id: mod-device
kind: arch
title: 硬件侧（树莓派 / ESP32）
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["scripts/bt_pi/**", "firmware/esp32s3/**"]
depends_on: ["mod-led"]
depended_by: []
key_refs: ["K-led-op-vocab"]
---

# 硬件侧（树莓派 / ESP32）

## 职责

- 树莓派：把浏览器发来的灯带 op 转成 GPIO 波形（WS2811/WS2812），并提供 BLE daemon 与诊断脚本。
- ESP32-S3：跑 WiFi/WS（浏览器现在走这条）与 BLE（固件保留、PC 调试用）两条链路，接收 op 并驱动 WS2811 灯带；点阵屏固件同在此仓。

## 不负责

- 不做判定、不做界面、不解析乐谱。
- 不定义 op 词表的"前端那一侧"——那在 `mod-led`。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 树莓派灯带服务 | WebSocket（JSON 行） | 裸 op + args | 回执（带原样 `id`） | 树莓派掉线 → 前端降级 |
| 树莓派 BLE daemon | BLE + op | `led.*` / `gpio.*` | 回执 | 同上 |
| ESP32 灯带固件 | WebSocket（浏览器）/ BLE GATT（固件保留） | 裸 op（WS）/ `led.*` op（BLE） | 像素缓冲 + `led.show` | 同上 |

## 内部结构

| 文件 | 职责 |
|---|---|
| `firmware/esp32s3/src/ble_led.cpp` | BLE 侧的 op 分派与像素缓冲；裸 op 在此补 `led.` 前缀 |
| `firmware/esp32s3/src/ws_led.cpp` | WiFi/WS 链路 |
| `firmware/esp32s3/src/ws2811_bitbang.cpp` / `ws2812_rmt.cpp` | 两种点灯实现（RMT / 位带） |
| `scripts/bt_pi/pi/led_remote.py` | 树莓派 WS 侧灯带服务 |
| `scripts/bt_pi/pi/bt_gpio_daemon.py` | 树莓派 BLE daemon（含 gpio.* op） |
| `scripts/bt_pi/pc/` | 标定、探针、对拍脚本（与假设备对拍） |
| `scripts/led_control.py` / `led_visual_test.py` | 灯带控制与可视测试 |

## 数据与状态

- 持久化：ESP32 的 count 白名单是编译期常量 + 运行期可配（176 / 352）；其余为运行期内存状态。
- 生命周期：设备常驻；前端断开后设备保留最后一次缓冲内容。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| 请求 count 不在白名单 | 回 `count not allowed` | 连不上 | 前端只发 176 / 352 |
| 固件老版本 | `set_many` 自己会 show | 灯被推两遍 | 连接时读回执标志决定是否补 `show` |
| 功耗 | 176 颗全亮 10.5A，USB 被拉垮 | 硬件损坏风险 | 固件写死 `LED_MAX_LIT = 30` 上限 |

## 不变量

- INV-9：发往设备的 op 必须在设备认识的词表内（验证：`tests/led_esp32_pi_parity.test.ts`）。

## 已知限制

- 设备侧有**两层 op 词表**：前端发的是裸 op（`init` / `set` / `set_many` / `show` / `off` / `marquee` / `ping` / `status`）；ESP32 固件内部统一成 `led.` 前缀后分派（`ble_led.cpp:500-505`），BLE 那条路直接用 `led.*`。改动前必须确认改的是哪一层 —— 见 `.claude/skills/led-strip/protocol/SKILL.md`。
- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
