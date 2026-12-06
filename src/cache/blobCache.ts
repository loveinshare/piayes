// 谱子文件的本地缓存 (Cache API) —— 「换的时候和更改的时候才从云端拉」
//
// 为什么要有 (用户 2026-12-04: 「大部分文件存在本地缓存 换的时候和更改的时候
// 才从云端拉」):
//
//   以前**每个谱子文件每次打开都全量重下** —— /library/* 发的是
//   `Cache-Control: no-cache`, 而服务端没有 ETag, 所以浏览器每次都拿到完整
//   200. 在家用局域网打开也一样走隧道.
//
// 现在:
//   1. 服务端在清单 (manifest) 和私有谱子列表里给每条注入**内容 hash**;
//   2. 客户端按 `(url, hash)` 把文件存在本地 (Cache API);
//   3. hash 没变 → **一个字节都不传**, 直接用本地那份;
//   4. 下载完算一遍 sha256 校验 —— 对不上就重下一次, 还不对就报错
//      (传了一半 / 被换掉的文件都不会进缓存).
//
// 为什么用 sha256 而不是 md5:
//   浏览器原生 `crypto.subtle.digest` 只有 SHA-1/SHA-2, **没有 MD5** ——
//   用 md5 得自己实现一份纯 JS 的 MD5 (~80 行, 而且慢).
//   hash 在这里的职责是「缓存键 + 完整性校验」, 不是安全用途 —— sha256 够用.
//
// ★ 缓存键为什么不是 `${url}#${hash}`:
//   Cache API 在存条目时**把 URL 的 fragment 去掉** (规范里叫「query cache
//   时 fragment 置空」) —— 所以 `x.mid#hash1` 和 `x.mid#hash2` 会落到**同一个**
//   键上, 内容换了也取不到新的. 所以键用一个合成地址:
//
//     <origin>/__piayes_cache__/<hash>/<编码后的原地址>
//
//   原地址编码在路径最后一段里 (encodeURIComponent) —— 反过来能还原出
//   「这份缓存属于哪个文件」, 清理时按它判断留不留.
//
// 缓存清理:
//   清单加载完调 pruneBlobs(keepUrls) —— 删掉不在当前清单/私有列表里的条目
//   (曲子被删了 / 换了 hash 的旧版本 / 换设备后用不上的).
//   登出时调 clearPrivateBlobs() —— 私有谱子不该留在别人的机器上.

/** 缓存名 —— 改了它等于清空重来 (格式不兼容时用). */
export const BLOB_CACHE_NAME = 'piayes-blobs-v1'

/** 缓存键的路径前缀 (合成地址用). */
const CACHE_KEY_PREFIX = '/__piayes_cache__'

/**
 * 合成缓存地址.
 *
 * 为什么要合成而不是直接用原地址: 缓存键必须能区分「同一个文件的两个版本」
 * (hash 不同) —— 而 Cache API 会把 fragment 去掉, 所以不能靠 `#hash`.
 */
export function blobCacheKey(url: string, hash: string): string {
  const origin = typeof location !== 'undefined' ? location.origin : 'http://localhost'
  return `${origin}${CACHE_KEY_PREFIX}/${hash}/${encodeURIComponent(url)}`
}

/** 从合成地址里还原出原来的文件地址 (清理缓存时用). */
export function originalUrlFromCacheKey(cacheKey: string): string | null {
  const marker = `${CACHE_KEY_PREFIX}/`
  const i = cacheKey.indexOf(marker)
  if (i < 0) return null
  const rest = cacheKey.slice(i + marker.length)
  const slash = rest.indexOf('/')
  if (slash < 0) return null
  const encoded = rest.slice(slash + 1)
  try {
    return decodeURIComponent(encoded)
  } catch {
    return null
  }
}

/**
 * 这套机制能不能用.
 *
 * Cache API 和 crypto.subtle 都只在**安全上下文**里有:
 *   - https 页面 ✓
 *   - http://localhost / http://127.0.0.1 ✓ (浏览器当安全上下文)
 *   - http://192.168.1.111:5173 ✗ (开发时用局域网 IP 打开就会这样)
 *
 * 不能用的时候**退化成直连** (跟以前一样), 不报错.
 */
export function blobCacheAvailable(): boolean {
  return (
    typeof caches !== 'undefined' &&
    typeof crypto !== 'undefined' &&
    !!crypto.subtle &&
    typeof crypto.subtle.digest === 'function'
  )
}

