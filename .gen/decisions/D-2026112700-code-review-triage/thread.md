---
id: D-2026112700-code-review-triage
kind: thread
title: 代码评审后的优化方向与待拍板项排序
created: 2026-11-27T00:46:00+08:00
updated: 2026-11-27T00:52:00+08:00
status: resolved
feature: code-review
links: [S-code-review-01]
author: agent
---

# D-2026112700-code-review-triage · 代码评审后的优化方向与待拍板项排序

> 权威记录，append-only。页面（page.html）与本文冲突时以本文为准。

## 背景

- 这次变更要达成：把 2026-11-26 全仓代码评审（`.gen/reports/2026112603-代码评审与优化方向.html`）出的 **82 条独立问题**（88 条原始去重后）转成**可执行的切片序列** —— 哪些做、按什么顺序做、哪些先不做。
- 为什么现在必须定：评审只出方向不定顺序。82 条里 10 条是公网可利用的安全洞、18 条是用户可见正确性问题、15 条是性能、6 条是治理闸门 —— **如果不排优先级，下一步就会是"挑个看着顺眼的改"**，于是安全洞继续开着、而「忽略」功能刚写完的两个 bug 继续烂着。
- 前置：用户先把 `backup/main` 的 5 个提交合并进来（`92d5126`），其中 `4a6c938 chore(led): LED 灯带整体归档` 砍掉了 14146 行 —— **评审结论必须按新代码复核**，四个 agent 并行复核后 12 条作废、62 条存活、新增 6 条。
- 相关产物：`.gen/reports/2026112603-代码评审与优化方向.html`、`.gen/workflow/handoffs/2026112603-code-review.md`
- 相关切片：`S-code-review-01`

---

## Round 1 · 2026-11-26T23:55 — 「忽略」功能的两个 bug

### agent

**核心问题**：「忽略」功能（用户新写的，提交 `b5b58dc`/`fc5146c`）在 wait 模式下失效，且同音高的忽略音会吞掉正常音的提前按 —— 现在修吗？

- Bug 1：`PlayAlong.setIgnored`（`:194-208`）只重建 `ignored`/`ignoredByMidi`/`optional`，**从不碰 `required`**；能摘掉 required 的 `releaseNote`（`:364-368`）全项目零调用（死代码）。→ wait 模式下播放头已冻在音 N，用户右键标忽略 → 忽略无效（仍冻着），且弹它时 `userPress` 先查 required → 判 `late` → `Player.markHit` → **照常加 hits/perfect/连击**，直接违反 `PlayAlong.ts:23-32` 写下的「弹对了也不进成绩」。
- Bug 2：`userPress` 顺序是 required → `optionalMatch` → `ignoredPressMatch`（`:226-238`）→ recent。`ignoredPressMatch` 窗口 `[t-win, t+dur+win]`，只要按下的键与忽略音**同音高**且落在窗口内，就返回 `'ignored-hit'` 且**不写 `recent`** → 同音高的正常音还没到点时这次提前按被吞掉 → 可能被判漏弹。

选项：两个都修 / 只修 Bug1 / 先记着 / 先给复现步骤。

### 用户批复

> 两个都修（推荐）

### agent 回应

落切片 `S-fix-ignore-01`：`PlayAlong.setIgnored` 要把已在 `required` 里的音摘掉（顺带让 `releaseNote` 不再是死代码）；`userPress` 里把 `ignoredPressMatch` 排到 `recent` 之后。两处同文件、改动小。

---

## Round 2 · 2026-11-26T23:58 — 点阵屏的设备令牌

### agent

**核心问题**：点阵屏这条链的令牌要不要强制？

- `matrix_server.py:94` `REQUIRE_TOKEN` 默认 false，`led-matrix.service` **没设** `LED_REQUIRE_TOKEN=1` → 令牌文件不在就**匿名放行**（只打一条 warning）= fail-open。
- 但 `LedScreenSettings.tsx:190` 的 hint 写「留空 = 不带令牌」—— 前端留空就**不发 auth**（`ScreenController.ts:337`），Pi 在令牌文件存在时**强制**要 auth → 1008 → 前端落进通用分支 → **每 2 秒重连一次，界面只显示「连接断开」**。令牌错与网络故障在 UI 上完全无法区分。
- 附带：协议注释漂移（两个文件头都写顶层 `token`，实际是 `args.token`）、`scripts/pi_screen_push.py` 在加了令牌的 Pi 上直接不可用。

选项：强制（fail-closed）/ 不强制但修诊断 / 两套可切换 / 先不管。

