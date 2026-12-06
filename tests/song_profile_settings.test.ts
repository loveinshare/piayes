// 每首曲子记住自己的练习参数 (2026-11-30 用户要求)
//
// 以前 profile 只记「忽略哪些音」; 现在还记这一首的**练习参数**:
//   播放/双手/左手/右手、等弹对再走 (wait)、抢先 (leadNext)、
//   速度、移调、容差 —— 打开这首曲子就恢复.
//
// 规矩:
//   - 打开曲子 → 恢复这一首记过的参数; **没记的项用全局设置** (不串味);
//   - 用户改了参数 → 写回这一首的 profile;
//   - 打开曲子**不改**全局设置 (那是账号的通用配置, 不该被顺手改掉).
//
// store 是模块级单例 (import 时就初始化), 所以每个用例 `vi.resetModules()`
// 后重新 import, 用不同的 localStorage 模拟各种用户.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'

const PROFILE_LS = 'piayes.scoreProfiles.v1'
const PREFS_LS = 'piayes.prefs.v1'

function writeProfile(key: string, value: unknown) {
  const all = JSON.parse(localStorage.getItem(PROFILE_LS) ?? '{}')
  all[key] = value
  localStorage.setItem(PROFILE_LS, JSON.stringify(all))
}

function readProfile(key: string):
  | { ignored?: number[]; settings?: Record<string, unknown>; segments?: { name: string; a: number; b: number }[] }
  | undefined {
  return JSON.parse(localStorage.getItem(PROFILE_LS) ?? '{}')[key]
}

function readPrefs(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(PREFS_LS) ?? '{}')
}

async function loadStore() {
  vi.resetModules()
  // 配置同步会打 /api —— 测试里挡掉
  vi.stubGlobal('fetch', () =>
    Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })),
  )
  const mod = await import('../src/store')
  return mod.useStore
}

describe('profile · 练习参数', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('老存档 (只有「忽略哪些音」那个数组) → 参数是空的, 忽略列表还在', async () => {
    vi.resetModules()
    localStorage.setItem(PROFILE_LS, JSON.stringify({ 'public:x': [1, 2, 3] }))
    const { localProfile } = await import('../src/scoreProfile')
    const p = localProfile('public:x')
    expect(p?.ignored).toEqual([1, 2, 3])
    expect(p?.settings).toEqual({})
  })

  it('不认识的键 / 越界的值 → 丢掉', async () => {
    vi.resetModules()
    const { localProfile } = await import('../src/scoreProfile')
    writeProfile('public:y', {
      ignored: [1],
      settings: {
        hand: 'nope', speed: 99, transpose: 30, toleranceMs: 5,
        wait: 'yes', evil: 1, leadNext: true,
      },
    })
    expect(localProfile('public:y')?.settings).toEqual({ leadNext: true })
  })

  it('只改「忽略哪些音」→ 记着的参数不丢 (合并, 不是覆盖)', async () => {
    vi.resetModules()
    const { saveLocalProfile, localProfile } = await import('../src/scoreProfile')
    saveLocalProfile('public:z', [1], { hand: 'left', speed: 0.5 })
    saveLocalProfile('public:z', [2])
    const p = localProfile('public:z')
    expect(p?.ignored).toEqual([2])
    expect(p?.settings).toEqual({ hand: 'left', speed: 0.5 })
  })

  it('打开曲子 → 恢复这一首记过的参数', async () => {
    writeProfile('public:a', {
      ignored: [],
      settings: {
        hand: 'right', wait: true, leadNext: true,
        speed: 0.75, transpose: -2, toleranceMs: 500,
      },
    })
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:a')
    const st = useStore.getState()
    expect(st.hand).toBe('right')
    expect(st.wait).toBe(true)
    expect(st.leadNext).toBe(true)
    expect(st.speed).toBe(0.75)
    expect(st.transpose).toBe(-2)
    expect(st.toleranceMs).toBe(500)
    // 填过的容差 → 直接当判定窗口
    expect(st.toleranceCustom).toBe(true)
  })

  it('这一首没记的参数 → 用全局设置 (不是上一首留下的)', async () => {
    localStorage.setItem(PREFS_LS, JSON.stringify({ hand: 'both', wait: false }))
    writeProfile('public:b', { ignored: [], settings: { hand: 'left' } })
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:b')
    const st = useStore.getState()
    expect(st.hand).toBe('left') // 记了的
    expect(st.wait).toBe(false) // 没记的 → 全局
  })

  it('改手别 → 写进这一首的 profile', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:c')
    useStore.getState().setHand('right')
    expect(readProfile('public:c')?.settings?.hand).toBe('right')
  })

  it('改速度 / 移调 / 容差 / 抢先 → 也写进这一首', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:d')
    useStore.getState().setSpeed(0.5)
    useStore.getState().setTranspose(-1)
    useStore.getState().setToleranceMsPersistent(420)
    useStore.getState().setLeadUserOverride(true)
    expect(readProfile('public:d')?.settings).toMatchObject({
      speed: 0.5,
      transpose: -1,
      toleranceMs: 420,
      leadNext: true,
    })
  })

  it('换到没 profile 的曲子 → 回到全局设置 (上一首的不留)', async () => {
    localStorage.setItem(PREFS_LS, JSON.stringify({ hand: 'both', wait: false }))
    writeProfile('public:e', { ignored: [], settings: { hand: 'left' } })
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:e')
    expect(useStore.getState().hand).toBe('left')
    useStore.getState().setSongProfileKey('public:f')
    expect(useStore.getState().hand).toBe('both')
  })

  it('打开曲子 → 不改全局设置 (账号的通用配置不被动)', async () => {
    localStorage.setItem(PREFS_LS, JSON.stringify({ hand: 'both' }))
    writeProfile('public:g', { ignored: [], settings: { hand: 'left' } })
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:g')
    expect(useStore.getState().hand).toBe('left') // 运行时是这一首的
    expect(readPrefs().hand).toBe('both') // 全局没动
  })

  it('没加载曲子时改参数 → 不存进任何 profile', async () => {
    const useStore = await loadStore()
    useStore.getState().setHand('left')
    expect(localStorage.getItem(PROFILE_LS)).toBeNull()
  })
})

