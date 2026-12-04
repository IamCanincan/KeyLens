/* KeyLens WebUI —— 传输层：一条 exec 桥 + 单行 JSON 契约。
 *
 * 约定（与 core 一致）：
 *   成功 {"ok":true,"api":5,"version":"5.0.0","data":{…}}
 *   失败 {"ok":false,…,"error":{"code","message"}}
 * 退出码：0 成功 / 1 运行时 / 2 参数 / 3 未知或未实现。
 *
 * 页面只跟这里打交道，不拼 shell、不解析 TSV。
 */

import { demoJson, DEMO_IDENTITIES } from './demo.js';

const MODDIR = (() => {
  try {
    return new URLSearchParams(location.search).get('mod') || '/data/adb/modules/keylens';
  } catch (e) {
    return '/data/adb/modules/keylens';
  }
})();

export const API_EXPECTED = 5;

const WRITE_TIMEOUT = 60000;
/* keys 要遍历整份名单（真机上 135 个应用 × 每个带证书的密钥一次 show/mint/set），
   实测 15s 起、密钥多的机器更久，别用默认 60s 把它掐断。 */
const SLOW_WRITE = { 'keybox-save': 90000, 'keybox-use': 90000, 'identity-refresh': 90000, keys: 240000 };

const SLOW_READ = { 'keybox-verify': 30000, 'keybox-revoke-check': 60000 };

/* ---------- 传输 ---------- */

let transport = null;

/** 注入 transport（自检/预览用）。fn(cmd, argv) -> Promise<{errno,stdout,stderr}> */
export function setTransport(fn) {
  transport = fn;
}

export function hasBridge() {
  return !!transport || !!(globalThis.ksu && typeof globalThis.ksu.exec === 'function');
}

/** 没有管理器通道时默认走演示数据；?live=1 可强制走真实通道（没通道就报错）。 */
function demoMode() {
  if (hasBridge()) return false;
  if (globalThis.__KL_DEMO__ === false) return false;
  try {
    if (new URLSearchParams(location.search).get('live') === '1') return false;
  } catch (e) { /* 没有 location：仍然演示 */ }
  return true;
}

export function inDemo() {
  return demoMode();
}

/** 不同管理器给的形态不一样：对象 / JSON 字符串 / 三个位置参数 (errno, stdout, stderr)。 */
function normalize(a, b, c) {
  if (typeof a === 'number' || (a !== null && a !== undefined && typeof a !== 'object')) {
    /* KernelSU 的 JS 接口是 exec(cmd, opts, (errno, stdout, stderr) => …)。 */
    const n = Number(a);
    return { errno: Number.isFinite(n) ? n : 1, stdout: b == null ? '' : String(b), stderr: c == null ? '' : String(c) };
  }
  let res = a;
  if (typeof res === 'string') {
    try {
      res = JSON.parse(res);
    } catch (e) {
      return { errno: 0, stdout: res, stderr: '' };
    }
  }
  if (!res || typeof res !== 'object') return { errno: 1, stdout: '', stderr: '' };
  const pick = (v) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));
  const errno = typeof res.errno === 'number' ? res.errno : Number(res.errno) || 0;
  return { errno, stdout: pick(res.stdout), stderr: pick(res.stderr) };
}

/* ---------- 管理器通道 ---------- */
/*
 * KernelSU 的 Java 接口是：
 *   exec(cmd: String) -> String
 *   exec(cmd: String, callbackName: String)
 *   exec(cmd: String, optionsJson: String, callbackName: String)
 * 也就是说 **options 是 JSON 字符串、回调是全局函数名**（Java 端把它拼成
 * `callbackName(errno, stdout, stderr)` 再 eval）。把对象/函数直接传进去会被
 * WebView 的参数转换拒绝，报「Java exception was raised during method invocation」。
 *
 * 别的管理器（APatch / KSU-Next / MMRL 之类）用的是 exec(cmd, opts, fn) 回调函数。
 * 所以这里按「先试名字回调、再试函数回调」的顺序探一次，记住能用的形态。
 */
const SHAPES = ['name', 'fn', 'two'];

let shape = null;
let seq = 0;

export function resetTransportShape() {
  shape = null;
}

function execName(ksu, full, timeout) {
  return new Promise((resolve, reject) => {
    const key = '__klExec' + (++seq);
    let done = false;
    const finish = (fn, arg) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        delete globalThis[key];
      } catch (e) { /* 无所谓 */ }
      fn(arg);
    };
    const timer = setTimeout(() => finish(reject, Object.assign(new Error('命令超时（' + Math.round(timeout / 1000) + 's）'), { code: 'E_TIMEOUT' })), timeout);
    globalThis[key] = (errno, stdout, stderr) => finish(resolve, normalize(errno, stdout, stderr));
    try {
      ksu.exec(full, '{}', key);
    } catch (e) {
      finish(reject, e);
    }
  });
}

