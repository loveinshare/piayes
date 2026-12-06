// 屏幕常亮 (Screen Wake Lock) —— 用户 2026-12-02: 「能不能再加上网页运行时
// 不要休眠屏幕的能力（尽量）」.
//
// 「尽量」= best effort:
//   - 浏览器不支持 (iOS Safari) → 不做事, 只是开关置灰;
//   - 申请被拒 → 不做事, 不报错;
//   - 页面切到后台 → 浏览器自己释放锁; 切回前台要**重新申请**.
//
// 钉住这三条 + 状态回报 (界面上要显示「现在到底锁上了没」).

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setupWakeLock } from '../src/util/wakeLock'

/** 假的 navigator.wakeLock —— 记录申请/释放次数. */
function installWakeLock() {
  const calls = { requests: 0, releases: 0 }
  const listeners = new Map<string, () => void>()
  const sentinel = {
    released: false,
    release: async () => {
      calls.releases++
      sentinel.released = true
    },
    addEventListener: (type: string, fn: () => void) => {
      listeners.set(type, fn)
    },
    removeEventListener: (type: string) => {
      listeners.delete(type)
    },
  }
  const nav = globalThis.navigator as unknown as { wakeLock?: unknown }
  nav.wakeLock = {
    request: async (_type: string) => {
      calls.requests++
      return sentinel
    },
  }
  return {
    calls,
    sentinel,
    /** 模拟浏览器在页面切后台时释放锁. */
    fireRelease: () => listeners.get('release')?.(),
    restore: () => {
      delete nav.wakeLock
    },
  }
}

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms))

describe('屏幕常亮 · Wake Lock', () => {
  let fake: ReturnType<typeof installWakeLock> | null

  beforeEach(() => {
    fake = null
    // jsdom 里 document.visibilityState 默认是 'visible'
  })

  afterEach(() => {
    fake?.restore()
  })

  it('浏览器不支持 → 不抛, 回报 supported=false', async () => {
    const nav = globalThis.navigator as unknown as { wakeLock?: unknown }
    delete nav.wakeLock
    const seen: { locked: boolean; supported: boolean }[] = []
    const cleanup = setupWakeLock((locked, supported) => seen.push({ locked, supported }))
    await wait()
    expect(seen).toEqual([{ locked: false, supported: false }])
    cleanup()
  })

  it('支持时 → 申请锁, 回报 locked=true', async () => {
    fake = installWakeLock()
    const seen: { locked: boolean; supported: boolean }[] = []
    const cleanup = setupWakeLock((locked, supported) => seen.push({ locked, supported }))
    await wait()
    expect(fake.calls.requests).toBe(1)
    expect(seen[seen.length - 1]).toEqual({ locked: true, supported: true })
    cleanup()
  })

  it('清理 → 释放锁', async () => {
    fake = installWakeLock()
    const cleanup = setupWakeLock()
    await wait()
    cleanup()
    expect(fake.calls.releases).toBe(1)
  })

  it('切回前台 → 重新申请 (浏览器在后台释放了锁)', async () => {
    fake = installWakeLock()
    const seen: { locked: boolean; supported: boolean }[] = []
    const cleanup = setupWakeLock((locked, supported) => seen.push({ locked, supported }))
    await wait()
    expect(fake.calls.requests).toBe(1)

    // 浏览器在页面切后台时把锁释放了
    fake.fireRelease()
    await wait()
    expect(seen[seen.length - 1].locked).toBe(false)

    // 切回前台 → 再申请一次
    document.dispatchEvent(new Event('visibilitychange'))
    await wait()
    expect(fake.calls.requests).toBe(2)
    expect(seen[seen.length - 1].locked).toBe(true)
    cleanup()
  })

  it('申请被拒 → 不抛, 回报 locked=false', async () => {
    const nav = globalThis.navigator as unknown as { wakeLock?: unknown }
    nav.wakeLock = {
      request: async () => {
        throw new Error('NotAllowedError')
      },
    }
    const seen: { locked: boolean; supported: boolean }[] = []
    const cleanup = setupWakeLock((locked, supported) => seen.push({ locked, supported }))
    await wait()
    expect(seen[seen.length - 1]).toEqual({ locked: false, supported: true })
    cleanup()
    delete nav.wakeLock
  })
})
