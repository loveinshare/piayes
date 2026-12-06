// Zustand UI 状态
// 引擎内部状态（playingNotes / hitNotes / lateNotes）走 Player class field，不进 store
// 避免 60fps setState 触发整树重渲染

import { create } from 'zustand'
import { useAuth } from './auth'
import type { Song, Hand, KeyLabelMode, IgnoreMarkStyle, TimeoutHintStyle, ViewMode } from './types'
import { inferHands } from './parser/inferHands'
import {
  fetchServerProfile,
  localProfile,
  saveLocalProfile,
  schedulePushProfile,
  MAX_SEGMENT_NAME,
  type PracticeSegment,
  type SongSettings,
} from './scoreProfile'
import { noteHand, resolveHand } from './hand'
import { setAbPoint as computeAbPoint } from './engine/abSegment'
import {
  KEYBOARD_H,
  KEYBOARD_H_MAX,
  NOTE_SCALE_MAX,
  NOTE_SCALE_MIN,
  NOTE_DIM_DEFAULT,
  NOTE_DIM_MAX,
  NOTE_DIM_MIN,
  DEFAULT_SCREEN_COLORS,
  SCREEN_DEFAULT_HOST,
  sanitizeScreenColors,
  type LedScreenColors,
  type ScreenTestMode,
} from './led/screen/screenConfig'
import { clampSleepMinutes, SLEEP_DEFAULT_MINUTES } from './led/screen/sleepTimer'
import type { ScreenRouteKind } from './led/screen/screenRoute'

// 手别判定搬到 ./hand 了 (当年是为了断开 store → LedController → dualStrip → store
// 的循环依赖), 这里原样再导出 —— 外部的 import 路径不变.
export { noteHand, resolveHand }

/**
 * 忽略列表 → Set (带缓存).
 *
 * 画布每帧都要查「这个音被忽略了吗」—— 每帧 new Set 会一直制造垃圾,
 * 所以按数组引用缓存 (store 换曲子/改标记时会给新数组, 缓存自然失效).
 */
let _ignoredSetCache: { list: number[]; set: Set<number> } | null = null
export function ignoredNoteSet(list: number[]): Set<number> {
  if (_ignoredSetCache && _ignoredSetCache.list === list) return _ignoredSetCache.set
  const set = new Set(list)
  _ignoredSetCache = { list, set }
  return set
}

/**
 * 4 种 mode:
 * - 'playback'    钢琴播放整曲 (电钢走 MIDI Out), 不打分不冻结
 * - 'both'        双手练
 * - 'right'       只练右手 → 左手自动伴奏走 MIDI Out
 * - 'left'        只练左手 → 右手自动伴奏走 MIDI Out
 */
export type PracticeHand = 'playback' | 'both' | 'right' | 'left'


/** 点阵屏帧率 —— 夹到 5..60 (再高带宽也吃不住, 再低会看出卡顿). */
function clampScreenFps(n: number): number {
  if (!Number.isFinite(n)) return 30
  return Math.max(5, Math.min(60, Math.round(n)))
}

/** 点阵屏亮度 —— 1..100 (0 会让屏全黑, 等于关掉, 所以留 1 起步). */
function clampScreenBrightness(n: number): number {
  if (!Number.isFinite(n)) return 60
  return Math.max(1, Math.min(100, Math.round(n)))
}

/** 琴键区高度 (行) —— 0 = 关闭, 最多 KEYBOARD_H_MAX. */
function clampKeyboardH(n: number): number {
  if (!Number.isFinite(n)) return KEYBOARD_H
  return Math.max(0, Math.min(KEYBOARD_H_MAX, Math.round(n)))
}

/** 音符方块大小比例 —— 0.5x .. 2x. */
function clampNoteScale(n: number): number {
  if (!Number.isFinite(n)) return 1
  return Math.max(NOTE_SCALE_MIN, Math.min(NOTE_SCALE_MAX, Math.round(n * 100) / 100))
}

/** 未来音亮度 —— 0% .. 100% (100 = 不衰减). */
function clampNoteDim(n: number): number {
  if (!Number.isFinite(n)) return NOTE_DIM_DEFAULT
  return Math.max(NOTE_DIM_MIN, Math.min(NOTE_DIM_MAX, Math.round(n)))
}

/**
 * 当前曲目是从哪儿来的.
 *
 * 编辑器「保存到乐库」要靠它判断:
 *  - scope='public' 且带 itemId → 覆盖公共乐库里那一条 (管理员)
 *  - scope='mine'  → 存自己的私有库
 *  - null (本地拖进来的文件) → 没有出处, 只能当新曲子存
 */
export interface LibrarySource {
  /** 乐库条目 id (公共乐库 = manifest 里的 id; 我的谱子 = `u-<scoreId>`) */
  id: string
  /** 公共乐库的分组 id (我的谱子没有分组, 空串) */
  groupId: string
  scope: 'public' | 'mine'
  /** 服务端路径 (公共乐库 = manifest 里的 file; 我的谱子 = /api/scores/:id/file) */
  file: string
  /** 「我的谱子」的服务端记录 id (删除/覆盖用) */
  scoreId?: number
  title: string
}

interface UIState {
  song: Song | null
  /** 当前曲目的出处 (见 LibrarySource). 从本地文件加载时是 null. */
  librarySource: LibrarySource | null
  /**
   * 当前曲目的 profile 键 —— 「这一首曲子」的标识 (跟用户绑定的那份数据).
   *
   * 乐库曲目: 'public:<id>' / 'mine:<id>'; 本地文件: 'file:<名字>:<字节数>'.
   * 跟曲子的忽略列表一一对应 (见 scoreProfile.ts).
   */
  songProfileKey: string | null
  /**
   * 当前曲目**记着的练习参数** (这一首 profile 里存的那份).
   *
   * 2026-11-30 用户要求: 每首曲子记住自己那套 (播放/左手/右手、等弹对再走、
   * 抢先、速度、移调、容差), 打开就恢复 —— 换曲时互不串味.
   */
  songSettings: SongSettings
  /**
   * 当前曲目里被用户标成「忽略」的音符下标 (song.notes 的下标).
   *
   * 跟弹判定时这些音**完全不算数**: 不等它弹、漏了不算漏、弹错不算错,
   * 弹对了也不进成绩 (只让音条变色). 用途: 连续快音 / 和弦里弹不到的那个 /
   * 滑音 —— 这些音人手跟不上, 标了就不扣分.
   */
  ignoredNotes: number[]
  /**
   * 乐库列表刷新计数 —— 存完 (公共/私有) 自增, 乐库面板看到变了就重新拉列表.
   *
   * 以前存完没人通知乐库面板, 面板手里还是旧 manifest → 存了也看不见.
   */
  libraryVersion: number
  /** 刷新后要展开/定位的条目 id (刚存的那一条). */
  libraryFocusId: string | null
  hand: PracticeHand
  /**
   * 手别判定方式 (spec P2-6):
   *  - 'auto'  —— 启发式 (声部聚类 / track 比较), 单 track 曲子是**猜**的
   *  - 'pitch' —— 用户手动指定"按音高切分"
   * 猜错了可以在设置里改 —— 改完立刻重算当前曲子的 note.hand.
   */
  handInferMode: 'auto' | 'pitch'
  /**
   * 手别重算版本号 —— note.hand 是就地改的 (Player 持有同一个 song 引用),
   * 所以靠这个计数器让 UI (LED 上色 / 提示) 重新计算.
   */
  handInferVersion: number
  /**
   * Wait 模式开关 — 直接对应 UI 勾选状态.
   * effectiveWait = wait && hand !== 'playback'. 老 LS 字段兼容.
   * 默认 ON, 用户取消勾选 = 不冻结 (体验练).
   */
  wait: boolean
  /**
   * 抢先模式 (Lead mode) 开关 — 直接对应 UI 勾选状态.
   *
   * 抢先 = Wait + 「弹对了才推进」: 播放头**冻**在现在该弹的那一组音上,
   * 弹对了才解冻, 按 1× 走到下一个待弹组再冻上; 提前按不报错, 灯一直亮到弹对.
   *
   * 依赖 wait —— Wait 关掉时抢先自动失效 (见 effectiveLead).
   */
  leadNext: boolean
  /**
   * 老的 waitMs 字段保留 — PlayAlong 不再使用 (冻结是二值),
   * 但 LS 里可能保存, 不要破坏老用户的设置.
   */
  waitMs: number
  /**
   * 跟弹判定窗口 (ms) —— 「按早/按晚多少还算命中」.
   * - 用户**没填过** → 按乐曲速度自动缩放 (规格 P1-5):
   *   hit = min(toleranceMs, clamp(一拍 * 50%, 150, 300)) —— 120bpm → 250ms.
   * - 用户**填过** (见 `toleranceCustom`) → 填的那个数**就是**窗口本身.
   * - 用户提前按 (early): 文件 NoteOn 到达时 dt < 窗口 → early hit
   * - 用户晚按 (late rescue): fileNoteOn 后窗口内补弹 → late hit
   * - 超出窗口不算 hit, 走 recent-only / wrong
   * 默认 300ms (同 sightread 的 GOOD_RANGE), 范围 100-2000.
   *
   * ★ 2026-11-06: 上限从 500 放宽到 2000 —— 500ms 对「跟着耳钢琴/慢练」
   *   太紧 (一首慢板本来就弹不准), 用户明确要求容差最大能到 2000ms.
   *   同时改了口径: 以前这个数只是「上限」(永远被曲速缩放夹在 300ms 以内),
   *   调到 300 以上等于没调 —— 现在用户填过的数**直接生效**.
   */
  toleranceMs: number
  /**
   * 用户自己填过容差吗 —— 见上面 `toleranceMs` 的两种口径.
   * 旧 prefs 里没这个字段 → false → 保持原来的「按曲速缩放」行为.
   */
  toleranceCustom: boolean
  /** 播放时是否走 3-2-1-GO 倒计时 */
  useCountdown: boolean
  /**
   * 输出延迟补偿 (spec P1-3).
   *
   * latencyAuto = true → 用 AudioContext 检测到的输出延迟 (蓝牙耳机 100~200ms);
   * 否则用 latencyOffsetMs 手动值.
   *
   * 默认 0 = 视觉对齐 —— practice 模式下被判定的那只手**不发声**, 用户是照着
   * 下落音符/乐谱弹的, 画面在 song 域没有延迟. 习惯"听伴奏对齐"的用户才需要开.
   */
  latencyAuto: boolean
  latencyOffsetMs: number
  /**
   * 检测到的输出延迟 (ms) —— 由 Player 每帧从 AudioContext 采样 (spec P1-3).
   * 只在数值变化时才 set, 所以不会引起额外重渲染.
   */
  outputLatencyMs: number
  metronome: boolean
  volume: number
  transpose: number
  /**
   * AB 段的 A 点 (秒) —— 练一段用 (用户 2026-12-03 要求).
   *
   * A / B 是**两个独立的点** (不是一次设好的一个区间):
   * 进度条上右键可以先设 A, 过一会儿再设 B; 旗子能拖能挪, 一格 = 一小节.
   * 规则见 src/engine/abSegment.ts (A / B 各自独立, 循环区间取 [min, max];
   * 设 B 没 A 时 A 落在曲头).
   */
  abA: number | null
  /** AB 段的 B 点 (秒). */
  abB: number | null
  /** 这段已经循环了几遍 (回卷一次 +1) —— 练一段时最想知道「过了几遍」. */
  abLoops: number
  /**
   * 这一首记着的**练习段落** (用户 2026-12-03: 「存成练习段落, 可以自定义名称,
   * 存在个人乐曲 profile 里」).
   *
   * 每段 = { id, name, a, b } —— name 是用户起的, a / b 是这一段的两端 (秒).
   * 存在这一首的 profile 里 (本地那份 + 账号那份) —— 换设备登录同一账号跟着走.
   */
  songSegments: PracticeSegment[]
  countdown: number | null
  isPlaying: boolean
  /**
   * 曲子是不是已经**放完了** (播到最后一个音的末尾, 播放器自己停了).
   *
   * 用途 (2026-11-20 用户要求): 放完以后再按播放键 = 从头开始, 而不是
   * 在结尾处按一下什么也不发生.
   *
   * 为什么不让 UI 自己算 (拿 currentTime 跟曲子末尾比): 播放头是连续推进的,
   * 什么时候"放完"只有播放器知道 —— 它是在最后一个音的余音走完的那一刻
   * 停下来的. UI 拿量化过的 currentTime 去猜会有几十到几百毫秒的偏差.
   */
  songEnded: boolean
  currentTime: number
  speed: number
  /**
   * 「还没归属的速度」—— 用户**没加载曲子**时设的那一档.
   *
   * ★ 2026-12-03 用户报: 「曲子的速率没有记录到每首的 profile 里面」.
   *   速度是**每首自己的**, 所以「先设速度再开曲子」不能白设 ——
   *   打开第一首曲子时, 这一档归给它, 并记进它的 profile (见 adoptUnassignedSpeed).
   *   归完就没了 (null) —— 免得后面的曲子都白捡这一档.
   */
  speedUnassigned: number | null
  midiOutputId: string | null
  /** 用户选的输出设备名 (仅用于文案) */
  midiOutputName: string | null
  /**
   * 输出端口**运行时**是否真的连着.
   * 与 midiOutputId (用户的选择) 是两个概念 —— 设备被拔掉时 id 还在,
   * 但 connected 变 false, 状态栏据此变红 (spec P1-12).
   */
  midiOutputConnected: boolean
  inputSource: 'keyboard' | 'midi'
  midiInputId: string | null
  hits: number
  misses: number
  perfects: number
  goods: number
  errors: number
  streak: number
  maxStreak: number
  /** 最近一次错按 (Wrong) — Fallback render toast 用, 1.5s 后 UI 自隐. */
  lastWrongMidi: number | null
  lastWrongAt: number
  /** Wait 模式正在冻结 → 等你弹对. StatusBar 显示标识用. */
  frozenWaiting: boolean
  /**
   * 虚拟键盘上的音名标号模式 (用户 2026-10-30: "D3 之类的标号, 我不认识").
   *  - 'off' 不标
   *  - 'c'   只标每个八度的 C
   *  - 'all' 全标 (默认)
   */
  keyLabels: KeyLabelMode
  /** 主视图: 音符下落 还是 五线谱 (用户 2026-12-06 要求加切换). */
  viewMode: ViewMode

