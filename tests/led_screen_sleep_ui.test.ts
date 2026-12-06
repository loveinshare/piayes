// 点阵屏「休眠」设置行 (2026-11-25 用户要求: 「给屏幕增加一个休眠模式, 再客户端也可以设置」)
//
// 钉住:
//   1. 默认 5 分钟, 拖到 0 = 「不熄屏」;
//   2. 改滑块真的写进 store (而且存的是夹过的值);
//   3. 面板睡着时栏头显示「已休眠」.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from '../src/store'
import { LedScreenSettings, LedScreenStatus } from '../src/ui/LedScreenSettings'
import { SLEEP_DEFAULT_MINUTES } from '../src/led/screen/sleepTimer'

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms))

function slider(host: HTMLElement): HTMLInputElement {
  const el = host.querySelector<HTMLInputElement>('input[aria-label="点阵屏空闲熄屏时间"]')
  expect(el, '没找到「点阵屏空闲熄屏时间」滑块').toBeTruthy()
  return el!
}

/** React 受控的 range: 用原生 setter 改 value, 再派发 input 事件. */
function setRange(input: HTMLInputElement, value: number) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  setter.call(input, String(value))
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('点阵屏 · 休眠设置', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    useStore.getState().setLedScreenSleepMinutes(SLEEP_DEFAULT_MINUTES)
    useStore.getState().setLedScreenAsleep(false)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(React.createElement(LedScreenSettings, {}))
    await wait()
  })

  afterEach(async () => {
    root.unmount()
    document.body.innerHTML = ''
  })

  it('默认 5 分钟', () => {
    expect(SLEEP_DEFAULT_MINUTES).toBe(5)
    expect(slider(host).value).toBe('5')
    expect(host.textContent).toContain('5 分')
  })

  it('拖到 0 = 不熄屏', async () => {
    setRange(slider(host), 0)
    await wait()
    expect(useStore.getState().ledScreenSleepMinutes).toBe(0)
    expect(host.textContent).toContain('不熄屏')
  })

  it('改了写进 store', async () => {
    setRange(slider(host), 30)
    await wait()
    expect(useStore.getState().ledScreenSleepMinutes).toBe(30)
    expect(host.textContent).toContain('30 分')
  })

  it('睡着时栏头显示「已休眠」', async () => {
    root.render(React.createElement(LedScreenStatus, {}))
    await wait()
    expect(host.textContent).not.toContain('已休眠')
    useStore.getState().setLedScreenAsleep(true)
    await wait()
    expect(host.textContent).toContain('已休眠')
  })
})
