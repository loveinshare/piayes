// 点阵屏「摆放方向」设置的迁移 (2026-11-28).
//
// ★ 2026-11-28 用户要求: 设置里**不再选**「渲染哪几块屏」「几个 HUB75 口」
//   —— 这两个是**接线的事实** (选错了树莓派那边得重配面板, 表现是半个面板不亮);
//   「上下翻转」也删掉了 —— 面板是**倒装**的, 那是接线的事实, 写死在代码里;
//   换成一个「整体旋转 180°」开关 (ledScreenRotate180).
//
// 所以现在的迁移规则很干脆: 老存档里那些字段全是垃圾, 启动时清掉;
//   新的 `ledScreenRotate180` 默认 false (老用户看到的画面跟今天一样).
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

/** 连 auth 一起重新 import (要手动把 user 塞进去才能拉账号那份 prefs). */
async function loadStoreWithAuth() {
  vi.resetModules()
  vi.stubGlobal('fetch', () =>
    Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })),
  )
  const store = await import('../src/store')
  const auth = await import('../src/auth')
  return { useStore: store.useStore, pullServerPrefs: store.pullServerPrefs, useAuth: auth.useAuth }
}

describe('点阵屏摆放设置的迁移', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('老存档里的「左右翻转」字段被清掉 (前端已经不管左右了)', async () => {
    writePrefs({ ledScreenFlip: true, ledScreenFlipV2: true })
    const useStore = await loadStore()

    expect(readPrefs().ledScreenFlip).toBeUndefined()
    expect(readPrefs().ledScreenFlipV2).toBeUndefined()
    // store 里也没有这个状态了 —— 左右是树莓派那边配的
    expect((useStore.getState() as unknown as Record<string, unknown>).ledScreenFlip).toBeUndefined()
  })

  it('老存档里的「上下翻转」「屏数」「口数」都被清掉', async () => {
    writePrefs({
      ledScreenVFlip: true,
      ledScreenOrientV3: true,
      ledScreenScreens: [1, 2],
      ledScreenPorts: 1,
    })
    const useStore = await loadStore()

    expect(readPrefs().ledScreenVFlip).toBeUndefined()
    expect(readPrefs().ledScreenOrientV3).toBeUndefined()
    expect(readPrefs().ledScreenScreens).toBeUndefined()
    expect(readPrefs().ledScreenPorts).toBeUndefined()
    // store 里也没有这些状态了 —— 接线的事实, 写死在代码里了
    const st = useStore.getState() as unknown as Record<string, unknown>
    expect(st.ledScreenVFlip).toBeUndefined()
    expect(st.ledScreenScreens).toBeUndefined()
    expect(st.ledScreenPorts).toBeUndefined()
  })

  it('老存档里存着的「整体旋转 180°」保留 (用户自己切过就听用户的)', async () => {
    writePrefs({ ledScreenRotate180: true })
    const useStore = await loadStore()
    expect(useStore.getState().ledScreenRotate180).toBe(true)
  })

  it('用户切过之后, 再启动不会被改回去', async () => {
    let useStore = await loadStore()
    useStore.getState().setLedScreenRotate180(true)
    expect(readPrefs().ledScreenRotate180).toBe(true)

    useStore = await loadStore() // 模拟刷新页面
    expect(useStore.getState().ledScreenRotate180).toBe(true)
  })

  it('全新用户 -> 默认不旋转', async () => {
    const useStore = await loadStore()
    expect(useStore.getState().ledScreenRotate180).toBe(false)
  })

  // 账号里存的那份 prefs 也可能有垃圾字段 —— 合并时得摘掉, 免得又推回去.
  it('账号那份里的垃圾字段合并时被摘掉', async () => {
    const { useStore, pullServerPrefs, useAuth } = await loadStoreWithAuth()
    useAuth.setState({ user: { id: 1, username: 'u', isAdmin: false } })
    // GET /api/prefs 回到的是老版本存的那份 (带垃圾字段)
    vi.stubGlobal('fetch', (input: unknown) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url.includes('/api/prefs')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ prefs: { ledScreenVFlip: true, ledScreenScreens: [1, 2], ledScreenRotate180: true } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }
      return Promise.resolve(new Response('{}', { status: 200 }))
    })
    await pullServerPrefs()
    // 账号那份确实拉下来了 (新字段在) —— 但垃圾字段被摘掉了
    expect(readPrefs().ledScreenRotate180).toBe(true)
    expect(readPrefs().ledScreenVFlip).toBeUndefined()
    expect(readPrefs().ledScreenScreens).toBeUndefined()
    expect(useStore.getState().ledScreenRotate180).toBe(true)
  })
})
