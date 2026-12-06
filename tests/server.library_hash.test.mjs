// 内容 hash + ETag + 乐库双目录 —— 服务端侧 (S-cloud-truth-local-cache-01)
//
// 测三件事:
//   1. 乐库清单带 hash (每条一个 sha256), 文件的 ETag 就是它;
//   2. If-None-Match 命中 → 304, 没有 body;
//   3. 管理员存公共乐库落**运行时目录** (git 工作树不变脏),
//      策展目录里那条被覆盖时, 运行时那份盖住它.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { openDb } from '../scripts/server/db.mjs'
import { createHandler } from '../scripts/server/handler.mjs'
import { enableRegistration } from './helpers/registration'

let server
let base
let dir
let db
let libDir
let runtimeDir
let cookie = ''

beforeAll(async () => {
  enableRegistration()
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-libhash-'))
  db = openDb(dir)
  libDir = path.join(dir, 'library')
  runtimeDir = path.join(dir, 'public-library')
  fs.mkdirSync(path.join(libDir, 'test'), { recursive: true })

  // 策展目录里放一首曲子
  const curatedMidi = Buffer.from('MThdFAKE-CURATED-CONTENT', 'utf8')
  fs.writeFileSync(path.join(libDir, 'test', 'curated.mid'), curatedMidi)
  fs.writeFileSync(
    path.join(libDir, 'manifest.json'),
    JSON.stringify({
      version: 1,
      groups: [
        {
          id: 'test',
          name: 'Test',
          items: [
            {
              id: 'curated-1',
              title: 'Curated Song',
              subtitle: '',
              composer: '',
              key: '',
              difficulty: 3,
              tags: [],
              file: 'test/curated.mid',
              tracks: 1,
            },
          ],
        },
      ],
    }),
  )

  const handler = createHandler({
    db,
    dataDir: dir,
    root: dir,
    publicLibDir: libDir,
    runtimeLibDir: runtimeDir,
  })
  server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

afterAll(() => {
  server?.close()
  db?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

beforeEach(() => {
  cookie = ''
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

/**
 * 注册一个管理员账号 (注册接口会直接建会话).
 *
 * 注册出来的账号默认不是管理员 —— 这里直接把库里的 is_admin 置 1
 * (生产里是 ensureAdminUser 干的, 见 scripts/server/auth.mjs).
 *
 * 账号已存在 → 改成登录 (会话 cookie 会重新下发).
 */
async function registerAdmin(username) {
  const { resp, data } = await json('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'pw-pw-pw-123' }),
  })
  if (resp.status !== 200) {
    await json('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'pw-pw-pw-123' }),
    })
  }
  db.prepare('UPDATE users SET is_admin = 1 WHERE username = ?').run(username)
  return data
}

/** 注册一个普通用户并登录 (乐库现在要登录才能看). */
async function login(username = 'listener1') {
  const { resp } = await json('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'pw-pw-pw-123' }),
  })
  if (resp.status !== 200) {
    await json('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'pw-pw-pw-123' }),
    })
  }
}

describe('乐库清单: 合并两个目录 + 注入 hash', () => {
  it('没登录 → 401 (必须登录才能用)', async () => {
    const { resp } = await json('/library/manifest.json')
    expect(resp.status).toBe(401)
  })

  it('策展曲子在清单里, 且带 sha256 hash', async () => {
    await login()
    const { resp, data } = await json('/library/manifest.json')
    expect(resp.status).toBe(200)
    const item = data.groups.flatMap((g) => g.items).find((i) => i.id === 'curated-1')
    expect(item).toBeTruthy()
    expect(item.title).toBe('Curated Song')
    // hash = 文件内容的 sha256
    const expected = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(libDir, 'test', 'curated.mid')))
      .digest('hex')
    expect(item.hash).toBe(expected)
    expect(item.hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('文件本身带 ETag, 且等于清单里的 hash', async () => {
    await login()
    const { data } = await json('/library/manifest.json')
    const item = data.groups.flatMap((g) => g.items).find((i) => i.id === 'curated-1')
    const resp = await api('/library/test/curated.mid')
    expect(resp.status).toBe(200)
    expect(resp.headers.get('etag')).toBe(`"${item.hash}"`)
  })

  it('If-None-Match 命中 → 304 且无 body', async () => {
    await login()
    const { data } = await json('/library/manifest.json')
    const item = data.groups.flatMap((g) => g.items).find((i) => i.id === 'curated-1')
    const resp = await api('/library/test/curated.mid', {
      headers: { 'If-None-Match': `"${item.hash}"` },
    })
    expect(resp.status).toBe(304)
    expect(await resp.text()).toBe('')
  })

  it('清单本身也带 ETag → 命中就 304', async () => {
    await login()
    const first = await api('/library/manifest.json')
    const etag = first.headers.get('etag')
    expect(etag).toBeTruthy()
    const second = await api('/library/manifest.json', { headers: { 'If-None-Match': etag } })
    expect(second.status).toBe(304)
  })

  it('hash 变了 (文件被换) → ETag 跟着变', async () => {
    await login()
    const before = await api('/library/manifest.json')
    const beforeEtag = before.headers.get('etag')
    fs.writeFileSync(path.join(libDir, 'test', 'curated.mid'), 'MThdFAKE-CHANGED')
    const after = await api('/library/manifest.json')
    expect(after.headers.get('etag')).not.toBe(beforeEtag)
    // 换回来, 免得影响别的用例
    fs.writeFileSync(path.join(libDir, 'test', 'curated.mid'), 'MThdFAKE-CURATED-CONTENT')
  })
})

describe('管理员存公共乐库: 落运行时目录, git 工作树不变脏', () => {
  it('新存一条 → 文件在运行时目录, 策展目录不动', async () => {
    await registerAdmin('adminuser1')
    const body = Buffer.from('MThdFAKE-RUNTIME-CONTENT', 'utf8')
    const { resp, data } = await json('/api/scores/public?filename=x.mid&title=Runtime%20Song', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body,
    })
    expect(resp.status).toBe(201)
    expect(data.item.title).toBe('Runtime Song')
    // 运行时目录里有文件
    const files = fs.readdirSync(runtimeDir, { recursive: true }).filter((f) => String(f).endsWith('.mid'))
    expect(files.length).toBe(1)
    // 策展目录里**没有**新文件 (只有原来那首)
    const curatedFiles = fs.readdirSync(libDir, { recursive: true }).filter((f) => String(f).endsWith('.mid'))
    expect(curatedFiles).toEqual(['test/curated.mid'])
    // 运行时目录的 manifest 被改了, 策展的没有
    expect(fs.existsSync(path.join(runtimeDir, 'manifest.json'))).toBe(true)
    const curatedManifest = JSON.parse(fs.readFileSync(path.join(libDir, 'manifest.json'), 'utf8'))
    expect(curatedManifest.groups.flatMap((g) => g.items).map((i) => i.id)).toEqual(['curated-1'])
  })

  it('新存的条目出现在合并清单里, 文件 URL 带 _admin/ 前缀', async () => {
    await login()
    const { data } = await json('/library/manifest.json')
    const item = data.groups.flatMap((g) => g.items).find((i) => i.title === 'Runtime Song')
    expect(item).toBeTruthy()
    expect(item.file.startsWith('_admin/')).toBe(true)
    expect(item.hash).toMatch(/^[0-9a-f]{64}$/)
    // 文件能通过那个 URL 拿到
    const resp = await api(`/library/${item.file}`)
    expect(resp.status).toBe(200)
    expect(resp.headers.get('etag')).toBe(`"${item.hash}"`)
  })

  it('覆盖策展条目 → 运行时那份盖住它, 策展目录文件不动', async () => {
    await registerAdmin('adminuser1')
    const before = fs.readFileSync(path.join(libDir, 'test', 'curated.mid'), 'utf8')
    const body = Buffer.from('MThdFAKE-OVERRIDDEN', 'utf8')
    const { resp } = await json(
      '/api/scores/public?filename=curated.mid&title=Curated%20Song&itemId=curated-1&groupId=test',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body,
      },
    )
    expect(resp.status).toBe(201)
    // 策展目录的文件内容没变 (只读)
    expect(fs.readFileSync(path.join(libDir, 'test', 'curated.mid'), 'utf8')).toBe(before)
    // 合并清单里那条还是同一个 id, 但内容 hash 变了
    const { data } = await json('/library/manifest.json')
    const items = data.groups.flatMap((g) => g.items).filter((i) => i.id === 'curated-1')
    expect(items.length).toBe(1)
    expect(items[0].file.startsWith('_admin/')).toBe(true)
    const expected = crypto.createHash('sha256').update(body).digest('hex')
    expect(items[0].hash).toBe(expected)
  })

  it('删策展条目 → 记墓碑, 不改 git 里的清单', async () => {
    await registerAdmin('adminuser1')
    const curatedManifestBefore = fs.readFileSync(path.join(libDir, 'manifest.json'), 'utf8')
    const { resp } = await json('/api/scores/public/curated-1', { method: 'DELETE' })
    expect(resp.status).toBe(200)
    // 策展清单没被动过
    expect(fs.readFileSync(path.join(libDir, 'manifest.json'), 'utf8')).toBe(curatedManifestBefore)
    // 墓碑在运行时清单里
    const runtimeManifest = JSON.parse(fs.readFileSync(path.join(runtimeDir, 'manifest.json'), 'utf8'))
    expect(runtimeManifest.deleted).toContain('curated-1')
    // 合并清单里这条不见了
    await login()
    const { data } = await json('/library/manifest.json')
    expect(data.groups.flatMap((g) => g.items).find((i) => i.id === 'curated-1')).toBeUndefined()
  })
})
