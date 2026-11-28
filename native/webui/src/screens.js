/* KeyLens v4 WebUI screens: overview, targets, identity, props, keybox, log, settings. */
import {
  S, DEMO, hasCmd, b64, bytesLabel, timeLabel, call, parseKV, failText,
  loadSystem, loadIcons, loadLog,
  loadBackups, invalidateBackups, invalidateLog, IDENTITIES_URL, checkUpdate, isNewer,
} from './bridge.js';
import { applyAccent } from './theme.js';
import logoUrl from './logo.png';

export const ICON = {
  home: 'home', func: 'category', log: 'article', settings: 'settings',
  back: 'arrow_back', next: 'chevron_right', about: 'info',
  sync: 'refresh', read: 'download', list: 'group', keybox: 'https',
  patch: 'label', tee: 'verified', restart: 'tune', save: 'save',
  addPkg: 'add', del: 'delete', moon: 'dark_mode', edit: 'edit', tune: 'tune',
  ok: 'check', warn: 'warning', bad: 'error', none: 'help', history: 'history',
};

export function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}
function debounce(fn, ms) {
  let t = null;
  return function () { clearTimeout(t); t = setTimeout(fn, ms); };
}
export function card(cls) { return h('md-card', 'card ' + (cls || '')); }
export function section(title, icon) {
  const wrap = h('section', 'sec');
  const head = h('div', 'sec-h');
  head.appendChild(h('b', null, title));
  wrap.appendChild(head);
  return wrap;
}
export function item(o) {
  const it = h('md-list-item');
  if (o.icon) it.setAttribute('icon', o.icon);
  it.setAttribute('headline', o.headline);
  if (o.supporting != null) it.setAttribute('supporting-text', String(o.supporting));
  if (o.trailing != null) it.setAttribute('trailing-text', String(o.trailing));
  if (o.tone) it.setAttribute('data-tone', o.tone);
  if (o.mono) it.setAttribute('data-mono', '');
  if (o.interactive) it.setAttribute('interactive', '');
  return it;
}
export function list(items) {
  const l = h('md-list');
  items.forEach(function (x) { if (x) l.appendChild(x); });
  return l;
}
export function avatar(iconName) {
  const s = h('span', 'ic-avatar', iconName);
  s.setAttribute('slot', 'start');
  s.setAttribute('aria-hidden', 'true');
  return s;
}
export function dot(tone) {
  const s = h('span', 'dot dot-' + (tone || 'none'));
  s.setAttribute('slot', 'start');
  s.setAttribute('aria-hidden', 'true');
  return s;
}
export function button(label, o) {
  const b = h('md-button');
  b.setAttribute('variant', (o && o.variant) || 'text');
  if (o && o.icon) b.setAttribute('icon', o.icon);
  if (o && o.disabled) b.setAttribute('disabled', '');
  b.setAttribute('label', label);
  b.textContent = label;
  if (o && o.on) b.addEventListener('click', o.on);
  return b;
}
export function chip(label, selected, on) {
  const c = h('md-chip');
  c.setAttribute('variant', 'filter');
  c.setAttribute('label', label);
  if (selected) c.setAttribute('selected', '');
  if (on) c.addEventListener('click', on);
  return c;
}
function dangerButton(label, run) {
  const b = button(label, { variant: 'text' });
  const set = function (t) { b.setAttribute('label', t); b.textContent = t; };
  let timer = 0;
  b.addEventListener('click', function () {
    if (b.hasAttribute('data-armed')) {
      b.removeAttribute('data-armed'); clearTimeout(timer); set(label); run(); return;
    }
    b.setAttribute('data-armed', ''); set('再点确认 · ' + label);
    timer = setTimeout(function () { b.removeAttribute('data-armed'); set(label); }, 4000);
  });
  return b;
}
function foldButton(key, shut, open, repaint) {
  const b = button(!!S[key] ? open : shut, {
    variant: 'text', on: function () { S[key] = !S[key]; (repaint || redraw)(); },
  });
  b.setAttribute('data-fold', key);
  return b;
}
function stack() { return h('div', 'stack'); }
function acts() { return h('div', 'acts'); }
function dateLabel(ms) {
  if (!ms) return '—';
  const sec = Number(String(ms).slice(0, 10));
  if (!sec) return '—';
  const d = new Date(sec * 1000);
  const p = function (x) { return ('0' + x).slice(-2); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
/* ── shared navigation callbacks (app.js registers them) ───────────────── */
let openSubFn = function () {};
export function onOpenSub(fn) { openSubFn = fn; }
let toastFn = function () {};
export function onToast(fn) { toastFn = fn; }
function toast(text, bad) { toastFn(text, !!bad); }
let reloadFn = function () {};
export function onReload(fn) { reloadFn = fn; }
function reload(keys) { return reloadFn(keys); }
let drawFn = function () {};
export function onDraw(fn) { drawFn = fn; }
function redraw() { drawFn(); }
let autoFn = function () {};
export function onAuto(fn) { autoFn = fn; }
let applyThemeFn = function () {};
export function onApplyTheme(fn) { applyThemeFn = fn; }

/* ── form draft persistence ────────────────────────────────────────────── */
export function captureEdits(root) {
  if (!root) return;
  root.querySelectorAll('[data-edit-key]').forEach(function (el) {
    const k = el.getAttribute('data-edit-key');
    if (el.tagName === 'MD-SWITCH') S.edits[k] = !!el.checked;
    else S.edits[k] = el.value == null ? '' : String(el.value);
  });
}
export function clearEdits() { S.edits = {}; }
export function restoreEditFocus(root) {
  if (!root) return;
  root.querySelectorAll('[data-edit-key]').forEach(function (el) {
    const k = el.getAttribute('data-edit-key');
    if (!(k in S.edits)) return;
    if (el.tagName === 'MD-SWITCH') el.checked = !!S.edits[k];
    else el.value = S.edits[k];
  });
}
function fieldValue(key, fallback) { return (key in S.edits) ? S.edits[key] : (fallback == null ? '' : fallback); }
function bindField(el, key) {
  el.setAttribute('data-edit-key', key);
  if (el.tagName === 'MD-SWITCH') el.addEventListener('change', function () { S.edits[key] = !!el.checked; });
  else el.addEventListener('input', function () { S.edits[key] = String(el.value || ''); });
}

const TARGET_CHANGES = ['lists', 'status', 'backend', 'doctor', 'attest'];
const PROP_CHANGES = ['props', 'status', 'doctor'];
const KEYBOX_CHANGES = ['keyboxpool', 'status', 'backend', 'doctor', 'attest'];
const WRITE_REFRESH = {
  'restore-apps': TARGET_CHANGES, 'remove-apps': TARGET_CHANGES,
  'props-apply': PROP_CHANGES, 'props-on': PROP_CHANGES, 'props-off': PROP_CHANGES,
  'identity-save': ['identity', 'props', 'status', 'doctor', 'attest'],
  'keybox-save': KEYBOX_CHANGES, 'keybox-use': KEYBOX_CHANGES,
  'keybox-next': KEYBOX_CHANGES, 'keybox-delete': KEYBOX_CHANGES,
  'autosync-on': ['status'], 'autosync-off': ['status'],
  'backup-create': [], 'backup-delete': [],
  'backup-restore': [...TARGET_CHANGES, 'identity', 'props'],
  'clear-log': [],
};

let writeBusy = false;
async function write(cmd, arg, note) {
  if (writeBusy) return false;
  writeBusy = true;
  try {
    const r = await call(cmd, arg);
    if (cmd === 'clear-log') invalidateLog(r.ok);
    if (cmd.startsWith('backup-')) invalidateBackups();
    if (r.ok) {
      const kv = parseKV(r.text);
      toast(kv.apply_note || (typeof note === 'function' ? note(kv) : note) || '已完成');
      clearEdits();
    } else {
      toast(failText(r) + (r.timeout ? '；正在重新读取当前状态' : ''), true);
    }
    await reload(r.shape ? undefined : WRITE_REFRESH[cmd]);
    return r.ok;
  } catch (e) {
    toast(String((e && e.message) || e), true);
    return false;
  } finally {
    writeBusy = false;
  }
}

/* ── icons / avatars ───────────────────────────────────────────────────── */
function letterBlock(text) {
  return h('span', 'app-ic-fallback', (String(text || '?').trim().charAt(0) || '?').toUpperCase());
}
function leading(ic, title) {
  if (ic && ic.src) {
    const img = h('img', 'app-ic');
    img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
    img.src = ic.src;
    img.addEventListener('error', function () {
      const fb = letterBlock(ic.label || title);
      if (img.parentNode) img.parentNode.replaceChild(fb, img);
    });
    return img;
  }
  return letterBlock((ic && ic.label) || title);
}
export function swapIcons() {
  document.querySelectorAll('.app-row[data-base]').forEach(function (row) {
    const b = row.getAttribute('data-base');
    const ic = S.icons[b];
    if (!ic || !ic.src) return;
    const old = row.querySelector('.app-ic, .app-ic-fallback');
    if (!old) return;
    if (old.classList.contains('app-ic')) {
      if (old.getAttribute('src') !== ic.src) old.setAttribute('src', ic.src);
      return;
    }
    const img = h('img', 'app-ic');
    img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
    img.src = ic.src;
    img.addEventListener('error', function () {
      const fb = letterBlock(ic.label || b);
      if (img.parentNode) img.parentNode.replaceChild(fb, img);
    });
    old.parentNode.replaceChild(img, old);
  });
}
/* 图标按可见区懒加载：一次最多导 24 个，滚到哪批到哪，避免进页面就导 200 个。 */
let iconObs = null;
const iconQueue = new Set();
let iconTimer = null;
function flushIconQueue() {
  const bases = Array.from(iconQueue).slice(0, 24);
  bases.forEach(function (b) { iconQueue.delete(b); });
  if (bases.length) loadIcons(bases).then(function () { swapIcons(); }, function () {});
  if (iconQueue.size) iconTimer = setTimeout(flushIconQueue, 120);
}
function observeIcons(host) {
  const rows = host.querySelectorAll('.app-row[data-base]');
  if (!rows.length) return;
  if (!('IntersectionObserver' in window)) {
    const bases = Array.from(rows).slice(0, 40).map(function (r) { return r.getAttribute('data-base'); })
      .filter(function (b) { return b && !S.icons[b]; });
    if (bases.length) loadIcons(bases).then(function () { swapIcons(); }, function () {});
    return;
  }
  if (!iconObs) {
    iconObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        const b = en.target.getAttribute('data-base');
        iconObs.unobserve(en.target);
        if (b && !S.icons[b]) iconQueue.add(b);
      });
      if (iconQueue.size) { clearTimeout(iconTimer); iconTimer = setTimeout(flushIconQueue, 80); }
    }, { rootMargin: '240px 0px' });
  } else iconObs.disconnect();
  rows.forEach(function (r) {
    const b = r.getAttribute('data-base');
    if (b && !S.icons[b]) iconObs.observe(r);
  });
}

