/* KeyLens v4 WebUI shell: navigation, routing, loading, theme. */
import './ui.js';

import {
  S, DEMO, findBridge, attachBridge, checkContract, ensure, loadLog, invalidateData,
} from './bridge.js';
import { applyAccent } from './theme.js';
import {
  ICON, h, renderHome, renderFunc, renderFuncSub, renderLog, renderSettings, FUNC_PAGES,
  renderPending, targetsPending, swapIcons, bootSplash, autoUpdateIdentity,
  onToast, onReload, onAuto, onApplyTheme, onDraw, onOpenSub,
  captureEdits, clearEdits, restoreEditFocus,
} from './screens.js';

const PAGES = [
  { id: 'home', label: '主页', icon: ICON.home, need: ['status', 'env', 'identity', 'attest'] },
  { id: 'func', label: '功能', icon: ICON.func, need: ['status', 'env', 'identity', 'attest'] },
  { id: 'log', label: '日志', icon: ICON.log, need: ['log'] },
  { id: 'settings', label: '设置', icon: ICON.settings, need: ['status', 'env', 'backups'] },
];

const bar = document.getElementById('bar');
const view = document.getElementById('view');
const nav = document.getElementById('nav');

try {
  const saved = localStorage.getItem('keylens.theme');
  if (saved === 'auto' || saved === 'light' || saved === 'dark') S.theme = saved;
} catch (e) { /* private mode / disabled storage */ }

function setNavSelected(i) {
  [].forEach.call(nav.children, function (el, j) {
    el.classList.toggle('active', j === i);
    el.setAttribute('aria-selected', j === i ? 'true' : 'false');
  });
}
function buildNav() {
  nav.textContent = '';
  PAGES.forEach(function (p, i) {
    const b = h('button', 'nav-item');
    b.type = 'button';
    b.setAttribute('data-index', String(i));
    b.setAttribute('aria-label', p.label);
    const halo = h('span', 'nav-halo');
    halo.appendChild(h('span', 'nav-icon', p.icon));
    b.appendChild(halo);
    b.appendChild(h('span', 'nav-label', p.label));
    b.addEventListener('click', function () { show(p.id); });
    nav.appendChild(b);
  });
  setNavSelected(0);
}
buildNav();

/* Nav drag: hold the active pill and drag horizontally to switch. */
let navDrag = null;
let suppressNavClick = false;
let suppressTimer = 0;
function navIndexAt(x) {
  let best = 0, dist = Infinity;
  [].forEach.call(nav.children, function (el, i) {
    const r = el.getBoundingClientRect();
    const d = Math.abs(x - (r.left + r.width / 2));
    if (d < dist) { dist = d; best = i; }
  });
  return best;
}
function navGhostPos(g, x) {
  const nr = nav.getBoundingClientRect();
  const left = Math.max(nr.left + 6, Math.min(nr.right - 6 - 44, x - 22));
  g.style.left = Math.round(left) + 'px';
  g.style.top = Math.round(nr.top + (nr.height - 44) / 2) + 'px';
}
function markNavTarget(i) {
  [].forEach.call(nav.children, function (el, j) { el.classList.toggle('drag-over', j === i); });
  if (navDrag) navDrag.target = i;
}
function cleanupNavDrag(clickGuard) {
  if (!navDrag) return;
  const d = navDrag;
  window.removeEventListener('pointermove', d.move);
  window.removeEventListener('pointerup', d.up);
  window.removeEventListener('pointercancel', d.cancel);
  if (d.ghost) d.ghost.remove();
  nav.classList.remove('nav-dragging');
  [].forEach.call(nav.children, function (el) { el.classList.remove('drag-over'); });
  navDrag = null;
  if (clickGuard) {
    suppressNavClick = true;
    clearTimeout(suppressTimer);
    suppressTimer = setTimeout(function () { suppressNavClick = false; }, 450);
  }
}
function beginNavDrag() {
  if (!navDrag || navDrag.fired) return;
  navDrag.fired = true;
  navDrag.target = navDrag.active;
  const g = h('div', 'nav-ghost');
  g.appendChild(h('span', 'nav-icon', PAGES[navDrag.active].icon));
  document.body.appendChild(g);
  navDrag.ghost = g;
  navGhostPos(g, navDrag.x);
  markNavTarget(navDrag.active);
  nav.classList.add('nav-dragging');
  if (navigator.vibrate) { try { navigator.vibrate(8); } catch (e) {} }
}
function onNavMove(e) {
  if (!navDrag) return;
  navDrag.x = e.clientX;
  navDrag.y = e.clientY;
  if (!navDrag.fired) {
    const dx = e.clientX - navDrag.startX;
    const dy = e.clientY - navDrag.startY;
    if (Math.abs(dx) <= 6 || Math.abs(dx) < Math.abs(dy)) return;
    beginNavDrag();
    if (!navDrag || !navDrag.fired) return;
  }
  if (e.cancelable) e.preventDefault();
  navGhostPos(navDrag.ghost, e.clientX);
  markNavTarget(navIndexAt(e.clientX));
}
function onNavUp(e) {
  if (!navDrag) return;
  if (!navDrag.fired) { cleanupNavDrag(false); return; }
  const from = navDrag.active;
  const target = navIndexAt(e.clientX);
  cleanupNavDrag(true);
  if (target !== from && PAGES[target]) show(PAGES[target].id);
}
function onNavCancel() { if (navDrag) cleanupNavDrag(navDrag.fired); }
nav.addEventListener('pointerdown', function (e) {
  if (e.button != null && e.button !== 0) return;
  if (navDrag || nav.classList.contains('nav-hidden') || nav.classList.contains('kb-open')) return;
  const item = e.target && e.target.closest ? e.target.closest('.nav-item') : null;
  if (!item || !item.classList.contains('active')) return;
  const idx = [].indexOf.call(nav.children, item);
  const d = {
    id: e.pointerId, active: idx, x: e.clientX, y: e.clientY,
    startX: e.clientX, startY: e.clientY, fired: false, target: idx, ghost: null,
    move: onNavMove, up: onNavUp, cancel: onNavCancel,
  };
  navDrag = d;
  window.addEventListener('pointermove', d.move, { passive: false });
  window.addEventListener('pointerup', d.up);
  window.addEventListener('pointercancel', d.cancel);
});
nav.addEventListener('contextmenu', function (e) { if (navDrag || suppressNavClick) e.preventDefault(); });
nav.addEventListener('click', function (e) {
  if (!suppressNavClick) return;
  e.preventDefault(); e.stopPropagation();
  suppressNavClick = false; clearTimeout(suppressTimer);
}, true);

