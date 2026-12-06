---
id: F-cloud-truth-local-cache
kind: spec
title: 云端真源 + 本地按内容 hash 缓存 规格
created: 2026-12-04T10:21:00+08:00
updated: 2026-12-05T11:05:00+08:00
status: active
links: [S-cloud-truth-local-cache-01, S-cloud-truth-local-cache-02, S-cloud-truth-local-cache-03]
author: both
---

# 云端真源 + 本地按内容 hash 缓存 规格

## 1. 问题

用户 2026-12-04 原话：「我希望现在所有数据都保存在云端 包括新的歌曲 profile 设置之类的 但是尽量也不要总是从公网的读 实际上我在家通常和部署服务器都在一个网段上」。

对 agent 给的三条「在家走局域网」的路（独立局域网主机名 + 启动跳转 / 同名 split-horizon DNS / 应用内跨源路由），用户评价：「我觉着都不太优雅 能不能用md5做一些验证 大部分文件存在本地缓存 换的时候和更改的时候才从云端拉」。

现状是：公网与局域网本来就打同一台服务器、同一个库，分叉全在浏览器按 origin 切开的 cookie 与 localStorage；并且谱子文件**每次打开都全量重下**（`/library/*` 发 `no-cache`，而 `sendFile` 没有 ETag）。

## 2. 现状与证据

| # | 结论 | 可信度 | 证据（路径:行 / 命令 / 输出摘要） |
|---|---|---|---|
| 1 | 公网与局域网是同一台服务器、同一个库 —— 「云端」= 111 这台机器 | 事实 | `scripts/serve-dist.mjs:47-55`（HOST/PORT/DATA_DIR）、`:210-231`（HTTPS 8130 + HTTP 8131 两个监听）；`~/.config/systemd/user/piano-follow.service` |
| 2 | session cookie 是 host-only，两个 origin 各自登录 | 事实 | `scripts/server/auth.mjs:253`（`Path=/; HttpOnly; SameSite=Lax`，无 `Domain`） |
| 3 | prefs / profiles 的本地副本按 origin 切开 | 事实 | `src/store.ts:578`（`piayes.prefs.v1`）、`src/scoreProfile.ts:26`（`piayes.scoreProfiles.v1`） |
| 4 | 没登录只写本地，永远上不了云 | 事实 | `src/store.ts:826`、`src/scoreProfile.ts:249,283` |
| 5 | profile 合并是**并集** → 在一台设备上取消忽略 / 删练习段落，另一台一拉就复活 | 事实 | `src/store.ts:1253-1257`、`src/scoreProfile.ts:146-158` |
| 6 | prefs 合并是「账号那份覆盖本地」→ 离线时改的东西会被账号上那份旧的盖回 | 事实 | `src/store.ts:855` |
| 7 | 谱子文件没有 ETag：`/library/*` 是 `no-cache`、私有谱子是 `private, max-age=0`，且 `sendFile` 不看 `If-None-Match` → 每次都是完整 200 | 事实 | `scripts/server/handler.mjs:64-84,115-127,161`、`scripts/server/api.mjs:673-712` |
| 8 | 拖进浏览器的文件不上传，profile 键是 `file:<文件名>:<字节数>` | 事实 | `src/scoreProfile.ts:185`、`src/ui/FilePicker.tsx:32-37`（本地文件只有这一个入口） |
| 9 | 公共乐库写 git 工作树：管理员在界面里加一首，111 的工作树就脏，`deploy.sh` 的 `git pull --ff-only` 会卡 | 事实 | `scripts/server/publicLibrary.mjs:1-11`、`scripts/deploy.sh:26-31`；2026-12-04 发月光是手工补的提交 |
| 10 | 公共乐库现在**没有**管理员上传的条目（7 个分组 27 条全是策展）→ 搬迁无需迁移历史数据 | 事实 | `public/library/manifest.json`（chopin/bach/pachelbel/beethoven/mozart/liszt/pop） |
| 11 | 注册接口开放，任何人可注册 | 事实 | `scripts/server/api.mjs:299,873`；已在 `ambiguities.md` A-007 ② 记为推迟项 |
| 12 | 浏览器原生 `crypto.subtle.digest` 没有 MD5（只有 SHA-1/SHA-256/SHA-384/SHA-512） | 事实 | WebCrypto 规范 |
| 13 | 设备字段（midi 设备名 / 点阵屏地址与令牌 / 延迟补偿）存在账号 prefs 里，会随 `db:backup` 进 git 快照 | 事实 | `src/store.ts:604-620`、`scripts/db-backup.mjs`；A-003 已记为推迟项 |

## 3. 目标与非目标

**目标**

- 个人数据（prefs / profile / 收藏 / 最近播放 / 私有谱子）以服务器为**唯一真源**；本地只做缓存，任何合并都不再反向覆盖云端
- 谱子文件按内容 hash 寻址缓存：hash 未变不产生网络请求；下载后校验 hash
- 必须登录才能用
- 拖进浏览器的文件自动上传到「我的谱子」，profile 键迁到 `mine:u-<id>`
- 公共乐库真源搬到 `DATA_DIR/public-library/`，git 里只留策展清单；manifest 由服务端合并生成
- 静态响应支持 `If-None-Match` → 304

**非目标**

- 不做局域网 / 公网双路路由（不要 split-horizon DNS、第二个主机名、跨源 API、LNA 授权）—— 用户 2026-12-04 否掉
- 不做离线可用（断网就是不能用）
- 不做多设备实时协同，只做后写胜
- 不改判定 / 引擎 / 渲染 / 点阵屏
- 不动设备字段的归属（用户 2026-12-04 决定：继续跟账号走）
- 不做 blob 缓存的容量上限 / LRU（个人自用；清单之外的条目直接清掉）

