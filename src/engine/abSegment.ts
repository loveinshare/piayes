// AB 段 (练一段) 的纯函数 —— 用户 2026-12-03 要求.
//
// A / B 是**两个独立的点**, 不是一次设好的一个区间:
//   - 进度条上右键可以先设 A, 过一会儿再设 B;
//   - A / B 能用鼠标拖, 也能用快捷键挪, 每挪一格 = 一小节;
//   - 没设过 A 就设 B ⇒ A 默认落在**曲头** (从第 1 小节开始练).
//
// 约定: A / B **各自独立** (谁在前谁在后都行), 循环区间取 [min, max] (见 abRange).
// 拖动旗子时不会「对调」—— 旗子永远停在你放它的地方.
//
// 这些全是纯函数 (不碰 store), 好测 —— 见 tests/ab_segment.test.ts.

import type { Song } from '../types'

export type AbWhich = 'a' | 'b'

export interface AbPoints {
  a: number | null
  b: number | null
}

/**
 * A / B → 循环区间.
 *
 * 两个点都设了才有区间 (只设一个 = 还没打算循环).
 * 返回的是 [min, max] —— 调用方不用再操心谁在前谁在后.
 */
export function abRange(a: number | null, b: number | null): [number, number] | null {
  if (a === null || b === null) return null
  return a <= b ? [a, b] : [b, a]
}

/**
 * 设一个点, 返回新的 A / B.
 *
 * - 设 A: A = t (B 不动).
 * - 设 B: B = t; **没设过 A ⇒ A = 0** (曲头) —— 「右键设 B 的时候默认从头开始」.
 *
 * 两个点**各自独立**, 谁在前谁在后都行 —— 循环区间取 [min, max] (见 abRange).
 * 不做「对调」: 用户把 A 放在哪, A 就在哪 (旗子不会自己跑到别的地方去).
 */
export function setAbPoint(
  a: number | null,
  b: number | null,
  which: AbWhich,
  t: number,
): AbPoints {
  if (which === 'a') return { a: t, b }
  // 设 B —— 没 A 就从曲头开始
  return { a: a ?? 0, b: t }
}

/**
 * t 落在第几小节 (下标), 不在任何小节里返回 -1.
 *
 * 跟 ignoreRule.ts 里「按时间找小节」用的是同一套口径:
 *   命中条件 = t >= m.time && t < m.time + m.duration
 */
export function measureIndexAt(song: Song | null, t: number): number {
  if (!song) return -1
  const ms = song.measures
  for (let i = 0; i < ms.length; i++) {
    if (t >= ms[i].time && t < ms[i].time + ms[i].duration) return i
  }
  return -1
}

/** 小节号 (1 起) —— 显示用. */
export function measureNumberAt(song: Song | null, t: number): number | null {
  const i = measureIndexAt(song, t)
  if (i < 0 || !song) return null
  return song.measures[i].number
}

/**
 * 把 t 吸到**最近的小节起点**.
 *
 * 拖旗子时用 —— 旗子落在小节线上, 跟画面左边的小节号对得上.
 * 曲子没有小节信息 (t < 0) 就原样返回.
 */
export function snapToMeasure(song: Song | null, t: number): number {
  if (!song || song.measures.length === 0) return t
  let best = song.measures[0].time
  let bestD = Math.abs(best - t)
  for (const m of song.measures) {
    const d = Math.abs(m.time - t)
    if (d < bestD) {
      bestD = d
      best = m.time
    }
  }
  return best
}

/**
 * 从 cur 出发, 往 dir 方向找**相邻小节**的起点.
 *
 * dir = -1  → 左边一格 (用来把 A 往左扩一小节)
 * dir =  1  → 右边一格 (用来把 B 往右扩一小节)
 *
 * 已经在最边上 (没有更近的小节) → 返回 null (调用方保持原样).
 */
export function moveEdge(song: Song | null, cur: number, dir: 1 | -1): number | null {
  if (!song || song.measures.length === 0) return null
  const sorted = [...song.measures].sort((a, b) => a.time - b.time)
  if (dir === 1) {
    const next = sorted.find((m) => m.time > cur + 0.001)
    return next ? next.time : null
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].time < cur - 0.001) return sorted[i].time
  }
  return null
}

