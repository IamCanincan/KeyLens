/* 按应用绑定 keybox：从「keybox 与出证」进的三级页。
 * 列表直接复用目标名单那套板块行——图标 + 显示名 + 包名双行、分第三方/系统两档、
 * 支持搜索；右侧的动作按「已绑定 / 未绑定」切换。
 */

import { load, write } from '../api.js';
import { el, btn, chip, toast, field, empty } from '../ui.js';

const VIEWS = [
  { id: 'user', label: '第三方' },
  { id: 'system', label: '系统' },
];

const META_LIMIT = 400;

/* 显示名与图标一次问全量（app_process 启动一次约 1 秒，分批反而更慢）。 */
async function ensureMeta(pkgs, iconPkgs, onPartial) {
  const want = [...new Set(pkgs)].slice(0, META_LIMIT);
  if (!want.length) return new Map();
  const out = new Map();
  const absorb = (r) => {
    for (const a of (r.data && r.data.apps) || []) out.set(a.pkg, Object.assign(out.get(a.pkg) || {}, a));
    if (onPartial) onPartial(out);
  };
  /* ???????icons=0???????????????? 7.5s / 1.6MB? */
  absorb(await load('app-meta', { pkgs: want.join(','), icons: '0' }));
  const icons = [...new Set(iconPkgs || [])].slice(0, META_LIMIT);
  if (icons.length) {
    try {
      absorb(await load('app-meta', { pkgs: icons.join(',') }));
    } catch (_) {
      /* ?????????????????? */
    }
  }
  return out;
}

export async function render(ctx) {
  const [pool, binds, allApps] = await Promise.all([
    load('keybox-pool', {}, { noCache: true }),
    load('keybox-bind-list', {}, { noCache: true }),
    /* 一次拿全量：apps mode=all 只读 packages.list，两档在本地分，省掉一次 app_process。 */
    load('apps', { mode: 'all' }),
  ]);
  if (!pool.data) return el('p', 'kl-hint', '读不到 keybox 池：' + pool.error);

  const entries = pool.data.entries || [];
  const names = entries.map((e) => e.name).filter(Boolean);
  const bindOf = new Map();
  for (const b of (binds.data && binds.data.binds) || []) bindOf.set(String(b.uid), b.name);

  const allRows = (allApps.data && allApps.data.rows) || [];
  const thirdRows = allRows.filter((r) => !r.system);
  const systemRows = allRows.filter((r) => r.system);

  const state = {
    view: 'user',
    q: '',
    box: ((entries.find((e) => e.active) || {}).name) || names[0] || '',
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
  page.appendChild(search);

  const listBox = el('div', 'kl-pkg-list');
  page.appendChild(listBox);

  /* 行结构与目标名单完全一致：图标 + 名字/包名双行（.kl-pkg-main 撑开）+ 右侧动作。
     动作落在最右是因为中间那段 flex:1 —— 少了这层，按钮会贴着文字停在中途。 */
  function rowFor(item) {
    const bound = bindOf.get(String(item.uid));
    const row = el('div', 'kl-pkg' + (bound ? ' kl-pkg-on' : ''));
    row.dataset.pkg = item.pkg;

    const main = el('div', 'kl-pkg-main');
    const head = el('div', 'kl-pkg-head');

    const iconBox = el('span', 'kl-app-icon');
    iconBox.textContent = item.pkg.slice(0, 1).toUpperCase();
    const names = el('div', 'kl-pkg-names');
    names.appendChild(el('span', 'kl-pkg-name', item.pkg));
    if (bound) names.appendChild(el('span', 'kl-pkg-id', '已绑定 ' + bound));

    head.appendChild(iconBox);
    head.appendChild(names);
    main.appendChild(head);
    row.appendChild(main);

    const acts = el('div', 'kl-pkg-actions');
    if (bound) {
      acts.appendChild(btn('解除', {
        variant: 'text',
        onClick: async () => {
          const r = await write('keybox-bind', { uid: String(item.uid) });
          if (!r.ok) {
            toast('解除失败：' + r.error, 'bad');
            return;
          }
          bindOf.delete(String(item.uid));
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
          const r = await write('keybox-bind', { uid: String(item.uid), name: state.box });
          if (!r.ok) {
            toast('绑定失败：' + r.error, 'bad');
            return;
          }
          bindOf.set(String(item.uid), state.box);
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
  function fillRow(row, item) {
    const meta = state.meta.get(item.pkg);
    if (!meta) return;
    const bound = bindOf.get(String(item.uid));
    const label = meta.label || item.pkg;

    const avatar = row.querySelector('.kl-app-icon');
    if (avatar && !avatar.querySelector('img')) {
      avatar.textContent = '';
      avatar.classList.toggle('kl-app-icon-img', !!meta.icon);
      if (meta.icon) {
        const img = el('img', 'kl-app-pic');
        img.alt = '';
        img.decoding = 'async';
        img.loading = 'lazy';
        img.width = 38;
        img.height = 38;
        img.src = 'data:image/webp;base64,' + meta.icon;
        avatar.appendChild(img);
      } else {
        avatar.textContent = label.slice(0, 1).toUpperCase();
      }
    }

    const name = row.querySelector('.kl-pkg-name');
    if (name && name.textContent !== label) name.textContent = label;
    const names = row.querySelector('.kl-pkg-names');
    if (!names) return;
    const parts = [];
    if (label !== item.pkg) parts.push(item.pkg);
    if (bound) parts.push('已绑定 ' + bound);
    const want = parts.join(' · ');
    const id = names.querySelector('.kl-pkg-id');
    if (want && (!id || id.textContent !== want)) {
      if (id) id.textContent = want;
      else names.appendChild(el('span', 'kl-pkg-id', want));
    } else if (!want && id) {
      id.remove();
    }
  }

  function paint() {
    if (!names.length) {
      listBox.replaceChildren(empty('池里还没有 keybox'));
      return;
    }
    const q = state.q;
    const list = rowsFor(state.view)
      .filter((it) => !q || it.pkg.toLowerCase().includes(q)
        || String((state.meta.get(it.pkg) || {}).label || '').toLowerCase().includes(q))
      .sort((a, b) => {
        const ba = bindOf.has(String(a.uid)) ? 0 : 1;
        const bb = bindOf.has(String(b.uid)) ? 0 : 1;
        return ba - bb || a.pkg.localeCompare(b.pkg);
      });
    if (!list.length) {
      listBox.replaceChildren(empty(state.q ? '没有匹配的应用' : '这一档没有应用'));
      return;
    }
    listBox.textContent = '';
    for (const item of list) {
      const row = rowFor(item);
      fillRow(row, item);
      listBox.appendChild(row);
    }
  }

  paint();

  /* 显示名与图标后到：只把到手的这几行原地补上，不整表重画。 */
  const refill = (meta) => {
    if (!meta || !meta.size) return;
    state.meta = meta;
    for (const row of listBox.querySelectorAll('.kl-pkg')) {
      const pkg = row.dataset.pkg;
      const item = (rowsFor(state.view).find((r) => r.pkg === pkg)) || { pkg, uid: '' };
      fillRow(row, item);
    }
  };
  /* ??????????????????????????? */
  const here = rowsFor('user').map((r) => r.pkg);
  ensureMeta(here, here, refill).catch(() => {});
  setTimeout(() => ensureMeta(rowsFor('system').map((r) => r.pkg), [], refill).catch(() => {}), 800);

  return page;
}