/* ── package / target helpers ──────────────────────────────────────────── */
export function baseOf(tok) {
  var t = String(tok);
  if (/^uid:/.test(t)) return '';
  return t.replace(/[?!]$/, '').replace(/@[0-9]+$/, '');
}
function baseSet() {
  const bs = {};
  S.targets.forEach(function (t) { const b = baseOf(t); if (b) bs[b] = 1; });
  return bs;
}
function systemSource() {
  return S.system || [];
}
function listSource() {
  if (S.view === 'system') return systemSource();
  return S.apps;
}
export function targetsPending() {
  return !S.loaded.lists;
}

/* ── home ──────────────────────────────────────────────────────────────── */
function stateTone(st) {
  if (st === 'ok') return ['ok', '运行中'];
  if (st === 'bad') return ['bad', '异常'];
  if (st === 'warn') return ['warn', '注意'];
  return ['none', '状态未知'];
}
function doctorStat() {
  if (S.doctorErr) return ['读不到', 'bad'];
  if (!S.doctor) return ['未跑', ''];
  const kv = S.doctor.kv || {};
  const bad = Number(kv.bad || 0), warn = Number(kv.warn || 0);
  if (bad) return [bad + ' 项有问题', 'bad'];
  if (warn) return [warn + ' 项注意', 'warn'];
  return [(kv.checks || '?') + ' 项都过', 'ok'];
}
function hero() {
  const st = S.status || {};
  const stale = S.statusErr || S.stale.status;
  const [tone, label] = stateTone(stale ? '' : st.state);
  const c = card('hero');
  const top = h('div', 'hero-top');
  const badge = h('img', 'kl-logo');
  badge.src = logoUrl; badge.alt = 'KL';
  top.appendChild(badge);
  const id = h('div', 'hero-id');
  id.appendChild(h('b', 'hero-name', 'KeyLens'));
  if (st.mod_version) id.appendChild(h('span', 'hero-ver', st.mod_version));
  top.appendChild(id);
  top.appendChild(h('span', 'chip chip-' + tone + ' hero-state', label));
  c.appendChild(top);
  const stats = h('div', 'hero-stats');
  const ds = doctorStat();
  [['注入', st.injected != null ? (Number(st.injected) > 0 ? '已注入' : '未注入') : '—', Number(st.injected) > 0 ? 'ok' : 'bad'],
   ['keybox', st.keybox_days !== '' && st.keybox_days != null ? st.keybox_days + ' 天' : '—',
     Number(st.keybox_days) > 7 ? 'ok' : Number(st.keybox_days) >= 0 ? 'warn' : 'bad'],
   ['目标名单', (st.target_entries || '—') + ' 个', ''],
   ['体检', ds[0], ds[1]]].forEach(function (s) {
    const d = h('div', 'hero-stat');
    d.appendChild(h('span', 'hero-k', s[0]));
    d.appendChild(h('b', 'hero-v' + (s[2] ? ' is-' + s[2] : ''), s[1]));
    stats.appendChild(d);
  });
  c.appendChild(stats);
  if (S.statusErr) {
    const cached = !!st.state;
    c.appendChild(h('p', 'read-err', cached
      ? '读取运行状态失败，下面显示上次记录。' : '读取运行状态失败。'));
    c.appendChild(button('重试', { variant: 'tonal', on: function () {
      reload(['status']);
    } }));
  } else if (S.stale.status) {
    c.appendChild(h('p', 'hint', '正在刷新运行状态，下面显示上次记录。'));
  }
  if (S.contract.bad) {
    c.appendChild(h('p', 'warn-text', '命令层契约不匹配（界面要 api=1，命令层是 '
      + (S.contract.api == null ? '读不到' : S.contract.api) + '）：已停止一切写入。'));
  }
  return c;
}
function doctorPage() {
  const box = stack();
  const c = card();
  c.appendChild(doctorBlock());
  box.appendChild(c);
  return box;
}
function attestPage() {
  const box = stack();
  const c = card();
  const s = section('出证审计', ICON.history);
  s.appendChild(h('p', 'hint', '记录 uid/pid/类型/证书数，不含密钥。'));
  const a = acts();
  a.appendChild(button('刷新', {
    variant: 'tonal', icon: ICON.read,
    on: function () { reload(['attest']); },
  }));
  s.appendChild(a);
  if (S.attestErr) s.appendChild(h('p', 'read-err', '审计日志读不到（可能还没有出证请求）。'));
  else if (!S.attest.length) s.appendChild(h('p', 'hint', '还没有出证记录。'));
  else {
    const all = S.attest.slice().reverse();
    const folded = !S.attestOpen && all.length > 10;
    const shown = folded ? all.slice(0, 6) : all;
    const l = h('md-list');
    shown.forEach(function (r) {
      l.appendChild(item({
        headline: timeLabel(r.sec),
        supporting: (r.pkg ? r.pkg + ' · ' : '') + 'UID ' + r.uid + ' · pid ' + r.pid + ' · ' + r.kind,
        trailing: r.certs + ' 张',
        mono: true,
      }));
    });
    s.appendChild(l);
    const fa = acts();
    if (folded) {
      fa.appendChild(button('展开其余 ' + (all.length - 6) + ' 条', {
        variant: 'tonal', on: function () { S.attestOpen = true; redraw(); },
      }));
      s.appendChild(fa);
    } else if (S.attestOpen && all.length > 6) {
      fa.appendChild(button('收起列表', {
        variant: 'text', on: function () { S.attestOpen = false; redraw(); },
      }));
      s.appendChild(fa);
    }
  }
  c.appendChild(s);
  box.appendChild(c);
  return box;
}
function doctorAction(name, st) {
  if (st === 'ok' || st === 'skip') return null;
  if (name === '属性') {
    return { label: '立即应用', run: function () { write('props-apply', '', '属性已应用'); } };
  }
  if (name === '身份一致性' || name === '补丁时效') {
    return { label: '在线更新', run: fetchLatestIdentity };
  }
  if (name === 'keybox' || name === 'keybox链') {
    return { label: '换一份', run: function () { write('keybox-next', '', '已切换 keybox'); } };
  }
  return null;
}
function doctorBlock() {
  const wrap = h('div', 'hero-doctor');
  const LABEL = { ok: '正常', warn: '注意', bad: '有问题', skip: '跳过' };
  const acts = h('div', 'acts');
  acts.appendChild(button(S.doctor ? '重新体检' : '运行体检', {
    variant: 'tonal', icon: ICON.ok,
    on: function () { reload(['doctor']); },
  }));
  wrap.appendChild(acts);
  const box = h('div');
  wrap.appendChild(box);
  if (S.doctorErr) box.appendChild(h('p', 'read-err', '体检读失败。'));
  else if (!S.doctor) box.appendChild(h('p', 'hint', '点上面这颗按钮开始。'));
  else {
    const kv = S.doctor.kv || {};
    box.appendChild(h('p', 'hint', '共 ' + (kv.checks || '?') + ' 项 · 有问题 ' + (kv.bad || '0')
      + ' · 注意 ' + (kv.warn || '0') + ' · 跳过 ' + (kv.skip || '0')));
    const rows = S.doctor.rows || [];
    const okN = rows.filter(function (r) { return r[1] === 'ok'; }).length;
    const shown = okN && !S.doctorOpen ? rows.filter(function (r) { return r[1] !== 'ok'; }) : rows;
    if (okN) box.appendChild(foldButton('doctorOpen',
      (rows.length - okN ? '展开其余 ' : '展开全部 ') + okN + ' 项（都正常）',
      '收起这 ' + okN + ' 项正常的'));
    const l = h('md-list');
    shown.forEach(function (r) {
      const st = r[1];
      const tone = st === 'bad' ? 'bad' : st === 'warn' ? 'warn' : st === 'ok' ? 'ok' : '';
      const it = item({ headline: r[0], trailing: LABEL[st] || st, tone: tone || undefined,
        supporting: (r[2] || '') + (r[3] ? ' · 下一步：' + r[3] : '') });
      const act = doctorAction(r[0], st);
      if (act) {
        const b = button(act.label, { variant: 'text', on: act.run });
        b.setAttribute('data-mini', '');
        b.setAttribute('slot', 'end');
        it.appendChild(b);
      }
      l.appendChild(it);
    });
    box.appendChild(l);
  }
  return wrap;
}
export function renderHome() {
  const box = stack();
  box.appendChild(hero());
  const st = S.status || {};
  const id = S.identity || {};
  const age = patchAgeDays(id.SECURITY_PATCH);
  const c = card();
  const s = section('概览', ICON.tee);
  const injected = Number(st.injected) > 0;
  const procState = injected ? '已注入' : st.keystore_pid ? '运行中，尚未注入'
    : st.keystore_pid === '' ? '进程未运行' : '未知';
  const propsOff = st.props_masking === 'off';
  s.appendChild(list([
    item({
      headline: 'Keystore 服务',
      supporting: st.keystore_pid ? 'PID ' + st.keystore_pid : '',
      trailing: procState,
      tone: injected ? 'ok' : st.keystore_pid == null ? '' : 'bad',
    }),
    item({
      headline: '当前身份',
      supporting: (id.MODEL || '未设置') + ' · 补丁 ' + (id.SECURITY_PATCH || '—'),
      trailing: age !== null ? age + ' 天' : '',
      tone: id.MODEL ? (age !== null && age > 180 ? 'warn' : 'ok') : 'warn',
    }),
    item({
      headline: '软件库',
      trailing: { match: '已同步', stale: '不一致', missing: '缺失' }[st.lib_state] || '未知',
      tone: { match: 'ok', stale: 'warn', missing: 'bad' }[st.lib_state] || '',
    }),
    item({
      headline: '属性伪装',
      trailing: propsOff ? '已关闭' : ({ '1': '一致', '0': '不符' }[st.props_ok] || '未知'),
      tone: propsOff ? '' : ({ '1': 'ok', '0': 'warn' }[st.props_ok] || ''),
    }),
    item({
      headline: '守护进程',
      trailing: { alive: '运行中', down: '未运行' }[st.watchdog] || '未知',
      tone: { alive: 'ok', down: 'bad' }[st.watchdog] || '',
    }),
    item({ headline: '自动纳入', trailing: { off: '关闭', on: '开启' }[st.autosync] || '未知' }),
  ]));
  c.appendChild(s);
  box.appendChild(c);
  if (S.attest.length) {
    const rc = card();
    const rs = section('最近出证', ICON.history);
    const l = h('md-list');
    S.attest.slice().reverse().slice(0, 3).forEach(function (r) {
      l.appendChild(item({
        headline: timeLabel(r.sec),
        supporting: (r.pkg ? r.pkg + ' · ' : '') + 'UID ' + r.uid,
        trailing: r.certs + ' 张',
        mono: true,
      }));
    });
    rs.appendChild(l);
    rc.appendChild(rs);
    box.appendChild(rc);
  }
  return box;
}

