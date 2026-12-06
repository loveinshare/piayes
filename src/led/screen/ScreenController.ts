// LED 点阵屏的传输层 —— 跟树莓派的 matrix_server 讲协议.
//
// 协议 (端口 8081)
// ----------------
//   1. {"id":1,"op":"auth","token":"..."}      仅当服务端配了 token
//   2. {"id":2,"op":"matrix.init","args":{"width":128,"height":64,"screens":[3],"parallel":1}}
//      (width/height 必须是树莓派那边的**画布**大小: 4 屏 2 口 = 256x128)
//   3. <binary>  一帧 RGB888, 长度 = width*height*3
//   4. {"id":3,"op":"matrix.sleep","args":{"on":true}}  休眠 (停 led_anim, 灭屏)
//      on=false = 点亮 (拉起 led_anim, 等下一帧)
//
// auth 和 init 是**连着发**的: 服务端配了 token 就先读第一条 (auth),
// 没配就直接进主循环把 auth 当「未知 op」回掉 —— 两种情况都能跑通.
//
// 帧率
// ----
// 浏览器这边按 fps 限流 (默认 30). 树莓派那边的 led_anim 是「来一帧画一帧」,
// 它自己的 --fps 60 只是上限 —— 真正决定节奏的是我们发多快.
//
// 实测 (2026-11-12, 树莓派 + 一块 128x64 屏):
//   发 15fps -> 屏上 14.5fps, 丢 0 帧
//   发 30fps -> 屏上 28.5fps, 丢 0 帧
//   发 60fps -> 屏上 55.3fps, 丢 0 帧
// 也就是「发多少画多少」, 面板本身不是瓶颈 (画一帧只要 0.9ms).
//
// 背压: 树莓派只留最新一帧 (旧的直接丢), 所以网络抖动不会攒延迟 ——
// 但如果树莓派那边忙不过来, 画面最多慢一拍, 不会越拖越久. 30fps 一帧 24KB,
// 局域网完全够.
//
// ★ 2026-11-13 浏览器这一侧也加了闸门 (见 frameGate.ts):
//   - 发送缓冲积压 > 1 帧 -> 丢当前帧 (否则队列越攒越长, 恢复时一口气灌一串
//     过期帧 = 卡顿 + 跳帧);
//   - 画面跟上一帧一模一样 -> 跳过 (暂停时白推 30fps 只会让树莓派更忙, 而
//     树莓派一忙刷新率就抖 = 屏幕明暗闪), 但每 500ms 补发一帧保活.

import { ScreenRenderer, type ScreenSource, type PanelLayout } from './ScreenRenderer'
import {
  MAX_PORTS,
  PANEL_UPSIDE_DOWN,
  frameWidth,
  frameHeight,
  type LedScreenColors,
  type ScreenTestMode,
} from './screenConfig'
import { shouldSendFrame } from './frameGate'
import { solidFrame, testPatternIndex, TEST_PATTERN_COLORS } from './testPattern'
import { SleepTimer, SLEEP_DEFAULT_MINUTES } from './sleepTimer'
import { openScreenSocket, type ScreenRoute } from './screenRoute'

export type { ScreenTestMode } from './screenConfig'

export interface ScreenControllerOpts {
  /**
   * 依次尝试的连接路线 (第一个连不上就换下一个).
   *
   * 通常是两条: 先直连树莓派 (局域网, ~23ms), 连不上退到服务器反代
   * (公网中转, ~462ms). 详见 screenRoute.ts.
   */
  routes: ScreenRoute[]
  /** 令牌 (服务端没配就留空) */
  token?: string
  /** 帧率 (fps) */
  fps: number
  /** 渲染哪几块屏 (1..4), 升序 */
  screens: number[]
  /**
   * 用了几个 HUB75 口 (1..3) —— 每个口一条独立的菊花链.
   *
   * ★ 2026-11-23: 画面按**横带**切给各口 (口 1 = 上面一条带, 口 2 = 下面一条带).
   */
  ports?: number
  /** 亮度 0..100 (由树莓派按帧缩放, 改了不重连) */
  brightness?: number
  /**
   * 画面**整体旋转 180°** —— 面板整块转 180° 装时开.
   *
   * ★ 2026-11-28 用户要求: 把原来的「上下翻转」换成这个.
   *   面板是**倒装**的 (行 0 在物理下边) —— 那是接线的事实, 写死在代码里
   *   (见 screenConfig 的 PANEL_UPSIDE_DOWN), 设置里不再给开关.
   *   左右方向前端也不管 (2026-11-24): 链的进线在哪边是接线的事, 由树莓派
   *   按接线配 `MATRIX_CHAIN_REV` 去倒对应那条链的屏序.
   */
  rotate180?: boolean
  /**
   * 自检模式 —— 开了就不推曲子画面.
   * 'solid' = 整条链一个颜色每 4 秒轮换 (查坏点);
   * 'perScreen' = 每块屏一个固定颜色 (查接线顺序).
   */
  testMode?: ScreenTestMode
  /**
   * 空闲多久熄屏 (分钟, 0 = 不熄屏).
   *
   * ★ 2026-11-25 用户要求: 「给屏幕增加一个休眠模式」—— 人不在的时候
   *   面板别一直亮着. 到点了让树莓派把 led_anim 停了 (面板真的关掉),
   *   一收到音符 (弹琴 / 放曲子) 立刻点亮.
   */
  sleepMinutes?: number
  /** 休眠状态变化 —— 界面上显示「已休眠」 */
  onSleep?: (asleep: boolean) => void
  /** 每帧取一次画面数据 */
  getSource: () => ScreenSource
  /** 连接状态变化 (第三个参数 = 现在走的是哪条路线) */
  onStatus?: (connected: boolean, error: string | null, route: ScreenRoute | null) => void
}