  /**
   * 被标成「忽略」的音, 画面上怎么画 (用户 2026-12-01 要求).
   *
   * 老样子是「音条上盖一层斜线, 只盖上 1/4 段」; 用户可以改成 1/2 / 整条,
   * 或者改成「虚框无实体」(音条不填色, 只画一圈虚线框).
   */
  ignoreMarkStyle: IgnoreMarkStyle

  /**
   * 「超时提示」的样式 (用户 2026-12-02 要求).
   *
   * 一个音到了该弹的时刻, 超过 1 秒还没弹对 → 开始提示, 一秒两次.
   * 效果**屏幕和点阵屏同步** (同一份相位, 两边一起闪).
   *
   *  - 'off'       不提示
   *  - 'fade'      渐变闪烁 (亮度平滑来回)
   *  - 'highlight' 高亮 (亮度硬切)
   */
  timeoutHintStyle: TimeoutHintStyle
  /**
   * 提示的峰值亮度 (1..3) —— **以普通亮度为基准**.
   * 1 = 跟普通音条一样亮, 2 = 两倍, 3 = 三倍.
   */
  timeoutHintBrightness: number
  /**
   * 网页运行时尽量不让屏幕休眠 (Screen Wake Lock API).
   *
   * 「尽量」= best effort: 浏览器不支持 / 被拒绝 / 切到后台时锁会丢,
   * 只能尽量续. 详见 src/util/wakeLock.ts.
   */
  keepScreenAwake: boolean
  /** 屏幕常亮当前是否真的拿到了锁 (运行时状态, 不存盘). */
  screenAwakeLocked: boolean
  /** 浏览器支不支持 Wake Lock (不支持时练习条上的开关置灰). */
  wakeLockSupported: boolean

  /* ── LED 点阵屏 (HUB75 面板, 走树莓派的 matrix_server) ────────────── */

  /** 点阵屏是否启用 */
  ledScreenEnabled: boolean
  /** 点阵屏设备地址 (树莓派, 端口 8081) */
  ledScreenHost: string
  /**
   * 点阵屏的设备令牌 (树莓派 /opt/bt-gpio/led_token 那份).
   *
   * 灯带归档前跟灯带共用一个 ledToken 字段 —— 现在点阵屏自己一份.
   * 老用户没存过 → 见 prefsState: 沿用老的 ledToken.
   */
  ledScreenToken: string
  /** 点阵屏帧率 (fps) —— 30 是默认 (24KB/帧, 局域网够用). */
  ledScreenFps: number
  /**
   * 点阵屏亮度 (0..100).
   *
   * 跟灯带的 `ledBrightness` (0..1) 是两回事: 面板是整屏图像, 亮度由树莓派
   * 按帧缩放 (matrix.brightness), 改它**不会重连**、也不会闪黑.
   * 默认 60 —— 实测 100% + 大面积白色会把 Pi 的 5V 拖塌 (欠压 = 随机像素).
   */
  ledScreenBrightness: number
  /**
   * 点阵屏底部琴键区高度 (行, 0 = 关闭).
   *
   * 关掉的话音符区就是整屏 64 行 —— 音符落到底边, 没有键面当参照.
   */
  ledScreenKeyboardH: number
  /** 点阵屏音符方块大小比例 (1 = 当前大小, 0.5 .. 2). */
  ledScreenNoteScale: number
  /**
   * 点阵屏「未来音」的亮度 (0..100 %).
   *
   * 还没到的音 (还在往下落的) 按这个比例变暗, 正在播的音是全亮 ——
   * 一眼就能看出「现在该弹哪个」. 100 = 全都一样亮.
   */
  ledScreenNoteDim: number
  /**
   * 点阵屏空闲多久熄屏 (分钟, 0 = 不熄屏).
   *
   * ★ 2026-11-25 用户要求: 「给屏幕增加一个休眠模式」—— 人不在的时候
   *   面板别一直亮着. 默认 5 分钟; 收到音符 (弹琴 / 放曲子) 立刻点亮.
   */
  ledScreenSleepMinutes: number
  /**
   * 点阵屏画面**整体旋转 180°** (面板整块转 180° 装时开).
   *
   * ★ 2026-11-28 用户要求: 把原来的「上下翻转」换成这个.
   *   面板是**倒装**的 (行 0 在物理下边) —— 那是接线的事实, 写死在代码里
   *   (screenConfig 的 PANEL_UPSIDE_DOWN), 设置里不再给开关.
   *   左右方向前端也不管 (2026-11-24): 链的进线在哪边是接线的事, 由树莓派
   *   按接线配 `MATRIX_CHAIN_REV` 处理.
   */
  ledScreenRotate180: boolean
  /**
   * 点阵屏配色 (左手 / 右手 / 命中 / 左黑键 / 右黑键).
   *
   * 默认: 左蓝右红、弹对变绿、左黑键品红、右黑键粉色.
   * 用户可以在点阵屏设置里逐个改.
   */
  ledScreenColors: LedScreenColors
  /**
   * 点阵屏自检模式 —— 全屏纯色轮播 (红/绿/蓝/白, 每 4 秒一个), 用来查坏点.
   *
   * ★ 2026-11-16 用户要求: 手上四块屏挨个查有没有坏点.
   *   开了之后曲子画面会被盖住 —— 查完记得关.
   *   **不存盘**: 这是临时开关, 刷新页面就该回到正常画面.
   */
  ledScreenTestMode: ScreenTestMode
  /** 运行时连接状态 (断连 -> false) */
  ledScreenConnected: boolean
  /** 运行时: 面板是不是正睡着 (空闲熄屏了) */
  ledScreenAsleep: boolean
  /** 运行时错误信息 */
  ledScreenError: string | null
  /**
   * 点阵屏「直连优先」—— https 页面下先直连树莓派, 连不上自动退到公网中转.
   *
   * ★ 2026-11-27: 直连比公网中转快一个数量级 (实测握手 23ms vs 462ms),
   *   代价是 Chrome 会弹一次「允许访问本地网络」. 失败会自动回退, 所以默认开.
   */
  ledScreenDirect: boolean
  /** 运行时: 现在走的是哪条路 ('direct' 直连 / 'proxy' 公网中转 / null 还没连) */
  ledScreenRoute: ScreenRouteKind | null
  /** 最近弹过的曲目 (最多 5, library kind only). 启动时优先加载 [0] 静默恢复. */
  lastPlayedList: LastPlayed[]
  /** 收藏夹 (用户收藏的曲目). 见 Favourite. */
  favorites: Favourite[]

