/* KeyLens WebUI 构建：webui/src/** -> 单文件 module/webroot/index.html
 *
 *   node tools/webui-build.mjs            # 构建（同时写 build/webroot/index.html 便于检查）
 *   node tools/webui-build.mjs --check    # 只校验已构建产物是否最新（CI 用）
 *
 * 单文件、离线可跑：JS 打成 iife 内联，CSS 内联，图标是内联 SVG，不引任何外部资源。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const src = path.join(repo, 'webui', 'src');
const outShip = path.join(repo, 'module', 'webroot', 'index.html');
const outDev = path.join(repo, 'build', 'webroot', 'index.html');

const require = createRequire(path.join(repo, 'tools', 'md3e-build', 'package.json'));
const { build } = require('esbuild');

const checkOnly = process.argv.includes('--check');

function fail(msg) {
  console.error('webui-build: ' + msg);
  process.exit(1);
}

for (const f of ['app.js', 'ui.js', 'api.js', 'style.css']) {
  if (!fs.existsSync(path.join(src, f))) fail('缺少 ' + path.join('webui/src', f));
}

function html(js, css) {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="color-scheme" content="light dark">',
    '<title>KeyLens</title>',
    '<style>',
    css,
    '</style>',
    '</head>',
    '<body>',
    '<div id="kl-app"></div>',
    '<script>',
    js,
    '</script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

async function render() {
  const result = await build({
    entryPoints: [path.join(src, 'app.js')],
    bundle: true,
    format: 'iife',
    minify: true,
    target: 'chrome111',
    legalComments: 'none',
    write: false,
    logLevel: 'silent',
    nodePaths: [path.join(repo, 'tools', 'md3e-build', 'node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const js = String(result.outputFiles[0].text).replace(/<\/script/gi, '<\\/script');
  const css = fs.readFileSync(path.join(src, 'style.css'), 'utf8');
  return html(js, css);
}

const doc = await render();
const bytes = Buffer.byteLength(doc, 'utf8');

if (checkOnly) {
  if (!fs.existsSync(outShip)) fail('还没有构建产物：' + path.relative(repo, outShip));
  const cur = fs.readFileSync(outShip, 'utf8');
  if (cur !== doc) fail('构建产物不是最新（跑一次 node tools/webui-build.mjs）');
  console.log('webui-build: 产物最新（' + bytes + ' 字节）');
  process.exit(0);
}

for (const target of [outShip, outDev]) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, doc);
}

console.log('webui-build: ' + path.relative(repo, outShip) + ' （' + bytes + ' 字节）');