/** 断了以后多久重连 (毫秒) */
const RETRY_MS = 2000

/**
 * 建连最多等多久 (毫秒) —— 超了就换下一条候选.
 *
 * 直连: 局域网, 本该 100ms 内就通. 之所以还要等一会儿, 是因为 Chrome 的
 *   「允许访问本地网络」弹窗是**挂着**的 —— 用户没点之前请求既不通也不断,
 *   不设超时的话面板会一直干等着, 不肯退到公网中转.
 *
 *   ★ 两次不一样 (见 `directTimeoutMs`):
 *     - **第一次**给 3 秒 —— 弹窗一般几秒内就会被用户看到并响应;
 *     - **失败过之后**只给 0.5 秒 —— 授权状态没变 (Chrome 记住了拒绝),
 *       再等 3 秒就是白等. 直连真通了也只要 6~23ms, 0.5 秒绰绰有余.
 *   这样「每次重连都先黑几秒」的问题没了, 而用户中途授权了依然会自动切回直连.
 *
 * 中转: 公网链路慢, 给 15 秒.
 */
const CONNECT_TIMEOUT_DIRECT_FIRST_MS = 3000
const CONNECT_TIMEOUT_DIRECT_RETRY_MS = 500
const CONNECT_TIMEOUT_PROXY_MS = 15000

/**
 * 「问面板现在是什么版面」最多等多久 (毫秒) —— 超了就按自己的设置来.
 *
 * 树莓派那边是秒回的, 但中间隔着一层公网反代时会慢一点; 也有更老的树莓派
 * 不认这个 op —— 那就等超时, 按自己的设置 init (最坏就是闪一下).
 */
const STATUS_TIMEOUT_MS = 2000

/** 服务端踢人时用的关闭码 —— 意思是「被别的客户端接管了」 */
const REPLACED_CODE = 1012

/**
 * 服务端说「客户端太多, 稍后再来」.
 *
 * 1013 的语义是**退避**, 不是「断开」. 之前一律当断开处理, 2 秒重连一次 ——
 * 满员时那就是个打服务端的风暴 (Pi 每次都要打一条 warning).
 * 注意: 经反代过来的连接看不到这个码 (反代把上游的 close 转成 1000),
 * 所以只有**直连**那条路会暴露它.
 */
const TOO_MANY_CODE = 1013

/** 1013 之后的退避 (毫秒) —— 别再每 2 秒打一次 */
const RETRY_MS_TOO_MANY = 15000

/** 亮度夹到 1..100 (0 等于关屏, 没有意义). */
function clampBrightness(v: number): number {
  if (!Number.isFinite(v)) return 100
  return Math.max(1, Math.min(100, Math.round(v)))
}

/** 口数夹到 1..3 (Triple Bonnet 只有三个口). */
function clampPorts(v: number): number {
  if (!Number.isFinite(v)) return 1
  return Math.max(1, Math.min(MAX_PORTS, Math.round(v)))
}

