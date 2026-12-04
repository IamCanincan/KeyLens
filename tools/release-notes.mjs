#!/usr/bin/env node
// 从 CHANGELOG.md 里抠出发版说明：找包含 tag 的那一行标题，截到下一个同级标题之前。
// 用法：node tools/release-notes.mjs --tag=v5.0.0 > notes.md
import { readFileSync } from 'node:fs';

const tag = (process.argv.find((a) => a.startsWith('--tag=')) || '').slice(6).trim();
if (!tag) {
  console.error('release-notes: 需要 --tag=vX.Y.Z');
  process.exit(1);
}
const lines = readFileSync('CHANGELOG.md', 'utf8').split(/\r?\n/);
const start = lines.findIndex((l) => /^#+\s/.test(l) && l.includes(tag));
if (start < 0) {
  console.error(`release-notes: CHANGELOG.md 里没有 ${tag} 的条目`);
  process.exit(1);
}
const depth = (lines[start].match(/^#+/) || [''])[0].length;
let end = lines.length;
for (let i = start + 1; i < lines.length; i += 1) {
  const m = lines[i].match(/^#+/);
  if (m && m[0].length <= depth) { end = i; break; }
}
const body = lines.slice(start, end).join('\n').trim();
console.log(body);