---
id: F-lead-mode-acceleration
kind: spec
title: 抢先模式加速 规格
created: 2026-11-20T02:18:00+08:00
updated: 2026-11-20T02:30:00+08:00
status: active
links: [S-lead-mode-acceleration-01]
author: both
---

# 抢先模式加速 规格

## 1. 问题

抢先模式 (Wait + 「弹对了才推进」) 下, 玩家抢在播放头前面把音弹完时, **画面不会加速** —— 电脑 UI 的下落音符和 LED 面板都按原速下落, 玩家得自己等播放头爬过去。

用户 2026-11-19 原话: 「检查一下抢先模式 有没有谈完当前的就加速 我发现是没有的（电脑ui以及led屏幕显示）」。

用户更早的原始需求 (见 `docs/spec-2026-10-20-code-audit.md` §R23): 「如果左右手的都超前了 那 ui 也加速下落 不要太生硬做一个加速动画」。

## 2. 现状与证据

| # | 结论 | 可信度 | 证据 (路径:行 / 命令 / 输出摘要) |
|---|---|---|---|
| 1 | 抢先模式的倍率被硬写成 1 —— 加速是**被删掉的功能**, 不是 bug | 事实 | `src/engine/Player.ts:858-860`: 「抢先模式倍率恒为 1 (2026-11-10: 恢复冻结 → 冻住了就没法加速; 2026-11-08 的「UI 跟着玩家速度走」那一路整个作废)」+ `this.clock.setRate(1)` |
| 2 | 那套加速代码在 2026-11-10 被整段删除 | 事实 | `git show 051a03e --stat` → 删除 `onLeadHit` / `updateLeadRate` / `leadHitAnchor` / `leadRate` / `leadRateTarget` / `leadWall`; 老实现完整可查 `git show 2939af0:src/engine/Player.ts` (`:1369` `onLeadHit`, `:1395` `updateLeadRate`) |
| 3 | 删除原因: 修冻结时把加速当连带品一起废了 —— 当时认为两者互斥 | 事实 | `docs/spec-2026-10-20-code-audit.md:1854` 与 `:1882` 的取舍记录 |
| 4 | **冻结与加速并不真冲突**: 冻结期间歌曲时间不推进, 倍率只影响「播放头赶路」那一段 | 事实 | `Player.ts:852` `if (this.frozen) this.clock.anchor(this.currentTime)`; `freezeAt()` 把 `currentTime` 钉在待弹组的精确谱面时间上; `leadFreezeTarget()` 返回最早那个待弹组的时间 |
| 5 | 倍率载体 (SongClock.rate) 一直都在, 且跟用户倍速 speed 相乘 | 事实 | `src/engine/Clock.ts:43-47` / `:109-120` (`setRate` 夹取 [0.25,4], 按当前位置重锚 → 变速不跳变) / `:126` `songTime()` 里 `speed * rate` |
| 6 | 电脑 UI 与 LED 面板吃的是**同一个**歌曲时间 → 改时钟一处, 两端自动一起变快, 渲染层不用动 | 事实 | `src/App.tsx:548` (UI) 与 `src/App.tsx:859` (面板) 都调 `renderTime(player, st.currentTime)` (`src/render/timeSource.ts`); UI 几何 `src/render/FallingNotes.tsx` `y = hitLineY − dt*pps`; 面板几何 `src/led/screen/ScreenRenderer.ts` `y = hitY − dt*pps` |
| 7 | 「超前」可以被干净地量出来: 弹完一组时, 播放头还没到该组的谱面时间 = 超前 | 事实 | 抢先模式的冻结点 = 待弹组的**精确**谱面时间 (`leadFreezeTarget()`); 按点弹 → 弹完时 `currentTime == groupTime` → 超前量 0; 抢着弹 → `currentTime < groupTime` → 差值即超前量 |
| 8 | 现有测试把「倍率恒为 1」写死了 —— 要改行为就得改这条测试 | 事实 | `tests/lead_mode.test.ts:475-488`「倍率恒为 1 (冻住了没法加速 —— 玩家弹得再快也不加速)」; `:544-550`「单手模式倍率恒为 1 (伴奏不被加速)」(这条要保留) |
| 9 | 双手练习时所有音符静音 → 倍率变化不会造成可听的错位 | 事实 | `src/engine/Player.ts:106` `routeFor`: `if (practiceHand === 'both') return 'silent'` |
| 10 | 节拍器会跟着倍率变快 (拍点间距 = 谱面间距/(speed×rate)) | 事实 | `Clock.ts:159-162` `toCtxTime()` 除以 `(speed * rate)`; 节拍器按它排程 |
| 11 | 硬件 (树莓派面板) 上没法自动验证画面快慢 | 未知 | 面板推帧在浏览器侧 (`src/led/screen/ScreenController.ts`), 只能人工看 |

## 3. 目标与非目标

**目标**

