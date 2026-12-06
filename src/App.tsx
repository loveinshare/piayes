// 主 App: 组合所有 UI + 引擎
//
// 设计:
// - 默认 "钢琴播放" mode: MIDI Out 主输出, 本地合成仅兜底
// - 自动加载乐库第一首
// - HandSelector / Wait / Countdown / Speed 紧凑在一行 (40px)
// - 音量不在这一行里 —— 收成右下角一个可展开的竖向面板 (2026-11-06 用户要求)
// - 主区: 全屏的 FallingNotes (五线谱已隐藏, 觉得不好用)
// - 全屏键: 隐藏 TopBar / 侧栏 / 底部 chrome, 只留 FallingNotes
// - MIDI 弹窗: 一键连接输入 + 输出 (自动挑电钢, 跳过 PC 合成器)

import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import { useStore, ignoredNoteSet } from './store'
import { InputBus } from './input/InputBus'
import { KeyboardInput } from './input/KeyboardInput'
import { MidiInput } from './input/MidiInput'
import { Synthesizer } from './engine/Synthesizer'
import { Accompaniment } from './engine/Accompaniment'
import { Metronome } from './engine/Metronome'
import { Countdown } from './engine/Countdown'
import { Player } from './engine/Player'
import { FallingNotes, type PlayerRef } from './render/FallingNotes'
// 五线谱懒加载 —— VexFlow 有 1MB+, 塞进主包会让**所有人**的首次加载都变慢
// (即使他只用音符下落). 切到五线谱时才去拉这一块.
const StaffView = lazy(() =>
  import('./render/StaffView').then((m) => ({ default: m.StaffView })),
)
import { renderTime } from './render/timeSource'
import { TopBar } from './ui/TopBar'
import { Library } from './ui/Library'
import { FilePicker } from './ui/FilePicker'
import { Transport } from './ui/Transport'
import { StatusBar } from './ui/StatusBar'
import { SettingsDrawer } from './ui/SettingsDrawer'
import { StatsPopup } from './ui/StatsPopup'
import { MidiModal } from './ui/MidiModal'
import { CountdownOverlay } from './ui/CountdownOverlay'
import { HandSelector } from './ui/HandSelector'
import { WaitToggle } from './ui/WaitToggle'
import { LeadToggle } from './ui/LeadToggle'
import { ToleranceInput } from './ui/ToleranceInput'
import { CountdownToggle } from './ui/CountdownToggle'
import { TimeoutHintControl } from './ui/TimeoutHintControl'
import { IgnoreMarkControl } from './ui/IgnoreMarkControl'
import { KeepAwakeControl } from './ui/KeepAwakeControl'
import { RightDock } from './ui/RightDock'
import { SpeedControl } from './ui/SpeedControl'
import { AuthModal } from './ui/AuthModal'
import { Favourites } from './ui/Favourites'
import { NoteInspector } from './ui/NoteInspector'
import { ScoreEditor } from './ui/ScoreEditor'
import { AbContextMenu, type AbMenuTarget } from './ui/AbContextMenu'
import {
  IconAlert,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconFolder,
  IconLoader,
  IconMusic,
  IconPlay,
  IconUser,
} from './ui/icons'
import { abKeyAction, type AbKeyMode } from './engine/abSegment'
import { useAuth, setAuthModalOpener, openAuthModal } from './auth'
import { loadManifest, loadLibrarySong, loadMyScores, findLibraryItemById } from './library'
import { parseShareLink } from './share'
import { autoConnectMidi } from './midi/autoConnect'
import { findAdjacentMeasureTime, findAdjacentNoteTime, notesAt, findAdjacentActiveNoteTime } from './util/navigation'
import { setupWakeLock } from './util/wakeLock'
import { ScreenController } from './led/screen/ScreenController'
import { screenRoutes } from './led/screen/screenRoute'
import { resolveScreenToken, PANEL_SCREENS, PANEL_PORTS } from './led/screen/screenConfig'
import { midiToName } from './render/colors'
import type { SongNote, NoteHit } from './types'

type Tab = 'library' | 'mine' | 'files'


/**
 * 按「最近弹过」的记录找回曲目.
 * groupId === 'mine' → 当前用户的私有谱子 (走 API); 否则走公共 manifest.
 */
async function findLibraryItem(last: { itemId: string; groupId: string }) {
  if (last.groupId === 'mine') {
    const items = await loadMyScores()
    return items.find((it) => it.id === last.itemId)
  }
  const m = await loadManifest()
  const group = m.groups.find((g) => g.id === last.groupId)
  return group?.items.find((it) => it.id === last.itemId)
}

