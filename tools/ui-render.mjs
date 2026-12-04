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

/* KL_FETCH_STUB：身份目录是随包 webroot/identities.json，Node 里没有相对 fetch，
 * 直接把仓库根那份 identities.json 当目录喂给 api.identities()。 */
const identityDoc = (() => {
  const f = path.join(process.cwd(), 'identities.json');
  try { return fs.readFileSync(f, 'utf8'); } catch (e) { return '[]'; }
})();
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.includes('identities.json')) throw new Error('offline');
  return { ok: true, json: async () => JSON.parse(identityDoc) };
};

const api = await import('../webui/src/api.js');
const demo = await import('../webui/src/demo.js');

/* ---------- 夹具回放 ---------- */

const readFixture = (dir, cmd) => {
  const file = path.join(dir, cmd + '.json');
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, 'utf8').trim();
};

/** apps.json + apps-system.json → 一份 mode=all 的响应（rows 带 system 标记）。 */
function mergeAppsFixtures() {
  const third = readFixture(FIXTURES, 'apps');
  const sys = readFixture(FIXTURES, 'apps-system');
  if (!third && !sys) return null;
  const pick = (raw, isSystem) => {
    const list = raw ? (JSON.parse(raw).data.packages || []) : [];
    return list.map((pkg, i) => ({ pkg, uid: isSystem ? 1000 + i : 10200 + i, system: isSystem }));
  };
  const rows = [...pick(third, false), ...pick(sys, true)];
  return JSON.stringify({
    ok: true, api: 5, version: '5.0.0',
    data: { mode: 'all', count: rows.length, packages: rows.map((r) => r.pkg), rows },
  });
}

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
  /* apps 两档各一份夹具（apps.json 是第三方，apps-system.json 是系统），
   * 都没有时回落到演示数据。 */
  const system = cmd === 'apps' && (args.mode === 'system' || args.filter === 'system');
  const all = cmd === 'apps' && args.mode === 'all';
  /* mode=all 是界面现在唯一用的通道：把两份夹具合成一份，并补上 system 标记。 */
  const mergedAll = all ? mergeAppsFixtures() : null;
  const fixture = mergedAll
    || readFixture(WRITE_FIXTURES, cmd)
    || (system ? readFixture(FIXTURES, cmd + '-system') : null)
    || readFixture(FIXTURES, cmd);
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

