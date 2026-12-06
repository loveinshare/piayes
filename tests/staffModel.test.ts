// staffModel 的单测 —— 五线谱的**纯逻辑** (时值换算 / 拍长 / 三连音识别).
//
// ★ 这些是「几分音符一定要正确」这条要求的护栏 (用户 2026-12-06).
//   以前 ticksForDuration 把附点全当不附点 ('qd' 当 1 而不是 1.5),
//   二分/全音符休止符 ('hr'/'wr') 压根不在表里 —— 一小节的 ticks 算不对,
//   VexFlow 就 BadTicks 或者乱填休止符.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  durationToVex,
  restToVex,
  ticksForDuration,
  detectTuplets,
  beatQuartersOf,
  DURATION_VALUES_Q,
} from '../src/render/staffModel'

describe('ticksForDuration —— 时值代码的实际长度', () => {
  it('基本时值', () => {
    expect(ticksForDuration('w')).toBe(4)
    expect(ticksForDuration('h')).toBe(2)
    expect(ticksForDuration('q')).toBe(1)
    expect(ticksForDuration('8')).toBe(0.5)
    expect(ticksForDuration('16')).toBe(0.25)
    expect(ticksForDuration('32')).toBe(0.125)
    expect(ticksForDuration('64')).toBe(0.0625)
  })

  it('★ 附点时值 = 原值 × 1.5 (以前全当不附点)', () => {
    expect(ticksForDuration('wd')).toBe(6)
    expect(ticksForDuration('hd')).toBe(3)
    expect(ticksForDuration('qd')).toBe(1.5)
    expect(ticksForDuration('8d')).toBe(0.75)
    expect(ticksForDuration('16d')).toBe(0.375)
    expect(ticksForDuration('32d')).toBe(0.1875)
    expect(ticksForDuration('64d')).toBe(0.09375)
  })

  it('★ 休止符: 二分/全音符以前不在表里 (落回默认值 1)', () => {
    expect(ticksForDuration('hr')).toBe(2)
    expect(ticksForDuration('wr')).toBe(4)
    expect(ticksForDuration('qr')).toBe(1)
    expect(ticksForDuration('8r')).toBe(0.5)
  })

  it('★ 附点休止符 —— 点号在类型字母**之前** (VexFlow 的解析顺序)', () => {
    // restToVex 产出的是 'qdr' 这种 (点在前) —— VexFlow 的正则是
    // /(\d*\/?\d+|[a-z])(d*)([nrhms]|$)/, 'qrd' 那个点会被丢掉.
    expect(restToVex(1.5)).toBe('qdr')
    expect(ticksForDuration('qdr')).toBe(1.5)
    expect(ticksForDuration('8dr')).toBe(0.75)
  })
})

describe('durationToVex —— 音符持续 → 时值代码', () => {
  it('取 ≤ 实际值的最大时值', () => {
    expect(durationToVex(1)).toBe('q')
    expect(durationToVex(0.5)).toBe('8')
    expect(durationToVex(0.25)).toBe('16')
    expect(durationToVex(2)).toBe('h')
    expect(durationToVex(4)).toBe('w')
  })

  it('附点', () => {
    expect(durationToVex(1.5)).toBe('qd')
    expect(durationToVex(0.75)).toBe('8d')
    expect(durationToVex(3)).toBe('hd')
  })

  it('极短音 snap 到最小的 64 分 (不是 0)', () => {
    expect(durationToVex(0.05)).toBe('64')
    expect(durationToVex(0)).toBe('64')
  })

  it('★ 永不返回比实际值更长的时值 (超了 → Voice 总 ticks 不对 → BadTicks)', () => {
    // 1.6 拍: 升到 'h' (2 拍) 就超了 → 停在 'q' (1 拍)
    const r = durationToVex(1.6)
    expect(ticksForDuration(r)).toBeLessThanOrEqual(1.6 + 1e-6)
    // 每一档都验一遍: 实际值刚好比某档大一点点时, 不能跳到超出它的那档
    for (const [q, code] of DURATION_VALUES_Q) {
      const dur = durationToVex(q * 1.4)
      expect(ticksForDuration(dur)).toBeLessThanOrEqual(q * 1.4 + 1e-6)
      void code
    }
  })
})

