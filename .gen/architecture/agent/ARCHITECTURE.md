---
id: arch-root
kind: arch
title: 系统架构（agent 层）
created: 2026-11-18T01:49:51+08:00
updated: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["src/**", "scripts/**", "firmware/**"]
depends_on: []
depended_by: []
key_refs: ["K-song-clock", "K-timing-window", "K-score-accuracy", "K-scheduler-lookahead", "K-tempo-map", "K-hand-inference", "K-led-op-vocab", "K-led-playback-exclusive", "K-note-bar-lifetime", "K-auth-session", "K-upload-ownership"]
---

# 系统架构（agent 层 · 单一真源）

> 本层是事实的唯一来源；`architecture/human/` 由本层 + 决策 + 测试档案渲染，禁止手写事实。

## 1. 系统边界

| 方向 | 对方 | 方式 | 契约 |
|---|---|---|---|
| 入站 | 浏览器 | HTTP | `/api/*`（注册/登录/登出/me、prefs、scores、public library），实现见 `scripts/server/api.mjs` |
| 入站 | 浏览器 | WebSocket | `/led-proxy/{pi,esp32}` → 反代到设备 `ws://<ip>:8080`，见 `scripts/serve-dist.mjs` |
| 出站 | 电钢琴 / MIDI 键盘 | Web MIDI | 只作输入（判定用）；实现见 `src/input/MidiInput.ts` |
| 出站 | 局域网 LED 设备 | WebSocket | JSON 行协议，op 词汇见 `.claude/skills/led-strip/protocol/` |
| 出站 | ESP32-S3 | BLE GATT | `led.*` op 词汇，固件侧见 `firmware/esp32s3/src/ble_led.cpp` |
| 出站 | 无 | — | 不依赖任何第三方云服务 |

## 2. 模块清单

| module_id | 一句话职责 | 路径 | 依赖 | key |
|---|---|---|---|---|
| mod-parser | 解析 MIDI / MusicXML 成内部曲谱，推断左右手 | `src/parser/**` | — | K-hand-inference |
| mod-engine | 播放引擎：歌曲时钟、lookahead 排程、判定与计分 | `src/engine/**` | mod-parser | K-song-clock, K-timing-window, K-score-accuracy, K-scheduler-lookahead |
| mod-input | 键盘与 MIDI 输入总线，产出带时间戳的按键事件 | `src/input/**` | mod-engine | K-song-clock |
| mod-render | 下落音条与五线谱渲染 | `src/render/**` | mod-engine, mod-parser | K-note-bar-lifetime |
| mod-led | 灯带与点阵屏控制：跟随、扫描游标、配色、传输 | `src/led/**` | mod-engine, mod-render | K-led-op-vocab, K-led-playback-exclusive, K-note-bar-lifetime |
| mod-store | 全局 UI 状态与跨层共享类型 | `src/store.ts`, `src/types.ts`, `src/hand.ts`, `src/library.ts`, `src/share.ts`, `src/auth.ts` | — | — |
| mod-ui | React 界面组件 | `src/ui/**`, `src/App.tsx` | mod-store, mod-engine | — |
| mod-server | HTTP API、账号认证、SQLite 数据层 | `scripts/server/**` | — | K-auth-session, K-upload-ownership |
| mod-device | 树莓派桥与 ESP32 固件（灯带/点阵屏硬件侧） | `scripts/bt_pi/**`, `firmware/esp32s3/**` | mod-led | K-led-op-vocab |

## 3. 主数据流

### F1 加载并播放一首曲子

```
用户拖入 .mid/.mxl 或从乐库选 → mod-parser → Song(notes/bpms/measures)
                              → mod-engine 预排程 → Tone.js 发声 → mod-render 画下落音条
```

- 入口：`src/App.tsx`（文件拖拽 / `src/ui/Library.tsx`）· `src/parser/index.ts`
- 关键约束：解析出的 `time` 是**秒**且相对曲首；变速用 `TempoMap` 换算，不用固定 BPM。
- 失败模式：文件不是合法 MIDI → 解析抛错，UI 提示但不崩；变速段 → 拍网格按 `tempoMap.ts` 连续处理。

### F2 跟弹判定

```
按键 → mod-input(带硬件时间戳) → mod-engine.Clock 把时间戳映到 song 域
     → 与当前应弹的 note 比对 → Scoring 出 hit/miss/error/perfect/good → mod-store
```

- 入口：`src/engine/PlayAlong.ts` · `src/engine/Scoring.ts`
- 关键约束：**三个时间域**（perf / ctx / song）必须经 `SongClock` 统一，判定窗口按 bpm 缩放而非固定毫秒。
- 失败模式：音频上下文被挂起 → `SongClock` 退化为 logical 模式，精度下降但不崩。

### F3 灯带指引