/* ── function menu ─────────────────────────────────────────────────────── */
export const FUNC_PAGES = {
  targets: '目标名单',
  config: '身份配置',
  props: '属性伪装',
  keybox: 'keybox',
  doctor: '体检',
  attest: '证明记录',
};
export function renderFunc() {
  const st = S.status || {};
  const entries = [
    ['targets', ICON.list, '目标名单', '当前 ' + (st.target_entries || '—') + ' 个包'],
    ['config', ICON.edit, '身份配置', (S.identity.MODEL || '设备身份') + ' · ' + (S.identity.SECURITY_PATCH || '补丁未设置')],
    ['props', ICON.verified, '属性伪装', st.props_ok === '1' ? '全部一致 · 开机写入' : '有属性不符'],
    ['keybox', ICON.keybox, 'keybox', st.keybox_days !== '' && st.keybox_days != null
      ? '还有 ' + st.keybox_days + ' 天' : '状态读不到'],
    ['doctor', ICON.ok, '体检', S.doctor
      ? '共 ' + ((S.doctor.kv || {}).checks || '?') + ' 项 · 问题 ' + ((S.doctor.kv || {}).bad || '0')
      : '运行后端自检（生成测试密钥并验链）'],
    ['attest', ICON.history, '证明记录', S.attest.length
      ? '最近 ' + S.attest.length + ' 条 · 谁在请求证明'
      : '出证审计（uid/pid/证书数）'],
  ];
  const box = stack();
  const l = h('md-list');
  entries.forEach(function (e) {
    const it = item({ headline: e[2], supporting: e[3], interactive: true });
    it.appendChild(avatar(e[1]));
    const ic = h('span', 'nav-ic', ICON.next);
    ic.setAttribute('slot', 'end');
    it.appendChild(ic);
    it.addEventListener('click', function () { openSubFn(e[0]); });
    l.appendChild(it);
  });
  box.appendChild(l);
  return box;
}
export function renderFuncSub(sub) {
  const box = stack();
  if (sub === 'targets') box.appendChild(targetsPage());
  if (sub === 'config') box.appendChild(identityPage());
  if (sub === 'props') box.appendChild(propsPage());
  if (sub === 'keybox') box.appendChild(keyboxPage());
  if (sub === 'doctor') box.appendChild(doctorPage());
  if (sub === 'attest') box.appendChild(attestPage());
  return box;
}

