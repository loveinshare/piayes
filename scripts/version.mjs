// 版本号 —— 一处算, 到处用.
//
//   0.1.<N>+<git短sha>
//
//   0.1      主.次版本号 (取自 package.json 的 version 前两段)
//   N        发布序号 —— 从基准提交 BASE 起数「提交数」, 每发布一次自动 +1
//   +sha     构建那一次的 git 短 sha —— 精确到「这台机器跑的是哪次提交」
//
// 为什么 N 要存在 VERSION 文件里, 而不是构建时直接数提交:
//   开发分支 (feature/song-share-favourite) 的提交数比生产分支 (deploy/public)
//   多二十几 —— 同一份代码在两条分支上数出来的 N 不一样. 用户拿 README 上的
//   数字去对线上角标, 对不上就会以为「没部署成功」. 所以 N 由发布脚本在
//   **生产分支**上算好写进 VERSION 文件, 开发分支跟着同步过去 —— 两个分支
//   显示的永远是同一个 N.
//
// 拿不到 git (tarball / 没装 git) → 退回 package.json 的 version, 不能因此构建失败.
//
// 详见 docs/deployment.md 「版本号规则」.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** 仓库根目录 */
export const REPO_ROOT = path.resolve(__dirname, '..')

/**
 * 版本号的基准提交 —— 从这里开始数提交数.
 *
 * 选它是因为它是两条长期分支 (deploy/public / feature/song-share-favourite)
 * 的分叉点, 两边都数得出来, 数字有共同起点.
 */
export const BASE_COMMIT = 'fc5146cec54f556534809ef329daf42f57f0b5c7'

/** 版本号文件 (仓库根目录) —— 记着「当前发布序号」 */
export const VERSION_FILE = path.join(REPO_ROOT, 'VERSION')

/** README 里版本号那段的标记 —— 脚本只改这两行之间的内容 */
export const README_BEGIN = '<!-- version:begin -->'
export const README_END = '<!-- version:end -->'

/** 跑一条 git 命令; 出错 (没装 git / 不是仓库) → 返回空串, 不抛 */
export function git(args, cwd = REPO_ROOT) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

/**
 * 从基准提交起, HEAD 上有多少个提交 —— 发布序号的来源.
 *
 * 只跟 HEAD 的祖先有关, 不看别的分支 → 同一个提交在任何机器上数出来都一样.
 */
export function commitCount(cwd = REPO_ROOT) {
  const n = Number(git(['rev-list', '--count', `${BASE_COMMIT}..HEAD`], cwd))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** HEAD 的短 sha */
export function shortSha(cwd = REPO_ROOT) {
  return git(['rev-parse', '--short', 'HEAD'], cwd)
}

/** package.json 的 version */
export function pkgVersion(cwd = REPO_ROOT) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/** 版本号的主.次两段 (0.1) */
export function majorMinor(cwd = REPO_ROOT) {
  const [a, b] = pkgVersion(cwd).split('.')
  return `${a ?? '0'}.${b ?? '0'}`
}

/** VERSION 文件里的发布序号 (0.1.17); 没有 / 不合法 → 空串 */
export function readVersionNumber(cwd = REPO_ROOT) {
  try {
    const v = fs.readFileSync(path.join(cwd, 'VERSION'), 'utf8').trim()
    return /^\d+\.\d+\.\d+$/.test(v) ? v : ''
  } catch {
    return ''
  }
}

/** 把发布序号写进 VERSION 文件 */
export function writeVersionNumber(number, cwd = REPO_ROOT) {
  fs.writeFileSync(path.join(cwd, 'VERSION'), `${number}\n`)
}

/**
 * 现在这个构建的版本信息.
 *
 * number = 发布序号 (VERSION 文件); sha = 构建时的 git 短 sha;
 * count = 从基准提交起的提交数 (诊断用 —— 生产构建上它应该等于 N).
 */
export function resolveVersion(cwd = REPO_ROOT) {
  const number = readVersionNumber(cwd)
  const sha = shortSha(cwd)
  const count = commitCount(cwd)
  const base = majorMinor(cwd)
  return {
    number: number || pkgVersion(cwd),
    sha,
    count,
    base,
    /** 完整的版本串 (角标上显示的) */
    version: number ? (sha ? `${number}+${sha}` : number) : pkgVersion(cwd),
  }
}

/**
 * README 里那段版本号 —— 只改标记之间的内容.
 *
 * 写成「当前版本: `0.1.17`」一行, 别的字都不动.
 */
export function syncReadme(number, cwd = REPO_ROOT) {
  const file = path.join(cwd, 'README.md')
  const text = fs.readFileSync(file, 'utf8')
  const i = text.indexOf(README_BEGIN)
  const j = text.indexOf(README_END)
  if (i < 0 || j < 0 || j < i) {
    throw new Error('README.md 里找不到版本号标记区 (<!-- version:begin --> / <!-- version:end -->)')
  }
  const body = `\n**当前版本**：\`${number}\`\n`
  const next = text.slice(0, i + README_BEGIN.length) + body + text.slice(j)
  fs.writeFileSync(file, next)
}

// ---------------------------------------------------------------------------
// 命令行: node scripts/version.mjs [show|write <number>]
// ---------------------------------------------------------------------------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2] ?? 'show'
  if (cmd === 'show') {
    console.log(resolveVersion().version)
  } else if (cmd === 'write') {
    const number = process.argv[3]
    if (!number || !/^\d+\.\d+\.\d+$/.test(number)) {
      console.error('用法: node scripts/version.mjs write <0.1.17>')
      process.exit(1)
    }
    writeVersionNumber(number)
    syncReadme(number)
    console.log(number)
  } else {
    console.error(`不认识的命令: ${cmd}`)
    process.exit(1)
  }
}
