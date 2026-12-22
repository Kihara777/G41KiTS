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
    (files + %w[g41.sh develop/reconcile.mjs develop/module-plan.mjs develop/modules-data.mjs]).each do |file|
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
      if [ -z "$NO_IMAGES" ]; then echo docker.io/g41k3s/reconciler:local; fi
    SH
    File.write('bin/kubectl', <<~'MOCK')
      #!/usr/bin/env ruby
      require 'json'
      require 'yaml'
      def log(s) = File.open('writes','a'){|f| f.puts s}
      if ARGV.include?('--dry-run=client')
        f = ARGV[ARGV.index('-f')+1]
        docs = YAML.load_stream(f == '-' ? STDIN.read : File.read(f)).compact
        if ARGV.any?{|a| a.start_with?('jsonpath=')}
          docs.each{|o| puts [o['kind'],o.dig('metadata','namespace'),o.dig('metadata','name')].join('/')}
        else
          docs.each{|o| puts JSON.generate(o)}
        end
      elsif ARGV[0]=='rollout'
        exit 1 if ENV['NOT_READY']
      elsif ARGV[0] == 'create'
        job = JSON.parse(STDIN.read).dig('spec','template','spec','containers',0)
        node, file, *args = job.fetch('command')
        abort unless file == '/opt/g41/develop/reconcile.mjs'
        log "Job #{args.join(' ')}"
        exec(job['env'].to_h{|e| [e['name'],e['value']]}, node, 'develop/reconcile.mjs', *args)
      elsif ARGV[0] == 'apply'
        YAML.load_stream(STDIN.read).compact.each do |obj|
          log "#{obj['kind']} #{obj.dig('metadata','name')}"
          puts JSON.generate(metadata:{generation:7}) if obj['kind']=='Module'
        end
      elsif ARGV[0] == 'get' && ARGV[1]=='job'
        puts '{"status":{"active":1}}' if ENV['ACTIVE']
      elsif ARGV[0] == 'get' && ARGV[1]=='deployments'
        n = ENV['NOT_READY'] ? 0 : 1
        puts JSON.generate(items:[{metadata:{name:'ajar',generation:2},spec:{replicas:1},status:{observedGeneration:2,updatedReplicas:1,readyReplicas:n,availableReplicas:n}}])
      elsif ARGV[0]=='get'
        puts JSON.generate(items:[{metadata:{name:'neighbor',labels:{'app.kubernetes.io/managed-by'=>'kits-reconciler'}}}])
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
      output, status = Open3.capture2e(env, *cmd.split)
      actual = File.readlines('writes',chomp:true)
      abort "#{cmd} exit=#{status.exitstatus} writes=#{actual}\n#{output}" unless status.success? == ok && actual == writes && (!match || output.match?(match))
      puts "✔ #{cmd} #{env.keys.join} → #{status.exitstatus}，写入 #{actual.size}"
    end
    one = ['Job --apply --only ajar','Deployment ajar','Service ajar','Module ajar','patch ajar Ready 7']
    run('./g41.sh kits deploy ajar',ok:true,writes:one)
    run('./g41.sh kits deploy ajar',env:{'FAIL_WAIT'=>'1'},writes:one,match:/logs ok/)
    run('./g41.sh kits deploy ajar',env:{'NOT_READY'=>'1'},writes:one.map{|l| l.sub('Ready','Degraded')})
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
    File.write('kits/ajar/k3s/foreign.yaml',File.read('kits/tracker/k3s/service.yaml'))
    run('node develop/reconcile.mjs --apply --only ajar',match:/清单不属于/)
  end
end
