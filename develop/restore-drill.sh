#!/usr/bin/env bash
# 恢复演练：从发布备份还原文件到隔离目录，并在本机有 redis-server 时加载 .rd 的 dump.rdb 核对可读。
# 不触碰生产目录。用法：develop/restore-drill.sh <备份目录> [目标目录]
set -euo pipefail
backup=${1:?用法: restore-drill.sh <备份目录> [目标目录]}
backup=$(cd "$backup" && pwd -P)
tree=$backup/tree
for f in g41.sh kits/redis/store/server.js state dist .rd .gx; do
  [ -e "$tree/$f" ] || { echo "恢复失败：备份缺 $f"; exit 1; }
done
[ -s "$backup/cm.json" ] || { echo '恢复失败：缺 ConfigMap 快照 cm.json'; exit 1; }
if [ "${2:-}" ]; then
  mkdir -p "$2"; tgt=$(cd "$2" && pwd -P); owned=0
else
  tgt=$(mktemp -d); owned=1
fi
trap 'if [ "$owned" = 1 ]; then rm -rf -- "$tgt"; fi' EXIT
rsync -a "$tree/" "$tgt/"
for f in g41.sh kits/redis/store/server.js .env .gx/nginx.conf .rd/dump.rdb .wr/G41/modules.html; do
  [ -e "$tree/$f" ] || continue
  cmp -s "$tree/$f" "$tgt/$f" || { echo "恢复校验失败：$f 不一致"; exit 1; }
done
echo "文件恢复演练通过：$tgt（关键文件与备份一致）"
if command -v redis-server >/dev/null 2>&1 && command -v redis-cli >/dev/null 2>&1 && [ -e "$tgt/.rd/dump.rdb" ]; then
  rdir=$(mktemp -d); sock=$rdir/r.sock
  cp -a "$tgt/.rd/." "$rdir/"
  redis-server --port 0 --unixsocket "$sock" --dir "$rdir" --dbfilename dump.rdb --save "" --appendonly no --daemonize no >"$rdir/redis.log" 2>&1 &
  pid=$!
  for i in $(seq 1 50); do [ -S "$sock" ] && break; sleep 0.1; done
  if [ -S "$sock" ]; then
    dbsize=$(redis-cli -s "$sock" DBSIZE)
    ping=$(redis-cli -s "$sock" PING)
    echo "Redis 恢复演练：PING=$ping DBSIZE=$dbsize（来自备份的 dump.rdb）"
    [ "$ping" = PONG ] || rc=1
  else
    echo '没能验到：临时 Redis 未启动'; tail -5 "$rdir/redis.log" || true; rc=1
  fi
  kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; rm -rf -- "$rdir"
  [ "${rc:-0}" = 0 ] || exit 1
else
  echo '没能验到 Redis 数据恢复（本机无 redis-server/redis-cli 或备份无 dump.rdb）'
fi
