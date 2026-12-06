// 端到端: 同一首曲子加载两次 → 第二次**零网络请求**
//
// 这是规格 F-cloud-truth-local-cache 的核心验收 (AC-3):
// 「当第二次打开同一首曲子时, 用户不再等待下载」.
//
// 走的是真链路: loadFromLibrary → parseUrl → getFileBytes → Cache API.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { loadFromLibrary, loadManifest } from '../src/library'
import { installCacheStub, uninstallCacheStub, cacheKeys } from './helpers/cacheStub'
import { BLOB_CACHE_NAME } from '../src/cache/blobCache'

/** 一段最小的合法 MIDI (格式头 + 一个 note off) —— 只求 parseMidi 不炸. */
const MIDI = new Uint8Array([
  0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, // MThd, len 6
  0x00, 0x00, 0x00, 0x01, 0x00, 0x60, // format 0, 1 track, 96 tpq
  0x4d, 0x54, 0x72, 0x6b, 0x00, 0x00, 0x00, 0x04, // MTrk, len 4
  0x00, 0xff, 0x2f, 0x00, // end of track
])

/**
 * MIDI 字节的 sha256 —— 清单里的 hash 必须跟文件内容对上,
 * 否则客户端会拒收 (这正是我们要测的校验).
 */
async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  const bytes = new Uint8Array(digest)
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

const manifest = {
  version: 1,
  groups: [
    {
      id: 'g',
      name: 'G',
      items: [
        {
          id: 'song1',
          title: 'Song One',
          subtitle: '',
          composer: 'C',
          key: '',
          difficulty: 3,
          tags: [],
          file: 'g/song1.mid',
          tracks: 1,
          // hash 在用例里按 MIDI 字节算出来再填 (见 beforeEach 里的 assignHash)
          hash: null as string | null,
        },
      ],
    },
  ],
}

/**
 * 谱子文件被请求了几次 —— 断言「第二次没再发请求」要用.
 * 不用 spy: vitest 的 MockInstance 类型跟手写的类型对不上 (tsc 会报错).
 */
let midFetchCount = 0

beforeEach(() => {
  installCacheStub()
  midFetchCount = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.includes('/library/manifest.json')) {
      return new Response(JSON.stringify(manifest), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.includes('/library/g/song1.mid')) {
      midFetchCount++
      return new Response(MIDI, { status: 200 })
    }
    return new Response('not found', { status: 404 })
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  uninstallCacheStub()
})

describe('乐库加载走本地缓存', () => {
  it('同一首曲子加载两次 → 第二次零网络请求', async () => {
    const HASH = await sha256Hex(MIDI.buffer.slice(0) as ArrayBuffer)
    manifest.groups[0].items[0].hash = HASH
    const m = await loadManifest(true)
    const item = m.groups[0].items[0]
    expect(item.hash).toBe(HASH)

    const first = await loadFromLibrary(item)
    expect(first.title).toBe('Song One')
    expect(midFetchCount).toBe(1)

    // ★ 第二次 —— 文件不该再下载
    const second = await loadFromLibrary(item)
    expect(second.title).toBe('Song One')
    expect(midFetchCount).toBe(1) // ★ 没多出来
  })

  it('缓存条目按 (地址, hash) 存 —— 换 hash 就是新的一条', async () => {
    const HASH = await sha256Hex(MIDI.buffer.slice(0) as ArrayBuffer)
    manifest.groups[0].items[0].hash = HASH
    const m = await loadManifest(true)
    await loadFromLibrary(m.groups[0].items[0])
    const keys = cacheKeys(BLOB_CACHE_NAME)
    expect(keys).toHaveLength(1)
    expect(keys[0]).toContain(HASH)
    expect(keys[0]).toContain('song1.mid')
  })
})
