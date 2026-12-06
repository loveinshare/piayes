---
id: mod-parser
kind: arch
title: 解析层
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["src/parser/**"]
depends_on: []
depended_by: ["mod-engine", "mod-render"]
key_refs: ["K-hand-inference"]
---

# 解析层

## 职责

- 把 MIDI / MusicXML（`.mid` / `.mxl`）解析成内部曲谱模型 `Song`。
- 在没有显式手别信息时推断左右手。

## 不负责

- 不播放、不渲染、不做判定。
- 不改写音符时间 —— 时间换算交给 `TempoMap`。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 解析 MIDI | 函数 | `ArrayBuffer` | `Song`（notes / bpms / measures / tracks） | 非法文件 → 抛错，调用方转用户提示 |
| 解析 MusicXML | 函数 | XML 文本 | `Song` | 同上 |
| 解析 MXL | 函数 | zip（`.mxl`） | `Song` | 同上 |
| 推断左右手 | 函数 | `Song` | 每音符的 `hand` + `method` | 单 track 靠声部聚类，复杂谱子会误判 |

详见 `architecture/agent/ARCHITECTURE.md` §3 F1。

## 内部结构

| 文件 | 职责 |
|---|---|
| `src/parser/index.ts` | 对外入口，按类型分派 |
| `src/parser/parseMidi.ts` | MIDI 文件解析 |
| `src/parser/parseXml.ts` / `parseMxl.ts` | MusicXML / 压缩 MusicXML |
| `src/parser/inferHands.ts` | 左右手推断（声部聚类 + 自适应旋律下限） |

## 数据与状态

- 持久化：无（解析结果是内存对象）。
- 生命周期：每次加载文件重新解析；结果由 `mod-store` 持有。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| 文件不是合法 MIDI | 解析抛错 | 加载失败 | UI 提示，不崩 |
| 单 track 谱子左右手推断错 | 手别标反 | 判定与灯带指错手 | 用户可在界面手动切换；已知限制记入 `human/KNOWN-ISSUES.md` |
| 变速段被当成固定 BPM | 拍线错位 | 小节线与节拍器跑偏 | 用 `mod-engine` 的 `TempoMap` 而非 `bpms[0].bpm` |

## 不变量

- INV-6：速度变化段落的拍网格连续，不重置（守护：`src/util/tempoMap.ts`，验证：`tests/tempoMap.test.ts`）。

## 已知限制

- 单 track 的左右手推断是启发式，无法覆盖所有体裁；Op.9 No.2 这类前段只有左手琶音的曲子需要专门规则。
- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
