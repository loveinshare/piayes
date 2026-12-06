// 云端是唯一真源 (规格 F-cloud-truth-local-cache 的切片 S-cloud-truth-local-cache-03)
//
// 测三件事:
//   1. profile: 云端有 → **整份照用**云端的 (取消忽略 / 删段落不复活);
//      云端没有 → 把本地那份推上云端 (迁移);
//   2. prefs: 云端那份逐字段覆盖本地那份;
//   3. 拖进浏览器的文件上传后, profile 键从 `file:...` 迁到 `mine:u-<id>`.
//
// store 是模块级单例 —— 每个用例 vi.resetModules() 后重新 import.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const PROFILE_LS = 'piayes.scoreProfiles.v1'
const PREFS_LS = 'piayes.prefs.v1'

/** 服务端那份 profile (测试里控制). */
let serverProfile: { exists: boolean; ignored: number[]; settings: Record<string, unknown>; segments: unknown[] } = {
  exists: false,
  ignored: [],
  settings: {},
  segments: [],
}

/** 记下客户端往服务器推了什么. */
let pushedProfiles: { song: string; ignored: number[]; settings?: unknown; segments?: unknown }[] = []

/** 假的 fetch —— 只认 '/api/score-profile' 和 '/api/prefs'. */
function fakeFetch() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (String(url).startsWith('/api/score-profile')) {
      if (method === 'PUT') {
        pushedProfiles.push(JSON.parse(String(init?.body)))
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify(serverProfile), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (String(url).startsWith('/api/prefs')) {
      if (method === 'PUT') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ prefs: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
}

async function loadStore(loggedIn = true) {
  vi.resetModules()
  const fetchMock = fakeFetch()
  vi.stubGlobal('fetch', fetchMock)
  const { useStore } = await import('../src/store')
  const { useAuth } = await import('../src/auth')
  if (loggedIn) {
    useAuth.setState({ user: { id: 1, username: 'u', isAdmin: false }, checked: true })
  }
  return { useStore, useAuth, fetchMock }
}

/** 等到条件成立 (拉/推都是异步的). */
async function until(fn: () => boolean, timeout = 3000) {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > timeout) throw new Error('等超时了')
    await new Promise((r) => setTimeout(r, 10))
  }
}

function readProfile(key: string): any {
  return JSON.parse(localStorage.getItem(PROFILE_LS) ?? '{}')[key]
}

function readPrefs(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(PREFS_LS) ?? '{}')
}

