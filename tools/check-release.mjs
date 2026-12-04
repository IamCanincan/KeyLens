#!/usr/bin/env node
// 发布链一致性自检：module/module.prop（装的是哪版）与根 update.json（提供哪版）不能互相打架。
//
//   node tools/check-release.mjs            # 默认：update.json 不能比 module.prop 新；同版本时校验 sha256
//   node tools/check-release.mjs --strict   # 发版后门禁：两边版本必须一致，且 sha256 等于 dist 里那颗 zip
//
// 为什么只查「不能更新」：v5 先在 codex/local-unreleased-* 上开发，main 的更新通道还停在 v3.0.7。
// 这时 update.json 比 module.prop 旧是正常状态；反过来（通道指向一个还没构建出来的版本）就是坏链，
// 模块管理器会拿一个 404 的 zipUrl 反复提示更新。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const strict = process.argv.includes('--strict');
const tagArg = (process.argv.find((a) => a.startsWith('--tag=')) || '').slice(6).trim();
const problems = [];
const notes = [];

function prop(name) {
  const m = readFileSync('module/module.prop', 'utf8').match(new RegExp('^' + name + '=(.*)$', 'm'));
  return m ? m[1].trim() : '';
}

const version = prop('version');
const code = Number(prop('versionCode') || 0);
if (!version || !code) {
  console.error('check-release: module/module.prop 缺 version / versionCode');
  process.exit(1);
}

if (!existsSync('update.json')) {
  problems.push('根 update.json 不存在：模块管理器没有更新源');
} else {
  let root;
  try {
    root = JSON.parse(readFileSync('update.json', 'utf8'));
  } catch (e) {
    problems.push(`根 update.json 不是合法 JSON：${e.message}`);
  }
  if (root) {
    for (const k of ['version', 'versionCode', 'zipUrl', 'changelog']) {
      if (!root[k]) problems.push(`根 update.json 缺 ${k}`);
    }
    const rootCode = Number(root.versionCode || 0);
    if (rootCode > code) {
      problems.push(`更新通道（${root.version} / ${rootCode}）比模块（${version} / ${code}）还新：拿到的是没构建过的版本`);
    }
    if (root.version === version) {
      const zipName = `KeyLens-${version}.zip`;
      if (root.zipUrl && !String(root.zipUrl).endsWith('/' + zipName)) {
        problems.push(`zipUrl 的文件名不是 ${zipName}：${root.zipUrl}`);
      }
      if (!root.sha256) {
        problems.push('同版本时 update.json 必须有 sha256，否则下载损坏时无从发现');
      } else {
        const zip = join('dist', zipName);
        if (existsSync(zip)) {
          const sum = createHash('sha256').update(readFileSync(zip)).digest('hex');
          if (sum !== String(root.sha256).toLowerCase()) {
            problems.push(`sha256 与 dist/${zipName} 不一致：通道 ${String(root.sha256).slice(0, 12)}… / 实际 ${sum.slice(0, 12)}…`);
          }
        } else {
          notes.push(`dist/${zipName} 不存在，跳过 sha256 实测（发版机上应存在）`);
        }
      }
    }
    if (strict && root.version !== version) {
      problems.push(`--strict：通道停在 ${root.version}，模块已经是 ${version}；发完版记得 make-update-json --write-root`);
    }
    if (root.version !== version) {
      notes.push(`通道 ${root.version} 比模块 ${version} 旧（未发版时正常）`);
    }
  }
}

if (tagArg) {
  /* 发版时标签必须与模块版本一致；CHANGELOG 里也得有这个版本。 */
  if (tagArg !== version) {
    problems.push(`标签 ${tagArg} 与模块版本 ${version} 不一致（先改 module/module.prop 再打标）`);
  }
  const log = existsSync('CHANGELOG.md') ? readFileSync('CHANGELOG.md', 'utf8') : '';
  if (!log.includes(tagArg)) problems.push(`CHANGELOG.md 里找不到 ${tagArg} 的条目（发版说明不能空）`);
  if (!existsSync(join('dist', `KeyLens-${version}.zip`))) {
    notes.push(`dist/KeyLens-${version}.zip 不存在：CI 只验证元数据，二进制仍需本机构建后上传`);
  }
}
for (const n of notes) console.log('note ' + n);
if (problems.length) {
  console.error(`check-release: ${problems.length} 处不一致`);
  for (const p of problems) console.error('  · ' + p);
  process.exit(1);
}
console.log(`check-release: ok（模块 ${version} / ${code}${strict ? '，strict' : ''}）`);