### 用户批复

> 先不管令牌

### agent 回应

**推迟**。原因为「先不管令牌」—— 明确的推迟，不是拒绝。风险与解锁条件登记进 `ambiguities.md`（A-002）。**注意**：这条与 Round 9 的「设备令牌会进 git」是**两件事** —— 那条是数据泄露，不是鉴权强度，仍在 Round 9 单独处理（但也一并推迟，见 Round 9）。

---

## Round 3 · 2026-11-27T00:00 — 偏好不落盘

### agent

**核心问题**：4 个偏好（音量/移调/节拍器/倒计时）刷新即丢，怎么修？

`store.ts` 里 UI 接的是**不落盘**的 setter（`:1103/1118/1119/1120`），而会 `savePrefs` 的 `*Persistent` 版本（`:1249-1254`）**全项目零调用**。落盘版 `setHandPersistent`/`setWaitMsPersistent`/`setWait`/`setWaitMs`（`waitMs` 是已废弃字段）同样是死的 —— **8 个死 setter**。

选项：合并成唯一 setter / 只把 UI 接到 `*Persistent` / 只修那 4 个。

### 用户批复

> 合并成唯一 setter（推荐）

### agent 回应

落切片 `S-fix-prefs-01`：删 8 个死 setter（含 `*Persistent` 家族 + `setWait` + `setWaitMs`，`waitMs` 一并撤出 `UIState`/`PrefsState`/`PersistedPrefs`），把 `savePrefs` 直接放进 `setVolume`/`setTranspose`/`setMetronome`/`setUseCountdown`（照抄 `setHand:1334-1337` 的写法）。**根因除掉**，以后不会再接错。代价：改 store 接口 + 4 个 UI 调用点 + 全量回归。

---

## Round 4 · 2026-11-27T00:02 — 移调统一到哪一边

### agent

**核心问题**：移调语义没定，而代码里现在有 3 种互相打架的约定。

| 地方 | 用哪个音高 |
|---|---|
| 音条**位置** `FallingNotes.tsx:453` | `midi + transpose` |
| 音条**宽度** `:964-967` | `isBlackKey(midi)`（**未移调**） |
| 键盘**高亮** `:796/815` | `midi + transpose`（但注释写的是减号） |
| **判定** `Player.ts:1092` → `fileNoteOn(idx, note.midiNote)` | **完全不含 transpose** |
| 错按 toast `App.tsx:1122` | `lastWrongMidi + transpose` |
| 点阵屏 `ScreenRenderer.tsx:540` | `midi + transpose`（**这条是对的**） |

净效果：**声音移调了、画面移调了、判定没移调** —— 界面让你按 D4，判定只认 C4。

选项：统一到「移调后」/ 统一到「原谱面」/ 拆成两个开关 / 先不管。

### 用户批复

> 统一到「移调后」（推荐）

### agent 回应

落切片 `S-fix-transpose-01`：**画面、判定、输出三者统一到 `P+transpose`**。要改三处：① 判定改用移调后音高（`PlayAlong.fileNoteOn` 收到 `note.midiNote + transpose`，且 `Player.pressedNotes` 存物理键原始音高，匹配时要加同一个 transpose）；② `noteWidth(midi, whiteKeyW, transpose)` 内部用 `midi+transpose` 判黑键（对齐点阵屏 `ScreenRenderer.tsx:540` 的正确写法）；③ 键盘高亮去掉 `+transpose`（`pressed` 装的就是物理键）。**不动 `Scoring.ts` 的阈值**。

⚠ 这条改的是判定路径，触及 `K-timing-window`（critical）—— 属于 L3，需人评审；本次的批复即人签字。

---

## Round 5 · 2026-11-27T00:05 — MusicXML 两个数据级错误

### agent

**核心问题**：`parseXml.ts` 两个数据错误怎么排？

① **休止符被吞进前一个音的时值**（`:205-215`）：丢弃自己的 `<duration>`，改用「同 track 下一个 note 的时间差」倒推 → 休止符只推进 tick 不进 `notes` → 前一个音的时值 = 自身时值 + 中间所有休止符。实测四分音符 + 二分休止符 → **1.5 秒（3 倍）**。
② **多 part 的 `<sound tempo>` 污染全曲速度**（`:82`/`:119-130`）：`tempoChanges` 是函数级全局单例，每 part 又恢复自己的 tick 游标 → part2 在 ticks=0 的 tempo 与 part1 同 ticks → `:127` 直接覆盖 part1 的 120。实测 2 part → **整首慢 2 倍**，无报错；且数组**从不排序**。