function execFn(ksu, full, timeout, two) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, arg) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn(arg);
    };
    const timer = setTimeout(() => finish(reject, Object.assign(new Error('命令超时（' + Math.round(timeout / 1000) + 's）'), { code: 'E_TIMEOUT' })), timeout);
    const cb = (a, b, c) => finish(resolve, normalize(a, b, c));
    try {
      const r = two ? ksu.exec(full, cb) : ksu.exec(full, {}, cb);
      if (r && typeof r.then === 'function') r.then(cb, (e) => finish(reject, e));
    } catch (e) {
      finish(reject, e);
    }
  });
}

function runShape(name, full, timeout) {
  const ksu = globalThis.ksu;
  if (name === 'name') return execName(ksu, full, timeout);
  if (name === 'two') return execFn(ksu, full, timeout, true);
  return execFn(ksu, full, timeout, false);
}

async function rawExec(full, timeout) {
  if (transport) return transport(full);
  const ksu = globalThis.ksu;
  if (!ksu || typeof ksu.exec !== 'function') {
    throw Object.assign(new Error('没有可用的管理器通道（不在 KernelSU/APatch 里？）'), { code: 'E_NO_BRIDGE' });
  }
  if (shape) return runShape(shape, full, timeout);
  /* 第一次调用：按顺序探形态，第一个回包的就是这台的约定。
   * 探测期间用较短超时：真正的命令可能在几千毫秒之外，别把探测拖长。 */
  const errors = [];
  const probeTimeout = Math.min(timeout, 3000);
  for (const s of SHAPES) {
    try {
      const res = await runShape(s, full, probeTimeout);
      shape = s;
      return res;
    } catch (e) {
      errors.push(s + ': ' + ((e && e.message) || e));
    }
  }
  throw Object.assign(new Error('管理器通道不可用（' + errors.join('；') + '）'), { code: 'E_EXEC' });
}

/* 参数值是直接拼进 shell 命令行的：带空格、括号、引号、`$`、`*` 的值必须整段
 * 加单引号，否则 sh 会把它拆成多个词或当成语法（下载重名得到的「key (8).xml」
 * 就会让 `name=key (8)` 直接报 syntax error）。纯 ASCII/中文的安全值不动。 */
const SAFE_VALUE = /^[A-Za-z0-9_@%+=:,.\/\-\u4e00-\u9fa5]+$/;
function shellValue(v) {
  const s = String(v);
  if (s && SAFE_VALUE.test(s)) return s;
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

function argLine(args) {
  const parts = [];
  for (const [k, v] of Object.entries(args || {})) {
    if (k === '_') continue;
    if (v === undefined || v === null || v === false) continue;
    parts.push(v === true ? k : k + '=' + shellValue(v));
  }
  /* `_` 里的值是位置参数（v4 的老习惯：restore-apps 逗号分隔包名）。 */
  const pos = args && Array.isArray(args._) ? args._.filter((x) => x !== undefined && x !== null && x !== '').map(String) : [];
  if (pos.length) parts.push(shellValue(pos.join(',')));
  return parts.length ? ' ' + parts.join(' ') : '';
}

function lastJson(text) {
  const lines = String(text || '').split('\n').reverse();
  for (const line of lines) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    try {
      return JSON.parse(s);
    } catch (e) { /* 继续往上找 */ }
  }
  return null;
}

/* ---------- 结果缓存 ---------- */

const cache = new Map();
export const state = {
  contract: null,
  contractError: '',
  data: {},
  lastError: '',
};

const READ_CACHE_MS = 4000;
const cachedAt = new Map();

export function invalidate(...cmds) {
  if (!cmds.length) {
    cache.clear();
    cachedAt.clear();
    return;
  }
  for (const c of cmds) {
    cache.delete(c);
    cachedAt.delete(c);
  }
}

/* ---------- 调用 ---------- */

/**
 * call('status') / call('identity', {})
 * 返回 { ok, data, error, code, raw }。
 */
