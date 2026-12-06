// 「忽略」的选取规则 —— 右手那层一直在重复的低音 (踏板音).
//
// 背景 (2026-12-01): 用户在 Godowsky 的 C# 小调圆舞曲里亲手标了 6 个「忽略」
// (不弹、不计分), 用的都是同一个道理:
//
//   这首曲子是复调写法 —— 右手弹**一条旋律** + **一个一直在重复的低音** (踏板).
//   例: m4 的右手是 F#4+G#4 · B4 · F#4+A4 · F#4+G#4 · F#4+D#5 ——
//       旋律 (最高音) 是 G#4 B4 A4 G#4 D#5, 底下那个 F#4 一直重复, 是踏板.
//
//   用户标的那 6 个 (m4 / m5 / m8 / m9 / m20 / m21) 全是**右手两个音里伴奏的那层**
//   (m4/m20/m21 是 F#4, m8 是 D4, m9 是 C#4), 一个旋律音都没标.
//
// 规则 (对整首曲子都成立), 分两种情况:
//
//   A. 「旋律回到本小节开头那个音」的那一刻 —— 右手此刻弹两个以上的音,
//      此刻的旋律音 (最高的那个) 在本小节里已经出现过.
//      → 标这个双音里**伴奏的那层** (本小节里出现次数多 / 延续时值长的那个音).
//
//   B. 整个小节右手只有一个**长按的双音** (两个音都拖满小节),
//      而且低音跟左手这一小节的音高是同一个音级 (左手在打底, 右手那个低音是重复)
//      → 标那个低音. (m151: 左手 E2+E3+A3, 右手长按 E4+C#5 —— E4 是重复的)
//
// 曲子是复调写法, 所以「伴奏」和「旋律」不能只看音高高低 —— 有几小节 (m32/m161)
// 伴奏那个音在上方、旋律在下方往下走, 这时靠「本小节里延续时值长的那个」来分.
//
// 每小节最多标一处. 用户亲手标过的那一小节, 用用户标的 (见 mergeIgnored).

import type { Song } from './types'

/** 右手的一个「和弦时刻」: 同一时刻弹的所有音 */
interface Event {
  t: number
  idxs: number[]
}

/** 一个小节里的东西 */
interface Bar {
  index: number
  duration: number
  events: Event[]
  /** 左手这一小节里出现的音高 (用来判断右手低音是不是在重复左手的音级) */
  leftPitches: number[]
}

/** 右手事件: 同一时刻的音聚成一组, 按时间排序 */
function rightEvents(song: Song): Event[] {
  const byTime = new Map<number, number[]>()
  song.notes.forEach((n, i) => {
    if (n.hand !== 'right') return
    const k = Math.round(n.time * 1000)
    if (!byTime.has(k)) byTime.set(k, [])
    byTime.get(k)!.push(i)
  })
  return [...byTime.entries()]
    .map(([k, idxs]) => ({ t: k / 1000, idxs }))
    .sort((a, b) => a.t - b.t)
}

/** 一小节里各音高出现了几次 / 一共拖了多久 */
function pitchStats(bar: Bar, song: Song) {
  const count = new Map<number, number>()
  const dur = new Map<number, number>()
  for (const e of bar.events) {
    for (const i of e.idxs) {
      const p = song.notes[i].midiNote
      count.set(p, (count.get(p) ?? 0) + 1)
      dur.set(p, (dur.get(p) ?? 0) + song.notes[i].duration)
    }
  }
  return { count, dur }
}

/** 把曲子按小节切开 (右手事件按「第一个音落在哪一小节」归组) */
function bars(song: Song): Bar[] {
  const out: Bar[] = []
  for (const e of rightEvents(song)) {
    const t = song.notes[e.idxs[0]].time
    const mi = song.measures.findIndex((m) => t >= m.time && t < m.time + m.duration)
    if (mi < 0) continue
    if (!out[mi]) {
      out[mi] = {
        index: mi,
        duration: song.measures[mi].duration,
        events: [],
        leftPitches: song.notes
          .filter((n) => n.hand === 'left' && n.time >= song.measures[mi].time && n.time < song.measures[mi].time + song.measures[mi].duration)
          .map((n) => n.midiNote),
      }
    }
    out[mi].events.push(e)
  }
  return out.filter(Boolean)
}

/**
 * 一个小节里标哪一个 (下标); 没有该标的返回 null.
 */
function pickInBar(song: Song, bar: Bar): number | null {
  const { count, dur } = pitchStats(bar, song)

  // B) 整小节一个长按的双音, 低音跟左手是同一个音级 → 标低音
  if (bar.events.length === 1) {
    const e = bar.events[0]
    if (e.idxs.length === 2) {
      const long = e.idxs.every((i) => song.notes[i].duration >= bar.duration * 0.8)
      if (long) {
        const low = e.idxs.reduce((a, b) => (song.notes[a].midiNote <= song.notes[b].midiNote ? a : b))
        const cls = song.notes[low].midiNote % 12
        if (bar.leftPitches.some((p) => p % 12 === cls)) return low
      }
    }
    return null
  }

  // A) 找「旋律回到本小节开头那个音」的那一刻
  const seen = new Set<number>()
  for (const e of bar.events) {
    const pitches = e.idxs.map((i) => song.notes[i].midiNote)
    const mel = Math.max(...pitches)
    if (pitches.length >= 2 && seen.has(mel)) {
      // 标伴奏那层: 本小节里出现次数多、延续时值长的那个
      const pick = pitches
        .map((p) => ({
          p,
          c: count.get(p) ?? 0,
          d: dur.get(p) ?? 0,
        }))
        .sort((x, y) => y.c - x.c || y.d - x.d || x.p - y.p)[0]
      return e.idxs.find((i) => song.notes[i].midiNote === pick.p)!
    }
    seen.add(mel)
  }
  return null
}

/**
 * 找出该标成「忽略」的那些音 (下标, 升序).
 *
 * 标出来之后写进这一首的 profile (本地 + 账号), 画面上就会带上记号.
 */
export function findIgnoredPedals(song: Song): number[] {
  const out: number[] = []
  for (const bar of bars(song)) {
    const p = pickInBar(song, bar)
    if (p !== null) out.push(p)
  }
  return [...new Set(out)].sort((a, b) => a - b)
}

/**
 * 规则的结果 + 用户亲手标的那些, 合并成最终名单.
 *
 * 用户手标过的那一小节, 保留用户标的 (不再叠加规则选的) —— 用户标在哪一击
 * 就是哪一击 (m5 标的和规则差半拍, 但那也是用户自己选的).
 */
export function mergeIgnored(song: Song, userMarks: number[]): number[] {
  const user = new Set(userMarks)
  const userBars = new Set(
    userMarks.map((i) => {
      const t = song.notes[i].time
      return song.measures.findIndex((m) => t >= m.time && t < m.time + m.duration)
    }),
  )
  const out = [...user]
  for (const bar of bars(song)) {
    if (userBars.has(bar.index)) continue
    const p = pickInBar(song, bar)
    if (p !== null) out.push(p)
  }
  return [...new Set(out)].sort((a, b) => a - b)
}
