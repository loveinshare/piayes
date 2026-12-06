// /api/score-profile —— 乐谱 profile (跟账号绑定的那份「忽略哪些音」)
//
// 跟 /api/prefs 分开: prefs 是通用配置, profile 是**按曲子分**的.
// 一个账号的某一首曲子的忽略列表, 不该跟别的曲子混在一起.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { openDb } from '../scripts/server/db.mjs'
import { createHandler } from '../scripts/server/handler.mjs'
import { enableRegistration } from './helpers/registration'

// node:sqlite 不在 module.builtinModules 里 —— 静态 import 会被 vite 想打包.
// 用 createRequire 走运行时 require (跟 scripts/server/db.mjs 一个路子).
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')

let server
let base
let dir
let db
/** node fetch 没有 cookie jar —— 手动带 */
let cookie = ''

beforeAll(async () => {
  enableRegistration()
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-profile-'))
  db = openDb(dir)
  const handler = createHandler({ db, dataDir: dir, root: dir })
  server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

afterAll(() => {
  server?.close()
  db?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

async function api(pathname, opts = {}) {
  const headers = { ...(opts.headers ?? {}) }
  if (cookie) headers.Cookie = cookie
  const resp = await fetch(base + pathname, { ...opts, headers })
  const setCookie = resp.headers.get('set-cookie')
  if (setCookie) cookie = setCookie.split(';')[0]
  return resp
}

async function json(pathname, opts) {
  const resp = await api(pathname, opts)
  const text = await resp.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {}
  return { resp, data }
}

async function register(username) {
  const r = await json('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'hunter2secret' }),
  })
  expect(r.resp.status).toBe(201)
  return r
}

describe('/api/score-profile', () => {
  it('没登录 → 401', async () => {
    const get = await json('/api/score-profile?song=public%3Ademo')
    expect(get.resp.status).toBe(401)
    const put = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:demo', ignored: [1] }),
    })
    expect(put.resp.status).toBe(401)
  })

  it('存了能取回来', async () => {
    await register('profile_a')
    const put = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:fantaisie', ignored: [3, 7, 9] }),
    })
    expect(put.resp.status).toBe(200)

    const get = await json('/api/score-profile?song=public%3Afantaisie')
    expect(get.resp.status).toBe(200)
    expect(get.data.ignored).toEqual([3, 7, 9])
  })

  it('再存一次 → 覆盖 (不是合并)', async () => {
    const put = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:fantaisie', ignored: [11] }),
    })
    expect(put.resp.status).toBe(200)
    const get = await json('/api/score-profile?song=public%3Afantaisie')
    expect(get.data.ignored).toEqual([11])
  })

  it('没存过的曲子 → 空列表', async () => {
    const get = await json('/api/score-profile?song=public%3Anever-seen')
    expect(get.resp.status).toBe(200)
    expect(get.data.ignored).toEqual([])
  })

  it('song 不合法 → 400', async () => {
    const bad = await json('/api/score-profile?song=' + encodeURIComponent('a b/c'))
    expect(bad.resp.status).toBe(400)
    const badPut = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: '', ignored: [] }),
    })
    expect(badPut.resp.status).toBe(400)
  })

  it('ignored 不是数组 → 400', async () => {
    const r = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:x', ignored: 'nope' }),
    })
    expect(r.resp.status).toBe(400)
  })

  it('别的账号看不到我的 profile', async () => {
    // 先存一份
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:private-one', ignored: [42] }),
    })
    // 换个人登录
    cookie = ''
    await register('profile_b')
    const get = await json('/api/score-profile?song=public%3Aprivate-one')
    expect(get.resp.status).toBe(200)
    expect(get.data.ignored).toEqual([])
  })

  it('登出之后 → 401', async () => {
    await json('/api/auth/logout', { method: 'POST' })
    const get = await json('/api/score-profile?song=public%3Ax')
    expect(get.resp.status).toBe(401)
  })
})

// ------------------------------------------------------------------
// 练习参数 (2026-11-30): 每一首曲子记自己那套 (手别/等弹对再走/抢先/
// 速度/移调/容差) —— 换设备登录同一账号也跟着走.
// ------------------------------------------------------------------

