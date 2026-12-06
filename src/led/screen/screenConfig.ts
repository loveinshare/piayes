// LED 点阵屏的几何常量 —— 虚拟画布跟真实琴键的换算.
//
// 硬件
// ----
// 一块「屏」= 320x160mm, 2.5mm 点距 -> 128x64 像素 (两块 64x64 模组菊花链).
// 四块 1x4 横排 (串联信号) -> 虚拟画布 512x64 = 1280x160mm.
//
// 换算
// ----
// 88 键钢琴的白键宽 23.5mm -> 23.5 / 2.5 = 9.4 像素;
// 52 个白键 = 488.8px, 画布 512px -> 左右各余 11.6px.
// (用户实测: 「四块屏幕的长度刚好和 88 键长度差不多, 左右略有空余」.)
//
// ★ 2026-11-14 用户明确: 「不是铺满整条画布, 是按照真实长度, 左右空的就冗余着」
//   —— 白键宽保持真实的 9.4px, 左右那 11.6px 就是冗余, 不用填.
//   四块屏比 88 键宽, 多出来的地方空着就是了 (画面里是黑的).
//   这一版改的只有「屏与屏之间的白线」: 屏是紧挨着装的, 白线会变成一条亮缝.
//
// 中央 C (MIDI 60) 是第 23 个白键 (0-based) -> x = 11.6 + 23 * 9.4 = 227.8
// -> 落在**第 2 块屏** (x 128..255). 用户猜的「第二块屏」是对的.

import { whiteKeyIndex } from '../../render/colors'

/** 一块屏的像素宽 (320mm / 2.5mm) */
export const SCREEN_W = 128
/**
 * 点阵屏默认地址 —— 树莓派上跑 matrix_server 那台.
 *
 * 原来跟着灯带一起从 ledConfig.ts 的 LED_DEVICE_INFO.pi.defaultHost 取,
 * 灯带归档后就没了那张表, 这里自己留一份 (值一样: 192.168.1.113).
 */
export const SCREEN_DEFAULT_HOST = '192.168.1.113'

/**
 * 取点阵屏的设备令牌: 显式传入 > VITE_LED_SCREEN_TOKEN > VITE_LED_TOKEN
 * > prefs 里的 ledScreenToken > 老 prefs 里的 ledToken.
 *
 * 灯带归档前, 点阵屏跟灯带**共用**树莓派上那一份令牌文件
 * (/opt/bt-gpio/led_token), 前端也共用同一个 prefs 字段 ledToken.
 * 灯带走后, 点阵屏自己留一个 ledScreenToken 字段, 但老用户的 ledToken
 * 仍然认 (免得 Everyone 都要重新输一遍令牌).
 */
export function resolveScreenToken(explicit?: string): string {
  if (explicit) return explicit
  try {
    const env = (import.meta as any).env
    if (env?.VITE_LED_SCREEN_TOKEN) return String(env.VITE_LED_SCREEN_TOKEN)
    if (env?.VITE_LED_TOKEN) return String(env.VITE_LED_TOKEN)
  } catch {}
  try {
    for (const key of ['piayes.prefs.v1', 'piano-follow.prefs.v1']) {
      const raw = globalThis.localStorage?.getItem(key)
      if (!raw) continue
      const parsed = JSON.parse(raw)
      const token = parsed?.ledScreenToken ?? parsed?.ledToken
      if (typeof token === 'string' && token) return token
    }
  } catch {}
  return ''
}
/** 一块屏的像素高 (160mm / 2.5mm) */
export const SCREEN_H = 64
/** 一共几块屏 (1x4 横排) */
export const MAX_SCREENS = 4
/** 虚拟画布宽 —— 四块屏横向拼起来的总宽 */
export const CANVAS_W = SCREEN_W * MAX_SCREENS

/**
 * 用了几个 HUB75 口 (Adafruit Triple Bonnet 的 Port1 / Port2 / Port3).
 *
 * 一个口 = 一条**独立的菊花链** (自己的 RGB 数据线, 但行地址 A~E 是共用的).
 *
 * ★ 2026-11-23: 画面按**横带**切给各口, 不是竖条.
 *   hzeller 的 --led-parallel=N 是把 N 条链**竖着摞**: 画布 = cols*chain 宽 x
 *   rows*parallel 高, 口 1 拿上面那条带 (y 0..63), 口 2 拿下面那条 (y 64..127).
 *   (库里 lib/framebuffer.cc: height_(rows*parallel).)
 *
 *   四块屏 2 个口 (横排一行, Port1 接左边两块, Port2 接右边两块) 时:
 *   画布 256x128, 上面一条带 = 屏 1、2 (虚拟画布 x 0..255),
 *   下面一条带 = 屏 3、4 (x 256..511) —— 拼起来还是一条从低到高的长琴键.
 */
