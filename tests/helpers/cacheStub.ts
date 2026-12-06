// Cache API 的内存实现 —— 给 jsdom 用.
//
// jsdom **没有** 实现 Cache API (浏览器里是 secure context 才有的), 而我们的
// 缓存逻辑要测「命中就不下载」这种行为 —— 所以这里给一个最小可用的替身.
//
// 只实现我们用到的四个方法: open / match / put / delete / keys.
// 键按字符串 (我们用 `${url}#${hash}` 当键).

interface Entry {
  url: string
  body: ArrayBuffer
  headers: Record<string, string>
}

const stores = new Map<string, Map<string, Entry>>()

class FakeCache {
  constructor(private readonly name: string) {}

  private get map(): Map<string, Entry> {
    let m = stores.get(this.name)
    if (!m) {
      m = new Map()
      stores.set(this.name, m)
    }
    return m
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const key = typeof request === 'string' ? request : request instanceof URL ? request.href : request.url
    const entry = this.map.get(key)
    if (!entry) return undefined
    return new Response(entry.body.slice(0), { headers: entry.headers })
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = typeof request === 'string' ? request : request instanceof URL ? request.href : request.url
    const body = await response.arrayBuffer()
    const headers: Record<string, string> = {}
    response.headers.forEach((v, k) => {
      headers[k] = v
    })
    this.map.set(key, { url: key, body, headers })
  }

  async delete(request: RequestInfo | URL): Promise<boolean> {
    const key = typeof request === 'string' ? request : request instanceof URL ? request.href : request.url
    return this.map.delete(key)
  }

  async keys(): Promise<Request[]> {
    // ★ 真实的 Cache API 返回的 Request 里 url **不带 fragment** ——
    //   所以键必须是合成地址 (见 src/cache/blobCache.ts 的说明).
    return [...this.map.keys()].map((k) => new Request(k))
  }
}

class FakeCacheStorage {
  async open(name: string): Promise<FakeCache> {
    return new FakeCache(name)
  }
}

/** 把假的 Cache API 装到 globalThis 上 —— 装之前先把旧的清掉 (测试之间隔离). */
export function installCacheStub(): void {
  stores.clear()
  ;(globalThis as unknown as { caches: unknown }).caches = new FakeCacheStorage()
}

/** 卸掉假的 Cache API (恢复「不支持」的状态). */
export function uninstallCacheStub(): void {
  stores.clear()
  delete (globalThis as unknown as { caches?: unknown }).caches
}

/** 当前缓存里有哪些键 (测试断言用). */
export function cacheKeys(name: string): string[] {
  return [...(stores.get(name)?.keys() ?? [])]
}