/* ── targets page ──────────────────────────────────────────────────────── */
let listCountEl = null;
let listClearEl = null;
function targetsPage() {
  const box = stack();
  const c = card();
  const s = h('div');
  if (S.listErr) s.appendChild(h('p', 'read-err', '名单读不到：' + S.listErr));
  const chips = h('div', 'acts filter-grid');
  [['apps', '第三方 ' + S.apps.length], ['system', '系统 ' + (S.system ? systemSource().length : '…')]].forEach(function (v) {
    chips.appendChild(chip(v[1], S.view === v[0], function () {
      S.view = v[0];
      if (v[0] === 'system' && !S.loaded.system) {
        S.loaded.system = true;
        loadSystem().then(function () { redraw(); }, function () { redraw(); });
      }
      redraw();
    }));
  });
  s.appendChild(chips);
  const head = h('div', 'list-head');
  const q = h('md-text-field');
  q.setAttribute('variant', 'filled'); q.setAttribute('single-line', '');
  q.setAttribute('placeholder', '搜索包名或应用名');
  q.value = S.search || '';
  const host = h('div');
  const runListSearch = debounce(function () { paintRows(host); }, 120);
  q.addEventListener('input', function () { S.search = String(q.value || ''); runListSearch(); });
  head.appendChild(q);
  const tool = h('div', 'acts list-tool');
  listCountEl = h('span', 'list-count', '');
  tool.appendChild(listCountEl);
  const mini = function (label, fn) {
    const b = button(label, { variant: 'text', on: fn });
    b.setAttribute('data-mini', '');
    return b;
  };
  const bsNow = baseSet();
  const allNow = listSource();
  const onNow = allNow.filter(function (p) { return bsNow[baseOf(p)]; });
  const offNow = allNow.filter(function (p) { return !bsNow[baseOf(p)]; });
  const applyBulk = function (add, del) {
    if (del.length && S.targets.filter(function (p) { return del.indexOf(p) < 0; }).length === 0) {
      toast('至少保留一个目标包', true); return;
    }
    const doAdd = function () { if (add.length) write('restore-apps', add.join(','), '已加入 ' + add.length + ' 条'); };
    if (!del.length) { doAdd(); return; }
    write('remove-apps', del.join(','), '已移出 ' + del.length + ' 条').then(function (ok) { if (ok) doAdd(); });
  };
  if (offNow.length) tool.appendChild(mini('全选', function () { applyBulk(offNow, []); }));
  if (onNow.length) {
    const b = dangerButton('全不选', function () { applyBulk([], onNow); });
    b.setAttribute('data-mini', '');
    tool.appendChild(b);
  }
  if (onNow.length && offNow.length) {
    const b = dangerButton('反选', function () { applyBulk(offNow, onNow); });
    b.setAttribute('data-mini', '');
    tool.appendChild(b);
  }
  listClearEl = button('清空搜索', { variant: 'text', on: function () { S.search = ''; q.value = ''; paintRows(host); } });
  listClearEl.setAttribute('data-mini', '');
  listClearEl.hidden = !S.search;
  tool.appendChild(listClearEl);
  head.appendChild(tool);
  s.appendChild(head);
  s.appendChild(host);
  c.appendChild(s);
  box.appendChild(c);
  paintRows(host);
  return box;
}
function paintRows(host) {
  if (!host) return;
  host.className = 'app-list';
  host.textContent = '';
  const bs = baseSet();
  const q = String(S.search || '').toLowerCase();
  let src = listSource();
  if (q) src = src.filter(function (p) {
    return String(p).toLowerCase().indexOf(q) >= 0
      || ((S.icons[p] || {}).label || '').toLowerCase().indexOf(q) >= 0;
  });
  src = src.slice().sort(function (x, y) {
    const ix = !!bs[baseOf(x)], iy = !!bs[baseOf(y)];
    if (ix !== iy) return ix ? -1 : 1;
    const lx = (S.icons[baseOf(x)] || {}).label || String(x);
    const ly = (S.icons[baseOf(y)] || {}).label || String(y);
    return String(lx).localeCompare(String(ly), 'zh') || String(x).localeCompare(String(y));
  });
  if (!src.length) {
    if (listCountEl) listCountEl.textContent = (S.search ? '匹配 0 · ' : '') + '已选 0 / 0';
    if (listClearEl) listClearEl.hidden = !S.search;
    host.appendChild(h('p', 'empty', S.search ? '没有匹配。' : (S.view === 'system' ? '没有系统应用。' : '没有第三方应用。')));
    return;
  }
  const selCount = src.filter(function (p) { return bs[baseOf(p)]; }).length;
  if (listCountEl) {
    listCountEl.textContent = (S.search ? '匹配 ' + src.length + ' · ' : '') + '已选 ' + selCount + ' / ' + src.length;
  }
  if (listClearEl) listClearEl.hidden = !S.search;
  src.forEach(function (tok) {
    const b = baseOf(tok);
    const inList = !!bs[b];
    const ic = S.icons[b];
    const meta = S.targetMeta[b] || {};
    const uid = meta.detail || '';
    const title = (ic && ic.label) || b || tok;
    const bits = [];
    if (ic && ic.label && (b || tok)) bits.push(b || tok);
    if (uid) bits.push('UID ' + uid);
    const sup = bits.join(' · ');
    const r = h('div', 'app-row' + (inList ? ' is-in' : ''));
    r.setAttribute('data-base', b || tok);
    r.setAttribute('data-tok', tok);
    if (ic && ic.src) r.setAttribute('data-icon-src', ic.src);
    r.appendChild(leading(ic, title));
    const tx = h('div', 'app-row-text');
    tx.appendChild(h('b', 'app-row-title', title));
    if (sup) tx.appendChild(h('span', 'app-row-sub', sup));
    r.appendChild(tx);
    const check = h('button', 'app-row-check', inList ? 'check_box' : 'check_box_outline_blank');
    check.type = 'button';
    check.setAttribute('aria-pressed', inList ? 'true' : 'false');
    check.setAttribute('aria-label', (inList ? '移出 ' : '加入 ') + (b || tok));
    check.addEventListener('click', function () {
      if (inList && S.targets.length <= 1) { toast('至少保留一个目标包', true); return; }
      if (writeBusy) { toast('正在写入，稍等', true); return; }
      const next = !inList;
      r.classList.toggle('is-in', next);
      check.setAttribute('aria-pressed', next ? 'true' : 'false');
      check.textContent = next ? 'check_box' : 'check_box_outline_blank';
      if (inList) write('remove-apps', b || tok, '已移出：' + (b || tok));
      else write('restore-apps', b || tok, '已加入：' + (b || tok));
    });
    r.appendChild(check);
    host.appendChild(r);
  });
  const eager = src.slice(0, 10).map(function (t) { return baseOf(t); })
    .filter(function (b) { return b && !S.icons[b]; });
  if (eager.length) loadIcons(eager).then(function () { swapIcons(); }, function () {});
  observeIcons(host);
}
/* ── identity page ─────────────────────────────────────────────────────── */
function textField(label, key, value, o) {
  const f = h('md-text-field');
  f.setAttribute('variant', 'filled');
  f.setAttribute('label', label);
  if (o && o.multiline) {
    f.setAttribute('min-lines', String(o.min || 3));
    f.setAttribute('max-lines', String(o.max || 8));
  } else f.setAttribute('single-line', '');
  if (o && o.supporting) f.setAttribute('supporting-text', o.supporting);
  f.value = fieldValue(key, value);
  bindField(f, key);
  return f;
}
function switchRow(label, key, checked, supporting) {
  const row = h('div', 'row');
  const col = h('div');
  col.appendChild(h('span', 'row-t', label));
  if (supporting) col.appendChild(h('span', 'hint', supporting));
  row.appendChild(col);
  const sw = h('md-switch');
  sw.checked = (key in S.edits) ? !!S.edits[key] : !!checked;
  bindField(sw, key);
  row.appendChild(sw);
  return row;
}
function patchAgeDays(sp) {
  const t = Date.parse(String(sp || '') + 'T00:00:00Z');
  if (!t) return null;
  return Math.floor((Date.now() - t) / 86400000);
}
function identityPage() {
  const box = stack();
  const id = S.identity || {};
  const age = patchAgeDays(id.SECURITY_PATCH);
  const stale = age !== null && age > 180;

  const c = card();
  const s = section('当前身份', ICON.edit);
  if (S.identityErr) s.appendChild(h('p', 'read-err', '身份配置读不到：' + S.identityErr));
  s.appendChild(list([
    item({
      headline: (id.MODEL || '未设置') + (id.MANUFACTURER ? ' · ' + id.MANUFACTURER : ''),
      supporting: '补丁 ' + (id.SECURITY_PATCH || '—')
        + (age !== null ? ' · ' + age + ' 天' : '') + (stale ? ' · 偏旧' : ''),
      trailing: id.MODEL ? (stale ? '建议更新' : '已启用') : '未设置',
      tone: id.MODEL && !stale ? 'ok' : 'warn',
    }),
  ]));
  s.appendChild(h('p', 'hint', '身份来自 Google 机型目录，每天自动检查；补丁更新的机型会自动套用。'));
  c.appendChild(s);
  box.appendChild(c);

  const cc = card();
  const cat = section('在线机型', ICON.read);
  ensureCatalog();
  const ca = acts();
  ca.appendChild(button('刷新列表', { variant: 'tonal', icon: ICON.read, on: fetchIdentityCatalog }));
  cat.appendChild(ca);
  if (S.identityCatalog.length) {
    const all = S.identityCatalog;
    const folded = !S.catalogOpen && all.length > 6;
    const shown = folded ? all.slice(0, 5) : all;
    const cl = h('md-list');
    shown.forEach(function (e) {
      const it = item({ headline: e.MODEL, supporting: '补丁 ' + (e.SECURITY_PATCH || '—') });
      const b = button('应用', {
        variant: 'text',
        on: function () { applyIdentityFields(e, '已应用在线身份 · ' + (e.label || e.MODEL || '')); },
      });
      b.setAttribute('data-mini', '');
      b.setAttribute('slot', 'end');
      it.appendChild(b);
      cl.appendChild(it);
    });
    cat.appendChild(cl);
    if (folded) {
      const fa = acts();
      fa.appendChild(button('展开其余 ' + (all.length - 5) + ' 台', {
        variant: 'tonal', on: function () { S.catalogOpen = true; redraw(); },
      }));
      cat.appendChild(fa);
    } else if (S.catalogOpen && all.length > 5) {
      const fa = acts();
      fa.appendChild(button('收起列表', {
        variant: 'text', on: function () { S.catalogOpen = false; redraw(); },
      }));
      cat.appendChild(fa);
    }
  } else {
    cat.appendChild(h('p', 'hint', '点「刷新列表」从 Google 目录读取机型。'));
  }
  cc.appendChild(cat);
  box.appendChild(cc);

  const ac = card();
  const adv = section('高级字段', ICON.tune);
  adv.appendChild(foldButton('advancedOpen', '展开字段（一般不用改）', '收起字段', redraw));
  if (S.advancedOpen) {
    const fields = [
      ['FINGERPRINT', '构建指纹', 'text'],
      ['MANUFACTURER', '制造商', 'text'],
      ['MODEL', '型号', 'text'],
      ['SECURITY_PATCH', '安全补丁（YYYY-MM-DD）', 'text'],
      ['OS_VERSION', '系统版本号', 'text'],
      ['OS_PATCH', '系统补丁级别', 'text'],
      ['VENDOR_PATCH', 'vendor 补丁级别', 'text'],
      ['BOOT_PATCH', 'boot 补丁级别', 'text'],
      ['DEVICE_INITIAL_SDK_INT', '设备初始 SDK', 'text'],
      ['PROP_OVERRIDES', '额外属性覆盖（key=value;…）', 'multi'],
    ];
    fields.forEach(function (f) {
      const key = 'identity|' + f[0];
      adv.appendChild(textField(f[1], key, id[f[0]] || '', { multiline: f[2] === 'multi', supporting: f[0] }));
    });
    adv.appendChild(switchRow('伪装构建字段', 'identity|spoofBuild', id.spoofBuild === 'true', 'ro.build.* / ro.product.*'));
    adv.appendChild(switchRow('伪装属性', 'identity|spoofProps', id.spoofProps === 'true', '按上表覆盖属性'));
    adv.appendChild(switchRow('伪装 Play 构建', 'identity|spoofVendingBuild', id.spoofVendingBuild === 'true', '只对 Vending 生效'));
    const da = acts();
    da.appendChild(button('保存身份配置', { variant: 'filled', icon: ICON.save, on: saveIdentity }));
    adv.appendChild(da);
    adv.appendChild(h('p', 'hint', '保存后会重启 DroidGuard / Play，立即生效。'));
  }
  ac.appendChild(adv);
  box.appendChild(ac);
  return box;
}

