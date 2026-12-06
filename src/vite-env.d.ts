/// <reference types="vite/client" />

/**
 * 构建期注入的版本串 —— `0.1.<发布序号>+<git 短 sha>`.
 *
 * 由 `vite.config.ts` 的 `define` 注入 (算法在 scripts/version.mjs); 没有 git /
 * 没有 VERSION 文件时退回 package.json 的 version.
 * 用途: 左上角角标 —— 生产 (111) 上的构建经常比仓库旧, 角标写上 sha 就能
 * 一眼看出「这台机器跑的是哪次提交」.
 */
declare const __APP_VERSION__: string
