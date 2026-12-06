// 公共乐库的读写
//
// ★ 2026-12-05: 乐库有两个来源 (见 mergeManifests):
//
//   1. **策展目录** (仓库里的 public/library/, git 跟踪) ——
//      人工整理的曲目, 内容进版本历史, 部署时跟着代码走.
//   2. **运行时目录** (DATA_DIR/public-library/, 不在 git 里) ——
//      管理员在网页界面里存上去的曲子.
//
//   以前两者是同一个目录: 管理员在界面里加一首 → 直接改 git 工作树 →
//   `git status` 变脏 → `scripts/deploy.sh` 的 `git pull --ff-only` 卡住
//   (得人工提交). 现在管理员的改动**只落运行时目录**, git 工作树不再变脏.
//
//   对外还是同一个 URL 空间 (/library/<file>):
//     运行时目录里的文件在 URL 上带 `_admin/` 前缀, 策展的不带 ——
//     两边不会撞名, 服务端按前缀决定去哪个目录找.
//
// manifest.json 长这样:
//   { version, groups: [ { id, name, items: [ { id, title, ..., file, tracks } ] } ] }
//   运行时那份多一个 `deleted: [id...]` —— 策展曲子的删除记在这儿 (墓碑),
//   不用去改 git 里的清单.
//
// 写操作用一把进程内的串行锁 —— 两个管理员同时保存不会互相覆盖 manifest.

import fs from 'node:fs'
import path from 'node:path'

/** manifest 在乐库目录里的文件名. */
export const MANIFEST_FILE = 'manifest.json'

/** 新建条目默认落在哪个分组. */
export const DEFAULT_GROUP_ID = 'admin'
export const DEFAULT_GROUP_NAME = '管理员上传'

/** 被删掉的曲子挪到这儿 (在 .gitignore 里, 不入仓). */
export const ARCHIVE_DIR = '_archive'

/**
 * 运行时目录里曲子的 URL 前缀.
 *
 * 策展的 URL 是 `/library/beethoven/x.mid`, 运行时的是
 * `/library/_admin/beethoven/x.mid` —— 两边路径空间不重叠, 同一组 id
 * 的条目也不会互相覆盖对方的文件.
 */
export const RUNTIME_PREFIX = '_admin'

/** 进程内的写锁 —— 同一时刻只允许一个 manifest 写入. */
let lock = Promise.resolve()

/**
 * 排队执行一个会改 manifest 的操作.
 * @template T
 * @param {() => Promise<T>|T} fn
 * @returns {Promise<T>}
 */
export function withLibraryLock(fn) {
  const result = lock.then(() => fn())
  // 锁本身不能被上一个任务的失败打断
  lock = result.then(
    () => {},
    () => {},
  )
  return result
}

/** 读 manifest —— 文件不存在/坏了就当空乐库 (别把服务搞挂). */
export function readManifest(libDir) {
  const p = path.join(libDir, MANIFEST_FILE)
  let raw
  try {
    raw = fs.readFileSync(p, 'utf8')
  } catch {
    return { version: 1, groups: [] }
  }
  try {
    const m = JSON.parse(raw)
    if (!m || typeof m !== 'object') return { version: 1, groups: [] }
    if (!Array.isArray(m.groups)) m.groups = []
    for (const g of m.groups) {
      if (!Array.isArray(g.items)) g.items = []
    }
    return m
  } catch (e) {
    console.warn('[library] manifest 解析失败, 当空乐库处理:', e.message)
    return { version: 1, groups: [] }
  }
}

/**
 * 读运行时目录的 manifest —— 比策展那份多一个 `deleted` 数组 (墓碑).
 *
 * 墓碑记的是「策展目录里这条被管理员删了」—— 删策展曲子的动作记在运行时
 * 目录里, 不用去改 git 里的清单 (改了就脏工作树).
 */
export function readRuntimeManifest(runtimeDir) {
  const m = readManifest(runtimeDir)
  if (!Array.isArray(m.deleted)) m.deleted = []
  return m
}

/**
 * 写 manifest —— 先写临时文件再改名, 避免写一半进程被杀导致 manifest 损坏.
 */
export function writeManifest(libDir, manifest) {
  fs.mkdirSync(libDir, { recursive: true })
  const p = path.join(libDir, MANIFEST_FILE)
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, p)
  return p
}