export default function App() {
  const song = useStore((s) => s.song)
  // 主视图: 'flow' 音符下落 / 'staff' 五线谱 (用户 2026-12-06 要求)
  const viewMode = useStore((s) => s.viewMode)
  const isPlaying = useStore((s) => s.isPlaying)
  const setIsPlaying = useStore((s) => s.setIsPlaying)
  const volume = useStore((s) => s.volume)
  const transpose = useStore((s) => s.transpose)
  const currentTime = useStore((s) => s.currentTime)
  const hand = useStore((s) => s.hand)
  const setHand = useStore((s) => s.setHand)
  const keepScreenAwake = useStore((s) => s.keepScreenAwake)
  const setScreenAwakeLocked = useStore((s) => s.setScreenAwakeLocked)
  const setWakeLockSupported = useStore((s) => s.setWakeLockSupported)

  // 单例
  const bus = useMemo(() => new InputBus(), [])
  const synth = useMemo(() => new Synthesizer(), [])
  const acc = useMemo(() => new Accompaniment(), [])
  const midiInput = useMemo(() => new MidiInput(), [])
  const kbInput = useMemo(() => new KeyboardInput(), [])
  const metronome = useMemo(() => new Metronome(synth.getCtx()), [synth])
  const countdown = useMemo(() => new Countdown(), [])

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [midiOpen, setMidiOpen] = useState(false)
  // 启动后弹一下 MIDI 弹窗 (强提示用户接电钢)
  const [midiHintShown, setMidiHintShown] = useState(false)
  // 乐库 / 文件浏览器 — 悬浮弹窗 (覆盖键盘), 选定后自动关闭
  const [libraryOpen, setLibraryOpen] = useState(false)
  // 登录 / 注册 弹窗
  const [authOpen, setAuthOpen] = useState(false)
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  // 右键检视到的音符 (显示唯一编码, 点一下复制)
  const [noteHit, setNoteHit] = useState<{ hit: NoteHit; pos: { x: number; y: number } } | null>(null)
  /**
   * 右键选中的音 (下标) —— Shift+右键可以多选, 一起标「忽略」.
   *
   * 不按 Shift → 选区就是这一个音 (之前选的清掉).
   */
  const [noteSel, setNoteSel] = useState<number[]>([])
  // 谱子编辑器 —— 打开状态 + 要定位到的音符下标 (从下落色块右键跳过来)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorFocus, setEditorFocus] = useState<number | null>(null)
  /**
   * 底栏右半边 (状态栏) 折起来没有 —— 折起来进度条就能占满整行.
   *
   * ★ 2026-12-03 用户要求: 「右下角在进度条以右的部分做成可折叠」,
   *   确认过「全收起, 只留展开箭头」+「默认折叠 (记住上次选择)」.
   */
  const [statusCollapsed, setStatusCollapsed] = useState(() => readLocalFlag('piayes.ui.bottombar.v1', true))
  useEffect(() => {
    writeLocalFlag('piayes.ui.bottombar.v1', statusCollapsed)
  }, [statusCollapsed])
  // 瀑布流小节节点上的右键菜单 (设 A / B / 清除 AB)
  const [measureMenu, setMeasureMenu] = useState<AbMenuTarget | null>(null)
  /**
   * 打开谱子编辑器.
   *
 * @param focusIndex 要定位的音符下标 (= 唯一编码). 不传就是从头看.
   *
 * 打开时先把练习暂停 —— 编辑器自己会播, 两边同时发声没法听.
   */
  const openEditor = useCallback((focusIndex?: number | null) => {
    setEditorFocus(focusIndex ?? null)
    setEditorOpen(true)
    setNoteHit(null)
    if (useStore.getState().isPlaying) {
      useStore.getState().setIsPlaying(false)
    }
    playerRef.current?.pause()
  }, [])

  /**
   * 编辑器把改好的音符写回当前曲目.
   *
 * 音符按时间排序后写回 —— Player 的 Scheduler 假设 song.notes 按时间升序.
   * 顺带把 duration 更新成最后一个音的结束时间.
   *
   * ★ 改完音符 → **清掉本曲的忽略列表**: 忽略是按音符下标记的,
   *   改完谱子下标全变了, 留着就是对不上号的音 —— 清掉最保险.
   */
  const applyEditedNotes = useCallback((notes: SongNote[]) => {
    const cur = useStore.getState().song
    if (!cur) return
    let end = 0
    for (const n of notes) end = Math.max(end, n.time + n.duration)
    useStore.getState().setSong({ ...cur, notes, duration: Math.max(end, 0.1) })
    useStore.getState().setIgnoredNotes([])
  }, [])

  // 登录弹窗只挂一份, 但顶栏 / 乐库 / 文件页好几处都要能弹它 ——
  // 用模块级 opener (跟 led bus 一个套路), 免得层层传 props
  useEffect(() => {
    setAuthModalOpener((mode) => {
      setAuthMode(mode ?? 'login')
      setAuthOpen(true)
    })
    // 启动时查一次登录态 (cookie 里的 session)
    useAuth.getState().check()
    return () => setAuthModalOpener(null)
  }, [])

  // Bug #11/19 fix: global Esc handler that closes only the TOPMOST overlay.
  // Without this, simultaneous LibraryOverlay + SettingsDrawer would both close on Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // When focus is in an input/select/textarea (e.g. user is typing in the
      // LibraryOverlay search box), the first Esc should clear/leave the field,
      // not blow away the whole panel. Only close overlay when focus is elsewhere.
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      if ((e.target as HTMLElement | null)?.isContentEditable) return
      // AuthModal (z-50) > LibraryOverlay (z-40) > SettingsDrawer/StatsPopup/MidiModal (z-40).
      // Close highest-priority open overlay.
      if (authOpen) { setAuthOpen(false); e.preventDefault(); return }
      if (editorOpen) { setEditorOpen(false); e.preventDefault(); return }
      if (libraryOpen) { setLibraryOpen(false); e.preventDefault(); return }
      if (settingsOpen) { setSettingsOpen(false); e.preventDefault(); return }
      if (statsOpen) { setStatsOpen(false); e.preventDefault(); return }
      if (midiOpen) { setMidiOpen(false); e.preventDefault(); return }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [libraryOpen, settingsOpen, statsOpen, midiOpen, authOpen, editorOpen])

  const [libraryTab, setLibraryTab] = useState<Tab>('library')

  const playerRef = useRef<Player | null>(null)
  const playerApiRef = useRef<PlayerRef | null>(null)
  // autoplay 请求 (ref 而非 state, 避开 StrictMode 二次 invoke 把 state 清掉的问题)
  const pendingAutoplayRef = useRef(false)
  const requestAutoplay = useCallback(() => {
    pendingAutoplayRef.current = true
  }, [])

  // song 清空时不再自动弹乐库 — 用户自己来开 (避免每次都被弹窗打断)
  // useEffect(() => {
  //   if (!song) setLibraryOpen(true)
  // }, [song])

  // dev-only: 暴露 store 到 window, 方便 puppeteer / devtools 看实时状态
  useEffect(() => {
    // ★ 2026-11-01 修 (审核报告 §3.2 P1-8): 生产环境别把整个 store 挂到 window 上.
    if (!import.meta.env.DEV) return
    ;(window as any).__store = useStore
  }, [])

  // 自动加载: 优先用 lastPlayedList[0] (静默, 不弹任何弹窗).
  // ★ 2026-11-13: 不再 fallback 到「乐库第一首」(那是肖邦圆舞曲) ——
  //   用户要求「chopin 不要默认打开」. 没有上次记录就空着, 用户自己开乐库.
  // (可用 ?autoload=0 关闭)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('autoload') === '0') return
    const last = useStore.getState().lastPlayedList[0]
    if (last && last.kind === 'library') {
      // 静默恢复上次弹的 — 不弹库
      findLibraryItem(last)
        .then(async (item) => {
          if (!item) throw new Error('lastPlayed 找不到 item')
          // ★ 走 loadLibrarySong: 顺手记下出处 —— 否则编辑器里「存公共」
          //   不知道该覆盖哪一条, 会多存一份 (用户 2026-11-04 报的).
          await loadLibrarySong(item, last.groupId)
        })
        .catch((e) => console.warn('恢复 lastPlayed 失败:', e))
    }
  }, [])

  // ---- 分享链接 (?song=<id>&scope=public|mine) ----
  //
  // 点别人给的链接 → 直接打开那首曲子.
  // 私有谱子 (scope=mine) 要登录 —— 没登录先弹登录框, 登录完接着打开.
  const authChecked = useAuth((s) => s.checked)
  const authUser = useAuth((s) => s.user)
  const shareLinkRef = useRef(parseShareLink())
  /** 已经发起过加载 (成功或失败) —— 别再试第二次 */
  const shareLoadedRef = useRef(false)
  /** 已经弹过一次登录框 —— 别反复弹 */
  const shareLoginAskedRef = useRef(false)
  const [shareError, setShareError] = useState<string | null>(null)

  useEffect(() => {
    const link = shareLinkRef.current
    if (!link || shareLoadedRef.current) return
    // 等登录态查完 —— 私有谱子没登录就打不开
    if (!authChecked) return
    if (link.scope === 'mine' && !authUser) {
      // 没登录 → 弹登录框 (弹一次就够); 登录完这个 effect 会因为 authUser 变化再跑一遍
      if (!shareLoginAskedRef.current) {
        shareLoginAskedRef.current = true
        openAuthModal('login')
      }
      return
    }
    shareLoadedRef.current = true
    findLibraryItemById(link.scope, link.id)
      .then(async (item) => {
        if (!item) throw new Error('乐库里找不到这首曲子')
        const groupId = link.scope === 'mine' ? 'mine' : (item.groupId ?? '')
        await loadLibrarySong(item, groupId)
        useStore.getState().addLastPlayed({
          kind: 'library',
          itemId: item.id,
          groupId,
          title: item.title,
          composer: item.composer,
          at: Date.now(),
        })
      })
      .catch((e) => {
        console.warn('打开分享链接失败:', e)
        setShareError((e as Error).message)
      })
  }, [authChecked, authUser])

  // 倒计时订阅
  useEffect(() => {
    const unsub = countdown.subscribe((step) => {
      useStore.getState().setCountdown(step)
    })
    return unsub
  }, [countdown])

  // 屏幕常亮 —— 练琴时人离得远, 屏幕一黑就看不见瀑布和灯带提示了.
  // (浏览器不支持 / 申请被拒 → 什么都不发生, 不影响别的功能.)
  // ★ 2026-12-02: 改成跟着「屏幕常亮」开关走 —— 以前是无条件申请.
  useEffect(() => {
    if (!keepScreenAwake) {
      setScreenAwakeLocked(false)
      return
    }
    return setupWakeLock((locked, supported) => {
      setScreenAwakeLocked(locked)
      setWakeLockSupported(supported)
    })
  }, [keepScreenAwake, setScreenAwakeLocked, setWakeLockSupported])

  // 重建 player
  useEffect(() => {
    if (!song) {
      playerRef.current?.pause()
      playerRef.current = null
      return
    }

    const player = new Player(
      song,
      synth,
      acc,
      metronome,
      countdown,
      // 顺便算一次「有新数据」—— 面板空闲熄屏后, 放曲子也要能把它点亮.
      () => screenRef.current?.notifyActivity(),
    )
    playerRef.current = player
    // 当前曲目里被标成「忽略」的音 —— 跟弹判定时不算数
    player.setIgnoredNotes(useStore.getState().ignoredNotes)
    playerApiRef.current = {
      getPressedNotes: () => player.getPressedNotes(),
      getPlayingNotes: () => player.getPlayingNotes(),
      isFrozen: () => player.isFrozen(),
      getWaitTarget: () => player.getWaitTarget(),
      getNoteStates: () => player.getNoteStates(),
      getCurrentTime: () => player.getCurrentTime(),
      // 超时提示 (2026-12-02): 网页端和点阵屏读**同一份** elapsed → 相位一致.
      getTimeoutHints: () => player.getTimeoutHints(),
    }
    bus.setHandler((e) => player.handleInput(e))
    // 按当前 inputSource 走 (而不是 hardcode kbInput) — 之前 hardcode 导致
    // 自动连接 MIDI 后, 切歌 (song 变 → 重建 player) 时 bus.use(kbInput) 把 midiInput 覆盖回键盘,
    // 用户在 wait 模式按 MIDI 琴键无响应, 看起来像 wait 失效.
    const inputSource = useStore.getState().inputSource
    bus.use(inputSource === 'midi' ? midiInput : kbInput)
    player.syncVolume()
    player.syncTranspose()

    // 消费挂起标志: 双击 / 自动加载时, 新 player 就绪后立即开始.
    if (pendingAutoplayRef.current) {
      queueMicrotask(() => {
        pendingAutoplayRef.current = false
      })
      player.play()
      setIsPlaying(true)
    }

    return () => {
      player.pause()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song, kbInput])

  // 换曲子 → 右键选区作废 (选中的下标是上一首曲子的)
  useEffect(() => {
    setNoteSel([])
    setNoteHit(null)
  }, [song])

  // 忽略列表变了 → 告诉 player (换标记后立刻生效, 不用重开曲子)
  const ignoredNotes = useStore((s) => s.ignoredNotes)
  useEffect(() => {
    playerRef.current?.setIgnoredNotes(ignoredNotes)
  }, [ignoredNotes, song])

  // 独立同步 inputSource → bus.use.
  // 之前依赖 player effect 来 setBus 用 kbInput, 切歌时若 inputSource='midi' 会覆盖 MIDI.
  // 现在独立追踪: inputSource 变就重连 (player 不重建, 不会丢 currentTime).
  const inputSource = useStore((s) => s.inputSource)
  useEffect(() => {
    bus.use(inputSource === 'midi' ? midiInput : kbInput)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputSource])

  // 同步 volume / transpose (waitMs 不再需要同步, PlayAlong 内部无此参数)
  useEffect(() => {
    if (playerRef.current) {
      playerRef.current.syncVolume()
      playerRef.current.syncTranspose()
    }
  }, [volume, transpose])

  // 页面隐藏兜底
  useEffect(() => {
    const onHide = () => {
      acc.panic()
      synth.stopAll()
    }
    window.addEventListener('pagehide', onHide)
    window.addEventListener('beforeunload', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('beforeunload', onHide)
      onHide()
    }
  }, [acc, synth])

  /* ── LED 点阵屏 (HUB75 面板) ──────────────────────────────────────
     跟灯带是**两条独立的路**: 点阵屏走树莓派端口 8081 (matrix_server),
     推的是整屏 RGB888 图像帧; 灯带走 8080, 推的是「第几颗灯什么颜色」.
     所以这里自己连自己推, 不复用灯带那套 transport. */

  const ledScreenEnabled = useStore((s) => s.ledScreenEnabled)
  const ledScreenHost = useStore((s) => s.ledScreenHost)
  const ledScreenToken = useStore((s) => s.ledScreenToken)
  const ledScreenFps = useStore((s) => s.ledScreenFps)
  const ledScreenBrightness = useStore((s) => s.ledScreenBrightness)
  const ledScreenKeyboardH = useStore((s) => s.ledScreenKeyboardH)
  const ledScreenNoteScale = useStore((s) => s.ledScreenNoteScale)
  const ledScreenNoteDim = useStore((s) => s.ledScreenNoteDim)
  const ledScreenRotate180 = useStore((s) => s.ledScreenRotate180)
  const ledScreenTestMode = useStore((s) => s.ledScreenTestMode)
  const ledScreenColors = useStore((s) => s.ledScreenColors)
  const ledScreenSleepMinutes = useStore((s) => s.ledScreenSleepMinutes)
  const ledScreenDirect = useStore((s) => s.ledScreenDirect)
  const setLedScreenConnected = useStore((s) => s.setLedScreenConnected)
  const setLedScreenError = useStore((s) => s.setLedScreenError)
  const setLedScreenAsleep = useStore((s) => s.setLedScreenAsleep)
  const setLedScreenRoute = useStore((s) => s.setLedScreenRoute)

  const screenRef = useRef<ScreenController | null>(null)

  useEffect(() => {
    if (!ledScreenEnabled) {
      screenRef.current?.stop()
      screenRef.current = null
      setLedScreenConnected(false)
      setLedScreenError(null)
      setLedScreenRoute(null)
      return
    }
    const ctrl = new ScreenController({
      // 依次尝试的路线: 直连树莓派 (局域网, ~23ms) -> 公网反代 (~462ms).
      // 直连被浏览器拦 (没给「本地网络访问」权限) 就自动退到反代.
      routes: screenRoutes({
        host: ledScreenHost,
        pageProtocol: window.location.protocol,
        pageHost: window.location.host,
        preferDirect: ledScreenDirect,
      }),
      token: resolveScreenToken(ledScreenToken),
      fps: ledScreenFps,
      // 面板的版面是**接线的事实** —— 四块屏 1x4 横排, 两个 HUB75 口.
      // 设置里不再让用户选 (选错了树莓派那边得重配, 表现是半个面板不亮).
      screens: PANEL_SCREENS,
      ports: PANEL_PORTS,
      brightness: ledScreenBrightness,
      // 左右方向前端不管了 —— 链的进线在哪边是接线的事, 树莓派那边配
      // MATRIX_CHAIN_REV 去倒对应那条链的屏序.
      // 面板倒装 (行 0 在下边) 已经写死在 ScreenController 里,
      // 设置里只剩「整体旋转 180°」.
      rotate180: ledScreenRotate180,
      // 自检模式: 全屏纯色轮播 (查坏点), 由下面的 effect 切换
      testMode: ledScreenTestMode,
      // 空闲多久熄屏 (0 = 不熄屏)
      sleepMinutes: ledScreenSleepMinutes,
      // 休眠状态给界面显示「已休眠」
      onSleep: (asleep) => setLedScreenAsleep(asleep),
      // 每帧现取 —— 播放器的时间是连续的, store 的 currentTime 只到 10Hz.
      getSource: () => {
        const st = useStore.getState()
        return {
          song: st.song,
          t: renderTime(playerRef.current, st.currentTime),
          practiceHand: st.hand,
          pressed: playerRef.current?.getPressedNotes() ?? new Set<number>(),
          transpose: st.transpose,
          noteStates: playerRef.current?.getNoteStates?.() ?? new Map(),
          // 超时提示 (2026-12-02): 面板上闪的音 = 网页上闪的音 (同一份 elapsed).
          timeoutHints: playerRef.current?.getTimeoutHints?.() ?? new Map<number, number>(),
          hintStyle: st.timeoutHintStyle,
          hintPeak: st.timeoutHintBrightness,
          // 忽略样式: 选「虚框」时面板上也画空心框.
          ignored: ignoredNoteSet(st.ignoredNotes),
          ignoreStyle: st.ignoreMarkStyle,
        }
      },
      onStatus: (connected, error, route) => {
        setLedScreenConnected(connected)
        setLedScreenError(error)
        setLedScreenRoute(route?.kind ?? null)
      },
    })
    screenRef.current = ctrl
    // 重连时把当前的版面带上去 (否则会退回默认的 16 行琴键区)
    ctrl.setLayout({
      keyboardH: ledScreenKeyboardH,
      noteScale: ledScreenNoteScale,
      noteDim: ledScreenNoteDim / 100,
    })
    // 配色同理 —— 刷新页面后别退回默认配色
    ctrl.setColors(ledScreenColors)
    ctrl.start()
    return () => {
      ctrl.stop()
      if (screenRef.current === ctrl) screenRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ledScreenEnabled,
    ledScreenHost,
    ledScreenToken,
    // 改了「直连优先」要重连 (路线变了) —— 屏幕会黑一下, 这是预期的.
    ledScreenDirect,
    setLedScreenConnected,
    setLedScreenError,
    setLedScreenRoute,
  ])

  // 帧率改了不用重连 —— 控制器自己调就行 (重连会让屏幕黑一下).
  useEffect(() => {
    screenRef.current?.setFps(ledScreenFps)
  }, [ledScreenFps])

  // 亮度同理: 树莓派按帧缩放, 拖滑块实时生效, 不会重连也不会黑一下.
  useEffect(() => {
    screenRef.current?.setBrightness(ledScreenBrightness)
  }, [ledScreenBrightness])

  // 版面 (琴键区高度 / 音符大小 / 未来音亮度) 改了同理 —— 渲染器下一帧就换.
  useEffect(() => {
    screenRef.current?.setLayout({
      keyboardH: ledScreenKeyboardH,
      noteScale: ledScreenNoteScale,
      noteDim: ledScreenNoteDim / 100,
    })
  }, [ledScreenKeyboardH, ledScreenNoteScale, ledScreenNoteDim])

  // 整体旋转 180° 同理 —— 下一帧就换, 不用重连.
  useEffect(() => {
    screenRef.current?.setRotate180(ledScreenRotate180)
  }, [ledScreenRotate180])

  // 配色同理 —— 下一帧就换, 不用重连.
  useEffect(() => {
    screenRef.current?.setColors(ledScreenColors)
  }, [ledScreenColors])

  // 自检模式 (查坏点) —— 只是换一种帧推出去, 不用重连也不重新 init.
  useEffect(() => {
    screenRef.current?.setTestMode(ledScreenTestMode)
  }, [ledScreenTestMode])

  // 休眠时长改了 —— 控制器自己换, 不用重连.
  useEffect(() => {
    screenRef.current?.setSleepMinutes(ledScreenSleepMinutes)
  }, [ledScreenSleepMinutes])

  // ★ 2026-11-25 用户要求: 面板空闲就熄屏, 收到音符 (弹琴 / 放曲子) 点亮.
  //
  // 「有新数据」= 有音符事件:
  //   - 弹琴 (MIDI / 电脑键盘) —— 走 InputBus, source='input';
  //   - 放曲子 (播放/重放) —— 走 Player 的回调 (App.tsx 上面那个 onNoteOn);
  //     曲子里的音到了就发一条, 面板被点亮.
  //
  // 两条路都要: 放曲子的播放事件走 Player 的回调 (不走 bus),
  // 所以那边也补一次 notifyActivity.
  useEffect(() => {
    const off = bus.addHandler((e) => {
      if (e.type !== 'down') return
      screenRef.current?.notifyActivity()
    })
    return off
  }, [bus])

  // ★ 2026-12-03: AB 段 (练一段) 的快捷键.
  //
  //   Ctrl+←/→        AB 段向左/向右**扩**一小节
  //   Ctrl+Shift+←/→  AB 段向左/向右**缩**一小节
  //   Alt+←/→         挪 **A 旗子** (B 不动)
  //   Alt+Shift+←/→  挪 **B 旗子** (A 不动)
  //
  // 全部吸附到小节起点. 还没设过 AB 时, Ctrl+←/→ 以**当前小节**为起点建一段
  // (A = 当前小节, B = 下一小节) —— 第一次按就是「从这里开始练」.
  //
  // 返回 true = 这个键被 AB 吃了 (调用方 preventDefault).
  const handleAbKey = (e: KeyboardEvent): boolean => {
    const ctrl = e.ctrlKey || e.metaKey
    const alt = e.altKey
    if (!ctrl && !alt) return false
    const st = useStore.getState()
    const song = st.song
    if (!song) return false
    const dir: 1 | -1 = e.key === 'ArrowRight' ? 1 : -1
    const shift = e.shiftKey
    // Ctrl = 扩/缩整个段; Alt = 挪单个旗子
    const mode: AbKeyMode = ctrl
      ? shift
        ? 'shrink'
        : 'expand'
      : shift
        ? 'flag-b'
        : 'flag-a'

    const cur = playerRef.current?.getCurrentTime() ?? st.currentTime
    const action = abKeyAction(st.abA, st.abB, song, cur, mode, dir)
    if (!action) return false
    if (action.kind === 'create') {
      st.setAbPoint('a', action.a)
      st.setAbPoint('b', action.b)
    } else {
      st.setAbPoint(action.which, action.time)
    }
    return true
  }

  // 全局快捷键
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      // ★ 2026-12-03: AB 段的快捷键 (Ctrl / Alt + 方向键) —— 必须在下面那句
      // 「ctrl/alt 一律不管」的前面处理, 否则永远轮不到它们.
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (handleAbKey(e)) {
          e.preventDefault()
          return
        }
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      // 谱子编辑器开着的时候, 快捷键归它 (空格 = 播放, ↑↓ = 改音高…)
      if (editorOpen) return
      if (e.key === ' ') {
        e.preventDefault()
        if (isPlaying) handlePause()
        else handlePlay()
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault()
        handleRestart()
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault()
        const seq = ['playback', 'both', 'right', 'left'] as const
        const next = seq[(seq.indexOf(hand) + 1) % seq.length]
        setHand(next)
        // 修 #11 + 同 onPick: 切到 practice 模式自动开 wait
        if (next !== 'playback' && !useStore.getState().wait) {
          useStore.getState().setWaitUserOverride(true)
        }
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
        else document.documentElement.requestFullscreen().catch(() => {})
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault()
        setLibraryOpen((v) => !v)
      } else if (e.key === 'v' || e.key === 'V') {
        // 主视图切换: 音符下落 <-> 五线谱 (用户 2026-12-06 要求)
        e.preventDefault()
        const vm = useStore.getState().viewMode
        useStore.getState().setViewMode(vm === 'staff' ? 'flow' : 'staff')
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        // ← / →: 跳到上/下一个 note.
        // - 没按 Shift: 只跳 active-hand note (跟 practice 模式对齐, 避免跳到 non-active
        //   的 note 后 visual 不动 — 修 #18: wait 模式 ← 跳到 non-active 位置后, 因
        //   required 空不 frozen 但也不显示 wait target, 用户感觉「卡死」)
        // - 按了 Shift: 跳任意 note (用于跳过特殊位置, e.g. 想跳到左手伴奏上的某个音)
        if (!playerRef.current || !song) return
        const curT = playerRef.current.getCurrentTime()
        const dir = e.key === 'ArrowRight' ? 1 : -1
        const t = e.shiftKey
          ? findAdjacentNoteTime(song, curT, dir)
          : findAdjacentActiveNoteTime(song, curT, dir, useStore.getState().hand)
        if (t === null) return
        e.preventDefault()
        const wasPlaying = isPlaying
        playerRef.current.seek(t)
        if (wasPlaying) playerRef.current.play()
        // 暂停时: 短暂预览这个位置的 note, 让用户「听到」自己跳到了哪
        if (!wasPlaying) playerRef.current.previewNotes(notesAt(song, t, 0.05))
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // ↑ / ↓: 跳到上/下一小节 (大跨步)
        if (!playerRef.current || !song) return
        const curT = playerRef.current.getCurrentTime()
        const t = findAdjacentMeasureTime(song, curT, e.key === 'ArrowDown' ? 1 : -1)
        if (t === null) return
        e.preventDefault()
        const wasPlaying = isPlaying
        playerRef.current.seek(t)
        if (wasPlaying) playerRef.current.play()
        if (!wasPlaying) playerRef.current.previewNotes(notesAt(song, t, 0.5))
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        // Backspace / Delete: 强制跳过所有卡住的 required (解冻 + 跳到下一个 note)
        // 用途: 用户不想弹某个 note / 系统卡了 / MIDI 键盘没响应
        if (!playerRef.current || !song) return
        // 抢先模式 (单手): 伴奏 1× 走, 跳播放头会打乱伴奏 → 只把**游标**往前挪
        if (playerRef.current.skipLeadNote()) {
          e.preventDefault()
          return
        }
        if (!playerRef.current.isFrozen()) return // 只在冻住时才有意义
        e.preventDefault()
        const curT = playerRef.current.getCurrentTime()
        const t = findAdjacentNoteTime(song, curT, 1)
        const wasPlaying = isPlaying
        if (t !== null) playerRef.current.seek(t)
        else playerRef.current.seek(curT + 1) // 没下一个就 +1s
        if (wasPlaying) playerRef.current.play()
        if (!wasPlaying && t !== null) playerRef.current.previewNotes(notesAt(song, t, 0.3))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, hand, song, editorOpen])

  // 启动后, 第一次发现 MIDI Out 还没配置, 自动弹出连接弹窗
  // 改进: 监听 acc.onDisconnect —— 设备中途掉了 (USB 松了 / 蓝牙断) 也立刻弹
  useEffect(() => {
    const handler = () => {
      console.warn('[midi] output device disconnected')
      // 断开: 保留用户选的 id (便于自动重连), 只把运行时状态标成断开 (spec P1-12)
      useStore.getState().setMidiOutputConnected(false)
      setMidiOpen(true)
    }
    acc.onDisconnect = handler
    return () => { acc.onDisconnect = null }
  }, [acc])

  // MIDI Out 运行时连接状态 -> store (spec P1-12).
  // acc 是唯一真相: 连上 / send 失败 / 设备 state 变化 都从它出来.
  useEffect(() => {
    acc.onConnectionChange = (c) => useStore.getState().setMidiOutputConnected(c)
    return () => { acc.onConnectionChange = null }
  }, [acc])

  // 启动时: 试一次自动连接. 成功就静默 (不弹窗), 失败再弹出来让用户手动点.
  // Web MIDI 需要 user gesture, 部分浏览器在 DOMContentLoaded 后几百 ms 调
  // navigator.requestMIDIAccess() 仍允许 (同一 page load 内的 microtask 算手势上下文),
  // 失败的话会落到 setMidiOpen(true) 让用户点一下, 之后 acc.onDisconnect / 设备热插
  // 也会自动 re-pick.
  useEffect(() => {
    if (midiHintShown) return
    let cancelled = false
    const t = setTimeout(async () => {
      if (cancelled) return
      // 已经有 out (老页面热刷 state 没清) 就别再调一次
      if (useStore.getState().midiOutputId !== null) {
        setMidiHintShown(true)
        return
      }
      const result = await autoConnectMidi({ midiInput, acc, bus })
      if (cancelled) return
      if (result.ok) {
        console.warn('[midi] auto-connected:', result)
        setMidiOpen(false)
      } else {
        console.warn('[midi] auto-connect failed:', result.reason)
        setMidiOpen(true)
      }
      setMidiHintShown(true)
    }, 800)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [midiHintShown, midiInput, acc, bus])

  const handleRestart = () => {
    if (!playerRef.current || !song) return
    // 重播 = 强制清灯 (用户要求: "刷新曲目应该强制清除当前的灯光").
    playerRef.current.restart()
    setIsPlaying(true)
  }
  const handlePlay = () => {
    if (!playerRef.current || !song) return
    // 曲子已经放完了 → 再按播放 = 从头开始 (2026-11-20 用户要求).
    // 不然在结尾处按一下什么也不会发生 (播放器已经停在末尾了).
    //
    // 走 handleRestart() 而不是直接 player.restart(): 重播要把灯带整个清干净
    // (包括 pre-scanner 的游标), 那套清灯逻辑 handleRestart 里已经齐了.
    if (useStore.getState().songEnded) {
      handleRestart()
      return
    }
    playerRef.current.play()
    setIsPlaying(true)
  }
  const handlePause = () => {
    playerRef.current?.pause()
    setIsPlaying(false)
  }
  const handleSeek = (t: number) => {
    playerRef.current?.seek(t)
    // 跳转后立刻清掉旧灯 (Player.pause 会发 onNoteOff, 但有 60ms grace, 这里直接 allOff 立即干净)
    if (isPlaying && playerRef.current) playerRef.current.play(false)
  }

  const duration = song?.duration ?? 0

  // ★ 2026-12-05: **必须登录才能用** (规格 F-cloud-truth-local-cache 决策 3).
  //   服务端把 /library/* 收紧了 (匿名 → 401), 所以前端没登录时干脆只渲染
  //   登录界面 —— 乐库、曲子、个人数据一律不加载.
  //   登录状态查完之前也先挡着 (免得先弹一堆「加载失败」).
  if (!authChecked || !authUser) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4 bg-bg text-text select-none">
        <div className="text-lg font-semibold">Piayes · 派亚</div>
        <div className="text-sm text-muted">登录后开始练琴</div>
        <button
          onClick={() => openAuthModal('login')}
          className="px-4 py-2 rounded-lg bg-accent text-bg text-sm font-medium hover:opacity-90 transition"
        >
          登录
        </button>
        <AuthModal
          open={authOpen}
          onClose={() => setAuthOpen(false)}
          defaultTab={authMode}
        />
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col bg-bg text-text select-none">
      {/* ★ 2026-11-14 用户要求: 「全屏只是页面全屏, 内容不需要隐藏」
          —— 顶栏 / 练习条 / 底栏全屏时照样显示, 全屏只是把浏览器自己的
          地址栏那些收起来. 以前全屏时把它们全藏了, 顶栏里的全屏按钮
          也跟着没了, 只能靠页面角落那个浮动的退出按钮. */}
      <TopBar
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenMidi={() => setMidiOpen(true)}
        onOpenLibrary={() => setLibraryOpen(true)}
      />

      {/* 练习控制条.
          ★ 分组: 原来每个控件之间夹一根 <div className="w-px bg-border"> 竖线,
            一旦换行, 竖线会孤零零留在上一行末尾 (悬空分隔线), 下一行开头
            又孤零零一根 —— 看着像坏掉了. 现在改成「控件成组 + 组间留白」:
            换行只会整组换, 不会再有悬空的线.
          ★ 2026-12-02 用户报「设置会变成两行」—— 组间距从 gap-x-6 一路收到 gap-x-2,
            新加的三个控件也做成紧凑版 (小一号分段按钮 / 窄滑块 / 下拉框),
            手别那边的说明文字在窄屏只留图标 —— 一整行在 1280 宽的屏上放得下. */}
      <div className="min-h-10 px-4 py-1.5 border-b border-border bg-bg/60 flex flex-wrap items-center gap-x-2 gap-y-1">
        <HandSelector />
        <div className="flex items-center gap-3 shrink-0">
          <WaitToggle />
          <LeadToggle />
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <ToleranceInput />
          <CountdownToggle />
          <SpeedControl />
        </div>
        {/* ★ 2026-12-02: 超时提示 / 忽略样式 / 屏幕常亮 —— 都在练习条上.
            「忽略样式」原来在设置抽屉里 (用户要求挪到首页), 顺手统一放这一组. */}
        <div className="flex items-center gap-2 shrink-0">
          <TimeoutHintControl />
          <IgnoreMarkControl />
          <KeepAwakeControl />
        </div>
      </div>

      {/* 主体 */}
      <div className="flex-1 flex overflow-hidden min-h-0">
        <div className="flex-1 flex flex-col min-w-0 bg-bg">
          <div className="flex-1 relative min-h-0">
            {/* 主视图切换 (用户 2026-12-06 要求): 音符下落 <-> 五线谱.
                staff 视图自己管滚动 (跟着播放头走), 所以这里不给它画布尺寸. */}
            {viewMode === 'staff' ? (
              <Suspense
                fallback={
                  <div className="absolute inset-0 grid place-items-center text-xs text-muted">
                    五线谱加载中…
                  </div>
                }
              >
                <StaffView playerRef={playerApiRef} />
              </Suspense>
            ) : (
            <FallingNotes
              playerRef={playerApiRef}
              bus={bus}
              synth={synth}
              onNoteRightClick={(hit, pos, shift) => {
                setNoteSel((prev) => {
                  if (!shift) return [hit.index]
                  // Shift+右键 → 加进 / 移出选区 (多选几个音一起标)
                  return prev.includes(hit.index)
                    ? prev.filter((i) => i !== hit.index)
                    : [...prev, hit.index]
                })
                setNoteHit({ hit, pos })
              }}
              onMeasureRightClick={(node, pos) => {
                // ★ 2026-12-03: 「设置为 A 时就是小节起点, 设置为 B 时就是小节的末尾」
                setMeasureMenu({
                  x: pos.x,
                  y: pos.y,
                  time: node.time,
                  aTime: node.time,
                  bTime: node.end,
                  label: `第 ${node.number} 小节`,
                })
              }}
            />
            )}
            <NoteInspector
              hit={noteHit?.hit ?? null}
              pos={noteHit?.pos ?? null}
              selection={noteSel}
              allIgnored={
                noteSel.length > 0 && noteSel.every((i) => ignoredNotes.includes(i))
              }
              ignoredCount={ignoredNotes.length}
              onToggleIgnore={() => {
                const allIgnored =
                  noteSel.length > 0 && noteSel.every((i) => ignoredNotes.includes(i))
                // 全都标过了 → 取消; 否则 → 全标上
                const next = allIgnored
                  ? ignoredNotes.filter((i) => !noteSel.includes(i))
                  : [...ignoredNotes, ...noteSel]
                useStore.getState().setIgnoredNotes(next)
              }}
              onClearAll={() => useStore.getState().clearIgnoredNotes()}
              onClose={() => setNoteHit(null)}
              onEdit={(hit) => openEditor(hit.index)}
            />
            <WrongToast />
            {/* 右下角浮动按钮列: 乐库 / 统计 / 音量 (2026-11-14 用户要求:
                乐库和统计从顶栏挪下来, 跟音量一样收成圆按钮) */}
            <RightDock
              onOpenLibrary={() => setLibraryOpen(true)}
              onOpenStats={() => setStatsOpen(true)}
            />
            <CountdownOverlay />
            {!song && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="bg-bg/80 backdrop-blur px-4 py-2 rounded-lg text-muted text-sm border border-border">
                  点右下角的「乐库」选一首, 或拖入 .mid / .xml 文件
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 乐库浮层 —— 一直挂着.
            以前只在非全屏时渲染, 于是全屏里按 B 把状态切了却什么也没出现
            (键盘 handler 一直在跑, 面板就是不显示) —— 白按一下. */}
        <LibraryOverlay
          open={libraryOpen}
          onClose={() => setLibraryOpen(false)}
          tab={libraryTab}
          setTab={setLibraryTab}
          onLoaded={() => setLibraryOpen(false)}
          onPlayNow={requestAutoplay}
          onEditScore={() => openEditor(null)}
          isPlaying={isPlaying}
          onTogglePlay={() => {
            // 从 store 直读, 避免闭包陷阱 — 「播放中」状态在 setIsPlaying 后是新的
            if (useStore.getState().isPlaying) handlePause()
            else handlePlay()
          }}
        />
      </div>

      {/* 底栏 (Transport + StatusBar 同一行)
          ★ 2026-12-03 用户要求: 右半边 (状态栏) 可折叠, 默认折叠 ——
          折起来进度条就能占满整行. 只留一个箭头按钮切换. */}
      <div className="h-11 border-t border-border bg-panel/40 backdrop-blur flex items-center gap-2 px-3">
        <div className="flex-1 min-w-0">
          <Transport
            onPlay={handlePlay}
            onPause={handlePause}
            onRestart={handleRestart}
            onSeek={handleSeek}
            duration={duration}
            currentTime={currentTime}
          />
        </div>
        {!statusCollapsed && (
          <>
            <div className="h-5 w-px bg-border" />
            <StatusBar />
          </>
        )}
        <button
          onClick={() => setStatusCollapsed((v) => !v)}
          className="size-7 shrink-0 grid place-items-center rounded-lg text-muted hover:text-text hover:bg-raised transition-colors"
          title={statusCollapsed ? '展开状态栏 (得分 / 连接状态)' : '收起状态栏 —— 进度条变长'}
          aria-label={statusCollapsed ? '展开状态栏' : '收起状态栏'}
          aria-expanded={!statusCollapsed}
        >
          {statusCollapsed ? <IconChevronLeft size={14} /> : <IconChevronRight size={14} />}
        </button>
      </div>

      {/* 瀑布流左边小节号上的右键菜单 (设 A / 设 B / 清除 AB) */}
      <AbContextMenu target={measureMenu} onClose={() => setMeasureMenu(null)} />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
      <StatsPopup
        open={statsOpen}
        onClose={() => setStatsOpen(false)}
        onRetry={() => {
          handleRestart()
          setStatsOpen(false)
        }}
      />
      <MidiModal
        open={midiOpen}
        onClose={() => setMidiOpen(false)}
        midiInput={midiInput}
        acc={acc}
        bus={bus}
        kbInput={kbInput}
      />
      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        defaultTab={authMode}
      />
      <ScoreEditor
        open={editorOpen}
        song={song}
        focusIndex={editorFocus}
        synth={synth}
        midiOut={acc}
        onClose={() => setEditorOpen(false)}
        onApply={applyEditedNotes}
      />
      {/* 分享链接打不开时的提示 (比如那首曲子已经不在乐库里了) */}
      {shareError && (
        <div className="fixed bottom-14 left-1/2 -translate-x-1/2 z-[60] px-3 py-2 rounded-lg bg-panel border border-miss/50 text-miss text-xs shadow-xl flex items-center gap-2">
          <IconAlert size={13} />
          分享链接打不开: {shareError}
          <button
            onClick={() => setShareError(null)}
            className="text-muted hover:text-text"
            aria-label="关闭提示"
          >
            <IconClose size={12} />
          </button>
        </div>
      )}
    </div>
  )
}

