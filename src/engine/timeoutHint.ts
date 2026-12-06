// 「超时提示」的核心 —— 一个音超过 1 秒没弹对, 就开始提示.
//
// 用户 2026-12-02 的要求:
//   「如果一个音超过1秒没有弹对 那么就进行一秒两次的提示」
//   提示方式两种, 用来对比哪个效果更好:
//     渐变闪烁 —— 亮度平滑渐变 (三角波)
//     高亮     —— 亮度硬切 (方波), 亮度可调, 以普通亮度为基准
//
// ★ 为什么相位由「已经等了多久」推出来, 而不是直接取 performance.now():
//   屏幕上的画面和点阵屏是**两套渲染** (canvas / 512x64 虚拟画布), 各画各的.
//   两边都拿「同一个 Player 算出来的 elapsed」→ 相位天然一致, 看着是同步闪的.
//   顺带好处: elapsed 可测 (假时钟推进就行), 不依赖真实时间.
//
// ★ 为什么用墙钟 (performance.now()) 而不是歌曲时间:
//   「等弹对」模式下歌曲时间被**冻住** (等你弹对才往前走) —— 用歌曲时间的话
//   「过了 1 秒」永远到不了. 墙钟才是用户体感的「我发呆了一秒」.

import type { TimeoutHintStyle } from '../types'

/** 欠着多久才开始提示 (ms) —— 用户要求 1 秒. */
export const TIMEOUT_HINT_MS = 1000

/** 提示的周期 (ms) —— 一秒两次 → 500ms 一个来回. */
export const TIMEOUT_HINT_PERIOD_MS = 500

/**
 * 提示的亮度倍数 (以普通亮度为基准).
 *
 * @param elapsedMs 这个音已经等了多久
 * @param style      提示样式
 * @param peak       提示强度 (1 = 不提示; 2 = 谷底 50% / 峰顶 200%; 3 = 33% / 300%)
 * @returns 亮度倍数: 1 = 普通亮度; > 1 比普通**亮**; < 1 比普通**暗**.
 *   开着提示 (peak > 1) 时在 [1/peak, peak] 之间来回 —— 普通亮度在正中间.
 *
 * ★ 为什么是「一暗一亮」而不是「普通 → 更亮」:
 *   点阵屏的音条是**饱和色** (右手白键 #ff0000), 红通道顶到 255 —— 只能靠
 *   「加白」变亮, 而 40% 白 = #ff6666, 树莓派再按 35% 缩放 → (89,36,36)
 *   vs (89,0,0): 肉眼看不出差别 (用户报「点阵屏上没反应」).
 *   谷底压暗才有**亮度落差** —— 一眼就看见.
 */
export function hintFactor(
  elapsedMs: number,
  style: TimeoutHintStyle,
  peak: number,
): number {
  if (style === 'off') return 1
  const p = Math.max(1, peak)
  const lo = 1 / p
  const phase = ((elapsedMs % TIMEOUT_HINT_PERIOD_MS) + TIMEOUT_HINT_PERIOD_MS) % TIMEOUT_HINT_PERIOD_MS
  if (style === 'highlight') {
    // 方波: 前半个周期是峰值, 后半个周期是谷底 —— 跟渐变同频, 只差波形.
    return phase < TIMEOUT_HINT_PERIOD_MS / 2 ? p : lo
  }
  // 渐变闪烁: 三角波 —— 谷底 → 峰值 → 谷底, 一个周期 500ms (一秒两个来回).
  const t = phase / TIMEOUT_HINT_PERIOD_MS
  const tri = t < 0.5 ? t * 2 : (1 - t) * 2
  return lo + (p - lo) * tri
}
