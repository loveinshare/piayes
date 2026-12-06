// 「忽略」记号的样式 (2026-12-01 用户要求)
//
// 用户在主设置栏里选: 被标成「忽略」的音在画面上怎么标 ——
//   1/4 (老样子) / 1/2 / 1/1 = 音条上盖一层斜线, 盖住上面那一段
//   虚框无实体        = 音条不填色, 只画一圈虚线框
//
// 测两件事: 画出来对不对 (斜线盖多少 / 有没有虚线框), 设置改没改得动.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { drawFrame, ppsFor } from '../src/render/FallingNotes'
import { useStore } from '../src/store'
import { IgnoreMarkControl } from '../src/ui/IgnoreMarkControl'
import { SettingsDrawer } from '../src/ui/SettingsDrawer'
import type { Song, SongNote } from '../src/types'

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms))

/** 假 2D context —— 记录 stroke 的样式/路径, 还有 setLineDash 调没调. */
function makeFakeCtx() {
  const strokes: { style: string; path: [number, number][] }[] = []
  const dashes: number[][] = []
  let path: [number, number][] = []
  const ctx: any = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    lineWidth: 1,
    textAlign: '',
    textBaseline: '',
    fillRect: () => {},
    strokeRect: () => {},
    clearRect: () => {},
    fillText: () => {},
    strokeText: () => {},
    beginPath: () => { path = [] },
    closePath: () => {},
    moveTo: (x: number, y: number) => { path.push([x, y]) },
    lineTo: (x: number, y: number) => { path.push([x, y]) },
    quadraticCurveTo: () => {},
    arc: () => {},
    fill: () => {},
    stroke: () => strokes.push({ style: ctx.strokeStyle, path }),
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    setLineDash: (d: number[]) => { dashes.push(d) },
    measureText: (t: string) => ({ width: t.length * 6 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
  }
  return { ctx, strokes, dashes }
}

function makeSong(notes: SongNote[]): Song {
  return {
    notes,
    measures: [{ number: 1, time: 0, duration: 8 }],
    bpms: [{ time: 0, bpm: 120 }],
    duration: 8,
    ppq: 480,
    hands: { left: 0, right: 0 },
    timeSignature: { numerator: 4, denominator: 4 },
    source: 'midi',
  }
}

function n(time: number, midi: number, duration = 1.0): SongNote {
  return { time, duration, midiNote: midi, track: 0, hand: 'right', velocity: 0.8 }
}

const W = 1040
const H = 600
const MARKER_STYLE = 'rgba(15,16,20,0.5)'

/** 画一帧, 返回斜线记号 / 虚线框 / 填充. */
function draw(song: Song, ignored: Set<number>, style: 'quarter' | 'half' | 'full' | 'outline') {
  const c = makeFakeCtx()
  drawFrame(
    c.ctx, W, H, W / 52, song, 0, 'right',
    new Set<number>(), null, 0, null, new Map(), 'off', ignored, style,
  )
  return {
    marks: c.strokes.filter((s) => s.style === MARKER_STYLE),
    dashes: c.dashes,
    strokes: c.strokes,
  }
}

describe('画面: 忽略记号的样式', () => {
  it('1/4 (默认): 斜线只盖音条的上 1/4 段', () => {
    const dur = 1.0
    const song = makeSong([n(0.5, 60, dur)])
    const pps = ppsFor(H)
    const h = dur * pps
    const y = H - 110 - 0.5 * pps
    const top = y - h
    const { marks } = draw(song, new Set([0]), 'quarter')
    expect(marks.length).toBeGreaterThan(0)
    for (const m of marks) {
      for (const [, py] of m.path) {
        expect(py).toBeGreaterThanOrEqual(top - 0.01)
        expect(py).toBeLessThanOrEqual(top + h * 0.25 + 0.01)
      }
    }
  })

  it('1/2: 斜线盖到音条的上 1/2 段', () => {
    const dur = 1.0
    const song = makeSong([n(0.5, 60, dur)])
    const pps = ppsFor(H)
    const h = dur * pps
    const y = H - 110 - 0.5 * pps
    const top = y - h
    const { marks } = draw(song, new Set([0]), 'half')
    expect(marks.length).toBeGreaterThan(0)
    const lowest = Math.max(...marks.flatMap((m) => m.path.map(([, py]) => py)))
    expect(lowest).toBeGreaterThan(top + h * 0.25)
    expect(lowest).toBeLessThanOrEqual(top + h * 0.5 + 0.01)
  })

  it('1/1: 斜线盖满整条音条', () => {
    const dur = 1.0
    const song = makeSong([n(0.5, 60, dur)])
    const pps = ppsFor(H)
    const h = dur * pps
    const y = H - 110 - 0.5 * pps
    const top = y - h
    const { marks } = draw(song, new Set([0]), 'full')
    expect(marks.length).toBeGreaterThan(0)
    const lowest = Math.max(...marks.flatMap((m) => m.path.map(([, py]) => py)))
    expect(lowest).toBeGreaterThan(top + h * 0.5)
    expect(lowest).toBeLessThanOrEqual(y + 0.01)
  })

  it('虚框无实体: 画虚线框, 不画斜线', () => {
    const song = makeSong([n(0.5, 60)])
    const { marks, dashes } = draw(song, new Set([0]), 'outline')
    expect(marks.length).toBe(0) // 没有斜线
    // 虚线框用的是 [6,3] 这一种 (画面上还有别的虚线 —— 双手分界线是 [4,4])
    expect(dashes.filter((d) => d.join(',') === '6,3').length).toBeGreaterThan(0)
  })

  it('普通音条不受样式影响 (不画虚线框)', () => {
    const song = makeSong([n(0.5, 60)])
    const { dashes } = draw(song, new Set<number>(), 'outline')
    expect(dashes.filter((d) => d.join(',') === '6,3').length).toBe(0)
  })
})

describe('设置: 忽略样式的存取', () => {
  beforeEach(() => {
    useStore.setState({ ignoreMarkStyle: 'quarter' })
  })

  it('默认是 1/4 (老样子)', () => {
    expect(useStore.getState().ignoreMarkStyle).toBe('quarter')
  })

  it('能改成任意一种样式', () => {
    for (const s of ['quarter', 'half', 'full', 'outline'] as const) {
      useStore.getState().setIgnoreMarkStyle(s)
      expect(useStore.getState().ignoreMarkStyle).toBe(s)
    }
  })

  it('坏值 → 当成 1/4', () => {
    useStore.getState().setIgnoreMarkStyle('bogus' as never)
    expect(useStore.getState().ignoreMarkStyle).toBe('quarter')
  })
})

// ★ 2026-12-02 用户要求: 「这个设置页挪到首页」——
//   设置**在**练习条上, 设置抽屉里**不再**有第二份 (同一份设置不该在两处各摆一份).
describe('位置: 忽略样式在练习条上, 不在设置抽屉里', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  afterEach(async () => {
    root.unmount()
    document.body.innerHTML = ''
  })

  it('练习条上的控件在', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(React.createElement(IgnoreMarkControl, {}))
    await wait()
    expect(host.textContent).toContain('忽略')
    for (const label of ['1/4', '1/2', '1/1', '虚框']) {
      expect(host.textContent).toContain(label)
    }
  })

  it('设置抽屉里不再有「忽略样式」这一栏', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(
      React.createElement(SettingsDrawer, { open: true, onClose: () => {} }),
    )
    await wait()
    expect(host.textContent).not.toContain('忽略样式')
  })
})