/* 键盘弹出时底栏不再被顶上来：输入聚焦期间把药丸收下去，键盘收起再回来。 */
function isTextTarget(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
}
let kbOpen = false;
function setKeyboardOpen(on) {
  if (kbOpen === on) return;
  kbOpen = on;
  nav.classList.toggle('kb-open', on);
}
document.addEventListener('focusin', function (e) { if (isTextTarget(e.target)) setKeyboardOpen(true); });
document.addEventListener('focusout', function () {
  setTimeout(function () { if (!isTextTarget(document.activeElement)) setKeyboardOpen(false); }, 80);
});
if (window.visualViewport) {
  let vvMax = window.visualViewport.height;
  window.visualViewport.addEventListener('resize', function () {
    const h = window.visualViewport.height;
    if (h > vvMax) vvMax = h;
    if (!isTextTarget(document.activeElement)) { setKeyboardOpen(false); return; }
    // 可视区被键盘压矮 → 收起；回到接近最大高度（键盘被系统收起）→ 还原。
    setKeyboardOpen(h < vvMax - 120);
  });
}

function applyTheme() {
  const want = S.theme === 'auto'
    ? (S.env.sys_dark === '1' || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches))
    : S.theme === 'dark';
  document.documentElement.setAttribute('data-theme', want ? 'dark' : 'light');
  document.documentElement.style.setProperty('color-scheme', want ? 'dark' : 'light');
  try { localStorage.setItem('keylens.theme', S.theme); } catch (e) { /* ignore */ }
  applyAccent(S.env);
}
onApplyTheme(applyTheme);
function applyInsets() {
  const dp = parseFloat(S.env.sys_statusbar_dp);
  const st = document.documentElement.style;
  if (dp > 0) st.setProperty('--statusbar-fallback', dp + 'px');
  else st.removeProperty('--statusbar-fallback');
}
onAuto(function (on) {
  if (S.autoTimer) { clearInterval(S.autoTimer); S.autoTimer = null; }
  if (!on) return;
  S.autoTimer = setInterval(function () {
    if (S.tab !== 'log') { clearInterval(S.autoTimer); S.autoTimer = null; return; }
    loadLog().then(function () { if (S.tab === 'log') draw(); }, function () { if (S.tab === 'log') draw(); });
  }, 5000);
});

let snack = document.getElementById('snack');
if (!snack) {
  snack = h('md-snackbar');
  snack.id = 'snack';
  document.body.appendChild(snack);
}
onToast(function (text, bad) {
  try { snack.show((bad ? '✕ ' : '') + text, undefined, bad ? 5200 : 2600); }
  catch (e) {
    snack.textContent = text;
    snack.setAttribute('open', '');
    setTimeout(function () { snack.removeAttribute('open'); }, 2600);
  }
});