  setSong: (s: Song | null) => void
  /** 记下当前曲目的出处 (从乐库加载时记, 从本地文件加载时清空) */
  setLibrarySource: (s: LibrarySource | null) => void
  /**
   * 切到另一首曲子的 profile —— 顺带把这份 profile 的忽略列表和练习参数读出来.
   *
   * key = null (没有出处) → 清空.
   */
  setSongProfileKey: (key: string | null) => void
  /**
   * 改当前曲子的**练习参数** —— 记进这一首的 profile (本地 + 账号).
   *
   * 没加载曲子 (没有 profile 键) → 不记 (也不留痕).
   */
  updateSongSettings: (patch: Partial<SongSettings>) => void
  /** 整份替换「忽略的音」列表 (存本地 + 推账号) */
  setIgnoredNotes: (list: number[]) => void
  /** 标记 / 取消标记一个音 */
  toggleIgnoredNote: (index: number) => void
  /** 清空本曲全部忽略 */
  clearIgnoredNotes: () => void
  /**
   * 乐库变了 (存完 / 删完) —— 让乐库面板重新拉列表.
   * focusId: 刚存的那一条 (面板会展开它所在的分组).
   */
  bumpLibrary: (focusId?: string) => void
  /** 改手别判定方式 —— 立刻重算当前曲子的 note.hand (spec P2-6) */
  setHandInferMode: (m: 'auto' | 'pitch') => void
  setHand: (h: PracticeHand) => void
  setWait: (b: boolean) => void
  /** UI 切 toggle 时调用, 同时存 LS. */
  setWaitUserOverride: (b: boolean) => void
  /** 抢先模式开关 (提示现在该弹哪个 + 允许抢拍), 同时存 LS. */
  setLeadUserOverride: (b: boolean) => void
  setWaitMs: (n: number) => void
  /** 容差: 100-2000 ms, clamp, 写 LS (同时标记「用户填过」→ 填的值直接当判定窗口) */
  setToleranceMsPersistent: (n: number) => void
  setUseCountdown: (b: boolean) => void
  setLatencyAuto: (b: boolean) => void
  setLatencyOffsetMs: (n: number) => void
  setOutputLatencyMs: (n: number) => void
  setMetronome: (b: boolean) => void
  setVolume: (n: number) => void
  setTranspose: (n: number) => void
  /** 设 AB 段的 A 点或 B 点 (which='a'|'b') —— 规则见 engine/abSegment.ts. */
  setAbPoint: (which: 'a' | 'b', t: number) => void
  /** 清掉 AB 段 (两个点 + 遍数). */
  clearAb: () => void
  /** 循环回卷了一次 —— 遍数 +1. */
  bumpAbLoops: () => void
  /**
   * 把当前的 AB 段存成一条**练习段落** (记进这一首的 profile).
   *
   * name 是用户自己起的; 同名的段落**覆盖** (不重复堆一份).
   * A / B 还没都设 → 什么都不做.
   */
  saveSegment: (name: string) => void
  /** 删掉一条练习段落 (从这一首的 profile 里也删掉). */
  deleteSegment: (id: string) => void
  /** 载入一条练习段落 → 设 A / B (循环立刻开始用这一段). */
  applySegment: (id: string) => void
  setCountdown: (n: number | null) => void
  setIsPlaying: (b: boolean) => void
  setSongEnded: (b: boolean) => void
  setCurrentTime: (t: number) => void
  setSpeed: (n: number) => void
  setMidiOutputId: (id: string | null) => void
  setMidiOutputName: (name: string | null) => void
  /** 运行时连接状态 (断连 → false, 连接成功 → true) */
  setMidiOutputConnected: (b: boolean) => void
  setInputSource: (s: 'keyboard' | 'midi') => void
  setMidiInputId: (id: string | null) => void
  setHandPersistent: (h: PracticeHand) => void
  setWaitMsPersistent: (n: number) => void
  setUseCountdownPersistent: (b: boolean) => void
  setMetronomePersistent: (b: boolean) => void
  setVolumePersistent: (n: number) => void
  setTransposePersistent: (n: number) => void
  /** 虚拟键盘音名标号模式 (不标 / 只标C / 全标). */
  setKeyLabels: (m: KeyLabelMode) => void
  /** 切主视图: 音符下落 <-> 五线谱 (用户 2026-12-06 要求). */
  setViewMode: (m: ViewMode) => void
  /** 「忽略」记号的样式 (1/4 / 1/2 / 整条 / 虚框无实体). */
  setIgnoreMarkStyle: (m: IgnoreMarkStyle) => void
  /** 「超时提示」的样式 (关 / 渐变闪烁 / 高亮). */
  setTimeoutHintStyle: (s: TimeoutHintStyle) => void
  /** 「超时提示」的峰值亮度 (1..3, 以普通亮度为基准). */
  setTimeoutHintBrightness: (n: number) => void
  /** 网页运行时尽量不让屏幕休眠. */
  setKeepScreenAwake: (b: boolean) => void
  /** 屏幕常亮当前是否真的拿到了锁 (运行时状态). */
  setScreenAwakeLocked: (b: boolean) => void
  /** 浏览器支不支持 Wake Lock (运行时状态). */
  setWakeLockSupported: (b: boolean) => void
  /** 点阵屏开关. */
  setLedScreenEnabled: (b: boolean) => void
  /** 点阵屏设备地址. */
  setLedScreenHost: (s: string) => void
  /** 点阵屏设备令牌. */
  setLedScreenToken: (s: string) => void
  /** 点阵屏帧率. */
  setLedScreenFps: (n: number) => void
  /** 点阵屏亮度 (0..100). */
  setLedScreenBrightness: (n: number) => void
  /** 设置琴键区高度 (行, 0 = 关闭) */
  setLedScreenKeyboardH: (n: number) => void
  /** 设置音符方块大小比例 */
  setLedScreenNoteScale: (n: number) => void
  /** 设置「未来音」的亮度 (0..100 %) */
  setLedScreenNoteDim: (n: number) => void
  /** 设置空闲多久熄屏 (分钟, 0 = 不熄屏) */
  setLedScreenSleepMinutes: (n: number) => void
  /** 设置画面整体旋转 180° (面板整块转 180° 装时开) */
  setLedScreenRotate180: (b: boolean) => void
  /** 改点阵屏配色 (只改传进来的那几个颜色) */
  setLedScreenColors: (c: Partial<LedScreenColors>) => void
  /** 点阵屏自检模式 (全屏纯色轮播, 查坏点用). 不持久化. */
  setLedScreenTestMode: (m: ScreenTestMode) => void
  /** 设置「直连优先」. */
  setLedScreenDirect: (b: boolean) => void
  /** 设置当前走的是哪条路 (运行时状态, 不持久化). */
  setLedScreenRoute: (r: ScreenRouteKind | null) => void
  /** 点阵屏连接状态 (运行时, 不持久化). */
  setLedScreenConnected: (b: boolean) => void
  /** 点阵屏是不是正睡着 (运行时, 不持久化) —— 界面上显示「已休眠」. */
  setLedScreenAsleep: (b: boolean) => void
  /** 点阵屏错误信息 (运行时, 不持久化). */
  setLedScreenError: (s: string | null) => void
  /** 加一个新最近弹过的 (library kind only). 自动去重 + 移到头部 + cap 5. file kind 忽略. */
  addLastPlayed: (lp: LastPlayed) => void
  /** 清空最近列表 (e.g. 用户主动清除) */
  clearLastPlayed: () => void
  /** 收藏 / 取消收藏 (按 scope+id 去重). 存 LS + 账号那份 prefs. */
  toggleFavorite: (f: Omit<Favourite, 'at'>) => void
  addHit: () => void
  addMiss: () => void
  addPerfect: () => void
  addGood: () => void
  addError: () => void
  bumpStreak: () => void
  resetStreak: () => void
  resetScore: () => void
  setLastWrong: (midi: number | null) => void
  setFrozenWaiting: (b: boolean) => void
}

/** localStorage 持久化 MIDI Out / MIDI In 选择 + hand / volume / transpose / wait
 *  key: 'piayes.prefs.v1'
 *
 *  老版本用的是 'piano-follow.prefs.v1' —— 读的时候两个都试 (新的优先),
 *  写只写新的. 这样改名不会让老用户丢配置.
 */
const LS_KEY = 'piayes.prefs.v1'
const LS_KEY_LEGACY = 'piano-follow.prefs.v1'

