/* 名单：谁能走软件 TA。
 * 三档页签：第三方 / 系统 / 排除。前两档里已选的排在最前、被排除的沉到最底；
 * 「排除」档只列被排除的应用，方便集中取消。勾选立刻生效。
 */

import { load, write } from '../api.js';
import { nativeInfo } from '../native.js';
import { el, field, btn, icon, iconBtn, toast, empty, errorBox, debounce, pageHead, switchRow } from '../ui.js';

const FILTERS = [
  { id: 'third', label: '第三方', cmd: 'apps', args: { mode: 'user' } },
  { id: 'system', label: '系统', cmd: 'apps', args: { mode: 'system' } },
  { id: 'deny', label: '排除', cmd: null, args: {} },
];

const view = { tab: 'third', q: '' };

/* 名单页的加载顺序（真机实测：apps 26ms、app-meta 冷 ~1.2s / 热 ~0.6s）：
   1) 只用一条 apps all 拿全部包名（core 读 /data/system/packages.list，不起 pm），
      列表先用包名画出来 —— 首屏只花几十毫秒；
   2) 显示名与图标再走一次 app-meta（图标 144px，44dp 头像在 dpr2 上不再糊），
      回来以后原地换掉，不阻塞首屏。 */
const metaCache = new Map();
let metaRows = new Map();
let metaState = 'idle';
const metaBusy = new Set();
let paintPending = false;

/* 名字与图标这一次会话里只问一次，另外落一份 localStorage：
   下次进列表（或重开 WebUI）先按缓存把行贴满，后台再补一次最新的。
   app-meta 的冷启动要 1 秒上下（app_process + PackageManager），缓存能吃掉这段。 */
const META_STORE = 'kl.appmeta.v1';
const META_TTL = 30 * 24 * 3600 * 1000;

function metaSig(pkgs) {
  /* 用整张清单的哈希当签名：只取首尾包名的话，中间装/卸应用不会让缓存失效。 */
  let h = 2166136261;
  for (const p of pkgs) for (let i = 0; i < p.length; i++) h = ((h ^ p.charCodeAt(i)) * 16777619) >>> 0;
  return pkgs.length + ':' + h.toString(36);
}

function readMetaStore(sig) {
  try {
    const raw = globalThis.localStorage && localStorage.getItem(META_STORE);
    if (!raw) return null;
    const box = JSON.parse(raw);
    if (!box || box.sig !== sig || !Array.isArray(box.apps)) return null;
    return box;
  } catch (e) {
    return null;
  }
}

function writeMetaStore(sig, apps) {
  try {
    if (!globalThis.localStorage) return;
    localStorage.setItem(META_STORE, JSON.stringify({ sig, at: Date.now(), apps }));
  } catch (e) {
    /* 配额或隐私模式：缓存只是加速，失败不影响功能。 */
  }
}

function schedulePaint() {
  if (paintPending) return;
  paintPending = true;
  const raf = globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
  const step = () => {
    /* 一帧只贴 24 行：一次把 133 行 + 133 张图塞进同一帧会顶出 100ms 的卡顿。 */
    let n = 0;
    for (const [pkg, row] of metaRows) {
      fillRow(row, pkg);
      metaRows.delete(pkg);
      if (++n >= 24) break;
    }
    if (metaRows.size) {
      raf(step);
      return;
    }
    paintPending = false;
  };
  raf(step);
}

