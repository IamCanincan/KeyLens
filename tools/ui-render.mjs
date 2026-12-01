#!/usr/bin/env node
/* 界面渲染自检：用真机夹具走完新 MD3 界面的每一页，断言关键文字。
 *
 *   node tools/ui-render.mjs [--fixtures tests/fixtures/corejson] [--quiet]
 *
 * 它不启动浏览器：tools/ui-dom.mjs 提供一层微型 DOM 影子（纯 DOM 组件，
 * 没有 shadow DOM / 自定义元素依赖），api.js 的 transport 换成夹具回放。
 * 最后一轮把 transport 摘掉，验证没有管理器通道时的演示数据也能渲染。
 */

import fs from 'node:fs';
import path from 'node:path';
import { install } from './ui-dom.mjs';

const argv = process.argv.slice(2);
const QUIET = argv.includes('--quiet');
const FIXTURES = (() => {
  const i = argv.indexOf('--fixtures');
  return i >= 0 && argv[i + 1] ? argv[i + 1] : 'tests/fixtures/corejson';
})();

const WRITE_FIXTURES = path.join(path.dirname(FIXTURES), 'corejson-writes');

install(globalThis);
globalThis.__KL_NO_AUTOBOOT__ = true;

const api = await import('../webui/src/api.js');
const demo = await import('../webui/src/demo.js');

/* ---------- 夹具回放 ---------- */

const readFixture = (dir, cmd) => {
  const file = path.join(dir, cmd + '.json');
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, 'utf8').trim();
};

function argvOf(full) {
  const parts = String(full).trim().split(/\s+/);
  const i = parts.findIndex((p) => p.endsWith('webui.sh'));
  if (i < 0) return { cmd: '', args: {} };
  const cmd = parts[i + 1] || '';
  const args = {};
  for (const p of parts.slice(i + 2)) {
    const eq = p.indexOf('=');
    if (eq > 0) args[p.slice(0, eq)] = p.slice(eq + 1);
    else if (p) args[p] = true;
  }
  return { cmd, args };
}

const EXEC_LOG = [];

function fixtureExec(full) {
  EXEC_LOG.push(String(full).replace(/^sh \S+webui\.sh /, ''));
  const { cmd, args } = argvOf(full);
  /* 夹具只有第三方列表（apps.json 是 user 档）；系统档用演示数据，避免两档一样 */
  const fixture = cmd === 'apps' && (args.mode === 'system' || args.filter === 'system')
    ? null
    : readFixture(WRITE_FIXTURES, cmd) || readFixture(FIXTURES, cmd);
  const text = fixture || demo.demoJson(cmd, args);
  if (text) return { errno: 0, stdout: text, stderr: '' };
  return { errno: 3, stdout: '', stderr: '没有夹具：' + cmd };
}

/* ---------- 断言 ---------- */

let pass = 0;
const fails = [];

function check(name, ok, detail) {
  if (ok) {
    pass++;
    if (!QUIET) console.log('ok   ' + name + (detail ? '  ' + detail : ''));
  } else {
    fails.push(name + (detail ? '  ' + detail : ''));
    console.log('FAIL ' + name + (detail ? '  ' + detail : ''));
  }
}

const viewText = () => {
  const v = globalThis.document.getElementById('kl-view');
  return v ? v.textContent : '';
};
const bodyText = () => globalThis.document.body.textContent;

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return true;
    await tick(25);
  }
  return fn();
}

function findByText(node, needle) {
  const out = [];
  const walk = (n) => {
    if (n.nodeType === 1) {
      const t = n.textContent || '';
      if (t.includes(needle) && !n.children.some((c) => (c.textContent || '').includes(needle))) out.push(n);
    }
    for (const c of n.children || []) walk(c);
  };
  walk(node);
  return out;
}

/* ---------- 跑页 ---------- */

api.setTransport(fixtureExec);
const app = await import('../webui/src/app.js');
await app.boot();
await tick(10);

const CASES = [
  ['home', ['运行中', '目标名单', '证词版本']],
  ['targets', ['第三方', '自动同步', '个包']],
  ['identity', ['指纹', '指纹伪装', '属性伪装']],
  ['evidence', ['keybox', '启用', '保存新 keybox']],
  ['features', ['目标名单', 'keybox 与出证', '身份伪装']],
  ['logs', ['boot late']],
  ['settings', ['主题', '属性伪装', '动态取色', '关于', '命令']],
];

for (const [route, needles] of CASES) {
  await app.show(route);
  await tick(20);
  const text = viewText();
  for (const needle of needles) {
    check('page ' + route + ' · ' + needle, text.includes(needle), text.length + ' 字');
  }
}

/* 链详情：点「验证」（图标按钮，文字在 aria-label 上），弹层里应逐张列出 CN */
await app.show('evidence');
await tick(20);
{
  const btns = globalThis.document.getElementById('kl-view').querySelectorAll('button');
  const target = btns.find((b) => (b.getAttribute('aria-label') || '').includes('验证'));
  check('evidence · 有验证按钮', !!target, btns.length + ' 个按钮');
  if (target) {
    target.click();
    const ok = await until(() => bodyText().includes('Droid CA3'), 2000);
    check('evidence · 链详情逐张 CN', ok && bodyText().includes('Key Attestation CA1'));
  }
}