describe('/api/score-profile · 练习参数', () => {
  beforeAll(async () => {
    cookie = ''
    await register('profile_settings')
  })

  it('存了能取回来', async () => {
    const put = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        song: 'public:params',
        ignored: [],
        settings: {
          hand: 'right', wait: true, leadNext: false,
          speed: 0.75, transpose: -2, toleranceMs: 500,
        },
      }),
    })
    expect(put.resp.status).toBe(200)

    const get = await json('/api/score-profile?song=public%3Aparams')
    expect(get.resp.status).toBe(200)
    expect(get.data.settings).toEqual({
      hand: 'right', wait: true, leadNext: false,
      speed: 0.75, transpose: -2, toleranceMs: 500,
    })
  })

  it('不认识的键 / 越界的值 → 丢掉 (服务器不信客户端)', async () => {
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        song: 'public:badvals',
        ignored: [],
        settings: {
          hand: 'nope', speed: 99, transpose: 30, toleranceMs: 5,
          wait: 'yes', evil: 1, leadNext: true,
        },
      }),
    })
    const get = await json('/api/score-profile?song=public%3Abadvals')
    expect(get.data.settings).toEqual({ leadNext: true })
  })

  it('只改忽略列表 (不带 settings) → 服务器上记着的参数保持不动', async () => {
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:keep', ignored: [], settings: { hand: 'left' } }),
    })
    // 老客户端 / 只标了忽略的音 —— 不带 settings
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:keep', ignored: [1, 2] }),
    })
    const get = await json('/api/score-profile?song=public%3Akeep')
    expect(get.data.ignored).toEqual([1, 2])
    expect(get.data.settings).toEqual({ hand: 'left' })
  })

  it('settings 不是对象 → 400', async () => {
    const r = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:x', ignored: [], settings: 'nope' }),
    })
    expect(r.resp.status).toBe(400)
  })

  it('参数是按曲子分的 —— 另一首不受影响', async () => {
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:other', ignored: [], settings: { hand: 'both' } }),
    })
    const get = await json('/api/score-profile?song=public%3Aparams')
    expect(get.data.settings.hand).toBe('right')
  })
})

describe('老库没有 settings 列 → 打开时补上 (迁移)', () => {
  it('ALTER 加列, 老数据还在', () => {
    const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-profile-old-'))
    try {
      const raw = new DatabaseSync(path.join(oldDir, 'piano-follow.db'))
      raw.exec(`
        CREATE TABLE score_profiles (
          user_id    INTEGER NOT NULL,
          song_key   TEXT    NOT NULL,
          ignored    TEXT    NOT NULL DEFAULT '[]',
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, song_key)
        )
      `)
      raw.prepare('INSERT INTO score_profiles VALUES (1, ?, ?, ?)').run('public:old', '[5]', 1)
      raw.close()

      const db2 = openDb(oldDir)
      const cols = db2.prepare('PRAGMA table_info(score_profiles)').all().map((c) => c.name)
      expect(cols).toContain('settings')
      expect(cols).toContain('segments')
      const row = db2.prepare('SELECT ignored, settings, segments FROM score_profiles').get()
      expect(row.ignored).toBe('[5]')
      expect(row.settings).toBe('{}')
      expect(row.segments).toBe('[]')
      db2.close()
    } finally {
      fs.rmSync(oldDir, { recursive: true, force: true })
    }
  })
})

// ------------------------------------------------------------------
// 练习段落 (2026-12-03): 用户自己起名字的 AB 段 —— 存在这一首的 profile 里.
// ------------------------------------------------------------------

describe('/api/score-profile · 练习段落', () => {
  beforeAll(async () => {
    cookie = ''
    await register('profile_segments')
  })

  it('存了能取回来 (名字 + 两端)', async () => {
    const put = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        song: 'public:segs',
        ignored: [],
        segments: [
          { id: 's1', name: '右手难点', a: 2, b: 6 },
          { id: 's2', name: '左手慢板', a: 8, b: 12 },
        ],
      }),
    })
    expect(put.resp.status).toBe(200)

    const get = await json('/api/score-profile?song=public%3Asegs')
    expect(get.resp.status).toBe(200)
    expect(get.data.segments).toEqual([
      { id: 's1', name: '右手难点', a: 2, b: 6 },
      { id: 's2', name: '左手慢板', a: 8, b: 12 },
    ])
  })

  it('不认识的键 / 越界的值 → 丢掉 (服务器不信客户端)', async () => {
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        song: 'public:badsegs',
        ignored: [],
        segments: [
          { id: 'ok', name: '好的', a: 1, b: 2 },
          { id: '', name: '没 id', a: 1, b: 2 },
          { id: 'x1', name: '   ', a: 1, b: 2 }, // 名字全是空格
          { id: 'x2', name: '负数', a: -1, b: 2 },
          { id: 'x3', name: '不是数', a: '1', b: 2 },
        ],
      }),
    })
    const get = await json('/api/score-profile?song=public%3Abadsegs')
    expect(get.data.segments).toEqual([{ id: 'ok', name: '好的', a: 1, b: 2 }])
  })

  it('只改忽略列表 (不带 segments) → 服务器上记着的段落保持不动', async () => {
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        song: 'public:keepsegs',
        ignored: [],
        segments: [{ id: 'k1', name: '留着', a: 0, b: 4 }],
      }),
    })
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:keepsegs', ignored: [1, 2] }),
    })
    const get = await json('/api/score-profile?song=public%3Akeepsegs')
    expect(get.data.ignored).toEqual([1, 2])
    expect(get.data.segments).toEqual([{ id: 'k1', name: '留着', a: 0, b: 4 }])
  })

  it('segments 不是数组 → 400', async () => {
    const r = await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: 'public:x', ignored: [], segments: 'nope' }),
    })
    expect(r.resp.status).toBe(400)
  })

  it('段落是按曲子分的 —— 另一首不受影响', async () => {
    await json('/api/score-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        song: 'public:seg-other',
        ignored: [],
        segments: [{ id: 'o1', name: '别的曲子', a: 0, b: 1 }],
      }),
    })
    const get = await json('/api/score-profile?song=public%3Asegs')
    expect(get.data.segments).toHaveLength(2)
  })
})
