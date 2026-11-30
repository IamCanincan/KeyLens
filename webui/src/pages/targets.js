/* 名单：谁能走软件 TA。
 * 「第三方 / 系统 / 已选」三档 + 搜索；勾选立刻生效（restore-apps / remove-apps）。
 */

import { load, write } from '../api.js';
import { el, card, field, chip, btn, icon, iconBtn, toast, empty, errorBox, debounce, pageHead } from '../ui.js';

const FILTERS = [
  { id: 'third', label: '第三方', cmd: 'apps', args: { mode: 'user' } },
  { id: 'system', label: '系统', cmd: 'apps', args: { mode: 'system' } },
  { id: 'selected', label: '已选', cmd: null, args: {} },
];

const view = { tab: 'third', q: '' };

function badgeFor(pkg, isSelected, systemSet) {
  const wrap = el('div', 'kl-pkg-tags');
  if (systemSet.has(pkg)) wrap.appendChild(chip('系统'));
  if (isSelected) wrap.appendChild(chip('已选', 'ok'));
  return wrap;
}

function pkgRow(pkg, opts) {
  const r = el('div', 'kl-pkg' + (opts.selected ? ' kl-pkg-on' : ''));
  const main = el('div', 'kl-pkg-main');
  main.appendChild(el('span', 'kl-pkg-name', pkg));
  main.appendChild(badgeFor(pkg, opts.selected, opts.systemSet));
  r.appendChild(main);
  const b = el('button', 'kl-btn kl-btn-' + (opts.selected ? 'text' : 'tonal') + ' kl-btn-compact');
  b.type = 'button';
  b.appendChild(icon(opts.selected ? 'close' : 'add'));
  b.appendChild(el('span', null, opts.selected ? '移出' : '加入'));
  b.addEventListener('click', () => opts.onToggle(pkg, !opts.selected));
  r.appendChild(b);
  return r;
}

async function toggle(pkg, on, ctx) {
  /* core 的 restore-apps / remove-apps 吃位置参数（逗号分隔包名），不是 pkg=。 */
  const r = on ? await write('restore-apps', { _: [pkg] }) : await write('remove-apps', { _: [pkg] });
  if (!r.ok) {
    toast((on ? '加入失败：' : '移出失败：') + r.error, 'bad');
    return;
  }
  toast(on ? '已加入 ' + pkg : '已移出 ' + pkg, 'ok');
  ctx.refresh();
}

async function setAutosync(on, ctx) {
  const r = await write('autosync', { mode: on ? 'on' : 'off' });
  if (!r.ok) {
    toast('切换失败：' + r.error, 'bad');
    return;
  }
  toast(on ? '已开启自动同步' : '已关闭自动同步', 'ok');
  ctx.refresh();
}

function toolbar(targets, ctx) {
  const box = card('kl-card-pad');
  const top = el('div', 'kl-inline');
  const sw = el('label', 'kl-switch-row kl-switch-row-flat');
  const txt = el('div', 'kl-switch-text');
  txt.appendChild(el('span', 'kl-switch-label', '自动同步'));
  txt.appendChild(el('span', 'kl-switch-hint', '新装的应用自动进名单'));
  sw.appendChild(txt);
  const pill = el('span', 'kl-switch' + (targets.autosync ? ' on' : ''));
  pill.appendChild(el('span', 'kl-switch-knob'));
  sw.appendChild(pill);
  sw.addEventListener('click', () => setAutosync(!targets.autosync, ctx));
  top.appendChild(sw);
  top.appendChild(chip(targets.count + ' 个包', 'ok'));
  box.appendChild(top);
  return box;
}

export async function render(ctx) {
  const [tg, appsThird, appsSystem] = await Promise.all([
    load('targets'),
    load('apps', { mode: 'user' }),
    load('apps', { mode: 'system' }),
  ]);
  if (!tg.data) return errorBox('读不到名单：' + tg.error, ctx.refresh);

  const targets = tg.data;
  const selected = new Set(targets.packages || []);
  const systemSet = new Set((appsSystem.data && appsSystem.data.packages) || []);

  const page = el('div', 'kl-page');
  page.appendChild(pageHead('目标名单', '选中的应用走模块内软件 KeyMint，其余交给真 TEE', [iconBtn('back', { label: '返回', onClick: () => ctx.go('features') })]));

  page.appendChild(toolbar(targets, ctx));

  const tabs = el('div', 'kl-tabs');
  for (const f of FILTERS) {
    const b = el('button', 'kl-tab' + (view.tab === f.id ? ' active' : ''));
    b.type = 'button';
    const n = f.id === 'selected' ? selected.size : f.id === 'system' ? systemSet.size : ((appsThird.data && appsThird.data.packages) || []).length;
    b.appendChild(el('span', null, f.label));
    b.appendChild(el('span', 'kl-tab-count', String(n)));
    b.addEventListener('click', () => {
      view.tab = f.id;
      ctx.refresh();
    });
    tabs.appendChild(b);
  }
  page.appendChild(tabs);

  const search = field({
    placeholder: '搜索包名',
    value: view.q,
    onInput: debounce((e) => {
      view.q = e.target.value;
      renderList();
    }, 120),
  });
  page.appendChild(el('div', 'kl-search', search));

  const listHost = el('div', 'kl-pkg-list');
  page.appendChild(listHost);

  function currentPackages() {
    if (view.tab === 'selected') return [...selected];
    const src = view.tab === 'system' ? appsSystem.data : appsThird.data;
    if (!src) return [];
    return src.packages || [];
  }

  function renderList() {
    listHost.textContent = '';
    const q = view.q.trim().toLowerCase();
    let list = currentPackages();
    if (q) list = list.filter((p) => p.toLowerCase().includes(q));
    if (!list.length) {
      listHost.appendChild(empty(q ? '没有匹配的包名' : view.tab === 'selected' ? '名单还是空的' : '读不到应用列表',
        view.tab === 'selected' ? '去「第三方」里挑几个' : ''));
      return;
    }
    const cardBox = card('kl-card-pad kl-listcard');
    for (const pkg of list) {
      cardBox.appendChild(pkgRow(pkg, {
        selected: selected.has(pkg),
        systemSet,
        onToggle: (p, on) => toggle(p, on, ctx),
      }));
    }
    listHost.appendChild(cardBox);
  }

  renderList();
  return page;
}
