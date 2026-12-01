/* 动态取色（Material You）：跟随系统壁纸配色。
 *
 * Android 12+ 把壁纸生成的颜色写进一个「fabricated overlay」（`com.android.systemui:dynamic`），
 * 核心的 `theme` 命令把它解析成角色色（`primary` / `surface-container-high` …）。
 * 这里把角色色直接铺成 `--md-sys-color-*`，并按系统的亮/暗两套各注入一份，
 * 同时兼容手动主题开关（`html[data-theme]` 优先级更高，手动选的赢）。
 *
 * 取不到（系统没开启动态取色 / 老版本 Android）就保持样式表里的固定粉，不做任何改动。
 */

import { load } from './api.js';

const KEY = 'kl-dynamic-color';
const STYLE_ID = 'kl-dynamic';

function store() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/** 默认开启；用户显式关掉后记住。 */
export function dynamicEnabled() {
  const s = store();
  const v = s ? s.getItem(KEY) : null;
  return v == null ? true : v === '1';
}

/** 主题铺满整个页面，和系统保持一致。 */
function varsOf(map) {
  const out = {};
  for (const [role, hex] of Object.entries(map || {})) {
    if (!/^#[0-9a-f]{6}$/i.test(String(hex))) continue;
    out['--md-sys-color-' + role] = hex;
  }
  const ov = map && map['outline-variant'];
  if (ov && /^#[0-9a-f]{6}$/i.test(ov)) {
    const n = parseInt(ov.slice(1), 16);
    const rgba = 'rgba(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ', 0.38)';
    out['--kl-pill-border'] = rgba;
    out['--kl-hairline'] = rgba;
  }
  return out;
}

function decls(vars) {
  return Object.entries(vars).map(([k, v]) => k + ':' + v + ';').join('');
}

function cssFor(data) {
  const light = varsOf(data.light);
  const dark = varsOf(data.dark);
  const blocks = [];
  if (Object.keys(light).length) blocks.push(':root{' + decls(light) + '}');
  if (Object.keys(dark).length) {
    blocks.push('@media (prefers-color-scheme: dark){:root{' + decls(dark) + '}}');
  }
  if (Object.keys(light).length) blocks.push('html[data-theme="light"]{' + decls(light) + '}');
  if (Object.keys(dark).length) blocks.push('html[data-theme="dark"]{' + decls(dark) + '}');
  return blocks.join('\n');
}

function install(css) {
  const doc = globalThis.document;
  if (!doc) return false;
  const old = doc.getElementById ? doc.getElementById(STYLE_ID) : null;
  if (old && old.remove) old.remove();
  if (!css) return false;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = css;
  const host = doc.head || doc.body;
  if (!host || !host.appendChild) return false;
  host.appendChild(style);
  return true;
}

/** 拉一次系统配色并铺上；返回是否真的用上了动态色。 */
export async function applyDynamicColor() {
  if (!dynamicEnabled()) return install('');
  let res;
  try {
    res = await load('theme', {}, { noCache: true });
  } catch {
    return false;
  }
  const data = res && res.data;
  if (!data || !data.dynamic) return false;
  return install(cssFor(data));
}

/** 手动开关：关掉会立刻退回固定色板。 */
export async function setDynamicEnabled(on) {
  const s = store();
  if (s) s.setItem(KEY, on ? '1' : '0');
  return applyDynamicColor();
}