export interface PersistedPrefs {
  hand: PracticeHand
  volume: number
  transpose: number
  /** 历史字段: 如果老用户存了显式偏好, 启动时尊重; 新用户没存过 → 默认 ON for practice */
  wait?: boolean
  waitMs?: number
  /** 抢先模式 (提示现在该弹哪个 + 允许抢拍). 没存 → 默认关. */
  leadNext?: boolean
  /** 跟弹容差 ms. 没存 → 默认 300. */
  toleranceMs?: number
  /**
   * 用户**自己填过**容差吗 (2026-11-06).
   *
   * false = 没用过 → 判定窗口按乐曲速度自动缩放 (规格 P1-5: 120bpm → 250ms).
   * true  = 填过 → **填的那个数就是判定窗口本身** (想多宽松就多宽松).
   */
  toleranceCustom?: boolean
  /** 输出延迟补偿: 自动检测 / 手动值 (spec P1-3) */
  latencyAuto?: boolean
  latencyOffsetMs?: number
  useCountdown: boolean
  metronome: boolean
  midiOutputName: string | null
  midiInputName: string | null
  keyLabels?: KeyLabelMode
  /**
   * 主视图模式 (2026-12-06): 'flow' = 音符下落 (默认), 'staff' = 五线谱.
   *
   * 存 prefs 里 —— 换设备也跟着走 (这是个显示偏好, 不是设备相关的).
   */
  viewMode?: ViewMode
  /** 「忽略」记号样式. 没存 → 1/4 (老样子). */
  ignoreMarkStyle?: IgnoreMarkStyle
  /** 「超时提示」样式. 没存 → 渐变闪烁 (用户 2026-12-02: 默认开). */
  timeoutHintStyle?: TimeoutHintStyle
  /** 「超时提示」峰值亮度. 没存 → 2 (普通亮度的两倍). */
  timeoutHintBrightness?: number
  /** 尽量不让屏幕休眠. 没存 → 开. */
  keepScreenAwake?: boolean
  /** 点阵屏开关. 没存 → 关. */
  ledScreenEnabled?: boolean
  /** 点阵屏设备地址 (树莓派, 端口 8081). 没存 → 树莓派默认地址. */
  ledScreenHost?: string
  /** 点阵屏设备令牌. 没存 → 沿用老 prefs 里的 ledToken (灯带归档前的共用字段). */
  ledScreenToken?: string
  /**
   * 老字段: 灯带令牌. 灯带归档后**只用来迁移** ——
   * 点阵屏以前跟灯带共用树莓派上那一份令牌文件, 老用户的令牌在这儿.
   */
  ledToken?: string
  /**
   * 老字段: 点阵屏渲染哪几块屏 —— **已经不用了** (2026-11-28 删掉).
   *
   * 屏数/口数是**接线的事实**, 不是设置 (选错 = 半个面板不亮).
   * 现在固定四块屏两个口, 面板现在的样子客户端会问它 (status).
   * 留着这个字段只是为了**读旧存档时不报错**, 启动时会被丢掉.
   */
  ledScreenScreens?: number[]
  /** 老字段: 点阵屏用了几个 HUB75 口 —— 同上, 2026-11-28 删掉. */
  ledScreenPorts?: number
  /** 点阵屏帧率. 没存 → 30. */
  ledScreenFps?: number
  /** 点阵屏亮度 (0..100). 没存 → 60. */
  ledScreenBrightness?: number
  /** 点阵屏底部琴键区高度 (行, 0 = 关闭). 没存 → 16. */
  ledScreenKeyboardH?: number
  /** 点阵屏音符方块大小比例 (1 = 当前大小). 没存 → 1. */
  ledScreenNoteScale?: number
  /** 点阵屏「未来音」亮度 (0..100 %). 没存 → 60. */
  ledScreenNoteDim?: number
  /** 点阵屏空闲多久熄屏 (分钟, 0 = 不熄屏). 没存 → 5. */
  ledScreenSleepMinutes?: number
  /**
   * 老字段: 点阵屏画面左右翻转 —— **已经不用了** (2026-11-24 删掉).
   *
   * 左右方向改成树莓派那边按接线配 (`MATRIX_CHAIN_REV`), 前端不再有开关.
   * 留着这个字段只是为了**读旧存档时不报错**, 启动时会被丢掉.
   */
  ledScreenFlip?: boolean
  /** 「左右翻转」迁移标记 (V2) —— 老存档里的历史, 现在只当垃圾字段忽略. */
  ledScreenFlipV2?: boolean
  /** 摆放方向迁移标记 (V2 之后又修了一次: 面板倒装, 要上下翻) —— 已废弃. */
  ledScreenOrientV3?: boolean
  /**
   * 老字段: 点阵屏画面上下翻转 —— **已经不用了** (2026-11-28 删掉).
   *
   * 面板是**倒装**的 (行 0 在物理下边) —— 接线的事实, 现在写死在代码里
   * (screenConfig 的 PANEL_UPSIDE_DOWN). 设置里只剩「整体旋转 180°」那个开关.
   * 留着这个字段只是为了**读旧存档时不报错**, 启动时会被丢掉.
   */
  ledScreenVFlip?: boolean
  /** 点阵屏画面整体旋转 180° (面板整块转 180° 装时开). 没存 → 关. */
  ledScreenRotate180?: boolean
  /** 点阵屏「直连优先」. 没存 → 开 (直连失败会自动退到公网中转). */
  ledScreenDirect?: boolean
  /** 点阵屏配色. 没存 → 默认 (左蓝右红/命中绿/左黑品红/右黑粉). */
  ledScreenColors?: Partial<LedScreenColors>
  lastPlayed?: LastPlayed | null
  /** 新字段: 最多 5 条, 启动时优先用 [0]. */
  lastPlayedList?: LastPlayed[]
  /** 收藏夹 (最多 FAVORITES_MAX 条). 跟账号那份 prefs 一起同步. */
  favorites?: Favourite[]
}

/**
 * 「上次弹的」快照, 用于页面刷新后恢复上下文.
 * - library: 记录 groupId + itemId, 启动时重新 fetch + loadFromLibrary
 * - file:    没法可靠还原文件内容 (浏览器无权限记 File), 只记 name + 大小作展示;
 *            重启后用户得自己再拖一次文件
 */
export type LastPlayed =
  | { kind: 'library'; itemId: string; groupId: string; title: string; composer: string; at: number }
  | { kind: 'file'; name: string; size: number; at: number }

/**
 * 收藏夹里的一条 —— 指向乐库里的一首曲子.
 *
 * 曲名/作曲家是**快照** (收藏那一刻的样子): 乐库里那条被改名或删了,
 * 收藏夹里仍然显示原来的名字, 点开时才去乐库找现在的那条.
 *
 * 存在 prefs 里 (localStorage + 账号那份 user_prefs) —— 所以换台设备登录
 * 同一个账号, 收藏夹跟着走.
 */
export type Favourite = {
  /** 'public' = 公共乐库 (manifest), 'mine' = 当前用户自己的私有谱子 */
  scope: 'public' | 'mine'
  /** 乐库条目 id (公共 = manifest 里的 id; 私有 = `u-<scoreId>`) */
  id: string
  /** 公共乐库的分组 id (私有恒为 'mine') */
  groupId: string
  title: string
  composer: string
  /** 私有谱子的服务端记录 id (公共乐库没有) */
  scoreId?: number
  at: number
}

const LAST_PLAYED_MAX = 5
/** 收藏夹上限 —— 多了没人翻, 也别把 prefs 撑爆. */
const FAVORITES_MAX = 50

/** 收藏夹条目清洗 —— 旧数据/手改的数据别把界面搞崩. */
function sanitizeFavorites(list: unknown): Favourite[] {
  if (!Array.isArray(list)) return []
  const out: Favourite[] = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const f = raw as Partial<Favourite>
    if (f.scope !== 'public' && f.scope !== 'mine') continue
    if (!f.id || typeof f.id !== 'string') continue
    out.push({
      scope: f.scope,
      id: f.id,
      groupId: typeof f.groupId === 'string' ? f.groupId : f.scope === 'mine' ? 'mine' : '',
      title: typeof f.title === 'string' ? f.title : '',
      composer: typeof f.composer === 'string' ? f.composer : '',
      scoreId: typeof f.scoreId === 'number' ? f.scoreId : undefined,
      at: typeof f.at === 'number' ? f.at : 0,
    })
    if (out.length >= FAVORITES_MAX) break
  }
  return out
}

function loadPrefs(): Partial<PersistedPrefs> {
  for (const key of [LS_KEY, LS_KEY_LEGACY]) {
    try {
      const raw = localStorage.getItem(key)
      if (raw) return JSON.parse(raw) as Partial<PersistedPrefs>
    } catch {
      // 坏 JSON —— 换下一个 key 试
    }
  }
  return {}
}

let _prefsCache: Partial<PersistedPrefs> | null = null
function getPrefs(): Partial<PersistedPrefs> {
  if (!_prefsCache) _prefsCache = loadPrefs()
  return _prefsCache
}

/** 把 prefs 写进 localStorage (本地那份). */
function writePrefs(prefs: Partial<PersistedPrefs>) {
  _prefsCache = prefs
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(prefs))
  } catch {}
}

export function savePrefs(patch: Partial<PersistedPrefs>) {
  writePrefs({ ...getPrefs(), ...patch })
  schedulePushPrefs()
}

/**
 * 点阵屏的**垃圾字段** —— 前端都不再用了, 留着只会误导下一个人:
 *   ledScreenFlip / ledScreenFlipV2 —— 左右翻转 (2026-11-24 删掉, 改成树莓派
 *     按接线配 MATRIX_CHAIN_REV);
 *   ledScreenOrientV3 / ledScreenVFlip —— 上下翻转 (2026-11-28 删掉: 面板是
 *     倒装的, 那是接线的事实, 写死在代码里了);
 *   ledScreenScreens / ledScreenPorts —— 屏数/口数 (2026-11-28 删掉: 同样是
 *     接线的事实, 现在固定四块屏两个口).
 */
const JUNK_SCREEN_KEYS = [
  'ledScreenFlip',
  'ledScreenFlipV2',
  'ledScreenOrientV3',
  'ledScreenVFlip',
  'ledScreenScreens',
  'ledScreenPorts',
] as const

/** 把一份 prefs 里的垃圾字段摘掉. */
function stripJunkScreenKeys(prefs: Partial<PersistedPrefs>): Partial<PersistedPrefs> {
  const out = { ...prefs }
  for (const k of JUNK_SCREEN_KEYS) delete out[k]
  return out
}

