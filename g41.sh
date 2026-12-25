#!/usr/bin/env bash
set -e -o pipefail

DEBIAN_FRONTEND=noninteractive

validate_dirs() {
  echo 'Validating working directory...'
  local required=(compose.yaml .env kits/)
  local missing=()
  for f in "${required[@]}"; do
    [ -e "$f" ] || missing+=("$f")
  done
  if [ ${#missing[@]} -gt 0 ]; then
    echo "ERROR: Missing: ${missing[*]}"
    echo "Run from G41KiTS project root."
    exit 1
  fi
}

setup_dns_stub() {
  echo '=== Disable systemd-resolved stub ==='
  mkdir -p /etc/systemd/resolved.conf.d/
  chmod 755 /etc/systemd/resolved.conf.d/
  cat << DSL > /etc/systemd/resolved.conf.d/noresolved.conf
[Resolve]
DNSStubListener=no
DSL
  systemctl restart systemd-resolved.service
  echo 'StubListener disabled'
}

install_golang() {
  echo '=== Go + q DNS client ==='
  snap install go --classic
  export PATH=$PATH:$HOME/go/bin
  go install github.com/natesales/q@latest
  ln -sf ~/go/bin/q /usr/local/bin/q && chmod +x /usr/local/bin/q
  echo 'Go + q installed'
}

install_packages() {
  echo "=== Install packages: $* ==="
  apt update -q
  apt install -yq "$@"
}

install_docker() {
  echo '=== Docker ==='
  install_packages docker.io docker-compose-v2
  systemctl enable docker.service
  echo 'Docker installed'
}

deploy_containers() {
  echo '=== Build & Deploy ==='
  docker compose build
  docker compose up -d
  echo 'Containers running'
}

setup_acme() {
  echo '=== SSL Certificate ==='
  source .env
  echo "Domain: $G41_DOMAIN, Extra: $G41_EXTRA_DOMAINS"
  local extra_args=""
  for d in $G41_EXTRA_DOMAINS; do
    extra_args="$extra_args -d $d --challenge-alias $G41_DOMAIN"
  done
  docker compose exec \
    -e CF_Key="$CF_Key" \
    -e CF_Email="$CF_Email" \
    acme --register-account -m $ACME_EMAIL --server zerossl --issue \
      -d $G41_DOMAIN -d *.$G41_DOMAIN --challenge-alias no \
      $extra_args \
      --dns dns_cf --keylength ec-384 \
      --fullchain-file /acme.sh/fc \
      --key-file /acme.sh/k \
      --reloadcmd "docker compose restart dns hy2" \
      --log
  echo 'SSL cert issued'
}


do_init() {
  validate_dirs

  # Load optional local init (deployer-specific VPS setup)
  if [ -d .local ] && [ -f .local/install.sh ]; then
    echo '=== Local init: .local/install.sh ==='
    source .local/install.sh
  elif [ -f .local.sh ]; then
    echo '=== Local init: .local.sh ==='
    source .local.sh
  fi

  if declare -f do_init_local >/dev/null 2>&1; then
    do_init_local
  else
    echo '=== No local init found (.local/install.sh or .local.sh), skipping host setup ==='
  fi

  setup_dns_stub
  install_golang
  install_docker
  deploy_containers
  setup_acme
  show_ascii
}

kits_webroot() {
  local wtarget
  wtarget=$(jq -er '.webroot.target' kits/home/info.json) || return 1
  [[ "$wtarget" =~ ^[a-zA-Z0-9_-]+$ && ! -L ".wr/$wtarget" ]] || return 1
  mkdir -p ".wr/$wtarget" && cp -a kits/home/webroot/. ".wr/$wtarget/"
}

kits_prepare_core() {
  local name
  mkdir -p .gx || return 1
  for name in nginx.conf mime.types; do
    if [ ! -e ".gx/$name" ] && [ ! -L ".gx/$name" ]; then
      cp -p "kits/nginx/store/$name" ".gx/$name" || return 1
    fi
    [ -s ".gx/$name" ] || { echo "缺少有效的 .gx/$name"; return 1; }
  done
  kits_webroot
}

do_init_k3s() {
  validate_dirs

  # 部署者专属主机初始化（.local/install.sh 或 .local.sh）
  if [ -d .local ] && [ -f .local/install.sh ]; then
    source .local/install.sh
  elif [ -f .local.sh ]; then
    source .local.sh
  fi
  if declare -f do_init_local >/dev/null 2>&1; then
    do_init_local
  fi

  k3s_link_root || return 1
  node develop/module-plan.mjs validate || return 1
  setup_dns_stub

  echo '=== k3s ==='
  if ! command -v k3s >/dev/null 2>&1; then
    curl -sfL https://get.k3s.io | sh -s - --disable traefik --disable metrics-server --disable servicelb
  fi
  bash k3s/host/install-1gb.sh     # tmpfs kine + 状态备份 + standalone 单元
  bash k3s/host/host-tune.sh       # journald/zram/swappiness/snapd/fail2ban
  ./g41.sh backend k3s
  systemctl enable --now k3s-standalone
  local ready=''
  for i in $(seq 1 72); do
    if kubectl get nodes 2>/dev/null | grep -q ' Ready '; then ready=1; break; fi
    sleep 5
  done
  [ -n "$ready" ] || { echo '节点未就绪，停止初始化'; return 1; }
  G41_CI=0 kits_validate || return 1
  kits_prepare_core || return 1
  # 自建镜像（含 g41k3s/reconciler:local）必须在 stage 之前构建：
  # stage 会 apply kits/*/k3s 的清单，镜像缺失时 Pod 只会 ImagePullBackOff，
  # 而 Deployment 看起来是好的。
  echo '=== 构建自建镜像 ==='
  if [ -x /opt/g41/k3s/host/g41-image-build.sh ]; then
    /opt/g41/k3s/host/g41-image-build.sh || return 1
  else
    echo "缺少构建脚本"; return 2
  fi
  # 从零时 g41-content/g41-api-src 还不存在，redis 的 server-js 卷会卡在
  # ContainerCreating（configmap not found）。stage 之前先生成并 apply。
  echo "=== 内容种子与 api 源码 ==="
  ./g41.sh k3s base
  ./g41.sh kits content >/dev/null || return 1
  kubectl apply -f dist/g41-content.yaml || return 1
  ./g41.sh kits api-src >/dev/null || return 1
  kubectl apply -f dist/g41-api-src.yaml || return 1
  ./g41.sh k3s stage
  # 逐个启动后再同步 CR 和状态快照。
  if [ -x /opt/g41/k3s/host/g41-image-build.sh ]; then
    ./g41.sh kits reconcile || return 1
    kits_publish_content || return 1
  fi
  if kits_core_ready; then
    echo "core 就绪，可以装模块"
  else
    echo "⚠ core 未就绪——上面的 ✘ 指名了哪一条"; return 1
  fi
  show_ascii
}

# core 就绪的六条判据（init 结束时用）。失败指名是哪一条。
kits_core_ready() {
  command -v kubectl >/dev/null 2>&1 || { echo "✘ core: 找不到 kubectl（没能验到）"; return 2; }
  local fail=0 ns=g41
  kubectl get deployments cert-manager cert-manager-cainjector cert-manager-webhook -n cert-manager -o json | jq -e '
    (.items|length)==3 and all(.items[]; .spec.replicas > 0 and .status.readyReplicas == .spec.replicas and .status.observedGeneration == .metadata.generation)' >/dev/null \
    || { echo "✘ core: cert-manager 未全部就绪"; fail=1; }
  kubectl get secret -n "$ns" g41-tls >/dev/null 2>&1 \
    || { echo "✘ core: Secret g41-tls 不存在"; fail=1; }
  local d dom
  for d in redis dns nginx hy2; do
    kubectl get deploy -n "$ns" "$d" -o json | jq -e '
      .spec.replicas > 0 and .status.observedGeneration == .metadata.generation and
      .status.updatedReplicas == .spec.replicas and .status.readyReplicas == .spec.replicas and .status.availableReplicas == .spec.replicas' >/dev/null \
      || { echo "✘ core: $d 未就绪"; fail=1; }
  done
  # home 不是 Deployment：它的判据是主页 200（内容经 nginx 供给）。
  local code
  dom=$(sed -n 's/^G41_DOMAIN=//p' .env | tr -d '"\r') || return 2
  [[ $dom =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || { echo '✘ core: 缺少有效 G41_DOMAIN'; return 2; }
  code=$(curl -sS --max-time 10 --resolve "$dom:443:127.0.0.1" -o /dev/null -w '%{http_code}' "https://$dom/") || code=000
  [ "$code" = "200" ] || { echo "✘ core: 主页 / 返回 $code"; fail=1; }
  if [ "$fail" -eq 0 ]; then
    echo "core ready：cert-manager / g41-tls / redis / home(/) / dns / nginx / hy2"
    return 0
  fi
  return 1
}

show_ascii() {
cat <<'G41ONLY'
                                                       ^^^^^"
                                                  '`   ^!Ii:""`'`^"
                                               ^`{+^(@> "Il;,!i+~:,",
                                            ^^,li!^ ((@'     `^":;:",:,,
                                          ,^;~l;,^ t@:kB k@#mxi!^"  `::,,,
                                         ,"I!I'    (r::@(+{(((1I:(#/...',I,
                 ^^^^^^""]}[)"^         ,,,^    v$@@t-:@@:<((((((((((vJ'^^^;
              "^:>lIi!l!~ll>-}}{//(i   ^"I'  z@@dW@@af:(@@@0hM)//!)1n||/([^^,
           ^^".         ^I::;;:;i ':ndl' .^z@@bB@@@j@kI;j!      .`^```^^][1^:"
         ^`     "-+<>li     ;l  :jjf@|lrz,  _z0+'   :@I:k; "::::::;::,"^^^":~"
          `:tW$aOz@@$ooo@J()  l@kf(@C               'ck-(( ^::::::::::,,:,,"^:^
      `n@@@@@@@@@phWwCXxB@@@@mkr(@@#  @@"@@@   ,,,"^.:/r]Q.^,I::;::::::::,,,.}.
    "^!`         .QbW@@$B@*a@(c(@@p:n  @@`i@@@  ,,,"^^~|}r[.^;;::::::::::,:, Q
   ,^lI,Il!Il^        +w(h@o@((Y@@mj(!B  @@@(@@ ,,,,^^^([fo ^I;::::::,,:,::.^}.
  ,";:;^I;I>--tj[!  ;  /.(@@@(f@@j0Z((i@@      ':,,,,^^I1[v `,:::::::::,:," d
  ,,,,;I`!-t{.      >  ):(@bd(@@@|hb]+(("@.  :ll,I,,,,^^]/(v'",::::::,,::" ^C
 ,,lill<-)    '.)@M1'+xj~{@wh@:{  {B@{<)v<@! ';;,,,,,,"^^)(C.^,::::;::::' ;@
,,I;;l!_.  ].m*i,``' <[t!iBpa      (l@O-1t:@< .I:,l,,,,"^^1j`^::,::::,"  |@
,,;,i`'  {Y*^,,"l>!.l[j}_-p)  ^^;,.  trJ[[|`l@ :,,l,,,,,"^^t>^,::,,:`  "@
,,lI`v']kt''^Ii>i>'`t|_-nbC  `:;IllI   {Cx(r'@ ":,l,,,,,,^^!}^,,,.  .)Bc
,,I,```,`;!l<iil!, i;(|Qk(  ,::l!!IlI:' ~]x}ih  ,:I^^,,,,,"^,.   ^a*W`
,,lI;<l            `)-__                    ^ .
,,:;,,; @@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
 ,,!I;; @-------------------------------------------------------------@
  ,:;;, @0----@@@@@@@*--1(---@@@-]---@@@-[{}}{){)1)(())))111)1){{11}]-@
  ,,::; @J--*@@@@-w@@@@-]--Q@@@@---@@@@@-cOmkdQCmpZnnCZYQOntrCdQzCwv]-@
   ,,:: @z--@@@-----------@@@@@@--@@@@@@-]....._]..]#..0..0[X..;d..}]-@
    ,,I @z--@@@--*@@@@@/{@@$-f@@-----@@@-..b##.`}``....#..#}]|]...]j]-@
      , @m--@@@B----M@@@@@@@@@@@@M-}-@@@-..]Z]..[..].'.#..0#bzh".wc/]-@
        @Z---@@@@@@@@@@}-----$@@---|-@@@-J].../dr..C)..z.....!0..J{[]-@
        @--]---*B@@*-|h--1()-0**-[1}-*a*-(jzJvf1(vYjnvnvrXwQcf/tf1}]]-@
       @@o------------------------------------------------------------@
       @@@@@@m0@@@@@@@@@@@@@@@@@@@@@@@w0@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
G41ONLY
}

kit_core() {
  local v=$(grep "^G41_CORE=" .env 2>/dev/null | sed 's/^G41_CORE=//;s/"//g' | tr -d '\r\n')
  [ -n "$v" ] || { echo "FATAL: G41_CORE not set in .env" >&2; exit 1; }
  echo "$v"
}

kits_help() {
  echo "Usage: $0 kits [install|disable|enable|upgrade|rollback|status|validate|verify|health|...] [module]"
  echo "  kits install <mod> [--dry-run] [--no-build] 装模块（校验依赖 → 可选出包 → 全量协调）"
  echo "  kits disable <mod> [--cascade] [--dry-run]  禁用（--cascade 按逆依赖顺序连带禁用；persist 原地保留）"
  echo "  kits enable <mod> [--with-deps] [--dry-run] 启用（--with-deps 先启用被禁用的依赖）"
  echo "  kits upgrade <mod> --to <ver> [--no-apply]  版本号 + 重建镜像 + reconcile（--no-apply 只改本地声明）"
  echo "  kits rollback <mod> [<ver>] [--no-apply]   回退到上一版或历史版本；不重建镜像，--no-apply 只改本地声明"
  echo "  kits history <mod>                          查看版本变更记录（state/versions/<m>.history）"
  echo "  kits persist list|restore|prune ...         管理 kits/<m>/.persist 快照（restore 需先禁用模块）"
  echo "  kits status [mod] [--cluster] [--json]      状态（--cluster 读 Module CR 与集群对象；--json 输出统一只读快照）"
  echo "  kits validate [mod]                         v2 字段与 .local 校验（MissingLocal 失败）"
  echo "  kits verify <mod>                           L1 自身 → L2 依赖 → L4 .local"
  echo "  kits health [--self-test]                   本地状态/一致性/站点体检 + 工作负载就绪（豁免：state/health-allow-degraded）"
  echo "  kits content | api-src                      生成 dist/g41-content.yaml / g41-api-src.yaml"
  echo "  kits reconcile [--plan] [mod]               触发协调器（--plan 只读展示将 apply/prune；指定模块只写独立工作负载与 CR）"
  echo "  kits fixture [list|create|remove] [name]    验收夹具按需生成/移除（不常驻生产）"
  echo "  kits deploy [--dry-run] [--no-build] [--replace-api] [mod]  指定模块仅独立工作负载和 CR；无参数全量发布"
  echo "  kits replace-api                            缩 0→1 安全替换 Redis/API Pod（新源码、Redis、重载校验；短暂不可用）"
  echo "  kits ui [--once] [--no-cluster]            终端模块面板（↑↓ 选择 / 回车详情 / r 刷新 / q 退出）"
  echo "  kits core-ready                             core 六条就绪判据"
  echo "  kits export <mod> | remote <url> | pack     出包、远程安装、归档"
  echo "  kits selftest [mod] | images --verify       模块自检、镜像核对"
  echo "  backend [get|k3s] | k3s [apply|build|status]"
  echo "  （kits add / del / check 已退役，返回 2）"
  exit 0
}

# kits validate：模块级 v2 校验（类型表在 kits/types.json，check-types.mjs 管）。
# 判据：content 类型在 types.json 里；.local 声明的文件存在（MissingLocal = 失败）；
#       service/both 有 k3s/；site 有非空 layout。
kits_validate() {
  local only="${1:-}" rc=0 d m kind t name
  node develop/module-plan.mjs validate "$only" || return 1
  if [ "${G41_CI:-}" = 1 ]; then echo 'CI 模式：跳过私有文件和集群检查'; elif ! command -v kubectl >/dev/null; then echo '本机无 kubectl：未验集群清单及挂载追溯'; fi
  [ -f kits/types.json ] || { echo "没能验到：kits/types.json 不存在"; return 2; }
  if [ -n "$only" ] && [ ! -d "kits/$only" ]; then
    echo "ERROR: module '$only' not found"; return 1
  fi
  for d in kits/*/; do
    m=$(basename "$d")
    [ -f "$d/info.json" ] || continue
    [ -n "$only" ] && [ "$only" != "$m" ] && continue
    while IFS= read -r t; do
      [ -n "$t" ] || continue
      if ! jq -e --arg t "$t" '.types[$t]? // empty' kits/types.json >/dev/null 2>&1; then
        echo "✘ $m: content 类型 $t 不在 kits/types.json 里"; rc=1
      fi
    done < <(jq -r '.content[]?' "$d/info.json" 2>/dev/null)
    while IFS= read -r name; do
      [ -n "$name" ] || continue
      # CI 模式（G41_CI=1）没有 .local（gitignored）；那是预期，不是失败。
      if [ "${G41_CI:-}" != 1 ] && [ ! -f "state/disabled/$m" ] && [ ! -e "$d/.local/$name" ]; then
        echo "✘ $m: MissingLocal——声明了 .local/$name，但文件不存在"; rc=1
      fi
    done < <(jq -r '.local[]? | (.file // .dir // empty)' "$d/info.json" 2>/dev/null)
    # requires 只表达 reconcile 顺序，但指向一个不存在的模块就是坏声明。
    while IFS= read -r req; do
      [ -n "$req" ] || continue
      [ -d "kits/$req" ] || { echo "✘ $m: requires '$req' 不存在"; rc=1; }
    done < <(jq -r '.requires[]?' "$d/info.json" 2>/dev/null)
    kind=$(jq -r '.kind // ""' "$d/info.json" 2>/dev/null)
    case "$kind" in
      service|both) [ -d "$d/k3s" ] || { echo "✘ $m: kind=$kind 但没有 k3s/ 目录"; rc=1; } ;;
    esac
    # workload：k3s/*.yaml 必须能被 kubectl 客户端解析。schema 错要到 apply 才炸，
    # 而那时 Pod 已经起不来——在这里挡掉。没有 kubectl 时静默跳过（本地无集群）。
    if [ -d "$d/k3s" ] && command -v kubectl >/dev/null 2>&1 && [ "${G41_CI:-}" != 1 ]; then
      local wf
      # hostPath 追溯：必须指向 local 的 to（/opt/g41/<persist>/<to>），
      # 或 types.json 里非 content 类型的 target（webroot/blc_template 等 core 固定路径）。
      local pd kind allowed pod peers dd dpd dhp
      pod=$(jq -r '.k3s.pod // empty' "${d%/}/info.json" 2>/dev/null)
      peers=""
      if [ -n "$pod" ]; then
        for dd in kits/*/; do
          [ -f "${dd%/}/info.json" ] || continue
          [ "$(jq -r '.k3s.pod // empty' "${dd%/}/info.json" 2>/dev/null)" = "$pod" ] && peers="$peers ${dd%/}"
        done
      fi
      # $d 带尾斜杠；拼成 kits/<m>//info.json 时 jq 会读出 null——先去掉。
      pd=$(jq -r 'if (.persist|type)=="string" then .persist else (.persist.dir // empty) end' "${d%/}/info.json" 2>/dev/null)
      kind=$(jq -r '.kind // empty' "${d%/}/info.json" 2>/dev/null)
      allowed="$(jq -r --arg pd "$pd" '.local[]? | select(.to) | "/opt/g41/\($pd)/\(.to)"' "${d%/}/info.json" 2>/dev/null) $(jq -r '.types[]? | select(.content != true) | .target // empty' kits/types.json 2>/dev/null)"
      [ -n "$pd" ] && allowed="$allowed /opt/g41/$pd"
      local khp; khp=$(jq -r '.k3s.hostPath // empty' "${d%/}/info.json" 2>/dev/null)
      [ -n "$khp" ] && allowed="$allowed $khp"
      for dd in $peers; do
        dpd=$(jq -r 'if (.persist|type)=="string" then .persist else (.persist.dir // empty) end' "$dd/info.json" 2>/dev/null)
        [ -n "$dpd" ] && allowed="$allowed /opt/g41/$dpd $(jq -r --arg pd "$dpd" '.local[]? | select(.to) | "/opt/g41/\($pd)/\(.to)"' "$dd/info.json" 2>/dev/null)"
        dhp=$(jq -r '.k3s.hostPath // empty' "$dd/info.json" 2>/dev/null)
        [ -n "$dhp" ] && allowed="$allowed $dhp"
      done
      for wf in "${d%/}"/k3s/*.yaml "${d%/}"/k3s/*.yml; do
        [ -f "$wf" ] || continue
        if ! kubectl apply --dry-run=client --validate=false -f "$wf" >/dev/null 2>&1; then
          echo "✘ $m: $wf 不能通过 kubectl 客户端解析"; rc=1
          continue
        fi
        # core（kind 空）：hostPath 是 init 管的固定路径（如 /opt/g41/.rd），不属模块标准——不追。
        [ -n "$kind" ] || continue
        local hp p a ok
        hp=$(kubectl create --dry-run=client --validate=false -o json -f "$wf" | jq -r '.. | .hostPath?.path? // empty') || { echo "✘ $wf: 无法解析挂载"; rc=1; continue; }
        for p in $hp; do
          ok=""
          for a in $allowed; do
            [ "$p" = "$a" ] && ok=1
            case "$p" in "$a"/*) ok=1;; esac
          done
          [ -n "$ok" ] || { echo "✘ $m: hostPath $p 追溯不到 local 的 to 或类型 target"; rc=1; }
        done
      done
    fi
    if jq -e '.site' "$d/info.json" >/dev/null 2>&1; then
      # 有 site/ 目录时，片段由文件名推断（不需要 layout）；
      # 没有目录时才要求 layout 声明。
      if [ -d "$d/site" ]; then
        ls "$d"/site/*.conf >/dev/null 2>&1 || { echo "✘ $m: site/ 下没有 .conf"; rc=1; }
      else
        jq -e '.site.layout | type == "array" and length > 0' "$d/info.json" >/dev/null 2>&1 \
          || { echo "✘ $m: site 存在但既没有 site/ 目录，layout 也不是非空数组"; rc=1; }
      fi
    fi
  done
  [ "$rc" -eq 0 ] && echo "validate 通过" || echo "validate 有失败"
  return "$rc"
}

kits_verify() {
  # md 必须单独赋值：`local m="$1" md="kits/$m"` 里 $m 的展开发生在赋值**之前**
  # （local 的右值先作为参数统一展开），于是 md 恒为 "kits/" —— L1/L3/L4 与
  # 模块不存在时的报错会全部落在 kits/ 这一层，等于从不检查，却照样打印 PASS。
  local m="$1" errors=0
  local md="kits/$m"
  [ -n "$m" ] || { echo "ERROR: module name required"; return 1; }
  [ -d "$md" ] || { echo "ERROR: module '$m' not found"; return 1; }
  kits_validate "$m" || return 1
  echo "Verify: $m"

  # L1 — Self-check: declared files/dirs must exist
  echo "  L1 self-check..."
  if [ -f "$md/info.json" ]; then
    local compose=$(jq -r '.compose // "none"' "$md/info.json" 2>/dev/null)
    case "$compose" in
      file) [ -f "$md/Dockerfile" ] || { echo "  ERR: compose=file but no Dockerfile"; errors=$((errors+1)); }
            ;&
      hub)  [ -f "$md/compose.yaml" ] || { echo "  ERR: compose=$compose but no compose.yaml"; errors=$((errors+1)); }
            ;;
    esac
    [ -n "$(jq -r '.store // ""' "$md/info.json" 2>/dev/null)" ] && [ ! -d "$md/store" ] && { echo "  ERR: store declared but no store/ dir"; errors=$((errors+1)); }
    [ -n "$(jq -r '.webroot // ""' "$md/info.json" 2>/dev/null)" ] && [ "$(jq -r '.webroot.method // ""' "$md/info.json" 2>/dev/null)" != "mkdir" ] && [ ! -d "$md/webroot" ] && { echo "  ERR: webroot declared but no webroot/ dir"; errors=$((errors+1)); }
  fi
  [ -f "$md/tile.json" ] && [ ! -d "$md/i18n" ] && { echo "  ERR: tile module missing i18n dir"; errors=$((errors+1)); }
  # L1b — tile i18n key coverage.
  # tile.json 的 label / sections[].h / sections[].p / items[].label|desc 在页面上经
  # t() 解析：值若是 i18n 键，**缺键不会报错**，只是把键名原样渲染到首页；server.js
  # 解析不了的 i18n 文件也只 console.error（数据端点照样 200）。两种都是静默劣化，
  # 所以逐语言要求存在。只把「纯标识符形状的值」当键 —— 含空格/HTML 的值是字面文本
  # （如 home 磁贴里的 <a href=…>），不参与检查。
  if [ -f "$md/tile.json" ] && [ -d "$md/i18n" ]; then
    local lfiles=$(ls "$md"/i18n/*.json 2>/dev/null)
    [ -n "$lfiles" ] || { echo "  ERR: tile.json present but i18n/ has no *.json"; errors=$((errors+1)); }
    local tkeys=$(jq -r '[.label, (.sections[]?|.h,.p), (.items[]?|.label,.desc)]
                          | map(select(type=="string" and test("^[A-Za-z][A-Za-z0-9_]*$")))
                          | unique[]' "$md/tile.json" 2>/dev/null)
    local lf lang k hit
    for lf in $lfiles; do
      lang=$(basename "$lf" .json)
      jq empty "$lf" 2>/dev/null || { echo "  ERR: i18n/$lang.json is not valid JSON"; errors=$((errors+1)); continue; }
      for k in $tkeys; do
        hit=$(jq -r --arg k "$k" 'has($k)' "$lf" 2>/dev/null)
        [ "$hit" = "true" ] || { echo "  ERR: i18n/$lang.json missing key '$k' (referenced by tile.json)"; errors=$((errors+1)); }
      done
    done
  fi
  if [ -d "$md/site" ] && [ -z "$(ls "$md"/site/*.conf 2>/dev/null)" ]; then
    echo "  WARN: site/ 目录里没有 *.conf"
  fi

  # L2 — Dependency availability
  echo "  L2 dependencies..."
  if [ -f "$md/info.json" ]; then
    local deps=$(jq -r '.depends[]?' "$md/info.json" 2>/dev/null)
    for dep in $deps; do
      [ "$dep" = core ] && continue
      if [ ! -d "kits/$dep" ]; then
        echo "  ERR: dependency '$dep' not found in kits/ and not installed"; errors=$((errors+1))
      fi
    done
  fi

  # L4 已在 kits_validate 严格检查。
  [ $errors -gt 0 ] && { echo "FAIL: $errors error(s)"; return 1; }
  echo "PASS"
  return 0
}


kits_confirm() {
  local skip="$1" msg="$2"
  [ "$skip" = "-y" ] && return 0
  echo -n "$msg (y/N) "; read r
  [ "$r" = "y" ] || [ "$r" = "Y" ]
}





# ==== Backend (compose | k3s) ====
backend_get() {
  local v=$(grep "^G41_BACKEND=" .env 2>/dev/null | sed 's/^G41_BACKEND=//;s/"//g' | tr -d '\r\n')
  [ -n "$v" ] && { echo "$v"; return 0; }
  echo "compose"
}
backend_set() {
  local v="$1" tmp=$(mktemp)
  case "$v" in compose|k3s) ;; *) echo "ERROR: backend must be 'compose' or 'k3s'"; return 1;; esac
  sed "/^G41_BACKEND=/d" .env > "$tmp"
  echo "G41_BACKEND=$v" >> "$tmp"
  mv "$tmp" .env
  echo "Backend: $v"
}

# Regenerate compose.yaml include block from installed state.
# Replaces fragile sed line-editing: idempotent, order-preserving,

# ==== k3s backend helpers ====
G41K3S_ROOT="/opt/g41"

k3s_ready() {
  command -v kubectl >/dev/null 2>&1 || { echo "ERROR: kubectl not found — install k3s first"; return 1; }
  kubectl cluster-info >/dev/null 2>&1 || { echo "ERROR: k3s API unreachable — is k3s running?"; return 1; }
  return 0
}

k3s_link_root() {
  # stable absolute path for hostPath volumes, independent of the checkout location
  if [ ! -e "$G41K3S_ROOT" ] && [ ! -L "$G41K3S_ROOT" ]; then
    ln -sT "$(pwd -P)" "$G41K3S_ROOT" || return 1
  fi
  [ "$(readlink -f "$G41K3S_ROOT")" = "$(pwd -P)" ] || { echo "$G41K3S_ROOT 不指向当前仓库，拒绝重绑"; return 1; }
}

# 从 .env 只挑出指定键，写入 600 临时文件，供 kubectl create secret --from-env-file 使用。
secret_subset_file() {
  local out=$1 re=$2
  umask 077
  : > "$out" || return 1
  grep -E "^($re)=" .env >> "$out" || true
  [ -s "$out" ]
}

k3s_apply_base() {
  # 前置校验：REDIS_PASSWORD 缺失会导致**静默半失效**（k3s secretKeyRef 缺键时
  # 注入空串，redis 以 --requirepass "" 启动、api 无法认证 → /data/* 502 而 pod
  # 仍显示 Running）。曾在实机踩到：.env 少该键，重启 redis 后数据端点全 502。
  # RELOAD_SECRET 不在此列 —— 它只影响热重载端点，且已有独立报错（见 kits reload）。
  if ! grep -q "^REDIS_PASSWORD=..*" .env 2>/dev/null; then
    echo "ERROR: .env 缺少 REDIS_PASSWORD" >&2
    echo "       该键缺失会让 redis/api 静默半失效（502 而非报错）。" >&2
    echo "       请在 .env 中补上（参见 .env.example）：" >&2
    echo "         REDIS_PASSWORD=\$(openssl rand -hex 24)" >&2
    return 1
  fi

  # 从零初始化时 namespace g41 还不存在：Secret/Deployment 都会 apply 失败。
  kubectl create namespace g41 --dry-run=client -o yaml | kubectl apply --validate=false -f - >/dev/null || return 1
  kubectl apply -f k3s/crd/ || return 1
  kubectl apply -f k3s/rbac/ || return 1
  # secret: 只注入工作负载实际引用的键，不再把整份 .env 复制进所有 namespace。
  #   - namespace g41: redis/api 读取 REDIS_PASSWORD、G41_DOMAIN、RELOAD_SECRET
  #   - namespace cert-manager: ClusterIssuer 的 apiKeySecretRef 只读 CF_Key
  local envfile
  envfile=$(mktemp)
  chmod 600 "$envfile"
  if ! secret_subset_file "$envfile" 'REDIS_PASSWORD|G41_DOMAIN|RELOAD_SECRET'; then
    rm -f "$envfile"; echo 'ERROR: .env 缺少 g41 命名空间所需的 REDIS_PASSWORD'; return 1
  fi
  kubectl create secret generic g41-env --from-env-file="$envfile" \
    --namespace g41 --dry-run=client -o yaml | kubectl apply --validate=false -f - || { rm -f "$envfile"; return 1; }
  rm -f "$envfile"
  # ClusterIssuer + Certificate rendered from .env (domains are deployment-specific)
  local dns="" d
  source .env || return 1
  dns="    - \"$G41_DOMAIN\"\n    - \"*.$G41_DOMAIN\""
  # 只签 G41_DOMAIN 与它的通配符。EXTRA 域名（maidkihara.moe/kitsunori.moe）的 zone
  # 不在同一个 Cloudflare 账号下，DNS01 找不到 zone 会让整张 Certificate 卡死
  # （2026-12-10 从零实测：zones//dns_records，zone id 为空）。
  # 从零时 cert-manager 不存在：先装它，否则 issuer/cert 永远跳过、g41-tls 签不出来。
  if ! kubectl get pods -n cert-manager -l app.kubernetes.io/name=webhook --no-headers 2>/dev/null | grep -q Running; then
    echo "  [k3s] 安装 cert-manager"
    kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.16.2/cert-manager.yaml || return 1
    kubectl wait --for=condition=Available deployment -n cert-manager --all --timeout=180s 2>&1 | tail -2 || return 1
  fi
  # cert-manager namespace 的 g41-env：ClusterIssuer 的 CF_Key 从这里读。
  # 只在 namespace 创建后执行。
  envfile=$(mktemp)
  chmod 600 "$envfile"
  if ! secret_subset_file "$envfile" 'CF_Key'; then
    rm -f "$envfile"; echo 'ERROR: .env 缺少 CF_Key'; return 1
  fi
  kubectl create secret generic g41-env --from-env-file="$envfile" --namespace cert-manager --dry-run=client -o yaml | kubectl apply --validate=false -f - >/dev/null || { rm -f "$envfile"; return 1; }
  rm -f "$envfile"
  if kubectl get pods -n cert-manager -l app.kubernetes.io/name=webhook --no-headers 2>/dev/null | grep -q Running; then
    printf 'apiVersion: cert-manager.io/v1\nkind: ClusterIssuer\nmetadata:\n  name: g41-issuer\nspec:\n  acme:\n    server: https://acme-v02.api.letsencrypt.org/directory\n    email: %s\n    privateKeySecretRef:\n      name: g41-issuer-key\n    solvers:\n    - dns01:\n        cloudflare:\n          email: %s\n          apiKeySecretRef:\n            name: g41-env\n            key: CF_Key\n        cnameStrategy: Follow\n' "$ACME_EMAIL" "$CF_Email" | kubectl apply --validate=false -f -
    printf 'apiVersion: cert-manager.io/v1\nkind: Certificate\nmetadata:\n  name: g41-tls\n  namespace: g41\nspec:\n  secretName: g41-tls\n  issuerRef:\n    name: g41-issuer\n    kind: ClusterIssuer\n  dnsNames:\n%b' "$dns" | kubectl apply --validate=false -f -
  else
    echo "  [k3s] cert-manager webhook 不可用，未应用 issuer/certificate"; return 1
  fi
}

k3s_build() {
  local m="$1"
  local mode=$(jq -r '.compose // "none"' "kits/$m/info.json" 2>/dev/null)
  [ "$mode" = "file" ] || return 0
  local tag="g41k3s/$m:local"

  # 优先走 containerd 原生路径（nerdctl + BuildKit 的 containerd worker）。
  # k3s 模式下 dockerd 通常是停用的，老的 docker build + save/import 无法运行；
  # 该路径直接构建进 k3s 的 k8s.io namespace，省去 save/import 两步。
  if command -v /opt/g41/k3s/host/g41-image-build.sh >/dev/null 2>&1; then
    /opt/g41/k3s/host/g41-image-build.sh "$m" || { echo "ERROR: containerd 构建失败 for $m"; return 1; }
    return 0
  fi
  if command -v nerdctl >/dev/null 2>&1 && systemctl is-active --quiet buildkitd.service 2>/dev/null; then
    echo "  [k3s] build $tag via nerdctl+BuildKit (containerd)"
    local ctx="." dfrel="kits/$m/Dockerfile"
    # COPY 路径不含 kits/ 前缀时，构建上下文为 kit 目录本身
    grep -qE '^(COPY|ADD)[[:space:]]+[^[:space:]]*kits/' "kits/$m/Dockerfile" 2>/dev/null \
      || { ctx="kits/$m"; dfrel="Dockerfile"; }
    ( cd "$ctx" && nerdctl --address /run/k3s/containerd/containerd.sock --namespace k8s.io \
        build --buildkit-host unix:///run/buildkit/buildkitd.sock \
        -f "$dfrel" -t "$tag" . ) || { echo "ERROR: nerdctl build failed for $m"; return 1; }
    return 0
  fi

  # 回退：传统 docker 路径（需 dockerd 运行）
  echo "  [k3s] build $tag (kits/$m/Dockerfile) via docker"
  docker build -q -f "kits/$m/Dockerfile" -t "$tag" . || { echo "ERROR: docker build failed for $m"; return 1; }
  docker save "$tag" | k3s ctr images import - || { echo "ERROR: image import failed for $m"; return 1; }
}

k3s_apply_module() {
  k3s_ready || return 1
  k3s_link_root
  local f
  # CRD 与 reconciler 的 RBAC 也属于 base：从零时不 apply 它们，
  # reconciler 会报 "no matches for kind Module" / "serviceaccount not found"。
  for d in k3s/crd k3s/rbac; do
    [ -d "$d" ] && for f in "$d"/*.yaml; do [ -f "$f" ] && kubectl apply --validate=false -f "$f" >/dev/null 2>&1; done
  done
  [ -d "k3s/base" ] && for f in k3s/base/*.yaml; do [ -f "$f" ] && kubectl apply --validate=false -f "$f"; done
  k3s_apply_base
  for f in "kits/$1/k3s"/*.yaml; do
    [ -f "$f" ] && kubectl apply --validate=false -f "$f"
  done
  k3s_nginx_conf_apply
}

k3s_apply() {
  k3s_ready || return 1
  k3s_link_root
  local f m dir
  [ -d "k3s/base" ] && for f in k3s/base/*.yaml; do [ -f "$f" ] && kubectl apply --validate=false -f "$f"; done
  k3s_apply_base
  if [ "$1" = "--all" ]; then
    for m in kits/*/; do
      [ ! -f "state/disabled/$(basename "$m")" ] || continue
      dir="${m%/}/k3s"
      [ -d "$dir" ] && for f in "$dir"/*.yaml; do [ -f "$f" ] && kubectl apply --validate=false -f "$f"; done
    done
  else
    for m in $(ls kits 2>/dev/null); do
      [ ! -f "state/disabled/$m" ] || continue
      dir="kits/$m/k3s"
      [ -d "$dir" ] && for f in "$dir"/*.yaml; do [ -f "$f" ] && kubectl apply --validate=false -f "$f"; done
    done
  fi
  k3s_nginx_conf_apply
  echo "k3s apply done."
}

k3s_stage() {
  # 先建所有 Service（nginx 配置需要 DNS），再逐个应用 Deployment。
  # 不再 scale --all：旧名单会把新模块和同命名空间的其它服务永久缩成 0。
  k3s_ready || return 1
  k3s_link_root
  local f m dir
  [ -d "k3s/base" ] && for f in k3s/base/*.yaml; do [ -f "$f" ] && kubectl apply --validate=false -f "$f"; done
  k3s_apply_base
  local -a deployments=()
  local -A visited=()
  local kind
  for dir in kits/redis kits/nginx kits/*; do
    [ -d "$dir/k3s" ] && [ ! -f "state/disabled/${dir##*/}" ] || continue
    for f in "$dir"/k3s/*.yaml "$dir"/k3s/*.yml; do
      [ -f "$f" ] || continue
      [ -z "${visited[$f]:-}" ] || continue
      visited[$f]=1
      kind=$(kubectl create --dry-run=client --validate=false -f "$f" -o jsonpath='{.kind}') || return 1
      case "$kind" in
        Deployment) deployments+=("$f");;
        Service) kubectl apply -f "$f" || return 1;;
        *) echo "$f: stage 只接受每文件一个 Deployment 或 Service"; return 1;;
      esac
    done
  done
  k3s_nginx_conf_apply || return 1
  for f in "${deployments[@]}"; do
    kubectl apply -f "$f" || return 1
    kubectl rollout status -n g41 -f "$f" --timeout=360s || return 1
  done
  echo "stage done."
}

k3s_nginx_conf_apply() {
  # nginx-main 仍来自 .gx（基础 nginx.conf 由 init 装配）。
  # 四个 conf.d 段改为从 kits/<m>/site 与 kits/<m>/.local/site 渲染
  # （v2 第五条管道），不再读 .gx/conf.d —— 那是 compose 装配产物，
  # k3s 下没有消费者，新模块的 site 永远进不去。
  # stage=draft 的模块跳过：它们的 server 会抢入口（ajar/dsh-relay 都写 dsh.*）。
  [ -s .gx/nginx.conf ] && [ -s .gx/mime.types ] || { echo '缺少 .gx/nginx.conf 或 mime.types'; return 1; }
  # 不 delete：delete+create 会换 ConfigMap UID，kubelet 的挂载仍指向旧对象，
  # watcher 永远看不到更新。原地 apply 才能让卷同步。
  kubectl create configmap nginx-main --namespace g41 --from-file=nginx.conf=.gx/nginx.conf --from-file=mime.types=.gx/mime.types \
    --dry-run=client -o yaml | kubectl apply --validate=false -f - || return 1

  local tmp; tmp=$(mktemp -d)
  local m f base sub prefix stage
  for m in $(ls kits 2>/dev/null); do
    [ -f "kits/$m/info.json" ] || continue
    [ ! -f "state/disabled/$m" ] || continue
    stage=$(jq -r '.site.stage // "live"' "kits/$m/info.json" 2>/dev/null)
    [ "$stage" = "draft" ] && continue
    [ -d "kits/$m/site" ] || [ -d "kits/$m/.local/site" ] || continue
    prefix=$(jq -r '.site.prefix // empty' "kits/$m/info.json" 2>/dev/null | head -1)
    [ -n "$prefix" ] || prefix="${G41_PREFIX:-999}"
    prefix=$(printf '%03d' "$prefix" 2>/dev/null || printf '%s' "$prefix")
    for f in "kits/$m/site"/*.conf "kits/$m/.local/site"/*.conf; do
      [ -f "$f" ] || continue
      base=$(basename "$f" .conf)
      case "$base" in
        zone) sub=zones;; upstream) sub=upstreams;; server) sub=servers;; location) sub=locations;;
        *) continue;;
      esac
      mkdir -p "$tmp/$sub"
      cp "$f" "$tmp/$sub/${prefix}-${m}.conf"
    done
  done
  for sub in zones upstreams servers locations; do
    mkdir -p "$tmp/$sub" || return 1
    kubectl create configmap "nginx-conf-$sub" -n g41 --from-file="$tmp/$sub" \
      --dry-run=client -o yaml | kubectl apply --validate=false -f - || return 1
  done
  rm -rf "$tmp"
  echo "  [k3s] nginx conf ConfigMaps applied (from kits/*/site)"
}

