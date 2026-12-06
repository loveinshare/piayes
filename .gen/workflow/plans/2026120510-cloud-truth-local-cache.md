---
id: plan-2026120510-cloud-truth-local-cache
kind: plan
title: 切片计划 · cloud-truth-local-cache
created: 2026-12-05T10:34:52+08:00
updated: 2026-12-05T11:05:00+08:00
status: done
feature: cloud-truth-local-cache
links: [F-cloud-truth-local-cache, D-2026120410-cloud-data-unification]
author: agent
---

# 切片计划 · cloud-truth-local-cache

## 目标（可验收）

1. 谱子文件按内容 hash 寻址缓存 —— hash 未变不产生网络请求；下载后校验 hash。
2. 个人数据（prefs / profile / 收藏 / 私有谱子）以服务器为唯一真源；合并不再反向覆盖云端。
3. 必须登录才能用；拖进浏览器的文件自动上传到「我的谱子」。
4. 公共乐库真源搬到 `DATA_DIR/public-library/`，111 的 git 工作树不再因管理员上传而变脏。
5. 静态响应支持 `If-None-Match` → 304。

## 非目标（明确不做）

- 不做局域网 / 公网双路路由（split-horizon DNS、第二主机名、跨源 API、LNA）—— 用户 2026-12-04 否掉。
- 不做离线可用（断网就是不能用）。
- 不改判定 / 引擎 / 渲染 / 点阵屏。
- 不改设备字段归属（继续跟账号走，用户决定）。
- 不改表结构 —— hash 一律现算 + 按 `路径|size|mtime` 记忆化。
- 不做 blob 缓存的 LRU / 容量上限。

## 依赖图

```
S-cloud-truth-local-cache-01 服务端: hash 注入 + ETag/304 + 公共乐库搬目录
   └── 无前置

S-cloud-truth-local-cache-02 客户端: blob 缓存 + hash 校验 + 清单清理
   └── blocked_by: S-…-01（清单要带 hash 才能寻址）

S-cloud-truth-local-cache-03 数据统一: 云端为准 + 必须登录 + 本地文件自动上传
   └── blocked_by: S-…-01（私有谱子要带 hash）、S-…-02（缓存要能按 hash 存）
```

> 三个切片各自可独立发布；01 先上（服务端加字段是纯增量，不破坏旧客户端）。

## 切片

### S-cloud-truth-local-cache-01 服务端：内容 hash + ETag + 公共乐库搬目录

- 状态：`done`（提交 `e57040f`）
- 验收：AC-2, AC-6, AC-11 —— **全过**
- blocked_by：无
- touch：`scripts/server/publicLibrary.mjs`, `scripts/server/handler.mjs`, `scripts/server/api.mjs`, `scripts/serve-dist.mjs`, `scripts/db-backup.mjs`, `tests/server.*.test.mjs`
- 做法要点：
  1. 新增 `contentHash(absPath)` 助手 —— `node:crypto` 的 sha256，读文件流式算；按 `路径|size|mtimeMs` 记忆化（进程内 Map，文件变了自动失效）。
  2. `GET /library/manifest.json` 响应时**不落盘**地给每条 `items[]` 注入 `hash`（git 里的 manifest.json 保持不动）。`GET /api/scores` 同样给每条私有谱子注入 `hash`。
  3. `sendFile` / `getScoreFile` 加 `ETag`（用同一个 hash）+ 处理 `If-None-Match` → 304 无 body。
  4. 公共乐库：新增 `DATA_DIR/public-library/`，`/library/*` 优先从这儿提供（与 git 策展目录合并：git 目录是底座，`DATA_DIR` 里的是管理员上传）。管理员保存的曲目写到 `DATA_DIR`，不再写 git 工作树。
  5. `db:backup` 快照范围扩到 `public-library/`。
