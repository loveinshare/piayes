// 点阵屏的连接路线 —— 「直连树莓派」还是「走服务器反代」.
//
// 为什么有两条路 (2026-11-27 用户问: 「真的不能用浏览器直连113的ws吗」):
//
//   反代 (老办法): 浏览器 → ECS(云) → 111(家) → Pi
//       公网那一段来回跑两趟, 实测握手 462ms, 面板推帧被上行带宽卡住.
//   直连:         浏览器 → Pi
//       局域网一跳, 实测握手 23ms.
//
// 差别只在**浏览器肯不肯直连局域网地址**:
//
//   - 页面本身是 http (localhost / 局域网 http) -> 一直都能直连.
//   - 页面是 https (公网站点) -> Chrome 会用 Local Network Access (LNA) 拦一下:
//     用户在地址栏图标那里授权「允许访问本地网络」之后就能直连 (实测 23ms);
//     没授权 (或者是 Firefox / Safari, 它们没这套机制) -> 直连失败.
//
// 所以这里不是「二选一」, 而是**排候选**: 先试直连, 连不上马上换反代.
// 反代那条永远留着 —— 面板不能因为直连被拦就彻底不能用.
//
// 授权入口 (给用户看的文案在 src/ui/LedScreenSettings.tsx):
//   地址栏左边的图标 → 网站设置 → 允许访问本地网络
//   (或者 chrome://settings/content/localNetworkAccess)

/** 树莓派上 matrix_server 的端口 */
export const SCREEN_PORT = 8081

/** 反代路径 —— 屏幕这条跟灯带不是一台设备, 得单开一个路径. */
export const SCREEN_PROXY_PATH = '/led-proxy/screen'

/** 这条路是干什么用的 —— 界面上显示「直连」还是「公网中转」 */
export type ScreenRouteKind = 'direct' | 'proxy'

export interface ScreenRoute {
  /** 要连的 WebSocket 地址 */
  url: string
  /** 直连树莓派 还是 服务器反代 */
  kind: ScreenRouteKind
/**
 * 目标是**局域网地址** —— 建连时带上 `targetAddressSpace`.
 *
 * ⚠ **这个第三参数目前没有任何浏览器实现** —— WHATWG WebSockets 规范的
 *   构造器 IDL 里只有 `(url, protocols = [])` 两个参数 (第三参数是 Chrome
 *   的实验性扩展, 到 2026-11 为止连 Chrome 158 都没实现, 实测传了也照样被
 *   Local Network Access 拦). 所以它是**前瞻性预留**, 不是现在就能用的开关.
 *
 *   ★ 真正的门槛只有 LNA 授权: Chrome/Edge ≥147、Firefox ≥151 会弹
 *     「允许访问本地网络」, 用户点一次才放行. **Safari 没有这个机制**,
 *     它永远走反代.
 *
 *   传了也不会抛异常: Web IDL 的构造函数按签名取前 N 个形参, 多传的实参
 *   被直接忽略 —— Firefox / Safari / 旧 Chrome 里行为等同 `new WebSocket(url)`.
 */
  local?: boolean
  /**
   * 局域网地址的**种类** —— 对齐 LNA 的 address space 划分:
   *   'local'   = 环回 (127/8, ::1) 与链路本地 (169.254/16, fe80::/10)
   *   'private' = RFC1918 (10/8, 172.16/12, 192.168/16) 与 ULA (fc00::/7)
   *
   * 192.168.1.113 属于 **private** (不是 local) —— 传错的话将来 Chrome
   * 实现了这个参数, 匹配不上就会静默失效.
   */
  space?: 'local' | 'private'
}

/**
 * 局域网地址的种类 —— 对齐 LNA 的 address space 划分.
 *
 * 'local'   = 环回 (127/8, ::1) 与链路本地 (169.254/16, fe80::/10)
 * 'private' = RFC1918 (10/8, 172.16/12, 192.168/16) 与 ULA (fc00::/7)
 *
 * 不是局域网地址就返回 null. 方向很重要: **绝不能把公网地址认成局域网**
 * (那会让页面去直连一个公网 IP, 白白绕过反代还多一次暴露).
 */
export type LanSpace = 'local' | 'private'

/** 设备地址里的端口 —— 用户常顺手写成 192.168.1.113:8081, 拼 URL 前必须剥掉. */
export function stripHostPort(host: string): string {
  return (host ?? '').trim().replace(/:\d+$/, '')
}

/**
 * host 是不是局域网地址, 属于哪一类.
 *
 * 只有局域网地址才值得直连 —— 公网地址本来就能从公网访问, 走反代更快
 * (反代离 ECS 近, 而且不用在浏览器里过 LNA 那道权限).
 */
