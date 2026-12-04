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

/* mode=all：界面只要这一次调用，自己按 rows[].system 分「第三方 / 系统」。 */
const APPS_ALL = {
  mode: 'all',
  count: APPS.packages.length + APPS_SYSTEM.packages.length,
  packages: [...APPS.packages, ...APPS_SYSTEM.packages],
  rows: [
    ...APPS.packages.map((pkg, i) => ({ pkg, uid: 10200 + i, system: false })),
    ...APPS_SYSTEM.packages.map((pkg, i) => ({ pkg, uid: 1000 + i, system: true })),
  ],
};

const IDENTITY = {
  fingerprint: 'google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys',
  brand: 'google', product: 'frankel_beta', device: 'frankel',
  manufacturer: 'Google', model: 'Pixel 10', security_patch: '2026-11-05', os_version: '170000',
  fields: [
    { key: 'FINGERPRINT', value: 'google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys' },
    { key: 'SECURITY_PATCH', value: '2026-11-05' },
  ],
  real: {
    fingerprint: 'Sony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/067002A003017800521143226:user/release-keys',
    security_patch: '2026-11-01',
    model: 'XQ-DQ72',
    manufacturer: 'Sony',
    fp_release: '15',
    system_release: '17',
    sdk: '37',
    version_mismatch: true,
  },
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



const APP_META = {
  count: 4,
  apps: [
    { pkg: 'com.tencent.mm', label: '微信', icon: '' },
    { pkg: 'com.openai.chatgpt', label: 'ChatGPT', icon: '' },
    { pkg: 'com.reddit.frontpage', label: 'Reddit', icon: '' },
    { pkg: 'com.android.settings', label: '设置', icon: '' },
  ],
};

const PROFILE = {
  count: 2,
  profiles: [
    {
      pkg: 'com.tencent.mm',
      fields: [
        { key: 'MODEL', value: 'Pixel 10' },
        { key: 'SECURITY_PATCH', value: '2025-10-05' },
      ],
    },
    {
      pkg: 'com.openai.chatgpt',
      fields: [
        { key: 'MANUFACTURER', value: 'Google' },
        { key: 'MODEL', value: 'Pixel 9 Pro' },
      ],
    },
  ],
};

const CONTRACT = {
  api: 5, binary: 'keylens-core', version: '5.0.0',
  commands: [
    'contract', 'status', 'targets', 'apps', 'restore-apps', 'remove-apps', 'deny-apps', 'app-meta',
    'identity', 'identity-save', 'identity-refresh', 'profile',
    'keybox-pool', 'keybox-save', 'keybox-use', 'keybox-next', 'keybox-delete',
    'keybox-bind', 'keybox-bind-list', 'keybox-prune', 'keybox-verify',
    'keybox-revoke-check', 'keys',    'doctor', 'pi', 'log', 'clear-log', 'auth-token', 'boot-source', 'autosync', 'theme',
  ].map((name) => ({ name, group: 'meta', summary: name, page: '', args: [], writes: [] })),
};

export const DEMO_IDENTITIES = [
  {
    id: 'frankel', RELEASE: '2025-08', label: 'Pixel 10 · CANARY',
    FINGERPRINT: 'google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys',
    MODEL: 'Pixel 10', MANUFACTURER: 'Google', SECURITY_PATCH: '2026-11-05', OS_VERSION: '170000',
  },
  {
    id: 'rango', RELEASE: '2025-10', label: 'Pixel 10 Pro Fold · CANARY',
    FINGERPRINT: 'google/rango_beta/rango:CANARY/ZP11.261016.008/16754936:user/release-keys',
    MODEL: 'Pixel 10 Pro Fold', MANUFACTURER: 'Google', SECURITY_PATCH: '2026-11-05', OS_VERSION: '170000',
  },
  {
    id: 'grizzly', RELEASE: '2026-08', label: 'Pixel 11 Pro · CANARY',
    FINGERPRINT: 'google/grizzly_beta/grizzly:CANARY/ZP11.261016.008/16754936:user/release-keys',
    MODEL: 'Pixel 11 Pro', MANUFACTURER: 'Google', SECURITY_PATCH: '2026-11-05', OS_VERSION: '170000',
  },
];

const WRITES = {
  'autosync': { autosync: 'on' },
  'restore-apps': { restored: 1 },
  'remove-apps': { removed: 1 },
  'deny-apps': { count: 1, deny: ['com.tencent.tmgp.pubgmhd'] },
  'profile': { pkg: 'com.tencent.mm', saved: true, fields: 2 },
  'identity-save': { saved: true },
  'keybox-use': { used: 'keybox.xml' },
  'keybox-bind': (a) => ({ pkg: a && a.pkg, uid: a && a.uid, bound: 1 }),
};

const MAP = {
  contract: CONTRACT,
  /* 演示模式（没有管理器通道）时不做动态取色，保持固定色板 */
  theme: { dynamic: false },
  status: STATUS,
  doctor: DOCTOR,
  targets: TARGETS,
  apps: APPS,
  'app-meta': APP_META,
  identity: IDENTITY,
  profile: PROFILE,
  'keybox-pool': KEYBOX_POOL,
  'keybox-verify': KEYBOX_VERIFY,
  log: LOG,
  'keybox-revoke-check': { network: false, checked: 0, list: 0, revoked: [], summary: '演示模式不联网' },
  'boot-source': { mode: 'keybox', vb_key: 'cd'.repeat(32), vb_hash: 'ab'.repeat(32), state: 0, device_locked: true },
};

export function demo(cmd, args) {
  if (cmd === 'apps') {
    const mode = (args && (args.mode || args.filter)) || 'user';
    if (mode === 'all') return APPS_ALL;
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
