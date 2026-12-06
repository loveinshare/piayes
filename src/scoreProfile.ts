// 乐谱 profile —— 跟用户绑定的「这一首曲子」的私有数据.
//
// 现在记三样东西 (2026-11-30 / 2026-12-03 用户要求):
//   1. 哪些音被用户标成了「忽略」 (画面上右键标的);
//   2. 这一首的**练习参数** —— 播放/双手/左手/右手、等弹对再走 (wait)、
//      抢先 (leadNext)、速度、移调、容差.  打开这首曲子时自动恢复;
//   3. 这一首的**练习段落** —— 用户自己起名字的 AB 段 (拿来循环练一段).
//
// 为什么单独存, 不塞进 user_prefs:
//   - prefs 是「这台设备/这个账号的通用配置」(音量、点阵屏亮度……),
//     profile 是**按曲子分**的 —— 一首曲子的手别/速度跟另一首没关系;
//   - prefs 整个 blob 有 64KB 上限, 一首滑音就能标几十个音, 曲子多了会撑爆.
//
// 存两处:
//   - localStorage 'piayes.scoreProfiles.v1' —— 这台机器的那份 (离线可用)
//   - 服务器 score_profiles 表 —— 账号的那份 (换设备登录同一账号跟着走)
//
// 键 (songKey) 的取法:
//   - 乐库曲目 → 'public:<乐库条目 id>' / 'mine:<私有谱子 id>' (跟收藏夹、分享链接同一套 id)
//   - 本地文件 → 'file:<文件名>:<字节数>' (没有稳定 id, 只能这么凑合)

import type { PracticeHand } from './store'
import { useAuth } from './auth'

/** localStorage 键 —— 跟通用配置 (piayes.prefs.v1) 分开放. */
export const PROFILE_LS_KEY = 'piayes.scoreProfiles.v1'

/** 一首曲子记着的**练习参数** —— 哪些键有值, 就恢复哪些 (没记的用全局设置). */
export interface SongSettings {
  /** 手别: 播放 / 双手 / 右手 / 左手 */
  hand?: PracticeHand
  /** 等弹对再走 */
  wait?: boolean
  /** 抢先模式 (提示现在该弹哪个 + 允许抢拍) */
  leadNext?: boolean
  /** 播放倍速 (0.25 ~ 2) */
  speed?: number
  /** 移调 (半音, -12 ~ 12) */
  transpose?: number
  /** 跟弹容差 ms (100 ~ 2000) */
  toleranceMs?: number
}

/**
 * 一个「练习段落」—— 这一首曲子里存下来的一段 (拿来循环练).
 *
 * 用户 2026-12-03: 「存成练习段落, 可以自定义名称, 存在个人乐曲 profile 里」.
 * 名字是用户自己起的 (「右手难点」「第 3 段」……), a / b 是这一段的两端 (秒).
 */
export interface PracticeSegment {
  /** 稳定 id —— 改了 a / b 也不换 (不然列表会跳来跳去) */
  id: string
  /** 用户自定义的名字 */
  name: string
  /** 起点 (秒) */
  a: number
  /** 终点 (秒) */
  b: number
}

/** 一首曲子的整份 profile. */
export interface ScoreProfile {
  /** 被标成「忽略」的音符下标 */
  ignored: number[]
  /** 这一首记着的练习参数 */
  settings: SongSettings
  /** 这一首记着的**练习段落** (自定义名字的 AB 段) */
  segments: PracticeSegment[]
}

const HANDS: readonly string[] = ['playback', 'both', 'right', 'left']

/** 一份 profile 里最多记多少个练习段落. */
export const MAX_SEGMENTS = 100
/** 段落名字最长多少字. */
export const MAX_SEGMENT_NAME = 60

/** 参数值的合法范围 —— 客户端和服务器用同一套 (服务器那边另写了一份 .mjs 版). */
export const SETTINGS_RANGE = {
  speed: [0.25, 2] as const,
  transpose: [-12, 12] as const,
  toleranceMs: [100, 2000] as const,
}

function isNoteIndex(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0
}