k3s_apply_base_only() {
  k3s_ready || return 1
  k3s_link_root
  local f
  [ -d "k3s/base" ] && for f in k3s/base/*.yaml; do [ -f "$f" ] && kubectl apply --validate=false -f "$f"; done
  k3s_apply_base
  echo "k3s base applied."
}

k3s_status() {
  k3s_ready || return 1
  kubectl get -n g41 pods,svc,deploy 2>/dev/null
}

# ==== Resolver Helpers (recursive — walk full dependency tree) ====
kits_pack() {
  local add_local= add_store= add_agents= add_docs= name="G41KiTS"
  for a in "$@"; do
    case "$a" in
      -L|--local) add_local=1 ;;
      -S|--store) add_store=1 ;;
      -A|--agents) add_agents=1 ;;
      -D|--docs) add_docs=1 ;;
      -*)
        local s="${a#-}"
        for ((i=0; i<${#s}; i++)); do
          case "${s:$i:1}" in
            L) add_local=1 ;; S) add_store=1 ;; A) add_agents=1 ;; D) add_docs=1 ;;
          esac
        done
        ;;
    esac
  done
  local suffix=""
  [ -n "$add_agents" ] && suffix="${suffix}A"
  [ -n "$add_docs" ] && suffix="${suffix}D"
  [ -n "$add_local" ] && suffix="${suffix}L"
  [ -n "$add_store" ] && suffix="${suffix}S"
  [ -n "$suffix" ] && name="${name}_$suffix"

  local tmpdir=$(mktemp -d)
  cp -a . "$tmpdir/src"
  rm -f "$tmpdir/src"/G41KiTS*.tar.gz
  cd "$tmpdir/src"
  git init -q && git add -A

  # --docs: add documentation
  [ -n "$add_docs" ] && git add -f docs/ README.md 2>/dev/null

  # --agents: add docs excluded by .gitignore
  [ -n "$add_agents" ] && { git add -f AGENTS.md 2>/dev/null; [ -d skills ] && git add -f skills/ 2>/dev/null || true; }

  # --local: add deployment secrets and module-local files
  [ -n "$add_local" ] && { git add -f .env kits/*/.local/ 2>/dev/null; }

  # --store: discover and add all persistent directories
  if [ -n "$add_store" ]; then
    local persist_dirs=$(for f in kits/*/info.json; do
      jq -r '.persist | if type=="object" then .dir elif type=="string" then . else empty end' "$f" 2>/dev/null
      jq -r '.store.dir // empty' "$f" 2>/dev/null
    done | sort -u | grep -v '^$')
    persist_dirs="$persist_dirs .wr"
    for d in $persist_dirs; do
      [ -d "$d" ] && git add -f "$d" 2>/dev/null
    done
  fi

  local dst="$OLDPWD/$name.tar.gz"
  git ls-files -z | tar -czf "$dst" --null -T - --transform='s,^,G41KiTS/,' 
  cd "$OLDPWD"
  rm -rf "$tmpdir"
  ls -lh "$dst"
  echo "Pack: $dst"
}

kits_list() {
  local mods=() list_height
  for d in kits/*/; do [ -d "$d" ] && mods+=("$(basename "$d")"); done
  if [ ${#mods[@]} -eq 0 ]; then echo "No modules in kits/"; return; fi
  list_height=${#mods[@]}
  local i=0 sel=0 prev=-1

  _draw_screen() {
    printf '\e[2J\e[H'
    printf "=== Kits === (j/k:nav  a:add  d:del  q:quit)\n"
    for i in $(seq 0 $((list_height-1))); do
      local mark=" "; { [ -d "kits/${mods[$i]}/k3s" ] || [ -f "kits/${mods[$i]}/tile.json" ]; } && mark="*"
      [ $i -eq $sel ] && printf ' \e[7m [%s] %s \e[0m\n' "$mark" "${mods[$i]}" || printf '   [%s] %s\n' "$mark" "${mods[$i]}"
    done
    if [ -f "kits/${mods[$sel]}/info.json" ]; then
      printf '\e[2m---\e[0m\n'
      jq -r '"\(.desc)\nDepends: \(.depends | join(","))"' "kits/${mods[$sel]}/info.json" 2>/dev/null
      printf '\e[2m---\e[0m\n'
    fi
    prev=$sel
  }

  _redraw_footer() {
    local footer_start=$((list_height+3))
    printf '\e[s'
    printf '\e[%d;0H\e[J' $footer_start
    if [ -f "kits/${mods[$sel]}/info.json" ]; then
      printf '\e[2m---\e[0m\n'
      jq -r '"\(.desc)\nDepends: \(.depends | join(","))"' "kits/${mods[$sel]}/info.json" 2>/dev/null
      printf '\e[2m---\e[0m\n'
    fi
    printf '\e[u'
  }

  printf '\e[?25l'
  _draw_screen
  while true; do
    read -rsn1 key
    case "$key" in
      j|J) [ $sel -lt $((list_height-1)) ] && { sel=$((sel+1)); _redraw_footer; };;
      k|K) [ $sel -gt 0 ] && { sel=$((sel-1)); _redraw_footer; };;
      a|A) printf '\e[?25h'; kits_install "${mods[$sel]}"; read -rsn1 key < /dev/tty; printf '\e[?25l'; _draw_screen;;
      d|D) printf '\e[?25h'; kits_disable "${mods[$sel]}"; read -rsn1 key < /dev/tty; printf '\e[?25l'; _draw_screen;;
      q|Q) break;;
    esac
  done
  printf '\e[?25h\n'
}

