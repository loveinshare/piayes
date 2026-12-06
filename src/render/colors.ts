// 渲染配色
// 跟 tailwind.config.js 里的 color 保持一致, Canvas 直接取

import type { Hand } from '../types'

export const COLORS = {
  bg: '#0f1014',
  panel: '#1a1c23',
  border: '#2a2c35',
  text: '#e5e7eb',
  muted: '#6b7280',
  hit: '#22c55e',
  good: '#84cc16',
  miss: '#ef4444',
  hitLine: '#fbbf24',
  hand: {
    // 左手蓝 / 右手红 —— "蓝左手红右手", 屏幕上不用记两套颜色.
    left: '#60a5fa',   // 蓝
    right: '#ef4444',  // 红
    unknown: '#9ca3af', // 灰 (没 hand 标注时)
  } satisfies Record<Hand | 'unknown', string>,
  whiteKey: '#f3f4f6',
  blackKey: '#1f2937',
  whiteKeyPressed: '#fef08a',
  blackKeyPressed: '#a16207',
  loopRange: 'rgba(167, 139, 250, 0.10)',
  loopRangeLine: 'rgba(167, 139, 250, 0.6)',
  countdown: '#fbbf24',
}

// 钢琴 88 键范围: A0 (MIDI 21) 到 C8 (MIDI 108)
export const MIDI_MIN = 21
export const MIDI_MAX = 108
export const TOTAL_KEYS = MIDI_MAX - MIDI_MIN + 1

/** 给定 midiNote, 返回是否为黑键 */
export function isBlackKey(midi: number): boolean {
  const pc = midi % 12
  // C# D# F# G# A# = 1, 3, 6, 8, 10
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10
}

/** 给定 midiNote, 返回白键索引 (0-based, 范围 [MIDI_MIN, MIDI_MAX]).
 *  原版按 "global" 算: A0 返回 5 (前面有 C-1..G-1 五个 phantom 白键), 画出来钢琴从 x=5*whiteKeyW 开始,
 *  左边 ~10% 画布空着, 右边 C8 反而被裁掉. 改成相对 [MIDI_MIN, MIDI_MAX] 的 0-based,
 *  让 A0 = 0, C8 = 51, 钢琴正好填满画布宽度. */
const PC_TO_WHITE_OFFSET: Record<number, number> = {
  0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6,
}
function rawWhiteKeyIndex(midi: number): number {
  const pc = midi % 12
  const octave = Math.floor(midi / 12) - 1
  return octave * 7 + (PC_TO_WHITE_OFFSET[pc] ?? 0)
}
const WHITE_KEY_BASELINE = rawWhiteKeyIndex(MIDI_MIN) // A0 → 5; 减掉它让最低键从 0 起
export function whiteKeyIndex(midi: number): number {
  return rawWhiteKeyIndex(midi) - WHITE_KEY_BASELINE
}

/** 总白键数 (A0..C8 之间的所有白键) */
export function totalWhiteKeys(midiMin: number, midiMax: number): number {
  return whiteKeyIndex(midiMax) - whiteKeyIndex(midiMin) + 1
}

/** 给 midi 编号 → 音名 (e.g. 60 -> "C4") */
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export function midiToName(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`
}

/**
 * #RRGGBB → [r, g, b].
 *
 * 原来住在 src/led/schemes.ts —— 灯带归档后只剩点阵屏还在用,
 * 就挪到这儿 (渲染层的通用配色工具).
 */
export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const v =
    h.length === 3
      ? h.split('').map((c) => parseInt(c + c, 16))
      : [
          parseInt(h.substring(0, 2), 16),
          parseInt(h.substring(2, 4), 16),
          parseInt(h.substring(4, 6), 16),
        ]
  return [v[0] || 0, v[1] || 0, v[2] || 0]
}

/**
 * 把颜色往白色方向提亮 —— 「比普通亮度更亮」(超时提示的峰顶用).
 *
 * k = 1 → 原样; k = 2 → 40% 白; k = 3 → 80% 白 (上限 85%).
 * 小数也行 (k = 1.25 → 10% 白) —— 渐变样式每帧的倍数都不同.
 *
 * ★ 为什么不是「乘一个倍率」:
 *   面板的右手白键是 #ff0000 —— 红通道已经顶到 255, 乘倍率乘不出来.
 *   往白里混才是真亮 (三个通道都在亮). 屏幕上和点阵屏用**同一个**函数,
 *   两边的亮度观感才一致.
 */
export function brighten(hex: string, k: number): string {
  if (k <= 1) return hex
  const t = Math.min(0.85, (k - 1) * 0.4)
  const [r, g, b] = hexRgb(hex)
  const mix = (c: number) => Math.round(c + (255 - c) * t)
  return `#${[mix(r), mix(g), mix(b)]
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')}`
}

/**
 * 把颜色按比例变暗 —— 「比普通亮度更暗」(超时提示的谷底用).
 *
 * k = 1 → 原样; k = 0.5 → 一半亮度.
 */
export function scaleColor(hex: string, k: number): string {
  if (k >= 1) return hex
  const f = Math.max(0, k)
  const [r, g, b] = hexRgb(hex)
  return `#${[r, g, b]
    .map((c) => Math.round(c * f).toString(16).padStart(2, '0'))
    .join('')}`
}

/**
 * 超时提示时音条的颜色 —— **亮度以普通亮度为基准**.
 *
 * m 是亮度倍数 (1 = 普通亮度): > 1 往白里混 (变亮), < 1 按比例压暗 (变暗).
 * 提示开着时 m 在 [1/peak, peak] 之间来回 → 屏幕和点阵屏都是「明暗交替」,
 * 而不是「普通 → 一点点亮」.
 *
 * ★ 为什么谷底要往暗里走 (而不是普通→更亮):
 *   点阵屏的音条颜色是**饱和色** (右手白键 #ff0000), 红通道已经顶到 255 ——
 *   只能靠「加白」变亮, 而 40% 白 = #ff6666, 树莓派那边再按 35% 亮度缩放 →
 *   (89,36,36) vs (89,0,0): 肉眼看不出差别 (用户报「点阵屏上没反应」).
 *   让谷底暗下来才有**亮度落差**: peak=2 时 (44,0,0) ↔ (89,36,36),
 *   红通道差一倍, 一眼就看见. 网页端用**同一个**函数 → 两边一致.
 *
 * m = 1 → 原样 (跟普通音条一样亮, 也就是「没有提示」).
 */
export function hintColor(base: string, m: number): string {
  if (m >= 1) return brighten(base, m)
  return scaleColor(base, m)
}

