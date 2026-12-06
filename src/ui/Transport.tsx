// 底部播放控制: 重置 / 播放暂停 / 进度条(小节刻度 + A/B 旗子 + 可点击跳转)
// 速度滑块挪到了 SettingsDrawer
//
// ★ 2026-12-03 用户要求:
//   - 进度条上显示**小节号** (以前只有一条光秃秃的条);
//   - 进度条上能**右键设 A / B** (练一段);
//   - A / B 用**旗子**标出来, **能拖** (吸附到小节), **能双击跳过去**;
//   - 右键菜单里有「清除 AB」.
//
// 旗子画在原生 range **之上** —— 拖旗子不会误触发 seek.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import { abRange, measureNumberAt, snapToMeasure } from '../engine/abSegment'
import { IconPause, IconPlay, IconRewind } from './icons'
import { AbContextMenu, type AbMenuTarget } from './AbContextMenu'

interface Props {
  onPlay: () => void
  onPause: () => void
  onRestart: () => void
  onSeek: (t: number) => void
  duration: number
  currentTime: number
}

/** AB 段的颜色 —— 全站统一用绿色 (瀑布流左侧那条线也是它). */
const AB_GREEN = '#4ade80'

/** 小节号之间的最小间距 (px) —— 挤了就抽稀, 免得糊成一片. */
const MEASURE_NUM_GAP = 26

