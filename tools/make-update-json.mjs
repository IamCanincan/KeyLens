#!/usr/bin/env node
// 生成 update.json：模块管理器（KernelSU / Magisk）读它决定「有没有新版本」。
//
//   node tools/make-update-json.mjs                     # 只写 dist/update.json（指向候选资产）
//   node tools/make-update-json.mjs --write-root        # 同时写根 update.json（真正发版）
//   node tools/make-update-json.mjs --url <zipUrl>      # 显式给下载地址
//   node tools/make-update-json.mjs --check             # 校验根 update.json 与 module.prop 一致
//
// 根 update.json 是「已发布」的那份；dist/update.json 是「这次构建的」候选，
// 构建脚本只写候选，避免本地构建把线上版本号改掉。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repo = 'https://github.com/IamCanincan/KeyLens';

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

function moduleProp() {
  const text = readFileSync('module/module.prop', 'utf8');
  const get = (k) => (text.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1] || '';
  return { version: get('version'), code: Number(get('versionCode') || 0) };
}

function latestZip() {
  const dir = resolve('dist');
  const zips = readdirSync(dir)
    .filter((n) => /^KeyLens-.*\.zip$/.test(n))
    .map((n) => join(dir, n))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return zips[0] || null;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function entry(version, code, zip, url) {
  return {
    version,
    versionCode: code,
    zipUrl: url,
    sha256: sha256(zip),
    changelog: '完整变更见 CHANGELOG.md；三绿/验收数字见 docs/v5/HANDOFF.md。',
  };
}

const { version, code } = moduleProp();
const check = arg('check', false);
const writeRoot = arg('write-root', false);
const explicitUrl = arg('url', null);

if (check) {
  const root = JSON.parse(readFileSync('update.json', 'utf8'));
  const sameVersion = root.version === version;
  const sameCode = Number(root.versionCode) === code;
  console.log(JSON.stringify({ ok: sameVersion && sameCode, root: root.version, module: version, code, rootCode: root.versionCode }));
  process.exit(sameVersion && sameCode ? 0 : 1);
}

const zip = arg('zip', null) || latestZip();
if (!zip) {
  console.error('make-update-json: dist/ 下没有 KeyLens-*.zip，先跑 tools/build.sh');
  process.exit(2);
}

const url = explicitUrl && explicitUrl !== true
  ? explicitUrl
  : `${repo}/releases/download/${version}/KeyLens-${version}.zip`;

const json = JSON.stringify(entry(version, code, zip, url), null, 2) + '\n';
writeFileSync('dist/update.json', json, 'utf8');
if (writeRoot) {
  writeFileSync('update.json', json, 'utf8');
  console.log(`update.json: ${version} (${code}) -> ${url}`);
} else {
  console.log(`dist/update.json: ${version} (${code}) -> ${url}（只写候选；发版加 --write-root）`);
}
