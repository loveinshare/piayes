// 「忽略的音」—— 跟弹判定口径 (2026-11-26)
//
// 用户右键标出来的音 (快音 / 和弦里弹不到的那个 / 滑音) 要**完全不算数**:
//   - 不弹 → 不算漏弹, 也不冻结等着它
//   - 弹错 → 不算 error
//   - 弹对了 → 音条变色, 但不进成绩 (不加 hits / 不算连击)
//
// 测三层: PlayAlong (判定) / Player (计分 + 抢先模式) / store (标记的存取)

import { describe, it, expect, beforeEach } from 'vitest'
import { PlayAlong, type IgnoredNote } from '../src/engine/PlayAlong'
import { Player } from '../src/engine/Player'
import { useStore } from '../src/store'
import { drawFrame, ppsFor } from '../src/render/FallingNotes'
import type { Song, SongNote } from '../src/types'

function ignored(index: number, midi: number, timeMs: number, durationMs = 500): IgnoredNote {
  return { index, midi, timeMs, durationMs }
}

describe('PlayAlong: 被忽略的音', () => {
  beforeEach(() => {
    useStore.setState({ toleranceMs: 300, toleranceCustom: false, hits: 0, misses: 0, errors: 0 })
  })

  it('被忽略的音不进 required —— 不用等它弹', () => {
    const pa = new PlayAlong()
    pa.setIgnored([ignored(0, 60, 1000)])
    const r = pa.fileNoteOn(0, 60, 1000)
    expect(r).toBe('ignored')
    expect(pa.requiredSize()).toBe(0)
    // 不用等它 → 时间照常推进
    expect(pa.areRequiredPressed()).toBe(true)
  })

  it('被忽略的音不弹 → 不算漏弹', () => {
    const pa = new PlayAlong()
    pa.setIgnored([ignored(0, 60, 1000)])
    pa.fileNoteOn(0, 60, 1000)
    pa.fileNoteOff(0, 1500)
    pa.update(3000)
    expect(pa.stats.miss).toBe(0)
  })

  it('按到被忽略的键 → 不算错, 也不算命中', () => {
    const pa = new PlayAlong()
    pa.setIgnored([ignored(0, 60, 1000)])
    pa.fileNoteOn(0, 60, 1000)
    const r = pa.userPress(60, 1050)
    expect(r.kind).toBe('ignored-hit')
    expect(pa.stats.wrong).toBe(0)
    expect(pa.stats.playedDelta.length).toBe(0)
  })

  it('被忽略的键按两次也不报错 (不是「按错键」)', () => {
    const pa = new PlayAlong()
    pa.setIgnored([ignored(0, 60, 1000)])
    pa.fileNoteOn(0, 60, 1000)
    expect(pa.userPress(60, 1050).kind).toBe('ignored-hit')
    expect(pa.userPress(60, 1100).kind).toBe('ignored-hit')
    expect(pa.stats.wrong).toBe(0)
  })

  it('提前一点点按被忽略的键 → 也豁免 (不算错)', () => {
    const pa = new PlayAlong()
    pa.setIgnored([ignored(0, 60, 1000)])
    // 音符还没到, 但用户已经按了那个键
    const r = pa.userPress(60, 950)
    expect(r.kind).toBe('ignored-hit')
    expect(pa.stats.wrong).toBe(0)
  })

  it('普通的键还是照常判错 (豁免只针对被忽略的那个键)', () => {
    const pa = new PlayAlong()
    pa.setIgnored([ignored(0, 60, 1000)])
    // 62 不在被忽略的名单里 → 按两次算错
    pa.userPress(62, 500)
    expect(pa.userPress(62, 600).kind).toBe('wrong')
    expect(pa.stats.wrong).toBe(1)
  })

  it('required 的音优先级更高 —— 同一个键, 该弹的那个照常判命中', () => {
    const pa = new PlayAlong()
    // 0 号音 (C4@1000) 被忽略; 1 号音 (C4@5000) 正常
    pa.setIgnored([ignored(0, 60, 1000)])
    pa.fileNoteOn(0, 60, 1000)
    pa.fileNoteOn(1, 60, 5000)
    const r = pa.userPress(60, 5000)
    expect(r.kind).toBe('late')
    expect(r.kind === 'late' && r.matched).toEqual([1])
  })

  // ---- 2026-11-27: 两个 bug 的回归 ----

  it('已经到点的音标成忽略 → 从 required 摘掉 (不再卡着)', () => {
    const pa = new PlayAlong()
    // 音到点了 → 进 required (wait 模式下播放头会冻在它上面)
    pa.fileNoteOn(0, 60, 1000)
    expect(pa.requiredSize()).toBe(1)
    expect(pa.areRequiredPressed()).toBe(false)

    // 用户右键把它标成忽略 —— 之前不管用 (还留在 required 里 → 照样卡着)
    pa.setIgnored([ignored(0, 60, 1000)])
    expect(pa.requiredSize()).toBe(0)
    expect(pa.areRequiredPressed()).toBe(true)

    // 弹它 → 豁免, 不进成绩 (之前会判 late → 照常加 hits / perfect / 连击)
    const r = pa.userPress(60, 1050)
    expect(r.kind).toBe('ignored-hit')
    expect(pa.stats.wrong).toBe(0)
    expect(pa.stats.playedDelta.length).toBe(0)
  })

  it('取消忽略 → 从 optional 挪回 required (它本来就该被要求弹)', () => {
    const pa = new PlayAlong()
    pa.setIgnored([ignored(0, 60, 1000)])
    pa.fileNoteOn(0, 60, 1000) // 被忽略 → 进 optional
    expect(pa.requiredSize()).toBe(0)

    pa.setIgnored([]) // 取消忽略
    expect(pa.requiredSize()).toBe(1)
    expect(pa.areRequiredPressed()).toBe(false)
  })

  it('同音高的忽略音不吞掉正常音的提前按', () => {
    const pa = new PlayAlong()
    // 0 号音 (C4@4950) 被忽略; 1 号音 (C4@5000) 正常 —— 同音高
    pa.setIgnored([ignored(0, 60, 4950, 200)])
    pa.fileNoteOn(0, 60, 4950) // 被忽略的音到点 → 进 optional
    // 用户提前按 (提前 100ms —— 是给 1 号音的)
    expect(pa.userPress(60, 4900).kind).toBe('ignored-hit')

    // 1 号音到点 → 应该吃到这次提前按 (early-matched),
    // 而不是进 required 等人再弹一遍 (等不到 → 被判漏弹)
    expect(pa.fileNoteOn(1, 60, 5000)).toBe('early-matched')
    expect(pa.requiredSize()).toBe(0)
    expect(pa.stats.miss).toBe(0)
  })
})

