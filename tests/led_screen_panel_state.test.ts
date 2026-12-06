// 连上之后先问面板现在的版面 (2026-11-28)
//
// 背景: 面板是**一块**硬件 —— 它跑的是几个口、几条链、什么亮度, 是物理事实.
// 客户端连上来只是接管画面, 不该顺手把面板重新配置:
//   换了口数 = 换了链 = 树莓派要重启 led_anim = 面板黑一下再亮,
//   而且按错的口数画出来是半块黑 (用户说的「亮度会减少」+「闪屏」).
// 两个客户端各带各的亮度也一样 —— 谁后连上谁改面板的亮度, 面板就一亮一暗.
//
// 钉住五件事:
//   1. init 之前先问 status, 面板配过就照它的口数来 (树莓派不用重启 led_anim);
//   2. 面板的亮度也照搬 —— 不跟别的客户端抢亮度;
//   3. 面板从没配过 (刚重启) -> 用自己的设置 (口数 + 亮度都带上);
//   4. 问不到 (老树莓派不认 status) -> 2 秒后按自己的设置来, 不卡死;
//   5. status 回的东西不认识 -> 当没问着, 按自己的设置来.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { installCanvasShim } from './helpers/canvasShim'
import { ScreenController } from '../src/led/screen/ScreenController'
import type { ScreenSource } from '../src/led/screen/ScreenRenderer'

installCanvasShim()

/** 面板现在的样子 (树莓派 status 回的东西) */
interface PanelState {
  parallel: number
  chain: number
  brightness: number
  running: boolean
  screens?: number[]
}

/** 面板配过之后的样子 —— 2 个口 / 54% / led_anim 活着 */
const PANEL_READY: PanelState = {
  parallel: 2,
  chain: 4,
  brightness: 54,
  running: true,
  screens: [1, 2, 3, 4],
}
/** 面板从没配过 (树莓派刚重启) —— chain=0, 报的是默认值 */
const PANEL_FRESH: PanelState = {
  parallel: 1,
  chain: 0,
  brightness: 100,
  running: false,
  screens: [],
}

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

  /** 发出去的文本消息 */
  ops: Array<{ id: number; op: string; args?: Record<string, unknown> }> = []
  /** 发出去的二进制帧数 */
  frames = 0
  /** status 的回包内容 */
  statusResult: unknown = PANEL_READY
  /** 不回答 status (老树莓派) */
  silent = false

  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }

  send(data: unknown) {
    if (typeof data === 'string') {
      const msg = JSON.parse(data) as { id: number; op: string; args?: Record<string, unknown> }
      this.ops.push(msg)
      if (msg.op === 'status' && !this.silent) {
        this.onmessage?.({
          data: JSON.stringify({ id: msg.id, ok: true, result: this.statusResult }),
        })
      }
    } else {
      this.frames++
    }
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code: 1000 })
  }

  /** 发出去的 matrix.init (没有就 null) */
  init(): { id: number; op: string; args?: Record<string, unknown> } | null {
    return this.ops.find((o) => o.op === 'matrix.init') ?? null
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

describe('连上先问面板的版面', () => {
  beforeEach(() => {
    FakeWebSocket.instances = []
    vi.useFakeTimers({ toFake: [...FAKE_TIMERS] })
    ;(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /**
   * 起一个控制器并连上.
   *
   * 面板的样子要在 onopen **之前**设好 —— status 是连上之后才问的.
   */
  function connect(opts: {
    ports?: number
    brightness?: number
    panel?: PanelState | 'garbage'
    silent?: boolean
  }): { ctrl: ScreenController; ws: FakeWebSocket } {
    const ctrl = new ScreenController({
      routes: [{ url: 'ws://127.0.0.1:8081', kind: 'direct', local: true }],
      fps: 1,
      screens: [1, 2, 3, 4],
      ports: opts.ports ?? 1,
      brightness: opts.brightness ?? 60,
      getSource: () => EMPTY_SOURCE,
    })
    ctrl.start()
    const ws = FakeWebSocket.instances[0]
    if (opts.panel === 'garbage') ws.statusResult = { foo: 1 }
    else if (opts.panel) ws.statusResult = opts.panel
    ws.silent = opts.silent ?? false
    ws.onopen?.()
    return { ctrl, ws }
  }

  it('面板现在是 2 个口 -> init 照它的来 (树莓派就不用重启 led_anim)', () => {
    const { ws } = connect({ ports: 1 })
    const init = ws.init()
    expect(init).not.toBeNull()
    expect(init?.args?.parallel).toBe(2)
    // 4 屏 2 口 = 256x128 (不是 1 口那条 512x64 的链)
    expect(init?.args?.width).toBe(256)
    expect(init?.args?.height).toBe(128)
  })

  it('面板的亮度也照搬 -> 不跟别的客户端抢亮度', () => {
    const { ws } = connect({ ports: 2, brightness: 60 })
    expect(ws.init()?.args?.brightness).toBe(54) // 面板现在是 54
  })

  it('面板从没配过 (刚重启) -> 用自己的设置 (口数 + 亮度都带上)', () => {
    const { ws } = connect({ ports: 2, brightness: 54, panel: PANEL_FRESH })
    const init = ws.init()
    expect(init?.args?.parallel).toBe(2)
    expect(init?.args?.brightness).toBe(54)
  })

  it('问不到面板 (老树莓派不认 status) -> 2 秒后按自己的设置来', () => {
    const { ws } = connect({ ports: 2, brightness: 54, silent: true })
    expect(ws.init()).toBeNull() // 还没问完, 先不 init

    vi.advanceTimersByTime(2000)
    expect(ws.init()?.args?.parallel).toBe(2)
    expect(ws.init()?.args?.brightness).toBe(54)
  })

  it('status 回的是不认识的东西 -> 当没问着, 按自己的设置来', () => {
    const { ws } = connect({ ports: 2, brightness: 54, panel: 'garbage' })
    const init = ws.init()
    expect(init?.args?.parallel).toBe(2)
    expect(init?.args?.brightness).toBe(54)
  })

  it('面板配过但 led_anim 活着 -> 也照它的来', () => {
    const { ws } = connect({
      ports: 1,
      brightness: 60,
      panel: { parallel: 2, chain: 4, brightness: 54, running: true, screens: [1, 2, 3, 4] },
    })
    expect(ws.init()?.args?.parallel).toBe(2)
  })

  it('面板只渲染 1/2 号屏 -> 也照它的来 (链长跟着变, 变了要重启 led_anim)', () => {
    const { ws } = connect({
      ports: 2,
      brightness: 54,
      panel: { parallel: 2, chain: 2, brightness: 54, running: true, screens: [1, 2] },
    })
    expect(ws.init()?.args?.screens).toEqual([1, 2])
    // 2 屏 2 口 = 128x128
    expect(ws.init()?.args?.width).toBe(128)
  })

  // ★ 2026-11-28: 「上下翻转」删掉了 —— 面板倒装是接线的事实, 写死在程序里.
  //   发给树莓派的 init 只带「整体旋转 180°」这个开关.
  it('init 只带 rotate180, 不再带 vflip', () => {
    const { ws } = connect({ ports: 2, brightness: 54 })
    expect(ws.init()?.args?.rotate180).toBe(false)
    expect(ws.init()?.args?.vflip).toBeUndefined()
  })
})