export const MAX_PORTS = 3

/**
 * 这块面板的**物理版面** —— 四块屏 1x4 横排, 两个 HUB75 口.
 *
 * ★ 2026-11-28 用户要求: 设置里**不再选**「渲染哪几块屏」「几个口」——
 *   这两个是**接线的事实** (口数 = 板上有几个 HUB75 口, 屏数 = 串了几块),
 *   不是设置: 选错了树莓派那边就得重配面板, 表现是**半个面板不亮**
 *   (用户当时报的「亮度会减少」) + 闪一下.
 *   面板现在的样子客户端会**问**它 (status), 照它的来 (见 ScreenController).
 */
export const PANEL_SCREENS = [1, 2, 3, 4]
export const PANEL_PORTS = 2

/**
 * 面板是**倒装**的 —— 行 0 (最上面那行) 在物理下边.
 *
 * 用户实测: 不翻的话琴键区跑到屏幕顶上.
 * 这是接线的事实, 所以写死在代码里, 设置里不再给开关 (2026-11-28 用户要求:
 * 「翻转也去掉, 替换为整体旋转 180°」).
 */
export const PANEL_UPSIDE_DOWN = true

/** 88 键里的白键个数 (A0..C8) */
export const WHITE_KEY_COUNT = 52
/**
 * 一个白键多少像素 (真实 23.5mm ÷ 2.5mm).
 *
 * ★ 2026-11-14: 保持真实的 9.4px —— 四块屏比 88 键宽, 左右多出来的地方
 *   就当冗余空着 (用户: 「按照真实长度, 左右空的就冗余着」), 不铺满画布.
 */
export const WHITE_KEY_W = 9.4
/** 键盘左右各留的空余 (px) —— 四块屏比 88 键宽出来的那点, 空着就是冗余 */
export const MARGIN_X = (CANVAS_W - WHITE_KEY_COUNT * WHITE_KEY_W) / 2

/** 中央 C 是第几个白键 (0-based) */
export const MIDDLE_C_KEY_INDEX = whiteKeyIndex(60)
/** 中央 C 白键的左边缘 (虚拟画布坐标) */
export const MIDDLE_C_X = MARGIN_X + MIDDLE_C_KEY_INDEX * WHITE_KEY_W
/** 中央 C 在第几块屏 (1..4) */
export const MIDDLE_C_SCREEN = Math.floor(MIDDLE_C_X / SCREEN_W) + 1

/** 底部琴键盘面占多少行 (默认值; 设置里可以改成 0=关闭 .. KEYBOARD_H_MAX) */
export const KEYBOARD_H = 16
/** 琴键区高度上限 (行) —— 再高音符区就没地方落了 */
export const KEYBOARD_H_MAX = 24
/** 音符区高度 (屏幕 64 行 - 键盘 16 行) */
export const NOTE_AREA_H = SCREEN_H - KEYBOARD_H
/** 命中线的 y —— 也就是键盘的上沿 */
export const HIT_LINE_Y = NOTE_AREA_H
/**
 * 命中线上方至少留多少秒的**预读** —— 跟网页的 MIN_HORIZON 一致.
 * 面板只有 48 行音符区, 按同样的比例缩: 48px / 2.2s = 21.8 px/s.
 */
export const MIN_HORIZON = 2.2
/** 下落速度 (px/s) */
export const SCREEN_PPS = NOTE_AREA_H / MIN_HORIZON
/**
 * 音符整体缩放的取值范围 (1 = 当前大小).
 *
 * ★ 2026-11-25: 缩放作用在**时间轴**上 (位置 + 长度) —— 缩到 0.25 就是
 *   同样的 48 行装下 **4 倍长** 的时间窗口 (看得见更多前后的音).
 *   宽度不缩放 (用户: 「缩放的宽度不用缩放」).
 */
export const NOTE_SCALE_MIN = 0.25
export const NOTE_SCALE_MAX = 2

/** 屏号的中文名 —— UI 用 */
export const SCREEN_LABELS = ['1 号屏', '2 号屏', '3 号屏', '4 号屏']

/**
 * 点阵屏配色 (2026-11-24 用户定的).
 *
 * follow 音条 (往下落的音符) 按 **左手/右手 × 白键/黑键** 分四色 ——
 * 跟主灯带的「当前音」那组一致, 面板和灯带一眼能对上:
 *   左白 #1e1eff / 左黑 #11ff00 / 右白 #ff0000 / 右黑 #c8102e
 * 「弹对」 = 弹对了的音变绿.
 *
 * ★ 琴键区里的**黑键不发光** —— 以前给它们上了品红/粉色 (黑键原本是纯黑,
 *   在黑底上等于没画, 就靠颜色分左右两半). 现在黑键就是黑的, 只有按下去
 *   才亮一下; 左右两半改由 follow 音条的颜色来区分.
 *
 * 每个颜色用户都能在设置里自己改 (LedScreenSettings 的「配色」一行).
 */
