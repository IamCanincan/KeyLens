/* KeyLens WebUI —— 外壳：路由、状态栏、底部导航、主题。
 * 页面各自渲染，数据一律走 api.js（单行 JSON 契约）。
 */

import { checkContract, state, hasBridge } from './api.js';
import { el, icon, iconBtn, spinner, errorBox, handleBack } from './ui.js';
import { attachPager } from './pager.js';
import * as theme from './theme.js';
import { applyDynamicColor } from './dynamic-color.js';

import * as home from './pages/home.js';
import * as features from './pages/features.js';
import * as logs from './pages/logs.js';
import * as settings from './pages/settings.js';
import * as targets from './pages/targets.js';
import * as identity from './pages/identity.js';
import * as evidence from './pages/evidence.js';
import * as presets from './pages/presets.js';

/* 底栏四项：主页 / 功能 / 日志 / 设置。
 * 名单、keybox、身份是「功能」下的二级页，仍然可路由（nav: false），只是不占底栏格子。 */
const TABS = [
  { id: 'home', label: '主页', icon: 'home', page: home, nav: true },
  { id: 'features', label: '功能', icon: 'apps', page: features, nav: true },
  { id: 'logs', label: '日志', icon: 'logs', page: logs, nav: true },
  { id: 'settings', label: '设置', icon: 'settings', page: settings, nav: true },
  { id: 'targets', label: '名单', icon: 'list', page: targets, nav: false },
  { id: 'identity', label: '身份', icon: 'identity', page: identity, nav: false },
  { id: 'evidence', label: '证据', icon: 'shield', page: evidence, nav: false },
  { id: 'presets', label: '配置档案', icon: 'backup', page: presets, nav: false },
];

const TAB_BY_ID = Object.fromEntries(TABS.map((t) => [t.id, t]));

/* 顶栏标题就是「这一页叫什么」（Opticon LargeFlexibleTopAppBar 的单一标题源）：
 * 底栏四页用底栏的名字，二级页用自己更具体的名字 —— 页内不再重复画大标题。 */
const SUB_TITLES = {
  targets: '目标名单',
  identity: '设备身份',
  evidence: 'keybox 与出证',
  'evidence/bind': '绑定应用',
  'identity/profiles': '按应用覆盖',
  presets: '配置档案',
};

const shell = {
  bar: null,
  barTitle: null,
  view: null,
  nav: null,
  banner: null,
  navButtons: {},
};

let renderToken = 0;
/* 初始留空：首次 route() 一定会真正渲染一次（否则首屏会是空的）。 */
let current = { tab: '', sub: '', param: '' };
let loaded = false;
let pagePreview;
const scrollByPath = new Map();
let renderedPath = '';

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

/* 层级：主页 0、底栏其余三页（功能 / 日志 / 设置）1、功能下的二级页 2。
   历史栈必须和层级一一对应（index === depth），否则返回会落在错的页，或者要按好几次
   才退得出去。所以：往深一层 push，平级 replace，往浅了用 history.go(-k) 真的退回去。 */
let pendingRoute = null;

function depthOf(state) {
  if (!state || state.tab === 'home') return 0;
  const tab = TAB_BY_ID[state.tab];
  const base = tab && tab.nav === false ? 2 : 1;
  /* 二级页下面还能再挂一层（比如证据 → 按应用绑定），层级跟着 sub 走。 */
  return base + (state.sub ? 1 : 0);
}

