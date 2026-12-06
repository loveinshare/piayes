# archive/led-strip —— LED 灯带 (WS2811 / WS2812B) 整体归档

**归档日期: 2026-11-26** · 用户决定: 灯带暂时不用了, 代码整体收起来, 页面上的灯带设置也隐藏。

## 里面是什么

| 路径 | 内容 |
|---|---|
| `src/led/*.ts` | 灯带核心: `LedController` (像素映射 / 影子表)、`LedFollower` (跟随按键/播放)、`LedTransport` (接口)、`scanCursor` (按时间扫事件)、`dualStrip` (双色带几何)、`leadStrip` (抢先提示灯的**差分**)、`emit` (模块级事件总线)、`schemes` (配色方案 C/D) |
| `src/led/transport/*.ts` | `WsTransport` (WS 客户端)、`ledConfig` (设备表 / 地址 / 令牌) |
| `src/ui/*.tsx` | `LedSettings` (设置面板)、`LedDock` (右上角 💡 浮窗)、`LedHandToggles` (首页左右手开关) |
| `tests/*.test.ts` | 灯带自己的测试 (23 个) + `helpers/{ledHarness,esp32Model}.ts` |
| `scripts/*.py` | PC 侧的灯带工具 (`led_control.py` 等) + `scripts/bt_pi/pc/` 下的 BLE 探针 |
| `firmware/esp32s3/` | ESP32-S3 固件 (BLE GATT + WS server + WS2811/WS2812 驱动) |
| `skills/led-strip/` | 灯带技能文档树 (树莓派侧体检脚本等) |
| `docs/` | 灯带专属文档 (`esp32-pi-parity.md`、`requirements-2026-10-30.md`) |

## 没归档的部分 (故意留着)

- **`src/led/screen/**` + `src/ui/LedScreen*.tsx`** —— **LED 点阵屏** (HUB75 面板) 跟灯带是两套东西, 还在用, 一点没动。
- **`scripts/bt_pi/pi/**`** —— 树莓派侧的运行时 (`led_remote.py`、`ws_led_bridge.py`、`matrix_server.py`、systemd unit、`install.sh`)。硬件还装在机器上, 装脚本跟前端代码耦合得紧 (互相 copy), 拆开反而更容易坏。要归档的话, 一起搬 + 改 `install.sh` 的路径。
- **`scripts/bt_pi/tests/**`** —— 跟上面那批文件交叉引用, 一起留。

## 恢复步骤

1. `git mv archive/led-strip/src/led/<文件> src/led/`, `archive/led-strip/src/ui/<文件> src/ui/` (灯带目录跟点阵屏目录是分开的, 别覆盖 `src/led/screen/`)。
2. `src/render/colors.ts` 的 `hexRgb` 是从 `schemes.ts` 搬过来的 —— 恢复时不必搬回去 (点阵屏也在用)。
3. `src/engine/leadHint.ts` —— 抢先模式的「现在该弹哪个」类型, 从 `leadStrip.ts` 里拆出来的。恢复灯带时, `leadStrip.ts` 里那两份类型定义跟它重复, 留一份就行。
4. store 里灯带那一套 state / prefs / 迁移 (`src/store.ts`), `App.tsx` 里的接线 (`src/led/emit` 的 bus、`LedController` / `LedFollower` / `LedScanCursor` 的 effect), `TopBar` / `SettingsDrawer` / `StatusBar` / `ScoreEditor` 里的入口 —— 这些都是跟着归档一起删掉的, 恢复时按 git 历史 (`git log --all -- src/led/`) 对着补回来。
5. `scripts/serve-dist.mjs` 的 `/led-proxy/pi` `/led-proxy/esp32` 两条上游, `scripts/piano-follow.service` 的 `LED_WS_TARGET_PI` / `LED_WS_TARGET_ESP32` 两个环境变量。
6. 点阵屏的令牌现在走自己的 `ledScreenToken` 字段 —— 恢复灯带时, 灯带可以继续共用那份令牌 (树莓派上是同一个文件), 但别把 `ledScreenToken` 删了。

## 顺手改掉的东西 (跟灯带绑定, 恢复时留意)

- `src/store.ts` 的 `ledToken` → 拆成 `ledScreenToken` (点阵屏自己一份, 老用户的 `ledToken` 仍认, 见 `prefsState`).
- `src/engine/Player.ts` 的抢先提示 (`getLeadHint`) 保留了下来, 类型搬到 `src/engine/leadHint.ts` —— 它跟硬件无关, 测试 (`tests/lead_mode.test.ts`) 靠它观察抢先游标。