function applyIdentityFields(kv, note) {
  if (!String(kv.FINGERPRINT || '').trim()) { toast('身份缺少 FINGERPRINT', true); return; }
  const keys = ['FINGERPRINT', 'MANUFACTURER', 'MODEL', 'SECURITY_PATCH', 'OS_VERSION', 'OS_PATCH',
    'VENDOR_PATCH', 'BOOT_PATCH', 'DEVICE_INITIAL_SDK_INT', 'PROP_OVERRIDES',
    'spoofBuild', 'spoofProps', 'spoofVendingBuild'];
  const lines = [];
  keys.forEach(function (k) { if (kv[k] != null) lines.push(k + '=' + kv[k]); });
  write('identity-save', b64(lines.join('\n')), note);
}
let catalogAutoStarted = false;
function ensureCatalog() {
  if (S.identityCatalog.length || catalogAutoStarted) return;
  catalogAutoStarted = true;
  loadIdentityCatalog().then(function (list) {
    S.identityCatalog = list;
    if (S.tab === 'func' && S.sub === 'config') redraw();
  }, function () { catalogAutoStarted = false; });
}
let autoIdentityBusy = false;
export function autoUpdateIdentity() {
  if (autoIdentityBusy) return;
  let last = 0;
  try { last = Number(localStorage.getItem('keylens.identity.checked') || 0) || 0; } catch (e) {}
  if (Date.now() - last < 86400000) return;
  autoIdentityBusy = true;
  loadIdentityCatalog().then(function (list) {
    autoIdentityBusy = false;
    try { localStorage.setItem('keylens.identity.checked', String(Date.now())); } catch (e) {}
    S.identityCatalog = list;
    const best = list[0];
    const cur = (S.identity || {}).SECURITY_PATCH || '';
    if (best && (!cur || String(best.SECURITY_PATCH || '') > String(cur))) {
      applyIdentityFields(best, '已自动更新身份 · ' + (best.label || best.MODEL || ''));
    }
  }, function () { autoIdentityBusy = false; });
}
function loadIdentityCatalog() {
  const urls = [IDENTITIES_URL + '?t=' + Date.now(), 'identities.json?t=' + Date.now()];
  function attempt(i) {
    if (i >= urls.length) return Promise.reject(new Error('目录不可用'));
    const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(function () { if (ctl) ctl.abort(); }, 6000);
    return fetch(urls[i], { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        clearTimeout(timer);
        const list = ((j && j.entries) || []).filter(function (e) { return e && e.FINGERPRINT; })
          .sort(function (a, b) {
            return String(b.SECURITY_PATCH || '').localeCompare(String(a.SECURITY_PATCH || ''));
          });
        if (!list.length) throw new Error('目录为空');
        return list;
      })
      .catch(function (e) { clearTimeout(timer); return attempt(i + 1); });
  }
  return attempt(0);
}
function fetchIdentityCatalog() {
  loadIdentityCatalog().then(function (list) {
    S.identityCatalog = list;
    redraw();
    toast('已加载 ' + list.length + ' 台在线机型');
  }, function () { toast('在线目录不可用', true); });
}
function fetchLatestIdentity() {
  loadIdentityCatalog().then(function (list) {
    S.identityCatalog = list;
    applyIdentityFields(list[0], '已应用在线身份 · ' + (list[0].label || list[0].MODEL || ''));
  }, function () {
    toast('在线目录不可用，保留当前身份', true);
  });
}
function saveIdentity() {
  const keys = ['FINGERPRINT', 'MANUFACTURER', 'MODEL', 'SECURITY_PATCH', 'OS_VERSION', 'OS_PATCH',
    'VENDOR_PATCH', 'BOOT_PATCH', 'DEVICE_INITIAL_SDK_INT', 'PROP_OVERRIDES'];
  const lines = [];
  keys.forEach(function (k) {
    let v = fieldValue('identity|' + k, (S.identity || {})[k] || '');
    if (k === 'PROP_OVERRIDES') v = v.replace(/\s*\n\s*/g, ';').trim();
    lines.push(k + '=' + v);
  });
  ['spoofBuild', 'spoofProps', 'spoofVendingBuild'].forEach(function (k) {
    const v = ('identity|' + k in S.edits) ? !!S.edits['identity|' + k] : (S.identity[k] === 'true');
    lines.push(k + '=' + (v ? 'true' : 'false'));
  });
  if (!fieldValue('identity|FINGERPRINT', S.identity.FINGERPRINT || '').trim()) {
    toast('FINGERPRINT 不能为空', true); return;
  }
  write('identity-save', b64(lines.join('\n')), '身份配置已保存');
}