/** 上一层页面：二级页回「功能」，底栏其余三页回主页，主页回主页（交给管理器退出）。 */
function parentOf(state) {
  if (state.sub) return state.tab;
  return depthOf(state) >= 2 ? 'features' : 'home';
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

function canStepBack() {
  return !!(
    typeof history !== 'undefined'
    && history
    && history.back
    && typeof history.length === 'number'
    && history.length > 1
  );
}

function stepUp(next, hops) {
  if (hops <= 0) return false;
  if (typeof history === 'undefined' || !history || !history.go || !canStepBack()) return false;
  pendingRoute = next;
  try {
    if (history.go(-hops) !== false) return true;
  } catch (e) {
  }
  pendingRoute = null;
  return false;
}

export function go(path, replace) {
  const target = String(path || 'home').replace(/^\/+/, '');
  const next = splitPath(target);
  const now = pathOf(next);
  if (now === pathOf(current)) {
    apply(next, true);
    return;
  }
  const from = depthOf(current);
  const to = depthOf(next);
  if (!replace && to < from && stepUp(next, from - to)) return;
  if (to - from > 1) pushHash(hashFor('features'), false);
  if (to > from) pushHash(hashFor(now), false);
  else pushHash(hashFor(now), true);
  apply(next, true);
}

/**
 * 页内返回：二级页回「功能」，功能 / 日志 / 设置回主页。
 * 已经在主页时什么都不做——退出交给管理器，
 * 这样「只有主页按返回才回到管理器」这条规则由历史栈本身保证。
 */
export function back() {
  const want = parentOf(current);
  if (pathOf(current) === want) return;
  go(want);
}

/* ---------- 主题（实现见 theme.js） ---------- */

/* 状态栏底色：KSU 的管理器是 edge-to-edge，状态栏那块显示的就是页面自己的背景。
   把根元素的 background-color 与 <meta name="theme-color"> 一起同步成 surface，
   否则 WebView 底下那层默认底色会在顶栏上方露一条不同颜色的带。 */
function syncThemeColor() {
  const root = document.documentElement;
  if (!root) return;
  const bg = getComputedStyle(root).getPropertyValue('--md-sys-color-surface').trim();
  if (!bg) return;
  root.style.backgroundColor = bg;
  let meta = document.head && document.head.querySelector('meta[name="theme-color"]');
  if (!meta && document.head) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  if (meta) meta.setAttribute('content', bg);
}

export const setTheme = (mode) => {
  theme.set(mode);
  syncThemeColor();
};
export const applyTheme = theme.apply;
export const themeMode = theme.read;

/* ---------- 外壳 ---------- */

/* 顶栏返回箭头自己画：图标字体里那枚 Material chevron 笔画太细，
   24px 下像一条划痕。这里用两段圆头描边（杆 + 箭头）拼一支完整的箭头。 */
function backGlyph() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'kl-icon kl-back-icon');
  svg.setAttribute('aria-hidden', 'true');
  const line = (d) => {
    const el = document.createElementNS(NS, 'path');
    el.setAttribute('d', d);
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', 'currentColor');
    el.setAttribute('stroke-width', '2.2');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(el);
  };
  line('M19.5 12h-15');
  line('M11.2 5.3 4.5 12l6.7 6.7');
  return svg;
}

function backButton() {
  const b = el('button', 'kl-icon-btn kl-topbar-back');
  b.type = 'button';
  b.setAttribute('aria-label', '返回');
  b.appendChild(backGlyph());
  b.addEventListener('click', () => back());
  return b;
}

function createScreen() {
  const screen = el('div', 'kl-screen');
  const bar = el('header', 'kl-topbar');
  /* 顶栏左侧返回箭头：凡「退得回去」的页面都画（二级页 → 它的一级页）。
   * 页内不再各画一个，免得同一个动作出现两个入口。 */
  const barBack = backButton();
  barBack.style.display = 'none';
  bar.appendChild(barBack);
  const lead = el('div', 'kl-topbar-lead');
  const titles = el('div', 'kl-topbar-titles');
  const t = el('span', 'kl-topbar-title', '首页');
  titles.appendChild(t);
  lead.appendChild(titles);
  bar.appendChild(lead);
  screen.appendChild(bar);

  const view = el('main', 'kl-view');
  screen.appendChild(view);
  return { screen, bar, barTitle: t, barBack, view };
}

function updateHeader(pane, tab, sub) {
  pane.barTitle.textContent = (sub && SUB_TITLES[tab.id + '/' + sub]) || SUB_TITLES[tab.id] || tab.label;
  pane.barBack.style.display = tab.nav ? 'none' : '';
  pane.view.classList.toggle('kl-view-secondary', !tab.nav);
}

function buildShell() {
  let root = document.getElementById('kl-app');
  if (!root) {
    root = el('div', 'kl-app');
    root.id = 'kl-app';
    document.body.appendChild(root);
  }
  root.classList.add('kl-app');
  root.textContent = '';
  const banner = el('div', 'kl-banner');
  banner.style.display = 'none';
  root.appendChild(banner);
  const stage = el('div', 'kl-stage');
  root.appendChild(stage);
  const pane = createScreen();
  pane.view.id = 'kl-view';
  stage.appendChild(pane.screen);

  const nav = el('nav', 'kl-nav');
  nav.setAttribute('aria-label', '主导航');
  const buttons = {};
  const order = [];
  for (const tab of TABS) {
    if (tab.nav === false) continue;
    const b = el('button', 'kl-nav-item');
    b.type = 'button';
    b.setAttribute('aria-label', tab.label);
    const halo = el('span', 'kl-nav-halo');
    halo.appendChild(icon(tab.icon));
    b.appendChild(halo);
    b.appendChild(el('span', 'kl-nav-label', tab.label));
    b.addEventListener('click', () => shell.pager.animateTo(order.indexOf(tab.id)));
    nav.appendChild(b);
    buttons[tab.id] = b;
    order.push(tab.id);
  }
  root.appendChild(nav);
  attachNavDrag(nav, order, (index) => shell.pager.animateTo(index));

  Object.assign(shell, pane, { nav, banner, navButtons: buttons });
  attachScroll();
  shell.pager = attachPager(stage, {
    active: () => shell.screen,
    position: () => order.indexOf(current.tab),
    preview: (index) => previewScreen(order[index]),
    highlight: (index) => setVisualTab(order[index]),
    select: (index) => go(order[index]),
  });
}

