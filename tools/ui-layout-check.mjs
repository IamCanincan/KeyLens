/* 布局体检：用无头浏览器把打包后的页面真的排版一遍，量出几何与对比度。
 *
 * 起因：重做界面时只能靠肉眼，而 UI 渲染自检（tools/ui-render.mjs）跑在假 DOM 上，
 * 量不到「有没有横向滚动」「导航有没有挡住内容」「字是不是太小」。
 *
 * 做法：Brave/Chrome 以 --headless=new + --remote-debugging-port 起一个临时实例，
 * 用 CDP（Chrome DevTools Protocol，走 WebSocket，Node 22+ 自带客户端）逐页量：
 *   · 横向溢出     documentElement.scrollWidth > innerWidth + 1
 *   · 导航可见     药丸导航矩形在视口内、且不压住页面最后一行
 *   · 点击目标     .kl-nav-item / .kl-icon-btn / .kl-btn 的高度 >= 40
 *   · 字号         正文最小 11px（11 岁以下在手机上几乎读不清）
 *   · 对比度       .kl-row-label / .kl-page-sub / .kl-hero-title 对背景 >= 4.5
 * 顺便输出每页截图到 build/shots/（给用户看，模型自己看不了图）。
 *
 * 用法：node tools/ui-layout-check.mjs [--browser <exe>] [--shot]
 * 退出码：0 通过；1 有不达标项（打印明细）。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = 'file:///' + join(root, 'module', 'webroot', 'index.html').replace(/\\/g, '/');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes('--' + name);
const opt = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const CANDIDATES = [
  opt('browser', ''),
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].filter(Boolean);

const browser = CANDIDATES.find((p) => existsSync(p));
if (!browser) {
  console.error('ui-layout-check: 找不到浏览器（用 --browser 指定 Brave/Chrome/Edge 的路径）');
  process.exit(2);
}

const ROUTES = ['home', 'features', 'logs', 'settings', 'targets', 'identity', 'evidence', 'presets'];
const WIDTH = Number(opt('width', '412'));
const HEIGHT = Number(opt('height', '915'));
const DARK = flag('dark');
const PORT = 9300 + Math.floor(Math.random() * 400);
const profile = join(tmpdir(), 'kl-layout-' + process.pid);

const child = spawn(browser, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--force-device-scale-factor=2',
  '--window-size=412,915',
  '--user-data-dir=' + profile,
  '--remote-debugging-port=' + PORT,
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targets() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const t = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
      if (t) return t;
    } catch {
      /* 还没起好 */
    }
    await sleep(100);
  }
  throw new Error('浏览器 8 秒内没有进入可调试状态');
}

/* 极简 CDP 客户端：发 id/收 id，事件丢掉。 */
function cdp(ws) {
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
    } catch {
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(method + ' 超时'));
        }
      }, 15000);
    });
}