export function Transport({ onPlay, onPause, onRestart, onSeek, duration, currentTime }: Props) {
  const song = useStore((s) => s.song)
  const isPlaying = useStore((s) => s.isPlaying)
  const songEnded = useStore((s) => s.songEnded)
  const abA = useStore((s) => s.abA)
  const abB = useStore((s) => s.abB)
  const abLoops = useStore((s) => s.abLoops)

  const total = duration
  // 拖动/按方向键时, 播放头的 currentTime 是 10Hz 节流更新的 —— 慢半拍.
  // 拖动期间用本地值顶着, 松手后再交还给播放头 (不然滑块会被弹回去).
  const [drag, setDrag] = useState<number | null>(null)
  const shown = drag ?? currentTime
  const pct = total > 0 ? (shown / total) * 100 : 0

  const range = abRange(abA, abB)

  // ── 轨道 ──────────────────────────────────────────────────────
  const trackRef = useRef<HTMLDivElement>(null)
  const [trackW, setTrackW] = useState(0)
  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setTrackW(el.clientWidth))
    ro.observe(el)
    setTrackW(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  // onSeek 每次渲染都是新函数 —— 用 ref 存一份, 免得刻度表每帧重建
  const seekRef = useRef(onSeek)
  seekRef.current = onSeek

  // 小节刻度 + 小节号 (号码按 MEASURE_NUM_GAP 抽稀)
  const measureTicks = useMemo(() => {
    if (!song || total <= 0 || trackW <= 0) return null
    const ms = [...song.measures].sort((a, b) => a.time - b.time)
    const out: React.ReactNode[] = []
    let lastNumX = -Infinity
    for (const m of ms) {
      const x = (m.time / total) * trackW
      out.push(
        <div
          key={`t${m.number}-${m.time}`}
          className="absolute bottom-0 w-px bg-border/70"
          style={{ left: x, height: 5 }}
        />,
      )
      if (x - lastNumX >= MEASURE_NUM_GAP) {
        lastNumX = x
        out.push(
          <button
            key={`n${m.number}-${m.time}`}
            onClick={() => seekRef.current(m.time)}
            className="absolute top-0 text-[9px] leading-3 text-muted tabular-nums hover:text-accent transition-colors"
            style={{ left: x }}
            title={`跳到第 ${m.number} 小节`}
          >
            {m.number}
          </button>,
        )
      }
    }
    return out
  }, [song, total, trackW])

  // ── 右键菜单 ──────────────────────────────────────────────────
  const [menu, setMenu] = useState<AbMenuTarget | null>(null)

  const onTrackContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!song || total <= 0) return
    e.preventDefault()
    const el = trackRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const t = ratio * total
    const m = song.measures.find((mm) => Math.abs(mm.time - t) < 0.5)
    setMenu({
      x: e.clientX,
      y: e.clientY,
      time: t,
      label: m ? `第 ${m.number} 小节` : `${t.toFixed(1)}s`,
    })
  }

  // ── 旗子拖动 ──────────────────────────────────────────────────
  const dragging = useRef<'a' | 'b' | null>(null)

  const onFlagDown = (which: 'a' | 'b') => (e: React.PointerEvent<SVGSVGElement>) => {
    e.preventDefault()
    e.stopPropagation()
    dragging.current = which
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 某些环境不支持 capture —— 退化成普通拖 */
    }
  }

  const onFlagMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const which = dragging.current
    if (!which) return
    const el = trackRef.current
    if (!el || total <= 0) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const t = snapToMeasure(song, ratio * total)
    useStore.getState().setAbPoint(which, t)
  }

  const onFlagUp = () => {
    dragging.current = null
  }

  const flagAt = (t: number) => `${(t / total) * 100}%`

  return (
    <div className="flex flex-col gap-2">
      {/* 进度条 + 跳转 */}
      <div className="flex items-center gap-3">
        <button
          onClick={onRestart}
          disabled={!song}
          className="size-9 grid place-items-center rounded-lg text-muted hover:text-text hover:bg-raised disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title="回到开头 (R)"
          aria-label="回到开头"
        >
          <IconRewind size={16} />
        </button>
        <button
          // 曲子放完了 → 按播放 = 从头开始 (2026-11-20 用户要求).
          // 不然在结尾处按一下什么也不会发生 (播放器已经停在末尾了).
          onClick={() => (isPlaying ? onPause() : songEnded ? onRestart() : onPlay())}
          disabled={!song}
          className="size-10 grid place-items-center rounded-full bg-accent text-bg font-semibold transition hover:scale-105 active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:scale-100"
          title={isPlaying ? '暂停 (Space)' : songEnded ? '从头播放 (Space)' : '播放 (Space)'}
          aria-label={isPlaying ? '暂停' : songEnded ? '从头播放' : '播放'}
        >
          {isPlaying ? (
            <IconPause size={15} />
          ) : (
            <IconPlay size={15} />
          )}
        </button>
        <span className="text-xs text-muted tabular-nums w-12 text-right">{formatTime(currentTime)}</span>
        {/* 进度条 = 一个**看不见的原生 range** 盖在画的条上面.
            原来是个 div + onClick: 只能点, 不能拖, 键盘用不了, 读屏也读不出.
            现在底下那层 div 只负责画样子 (AB 区间 / 已播 / 当前点 / 小节刻度),
            交互 (点击 / 拖拽 / 方向键 / 触摸) 全交给原生 range. */}
        <div
          ref={trackRef}
          data-ab-track=""
          className="relative flex-1 h-[38px]"
          onContextMenu={onTrackContextMenu}
        >
          {/* 小节号 + 刻度 (画在最上面那排) */}
          {measureTicks}

          <input
            type="range"
            className="peer absolute inset-0 w-full !h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
            min={0}
            max={total > 0 ? total : 1}
            step={0.01}
            value={Math.min(Math.max(shown, 0), total > 0 ? total : 1)}
            disabled={!song || total <= 0}
            onChange={(e) => {
              const v = Number(e.target.value)
              setDrag(v)
              onSeek(v)
            }}
            onKeyDown={(e) => {
              // 方向键: 原生 range 一格才 0.01s, 按了跟没按一样 —— 自己接管, 一次 5 秒
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault()
                const v = Math.min(total, shown + 5)
                setDrag(v)
                onSeek(v)
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault()
                const v = Math.max(0, shown - 5)
                setDrag(v)
                onSeek(v)
              }
            }}
            onPointerUp={() => setDrag(null)}
            onPointerCancel={() => setDrag(null)}
            onKeyUp={() => setDrag(null)}
            onBlur={() => setDrag(null)}
            aria-label="播放进度"
            title="点击/拖动跳转, 方向键微调"
          />

          {/* 条本体: 上下留出小节号那排和旗子那排 */}
          <div className="pointer-events-none absolute inset-x-0 top-[27px] h-2.5 bg-raised rounded-full border border-border overflow-hidden peer-focus-visible:ring-2 peer-focus-visible:ring-accent/60">
            {/* AB 段 (绿色) */}
            {range && total > 0 && (
              <div
                className="absolute inset-y-0"
                style={{
                  left: `${(range[0] / total) * 100}%`,
                  width: `${((range[1] - range[0]) / total) * 100}%`,
                  background: `${AB_GREEN}2e`,
                  boxShadow: `inset 0 0 0 1px ${AB_GREEN}55`,
                }}
              />
            )}
            {/* 已播放 */}
            <div
              className="absolute inset-y-0 left-0 bg-accent/70 rounded-full transition-[width] duration-75"
              style={{ width: `${pct}%` }}
            />
            {/* 当前点 */}
            <div
              className="absolute top-1/2 size-3.5 -mt-1.75 -ml-1.75 rounded-full bg-accent border-2 border-bg shadow-md transition-[left] duration-75"
              style={{ left: `${pct}%` }}
            />
          </div>

          {/* A / B 旗子 —— 压在 range 上面, 拖它不会误触发 seek */}
          {abA !== null && total > 0 && (
            <AbFlag
              letter="A"
              left={flagAt(abA)}
              color={AB_GREEN}
              title={`A = 第 ${measureNumberAt(song, abA) ?? '?'} 小节 · ${abA.toFixed(1)}s`}
              onPointerDown={onFlagDown('a')}
              onPointerMove={onFlagMove}
              onPointerUp={onFlagUp}
              onDoubleClick={() => onSeek(abA)}
            />
          )}
          {abB !== null && total > 0 && (
            <AbFlag
              letter="B"
              left={flagAt(abB)}
              color={AB_GREEN}
              title={`B = 第 ${measureNumberAt(song, abB) ?? '?'} 小节 · ${abB.toFixed(1)}s`}
              onPointerDown={onFlagDown('b')}
              onPointerMove={onFlagMove}
              onPointerUp={onFlagUp}
              onDoubleClick={() => onSeek(abB)}
            />
          )}

          {/* 循环遍数 —— 练一段时最想知道「过了几遍」 */}
          {range && abLoops > 0 && (
            <span
              className="absolute text-[9px] tabular-nums pointer-events-none"
              style={{ left: `calc(${flagAt(range[1])} + 10px)`, top: 27 }}
              title={`这一段已经循环了 ${abLoops} 遍`}
            >
              ×{abLoops}
            </span>
          )}
        </div>
        <span className="text-xs text-muted tabular-nums w-12">{formatTime(total)}</span>
      </div>

      <AbContextMenu target={menu} onClose={() => setMenu(null)} />
    </div>
  )
}