// ---- 配置绑定账号 (本地一份 + 账号一份) ----
//
// 前端配置存两处: localStorage (这台机器的那份) + 服务器 user_prefs 表 (账号的那份).
// - 登录了 → 改任何配置都顺手推到服务器 (debounce 一下, 别拖滑块时狂发)
// - 没登录 → 只存本地
// - 登录那一刻 → 把账号那份拉下来跟本地合并 (账号那份优先), 再落回状态
//
// 推/拉失败都不影响本地 —— 网络断了、服务器没起, 配置照样能用.

/** 改完配置到推送之间的间隔 (ms) —— 拖滑块时只推最后那一次. */
const PREFS_PUSH_DELAY_MS = 400

let pushTimer: ReturnType<typeof setTimeout> | null = null

/** 推一份 prefs 到服务器. 失败就算了 —— 本地那份已经存好了. */
async function pushPrefs(prefs: Partial<PersistedPrefs>) {
  try {
    await fetch('/api/prefs', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefs }),
    })
  } catch {
    // 网络断了 —— 下次改配置再推
  }
}

/** 改完配置 → 排队推服务器 (没登录就只留本地). */
function schedulePushPrefs() {
  if (!useAuth.getState().user) return
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    pushTimer = null
    void pushPrefs(getPrefs())
  }, PREFS_PUSH_DELAY_MS)
}

/**
 * 登录那一刻: 把账号那份配置拉下来.
 *
 * ★ 2026-12-05: **云端是唯一真源** (规格 F-cloud-truth-local-cache 决策 4).
 *   合并规则: 账号那份**逐字段覆盖**本地那份 —— 哪个字段云端有值, 就用云端的.
 *   本地有而云端没有的字段保留 (那些是这台机器独有的, 比如还没推上去的改动).
 *
 *   以前是 `{ ...本地, ...云端 }` —— 表面上「云端优先」, 但云端**整份**存在时
 *   本地的改动会被云端那份旧的盖回去 (离线改了东西, 一登录就没了).
 *   现在逐字段处理: 云端有 → 云端的; 云端没有 → 本地的留着.
 *
 *   合并完推回去 —— 账号那份从此就是两边的并集 (第一次登录 = 把本机的配置存上账号).
 */
export async function pullServerPrefs(): Promise<void> {
  if (!useAuth.getState().user) return
  let serverPrefs: Partial<PersistedPrefs> = {}
  try {
    const resp = await fetch('/api/prefs', { credentials: 'same-origin' })
    if (!resp.ok) return
    const data = (await resp.json()) as { prefs?: unknown }
    if (data?.prefs && typeof data.prefs === 'object' && !Array.isArray(data.prefs)) {
      serverPrefs = data.prefs as Partial<PersistedPrefs>
    }
  } catch {
    return
  }
  // 账号那份里可能还留着点阵屏的垃圾字段 (老版本存进去的) —— 合并时摘掉,
  // 免得它们又被推回去, 一直躺在账号的 prefs 里.
  const merged = stripJunkScreenKeys(mergePrefs(getPrefs(), serverPrefs))
  writePrefs(merged)
  useStore.setState(prefsState(merged))
  void pushPrefs(merged)
}

/**
 * 合并两份 prefs —— **云端那份优先, 逐字段**.
 *
 * 规则: 云端这个字段**有值** → 用云端的; 云端没有 (undefined) → 留本地的.
 * 「有值」= 不是 undefined 也不是 null —— 空字符串 / 0 / false 都是有效的用户设置
 * (比如把点阵屏亮度调成 0, 或者把 midi 设备名清空).
 */
export function mergePrefs(
  local: Partial<PersistedPrefs>,
  server: Partial<PersistedPrefs>,
): Partial<PersistedPrefs> {
  const out: Partial<PersistedPrefs> = { ...local }
  for (const [k, v] of Object.entries(server)) {
    if (v !== undefined && v !== null) {
      ;(out as Record<string, unknown>)[k] = v
    }
  }
  return out
}

// 登录状态一变 (登录成功 / 启动时查到已登录) → 拉一次账号那份配置
useAuth.subscribe((state, prev) => {
  if (state.user && !prev.user) void pullServerPrefs()
})

export function getRememberedMidiOutputName(): string | null {
  return getPrefs().midiOutputName ?? null
}
export function getRememberedMidiInputName(): string | null {
  return getPrefs().midiInputName ?? null
}
export function rememberMidiOutputName(name: string | null) {
  savePrefs({ midiOutputName: name })
}
export function rememberMidiInputName(name: string | null) {
  savePrefs({ midiInputName: name })
}


/**
 * 实际冻结门控 — Player 用这个决定是否冻结.
 *
 * 简化: 直接跟 wait 字段挂钩. 新老用户行为一致, 没有"自动 ON"魔法.
 * - playback 模式 → 永远 false (钢琴自弹, 不冻结)
 * - practice + wait=true → 冻结
 * - practice + wait=false → 不冻结 (体验练)
 */
export function effectiveWait(
  hand: PracticeHand,
  wait: boolean,
): boolean {
  if (hand === 'playback') return false
  return wait
}

/**
 * 抢先模式实际门控 — Player 用这个.
 *
 * 抢先 = Wait + 「命中即推进」, 所以**依赖 wait**:
 * - playback 模式 → false
 * - Wait 关着 → false (没有冻结就没有「播放头钉在你要弹的音上」可言)
 * - Wait + 抢先都开 → true
 */
export function effectiveLead(
  hand: PracticeHand,
  wait: boolean,
  lead: boolean,
): boolean {
  if (hand === 'playback') return false
  if (!wait) return false
  return lead
}

/**
 * store 里由 prefs 决定的那部分字段.
 *
 * 单独列出来是为了让 prefsState() 的返回值是「全都有」的类型 ——
 * 少一个字段编译就报错, 不会静默漏掉.
 */
type PrefsState = Pick<
  UIState,
  | 'hand'
  | 'wait'
  | 'waitMs'
  | 'leadNext'
  | 'toleranceMs'
  | 'toleranceCustom'
  | 'useCountdown'
  | 'latencyAuto'
  | 'latencyOffsetMs'
  | 'metronome'
  | 'volume'
  | 'transpose'
  | 'keyLabels'
  | 'viewMode'
  | 'ignoreMarkStyle'
  | 'timeoutHintStyle'
  | 'timeoutHintBrightness'
  | 'keepScreenAwake'
  | 'ledScreenEnabled'
  | 'ledScreenHost'
  | 'ledScreenToken'
  | 'ledScreenFps'
  | 'ledScreenBrightness'
  | 'ledScreenKeyboardH'
  | 'ledScreenNoteScale'
  | 'ledScreenNoteDim'
  | 'ledScreenSleepMinutes'
  | 'ledScreenRotate180'
  | 'ledScreenDirect'
  | 'ledScreenColors'
  | 'lastPlayedList'
  | 'favorites'
>

/**
 * 点阵屏「摆放方向」的取值 —— 2026-11-28 起只剩一个开关.
 *
 * 现状（用户实测）：
 *   - 四块屏 1x4 串成一条链, 进线在右边 ⇒ 链方向由树莓派按接线配
 *     `MATRIX_CHAIN_REV` 处理, 前端不管左右;
 *   - 面板是**倒着装的**（行 0 在物理下边）⇒ 帧的行永远反过来 ——
 *     这是**接线的事实**, 写死在代码里 (screenConfig 的 PANEL_UPSIDE_DOWN),
 *     设置里不再给开关.
 *
 * 剩下的开关只有「整体旋转 180°」: 面板整块转 180° 装的时候用.
 *
 * 老存档里的 `ledScreenFlip` / `ledScreenFlipV2` / `ledScreenOrientV3` /
 * `ledScreenVFlip` 现在都是垃圾字段 —— 启动时清掉 (见下面的清理).
 */

/**
}

/**
 * 「忽略」记号样式 —— 只认这四个, 别的 (老存档 / 手改坏了) 当成 1/4.
 */
const IGNORE_MARK_STYLES: readonly IgnoreMarkStyle[] = ['quarter', 'half', 'full', 'outline']

function sanitizeIgnoreMarkStyle(v: unknown): IgnoreMarkStyle {
  return IGNORE_MARK_STYLES.includes(v as IgnoreMarkStyle) ? (v as IgnoreMarkStyle) : 'quarter'
}

/**
 * 「超时提示」样式 —— 只认这三个, 别的当成渐变闪烁 (用户选的默认).
 */
const TIMEOUT_HINT_STYLES: readonly TimeoutHintStyle[] = ['off', 'fade', 'highlight']

function sanitizeTimeoutHintStyle(v: unknown): TimeoutHintStyle {
  return TIMEOUT_HINT_STYLES.includes(v as TimeoutHintStyle) ? (v as TimeoutHintStyle) : 'fade'
}

/**
 * 提示峰值亮度 —— 以普通亮度为基准, 1..3 (100%~300%).
 * 越界夹到区间里, 不是坏值 (坏的是 style, 亮度顶多偏个档).
 */
function clampTimeoutHintBrightness(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return 2
  return Math.min(3, Math.max(1, Math.round(n)))
}

/**
 * prefs → store 里那部分**持久化**的状态.
 *
 * 单独拎出来是因为「服务器上那份配置」落地时也得走同一套推导
 * (默认值 / 夹取 / 老字段迁移都在这儿) —— 不能只把值抄过去.
 */
