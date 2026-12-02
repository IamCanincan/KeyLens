/* 名单：谁能走软件 TA。
 * 三档页签：第三方 / 系统 / 排除。前两档里已选的排在最前、被排除的沉到最底；
 * 「排除」档只列被排除的应用，方便集中取消。勾选立刻生效。
 */

import { load, write } from '../api.js';
import { el, field, chip, btn, icon, iconBtn, toast, empty, errorBox, debounce, pageHead, switchRow } from '../ui.js';

const FILTERS = [
  { id: 'third', label: '第三方', cmd: 'apps', args: { mode: 'user' } },
  { id: 'system', label: '系统', cmd: 'apps', args: { mode: 'system' } },
  { id: 'deny', label: '排除', cmd: null, args: {} },
];

const view = { tab: 'third', q: '' };

function badgeFor(pkg, isSelected, isDenied, systemSet) {
  const wrap = el('div', 'kl-pkg-tags');
  if (isDenied) wrap.appendChild(chip('排除', 'bad'));
  else if (isSelected) wrap.appendChild(chip('已选', 'ok'));
  if (systemSet.has(pkg)) wrap.appendChild(chip('系统'));
  return wrap;
}

function pkgRow(pkg, opts) {
  const r = el('div', 'kl-pkg' + (opts.selected ? ' kl-pkg-on' : '') + (opts.denied ? ' kl-pkg-off' : ''));
  const main = el('div', 'kl-pkg-main');
  const head = el('div', 'kl-pkg-head');

  /* 图标与显示名由 core 的 app-meta 提供；拿不到时用首字母占位，界面不至于空一块。 */
  const info = opts.info || {};
  const label = info.label || pkg;
  const avatar = el('span', 'kl-app-icon' + (info.icon ? ' kl-app-icon-img' : ''));
  if (info.icon) {
    const img = el('img', 'kl-app-pic');
    img.src = 'data:image/webp;base64,' + info.icon;
    img.alt = '';
    img.loading = 'lazy';
    avatar.appendChild(img);
  } else {
    avatar.textContent = label.slice(0, 1).toUpperCase();
  }

  const names = el('div', 'kl-pkg-names');
  names.appendChild(el('span', 'kl-pkg-name', label));
  /* 显示名和包名不同时把包名保留成副标题，方便核实到底动了哪个包。 */
  if (label !== pkg) names.appendChild(el('span', 'kl-pkg-id', pkg));

  head.appendChild(avatar);
  head.appendChild(names);
  main.appendChild(head);
  main.appendChild(badgeFor(pkg, opts.selected, opts.denied, opts.systemSet));
  r.appendChild(main);
  const actions = el('div', 'kl-pkg-actions');
  /* 排除优先：已排除时只留「取消排除」，否则「加入」勾了也不生效。 */
  if (!opts.denied) {
    const b = el('button', 'kl-btn kl-btn-' + (opts.selected ? 'text' : 'tonal') + ' kl-btn-compact');
    b.type = 'button';
    b.appendChild(icon(opts.selected ? 'close' : 'add'));
    b.appendChild(el('span', null, opts.selected ? '移出' : '加入'));
    b.addEventListener('click', () => opts.onToggle(pkg, !opts.selected));
    actions.appendChild(b);
  }
  actions.appendChild(iconBtn(opts.denied ? 'refresh' : 'bad', {
    label: opts.denied ? '取消排除 ' + pkg : '排除 ' + pkg,
    title: opts.denied ? '取消排除：恢复默认（未选则走真 TEE）' : '排除：强制走真 TEE，且不会被自动同步加回',
    variant: opts.denied ? 'tonal' : 'text',
    onClick: () => opts.onDeny(pkg, !opts.denied),
  }));
  r.appendChild(actions);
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

async function setDeny(pkg, on, ctx) {
  const r = await write('deny-apps', { _: [on ? 'add' : 'del', pkg] });
  if (!r.ok) {
    toast((on ? '排除失败：' : '取消排除失败：') + r.error, 'bad');
    return;
  }
  toast(on ? '已排除 ' + pkg + '：强制走真 TEE' : '已取消排除 ' + pkg, on ? 'warn' : 'ok');
  ctx.refresh();
}

async function setAutosync(on, ctx) {
  const r = await write('autosync', { mode: on ? 'on' : 'off' });
  if (!r.ok) {
    toast('切换失败：' + r.error, 'bad');
    return false;
  }
  toast(on ? '已开启自动同步' : '已关闭自动同步', 'ok');
  ctx.refresh();
}

/**
 * 批量操作：一次把当前页签（含搜索过滤）里的包交给 core。
 * core 的 restore-apps / remove-apps / deny-apps 都吃逗号分隔的位置参数，
 * 所以这里只拼一个列表，不逐条往返。
 */
async function bulk(pkgs, action, ctx) {
  if (!pkgs.length) {
    toast('当前列表没有可操作的包', 'warn');
    return;
  }
  const r = action === 'add' ? await write('restore-apps', { _: pkgs })
    : action === 'remove' ? await write('remove-apps', { _: pkgs })
      : action === 'deny' ? await write('deny-apps', { _: ['add', ...pkgs] })
        : await write('deny-apps', { _: ['del', ...pkgs] });
  if (!r.ok) {
    toast('批量操作失败：' + r.error, 'bad');
    return;
  }
  const label = action === 'add' ? '加入' : action === 'remove' ? '移出' : action === 'deny' ? '排除' : '取消排除';
  toast('已' + label + ' ' + pkgs.length + ' 个应用', 'ok');
  ctx.refresh();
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
  const denied = new Set(targets.deny || []);
  const systemSet = new Set((appsSystem.data && appsSystem.data.packages) || []);

  /* 显示名与图标：core 用 app_process 跑 klapps.dex，问 PackageManager 要 label 与 64px WebP。
     先按包名把列表画出来，拿到结果后只重画列表，不整页刷新。 */
  const meta = new Map();
  const metaPkgs = [...new Set([
    ...((appsThird.data && appsThird.data.packages) || []),
    ...systemSet,
    ...denied,
  ])].slice(0, 400);
  if (metaPkgs.length) {
    load('app-meta', { pkgs: metaPkgs.join(',') }).then((r) => {
      const found = r.data && r.data.apps;
      if (!Array.isArray(found) || !found.length) return;
      for (const a of found) meta.set(a.pkg, a);
      renderList();
    });
  }

  const page = el('div', 'kl-page');
  page.appendChild(pageHead('', '选中的应用走模块内软件 KeyMint；排除的应用强制走真 TEE'));

  page.appendChild(switchRow('自动同步', targets.autosync, (next) => setAutosync(next, ctx), '新安装的应用自动加入名单（排除的除外）'));

  const tabs = el('div', 'kl-tabs');
  for (const f of FILTERS) {
    const b = el('button', 'kl-tab' + (view.tab === f.id ? ' active' : ''));
    b.type = 'button';
    const n = f.id === 'selected'
      ? selected.size
      : f.id === 'deny'
        ? denied.size
        : f.id === 'system'
          ? systemSet.size
          : ((appsThird.data && appsThird.data.packages) || []).length;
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
    if (view.tab === 'deny') return [...denied];
    const src = view.tab === 'system' ? appsSystem.data : appsThird.data;
    if (!src) return [];
    return src.packages || [];
  }

  /* 已选在最上，其次普通应用，被排除的沉到最底（仍留在列表里，方便取消）。 */
  function rank(pkg) {
    if (selected.has(pkg)) return 0;
    return denied.has(pkg) ? 2 : 1;
  }

  function renderList() {
    listHost.textContent = '';
    const q = view.q.trim().toLowerCase();
    let list = currentPackages();
    if (q) {
      list = list.filter((p) => {
        const label = (meta.get(p) || {}).label || '';
        return p.toLowerCase().includes(q) || label.toLowerCase().includes(q);
      });
    }
    if (!list.length) {
      listHost.appendChild(empty(
        q ? '没有匹配的包名' : view.tab === 'deny' ? '还没有排除任何应用' : '读不到应用列表',
        view.tab === 'deny' ? '在应用行末尾点「排除」' : '',
      ));
      return;
    }
    list = [...list].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    /* 批量操作只作用于「当前页签 + 当前搜索词」看到的这批包。 */
    const bar = el('div', 'kl-bulk');
    if (view.tab === 'deny') {
      bar.appendChild(btn('全部取消排除 ' + list.length, {
        variant: 'tonal', onClick: () => bulk([...list], 'undeny', ctx),
      }));
    } else {
      const toAdd = list.filter((p) => !selected.has(p) && !denied.has(p));
      const toRemove = list.filter((p) => selected.has(p));
      bar.appendChild(btn('全选' + (toAdd.length ? ' ' + toAdd.length : ''), {
        variant: 'tonal', onClick: () => bulk(toAdd, 'add', ctx),
      }));
      bar.appendChild(btn('全不选' + (toRemove.length ? ' ' + toRemove.length : ''), {
        variant: 'tonal', onClick: () => bulk(toRemove, 'remove', ctx),
      }));
    }
    listHost.appendChild(bar);

    /* 每个包是一块独立的窄缝板块（2px 缝、首末块外角 28、中间块 8），
       不再塞进一张大卡再用 1px 分隔线切开。 */
    const cardBox = el('div', 'kl-pkg-list');
    for (const pkg of list) {
      cardBox.appendChild(pkgRow(pkg, {
        selected: selected.has(pkg),
        denied: denied.has(pkg),
        systemSet,
        info: meta.get(pkg),
        onToggle: (p, on) => toggle(p, on, ctx),
        onDeny: (p, on) => setDeny(p, on, ctx),
      }));
    }
    listHost.appendChild(cardBox);
  }

  renderList();
  return page;
}
