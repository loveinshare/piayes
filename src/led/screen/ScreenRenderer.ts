// LED 点阵屏的渲染器 —— 把一段乐谱画成虚拟画布 (512x64) 再切成「每块屏一份」.
//
// 画面跟网页的 FallingNotes 对齐 (左蓝右红 / 命中绿 / 底部琴键盘面),
// 只是因为屏小, 砍掉了标签、小节线、节拍点这些细节 —— 64 行塞不下.
//
// ★ 2026-11-13: 画面改成**纯色 + 全灭**两种像素 (0 / 100), 不再有中间值.
//   面板是 PWM 调光的 —— 每个像素的亮度 = 它在 7 个 bit-plane 里被点亮的比例.
//   想让一个像素「一直亮着」, 它的 RGB 得映射成**每个 bit 都是 1** 的值,
//   也就是输入必须是纯色 (255,0,0 这种). 混色 (60,120,255) 的三个通道落在
//   不同的 bit-plane 上 —— 一帧里先偏蓝、再偏紫、再偏白, 看着像在闪.
//   所以: ① 面板用自己的纯色调色板; ② 所有坐标取整 (不抗锯齿, 免得出现半灰的边);
//   ③ extract() 再把每个像素砍成「全灭」或「纯色满值」两档.
//
// ★ 2026-11-13 (后一条覆盖上面那条): 颜色**不再**压成两档.
//   上面那条判断错了 —— 实测闪的根源是刷新率 (94.7Hz -> 已修到 209Hz),
//   不是占空比/混色. 现在颜色按用户选的准确输出 (粉色 #ffc0cb 这种混色
//   在面板上必须能显示出来). 画面里仍不会出现抗锯齿的灰边 ——
//   所有绘制坐标都是整数.
//
// ★ 2026-11-13: 翻转改成**整条链左右镜像** (屏序反过来 + 每块屏里的两块模组也反过来).
//   一块屏 = 两块 64 宽的模组菊花链, 模组的顺序由接线决定: 插头 (进线) 在右边时
//   链是从右往左串的 —— 链头那块模组落在物理上的最右边.
//   所以「左进线」的画面 = 把整条链的 64px 模组序列**整个倒过来**:
//   屏与屏换位, 每块屏内部的两块模组也换位.
//   (只换屏序 -> 每块屏内部的画面还是反的; 只换模组 -> 屏与屏的顺序反了. 都不对.)
//
// 坐标
// ----
// 全部按**虚拟画布**算 (0..511), 琴键从 MARGIN_X 开始.
// 最后 extract() 才按选中的屏号切出每块屏那 128 列, 拼成一帧发出去.

import { MIDI_MIN, MIDI_MAX, isBlackKey, whiteKeyIndex } from '../../render/colors'
import { isActiveHand, type PracticeHand } from '../../store'
import { resolveHand } from '../../hand'
import type { Song, Hand, IgnoreMarkStyle, TimeoutHintStyle } from '../../types'
import { hintColor } from '../../render/colors'
import { hintFactor } from '../../engine/timeoutHint'
import {
  CANVAS_W,
  MAX_SCREENS,
  SCREEN_H,
  SCREEN_W,
  WHITE_KEY_W,
  MARGIN_X,
  KEYBOARD_H,
  MIN_HORIZON,
  MIDDLE_C_X,
  DEFAULT_SCREEN_COLORS,
  NOTE_DIM_DEFAULT,
  PER_SCREEN_COLORS,
  screensPerPort,
  type LedScreenColors,
} from './screenConfig'
import { hexRgb } from '../../render/colors'

/** 渲染一帧要的所有东西 —— 每帧从 store/player 现取. */
export interface ScreenSource {
  song: Song | null
  /** 当前歌曲时间 (秒) */
  t: number
  practiceHand: PracticeHand
  /** 当前按住的 midi */
  pressed: Set<number>
  transpose: number
  /** 音符评分 (键 = note 在 song.notes 里的下标) */
  noteStates: Map<number, 'hit' | 'miss' | 'late'>
  /**
   * 超时未弹对的音: noteIndex → 已经等了多久 (ms).
   *
   * 跟网页端读**同一份** (引擎算的) → 两边相位一致, 看着是同步闪的.
   */
  timeoutHints?: Map<number, number>
  /** 超时提示的样式 (关 / 渐变闪烁 / 高亮). */
  hintStyle?: TimeoutHintStyle
  /** 提示的峰值亮度 (以普通亮度为基准). */
  hintPeak?: number
  /** 被标成「忽略」的音 (下标) —— 画法跟网页端一样. */
  ignored?: Set<number>
  /** 「忽略」记号长什么样 (只有 'outline' 在面板上画). */
  ignoreStyle?: IgnoreMarkStyle
}

