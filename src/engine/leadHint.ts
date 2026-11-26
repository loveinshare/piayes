// 抢先模式 (Lead mode) 的「现在该弹哪个」—— 每只手一份.
//
// ★ 2026-11-26: 这套类型原来住在 src/led/leadStrip.ts —— 因为**只有灯带**
//   消费它 (抢先模式的提示灯). 灯带整体归档后, 提示本身还在:
//   它是抢先模式的状态投影 (弹对了才推进, 不等时钟),
//   Player 用它回答「左手/右手各自现在该弹哪个」.
//
// 所以类型搬到这里 (引擎层, 不依赖任何硬件), 差分逻辑 (diffLeadHints)
// 跟着灯带一起进了 archive/led-strip —— 那是纯灯带的活.

import type { SongNote } from '../types'

/**
 * 一只手的抢先提示.
 *
 * `notes` 是**同一时刻的所有 note** (一「组」) —— 组里的音一起算「该弹了」.
 */
export interface LeadHandHint {
  /** 这只手 (左手 / 右手) */
  hand: 'left' | 'right'
  /** 该手待弹组的谱面时间 (秒, 歌曲时间轴) */
  time: number
  /** 该组的所有 note */
  notes: SongNote[]
}

/**
 * 抢先模式的提示 —— **每只手一份**.
 *
 * 为什么按手拆开: 两只手是**两个独立的游标** (各弹各的), 左手弹对了不该
 * 把右手的提示也换掉.
 */
export interface LeadHint {
  /** 每只手的提示 (没有待弹音的那只手不出现) */
  hands: LeadHandHint[]
}
