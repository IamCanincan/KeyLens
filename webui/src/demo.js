/* 演示数据：没有管理器通道（浏览器直接打开、或自检）时用它渲染一遍，
 * 方便截图与走查，不代表真机状态。加 ?live=1 可关闭。
 */

const NOW = 1795827775000;

const STATUS = {
  version: 'v5.0.0',
  version_code: 2026112800,
  keystore: { running: true, pid: 919, injected: true },
  watchdog: { running: true, pid: 4659 },
  seed: { present: true, bytes: 32 },
  targets: { count: 134, root: true, autosync: true },
  keybox: { selected: '059a99e975644ba3.xml', not_after: 1796381660524, days_left: 6, pool: 2, certs: 4, linked: true, google_root: true, root_cn: 'Key Attestation CA1', strong_ready: true },
  attest: { version: 200, ids: 7, rot: 'seed', stage: 'ok', props: true },
  lib_state: 'synced',
  lib_bytes: 2391856,
  target_file: '/data/adb/keylens/targets',
  keybox_file: '/data/misc/keystore/.kl-keybox.xml',
  log_file: '/data/adb/keylens/keylens.log',
  props_masking: true,
  pif: false,
  errors: [],
};

const DOCTOR = {
  checks: 21, bad: 0, warn: 3, skip: 0, healthy: true,
  rows: [
    { name: '权限', status: 'ok', detail: '以 root 运行', hint: '' },
    { name: '模块身份', status: 'ok', detail: 'id=keylens · v5.0.0', hint: '' },
    { name: '种子', status: 'ok', detail: '32 字节', hint: '' },
    { name: '软件库', status: 'ok', detail: '模块库与正在使用的库一致', hint: '' },
    { name: '证词版本', status: 'ok', detail: 'v2 · 补丁 2026-11', hint: '' },
    { name: '设备标识', status: 'ok', detail: '7 项（含序列号）· TA 已读到', hint: '' },
    { name: 'keystore2', status: 'ok', detail: 'pid=919 · 已注入', hint: '' },
    { name: '旧名残留', status: 'ok', detail: 'clean', hint: '' },
    { name: 'keybox', status: 'ok', detail: '还有 6 天到期', hint: '' },
    { name: 'keybox链', status: 'ok', detail: '4 张 · 根=Key Attestation CA1 · 链接完整', hint: '' },
    { name: '旧链', status: 'warn', detail: '683 个应用只有换 keybox 前的出证', hint: '重装该应用或清其数据可重建' },
    { name: 'keybox池', status: 'ok', detail: '2 份', hint: '' },
    { name: '目标名单', status: 'ok', detail: '134 个包', hint: '' },
    { name: '属性', status: 'ok', detail: '17 项与期望一致', hint: '' },
    { name: '身份一致性', status: 'warn', detail: '身份 Pixel 10 / Google · 真机 Sony', hint: 'Play 可能不核对，检测方可交叉核对原生字段' },
    { name: '补丁时效', status: 'ok', detail: '2026-11-05 · 23 天', hint: '' },
    { name: '审计', status: 'ok', detail: '1366 条出证记录', hint: '' },
    { name: 'watchdog', status: 'ok', detail: 'pid=4659', hint: '' },
    { name: 'zygisk', status: 'warn', detail: '未运行', hint: '确认 Zygisk 已启用' },
    { name: '定时管家', status: 'ok', detail: 'pid=4711', hint: '' },
    { name: '版本', status: 'ok', detail: 'v5.0.0', hint: '' },
  ],
};

const TARGETS = {
  count: 134, root: true, autosync: true,
  packages: [
    'com.google.android.gms', 'com.android.vending', 'com.google.android.gsf',
    'com.eltavine.duckdetector', 'com.henrikherzig.playintegritychecker', 'com.openai.chatgpt',
    'com.deepseek.chat', 'com.github.android', 'com.brave.browser', 'com.reddit.frontpage',
  ],
};

const APPS = {
  mode: 'user', count: 10,
  packages: [
    'app.mihon', 'com.openai.chatgpt', 'com.deepseek.chat', 'com.github.android',
    'com.brave.browser', 'com.reddit.frontpage', 'com.spotify.music', 'com.tencent.mm',
    'com.eg.android.AlipayGphone', 'com.iamcanincan.nyarin',
  ],
};

