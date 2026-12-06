// 点阵屏的连接路线 (2026-11-27)
//
// 钉住的是「什么页面 / 什么开关 -> 走哪条路」这张表:
//
//   http 页面 (localhost / 局域网 http)  -> 只有直连 (老行为)
//   https + 局域网地址 + 直连优先开      -> 直连优先, 连不上退到公网中转
//   https + 局域网地址 + 直连优先关      -> 只有公网中转 (老行为)
//   https + 公网地址                     -> 只有公网中转 (公网地址走反代更快,
//                                          也不用在浏览器里过 LNA 那道权限)
//
// 背景: 公网站点推面板要走「浏览器 -> 云 -> 家 -> Pi」, 握手 462ms;
//       直连树莓派只要 23ms. 直连唯一的门槛是 Chrome 的「本地网络访问」权限,
//       没给就自动退回中转 —— 所以这里排的是**候选**, 不是二选一.

import { describe, it, expect } from 'vitest'
import {
  isLanAddress,
  lanAddressSpace,
  openScreenSocket,
  screenRoutes,
  stripHostPort,
  SCREEN_PROXY_PATH,
} from '../src/led/screen/screenRoute'

describe('isLanAddress', () => {
  it('局域网地址认', () => {
    expect(isLanAddress('192.168.1.113')).toBe(true)
    expect(isLanAddress('10.0.0.5')).toBe(true)
    expect(isLanAddress('172.16.3.9')).toBe(true)
    expect(isLanAddress('172.31.255.254')).toBe(true)
    expect(isLanAddress('127.0.0.1')).toBe(true)
    expect(isLanAddress('localhost')).toBe(true)
    expect(isLanAddress('pi.local')).toBe(true)
  })

  it('公网地址不认', () => {
    expect(isLanAddress('8.8.8.8')).toBe(false)
    expect(isLanAddress('11.0.0.1')).toBe(false)
    expect(isLanAddress('172.32.0.1')).toBe(false) // 172.32 已经出私网段
    expect(isLanAddress('piano.loveinshare.tech')).toBe(false)
    expect(isLanAddress('')).toBe(false)
  })

  it('带端口也认', () => {
    expect(isLanAddress('192.168.1.113:8081')).toBe(true)
  })

  it('IPv6 也认 (环回 / 链路本地 / ULA)', () => {
    expect(isLanAddress('[::1]')).toBe(true)
    expect(isLanAddress('[fe80::1]')).toBe(true)
    expect(isLanAddress('[fd00::1]')).toBe(true)
    expect(isLanAddress('[fd00::1]:8081')).toBe(true)
    expect(isLanAddress('[2001:4860:4860::8888]')).toBe(false) // 公网 IPv6
  })

  it('169.254 链路本地认', () => {
    expect(isLanAddress('169.254.10.1')).toBe(true)
  })
})

describe('lanAddressSpace —— LNA 的 local / private 之分', () => {
  it('环回与链路本地是 local', () => {
    expect(lanAddressSpace('127.0.0.1')).toBe('local')
    expect(lanAddressSpace('localhost')).toBe('local')
    expect(lanAddressSpace('[::1]')).toBe('local')
    expect(lanAddressSpace('169.254.10.1')).toBe('local')
    expect(lanAddressSpace('[fe80::1]')).toBe('local')
  })

  it('RFC1918 与 ULA 是 private (不是 local)', () => {
    // ★ 192.168.1.113 属于 private —— 传错成 local 的话, 将来 Chrome 实现了
    //   targetAddressSpace 这个参数, 匹配不上就会静默失效.
    expect(lanAddressSpace('192.168.1.113')).toBe('private')
    expect(lanAddressSpace('10.0.0.5')).toBe('private')
    expect(lanAddressSpace('172.16.3.9')).toBe('private')
    expect(lanAddressSpace('[fd00::1]')).toBe('private')
  })

  it('公网地址不是局域网', () => {
    expect(lanAddressSpace('8.8.8.8')).toBeNull()
    expect(lanAddressSpace('piano.loveinshare.tech')).toBeNull()
  })
})

