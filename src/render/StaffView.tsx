// StaffView — VexFlow 渲染五线谱 (双大谱表 / 钢琴).
//
// ★ 2026-12-06 重写 —— 用户要求「主界面能切 flow / 五线谱」, 顺带把这个
//   当年「觉得不好用」所以藏起来的组件修好. 改了四件事:
//
//   1. **布局**: 以前只画 1 行 system (height 固定 128px), 而且 `maxSystems`
//      那段会把**多出来的小节强行塞进最后一行** —— 38 小节挤成一行, 谁都读不了.
//      现在: 全部小节按内容宽度切进多行 system, 行数不限, 纵向排开.
//   2. **跟随播放头**: 以前只有横向滚动 (scrollLeft), 纵向不动, 而且读的是
//      store 里被限流到 10Hz 的 currentTime (每 100ms 跳一次).
//      现在: 读 player 的**连续**时间, 纵向滚到当前小节那一行居中.
//   3. **时值正确**: ticksForDuration 以前把附点全当不附点 ('qd' 当 1 而不是 1.5),
//      二分/全音符休止符 ('hr'/'wr') 压根不在表里 —— 一小节的 ticks 算不对,
//      VexFlow 就 BadTicks 或者乱填休止符. 现在抽到 staffModel.ts, 全对上了.
//   4. **三连音**: MIDI 里三连音只是「三个音差 1/3 拍」, 没有标记.
//      不认的话 0.33 拍的音被 snap 成十六分, 三个十六分挤在一拍里 → 谱子看着缺半拍.
//
// 设计要点:
//   - 每只手 = 1 个 VexFlow Voice, stem 方向由 VexFlow 按音高自动判定.
//   - 用真休止符填充空拍.
//   - Cross-measure tie 用 midi 整数匹配, 跨 enharmonic 也对.
//   - Beam 组在节拍边界断开.
//   - 谱面用 ctx.fillText 标**小节号**和**速度标记 (♩=N)** —— 前者是谱面惯例,
//     后者是「这一段变快/变慢」的唯一权威标志 (用户 2026-12-06 点名要的).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  Voice,
  Formatter,
  Barline,
  Beam,
  Accidental,
  StaveTie,
  Tuplet,
} from 'vexflow/bravura'
import { useStore } from '../store'
import { abRange } from '../engine/abSegment'
import type { Song, SongNote, Hand } from '../types'
import { TempoMap } from '../util/tempoMap'
import {
  durationToVex,
  restToVex,
  ticksForDuration,
  detectTuplets,
  beatQuartersOf,
  type TupletGroup,
} from './staffModel'

// 布局参数
const PADDING = 28
/**
 * 顶部留白 —— 上面要放**标题区** (曲名 + 作曲家) 和第一行的速度标记/小节号.
 * 不留的话第一行的谱表贴在 y=0, 文字画在 tY-8 就跑到 SVG 外面被裁掉了.
 */
const TOP_PADDING = 86 // 标题区 (曲名+作曲家) + 第一行上方的速度标记/小节号
const MIN_MEASURE_WIDTH = 150
// 一行放得下的小节宽度上限 —— 密集的小节要**给够空间**, 不然音符挤成一团.
//   这首降E大调夜曲平均每小节 26 个音符组 (左手是宽音程和弦), 按 13px/音符
//   给宽度的话一个音只剩 10px —— 符头叠在一起, 整页糊掉.
//   20px/音符 是「符头(11px) + 升降号 + 一点余量」的下限.
const MAX_MEASURE_WIDTH = 560
/** 每个音符组占多少 px (符头 11px + 升降号 + 余量) */
const PX_PER_NOTE_GROUP = 20
const CHORD_EPS = 0.02 // onset grouping epsilon (秒)
const SYSTEM_HEIGHT = 108 // 每行: 高音谱表 40 + 间隔 28 + 低音谱表 40
const SYSTEM_GAP = 34 // 行与行之间 —— OSMD 的行距比这个宽松
const BASS_Y_OFFSET = 68 // 低音谱表相对高音谱表的 y 偏移

// ---------------------------------------------------------------------------
// 纸面样式 —— 照着主流乐谱库的样子来 (OSMD / abcjs / Synthesia 的谱面窗格):
// **白纸 + 纯黑墨**. 之前用「深色底 + 左手蓝右手红」, 看着像游戏 UI 不像乐谱.
// 左右手不用颜色区分 —— 高音谱号在上、低音谱号在下, 天然分得开 (OSMD 就这么干).
// ---------------------------------------------------------------------------
/** 纸色 —— 略带暖白, 比纯白柔和 (长时间看不像纸). */
const PAPER = '#fbfaf7'
/** 墨色 —— 不是纯黑, 带一点暖 (印刷墨的感觉). */
const INK = '#1a1a1a'
/** 淡墨 —— 谱线/次要信息. */
const INK_SOFT = '#4a4a4a'
/** 衬线字体 —— 谱面文字用衬线 (曲名/速度标记/小节号), 无衬线太像 UI. */
const SERIF = "Georgia, 'Times New Roman', 'Liberation Serif', serif"


// ---------------------------------------------------------------------------
// 数据模型
// ---------------------------------------------------------------------------
interface BeatEvent {
  keys: string[]
  midis: number[]
  time: number
  durInQuarter: number
  isRest: boolean
  /** chord 里每个音对应 song.notes 数组下标, 用来查 player.getNoteStates() (noteIndex-keyed) 做上色. */
  noteIndex: number[]
}

interface HandBeats {
  beats: BeatEvent[]
  /** 待向后一小节连 tie 的源 — 记录 midi, 下一小节找匹配 */
  pendingTies: { midi: number }[]
}

type MeasureBeats = {
  right: HandBeats
  left: HandBeats
}

/** 排好的一行 (system) —— 一行里放得下若干小节. */
interface StaffSystem {
  startIdx: number
  endIdx: number
  /** 这一行在整张谱里的 y */
  y: number
  /** 这一行所有小节的宽度和 */
  width: number
}

/** 整张谱的布局 —— RAF 循环靠它把「当前时间」换算成「屏幕坐标」. */
interface StaffLayout {
  systems: StaffSystem[]
  measureWidths: number[]
  /** 第 i 个小节在**它那一行里**的 x */
  measureX: number[]
  /** 第 i 个小节在第几行 */
  systemOfMeasure: number[]
  totalWidth: number
  totalHeight: number
}

// ---------------------------------------------------------------------------
// 纯逻辑 —— 时值换算在 staffModel.ts, 这里只留跟谱面结构有关的
// ---------------------------------------------------------------------------
function midiToVexKey(midi: number): string {
  const names = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']
  const pc = ((midi % 12) + 12) % 12
  const oct = Math.floor(midi / 12) - 1
  return names[pc] + '/' + oct
}