/* 在页面里量一遍：返回所有不达标项和原始数字。 */
const MEASURE = `(() => {
  const out = { bad: [], info: {} };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  out.info.viewport = [vw, vh];
  out.info.scrollWidth = document.documentElement.scrollWidth;
  out.info.bg = getComputedStyle(document.body).backgroundColor;
  out.info.dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  out.info.themeAttr = document.documentElement.getAttribute('data-theme') || '(none)';

  // 横向溢出：只允许 1px 的取整误差
  if (document.documentElement.scrollWidth > vw + 1) {
    const wide = [...document.querySelectorAll('body *')]
      .filter((n) => n.getBoundingClientRect().right > vw + 1)
      .slice(0, 3)
      .map((n) => n.className || n.tagName);
    out.bad.push('横向溢出 scrollWidth=' + document.documentElement.scrollWidth + ' > ' + vw + '（' + wide.join(' / ') + '）');
  }

  // 导航：必须在视口里，且底部不越过视口
  const nav = document.querySelector('.kl-nav');
  if (!nav) out.bad.push('找不到 .kl-nav');
  else {
    const r = nav.getBoundingClientRect();
    out.info.nav = [Math.round(r.top), Math.round(r.bottom)];
    if (r.left < -1 || r.right > vw + 1) out.bad.push('导航超出左右边界');
    const secondary = ['targets', 'identity', 'evidence', 'presets'].includes(location.hash.split('/')[1]);
    if (secondary ? !nav.inert || nav.getAttribute('aria-hidden') !== 'true' || r.top < vh - 1
      : nav.inert || r.bottom > vh + 1) out.bad.push('导航可见性与页面层级不符');
    if (r.width < 200) out.bad.push('导航宽度异常 ' + Math.round(r.width));
  }

  const tooSmall = [];
  let groupIndex = 0;
  for (const group of document.querySelectorAll('.kl-panel-group')) {
    const panels = [...group.children];
    const why = [];
    panels.forEach((panel, index) => {
      const rect = panel.getBoundingClientRect();
      const style = getComputedStyle(panel);
      const gap = index ? rect.top - panels[index - 1].getBoundingClientRect().bottom : 2;
      const top = index === 0 ? 28 : 8;
      const bottom = index === panels.length - 1 ? 28 : 8;
      if (!(style.backgroundColor !== 'rgba(0, 0, 0, 0)' && rect.height >= 64 && Math.abs(gap - 2) <= 0.5
        && [style.borderTopLeftRadius, style.borderTopRightRadius].every((radius) => parseFloat(radius) === top)
        && [style.borderBottomLeftRadius, style.borderBottomRightRadius].every((radius) => parseFloat(radius) === bottom))) {
        why.push('#' + index + ' ' + (panel.className || panel.tagName) + ' top=' + top + ' bottom=' + bottom
          + ' h=' + Math.round(rect.height) + ' gap=' + Math.round(gap));
      }
    });
    if (why.length) out.bad.push('分组板块应有 2px 缝与外大内小的圆角：' + why.join(' | '));
    groupIndex += 1;
  }
  void groupIndex;
  for (const panel of document.querySelectorAll('.kl-page > .kl-card, .kl-page > .kl-fold, .kl-section > .kl-card, .kl-panel-group > *, .kl-switch-row')) {
    const rect = panel.getBoundingClientRect();
    if (!rect.width) continue;
    if (rect.left < 16 || vw - rect.right < 16) out.bad.push('内容板块过于贴近屏幕边缘');
    if (!panel.matches('.kl-switch-row')) continue;
    const track = panel.querySelector('.kl-switch').getBoundingClientRect();
    const thumb = panel.querySelector('.kl-switch-knob').getBoundingClientRect();
    const control = panel.querySelector('.kl-switch-control');
    const checked = control.getAttribute('aria-checked') === 'true';
    const endGap = checked ? track.right - thumb.right : thumb.left - track.left;
    if (Math.abs(endGap - (checked ? 4 : 8)) > 1 || Math.abs(track.top + track.height / 2 - thumb.top - thumb.height / 2) > 1
      || rect.right - track.right < 14 || control.getBoundingClientRect().height < 48) {
      out.bad.push('开关滑块或轨道未对齐');
    }
  }
  const form = document.querySelector('.kl-form-card');
  if (form) {
    const field = form.querySelector(':scope > .kl-field');
    const grid = form.querySelector('.kl-form-grid');
    if (Math.abs(field.getBoundingClientRect().left - grid.getBoundingClientRect().left) > 1
      || field.getBoundingClientRect().left - form.getBoundingClientRect().left < 12) {
      out.bad.push('身份表单的通栏字段和网格应共享内边距');
    }
  }
  const minTap = 40;
  /* 紧凑按钮（.kl-btn-compact）按 MD3 的 32dp 小按钮算，其余按 40dp 起。 */
  const targets = [
    ['.kl-nav-item', 44],
    ['.kl-icon-btn', 40],
    ['.kl-btn', 40],
    ['.kl-btn-compact', 32],
  ];
  for (const [sel, min] of targets) {
    for (const n of document.querySelectorAll(sel)) {
      if (sel === '.kl-btn' && n.classList.contains('kl-btn-compact')) continue;
      const r = n.getBoundingClientRect();
      if (!r.height) continue; // 隐藏的
      if (r.height < min - 0.5) tooSmall.push(sel + ' ' + Math.round(r.height) + 'px');
    }
  }
  if (tooSmall.length) out.bad.push('点击目标偏小：' + tooSmall.slice(0, 4).join(', '));

  /* 布局节奏：卡片左右边缘必须落在同一条竖线上，卡片之间的竖向间距只能取少数几个值。
     肉眼容易糊过去的「差 2px」「8 / 11 / 14 混用」都算不整齐。 */
  const cards = [...document.querySelectorAll('.kl-page > .kl-section, .kl-page > .kl-card')];
  out.info.blockCount = cards.length;
  if (cards.length > 1) {
    const lefts = [...new Set(cards.map((n) => Math.round(n.getBoundingClientRect().left * 2) / 2))];
    const rights = [...new Set(cards.map((n) => Math.round(n.getBoundingClientRect().right * 2) / 2))];
    out.info.cardEdges = { lefts, rights };
    if (lefts.length > 1) out.bad.push('卡片左边缘不一致：' + lefts.join(' / '));
    if (rights.length > 1) out.bad.push('卡片右边缘不一致：' + rights.join(' / '));
    const gaps = [];
    for (const a of cards) {
      const b = a.nextElementSibling;
      if (!b || !b.classList.contains('kl-card')) continue;
      const gap = Math.round((b.getBoundingClientRect().top - a.getBoundingClientRect().bottom) * 2) / 2;
      if (gap >= 0) gaps.push(gap);
    }
    const uniq = [...new Set(gaps)];
    out.info.cardGaps = uniq;
    if (uniq.length > 2) out.bad.push('卡片竖向间距有 ' + uniq.length + ' 种：' + uniq.join(' / '));
    const odd = uniq.filter((g) => g < 8 || g > 32);
    if (odd.length) out.bad.push('卡片间距超出 8–32：' + odd.join(' / '));
  }

  /* 行文字左边缘：同一个卡片里的标签必须对齐（左边距只有一种）。 */
  const labels = [...document.querySelectorAll('.kl-page .kl-row-label, .kl-page .kl-entry-label, .kl-page .kl-stat-label')];
  if (labels.length > 2) {
    const xs = [...new Set(labels.map((n) => Math.round(n.getBoundingClientRect().left)))];
    out.info.labelLefts = xs.slice(0, 6);
    if (xs.length > 2) out.bad.push('行标题左边缘有 ' + xs.length + ' 种：' + xs.slice(0, 5).join(' / '));
  }

  /* 字号阶梯：11 以下不合格，13.5 这种半像素只允许出现在明确的行高补偿上。 */
  const sizes = [...new Set(labels.concat(cards).map((n) => parseFloat(getComputedStyle(n).fontSize)))]
    .filter((v) => v > 0).sort((a, b) => a - b);
  const weird = sizes.filter((v) => Math.abs(v * 2 - Math.round(v * 2)) > 0.01);
  if (weird.length) out.bad.push('字号出现非 0.5 的步进：' + weird.join(' / '));

  // 字号：所有可见文字里最小的
  let minFont = 99;
  let minFontText = '';
  for (const n of document.querySelectorAll('body *')) {
    if (!n.childNodes.length) continue;
    const hasText = [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim().length > 1);
    if (!hasText) continue;
    const r = n.getBoundingClientRect();
    if (!r.height) continue;
    const fs = parseFloat(getComputedStyle(n).fontSize);
    if (fs < minFont) {
      minFont = fs;
      minFontText = n.textContent.trim().slice(0, 16);
    }
  }
  out.info.minFont = minFont;
  if (minFont < 11) out.bad.push('字号 ' + minFont + 'px 过小（' + minFontText + '）');

  // 对比度：取样几个典型文字，和它自己的背景算 WCAG 对比
  const parse = (c) => {
    const m = c.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map((x) => parseFloat(x.trim()));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const bgOf = (n) => {
    let cur = n;
    while (cur) {
      const c = parse(getComputedStyle(cur).backgroundColor);
      if (c && c.a > 0.5) return c;
      cur = cur.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const contrast = (fg, bg) => {
    const a = lum(fg) + 0.05;
    const b = lum(bg) + 0.05;
    return a > b ? a / b : b / a;
  };
  const samples = ['.kl-row-label', '.kl-page-sub', '.kl-hero-title', '.kl-section-title', '.kl-entry-desc'];
  const low = [];
  const ratios = {};
  for (const sel of samples) {
    const n = document.querySelector(sel);
    if (!n) continue;
    const r = n.getBoundingClientRect();
    if (!r.height) continue;
    const fg = parse(getComputedStyle(n).color);
    if (!fg) continue;
    const ratio = contrast(fg, bgOf(n));
    ratios[sel] = Math.round(ratio * 100) / 100;
    if (ratio < 4.5) low.push(sel + ' ' + ratios[sel]);
  }
  out.info.contrast = ratios;
  if (low.length) out.bad.push('对比度不足 4.5：' + low.join(', '));

  // 导航有没有压住内容：页面最后一行（.kl-foot 或最后一个卡片）不应被导航盖住
  const last = document.querySelector('.kl-page > *:last-child');
  if (last && nav && !nav.inert) {
    const lr = last.getBoundingClientRect();
    const nr = nav.getBoundingClientRect();
    if (lr.bottom > nr.top && lr.top < nr.bottom) {
      // 只有「滚到底仍然重叠」才算问题：可用可滚动余量判断
      const screen = last.closest('.kl-screen');
      const room = screen.scrollHeight - screen.scrollTop - screen.clientHeight;
      if (room < 4) out.bad.push('滚到底后最后一行仍被导航遮挡');
    }
  }
  return JSON.stringify(out);
})()`;

