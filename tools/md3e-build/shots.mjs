/* 拍照台架：把产物在 headless Chrome 里按手机尺寸打开，逐页存整页截图，给设计评审用。
 *
 *   node tools/md3e-build/shots.mjs                       # 浅色，主页/功能/日志/设置
 *   node tools/md3e-build/shots.mjs --dark                # 深色
 *   node tools/md3e-build/shots.mjs --sub targets,keybox  # 再点进二级页
 *
 * 只在本地看设计稿用，不进 CI（CI 的判据在 verify.mjs，那边断言 DOM）。
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const FILE = path.join(repo, 'webui', 'dist', 'index.html');
const OUT = path.join(repo, 'shots');
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.SHOT_PORT || 9252);
const DARK = process.argv.includes('--dark');
const LIGHT = process.argv.includes('--light');
const MODE = DARK ? 'dark' : (LIGHT ? 'light' : '');
const subArg = (process.argv.find(a => a.startsWith('--sub')) || '').split('=')[1]
  || (process.argv.indexOf('--sub') >= 0 ? process.argv[process.argv.indexOf('--sub') + 1] : '');
const SUBS = (subArg || '').split(',').map(s => s.trim()).filter(Boolean);
const wArg = process.argv.indexOf('--w');
const W = wArg >= 0 ? Number(process.argv[wArg + 1]) || 417 : 417;

if (!fs.existsSync(FILE)) { console.error('✗ 先跑 build.mjs'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const URL0 = 'file:///' + FILE.replace(/\\/g, '/') + '?demo=1' + (MODE ? '&theme=' + MODE : '');
const get = p => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res(b)); }).on('error', rej);
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  '--remote-debugging-port=' + PORT, '--window-size=800,1000', 'about:blank'], { stdio: 'ignore' });
let t = null;
for (let i = 0; i < 40 && !t; i++) {
  await sleep(300);
  try { t = JSON.parse(await get('/json/list')).find(x => x.type === 'page' && x.webSocketDebuggerUrl); } catch (e) {}
}
if (!t) { chrome.kill(); console.error('✗ 拿不到 CDP target'); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
const send = (m, p) => new Promise((res, rej) => { const n = ++id; pend.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method: m, params: p || {} })); });
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.rej(new Error(JSON.stringify(m.error))) : q.res(m.result); } };
await new Promise(r => { ws.onopen = r; });
await send('Page.enable'); await send('Runtime.enable');
if (DARK || LIGHT) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: DARK ? 'dark' : 'light' }] });
const ev = async e => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.value;
const shot = async (name) => {
  const h = Math.min(4200, await ev('document.documentElement.scrollHeight'));
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: h, deviceScaleFactor: 2, mobile: true });
  await sleep(250);
  const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  const f = path.join(OUT, name + '.png');
  fs.writeFileSync(f, Buffer.from(s.data, 'base64'));
  console.log('→ ' + f);
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: 975, deviceScaleFactor: 2, mobile: true });
};
const clickAt = async (x, y) => {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};
/* 2026-12-03 起界面只有三张：后端配置（#/）、目标名单（#/targets）、keybox（#/keybox）。
   底栏与标签切页都删了，进二级页直接改 hash —— 路由是 app.js 的 popstate 在管。 */
const SUBS_TITLE = { targets: '目标列表', keybox: 'keybox' };
const hashTo = async (h) => {
  const dest = '#' + (h === '/' ? '/' : '/' + String(h).replace(/^\//, ''));
  await ev(`(function(){ location.hash = ${JSON.stringify(dest)}; })()`);
  await sleep(900);
};

await send('Emulation.setDeviceMetricsOverride', { width: W, height: 975, deviceScaleFactor: 2, mobile: true });
/* --splash：只抓"刚进 WebUI"的那一帧 —— 启动页在数据到齐 + BOOT_MIN_MS 之后才淡出，
   所以这里改成导航后 ~180ms 直接截，不等待就绪。 */
const SPLASH = process.argv.includes('--splash');
await send('Page.navigate', { url: URL0 });
if (SPLASH) {
  await sleep(180);
  console.log('splash theme=' + (await ev("document.documentElement.getAttribute('data-theme')")) + ' dark=' + (await ev("matchMedia('(prefers-color-scheme: dark)').matches")));
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: 975, deviceScaleFactor: 2, mobile: true });
  const s1 = await send('Page.captureScreenshot', { format: 'png' });
  const f1 = path.join(OUT, 'splash' + (MODE ? '-' + MODE : '') + '.png');
  fs.writeFileSync(f1, Buffer.from(s1.data, 'base64'));
  console.log('→ ' + f1);
  ws.close(); chrome.kill();
  process.exit(0);
}
await sleep(3200);
const evalArg = process.argv.indexOf('--eval');
if (evalArg >= 0) {
  const atArg = process.argv.indexOf('--at');
  if (atArg >= 0) { await hashTo(process.argv[atArg + 1]); await sleep(600); }
  console.log(JSON.stringify(await ev(process.argv[evalArg + 1]), null, 1));
  ws.close(); chrome.kill(); process.exit(0);
}
/* demo 的 env 把 sys_dark 写死成 1；浅色走真界面里设置页那颗芯片？设置页已删。
   现在只有 --dark 有意义（demo 默认就是深色），--light 用 CDP 覆盖 prefers-color-scheme
   不够 —— 主题来自 S.env.sys_dark。要浅色截图就带 ?theme=light（bridge.js 认）。 */
const sfx = MODE ? '-' + MODE : '';
if (MODE === 'light') { await ev("(function(){ window.__klTheme && window.__klTheme('light'); })()"); await sleep(400); }
await shot('backend' + sfx);
for (const s of SUBS) {
  await hashTo('/' + s);
  await shot('sub-' + s + sfx);
}
ws.close(); chrome.kill();