const APPS_SYSTEM = {
  mode: 'system', count: 6,
  packages: ['com.android.settings', 'com.android.shell', 'com.android.bluetooth', 'com.android.providers.telephony', 'com.android.nfc', 'com.google.android.webview'],
};

const IDENTITY = {
  fingerprint: 'google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys',
  brand: 'google', product: 'frankel_beta', device: 'frankel',
  manufacturer: 'Google', model: 'Pixel 10', security_patch: '2026-11-05', os_version: '170000',
  fields: [
    { key: 'FINGERPRINT', value: 'google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys' },
    { key: 'MANUFACTURER', value: 'Google' },
    { key: 'MODEL', value: 'Pixel 10' },
    { key: 'SECURITY_PATCH', value: '2026-11-05' },
    { key: 'OS_VERSION', value: '170000' },
    { key: 'OS_PATCH', value: '202611' },
    { key: 'VENDOR_PATCH', value: '20261105' },
    { key: 'BOOT_PATCH', value: '20261105' },
    { key: 'DEVICE_INITIAL_SDK_INT', value: '36' },
    { key: 'PROP_OVERRIDES', value: '' },
    { key: 'spoofBuild', value: 'true' },
    { key: 'spoofProps', value: 'true' },
    { key: 'spoofVendingBuild', value: 'true' },
  ],
};

const KEYBOX_POOL = {
  count: 2, active_not_after: 1796381660524,
  entries: [
    { name: '059a99e975644ba3.xml', sha: '059a99e975644ba3d36d4e75d34f70f74ae70005cbfa2dc576079850fc30590b', bytes: 5841, not_after: 1796381660524, days_left: 6, selected: true, active: true, status: 'soon' },
    { name: '8e9c4f06f8d4174c.xml', sha: '8e9c4f06f8d4174c8c7965144d07a52876f794f0078ba5e1c7ef350436e11571', bytes: 5054, not_after: 1839446692000, days_left: 504, selected: false, active: false, status: 'valid' },
  ],
};

const KEYBOX_VERIFY = {
  name: '059a99e975644ba3.xml', bytes: 5841,
  sha256: '059a99e975644ba3d36d4e75d34f70f74ae70005cbfa2dc576079850fc30590b',
  certs: 4, linked: true, google_root: true,
  root_cn: 'Key Attestation CA1', leaf_cn: 'da993da3-2d1c-4e6e-9d54-5f0e1c7f6f8a',
  not_after: 1796381660524, days_left: 6, strong_ready: true,
  chain: [
    { cn: 'da993da3-2d1c-4e6e-9d54-5f0e1c7f6f8a', not_after: 1796381660 },
    { cn: 'Droid CA3', not_after: 1801440000 },
    { cn: 'Droid CA2', not_after: 1865280000 },
    { cn: 'Key Attestation CA1', not_after: 2073000000 },
  ],
  rot_present: false, rot_key: '', rot_hash: '', rot_locked: false, rot_state: 0,
};

const ATTEST_LOG = {
  file: '/data/misc/keystore/.kl-attest.log', count: 50,
  rows: [
    { ts: 1795827775, uid: 10101, pid: 31497, kind: 'generate', certs: 5, keyblob_bytes: 300, pkg: 'com.google.android.gms' },
    { ts: 1795827771, uid: 10099, pid: 31400, kind: 'generate', certs: 5, keyblob_bytes: 300, pkg: 'com.android.vending' },
    { ts: 1795827710, uid: 10223, pid: 31120, kind: 'generate', certs: 4, keyblob_bytes: 300, pkg: 'com.eltavine.duckdetector' },
    { ts: 1795827698, uid: 10201, pid: 31002, kind: 'generate', certs: 4, keyblob_bytes: 300, pkg: 'com.henrikherzig.playintegritychecker' },
  ],
};

const PROPS = {
  masking: true, count: 17,
  rows: [
    { name: 'ro.boot.vbmeta.digest', current: '288de4e9…01c9', want: '288de4e9…01c9', status: 'ok' },
    { name: 'ro.boot.vbmeta.device_state', current: 'locked', want: 'locked', status: 'ok' },
    { name: 'ro.boot.verifiedbootstate', current: 'green', want: 'green', status: 'ok' },
    { name: 'ro.debuggable', current: '0', want: '0', status: 'ok' },
    { name: 'ro.build.type', current: 'user', want: 'user', status: 'ok' },
    { name: 'ro.build.tags', current: 'release-keys', want: 'release-keys', status: 'ok' },
  ],
};

