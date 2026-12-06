// scripts/version.mjs 的类型声明 —— vite.config.ts 从这里 import.

export declare const REPO_ROOT: string
export declare const BASE_COMMIT: string
export declare const VERSION_FILE: string
export declare const README_BEGIN: string
export declare const README_END: string

export interface VersionInfo {
  /** 发布序号 (0.1.17) */
  number: string
  /** 构建时的 git 短 sha */
  sha: string
  /** 从基准提交起的提交数 */
  count: number
  /** 版本号的主.次两段 (0.1) */
  base: string
  /** 完整版本串 (0.1.17+e69e0e1) */
  version: string
}

export declare function git(args: string[], cwd?: string): string
export declare function commitCount(cwd?: string): number
export declare function shortSha(cwd?: string): string
export declare function pkgVersion(cwd?: string): string
export declare function majorMinor(cwd?: string): string
export declare function readVersionNumber(cwd?: string): string
export declare function writeVersionNumber(number: string, cwd?: string): void
export declare function resolveVersion(cwd?: string): VersionInfo
export declare function syncReadme(number: string, cwd?: string): void