选项：两个都修 / 只修 ② / 两个 + per-part divisions / 先不管。

### 用户批复

> 两个 + 顺带修 per-part divisions

### agent 回应

落切片 `S-fix-musicxml-01`（`src/parser/parseXml.ts` 一个文件）：① 用音符自己的 `<duration>` 算 `noteEnd`（`ticksToSeconds` 现成可用，**顺带把 O(n²) 时值反查干掉**）；② tempo 只取 part1 + 进 `ticksToSeconds` 前排序 + 同 ticks 保留第一条；③ `<divisions>` 改成 per-part 读（现在取整份文档第一个，异构文件后面的 part 时间轴会整体错位）。**`<voice>` 不在本切片** —— 那要扩数据模型（L3），另记入 `ambiguities.md`。

---

## Round 6 · 2026-11-27T00:08 — 进 git 的备份产物

### agent

**核心问题**：私有谱子 + 密码哈希 + 设备令牌都在版本控制的 `server-data/` 里，怎么处理？

- `.gitignore:51` 的 `!server-data/**` 是**否定规则**且排在 `*.mid`/`*.mxl` 之后 → `git check-ignore -v server-data/uploads/1.mid` 命中该行，**没被忽略**（实测）
- `db-backup.mjs:74-88` 把 `DATA_DIR/uploads/`（用户私有谱子原文件）拷进仓库；`deploy.sh:48` 每次部署都跑
- 被跟踪的 `server-data/piano-follow.db` **已含** `loveinshare` 用户名 + `scrypt$…` 哈希（字节扫描确认）
- 你新加的**点阵屏设备令牌** → `savePrefs` → `/api/prefs` → `user_prefs` → 下次快照 → 进受控的 DB

选项：备份只留净化版 / 整个移出 git / 只挡 uploads + 令牌 / 先不管。

### 用户批复

> 先不管

### agent 回应

**推迟**。风险与解锁条件登记进 `ambiguities.md`（A-003）。与 Round 2 的令牌项同源（令牌既进 git 又参与鉴权），一并推迟。

---

## Round 7 · 2026-11-27T00:10 — 治理闸门与 CI

### agent

**核心问题**：这堆做多少？

① `node .gen/scripts/gen.mjs test` 在 Windows 上必挂（已复现：56 用例 55 过 1 挂）—— 仓库无 `.gitattributes` + `core.autocrlf=true` → 模板落盘 CRLF → `gen.test.mjs:268` 正则写死 `\n`；同一条正则在 Linux CI 通过 → 「本地红、CI 绿」
② `gen.mjs:1836` `code = r.status || 0` → spawn 失败/被信号杀死时 `status` 为 `null` → **自测根本没跑起来，命令却报成功**（比红灯危险）
③ CI 只跑 4 步 npm 流程；现成的 `.gen/templates/ci/gen-lint.yml` **从未安装**；Python 88 例零 CI 覆盖
④ `on: push: [main]` → feature 分支不经 CI
⑤ `tests/repro_chopin.test.ts` 被 gitignore → 5 用例永不入 CI

选项：全做 / 先修两个红的 / 修红的 + 接 CI / 先不管。

### 用户批复

> 先不管

### agent 回应

**推迟**。风险与解锁条件登记进 `ambiguities.md`（A-004）。⚠ 注意 ①② 两份失败档案（`F-2026112604-gen-test-crlf` / `F-2026112604-gen-test-exit-code`）保持 `status: open` 不动。

---

## Round 8 · 2026-11-27T00:13 — perfect / good 是否跟随用户容差

### agent

**核心问题**：判定口径的分叉怎么定？

`Scoring.ts:62-86` 注释写「perfect/good 由 hit 派生」，但 `PlayAlong.ts:162-176` 三条窗口走**两条口径** —— `hitWindow()` 看 `toleranceCustom`，`perfectWindow()`/`goodWindow()` **不看**。后果：容差自定义成 500ms → 命中放宽 10 倍，perfect 一点没放宽 → 成绩单「命中了但一个 perfect 都没有」。且 `Scoring.ts:82` 的语义（容差只能收紧）与同文件注释（更宽松以用户为准）自相矛盾。

选项：不跟随（绝对质量档）/ 跟随（按容差缩放）/ 只把注释改对 / 先不管。

### 用户批复

> 先不管

### agent 回应

