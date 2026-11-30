/* KeyLens WebUI —— 外壳：路由、状态栏、底部导航、主题。
 * 页面各自渲染，数据一律走 api.js（单行 JSON 契约）。
 */

import { checkContract, state, hasBridge } from './api.js';
import { el, icon, btn, spinner, errorBox, toast } from './ui.js';
import * as theme from './theme.js';
import { simple } from './mode.js';

import * as home from './pages/home.js';
import * as targets from './pages/targets.js';
import * as identity from './pages/identity.js';
import * as evidence from './pages/evidence.js';
import * as more from './pages/more.js';

/* simple: true 的页在「简单模式」也出现在底栏；false 的页只有完整模式才露出来。
 * 路由表仍然是全部页——从首页的引导按钮依旧能跳进被藏起来的页。 */
const TABS = [
  { id: 'home', label: '首页', icon: 'home', page: home, simple: true },
  { id: 'targets', label: '名单', icon: 'list', page: targets, simple: true },
  { id: 'identity', label: '身份', icon: 'identity', page: identity, simple: false },
  { id: 'evidence', label: '证据', icon: 'shield', page: evidence, simple: true },
  { id: 'more', label: '更多', icon: 'more', page: more, simple: true },
];

function navTabs() {
  const s = simple();
  return TABS.filter((t) => t.simple || !s);
}

const TAB_BY_ID = Object.fromEntries(TABS.map((t) => [t.id, t]));

const shell = {
  root: null,
  bar: null,
  barTitle: null,
  barSub: null,
  view: null,
  nav: null,
  banner: null,
  navButtons: {},
};

let renderToken = 0;
/* 初始留空：首次 route() 一定会真正渲染一次（否则首屏会是空的）。 */
let current = { tab: '', sub: '', param: '' };
let loaded = false;