/**
 * 面板的版面 —— 用户在设置里能改的三样东西.
 *
 * 琴键区高度是**动态**的: 改了它, 音符区高度跟着变, 下落速度 (px/s) 也跟着变
 * (保持「命中线上方 2.2 秒」这个预读时间不变, 跟网页一个道理).
 */
export interface PanelLayout {
  /** 底部琴键区占多少行 (0 = 关闭) */
  keyboardH: number
  /**
   * 音符的**整体缩放** (1 = 当前大小).
   *
   * ★ 2026-11-25: 缩放作用在**时间轴**上 (位置 + 长度) ——
   *   缩小 = 同样的高度装下更长的时间 (看得见更多前后的音),
   *   放大 = 看得更清楚但只剩眼前一小段.
   *   宽度**不缩放** (用户: 「缩放的宽度不用缩放」).
   */
  noteScale: number
  /** 未来音 (还没到的音) 的亮度比例 (0..1) —— 正在播的音是全亮 */
  noteDim: number
}

export const DEFAULT_LAYOUT: PanelLayout = {
  keyboardH: KEYBOARD_H,
  noteScale: 1,
  noteDim: NOTE_DIM_DEFAULT / 100,
}

/**
 * 面板自己的固定色 —— 这些不开放给用户改.
 *
 * 音符色 / 黑键色在 <LedScreenColors> 里 (设置里可以逐个改).
 * 不用网页那套 (半透明底色 / 灰边框 / 淡蓝淡红): 面板上「更暗」只能用
 * 像素开/关 (空间上的点阵) 表达, 颜色深浅在 PWM 上会变成另一种颜色.
 */
const PANEL = {
  bg: '#000000',
  band: '#000000',
  whiteKey: '#ffffff',
  whiteKeyPressed: '#ffff00',
  /** 黑键**不发光** —— 就是黑的 (2026-11-24 用户要求). */
  blackKey: '#000000',
  blackKeyPressed: '#00ffff',
  /** 音符的落点线 —— 白线标出「该弹了」的位置. */
  edge: '#ffffff',
} as const

/**
 * 配色自检的样例音条 (2026-11-25 用户要求: 「放几个左右手的黑白键, 这样我能调节颜色」).
 *
 * 从左到右: 左白(F1) · 左黑(F#3) · 右白(F5) · 右黑(F#7) · 弹对(C8).
 *
 * 挑的键是**分散在四块屏上**的 —— 顺带能看出每块屏的颜色准不准.
 * 每根音条底下那枚键也涂成同一个颜色: 白键宽、黑键窄, 一眼分得清.
 */
const COLOR_SAMPLES: { midi: number; key: keyof LedScreenColors; label: string }[] = [
  { midi: 29, key: 'leftWhite', label: '左白' }, // F1  (白键, 左手)
  { midi: 54, key: 'leftBlack', label: '左黑' }, // F#3 (黑键, 左手)
  { midi: 77, key: 'rightWhite', label: '右白' }, // F5  (白键, 右手)
  { midi: 102, key: 'rightBlack', label: '右黑' }, // F#7 (黑键, 右手)
  { midi: 108, key: 'hit', label: '弹对' }, // C8  (白键, 当「弹对」色板用)
]

export class ScreenRenderer {
  private cvs: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private layout: PanelLayout
  private colors: LedScreenColors
  /** 变暗后的颜色缓存 —— 每帧要算几十次, 算一次存起来. */
  private dimCache = new Map<string, string>()
  /** 提亮后的颜色缓存 (超时提示用) —— 跟 dimCache 一个道理. */
  private brightCache = new Map<string, string>()

  constructor(layout?: Partial<PanelLayout>) {
    this.cvs = document.createElement('canvas')
    this.cvs.width = CANVAS_W
    this.cvs.height = SCREEN_H
    // willReadFrequently —— 每帧都要 getImageData 抠像素, 走 CPU 端快很多
    this.ctx = this.cvs.getContext('2d', { willReadFrequently: true })!
    this.layout = { ...DEFAULT_LAYOUT, ...layout }
    this.colors = { ...DEFAULT_SCREEN_COLORS }
  }

