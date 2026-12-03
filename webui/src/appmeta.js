/* 应用行：显示名 + 包名 + 图标，几个页面共用同一套渲染与缓存。
 *
 * 名单页（targets）自己有一份更细的版本（分批贴回、按页签取数），这里给
 * 「绑定应用」「按应用覆盖」这类一次列几百行的选择页用：一次 app-meta
 * 问全量（app_process 启动一次约 1~2 秒，分批反而更慢），结果按清单签名
 * 缓存在 localStorage，二次进入 30ms 内出。
 */

import { el } from './ui.js';
import { load } from './api.js';
import { nativeInfo } from './native.js';

const STORE_KEY = 'kl.appmeta.v2';
const TTL = 6 * 3600 * 1000;
export const metaCache = new Map();

export function metaSig(pkgs) {
  const list = pkgs.slice().sort();
  if (!list.length) return '0';
  return list.length + ':' + list[0] + ':' + list[list.length - 1];
}

export function readCache(sig) {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const box = JSON.parse(raw);
    if (!box || box.sig !== sig || Date.now() - (box.at || 0) > TTL) return null;
    return box.apps || null;
  } catch (_) {
    return null;
  }
}

export function writeCache(sig, apps) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ sig, at: Date.now(), apps }));
  } catch (_) {
    /* 配额满了就算了，下次再拉 */
  }
}

/* 先吃缓存（同步），再后台补；`onMeta` 在两次都会拿到最新的 Map。 */
export async function loadMeta(pkgs, opts) {
  const want = [...new Set(pkgs)].filter(Boolean);
  if (!want.length) return new Map();
  const icons = !opts || opts.icons !== false;
  const sig = metaSig(want) + (icons ? ':i' : ':l');
  const absorb = (apps) => {
    for (const a of apps) metaCache.set(a.pkg, Object.assign(metaCache.get(a.pkg) || {}, a));
    if (opts && opts.onMeta) opts.onMeta(metaCache);
  };
  const hit = readCache(sig);
  if (hit) absorb(hit);
  /* 管理器内存里的包信息（显示名 / uid）先贴一遍：不用等 app_process 起来，
     一行代码的代价换来「进页面就有名字」。图标仍然只能走 app-meta。 */
  const nat = nativeInfo(want);
  if (nat.size) {
    const rows = [];
    for (const [pkg, info] of nat) rows.push({ pkg, label: info.label });
    absorb(rows);
  }
  const need = want.filter((p) => {
    const m = metaCache.get(p);
    return !m || (icons && !m.icon);
  });
  if (!need.length) return metaCache;
  const r = await load('app-meta', { pkgs: need.join(','), icons: icons ? '1' : '0' });
  const apps = (r.data && r.data.apps) || [];
  absorb(apps);
  if (apps.length) {
    const all = want.map((p) => metaCache.get(p)).filter(Boolean);
    writeCache(sig, all);
  }
  return metaCache;
}

/* 行骨架：图标位 + 双行（名字 / 包名），动作由调用方往 row 里塞。 */
export function pkgShell(pkg, cls, tag) {
  const row = el(tag || 'div', 'kl-pkg' + (cls ? ' ' + cls : ''));
  if (tag === 'button') row.type = 'button';
  row.dataset.pkg = pkg;
  const main = el('div', 'kl-pkg-main');
  const head = el('div', 'kl-pkg-head');
  const avatar = el('span', 'kl-app-icon', pkg.slice(0, 1).toUpperCase());
  const names = el('div', 'kl-pkg-names');
  names.appendChild(el('span', 'kl-pkg-name', pkg));
  head.appendChild(avatar);
  head.appendChild(names);
  main.appendChild(head);
  row.appendChild(main);
  return row;
}

/* 把 app-meta 拿到的东西原地贴到行上（不重建行，滚动位置不跳）。 */
export function fillRow(row, pkg, extra) {
  const info = metaCache.get(pkg) || {};
  const label = info.label || pkg;
  const avatar = row.querySelector('.kl-app-icon');
  if (avatar && !avatar.querySelector('img')) {
    avatar.textContent = '';
    avatar.classList.toggle('kl-app-icon-img', !!info.icon);
    if (info.icon) {
      const img = el('img', 'kl-app-pic');
      img.alt = '';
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
  const names = row.querySelector('.kl-pkg-names');
  if (!names) return;
  const name = names.querySelector('.kl-pkg-name');
  if (name && name.textContent !== label) name.textContent = label;
  const parts = [];
  if (label !== pkg) parts.push(pkg);
  if (extra) parts.push(extra);
  const want = parts.join(' · ');
  const id = names.querySelector('.kl-pkg-id');
  if (want && (!id || id.textContent !== want)) {
    if (id) id.textContent = want;
    else names.appendChild(el('span', 'kl-pkg-id', want));
  } else if (!want && id) {
    id.remove();
  }
}