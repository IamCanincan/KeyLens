/* KeyLens WebUI —— 传输层：一条 exec 桥 + 单行 JSON 契约。
 *
 * 约定（与 core 一致）：
 *   成功 {"ok":true,"api":5,"version":"5.0.0","data":{…}}
 *   失败 {"ok":false,…,"error":{"code","message"}}
 * 退出码：0 成功 / 1 运行时 / 2 参数 / 3 未知或未实现。
 *
 * 页面只跟这里打交道，不拼 shell、不解析 TSV。
 */

import { demoJson } from './demo.js';

const MODDIR = (() => {
  try {
    return new URLSearchParams(location.search).get('mod') || '/data/adb/modules/keylens';
  } catch (e) {
    return '/data/adb/modules/keylens';
  }
})();

export const API_EXPECTED = 5;

const WRITE_TIMEOUT = 60000;
const SLOW_WRITE = { 'keybox-save': 90000, 'keybox-use': 90000, 'update-fetch': 180000, 'update-install': 180000 };

const SLOW_READ = { doctor: 30000, audit: 30000, 'keybox-verify': 30000, 'keybox-revoke-check': 60000 };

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

function rawExec(full, timeout) {
  if (transport) return Promise.resolve(transport(full));
  const ksu = globalThis.ksu;
  if (!ksu || typeof ksu.exec !== 'function') {
    return Promise.reject(Object.assign(new Error('没有可用的管理器通道（不在 KernelSU/APatch 里？）'), { code: 'E_NO_BRIDGE' }));
  }
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      reject(Object.assign(new Error('命令超时（' + Math.round(timeout / 1000) + 's）'), { code: 'E_TIMEOUT' }));
    }, timeout);
    const cb = (a, b, c) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(normalize(a, b, c));
    };
    try {
      // 两种 exec 形态都见过：exec(cmd, opts, cb) 与 exec(cmd, cb)
      const r = ksu.exec(full, {}, cb);
      if (r && typeof r === 'object' && typeof r.then === 'function') r.then(cb, cb);
    } catch (e) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(e);
    }
  });
}

function argLine(args) {
  const parts = [];
  for (const [k, v] of Object.entries(args || {})) {
    if (k === '_') continue;
    if (v === undefined || v === null || v === false) continue;
    parts.push(v === true ? k : k + '=' + String(v));
  }
  /* `_` 里的值是位置参数（v4 的老习惯：restore-apps 逗号分隔包名）。 */
  const pos = args && Array.isArray(args._) ? args._.filter((x) => x !== undefined && x !== null && x !== '').map(String) : [];
  if (pos.length) parts.push(pos.join(','));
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
 * call('status') / call('target-meta', { pkg: 'com.google.android.gms' })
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

export function identities() {
  if (identitiesPromise) return identitiesPromise;
  identitiesPromise = (async () => {
    /* 随包目录在 webroot/identities.json；不同管理器给的页面 URL 不一样，
     * 相对路径可能是 /、/webroot/ 或本地文件目录，所以按顺序都试一遍。 */
    const tries = ['identities.json', './identities.json', 'webroot/identities.json', '../webroot/identities.json'];
    for (const url of tries) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res || !res.ok) continue;
        const doc = await res.json();
        if (Array.isArray(doc)) return doc;
        if (doc && Array.isArray(doc.entries)) return doc.entries;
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