/** 内容的 sha256 (64 位小写 hex). */
export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  const bytes = new Uint8Array(digest)
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

/**
 * 拿一份谱子文件 —— 缓存命中就不碰网络.
 *
 * 返回 **ArrayBuffer** 而不是 Blob:
 *   jsdom 的 Blob 是个空壳 (没有 arrayBuffer()/text() 方法), 测不了;
 *   而且调用方要的就是字节 —— ArrayBuffer 直接能用.
 *
 * @param url   文件地址 (同源相对路径)
 * @param hash  服务端给的内容 hash; 没有就下载完自己算一个
 * @returns 文件字节
 * @throws 下载失败 / hash 校验两次都对不上
 */
export async function getFileBytes(url: string, hash?: string | null): Promise<ArrayBuffer> {
  if (!blobCacheAvailable()) {
    // 非安全上下文 —— 直接 fetch, 不缓存 (跟以前一样)
    const resp = await fetch(url)
    if (!resp.ok) throw new Error(`拉取失败 (${resp.status})：${url}`)
    return await resp.arrayBuffer()
  }

  const cache = await caches.open(BLOB_CACHE_NAME)

  // ① 缓存命中 (hash 已知时) → 直接返回, 零网络请求
  if (hash) {
    const hit = await cache.match(blobCacheKey(url, hash))
    if (hit) return await hit.arrayBuffer()
  }

  // ② 没命中 → 下载 + 校验
  const data = await downloadVerified(url, hash)

  // ③ 存进缓存 —— 键用合成地址 (hash 是路径的一段)
  const actualHash = hash ?? (await sha256Hex(data))
  try {
    await cache.put(
      blobCacheKey(url, actualHash),
      new Response(data, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Piayes-Src': url,
          'X-Piayes-Hash': actualHash,
        },
      }),
    )
  } catch {
    // 存不进去 (配额满 / 隐私模式) —— 不影响这一次能用
  }
  return data
}

/**
 * 下载 + 校验 hash.
 *
 * 对不上就**重下一次** (用 `cache: 'reload'` 绕开 HTTP 缓存) —— 第一次
 * 对不上多半是传输中断或中间代理给了一份旧的. 还对不上就抛错.
 */
async function downloadVerified(url: string, hash?: string | null): Promise<ArrayBuffer> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const resp = await fetch(url, attempt === 0 ? undefined : { cache: 'reload' })
    if (!resp.ok) throw new Error(`拉取失败 (${resp.status})：${url}`)
    const data = await resp.arrayBuffer()
    if (!hash) return data
    const actual = await sha256Hex(data)
    if (actual === hash) return data
    if (attempt === 0) continue // 重下一次
    throw new Error(`文件校验不对 (期望 ${hash.slice(0, 8)}…, 实际 ${actual.slice(0, 8)}…)`)
  }
  throw new Error(`拉取失败：${url}`)
}

/**
 * 清掉不在 keepUrls 里的缓存条目.
 *
 * @param keepUrls 要保留的文件地址集合 (通常是「当前公共乐库 + 我的谱子」)
 */
export async function pruneBlobs(keepUrls: Set<string>): Promise<void> {
  if (!blobCacheAvailable()) return
  try {
    const cache = await caches.open(BLOB_CACHE_NAME)
    const keys = await cache.keys()
    for (const req of keys) {
      const src = originalUrlFromCacheKey(req.url)
      if (src === null) continue
      if (!keepUrls.has(src)) {
        await cache.delete(req)
      }
    }
  } catch {
    // 清缓存失败不影响使用
  }
}

/**
 * 清掉**私有**谱子的缓存 (登出时调).
 *
 * 私有谱子的地址都是 `/api/scores/<id>/file` —— 按这个前缀清.
 * 公共乐库 (`/library/...`) 的缓存留着 —— 它不是私有的, 下次登录直接能用.
 */
export async function clearPrivateBlobs(): Promise<void> {
  if (!blobCacheAvailable()) return
  try {
    const cache = await caches.open(BLOB_CACHE_NAME)
    const keys = await cache.keys()
    for (const req of keys) {
      const src = originalUrlFromCacheKey(req.url)
      if (src && src.includes('/api/scores/')) {
        await cache.delete(req)
      }
    }
  } catch {
    // 清缓存失败不影响使用
  }
}
