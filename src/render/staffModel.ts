// 五线谱的**纯逻辑** —— 时值换算 / 小节切分 / 三连音识别.
//
// 为什么单独拆一个文件:
//   组件 (src/render/StaffView.tsx) 只管画, 这里只管算 —— 算的东西全部
//   可以单测 (不用起浏览器, 不依赖 VexFlow 的 DOM).
//
// ★ 这里最要紧的是**时值正确** —— 用户 2026-12-06 明确要求「几分音符一定要正确」.
//   MIDI 只给你「这个音持续了 0.38 秒」, 谱子上要写的是「八分音符」还是
//   「附点八分」还是「十六分」—— 这一步错了, 整张谱就没法看了.
//
// 单位约定: **四分音符 = 1**. 别的时值都是它的分数/倍数.

/** VexFlow 支持的时值 (quarter 为单位), 降序 —— snap 时二分用. */
export const DURATION_VALUES_Q: Array<[number, string]> = [
  [4, 'w'],
  [3, 'hd'],
  [2, 'h'],
  [1.5, 'qd'],
  [1, 'q'],
  [0.75, '8d'],
  [0.5, '8'],
  [0.375, '16d'],
  [0.25, '16'],
  [0.1875, '32d'],
  [0.125, '32'],
  [0.09375, '64d'],
  [0.0625, '64'],
]

/**
 * 每个时值代码的**实际长度** (quarter 为单位) —— 含所有附点.
 *
 * ★ 旧实现只认不附点的 ('qd' 当成 'q' = 1), 于是:
 *   - 附点音符的 ticks 算少了 → 一小节的总 ticks 对不上 → VexFlow 报 BadTicks
 *   - 二分/全音符休止符 ('hr' / 'wr') 压根不在表里 → 落回默认的 1 → 同样对不上
 *   这两个是「五线谱一直觉得不好用」的技术根因之一.
 *
 * 键是 VexFlow 的 duration code (不带 'r'): 'w' 'wd' 'h' 'hd' 'q' 'qd'
 * '8' '8d' '16' '16d' '32' '32d' '64' '64d'.
 */
export const DURATION_QUARTERS: Record<string, number> = {
  w: 4,
  wd: 6,
  h: 2,
  hd: 3,
  q: 1,
  qd: 1.5,
  '8': 0.5,
  '8d': 0.75,
  '16': 0.25,
  '16d': 0.375,
  '32': 0.125,
  '32d': 0.1875,
  '64': 0.0625,
  '64d': 0.09375,
}

/**
 * 音符持续 (quarter 为单位) → VexFlow 时值 code.
 *
 * 规则:
 *   - 选 **≤ 实际值** 的最大时值 (永不超 —— 超了 Voice 的总 ticks 就不对);
 *   - 余量够大 (≥ 下一档的一半) 时**升一档** (1.6 拍 → 'h' 而不是 'q' + 长休止);
 *   - 升到 'w' / 'h' 会跨过 1/2 拍边界 → 不升, 交给 fillWithRests 用休止符补.
 */
export function durationToVex(durInQuarter: number): string {
  if (durInQuarter <= 0) return '64' // 防御: 0 时长用最小, 不会 overshoot
  // DURATION_VALUES_Q 是降序 (w → 64). 找 ≤ 实际值 的最大时值.
  let snapped: [number, string] = DURATION_VALUES_Q[DURATION_VALUES_Q.length - 1]
  for (const v of DURATION_VALUES_Q) {
    if (v[0] <= durInQuarter + 1e-6) {
      snapped = v
      break
    }
  }
  const [v, str] = snapped
  if (str === 'w' || str === 'h') return str
  if (durInQuarter - v >= v * 0.5 + 1e-6) {
    const idx = DURATION_VALUES_Q.indexOf(snapped)
    if (idx > 0) {
      const next = DURATION_VALUES_Q[idx - 1][1]
      // ★ 升级也不能超 —— 1.6q 升到 'h' (2q) 就超了, 那就该停在 'q'.
      //   旧实现会返回 'h', 于是这一小节的总 ticks 多了 0.4 → BadTicks.
      if (DURATION_QUARTERS[next] <= durInQuarter + 1e-6) return next
    }
  }
  return str
}

/**
 * 音符持续 → VexFlow 休止符 code (附 'r').
 *
 * ★ 点号必须在类型字母**之前** —— VexFlow 的 parseDuration 正则是
 *   `/(\d*\/?\d+|[a-z])(d*)([nrhms]|$)/`: 'qdr' → 时值 q + 1 个点 + 休止符 ✓,
 *   而 'qrd' → 正则先吃掉 'r', 末尾的 'd' 被**丢掉** (当成 0 个点).
 *   所以统一拼成 `code + 'r'` (点是 code 自带的).
 */
export function restToVex(durInQuarter: number): string {
  return durationToVex(durInQuarter) + 'r'
}