const backBtn = h('md-icon-button');
backBtn.setAttribute('slot', 'leading');
backBtn.setAttribute('icon', ICON.back);
backBtn.setAttribute('label', '返回功能菜单');
backBtn.addEventListener('click', function () { history.back(); });
function headline() {
  const p = PAGES.filter(function (x) { return x.id === S.tab; })[0] || PAGES[0];
  bar.setAttribute('headline', S.sub ? FUNC_PAGES[S.sub] : p.label);
}
function syncBackBtn() {
  const on = S.tab !== 'home';
  if (on && !backBtn.parentNode) bar.appendChild(backBtn);
  if (!on && backBtn.parentNode) backBtn.parentNode.removeChild(backBtn);
  bar.classList.toggle('has-back', on);
}
let navHidden = false, lastScrollY = 0;
function setNavHidden(hidden) {
  navHidden = hidden;
  nav.classList.toggle('nav-hidden', hidden);
  nav.setAttribute('aria-hidden', hidden ? 'true' : 'false');
}
function resetScrollState() {
  try { window.scrollTo(0, 0); } catch (e) {}
  const w = document.getElementById('barwrap');
  if (w) w.classList.remove('scrolled');
  bar.classList.remove('scrolled');
  setNavHidden(false);
  lastScrollY = 0;
}
let scrollTick = false;
window.addEventListener('scroll', function () {
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(function () {
    const y = window.scrollY;
    const dy = y - lastScrollY;
    const on = y > 8;
    const w = document.getElementById('barwrap');
    if (w) w.classList.toggle('scrolled', on);
    bar.classList.toggle('scrolled', on);
    const longPage = document.documentElement.scrollHeight > window.innerHeight + 160;
    if (!longPage || y < 24) setNavHidden(false);
    else if (dy > 6) setNavHidden(true);
    else if (dy < -6) setNavHidden(false);
    lastScrollY = y;
    scrollTick = false;
  });
}, { passive: true });

let pagePending = false;
let pendingKey = '';
function setPagePending(on) { pagePending = on; pendingKey = on ? S.tab + '/' + S.sub : ''; }
function finishLoad(key) {
  if (key !== S.tab + '/' + S.sub) return;
  if (pendingKey === key) { pagePending = false; pendingKey = ''; }
  draw();
}
function subReady(sub) {
  if (sub === 'targets') return !targetsPending();
  if (sub === 'props') return !!S.loaded.props;
  if (sub === 'config') return !!(S.loaded.identity && S.loaded.backend);
  if (sub === 'keybox') return !!(S.loaded.keyboxpool && S.loaded.backend);
  if (sub === 'doctor') return !!S.loaded.doctor;
  if (sub === 'attest') return !!S.loaded.attest;
  return true;
}
function pendingText() {
  if (S.tab === 'log') return '正在读取日志…';
  if (S.tab === 'home') return '正在读取设备状态…';
  if (S.tab === 'func' && !S.sub) return '正在读取后端信息…';
  return { targets: '正在加载应用名与图标…', props: '正在读取属性对照…', config: '正在读取身份配置…', keybox: '正在读取 keybox…', doctor: '正在体检（生成测试密钥并校验证书链）…', attest: '正在读取出证审计…' }[S.sub] || '正在读取…';
}
function pendingKind() {
  if (S.tab === 'home') return 'home';
  if (S.tab === 'log') return 'console';
  if (S.tab === 'func' && !S.sub) return 'rows';
  return S.sub === 'targets' ? 'list' : 'rows';
}

