#!/usr/bin/env node
// 文档引用的文件必须真的存在。
//
// 这条闸门是给「重构后忘了改文档」准备的：v5 把 `rust/`、`webui/`、`native/automation/`、
// compat 层整棵删掉之后，README 里仍留着 `tools/compat-test.mjs` 这类引用，读者照着敲只会
// 得到「文件不存在」。CHANGELOG 是历史记录、允许提到已删除的路径，所以只扫 README 与 docs/。

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PREFIXES = ['tools/', 'core/', 'module/', 'webui/', 'native/', 'schema/', 'docs/', 'tests/'];
const SKIP_PREFIX = ['docs/', 'tests/fixtures/', 'native/out/']; // 文档互相引用、夹具目录内容常变

function targets() {
  // 只看「描述现状」的文档。survey/spec/RELAY-PLAN 是历史调查与方案稿，提到已删除的
  // v3/v4 路径是正常的；CHANGELOG 是历史记录，同理不扫。
  const current = ['README.md', 'docs/v5/ARCH.md', 'docs/v5/HANDOFF.md', 'docs/v5/PI-DEBUG.md', 'docs/v5/DUCK-COMPARE.md'];
  return current.map((p) => join(root, p)).filter((p) => existsSync(p));
}

const CODE = /`([^`\n]+)`/g;
const problems = [];
let checked = 0;

for (const file of targets()) {
  const text = readFileSync(file, 'utf8');
  const rel = file.slice(root.length + 1).replace(/\\/g, '/');
  for (const m of text.matchAll(CODE)) {
    let ref = m[1].trim();
    // 去掉行号、参数、通配符与说明性后缀
    ref = ref.split(/\s+/)[0].replace(/[#:].*$/, '').replace(/[,;]$/, '');
    if (!PREFIXES.some((p) => ref.startsWith(p))) continue;
    if (SKIP_PREFIX.some((p) => ref.startsWith(p))) continue;
    if (/[*?<>{}]/.test(ref)) continue;
    if (ref.endsWith('/')) continue;
    checked += 1;
    if (!existsSync(join(root, ref))) {
      problems.push(`${rel}: ${ref}`);
    }
  }
}

if (problems.length) {
  console.error(`文档引用了不存在的文件（${problems.length} 处）：`);
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log(`文档路径自检通过（${checked} 处引用）`);
