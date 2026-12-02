#!/usr/bin/env node
// 卸载自检：schema 里 scope=ks 的文件都落在 /data/misc/keystore/，是运行期产物，
// 卸载时必须删掉；这里保证「新增一个 ks 文件却忘了写 uninstall.sh」在构建时就炸。
//
//   node tools/check-uninstall.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const schema = JSON.parse(readFileSync(join(root, 'schema/paths.json'), 'utf8'));
const entries = [...(schema.files || []), ...(schema.paths || [])];
const uninstall = readFileSync(join(root, 'module/uninstall.sh'), 'utf8');

const missing = entries
  .filter((e) => e.scope === 'ks' && e.kind !== 'dir')
  .map((e) => e.name)
  .filter((name) => !uninstall.includes(name));

if (missing.length) {
  console.error(
    'uninstall.sh 没有清理这些 keystore 运行期文件：\n  ' + missing.join('\n  ')
  );
  process.exit(1);
}
const ks = entries.filter((e) => e.scope === 'ks').length;
console.log(`uninstall 自检通过（ks 文件 ${ks} 个，卸载脚本全部覆盖）`);
