#!/usr/bin/env bash
# 只在独立 runner 上发布干净 checkout，绝不从维护者工作树推送 .local。
set -euo pipefail
export LC_ALL=C
retired=kits/redis/k3s/tracker-service.yaml
old_hash=bc556d7a4abdf652374e0df53ad2d8102785c3f102d1fa4402593f53b8008ee6
exclude=(--exclude=.git --exclude='.*/' --exclude=.env --exclude=.local.sh --exclude='*.bak' --exclude='G41KiTS*.tar.gz' --exclude=.deepseek --exclude=/state/ --exclude=/dist/)
review() {
  local line
  while IFS= read -r line; do
    if [[ $line == '*deleting'* && $line != "*deleting   $retired" ]]; then
      echo "未审核的删除：$line" >&2
      return 1
    fi
  done < "$1"
}
latest() {
  git fetch --depth=1 origin refs/heads/main
  [[ $(git rev-parse HEAD) == "$(git rev-parse FETCH_HEAD)" ]] || { echo '不是最新 main，拒绝发布' >&2; return 1; }
}
if [[ ${1:-} == --self-test ]]; then
  tmp=$(mktemp -d)
  mkdir -p "$tmp/src" "$tmp/dst/$(dirname "$retired")" "$tmp/dst/kit/.local" "$tmp/dst/state" "$tmp/dst/.wr" "$tmp/dst/dist"
  touch "$tmp/dst/$retired" "$tmp/dst/kit/.local/config" "$tmp/dst/state/marker" "$tmp/dst/.wr/home" "$tmp/dst/.env" "$tmp/dst/dist/output"
  mkdir -p "$tmp/src/kit" "$tmp/src/$(dirname "$retired")"
  preview() { rsync -rlni --delete "${exclude[@]}" "$tmp/src/" "$tmp/dst/" > "$tmp/plan"; }
  preview
  grep -Fx "*deleting   $retired" "$tmp/plan"
  review "$tmp/plan"
  touch "$tmp/dst/other"
  preview
  if review "$tmp/plan"; then echo '未能拒绝额外删除'; exit 1; fi
  echo '通过：现场数据受保护，额外删除被拒绝'
  here=$(cd "$(dirname "$0")" && pwd)
  bfix=$tmp/repo
  mkdir -p "$bfix/.wr/G41" "$bfix/.wr/huge" "$bfix/.rd" "$bfix/.gx" "$bfix/state" "$bfix/dist" "$bfix/kits/m"
  printf '#!/bin/sh\n' > "$bfix/g41.sh"; chmod +x "$bfix/g41.sh"
  echo hi > "$bfix/.env"; echo nginx > "$bfix/.gx/nginx.conf"; echo rdb > "$bfix/.rd/dump.rdb"
  echo panel > "$bfix/.wr/G41/panels.js"; echo big > "$bfix/.wr/huge/big"
  echo marker > "$bfix/state/marker"; echo out > "$bfix/dist/out"; echo code > "$bfix/kits/m/info.json"
  cat > "$tmp/kubectl" <<'K'
#!/bin/sh
printf '%s\n' '{"items":[]}'
K
  chmod +x "$tmp/kubectl"
  PATH="$tmp:$PATH" bash "$here/backup-deploy.sh" "$bfix" kits/redis/k3s/tracker-service.yaml dummy > "$tmp/backup.out"
  bdir=$(ls -d "$bfix".bak.* | head -1)
  [ -d "$bdir" ] && [ -f "$bdir/tree/.wr/G41/panels.js" ] && [ ! -e "$bdir/tree/.wr/huge" ]
  [ -f "$bdir/tree/.rd/dump.rdb" ] && [ -f "$bdir/tree/cm.json" ] && [ -f "$bdir/tree/state/marker" ] && [ -f "$bdir/tree/dist/out" ]
  echo '通过：精简备份只收发布影响面（不含大运行时目录）'
  exit 0
