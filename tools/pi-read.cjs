#!/usr/bin/env node
// 从 uiautomator dump 的 XML 里抽文字，专供三绿验收：打印所有 text= 值，
// 并单独标出 MEETS_* 判定。用法：node tools/pi-read.cjs dist/pi.xml
const fs = require('fs');
const file = process.argv[2] || 'dist/pi.xml';
const xml = fs.readFileSync(file, 'utf8');
const texts = [...xml.matchAll(/text="([^"]*)"/g)].map((m) => m[1]).filter((s) => s.trim());
const meets = texts.filter((t) => /MEETS_/.test(t));
console.log(`texts=${texts.length}`);
console.log(texts.slice(0, 30).join(' | '));
if (meets.length) {
  console.log('VERDICTS: ' + meets.join(', '));
  const want = ['MEETS_BASIC_INTEGRITY', 'MEETS_DEVICE_INTEGRITY', 'MEETS_STRONG_INTEGRITY'];
  const have = want.filter((w) => meets.includes(w));
  console.log(`GREEN ${have.length}/3: ${have.join(' ')}`);
  process.exit(have.length === 3 ? 0 : 2);
}
console.log('VERDICTS: none yet');
process.exit(1);