**推迟**。这条落在 `K-timing-window`（critical，判定口径唯一真源），推迟期间**风险明确登记**进 `ambiguities.md`（A-005）：用户在慢练模式下会得到「命中了但一个 perfect 都没有」的成绩单，且 `Scoring.ts` 与 `PlayAlong.ts` 的口径分叉会持续误导后续维护者。解锁条件：用户想改成绩单口径时开决策页。

---

## Round 9 · 2026-11-27T00:15 — 性能先做哪一块

### agent

**核心问题**：性能这 15 条先做哪块？

量化：① `matrix_server.py` 的 `mirror_chain_bands` 逐像素 Python，生产 `MATRIX_CHAIN_REV=1,1` → **每帧都在跑**，32768 次切片/帧、30fps ≈ 98 万次/秒；② `ScreenRenderer.tsx:243/245` 每帧 224KB 分配 + 四遍扫全曲；③ `FallingNotes.tsx:631` 每帧重建 TempoMap（bpms=1946 → 每帧 O(n log n) sort + 23 万对象/秒）；④ `App.tsx:87` 订阅 `currentTime` → 10Hz 全树重渲染，全仓无一个 `React.memo`；⑤ 引擎里 3 处 O(N) 每帧扫描；⑥ `ScoreEditor` 拖动 O(n) 全量重绘。

选项：点阵屏那条链 / 前端 60fps 路径 / 只做最便宜的几条 / 两坨都做 / 先不管。

### 用户批复

> 点阵屏那条链（推荐）

### agent 回应

落切片 `S-perf-screen-01`（`src/led/screen/` + `scripts/bt_pi/pi/matrix_server.py`）：
- `mirror_chain_bands` 改 `bytearray.reverse()` + 扩展切片换 R/B → 每行 2 次 C 调用。**现有 4 个不变性测试正好钉住**（`test_matrix_server.py` 的 `ChainRevTest`）
- 帧缓冲乒乓复用（**必须两块交替** —— `frameGate.ts:56` 的 `a === b` 会把帧全跳过 → 画面冻结）
- `drawNotes` 改一遍分类四桶绘制（`resolveHand` 只算一次，不再每音符扫 4 遍）

**前端 60fps 那块（③④⑤⑥）不在本轮**，登记进 `ambiguities.md`（A-006）留待后续。

---

## Round 10 · 2026-11-27T00:18 — 引擎记账一致性

### agent

**核心问题**：这批「状态表记的和实际发声的对不上」的问题做多少？

① `Player.ts:1661-1671` `freezeAt` 停音时不删 `playingNotes`/`noteRoutes` → `:1127-1142` 收尾再发一次 NoteOff → 同音高重复时迟到的第二次把**新的那个音掐断**
② `Accompaniment.ts:42/271/278` `activeNotes` 以 midi 为键 → 同音高并发互相掐断 + NoteOff 可能**早于**已排程的 NoteOn 到达设备 → 电钢卡键（合成器侧同样的问题在 P1-13 早修过）
③ `Accompaniment.ts:268/277` NoteOff 用**当前** transpose 反查音高 → 播放中改移调 → 卡键
④ `KeyboardInput.ts:96/110/127` 全用 `performance.now()`（MIDI 路径已用 `e.timeStamp`）→ 主线程一忙判定就偏
⑤ `PlayAlong.ts:473/479` 负 dt 被 `let dtMax = 0` 截断 → 走 `Player.markHit(idx, 0)` → **提前按一律记 perfect**

选项：全做 / 只做 MIDI Out 两条 / 只做「音被莫名掐断」/ 先不管。

### 用户批复

> 全做（推荐）

### agent 回应

落切片 `S-fix-engine-01`（3 个文件：`Player.ts` / `Accompaniment.ts` / `PlayAlong.ts` + `KeyboardInput.ts`）：
① `freezeAt` 停音时同步 `playingNotes`/`noteRoutes`，**但把「灯灭」与「发声停」拆成两件事**（灯灭还要发 `onNoteOff`）；或用 `releasedIdx: Set<number>` 让收尾循环跳过已释放的
② `activeNotes` 改按 **(midi, voice)** 记账（照搬合成器 P1-13 的修法），同音高 FIFO 释放，每条记录自带自己的 `when` 使 NoteOff 永不早于自己的 NoteOn
③ NoteOff 用**发声时记下的音高**而不是重算 transpose
④ 键盘改用 `e.timeStamp`（兜底同 MIDI 路径：`typeof e.timeStamp === 'number' && e.timeStamp > 0 ? e.timeStamp : performance.now()`）
⑤ 负 dt 改成「按绝对偏差取最小」并把带符号的真实 delta 传给 `markHit`