function parseHash() {
  const h = String((globalThis.location && location.hash) || '').replace(/^#\/?/, '');
  return splitPath(h);
}

function splitPath(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  if (!parts.length) return { tab: 'home', sub: '', param: '' };
  const tab = TAB_BY_ID[parts[0]] ? parts[0] : 'home';
  return { tab, sub: parts[1] || '', param: parts.slice(2).join('/') || '' };
}

function pathOf(state) {
  return state.tab + (state.sub ? '/' + state.sub : '') + (state.param ? '/' + state.param : '');
}

function hashFor(path) {
  return '#/' + String(path || 'home').replace(/^\/+/, '');
}

function pushHash(h) {
  try {
    if (typeof history !== 'undefined' && history && history.replaceState) {
      history.replaceState(null, '', h);
      return;
    }
  } catch (e) { /* 落到 location.hash */ }
  try {
    if (globalThis.location) globalThis.location.hash = h;
  } catch (e) { /* 影子 DOM 里就是没有地址栏 */ }
}

export function go(path, replace) {
  const h = hashFor(path);
  if (replace) {
    pushHash(h);
    apply(splitPath(path), true);
  } else if (current && pathOf(current) === String(path).replace(/^\/+/, '')) {
    apply(splitPath(path), true);
  } else {
    pushHash(h);
    apply(splitPath(path), true);
  }
}

export function back() {
  const { tab, sub } = current;
  go(sub ? tab : 'home');
}

/* ---------- 主题（实现见 theme.js） ---------- */

export const setTheme = theme.set;
export const applyTheme = theme.apply;
export const themeMode = theme.read;

/* ---------- 外壳 ---------- */

function buildShell() {
  let root = document.getElementById('kl-app');
  if (!root) {
    root = el('div', 'kl-app');
    root.id = 'kl-app';
    document.body.appendChild(root);
  }
  root.textContent = '';

  const bar = el('header', 'kl-topbar');
  const lead = el('div', 'kl-topbar-lead');
  const mark = el('span', 'kl-mark');
  mark.appendChild(icon('key'));
  lead.appendChild(mark);
  const titles = el('div', 'kl-topbar-titles');
  const t = el('span', 'kl-topbar-title', 'KeyLens');
  const s = el('span', 'kl-topbar-sub', '密钥认证后端');
  titles.appendChild(t);
  titles.appendChild(s);
  lead.appendChild(titles);
  bar.appendChild(lead);

  const tools = el('div', 'kl-topbar-tools');
  tools.appendChild(btn('刷新', { icon: 'refresh', variant: 'text', onClick: () => route(true) }));
  bar.appendChild(tools);
  root.appendChild(bar);

  const banner = el('div', 'kl-banner');
  banner.style.display = 'none';
  root.appendChild(banner);

  const view = el('main', 'kl-view');
  view.id = 'kl-view';
  root.appendChild(view);

  const nav = el('nav', 'kl-nav');
  nav.setAttribute('aria-label', '主导航');
  const buttons = {};
  for (const tab of navTabs()) {
    const b = el('button', 'kl-nav-item');
    b.type = 'button';
    b.setAttribute('aria-label', tab.label);
    const halo = el('span', 'kl-nav-halo');
    halo.appendChild(icon(tab.icon));
    b.appendChild(halo);
    b.appendChild(el('span', 'kl-nav-label', tab.label));
    b.addEventListener('click', () => go(tab.id));
    nav.appendChild(b);
    buttons[tab.id] = b;
  }
  root.appendChild(nav);

  shell.root = root;
  shell.bar = bar;
  shell.barTitle = t;
  shell.barSub = s;
  shell.view = view;
  shell.nav = nav;
  shell.banner = banner;
  shell.navButtons = buttons;
}

/* 模式切换后重建外壳（底栏少一项/多一项），再按当前路由重画页面。
 * 导出是给没有 window 事件的环境（桌面预览、渲染自检）直接调的。 */
export function refreshShell() {
  buildShell();
  apply(current, true);
}

function rebuild() {
  refreshShell();
}

function setActiveTab(tab) {
  for (const [id, b] of Object.entries(shell.navButtons)) {
    const on = id === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  }
}

function setBanner(text, tone) {
  const b = shell.banner;
  if (!b) return;
  if (!text) {
    b.style.display = 'none';
    b.textContent = '';
    return;
  }
  b.style.display = '';
  b.className = 'kl-banner' + (tone ? ' kl-banner-' + tone : '');
  b.textContent = '';
  b.appendChild(icon(tone === 'bad' ? 'bad' : 'warn'));
  b.appendChild(el('span', null, text));
}

/* ---------- 渲染 ---------- */

async function apply(next, force) {
  const same = !force && next.tab === current.tab && next.sub === current.sub && next.param === current.param;
  current = next;
  const tab = TAB_BY_ID[next.tab];
  setActiveTab(next.tab);

  const title = tab.label;
  if (shell.barTitle) shell.barTitle.textContent = 'KeyLens · ' + title;

  if (same && !force) return;

  const token = ++renderToken;
  const view = shell.view;
  view.textContent = '';
  view.appendChild(spinner('读取中'));

  const ctx = {
    tab: next.tab,
    sub: next.sub,
    param: next.param,
    go,
    back,
    refresh: () => apply(current, true),
    setSub: (sub, param) => go(next.tab + (sub ? '/' + sub : '') + (param ? '/' + param : '')),
    setBanner,
  };

  try {
    const node = await tab.page.render(ctx);
    if (token !== renderToken) return;
    view.textContent = '';
    if (node) view.appendChild(node);
    view.scrollTop = 0;
  } catch (e) {
    if (token !== renderToken) return;
    view.textContent = '';
    view.appendChild(errorBox('页面渲染失败：' + ((e && e.message) || e), () => apply(current, true)));
  }
}

function route(force) {
  return apply(parseHash(), force);
}

/** 供自检/预览直接渲染某一页（'home' / 'more/doctor'）。 */
export async function show(path) {
  if (!loaded) await boot();
  await apply(splitPath(path), true);
}

/* ---------- 启动 ---------- */

export async function boot() {
  if (loaded) return;
  loaded = true;
  theme.apply(theme.read());
  buildShell();
  const contract = await checkContract();
  if (state.contractError) {
    setBanner(state.contractError, 'bad');
  } else if (!hasBridge()) {
    setBanner('未检测到管理器通道，界面处于只读演示模式', 'warn');
  } else if (contract && contract.api === 5) {
    const n = (contract.commands || []).length;
    if (shell.barSub) shell.barSub.textContent = 'v' + (contract.version || '5') + ' · ' + n + ' 条命令';
  }
  window.addEventListener('hashchange', () => route());
  window.addEventListener('kl-mode', () => rebuild());
  await route();
}

if (!globalThis.__KL_NO_AUTOBOOT__) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => boot());
  } else {
    boot();
  }
}

export { TABS, current };