function prefsState(initPrefs: Partial<PersistedPrefs>): PrefsState {
  return {
  // 默认走 piano playback — 用户主要和电钢交互, 不是练琴
  hand: initPrefs.hand ?? 'playback',
  // wait 默认 ON, 兼容老 LS: 直接用存的偏好 (老用户可能存 false)
  wait: initPrefs.wait ?? true,
  waitMs: initPrefs.waitMs ?? 400,
  // 抢先模式默认关 —— 改变跟弹手感的东西不该偷偷打开
  leadNext: initPrefs.leadNext ?? false,
  // 命中窗口 (ms). 用户没填过 → 按乐曲速度缩放 (src/engine/Scoring.ts timingWindows),
  // 规格 P1-5; 用户填过 → 填的数就是窗口本身 (见 toleranceCustom).
  toleranceMs: initPrefs.toleranceMs ?? 300,
  toleranceCustom: initPrefs.toleranceCustom ?? false,
  useCountdown: initPrefs.useCountdown ?? false,
  // 输出延迟补偿 (spec P1-3) —— 默认关闭 (视觉对齐)
  latencyAuto: initPrefs.latencyAuto ?? false,
  latencyOffsetMs: initPrefs.latencyOffsetMs ?? 0,
  metronome: initPrefs.metronome ?? false,
  volume: initPrefs.volume ?? 0.6,
  transpose: initPrefs.transpose ?? 0,
  // 键盘音名标号: 默认全标 (用户不认识键名)
  keyLabels: initPrefs.keyLabels ?? 'all',
  // 主视图默认音符下落 —— 五线谱是「看谱」时临时切的, 不是默认.
  viewMode: initPrefs.viewMode === 'staff' ? 'staff' : 'flow',
  // 「忽略」记号: 默认 1/4 (老样子 —— 音条上盖一小段斜线)
  ignoreMarkStyle: sanitizeIgnoreMarkStyle(initPrefs.ignoreMarkStyle),
  // 超时提示 (2026-12-02): 默认开 + 渐变闪烁 —— 用户要的是能对比两种效果.
  timeoutHintStyle: sanitizeTimeoutHintStyle(initPrefs.timeoutHintStyle),
  // 峰值亮度: 2 = 两倍 (往白里混 40%). 1 = 跟普通音条一样亮.
  timeoutHintBrightness: clampTimeoutHintBrightness(initPrefs.timeoutHintBrightness ?? 2),
  // 屏幕常亮默认开 —— 练琴时屏幕不该自己暗掉.
  keepScreenAwake: initPrefs.keepScreenAwake ?? true,
  // 点阵屏: 默认开. 默认四块屏全开 (2026-11-16: 手上四块屏 1x4 横排串一条链).
  ledScreenEnabled: initPrefs.ledScreenEnabled ?? true,
  ledScreenHost: initPrefs.ledScreenHost ?? SCREEN_DEFAULT_HOST,
  // 令牌: 新字段优先, 没有就沿用老 prefs 里的 ledToken (灯带跟点阵屏共用过).
  ledScreenToken: initPrefs.ledScreenToken ?? initPrefs.ledToken ?? '',
  // ★ 2026-11-28: 屏数/口数**不再存**了 —— 它们是接线的事实 (见 screenConfig
  //   的 PANEL_SCREENS / PANEL_PORTS), 设置里也不给选了. 面板现在的样子
  //   客户端会问它 (status), 照它的来.
  ledScreenFps: clampScreenFps(initPrefs.ledScreenFps ?? 30),
  // 亮度默认 54 —— 实测 100% + 大面积白色会把 Pi 的 5V 拖塌 (欠压 -> 随机像素).
  // ★ 2026-11-28: 默认值跟账号设置一样 (54), 免得两个客户端各带各的亮度
  //   互相把面板亮度改来改去.
  ledScreenBrightness: clampScreenBrightness(initPrefs.ledScreenBrightness ?? 54),
  ledScreenKeyboardH: clampKeyboardH(initPrefs.ledScreenKeyboardH ?? KEYBOARD_H),
  ledScreenNoteScale: clampNoteScale(initPrefs.ledScreenNoteScale ?? 1),
  // 未来音默认 60% —— 正在播的音全亮, 还没到的暗一截.
  ledScreenNoteDim: clampNoteDim(initPrefs.ledScreenNoteDim ?? NOTE_DIM_DEFAULT),
  // 空闲 5 分钟就熄屏 (0 = 不熄屏) —— 人不在的时候面板别一直亮着.
  ledScreenSleepMinutes: clampSleepMinutes(initPrefs.ledScreenSleepMinutes ?? SLEEP_DEFAULT_MINUTES),
  // 整体旋转 180° 默认关 —— 只有面板整块转 180° 装时才需要开.
  // (面板倒装那半边的上下翻转是接线的事实, 写死在代码里了.)
  ledScreenRotate180: initPrefs.ledScreenRotate180 ?? false,
  // 直连优先默认开 —— 直连比公网中转快一个数量级 (23ms vs 462ms),
  // 连不上会自动退到公网中转, 所以开着没有坏处.
  ledScreenDirect: initPrefs.ledScreenDirect ?? true,
  // 配色默认: 左蓝右红 / 弹对变绿 / 左黑键品红 / 右黑键粉色.
  ledScreenColors: sanitizeScreenColors(initPrefs.ledScreenColors ?? DEFAULT_SCREEN_COLORS),
  // 启动时迁移: 新字段 lastPlayedList 优先, 没有则从老 lastPlayed 单条迁过来 (变 [0]).
  // file kind 不入列表, 直接过滤掉
  lastPlayedList: (initPrefs.lastPlayedList ?? (
    initPrefs.lastPlayed && initPrefs.lastPlayed.kind === 'library'
      ? [initPrefs.lastPlayed]
      : []
  )).filter((lp) => lp.kind === 'library').slice(0, LAST_PLAYED_MAX),
  // 收藏夹: 存了就有, 没存 = 空
  favorites: sanitizeFavorites(initPrefs.favorites),
  }
}

/**
 * 把这一首记着的练习参数套到运行时上.
 *
 * 记了哪几项就恢复哪几项; 没记的 → 用**全局设置** (prefs 里那份),
 * 不是上一首留下的值 —— 换曲子不该串味.
 *
 * 注意: 这里**不写回全局 prefs** —— 打开一首曲子不该顺手把账号的通用设置改了.
 * 用户手动改某个参数时才会同时改全局 (setHand 等).
 */
function applySongSettings(settings: SongSettings): void {
  const p = getPrefs()
  const st = useStore.getState()
  useStore.setState({
    hand: settings.hand ?? p.hand ?? st.hand,
    wait: settings.wait ?? p.wait ?? st.wait,
    leadNext: settings.leadNext ?? p.leadNext ?? st.leadNext,
    transpose: settings.transpose ?? p.transpose ?? st.transpose,
    toleranceMs: settings.toleranceMs ?? p.toleranceMs ?? st.toleranceMs,
    // profile 里记着容差 → 填过的那个数直接当判定窗口
    toleranceCustom:
      settings.toleranceMs !== undefined
        ? true
        : (p.toleranceCustom ?? st.toleranceCustom),
    // ★ 2026-12-03 用户报: 「曲子的速率没有记录到每首的 profile 里面, 切的时候
    //   没有相应切换」.
    //   速度**只属于这一首** (没有全局设置) —— 这一首没记过 → 回默认 1×,
    //   **不再沿用上一首留下的速度** (那才是「切了不切换」的根因).
    speed: settings.speed ?? DEFAULT_SPEED,
  })
}

/** 速度的默认值 —— 这一首没记过速度时就用它. */
const DEFAULT_SPEED = 1

/**
 * 新的练习段落 id —— 时间戳 + 序号.
 *
 * 用 id 而不是名字当主键: 用户改名 (或者同名覆盖) 时列表不该跳来跳去.
 */
let segmentSeq = 0
function newSegmentId(): string {
  segmentSeq += 1
  return `seg_${Date.now().toString(36)}_${segmentSeq.toString(36)}`
}

/**
 * 把「还没归属的速度」归给当前这首 (并记进它的 profile).
 *
 * ★ 2026-12-03 用户报: 「曲子的速率没有记录到每首的 profile 里面」.
 *   速度是每首自己的 → 打开曲子时该用哪一档, 得有个说法:
 *     - 这一首**记过** → 用它记的 (别人记的也不动);
 *     - 这一首**没记过** + 有一档「还没归属的」→ 归给它 (并记下来, 别白设);
 *     - 都没有 → 默认 1×.
 *   那一档「还没归属的」**只被第一首打开的曲子领走** —— 领完就没了.
 */
function adoptUnassignedSpeed(songHasSpeed: boolean): void {
  const st = useStore.getState()
  const pending = st.speedUnassigned
  if (pending === null) return
  useStore.setState({ speedUnassigned: null }) // 只领一次
  if (songHasSpeed) return // 这一首自己记着 → 用它记的
  st.setSpeed(pending) // 记进这一首的 profile (setSpeed 里会写)
}