**不动 `Scoring.ts` 的阈值数值** —— 只改 delta 的表达方式。

---

## Round 11 · 2026-11-27T00:22 — 归档留下的账

### agent

**核心问题**：清到什么程度？

- 根目录 `firmware/` 只剩 **975 个 `.pio/libdeps` vendor 文件**、零自有源码，且**没进 `.gitignore`** → 下次 `git add -A` 就入库
- **3 处指向已归档文件的悬空引用**（R10 违规）：`Player.ts:1002` 注释指向已不存在的 `src/led/scanCursor.ts`；`Player.ts:543-546` `getRequiredIndices()` 全仓零调用（死代码）；`App.tsx:692/706` 两处注释描述已删除的灯带行为
- 死代码：`PlayAlong.ts` 的 `cursorNoteOn`/`releaseNote` —— 抢先模式现在有**两个可能的真源**；`store.ts:986-988` 残留 3 个灯带字段
- 归档物 **18 处悬空 import**，但 vitest include 只认 `tests/**`、tsconfig include 只有 `["src","tests"]` → 归档物**既不跑也不 typecheck**，坏到什么程度都无声

选项：全清 / 只修会被马上踩的 / 全清 + 修归档物到能跑 / 先不管。

### 用户批复

> 全清（推荐）

### agent 回应

落切片 `S-hygiene-01`：
① `.gitignore` 加 `firmware/`（先挡住 975 个 vendor 文件）
② 删 3 处悬空引用 + `getRequiredIndices()` + `store.ts` 残留的 3 个灯带字段
③ 删 `PlayAlong.cursorNoteOn`/`releaseNote`（抢先模式只留 `Player` 的 lead 游标一个真源；`releaseNote` 的功能已被 Round 1 的 `setIgnored` 复用，别删混了）
④ `archive/led-strip/` 加 README 写明「不可直接复活，需先重接 18 处 import」

---

## Round 12 · 2026-11-27T00:25 — 树莓派侧的灯带

### agent

**核心问题**：前端归档了，Pi 那半边还活着，跟前端一起归档吗？

`scripts/bt_pi/pi/` 下的 `led_remote.py`/`ws_led_bridge.py`/`bt_gpio_daemon.py` + 三个 service 仍在；前端已无入口；**88 个 Python 用例里有 24 个（27%）在测一条没有前端用户的代码**；`install.sh:96` 仍 `systemctl enable bt-gpio.service` 而 `bt_gpio_daemon.py` 的 BLE SPP **无鉴权 + GPIO 无白名单 + 行长无上限**（射频范围内任何人可改树莓派任意 GPIO）；`led-matrix.service:12` 有 `Conflicts=led-remote.service`；三者共用同一个 `/opt/bt-gpio/led_token`（跟点阵屏令牌的归属含糊同根因）。

选项：一起归档 + 停用 / 留代码只停用 / 只关掉最危险的那个 / 先不管。

### 用户批复

> 一起归档 + 停用（推荐）

### agent 回应

落切片 `S-archive-pi-led-01`：
① 灯带三个服务 + 6 个脚本 + 3 个 systemd 单元进 `archive/led-strip/`
② `install.sh` 不再安装/enable 它们；生产上 `systemctl disable --now`
③ 删 `test_led_reliability.py`（24 例）—— 它测的是一条已没有前端用户的代码
④ `led_token` 的归属理清：只归点阵屏（`led-matrix.service` 保留 `LED_TOKEN_FILE`）
⑤ 顺带关掉 `bt_gpio_daemon` 那个射频范围内的未授权 GPIO 控制面

---

## Round 13 · 2026-11-27T00:28 — 健壮性小修

### agent

**核心问题**：做哪些？

① **乐库 manifest 白屏**：`library.ts:60` 零 shape 校验 + `Library.tsx:632-635` `TRACK_BADGE[item.tracks].cls` 裸查表 → `tracks` 少一个字段就是 `undefined.cls` → TypeError → 整个乐库面板崩掉（无 ErrorBoundary）。而 `tracks: "multi"` 这种值**已真实存在**于 `public/library/manifest.json`
② **500 回显内部信息**：`api.mjs:813` 把 `e.message` 原样回客户端（可能是 SQLite 原始报错或绝对路径）
③ **畸形 Cookie → 500**：`auth.mjs:243` 的 `decodeURIComponent` 无 try/catch → 一个 `Cookie: pf_session=%ZZ` 让每个 API 请求变 500 而不是 401

选项：三个都修 / 只修 ① / 只修 ②③ / 先不管。

### 用户批复

