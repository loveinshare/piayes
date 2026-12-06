// 主界面固定 (2026-11-25 用户要求: 「前端的主界面位置能不能固定住,
//   笔记本双指滑动还有设置里面拉到下面, 主界面不要有飘动位移」)
//
// 病根: 右上角「LED 灯带」设置浮窗的内容有 ~1240px 高, 以前**不封顶也不滚** ——
//   它是 absolute 定位的, 于是把整个页面撑到 1285px 高, 页面变成可滚的.
//   触控板双指滑动 / 在浮窗里往下滑 -> 页面滚动 -> 主界面跟着飘.
//
// 钉住三件事:
//   1. 灯带 / 点阵屏两个设置浮窗: 高度封顶 + 自己内部滚 (不能比视口高);
//   2. 全局: html/body 不产生滚动 (overflow: hidden) —— 兜底, 主界面永远不动;
//   3. 面板内部滚动容器带 scroll-contain (滚到头不把滚动往外传).

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { LedScreenDock } from '../src/ui/LedScreenDock'

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms))
const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..')

/** 浮窗本体: class 里带 top-full 的那个 absolute 容器 */
function popup(host: HTMLElement): HTMLElement {
  const el = host.querySelector<HTMLElement>('div.absolute.right-0.top-full')
  expect(el, '没找到设置浮窗').toBeTruthy()
  return el!
}

describe('主界面固定', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    root.unmount()
    document.body.innerHTML = ''
    await wait()
  })

  it('点阵屏设置浮窗: 同样封顶 + 自己滚', async () => {
    root.render(React.createElement(LedScreenDock, {}))
    await wait()
    const btn = host.querySelector<HTMLButtonElement>('button[aria-label="LED 点阵屏设置"]')
    expect(btn, '没找到点阵屏设置按钮').toBeTruthy()
    btn!.click()
    await wait()

    const cls = popup(host).className
    expect(cls).toMatch(/max-h-\[/)
    expect(cls).toContain('overflow-y-auto')
    expect(cls).toContain('scroll-contain')
  })

  it('全局: html/body 不产生滚动 —— 主界面不会飘', () => {
    const css = readFileSync(join(repoRoot, 'src/index.css'), 'utf8')
    const rule = css.match(/html,\s*body\s*\{([^}]*)\}/)
    expect(rule, 'index.css 里没有 html, body 的规则').toBeTruthy()
    expect(rule![1]).toMatch(/overflow:\s*hidden/)
    expect(rule![1]).toMatch(/overscroll-behavior:\s*none/)
  })
})
