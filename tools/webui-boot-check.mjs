/* 用最小 DOM 影子跑「随包的那份 index.html」里的内联脚本。
 *
 * ui-render.mjs 测的是 webui/src/... 的模块；这里测的是真正装进模块里的
 * 单文件产物：脚本能不能跑起来、首屏有没有渲染出文字、有没有落到错误页。
 *
 * 用法：node tools/webui-boot-check.mjs [module/webroot/index.html]
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { install } from './ui-dom.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const page = process.argv[2] || join(repo, 'module/webroot/index.html');

const html = readFileSync(page, 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) {
  console.error('页面里没有内联脚本：' + page);
  process.exit(1);
}

/* 夹具：真机上采到的 core JSON（读命令）。 */
const fixtures = new Map();
for (const name of ['status', 'env', 'contract', 'targets', 'apps', 'props', 'doctor', 'attest-log', 'boot-hash', 'identity', 'keybox-pool', 'keybox-verify', 'backups', 'log', 'pi', 'rkp', 'audit', 'target-meta', 'backend-info', 'icons', 'keybox-read']) {
  try {
    fixtures.set(name, readFileSync(join(repo, 'tests/fixtures/corejson', name + '.json'), 'utf8').trim());
  } catch {
    /* 缺夹具就用空成功体兜底 */
  }
}

install(globalThis);

const MODES = [
  { name: 'kernelsu-name', ksuMode: 'ksu-name' },
  { name: 'callback-positional', ksuMode: 'fn-positional' },
  { name: 'callback-object', ksuMode: 'fn-object' },
];

let calls = 0;

function runOnce(kind) {
  let execs = 0;
  const answer = (cmd) => {
    const argv = String(cmd).split(/\s+/).filter(Boolean);
    /* sh <moddir>/webui.sh a b=c → 取首个非 sh/路径 的参数 */
    const name = argv.slice(1).find((a) => !a.startsWith('/') && a !== 'sh') || 'status';
    return fixtures.get(name) || '{"ok":true,"api":5,"version":"5.0.0","data":{}}';
  };
  const bridge = {
    exec(cmd, a, b) {
      execs++;
      calls++;
      const body = answer(cmd);
      if (kind === 'ksu-name') {
        /* KernelSU：exec(cmd, optionsJson, callbackName)，回调是全局函数名 */
        if (typeof a === 'string' && typeof b === 'string' && typeof globalThis[b] === 'function') {
          setTimeout(() => globalThis[b](0, body, ''), 0);
          return;
        }
        throw new Error('Java exception was raised during method invocation');
      }
      const done = typeof a === 'function' ? a : b;
      if (typeof done !== 'function') throw new Error('no callback');
      setTimeout(() => (kind === 'fn-object' ? done({ errno: 0, stdout: body, stderr: '' }) : done(0, body, '')), 0);
    },
  };
  globalThis.ksu = bridge;
  return { bridge, execs: () => execs };
}

globalThis.window = globalThis;
globalThis.addEventListener = globalThis.addEventListener || (() => {});

let failed = 0;
for (const mode of MODES) {
  install(globalThis);
  const { execs } = runOnce(mode.ksuMode);

  const errors = [];
  globalThis.addEventListener('error', (e) => errors.push(e && e.message));

  try {
    new Function(m[1])();
  } catch (e) {
    console.error('✖ [' + mode.name + '] 内联脚本抛错：' + (e && e.stack ? e.stack.split('\n')[0] : e));
    failed++;
    continue;
  }

  /* boot() 是异步的：给它几轮事件循环。 */
  await new Promise((r) => setTimeout(r, 300));

  const text = String((globalThis.document && globalThis.document.body && globalThis.document.body.textContent) || '');
  const view = String((globalThis.document && globalThis.document.getElementById && globalThis.document.getElementById('kl-view') && globalThis.document.getElementById('kl-view').textContent) || '');

  const problems = [];
  if (!view.trim()) problems.push('首屏是空的');
  if (/页面渲染失败/.test(view)) problems.push('落到了错误页：' + view.slice(0, 120));
  if (/读不到状态/.test(view)) problems.push('首屏报读不到状态：' + view.slice(0, 200));
  if (/未检测到管理器通道/.test(text)) problems.push('没认出管理器通道（bridge 检测失败）');
  if (errors.length) problems.push('运行时报错：' + errors.join(' | '));

  if (problems.length) {
    failed++;
    console.error('✖ [' + mode.name + '] ' + problems.join('\n✖ [' + mode.name + '] '));
    console.error('---+ 正文 ---\n' + text.slice(0, 600));
    continue;
  }

  const one = view.replace(/\s+/g, ' ').trim();
  console.log('ok  [' + mode.name + '] ' + execs() + ' 次 exec，首屏 ' + one.length + ' 字：' + one.slice(0, 80));
}

if (!failed) console.log('随包页面自检通过（' + MODES.length + ' 种通道形态）');
process.exit(failed ? 1 : 0);
