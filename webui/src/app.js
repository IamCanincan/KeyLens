/* KeyLens WebUI —— 外壳：路由、状态栏、底部导航、主题。
 * 页面各自渲染，数据一律走 api.js（单行 JSON 契约）。
 */

import { checkContract, state, hasBridge } from './api.js';
import { el, icon, btn, iconBtn, spinner, errorBox, toast } from './ui.js';
import * as theme from './theme.js';

import * as home from './pages/home.js';
import * as features from './pages/features.js';
import * as logs from './pages/logs.js';
import * as settings from './pages/settings.js';
import * as targets from './pages/targets.js';
import * as identity from './pages/identity.js';
import * as evidence from './pages/evidence.js';
import * as doctor from './pages/doctor.js';

/* 底栏四项：主页 / 功能 / 日志 / 设置。
 * 名单、keybox、身份、体检是「功能」下的二级页，仍然可路由（nav: false），只是不占底栏格子。 */
const TABS = [
  { id: 'home', label: '主页', icon: 'home', page: home, nav: true },
  { id: 'features', label: '功能', icon: 'apps', page: features, nav: true },
  { id: 'logs', label: '日志', icon: 'logs', page: logs, nav: true },
  { id: 'settings', label: '设置', icon: 'settings', page: settings, nav: true },
  { id: 'targets', label: '名单', icon: 'list', page: targets, nav: false },
  { id: 'identity', label: '身份', icon: 'identity', page: identity, nav: false },
  { id: 'evidence', label: '证据', icon: 'shield', page: evidence, nav: false },
  { id: 'doctor', label: '体检', icon: 'check', page: doctor, nav: false },
];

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

function pushHash(h, replace) {
  const hist = typeof history !== 'undefined' && history && history.pushState ? history : null;
  if (hist) {
    try {
      if (replace) hist.replaceState(null, '', h);
      else hist.pushState(null, '', h);
      return;
    } catch (e) { /* file:// 之类不许改地址，落到 location.hash */ }
  }
  try {
    if (!globalThis.location) return;
    if (replace && globalThis.location.replace) globalThis.location.replace(h);
    else globalThis.location.hash = h;
  } catch (e) { /* 影子 DOM 里就是没有地址栏 */ }
}

/** 栈里还有上一页就退一格，否则原地替换（不制造新的历史记录）。 */
function canStepBack() {
  return !!(
    typeof history !== 'undefined'
    && history
    && history.back
    && typeof history.length === 'number'
    && history.length > 1
  );
}

export function go(path, replace) {
  const h = hashFor(path);
  if (replace) {
    pushHash(h, true);
    apply(splitPath(path), true);
  } else if (current && pathOf(current) === String(path).replace(/^\/+/, '')) {
    apply(splitPath(path), true);
  } else {
    pushHash(h, false);
    apply(splitPath(path), true);
  }
}

/**
 * 页内返回：优先退浏览器历史的上一格（硬件/手势返回走的是同一条路），
 * 到栈底就回上一级页面。已经在主页时什么都不做——让管理器自己退出 WebUI，
 * 这样「只有主页按返回才回到管理器」这条规则由历史栈本身保证。
 */
export function back() {
  const { tab, sub } = current;
  // 已经在主页：什么也不做，把返回交给管理器（退到管理器首页）。
  if (!sub && tab === 'home') return;
  if (canStepBack()) {
    try {
      history.back();
      return;
    } catch (e) { /* 落到下方 */ }
  }
  go(sub ? tab : 'features', true);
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
  const t = el('span', 'kl-topbar-title', '首页');
  const s = el('span', 'kl-topbar-sub', '密钥认证后端');
  titles.appendChild(t);
  titles.appendChild(s);
  lead.appendChild(titles);
  bar.appendChild(lead);

  const tools = el('div', 'kl-topbar-tools');
  tools.appendChild(iconBtn('refresh', { label: '刷新', onClick: () => route(true) }));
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
  for (const tab of TABS) {
    if (tab.nav === false) continue;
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
  attachScroll();
}

/* 往下滚时把大标题压扁、把药丸导航收起来；回到顶部再放出来。
 * 用 6px 的容差，避免手指轻抖让导航反复跳。 */
let lastScroll = 0;
function attachScroll() {
  if (attachScroll.done) return;
  attachScroll.done = true;
  const apply = () => {
    const y = Math.max(0, window.scrollY || document.documentElement.scrollTop || 0);
    shell.bar && shell.bar.classList.toggle('compact', y > 18);
    if (!shell.nav) return;
    if (y < 72) {
      shell.nav.classList.remove('hidden');
    } else if (y > lastScroll + 6) {
      shell.nav.classList.add('hidden');
    } else if (y < lastScroll - 6) {
      shell.nav.classList.remove('hidden');
    }
    lastScroll = y;
  };
  window.addEventListener('scroll', apply, { passive: true });
  apply();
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

  if (shell.barTitle) shell.barTitle.textContent = tab.label;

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

/**
 * 深链接进来时在底下补一格主页：这样任何二级页按返回都先回主页（或上一页），
 * 而不是第一次按返回就直接退出 WebUI。
 */
function seedHistory() {
  if (!(typeof history !== 'undefined' && history && history.pushState)) return;
  const here = pathOf(current);
  try {
    history.replaceState(null, '', hashFor('home'));
    if (here !== 'home') history.pushState(null, '', hashFor(here));
  } catch (e) { /* 不允许改地址就保持原样 */ }
}

function route(force) {
  return apply(parseHash(), force);
}

/** 供自检/预览直接渲染某一页（'home' / 'doctor'）。 */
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
  // 硬件/手势返回：退一格回上一页，退到栈底（主页）再按才会交给管理器退出。
  window.addEventListener('popstate', () => route());
  await route();
  seedHistory();
}

if (!globalThis.__KL_NO_AUTOBOOT__) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => boot());
  } else {
    boot();
  }
}

export { TABS, current };
