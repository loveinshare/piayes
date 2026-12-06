// AB 段的界面 —— 进度条上的旗子 + 右键菜单 (用户 2026-12-03 要求).
//
// 测的是**看得见摸得着**的部分:
//   - 进度条上画出小节号;
//   - 设了 A / B → 出现两个旗子 (可拖);
//   - 右键进度条 → 出菜单 → 「设 A 点」/「设 B 点」/「清除 AB」都管用;
//   - 设 B 时没设过 A → A 落在曲头 (从第 1 小节开始练).

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from '../src/store'
import { Transport } from '../src/ui/Transport'
import { AbContextMenu, type AbMenuTarget } from '../src/ui/AbContextMenu'
import type { Song, SongNote } from '../src/types'

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms))

// jsdom 没有 ResizeObserver, 而且 getBoundingClientRect 全是 0 ——
// 进度条靠它算宽度 (刻度/旗子的位置) 和光标处的时间, 这里都补上.
beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ left: 0, top: 0, right: 800, bottom: 38, width: 800, height: 38, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
  )
  // jsdom 的 clientWidth 恒为 0 —— 进度条靠它算宽度 (刻度/小节号画不画)
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 800,
  })
})

/** 一首 4 小节的曲子 (每小节 2 秒, 总共 8 秒). */
function makeSong(): Song {
  const notes: SongNote[] = []
  return {
    notes,
    measures: [0, 1, 2, 3].map((i) => ({ number: i + 1, time: i * 2, duration: 2 })),
    bpms: [{ time: 0, bpm: 120 }],
    duration: 8,
    ppq: 480,
    hands: { left: 0, right: 0 },
    timeSignature: { numerator: 4, denominator: 4 },
    source: 'midi',
  }
}

/** 轮询直到 fn 返回真值, 最多等 timeoutMs; 超时返回最后一次的值 (null). */
async function waitFor<T>(fn: () => T | null, timeoutMs = 2000): Promise<T | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() > deadline) return null
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** 进度条的轨道 (右键菜单挂在那儿). */
function track(host: HTMLElement): HTMLElement {
  const el = host.querySelector('[data-ab-track]')
  expect(el, '进度条轨道没渲染出来').toBeTruthy()
  return el as HTMLElement
}

/** 菜单里的那个按钮. */
function menuBtn(host: HTMLElement, text: string): HTMLButtonElement {
  const btn = [...host.querySelectorAll('button')].find((b) =>
    (b.textContent ?? '').includes(text),
  )
  expect(btn, `菜单里没有「${text}」`).toBeTruthy()
  return btn as HTMLButtonElement
}

describe('Transport · AB 段', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    localStorage.clear()
    useStore.setState({
      song: makeSong(),
      abA: null,
      abB: null,
      abLoops: 0,
      songProfileKey: 'public:test',
      songSegments: [],
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(
      React.createElement(Transport, {
        onPlay: () => {},
        onPause: () => {},
        onRestart: () => {},
        onSeek: () => {},
        duration: 8,
        currentTime: 0,
      }),
    )
    await wait()
    // 进度条宽度是 useEffect 里**一次性**读的 clientWidth (ResizeObserver 的
    // stub 不回调) —— 首次挂载时 React 18 的并发渲染可能还没跑完 effect,
    // trackW 停在 0 → 小节号一个都不画. 等它真的出现, 别死等固定时长.
    await waitFor(() => host.querySelectorAll('button').length > 2)
  })

  afterEach(() => {
    root.unmount()
    document.body.innerHTML = ''
  })

  it('进度条上画出小节号', () => {
    const nums = [...host.querySelectorAll('button')].map((b) => b.textContent)
    expect(nums).toContain('1')
    expect(nums).toContain('2')
  })

  it('没设 AB → 没有旗子', () => {
    expect(host.querySelectorAll('svg[aria-label$="点"]').length).toBe(0)
  })

  it('设了 A / B → 出现两个旗子', async () => {
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().setAbPoint('b', 6)
    await wait()
    const flags = [...host.querySelectorAll('svg[aria-label$="点"]')] as SVGSVGElement[]
    expect(flags.length).toBe(2)
    expect(flags.map((f) => f.getAttribute('aria-label')).sort()).toEqual(['A 点', 'B 点'])
  })

  it('右键进度条 → 出菜单; 「设 A 点」把 A 设到光标处', async () => {
    const el = track(host)
    const rect = el.getBoundingClientRect()
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        clientX: rect.left + rect.width * 0.5,
        clientY: rect.top + 10,
      }),
    )
    await wait()
    expect(menuBtn(host, '设 A 点')).toBeTruthy()

    menuBtn(host, '设 A 点').click()
    await wait()
    // 光标在中间 → 大概第 3 小节 (4 秒)
    expect(useStore.getState().abA).toBeGreaterThan(2)
    expect(useStore.getState().abA).toBeLessThan(6)
  })

  it('菜单里「设 B 点」时没设过 A → A 落在曲头', async () => {
    const el = track(host)
    const rect = el.getBoundingClientRect()
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        clientX: rect.left + rect.width * 0.75,
        clientY: rect.top + 10,
      }),
    )
    await wait()
    expect(menuBtn(host, 'A 从头'), '菜单里没提示「A 从头」').toBeTruthy()
    menuBtn(host, '设 B 点').click()
    await wait()
    expect(useStore.getState().abA).toBe(0)
    expect(useStore.getState().abB).toBeGreaterThan(4)
  })

  it('「清除 AB」把两个点都清掉', async () => {
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().setAbPoint('b', 6)
    await wait()
    const el = track(host)
    const rect = el.getBoundingClientRect()
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        clientX: rect.left + rect.width * 0.5,
        clientY: rect.top + 10,
      }),
    )
    await wait()
    menuBtn(host, '清除 AB').click()
    await wait()
    expect(useStore.getState().abA).toBeNull()
    expect(useStore.getState().abB).toBeNull()
  })
})