export async function call(cmd, args = {}, opts = {}) {
  const key = cmd + argLine(args);
  const now = Date.now();
  if (!opts.noCache && cache.has(key) && now - (cachedAt.get(key) || 0) < READ_CACHE_MS) {
    return cache.get(key);
  }
  const timeout = opts.timeout || SLOW_WRITE[cmd] || WRITE_TIMEOUT;
  const full = 'sh ' + MODDIR + '/webui.sh ' + cmd + argLine(args);

  if (demoMode()) {
    const text = demoJson(cmd, args);
    if (!text) {
      return { ok: false, code: 'E_DEMO', error: '演示数据里没有「' + cmd + '」，接上管理器后才有', data: null };
    }
    const body = JSON.parse(text);
    const out = { ok: true, data: body.data || {}, api: body.api, version: body.version };
    cache.set(key, out);
    cachedAt.set(key, now);
    return out;
  }

  let res;
  try {
    res = await rawExec(full, timeout);
  } catch (e) {
    return { ok: false, code: e.code || 'E_EXEC', error: e.message || String(e), data: null };
  }
  const body = lastJson(res.stdout);
  if (!body) {
    /* 这句要能直接拿去排查：把退出码与两路输出的头一段全部带上。 */
    const out = String(res.stdout || '').trim();
    const err = String(res.stderr || '').trim();
    const bits = ['errno=' + res.errno];
    if (out) bits.push('stdout=' + out.slice(0, 100));
    if (err) bits.push('stderr=' + err.slice(0, 140));
    const msg = '命令没有回 JSON（' + bits.join(' · ') + '）';
    return { ok: false, code: 'E_BAD_OUTPUT', error: msg, data: null, errno: res.errno };
  }
  const out = body.ok
    ? { ok: true, data: body.data || {}, api: body.api, version: body.version }
    : { ok: false, code: (body.error && body.error.code) || 'E_UNKNOWN', error: (body.error && body.error.message) || '未知错误', data: null, errno: res.errno };
  cache.set(key, out);
  cachedAt.set(key, now);
  return out;
}

/** 读命令：失败不抛，返回 { data, error }，页面自己决定怎么显示。 */
export async function load(cmd, args = {}, opts = {}) {
  const r = await call(cmd, args, opts);
  if (!r.ok) state.lastError = r.error;
  return { data: r.ok ? r.data : null, error: r.ok ? '' : r.error, code: r.code || '' };
}

/** 写命令：成功后清空缓存（读命令的视图必须重建）。 */
export async function write(cmd, args = {}) {
  const r = await call(cmd, args, { noCache: true });
  if (r.ok) invalidate();
  return r;
}

/* ---------- 契约 ---------- */

export async function checkContract() {
  const r = await call('contract', {}, { noCache: true, timeout: 20000 });
  if (!r.ok) {
    state.contract = null;
    state.contractError = r.error;
    return null;
  }
  const api = r.data.api;
  if (api !== API_EXPECTED) {
    state.contract = r.data;
    state.contractError = '契约版本不一致：界面要 api ' + API_EXPECTED + '，模块是 ' + api;
    return r.data;
  }
  state.contract = r.data;
  state.contractError = '';
  return r.data;
}

export function commandNames() {
  const c = state.contract;
  return c && c.commands ? c.commands.map((x) => x.name) : [];
}

/* ---------- 身份目录（随包附带） ---------- */

let identitiesPromise = null;

/* 目录按发售时间排，新机在前：identities.json 每条带 RELEASE（YYYY-MM）。
   没有这个字段的沉底，同一时期再按标签排，避免不同机器上顺序飘。 */
function byRelease(a, b) {
  const ka = String((a && a.RELEASE) || '');
  const kb = String((b && b.RELEASE) || '');
  if (!ka !== !kb) return ka ? -1 : 1;
  if (ka !== kb) return kb.localeCompare(ka);
  return String((a && (a.label || a.id)) || '').localeCompare(String((b && (b.label || b.id)) || ''));
}

export function identities() {
  if (identitiesPromise) return identitiesPromise;
  /* 演示模式没有 webroot 目录可 fetch，直接用内置的三份。 */
  if (demoMode()) return Promise.resolve(DEMO_IDENTITIES.slice().sort(byRelease));
  identitiesPromise = (async () => {
    /* 随包目录在 webroot/identities.json；不同管理器给的页面 URL 不一样，
     * 相对路径可能是 /、/webroot/ 或本地文件目录，所以按顺序都试一遍。 */
    const tries = ['identities.json', './identities.json', 'webroot/identities.json', '../webroot/identities.json'];
    for (const url of tries) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res || !res.ok) continue;
        const doc = await res.json();
        if (Array.isArray(doc)) return doc.slice().sort(byRelease);
        if (doc && Array.isArray(doc.entries)) return doc.entries.slice().sort(byRelease);
      } catch (e) { /* 换下一个路径 */ }
    }
    return [];
  })();
  return identitiesPromise;
}

/* ---------- base64（identity-save 的载荷） ---------- */

export function b64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export { MODDIR };
