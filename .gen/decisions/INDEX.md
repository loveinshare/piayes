---
id: decisions-index
kind: state
title: 决策看板
created: 2026-11-18T01:49:51+08:00
updated: 2026-12-04T10:35:00+08:00
status: open
---

# 决策看板

> 工具可读的权威索引。正文在多轮线程 `D-*/thread.md`，这里只放状态。
> 每次状态、轮次、未关闭项变化时更新；`implement` 的闸门读这张表。

| decision_id | 状态 | 轮次 | 一句话 | 未关闭项 | 关联 feature | 最近更新 |
|---|---|---|---|---|---|---|
| D-2026112002-lead-mode-accel | resolved | 1 | 抢先模式加速的倍率手感: 抢在前头就追你 / 只有双手加速 / 上限 2× | 0 项 | lead-mode-acceleration | 2026112002 |
| D-2026112700-code-review-triage | resolved | 1 | 评审出的 82 条独立问题里，12 个切片按此顺序做、5 项推迟 | 0 项（推迟 5 项已入 ambiguities A-002~A-007） | code-review | 2026112700 |
| D-2026120410-cloud-data-unification | resolved | 1 | 数据统一: 不做局域网直连（用户否决三条路）, 云端真源 + 大文件按 sha256 寻址缓存; 必须登录; 本地文件自动上传; 设备字段继续跟账号; 公共乐库搬数据目录 | 0 项（开放注册是否关闭 = ambiguities A-008, 待拍板） | cloud-truth-local-cache | 2026120410 |

## 状态图例

- `open`：进行中，**阻塞实现**
- `resolved`：全部项关闭，有最终结论段
- `blocked`：等待外部信息（写明解锁条件）
- `superseded`：被更新决策取代（链到新 ID）
- `waived`：用户明确要求"按默认行为执行"，风险已登记

## 未关闭项速查

| decision_id | 未关闭项 | 卡在哪 | 下一步 |
|---|---|---|---|
| — | — | — | — |

> 推迟项（用户 2026-11-27 明确说「先不管」）不在这里 —— 它们不是「未关闭的决策」，而是**已决定推迟的事项**，
> 风险与解锁条件登记在 `workflow/state/ambiguities.md`（A-002 ~ A-007）。