/**
 * A / B 旗子 —— 小三角 + 字母, 指着下面那条进度条.
 *
 * 拖动时吸附到最近的小节 (跟画面左边的小节号对得上).
 */
function AbFlag({
  letter,
  left,
  color,
  title,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onDoubleClick,
}: {
  letter: string
  left: string
  color: string
  title: string
  onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => void
  onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => void
  onPointerUp: (e: React.PointerEvent<SVGSVGElement>) => void
  onDoubleClick: () => void
}) {
  return (
    <svg
      className="absolute z-10 cursor-ew-resize select-none"
      style={{ left, top: 11, transform: 'translateX(-50%)' }}
      width="14"
      height="16"
      viewBox="0 0 14 16"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      role="button"
      aria-label={`${letter} 点`}
    >
      <title>{title}</title>
      <rect x="0" y="0" width="14" height="11" rx="2" fill={color} />
      <path d="M4 11 L7 16 L10 11 Z" fill={color} />
      <text
        x="7"
        y="8.5"
        textAnchor="middle"
        fontSize="8"
        fontWeight="700"
        fill="#06240f"
        style={{ pointerEvents: 'none' }}
      >
        {letter}
      </text>
    </svg>
  )
}

function formatTime(s: number): string {
  if (!s || !isFinite(s)) return '0:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, '0')}`
}