beforeEach(() => {
  localStorage.clear()
  pushedProfiles = []
  serverProfile = { exists: false, ignored: [], settings: {}, segments: [] }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('profile · 云端为准', () => {
  it('云端有记录 → 整份照用云端的 (本地取消忽略的不会被云端复活)', async () => {
    // 本地记着忽略 [1,2,3] —— 但云端只认 [1]
    localStorage.setItem(
      PROFILE_LS,
      JSON.stringify({ 'public:x': { ignored: [1, 2, 3], settings: { speed: 0.5 }, segments: [] } }),
    )
    serverProfile = { exists: true, ignored: [1], settings: { speed: 1 }, segments: [] }

    const { useStore } = await loadStore()
    useStore.getState().setSongProfileKey('public:x')

    await until(() => useStore.getState().ignoredNotes.length === 1 && useStore.getState().ignoredNotes[0] === 1)
    expect(useStore.getState().ignoredNotes).toEqual([1])
    // 练习参数也以云端为准
    expect(useStore.getState().songSettings.speed).toBe(1)
  })

  it('云端有记录 → 云端没有的练习段落不被本地复活', async () => {
    localStorage.setItem(
      PROFILE_LS,
      JSON.stringify({
        'public:x': { ignored: [], settings: {}, segments: [{ id: 's1', name: '本地段', a: 0, b: 5 }] },
      }),
    )
    serverProfile = { exists: true, ignored: [], settings: {}, segments: [] }

    const { useStore } = await loadStore()
    useStore.getState().setSongProfileKey('public:x')

    await until(() => useStore.getState().songSegments.length === 0)
    expect(useStore.getState().songSegments).toEqual([])
  })

  it('云端没有记录 → 把本地那份推上云端 (迁移)', async () => {
    localStorage.setItem(
      PROFILE_LS,
      JSON.stringify({ 'public:x': { ignored: [4, 5], settings: { hand: 'right' }, segments: [] } }),
    )
    serverProfile = { exists: false, ignored: [], settings: {}, segments: [] }

    const { useStore } = await loadStore()
    useStore.getState().setSongProfileKey('public:x')

    await until(() => pushedProfiles.length > 0)
    const p = pushedProfiles[0]
    expect(p.song).toBe('public:x')
    expect(p.ignored).toEqual([4, 5])
    expect((p.settings as any).hand).toBe('right')
  })

  it('云端没有、本地也没有 → 不推 (没什么可推的)', async () => {
    serverProfile = { exists: false, ignored: [], settings: {}, segments: [] }
    const { useStore } = await loadStore()
    useStore.getState().setSongProfileKey('public:y')
    await new Promise((r) => setTimeout(r, 300))
    expect(pushedProfiles).toHaveLength(0)
  })
})

describe('prefs · 云端逐字段为准', () => {
  it('云端有的字段用云端的, 本地独有的字段保留', async () => {
    localStorage.setItem(
      PREFS_LS,
      JSON.stringify({ ledScreenHost: '1.1.1.1', ledScreenToken: 'local-token' }),
    )
    // 云端那份: ledScreenHost 换了, token 没有 (说明云端没这个字段)
    vi.resetModules()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('/api/prefs') && (init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify({ prefs: { ledScreenHost: '2.2.2.2' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { useStore } = await import('../src/store')
    const { useAuth } = await import('../src/auth')
    useAuth.setState({ user: { id: 1, username: 'u', isAdmin: false }, checked: true })

    await until(() => useStore.getState().ledScreenHost === '2.2.2.2')
    expect(useStore.getState().ledScreenHost).toBe('2.2.2.2')
    // 本地独有的字段保留 (没被云端那份空的盖掉)
    expect(readPrefs().ledScreenToken).toBe('local-token')
  })

  it('mergePrefs: 云端有值 → 用云端的; 云端 undefined → 留本地的', async () => {
    const { mergePrefs } = await import('../src/store')
    const merged = mergePrefs(
      { hand: 'left', volume: 0.5, ledScreenBrightness: 30 },
      { hand: 'right', volume: undefined, ledScreenBrightness: 0 },
    )
    expect(merged.hand).toBe('right')
    expect(merged.volume).toBe(0.5) // 云端没这个字段 → 留本地
    expect(merged.ledScreenBrightness).toBe(0) // 0 是有效值, 不是「没有」
  })
})

describe('本地文件 → profile 键迁移', () => {
  it('migrateLocalProfile: 旧键的内容搬到新键, 旧键删掉', async () => {
    const { migrateLocalProfile } = await import('../src/scoreProfile')
    localStorage.setItem(
      PROFILE_LS,
      JSON.stringify({
        'file:song.mid:123': { ignored: [1, 2], settings: { speed: 0.75 }, segments: [] },
      }),
    )
    migrateLocalProfile('file:song.mid:123', 'mine:u-7')

    expect(readProfile('file:song.mid:123')).toBeUndefined()
    expect(readProfile('mine:u-7').ignored).toEqual([1, 2])
    expect(readProfile('mine:u-7').settings.speed).toBe(0.75)
  })

  it('新键已经有内容 → 合并, 不覆盖新键的', async () => {
    const { migrateLocalProfile } = await import('../src/scoreProfile')
    localStorage.setItem(
      PROFILE_LS,
      JSON.stringify({
        'file:song.mid:123': { ignored: [1, 2], settings: { speed: 0.75 }, segments: [] },
        'mine:u-7': { ignored: [9], settings: { speed: 1 }, segments: [] },
      }),
    )
    migrateLocalProfile('file:song.mid:123', 'mine:u-7')
    expect(readProfile('mine:u-7').ignored).toEqual([1, 2, 9]) // 并集, 排好序
    expect(readProfile('mine:u-7').settings.speed).toBe(1) // 新键的值优先
  })

  it('旧键不存在 → 不动任何东西', async () => {
    const { migrateLocalProfile } = await import('../src/scoreProfile')
    localStorage.setItem(PROFILE_LS, JSON.stringify({ 'mine:u-1': { ignored: [1], settings: {}, segments: [] } }))
    migrateLocalProfile('file:none.mid:0', 'mine:u-1')
    expect(readProfile('mine:u-1').ignored).toEqual([1])
  })
})
