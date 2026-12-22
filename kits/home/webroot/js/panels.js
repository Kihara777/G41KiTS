// 两页共用；线上 CSP 只允许同源外部脚本。指标是采样，模块是部署时生成的快照。
(() => {
  const byId = id => document.getElementById(id);
  const rows = byId('rows');
  const summary = byId('meta') || byId('g41-module-summary');
  const preview = byId('g41-metrics');
  const body = byId('g41-metrics-body');
  const dialog = byId('g41-metrics-modal');
  const phases = new Set(['Pending', 'Ready', 'MissingLocal', 'Degraded', 'Disabled']); // k3s/crd/module.yaml

  async function read(url) {
    const r = await fetch(url, {cache: 'no-store', signal: AbortSignal.timeout(8000)});
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (typeof data?.generatedAt !== 'string' || !Number.isFinite(Date.parse(data.generatedAt)))
      throw Error('缺少有效的采样时间');
    return data;
  }

  function addRow(table, label, value) {
    const row = table.insertRow();
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = label;
    row.append(th);
    row.insertCell().textContent = value;
    return row;
  }

  // 连续刷新时以最后一次为准。两种请求独立失败，不遮掉另一侧的结果。
  let moduleRequest = 0;
  async function loadModules() {
    const request = ++moduleRequest;
    summary.textContent = '读取模块快照中…';
    if (rows) {
      rows.replaceChildren();
      rows.closest('table').hidden = true;
    }
    try {
      const {generatedAt, clusterReadable, modules} = await read('/data/home/modules');
      if (request !== moduleRequest) return;
      if (!Array.isArray(modules) || modules.some(m => typeof m?.name !== 'string' || !m.name.trim()))
        throw Error('模块列表无效');
      const readable = clusterReadable === true;
      let known = 0, ready = 0;
      for (const m of modules) {
        const phase = readable && phases.has(m.phase) ? m.phase : '';
        if (phase) known++;
        if (phase === 'Ready') ready++;
        if (rows) {
          const row = addRow(rows, m.name, phase || '未知');
          if (phase) row.cells[1].className = phase;
          row.insertCell().textContent = [m.kind || '—', m.version, m.pod && `Pod: ${m.pod}`].filter(Boolean).join(' · ');
        }
      }
      const status = !readable ? '集群读取未确认，阶段未知' : !known ? '无已知 CR 阶段' :
        `已知 CR 阶段 ${known} 个，其中 Ready ${ready} 个；未知 ${modules.length-known} 个`;
      summary.textContent = `模块快照 ${generatedAt} · 共 ${modules.length} 个 · ${status}。不代表实时 Pod 健康。`;
      if (rows) rows.closest('table').hidden = modules.length === 0;
    } catch (e) {
      if (request === moduleRequest) summary.textContent = `模块快照读取失败：${e.message}，请重试。`;
    }
  }

  if (rows) {
    byId('refresh').disabled = false;
    byId('refresh').onclick = loadModules;
    loadModules();
    return;
  }

  const valid = n => Number.isFinite(n) && n >= 0;
  const gib = n => (n / 2 ** 30).toFixed(2) + ' GiB';
  function capacity(value, total) {
    if (!valid(value) || !valid(total) || !total || value > total) return ['未知', '未知'];
    const percent = Math.round(100 * value / total) + '%';
    return [percent, `${gib(value)} / ${gib(total)} (${percent})`];
  }
  let metricRequest = 0;
  async function loadMetrics() {
    const request = ++metricRequest;
    body.textContent = preview.textContent = '读取系统指标中…';
    try {
      const m = await read('/data/metrics');
      if (request !== metricRequest) return;
      if (![m.load1, m.load5, m.load15, m.uptimeSec].every(valid)) throw Error('指标数据无效');
      const loads = [m.load1, m.load5, m.load15].map(n => n.toFixed(2));
      const mem = capacity(m.memUsed, m.memTotal);
      // statfs('/') 的 bavail 是 API 进程所见的可用空间，不能当作宿主机已用。
      const disk = capacity(m.diskFree, m.diskTotal);
      const s = m.uptimeSec;
      const up = `${Math.floor(s/86400)}天 ${Math.floor(s%86400/3600)}时 ${Math.floor(s%3600/60)}分`;
      preview.textContent = `系统指标 › 负载 ${loads[0]} · 内存已用 ${mem[0]} · 根盘可用 ${disk[0]} · 运行 ${up}`;
      const table = document.createElement('table');
      addRow(table, '负载（1/5/15 分）', loads.join(' / '));
      addRow(table, '内存已用', mem[1]);
      addRow(table, 'API 根盘可用', disk[1]);
      addRow(table, '运行时间', up);
      addRow(table, '采样时间', m.generatedAt);
      body.replaceChildren(table);
    } catch (e) {
      if (request !== metricRequest) return;
      preview.textContent = '系统指标读取失败 · 打开重试';
      body.textContent = `系统指标读取失败：${e.message}，请刷新重试。`;
    }
  }
  function refresh() { loadMetrics(); loadModules(); }
  preview.disabled = false;
  preview.onclick = () => { dialog.showModal(); refresh(); };
  byId('g41-metrics-refresh').onclick = refresh;
  byId('g41-metrics-close').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  dialog.onclose = () => preview.focus();
  loadMetrics();
})();
