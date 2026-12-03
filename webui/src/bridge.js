/*=============================================================================
 * webui/src/bridge.js — 传输层与数据层
 *
 * 这一份是从线上跑着的那版里搬过来的判据，不是重新发明的：
 *  - 桥接探测要把**看到的全部**记下来（连不上时界面要能自证扫了哪些名字）；
 *  - 契约号对不上就停写，而不是拿旧解析画新数据；
 *  - 每条命令的返回形状要校验（缺键 = 版本不匹配），停在传输层这一处，
 *    以后多加一个写入口就少漏一个。
 *===========================================================================*/

export const QUERY = new URLSearchParams(location.search);
export const MODDIR = QUERY.get('mod') || '/data/adb/modules/keylens';
export const SH = 'sh ' + MODDIR + '/webui.sh';
export const DEMO = QUERY.get('demo') === '1';
/* 台架专用的两个开关，只在 demo=1 时有效：真机界面永远走不到这里。
   backend 决定假数据是哪一家后端（三家各自的能力面只有切过去才画得出来），
   fail 用来把某一条读取打成失败（"读不到"必须和"是空的"长得不一样）。 */
export const DEMO_BACKEND = DEMO ? (QUERY.get('backend') || 'omk') : '';
export const DEMO_FAIL = DEMO ? (QUERY.get('fail') || '') : '';
/* conflict=1：三家都"启用"，用来把互斥横幅那一条画出来给台架看 —— 那是模块
   停写的状态，平时真机上碰不到，不造就没有任何证据它渲染得对。 */
export const DEMO_CONFLICT = DEMO && QUERY.get('conflict') === '1';
/* ?omk=dead：把 OMK 两个 daemon 与 keystore2 注入都打成异常，验运行状态卡的红态。
   真机上故意杀 daemon 才能造，台架里不值得为它动设备。 */
const DEMO_OMK_DEAD = DEMO && QUERY.get('omk') === 'dead';
/* ?noresetprop=1：这台机上没有 resetprop（env 会报 resetprop=0）。
   台架靠它画"那颗按钮点不动"的形状 —— 界面以前根本不读这个能力。 */
const DEMO_NORESPROP = DEMO && QUERY.get('noresetprop') === '1';
/* ?slow=<命令>：只给台架看加载页 —— 把某条读命令延后 900ms，骨架屏才有机会上屏。 */
const DEMO_SLOW = DEMO ? (QUERY.get('slow') || '') : '';

/* 界面期望的契约号。命令层只加命令、不改输出形状时这个号不动 —— 涨号会让手机上
   正在跑的旧界面当场判"契约不符"并停写。 */
export const EXPECT_API = 4;

/* 写命令：契约不符时全部拒绝。新增写入口必须同时加进这里。 */
export const WRITE_CMDS = 'props-apply props-on props-off props-boot-hash restore-app restore-apps \
remove-apps set-mode teesim-save teesim-save-overrides omk-save-injector omk-save-config tricky-save-patch \
tricky-drop-patch keybox-save sync clear-log omk-restart teesim-profile-new teesim-profile-del backup-restore update-install';

/* 每条命令必须出现的键 —— 这张表是从线上那版抄的，键名以真机 `webui.sh status`
   的实际输出为准。自己凭想象写一份的后果：每条命令都会被判"形状不符"，
   契约闸门随即停写，整个界面变成只读。
   TSV 输出的命令（props / targets / apps / icons / log / teesim-profiles /
   tricky-patches / excluded）没有键，一律留空 —— 给它们编一个 required 键
   等于永远判失败。 */
export const KV_REQUIRED = {
  status: 'state backend mod_version target_file target_exists daemon_alive',
  env: 'resetprop awk base64 inotify_mode root_user',
  contract: 'api commands',
  'boot-hash': 'mode configured source effective current status',
  sync: 'rc count description',
  'restore-app': 'restored',
  'restore-apps': 'restored',
  'remove-apps': 'removed',
  'set-mode': 'changed',
  'teesim-save': 'saved fields',
  'teesim-save-overrides': 'saved fields',
  'omk-save-injector': 'saved fields',
  'omk-save-config': 'saved fields',
  'tricky-save-patch': 'saved fields',
  'keybox-save': 'saved keybox_file keybox_bytes',
  'tricky-drop-patch': 'dropped scope',
  'teesim-profile-new': 'created profile',
  'teesim-profile-del': 'removed profile',
  'backend-info': 'backend backend_name target_file target_entries keybox_file keybox_exists',
  'props-apply': 'applied mismatch',
  'props-on': 'props_masking',
  'props-off': 'props_masking',
  'props-boot-hash': 'saved mode applied current',
  'clear-log': 'cleared',
  'tee-status': 'present',
  'omk-restart': 'restarted trigger',
  doctor: 'checks bad warn',
  'backup-restore': 'restored name',
  'update-fetch': 'saved bytes',
  'update-install': 'installed',
};

export const BRIDGE_CANDIDATES = ['bridge', 'kernelsu', 'apatch', 'Magisk', 'magisk', 'ksu'];

function ownKeys(o) {
  var a = [];
  try { a = Object.getOwnPropertyNames(o) || []; } catch (e) {}
  return a;
}
export function methodsOf(o) {
  return ownKeys(o).filter(function (k) {
    try { return typeof o[k] === 'function'; } catch (e) { return false; }
  });
}

/* 找桥：不只"找一个能用的"，把看到的全部留下 —— 排查时"扫了哪些名字、各自有
   什么方法"比"失败了"有用。 */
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