/**
 * 把 AB 区间的**某一端**挪一格 (一小节).
 *
 * 区间的两端 = min(A,B) 和 max(A,B) —— 哪一端归 A 哪一端归 B, 由它们谁小决定
 * (A / B 谁在前都行). 返回「该改哪个点、改成多少」, 调用方写 store.
 *
 * dir: -1 = 往左挪, +1 = 往右挪.
 * 缩的时候不越过另一端 (区间不能翻过来).
 */
export function moveAbEdge(
  a: number | null,
  b: number | null,
  song: Song | null,
  edge: 'left' | 'right',
  dir: 1 | -1,
): { which: AbWhich; time: number } | null {
  if (a === null || b === null) return null
  const left = Math.min(a, b)
  const right = Math.max(a, b)
  const which: AbWhich = edge === 'left' ? (a <= b ? 'a' : 'b') : a <= b ? 'b' : 'a'
  const cur = edge === 'left' ? left : right
  const next = moveEdge(song, cur, dir)
  if (next === null) return null
  // 缩到头了就别越过另一端 (区间至少留一小节, 不能缩成一个点)
  const clamped = edge === 'left' ? Math.min(next, right) : Math.max(next, left)
  if (edge === 'left' ? clamped >= right : clamped <= left) return null
  if (Math.abs(clamped - cur) < 1e-6) return null
  return { which, time: clamped }
}

/**
 * 把某个**旗子**(A 或 B)挪一格 —— 不管另一个旗子在哪.
 *
 * 跟 moveAbEdge 的区别: 这个挪的是「旗子」本身 (可以越过另一个旗子),
 * 那个挪的是「区间的某一端」(不许越过).
 */
export function moveAbFlag(
  cur: number | null,
  song: Song | null,
  dir: 1 | -1,
): number | null {
  if (cur === null) return null
  return moveEdge(song, cur, dir)
}

/** 快捷键的四种作用 (见 abKeyAction). */
export type AbKeyMode = 'expand' | 'shrink' | 'flag-a' | 'flag-b'

/** 快捷键按下之后该改什么. */
export type AbAction =
  | { kind: 'set'; which: AbWhich; time: number }
  /** 还没设过 AB → 建一段 (A = 当前小节, B = 下一小节) */
  | { kind: 'create'; a: number; b: number }

/**
 * 快捷键 → 该怎么改 AB 段.
 *
 * 用户 2026-12-03 要求:
 *   - Ctrl+←/→        AB 段向左/向右**扩**一小节;
 *   - Ctrl+Shift+←/→  AB 段向左/向右**缩**一小节;
 *   - Alt+←/→         挪 **A 旗子** (B 不动);
 *   - Alt+Shift+←/→  挪 **B 旗子** (A 不动).
 *
 * 全部吸附到小节起点. 还没设过 AB 时, 扩/缩都变成「以当前小节为起点建一段」——
 * 第一次按就是「从这里开始练」.
 *
 * dir: -1 = 左, +1 = 右.
 */
export function abKeyAction(
  a: number | null,
  b: number | null,
  song: Song | null,
  curT: number,
  mode: AbKeyMode,
  dir: 1 | -1,
): AbAction | null {
  if (!song) return null

  // 挪旗子 —— 只动一个点, 不管另一个在哪
  if (mode === 'flag-a' || mode === 'flag-b') {
    const which: AbWhich = mode === 'flag-a' ? 'a' : 'b'
    const cur = which === 'a' ? a : b
    if (cur === null) return null
    const next = moveAbFlag(cur, song, dir)
    return next === null ? null : { kind: 'set', which, time: next }
  }

  // 扩 / 缩整个 AB 段
  if (a === null && b === null) {
    const start = snapToMeasure(song, curT)
    const end = moveAbFlag(start, song, 1) ?? start
    return { kind: 'create', a: start, b: end }
  }
  // 扩: 左端往左 / 右端往右; 缩: 左端往右 / 右端往左
  const edge = dir === -1 ? 'left' : 'right'
  const edgeDir: 1 | -1 = mode === 'shrink' ? (dir === 1 ? -1 : 1) : dir
  const m = moveAbEdge(a, b, song, edge, edgeDir)
  return m === null ? null : { kind: 'set', which: m.which, time: m.time }
}
