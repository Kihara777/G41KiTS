#!/usr/bin/env bash
# 发布前精简备份。只保存发布可能触碰的公开树、state/dist、.env、.gx、.wr/G41、
# .rd（Redis 数据）与 7 个 ConfigMap；不再整树 cp -a（实测 13G 备份会触发
# kubelet 85% 镜像回收）。失败时删掉半成品备份。
set -euo pipefail
export LC_ALL=C
cd "$1"
retired=$2
old_hash=$3
if [[ -e $retired || -L $retired ]]; then
  [[ ! -L $retired && -f $retired && $(sha256sum "$retired" | cut -d' ' -f1) == "$old_hash" ]] || { echo '待撤清单已变化'; exit 1; }
fi
umask 077
total=$(df -Pk . | awk 'END{print $2}')
free=$(df -Pk . | awk 'END{print $4}')
reserve=$(( total / 5 ))
((free > reserve + 262144)) || { echo "空间不足：须保留至少 20% 空闲，请审核并轮转旧备份"; exit 1; }
backup=$(mktemp -d "$1.bak.XXXXXXXX")
cleanup() { rc=$?; if [ "${rc:-0}" -ne 0 ]; then rm -rf -- "$backup"; fi; }
trap cleanup EXIT
mkdir -p "$backup/tree"
rsync -a --exclude='.*/' --exclude='/state/' --exclude='/dist/' ./ "$backup/tree/"
for item in state dist .env .gx .rd; do
  [ -e "$item" ] || continue
  cp -a "$item" "$backup/tree/"
done
if [ -d .wr/G41 ]; then mkdir -p "$backup/tree/.wr"; cp -a .wr/G41 "$backup/tree/.wr/"; fi
kubectl -n g41 get cm g41-content g41-api-src nginx-main nginx-conf-zones nginx-conf-upstreams nginx-conf-servers nginx-conf-locations -o json > "$backup/cm.json"
test -s "$backup/cm.json"
test -x "$backup/tree/g41.sh"
ksize=$(du -sk "$backup" | cut -f1)
free2=$(df -Pk . | awk 'END{print $4}')
if ((free2 <= reserve)); then echo '备份后余量不足，删除本次备份'; exit 1; fi
trap - EXIT
echo "发布文件备份：$backup（${ksize} KiB；公开树、state/dist、.env、.gx、.wr/G41、.rd、ConfigMap）"