> 三个都修（推荐）

### agent 回应

落切片 `S-fix-robust-01`：① `TRACK_BADGE` 加兜底（未知值显示「—」）+ `loadManifest()` 后做 item 级清洗；② 500 一律回固定文案，细节只进日志 + 加 `X-Request-Id`（`crypto.randomUUID()`，零依赖）；③ `parseCookies` 的 `decodeURIComponent` 套 try/catch，坏 cookie 直接跳过。

---

## Round 14 · 2026-11-27T00:31 — 服务端安全

### agent

**核心问题**：这簇做多少？

① `_archive` 屏蔽可被 `%5f` 绕过（已实测复现）② `ensureAdminUser` fail-open 提权（可抢注 `loveinshare` → 下次重启即管理员）③ 登录限流只按 IP（换 IP 即无限撞库；且 `clientIp` 正确性绑死在仓库里看不到的 nginx 配置）④ 开放注册 + 1GB/账号 → 单 IP 一天 20GB，与活库同盘 ⑤ chunked 上传绕过配额预检 ⑥ `/api/score-profile` 无限流 ⑦ WSS 反代 DoS（`pending` 无上限 + `maxPayload` 100MiB → 打死单进程）

选项：全做 / 只做能被利用的 / 只做最便宜的几条 / 先不管。

### 用户批复

> 先不管

### agent 回应

**推迟**。风险与解锁条件登记进 `ambiguities.md`（A-007）。⚠ ② 是其中唯一通向**提权**的洞（= 公共乐库写权限 + 删谱权限），推迟期间**不应新增任何能碰用户表的改动**，并建议在生产 nginx 上确认 `X-Forwarded-For` 的配置。

---

## Round 15 · 2026-11-27T00:34 — 五线谱（StaffView）

### agent

**核心问题**：`src/render/StaffView.tsx` 912 行，`App.tsx` 没挂载（只有测试引用），里面已有 3 个潜伏 bug —— `ticksForDuration` 漏掉所有附点和二分/全音符休止符、「命中/漏弹上色」是空操作（VexFlow 5 的 `setStyle` 只改 JS 对象不碰 DOM）、游标用 10Hz 量化时间。怎么处理？

选项：归档 / 重新启用 / 留着但先修 3 个 bug / 先不管。

### 用户批复

> 归档（推荐）

### agent 回应

落切片 `S-archive-staffview-01`：把纯逻辑（`durationToVex`/`restToVex`/`ticksForDuration`/`binPackIntoSystems`/`buildMeasureBeats`/`fillWithRests`）挑到 `src/render/staffModel.ts`，组件本体删掉或移进 `src/experimental/`。`tests/staffview.test.ts` 已在用 `__test__` 窄导出面，迁移成本低。**顺带**：归档前那 3 个 bug 一并消失（组件不再跑）。

---

## Round 16 · 2026-11-27T00:37 — 测试盲区

### agent

**核心问题**：补哪几块？

① **「忽略」功能的持久化层整条断开** —— 新加的 4 个测试文件覆盖判定/UI/服务器 API 三层，但 `scoreProfile.ts`（8 个导出）零测试导入、`store.ts` 的 `setSongProfileKey`/`setIgnoredNotes`/`toggleIgnoredNote`/`clearIgnoredNotes` 零测试、`store.ts:1017-1024` 的换曲竞态守卫零断言、App 接线零测 ② `ScreenController` 控制器层 8 个公开 API 零覆盖 ③ 点阵屏偏好（`sanitizeScreenColors`/`clampNoteScale`/`clampNoteDim`）零覆盖，且两个 clamp **不是 export** → 无法单测 ④ 点阵屏唤醒接线零覆盖 ⑤ `autoConnect.ts` 零覆盖 ⑥ `wakeLock.ts` 零覆盖 ⑦ `diag_all_downloads.test.ts` 是 0 断言的诊断脚本（本地 21 例 / CI 1 例）

选项：全补 / 只补 ① / 补产品相关的 / 先不管。

### 用户批复

> 全补（推荐）

### agent 回应

落切片 `S-test-01`：① scoreProfile.ts + store 的 4 个 setter + 换曲竞态守卫 + App 接线（≈8 例）；② ScreenController 8 个 API（`FakeWebSocket` 已现成，≈8 例）；③ 点阵屏偏好（**先把两个 clamp 导出**，≈8 例）；④ 唤醒接线抽薄单元（≈3 例）；⑤ autoConnect（≈6 例）；⑥ wakeLock（2 例）；⑦ diag 脚本移出 `tests/`（挪到 `scripts/`，或加进 `vite.config.ts` 的 exclude）。

