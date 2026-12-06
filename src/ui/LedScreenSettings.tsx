// LED 点阵屏设置 —— HUB75 面板 (320x160mm, 2.5mm 点距).
//
// 跟灯带设置是**两回事**, 只是以前塞在同一块面板里:
// - 灯带: 176 颗 WS2812, 推「第几颗什么颜色」, 端口 8080
// - 点阵屏: 128x64 像素, 推整屏 RGB888 图像帧, 端口 8081
//
// 四块屏 1x4 横排 (菊花链) -> 虚拟画布 512x64.
// ★ 2026-11-28: 屏数 / 口数 / 翻转都不在设置里选了 —— 前两个是接线的事实,
//   最后一个换成了「整体旋转 180°」(面板倒装写死在程序里).
//
// ★ 2026-11-13: 从 <LedSettings /> 里独立出来, 抽屉里单独占一栏 ——
//   点阵屏和灯带是两套设备两套设置, 挤在一栏里互相干扰.

import { useStore } from '../store'
import { Row, SegmentedControl, Slider, Switch, CopyHex, CopyAllButton, cx } from './controls'
import { SLEEP_OFF, SLEEP_MAX_MINUTES } from '../led/screen/sleepTimer'
import { noteCanvasX } from '../led/screen/ScreenRenderer'
import { isLanAddress } from '../led/screen/screenRoute'
import { isBlackKey, midiToName, whiteKeyIndex, MIDI_MIN, MIDI_MAX } from '../render/colors'
import {
  PANEL_SCREENS,
  PANEL_PORTS,
  SCREEN_W,
  MIDDLE_C_SCREEN,
  MIDDLE_C_X,
  KEYBOARD_H_MAX,
  NOTE_SCALE_MIN,
  NOTE_SCALE_MAX,
  NOTE_DIM_MIN,
  NOTE_DIM_MAX,
  MARGIN_X,
  WHITE_KEY_W,
  DEFAULT_SCREEN_COLORS,
  type LedScreenColors,
} from '../led/screen/screenConfig'

const FPS_OPTIONS = [15, 30, 60].map((v) => ({ value: v, label: `${v}` }))

/**
 * 可以自己改的颜色 (2026-11-13 用户要求: 「也可以加一个自定义我自己设置」).
 *
 * ★ 2026-11-24: 跟主灯带的「当前音」那组对齐 —— 左手/右手 × 白键/黑键 四色,
 *   加一个「弹对」. (琴键区的黑键不再发光, 不用配颜色了.)
 */
const COLOR_FIELDS: { key: keyof LedScreenColors; label: string }[] = [
  { key: 'leftWhite', label: '左白' },
  { key: 'leftBlack', label: '左黑' },
  { key: 'rightWhite', label: '右白' },
  { key: 'rightBlack', label: '右黑' },
  { key: 'hit', label: '弹对' },
]

/**
 * 把五个色拼成一段能直接粘走的文字 (发给我改配色用).
 */
function screenColorSummary(colors: LedScreenColors): string {
  return COLOR_FIELDS.map((f) => `${f.label} ${colors[f.key]}`).join(' · ')
}

/**
 * 连接状态的小圆牌 —— 抽屉里那一栏的栏头用.
 */
export function LedScreenStatus() {
  const enabled = useStore((s) => s.ledScreenEnabled)
  const connected = useStore((s) => s.ledScreenConnected)
  const asleep = useStore((s) => s.ledScreenAsleep)
  const error = useStore((s) => s.ledScreenError)
  const screens = PANEL_SCREENS
  const route = useStore((s) => s.ledScreenRoute)

  // 走的是哪条路 —— 直连 (局域网) 还是公网中转. 一眼能看出延迟差在哪.
  const routeText = route === 'direct' ? '直连' : route === 'proxy' ? '公网中转' : ''

  const statusText = !enabled
    ? '没启用'
    : asleep
      ? '已休眠'
      : connected
        ? `已连接${routeText ? ` · ${routeText}` : ''} · 渲染 ${screens.join('/')} 号屏`
        : error
          ? `连不上: ${error}`
          : '连接中…'

  return (
    <span
      className={cx(
        'text-[11px] px-1.5 py-0.5 rounded-full border shrink-0',
        connected && !asleep
          ? 'bg-hit/15 text-hit border-hit/30'
          : enabled
            ? 'bg-miss/15 text-miss border-miss/30'
            : 'bg-bg text-muted border-border',
      )}
    >
      {statusText}
    </span>
  )
}