describe('Transport · 练习段落 (存进这一首的 profile)', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    localStorage.clear()
    useStore.setState({
      song: makeSong(),
      abA: null,
      abB: null,
      abLoops: 0,
      songProfileKey: 'public:test',
      songSegments: [],
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(
      React.createElement(Transport, {
        onPlay: () => {},
        onPause: () => {},
        onRestart: () => {},
        onSeek: () => {},
        duration: 8,
        currentTime: 0,
      }),
    )
    await wait()
    // 进度条宽度是 useEffect 里**一次性**读的 clientWidth (ResizeObserver 的
    // stub 不回调) —— 首次挂载时 React 18 的并发渲染可能还没跑完 effect,
    // trackW 停在 0 → 小节号一个都不画. 等它真的出现, 别死等固定时长.
    await waitFor(() => host.querySelectorAll('button').length > 2)
  })

  afterEach(() => {
    root.unmount()
    document.body.innerHTML = ''
  })

  /** 右键进度条 → 出菜单. */
  async function openMenu(at = 0.5) {
    const el = track(host)
    const rect = el.getBoundingClientRect()
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        clientX: rect.left + rect.width * at,
        clientY: rect.top + 10,
      }),
    )
    await wait()
  }

  it('存成练习段落 → 起个名字 → 存进这一首', async () => {
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().setAbPoint('b', 6)
    await wait()
    await openMenu()

    menuBtn(host, '存成练习段落').click()
    await wait()
    const input = host.querySelector('input[aria-label="练习段落的名字"]') as HTMLInputElement
    expect(input, '没弹出起名字的输入框').toBeTruthy()
    // 自己起名字
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!
    setter.call(input, '右手难点')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await wait()

    menuBtn(host, '存进这一首').click()
    await wait()
    const segs = useStore.getState().songSegments
    expect(segs).toHaveLength(1)
    expect(segs[0].name).toBe('右手难点')
    expect(segs[0].a).toBe(2)
    expect(segs[0].b).toBe(6)
  })

  it('存好的段落列在菜单里 → 点一下就载入 (设 A / B)', async () => {
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().setAbPoint('b', 6)
    useStore.getState().saveSegment('第二段')
    await wait()
    useStore.getState().clearAb()
    await wait()

    await openMenu()
    const btn = menuBtn(host, '第二段')
    expect(btn).toBeTruthy()
    btn.click()
    await wait()
    expect(useStore.getState().abA).toBe(2)
    expect(useStore.getState().abB).toBe(6)
  })

  it('菜单里的 ✕ 把这一段删掉', async () => {
    useStore.getState().setAbPoint('a', 2)
    useStore.getState().setAbPoint('b', 6)
    useStore.getState().saveSegment('删我')
    await wait()

    await openMenu()
    const del = host.querySelector('button[aria-label="删除练习段落 删我"]') as HTMLButtonElement
    expect(del, '菜单里没有删除按钮').toBeTruthy()
    del.click()
    await wait()
    expect(useStore.getState().songSegments).toEqual([])
  })
})

describe('AbContextMenu · 小节号上右键 (A = 小节起点, B = 小节末尾)', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    localStorage.clear()
    useStore.setState({
      song: makeSong(),
      abA: null,
      abB: null,
      abLoops: 0,
      songProfileKey: 'public:test',
      songSegments: [],
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await wait()
    // 进度条宽度是 useEffect 里**一次性**读的 clientWidth (ResizeObserver 的
    // stub 不回调) —— 首次挂载时 React 18 的并发渲染可能还没跑完 effect,
    // trackW 停在 0 → 小节号一个都不画. 等它真的出现, 别死等固定时长.
    await waitFor(() => host.querySelectorAll('button').length > 2)
  })

  afterEach(() => {
    root.unmount()
    document.body.innerHTML = ''
  })

  /** 弹菜单 —— target 带 aTime / bTime (小节号右键时: 起点 / 末尾). */
  async function open(target: Partial<AbMenuTarget> = {}) {
    root.render(
      React.createElement(AbContextMenu, {
        target: { x: 100, y: 100, time: 2, ...target },
        onClose: () => {},
      }),
    )
    await wait()
  }

  it('「设 A 点」→ 小节的起点;「设 B 点」→ 小节的末尾', async () => {
    // 第 3 小节: 起点 4 秒, 末尾 6 秒
    await open({ aTime: 4, bTime: 6, label: '第 3 小节' })
    menuBtn(host, '设 A 点').click()
    await wait()
    expect(useStore.getState().abA).toBe(4)

    await open({ aTime: 4, bTime: 6, label: '第 3 小节' })
    menuBtn(host, '设 B 点').click()
    await wait()
    expect(useStore.getState().abB).toBe(6)
  })

  it('进度条上右键 (不传 aTime / bTime) → A 和 B 都是光标处', async () => {
    await open({ time: 5 })
    menuBtn(host, '设 A 点').click()
    await wait()
    expect(useStore.getState().abA).toBe(5)

    await open({ time: 5 })
    menuBtn(host, '设 B 点').click()
    await wait()
    expect(useStore.getState().abB).toBe(5)
  })
})