function loadMeta(pkgs, withIcons) {
  const want = [...new Set(pkgs)].filter(Boolean).slice(0, 400);
  if (!want.length) return Promise.resolve();
  const sig = metaSig(want) + (withIcons ? ':i' : ':l');
  if (metaBusy.has(sig)) return Promise.resolve();
  /* 内存里已经有这一批就先用着，剩下交给下面那次 app-meta。 */
  const base = metaSig(want);
  const box = readMetaStore(base);
  if (box) {
    for (const a of box.apps) metaCache.set(a.pkg, Object.assign(metaCache.get(a.pkg) || {}, a));
    schedulePaint();
    if (Date.now() - (box.at || 0) < META_TTL && (!withIcons || box.icons)) return Promise.resolve();
  }
  metaBusy.add(sig);
  const params = { pkgs: want.join(',') };
  if (!withIcons) params.icons = '0';
  return load('app-meta', params, { noCache: true })
    .then((r) => {
      const apps = (r && r.data && r.data.apps) || [];
      for (const a of apps) metaCache.set(a.pkg, Object.assign(metaCache.get(a.pkg) || {}, a));
      /* 写 localStorage 是一次 400KB 级的 JSON.stringify + 同步写，挪到空闲再做，
         别和这批行的首帧抢时间。 */
      const snapshot = want.map((pkg) => metaCache.get(pkg)).filter(Boolean);
      setTimeout(() => writeMetaStore(base, snapshot, withIcons), 1200);
      schedulePaint();
    })
    .catch(() => {
          })
    .then(() => {
      metaBusy.delete(sig);
    });
}