const NAV_SCROLL_SLOP = 16;
const NAV_NEAR_TOP = 72;
/* 顶栏收起用双阈值：往下过 40 才收，回到 6 以内才展开。
   单阈值会在 18px 附近来回抖，标题看起来像在抽搐。 */
const COMPACT_ON = 40;
const COMPACT_OFF = 6;
let lastScroll = 0;
let navHidden = null;

function scrollPosition() {
  return Math.max(0, shell.screen.scrollTop || 0);
}

function syncNavVisibility() {
  /* 底栏只在二级页隐藏；滚动时时不再收起 —— 每帧切换 fixed 元素的
     显隐会让整屏重绘，那正是「一顿一顿」的来源。 */
  const hidden = TAB_BY_ID[current.tab].nav === false;
  if (hidden === navHidden) return;
  navHidden = hidden;
  shell.nav.classList.toggle('hidden', hidden);
  shell.nav.setAttribute('aria-hidden', String(hidden));
  shell.nav.inert = hidden;
  for (const button of Object.values(shell.navButtons)) button.tabIndex = hidden ? -1 : 0;
}

function resetNavScroll() {
  lastScroll = scrollPosition();
  navHidden = null;
  shell.bar.classList.toggle('compact', lastScroll > COMPACT_ON);
  syncNavVisibility();
}

function attachScroll() {
  let queued = false;
  const step = () => {
    queued = false;
    if (!current.tab) return;
    const position = scrollPosition();
    lastScroll = position;
    if (position > COMPACT_ON) shell.bar.classList.add('compact');
    else if (position < COMPACT_OFF) shell.bar.classList.remove('compact');
  };
  /* 滚动事件按帧合并：每帧最多读一次 scrollTop、改一次类名。 */
  shell.screen.addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(step);
  }, { passive: true });
}

