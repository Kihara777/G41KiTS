#!/usr/bin/env bash
# 本地私有内容（.gitignore，不经 GitHub）→ VPS，经本地 SSH 配置
# 用法：./deploy-local.sh [--yes] [SSH别名] [远程路径]
# 默认 SSH 别名 G41（~/.ssh/config）、远程 /root/G41KiTS
#
# --yes / -y：跳过确认（给脚本/CI 用）。默认仍要人确认一次。
set -e -o pipefail

ASSUME_YES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) ASSUME_YES="1"; shift;;
    -*) echo "ERROR: unknown flag $1" >&2; exit 1;;
    *) break;;
  esac
done

HOST="${1:-G41}"
REMOTE="${2:-/root/G41KiTS}"
cd "$(dirname "$0")"

INCLUDES=(
  # 只放行需要的目录链——不要用 `*/`，那会让 rsync 遍历 .git 的整个历史。
  --include='/kits/'
  --include='/kits/*/'
  --include='/kits/*/.local/'
  --include='/.local.sh'
  --include='/.local/***'
  --include='/kits/*/.local/***'
)

echo "== dry-run（仅预览）=="
rsync -avn "${INCLUDES[@]}" --exclude='*' ./ "$HOST:$REMOTE/"

echo
if [ -z "$ASSUME_YES" ]; then
  read -r -p "确认同步以上私有内容？(y/N) " ans
  [ "$ans" = "y" ] || { echo "已取消"; exit 0; }
fi

rsync -av "${INCLUDES[@]}" --exclude='*' ./ "$HOST:$REMOTE/"

# .env 不整文件覆盖：开发机的密钥文件会覆盖部署机的 G41_BACKEND 与本地密钥。
# 只把**目标机还缺的键**追加过去；已有的键一律以目标机为准。
if [ -f .env ]; then
  remote_keys=$(ssh "$HOST" "grep -oE '^[A-Za-z_][A-Za-z0-9_]*=' '$REMOTE/.env' 2>/dev/null | tr -d '=' | tr '\n' ' '")
  new=""
  while IFS= read -r line; do
    case "$line" in ''|\#*) continue;; esac
    key="${line%%=*}"
    case " $remote_keys " in *" $key "*) continue;; esac
    new="$new$line
"
  done < .env
  if [ -n "$new" ]; then
    printf '%s' "$new" | ssh "$HOST" "cat >> '$REMOTE/.env'"
    echo "已追加缺失的 .env 键：$(printf '%s' "$new" | grep -oE '^[A-Za-z_][A-Za-z0-9_]*' | tr '\n' ' ')"
  else
    echo ".env：目标机没有缺失的键"
  fi
fi

echo "私有内容已推送。"