# 只有容器里完整的 /seed 与集群内容一致才请求重载；不把凭据写到命令参数。
kits_reload() {
  [ "$(backend_get)" = k3s ] || { echo '需要 k3s 后端'; return 2; }
  kubectl get cm g41-content -n g41 -o json | node develop/seed-check.mjs reload || return 1
  echo '内容已投影，API 已确认重载'
}

kits_api_loaded() {
  local expected actual
  expected=$(sha256sum kits/redis/store/server.js | cut -d' ' -f1) || return 1
  actual=$(kubectl exec -n g41 deploy/redis -c api -- sha256sum /app/server.js | cut -d' ' -f1) || return 2
  [ "$actual" = "$expected" ] || { echo 'API subPath 仍为旧源码。未自动重启；请评估维护窗口。'; return 1; }
}

# API 源码经 subPath 挂载，ConfigMap 更新不会进入已运行容器；这个命令做一次
# 缩 0 → 等旧 Pod 完全退出 → 拉 1 的替换（避免 RollingUpdate 双写 hostPath），
# 再核对新源码、Redis 可用并重载内容。会短暂中断 API，须在维护窗口使用。
kits_rollout_api() {
  [ "$(backend_get)" = k3s ] || { echo '需要 k3s 后端'; return 2; }
  command -v kubectl >/dev/null 2>&1 || { echo '没能验到：找不到 kubectl'; return 2; }
  local old pods i
  old=$(kubectl -n g41 get pods -l app=redis -o jsonpath='{.items[0].metadata.name}' 2>/dev/null || true)
  echo "替换 Redis/API Pod：缩 0 → 等旧 Pod 退出 → 拉 1（期间 API 短暂不可用）"
  kubectl -n g41 scale deployment/redis --replicas=0 || return 1
  pods="$old"
  for i in $(seq 1 60); do
    pods=$(kubectl -n g41 get pods -l app=redis --no-headers 2>/dev/null || true)
    [ -z "$pods" ] && break
    sleep 2
  done
  if [ -n "$pods" ]; then
    echo '旧 Pod 未在时限内退出，拒绝拉回新 Pod'
    kubectl -n g41 scale deployment/redis --replicas=1 >/dev/null 2>&1 || true
    return 1
  fi
  kubectl -n g41 scale deployment/redis --replicas=1 || return 1
  kubectl -n g41 rollout status deployment/redis --timeout=180s || return 1
  kits_api_loaded || return 1
  kubectl -n g41 exec deploy/redis -c redis -- sh -ec 'export REDISCLI_AUTH="$REDIS_PASSWORD"; test "$(redis-cli PING)" = PONG' || return 1
  kits_reload || return 1
  echo 'Redis/API Pod 已替换：新源码运行、Redis 可达并已重载内容'
}

