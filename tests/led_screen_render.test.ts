// 点阵屏的渲染结果 (2026-11-11)
//
// 渲染器每帧往画布上画再抠像素 —— jsdom 没画布, 所以这里装一个只支持
// fillRect / strokeRect / getImageData 的替身 (tests/helpers/canvasShim.ts).
//
// 顺带把渲染结果写成 PNG 和原始 RGB ——
//   artifacts/led-screen-preview.png   看得见的预览 (整条虚拟画布 + 3 号屏切片)
//   artifacts/led-screen-screen3.rgb   3 号屏那一帧的原始字节 (拿去推给树莓派)

import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { installCanvasShim, writePng } from './helpers/canvasShim'
import { ScreenRenderer } from '../src/led/screen/ScreenRenderer'
import {
  CANVAS_W,
  SCREEN_H,
  SCREEN_W,
  MARGIN_X,
  WHITE_KEY_W,
  MIDDLE_C_X,
  MIDDLE_C_SCREEN,
  DEFAULT_SCREEN_COLORS,
} from '../src/led/screen/screenConfig'
import { whiteKeyIndex } from '../src/render/colors'

const ART = path.resolve(__dirname, '..', 'artifacts')

/** 一小段假乐谱 —— 左手蓝伴奏 + 右手红旋律, 跨中央 C. */
const song = {
  notes: [
    { midiNote: 48, time: 0.0, duration: 0.5, track: 0, hand: 'left' },
    { midiNote: 52, time: 0.5, duration: 0.5, track: 0, hand: 'left' },
    { midiNote: 55, time: 1.0, duration: 0.5, track: 0, hand: 'left' },
    { midiNote: 60, time: 1.5, duration: 0.5, track: 1, hand: 'right' },
    { midiNote: 64, time: 2.0, duration: 0.5, track: 1, hand: 'right' },
    { midiNote: 67, time: 2.5, duration: 0.5, track: 1, hand: 'right' },
    { midiNote: 72, time: 3.0, duration: 1.0, track: 1, hand: 'right' },
  ],
  hands: { left: 0, right: 1 },
} as never

/** 变暗 (未来音的衰减) —— 跟渲染器里的 dimColor 一样. */
function dimHex(hex: string, factor = 0.6): string {
  const h = hex.replace('#', '')
  const v = [h.substring(0, 2), h.substring(2, 4), h.substring(4, 6)].map((x) => parseInt(x, 16))
  return (
    '#' + v.map((c) => Math.round(c * factor).toString(16).padStart(2, '0')).join('')
  )
}

