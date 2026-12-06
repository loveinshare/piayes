// 点阵屏设置里的「直连优先」(2026-11-27)
//
// 钉住三件事:
//   1. 设置里有「直连优先」开关, 默认开着, 点一下能关 (存进 prefs);
//   2. 走着公网中转 + 设备在局域网时, 界面要点名「去允许访问本地网络」
//      —— 不然用户只看到「延迟大」, 不知道去哪儿点;
//   3. 状态牌上要看出走的是哪条路.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from '../src/store'
import { LedScreenSettings, LedScreenStatus } from '../src/ui/LedScreenSettings'

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms))

let host: HTMLElement
let root: ReturnType<typeof createRoot>

/** 「直连优先」那个开关 (靠它自己的标签认). */
function directSwitch(): HTMLButtonElement {
  const btns = Array.from(host.querySelectorAll<HTMLButtonElement>('button[role="switch"]'))
  const el = btns.find((b) => b.textContent?.includes('直连树莓派'))
  expect(el, '没找到「直连优先」开关').toBeTruthy()
  return el!
}

describe('点阵屏「直连优先」', () => {
  beforeEach(() => {
    useStore.getState().setLedScreenDirect(true)
    useStore.getState().setLedScreenRoute(null)
    useStore.getState().setLedScreenHost('192.168.1.113')
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    root.unmount()
    document.body.innerHTML = ''
  })

  it('默认开着, 点一下能关', async () => {
    root.render(React.createElement(LedScreenSettings, {}))
    await wait()
    expect(directSwitch().getAttribute('aria-checked')).toBe('true')

    directSwitch().click()
    await wait()
    expect(useStore.getState().ledScreenDirect).toBe(false)
    expect(directSwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('走着公网中转 -> 提示去允许访问本地网络', async () => {
    useStore.getState().setLedScreenRoute('proxy')
    root.render(React.createElement(LedScreenSettings, {}))
    await wait()
    expect(host.textContent).toContain('允许访问本地网络')
  })

  it('已经直连了 -> 不再提示', async () => {
    useStore.getState().setLedScreenRoute('direct')
    root.render(React.createElement(LedScreenSettings, {}))
    await wait()
    expect(host.textContent).not.toContain('允许访问本地网络')
  })

  it('状态牌上能看出走的是哪条路', async () => {
    useStore.getState().setLedScreenConnected(true)
    useStore.getState().setLedScreenRoute('direct')
    root.render(React.createElement(LedScreenStatus, {}))
    await wait()
    expect(host.textContent).toContain('已连接')
    expect(host.textContent).toContain('直连')

    useStore.getState().setLedScreenRoute('proxy')
    await wait()
    expect(host.textContent).toContain('公网中转')
  })
})
