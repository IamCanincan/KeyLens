/* 界面渲染自检：在最小 DOM 影子（tools/ui-dom.mjs）里把每页渲染一遍，
 * 用真机夹具冒充 exec 输出。抓两类问题：渲染抛异常、该出现的文字没出现。
 *
 * 用法：node tools/ui-render.mjs [fixturesDir]
 * 说明：这不是浏览器，样式与交互仍以管理器里的 WebUI 为准。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { register } from 'node:module';
import { install } from './ui-dom.mjs';

// screens.js 会 import logo.png（esbuild 内联资源），Node 里用 loader 挡掉
register(new URL('./png-loader.mjs', import.meta.url));

const fix = process.argv[2] || 'tests/fixtures/corejson';
const fixW = process.argv[3] || 'tests/fixtures/corejson-writes';

install(globalThis);
const { document } = globalThis;

// app.js 在导入时就会找这三个节点，这里先摆好
for (const id of ['bar', 'view', 'nav']) {
  const el = document.createElement('div');
  el.id = id;
  document.body.appendChild(el);
}

// 自定义元素必须先注册（app.js 也是先 import './ui.js'，screens.js 自己不注册）
await import('../native/webui/src/ui.js');

function fixtureFor(cmd) {
  try { return readFileSync(join(fix, `${cmd}.json`), 'utf8'); } catch { /* 写命令夹具在另一个目录 */ }
  try { return readFileSync(join(fixW, `${cmd}.json`), 'utf8'); } catch { return ''; }
}
function fakeExec(full, a, b) {
  const cb = typeof a === 'function' ? a : b;
  const m = /keylens-core (\S+)/.exec(full);
  const out = m ? fixtureFor(m[1]) : '';
  const res = out ? { errno: 0, stdout: out, stderr: '' } : { errno: 1, stdout: '', stderr: 'no fixture' };
  if (cb) { setTimeout(() => cb(res), 0); return undefined; }
  return res;
}

const bridge = await import('../native/webui/src/bridge.js');
bridge.attachBridge({ obj: { exec: fakeExec }, kind: 'render', label: 'fixture', seen: [] });
await bridge.checkContract();
// 页面数据由 app.js 的 ensure() 预热，这里照做一遍
for (const k of ['status', 'env', 'backend', 'lists', 'system', 'props', 'boot', 'doctor', 'attest', 'identity', 'keyboxpool', 'log', 'backups']) await bridge.ensure(k);

const screens = await import('../native/webui/src/screens.js');
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));

const CASES = [
  ['home', () => screens.renderHome(), [/KeyLens/, /已注入|注入/, /目标|名单/]],
  ['func', () => screens.renderFunc(), [/目标|名单|身份|keybox|证词/]],
  ['func/targets', () => screens.renderFuncSub('targets'), [/第三方|系统|名单/]],
  ['func/config', () => screens.renderFuncSub('config'), [/身份|指纹|补丁/]],
  ['func/keybox', () => screens.renderFuncSub('keybox'), [/keybox|证书|池/]],
  ['func/props', () => screens.renderFuncSub('props'), [/属性/]],
  ['log', () => screens.renderLog(), [/日志|log/i]],
  ['settings', () => screens.renderSettings(), [/设置|备份/]],
];

let fail = 0;
for (const [name, make, expects] of CASES) {
  let node = null;
  try {
    node = make();
    if (!node) throw new Error('返回了空节点');
    document.body.appendChild(node);
    await settle();
    const text = node.textContent;
    if (!text || text.length < 8) throw new Error('渲染后没有文字');
    for (const re of expects) {
      if (!re.test(text)) throw new Error(`缺少期望文字 ${re}（渲染出 ${text.length} 字）`);
    }
    console.log(`ok   ${name}: ${text.length} 字`);
    if (process.env.KL_RENDER_DEBUG) console.log(`     文本：${JSON.stringify(text.slice(0, 240))}`);
  } catch (e) {
    fail++;
    console.log(`FAIL ${name}: ${e && e.message}`);
    if (node) console.log(`     渲染文本：${JSON.stringify(String(node.textContent).slice(0, 160))}`);
    if (process.env.KL_RENDER_DEBUG && e && e.stack) console.log(e.stack.split('\n').slice(0, 5).join('\n'));
  } finally {
    if (node && node.parentNode) node.parentNode.removeChild(node);
  }
}

if (fail) {
  console.log(`\n${fail} 项失败`);
  process.exit(1);
}
console.log('\n界面渲染自检通过');