describe('beatQuartersOf —— 一拍多长', () => {
  it('简单拍子 = 4/分母', () => {
    expect(beatQuartersOf({ numerator: 4, denominator: 4 })).toBe(1)
    expect(beatQuartersOf({ numerator: 3, denominator: 4 })).toBe(1)
    expect(beatQuartersOf({ numerator: 2, denominator: 4 })).toBe(1)
    expect(beatQuartersOf({ numerator: 6, denominator: 8 })).toBe(1.5)
  })

  it('★ 复拍子 (6/8, 9/8, 12/8) 一拍 = 附点四分 = 1.5 拍', () => {
    expect(beatQuartersOf({ numerator: 6, denominator: 8 })).toBe(1.5)
    expect(beatQuartersOf({ numerator: 9, denominator: 8 })).toBe(1.5)
    expect(beatQuartersOf({ numerator: 12, denominator: 8 })).toBe(1.5)
  })

  it('3/8 不是复拍子 (一拍就是一个八分)', () => {
    expect(beatQuartersOf({ numerator: 3, denominator: 8 })).toBe(0.5)
  })
})

describe('detectTuplets —— 三连音识别', () => {
  it('★ 八分三连音: 三个音各占 1/3 拍', () => {
    const groups = detectTuplets([0, 1 / 3, 2 / 3], [1 / 3, 1 / 3, 1 / 3])
    expect(groups).toHaveLength(1)
    expect(groups[0].count).toBe(3)
    expect(groups[0].noteDuration).toBe('8')
    expect(groups[0].unitQuarters).toBeCloseTo(1 / 3)
  })

  it('十六分三连音: 六个音各占 1/6 拍', () => {
    const offs = [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6]
    const durs = Array(6).fill(1 / 6)
    const groups = detectTuplets(offs, durs)
    expect(groups).toHaveLength(1)
    expect(groups[0].count).toBe(6)
    expect(groups[0].noteDuration).toBe('16')
  })

  it('★ 12/8 里的三个八分音符**不是**三连音 (那是正常的三拍)', () => {
    // 三个八分各 0.5 拍 —— 间距 0.5, 跟 1/3 差得够远, 不该判成三连音
    const groups = detectTuplets([0, 0.5, 1.0], [0.5, 0.5, 0.5])
    expect(groups).toHaveLength(0)
  })

  it('普通八分音符 (间距 0.5) 不判成三连音', () => {
    const groups = detectTuplets([0, 0.5, 1.0, 1.5], [0.5, 0.5, 0.5, 0.5])
    expect(groups).toHaveLength(0)
  })

  it('普通四分音符不判成三连音', () => {
    const groups = detectTuplets([0, 1, 2], [1, 1, 1])
    expect(groups).toHaveLength(0)
  })

  it('不够三个音就不判', () => {
    expect(detectTuplets([0, 1 / 3], [1 / 3, 1 / 3])).toHaveLength(0)
    expect(detectTuplets([], [])).toHaveLength(0)
  })

  it('两个三连音组分开识别', () => {
    const offs = [0, 1 / 3, 2 / 3, 2, 2 + 1 / 3, 2 + 2 / 3]
    const durs = Array(6).fill(1 / 3)
    const groups = detectTuplets(offs, durs)
    expect(groups).toHaveLength(2)
    expect(groups[0].startIdx).toBe(0)
    expect(groups[1].startIdx).toBe(3)
  })
})


// ---------------------------------------------------------------------------
// 端到端: 真的月光奏鸣曲 MIDI → 三连音要认得出来
// ---------------------------------------------------------------------------
describe('月光奏鸣曲的三连音', () => {
  it('第一小节右手的 12 个三连八分要认成 4 组三连音', async () => {
    const { parseMidi } = await import('../src/parser/parseMidi')
    const { __test__ } = await import('../src/render/StaffView')
    const buf = readFileSync(
      resolve(__dirname, '../public/library/beethoven/moonlight-sonata-mvt1.mid'),
    )
    const song = parseMidi(new Uint8Array(buf))
    const measureBeats = __test__.buildMeasureBeats(song)
    const m0 = song.measures[0]

    // tempo map 的换算 (跟 StaffView 里一样)
    const { TempoMap } = await import('../src/util/tempoMap')
    const tempoMap = new TempoMap(song.bpms, song.timeSignature.denominator)
    const secPerQuarterAt = (t: number) => tempoMap.secPerQuarterAt(t)

    const filled = __test__.fillWithRests(
      measureBeats[0].right.beats,
      m0.time,
      m0.duration,
      secPerQuarterAt,
    )
    const tuplets = __test__.detectTupletsInMeasure(filled, secPerQuarterAt)

    // 12 个音 = 4 组三连音, 每组 3 个
    const groups = new Set(tuplets.values())
    expect(groups.size).toBe(4)
    for (const g of groups) {
      expect(g.count).toBe(3)
      expect(g.noteDuration).toBe('8')
    }
    // 每个三连音里的音都要写 '8' (八分三连音), 实际各占 1/3 拍
    const members = [...tuplets.entries()].filter(([, g]) => g === groups.values().next().value)
    expect(members.length).toBe(3)
    expect(members[0][0]).toBeGreaterThanOrEqual(0)
  })
})