export interface LedScreenColors {
  /** 左手白键的音 */
  leftWhite: string
  /** 左手黑键的音 */
  leftBlack: string
  /** 右手白键的音 */
  rightWhite: string
  /** 右手黑键的音 */
  rightBlack: string
  /** 弹对的音符 */
  hit: string
}

export const DEFAULT_SCREEN_COLORS: LedScreenColors = {
  leftWhite: '#1e1eff', // 左手白键 (主灯带的左白)
  leftBlack: '#11ff00', // 左手黑键 (主灯带的左黑)
  rightWhite: '#ff0000', // 右手白键
  rightBlack: '#c8102e', // 右手黑键
  hit: '#00ff00', // 弹对了变绿
}

/**
 * 「未来音」的亮度比例 (百分比) —— 还没到的音按这个比例变暗,
 * 正在播的音是全亮. 100 = 全都一样亮 (不衰减).
 */
export const NOTE_DIM_MIN = 0
export const NOTE_DIM_MAX = 100
export const NOTE_DIM_DEFAULT = 60

/** 中央 C 的 MIDI 号 —— 左右两半的分界 (左手在它下面, 右手在它上面). */
export const MIDDLE_C_MIDI = 60

/**
 * 自检「分屏分色」用的颜色 —— 屏 1 红 / 屏 2 绿 / 屏 3 蓝 / 屏 4 白.
 *
 * 每块屏一个固定颜色, 面板上一眼就知道哪块物理屏对应几号屏.
 */
export const PER_SCREEN_COLORS: ReadonlyArray<readonly [number, number, number]> = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 255],
]

/**
 * 点阵屏的自检模式.
 *
 * - off      : 正常画面
 * - solid    : 整条链一个颜色, 每 4 秒轮换 (红 -> 绿 -> 蓝 -> 白) —— 查坏点
 * - perScreen: 每块屏一个固定颜色 (1 红 / 2 绿 / 3 蓝 / 4 白) —— 查接线顺序
 * - colorTest: 配色自检 —— 画 5 根样例音条 (左白/左黑/右白/右黑/弹对),
 *   用来对着面板调颜色 (2026-11-25 用户要求).
 */
export type ScreenTestMode = 'off' | 'solid' | 'perScreen' | 'colorTest'

/** 只认 #rgb / #rrggbb —— 别的当没存, 用默认值. */
function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)
}

/**
 * 把存下来的配色跟默认值合并 —— 缺的补默认, 非法色丢掉.
 *
 * 存的是用户自己挑的颜色, 坏了 (比如老版本存过别的格式) 不能让整块屏黑掉.
 */
export function sanitizeScreenColors(v: unknown): LedScreenColors {
  const src = (v ?? {}) as Partial<Record<keyof LedScreenColors, unknown>>
  const out = { ...DEFAULT_SCREEN_COLORS }
  for (const key of Object.keys(DEFAULT_SCREEN_COLORS) as (keyof LedScreenColors)[]) {
    if (isHexColor(src[key])) out[key] = src[key] as string
  }
  return out
}

/** 第 n 块屏 (1-based) 在虚拟画布上的左边缘 */
export function screenX0(screen: number): number {
  return (screen - 1) * SCREEN_W
}

/** 虚拟画布上的 x 落在第几块屏 (1..4) */
export function screenOfX(x: number): number {
  return Math.floor(x / SCREEN_W) + 1
}

/**
 * 每个口分到几块屏.
 *
 * 库只有**一个** --led-chain (所有口一样长), 所以每个口的屏数必须一样多 ——
 * 屏数必须能被口数整除. UI 只给出能整除的口数, 这里再兜一层底.
 */
export function screensPerPort(screenCount: number, ports: number): number {
  if (ports <= 0) return screenCount
  return Math.max(1, Math.floor(screenCount / ports))
}

/**
 * 发给树莓派的帧有多宽 (像素).
 *
 * ★ 2026-11-23: 帧宽 = **一个口的链长** (每个口的那条带就是这么宽),
 *   不是「所有口加起来」. 库里画布宽 = cols*chain, chain = chain_per_screen *
 *   每个口的屏数 —— 4 屏 2 口 = 64 x 4 = 256.
 */
export function frameWidth(screenCount: number, ports: number): number {
  return SCREEN_W * screensPerPort(screenCount, ports)
}

/**
 * 发给树莓派的帧有多高 (像素) —— 口数条带摞起来.
 *
 * 4 屏 2 口 = 64 x 2 = 128 (上面一条给 Port1, 下面一条给 Port2).
 */
export function frameHeight(ports: number): number {
  return SCREEN_H * Math.max(1, ports)
}
