---
name: led-strip-triage
description: 灯带故障排查手册 —— 症状 → 判据 → 根因 → 修法。灯不亮 / 全黑 / 常亮 / 乱闪 / 亮三颗 / 跑马灯慢 / rpc init timeout / 连不上 ESP32 / 第二条带全白 / 换灯数报 WS2811_ERROR_DMA 时读这个技能, 并用 scripts/pi_led_doctor.py 一键诊断树莓派侧。
---

# 故障排查手册

> 先跑 `python .claude/skills/led-strip/scripts/pi_led_doctor.py` (树莓派侧一键体检),
> 再按下面的表定位。

## 0. 通用诊断顺序

1. **电与线**: 5V 独立供电? 灯带 GND 与树莓派/ESP32 GND 共地? 数据线接的是 DIN 不是 DOUT?
2. **数灯**: `pinctrl get 18` (pinmux 对不对) / ESP32 `status` 看 count。
3. **服务端**: `journalctl -u led-remote.service -n 30` 有没有 `READY ...` / 有没有 `WS2811_ERROR_DMA`。
4. **链路**: `nc 127.0.0.1 7777` 发 `ping` / `status`; WS 桥 `journalctl -u ws-led-bridge.service`。
5. **协议**: 固件 `status` 看 `queue` / `bad_frames` / `dropped`。
6. **前端**: `ledDevice` 选对了吗? (`'pi'` / `'esp32'`) `ledToken` 填了吗?
   控制台有没有 `rpc init timeout`?

## 1. 症状对照表

### 灯全黑, 但服务端一切正常 (`ready:true, flushed:176`)

**根因: GPIO pinmux 被冲掉了。** `rpi_ws281x` 只管 DMA, **完全不管引脚复用** ——
GPIO18 被别的进程 (通用 GPIO 守护进程、另开的 `PixelStrip` 测试实例) 改成 input 时,
`show()` 照样返回 ok, 但 DIN 线上没有波形。

- 查: `pinctrl get 18` → 期望 Pi4 = `a5`, Pi3 = `a0`。显示 `ip` 就是它了。
- 修: `sudo pinctrl set 18 a5`; 服务端已有 `ensure_pinmux()` + 后台 `PinmuxWatchdog` (3s)。
- **坏一次会永远坏**: `_init_strip()` 在 count/pin 相同时直接 return, 前端每次重连发的
  `init` 永远不会重新设置 pinmux → 只能 `sudo systemctl restart led-remote.service`。
- 顺手查 `ps aux | grep -i led` —— 用户自己的 `pi_led_test.py` 也会干这事。

### 灯全黑, 前端也连不上

按链路分段: 浏览器 → WS 桥 (8080) → TCP (7777) → strip。

- `LED_REQUIRE_TOKEN=1` (install.sh 装完默认) 但前端没填 token → 桥直接拒。
  查 `sudo cat /opt/bt-gpio/led_token` 填进「设置 → 蓝灯条 → Pi 令牌」。
- 桥的 `MAX_CLIENTS` 默认只有 4, 且**先鉴权后开上游 TCP** —— 不鉴权的假连接占满名额
  就会让真前端连不上 (DoS)。
- `journalctl -u ws-led-bridge.service` 看有没有「TCP connect 失败」。

### 几颗灯莫名常亮 (especially 奇数颗)

- **偶数颗、成对** → 可能是真实按键 / 暂停时的预览 (正常)。
- **奇数颗 (比如 3 绿 + 1 红 + 1 蓝)** → 一定发生了「半条命令生效」或「整帧只刷了一半」:
  - 清屏帧被中断打断 → 截断点之后的灯保持旧颜色 (灯集中在灯带**某一端**基本就是它);
  - 分片丢包 + 旧固件半解析 → 错误下标被写进有效颜色 (灯**散落在不同音区**)。
- 查固件 `status`: `bad_frames > 0` 或 `dropped > 0` = 通信侧真的丢过帧。
- 固件侧 `show()` 已经用 `portENTER_CRITICAL` 关中断 (2026-10-26 修) —— 如果还是出现,
  确认烧的是新版固件。

### 跑马灯跑了十多秒

**根因: 回执延迟卡住在途窗口**, 不是设备算得慢 (bit-bang `show()` 只要 10.6ms)。

| 在途深度 | ms/条 | 179 条耗时 |
|---|---|---|
| 2 (旧值) | 62.6 | 11.2 秒 |
| **6 (现值)** | 8.6 | **1.66 秒** |
| 12 | 36.9 | 开始丢命令 |

> ⚠️ **这组数是 BLE 时代的数据**。2026-11-10 起前端只走 WS, WS 是严格的
> 请求-响应模型, 没有「在途窗口」这回事; 而且**两台设备现在都有设备端跑马灯**
> (`marquee` 一条命令跑完整个动画, ~0.47s), 前端根本不用逐帧发。
> 这个症状现在多半是「设备没升级」或「跑马灯走了前端逐帧的旧路径」。
> 排查: 看设备 `status` 有没有 `ws_clients` (ESP32) / 确认 Pi 的 `led_remote.py`
> 是 2026-11-11 之后的版本。

### `rpc init timeout`

- **旧 client 被踢时回包被销毁** → 前端等的回包被吃掉了。
  修法已在服务端: 踢人时只 `shutdown(SHUT_RD)`, **保住在途回包**。
- **服务静默死掉**: `accept()` 出错直接 break → 返回码 0 → `Restart=on-failure` 不拉起。
  修法已在服务端: 记一笔并 `return 1`。
- **DMA 卡死**: `ws2811_wait()` 无限等待 + SWIG 不释放 GIL → 整个进程冻住。
  修法已在服务端: render 超过 3s 就**停止发 systemd 心跳**, 让 systemd 拉起。

