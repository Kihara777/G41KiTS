// 两页共用；线上 CSP 只允许同源外部脚本。指标是采样，模块是部署时生成的快照。
(() => {
  const byId = id => document.getElementById(id);
  const rows = byId('rows');
  const summary = byId('meta') || byId('g41-module-summary');
  const preview = byId('g41-metrics');
  const loadingPreview = byId('g41-loading-preview');
  const body = byId('g41-metrics-body');
  const dialog = byId('g41-metrics-modal');
  const langSelect = byId('lang-select');
  const phases = new Set(['Pending', 'Ready', 'MissingLocal', 'Degraded', 'Disabled']); // k3s/crd/module.yaml
  const LANGS = ['ja', 'zh', 'en'];
  const ZH = {
    metrics_title: '系统指标', metrics_refresh: '刷新', metrics_close: '关闭',
    metrics_loading: '读取系统指标中…', metrics_failed_open: '系统指标读取失败 · 打开重试',
    metrics_failed: '系统指标读取失败：{err}，请刷新重试。',
    metrics_preview: '系统指标 › 负载 {load} · 内存已用 {mem} · 根盘可用 {disk} · 运行 {up}',
    metrics_modules_link: '查看模块快照', metrics_samples: '采样时间',
    metrics_load: '负载（1/5/15 分）', metrics_cpu: 'CPU 使用率', metrics_cpu_value: '{usage}% · {cores} 核',
    metrics_mem: '内存已用', metrics_mem_available: '可用 {value}', metrics_swap: '交换空间', metrics_swap_none: '未配置',
    metrics_disk: 'API 根盘可用', metrics_net: '网络累计', metrics_net_value: '↓ {rx} · ↑ {tx}',
    metrics_redis: 'Redis', metrics_redis_value: '{keys} 键 · {mem}', metrics_api_uptime: 'API 运行时间',
    metrics_api_rss: 'API 进程内存', metrics_invalid: '指标数据无效', metrics_err_time: '缺少有效的采样时间',
    duration_dh: '{d}天 {h}时 {m}分', value_unknown: '未知', nav_modules: '模块',
    nav_loading: '加载', loading_preview: '加载界面', loading_back: '返回',
    modules_title: '模块状态', modules_back: '返回首页', modules_refresh: '重新读取快照',
    modules_snapshot: '模块快照 {time} · 共 {total} 个 · {status}。不代表实时 Pod 健康。',
    modules_status_unreadable: '集群读取未确认，阶段未知；本地禁用 {disabled} 个',
    modules_status_known: '已知 CR 阶段 {known} 个，其中 Ready {ready} 个；无 CR {nocr} 个；未知 {unknown} 个；本地禁用 {disabled} 个',
    modules_status_none: '无已知 CR 阶段；本地禁用 {disabled} 个', modules_row_nocr: '无 CR（核心）', modules_row_unknown: '未知',
    modules_loading: '读取模块快照中…', modules_failed: '模块快照读取失败：{err}，请重试。', modules_invalid: '模块列表无效',
    th_module: '模块', th_state: '本地状态', th_phase: 'CR 阶段', th_meta: '声明类型、版本和 Pod',
    modules_row_disabled: '已禁用', modules_row_enabled: '启用', lang_label: '语言',
  };
  let lang = 'zh', T = {...ZH};

  function detectLang() {
    try {
      const saved = localStorage.getItem('g41-lang');
      if (LANGS.includes(saved)) return saved;
    } catch (e) {}
    const n = (navigator.language || '').toLowerCase();
    return n.startsWith('ja') ? 'ja' : n.startsWith('zh') ? 'zh' : 'en';
  }
  function fmt(s, vars) { return String(s).replace(/\{(\w+)\}/g, (m, k) => vars[k] !== undefined ? vars[k] : m); }

  async function read(url) {
    const r = await fetch(url, {cache: 'no-store', signal: AbortSignal.timeout(8000)});
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (typeof data?.generatedAt !== 'string' || !Number.isFinite(Date.parse(data.generatedAt)))
      throw Error(T.metrics_err_time);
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

  function applyStatic() {
    document.documentElement.lang = lang;
    const setText = (id, text) => { const el = byId(id); if (el) el.textContent = text; };
    setText('g41-metrics-heading', T.metrics_title);
    setText('g41-metrics-refresh', T.metrics_refresh);
    setText('g41-metrics-close', T.metrics_close);
    setText('g41-modules-link', T.metrics_modules_link);
    const nav = document.querySelector('a.h-btn[href="/modules.html"]');
    if (nav) { nav.textContent = T.nav_modules; nav.title = T.nav_modules; nav.setAttribute('aria-label', T.nav_modules); }
    if (loadingPreview) {
      loadingPreview.textContent = T.nav_loading;
      loadingPreview.title = T.loading_preview;
      loadingPreview.setAttribute('aria-label', T.loading_preview);
    }
    const loadBack = byId('g41-loading-back');
    if (loadBack) loadBack.textContent = T.loading_back;
    if (preview) preview.setAttribute('lang', lang);
    if (dialog) dialog.setAttribute('lang', lang);
    setText('mods-title', T.modules_title);
    setText('mods-back', T.modules_back);
    if (rows) { setText('refresh', T.modules_refresh); document.title = T.modules_title; }
    const ths = {'th-module': 'th_module', 'th-state': 'th_state', 'th-phase': 'th_phase', 'th-meta': 'th_meta'};
    Object.entries(ths).forEach(([id, key]) => setText(id, T[key]));
    if (langSelect) { langSelect.value = lang; langSelect.setAttribute('aria-label', T.lang_label); }
  }

  async function loadI18n() {
    const want = lang;
    try {
      const i18nUrl = '/data/' + 'i18n_' + want;
      const r = await fetch(i18nUrl, {cache: 'no-store', signal: AbortSignal.timeout(8000)});
      if (!r.ok) throw Error('HTTP ' + r.status);
      const data = await r.json();
      if (want !== lang) return false;
      T = Object.assign({}, ZH, data && data.ui && typeof data.ui === 'object' ? data.ui : {});
    } catch (e) {
      if (want !== lang) return false;
      T = {...ZH};
    }
    applyStatic();
    return true;
  }

  // 连续刷新时以最后一次为准。两种请求独立失败，不遮掉另一侧的结果。
  let moduleRequest = 0;
  async function loadModules() {
    if (!summary) return;
    const request = ++moduleRequest;
    summary.textContent = T.modules_loading;
    if (rows) { rows.replaceChildren(); rows.closest('table').hidden = true; }
    try {
      const {generatedAt, clusterReadable, modules} = await read('/data/home/modules');
      if (request !== moduleRequest) return;
      if (!Array.isArray(modules) || modules.some(m => typeof m?.name !== 'string' || !m.name.trim()))
        throw Error(T.modules_invalid);
      const readable = clusterReadable === true;
      let known = 0, ready = 0, noCr = 0, disabled = 0;
      for (const m of modules) {
        const phase = readable && phases.has(m.phase) ? m.phase : '';
        const core = readable && !phase && m.kind === 'core';
        const isDisabled = m.state === 'disabled';
        if (phase) known++;
        if (phase === 'Ready') ready++;
        if (core) noCr++;
        if (isDisabled) disabled++;
        if (rows) {
          const row = rows.insertRow();
          const th = document.createElement('th');
          th.scope = 'row';
          th.textContent = m.name;
          row.append(th);
          const stateCell = row.insertCell();
          stateCell.textContent = isDisabled ? T.modules_row_disabled : T.modules_row_enabled;
          if (isDisabled) stateCell.className = 'Disabled';
          const phaseCell = row.insertCell();
          phaseCell.textContent = phase || (core ? T.modules_row_nocr : T.modules_row_unknown);
          if (phase) phaseCell.className = phase;
          row.insertCell().textContent = [m.kind || '—', m.version, m.pod && `Pod: ${m.pod}`,
            Array.isArray(m.dependents) && m.dependents.length && `Dependents: ${m.dependents.join(', ')}`,
            Array.isArray(m.missingLocal) && m.missingLocal.length && `Missing: ${m.missingLocal.join(', ')}`,
            m.lastLifecycle && `Last: ${m.lastLifecycle.op} ${m.lastLifecycle.status}`,
            typeof m.message === 'string' && m.message].filter(Boolean).join(' · ');
        }
      }
      const unknown = modules.length - known - noCr;
      const vars = {known, ready, nocr: noCr, unknown, disabled};
      const status = !readable ? fmt(T.modules_status_unreadable, vars) : !known && !noCr ? fmt(T.modules_status_none, vars) :
        fmt(T.modules_status_known, vars);
      summary.textContent = fmt(T.modules_snapshot, {time: generatedAt, total: modules.length, status});
      if (rows) rows.closest('table').hidden = modules.length === 0;
    } catch (e) {
      if (request === moduleRequest) summary.textContent = fmt(T.modules_failed, {err: e.message});
    }
  }

  const valid = n => Number.isFinite(n) && n >= 0;
  const gib = n => (n / 2 ** 30).toFixed(2) + ' GiB';
  function bytes(n) {
    if (!valid(n)) return T.value_unknown;
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let i = 0, v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (i === 0 ? Math.round(v) : v.toFixed(2)) + ' ' + units[i];
  }
  function duration(s) {
    if (!valid(s)) return T.value_unknown;
    return fmt(T.duration_dh, {d: Math.floor(s / 86400), h: Math.floor(s % 86400 / 3600), m: Math.floor(s % 3600 / 60)});
  }
  function capacity(value, total) {
    if (!valid(value) || !valid(total) || !total || value > total) return [T.value_unknown, T.value_unknown];
    const percent = Math.round(100 * value / total) + '%';
    return [percent, `${gib(value)} / ${gib(total)} (${percent})`];
  }

  let metricRequest = 0;
  async function loadMetrics() {
    if (!preview || !body) return;
    const request = ++metricRequest;
    preview.textContent = T.metrics_loading;
    try {
      const m = await read('/data/metrics');
      if (request !== metricRequest) return;
      if (![m.load1, m.load5, m.load15, m.uptimeSec].every(valid)) throw Error(T.metrics_invalid);
      const loads = [m.load1, m.load5, m.load15].map(n => n.toFixed(2));
      const mem = capacity(m.memUsed, m.memTotal);
      // statfs('/') 的 bavail 是 API 进程所见的可用空间，不能当作宿主机已用。
      const disk = capacity(m.diskFree, m.diskTotal);
      const up = duration(m.uptimeSec);
      const cpu = valid(m.cpuCount) && m.cpuCount > 0 ?
        fmt(T.metrics_cpu_value, {usage: valid(m.cpuUsage) ? m.cpuUsage.toFixed(1) : T.value_unknown, cores: m.cpuCount}) : T.value_unknown;
      const swap = valid(m.swapTotal) && m.swapTotal > 0 ? capacity(m.swapUsed, m.swapTotal)[1] : T.metrics_swap_none;
      const net = valid(m.netRxBytes) && valid(m.netTxBytes) ?
        fmt(T.metrics_net_value, {rx: bytes(m.netRxBytes), tx: bytes(m.netTxBytes)}) : T.value_unknown;
      const redis = valid(m.redisDbsize) || valid(m.redisUsedMemory) ?
        fmt(T.metrics_redis_value, {keys: valid(m.redisDbsize) ? m.redisDbsize : '—', mem: valid(m.redisUsedMemory) ? bytes(m.redisUsedMemory) : T.value_unknown}) : T.value_unknown;
      preview.textContent = fmt(T.metrics_preview, {load: loads[0], mem: mem[0], disk: disk[0], up});
      const table = document.createElement('table');
      addRow(table, T.metrics_load, loads.join(' / '));
      addRow(table, T.metrics_cpu, cpu);
      addRow(table, T.metrics_mem, mem[1]);
      addRow(table, T.metrics_swap, swap);
      addRow(table, T.metrics_disk, disk[1]);
      addRow(table, T.metrics_net, net);
      addRow(table, T.metrics_redis, redis);
      addRow(table, T.metrics_api_uptime, valid(m.apiUptimeSec) ? duration(m.apiUptimeSec) : T.value_unknown);
      addRow(table, T.metrics_api_rss, valid(m.apiRssBytes) ? bytes(m.apiRssBytes) : T.value_unknown);
      addRow(table, T.metrics_samples, m.generatedAt);
      body.replaceChildren(table);
    } catch (e) {
      if (request !== metricRequest) return;
      preview.textContent = T.metrics_failed_open;
      body.textContent = fmt(T.metrics_failed, {err: e.message});
    }
  }

  function refresh() {
    if (rows) { loadModules(); return; }
    loadMetrics();
    if (dialog && dialog.open) loadModules();
  }

  let previewKey = null;
  function closeLoadingPreview() {
    const layer = byId('g41-loading');
    if (!layer || !layer.classList.contains('is-preview')) return;
    layer.remove();
    const app = byId('g41-app');
    if (app) app.inert = false;
    if (previewKey) { document.removeEventListener('keydown', previewKey); previewKey = null; }
    if (loadingPreview) loadingPreview.focus();
  }
  function showLoadingPreview() {
    const old = byId('g41-loading');
    if (old) old.remove();
    const layer = document.createElement('div');
    layer.id = 'g41-loading';
    layer.className = 'is-preview';
    const status = document.createElement('div');
    status.className = 'g41-load-status';
    status.setAttribute('role', 'status');
    const ring = document.createElement('div');
    ring.className = 'g41-ring';
    ring.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i++) ring.appendChild(document.createElement('i'));
    const txt = document.createElement('p');
    txt.className = 'g41-load-txt';
    txt.textContent = '読み込み中 / Loading';
    status.append(ring, txt);
    const back = document.createElement('button');
    back.type = 'button';
    back.id = 'g41-loading-back';
    back.className = 'g41-load-back';
    back.textContent = T.loading_back;
    back.addEventListener('click', closeLoadingPreview);
    layer.append(status, back);
    document.body.appendChild(layer);
    const app = byId('g41-app');
    if (app) app.inert = true;
    previewKey = e => { if (e.key === 'Escape') { e.preventDefault(); closeLoadingPreview(); } };
    document.addEventListener('keydown', previewKey);
    back.focus();
  }

  async function setLang(next) {
    if (!LANGS.includes(next)) return;
    if (next === lang) { if (langSelect) langSelect.value = lang; return; }
    lang = next;
    try { localStorage.setItem('g41-lang', lang); } catch (e) {}
    if (langSelect) langSelect.value = lang;
    await loadI18n();
    refresh();
  }
  window.addEventListener('g41:lang', event => { if (LANGS.includes(event?.detail)) setLang(event.detail); });
  if (langSelect) langSelect.onchange = () => setLang(langSelect.value);

  (async () => {
    lang = detectLang();
    if (langSelect) langSelect.value = lang;
    await loadI18n();
    if (rows) {
      byId('refresh').disabled = false;
      byId('refresh').onclick = loadModules;
      loadModules();
      return;
    }
    if (!preview) return;
    preview.disabled = false;
    preview.onclick = () => { if (dialog) { dialog.showModal(); refresh(); } };
    if (loadingPreview) { loadingPreview.disabled = false; loadingPreview.onclick = showLoadingPreview; }
    byId('g41-metrics-refresh').onclick = refresh;
    byId('g41-metrics-close').onclick = () => dialog.close();
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
    dialog.onclose = () => preview.focus();
    loadMetrics();
  })();
})();
