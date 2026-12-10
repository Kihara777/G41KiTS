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
  --include='/.env'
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
# .env 是整文件覆盖；开发机的 backend 选择不该覆盖部署机的。
# 部署机是 k3s 主路径，没有 G41_BACKEND 时补上（幂等）。
ssh "$HOST" "grep -q '^G41_BACKEND=' '$REMOTE/.env' || echo 'G41_BACKEND=k3s' >> '$REMOTE/.env'"
echo "私有内容已推送。"
