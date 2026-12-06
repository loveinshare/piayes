// 「超时提示」(用户 2026-12-02 要求)
//
//   「如果一个音超过1秒没有弹对 那么就进行一秒两次的提示」
//   提示方式两种, 用来对比哪个效果更好:
//     渐变闪烁 —— 亮度平滑渐变 (2Hz 三角波)
//     高亮     —— 亮度硬切 (2Hz 方波), 亮度可调, 以普通亮度为基准
//
// 效果**屏幕和点阵屏同步** —— 两边读引擎算出的**同一份 elapsed**, 相位天然一致.
//
// 测三块:
//   1. 纯函数 hintFactor(): 波形 / 频率 / 谷底与峰值;
//   2. 引擎: 谁「欠着」、欠了多久 (墙钟 —— 等弹对模式下歌曲时间是冻住的);
//   3. 网页端渲染: 提示时音条颜色 = hintColor(base, 倍数).

import { describe, it, expect, beforeEach } from 'vitest'
import {
  hintFactor,
  TIMEOUT_HINT_MS,
  TIMEOUT_HINT_PERIOD_MS,
} from '../src/engine/timeoutHint'
import { brighten, hintColor, scaleColor } from '../src/render/colors'
import { Player } from '../src/engine/Player'
import { useStore } from '../src/store'
import { withFakePerf } from './fakeClock'
import { drawFrame } from '../src/render/FallingNotes'
import type { Song, SongNote } from '../src/types'

// ─────────────────────────────────────────────────────────────
// 1. 纯函数
// ─────────────────────────────────────────────────────────────

describe('1. hintFactor — 波形', () => {
  it('关 = 恒等于 1 (普通亮度)', () => {
    for (const t of [0, 100, 250, 499, 500, 1000, 9999]) {
      expect(hintFactor(t, 'off', 3)).toBe(1)
    }
  })

  it('峰值 = 1 时两种样式都恒等于 1 (跟普通音条一样亮)', () => {
    for (const t of [0, 125, 250, 375, 499]) {
      expect(hintFactor(t, 'fade', 1)).toBe(1)
      expect(hintFactor(t, 'highlight', 1)).toBe(1)
    }
  })

  it('渐变 = 三角波: 0ms 谷底 → 250ms 峰值 → 500ms 回到谷底', () => {
    expect(hintFactor(0, 'fade', 2)).toBeCloseTo(0.5, 6)
    expect(hintFactor(125, 'fade', 2)).toBeCloseTo(1.25, 6)
    expect(hintFactor(250, 'fade', 2)).toBeCloseTo(2, 6)
    expect(hintFactor(375, 'fade', 2)).toBeCloseTo(1.25, 6)
    expect(hintFactor(500, 'fade', 2)).toBeCloseTo(0.5, 6)
  })

  it('高亮 = 方波: 前 250ms 峰值, 后 250ms 谷底', () => {
    expect(hintFactor(0, 'highlight', 2)).toBe(2)
    expect(hintFactor(249, 'highlight', 2)).toBe(2)
    expect(hintFactor(250, 'highlight', 2)).toBe(0.5)
    expect(hintFactor(499, 'highlight', 2)).toBe(0.5)
    expect(hintFactor(500, 'highlight', 2)).toBe(2) // 下一个周期
  })

  it('亮度倍数始终在 [1/peak, peak] 里 (普通亮度在正中间)', () => {
    for (const peak of [1, 2, 3]) {
      for (let t = 0; t < 1000; t += 17) {
        for (const style of ['fade', 'highlight'] as const) {
          const m = hintFactor(t, style, peak)
          expect(m).toBeGreaterThanOrEqual(1 / peak - 1e-9)
          expect(m).toBeLessThanOrEqual(peak + 1e-9)
        }
      }
    }
  })

  it('一秒两次 = 周期 500ms (1 秒里正好两个来回)', () => {
    expect(TIMEOUT_HINT_PERIOD_MS).toBe(500)
    expect(TIMEOUT_HINT_MS).toBe(1000)
    // 渐变: 0 谷底 → 250 峰值 → 500 谷底 → 750 峰值 → 1000 谷底
    expect(hintFactor(0, 'fade', 2)).toBeCloseTo(0.5, 6)
    expect(hintFactor(250, 'fade', 2)).toBeCloseTo(2, 6)
    expect(hintFactor(500, 'fade', 2)).toBeCloseTo(0.5, 6)
    expect(hintFactor(750, 'fade', 2)).toBeCloseTo(2, 6)
    expect(hintFactor(1000, 'fade', 2)).toBeCloseTo(0.5, 6)
    // 高亮: 同样两个来回, 只是硬切
    expect(hintFactor(0, 'highlight', 2)).toBe(2)
    expect(hintFactor(500, 'highlight', 2)).toBe(2)
    expect(hintFactor(1000, 'highlight', 2)).toBe(2)
  })

  it('谷底和峰值都跟着 peak 走', () => {
    expect(hintFactor(250, 'fade', 3)).toBeCloseTo(3, 6)
    expect(hintFactor(0, 'fade', 3)).toBeCloseTo(1 / 3, 6)
    expect(hintFactor(0, 'highlight', 3)).toBe(3)
    expect(hintFactor(250, 'highlight', 3)).toBeCloseTo(1 / 3, 6)
  })
})