/**
 * VexFlow 时值 code → 实际长度 (quarter 为单位) —— 含附点、含休止符.
 *
 * 'qdr' / '8r' / 'hr' / 'wr' / '16d' 都认.
 */
export function ticksForDuration(d: string): number {
  const base = d.endsWith('r') ? d.slice(0, -1) : d
  return DURATION_QUARTERS[base] ?? 1
}

/**
 * 休止符 code → 实际长度 —— 和 ticksForDuration 一样, 只是单独留个口
 * (调用点上「这是休止符」和「这是音符」的处理不同).
 */
export function restTicks(d: string): number {
  return ticksForDuration(d)
}

/**
 * 一拍多长 (quarter 为单位) —— **按拍号算, 不能一律 4/denominator**.
 *
 * 复拍子 (6/8, 9/8, 12/8) 的一拍是**附点四分** (1.5 拍), 不是八分.
 *   12/8 → 4 拍, 每拍 3 个八分.  用 4/8=0.5 当拍长的话, 符杠会每两个八分
 *   就断一次 (错), 三连音识别也会把「三个八分」误判成三连音 (更错).
 *
 * 简单拍子 (2/4, 3/4, 4/4, 6/4…) → 4/denominator.
 */
export function beatQuartersOf(timeSig: {
  numerator: number
  denominator: number
}): number {
  const { numerator, denominator } = timeSig
  // 复拍子: 分母是 8 且分子是 3 的倍数 (6/8, 9/8, 12/8) —— 拍 = 附点四分
  if (denominator === 8 && numerator > 3 && numerator % 3 === 0) return 1.5
  return 4 / denominator
}

/**
 * 一个「三连音组」—— 三个音挤在两拍的格子里 (或者六个挤在四拍).
 *
 * MIDI 里三连音只是「三个音的 onset 差 1/3 拍」—— **没有任何标记**说明它是
 * 三连音. 不识别的话, 0.33 拍的音会被 snap 成十六分音符 (0.25), 三个十六分
 * 挤在一拍里 → 小节总 ticks 不够 → 休止符乱填 → 谱子看着就「缺了半拍」.
 *
 * 认法: **按四分音符当基准** —— 三连音是「三个音挤在两个的位置」, 也就是
 * 每个音占 1/3 个四分音符 (八分音符的三连音) 或 1/6 个四分音符 (十六分音符的
 * 三连音). 跟拍号无关 —— 12/8 里三个八分音符 (各 0.5 拍) 是**正常**的,
 * 不能当成三连音 (0.5 跟 1/3 差得够远, 判不出来).
 */
export interface TupletGroup {
  /** 组里第一个音在 beats 数组里的下标 */
  startIdx: number
  /** 组里几个音 (3 或 6) */
  count: number
  /** 音符在谱上该写成什么时值 (三连音里三个音写 '8', 实际各占 1/3 拍) */
  noteDuration: string
  /** 每个音实际占多少四分音符 */
  unitQuarters: number
}

/** 三连音的两个规格: 三连八分 (每个 1/3 拍) / 三连十六分 (每个 1/6 拍). */
const TUPLET_SPECS: Array<{ count: number; unit: number; noteDuration: string }> = [
  { count: 3, unit: 1 / 3, noteDuration: '8' },
  { count: 6, unit: 1 / 6, noteDuration: '16' },
]

/**
 * 识别三连音组.
 *
 * @param offsets   每个音的绝对时间 (秒) —— 这里只看**相邻间距**是否均匀
 * @param durations 每个音的时长 (quarter 为单位)
 * @returns 识别出的组 (每组含 3 个音或 6 个音); 没有就空数组
 */
export function detectTuplets(
  offsets: number[],
  durations: number[],
): TupletGroup[] {
  const groups: TupletGroup[] = []
  const n = offsets.length
  let i = 0
  while (i < n) {
    let matched = 0
    let step = 0
    for (const spec of TUPLET_SPECS) {
      if (i + spec.count > n) continue
      let ok = true
      for (let k = 0; k < spec.count; k++) {
        // 组内相邻两个音的间距要都 ≈ unit
        if (k > 0) {
          const gap = offsets[i + k] - offsets[i + k - 1]
          if (Math.abs(gap - spec.unit) > spec.unit * 0.16) { ok = false; break }
        }
        // 每个音的时长也要 ≈ unit (最后一个音可能拖长一点, 放宽)
        const durTol = k === spec.count - 1 ? spec.unit * 0.4 : spec.unit * 0.25
        if (Math.abs(durations[i + k] - spec.unit) > durTol) { ok = false; break }
      }
      if (ok) {
        matched = spec.count
        step = spec.count
        groups.push({
          startIdx: i,
          count: spec.count,
          noteDuration: spec.noteDuration,
          unitQuarters: spec.unit,
        })
        break
      }
    }
    i += matched > 0 ? step : 1
  }
  return groups
}
