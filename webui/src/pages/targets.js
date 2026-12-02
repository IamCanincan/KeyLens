/* 名单：谁能走软件 TA。
 * 三档页签：第三方 / 系统 / 排除。前两档里已选的排在最前、被排除的沉到最底；
 * 「排除」档只列被排除的应用，方便集中取消。勾选立刻生效。
 */

import { load, write } from '../api.js';
import { el, field, btn, icon, iconBtn, toast, empty, errorBox, debounce, pageHead, switchRow } from '../ui.js';

const FILTERS = [
  { id: 'third', label: '第三方', cmd: 'apps', args: { mode: 'user' } },
  { id: 'system', label: '系统', cmd: 'apps', args: { mode: 'system' } },
  { id: 'deny', label: '排除', cmd: null, args: {} },
];

const view = { tab: 'third', q: '' };

/* app-meta 每次都要起一个 app_process，实测冷启动 ~1 秒、361 个包和 24 个包一样是 ~1 秒：
   成本在进程启动，不在包数。所以一次问完、只问一次，然后分帧把结果贴回行里；
   拆成每批 40 个反而会连起十来个 app_process，把手机拖住十几秒。 */
const META_PAINT_CHUNK = 40;
const metaCache = new Map();
let metaRows = new Map();
let metaState = 'idle';
let metaPaint = null;

function paintMetaRows() {
  const rows = [...metaRows];
  let i = 0;
  const raf = globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 0));
  const step = () => {
    const end = Math.min(i + META_PAINT_CHUNK, rows.length);
    for (; i < end; i += 1) {
      const [pkg, row] = rows[i];
      if (metaCache.has(pkg)) fillRow(row, pkg);
    }
    if (i < rows.length) raf(step);
  };
  step();
}

function ensureMeta(pkgs) {
  if (metaState === 'loading' || metaState === 'done' || !pkgs.length) return;
  metaState = 'loading';
  load('app-meta', { pkgs: pkgs.slice(0, 400).join(',') }, { noCache: true })
    .then((r) => {
      const apps = r && r.data && r.data.apps;
      if (Array.isArray(apps)) for (const a of apps) metaCache.set(a.pkg, a);
      metaState = 'done';
    })
    .catch(() => {
      /* 失败就退回未加载，下次进页面（或手动刷新）再试，不在后台重试。 */
      metaState = 'idle';
    })
    .finally(() => {
      if (metaPaint) metaPaint();
    });
}

function fillRow(row, pkg) {
  const info = metaCache.get(pkg);
  if (!info) return;
  const label = info.label || pkg;
  const avatar = row.querySelector('.kl-app-icon');
  const names = row.querySelector('.kl-pkg-names');
  if (avatar) {
    avatar.textContent = '';
    avatar.classList.toggle('kl-app-icon-img', !!info.icon);
    if (info.icon) {
      const img = el('img', 'kl-app-pic');
      img.src = 'data:image/webp;base64,' + info.icon;
      img.alt = '';
      avatar.appendChild(img);
    } else {
      avatar.textContent = label.slice(0, 1).toUpperCase();
    }
  }
  if (names) {
    names.textContent = '';
    names.appendChild(el('span', 'kl-pkg-name', label));
    /* 显示名和包名不同时把包名保留成副标题，方便核实到底动了哪个包。 */
    if (label !== pkg) names.appendChild(el('span', 'kl-pkg-id', pkg));
  }
}

function pkgRow(pkg, opts) {
  const r = el('div', 'kl-pkg' + (opts.selected ? ' kl-pkg-on' : '') + (opts.denied ? ' kl-pkg-off' : ''));
  r.dataset.pkg = pkg;
  const main = el('div', 'kl-pkg-main');
  const head = el('div', 'kl-pkg-head');

  /* 图标与显示名由 app-meta 异步补；先画包名占位，数据到了原地换掉。 */
  const avatar = el('span', 'kl-app-icon');
  avatar.textContent = pkg.slice(0, 1).toUpperCase();
  const names = el('div', 'kl-pkg-names');
  names.appendChild(el('span', 'kl-pkg-name', pkg));

  head.appendChild(avatar);
  head.appendChild(names);
  main.appendChild(head);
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

  /* 显示名与图标由 app-meta 一次性补：列表先按包名画出来，回来以后分帧贴回。
     结果进 metaCache，同一次会话里切页签、重新渲染都不再重复要。 */
  metaRows = new Map();
  metaPaint = () => paintMetaRows();

  const page = el('div', 'kl-page');
  page.appendChild(pageHead('', '选中的应用走模块内软件 KeyMint；排除的应用强制走真 TEE'));

  page.appendChild(switchRow('自动同步', targets.autosync, (next) => setAutosync(next, ctx), '新安装的应用自动加入名单（排除的除外）'));

  const tabs = el('div', 'kl-tabs');
  const tabBtns = [];
  for (const f of FILTERS) {
    const b = el('button', 'kl-tab' + (view.tab === f.id ? ' active' : ''));
    b.type = 'button';
    const n = f.id === 'deny'
      ? denied.size
      : f.id === 'system'
        ? systemSet.size
        : ((appsThird.data && appsThird.data.packages) || []).length;
    b.appendChild(el('span', null, f.label));
    b.appendChild(el('span', 'kl-tab-count', String(n)));
    /* 切页签只换本地列表：数据早就在内存里，没必要再回 core 取一遍。 */
    b.addEventListener('click', () => {
      view.tab = f.id;
      for (const [id, btn] of tabBtns) btn.classList.toggle('active', id === f.id);
      renderList();
    });
    tabBtns.push([f.id, b]);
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
    metaRows = new Map();
    const q = view.q.trim().toLowerCase();
    let list = currentPackages();
    if (q) {
      list = list.filter((p) => {
        const label = (metaCache.get(p) || {}).label || '';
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
      const row = pkgRow(pkg, {
        selected: selected.has(pkg),
        denied: denied.has(pkg),
        onToggle: (p, on) => toggle(p, on, ctx),
        onDeny: (p, on) => setDeny(p, on, ctx),
      });
      metaRows.set(pkg, row);
      if (metaCache.has(pkg)) fillRow(row, pkg);
      cardBox.appendChild(row);
    }
    listHost.appendChild(cardBox);
  }

  renderList();
  /* 一次问全量（三档去重，最多 400 个），只问一次；回来以后分帧贴。 */
  ensureMeta([...new Set([
    ...((appsThird.data && appsThird.data.packages) || []),
    ...systemSet,
    ...denied,
  ])]);
  return page;
}
