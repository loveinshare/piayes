// AB 段的右键菜单 —— 进度条上、瀑布流左边的小节号上都用这一个.
//
// 菜单项:
//   设 A 点 (此处)   —— A = 光标处的时间
//   设 B 点 (此处)   —— B = 光标处的时间; 没设过 A 时 **A 默认落在曲头**
//                        (用户 2026-12-03: 「右键设 b 的时候默认从头开始」)
//   存成练习段落     —— 把当前的 AB 存进这一首的 profile, **名字自己起**
//                        (用户 2026-12-03: 「存成练习段落, 可以自定义名称,
//                          存在个人乐曲 profile 里」)
//   练习段落 (列表)  —— 这一首存着的段落: 点一下就载入 (设 A / B), ✕ 删掉
//   清除 AB          —— 两个点 + 遍数一起清掉
//
// 浮层不飘在 canvas 里 (canvas 每帧重画, 会闪), 而是普通 DOM 浮在画面上 ——
// 跟 NoteInspector 一个路子.

import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { measureNumberAt } from '../engine/abSegment'
import type { Song } from '../types'

export interface AbMenuTarget {
  /** 视口坐标 (clientX / clientY) —— fixed 定位 */
  x: number
  y: number
  /** 目标时间 (秒) */
  time: number
  /**
   * 「设 A 点」用哪个时间 (没传 = 用 time).
   *
   * ★ 2026-12-03: 在瀑布流左边的小节号上右键时, **设 A = 这一小节的起点,
   * 设 B = 这一小节的末尾** —— 所以这两个时间不一样.
   * 进度条上右键时两个都是光标处 (不传这两个字段).
   */
  aTime?: number
  /** 「设 B 点」用哪个时间 (没传 = 用 time) */
  bTime?: number
  /** 菜单标题 (例如「第 3 小节」) */
  label?: string
}

interface Props {
  target: AbMenuTarget | null
  onClose: () => void
}

/** 菜单里那一行按钮的样式. */
const ITEM =
  'w-full px-2.5 py-2 flex items-center justify-between gap-3 text-xs hover:bg-accent/10 transition-colors cursor-pointer text-left'