/**
 * Greedy bin-pack measures into systems.
 * Input: 每个 measure 的估算宽度 + 每个 system 的可用宽度 (容器宽 - padding).
 * Output: system boundaries —— system i 包含 [startIdx, endIdx] (含).
 * 例: binPackIntoSystems([100, 200, 150, 100], 400) → [[0, 1], [2, 3]]  (前 2 个塞第一行, 后 2 个塞第二行)
 * greedy: 一个 measure 超过 availableWidth 时, 单独占一行 (不切 measure).
 */
export function binPackIntoSystems(
  measureWidths: number[],
  availableWidth: number,
): Array<{ startIdx: number; endIdx: number }> {
  if (measureWidths.length === 0) return []
  const systems: Array<{ startIdx: number; endIdx: number }> = []
  let start = 0
  let acc = 0
  for (let i = 0; i < measureWidths.length; i++) {
    const w = measureWidths[i]
    if (i > start && acc + w > availableWidth) {
      // 当前 measure 放不下, 结束当前 system
      systems.push({ startIdx: start, endIdx: i - 1 })
      start = i
      acc = w
    } else {
      acc += w
    }
  }
  if (start <= measureWidths.length - 1) {
    systems.push({ startIdx: start, endIdx: measureWidths.length - 1 })
  }
  return systems
}

function fifthsToKeyName(fifths: number): string {
  const names = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#']
  return names[fifths + 7] ?? 'C'
}

function noteHandOf(n: SongNote, song: Song): Hand {
  if (n.hand) return n.hand
  if (song.pitchSplit !== undefined) {
    return n.midiNote < song.pitchSplit ? 'left' : 'right'
  }
  if (n.track === song.hands.left) return 'left'
  return 'right'
}

/**
 * 把 song.notes 摊平成 (measureIdx, handIdx) 的 BeatEvent[], 按 onset (CHORD_EPS) 合并.
 */
function buildMeasureBeats(song: Song): MeasureBeats[] {
  // tempo map (spec P2-3 / P1-18): 时值换算要按**该音所在时刻**的速度,
  // 不能用整首第一个 BPM —— 变速的曲子会整体错.
  const tempoMap = new TempoMap(song.bpms, song.timeSignature.denominator)

  const out: MeasureBeats[] = song.measures.map(() => ({
    right: { beats: [], pendingTies: [] },
    left: { beats: [], pendingTies: [] },
  }))

  // 1) 把每个 note 落到 (mIdx, hand), 同时记下 song.notes 数组下标
  const assigned: { num: number; hand: Hand; note: SongNote; noteIndex: number }[] = []
  for (let i = 0; i < song.notes.length; i++) {
    const n = song.notes[i]
    let mIdx = 0
    for (let mi = 0; mi < song.measures.length; mi++) {
      if (n.time >= song.measures[mi].time - 0.001) mIdx = mi
      else break
    }
    const hand = noteHandOf(n, song)
    assigned.push({ num: mIdx, hand, note: n, noteIndex: i })
  }

  // 2) 同一 (measureIdx, hand) 内按 onset 时间分组
  type Group = { mIdx: number; hand: Hand; notes: SongNote[]; noteIndices: number[] }
  const groups: Group[] = []
  const sorted = [...assigned].sort(
    (a, b) =>
      a.num - b.num ||
      (a.hand === b.hand ? 0 : a.hand === 'right' ? -1 : 1) ||
      a.note.time - b.note.time,
  )
  for (const a of sorted) {
    const last = groups[groups.length - 1]
    if (
      last &&
      last.mIdx === a.num &&
      last.hand === a.hand &&
      Math.abs(last.notes[0].time - a.note.time) < CHORD_EPS
    ) {
      last.notes.push(a.note)
      last.noteIndices.push(a.noteIndex)
    } else {
      groups.push({ mIdx: a.num, hand: a.hand, notes: [a.note], noteIndices: [a.noteIndex] })
    }
  }

  // 3) 每个 group 推入对应手 (single voice, 持续 = max note duration)
  for (const g of groups) {
    const handBeats = out[g.mIdx][g.hand]
    const notes = [...g.notes].sort((a, b) => b.midiNote - a.midiNote)
    // noteIndices 按 midi 降序重排, 跟 midis 平行
    const sortedIdx: number[] = notes.map((n) => g.noteIndices[g.notes.indexOf(n)])
    handBeats.beats.push({
      keys: notes.map((n) => midiToVexKey(n.midiNote)),
      midis: notes.map((n) => n.midiNote),
      time: g.notes[0].time,
      // durInQuarter 的单位是"四分音符" —— 音符时长是**秒**, 必须除以
      // 该时刻一个四分音符的秒数. (旧实现乘 quarterPerWhole, 量纲错了 ——
      //  120bpm 的四分音符被算成 0.5 个四分音符, 乐谱里全是短音+长休止. spec P1-18)
      durInQuarter: Math.max(
        ...notes.map((n) => n.duration / tempoMap.secPerQuarterAt(n.time)),
      ),
      isRest: false,
      noteIndex: sortedIdx,
    })
  }

  // 4) 找出 cross-measure ties (note.time + duration > measureEnd)
  for (let mi = 0; mi < out.length; mi++) {
    const mEnd = song.measures[mi].time + song.measures[mi].duration
    for (const hand of ['right', 'left'] as const) {
      const hb = out[mi][hand]
      for (const b of hb.beats) {
        if (b.isRest) continue
        const endSec = b.time + b.durInQuarter * tempoMap.secPerQuarterAt(b.time)
        if (endSec > mEnd + 0.001) {
          for (const midi of b.midis) {
            hb.pendingTies.push({ midi })
          }
        }
      }
    }
  }

  return out
}

/**
 * 在两小节之间插入休止符. 关键: 若 beat 跨过 measure 边界, 裁剪 durInQuarter
 * 令本小节刚好填满. snap 到 VexFlow 时值后, 总和 = measureDur.
 */
