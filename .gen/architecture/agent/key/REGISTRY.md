---
id: key-registry
kind: key
title: 关键实现登记
created: 2026-11-18T01:49:51+08:00
updated: 2026-11-18T02:10:00+08:00
status: generated
---

# 关键实现登记（REGISTRY）

> key = 错了产品就不成立、且换技术栈也不能重写的那一小段逻辑。
> **判定必须人签字**；`confirmed_by: pending` 只是候选，不享受守护。

> ⚠ 本表全部是 AI 于 2026-11-18 首次提名，**尚无人签字**。签字前 `key-check` 不会因此拦截任何人。
> 签字动作：确认级别 → 把 `confirmed_by` 改成签字人与日期 → 状态从 `candidate` 改为 `stable`。

## 登记表

| key_id | 级别 | 一句话 | 位置 | 不变量 | 验证方式 | 版本 | 状态 | confirmed_by |
|---|---|---|---|---|---|---|---|---|
| K-song-clock | critical | 歌曲时钟：把输入硬件时间戳映射到歌曲时间域 | `src/engine/Clock.ts:37-227` | 判定用的时间戳必须来自事件自带时间戳经 song 域换算，不得在处理时重新取时间 | `tests/clock.test.ts` | v1.0.0 | candidate | pending |
| K-timing-window | critical | 判定窗口按 bpm 缩放并受用户容差封顶 | `src/engine/Scoring.ts:77-86` | 窗口随速度变化，且永远不超过用户设定的容差上限 | `tests/scoring.test.ts` | v1.0.0 | candidate | pending |
| K-score-accuracy | critical | 准确率口径：hits / (hits + misses + errors) | `src/engine/Scoring.ts:38-44` | 打错音计入分母；空成绩返回 100 | `tests/scoring.test.ts` | v1.0.0 | candidate | pending |
| K-led-op-vocab | critical | 设备 op 词表的两层结构（前端裸 op / 固件内部 `led.` 前缀）与像素字段差异（`i` 与 `index` 互通） | `firmware/esp32s3/src/ble_led.cpp:489-742` | 发往设备的 op 必须在设备认识的词表内（裸 op 由固件补 `led.` 前缀） | `tests/led_esp32_pi_parity.test.ts` | v1.0.0 | candidate | pending |
| K-auth-session | critical | 会话：scrypt 密码哈希 + 随机会话 token（库中只存 sha256） | `scripts/server/auth.mjs:82-205` | 数据库里存的不是会话 token 本身；密码不存明文不写日志 | `tests/server.auth.test.mjs` | v1.0.0 | candidate | pending |
| K-upload-ownership | critical | 谱子存取必须带 owner 条件 | `scripts/server/api.mjs:530-580` | 取或删谱子必须带 owner 条件，跨用户访问一律拒绝 | `tests/server.api.test.mjs` | v1.0.0 | candidate | pending |
| K-scheduler-lookahead | high | lookahead 排程：音符提前挂到 AudioContext 时间轴 | `src/engine/Scheduler.ts:16-49` | 音符发声时刻落在 note.time 对应的 ctx 时刻上，与主线程抖动无关 | `tests/lookahead.test.ts` | v1.0.0 | candidate | pending |
| K-hand-inference | high | 左右手推断：单 track 靠声部聚类 + 自适应旋律下限 | `src/parser/inferHands.ts:99-338` | 同一份输入的左右手判定结果稳定可复现 | `tests/inferHands.test.ts` | v1.0.0 | candidate | pending |
| K-tempo-map | high | 分段速度表：变速不打断拍网格 | `src/util/tempoMap.ts:37-311` | 速度变化段落的拍网格连续，不重置 | `tests/tempoMap.test.ts` | v1.0.0 | candidate | pending |
| K-led-playback-exclusive | high | 播放源的灯由 pre-scanner 独占，播放层不再直发 | `src/led/emit.ts:50-66` | 播放源的灯只由 pre-scanner 产生，不存在第二条亮灯路径 | `tests/led_score_vs_lights.test.ts` | v1.0.0 | candidate | pending |
| K-note-bar-lifetime | normal | 画面音条寿命常量：渲染与灯带共用 | `src/types.ts:15` | 灯带灭灯时刻 = 音条消失时刻 | `tests/led_score_vs_lights.test.ts` | v1.0.0 | candidate | pending |

## 级别判据（影响 × 不可逆）

| 级别 | 判据 | 要求 |
|---|---|---|
| critical | 高 × 不可逆 | 决策 + 人评审 + 双人确认 + 快照 + 回归基准数据 |
| high | 高 × 可逆 或 中 × 不可逆 | 决策 + 人确认 + 回归测试 + CHANGELOG |
| normal | 其余 | 登记 + 测试 + CHANGELOG |

## 落选清单（重要，防止反复提名）

| 候选 | 为什么不算 key | 日期 |
|---|---|---|
| 整个 `src/auth.ts`（前端登录态） | 前端只是调用 `/api`，判定的真源在后端 session | 2026111801 |
| 整个 `src/led/` 模块 | 粒度过粗；已拆为 op 词表、播放源独占、音条寿命三条 | 2026111801 |
| `src/render/FallingNotes.tsx` 渲染细节 | 改坏了只是不好看，不影响判定与数据 | 2026111801 |
| `src/editor/` 谱面编辑器 | 独立工具链，出错不影响练习主流程 | 2026111801 |
| `scripts/server/db.mjs` 建表语句 | 表结构简单且无版本化迁移，坏了可以从 SQLite 文件重来 | 2026111801 |
| `src/led/schemes.ts` 配色方案 | 纯表现层，可随时换 | 2026111801 |

## 数量约束

当前 key 数：`11`（建议 ≤15；超了必须合并或降级并说明理由）