---

## Round 17 · 2026-11-27T00:43 — 大文件拆分

### agent

**核心问题**：`Player.ts` 1785 行（抢先模式状态机占 ~440 行 = 13 个字段 `:175-232` + 16 个方法 `:1219-1603`）/ `ScoreEditor.tsx` 1413 行 / `App.tsx` 1131 行，拆多少？

选项：只抽 LeadCursor / LeadCursor + ScoreEditor 导出拆分 / 全拆 / 先不管。

### 用户批复

> 这个展开讲讲 利弊说一下 我不太了解 并且给一个推荐的

### agent 回应

（**要求解释** —— 按 decision-page §四.8，必须给依据并修订说明，不能只答一句。）

在对话里展开讲了：

- **利**：① 抢先模式终于能独立测 —— 现在 `tests/lead_strip.test.ts` 测的是**已归档**的灯带纯函数，活代码里抢先模式**一个引擎级用例都没有**，因为它跟主循环深度穿插（要测得起完整 `Player`，连带时钟/调度器/lookahead）；抽出来后可像 `PlayAlong` 那样直接 `new LeadCursor(notes)` 喂数据 —— 而「忽略」功能**已经改到了抢先模式的判定**（`group.every(i => hitNoteIndices.has(i) || ignoredIndices.has(i))`），这块正在变活跃，没有测试很危险。② 改抢先逻辑的定位成本（1785 行文件里搜 13 个字段名 → 一个文件）。③ 与 Round 10 已批的切片重叠，同切片做省一次回归。④ Player 回到 ≈1100 行。
- **弊**：① **搬漏一个字段 = 一个隐蔽 bug**，且没有引擎级测试时极难发现（只能靠真机弹一遍）—— 这是最大风险。② **纯搬家不修任何 bug** —— Round 10/13 里的 O(N) 扫描、每帧分配 8 个对象，搬完还在里面，所以这是**可维护性投资，不是性能收益**。③ diff 大（~440 行搬家）review 成本高。④ 安全网不全覆盖 —— `lead_mode.test.ts` 40 例钉住了倍率上限/冻结点/和弦只记一次/单手恒 1×，但**「组推进的定位规则」「leadPress 的匹配规则」没有直接断言**。
- **推荐**：**只抽 LeadCursor，且加前提** —— 抽之前（或立刻之后）先补 LeadCursor 的单元测试，否则搬漏了没人发现。理由：满足三件事（与 Round 10 重叠省一次回归；解锁抢先模式可测，而它正在变活跃；有 `lead_mode.test.ts` 40 例兜底）。**但排在最后** —— 纯投资、不影响用户可见行为，应等**功能切片全部落地、回归绿了之后**单独做，做完单独跑一次全量回归。

（据此修订选项 → 见下一轮。）

### 用户批复（复问）

> 抽，但排最后（推荐）

### agent 回应

落切片 `S-refactor-leadcursor-01`，**排在本轮序列的最后**：新建 `src/engine/LeadCursor.ts`，搬 13 个字段 + 16 个方法（约 440 行），`Player` 回到 ≈1100 行；**前提**：先补 LeadCursor 的单元测试（组推进、`leadPress` 匹配、`freezeTarget` 三条），否则搬漏了没人发现；单独一次全量回归。

---

## 最终结论

### 要做的（12 个切片，按此顺序）

| 序 | 切片 | 依据（用户原话） | 内容 | 级别 |
|---|---|---|---|---|
| 1 | `S-fix-ignore-01` | 「两个都修」 | 「忽略」功能两个 bug（wait 模式失效+照常计分；同音高吞掉提前按） | L2 |
| 2 | `S-fix-prefs-01` | 「合并成唯一 setter」 | 删 8 个死 setter，4 个偏好接上落盘 | L2 |
| 3 | `S-fix-transpose-01` | 「统一到『移调后』」 | 画面/判定/输出三者统一到 `P+transpose` | **L3**（判定路径，触 `K-timing-window`） |
| 4 | `S-fix-musicxml-01` | 「两个 + 顺带修 per-part divisions」 | MusicXML 时值 + tempo 污染 + per-part divisions | L2 |
| 5 | `S-perf-screen-01` | 「点阵屏那条链」 | Python 镜像向量化 + 帧缓冲乒乓 + drawNotes 一遍分类 | L2 |
| 6 | `S-fix-engine-01` | 「全做」 | 冻结重复 NoteOff + MIDI Out 音高单键 + transpose 反查 + 键盘时间戳 + 负 dt | **L3**（触 `K-scheduler-lookahead`/`K-timing-window`） |
| 7 | `S-hygiene-01` | 「全清」 | `.gitignore` + 悬空引用 + 死代码 + 归档物 README | L2 |
| 8 | `S-archive-pi-led-01` | 「一起归档 + 停用」 | Pi 侧灯带归档 + 停用 + 删 24 例测试 + `led_token` 归属 | L2 |
| 9 | `S-fix-robust-01` | 「三个都修」 | 乐库 manifest 清洗 + 500 回显 + 畸形 Cookie | L2 |
| 10 | `S-archive-staffview-01` | 「归档」 | StaffView 纯逻辑挑到 `staffModel.ts` | L2 |
| 11 | `S-test-01` | 「全补」 | 7 组测试盲区全补 | L2 |
| 12 | `S-refactor-leadcursor-01` | 「抽，但排最后」 | 抽 `LeadCursor`，**前提先补单元测试** | L2 |