function fillWithRests(
  beats: BeatEvent[],
  measureTime: number,
  measureDur: number,
  secPerQuarterAt: (t: number) => number,
): BeatEvent[] {
  const measureEnd = measureTime + measureDur
  const measureDurInQuarter = measureDur / secPerQuarterAt(measureTime)
  if (beats.length === 0) {
    return [{
      keys: ['b/4'],
      midis: [],
      time: measureTime,
      durInQuarter: measureDurInQuarter,
      isRest: true,
      noteIndex: [],
    }]
  }
  const out: BeatEvent[] = []
  let cursorSec = measureTime
  const EPS = 0.005
  for (const b of beats) {
    const gap = b.time - cursorSec
    if (gap > EPS) {
      out.push({
        keys: ['b/4'],
        midis: [],
        time: cursorSec,
        durInQuarter: gap / secPerQuarterAt(cursorSec),
        isRest: true,
        noteIndex: [],
      })
    }
    // 若 beat 跨过 measure 边界, 裁剪 durInQuarter 令本小节刚好填满
    // 剩余部分由下一小节对应音的 tie 接上 (pendingTies 已记录)
    const rawEndSec = b.time + b.durInQuarter * secPerQuarterAt(b.time)
    const clippedDurInQuarter =
      rawEndSec > measureEnd + EPS
        ? (measureEnd - b.time) / secPerQuarterAt(b.time)
        : b.durInQuarter
    const clipped: BeatEvent =
      clippedDurInQuarter < b.durInQuarter - 0.001
        ? { ...b, durInQuarter: Math.max(clippedDurInQuarter, 0.05) }
        : b
    out.push(clipped)
    cursorSec = b.time + clipped.durInQuarter * secPerQuarterAt(b.time)
  }
  const tail = measureEnd - cursorSec
  if (tail > EPS) {
    out.push({
      keys: ['b/4'],
      midis: [],
      time: cursorSec,
      durInQuarter: tail / secPerQuarterAt(cursorSec),
      isRest: true,
      noteIndex: [],
    })
  }
  return out
}

/**
 * 找出这一小节里哪些音是三连音.
 *
 * 判据在 staffModel.detectTuplets 里 —— 按**四分音符**当基准:
 * 连续 3 个音各占 1/3 拍 (八分三连音) 或 6 个各占 1/6 拍 (十六分三连音).
 *
 * ★ 不能按「拍」切窗判: 12/8 里一拍就是 3 个八分音符, 那是**正常**的
 *   (不是三连音). 按拍切窗会把每个八分都当成三连音的一部分.
 *
 * @param filled 这一小节填完休止符后的 beats (含休止符 —— 休止符会打断三连音)
 * @param secPerQuarterAt 秒 → 四分音符 的换算
 */
function detectTupletsInMeasure(
  filled: BeatEvent[],
  secPerQuarterAt: (t: number) => number,
): Map<number, TupletGroup> {
  const out = new Map<number, TupletGroup>()
  // 只看发声的音 —— 休止符会把三连音打断, 所以遇到休止符就断开分组.
  const sounding: Array<{ idx: number; time: number; dur: number }> = []
  filled.forEach((b, i) => {
    if (b.isRest) return
    sounding.push({ idx: i, time: b.time, dur: b.durInQuarter })
  })
  if (sounding.length < 3) return out

  // 一段连续的音里找三连音 (休止符处分段)
  let seg: typeof sounding = []
  const flush = () => {
    if (seg.length >= 3) {
      // ★ offsets 要的是**四分音符为单位的间距**, 不是秒!
      //   秒 → 拍 的换算漏过一次, 结果月光奏鸣曲的三连音一个都认不出来
      //   (12 个音的间距是 0.4545 秒, 跟单位 1/3 拍比 → 差 0.12, 判不出来).
      const groups = detectTuplets(
        seg.map((s, i) =>
          i === 0 ? 0 : (s.time - seg[0].time) / secPerQuarterAt(s.time),
        ),
        seg.map((s) => s.dur),
      )
      for (const g of groups) {
        for (let k = 0; k < g.count; k++) {
          const target = seg[g.startIdx + k]
          if (target) out.set(target.idx, g)
        }
      }
    }
    seg = []
  }
  // 发声音之间如果有休止符 (即时间不连续) → 分段
  let prevEnd = -Infinity
  for (const s of sounding) {
    if (prevEnd >= 0 && s.time - prevEnd > 0.02) flush()
    seg.push(s)
    prevEnd = s.time + s.dur * secPerQuarterAt(s.time)
  }
  flush()
  return out
}

/**
 * 把 BeatEvent[] 转成 StaveNote[] + Beam[] + Tuplet[].
 */
