# CLAUDE.md —— piano-follow / Piayes

浏览器里的钢琴跟弹练习（乐谱下落 + 实时判定 + LED 点阵屏指引）。
前端 React + TypeScript + Vite，后端 Node 22（`node:sqlite`）。

★ **这台机器本身就是生产机 111**（`hostname -I` → 192.168.1.111）——
代码、服务、备份远端都在本机。部署不用 ssh 过去，本机跑 `scripts/deploy.sh` 就行。

## 硬规则

1. **每次提交都要 push。** `origin` 远端（`/home/<用户>/git-backup/piano-follow.git`）
   是**唯一的异地备份** —— 提交完直接推，别问。
   （另有一个 `github` 远端 —— 那是**脱敏公开快照**，用
   `scripts/make-public-branch.sh` 单独生成，**不要**把 `deploy/public` 直接推上去。）
2. **生产分支是 `deploy/public`。** 111 上跑的就是它。开发在**某个 feature 分支**上做
   （`feature/song-share-favourite`、`feature/cloud-truth-local-cache`……），
   上线靠 **cherry-pick**，不要整体合并。
3. **不要在 111 上跑 `npm run dev:all`** —— 那是开发用的，生产由 systemd 单元管。
4. **改点阵屏的接线，先看树莓派上跑的是什么**（`/opt/bt-gpio/matrix_server.py`、
   `/etc/systemd/system/led-matrix.service`）—— 面板的口数 / 亮度是**物理事实**，
   接管画面不等于可以重新配置面板。
5. **动共享文件前先 `git fetch`**，并确认目标分支上别人改过什么（部署.md §3）。

## 版本号规则

版本串 = `0.1.<N>+<git 短 sha>`（页面左上角角标，构建时注入）。

- `N`（发布序号）记在仓库根目录的 **`VERSION` 文件**里 —— 开发分支和生产分支
  显示的是**同一个 N**，这样用户拿 README 上的数字就能对上线上角标。
- `N` 由 `npm run release` 在**生产分支 `deploy/public` 上**算出来（从基准提交
  `fc5146c` 起数提交数），同时写进 `VERSION` 并同步 README 顶部那段「当前版本」。
- 发布后**把这次 release 提交 cherry-pick 回开发分支**，两边才一致。

```bash
npm run version                  # 看当前提交是什么版本
npm run release "chore(release): 版本号 0.1.18"   # 只在 deploy/public 上跑
```

规则细节见 `docs/deployment.md` §4。

## 上线流程

```bash
# 1) 开发分支: 提交 + push
git switch feature/<你的分支> && git commit -am "..." && git push

# 2) 生产分支: cherry-pick 代码 + 发布（版本号）+ push
git switch deploy/public && git pull --ff-only
git cherry-pick <sha>
npm run release "chore(release): 版本号 0.1.N"

# 3) 部署 —— 就在本机（这台机器 = 111），不用 ssh
bash scripts/deploy.sh

# 4) 把 release 提交 cherry-pick 回开发分支（README / VERSION 跟上）
```

## 机器

| 机器 | 地址 | 说明 |
|---|---|---|
| **111（就是本机）** | 192.168.1.111 | 生产机。代码 `~/code/piano-follow`，服务单元 `~/.config/systemd/user/piano-follow.service`。**部署 = 本机跑 `scripts/deploy.sh`**，没有 ssh key 这回事 |
| 树莓派 | 192.168.1.113 | 点阵屏 `matrix_server.py`（ws 8081），用户 `loveinshare`（ssh 走 `scripts/bt_pi/deploy.py` 的 paramiko） |

## 主视图

- `flow`（下落音符，默认）/ `staff`（五线谱）—— 顶栏图标或 `V` 键切换，存 prefs 里。
- 五线谱的纯逻辑在 `src/render/staffModel.ts`（时值换算 / 拍长 / 三连音识别），
  组件在 `src/render/StaffView.tsx`（懒加载 —— VexFlow 有 1MB+，别塞进主包）。
- **改五线谱的时值/符杠/三连音，先改 `staffModel.ts` 并跑 `tests/staffModel.test.ts`** ——
  那里面有时值/附点/休止符/复拍子拍长/三连音的护栏。

## 常用命令

```bash
npm run typecheck        # tsc -b
npm test                 # vitest
npm run build            # tsc -b && vite build（会写 dist/version.json）
```

Python 用 `/home/<用户>/anaconda3/bin/python3`（本机）；
笔记本（Windows）上是 `c/Users/<用户>/anaconda3/python.exe`。
ssh 到树莓派走 paramiko（`scripts/bt_pi/deploy.py`）。
