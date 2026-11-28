#!/usr/bin/env node
/**
 * 按文字点按 / 读取界面（真机上跑 adb）。
 *
 *   node tools/ui-tap.mjs tap "设置"
 *   node tools/ui-tap.mjs tap "local" --last
 *   node tools/ui-tap.mjs texts [--grep 关键字]
 *   node tools/ui-tap.mjs wait "Labels:" --timeout 20
 *
 * 每次都现场 dump，不需要提前 pull。
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const ADB = process.env.ADB || 'adb';
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function adb(args) {
  return execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 32 << 20 });
}

function dump() {
  adb(['shell', 'uiautomator', 'dump', '/sdcard/ui.xml']);
  const xml = adb(['shell', 'cat', '/sdcard/ui.xml']);
  try { writeFileSync('dist/ui.xml', xml); } catch {}
  const nodes = [];
  for (const m of xml.matchAll(/<node\b([^>]*)>/g)) {
    const a = m[1];
    const pick = k => (a.match(new RegExp(`${k}="([^"]*)"`)) || [])[1] ?? '';
    const text = pick('text') || pick('content-desc');
    const b = (pick('bounds').match(/\d+/g) || []).map(Number);
    if (!text || b.length < 4) continue;
    nodes.push({
      text,
      x: Math.round((b[0] + b[2]) / 2),
      y: Math.round((b[1] + b[3]) / 2),
      clickable: pick('clickable') === 'true',
    });
  }
  return nodes;
}

const [mode, ...rest] = process.argv.slice(2);
const flags = rest.filter(r => r.startsWith('--'));
const argv = rest.filter(r => !r.startsWith('--'));
const last = flags.includes('--last');
const gi = rest.indexOf('--grep');
const keyword = gi >= 0 ? (rest[gi + 1] || '').toLowerCase() : '';
const ti = rest.indexOf('--timeout');
const timeout = ti >= 0 ? Number(rest[ti + 1] || 20) : 20;

if (mode === 'texts') {
  const nodes = dump();
  const shown = keyword ? nodes.filter(n => n.text.toLowerCase().includes(keyword)) : nodes;
  for (const n of shown.slice(0, 60)) console.log(`${n.clickable ? '*' : ' '} ${n.x},${n.y}  ${n.text}`);
  console.log(`\n共 ${nodes.length} 条，显示 ${Math.min(shown.length, 60)} 条`);
} else if (mode === 'tap') {
  const want = (argv[0] || '').toLowerCase();
  const nodes = dump().filter(n => n.text.toLowerCase().includes(want));
  if (!nodes.length) { console.error(`没找到「${argv[0]}」`); process.exit(2); }
  const t = last ? nodes[nodes.length - 1] : nodes[0];
  console.log(`tap ${t.x},${t.y}  ${t.text}`);
  adb(['shell', 'input', 'tap', String(t.x), String(t.y)]);
  sleep(1200);
} else if (mode === 'wait') {
  const want = (argv[0] || '').toLowerCase();
  const deadline = Date.now() + timeout * 1000;
  while (Date.now() < deadline) {
    const nodes = dump();
    const hit = nodes.filter(n => n.text.toLowerCase().includes(want));
    if (hit.length) {
      for (const n of hit) console.log(n.text);
      process.exit(0);
    }
    sleep(1000);
  }
  console.error(`等不到「${argv[0]}」（${timeout}s）`);
  process.exit(1);
} else {
  console.error('用法: ui-tap.mjs tap|texts|wait …');
  process.exit(2);
}
