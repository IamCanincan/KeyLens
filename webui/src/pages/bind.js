/* 按应用绑定 keybox：从「keybox 与出证」进的三级页。
 * 列表直接复用目标名单那套板块行——图标 + 显示名 + 包名双行、分第三方/系统两档、
 * 支持搜索；右侧的动作按「已绑定 / 未绑定」切换。
 */

import { load, write } from '../api.js';
import { el, btn, chip, toast, field, empty } from '../ui.js';
import { loadMeta as loadAppMeta, metaCache, fillRow as fillAppRow } from '../appmeta.js';

const VIEWS = [
  { id: 'user', label: '第三方' },
  { id: 'system', label: '系统' },
];

const META_LIMIT = 400;

export async function render(ctx) {
  /* 先把骨架挂上去，再去要数据。桥里每个命令都要起一次进程，
     串着等三个回来，用户看到的就是一片空白。 */
  const names = [];
  let allRows = [];
  let thirdRows = [];
  let systemRows = [];
  /* 两条绑定通道：pkg 精确到应用、uid 覆盖整组（老绑定）。查的时候包名优先。 */
  const bindOf = new Map();
  const uidBound = new Map();
  function boundOf(item) {
    return bindOf.get(item.pkg) || uidBound.get(String(item.uid)) || '';
  }


  const state = {
    view: 'user',
    q: '',
    box: '',
    meta: new Map(),
  };

  const rowsFor = (mode) => (mode === 'system' ? systemRows : thirdRows);

  const page = el('div', 'kl-page');
  page.appendChild(el('p', 'kl-page-sub',
    '给单个应用换一份箱子：它之后新生成的密钥用这份 keybox 签名，其他应用不受影响。已经在别处绑过的应用会直接显示出来。'));

  /* 选哪份箱子：文件名很长，竖排单选比横向滚动条好点。 */
  const boxCard = el('div', 'kl-bind-box');
  const choices = el('div', 'kl-box-choices');
  const paintChips = () => {
    choices.textContent = '';
    if (!names.length) {
      choices.appendChild(el('p', 'kl-hint', '池里还没有 keybox，先回去导入一份'));
      return;
    }
    for (const n of names) {
      const on = n === state.box;
      const c = el('button', 'kl-box-choice' + (on ? ' kl-box-choice-on' : ''));
      c.type = 'button';
      c.setAttribute('aria-pressed', String(on));
      c.appendChild(el('span', 'kl-box-name', n));
      if (on) c.appendChild(chip('已选', 'ok'));
      c.addEventListener('click', () => {
        state.box = n;
        paintChips();
      });
      choices.appendChild(c);
    }
  };
  paintChips();
  boxCard.appendChild(el('span', 'kl-field-label', '用哪份 keybox 绑定'));
  boxCard.appendChild(choices);
  page.appendChild(boxCard);

  /* 分档 + 搜索 */
  const tabs = el('div', 'kl-tabs');
  const tabButtons = {};
  for (const v of VIEWS) {
    const b = el('button', 'kl-tab' + (v.id === state.view ? ' active' : ''), v.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      state.view = v.id;
      for (const [id, btnEl] of Object.entries(tabButtons)) btnEl.classList.toggle('active', id === state.view);
      paint();
    });
    tabButtons[v.id] = b;
    tabs.appendChild(b);
  }
  page.appendChild(tabs);

  const search = field({
    placeholder: '搜索应用名或包名',
    onInput: (e) => {
      state.q = e.target.value.trim().toLowerCase();
      paint();
    },
  });
  /* 搜索框和「目标名单」一样裹一层 .kl-search：那一层的下间距才是两页对齐的关键。 */
  page.appendChild(el('div', 'kl-search', search));

  /* 一句话说清粒度，省得「我只点了一个」变成本轮这种困惑。 */
  /* 批量条：和「目标名单」同一套语义——全选/全不选/反选都直接落到绑定表上，
     只作用于「当前页签 + 当前搜索词」看得到的这批应用。 */
  const bulkBar = el('div', 'kl-bulk');

  /* 宿主和卡片分开：批量条贴在宿主里、列表在它下面一块，
     间距由 .kl-bulk 的下边距统一给，和「目标名单」走同一条规则。 */
  const listHost = el('div', 'kl-pkg-list');
  const listBox = el('div', 'kl-pkg-list');
  page.appendChild(listHost);

  /* 单段包名（框架包 android、厂商私有包）过不了核心的包名校验，这类按 uid 绑：
     hook 查表时包名优先、uid 兜底，语义一样。 */
  /* 哪些行是靠 uid 兜底绑上的：框上要写清楚，否则看不出它连带了整个 uid。 */
  const uidMode = new Set();

  async function bindWrite(item, name) {
    /* 完全没有点号的包名（框架包 android 一类）核心一定不收，直接走 uid，
       省掉一次必然失败的写；其余情况仍以核心的报错为准再兜底。 */
    const noPkg = !/\./.test(item.pkg);
    if (noPkg) {
      const r = await write('keybox-bind', name ? { uid: item.uid, name } : { uid: item.uid });
      if (r.ok) {
        r.uidFallback = true;
        if (name) uidMode.add(item.pkg);
        else uidMode.delete(item.pkg);
        if (name) toast(item.pkg + ' 没有可用的包名，按 uid ' + item.uid + ' 绑（这个 uid 下的进程共用一份）', 'warn');
      }
      return r;
    }
    let r = await write('keybox-bind', name ? { pkg: item.pkg, name } : { pkg: item.pkg });
    if (!r.ok && /包名不合法|不是合法的包名/.test(String(r.error || ''))) {
      r = await write('keybox-bind', name ? { uid: item.uid, name } : { uid: item.uid });
      if (r.ok) {
        r.uidFallback = true;
        if (name) uidMode.add(item.pkg);
        else uidMode.delete(item.pkg);
        if (name) toast(item.pkg + ' 没有可用的包名，按 uid ' + item.uid + ' 绑（这个 uid 下的进程共用一份）', 'warn');
      }
    }
    return r;
  }

  /* 一批绑定要逐个 uid 写（核心只有单条 keybox-bind），串行跑，跑完再重画。 */
  async function bulkAll(jobs, mode, label) {
    if (!jobs.length) return;
    /* 这三个按钮是「立刻执行」不是「勾选」：一次动好几行时先说一声，别让人以为点错了。 */
    if (jobs.length > 3) {
      const verb = mode === 'bind' ? '绑定' : mode === 'unbind' ? '解除' : '反转';
      if (!window.confirm('要对 ' + jobs.length + ' 个应用执行「' + verb + '」吗？')) return;
    }
    if (mode !== 'unbind' && !state.box) { toast('先选一份 keybox', 'bad'); return; }
    for (const b of bulkBar.querySelectorAll('button')) b.disabled = true;
    let ok = 0;
    let bad = 0;
    for (const it of jobs) {
      const nowBound = !!boundOf(it);
      const bind = mode === 'bind' ? true : mode === 'unbind' ? false : !nowBound;
      const r = await bindWrite(it, bind ? state.box : '');
      if (r.ok) {
        ok += 1;
        if (bind) {
          if (r.uidFallback) uidBound.set(String(it.uid), state.box);
          else bindOf.set(it.pkg, state.box);
        } else {
          bindOf.delete(it.pkg);
          uidBound.delete(String(it.uid));
        }
      } else {
        bad += 1;
      }
    }
    toast(label + '：成功 ' + ok + (bad ? '，失败 ' + bad : ''), bad ? 'warn' : 'ok');
    paint();
  }

  /* 行结构与目标名单完全一致：图标 + 名字/包名双行（.kl-pkg-main 撑开）+ 右侧动作。
     动作落在最右是因为中间那段 flex:1 —— 少了这层，按钮会贴着文字停在中途。 */
  function rowFor(item) {
    const bound = boundOf(item);
    const row = el('div', 'kl-pkg' + (bound ? ' kl-pkg-on' : ''));
    row.dataset.pkg = item.pkg;

    const main = el('div', 'kl-pkg-main');
    const head = el('div', 'kl-pkg-head');

    const iconBox = el('span', 'kl-app-icon');
    iconBox.textContent = item.pkg.slice(0, 1).toUpperCase();
    const names = el('div', 'kl-pkg-names');
    names.appendChild(el('span', 'kl-pkg-name', item.pkg));
    if (bound) {
      const viaUid = uidMode.has(item.pkg) || (!bindOf.has(item.pkg) && uidBound.has(String(item.uid)));
      names.appendChild(el('span', 'kl-pkg-id', '已绑定 ' + bound + (viaUid ? ' · 按 uid' : '')));
    }

    head.appendChild(iconBox);
    head.appendChild(names);
    main.appendChild(head);
    row.appendChild(main);

    const acts = el('div', 'kl-pkg-actions');
    if (bound) {
      acts.appendChild(btn('解除', {
        variant: 'text',
        onClick: async () => {
          const r = await bindWrite(item, '');
          if (!r.ok) {
            toast('解除失败：' + r.error, 'bad');
            return;
          }
          bindOf.delete(item.pkg);
          uidBound.delete(String(item.uid));
          toast('已解除 ' + item.pkg, 'ok');
          paint();
        },
      }));
    } else {
      acts.appendChild(btn('绑定', {
        variant: 'tonal',
        onClick: async () => {
          if (!state.box) {
            toast('先选一份 keybox', 'bad');
            return;
          }
          const r = await bindWrite(item, state.box);
          if (!r.ok) {
            toast('绑定失败：' + r.error, 'bad');
            return;
          }
          if (r.uidFallback) uidBound.set(String(item.uid), state.box);
          else bindOf.set(item.pkg, state.box);
          toast('已把 ' + item.pkg + ' 绑到 ' + state.box, 'ok');
          paint();
        },
      }));
    }
    row.appendChild(acts);
    return row;
  }

  /* 显示名与图标后到：原地换掉行里的文字与头像，不整表重画（重画会丢滚动位置、
     也多一次 300 行的重排）。 */
  /* 名字/包名/图标走共享的那套（与目标名单同款），附加「已绑定 X」小字。 */
  function fillRow(row, item) {
    const bound = boundOf(item);
    const viaUid = !!bound
      && (uidMode.has(item.pkg) || (!bindOf.has(item.pkg) && uidBound.has(String(item.uid))));
    fillAppRow(row, item.pkg, bound ? '已绑定 ' + bound + (viaUid ? ' · 按 uid' : '') : '');
  }

  function paint() {
    if (!names.length) {
      listHost.textContent = '';
      listHost.appendChild(empty('池里还没有 keybox'));
      return;
    }
    const q = state.q;
    const list = rowsFor(state.view)
      .filter((it) => !q || it.pkg.toLowerCase().includes(q)
        || String((state.meta.get(it.pkg) || {}).label || '').toLowerCase().includes(q))
      .sort((a, b) => {
        const ba = boundOf(a) ? 0 : 1;
        const bb = boundOf(b) ? 0 : 1;
        return ba - bb || a.pkg.localeCompare(b.pkg);
      });
    if (!list.length) {
      listHost.textContent = '';
      listHost.appendChild(empty(state.q ? '没有匹配的应用' : '这一档没有应用'));
      return;
    }
    /* 批量条只统计当前看到的这批：未绑定的可以一次绑上，已绑定的可以一次解除。 */
    bulkBar.textContent = '';
    const toBind = list.filter((it) => !boundOf(it));
    const toUnbind = list.filter((it) => !!boundOf(it));
    /* 三个动作一直在，没活可做时置灰——否则一片全是未绑定时只剩「全选」，
       看起来像少了两个按钮。 */
    const spec = [
      ['全部绑定 ' + toBind.length, toBind.length, () => bulkAll(toBind, 'bind', '已绑定 ' + toBind.length + ' 个')],
      ['全部解除 ' + toUnbind.length, toUnbind.length, () => bulkAll(toUnbind, 'unbind', '已解除 ' + toUnbind.length + ' 个')],
      ['反转 ' + (toBind.length + toUnbind.length), toBind.length + toUnbind.length,
        () => bulkAll([...toBind, ...toUnbind], 'flip', '已反转')],
    ];
    for (const [label, n, run] of spec) {
      const elBtn = btn(label, { variant: 'tonal', onClick: run });
      if (!n) elBtn.disabled = true;
      bulkBar.appendChild(elBtn);
    }

    listHost.textContent = '';
    listHost.appendChild(bulkBar);
    listHost.appendChild(listBox);
    listBox.textContent = '';
    for (const item of list) {
      const row = rowFor(item);
      fillRow(row, item);
      listBox.appendChild(row);
    }
  }

  listHost.appendChild(empty('正在读取应用与绑定表…'));

  const refill = (meta) => {
    state.meta = meta || metaCache;
    for (const row of listBox.querySelectorAll('.kl-pkg')) {
      const pkg = row.dataset.pkg;
      const item = rowsFor(state.view).find((r) => r.pkg === pkg) || { pkg, uid: '' };
      fillRow(row, item);
    }
  };
  /* 两档一起要：核心已经把 app-meta 落盘缓存（清单不变时 0.03s），
     所以系统应用也能有真图标，不用再拿首字顶着。 */
  /* 数据回来再填：页面已经在屏幕上，用户看得到骨架与「正在读取」。 */
  (async () => {
    const [pool, binds, allApps] = await Promise.all([
      load('keybox-pool', {}, { noCache: true }),
      load('keybox-bind-list', {}, { noCache: true }),
      load('apps', { mode: 'all' }),
    ]);
    if (!pool.data) {
      listHost.textContent = '';
      listHost.appendChild(empty('读不到 keybox 池：' + pool.error));
      return;
    }
    const entries = pool.data.entries || [];
    names.push(...entries.map((e) => e.name).filter(Boolean));
    state.box = ((entries.find((e) => e.active) || {}).name) || names[0] || '';
    for (const b of (binds.data && binds.data.binds) || []) {
      if (b.pkg) bindOf.set(b.pkg, b.name);
      else uidBound.set(String(b.uid), b.name);
    }
    allRows = (allApps.data && allApps.data.rows) || [];
    thirdRows = allRows.filter((r) => !r.system);
    systemRows = allRows.filter((r) => r.system);
    if (pool.error) toast('keybox 池读取失败：' + pool.error, 'warn');
    paintChips();
    paint();
    loadAppMeta(allRows.map((r) => r.pkg), { icons: true, onMeta: refill }).catch(() => {});
  })();

  return page;
}