/* 写命令往返：名单页关掉自动同步 → autosync mode=off → toast */
await app.show('targets');
await tick(20);
{
  const sw = globalThis.document.getElementById('kl-view').querySelectorAll('.kl-switch-row')[0];
  check('targets · 自动同步开关存在', !!sw);
  if (sw) {
    sw.click();
    const ok = await until(() => bodyText().includes('已关闭自动同步'), 2000);
    check('targets · 写命令 autosync mode=off 往返', ok, bodyText().slice(0, 40));
  }

  /* 逐包加入：必须是位置参数（restore-apps <pkg>），不能拼成 pkg= */
  const view = globalThis.document.getElementById('kl-view');
  const sysTab = view.querySelectorAll('button').find((b) => (b.textContent || '').startsWith('系统'));
  check('targets · 有系统 tab', !!sysTab);
  if (sysTab) {
    sysTab.click();
    await until(() => viewText().includes('com.android.settings'), 2000);
  }
  const addBtn = globalThis.document.getElementById('kl-view').querySelectorAll('button').find((b) => (b.textContent || '').includes('加入'));
  check('targets · 有逐包加入按钮', !!addBtn);
  if (addBtn) {
    addBtn.click();
    const ok = await until(() => bodyText().includes('已加入'), 2000);
    const line = EXEC_LOG.filter((l) => l.startsWith('restore-apps')).pop() || '';
    check('targets · restore-apps 用位置参数', ok && /^restore-apps [a-z0-9_.]+$/.test(line), line);
  }
}

/* 底栏：主页 / 功能 / 日志 / 设置；名单、keybox、身份都在「功能」下。 */
const navItems = () => globalThis.document.querySelectorAll('.kl-nav-item');
const navLabels = () => navItems().map((n) => (n.textContent || '').trim());
const entryLabels = () => globalThis.document.querySelectorAll('.kl-entry-label').map((n) => n.textContent || '');
{
  await app.show('home');
  await tick(20);
  const labels = navLabels();
  check('底栏 · 四项是主页/功能/日志/设置', navItems().length === 4 && labels.join('/').includes('主页') && labels.join('/').includes('功能') && labels.join('/').includes('日志') && labels.join('/').includes('设置'), labels.join('/'));
  check('首页 · 有上手进度', /还差 \d+ 步|都设置好了/.test(viewText()), viewText().slice(0, 30));
  check('首页 · 不再给功能入口', !viewText().includes('快捷操作') && !viewText().includes('身份伪装'), viewText().slice(0, 40));
  check('首页 · 功能入口只有功能页有', globalThis.document.getElementById('kl-view').querySelectorAll('.kl-entry-label').length === 0);

  await app.show('features');
  await tick(20);
  const entries = entryLabels();
  check('功能 · 三个入口', ['目标名单', 'keybox 与出证', '身份伪装'].every((x) => entries.includes(x)), entries.join('/'));
  check('功能 · 没有体检入口', !entries.includes('体检'), entries.join('/'));

  await app.show('identity');
  await tick(20);
  check('身份页 · 从功能可进', viewText().includes('出证时写进证词的设备信息'), viewText().slice(0, 24));

  await app.show('evidence');
  await tick(20);
  check('证据 · 直接给出按应用 keybox', viewText().includes('按应用 keybox'), viewText().slice(0, 30));

  await app.show('settings');
  await tick(20);
  check('设置 · 含关于与环境', viewText().includes('关于') && viewText().includes('主题'), viewText().slice(0, 20));
}

