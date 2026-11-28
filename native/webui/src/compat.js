/* v5 兼容层：把 core 的 JSON 包体翻译成 v4 界面认识的 kv/TSV 文本。
 *
 * 界面是 v4 的（screens.js 直接按 kv 键与制表符列取值），core 只吐 JSON。
 * 这一层是**单向、只读**的：读命令翻译成老形状，写命令只翻译结果里的几个键。
 * 等界面改成直接吃 JSON 之后整份删掉。
 */

function kv(pairs) {
  return pairs.filter(function (p) { return p && p[1] !== undefined && p[1] !== null; })
    .map(function (p) { return p[0] + '=' + String(p[1]); }).join('\n');
}
function flat(obj, prefix, out) {
  out = out || [];
  Object.keys(obj || {}).forEach(function (k) {
    var v = obj[k], key = prefix ? prefix + '_' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, key, out);
    else if (Array.isArray(v)) out.push([key, v.join(',')]);
    // v4 的写命令结果是 0/1（`saved=1`、`created=1`），布尔不能直接 String() 成 "true"。
    else if (typeof v === 'boolean') out.push([key, v ? 1 : 0]);
    else out.push([key, v]);
  });
  return out;
}
function rowsToTsv(rows, cols) {
  return (rows || []).map(function (r) {
    return cols.map(function (c) { return r[c] === undefined || r[c] === null ? '' : String(r[c]); }).join('\t');
  }).join('\n');
}

export function toLegacy(cmd, data, arg) {
  var d = data || {};
  switch (cmd) {
    case 'status': {
      var ks = d.keystore || {}, wd = d.watchdog || {}, kb = d.keybox || {}, at = d.attest || {};
      var injected = !!ks.injected, days = kb.days_left;
      var state = injected ? 'ok' : (ks.running ? 'warn' : 'bad');
      var desc = 'KeyLens · ' + (injected ? '已注入' : '未注入')
        + (days != null ? ' · keybox ' + days + ' 天' : '')
        + (kb.strong_ready ? ' · 根=' + (kb.root_cn || 'Google') : (kb.certs ? ' · 根非 Google' : ''));
      var entries = (d.targets && d.targets.count) || 0;
      var root = d.targets && d.targets.root ? 1 : 0;
      return kv([
        ['state', state],
        ['backend', 'keylens'],
        ['backend_name', 'KeyMint'],
        ['mod_id', 'keylens'],
        ['mod_version', d.version],
        ['target_file', d.target_file],
        ['target_exists', 1],
        ['target_entries', Math.max(0, entries - root)],
        ['keybox_file', d.keybox_file],
        ['keybox_exists', kb.not_after != null ? 1 : 0],
        ['keybox_not_after', kb.not_after],
        ['keybox_days', days],
        ['keystore_pid', ks.pid],
        ['injected', injected ? 1 : 0],
        ['lib_state', d.lib_state],
        ['seed_bytes', (d.seed && d.seed.bytes) || 0],
        ['watchdog', wd.running ? 'alive' : 'dead'],
        ['daemon_alive', wd.running ? 1 : 0],
        ['pif', d.pif ? 'present' : 'absent'],
        ['props_masking', d.props_masking ? 'on' : 'off'],
        ['autosync', d.targets && d.targets.autosync ? 'on' : 'off'],
        ['props_ok', at.props ? 1 : 0],
        ['log_file', d.log_file],
        ['attest_version', at.version],
        ['attest_ids', at.ids],
        ['description', desc],
      ]);
    }
    case 'env': {
      var sys = d.system || {}, tools = d.tools || {}, self = d.self || {};
      return kv([
        ['resetprop', tools.toybox ? 1 : 0],
        ['awk', tools.toybox ? 1 : 0],
        ['root_user', self.uid === 0 ? 0 : 1],
        ['device', sys.device || sys.model || ''],
        ['android', sys.android],
        ['sdk', sys.sdk],
        ['kernel', sys.kernel],
        ['selinux', sys.selinux ? 1 : 0],
        ['build_type', 'user'],
        ['sys_dark', '0'],
      ]);
    }
    case 'contract': {
      var names = (d.commands || []).map(function (c) { return c.name; }).join(' ');
      return kv([['api', d.api], ['version', d.version], ['commands', names]]);
    }
    case 'targets':
      return (d.packages || []).join('\n');
    case 'target-meta':
      return [d.pkg || arg || '', d.pkg || arg || '', 'plain', d.uid === undefined ? '' : d.uid].join('\t');
    case 'apps':
      return (d.packages || []).join('\n');
    case 'icons':
      return rowsToTsv(d.rows, ['pkg', 'b64']);
    case 'log':
      return (d.text || []).join('\n');
    case 'props':
      return rowsToTsv(d.rows, ['name', 'want', 'current', 'status']);
    case 'identity': {
      var seen = {};
      var out = (d.fields || []).map(function (f) { seen[f.key] = 1; return [f.key, f.value]; });
      if (!seen.FINGERPRINT) out.unshift(['FINGERPRINT', d.fingerprint || '']);
      if (!seen.BRAND) out.push(['BRAND', d.brand || '']);
      return kv(out);
    }
    case 'attest-log':
      return rowsToTsv(d.rows, ['ts', 'uid', 'pid', 'kind', 'certs', 'keyblob_bytes', 'pkg']);
    case 'keybox-pool':
      return (d.entries || []).map(function (e) {
        return [e.name, e.not_after, e.days_left, e.active ? 1 : 0, e.status].join('\t');
      }).join('\n');
    case 'backend-info': {
      var names2 = [];
      if (d.keybox_hash) {
        // core 给的是整份 XML 的 sha256 十六进制；旧界面只显示前 16 位。
        names2.push(['keybox_sha16', String(d.keybox_hash).slice(0, 16)]);
      }
      return kv([
        ['backend', d.backend], ['backend_name', d.backend_name],
        ['module_dir', d.module_dir], ['module_version', d.module_version],
        ['target_file', d.target_file], ['target_entries', d.target_entries],
        ['keybox_file', d.keybox_file], ['keybox_exists', d.keybox_exists ? 1 : 0],
        ['keybox_bytes', d.keybox_bytes], ['keybox_mtime', d.keybox_mtime],
      ].concat(names2));
    }
    case 'boot-hash':
      return kv([
        ['mode', d.mode], ['source', d.source], ['configured', d.configured],
        ['effective', d.effective], ['current', d.current], ['status', d.status],
      ]);
    case 'doctor': {
      var head = kv([['checks', d.checks], ['bad', d.bad], ['warn', d.warn], ['skip', d.skip]]);
      return head + '\n' + rowsToTsv(d.rows, ['name', 'status', 'detail', 'hint']);
    }
    case 'backups':
      return rowsToTsv(d.rows, ['name', 'mtime', 'files']);
    case 'keybox-read':
      return d.encoding === 'base64' ? d.keybox : String(d.keybox || '');
    case 'update-fetch':
      return kv([['saved', d.saved ? 1 : 0], ['version', d.version], ['url', d.url], ['bytes', d.bytes], ['sha256', d.sha256]]);
    default:
      return kv(flat(d));
  }
}

export function envelopeText(r) {
  return r && r.ok ? toLegacy(r.cmd, r.data, r.arg) : String((r && r.error && r.error.message) || '命令失败');
}