### 推迟的（5 项，用户明确说「先不管」）

| 项 | 风险 | 解锁条件 |
|---|---|---|
| 点阵屏令牌链（Q2） | 令牌错与网络故障在 UI 上无法区分（每 2 秒重连只显示「连接断开」）；服务端 fail-open，令牌文件一丢即公网可推帧 | 用户要改点阵屏的连接诊断，或令牌文件归属要理清时 |
| 进 git 的备份产物（Q6） | 私有谱子原文件 + 密码哈希 + 设备令牌都在受版本控制的 DB 里 | 用户要整理仓库隐私边界时 |
| 治理闸门与 CI（Q7） | `gen.mjs test` 在 Windows 上长期红且没人知道；Python 88 例零 CI 覆盖 | 用户要把治理规则接进闸门时 |
| 判定口径 perfect/good（Q8） | 慢练模式下「命中了但一个 perfect 都没有」；`Scoring.ts` 与 `PlayAlong.ts` 口径分叉 | 用户想改成绩单口径时 |
| 服务端安全 7 条（Q14） | `_archive` 被 `%5f` 绕过；`ensureAdminUser` fail-open 提权；限流只按 IP；磁盘打满；chunked 绕过配额；score-profile 无限流；WSS 反代 DoS | 用户要收口公网面时 |

**推迟期间的约束**（由本决策产生，写进 `ambiguities.md`）：
- 推迟项**不得在新切片里被顺手改掉** —— 否则等于绕过本决策。
- Round 14 的 ②（`ensureAdminUser` fail-open 提权）是唯一通向**提权**的洞 → 推迟期间**不应新增任何能碰 `users` 表的改动**。
- 推迟项与已批切片有交叉的，**在已批切片里要显式说明「此处不动」**，否则等于隐性做了决定。

### 需要同步的文件

- `workflow/plans/2026112700-code-review-triage.md` —— 12 个切片的计划（本次新建）
- `workflow/state/current-phase.md` —— 阶段改为 `S-fix-ignore-01`（序列第 1 个）
- `workflow/state/ambiguities.md` —— 5 条推迟项登记（A-002 ~ A-007）
- `decisions/INDEX.md` —— 本决策 `resolved`
- `architecture/agent/key/REGISTRY.md` —— **不改**（`K-timing-window` / `K-scheduler-lookahead` 的 level 与 `confirmed_by` 仍是 `pending`，等人签字；本次的批复只覆盖**本轮这两处改动**的取舍，不等于 key 登记签字）

### 影响范围

- 业务代码：12 个切片触及 `src/engine/`（Player/PlayAlong/Accompaniment/KeyboardInput）、`src/parser/parseXml.ts`、`src/render/`（FallingNotes/StaffView）、`src/led/screen/`、`src/store.ts`、`src/ui/`、`src/scoreProfile.ts`、`scripts/bt_pi/pi/matrix_server.py`、`scripts/server/`（2 处小修）
- 硬件侧：Pi 上要 `systemctl disable --now` 三个灯带服务 + 重装 `matrix_server.py`（Python 镜像优化）
- 测试基线：当前 58 文件 / 642 用例全绿；12 个切片落地后需重新统计并更新 `tests/LEDGER.md`
- **对外契约**：`/api/score-profile` 不改；点阵屏 op 词表不改；`matrix_server` 的 op 不改
- **不动**：`Scoring.ts` 的阈值数值、`src/types.ts` 的 `NOTE_BAR_LIFETIME_S`、公开乐库格式、SQLite schema