function shoot(name, result) {
  const dir = join(root, 'build', 'shots');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name + '.png'), Buffer.from(result.data, 'base64'));
}

try {
  const t = await targets();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('连不上调试端口')));
  });
  const send = cdp(ws);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH, height: HEIGHT, deviceScaleFactor: 2, mobile: true,
  });
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: DARK ? 'dark' : 'light' }],
  });
  await send('Page.navigate', { url: page });
  await sleep(600);

  let failures = 0;
  let checked = 0;
  for (const route of ROUTES) {
    await send('Runtime.evaluate', {
      expression: `location.hash = '#/${route}';`,
    });
    await sleep(900);
    const res = await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
    const data = JSON.parse(res.result.value);
    checked += 1;
    const tag = route.padEnd(12);
    if (data.bad.length) {
      failures += data.bad.length;
      console.log(`FAIL ${tag} ${data.bad.join('；')}`);
    } else {
      console.log(`ok   ${tag} 宽 ${data.info.scrollWidth} · 深色 ${data.info.dark}/${data.info.themeAttr} · 导航 ${data.info.nav.join('-')} · 最小字 ${data.info.minFont}px · 块 ${data.info.blockCount || 0} · 间距 ${JSON.stringify(data.info.cardGaps || [])} · 行首 ${JSON.stringify(data.info.labelLefts || [])} · 对比 ${JSON.stringify(data.info.contrast)}`);
    }
    if (flag('shot')) {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      shoot(route.replace('/', '-') + (DARK ? '-dark' : '') + (WIDTH === 412 ? '' : '-' + WIDTH), shot);
    }
  }

  /* 底栏拖拽：Opticon 的整颗药丸都可拿起来，拖动时出现幽灵光圈，松手换页 */
  {
    await send('Runtime.evaluate', { expression: "location.hash = '#/home';" });
    await sleep(700);
    const rects = await send('Runtime.evaluate', {
      expression: `(() => {
        const items = [...document.querySelectorAll('.kl-nav-item')];
        return JSON.stringify(items.map((b) => {
          const r = b.getBoundingClientRect();
          return { label: b.getAttribute('aria-label'), x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }));
      })()`,
      returnByValue: true,
    });
    const items = JSON.parse(rects.result.value);
    const to = items[items.length - 1];
    const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', {
      type, x, y, button: 'left', buttons, clickCount: 1,
    });
    const start = items[1];
    await mouse('mousePressed', start.x, start.y, 1);
    await sleep(120);
    const ghost = await send('Runtime.evaluate', {
      expression: `(() => {
        const g = document.querySelector('.kl-nav-ghost');
        if (!g) return 'none';
        const s = getComputedStyle(g);
        return s.width + '|' + s.backgroundColor;
      })()`,
      returnByValue: true,
    });
    checked += 1;
    if (ghost.result.value === 'none') {
      failures += 1;
      console.log('FAIL 拖拽 · 按下非活动项就应预览');
    } else {
      console.log('ok   拖拽 · 幽灵光圈 ' + ghost.result.value);
    }
    await mouse('mouseMoved', to.x, to.y, 1);
    await mouse('mouseReleased', to.x, to.y, 0);
    await sleep(700);
    const after = await send('Runtime.evaluate', {
      expression: `JSON.stringify({
        hash: location.hash,
        active: (document.querySelector('.kl-nav-item.active') || {}).ariaLabel,
        ghost: !!document.querySelector('.kl-nav-ghost'),
        halo: (() => {
          const h = document.querySelector('.kl-nav-item.active .kl-nav-halo');
          return h ? getComputedStyle(h).backgroundColor : '';
        })(),
      })`,
      returnByValue: true,
    });
    const state = JSON.parse(after.result.value);
    checked += 1;
    if (state.hash !== '#/settings' || state.active !== to.label) {
      failures += 1;
      console.log('FAIL 拖拽 · 松手应切到「' + to.label + '」，实际 ' + state.hash + ' / ' + state.active);
    } else {
      console.log('ok   拖拽 · 松手切到「' + to.label + '」 ' + state.hash);
    }
    checked += 1;
    if (state.ghost) {
      failures += 1;
      console.log('FAIL 拖拽 · 松手后幽灵光圈应移除');
    } else {
      console.log('ok   拖拽 · 松手后幽灵光圈移除');
    }
    checked += 1;
    const haloOk = state.halo && state.halo !== 'rgba(0, 0, 0, 0)' && state.halo !== 'transparent';
    if (!haloOk) {
      failures += 1;
      console.log('FAIL 拖拽 · 活动格的圆晕没画出来（' + state.halo + '）');
    } else {
      console.log('ok   拖拽 · 活动格圆晕 ' + state.halo);
    }
    await send('Runtime.evaluate', { expression: "location.hash = '#/home';" });
    await sleep(500);
  }

  {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const touch = (type, x, y) => send('Input.dispatchTouchEvent', {
      type, touchPoints: /touch(?:End|Cancel)/.test(type) ? [] : [{ x, y, id: 1 }],
    });
    const run = (expression) => send('Runtime.evaluate', { expression, returnByValue: true });
    const assertNav = async (name, expression) => {
      checked += 1;
      const result = await run(expression);
      if (result.result.value === true) console.log('ok   ' + name);
      else {
        failures += 1;
        console.log('FAIL ' + name);
      }
    };
    const swipeLeft = async (y = 490, verifyTravel = false) => {
      await touch('touchStart', WIDTH * 0.8, y);
      await touch('touchMove', WIDTH * 0.52, y);
      if (verifyTravel) {
        await assertNav('触屏 · 空白区拖动时两页随手移动，尚未提交路由', "location.hash === '#/home' && document.querySelector('.kl-screen-preview')?.getBoundingClientRect().left < innerWidth && document.querySelector('.kl-screen').getBoundingClientRect().left < -20");
      }
      await touch('touchMove', WIDTH * 0.2, y);
      if (verifyTravel) {
        await sleep(100);
        await assertNav('触屏 · 过半时仅改变底栏视觉选中态', "location.hash === '#/home' && document.querySelector('.kl-nav-item.active').ariaLabel === '功能' && document.querySelector('.kl-nav-item[aria-current=page]').ariaLabel === '主页'");
      }
      await touch('touchEnd');
      await sleep(420);
    };
    await touch('touchStart', WIDTH * 0.8, 490);
    await touch('touchMove', WIDTH * 0.2, 490);
    await touch('touchCancel');
    await sleep(250);
    await assertNav('触屏 · 取消横滑恢复主页选中态', "location.hash === '#/home' && document.querySelector('.kl-nav-item.active').ariaLabel === '主页' && !document.querySelector('.kl-screen-preview')");
    await swipeLeft(490, true);
    await assertNav('触屏 · 一级页松手切到功能并清理预览', "location.hash === '#/features' && !document.querySelector('.kl-screen-preview')");
    await run("document.head.appendChild(Object.assign(document.createElement('style'), {textContent: '.kl-view:has(.kl-entry)::after { content: \"\"; display: block; height: 800px }'})); document.querySelector('.kl-screen').scrollTop = 120");
    await sleep(250);
    await assertNav('滚动 · 功能页向下浏览时底栏常驻（滚动不再切换显隐）', "document.querySelector('.kl-screen').scrollTop === 120 && !document.querySelector('.kl-nav').inert");
    await run("document.querySelector('.kl-entry').click()");
    await sleep(420);
    await swipeLeft();
    await assertNav('触屏 · 二级页不横滑且药丸不可聚焦', "location.hash === '#/targets' && document.querySelector('.kl-nav').inert");
    await run("document.querySelector('.kl-topbar-back').click()");
    await sleep(420);
    await assertNav('返回 · 恢复功能页药丸和选中项', "location.hash === '#/features' && !document.querySelector('.kl-nav').inert && document.querySelector('.kl-nav-item.active').getAttribute('aria-label') === '功能'");
    await assertNav('返回 · 恢复离开前的滚动位置和紧凑标题', "document.querySelector('.kl-screen').scrollTop === 120 && document.querySelector('.kl-topbar').classList.contains('compact')");
    await run("document.querySelector('.kl-nav-item[aria-label=设置]').click()");
    await sleep(420);
    await assertNav('设置 · 主题和取色各占一块、内容对齐，短页保留底栏', `(() => {
      const rect = (selector) => document.querySelector('.kl-panel-group ' + selector).getBoundingClientRect();
      return location.hash === '#/settings' && !document.querySelector('.kl-nav').inert
        && Math.abs(rect('.kl-switch-row').top - rect('.kl-theme-panel').bottom - 2) <= 1
        && Math.abs(rect('.kl-seg-label').left - rect('.kl-switch-label').left) <= 1
        && Math.abs(rect('.kl-segmented').left - rect('.kl-switch-label').left) <= 1;
    })()`);
    await run("document.querySelector('.kl-nav-item[aria-label=功能]').click()");
    await sleep(420);
    await assertNav('切页 · 功能页恢复滚动位置，底栏保持显示', "location.hash === '#/features' && document.querySelector('.kl-screen').scrollTop === 120 && !document.querySelector('.kl-nav').inert");
  }

  ws.close();
  if (failures) {
    console.error(`\n布局体检：${failures} 项不达标（共 ${checked} 项）`);
    process.exitCode = 1;
  } else {
    console.log(`\n布局体检通过（${checked} 项）`);
  }
} catch (e) {
  console.error('ui-layout-check: ' + (e && e.message ? e.message : e));
  process.exitCode = 1;
} finally {
  try {
    child.kill('SIGKILL');
  } catch {
    /* ignore */
  }
  await sleep(150);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* 浏览器可能还占着目录，交给系统清理 */
  }
}
