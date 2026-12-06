// 点阵屏连不上时的回退 (2026-11-27)
//
// 钉住三件事:
//   1. 第一条路线 (直连树莓派) 没连上 -> **立刻**换第二条 (公网中转), 不等重试间隔;
//   2. 连上了就把当前走的路线告诉外面 (界面上显示「直连」还是「公网中转」);
//   3. 两条都不行 -> 等 2 秒, 从第一条重新来 (这样用户之后在浏览器里
//      授权了「本地网络访问」, 不用刷新页面就能切回直连).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { installCanvasShim } from './helpers/canvasShim'
import { ScreenController } from '../src/led/screen/ScreenController'
import type { ScreenRoute } from '../src/led/screen/screenRoute'
import type { ScreenSource } from '../src/led/screen/ScreenRenderer'

installCanvasShim()

// ---- 假的 WebSocket ----

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeWebSocket[] = []

  readyState = FakeWebSocket.OPEN
  binaryType = 'blob'
  bufferedAmount = 0
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onclose: ((ev: { code: number }) => void) | null = null

  constructor(
    public url: string,
    public protocols?: unknown,
    public options?: unknown,
  ) {
    FakeWebSocket.instances.push(this)
  }

  send(_data: unknown) {}
  close() {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code: 1000 })
  }
}

const EMPTY_SOURCE: ScreenSource = {
  song: null,
  t: 0,
  practiceHand: 'both',
  pressed: new Set<number>(),
  transpose: 0,
  noteStates: new Map<number, 'hit' | 'miss' | 'late'>(),
}

// 推帧循环是 rAF 驱动的 —— 假时钟必须带上 (vite.config.ts 的 toFake 里没有).
const FAKE_TIMERS = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'setImmediate',
  'clearImmediate',
  'Date',
  'performance',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const

const DIRECT: ScreenRoute = { url: 'ws://192.168.1.113:8081', kind: 'direct', local: true }
const PROXY: ScreenRoute = {
  url: 'wss://piano.loveinshare.tech/led-proxy/screen',
  kind: 'proxy',
}

describe('点阵屏连接回退', () => {
  let statuses: Array<{ connected: boolean; error: string | null; route: ScreenRoute | null }> = []

  function makeController(routes: ScreenRoute[]): ScreenController {
    const c = new ScreenController({
      routes,
      fps: 1,
      screens: [1],
      getSource: () => EMPTY_SOURCE,
      onStatus: (connected, error, route) => statuses.push({ connected, error, route }),
    })
    c.start()
    return c
  }

  beforeEach(() => {
    FakeWebSocket.instances = []
    statuses = []
    vi.useFakeTimers({ toFake: [...FAKE_TIMERS] })
    ;(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('先试直连', () => {
    makeController([DIRECT, PROXY])
    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(FakeWebSocket.instances[0].url).toBe(DIRECT.url)
  })

  it('直连没连上 -> 立刻换公网中转', () => {
    makeController([DIRECT, PROXY])
    // 还没 open 就断了 (浏览器拦了 / 树莓派没开)
    FakeWebSocket.instances[0].onclose?.({ code: 1006 })
    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(FakeWebSocket.instances[1].url).toBe(PROXY.url)
    expect(statuses.some((s) => s.error === '直连树莓派失败')).toBe(true)
  })

  it('中转连上了 -> 告诉外面走的是哪条路', () => {
    makeController([DIRECT, PROXY])
    FakeWebSocket.instances[0].onclose?.({ code: 1006 })
    FakeWebSocket.instances[1].onopen?.()
    const last = statuses[statuses.length - 1]
    expect(last.connected).toBe(true)
    expect(last.route?.kind).toBe('proxy')
  })

  it('直连连上了 -> 也是直连', () => {
    makeController([DIRECT, PROXY])
    FakeWebSocket.instances[0].onopen?.()
    const last = statuses[statuses.length - 1]
    expect(last.connected).toBe(true)
    expect(last.route?.kind).toBe('direct')
  })

  it('两条都不行 -> 2 秒后从第一条重来 (授权了就自动切直连)', () => {
    makeController([DIRECT, PROXY])
    FakeWebSocket.instances[0].onclose?.({ code: 1006 })
    FakeWebSocket.instances[1].onclose?.({ code: 1006 })
    expect(FakeWebSocket.instances).toHaveLength(2)

    vi.advanceTimersByTime(2000)
    expect(FakeWebSocket.instances).toHaveLength(3)
    expect(FakeWebSocket.instances[2].url).toBe(DIRECT.url)
  })

  it('直连卡着不动 (权限弹窗没人点) -> 6 秒后自己换公网中转', () => {
    makeController([DIRECT, PROXY])
    expect(FakeWebSocket.instances).toHaveLength(1)

    // 既没 open 也没 close —— Chrome 的权限弹窗挂着时就是这个状态
    vi.advanceTimersByTime(6000)
    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(FakeWebSocket.instances[1].url).toBe(PROXY.url)
    expect(statuses.some((s) => s.error === '直连树莓派超时')).toBe(true)
  })

  it('中转连上之后又断了 -> 重连时先试直连 (授权了就自动切回来)', () => {
    makeController([DIRECT, PROXY])
    FakeWebSocket.instances[0].onclose?.({ code: 1006 })
    FakeWebSocket.instances[1].onopen?.()
    FakeWebSocket.instances[1].onclose?.({ code: 1006 })

    vi.advanceTimersByTime(2000)
    expect(FakeWebSocket.instances).toHaveLength(3)
    expect(FakeWebSocket.instances[2].url).toBe(DIRECT.url)
  })
})