describe('stripHostPort —— 设备地址里带端口时要剥掉', () => {
  it('剥掉端口', () => {
    expect(stripHostPort('192.168.1.113:8081')).toBe('192.168.1.113')
    expect(stripHostPort('192.168.1.113')).toBe('192.168.1.113')
    expect(stripHostPort('[fd00::1]:8081')).toBe('[fd00::1]')
  })

  it('带端口的设备地址不会拼出非法 URL', () => {
    // 以前拼成 ws://192.168.1.113:8081:8081 -> 构造抛 SyntaxError -> 被
    // catch 吞掉 -> 静默永远走反代, 而界面还提示「去授权本地网络」误导人.
    const routes = screenRoutes({
      host: '192.168.1.113:8081',
      pageProtocol: 'https:',
      pageHost: 'piano.loveinshare.tech',
      preferDirect: true,
    })
    expect(routes[0].url).toBe('ws://192.168.1.113:8081')
    expect(routes[0].url).not.toContain(':8081:8081')
  })
})

describe('openScreenSocket —— 第三个参数不能把浏览器弄炸', () => {
  it('构造器只认两个参数时也不抛 (多传的实参按 Web IDL 被忽略)', () => {
    const g = globalThis as unknown as { WebSocket: unknown }
    const orig = g.WebSocket
    const seen: unknown[][] = []
    class TwoArgCtor {
      constructor(...args: unknown[]) {
        seen.push(args)
      }
    }
    g.WebSocket = TwoArgCtor
    try {
      // protocols 传空数组在规范里合法 (不抛 SyntaxError), 第三个参数被忽略
      expect(() =>
        openScreenSocket({
          url: 'ws://192.168.1.113:8081',
          kind: 'direct',
          local: true,
          space: 'private',
        }),
      ).not.toThrow()
      expect(seen[0][0]).toBe('ws://192.168.1.113:8081')
      expect(seen[0][1]).toEqual([])
      // 第三个参数确实传了 —— 但不支持的浏览器会忽略它
      expect(seen[0][2]).toEqual({ targetAddressSpace: 'private' })
    } finally {
      g.WebSocket = orig
    }
  })
})

describe('screenRoutes', () => {
  const HOST = '192.168.1.113'
  const PAGE = 'https://piano.loveinshare.tech'

  it('http 页面 -> 只有直连 (老行为)', () => {
    const routes = screenRoutes({
      host: HOST,
      pageProtocol: 'http:',
      pageHost: '127.0.0.1:5173',
      preferDirect: false,
    })
    expect(routes).toHaveLength(1)
    expect(routes[0].kind).toBe('direct')
    expect(routes[0].url).toBe('ws://192.168.1.113:8081')
    expect(routes[0].local).toBe(true)
  })

  it('https + 局域网地址 + 直连优先开 -> 直连优先, 中转兜底', () => {
    const routes = screenRoutes({
      host: HOST,
      pageProtocol: 'https:',
      pageHost: PAGE,
      preferDirect: true,
    })
    expect(routes.map((r) => r.kind)).toEqual(['direct', 'proxy'])
    expect(routes[0].url).toBe('ws://192.168.1.113:8081')
    expect(routes[1].url).toBe(`wss://${PAGE}${SCREEN_PROXY_PATH}`)
  })

  it('https + 直连优先关 -> 只有公网中转 (老行为)', () => {
    const routes = screenRoutes({
      host: HOST,
      pageProtocol: 'https:',
      pageHost: PAGE,
      preferDirect: false,
    })
    expect(routes.map((r) => r.kind)).toEqual(['proxy'])
  })

  it('https + 公网地址 -> 只有公网中转 (走反代更快, 也不用过 LNA)', () => {
    const routes = screenRoutes({
      host: '8.8.8.8',
      pageProtocol: 'https:',
      pageHost: PAGE,
      preferDirect: true,
    })
    expect(routes.map((r) => r.kind)).toEqual(['proxy'])
    expect(routes[0].local).toBeUndefined()
  })

  it('中转那条跟页面同源 (https 用 wss)', () => {
    const routes = screenRoutes({
      host: HOST,
      pageProtocol: 'https:',
      pageHost: 'piano.loveinshare.tech',
      preferDirect: false,
    })
    expect(routes[0].url).toBe('wss://piano.loveinshare.tech/led-proxy/screen')
  })
})
