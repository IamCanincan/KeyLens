/*=============================================================================
 * webui/src/app.js — 入口：注册组件、装壳、路由
 *
 * 2026-12-03 起界面只剩「后端配置」一件事（主人："多余的功能都删掉，现在就只
 * 保留最基本的后端操作界面"、"就仅保留后端配置，代码底层也是"）：
 *
 *   main     后端配置 —— 当前后端摘要 + 名单/keybox 两个入口 + 这一家的可编辑项
 *   targets  目标名单 —— 长列表，单独一页（沿用二级页的 pushState + 返回箭头）
 *   keybox   密钥箱   —— 粘贴/替换
 *
 * 没有底栏、没有标签页：三个面是"一页 + 两张二级页"，命令层的日志/属性伪装/
 * 体检/备份/更新已经整体删掉，界面也不再留入口。
 *===========================================================================*/
import '@materialwebunofficial/md3e-web/components/md-top-app-bar.js';
import '@materialwebunofficial/md3e-web/components/md-card.js';
import '@materialwebunofficial/md3e-web/components/md-list.js';
import '@materialwebunofficial/md3e-web/components/md-button.js';
import '@materialwebunofficial/md3e-web/components/md-chip.js';
import '@materialwebunofficial/md3e-web/components/md-icon-button.js';
import '@materialwebunofficial/md3e-web/components/md-switch.js';
import '@materialwebunofficial/md3e-web/components/md-text-field.js';
import '@materialwebunofficial/md3e-web/components/md-select.js';
import '@materialwebunofficial/md3e-web/components/md-snackbar.js';

import { S, DEMO, findBridge, attachBridge, checkContract, ensure } from './bridge.js';
import { applyAccent } from './theme.js';
import {
  ICON, h, renderMain, renderSub, SUB_TITLES,
  renderPending, prefetchListIcons, swapIcons, bootSplash,
  onToast, onReload, onDraw, onOpenSub,
  captureEdits, clearEdits, restoreEditFocus,
} from './screens.js';

const bar = document.getElementById('bar');
const view = document.getElementById('view');

function applyTheme() {
  const t = (S.env && S.env.sys_dark === '0') ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  try { applyAccent(S.env); } catch (e) { /* 取色失败就用库默认色 */ }
}

/* 状态栏让位：管理器把系统状态栏的真实高度报在 env.sys_statusbar_dp；
   量出真实高度并换算成 dp，这里落成 CSS 值，与注入值取大（见 app.css 的
   --inset-top）。 */
function applyInsets() {
  const dp = parseFloat(S.env.sys_statusbar_dp);
  const st = document.documentElement.style;
  if (dp > 0) st.setProperty('--statusbar-fallback', dp + 'px');
  else st.removeProperty('--statusbar-fallback');
}

/* ── snackbar ──────────────────────────────────────────────────────── */
let snack = document.getElementById('snack');
if (!snack) {
  snack = h('md-snackbar');
  snack.id = 'snack';
  document.body.appendChild(snack);
}
onToast(function (text, bad) {
  try {
    /* show(message, actionLabel, duration) —— **位置参数**。 */
    snack.show((bad ? '✕ ' : '') + text, undefined, bad ? 5200 : 2600);
  } catch (e) {
    snack.textContent = text;
    snack.setAttribute('open', '');
    setTimeout(function () { snack.removeAttribute('open'); }, 2600);
  }
});

/* ── 路由 ──────────────────────────────────────────────────────────── */
const backBtn = h('md-icon-button');
backBtn.setAttribute('slot', 'leading');
backBtn.setAttribute('icon', ICON.back);
backBtn.setAttribute('label', '返回');
backBtn.addEventListener('click', function () { history.back(); });

function injectSheet(el, css) {
  if (!el || !el.shadowRoot) return false;
  try {
    const sh = new CSSStyleSheet();
    sh.replaceSync(css);
    el.shadowRoot.adoptedStyleSheets = el.shadowRoot.adoptedStyleSheets.concat([sh]);
    return true;
  } catch (e) { return false; }
}
function whenDefined(tag, fn) {
  if (customElements.get(tag)) fn(); else customElements.whenDefined(tag).then(fn);
}
/* 顶栏标题只在滚动后露面：页内已经有一枚大标题，页首再来一行就是重复。
   组件 shadow 的 .bar 自己还吃一次 env(safe-area-inset-top)；让位只由外层 #barwrap 负责。 */
