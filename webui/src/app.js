/* KeyLens WebUI —— 外壳：路由、状态栏、底部导航、主题。
 * 页面各自渲染，数据一律走 api.js（单行 JSON 契约）。
 */

import { checkContract, state, hasBridge } from './api.js';
import { el, icon, btn, iconBtn, spinner, errorBox, toast } from './ui.js';
import * as theme from './theme.js';
import { applyDynamicColor } from './dynamic-color.js';

import * as home from './pages/home.js';
import * as features from './pages/features.js';
import * as logs from './pages/logs.js';
import * as settings from './pages/settings.js';
import * as targets from './pages/targets.js';
import * as identity from './pages/identity.js';
import * as evidence from './pages/evidence.js';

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
];

const TAB_BY_ID = Object.fromEntries(TABS.map((t) => [t.id, t]));

/* 顶栏标题就是「这一页叫什么」（Opticon LargeFlexibleTopAppBar 的单一标题源）：
 * 底栏四页用底栏的名字，二级页用自己更具体的名字 —— 页内不再重复画大标题。 */
const SUB_TITLES = {
  targets: '目标名单',
  identity: '身份伪装',
  evidence: 'keybox 与出证',
  doctor: '体检',
};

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

/* 层级：主页 0、底栏其余三页（功能 / 日志 / 设置）1、功能下的二级页 2。
   历史栈必须和层级一一对应（index === depth），否则返回会落在错的页，或者要按好几次
   才退得出去。所以：往深一层 push，平级 replace，往浅了用 history.go(-k) 真的退回去。 */
const NAV = ['home'];
/** 页内「返回」的目标；popstate 时优先用它。 */
let backWant = '';
/** 一次性上跳：还要退几格、退到哪。 */
let upHops = 0;
let upTarget = '';

