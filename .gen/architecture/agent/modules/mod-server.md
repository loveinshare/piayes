---
id: mod-server
kind: arch
title: 后端服务
created: 2026-11-18T02:10:00+08:00
status: generated
last_synced: 2026-11-18T02:10:00+08:00
source_decision: —
owner: agent
paths: ["scripts/server/**"]
depends_on: []
depended_by: []
key_refs: ["K-auth-session", "K-upload-ownership"]
---

# 后端服务

## 职责

- 提供账号、会话、偏好设置、私有谱库、公共乐库的 HTTP API。
- 用 SQLite 保存用户 / 会话 / 谱子元数据 / 偏好，谱子文件落盘。
- 同一个进程还兼静态站点与灯带 WSS 反代（生产伺服）。

## 不负责

- 不做前端渲染、不做播放、不直接实现灯带协议。

## 对外契约

| 能力 | 形式 | 输入 | 输出 | 失败 |
|---|---|---|---|---|
| 注册 / 登录 / 登出 / me | HTTP | JSON | 用户对象 + `pf_session` cookie | 密码错 → 401 |
| 偏好读写 | HTTP | JSON | 前端配置 | 未登录 → 401 |
| 私有谱子增删查 | HTTP | raw body + query | 元数据 / 文件 | 未登录或非 owner → 403 |
| 公共乐库 | HTTP | 同上 | 元数据 | 仅管理员可写 |
| WSS 反代 | WebSocket | 帧 | 透传到设备 | 设备不在线 → 前端降级 |

详见 `architecture/agent/ARCHITECTURE.md` §3 F4。

## 内部结构

| 文件 | 职责 |
|---|---|
| `scripts/server/api.mjs` | 路由与请求处理（上传用 raw body，省掉 multipart 解析） |
| `scripts/server/auth.mjs` | 密码哈希、会话令牌、cookie 辅助 |
| `scripts/server/db.mjs` | SQLite 数据层（建表、查询） |
| `scripts/server/handler.mjs` | 请求分发与静态文件处理 |
| `scripts/server/http-headers.mjs` | 安全响应头 |
| `scripts/server/publicLibrary.mjs` | 公共乐库 |
| `scripts/serve-dist.mjs` | 生产伺服（静态 + API + HTTPS + WSS 反代） |
| `scripts/dev-server.mjs` | 开发后端（仅 HTTP，vite 把 `/api` 代理过来） |

## 数据与状态

- 持久化：SQLite 文件 `piano-follow.db`（WAL 模式）+ `uploads/` 目录存谱子文件。
- 表：`users` / `sessions` / `scores` / `user_prefs`。
- 生命周期：进程启动时建表；会话过期后按 TTL 失效（普通 30 天，记住我 1 年，带滑动续期）。

## 失败模式

| 场景 | 表现 | 影响 | 当前处理 |
|---|---|---|---|
| Node < 22.5 | 无 `node:sqlite` | 后端起不来 | 文档标注 Node ≥22；`createRequire` 绕开打包器静态分析 |
| 同步 scrypt 阻塞事件循环 | 一次登录卡住全站（静态资源、灯带反代全排队） | 全站短暂卡顿 | 已改异步 scrypt（走线程池） |
| 设备不在线 | WSS 反代连不上 | 灯带无指引 | 前端静默降级 |

## 不变量

- INV-10：取或删谱子必须带 owner 条件（验证：`tests/server.api.test.mjs`）。
- INV-11：数据库里存的不是会话 token 本身（验证：`tests/server.auth.test.mjs`）。

## 已知限制

- 无数据库版本化迁移：表结构变更需要手工处理老库。
- 链到 `architecture/human/KNOWN-ISSUES.md` 对应条目。