  /** 改版面 (设置里拖滑块) —— 下一帧就生效, 不用重连. */
  setLayout(layout: Partial<PanelLayout>) {
    this.layout = { ...this.layout, ...layout }
  }

  /** 改配色 (设置里换颜色) —— 下一帧就生效, 不用重连. */
  setColors(colors: Partial<LedScreenColors>) {
    this.colors = { ...this.colors, ...colors }
  }

  /**
   * 把颜色按比例变暗 —— 「未来音」的衰减.
   *
   * factor = 1 原样返回. 结果按 (色, 比例) 缓存 —— 每帧几十个音符, 别重复算.
   */
  private dimColor(hex: string, factor: number): string {
    if (factor >= 1) return hex
    const f = Math.max(0, factor)
    const key = `${hex}|${f.toFixed(3)}`
    const cached = this.dimCache.get(key)
    if (cached) return cached
    const [r, g, b] = hexRgb(hex)
    const out = `#${[r, g, b]
      .map((c) => Math.round(c * f).toString(16).padStart(2, '0'))
      .join('')}`
    this.dimCache.set(key, out)
    return out
  }

  /**
   * 超时提示时音条的颜色 —— 跟网页端用**同一个** hintColor(), 两边观感一致.
   *
   * 缓存理由跟 dimColor 一样: 每帧几十个音符, 别重复算.
   * ★ 倍数要**量化**再当键: 渐变样式的倍数每帧都在变, 不量化的话
   *   缓存会一直涨 (一秒 60 条新键), 内存慢慢漏.
   */
  private hintColorCached(hex: string, m: number): string {
    const f = Math.round(m * 32) / 32
    const key = `${hex}|${f}`
    const cached = this.brightCache.get(key)
    if (cached) return cached
    const out = hintColor(hex, f)
    this.brightCache.set(key, out)
    return out
  }

  /** 琴键区上沿的 y —— 音符落到这儿就算「该弹了」. 琴键区关掉时就是屏幕最底. */
  private get hitY(): number {
    return SCREEN_H - this.layout.keyboardH
  }

  /** 下落速度 (px/s) —— 音符区越高落得越快, 预读时间恒定 2.2 秒. */
  private get pps(): number {
    return this.hitY / MIN_HORIZON
  }

  /** 画一帧到虚拟画布. */
  render(src: ScreenSource) {
    const ctx = this.ctx
    ctx.fillStyle = PANEL.bg
    ctx.fillRect(0, 0, CANVAS_W, SCREEN_H)

    // ★ 2026-11-14: 不画屏与屏之间的分隔线了.
    //   屏是**紧挨着**装的, 中间那条白线会变成一条刺眼的亮缝.
    if (this.layout.keyboardH > 0) this.drawKeyboard(ctx, src.pressed, src.transpose)
    this.drawNotes(ctx, src)
    this.drawMiddleCMarker(ctx)
  }

  /**
   * 整张虚拟画布的像素 (RGBA) —— 预览/调试用.
   *
   * extract() 只给选中的屏, 想看整条画布长什么样 (或者对着屏幕排布) 用这个.
   */
  snapshot(): { data: Uint8ClampedArray; width: number; height: number } {
    return this.ctx.getImageData(0, 0, CANVAS_W, SCREEN_H)
  }

