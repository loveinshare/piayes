// 所有测试共用的 jsdom 补丁.
//
// jsdom 没有实现的浏览器 API —— 组件里用到了就会直接抛 ReferenceError.
// 以前每个测试文件自己 stub, 结果新加一个用到的组件就又炸一次
// (2026-12-03: Transport 改用 ResizeObserver 画小节刻度 → transport_replay 全挂).
// 统一放这儿, 谁都不用再操心.

import { beforeAll } from 'vitest'

beforeAll(() => {
  // ResizeObserver —— Transport 靠它算进度条宽度 (小节刻度 / 旗子的位置)
  if (!('ResizeObserver' in globalThis)) {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
  }
})