```
song 域时间 → LedScanCursor 按 NOTE_BAR_LIFETIME_S 预扫描 → LedFollower 算像素
           → LedController → WS/BLE → 设备灯带
```

- 入口：`src/led/scanCursor.ts` · `src/led/LedFollower.ts` · `src/led/LedController.ts`
- 关键约束：**播放源的灯一律由 pre-scanner 独占**（`emit.ts` 里 `PLAYBACK_SUPPRESSED = true`）；输入源与命中脉冲另走独立通道。
- 失败模式：设备断连 → 前端静默降级为纯视觉练习，不打断弹奏。

### F4 账号与私有谱库

```
浏览器 → /api/auth/login → mod-server.auth(scrypt 校验 + 会话 token)
        → cookie(pf_session) → /api/scores(上传/列表/删除, owner 校验) → SQLite + uploads 目录
```

- 入口：`scripts/server/api.mjs`
- 关键约束：会话 token 只存 sha256；取/删谱子必须带 `user_id` 条件；上传用 raw body，元数据走 query string。
- 失败模式：后端未起 → 前端 `/api` 全 404，账号功能不可用但弹奏不受影响。

## 4. 横切关注点

| 关注点 | 做法 | 位置 | 备注 |
|---|---|---|---|
| 时间与顺序 | 三个时间域（perf / ctx / song）统一由 `SongClock` 换算；音频排程用 lookahead 提前挂到 AudioContext 时间轴 | `src/engine/Clock.ts`、`src/engine/Scheduler.ts` | 项目历史上"判定跟不准"的根因都在这里 |
| 鉴权 | scrypt 密码哈希 + 32 字节随机会话 token（库中只存 sha256）+ HttpOnly cookie | `scripts/server/auth.mjs` | 异步 scrypt，不阻塞事件循环 |
| 日志 | 后端 `console` + `.devlog/dev.out.log` / `dev.err.log`；无结构化日志系统 | `scripts/server/*.mjs` | 目前是弱项 |
| 错误处理 | 前端按"能降级就降级"处理（灯带断开、音频挂起）；后端对未登录返回 401 | `src/led/LedController.ts`、`scripts/server/api.mjs` | LED 静默失败是刻意的 |
| 配置 | 前端 localStorage 一份 + 账号 prefs 一份，登录后合并；灯带地址/亮度/配色/容差 | `src/store.ts`、`src/auth.ts` | 换设备靠账号同步 |
| 迁移 | SQLite 建表在启动时 `CREATE TABLE IF NOT EXISTS`，无版本化迁移 | `scripts/server/db.mjs` | 改表结构需手工处理老库 |
| 精度与容差 | 判定窗口按 bpm 缩放并受用户容差封顶 | `src/engine/Scoring.ts` | 用户可调 30–300ms |

## 5. 不变量总表

> 每条必须可断言（能写成测试或运行时断言）。

| # | 不变量 | 守护位置 | 验证 |
|---|---|---|---|
| INV-1 | 判定用的时间戳必须来自输入事件的硬件时间戳经 song 域换算，不得在处理时重新取时间 | mod-engine | `tests/clock.test.ts` |
| INV-2 | 同一时刻任意一个输入事件只归属一只手、只判一次 | mod-engine | `tests/input.test.ts` |
| INV-3 | 判定窗口随 bpm 变化，且永远不超过用户设定的容差上限 | mod-engine | `tests/scoring.test.ts` |
| INV-4 | 准确率 = hits / (hits + misses + errors)，打错音计入分母 | mod-engine | `tests/scoring.test.ts` |
| INV-5 | 音符发声时刻必须落在 note.time 对应的 ctx 时刻上，与主线程抖动无关 | mod-engine | `tests/lookahead.test.ts` |
| INV-6 | 速度变化段落的拍网格连续，不重置 | mod-engine | `tests/tempoMap.test.ts` |
| INV-7 | 灯带灭灯时刻 = 音条消失时刻（两侧共用同一常量） | mod-render / mod-led | `tests/led_score_vs_lights.test.ts` |
| INV-8 | 播放源的灯只由 pre-scanner 产生，不存在第二条亮灯路径 | mod-led | `tests/led_score_vs_lights.test.ts` |
| INV-9 | 发往设备的 op 必须在设备认识的词表内（裸 op 或 `led.` 前缀由固件归一） | mod-device | `tests/led_esp32_pi_parity.test.ts` |
| INV-10 | 取或删谱子必须带 owner 条件，跨用户访问返回拒绝 | mod-server | `tests/server.api.test.mjs` |
| INV-11 | 数据库里存的不是会话 token 本身 | mod-server | `tests/server.auth.test.mjs` |

## 6. key 入口

见 `key/REGISTRY.md`。人读版见 `../human/KEY.md`。

## 7. 当前阶段快照

- 最新：无（尚未冻结）
- 冻结策略：阶段收束时新建，不修改历史快照