/* ── props page ────────────────────────────────────────────────────────── */
function propsPage() {
  const box = stack();
  const bad = S.props.filter(function (p) { return p.st === 'diff' || p.st === 'missing'; });
  const c = card();
  const s = section('系统属性 · ' + (S.propsErr ? '读不到' : bad.length ? bad.length + ' 项不符' : '全部一致'), ICON.verified);
  if (S.propsErr) s.appendChild(h('p', 'read-err', '属性对照读不到。'));
  const seedOk = Number(S.status.seed_bytes || 0) >= 32;
  if (!seedOk) s.appendChild(h('p', 'read-err', '种子缺失或不足 32 字节：boot 属性无法派生，先修复 seed 再应用。'));
  const row = h('div', 'row');
  row.appendChild(h('span', 'row-t', '开机写入'));
  const sw = h('md-switch');
  sw.checked = S.status.props_masking === 'on';
  sw.addEventListener('change', function () {
    write(sw.checked ? 'props-on' : 'props-off', '', sw.checked ? '已开启开机写入' : '已关闭开机写入（重启后不写）');
  });
  row.appendChild(sw);
  s.appendChild(row);
  const a = acts();
  a.appendChild(button('立即应用一次', { variant: 'filled', icon: ICON.sync, disabled: !seedOk,
    on: function () { write('props-apply', '', function (kv) { return '已写入 ' + (kv.applied || '?') + ' 项，' + (kv.mismatch || 0) + ' 项仍不符'; }); } }));
  a.appendChild(button('重新读取', { variant: 'text', icon: ICON.read,
    on: function () { reload(['props', 'boot']); } }));
  s.appendChild(a);
  const okN = S.props.filter(function (p) { return p.st === 'ok'; }).length;
  const shown = S.propsOpen ? S.props : S.props.filter(function (p) { return p.st !== 'ok'; });
  if (okN) s.appendChild(foldButton('propsOpen',
    (S.props.length - okN ? '展开其余 ' : '展开全部 ') + okN + ' 项（一致）', '收起 ' + okN + ' 项一致的'));
  const l = h('md-list');
  shown.forEach(function (p) {
    const tone = p.st === 'ok' ? 'ok' : p.st === 'missing' ? 'warn' : 'bad';
    const it = item({ headline: p.name, mono: true,
      supporting: '期望 ' + (p.want || '—') + (p.st !== 'ok' ? '\n当前 ' + (p.cur || '—') : ''),
      trailing: p.st === 'ok' ? '一致' : p.st === 'missing' ? '读不到' : '不符',
      tone: p.st === 'ok' ? '' : tone });
    it.appendChild(dot(p.st === 'ok' ? 'ok' : tone));
    l.appendChild(it);
  });
  s.appendChild(l);
  c.appendChild(s);
  box.appendChild(c);

  const c2 = card();
  const s2 = section('Verified Boot 哈希', ICON.tee);
  const bt = S.boot;
  s2.appendChild(list([
    item({ headline: '当前 ro.boot.vbmeta.digest', supporting: (bt && bt.current) || '读不到', mono: !!(bt && bt.current) }),
    item({ headline: '模块派生值', supporting: bt ? (bt.effective || '—') : '读不到', mono: !!(bt && bt.effective) }),
    item({ headline: '来源', trailing: bt ? (bt.source || 'seed') : '—',
      supporting: '每机 seed 派生，不能手改；改了证词与属性会不一致' }),
  ]));
  c2.appendChild(s2);
  box.appendChild(c2);
  return box;
}

/* ── keybox page ───────────────────────────────────────────────────────── */
function keyboxPage() {
  const box = stack();
  const st = S.status || {};
  const c = card();
  const s = section('当前 keybox', ICON.keybox);
  const days = Number(st.keybox_days);
  const tone = st.keybox_exists !== '1' ? 'bad' : days < 0 ? 'bad' : days <= 7 ? 'warn' : 'ok';
  s.appendChild(list([
    item({ headline: '路径', supporting: st.keybox_file || '—',
      trailing: st.keybox_exists === '1' ? '存在' : '不存在', tone: st.keybox_exists === '1' ? '' : 'bad' }),
    item({ headline: '到期', supporting: (st.keybox_not_after || S.backendInfo.keybox_not_after)
      ? dateLabel(st.keybox_not_after || S.backendInfo.keybox_not_after) : '—',
      trailing: st.keybox_days !== '' && st.keybox_days != null ? st.keybox_days + ' 天' : '未知', tone: tone }),
    item({ headline: 'SHA-256', supporting: st.keybox_hash || S.backendInfo.keybox_hash || '—', mono: !!(st.keybox_hash || S.backendInfo.keybox_hash) }),
  ]));
  s.appendChild(h('p', 'hint', '设备侧只校验结构与到期；Google 根校验用 host 工具。'));
  const ta = h('md-text-field');
  ta.setAttribute('variant', 'filled');
  ta.setAttribute('min-lines', '6'); ta.setAttribute('max-lines', '14');
  ta.setAttribute('label', '粘贴或导入 keybox.xml');
  ta.setAttribute('supporting-text', '导入后可继续编辑；写入后由 hook 重新解析，无效会自动恢复上一份');
  bindField(ta, 'keybox|xml');
  s.appendChild(ta);
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.xml,text/xml,application/xml';
  file.style.display = 'none';
  file.addEventListener('change', function () {
    const picked = file.files && file.files[0];
    if (!picked) return;
    const reader = new FileReader();
    reader.onload = function () {
      ta.value = String(reader.result || '');
      S.edits['keybox|xml'] = ta.value;
      toast('已读入 ' + picked.name + '，检查后点安装并热换');
    };
    reader.onerror = function () { toast('读文件失败', true); };
    reader.readAsText(picked);
    file.value = '';
  });
  s.appendChild(file);
  const a = acts();
  a.appendChild(button('导入文件', { variant: 'tonal', icon: ICON.read, on: function () { file.click(); } }));
  a.appendChild(button('安装并热换', { variant: 'filled', icon: ICON.save, on: function () {
    const v = String(ta.value || fieldValue('keybox|xml', ''));
    if (v.indexOf('<Key') < 0) { toast('这段里没有 <Key 块', true); return; }
    write('keybox-save', b64(v), 'keybox 已安装');
  } }));
  s.appendChild(a);
  c.appendChild(s);
  box.appendChild(c);

  const c2 = card();
  const s2 = section('keybox 池 · ' + S.keyboxPool.length + ' 份', ICON.history);
  if (S.keyboxErr) s2.appendChild(h('p', 'read-err', '池读不到：' + S.keyboxErr));
  if (!S.keyboxPool.length) s2.appendChild(h('p', 'hint', '池子是空的。安装一份 keybox 后会入池。'));
  const l = h('md-list');
  let armedDel = '';
  let delTimer = 0;
  S.keyboxPool.forEach(function (e) {
    const it = item({ headline: e.file, supporting: '到期 ' + dateLabel(e.notAfter)
      + ' · ' + (e.days !== '' ? e.days + ' 天' : '未知'),
      trailing: e.active ? '使用中' : e.status === 'expired' ? '已过期' : '备用',
      tone: e.active ? 'ok' : e.status === 'expired' ? 'bad' : '' });
    const edit = button('编辑', {
      variant: 'text',
      on: function () {
        call('keybox-read', e.file).then(function (r) {
          if (!r.ok) { toast(failText(r), true); return; }
          ta.value = r.text;
          S.edits['keybox|xml'] = r.text;
          toast('已载入 ' + e.file + '，修改后点安装并热换');
          try { ta.scrollIntoView({ block: 'center' }); } catch (err) {}
        }, function (err) { toast(String((err && err.message) || err), true); });
      },
    });
    edit.setAttribute('data-mini', '');
    edit.setAttribute('slot', 'end');
    it.appendChild(edit);
    if (!e.active) {
      const use = button('使用', {
        variant: 'text',
        on: function () { write('keybox-use', e.file, '已切换到 ' + e.file); },
      });
      use.setAttribute('data-mini', '');
      use.setAttribute('slot', 'end');
      it.appendChild(use);
    }
    const del = h('md-icon-button');
    del.setAttribute('icon', ICON.del);
    del.setAttribute('slot', 'end');
    del.setAttribute('label', '删除 ' + e.file);
    del.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (e.active) { toast('使用中的那份不能直接删', true); return; }
      if (armedDel !== e.file) {
        armedDel = e.file;
        toast('再点一次删除 ' + e.file, true);
        clearTimeout(delTimer);
        delTimer = setTimeout(function () { armedDel = ''; }, 4000);
        return;
      }
      armedDel = ''; clearTimeout(delTimer);
      write('keybox-delete', e.file, '已删除 ' + e.file);
    });
    it.appendChild(del);
    l.appendChild(it);
  });
  s2.appendChild(l);
  if (S.keyboxPool.some(function (e) { return !e.active && e.status !== 'expired'; })) {
    const a2 = acts();
    a2.appendChild(button('启用下一份', { variant: 'tonal', icon: ICON.next, on: function () {
      write('keybox-next', '', '已切换 keybox');
    } }));
    s2.appendChild(a2);
  }
  c2.appendChild(s2);
  box.appendChild(c2);
  return box;
}

