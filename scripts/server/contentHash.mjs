// 内容 hash —— 谱子文件的「内容寻址」标识.
//
// 为什么要有:
//   客户端把谱子按 hash 缓存在本地 (Cache API), hash 没变就不产生网络请求.
//   服务端把 hash 注入清单 (manifest / 私有谱子列表), 客户端拿它当缓存键,
//   下载后再算一遍校验 —— 传了一半的 / 被换掉的文件都不会进缓存.
//
// 为什么用 sha256 而不是 md5:
//   浏览器原生 crypto.subtle.digest 只有 SHA-1/SHA-2, **没有 MD5** ——
//   用 md5 得自己实现一份 (~80 行). hash 在这里的职责是「缓存键 + 完整性校验」,
//   不是安全用途, 所以 sha256 够用且不用自己实现.
//
// 记忆化:
//   算一次 sha256 要把整个文件读一遍. 谱子不大 (几十 KB ~ 几 MB), 但清单
//   每次刷新都会问「这条的 hash 是多少」. 用 (路径|大小|mtime) 当键缓存结果,
//   文件一改 (大小或 mtime 变) 自动失效重算.

import fs from 'node:fs'
import crypto from 'node:crypto'

/** 进程内的 hash 缓存 —— 键是 `路径|大小|mtimeMs`. */
const cache = new Map()

/** 缓存上限 —— 防文件换得太勤导致 Map 无限涨. */
const CACHE_MAX = 500

/**
 * 文件内容的 sha256 (64 位小写 hex).
 *
 * @param {string} absPath 文件绝对路径
 * @returns {string|null} 算不出来 (文件没了 / 不是普通文件) → null
 */
export function contentHash(absPath) {
  let stat
  try {
    stat = fs.statSync(absPath)
  } catch {
    return null
  }
  if (!stat.isFile()) return null

  const key = `${absPath}|${stat.size}|${stat.mtimeMs}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit

  const hash = crypto.createHash('sha256')
  try {
    hash.update(fs.readFileSync(absPath))
  } catch {
    return null
  }
  const digest = hash.digest('hex')

  // Map 满了就丢最早的一条 (插入顺序 = 插入时间).
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, digest)
  return digest
}

/**
 * 请求头里的 `If-None-Match` 命中了没有.
 *
 * 只处理最常见的两种形态:
 *   - `If-None-Match: "abc"`   —— 单个强 ETag
 *   - `If-None-Match: W/"abc"`  —— 弱 ETag
 *   - `If-None-Match: *`        —— 「有就行」
 *
 * 不处理逗号分隔的列表 —— 我们只发一个 ETag, 列表形式不会来自本客户端.
 *
 * @param {string|undefined} header If-None-Match 头
 * @param {string} etag 服务端这一份的 ETag (不含引号)
 */
export function etagMatches(header, etag) {
  if (!header) return false
  const raw = header.trim()
  if (raw === '*') return true
  const norm = raw.replace(/^W\//, '').replace(/^"|"$/g, '')
  return norm === etag
}
