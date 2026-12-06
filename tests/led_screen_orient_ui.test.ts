// 点阵屏设置里的「摆放」几行 (2026-11-28 用户要求)
//
//   「把几块板可选和几个接口可选的选项去掉 默认就是当前状态 还有翻转也去掉
//     替换为整体旋转180%」
//
// 钉住:
//   1. 设置里**不再有**「渲染哪几块屏」「HUB75 口」「上下翻转」——
//      前两个是接线的事实 (选错 = 半个面板不亮), 第三个写死在代码里了;
//   2. 有一个「整体旋转」开关, 切了写进 store;
//   3. 栏头显示的面板版面是**固定的** 4 块屏.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from '../src/store'
import { LedScreenSettings, LedScreenStatus } from '../src/ui/LedScreenSettings'
import { PANEL_SCREENS } from '../src/led/screen/screenConfig'

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms))

describe('点阵屏 · 摆放设置', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    useStore.getState().setLedScreenEnabled(true)
    useStore.getState().setLedScreenRotate180(false)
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

  /** 找那个开关 (Switch 是个 button[role=switch]) */
  function rotateSwitch(): HTMLButtonElement {
    const sw = [...host.querySelectorAll<HTMLButtonElement>('button[role="switch"]')].find((b) =>
      b.textContent?.includes('整体旋转'),
    )
    expect(sw, '没找到「整体旋转 180°」开关').toBeTruthy()
    return sw!
  }

  it('不再有「渲染哪几块屏」「HUB75 口」「上下翻转」', () => {
    expect(host.textContent).not.toContain('渲染哪几块屏')
    expect(host.textContent).not.toContain('HUB75 口')
    expect(host.textContent).not.toContain('上下翻转')
  })

  it('有「整体旋转」开关, 默认关', () => {
    expect(rotateSwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('切了写进 store', async () => {
    rotateSwitch().click()
    await wait()
    expect(useStore.getState().ledScreenRotate180).toBe(true)
  })

  it('栏头显示的面板版面是固定的四块屏', async () => {
    root.render(React.createElement(LedScreenStatus, {}))
    await wait()
    useStore.getState().setLedScreenConnected(true)
    await wait()
    expect(host.textContent).toContain(PANEL_SCREENS.join('/'))
  })
})