describe('profile · 速度是每首自己的 (2026-12-03 用户报的 bug)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('这一首记过的速度 → 切回来还是那一档', async () => {
    writeProfile('public:s1', { ignored: [], settings: { speed: 0.5 } })
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:s1')
    expect(useStore.getState().speed).toBe(0.5)
  })

  it('切到**没记过速度**的曲子 → 回 1× (不沿用上一首的)', async () => {
    writeProfile('public:s2', { ignored: [], settings: { speed: 0.5 } })
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:s2')
    expect(useStore.getState().speed).toBe(0.5)
    useStore.getState().setSongProfileKey('public:s3') // 这首没记过 speed
    expect(useStore.getState().speed).toBe(1)
  })

  it('换到没记过的曲子 → 上一首的速度不串味', async () => {
    writeProfile('public:s4', { ignored: [], settings: { speed: 0.5 } })
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:s4')
    useStore.getState().setSongProfileKey('public:s5')
    expect(useStore.getState().speed).toBe(1)
    // 切回去 → 还是它自己的 0.5
    useStore.getState().setSongProfileKey('public:s4')
    expect(useStore.getState().speed).toBe(0.5)
  })

  it('还没加载曲子时设的速度 → 归给打开的第一首, 并记进它的 profile', async () => {
    const useStore = await loadStore()
    useStore.getState().setSpeed(0.75)
    expect(useStore.getState().speedUnassigned).toBe(0.75)
    expect(localStorage.getItem(PROFILE_LS)).toBeNull() // 还没归属 → 不写

    useStore.getState().setSongProfileKey('public:s6')
    expect(useStore.getState().speed).toBe(0.75)
    expect(readProfile('public:s6')?.settings?.speed).toBe(0.75)
    expect(useStore.getState().speedUnassigned).toBeNull() // 只被领走一次
  })

  it('那一档「还没归属的」只给第一首 —— 下一首不白捡', async () => {
    const useStore = await loadStore()
    useStore.getState().setSpeed(0.75)
    useStore.getState().setSongProfileKey('public:s7')
    useStore.getState().setSongProfileKey('public:s8')
    expect(useStore.getState().speed).toBe(1)
    expect(readProfile('public:s8')?.settings?.speed).toBeUndefined()
  })

  it('这一首自己记过速度 → 「还没归属的那一档」不覆盖它', async () => {
    writeProfile('public:s9', { ignored: [], settings: { speed: 0.5 } })
    const useStore = await loadStore()
    useStore.getState().setSpeed(0.75) // 还没归属的一档
    useStore.getState().setSongProfileKey('public:s9')
    expect(useStore.getState().speed).toBe(0.5)
    expect(useStore.getState().speedUnassigned).toBeNull() // 这一档被丢掉了, 不留给下一首
  })
})

