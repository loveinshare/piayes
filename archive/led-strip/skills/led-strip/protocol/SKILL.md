---
name: led-strip-protocol
description: piano-follow 灯带的协议层 —— 前端只说一套裸 op (init/set/set_many/show/off/marquee/ping/status)、树莓派 TCP 与 ESP32 固件 WS 两条路逐字段一致、固件内部统一补 led. 前缀、像素字段 i 与 index 互通、WS 桥 token 鉴权、固件 BLE 链路 (帧头 STX / RX 队列 / 分片)。改任何 op、字段或通信参数前读这个技能。
---

# 协议: 一套裸 op, 两台设备 (最容易搞混的地方)

> ★ **2026-11-10 起前端只有一套词汇**。蓝牙那条路整个删了 (前端不再有
> `BleTransport` / `BackendTransport`), 树莓派和 ESP32 **现在都走 WebSocket**,
> 协议**逐字段一样**。改这块时第一件事永远是**确认自己在改哪一端**:

| # | 谁说 | op 名 | 像素字段 | 出处 |
|---|---|---|---|---|
| 1 | **前端** `LedController` → `WsTransport` | `init` `set` `set_many` `show` `off` `marquee` `ping` `status` (+ WS 专用 `auth`) | `{"i":..,"r":..,"g":..,"b":..}` | `src/led/LedController.ts` / `src/led/transport/WsTransport.ts` |
| 2 | **树莓派** `led_remote.py` (TCP 7777, 桥透传) | 同 #1 —— **完全一致** | `i` | `scripts/bt_pi/pi/led_remote.py` |
| 3 | **ESP32 固件 WS server** `ws_led.cpp` → `ble_led.cpp` | 收到的也是**裸 op** | `index` 或 `i` **都认** | `firmware/esp32s3/src/ble_led.cpp` |

**翻译在固件里, 不在浏览器里** (`ble_led.cpp:500-505`):

```c
// op 统一成 "led.xxx" (BLE 本来就带前缀, WS 的裸 op 在这里补上).
char norm[80];
if (strncmp(op, "led.", 4) == 0) snprintf(norm, sizeof(norm), "%s", op);
else                            snprintf(norm, sizeof(norm), "led.%s", op);
```

- **前端不做任何 op 翻译** —— `WsTransport.send()` 原样发 op 名, 没有 `DEVICE_OPS`
  这类映射表了 (随 `BleTransport.ts` 一起删掉了)。
- 固件里一套 handler (`led.init` / `led.set` / ...) **同时服务 BLE 和 WS 两条路**。
- 像素下标 `led.set` **认 `index` 也认 `i`** (`ble_led.cpp:591-592`);
  `led.set_many` 的像素数组**先读 `i`、再读 `index`** (`ble_led.cpp:364-365`)。
  → 前端一直发 `i` 就行, 两端通吃, 不需要任何字段翻译。
- **踩过的坑 (位置变了)**: BLE 那条路上设备只认 `led.init` / `led.off`, 发 `init`
  会回 `unknown op`。现在补前缀这个动作由**固件**做, 前端不再有「忘了过
  `DEVICE_OPS`」的坑 —— 但**固件里那条补前缀的分支不能删**, 删了 BLE 路就断。

树莓派侧的 `led_remote.py` **不做前缀补全** —— 它认的就是裸 op
(`init` / `set` / `set_many` / `show` / `marquee` / `off` / `ping` / `status`)。
ESP32 的 WS 路之所以能吃同一套前端代码, 就是因为固件内部补了前缀。

> **还有另一套, 但前端已经不用了**: 树莓派蓝牙 SPP 守护进程
> `scripts/bt_pi/pi/bt_gpio_daemon.py` 用的是 `led.*` + 一堆 `gpio.*` op
> (老方案, 前端那条路 2026-11-10 删了)。

## 消息格式

请求 / 响应都是 **JSON 行** (`\n` 结尾), 响应带原样的 `id`:

```jsonc
→ {"id":1,"op":"set","args":{"i":0,"r":0,"g":0,"b":200}}        // WS 路上是裸 op
← {"id":1,"ok":true,"result":{"index":0,"r":0,"g":0,"b":200}}
← {"id":1,"ok":false,"error":"rx queue full"}
```

> BLE 路上同一条命令带前缀: `{"id":1,"op":"led.set","args":{"index":0,...}}`。
> 前端只发前者。

## WS 桥的 token 鉴权 (只在树莓派链路)

- 前端连上 `ws://<host>:8080` 后, **第一条消息必须是** `{"op":"auth","token":"..."}`。
- token 来源: 环境变量 `LED_TOKEN` 或文件 `/opt/bt-gpio/led_token` (chmod 600)。
- 没配置 token 时只打警告并放行 (向后兼容); 设 `LED_REQUIRE_TOKEN=1` 则强制拒绝。
- 还有 Origin 白名单 + 令牌桶限流 + 握手超时 (连上但不发 auth 的客户端不能白占名额)。
- 前端默认 `ledToken` 为空字符串 —— 树莓派没配 token 时能连, 配了就必须在 UI 填。
- **ESP32 那边的 `auth` 不校验 token** (固件直接回 `{"auth":true}`) —— 见 esp32 技能。

## 固件 BLE 链路 (ESP32) 的四个关键设计 —— **前端已不走这条路**

> ★ 2026-11-10: 前端的 Web Bluetooth 那条路整个删了, 现在**前端只走 WS**。
> 固件里的 BLE GATT 服务端**还在** (`ble_led.cpp`), PC 侧调试脚本
> (`scripts/bt_pi/pc/ble_*.py`) 也还能用 —— 但**浏览器不再连它**。
> 下面这四条是 2026-10-26 一次连环 bug 的修复, **别改回去**:

1. **帧头 STX (`\x02`)** —— 每条命令以 `\x02` 开头。固件一看到它就把当前半行丢掉,
   从头重收 → 分片失败重试是安全的, 不会拼出垃圾 JSON。
   旧固件不认识 STX (按 key 搜的解析器, 多一个控制字符不影响) → 新前端仍能连旧固件。
2. **固件只在整行是完整 JSON 对象 (`{...}`) 时才入队** —— 半行/拼坏的帧直接丢,
   计入 `bad_frames`, **绝不"半解析"后执行** (半解析会写出错误下标 → 随机像素亮灭)。
3. **一问一答 (write-with-response)** —— 不是 write-without-response。后者在 Chrome 里
   把数据交给系统蓝牙栈就 resolve, 控制器缓冲满了会**静默丢包** → 设备收到半条命令
   → 「乱闪 / 常亮 / 亮三颗」。一问一答慢一点, 但每片都确认到达, 天然有背压。
4. **严格串行写** —— 一条 `set_many` 拆成十几片, 两条命令并发写片会**交错**,
   设备按行重组出来就是垃圾。

> 下面这段分片参数**只对 BLE 那条路有意义** (WS 不分片, 一条消息一帧)。

### 分片与流控参数 (BLE 路径)

| 参数 | 值 | 位置 |
|---|---|---|
| MTU 首选 | 247 → 载荷 **244** 字节 | ~~`BleTransport.CHUNK_PREFERRED`~~ **前端文件已删**, 现在只有 PC 调试脚本在用 |
| 写失败时 | 片长减半重试 (最小 20) | 前端那份随 `BleTransport` 删了 |
| 前端一批像素 | 最多 **80** 个 / `set_many` | `LedController.CHUNK = 80` (**这条仍然有效**) |
| 前端在途命令 | 最多 **6** 条 | ~~`BleTransport.MAX_OUTSTANDING`~~ (文件已删) |
| 回执超时 | **1500 ms** | ~~`BleTransport.REPLY_TIMEOUT_MS`~~ (文件已删) |
| 固件 RX 队列 | **8** 槽, 满了回 `rx queue full` | `ble_led.cpp: RX_QUEUE_SLOTS` (**仍然有效**) |

