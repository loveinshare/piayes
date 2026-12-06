// 发布 —— 把版本号写好, 提交, 推上去.
//
//   npm run release "chore(release): 版本号 0.1.18"
//
// 干什么:
//   1. 算下一个发布序号 N = 从基准提交起的提交数 + 1 (这次提交自己也算一个);
//   2. 把 N 写进 VERSION 文件, 并同步 README 里那段「当前版本」;
//   3. 提交 (只提交 VERSION + README.md) 并 push.
//
// 为什么单独一个提交: 版本号必须跟**它描述的那次构建**是同一个提交, 用户拿
// README 上的数字对页面左上角的角标才对得上. 把版本号放在发布提交里, 角标
// (构建时注入) 和 README (同一个提交里的文本) 天然一致.
//
// ★ 只能在**生产分支 deploy/public** 上跑 —— 别的分支的提交数跟生产不一样,
//   算出来的 N 跟线上对不上.
//
// 详见 docs/deployment.md 「版本号规则」.

import { execFileSync } from 'node:child_process'
import path from 'node:path'
import {
  REPO_ROOT,
  commitCount,
  majorMinor,
  writeVersionNumber,
  syncReadme,
  git,
} from './version.mjs'

const msg = process.argv.slice(2).join(' ').trim()
if (!msg) {
  console.error('用法: npm run release "<提交信息>"')
  process.exit(1)
}

/** 跑一条 git 命令, 输出直接透给用户看 */
function run(args) {
  return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
const next = `${majorMinor()}.${commitCount() + 1}`

writeVersionNumber(next)
syncReadme(next)
console.log(`版本号 → ${next}  (分支 ${branch}, 从基准提交起 ${commitCount()} 个提交)`)

run(['add', 'VERSION', 'README.md'])

// 没什么可提交的 (版本号已经是这个数) → 跳过提交, 只推
if (git(['diff', '--cached', '--name-only'])) {
  run(['commit', '-m', msg])
} else {
  console.log('版本号没变 —— 不用再提交')
}

run(['push'])
console.log(`发布完成: ${next}`)