whenDefined('md-top-app-bar', function () {
  injectSheet(bar, [
    '.bar{padding-top:0!important}',
    ':host(:not(.has-back)) .titles{left:16px!important}',
    '.titles{opacity:0!important;visibility:hidden!important;transition:opacity .18s ease}',
    ':host(.scrolled) .titles{opacity:1!important;visibility:visible!important}',
    '.headline{font-size:22px!important;line-height:28px!important;font-weight:500!important;letter-spacing:-.1px!important}',
  ].join(''));
});
function headline() {
  bar.setAttribute('headline', S.page === 'main' ? '后端配置' : SUB_TITLES[S.page]);
}
function syncBackBtn() {
  const on = S.page !== 'main';
  if (on && !backBtn.parentNode) bar.appendChild(backBtn);
  if (!on && backBtn.parentNode) backBtn.parentNode.removeChild(backBtn);
  bar.classList.toggle('has-back', on);
}
function resetScrollState() {
  try { window.scrollTo(0, 0); } catch (e) { /* 启动早期没有 scrollTo 也不该带崩 */ }
  const w = document.getElementById('barwrap');
  if (w) w.classList.remove('scrolled');
  bar.classList.remove('scrolled');
}
let scrollTick = false;
window.addEventListener('scroll', function () {
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(function () {
    const on = window.scrollY > 8;
    const w = document.getElementById('barwrap');
    if (w) w.classList.toggle('scrolled', on);
    bar.classList.toggle('scrolled', on);
    scrollTick = false;
  });
}, { passive: true });

function afterPaint(fn) { requestAnimationFrame(function () { requestAnimationFrame(fn); }); }

/* 换页时把旧页淡出：整页重建会瞬间换掉内容，长页尤其像"闪了一下"。 */
function fadeOldPage(el) {
  if (!el || !el.cloneNode) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = el.getBoundingClientRect();
  if (r.width < 24 || r.height < 24) return;
  const veil = el.cloneNode(true);
  veil.classList.remove('page-in');
  veil.classList.remove('pending-page');
  veil.classList.add('swap-veil');
  veil.setAttribute('aria-hidden', 'true');
  veil.style.top = Math.round(r.top) + 'px';
  veil.style.left = Math.round(r.left) + 'px';
  veil.style.width = Math.round(r.width) + 'px';
  veil.style.bottom = '0';
  veil.style.animation = 'none';
  document.body.appendChild(veil);
  void veil.offsetWidth;
  veil.classList.add('out');
  setTimeout(function () { veil.remove(); }, 240);
}

