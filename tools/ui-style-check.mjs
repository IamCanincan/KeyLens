/* 样式覆盖自查：JS 里用到的 kl-* 类，style.css 里得有对应规则。
 *
 * 起因：2026-11-30 重做界面时整份重写了 style.css，靠肉眼比对 170 多个类名不可靠。
 * 这里只做「缺失」检查（JS 用了、CSS 没有），反向的未使用类只打印不报错，
 * 因为有些类由页面拼字符串（kl-chip- + tone），静态扫不到。
 *
 * 用法：node tools/ui-style-check.mjs
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'webui', 'src');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) out.push(...walk(p));
    else if (name.name.endsWith('.js') || name.name.endsWith('.css')) out.push(p);
  }
  return out;
}

const files = walk(src);
const css = files.filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n');
const js = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(f, 'utf8')).join('\n');

const used = new Set();
for (const m of js.matchAll(/(?<!-)kl-[a-z0-9]+(?:-[a-z0-9]+)*/g)) used.add(m[0]);
const defined = new Set();
for (const m of css.matchAll(/\.(kl-[a-z0-9]+(?:-[a-z0-9]+)*)/g)) defined.add(m[1]);

/* 状态类由前缀 + 语气拼出来，单独登记，避免误报缺失。 */
const dynamicPrefixes = ['kl-chip-', 'kl-badge-', 'kl-hero-', 'kl-tone-', 'kl-ready-', 'kl-problem-', 'kl-toast-', 'kl-banner-', 'kl-btn-', 'kl-check-'];
/* 纯前缀被正则截断后剩下的形态（' kl-tone-' 会先被识别成 kl-tone）。 */
const prefixOnly = new Set(['kl-tone']);
/* `kl-dynamic` 是动态取色那个 <style> 元素的 id，`kl-dynamic-color` 是 localStorage 的键，
 * 都不是类名，不该要求 style.css 里存在同名规则。 */
const nonClass = new Set(['kl-dynamic', 'kl-dynamic-color']);
const missing = [...used]
  .filter((c) => !defined.has(c))
  .filter((c) => !c.endsWith('-'))
  .filter((c) => !prefixOnly.has(c))
  .filter((c) => !nonClass.has(c))
  .filter((c) => !dynamicPrefixes.some((p) => c.startsWith(p)))
  .sort();
const unused = [...defined].filter((c) => !used.has(c)).sort();

console.log(`ui-style-check: js ${used.size} 个类，css ${defined.size} 个类`);
if (missing.length) {
  console.error(`缺少样式（${missing.length}）：${missing.join(' ')}`);
  process.exit(1);
}
console.log('ui-style-check: 所有 JS 里的类都有样式');
if (unused.length) console.log(`仅 CSS 有（${unused.length}，正常情况应很少）：${unused.slice(0, 20).join(' ')}`);