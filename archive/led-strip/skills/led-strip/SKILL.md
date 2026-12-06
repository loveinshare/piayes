---
name: led-strip
description: piano-follow 灯带 (WS2811/WS2812B) 全栈技能树 —— 硬件电气约束、树莓派服务端、ESP32-S3 固件 (自带 WS server, 2026-11-10 起前端走这条)、前端传输层与播放语义、故障排查手册。任务里出现灯带 / LED / WS2812 / ESP32 / 树莓派 / rpi_ws281x / WebSocket / 双色带 / 灯不亮 / 乱闪 / 跑马灯 / 提前量 时, 先读这个技能, 再按下面的表进子技能。
---

# 灯带技能树 (piano-follow)

> 项目内技能, **优先于**用户级的 `raspi-led-debug` —— 后者的部分事实已过期
> (它说 LED 服务在 `/tmp/led_remote.py`、默认 60 颗; 实际是 `/opt/bt-gpio/led_remote.py`、
> 176 颗, systemd `led-remote.service` 拉起)。

## 0. 五条硬约束 (违反会烧东西 / 会静默失效)

1. **任何测试都不得超过 30 颗灯同时点亮。**
   固件里写死 `LED_MAX_LIT = 30` (`firmware/esp32s3/src/led_limits.h`)。
   176 颗全亮 = 176 × 60mA ≈ **10.5A** —— 板子/USB 直接被拉垮 (真机已经因此掉过线)。
   超限时固件在 `show()` 前把**下标大的那些**灭掉 (是「颗数」上限, 不是「下标」上限,
   所以跑马灯这种同时只亮 6 颗的不受影响)。
2. **WS2812B 必须独立 5V 供电, 且灯带 GND 必须与树莓派 GND 共地。**
   共地不通 = 数据线没有共同参考电平 = 乱码 / 全黑 / 随机亮。
   树莓派 5V pin 只能供 ~1A, **不能**给整条带供电。
3. **只能有一个 `rpi_ws281x` 实例。** 库持 `/dev/mem`, 第二份会 `WS2811_ERROR_DMA`。
   换引脚重建 strip 前必须先 `self._strip._cleanup()` (释放 DMA 通道 10)。
4. **别重启树莓派。** 改 systemd 前先 `systemctl cat <unit>` 看现有配置;
   改文件前先 `cp` 备份 (`.bak.<日期>`)。
5. **别在树莓派上跑两个 rpi_ws281x 实例** (含用户自己的 `pi_led_test.py`) ——
   除了抢 `/dev/mem`, 还会把 GPIO18 的 pinmux 冲成 input, 导致「灯全黑但服务端一切正常」。

## 1. 链路全景

> ★ **2026-11-10 起只有一条传输层**。前端的蓝牙那条路 (`BleTransport` /
> `BackendTransport`) 整个删了 —— 现在**树莓派和 ESP32 都走 WebSocket**,
> 协议逐字段一样, 前端对两台设备是同一套代码。

```
                  ┌────────────────────────────────────────────┐
   浏览器 (前端)  │ src/led/LedController.ts                    │
                  │   ├─ LedFollower  (输入 → 灯)               │
                  │   ├─ scanCursor   (谱 → 灯, 第一排)         │
                  │   └─ dualStrip    (谱 → 上灯带, 第二排)      │
                  └───────────────┬────────────────────────────┘
                                  │ LedTransport.send(op, args)
                          WsTransport (唯一一条, 裸 op)
                     ┌────────────┴────────────┐
                     │                         │
              ┌──────▼─────────┐        ┌──────▼──────────────┐
              │ 树莓派          │        │ ESP32-S3 固件         │
              │ ws_led_bridge  │        │ 自带 WS server       │
              │ :8080 (token)  │        │ :8080 (固件自带)     │
              └──────┬─────────┘        └──────┬──────────────┘
                     │ TCP 127.0.0.1:7777         │ 固件内部补 `led.` 前缀
        ┌────────────▼─────────────┐   ┌──────────▼───────────────────┐
        │ led_remote.py (systemd)  │   │ ble_led.cpp  execLine()      │
        │ rpi_ws281x 单例          │   │ + ws2811_bitbang             │
        │ 物理帧长恒 352           │   │ LED_MAX_LIT=30               │
        └────────────┬─────────────┘   └──────────┬───────────────────┘
                     │ GPIO18 (PWM0_0)             │ GPIO14 → DIN
                   WS2811/WS2812B × 176          WS2811/WS2812B × 176
```

**两条链路的区别** (决定改代码要改几处):

| | 树莓派 WS | ESP32 WS |
|---|---|---|
| 设备侧 op | 裸 op: `init/set/set_many/show/off/marquee/ping/status` | 收到的**也是裸 op** —— 固件内部补 `led.` 前缀 (`ble_led.cpp:500-505`) |
| `set` 像素字段 | `i` | `index` 或 `i` **都认** |
| `set_many` 像素 | `i` | 先读 `i`、再读 `index` |
| 跑马灯 | 设备侧 `marquee` op (2026-11-11 加, `led_remote.py`) | 设备侧 `marquee` op (~0.47s) |
| 帧长 | **恒 352** (物理链长度) | 跟随 `init` 的 count (176/352) |
| 亮度缩放 | 满亮度 255 | `LED_BRIGHTNESS=255` (前端已乘过) |
| 鉴权 | **共享 token 真的校验** + Origin 白名单 + 限流 | `auth` **不校验 token** (P0 已知差距) |
| 回包形状 | 逐 op 写死字段 | 照抄树莓派那张表; 树莓派没有的 op (`led.all` / `led.litcount` 等诊断用) **摊平**回去 (超集) |
| 固件 BLE (GATT) | — | 固件里还在, 但**浏览器不再连它** |

