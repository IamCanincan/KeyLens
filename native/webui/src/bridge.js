/* KeyLens v5 WebUI transport and data layer. */

import { toLegacy } from './compat.js';

export const QUERY = new URLSearchParams(location.search);
export const MODDIR = QUERY.get('mod') || '/data/adb/modules/keylens';
export const SH = 'sh ' + MODDIR + '/webui.sh';
export const CORE = MODDIR + '/bin/keylens-core';
export const DEMO = QUERY.get('demo') === '1';
export const EXPECT_API = 5;

export const WRITE_CMDS = 'restore-apps remove-apps props-apply props-on props-off '
  + 'identity-save keybox-save keybox-use keybox-delete sync clear-log '
  + 'backup-create backup-restore backup-delete keybox-next autosync-on autosync-off update-fetch update-install';

export const KV_REQUIRED = {
  status: 'state backend backend_name mod_version target_file target_entries keybox_file keybox_exists injected lib_state',
  env: 'resetprop awk root_user',
  contract: 'api commands',
  'backend-info': 'backend backend_name target_file target_entries keybox_file keybox_exists',
  'restore-apps': 'restored',
  'remove-apps': 'removed',
  'identity-save': 'saved fields',
  'props-apply': 'applied mismatch',
  'props-on': 'props_masking',
  'props-off': 'props_masking',
  'autosync-on': 'autosync',
  'autosync-off': 'autosync',
  'keybox-save': 'saved keybox_file keybox_bytes',
  'keybox-use': 'used',
  'keybox-delete': 'deleted',
  sync: 'rc count description',
  'clear-log': 'cleared',
  doctor: 'checks bad warn',
  'update-fetch': 'saved bytes',
  'update-install': 'installed',
  'backup-create': 'created name files',
  'backup-restore': 'restored name',
  'backup-delete': 'deleted name',
};

export const S = {
  status: {}, statusErr: false, env: {}, tab: 'home', sub: '',
  contract: { api: null, commands: '', bad: false, shape: '', checked: false },
  bridge: { kind: '', label: '', seen: [] },
  targets: [], apps: [], targetMeta: {}, listErr: '',
  appsNative: null, appInfo: {}, system: null, systemErr: '', launchable: null, showSysComp: false,
  backendInfo: {}, identity: {}, keyboxPool: [], identityErr: '', keyboxErr: '',
  view: 'apps', search: '', propsOpen: false, doctorOpen: false, updateOpen: false,
  icons: {}, props: [], propsErr: false, boot: null, doctor: null, doctorErr: false,
  log: [], logErr: '', logTail: 0, logPending: false, logFilter: 'all', logQuery: '', tail: 60,
  attest: [], attestErr: false, identityCatalog: [], attestOpen: false, catalogOpen: false, advancedOpen: false,
  update: null, theme: 'auto', edits: {}, loaded: {}, stale: {}, seq: 0,
  backups: [], backupsErr: '', backupsReady: false, backupsPending: false,
};

/* 缓存优先：上次读到的状态先画出来，页面再在后台刷新。
 * 只缓存读命令的结果，不缓存 doctor（体检要新鲜）。 */
function cacheGet(k) {
  try {
    const raw = localStorage.getItem('keylens.cache.' + k + '.v1');
    if (!raw) return null;
    const o = JSON.parse(raw);
    return o && o.v === EXPECT_API ? o.d : null;
  } catch (e) { return null; }
}
function cacheSet(k, d) {
  try { localStorage.setItem('keylens.cache.' + k + '.v1', JSON.stringify({ v: EXPECT_API, d: d })); } catch (e) {}
}
(function hydrate() {
  const st = cacheGet('status'), en = cacheGet('env');
  if (st) { S.status = st; S.loaded.status = true; S.stale.status = true; }
  if (en) { S.env = en; S.loaded.env = true; S.stale.env = true; }
  const id = cacheGet('identity');
  if (id) { S.identity = id; S.loaded.identity = true; S.stale.identity = true; }
  const be = cacheGet('backend');
  if (be) { S.backendInfo = be; S.loaded.backend = true; S.stale.backend = true; }
  const kb = cacheGet('keyboxpool');
  if (kb) { S.keyboxPool = kb; S.loaded.keyboxpool = true; S.stale.keyboxpool = true; }
  const ls = cacheGet('lists');
  if (ls && ls.targets) {
    S.targets = ls.targets; S.targetMeta = ls.targetMeta || {};
    S.apps = ls.apps || []; S.launchable = ls.launchable || null;
    S.loaded.lists = true; S.stale.lists = true;
  }
  const pr = cacheGet('props');
  if (pr) { S.props = pr; S.loaded.props = true; S.stale.props = true; }
  const at = cacheGet('attest');
  if (at) { S.attest = at; S.loaded.attest = true; S.stale.attest = true; }
  const bo = cacheGet('boot');
  if (bo) S.boot = bo;
})();