describe('profile · 练习段落 (用户 2026-12-03: 存成练习段落, 自定义名称)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('存一段 → 记进这一首的 profile; 换回来还在', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:seg1')
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().setAbPoint('b', 6)
    useStore.getState().saveSegment('右手难点')

    const segs = useStore.getState().songSegments
    expect(segs).toHaveLength(1)
    expect(segs[0].name).toBe('右手难点')
    expect(segs[0].a).toBe(2)
    expect(segs[0].b).toBe(6)
    // 写进本地 profile 了
    expect(readProfile('public:seg1')?.segments?.[0]?.name).toBe('右手难点')

    // 换到别的曲子 → 这首的段落不该跟过去
    useStore.getState().setSongProfileKey('public:seg2')
    expect(useStore.getState().songSegments).toEqual([])
    // 换回来 → 还在
    useStore.getState().setSongProfileKey('public:seg1')
    expect(useStore.getState().songSegments[0].name).toBe('右手难点')
  })

  it('同名 → 覆盖 (不堆一堆重名的)', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:seg3')
    useStore.getState().setAbPoint('a', 0)
    useStore.getState().setAbPoint('b', 4)
    useStore.getState().saveSegment('难点')
    useStore.getState().setAbPoint('a', 8)
    useStore.getState().setAbPoint('b', 12)
    useStore.getState().saveSegment('难点')

    const segs = useStore.getState().songSegments
    expect(segs).toHaveLength(1)
    expect(segs[0].a).toBe(8)
    expect(segs[0].b).toBe(12)
  })

  it('删掉一段 → 从 profile 里也删掉', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:seg4')
    useStore.getState().setAbPoint('a', 0)
    useStore.getState().setAbPoint('b', 4)
    useStore.getState().saveSegment('删我')
    const id = useStore.getState().songSegments[0].id

    useStore.getState().deleteSegment(id)
    expect(useStore.getState().songSegments).toEqual([])
    expect(readProfile('public:seg4')?.segments).toEqual([])
  })

  it('载入一段 → A / B 设成那一段', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:seg5')
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().setAbPoint('b', 6)
    useStore.getState().saveSegment('第二段')
    const id = useStore.getState().songSegments[0].id

    // 先把 A / B 弄到别处
    useStore.getState().clearAb()
    useStore.getState().applySegment(id)
    expect(useStore.getState().abA).toBe(2)
    expect(useStore.getState().abB).toBe(6)
  })

  it('A / B 没都设 → 存不了', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:seg6')
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().saveSegment('只有 A')
    expect(useStore.getState().songSegments).toEqual([])
  })

  it('没名字 → 不存', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:seg7')
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().setAbPoint('b', 6)
    useStore.getState().saveSegment('   ')
    expect(useStore.getState().songSegments).toEqual([])
  })

  it('段落是**按曲子分**的 —— 另一首不受影响', async () => {
    const useStore = await loadStore()
    useStore.getState().setSongProfileKey('public:seg8')
    useStore.getState().setAbPoint('a', 0)
    useStore.getState().setAbPoint('b', 4)
    useStore.getState().saveSegment('只属于这一首')
    useStore.getState().setSongProfileKey('public:seg9')
    expect(useStore.getState().songSegments).toEqual([])
  })
})

describe('设置抽屉 · 这一首记着的', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    root.unmount()
    document.body.innerHTML = ''
  })

  it('列出这一首记着的参数', async () => {
    const useStore = await loadStore()
    const { SettingsDrawer } = await import('../src/ui/SettingsDrawer')
    useStore.setState({
      song: {
        notes: [],
        measures: [],
        bpms: [{ time: 0, bpm: 120 }],
        duration: 60,
        ppq: 480,
        hands: { left: 0, right: 1 },
        timeSignature: { numerator: 4, denominator: 4 },
        source: 'midi',
        title: 't',
      } as never,
      songProfileKey: 'public:a',
      songSettings: { hand: 'right', wait: true, speed: 0.75 },
    })
    root.render(React.createElement(SettingsDrawer, { open: true, onClose: () => {} } as never))
    await new Promise((r) => setTimeout(r, 50))
    const text = host.textContent ?? ''
    expect(text).toContain('这一首记着的')
    expect(text).toContain('右手')
    expect(text).toContain('等弹对再走')
    expect(text).toContain('0.75×')
  })
})
