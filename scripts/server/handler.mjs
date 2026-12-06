// HTTP 请求分发 —— 静态资源 + /api
//
// 抽成独立模块 (而不是塞在 serve-dist.mjs 里) 是为了能在 vitest 里
// 拿一个随机端口真跑一遍 API 回归测试.

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { handleApi } from './api.mjs'
import { SECURITY_HEADERS } from './http-headers.mjs'
import { sessionUser, parseCookies, SESSION_COOKIE } from './auth.mjs'
import { contentHash, etagMatches } from './contentHash.mjs'
import {
  RUNTIME_PREFIX,
  readManifest,
  readRuntimeManifest,
  mergeManifests,
  safeLibraryPath,
} from './publicLibrary.mjs'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mid': 'audio/midi',
  '.midi': 'audio/midi',
  '.mp3': 'audio/mpeg',
  '.mxl': 'application/vnd.recordare.musicxml+xml',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
}

/**
 * 可压缩的类型 —— 文本类资源.
 *
 * ★ 2026-12-06: 公网那一跳只有 ~241 KB/s (家里上行), 而 VexFlow 那块的 JS
 *   有 1.14MB —— 裸传要 13 秒 (实测). gzip 能压到 ~300KB, 3 秒内.
 *   源站直接压, 不依赖 ECS 的 nginx 配置.
 */
const COMPRESSIBLE = new Set([
  '.js', '.mjs', '.css', '.json', '.html', '.svg', '.xml', '.mid', '.midi',
  '.txt', '.md', '.woff', '.woff2', '.ttf',
])

/** 小于这个大小就别压了 —— 压了反而更大 (头开销). */
const COMPRESS_MIN_BYTES = 1024

/**
 * 压缩结果缓存 —— 键是 `路径|大小|mtime|编码`.
 * 静态资源内容不变 (vite 产物带 hash), 所以压一次能一直用.
 */
const compressCache = new Map()
const COMPRESS_CACHE_MAX = 200

/**
 * 客户端要哪种压缩 —— 按 Accept-Encoding 挑, brotli 优先 (压得更小).
 * @returns {'br'|'gzip'|null}
 */
function pickEncoding(req) {
  const ae = String(req.headers['accept-encoding'] ?? '')
  if (/\bbr\b/.test(ae)) return 'br'
  if (/\bgzip\b/.test(ae)) return 'gzip'
  return null
}

/**
 * 压一份文件 (带缓存). 压不了 (二进制 / 太小 / 读失败) → null.
 */
function compressFile(file, stat, encoding) {
  const key = `${file}|${stat.size}|${stat.mtimeMs}|${encoding}`
  const hit = compressCache.get(key)
  if (hit) return hit
  if (stat.size < COMPRESS_MIN_BYTES) return null
  if (!COMPRESSIBLE.has(path.extname(file).toLowerCase())) return null
  let buf
  try {
    buf = fs.readFileSync(file)
  } catch {
    return null
  }
  let out
  try {
    out = encoding === 'br'
      ? zlib.brotliCompressSync(buf, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 9,
            [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
          },
        })
      : zlib.gzipSync(buf, { level: 9 })
  } catch {
    return null
  }
  if (compressCache.size >= COMPRESS_CACHE_MAX) {
    const oldest = compressCache.keys().next().value
    if (oldest !== undefined) compressCache.delete(oldest)
  }
  compressCache.set(key, out)
  return out
}

/**
 * @param {object} ctx
 * @param {import('node:sqlite').DatabaseSync} ctx.db
 * @param {string} ctx.dataDir  数据目录 (SQLite + uploads)
 * @param {string} ctx.root      静态资源根目录 (dist)
 * @param {string} [ctx.publicLibDir] 公共乐库的**策展**目录 (public/library, git 跟踪) ——
 *   给了的话, /library/* 从这儿提供, 而不是 dist/library (构建产物, 会被覆盖)
 * @param {string} [ctx.runtimeLibDir] 公共乐库的**运行时**目录 (DATA_DIR/public-library) ——
 *   管理员在网页界面里存的曲子落在这儿, 不进 git
 */