kits_publish_content() {
  kits_content || return 1
  kubectl apply -f dist/g41-content.yaml || return 1
  kits_reload
}

# ==== 模块版本与远程分发（2026-11-07 加）====
#
# 为什么需要这两样东西一起加：
#   「远程安装」若没有版本，装出来是什么就取决于拿到的那一刻，事后无从对账；
#   「版本」若没有分发，只在本仓内部生效，外人还是用不上。
#   所以 kit_version 定身份，kits_export 产可远程取的对象，kits_remote 消费它。
#
# 三条不许省的语义：
#   1. 装到哪由清单自己说（namespace 在清单里），不由 URL 决定；
#   2. 取值失败 = 显式失败（退出 2「没能验到」），不许当成「装好了」；
#   3. 哈希默认只做事后对账，除非调用方给了 --sha256（那才是事前校验）。

kit_version() {
  local m="$1" v=""
  # set -e 在场：模块不存在时 jq 会非零退出并直接杀脚本，所以用 || true 接住，
  # 让它退回 "local" 而不是「什么都没输出就死了」。
  v=$(jq -r '.version // ""' "kits/$m/info.json" 2>/dev/null || true)
  [ -n "$v" ] && [ "$v" != "null" ] && { echo "$v"; return 0; }
  echo "local"
}

# Pod 组（2026-11-07 加）：一个 k3s Deployment 里可能塞着多个模块的容器。
# 1GB 机上「Pod 整合」是刻意决策（见 k3s/README.md），不能为了模块化把它拆开。
# 所以安装单位不是模块，是 Pod 组——拆开装只会得到没有后端的 Service。
kit_k3s_pod() {
  local m="$1" p=""
  p=$(jq -r '.k3s.pod // ""' "kits/$m/info.json" 2>/dev/null || true)
  [ -n "$p" ] && [ "$p" != "null" ] && { echo "$p"; return 0; }
  echo "$m"
}

kit_k3s_group() {
  local m="$1" pod d n
  pod=$(kit_k3s_pod "$m")
  for d in kits/*/; do
    n=$(basename "$d")
    [ -f "$d/info.json" ] || continue
    [ "$(kit_k3s_pod "$n")" = "$pod" ] && echo "$n"
  done
  # 必须显式 return 0：最后一次比较若为假，函数会以 1 退出，
  # 而调用方是 `group=$(…)` —— set -e 会把整个脚本杀掉且**一字不打印**。
  return 0
}

# ConfigMap 的 data 键 → 块标量。规则必须跟着原文件的末尾换行走：
#   无末尾换行 |-  /  恰好一个 |  /  两个以上 |+
# 多或少一个换行会让「逐字节还原」这条判据变成假的，而它看着照样绿。
cm_emit() {
  local key="$1" src="$2" ind="|" lb="" l2=""
  lb=$(tail -c 1 "$src" 2>/dev/null | od -An -tx1 | tr -d ' \n')
  if [ "$lb" != "0a" ]; then
    ind="|-"
  else
    l2=$(tail -c 2 "$src" 2>/dev/null | od -An -tx1 | tr -d ' \n')
    [ "${l2}" = "0a0a" ] && ind="|+"
  fi
  echo "  ${key}: $ind"
  sed 's/^/    /' "$src"
  [ "$ind" = "|-" ] && echo
  # 必须显式 return 0：最后那条 test 为假时函数返回 1，
  # 而调用方式是 `[ -f X ] && cm_emit …`——失败的正是 && 后那条命令，set -e 会当场退出且不打印。
  return 0
}

# 内容种子（2026-11-08）：tile / app / link / i18n / data 这类内容最终是喂给 Redis 的数据。
#
# **必须是聚合的一张**，不是每个模块一张。2026-11-08 实测：三个模块的包依次
# `kubectl apply` 之后，`/seed` 里只剩最后一个模块的键——ConfigMap 同名时 apply 会按
# last-applied 修剪掉别人加的键，**不是「按键合并、自然累积」**。我一开始写反了，
# 是那次实测推翻了它。所以改成：`kits content` 扫全部模块，生成一张完整的 g41-content。
# 代价：内容更新是「整体一次」，不按模块粒度。内容很小、loader 也总是全量读，
# 这个代价换「装 N 个模块得到 N 个模块的内容」是划算的。
# v2 内容类型：模块在 info.json 里用 content: ["tile","i18n"] 声明，
# 目录/文件规则来自全局 `kits/types.json`。输出 type\tdir\tfile\text\tshape。
# 没有 v2 content 字段的模块返回 1（不贡献内容键）。
v2_content_rows() {
  local info="kits/$1/info.json"
  jq -e '.content | type == "array" and length > 0' "$info" >/dev/null 2>&1 || return 1
  jq -r --slurpfile types kits/types.json '
    .content[] as $t
    | $types[0].types[$t]? // empty
    | select(.content == true)
    | [ $t, (if (.dir // "") == "" then "__EMPTY__" else .dir end), (.file // ""), (.ext // "json"),
        (if (.shape // "") != "" then .shape
         elif ((.file // "") | test("\\.")) then "file"
         else "dir" end) ]
    | @tsv' "$info" 2>/dev/null
}

kits_content() {
  node develop/module-plan.mjs validate || return 1
  local out="dist/g41-content.yaml" exclude="" disabled_list="" f
  for f in state/disabled/*; do
    [ -f "$f" ] && disabled_list="$disabled_list $(basename "$f")"
  done
  while [ $# -gt 0 ]; do
    case "$1" in
      -o|--out) out="$2"; shift;;
      --exclude) exclude="$2"; shift;;
      -*) echo "ERROR: unknown flag $1"; return 1;;
      *) ;;
    esac
    shift
  done
  mkdir -p "$(dirname "$out")" 2>/dev/null
  local tmp="${out}.tmp.$$"; rm -f "$tmp"
  local n=0 m d cf total=0 sz dep t f e dir src

  # 类型判定改回**依赖驱动**（2026-11-12）：
  #   旧做法看文件名（有 tile.json 就是 tile），于是「有 tile.json 但没依赖 home」的模块
  #   照样会被收进种子——按文件名装，而不是按声明的依赖装。
  #   v2：类型来自模块的 content[] 与 kits/types.json 的 dir/file/ext/shape。
  #     两者都不是 → 这个模块不是该类型的消费者
  # 这一步完全来自数据，不含推断。
  local plan mapent; plan=$(mktemp); mapent=$(mktemp)
  : > "$plan"; : > "$mapent"
  for d in kits/*/; do
    m=$(basename "$d")
    [ -f "$d/info.json" ] || continue
    if [ -n "$exclude" ] && [ "$exclude" = "$m" ]; then continue; fi
    # 被 kits disable 的模块不贡献内容键：reconciler 不写 g41-content，
    # 内容种子由这里生成，所以禁用必须在生成端体现。
    case " $disabled_list " in *" $m "*) continue;; esac
    # v2：模块自己声明 content 类型，规则来自全局 types.json。
    if rows=$(v2_content_rows "$m"); then
      while IFS=$'\t' read -r t dir f e shape; do
        [ -n "$t" ] || continue
        # 占位符还原：read 的 IFS 会把连续 tab 合并，空 dir 会让字段错位。
        [ "$dir" = "__EMPTY__" ] && dir=""
        src="kits/$m/$f"
        printf '%s\t%s\t%s\t%s\t%s\n' "$t" "$dir" "$f" "$e" "$shape" >> "$mapent"
        if [ "$shape" = "file" ]; then
          [ -f "$src" ] || continue
          printf '%s\t%s\t%s\n' "$t.$m.$e" "$src" "$m" >> "$plan"
        else
          [ -d "$src" ] || continue
          for cf in "$src"/*."$e"; do
            [ -f "$cf" ] || continue
            printf '%s\t%s\t%s\n' "$t.$m.$(basename "${cf%.$e}").$e" "$cf" "$m" >> "$plan"
          done
        fi
      done <<< "$rows"
      continue
    fi
  done

  if [ ! -s "$plan" ]; then
    echo "ERROR: 没有解析出任何内容键 —— 检查 content 字段与 kits/types.json"; rm -f "$plan" "$mapent"; return 1
  fi

  # 模块状态数据（data.home.modules）：homete 的模块面板（目录事实 + CR phase）。
  # 读不到集群时 clusterReadable:false——不冒充 Ready。
  local mddata; mddata=$(mktemp) || return 1
  node develop/module-snapshot.mjs --cluster > "$mddata" && [ -s "$mddata" ] || { echo '模块快照生成失败'; return 1; }
  printf 'data.home.modules.json\t%s\thome\n' "$mddata" >> "$plan"

  # 同一个类型可能被多个 provider 以**不同目录**声明，那才是真冲突；取第一个并提示。
  # 注意顺序：先按整行去重，再找重复的 type —— 否则每个消费模块都会往 mapent 里加一行，
  # 一上来就满屏「重复」（第一版就是这么误报的，把 app/i18n/link/tile 全报了）。
  sort -u "$mapent" -o "$mapent"
  local dup; dup=$(cut -f1 "$mapent" | uniq -d | tr '\n' ' ')
  if [ -n "$dup" ]; then
    echo "WARN: 这些类型被多个 provider 声明，取第一个: $dup"
  fi
  awk -F'\t' '!seen[$1]++' "$mapent" > "$mapent.first" && mv "$mapent.first" "$mapent"

  local mapfile; mapfile=$(mktemp)
  # 直接用 seed_map_json 的产物（2026-11-12 第二次修）：
  # 这里原先自己另生成一份，而那一份**没有把 `.rd/data` 归一化成空目录**，
  # 于是 data 型内容落到 `/tmp/g41-seed/.rd/data/home/…`；readDir 会过滤点开头的目录，
  # 装载时看不见 → 过期键清理把 `data:home/*` 全删了 → 前端 /data/home/status 拿到 404 的 HTML。
  # 两份映射 = 两个真相，而这个错误的代价是**首页直接报错**。
  seed_map_json > "$mapfile" 2>/dev/null || { echo "ERROR: 生成 _map.json 失败"; rm -f "$plan" "$mapent" "$mapfile"; return 1; }
  if [ ! -s "$mapfile" ]; then
    echo "ERROR: 映射为空"; rm -f "$plan" "$mapent" "$mapfile"; return 1
  fi

  # 体积按实际要发的键算（不是按文件名扫）
  while IFS=$'\t' read -r t cf _; do
    [ -f "$cf" ] || continue
    sz=$(wc -c < "$cf" | tr -d ' '); total=$((total + sz))
  done < "$plan"
  sz=$(wc -c < "$mapfile" | tr -d ' '); total=$((total + sz))
  if [ "$total" -gt 900000 ]; then
    echo "ERROR: 内容共 $total 字节，超过 ConfigMap 安全上限 900000 —— 该走镜像而不是 ConfigMap"
    rm -f "$plan" "$mapent" "$mapfile"; return 1
  fi

  {
    echo "# G41KiTS content seed —— 由 \`kits content\` 生成，勿手改"
    echo "# generated: $(date -Is)"
    echo "---"
    echo "apiVersion: v1"
    echo "kind: ConfigMap"
    echo "metadata:"
    echo "  name: g41-content"
    echo "  namespace: g41"
    echo "  labels:"
    echo "    app.kubernetes.io/part-of: g41"
    echo "    g41.content: \"seed\""
    echo "data:"
    # 映射本身也作为数据发下去：容器里的 loader 看不到仓库的类型表，
    # 没有它就只能把「类型 → 目录」硬编码在 loader 里（那正是之前丢掉动态性的一步）。
    cm_emit "_map.json" "$mapfile"; n=$((n+1))
    # 内容键按 plan（依赖驱动解析出来的）逐条发
    while IFS=$'\t' read -r key cf _; do
      [ -f "$cf" ] || continue
      cm_emit "$key" "$cf"; n=$((n+1))
    done < <(sort -t$'\t' -k3,3 -k1,1 "$plan")
  } > "$tmp"

  if [ "$n" -le 1 ]; then
    echo "ERROR: 除了映射以外一个内容键都没生成 —— 没有可种的内容"
    rm -f "$plan" "$mapent" "$mapfile" "$tmp"; return 1
  fi
  rm -f "$plan" "$mapent" "$mapfile" "$mddata"
  mv -f "$tmp" "$out" || return 1
  echo "内容种子: $out（$n 个键，$total 字节）"
}

# 生成 api 源码 ConfigMap（2026-11-09）。
#
# 为什么需要它：`server.js` 原先是宿主机单文件 /opt/g41/.rd/server.js，靠人手工 cp。
# 手工搬运意味着「改仓库 ≠ 改运行的那份」，而且实测过两者 inode 不同源——
# 改完仓库、重启、日志干净、站点正常，跑的却还是旧代码。
# 现在改成 ConfigMap 供给，由 CD 生成并 apply，仓库是唯一来源。
kits_api_src() {
  local out="dist/g41-api-src.yaml" src="kits/redis/store/server.js"
  while [ $# -gt 0 ]; do
    case "$1" in
      -o|--out) out="$2"; shift;;
      *) ;;
    esac
    shift
  done
  [ -f "$src" ] || { echo "ERROR: $src 不存在"; return 1; }
  mkdir -p "$(dirname "$out")" 2>/dev/null
  local tmp="${out}.tmp.$$"; rm -f "$tmp"
  {
    echo "# G41KiTS api 源码 —— 由 \`kits api-src\` 生成，勿手改"
    echo "# generated: $(date -Is)"
    echo "---"
    echo "apiVersion: v1"
    echo "kind: ConfigMap"
    echo "metadata:"
    echo "  name: g41-api-src"
    echo "  namespace: g41"
    echo "  labels:"
    echo "    app.kubernetes.io/part-of: g41"
    echo "    g41.api-src: \"1\""
    echo "data:"
    cm_emit "server.js" "$src"
  } > "$tmp"
  grep -q '^  server.js:' "$tmp" || { echo "ERROR: 生成的清单里没有 server.js 键"; rm -f "$tmp"; return 1; }
  mv -f "$tmp" "$out" || return 1
  echo "api 源码: $out（$(wc -c < "$src" | tr -d ' ') 字节）"
}

# 备份轮转（2026-11-09）：每次手工迁移都 `cp -a` 一份十几 G 的备份，
# 攒几次就把盘吃掉，而没有任何东西会提醒。保留最近 N 份，其余删掉并打印删了什么。
kits_backup() {
  local root="${1:-/root}" keep=2 pattern="G41KiTS.bak." list n i=0
  if [ "$(id -u)" != "0" ]; then
    echo "ERROR: 备份轮转只在部署机上跑（需要读写 /root）——没能验到"; return 2
  fi
  list=$(ls -1dt "$root/$pattern"* 2>/dev/null || true)
  n=$(echo "$list" | grep -c . || true)
  echo "现有备份: $n 份"
  [ "$n" -gt 0 ] || return 0
  for d in $list; do
    i=$((i+1))
    local sz; sz=$(du -sh "$d" 2>/dev/null | cut -f1)
    if [ "$i" -le "$keep" ]; then
      printf '  保留 %s (%s)\n' "$(basename "$d")" "$sz"
    else
      printf '  删除 %s (%s)\n' "$(basename "$d")" "$sz"
      rm -rf "$d"
    fi
  done
  echo "轮转完成，保留最近 $keep 份"
}

# 安装：校验依赖闭包，目标有清单时出包，实际发布统一走全量部署。
kits_install() {
  local m='' dry='' nobuild='' dep deps
  for arg in "$@"; do
    case "$arg" in
      --dry-run) dry=1;;
      --no-build) nobuild=1;;
      -*) echo "未知选项：$arg"; return 1;;
      *) [ -z "$m" ] && [ -n "$arg" ] || return 1; m="$arg";;
    esac
  done
  [ -n "$m" ] || { echo '需要模块名'; return 1; }
  [ "$(backend_get)" = k3s ] || { echo '需要 k3s 后端'; return 2; }
  deps=$(node develop/module-plan.mjs install "$m") || return 1
  [ ! -e "state/disabled/$m" ] || { echo "已禁用，请先 kits enable $m"; return 1; }
  while read -r dep; do G41_CI=0 kits_verify "$dep" || return 1; done <<<"$deps"
  if [ -d "kits/$m/k3s" ]; then
    kits_export "$m" || return 1
  else
    echo '无独立清单，不生成工作负载包'
  fi
  if [ -n "$dry" ]; then echo 'dry-run：未构建、未发布；正式安装会全量协调'; return 0; fi
  echo '安装会更新共享内容，执行一次全量协调'
  G41_CI=0 kits_validate || return 1
  k3s_ready || return 2
  if [ -z "$nobuild" ] && [ -d "kits/$m/k3s" ] && jq -e '.compose=="file"' "kits/$m/info.json" >/dev/null; then
    ./k3s/host/g41-image-build.sh "$m" || return 1
  fi
  kits_deploy ${nobuild:+--no-build}
}

kits_status() {
  local only="" cluster="" json=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --cluster) cluster="1";;
      --json) json="1";;
      -*) echo "ERROR: unknown flag $1"; return 1;;
      *) [ -z "$only" ] && [ -n "$1" ] || return 1; only="$1";;
    esac
    shift
  done

  [ -z "$only" ] || node develop/module-plan.mjs validate "$only" || return 1
  local snap_flags=()
  [ -n "$cluster" ] && snap_flags+=(--cluster) || snap_flags+=(--no-cluster)
  [ -z "$only" ] || snap_flags+=(--only "$only")
  if [ -n "$json" ]; then
    node develop/module-snapshot.mjs "${snap_flags[@]}"
    return $?
  fi
  local snap m state ver pod img content target="" module_lines="" modules_readable=""
  snap=$(mktemp) || return 1
  if ! node develop/module-snapshot.mjs "${snap_flags[@]}" > "$snap"; then
    rm -f "$snap"
    return 1
  fi
  printf '%-14s %-8s %-8s %-10s %-24s %s\n' MODULE STATE VERSION POD IMAGES CONTENT
  printf '%-14s %-8s %-8s %-10s %-24s %s\n' ------ ----- ------- --- ------ -------
  jq -r '.modules[] | [.name, .state, (.version // "" | if . == "" then "local" else . end), .podDisplay, ((.images // [])[0:2] | if length == 0 then "-" else join(" ") end), .contentSummary] | @tsv' "$snap" | while IFS=$'\t' read -r m state ver pod img content; do
    printf '%-14s %-8s %-8s %-10s %-22s %s\n' "$m" "$state" "$ver" "$pod" "$img" "$content"
  done
  [ -z "$only" ] || target=$(jq -r '.modules[0].podDisplay // ""' "$snap" 2>/dev/null | tr '_' '-')
  jq -r '(.lifecycle.recent // [])[0:1][] | "最近变更：\(.time)  \(.module)  \(.op)  [\(.status)]" + (if (.detail // "") == "" then "" else "  \(.detail)" end)' "$snap" 2>/dev/null || true
  jq -r '(.lifecycle.unconfirmed // [])[] | "⚠ 未确认变更：\(.time)  \(.module)  \(.op)  \(.detail // "")"' "$snap" 2>/dev/null || true
  jq -r '(.persistWarnings // [])[] | "⚠ persist 快照提醒：\(.name) 有 \(.count) 个快照（\((.bytes / 1048576 * 10 | round) / 10) MiB），可用 ./g41.sh kits persist prune \(.name)"' "$snap" 2>/dev/null || true
  if [ -n "$cluster" ]; then
    modules_readable=$(jq -r '.clusterReadable' "$snap" 2>/dev/null || echo null)
    module_lines=$(jq -r --arg name "${only//_/-}" '.modules[] | select(.hasCr) | select($name=="" or (.name|gsub("_";"-"))==$name) | "  \(.name|gsub("_";"-"))\t\(.phase // "?")" + (if (.phase // "") == "Ready" then "" else "\t\(.message // "")" end)' "$snap" | sort)
  fi
  rm -f "$snap"

  if [ -n "$cluster" ]; then
    echo
    echo '=== Deployment 期望镜像与就绪副本（不是运行时镜像摘要）==='
    command -v kubectl >/dev/null 2>&1 || command -v k3s >/dev/null 2>&1 || {
      echo "  没能验到：找不到 kubectl/k3s"; return 2; }
    local kc="kubectl"; command -v kubectl >/dev/null 2>&1 || kc="k3s kubectl"
    $kc get deployments -n g41 -o json | jq -r --arg target "$target" '.items[] | select($target=="" or .metadata.name==$target) | [.metadata.name, "\(.status.readyReplicas // 0)/\(.spec.replicas // 1)", .spec.template.spec.containers[].image] | @tsv' || {
      echo "  没能验到：读不到 Deployment"; return 2; }
    echo
    echo '=== Module（reconciler 的观测状态）==='
    if [ "$modules_readable" = true ]; then
      [ -z "$module_lines" ] || printf '%s\n' "$module_lines"
    else
      echo "  没能验到：读不到 Module"; return 2
    fi
  fi

  if [ -f state/reconcile.status.json ]; then
    echo
    jq -r '"最近协调：\(.generatedAt // "?")  mode=\(.mode // "?")  ok=\(.ok // false)  blocked=\(.blocked // 0)  degraded=\((.degraded // [])|length)  pruned=\((.pruned // [])|length)"' state/reconcile.status.json 2>/dev/null \
      || echo '最近协调：state/reconcile.status.json 无法解析'
  fi
  if [ -f state/reconcile.plan.json ]; then
    jq -r '"最近预演：\(.generatedAt // "?")  ok=\(.ok // false)  blocked=\(.blocked // 0)  CR+\((.planned.crCreate // [])|length)/~\((.planned.crUpdate // [])|length)/-\((.planned.crPrune // [])|length)"' state/reconcile.plan.json 2>/dev/null \
      || echo '最近预演：state/reconcile.plan.json 无法解析'
  fi
}

# 镜像清单与存在性（2026-11-10）。
#
# 背景：自建镜像只活在部署机的 containerd 里，没有 registry。这一点曾被我当成
# 「不可恢复」，其实不对——仓库在 git 里，`g41-image-build.sh` 无参就能把所有
# 已部署的自建镜像重建一遍。所以真正缺的不是恢复能力，是两样：
#   1. 一张「清单引用了哪些 tag」的账（`--verify` 会拿它去比 containerd）
#   2. 写在文档里的恢复路径（见 AGENTS.md「镜像重建」）
# 缺这两样时，镜像没了只会在 apply 之后以 ImagePullBackOff 的形式出现。
kits_images() {
  local verify="" only=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --verify) verify="1";;
      -*) echo "ERROR: unknown flag $1"; return 1;;
      *) [ -z "$only" ] && [ -n "$1" ] || return 1; only="$1";;
    esac
    shift
  done

  # 仓库侧：清单引用了哪些 tag
  # reconciler 的 Job 不在 kits/ 下；它也是 g41k3s/ 镜像，必须一起校验。
  # 模块范围是整个 Pod 组：共享 Pod 的镜像 tag 可能写在同组另一个模块的清单里
  # （bt 的 tag 在 aria2 的 deployment.yaml）。这里用 validate 而不是 only：
  # 只回答「这些清单引用的镜像在不在」，不裁决能否单模块部署。
  local refs dirs=() gm targets=()
  if [ -n "$only" ]; then
    node develop/module-plan.mjs validate "$only" || return 1
    for gm in $(kit_k3s_group "$only"); do
      if [ -d "kits/$gm/k3s" ]; then dirs+=("kits/$gm/k3s"); fi
    done
  else
    dirs=(kits/*/k3s)
  fi
  targets=(k3s/reconciler/job.yaml)
  if [ "${#dirs[@]}" -gt 0 ]; then targets+=("${dirs[@]}"); fi
  refs=$(grep -rhoE --include='*.yaml' --include='*.yml' 'g41k3s/[A-Za-z0-9_-]+:[A-Za-z0-9._+-]+' "${targets[@]}" | sort -u) || return 2
  if [ -z "$refs" ]; then
    echo "ERROR: 清单里没有任何 g41k3s/ 镜像引用 —— 没能验到"; return 2
  fi

  # 集群侧：本机 containerd 里有哪些
  local ctr=""
  if command -v k3s >/dev/null 2>&1; then ctr="k3s ctr"; fi
  if [ -z "$ctr" ] && command -v ctr >/dev/null 2>&1; then ctr="ctr"; fi
  if [ -z "$ctr" ]; then
    echo "清单引用的镜像（仓库侧）："
    echo "$refs" | sed 's/^/  /'
    echo
    echo "没能验到：本机没有 k3s ctr / ctr（镜像存在性只能在部署机上查）"
    return 2
  fi

  local have; have=$($ctr -n k8s.io images ls | awk '{print $1}' | sed 's|^docker.io/||' | sort -u) || { echo '无法读 containerd'; return 2; }
  local missing="" m
  for m in $refs; do
    grep -Fqx "$m" <<< "$have" || missing="$missing $m"
  done

  if [ -z "$missing" ]; then
    echo "清单引用的 $(echo "$refs" | wc -l | tr -d ' ') 个镜像 tag 都存在于本机 containerd。"
    return 0
  fi
  echo "⚠ 清单引用了、但本机 containerd 里没有的镜像:"
  for m in $missing; do echo "    $m"; done
  echo
  echo "补建：/opt/g41/k3s/host/g41-image-build.sh   （不带参数 = 全部已部署模块）"
  echo "装出来会怎样：apply 之后 Pod 变 ImagePullBackOff，而 Deployment 看起来是好的。"
  return 1
}