  /**
   * 把选中的屏切出来, 拼成一帧 RGB888.
   *
   * 屏号按**升序**拼 —— 菊花链是从左往右串的, 第 1 块屏在链头.
   *
   * ★ 2026-11-23: 多个 HUB75 口 (ports > 1) 时, 画面按**横带**切给各口:
   *   口 1 拿上面一条带, 口 2 拿下面一条带.
   *   (hzeller 的 --led-parallel=N 是把 N 条链**竖着摞**, 画布高 = 64*N.)
   *   帧 = 每口一条 128*perPort 宽、64 高的带, 口 1 在上、口 2 在下.
   *   四块屏 2 口时: 上面一条 = 屏 1、2 (画布 x 0..255), 下面一条 = 屏 3、4 (x 256..511).
   *
   * ★ 左右方向**不再由前端决定** (2026-11-24): 链的进线在哪边是**接线**的事,
   *   每个口可以各自不同 —— 一个全局开关表达不了「口 1 正、口 2 反」.
   *   现在前端永远按「屏 1..N 从左往右」发帧, 由树莓派那边按接线配
   *   `MATRIX_CHAIN_REV` 去倒对应那条链的屏序 (见 matrix_server.py).
   *
   * vflip = 面板是**倒装**的 (行 0 在物理下边) —— 接线的事实, 帧的行反过来.
   *
   * rotate180 = 面板整块转 180° 装 —— 桌面上的画面整个转 180°:
   *   屏的左右次序换过来 (4 号屏跑到最左边), 每块屏里的像素左右也换.
   *   转 180° 的**上下**那一半跟「倒装」正好抵消, 所以这时帧的行不翻
   *   (见 packCanvas 里 flipRows 的算法).
   *
   * ★ 2026-11-13: 颜色**原样**输出, 不再压成两档.
   *   以前压两档是因为以为混色会闪 —— 实测闪的根源是刷新率 (94.7Hz, 已修到
   *   209Hz). 现在粉色 (#ffc0cb) 这种混色要能准确显示出来.
   *   画面里不会有抗锯齿的灰边: 所有绘制坐标都是整数.
   */
  extract(screens: number[], ports = 1, vflip = false, rotate180 = false): Uint8Array {
    return this.packCanvas(screens, ports, vflip, rotate180)
  }

  /**
   * 把画布上**现在的内容**打包成一帧 —— 画面怎么画的它不管, 只管切给各口.
   */
  private packCanvas(
    screens: number[],
    ports = 1,
    vflip = false,
    rotate180 = false,
  ): Uint8Array {
    const n = screens.length
    const p = Math.max(1, ports)
    const perPort = screensPerPort(n, p)
    const out = new Uint8Array(SCREEN_W * perPort * SCREEN_H * p * 3)
    if (n === 0) return out
    const img = this.ctx.getImageData(0, 0, CANVAS_W, SCREEN_H).data
    const bandW = SCREEN_W * perPort
    // 帧的行要不要反过来 = 面板装法 (vflip) 跟「整体旋转 180°」(rotate180) 异或:
    //   都不开 / 都开 -> 不翻; 只开倒装 -> 翻; 只开旋转 -> 翻
    //   (旋转 180° 自带的上下那一半, 跟倒装互相抵消).
    const flipRows = vflip !== rotate180
    // 帧是**按口分带、按行排**的: 口 1 的带在上 (y 0..63), 口 2 的带在下 (y 64..127).
    for (let port = 0; port < p; port++) {
      const portLen = Math.min(perPort, n - port * perPort)
      for (let row = 0; row < SCREEN_H; row++) {
        const rowBase = (flipRows ? SCREEN_H - 1 - row : row) * CANVAS_W
        for (let inPort = 0; inPort < portLen; inPort++) {
          const k = port * perPort + inPort
          // 整体旋转 180° -> 屏的左右次序换过来 (口 1 那条带拿 4、3 号屏).
          const src = rotate180 ? n - 1 - k : k
          const base = rowBase + screenColX(screens, src)
          const o = ((port * SCREEN_H + row) * bandW + inPort * SCREEN_W) * 3
          if (rotate180) copyPixelsReversed(out, o, img, base, SCREEN_W)
          else copyPixels(out, o, img, base, SCREEN_W)
        }
      }
    }
    return out
  }

