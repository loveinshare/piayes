// 瀑布流左边那一列 (2026-12-03 用户要求)
//   1. 第一、二小节的号码**要看得见** —— 以前音条把号码盖住了;
//   2. AB 段在左边画一条**绿色竖条** + 两头横线 —— 「快到了的时候看得出来」;
//   3. 小节号的位置要能被右键命中 (在它上面右键 → 设 A / B).
//
// 「号码被盖住」这个 bug 的根因: 小节号那一层画在**音符之前**, 而最左边几个
// 白键 (A0 起) 的音条正好落在那一列上 —— 号码被压在下面.
// 修法: 这一层挪到音符**之后**画, 号码底下再垫一块深色底片.

import { describe, it, expect } from 'vitest'
import { drawFrame, hitMeasureStrip, MEASURE_GUTTER_W, type MeasureNode } from '../src/render/FallingNotes'
import type { Song, SongNote } from '../src/types'

const W = 1040
const H = 600
const WHITE_KEY_W = 24
const C4 = 60

interface Call {
  kind: 'rect' | 'text' | 'fill'
  style: unknown
  text?: string
  x?: number
  y?: number
  w?: number
  h?: number
  /** fill() 时那条路径的外接矩形 (用来认出「某个音条」) */
  box?: { x0: number; x1: number; y0: number; y1: number }
}

/** 假 2D context —— 记下每一次 fillRect / fillText / fill 的**先后顺序**. */
function makeFakeCtx() {
  const calls: Call[] = []
  let path: [number, number][] = []
  const ctx: any = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    lineWidth: 1,
    textAlign: '',
    textBaseline: '',
    fillRect: (x: number, y: number, w: number, h: number) => {
      calls.push({ kind: 'rect', style: ctx.fillStyle, x, y, w, h })
    },
    strokeRect: () => {},
    clearRect: () => {},
    fillText: (t: string, x: number, y: number) => {
      calls.push({ kind: 'text', style: ctx.fillStyle, text: t, x, y })
    },
    strokeText: () => {},
    beginPath: () => { path = [] },
    closePath: () => {},
    moveTo: (x: number, y: number) => { path.push([x, y]) },
    lineTo: (x: number, y: number) => { path.push([x, y]) },
    quadraticCurveTo: (_cx: number, _cy: number, x: number, y: number) => { path.push([x, y]) },
    arc: () => {},
    fill: () => {
      const xs = path.map((p) => p[0])
      const ys = path.map((p) => p[1])
      calls.push({
        kind: 'fill',
        style: ctx.fillStyle,
        box: xs.length
          ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
          : undefined,
      })
    },
    stroke: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    setLineDash: () => {},
    measureText: (t: string) => ({ width: t.length * 6 }),
    createLinearGradient: () => ({ __grad: true, addColorStop: () => {} }),
    createRadialGradient: () => ({ __grad: true, addColorStop: () => {} }),
  }
  return { ctx, calls }
}

/**
 * 一首 4 小节的曲子. 第一个音是 **A0 (midi 21)** —— 最低的白键,
 * 音条落在 x=1..23, **正好压在小节号那一列 (x=22)** 上.
 */
function makeSong(): Song {
  const notes: SongNote[] = [
    { time: 0.2, duration: 1, midiNote: 21, track: 0, hand: 'left', velocity: 0.8 },
    { time: 2.2, duration: 1, midiNote: 23, track: 0, hand: 'left', velocity: 0.8 },
    { time: 4.2, duration: 1, midiNote: C4, track: 1, hand: 'right', velocity: 0.8 },
  ]
  return {
    notes,
    measures: [0, 1, 2, 3].map((i) => ({ number: i + 1, time: i * 2, duration: 2 })),
    bpms: [{ time: 0, bpm: 120 }],
    duration: 8,
    ppq: 480,
    hands: { left: 0, right: 1 },
    timeSignature: { numerator: 4, denominator: 4 },
    source: 'midi',
  }
}

function draw(
  song: Song,
  t: number,
  loopRange: [number, number] | null = null,
): { calls: Call[]; nodes: MeasureNode[] } {
  const { ctx, calls } = makeFakeCtx()
  const nodes: MeasureNode[] = []
  drawFrame(
    ctx, W, H, WHITE_KEY_W, song, t, 'right', new Set(), null, 0, loopRange,
    new Map(), 'off',
    new Set(), 'quarter', new Map(), 'off', 1, nodes,
  )
  return { calls, nodes }
}

/** 号码底下那块深色底片的样式 (drawMeasureNumber 里写死的). */
const CHIP = 'rgba(10, 12, 16, 0.72)'