export function lanAddressSpace(host: string): LanSpace | null {
  const h = (host ?? '').trim().toLowerCase()
  if (!h) return null
  const bare = stripHostPort(h)
  if (h === 'localhost' || h.endsWith('.localhost')) return 'local'
  if (h.endsWith('.local')) return 'private' // mDNS —— 解析出来一般是私有段
  // IPv6 字面量: [::1] / [fe80::1] / [fd00::1]
  if (bare.startsWith('[') && bare.endsWith(']')) {
    const ip = bare.slice(1, -1)
    if (ip === '::1') return 'local'
    if (/^fe[89ab]/.test(ip)) return 'local' // fe80::/10 链路本地
    if (/^f[cd]/.test(ip)) return 'private' // fc00::/7 ULA
    return null
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  if (a === 127) return 'local' // 环回
  if (a === 169 && b === 254) return 'local' // 链路本地
  if (a === 10) return 'private' // 10.0.0.0/8
  if (a === 192 && b === 168) return 'private' // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return 'private' // 172.16.0.0/12
  return null
}

/** host 是不是局域网地址. */
export function isLanAddress(host: string): boolean {
  return lanAddressSpace(host) !== null
}

/**
 * 排出「依次尝试」的连接路线.
 *
 * - 页面不是 https (localhost / 局域网 http) -> 只有直连 (跟老行为一样).
 * - 页面是 https:
 *     开了「直连优先」且主机在局域网里 -> [直连, 反代] (直连失败自动回退)
 *     否则 -> [反代] (跟老行为一样)
 */
export function screenRoutes(opts: {
  /** 点阵屏设备地址 (树莓派) */
  host: string
  /** 页面协议: 'https:' / 'http:' */
  pageProtocol: string
  /** 页面 host (含端口) —— 反代跟页面同源 */
  pageHost: string
  /** 用户开没开「直连优先」 */
  preferDirect: boolean
}): ScreenRoute[] {
  const space = lanAddressSpace(opts.host)
  const direct: ScreenRoute = {
    // ★ 端口要先剥掉 —— 用户在「设备地址」里常写 192.168.1.113:8081,
    //   直接拼会变成 ws://192.168.1.113:8081:8081 (非法 URL → 构造抛异常
    //   → 被 catch 吞掉 → 静默永远走反代, 而界面上还显示「去授权本地网络」误导人).
    url: `ws://${stripHostPort(opts.host)}:${SCREEN_PORT}`,
    kind: 'direct',
    local: space !== null,
    space: space ?? undefined,
  }
  const proxy: ScreenRoute = {
    url: `${opts.pageProtocol === 'https:' ? 'wss:' : 'ws:'}//${opts.pageHost}${SCREEN_PROXY_PATH}`,
    kind: 'proxy',
  }
  // 页面不是 https -> 本来就能直连局域网, 不需要反代.
  if (opts.pageProtocol !== 'https:') return [direct]
  // https 页面: 先试直连 (LNA 没授权就自动落到反代).
  if (opts.preferDirect && direct.local) return [direct, proxy]
  return [proxy]
}

/**
 * 建 WebSocket 用的第三个参数 (Chrome 的实验性 targetAddressSpace).
 *
 * TypeScript 的 DOM 库还没有这个签名, 所以自己声明一个.
 */
export type ScreenWsOptions = { targetAddressSpace?: 'local' | 'private' }

/** WebSocket 构造函数 (带第三个参数的那种). */
type ScreenWsCtor = new (
  url: string,
  protocols?: string | string[],
  options?: ScreenWsOptions,
) => WebSocket

/**
 * 按路线建 WebSocket.
 *
 * 局域网地址的直连会带上 `targetAddressSpace` —— ⚠ **目前没有任何浏览器实现它**
 * (规范 IDL 只有两个参数), 所以这一行今天等于没做; 留着是等 Chrome 把它落地
 * 时的「混合内容官方豁免」. 别的浏览器会忽略第三个实参, 行为不变.
 *
 * 真正决定能不能直连的是 **LNA 授权** (Chrome/Edge ≥147 / Firefox ≥151
 * 弹框让用户点「允许」; Safari 没有 → 永远走反代).
 */
export function openScreenSocket(route: ScreenRoute): WebSocket {
  const Ctor = WebSocket as unknown as ScreenWsCtor
  if (route.space) return new Ctor(route.url, [], { targetAddressSpace: route.space })
  return new Ctor(route.url)
}