/* 名单页首屏只铺 12 行（滚到底再追加 10 个），断言要取样靠后的包时先全部摊开。 */
async function expandAll(limit = 40) {
  for (let i = 0; i < limit; i++) {
    const more = globalThis.document.querySelector('.kl-more');
    if (!more) break;
    more.click();
    await tick(0);
  }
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
  ['home', ['运行中', '模块已加载', 'Ciallo']],
  ['targets', ['第三方', '系统', '自动同步']],
  ['identity', ['当前身份', '换一份身份', '由上面的值推导']],
  ['evidence', ['keybox', '启用', '导入 keybox']],
  ['features', ['目标名单', 'keybox 与出证', '设备身份', '配置档案']],
  ['presets', ['还没有档案', '把当前配置存成档案']],
  ['logs', ['boot late']],
  ['settings', ['主题', '动态取色', '关于']],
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

/* 顶部卡片「看完整链」：验证的是生效那份，不能把 "active" 当池内文件名传下去 */
await app.show('evidence');
await tick(20);
{
  const heroBtn = globalThis.document.getElementById('kl-view').querySelectorAll('button')
    .find((b) => b.textContent.trim() === '看完整链');
  check('evidence · 有看完整链按钮', !!heroBtn);
  if (heroBtn) {
    heroBtn.click();
    const ok = await until(() => bodyText().includes('本地证书检查通过') && bodyText().includes('Droid CA3'), 2000);
    check('evidence · 顶部看完整链有内容且不报读取失败',
      ok && !bodyText().includes('读取失败'), bodyText().slice(-40));
  }
}

/* 导入弹层：既要能贴 XML，也要有「从文件选择」（真机上会拉起系统文件选择器）。 */
{
  const importBtn = globalThis.document.getElementById('kl-view').querySelectorAll('button')
    .find((b) => b.textContent.trim() === '导入 keybox');
  check('evidence · 有导入 keybox 按钮', !!importBtn);
  if (importBtn) {
    importBtn.click();
    const ok = await until(() => bodyText().includes('从文件选择') && bodyText().includes('keybox XML'), 2000);
    check('evidence · 导入弹层有从文件选择', ok, bodyText().slice(-40));
    /* 下载重名会变成「key (8).xml」：括号和空格不能把命令行拆开。 */
    const scrim = globalThis.document.getElementById('kl-scrim');
    const inputs = scrim ? scrim.querySelectorAll('.kl-input') : [];
    if (inputs.length >= 2) {
      inputs[0].value = 'key (8)';
      inputs[1].value = '<Keybox DeviceID="x"></Keybox>';
      const go = [...scrim.querySelectorAll('button')].find((b) => b.textContent.trim() === '导入');
      if (go) go.click();
      await tick(30);
      const line = EXEC_LOG.filter((l) => l.includes('keybox-save')).pop() || '';
      check('evidence · 文件名带空格括号时整段加引号', line.includes("name='key (8)'"), line.slice(-70));
    }
    const closeBtn = globalThis.document.getElementById('kl-scrim')
      && globalThis.document.getElementById('kl-scrim').querySelector('.kl-sheet-head .kl-icon-btn');
    if (closeBtn) closeBtn.click();
    await tick(30);
  }
}
/* 按应用绑定：三级页，列表复用名单那套板块行（分档 + 搜索 + 行内动作）。 */
await app.show('evidence/bind');
await tick(60);
{
  const title = globalThis.document.querySelector('.kl-topbar-title');
  check('bind · 顶栏标题是绑定应用', !!title && title.textContent === '绑定应用', title ? title.textContent : 'no title');
  check('bind · 有第三方/系统两档', viewText().includes('第三方') && viewText().includes('系统'));
  const box = globalThis.document.querySelector('.kl-bind-box');
  check('bind · 顶部可选 keybox', !!box && box.textContent.includes('用哪份 keybox 绑定'), box ? box.textContent.slice(0, 24) : 'no box');
  const search = globalThis.document.querySelector('.kl-input');
  check('bind · 有搜索框', !!search && (search.getAttribute('placeholder') || '').includes('搜索应用名'), search ? search.getAttribute('placeholder') : 'no input');
  const rows = globalThis.document.querySelectorAll('.kl-pkg');
  check('bind · 列出应用行', rows.length > 0 && viewText().includes('ai.x.grok'), rows.length + ' 行');
  const bindBtn = globalThis.document.getElementById('kl-view').querySelectorAll('button')
    .find((b) => b.textContent.trim() === '绑定');
  check('bind · 行内有绑定按钮', !!bindBtn);
  if (bindBtn) {
    bindBtn.click();
    const ok = await until(() => bodyText().includes('已绑定'), 2000);
    const wrote = EXEC_LOG.filter((l) => l.startsWith('keybox-bind')).pop() || '';
    /* 绑定粒度从 uid 改成包名：断言钉「带了包名、带了箱子名」。 */
    check('bind · 绑定写入包名与 keybox 名', ok && /pkg=\S+/.test(wrote) && /name=\S+/.test(wrote), wrote);
    /* 绑完必须当场变样：行按钮换成「解除」，行上出现「已绑定」。只写成功不刷新界面是这次踩过的坑。 */
    const after = globalThis.document.getElementById('kl-view');
    const firstRow = globalThis.document.querySelectorAll('.kl-pkg')[0];
    check('bind · 绑完那行排到最上', !!firstRow && firstRow.textContent.includes('已绑定'),
      firstRow ? firstRow.textContent.trim().slice(0, 24) : 'no row');
    check(
      'bind · 绑完行内按钮变解除',
      !!after && [...after.querySelectorAll('button')].some((b) => b.textContent.trim() === '解除'),
      after ? after.querySelectorAll('button').length + ' 个按钮' : 'no view',
    );

    /* 框架包没有可用的包名（cmdline 是 system_server），核心按包名会拒；前端要自动退到 uid，
       并把这个兜底说出来——否则用户看到「绑定失败」或以为绑的是单个应用。 */
    const sysTab = [...globalThis.document.getElementById('kl-view').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === '系统');
    if (sysTab) {
      sysTab.click();
      await until(() => [...globalThis.document.querySelectorAll('.kl-pkg')]
        .some((r) => r.dataset && r.dataset.pkg === 'android'), 2000);
      await tick(60);
      const androidRow = [...globalThis.document.querySelectorAll('.kl-pkg')]
        .find((r) => r.dataset && r.dataset.pkg === 'android');
      const androidBtn = androidRow && [...androidRow.querySelectorAll('button')]
        .find((b) => b.textContent.trim() === '绑定');
      check('bind · 系统档列出 android', !!androidBtn, androidRow ? 'has row' : 'no row');
      if (androidBtn) {
        androidBtn.click();
        await until(() => EXEC_LOG.some((l) => l.startsWith('keybox-bind') && l.includes('uid=1000')), 2000);
        const w = EXEC_LOG.filter((l) => l.startsWith('keybox-bind')).pop() || '';
        check('bind · 没有包名时按 uid 兜底', /uid=1000/.test(w) && /name=\S+/.test(w), w);
        await tick(160);

        const rowText = ([...globalThis.document.querySelectorAll('.kl-pkg')]
          .find((r) => r.dataset && r.dataset.pkg === 'android') || {}).textContent || '';
        check('bind · 行上标出按 uid', rowText.includes('按 uid'), rowText.trim().slice(0, 30));
      }
    }
  }
}

/* 身份页：只认随包目录，点一份直接生效，不再有手改指纹的输入框。 */
await app.show('identity');
await tick(20);
{
  const doc = globalThis.document;
  const view = doc.getElementById('kl-view');
  check('identity · 显示当前补丁', viewText().includes('补丁 2026-11-05'));
  check('identity · 显示推导的机型', viewText().includes('Pixel 10') && viewText().includes('由上面的值推导'));
  check('identity · 没有手改指纹的输入框', !view.querySelector('textarea, .kl-input'));
  const swap = view.querySelector('.kl-identity-act');
  check('identity · 有「换一份身份」入口', !!swap && /换一份身份/.test(swap.textContent || ''));
  if (swap) {
    swap.click();
    await tick(40);
    const items = [...doc.querySelectorAll('.kl-pick-item')];
    check('identity · 目录列出预设', items.length >= 2, String(items.length));
  check('identity · 目录第一项是本机真机身份', /本机（真机）/.test(items[0] && items[0].textContent || ''), (items[0] && items[0].textContent || '').slice(0, 20));
  check('identity · 版本不自洽时警告只给 BASIC', /只有 BASIC/.test(items[0] && items[0].textContent || ''));
  if (process.env.KL_DEBUG_PICK) console.log('PICK', items.length, items.map((b) => (b.textContent || '').slice(0, 26)));
    check('identity · 当前生效那份打勾', items.some((b) => b.classList.contains('kl-pick-on')));
    const other = items.find((b) => !b.classList.contains('kl-pick-on'));
    if (other) {
      other.click();
      const ok = await until(() => bodyText().includes('已切到'), 2000);
      check('identity · 选一份即时生效', ok, bodyText().slice(0, 30));
    }
  }
}

/* 配置档案：空态 → 把当前配置存成一份 → 点应用 → 换 keybox 与写身份两条命令都发出去。
 * 注意夹具 DOM 只支持简单选择器（tag/#id/.class），别写后代选择器。 */
await app.show('presets');
await tick(20);
{
  const doc = globalThis.document;
  const view = doc.getElementById('kl-view');
  const byText = (nodes, text) => [...nodes].find((b) => (b.textContent || '').trim() === text);
  const saveBtn = byText(view.querySelectorAll('button'), '把当前配置存成档案');
  check('presets · 有存档案按钮', !!saveBtn);
  if (saveBtn) {
    saveBtn.click();
    await tick(40);
    const inputs = doc.querySelectorAll('.kl-input');
    check('presets · 存档案弹层有名字输入', inputs.length >= 1, String(inputs.length));
    const save = byText(doc.querySelectorAll('button'), '保存');
    check('presets · 弹层有保存按钮', !!save);
    if (inputs.length && save) {
      inputs[0].value = '记者的 Pixel 10';
      save.click();
      const listed = await until(() => viewText().includes('记者的 Pixel 10'), 2000);
      check('presets · 存完出现在列表里', listed, viewText().slice(0, 40));
      check('presets · 与当前配置一致的那份标了当前', viewText().includes('当前生效'), viewText().slice(0, 60));
    }
  }

  const before = EXEC_LOG.length;
  const acts = doc.querySelectorAll('.kl-preset-acts');
  check('presets · 行内有操作区', acts.length === 1, String(acts.length));
  const apply = acts.length ? byText(acts[0].querySelectorAll('button'), '应用') : null;
  check('presets · 行内有应用按钮', !!apply);
  if (apply) {
    apply.click();
    /* 两条写命令是先后发的，得等它们都落地再取快照。 */
    await until(() => {
      const w = EXEC_LOG.slice(before);
      return w.some((l) => l.startsWith('keybox-use')) && w.some((l) => l.startsWith('identity-save'));
    }, 3000);
    const wrote = EXEC_LOG.slice(before);
    check('presets · 应用时换 keybox', wrote.some((l) => l.startsWith('keybox-use')), wrote.join(' | '));
    check('presets · 应用时写身份', wrote.some((l) => l.startsWith('identity-save')), wrote.join(' | '));
  }

  /* 应用之后页面会 refresh 一次，等新节点挂上再取行。 */
  await tick(80);

  /* 指派：挑一个应用 → keybox-bind + profile 两条写命令。 */
  const beforeAssign = EXEC_LOG.length;
  const rowActs = doc.querySelector('.kl-preset-acts');
  const assign = rowActs ? byText(rowActs.querySelectorAll('button'), '指派') : null;
  check('presets · 行内有指派按钮', !!assign);
  if (assign) {
    assign.click();
    await tick(40);
    const apps = doc.querySelectorAll('.kl-pkg');
    check('presets · 指派弹层列出应用', apps.length > 0, String(apps.length));
    if (apps.length) {
      apps[0].click();
      await until(() => {
        const w = EXEC_LOG.slice(beforeAssign);
        return w.some((l) => l.startsWith('keybox-bind')) && w.some((l) => l.startsWith('profile'));
      }, 3000);
      const wrote = EXEC_LOG.slice(beforeAssign);
      check('presets · 指派时绑 keybox', wrote.some((l) => l.startsWith('keybox-bind')), wrote.join(' | '));
      check('presets · 指派时写按应用覆盖', wrote.some((l) => l.startsWith('profile')), wrote.join(' | '));
    }
  }

  /* 导出/导入：换机器就靠这段 JSON。 */
  await tick(60);
  const exp = byText(view.querySelectorAll('button'), '导出');
  check('presets · 有导出按钮', !!exp);
  if (exp) {
    exp.click();
    await tick(40);
    const area = doc.querySelector('.kl-sheet .kl-input') || doc.querySelector('.kl-input');
    check('presets · 导出弹层带 JSON', !!area && /"items"/.test(area.value || ''), area ? (area.value || '').slice(0, 30) : 'none');
  }
  /* 关掉导出弹层：点它表头的关闭按钮（夹具 DOM 只认简单选择器）。 */
  {
    const scrim = doc.getElementById('kl-scrim');
    const head = scrim && scrim.querySelector('.kl-sheet-head');
    const x = head && head.querySelector('.kl-icon-btn');
    if (x) x.click();
    await tick(20);
  }
  const imp = byText(view.querySelectorAll('button'), '导入');
  check('presets · 有导入按钮', !!imp);
  if (imp) {
    imp.click();
    await tick(40);
    const area = doc.querySelector('.kl-input');
    if (area) {
      area.value = JSON.stringify({ v: 1, items: [{ id: 'imported-1', name: '别人给的 Pixel 11', keybox: 'k.xml', fingerprint: 'google/x/y:Z/1:user/release-keys', patch: '2026-01-05', model: 'Pixel 11', manufacturer: 'Google' }] });
      const scrim = doc.getElementById('kl-scrim');
      const go = scrim ? byText(scrim.querySelectorAll('button'), '导入') : null;
      if (go) {
        go.click();
        const ok = await until(() => viewText().includes('别人给的 Pixel 11'), 2000);
        check('presets · 导入后出现在列表', ok, viewText().slice(0, 40));
      }
    }
  }
}

/* 写命令往返：名单页关掉自动同步 → autosync mode=off → toast */
await app.show('targets');
await tick(20);
{
  const sw = globalThis.document.getElementById('kl-view').querySelector('.kl-switch-control');
  check('targets · 自动同步开关存在', !!sw);
  if (sw) {
    const row = globalThis.document.getElementById('kl-view').querySelector('.kl-switch-row');
    const before = EXEC_LOG.length;
    row.querySelector('.kl-switch-label').click();
    await tick(20);
    check('targets · 点文字不切换开关', !EXEC_LOG.slice(before).some((line) => line.startsWith('autosync')));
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
    await tick(20);
    await expandAll();
    await until(() => viewText().includes('com.android.settings'), 2000);
  }
  const addBtn = globalThis.document.getElementById('kl-view').querySelectorAll('button').find((b) => b.textContent.trim() === '加入');
  check('targets · 有逐包加入按钮', !!addBtn);
  if (addBtn) {
    addBtn.click();
    const ok = await until(() => bodyText().includes('已加入'), 2000);
    const line = EXEC_LOG.filter((l) => l.startsWith('restore-apps')).pop() || '';
    check('targets · restore-apps 用位置参数', ok && /^restore-apps [a-z0-9_.]+$/.test(line), line);
  }

  /* 批量操作：全选 / 全不选，只作用于当前页签（含搜索词）看到的包。 */
  const bulkBar = globalThis.document.querySelector('.kl-bulk');
  check('targets · 有批量操作条', !!bulkBar);
  /* 反选：当前页签看得到的这批「没选的选上、选中的取消」，两批各发一条批量命令。 */
  const flipBtn = bulkBar && [...bulkBar.querySelectorAll('button')].find((b) => (b.textContent || '').trim().startsWith('反选'));
  check('targets · 反选按钮在', !!flipBtn);
  if (flipBtn) {
    const before = EXEC_LOG.length;
    flipBtn.click();
    const ok = await until(() => bodyText().includes('反选完成'), 3000);
    const fresh = EXEC_LOG.slice(before);
    const adds = fresh.filter((l) => l.startsWith('restore-apps')).length;
    const dels = fresh.filter((l) => l.startsWith('remove-apps')).length;
    check('targets · 反选同时发加入与移出', ok && adds >= 1 && dels >= 1, `add=${adds} rm=${dels}`);
  }

  /* 全选：反选之后整页已经刷新过，重新取一次批量条。 */
  await until(() => !!globalThis.document.querySelector('.kl-bulk'), 3000);
  const bulkBar2 = globalThis.document.querySelector('.kl-bulk');
  const allBtn = bulkBar2 && [...bulkBar2.querySelectorAll('button')].find((b) => (b.textContent || '').trim().startsWith('全选'));
  check('targets · 全选按钮在', !!allBtn);
  if (allBtn) {
    allBtn.click();
    const ok = await until(() => (EXEC_LOG.filter((l) => l.startsWith('restore-apps')).pop() || '').includes(','), 2000);
    const line = EXEC_LOG.filter((l) => l.startsWith('restore-apps')).pop() || '';
    check('targets · 全选一次写入多个包', ok && /^restore-apps [a-z0-9_.]+,[a-z0-9_.]+/.test(line), line.slice(0, 48));
  }

  /* 三档页签：第三方 / 系统 / 排除；已选用行内标记表达，不单独列页签。 */
  /* 上一次写入会触发整页刷新，等页签画回来再读，否则读到的是刷新中途的空视图。 */
  await until(() => globalThis.document.querySelectorAll('.kl-tab').length >= 2, 2000);
  const tabLabels = [...globalThis.document.querySelectorAll('.kl-tab')].map((b) => (b.textContent || '').trim());
  check('targets · 三个页签且没有「已选」档', ['第三方', '系统', '排除'].every((x) => tabLabels.some((t) => t.startsWith(x))) && !tabLabels.some((t) => t.startsWith('已选')), tabLabels.join('/'));

  /* 已选应用排在前面：列表里不允许「未选行夹在已选行之间」。 */
  const pkgRows = [...globalThis.document.querySelectorAll('.kl-pkg')];
  const onFlags = pkgRows.map((r) => r.classList.contains('kl-pkg-on'));
  const lastOn = onFlags.lastIndexOf(true);
  const firstOff = onFlags.indexOf(false);
  check('targets · 已选排在前面', pkgRows.length > 0 && (firstOff === -1 || lastOn < firstOff), onFlags.map((x) => (x ? '1' : '0')).join('').slice(0, 24));

  /* 显示名与图标：core 的 app-meta 回填后，行里要有应用名（不是包名）和图标。 */
  const thirdTab = [...globalThis.document.querySelectorAll('.kl-tab')].find((b) => (b.textContent || '').trim().startsWith('第三方'));
  if (thirdTab) {
    thirdTab.click();
    await tick(20);
    await expandAll();
    await until(() => bodyText().includes('com.tencent.mm'), 2000);
  }
  const labelOk = await until(() => bodyText().includes('微信'), 2500);
  const iconOk = !!globalThis.document.querySelector('.kl-app-pic');
  check('targets · 显示应用名与图标', labelOk && iconOk, (labelOk ? '' : '没有应用名 ') + (iconOk ? '' : '没有图标'));

  /* 回到系统档，后面两条断言按系统应用（com.android.settings）取样。 */
  const systemTab = [...globalThis.document.querySelectorAll('.kl-tab')].find((b) => (b.textContent || '').trim().startsWith('系统'));
  if (systemTab) {
    systemTab.click();
    await tick(20);
    await expandAll();
    await until(() => bodyText().includes('com.android.settings'), 2000);
  }

  /* 排除仍是行尾第三态：写入必须是 deny-apps add <pkg>（位置参数）。 */
  const denyBtn = globalThis.document.getElementById('kl-view').querySelectorAll('button').find((b) => (b.getAttribute('aria-label') || '').startsWith('排除 com.android.settings'));
  check('targets · 每行有排除按钮', !!denyBtn);
  if (denyBtn) {
    denyBtn.click();
    const ok = await until(() => bodyText().includes('已排除'), 2000);
    const line = EXEC_LOG.filter((l) => l.startsWith('deny-apps')).pop() || '';
    check('targets · deny-apps 用位置参数', ok && /^deny-apps add,[a-z0-9_.]+$/.test(line), line);
  }

  /* 排除档：只列被排除的应用，并给出集中取消的入口。 */
  const denyTabBtn = [...globalThis.document.querySelectorAll('.kl-tab')].find((b) => (b.textContent || '').trim().startsWith('排除'));
  if (denyTabBtn) {
    denyTabBtn.click();
    const listed = await until(() => bodyText().includes('com.tencent.tmgp.pubgmhd'), 2500);
    const undeny = bodyText().includes('全部取消排除');
    check('targets · 排除档列出被排除项并可集中取消', listed && undeny, bodyText().slice(0, 40));
  } else {
    check('targets · 排除档列出被排除项并可集中取消', false, '没有排除页签');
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
  check('首页 · 无异常时只显示状态', !/需要处理|关键指标|都设置好了/.test(viewText()), viewText());
  check('首页 · 不展示本地完整性预检', !/BASIC|DEVICE|STRONG|完整性判定/.test(viewText()));
  check('首页 · 不调用 pi 或 doctor', !EXEC_LOG.some((line) => /^(pi|doctor)(?:\s|$)/.test(line)));
  check('首页 · 不再给功能入口', !viewText().includes('快捷操作') && !viewText().includes('设备身份'), viewText().slice(0, 40));
  check('首页 · 功能入口只有功能页有', globalThis.document.getElementById('kl-view').querySelectorAll('.kl-entry-label').length === 0);

  api.setTransport((full) => {
    if (argvOf(full).cmd !== 'status') return fixtureExec(full);
    const response = JSON.parse(demo.demoJson('status'));
    response.data.keystore.injected = false;
    response.data.keybox = { expired: true, strong_ready: false };
    return { errno: 0, stdout: JSON.stringify(response), stderr: '' };
  });
  await app.show('home');
  await tick(20);
  check('首页 · 加载失败指向日志', viewText().includes('模块未加载') && viewText().includes('到「日志」'));
  check('首页 · 过期提示指向 keybox', viewText().includes('keybox 已过期') && viewText().includes('功能 → keybox 与出证'));
  api.setTransport(fixtureExec);

  await app.show('features');
  await tick(20);
  const entries = entryLabels();
  check('功能 · 三个入口', ['目标名单', 'keybox 与出证', '设备身份'].every((x) => entries.includes(x)), entries.join('/'));
  check('功能 · 没有体检入口', !entries.includes('体检'), entries.join('/'));

  await app.show('identity');
  await tick(20);
  check('身份页 · 从功能可进', viewText().includes('按应用覆盖') && viewText().includes('当前身份'), viewText().slice(0, 24));
  check('身份页 · 有证词启动状态卡',
    viewText().includes('证词启动状态') && viewText().includes('已验证启动') && viewText().includes('vbmeta 摘要'),
    viewText().slice(0, 60));
  const rotBtn = globalThis.document.querySelectorAll('.kl-identity-act')
    .find((b) => (b.textContent || '').includes('改来源'));
  check('身份页 · 有改来源入口', !!rotBtn);
  rotBtn?.click();
  await tick(60);
  const rotScrim = globalThis.document.getElementById('kl-scrim');
  const rotText = rotScrim ? (rotScrim.textContent || '') : '';
  check('证词 · 四个来源都在',
    ['跟随 keybox', '跟随本机', '安装种子', '手动'].every((k) => rotText.includes(k)), rotText.slice(0, 40));
  const seedChip = rotScrim ? rotScrim.querySelectorAll('.kl-chip').find((c) => (c.textContent || '').trim() === '安装种子') : null;
  check('证词 · 有安装种子档', !!seedChip);
  if (seedChip) {
    seedChip.click();
    await tick(20);
    const saveRot = rotScrim.querySelectorAll('button').find((b) => (b.textContent || '').trim() === '保存');
    const before = EXEC_LOG.length;
    saveRot?.click();
    const okRot = await until(() => bodyText().includes('下一次出证生效'), 2000);
    const line = EXEC_LOG.slice(before).find((l) => l.startsWith('boot-source ')) || '';
    check('证词 · 保存写了 boot-source mode=seed', okRot && line.includes('mode=seed'), line);
  }

  await app.show('evidence');
  await tick(20);
  check('证据 · 维护操作默认折叠', !viewText().includes('按应用 keybox') && viewText().includes('高级维护'));
  const evidenceView = globalThis.document.getElementById('kl-view');
  const advanced = evidenceView.querySelectorAll('.kl-fold-head').find((button) => button.textContent.includes('高级维护'));
  advanced?.click();
  check('证据 · 展开后保留按应用绑定', viewText().includes('按应用 keybox'));
  const imports = evidenceView.querySelectorAll('button').filter((button) => button.textContent.includes('导入'));
  check('证据 · 只有一个导入入口', imports.length === 1);
  imports[0]?.click();
  check('证据 · 导入表单只有 XML 与文件选择', bodyText().includes('keybox XML') && bodyText().includes('从文件选择') && !bodyText().includes('链接 / 设备路径'));
  globalThis.document.querySelectorAll('button').find((button) => button.textContent === '取消')?.click();

  await app.show('settings');
  await tick(20);
  check('设置 · 不重复展示运行诊断', !/命令数|契约版本|KeyMint HAL/.test(viewText()));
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
    const back1 = await until(() => bodyText().includes('keybox 与出证') && bodyText().includes('设备身份'), 2000);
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
  const deep = globalThis.document.querySelectorAll('.kl-entry').find((n) => (n.textContent || '').includes('设备身份'));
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

/* 身份页的「按应用覆盖」入口 → 三级页 → 编辑器保存。 */
await app.show('identity');
await tick(20);
{
  const entry = globalThis.document.querySelectorAll('button')
    .find((b) => (b.textContent || '').includes('按应用覆盖'));
  check('identity · 有按应用覆盖入口', !!entry);
  if (entry) {
    entry.click();
    await tick(400);
    check('profiles · 列表显示已有覆盖',
      bodyText().includes('微信') && bodyText().includes('补丁 2025-10-05'),
      viewText().slice(0, 200));
    const edit = globalThis.document.querySelectorAll('button')
      .find((b) => (b.textContent || '').trim() === '编辑');
    check('profiles · 行上有编辑按钮', !!edit);
    if (edit) {
      edit.click();
      await tick(200);
      const scrim = globalThis.document.getElementById('kl-scrim');
      const save = scrim
        ? [...scrim.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '保存覆盖')
        : null;
      check('profiles · 编辑器有保存按钮', !!save);
      const sheetText = scrim ? (scrim.textContent || '') : '';
      check('profiles · 编辑器有补丁四档与 SDK',
        ['系统版本号', '系统补丁级别', '厂商补丁级别', '启动补丁级别', '初始 SDK'].every((k) => sheetText.includes(k)),
        sheetText.slice(0, 60));
      check('profiles · 标出立即生效', sheetText.includes('立即生效'), sheetText.slice(0, 40));
      if (save) {
        const before = EXEC_LOG.length;
        save.click();
        const ok = await until(() => bodyText().includes('覆盖已保存'), 2000);
        const line = EXEC_LOG.slice(before).find((l) => l.startsWith('profile ')) || '';
        const b64 = (line.match(/data=(\S+)/) || [])[1] || '';
        const text = b64 ? Buffer.from(b64, 'base64').toString('utf8') : '';
        check('profiles · 保存载荷带覆盖字段',
          ok && line.includes('pkg=com.tencent.mm') && /MODEL=/.test(text), line);
      }
    }
  }
}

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
