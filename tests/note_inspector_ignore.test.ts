// 音符检视浮层里的「忽略」—— 跟弹时这些音不算数.
//
// 需求 (2026-11-26 用户):
//   - 画面上右键 → 浮层里加一项「忽略」;
//   - Shift+右键可以多选, 一次把几个音一起标上;
//   - 滑音那种能标几十个 → 再给一个「清除本曲全部忽略」.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { NoteInspector } from '../src/ui/NoteInspector'
import type { NoteHit } from '../src/types'

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms))

const HIT: NoteHit = {
  index: 42,
  note: { midiNote: 60, time: 1.5, duration: 0.5, track: 0, hand: 'right' },
  measure: 3,
  beat: 2,
}

function buttonWith(host: HTMLElement, text: string): HTMLButtonElement {
  const btn = [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(text))
  expect(btn, `没找到「${text}」这个按钮`).toBeTruthy()
  return btn as HTMLButtonElement
}

describe('音符检视浮层: 忽略', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>
  let toggled: number
  let cleared: number

  beforeEach(async () => {
    toggled = 0
    cleared = 0
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    root.unmount()
    document.body.innerHTML = ''
  })

  function render(props: Partial<React.ComponentProps<typeof NoteInspector>> = {}) {
    root.render(
      React.createElement(NoteInspector, {
        hit: HIT,
        pos: { x: 100, y: 100 },
        selection: [42],
        allIgnored: false,
        ignoredCount: 0,
        onToggleIgnore: () => { toggled++ },
        onClearAll: () => { cleared++ },
        onClose: () => {},
        ...props,
      } as never),
    )
    return wait()
  }

  it('有「忽略这些音」这一项', async () => {
    await render()
    expect(buttonWith(host, '忽略这些音')).toBeTruthy()
  })

  it('「忽略」在**最上面** —— 标题栏下面第一行 (用户: 这个功能最常用)', async () => {
    await render()
    const rows = [...host.querySelectorAll('button')]
    const ignoreIdx = rows.findIndex((b) => (b.textContent ?? '').includes('忽略这些音'))
    const codeIdx = rows.findIndex((b) => (b.textContent ?? '').includes('编码'))
    const nameIdx = rows.findIndex((b) => (b.textContent ?? '').includes('音名'))
    expect(ignoreIdx).toBeGreaterThanOrEqual(0)
    expect(codeIdx).toBeGreaterThan(ignoreIdx)
    expect(nameIdx).toBeGreaterThan(ignoreIdx)
  })

  it('点一下 → 调 onToggleIgnore', async () => {
    await render()
    buttonWith(host, '忽略这些音').click()
    await wait()
    expect(toggled).toBe(1)
  })

  it('多选时显示「已选 N 个」', async () => {
    await render({ selection: [42, 43, 44] })
    expect(host.textContent).toContain('已选 3 个')
  })

  it('全都标过了 → 显示「取消忽略」', async () => {
    await render({ allIgnored: true })
    expect(buttonWith(host, '取消忽略')).toBeTruthy()
    expect(host.textContent).not.toContain('忽略这些音')
  })

  it('本曲有忽略的音 → 显示「清除本曲全部忽略」, 点一下调 onClearAll', async () => {
    await render({ ignoredCount: 12 })
    const btn = buttonWith(host, '清除本曲全部忽略')
    expect(host.textContent).toContain('12 个')
    btn.click()
    await wait()
    expect(cleared).toBe(1)
  })

  it('本曲没有忽略的音 → 不显示清除按钮', async () => {
    await render({ ignoredCount: 0 })
    expect(host.textContent).not.toContain('清除本曲全部忽略')
  })

  it('没传 onToggleIgnore (谱子编辑器里) → 不显示忽略那一段', async () => {
    await render({ onToggleIgnore: undefined, onClearAll: undefined })
    expect(host.textContent).not.toContain('忽略这些音')
    expect(host.textContent).not.toContain('清除本曲全部忽略')
  })
})
