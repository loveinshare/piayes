// 「忽略」记号的样式 —— 放在**练习条**上 (用户 2026-12-02 要求从设置抽屉挪过来).
//
// 被标成「忽略」(不弹、不计分) 的音在画面上怎么标:
//   1/4 · 1/2 · 1/1 = 音条上盖一层斜线, 盖住上面那一段;
//   虚框 = 音条不填色, 只画一圈虚线框 —— **点阵屏上也是空心框**.
//
// ★ 说明文字放在 title (悬停提示) 里而不是行内 —— 练习条是横排的,
//   塞一段话会把整行撑开. 抽屉里原来那段说明的内容一字没少, 只是换了载体.
//
// ★ 为什么用下拉框而不是分段按钮 (2026-12-02 用户报「设置会变成两行」):
//   练习条这一行要塞的东西多 (手别 / 等弹对 / 抢先 / 容差 / 倒计时 / 速度 /
//   超时提示 / 忽略 / 常亮), 分段按钮一行放不下就会换行, 主体被挤扁.
//   「忽略样式」是很少改的设置 → 收成一个下拉框, 省下 100 多像素.

import { useStore } from '../store'
import type { IgnoreMarkStyle } from '../types'

const OPTIONS: { value: IgnoreMarkStyle; label: string }[] = [
  { value: 'quarter', label: '1/4' },
  { value: 'half', label: '1/2' },
  { value: 'full', label: '1/1' },
  { value: 'outline', label: '虚框' },
]

const HELP =
  '被标成「忽略」(不弹、不计分) 的音在画面上怎么标:\n' +
  '1/4 · 1/2 · 1/1 = 音条上盖一层斜线, 盖住上面那一段;\n' +
  '虚框 = 音条不填色, 只画一圈虚线框 (点阵屏上也是空心框).'

export function IgnoreMarkControl() {
  const style = useStore((s) => s.ignoreMarkStyle)
  const setStyle = useStore((s) => s.setIgnoreMarkStyle)

  return (
    <label className="flex items-center gap-1.5 h-7 select-none" title={HELP}>
      <span className="text-[13px] text-muted">忽略</span>
      <select
        className="pl-2 pr-1 h-7 text-xs rounded border border-border bg-bg text-text focus:outline-none focus:border-accent cursor-pointer w-14"
        value={style}
        onChange={(e) => setStyle(e.target.value as IgnoreMarkStyle)}
        aria-label="忽略样式"
      >
        {OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}