### 连不上 ESP32 / 一直显示「连中」

★ **2026-11-10 起 ESP32 走的是固件自带的 WebSocket server (端口 8080), 不是蓝牙** ——
所以「配对」「选设备」「授权蓝牙」这些 BLE 症状**全都不适用了**。按 WS 查:

- **地址对不对**: ESP32 默认 `192.168.1.108` (DHCP; 固件静态兜底 `.120`)。
  填错了就一直是「连中」, 20 秒 (`WS_CONNECT_TIMEOUT_MS`) 后报
  「WebSocket 连不上 (20 秒超时): <url>」—— 报错里带 url, 一眼看出地址错没。
- **板子在线吗**: 浏览器开着就 `ping` 一条 —— WS 里发
  `{"id":1,"op":"ping","args":{}}`, 回 `{"id":1,"ok":true,"result":{"pong":true}}`。
- **板子上的 WS server 起了吗**: 固件的 WS server 要 WiFi 连上才有 (`wifi_link.cpp`)。
  板子没连上路由器 → 端口开着也没用。
- **端口对不对**: `LED_WS_PORT` 默认 **8080** (编译期常量, `ws_led.cpp`)。
- **前端填了 token 吗**: ESP32 的 `auth` **不校验 token**, 填不填都连得上;
  树莓派那边**必须**填 (桥是真校验的)。
- **HTTPS 部署**: 填的地址**不生效** —— 生效的是服务器上的
  `LED_WS_TARGET_ESP32` (默认 `ws://192.168.1.108:8080`)。反代路径 `/led-proxy/esp32`。
- 板子如果还跑着**旧固件** (没有 WS server): 前端连不上是必然的 —— 旧固件只有 BLE,
  而浏览器那条 BLE 路 2026-11-10 已经删了。这种板子只能先重烧固件。

### 第二条带整条全白

**根因: 帧长比物理链短。** WS2812 串联, 发出去的比特流比物理链短 → 后面的带收不到自己的数据,
移位寄存器被空闲高电平填满 → **整条带全白** (176 颗全白 ≈ 10 A!)。

- 修: 服务端**帧长恒按物理链 352** (`DEFAULT_PHYSICAL_COUNT`), 客户端 `init` 的 count
  只当「逻辑可寻址长度」。
- 前端: `ws.count = dualOn ? 352 : 176`; 固件: `led.init` 的 count 白名单 `(176, 352)`。

### 换灯数时报 `ws2811_init failed with code -6 (WS2811_ERROR_DMA)`

**根因: 旧的 `PixelStrip` 还占着 DMA 通道 10。** `rpi_ws281x` 把清理挂在 atexit 上,
只有进程退出才 `ws2811_fini` + `delete_ws2811_t`。换引脚重建前必须先
`self._strip._cleanup()` (幂等)。若还报错, 说明**还有别的进程**开着 strip
(`ps aux | grep -i led`) —— **不要重启树莓派**, 找到那个进程杀掉。

### 亮度比树莓派暗一倍

前端已经在主机侧乘过 brightness, 树莓派 `rpi_ws281x` 是满亮度 (255),
所以固件 `LED_BRIGHTNESS` 必须保持 **255**。设备端再乘一次 = 暗一倍。

### 灯带后半段不亮 / 只亮一半

- 逻辑 count (客户端 `init`) 与物理帧长 (恒 352) 是两回事 —— `set`/`set_many` 的下标
  越界会返回 `i N out of [0, M)`。
- 逻辑范围从 352 缩到 176 时, 服务端会把超出的像素刷黑 (否则上灯带留幽灵灯)。

### op 对不上 (`unknown op`)

★ 现在**前端只有一套裸 op** (`init` / `set` / `set_many` / `show` / `off` /
`marquee` / `ping` / `status`), 两台设备都吃这套。ESP32 的固件在
`ble_led.cpp:500-505` 内部把裸 op 补成 `led.xxx` 再分派 —— 所以**前端不需要
任何翻译层**。

- 回 `unknown op: 'xxx'` → 说明这个 op 名两边不一致:
  - 树莓派: 查 `led_remote.py` 的 `handle()` 有没有这个分支;
  - ESP32: 查 `ble_led.cpp` 的 `execLine()` 有没有对应的 `led.xxx` 分支。
- 像素下标: `led.set` 认 `index` 也认 `i`, `led.set_many` 先读 `i` 再读 `index`
  → **前端发 `i` 两边都吃**, 不需要翻译。
- 老的 `unknown op` 版本 (前端说过 `led.init`) 是 BLE 时代的 bug, 已经不存在了。

两端一致性有回归网兜着: `tests/led_esp32_pi_parity.test.ts` +
`tests/helpers/esp32Model.ts` (固件的 WS 形状模拟器)。改协议先跑它。

## 2. 快速命令

```bash
# 树莓派一键体检
python .claude/skills/led-strip/scripts/pi_led_doctor.py

# 手动 (ssh 到 Pi 之后)
pinctrl get 18                                  # pinmux
systemctl status led-remote.service ws-led-bridge.service
journalctl -u led-remote.service -n 30 --no-pager
(printf '{"id":1,"op":"ping"}\n'; sleep 1) | nc -w 2 127.0.0.1 7777
(printf '{"id":2,"op":"status"}\n'; sleep 1) | nc -w 2 127.0.0.1 7777
sudo cat /opt/bt-gpio/led_token
vcgencmd measure_temp
```

## 3. 历史 bug 档案

`docs/spec-2026-10-20-code-audit.md` 里的 **R1..R21** 每一节都是一个 bug 的根因记录
(现象 → 根因 → 修法 → 验证)。**改灯带之前先翻一遍相关的那节** —— 大概率已经有答案,
不要重新踩坑。