let BRIDGE = null;
const inflight = {};

export function hasCmd(name) {
  return (' ' + S.contract.commands + ' ').indexOf(' ' + name + ' ') >= 0;
}
export function parseKV(text) {
  var out = {};
  String(text == null ? '' : text).split('\n').forEach(function (line) {
    var i = line.indexOf('=');
    if (i <= 0) return;
    var k = line.slice(0, i);
    if (!(k in out)) out[k] = line.slice(i + 1);
  });
  return out;
}
export function splitLines(text) {
  return String(text == null ? '' : text).split('\n').filter(function (l) { return l.length > 0; });
}
export function b64(str) {
  var bytes = new TextEncoder().encode(String(str));
  var bin = '';
  for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
export function bytesLabel(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
export function timeLabel(epoch) {
  var e = Number(epoch) || 0;
  if (!e) return '从未';
  var d = new Date(e * 1000);
  var p = function (x) { return ('0' + x).slice(-2); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
export function failText(r) {
  if (r && r.timeout) return '命令超时，结果未知';
  var t = String((r && r.text) || '').trim().split('\n').filter(Boolean).slice(-2).join(' ');
  return t || ('命令失败（退出码 ' + ((r && r.code) || '?') + '）');
}

export const BRIDGE_CANDIDATES = ['bridge', 'kernelsu', 'apatch', 'Magisk', 'magisk', 'ksu'];
function ownKeys(o) {
  var a = [];
  try { a = Object.getOwnPropertyNames(o) || []; } catch (e) {}
  return a;
}
function methodsOf(o) {
  return ownKeys(o).filter(function (k) {
    try { return typeof o[k] === 'function'; } catch (e) { return false; }
  });
}
export function findBridge() {
  var seen = [];
  for (var i = 0; i < BRIDGE_CANDIDATES.length; i++) {
    var name = BRIDGE_CANDIDATES[i];
    var obj = null;
    try { obj = window[name]; } catch (e) { obj = null; }
    if (!obj || typeof obj !== 'object') continue;
    var ms = methodsOf(obj);
    seen.push(name + '[' + ms.join(',') + ']');
    if (typeof obj.exec === 'function') return { obj: obj, kind: name, label: name, seen: seen };
  }
  return { obj: null, kind: '', label: '', seen: seen };
}

/* ── demo fixture: lets the same UI be rendered in a desktop browser ── */
function demoResult(cmd, arg) {
  var T = '\t';
  var targets = ['com.android.vending', 'com.eltavine.duckdetector', 'com.google.android.gms', 'com.google.android.gsf'];
  var all = targets.concat(['com.android.settings', 'com.android.systemui', 'app.mihon', 'com.tencent.mm', 'io.legado.app']);
  var body = {
    contract: 'api=1\ncommands=contract status env targets target-meta apps icons log clear-log props props-apply props-on props-off boot-hash restore-apps remove-apps backend-info identity identity-save attest-log keybox-pool keybox-save keybox-read keybox-use keybox-next keybox-delete autosync-on autosync-off backups backup-create backup-restore backup-delete doctor update-fetch update-install',
    status: 'state=warn\nbackend=keylens\nbackend_name=KeyMint\nmod_id=keylens\nmod_version=v4.0.0\ntarget_file=/data/adb/keylens/targets\ntarget_exists=1\ntarget_entries=4\ntarget_writable=1\nkeybox_file=/data/misc/keystore/.kl-keybox.xml\nkeybox_exists=1\nkeybox_bytes=5873\nkeybox_not_after=1794587533000\nkeybox_days=2\nkeystore_pid=7596\ninjected=4\nlib_state=match\nseed_bytes=32\nwatchdog=alive\ndaemon_alive=1\nzygisk=pending\nprops_masking=on\nprops_ok=1\nautosync=on\nlog_file=/data/adb/keylens/keylens.log\nlog_bytes=934\nlog_lines=22\ndescription=KeyLens · 已注入 · keybox 2 天',
    env: 'resetprop=1\nawk=1\nroot_user=0\ndevice=XQ-DQ72\nandroid=17\nsdk=37\nbuild_type=user\nsys_dark=0',
    'backend-info': 'backend=keylens\nbackend_name=KeyMint\nmodule_dir=/data/adb/modules/keylens\nmodule_version=v4.0.0\ntarget_file=/data/adb/keylens/targets\ntarget_entries=4\nkeybox_file=/data/misc/keystore/.kl-keybox.xml\nkeybox_exists=1\nkeybox_bytes=5873\nkeybox_hash_algo=sha256\nkeybox_hash=710ba7f49e8c468bcc73508e845aeb958b473d41c237373d846b55a7a17370f3\nkeybox_not_after=1794587533000\nkeybox_days=2',
    targets: targets.join('\n'),
    'target-meta': targets.map(function (p) { return p + T + p + T + 'plain' + T + '10099'; }).join('\n'),
    apps: all.join('\n'),
    'apps system': ['com.android.vending', 'com.google.android.gms', 'com.google.android.gsf', 'com.android.settings', 'com.android.systemui'].join('\n'),
    'apps launchable': ['com.android.settings', 'com.android.vending', 'app.mihon', 'io.legado.app', 'com.tencent.mm'].join('\n'),
    identity: 'FINGERPRINT=google/blazer_beta/blazer:CANARY/ZP11.261016.008/16754936:user/release-keys\nMANUFACTURER=Google\nMODEL=Pixel 10 Pro\nSECURITY_PATCH=2026-11-05\nOS_VERSION=170000\nOS_PATCH=202611\nVENDOR_PATCH=20261105\nBOOT_PATCH=20261105\nDEVICE_INITIAL_SDK_INT=36\nPROP_OVERRIDES=\nspoofBuild=true\nspoofProps=true\nspoofVendingBuild=true',
    props: [
      'ro.boot.vbmeta.digest\t288de4e97bc86ff5b2ba294ee024142427d108dc23073eb0ef0857d924ea01c9\t288de4e97bc86ff5b2ba294ee024142427d108dc23073eb0ef0857d924ea01c9\tok',
      'ro.boot.verifiedbootstate\tgreen\tgreen\tok',
      'ro.boot.flash.locked\t1\t1\tok',
      'ro.debuggable\t0\t0\tok',
      'ro.build.type\tuser\tuser\tok',
    ].join('\n'),
    'boot-hash': 'mode=auto\nsource=seed\nconfigured=\neffective=288de4e97bc86ff5b2ba294ee024142427d108dc23073eb0ef0857d924ea01c9\ncurrent=288de4e97bc86ff5b2ba294ee024142427d108dc23073eb0ef0857d924ea01c9\nstatus=ok',
    'keybox-pool': '710ba7f49e8c468b.xml\t1794587533000\t2\t1\tvalid',
    doctor: 'checks=13\nbad=0\nwarn=2\nskip=0\n权限\tok\t以 root 运行\t\n模块身份\tok\tid=keylens · v4.0.0\t\n种子\tok\t32 字节\t\n软件库\tok\t模块库与正在使用的库一致\t\nkeystore2\tok\tpid=7596 · 已注入\t\n旧名残留\tok\tclean\t\nkeybox\twarn\t还有 2 天到期\t到期前换 keybox\nkeybox池\tok\t1 份\t\n目标名单\tok\t4 个包\t\n属性\tok\tvbmeta/boot/locked 一致\t\nwatchdog\tok\tpid=7443\t\nzygisk\twarn\t还是旧 keylens_keymint 进程\t重启手机\n版本\tok\tv4.0.0\t',
    log: ['2026-11-11 23:15:08 keylens service start', 'warning: selected keybox expires soon', 'watchdog started', '2026-11-11 23:15:11 keylens service done', 'watchdog: hook active pid=7596'].join('\n'),
    backups: '20261112-004500\t1794415500\t4\n20261111-231000\t1794400200\t3',
  };
  if (cmd === 'apps' && arg === 'system') return { errno: 0, stdout: body['apps system'] };
  if (cmd === 'apps' && arg === 'launchable') return { errno: 0, stdout: body['apps launchable'] };
  if (cmd === 'icons') return { errno: 1, stdout: '', stderr: 'demo no icons' };
  if (cmd === 'attest-log') return { errno: 0, stdout: '1794487019\t10099\t27514\tgenerate\t5\t300\n1794487000\t10101\t28000\timport\t5\t298' };
  if (cmd === 'keybox-read') return { errno: 0, stdout: '<Key algorithm="ecdsa"><PrivateKey>demo</PrivateKey></Key>' };
  if (cmd === 'restore-apps') return { errno: 0, stdout: 'restored=1\n' };
  if (cmd === 'remove-apps') return { errno: 0, stdout: 'removed=1\n' };
  if (cmd === 'props-apply') return { errno: 0, stdout: 'applied=5\nmismatch=0\n' };
  if (cmd === 'props-on' || cmd === 'props-off') return { errno: 0, stdout: 'props_masking=' + (cmd === 'props-on' ? 'on' : 'off') + '\n' };
  if (cmd === 'autosync-on' || cmd === 'autosync-off') return { errno: 0, stdout: 'autosync=' + (cmd === 'autosync-on' ? 'on' : 'off') + '\n' };
  if (cmd === 'identity-save') return { errno: 0, stdout: 'saved=1\nfields=10\n' };
  if (cmd === 'keybox-save') return { errno: 0, stdout: 'saved=1\nkeybox_file=/data/misc/keystore/.kl-keybox.xml\nkeybox_bytes=5873\n' };
  if (cmd === 'keybox-use') return { errno: 0, stdout: 'used=1\n' };
  if (cmd === 'keybox-delete') return { errno: 0, stdout: 'deleted=1\n' };
  if (cmd === 'clear-log') return { errno: 0, stdout: 'cleared=1\n' };
  if (cmd === 'update-fetch') return { errno: 0, stdout: 'saved=/data/adb/modules/keylens/update.zip\nbytes=12345678\n' };
  if (cmd === 'update-install') return { errno: 0, stdout: 'installed=1\nzip=/data/adb/modules/keylens/update.zip\nhow=ksud\n' };
  if (cmd === 'backup-create') return { errno: 0, stdout: 'created=1\nname=20261112-010000\nfiles=4\n' };
  if (cmd === 'backup-restore') return { errno: 0, stdout: 'restored=1\nname=' + String(arg || '') + '\npre_restore=20261112-010001-pre-restore\n' };
  if (cmd === 'backup-delete') return { errno: 0, stdout: 'deleted=1\nname=' + String(arg || '') + '\n' };
  return { errno: 0, stdout: body[cmd] == null ? '' : body[cmd] };
}

var cbSeq = 0;
function execFull(full, cmd) {
  return new Promise(function (resolve) {
    var done = false, timer = null, callback = null, sync;
    function finish(v) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (callback) delete window[callback];
      v = v || {};
      resolve({ errno: Number(v.errno) | 0, stdout: String(v.stdout == null ? '' : v.stdout),
        stderr: String(v.stderr == null ? '' : v.stderr), timeout: !!v.timeout });
    }
    timer = setTimeout(function () { finish({ errno: 124, stdout: '', stderr: '命令超时', timeout: true }); },
      cmd === 'update-fetch' ? 180000 : (cmd === 'keybox-save' || cmd === 'keybox-use') ? 60000 : 30000);
    if (S.bridge.kind === 'ksu') {
      callback = 'kl_cb_' + (cbSeq++) + '_' + Date.now();
      window[callback] = function (errno, stdout, stderr) {
        finish({ errno: errno, stdout: stdout, stderr: stderr });
      };
      try { BRIDGE.exec(full, '{}', callback); }
      catch (e) { finish({ errno: 1, stderr: String((e && e.message) || e) }); }
      return;
    }
    try { sync = BRIDGE.exec(full, function (v) { finish(v); }); }
    catch (e) { finish({ errno: 1, stderr: String((e && e.message) || e) }); return; }
    if (sync !== undefined) finish(sync);
  });
}
function execCore(cmd, tail = '') {
  const full = "KEYLENS_MODDIR='" + MODDIR + "' " + CORE + ' ' + cmd + tail;
  return execFull(full, cmd);
}
/* core 只吐 JSON 包体；这里把成功的包体翻成 v4 文本，失败的包体还原成退出码+消息。 */
function fromJson(cmd, text) {
  var env;
  try { env = JSON.parse(text); } catch (e) { return null; }
  if (!env || typeof env !== 'object' || !('ok' in env)) return null;
  if (env.ok) return { errno: 0, stdout: toLegacy(cmd, env.data) };
  var code = env.error && env.error.code;
  var rc = code === 'E_USAGE' ? 2 : (code === 'E_UNKNOWN_COMMAND' ? 2 : 1);
  return { errno: rc, stdout: '', stderr: String((env.error && env.error.message) || code || '命令失败') };
}
function run(cmd, arg, { shellOnly = false } = {}) {
  if (DEMO) return Promise.resolve(demoResult(cmd, arg));
  if (!BRIDGE) return Promise.resolve({ errno: 1, stdout: '', stderr: '桥接未就绪' });
  var tail = arg != null && arg !== '' ? " '" + String(arg).replace(/'/g, "'\\''") + "'" : '';
  return execCore(cmd, tail).then(function (r) {
    if (r && r.errno === 0) {
      var conv = fromJson(cmd, r.stdout);
      if (conv) return conv;
    }
    return r;
  });
}
function kvMissing(cmd, text) {
  var need = KV_REQUIRED[cmd];
  if (!need) return null;
  var kv = parseKV(text), miss = [];
  need.split(' ').forEach(function (k) { if (k && !(k in kv)) miss.push(k); });
  return miss.length ? miss : null;
}
export function call(cmd, arg, options) {
  if (S.contract.bad && (' ' + WRITE_CMDS + ' ').indexOf(' ' + cmd + ' ') >= 0) {
    return Promise.reject(new Error(S.contract.shape || '命令层契约不匹配，已拒绝写入'));
  }
  return run(cmd, arg, options).then(function (r) {
    var res = { ok: r.errno === 0, code: r.errno, text: r.errno === 0 ? r.stdout : [r.stdout, r.stderr].filter(Boolean).join('\n'), timeout: !!r.timeout };
    if (!res.ok && /未知命令/.test(String(res.text || ''))) {
      S.contract.bad = true;
      S.contract.shape = '命令层不认识「' + cmd + '」—— 界面与命令层不是同一版';
    }
    if (res.ok) {
      var miss = kvMissing(cmd, res.text);
      if (miss) {
        res.ok = false; res.shape = true;
        res.text = '命令层返回格式不一致（' + cmd + ' 缺少 ' + miss.join('、') + '）';
        S.contract.bad = true; S.contract.shape = res.text;
      }
    }
    return res;
  });
}
export function attachBridge(hit) {
  BRIDGE = hit && hit.obj ? hit.obj : null;
  S.bridge = { kind: hit ? hit.kind : '', label: hit ? hit.label : '', seen: hit ? hit.seen : [] };
}
export function checkContract() {
  return call('contract').then(function (r) {
    S.contract.checked = true;
    if (!r.ok) { S.contract.api = null; S.contract.bad = true; S.contract.shape = r.text; return; }
    var kv = parseKV(r.text);
    S.contract.api = kv.api || null;
    S.contract.commands = kv.commands || '';
    S.contract.shape = '';
    S.contract.bad = (S.contract.api !== String(EXPECT_API));
  }, function () { S.contract.checked = true; });
}

function nativePm() {
  if (typeof window === 'undefined') return null;
  const k = window.ksu;
  if (!k) return null;
  try {
    if (typeof k.pm === 'function') {
      const pm = k.pm();
      if (pm && typeof pm.listPackages === 'function' && typeof pm.getPackagesInfo === 'function') return pm;
    }
    if (typeof k.listPackages === 'function' && typeof k.getPackagesInfo === 'function') return k;
  } catch (e) {}
  return null;
}
export function useNativeApps() {
  const pm = nativePm();
  if (!pm) return false;
  let names, infos;
  try { names = JSON.parse(pm.listPackages('all')); } catch (e) { return false; }
  if (!Array.isArray(names) || !names.length) return false;
  try { infos = JSON.parse(pm.getPackagesInfo(JSON.stringify(names))); } catch (e) { return false; }
  if (!Array.isArray(infos)) return false;
  const by = {};
  infos.forEach(function (i) {
    if (!i || !i.packageName || i.error) return;
    const prev = by[i.packageName];
    if (!prev || (prev.userId !== 0 && i.userId === 0)) by[i.packageName] = i;
  });
  const sys = [], user = [];
  names.forEach(function (n) {
    const i = by[n] || {};
    const isSys = i.isSystem === true;
    (isSys ? sys : user).push(n);
    S.appInfo[n] = { label: i.appLabel || '', isSystem: isSys };
    S.icons[n] = { label: i.appLabel || '', src: 'ksu://icon/' + encodeURIComponent(n) };
  });
  S.appsNative = names.slice();
  S.apps = user.sort();
  S.system = sys.sort();
  return true;
}
export function loadStatus() {
  return call('status').then(function (r) {
    S.statusErr = !r.ok;
    if (r.ok) {
      S.status = parseKV(r.text);
      cacheSet('status', S.status);
    }
  }, function () { S.statusErr = true; });
}
export function loadEnv() { return call('env').then(function (r) { if (r.ok) { S.env = parseKV(r.text); cacheSet('env', S.env); } }); }
export function loadBackend() { return call('backend-info').then(function (r) { if (r.ok) { S.backendInfo = parseKV(r.text); cacheSet('backend', S.backendInfo); } }); }
export function loadIdentity() {
  return call('identity').then(function (r) {
    S.identity = r.ok ? parseKV(r.text) : {}; S.identityErr = r.ok ? '' : failText(r);
    if (r.ok) cacheSet('identity', S.identity);
  }, function (e) { S.identity = {}; S.identityErr = String(e); });
}
export function loadKeyboxPool() {
  return call('keybox-pool').then(function (r) {
    S.keyboxPool = r.ok ? splitLines(r.text).map(function (line) {
      var f = line.split('\t');
      return { file: f[0] || '', notAfter: f[1] || '', days: f[2] || '', active: f[3] === '1', status: f[4] || '' };
    }) : [];
    S.keyboxErr = r.ok ? '' : failText(r);
    if (r.ok) cacheSet('keyboxpool', S.keyboxPool);
  }, function (e) { S.keyboxPool = []; S.keyboxErr = String(e); });
}
let backupRequest = null;
export function loadBackups() {
  if (backupRequest) return backupRequest;
  S.backupsPending = true;
  function finish(error, text) {
    if (backupRequest !== request) return false;
    backupRequest = null;
    S.backupsPending = false;
    S.backupsErr = error;
    S.loaded.backups = S.backupsReady = !error;
    if (!error) S.backups = splitLines(text).map(function (line) {
      const f = line.split('\t');
      return { name: f[0] || '', mtime: Number(f[1] || 0) || 0, files: Number(f[2] || 0) || 0 };
    });
    return true;
  }
  const request = call('backups').then(function (r) {
    return finish(r.ok ? '' : failText(r), r.text);
  }, function (e) { return finish(String(e)); });
  backupRequest = request;
  return request;
}
export function invalidateBackups() {
  backupRequest = null;
  S.loaded.backups = S.backupsReady = S.backupsPending = false;
  S.backupsErr = '';
}
function parseTargetMeta(text) {
  const entries = Object.create(null);
  for (const row of splitLines(text)) {
    const [name, base, kind, detail] = row.split('\t');
    if (name && detail !== undefined) entries[name] = { base, kind: kind || 'plain', detail };
  }
  return entries;
}

async function loadTargets(errors) {
  if (!DEMO && BRIDGE) {
    // The native command emits a row for every target, including uninstalled packages.
    const result = await execCore('target-meta');
    if (result.errno === 0) {
      S.targetMeta = parseTargetMeta(result.stdout);
      S.targets = Object.keys(S.targetMeta).sort();
      return;
    }
    if (result.timeout) {
      errors.push('target-meta: ' + failText(result));
      return;
    }
  }
  // Keep the separate list on fallback: old shell metadata can omit targets.
  const [targets, meta] = await Promise.all([
    call('targets'), call('target-meta', undefined, { shellOnly: true }),
  ]);
  if (targets.ok) S.targets = splitLines(targets.text);
  else errors.push('targets: ' + failText(targets));
  if (meta.ok) S.targetMeta = parseTargetMeta(meta.text);
  else errors.push('target-meta: ' + failText(meta));
}

export function loadLists() {
  const errs = [];
  const jobs = [loadTargets(errs)];
  if (!S.loaded.appInventory) {
    if (S.appsNative) {
      S.appsNative.forEach(function (name) { delete S.icons[name]; });
      S.appsNative = null;
      S.appInfo = {};
      S.system = null;
      S.loaded.system = false;
    }
    S.loaded.appInventory = useNativeApps();
    if (!S.loaded.appInventory) jobs.push(call('apps').then(function (r) {
      if (r.ok) {
        S.apps = splitLines(r.text);
        S.appsNative = null;
        S.loaded.appInventory = true;
      }
      if (!r.ok) errs.push('apps: ' + failText(r));
    }));
  }
  return Promise.all(jobs).then(function () {
    S.listErr = errs.join('；');
    if (S.targets.length) cacheSet('lists', {
      targets: S.targets, targetMeta: S.targetMeta, apps: S.apps, launchable: S.launchable,
    });
  });
}
export function loadSystem() {
  if (S.appsNative && S.system) { S.systemErr = ''; return Promise.resolve(); }
  return call('apps', 'system').then(function (r) {
    S.system = r.ok ? splitLines(r.text) : null;
    S.systemErr = r.ok ? '' : '读不到';
  }, function () { S.system = null; S.systemErr = '读不到'; });
}
export function loadProps() {
  return call('props').then(function (r) {
    S.propsErr = !r.ok;
    S.props = r.ok ? splitLines(r.text).map(function (line) {
      var f = line.split('\t');
      return { name: f[0] || '', cur: f[1] || '', want: f[2] || '', st: f[3] || 'missing' };
    }) : [];
    if (r.ok) cacheSet('props', S.props);
  }, function () { S.props = []; S.propsErr = true; });
}
export function loadBoot() {
  return call('boot-hash').then(function (r) {
    S.boot = r.ok ? parseKV(r.text) : null;
    if (r.ok) cacheSet('boot', S.boot);
  }, function () { S.boot = null; });
}
export function loadDoctor() {
  return call('doctor').then(function (r) {
    S.doctorErr = !r.ok;
    var rows = [];
    if (r.ok) splitLines(r.text).forEach(function (l) { if (l.indexOf('\t') > 0) rows.push(l.split('\t')); });
    S.doctor = { kv: r.ok ? parseKV(r.text) : {}, rows: rows };
  }, function () { S.doctorErr = true; S.doctor = { kv: {}, rows: [] }; });
}
let logRequest = null;
export function loadLog() {
  const tail = S.tail;
  if (logRequest && logRequest.tail === tail) return logRequest.promise;
  const request = { tail: tail };
  logRequest = request;
  S.logPending = true;
  function finish(error, text) {
    if (logRequest !== request) return false;
    logRequest = null;
    S.logPending = false;
    S.logErr = error;
    S.loaded.log = !error;
    if (!error) {
      S.log = splitLines(text);
      S.logTail = tail;
    }
    return true;
  }
  request.promise = call('log', String(tail)).then(function (r) {
    return finish(r.ok ? '' : failText(r), r.text);
  }, function (e) { return finish(String(e)); });
  return request.promise;
}
export function invalidateLog(cleared) {
  logRequest = null;
  S.loaded.log = S.logPending = false;
  if (cleared) {
    S.log = [];
    S.logTail = 0;
    S.logErr = '';
  }
}
export function loadAttest() {
  return call('attest-log', '80').then(function (r) {
    S.attestErr = !r.ok;
    S.attest = r.ok ? splitLines(r.text).map(function (l) {
      var f = l.split('\t');
      return { sec: Number(f[0]) || 0, uid: f[1] || '', pid: f[2] || '', kind: f[3] || '', certs: f[4] || '', bytes: f[5] || '', pkg: f[6] || '' };
    }) : [];
    if (r.ok) cacheSet('attest', S.attest);
  }, function () { S.attestErr = true; S.attest = []; });
}
export function loadIcons(pkgs) {
  if (!pkgs.length || (S.contract.checked && !hasCmd('icons'))) return Promise.resolve();
  return call('icons', pkgs.join(',')).then(function (r) {
    if (!r.ok) return;
    splitLines(r.text).forEach(function (line) {
      var f = line.split('\t');
      if (f.length >= 3 && f[0]) S.icons[f[0]] = { label: f[1] || '', src: f[2] };
    });
  }, function () {});
}
// Mark stale immediately. Only a consumer waits for an earlier read.
export function invalidateData(keys = Object.keys(inflight)) {
  keys.forEach(function (key) { S.stale[key] = Symbol(); });
}
export function ensure(what) {
  if (what === 'log') {
    if (logRequest || !S.loaded.log || S.logTail !== S.tail) return loadLog();
    return Promise.resolve(false);
  }
  if (what === 'backups') {
    if (backupRequest || !S.loaded.backups) return loadBackups();
    return Promise.resolve(false);
  }
  const stale = S.stale[what];
  const pending = inflight[what];
  if (pending) {
    if (pending.stale === stale) return pending.promise;
    const retry = function () { return ensure(what); };
    return pending.promise.then(retry, retry);
  }
  if (S.loaded[what] && !stale && !(what === 'status' && S.statusErr)) return Promise.resolve(false);
  const read = {
    status: loadStatus, env: loadEnv, backend: loadBackend, lists: loadLists, system: loadSystem,
    props: loadProps, boot: loadBoot, doctor: loadDoctor, attest: loadAttest,
    identity: loadIdentity, keyboxpool: loadKeyboxPool,
  }[what];
  if (!read) return Promise.resolve(false);
  const promise = read().then(function () {
    S.loaded[what] = true;
    if (S.stale[what] === stale) S.stale[what] = false;
    return true;
  }).finally(function () { delete inflight[what]; });
  inflight[what] = { stale: stale, promise: promise };
  return promise;
}
export const UPDATE_REPO = 'IamCanincan/KeyLens';
export const IDENTITIES_URL = 'https://raw.githubusercontent.com/IamCanincan/KeyLens/main/identities.json';
export function versionParts(v) {
  return String(v || '').replace(/^v/i, '').split(/[.\-+]/).map(function (x) { return parseInt(x, 10) || 0; });
}
export function isNewer(a, b) {
  var x = versionParts(a), y = versionParts(b);
  for (var i = 0; i < Math.max(x.length, y.length); i++) {
    var p = x[i] || 0, q = y[i] || 0;
    if (p !== q) return p > q;
  }
  return false;
}
export function checkUpdate() {
  if (DEMO) {
    S.update = { state: 'ok', tag: 'v4.0.0', current: 'v4.0.0', newer: false };
    return Promise.resolve(S.update);
  }
  S.update = { state: 'checking' };
  var cur = (S.status && S.status.mod_version) || '';
  return fetch('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest',
    { headers: { Accept: 'application/vnd.github+json' } })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (j) {
      var tag = String(j.tag_name || '').trim();
      var asset = (j.assets || []).filter(function (a) { return /\.zip$/i.test(String(a.name || '')); })[0] || {};
      S.update = {
        state: 'ok', tag: tag, url: String(asset.browser_download_url || ''), size: Number(asset.size || 0),
        notes: String(j.body || '').slice(0, 6000), current: cur, newer: isNewer(tag, cur),
        page: String(j.html_url || ''),
      };
      return S.update;
    }, function (e) {
      S.update = { state: 'err', msg: String((e && e.message) || e) };
      return S.update;
    });
}