  /**
   * 配色自检 —— 画 5 根样例音条 (左白/左黑/右白/右黑/弹对).
   *
   * 给人对着面板调颜色用的: 音条**全亮** (不参与「未来音衰减」),
   * 底下的键面也涂成同一个颜色 —— 宽的是白键, 窄的是黑键, 一眼分得清.
   * 颜色直接从 this.colors 取, 所以设置里拖色块, 下一帧就变.
   */
  extractColorTest(screens: number[], ports = 1, vflip = false, rotate180 = false): Uint8Array {
    const ctx = this.ctx
    ctx.fillStyle = PANEL.bg
    ctx.fillRect(0, 0, CANVAS_W, SCREEN_H)
    // 键盘照常画 —— 白键白、黑键黑, 当参照.
    if (this.layout.keyboardH > 0) this.drawKeyboard(ctx, new Set<number>(), 0)

    const top = this.hitY
    const h = this.layout.keyboardH
    const blackKeyW = Math.round(WHITE_KEY_W * 0.6)
    const blackKeyH = Math.round(h * 0.62)
    for (const s of COLOR_SAMPLES) {
      const black = isBlackKey(s.midi)
      const idx = black ? whiteKeyIndex(s.midi - 1) : whiteKeyIndex(s.midi)
      const kx0 = black
        ? Math.round(MARGIN_X + (idx + 1) * WHITE_KEY_W) - Math.floor(blackKeyW / 2)
        : Math.round(MARGIN_X + idx * WHITE_KEY_W)
      const kx1 = black
        ? kx0 + blackKeyW
        : Math.round(MARGIN_X + (idx + 1) * WHITE_KEY_W) - 1
      ctx.fillStyle = this.colors[s.key]
      // 键面 —— 涂成样例色 (黑键矮一点, 白键满高).
      ctx.fillRect(kx0, top, kx1 - kx0, black ? blackKeyH : h)
      // 音条 —— 从画面顶到键盘上沿.
      ctx.fillRect(kx0, 0, kx1 - kx0, top)
    }
    return this.packCanvas(screens, ports, vflip, rotate180)
  }

  /**
   * 自检用: 每块屏涂一个固定颜色 (屏1 红 / 屏2 绿 / 屏3 蓝 / 屏4 白).
   *
   * 屏的摆放跟正常画面**完全一样** (同一套口的映射),
   * 所以面板上看到哪一块是红的, 就知道那块物理屏对应的是几号屏 ——
   * 接线顺序反了、哪块没接上, 一眼就看得出来.
   */
  extractPerScreen(
    screens: number[],
    ports = 1,
    vflip = false,
    rotate180 = false,
  ): Uint8Array {
    const n = screens.length
    const p = Math.max(1, ports)
    const perPort = screensPerPort(n, p)
    const out = new Uint8Array(SCREEN_W * perPort * SCREEN_H * p * 3)
    if (n === 0) return out
    const bandW = SCREEN_W * perPort
    // 跟 packCanvas 同一套算法 (见那里的说明).
    const flipRows = vflip !== rotate180
    for (let k = 0; k < n; k++) {
      // 整体旋转 180° -> 这个位置放的是**对面**那块屏 (4 号屏跑到最左边).
      const src = rotate180 ? n - 1 - k : k
      // 这个位置放的是几号屏 (1..4) -> 取它的固定颜色.
      const screen = Math.round(screenColX(screens, src) / SCREEN_W) + 1
      const rgb = PER_SCREEN_COLORS[Math.min(PER_SCREEN_COLORS.length, Math.max(1, screen)) - 1]
      // 这块屏属于第几个口 (口 1 的带在上面).
      const port = Math.floor(k / perPort)
      const inPort = k - port * perPort
      for (let y = 0; y < SCREEN_H; y++) {
        const row = flipRows ? SCREEN_H - 1 - y : y
        const o = ((port * SCREEN_H + row) * bandW + inPort * SCREEN_W) * 3
        for (let x = 0; x < SCREEN_W; x++) {
          // 旋转 180° -> 屏内的像素左右也换.
          const sx = rotate180 ? SCREEN_W - 1 - x : x
          out[o + sx * 3] = rgb[0]
          out[o + sx * 3 + 1] = rgb[1]
          out[o + sx * 3 + 2] = rgb[2]
        }
      }
    }
    return out
  }

