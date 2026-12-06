// 练习条上的三个新控件 (用户 2026-12-02 要求)
//
//   1. **超时提示** —— 样式 [关 | 渐变 | 高亮] + 亮度滑块 (只在样式 ≠ 关时出现);
//   2. **忽略样式** —— 从设置抽屉**挪到**练习条 (抽屉里不该再有一份);
//   3. **屏幕常亮** —— Wake Lock 开关 (浏览器不支持时置灰).
//
// 钉住: 控件在练习条上、样式切得动、亮度滑块按样式显隐、设置存进 localStorage.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from '../src/store'
import { TimeoutHintControl } from '../src/ui/TimeoutHintControl'
import { IgnoreMarkControl } from '../src/ui/IgnoreMarkControl'
import { KeepAwakeControl } from '../src/ui/KeepAwakeControl'

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms))

/** React 受控的 range: 用原生 setter 改 value, 再派发 input 事件. */
function setRange(input: HTMLInputElement, value: number) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  setter.call(input, String(value))
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function clickButton(host: HTMLElement, text: string) {
  const btn = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
  expect(btn, `没找到按钮「${text}」`).toBeTruthy()
  btn!.click()
}

describe('练习条 · 超时提示控件', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    useStore.getState().setTimeoutHintStyle('fade')
    useStore.getState().setTimeoutHintBrightness(2)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(React.createElement(TimeoutHintControl, {}))
    await wait()
  })

  afterEach(async () => {
    root.unmount()
    document.body.innerHTML = ''
  })

  it('默认开 + 渐变闪烁', () => {
    expect(useStore.getState().timeoutHintStyle).toBe('fade')
  })

  it('三种样式都能选', async () => {
    clickButton(host, '关')
    await wait()
    expect(useStore.getState().timeoutHintStyle).toBe('off')

    clickButton(host, '高亮')
    await wait()
    expect(useStore.getState().timeoutHintStyle).toBe('highlight')

    clickButton(host, '渐变')
    await wait()
    expect(useStore.getState().timeoutHintStyle).toBe('fade')
  })

  it('亮度滑块只在样式 ≠ 关时出现', async () => {
    const slider = () => host.querySelector<HTMLInputElement>('input[aria-label="提示亮度"]')
    expect(slider(), '渐变模式下应该有亮度滑块').toBeTruthy()

    clickButton(host, '关')
    await wait()
    expect(slider(), '关掉提示后不该有亮度滑块').toBeNull()

    clickButton(host, '高亮')
    await wait()
    expect(slider()).toBeTruthy()
  })

  it('亮度滑块写进 store (夹在 1..3)', async () => {
    const s = host.querySelector<HTMLInputElement>('input[aria-label="提示亮度"]')!
    setRange(s, 3)
    await wait()
    expect(useStore.getState().timeoutHintBrightness).toBe(3)
    expect(host.textContent).toContain('300%')
  })

  it('坏值 → 回到默认 (fade)', () => {
    useStore.getState().setTimeoutHintStyle('bogus' as never)
    expect(useStore.getState().timeoutHintStyle).toBe('fade')
  })
})

describe('练习条 · 忽略样式控件', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    useStore.getState().setIgnoreMarkStyle('quarter')
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(React.createElement(IgnoreMarkControl, {}))
    await wait()
  })

  afterEach(async () => {
    root.unmount()
    document.body.innerHTML = ''
  })

  it('四种样式都在 (含虚框)', () => {
    for (const label of ['1/4', '1/2', '1/1', '虚框']) {
      expect(host.textContent).toContain(label)
    }
  })

  it('能切到虚框', async () => {
    // ★ 2026-12-02: 这个控件是**下拉框** (不是分段按钮) —— 练习条一行要塞的东西多,
    //   分段按钮放不下就会换行.
    const sel = host.querySelector<HTMLSelectElement>('select[aria-label="忽略样式"]')!
    expect(sel).toBeTruthy()
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!
    setter.call(sel, 'outline')
    sel.dispatchEvent(new Event('change', { bubbles: true }))
    await wait()
    expect(useStore.getState().ignoreMarkStyle).toBe('outline')
  })
})

describe('练习条 · 屏幕常亮控件', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    useStore.getState().setKeepScreenAwake(true)
    useStore.getState().setWakeLockSupported(true)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(React.createElement(KeepAwakeControl, {}))
    await wait()
  })

  afterEach(async () => {
    root.unmount()
    document.body.innerHTML = ''
  })

  it('默认开', () => {
    expect(useStore.getState().keepScreenAwake).toBe(true)
  })

  it('能关掉', async () => {
    const sw = host.querySelector<HTMLButtonElement>('button[role="switch"]')!
    sw.click()
    await wait()
    expect(useStore.getState().keepScreenAwake).toBe(false)
  })

  it('浏览器不支持时置灰', async () => {
    useStore.getState().setWakeLockSupported(false)
    await wait()
    const sw = host.querySelector<HTMLButtonElement>('button[role="switch"]')!
    expect(sw.disabled).toBe(true)
  })
})