const ENV = {
  self: { uid: 0, pid: 5038, core_version: '5.0.0' },
  paths: {
    moddir: '/data/adb/modules/keylens', home: '/data/adb/keylens',
    keystore: '/data/misc/keystore', home_writable: true, keystore_dir: true,
  },
  system: { android: '17', sdk: 37, model: 'XQ-DQ72', device: 'frankel', kernel: '5.15.211', selinux: true },
  tools: { toybox: true, sh: true, urandom: true },
  lock_held: false,
};

const BACKUPS = {
  count: 1,
  rows: [{ name: 'before-switch', files: 2, bytes: 4096, created: 1795800000 }],
};

const LOG = {
  file: '/data/adb/keylens/keylens.log',
  lines: [
    '[' + NOW + '] core: boot early',
    '[' + NOW + '] core: props applied mismatch=0',
    '[' + NOW + '] core: boot late start',
    '[' + NOW + '] core: targets refresh unchanged',
    '[' + NOW + '] core: keybox prune moved=1',
    '[' + NOW + '] core: lib synced',
    '[' + NOW + '] core: injected pid=919 try=1',
    '[' + NOW + '] core: boot late done',
  ],
};

const AUDIT = { ok: true, checked: 31, summary: '没有可被其他应用读到的模块痕迹', issues: [] };

const UPDATE = {
  source: 'channel', version: 'v5.0.0', version_code: 2026112800,
  installed_version: 'v5.0.0', installed_code: 2026112800, available: false, saved: '', bytes: 0,
  url: '',
};

const CONTRACT = {
  api: 5, binary: 'keylens-core', version: '5.0.0',
  commands: [
    'contract', 'status', 'env', 'backend-info', 'targets', 'target-meta', 'apps', 'icons', 'restore-apps',
    'remove-apps', 'props', 'props-apply', 'props-on', 'props-off', 'boot-hash', 'identity', 'identity-save',
    'attest-log', 'keybox-pool', 'keybox-save', 'keybox-read', 'keybox-use', 'keybox-next', 'keybox-delete',
    'keybox-prune', 'keybox-verify', 'keybox-revoke-check', 'autosync-on', 'autosync-off', 'backups',
    'backup-create', 'backup-restore', 'backup-delete', 'clear-log', 'log', 'doctor', 'audit', 'update-fetch',
    'update-install',
  ].map((name) => ({ name, group: 'meta', summary: name, page: '', args: [], writes: [] })),
};

const WRITES = {
  'autosync-off': { autosync: 'off' },
  'autosync-on': { autosync: 'on' },
  'props-on': { props_masking: 'on' },
  'props-off': { props_masking: 'off' },
  'restore-apps': { restored: 1 },
  'remove-apps': { removed: 1 },
};

const MAP = {
  contract: CONTRACT,
  status: STATUS,
  doctor: DOCTOR,
  targets: TARGETS,
  apps: APPS,
  identity: IDENTITY,
  props: PROPS,
  'keybox-pool': KEYBOX_POOL,
  'keybox-verify': KEYBOX_VERIFY,
  'attest-log': ATTEST_LOG,
  env: ENV,
  backups: BACKUPS,
  log: LOG,
  audit: AUDIT,
  'update-fetch': UPDATE,
  'boot-hash': { mode: 'auto', source: 'seed', configured: '', effective: '288de4e9…01c9', current: '288de4e9…01c9', status: 'ok' },
  'target-meta': { pkg: 'com.google.android.gms', uid: 10101, installed: true, selected: true, fixed: true },
  'keybox-revoke-check': { network: false, checked: 0, list: 0, revoked: [], summary: '演示模式不联网' },
  'backend-info': { hal_version: 2, attest_version: 200, keybox_sha16: '059a99e975644ba3' },
};

export function demo(cmd, args) {
  if (cmd === 'apps') {
    const mode = (args && (args.mode || args.filter)) || 'user';
    return mode === 'system' ? APPS_SYSTEM : APPS;
  }
  if (WRITES[cmd]) return WRITES[cmd];
  if (MAP[cmd]) return MAP[cmd];
  return null;
}

export function demoJson(cmd, args) {
  const data = demo(cmd, args);
  if (!data) return null;
  return JSON.stringify({ ok: true, api: 5, version: '5.0.0', data });
}
