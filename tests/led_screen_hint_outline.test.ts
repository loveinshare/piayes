// 点阵屏上的两个新效果 (用户 2026-12-02 要求)
//
//   1. **超时提示**: 欠着超过 1 秒没弹对的音, 音条开始闪 (一秒两次) ——
//      和网页端**同步** (两边读引擎算出的同一份 elapsed, 相位一致).
//   2. **忽略样式 = 虚框**: 面板上也要画空心框 (网页端是虚线框).
//
// 渲染结果用 tests/helpers/canvasShim.ts 的假画布读像素.

import { describe, it, expect, beforeAll } from 'vitest'
import { installCanvasShim } from './helpers/canvasShim'
import { ScreenRenderer } from '../src/led/screen/ScreenRenderer'
import {
  CANVAS_W,
  SCREEN_H,
  MARGIN_X,
  WHITE_KEY_W,
} from '../src/led/screen/screenConfig'
import { whiteKeyIndex, hintColor } from '../src/render/colors'
import { hintFactor } from '../src/engine/timeoutHint'
import { DEFAULT_SCREEN_COLORS } from '../src/led/screen/screenConfig'

const song = {
  notes: [
    { midiNote: 60, time: 0.9, duration: 0.4, track: 1, hand: 'right' }, // C4 白键
  ],
  hands: { left: 0, right: 1 },
} as never

/** 音条的 x 范围 (跟渲染器同一套算式: 白键 = whiteKeyIndex*W + 1, 宽 W-2). */
function barX(midi: number) {
  const x = MARGIN_X + whiteKeyIndex(midi) * WHITE_KEY_W + 1
  return [Math.round(x), Math.round(x + WHITE_KEY_W - 2)]
}

function render(src: Record<string, unknown>) {
  const r = new ScreenRenderer()
  r.render({
    song,
    t: 1.0,
    practiceHand: 'both',
    pressed: new Set(),
    transpose: 0,
    noteStates: new Map(),
    ...src,
  } as never)
  return r.snapshot().data
}

function at(d: Uint8ClampedArray, x: number, y: number) {
  const i = (y * CANVAS_W + x) * 4
  return [d[i], d[i + 1], d[i + 2]]
}

function hex(rgb: number[]) {
  return '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join('')
}

describe('点阵屏: 超时提示 + 忽略虚框', () => {
  beforeAll(() => {
    installCanvasShim()
  })

  it('超时的音条被提亮 (和网页端同一个 hintColor)', () => {
    // 不提示 → 原色
    const plain = render({ timeoutHints: new Map(), hintStyle: 'off', hintPeak: 2 })
    const [x0] = barX(60)
    const base = DEFAULT_SCREEN_COLORS.rightWhite // #ff0000
    // 音条在命中线附近 —— 找一行有颜色的
    let y = -1
    for (let yy = 0; yy < SCREEN_H - 16; yy++) {
      if (hex(at(plain, x0 + 1, yy)) === base) { y = yy; break }
    }
    expect(y, '没找到音条').toBeGreaterThanOrEqual(0)
    expect(hex(at(plain, x0 + 1, y))).toBe(base)

    // 提示 (峰值相位: elapsed 1000ms → 相位 0) → 提亮
    const m = hintFactor(1000, 'highlight', 2) // 峰顶 = 2 倍
    expect(m).toBe(2)
    const lit = render({
      timeoutHints: new Map([[0, 1000]]),
      hintStyle: 'highlight',
      hintPeak: 2,
    })
    const want = hintColor(base, m)
    expect(hex(at(lit, x0 + 1, y))).toBe(want)
    expect(want).not.toBe(base)
  })

  it('★ 提示的谷底比普通暗 —— 点阵屏「看得出反应」全靠这个', () => {
    // 用户报「超时提醒在 led 屏幕上没反应」: 以前只有「往白里混」,
    // 饱和红 #ff0000 混 40% 白 = #ff6666, 树莓派再按 35% 缩放 → (89,36,36)
    // vs (89,0,0) —— 肉眼看不出. 谷底压暗才有亮度落差.
    const plain = render({ timeoutHints: new Map(), hintStyle: 'off', hintPeak: 2 })
    const [x0] = barX(60)
    const base = DEFAULT_SCREEN_COLORS.rightWhite
    let y = -1
    for (let yy = 0; yy < SCREEN_H - 16; yy++) {
      if (hex(at(plain, x0 + 1, yy)) === base) { y = yy; break }
    }
    expect(y, '没找到音条').toBeGreaterThanOrEqual(0)

    // 谷底相位: elapsed 1250ms → 相位 250ms → 后半周期 = 1/peak
    const m = hintFactor(1250, 'highlight', 2)
    expect(m).toBe(0.5)
    const dim = render({
      timeoutHints: new Map([[0, 1250]]),
      hintStyle: 'highlight',
      hintPeak: 2,
    })
    const want = hintColor(base, m)
    expect(hex(at(dim, x0 + 1, y))).toBe(want)
    expect(want).not.toBe(base)

    // 面板上是**红通道**说了算 —— 亮度差必须够大才看得见
    const redOf = (h: string) => parseInt(h.slice(1, 3), 16)
    expect(redOf(base) / redOf(want)).toBeGreaterThan(1.8)
  })

  it('提示关掉 → 就是原色', () => {
    const d = render({
      timeoutHints: new Map([[0, 1000]]),
      hintStyle: 'off',
      hintPeak: 2,
    })
    const [x0] = barX(60)
    const base = DEFAULT_SCREEN_COLORS.rightWhite
    let found = false
    for (let yy = 0; yy < SCREEN_H - 16; yy++) {
      if (hex(at(d, x0 + 1, yy)) === base) { found = true; break }
    }
    expect(found).toBe(true)
  })

  it('忽略样式 = 虚框 → 面板上画空心框 (中间是背景色)', () => {
    const d = render({
      ignored: new Set([0]),
      ignoreStyle: 'outline',
    })
    const [x0, x1] = barX(60)
    const base = DEFAULT_SCREEN_COLORS.rightWhite
    // 找音条所在的高度范围
    let top = -1
    let bottom = -1
    for (let yy = 0; yy < SCREEN_H - 16; yy++) {
      if (hex(at(d, x0, yy)) === base) {
        if (top < 0) top = yy
        bottom = yy
      }
    }
    expect(top, '没找到框的上边').toBeGreaterThanOrEqual(0)
    expect(bottom).toBeGreaterThan(top)

    // 上边: 有颜色
    expect(hex(at(d, x0, top))).toBe(base)
    // 左边: 有颜色
    expect(hex(at(d, x0, top + 1))).toBe(base)
    // **中间是空的** (背景色, 不是音条色)
    const mid = Math.floor((top + bottom) / 2)
    expect(hex(at(d, x0 + 1, mid))).not.toBe(base)
    expect(at(d, x0 + 1, mid)[0]).toBeLessThan(60)
    // 右边: 有颜色
    expect(hex(at(d, x1 - 1, top + 1))).toBe(base)
  })

  it('其余忽略样式 (1/4 等) → 面板上仍然不画记号 (维持现状)', () => {
    const plain = render({ ignored: new Set(), ignoreStyle: 'quarter' })
    const ignored = render({ ignored: new Set([0]), ignoreStyle: 'quarter' })
    // 两个画面一模一样 —— 面板侧没画任何忽略记号
    expect(Array.from(ignored)).toEqual(Array.from(plain))
  })
})