// ------------------------------------------------------------------
// Player 层: 计分 + 抢先模式
// ------------------------------------------------------------------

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

function n(time: number, midi: number, duration = 1.0, hand: 'left' | 'right' = 'right'): SongNote {
  return { time, duration, midiNote: midi, track: 0, hand, velocity: 0.8 }
}

function makePlayer(song: Song) {
  const synth = {
    setMasterVolume: () => {},
    resume: () => {},
    playNote: () => {},
    stopNote: () => {},
    stopAll: () => {},
    getCtx: () => null,
  }
  const acc = {
    transpose: 0,
    isEnabled: () => false,
    setVolume: () => {},
    sendNoteOn: () => {},
    sendNoteOff: () => {},
    panic: () => {},
    silence: () => {},
  }
  const metronome = { tick: () => {}, setVolume: () => {} }
  const countdown = { start: (cb: () => void) => cb(), cancel: () => {} }
  return new Player(song, synth as never, acc as never, metronome as never, countdown as never)
}

describe('Player: 被忽略的音不进成绩', () => {
  beforeEach(() => {
    useStore.setState({
      hand: 'both',
      wait: true,
      leadNext: false,
      speed: 1,
      hits: 0,
      misses: 0,
      errors: 0,
      perfects: 0,
      goods: 0,
      streak: 0,
      currentTime: 0,
      isPlaying: false,
      toleranceMs: 300,
      toleranceCustom: false,
    })
  })

  it('弹了被忽略的音 → 音条变色, 但 hits / 连击 / perfect 都不动', () => {
    const song = makeSong([n(1.0, 60), n(2.0, 62)])
    const player = makePlayer(song)
    player.setIgnoredNotes([0])

    player.play()
    for (let i = 0; i < 80; i++) (player as never as { stepLoop: () => void }).stepLoop()

    player.handleInput({ type: 'down', midi: 60, source: 'input', velocity: 80, t: 0 })

    expect(useStore.getState().hits).toBe(0)
    expect(useStore.getState().perfects).toBe(0)
    expect(useStore.getState().streak).toBe(0)
    // 但画面上它是「弹对了」的 (绿)
    const states = player.getNoteStates()
    expect(states.get(0)).toBe('hit')
  })

  it('不弹被忽略的音 → 不算漏弹, 也不冻结', () => {
    const song = makeSong([n(1.0, 60)])
    const player = makePlayer(song)
    player.setIgnoredNotes([0])

    player.play()
    for (let i = 0; i < 200; i++) (player as never as { stepLoop: () => void }).stepLoop()

    expect(player.isFrozen()).toBe(false)
    expect(useStore.getState().misses).toBe(0)
  })

  it('已经卡住的音标成忽略 → 立刻解冻, 弹它也不进成绩', () => {
    const song = makeSong([n(1.0, 60), n(2.0, 62)])
    const player = makePlayer(song)
    // 先不标忽略 → 音 0 到点后 wait 模式会冻在它上面
    player.play()
    for (let i = 0; i < 80; i++) (player as never as { stepLoop: () => void }).stepLoop()
    expect(player.isFrozen()).toBe(true)

    // 用户右键把卡住的这个音标成忽略 —— 之前不管用 (还留在 required 里 → 照样卡着)
    player.setIgnoredNotes([0])
    for (let i = 0; i < 5; i++) (player as never as { stepLoop: () => void }).stepLoop()
    expect(player.isFrozen()).toBe(false)

    // 弹它 → 只变色, 不进成绩 (之前会判 late → 照常加 hits / perfect / 连击)
    player.handleInput({ type: 'down', midi: 60, source: 'input', velocity: 80, t: 0 })
    expect(useStore.getState().hits).toBe(0)
    expect(useStore.getState().perfects).toBe(0)
    expect(useStore.getState().streak).toBe(0)
    // 但画面上它是「弹对了」的 (绿)
    expect(player.getNoteStates().get(0)).toBe('hit')
  })

  it('抢先模式: 组里被忽略的音不卡住游标', () => {
    const song = makeSong([n(1.0, 60, 1.0, 'left'), n(1.0, 64, 1.0, 'left')])
    const player = makePlayer(song)
    // 60 被忽略 —— 只弹 64 也算弹完这一组
    player.setIgnoredNotes([0])
    useStore.setState({ hand: 'left', leadNext: true, wait: true })

    player.play()
    for (let i = 0; i < 80; i++) (player as never as { stepLoop: () => void }).stepLoop()

    const before = player.getWaitTarget()?.midiNote
    player.handleInput({ type: 'down', midi: 64, source: 'input', velocity: 80, t: 0 })
    for (let i = 0; i < 20; i++) (player as never as { stepLoop: () => void }).stepLoop()

    // 弹完 64 之后, 提示应该已经往前走了 (不是还卡在原来那一组)
    const after = player.getWaitTarget()?.midiNote
    expect(after === null || after !== before).toBe(true)
  })
})

