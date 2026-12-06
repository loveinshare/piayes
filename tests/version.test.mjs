// 版本号 (2026-12-01) —— 0.1.<发布序号>+<git 短 sha>
//
// 三件事要成立:
//   1. 发布序号 N 记在 VERSION 文件里, 开发分支和生产分支是同一个 N;
//   2. 角标上的版本串 = VERSION 里的号 + 构建时的 sha;
//   3. README 里那段「当前版本」由脚本改, 别的字不动.

import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  REPO_ROOT,
  BASE_COMMIT,
  README_BEGIN,
  README_END,
  commitCount,
  shortSha,
  readVersionNumber,
  writeVersionNumber,
  resolveVersion,
  syncReadme,
} from '../scripts/version.mjs'

describe('版本号', () => {
  it('提交数 = 从基准提交起的 commit 数 (跟 git 算出来的一样)', () => {
    const raw = Number(
      execFileSync('git', ['rev-list', '--count', `${BASE_COMMIT}..HEAD`], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      }).trim(),
    )
    expect(commitCount()).toBe(raw)
    expect(raw).toBeGreaterThan(0)
  })

  it('VERSION 文件里记着发布序号, 角标 = 序号 + sha', () => {
    const number = readVersionNumber()
    expect(number).toMatch(/^\d+\.\d+\.\d+$/)
    const v = resolveVersion()
    expect(v.number).toBe(number)
    expect(v.sha).toBe(shortSha())
    expect(v.version).toBe(`${number}+${v.sha}`)
  })

  it('没有 VERSION 文件 → 退回 package.json 的版本号 (不能因此构建失败)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ver-'))
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '0.1.0' }))
      const v = resolveVersion(dir)
      expect(v.number).toBe('0.1.0')
      expect(v.version).toBe('0.1.0')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('写 VERSION → 再读回来', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ver-'))
    try {
      writeVersionNumber('0.1.42', dir)
      expect(readVersionNumber(dir)).toBe('0.1.42')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('README 里的版本号', () => {
  it('只改标记之间的内容, 别的字不动', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ver-'))
    try {
      const file = path.join(dir, 'README.md')
      fs.writeFileSync(file, `前面\n\n${README_BEGIN}\n**当前版本**：\`0.1.16\`\n${README_END}\n\n后面\n`)
      syncReadme('0.1.17', dir)
      const text = fs.readFileSync(file, 'utf8')
      expect(text).toContain('**当前版本**：`0.1.17`')
      expect(text).not.toContain('0.1.16')
      expect(text).toContain('前面')
      expect(text).toContain('后面')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('没有标记区 → 报错 (别静默改错地方)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ver-'))
    try {
      fs.writeFileSync(path.join(dir, 'README.md'), '# 没有标记区\n')
      expect(() => syncReadme('0.1.17', dir)).toThrow(/版本号标记区/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('仓库里的 README 有标记区, 且当前版本号跟 VERSION 一致', () => {
    const text = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8')
    expect(text).toContain(README_BEGIN)
    expect(text).toContain(README_END)
    expect(text).toContain(`\`${readVersionNumber()}\``)
  })
})
