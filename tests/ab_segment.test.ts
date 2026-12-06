// AB 段 (练一段) 的纯函数 + store —— 用户 2026-12-03 要求.
//
// 约定 (见 src/engine/abSegment.ts):
//   - A / B 是**两个独立的点**, 谁在前谁在后都行, 循环区间取 [min, max];
//   - 没设过 A 就设 B ⇒ A 落在**曲头** (从第 1 小节开始练);
//   - 旗子拖动 / 快捷键挪动都**吸附到小节起点**;
//   - 快捷键挪的是「区间的某一端」(不许越过另一端) 还是「某个旗子」(可以),
//     两者分开: moveAbEdge / moveAbFlag.

import { describe, it, expect, beforeEach } from 'vitest'
import {
  abRange,
  setAbPoint,
  measureIndexAt,
  measureNumberAt,
  snapToMeasure,
  moveEdge,
  moveAbEdge,
  moveAbFlag,
  abKeyAction,
} from '../src/engine/abSegment'
import { useStore } from '../src/store'
import type { Song, SongNote } from '../src/types'

/** 一首 4 小节的曲子 (每小节 2 秒). */
function makeSong(): Song {
  const notes: SongNote[] = []
  const measures = [0, 1, 2, 3].map((i) => ({
    number: i + 1,
    time: i * 2,
    duration: 2,
  }))
  return {
    notes,
    measures,
    bpms: [{ time: 0, bpm: 120 }],
    duration: 8,
    ppq: 480,
    hands: { left: 0, right: 0 },
    timeSignature: { numerator: 4, denominator: 4 },
    source: 'midi',
  }
}

describe('abSegment · 纯函数', () => {
  it('abRange: 两个都设了才有区间, 取 [min, max]', () => {
    expect(abRange(null, null)).toBeNull()
    expect(abRange(1, null)).toBeNull()
    expect(abRange(null, 3)).toBeNull()
    expect(abRange(2, 6)).toEqual([2, 6])
    expect(abRange(6, 2)).toEqual([2, 6]) // 谁在前都行
  })

  it('设 A: A = t, B 不动', () => {
    expect(setAbPoint(null, null, 'a', 4)).toEqual({ a: 4, b: null })
    expect(setAbPoint(1, 9, 'a', 4)).toEqual({ a: 4, b: 9 })
  })

  it('设 B: 没设过 A ⇒ A 落在曲头 (0)', () => {
    expect(setAbPoint(null, null, 'b', 4)).toEqual({ a: 0, b: 4 })
    expect(setAbPoint(2, null, 'b', 4)).toEqual({ a: 2, b: 4 })
  })

  it('measureIndexAt / measureNumberAt: t 落在第几小节', () => {
    const song = makeSong()
    expect(measureIndexAt(song, 0)).toBe(0)
    expect(measureIndexAt(song, 1.9)).toBe(0)
    expect(measureIndexAt(song, 2)).toBe(1)
    expect(measureIndexAt(song, 99)).toBe(-1)
    expect(measureNumberAt(song, 2.5)).toBe(2)
    expect(measureNumberAt(null, 2.5)).toBeNull()
  })

  it('snapToMeasure: 吸到最近的小节起点', () => {
    const song = makeSong()
    expect(snapToMeasure(song, 0.1)).toBe(0)
    expect(snapToMeasure(song, 1.6)).toBe(2) // 离 2 更近
    expect(snapToMeasure(song, 2.4)).toBe(2)
    expect(snapToMeasure(song, 7.9)).toBe(6)
    // 没有小节信息 → 原样返回
    expect(snapToMeasure(null, 3.3)).toBe(3.3)
  })

  it('moveEdge: 上/下一小节, 到边上就 null', () => {
    const song = makeSong()
    expect(moveEdge(song, 0, 1)).toBe(2)
    expect(moveEdge(song, 2, -1)).toBe(0)
    expect(moveEdge(song, 0, -1)).toBeNull()
    expect(moveEdge(song, 6, 1)).toBeNull()
  })

  it('moveAbEdge: 挪区间的一端 —— 左端往左, 右端往右', () => {
    const song = makeSong()
    // A=2, B=4
    expect(moveAbEdge(2, 4, song, 'left', -1)).toEqual({ which: 'a', time: 0 })
    expect(moveAbEdge(2, 4, song, 'right', 1)).toEqual({ which: 'b', time: 6 })
    // 只设了一个点 → 没区间, 挪不了
    expect(moveAbEdge(2, null, song, 'left', -1)).toBeNull()
  })

  it('moveAbEdge: A 在后 B 在前时, 两端仍然各归各的', () => {
    const song = makeSong()
    // A=4, B=2 → 左端是 B, 右端是 A
    expect(moveAbEdge(4, 2, song, 'left', -1)).toEqual({ which: 'b', time: 0 })
    expect(moveAbEdge(4, 2, song, 'right', 1)).toEqual({ which: 'a', time: 6 })
  })

  it('moveAbEdge: 缩的时候不越过另一端 (区间不能翻过来)', () => {
    const song = makeSong()
    // A=0, B=2 —— 左端往右挪一格会越过 B → 夹住, 不动
    expect(moveAbEdge(0, 2, song, 'left', 1)).toBeNull()
    // 右端往左挪一格 = 2 → 0, 跟左端重合 → 也挪不动
    expect(moveAbEdge(0, 4, song, 'right', -1)).toEqual({ which: 'b', time: 2 })
  })

  it('moveAbFlag: 挪旗子 —— 不管另一个旗子在哪', () => {
    const song = makeSong()
    expect(moveAbFlag(2, song, 1)).toBe(4)
    expect(moveAbFlag(2, song, -1)).toBe(0)
    expect(moveAbFlag(null, song, 1)).toBeNull()
  })
})