function buildStaveNotes(
  beats: BeatEvent[],
  hand: Hand,
  secPerQuarterAt: (t: number) => number,
  expectedQuarters: number,
  timeSig: { numerator: number; denominator: number } = { numerator: 4, denominator: 4 },
  tupletOf: Map<number, TupletGroup> = new Map(),
): { notes: StaveNote[]; beams: Beam[]; tuplets: Tuplet[] } {
  const clef = hand === 'right' ? 'treble' : 'bass'
  const EPS_Q = 0.02

  // 第一遍: snap 每个 beat 的 durInQuarter 到最近 VexFlow 时值 (round down)
  type Snapped = {
    dur: string
    quarter: number
    isRest: boolean
    beat: BeatEvent
    /** 这个音是不是三连音组的一员 */
    tuplet?: TupletGroup
  }
  const snapped: Snapped[] = beats.map((b, i) => {
    const tuplet = tupletOf.get(i)
    if (tuplet) {
      // 三连音里的音: 谱面写 '8' (八分三连音) 或 '16' (十六分三连音),
      // 实际每个只占 1/3 拍 / 1/6 拍.
      // VexFlow 的 Tuplet 会把 ticks 乘 notesOccupied/numNotes —— 3 个 '8'
      // 乘 2/3 = 1/3 拍 ✓, 6 个 '16' 乘 4/6 = 1/6 拍 ✓.
      // 这里自己算的 quarter 用同一个值, 小节总 ticks 才对得上.
      return {
        dur: tuplet.noteDuration,
        quarter: tuplet.unitQuarters,
        isRest: false,
        beat: b,
        tuplet,
      }
    }
    if (b.isRest) {
      const dur = restToVex(b.durInQuarter)
      return { dur, quarter: ticksForDuration(dur), isRest: true, beat: b }
    }
    const dur = durationToVex(b.durInQuarter)
    return { dur, quarter: ticksForDuration(dur), isRest: false, beat: b }
  })

  // 第二遍: 校验总和. 不够时, 优先延长最后一个 rest, 不足则在尾部追加 rest.
  let total = snapped.reduce((s, x) => s + x.quarter, 0)
  if (total < expectedQuarters - EPS_Q) {
    // 先尝试延长最后一个 rest
    const last = snapped[snapped.length - 1]
    let need = expectedQuarters - total
    if (last && last.isRest) {
      const extendedDur =
        need >= 4 ? 'wr' :
        need >= 2 ? 'hr' :
        need >= 1 ? 'qr' :
        need >= 0.5 ? '8r' : '16r'
      last.dur = extendedDur
      last.quarter = ticksForDuration(extendedDur)
      need = expectedQuarters - snapped.reduce((s, x) => s + x.quarter, 0)
    }
    // 若还不够, 追加 rest 直至填满
    while (need > EPS_Q) {
      const tailDur =
        need >= 4 ? 'wr' :
        need >= 2 ? 'hr' :
        need >= 1 ? 'qr' :
        need >= 0.5 ? '8r' : '16r'
      snapped.push({
        dur: tailDur,
        quarter: ticksForDuration(tailDur),
        isRest: true,
        beat: {
          keys: ['b/4'],
          midis: [],
          time: 0,
          durInQuarter: ticksForDuration(tailDur),
          isRest: true,
          noteIndex: [],
        },
      })
      need -= ticksForDuration(tailDur)
    }
  }

  // 构造 StaveNote
  // ★ **不设 setStyle** —— VexFlow 默认就是黑墨. 以前按手染成红/蓝, 那是
  //   游戏 UI 的配色, 不像乐谱 (主流库 OSMD/abcjs/Synthesia 都是纯黑).
  const notes: StaveNote[] = []
  for (const s of snapped) {
    const sn = s.isRest
      ? new StaveNote({ keys: ['b/4'], duration: s.dur, clef })
      : new StaveNote({ keys: s.beat.keys, duration: s.dur, clef })
    notes.push(sn)
  }

  // 三连音: 把组里的音符包成 Tuplet (numNotes 挤 notesOccupied 个位置).
  //   Tuplet 构造时会 note.setTuplet(this) —— VexFlow 把这些音的 ticks 乘
  //   notesOccupied/numNotes, 于是 3 个 '8' 正好占 1 拍.
  const tuplets: Tuplet[] = []
  const handled = new Set<number>()
  for (const [i, s] of snapped.entries()) {
    if (!s.tuplet || handled.has(i)) continue
    const g = s.tuplet
    const members: StaveNote[] = []
    for (let k = 0; k < g.count; k++) {
      const idx = i + k
      if (idx >= notes.length) break
      members.push(notes[idx])
      handled.add(idx)
    }
    if (members.length < g.count) continue
    const numNotes = g.count
    const notesOccupied = g.count === 3 ? 2 : 4
    try {
      const tuplet = new Tuplet(members, {
        numNotes,
        notesOccupied,
        // bracketed=false → 只画记号不画方括号 (标准记谱法: 连杠的三连音只写个「3」)
        bracketed: false,
        // ratioed=false → 写「3」而不是「3:2」 (3:2 是「三个占两个」的比值写法,
        //   简单三连音的标准记号就是「3」)
        ratioed: false,
      })
      tuplets.push(tuplet)
    } catch {
      // 建不起来就当普通音 (不画三连音记号, 但音还是对的)
    }
  }

  // Beam 组: 8/16/32/64 拍连续; 遇 rest / 非 beamable / 跨节拍边界就断.
  // 关键: ≤ 8th 的 rest 不 break (跨拍 8th 节奏常见); 更长的 rest 强制 break.
  const beams: Beam[] = []
  const canBeam = (idx: number): boolean => {
    const s = snapped[idx]
    // ★ 三连音的音**也要连符杠** —— VexFlow 不会自动给它们连.
    //   (之前这里 return false, 结果月光奏鸣曲的每个三连音都带着单独的符尾.)
    //   连上之后 Tuplet 会自动只画「3」不画方括号 (bracketed=false).
    if (s.isRest) {
      const t = ticksForDuration(s.dur)
      return t <= 0.5
    }
    return /^(8|16|32|64)(d)?$/.test(s.dur)
  }
  const contiguousWith = (a: BeatEvent, b: BeatEvent): boolean => {
    return Math.abs(a.time + a.durInQuarter * secPerQuarterAt(a.time) - b.time) < 0.01
  }
  // beat 长度 (秒) —— **复拍子 (6/8, 9/8, 12/8) 一拍 = 附点四分**,
  // 不是 4/denominator (那样算的话 12/8 每两个八分就断一次符杠).
  const anchorSec = snapped.length > 0 ? snapped[0].beat.time : 0
  const beatSec = secPerQuarterAt(anchorSec) * beatQuartersOf(timeSig)
  let i = 0
  while (i < notes.length) {
    if (!canBeam(i)) {
      i++
      continue
    }
    let j = i
    while (
      j < notes.length &&
      canBeam(j) &&
      (j === i || contiguousWith(snapped[j - 1].beat, snapped[j].beat))
    ) {
      // 跨节拍边界就停.
      //
      // ★ 比的是两个音的**开始**时间落在哪一拍 —— 不是「前一个的结束」.
      //   相邻的音是连续的, 前一个的结束 == 当前的开始, 拿这两个比拍号
      //   **永远相等** ⇒ 符杠永远不会断 ⇒ 一条符杠横贯整个小节 (看着像条粗线).
      //   (这个 bug 是老代码带下来的 —— 以前五线谱没挂载, 没人看见.)
      if (j > i) {
        const prevStartSec = snapped[j - 1].beat.time
        const curStartSec = snapped[j].beat.time
        const prevBeatIdx = Math.floor((prevStartSec - anchorSec) / beatSec + 1e-6)
        const curBeatIdx = Math.floor((curStartSec - anchorSec) / beatSec + 1e-6)
        if (prevBeatIdx !== curBeatIdx) break
      }
      j++
    }
    if (j - i >= 2) {
      beams.push(new Beam(notes.slice(i, j)))
    }
    i = j
  }

  return { notes, beams, tuplets }
}

/** 取第 idx 小节的拍号。整首一个拍号的曲子里 measure 上没有这两项, 回退到 song.timeSignature。 */
function measureTimeSigOf(
  song: Song,
  idx: number,
): { numerator: number; denominator: number } {
  const m = song.measures[idx]
  return {
    numerator: m?.numerator ?? song.timeSignature.numerator,
    denominator: m?.denominator ?? song.timeSignature.denominator,
  }
}

// ---------------------------------------------------------------------------
// 组件
// ---------------------------------------------------------------------------
interface Props {
  /** 播放器引用 —— 读连续时间 + per-note 评分状态. */
  playerRef?: React.MutableRefObject<{
    getPressedNotes?: () => Set<number>
    getPlayingNotes?: () => Set<SongNote>
    isFrozen?: () => boolean
    getWaitTarget?: () => SongNote | null
    /** 连续歌曲时间 (秒) —— 不经 store (store 里那个被限流到 10Hz). */
    getCurrentTime?: () => number
    /** 键 = noteIndex (song.notes 数组下标), 值 = 当前评分状态. */
    getNoteStates?: () => Map<number, 'hit' | 'miss' | 'late'>
  } | null>
}