# v2：卸载 = 禁用（2026-12-10 裁决）。不删对象、不清持久化。
#
# 禁用靠标记目录 state/disabled/<m>：reconciler 读它，把 site 与 workload 撤回、
# phase 写 Disabled。enable 删标记再 reconcile 一次。**没有「彻底清除」**——
# persist 目录与 .local 原样留着；删除仓库文件是另一件事（git rm + 提交）。
# kits deploy [--dry-run] [--no-build] [mod]：一条命令把「改完的模块」推到生效。
# 顺序同 deploy.yml 的 Apply 段：validate → 镜像（缺则构建）→ content → api-src → apply → reconcile。
# 每步报结果，任一步失败就停（不静默通过）。
# 共享状态变更锁：deploy / toggle / upgrade / rollback / persist 写操作共用 state/deploy.lock。
# module-state 在线升级会以子进程再调 `kits deploy --no-build`：父进程持锁时导出
# G41_STATE_LOCK_HELD=1，子进程识别后不再抢同一把锁。
state_lock_acquire() {
  local msg="${1:-已有部署正在进行，未启动本次操作}" fd
  [ "${G41_STATE_LOCK_HELD:-}" = 1 ] && return 0
  mkdir -p state || return 1
  exec {fd}>state/deploy.lock || return 1
  if ! flock -n "$fd"; then
    echo "$msg"
    return 1
  fi
  export G41_STATE_LOCK_HELD=1
  return 0
}

kits_lifecycle_record() {
  local module="$1" op="$2" status="$3" detail="${4:-}"
  if ! node develop/module-lifecycle.mjs record "$module" "$op" "$status" "$detail" >/dev/null 2>&1; then
    echo "⚠ 生命周期记录失败：$module $op [$status]" >&2
  fi
}

kits_deploy() {
  local dry="" nobuild="" replace_api="" mod="" rc=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --dry-run) dry="1";;
      --no-build) nobuild="1";;
      --replace-api) replace_api="1";;
      -*) echo "ERROR: unknown flag $1"; return 1;;
      *) [ -z "$mod" ] && [ -n "$1" ] || { echo '只允许一个非空模块名'; return 1; }; mod="$1";;
    esac
    shift
  done
  if [ -n "$replace_api" ] && [ -n "$mod" ]; then echo '--replace-api 只用于全量部署'; return 1; fi
  local be; be=$(backend_get)
  if [ "$be" != "k3s" ]; then
    echo "ERROR: backend=$be —— kits deploy 只实现 k3s 路径"; return 2
  fi
  # 两个并发发布（例如 CD 与手工 install / 批量启停）会互相改内容种子/标记，
  # 所有状态变更共用同一把机器级锁；锁只覆盖变更过程，不阻止读操作。
  if [ -z "$dry" ]; then
    state_lock_acquire '已有部署正在进行，未启动本次发布' || return 1
  fi
  echo "== 1/5 validate =="
  if [ -z "$mod" ]; then
    [ -s .gx/nginx.conf ] && [ -s .gx/mime.types ] && [ -d kits/home/webroot ] || { echo '缺少 nginx 基础配置或首页目录，未发布'; return 1; }
    [ "$(readlink -f /opt/g41)" = "$(pwd -P)" ] || { echo '当前目录与 /opt/g41 不符，拒绝跨目录发布'; return 1; }
  fi
  if [ -n "$mod" ]; then node develop/module-plan.mjs only "$mod" || return 1; fi
  G41_CI=0 kits_validate "$mod" || return 1
  echo "== 2/5 images =="
  kits_images --verify ${mod:+"$mod"} || rc=$?
  if [ "$rc" != 0 ]; then
    if [ "$rc" != 1 ] || [ -n "$nobuild$dry" ]; then return "$rc"; fi
    ./k3s/host/g41-image-build.sh ${mod:+"$mod"} || return 1
    kits_images --verify ${mod:+"$mod"} || return $?
  fi
  if [ -n "$dry" ]; then echo "dry-run：${mod:-全量}，不构建、不写入"; return 0; fi
  if [ -n "$mod" ]; then
    rc=0
    kits_reconcile "$mod" || rc=$?
    if [ "$rc" != 0 ]; then
      kits_lifecycle_record "$mod" deploy unconfirmed "单模块发布协调失败"
      return "$rc"
    fi
    kits_lifecycle_record "$mod" deploy applied
    echo "已协调 $mod 的工作负载与 CR；未改共享内容、站点、API 或 webroot"
    return 0
  fi
  echo "== 3/5 content =="
  kits_content || return 1
  echo "== 4/5 api-src =="
  kits_api_src || return 1
  kits_webroot || return 1
  echo "== 5/5 apply + reconcile =="
  kubectl apply -f dist/g41-content.yaml >/dev/null || return 1
  kubectl apply -f dist/g41-api-src.yaml >/dev/null || return 1
  # 常规发布不应重装 cert-manager、重写 Secret 或抢在协调器之前应用工作负载。
  kubectl apply -f k3s/crd/ || return 1
  kubectl apply -f k3s/rbac/ || return 1
  kubectl create configmap nginx-main -n g41 --from-file=nginx.conf=.gx/nginx.conf --from-file=mime.types=.gx/mime.types \
    --dry-run=client -o yaml | kubectl apply -f - || return 1
  rc=0
  kits_reconcile || rc=$?
  if [ "$rc" != 0 ]; then
    kits_lifecycle_record '*' deploy unconfirmed "全量部署协调失败"
    return "$rc"
  fi
  if ! kits_publish_content; then
    kits_lifecycle_record '*' deploy unconfirmed "全量部署内容发布失败"
    return 1
  fi
  if ! kits_api_loaded; then
    if [ -n "$replace_api" ]; then
      rc=0
      kits_rollout_api || rc=$?
      if [ "$rc" != 0 ]; then
        kits_lifecycle_record '*' deploy unconfirmed "API 替换失败"
        return "$rc"
      fi
    else
      kits_lifecycle_record '*' deploy unconfirmed "API 源码未加载"
      return 1
    fi
  fi
  echo '已全量应用配置、清单并刷新内容'
  kits_lifecycle_record '*' deploy applied
}