describe('瀑布流左边 · 小节号不再被音条盖住', () => {
  it('小节号画在**音条之后** (号码在, 音条也在, 但号码在上层)', () => {
    const { calls } = draw(makeSong(), 0)

    const numIdx = calls.findIndex((c) => c.kind === 'text' && c.text === '1')
    expect(numIdx, '没画出第 1 小节的号码').toBeGreaterThan(-1)

    // 最左边那个音条 (A0, x=1..23) —— 盖住号码那一列的那个
    const noteIdx = calls.findIndex(
      (c) => c.kind === 'fill' && c.box && c.box.x0 <= 2 && c.box.x1 >= 20,
    )
    expect(noteIdx, '没找到压在号码上的那个音条').toBeGreaterThan(-1)
    expect(numIdx, '号码画在音条之前 —— 又会被盖住了').toBeGreaterThan(noteIdx)
  })

  it('号码底下垫了一块深色底片 (压在音条上也读得清)', () => {
    const { calls } = draw(makeSong(), 0)
    const chipIdx = calls.findIndex((c) => c.kind === 'rect' && c.style === CHIP)
    expect(chipIdx, '号码底下没有深色底片').toBeGreaterThan(-1)
    expect(calls[chipIdx].x).toBe(20) // METRO_LEFT_PAD + 8 - 2
  })

  it('第一、二小节的号码都画出来了', () => {
    const { calls } = draw(makeSong(), 0)
    const texts = calls.filter((c) => c.kind === 'text').map((c) => c.text)
    expect(texts).toContain('1')
    expect(texts).toContain('2')
  })

  it('收集到的小节号位置能右键命中 (整列都算)', () => {
    const { nodes } = draw(makeSong(), 0)
    expect(nodes.length).toBeGreaterThan(0)
    const n = nodes[0]
    // 号码字上 —— 命中
    expect(hitMeasureStrip(nodes, n.x + 1, n.y)).toBeTruthy()
    // ★ 2026-12-03: 整条判定区都能点 —— 号码左边 (节拍点那一列) 也算
    expect(hitMeasureStrip(nodes, 2, n.y)).toBeTruthy()
    // 号码右边一截 (宽度比号码宽) 也算
    expect(hitMeasureStrip(nodes, MEASURE_GUTTER_W - 1, n.y)).toBeTruthy()
    // 出了那一列 → 不算 (是谱面, 走音符检视)
    expect(hitMeasureStrip(nodes, MEASURE_GUTTER_W + 1, n.y)).toBeNull()
  })

  it('点在小节之间的空白处 → 归到下面那一条 (这一小节)', () => {
    const { nodes } = draw(makeSong(), 0)
    const m1 = nodes.find((n) => n.number === 1)
    const m2 = nodes.find((n) => n.number === 2)
    expect(m1).toBeTruthy()
    expect(m2).toBeTruthy()
    if (!m1 || !m2) return
    // 第 1 小节的线在下面 (y 大), 第 2 小节的线在上面 —— 中间点一下
    //   → 还没进第 2 小节 → 算第 1 小节
    expect(m1.y).toBeGreaterThan(m2.y)
    const mid = (m1.y + m2.y) / 2
    expect(hitMeasureStrip(nodes, 20, mid)?.number).toBe(1)
    // 正好点在第 2 小节的线上 → 就是第 2 小节
    expect(hitMeasureStrip(nodes, 20, m2.y)?.number).toBe(2)
  })

  it('小节节点带着这一小节的末尾 (设 B 用)', () => {
    const { nodes } = draw(makeSong(), 0)
    const n = nodes.find((x) => x.number === 1)
    expect(n).toBeTruthy()
    // 第 1 小节 = 0..2 秒 → 末尾 = 2
    expect(n!.time).toBe(0)
    expect(n!.end).toBe(2)
  })
})

describe('瀑布流左边 · AB 段的绿色标识', () => {
  it('有 AB 段 → 左边画一条绿色竖条', () => {
    const { calls } = draw(makeSong(), 0, [0, 4])
    const bar = calls.find(
      (c) => c.kind === 'rect' && c.style === 'rgba(74, 222, 128, 0.75)',
    )
    expect(bar, '左边没画绿色竖条').toBeTruthy()
    expect(bar!.x).toBe(0)
    expect(bar!.w).toBe(8)
  })

  it('没有 AB 段 → 不画绿条', () => {
    const { calls } = draw(makeSong(), 0)
    expect(
      calls.find((c) => c.kind === 'rect' && c.style === 'rgba(74, 222, 128, 0.75)'),
    ).toBeFalsy()
  })
})