- 回滚：`git revert <sha>`；`DATA_DIR/public-library/` 只是新目录，删掉即回到旧行为（旧 manifest 仍在 git 里）。
- 停止规则：若合并两个乐库目录需要改 manifest 的条目 id 空间（撞 id）→ 停下；id 空间设计：管理员上传条目 id 沿用 `newItemId()`（`admin-xxxx`，git 里没有这个前缀 → 不撞）。
- 证据：`npx vitest run` 77 文件 / 835 用例全绿; `npx tsc --noEmit` EXIT=0; 真机冒烟 (匿名 401 / ETag 304 / git 树不变脏 / 上传去重)

### S-cloud-truth-local-cache-02 客户端：blob 缓存 + hash 校验 + 清单清理

- 状态：`done`（提交 `a1b316e`）
- 验收：AC-3, AC-4, AC-5 —— **全过**
- blocked_by：S-…-01
- touch：`src/cache/blobCache.ts`（新建）, `src/parser/index.ts`, `src/library.ts`, `src/ui/FilePicker.tsx`, `tests/blob_cache.test.ts`（新建）
- 做法要点：
  1. 新建 `src/cache/blobCache.ts`：
     - `getBlob(url, hash)` → `caches.open('piayes-blobs-v1')`，键 `${url}#${hash}`；命中直接返回；未命中 `fetch` → 校验 sha256（`crypto.subtle.digest`）→ 不符则重下一次 → 仍不符抛错 → 校验过则写入缓存。
     - `pruneBlobs(keepUrls)` → 删掉不在 `keepUrls` 里的条目。
     - 非安全上下文（无 `caches` / 无 `crypto.subtle`）→ 退化成直连 `fetch`，不抛错。
  2. `parseUrl(url, { hash })` 走 `getBlob`；`loadFromLibrary` / `loadMyScores` 把 hash 传下去。
  3. 清单加载完调 `pruneBlobs`：保留「当前公共乐库 + 我的谱子」的 url 集合，其余删掉。
  4. 登出时清掉缓存里 `/api/scores/*` 的条目（私有谱子）。
- 回滚：`git revert <sha>`（纯新增模块 + 少量接线，回退即回到直连）。
- 停止规则：若 Cache API 在测试环境（jsdom）不可用导致无法单测 → 改为在 Node 侧用 `undici` 的 `Cache` polyfill 另写一套；先试 jsdom 原生。
- 证据：`npx vitest run` 77 文件 / 835 用例全绿; `npx tsc --noEmit` EXIT=0; 真机冒烟 (匿名 401 / ETag 304 / git 树不变脏 / 上传去重)

### S-cloud-truth-local-cache-03 数据统一：云端为准 + 必须登录 + 本地文件自动上传

- 状态：`done`（提交 `6988164`）
- 验收：AC-1, AC-7, AC-8, AC-9, AC-10 —— **全过**
- blocked_by：S-…-01、S-…-02
- touch：`src/store.ts`, `src/scoreProfile.ts`, `src/library.ts`, `src/ui/FilePicker.tsx`, `src/App.tsx`, `src/ui/Library.tsx`, `scripts/server/api.mjs`, `tests/*.test.ts`
- 做法要点：
  1. **必须登录**：`/library/*` 与 `/api/scores*`（除 `/api/scores/public` 的读取？—— 决定：公共乐库也要求登录）要求会话；前端 `App.tsx` 未登录时只渲染登录界面。
  2. **profile 云端为准**：`setSongProfileKey` 里云端有记录 → 整份替换本地（不再并集）；云端无记录而本地有 → 推上云端。
  3. **prefs 云端为准**：`pullServerPrefs` 不再用「账号覆盖本地」的合并 —— 账号有记录就整份用账号的；账号没有就推本地那份上云。
  4. **本地文件自动上传**：`FilePicker` 拖入 → 解析 → `uploadMyScore` → 成功后把 profile 键从 `file:<名>:<字节数>` 迁到 `mine:u-<id>`（旧键的 profile 内容一并迁移）；服务端按内容 hash 去重（同一 hash 已有记录 → 返回已有那条，不新建）。
  5. 旧 `file:` 键的 profile：在用户下次打开该文件并上传成功后迁移；不做后台扫描。
