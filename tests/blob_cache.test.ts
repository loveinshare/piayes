// 本地 blob 缓存 (src/cache/blobCache.ts)
//
// 测的是规格 F-cloud-truth-local-cache 的切片 S-cloud-truth-local-cache-02:
//   - 缓存命中 → **零网络请求**;
//   - 下载后校验 hash → 对不上重下一次, 还不对就报错;
//   - 清单外的条目被清掉 (prune);
//   - 登出时私有谱子的缓存被清掉.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  getFileBytes,
  pruneBlobs,
  clearPrivateBlobs,
  sha256Hex,
  blobCacheKey,
  originalUrlFromCacheKey,
  blobCacheAvailable,
  BLOB_CACHE_NAME,
} from '../src/cache/blobCache'
import { installCacheStub, uninstallCacheStub, cacheKeys } from './helpers/cacheStub'

/** 假的服务端: 按 url 给内容, 顺便数一下被请求了几次. */
const server = {
  files: new Map<string, string>(),
  hits: new Map<string, number>(),
  /** 强制返回的内容 (用来模拟「传坏了」). */
  corrupt: new Set<string>(),
}

function installFetchStub() {
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    server.hits.set(url, (server.hits.get(url) ?? 0) + 1)
    const body = server.files.get(url)
    if (body === undefined) {
      return new Response('not found', { status: 404 })
    }
    if (server.corrupt.has(url)) {
      // 返回坏内容 —— 但 Content-Length 看着是对的 (模拟传输中断/中间缓存)
      return new Response('CORRUPTED-BYTES', { status: 200 })
    }
    return new Response(body, { status: 200 })
  })
  return spy
}

async function hashOf(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  return sha256Hex(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
}

/** ArrayBuffer → 字符串 (测试断言用). */
function decode(buf: ArrayBuffer): string {
  return new TextDecoder().decode(buf)
}

beforeEach(() => {
  server.files.clear()
  server.hits.clear()
  server.corrupt.clear()
  installCacheStub()
})

afterEach(() => {
  vi.restoreAllMocks()
  uninstallCacheStub()
})

describe('blobCache', () => {
  it('没有 Cache API (非安全上下文) → 退化成直连, 不报错', async () => {
    uninstallCacheStub()
    expect(blobCacheAvailable()).toBe(false)
    const spy = installFetchStub()
    server.files.set('/library/x.mid', 'HELLO')
    const bytes = await getFileBytes('/library/x.mid', null)
    expect(decode(bytes)).toBe('HELLO')
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('第一次下载 → 走网络, 并存进缓存', async () => {
    const spy = installFetchStub()
    server.files.set('/library/x.mid', 'HELLO')
    const hash = await hashOf('HELLO')
    const bytes = await getFileBytes('/library/x.mid', hash)
    expect(decode(bytes)).toBe('HELLO')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(cacheKeys(BLOB_CACHE_NAME)).toContain(blobCacheKey('/library/x.mid', hash))
  })

  it('第二次拿同一份 → **零网络请求** (缓存命中)', async () => {
    const spy = installFetchStub()
    server.files.set('/library/x.mid', 'HELLO')
    const hash = await hashOf('HELLO')
    await getFileBytes('/library/x.mid', hash)
    expect(spy).toHaveBeenCalledTimes(1)

    const again = await getFileBytes('/library/x.mid', hash)
    expect(decode(again)).toBe('HELLO')
    expect(spy).toHaveBeenCalledTimes(1) // ★ 没再发请求
  })

  it('hash 变了 → 重新下载 (内容换了不能拿旧的)', async () => {
    const spy = installFetchStub()
    server.files.set('/library/x.mid', 'HELLO')
    const oldHash = await hashOf('HELLO')
    await getFileBytes('/library/x.mid', oldHash)

    // 服务端把文件换了
    server.files.set('/library/x.mid', 'NEW-CONTENT')
    const newHash = await hashOf('NEW-CONTENT')
    const bytes = await getFileBytes('/library/x.mid', newHash)
    expect(decode(bytes)).toBe('NEW-CONTENT')
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('hash 校验不对 → 重下一次; 还是不对就报错', async () => {
    const spy = installFetchStub()
    server.files.set('/library/x.mid', 'HELLO')
    server.corrupt.add('/library/x.mid')
    const hash = await hashOf('HELLO')

    await expect(getFileBytes('/library/x.mid', hash)).rejects.toThrow(/校验不对/)
    // 试了两次 (原样 + reload)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('第一次校验不对、第二次对 → 成功 (重试救了回来)', async () => {
    let n = 0
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      n++
      return new Response(n === 1 ? 'CORRUPTED' : 'HELLO', { status: 200 })
    })
    const hash = await hashOf('HELLO')
    const bytes = await getFileBytes('/library/x.mid', hash)
    expect(decode(bytes)).toBe('HELLO')
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('404 → 报错, 不进缓存', async () => {
    installFetchStub()
    await expect(getFileBytes('/library/missing.mid', 'deadbeef')).rejects.toThrow(/拉取失败/)
    expect(cacheKeys(BLOB_CACHE_NAME)).toHaveLength(0)
  })

  it('pruneBlobs → 删掉不在保留集合里的条目', async () => {
    installFetchStub()
    server.files.set('/library/a.mid', 'A')
    server.files.set('/library/b.mid', 'B')
    await getFileBytes('/library/a.mid', await hashOf('A'))
    await getFileBytes('/library/b.mid', await hashOf('B'))
    expect(cacheKeys(BLOB_CACHE_NAME)).toHaveLength(2)

    await pruneBlobs(new Set(['/library/a.mid']))
    const keys = cacheKeys(BLOB_CACHE_NAME)
    expect(keys).toHaveLength(1)
    expect(originalUrlFromCacheKey(keys[0])).toBe('/library/a.mid')
  })

  it('clearPrivateBlobs → 只清私有谱子, 公共的留着', async () => {
    installFetchStub()
    server.files.set('/library/a.mid', 'A')
    server.files.set('/api/scores/3/file', 'PRIVATE')
    await getFileBytes('/library/a.mid', await hashOf('A'))
    await getFileBytes('/api/scores/3/file', await hashOf('PRIVATE'))

    await clearPrivateBlobs()
    const keys = cacheKeys(BLOB_CACHE_NAME)
    expect(keys).toHaveLength(1)
    expect(originalUrlFromCacheKey(keys[0])).toBe('/library/a.mid')
  })
})