describe('点阵屏渲染', () => {
  beforeAll(() => {
    installCanvasShim()
    fs.mkdirSync(ART, { recursive: true })
  })

  it('一帧 = 选中的屏数 × 128 × 64 × 3 字节', () => {
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    expect(r.extract([3]).length).toBe(SCREEN_W * SCREEN_H * 3)
    expect(r.extract([1, 3]).length).toBe(2 * SCREEN_W * SCREEN_H * 3)
    expect(r.extract([1, 2, 3, 4]).length).toBe(4 * SCREEN_W * SCREEN_H * 3)
  })

  it('中央 C 的白线在虚拟画布上, 落在第 2 块屏', () => {
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const px = (x: number, y: number) => {
      const d = r.snapshot().data
      const i = (y * CANVAS_W + x) * 4
      return [d[i], d[i + 1], d[i + 2]]
    }
    const mx = Math.round(MIDDLE_C_X)
    // 白线在音符区里 (命中线上方 8px —— 2026-11-14 用户要求缩短为一半) —— 白线是白的
    expect(px(mx, 40)).toEqual([255, 255, 255])
    // 再往上一格就是黑底了 (白线只有 8 行高)
    expect(px(mx, 39)[0]).toBeLessThan(60)
    // 旁边一格是背景 (深色)
    expect(px(mx + 6, 40)[0]).toBeLessThan(60)
    // 白线所在的那块屏 = 第 2 块 (x 128..255)
    expect(MIDDLE_C_SCREEN).toBe(2)
    expect(mx).toBeGreaterThan(128)
    expect(mx).toBeLessThan(256)
  })

  it('底部键盘: 白键是亮的, 黑键**不发光** (纯黑)', () => {
    // ★ 2026-11-24 用户要求: 「琴键的黑键是不发光的」——
    //   以前黑键按中央 C 分两半染成品红/粉色, 在黑底上太扎眼, 还跟
    //   follow 音条的颜色混. 现在黑键就是黑的, 只有按下去才亮一下.
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const d = r.snapshot().data
    const at = (x: number, y: number) => {
      const i = (y * CANVAS_W + x) * 4
      return [d[i], d[i + 1], d[i + 2]]
    }
    // 白键 (中央 C 的键, x=227.8..237.2) 在键盘区里是亮的
    expect(at(232, SCREEN_H - 4)[0]).toBeGreaterThan(200)
    // 黑键 (C#4 midi 61 骑在 x=234..239 / A#3 midi 58 骑在 x=215..220) 是黑的
    expect(at(237, SCREEN_H - 12)).toEqual([0, 0, 0])
    expect(at(217, SCREEN_H - 12)).toEqual([0, 0, 0])
    // 整个键盘区里除了黑白键, 不该再有别的颜色 (以前是品红/粉色)
    for (let y = SCREEN_H - 16; y < SCREEN_H; y++) {
      for (let x = 0; x < CANVAS_W; x++) {
        const [rr, gg, bb] = at(x, y)
        const isWhite = rr > 200 && gg > 200 && bb > 200
        const isBlack = rr < 60 && gg < 60 && bb < 60
        expect(isWhite || isBlack).toBe(true)
      }
    }
  })

  it('follow 音条按 左手/右手 × 白键/黑键 四色上色', () => {
    // ★ 2026-11-24 用户要求: 音条颜色跟主灯带的「当前音」一致 ——
    //   左白 #1e1eff / 左黑 #11ff00 / 右白 #ff0000 / 右黑 #c8102e.
    const four = {
      notes: [
        { midiNote: 60, time: 0.9, duration: 0.4, track: 0, hand: 'left' }, // C4 白
        { midiNote: 61, time: 0.9, duration: 0.4, track: 0, hand: 'left' }, // C#4 黑
        { midiNote: 64, time: 0.9, duration: 0.4, track: 1, hand: 'right' }, // E4 白
        { midiNote: 66, time: 0.9, duration: 0.4, track: 1, hand: 'right' }, // F#4 黑
      ],
      hands: { left: 0, right: 1 },
    } as never
    const r = new ScreenRenderer()
    r.render({
      song: four,
      t: 1.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const d = r.snapshot().data
    const seen = new Set<string>()
    // 只看音符区 (键盘区在下面 16 行)
    for (let y = 0; y < SCREEN_H - 16; y++) {
      for (let x = 0; x < CANVAS_W; x++) {
        const i = (y * CANVAS_W + x) * 4
        seen.add(
          '#' +
            [d[i], d[i + 1], d[i + 2]]
              .map((c) => c.toString(16).padStart(2, '0'))
              .join(''),
        )
      }
    }
    expect(seen.has(DEFAULT_SCREEN_COLORS.leftWhite)).toBe(true)
    expect(seen.has(DEFAULT_SCREEN_COLORS.leftBlack)).toBe(true)
    expect(seen.has(DEFAULT_SCREEN_COLORS.rightWhite)).toBe(true)
    expect(seen.has(DEFAULT_SCREEN_COLORS.rightBlack)).toBe(true)
  })

  it('配色自检: 左白/左黑/右白/右黑/弹对 五根样例音条', () => {
    // ★ 2026-11-25 用户要求: 「增加一个自检模式, 放几个左右手的黑白键,
    //   这样我能调节颜色」—— 面板上摆五根样例音条, 照着调.
    const r = new ScreenRenderer()
    const frame = r.extractColorTest([1, 2, 3, 4], 1)
    const count = new Map<string, number>()
    for (let i = 0; i < frame.length; i += 3) {
      const k = `${frame[i]},${frame[i + 1]},${frame[i + 2]}`
      count.set(k, (count.get(k) ?? 0) + 1)
    }
    const key = (hex: string) => {
      const h = hex.replace('#', '')
      return [h.substring(0, 2), h.substring(2, 4), h.substring(4, 6)]
        .map((x) => parseInt(x, 16))
        .join(',')
    }
    for (const k of ['leftWhite', 'leftBlack', 'rightWhite', 'rightBlack', 'hit'] as const) {
      expect(count.get(key(DEFAULT_SCREEN_COLORS[k])) ?? 0).toBeGreaterThan(50)
    }
    // 样例音条是**全亮**的 —— 不参与「未来音衰减」, 看到的就是真颜色.
    expect(count.get(key(dimHex(DEFAULT_SCREEN_COLORS.leftBlack))) ?? 0).toBe(0)
  })

  it('配色自检跟的是用户自己改的颜色', () => {
    const r = new ScreenRenderer()
    r.setColors({ leftBlack: '#ff00ff' })
    const frame = r.extractColorTest([1, 2, 3, 4], 1)
    let hits = 0
    for (let i = 0; i < frame.length; i += 3) {
      if (frame[i] === 255 && frame[i + 1] === 0 && frame[i + 2] === 255) hits++
    }
    expect(hits).toBeGreaterThan(50)
  })

  it('黑键的音条压在白键的音条上面 —— 不会被两边盖成 2px', () => {
    // ★ 2026-11-25 用户报「左黑和右黑没有应用到」—— 真因: 黑键的音条
    //   (宽 5.6px) 骑在两个白键中间, 而白键的音条 (宽 7.4px) 从两边盖过来,
    //   黑键那条只剩中间 2px 露出来, 再一调暗就看不见了.
    //   改成「黑键画在最上层」(真钢琴上黑键也比白键高).
    const duet = {
      notes: [
        { midiNote: 54, time: 0.9, duration: 0.4, track: 0, hand: 'left' }, // F#3 黑键
        { midiNote: 53, time: 0.9, duration: 0.4, track: 0, hand: 'left' }, // F3  白键
        { midiNote: 55, time: 0.9, duration: 0.4, track: 0, hand: 'left' }, // G3  白键
      ],
      hands: { left: 0, right: 1 },
    } as never
    const r = new ScreenRenderer()
    r.render({
      song: duet,
      t: 1.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const d = r.snapshot().data
    const at = (x: number, y: number) =>
      '#' + [d[(y * CANVAS_W + x) * 4], d[(y * CANVAS_W + x) * 4 + 1], d[(y * CANVAS_W + x) * 4 + 2]]
        .map((c) => c.toString(16).padStart(2, '0'))
        .join('')
    // F#3 音条的自然左边缘 (跟渲染器同一套算式)
    const blackX0 = Math.round(
      MARGIN_X + (whiteKeyIndex(53) + 1) * WHITE_KEY_W - WHITE_KEY_W * 0.3,
    )
    // 音符区里, 黑键颜色最靠左的那一列 —— 应该就是音条自己的左边缘,
    // 不是被白键音条盖掉之后只剩中间 2px 的样子.
    let minX = Infinity
    let width = 0
    for (let y = 0; y < SCREEN_H - 16; y++) {
      for (let x = blackX0 - 4; x < blackX0 + 10; x++) {
        if (at(x, y) !== DEFAULT_SCREEN_COLORS.leftBlack) continue
        minX = Math.min(minX, x)
        if (x === blackX0) width++
      }
    }
    expect(minX).toBe(blackX0)
    // 整条都露在外面 (5 行以上), 不是只剩中间 2px
    expect(width).toBeGreaterThanOrEqual(5)
  })

  it('还没到的音是暗的, 正在播的音是亮的', () => {
    // ★ 2026-11-24 用户要求: 「未到进度的音给一个颜色衰减度,
    //   也即正在播的音是高亮的」.
    const two = {
      notes: [
        { midiNote: 60, time: 0.9, duration: 0.4, track: 0, hand: 'left' }, // 已经到点了
        { midiNote: 72, time: 1.5, duration: 0.4, track: 0, hand: 'left' }, // 还没到
      ],
      hands: { left: 0, right: 1 },
    } as never
    const r = new ScreenRenderer()
    r.render({
      song: two,
      t: 1.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const d = r.snapshot().data
    const seen = new Set<string>()
    for (let y = 0; y < SCREEN_H - 16; y++) {
      for (let x = 0; x < CANVAS_W; x++) {
        const i = (y * CANVAS_W + x) * 4
        seen.add(
          '#' +
            [d[i], d[i + 1], d[i + 2]]
              .map((c) => c.toString(16).padStart(2, '0'))
              .join(''),
        )
      }
    }
    // 已经到点的那个 = 全亮; 还没到的那个 = 按默认 60% 变暗
    expect(seen.has(DEFAULT_SCREEN_COLORS.leftWhite)).toBe(true)
    expect(seen.has(dimHex(DEFAULT_SCREEN_COLORS.leftWhite))).toBe(true)
  })

  it('未来音的衰减度可以调 (设 100% 就是全都一样亮)', () => {
    const two = {
      notes: [
        { midiNote: 60, time: 0.9, duration: 0.4, track: 0, hand: 'left' },
        { midiNote: 72, time: 1.5, duration: 0.4, track: 0, hand: 'left' },
      ],
      hands: { left: 0, right: 1 },
    } as never
    const r = new ScreenRenderer({ noteDim: 1 })
    r.render({
      song: two,
      t: 1.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const d = r.snapshot().data
    const seen = new Set<string>()
    for (let y = 0; y < SCREEN_H - 16; y++) {
      for (let x = 0; x < CANVAS_W; x++) {
        const i = (y * CANVAS_W + x) * 4
        seen.add(
          '#' +
            [d[i], d[i + 1], d[i + 2]]
              .map((c) => c.toString(16).padStart(2, '0'))
              .join(''),
        )
      }
    }
    expect(seen.has(DEFAULT_SCREEN_COLORS.leftWhite)).toBe(true)
    expect(seen.has(dimHex(DEFAULT_SCREEN_COLORS.leftWhite))).toBe(false)
  })

  it('屏与屏之间没有分隔白线 —— 紧挨着的屏是无缝的', () => {    // ★ 2026-11-14 用户要求: 「这个屏幕是紧挨着连接的, 所以最左最右和其他屏是无缝的」.
    //   以前每块屏的最左边一列画了一条白线 (当对齐标记用) —— 拼起来就是一条亮缝.
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const d = r.snapshot().data
    const at = (x: number, y: number) => d[(y * CANVAS_W + x) * 4]
    // 三条接缝 (x=128 / 256 / 384) 在音符区里必须是黑的
    for (const x of [SCREEN_W, 2 * SCREEN_W, 3 * SCREEN_W]) {
      expect(at(x, 10)).toBeLessThan(60)
      expect(at(x, 30)).toBeLessThan(60)
    }
  })

  it('琴键按真实长度画 —— 左右多出来的空着 (冗余), 不铺满', () => {
    // ★ 2026-11-14 用户明确: 「不是铺满整条画布, 是按照真实长度,
    //   左右空的就冗余着」—— 四块屏比 88 键宽, 多出来的地方就是黑的.
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const d = r.snapshot().data
    const at = (x: number, y: number) => d[(y * CANVAS_W + x) * 4]
    const keyY = SCREEN_H - 4 // 键盘区
    // 左右各余 11.6px 的黑边 (冗余)
    expect(at(0, keyY)).toBeLessThan(60)
    expect(at(CANVAS_W - 1, keyY)).toBeLessThan(60)
    // 白键从 MARGIN_X 开始 (第一个白键 = 画布 x 11.6)
    expect(at(Math.round(MARGIN_X) + 2, keyY)).toBeGreaterThan(200)
  })

  it('两个口时, 画面按**横带**切给各口 (口 1 = 上面一条, 口 2 = 下面一条)', () => {
    // ★ 2026-11-23: hzeller 的 --led-parallel=N 是把 N 条链**竖着摞**:
    //   画布 = 256x128, 口 1 拿上面那条带 (y 0..63), 口 2 拿下面那条 (y 64..127).
    //   四块屏 2 口 = 上面一条带放 1、2 号屏, 下面那条放 3、4 号屏.
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const frame = r.extract([1, 2, 3, 4], 2)
    // 帧 = 256x128x3 (一个口的链宽 x 口数条高)
    expect(frame.length).toBe(2 * SCREEN_W * SCREEN_H * 2 * 3)
    const at = (x: number, y: number) => {
      const i = (y * 2 * SCREEN_W + x) * 3
      return [frame[i], frame[i + 1], frame[i + 2]]
    }
    const y = 40
    const mx = Math.round(MIDDLE_C_X)
    const inScreen = mx - SCREEN_W // 98 —— 2 号屏里的位置 (屏内不换位)
    // 不翻: 口 1 的带里 1 号屏在前 (x 0..127), 2 号屏在后 (x 128..255)
    expect(at(SCREEN_W + inScreen, y)).toEqual([255, 255, 255])
    // 口 2 的带 (y 64..127) 里没有中央 C —— 那条带是 3、4 号屏
    expect(at(SCREEN_W + inScreen, SCREEN_H + y)).not.toEqual([255, 255, 255])
  })

  it('两个口时, 口 2 的屏不会跑到口 1 前面去', () => {
    // ★ 2026-11-14: 四块屏两个口 —— 每个口一条独立的菊花链,
    //   口 2 的屏串到口 1 前面去 = 物理上不可能.
    //   ★ 2026-11-24: 左右方向前端不再翻转 (接线的事, 树莓派那边配
    //   MATRIX_CHAIN_REV) —— 帧里永远是「屏 1..N 从左往右」.
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const at = (f: Uint8Array, x: number, y: number) => {
      const i = (y * 2 * SCREEN_W + x) * 3
      return [f[i], f[i + 1], f[i + 2]]
    }
    const y = 40
    const mx = Math.round(MIDDLE_C_X)
    const inScreen = mx - SCREEN_W // 98 —— 2 号屏里的位置
    // 口 1 = 1、2 号屏, 口 2 = 3、4 号屏. 2 号屏在口 1 的**第二**块.
    const frame = r.extract([1, 2, 3, 4], 2)
    // 中央 C 在 2 号屏 -> 落在口 1 的第二块 (帧内 x = 128 + 98).
    expect(at(frame, SCREEN_W + inScreen, y)).toEqual([255, 255, 255])
    // 口 2 的带里 (下面那条, y 64..127) 没有中央 C
    expect(at(frame, SCREEN_W + inScreen, SCREEN_H + y)).not.toEqual([255, 255, 255])
  })

  it('两个口时, 分屏分色自检: 红绿在口 1, 蓝白在口 2', () => {
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const frame = r.extractPerScreen([1, 2, 3, 4], 2)
    expect(frame.length).toBe(2 * SCREEN_W * SCREEN_H * 2 * 3)
    const at = (x: number, y: number) => {
      const i = (y * 2 * SCREEN_W + x) * 3
      return [frame[i], frame[i + 1], frame[i + 2]]
    }
    const y = 10
    // 口 1 的带: 左边 1 号屏红, 右边 2 号屏绿
    expect(at(0, y)).toEqual([255, 0, 0])
    expect(at(SCREEN_W, y)).toEqual([0, 255, 0])
    // 口 2 的带 (下面那条): 左边 3 号屏蓝, 右边 4 号屏白
    expect(at(0, SCREEN_H + y)).toEqual([0, 0, 255])
    expect(at(SCREEN_W, SCREEN_H + y)).toEqual([255, 255, 255])
  })

  it('琴键区可以关掉 —— 音符区变成整屏 64 行', () => {
    const r = new ScreenRenderer({ keyboardH: 0 })
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const at = (x: number, y: number) => {
      const d = r.snapshot().data
      return d[(y * CANVAS_W + x) * 4]
    }
    // 底部是音符区 (深底), 不是键面
    expect(at(232, SCREEN_H - 4)).toBeLessThan(60)
    // 中央 C 的白线跟着往下移 (下沿落在屏幕底)
    const d = r.snapshot().data
    const i = ((SCREEN_H - 8) * CANVAS_W + Math.round(MIDDLE_C_X)) * 4
    expect([d[i], d[i + 1], d[i + 2]]).toEqual([255, 255, 255])
  })

  it('琴键区高度可变 —— 键面上沿跟着往上/下走', () => {
    const r = new ScreenRenderer({ keyboardH: 8 })
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const at = (x: number, y: number) => {
      const d = r.snapshot().data
      return d[(y * CANVAS_W + x) * 4]
    }
    // 键面从 56 行开始 (64 - 8), 上面一行还是音符区
    expect(at(232, SCREEN_H - 4)).toBeGreaterThan(200)
    expect(at(232, SCREEN_H - 10)).toBeLessThan(60)
  })

  it('缩放 = 时间轴上的整体缩放 (长度/窗口跟着变, 宽度不变)', () => {
    // ★ 2026-11-25 用户要求: 「音符大小那里逻辑不对, 应该是整体缩放,
    //   我想看到更多的前后历史, 而不是仅仅音符长条」.
    //   缩小 = 同样的 48 行装下更长的时间 ⇒ 能看见更远的音.
    //   ★ 后来又补一句: 「缩放的宽度不用缩放」—— 宽度还是键宽.
    const two = {
      notes: [
        { midiNote: 64, time: 1.0, duration: 0.5, track: 1, hand: 'right' }, // 1 秒后
        { midiNote: 67, time: 3.0, duration: 0.5, track: 1, hand: 'right' }, // 3 秒后
      ],
      hands: { left: 0, right: 1 },
    } as never
    const bars = (scale: number) => {
      const r = new ScreenRenderer({ noteScale: scale })
      r.render({
        song: two,
        t: 0,
        practiceHand: 'both',
        pressed: new Set(),
        transpose: 0,
        noteStates: new Map(),
      })
      const d = r.snapshot().data
      const isRed = (x: number, y: number) => {
        const i = (y * CANVAS_W + x) * 4
        return d[i] > 150 && d[i + 1] < 120 && d[i + 2] < 120
      }
      const rows: { y: number; x0: number; x1: number }[] = []
      for (let y = 0; y < SCREEN_H - 16; y++) {
        let x0 = Infinity
        let x1 = -Infinity
        for (let x = 0; x < CANVAS_W; x++) {
          if (!isRed(x, y)) continue
          x0 = Math.min(x0, x)
          x1 = Math.max(x1, x)
        }
        if (x1 >= 0) rows.push({ y, x0, x1 })
      }
      return rows
    }
    const full = bars(1)
    const small = bars(0.5)
    // 把连续的红色行分成一根根音条
    const groups = (rows: { y: number; x0: number; x1: number }[]) => {
      const out: { y0: number; y1: number; w: number }[] = []
      for (const r of rows) {
        const last = out[out.length - 1]
        if (last && r.y === last.y1 + 1) last.y1 = r.y
        else out.push({ y0: r.y, y1: r.y, w: r.x1 - r.x0 + 1 })
      }
      return out
    }
    const gf = groups(full)
    const gs = groups(small)
    // 缩放 1: 窗口 2.2 秒 —— 3 秒后的那个音在窗口外, 只看得见 1 根
    expect(gf).toHaveLength(1)
    // 缩到 0.5: 窗口 4.4 秒 —— 3 秒后的那个音也进画面了, 看得见 2 根
    //   (这就是「看到更多前后历史」)
    expect(gs).toHaveLength(2)
    // 更远的那根在更高的位置 (y 小)
    expect(gs[0].y1).toBeLessThan(gf[0].y0)
    // ★ 宽度**不缩放** (用户: 「缩放的宽度不用缩放」) —— 两种缩放下一样宽
    expect(gs[1].w).toBe(gf[0].w)
  })

  it('音符落到线下以后也不会盖住白键', () => {
    const r = new ScreenRenderer()
    r.render({
      song,
      // 1.5s 那个音已经过了命中线 —— 以前会盖在白键上, 让白键一闪一闪
      t: 1.7,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const d = r.snapshot().data
    const at = (x: number, y: number) => d[(y * CANVAS_W + x) * 4]
    // 中央 C 那个白键 (x=232) 在键盘区里还是白的, 没被音符盖住
    expect(at(232, SCREEN_H - 12)).toBeGreaterThan(200)
  })

  it('帧里的屏序 = 屏号顺序 (左右方向前端不再翻转)', () => {
    // ★ 2026-11-24: 前端的「画面左右翻转」删掉了 —— 链的进线在哪边是**接线**
    //   的事, 每个口可以各自不同, 一个全局开关表达不了.
    //   现在前端永远按「屏 1..N 从左往右」发帧, 由树莓派那边按接线
    //   (MATRIX_CHAIN_REV) 去倒对应那条链的屏序.
    //   这条测试钉住: 前端这边**不**再偷偷倒屏序.
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set(),
      transpose: 0,
      noteStates: new Map(),
    })
    const at = (f: Uint8Array, x: number, y: number, nScreens = 1) => {
      const i = (y * SCREEN_W * nScreens + x) * 3
      return [f[i], f[i + 1], f[i + 2]]
    }
    const y = 40
    const mx = Math.round(MIDDLE_C_X)
    const inScreen = mx - SCREEN_W // 98 —— 2 号屏里的位置
    const frame = r.extract([1, 2, 3, 4])
    // 中央 C 在 2 号屏 -> 落在输出的第 2 块 (帧内 x = 128 + 98), 屏内位置不变.
    expect(at(frame, SCREEN_W + inScreen, y, 4)).toEqual([255, 255, 255])
    // 帧头那块屏 = 画布最左边那块 (1 号屏), 不是最右边.
    const canvas = r.snapshot().data
    const canvasRgb = (x: number): number[] => {
      const i = (y * CANVAS_W + x) * 4
      return [canvas[i], canvas[i + 1], canvas[i + 2]]
    }
    expect(at(frame, 0, y, 4)).toEqual(canvasRgb(0))
    // 屏**内部**一个像素都不能动 —— 输出第 2 块 (2 号屏) 必须逐像素等于
    //   画布上 2 号屏那一段.
    for (let x = 0; x < SCREEN_W; x++) {
      expect(at(frame, SCREEN_W + x, y, 4)).toEqual(canvasRgb(SCREEN_W + x))
    }
  })

  it('画面只有调色板里的颜色 —— 没有抗锯齿的灰边', () => {
    // ★ 2026-11-13: 颜色**不再**压成「0 或 100」两档 ——
    //   以前以为混色会闪, 实测闪的根源是刷新率 (94.7Hz -> 已修到 209Hz).
    //   粉色 #ffc0cb 这种混色必须能准确显示出来.
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set([64]),
      transpose: 0,
      noteStates: new Map([[4, 'hit']]),
    })
    const frame = r.extract([2, 3])
    const allowed = new Set(
      [
        '#000000', // 背景
        '#ffffff', // 白键 / 落点白线
        '#ffff00', // 按住的白键
        '#00ffff', // 按住的黑键
        DEFAULT_SCREEN_COLORS.leftWhite,
        DEFAULT_SCREEN_COLORS.leftBlack,
        DEFAULT_SCREEN_COLORS.rightWhite,
        DEFAULT_SCREEN_COLORS.rightBlack,
        DEFAULT_SCREEN_COLORS.hit,
        // 还没到的音是**变暗**的 (默认 60%) —— 调色板里也得有这几档
        dimHex(DEFAULT_SCREEN_COLORS.leftWhite),
        dimHex(DEFAULT_SCREEN_COLORS.leftBlack),
        dimHex(DEFAULT_SCREEN_COLORS.rightWhite),
        dimHex(DEFAULT_SCREEN_COLORS.rightBlack),
      ].map((c) => c.toLowerCase()),
    )
    const hex = (r0: number, g0: number, b0: number) =>
      '#' + [r0, g0, b0].map((c) => c.toString(16).padStart(2, '0')).join('')
    for (let i = 0; i < frame.length; i += 3) {
      const c = hex(frame[i], frame[i + 1], frame[i + 2])
      expect(allowed.has(c)).toBe(true)
    }
  })

  it('音符下落时**高度不抖** (不会一帧 21 行、下一帧 22 行)', () => {
    // 2026-11-13: 以前 yTop = round(y-h) 和 yBottom = round(y) 各自取整,
    // 两个 round 不同步 → 方块高度在 N / N+1 之间来回跳.
    // 下落 21.8px/s、30fps 下每帧走 0.73px, 也就是**几乎每帧都在抽 1 行** ——
    // 满屏音符一起抽, 看起来就是「整体闪烁」.
    const r = new ScreenRenderer()
    const oneNote = {
      notes: [{ midiNote: 60, time: 1.0, duration: 1.0, track: 1, hand: 'right' }],
      hands: { left: 0, right: 1 },
    } as never
    const col = Math.round(MIDDLE_C_X) + 5 // 音符条中间那一列
    const heights: number[] = []
    for (let k = 0; k < 12; k++) {
      r.render({
        song: oneNote,
        t: 0.3 + k / 30,
        practiceHand: 'both',
        pressed: new Set(),
        transpose: 0,
        noteStates: new Map(),
      })
      const d = r.snapshot().data
      let n = 0
      // 只数音符区 (键盘区上方)
      for (let y = 0; y < SCREEN_H - 16; y++) {
        if (d[(y * CANVAS_W + col) * 4] > 150) n++
      }
      heights.push(n)
    }
    expect(heights[0]).toBeGreaterThan(10)
    expect(new Set(heights).size).toBe(1)
  })

  it('把预览图和原始帧写到 artifacts/', () => {
    const r = new ScreenRenderer()
    r.render({
      song,
      t: 2.0,
      practiceHand: 'both',
      pressed: new Set([64]),
      transpose: 0,
      // 4 号音 (E4) 此刻正好落在键盘上沿 —— 标成命中, 预览里看得见
      noteStates: new Map([[4, 'hit']]),
    })
    const snap = r.snapshot()
    // 一块屏时翻转没有区别 (屏序反转 = 自己) —— 就按正常顺序出.
    const frame = r.extract([3])

    fs.writeFileSync(path.join(ART, 'led-screen-screen3.rgb'), Buffer.from(frame))

    // 预览图: 上半 = 整条虚拟画布 (×2), 下半 = 3 号屏切片 (×4)
    const W = CANVAS_W * 2
    const topH = SCREEN_H * 2
    const botH = SCREEN_H * 4
    const H = topH + 8 + botH
    const out = new Uint8Array(W * H * 3)
    const put = (x: number, y: number, r0: number, g0: number, b0: number) => {
      const i = (y * W + x) * 3
      out[i] = r0
      out[i + 1] = g0
      out[i + 2] = b0
    }
    for (let y = 0; y < topH; y++) {
      for (let x = 0; x < W; x++) {
        const i = (Math.floor(y / 2) * CANVAS_W + Math.floor(x / 2)) * 4
        put(x, y, snap.data[i], snap.data[i + 1], snap.data[i + 2])
      }
    }
    for (let y = 0; y < botH; y++) {
      for (let x = 0; x < SCREEN_W * 4; x++) {
        const i = (Math.floor(y / 4) * SCREEN_W + Math.floor(x / 4)) * 3
        put(x, topH + 8 + y, frame[i], frame[i + 1], frame[i + 2])
      }
    }
    writePng(path.join(ART, 'led-screen-preview.png'), W, H, out)
    expect(fs.existsSync(path.join(ART, 'led-screen-preview.png'))).toBe(true)
  })
})