function show(name, fromHistory) {
  const p = PAGES.some(function (x) { return x.id === name; }) ? name : 'home';
  if (!fromHistory) {
    const cur = history.state || { kl: 'home' };
    if (p === 'home') {
      const depth = cur.kl === 'sub' ? 2 : cur.kl === 'tab' ? 1 : 0;
      if (depth > 0) { try { history.go(-depth); } catch (e) {} return; }
      try { history.replaceState({ kl: 'home' }, '', '#/home'); } catch (e) {}
    } else if (cur.kl === 'home') {
      try { history.pushState({ kl: 'tab', id: p }, '', '#/' + p); } catch (e) { location.hash = '#/' + p; }
    } else {
      try { history.replaceState({ kl: 'tab', id: p }, '', '#/' + p); } catch (e) { location.hash = '#/' + p; }
    }
  }
  S.tab = p; S.sub = '';
  if (p === 'log') setPagePending(!S.logTail && !S.logErr);
  else if (p === 'home' || p === 'func') {
    const need = pageOf(p).need;
    setPagePending(!need.every(function (n) { return S.loaded[n]; }));
  } else if (p === 'settings') setPagePending(!S.loaded.backups);
  else setPagePending(false);
  headline(); syncBackBtn();
  setNavSelected(PAGES.findIndex(function (x) { return x.id === p; }));
  resetScrollState(); draw(); load(p);
}
function openSub(sub, fromHistory) {
  if (!FUNC_PAGES[sub]) return;
  S.tab = 'func'; S.sub = sub;
  setPagePending(!subReady(sub));
  headline(); syncBackBtn();
  if (!fromHistory) {
    try { history.pushState({ kl: 'sub', sub: sub }, '', '#/func/' + sub); } catch (e) { location.hash = '#/func/' + sub; }
  }
  resetScrollState(); draw(); loadSub(sub);
}
window.addEventListener('popstate', function (e) {
  const st = e.state;
  if (st && st.kl === 'sub' && FUNC_PAGES[st.sub]) { openSub(st.sub, true); return; }
  if (st && st.kl === 'tab') { show(st.id, true); return; }
  show('home', true);
});
onOpenSub(openSub);

let lastPageKey = '';
let lastTabIndex = -1;
let lastSub = '';
function draw() {
  const key = S.tab + '/' + S.sub;
  const changed = key !== lastPageKey;
  const sc = document.scrollingElement || document.documentElement;
  const keepY = !changed && sc ? sc.scrollTop : 0;
  const toIdx = PAGES.findIndex(function (p) { return p.id === S.tab; });
  const prev = view.firstElementChild;
  const reuse = !changed && prev && prev.classList && prev.classList.contains('page');
  if (changed) clearEdits(); else captureEdits(prev);
  const page = reuse ? prev : h('div', 'page');
  if (reuse) page.textContent = '';
  else { view.textContent = ''; view.appendChild(page); }
  const title = S.sub ? FUNC_PAGES[S.sub] : (PAGES.filter(function (p) { return p.id === S.tab; })[0] || PAGES[0]).label;
  page.appendChild(h('h1', 'page-title', title));
  let body = { home: renderHome, func: renderFunc, log: renderLog, settings: renderSettings }[S.tab] || renderHome;
  if (S.tab === 'func' && S.sub) {
    const sub = S.sub;
    body = function () { return pagePending ? renderPending(pendingText(), pendingKind()) : renderFuncSub(sub); };
  } else if (S.tab === 'func' && pagePending) {
    body = function () { return renderPending(pendingText(), 'rows'); };
  }
  if (S.tab === 'home' && pagePending) body = function () { return renderPending(pendingText(), 'home'); };
  if (S.tab === 'log' && pagePending) body = function () { return renderPending('正在读取日志…', 'console'); };
  page.appendChild(body());
  page.appendChild(pageFoot());
  page.classList.toggle('pending-page', pagePending);
  if (changed) {
    let dx = 16;
    if (S.sub && !lastSub) dx = 22;
    else if (!S.sub && lastSub) dx = -22;
    else if (lastTabIndex >= 0 && toIdx !== lastTabIndex) dx = toIdx > lastTabIndex ? 22 : -22;
    page.style.setProperty('--page-dx', dx + 'px');
    page.classList.add('page-in');
    lastPageKey = key;
  }
  if (!changed) afterPaint(function () { restoreEditFocus(page); });
  if (changed) afterPaint(function () { if (sc) sc.scrollTop = 0; });
  else if (keepY > 0) afterPaint(function () { if (sc) sc.scrollTop = keepY; });
  lastTabIndex = toIdx; lastSub = S.sub;
  if (S.sub === 'targets') swapIcons();
}
function pageFoot() {
  const st = S.status || {};
  const bits = ['KeyLens ' + (st.mod_version || '')];
  if (S.statusErr || S.stale.status) {
    bits.push(S.statusErr ? '实时状态读取失败' : '正在更新状态');
  } else {
    if (Number(st.injected) > 0) bits.push('已注入');
    else if (st.keystore_pid) bits.push('未注入');
    if (st.keybox_days !== '' && st.keybox_days != null) bits.push('keybox ' + st.keybox_days + ' 天');
  }
  if (S.contract.bad) bits.push('命令层契约不匹配');
  return h('p', 'page-foot', bits.filter(Boolean).join(' · '));
}
function pageOf(id) { return PAGES.filter(function (p) { return p.id === id; })[0] || PAGES[0]; }
function afterPaint(fn) { requestAnimationFrame(function () { requestAnimationFrame(fn); }); }
function load(name) {
  const need = pageOf(name).need.slice();
  const key = name + '/';
  return Promise.all(need.map(ensure)).then(function (res) {
    if (res.some(Boolean) || pagePending) finishLoad(key);
  }, function () { finishLoad(key); });
}
const SUB_DATA = {
  targets: ['lists'], props: ['props', 'boot'], config: ['identity', 'backend'],
  keybox: ['keyboxpool', 'backend'], doctor: ['doctor'], attest: ['attest'],
};
function loadSub(sub, force) {
  const need = SUB_DATA[sub] || [];
  const key = 'func/' + sub;
  const wasPending = pagePending;
  if (!need.length) { if (force || wasPending) finishLoad(key); return Promise.resolve(); }
  return Promise.all(need.map(ensure)).then(function (res) {
    const did = res.some(Boolean);
    if (force || wasPending || did) finishLoad(key);
  }, function () { finishLoad(key); });
}
function reloadAll(keys) {
  invalidateData(keys);
  if (keys) {
    const active = S.tab + '/' + S.sub;
    const need = S.sub ? (SUB_DATA[S.sub] || []) : pageOf(S.tab).need;
    const reads = new Set(need);
    if (keys.includes('status')) reads.add('status');
    const finish = function () { finishLoad(active); };
    return Promise.all(Array.from(reads, ensure)).then(finish, finish);
  }
  S.loaded = {};
  const baseP = Promise.all([ensure('status'), ensure('env')]);
  const contractP = checkContract();
  return Promise.all([baseP, contractP]).then(function () {
    applyTheme(); applyInsets();
    return ensure('backend').then(function () {}, function () {});
  }).then(function () {
    return S.sub ? loadSub(S.sub, true) : load(S.tab);
  });
}
onReload(reloadAll);
onDraw(draw);