/* ── log page ──────────────────────────────────────────────────────────── */
function logLevel(line) {
  if (/ERROR|FATAL|failed|失败|错误|✗|bad/i.test(line)) return 'bad';
  if (/WARN|warning|警告|注意|⚠/i.test(line)) return 'warn';
  return 'info';
}
function logRow(line) {
  const lv = logLevel(line);
  const r = h('div', 'log-row log-' + lv);
  r.textContent = line;
  return r;
}
export function renderLog() {
  const box = stack();
  const c = card();
  const s = section('运行日志', ICON.log);
  function refresh() {
    loadLog().then(function (applied) { if (applied) redraw(); });
    redraw();
  }
  const tails = h('div', 'acts filter-grid');
  [30, 60, 120, 300].forEach(function (n) {
    tails.appendChild(chip(n + ' 行', S.tail === n, function () {
      S.tail = n; refresh();
    }));
  });
  s.appendChild(tails);
  const levels = h('div', 'acts filter-grid');
  [['all', '全部'], ['issue', '问题'], ['bad', '错误']].forEach(function (v) {
    levels.appendChild(chip(v[1], S.logFilter === v[0], function () { S.logFilter = v[0]; redraw(); }));
  });
  s.appendChild(levels);
  const q = h('md-text-field');
  q.setAttribute('variant', 'filled'); q.setAttribute('single-line', '');
  q.setAttribute('label', '在日志里搜索');
  q.value = S.logQuery || '';
  const runLogSearch = debounce(function () { paint(); }, 120);
  q.addEventListener('input', function () { S.logQuery = String(q.value || ''); runLogSearch(); });
  s.appendChild(q);
  const a = acts();
  a.appendChild(button('刷新', { variant: 'tonal', icon: ICON.read,
    on: refresh }));
  a.appendChild(button('清空缓冲', { variant: 'text',
    on: function () { write('clear-log', '', '已清空日志'); } }));
  s.appendChild(a);
  const row = h('div', 'row');
  row.appendChild(h('span', 'row-t', '自动刷新（5 秒）'));
  const sw = h('md-switch');
  sw.checked = !!S.autoTimer;
  sw.addEventListener('change', function () { autoFn(!!sw.checked); });
  row.appendChild(sw);
  s.appendChild(row);
  const console_ = h('div', 'console tall');
  const paint = function () {
    console_.textContent = '';
    const qs = String(S.logQuery || '').toLowerCase();
    const shown = S.log.filter(function (l) {
      const lv = logLevel(l);
      if (S.logFilter === 'bad' && lv !== 'bad') return false;
      if (S.logFilter === 'issue' && lv === 'info') return false;
      return !qs || l.toLowerCase().indexOf(qs) >= 0;
    });
    if (S.logPending || (!S.logErr && !S.logTail)) console_.appendChild(h('p', 'empty', '正在读取日志…'));
    else if (S.logErr) console_.appendChild(h('p', 'read-err', '日志读取失败：' + S.logErr));
    if ((S.logPending || S.logErr || S.logTail !== S.tail || !S.loaded.log) && S.log.length) {
      console_.appendChild(h('p', 'hint', '下方是上次成功读取的日志（请求 ' + S.logTail + ' 行）。'));
    }
    if (shown.length) shown.forEach(function (l) { console_.appendChild(logRow(l)); });
    else if (!S.logPending && !S.logErr && S.loaded.log && S.logTail === S.tail) {
      console_.appendChild(h('p', 'empty', S.log.length ? '这一档没有行。' : '还没有日志。'));
    }
  };
  paint();
  s.appendChild(console_);
  c.appendChild(s);
  box.appendChild(c);
  return box;
}

