#!/usr/bin/env bash
# piano-follow 部署脚本 (在 192.168.1.111 上跑)
#
# 流程: git pull -> 装 systemd 单元 -> npm ci -> npm run build -> 重启服务
#
# 用法:
#   ~/code/piano-follow/scripts/deploy.sh          # 常规部署
#   ~/code/piano-follow/scripts/deploy.sh --no-pull # 跳过 pull (本地已改好)
set -euo pipefail

REPO="$HOME/code/piano-follow"
SERVICE="piano-follow.service"
# 单元文件的真源在仓库里 —— 部署时把它装到 ~/.config/systemd/user/.
# 改了环境变量 (端口 / DATA_DIR / REGISTRATION_OPEN……) 改这份, 不要手改线上那份.
UNIT_SRC="$REPO/scripts/piano-follow.service"
UNIT_DST="$HOME/.config/systemd/user/$SERVICE"
PULL=1
[[ "${1:-}" == "--no-pull" ]] && PULL=0

cd "$REPO"

if [[ $PULL -eq 1 ]]; then
  echo "=== git pull ==="
  # server-data/ 是数据库**快照** (npm run db:backup 生成的副本), 不是活库.
  # 活库在 ~/.config/piano-follow/data, 服务一直在写 —— 拉代码不受它影响.
  # 但快照文件是 git 跟踪的, 本地跑过 backup 就变成「已修改」, 会挡住 pull.
  # 直接还原成 HEAD 版本 (快照随时能重新生成, 丢了无所谓).
  git checkout -- server-data/ 2>/dev/null || true
  git pull --ff-only
fi

echo "=== systemd 单元 ==="
# 仓库里的那份是真源 —— 内容不一样就装上去 (装之前先验语法).
#
# 为什么要这一步 (2026-12-06): 之前单元文件**只存在于这台机器上**, 不在仓库里.
# 于是「改了 REGISTRATION_OPEN」这类改动没有版本记录, 换机 / 重装就丢,
# 仓库里的 scripts/piano-follow.service 模板跟线上那份越差越远 (少了
# HTTP_HOST/DATA_DIR, 还留着已归档灯带的死配置).
#
# 安全性: 先 `systemd-analyze verify` 验一遍 —— 验不过就**保留线上那份不动**
# (宁可配置不同步, 也不能因为单元写坏了把服务搞停).
if [[ -f "$UNIT_SRC" ]]; then
  if [[ ! -f "$UNIT_DST" ]] || ! cmp -s "$UNIT_SRC" "$UNIT_DST"; then
    # 验语法: 退出码非 0 = 有错; 另外 verify 会顺带报**别的**单元的警告
    # (这台机器上有个 fmd-pull.timer 自己就带毛病), 所以还要看诊断里
    # 有没有提到我们这个文件 —— 只认自己的问题.
    VERIFY_OUT="$(systemd-analyze verify --user "$UNIT_SRC" 2>&1)" && VERIFY_RC=0 || VERIFY_RC=$?
    OWN_DIAGS="$(printf '%s\n' "$VERIFY_OUT" | grep -F "$SERVICE" || true)"
    if [[ $VERIFY_RC -ne 0 || -n "$OWN_DIAGS" ]]; then
      echo "单元文件验不过 —— 保留线上那份, 不装 (服务不受影响)"
      [[ -n "$OWN_DIAGS" ]] && printf '%s\n' "$OWN_DIAGS" | head -5
      echo "verify 退出码: $VERIFY_RC"
    else
      mkdir -p "$(dirname "$UNIT_DST")"
      cp "$UNIT_SRC" "$UNIT_DST"
      systemctl --user daemon-reload
      echo "单元已更新: $UNIT_DST"
    fi
  else
    echo "单元没变, 跳过"
  fi
else
  echo "找不到 $UNIT_SRC, 跳过 (线上那份保持不动)"
fi

echo "=== npm ci ==="
# package-lock.json 存在时 npm ci 更快且可复现; 不存在则退回 npm install
if [[ -f package-lock.json ]]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund
fi

echo "=== npm run build ==="
npm run build

echo "=== restart $SERVICE ==="
systemctl --user restart "$SERVICE"

sleep 1
systemctl --user --no-pager status "$SERVICE" | head -12

echo "=== db backup ==="
# 把活库快照进仓库 (server-data/) —— 数据跟着 git 走, 丢了能还原.
# 不自动 commit (提交时机由人决定).
npm run db:backup || echo "备份失败 (不影响部署)"

echo "=== done ==="
