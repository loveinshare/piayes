// 点阵屏休眠 (2026-11-25 用户要求: 「给屏幕增加一个休眠模式」)
//
// 钉住三件事:
//   1. SleepTimer: 空闲到点就 due(), 收到音符就醒, 0 分钟 = 永不熄屏;
//   2. ScreenController: 熄屏时发 matrix.sleep {on:true} 并且**一帧都不推**;
//   3. 有音符 (notifyActivity) -> 发 matrix.sleep {on:false} -> 恢复推帧;
//      关掉「启用 LED 屏幕」(stop) -> 也发 matrix.sleep {on:true} (面板立刻灭).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { installCanvasShim } from './helpers/canvasShim'
import {
  SleepTimer,
  clampSleepMinutes,
  SLEEP_DEFAULT_MINUTES,
  SLEEP_MAX_MINUTES,
  SLEEP_OFF,
} from '../src/led/screen/sleepTimer'
import { ScreenController } from '../src/led/screen/ScreenController'
import type { ScreenSource } from '../src/led/screen/ScreenRenderer'

installCanvasShim()

// ---- 假的 WebSocket ----

interface TextOp {
  op: string
  args?: Record<string, unknown>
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

  /** 发出去的文本消息 (op 级别) */
  ops: TextOp[] = []
  /** 发出去的二进制帧数 */
  frames = 0
  closed = false

  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }

  send(data: unknown) {
    if (typeof data === 'string') {
      this.ops.push(JSON.parse(data) as TextOp)
    } else {
      this.frames++
    }
  }

  close() {
    this.closed = true
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code: 1000 })
  }

  /** 发了几个 matrix.sleep */
  sleepOps(): Array<Record<string, unknown> | undefined> {
    return this.ops.filter((o) => o.op === 'matrix.sleep').map((o) => o.args)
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

// ---- 假定时器 ----
//
// 注意: vite.config.ts 的 toFake 里**没有** requestAnimationFrame ——
// 推帧循环是 rAF 驱动的, 这里必须自己带上 (带全了才跟假时钟同步).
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

describe('休眠计时器 (SleepTimer)', () => {
  it('默认 5 分钟', () => {
    expect(SLEEP_DEFAULT_MINUTES).toBe(5)
    expect(new SleepTimer().getMinutes()).toBe(5)
  })

  it('夹到 0..120 之间', () => {
    expect(clampSleepMinutes(-1)).toBe(SLEEP_OFF)
    expect(clampSleepMinutes(0)).toBe(SLEEP_OFF)
    expect(clampSleepMinutes(1000)).toBe(SLEEP_MAX_MINUTES)
    expect(clampSleepMinutes(7)).toBe(7)
    expect(clampSleepMinutes(Number.NaN)).toBe(SLEEP_DEFAULT_MINUTES)
  })

  it('没到点不 due, 到点了 due', () => {
    const t = new SleepTimer(5, 0)
    expect(t.due(5 * 60_000 - 1)).toBe(false)
    expect(t.due(5 * 60_000)).toBe(true)
  })

  it('0 分钟 = 永不熄屏', () => {
    const t = new SleepTimer(0, 0)
    expect(t.due(10 * 60_000)).toBe(false)
  })

  it('notify 之后重新计时, 睡着时 notify 会醒', () => {
    const t = new SleepTimer(5, 0)
    expect(t.notify(1000)).toBe(false) // 没睡 -> 只是刷新计时
    expect(t.due(5 * 60_000)).toBe(false)
    t.sleep()
    expect(t.isAsleep()).toBe(true)
    expect(t.due(10 * 60_000)).toBe(false) // 已经睡了就不再 due
    expect(t.notify(10 * 60_000)).toBe(true) // 醒了
    expect(t.isAsleep()).toBe(false)
    expect(t.due(10 * 60_000 + 5 * 60_000)).toBe(true)
  })

  it('改时长后按新的算', () => {
    const t = new SleepTimer(5, 0)
    t.setMinutes(1, 0)
    expect(t.getMinutes()).toBe(1)
    expect(t.due(60_000)).toBe(true)
  })
})

describe('ScreenController 休眠', () => {
  let sleeps: Array<boolean | undefined> = []

  beforeEach(() => {
    FakeWebSocket.instances = []
    sleeps = []
    vi.useFakeTimers({ toFake: [...FAKE_TIMERS] })
    ;(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function makeController(sleepMinutes: number): ScreenController {
    const c = new ScreenController({
      routes: [{ url: 'ws://127.0.0.1:8081', kind: 'direct', local: true }],
      fps: 1, // 一秒一帧 —— 测试里不用 30fps (省得几千次渲染)
      screens: [1],
      sleepMinutes,
      getSource: () => EMPTY_SOURCE,
      onSleep: (asleep) => sleeps.push(asleep),
    })
    c.start()
    const ws = FakeWebSocket.instances[0]
    ws.onopen?.()
    return c
  }

  it('空闲到点 -> 发 matrix.sleep {on:true}, 并且不再推帧', () => {
    const c = makeController(1)
    const ws = FakeWebSocket.instances[0]

    vi.advanceTimersByTime(61_000)
    expect(sleeps).toContain(true)
    expect(c.isAsleep()).toBe(true)
    expect(ws.sleepOps()).toEqual([{ on: true }])

    const framesBefore = ws.frames
    vi.advanceTimersByTime(5_000)
    expect(ws.frames).toBe(framesBefore) // 睡着了一帧都不推
  })

  it('收到音符 -> 发 matrix.sleep {on:false} -> 恢复推帧', () => {
    const c = makeController(1)
    const ws = FakeWebSocket.instances[0]

    vi.advanceTimersByTime(61_000)
    expect(c.isAsleep()).toBe(true)
    const framesWhileAsleep = ws.frames

    c.notifyActivity()
    expect(c.isAsleep()).toBe(false)
    expect(sleeps[sleeps.length - 1]).toBe(false)
    expect(ws.sleepOps()).toEqual([{ on: true }, { on: false }])

    vi.advanceTimersByTime(3_000)
    expect(ws.frames).toBeGreaterThan(framesWhileAsleep) // 又开始推帧了
  })

  it('关掉「启用 LED 屏幕」-> 也发 matrix.sleep {on:true} (面板立刻灭)', () => {
    const c = makeController(5)
    const ws = FakeWebSocket.instances[0]

    c.stop()
    expect(ws.sleepOps()).toEqual([{ on: true }])
    expect(ws.closed).toBe(true)
  })

  it('0 分钟 (不熄屏) -> 一直不睡', () => {
    const c = makeController(0)
    const ws = FakeWebSocket.instances[0]
    vi.advanceTimersByTime(10 * 60_000)
    expect(c.isAsleep()).toBe(false)
    expect(ws.sleepOps()).toEqual([])
  })

  it('改了时长 -> 按新的算', () => {
    const c = makeController(60)
    c.setSleepMinutes(1)
    vi.advanceTimersByTime(61_000)
    expect(c.isAsleep()).toBe(true)
  })
})
