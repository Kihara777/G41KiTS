#!/usr/bin/env ruby
# 真 CLI → 真 Job command → 真协调器。只替换集群边界；不读取现场 .env/.local。
require 'tmpdir'
require 'fileutils'
require 'open3'
require 'json'
require 'yaml'

root = File.expand_path('..', __dir__)
Dir.mktmpdir('kits-deploy-') do |tmp|
  Dir.chdir(root) do
    files = `git ls-files kits k3s develop/fixtures`.lines.map(&:chomp)
    abort '未列到模块' unless $?.success? && files.include?('kits/ajar/info.json')
    (files + %w[g41.sh develop/reconcile.mjs develop/module-plan.mjs develop/module-rules.mjs develop/module-lifecycle.mjs develop/module-snapshot.mjs develop/modules-data.mjs develop/module-state.mjs develop/seed-check.mjs]).each do |file|
      next unless File.file?(file)
      dest = File.join(tmp, file)
      FileUtils.mkdir_p(File.dirname(dest))
      FileUtils.cp(file, dest)
    end
  end
  Dir.chdir(tmp) do
    File.write('.env', "G41_BACKEND=k3s\n")
    Dir.mkdir('bin')
    ENV['PATH'] = "#{tmp}/bin:#{ENV.fetch('PATH')}"
    ENV.delete('G41_CI')
    File.write('k3s/host/g41-image-build.sh', "#!/bin/sh\necho build >> writes\nexit 1\n")
    File.write('bin/k3s', <<~'SH')
      #!/bin/sh
      if [ -n "$PROBE" ]; then grep -rhoE 'g41k3s/[A-Za-z0-9_-]+:[A-Za-z0-9._+-]+' kits/*/k3s; fi
      if [ -z "$NO_IMAGES" ]; then echo docker.io/g41k3s/reconciler:local; fi
    SH
    File.write('bin/kubectl', <<~'MOCK')
      #!/usr/bin/env ruby
      require 'json'
      require 'yaml'
      def log(s) = File.open('writes','a'){|f| f.puts s}
      if ENV['PROBE']
        ready={metadata:{generation:2},spec:{replicas:1},status:{observedGeneration:ENV['OLD'] ? 1 : 2,updatedReplicas:1,readyReplicas:1,availableReplicas:1}}
        case ARGV[1]
        when 'deployments'
          bad=ready.merge(metadata:{name:'broken',generation:2},status:{observedGeneration:2,updatedReplicas:1,readyReplicas:0,availableReplicas:0})
          puts JSON.generate(items: ENV['DEGRADED'] ? [bad] : [ready]*3)
        when 'deploy' then puts ready.to_json
        when 'modules'
          puts JSON.generate(items:[
            {metadata:{name:'ajar'},status:{phase:'Degraded',conditions:[{message:'ajar: Degraded（ready 0/1, available 0/1）'}]}},
            {metadata:{name:'tile-mail'},status:{phase:'Ready',conditions:[{message:'tile-mail: Ready'}]}}
          ])
        when 'secret' then exit 0
        when 'pods' then puts JSON.generate(items:[{spec:{containers:[]}}])
        when 'cm'
          if ARGV[2]=='g41-content' then puts File.read('cm.json')
          else print File.read('kits/redis/store/server.js') end
        when '-n' then exec 'sha256sum','kits/redis/store/server.js'
        else abort ARGV.inspect
        end
      elsif ARGV.include?('--dry-run=client')
        f = ARGV[ARGV.index('-f')+1]
        docs = YAML.load_stream(f == '-' ? STDIN.read : File.read(f)).compact
        if ARGV.any?{|a| a.start_with?('jsonpath=')}
          docs.each{|o| puts [o['kind'],o.dig('metadata','namespace'),o.dig('metadata','name')].join('/')}
        else
          docs.each{|o| puts JSON.generate(o)}
        end
      elsif ARGV[0]=='exec' && ARGV[-2]=='-e'
        abort if ARGV.last.include?('mock-secret')
        exec({'RELOAD_SECRET'=>'mock-secret'},'node','-r','./fake-api.cjs','-e',ARGV.last)
      elsif ARGV[0]=='rollout'
        exit 1 if ENV['NOT_READY']
      elsif ARGV[0]=='cluster-info'
        exit 0
      elsif ARGV[0]=='delete' && ARGV[2]=='neighbor'
        log 'delete neighbor'
      elsif ARGV[0] == 'create'
        if ENV['FAIL_RECONCILE_ONCE'] && !File.exist?('.fail_reconcile_used')
          File.write('.fail_reconcile_used','1')
          abort 'simulated reconcile create failure'
        end
        job = JSON.parse(STDIN.read).dig('spec','template','spec','containers',0)
        node, file, *args = job.fetch('command')
        abort unless file == '/opt/g41/develop/reconcile.mjs'
        log "Job #{args.join(' ')}"
        jobenv = job['env'].to_h{|e| [e['name'],e['value']]}
        jobenv['KITS_STATUS_FILE'] = 'state/reconcile.status.json' if jobenv['KITS_STATUS_FILE']
        jobenv['KITS_PLAN_FILE'] = 'state/reconcile.plan.json' if jobenv['KITS_PLAN_FILE']
        exec(jobenv, node, 'develop/reconcile.mjs', *args)
      elsif ARGV[0] == 'apply'
        objs = YAML.load_stream(STDIN.read).compact
        if ENV['FAIL_CONTENT_APPLY'] && objs.any?{|o| o['kind']=='ConfigMap' && o.dig('metadata','name')=='g41-content'}
          log 'FAIL content apply'
          exit 1
        end
        File.write('.applied','1')
        objs.each do |obj|
          log "#{obj['kind']} #{obj.dig('metadata','name')}"
          puts JSON.generate(metadata:{generation:7}) if obj['kind']=='Module'
        end
      elsif ARGV[0] == 'get' && ARGV[1]=='job'
        puts '{"status":{"active":1}}' if ENV['ACTIVE']
      elsif ARGV[0] == 'get' && ARGV[1]=='deployments'
        after = ENV['NOT_READY'] && File.exist?('.applied')
        n = (ENV['PREEXISTING'] || after) ? 0 : 1
        gen = after ? 2 : 1
        names = Dir['kits/*/k3s/deployment.yaml'].map{|f| YAML.load_file(f).dig('metadata','name')}
        puts JSON.generate(items:names.map{|m| {metadata:{name:m,generation:gen},spec:{replicas:1},status:{observedGeneration:gen,updatedReplicas:1,readyReplicas:n,availableReplicas:n}}})
      elsif ARGV[0]=='get'
        puts JSON.generate(items:[{metadata:{name:'neighbor',labels:{'app.kubernetes.io/managed-by'=>'kits-reconciler'}}}])
      elsif ARGV[0]=='patch' && ARGV[1]=='deployment'
        log "scale #{ARGV[2]} #{JSON.parse(ARGV.last).dig('spec','replicas')}"
      elsif ARGV[0]=='patch'
        s = JSON.parse(ARGV.last).fetch('status')
        log "patch #{ARGV[2]} #{s['phase']} #{s['observedGeneration']}"
      elsif ARGV[0]=='wait'
        exit 1 if ENV['FAIL_WAIT']
      elsif ARGV[0]=='logs'
        puts 'logs ok'
      else
        log ARGV.join(' '); abort '非预期写入'
      end
    MOCK
    FileUtils.chmod(0755, %w[bin/kubectl bin/k3s k3s/host/g41-image-build.sh])
    def run(cmd, ok: false, env: {}, writes: [], match: nil)
      File.write('writes', '')
      FileUtils.rm_f('.applied')
      output, status = Open3.capture2e(env, *cmd.split)
      actual = File.readlines('writes',chomp:true)
      abort "#{cmd} exit=#{status.exitstatus} writes=#{actual}\n#{output}" unless status.success? == ok && actual == writes && (!match || output.match?(match))
      puts "✔ #{cmd} #{env.keys.join} → #{status.exitstatus}，写入 #{actual.size}"
    end
    one = ['Job --apply --only ajar','Deployment ajar','Service ajar','Module ajar','patch ajar Ready 7']
    run('./g41.sh kits deploy ajar',ok:true,writes:one)
    st = JSON.parse(File.read('state/reconcile.status.json'))
    abort '协调状态文件未落盘' unless st['mode']=='apply' && st['only']=='ajar' && st['ok']==true && st['site']==[]
    local_touched = []
    Dir['kits/*/info.json'].each do |path|
      (JSON.parse(File.read(path))['local'] || []).each do |item|
        src = File.join(File.dirname(path),'.local',item.fetch('file'))
        next if File.exist?(src)
        FileUtils.mkdir_p(File.dirname(src))
        item.key?('dir') ? FileUtils.mkdir_p(src) : FileUtils.touch(src)
        local_touched << src
      end
    end
    # 批量事务真实 Job 路径：先失败后补偿、发布失败也补偿
    FileUtils.mkdir_p('state/disabled')
    batch_mods = Open3.capture2e('node','develop/module-plan.mjs','cascade','tile_links').first.lines.map(&:chomp).reject(&:empty?)
    abort '未取到 cascade 闭包' unless batch_mods.include?('tile_links') && batch_mods.include?('link_7zip')
    batch_mods.each{|m| FileUtils.touch("state/disabled/#{m}") }
    FileUtils.rm_f(['.fail_reconcile_used','.applied','state/lifecycle.jsonl'])
    out, err, st = Open3.capture3({'FAIL_RECONCILE_ONCE'=>'1'}, './g41.sh','kits','enable','--with-deps','link_7zip')
    abort "批量启用失败路径不对：#{out}#{err}" unless st.exitstatus == 1 && (out+err).include?('补偿协调完成')
    abort '批量失败后标记未回滚' unless File.exist?('state/disabled/tile_links') && File.exist?('state/disabled/link_7zip')
    abort '批量失败未触发补偿协调' unless File.exist?('.fail_reconcile_used')
    lc = File.readlines('state/lifecycle.jsonl', chomp:true).map{|l| JSON.parse(l) rescue nil}.compact
    abort '生命周期未记录 rolled-back' unless lc.any?{|e| e['module']=='link_7zip' && e['op']=='enable' && e['status']=='rolled-back'}
    FileUtils.rm_f('.fail_reconcile_used'); FileUtils.rm_f('.applied')
    out, err, st = Open3.capture3({'FAIL_CONTENT_APPLY'=>'1'}, './g41.sh','kits','enable','--with-deps','link_7zip')
    abort "批量发布失败路径不对：#{out}#{err}" unless st.exitstatus == 1 && (out+err).include?('补偿协调完成')
    abort '发布失败后标记未回滚' unless File.exist?('state/disabled/tile_links') && File.exist?('state/disabled/link_7zip')
    batch_mods.each{|m| FileUtils.rm_f("state/disabled/#{m}") }
    FileUtils.rm_f('.applied')
    FileUtils.rm_rf('dist'); FileUtils.rm_rf('.wr')
    puts '✔ 批量启停真实 Job：协调/发布失败都回滚标记并执行补偿协调，生命周期记录 rolled-back'
    run('./g41.sh kits reconcile --plan',ok:true,writes:['Job --plan'],match:/plan: all/)
    st = JSON.parse(File.read('state/reconcile.plan.json'))
    abort 'plan 状态文件不对' unless st['mode']=='plan' && st['only'].nil? && st['ok']==true && st['planned']['crPrune'].include?('neighbor')
    run('./g41.sh kits reconcile --plan ajar',ok:true,writes:['Job --plan --only ajar'],match:/plan: ajar/)
    abort unless File.read('state/reconcile.plan.json').include?('"mode": "plan"')
    abort '--plan 覆盖了上次 apply 状态文件' unless JSON.parse(File.read('state/reconcile.status.json'))['mode']=='apply'
    output, status = Open3.capture2e('./g41.sh','kits','status')
    abort "kits status 未同时展示协调与预演：#{output}" unless status.success? && output.match?(/最近协调：.*mode=apply/) && output.include?('最近预演：') && output.include?('最近变更：')
    puts '✔ 协调状态分离：apply 写 status.json，plan 写 plan.json；kits status 分别摘要'
    local_touched.reverse_each { |src| FileUtils.rm_rf(src) }
    Dir['kits/*/.local'].each { |d| Dir.rmdir(d) if Dir.empty?(d) rescue nil }
    File.write('writes','')
    out, err, st = Open3.capture3('bash','-c','mkdir -p state; exec 9>state/deploy.lock; flock -n 9; ./g41.sh kits deploy ajar')
    abort "部署锁未拒绝并发：#{out}#{err}" unless st.exitstatus == 1 && out.include?('已有部署正在进行')
    puts '✔ 部署互斥锁：已有部署进行中时拒绝 (0 写入)'
    out, err, st = Open3.capture3('bash','-c','mkdir -p state; exec 9>state/deploy.lock; flock -n 9; ./g41.sh kits upgrade tile_flake --to 2.0.0 --no-apply')
    abort "状态锁未拦住升级：#{out}#{err}" unless st.exitstatus == 1 && out.include?('已有部署正在进行')
    puts '✔ 共享状态锁：部署持锁时升级/状态变更也拒绝'
    run('./g41.sh kits deploy ajar',env:{'FAIL_WAIT'=>'1'},writes:one,match:/logs ok/)
    run('./g41.sh kits deploy ajar',env:{'NOT_READY'=>'1'},writes:one.map{|l| l.sub('Ready','Degraded')},match:%r{Degraded（ready 0/1, available 0/1）})
    run('./g41.sh kits deploy ajar --replace-api',match:/只用于全量部署/)
    run('./g41.sh kits deploy ajar',env:{'ACTIVE'=>'1'},match:/已有协调任务/)
    run('./g41.sh kits deploy ajar --dry-run',ok:true)
    run('./g41.sh kits deploy ajar --dry-run',env:{'NO_IMAGES'=>'1'})
    run('./g41.sh kits deploy ajar dns')
    run('./g41.sh kits deploy bt')
    run('./g41.sh kits deploy tile_mail')
    run('node develop/reconcile.mjs --apply --only')
    run('node develop/reconcile.mjs --apply --only ajar --only bt')
    run('node develop/reconcile.mjs --apply --only ajar',env:{'KITS_RECONCILER_SHA256'=>'old'})
    run('node develop/reconcile.mjs --apply',match:/阻塞/)
    abort '单模块污染共享目录' if File.exist?('dist') || File.exist?('.wr')
    # 不执行 init 的宿主调优；只在临时目录运行它的公开文件准备和根路径保护。
    helpers=File.read('g41.sh').scan(/^(?:kits_prepare_core|kits_webroot|k3s_link_root|secret_subset_file)\(\) \{.*?^\}/m).join("\n")
    abort unless system('bash','-eo','pipefail','-c',helpers+"\n"+<<~'SH')
      cp .env .env.save
      printf 'REDIS_PASSWORD=s1\nG41_DOMAIN=example.org\nRELOAD_SECRET=s2\nCF_Key=cf\nEXTRA_KEY=no\n' >> .env
      secret_subset_file out.g41 'REDIS_PASSWORD|G41_DOMAIN|RELOAD_SECRET'
      cut -d= -f1 out.g41 | sort > out.keys
      [ "$(tr '\n' ' ' < out.keys)" = 'G41_DOMAIN REDIS_PASSWORD RELOAD_SECRET ' ]
      if secret_subset_file out.none 'NO_SUCH_KEY'; then exit 1; fi
      secret_subset_file out.cf 'CF_Key'
      [ "$(cat out.cf)" = 'CF_Key=cf' ]
      mv .env.save .env
      rm -f out.g41 out.keys out.none out.cf
      G41K3S_ROOT="$PWD/mount"
      k3s_link_root
      cd mount
      k3s_link_root
      kits_prepare_core
      cmp .gx/mime.types kits/nginx/store/mime.types
      cmp .wr/G41/js/panels.js kits/home/webroot/js/panels.js
      echo custom >.gx/nginx.conf
      kits_prepare_core
      grep -qx custom .gx/nginx.conf
      cd kits
      if k3s_link_root; then exit 1; fi
      test "$(readlink -f "$G41K3S_ROOT")" = "$(dirname "$(pwd -P)")"
    SH
    puts '✔ 初始化公开文件、保留现有配置、拒绝错目录重绑'
    rollout_fn=File.read('g41.sh').match(/^kits_rollout_api\(\) \{.*?^\}/m).to_s
    abort '未能提取 kits_rollout_api' if rollout_fn.empty?
    abort unless system('bash','-eo','pipefail','-c', rollout_fn+"\n"+<<~'SH')
      backend_get() { echo k3s; }
      kits_api_loaded() { [ -f .redis-up ]; }
      kits_reload() { echo reload >> rollout.log; }
      sleep() { :; }
      mkdir -p rollout-bin
      cat > rollout-bin/kubectl <<'K'
      #!/bin/sh
      printf '%s\n' "$*" >> rollout.log
      case "$*" in
        *"get pods -l app=redis --no-headers"*) if [ -f .redis-up ] || [ "${STUCK:-}" = 1 ]; then echo redis-1; fi;;
        *"get pods -l app=redis -o jsonpath="*) echo redis-1;;
        *"scale deployment/redis --replicas=0"*) rm -f .redis-up;;
        *"scale deployment/redis --replicas=1"*) touch .redis-up;;
      esac
      K
      chmod +x rollout-bin/kubectl
      PATH="$PWD/rollout-bin:$PATH"
      : > rollout.log; touch .redis-up
      kits_rollout_api
      grep -Fq -- '-n g41 scale deployment/redis --replicas=0' rollout.log
      grep -Fq -- '-n g41 scale deployment/redis --replicas=1' rollout.log
      grep -Fq -- '-n g41 rollout status deployment/redis --timeout=180s' rollout.log
      grep -Fq -- 'exec deploy/redis -c redis -- sh -ec' rollout.log
      [ "$(tail -1 rollout.log)" = 'reload' ]
      [ -f .redis-up ]
      : > rollout.log
      export STUCK=1
      if kits_rollout_api; then exit 1; fi
      [ "$(tail -1 rollout.log)" = '-n g41 scale deployment/redis --replicas=1' ]
    SH
    puts '✔ API 替换：0→1 顺序、重载，以及旧 Pod 不退时回拉并失败'
    File.write('kits/ajar/k3s/foreign.yaml',File.read('kits/tracker/k3s/service.yaml'))
    run('node develop/reconcile.mjs --apply --only ajar',match:/清单不属于/)
    File.delete('kits/ajar/k3s/foreign.yaml')
    run('./g41.sh kits nonexistent')
    run('./g41.sh kits fixture remove ../ajar')
    run('./g41.sh kits fixture create test_both',ok:true)
    run('./g41.sh kits fixture create test_both')
    run('./g41.sh kits disable test_both --dry-run',ok:true)
    run('./g41.sh kits deploy test_both --dry-run',ok:true)
    run('./g41.sh kits install test_both --dry-run',ok:true)
    run('./g41.sh kits install tile_mail --dry-run',ok:true)
    File.rename('kits/test_both/.local','kits/test_both/hidden')
    run('./g41.sh kits validate test_both',env:{'G41_CI'=>'0'},match:/MissingLocal/)
    run('./g41.sh kits validate test_both',env:{'G41_CI'=>'1'},ok:true)
    run('./g41.sh kits install test_both --dry-run',env:{'G41_CI'=>'1'},match:/MissingLocal/)
    toggle_fn=File.read('g41.sh').scan(/^(?:state_lock_acquire|kits_lifecycle_record|kits_toggle_preflight|kits_persist_snapshot|kits_toggle)\(\) \{.*?^\}/m).join("\n")
    abort '未能提取 kits_toggle' if toggle_fn.empty?
    abort unless system('bash','-eo','pipefail','-c', toggle_fn+"\n"+<<~'SH')
      backend_get() { echo k3s; }
      k3s_ready() { echo k3s_ready >> toggle.log; }
      kits_api_loaded() { echo api_loaded >> toggle.log; return 1; }
      kits_validate() {
        echo "validate:$*:${G41_CI:-}" >> toggle.log
        [ "$*" != "" ] && return 0
        return 1
      }
      kits_images() {
        echo "images:$*" >> toggle.log
        [ "$*" = "--verify test_both" ] && return 0
        return 1
      }
      kits_reconcile() { echo reconcile >> toggle.log; [ -f fail_reconcile ] && return 1; return 0; }
      kits_publish_content() { echo publish >> toggle.log; [ -f fail_publish ] && return 1; return 0; }
      : > toggle.log
      kits_toggle disable test_both
      [ -f state/disabled/test_both ]
      grep -qx 'validate:test_both:1' toggle.log
      ! grep -q '^images:' toggle.log
      ! grep -q '^api_loaded' toggle.log
      grep -qx reconcile toggle.log
      grep -qx publish toggle.log

      : > toggle.log; rm -f toggle.err
      if kits_toggle enable test_both 2> toggle.err; then exit 1; fi
      grep -q 'MissingLocal' toggle.err
      [ -f state/disabled/test_both ]

      : > toggle.log; mkdir -p state/disabled; : > state/disabled/tile_mail
      kits_toggle enable tile_mail
      [ ! -f state/disabled/tile_mail ]
      ! grep -q '^images:' toggle.log

      : > toggle.log; : > state/disabled/ajar
      if kits_toggle enable ajar 2> toggle.err; then exit 1; fi
      [ -f state/disabled/ajar ]
      grep -qx 'images:--verify ajar' toggle.log

      kits_images() { echo "images:$*" >> toggle.log; return 0; }
      : > toggle.log
      kits_toggle enable ajar
      [ ! -f state/disabled/ajar ]
      grep -qx 'images:--verify ajar' toggle.log
      # 批量启用：闭包内全部预检通过后一次改标记、一次 reconcile、一次 publish
      : > toggle.log
      mkdir -p state/disabled
      : > state/disabled/tile_links
      : > state/disabled/link_7zip
      kits_toggle enable --with-deps link_7zip
      [ ! -f state/disabled/tile_links ] && [ ! -f state/disabled/link_7zip ]
      [ "$(grep -c '^reconcile$' toggle.log)" = 1 ]
      [ "$(grep -c '^publish$' toggle.log)" = 1 ]
      grep -q 'validate:tile_links:0' toggle.log && grep -q 'validate:link_7zip:0' toggle.log
      # 首次协调失败：回滚标记后再补一次补偿协调（同样失败则报集群可能领先）
      : > toggle.log
      : > state/disabled/tile_links
      : > state/disabled/link_7zip
      touch fail_reconcile
      if kits_toggle enable --with-deps link_7zip 2> toggle.err; then exit 1; fi
      rm -f fail_reconcile
      [ -f state/disabled/tile_links ] && [ -f state/disabled/link_7zip ]
      [ "$(grep -c '^reconcile$' toggle.log)" = 2 ]
      ! grep -q '^publish$' toggle.log
      grep -q '补偿协调失败' toggle.err
      # reconcile 成功而 publish 失败：回滚标记 + 补偿协调成功
      : > toggle.log
      : > state/disabled/tile_links
      : > state/disabled/link_7zip
      touch fail_publish
      if kits_toggle enable --with-deps link_7zip 2> toggle.err; then exit 1; fi
      rm -f fail_publish
      [ -f state/disabled/tile_links ] && [ -f state/disabled/link_7zip ]
      [ "$(grep -c '^reconcile$' toggle.log)" = 2 ]
      [ "$(grep -c '^publish$' toggle.log)" = 1 ]
      grep -q '补偿协调完成' toggle.err
      rm -f state/disabled/tile_links state/disabled/link_7zip
      : > state/disabled/test_both
      rm -f toggle.log toggle.err
    SH
    puts '✔ 启停只校验目标；批量启停一次协调/发布，失败回滚标记'
    images_fn=File.read('g41.sh').scan(/^(?:kits_images|kit_k3s_pod|kit_k3s_group)\(\) \{.*?^\}/m).join("\n")
    abort '未能提取 kits_images' if images_fn.empty?
    abort unless system('bash','-eo','pipefail','-c', images_fn+"\n"+<<~'SH')
      k3s() {
        [ "$1" = ctr ] || return 1
        grep -rhoE --include='*.yaml' --include='*.yml' 'g41k3s/[A-Za-z0-9_-]+:[A-Za-z0-9._+-]+' kits/*/k3s k3s/reconciler/job.yaml | sort -u | sed 's|^|docker.io/|'
      }
      out=$(kits_images --verify bt)
      printf '%s\n' "$out" | grep -q '都存在于本机'
      out=$(kits_images --verify tile_mail)
      printf '%s\n' "$out" | grep -q '都存在于本机'
    SH
    puts '✔ 镜像核对：模块范围按 Pod 组，且不要求可单模块部署'
    run('./g41.sh kits fixture remove test_both',ok:true)
    abort unless Dir['state/fixtures/test_both-*/hidden/hello.txt'].size == 1
    abort '移除夹具后仍残留禁用标记' if File.exist?('state/disabled/test_both')
    FileUtils.touch('state/disabled/tile_mail')
    run('./g41.sh kits status',ok:true,match:/^tile_mail\s+disabled\s/m)
    FileUtils.rm_f('state/disabled/tile_mail')
    Dir.mkdir('kits/test_service')
    run('./g41.sh kits validate')
    run('./g41.sh kits fixture remove test_service')
    Dir.rmdir('kits/test_service')
    run('./g41.sh kits disable home --dry-run')
    run('./g41.sh kits disable tile_apps --dry-run',match:/仍依赖/)
    run('./g41.sh kits disable bt --dry-run',match:/共享/)
    FileUtils.mkdir_p('state/disabled'); FileUtils.touch('state/disabled/tile_links'); FileUtils.touch('state/disabled/link_7zip')
    run('./g41.sh kits enable --with-deps --dry-run link_7zip',ok:true,match:/tile_links link_7zip/)
    FileUtils.rm_f('state/disabled/tile_links'); FileUtils.rm_f('state/disabled/link_7zip')
    run('./g41.sh kits disable --cascade --dry-run tile_links',ok:true,match:/link_7zip[\s\S]*tile_links/)
    run('./g41.sh kits disable --cascade --dry-run nginx',match:/共享 Pod 或对象重名/)
    puts '✔ 依赖批量启停：enable --with-deps / disable --cascade 闭包与保护规则（dry-run）'
    run('./g41.sh kits upgrade tracker --to')
    run('./g41.sh kits rollback tracker --to 1.2.3')
    run('./g41.sh kits rollback tracker',match:/没有可回退的上一版记录/)
    original = File.read('kits/tracker/info.json')
    run('./g41.sh kits upgrade tracker --to 1.2.3',writes:['build'])
    abort unless File.read('kits/tracker/info.json') == original && !File.exist?('state/versions/tracker.prev') && !File.exist?('state/versions/tracker.history')
    run('./g41.sh kits upgrade tracker --to 1.2.3 --no-apply',ok:true)
    abort unless File.read('kits/tracker/k3s/deployment.yaml').include?('g41k3s/tracker:1.2.3') && !File.exist?('state/versions/tracker.prev')
    hist = JSON.parse(File.read('state/versions/tracker.history'))
    abort unless hist.size == 1 && hist[0]['from'] == 'local' && hist[0]['to'] == '1.2.3' && hist[0]['mode'] == 'metadata'
    run('./g41.sh kits history tracker',ok:true,match:/local → 1\.2\.3/)
    run('./g41.sh kits rollback tracker 9.9.9 --no-apply',match:/历史里没有版本 9\.9\.9/)
    run('./g41.sh kits rollback tracker --no-apply',ok:true)
    abort unless !JSON.parse(File.read('kits/tracker/info.json')).key?('version') && File.read('kits/tracker/k3s/deployment.yaml').include?('g41k3s/tracker:local')
    run('./g41.sh kits history tracker',ok:true,match:/1\.2\.3 → local/)
    flake_info = 'kits/tile_flake/info.json'
    flake_raw = File.read(flake_info)
    run('./g41.sh kits upgrade tile_flake --to 2.0.0 --no-apply',ok:true)
    abort unless JSON.parse(File.read(flake_info))['version'] == '2.0.0'
    run('./g41.sh kits rollback tile_flake',ok:true)
    abort unless !JSON.parse(File.read(flake_info)).key?('version')
    File.write(flake_info, flake_raw)
    lc = File.readlines('state/lifecycle.jsonl', chomp:true).map{|l| JSON.parse(l) rescue nil}.compact
    abort '升降级未写生命周期记录' unless lc.any?{|e| e['module']=='tracker' && e['op']=='upgrade' && e['status']=='metadata'} &&
      lc.any?{|e| e['module']=='tracker' && e['op']=='rollback' && e['status']=='metadata'}
    puts '✔ 升降级历史：metadata 写 history 不写 prev；可按默认/指定版本回滚；内容模块自动按元数据回滚'
    File.write('.env',"G41_BACKEND=compose\n")
    run('./g41.sh kits disable tile_mail')
    abort if File.exist?('state/disabled/tile_mail')
    FileUtils.mkdir_p('state/disabled'); FileUtils.touch('state/disabled/tile_mail')
    run('./g41.sh kits enable tile_mail')
    abort unless File.exist?('state/disabled/tile_mail')
    run('./g41.sh kits content',ok:true)
    cm = YAML.load_file('dist/g41-content.yaml')
    abort if cm['data'].key?('tile.tile_mail.json')
    def seed(cm,ok)
      output, status = Open3.capture2e('node','develop/seed-check.mjs',stdin_data:cm.to_json)
      abort output unless status.success? == ok
      puts "✔ 种子：#{output}"
    end
    seed(cm,true)
    File.write('cm.json',cm.to_json)
    File.write('.env',"G41_BACKEND=compose\nG41_DOMAIN=example.org\n")
    File.write('bin/curl', <<~'MOCK')
      #!/usr/bin/env ruby
      require 'json'
      abort unless ARGV.last.start_with?('https://example.org/') && !ARGV.include?('-sk')
      route=ARGV.last.delete_prefix('https://example.org')
      if ARGV.include?('--resolve')
        abort unless ARGV.include?('example.org:443:127.0.0.1')
        puts 200
      elsif ARGV.include?('-w')
        puts({'/dns-query'=>400,'/'=>200,'/modules.html'=>200}.fetch(route,302))
      elsif route=='/data/home/modules'
        puts ENV['STALE'] ? '{"old":true}' : JSON.parse(File.read('cm.json'))['data']['data.home.modules.json']
      elsif route.start_with?('/data/')
        puts '{"ok":true}'
      else
        f=route=='/' ? '/G41.html' : route.split('?').first
        puts ENV['INLINE'] && f=='/modules.html' ? '<script>void 0</script>' : File.read('kits/home/webroot'+f)
      end
    MOCK
    FileUtils.chmod(0755,'bin/curl')
    probe={'PROBE'=>'1'}
    out, status = Open3.capture2e('./g41.sh','kits','status','--json')
    abort "kits status --json 失败：#{out}" unless status.success?
    snap = JSON.parse(out)
    ajar = snap['modules'].find{|m| m['name']=='ajar'}
    apps = snap['modules'].find{|m| m['name']=='tile_apps'}
    abort 'kits status --json：统一快照字段缺失/形状不对' unless snap['clusterReadable'].nil? && ajar &&
      ajar['state']=='enabled' && ajar['podDisplay']=='ajar' && ajar['hasWorkload']==true &&
      ajar['images'].is_a?(Array) && ajar['depends'].is_a?(Array) && ajar['dependents'].is_a?(Array) &&
      apps && apps['dependents'].include?('aria2') && ajar['contentSummary'].is_a?(String) &&
      ajar['persistSnapshots'].is_a?(Hash) && ajar.key?('lastLifecycle') &&
      snap['lifecycle'].is_a?(Hash) && snap['persistWarnings'].is_a?(Array)
    out, status = Open3.capture2e('./g41.sh','kits','status','--json','ajar')
    abort 'kits status --json --only 过滤失败' unless status.success? && JSON.parse(out)['modules'].length == 1
    out, status = Open3.capture2e({ 'PROBE'=>'1' }, './g41.sh','kits','status','--json','--cluster','ajar')
    js = JSON.parse(out)
    abort "kits status --json --cluster：#{out}" unless status.success? && js['clusterReadable']==true &&
      js['modules'].length == 1 && js['modules'][0]['phase']=='Degraded'
    puts '✔ kits status --json：统一快照字段、--only、--cluster 阶段'
    run('./g41.sh kits core-ready',ok:true,env:probe)
    run('./g41.sh kits core-ready',env:probe.merge('OLD'=>'1'),match:/未就绪/)
    run('./g41.sh kits health',ok:true,env:probe)
    run('./g41.sh kits health',env:probe.merge('INLINE'=>'1'),match:/面板脚本/)
    run('./g41.sh kits health',env:probe.merge('STALE'=>'1'),match:/不是当前种子/)
    run('./g41.sh kits health',env:probe.merge('DEGRADED'=>'1'),match:/工作负载未就绪：broken/)
    run('./g41.sh kits status ajar --cluster',ok:true,env:probe,match:%r{ajar\tDegraded\tajar: Degraded（ready 0/1, available 0/1）})
    FileUtils.mkdir_p('state'); File.write('state/health-allow-degraded',"broken\n")
    run('./g41.sh kits health',ok:true,env:probe.merge('DEGRADED'=>'1'),match:/声明豁免/)
    run('./g41.sh kits health',env:probe,ok:true,match:/健康豁免已不匹配未就绪工作负载/)
    FileUtils.rm_f('state/health-allow-degraded')
    # 本地审计：依赖闭包/禁用保护/孤儿快照/协调状态结构
    FileUtils.touch('state/disabled/tile_links')
    run('./g41.sh kits health',env:probe,match:/启用模块 link_7zip 依赖已禁用模块 tile_links/)
    FileUtils.rm_f('state/disabled/tile_links')
    FileUtils.touch('state/disabled/bt')
    run('./g41.sh kits health',env:probe,match:/禁用标记落在共享 Pod 模块：bt/)
    FileUtils.rm_f('state/disabled/bt')
    FileUtils.mkdir_p('kits/tile_flake/.persist/snapshot.x')
    run('./g41.sh kits health',env:probe,match:/存在 persist 快照目录但未声明 persist/)
    FileUtils.rm_rf('kits/tile_flake/.persist')
    st_raw = File.read('state/reconcile.status.json')
    File.write('state/reconcile.status.json','{')
    run('./g41.sh kits health',env:probe,match:/协调状态文件无法解析/)
    File.write('state/reconcile.status.json',st_raw)
    run('./g41.sh kits health',env:probe,ok:true)
    FileUtils.touch('state/disabled/ghost')
    run('./g41.sh kits health',env:probe,match:/禁用标记指向不存在的模块/)
    FileUtils.rm_f('state/disabled/ghost')
    File.write('fake-api.cjs', <<~'JS')
      const fs = require('node:fs'), seed = require('./cm.json').data;
      fs.readdirSync = p => { if(p !== '/seed') throw Error(p); return ['..data', ...Object.keys(seed)] };
      fs.readFileSync = p => seed[p.slice('/seed/'.length)];
      global.fetch = async (url, options) => {
        if(url.endsWith('/admin/reload')) {
          if(options.method !== 'POST' || JSON.parse(options.body).secret !== 'mock-secret') throw Error('认证参数错误');
          return {ok:!process.env.DENY,status:403,json:async()=>({status:'ok'})};
        }
        return {ok:true,json:async()=>process.env.STALE ? {} : JSON.parse(seed['data.home.modules.json'])};
      };
    JS
    File.write('cm.json',cm.to_json)
    [{}, {'DENY'=>'1'}, {'STALE'=>'1'}].each do |env|
      out, status = Open3.capture2e(env,'node','develop/seed-check.mjs','reload',stdin_data:cm.to_json)
      abort out unless status.success? == env.empty? && !out.include?('mock-secret')
      puts "✔ 容器内重载 #{env.keys.join} → #{status.exitstatus}"
    end
    %w[_map.json data.home.modules.json tile.home.json].each{|k| seed({'data'=>cm['data'].except(k)},false)}
    Dir['kits/*/info.json'].each do |path|
      (JSON.parse(File.read(path))['local'] || []).each do |item|
        src = File.join(File.dirname(path),'.local',item.fetch('file'))
        FileUtils.mkdir_p(File.dirname(src))
        item.key?('dir') ? FileUtils.mkdir_p(src) : FileUtils.touch(src)
      end
    end
    FileUtils.touch('state/disabled/ajar')
    File.write('writes','')
    FileUtils.rm_f('.applied')
    output, status = Open3.capture2e('node','develop/reconcile.mjs','--apply')
    actual = File.readlines('writes',chomp:true)
    abort "#{output}\n#{actual}" unless status.success? && actual.include?('scale ajar 0') && !actual.include?('Deployment ajar') &&
      actual.include?('patch ajar Disabled 7') && actual.include?('delete neighbor') && actual.count('Service tracker') == 1
    puts '✔ 全量协调：停用目标只缩容、CR Disabled，tracker Service 唯一，回收受管旧 CR'
    FileUtils.rm_f('.applied')
    output, status = Open3.capture2e({'NOT_READY'=>'1'},'node','develop/reconcile.mjs','--apply')
    abort output if status.success? || !output.include?('Degraded') || !output.include?('ready 0/1')
    puts '✔ 全量有未就绪工作负载：拒绝成功'
    FileUtils.rm_f('.applied')
    output, status = Open3.capture2e({'PREEXISTING'=>'1'},'node','develop/reconcile.mjs','--apply')
    abort output unless status.success? && output.include?('非本次引入')
    puts '✔ 存量未就绪只记录，不阻塞其他模块'
    ajar = 'kits/ajar/info.json'
    ajar_base = JSON.parse(File.read(ajar))
    [
      [{'persist'=>'../escape'}, /persist 路径无效/],
      [{'persist'=>{'dir'=>'.ok','survive'=>'yes'}}, /persist.survive/],
      [{'local'=>[{'file'=>'x','to'=>'../y'}]}, /local to 路径无效/],
      [{'local'=>[{'file'=>'x','to'=>'y'}]}, /local 的 to 需要先声明 persist/],
    ].each do |extra,pat|
      File.write(ajar, ajar_base.merge(extra).to_json)
      run('./g41.sh kits validate ajar',env:{'G41_CI'=>'1'},match:pat)
    end
    File.write(ajar, ajar_base.to_json)
    tm = 'kits/tile_mail/info.json'
    tm_base = JSON.parse(File.read(tm))
    File.write(tm, tm_base.merge('kind'=>'site-only').to_json)
    run('./g41.sh kits validate tile_mail',env:{'G41_CI'=>'1'},match:/site-only 但没有 site/)
    File.write(tm, tm_base.merge('kind'=>'inject').to_json)
    run('./g41.sh kits validate tile_mail',env:{'G41_CI'=>'1'},match:/kind=inject 需要/)
    File.write(tm, tm_base.to_json)
    puts '✔ 声明校验：persist/local.to/site-only/inject 缺项在 validate 阶段拒绝'
    tl = 'kits/link_7zip/link.json'
    tl_base = JSON.parse(File.read(tl))
    File.write(tl, tl_base.merge('short'=>'/vscode').to_json)
    run('./g41.sh kits validate link_7zip',env:{'G41_CI'=>'1'},match:/短链接 \/vscode 重复/)
    File.write(tl, tl_base.to_json)
    tf = 'kits/tile_friends/tile.json'
    tf_base = JSON.parse(File.read(tf))
    File.write(tf, tf_base.merge('label'=>'no_such_tile_label').to_json)
    run('./g41.sh kits validate tile_friends',env:{'G41_CI'=>'1'},match:/缺少 zh 文案键 no_such_tile_label/)
    File.write(tf, tf_base.merge('items'=>[{'icon'=>'🌫','label'=>'friend_shiogiri','href'=>'https://shiogiri.com','bogus'=>1}]).to_json)
    run('./g41.sh kits validate tile_friends',env:{'G41_CI'=>'1'},match:/含未知字段 bogus/)
    File.write(tf, tf_base.to_json)
    ei = 'kits/tile_friends/i18n/en.json'
    ei_raw = File.read(ei)
    ei_base = JSON.parse(ei_raw)
    ei_base.delete('friend_shiogiri')
    File.write(ei, ei_base.to_json)
    run('./g41.sh kits validate tile_friends',env:{'G41_CI'=>'1'},match:/i18n en 与 zh 键集不一致/)
    File.write(ei, ei_raw)
    ti = 'kits/tile_friends/i18n/zh.json'
    ti_raw = File.read(ti)
    ti_base = JSON.parse(ti_raw)
    File.write(ti, ti_base.merge('friend_shiogiri'=>'Hexo').to_json)
    run('./g41.sh kits validate tile_friends',env:{'G41_CI'=>'1'},match:/过时标记「Hexo/)
    File.write(ti, ti_raw)
    File.write(tf, tf_base.to_json)
    puts '✔ 内容校验：tile 结构/文案键/i18n 三语一致/短链接唯一/过时标记'
    FileUtils.mkdir_p('state/disabled'); FileUtils.touch('state/disabled/hako')
    FileUtils.mkdir_p('.fb'); File.write('.fb/data','current')
    FileUtils.mkdir_p('kits/hako/.persist/snapshot.old'); File.write('kits/hako/.persist/snapshot.old/data','old')
    FileUtils.mkdir_p('kits/hako/.persist/snapshot.new'); File.write('kits/hako/.persist/snapshot.new/data','new')
    File.utime(Time.now-100, Time.now-100, 'kits/hako/.persist/snapshot.old')
    run('./g41.sh kits persist list hako',ok:true,match:/snapshot\.new/)
    run('./g41.sh kits persist prune hako --keep 1 --dry-run',ok:true,match:/将删除 1 个/)
    abort unless File.exist?('kits/hako/.persist/snapshot.old')
    run('./g41.sh kits persist prune hako --keep 1',ok:true)
    abort if File.exist?('kits/hako/.persist/snapshot.old') || !File.exist?('kits/hako/.persist/snapshot.new')
    run('./g41.sh kits persist restore hako snapshot.new --dry-run',ok:true,match:/dry-run/)
    abort unless File.read('.fb/data')=='current'
    run('./g41.sh kits persist restore hako snapshot.new',ok:true)
    abort unless File.read('.fb/data')=='new' && Dir['kits/hako/.persist/snapshot.pre-restore-*'].size == 1
    FileUtils.rm_f('state/disabled/hako')
    puts '✔ persist 管理：list / prune --keep --dry-run / restore（禁用前置 + 备份旧目录）'
    f = 'kits/tile_flake/info.json'
    File.write(f,JSON.parse(File.read(f)).merge('requires'=>['tile_flake']).to_json)
    run('./g41.sh kits validate tile_flake',match:/依赖环/)
    File.write(f,'{')
    run('./g41.sh kits upgrade tile_flake --to 1 --no-apply')
    abort unless File.read(f)=='{'
  end
end