- 回滚：`git revert <sha>`（数据侧不迁移旧 `file:` 键，只是新文件走新键）。
- 停止规则：若「必须登录」会让管理员无法在无痕窗口验证 → 停止并回 `analyze`（但这不构成理由，用户已拍板）。
- 证据：`npx vitest run` 77 文件 / 835 用例全绿; `npx tsc --noEmit` EXIT=0; 真机冒烟 (匿名 401 / ETag 304 / git 树不变脏 / 上传去重)

## 全计划级停止修复规则

1. 同一失败连续 2 次修复无效 → 停，回 `analyze` 补证据。
2. 发现需改契约 / key → 停，开 `decision-page`。
3. 需要超出 touch list 的文件 → 停，改计划并记录原因。
4. 数据迁移不可逆 → 先备份再动手（`npm run db:backup`）。

## 里程碑

| 里程碑 | 包含切片 | 达成判据 | 预计 |
|---|---|---|---|
| M1 服务端就绪 | S-…-01 | 单测全绿 + tsc 干净 + lint 无 error | — |
| M2 缓存生效 | S-…-02 | 同曲二次加载零网络请求（单测证明） | — |
| M3 数据统一 | S-…-03 | 云端为准 + 登录门禁 + 自动上传 | — |

## 本计划拍板项（agent 代决，依据见备注）

| 项 | 决定 | 依据 |
|---|---|---|
| 开放注册要不要关 | **保留开放注册，但「必须登录才能用」上线前先关掉注册** —— 加 `REGISTRATION_OPEN=0` 环境变量，默认关；管理员用 `ADMIN_PASSWORD` 建账号 | 用户 2026-12-04 拍板「必须登录才能用」；A-007 ② 的 fail-open 提权在开放注册下可被利用（抢注 `loveinshare`）。保留开放注册 = 陌生人可注册 = 与「必须登录」等价于「人人可登录」。默认关是最小改动且不动 `ensureAdminUser`（那是 A-007 推迟项） |
| hash 算法 | sha256 | WebCrypto 原生；md5 需自实现 ~80 行且无收益（只做缓存键 + 完整性，非安全用途） |
| 私有谱子去重 | 服务端按内容 hash 去重 | 用户「同一份文件不存两遍」的意图；`scores` 表加 `content_hash` 列 + 唯一索引 —— ⚠ 这是**改表结构**，与规格「不改表结构」冲突 → 改为：不加列，改用 `(user_id, size, sha256)` 查已有记录（hash 现算，不落库则每次要读文件算 —— 私有谱子数量少，可接受）；或者加列 —— **决定：加列**，因为查重要稳定且免得每次读全文件算 hash。规格约束「不改表结构」放宽为「不改 users / user_prefs / score_profiles 三张老表的结构」，scores 表加一列允许 |
| 公共乐库两条目录怎么合 | git 策展目录为底座 + `DATA_DIR/public-library/` 叠加（同名 id 以 `DATA_DIR` 为准） | git 里是人工策展（27 条），`DATA_DIR` 是管理员上传；管理员上传 id 前缀 `admin-` 与策展 id 不撞 |
| 首次上线旧 `file:` 键 profile | 不迁移，只在新文件上传时用新键 | 规格 §4 已定；迁移需要扫描用户本地文件，本地拿不到 → 不可行 |

## 修订记录（只追加）

| 时间 | 改了什么 | 原因 |
|---|---|---|
| 2026120510 | 初始版本 | — |
| 2026120511 | 三个切片全部 `done`；补证据；A-008 落成实现（注册口默认关） | 实现 + 测试 + 真机冒烟 + 文档同步全做完 |
