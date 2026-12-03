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
if (DARK) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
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
const navTo = async (i) => {
  const p = await ev(`(function(){var n=document.querySelectorAll('.nav-item')[${i}];var r=n.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await clickAt(p.x, p.y); await sleep(700);
};
const subTo = async (label) => {
  const p = await ev(`(function(){var e=[...document.querySelectorAll('#view md-list-item')].find(n=>(n.getAttribute('headline')||'').indexOf(${JSON.stringify(label)})>=0);if(!e)return null;var r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  if (!p) { console.log('✗ 找不到菜单项 ' + label); return; }
  await clickAt(p.x, p.y); await sleep(800);
};
const back = async () => {
  const p = await ev(`(function(){var e=document.querySelector('#bar [slot="navigation"],#bar md-icon-button');if(!e)return null;var r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  if (p) { await clickAt(p.x, p.y); await sleep(600); }
};

await send('Emulation.setDeviceMetricsOverride', { width: W, height: 975, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: URL0 });
await sleep(3200);
const evalArg = process.argv.indexOf('--eval');
if (evalArg >= 0) {
  const atArg = process.argv.indexOf('--at');
  if (atArg >= 0) { await navTo(Number(process.argv[atArg + 1])); await sleep(1200); }
  const subAt = process.argv.indexOf('--subat');
  if (subAt >= 0) { await navTo(1); await sleep(500); await subTo(process.argv[subAt + 1]); await sleep(900); }
  console.log(JSON.stringify(await ev(process.argv[evalArg + 1]), null, 1));
  ws.close(); chrome.kill(); process.exit(0);
}
if (process.argv.includes('--boxes')) {
  const boxes = await ev(`(function(){
    function r(sel){var e=document.querySelector(sel);if(!e)return null;var b=e.getBoundingClientRect();
      return {sel:sel,top:Math.round(b.top),h:Math.round(b.height),bottom:Math.round(b.bottom)};}
    return [r('#view .hero'),r('.hero-top'),r('.hero-stats'),r('.hero-stat'),r('.hero-doctor'),r('.hero-doctor .acts'),r('.hero-doctor md-button'),r('.hero-doctor .hint')];
  })()`);
  console.log(JSON.stringify(boxes, null, 1));
}
const sfx = MODE ? '-' + MODE : '';
const TABS = [['home', '主页'], ['func', '功能'], ['log', '日志'], ['settings', '设置']];
/* demo 的 env 把 sys_dark 写死成 1；要浅色就在设置页点一下「浅色」那颗芯片，
   走的是真界面的切档路径（applyTheme + applyAccent 都要重跑）。 */
if (MODE === 'light') {
  await navTo(3); await sleep(400);
  const p = await ev(`(function(){var c=[...document.querySelectorAll('#view md-chip')]
    .find(x=>((x.getAttribute('label')||'')+x.textContent).indexOf('浅色')>=0);if(!c)return null;var r=c.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  if (p) { await clickAt(p.x, p.y); await sleep(600); }
  else console.log('✗ 找不到「浅色」芯片');
  await navTo(0);
}
for (let i = 0; i < TABS.length; i++) {
  await navTo(i);
  await shot(TABS[i][0] + sfx);
}
if (SUBS.length) {
  await navTo(1);
  for (const s of SUBS) {
    await subTo({ targets: '目标名单', config: '后端配置', keybox: '密钥箱', props: '属性伪装' }[s] || s);
    await shot('sub-' + s + sfx);
    await back();
  }
}
ws.close(); chrome.kill();
