// 「忽略」的选取规则 (2026-12-01)
// —— 用户在 Godowsky 圆舞曲里亲手标的 6 个「忽略」, 用的是同一个道理,
//    这个测试把那条道理写死: 规则算出来的名单必须跟用户标的对上.
//
// 规则 (见 src/ignoreRule.ts):
//   A. 「旋律回到本小节开头那个音」的那一刻 —— 右手此刻两个以上的音,
//      旋律 (最高的音) 在本小节里已经出现过 → 标这个双音里伴奏的那层
//      (本小节里出现次数多 / 延续时值长的那个音).
//   B. 整小节右手只有一个长按的双音, 而低音跟左手这一小节是同一个音级
//      (左手在打底, 右手那个低音是重复) → 标那个低音.
//
// 合并 (mergeIgnored): 用户亲手标过的那一小节保留用户标的, 不再叠加规则选的.

import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { parseMidi } from '../src/parser/parseMidi'
import { findIgnoredPedals, mergeIgnored } from '../src/ignoreRule'

const MIDI = 'public/library/chopin/godowsky-waltz-csharp-minor.mid'

/** 用户亲手标的 6 个 (从浏览器 localStorage 里捞出来的). */
const USER_MARKS = [27, 38, 69, 83, 189, 204]

/** 规则在整首曲子上算出来的名单 (26 个, 每个小节最多一处). */
const EXPECTED = [
  27, 42, 48, 69, 83, 124, 164, 189, 204, 210, 231, 245, 317,
  1231, 1246, 1252, 1273, 1287, 1328, 1368, 1393, 1408, 1414, 1435, 1449, 1521,
]

/** 合并后写进 profile 的名单 (m5 用用户手标的 #38, 替掉规则选的 #42). */
const EXPECTED_MERGED = [
  27, 38, 48, 69, 83, 124, 164, 189, 204, 210, 231, 245, 317,
  1231, 1246, 1252, 1273, 1287, 1328, 1368, 1393, 1408, 1414, 1435, 1449, 1521,
]

function loadSong() {
  const buf = fs.readFileSync(MIDI)
  return parseMidi(new Uint8Array(buf))
}

describe('忽略规则: Godowsky 圆舞曲', () => {
  it('规则算出来的就是那 26 个音', () => {
    expect(findIgnoredPedals(loadSong())).toEqual(EXPECTED)
  })

  it('合并后: 用户手标的那 6 个原样保留, m5 不再叠加规则选的那个', () => {
    expect(mergeIgnored(loadSong(), USER_MARKS)).toEqual(EXPECTED_MERGED)
  })

  it('用户亲手标的 6 个, 5 个跟规则完全对上', () => {
    const found = new Set(findIgnoredPedals(loadSong()))
    const hit = USER_MARKS.filter((i) => found.has(i))
    // 差的那个是 m5 里的 38 —— 用户标的是同一个踏板音 (F#4) 的前一个位置,
    // 规则认的是旋律回到开头音的那一刻 (m5 里是 42). 内容一样, 差半拍.
    expect(hit).toEqual([27, 69, 83, 189, 204])
    expect(USER_MARKS.filter((i) => !found.has(i))).toEqual([38])
  })

  it('每个小节最多标一处', () => {
    const song = loadSong()
    const barOf = (i: number) =>
      song.measures.findIndex((m) => {
        const t = song.notes[i].time
        return t >= m.time && t < m.time + m.duration
      })
    for (const list of [findIgnoredPedals(song), mergeIgnored(song, USER_MARKS)]) {
      const bars = list.map(barOf)
      expect(new Set(bars).size).toBe(bars.length)
    }
  })

  it('标的都是右手的音, 不是左手', () => {
    const song = loadSong()
    for (const i of mergeIgnored(song, USER_MARKS)) {
      expect(song.notes[i].hand).toBe('right')
    }
  })
})