describe('2. hintColor — 以普通亮度为基准', () => {
  it('k=1 原样', () => {
    expect(brighten('#ff0000', 1)).toBe('#ff0000')
  })

  it('往白色方向提亮 (三个通道都在亮)', () => {
    const b = brighten('#ff0000', 2)
    expect(b).not.toBe('#ff0000')
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16))
    expect(r).toBe(255) // 红已经顶格
    expect(g).toBeGreaterThan(0) // 绿被提上来了 —— 这才是「更亮」
    expect(bl).toBeGreaterThan(0)
  })

  it('k 越大越亮', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
      return r + g + b
    }
    expect(lum(brighten('#ff0000', 3))).toBeGreaterThan(lum(brighten('#ff0000', 2)))
  })

  it('倍数 < 1 → 按比例压暗 (提示的谷底)', () => {
    expect(scaleColor('#ff0000', 0.5)).toBe('#800000')
    expect(hintColor('#ff0000', 0.5)).toBe('#800000')
    // 倍数 = 1 → 原样
    expect(hintColor('#ff0000', 1)).toBe('#ff0000')
  })

  it('倍数 > 1 → 往白里混 (提示的峰顶)', () => {
    expect(hintColor('#ff0000', 2)).toBe(brighten('#ff0000', 2))
  })

  it('★ 谷底必须比普通暗, 峰顶必须比普通亮 —— 点阵屏上「看得出反应」全靠这个', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
      return r + g + b
    }
    const base = lum('#ff0000')
    const dim = lum(hintColor('#ff0000', 1 / 2))
    const lit = lum(hintColor('#ff0000', 2))
    expect(dim).toBeLessThan(base)
    expect(lit).toBeGreaterThan(base)
    // ★ 点阵屏的真实条件: 亮度是**整帧 LUT** (树莓派按 35% 缩放),
    //   红通道 255 → 89. 谷底 (0.5×) → 44 —— 差一倍, 肉眼看得出.
    const pi = (c: number) => Math.floor((c * 35 + 50) / 100)
    expect(pi(255) / pi(255 * 0.5)).toBeGreaterThan(1.8)
  })
})

// ─────────────────────────────────────────────────────────────
// 3. 引擎: 谁欠着、欠了多久
// ─────────────────────────────────────────────────────────────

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

function n(time: number, midi: number, hand: 'left' | 'right' = 'right'): SongNote {
  return { time, duration: 0.5, midiNote: midi, track: 0, hand, velocity: 0.8 }
}