/** 只认白名单里的键, 值也要在合理范围内 —— 别的 (坏数据/老版本) 一律丢掉. */
export function sanitizeSettings(v: unknown): SongSettings {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const o = v as Record<string, unknown>
  const out: SongSettings = {}
  if (typeof o.hand === 'string' && HANDS.includes(o.hand)) {
    out.hand = o.hand as PracticeHand
  }
  if (typeof o.wait === 'boolean') out.wait = o.wait
  if (typeof o.leadNext === 'boolean') out.leadNext = o.leadNext
  if (typeof o.speed === 'number' && Number.isFinite(o.speed)) {
    const [lo, hi] = SETTINGS_RANGE.speed
    if (o.speed >= lo && o.speed <= hi) out.speed = o.speed
  }
  if (typeof o.transpose === 'number' && Number.isInteger(o.transpose)) {
    const [lo, hi] = SETTINGS_RANGE.transpose
    if (o.transpose >= lo && o.transpose <= hi) out.transpose = o.transpose
  }
  if (typeof o.toleranceMs === 'number' && Number.isInteger(o.toleranceMs)) {
    const [lo, hi] = SETTINGS_RANGE.toleranceMs
    if (o.toleranceMs >= lo && o.toleranceMs <= hi) out.toleranceMs = o.toleranceMs
  }
  return out
}

/**
 * 练习段落的白名单 —— 名字是文本, a / b 是非负的秒数, id 不能重.
 *
 * 服务器那边另写了一份 .mjs 版 (同样的规矩) —— 服务器不能信客户端.
 */
export function sanitizeSegments(v: unknown): PracticeSegment[] {
  if (!Array.isArray(v)) return []
  const out: PracticeSegment[] = []
  const seen = new Set<string>()
  for (const item of v) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    if (typeof o.id !== 'string' || !o.id) continue
    if (seen.has(o.id)) continue
    if (typeof o.name !== 'string') continue
    const name = o.name.trim().slice(0, MAX_SEGMENT_NAME)
    if (!name) continue
    if (typeof o.a !== 'number' || !Number.isFinite(o.a) || o.a < 0) continue
    if (typeof o.b !== 'number' || !Number.isFinite(o.b) || o.b < 0) continue
    seen.add(o.id)
    out.push({ id: o.id, name, a: o.a, b: o.b })
    if (out.length >= MAX_SEGMENTS) break
  }
  return out
}

/** 把 localStorage / 服务器上那份 (可能是老格式) 规整成 ScoreProfile. */
export function normalizeProfile(v: unknown): ScoreProfile {
  // 老格式: 直接一个数组 (只有「忽略哪些音」)
  if (Array.isArray(v)) {
    return { ignored: v.filter(isNoteIndex), settings: {}, segments: [] }
  }
  if (v && typeof v === 'object') {
    const o = v as { ignored?: unknown; settings?: unknown; segments?: unknown }
    return {
      ignored: Array.isArray(o.ignored) ? o.ignored.filter(isNoteIndex) : [],
      settings: sanitizeSettings(o.settings),
      segments: sanitizeSegments(o.segments),
    }
  }
  return { ignored: [], settings: {}, segments: [] }
}

/** 乐库曲目的 profile 键. 没有出处 (本地拖进来的文件) → null. */
export function profileKeyForLibrary(src: { scope?: string; id: string } | null): string | null {
  if (!src) return null
  const scope = src.scope === 'mine' ? 'mine' : 'public'
  return `${scope}:${src.id}`
}

/** 本地文件的 profile 键 —— 文件名 + 字节数 (同一份文件两次拖入得到同一个键). */
export function profileKeyForFile(name: string, size: number): string {
  return `file:${name}:${size}`
}

/**
 * 把「本地文件」那份 profile 迁到「我的谱子」那份.
 *
 * ★ 2026-12-05: 拖进浏览器的文件现在会自动上传到「我的谱子」——
 *   上传之后 profile 键从 `file:<名>:<字节数>` 变成 `mine:u-<id>` (规格决策 5).
 *   迁移时把旧键下记着的东西 (忽略哪些音 / 练习参数 / 练习段落) 搬到新键下,
 *   免得用户之前标的「忽略」白标了.
 *
 * @param oldKey 旧键 (`file:...`)
 * @param newKey 新键 (`mine:u-<id>`)
 */
export function migrateLocalProfile(oldKey: string, newKey: string): void {
  if (oldKey === newKey) return
  try {
    const all = loadLocalProfiles()
    const old = all[oldKey]
    if (!old) return
    const target = all[newKey]
    // 新键已经有了 → 合并 (新的优先), 不覆盖
    const merged: ScoreProfile = {
      ignored: [...new Set([...(target?.ignored ?? []), ...old.ignored])].sort((a, b) => a - b),
      settings: { ...old.settings, ...(target?.settings ?? {}) },
      segments: sanitizeSegments([...(target?.segments ?? []), ...old.segments]),
    }
    all[newKey] = merged
    delete all[oldKey]
    localStorage.setItem(PROFILE_LS_KEY, JSON.stringify(all))
  } catch {
    // 迁不了就算了 —— 用户再标一次就行
  }
}