WS 侧没有分片, 但有**帧长上限**: 固件 `WS_MSG_MAX = 4096` (`ws_led.cpp`),
前端一批 80 像素的 `set_many` 约 2.9KB —— 刚好盖住。

树莓派 WS 侧的超时常量 (`src/led/transport/WsTransport.ts`):

| 参数 | 值 | 说明 |
|---|---|---|
| `WS_CONNECT_TIMEOUT_MS` | **20000** | 建连超时 (2026-10-28 从 10s 提到 20s) |
| `WS_HANDSHAKE_TIMEOUT_MS` | **5000** | 握手三步 (auth / init / off) 每步的上限 |
| `WS_RPC_TIMEOUT_MS` | **1000** | 普通 RPC 的回执上限 |
| `WS_DRAIN_TIMEOUT_MS` | **2000** | `drain()` 兜底上限 (2026-11-13 加, 防卡死页面) |

> 握手超时从 1s 提到 5s 的起因就是用户报的「前端显示 rpc init timeout」——
> 设备正忙时多等一会儿, 别把慢当成断线。

**在途窗口为什么是 6** (真机实测, `scripts/bt_pi/pc/probe_ble_depth.py`) —— **BLE 路径的历史数据**:

| 在途深度 | 收到/发出 | ms/条 | 结果 |
|---|---|---|---|
| 2 (旧值) | 60/60 | 62.6 | 179 条 = **11.2 秒** |
| 4 | 60/60 | 32.4 | ✓ |
| **6 (现值)** | 120/120 | **8.6** | ✓ 179 条 = 1.66 秒 |
| 12 | 118/120 | 36.9 | ⚠️ 丢 2 |

瓶颈**不是**设备算得慢 (bit-bang `show()` 只要 10.6ms), 是**回执延迟**:
设备处理完 → 发通知 → 通知要等下一个连接事件才到主机; 窗口只有 2 时整条流水
被「等回执」的往返卡死。深度 12 就开始丢 —— 固件队列只有 8 槽, 6 给它留 2 槽余量。

> WS 路径没有「在途窗口」这回事 —— 它是严格的请求-响应模型, 每条命令一发就等回执。

### 超时/报错时的自愈

前端命令超时会**按影子像素表整条重刷** (`LedController.resync()`), 把幽灵像素清掉。
所以「偶发一颗灯常亮」通常能自愈; 持续常亮 = 影子表和设备真的不一致了。

### 设备诊断

```
{"id":"x","op":"status"}
← {"id":"x","ok":true,"result":{"pin":14,"count":176,"queue":0,"bad_frames":0,"dropped":0}}
```

`bad_frames > 0` 或 `dropped > 0` = **通信侧真的丢过帧** (不是前端画错), 要查 MTU / 链路。
前端也能读: `WsTransport.probeStatus()` → 发一条 `status` op。

## 前端 op 的两个特殊约定

- `expectReply` 只对 `show` / `off` / `init` / `marquee` 为 true
  (`LedController.ts:785`) —— 其余 op 不等回执, 攒着批量发。
- **两边都一样: `set` / `set_many` 只写 buffer, 真正推灯带靠 `show`。**
  - 树莓派: `led_remote.py` 的 `set` / `set_many` 只动 `self._buf`。
  - ESP32: `ble_led.cpp` 的 `led.set` / `led.set_many` 同样只写 `g_strip` 缓冲,
    并且 `led.init` 的回包里带 **`"set_many_shows": false`** 明说这件事。
  - 前端 `WsTransport.setManyShows = false` 就是跟着这个来的。

  > ⚠️ **旧固件例外**: 早期 ESP32 固件的 `set_many` 内部就 show 了, 回包里**没有**
  > `set_many_shows` 字段 —— 前端据此按「set_many 自己会 show」处理。
  > 新固件 (回包里有 `set_many_shows: false`) 两边才真正一致。