export class ScreenController {
  private opts: ScreenControllerOpts
  private renderer = new ScreenRenderer()
  private ws: WebSocket | null = null
  private raf = 0
  /** 下一次该发帧的截止时间 (performance.now 基准) */
  private nextSendAt = 0
  private nextId = 1
  private retryTimer: number | null = null
  private stopped = false
  /** 被别的客户端接管了 —— 不再重连 */
  private replaced = false
  private fps: number
  /** 候选路线里, 现在试到第几条 (0 = 第一条) */
  private routeIndex = 0
  /** 现在走的是哪条路线 (界面上显示「直连」还是「公网中转」) */
  currentRoute: ScreenRoute | null = null
  /**
   * 直连建连超时 (毫秒) —— 第一次给 3 秒 (给 LNA 弹窗留时间),
   * 失败过之后降到 0.5 秒 (授权状态没变, 再等就是白等).
   */
  private directTimeoutMs = CONNECT_TIMEOUT_DIRECT_FIRST_MS

  /** 当前渲染的屏号 (升序) */
  screens: number[]
  /** 用了几个 HUB75 口 (1..3) */
  private ports: number
  /** 面板是不是倒装的 (行 0 在物理下边) —— 接线的事实, 写死 */
  private readonly panelUpsideDown = PANEL_UPSIDE_DOWN
  /** 画面整体旋转 180° (面板整块转 180° 装) */
  private rotate180: boolean
  /** 自检模式 */
  private testMode: ScreenTestMode
  /** 自检模式开始的时刻 (performance.now) —— 颜色按「从这一刻起过了多久」算 */
  private testStartedAt = 0
  /** 亮度 0..100 —— 每次 init 都带上去, 重连后设置不会丢. */
  private brightness: number
  /**
   * 面板是不是已经**配过**了 (chain > 0 —— 也就是这块面板已经有版面了).
   *
   * 配过了 = 它的口数/亮度是**物理事实** (上次是谁配的、按什么接线的),
   * 后来的客户端只能照着来, 不能自己改 —— 改了树莓派就得重启 led_anim,
   * 面板黑一下再亮, 而且按错的口数画出来是半块黑 (用户说的「亮度会减少」).
   */
  private panelConfigured = false
  /** 「问面板版面」那条请求的 id —— 回来了就知道该 init 了 */
  private pendingStatusId: number | null = null
  /** 问面板版面的超时定时器 */
  private statusTimer: number | null = null
  /** 最近一条 matrix.init 的 id —— 服务端可能回绝 (几何对不上) */
  private initId: number | null = null
  /**
   * 这次连接里有没有「按服务端几何重发过 init」.
   *
   * 服务端现在会拒绝几何不对的 init (不重启面板). 被拒一次 -> 照它回的
   * 真实几何重发一次; 再被拒就认了 (说明服务端自己也没跑起来), 别死循环.
   */
  private initRetried = false
  /** 休眠计时 —— 「有新数据」才算活动 */
  private sleepTimer: SleepTimer
  /** 上一帧发出去的内容 —— 跟新帧逐字节比, 一样就跳过 (见 frameGate). */
  private lastFrame: Uint8Array | null = null
  /** 上一帧发出去的时刻 (performance.now; 0 = 还没发过) */
  private lastSentAt = 0
  /**
   * 因为「发送缓冲积压」而丢掉的帧数 (诊断用).
   *
   * 一直涨 = 链路/树莓派吃不下当前帧率, 该把 fps 调低.
   */
  droppedFrames = 0
  /** 因为「画面没变」而省掉的帧数 (诊断用). */
  skippedFrames = 0

  constructor(opts: ScreenControllerOpts) {
    this.opts = opts
    this.fps = opts.fps
    this.screens = [...opts.screens]
    this.ports = clampPorts(opts.ports ?? 1)
    this.rotate180 = opts.rotate180 ?? false
    this.testMode = opts.testMode ?? 'off'
    this.brightness = clampBrightness(opts.brightness ?? 100)
    this.sleepTimer = new SleepTimer(opts.sleepMinutes ?? SLEEP_DEFAULT_MINUTES, performance.now())
  }

  /** 连上并开始推帧. */
  start() {
    this.stopped = false
    this.open()
  }