/** 本地那一份 (全部曲子) —— 老格式 (数组) 读的时候顺手升级成新格式. */
export function loadLocalProfiles(): Record<string, ScoreProfile> {
  try {
    const raw = localStorage.getItem(PROFILE_LS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, ScoreProfile> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      out[k] = normalizeProfile(v)
    }
    return out
  } catch {
    return {}
  }
}

/**
 * 写某一首曲子的本地那一份.
 *
 * settings 传了就**合并**进去 (只更新传的那几个键), 没传就保持原来的 ——
 * 「只改忽略列表」的时候不该把记着的练习参数抹掉.
 *
 * segments 是**整份替换** (列表按 id 管理, 增删都传全量).
 */
export function saveLocalProfile(
  key: string,
  ignored: number[],
  settings?: SongSettings,
  segments?: PracticeSegment[],
): void {
  try {
    const all = loadLocalProfiles()
    const cur = all[key]
    all[key] = {
      ignored: ignored.filter(isNoteIndex),
      settings: settings ? { ...cur?.settings, ...sanitizeSettings(settings) } : cur?.settings ?? {},
      segments: segments ? sanitizeSegments(segments) : cur?.segments ?? [],
    }
    localStorage.setItem(PROFILE_LS_KEY, JSON.stringify(all))
  } catch {
    // localStorage 满了 / 被禁 —— 存不下就算了, 服务器那份还在
  }
}

/** 某一首曲子的本地那一份 (没有 → null) */
export function localProfile(key: string): ScoreProfile | null {
  const all = loadLocalProfiles()
  const v = all[key]
  return v
    ? { ignored: [...v.ignored], settings: { ...v.settings }, segments: v.segments.map((s) => ({ ...s })) }
    : null
}

/**
 * 拉账号上那份 (没登录 / 网络不通 → null).
 *
 * ★ 2026-12-05: 云端是唯一真源 —— 返回值带 `exists`:
 *   - `exists: true`  → 云端有这份 profile, 客户端**整份照用**
 *     (取消忽略 / 删掉练习段落不能复活 —— 以前是取并集, 删掉的会回来);
 *   - `exists: false` → 云端没有 → 客户端把本地那份推上去 (第一次登录 = 迁移).
 */
export async function fetchServerProfile(
  key: string,
): Promise<{ exists: boolean; profile: ScoreProfile } | null> {
  if (!useAuth.getState().user) return null
  try {
    const resp = await fetch(`/api/score-profile?song=${encodeURIComponent(key)}`, {
      credentials: 'same-origin',
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as {
      exists?: unknown
      ignored?: unknown
      settings?: unknown
      segments?: unknown
    }
    if (!Array.isArray(data?.ignored)) return null
    return {
      exists: data.exists === true,
      profile: {
        ignored: data.ignored.filter(isNoteIndex),
        settings: sanitizeSettings(data.settings),
        segments: sanitizeSegments(data.segments),
      },
    }
  } catch {
    return null
  }
}

/**
 * 把这份 profile 推到账号上 (失败就算了 —— 本地那份已经存好了).
 *
 * settings / segments 传了就一起推 (整份替换); 没传就**不带这个字段** ——
 * 服务器那份记着的参数不能被「只改了忽略列表」冲掉.
 */
export async function pushServerProfile(
  key: string,
  ignored: number[],
  settings?: SongSettings,
  segments?: PracticeSegment[],
): Promise<void> {
  if (!useAuth.getState().user) return
  try {
    const body: {
      song: string
      ignored: number[]
      settings?: SongSettings
      segments?: PracticeSegment[]
    } = {
      song: key,
      ignored,
    }
    if (settings) body.settings = settings
    if (segments) body.segments = segments
    await fetch('/api/score-profile', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    // 网络断了 —— 下次改再推
  }
}

/**
 * 推服务器的去抖 —— 连续改标记时别狂发.
 *
 * 按曲子各记一个定时器 —— 换曲时上一首的推送不能被下一首的取消掉.
 */
const PUSH_DELAY_MS = 400
const pushTimers = new Map<string, ReturnType<typeof setTimeout>>()

export function schedulePushProfile(
  key: string,
  ignored: number[],
  settings?: SongSettings,
  segments?: PracticeSegment[],
): void {
  if (!useAuth.getState().user) return
  const old = pushTimers.get(key)
  if (old) clearTimeout(old)
  pushTimers.set(
    key,
    setTimeout(() => {
      pushTimers.delete(key)
      void pushServerProfile(key, ignored, settings, segments)
    }, PUSH_DELAY_MS),
  )
}
