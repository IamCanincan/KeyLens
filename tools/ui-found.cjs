#!/usr/bin/env node
// 列出 dump 里某个 text 所在节点的 bounds，方便脚本点按。
// 用法：node tools/ui-found.cjs dist/pi.xml "Raw JSON"
const fs = require('fs');
const [file, needle] = process.argv.slice(2);
const xml = fs.readFileSync(file, 'utf8');
const re = /<node[^>]*text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g;
for (const m of xml.matchAll(re)) {
  if (m[1].includes(needle)) {
    const cx = Math.round((Number(m[2]) + Number(m[4])) / 2);
    const cy = Math.round((Number(m[3]) + Number(m[5])) / 2);
    console.log(`"${m[1]}" @ ${cx} ${cy}`);
  }
}