kits_fixture() {
  case "${1:-list}" in
    list) for d in develop/fixtures/*/; do [ -d "$d" ] && basename "$d"; done;;
    create|remove) [ $# -le 2 ] || return 1; node develop/module-state.mjs "$1" "${2-test_both}";;
    *) echo '用法：kits fixture [list|create|remove] [name]'; return 1;;
  esac
}

kits_reconcile() {
  local plan="" mod="" manifest sha previous rc=0 mode="--apply" arg
  for arg in "$@"; do
    case "$arg" in
      --plan) plan=1;;
      -*) echo '用法：kits reconcile [--plan] [mod]'; return 1;;
      *) [ -z "$mod" ] && [ -n "$arg" ] || { echo '用法：kits reconcile [--plan] [mod]'; return 1; }; mod="$arg";;
    esac
  done
  [ -z "$plan" ] || mode="--plan"
  if [ -n "$mod" ]; then
    if [ -n "$plan" ]; then node develop/module-plan.mjs validate "$mod" || return 1
    else node develop/module-plan.mjs only "$mod" || return 1; fi
  fi
  [ "$(backend_get)" = "k3s" ] || { echo "ERROR: backend=$(backend_get) —— reconcile 只实现 k3s 路径（没能验到）"; return 2; }
  command -v kubectl >/dev/null 2>&1 || { echo "ERROR: 找不到 kubectl —— 没能验到"; return 2; }
  # grep -c 读完输入：pipefail 下 grep -q 提前退出会让管道带 SIGPIPE(141)。
  if ! k3s ctr -n k8s.io images ls | awk '{print $1}' | grep -Ec '^(docker.io/)?g41k3s/reconciler:local$' >/dev/null; then
    echo "ERROR: g41k3s/reconciler:local 不在本机 containerd（没能验到）"
    echo "       构建：nerdctl --address /run/k3s/containerd/containerd.sock -n k8s.io build -f k3s/reconciler/Dockerfile -t g41k3s/reconciler:local ."
    return 2
  fi
  sha=$(sha256sum develop/reconcile.mjs | cut -d' ' -f1) || return 1
  manifest=$(kubectl create --dry-run=client --validate=false -f k3s/reconciler/job.yaml -o json |
    jq -ce --arg mod "$mod" --arg sha "$sha" --arg mode "$mode" '
      .spec.template.spec.containers[0] |= (
        select(.command == ["node","/opt/g41/develop/reconcile.mjs","--apply"])
        | .command = ["node","/opt/g41/develop/reconcile.mjs",$mode] + (if $mod == "" then [] else ["--only",$mod] end)
        | .env += [{name:"KITS_RECONCILER_SHA256",value:$sha}]) | select(.spec.template.spec.containers|length==1)') || return 1
  # 在单机上串行化检查、替换及等待；阻止后到者删除先到者刚创建的同名任务。
  local lock
  exec {lock}<k3s/reconciler/job.yaml || return 1
  if ! flock -n "$lock"; then
    exec {lock}<&-
    echo '已有协调任务在运行，未中断'
    return 1
  fi
  previous=$(kubectl get job kits-reconciler -n g41 --ignore-not-found -o json) || { exec {lock}<&-; return 2; }
  if [ -n "$previous" ]; then
    if ! jq -e 'any(.status.conditions[]?; (.type=="Complete" or .type=="Failed") and .status=="True")' <<<"$previous" >/dev/null; then
      exec {lock}<&-
      echo '已有协调任务在运行，未中断'
      return 1
    fi
    kubectl delete job kits-reconciler -n g41 --wait=true || { exec {lock}<&-; return 1; }
  fi
  kubectl create -f - <<<"$manifest" || { exec {lock}<&-; return 1; }
  kubectl wait --for=condition=complete job/kits-reconciler -n g41 --timeout=120s || rc=$?
  if ! kubectl logs -n g41 job/kits-reconciler --tail=200; then
    exec {lock}<&-
    return 1
  fi
  exec {lock}<&-
  return "$rc"
}

kits_toggle_preflight() {
  local op="$1" m="$2" wl="" wf
  # 启停只校验目标模块。无关模块缺 .local / 缺镜像，或 API 源码漂移，都不该把
  # 「禁用坏模块 / 重新启用它」堵死。disable 不要求目标 .local 存在，也不看镜像；
  # enable 的 .local 由 module-plan enable 检查，目标有清单时只核对所在 Pod 组镜像。
  if [ "$op" = disable ]; then
    G41_CI=1 kits_validate "$m" || return 1
  else
    G41_CI=0 kits_validate "$m" || return 1
    if [ -d "kits/$m/k3s" ]; then
      for wf in "kits/$m/k3s"/*.yaml "kits/$m/k3s"/*.yml; do
        if [ -f "$wf" ]; then wl=1; break; fi
      done
      [ -z "$wl" ] || kits_images --verify "$m" || return $?
    fi
  fi
}

kits_persist_snapshot() {
  local m="$1" pdir backup
  pdir=$(jq -r 'if (.persist|type)=="string" then .persist else (.persist.dir // empty) end' "kits/$m/info.json") || return 1
  [ -n "$pdir" ] || return 0
  [[ "$pdir" =~ ^\.[a-zA-Z0-9_-]+$ ]] && [ ! -L "$pdir" ] || { echo 'persist 路径非法'; return 1; }
  if [ -d "$pdir" ]; then
    mkdir -p "kits/$m/.persist" || return 1
    backup=$(mktemp -d "kits/$m/.persist/snapshot.XXXXXXXX") || return 1
    cp -a "$pdir/." "$backup/" || return 1
    echo "文件快照：$backup（非事务备份）"
  fi
  return 0
}

kits_toggle() {
  local op="$1" m='' dry='' with_deps='' cascade='' marker arg x closure order list="" batch=0
  shift
  for arg in "$@"; do
    case "$arg" in
      --dry-run) dry=1;;
      --with-deps) with_deps=1;;
      --cascade) cascade=1;;
      -*) echo "未知选项：$arg"; return 1;;
      *) [ -z "$m" ] && [ -n "$arg" ] || return 1; m="$arg";;
    esac
  done
  [ -n "$m" ] || { echo '需要模块名'; return 1; }
  if [ -n "$with_deps" ] && [ "$op" != enable ]; then echo '--with-deps 只用于 kits enable'; return 1; fi
  if [ -n "$cascade" ] && [ "$op" != disable ]; then echo '--cascade 只用于 kits disable'; return 1; fi
  marker="state/disabled/$m"
  if [ -n "$with_deps" ]; then
    batch=1
    closure=$(node develop/module-plan.mjs closure "$m") || return 1
    while IFS= read -r x; do
      [ -n "$x" ] || continue
      [ -f "state/disabled/$x" ] && list="$list $x"
    done <<< "$closure"
    if [ -z "$list" ]; then echo "$m 未禁用"; return 1; fi
    if [ -n "$dry" ]; then echo "dry-run：enable --with-deps $m：${list# }"; return 0; fi
  elif [ -n "$cascade" ]; then
    batch=1
    order=$(node develop/module-plan.mjs cascade "$m") || return 1
    while IFS= read -r x; do
      [ -n "$x" ] || continue
      [ ! -f "state/disabled/$x" ] && list="$list $x"
    done <<< "$order"
    if [ -z "$list" ]; then echo '没有启用中的模块可禁用'; return 0; fi
    if [ -n "$dry" ]; then echo "dry-run：disable --cascade $m：${list# }"; return 0; fi
  else
    node develop/module-plan.mjs "$op" "$m" || return 1
    if [ "$op" = enable ] && [ ! -f "$marker" ]; then echo "$m 未禁用"; return 1; fi
    if [ -n "$dry" ]; then echo "dry-run：$op $m，未写标记"; return 0; fi
    list="$m"
  fi
  state_lock_acquire || return 1
  [ "$(backend_get)" = k3s ] && k3s_ready || { echo '需要可访问的 k3s 后端'; return 2; }
  # 全部预检通过后才动标记；批量操作一次写/删、一次协调与发布，失败回滚本次标记。
  for x in $list; do
    kits_toggle_preflight "$op" "$x" || return $?
  done
  if [ "$op" = disable ]; then
    for x in $list; do kits_persist_snapshot "$x" || return 1; done
  fi
  mkdir -p state/disabled || return 1
  if [ "$op" = disable ]; then
    for x in $list; do : > "state/disabled/$x" || return 1; done
  else
    for x in $list; do rm -- "state/disabled/$x" || return 1; done
  fi
  for x in $list; do echo "已记录期望状态 $op $x，原地保留 persist，不覆盖运行数据"; done
  local reconcile_ok=1 publish_ok=1
  kits_reconcile || reconcile_ok=0
  if [ "$reconcile_ok" = 1 ]; then
    kits_publish_content || publish_ok=0
  fi
  if [ "$reconcile_ok" = 0 ] || [ "$publish_ok" = 0 ]; then
    if [ "$batch" = 1 ]; then
      if [ "$op" = disable ]; then
        for x in $list; do rm -f -- "state/disabled/$x"; done
        echo '未确认生效，已回滚本次批量禁用的标记。' >&2
      else
        mkdir -p state/disabled
        for x in $list; do : > "state/disabled/$x"; done
        echo '未确认生效，已回滚本次批量启用的标记。' >&2
      fi
      echo '正在补一次补偿协调，把集群拉回本地标记…' >&2
      local lifecycle_status="rolled-back" lifecycle_detail="批量 $op 失败，标记已回滚"
      if ! kits_reconcile; then
        lifecycle_status="unconfirmed"
        lifecycle_detail="批量 $op 失败，标记已回滚，补偿协调失败；集群可能领先本地"
        echo '补偿协调失败：集群可能仍领先于本地标记；请检查后重试 ./g41.sh kits reconcile' >&2
      else
        echo '补偿协调完成，集群与本地标记一致' >&2
      fi
      for x in $list; do kits_lifecycle_record "$x" "$op" "$lifecycle_status" "$lifecycle_detail"; done
    else
      kits_lifecycle_record "$m" "$op" unconfirmed "标记保留，发布未确认"
      echo '未确认生效，已保留期望状态。排除错误后执行 ./g41.sh kits deploy --no-build' >&2
    fi
    return 1
  fi
  for x in $list; do kits_lifecycle_record "$x" "$op" applied; done
}
kits_disable() { kits_toggle disable "$@"; }
kits_enable() { kits_toggle enable "$@"; }
kits_uninstall() { kits_disable "$@"; }
kits_upgrade() { state_lock_acquire || return 1; node develop/module-state.mjs upgrade "$@"; }
kits_rollback() { state_lock_acquire || return 1; node develop/module-state.mjs rollback "$@"; }
kits_history() { node develop/module-state.mjs history "$@"; }
kits_persist() {
  local sub="${1:-}" arg has_dry=0
  for arg in "$@"; do [ "$arg" = "--dry-run" ] && has_dry=1; done
  case "$sub" in
    restore|prune) [ "$has_dry" = 1 ] || state_lock_acquire || return 1;;
  esac
  node develop/module-state.mjs persist "$@"
}

# 生产体检（2026-11-11）。
#
# 这些检查以前分散在四个地方、全靠人记得跑：镜像在不在、Pod 有没有比内容旧、
# 内容种子与仓库是否逐键一致、api 源码是不是仓库那份。
# 每一条单独都能「看起来没事」——比如内容种子少了一个键，页面只是少一块。
#
# 三种结果不合并：0 = 全绿；1 = 有失败；2 = 有「没能验到」且无失败（失败优先）。
# 内容种子的键名 → 仓库源文件。抽出来是为了能被自检（2026-11-11：
# 第一版没先剥 `.json` 就切，把 `i18n.tile_mail.zh.json` 的模块名取成了
# `tile_mail.zh`，于是所有 i18n 键都报「没有对应的源文件」——判据当场错了，
# 而它错的表现是「满屏警告」，看起来反而像系统坏了）。
# 从各模块的 content 类型生成映射 JSON（与 kits content 发给容器的 `_map.json` 同源）。
# 缓存到文件，因为体检要按 60 多个键逐条查，每条跑一次 jq 太浪费。
seed_map_json() {
  local cache; cache=$(mktemp) || return 1
  local ent; ent=$(mktemp)
  : > "$ent"
  local d dep t dir f e m rows
  for d in kits/*/; do
    [ -f "$d/info.json" ] || continue
    m=$(basename "$d")
    if rows=$(v2_content_rows "$m"); then
      printf '%s\n' "$rows" >> "$ent"
      continue
    fi
  done
  sort -u "$ent" | awk -F'\t' '!seen[$1]++' | jq -R -s '
    split("\n") | map(select(length > 0)) | map(split("\t"))
    | map({type:.[0], dir:(if .[1] == ".rd/data" or .[1] == "__EMPTY__" then "" else .[1] end), file:.[2], ext:.[3], shape:.[4]})
    | map({key:.type, value:{dir:.dir, file:.file, ext:.ext, shape:.shape}}) | from_entries
  ' > "$cache" 2>/dev/null
  rm -f "$ent"
  cat "$cache"
  rm -f "$cache"
}

# 内容种子的键名 → 仓库源文件。**走同一份映射**（2026-11-12）：
# 之前这里另存了一套硬编码 case，映射变了它不跟——而且它自己写错过一次
# （没先剥 .json，把所有 i18n 键判成「没有源文件」）。
seed_key_src() {
  local key="$1"
  [ "$key" = "_map.json" ] && return 1
  local map type rest shape file mod extra
  map=$(seed_map_json) || return 1
  type="${key%%.*}"; rest="${key#*.}"; rest="${rest%.json}"
  shape=$(printf '%s' "$map" | jq -r --arg t "$type" '.[$t].shape // empty' 2>/dev/null)
  file=$(printf '%s' "$map" | jq -r --arg t "$type" '.[$t].file // empty' 2>/dev/null)
  [ -n "$shape" ] || return 1
  [ -n "$file" ] || return 1
  if [ "$shape" = "file" ]; then
    # 文件形状：键里不该再有额外段
    case "$rest" in *.*) return 1;; esac
    echo "kits/$rest/$file"
  else
    mod="${rest%%.*}"; extra="${rest#*.}"
    [ "$mod" != "$extra" ] || return 1
    echo "kits/$mod/$file/$extra.json"
  fi
}