describe('abSegment · 快捷键 (abKeyAction)', () => {
  it('Ctrl+←/→ = 扩一小节 (左端往左 / 右端往右)', () => {
    const song = makeSong()
    // A=2, B=4
    expect(abKeyAction(2, 4, song, 0, 'expand', -1)).toEqual({ kind: 'set', which: 'a', time: 0 })
    expect(abKeyAction(2, 4, song, 0, 'expand', 1)).toEqual({ kind: 'set', which: 'b', time: 6 })
  })

  it('Ctrl+Shift+←/→ = 缩一小节 (左端往右 / 右端往左)', () => {
    const song = makeSong()
    expect(abKeyAction(0, 4, song, 0, 'shrink', -1)).toEqual({ kind: 'set', which: 'a', time: 2 })
    expect(abKeyAction(0, 4, song, 0, 'shrink', 1)).toEqual({ kind: 'set', which: 'b', time: 2 })
  })

  it('Alt+←/→ = 挪 A 旗子 (B 不动); Alt+Shift = 挪 B 旗子', () => {
    const song = makeSong()
    expect(abKeyAction(2, 4, song, 0, 'flag-a', 1)).toEqual({ kind: 'set', which: 'a', time: 4 })
    expect(abKeyAction(2, 4, song, 0, 'flag-b', -1)).toEqual({ kind: 'set', which: 'b', time: 2 })
  })

  it('旗子没设 → Alt 组合不动 (返回 null)', () => {
    const song = makeSong()
    expect(abKeyAction(null, 4, song, 0, 'flag-a', 1)).toBeNull()
    expect(abKeyAction(2, null, song, 0, 'flag-b', 1)).toBeNull()
  })

  it('还没设过 AB → 扩/缩 都变成「以当前小节为起点建一段」', () => {
    const song = makeSong()
    // 当前在第 3 小节 (t=4) → A=4, B=6
    expect(abKeyAction(null, null, song, 4.5, 'expand', 1)).toEqual({ kind: 'create', a: 4, b: 6 })
    expect(abKeyAction(null, null, song, 4.5, 'shrink', -1)).toEqual({ kind: 'create', a: 4, b: 6 })
  })

  it('缩到只剩一小节 → 不动了 (null)', () => {
    const song = makeSong()
    // A=0, B=2 —— 再缩就没了
    expect(abKeyAction(0, 2, song, 0, 'shrink', -1)).toBeNull()
    expect(abKeyAction(0, 2, song, 0, 'shrink', 1)).toBeNull()
  })

  it('没有曲子 → 什么都不干', () => {
    expect(abKeyAction(2, 4, null, 0, 'expand', 1)).toBeNull()
  })
})

describe('abSegment · store', () => {
  beforeEach(() => {
    localStorage.clear()
    useStore.setState({ abA: null, abB: null, abLoops: 0, songProfileKey: null })
  })

  it('设 A / 设 B / 清除', () => {
    useStore.getState().setAbPoint('a', 3)
    expect(useStore.getState().abA).toBe(3)
    expect(useStore.getState().abB).toBeNull()

    useStore.getState().setAbPoint('b', 7)
    expect(useStore.getState().abB).toBe(7)

    useStore.getState().clearAb()
    expect(useStore.getState().abA).toBeNull()
    expect(useStore.getState().abB).toBeNull()
  })

  it('设 B 时没设过 A ⇒ A 落在曲头', () => {
    useStore.getState().setAbPoint('b', 5)
    expect(useStore.getState().abA).toBe(0)
    expect(useStore.getState().abB).toBe(5)
  })

  it('改了点 → 遍数重新数 (段变了, 之前的遍数没意义)', () => {
    useStore.getState().setAbPoint('a', 1)
    useStore.getState().setAbPoint('b', 2)
    useStore.getState().bumpAbLoops()
    expect(useStore.getState().abLoops).toBe(1)
    useStore.getState().setAbPoint('a', 3)
    expect(useStore.getState().abLoops).toBe(0)
  })
})