function makeStubs() {
  const synth = {
    setMasterVolume: () => {},
    resume: () => {},
    playNote: () => {},
    stopNote: () => {},
    stopAll: () => {},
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
  const metronome = { tick: (_accent: boolean) => {} }
  const countdown = { start: (_cb: () => void) => _cb(), cancel: () => {} }
  return { synth, acc, metronome, countdown }
}

const C4 = 60

/** 练习模式 (等弹对) 的 player —— 手别 both, wait 开. */
function makePlayer(song: Song) {
  const { synth, acc, metronome, countdown } = makeStubs()
  const player = new Player(song, synth as any, acc as any, metronome as any, countdown as any)
  useStore.getState().resetScore()
  useStore.getState().setSong(song)
  useStore.setState({
    hand: 'both',
    wait: true,
    waitMs: 400,
    leadNext: false,
    transpose: 0,
    speed: 1,
    currentTime: 0,
    isPlaying: true, // getTimeoutHints 只在「正在播 + 练习模式」时给提示
  })
  return player
}

function step(player: Player, frames: number) {
  const p = player as any
  for (let i = 0; i < frames; i++) p.stepLoop()
}

function press(player: Player, midi: number) {
  player.handleInput({ type: 'down', midi, velocity: 0.8, t: 0, source: 'input' })
}

describe('3. 引擎: 超时提示的判定', () => {
  beforeEach(() => {
    useStore.getState().resetScore()
  })

  it('欠着 999ms 不提示, 到 1000ms 才开始提示', () => {
    const song = makeSong([n(1.0, C4)])
    withFakePerf(0, (setPerf) => {
      const player = makePlayer(song)
      // 走到 C4 进 required (冻住)
      step(player, 65)
      expect(player.isFrozen()).toBe(true)

      // 墙钟走到 999ms —— 还不到 1 秒
      setPerf(999)
      step(player, 1)
      expect(player.getTimeoutHints(999).size).toBe(0)

      // 到 1000ms —— 开始提示
      setPerf(1000)
      step(player, 1)
      const hints = player.getTimeoutHints(1000)
      expect(hints.size).toBe(1)
      expect(hints.has(0)).toBe(true)
      expect(hints.get(0)).toBeGreaterThanOrEqual(TIMEOUT_HINT_MS)
    })
  })

  it('弹对了就不再提示', () => {
    const song = makeSong([n(1.0, C4)])
    withFakePerf(0, (setPerf) => {
      const player = makePlayer(song)
      step(player, 65)
      setPerf(1500)
      step(player, 1)
      expect(player.getTimeoutHints(1500).size).toBe(1)

      press(player, C4) // 弹对
      step(player, 1)
      expect(player.getTimeoutHints(1500).size).toBe(0)
    })
  })

  it('暂停 / 钢琴播放模式 → 不给提示', () => {
    const song = makeSong([n(1.0, C4)])
    withFakePerf(0, (setPerf) => {
      const player = makePlayer(song)
      step(player, 65)
      setPerf(1500)
      step(player, 1)
      expect(player.getTimeoutHints(1500).size).toBe(1)

      useStore.setState({ hand: 'playback' })
      expect(player.getTimeoutHints(1500).size).toBe(0)

      useStore.setState({ hand: 'both', isPlaying: false })
      expect(player.getTimeoutHints(1500).size).toBe(0)
    })
  })

  it('普通的「滚动着弹」模式 (Wait 关) → 不给提示', () => {
    // 用户 2026-12-02 定的生效范围: 只在「等弹对」+「抢先」两种模式.
    const song = makeSong([n(1.0, C4)])
    withFakePerf(0, (setPerf) => {
      const player = makePlayer(song)
      useStore.setState({ wait: false })
      step(player, 65)
      setPerf(1500)
      step(player, 1)
      expect(player.getTimeoutHints(1500).size).toBe(0)
    })
  })

  it('抢先模式: 待弹组没弹全就一直欠着', () => {
    const song = makeSong([n(1.0, C4), n(1.0, 64)])
    withFakePerf(0, (setPerf) => {
      const player = makePlayer(song)
      useStore.setState({ leadNext: true })
      step(player, 65)
      setPerf(1500)
      step(player, 1)
      const hints = player.getTimeoutHints(1500)
      expect(hints.size).toBeGreaterThan(0)

      press(player, C4)
      press(player, 64)
      step(player, 1)
      expect(player.getTimeoutHints(1500).size).toBe(0)
    })
  })
})

// ─────────────────────────────────────────────────────────────
// 4. 网页端渲染: 提示时音条颜色被提亮
// ─────────────────────────────────────────────────────────────

/**
 * 假 2D context —— 记录音条用的**渐变色标**.
 *
 * 音条不是 fillRect 画的, 是 createLinearGradient + roundRect + fill ——
 * 所以颜色在渐变的色标里 (rgba(r,g,b,a)).
 */
function makeFakeCtx() {
  const gradients: {
    x0: number; y0: number; x1: number; y1: number
    stops: { offset: number; color: string }[]
  }[] = []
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
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    arc: () => {},
    fill: () => {},
    stroke: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    setLineDash: () => {},
    measureText: (t: string) => ({ width: t.length * 6 }),
    createLinearGradient: (x0: number, y0: number, x1: number, y1: number) => {
      const g = {
        x0, y0, x1, y1,
        stops: [] as { offset: number; color: string }[],
      }
      gradients.push(g)
      return {
        addColorStop: (offset: number, color: string) => {
          g.stops.push({ offset, color })
        },
      }
    },
    createRadialGradient: () => ({ addColorStop: () => {} }),
  }
  return { ctx, gradients }
}