  /** 断开并停掉推帧 (不会重连). */
  stop() {
    this.stopped = true
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer)
      this.statusTimer = null
    }
    this.pendingStatusId = null
    this.stopLoop()
    // ★ 2026-11-25 用户要求: 「客户端上的启用 led 屏幕关掉也可以让 led 屏幕关闭」——
    //   明确关掉 -> 告诉树莓派把 led_anim 停了, 面板**立刻**灭.
    //   (不然要等树莓派那边「没人推帧」宽限期到了才灭.)
    //   WebSocket 会先把排队的消息发完再关, 所以这条一定送得到.
    this.send({ op: 'matrix.sleep', args: { on: true } })
    if (this.sleepTimer.isAsleep()) this.opts.onSleep?.(false)
    const ws = this.ws
    this.ws = null
    try {
      ws?.close()
    } catch {}
  }

  setFps(fps: number) {
    this.fps = fps
  }

  /**
   * 自检模式.
   *
   * 'solid'    = 整条链一个颜色, 红 -> 绿 -> 蓝 -> 白, 每 4 秒一个 (查坏点).
   * 'perScreen' = 每块屏一个固定颜色 (1 红 / 2 绿 / 3 蓝 / 4 白) (查接线顺序).
   * 'colorTest' = 配色样例: 左白/左黑/右白/右黑/弹对 五根音条 (调颜色).
   *
   * 不用重连也不重新 init: 只是**换一种帧**推给面板, 下一帧就生效.
   * 打开时计时锚在「打开的那一刻」, 不是系统时钟整点.
   */
  setTestMode(mode: ScreenTestMode) {
    if (mode === this.testMode) return
    this.testMode = mode
    this.testStartedAt = mode === 'off' ? 0 : performance.now()
    // 强制下一帧重发 —— 不然闸门会以为「画面没变」, 把第一帧纯色吞掉.
    this.lastFrame = null
  }

  getTestMode(): ScreenTestMode {
    return this.testMode
  }

  /**
   * 改休眠时长 (分钟, 0 = 不熄屏).
   *
   * 空闲窗口从改的那一刻重新算 —— 改完不会立刻熄屏.
   */
  setSleepMinutes(minutes: number) {
    this.sleepTimer.setMinutes(minutes, performance.now())
  }

  /** 现在是不是睡着的 (界面显示「已休眠」). */
  isAsleep(): boolean {
    return this.sleepTimer.isAsleep()
  }

  /**
   * 「有新数据」—— 弹琴 (MIDI / 电脑键盘) 或者放曲子.
   *
   * 睡着的时候收到 -> 立刻点亮 (树莓派那边把 led_anim 拉起来), 然后恢复推帧.
   */
  notifyActivity() {
    if (!this.sleepTimer.notify(performance.now())) return
    this.send({ op: 'matrix.sleep', args: { on: false } })
    // 强制下一帧重发 —— 不然闸门会以为「画面跟上次一样」, 屏一直是黑的.
    this.lastFrame = null
    this.opts.onSleep?.(false)
  }

  /** 熄屏: 告诉树莓派把 led_anim 停了 (面板真的关掉, 不是刷黑帧). */
  private goToSleep() {
    this.sleepTimer.sleep()
    this.send({ op: 'matrix.sleep', args: { on: true } })
    this.opts.onSleep?.(true)
  }

  /**
   * 改亮度 (0..100).
   *
   * 不走 init —— 树莓派那边按帧缩放, **下一帧就生效, 不重启 led_anim**,
   * 所以拖滑块时屏不会黑一下. 但如果还没连上, 就先只记住: 下次 init 会带上.
   */
  setBrightness(pct: number) {
    const v = clampBrightness(pct)
    if (v === this.brightness) return
    this.brightness = v
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    this.send({ op: 'matrix.brightness', args: { brightness: v } })
  }

  getBrightness(): number {
    return this.brightness
  }

  /**
   * 画面整体旋转 180° —— 面板整块转 180° 装时开.
   *
   * 不用重连, 下一帧就换.
   */
  setRotate180(rotate180: boolean) {
    this.rotate180 = rotate180
  }

  /**
   * 改版面 (琴键区高度 / 音符大小).
   *
   * 不用重连 —— 渲染器下一帧就用新的版面.
   */
  setLayout(layout: Partial<PanelLayout>) {
    this.renderer.setLayout(layout)
  }

  /**
   * 改配色 (左手 / 右手 / 命中 / 黑键).
   *
   * 不用重连 —— 渲染器下一帧就用新的颜色.
   */
  setColors(colors: Partial<LedScreenColors>) {
    this.renderer.setColors(colors)
  }

  // ---- 连接 ----

  /**
   * 试当前这条路线.
   *
   * 候选是排好序的 (直连 -> 反代): 这条连不上 (还没 open 就 close 了)
   * 就立刻换下一条, 不等重试间隔 —— 直连失败只要 ~20ms, 不该让面板白等 2 秒.
   */
  private open() {
    if (this.stopped || this.replaced) return
    const route = this.opts.routes[this.routeIndex]
    if (!route) {
      // 候选全试完了 —— 等一会儿从第一条重新来.
      this.routeIndex = 0
      this.scheduleRetry()
      return
    }
    this.currentRoute = route
    let ws: WebSocket
    try {
      ws = openScreenSocket(route)
    } catch (e) {
      this.opts.onStatus?.(false, `连不上: ${(e as Error)?.message ?? e}`, route)
      this.nextRoute()
      return
    }
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    /** 这条路线有没有真的连上 —— 没连上就换下一条, 连上了才算「断开」 */
    let opened = false
    /**
     * 建连超时的定时器.
     *
     * 直连卡在这儿最常见的原因是 Chrome 的「允许访问本地网络」弹窗**挂着**
     * (用户还没点): 请求既不通也不断, 不设超时的话面板会一直干等, 不肯退到
     * 公网中转. 超时就当这条没连上, 直接换下一条.
     */
    let connectTimer: number | null = null
    let timedOut = false
    const clearConnectTimer = () => {
      if (connectTimer !== null) {
        window.clearTimeout(connectTimer)
        connectTimer = null
      }
    }
    connectTimer = window.setTimeout(() => {
      connectTimer = null
      if (opened) return
      timedOut = true
      try {
        ws.close()
      } catch {}
    }, route.kind === 'direct' ? this.directTimeoutMs : CONNECT_TIMEOUT_PROXY_MS)

    ws.onopen = () => {
      opened = true
      clearConnectTimer()
      if (this.stopped) {
        ws.close()
        return
      }
      this.opts.onStatus?.(true, null, route)
      // 新连接: init 的重试计数清零 (每条连接最多「被拒 -> 照服务端重发」一次)
      this.initRetried = false
      this.initId = null
      if (this.opts.token) {
        this.send({ op: 'auth', args: { token: this.opts.token } })
      }
      // ★ 先问面板现在是什么版面, 再 init.
      //
      //   面板是**一块**硬件 —— 它现在跑的是几个口、几条链、什么亮度,
      //   是物理事实. 客户端连上来只是接管画面, 不该顺手把面板**重新配置**一遍:
      //   换了口数 = 换了链 = 树莓派要重启 led_anim = 面板黑一下再亮,
      //   而且按错的口数画出来是半块黑 (用户说的「亮度会减少」+「闪屏」).
      //
      //   不问的话, 另一个客户端 (另一个标签页 / 另一个浏览器 / 另一个 origin,
      //   它的设置可能跟这边不一样) 一接管就会把面板整个重配.
      //   问一句、照着面板现在的版面来, 就只是接管画面, 不会动到面板.
      //
      //   ★ 树莓派的 status 里 chain > 0 = 这块面板已经配过了 —— 那它的
      //     口数/亮度就是权威, 这边照搬 (见 adoptPanelState).
      // 先把 id 记下来再发 —— 万一对面当场就回 (树莓派是异步回的, 但别赌),
      // 顺序反了就对不上号, 回包会被当成别人的消息丢掉.
      this.pendingStatusId = this.nextId
      this.send({ op: 'status' })
      this.statusTimer = window.setTimeout(() => {
        this.statusTimer = null
        if (this.pendingStatusId === null) return
        this.pendingStatusId = null
        this.afterStatus()
      }, STATUS_TIMEOUT_MS)
    }
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return
      try {
        const msg = JSON.parse(ev.data)
        // 「问版面」回来了 -> 照面板的样子 init.
        if (this.pendingStatusId !== null && msg.id === this.pendingStatusId) {
          this.pendingStatusId = null
          if (this.statusTimer !== null) {
            window.clearTimeout(this.statusTimer)
            this.statusTimer = null
          }
          this.adoptPanelState(msg.result)
          this.afterStatus()
          return
        }
        // ★ 2026-11-30: 服务端回绝了我们的 init (几何跟接线对不上).
        //   它把真实几何放在 result 里 —— 照它改一次, 重发; 只重发一次.
        if (this.initId !== null && msg.id === this.initId) {
          this.initId = null
          if (msg.ok === false && msg.result) {
            console.warn('[screen] init 被回绝, 照服务端的几何重来:', msg.error)
            this.adoptPanelState(msg.result)
            if (!this.initRetried) {
              this.initRetried = true
              this.sendInit()
              return
            }
          }
        }
        if (msg.ok === false && msg.error && !String(msg.error).startsWith('unknown op: auth')) {
          console.warn('[screen]', msg.error)
        }
        // 面板真实像素尺寸跟这边发出去的帧对不上 —— 面板右侧/下方会有
        // 一条永远收不到数据的区域 (保持上一帧颜色 = 看着像随机像素乱闪).
        // 这是**服务端**的硬件参数 (MATRIX_COLS/ROWS) 跟前端几何不一致,
        // 调 UI 没用, 得改树莓派那边的环境变量 (见 docs/deployment.md §1.7).
        if (msg.ok && msg.result && msg.result.mismatch) {
          const hw = msg.result.hardware ?? {}
          console.warn(
            `[screen] 面板尺寸对不上: 硬件 ${hw.width}x${hw.height}, ` +
              `这边在发 ${msg.result.width}x${msg.result.height} —— ` +
              `面板右侧/下方会缺一块 (残影像随机像素). ` +
              `改树莓派的 MATRIX_COLS / MATRIX_ROWS / MATRIX_CHAIN_PER_SCREEN`,
          )
        }
      } catch {}
    }
    ws.onerror = () => {}
    ws.onclose = (ev) => {
      this.stopLoop()
      clearConnectTimer()
      if (this.statusTimer !== null) {
        window.clearTimeout(this.statusTimer)
        this.statusTimer = null
      }
      this.pendingStatusId = null
      if (this.ws === ws) this.ws = null
      if (this.stopped) return
      // 1012 = 被另一个标签页接管了. 别再重连 ——
      // 两个客户端都往面板推帧的话, 面板会在两路画面之间来回跳 (抖 + 闪).
      if (ev.code === REPLACED_CODE) {
        this.replaced = true
        this.opts.onStatus?.(false, '面板被另一个标签页接管了 —— 关掉那个标签页, 再刷新本页', route)
        return
      }
      if (ev.code === TOO_MANY_CODE) {
        // 1013 = 服务端说「客户端太多, 稍后再来」—— 这是**退避**信号.
        // 之前一律当断开处理, 2 秒重连一次 —— 满员时那就是个打服务端的风暴.
        this.opts.onStatus?.(false, '面板那边连接数满了 —— 稍等一会儿再连', route)
        this.routeIndex = 0
        this.scheduleRetry(RETRY_MS_TOO_MANY)
        return
      }
      if (!opened) {
        // 这条路线压根没连上 (LNA 权限没给 / 树莓派没开 / 地址写错了) ——
        // 换下一条候选 (直连失败就退到公网中转).
        if (route.kind === 'direct') {
          // 直连失败过 → 下次只等 0.5 秒 (授权状态没变, 等 3 秒是白等).
          // 直连真通了也只要 6~23ms, 0.5 秒绰绰有余.
          this.directTimeoutMs = CONNECT_TIMEOUT_DIRECT_RETRY_MS
        }
        this.opts.onStatus?.(
          false,
          timedOut
            ? route.kind === 'direct'
              ? '直连树莓派超时'
              : '公网中转超时'
            : route.kind === 'direct'
              ? '直连树莓派失败'
              : '公网中转也连不上',
          route,
        )
        this.nextRoute()
        return
      }
      // 连上过又断了 —— 直连这条路是通的, 超时恢复成第一次的值.
      if (route.kind === 'direct') this.directTimeoutMs = CONNECT_TIMEOUT_DIRECT_FIRST_MS
      this.opts.onStatus?.(false, '连接断开', route)
      // 断了就从第一条候选重新来 —— 这样用户在浏览器里授权了「本地网络访问」
      // 之后, 下一次重连会先试直连, 不用刷新页面.
      this.routeIndex = 0
      this.scheduleRetry()
    }
  }

  /**
   * 换到下一条路线试 —— 全试完就退回第一条, 等重试间隔.
   */
  private nextRoute() {
    this.routeIndex += 1
    if (this.routeIndex >= this.opts.routes.length) {
      this.routeIndex = 0
      this.scheduleRetry()
      return
    }
    this.open()
  }

  private scheduleRetry(delayMs: number = RETRY_MS) {
    if (this.stopped || this.retryTimer !== null) return
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null
      this.open()
    }, delayMs)
  }

  private send(obj: Record<string, unknown>) {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return -1
    const id = this.nextId++
    ws.send(JSON.stringify({ id, ...obj }))
    return id
  }

  /**
   * 问完面板的版面 (或者等超时) —— 该 init 了.
   *
   * 顺序很重要: 先 init 再推帧. 树莓派那边没收到 init 就不知道帧多大,
   * 推过去的帧会被当成「尺寸不对」丢掉.
   */
  private afterStatus() {
    this.sendInit()
    this.startLoop()
  }

  /**
   * 照面板现在的样子来 (口数 + 屏号 + 亮度).
   *
   * 面板配过 (chain > 0) 就照它的来 —— 它现在的口数/亮度是**物理事实**:
   * 换了口数 = 换了链 = 树莓派重启 led_anim = 面板黑一下 + 半个面板不亮.
   *
   * 面板从没配过 (刚重启 / 还没人用过) —— 那它报的是默认值, 用自己的设置.
   */
  private adoptPanelState(result: unknown) {
    const res = result as {
      parallel?: number
      chain?: number
      running?: boolean
      brightness?: number
      screens?: number[]
      configured?: { parallel?: number; cols?: number; rows?: number; chain_per_screen?: number }
    } | null
    if (!res || typeof res !== 'object') return
    // ★ 2026-11-30: 服务端**配置**的口数就是接线事实, 跟 led_anim 在不在跑无关.
    //
    //   踩过的坑: matrix_server 一重启, chain 就是 0, 这里的 panelConfigured
    //   判不出来, 于是拿自己猜的口数 init -> 服务端重启 led_anim 成错的几何
    //   -> 右边 4 块黑 (用户报的「突然暗一下」) + 闪一下. 现在只要服务端报了
    //   configured.parallel 就照它来.
    const cfg = res.configured
    const cfgParallel = Number(cfg?.parallel)
    if (Number.isFinite(cfgParallel) && cfgParallel >= 1 && cfgParallel <= MAX_PORTS) {
      this.ports = clampPorts(cfgParallel)
      this.panelConfigured = true
    }
    const chain = Number(res.chain)
    if (Number.isFinite(chain) && chain > 0) this.panelConfigured = true
    // 还在跑 (led_anim 活着) 也说明配过 —— chain 一定是 > 0.
    if (res.running === true) this.panelConfigured = true
    if (!this.panelConfigured) return
    const p = Number(res.parallel)
    if (Number.isFinite(p) && p >= 1 && p <= MAX_PORTS) {
      if (p !== this.ports) {
        // 面板的口数跟这边设置的不一样 —— 照面板的来 (改面板要重启 led_anim).
        // 这行是给人看的: 说明「设置里的口数」跟「面板现在的样子」对不上,
        // 多半是另一个客户端 (别的标签页/没登录的页面) 配过面板.
        console.warn(
          `[screen] 面板现在是 ${p} 个口, 这边设置的是 ${this.ports} 个 —— ` +
            `照面板的来 (不改面板, 免得闪一下). 在「点阵屏设置」里改口数可以强制换.`,
        )
      }
      this.ports = p
    }
    // 屏号也一样 —— 屏数决定链长 (每条链串几块), 换了链长 led_anim 也要重启.
    const list = Array.isArray(res.screens) ? res.screens.map(Number) : []
    if (list.length > 0 && list.every((n) => Number.isInteger(n) && n >= 1 && n <= 4)) {
      if (list.join(',') !== this.screens.join(',')) {
        console.warn(
          `[screen] 面板现在渲染的是 ${list.join('/')} 号屏, 这边设置的是 ` +
            `${this.screens.join('/')} 号 —— 照面板的来 (改面板要重启 led_anim).`,
        )
      }
      this.screens = [...list]
    }
    // 亮度也照面板的 —— 两个客户端各带各的亮度, 谁后连上谁改面板的亮度,
    // 面板就会一亮一暗 (这正是用户说的「亮度会减少」).
    // ★ 注意: 照搬之后**自己也别再改** —— 滑块动了会走 matrix.brightness
    //   (那是「显示属性」, 谁都能改), 跟 init 是两回事.
    const b = Number(res.brightness)
    if (Number.isFinite(b) && b >= 1 && b <= 100) this.brightness = clampBrightness(b)
  }

  private sendInit() {
    const screens = this.screens
    // init 可能会重启 led_anim (菊花链长度变了 -> 屏被清空) —— 下一帧必须
    // 无条件重发, 不能因为「内容跟上一帧一样」被跳过, 否则屏就一直黑着.
    this.lastFrame = null
    this.lastSentAt = 0
    this.initId = this.send({
      op: 'matrix.init',
      args: {
        // ★ 2026-11-23: 帧宽 = **一个口**的链长, 帧高 = 口数条带.
        //   (hzeller 画布 = cols*chain 宽 x rows*parallel 高, 帧得跟它一模一样,
        //    不然 led_anim 的 "stretch" 只会把多出来的部分丢掉.)
        width: frameWidth(screens.length, this.ports),
        height: frameHeight(this.ports),
        screens,
        // 用了几个 HUB75 口 —— 树莓派那边据此算每条链多长 (--led-parallel).
        parallel: this.ports,
        // 亮度跟着 init 走 —— 重连/刷新页面之后设置不会丢.
        // ★ 面板配过的时候, 这个值已经从 status 里照搬过来了 (= 面板自己的亮度),
        //   所以带上去等于「没改」—— 两个客户端不会互相把亮度抢来抢去
        //   (用户说的「亮度会减少」). 真要改亮度用 matrix.brightness (滑块那条路).
        brightness: this.brightness,
        // ★ 整体旋转 180° 是**纯前端**的 (extract 里镜像), 树莓派用不上.
        //   还是带上: 服务端会把它打进 journal —— 排查「位置不对」时,
        //   第一件想知道的就是「当时转没转 180°」.
        //   左右方向**不在这里** —— 那是接线的事, 树莓派那边配 MATRIX_CHAIN_REV.
        rotate180: this.rotate180,
      },
    })
  }

  // ---- 推帧 ----

  private startLoop() {
    this.stopLoop()
    this.nextSendAt = 0
    // 新连接 / 重连: 设备那头是空的 → 下一帧必须真发 (不能因为「跟上一帧
    // 一样」被跳过), 否则重连之后屏幕会一直停在上次的内容上.
    this.lastFrame = null
    this.lastSentAt = 0
    const tick = () => {
      const ws = this.ws
      if (this.stopped || !ws || ws.readyState !== WebSocket.OPEN) return
      this.raf = requestAnimationFrame(tick)
      const now = performance.now()
      const interval = 1000 / Math.max(1, this.fps)
      // 用「截止时间」推进, 别用「距上次发送多久」——
      // 后者会把发送时刻钉死在 rAF 网格上: 掉一个 rAF 就变成 50ms 一帧,
      // 音符走两步才动一下, 看起来就是一顿一顿地抖.
      if (this.nextSendAt === 0) this.nextSendAt = now
      if (now < this.nextSendAt) return
      this.nextSendAt += interval
      // 落后太多 (标签页挂起过/主线程卡过) 就重新对表, 别攒出一串补发.
      if (this.nextSendAt < now - interval) this.nextSendAt = now
      // ★ 休眠: 睡着的时候一帧都不推 (树莓派那边 led_anim 已经停了).
      if (this.sleepTimer.isAsleep()) return
      // 空闲到点了 -> 熄屏. 自检模式除外 (查坏点的时候熄了屏没法查).
      if (this.testMode === 'off' && this.sleepTimer.due(now)) {
        this.goToSleep()
        return
      }
      this.sendFrame()
    }
    this.raf = requestAnimationFrame(tick)
  }

  private stopLoop() {
    if (this.raf) {
      cancelAnimationFrame(this.raf)
      this.raf = 0
    }
  }

  private sendFrame() {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    const now = performance.now()
    let frame: Uint8Array
    if (this.testMode === 'solid') {
      // 自检: 整条链涂成同一个颜色 —— 哪块屏不亮 = 没接上, 哪个点不亮 = 坏了.
      const idx = testPatternIndex(now - this.testStartedAt)
      frame = solidFrame(
        frameWidth(this.screens.length, this.ports),
        frameHeight(this.ports),
        TEST_PATTERN_COLORS[idx],
      )
    } else if (this.testMode === 'perScreen') {
      // 自检: 每块屏一个固定颜色 —— 看面板上哪块是几号屏 (接线顺序对不对).
      frame = this.renderer.extractPerScreen(this.screens, this.ports, this.panelUpsideDown, this.rotate180)
    } else if (this.testMode === 'colorTest') {
      // 自检: 配色样例 (左白/左黑/右白/右黑/弹对) —— 照着面板调颜色.
      frame = this.renderer.extractColorTest(this.screens, this.ports, this.panelUpsideDown, this.rotate180)
    } else {
      try {
        this.renderer.render(this.opts.getSource())
        frame = this.renderer.extract(this.screens, this.ports, this.panelUpsideDown, this.rotate180)
      } catch (e) {
        console.warn('[screen] 推帧失败:', e)
        return
      }
    }
    // 自检模式**不走「画面没变就跳过」**那条 —— 自检的画面本来就不变,
    // 跳过的话就是每 500ms 才补一帧, 屏看着是「一卡一卡」的, 反而没法判断
    // 到底是硬件闪还是软件闪. 自检时按正常帧率一直推, 画面稳 = 硬件没问题.
    const gateFrame = this.testMode === 'off' ? this.lastFrame : null
    if (!shouldSendFrame(gateFrame, this.lastSentAt, now, frame, ws.bufferedAmount)) {
      // 分开记账: 「缓冲满」和「画面没变」是两种完全不同的问题.
      if (ws.bufferedAmount > frame.length) this.droppedFrames++
      else this.skippedFrames++
      return
    }
    try {
      ws.send(frame)
    } catch (e) {
      console.warn('[screen] ws.send 失败:', e)
      return
    }
    // ★ 只在真的发出去之后才更新「上一帧」—— 发送抛异常时不能把它记成已发,
    //   否则这段画面就再也补不上了.
    this.lastFrame = frame
    this.lastSentAt = now
  }
}
