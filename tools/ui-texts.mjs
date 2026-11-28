#!/usr/bin/env node
/**
 * 把 uiautomator 的 dump 变成「可点的文字 + 中心坐标」清单。
 *
 *   adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml dist/ui.xml
 *   node tools/ui-texts.cjs dist/ui.xml [--grep 关键字]
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2] || 'dist/ui.xml';
const gi = process.argv.indexOf('--grep');
const grep = gi > 0 ? (process.argv[gi + 1] || '').toLowerCase() : '';

const xml = readFileSync(file, 'utf8');
const rows = [];
const re = /<node\b([^>]*)>/g;
for (const m of xml.matchAll(re)) {
  const attrs = m[1];
  const pick = k => (attrs.match(new RegExp(`${k}="([^"]*)"`)) || [])[1] ?? '';
  const text = pick('text') || pick('content-desc');
  if (!text) continue;
  const b = (pick('bounds').match(/\d+/g) || []).map(Number);
  if (b.length < 4) continue;
  const [x1, y1, x2, y2] = b;
  const cx = Math.round((x1 + x2) / 2), cy = Math.round((y1 + y2) / 2);
  const clickable = pick('clickable') === 'true';
  rows.push({ text, cx, cy, clickable, id: pick('resource-id') });
}
const shown = grep ? rows.filter(r => r.text.toLowerCase().includes(grep)) : rows;
for (const r of shown.slice(0, 60)) {
  console.log(`${r.clickable ? '*' : ' '} ${r.cx},${r.cy}  ${r.text}${r.id ? `  [${r.id}]` : ''}`);
}
if (!shown.length) console.log('(没有匹配的文本)');
console.log(`\n共 ${rows.length} 条文本，显示 ${Math.min(shown.length, 60)} 条`);