export function createHandler({ db, dataDir, root, publicLibDir, runtimeLibDir }) {
  const apiCtx = { db, dataDir, publicLibDir, runtimeLibDir }

  /**
   * 这个请求登录了没有.
   *
   * ★ 2026-12-05: 乐库 (`/library/*`) 现在也要登录 —— 用户定了「必须登录
   *   才能用」. 乐库清单和私有谱子都属于账号的数据, 匿名不该看得到.
   */
  function isLoggedIn(req) {
    const cookies = parseCookies(req.headers.cookie)
    const token = cookies[SESSION_COOKIE]
    if (!token) return false
    return Boolean(sessionUser(db, token))
  }

  /**
   * 把 URL path 映射到 base 内的真实文件.
   *   越界 → 'forbidden'
   *   非法百分号编码 (%ZZ) → 'bad-request'  ← 2026-11-01 修
   *     以前 decodeURIComponent('%ZZ') 抛 URIError, 被 catch 吞成 500,
   *     其实应该是 400 (客户端发错了, 不是服务器的问题).
   */
  function resolveSafe(base, urlPath) {
    let decoded
    try {
      decoded = decodeURIComponent(urlPath.split('?')[0])
    } catch {
      return 'bad-request'
    }
    const rel = decoded.replace(/^\/+/, '')
    const abs = path.resolve(base, rel)
    // 防目录穿越: 必须仍在 base 之内
    if (abs !== base && !abs.startsWith(base + path.sep)) return null
    return abs
  }

  /**
   * 把一个文件发出去 (HEAD 只发头).
   *
   * @param {string} [etag] 内容 hash —— 给了就发 ETag 头 (客户端据此判断
   *   「这份内容我有了」, 用 If-None-Match 换 304, 不重下)
   */
  function sendFile(req, res, file, stat, cacheControl, etag) {
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
    const encoding = pickEncoding(req)
    const compressed = encoding ? compressFile(file, stat, encoding) : null
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': compressed ? compressed.length : stat.size,
      'Cache-Control': cacheControl,
      ...(compressed ? { 'Content-Encoding': encoding } : {}),
      // 同一份资源可能按编码不同返回不同字节 —— 缓存要按这个头区分
      Vary: 'Accept-Encoding',
      ...(etag ? { ETag: `"${etag}"` } : {}),
      ...SECURITY_HEADERS,
    })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    if (compressed) {
      res.end(compressed)
      return
    }
    const stream = fs.createReadStream(file)
    // 源流出错时 (文件被删/权限变了) 不能让它变成未捕获异常 —— pipe() 不转发 error
    stream.on('error', (err) => {
      console.error('[serve] 静态文件读取失败:', err)
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
    stream.pipe(res)
  }

  async function serveStatic(req, res) {
    let file = resolveSafe(root, req.url ?? '/')
    if (file === 'bad-request') {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
      res.end('Bad request')
      return
    }
    if (!file) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
      res.end('Forbidden')
      return
    }

    let stat = await fsp.stat(file).catch(() => null)
    if (stat?.isDirectory()) {
      file = path.join(file, 'index.html')
      stat = await fsp.stat(file).catch(() => null)
    }
    // SPA 回退: 未知路径一律给 index.html (本项目目前无前端路由, 但留个兜底)
    if (!stat?.isFile()) {
      file = path.join(root, 'index.html')
      stat = await fsp.stat(file).catch(() => null)
      if (!stat?.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
        res.end('Not found')
        return
      }
    }

    // 缓存策略 (2026-11-01 修, 审核报告 §2.7 P1-5):
    //   以前一刀切 'public, max-age=3600' —— 但 public/ 下的文件没有内容 hash,
    //   改完 manifest.json / 曲库文件要等 1 小时才生效 (前端 60s 的 TTL 被盖掉了).
    //   只有 vite 产物 (assets/, 带 hash) 才可以长缓存.
    const rel = path.relative(root, file).replace(/\\/g, '/')
    const cacheControl = rel.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : rel.startsWith('samples/')
        // 钢琴采样 —— 文件名不带 hash, 但内容基本不变, 给一周缓存
        // (no-cache 会让浏览器每次都重下 2MB)
        ? 'public, max-age=604800'
        : 'no-cache'
    sendFile(req, res, file, stat, cacheControl)
  }

  /**
   * 乐库清单 —— **动态生成** (策展 + 运行时合并, 再给每条注入内容 hash).
   *
   * 为什么动态生成而不是直接发 public/library/manifest.json:
   *   - 运行时目录里的条目也要出现在清单里;
   *   - 每条要带 `hash` —— 客户端拿它当缓存键, hash 没变就不下载文件.
   *   git 里的 manifest.json **保持原样** (不含 hash) —— 那是人工策展的源文件.
   */
  function serveManifest(req, res) {
    const curated = publicLibDir ? readManifest(publicLibDir) : { version: 1, groups: [] }
    const runtime = runtimeLibDir ? readRuntimeManifest(runtimeLibDir) : { version: 1, groups: [], deleted: [] }
    const merged = mergeManifests(curated, runtime)

    // 给每条注入 hash (文件不在了 → hash 为 null, 客户端照样能列出来)
    for (const g of merged.groups) {
      for (const item of g.items) {
        const rel = item.source === 'runtime'
          ? (runtimeLibDir ? item.file.slice(RUNTIME_PREFIX.length + 1) : null)
          : item.file
        const dir = item.source === 'runtime' ? runtimeLibDir : publicLibDir
        if (!rel || !dir) {
          item.hash = null
          continue
        }
        const abs = safeLibraryPath(dir, rel)
        item.hash = abs ? contentHash(abs) : null
      }
    }

    const body = JSON.stringify(merged)
    // 清单本身也带 ETag —— 客户端用 If-None-Match 换 304, 连 JSON 都不用重下.
    const etag = crypto.createHash('sha256').update(body).digest('hex')
    if (etagMatches(req.headers['if-none-match'], etag)) {
      res.writeHead(304, { ETag: `"${etag}"`, ...SECURITY_HEADERS })
      res.end()
      return
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-cache',
      ETag: `"${etag}"`,
      ...SECURITY_HEADERS,
    })
    res.end(body)
  }

  /**
   * 公共乐库 —— 提供「策展目录 + 运行时目录」两个来源.
   *
   * URL 空间:
   *   /library/manifest.json        → 动态生成 (合并 + hash)
   *   /library/<file>              → 策展目录 (public/library/, git 跟踪)
   *   /library/_admin/<file>       → 运行时目录 (DATA_DIR/public-library/)
   *
   * 不走 SPA 回退: 曲库里没有的文件就是没有 (404).
   */
  async function serveLibrary(req, res, urlPath) {
    // ★ 2026-12-05: 必须登录 (规格 F-cloud-truth-local-cache 的决策 3).
    if (!isLoggedIn(req)) {
      res.writeHead(401, {
        'Content-Type': 'application/json; charset=utf-8',
        ...SECURITY_HEADERS,
      })
      res.end(JSON.stringify({ error: '请先登录' }))
      return
    }
    const rel = urlPath.slice('/library'.length).replace(/^\/+/, '')
    if (rel === 'manifest.json') {
      serveManifest(req, res)
      return
    }
    // 归档目录 (_archive/) 装着被管理员删掉的曲子 —— 只在服务器本地留着
    // (误删了能捞回来), **不对外提供**. 否则删了还能从 URL 直接下载.
    if (/(^|\/)_archive(\/|$)/.test(rel)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
      res.end('Not found')
      return
    }

    // 运行时目录的曲子带 _admin/ 前缀 —— 决定去哪个目录找文件.
    let base = path.resolve(publicLibDir)
    let sub = rel
    if (rel.startsWith(`${RUNTIME_PREFIX}/`)) {
      if (runtimeLibDir) {
        base = path.resolve(runtimeLibDir)
        sub = rel.slice(RUNTIME_PREFIX.length + 1)
      }
      // 没有运行时目录 → 策展目录里不可能有 _admin/ 开头的文件 → 404
    }

    const file = resolveSafe(base, sub)
    if (file === 'bad-request') {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
      res.end('Bad request')
      return
    }
    if (!file) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
      res.end('Forbidden')
      return
    }
    const stat = await fsp.stat(file).catch(() => null)
    if (!stat?.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
      res.end('Not found')
      return
    }
    // 曲库文件带 ETag —— 客户端按 hash 缓存, hash 没变就完全不下载.
    const etag = contentHash(file)
    if (etag && etagMatches(req.headers['if-none-match'], etag)) {
      res.writeHead(304, { ETag: `"${etag}"`, ...SECURITY_HEADERS })
      res.end()
      return
    }
    sendFile(req, res, file, stat, 'no-cache', etag)
  }

  return async function handler(req, res) {
    const urlPath = (req.url ?? '/').split('?')[0]
    if (urlPath === '/api' || urlPath.startsWith('/api/')) {
      try {
        await handleApi(req, res, apiCtx)
      } catch (err) {
        console.error('[api] unhandled:', err)
        if (!res.headersSent) res.writeHead(500)
        res.end('Internal error')
      }
      return
    }
    // 公共乐库: 优先从 publicLibDir 提供 (管理员保存的改动即时可见,
    // 且不会被下一次 npm run build 覆盖掉)
    if (publicLibDir && (urlPath === '/library' || urlPath.startsWith('/library/'))) {
      try {
        await serveLibrary(req, res, urlPath)
      } catch (err) {
        console.error('[serve] library request failed:', err)
        if (!res.headersSent) res.writeHead(500)
        res.end('Internal error')
      }
      return
    }
    try {
      await serveStatic(req, res)
    } catch (err) {
      console.error('[serve] request failed:', err)
      if (!res.headersSent) res.writeHead(500)
      res.end('Internal error')
    }
  }
}