export function StaffView({ playerRef }: Props) {
  const song = useStore((s) => s.song)
  const abA = useStore((s) => s.abA)
  const abB = useStore((s) => s.abB)
  const loopRange = useMemo(() => abRange(abA, abB), [abA, abB])

  const containerRef = useRef<HTMLDivElement | null>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const svgHostRef = useRef<HTMLDivElement>(null)
  const cursorRef = useRef<HTMLDivElement>(null)
  const hlRef = useRef<HTMLDivElement>(null)
  const bandRef = useRef<HTMLDivElement>(null)
  const layoutRef = useRef<StaffLayout | null>(null)
  // per-note 上色: 存每个音符的 SVG 元素 —— 画完后直接改 path 的 fill/stroke.
  // ★ 以前用 note.setStyle() —— 那是改 JS 对象, **不碰 DOM**, 屏幕上一点变化都没有.
  const paintRef = useRef<Array<{ el: SVGElement | null; hand: Hand; noteIndex: number[] }>>([])

  // 容器宽度 —— 切分小节要用它 (窗口变了要重排).
  //
  // ★ 用 **callback ref** 而不是 useEffect + useRef —— 因为曲子没加载时组件
  //   走的是「加载曲目后显示五线谱」那个早退分支, 容器 div 根本不存在.
  //   以前用 useEffect(..., []) 的写法: 首次挂载时容器还没渲染 → ref 是 null →
  //   直接 return → 依赖数组是空的, **曲子后来加载了也不会重跑** → 容器宽度
  //   永远是 0 → 每行只塞得下一个小节 (整张谱挤成一条竖柱).
  //   用户如果**以五线谱模式打开应用** (viewMode 存在 prefs 里), 必踩.
  //   callback ref 的语义就是「元素什么时候出现, 什么时候开始观察」.
  const [containerW, setContainerW] = useState(0)
  const roRef = useRef<ResizeObserver | null>(null)
  const attachContainer = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect()
    roRef.current = null
    containerRef.current = el
    if (!el) return
    setContainerW(el.clientWidth)
    const ro = new ResizeObserver(() => setContainerW(el.clientWidth))
    ro.observe(el)
    roRef.current = ro
  }, [])

  // ---- 画谱 ----
  useEffect(() => {
    if (!song || !svgHostRef.current || !innerRef.current) return
    const host = svgHostRef.current
    const innerEl = innerRef.current
    // 清空容器 —— 里面放的是 VexFlow 自己生成的 SVG, 不是用户输入,
    // 所以这里用 innerHTML 是安全的 (没有 XSS 面).
    // 后端现在也统一带 CSP (见 scripts/server/http-headers.mjs), 兜住万一.
    host.innerHTML = ''
    paintRef.current = []
    const songData: Song = song

    const keyName = fifthsToKeyName(songData.keyFifths ?? 0)

    const hasRight = songData.notes.some((n) => noteHandOf(n, songData) === 'right')
    const hasLeft = songData.notes.some((n) => noteHandOf(n, songData) === 'left')
    if (!hasRight && !hasLeft) return

    // 整个 useEffect 包一层 try/catch —— VexFlow 内部任何异常都不应该把整页拖黑
    try {
      renderStaff()
    } catch (e) {
      console.warn('[staff] render failed:', (e as Error).message)
    }

    function renderStaff() {
      const measureBeats = buildMeasureBeats(songData)
      const nMeasures = songData.measures.length
      if (nMeasures === 0) return

      const tempoMap = new TempoMap(songData.bpms, songData.timeSignature.denominator)
      const secPerQuarterAt = (t: number) => tempoMap.secPerQuarterAt(t)

      // ---- 切分小节宽度 ----
      const widths = new Array(nMeasures).fill(MAX_MEASURE_WIDTH)
      for (let i = 0; i < nMeasures; i++) {
        const m = measureBeats[i]
        const groups = m.right.beats.length + m.left.beats.length
        const desired = MIN_MEASURE_WIDTH + groups * PX_PER_NOTE_GROUP
        widths[i] = Math.max(MIN_MEASURE_WIDTH, Math.min(MAX_MEASURE_WIDTH, desired))
      }

      // ---- 切成若干行 (每行都放得下) ----
      const availableWidth = Math.max(MIN_MEASURE_WIDTH, containerW - PADDING * 2)
      const rawSystems = binPackIntoSystems(widths, availableWidth)
      const systems: StaffSystem[] = rawSystems.map((s, i) => {
        const w = widths.slice(s.startIdx, s.endIdx + 1).reduce((a, b) => a + b, 0)
        return { ...s, y: TOP_PADDING + i * (SYSTEM_HEIGHT + SYSTEM_GAP), width: w }
      })

      // ---- 布局表 (RAF 循环要用) ----
      const measureX: number[] = new Array(nMeasures).fill(0)
      const systemOfMeasure: number[] = new Array(nMeasures).fill(0)
      for (let si = 0; si < systems.length; si++) {
        const sys = systems[si]
        let x = PADDING
        for (let mi = sys.startIdx; mi <= sys.endIdx; mi++) {
          measureX[mi] = x
          systemOfMeasure[mi] = si
          x += widths[mi]
        }
      }
      const totalWidth = Math.max(availableWidth + PADDING * 2, PADDING * 2 + (systems[0]?.width ?? 0))
      const totalHeight = systems.length * (SYSTEM_HEIGHT + SYSTEM_GAP)
      const layout: StaffLayout = {
        systems,
        measureWidths: widths,
        measureX,
        systemOfMeasure,
        totalWidth,
        totalHeight,
      }
      layoutRef.current = layout
      innerEl.style.width = `${totalWidth}px`
      innerEl.style.height = `${totalHeight}px`

      const render = (hostEl: HTMLDivElement) => {
        hostEl.innerHTML = ''
        const renderer = new Renderer(hostEl, Renderer.Backends.SVG)
        renderer.resize(totalWidth, totalHeight)
        const ctx = renderer.getContext()
        ctx.setFont('Arial', 10, '')

        // 带上源小节号 —— 连线只能连**紧邻的下一小节**
        type TieReq = { hand: Hand; from: StaveNote; midi: number; fromMeasure: number }
        const allStaveNotes: { hand: Hand; beat: BeatEvent; note: StaveNote }[] = []
        const pendingTieRequests: TieReq[] = []
        const paint: { el: SVGElement | null; hand: Hand; noteIndex: number[] }[] = []

        // ---- 标题区 (OSMD 那样: 曲名居中大字, 作曲家人名右对齐) ----
        //   MIDI 的元数据里可能有曲名/作曲家; 没有就只留速度标记.
        drawTitleBlock(ctx, songData, totalWidth)

        systems.forEach((system, sysIdx) => {
          const sysY = system.y
          const tY = sysY
          const bY = sysY + BASS_Y_OFFSET
          const isLastSystem = sysIdx === systems.length - 1

          let accX = PADDING
          for (let mi = system.startIdx; mi <= system.endIdx; mi++) {
            const w = widths[mi]
            const isFirstInSong = mi === 0
            const isLastInSong = mi === nMeasures - 1
            const isFirstInSystem = mi === system.startIdx
            // 变拍曲子: 每个小节可能有不同拍号, 只在拍号真的变了的小节上标 signature
            const mTs = measureTimeSigOf(songData, mi)
            const prevTs = mi > 0 ? measureTimeSigOf(songData, mi - 1) : null
            const showTs =
              mi === 0 ||
              !prevTs ||
              prevTs.numerator !== mTs.numerator ||
              prevTs.denominator !== mTs.denominator

            // Treble stave
            if (hasRight) {
              const tStave = new Stave(accX, tY, w)
              tStave.setContext(ctx)
              if (isFirstInSong) {
                tStave.addClef('treble').addKeySignature(keyName).addTimeSignature(`${mTs.numerator}/${mTs.denominator}`)
              } else if (isFirstInSystem) {
                tStave.addClef('treble')
                if (showTs) tStave.addTimeSignature(`${mTs.numerator}/${mTs.denominator}`)
              } else {
                tStave.setBegBarType(Barline.type.SINGLE)
                if (showTs) tStave.addTimeSignature(`${mTs.numerator}/${mTs.denominator}`)
              }
              tStave.setEndBarType(isLastInSong ? Barline.type.END : Barline.type.SINGLE)
              tStave.draw()
              renderHand(tStave, ctx, mi, 'right', measureBeats[mi].right, songData, secPerQuarterAt, allStaveNotes, pendingTieRequests, paint)
            }

            // Bass stave
            if (hasLeft) {
              const bStave = new Stave(accX, bY, w)
              bStave.setContext(ctx)
              if (isFirstInSong) {
                bStave.addClef('bass').addKeySignature(keyName).addTimeSignature(`${mTs.numerator}/${mTs.denominator}`)
              } else if (isFirstInSystem) {
                bStave.addClef('bass')
                if (showTs) bStave.addTimeSignature(`${mTs.numerator}/${mTs.denominator}`)
              } else {
                bStave.setBegBarType(Barline.type.SINGLE)
                if (showTs) bStave.addTimeSignature(`${mTs.numerator}/${mTs.denominator}`)
              }
              bStave.setEndBarType(isLastInSong ? Barline.type.END : Barline.type.SINGLE)
              bStave.draw()
              renderHand(bStave, ctx, mi, 'left', measureBeats[mi].left, songData, secPerQuarterAt, allStaveNotes, pendingTieRequests, paint)
            }

            // Grand-staff connectors
            if (hasRight && hasLeft) {
              const tStave = new Stave(accX, tY, w)
              const bStave = new Stave(accX, bY, w)
              if (isFirstInSong) {
                const c1 = new StaveConnector(tStave, bStave).setContext(ctx)
                c1.setType(StaveConnector.type.BRACE).draw()
              }
              if (isFirstInSystem) {
                const c2 = new StaveConnector(tStave, bStave).setContext(ctx)
                c2.setType(StaveConnector.type.SINGLE_LEFT).draw()
              }
              if (isLastInSong) {
                const c3 = new StaveConnector(tStave, bStave).setContext(ctx)
                c3.setType(StaveConnector.type.BOLD_DOUBLE_RIGHT).draw()
              } else if (isLastSystem && mi === system.endIdx) {
                const c4 = new StaveConnector(tStave, bStave).setContext(ctx)
                c4.setType(StaveConnector.type.SINGLE_RIGHT).draw()
              }
            }

            // ---- 小节号 (每行开头标一次 —— 谱面惯例) ----
            if (isFirstInSystem) {
              const num = songData.measures[mi]?.number ?? mi + 1
              ctx.setFont(SERIF, 11, '')
              ctx.setFillStyle(INK_SOFT)
              ctx.fillText(String(num), accX + 1, tY - 10)
              ctx.setFillStyle(INK)
            }

            // ---- 速度标记 (♩=N) —— 「这一段变快/变慢」的唯一权威标志 ----
            //   只在**速度真的变了**的小节上标 (跟前面那个小节比).
            const bpmHere = 60 / secPerQuarterAt(songData.measures[mi].time)
            const bpmPrev = mi > 0
              ? 60 / secPerQuarterAt(songData.measures[mi - 1].time)
              : bpmHere
            // ★ 第一个小节**也标** —— 那是曲子的起始速度, 不标的话谱面开头
            //   一个速度标记都没有 (OSMD 就是这么标的: 速度标记在第一小节).
            const isFirstMeasure = mi === 0
            if (isFirstMeasure || Math.abs(bpmHere - bpmPrev) >= 1) {
              // 横向让开小节号 —— 以前两个都画在 accX+1/3, 直接叠在一起.
              const tx = accX + (isFirstInSystem ? 26 : 4)
              const ty = tY - 10
              ctx.setFont(SERIF, 12, '')
              ctx.setFillStyle(INK)
              drawQuarterNote(ctx, tx, ty)
              ctx.fillText(`= ${Math.round(bpmHere)}`, tx + 9, ty)
            }

            accX += w
          }
        })

        // Cross-measure ties: 按 midi 整数匹配下一小节首拍.
        const tiedKeys = new Set<string>()
        for (const req of pendingTieRequests) {
          const dedupKey = `${req.hand}|${req.midi}|${req.fromMeasure}`
          if (tiedKeys.has(dedupKey)) continue
          // ★ 只在**紧邻的下一小节**里找目标.
          //   以前是全曲扫「第一个同音高的音」—— 那个音可能在十几小节之后,
          //   连线就横跨半个谱面 (一条莫名其妙的斜线).
          for (let mi = req.fromMeasure + 1; mi <= req.fromMeasure + 1 && mi < nMeasures; mi++) {
            const beats = measureBeats[mi][req.hand].beats
            const target = beats.find((b) => !b.isRest && b.midis.includes(req.midi))
            if (!target) continue
            const targetNote = allStaveNotes.find(
              (n) => n.hand === req.hand && n.beat.time === target.time &&
                     n.beat.midis.join(',') === target.midis.join(','),
            )
            if (!targetNote) continue
            const targetIdx = targetNote.beat.midis.indexOf(req.midi)
            const sourceBeat = allStaveNotes.find((n) => n.note === req.from)?.beat
            if (!sourceBeat) continue
            const sourceIdx = sourceBeat.midis.indexOf(req.midi)
            if (sourceIdx < 0 || targetIdx < 0) continue
            const tie = new StaveTie({
              firstNote: req.from,
              lastNote: targetNote.note,
              firstIndexes: [sourceIdx],
              lastIndexes: [targetIdx],
            })
            tie.setContext(ctx)
            tie.draw()
            tiedKeys.add(dedupKey)
            break
          }
        }

        // 存下每个音符的 SVG 元素 —— RAF 循环靠它改颜色 (setStyle 不管用).
        paintRef.current = paint
      }

      render(host)
    }
  }, [song, containerW])

  // ---- RAF: 跟随播放头 (纵向滚动 + 游标 + 当前小节高亮) ----
  useEffect(() => {
    let raf = 0
    let scrollY = 0
    // 手动滚动后暂停自动跟随一小会儿 (否则用户滚一下就被弹回去)
    let manualUntil = 0

    const onWheel = (e: WheelEvent) => {
      manualUntil = Date.now() + 4000
      const el = containerRef.current
      if (!el) return
      e.preventDefault()
      scrollY += e.deltaY
      scrollY = Math.max(0, Math.min(scrollY, maxScrollY()))
      applyScroll()
    }
    const maxScrollY = () => {
      const layout = layoutRef.current
      const el = containerRef.current
      if (!layout || !el) return 0
      return Math.max(0, layout.totalHeight - el.clientHeight)
    }
    const applyScroll = () => {
      const inner = innerRef.current
      if (!inner) return
      inner.style.transform = `translateY(${-scrollY}px)`
    }

    const container = containerRef.current
    container?.addEventListener('wheel', onWheel, { passive: false })

    const loop = () => {
      const api = playerRef?.current
      const s = useStore.getState().song
      const layout = layoutRef.current
      const el = containerRef.current
      if (s && layout && el && s.measures.length > 0) {
        // ★ 用 player 的**连续**时间 —— store 里那个被限流到 10Hz,
        //   直接读会让游标每 100ms 跳一格.
        const t = api?.getCurrentTime?.() ?? useStore.getState().currentTime
        // 找当前小节
        let mi = -1
        for (let i = 0; i < s.measures.length; i++) {
          const m = s.measures[i]
          if (t >= m.time && t < m.time + m.duration) { mi = i; break }
          if (i === s.measures.length - 1 && t >= m.time) { mi = i; break }
        }
        if (mi >= 0) {
          const m = s.measures[mi]
          const sysIdx = layout.systemOfMeasure[mi]
          const sys = layout.systems[sysIdx]
          const x0 = layout.measureX[mi]
          const w = layout.measureWidths[mi]
          const p = m.duration > 0 ? (t - m.time) / m.duration : 0
          const x = x0 + Math.max(0, Math.min(1, p)) * w

          // 游标
          if (cursorRef.current) {
            cursorRef.current.style.left = `${x}px`
            cursorRef.current.style.top = `${sys.y + 2}px`
            cursorRef.current.style.height = `${SYSTEM_HEIGHT - 4}px`
          }
          // 当前小节高亮
          if (hlRef.current) {
            hlRef.current.style.left = `${x0}px`
            hlRef.current.style.top = `${sys.y + 2}px`
            hlRef.current.style.width = `${w}px`
            hlRef.current.style.height = `${SYSTEM_HEIGHT - 4}px`
          }
          // 自动纵向跟随 (用户手动滚过就不抢)
          if (Date.now() > manualUntil) {
            const target = Math.max(
              0,
              Math.min(
                sys.y - (el.clientHeight - SYSTEM_HEIGHT) / 2,
                layout.totalHeight - el.clientHeight,
              ),
            )
            scrollY += (target - scrollY) * 0.18
            if (Math.abs(target - scrollY) < 0.4) scrollY = target
            applyScroll()
          }
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      container?.removeEventListener('wheel', onWheel)
    }
  }, [playerRef])

  // ---- RAF: per-note 上色 (hit/miss) ----
  useEffect(() => {
    let raf = 0
    let lastTick = 0
    const THROTTLE_MS = 80
    const loop = (now: number) => {
      if (now - lastTick >= THROTTLE_MS) {
        lastTick = now
        const api = playerRef?.current
        const states = api?.getNoteStates?.()
        if (states && paintRef.current.length > 0) {
          for (const p of paintRef.current) {
            if (!p.el) continue
            // chord 内任一音的状态决定整 chord 颜色
            const state = p.noteIndex.map((i) => states.get(i)).find(Boolean)
            let color: string
            // ★ 白纸上的颜色要**柔和** —— 纯饱和绿/红在纸上很刺眼,
            //   也破坏「这是一张乐谱」的观感. 用印刷淡彩的感觉.
            if (state === 'hit') color = '#3f8f5a'   // 弹对: 沉稳的绿
            else if (state === 'miss') color = '#b4553f' // 漏弹: 沉稳的砖红
            else if (state === 'late') color = '#8a7a3f' // 还在窗口里: 暗黄
            else color = INK                          // 其余: 纯黑墨
            paintNote(p.el, color)
          }
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playerRef])

  // ---- AB 段紫带 ----
  useEffect(() => {
    const band = bandRef.current
    const inner = innerRef.current
    if (!band || !inner) return
    const layout = layoutRef.current
    if (!song || !loopRange || !layout) {
      band.style.display = 'none'
      return
    }
    const measureAt = (t: number): number => {
      for (let i = 0; i < song.measures.length; i++) {
        const m = song.measures[i]
        if (t >= m.time && t < m.time + m.duration) return i
      }
      return -1
    }
    const m1 = measureAt(loopRange[0])
    const m2 = measureAt(loopRange[1])
    if (m1 < 0 || m2 < 0) {
      band.style.display = 'none'
      return
    }
    const sys1 = layout.systems[layout.systemOfMeasure[m1]]
    const sys2 = layout.systems[layout.systemOfMeasure[m2]]
    const x1 = layout.measureX[m1]
    const x2 = layout.measureX[m2] + layout.measureWidths[m2]
    band.style.display = 'block'
    band.style.left = `${Math.min(x1, x2)}px`
    band.style.width = `${Math.max(2, Math.abs(x2 - x1))}px`
    band.style.top = `${Math.min(sys1.y, sys2.y)}px`
    band.style.height = `${Math.abs(sys2.y - sys1.y) + SYSTEM_HEIGHT}px`
  }, [loopRange, song, containerW])

  if (!song) {
    return (
      <div className="absolute inset-0 grid place-items-center text-xs text-muted bg-bg/30">
        加载曲目后显示五线谱
      </div>
    )
  }

  return (
    // ★ 根容器 absolute inset-0 —— 父容器 (App.tsx) 是 relative 的定位容器,
    //   这样五线谱才能**填满**可用高度 (以前是固定 128px, 下面一大片空).
    //   背景是**纸色** —— 整块白纸, 像真的乐谱 (OSMD / abcjs / Synthesia 都是这样).
    <div className="absolute inset-0 overflow-hidden" style={{ background: PAPER }}>
      <div ref={attachContainer} className="absolute inset-0 overflow-hidden">
        <div ref={innerRef} className="relative" style={{ willChange: 'transform' }}>
          <div
            ref={bandRef}
            className="absolute pointer-events-none"
            style={{
              display: 'none',
              background: 'rgba(124, 92, 196, 0.07)',
              borderLeft: '1px solid rgba(124, 92, 196, 0.35)',
              borderRight: '1px solid rgba(124, 92, 196, 0.35)',
            }}
          />
          {/* 当前小节高亮 —— 跟游标一样要放在 inner 里:
              inner 是被 translateY 滚动的那层, 坐标跟谱面一致;
              放外层的话用的是**绝对**谱面坐标, 一滚就跑到视口外看不见了. */}
          <div
            ref={hlRef}
            className="absolute pointer-events-none rounded-sm"
            style={{
              left: 0,
              top: 0,
              width: 0,
              height: 0,
              background: 'rgba(250, 204, 21, 0.13)',
              borderLeft: '1px solid rgba(202, 138, 12, 0.35)',
              borderRight: '1px solid rgba(202, 138, 12, 0.35)',
            }}
          />
          {/* 播放头游标 */}
          <div
            ref={cursorRef}
            className="absolute pointer-events-none z-10 w-px"
            style={{
              left: 0,
              top: 0,
              height: 0,
              background: '#b45309',
              boxShadow: '0 0 5px rgba(180, 83, 9, 0.45)',
            }}
          />
          <div ref={svgHostRef} className="absolute inset-0" />
        </div>
      </div>
    </div>
  )
}

/**
 * 画标题区 —— 曲名 (居中, 衬线大字) + 作曲家人名 (右对齐, 衬线小字).
 *
 * 照 OSMD 的样子: 谱面顶部有个标题块, 让人一眼知道这是什么曲子.
 * 标题区占 TITLE_BLOCK_H, 下面才开始画第一行谱表.
 */
function drawTitleBlock(ctx: any, song: Song, totalWidth: number) {
  const title = (song.title ?? '').trim()
  const composer = (song.composer ?? '').trim()
  if (!title && !composer) return

  ctx.setFont(SERIF, 20, '')
  ctx.setFillStyle(INK)
  if (title) {
    const w = ctx.measureText(title).width
    ctx.fillText(title, (totalWidth - w) / 2, 30)
  }
  if (composer) {
    ctx.setFont(SERIF, 12, '')
    ctx.setFillStyle(INK_SOFT)
    const w = ctx.measureText(composer).width
    ctx.fillText(composer, totalWidth - PADDING - w, 52)
  }
  ctx.setFont(SERIF, 11, '')
  ctx.setFillStyle(INK)
}

/**
 * 画一个四分音符 (速度标记里那个 ♩).
 *
 * ★ 不用 Unicode 的 '♩' 字符 —— Arial 里没有这个字形, 浏览器会回退到别的字体,
 *   画出来又小又偏 (截图里那个小得离谱的符号就是它). 自己画: 符头 (斜的椭圆)
 *   + 符干 (细竖条), 哪儿都一样.
 */
function drawQuarterNote(ctx: any, x: number, y: number) {
  ctx.beginPath()
  // 符头: 稍微斜一点的椭圆 (谱面里符头是斜的)
  ctx.moveTo(x + 3.4, y - 1.6)
  ctx.bezierCurveTo(x + 2.6, y + 0.4, x - 1.4, y + 0.6, x - 3.2, y - 0.4)
  ctx.bezierCurveTo(x - 4.4, y - 1.1, x - 1.6, y - 2.6, x + 1.2, y - 2.2)
  ctx.closePath()
  ctx.fill()
  // 符干: 符头右边往上
  ctx.fillRect(x + 2.6, y - 12, 1.1, 11)
}

/**
 * 给一个音符的 SVG 元素换颜色.
 *
 * ★ 为什么不能靠 note.setStyle(): 那是改 VexFlow 的 **JS 对象**, 画完就定了,
 *   不会再碰 DOM —— 屏幕上一点变化都没有 (老实现就栽在这).
 *   直接改 SVG 里 path/rect 的 fill/stroke 才有效.
 */
function paintNote(el: SVGElement, color: string) {
  const nodes = el.querySelectorAll('path, rect, ellipse, polygon')
  nodes.forEach((n) => {
    n.setAttribute('fill', color)
    n.setAttribute('stroke', color)
  })
}

// ---------------------------------------------------------------------------
// 把单手 beats 转成 voice + tickable, format, beam
// ---------------------------------------------------------------------------
function renderHand(
  stave: Stave,
  ctx: any,
  measureIdx: number,
  hand: Hand,
  beats: HandBeats,
  song: Song,
  secPerQuarterAt: (t: number) => number,
  allStaveNotes: { hand: Hand; beat: BeatEvent; note: StaveNote }[],
  pendingTieRequests: { hand: Hand; from: StaveNote; midi: number; fromMeasure: number }[],
  paint: { el: SVGElement | null; hand: Hand; noteIndex: number[] }[],
) {
  const ts = measureTimeSigOf(song, measureIdx)
  const numBeats = ts.numerator
  const beatValue = ts.denominator
  const measureTime = song.measures[measureIdx].time
  const measureDur = song.measures[measureIdx].duration
  const expectedQuarters = (numBeats * 4) / beatValue

  const filled = fillWithRests(beats.beats, measureTime, measureDur, secPerQuarterAt)
  const tupletMap = detectTupletsInMeasure(filled, secPerQuarterAt)
  const built = buildStaveNotes(
    filled,
    hand,
    secPerQuarterAt,
    expectedQuarters,
    ts,
    tupletMap,
  )

  if (built.notes.length === 0) return

  const voice = new Voice({ numBeats, beatValue }).setMode(Voice.Mode.SOFT)
  built.notes.forEach((n) => voice.addTickable(n))

  // 顺序很关键: 先 applyAccidentals 把临时升降号挂到 note, 再 formatToStave 计算位置.
  // 若先 format 再 apply, VexFlow 抛 "Can't call GetModifierStartXY on an unformatted note".
  try {
    Accidental.applyAccidentals([voice], fifthsToKeyName(song.keyFifths ?? 0))
    new Formatter().joinVoices([voice]).formatToStave([voice], stave)
    voice.draw(ctx, stave)
    // 符杠 / 三连音记号 —— 黑墨 (VexFlow 默认). 之前按手染成红/蓝, 整张谱
    // 五颜六色, 不像乐谱.
    built.beams.forEach((bm) => bm.setContext(ctx).draw())
    built.tuplets.forEach((tp) => tp.setContext(ctx).draw())
  } catch (e) {
    console.warn(`[staff] measure ${measureIdx} ${hand} render failed:`, (e as Error).message)
  }

  // 收集 StaveNote 给 cross-measure tie 查找 + 给 RAF 上色
  filled.forEach((b, i) => {
    if (b.isRest) return
    const note = built.notes[i]
    if (!note) return
    allStaveNotes.push({ hand, beat: b, note })
    paint.push({ el: note.getSVGElement() ?? null, hand, noteIndex: b.noteIndex })
  })

  // 待连 tie 的源 (下一小节去找 target)
  for (const t of beats.pendingTies) {
    const idx = filled.findIndex((b) => !b.isRest && b.midis.includes(t.midi))
    if (idx < 0) continue
    pendingTieRequests.push({
      hand,
      from: built.notes[idx],
      midi: t.midi,
      fromMeasure: measureIdx,
    })
  }
}

// 导出给测试用
export const __test__ = {
  buildMeasureBeats,
  fillWithRests,
  durationToVex,
  restToVex,
  ticksForDuration,
  binPackIntoSystems,
  detectTupletsInMeasure,
}