/** 按 id 找条目 → { group, item }. 找不到返回 null. */
export function findItem(manifest, itemId) {
  for (const g of manifest.groups) {
    for (const it of g.items) {
      if (it.id === itemId) return { group: g, item: it }
    }
  }
  return null
}

/** 找分组; 没有就建一个. */
export function ensureGroup(manifest, groupId, groupName) {
  let g = manifest.groups.find((x) => x.id === groupId)
  if (!g) {
    g = { id: groupId, name: groupName || groupId, items: [] }
    manifest.groups.push(g)
  }
  return g
}

/**
 * 把相对路径安全地拼到乐库目录下 —— 越界 (../) 一律返回 null.
 * 只允许 group/file 这种两段路径.
 */
export function safeLibraryPath(libDir, relPath) {
  if (typeof relPath !== 'string' || !relPath) return null
  const rel = relPath.replace(/\\/g, '/')
  if (rel.includes('..')) return null
  const root = path.resolve(libDir)
  const abs = path.resolve(root, rel)
  if (abs !== root && !abs.startsWith(root + path.sep)) return null
  return abs
}

/**
 * 合并策展清单与运行时清单 —— 运行时优先.
 *
 * 合并规则:
 *   - 运行时条目的 `file` 加上 `_admin/` 前缀 (URL 空间不撞名);
 *   - 同 id 的条目, 运行时那份覆盖策展那份 (管理员改过);
 *   - 运行时 `deleted` 里的 id 从结果里去掉 (策展曲子的墓碑);
 *   - 分组按 id 合并 —— 运行时分组里的条目追加到同 id 的策展分组.
 *
 * @param {object} curated 策展 manifest
 * @param {object} runtime 运行时 manifest (含 deleted)
 * @returns {object} 合并后的 manifest (运行时条目的 file 带前缀)
 */
export function mergeManifests(curated, runtime) {
  const deleted = new Set(Array.isArray(runtime.deleted) ? runtime.deleted : [])
  const groups = new Map()
  // 先铺策展的
  for (const g of curated.groups ?? []) {
    groups.set(g.id, {
      id: g.id,
      name: g.name,
      items: (g.items ?? []).filter((it) => !deleted.has(it.id)),
    })
  }
  // 再叠运行时的
  for (const g of runtime.groups ?? []) {
    let target = groups.get(g.id)
    if (!target) {
      target = { id: g.id, name: g.name || g.id, items: [] }
      groups.set(g.id, target)
    }
    for (const it of g.items ?? []) {
      const entry = {
        ...it,
        file: it.file ? `${RUNTIME_PREFIX}/${it.file}` : it.file,
        source: 'runtime',
      }
      const idx = target.items.findIndex((x) => x.id === it.id)
      if (idx >= 0) target.items[idx] = entry
      else target.items.push(entry)
    }
  }
  // 策展的条目标一下来源 (给服务端决定去哪个目录找文件)
  for (const g of groups.values()) {
    for (const it of g.items) {
      if (!it.source) it.source = 'curated'
    }
  }
  return { version: curated.version ?? 1, groups: [...groups.values()] }
}

/**
 * 从 manifest 里删掉一条 —— 返回 { group, item }, 找不到返回 null.
 */
export function removeItem(manifest, itemId) {
  for (const g of manifest.groups) {
    const idx = g.items.findIndex((it) => it.id === itemId)
    if (idx >= 0) {
      const [item] = g.items.splice(idx, 1)
      return { group: g, item }
    }
  }
  return null
}

/**
 * 把乐库里的文件挪进 _archive/ —— 不真删, 误删了还能捞回来.
 *
 * 归档目录在 .gitignore 里 (不入仓), 原路径就空了 —— 曲库不再提供这个文件.
 * 文件不存在 / 路径越界 → 返回 null.
 */
export function archiveItemFile(libDir, relPath) {
  const abs = safeLibraryPath(libDir, relPath)
  if (!abs) return null
  if (!fs.existsSync(abs)) return null
  const dest = safeLibraryPath(libDir, `${ARCHIVE_DIR}/${relPath}`)
  if (!dest) return null
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  try {
    fs.renameSync(abs, dest)
  } catch {
    return null
  }
  return dest
}

/** 生成一个新条目的 id —— 短、唯一、不跟现有的撞. */
export function newItemId() {
  return `admin-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`
}

/**
 * 文件名用的 slug —— 只留 [a-z0-9-_], 中文等一律丢掉.
 * 全被丢掉时退回 'score'.
 */
export function slugify(text) {
  const s = String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return s || 'score'
}