kits_health() {
  local failed=0 unverified=0
  if [ "${1:-}" = "--self-test" ]; then
    local n=0 bad=0 got want
    while IFS='|' read -r key want; do
      [ -n "$key" ] || continue
      n=$((n+1)); got=$(seed_key_src "$key" 2>/dev/null || echo "-")
      [ "$got" = "$want" ] || { echo "  ✘ $key → $got（期望 $want）"; bad=$((bad+1)); }
    done <<'MAP'
tile.dns.json|kits/dns/tile.json
app.aria2.json|kits/aria2/app.json
link.link_vscode.json|kits/link_vscode/link.json
i18n.tile_mail.zh.json|kits/tile_mail/i18n/zh.json
data.home.colors.json|kits/home/data/colors.json
MAP
    local u; u=$(seed_key_src "nonsense" 2>/dev/null || true)
    [ -z "$u" ] || { echo "  ✘ 无法映射的键本应返回空：$u"; bad=$((bad+1)); }
    n=$((n+1))
    if [ "$bad" -eq 0 ]; then echo "键名映射 $n 项通过"; return 0; fi
    echo "键名映射失败 $bad 项"; return 1
  fi
  echo "=== 1/7 镜像存在性 ==="
  local rc=0
  kits_images --verify || rc=$?
  case $rc in 0) ;; 2) unverified=$((unverified+1));; *) failed=$((failed+1));; esac

  echo
  echo "=== 2/7 内容比进程新（drift）==="
  rc=0; k3s_drift || rc=$?
  case $rc in 0) ;; 2) unverified=$((unverified+1));; *) failed=$((failed+1));; esac

  echo
  echo "=== 3/7 内容种子与仓库逐键一致 ==="
  if ! command -v kubectl >/dev/null 2>&1; then
    echo "  没能验到：找不到 kubectl"; unverified=$((unverified+1))
  else
    local cmjson; cmjson=$(kubectl get cm g41-content -n g41 -o json 2>/dev/null) || cmjson=""
    if [ -z "$cmjson" ]; then
      echo "  没能验到：读不到 g41-content"; unverified=$((unverified+1))
    else
      node develop/seed-check.mjs <<<"$cmjson" || failed=$((failed+1))
    fi
  fi

  echo
  echo "=== 4/7 api 源码与仓库一致 ==="
  if command -v kubectl >/dev/null 2>&1 && [ -f kits/redis/store/server.js ]; then
    local cm_sha local_sha running_sha
    cm_sha=$(kubectl get cm g41-api-src -n g41 -o jsonpath='{.data.server\.js}' 2>/dev/null | sha256sum | awk '{print $1}')
    local_sha=$(sha256sum kits/redis/store/server.js | awk '{print $1}')
    running_sha=$(kubectl exec -n g41 deploy/redis -c api -- sha256sum /app/server.js | cut -d' ' -f1) || running_sha=""
    if [ "$cm_sha" = "$local_sha" ] && [ "$running_sha" = "$local_sha" ]; then
      echo "  server.js 与仓库一致"
    else
      echo "  ⚠ API 未确认同步（ConfigMap ${cm_sha:0:12} / 容器 ${running_sha:0:12} / 仓库 ${local_sha:0:12}）"
      failed=$((failed+1))
    fi
  else
    echo "  没能验到：缺 kubectl 或源文件"; unverified=$((unverified+1))
  fi

  echo
  echo "=== 5/7 站点可访问性 ==="
  # 前四项查的是「仓库与集群是否一致」，它们全绿而站点挂掉是完全可能的
  # （nginx 挂了、证书过期、upstream 没起来）。所以必须有一条真的发请求。
  local dom=""
  [ -f .env ] && dom=$(grep '^G41_DOMAIN=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')
  if [ -z "$dom" ]; then
    echo "  没能验到：.env 里没有 G41_DOMAIN"; unverified=$((unverified+1))
  elif ! command -v curl >/dev/null 2>&1; then
    echo "  没能验到：找不到 curl"; unverified=$((unverified+1))
  else
    local p code urls_ok=0 urls_bad=0
    # 路径清单**从代码里长出来**（2026-11-12 第二次修）。
    #
    # 上一次我把端点手写进这里，而手写漏掉了 `/data/home/status` —— 那天首页整页打不开，
    # 体检却是绿的。**手写的清单必然漏**，所以改成：取首页 → 取它引用的每个脚本 →
    # 从脚本里抽所有 `/data/…` 字面量。前端加接口时这里自动跟上。
    local html paths="" js sub npaths=0
    html=$(curl -fsS --max-time 10 "https://$dom/" 2>/dev/null || true)
    if [ -z "$html" ]; then
      echo "  没能验到：首页取不到"; unverified=$((unverified+1))
    else
      local page
      page=$(curl -fsS --max-time 10 "https://$dom/modules.html") || page=''
      if [[ "$html" != *'src="/js/panels.js'* || "$page" != *'src="/js/panels.js'* ]]; then
        echo '  ⚠ 首页或模块页未引用外部面板脚本'; urls_bad=$((urls_bad+1))
      fi
      for js in $(printf '%s' "$html" | grep -oE 'src="/[^"]+\.js(\?[^"]*)?"' | sed 's/src="//;s/"$//' | sort -u); do
        # 注意 `|| true`：tiles.js 里一条 /data/ 路径都没有，grep 会返回 1，
        # 而这是 `set -e` 下的赋值语句——不加就是**整个体检无声退出**（本次实测）。
        sub=$(curl -fsS --max-time 10 "https://$dom$js") || { echo "脚本不可读：$js"; urls_bad=$((urls_bad+1)); continue; }
        paths="$paths $(printf '%s' "$sub" | grep -oE '/data/[A-Za-z0-9_/.?=-]+' | sort -u | tr '\n' ' ' || true)"
      done
      paths=$(printf '%s\n' $paths | sort -u)
      npaths=$(printf '%s\n' "$paths" | grep -c . || true)
      if ! grep -Fxq '/data/home/modules' <<<"$paths" || ! grep -Fxq '/data/metrics' <<<"$paths"; then
        echo '  ⚠ 面板脚本缺少模块或指标接口'; urls_bad=$((urls_bad+1))
      fi
      if [ "$npaths" -eq 0 ]; then
        # 抽不出来 = 没能验到，不是通过。脚本改了结构、或首页脚本没加载，都会走到这里。
        echo "  没能验到：从首页脚本里抽不出任何 /data/ 路径"; unverified=$((unverified+1))
      else
        local body
        for p in $paths; do
          if body=$(curl -fsS --max-time 10 "https://$dom$p") && jq -es 'length==1 and (.[0] | (type=="object" or type=="array") and length>0)' <<<"$body" >/dev/null; then
            if [ "$p" = /data/home/modules ] && ! printf '%s\n%s\n' "${cmjson:-null}" "$body" | jq -es 'length==2 and .[1] == (.[0].data["data.home.modules.json"] | fromjson)' >/dev/null; then
              echo '  ⚠ API 返回的模块快照不是当前种子'; urls_bad=$((urls_bad+1)); continue
            fi
            urls_ok=$((urls_ok+1))
          else
            echo "  ⚠ $p 不是可用的 JSON 响应"; urls_bad=$((urls_bad+1))
          fi
        done
      fi
    fi

    # 固定路径：期望的**不是** 200。一律要求 200 是偷懒的判据——
    # /dns-query 不带参数时返回 400 才是对的，返 200 反而说明它坏了。
    # 短链接（2026-11-12）。两个坑都写在这：
    #   1. 外部路径是 `/<short>`（nginx 的 999-shortlinks.conf 把 `/(vscode)` 转给 `api/link/$1`），
    #      不是 `/link/vscode` —— 后者是**内部**路径
    #   2. 期望 **302**：写成 200 会把重定向判成失败，不判就永远不知道它坏了
    local slink add_pair=""
    # 注意用 sed -n '1p' 而不是 `| head -1`：head 读完第一行就关管道，
    # 上游 jq 收到 SIGPIPE，配合 `set -o pipefail` 会让整个体检以 141 退出（本次实测）。
    slink=$(for f in kits/link_*/link.json; do [ ! -f "state/disabled/$(basename "$(dirname "$f")")" ] || continue; jq -r '.short // empty' "$f" 2>/dev/null; done | sed -n '1p')
    if [ -n "$slink" ] && [ ! -f state/disabled/shortlinks ]; then
      add_pair="${slink}:302"      # slink 自带前导斜杠，正好是外部路径
    fi
    [ -f state/disabled/dns ] || add_pair="$add_pair /dns-query:400"
    for pair in "/:200" "/modules.html:200" $add_pair; do
      p=${pair%:*}; local want=${pair##*:}
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "https://$dom$p" 2>/dev/null || true)
      [ -n "$code" ] || code="000"
      if [ "$code" = "$want" ]; then
        urls_ok=$((urls_ok+1))
      else
        echo "  ⚠ https://$dom$p → $code（期望 $want）"; urls_bad=$((urls_bad+1))
      fi
    done

    if [ "$urls_bad" -eq 0 ]; then
      echo "  $urls_ok 条用户路径符合预期（$npaths 条从脚本里抽出）"
    else
      failed=$((failed+1))
    fi
  fi

  echo
  echo "=== 6/7 工作负载就绪 ==="
  if ! command -v kubectl >/dev/null 2>&1; then
    echo "  没能验到：找不到 kubectl"; unverified=$((unverified+1))
  else
    local dejson bad name exempt=0 bad_n=0 stale="" line
    if ! dejson=$(kubectl get deployments -n g41 -o json 2>/dev/null); then
      echo "  没能验到：读不到 Deployments"; unverified=$((unverified+1))
    elif ! bad=$(jq -r '.items[] | select((.spec.replicas // 1) > 0) | select((.status.observedGeneration == .metadata.generation and .status.updatedReplicas == .spec.replicas and .status.readyReplicas == .spec.replicas and .status.availableReplicas == .spec.replicas) | not) | .metadata.name' <<<"$dejson" 2>&1); then
      echo "  没能验到：Deployments JSON 无效"; unverified=$((unverified+1))
    else
      for name in $bad; do
        if [ -f state/health-allow-degraded ] && grep -Fxq -- "$name" state/health-allow-degraded; then
          exempt=$((exempt+1))
        else
          echo "  ⚠ 工作负载未就绪：$name"
          bad_n=$((bad_n+1))
        fi
      done
      if [ -f state/health-allow-degraded ]; then
        while IFS= read -r line; do
          [ -n "$line" ] || continue
          case " $bad " in *" $line "*) ;; *) stale="$stale $line";; esac
        done < state/health-allow-degraded
      fi
      if [ -n "$stale" ]; then
        echo "  ⚠ 健康豁免已不匹配未就绪工作负载：$stale（请清理 state/health-allow-degraded）"
      fi
      if [ "$bad_n" -gt 0 ]; then
        failed=$((failed+1))
      elif [ "$exempt" -gt 0 ]; then
        echo "  全部就绪（$exempt 个未就绪工作负载由 state/health-allow-degraded 声明豁免）"
      else
        echo "  所有启用工作负载均已就绪"
      fi
    fi
  fi

  echo
  echo "=== 7/7 本地状态一致性 ==="
  if node develop/module-state.mjs audit; then :; else failed=$((failed+1)); fi

  echo
  if [ "$failed" -gt 0 ]; then
    echo "体检：**失败 $failed 项**（其中没能验到 $unverified 项）"
    return 1
  fi
  if [ "$unverified" -gt 0 ]; then
    echo "体检：没有失败，但 **$unverified 项没能验到** —— 这不是通过"
    return 2
  fi
  echo "体检：七项全部通过"
  return 0
}

