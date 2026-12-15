(function () {
  'use strict';
  const MODULE = '/data/adb/modules/easytier_magisk';
  const CLI = MODULE + '/easytier-cli';
  const $ = id => document.getElementById(id);
  const bridge = typeof ksu !== 'undefined' && typeof ksu.exec === 'function';
  let busy = false;
  let timer = null;
  let latest = { node: null, peers: [], status: {}, routes: [], proxy: [], acl: null, connectors: [] };
  let activeDetail = 'local';
  const traffic = { last: null, history: [] };
  const prefs = { interval: 5000, points: 120, traffic: true, table: true };
  const DISPLAY_DEFS = [
    ['networkName','网络名称'],['runtimeStatus','运行状态'],['instanceId','实例/模式标识'],['hostAddress','主机地址'],['natGrade','NAT 等级'],['samplingBadge','累计流量摘要'],['uploadRate','上传速率'],['downloadRate','下载速率'],['trafficChart','速率曲线'],['nodeDetails','本机详情'],['vpnPortal','VPN 门户'],['eventLogs','运行日志入口'],['moduleControl','模块控制入口'],['nodeTable','节点表'],
    ['tableHostname','列 · 主机名'],['tableIpv4','列 · 虚拟 IPv4'],['tableRoute','列 · 路由'],['tableProtocol','列 · 协议'],['tableNat','列 · NAT'],['tableLatency','列 · 延迟'],['tableLossRate','列 · 丢包率'],['tableUpload','列 · 上传量'],['tableDownload','列 · 下载量']
  ];
  const display = Object.fromEntries(DISPLAY_DEFS.map(d => [d[0], true]));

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
      body.innerHTML = '<tr><td colspan="10" class="empty">暂无节点数据</td></tr>';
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
        '<td class="mono" style="color:var(--muted)">' + esc(dash(p.version)) + '</td>' +
        '<td class="mono">' + esc(dash(p.tx_bytes)) + '</td><td class="mono">' + esc(dash(p.rx_bytes)) + '</td></tr>';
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
  const editor = { loaded:false, mode:null, raw:'', model:null, baseline:'', dirty:false, working:false, unlocked:false };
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
    updateLockUi();
  }
  function currentText() { return editor.mode === 'command_args' ? codec.serializeArgs(editor.model) : codec.serializeToml(editor.model); }
  function markDirty() {
    editor.dirty = currentText() !== editor.baseline;
    updateLockUi();
    $('configFeedback').textContent = editor.dirty ? '有未保存修改，保存会备份为 .panel.bak 并重启核心。' : '当前配置与磁盘一致。';
    $('configFeedback').className = 'feedback ' + (editor.dirty ? 'warn' : '');
  }
  function loadEditor(mode, raw) {
    editor.mode = mode; editor.raw = raw; editor.model = mode === 'command_args' ? codec.parseArgs(raw) : codec.parseToml(raw);
    editor.baseline = mode === 'command_args' ? codec.serializeArgs(editor.model) : codec.serializeToml(editor.model);
    editor.dirty = false; editor.loaded = true; editor.unlocked = false; renderEditor(); markDirty();
  }
  function updateLockUi() {
    if (!editor.mode) return;
    const banner = $('editLockBanner'), active = editor.mode === 'command_args' ? 'command_args' : 'config.toml';
    banner.className = 'lock-banner ' + (editor.unlocked ? 'unlocked' : 'locked');
    $('editLockTitle').textContent = editor.unlocked ? '编辑模式已启用 · 点此锁定为只读' : '只读预览 · 编辑已锁定';
    $('editLockText').textContent = editor.unlocked ? '当前仅可修改生效的 ' + active + '；另一份配置保持只读。' : '点按切换到编辑模式后才能修改当前生效的 ' + active + '。未切换模式时禁止编辑。';
    $('configForm').querySelectorAll('input,textarea').forEach(el => { el.disabled = !editor.unlocked || editor.working; });
    $('saveConfigBtn').disabled = !editor.unlocked || !editor.dirty || editor.working;
    $('resetConfigBtn').disabled = !editor.unlocked || editor.working;
    $('importConfigBtn').disabled = !editor.unlocked || editor.working;
  }
  async function saveConfig() {
    if (!editor.loaded || editor.working || !editor.unlocked) return;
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
  function confirmRestartCore() {
    return new Promise(resolve => {
      const dlg = $('restartDialog');
      const done = value => { dlg.classList.add('hidden'); $('restartCancelBtn').removeEventListener('click', cancel); $('restartConfirmBtn').removeEventListener('click', ok); resolve(value); };
      const cancel = () => done(false), ok = () => done(true);
      $('restartCancelBtn').addEventListener('click', cancel); $('restartConfirmBtn').addEventListener('click', ok);
      dlg.classList.remove('hidden');
    });
  }
  async function restartCoreFromUi() {
    if (editor.working) return;
    if (!(await confirmRestartCore())) return;
    const btn = $('quickRestartBtn'), oldText = btn.textContent, fb = $('controlFeedback');
    editor.working = true; btn.disabled = true; btn.textContent = '重启中…'; $('restartCoreBtn').disabled = true;
    fb.textContent = '正在重启 easytier-core，等待新的核心 PID…'; fb.className = 'feedback';
    try {
      const res = await run('P=$(/system/bin/pidof easytier-core 2>/dev/null); if [ -z "$P" ]; then echo ET_NO_CORE; exit 0; fi; echo ET_OLD=$P; kill -TERM $P; sync; echo ET_RESTART_SENT');
      const oldMatch = res.stdout.match(/ET_OLD=(\d+)/);
      if (!oldMatch) { fb.textContent = '重启失败：easytier-core 当前未运行'; fb.className = 'feedback error'; return; }
      const oldPid = Number(oldMatch[1]); let newPid = null;
      for (let i = 0; i < 30; i++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        const poll = await run('/system/bin/pidof easytier-core 2>/dev/null');
        const match = poll.stdout.match(/\d+/);
        if (match && Number(match[0]) !== oldPid) { newPid = Number(match[0]); break; }
      }
      if (newPid) { fb.textContent = '核心已重启 · 旧 PID ' + oldPid + ' → 新 PID ' + newPid; fb.className = 'feedback ok'; try { if (ksu.toast) ksu.toast('核心已重启 · PID ' + newPid); } catch (e) {} }
      else { fb.textContent = '已发送重启信号，但未在 15 秒内确认新的核心 PID，请手动刷新查看'; fb.className = 'feedback warn'; }
    } finally {
      editor.working = false; btn.disabled = false; btn.textContent = oldText; $('restartCoreBtn').disabled = false; updateLockUi(); setTimeout(refresh, 800);
    }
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
  function formatRate(bytesPerSec) {
    const units = ['B/s','KB/s','MB/s','GB/s']; let v = Math.max(0, bytesPerSec || 0), i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (i === 0 ? Math.round(v) : v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)) + ' ' + units[i];
  }
  function renderTraffic(statsRaw) {
    const stats = Array.isArray(statsRaw) ? statsRaw : [];
    const get = name => { const item = stats.find(x => x && x.name === name); return item ? Number(item.value) || 0 : 0; };
    const rx = get('traffic_bytes_self_rx'), tx = get('traffic_bytes_self_tx'), now = Date.now();
    let down = 0, up = 0;
    if (traffic.last && now > traffic.last.at) {
      const secs = (now - traffic.last.at) / 1000;
      down = Math.max(0, rx - traffic.last.rx) / secs; up = Math.max(0, tx - traffic.last.tx) / secs;
    }
    traffic.last = { rx, tx, at: now };
    traffic.history.push({ down, up }); if (traffic.history.length > prefs.points) traffic.history.splice(0, traffic.history.length - prefs.points);
    $('txRate').textContent = formatRate(up); $('rxRate').textContent = formatRate(down); $('rateSummary').textContent = '累计上传 ' + fmtBytes(tx) + ' · 累计下载 ' + fmtBytes(rx);
    drawTraffic();
  }
  function fmtBytes(n) { const u = ['B','KB','MB','GB','TB']; let v = Number(n) || 0, i = 0; while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; } return (i === 0 ? Math.round(v) : v.toFixed(2)) + ' ' + u[i]; }
  function drawTraffic() {
    const canvas = $('trafficChart'); if (!canvas || !canvas.clientWidth) return;
    const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#183249'; ctx.lineWidth = 1; for (let i = 1; i < 4; i++) { const y = h * i / 4; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    const data = traffic.history.slice(-prefs.points); if (data.length < 2) return;
    const max = Math.max(1024, ...data.map(x => Math.max(x.up, x.down))) * 1.15;
    const draw = (key, color) => { ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.beginPath(); data.forEach((p, i) => { const x = i * w / (data.length - 1), y = h - (p[key] / max) * (h - 10) - 4; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }); ctx.stroke(); };
    draw('down', '#38bdf8'); draw('up', '#fbbf24');
  }
  function genericTable(rows) {
    if (!Array.isArray(rows) || !rows.length) return '<div class="empty">暂无数据</div>';
    const preferred = ['hostname','ipv4','proxy_cidrs','next_hop_hostname','next_hop_lat','path_len','path_latency','version','url','status'];
    const keys = []; preferred.forEach(k => { if (rows.some(r => r && typeof r === 'object' && k in r)) keys.push(k); }); rows.slice(0, 30).forEach(r => { if (r && typeof r === 'object' && !Array.isArray(r)) Object.keys(r).forEach(k => { if (!keys.includes(k) && typeof r[k] !== 'object') keys.push(k); }); });
    if (!keys.length) return '<pre class="code-view">' + esc(JSON.stringify(rows, null, 2)) + '</pre>';
    return '<table><thead><tr>' + keys.map(k => '<th>' + esc(k) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(r => '<tr>' + keys.map(k => { let v = r && r[k]; if (v && typeof v === 'object') v = v.url || JSON.stringify(v); let text = dash(v); if (k === 'url') text = text.replace(/\/user\/[^/\s]+/g, '/user/••••••').replace(/etk_[A-Za-z0-9_-]+/g, 'etk_••••'); return '<td class="' + (k.includes('ipv4') || k === 'version' ? 'mono' : '') + '">' + esc(text) + '</td>'; }).join('') + '</tr>').join('') + '</tbody></table>';
  }
  function renderActiveDetail() {
    const local = activeDetail === 'local', card = $('detailsGrid'), table = $('detailsTable');
    card.classList.toggle('hidden', !local); table.classList.toggle('hidden', local);
    const titles = { local:['本机详情','来自 easytier-cli node 的本机信息'], routes:['路由表','目的节点、下一跳、路径跳数与延迟'], proxy:['代理状态','easytier-cli proxy'], acl:['ACL 与连接跟踪','easytier-cli acl'], connectors:['连接器','url 中的用户标识已遮盖'] };
    $('detailsTitle').textContent = titles[activeDetail][0]; $('detailsHint').textContent = titles[activeDetail][1];
    if (local) { renderDetails(latest.node || {}, latest.status || {}, latest.peers || []); return; }
    if (activeDetail === 'routes') table.innerHTML = genericTable(latest.routes);
    else if (activeDetail === 'proxy') table.innerHTML = genericTable(latest.proxy);
    else if (activeDetail === 'connectors') table.innerHTML = genericTable(latest.connectors);
    else { const a = latest.acl || {}; table.innerHTML = '<div style="padding:13px"><div class="eyebrow">ACL 规则</div>' + genericTable(a.rules || []) + '<div class="eyebrow" style="margin-top:15px">连接跟踪</div>' + genericTable(a.conn_track || []) + '</div>'; }
  }
  function downloadText(name, text) {
    try {
      const blob = new Blob([text], { type: name.endsWith('.toml') ? 'application/toml' : 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      return true;
    } catch (e) { return false; }
  }
  async function exportConfigFile() {
    if (!confirm('导出模块 config.toml 原文？\n文件可能含网络密钥或令牌，请妥善保管。')) return;
    const res = await run('cat ' + MODULE + '/config/config.toml 2>/dev/null');
    if (!res.stdout.length) { $('configFeedback').textContent = '导出失败：config.toml 不存在或不可读。'; $('configFeedback').className = 'feedback error'; return; }
    const d = new Date(), p = n => String(n).padStart(2, '0'); const name = 'EasyTier-config-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.toml';
    if (downloadText(name, res.stdout)) { $('configFeedback').textContent = '已生成导出文件 ' + name + '，长度 ' + new TextEncoder().encode(res.stdout).length + ' 字节。'; $('configFeedback').className = 'feedback ok'; }
    else { try { await navigator.clipboard.writeText(res.stdout); $('configFeedback').textContent = '当前 WebView 不支持直接下载，config.toml 原文已复制到剪贴板。'; } catch (e) { $('configFeedback').textContent = '当前 WebView 不支持下载或剪贴板导出。'; $('configFeedback').className = 'feedback error'; } }
  }
  $('exportConfigBtn').addEventListener('click', exportConfigFile);
  $('importConfigBtn').addEventListener('click', () => { if (!editor.unlocked) { $('configFeedback').textContent = '请先点按只读状态条切换到编辑模式。'; $('configFeedback').className = 'feedback warn'; return; } $('importConfigFile').click(); });
  function toggleEditLock() { if (!editor.mode || editor.working) return; if (editor.unlocked && editor.dirty) { $('configFeedback').textContent = '有未保存修改，请先保存或撤销后再锁定。'; $('configFeedback').className = 'feedback warn'; return; } editor.unlocked = !editor.unlocked; updateLockUi(); $('configFeedback').textContent = editor.unlocked ? '编辑模式已启用，仅可修改当前生效的 ' + editor.mode + '。' : '已恢复只读预览，所有配置输入已禁用。'; $('configFeedback').className = 'feedback'; }
  $('editLockBanner').addEventListener('click', toggleEditLock);
  $('editLockBanner').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleEditLock(); } });
  $('importConfigFile').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0]; e.target.value = ''; if (!file) return;
    if (file.size > 262144) { $('configFeedback').textContent = '导入失败：文件超过 256 KiB。'; $('configFeedback').className = 'feedback error'; return; }
    let raw; try { raw = await file.text(); } catch (err) { $('configFeedback').textContent = '读取所选文件失败。'; $('configFeedback').className = 'feedback error'; return; }
    if (!raw.trim() || raw.includes('\u0000')) { $('configFeedback').textContent = '导入失败：文件为空或包含 NUL。'; $('configFeedback').className = 'feedback error'; return; }
    const activeArgs = (latest.status || {}).MODE === 'command_args';
    if (!confirm('导入 ' + file.name + ' 到模块 config.toml？\n将校验并备份原文件为 config.toml.panel.bak。' + (activeArgs ? '\n当前 command_args 生效，导入不会重启或切换，切换后生效。' : ''))) return;
    let parsed; try { parsed = codec.parseToml(raw); codec.serializeToml(parsed); } catch (err) { $('configFeedback').textContent = '导入失败：TOML 解析校验未通过。'; $('configFeedback').className = 'feedback error'; return; }
    const b = b64(raw), cmd = 'T=' + MODULE + '/config/config.toml; [ -f "$T" ] || exit 4; umask 077; printf %s ' + "'" + b + "'" + ' | base64 -d > "$T.panel.tmp" && chown 0:0 "$T.panel.tmp" && chmod 0600 "$T.panel.tmp" && cp -p "$T" "$T.panel.bak" && chmod 0600 "$T.panel.bak" && mv -f "$T.panel.tmp" "$T" && sync && echo ET_SAVED';
    const res = await run(cmd);
    if (!res.stdout.includes('ET_SAVED')) { $('configFeedback').textContent = '导入保存失败：' + (res.stderr || '未知错误'); $('configFeedback').className = 'feedback error'; return; }
    if (!activeArgs) { const s = latest.status || {}; if (Number(s.RUN) > 0) await run('kill -TERM ' + Number(s.RUN) + ' 2>/dev/null'); editor.loaded = false; }
    $('configFeedback').textContent = activeArgs ? '已导入 config.toml 并备份；当前 command_args 生效，切换后使用新配置。' : '已导入 config.toml、备份并通知核心重启。'; $('configFeedback').className = 'feedback ok'; setTimeout(refresh, 1200);
  });
  $('exportLogsBtn').addEventListener('click', () => {
    const text = $('logsView').textContent, d = new Date(), p = n => String(n).padStart(2, '0'); const name = 'EasyTier-logs-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.txt';
    if (downloadText(name, text)) $('logsHint').textContent = '已生成脱敏日志文件 ' + name; else navigator.clipboard.writeText(text).then(() => $('logsHint').textContent = '当前 WebView 不支持下载，已复制脱敏日志到剪贴板。').catch(() => $('logsHint').textContent = '导出失败：WebView 不支持下载或剪贴板。');
  });
  async function refresh() {
    // online update status is intentionally separate from local root polling
    if (busy) return;
    busy = true;
    $('refreshBtn').classList.add('spin');
    try {
      if (!bridge) { $('bridgeError').classList.remove('hidden'); return; }
      const status = await readStatus();
      const bundle = 'echo @@NODE; ' + CLI + ' -o json node 2>/dev/null; echo; echo @@PEER; ' + CLI + ' -o json peer 2>/dev/null; echo; echo @@STATS; ' + CLI + ' -o json stats 2>/dev/null; echo; echo @@LOGS; tail -n 100 ' + MODULE + '/log.log 2>/dev/null';
      const main = (await run(bundle)).stdout, parts = main.split(/^@@(NODE|PEER|STATS|LOGS)\s*$/m), sec = {};
      for (let i = 1; i + 1 < parts.length; i += 2) sec[parts[i]] = parts[i + 1].trim();
      const node = parseJson(sec.NODE || '', {});
      let peers = parseJson(sec.PEER || '', []); if (!Array.isArray(peers)) peers = [];
      let routes = latest.routes, proxy = latest.proxy, acl = latest.acl, connectors = latest.connectors;
      if (activeDetail !== 'local') {
        const extra = (await run('echo @@ROUTES; ' + CLI + ' -o json route 2>/dev/null; echo; echo @@PROXY; ' + CLI + ' -o json proxy 2>/dev/null; echo; echo @@ACL; ' + CLI + ' -o json acl 2>/dev/null; echo; echo @@CONN; ' + CLI + ' -o json connector list 2>/dev/null')).stdout;
        const ep = extra.split(/^@@(ROUTES|PROXY|ACL|CONN)\s*$/m), es = {}; for (let i = 1; i + 1 < ep.length; i += 2) es[ep[i]] = ep[i + 1].trim();
        routes = parseJson(es.ROUTES || '', []); proxy = parseJson(es.PROXY || '', []); acl = parseJson(es.ACL || '', {}); connectors = parseJson(es.CONN || '', []);
      }
      latest = { node, peers, status, routes, proxy, acl, connectors };
      renderStatus(status, node, peers); renderPeers(peers, node); renderTraffic(parseJson(sec.STATS || '', [])); renderActiveDetail(); if ($('displayToggles').children.length) applyDisplay();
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
      const logs = (sec.LOGS || '').trim();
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
  const WEBUI_VERSION = [2, 7, 0];
  let pendingUpdate = null, downloadedUpdate = null;
  function updateMessage(text, cls) { const p = $('updateProgress'); p.textContent = text; p.className = 'feedback ' + (cls || ''); }
  function askDownloadUpdate(version) {
    return new Promise(resolve => {
      const dlg = $('updateConfirmDialog');
      $('updateConfirmTitle').textContent = '发现新版本 v' + version;
      $('updateConfirmText').textContent = '是否下载更新补丁？下载完成后会展示 sh 文件内容，由你确认后再执行更新。';
      const done = value => { dlg.classList.add('hidden'); $('updateAcceptBtn').removeEventListener('click', yes); $('updateDeclineBtn').removeEventListener('click', no); resolve(value); };
      const yes = () => done(true), no = () => done(false);
      $('updateAcceptBtn').addEventListener('click', yes); $('updateDeclineBtn').addEventListener('click', no);
      dlg.classList.remove('hidden');
    });
  }
  $('checkWebuiUpdateBtn').addEventListener('click', async () => {
    const el = $('webuiUpdateStatus'), cur = WEBUI_VERSION, btn = $('checkWebuiUpdateBtn');
    pendingUpdate = null; downloadedUpdate = null; $('downloadUpdateBtn').classList.add('hidden'); $('updatePanel').classList.add('hidden'); $('updateResult').classList.add('hidden'); $('executeUpdateBtn').disabled = true;
    el.textContent = '正在连接 GitHub Releases…'; el.className = 'feedback'; btn.disabled = true;
    try {
      const res = await fetch('https://api.github.com/repos/fyhbauyg/easytier-webui/releases/latest', { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (!res.ok) throw new Error(res.status === 404 ? '仓库尚未发布 Release' : 'HTTP ' + res.status);
      const j = await res.json(), tag = String(j.tag_name || '').replace(/^v/i, ''), latest = tag.split(/[.+-]/).map(x => parseInt(x, 10) || 0);
      let newer = false; for (let i = 0; i < Math.max(cur.length, latest.length); i++) { const a = latest[i] || 0, b = cur[i] || 0; if (a !== b) { newer = a > b; break; } }
      if (newer) {
        pendingUpdate = { version: tag, release: j };
        el.innerHTML = '检测到新版本 <b>v' + esc(tag) + '</b>，当前 v' + cur.join('.') + '。'; el.className = 'feedback warn';
        const accepted = await askDownloadUpdate(tag);
        if (!accepted) { pendingUpdate = null; el.textContent = '发现新版本 v' + tag + '，已选择暂不下载。'; el.className = 'feedback'; return; }
        el.textContent = '正在下载 v' + tag + ' 的 sh 更新补丁…'; el.className = 'feedback warn';
        await downloadPendingUpdate();
      } else { el.textContent = '已是最新版本 v' + cur.join('.') + '。'; el.className = 'feedback ok'; }
    } catch (e) { el.textContent = '检查更新失败：' + (e && e.message ? e.message : '无法连接 GitHub') + '，可前往发布页手动下载。'; el.className = 'feedback error'; }
    finally { btn.disabled = false; }
  });
  async function downloadPendingUpdate() {
    const tmp = '/data/local/tmp/et_webui_update_download.sh';
    try {
      const rel = pendingUpdate.release, assets = Array.isArray(rel.assets) ? rel.assets : [];
      const asset = assets.find(a => /^[A-Za-z0-9._-]+\.sh$/i.test(a.name || ''));
      if (!asset) throw new Error('该 Release 没有可用的 sh 补丁资产');
      const rawTag = String(rel.tag_name || ('v' + pendingUpdate.version));
      if (!/^[A-Za-z0-9._-]+$/.test(rawTag)) throw new Error('Release 标签格式无效');
      const rawUrl = 'https://raw.githubusercontent.com/fyhbauyg/easytier-webui/' + encodeURIComponent(rawTag) + '/patch/' + encodeURIComponent(asset.name);
      updateMessage('正在通过 root 下载 ' + asset.name + '…', '');
      const dl = await run("rm -f " + tmp + "; curl -fL --connect-timeout 10 --max-time 30 -sS -o " + tmp + " '" + rawUrl + "'; echo ET_CURL_RC=$?");
      const rc = Number((dl.stdout.match(/ET_CURL_RC=(\d+)/) || [])[1]);
      if (rc !== 0) throw new Error('下载失败，curl 退出码 ' + (Number.isFinite(rc) ? rc : '未知') + (dl.stderr ? ' · ' + dl.stderr.trim() : ''));
      const sz = parseInt((await run('/data/adb/magisk/busybox stat -c %s ' + tmp + ' 2>/dev/null || wc -c < ' + tmp)).stdout.trim(), 10);
      if (!Number.isFinite(sz) || sz < 1024 || sz > 2 * 1024 * 1024) throw new Error('补丁文件大小超出安全范围');
      if (asset.size && sz !== asset.size) throw new Error('下载大小 ' + sz + ' 与 Release 元数据 ' + asset.size + ' 不一致');
      if (asset.digest && asset.digest.startsWith('sha256:')) {
        const got = (await run('sha256sum ' + tmp)).stdout.trim().split(/\s+/)[0].toLowerCase();
        if (got !== asset.digest.slice(7).toLowerCase()) throw new Error('SHA-256 校验不一致，已拒绝该文件');
      }
      const read = await run('cat ' + tmp), text = read.stdout;
      if (!text.startsWith('#!/system/bin/sh') || !text.includes('EasyTier WebUI v') || !text.includes('MODDIR=') || !text.includes('base64 -d')) throw new Error('下载内容不是有效的 EasyTier WebUI sh 补丁');
      downloadedUpdate = { version: pendingUpdate.version, name: asset.name, size: sz, text, digest: asset.digest || '', tempPath: tmp };
      $('updateTitle').textContent = 'EasyTier WebUI v' + downloadedUpdate.version + ' · ' + asset.name;
      $('updateMeta').textContent = '已下载 ' + sz + ' 字节' + (asset.digest ? ' · SHA-256 校验通过' : '') + '。请检查脚本内容后点“执行更新”。';
      $('updateScriptView').textContent = text; $('updateResult').classList.add('hidden'); $('updatePanel').classList.remove('hidden'); $('executeUpdateBtn').disabled = false; $('executeUpdateBtn').textContent = '执行更新'; $('cancelUpdateBtn').disabled = false;
      $('webuiUpdateStatus').innerHTML = '已下载 <b>v' + esc(downloadedUpdate.version) + '</b> 的 sh 补丁，等待确认执行。'; $('webuiUpdateStatus').className = 'feedback ok'; updateMessage('脚本预览为下载到的原始文本。执行会先备份旧 webroot，再安装新版本。', '');
      $('updatePanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { updateMessage('下载或校验失败：' + (e && e.message ? e.message : '未知错误'), 'error'); $('updatePanel').classList.remove('hidden'); $('executeUpdateBtn').disabled = true; }
  }  $('cancelUpdateBtn').addEventListener('click', () => { if ($('executeUpdateBtn').disabled && downloadedUpdate) { updateMessage('正在执行更新，请等待完成。', 'warn'); return; } pendingUpdate = null; downloadedUpdate = null; $('updatePanel').classList.add('hidden'); $('updateResult').classList.add('hidden'); $('downloadUpdateBtn').classList.add('hidden'); $('executeUpdateBtn').disabled = true; $('executeUpdateBtn').textContent = '执行更新'; $('webuiUpdateStatus').textContent = '已取消本次更新，当前版本 v' + WEBUI_VERSION.join('.') + '。'; $('webuiUpdateStatus').className = 'feedback'; });
  $('executeUpdateBtn').addEventListener('click', async () => {
    const data = downloadedUpdate; if (!data) return;
    const btn = $('executeUpdateBtn'), cancel = $('cancelUpdateBtn'), tmp = '/data/local/tmp/et_webui_update.sh';
    btn.disabled = true; cancel.disabled = true; btn.textContent = '正在执行…'; $('updateResult').classList.add('hidden'); updateMessage('正在写入临时补丁并执行 root 安装…', '');
    try {
      const encoded = b64(data.text); let first = await run("umask 077; : > " + tmp + " && chmod 600 " + tmp);
      if (first.errno !== 0) throw new Error('无法创建临时脚本：' + (first.stderr || first.stdout || 'errno ' + first.errno));
      for (let i = 0, part = 0; i < encoded.length; i += 12000, part++) { updateMessage('正在写入补丁 ' + Math.min(i + 12000, encoded.length) + ' / ' + encoded.length + ' 字节…', ''); const w = await run("printf '%s' '" + encoded.slice(i, i + 12000) + "' | base64 -d >> " + tmp); if (w.errno !== 0) throw new Error('写入第 ' + (part + 1) + ' 块失败：' + (w.stderr || w.stdout || 'errno ' + w.errno)); }
      updateMessage('补丁写入完成，正在执行并等待脚本返回…', 'warn'); btn.textContent = '更新中…';
      const result = await run('/system/bin/sh ' + tmp + '; RC=$?; rm -f ' + tmp + '; echo ET_UPDATE_RC=$RC');
      const code = Number((result.stdout.match(/ET_UPDATE_RC=(\d+)/) || [])[1]); const output = result.stdout.replace(/\n?ET_UPDATE_RC=\d+\s*$/, '').trim();
      $('updateOutput').textContent = output || '(脚本没有标准输出)'; $('updateResult').classList.remove('hidden');
      if (code !== 0) throw new Error('补丁脚本退出码 ' + (Number.isFinite(code) ? code : '未知') + (result.stderr ? ' · ' + result.stderr.trim() : ''));
      updateMessage('更新成功，正在重新加载 WebUI v' + data.version + '…', 'ok'); btn.textContent = '更新成功';
      try { localStorage.setItem('et_webui_last_update', JSON.stringify({ version: data.version, at: Date.now() })); } catch (e) {}
      setTimeout(() => location.reload(), 1800);
    } catch (e) { updateMessage('更新失败：' + (e && e.message ? e.message : '未知错误'), 'error'); btn.disabled = false; cancel.disabled = false; btn.textContent = '重试执行更新'; }
  });  $('saveConfigBtn').addEventListener('click', saveConfig);
  $('resetConfigBtn').addEventListener('click', () => { if (editor.loaded && (!editor.dirty || confirm('撤销未保存修改？'))) loadEditor(editor.mode, editor.raw); });
  $('modeSwitchBtn').addEventListener('click', switchMode);
  $('moduleToggleBtn').addEventListener('click', () => moduleAction('toggle'));
  $('restartCoreBtn').addEventListener('click', restartCoreFromUi);
  $('quickRestartBtn').addEventListener('click', restartCoreFromUi);
  $('hotspotToggleBtn').addEventListener('click', () => moduleAction('hotspot'));
  document.querySelectorAll('.subtab').forEach(btn => btn.addEventListener('click', () => {
    activeDetail = btn.dataset.detail;
    document.querySelectorAll('.subtab').forEach(b => b.classList.toggle('active', b === btn));
    renderActiveDetail();
  }));
  $('copyLogsBtn').addEventListener('click', async () => {
    const text = $('logsView').textContent;
    try { await navigator.clipboard.writeText(text); $('copyLogsBtn').textContent = '已复制'; }
    catch (e) { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); $('copyLogsBtn').textContent = '已复制'; }
    setTimeout(() => $('copyLogsBtn').textContent = '复制日志', 1500);
  });
  function savePrefs() { try { localStorage.setItem('et_webui_prefs', JSON.stringify(prefs)); } catch (e) {} }
  function setHidden(selector, show, closest) {
    document.querySelectorAll(selector).forEach(el => { const node = closest ? el.closest(closest) : el; if (node) node.classList.toggle('hidden', !show); });
  }
  function applyDisplay() {
    setHidden('#networkName', display.networkName); setHidden('#statusPill', display.runtimeStatus); setHidden('#modeBadge', display.instanceId); setHidden('.hero-ip', display.hostAddress); setHidden('#natType', display.natGrade, 'article'); setHidden('#rateSummary', display.samplingBadge); setHidden('.legend.up', display.uploadRate); setHidden('.legend.down', display.downloadRate); setHidden('.chart-wrap', display.trafficChart); setHidden('#detailsGrid', display.nodeDetails); setHidden('[data-tab="logs"], #tab-logs', display.eventLogs); setHidden('[data-tab="control"], #tab-control', display.moduleControl); setHidden('#tab-nodes .table-wrap', display.nodeTable);
    const cols = { tableHostname:0, tableIpv4:1, tableRoute:2, tableLatency:3, tableLossRate:4, tableProtocol:5, tableNat:6, tableUpload:8, tableDownload:9 };
    document.querySelectorAll('#tab-nodes thead th').forEach(th => { const entry = Object.entries(cols).find(v => v[1] === th.cellIndex); if (entry) th.classList.toggle('hidden', !display[entry[0]]); });
    document.querySelectorAll('#nodesBody tr').forEach(tr => Object.entries(cols).forEach(([key, idx]) => { const td = tr.children[idx]; if (td && tr.children.length > 2) td.classList.toggle('hidden', !display[key]); }));
    prefs.traffic = display.trafficChart; prefs.table = display.nodeTable; $('prefTraffic').checked = prefs.traffic; $('prefTable').checked = prefs.table;
    try { localStorage.setItem('et_webui_display', JSON.stringify(display)); } catch (e) {}
  }
  function buildDisplayToggles() {
    try { const saved = JSON.parse(localStorage.getItem('et_webui_display') || 'null'); if (saved) DISPLAY_DEFS.forEach(d => { if (typeof saved[d[0]] === 'boolean') display[d[0]] = saved[d[0]]; }); } catch (e) {}
    $('displayToggles').innerHTML = DISPLAY_DEFS.map(d => '<label class="check"><input type="checkbox" data-display="' + d[0] + '"' + (display[d[0]] ? ' checked' : '') + '><span>' + esc(d[1]) + '</span></label>').join('');
    $('displayToggles').querySelectorAll('input').forEach(el => el.addEventListener('change', () => { display[el.dataset.display] = el.checked; applyDisplay(); drawTraffic(); }));
    applyDisplay();
  }
  function applyPrefs() {
    $('prefInterval').value = String(prefs.interval); $('prefPoints').value = String(prefs.points);
    $('prefTraffic').checked = display.trafficChart; $('prefTable').checked = display.nodeTable;
    if (traffic.history.length > prefs.points) traffic.history.splice(0, traffic.history.length - prefs.points);
    drawTraffic(); savePrefs(); applyDisplay(); if (timer) { clearInterval(timer); timer = setInterval(refresh, prefs.interval); }
  }
  try { const saved = JSON.parse(localStorage.getItem('et_webui_prefs') || 'null'); if (saved && typeof saved === 'object') { if (saved.version !== 2 && Number(saved.interval) === 3000) saved.interval = 5000; Object.assign(prefs, saved); } prefs.version = 2; } catch (e) {}
  prefs.interval = [1000,2000,3000,5000,10000].includes(Number(prefs.interval)) ? Number(prefs.interval) : 3000;
  prefs.points = [30,60,120,240].includes(Number(prefs.points)) ? Number(prefs.points) : 120;
  ['interval','points'].forEach(k => $('pref' + (k === 'interval' ? 'Interval' : 'Points')).addEventListener('change', e => { prefs[k] = Number(e.target.value); applyPrefs(); }));
  $('prefTraffic').addEventListener('change', e => { display.trafficChart = e.target.checked; applyDisplay(); drawTraffic(); });
  $('prefTable').addEventListener('change', e => { display.nodeTable = e.target.checked; applyDisplay(); });
  buildDisplayToggles();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearInterval(timer); timer = null; }
    else { refresh(); if (!timer) timer = setInterval(refresh, prefs.interval); }
  });
  if (bridge) {
    try { if (ksu.fullScreen) ksu.fullScreen(true); } catch (e) {}
    refresh();
    timer = setInterval(refresh, prefs.interval);
    applyPrefs();
  } else {
    $('bridgeError').classList.remove('hidden');
    $('statusPill').textContent = '未连接';
  }
})();