function fillRow(row, pkg) {
  const info = metaCache.get(pkg);
  if (!info) return;
  const label = info.label || pkg;
  const avatar = row.querySelector('.kl-app-icon');
  const names = row.querySelector('.kl-pkg-names');
  if (avatar && !avatar.querySelector('img')) {
    avatar.textContent = '';
    avatar.classList.toggle('kl-app-icon-img', !!info.icon);
    if (info.icon) {
      const img = el('img', 'kl-app-pic');
      img.alt = '';
      /* 异步解码 + 固定尺寸：图标在滚动中插入时不再触发同步解码和重排。 */
      img.decoding = 'async';
      img.loading = 'lazy';
      img.width = 38;
      img.height = 38;
      img.src = 'data:image/webp;base64,' + info.icon;
      avatar.appendChild(img);
    } else {
      avatar.textContent = label.slice(0, 1).toUpperCase();
    }
  }
  if (names) {
    const name = names.querySelector('.kl-pkg-name');
    const id = names.querySelector('.kl-pkg-id');
    if (name && name.textContent !== label) name.textContent = label;
    if (label !== pkg && !id) names.appendChild(el('span', 'kl-pkg-id', pkg));
    else if (label === pkg && id) id.remove();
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

/**
 * 反选：该加的一批加进来，该减的一批移出去。
 * 两批互不相交（被排除的包两边都不算），所以各发一次批量命令就够，不必逐条往返。
 */
async function invert(add, remove, ctx) {
  if (!add.length && !remove.length) {
    toast('当前列表没有可反选的包', 'warn');
    return;
  }
  if (add.length) {
    const r = await write('restore-apps', { _: add });
    if (!r.ok) {
      toast('反选失败：' + r.error, 'bad');
      return;
    }
  }
  if (remove.length) {
    const r = await write('remove-apps', { _: remove });
    if (!r.ok) {
      toast('反选失败：' + r.error, 'bad');
      return;
    }
  }
  toast('反选完成：加入 ' + add.length + '、移出 ' + remove.length, 'ok');
  ctx.refresh();
}

export async function render(ctx) {
  /* 一条 apps all 就够：core 那条路读 /data/system/packages.list（进程内缓存），
     不再为「第三方 / 系统」各起一次 pm。 */
  const [tg, appsAll] = await Promise.all([
    load('targets'),
    load('apps', { mode: 'all' }),
  ]);
  if (!tg.data) return errorBox('读不到名单：' + tg.error, ctx.refresh);

  const targets = tg.data;
  const selected = new Set(targets.packages || []);
  const denied = new Set(targets.deny || []);
  const allRows = (appsAll.data && appsAll.data.rows) || [];
  const systemSet = new Set(allRows.filter((r) => r.system).map((r) => r.pkg));
  const thirdList = allRows.filter((r) => !r.system).map((r) => r.pkg);

  /* 列表先画出来。显示名能走管理器原生桥就先贴（同步、几乎零代价），
     拿不到的包仍显示包名；图标随后由 app-meta 补（见文件头）。 */
  const nat = nativeInfo(allRows.map((r) => r.pkg));
  for (const [pkg, info] of nat) {
    if (info.label) metaCache.set(pkg, Object.assign(metaCache.get(pkg) || {}, { label: info.label }));
  }
  metaRows = new Map();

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
        : thirdList.length;
    b.appendChild(el('span', null, f.label));
    b.appendChild(el('span', 'kl-tab-count', String(n)));
    /* 切页签只换本地列表：数据早就在内存里，没必要再回 core 取一遍。 */
    b.addEventListener('click', () => {
      view.tab = f.id;
      for (const [id, btn] of tabBtns) btn.classList.toggle('active', id === f.id);
            /* 系统档先只拿名字（231 张图标要再多一次 app_process 冷启动），
         等这一屏画出来再补图标：看到的只是头像一个个出现，不是整页发呆。 */
      if (f.id === 'system') {
        setTimeout(() => loadMeta([...systemSet], true), 350);
      }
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

  /* 一次铺完：分批追加会让 WebView 在滑行中重排，正是「一顿一顿」的来源。
     行本身带 content-visibility:auto，视口外的行不参与布局与绘制。 */

  function currentPackages() {
    if (view.tab === 'deny') return [...denied];
    if (view.tab === 'system') return [...systemSet];
    return thirdList;
  }

  /* 已选在最上，其次普通应用，被排除的沉到最底（仍留在列表里，方便取消）。 */
  function rank(pkg) {
    if (selected.has(pkg)) return 0;
    return denied.has(pkg) ? 2 : 1;
  }

  /* 把 list[from..to) 画成行追加到 box：首屏与「再看 N 个」共用这一段。 */
  function paintRange(box, list, from, to) {
    for (const pkg of list.slice(from, to)) {
      const row = pkgRow(pkg, {
        selected: selected.has(pkg),
        denied: denied.has(pkg),
        onToggle: (p, on) => toggle(p, on, ctx),
        onDeny: (p, on) => setDeny(p, on, ctx),
      });
      metaRows.set(pkg, row);
      if (metaCache.has(pkg)) fillRow(row, pkg);
      box.appendChild(row);
    }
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
    /* 三个（排除档一个）动作常在，没活可做时置灰——
       和「绑定应用」页同样的规则，避免同一套界面里有的藏有的不藏。 */
    if (view.tab === 'deny') {
      const undo = btn('全部取消排除 ' + list.length, {
        variant: 'tonal', onClick: () => bulk([...list], 'undeny', ctx),
      });
      if (!list.length) undo.disabled = true;
      bar.appendChild(undo);
    } else {
      const toAdd = list.filter((p) => !selected.has(p) && !denied.has(p));
      const toRemove = list.filter((p) => selected.has(p));
      const spec = [
        ['全选 ' + toAdd.length, toAdd.length, () => bulk(toAdd, 'add', ctx)],
        ['全不选 ' + toRemove.length, toRemove.length, () => bulk(toRemove, 'remove', ctx)],
        /* 反选 = 把「没选中的选上、选中的取消」，只算当前页签 + 搜索词看得到的这批。 */
        ['反选 ' + (toAdd.length + toRemove.length), toAdd.length + toRemove.length,
          () => invert(toAdd, toRemove, ctx)],
      ];
      for (const [label, n, run] of spec) {
        const elBtn = btn(label, { variant: 'tonal', onClick: run });
        if (!n) elBtn.disabled = true;
        bar.appendChild(elBtn);
      }
    }
    listHost.appendChild(bar);

    /* 每个包是一块独立的窄缝板块（2px 缝、首末块外角 28、中间块 8），
       不再塞进一张大卡再用 1px 分隔线切开。 */
    const cardBox = el('div', 'kl-pkg-list');
    paintRange(cardBox, list, 0, list.length);
    listHost.appendChild(cardBox);
  }

  renderList();
  /* 当前页签一次问全（名字 + 图标）：两次调用要多付一次 app_process 冷启动（约 2s）， */
  /* 实测「名字 1.9s + 图标 4.1s」比「一次全要 4.1s」更慢；系统页签等切过去再要名字。 */
  loadMeta([...new Set([...thirdList, ...denied])], true);
  return page;
}