  /**
   * 底部琴键盘面.
   *
   * 白键之间留 1 像素黑缝 —— 不留的话一整排白键连成一片, 分不出键.
   * 黑键: 中央 C 左边一个颜色 (品红), 右边另一个 (粉色) ——
   * 以前黑键画的是纯黑, 在黑底上等于没画, 看不出左右两半分在哪.
   *
   * ★ 2026-11-14: 白键宽按**真实长度** 9.4px (23.5mm ÷ 2.5mm) 画 ——
   *   四块屏比 88 键宽, 左右多出来的 11.6px 就空着 (那是冗余, 不是画错).
   */
  private drawKeyboard(
    ctx: CanvasRenderingContext2D,
    pressed: Set<number>,
    transpose: number,
  ) {
    const top = this.hitY
    const h = this.layout.keyboardH
    ctx.fillStyle = PANEL.band
    ctx.fillRect(0, top, CANVAS_W, h)

    // 白键
    for (let midi = MIDI_MIN; midi <= MIDI_MAX; midi++) {
      if (isBlackKey(midi)) continue
      const idx = whiteKeyIndex(midi)
      const x0 = Math.round(MARGIN_X + idx * WHITE_KEY_W)
      const x1 = Math.round(MARGIN_X + (idx + 1) * WHITE_KEY_W)
      const isPressed = pressed.has(midi + transpose)
      ctx.fillStyle = isPressed ? PANEL.whiteKeyPressed : PANEL.whiteKey
      ctx.fillRect(x0, top, x1 - x0 - 1, h)
    }

    // 黑键 (比白键窄一半, 高 62%)
    // ★ 2026-11-24: 黑键**不发光** —— 以前给它们上了品红/粉色, 在黑底上太扎眼,
    //   还跟 follow 音条的颜色混在一起. 现在黑键就是黑的, 只有按下去才亮一下.
    const blackKeyW = Math.round(WHITE_KEY_W * 0.6)
    const blackKeyH = Math.round(h * 0.62)
    for (let midi = MIDI_MIN; midi <= MIDI_MAX; midi++) {
      if (!isBlackKey(midi)) continue
      const prevWhite = whiteKeyIndex(midi - 1)
      const x = Math.round(MARGIN_X + (prevWhite + 1) * WHITE_KEY_W) - Math.floor(blackKeyW / 2)
      const isPressed = pressed.has(midi + transpose)
      ctx.fillStyle = isPressed ? PANEL.blackKeyPressed : PANEL.blackKey
      ctx.fillRect(x, top, blackKeyW, blackKeyH)
    }
  }