const BOOT_MIN_MS = 220;
function boot() {
  applyTheme();
  const splash = bootSplash();
  document.body.appendChild(splash);
  const bootAt = performance.now();
  const hit = findBridge();
  attachBridge(hit);
  const rawStart = (location.hash || '').replace(/^#\//, '');
  const m = /^([a-z]+)(?:\/([a-z]+))?$/.exec(rawStart) || [];
  const start = PAGES.some(function (p) { return p.id === m[1]; }) ? m[1] : 'home';
  const startSub = start === 'func' && m[2] && FUNC_PAGES[m[2]] ? m[2] : '';
  try { history.replaceState({ kl: 'home' }, '', '#/home'); } catch (e) {}
  const contractP = Promise.resolve(checkContract());
  const statusP = ensure('status');
  const envP = ensure('env');
  const envSafe = envP.then(function () {}, function () {});
  // 有缓存时先画缓存，不等 env/status 的刷新。
  const cached = !!(S.loaded.status && S.loaded.env);
  // 身份目录每天检查一次：有更新补丁的 Google 机型就自动套用。
  let lastIdentityCheck = 0;
  try { lastIdentityCheck = Number(localStorage.getItem('keylens.identity.checked') || 0) || 0; } catch (e) {}
  if (Date.now() - lastIdentityCheck > 86400000) {
    ensure('identity').then(function () { autoUpdateIdentity(); }, function () {});
  }
  // 其余数据交给各页面按需加载：开机只读 status/env/contract。
  const drawShell = function () {
    show(start);
    if (startSub) openSub(startSub);
    envP.then(function () { applyTheme(); applyInsets(); }, function () {});
    if (cached) { revealBoot(splash, bootAt); return; }
    Promise.race([envSafe, new Promise(function (res) { setTimeout(res, 1200); })])
      .then(function () { applyTheme(); applyInsets(); revealBoot(splash, bootAt); });
  };
  contractP.then(drawShell, function () { drawShell(); onToast('契约读取失败，界面按未校验处理', true); });
  Promise.all([statusP, envP]).then(null, function () { onToast('基础状态读取失败，界面显示的是空值', true); });
}
function revealBoot(splash, bootAt) {
  const wait = Math.max(0, BOOT_MIN_MS - (performance.now() - bootAt));
  const dismiss = function () {
    if (!splash || !splash.parentNode) return;
    splash.classList.add('out');
    setTimeout(function () { splash.remove(); }, 340);
  };
  setTimeout(function () {
    afterPaint(dismiss);
    /* rAF is throttled when the WebView is hidden; always dismiss on a wall clock. */
    setTimeout(dismiss, 120);
  }, wait);
}
boot();
window.__kl = { show, openSub, draw, reloadAll, S, DEMO };
export { reloadAll, show, draw, S, DEMO };
