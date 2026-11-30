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
  ['home', ['运行中', '目标名单', '体检']],
  ['targets', ['第三方', '自动同步', '个包']],
  ['identity', ['指纹', '指纹伪装', '属性伪装']],
  ['evidence', ['keybox', '启用', '保存新 keybox']],
  ['more', ['日志', '更新', '关于']],
  ['more/doctor', ['需要处理', '可以留意']],
  ['more/backups', ['备份']],
  ['more/logs', ['boot late']],
  ['more/settings', ['主题', '属性伪装']],
  ['more/about', ['契约', '命令']],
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

/* 简单模式：默认只露四页，更多里没有备份/设置；切到完整模式再回来 */
const mode = await import('../webui/src/mode.js');
const navItems = () => globalThis.document.querySelectorAll('.kl-nav-item');
const entryLabels = () => globalThis.document.querySelectorAll('.kl-entry-label').map((n) => n.textContent || '');
{
  await app.show('home');
  await tick(20);
  check('简单模式 · 底栏 4 项', navItems().length === 4, navItems().length + ' 项');
  check('简单模式 · 首页有上手清单', viewText().includes('开始用'), viewText().slice(0, 30));
  await app.show('more');
  await tick(20);
  check('简单模式 · 更多不含备份入口', !entryLabels().includes('备份'), entryLabels().join('/'));
  check('简单模式 · 更多不含体检入口', !entryLabels().includes('体检'), entryLabels().join('/'));

  mode.setSimple(false);
  app.refreshShell();
  await tick(20);
  check('完整模式 · 底栏 5 项', navItems().length === 5, navItems().length + ' 项');
  await app.show('more');
  await tick(20);
  check('完整模式 · 备份入口回来', entryLabels().includes('备份'), entryLabels().join('/'));

  mode.setSimple(true);
  app.refreshShell();
  await tick(20);
  check('切回简单模式 · 底栏 4 项', navItems().length === 4, navItems().length + ' 项');
}

/* 体检明细默认折叠：点开后才逐项列出 */
await app.show('more/doctor');
await tick(20);
{
  const head = globalThis.document.querySelectorAll('.kl-fold-head')[0];
  check('体检 · 有明细折叠', !!head);
  if (head) {
    head.click();
    const ok = await until(() => viewText().includes('keystore2'), 2000);
    check('体检 · 折叠里逐项', ok, viewText().slice(0, 30));
  }
}

/* 演示模式：摘掉 transport，页面应仍能渲染（离线截图用） */
api.setTransport(null);
api.invalidate();
await app.show('home');
await tick(20);
check('demo · 首页渲染', viewText().includes('运行中'), viewText().length + ' 字');
await app.show('more/doctor');
await tick(20);
check('demo · 体检渲染', viewText().includes('没有需要处理的项') || viewText().includes('可以留意'));

/* ---------- 汇总 ---------- */

const total = pass + fails.length;
console.log('');
if (fails.length) {
  console.log('界面渲染自检失败：' + fails.length + '/' + total);
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('界面渲染自检通过（' + total + ' 项）');