  /**
   * 下落音符 (follow 音条).
   *
   * **四遍画** (白键非优先 → 黑键非优先 → 白键优先 → 黑键优先) —— 两个维度:
   * - 优先手压在非优先手上面 (跟网页一样, 免得两种颜色混在一起);
   * - **黑键的音条压在白键的音条上面** —— 真钢琴上黑键就比白键高, 画在最上层
   *   才对. ★ 2026-11-25: 以前黑键音条跟白键音条**平级**, 白键的条子
   *   (宽 7.4px) 会从两边盖住黑键的条子 (宽 5.6px, 骑在两个白键中间) ——
   *   黑键的条子只剩中间 2px 露出来, 再一调暗就**根本看不见**了.
   *   这就是「左黑/右黑没有应用到」的真正原因.
   *
   * 颜色按 **左手/右手 × 白键/黑键** 四色取 (跟主灯带的「当前音」一致),
   * 弹对了的音变绿.
   *
   * ★ 2026-11-24: **还没到的音按比例变暗** —— 正在播的音是全亮的.
   *   「变暗」在面板上就是**把这个音的颜色按比例调暗** (PWM 的占空比),
   *   不是打点阵 —— 音符是往下落的, 跟着一起抖的点点看着就是在闪.
   */
  private drawNotes(ctx: CanvasRenderingContext2D, src: ScreenSource) {
    const song = src.song
    if (!song) return
    const hitY = this.hitY
    const scale = this.layout.noteScale
    // ★ 2026-11-25 用户要求: 音符大小是**整体缩放**, 不是只把音条拉长 ——
    //   「我想看到更多的前后历史, 而不是仅仅音符长条」.
    //   缩放作用在**时间轴**上 (位置 / 长度), 所以:
    //   - 缩小 (scale < 1) → 同样的 48 行装下**更长的时间窗口** (更多前后的音);
    //   - 放大 (scale > 1) → 窗口变短, 音符看得更清楚.
    //   ★ 宽度**不缩放** (用户: 「缩放的宽度不用缩放」) —— 宽度还是键宽.
    const pps = this.pps * scale
    const horizon = hitY / pps
    // 最短的音也得看得见 —— 但缩小时这个下限也跟着缩 (不然一Zoom 出去全是 4px 的短音).
    const minH = 4 * Math.min(1, scale)
    const priorityHand: Hand = src.practiceHand === 'left' ? 'left' : 'right'

    // 0 = 非优先手白键, 1 = 非优先手黑键, 2 = 优先手白键, 3 = 优先手黑键.
    for (const pass of [0, 1, 2, 3]) {
      const wantPriority = pass >= 2
      const wantBlack = (pass % 2) === 1
      for (let i = 0; i < song.notes.length; i++) {
        const n = song.notes[i]
        const isPriority = resolveHand(n.hand, n.track, song.hands) === priorityHand
        if (isPriority !== wantPriority) continue
        const black = isBlackKey(n.midiNote + src.transpose)
        if (black !== wantBlack) continue
        const dt = n.time - src.t
        if (dt < -0.5 || dt > horizon + 0.2) continue

        const y = hitY - dt * pps
        // ★ 2026-11-25 用户: 「缩放的宽度不用缩放」—— 宽度还是键宽
        //   (白键 7.4px / 黑键 5.64px), 只有**长度和时间窗口**跟着缩放走.
        //   宽度跟着缩会让音条变得又细又短, 面板上反而看不清是哪个键.
        const w = noteWidth(n.midiNote, src.transpose)
        const x = MARGIN_X + noteX(n.midiNote, src.transpose)
        const h = Math.max(minH, n.duration * pps)

        const active = isActiveHand(n.hand, n.track, song.hands, src.practiceHand)
        const isHit = active && src.noteStates.get(i) === 'hit'
        // 颜色 = 左手/右手 × 白键/黑键 (跟主灯带的「当前音」那组一致).
        const hand = resolveHand(n.hand, n.track, song.hands)
        const base =
          hand === 'left'
            ? black
              ? this.colors.leftBlack
              : this.colors.leftWhite
            : black
              ? this.colors.rightBlack
              : this.colors.rightWhite
        // ★ 还没到的音变暗 —— 正在播的音是全亮的 (2026-11-24 用户要求).
        const reached = n.time <= src.t
        let color = isHit ? this.colors.hit : this.dimColor(base, reached ? 1 : this.layout.noteDim)

        // ★ 超时提示 (用户 2026-12-02): 欠着超过 1 秒没弹对 → 音条开始闪 (一秒两次).
        //   色相不变, 只改亮度 —— 亮度的基准是普通音条 (网页端用同一个
        //   hintColor(), 两边观感一致). 提示的音一定是「已经到了」的音, 全亮.
        //   ★ 不要用「倍数 > 1」当开关 —— 谷底正好是 1/peak (< 1), 挡掉它就只剩
        //   「一点点亮」, 面板上等于没反应 (用户 2026-12-02 报的就是这个).
        const elapsed = src.timeoutHints?.get(i)
        if (elapsed !== undefined && !isHit) {
          const m = hintFactor(elapsed, src.hintStyle ?? 'off', src.hintPeak ?? 1)
          color = this.hintColorCached(color, m)
        }

        // 音符只画到键盘上沿 —— 落下去以后别再盖住白键.
        // 盖住会让白键一闪一闪 (看着像白键在抽).
        //
        // ★ 2026-11-13: 高度**先取整成固定像素**, 再用它反推上沿 ——
        //   以前是 `yTop = round(y - h)` 和 `yBottom = round(y)` 各自取整,
        //   两个 round 不同步, 方块的高度就在 N / N+1 之间跳. 21.8px/s 的
        //   下落速度下, 每秒有几十次这种 1px 抽动 = 满屏音符都在「闪」.
        const x0 = Math.round(x)
        const x1 = Math.round(x + w)
        const hPx = Math.max(4, Math.round(h))
        const yBottom = Math.min(hitY, Math.round(y))
        const yTop = Math.max(0, Math.round(y) - hPx)

        // ★ 忽略的音, 样式选「虚框」时 → 面板上也画空框 (用户 2026-12-02 要求).
        //   网页端是「音条不填色, 只画一圈虚线框」; 面板上一根音条只有 7.4px 宽,
        //   虚线画不出区别 → 画一圈实心边框, 语义一样 (空框 = 这个音不弹).
        //   其余忽略样式 (1/4 / 1/2 / 1/1) 在面板上仍然不画记号.
        const isOutlineIgnored =
          (src.ignored?.has(i) ?? false) && src.ignoreStyle === 'outline'
        if (yBottom > yTop) {
          if (isOutlineIgnored) {
            // 四条边 —— 上下各 1px, 左右各 1px (中间留空 = 没填色条).
            ctx.fillStyle = color
            ctx.fillRect(x0, yTop, x1 - x0, 1)
            ctx.fillRect(x0, yBottom - 1, x1 - x0, 1)
            ctx.fillRect(x0, yTop, 1, yBottom - yTop)
            ctx.fillRect(x1 - 1, yTop, 1, yBottom - yTop)
          } else {
            ctx.fillStyle = color
            ctx.fillRect(x0, yTop, x1 - x0, yBottom - yTop)
          }
        }
        // 落点那 1 行 —— 白线标出「该弹了」的位置 (命中时是绿的).
        // 只给「要弹的那只手」画 —— 另一只手不弹, 不给它画落点.
        const edgeY = yBottom - 1
        if (active && edgeY >= yTop && (y <= hitY || isHit)) {
          ctx.fillStyle = isHit ? this.colors.hit : PANEL.edge
          ctx.fillRect(x0, edgeY, x1 - x0, 1)
        }
      }
    }
  }

