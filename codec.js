(function (root) {
  'use strict';
  const emptyArgs = () => ({ configServer:'', machineId:'', networkName:'', networkSecret:'', ipv4:'', ipv6:'', dhcp:false, hostname:'', instanceName:'', peers:[], listeners:[], mappedListeners:[], proxyNetworks:[], exitNodes:[], defaultProtocol:'', devName:'', mtu:'', latencyFirst:false, disableEncryption:false, encryptionAlgorithm:'', compression:'', noTun:false, useSmoltcp:false, noListener:false, enableExitNode:false, multiThread:false, multiThreadCount:'', disableIpv6:false, p2pOnly:false, lazyP2p:false, disableP2p:false, disableUpnp:false, socks5:'', relayAllPeerRpc:false, extraArgs:[] });
  const V = { configServer:['--config-server','-w'], machineId:['--machine-id'], networkName:['--network-name'], networkSecret:['--network-secret'], ipv4:['--ipv4','-i'], ipv6:['--ipv6'], hostname:['--hostname'], instanceName:['--instance-name','-m'], defaultProtocol:['--default-protocol'], devName:['--dev-name'], mtu:['--mtu'], encryptionAlgorithm:['--encryption-algorithm'], compression:['--compression'], multiThreadCount:['--multi-thread-count'], socks5:['--socks5'] };
  const B = { dhcp:['--dhcp','-d'], latencyFirst:['--latency-first'], disableEncryption:['--disable-encryption','-u'], noTun:['--no-tun'], useSmoltcp:['--use-smoltcp'], enableExitNode:['--enable-exit-node'], multiThread:['--multi-thread'], disableIpv6:['--disable-ipv6'], p2pOnly:['--p2p-only'], lazyP2p:['--lazy-p2p'], disableP2p:['--disable-p2p'], disableUpnp:['--disable-upnp'], relayAllPeerRpc:['--relay-all-peer-rpc'] };
  const L = { peers:['--peers','-p'], listeners:['--listeners','-l'], mappedListeners:['--mapped-listeners'], proxyNetworks:['--proxy-networks','-n'], exitNodes:['--exit-nodes'] };
  function parseArgs(raw) {
    const m = emptyArgs(), t = String(raw || '').trim().split(/\s+/).filter(Boolean); let i = 0;
    const map = {}; Object.keys(V).forEach(k => V[k].forEach(f => map[f] = ['v', k])); Object.keys(B).forEach(k => B[k].forEach(f => map[f] = ['b', k])); Object.keys(L).forEach(k => L[k].forEach(f => map[f] = ['l', k]));
    while (i < t.length) {
      let tok = t[i]; if (!tok.startsWith('-')) { m.extraArgs.push(tok); i++; continue; }
      const eq = tok.indexOf('='), name = eq > 0 ? tok.slice(0, eq) : tok, inline = eq > 0 ? tok.slice(eq + 1) : null, def = map[name] || (name === '--no-listener' ? ['flag', 'noListener'] : null);
      if (!def) { m.extraArgs.push(tok); i++; continue; }
      if (def[0] === 'flag') { m[def[1]] = true; }
      else if (def[0] === 'b') {
        if (inline !== null) m[def[1]] = !/^(false|0|no|off)$/i.test(inline);
        else { const n = (t[i + 1] || '').toLowerCase(); if (/^(true|false|1|0|yes|no|on|off)$/.test(n)) { i++; m[def[1]] = /^(true|1|yes|on)$/.test(n); } else m[def[1]] = true; }
      } else if (def[0] === 'v') { const val = inline !== null ? inline : t[++i]; if (val !== undefined) m[def[1]] = val; else m.extraArgs.push(tok); }
      else { const vals = []; if (inline !== null) vals.push(inline); else while (i + 1 < t.length && !t[i + 1].startsWith('--')) vals.push(t[++i]); m[def[1]].push(...vals); }
      i++;
    }
    return m;
  }
  function serializeArgs(m) {
    const out = [], add = (flag, v) => { if (v !== '' && v != null) out.push(flag, String(v)); };
    Object.keys(V).forEach(k => add(V[k][0], m[k])); Object.keys(B).forEach(k => { if (m[k]) out.push(B[k][0]); }); Object.keys(L).forEach(k => (m[k] || []).forEach(v => add(L[k][0], String(v).trim()))); if (m.noListener) out.push('--no-listener'); out.push(...(m.extraArgs || [])); return out.join(' ');
  }
  const emptyToml = () => ({ instanceName:'', hostname:'', dhcp:false, ipv4:'', ipv6:'', listeners:[], mappedListeners:[], exitNodes:[], rpcPortal:'', networkName:'', networkSecret:'', peers:[], defaultProtocol:'', devName:'', enableEncryption:true, enableIpv6:true, mtu:'1380', latencyFirst:false, enableExitNode:false, noTun:false, useSmoltcp:false, foreignNetworkWhitelist:'*', disableP2p:false, relayAllPeerRpc:false, disableUdpHolePunching:false, disableTcpHolePunching:false, extraRoot:[], extraIdentity:[], extraFlags:[], extraSections:[] });
  const unesc = s => s.replace(/\\(["\\nrt])/g, (_, c) => ({ n:'\n', r:'\r', t:'\t' }[c] || c));
  const scalar = s => { s = s.trim(); if (s.startsWith('"') && s.endsWith('"')) return unesc(s.slice(1, -1)); if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1); return s; };
  function arr(s) { const a = []; const re = /"((?:\\.|[^"\\])*)"|'([^']*)'|([^,\[\]\s][^,]*)/g; let x, inner = s.trim().replace(/^\[/, '').replace(/\]$/, ''); while ((x = re.exec(inner))) a.push(x[1] !== undefined ? unesc(x[1]) : x[2] !== undefined ? x[2] : x[3].trim()); return a.filter(Boolean); }
  function stripComment(line) { let q = null, esc = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (esc) { esc = false; continue; } if (c === '\\' && q === '"') { esc = true; continue; } if (q) { if (c === q) q = null; continue; } if (c === '"' || c === "'") q = c; else if (c === '#') return line.slice(0, i); } return line; }
  function balanced(s) { let q = null, esc = false, sq = 0, cu = 0; for (const c of s) { if (esc) { esc = false; continue; } if (c === '\\' && q === '"') { esc = true; continue; } if (q) { if (c === q) q = null; continue; } if (c === '"' || c === "'") q = c; else if (c === '[') sq++; else if (c === ']') sq--; else if (c === '{') cu++; else if (c === '}') cu--; } return sq <= 0 && cu <= 0 && !q; }
  function parseToml(raw) {
    const m = emptyToml(), lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n'); let sec = 'root', unk = false, i = 0;
    while (i < lines.length) {
      let orig = lines[i], tr = orig.trim(); if (!tr || tr.startsWith('#')) { i++; continue; }
      if (tr.startsWith('[[') && tr.endsWith(']]')) { sec = tr.slice(2, -2).trim(); if (sec !== 'peer') { m.extraSections.push(tr); unk = true; sec = 'unknown'; } else unk = false; i++; continue; }
      if (tr.startsWith('[') && tr.endsWith(']')) { sec = tr.slice(1, -1).trim(); if (!['network_identity','flags'].includes(sec)) { m.extraSections.push(tr); unk = true; sec = 'unknown'; } else unk = false; i++; continue; }
      let logical = orig, guard = 0; while (!balanced(logical) && i + 1 < lines.length && guard++ < 200) logical += '\n' + lines[++i]; i++;
      if (unk || sec === 'unknown') { m.extraSections.push(logical); continue; }
      const clean = stripComment(logical), at = clean.indexOf('='); if (at <= 0) { const bucket = sec === 'flags' ? 'extraFlags' : sec === 'network_identity' ? 'extraIdentity' : 'extraRoot'; m[bucket].push(logical); continue; }
      const key = clean.slice(0, at).trim(), val = clean.slice(at + 1).trim(), text = scalar(val), list = arr(val), bool = /^true$/i.test(val);
      const set = (o, k) => { if (Object.prototype.hasOwnProperty.call(m, k)) m[k] = o; else m[sec === 'root' ? 'extraRoot' : sec === 'flags' ? 'extraFlags' : 'extraIdentity'].push(logical); };
      if (sec === 'root') { const map = { instance_name:['instanceName',text], hostname:['hostname',text], dhcp:['dhcp',bool], ipv4:['ipv4',text], ipv6:['ipv6',text], listeners:['listeners',list], mapped_listeners:['mappedListeners',list], exit_nodes:['exitNodes',list], rpc_portal:['rpcPortal',text] }; if (map[key]) m[map[key][0]] = map[key][1]; else m.extraRoot.push(logical); }
      else if (sec === 'network_identity') { if (key === 'network_name') m.networkName = text; else if (key === 'network_secret') m.networkSecret = text; else m.extraIdentity.push(logical); }
      else if (sec === 'flags') { const map = { default_protocol:['defaultProtocol',text], dev_name:['devName',text], enable_encryption:['enableEncryption',bool], enable_ipv6:['enableIpv6',bool], mtu:['mtu',val], latency_first:['latencyFirst',bool], enable_exit_node:['enableExitNode',bool], no_tun:['noTun',bool], use_smoltcp:['useSmoltcp',bool], foreign_network_whitelist:['foreignNetworkWhitelist',text], disable_p2p:['disableP2p',bool], relay_all_peer_rpc:['relayAllPeerRpc',bool], disable_udp_hole_punching:['disableUdpHolePunching',bool], disable_tcp_hole_punching:['disableTcpHolePunching',bool] }; if (map[key]) m[map[key][0]] = map[key][1]; else m.extraFlags.push(logical); }
      else if (sec === 'peer') { if (key === 'uri') m.peers.push(text); else m.extraFlags.push(logical); }
    }
    return m;
  }
  const q = s => '"' + String(s).replace(/[\\"\n\r\t]/g, c => ({ '\\':'\\\\', '"':'\\"', '\n':'\\n', '\r':'\\r', '\t':'\\t' }[c])) + '"';
  const ta = (k, a) => k + ' = [' + (a.some(x => String(x).trim()) ? '\n' + a.filter(x => String(x).trim()).map(x => '    ' + q(x) + ',').join('\n') + '\n' : '') + ']';
  function serializeToml(m) {
    const o = [], kv = (k, v) => o.push(k + ' = ' + v), sb = (k, v) => kv(k, v ? 'true' : 'false');
    if (m.instanceName) kv('instance_name', q(m.instanceName)); if (m.hostname) kv('hostname', q(m.hostname)); sb('dhcp', m.dhcp); if (m.ipv4) kv('ipv4', q(m.ipv4)); if (m.ipv6) kv('ipv6', q(m.ipv6)); o.push(ta('listeners', m.listeners), ta('mapped_listeners', m.mappedListeners), ta('exit_nodes', m.exitNodes)); if (m.rpcPortal) kv('rpc_portal', q(m.rpcPortal)); o.push(...m.extraRoot, '', '[network_identity]'); kv('network_name', q(m.networkName)); kv('network_secret', q(m.networkSecret)); o.push(...m.extraIdentity);
    m.peers.filter(x => String(x).trim()).forEach(u => o.push('', '[[peer]]', 'uri = ' + q(u))); o.push('', '[flags]'); kv('default_protocol', q(m.defaultProtocol)); kv('dev_name', q(m.devName)); sb('enable_encryption', m.enableEncryption); sb('enable_ipv6', m.enableIpv6); kv('mtu', parseInt(m.mtu, 10) || 1380); sb('latency_first', m.latencyFirst); sb('enable_exit_node', m.enableExitNode); sb('no_tun', m.noTun); sb('use_smoltcp', m.useSmoltcp); kv('foreign_network_whitelist', q(m.foreignNetworkWhitelist)); sb('disable_p2p', m.disableP2p); sb('relay_all_peer_rpc', m.relayAllPeerRpc); sb('disable_udp_hole_punching', m.disableUdpHolePunching); sb('disable_tcp_hole_punching', m.disableTcpHolePunching); o.push(...m.extraFlags, ...m.extraSections); return o.join('\n') + '\n';
  }
  root.ETCodec = { parseArgs, serializeArgs, parseToml, serializeToml };
  if (typeof module !== 'undefined') module.exports = root.ETCodec;
})(typeof window !== 'undefined' ? window : globalThis);
