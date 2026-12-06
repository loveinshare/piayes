// 「超时提示」的设置 —— 放在**练习条**上 (用户 2026-12-02 要求).
//
// 一个音到了该弹的时刻, 超过 1 秒还没弹对 → 开始提示, 一秒两次.
// 两种样式拿来对比哪个效果更好:
//   渐变 —— 亮度平滑渐变 (三角波)
//   高亮 —— 亮度硬切 (方波), 峰值亮度可调, **以普通亮度为基准**
//
// 效果**屏幕和点阵屏同步** (两边读同一份 elapsed → 相位一致).
// 只在「等弹对」/「抢先」两种模式有意义 —— 播放模式没有「弹对」这回事.

import { useStore } from '../store'
import type { TimeoutHintStyle } from '../types'
import { SegmentedControl, Slider } from './controls'

const STYLE_OPTIONS: { value: TimeoutHintStyle; label: string; title: string }[] = [
  { value: 'off', label: '关', title: '不提示' },
  { value: 'fade', label: '渐变', title: '渐变闪烁 —— 亮度平滑地来回 (一秒两次)' },
  { value: 'highlight', label: '高亮', title: '高亮 —— 亮度硬切 (一秒两次, 跟渐变同频)' },
]

export function TimeoutHintControl() {
  const style = useStore((s) => s.timeoutHintStyle)
  const brightness = useStore((s) => s.timeoutHintBrightness)
  const setStyle = useStore((s) => s.setTimeoutHintStyle)
  const setBrightness = useStore((s) => s.setTimeoutHintBrightness)

  const on = style !== 'off'

  return (
    <div className="flex items-center gap-1 h-7 select-none">
      <span className="text-[13px] text-muted" title="一个音超过 1 秒没弹对就开始提示 (一秒两次)">
        超时提示
      </span>
      <SegmentedControl
        value={style}
        options={STYLE_OPTIONS}
        onChange={setStyle}
        fill={false}
        size="sm"
      />
      {on && (
        <>
          <Slider
            value={brightness}
            min={1}
            max={3}
            step={1}
            onChange={setBrightness}
            className="w-12"
            ariaLabel="提示亮度"
            title="提示的强度 —— 以普通亮度为基准: 100% = 不提示; 200% = 亮度在 50%~200% 之间来回 (一秒两次)"
          />
          <span className="text-[10px] text-muted tabular-nums w-6 text-center">
            {Math.round(brightness * 100)}%
          </span>
        </>
      )}
    </div>
  )
}
