(function () {
  'use strict';
  const MODULE = '/data/adb/modules/easytier_magisk';
  const CLI = MODULE + '/easytier-cli';
  const $ = id => document.getElementById(id);
  const bridge = typeof ksu !== 'undefined' && typeof ksu.exec === 'function';
  let busy = false;
  let timer = null;
  let latest = { node: null, peers: [], status: {} };

  let callbackSeq = 0;
  function run(cmd) {
    if (!bridge) return Promise.resolve({ errno: -1, stdout: '', stderr: 'no bridge' });
    return new Promise(resolve => {
      const name = '__et_webui_cb_' + (++callbackSeq);
      let settled = false;
      const finish = result => {
        if (settled) return;
        settled = true;
        try { delete window[name]; } catch (e) { window[name] = undefined; }
        resolve(result);
      };
      window[name] = (errno, stdout, stderr) => finish({ errno: Number(errno), stdout: String(stdout == null ? '' : stdout), stderr: String(stderr == null ? '' : stderr) });
      try { ksu.exec(cmd, name); } catch (e) { finish({ errno: -1, stdout: '', stderr: String(e) }); }
    });
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function dash(v) { return v === undefined || v === null || v === '' ? '—' : String(v); }
  function parseJson(text, fallback) {
    if (!text) return fallback;
    try { return JSON.parse(text); } catch (e) { return fallback; }
  }
  function redact(text) {
    return String(text || '')
      .replace(/etk_[A-Za-z0-9_-]+/g, 'etk_••••••••')
      .replace(/(network_secret\s*=\s*)["'][^"']*["']/gi, '$1"••••••••"')
      .replace(/(local_private_key\s*=\s*)["'][^"']*["']/gi, '$1"••••••••"')
      .replace(/((?:password|secret|token)\s*[:=]\s*)[^\s"']+/gi, '$1••••••••');
  }
  async function readStatus() {
    const result = await run(
      "M=" + MODULE + "; " +
      "P=$(/system/bin/pidof easytier-core 2>/dev/null); echo RUN=${P:-0}; " +
      "echo ENABLED=$([ -f $M/disable ] && echo 0 || echo 1); " +
      "echo MODE=$([ -f $M/config/command_args ] && echo command_args || echo config.toml); " +
      "echo HOTSPOT=$([ -f $M/enable_IP_rule ] && echo 1 || echo 0); " +
      "echo DESC=$(grep '^description=' $M/module.prop | cut -d= -f2-); " +
      "echo VERSION=$(grep '^version=' $M/module.prop | cut -d= -f2-)"
    );
    const status = {};
    result.stdout.trim().split('\n').forEach(line => {
      const at = line.indexOf('=');
      if (at > 0) status[line.slice(0, at)] = line.slice(at + 1).trim();
    });
    return status;
  }
  function renderStatus(status, node, peers) {
    const running = status.RUN === '' || Number(status.RUN) > 0;
    const enabled = status.ENABLED !== '0';
    const pill = $('statusPill');
    pill.textContent = running ? '运行中' : enabled ? '正在启动' : '模块已停用';
    pill.className = 'pill ' + (running ? 'ok' : enabled ? 'warn' : 'down');
    $('modeBadge').textContent = status.MODE || '—';
    $('moduleVersion').textContent = dash(status.VERSION);
    $('coreState').textContent = running ? '运行中' : enabled ? '未运行' : '已停用';
    $('coreDetail').textContent = running ? 'PID ' + status.RUN + ' · 模块已启用' : '模块状态 ' + (enabled ? '已启用' : '已停用');
    const host = node && node.hostname ? node.hostname : '等待节点信息…';
    $('hostname').textContent = host;
    const id = node && (node.peer_id || node.peer_id_str);
    const cfgName = networkName(node);
    $('networkName').textContent = dash(cfgName || (id ? 'Peer ' + id : 'EasyTier'));
    $('virtualIp').textContent = node ? dash(node.ipv4_addr || (node.ipv4 ? node.ipv4 : '')) : '—';
    const localPeer = peers.find(p => String(p.cost || '').toLowerCase() === 'local');
    $('natType').textContent = (localPeer && localPeer.nat_type) || (node && node.stun_info ? normalizeNat(node.stun_info.udp_nat_type) : '—');
    const pub = node && node.stun_info && node.stun_info.public_ip;
    $('publicIp').textContent = Array.isArray(pub) ? pub.join(' · ') : dash(pub);
    $('coreVersion').textContent = node && node.version ? 'easytier-core ' + node.version : '—';
    $('peerCount').textContent = peers.length ? String(peers.length) : '0';
    const direct = peers.filter(p => p && p.hostname !== (node && node.hostname) && String(p.cost || '').toLowerCase() !== 'local').length;
    $('directCount').textContent = direct + ' 个远端节点已连接';
  }
  function networkName(node) {
    if (!node || typeof node.config !== 'string') return '';
    const match = node.config.match(/\[network_identity\][\s\S]*?network_name\s*=\s*"([^"]+)"/);
    return match ? match[1] : '';
  }
  function normalizeNat(value) {
    if (value === undefined || value === null) return '—';
    if (typeof value === 'string') {
      if (/^\d+$/.test(value)) return natNames[Number(value)] || value;
      return value.replace(/([a-z])([A-Z])/g, '$1 $2');
    }
    return natNames[Number(value)] || String(value);
  }
  const natNames = { 0:'Unknown', 1:'Open Internet', 2:'No PAT', 3:'Full Cone', 4:'Restricted', 5:'Port Restricted', 6:'Symmetric' };
  function renderPeers(peers, node) {
    const body = $('nodesBody');
    if (!peers.length) {
      body.innerHTML = '<tr><td colspan="8" class="empty">暂无节点数据</td></tr>';
      $('nodesHint').textContent = 'easytier-cli peer 未返回节点';
      return;
    }
    $('nodesHint').textContent = peers.length + ' 条节点记录 · 延迟 / 丢包率 / 路由 / NAT';
    body.innerHTML = peers.map(p => {
      const local = String(p.cost || '').toLowerCase() === 'local';
      const loss = String(p.loss_rate || '—');
      const lossNum = parseFloat(loss);
      const lossCls = loss === '—' || loss === '-' ? '' : lossNum >= 5 ? ' err' : lossNum > 0 ? ' warn' : ' ok';
      const latency = p.lat_ms && p.lat_ms !== '-' ? p.lat_ms + ' ms' : '—';
      const cost = dash(p.cost);
      const costCls = /p2p|direct|relay/i.test(cost) ? ' ok' : '';
      return '<tr>' +
        '<td class="name">' + (local ? '<span style="color:var(--accent)">● </span>' : '') + esc(dash(p.hostname)) + '</td>' +
        '<td class="ip">' + esc(dash(p.ipv4 ? p.ipv4 + (p.cidr && p.cidr.indexOf('/') >= 0 ? p.cidr.slice(p.cidr.indexOf('/')) : '') : p.cidr)) + '</td>' +
        '<td><span class="tag ' + costCls + '">' + esc(cost) + '</span></td>' +
        '<td>' + esc(latency) + '</td>' +
        '<td><span class="tag' + lossCls + '">' + esc(loss === '-' ? '—' : loss) + '</span></td>' +
        '<td class="mono">' + esc(dash(p.tunnel_proto)) + '</td>' +
        '<td>' + esc(dash(p.nat_type)) + '</td>' +
        '<td class="mono" style="color:var(--muted)">' + esc(dash(p.version)) + '</td></tr>';
    }).join('');
  }
  function renderDetails(node, status, peers) {
    const rows = [
      ['主机名', node.hostname], ['Peer ID', node.peer_id], ['实例 ID', node.inst_id],
      ['虚拟 IPv4', node.ipv4_addr], ['核心版本', node.version],
      ['运行模式', status.MODE], ['模块版本', status.VERSION], ['热点转发', status.HOTSPOT === '1' ? '已激活' : '已禁用'],
      ['监听地址', Array.isArray(node.listeners) ? node.listeners.join('\n') : node.listeners],
      ['代理网段', Array.isArray(node.proxy_cidrs) && node.proxy_cidrs.length ? node.proxy_cidrs.join(', ') : '—'],
      ['模块描述', status.DESC], ['节点数', String(peers.length)]
    ];
    $('detailsGrid').innerHTML = rows.map(r => '<div class="detail"><div class="k">' + esc(r[0]) + '</div><div class="v">' + esc(dash(r[1])) + '</div></div>').join('');
  }
  const codec = window.ETCodec;
  const editor = { loaded:false, mode:null, raw:'', model:null, baseline:'', dirty:false, working:false };
  const b64 = text => {
    const bytes = new TextEncoder().encode(text); let binary = '';
    for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
    return btoa(binary);
  };
  function field(k, label, type, value) {
    return '<label class="field"><span>' + esc(label) + '</span><input data-key="' + k + '" type="' + (type || 'text') + '" value="' + esc(value == null ? '' : value) + '" autocomplete="off" spellcheck="false"></label>';
  }
  function toggle(k, label, value) {
    return '<label class="check"><input data-key="' + k + '" type="checkbox"' + (value ? ' checked' : '') + '><span>' + esc(label) + '</span></label>';
  }
  function lines(k, label, value) {
    return '<label class="field wide"><span>' + esc(label) + ' · 每行一项</span><textarea data-key="' + k + '" data-list="1" rows="3">' + esc((value || []).join('\n')) + '</textarea></label>';
  }
  function section(title, body) { return '<div class="card form-section"><h3>' + esc(title) + '</h3><div class="fields">' + body + '</div></div>'; }
  function renderEditor() {
    const m = editor.model, args = editor.mode === 'command_args';
    $('configHint').textContent = '当前生效：' + editor.mode + ' · 编辑后点保存并重启核心';
    $('modeSwitchBtn').textContent = args ? '切换到 config.toml 启动' : '切回 command_args 启动';
    if (args) {
      $('configForm').innerHTML =
        section('配置服务器', field('configServer','配置服务器地址','password',m.configServer) + field('machineId','Machine ID','text',m.machineId)) +
        section('基础网络', field('hostname','主机名','text',m.hostname) + field('instanceName','实例名称','text',m.instanceName) + field('networkName','网络名称','text',m.networkName) + field('networkSecret','网络密钥','password',m.networkSecret) + field('ipv4','虚拟 IPv4','text',m.ipv4) + field('ipv6','虚拟 IPv6','text',m.ipv6) + field('defaultProtocol','默认协议','text',m.defaultProtocol) + field('mtu','MTU','text',m.mtu) + toggle('dhcp','自动分配地址 DHCP',m.dhcp)) +
        section('连接与监听', lines('peers','初始 Peers',m.peers) + lines('listeners','监听器 Listeners',m.listeners) + lines('mappedListeners','映射监听器',m.mappedListeners) + lines('proxyNetworks','代理网段',m.proxyNetworks) + lines('exitNodes','出口节点',m.exitNodes) + toggle('enableExitNode','允许作为出口节点',m.enableExitNode) + toggle('noListener','不开启任何监听',m.noListener)) +
        section('协议与安全', toggle('latencyFirst','延迟优先',m.latencyFirst) + toggle('disableEncryption','禁用加密',m.disableEncryption) + field('encryptionAlgorithm','加密算法','text',m.encryptionAlgorithm) + field('compression','压缩算法','text',m.compression) + toggle('p2pOnly','仅允许 P2P 节点',m.p2pOnly) + toggle('lazyP2p','按需建立 P2P',m.lazyP2p) + toggle('disableP2p','禁用自动 P2P',m.disableP2p) + toggle('disableUpnp','禁用 UPnP',m.disableUpnp) + toggle('relayAllPeerRpc','中继所有节点 RPC',m.relayAllPeerRpc) + toggle('disableIpv6','禁用 IPv6',m.disableIpv6)) +
        section('TUN 与系统', field('devName','TUN 名称','text',m.devName) + toggle('noTun','不创建 TUN 设备',m.noTun) + toggle('useSmoltcp','启用 smoltcp',m.useSmoltcp) + toggle('multiThread','多线程运行时',m.multiThread) + field('multiThreadCount','线程数','text',m.multiThreadCount) + field('socks5','SOCKS5 端口','text',m.socks5) + (m.extraArgs.length ? '<div class="feedback wide">保留 ' + m.extraArgs.length + ' 个未识别参数，保存时原样保留。</div>' : ''));
    } else {
      $('configForm').innerHTML =
        section('基础设置', field('instanceName','实例名称','text',m.instanceName) + field('hostname','主机名','text',m.hostname) + field('ipv4','虚拟 IPv4','text',m.ipv4) + field('ipv6','虚拟 IPv6','text',m.ipv6) + field('rpcPortal','RPC 门户','text',m.rpcPortal) + toggle('dhcp','自动分配地址 DHCP',m.dhcp)) +
        section('网络身份', field('networkName','网络名称','text',m.networkName) + field('networkSecret','网络密钥','password',m.networkSecret)) +
        section('初始 Peers', lines('peers','Peer URI',m.peers)) +
        section('监听与出口', lines('listeners','监听器 Listeners',m.listeners) + lines('mappedListeners','映射监听器',m.mappedListeners) + lines('exitNodes','出口节点',m.exitNodes) + toggle('enableExitNode','允许作为出口节点',m.enableExitNode)) +
        section('协议与安全', field('defaultProtocol','默认协议','text',m.defaultProtocol) + field('devName','TUN 名称','text',m.devName) + field('mtu','MTU','text',m.mtu) + field('foreignNetworkWhitelist','中继网络白名单','text',m.foreignNetworkWhitelist) + toggle('enableEncryption','启用加密',m.enableEncryption) + toggle('enableIpv6','启用 IPv6',m.enableIpv6) + toggle('latencyFirst','延迟优先',m.latencyFirst) + toggle('noTun','不创建 TUN',m.noTun) + toggle('useSmoltcp','启用 smoltcp',m.useSmoltcp) + toggle('disableP2p','禁用自动 P2P',m.disableP2p) + toggle('relayAllPeerRpc','中继所有节点 RPC',m.relayAllPeerRpc) + toggle('disableUdpHolePunching','禁用 UDP 打洞',m.disableUdpHolePunching) + toggle('disableTcpHolePunching','禁用 TCP 打洞',m.disableTcpHolePunching));
    }
    $('configForm').querySelectorAll('[data-key]').forEach(el => {
      const key = el.dataset.key, isList = el.dataset.list === '1', isCheck = el.type === 'checkbox';
      el.addEventListener(isCheck ? 'change' : 'input', () => {
        if (isCheck) editor.model[key] = el.checked;
        else if (isList) editor.model[key] = el.value.split('\n');
        else {
          let val = el.value;
          if (['mtu','multiThreadCount'].includes(key)) { val = val.replace(/\D/g, '').slice(0, 7); if (val !== el.value) el.value = val; }
          editor.model[key] = val;
        }
        markDirty();
      });
    });
  }
  function currentText() { return editor.mode === 'command_args' ? codec.serializeArgs(editor.model) : codec.serializeToml(editor.model); }
  function markDirty() {
    editor.dirty = currentText() !== editor.baseline;
    $('saveConfigBtn').disabled = !editor.dirty || editor.working;
    $('feedback') || null;
    $('configFeedback').textContent = editor.dirty ? '有未保存修改，保存会备份为 .panel.bak 并重启核心。' : '当前配置与磁盘一致。';
    $('configFeedback').className = 'feedback ' + (editor.dirty ? 'warn' : '');
  }
  function loadEditor(mode, raw) {
    editor.mode = mode; editor.raw = raw; editor.model = mode === 'command_args' ? codec.parseArgs(raw) : codec.parseToml(raw);
    editor.baseline = mode === 'command_args' ? codec.serializeArgs(editor.model) : codec.serializeToml(editor.model);
    editor.dirty = false; editor.loaded = true; renderEditor(); markDirty();
  }
  async function saveConfig() {
    if (!editor.loaded || editor.working) return;
    const raw = currentText(), mode = editor.mode;
    if (mode === 'command_args') {
      if (!raw.trim().startsWith('--') || /[\x00-\x1f\x7f"'\\\\&;|`$<>]/.test(raw)) { $('configFeedback').textContent = '启动参数校验失败：仅允许安全 ASCII 字符，不能包含引号或 shell 元字符。'; $('configFeedback').className = 'feedback error'; return; }
    } else if (!raw.trim() || raw.includes('\u0000') || raw.length > 262144) { $('configFeedback').textContent = 'TOML 内容为空、含 NUL 或超过大小限制。'; return; }
    if (!confirm('保存 ' + mode + ' 并重启 easytier-core？\n原文件会先备份为 ' + mode + '.panel.bak。')) return;
    editor.working = true; $('saveConfigBtn').disabled = true;
    const target = MODULE + '/config/' + mode, check = mode === 'command_args' ? '[ -f ' + target + ' ]' : '[ ! -f ' + MODULE + '/config/command_args ] && [ -f ' + target + ' ]';
    const cmd = 'T=' + target + '; if ' + check + '; then :; else echo ET_MODE_CHANGED; exit 3; fi; umask 077; printf %s ' + "'" + b64(raw) + "'" + ' | base64 -d > "$T.panel.tmp" && chown 0:0 "$T.panel.tmp" && chmod 0600 "$T.panel.tmp" && cp -p "$T" "$T.panel.bak" && chmod 0600 "$T.panel.bak" && mv -f "$T.panel.tmp" "$T" && sync && echo ET_SAVED';
    const res = await run(cmd);
    if (!res.stdout.includes('ET_SAVED')) { editor.working = false; $('configFeedback').textContent = res.stdout.includes('ET_MODE_CHANGED') ? '生效模式已变化，请重新加载。' : '保存失败：' + (res.stderr || res.stdout || '未知错误'); $('configFeedback').className = 'feedback error'; markDirty(); return; }
    const status = latest.status || {}; if (Number(status.RUN) > 0) await run('kill -TERM ' + Number(status.RUN) + ' 2>/dev/null');
    editor.working = false; editor.baseline = raw; editor.dirty = false; $('configFeedback').textContent = '已保存并备份，已通知核心重启。'; $('configFeedback').className = 'feedback ok'; setTimeout(refresh, 1200);
  }
  async function switchMode() {
    if (editor.dirty) { $('configFeedback').textContent = '有未保存修改，请先保存或撤销后再切换启动模式。'; $('configFeedback').className = 'feedback warn'; return; }
    const toToml = editor.mode === 'command_args', c = MODULE + '/config';
    if (!confirm(toToml ? '切换到 config.toml 启动？\ncommand_args 将重命名为 command_args.bak，核心会重启。' : '切回 command_args 启动？\ncommand_args.bak 将恢复为 command_args，核心会重启。')) return;
    const cmd = toToml ? '[ -f ' + c + '/config.toml ] && mv -f ' + c + '/command_args ' + c + '/command_args.bak && sync && echo ET_SWITCHED' : '[ -f ' + c + '/command_args.bak ] && mv -f ' + c + '/command_args.bak ' + c + '/command_args && sync && echo ET_SWITCHED';
    editor.working = true; const res = await run(cmd); editor.working = false;
    if (!res.stdout.includes('ET_SWITCHED')) { $('configFeedback').textContent = '切换失败：缺少目标文件或权限不足。'; $('configFeedback').className = 'feedback error'; return; }
    if (Number((latest.status || {}).RUN) > 0) await run('kill -TERM ' + Number(latest.status.RUN) + ' 2>/dev/null');
    editor.loaded = false; $('configFeedback').textContent = '已切换启动模式并通知重启，正在重新读取…'; $('configFeedback').className = 'feedback ok'; setTimeout(refresh, 1200);
  }
  async function moduleAction(kind) {
    if (editor.working) return;
    const fb = $('controlFeedback'), m = MODULE, running = Number((latest.status || {}).RUN) > 0;
    let cmd = '', msg = '';
    if (kind === 'toggle') {
      const enabled = (latest.status || {}).ENABLED !== '0';
      if (!confirm(enabled ? '停用 EasyTier 模块并断开全部连接？\n将写入 Magisk disable 标志，模块 watchdog 会停止核心。' : '启用 EasyTier 模块？\n将移除 disable 标志，watchdog 会自动恢复核心。')) return;
      cmd = enabled ? 'umask 022; : > ' + m + '/disable; chmod 0644 ' + m + '/disable; sync; echo ET_CTRL_OK' : 'rm -f ' + m + '/disable; sync; echo ET_CTRL_OK'; msg = enabled ? '已停用模块，核心将自动停止。' : '已启用模块，等待 watchdog 拉起核心。';
    } else if (kind === 'restart') {
      if (!confirm('向 easytier-core 发送 SIGTERM 重启核心？')) return;
      cmd = 'P=$(/system/bin/pidof easytier-core); [ -n "$P" ] && kill -TERM $P; echo ET_CTRL_OK'; msg = '已通知核心重启，等待模块 watchdog 拉起。';
    } else {
      if (!confirm('切换热点转发开关？当前状态：' + ((latest.status || {}).HOTSPOT === '1' ? '已激活' : '已禁用'))) return;
      cmd = '/system/bin/sh ' + m + '/action.sh >/dev/null 2>&1; echo ET_CTRL_OK'; msg = '热点转发热点已切换。';
    }
    editor.working = true; fb.textContent = '正在执行…'; fb.className = 'feedback';
    const res = await run(cmd); editor.working = false;
    if (res.stdout.includes('ET_CTRL_OK')) { fb.textContent = msg; fb.className = 'feedback ok'; } else { fb.textContent = '操作失败：' + (res.stderr || '请检查 Root 权限'); fb.className = 'feedback error'; }
    setTimeout(refresh, 800); if (kind === 'restart') setTimeout(refresh, 7000);
  }
  async function refresh() {
    if (busy) return;
    busy = true;
    $('refreshBtn').classList.add('spin');
    try {
      if (!bridge) { $('bridgeError').classList.remove('hidden'); return; }
      const status = await readStatus();
      const [nodeResult, peersResult, logsResult] = await Promise.all([run(CLI + ' -o json node 2>/dev/null'), run(CLI + ' -o json peer 2>/dev/null'), run('tail -n 100 ' + MODULE + '/log.log 2>/dev/null')]);
      const node = parseJson(nodeResult.stdout.trim(), {});
      let peers = parseJson(peersResult.stdout.trim(), []); if (!Array.isArray(peers)) peers = [];
      latest = { node, peers, status };
      renderStatus(status, node, peers); renderPeers(peers, node); renderDetails(node || {}, status, peers);
      const enabled = status.ENABLED !== '0';
      $('controlStateText').textContent = '当前：' + (enabled ? '已启用' : '已停用') + ' · 热点转发' + (status.HOTSPOT === '1' ? '已激活' : '已禁用');
      $('moduleToggleBtn').textContent = enabled ? '停用模块并断开网络' : '启用模块并恢复网络';
      $('moduleToggleBtn').className = 'btn ' + (enabled ? 'danger' : 'primary');
      $('hotspotToggleBtn').textContent = status.HOTSPOT === '1' ? '禁用热点转发' : '启用热点转发';
      const modeFile = status.MODE === 'command_args' ? 'command_args' : 'config.toml';
      if (!editor.loaded || editor.mode !== modeFile) {
        const cfg = await run('cat ' + MODULE + '/config/' + modeFile + ' 2>/dev/null');
        if (cfg.stdout.length) loadEditor(modeFile, cfg.stdout);
      }
      const logs = logsResult.stdout.trim();
      $('logsHint').textContent = '末尾 ' + (logs ? logs.split('\n').length : 0) + ' 行 · 令牌与密钥已遮盖';
      $('logsView').textContent = redact(logs) || '暂无日志';
      $('updatedAt').textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
    } finally { busy = false; setTimeout(() => $('refreshBtn').classList.remove('spin'), 420); }
  }
  document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + btn.dataset.tab));
  }));
  $('refreshBtn').addEventListener('click', refresh);
  $('saveConfigBtn').addEventListener('click', saveConfig);
  $('resetConfigBtn').addEventListener('click', () => { if (editor.loaded && (!editor.dirty || confirm('撤销未保存修改？'))) loadEditor(editor.mode, editor.raw); });
  $('modeSwitchBtn').addEventListener('click', switchMode);
  $('moduleToggleBtn').addEventListener('click', () => moduleAction('toggle'));
  $('restartCoreBtn').addEventListener('click', () => moduleAction('restart'));
  $('hotspotToggleBtn').addEventListener('click', () => moduleAction('hotspot'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearInterval(timer); timer = null; }
    else { refresh(); if (!timer) timer = setInterval(refresh, 3000); }
  });
  if (bridge) {
    try { if (ksu.fullScreen) ksu.fullScreen(true); } catch (e) {}
    refresh();
    timer = setInterval(refresh, 3000);
  } else {
    $('bridgeError').classList.remove('hidden');
    $('statusPill').textContent = '未连接';
  }
})();