  /**
   * 中央 C 对齐线 (1px 白线).
   *
   * 画在音符区里 (黑底, 白线看得见), 下端正好停在中央 C 白键的**左边缘**
   * —— 屏贴到琴上时, 这条线的落点就是中央 C 的起点.
   *
   * 注意: 画在键盘上没用 —— 中央 C 本身就是白键, 白线压白键看不见.
   *
   * ★ 2026-11-14 用户要求: 白线太长, 缩短为 1/2 (16px -> 8px).
   */
  private drawMiddleCMarker(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(Math.round(MIDDLE_C_X), this.hitY - 8, 1, 8)
  }
}

/**
 * 帧里第 k 个位置 (0-based) 放的是**几号屏**的画布列 (x 起点).
 *
 * 屏号就是虚拟画布上的位置 (1..4 从左往右), 帧里的顺序跟屏号顺序**一致** ——
 * 链的物理方向由树莓派那边按接线处理 (MATRIX_CHAIN_REV), 前端不再翻转.
 */
function screenColX(screens: number[], k: number): number {
  // 屏号越界就夹住 —— 越界读会把别的屏的像素混进来 (看着像随机错位).
  const s = Math.min(MAX_SCREENS, Math.max(1, screens[k] | 0))
  return (s - 1) * SCREEN_W
}

/**
 * 从画布上抄一段像素到帧里 (RGBA -> RGB888, alpha 丢掉).
 *
 * 一行 = 连续 count 个像素. 返回写完后的新位置.
 */
function copyPixels(
  out: Uint8Array,
  o: number,
  img: Uint8ClampedArray,
  srcStart: number,
  count: number,
): number {
  let i = srcStart * 4
  for (let x = 0; x < count; x++) {
    out[o++] = img[i]
    out[o++] = img[i + 1]
    out[o++] = img[i + 2]
    i += 4
  }
  return o
}

/**
 * 从画布上抄一段像素到帧里, **左右反过来** (RGBA -> RGB888).
 *
 * 「整体旋转 180°」用 —— 每块屏里的像素要左右换位.
 */
function copyPixelsReversed(
  out: Uint8Array,
  o: number,
  img: Uint8ClampedArray,
  srcStart: number,
  count: number,
): number {
  let i = (srcStart + count - 1) * 4
  for (let x = 0; x < count; x++) {
    out[o++] = img[i]
    out[o++] = img[i + 1]
    out[o++] = img[i + 2]
    i -= 4
  }
  return o
}

/** 音符条的 x (虚拟画布坐标, 不含 MARGIN_X) */
function noteX(midi: number, transpose: number): number {
  const m = midi + transpose
  if (isBlackKey(m)) {
    const prevWhite = whiteKeyIndex(m - 1)
    return (prevWhite + 1) * WHITE_KEY_W - WHITE_KEY_W * 0.3
  }
  return whiteKeyIndex(m) * WHITE_KEY_W + 1
}

/** 音符条的宽 */
function noteWidth(midi: number, transpose: number): number {
  return isBlackKey(midi + transpose) ? WHITE_KEY_W * 0.6 : WHITE_KEY_W - 2
}

/**
 * 音符在虚拟画布上的 x —— 设置里用它算「这块屏覆盖到哪些音」.
 */
export function noteCanvasX(midi: number, transpose: number): number {
  return MARGIN_X + noteX(midi, transpose)
}