function goto(page, push) {
  S.page = SUB_TITLES[page] ? page : 'main';
  S.pagePending = (S.page === 'main') ? !(S.loaded.base && S.loaded.backend) : !subReady(S.page);
  headline();
  syncBackBtn();
  const hash = S.page === 'main' ? '#/' : '#/' + S.page;
  try { (push ? history.pushState : history.replaceState).call(history, null, '', hash); } catch (e) { location.hash = hash; }
  resetScrollState();
  draw();
  load(S.page);
}
function openSub(page) {
  if (!SUB_TITLES[page]) return;
  goto(page, true);
}
window.addEventListener('popstate', function () {
  const raw = (location.hash || '').replace(/^#\//, '');
  const page = SUB_TITLES[raw] ? raw : 'main';
  S.page = page;
  S.pagePending = (page === 'main') ? !(S.loaded.base && S.loaded.backend) : !subReady(page);
  headline();
  syncBackBtn();
  resetScrollState();
  draw();
  load(page);
});
onOpenSub(openSub);

function subReady(page) {
  if (page === 'targets') return S.loaded.lists;
  if (page === 'keybox') return S.loaded.backend;
  return S.loaded.base && S.loaded.backend;
}

let lastPageKey = '';
let lastPage = '';
function draw() {
  const key = S.page;
  const changed = key !== lastPageKey;
  const sc = document.scrollingElement || document.documentElement;
  const jump = !!S.jumpTop;
  S.jumpTop = 0;
  const keepY = (!changed && !jump && sc) ? sc.scrollTop : 0;
  const prev = view.firstElementChild;
  const fromPending = changed && prev && prev.classList && prev.classList.contains('pending-page');
  if (fromPending && !S.pagePending) fadeOldPage(prev);
  if (changed) clearEdits(); else captureEdits(prev);
  const page = (!changed && prev && prev.classList && prev.classList.contains('page')) ? prev : h('div', 'page');
  if (page === prev) page.textContent = '';
  else { view.textContent = ''; view.appendChild(page); }
  page.appendChild(h('h1', 'page-title', S.page === 'main' ? '后端配置' : SUB_TITLES[S.page]));
  const body = S.pagePending
    ? function () { return renderPending('正在读取…', S.page === 'targets' ? 'rows' : 'home'); }
    : function () { return S.page === 'main' ? renderMain() : renderSub(S.page); };
  page.appendChild(body());
  page.appendChild(pageFoot());
  page.classList.toggle('pending-page', S.pagePending);
  if (changed) {
    const dx = (S.page !== 'main' && lastPage === 'main') ? 22 : (!(S.page !== 'main') && lastPage !== 'main') ? -22 : 16;
    page.style.setProperty('--page-dx', dx + 'px');
    page.classList.add('page-in');
    lastPageKey = key;
  }
  if (!changed) afterPaint(function () { restoreEditFocus(page); });
  if (changed || jump) afterPaint(function () { if (sc) sc.scrollTop = 0; });
  else if (keepY > 0) afterPaint(function () { if (sc) sc.scrollTop = keepY; });
  lastPage = S.page;
}
function pageFoot() {
  const bits = ['KeyLens ' + (S.status.mod_version || ''),
    'api ' + (S.contract.api == null ? '?' : S.contract.api),
    S.env.device || ''].filter(Boolean);
  return h('p', 'page-foot', bits.join(' · '));
}

function finishLoad(key) {
  if (key !== S.page) return;
  const was = S.pagePending;
  S.pagePending = false;
  draw();
  if (was) { /* 骨架换成真内容那一帧已经画过 */ }
}

function load(page) {
  const need = [];
  if (page === 'main') need.push('base', 'backend');
  if (page === 'targets') need.push('base', 'backend', 'lists', 'excluded');
  if (page === 'keybox') need.push('backend');
  if (page !== 'targets' && S.backendInfo.backend === 'tricky') need.push('teestatus');
  if (page !== 'targets') {
    const b = S.backendInfo.backend;
    if (b === 'teesim') need.push('teesim');
    if (b === 'tricky') need.push('tricky');
    if (b === 'omk') need.push('omk');
  }
  return Promise.all(need.map(ensure)).then(function (res) {
    if (res.some(Boolean) || S.pagePending) finishLoad(page);
  }, function () { finishLoad(page); }).then(function () {
    if (page === 'targets') {
      return prefetchListIcons().then(function (didIcons) {
        if (didIcons) finishLoad(page);
      }, function () {});
    }
    if (page === 'targets' && !S.loaded.system) {
      ensure('system').then(function () { if (S.page === 'targets') draw(); }, function () {});
    }
  });
}
function reloadAll() {
  S.loaded = {};
  const baseP = ensure('base');
  const contractP = checkContract();
  return Promise.all([baseP, contractP]).then(function () {
    applyTheme();
    applyInsets();
    return ensure('backend').then(function () {}, function () {});
  }).then(function () {
    return load(S.page);
  });
}
onReload(reloadAll);
onDraw(draw);

/* ── 启动 ──────────────────────────────────────────────────────────── */
const BOOT_MIN_MS = 460;
function boot() {
  applyTheme();
  const splash = bootSplash();
  document.body.appendChild(splash);
  const bootAt = performance.now();
  const hit = findBridge();
  attachBridge(hit);
  const rawStart = (location.hash || '').replace(/^#\//, '');
  const start = SUB_TITLES[rawStart] ? rawStart : 'main';
  const contractP = Promise.resolve(checkContract());
  const statusP = ensure('status');
  const envP = ensure('env');
  const envSafe = envP.then(function () {}, function () {});
  ensure('backend').then(function () {}, function () {});
  const drawShell = function () {
    S.page = start;
    S.pagePending = (start === 'main') ? !(S.loaded.base && S.loaded.backend) : !subReady(start);
    headline();
    syncBackBtn();
    try { history.replaceState(null, '', start === 'main' ? '#/' : '#/' + start); } catch (e) { /* 老 WebView */ }
    resetScrollState();
    draw();
    load(start);
    envP.then(function () { applyTheme(); applyInsets(); }, function () {});
    Promise.race([envSafe, new Promise(function (res) { setTimeout(res, 1200); })])
      .then(function () { applyTheme(); applyInsets(); revealBoot(splash, bootAt); });
  };
  contractP.then(drawShell, function () {
    drawShell();
    onToast('契约读取失败，界面按未校验处理', true);
  });
  Promise.all([statusP, envP]).then(null, function () {
    onToast('基础状态读取失败，界面显示的是空值', true);
  });
}
function revealBoot(splash, bootAt) {
  const wait = Math.max(0, BOOT_MIN_MS - (performance.now() - bootAt));
  setTimeout(function () {
    afterPaint(function () {
      splash.classList.add('out');
      setTimeout(function () { splash.remove(); }, 340);
    });
  }, wait);
}
boot();
/* 截图台架用：demo 的 env 把 sys_dark 写死成 1，浅色只能从外面切一档。
   只是给 shots.mjs 用的钩子，界面上没有任何入口（主人要求设置页删掉）。 */
window.__klTheme = function (t) {
  document.documentElement.setAttribute('data-theme', t === 'light' ? 'light' : 'dark');
  /* 换档不止换一组静态令牌：applyAccent 会按新档重算强调色与表面色，
     漏了这一步浅色下会留下深色的行底色（截图台架与真机都踩过）。 */
  try { applyAccent(Object.assign({}, S.env, { sys_dark: t === 'light' ? '0' : '1' })); } catch (e) { /* 取色失败就用库默认色 */ }
};
export { reloadAll, goto, draw, S, DEMO };
