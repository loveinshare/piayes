import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { resolveVersion } from './scripts/version.mjs'

/**
 * 版本串 —— 0.1.<发布序号>+<git 短 sha>.
 *
 * 怎么来的: scripts/version.mjs (唯一的算法在那儿):
 *   - 发布序号 N 记在仓库根目录的 VERSION 文件里 —— 开发分支和生产分支是
 *     同一个 N, 用户拿 README 上的数字就能对上线上角标;
 *   - sha 是构建时的 git 短 sha —— 生产 (111) 上的构建经常比仓库旧, 光看版本号
 *     分不出来是哪个构建, 角标写上 sha 一眼就知道「跑的是哪次提交」;
 *   - 没有 git / 没有 VERSION 文件 → 退回 package.json 的 version, 构建不能因此失败.
 *
 * 详见 docs/deployment.md 「版本号规则」.
 */
const version = resolveVersion()

/**
 * 构建完把版本信息写成 dist/version.json.
 *
 * 线上 (https://piano.loveinshare.tech/version.json) 直接打开就能看到「这台
 * 机器跑的是哪次构建」—— 部署有没有成功, 不用猜.
 */
function versionFile(): Plugin {
  let outDir = 'dist'
  return {
    name: 'app-version-file',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      const dir = path.resolve(process.cwd(), outDir)
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        path.join(dir, 'version.json'),
        JSON.stringify(
          {
            version: version.version,
            number: version.number,
            sha: version.sha,
            count: version.count,
            base: version.base,
            builtAt: new Date().toISOString(),
          },
          null,
          2,
        ) + '\n',
      )
    },
  }
}

export default defineConfig({
  plugins: [react(), versionFile()],
  // 构建期注入版本串 (src/vite-env.d.ts 里声明) —— 左上角角标用.
  define: { __APP_VERSION__: JSON.stringify(version.version) },
  // 修访问: 显式 host='127.0.0.1' 强制 IPv4. 默认 vite 听 'localhost' 时
  // Windows 上有时只解析到 IPv6 ([::1]), 部分浏览器/代理走 IPv4 拿到 timeout.
  server: {
    host: '127.0.0.1',
    port: 5173,
    open: true,
    // 开发时前端跑在 5173, 后端 API 在 8131 (scripts/serve-dist.mjs 的 HTTP 监听)
    proxy: { '/api': 'http://127.0.0.1:8131' },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['tests/**/*.test.ts', 'tests/**/*.test.mjs'],
    exclude: ['node_modules', 'dist', 'refs/**'],
    // jsdom 缺的浏览器 API (ResizeObserver 等) 统一在这儿补 —— 见 tests/setup.ts
    setupFiles: ['tests/setup.ts'],
    // ★ 假定时器要连 performance 一起假 (2026-11-06).
    //
    // Player 的歌曲时钟在「没有音频时钟」时按**真实经过的时间**推进
    // (performance.now 差值) —— 否则浏览器把后台标签页的定时器压到 1s 一次时,
    // 整首曲子会慢几十倍. 测试里同理: performance.now 不跟着假时钟走的话,
    // 每帧的 dt 会变成真实墙钟 (几毫秒) 而不是 16ms → 曲子几乎不走.
    fakeTimers: {
      toFake: [
        'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
        'setImmediate', 'clearImmediate', 'Date', 'performance',
      ],
    },
  },
})
