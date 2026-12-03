/* KeyLens WebUI —— 原语层：纯 DOM，无框架，无外部资源。
 * 组件都返回普通节点，页面负责拼装与状态；样式在 style.css。
 */

import { ICONS, ICONS_FILLED } from './icons.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function el(tag, cls, ...kids) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  for (const kid of kids.flat(4)) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
  }
  return node;
}

export function frag(...kids) {
  const f = el('div', 'kl-frag');
  for (const kid of kids.flat(4)) if (kid) f.appendChild(kid);
  return f;
}

/* ---------- 图标 ---------- */

/* 两套同源图标：默认轮廓（界面里的常规图标），`filled: true` 取实心（底栏选中态）。
 * 状态类字形（警告、错误）固定用实心——它们要够醒目，轮廓在大片浅色里会发虚。 */
const PATHS = ICONS;
const PATHS_FILLED = ICONS_FILLED;
const SOLID = new Set(['bad', 'warn']);

export function icon(name, opts = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 -960 960 960');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'kl-icon' + (opts.cls ? ' ' + opts.cls : ''));
  const solid = (opts.filled === undefined ? SOLID.has(name) : opts.filled);
  const set = solid ? PATHS_FILLED : PATHS;
  const paths = set[name] || set.info;
  /* icons.js 里的值可能是单个 d，也可能是 d 的数组（少数图标由两段组成）。 */
  for (const d of Array.isArray(paths) ? paths : [paths]) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

/* ---------- 排版 ---------- */

export function pageHead(title, subtitle, actions) {
  const head = el('header', 'kl-page-head');
  const l = el('div', 'kl-page-head-text');
  if (title) l.appendChild(el('h1', 'kl-page-title', title));
  if (subtitle) l.appendChild(el('p', 'kl-page-sub', subtitle));
  head.appendChild(l);
  if (actions && actions.length) {
    const a = el('div', 'kl-page-actions');
    actions.forEach((x) => a.appendChild(x));
    head.appendChild(a);
  }
  return head;
}

export function section(title, ...kids) {
  const box = el('section', 'kl-section');
  if (title) box.appendChild(el('h2', 'kl-section-title', title));
  for (const k of kids.flat(3)) if (k) box.appendChild(k);
  return box;
}

export function panelGroup(title, ...panels) {
  return section(title, el('div', 'kl-panel-group', ...panels.flat()));
}

/**
 * Hero 卡：首屏最重要的一张「状态块」。
 * opts: { pill, icon, title, note, meta: [节点], version, tone: 'ok'|'bad'|'info' }
 */
export function hero(opts = {}) {
  const box = el('div', 'kl-hero' + (opts.tone && opts.tone !== 'info' ? ' kl-hero-' + opts.tone : ''));
  const top = el('div', 'kl-hero-top');
  if (opts.pill) {
    const pill = el('span', 'kl-hero-pill');
    pill.appendChild(icon(opts.icon || (opts.tone === 'ok' ? 'check' : opts.tone === 'bad' ? 'bad' : 'info')));
    pill.appendChild(el('span', null, opts.pill));
    top.appendChild(pill);
  }
  if (opts.version) top.appendChild(el('span', 'kl-hero-version', opts.version));
  box.appendChild(top);
  if (opts.title) box.appendChild(el('h2', 'kl-hero-title', opts.title));
  if (opts.note) box.appendChild(el('p', 'kl-hero-note', opts.note));
  const meta = (opts.meta || []).filter(Boolean);
  if (meta.length) {
    const m = el('div', 'kl-inline');
    meta.forEach((n) => m.appendChild(n));
    box.appendChild(m);
  }
  return box;
}

export function menuRow(opts = {}) {
  const item = el('button', 'kl-entry');
  item.type = 'button';
  if (opts.icon) item.appendChild(el('span', 'kl-entry-icon', icon(opts.icon)));
  const t = el('div', 'kl-entry-text');
  t.appendChild(el('span', 'kl-entry-label', opts.label));
  if (opts.desc) t.appendChild(el('span', 'kl-entry-desc', opts.desc));
  item.appendChild(t);
  if (opts.trailing) item.appendChild(opts.trailing);
  else item.appendChild(icon('chevron'));
  if (opts.onClick) item.addEventListener('click', opts.onClick);
  return item;
}

/** 分组行容器：首行上圆角、末行下圆角由 CSS 按 :first/:last 处理。 */
export function card(cls, ...kids) {
  return el('div', 'kl-card' + (cls ? ' ' + cls : ''), ...kids);
}

export function row(label, value, opts = {}) {
  const r = el('div', 'kl-row' + (opts.mono ? ' kl-mono' : ''));
  r.appendChild(el('span', 'kl-row-label', label));
  const v = el('span', 'kl-row-value');
  if (value && value.nodeType) v.appendChild(value);
  else v.appendChild(document.createTextNode(value === undefined || value === null || value === '' ? '—' : String(value)));
  r.appendChild(v);
  return r;
}

export function stat(label, value, hint, tone) {
  const s = el('div', 'kl-stat' + (tone ? ' kl-tone-' + tone : ''));
  s.appendChild(el('div', 'kl-stat-label', label));
  s.appendChild(el('div', 'kl-stat-value', value));
  if (hint) s.appendChild(el('div', 'kl-stat-hint', hint));
  return s;
}

export function chip(label, tone) {
  return el('span', 'kl-chip' + (tone ? ' kl-chip-' + tone : ''), label);
}

const STATUS_LABEL = { ok: '正常', warn: '注意', bad: '异常', info: '信息' };
export function badge(status) {
  const s = status || 'info';
  const b = el('span', 'kl-badge kl-badge-' + s);
  b.appendChild(icon(s === 'ok' ? 'check' : s === 'warn' ? 'warn' : s === 'bad' ? 'bad' : 'info'));
  b.appendChild(el('span', null, STATUS_LABEL[s] || s));
  return b;
}

export function btn(label, opts = {}) {
  const b = el('button', 'kl-btn' + (opts.variant ? ' kl-btn-' + opts.variant : ''));
  b.type = 'button';
  if (opts.icon) b.appendChild(icon(opts.icon));
  if (label) b.appendChild(el('span', null, label));
  if (opts.disabled) b.disabled = true;
  if (opts.onClick) b.addEventListener('click', opts.onClick);
  if (opts.title) b.setAttribute('title', opts.title);
  return b;
}

export function iconBtn(name, opts = {}) {
  const b = el('button', 'kl-icon-btn' + (opts.variant ? ' kl-btn-' + opts.variant : ''));
  b.type = 'button';
  b.setAttribute('aria-label', opts.label || name);
  if (opts.title) b.setAttribute('title', opts.title);
  b.appendChild(icon(name));
  if (opts.onClick) b.addEventListener('click', opts.onClick);
  return b;
}

/**
 * 折叠块：默认收起，点标题才展开，展开时才调用 build()。
 *
 * 页面里那些「一年用一次」的操作（策略开关、池管理、来源清单）塞进这里，
 * 首屏就只剩下日常动作。build() 可以返回节点、节点数组或 null。
 */
/* 折叠块的开合状态按 key 记住：整页 refresh 会重建 DOM，不记就会自己收回去。 */
const foldOpen = new Map();

export function disclosure(label, build, opts = {}) {
  const box = el('div', 'kl-fold');
  const head = el('button', 'kl-fold-head');
  head.type = 'button';
  /* 标题和说明竖排、靠左，展开箭头放最右——和卡片里的「标题 + 副标题」保持同一套读法。 */
  const text = el('div', 'kl-fold-text');
  text.appendChild(el('span', 'kl-fold-label', label));
  if (opts.hint) text.appendChild(el('span', 'kl-fold-hint', opts.hint));
  const caret = el('span', 'kl-fold-caret');
  caret.appendChild(icon('chevron'));
  head.appendChild(text);
  head.appendChild(caret);
  const body = el('div', 'kl-fold-body');
  let built = false;
  let open = !!opts.open || (opts.key ? !!foldOpen.get(opts.key) : false);
  /* 展开态可能是"记住的"：这时不会再有 click，内容必须现在就建。
     漏了这一步，重绘后只剩一个空壳（页面上看着像整块缩成一条）。 */
  const buildNow = () => {
    if (built) return;
    built = true;
    const made = build();
    for (const n of [].concat(made || [])) if (n) body.appendChild(n);
  };
  const apply = () => {
    body.style.display = open ? '' : 'none';
    caret.style.transform = open ? 'rotate(90deg)' : '';
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  head.addEventListener('click', () => {
    open = !open;
    if (opts.key) foldOpen.set(opts.key, open);
    if (open) buildNow();
    apply();
  });
  if (open) buildNow();
  apply();
  box.appendChild(head);
  box.appendChild(body);
  return box;
}

export function empty(text, hint) {
  const e = el('div', 'kl-empty');
  e.appendChild(icon('info', { cls: 'kl-empty-icon' }));
  e.appendChild(el('p', 'kl-empty-text', text));
  if (hint) e.appendChild(el('p', 'kl-empty-hint', hint));
  return e;
}

export function spinner(text) {
  const s = el('div', 'kl-loading');
  s.appendChild(el('span', 'kl-spinner'));
  if (text) s.appendChild(el('span', null, text));
  return s;
}

export function errorBox(message, onRetry) {
  const b = el('div', 'kl-error-box');
  b.appendChild(icon('bad'));
  const t = el('div', 'kl-error-text');
  t.appendChild(el('p', null, message));
  if (onRetry) {
    const r = el('button', 'kl-btn kl-btn-tonal');
    r.type = 'button';
    r.textContent = '重试';
    r.addEventListener('click', onRetry);
    t.appendChild(r);
  }
  b.appendChild(t);
  return b;
}

export function progress(value, max) {
  const p = el('div', 'kl-progress');
  const bar = el('div', 'kl-progress-bar');
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  bar.style.width = pct.toFixed(1) + '%';
  p.appendChild(bar);
  return p;
}

/* ---------- 表单 ---------- */

export function field(opts = {}) {
  const wrap = el('label', 'kl-field');
  if (opts.label) wrap.appendChild(el('span', 'kl-field-label', opts.label));
  const input = el(opts.multiline ? 'textarea' : 'input', 'kl-input' + (opts.mono ? ' kl-mono' : ''));
  input.type = opts.type || 'text';
  if (opts.value !== undefined && opts.value !== null) input.value = String(opts.value);
  if (opts.placeholder) input.setAttribute('placeholder', opts.placeholder);
  if (opts.inputmode) input.setAttribute('inputmode', opts.inputmode);
  if (opts.rows) input.setAttribute('rows', String(opts.rows));
  if (opts.spellcheck === false) input.setAttribute('spellcheck', 'false');
  if (opts.readonly) {
    input.readOnly = true;
    input.classList.add('kl-readonly');
  }
  if (opts.onInput) input.addEventListener('input', opts.onInput);
  wrap.appendChild(input);
  if (opts.hint) wrap.appendChild(el('span', 'kl-field-hint', opts.hint));
  return wrap;
}

export function selectField(opts = {}) {
  const wrap = el('label', 'kl-field');
  if (opts.label) wrap.appendChild(el('span', 'kl-field-label', opts.label));
  const sel = el('select', 'kl-input kl-select');
  for (const o of opts.options || []) {
    const option = el('option', null, o.label);
    option.value = o.value;
    if (String(o.value) === String(opts.value)) option.selected = true;
    sel.appendChild(option);
  }
  if (opts.onChange) sel.addEventListener('change', () => opts.onChange(sel.value));
  wrap.appendChild(sel);
  if (opts.hint) wrap.appendChild(el('span', 'kl-field-hint', opts.hint));
  return wrap;
}

export function switchRow(label, checked, onChange, hint, opts = {}) {
  const wrap = el('div', 'kl-switch-row' + (opts.cls ? ' ' + opts.cls : ''));
  const control = el('button', 'kl-switch-control');
  control.type = 'button';
  control.disabled = !onChange;
  control.setAttribute('role', 'switch');
  control.setAttribute('aria-label', label);
  control.setAttribute('aria-checked', String(!!checked));
  const text = el('span', 'kl-switch-text');
  text.appendChild(el('span', 'kl-switch-label', label));
  if (hint) text.appendChild(el('span', 'kl-switch-hint', hint));
  wrap.appendChild(text);
  const sw = el('span', 'kl-switch', el('span', 'kl-switch-knob'));
  sw.setAttribute('aria-hidden', 'true');
  control.appendChild(sw);
  wrap.appendChild(control);
  let pending = false;
  control.addEventListener('click', async () => {
    if (!onChange || pending) return;
    const next = control.getAttribute('aria-checked') !== 'true';
    pending = true;
    try {
      if (await onChange(next) !== false) control.setAttribute('aria-checked', String(next));
    } finally {
      pending = false;
    }
  });
  return wrap;
}

/* ---------- 表格 ---------- */

export function table(headers, rows, opts = {}) {
  const wrap = el('div', 'kl-table-wrap');
  const t = el('table', 'kl-table' + (opts.cls ? ' ' + opts.cls : ''));
  const thead = el('thead');
  const tr = el('tr');
  for (const h of headers) tr.appendChild(el('th', null, h));
  thead.appendChild(tr);
  t.appendChild(thead);
  const tbody = el('tbody');
  for (const r of rows) {
    const rowEl = el('tr');
    for (const cell of r) {
      const td = el('td');
      if (cell && cell.nodeType) td.appendChild(cell);
      else td.textContent = cell === undefined || cell === null ? '' : String(cell);
      rowEl.appendChild(td);
    }
    tbody.appendChild(rowEl);
  }
  t.appendChild(tbody);
  wrap.appendChild(t);
  return wrap;
}

/* ---------- 浮层 ---------- */

let toastTimer = 0;

export function toast(message, tone = 'info') {
  let layer = document.getElementById('kl-toast');
  if (!layer) {
    layer = el('div', 'kl-toast-layer');
    layer.id = 'kl-toast';
    document.body.appendChild(layer);
  }
  layer.textContent = '';
  const t = el('div', 'kl-toast kl-toast-' + tone, message);
  layer.appendChild(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => layer && layer.textContent && (layer.textContent = ''), tone === 'bad' ? 6000 : 3200);
}

/* 弹层也要吃系统返回键：开的时候压一条历史，返回或点关闭都把它弹掉。
   否则返回键会把页面往后翻，弹层却还盖在上面。 */
let sheetHistory = false;
let swallowPop = 0;

function detachScrim() {
  const s = document.getElementById('kl-scrim');
  if (s) s.remove();
}

export function closeDialog() {
  if (!document.getElementById('kl-scrim')) return;
  detachScrim();
  if (sheetHistory) {
    sheetHistory = false;
    swallowPop += 1;
    try { history.back(); } catch (e) { swallowPop -= 1; }
  }
}

/** 返回键交给弹层处理：true 表示这次返回只关了弹层，不要再走路由。 */
export function handleBack() {
  if (swallowPop > 0) { swallowPop -= 1; return true; }
  if (!sheetHistory) return false;
  sheetHistory = false;
  detachScrim();
  return true;
}

/** 通用底部弹层：返回 { close }，content 是节点或 (close) => 节点。 */
export function sheet(opts = {}) {
  /* 换内容时沿用已有那条历史记录，别一条弹层压两层。 */
  const reused = !!document.getElementById('kl-scrim');
  detachScrim();
  const scrim = el('div', 'kl-scrim');
  scrim.id = 'kl-scrim';
  scrim.addEventListener('click', (e) => {
    if (e.target === scrim) closeDialog();
  });
  const panel = el('div', 'kl-sheet');
  panel.appendChild(el('div', 'kl-sheet-grabber'));
  const head = el('div', 'kl-sheet-head');
  head.appendChild(el('h2', 'kl-sheet-title', opts.title || ''));
  head.appendChild(iconBtn('close', { onClick: closeDialog, label: '关闭' }));
  panel.appendChild(head);
  const body = el('div', 'kl-sheet-body');
  const content = typeof opts.content === 'function' ? opts.content(closeDialog) : opts.content;
  if (content) body.appendChild(content);
  panel.appendChild(body);
  if (opts.actions && opts.actions.length) {
    const foot = el('div', 'kl-sheet-actions');
    opts.actions.forEach((a) => foot.appendChild(a));
    panel.appendChild(foot);
  }
  scrim.appendChild(panel);
  document.body.appendChild(scrim);
  if (!reused && typeof history !== 'undefined' && history && history.pushState) {
    try {
      history.pushState({ klSheet: true }, '');
      sheetHistory = true;
    } catch (e) {
      sheetHistory = false; /* 地址栏不让压栈时退回「只能用关闭按钮」 */
    }
  }
  return { close: closeDialog, panel, body };
}

export function confirmDialog(title, message, okLabel, onOk) {
  return sheet({
    title,
    content: el('p', 'kl-dialog-text', message),
    actions: [
      btn('取消', { variant: 'text', onClick: closeDialog }),
      btn(okLabel || '确定', {
        variant: 'filled',
        onClick: () => {
          closeDialog();
          onOk && onOk();
        },
      }),
    ],
  });
}

/* ---------- 小工具 ---------- */

export function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + ' B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
  return (v / 1024 / 1024).toFixed(1) + ' MB';
}

export function fmtTime(ms) {
  const v = Number(ms) || 0;
  if (!v) return '—';
  const d = new Date(v);
  const p = (x) => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

export function fmtDays(days) {
  const d = Number(days);
  if (!isFinite(d)) return '—';
  if (d < 0) return '已过期 ' + Math.abs(Math.round(d)) + ' 天';
  if (d === 0) return '今天到期';
  return d + ' 天';
}

export function debounce(fn, ms) {
  let t = 0;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}
