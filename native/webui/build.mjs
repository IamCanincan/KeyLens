/* Build the v4 KeyLens WebUI into a single index.html.
 * Lightweight: local primitives (ui.js) + compact tokens + one icon font,
 * no MD3E/Lit runtime. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const require = createRequire(path.join(repo, 'tools', 'md3e-build', 'package.json'));
const { build } = require('esbuild');
const src = path.join(here, 'src');
const dist = path.join(here, 'dist');
const OUT_DEV = path.join(dist, 'index.html');

function die(msg) { console.error('✗ ' + msg); process.exit(1); }
fs.existsSync(path.join(src, 'app.js')) || die('缺 ' + path.join(src, 'app.js'));
fs.existsSync(path.join(src, 'ui.js')) || die('缺 ' + path.join(src, 'ui.js'));

fs.mkdirSync(dist, { recursive: true });
const bundleOut = path.join(dist, 'app.bundle.js');
await build({
  entryPoints: [path.join(src, 'app.js')],
  outfile: bundleOut,
  nodePaths: [path.join(repo, 'tools', 'md3e-build', 'node_modules')],
  bundle: true, format: 'iife', minify: true, target: 'chrome111',
  loader: { '.png': 'dataurl' },
  legalComments: 'none', logLevel: 'warning',
});
const js0 = fs.readFileSync(bundleOut, 'utf8');
const js = js0.replace(/<\/script/gi, '<\\/script');
if (js !== js0) console.log('注意：JS 里有 </script 字面量，已转义');

const fontPath = path.join(src, 'fonts', 'material-symbols-rounded.woff2');
fs.existsSync(fontPath) || die('缺字体 ' + fontPath);
const fontUrl = 'data:font/woff2;charset=utf-8;base64,' + fs.readFileSync(fontPath).toString('base64');
let tokens = fs.readFileSync(path.join(src, 'tokens.css'), 'utf8');
tokens = tokens.replace(/url\((['"]?)\.\/fonts\/material-symbols-rounded\.woff2\1\)/g,
  'url(' + fontUrl.replace(/[()]/g, s => '\\' + s) + ')');

const appCss = fs.readFileSync(path.join(src, 'ui.css'), 'utf8')
  + '\n' + fs.readFileSync(path.join(src, 'app.css'), 'utf8');

let html = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
for (const [slot, text] of [['/*__TOKENS__*/', tokens], ['/*__APP_CSS__*/', appCss], ['/*__BUNDLE__*/', js]]) {
  if (!html.includes(slot)) die('模板里找不到占位符 ' + slot);
  html = html.replace(slot, () => text);
}
if (html.includes('__TOKENS__') || html.includes('__APP_CSS__') || html.includes('__BUNDLE__')) die('产物里还有未替换的占位符');
const kb = n => (n / 1024).toFixed(0) + ' KB';
// 只写开发产物：运行时树里的 webroot/index.html 由 tools/build.sh 在组装 dist/module 时拷贝，
// 只写这一份：运行时树里的 webroot/index.html 由 tools/build.sh 在组装时拷贝。
fs.mkdirSync(path.dirname(OUT_DEV), { recursive: true });
fs.writeFileSync(OUT_DEV, html);
console.log('已构建 ' + path.relative(repo, OUT_DEV) + '：' + kb(html.length));
console.log('  （JS ' + kb(js.length) + ' · tokens ' + kb(tokens.length) + ' · app.css ' + kb(appCss.length) + '）');