## 2. 子技能导航

按需读, 不要一次全读:

| 子技能 | 什么时候读 |
|---|---|
| [hardware/SKILL.md](hardware/SKILL.md) | 接线、供电、电流、亮度、颜色、**键 → LED 索引映射**、双色带反接补偿 |
| [protocol/SKILL.md](protocol/SKILL.md) | 改任何 op / 字段 / 分片 / 队列; 「前端发的和设备认的对不上」 |
| [raspberry-pi/SKILL.md](raspberry-pi/SKILL.md) | 部署树莓派、改 `led_remote.py` / `ws_led_bridge.py`、systemd、pinmux、DMA 卡死 |
| [esp32/SKILL.md](esp32/SKILL.md) | 改固件、烧录、WS server / BLE 协议、跑马灯、自检 env |
| [frontend/SKILL.md](frontend/SKILL.md) | 改前端灯带逻辑: 第一排语义、第二排、提前量、传输层限流 |
| [triage/SKILL.md](triage/SKILL.md) | **症状 → 根因 → 修法** 的对照表 (灯全黑 / 常亮 / 乱闪 / 慢 / timeout) |

配套脚本: `scripts/pi_led_doctor.py` —— paramiko 一键诊断树莓派侧 (进程 / 端口 /
journal / pinmux / ping / status / 温度), 用法见 triage 技能。

> **树莓派是第三台机器** —— 本技能只管树莓派侧。前端/后端怎么上公网、
> 笔记本怎么起 dev —— 那部分在**私有运维文档**里, 公开仓库不放。

## 3. 代码地图

| 层 | 文件 |
|---|---|
| 前端控制 | `src/led/LedController.ts` (影子表 / setMany 80 / resync) |
| 前端跟随 | `src/led/LedFollower.ts` (多源追踪 / 命中脉冲 / off-grace) |
| 前端预扫描 | `src/led/scanCursor.ts` (第一排「组」语义) |
| 双色带映射 | `src/led/dualStrip.ts` (`stripRange` / `upperRange` / `NextNoteIndex`) |
| 传输层 | `src/led/transport/WsTransport.ts` (**唯一一条**)、`ledConfig.ts` (设备表 / URL / token) |
| 前端接线 | `src/App.tsx` (建连 / 上灯带提示 effect)、`src/store.ts` (prefs) |
| UI | `src/ui/LedDock.tsx` (💡 首页浮窗)、`src/ui/SettingsDrawer.tsx` (⚙ 抽屉) |
| Pi 服务端 | `scripts/bt_pi/pi/led_remote.py`、`ws_led_bridge.py`、`bt_gpio_daemon.py` (蓝牙老方案) |
| Pi 部署 | `scripts/bt_pi/deploy.py` (paramiko 推文件 + 装 systemd) |
| PC 调试 | `scripts/bt_pi/pc/ws_dual_check.py` (WS)、`ble_led_client.py`、`probe_*.py` (BLE) |
| 固件 | `firmware/esp32s3/src/ble_led.cpp` (协议 + op 前缀补全)、`ws_led.cpp` (WS server)、`ws2811_bitbang.cpp` (驱动)、`led_limits.h` |
| 固件说明 | `firmware/esp32s3/README.md` (最全的一份硬件/协议笔记) |
| 规格 & 排障史 | `docs/spec-2026-10-20-code-audit.md` (R1..R28, 每节一个 bug 的根因) |

> **2026-11-10 删掉的前端文件** (别再找它们): `src/led/transport/BleTransport.ts`、
> `bleDevice.ts`、`webBluetooth.ts`、`withTimeout.ts`、`BackendTransport.ts`,
> `src/ui/icons.tsx` 的 `IconBluetooth`。

## 4. 环境与凭据 (用户已确认)

- 树莓派的地址 / 账号 / 密码在**私有运维文档**里 —— 公开仓库不放凭据
- ESP32: `192.168.1.108` (DHCP; 固件静态兜底 `.120`, 见 `ledConfig.ts`)
- python: `C:/Users/<用户>/anaconda3/python.exe`; 脚本里加
  `import sys; sys.stdout.reconfigure(encoding='utf-8')`
- ssh: **用 paramiko**, 不用 `ssh` 命令行
- 前端默认: `ledHost=192.168.1.113`, WS 端口 8080, `ledDevice='pi'`, `ledEnabled=false`
  (老 prefs 的 `ledBackend` (`'ble'`/`'ws'`/`'auto'`) 只用来迁移到 `ledDevice`)
- ESP32 广播名: `pianoflow`, GATT service `6e400001-b5a3-f393-e0a9-e50e24dcca9e`
  (固件保留, 浏览器不再用)

## 5. 改动前的自检清单

- [ ] 这次改动会不会让**同时点亮**的颗数超过 30? (尤其上灯带 N=6 → 4×6=24 颗)
- [ ] 改的是前端 op 还是设备 op? 前端只有**一套裸 op**;
      ESP32 侧的 `led.` 前缀**由固件补** (`ble_led.cpp:500-505`), 前端不用管。
- [ ] 改了 op / 字段 → **两端都要对**: 前端 `WsTransport` 发的 op 名 +
      固件 `ble_led.cpp` 的 handler (+ 树莓派 `led_remote.py` 的 `handle()`);
      改完跑 `npm test` (含 `tests/led_esp32_pi_parity.test.ts` 的两端一致性回归)。
- [ ] 改了前端 → `npx vitest run` (**73 文件 / 780 用例**基线) + `npx tsc -b`。
- [ ] 改了树莓派侧 → 备份 → 推 → `systemctl restart` → `journalctl -u <unit> -n 30` 确认。
- [ ] 改完要不要更新 `docs/spec-2026-10-20-code-audit.md` 的基线用例数?