export const useStore = create<UIState>((set, get) => {
  const initPrefs = getPrefs()

  // ── 预设配色升级 ──────────────────────────────────────────────────────

  // ── 点阵屏的垃圾字段清理 ─────────────────────────────────────────────
  if (JUNK_SCREEN_KEYS.some((k) => initPrefs[k] !== undefined)) {
    writePrefs(stripJunkScreenKeys(getPrefs()))
  }

  return {
  ...prefsState(initPrefs),
  song: null,
  // 点阵屏的运行时状态 (不持久化)
  ledScreenConnected: false,
  ledScreenError: null,
  ledScreenRoute: null,
  ledScreenAsleep: false,
  // 自检模式默认关 (临时开关, 不存盘)
  ledScreenTestMode: 'off',
  // 屏幕常亮的运行时状态 (不持久化)
  screenAwakeLocked: false,
  wakeLockSupported: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
  librarySource: null,
  songProfileKey: null,
  songSettings: {},
  ignoredNotes: [],
  libraryVersion: 0,
  libraryFocusId: null,
  handInferMode: 'auto',
  handInferVersion: 0,
  outputLatencyMs: 0,
  abA: null,
  abB: null,
  abLoops: 0,
  songSegments: [],
  countdown: null,
  isPlaying: false,
  songEnded: false,
  currentTime: 0,
  speed: 1.0,
  speedUnassigned: null,
  midiOutputId: null,
  midiOutputName: null,
  midiOutputConnected: false,
  inputSource: 'keyboard',
  midiInputId: null,
  hits: 0,
  misses: 0,
  perfects: 0,
  goods: 0,
  errors: 0,
  streak: 0,
  maxStreak: 0,
  lastWrongMidi: null,
  lastWrongAt: 0,
  frozenWaiting: false,
  ledActiveDevice: null,
  ledError: null,
  ledConnected: false,

  setSong: (s) =>

    set({
      song: s,
      currentTime: 0,
      isPlaying: false,
      songEnded: false,
      hits: 0,
      misses: 0,
      perfects: 0,
      goods: 0,
      errors: 0,
      streak: 0,
      maxStreak: 0,
      // 换曲 → 忽略列表作废 (新曲子的 profile 键还没定, 定完再读)
      ignoredNotes: [],
      // 换曲 → AB 段作废 (小节对不上, 留着也没意义)
      abA: null,
      abB: null,
      abLoops: 0,
      // 换曲 → 练习段落也作废 (新曲子的 profile 键还没定, 定完再读)
      songSegments: [],
      // 曲子被清掉 (顶栏那个 ✕) → 这一首的 profile 键也不能留着,
      // 不然改参数会写到上一首头上.
      ...(s === null ? { songProfileKey: null, songSettings: {} } : {}),
    }),

  // 出处单独记 —— setSong 在很多地方被调 (换手别、重载曲目…),
  // 只有「从乐库/文件加载」那几处才该改它.
  setLibrarySource: (s) => set({ librarySource: s }),

  // 切曲子 → 读这一首的 profile
  //
  // ★ 2026-12-05: **云端是唯一真源** (规格 F-cloud-truth-local-cache 决策 4).
  //   本地那份只是缓存, 先上 (秒开), 随后以云端为准:
  //     - 云端有这份 profile → **整份照用**云端的.
  //       以前是取**并集** —— 在这台设备上取消忽略 / 删掉练习段落, 另一台
  //       一拉就复活 (用户报的 bug).
  //     - 云端没有 → 把本地那份推上云端 (第一次登录 = 迁移).
  setSongProfileKey: (key) => {
    const local = key ? localProfile(key) : null
    const settings = local?.settings ?? {}
    set({
      songProfileKey: key,
      ignoredNotes: local?.ignored ?? [],
      songSettings: settings,
      songSegments: local?.segments ?? [],
    })
    // 恢复这一首记过的练习参数 (没记的项 → 回落到全局设置)
    applySongSettings(settings)
    // 这一首没记过速度 → 「还没归属的那一档」归给它 (并记进它的 profile)
    adoptUnassignedSpeed(settings.speed !== undefined)
    if (!key) return
    // 登录了 → 拉云端那份
    void fetchServerProfile(key).then((res) => {
      if (!res) return
      const st = useStore.getState()
      if (st.songProfileKey !== key) return // 期间换曲了
      if (res.exists) {
        // 云端有 → 整份用云端的 (不跟本地取并集)
        const { ignored, settings: s, segments } = res.profile
        set({ ignoredNotes: ignored, songSettings: s, songSegments: segments })
        saveLocalProfile(key, ignored, s, segments)
        applySongSettings(s)
        adoptUnassignedSpeed(s.speed !== undefined)
        return
      }
      // 云端没有 → 本地那份推上去 (迁移). 本地也没有就没什么可推的.
      const cur = localProfile(key)
      if (cur && (cur.ignored.length || Object.keys(cur.settings).length || cur.segments.length)) {
        schedulePushProfile(key, cur.ignored, cur.settings, cur.segments)
      }
    })
  },

  /**
   * 改这一首的练习参数 → 记进 profile (本地那份 + 推账号那份).
   *
   * 「这一首」的键 = 当前曲子的 profile 键; 没有曲子 → 不记 (也不留痕).
   */
  updateSongSettings: (patch) => {
    const key = get().songProfileKey
    if (!key) return
    const merged = { ...get().songSettings, ...patch }
    set({ songSettings: merged })
    saveLocalProfile(key, get().ignoredNotes, merged)
    schedulePushProfile(key, get().ignoredNotes, merged)
  },

  // 整份替换忽略列表 —— 存本地那份, 再推账号那份
  setIgnoredNotes: (list) => {
    const sorted = [...new Set(list.filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b)
    set({ ignoredNotes: sorted })
    const key = get().songProfileKey
    if (!key) return
    saveLocalProfile(key, sorted)
    schedulePushProfile(key, sorted)
  },

  toggleIgnoredNote: (index) => {
    const cur = get().ignoredNotes
    const next = cur.includes(index) ? cur.filter((n) => n !== index) : [...cur, index]
    get().setIgnoredNotes(next)
  },

  clearIgnoredNotes: () => get().setIgnoredNotes([]),
  // 乐库变了 → 面板重新拉列表 (focusId = 刚存的那条, 面板会展开它所在的分组)
  bumpLibrary: (focusId) =>
    set((st) => ({ libraryVersion: st.libraryVersion + 1, libraryFocusId: focusId ?? null })),
  /**
   * 改手别判定方式 (spec P2-6).
   *
   * 启发式 (声部聚类) 猜错时, 用户可以改成"按音高切分" —— 这是最直接的纠正入口.
   * note.hand 是**就地**改的: Player 持有同一个 song 引用, 改了立刻生效,
   * 不用重建 player (重建会打断正在播的曲子). UI 靠 handInferVersion 重算.
   */
  setHandInferMode: (m) => {
    const s = get().song
    if (!s) {
      set({ handInferMode: m })
      return
    }
    // 显式/随文件带的手别 (MusicXML / 已解析的 hand 字段) 不该被覆盖
    const method = s.handInfer?.method
    const heuristic =
      method === undefined ||
      method === 'voice-clusters' ||
      method === 'multi-tracks' ||
      method === 'two-tracks' ||
      method === 'pitch-split'
    if (heuristic) {
      for (const n of s.notes) n.hand = undefined
    }
    const res = inferHands(s.notes, null, s.bpms, s.timeSignature, {
      mode: m,
      pitchSplit: s.pitchSplit ?? 60,
    })
    s.hands = res.hands
    if (res.pitchSplit !== undefined) s.pitchSplit = res.pitchSplit
    s.handInfer = { method: res.method, confidence: res.confidence }
    set({ handInferMode: m, handInferVersion: get().handInferVersion + 1 })
  },
  // 练习模式也要持久化 (spec P2-1) —— 以前只有 setHandPersistent 写 LS,
  // 而快捷键 m 和 HandSelector 用的是 setHand → 刷新后回到 playback.
  setHand: (h) => {
    savePrefs({ hand: h })
    set({ hand: h })
    // 这一首也记一份 —— 换回来时还是这个手别 (2026-11-30)
    get().updateSongSettings({ hand: h })
  },
  setWait: (b) => set({ wait: b }),
  /** UI 切 toggle 时调用 (兼容老 LS 字段 waitUserOverride) */
  setWaitUserOverride: (b) => {
    savePrefs({ wait: b })
    set({ wait: b })
    get().updateSongSettings({ wait: b })
  },
  /** 抢先模式开关 (UI 切 toggle 时调用) */
  setLeadUserOverride: (b) => {
    savePrefs({ leadNext: b })
    set({ leadNext: b })
    get().updateSongSettings({ leadNext: b })
  },
  setWaitMs: (n) => set({ waitMs: n }),
  setToleranceMsPersistent: (n) => {
    const v = Math.max(100, Math.min(2000, Math.round(n)))
    savePrefs({ toleranceMs: v, toleranceCustom: true })
    set({ toleranceMs: v, toleranceCustom: true })
    get().updateSongSettings({ toleranceMs: v })
  },
  setUseCountdown: (b) => set({ useCountdown: b }),
  setLatencyAuto: (b) => {
    savePrefs({ latencyAuto: b })
    set({ latencyAuto: b })
  },
  setLatencyOffsetMs: (n) => {
    const v = Math.max(0, Math.min(1000, Math.round(n)))
    savePrefs({ latencyOffsetMs: v })
    set({ latencyOffsetMs: v })
  },
  // 每帧都会喂一次 —— 值没变就什么都不做, 免得白白触发重渲染
  setOutputLatencyMs: (n) => {
    if (get().outputLatencyMs === n) return
    set({ outputLatencyMs: n })
  },
  setMetronome: (b) => set({ metronome: b }),
  setVolume: (n) => set({ volume: Math.max(0, Math.min(1, n)) }),
  setTranspose: (n) => {
    const v = Math.max(-12, Math.min(12, n))
    set({ transpose: v })
    get().updateSongSettings({ transpose: v })
  },
  setAbPoint: (which, t) =>
    set((s) => {
      const next = computeAbPoint(s.abA, s.abB, which, t)
      // 改了点 → 遍数重新数 (段都变了, 之前的遍数没意义)
      return { abA: next.a, abB: next.b, abLoops: 0 }
    }),
  clearAb: () => set({ abA: null, abB: null, abLoops: 0 }),
  bumpAbLoops: () => set((s) => ({ abLoops: s.abLoops + 1 })),

  // ── 练习段落 (存进这一首的 profile) ───────────────────────────────────
  saveSegment: (name) => {
    const st = get()
    const key = st.songProfileKey
    if (!key) return // 没有出处 (本地拖进来的文件) → 不记
    if (st.abA === null || st.abB === null) return // A / B 还没都设
    const trimmed = name.trim().slice(0, MAX_SEGMENT_NAME)
    if (!trimmed) return
    const a = Math.min(st.abA, st.abB)
    const b = Math.max(st.abA, st.abB)
    // 同名的段落 → 覆盖 (改 a / b, 名字和 id 不变) —— 不堆一堆重名的
    const same = st.songSegments.find((s) => s.name === trimmed)
    const segments = same
      ? st.songSegments.map((s) => (s.id === same.id ? { ...s, a, b } : s))
      : [...st.songSegments, { id: newSegmentId(), name: trimmed, a, b }]
    set({ songSegments: segments })
    saveLocalProfile(key, st.ignoredNotes, st.songSettings, segments)
    schedulePushProfile(key, st.ignoredNotes, st.songSettings, segments)
  },
  deleteSegment: (id) => {
    const st = get()
    const key = st.songProfileKey
    if (!key) return
    const segments = st.songSegments.filter((s) => s.id !== id)
    if (segments.length === st.songSegments.length) return
    set({ songSegments: segments })
    saveLocalProfile(key, st.ignoredNotes, st.songSettings, segments)
    schedulePushProfile(key, st.ignoredNotes, st.songSettings, segments)
  },
  applySegment: (id) => {
    const seg = get().songSegments.find((s) => s.id === id)
    if (!seg) return
    // 先设 A —— 这样设 B 时不会把 A 顶掉 (setAbPoint('b') 在没 A 时才补 A=0)
    get().setAbPoint('a', seg.a)
    get().setAbPoint('b', seg.b)
  },
  setCountdown: (n) => set({ countdown: n }),
  setIsPlaying: (b) => set({ isPlaying: b }),
  setSongEnded: (b) => set({ songEnded: b }),
  setCurrentTime: (t) => set({ currentTime: t }),
  setSpeed: (n) => {
    set({ speed: n })
    // ★ 2026-12-03: 速度是**每首自己的** (没有全局设置).
    //   已经加载了曲子 → 记进这一首的 profile;
    //   还没加载 → 先存着 (speedUnassigned), 打开第一首曲子时归给它.
    if (get().songProfileKey) get().updateSongSettings({ speed: n })
    else set({ speedUnassigned: n })
  },
  setMidiOutputId: (id) => set({ midiOutputId: id }),
  setMidiOutputName: (name) => set({ midiOutputName: name }),
  setMidiOutputConnected: (b) => set({ midiOutputConnected: b }),
  setInputSource: (s) => set({ inputSource: s }),
  setMidiInputId: (id) => set({ midiInputId: id }),
  setKeyLabels: (m) => {
    savePrefs({ keyLabels: m })
    set({ keyLabels: m })
  },

  // 切主视图 —— 存 prefs (换设备也跟着走), 顺手 invalidateManifest 不用.
  setViewMode: (m) => {
    savePrefs({ viewMode: m })
    set({ viewMode: m })
  },
  setIgnoreMarkStyle: (m) => {
    const v = sanitizeIgnoreMarkStyle(m)
    savePrefs({ ignoreMarkStyle: v })
    set({ ignoreMarkStyle: v })
  },
  setTimeoutHintStyle: (s) => {
    const v = sanitizeTimeoutHintStyle(s)
    savePrefs({ timeoutHintStyle: v })
    set({ timeoutHintStyle: v })
  },
  setTimeoutHintBrightness: (n) => {
    const v = clampTimeoutHintBrightness(n)
    savePrefs({ timeoutHintBrightness: v })
    set({ timeoutHintBrightness: v })
  },
  setKeepScreenAwake: (b) => {
    savePrefs({ keepScreenAwake: b })
    set({ keepScreenAwake: b })
  },
  // ↓ 运行时状态, 不存盘 —— 只是让 UI 显示「现在到底锁上了没」
  setScreenAwakeLocked: (b) => set({ screenAwakeLocked: b }),
  setWakeLockSupported: (b) => set({ wakeLockSupported: b }),
  setLedScreenEnabled: (b) => { savePrefs({ ledScreenEnabled: b }); set({ ledScreenEnabled: b }) },
  setLedScreenHost: (s) => { savePrefs({ ledScreenHost: s }); set({ ledScreenHost: s }) },
  setLedScreenToken: (s) => { savePrefs({ ledScreenToken: s }); set({ ledScreenToken: s }) },
  setLedScreenFps: (n) => {
    const v = clampScreenFps(n)
    savePrefs({ ledScreenFps: v })
    set({ ledScreenFps: v })
  },
  setLedScreenBrightness: (n) => {
    const v = clampScreenBrightness(n)
    savePrefs({ ledScreenBrightness: v })
    set({ ledScreenBrightness: v })
  },
  setLedScreenKeyboardH: (n) => {
    const v = clampKeyboardH(n)
    savePrefs({ ledScreenKeyboardH: v })
    set({ ledScreenKeyboardH: v })
  },
  setLedScreenNoteScale: (n) => {
    const v = clampNoteScale(n)
    savePrefs({ ledScreenNoteScale: v })
    set({ ledScreenNoteScale: v })
  },
  setLedScreenNoteDim: (n) => {
    const v = clampNoteDim(n)
    savePrefs({ ledScreenNoteDim: v })
    set({ ledScreenNoteDim: v })
  },
  setLedScreenSleepMinutes: (n) => {
    const v = clampSleepMinutes(n)
    savePrefs({ ledScreenSleepMinutes: v })
    set({ ledScreenSleepMinutes: v })
  },
  setLedScreenRotate180: (b) => {
    savePrefs({ ledScreenRotate180: b })
    set({ ledScreenRotate180: b })
  },
  setLedScreenColors: (c) => {
    const next = sanitizeScreenColors({ ...get().ledScreenColors, ...c })
    savePrefs({ ledScreenColors: next })
    set({ ledScreenColors: next })
  },
  setLedScreenTestMode: (m) => set({ ledScreenTestMode: m }),
  setLedScreenConnected: (b) => set({ ledScreenConnected: b }),
  setLedScreenAsleep: (b) => set({ ledScreenAsleep: b }),
  setLedScreenError: (s) => set({ ledScreenError: s }),
  setLedScreenDirect: (b) => {
    savePrefs({ ledScreenDirect: b })
    set({ ledScreenDirect: b })
  },
  setLedScreenRoute: (r) => set({ ledScreenRoute: r }),
  addLastPlayed: (lp) => {
    if (lp.kind !== 'library') return // file kind 不入最近
    set((s) => {
      // 去重 (按 itemId+groupId): 已在列表里的先删, 再 unshift 到头部
      const filtered = s.lastPlayedList.filter(
        (x) => !(x.kind === 'library' && x.itemId === lp.itemId && x.groupId === lp.groupId),
      )
      const next = [lp, ...filtered].slice(0, LAST_PLAYED_MAX)
      savePrefs({ lastPlayedList: next, lastPlayed: lp }) // 同时写老字段 (老代码兼容)
      return { lastPlayedList: next }
    })
  },
  clearLastPlayed: () => {
    savePrefs({ lastPlayedList: [], lastPlayed: null })
    set({ lastPlayedList: [] })
  },
  toggleFavorite: (f) => {
    const cur = get().favorites
    const exists = cur.some((x) => x.scope === f.scope && x.id === f.id)
    // 取消收藏 = 去掉; 收藏 = 插到最前 (新收藏的排上面)
    const next = exists
      ? cur.filter((x) => !(x.scope === f.scope && x.id === f.id))
      : [{ ...f, at: Date.now() }, ...cur].slice(0, FAVORITES_MAX)
    savePrefs({ favorites: next })
    set({ favorites: next })
  },
  addHit: () => set((s) => ({ hits: s.hits + 1 })),
  addMiss: () => set((s) => ({ misses: s.misses + 1 })),
  addPerfect: () => set((s) => ({ perfects: s.perfects + 1 })),
  addGood: () => set((s) => ({ goods: s.goods + 1 })),
  addError: () => set((s) => ({ errors: s.errors + 1 })),
  bumpStreak: () =>
    set((s) => ({
      streak: s.streak + 1,
      maxStreak: Math.max(s.maxStreak, s.streak + 1),
    })),
  resetStreak: () => set({ streak: 0 }),
  resetScore: () =>
    set({
      hits: 0,
      misses: 0,
      perfects: 0,
      goods: 0,
      errors: 0,
      streak: 0,
      maxStreak: 0,
      lastWrongMidi: null,
      lastWrongAt: 0,
    }),
  setLastWrong: (midi) =>
    set({ lastWrongMidi: midi, lastWrongAt: midi === null ? 0 : performance.now() }),
  setFrozenWaiting: (b) => set({ frozenWaiting: b }),

  // 持久化 setter 包装 — 同步写 LS
  setHandPersistent: (h) => { savePrefs({ hand: h }); set({ hand: h }) },
  setWaitMsPersistent: (n) => { savePrefs({ waitMs: n }); set({ waitMs: n }) },
  setUseCountdownPersistent: (b) => { savePrefs({ useCountdown: b }); set({ useCountdown: b }) },
  setMetronomePersistent: (b) => { savePrefs({ metronome: b }); set({ metronome: b }) },
  setVolumePersistent: (n) => { savePrefs({ volume: n }); set({ volume: n }) },
  setTransposePersistent: (n) => { savePrefs({ transpose: n }); set({ transpose: n }) },
  }
})

/**
 * 给定 (note, practiceHand) 判定它是否"用户要弹的"
 * - playback: 都不算 (钢琴全弹)
 * - both: 全是
 * - left/right: 只算匹配手
 *
 * 手别判不出来 (单轨 + 没标 hand) 时, **两边都算 active** ——
 * 否则该 note 在任何单手模式下都不可达 (键盘导航会跳过它, 跟弹也不会要求它).
 */
export function isActiveHand(
  noteHand: Hand | undefined,
  noteTrack: number,
  songHands: { left: number; right: number },
  practiceHand: PracticeHand,
): boolean {
  if (practiceHand === 'playback') return false
  if (practiceHand === 'both') return true
  const h = resolveHand(noteHand, noteTrack, songHands)
  if (h === undefined) return true
  return h === practiceHand
}

/**
 * 给定 (note, practiceHand) 判定它是否要发给电钢走 MIDI Out
 * - playback: 全发
 * - both: 不发 (用户自己弹)
 * - left: 右手的音发 (左手用户弹)
 * - right: 左手发
 */
export function goesToMidiOut(
  noteHand: Hand | undefined,
  noteTrack: number,
  songHands: { left: number; right: number },
  practiceHand: PracticeHand,
): boolean {
  if (practiceHand === 'playback') return true
  if (practiceHand === 'both') return false
  const h = resolveHand(noteHand, noteTrack, songHands)
  if (h === undefined) return false
  return h !== practiceHand
}