function depthOf(state) {
  if (!state || state.tab === 'home') return 0;
  const tab = TAB_BY_ID[state.tab];
  return tab && tab.nav === false ? 2 : 1;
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

/** 让 NAV 与「index === depth」对齐。 */
function setNav(path) {
  const d = depthOf(splitPath(path));
  NAV.length = d + 1;
  NAV[0] = 'home';
  NAV[NAV.length - 1] = path;
}

/** 往浅了走：真的退 k 格（不是替换），退完才渲染，避免留下「已回到主页但仍可回退」的幽灵。 */
function stepUp(path, hops) {
  if (hops <= 0) return false;
  if (typeof history === 'undefined' || !history || !history.go || !canStepBack()) return false;
  upHops = hops;
  upTarget = path;
  try {
    history.go(-hops);
    return true;
  } catch (e) {
    upHops = 0;
    upTarget = '';
    return false;
  }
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
  if (!replace && to < from && stepUp(now, from - to)) return;
  if (to > from) pushHash(hashFor(now), false);
  else pushHash(hashFor(now), true);
  setNav(now);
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
  if (canStepBack()) {
    backWant = want;
    try {
      history.back();
      return;
    } catch (e) { /* 落到下方 */ }
  }
  backWant = '';
  go(want, true);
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
  /* 顶栏左侧返回箭头：凡「退得回去」的页面都画（二级页 → 它的一级页）。
   * 页内不再各画一个，免得同一个动作出现两个入口。 */
  const barBack = iconBtn('back', { label: '返回', onClick: () => back() });
  barBack.classList.add('kl-topbar-back');
  barBack.style.display = 'none';
  bar.appendChild(barBack);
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
    b.addEventListener('click', () => go(tab.id));
    nav.appendChild(b);
    buttons[tab.id] = b;
    order.push(tab.id);
  }
  root.appendChild(nav);
  attachNavDrag(nav, order);

  shell.root = root;
  shell.bar = bar;
  shell.barTitle = t;
  shell.barBack = barBack;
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

/* 药丸导航的拖拽切页：照 Opticon 的 FloatingNavBar —— 整颗药丸都是拖拽区，
 * 按住任意位置都能拿起来（不必按在活动格上），幽灵圆圈跟着手指预览目标页，松手换页。
 * 阈值 6px 与 Opticon 的 NavDragSlop 一致，避免「点一下」被当成拖动。 */
const NAV_DRAG_SLOP = 6;
const NAV_HALO = 44;
const NAV_PAD = 6;

function attachNavDrag(nav, order) {
  if (!nav || !order.length) return;
  let dragging = false;
  let moved = false;
  let startX = 0;
  let source = -1;
  let target = -1;
  let ghost = null;
  let justDragged = false;

  const items = () => Array.from(nav.querySelectorAll('.kl-nav-item'));

  const nearest = (x) => {
    let best = -1;
    let bestD = Infinity;
    items().forEach((b, i) => {
      const r = b.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - x);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };

  const mark = (i, cls) => {
    const b = items()[i];
    if (b) b.classList.toggle(cls, true);
  };

  const paint = () => {
    items().forEach((b, i) => {
      b.classList.toggle('kl-drag-source', i === source);
      b.classList.toggle('kl-drag-target', i === target && i !== source);
    });
  };

  const placeGhost = (x) => {
    if (!ghost) return;
    const r = nav.getBoundingClientRect();
    const left = Math.min(
      Math.max(x - r.left - NAV_HALO / 2, NAV_PAD),
      Math.max(NAV_PAD, r.width - NAV_PAD - NAV_HALO),
    );
    ghost.style.left = Math.round(left) + 'px';
  };

  const showGhost = () => {
    const src = items()[target >= 0 ? target : source];
    if (!ghost) {
      ghost = el('span', 'kl-nav-ghost');
      nav.appendChild(ghost);
    }
    ghost.textContent = '';
    const ico = src && src.querySelector('.kl-nav-halo .kl-icon');
    if (ico) ghost.appendChild(ico.cloneNode(true));
  };

  const cleanup = () => {
    dragging = false;
    items().forEach((b) => b.classList.remove('kl-drag-source', 'kl-drag-target'));
    if (ghost) {
      ghost.remove();
      ghost = null;
    }
    nav.classList.remove('kl-nav-dragging');
  };

  nav.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const idx = nearest(e.clientX);
    if (idx < 0) return;
    dragging = true;
    moved = false;
    startX = e.clientX;
    source = idx;
    target = idx;
    try {
      nav.setPointerCapture(e.pointerId);
    } catch {
      /* 老 WebView 没有 pointer capture，不影响主流程 */
    }
  });

  nav.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (!moved) {
      if (Math.abs(e.clientX - startX) < NAV_DRAG_SLOP) return;
      moved = true;
      nav.classList.add('kl-nav-dragging');
      mark(source, 'kl-drag-source');
      showGhost();
    }
    target = nearest(e.clientX);
    paint();
    showGhost();
    placeGhost(e.clientX);
  });

  const finish = (e, commit) => {
    if (!dragging) return;
    const wasMoved = moved;
    const to = target;
    const from = source;
    justDragged = wasMoved;
    cleanup();
    if (commit && wasMoved && to >= 0 && order[to] && to !== from) go(order[to]);
    void e;
  };

  nav.addEventListener('pointerup', (e) => finish(e, true));
  nav.addEventListener('pointercancel', (e) => finish(e, false));

  /* 拖完那一下几乎总会再补一个 click（落在源格或目标格上），拦掉它免得跳两次 */
  nav.addEventListener(
    'click',
    (e) => {
      if (!justDragged) return;
      justDragged = false;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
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
  /* 二级页不占底栏格子，但底栏要停在它的父页上（Opticon：进二级页时当前 tab 不变）。 */
  setActiveTab(tab.nav === false ? 'features' : next.tab);

  /* 顶栏标题与返回箭头：标题只有一个出处（这里），页内不再重复画。
   * 底栏四页用底栏的短名字；不在底栏的页（名单 / 身份 / 证据 / 体检）用自己的全名。 */
  const offBar = tab.nav === false;
  const barText = offBar ? SUB_TITLES[next.tab] || tab.label : tab.label;
  if (shell.barTitle) shell.barTitle.textContent = barText;
  if (shell.barBack) shell.barBack.style.display = offBar ? '' : 'none';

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
 * 深链接进来时在底下补一格主页：这样任何页面按返回都先回主页，
 * 而不是第一次按返回就直接退出 WebUI。
 */
function seedHistory() {
  if (!(typeof history !== 'undefined' && history && history.pushState)) return;
  const here = pathOf(current);
  try {
    history.replaceState(null, '', hashFor('home'));
    if (here !== 'home') history.pushState(null, '', hashFor(here));
  } catch (e) { /* 不允许改地址就保持原样 */ }
  setNav(here);
}

/**
 * 硬件 / 手势返回：退一格，按层级校正落点。
 * 二级页落回「功能」，底栏三页落回主页；主页已经在栈底，浏览器不会再退，
 * 于是管理器拿到 canGoBack() === false，把控制权交回它自己的返回处理。
 */
function onPopState() {
  if (upHops > 0) {
    upHops -= 1;
    if (upHops === 0) {
      setNav(upTarget);
      apply(splitPath(upTarget), true);
    }
    return;
  }
  /* popstate 在改 hash 时也会派发（浏览器把同文档导航当一次「历史变化」）。所以这里只按地址
     渲染，不做「校正落点」：那样任何深链接、浏览器前进、或者带 hash 的重新加载，都会被打回主页。
     apply() 自己会比对 current，同一个地址不会重复渲染，因此和 hashchange 撞上也没关系。 */
  backWant = '';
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