export function LedScreenSettings({ compact = false }: { compact?: boolean }) {
  const enabled = useStore((s) => s.ledScreenEnabled)
  const setEnabled = useStore((s) => s.setLedScreenEnabled)
  const host = useStore((s) => s.ledScreenHost)
  const setHost = useStore((s) => s.setLedScreenHost)
  const token = useStore((s) => s.ledScreenToken)
  const setToken = useStore((s) => s.setLedScreenToken)
  const fps = useStore((s) => s.ledScreenFps)
  const setFps = useStore((s) => s.setLedScreenFps)
  const brightness = useStore((s) => s.ledScreenBrightness)
  const setBrightness = useStore((s) => s.setLedScreenBrightness)
  const keyboardH = useStore((s) => s.ledScreenKeyboardH)
  const setKeyboardH = useStore((s) => s.setLedScreenKeyboardH)
  const noteScale = useStore((s) => s.ledScreenNoteScale)
  const setNoteScale = useStore((s) => s.setLedScreenNoteScale)
  const noteDim = useStore((s) => s.ledScreenNoteDim)
  const setNoteDim = useStore((s) => s.setLedScreenNoteDim)
  const sleepMinutes = useStore((s) => s.ledScreenSleepMinutes)
  const setSleepMinutes = useStore((s) => s.setLedScreenSleepMinutes)
  const rotate180 = useStore((s) => s.ledScreenRotate180)
  const setRotate180 = useStore((s) => s.setLedScreenRotate180)
  const direct = useStore((s) => s.ledScreenDirect)
  const setDirect = useStore((s) => s.setLedScreenDirect)
  const route = useStore((s) => s.ledScreenRoute)
  /**
   * Safari 没有「本地网络访问」(Local Network Access) 这个机制 ——
   * WebKit 到现在没表态 (standards-positions#520 还开着). 所以 Safari 用户
   * 永远走公网中转, 别指引他去点一个不存在的开关.
   */
  const isSafari =
    typeof navigator !== 'undefined' &&
    /safari/i.test(navigator.userAgent) &&
    !/chrome|chromium|crios|edg\//i.test(navigator.userAgent)
  const colors = useStore((s) => s.ledScreenColors)
  const setColors = useStore((s) => s.setLedScreenColors)
  const testMode = useStore((s) => s.ledScreenTestMode)
  const setTestMode = useStore((s) => s.setLedScreenTestMode)
  // 当前曲子 —— 用来提醒「这块屏覆盖不到某些音」.
  const song = useStore((s) => s.song)
  const transpose = useStore((s) => s.transpose)

  // 面板的版面是**接线的事实** (四块屏 1x4 横排, 两个 HUB75 口) —— 设置里不再让用户选,
  // 选错了树莓派那边得重配面板, 表现是半个面板不亮.
  const screens = PANEL_SCREENS
  const shownPorts = PANEL_PORTS

  // 这几块屏在虚拟画布上覆盖哪一段 (屏号是画布上的位置, 1..4 从左往右)
  const sorted = [...screens].sort((a, b) => a - b)
  const coverX0 = (sorted[0] - 1) * SCREEN_W
  const coverX1 = sorted[sorted.length - 1] * SCREEN_W

  // 口 -> 屏号的分配 (每个口连续几块)
  const portDesc = Array.from({ length: shownPorts }, (_, i) => {
    const per = Math.floor(sorted.length / shownPorts)
    const group = sorted.slice(i * per, (i + 1) * per)
    return `Port${i + 1} = ${group.join('、')} 号屏`
  }).join('; ')

  // 当前曲子的音高落在画布哪一段 —— 超出覆盖范围就看不见
  let songLo = Infinity
  let songHi = -Infinity
  for (const n of song?.notes ?? []) {
    const x = noteCanvasX(n.midiNote, transpose)
    if (x < songLo) songLo = x
    if (x > songHi) songHi = x
  }
  const hasSong = songLo <= songHi
  const outOfRange = hasSong && (songLo < coverX0 || songHi >= coverX1)

  return (
    <>
      <Row label="启用" narrow={compact}>
        <Switch
          checked={enabled}
          onChange={setEnabled}
          label="点阵屏"
          title="把乐谱画到 HUB75 点阵面板上 (树莓派端口 8081). 跟灯带互不影响, 可以同时开."
        />
      </Row>

      <Row label="设备地址" narrow={compact}>
        <input
          type="text"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          disabled={!enabled}
          placeholder="树莓派的 IP"
          className="flex-1 min-w-0 h-7 bg-bg border border-border rounded-lg px-2 text-xs text-text placeholder:text-muted disabled:opacity-40 focus:border-accent/60 outline-none transition-colors"
        />
      </Row>

      {/* 令牌 —— 灯带归档前跟灯带共用一个输入框, 现在点阵屏自己一份.
          老用户存的 ledToken 仍然认 (见 store 的 prefsState). */}
      <Row label="设备令牌" hint="留空 = 不带令牌." narrow={compact}>
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          disabled={!enabled}
          placeholder="( 留空 = 不带令牌 )"
          className="flex-1 min-w-0 h-7 bg-bg border border-border rounded-lg px-2 text-xs text-text placeholder:text-muted disabled:opacity-40 focus:border-accent/60 outline-none transition-colors"
        />
      </Row>

      {/* 直连优先 —— 走哪条路连面板. 见 led/screen/screenRoute.ts. */}
      <Row
        label="直连优先"
        narrow={compact}
        hint="https 页面下先直连树莓派 (局域网, 实测约 23ms), 连不上自动退到公网中转 (实测约 460ms). 直连要浏览器允许本站访问本地网络."
      >
        <Switch
          checked={direct}
          onChange={setDirect}
          disabled={!enabled}
          label="直连树莓派"
          title="不走公网中转, 直接连树莓派的 8081. 连不上会自动退回中转."
        />
      </Row>

      <Row
        label="自检"
        narrow={compact}
        hint="查屏用: 「纯色轮播」整条链一个颜色每 4 秒换 (红 → 绿 → 蓝 → 白), 查坏点; 「分屏分色」每块屏一个固定颜色 (1 红 / 2 绿 / 3 蓝 / 4 白), 看面板上哪块物理屏是几号屏 (接线顺序对不对); 「配色自检」画五根样例音条, 从左到右 左白 · 左黑 · 右白 · 右黑 · 弹对 (底下那枚键也涂成同一个颜色, 宽的是白键窄的是黑键) —— 对着它调下面的配色. 打开时曲子画面会被盖住, 查完记得关."
      >
        <SegmentedControl
          value={testMode}
          options={[
            { value: 'off', label: '关' },
            { value: 'solid', label: '纯色轮播' },
            { value: 'perScreen', label: '分屏分色' },
            { value: 'colorTest', label: '配色自检' },
          ]}
          onChange={setTestMode}
          disabled={!enabled}
          className="w-full"
        />
      </Row>

      <Row
        label="帧率"
        narrow={compact}
        hint="面板实测能画到 55 帧/秒 (发多少画多少, 不丢帧). 30fps 一帧 24KB, 局域网完全够."
      >
        <SegmentedControl
          value={fps}
          options={FPS_OPTIONS}
          onChange={setFps}
          disabled={!enabled}
          className="w-full"
        />
      </Row>

      <Row
        label="亮度"
        narrow={compact}
        hint="整屏亮度, 拖动即时生效 (树莓派按帧缩放, 不会重连/闪黑). 面板像素电流跟亮度成正比 —— 太高会把树莓派的 5V 拖塌, 表现为随机像素 + 整屏闪, 所以默认 60."
      >
        <div className="flex items-center gap-2 w-full">
          <Slider
            value={brightness}
            min={1}
            max={100}
            step={1}
            onChange={setBrightness}
            disabled={!enabled}
            className="flex-1 min-w-0"
            ariaLabel="点阵屏亮度"
          />
          <span className="text-[11px] text-muted tabular-nums w-14 text-right shrink-0">
            {brightness}%
          </span>
        </div>
      </Row>

      <Row
        label="休眠"
        narrow={compact}
        hint="面板**空闲多久自动熄屏** (树莓派那边把 led_anim 停了, 面板真的关掉 —— 省电也不烧屏). 一收到音符 (**弹琴** 或 **放曲子**) 立刻点亮. 拖到 0 = 永不熄屏."
      >
        <div className="flex items-center gap-2 w-full">
          <Slider
            value={sleepMinutes}
            min={SLEEP_OFF}
            max={SLEEP_MAX_MINUTES}
            step={1}
            onChange={setSleepMinutes}
            disabled={!enabled}
            className="flex-1 min-w-0"
            ariaLabel="点阵屏空闲熄屏时间"
          />
          <span className="text-[11px] text-muted tabular-nums w-14 text-right shrink-0">
            {sleepMinutes === 0 ? '不熄屏' : `${sleepMinutes} 分`}
          </span>
        </div>
      </Row>

      <Row
        label="琴键区"
        narrow={compact}
        hint="底部那排键面占多少行. 拉到 0 就是关掉 —— 音符落到底边, 没有键面当参照."
      >
        <div className="flex items-center gap-2 w-full">
          <Slider
            value={keyboardH}
            min={0}
            max={KEYBOARD_H_MAX}
            step={2}
            onChange={setKeyboardH}
            disabled={!enabled}
            className="flex-1 min-w-0"
            ariaLabel="琴键区高度"
          />
          <span className="text-[11px] text-muted tabular-nums w-14 text-right shrink-0">
            {keyboardH === 0 ? '关闭' : `${keyboardH} 行`}
          </span>
        </div>
      </Row>

      <Row
        label="缩放"
        narrow={compact}
        hint="整个画面**在时间轴上缩放** (1 = 当前大小): 音条的长短和落的位置一起缩, 看得见的时间窗口也跟着变. 缩小 → 同样的高度装下**更长的时间**, 能看到更多前后的音 (想看历史就往左拖); 放大 → 只剩眼前一小段, 但每个音更长更清楚. **宽度不变** (还是键宽), 音条始终落在它自己的键上 (不会偏)."
      >
        <div className="flex items-center gap-2 w-full">
          <Slider
            value={noteScale}
            min={NOTE_SCALE_MIN}
            max={NOTE_SCALE_MAX}
            step={0.05}
            onChange={setNoteScale}
            disabled={!enabled}
            className="flex-1 min-w-0"
            ariaLabel="音符整体缩放"
          />
          <span className="text-[11px] text-muted tabular-nums w-14 text-right shrink-0">
            {Math.round(noteScale * 100)}%
          </span>
        </div>
      </Row>

      <Row
        label="未来音亮度"
        narrow={compact}
        hint="还没到的音 (还在往下落的) 按这个比例变暗 —— 正在播的音是全亮的, 一眼看出现在该弹哪个. 拉到 100% 就是全都一样亮."
      >
        <div className="flex items-center gap-2 w-full">
          <Slider
            value={noteDim}
            min={NOTE_DIM_MIN}
            max={NOTE_DIM_MAX}
            step={5}
            onChange={setNoteDim}
            disabled={!enabled}
            className="flex-1 min-w-0"
            ariaLabel="未来音亮度"
          />
          <span className="text-[11px] text-muted tabular-nums w-14 text-right shrink-0">
            {noteDim}%
          </span>
        </div>
      </Row>

      <Row
        label="配色"
        wide={compact}
        hint="follow 音条的颜色 —— 跟主灯带的「当前音」一致: 左白 / 左黑 / 右白 / 右黑, 弹对了变绿. 点色块可以自己改成别的颜色; **点色号就复制**, 「复制全部色值」一次拿走五个."
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {COLOR_FIELDS.map((f) => (
            <div key={f.key} className="flex items-center gap-1.5">
              {/* 复制按钮放在 label 外面 —— 放在里面的话点它会顺带弹出取色器 */}
              <label className="flex items-center gap-1.5 text-[11px] text-muted cursor-pointer">
                <input
                  type="color"
                  value={colors[f.key]}
                  onChange={(e) => setColors({ [f.key]: e.target.value } as Partial<LedScreenColors>)}
                  disabled={!enabled}
                  className="size-6 rounded border border-border bg-bg p-0 cursor-pointer disabled:opacity-40"
                  aria-label={`点阵屏${f.label}颜色`}
                />
                {f.label}
              </label>
              <CopyHex hex={colors[f.key]} showText />
            </div>
          ))}
          <CopyAllButton text={screenColorSummary(colors)} label="复制全部色值" />
          <button
            type="button"
            onClick={() => setColors(DEFAULT_SCREEN_COLORS)}
            disabled={!enabled}
            className="text-[11px] text-muted hover:text-accent transition-colors disabled:opacity-40"
            title="恢复默认配色"
          >
            默认
          </button>
        </div>
      </Row>

      <Row
        label="整体旋转"
        narrow={compact}
        hint="把整个画面**转 180°** (上下 + 左右一起转). 面板装反了 (或者想反过来摆) 时打开 —— 现象是琴键区跑到屏幕顶上. 面板本身的倒装已经写死在程序里了, 这里只管整体的朝向."
      >
        <Switch
          checked={rotate180}
          onChange={setRotate180}
          label="整体旋转 180°"
          title="把画面**转 180°** (上下左右一起转). 面板方向反了就开这个."
        />
      </Row>

      {/* 覆盖范围 —— 面板能显示哪些音, 一眼得看出来. */}
      <p className="text-xs text-subtle leading-relaxed border-l-2 border-border/70 pl-2">
        这几块屏覆盖画布 x {coverX0}..{coverX1 - 1}
        , 大概是 {midiToName(midiAtX(coverX0))}..{midiToName(midiAtX(coverX1 - 1))} .
        中央 C 在<b className="text-text">第 {MIDDLE_C_SCREEN} 块屏</b>
        (画布 x = {MIDDLE_C_X.toFixed(0)}px)
        {screens.includes(MIDDLE_C_SCREEN) ? ', 当前看得见那条白线.' : ', 当前看不到它.'}
        {shownPorts > 1 ? ` 端口分配: ${portDesc}.` : ''}
      </p>

      {/* 直连没走成 —— 大概率是浏览器没给「本地网络访问」权限.
          不点名的话用户只会看到「延迟大」, 不知道去哪儿点一下. */}
      {direct && route === 'proxy' && isLanAddress(host) && (
        <p className="text-xs text-subtle leading-relaxed border-l-2 border-border/70 pl-2">
          现在走的是<b className="text-text">公网中转</b> (实测约 460ms). 浏览器大概还没允许本站访问本地网络 ——
          {isSafari
            ? '不过 Safari 目前没有「本地网络访问」这个机制, 所以它只能走公网中转.'
            : '点地址栏左边的图标 → 网站设置 → '}
          {!isSafari && (
            <>
              <b className="text-text">允许访问本地网络</b>
              , 授权后下次重连会自动切回直连 (约 23ms), 不用刷新本页.
            </>
          )}
        </p>
      )}

      {/* 曲子里的音超出覆盖范围 —— 直接点名, 免得对着空屏找原因. */}
      {outOfRange && (
        <p className="text-xs text-miss leading-relaxed border-l-2 border-miss/50 pl-2">
          ⚠ 当前曲子的音高超出这几块屏
          {songLo < coverX0 && ` —— 低于 ${midiToName(midiAtX(coverX0))} 的看不到`}
          {songHi >= coverX1 && ` —— 高于 ${midiToName(midiAtX(coverX1 - 1))} 的看不到`}
          . 面板就这么多屏, 覆盖不了更高的音.
        </p>
      )}
    </>
  )
}

/** 画布上的 x -> 大概是哪个音 (取离它最近的白键). */
function midiAtX(x: number): number {
  const idx = Math.max(0, Math.round((x - MARGIN_X) / WHITE_KEY_W))
  for (let m = MIDI_MIN; m <= MIDI_MAX; m++) {
    if (!isBlackKey(m) && whiteKeyIndex(m) === idx) return m
  }
  return MIDI_MIN
}