export function AbContextMenu({ target, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const abA = useStore((s) => s.abA)
  const abB = useStore((s) => s.abB)
  const segments = useStore((s) => s.songSegments)
  const song = useStore((s) => s.song)

  // 正在给新段落起名字?
  const [naming, setNaming] = useState(false)
  const [draft, setDraft] = useState('')

  // 每次打开菜单 → 回到「没在起名字」的状态
  useEffect(() => {
    setNaming(false)
    setDraft('')
  }, [target])

  // 点外面 / 按 Esc → 关掉
  useEffect(() => {
    if (!target) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [target, onClose])

  if (!target) return null

  const setAbPoint = useStore.getState().setAbPoint
  const clearAb = useStore.getState().clearAb
  const saveSegment = useStore.getState().saveSegment
  const deleteSegment = useStore.getState().deleteSegment
  const applySegment = useStore.getState().applySegment
  const hasAny = abA !== null || abB !== null
  const canSave = abA !== null && abB !== null
  const head = target.label ?? '此处'
  // 设 A / 设 B 各用各的时间 (小节号上右键时: A = 起点, B = 末尾)
  const aTime = target.aTime ?? target.time
  const bTime = target.bTime ?? target.time

  /** 建议的名字 —— 「第 3–8 小节」. 用户可以改成别的. */
  const suggested = segmentRangeLabel(song, abA, abB)

  const doSave = () => {
    saveSegment(draft.trim() || suggested)
    setNaming(false)
    setDraft('')
  }

  return (
    <div
      ref={ref}
      className="fixed z-[70] w-60 rounded-lg bg-panel border border-border shadow-xl shadow-black/50 backdrop-blur overflow-hidden anim-fade-in max-h-[80vh] overflow-y-auto"
      style={{
        left: Math.max(8, Math.min(target.x, window.innerWidth - 256)),
        top: Math.max(8, Math.min(target.y, window.innerHeight - 420)),
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="px-2.5 py-1.5 border-b border-border bg-raised/60 text-[11px] text-muted">
        AB 段 · {head}
      </div>

      <button
        className={ITEM}
        onClick={() => {
          setAbPoint('a', aTime)
          onClose()
        }}
        title="把 A 点设在这里 (循环的起点)"
      >
        <span>设 A 点</span>
        <span className="text-muted tabular-nums">{aTime.toFixed(1)}s</span>
      </button>

      <button
        className={ITEM}
        onClick={() => {
          setAbPoint('b', bTime)
          onClose()
        }}
        title={abA === null ? '还没设过 A —— 设 B 时 A 默认从曲头开始' : '把 B 点设在这里 (循环的终点)'}
      >
        <span>设 B 点</span>
        <span className="text-muted tabular-nums">
          {bTime.toFixed(1)}s
          {abA === null && <span className="ml-1 text-accent">A 从头</span>}
        </span>
      </button>

      {/* 存成练习段落 —— 名字自己起, 存进这一首的 profile */}
      {naming ? (
        <div className="px-2.5 py-2 border-t border-border">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') doSave()
              else if (e.key === 'Escape') setNaming(false)
            }}
            placeholder={suggested}
            aria-label="练习段落的名字"
            className="w-full bg-raised border border-border rounded px-2 py-1 text-xs outline-none focus:border-accent"
          />
          <div className="flex gap-1.5 mt-1.5">
            <button
              onClick={doSave}
              className="flex-1 rounded bg-accent/20 text-accent px-2 py-1 text-xs hover:bg-accent/30 transition-colors"
            >
              存进这一首
            </button>
            <button
              onClick={() => setNaming(false)}
              className="rounded px-2 py-1 text-xs text-muted hover:text-text hover:bg-raised transition-colors"
            >
              取消
            </button>
          </div>
        </div>
      ) : (
        <button
          className={`${ITEM} border-t border-border disabled:opacity-40 disabled:cursor-not-allowed`}
          disabled={!canSave}
          onClick={() => {
            setDraft(suggested)
            setNaming(true)
          }}
          title={canSave ? '把当前这段存进这一首的 profile (名字自己起)' : '先把 A 和 B 都设上'}
        >
          <span>存成练习段落</span>
          <span className="text-muted">{canSave ? '命名后存' : '先设 A 和 B'}</span>
        </button>
      )}

      {/* 这一首存着的练习段落 —— 点一下就载入 */}
      {segments.length > 0 && (
        <div className="border-t border-border">
          <div className="px-2.5 py-1 text-[11px] text-muted">练习段落 · 这一首记着的</div>
          {segments.map((s) => (
            <div
              key={s.id}
              className="flex items-center gap-1 px-2.5 py-1 hover:bg-accent/10 transition-colors"
            >
              <button
                className="flex-1 min-w-0 text-left text-xs truncate"
                onClick={() => {
                  applySegment(s.id)
                  onClose()
                }}
                title="载入这一段 (设 A / B)"
              >
                <span>{s.name}</span>
                <span className="ml-1.5 text-muted tabular-nums">
                  {segmentRangeLabel(song, s.a, s.b)}
                </span>
              </button>
              <button
                onClick={() => deleteSegment(s.id)}
                aria-label={`删除练习段落 ${s.name}`}
                title="删掉这一段"
                className="px-1 text-muted hover:text-miss transition-colors"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        className={`${ITEM} border-t border-border text-miss disabled:opacity-40 disabled:cursor-not-allowed`}
        disabled={!hasAny}
        onClick={() => {
          clearAb()
          onClose()
        }}
        title="清掉 A / B 两个点, 停止循环"
      >
        <span>清除 AB</span>
        <span className="text-muted">{hasAny ? '停止循环' : '没设'}</span>
      </button>
    </div>
  )
}

/**
 * 一段的范围写成什么样 —— 「第 3–8 小节」, 认不出小节就写秒.
 */
function segmentRangeLabel(song: Song | null, a: number | null, b: number | null): string {
  if (a === null || b === null) return ''
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  const n1 = measureNumberAt(song, lo)
  const n2 = measureNumberAt(song, hi)
  if (n1 !== null && n2 !== null) return `第 ${n1}–${n2} 小节`
  return `${lo.toFixed(1)}–${hi.toFixed(1)}s`
}