const W = 1040
const H = 600

describe('4. 网页端: 提示的音条一暗一亮', () => {
  const RIGHT = '#ef4444' // COLORS.hand.right

  /** 画一帧, 返回所有渐变里出现过的颜色 (rgba 字符串). */
  const draw = (
    hints: Map<number, number>,
    style: 'off' | 'fade' | 'highlight',
    peak = 2,
  ) => {
    const song = makeSong([n(0.5, C4)])
    const c = makeFakeCtx()
    drawFrame(
      c.ctx, W, H, W / 52, song, 0, 'right',
      new Set<number>(), null, 0, null, new Map(), 'off',
      new Set<number>(), 'quarter',
      hints, style, peak,
    )
    return c.gradients
  }

  /** 音条的渐变 —— 三个色标 (音条是唯一的线性渐变). */
  const noteGradient = (gs: ReturnType<typeof draw>) =>
    gs.find((g) => g.stops.length === 3)

  const rgba = (hex: string) =>
    `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)}`

  it('没有提示 → 原色; 有提示 → hintColor(base, 倍数)', () => {
    const plain = draw(new Map(), 'off')
    const base = noteGradient(plain)
    expect(base, '没找到右手音条的渐变').toBeTruthy()
    expect(base!.stops.some((s) => s.color === 'rgba(239,68,68,1)')).toBe(true)

    // 高亮样式 + 峰值相位 (elapsed 1000ms → 相位 0 → 峰顶)
    const m = hintFactor(1000, 'highlight', 2)
    expect(m).toBe(2)
    const lit = hintColor(RIGHT, m)
    const hinted = draw(new Map([[0, 1000]]), 'highlight', 2)
    const g = noteGradient(hinted)
    expect(g, '没找到提亮后的音条渐变').toBeTruthy()
    expect(g!.stops.some((s) => s.color.startsWith(rgba(lit)))).toBe(true)
    // 原色不该再出现
    expect(g!.stops.some((s) => s.color === 'rgba(239,68,68,1)')).toBe(false)

    // 关掉提示 → 还是原色 (哪怕引擎说有提示)
    const off = draw(new Map([[0, 1000]]), 'off')
    const g2 = noteGradient(off)!
    expect(g2.stops.some((s) => s.color === 'rgba(239,68,68,1)')).toBe(true)
  })

  it('★ 谷底比普通暗 (以前这里被「倍数 > 1」挡掉了 → 提示等于没反应)', () => {
    // elapsed 1250ms → 相位 250ms → 高亮样式的后半周期 = 谷底 = 1/peak
    const m = hintFactor(1250, 'highlight', 2)
    expect(m).toBe(0.5)
    const dim = hintColor(RIGHT, m)
    const g = noteGradient(draw(new Map([[0, 1250]]), 'highlight', 2))!
    expect(g.stops.some((s) => s.color.startsWith(rgba(dim)))).toBe(true)
    expect(g.stops.some((s) => s.color === 'rgba(239,68,68,1)')).toBe(false)
  })

  it('提亮只改颜色, 不改音条的位置和大小', () => {
    const plain = noteGradient(draw(new Map(), 'off'))!
    const lit = noteGradient(draw(new Map([[0, 1000]]), 'highlight', 2))!
    // 渐变的上下边界 = 音条的上沿和下沿
    expect(lit.y0).toBe(plain.y0)
    expect(lit.y1).toBe(plain.y1)
  })

  it('渐变样式的峰值相位也提亮 (三角波的顶)', () => {
    // 1250ms → 相位 250ms = 三角波的顶点 = 峰值
    const g = noteGradient(draw(new Map([[0, 1250]]), 'fade', 2))!
    const lit = hintColor(RIGHT, hintFactor(1250, 'fade', 2))
    expect(g.stops.some((s) => s.color.startsWith(rgba(lit)))).toBe(true)
  })
})
