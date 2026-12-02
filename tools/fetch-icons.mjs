/* 涓€娆℃€х殑鍥炬爣鎶撳彇鑴氭湰锛堜笉闅忎粨搴撳彂甯冿級锛氫粠 Google Material Symbols Rounded
 * 鐨勫叕寮€瀛椾綋 CDN 鍙?24px SVG锛屾娊鍑?path 鐨?d锛屾嫾鎴?webui/src/icons.js銆? * 杞粨锛坉efault锛変笌瀹炲績锛坒ill1锛変袱濂楅兘鍙栵紝杩愯鏃舵寜闇€鍒囨崲銆? * 鍙湪鏈満璺戜竴娆★紝浜х墿鍏ュ簱锛涗笉寮曞叆浠讳綍杩愯鏃朵緷璧栥€?*/
import { writeFileSync } from 'node:fs';

const MAP = {
  home: 'home',
  apps: 'build',
  list: 'format_list_bulleted',
  identity: 'person',
  shield: 'verified_user',
  more: 'more_horiz',
  refresh: 'refresh',
  check: 'check',
  warn: 'warning',
  bad: 'cancel',
  key: 'key',
  cert: 'verified',
  chain: 'account_tree',
  search: 'search',
  close: 'close',
  trash: 'delete',
  add: 'add',
  save: 'save',
  download: 'download',
  backup: 'settings_backup_restore',
  logs: 'receipt_long',
  info: 'info',
  settings: 'settings',
  chevron: 'chevron_right',
  back: 'chevron_left',
  copy: 'content_copy',
  lock: 'lock',
  clock: 'schedule',
  update: 'sync',
  dot: 'circle',
  play: 'play_arrow',
  stop: 'stop',
  eye: 'visibility',
};

async function pull(variant, theirs) {
  const url = `https://fonts.gstatic.com/s/i/short-term/release/materialsymbolsrounded/${theirs}/${variant}/24px.svg`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${theirs}/${variant}: HTTP ${res.status}`);
  const svg = await res.text();
  const ds = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
  if (!ds.length) throw new Error(`${theirs}/${variant}: no path`);
  return ds.length === 1 ? ds[0] : ds;
}

function body(out) {
  const lines = Object.entries(out).map(([k, v]) => {
    const val = Array.isArray(v) ? `[${v.map((d) => JSON.stringify(d)).join(', ')}]` : JSON.stringify(v);
    return `  ${k}: ${val},`;
  });
  return lines.join('\n');
}

const outlined = {};
const filled = {};
for (const [ours, theirs] of Object.entries(MAP)) {
  outlined[ours] = await pull('default', theirs);
  filled[ours] = await pull('fill1', theirs);
}
console.log('icons', Object.keys(outlined).length);

const text = `/* Material Symbols Rounded锛?4px锛夌殑璺緞鏁版嵁锛孉pache-2.0銆? * 浠?fonts.gstatic.com 鐨勫叕寮€瀛椾綋 CDN 涓€娆″彇鍥炲悗鍐欐锛岃繍琛屾椂鏃犲閮ㄨ姹傘€? * ICONS 鏄疆寤撶増锛坉efault锛夛紝ICONS_FILLED 鏄疄蹇冪増锛坒ill1锛夈€? * 缁熶竴 viewBox 涓?0 -960 960 960锛堣 ui.js 鐨?icon()锛夛紝涓嶈鎸?0 0 24 24 瑙ｈ銆?*/
export const ICONS = {
${body(outlined)}
};

export const ICONS_FILLED = {
${body(filled)}
};
`;
writeFileSync('webui/src/icons.js', text);
console.log('wrote webui/src/icons.js', text.length, 'bytes');