// ------------------------------------------------------------------
// 画面: 被忽略的音上多一道斜杠记号 (只画在电脑端, 点阵屏那边不画)
// ------------------------------------------------------------------

/** 假 2D context —— 记录 stroke 的样式和这一笔的路径, 用来数「记号」画了几道. */
function makeFakeCtx() {
  const strokes: { style: string; path: [number, number][] }[] = []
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
    setLineDash: () => {},
    measureText: (t: string) => ({ width: t.length * 6 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
  }
  return { ctx, strokes }
}

const MARKER_STYLE = 'rgba(15,16,20,0.5)'

describe('画面: 被忽略的音有记号', () => {
  const W = 1040
  const H = 600

  function draw(song: Song, ignored: Set<number>) {
    const c = makeFakeCtx()
    drawFrame(
      c.ctx, W, H, W / 52, song, 0, 'right',
      new Set<number>(), null, 0, null, new Map(), 'off', ignored,
    )
    return c.strokes.filter((s) => s.style === MARKER_STYLE)
  }

  it('普通音条不画记号', () => {
    const song = makeSong([n(0.5, 60)])
    expect(draw(song, new Set<number>()).length).toBe(0)
  })

  it('被忽略的音条上画**一组**斜线 (不是一道杠)', () => {
    const song = makeSong([n(0.5, 60)])
    const marks = draw(song, new Set([0]))
    expect(marks.length).toBeGreaterThanOrEqual(2)
  })

  it('斜线是半透明的 (1/2)', () => {
    const song = makeSong([n(0.5, 60)])
    const marks = draw(song, new Set([0]))
    expect(marks.length).toBeGreaterThan(0)
    expect(MARKER_STYLE).toContain('0.5)')
  })

  it('斜线只落在音条的上 1/4 段 (尾巴那一段)', () => {
    // 音条: 下沿 = 起音时刻 (t=0.5s), 往上 h = 时值
    const dur = 1.0
    const song = makeSong([n(0.5, 60, dur)])
    const pps = ppsFor(H)
    const h = dur * pps
    const y = H - 110 - 0.5 * pps // t=0 时画, dt=0.5
    const top = y - h
    const marks = draw(song, new Set([0]))
    expect(marks.length).toBeGreaterThan(0)
    for (const m of marks) {
      for (const [, py] of m.path) {
        expect(py).toBeGreaterThanOrEqual(top - 0.01) // 不越过带顶
        expect(py).toBeLessThanOrEqual(top + h * 0.25 + 0.01) // 不超出上 1/4
      }
    }
  })
})