fi
[[ $# == 0 && $GITHUB_ACTIONS == true && $GITHUB_REF == refs/heads/main ]]
[[ $VPS_USER =~ ^[a-z_][a-z0-9_-]*$ && $VPS_HOST =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]
path=${VPS_PATH%/}
[[ $path =~ ^/[a-zA-Z0-9_./-]+$ && $path != *..* ]]
latest
umask 077
work=$(mktemp -d "$RUNNER_TEMP/g41.XXXXXXXX")
trap '[[ $work == "$RUNNER_TEMP"/g41.???????? ]] && rm -f -- "$work/key" "$work/known.try"' EXIT
printf '%s\n' "$VPS_SSH_KEY" > "$work/key"
unset VPS_SSH_KEY
# 首次使用前已比对维护机 known_hosts 与 VPS 公钥；换机时用仓库变量指定新指纹。
expected=${VPS_HOST_FINGERPRINT:-SHA256:md3P3zhGg8pyS/847R0dUQXtB9aMd/RGrVGJ5rGx7F4}
# 实测域名 keyscan 偶发只收到 banner；只取完整的一把 ed25519 公钥再比对指纹。
for attempt in 1 2 3 4; do
  if ssh-keyscan -4 -T 15 -t ed25519 "$VPS_HOST" > "$work/known.try" 2>/dev/null &&
     [[ $(grep -c '^[^#].*ssh-ed25519 ' "$work/known.try") == 1 ]]; then
    mv "$work/known.try" "$work/known"; break
  fi
  sleep 3
done
[[ -s "$work/known" ]] || { echo '无法取得 SSH 主机公钥'; exit 1; }
[[ $(ssh-keygen -lf "$work/known" | awk '{print $2}' | sort -u) == "$expected" ]] || { echo 'SSH 主机指纹不符'; exit 1; }
remote=$VPS_USER@$VPS_HOST
ssh_opts=(-4 -i "$work/key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$work/known")
phys=$(ssh "${ssh_opts[@]}" "$remote" bash -seu -- "$path" <<'SH'
cd "$1"
p=$(pwd -P)
[[ -f .env && -x g41.sh && -d kits && $(readlink -f /opt/g41) == "$p" ]] || exit 1
printf '%s\n' "$p"
SH
)
[[ $phys =~ ^/[a-zA-Z0-9_/-]+/G41KiTS$ ]] || { echo '部署路径不是预期的仓库根'; exit 1; }
path=$phys
remote_run() { ssh "${ssh_opts[@]}" "$remote" bash -seu -- "$path" "$retired" "$old_hash"; }
remote_script() { local script=$1; shift; ssh "${ssh_opts[@]}" "$remote" bash -seu -- "$@" < "$script"; }
mkdir "$work/src"
umask 022  # 公开 webroot 需允许 nginx 读取；key 和工作目录仍为 0600/0700。
git archive HEAD | tar -xf - -C "$work/src"
sync_public() {
  rsync -rlzci --omit-dir-times --delay-updates "${exclude[@]}" -e "ssh ${ssh_opts[*]}" "$@" "$work/src/" "$remote:$path/"
}
sync_public --dry-run --delete > "$work/plan"
wc -l < "$work/plan"
review "$work/plan"
remote_script "$(dirname "$0")/backup-deploy.sh" "$path" "$retired" "$old_hash"
latest
# 实际同步不使用 --delete，防止预演之后的新文件遭删除。
sync_public
remote_run <<'SH'
cd "$1"
if [[ -e $2 || -L $2 ]]; then
  [[ ! -L $2 && -f $2 && $(sha256sum "$2" | cut -d' ' -f1) == "$3" ]]
  mkdir -p state/retired
  mv -n -- "$2" state/retired/"$3.yaml"
  [[ ! -e $2 ]]
fi
./g41.sh kits deploy --no-build --replace-api
./g41.sh kits health
SH
