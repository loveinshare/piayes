---
id: D-2026120410-cloud-data-unification
kind: thread
title: 数据统一 —— 云端真源 + 本地按内容 hash 缓存（否决三条局域网直连路线）
created: 2026-12-04T10:21:00+08:00
updated: 2026-12-04T10:35:00+08:00
status: resolved
feature: cloud-truth-local-cache
links: [S-cloud-truth-local-cache-01, S-cloud-truth-local-cache-02, S-cloud-truth-local-cache-03]
author: agent
---

# D-2026120410-cloud-data-unification · 数据统一 —— 云端真源 + 本地按内容 hash 缓存

> 权威记录，append-only。

## 背景

- 这次要达成：用户要求「所有数据都保存在云端（包括新的歌曲、profile、设置），但尽量不要总是从公网读；在家时和部署服务器在同一网段」。
- 起点：2026-12-04 发布 0.1.37 时发现 `deploy/public` 落后 dev 分支两个引擎改动（`04825d6` 抢先加速、`9a0fbf6` 忽略修复），根因是两条分支的 cherry-pick 漏了 —— 用户由此提出「把数据统一放到云端」，避免再出现「换一条路打开，数据就不一样」。
- 已固定的事实（详见 `specs/cloud-truth-local-cache/spec.md` §2）：公网与局域网本来就打同一台服务器、同一个库；分叉全在浏览器按 origin 切开的 cookie 与 localStorage；谱子文件每次打开都全量重下（无 ETag）。
- 相关切片：`S-cloud-truth-local-cache-01/02/03`

---

## Round 1 · 2026-12-04T10:05 — 「在家优先走局域网」的三条路

### agent

给出三条路线（均以「客户端知道自己在不在家」为前提）：

| 选项 | 做法 | 代价 |
|---|---|---|
| B | 独立局域网主机名 `piano-lan.loveinshare.tech`（公网 A 记录指向 192.168.1.111 + DNS-01 真证书），`index.html` 内联探测后整页跳转 | cookie 要两个源共享；Safari 永远走公网；要写探测/跳转 |
| A | 同名 split-horizon DNS：`piano.loveinshare.tech` 在家解析到 192.168.1.111，111 听 443 + LE 证书 | 零代码、同源；但家里 DNS 要能覆盖，Chrome/Firefox 开 DoH 会绕过 → 静默降级；111 要有 443 |
| C | 应用内跨源数据路由：页面留在公网源，只把 `/api`、乐库、谱子文件发到局域网源 | CORS + 跨源凭据 + 探测与钉住 + LNA；JS/采样仍走隧道（agent 不推荐） |

### 用户

> 我觉着都不太优雅 能不能用md5做一些验证 大部分文件存在本地缓存 换的时候和更改的时候才从云端拉

**否决三条路线**，提出第四条：云端是真源，大文件按内容 hash 寻址存本地缓存，hash 没变就不碰网络。

### agent

采纳，并指出一个决定路线的技术事实：浏览器原生 `crypto.subtle.digest` **没有 MD5**（只有 SHA-1 / SHA-256 / SHA-384 / SHA-512），用 md5 得自己实现一份；hash 只做缓存键 + 完整性校验、不做安全用途，所以改用 sha256（零依赖）。用户未反对。

同时确认这条路把「在家/在外」降级成只影响**第一次**下载：不做 DNS、不做 LNA、不做 CORS、不做第二个主机名。

---

## Round 2 · 2026-12-04T10:18 — 四个取舍

### agent

| 问 | 选项 |
|---|---|
| 不登录时能不能用 | 必须登录才能用 / 不登录也能用（数据先留本地，登录后以云端为准）/ 不登录只能用公共乐库 |
| 拖进浏览器的本地文件 | 自动上传到「我的谱子」/ 弹窗问一次 / 保持现状（不上传） |
| 设备字段（midi 设备名、点阵屏地址与令牌、延迟补偿）跟不跟账号走 | 拆出去只留本地（顺带解决 `ledScreenToken` 随 `db:backup` 进 git）/ 继续跟账号走 |
| 公共乐库的真源 | 搬到数据目录（`DATA_DIR`，manifest 由服务端合并生成，111 工作树不再变脏）/ 保持现状（写 git 工作树） |

### 用户

- 登录：**必须登录才能用**
- 本地文件：**自动上传到「我的谱子」**
- 设备字段：**继续跟账号走**
- 公共乐库：**搬到数据目录**

---

## 最终结论

1. **不做局域网 / 公网双路路由。** 云端（111 这台机器）是唯一真源；大文件按 sha256 寻址存本地缓存，hash 未变不产生网络请求。「在家/在外」只影响第一次下载。
2. **hash 用 sha256**（WebCrypto 原生支持；md5 需自实现）。hash 承担两个职责：缓存键 + 下载后的完整性校验。
3. **必须登录才能用** —— 前端未登录只渲染登录界面；服务端 `/library/*` 与 `/api/scores/*` 要求会话。
4. **个人数据以云端为准**：profile 切曲时云端有记录就整份替换（修掉「取消忽略 / 删段落复活」），云端无记录才推本地；prefs 同理。合并不再反向覆盖云端。
5. **拖进浏览器的文件自动上传到「我的谱子」**，profile 键从 `file:<名>:<字节数>` 迁到 `mine:u-<id>`；服务端按内容 hash 去重，同一份文件不存两遍。
6. **设备字段继续跟账号走**（用户决定）。已知代价：`ledScreenToken` 仍会随 `db:backup` 进 git 快照 —— 即 `ambiguities.md` A-003，用户此前已决定推迟。
7. **公共乐库真源搬到 `DATA_DIR/public-library/`**，git 里只留策展清单，manifest 由服务端合并生成；`db:backup` 的快照范围要跟着扩到 `public-library/`。当前没有管理员上传条目（7 个分组 27 条全是策展），无需迁移历史数据。
8. 顺带补 HTTP 层：`sendFile` / `getScoreFile` 支持 `ETag` + `If-None-Match` → 304。

## 遗留

- **开放注册要不要关**（`POST /api/auth/register` 现在任何人可注册；叠加 `ambiguities.md` A-007 ② 的 `ensureAdminUser` fail-open 提权）→ 登记为 `ambiguities.md` **A-008**，状态 `open`，待用户拍板。
- 设备字段进 git 快照（A-003）—— 维持 `deferred`。