/* ── settings ──────────────────────────────────────────────────────────── */
function backupCard() {
  const c = card();
  const s = section('备份与回滚', ICON.history);
  s.appendChild(h('p', 'hint', '恢复前会自动留一份 pre-restore。'));
  const a = acts();
  a.appendChild(button('创建备份', { variant: 'filled', icon: ICON.save, on: function () {
    write('backup-create', '', function (kv) { return '已创建 ' + ((kv && kv.name) || '备份'); });
  } }));
  s.appendChild(a);
  const host = h('div');
  s.appendChild(host);
  let armed = '';
  let timer = 0;
  function paint() {
    host.textContent = '';
    if (S.backupsPending || (!S.backupsReady && !S.backupsErr)) {
      host.appendChild(h('p', 'hint', '正在读取备份…'));
    } else if (S.backupsErr) {
      host.appendChild(h('p', 'read-err', '备份读不到：' + S.backupsErr));
      host.appendChild(button('重试', { variant: 'tonal', on: function () {
        loadBackups().then(function (applied) { if (applied) redraw(); });
        redraw();
      } }));
    }
    if (!S.backups.length) {
      if (S.backupsReady && !S.backupsPending) host.appendChild(h('p', 'hint', '还没有备份。'));
      return;
    }
    if (!S.backupsReady || S.backupsPending) host.appendChild(h('p', 'hint', '下方是上次成功读取的备份列表。'));
    const l = h('md-list');
    S.backups.forEach(function (b) {
      const it = item({ headline: b.name, supporting: timeLabel(b.mtime) + ' · ' + b.files + ' 项' });
      const restore = button(armed === b.name ? '再点确认' : '恢复', {
        variant: 'text',
        on: function () {
          if (!S.backupsReady || S.backupsPending) return;
          if (armed !== b.name) {
            armed = b.name; paint();
            clearTimeout(timer);
            timer = setTimeout(function () { armed = ''; paint(); }, 4000);
            return;
          }
          armed = ''; clearTimeout(timer);
          write('backup-restore', b.name, '已恢复 ' + b.name);
        },
      });
      if (!S.backupsReady || S.backupsPending) restore.setAttribute('disabled', '');
      restore.setAttribute('data-mini', '');
      restore.setAttribute('slot', 'end');
      it.appendChild(restore);
      l.appendChild(it);
    });
    host.appendChild(l);
  }
  paint();
  if (S.backupsReady && !S.backupsPending && S.backups.length) {
    const d = acts();
    d.appendChild(dangerButton('删除最旧一份', function () {
      if (!S.backupsReady || S.backupsPending) return;
      const oldest = S.backups[S.backups.length - 1];
      if (oldest) write('backup-delete', oldest.name, '已删除 ' + oldest.name);
    }));
    s.appendChild(d);
  }
  c.appendChild(s);
  return c;
}
function updateCard() {
  const c = card();
  const s = section('版本与更新', ICON.about);
  const body = h('div');
  s.appendChild(body);
  function paint() {
    body.textContent = '';
    const u = S.update || {};
    const cur = (S.status && S.status.mod_version) || '';
    let line = '当前 ' + (cur || '读不到版本');
    let tone = '';
    if (u.state === 'checking') line += ' · 正在检查…';
    else if (u.state === 'downloading') line += ' · 正在下载…';
    else if (u.state === 'installing') line += ' · 正在装 ' + (u.tag || '') + '…';
    else if (u.state === 'installed') { line += ' · ' + (u.tag || '更新') + ' 已装好，重启后生效'; tone = 'ok'; }
    else if (u.state === 'done') { line += ' · 已下载 ' + bytesLabel(u.bytes || 0); tone = 'ok'; }
    else if (u.state === 'err') { line += ' · ' + (u.msg || '失败'); tone = 'warn'; }
    else if (u.state === 'ok') {
      if (u.newer) { line += ' · 有新版本 ' + (u.tag || '') + (u.size ? '（' + bytesLabel(u.size) + '）' : ''); tone = 'ok'; }
      else line += ' · 已是最新';
    }
    body.appendChild(list([item({ headline: 'KeyLens', supporting: line, tone: tone })]));
    const a = acts();
    if (u.state !== 'checking' && u.state !== 'downloading' && u.state !== 'installing' && u.state !== 'installed') {
      a.appendChild(button('检查更新', { variant: 'tonal', icon: ICON.sync, on: function () { checkUpdate().then(paint); } }));
    }
    if (u.state === 'ok' && u.newer && u.url) {
      if (hasCmd('update-fetch')) {
        a.appendChild(button('下载更新包', { variant: 'filled', icon: ICON.read, on: function () {
          const prev = u;
          S.update = { state: 'downloading', tag: prev.tag, notes: prev.notes };
          paint();
          call('update-fetch', prev.url).then(function (r) {
            if (!r.ok) { S.update = { state: 'err', msg: failText(r) }; paint(); toast(failText(r), true); return; }
            const kv = parseKV(r.text || '');
            S.update = { state: 'done', bytes: Number(kv.bytes || 0) || 0, path: kv.saved || '', tag: prev.tag, notes: prev.notes };
            paint();
          }, function (e) { S.update = { state: 'err', msg: String(e && e.message || e) }; paint(); });
        } }));
      } else {
        a.appendChild(button('打开发布页', { variant: 'filled', icon: ICON.about, on: function () {
          window.open(u.page || u.url, '_blank');
        } }));
      }
    }
    if (u.state === 'done') {
      if (hasCmd('update-install')) {
        a.appendChild(dangerButton('安装', function () {
          const prev = u;
          S.update = { state: 'installing', tag: prev.tag, notes: prev.notes };
          paint();
          call('update-install').then(function (r) {
            if (!r.ok) { S.update = { state: 'done', bytes: prev.bytes, path: prev.path, tag: prev.tag, notes: prev.notes }; paint(); toast(failText(r), true); return; }
            S.update = { state: 'installed', tag: prev.tag, notes: prev.notes };
            paint(); toast('已装好，重启后生效');
          }, function (e) { S.update = { state: 'done', bytes: prev.bytes, path: prev.path, tag: prev.tag, notes: prev.notes }; paint(); toast(String(e && e.message || e), true); });
        }));
      } else {
        a.appendChild(h('p', 'hint', '包已下载到模块目录；这台机的命令层没有 update-install，请在管理器里从本地安装。'));
      }
      a.appendChild(button('再检查一次', { variant: 'text', on: function () { checkUpdate().then(paint); } }));
    }
    body.appendChild(a);
    if (u.state === 'done') body.appendChild(h('p', 'hint', '包已下载；安装交给管理器，重启后生效。'));
    if (u.state === 'err') body.appendChild(h('p', 'hint', '连不上 GitHub 时到 Releases 页手动下载。'));
    if (u.notes) {
      body.appendChild(foldButton('updateOpen', '展开更新日志', '收起更新日志', paint));
      if (S.updateOpen) body.appendChild(h('p', 'hint', String(u.notes).slice(0, 2000)));
      else {
        const first = String(u.notes).split('\n').filter(function (l) { return l.trim(); })[0] || '';
        body.appendChild(h('p', 'hint', first.replace(/^[#*>\-\s]+/, '').slice(0, 80)));
      }
    }
  }
  paint();
  c.appendChild(s);
  return c;
}
export function renderSettings() {
  const box = stack();
  const c1 = card();
  const s = section('外观', ICON.moon);
  const seg = h('div', 'acts');
  [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].forEach(function (v) {
    seg.appendChild(chip(v[1], S.theme === v[0], function () { S.theme = v[0]; applyThemeFn(); redraw(); }));
  });
  s.appendChild(seg);
  c1.appendChild(s);
  box.appendChild(c1);

  const c2 = card();
  const s2 = section('应用名单', ICON.list);
  const autoRow = h('div', 'row');
  autoRow.appendChild(h('span', 'row-t', '自动纳入新装应用'));
  const autoSw = h('md-switch');
  autoSw.checked = S.status.autosync !== 'off';
  autoSw.addEventListener('change', function () {
    write(autoSw.checked ? 'autosync-on' : 'autosync-off', '', autoSw.checked ? '已开启自动纳入' : '已关闭自动纳入');
  });
  autoRow.appendChild(autoSw);
  s2.appendChild(autoRow);
  c2.appendChild(s2);
  box.appendChild(c2);

  box.appendChild(backupCard());
  box.appendChild(updateCard());
  return box;
}

/* ── pending / boot ────────────────────────────────────────────────────── */
function skLine(w) { const l = h('span', 'sk-line'); l.style.width = w; return l; }
function skRow() {
  const r = h('div', 'sk-row');
  r.appendChild(h('span', 'sk-ic'));
  const ls = h('div', 'sk-lines');
  ls.appendChild(skLine('54%')); ls.appendChild(skLine('32%'));
  r.appendChild(ls);
  return r;
}
function skRows(n) { const w = h('div', 'sk-rows'); for (var i = 0; i < n; i++) w.appendChild(skRow()); return w; }
export function renderPending(text, kind) {
  const box = stack();
  const c = card();
  c.appendChild(h('p', 'hint', text));
  c.appendChild(kind === 'list' ? skRows(8) : kind === 'console' ? h('div', 'console tall') : skRows(4));
  box.appendChild(c);
  return box;
}
export function bootSplash() {
  const s = h('div', 'boot-splash');
  s.setAttribute('role', 'status');
  const brand = h('div', 'boot-brand');
  const logo = h('img', 'kl-logo boot-logo');
  logo.src = logoUrl; logo.alt = '';
  brand.appendChild(logo);
  brand.appendChild(h('b', 'boot-name', 'KeyLens'));
  brand.appendChild(h('span', 'boot-sub', '正在读取设备状态…'));
  brand.appendChild(h('span', 'boot-spin'));
  s.appendChild(brand);
  return s;
}
