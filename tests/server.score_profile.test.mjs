// /api/score-profile —— 乐谱 profile (跟账号绑定的那份「忽略哪些音」)
//
// 跟 /api/prefs 分开: prefs 是通用配置, profile 是**按曲子分**的.
// 一个账号的某一首曲子的忽略列表, 不该跟别的曲子混在一起.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb } from '../scripts/server/db.mjs'
import { createHandler } from '../scripts/server/handler.mjs'

let server
let base
let dir
let db
/** node fetch 没有 cookie jar —— 手动带 */
let cookie = ''

beforeAll(async () => {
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
