// 乐谱 profile —— 跟用户绑定的「这一首曲子」的私有数据.
//
// 目前只有一样东西: **哪些音被用户标成了「忽略」** (画面上右键标的).
//
// 为什么单独存, 不塞进 user_prefs:
//   - prefs 是「这台设备/这个账号的通用配置」(容差、亮度、移调……),
//     profile 是**按曲子分**的 —— 一首曲子的忽略列表跟另一首没关系;
//   - prefs 整个 blob 有 64KB 上限, 一首滑音就能标几十个音, 曲子多了会撑爆.
//
// 存两处:
//   - localStorage 'piayes.scoreProfiles.v1' —— 这台机器的那份 (离线可用)
//   - 服务器 score_profiles 表 —— 账号的那份 (换设备登录同一账号跟着走)
//
// 键 (songKey) 的取法:
//   - 乐库曲目 → 'public:<乐库条目 id>' / 'mine:<私有谱子 id>' (跟收藏夹、分享链接同一套 id)
//   - 本地文件 → 'file:<文件名>:<字节数>' (没有稳定 id, 只能这么凑合)

import { useAuth } from './auth'

/** localStorage 键 —— 跟通用配置 (piayes.prefs.v1) 分开放. */
export const PROFILE_LS_KEY = 'piayes.scoreProfiles.v1'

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

/** 本地那一份 (全部曲子) */
export function loadLocalProfiles(): Record<string, number[]> {
  try {
    const raw = localStorage.getItem(PROFILE_LS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, number[]>
  } catch {
    return {}
  }
}

/** 写某一首曲子的本地那一份 */
export function saveLocalProfile(key: string, ignored: number[]): void {
  try {
    const all = loadLocalProfiles()
    all[key] = ignored
    localStorage.setItem(PROFILE_LS_KEY, JSON.stringify(all))
  } catch {
    // localStorage 满了 / 被禁 —— 存不下就算了, 服务器那份还在
  }
}

/** 某一首曲子的本地那一份 (没有 → null) */
export function localProfile(key: string): number[] | null {
  const all = loadLocalProfiles()
  const v = all[key]
  return Array.isArray(v) ? v.filter((n) => Number.isInteger(n) && n >= 0) : null
}

/**
 * 拉账号上那份 (没登录 / 网络不通 → null).
 *
 * 服务器那份是「用户在别的设备上标的」—— 比本地全, 要合进来.
 */
export async function fetchServerProfile(key: string): Promise<number[] | null> {
  if (!useAuth.getState().user) return null
  try {
    const resp = await fetch(`/api/score-profile?song=${encodeURIComponent(key)}`, {
      credentials: 'same-origin',
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as { ignored?: unknown }
    if (!Array.isArray(data?.ignored)) return null
    return data.ignored.filter((n): n is number => Number.isInteger(n) && n >= 0)
  } catch {
    return null
  }
}

/** 把这份 profile 推到账号上 (失败就算了 —— 本地那份已经存好了). */
export async function pushServerProfile(key: string, ignored: number[]): Promise<void> {
  if (!useAuth.getState().user) return
  try {
    await fetch('/api/score-profile', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ song: key, ignored }),
    })
  } catch {
    // 网络断了 —— 下次改再推
  }
}

/** 推服务器的去抖 —— 连续改标记时别狂发. */
const PUSH_DELAY_MS = 400
let pushTimer: ReturnType<typeof setTimeout> | null = null

export function schedulePushProfile(key: string, ignored: number[]): void {
  if (!useAuth.getState().user) return
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    pushTimer = null
    void pushServerProfile(key, ignored)
  }, PUSH_DELAY_MS)
}
