---
id: state-done-criteria
kind: state
title: 完成定义
created: 2026-11-18T01:49:51+08:00
updated: 2026-11-19T00:30:00+08:00
status: generated
---

# 本项目的"做完"

> 这是项目级的判据，不是切片级的。切片级验收在 `spec.md`。

## 功能完成

- [ ] 所有 P0 验收标准有 `pass` 证据（命令 + 输出摘要 + 时间）
- [ ] 关键失败路径有明确行为：灯带断连、音频上下文被挂起、后端 404 三条降级路径都有 UI 表现
- [ ] 边界已验证：空乐谱 / 超大文件 / 后端并发请求 / 未登录访问他人谱子
- [ ] 已知限制写入 `architecture/human/KNOWN-ISSUES.md`

## 质量

- [ ] `npm test`（vitest）与 `npm run typecheck` 全绿
- [ ] `npm run build` 通过（先 `tsc -b` 再 `vite build`）
- [ ] 改了 key 的位置时，对应不变量有用例守住（见 `REGISTRY.md`）
- [ ] 无 `flaky` 未处理项；`unknown` 项全部列出并有人签字接受
- [ ] 每次跑过测试都在 `tests/LEDGER.md` 留一行

## 可运维

- [ ] `README.md` 的启动说明可用：新人 30 分钟内能跑起 `npm ci && npm run dev:all`
- [ ] 后端有可读的错误输出；`npm run db:backup` 可用
- [ ] 灯带端到端在矩阵里登记过的硬件环境验过（树莓派 / ESP32 各一次）

## 可理解

- [ ] `architecture/human/ARCHITECTURE.md` 你读完能讲给别人听
- [ ] 每个 key 在 `human/KEY.md` 有真实例子
- [ ] 无未处理的 `@note` 批注
- [x] op 词表这类"最容易搞混"的知识点，在 `.claude/skills/led-strip/` 里说的路径与文件真实存在（2026-11-19 逐条核过：技能里提到的仓库内路径全部存在；已删的 `BleTransport.ts` / `BackendTransport.ts` 等只出现在"已删除"清单里）

## 流程

- [ ] 所有相关决策 `resolved`（或 `waived` 并已记风险）
- [ ] 最近一份阶段报告存在且为 `final`
- [ ] `tests/LEDGER.md` 跨月已分卷
- [ ] `node .gen/scripts/gen.mjs lint` 无 error
