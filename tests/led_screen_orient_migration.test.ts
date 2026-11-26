// 点阵屏「摆放方向」的一次性迁移 (2026-11-16 起, 2026-11-24 改).
//
// ★ 2026-11-24: 前端的「画面左右翻转」**整个删掉了** —— 链的进线在哪边是
//   **接线**的事, 每个口可以各自不同, 一个全局开关表达不了; 改成树莓派那边
//   按接线配 `MATRIX_CHAIN_REV`. 所以这里只剩上下翻转 (面板倒装时开).
//
// 老存档里 `ledScreenVFlip` 一律 false —— 在四块屏上是错的, 用
// `ledScreenOrientV3` 做一次性修正; 用户自己切过之后 (带 V3 标记) 永久以存档为准。
// 老存档里的 `ledScreenFlip` / `ledScreenFlipV2` 现在是垃圾字段 —— 启动时清掉。
//
// store 是模块级单例（import 时就初始化），所以每个用例都 `vi.resetModules()`
// 后重新 import，用不同的 localStorage 模拟各种用户。

import { describe, it, expect, beforeEach, vi } from 'vitest'

const LS_KEY = 'piayes.prefs.v1'

function writePrefs(patch: Record<string, unknown>) {
  localStorage.setItem(LS_KEY, JSON.stringify(patch))
}
function readPrefs(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(LS_KEY) ?? '{}')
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

describe('点阵屏摆放方向的一次性迁移', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('老存档 (vflip=false, 没有 V3 标记) -> 纠正成 上下翻, 并写回', async () => {
    writePrefs({ ledScreenVFlip: false })
    const useStore = await loadStore()
    const st = useStore.getState()

    expect(st.ledScreenVFlip).toBe(true)
    expect(readPrefs().ledScreenVFlip).toBe(true)
    expect(readPrefs().ledScreenOrientV3).toBe(true)
  })

  it('老存档里的「左右翻转」字段被清掉 (前端已经不管左右了)', async () => {
    writePrefs({ ledScreenFlip: true, ledScreenFlipV2: true, ledScreenVFlip: false })
    const useStore = await loadStore()

    expect(readPrefs().ledScreenFlip).toBeUndefined()
    expect(readPrefs().ledScreenFlipV2).toBeUndefined()
    // store 里也没有这个状态了 —— 左右是树莓派那边配的
    expect((useStore.getState() as unknown as Record<string, unknown>).ledScreenFlip).toBeUndefined()
    expect(useStore.getState().ledScreenVFlip).toBe(true)
  })

  it('迁过的存档 -> 完全以用户存的方向为准', async () => {
    writePrefs({ ledScreenVFlip: false, ledScreenOrientV3: true })
    const useStore = await loadStore()
    expect(useStore.getState().ledScreenVFlip).toBe(false)
  })

  it('用户切过之后, 再启动不会被迁移改回去', async () => {
    writePrefs({ ledScreenOrientV3: true })
    let useStore = await loadStore()
    useStore.getState().setLedScreenVFlip(false)
    expect(readPrefs().ledScreenOrientV3).toBe(true)

    useStore = await loadStore() // 模拟刷新页面
    expect(useStore.getState().ledScreenVFlip).toBe(false)
  })

  it('全新用户 -> 默认 上下翻', async () => {
    const useStore = await loadStore()
    expect(useStore.getState().ledScreenVFlip).toBe(true)
  })
})