export const S = {
  /* 每个字段都要有读它的地方 —— 曾经躺着但已没人用的那几个
     （appsSrc / selectMode / selected / targetSet / targetBaseSet / logSig）随
     多选与撤销那套界面一起退役，留在这里只会被下一个人当成"还有这条路子"。 */
  status: {}, env: {}, tab: 'home', sub: '',
  contract: { api: null, commands: '', bad: false, shape: '', checked: false },
  bridge: { kind: '', label: '', seen: [] },
  targets: [], apps: [], targetMeta: {}, listErr: '',
  /* 非 null = 这一帧的包名/显示名/是不是系统应用来自 KernelSU 的原生 pm（见 useNativeApps），
     null = 走命令层。图标 src 也因此可能是 `ksu://icon/…` 而不是模块里的文件。 */
  appsNative: null, appInfo: {},
  /* null = 「系统应用」那一档还没读过（点开才读，见 loadSystem） */
  system: null, systemErr: '',
  /* 有启动器入口的包（平台的"这是个应用"判据）；null = 没取到，此时不筛、照全列 */
  launchable: null, showSysComp: false,
  backendInfo: {}, profiles: [], teeStatus: null, teeWhy: '', trickyPatches: [],
  /* 三家后端的版本与能力（`backends` 一条命令给全）。rows=[] 且 err=false = 老命令层
     没有这条命令 —— 主页那张矩阵会退回 status 的三个状态键，别把缺失当成"未安装"。 */
  backends: { rows: [], err: false },
  view: 'targets', search: '',
  profile: 'default', scope: 'global', overrides: [],
  propsOpen: false,
  /* 三处长列表的收起状态（一处机制，见 screens.js 的 foldButton）：
     属性对照与体检结果默认**收起**（一致/正常的行没有信息量，留着只是把主页撑高一屏）；
     名单那一屏默认**展开**（列表就是这一页要给人看的东西，收起是用户主动要的）。
     都用"默认值 + 取反"的写法存，所以 listOpen 的初值就是 true。 */
  doctorOpen: false, listOpen: true,
  /* 更新日志（发布说明）默认收起：它可能上千字，展开是用户要看才展开。
     和体检/名单那几处同一套「默认值 + 取反」写法。 */
  updateOpen: false,
  /* 「继续显示」点开的进度（0 = 还没点过，用默认上限）。存这里而不是闭包变量，
     整页重画才不会把它抹回 200 行。 */
  shownLimit: 0,
  icons: {}, log: [], logErr: false, logFilter: 'all', logQuery: '', tail: 60, props: [], propsErr: false, boot: null,
  excluded: [], update: null, theme: 'auto', doctor: null, doctorErr: false, backups: [], backupsErr: false,
  /* 正在输入但还没保存的表单值（key = 命令 + '|' + 字段）。整页重建（写入后的
     reloadAll、切视图、换 profile）以前会把它一并抹掉：OMK 那一页有两份 toml 表单，
     存一份就把另一份正在粘的内容吃掉；keybox 页粘完整份再点 profile 芯片也一样没。
     只在"同一页重建"时存活，换页与保存成功都会清（见 screens.js 的 captureEdits）。 */
  edits: {},
  loaded: {}, seq: 0,
};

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
    if (!(k in out)) out[k] = line.slice(i + 1);   // 重复键取第一条
  });
  return out;
}
export function splitLines(text) {
  return String(text == null ? '' : text).split('\n').filter(function (l) { return l.length > 0; });
}
export function b64(str) {
  var s = String(str), out = '';
  for (var i = 0; i < s.length; i++) out += '%' + ('00' + s.charCodeAt(i).toString(16)).slice(-2);
  return btoa(unescape(decodeURIComponent(escape(out))));
}
export function bytesLabel(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
export function timeLabel(epoch) {
  /* 三种情况要分开：读不到（status 那次失败，键根本不在）/ 命令层报 0（确实没写过）/
     一个时间戳。以前前两种都印「从未」—— 读不到却说得像"从来没写过"。 */
  if (epoch == null || epoch === '') return '读不到';
  var e = Number(epoch) || 0;
  if (!e) return '从未';
  var d = new Date(e * 1000);
  var p = function (x) { return ('0' + x).slice(-2); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
export function failText(r) {
  /* 这里不许承诺"已经重读了"：failText 也被读取失败的提示复用，而那条路上
     没有人重读。承诺由 write() 在真的重读时自己补上（见 screens.js）。 */
  if (r && r.timeout) return '命令超时（30 秒未返回），结果未知';
  var t = String((r && r.text) || '').trim().split('\n').filter(Boolean).slice(-2).join(' ');
  return t || ('命令失败（退出码 ' + ((r && r.code) || '?') + '）');
}

/* daemon_alive 是三态，不是两态：读不到 ≠ 没在跑。
   以前两处都写 `st.daemon_alive + ' 个进程'`，开机那次 status 读失败时
   功能菜单直接打出「undefined 个进程」，而红态判据 `=== '0'` 又不成立，
   于是同一屏上"undefined 个进程"还配着绿色 ok。 */
export function daemonLabel(st) {
  var v = st && st.daemon_alive;
  if (v == null || v === '') return '运行状态读不到';
  return v === '0' ? '守护进程未运行' : v + ' 个进程';
}
export function daemonDown(st) {
  var v = st && st.daemon_alive;
  return v == null || v === '' || v === '0';
}
/* 同理的另一个三态：伪装开关。读不到时报"读不到"，不许默认成"已关闭" ——
   那一行是用户决定要不要动属性的前提。 */
export function propsMaskLabel(st) {
  var v = st && st.props_masking;
  if (v == null || v === '') return '开机写入状态读不到';
  return v === 'on' ? '开机写入已开启' : '开机写入已关闭';
}

/* 桥接的调用形状按管理器分叉，这里踩过一次大的：
 *   · KernelSU 主线（me.weishu.kernelsu）的 exec(cmd, optionsJson, **回调函数名字符串**)
 *     —— 第三个参数给函数对象的话，它不认，回调永远不触发，界面就停在"只有框架"，
 *     30 秒后才报超时。这是从**机上能用的那一版**里抠出来的形状。
 *   · 其余（APatch / Magisk）：exec(cmd, callback)，或同步直接返回 {errno, stdout}。
 * 台架以前走 ?demo=1，压根不经过这条路 —— 所以这个 bug 台架永远看不见。
 * 现在由 tools/replay-check.mjs 用真机数据 + 真形状（函数名回调）驱动整页。 */
var cbSeq = 0;

function run(cmd, arg) {
  if (DEMO) {
    var r = demoResult(cmd, arg);
    /* 台架专用：把指定命令延后 900ms，骨架加载页才会被拍到/断言到 */
    if (DEMO_SLOW && DEMO_SLOW === cmd) {
      return new Promise(function (res) { setTimeout(function () { res(r); }, 900); });
    }
    return Promise.resolve(r);
  }
  if (!BRIDGE) return Promise.resolve({ errno: 1, stdout: '', stderr: '桥接未就绪' });
  var full = SH + ' ' + cmd + (arg != null && arg !== '' ? " '" + String(arg).replace(/'/g, "'\\''") + "'" : '');
  return new Promise(function (resolve) {
    var done = false, timer = null, sync;
    function finish(v) {
      if (done) return;
      done = true;
      if (timer) { clearTimeout(timer); timer = null; }
      v = v || {};
      resolve({ errno: Number(v.errno) | 0, stdout: String(v.stdout == null ? '' : v.stdout),
        stderr: String(v.stderr == null ? '' : v.stderr), timeout: !!v.timeout });
    }
    timer = setTimeout(function () { finish({ errno: 124, stdout: '', stderr: '命令超时（30 秒未返回）', timeout: true }); }, 30000);

    if (S.bridge.kind === 'ksu') {
      var name = 'tsaa_cb_' + (cbSeq++) + '_' + Date.now();
      window[name] = function (errno, stdout, stderr) {
        delete window[name];
        var out = String(stdout == null ? '' : stdout);
        if (stderr) out += String(stderr);          // 命令侧已 2>&1，这里兜一手
        finish({ errno: errno, stdout: out });
      };
      try { BRIDGE.exec(full, '{}', name); }
      catch (e) { delete window[name]; finish({ errno: 1, stderr: String((e && e.message) || e) }); }
      return;
    }

    try { sync = BRIDGE.exec(full, function (v) { finish(v); }); }
    catch (e) { finish({ errno: 1, stderr: String((e && e.message) || e) }); return; }
    if (sync !== undefined) finish(sync);
  });
}

function kvMissing(cmd, text) {
  var need = KV_REQUIRED[cmd];
  if (!need) return null;
  var kv = parseKV(text), miss = [];
  need.split(' ').forEach(function (k) { if (k && !(k in kv)) miss.push(k); });
  return miss.length ? miss : null;
}

export function call(cmd, arg) {
  if (S.contract.bad && (' ' + WRITE_CMDS + ' ').indexOf(' ' + cmd + ' ') >= 0) {
    return Promise.reject(new Error(S.contract.shape
      ? (S.contract.shape + '，已拒绝写入')
      : '命令层契约不匹配（界面要 api=' + EXPECT_API + '，命令层是 '
        + (S.contract.api === null ? '读不到' : S.contract.api) + '），已拒绝写入'));
  }
  return run(cmd, arg).then(function (r) {
    var res = { ok: r.errno === 0, code: r.errno, text: r.stdout, timeout: !!r.timeout };
    /* 命令层不认识这条命令 = 界面比命令层新（典型：热推了界面、模块还是旧版）。
       这种"版本错位"以前只会变成一句 toast「未知命令」，用户以为是按钮坏了；
       和 api 不匹配一样处理：挂横幅 + 停写，把"两边不是同一版"说清楚。 */
    if (!res.ok && /未知命令/.test(String(res.text || ''))) {
      S.contract.bad = true;
      S.contract.shape = '命令层不认识「' + cmd + '」—— 界面比命令层新（多半是热推了界面、模块还是旧版），'
        + '装一个同版本的模块包就一致了';
    }
    if (res.ok) {
      var miss = kvMissing(cmd, res.text);
      if (miss) {
        res.ok = false; res.shape = true;
        res.text = '命令层返回格式不一致（' + cmd + ' 缺少 ' + miss.join('、') + '），可能界面与命令层不是同一版';
        S.contract.bad = true; S.contract.shape = res.text;
      }
    }
    return res;
  });
}

export function checkContract() {
  return call('contract').then(function (r) {
    S.contract.checked = true;
    if (!r.ok) { S.contract.api = null; S.contract.bad = true; if (r.shape) S.contract.shape = r.text; return; }
    var kv = parseKV(r.text);
    S.contract.api = kv.api || null;
    S.contract.commands = kv.commands || '';
    S.contract.shape = '';
    S.contract.bad = (S.contract.api !== String(EXPECT_API));
  }, function () { S.contract.checked = true; });
}

/* ── 数据装载 ─────────────────────────────────────────────────────── */
export function loadStatus() {
  return call('status').then(function (r) { if (r.ok) S.status = parseKV(r.text); });
}
export function loadEnv() {
  return call('env').then(function (r) { if (r.ok) S.env = parseKV(r.text); });
}
/* 启动时 base 与 app 自己的 checkContract 并行发；契约只读一条 echo 级命令，
   但没必要发两遍 —— 并发的第二次直接等第一次。 */
let contractWait = null;
function contractOnce() {
  if (S.contract.checked) return Promise.resolve();
  if (!contractWait) {
    contractWait = checkContract().then(function () { contractWait = null; },
      function () { contractWait = null; });
  }
  return contractWait;
}
/* 三家后端的版本与能力：真机输出 `count=N` + 每行 `id<TAB>state<TAB>version<TAB>caps`。
   先等契约到手再决定要不要发这条命令 —— 老命令层不认识它时不该被判成
   「界面比命令层新」（那会把整个写入面挂掉），退回 status 的三个状态键即可。 */
export function loadBackends() {
  return contractOnce().then(function () {
    if (!hasCmd('backends')) { S.backends = { rows: [], err: false }; return; }
    return call('backends').then(function (r) {
      if (!r.ok) { S.backends = { rows: [], err: true }; return; }
      S.backends = { err: false, rows: splitLines(r.text)
        .filter(function (l) { return l.indexOf('count=') !== 0; })
        .map(function (line) {
          var f = line.split('\t');
          return { id: f[0] || '', state: f[1] || '', version: f[2] || '-', caps: f[3] || '' };
        }) };
    }, function () { S.backends = { rows: [], err: true }; });
  });
}
/* ── KernelSU 3.x 的原生应用清单（做法照 Tricky-Addon）────────────────────
   manager 侧直接给了三样东西（KsuPm.kt / WebViewHelper.kt）：
     ksu.pm().listPackages('all'|'system'|'user')  → 包名 JSON 数组
     ksu.pm().getPackagesInfo(JSON 数组)           → 每包 appLabel / isSystem / userId
     ksu://icon/<包名>                             → 512px PNG，由 <img loading=lazy> 拉
   有它们，名单与图标都不必再跑 root 命令。这台机现量：命令路径 99ms 拿已装、138ms 拿系统，
   图标一批 120 个要 1823ms（而且首屏得等它）；原生是同一帧里就有名字，图标随滚动到位。
   没有 ksu.pm 的环境（Magisk / APatch / 旧 KSU）原样走命令层，一个字不改。 */
function nativePm() {
  if (typeof window === 'undefined') return null;
  const k = window.ksu;
  if (!k) return null;
  try {
    if (typeof k.pm === 'function') {
      const pm = k.pm();
      if (pm && typeof pm.listPackages === 'function' && typeof pm.getPackagesInfo === 'function') return pm;
    }
    /* 3.x 早期把这两个直接挂在 ksu 上 */
    if (typeof k.listPackages === 'function' && typeof k.getPackagesInfo === 'function') return k;
  } catch (e) {}
  return null;
}
export function nativeAppsSupported() { return !!nativePm(); }
/* 同步：一帧之内把 apps / system / 显示名 / 图标地址全部就位。
   失败（解析不动、返回空）就返回 false，让调用方回落到命令层。 */
export function useNativeApps() {
  const pm = nativePm();
  if (!pm) return false;
  let names = null, infos = [];
  try { names = JSON.parse(pm.listPackages('all')); } catch (e) { return false; }
  if (!Array.isArray(names) || !names.length) return false;
  try { infos = JSON.parse(pm.getPackagesInfo(JSON.stringify(names))) || []; } catch (e) { infos = []; }
  const by = {};
  infos.forEach(function (i) {
    if (!i || !i.packageName || i.error) return;
    /* 同一个包可能挂在多个用户下：优先 userId 0 那份 */
    const prev = by[i.packageName];
    if (!prev || (prev.userId !== 0 && i.userId === 0)) by[i.packageName] = i;
  });
  const sys = [], user = [];
  names.forEach(function (n) {
    const i = by[n] || {};
    const isSys = i.isSystem === true;
    (isSys ? sys : user).push(n);
    S.appInfo[n] = { label: i.appLabel || '', isSystem: isSys };
    /* 直接写进 S.icons：行标题、排序、首字块读的都是这里，不用再改消费方 */
    S.icons[n] = { label: i.appLabel || '', src: 'ksu://icon/' + encodeURIComponent(n) };
  });
  S.appsNative = names.slice();
  S.apps = user.sort();
  S.system = sys.sort();
  return true;
}
export function loadLists() {
  var errs = [];
  function note(name) {
    return function (r) {
      if (!r.ok) errs.push(name + '：' + failText(r));
      return r;
    };
  }
  var native = useNativeApps();
  var jobs = [
    call('targets').then(function (r) { S.targets = r.ok ? splitLines(r.text) : []; return r; }).then(note('targets')),
    call('target-meta').then(function (r) {
      S.targetMeta = {};
      if (!r.ok) return r;
      splitLines(r.text).forEach(function (line) {
        var f = line.split('\t');
        if (f.length >= 4) S.targetMeta[f[0]] = { base: f[1] || '', kind: f[2] || 'plain', detail: f[3] || '' };
      });
      return r;
    }).then(note('target-meta')),
  ];
  /* 原生的 apps / system 已经在 useNativeApps 里就位，不再重复问命令层。
     但「系统」档还要平台的"可启动"判据（组件与真应用的分水岭），那一条只有命令层能给：
     一起取（本机现量 141ms），否则芯片上一帧写 235、点开变成 17 —— 两个数对不上账。 */
  if (!native) {
    jobs.push(call('apps').then(function (r) { S.apps = r.ok ? splitLines(r.text) : []; return r; }).then(note('apps')));
  } else if (!(S.contract.checked && !hasCmd('apps'))) {
    jobs.push(call('apps', 'launchable').then(function (r) {
      S.launchable = r.ok ? splitLines(r.text) : null;
    }, function () { S.launchable = null; }));
  }
  return Promise.all(jobs).then(function () {
    /* "读不到"与"名单是空的"是两件事：以前三处失败都吞成空数组，界面照样
       说"这一类现在是空的"。命令层在目标文件缺失时正是这么退的（return 1）。 */
    S.listErr = errs.join('；');
  });
}
export function loadLog() {
  return call('log', String(S.tail)).then(function (r) {
    S.log = r.ok ? splitLines(r.text) : [];
    S.logErr = !r.ok;
  });
}
export function loadBackend() {
  return call('backend-info').then(function (r) { if (r.ok) S.backendInfo = parseKV(r.text); });
}
/* 三家各自的能力面：命令层没有就不问（问了会拿到"未知命令"，白白红一次） */
export function loadTeesimProfiles() {
  if (S.contract.checked && !hasCmd('teesim-profiles')) { S.profiles = []; return Promise.resolve(); }
  return call('teesim-profiles').then(function (r) {
    S.profiles = r.ok ? splitLines(r.text).map(function (line) {
      var f = line.split('\t');
      return { name: f[0] || '', keybox: f[1] || '', mode: f[2] || '', apps: Number(f[3] || 0) || 0, isDefault: f[4] === '1' };
    }) : [];
  }, function () { S.profiles = []; });
}
export function loadTeeStatus() {
  if (S.contract.checked && !hasCmd('tee-status')) { S.teeStatus = null; S.teeWhy = '这一版命令层没有 tee-status 命令'; return Promise.resolve(); }
  return call('tee-status').then(function (r) {
    var kv = r.ok ? parseKV(r.text) : null;
    if (kv && kv.present === '1') {
      S.teeStatus = kv; S.teeWhy = '';
    } else if (kv) {
      // 上游只在探测之后写这个文件（Config.kt:127），从没探测过就是不存在
      S.teeStatus = null; S.teeWhy = '还没有 tee_status 文件：Tricky 守护进程没跑过探测，或后端不是 Tricky';
    } else {
      S.teeStatus = null; S.teeWhy = 'tee-status 命令读失败：' + failText(r);
    }
  }, function (e) { S.teeStatus = null; S.teeWhy = 'tee-status 命令执行失败：' + e; });
}
export function loadTrickyPatches() {
  if (S.contract.checked && !hasCmd('tricky-patches')) { S.trickyPatches = []; return Promise.resolve(); }
  return call('tricky-patches').then(function (r) {
    S.trickyPatches = r.ok ? splitLines(r.text).map(function (line) {
      var f = line.split('\t');
      return { scope: f[0] || '', system: f[1] || '-', vendor: f[2] || '-', boot: f[3] || '-' };
    }) : [];
  }, function () { S.trickyPatches = []; });
}

export function loadProps() {
  /* 读不到必须留痕：以前失败也被吞成空数组，ensure 照样记"已加载"，
     于是属性页在 props 命令超时的那一次里画成「系统属性 · 全部一致」——
     零行 + 一句"全部一致"，正是这套界面最不该出现的那种假状态。 */
  return call('props').then(function (r) {
    S.propsErr = !r.ok;
    S.props = r.ok ? splitLines(r.text).map(function (line) {
      var f = line.split('\t');
      return { name: f[0] || '', cur: f[1] || '', want: f[2] || '', st: f[3] || 'missing' };
    }) : [];
  }, function () { S.props = []; S.propsErr = true; });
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
/* 备份列表：TSV（名称/字节/mtime/对应后端文件）。只列当前后端的那些。 */
/* ── 版本检查 ──────────────────────────────────────────────────────────────
   手机上实测：api.github.com / github.com 通，raw.githubusercontent.com 不通 —— 所以
   版本走 API（CORS 是 `*`），包地址取 release 资产（会跳到 objects，也通）。
   只查、只下载；**不安装** —— 装那一步要在管理器里做，或者等下一轮再做。 */
export const UPDATE_REPO = 'IamCanincan/KeyLens';

export function versionParts(v) {
  return String(v || '').replace(/^v/i, '').split(/[.\-+]/).map(function (x) { return parseInt(x, 10) || 0; });
}
/* a 比 b 新？逐段比，缺的当 0（v3.0.4 > v3.0.3、v3.0.4-1 > v3.0.4） */
export function isNewer(a, b) {
  var x = versionParts(a), y = versionParts(b);
  for (var i = 0; i < Math.max(x.length, y.length); i++) {
    var p = x[i] || 0, q = y[i] || 0;
    if (p !== q) return p > q;
  }
  return false;
}

export function checkUpdate() {
  var fx = (typeof window !== 'undefined' && window.__KL_DEMO_FIXTURE) || null;
  if (fx && fx['update-check']) {
    try { S.update = JSON.parse(String(fx['update-check'])); } catch (e) { S.update = { state: 'err', msg: '夹具坏了' }; }
    return Promise.resolve(S.update);
  }
  if (DEMO) { S.update = { state: 'err', msg: '演示模式不联网' }; return Promise.resolve(S.update); }
  S.update = { state: 'checking' };
  var cur = (S.status && S.status.mod_version) || '';
  return fetch('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest',
    { headers: { Accept: 'application/vnd.github+json' } })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (j) {
      var tag = String(j.tag_name || '').trim();
      var asset = (j.assets || []).filter(function (a) { return /\.zip$/i.test(String(a.name || '')); })[0] || {};
      S.update = {
        state: 'ok', tag: tag, url: String(asset.browser_download_url || ''),
        size: Number(asset.size || 0),
        /* 发布说明整段拿：1200 字会从中间截断（3.0.5 自己的说明就 1.5KB），
           折叠起来本来就不占屏，所以给到 6000 再兜底。 */
        notes: String(j.body || '').slice(0, 6000), notesCut: String(j.body || '').length > 6000,
        page: String(j.html_url || ''), current: cur, newer: isNewer(tag, cur),
      };
      return S.update;
    }, function (e) {
      S.update = { state: 'err', msg: String((e && e.message) || e) };
      return S.update;
    });
}

export function loadBackups() {
  return call('backups').then(function (r) {
    S.backupsErr = !r.ok;
    S.backups = r.ok ? splitLines(r.text).map(function (l) { return l.split('	'); }) : [];
  }, function () { S.backupsErr = true; S.backups = []; });
}
/* 体检：只读命令。行是 TSV（名称/状态/说明/下一步），汇总走 kv。 */
export function loadDoctor() {
  return call('doctor').then(function (r) {
    S.doctorErr = !r.ok;
    var rows = [];
    if (r.ok) {
      splitLines(r.text).forEach(function (l) {
        if (l.indexOf('	') > 0) rows.push(l.split('	'));
      });
    }
    S.doctor = { kv: r.ok ? parseKV(r.text) : {}, rows: rows };
  }, function () { S.doctorErr = true; S.doctor = { kv: {}, rows: [] }; });
}
export function loadExcluded() {
  if (S.contract.checked && !hasCmd('excluded')) { S.excluded = []; return Promise.resolve(); }
  return call('excluded').then(function (r) { S.excluded = r.ok ? splitLines(r.text) : []; },
    function () { S.excluded = []; });
}

/* 系统应用那一档：命令层要跑两次 pm（全量减第三方），所以只在点开时读一次，
   结果留在 S.system（null = 还没读过，芯片上要显出"还没读"而不是"没有"）。
   同时取 `launchable`（平台自己的"这是个应用"判据：有没有启动器入口）——
   本机现量 235 个系统包里只有 17 个真有入口，其余是覆盖层/服务/资源包，
   混在列表里就是"翻不到想找的东西"的主因。这条查询 53~80ms，比取全量列表还便宜。 */
export function loadSystem() {
  /* 原生 pm 的路径已经在 loadLists 里把系统名单和"可启动"判据一起取回来了（见那边），
     这里只剩老路径要按需读。 */
  if (S.appsNative && S.launchable !== null) { S.systemErr = ''; return Promise.resolve(); }
  if (S.appsNative) {
    return call('apps', 'launchable').then(function (r) {
      S.launchable = r.ok ? splitLines(r.text) : null;
      S.systemErr = '';
    }, function () { S.launchable = null; S.systemErr = ''; });
  }
  if (S.contract.checked && !hasCmd('apps')) { S.system = []; S.systemErr = '命令层没有 apps'; return Promise.resolve(); }
  return Promise.all([
    call('apps', 'system'),
    call('apps', 'launchable').then(function (r) { return r.ok ? splitLines(r.text) : null; }, function () { return null; }),
  ]).then(function (both) {
    var r = both[0];
    if (!r.ok) { S.system = []; S.systemErr = failText(r); return; }
    S.system = splitLines(r.text);
    S.launchable = both[1];
    S.systemErr = '';
  }, function () { S.system = []; S.systemErr = '读不到'; });
}

export function loadOverrides() {
  if (S.contract.checked && !hasCmd('teesim-overrides')) { S.overrides = []; return Promise.resolve(); }
  return call('teesim-overrides').then(function (r) {
    S.overrides = r.ok ? splitLines(r.text).map(function (line) {
      var f = line.split('\t');
      return { field: f[0] || '', value: f[1] || '-', editable: f[2] === '1', source: f[3] || 'unset' };
    }) : [];
  }, function () { S.overrides = []; });
}

export function ensure(what) {
  if (S.loaded[what]) return Promise.resolve(false);
  if (inflight[what]) return inflight[what];
  var fn = {
    /* base 不再自己 fork 两条命令，而是 join status/env 的 ensure ——
       启动时先单独拉 status/env，主页的 ensure('base') 必须等同一批，
       不能另起一份。 */
    base: function () { return Promise.all([ensure('status'), ensure('env'), ensure('backends')]); },
    status: loadStatus,
    env: loadEnv,
    backends: loadBackends,
    lists: loadLists, log: loadLog, backend: loadBackend,
    props: function () { return Promise.all([loadProps(), call('boot-hash').then(function (r) {
      S.boot = r.ok ? parseKV(r.text) : null;
    }, function () { S.boot = null; })]); },
    excluded: loadExcluded,
    /* 名单页的「系统」芯片以前要点一下才有数（首屏显示"系统 …"，看着像坏了）。
       这一条给页面做后台预取用，不进首屏的等待链。 */
    system: loadSystem,
    /* 名单页也要 tee_status（Tricky 行尾「自动 →」的判定），但不值得为它
       把补丁表一起拖进来 —— 单独一组，配置页的 tricky 仍取全套。 */
    teestatus: loadTeeStatus,
    teesim: function () { return Promise.all([loadBackend(), loadTeesimProfiles(), loadOverrides()]); },
    tricky: function () { return Promise.all([loadBackend(), loadTeeStatus(), loadTrickyPatches()]); },
    omk: loadBackend,
  }[what];
  if (!fn) return Promise.resolve(false);
  inflight[what] = fn().then(function () { S.loaded[what] = true; inflight[what] = null; return true; },
    function (e) { inflight[what] = null; throw e; });
  return inflight[what];
}

/* ── 演示数据：让台架在没有 root 的桌面 Chrome 上也能跑完全部路径 ─────── */
/* 键名与真机 `webui.sh status|env|backend-info` 的实际输出对齐（2026-10-29 从
   QV7709NLJ7 上抓的），不再凭想象编 —— 上一版这里编的键和 KV_REQUIRED 编的键
   互相自证一致，两边一起错，台架全绿而真机会停写。
   语料也带上三家后端各自才有的形状（profiles 表、tee_status、按包补丁块），
   否则那几条分支等于没测过。 */
/* 路径取自 module/lib/core.sh:7-17 与 backend.sh:59-72，显示名取自 backend_name()，
   不在这里另编一套 —— 台架用的路径一旦是想象的，它就再也证不了任何东西。 */
function demoFiles() {
  var o = {
    omk: { backend: 'omk', name: 'OhMyKeymint', mod: '/data/adb/modules/oh_my_keymint',
      dir: '/data/misc/keystore/omk', target: 'injector.toml', kb: 'keybox.xml', ver: '1.2.5-17b0eb6' },
    tricky: { backend: 'tricky', name: 'Tricky Store', mod: '/data/adb/modules/tricky_store',
      dir: '/data/adb/tricky_store', target: 'target.txt', kb: 'keybox.xml', ver: '1.4.1' },
    teesim: { backend: 'teesim', name: 'TEE Simulator', mod: '/data/adb/modules/teesim',
      dir: '/data/adb/teesim', target: 'config.json', kb: 'keybox.xml', ver: '4.5.0' },
  };
  return o[DEMO_BACKEND] || o.omk;
}

/* 台架里的名单状态（见 demoResult 里 restore-apps / remove-apps 那一段）。 */
var demoTargets = null;
function demoResult(cmd, arg) {
  /* 台架可以注入**真机数据**（window.__KL_DEMO_FIXTURE = { 命令: 原始输出 }）来看"真实的一屏"。
     名单这类界面，四行手写假数据永远看不出排序、密度、认不认得出东西的问题 ——
     主人一句"做得太差"，我得先看见他看见的东西。只在 demo 模式生效，没注入时逐字照旧。 */
  var FX = (typeof window !== 'undefined' && window.__KL_DEMO_FIXTURE) || null;
  if (FX && Object.prototype.hasOwnProperty.call(FX, cmd)) {
    /* 值可以是字符串，也可以是 { '<参数>': 输出 } —— 带参数的命令（apps system / apps launchable）
       要按参数分档，否则三档渲染出同一份数据，等于没测。 */
    var v = FX[cmd];
    if (v && typeof v === 'object') {
      var k = String(arg == null ? '' : arg);
      v = Object.prototype.hasOwnProperty.call(v, k) ? v[k] : (v[''] || '');
    }
    return { errno: 0, stdout: String(v == null ? '' : v), stderr: '' };
  }
  var T = '\t';
  if (DEMO_FAIL && cmd === DEMO_FAIL) {
    return { errno: 1, stdout: '', stderr: '目标文件不存在：' + demoFiles().dir + '/' + demoFiles().target };
  }
  /* 台架记录每一次 icons 请求了哪些包：界面那条分批问的路（askIcons/drainIcons）
     必须把整屏问完。以前一次问 200、命令层只答 120，剩下的既没被请求又被标成"问过了"，
     那一屏后面几十行就永远只有首字块。 */
  if (cmd === 'icons') {
    try {
      if (!window.__klIconReqs) window.__klIconReqs = [];
      window.__klIconReqs.push(String(arg || '').split(',').filter(Boolean));
    } catch (e) { /* 台架之外的环境没有 window 也无所谓 */ }
  }
  /* 台架记录写命令的参数形状。这条以前是盲区：界面发空格分隔、命令层两侧都只认逗号，
     demo 照样回 ok，真机上第一下就"不是合法的目标条目：com.a com.b"。 */
  if ((' ' + WRITE_CMDS + ' ').indexOf(' ' + cmd + ' ') >= 0) {
    try { (window.__klWrites = window.__klWrites || []).push({ cmd: cmd, arg: String(arg == null ? '' : arg) }); } catch (e) {}
  }
  /* 「系统应用」那一档台架也要画得出来（这几台机上下面几个都是系统包）。
     不带参数时仍走下面 body 里那份第三方清单 —— 默认档的形状不能被这一档改掉。 */
  if (cmd === 'apps' && arg === 'system') {
    return { errno: 0, stdout: ['com.android.systemui', 'com.android.settings', 'com.android.vending',
      'com.google.android.gms', 'com.google.android.gsf'].join('\n') };
  }
  /* 台架里"有启动器入口"的那几个（systemui / gms / gsf 是真组件，画的是筛掉它们之后的形状） */
  if (cmd === 'apps' && arg === 'launchable') {
    return { errno: 0, stdout: ['com.android.settings', 'com.android.vending', 'app.mihon',
      'io.legado.app', 'com.tencent.mm'].join('\n') };
  }
  /* ?many=1：已装档给 250 条。名单屏一次只画 200 行（LIMIT），「继续显示余下 N 条」
     那颗要跨过 200 才存在 —— 台架默认只有 4 条，永远画不到那一格。 */
  if (cmd === 'apps' && QUERY.get('many') === '1') {
    var manyArr = [];
    for (var mi = 0; mi < 250; mi++) {
      manyArr.push('com.demo.app' + (mi < 10 ? '00' : (mi < 100 ? '0' : '')) + mi);
    }
    return { errno: 0, stdout: manyArr.join('\n') };
  }
  /* 三家各有一套路径与条目语法。台架默认 omk，切 ?backend=tricky 才会画到
     tee_status、按包补丁块和 ?/! 后缀那一套分支 —— 上一版只跑 omk，
     结果 Tricky 分支里的键名读错也没人看见。 */
  if (cmd === 'backups') {
    return { errno: 0, stdout: 'injector.toml.bak\t4228\t' + (Math.floor(Date.now() / 1000) - 3600) + '\t' + demoFiles().dir + '/' + demoFiles().target + '\n'
      + 'config.toml.bak\t512\t' + (Math.floor(Date.now() / 1000) - 86400) + '\t' + demoFiles().dir + '/config.toml\n' };
  }
  if (cmd === 'backup-restore') {
    return { errno: 0, stdout: 'restored=1\nname=' + String(arg || '') + '\n' };
  }
  /* 更新包只下载、不安装：真机上 update-fetch 回 saved / bytes，这里照真形状给 */
  if (cmd === 'update-fetch') {
    return { errno: 0, stdout: 'saved=/data/adb/keylens/update.zip\nbytes=1234567\n' };
  }
  /* 安装交给管理器（ksud module install），真机回 installed / zip / how */
  if (cmd === 'update-install') {
    return { errno: 0, stdout: 'installed=1\nzip=/data/adb/keylens/update.zip\nhow=ksud\n' };
  }
  if (cmd === 'doctor') {
    /* 体检的启动哈希那一格跟着 ?bh= 走（与下面 boot-hash 那一份同一个开关）。
       这一格在界面上只画过"填了/没填"两态，auto 档（一个字没填、值已从后端派生）
       被报成跳过过一次 —— 台架画不出那一格，就没人看得见它报错了。 */
    var BH_ROW = {
      auto: ['ok', '自动取到的值与当前值一致', ''],
      daemon: ['ok', '自动取到的值与当前值一致', ''],
      manual: ['ok', '当前值等于配置值', ''],
      random: ['skip', '自动档但后端没给出值', ''],
      off: ['skip', '已设为不写 vbmeta digest', ''],
      invalid: ['skip', '配置值不是十六进制，这一项没生效', '在「属性伪装」页重填，或改回自动'],
    }[QUERY.get('bh') || 'auto'];
    /* 行与计数都要跟真机同形（2026-11-04 现量：12 行、全 ok、bad=0）。
       以前这份假数据是 7 行却报 checks=11 / bad=1 —— 汇总句说"有问题 1"而屏上
       一行红的都没有，台架读到的是个自相矛盾的样本；照抄真机形状之后，
       汇总句与行数由同一份 rows 算出来，改一处不会让另一处说谎。 */
    var ROWS = [
      ['权限', 'ok', '以 root 运行', ''],
      ['后端', 'ok', 'OhMyKeymint · 配置 ' + demoFiles().dir + '/' + demoFiles().target, ''],
      ['守护进程', 'ok', '1 个进程在跑', ''],
      ['目标文件', 'ok', '存在 · 可写', ''],
      ['名单', 'warn', '已装 127 个 · 名单 120 条（只比数量，可能只是你手动排除过）',
        '到「目标名单」页底部点「立即同步一次」，或等下一次安装/卸载自动触发'],
      ['keybox', 'ok', 'keybox.xml 结构通过校验', ''],
      ['属性伪装', 'ok', '53 项全部一致', ''],
      ['启动哈希', BH_ROW[0], BH_ROW[1], BH_ROW[2]],
      ['监听工具', 'ok', 'inotifyd 在跑', ''],
      ['并发锁', 'ok', '锁目录干净', ''],
      ['名单共用', 'ok', '没有别的工具在写这份名单', ''],
      ['日志', 'ok', '492 行 · 33.1 KB', ''],
    ];
    var cnt = function (st) { return ROWS.filter(function (r) { return r[1] === st; }).length; };
    return { errno: 0, stdout: 'checks=' + ROWS.length + '\nbad=' + cnt('bad')
      + '\nwarn=' + cnt('warn') + '\nskip=' + cnt('skip') + '\n'
      + ROWS.map(function (r) { return r[0] + '\t' + r[1] + '\t' + r[2] + '\t' + (r[3] || ''); }).join('\n') + '\n' };
  }
  var B = demoFiles();
  var toks = {
    omk: ['com.android.vending', 'app.mihon', 'com.tencent.mm'],
    tricky: ['com.android.vending', 'app.mihon?', 'com.tencent.mm!'],
    teesim: ['com.android.vending', 'com.google.android.gms@11', 'uid:10123'],
  }[B.backend] || [];
  /* 名单是台架里唯一一份"会变的"状态（整行点选 ⇒ 写 ⇒ reload 再读），
     第一次取数时从种子拷一份，之后由 restore-apps / remove-apps 改它。 */
  if (demoTargets === null) demoTargets = toks.slice();
  var meta = toks.map(function (tok) {
    var b = tok, kind = 'plain', detail = '', m;
    if (B.backend === 'tricky') {
      if (/[?!]$/.test(tok)) { kind = tok.charAt(tok.length - 1) === '?' ? 'leaf' : 'generate'; b = tok.slice(0, -1); }
      else kind = 'auto';
    } else if (B.backend === 'teesim') {
      if (/^uid:/.test(tok)) { kind = 'uid'; b = ''; detail = tok.slice(4); }
      else if ((m = tok.match(/^(.*)@(\d+)$/))) { kind = 'user'; b = m[1]; detail = m[2]; }
    }
    return tok + T + b + T + kind + T + detail;
  });
  var bi = ['backend=' + B.backend, 'backend_name=' + B.name, 'module_dir=' + B.mod,
    'module_version=' + B.ver, 'target_file=' + B.dir + '/' + B.target, 'target_entries=' + toks.length,
    'keybox_file=' + B.dir + '/' + B.kb, 'keybox_exists=1', 'keybox_bytes=5573',
    'keybox_hash_algo=sha256',
    /* 真机原值（QV7709NLJ7，2026-10-30 现量）：这台上的 keybox 就是 OMK 自带模板，
       与 tests/fixtures/keybox-omk-template.xml 同一份字节。截半的哈希是最像真话的假数据。 */
    'keybox_hash=4166677843448ea03fa5983c9cba554318c06bbaac8bd075ee18f6cedfba2dfa'];
  if (B.backend === 'omk') bi = bi.concat(['injector_version=1', 'injector_main_enabled=true',
    'injector_log_level=debug', 'filter_enabled=true', 'filter_block_android=true', 'filter_allow_unknown=false',
    /* 真机现值（1.2.5-17b0eb6，2026-10-31 现读）：config v3、[main].backend=injector，
       retire_stale 这一行现在由上游显式写出。界面仍要认"缺键 = 未设置"（旧配置如此）。 */
    'config_version=3', 'omk_backend=injector', 'config_log_level=debug',
    'cfg_force_skip_biometric=false', 'cfg_retire_stale_keys=true',
    'trust_os_version=auto', 'trust_security_patch=auto', 'trust_os_patchlevel=auto',
    'trust_vendor_patchlevel=auto', 'trust_boot_patchlevel=auto',
    'trust_vb_key=auto', 'trust_vb_hash=auto', 'trust_verified_boot=true', 'trust_device_locked=true',
    /* 1.2.5 的两个独立 daemon + keystore2 注入状态（真机 pid，回放会按真值另钉） */
    'omk_keymint_daemon=' + (DEMO_OMK_DEAD ? '' : '2604'), 'omk_keymint_alive=' + (DEMO_OMK_DEAD ? 0 : 1),
    'omk_injector_daemon=' + (DEMO_OMK_DEAD ? '' : '3007'), 'omk_injector_alive=' + (DEMO_OMK_DEAD ? 0 : 1),
    'omk_keystore_pid=914', 'omk_keystore_injected=' + (DEMO_OMK_DEAD ? 0 : 1)]);
  if (B.backend === 'tricky') bi = bi.concat(['patch_file=' + B.dir + '/security_patch.txt', 'patch_exists=1',
    'patch_lines=4', 'patch_packages=1', 'patch_system=2024-01-05', 'patch_vendor=2024-01-05']);
  /* 台架也要"记住"写的结果：整行点选之后 reload() 会重新取 targets，
     不把这份状态改掉的话，刚勾上的行下一帧又变回未勾 —— 那是台架自己造出来的假绿。 */
  if ((cmd === 'restore-apps' || cmd === 'remove-apps') && demoTargets) {
    /* 真实命令层只认逗号（shell 的 IFS=',' 与 Rust 的 raw.split(',')）；台架这里也按逗号切，
       再顺带认空格 —— 写成只认空格的话，界面发逗号时台架会"什么都没删"，而真机是能删的。 */
    var pk = String(arg || '').split(/[,\s]+/).filter(Boolean);
    if (cmd === 'restore-apps') {
      pk.forEach(function (p) { if (demoTargets.indexOf(p) < 0) demoTargets.push(p); });
    } else {
      demoTargets = demoTargets.filter(function (t) { return pk.indexOf(String(t).replace(/[?!]$/, '')) < 0; });
    }
  }
  var body = {
    contract: 'api=' + EXPECT_API + '\ncommands=status env targets target-meta apps icons log clear-log props props-apply props-on props-off boot-hash props-boot-hash restore-app restore-apps remove-apps set-mode backend-info backends teesim-save omk-save-injector omk-save-config tricky-save-patch tricky-drop-patch keybox-save sync help contract excluded teesim-profiles tee-status tricky-patches omk-restart teesim-overrides teesim-save-overrides teesim-profile-new teesim-profile-del doctor backups backup-restore update-fetch update-install',
    status: ['state=' + (DEMO_CONFLICT ? 'stopped' : 'ok'),
      /* 冲突时模块是真的停：service.sh:30-34 写 ⛔ + KL_CONFLICT_MSG 并 mark_module_stopped，
         所以这里连 description / daemon_alive 一起改，不然台架看到的是"停写但还在跑"这种
         机器上根本不存在的状态。 */
      'description=' + (DEMO_CONFLICT
        ? '⛔ 检测到多个密钥库后端同时启用（Tricky Store / TEE Simulator / OhMyKeymint），模块停止运行（请只保留一个）'
        : '✅ [' + B.name + ' | 应用: ' + toks.length + ' | 更新: 16:52]'),
      'mod_id=keylens', 'mod_version=v2.2.19.5-yuzu', 'backend=' + B.backend, 'backend_name=' + B.name,
      'conflict=' + (DEMO_CONFLICT ? 1 : 0),
      /* 三态与三家：真机现量是 tricky=absent / teesim=absent / oh_my_keymint=active。
         conflict=1 时三家全成 active —— 那是台架唯一能看到互斥横幅的时刻。 */
      'teesim_state=' + (DEMO_CONFLICT || B.backend === 'teesim' ? 'active' : 'absent'),
      'tricky_state=' + (DEMO_CONFLICT || B.backend === 'tricky' ? 'active' : 'absent'),
      'omk_state=' + (DEMO_CONFLICT || B.backend === 'omk' ? 'active' : 'absent'),
      'data_dir=' + B.dir, 'target_file=' + B.dir + '/' + B.target,
      'target_exists=1', 'target_writable=1', 'target_mtime=1793263964',
      'props_masking=on', 'daemon_alive=' + (DEMO_CONFLICT ? 0 : 1), 'log_file=/data/adb/keylens.log',
      'log_lines=492', 'log_bytes=33933'].join('\n'),
    env: ['resetprop=' + (DEMO_NORESPROP ? '0' : '1'), 'awk=1', 'base64=1', 'inotify_mode=inotifyd', 'inotify_cmd=inotifyd',
      'root_user=0', 'device=XQ-DQ72', 'brand=Sony', 'android=17', 'sdk=37', 'build_type=user',
      'vbstate=green', 'sys_dark=1', 'sys_dark_src=mComputedNightMode', 'sys_statusbar_dp=28',
      /* seed=…（?demo=1 专用）：台架的种子注入路 —— 不带它就是"系统没有可读强调色"，
         走平台默认那条兜底；带它走 parseSeed + 映射，verify 用它验端到端。 */
      'sys_seed_raw=' + (QUERY.get('seed') || ''), 'sys_seed_src=' + (QUERY.get('seed') ? 'theme_custom_color' : 'none')].join('\n'),
    targets: demoTargets.join('\n'),
    apps: ['com.android.vending', 'app.mihon', 'com.tencent.mm', 'io.legado.app'].join('\n'),
    'target-meta': meta.join('\n'),
    log: ['10-29 16:52:43 🔄 开始应用列表同步', '10-29 16:52:44 ✅ 同步完成，应用总数：128',
      '10-29 19:30:50 ℹ️ 源数据与上次一致（指纹 905773947），跳过同步',
      '10-26 17:38:02 ⚠️ 未找到 awk，暂时无法维护 TEE Simulator 配置',
      '10-26 17:55:20 ❌ 写入失败：/data/adb/teesim/config.json 不可替换'].join('\n'),
    'backend-info': bi.join('\n'),
    /* 三家后端的版本与能力（真形状：count=N + id<TAB>state<TAB>version<TAB>caps，
       见 rust/src/backends.rs 的 listing 与 webui.sh 的 cmd_backends）。
       conflict=1 时三家全 active，横幅与右列在同一帧里对得上。 */
    backends: ['count=3',
      'tricky\t' + (DEMO_CONFLICT || B.backend === 'tricky' ? 'active' : 'absent')
        + '\t1.4.1\ttargets,keybox,patches,per_app',
      'teesim\t' + (DEMO_CONFLICT || B.backend === 'teesim' ? 'active' : 'absent')
        + '\t4.5.0\ttargets,keybox,patches,identity,per_app,hot_apply',
      'omk\t' + (DEMO_CONFLICT || B.backend === 'omk' ? 'active' : 'absent')
        + '\t1.2.5-17b0eb6\ttargets,keybox,patches,identity,per_app,hot_apply,intercept',
    ].join('\n'),
    /* props 是 TSV「名字<TAB>当前<TAB>期望<TAB>状态」，没有键 —— 台架必须用
       真形状，否则解析分支等于没测。
       下面这 53 行取自真机现量（2026-11-03，XQ-DQ72 / LineageOS 24.0，
       `sh webui.sh props`），不是手写的：15 固定表 + 38 特征行，
       含同名的多条规则（description / 每个指纹各两行）。
       唯一假造的部分：把 vendor_dlkm 那一族的 4 行改成 absent —— 这台机有那个
       分区，给不出 absent，而 absent 是本轮新状态，界面必须画得到它。
       （曾经在这里手写 5 行 ro.product.brand / ro.serialno —— 那两个键根本不在
       表里，等于属性页从没按真形状渲染过一次。） */
    props: [
      'ro.boot.vbmeta.device_state\tlocked\tlocked\tok',
      'ro.boot.verifiedbootstate\tgreen\tgreen\tok',
      'ro.boot.flash.locked\t1\t1\tok',
      'ro.boot.veritymode\tenforcing\tenforcing\tok',
      'ro.boot.warranty_bit\t0\t0\tok',
      'ro.warranty_bit\t0\t0\tok',
      'ro.debuggable\t0\t0\tok',
      'ro.force.debuggable\t0\t0\tok',
      'ro.secure\t1\t1\tok',
      'ro.adb.secure\t1\t1\tok',
      'ro.build.type\tuser\tuser\tok',
      'ro.build.tags\trelease-keys\trelease-keys\tok',
      'ro.vendor.boot.warranty_bit\t0\t0\tok',
      'ro.vendor.warranty_bit\t0\t0\tok',
      'vendor.boot.warranty_bit\t0\t0\tok',
      'ro.bootloader\tunknown\t不含 engineering（则改写为 release）\tok',
      'ro.build.flavor\tlineage_pdx234-userdebug\t不含 userdebug（则改写为 user）\tdiff',
      'ro.build.description\tXQ-DQ72-user 15 67.2.A.3.178 067002A003017800521143226 release-keys\t不含 userdebug（则改写为 user）\tok',
      'ro.build.description\tXQ-DQ72-user 15 67.2.A.3.178 067002A003017800521143226 release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.bootimage.build.type\tuserdebug\t不含 userdebug（则改写为 user）\tdiff',
      'ro.odm.build.type\tuserdebug\t不含 userdebug（则改写为 user）\tdiff',
      'ro.product.build.type\tuserdebug\t不含 userdebug（则改写为 user）\tdiff',
      'ro.system.build.type\tuserdebug\t不含 userdebug（则改写为 user）\tdiff',
      'ro.system_dlkm.build.type\tuserdebug\t不含 userdebug（则改写为 user）\tdiff',
      'ro.system_ext.build.type\tuserdebug\t不含 userdebug（则改写为 user）\tdiff',
      'ro.vendor.build.type\tuserdebug\t不含 userdebug（则改写为 user）\tdiff',
      'ro.vendor_dlkm.build.type\t\t不含 userdebug（则改写为 user）\tabsent',
      'ro.bootimage.build.tags\trelease-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.odm.build.tags\trelease-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.product.build.tags\trelease-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.system.build.tags\trelease-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.system_dlkm.build.tags\trelease-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.system_ext.build.tags\trelease-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.vendor.build.tags\trelease-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.vendor_dlkm.build.tags\t\t不含 test-keys（则改写为 release-keys）\tabsent',
      'ro.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 userdebug（则改写为 user）\tok',
      'ro.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.bootimage.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 userdebug（则改写为 user）\tok',
      'ro.bootimage.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.odm.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 userdebug（则改写为 user）\tok',
      'ro.odm.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.product.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 userdebug（则改写为 user）\tok',
      'ro.product.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.system.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:17/CP2A.260605.016/a3e55c6845:userdebug/release-keys\t不含 userdebug（则改写为 user）\tdiff',
      'ro.system.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:17/CP2A.260605.016/a3e55c6845:userdebug/release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.system_dlkm.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 userdebug（则改写为 user）\tok',
      'ro.system_dlkm.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.system_ext.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 userdebug（则改写为 user）\tok',
      'ro.system_ext.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.vendor.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 userdebug（则改写为 user）\tok',
      'ro.vendor.build.fingerprint\tSony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys\t不含 test-keys（则改写为 release-keys）\tok',
      'ro.vendor_dlkm.build.fingerprint\t\t不含 userdebug（则改写为 user）\tabsent',
      'ro.vendor_dlkm.build.fingerprint\t\t不含 test-keys（则改写为 release-keys）\tabsent'
    ].join('\n'),
    /* ?bh=<auto|daemon|random|manual|off|invalid>：启动哈希那一格要能画出三态。
       默认走 auto（新用户装完就是这个形状：一个字没填、digest 已从后端配置派生）。
       daemon = TEESim 那一支：属性里已有守护进程强制下去的值，模块采用它、不覆盖。
       旧版这里只给 configured/current/status 三行，界面也就只认"填了/没填"两态。 */
    'boot-hash': (function () {
      const H = '11223344556677889900aabbccddeeff0123456789abcdef0123456789abcdef';
      const bh = QUERY.get('bh') || 'auto';
      if (bh === 'random') return 'mode=auto\nconfigured=\nsource=none\neffective=\ncurrent=\nstatus=unset';
      if (bh === 'daemon') return 'mode=auto\nconfigured=\nsource=daemon\neffective=' + H + '\ncurrent=' + H + '\nstatus=ok';
      if (bh === 'manual') return 'mode=manual\nconfigured=' + H + '\nsource=omk\neffective=' + H + '\ncurrent=' + H + '\nstatus=ok';
      if (bh === 'off') return 'mode=off\nconfigured=off\nsource=omk\neffective=\ncurrent=\nstatus=off';
      if (bh === 'invalid') return 'mode=invalid\nconfigured=zz\nsource=omk\neffective=\ncurrent=\nstatus=invalid';
      return 'mode=auto\nconfigured=\nsource=omk\neffective=' + H + '\ncurrent=' + H + '\nstatus=ok';
    })(),
    excluded: 'io.legado.app',
    'teesim-profiles': ['default' + T + 'keybox.xml' + T + 'patch' + T + '10' + T + '1',
      'alt' + T + 'test.xml' + T + 'generation' + T + '3' + T + '0'].join('\n'),
    /* ?tee=old：TrickyStore（含 OSS v3.1.0）的旧格式 tee_status **只有一行**
       teeBroken=…；OSS 新主分支才是四行。台架要两条都画得出来。 */
    'tee-status': (QUERY.get('tee') === 'old'
      ? ['present=1', 'file=/data/adb/tricky_store/tee_status', 'tee_broken=true']
      : ['present=1', 'file=/data/adb/tricky_store/tee_status', 'status=UNAVAILABLE',
        'category=keystore2_unavailable', 'service_error_code=none', 'tee_broken=unknown']).join('\n'),
    /* 一份"纯软件兜底设备"的 overrides 汇总。source 只有三种取值
       （OverrideSource 枚举：required / supplement / synthesized，没有 original），
       且 **source=required 而 editable=1 是真实存在的组合**：启动键/哈希在设备上报
       全零时是兜底值，此时可改（Harvester.kt:86-102,175-189）。
       假数据把这种组合摆出来，才能验出界面有没有拿 source 反推可编辑性。 */
    'teesim-overrides': [
      'attestationSecurityLevel' + T + '1' + T + '1' + T + 'synthesized',
      'keymasterSecurityLevel' + T + '1' + T + '1' + T + 'synthesized',
      'attestationVersion' + T + '300' + T + '1' + T + 'synthesized',
      'keymasterVersion' + T + '300' + T + '1' + T + 'synthesized',
      'verifiedBootKey' + T + '4166677843448ea03fa5983c9cba554318c06bbaac8bd075ee18f6cedfba2dfa' + T + '1' + T + 'required',
      'verifiedBootHash' + T + '9f2c4d8e7a1b3c5d9f2c4d8e7a1b3c5d9f2c4d8e7a1b3c5d9f2c4d8e7a1b3c5d' + T + '1' + T + 'required',
      'deviceLocked' + T + 'true' + T + '0' + T + 'required',
      'verifiedBootState' + T + '0' + T + '0' + T + 'required',
      'moduleHash' + T + '0b6e' + T + '0' + T + 'required',
      'serial' + T + 'FAKE0000' + T + '0' + T + 'supplement'].join('\n'),
    'teesim-save-overrides': ['saved=1', 'fields=2',
      'apply_note=已写入，TEESim 监听该文件自行热生效，不需要重启'].join('\n'),
    'tricky-patches': ['global' + T + 'today' + T + 'YYYY-MM-05' + T + 'YYYY-MM-05',
      'com.android.vending' + T + '2024-01-05' + T + '-' + T + '-'].join('\n'),
    'omk-restart': 'restarted=' + (arg || 'all') + '\ntrigger=/data/adb/omk/restart.' + (arg || 'all'),
    /* 「立即同步一次」以前在 demo 里压根是"未知命令"（台架从没点过那颗按钮），
       所以界面点了只回一句"命令失败（退出码 1）"。count 用真口径：同步**之后**的名单条数。 */
    'sync': ['rc=0', 'count=' + (demoTargets ? demoTargets.length : 0),
      'description=KeyLens · 名单 ' + (demoTargets ? demoTargets.length : 0) + ' 条'].join('\n'),
    /* 整行点选的两条写命令（上面已经改过 demoTargets，这里只补回包） */
    'restore-apps': 'restored=1',
    'remove-apps': 'removed=1',    icons: ['app.mihon' + T + 'Mihon' + T + 'icons/app.mihon.png',
      'com.android.vending' + T + 'Google Play 商店' + T + 'icons/com.android.vending.png'].join('\n'),
  }[cmd];
  return body === undefined
    ? { errno: 1, stdout: '', stderr: '未知命令：' + cmd }
    : { errno: 0, stdout: body, stderr: '' };
}

export function attachBridge(hit) {
  BRIDGE = hit.obj;
  S.bridge = { kind: hit.kind, label: hit.label, seen: hit.seen };
  /* 边到边 + 藏掉管理器自己的标题栏：安全区由 /internal/insets.css 给 */
  try { if (BRIDGE && typeof BRIDGE.hideTitle === 'function') BRIDGE.hideTitle(); } catch (e) {}
  try { if (BRIDGE && typeof BRIDGE.enableEdgeToEdge === 'function') BRIDGE.enableEdgeToEdge(true); } catch (e) {}
}
export function bridgeOf() { return BRIDGE; }