kits_export() {
  local m="" out=""
  while [ $# -gt 0 ]; do
    case "$1" in
      -o|--out) out="$2"; shift;;
      -*) echo "ERROR: unknown flag $1"; return 1;;
      *) m="$1";;
    esac
    shift
  done
  [ -n "$m" ] || { echo "ERROR: module name required"; return 1; }
  [ -f "kits/$m/info.json" ] || { echo "ERROR: 模块 '$m' 不存在"; return 1; }

  local ver; ver=$(kit_version "$m")
  local inj_from inj_cm inj_ns
  inj_from=$(jq -r '.inject.from // ""' "kits/$m/info.json" 2>/dev/null || true)
  inj_cm=$(jq -r '.inject.configmap // ""' "kits/$m/info.json" 2>/dev/null || true)
  inj_ns=$(jq -r '.inject.namespace // "g41"' "kits/$m/info.json" 2>/dev/null || true)
  [ "$inj_from" = "null" ] && inj_from=""
  [ -d "kits/$m/$inj_from" ] || inj_from=""

  local has_seed=""
  # 末尾必须 || true：三者都为假时这个复合命令返回 1，set -e 会当场杀脚本，
  # 而它本该走到下面那句人话报错。
  { [ -f "kits/$m/tile.json" ] || [ -f "kits/$m/app.json" ] || [ -f "kits/$m/link.json" ] \
    || [ -d "kits/$m/i18n" ] || [ -d "kits/$m/data" ]; } && has_seed=1 || true

  if [ ! -d "kits/$m/k3s" ] && [ -z "$inj_from" ] && [ -z "$has_seed" ]; then
    echo "ERROR: kits/$m 既没有 k3s/ 清单，也没有可注入的内容 —— 没有可导出的东西"
    return 1
  fi

  node develop/module-plan.mjs validate "$m" || return 1
  [ -n "$out" ] || out="dist/$m-$ver.yaml"
  mkdir -p "$(dirname "$out")" 2>/dev/null
  # 先写临时文件再 mv：直接写 $out 时，中途失败会留下**上一版或半截**的文件，
  # 而下一个读它的人（常常是我）会把旧产物当成这次的结果。
  local tmpout="${out}.tmp.$$"
  rm -f "$tmpout" 2>/dev/null || true

  local f count=0 objs=0
  local group; group=$(kit_k3s_group "$m")
  {
    echo "# G41KiTS module bundle — $m @ $ver"
    echo "# repo: https://github.com/Kihara777/G41KiTS"
    echo "# generated: $(date -Is)"
    if [ "$(echo "$group" | wc -l)" -gt 1 ]; then
      echo "# pod group '$(kit_k3s_pod "$m")' — 本次含同组模块: $(echo "$group" | tr '\n' ' ')"
      echo "# 一个 Pod 不能拆开装：只装其中一个会得到没有后端的 Service。"
    fi
    echo "# 用法: kubectl apply -f <这份文件>；卸载: kubectl delete -f <同一份文件>"
    local gm
    # 镜像 tag 钉到各模块自己的版本：`g41k3s/<m>:local` → `g41k3s/<m>:<version>`。
    # 必须对**组内全部模块**做替换：一个 Pod 里可能跑着别的模块的容器
    # （如 download 里的 bt），它的镜像 tag 写在 aria2 的文件里。
    # 不钉住的话，包与镜像的对应只存在于「当时 :local 指向谁」，而那是会变的。
    local seds=() gm gmver
    for gm in $group; do
      gmver=$(kit_version "$gm")
      seds+=(-e "s|g41k3s/${gm}:local|g41k3s/${gm}:${gmver}|g")
    done
    for gm in $group; do
      for f in "kits/$gm/k3s"/*.yaml; do
        [ -f "$f" ] || continue
        count=$((count+1))
        echo "---"
        echo "# from: kits/$gm/${f##*/}"
        sed "${seds[@]}" "$f"
        echo
      done
    done

    # 内容注入类：把模块内容打成 ConfigMap。
    # 为什么不用 Secret：这些是可公开分发的静态资源，不是凭据。
    if [ -n "$inj_from" ]; then
      local total=0 sz
      for f in "kits/$m/$inj_from"/*; do
        [ -f "$f" ] || continue
        sz=$(wc -c < "$f" | tr -d ' ')
        total=$((total + sz))
      done
      # ConfigMap 上限 1MiB（etcd 限制，超出会在 apply 时才报，且报错很难读）
      if [ "$total" -gt 900000 ]; then
        echo "# ERROR: 内容共 $total 字节，超过 ConfigMap 安全上限 900000 —— 该走镜像而不是 ConfigMap" >&2
        return 1
      fi
      echo "---"
      echo "apiVersion: v1"
      echo "kind: ConfigMap"
      echo "metadata:"
      echo "  name: $inj_cm"
      echo "  namespace: $inj_ns"
      echo "  labels:"
      echo "    app.kubernetes.io/part-of: g41"
      echo "    g41.module: $m"
      echo "    g41.version: \"$ver\""
      echo "data:"
      for f in "kits/$m/$inj_from"/*; do
        [ -f "$f" ] || continue
        # 块标量指示符必须跟着原文件的末尾换行走，否则还原会多/少一个换行：
        #   无末尾换行 -> |-（strip）  恰好一个 -> |（clip）  两个以上 -> |+（keep）
        # 这不是洁癖：多一个换行会让「逐字节还原」这条判据变成假的。
        local ind="|" lastbyte="" last2=""
        lastbyte=$(tail -c 1 "$f" 2>/dev/null | od -An -tx1 | tr -d ' \n')
        if [ "$lastbyte" != "0a" ]; then
          ind="|-"
        else
          last2=$(tail -c 2 "$f" 2>/dev/null | od -An -tx1 | tr -d ' \n')
          [ "${last2}" = "0a0a" ] && ind="|+"
        fi
        echo "  $(basename "$f"): $ind"
        sed 's/^/    /' "$f"
        # |- 时 sed 输出没有末尾换行，补一个让下一行从行首开始；
        # 该换行会被 strip 掉，不进入内容。| 与 |+ 自带换行，不再补。
        [ "$ind" = "|-" ] && echo
      done
      count=$((count+1))
    fi

  } > "$tmpout"

  if [ "$count" -le 0 ]; then
    echo "ERROR: 没有产出任何对象"; rm -f "$tmpout"; return 1
  fi
  objs=$(grep -cE '^kind:' "$tmpout" || true)
  if [ -z "$objs" ] || [ "$objs" -le 0 ]; then
    echo "ERROR: 产物里没有一个 kind: —— 生成失败，不留下半截文件"; rm -f "$tmpout"; return 1
  fi
  mv -f "$tmpout" "$out"
  echo "导出: $out（$m @ $ver，$count 份来源，$objs 个对象${inj_from:+，含内容注入 $inj_from}）"
}

kits_remote() {
  local url="" apply="" ns="" expect=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --apply) apply="1";;
      -n|--namespace) ns="$2"; shift;;
      --sha256) expect="$2"; shift;;
      -h|--help)
        echo "Usage: $0 kits remote <url> [--apply] [-n <namespace>] [--sha256 <hex>]"
        echo "  不加 --apply 只取下来算哈希并做静态语法检查，不连集群。"
        echo "  --sha256 给了期望值才做事前校验；不给则哈希仅供事后对账。"
        return 0;;
      -*) echo "ERROR: unknown flag $1"; return 1;;
      *) url="$1";;
    esac
    shift
  done
  [ -n "$url" ] || { echo "ERROR: url required"; return 1; }
  command -v curl >/dev/null 2>&1 || { echo "ERROR: curl 未找到 —— 没能验到"; return 2; }

  # 临时文件名必须带 .yaml 后缀：kubeconform 会静默跳过无扩展名的文件，
  # 并打印 "0 resource found in 0 file"、退出码仍是 0 —— 看起来像通过。
  local tmp; tmp=$(mktemp "${TMPDIR:-/tmp}/g41-remote-XXXXXX.yaml" 2>/dev/null) \
    || tmp=$(mktemp) || { echo "ERROR: mktemp 失败"; return 2; }

  if ! curl -fsSL --max-time 30 "$url" -o "$tmp"; then
    echo "ERROR: 取不到 $url（网络不可达或 404）——**没能验到**，不是通过"
    rm -f "$tmp"; return 2
  fi

  local sha bytes docs
  sha=$(sha256sum "$tmp" | awk '{print $1}')
  bytes=$(wc -c < "$tmp" | tr -d ' ')
  docs=$(grep -cE '^kind:' "$tmp" 2>/dev/null || true)
  [ -n "$docs" ] || docs=0

  echo "来源   : $url"
  echo "sha256 : $sha"
  echo "大小   : $bytes 字节"
  echo "对象数 : $docs"

  # 0 个对象不是「空清单」，是「这不是清单」——拒绝，且不许静默通过。
  if [ "$docs" -eq 0 ]; then
    echo "ERROR: 内容里没有任何 k3s 对象（0 个 kind:），拒绝安装"
    rm -f "$tmp"; return 1
  fi

  if [ -n "$expect" ]; then
    if [ "$expect" != "$sha" ]; then
      echo "ERROR: sha256 不匹配"
      echo "  期望: $expect"
      echo "  实际: $sha"
      echo "  文件未被应用。"
      rm -f "$tmp"; return 1
    fi
    echo "校验   : sha256 与期望一致"
  else
    echo "注意   : 未给 --sha256，上面的哈希只能**事后对账**，不是事前校验"
  fi

  if [ -z "$apply" ]; then
    # 静态检查：kubeconform 若能取到就做 schema 校验；取不到就明说没验。
    # 注意：不许写成 `if kubeconform … | tail -5; then` —— 那样判的是 tail 的
    # 退出码（恒 0），等于永远「通过」。必须先收集输出再判状态。
    if command -v kubeconform >/dev/null 2>&1; then
      # set -e 在场：`kc_out=$(cmd)` 失败会当场退出脚本、连理由都不打印。
      # 用 `|| kc_rc=$?` 接住，才能既拿到状态码又打印诊断。
      local kc_out="" kc_rc=0
      kc_out=$(kubeconform -strict -summary "$tmp" 2>&1) || kc_rc=$?
      echo "$kc_out" | tail -5
      if [ "$kc_rc" -ne 0 ]; then
        echo "静态校验: kubeconform 失败（退出码 $kc_rc）"
        rm -f "$tmp"; return 1
      fi
      # 校验了 0 个对象也算失败：说明这份文件根本没被读到，不是「全绿」。
      case "$kc_out" in
        *"Valid: 0, Invalid: 0"*)
          echo "静态校验: 0 个对象被校验 —— 没能验到，不算通过"
          rm -f "$tmp"; return 2;;
      esac
      echo "静态校验: kubeconform 通过（schema 层，不含集群实际状态）"
    else
      echo "静态校验: 未执行（没有 kubeconform）——**没能验到**"
    fi
    echo "未加 --apply：清单已取到并核对，**没有**发送到集群。"
    rm -f "$tmp"; return 0
  fi

  local kubectl="kubectl"
  if ! command -v kubectl >/dev/null 2>&1; then
    command -v k3s >/dev/null 2>&1 || { echo "ERROR: 找不到 kubectl 或 k3s —— 没能验到"; rm -f "$tmp"; return 2; }
    kubectl="k3s kubectl"
  fi

  local nsf=(); [ -n "$ns" ] && nsf=(-n "$ns")

  echo "--- 应用到集群${ns:+（namespace=$ns）} ---"
  if $kubectl apply --validate=false "${nsf[@]}" -f "$tmp" 2>&1; then
    echo "已应用。卸载：kubectl delete ${nsf[*]} -f <同一份清单>"
    rm -f "$tmp"; return 0
  fi
  echo "ERROR: apply 失败（清单见 $tmp，保留以便排查）"
  return 1
}

kits_update() {
  local m="" to="" apply="" build=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --to) to="$2"; shift;;
      --apply) apply="1";;
      --build) build="1";;
      -*) echo "ERROR: unknown flag $1"; return 1;;
      *) m="$1";;
    esac
    shift
  done
  [ -n "$m" ] || { echo "ERROR: module name required"; return 1; }
  [ -f "kits/$m/info.json" ] || { echo "ERROR: 模块 '$m' 不存在"; return 1; }

  if [ -n "$to" ]; then
    # 只接受安全的 tag 字符；版本会直接进镜像 tag 与文件名。
    case "$to" in
      *[!A-Za-z0-9._+-]*) echo "ERROR: 版本 '$to' 含非法字符（只允许字母数字 . _ + -）"; return 1;;
    esac
    grep -q '"version"' "kits/$m/info.json" || {
      echo "ERROR: kits/$m/info.json 还没有 version 字段——先手工加上再 update"; return 1; }
    local cur; cur=$(kit_version "$m")
    if [ "$cur" = "$to" ]; then
      echo "版本已是 $to，无需改动"
    else
      sed "s/\"version\": *\"[^\"]*\"/\"version\": \"$to\"/" \
        "kits/$m/info.json" > "kits/$m/info.json.new.$$"
      mv -f "kits/$m/info.json.new.$$" "kits/$m/info.json"
      local now; now=$(kit_version "$m")
      # 写后读回：sed 没匹配上时会「成功」但什么都没改。
      [ "$now" = "$to" ] || { echo "ERROR: 写回后读到的是 '$now'，不是 '$to'——版本未生效"; return 1; }
      echo "版本: $cur → $to"

      # 清单里的镜像 tag 必须跟着版本走（2026-11-09）。
      # 不同步的话：info.json 说 1.1.0、清单还写着 1.0.0，apply 出去跑的是旧镜像，
      # 而两个 tag 都存在、Pod 也健康——没有东西会报错。
      local mf changed=0
      for mf in "kits/$m/k3s"/*.yaml; do
        [ -f "$mf" ] || continue
        grep -q "g41k3s/$m:$cur" "$mf" 2>/dev/null || continue
        sed -i "s|g41k3s/$m:$cur|g41k3s/$m:$to|g" "$mf"
        changed=$((changed+1))
      done
      if [ "$changed" -gt 0 ]; then
        echo "清单 tag 已同步: $changed 份（g41k3s/$m:$cur → $to）"
        echo "  注意：新 tag 的镜像必须先构建出来，否则 apply 后是 ImagePullBackOff"
        echo "  （在部署机上跑 /opt/g41/k3s/host/g41-image-build.sh $m）"
      fi
    fi
  fi

  local ver; ver=$(kit_version "$m")

  # --build：镜像必须先于清单存在，否则 apply 下去就是 ImagePullBackOff。
  # 把这一步并进来，是为了不再依赖「人记得先建」（2026-11-09 我自己就差点漏）。
  if [ -n "$build" ]; then
    local bs="/opt/g41/k3s/host/g41-image-build.sh"
    if [ -x "$bs" ]; then
      echo "构建镜像（$m @ $ver）…"
      "$bs" "$m" || { echo "ERROR: 镜像构建失败，未生成包"; return 1; }
    else
      echo "ERROR: 找不到 $bs —— 镜像构建只在部署机上能做（没能验到）"
      return 2
    fi
  fi

  kits_export "$m" || return 1

  if [ -z "$apply" ]; then
    echo "未加 --apply：包已生成，**没有**发送到集群。"
    echo "  应用: kubectl apply -f dist/$m-$ver.yaml"
    return 0
  fi
  command -v kubectl >/dev/null 2>&1 || { echo "ERROR: 找不到 kubectl —— 没能验到"; return 2; }
  kubectl apply --validate=false -f "dist/$m-$ver.yaml"
}


kits_selftest() {
  local m="${1:-}" fails=0 ran=0 mod cmd
  local list
  if [ -n "$m" ]; then
    list="$m"
  else
    list=$(ls -1 kits/*/info.json 2>/dev/null | sed 's|kits/||; s|/info.json||' || true)
  fi
  for mod in $list; do
    [ -f "kits/$mod/info.json" ] || { echo "ERROR: 模块 '$mod' 不存在"; return 1; }
    cmd=$(jq -r '.selftest // ""' "kits/$mod/info.json" 2>/dev/null || true)
    [ -n "$cmd" ] && [ "$cmd" != "null" ] || continue
    ran=$((ran+1))
    echo "--- $mod: $cmd"
    # 在模块目录里跑，路径相对模块根，与部署时的相对关系一致。
    if ( cd "kits/$mod" && sh -c "$cmd" ); then
      echo "    ✔ $mod"
    else
      echo "    ✘ $mod 自检失败"
      fails=$((fails+1))
    fi
  done
  if [ "$ran" -eq 0 ]; then
    echo "没有模块声明 selftest —— 没能验到，不是通过"
    return 2
  fi
  echo
  echo "自检：$ran 个模块，失败 $fails 个"
  [ "$fails" -eq 0 ]
}

k3s_drift() {
  # 「宿主内容变了，而 Pod 没重启」——这类不一致在 k3s 下不会自己报错：
  # 文件是新的、进程是旧的，服务照常响应，只是行为还是旧的。
  # 判据：Pod 的 startTime 之后，它挂载的 hostPath 里还有文件被改过 → 报 drift。
  local kubectl="kubectl"
  if ! command -v kubectl >/dev/null 2>&1; then
    command -v k3s >/dev/null 2>&1 || { echo "ERROR: 找不到 kubectl 或 k3s —— 没能验到"; return 2; }
    kubectl="k3s kubectl"
  fi
  local ns="${1:-g41}"
  local raw; raw=$($kubectl get pods -n "$ns" -o json 2>/dev/null) || {
    echo "ERROR: 读不到 namespace '$ns' 的 Pod —— 没能验到"; return 2; }

  local count; count=$(echo "$raw" | jq -r '.items | length' 2>/dev/null)
  [ -n "$count" ] && [ "$count" -gt 0 ] || { echo "ERROR: '$ns' 里没有 Pod —— 没能验到"; return 2; }

  local drift=0 checked=0 line pod start paths p newest
  while IFS=$'\t' read -r pod start paths; do
    [ -n "$pod" ] || continue
    [ "$start" != "null" ] || continue
    [ -n "$paths" ] && [ "$paths" != "null" ] || continue
    checked=$((checked+1))
    local pod_drift=""
    IFS=',' read -ra arr <<< "$paths"
    for p in "${arr[@]}"; do
      [ -e "$p" ] || continue
      # -newermt 接受 ISO8601；只比文件，目录的 mtime 会因内容增减而变，噪声大。
      newest=$(find "$p" -type f -newermt "$start" 2>/dev/null | head -3 || true)
      [ -n "$newest" ] && pod_drift="$pod_drift $newest"
    done
    if [ -n "$pod_drift" ]; then
      drift=$((drift+1))
      echo "⚠ drift: $pod（startTime $start）— 之后被改过的宿主文件:"
      for p in $pod_drift; do echo "    $p"; done
    fi
  done < <(echo "$raw" | jq -r '
    .items[] |
    # 判据只认**只读挂载**：Pod 改不了它，所以里面的变化只可能来自宿主供给
    # （config、server.js、内容目录）。可写挂载里既有配置也有数据库/下载文件，
    # 按文件名分不开——`filebrowser.db`、`dump.rdb` 会被误报成 drift，
    # 而一条天天空响的判据会训练人忽略它。
    # 代价说清楚：可写的配置文件（如 blc 的 config.ini）不在射程内。
    ([ .spec.containers[]? as $c | $c.volumeMounts[]? |
       select(.readOnly == true) | .name ] | unique) as $names |
    {pod: .metadata.name, start: .status.startTime,
     paths: [ .spec.volumes[]? | select(.hostPath) | select(.name as $n | $names | index($n)) | .hostPath.path ]} |
    select((.paths|length) > 0) |
    "\(.pod)\t\(.start)\t\(.paths|join(","))"
  ' 2>/dev/null)

  echo
  if [ "$drift" -gt 0 ]; then
    echo "$drift 个 Pod 的内容比进程新 —— 重启对应 Deployment 才会生效。"
    return 1
  fi
  echo "$checked 个挂载 hostPath 的 Pod，内容都没有比进程新。"
  return 0
}

main() {
  case "${1:-}" in
    init)
      if [ "${2:-}" = "k3s" ]; then do_init_k3s; else do_init; fi
      ;;
    kits)
      case "${2:-}" in
        --help|-h) kits_help;;
        core-ready) shift 2; kits_core_ready;;
        check) echo "ERROR: kits check 已退役——v2 用 kubectl get modules 或 kits validate。" >&2; return 2;;
        verify) [ $# -eq 3 ] || return 1; kits_verify "$3";;
        validate) [ $# -le 3 ] || return 1; kits_validate "$3";;
        add) shift 2; echo "ERROR: kits add 在 v2 下已退役——它铺的是 .rd/.gx 硬链接，而内容已由 g41-content/g41-api-src 供给，铺出去没有消费者。用 kits install <m>。" >&2; return 2;;
        del) shift 2; echo "ERROR: kits del 已退役——用 kits disable（卸载即禁用）。" >&2; return 2;;

        pack) shift 2; kits_pack "$@";;
        export) shift 2; kits_export "$@";;
        content) shift 2; kits_content "$@";;
        api-src) shift 2; kits_api_src "$@";;
        status) shift 2; kits_status "$@";;
        install) shift 2; kits_install "$@";;
        images) shift 2; kits_images "$@";;
        disable) shift 2; kits_disable "$@";;
        upgrade) shift 2; kits_upgrade "$@";;
        rollback) shift 2; kits_rollback "$@";;
        history) shift 2; kits_history "$@";;
        persist) shift 2; kits_persist "$@";;
        enable) shift 2; kits_enable "$@";;
        reconcile) shift 2; kits_reconcile "$@";;
        replace-api|rollout-api) shift 2; kits_rollout_api "$@";;
        ui) shift 2; node develop/kits-ui.mjs "$@";;
        deploy) shift 2; kits_deploy "$@";;
        fixture) shift 2; kits_fixture "$@";;
        uninstall) shift 2; kits_uninstall "$@";;
        health) shift 2; kits_health "$@";;
        backup) shift 2; kits_backup "$@";;
        update) shift 2; kits_update "$@";;
        selftest) shift 2; kits_selftest "$@";;
        remote) shift 2; kits_remote "$@";;
        reload) [ $# -eq 2 ] || return 1; kits_reload;;
        simulate) echo "请用 kits install <name> --dry-run"; return 2;;
        ""|list) kits_list;;
        *) echo "Unknown kits command: $2" >&2; return 2;;
      esac
      ;;
    k3s)
      case "${2:-}" in
        apply) shift 2; k3s_apply "$@";;
        stage) k3s_stage;;
        base) k3s_apply_base_only;;
        conf) k3s_nginx_conf_apply;;
        build) shift 2; if [ -n "${1:-}" ]; then k3s_build "$1"; else ./k3s/host/g41-image-build.sh; fi;;
        status) k3s_status;;
        drift) shift 2; k3s_drift "$@";;
        ""|--help|-h) echo "Usage: $0 k3s [apply|stage|base|conf|build|status]  (stage = 分阶段部署，1GB 机推荐)"
        echo "        drift [ns]   报出「宿主文件比 Pod 新」的不一致（默认 ns=g41）";;
        *) echo "Unknown k3s command: $2";;
      esac
      ;;
    backend)
      case "${2:-}" in
        ""|get) backend_get;;
        compose|k3s) backend_set "$2";;
        *) echo "Usage: $0 backend [get|compose|k3s]";;
      esac
      ;;
    --help|-h)
      echo "Usage: $0 [init|kits|backend|k3s|--help]"
      echo "  (no args)   Show G41 ASCII art"
      echo "  init        Run full server setup"
      echo "  kits        Module management"
      echo "  backend     Select deployment backend (compose|k3s)"
      echo "  k3s         k3s backend operations"
      exit 0
      ;;
    "")
      show_ascii
      ;;
    *)
      echo "Unknown: $1  Try --help"; exit 1
      ;;
  esac
}

main "$@"
