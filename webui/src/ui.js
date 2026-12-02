/* KeyLens WebUI —— 原语层：纯 DOM，无框架，无外部资源。
 * 组件都返回普通节点，页面负责拼装与状态；样式在 style.css。
 */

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

const PATHS = {
  home: ['M12 3 3 11h2v9h6v-6h2v6h6v-9h2z'],
  /* 功能：Opticon 的 tab 用 Icons.Default.Build（扳手） */
  apps: ['M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z'],
  list: ['M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z'],
  identity: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4 0-8 2-8 4v2h16v-2c0-2-4-4-8-4z'],
  shield: ['M12 2 4 5v6c0 5 3.4 9.5 8 11 4.6-1.5 8-6 8-11V5z'],
  more: ['M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z'],
  refresh: ['M12 5V2L7 6.5 12 11V8a5 5 0 1 1-5 5H5a7 7 0 1 0 7-8z'],
  check: ['M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z'],
  warn: ['M12 2 1 21h22z', 'M11 9h2v6h-2zm0 8h2v2h-2z'],
  bad: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm5 13.6-1.4 1.4L12 13.4l-3.6 3.6L7 15.6 10.6 12 7 8.4 8.4 7l3.6 3.6L15.6 7 17 8.4 13.4 12z'],
  key: ['M14.5 9.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z', 'M12 2a7.5 7.5 0 0 0-2.3 14.6L9 22h6l-.7-5.4A7.5 7.5 0 0 0 12 2z'],
  cert: ['M12 2l2.3 1.7 2.9-.3 1 2.7 2.5 1.5-1 2.7 1 2.7-2.5 1.5-1 2.7-2.9-.3L12 19l-2.3-1.7-2.9.3-1-2.7L3.3 13.3l1-2.7-1-2.7 2.5-1.5 1-2.7 2.9.3z', 'M10.8 13.6 8.6 11.4l-1.2 1.2 3.4 3.4 5.6-5.6-1.2-1.2z'],
  search: ['M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5zM10 14a4 4 0 1 1 0-8 4 4 0 0 1 0 8z'],
  close: ['M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z'],
  trash: ['M6 7h12l-1 14H7z', 'M9 4h6v2H9z'],
  add: ['M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z'],
  save: ['M5 3h11l3 3v15H5z', 'M8 5v5h7V5z', 'M9 13h6v6H9z'],
  download: ['M11 3h2v9l3.2-3.2 1.4 1.4L12 16l-5.6-5.8 1.4-1.4L11 12z', 'M4 19h16v2H4z'],
  backup: ['M12 3a9 9 0 1 0 9 9h-2a7 7 0 1 1-7-7v4l5-4-5-4z'],
  /* 日志：Opticon 用 AutoMirrored.Filled.List（三条等长横线） */
  logs: ['M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z'],
  info: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2zm0-8h-2V7h2z'],
  settings: ['M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z', 'M19.4 13a7.6 7.6 0 0 0 0-2l2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-1.7-1L15 3.6h-4l-.4 2.5c-.6.2-1.2.6-1.7 1l-2.3-1-2 3.4L6.6 11a7.6 7.6 0 0 0 0 2l-2 1.5 2 3.4 2.3-1c.5.4 1.1.8 1.7 1l.4 2.5h4l.4-2.5c.6-.2 1.2-.6 1.7-1l2.3 1 2-3.4z'],
  chevron: ['M9.5 6.5 15 12l-5.5 5.5L8 16l4-4-4-4z'],
  back: ['M14.5 6.5 8 12l6.5 5.5L16 16l-4-4 4-4z'],
  copy: ['M8 2h10a2 2 0 0 1 2 2v12h-2V4H8z', 'M6 6h10v16H6z'],
  lock: ['M12 2a4 4 0 0 0-4 4v3H7v13h10V9h-1V6a4 4 0 0 0-4-4zm-2 7V6a2 2 0 0 1 4 0v3z'],
  clock: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4V6h-2v7.6l5.2 3.1 1-1.7z'],
  update: ['M12 3a9 9 0 0 1 9 9h2l-4 4-4-4h2a5 5 0 1 0-5 5v2a7 7 0 1 1 0-14z'],
  dot: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  play: ['M8 5v14l11-7z'],
  stop: ['M6 6h12v12H6z'],
  eye: ['M12 5c-5 0-9 4.5-9 7s4 7 9 7 9-4.5 9-7-4-7-9-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8z'],
};

export function icon(name, opts = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'kl-icon' + (opts.cls ? ' ' + opts.cls : ''));
  const paths = PATHS[name] || PATHS.info;
  for (const d of paths) {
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
 * opts: { pill, icon, title, meta: [节点], version, tone: 'ok'|'bad'|'info' }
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
export function disclosure(label, build, opts = {}) {
  const box = el('div', 'kl-fold');
  const head = el('button', 'kl-fold-head');
  head.type = 'button';
  const caret = el('span', 'kl-fold-caret');
  caret.appendChild(icon('chevron'));
  head.appendChild(caret);
  head.appendChild(el('span', 'kl-fold-label', label));
  if (opts.hint) head.appendChild(el('span', 'kl-fold-hint', opts.hint));
  const body = el('div', 'kl-fold-body');
  let built = false;
  let open = !!opts.open;
  const apply = () => {
    body.style.display = open ? '' : 'none';
    caret.style.transform = open ? 'rotate(90deg)' : '';
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  head.addEventListener('click', () => {
    open = !open;
    if (open && !built) {
      built = true;
      const made = build();
      for (const n of [].concat(made || [])) if (n) body.appendChild(n);
    }
    apply();
  });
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

export function closeDialog() {
  const s = document.getElementById('kl-scrim');
  if (s) s.remove();
}

/** 通用底部弹层：返回 { close }，content 是节点或 (close) => 节点。 */
export function sheet(opts = {}) {
  closeDialog();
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