function attachNavDrag(nav, order, select) {
  const items = Array.from(nav.querySelectorAll('.kl-nav-item'));
  let gesture = null;
  let suppressClick = false;

  const nearest = (x) => {
    let best = 0;
    let distance = Infinity;
    items.forEach((button, index) => {
      const rect = button.getBoundingClientRect();
      const next = Math.abs(rect.left + rect.width / 2 - x);
      if (next < distance) {
        distance = next;
        best = index;
      }
    });
    return best;
  };

  const preview = (x) => {
    const target = nearest(x);
    if (gesture.target !== target) {
      gesture.target = target;
      items.forEach((button, index) => {
        button.classList.toggle('kl-drag-source', index === gesture.source);
        button.classList.toggle('kl-drag-target', index === target);
      });
      const iconNode = items[target].querySelector('.kl-nav-halo .kl-icon');
      gesture.ghost.textContent = '';
      if (iconNode) gesture.ghost.appendChild(iconNode.cloneNode(true));
    }
    const rect = nav.getBoundingClientRect();
    const halo = 44;
    const padding = 6;
    gesture.ghost.style.left = Math.round(Math.min(Math.max(x - rect.left - halo / 2, padding), rect.width - padding - halo)) + 'px';
  };

  const finish = (event, commit) => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const target = commit ? nearest(event.clientX) : null;
    gesture.ghost.remove();
    gesture = null;
    items.forEach((button) => button.classList.remove('kl-drag-source', 'kl-drag-target'));
    if (target != null && !nav.inert && order[target] !== current.tab) select(target);
  };

  nav.addEventListener('pointerdown', (event) => {
    if (gesture || nav.inert || event.button !== 0 || event.isPrimary === false) return;
    const ghost = el('span', 'kl-nav-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    nav.appendChild(ghost);
    gesture = { id: event.pointerId, source: order.indexOf(current.tab), target: -1, ghost };
    suppressClick = true;
    preview(event.clientX);
    try {
      nav.setPointerCapture?.(event.pointerId);
    } catch {
      finish(event, false);
    }
  });
  nav.addEventListener('pointermove', (event) => {
    if (gesture?.id === event.pointerId) preview(event.clientX);
  });
  nav.addEventListener('pointerup', (event) => finish(event, true));
  nav.addEventListener('pointercancel', (event) => finish(event, false));
  nav.addEventListener('lostpointercapture', (event) => finish(event, false));
  nav.addEventListener('click', (event) => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}

function setVisualTab(tab) {
  for (const [id, button] of Object.entries(shell.navButtons)) {
    const on = id === tab;
    button.classList.toggle('active', on);
    /* 底栏选中态用实心图标，其余保持轮廓：同一套字形，切换时只换填充。 */
    const halo = button.querySelector('.kl-nav-halo');
    const def = TAB_BY_ID[id];
    if (halo && def) halo.replaceChildren(icon(def.icon, { filled: on }));
  }
}

function setActiveTab(tab) {
  setVisualTab(tab);
  for (const [id, button] of Object.entries(shell.navButtons)) {
    button.setAttribute('aria-current', id === tab ? 'page' : 'false');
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

function renderPage(next) {
  const render = TAB_BY_ID[next.tab].page.render;
  const refresh = () => pathOf(next) === pathOf(current) && apply(current, true);
  return render({
    tab: next.tab,
    sub: next.sub,
    param: next.param,
    go,
    back,
    refresh,
    setSub: (sub, param) => go(next.tab + (sub ? '/' + sub : '') + (param ? '/' + param : '')),
    setBanner,
  }).catch((error) => errorBox('页面渲染失败：' + (error?.message || error), refresh));
}

function previewScreen(id) {
  if (!id) return null;
  const pane = createScreen();
  const st = splitPath(id);
  updateHeader(pane, TAB_BY_ID[st.tab], st.sub);
  pane.screen.classList.add('kl-screen-preview');
  pane.screen.setAttribute('aria-hidden', 'true');
  pane.screen.inert = true;
  pane.view.appendChild(spinner('读取中'));
  const content = renderPage(splitPath(id));
  pagePreview = { id, content, start: current };
  content.then((node) => {
    pane.view.textContent = '';
    if (node) pane.view.appendChild(node);
    pane.screen.scrollTop = scrollByPath.get(id) ?? 0;
    pane.bar.classList.toggle('compact', pane.screen.scrollTop > 18);
  });
  return pane.screen;
}

/* 退回上一页时先把上次的 DOM 贴回去，再去后台取新数据：
   直接重渲染要等一串命令回来（绑定页要读池、读绑定表、读两份应用清单），
   那几百毫秒里屏幕上一个字都不动，手感就是「返回没反应」。 */
const pageCache = new Map();
const CACHE_MS = 25000;
const CACHE_MAX = 6;

function cachePut(path, node) {
  if (!node) return;
  pageCache.delete(path);
  pageCache.set(path, { node, at: Date.now() });
  while (pageCache.size > CACHE_MAX) pageCache.delete(pageCache.keys().next().value);
}

function cacheGet(path) {
  const hit = pageCache.get(path);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_MS) { pageCache.delete(path); return null; }
  return hit.node;
}

async function apply(next, force) {
  const nextPath = pathOf(next);
  const currentPath = pathOf(current);
  const changed = nextPath !== currentPath;
  if (!changed && !force) return;
  if (changed && renderedPath === currentPath) {
    scrollByPath.set(currentPath, scrollPosition());
    cachePut(currentPath, shell.view.firstChild);
  }
  const prepared = changed && pagePreview?.id === nextPath && pagePreview.start === current
    ? pagePreview.content : null;
  pagePreview = null;
  shell.pager.clear();
  const tab = TAB_BY_ID[next.tab];
  const view = shell.view;
  const scroll = renderedPath === nextPath ? scrollPosition() : scrollByPath.get(nextPath) ?? 0;

  /* 有缓存就先贴，不 await。 */
  const cached = changed && !force ? cacheGet(nextPath) : null;
  if (cached) {
    const token = ++renderToken;
    current = next;
    setActiveTab(tab.nav ? next.tab : 'features');
    updateHeader(shell, tab, next.sub);
    view.textContent = '';
    view.appendChild(cached);
    shell.screen.scrollTop = scroll;
    renderedPath = nextPath;
    lastScroll = scrollPosition();
    shell.bar.classList.toggle('compact', lastScroll > COMPACT_ON);
    resetNavScroll();
    /* 后台刷新：内容真的变了才换（同一页停留时才换，避免把用户点走之后的节点改掉）。 */
    renderPage(next).then((node) => {
      if (token !== renderToken || !node) return;
      if (node.textContent === cached.textContent) return;
      /* 后台换内容时保住滚动位置，否则用户正看到一半会被弹回顶部。 */
      const keep = shell.screen.scrollTop;
      view.textContent = '';
      view.appendChild(node);
      shell.screen.scrollTop = keep;
      cachePut(nextPath, node);
    }).catch(() => {});
    return;
  }

  const token = ++renderToken;
  /* 切页时顶栏、底栏、视图全部等到新页面渲染好再一起换：
     以前先换标题与返回键、内容后到，两级页顶栏哪怕差 1px，都会把还留在屏幕上的
     旧页面整体推一下（「版块先往下移一点才进二级页」就是这么来的）。
     骨架只留给还没有任何内容的首屏。 */
  if (!view.firstChild) {
    view.textContent = '';
    view.appendChild(spinner('读取中'));
  }
  const node = await (prepared || renderPage(next));
  if (token !== renderToken) return;

  current = next;
  setActiveTab(tab.nav ? next.tab : 'features');
  updateHeader(shell, tab, next.sub);
  view.textContent = '';
  if (node) view.appendChild(node);
  shell.screen.scrollTop = scroll;
  renderedPath = nextPath;
  lastScroll = scrollPosition();
  shell.bar.classList.toggle('compact', lastScroll > COMPACT_ON);
  if (changed) resetNavScroll();
  else syncNavVisibility();
}

/**
 * 深链接进来时在底下补一格主页：这样任何页面按返回都先回主页，
 * 而不是第一次按返回就直接退出 WebUI。
 */
function seedHistory() {
  if (!(typeof history !== 'undefined' && history && history.pushState)) return;
  const here = pathOf(current);
  try {
    history.scrollRestoration = 'manual';
    history.replaceState(null, '', hashFor('home'));
    const depth = depthOf(current);
    if (depth >= 2) history.pushState(null, '', hashFor('features'));
    /* 三级页（二级页 + sub）还要在中间补一格它的父页。 */
    if (depth >= 3) history.pushState(null, '', hashFor(current.tab));
    if (here !== 'home') history.pushState(null, '', hashFor(here));
  } catch (e) { /* 不允许改地址就保持原样 */ }
}

/**
 * 硬件 / 手势返回：退一格，按层级校正落点。
 * 二级页落回「功能」，底栏三页落回主页；主页已经在栈底，浏览器不会再退，
 * 于是管理器拿到 canGoBack() === false，把控制权交回它自己的返回处理。
 */
function onPopState() {
  /* 弹层自己压了一条历史：这次返回只关弹层，别把页面也翻走。 */
  if (handleBack()) return;
  if (pendingRoute) {
    const next = pendingRoute;
    pendingRoute = null;
    if (location.hash !== hashFor(pathOf(next))) pushHash(hashFor(pathOf(next)), true);
    return apply(next, true);
  }
  return route();
}

function route(force) {
  return apply(parseHash(), force);
}

/** 供自检/预览直接渲染某一页（'home' / 'features'）。 */
export async function show(path) {
  if (!loaded) await boot();
  await apply(splitPath(path), true);
}

/* ---------- 启动 ---------- */

export async function boot() {
  if (loaded) return;
  loaded = true;
  theme.apply(theme.read());
  /* 动态取色在首屏之前铺好，避免先画一版固定粉再跳色。 */

  await applyDynamicColor();
  syncThemeColor();
  /* 让管理器把 WebView 铺到状态栏底下：KernelSU 3.3.1 支持 ksu.enableEdgeToEdge()，
     开启后会注入 --safe-area-inset-top/bottom，页面自己给顶栏补内边距。
     没有这个桥（旧管理器 / 桌面浏览器）就保持原来的「WebView 内缩」布局。 */
  try {
    if (globalThis.ksu && typeof globalThis.ksu.enableEdgeToEdge === 'function') {
      globalThis.ksu.enableEdgeToEdge(true);
    }
  } catch (e) { /* 桥在也不一定让用，忽略 */ }
  buildShell();
  await checkContract();
  if (state.contractError) {
    setBanner(state.contractError, 'bad');
  } else if (!hasBridge()) {
    setBanner('未检测到管理器通道，界面处于只读演示模式', 'warn');
  }
  window.addEventListener('hashchange', () => route());
  window.addEventListener('popstate', () => onPopState());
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