// 乐库 / 文件浏览器 浮窗
// 设计: 占满整个屏幕顶部, 选定音乐后自动隐藏. 顶部有「上次弹过」快捷入口.
function LibraryOverlay({
  open,
  onClose,
  tab,
  setTab,
  onLoaded,
  onPlayNow,
  onEditScore,
  isPlaying,
  onTogglePlay,
}: {
  open: boolean
  onClose: () => void
  tab: Tab
  setTab: (t: Tab) => void
  onLoaded?: () => void
  onPlayNow?: () => void
  /** 右键曲目 → 打开谱子编辑器 */
  onEditScore?: () => void
  isPlaying?: boolean
  onTogglePlay?: () => void
}) {

  if (!open) return null
  return (
    <>
      {/* 背景遮罩 — 点击关闭 */}
      <div
        className="fixed inset-0 z-30 bg-black/20 animate-in fade-in"
        onClick={onClose}
        aria-hidden
      />
      {/* 浮窗主体 — 顶部 100% 高度, 全屏覆盖 */}
      <div
        className="fixed inset-y-0 right-0 z-40 w-[380px] max-w-[92vw] h-full bg-panel border-l border-border shadow-2xl shadow-black/40 flex flex-col overflow-hidden animate-in slide-in-from-right"
        role="dialog"
        aria-label="乐库"
      >
        <div className="flex items-center border-b border-border bg-panel/60 shrink-0">
          <TabBtn on={tab === 'library'} onClick={() => setTab('library')}>
            <IconMusic size={13} aria-hidden />
            乐库
          </TabBtn>
          <TabBtn on={tab === 'mine'} onClick={() => setTab('mine')}>
            <IconUser size={13} aria-hidden />
            我的
          </TabBtn>
          <TabBtn on={tab === 'files'} onClick={() => setTab('files')}>
            <IconFolder size={13} aria-hidden />
            文件
          </TabBtn>
          <div className="flex-1" />
          <button
            onClick={onClose}
            className="size-7 m-1 grid place-items-center rounded-lg text-muted hover:text-text hover:bg-raised transition-colors"
            title="关闭 (Esc)"
            aria-label="关闭"
          >
            <IconClose size={14} />
          </button>
        </div>
        {/* 上次弹过 — 顶置快捷入口, library kind 可一键跳回去 */}
        <LastPlayedBanner onLoaded={onLoaded} onPlayNow={onPlayNow} />
        <div className="flex-1 overflow-y-auto scroll-contain px-4 py-3">
          {tab === 'files' ? (
            <FilePicker />
          ) : (
            <>
              {/* 收藏夹 —— 紧跟在上面的「最近」下面, 默认收起 */}
              <Favourites onLoaded={onLoaded} onPlayNow={onPlayNow} />
              <Library
                scope={tab === 'mine' ? 'mine' : 'public'}
                onLoaded={onLoaded}
                onPlayNow={onPlayNow}
                isPlaying={isPlaying}
                onEditScore={onEditScore}
                onTogglePlay={onTogglePlay}
              />
            </>
          )}
        </div>
      </div>
    </>
  )
}

