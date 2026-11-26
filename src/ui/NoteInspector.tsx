// 右键检视浮层 —— 告诉你「刚才右键的是哪个音」.
//
// 用户需求 (2026-11-02): 下落色块右键要能显示**唯一编码**(最好是数字),
// 点一下就复制, 方便把「第 42 号音符弹错了」这种话直接甩给对方.
//
// 唯一编码 = 该音符在 `song.notes` 数组里的下标 —— 全程唯一、稳定、可被
// 谱子编辑器按号定位. 下标是 0 起的, 和代码里 `song.notes[i]` 对得上.
//
// 浮层不飘在 canvas 里 (canvas 每帧重画, 会闪), 而是普通 DOM 浮在画面上.

import { useEffect, useRef, useState } from 'react'
import type { NoteHit } from '../types'
import { copyText } from './clipboard'
import { IconCheck, IconClose, IconEdit } from './icons'

interface Props {
  hit: NoteHit | null
  /** 视口坐标 (clientX / clientY) —— 用 fixed 定位, 不受父容器影响 */
  pos: { x: number; y: number } | null
  /**
   * 选中的音 (下标) —— Shift+右键可以多选, 一起标忽略.
   *
   * 不传 onToggleIgnore → 不显示「忽略」那一段 (谱子编辑器里的浮层就是这种).
   */
  selection?: number[]
  /** 选中的音是不是**全部**已经被标成忽略 */
  allIgnored?: boolean
  /** 当前这首曲子一共标了多少个忽略的音 */
  ignoredCount?: number
  /** 把选中的音标成 / 取消标成「忽略」 */
  onToggleIgnore?: () => void
  /** 清掉本曲全部忽略 */
  onClearAll?: () => void
  onClose: () => void
  /** 在谱子编辑器里打开并定位到这个音 */
  onEdit?: (hit: NoteHit) => void
}

const NOTE_NAME = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** midi 号 -> 音名 (C4 = 60) */
export function midiNoteName(midi: number): string {
  return `${NOTE_NAME[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`
}

export function NoteInspector({
  hit,
  pos,
  selection,
  allIgnored,
  ignoredCount,
  onToggleIgnore,
  onClearAll,
  onClose,
  onEdit,
}: Props) {
  const [copied, setCopied] = useState<string | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    setCopied(null)
  }, [hit?.index])

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])

  if (!hit || !pos) return null

  /** 复制一段文字, 并在界面上闪一下「已复制」 */
  const doCopy = async (text: string, key: string) => {
    if (!(await copyText(text))) return
    setCopied(key)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(null), 1200)
  }

  const { note, index } = hit
  const name = midiNoteName(note.midiNote)
  // 多选时 (Shift+右键) 显示选中了几个 —— 标忽略是**一起**标
  const selCount = selection?.length ?? 0
  const hand = note.hand === 'left' ? '左手' : note.hand === 'right' ? '右手' : '未分手'

  /** 详情行 —— 点哪行复制哪行的值 */
  const rows: { key: string; label: string; value: string }[] = [
    { key: 'name', label: '音名', value: name },
    { key: 'midi', label: '音高', value: String(note.midiNote) },
    { key: 'time', label: '时间', value: `${note.time.toFixed(3)}s` },
    { key: 'dur', label: '时值', value: `${note.duration.toFixed(3)}s` },
    { key: 'measure', label: '位置', value: `第 ${hit.measure} 小节 第 ${hit.beat} 拍` },
    { key: 'hand', label: '手别', value: hand },
  ]

  return (
    <div
      className="fixed z-[60] w-56 rounded-lg bg-panel border border-border shadow-xl shadow-black/50 backdrop-blur overflow-hidden anim-fade-in"
      style={{
        left: Math.max(8, Math.min(pos.x + 12, window.innerWidth - 240)),
        top: Math.max(8, Math.min(pos.y - 8, window.innerHeight - 260)),
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border bg-raised/60">
        <span className="text-[11px] text-muted">音符唯一编码</span>
        <button
          onClick={onClose}
          className="size-5 grid place-items-center rounded text-muted hover:text-text transition"
          title="关闭"
          aria-label="关闭音符信息"
        >
          <IconClose size={12} />
        </button>
      </div>

      {/* 忽略 —— 跟弹时这个音不算数 (快音 / 和弦里弹不到的那个 / 滑音).
          放在**最上面**: 用户 2026-11-26 说「这个功能最常用」. */}
      {onToggleIgnore && (
        <button
          onClick={onToggleIgnore}
          className="w-full px-2.5 py-2 flex items-center justify-between gap-2 border-b border-border text-xs hover:bg-accent/10 transition-colors cursor-pointer"
          title={
            allIgnored
              ? '取消忽略 —— 这些音重新参与判定'
              : '忽略这些音 —— 跟弹时不弹不算漏弹, 弹错也不算错'
          }
        >
          <span className={allIgnored ? 'text-muted' : 'text-text'}>
            {allIgnored ? '取消忽略' : '忽略这些音'}
          </span>
          <span className="flex items-center gap-1.5">
            {selCount > 1 && <span className="text-muted text-[11px]">已选 {selCount} 个</span>}
            <span className={allIgnored ? 'text-muted' : 'text-accent font-semibold'}>
              {allIgnored ? '已忽略' : '忽略'}
            </span>
          </span>
        </button>
      )}

      {/* 一键清掉本曲全部忽略 (滑音那种能标几十个, 逐个取消太痛苦) */}
      {ignoredCount != null && ignoredCount > 0 && onClearAll && (
        <button
          onClick={onClearAll}
          className="w-full px-2.5 py-1 flex items-center justify-between gap-2 border-b border-border bg-raised/40 text-xs text-muted hover:text-text hover:bg-accent/10 transition-colors cursor-pointer"
          title="清掉这首曲子里所有被忽略的音"
        >
          <span>清除本曲全部忽略</span>
          <span className="tabular-nums">{ignoredCount} 个</span>
        </button>
      )}

      {/* 唯一编码 —— 点一下就复制 */}
      <button
        onClick={() => doCopy(String(index), 'index')}
        title="点击复制编码"
        className="w-full px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-accent/10 transition-colors cursor-pointer"
      >
        <span className="text-xs text-muted">编码</span>
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-lg font-bold text-accent tabular-nums">
            {index}
          </span>
          {copied === 'index' && <IconCheck size={13} className="text-hit" />}
        </span>
      </button>

      <div className="border-t border-border">
        {rows.map((r) => (
          <button
            key={r.key}
            onClick={() => doCopy(r.value, r.key)}
            title="点击复制"
            className="w-full px-2.5 py-1 flex items-center justify-between gap-2 text-xs hover:bg-accent/10 transition-colors cursor-pointer"
          >
            <span className="text-muted">{r.label}</span>
            <span className="flex items-center gap-1.5 text-text font-mono tabular-nums">
              {r.value}
              {copied === r.key && <IconCheck size={11} className="text-hit" />}
            </span>
          </button>
        ))}
      </div>

      {onEdit && (
        <button
          onClick={() => onEdit(hit)}
          className="w-full px-2.5 py-1.5 flex items-center justify-center gap-1.5 border-t border-border bg-raised/40 text-xs text-accent hover:bg-accent/10 transition-colors cursor-pointer"
        >
          <IconEdit size={12} />
          在编辑器中打开
        </button>
      )}
    </div>
  )
}