- 抢先模式 (双手) 下, 玩家抢拍时播放头加速追他, 上限 2×, 且加速是渐变的 (不生硬)。
- 玩家跟得上 (按谱面弹) 时倍率回到 1× —— 曲子不会越弹越快。
- 电脑 UI 与 LED 面板**同时**变快 (两端共用同一个歌曲时间, 天然一致)。

**非目标**

- 单手模式不加倍率 (伴奏必须保持原速)。
- 不做「落后就放慢」 (老实现的下限是 0.5×; 用户要的是「跟得上就回原速」, 不是「落后就等你」)。
- 不改渲染层 (UI / 面板) 一行代码 —— 它们吃歌曲时间, 倍率一改自动跟着变。
- 不做 UI 开关 —— 倍率是抢先模式的内在行为。
- 不动 `SongClock` 的 rate 夹取范围与 speed 的关系。

## 4. 用户可见行为

- 当玩家在抢先模式 (双手) 下抢在播放头前面弹完一组音时, 播放头加速赶路, 用户看到电脑 UI 与 LED 面板上的音符**同时**加快下落。
- 当玩家按谱面弹 (跟得上) 时, 倍率平滑回落到原速, 曲子不会越弹越快。
- 当玩家切到单手模式时, 伴奏与画面保持原速 (倍率恒 1×)。
- 加速时, 抢先模式**不会跳过任何音** —— 冻结点仍是待弹组的精确谱面时间。

## 5. 验收标准

| # | 标准 (可判定) | verify (命令 / 观察点) | 状态 |
|---|---|---|---|
| AC-1 | 双手抢先模式下, 玩家在播放头到达该组之前弹完该组后, `clock.getRate()` 在 0.5s 内升到 > 1.05 | `npx vitest run tests/lead_mode.test.ts` | done |
| AC-2 | 倍率任何时候 ≤ 2 | 同上 (用例「倍率有上限」) | done |
| AC-3 | 玩家按谱面弹 (gap=0) 后, 倍率在 2s 内回落到 1±0.05 | 同上 (用例「跟得上 → 回原速」) | done |
| AC-4 | 同一组 (和弦 / 双手同刻) 只记一次加速, 不把倍率打回 1× | 同上 (用例「和弦只记一次」) | done |
| AC-5 | 抢拍后播放头仍冻在待弹组的精确谱面时间 (误差 < 1ms) | 同上 (用例「冻结点不被倍率带偏」) | done |
| AC-6 | 单手模式倍率恒为 1× | `npx vitest run tests/lead_mode.test.ts` (现有 `:544-550` 用例保留) | done |
| AC-7 | 电脑 UI 与 LED 面板用同一个 `t` → 倍率一变两端同步变快 | 人工 (浏览器 + 面板), 标 `unknown` 等用户确认 | unknown |
| AC-8 | 类型检查与全量单测通过; `.gen` lint 无 error | `npx tsc --noEmit` / `npx vitest run` / `node .gen/scripts/gen.mjs lint` | done |

## 6. 约束

- 技术: TypeScript + React; 歌曲时钟是 `SongClock` (音频时钟为主, 逻辑时钟为退路); 渲染层只认歌曲时间。
- 组织: 不重启树莓派; 改文件前先备份 (树莓派侧); 改动只碰 `src/engine/Player.ts` + 测试 + 文档 + `.gen/` 过程文件。
- 合规: 无数据迁移, 无 key 变更, 无对外契约变更。

## 7. 风险

| 风险 | 影响 | 概率 | 触发条件 | 可观测信号 |
|---|---|---|---|---|
| 倍率项自指 → 倍率永远回不到 1× (老 2026-11-08 公式的坑) | 曲子越弹越快 | 高 | 用 `tempo + 0.5·gap` 且 tempo 不除 rate | AC-3 失败 |
| 倍率项变成高增益反馈 → 倍率来回抽 | 下落速度一顿一顿 | 中 | 加法项 + tempo 除 rate | 单测里倍率在两个值之间反复 |
| 和弦/双手同刻重复记加速 → 加速在每个和弦处被抹掉 | 加速几乎不生效 | 中 | 在 `leadPress()` 里每次按键都记 | AC-4 失败 |
| 节拍器跟着加速 | 拍点变密 | 高 (必然) | 倍率 > 1 | 听感; 设计上接受 (曲子跟着玩家走) |
| 冻结点被跨过时播放头回弹一帧 | 画面抖一下 | 低 | rate=2 且一帧跨过冻结点 | rate 2 → ≤33ms → UI ≤9px / 面板 ≤0.7px; `freezeAt()` 在 `emitTick()` 之前钉回, 看不见倒退 |

## 8. 相关决策

- `D-2026112002-lead-mode-accel` —— 抢先模式加速的倍率手感 (手感 / 单手是否加速 / 上限)。

## 9. 修订说明

实质修改写 `revisions/<TS>-<slug>.md`, 本节只记一行指针:

- (暂无)