function TabBtn({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-2 text-sm transition-colors border-b-2 inline-flex items-center gap-1.5 ${
        on
          ? 'border-accent text-text font-semibold'
          : 'border-transparent text-muted hover:text-text'
      }`}
    >
      {children}
    </button>
  )
}

// 「最近弹过」顶置 banner — 最多 5 个 library kind. 点击加载, 右侧 ▶ 加载并播放.
// 不渲染 file kind (没法还原). 失败时显示在那一行的右侧.
function LastPlayedBanner({
  onLoaded,
  onPlayNow,
}: {
  onLoaded?: () => void
  onPlayNow?: () => void
}) {
  const list = useStore((s) => s.lastPlayedList)
  const clearLastPlayed = useStore((s) => s.clearLastPlayed)
  if (list.length === 0) return null

  return (
    <div className="border-b border-border bg-accent/5 shrink-0">
      <div className="px-4 py-1.5 flex items-center gap-2">
        <span className="text-muted text-xs uppercase tracking-wider shrink-0">最近</span>
        <span className="text-xs text-muted/60 shrink-0">({list.length}/5)</span>
        <span className="flex-1" />
        <button
          onClick={clearLastPlayed}
          className="size-6 grid place-items-center rounded-md text-muted hover:text-text hover:bg-raised shrink-0 transition-colors"
          title="清空最近"
          aria-label="清空最近弹过的记录"
        >
          <IconClose size={12} />
        </button>
      </div>
      <div className="px-2 pb-2 flex flex-col gap-1 max-h-64 overflow-y-auto scroll-contain">
        {list.filter((lp) => lp.kind === 'library').map((lp) => (
          <LastPlayedRow
            key={`${lp.groupId}/${lp.itemId}`}
            lp={lp}
            onLoaded={onLoaded}
            onPlayNow={onPlayNow}
          />
        ))}
      </div>
    </div>
  )
}

function LastPlayedRow({
  lp,
  onLoaded,
  onPlayNow,
}: {
  lp: { kind: 'library'; itemId: string; groupId: string; title: string; composer: string; at: number }
  onLoaded?: () => void
  onPlayNow?: () => void
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async (autoPlay: boolean) => {
    setLoading(true)
    setError(null)
    try {
      const item = await findLibraryItem(lp)
      if (!item) {
        setError('找不到这首了')
        return
      }
      await loadLibrarySong(item, lp.groupId)
      useStore.getState().addLastPlayed({ ...lp, at: Date.now() }) // 移到最前 + 刷新时间
      if (autoPlay) onPlayNow?.()
      onLoaded?.()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex items-center gap-2 px-2 py-1 rounded hover:bg-accent/10 group">
      <span className="text-accent/70 shrink-0" aria-hidden>
        <IconMusic size={15} />
      </span>
      <button
        onClick={() => load(false)}
        disabled={loading}
        className="min-w-0 flex-1 text-left disabled:opacity-50"
        title={`${lp.composer} · ${formatTimeAgo(lp.at)}`}
      >
        <div className="font-medium text-text truncate text-sm">{lp.title}</div>
        <div className="text-xs text-muted truncate">{lp.composer} · {formatTimeAgo(lp.at)}</div>
      </button>
      {error && (
        <div className="text-xs text-miss shrink-0 inline-flex items-center gap-1">
          <IconAlert size={12} />
          {error}
        </div>
      )}
      <button
        onClick={() => load(true)}
        disabled={loading}
        className="size-7 grid place-items-center rounded text-muted hover:text-accent hover:bg-bg opacity-0 group-hover:opacity-100 disabled:opacity-50 shrink-0"
        title="加载并播放"
        aria-label={`加载并播放 ${lp.title}`}
      >
        {loading ? <IconLoader size={14} className="anim-spin" /> : <IconPlay size={14} />}
      </button>
    </div>
  )
}

function formatTimeAgo(ts: number): string {
  const diff = Date.now() - ts
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d} 天前`
  return new Date(ts).toLocaleDateString()
}

/**
 * Wrong-press toast. Shows when store.lastWrongMidi changes, fades via CSS in 1.5s.
 * Uses key={lastWrongAt} so React unmounts/remounts the element on each press,
 * letting the CSS keyframe play from start to end without a parent re-render storm.
 */
function WrongToast() {
  const lastWrongMidi = useStore((s) => s.lastWrongMidi)
  const lastWrongAt = useStore((s) => s.lastWrongAt)
  const transpose = useStore((s) => s.transpose)
  // Bug #4 fix: no raf/setState. Re-mount the toast on each wrong press via key={lastWrongAt}
  // and let CSS handle the 1.5s fade-out. This keeps the parent FallingNotes/App out
  // of React reconciliation work during the animation.
  if (lastWrongMidi === null) return null
  const midi = lastWrongMidi + transpose
  return (
    <div
      key={lastWrongAt}
      className="anim-wrong-toast absolute bottom-28 left-1/2 -translate-x-1/2 pointer-events-none px-3 py-1.5 rounded-md bg-miss/20 border border-miss/50 text-miss text-sm font-semibold shadow-lg backdrop-blur"
    >
      刚刚按错: {midiToName(midi)}
    </div>
  )
}

/**
 * 读一个 localStorage 开关 (2026-12-03: 底栏折叠状态).
 *
 * 没存过 / 浏览器不让存 → 用默认值.
 */
function readLocalFlag(key: string, dflt: boolean): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (raw === null || raw === undefined) return dflt
    return raw === '1'
  } catch {
    return dflt
  }
}

/** 写一个 localStorage 开关 —— 存不了就算了 (不影响功能). */
function writeLocalFlag(key: string, value: boolean): void {
  try {
    globalThis.localStorage?.setItem(key, value ? '1' : '0')
  } catch {
    /* 隐私模式 / 配额满 —— 无所谓, 下次再说 */
  }
}