/* 返回键：二级页退到「功能」，底栏三页退到主页，主页按返回不动（交给管理器退出） */
{
  await app.show('home');
  await tick(20);
  const before = globalThis.history.length;
  navItems()[1].click(); /* 功能 */
  await until(() => bodyText().includes('keybox 与出证'), 2000);
  check('返回 · 底栏进功能会压历史', globalThis.history.length > before, before + ' → ' + globalThis.history.length);

  const row = globalThis.document.querySelectorAll('.kl-entry').find((n) => (n.textContent || '').includes('目标名单'));
  check('返回 · 功能页有目标名单入口', !!row);
  if (row) {
    row.click();
    await until(() => viewText().includes('自动同步'), 2000);
    app.back();
    const back1 = await until(() => bodyText().includes('keybox 与出证') && bodyText().includes('身份伪装'), 2000);
    check('返回 · 二级页退回功能页（不是退出）', back1, viewText().slice(0, 24));

    app.back();
    const back2 = await until(() => viewText().includes('运行中'), 2000);
    check('返回 · 功能页退回主页', back2, viewText().slice(0, 24));

    app.back();
    await tick(30);
    check('返回 · 主页按返回不动（交给管理器退出）', viewText().includes('运行中'), viewText().slice(0, 24));
  }

  /* 平级切换只替换当前记录：日志 / 设置按返回都回主页，不回上一个底栏页 */
  await app.show('home');
  await tick(20);
  const flat = globalThis.history.length;
  navItems()[1].click(); /* 功能 */
  await until(() => bodyText().includes('keybox 与出证'), 2000);
  navItems()[2].click(); /* 日志 */
  await until(() => viewText().includes('boot late') || viewText().includes('日志'), 2000);
  check('返回 · 平级切换不涨历史', globalThis.history.length === flat + 1, flat + ' → ' + globalThis.history.length);
  app.back();
  const logBack = await until(() => viewText().includes('运行中'), 2000);
  check('返回 · 日志页退回主页（不是功能页）', logBack, viewText().slice(0, 24));

  navItems()[3].click(); /* 设置 */
  await until(() => viewText().includes('主题'), 2000);
  app.back();
  const setBack = await until(() => viewText().includes('运行中'), 2000);
  check('返回 · 设置页退回主页', setBack, viewText().slice(0, 24));

  /* 关键：回到主页后历史里不能再有残留，否则在主页要按好几次才退得出去 */
  check('返回 · 主页没有残留历史（一次就能退出）', globalThis.history.length === 1, 'len=' + globalThis.history.length);

  navItems()[1].click(); /* 功能 */
  await until(() => bodyText().includes('keybox 与出证'), 2000);
  const deep = globalThis.document.querySelectorAll('.kl-entry').find((n) => (n.textContent || '').includes('身份伪装'));
  if (deep) {
    deep.click();
    await until(() => viewText().includes('出证时写进证词的设备信息'), 2000);
    check('返回 · 二级页时历史三格', globalThis.history.length === 3, 'len=' + globalThis.history.length);
    app.back();
    const up1 = await until(() => bodyText().includes('keybox 与出证'), 2000);
    check('返回 · 二级页一次退回功能页', up1, 'len=' + globalThis.history.length);
    app.back();
    const up2 = await until(() => viewText().includes('运行中'), 2000);
    check('返回 · 功能页一次退回主页', up2, 'len=' + globalThis.history.length);
    check('返回 · 退到主页后历史归零', globalThis.history.length === 1, 'len=' + globalThis.history.length);
  }
}

  /* 深链接：直接改 hash 必须真的翻页。真浏览器改 hash 会先 hashchange 再 popstate，
     以前 onPopState 把「落在更深的页」当成非法落点打回主页，于是深链接与浏览器前进全部失效。 */
  globalThis.location.hash = '#/features';
  const deepLink = await until(() => bodyText().includes('keybox 与出证'), 2000);
  check('深链接 · 改 hash 真的翻页', deepLink, globalThis.location.hash + ' | ' + viewText().slice(0, 20));
  globalThis.location.hash = '#/targets';
  const deepLink2 = await until(() => bodyText().includes('目标名单'), 2000);
  check('深链接 · 换一处仍然翻页', deepLink2, globalThis.location.hash);
  await app.show('home');
  await tick(20);

/* 动态取色：系统给了角色色就铺成 CSS 变量，关掉要能撤回 */
{
  const themeJson = JSON.stringify({
    ok: true, api: 5, version: '5.0.0',
    data: {
      dynamic: true,
      source: 'com.android.systemui:dynamic',
      roles: 3,
      light: { primary: '#366385', 'outline-variant': '#acb2ba' },
      dark: { primary: '#aacae9' },
    },
  });
  const dyn = await import('../webui/src/dynamic-color.js');
  api.setTransport((full) => (argvOf(full).cmd === 'theme'
    ? { errno: 0, stdout: themeJson, stderr: '' }
    : fixtureExec(full)));
  const on = await dyn.setDynamicEnabled(true);
  const style = globalThis.document.getElementById('kl-dynamic');
  const css = style ? style.textContent : '';
  check('动态取色 · 铺成 CSS 变量', !!on && css.includes('--md-sys-color-primary:#366385'), css.length + ' 字');
  check('动态取色 · 暗色那一套也在', css.includes('--md-sys-color-primary:#aacae9'));
  check('动态取色 · 药丸描边跟着走', css.includes('--kl-pill-border:rgba(172, 178, 186, 0.38)'));
  const off = await dyn.setDynamicEnabled(false);
  check('动态取色 · 关掉就撤回', off === false && !globalThis.document.getElementById('kl-dynamic'));
  api.setTransport(fixtureExec);
}

/* 演示模式：摘掉 transport，页面应仍能渲染（离线截图用） */
api.setTransport(null);
api.invalidate();
await app.show('home');
await tick(20);
check('demo · 首页渲染', viewText().includes('运行中'), viewText().length + ' 字');
await app.show('features');
await tick(20);
check('demo · 功能页渲染', bodyText().includes('目标名单'), bodyText().slice(0, 24));

/* ---------- 汇总 ---------- */

const total = pass + fails.length;
console.log('');
if (fails.length) {
  console.log('界面渲染自检失败：' + fails.length + '/' + total);
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('界面渲染自检通过（' + total + ' 项）');