## 4. 用户可见行为

- 当未登录打开站点时，用户只看到登录 / 注册界面；乐库、谱子、设置都不加载。
- 当已登录打开站点时，页面先显示本地缓存的内容（秒开），随后以云端那份为准刷新。
- 当第二次打开同一首曲子时，用户不再等待下载（本地缓存命中，hash 未变）；换曲子同理。
- 当云端某首曲子的文件被替换时，用户下次打开乐库会自动拉到新版本（hash 变了），旧版本从本机清掉。
- 当用户拖进一个本地 MIDI / MusicXML 文件时，曲子照常打开，同时自动存进「我的谱子」；同一份文件再拖一次不会多出一条。
- 当用户在一台设备上取消忽略 / 删掉练习段落时，另一台设备上也不会再出现。
- 当用户登出时，本机缓存的私有谱子文件与个人数据缓存被清掉。
- 当管理员在界面里把曲子存进公共乐库时，111 的 git 工作树不变脏，`scripts/deploy.sh` 照常跑通。

## 5. 验收标准

| # | 标准（可判定） | verify（命令/观察点） | 状态 |
|---|---|---|---|
| AC-1 | 未登录时 `/library/*` 与 `/api/scores/*` 返回 401；前端只渲染登录界面 | `curl -i https://127.0.0.1:8130/library/manifest.json`（无 cookie）→ 401；vitest 新增用例 | pass |
| AC-2 | 清单每条带 `hash`（64 位小写 hex，sha256）；私有谱子列表每条也带 `hash` | `curl .../library/manifest.json`、`curl .../api/scores` | pass |
| AC-3 | 同一首曲子第二次加载不产生谱子文件的网络请求 | 单测（mock fetch 计数）+ 浏览器 Network 面板 | pass |
| AC-4 | 下载的字节与清单 hash 不一致时不入缓存并重试一次；仍不一致则报错 | 单测：mock 一个 hash 不符的响应 | pass |
| AC-5 | 谱子文件被替换（hash 变）后客户端拉到新版本，旧缓存条目被清掉 | 单测 + 手动替换文件 | pass |
| AC-6 | `If-None-Match` 命中返回 304 且无 body | `curl -H 'If-None-Match: "<etag>"' -i` | pass |
| AC-7 | 云端 profile 有记录时切曲以云端整份为准（取消忽略 / 删段落不复活） | 单测：本地 `{1,2}`、云端 `{1}` → 结果 `{1}` | pass |
| AC-8 | 云端无记录而本地有时，本地那份被推上云端 | 单测 | pass |
| AC-9 | prefs 登录后以云端为准；云端无记录时推本地 | 单测 | pass |
| AC-10 | 拖入文件后 `scores` 表多一行、profile 键变成 `mine:u-<id>`；同一文件再拖一次不多一行 | `tests/server.*` + 单测 | pass |
| AC-11 | 管理员存公共乐库后 `git status` 干净；`scripts/deploy.sh` 跑通 | 手动 | pass |
| AC-12 | `npm run typecheck` EXIT=0；`npm test` 全绿（基线 72 文件 / 803 用例） | 命令 | pass |
| AC-13 | `node .gen/scripts/gen.mjs lint` 通过 | 命令 | pass |

## 6. 约束

- 技术：Node 22（`node:sqlite`）；浏览器端 `caches` 与 `crypto.subtle` 只在 secure context 可用 → 非安全上下文退化成直连，不报错
- 不新增运行时依赖：服务端用 `node:crypto`，浏览器用 WebCrypto
- 上传上限仍是 50MB（`scripts/server/api.mjs:159`）
- 部署不停机：三个切片各自可独立发布
- 不改表结构：hash 一律现算 + 按 `路径|size|mtime` 记忆化（`scores` / `user_prefs` / `score_profiles` 都不动）
- 备份：`db:backup` 要把 `DATA_DIR/public-library/` 一起快照进 `server-data/`（否则管理员上传的公共曲目没有备份）

## 7. 风险

| 风险 | 影响 | 概率 | 触发条件 | 可观测信号 |
|---|---|---|---|---|
| 必须登录后线上不再能匿名试用 | 行为变化（用户已决定） | 确定 | 上线后 | 未登录只看到登录页 |
| 开放注册还在 → 任何人都能注册并使用 | 隐私 / 资源；与 A-007 ② 叠加可提权 | 中 | 站点公网可达 | `POST /api/auth/register` 200（已登记为 A-008，待拍板） |
| 本地缓存里留着旧 profile，第一次登录时推上云端 | 数据被旧副本污染 | 中 | 云端该键无记录而本地有 | 登录后 profile 与预期不符 |
| 清单接口被高频刷（hash 现算） | CPU | 低 | 恶意请求 manifest | 服务 CPU 飙高（记忆化后每文件只算一次） |
| 私有谱子缓存留在设备上 | 隐私 | 低 | 登出没清 / 设备丢失 | `caches` 里有 `/api/scores/*` |
| 公共乐库搬走后没有备份 | 数据丢失 | 中 | 忘记扩展 `db:backup` | `server-data/public-library/` 不存在 |
| 缓存条目随文件替换增长 | 磁盘 | 低 | 频繁换文件 | `caches` 体积增长（清单外条目会被清） |

## 8. 相关决策

见 `decisions.md`（只列 ID + 一句结论，不复制正文）。

## 9. 修订说明

- 2026120410：初稿
