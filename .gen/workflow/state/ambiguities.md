---
id: state-ambiguities
kind: state
title: 未解疑问
created: 2026-11-18T01:49:51+08:00
updated: 2026-12-04T10:35:00+08:00
status: open
---

# 未解疑问（append-only）

> 所有"我还不确定"的地方都进这里，即使它当前不阻塞。
> 阻塞实现的疑问必须升级为 `decision-page`，不能只躺在这里。

| 编号 | 疑问 | 影响 | 状态 | 处理方式 | 关联 |
|---|---|---|---|---|---|
| A-001 | MusicXML 的 `<voice>` 被完全忽略 —— 同一 part 里的多个声部被拍平成一条单音线，且 `<divisions>` 原本取整份文档第一个（异构文件后面的 part 时间轴整体错位） | 多声部 MusicXML 渲染结果不可预期；时值反查会跨声部取值 | deferred | **用户 2026-11-27 决定**：`<divisions>` 已在 `S-fix-musicxml-01` 里顺带修；`<voice>` 需要扩数据模型（`SongNote` 加可选 `voice` 字段或按 voice 分 track）= **L3 契约变更**，要另开决策页。**到期条件**：用户要导入多声部 MusicXML 时 | `D-2026112700-code-review-triage` R5 |
| A-002 | 点阵屏的设备令牌链是 **fail-open**（`matrix_server.py:94` `REQUIRE_TOKEN` 默认 false，`led-matrix.service` 没设 `LED_REQUIRE_TOKEN=1` → 令牌文件不在就匿名放行）；同时 UI hint 写「留空 = 不带令牌」，而 Pi 在令牌文件存在时强制 auth → 前端留空就不发 auth → 每 2 秒重连且只显示「连接断开」，**令牌错与网络故障在 UI 上无法区分** | 点阵屏可能连不上且用户看不出原因；公网可匿名推帧 | deferred | **用户 2026-11-27 明确说「先不管令牌」**（决策 R2）。**到期条件**：用户要改点阵屏的连接诊断，或要理清 `led_token` 文件归属时。届时开决策页 | `D-2026112700-code-review-triage` R2 |
| A-003 | 进 git 的备份产物包含敏感数据 —— `.gitignore:51` 的 `!server-data/**` 否定规则排在 `*.mid`/`*.mxl` 之后 → `server-data/uploads/`（**用户私有谱子原文件**）没被忽略；被跟踪的 `server-data/piano-follow.db` **已含** `loveinshare` 用户名 + `scrypt$…` 密码哈希；新加的**点阵屏设备令牌**经 `/api/prefs` 落库 → 下次 `db-backup` 快照 → 进受控 DB | 违反 R7 与「私有谱子只存本机」边界；`git add -A` 就会带进去 | deferred | **用户 2026-11-27 明确说「先不管」**（决策 R6）。**到期条件**：用户要整理仓库隐私边界时。届时开决策页 | `D-2026112700-code-review-triage` R6 |
| A-004 | 治理闸门有两个已知红灯 —— ① `node .gen/scripts/gen.mjs test` 在 Windows 上必挂（仓库无 `.gitattributes` + `core.autocrlf=true` → 模板落盘 CRLF → `gen.test.mjs:268` 正则写死 `\n`）；② `gen.mjs:1836` 的 `code = r.status || 0` 让 spawn 失败/被信号杀死时报「成功」。另：CI 只跑 4 步 npm 流程，`.gen/templates/ci/gen-lint.yml` 现成模板**从未安装**，Python 88 例零 CI 覆盖 | 唯一的工具链自测闸门在 Windows 上长期红且没人知道；闸门可以在根本没执行时显示绿色 | deferred | **用户 2026-11-27 明确说「先不管」**（决策 R7）。**到期条件**：用户要把治理规则接进 CI 时。**注意顺序**：必须先修 ① 再把 `gen.mjs test` 接进 CI，否则 CI 立刻红 | `D-2026112700-code-review-triage` R7 |
| A-005 | 判定口径存在分叉 —— `Scoring.ts:62-86` 的注释写「perfect/good 由 hit 派生」，但 `PlayAlong.ts:162-176` 的 `hitWindow()` 看用户容差、`perfectWindow()`/`goodWindow()` **不看**；且 `Scoring.ts:82` 的语义（容差只能收紧）与同文件注释（更宽松以用户为准）自相矛盾 | 用户把容差自定义成 500ms 时，「命中」放宽 10 倍而「perfect」一点没放宽 → 成绩单变成「命中了但一个 perfect 都没有」；两处口径分叉会持续误导后续维护者 | deferred | **用户 2026-11-27 明确说「先不管」**（决策 R8）。落在 `K-timing-window`（critical，判定口径唯一真源），**任何改动都必须开决策页**且只落在 `Scoring.ts` 一处。**到期条件**：用户想改成绩单口径时 | `D-2026112700-code-review-triage` R8 |
| A-006 | 前端 60fps 路径的性能项没做 —— `FallingNotes.tsx:631` 每帧重建 TempoMap（bpms=1946 → 每帧 O(n log n) sort + 23 万对象/秒，同文件 `beatPointsOf` 已有 WeakMap 缓存）；`App.tsx:87` 订阅 `currentTime` → 10Hz 全树重渲染且全仓无一个 `React.memo`，5 个弹窗常驻挂载；`Player.getWaitTarget()`/`syncLead()`/`PlayAlong.update()` 三处每帧 O(N) 扫描；`ScoreEditor` 拖动 O(n) 全量重绘 | 播放时的主线程占用；长曲 + 抢先/wait 模式下更明显 | deferred | **用户 2026-11-27 只选了「点阵屏那条链」**（决策 R9）。**到期条件**：用户感到播放卡顿时。届时可与 `S-refactor-leadcursor-01` 合批 | `D-2026112700-code-review-triage` R9 |
| A-007 | 服务端安全 7 条 —— ① `_archive` 屏蔽可被 `%5f` 绕过（`handler.mjs:139` 判未解码路径，`:52` 才 decode，已实测复现）；② `ensureAdminUser` fail-open 提权（`auth.mjs:207-215` 无条件把同名 `loveinshare` 提成管理员 + 注册接口开放 → 抢注后下次重启即管理员）；③ 登录限流只按 IP（换 IP 即无限撞库，且 `clientIp` 正确性绑死在仓库里看不到的 nginx `X-Forwarded-For` 配置）；④ 开放注册 + 每账号 1GB 配额 → 单 IP 一天 20GB 与活库同盘；⑤ chunked 上传绕过配额预检；⑥ `/api/score-profile` 无限流；⑦ WSS 反代 `pending` 无上限 + `maxPayload` 默认 100MiB → 设备离线时打死单进程 | ② 是唯一通向**提权**的洞（= 公共乐库写权限 + 删谱权限）；④ 可致 API 全挂；⑦ 可致静态站 + API + WSS 同时下线 | deferred | **用户 2026-11-27 明确说「先不管」**（决策 R14）。**推迟期间的约束**：不得新增任何能碰 `users` 表的改动；建议在生产 nginx 上确认 `X-Forwarded-For` 的配置。**到期条件**：用户要收口公网面时 | `D-2026112700-code-review-triage` R14 |
| A-008 | 「必须登录才能用」上线后，**开放注册要不要关** —— `POST /api/auth/register`（`api.mjs:299,873`）现在任何人可注册；叠加 A-007 ② 的 `ensureAdminUser` fail-open（抢注 `loveinshare` 后下次重启即管理员） | 站点公网可达时，陌生人能注册并使用全部功能；与 A-007 ② 叠加可提权 | resolved | **2026-12-05 agent 代决（用户指令:「若中途需要做选择, 按最合理的默认方案直接决定」）**：**默认关** —— 加 `REGISTRATION_OPEN` 环境变量, 默认不设（=关）, 要开设 `REGISTRATION_OPEN=1`。理由: 「必须登录才能用」之后注册口成了站点唯一入口; 开着的话陌生人可注册使用全部功能（每账号 1GB 配额）且能抢注 `loveinshare` 叠加 A-007 ② 提权。管理员账号走 `ADMIN_PASSWORD` + `ensureAdminUser`, 不受影响。**到期条件**: 用户要给家人/同事开账号时 —— 在 systemd 单元加 `Environment="REGISTRATION_OPEN=1"` 重启即可 | `D-2026120410-cloud-data-unification` 遗留；`S-cloud-truth-local-cache-03` 已实现 |
> 本表初始为空（表头下不放假数据）。**有疑问就追加一行**，不要把示例留在表里。
> 示例（**不是数据**，仅供格式参考；放在代码块里以免被当成真实疑问）：

```text
| A-001 | 用户说的"实时"是 ≤1s 还是 ≤1min | 决定用轮询还是推送 | open | 建议开决策 | S-xxx-01 |
| A-002 | 生产 Node 版本 | 影响可选语法 | resolved | 读 CI 配置确认为 22 | — |
```

## 状态

- `open`：未解决
- `resolved`：已确认（写清依据）
- `deferred`：故意推迟（写清何时必须解决）
- `promoted`：已升级为决策 `D-...`

## 规则

1. 每条必须有"处理方式"：直接问 / 开决策 / 读代码确认 / 推迟并记条件。
2. `deferred` 必须写"到期条件"（如"上生产前必须解决"）。
3. 解决后不要删行，改状态并补依据。
