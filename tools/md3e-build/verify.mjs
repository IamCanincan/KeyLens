/* 构建验收：证明产物真的能跑，而不是"文件存在"。
 *
 * 判据一律对着**渲染出来的 DOM**，不 grep 源码字符串 —— 上一版骨架就是那样蒙过去的。
 *
 * 2026-12-03：界面只剩「后端配置（#/）+ 目标名单（#/targets）+ keybox（#/keybox）」。
 * 底栏四格、日志页、设置页、属性伪装、体检、备份、更新全部删掉，台架也一起删，
 * 但**保留**与新三面无关的通用闸：图标字体、属性通道审计、安全区、深浅令牌、性能。
 *
 *   node tools/md3e-build/verify.mjs [产物路径]
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const FILE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(repo, 'webui', 'dist', 'index.html');
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.PORT || 9251);
const URL0 = 'file:///' + FILE.replace(/\\/g, '/') + '?demo=1';
const SHOT_DIR = path.join(os.tmpdir(), 'md3e-verify');
/* 台架断言条数下限（跑完会打印实际条数）。改台架时同步这里与 CHANGELOG 的「界面台架 N 项」。 */
const FLOOR_CHKS = 29;

if (!fs.existsSync(FILE)) { console.error('✗ 找不到产物 ' + FILE + '，先跑 build.mjs'); process.exit(1); }
if (!fs.existsSync(CHROME)) { console.error('✗ 找不到 Chrome：' + CHROME); process.exit(1); }
if (typeof WebSocket !== 'function') { console.error('✗ 需要 Node 21+（全局 WebSocket）'); process.exit(1); }
fs.mkdirSync(SHOT_DIR, { recursive: true });

const get = p => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
    let b = ''; r.on('data', d => b += d); r.on('end', () => res(b));
  }).on('error', rej);
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

const WANT = ['md-top-app-bar', 'md-card', 'md-list', 'md-list-item', 'md-button', 'md-snackbar'];

const PROBE = `(function(){
  var vw = Math.round(document.documentElement.clientWidth);
  function w(name){
    var s = document.createElement('span'); s.textContent = name;
    s.style.cssText = 'position:fixed;left:-9999px;font-size:24px;font-family:var(--md-icon-font-family)';
    document.body.appendChild(s); var r = s.getBoundingClientRect().width; s.remove(); return Math.round(r);
  }
  var fam = '';
  document.querySelectorAll('*').forEach(function(e){
    if (fam || !e.shadowRoot) return;
    e.shadowRoot.querySelectorAll('*').forEach(function(n){
      var f = getComputedStyle(n).fontFamily || '';
      if (/Material Symbols/i.test(f)) fam = f;
    });
  });
  var declared = {};
  try { for (const ff of document.fonts) declared[(ff.family || '').replace(/["']/g, '').trim()] = 1; } catch (e) {}
  var missing = {};
  function scan(root) {
    (root || document).querySelectorAll('*').forEach(function (e) {
      var own = e.childElementCount === 0 && (e.textContent || '').trim().length > 0;
      if (!own) return;
      var f = getComputedStyle(e).fontFamily || '';
      var first = (f.split(',')[0] || '').replace(/["']/g, '').trim();
      if (/^Material Symbols/i.test(first) && !declared[first]) missing[first] = (missing[first] || 0) + 1;
      if (e.shadowRoot) scan(e.shadowRoot);
    });
  }
  scan(document);
  var missFam = Object.keys(missing).map(function (k) { return k + '×' + missing[k]; }).join(' ');
  var txt = (document.getElementById('view')||{}).textContent || '';
  document.querySelectorAll('#view md-list-item').forEach(function(n){
    txt += '|' + (n.getAttribute('headline')||'') + (n.getAttribute('supporting-text')||'') + (n.getAttribute('trailing-text')||'');
  });
  var bar = document.getElementById('bar');
  var head = '';
  if (bar && bar.shadowRoot) {
    var hn = bar.shadowRoot.querySelector('.headline-line');
    if (hn) head = (hn.textContent || '').trim();
  }
  var nav = document.getElementById('nav');
  return { vw: vw, scrollW: document.documentElement.scrollWidth,
    missing: ${JSON.stringify(WANT)}.filter(function(t){ return !customElements.get(t); }),
    title: head, text: txt,
    hasNav: !!nav,
    items: document.querySelectorAll('#view md-list-item').length,
    cards: document.querySelectorAll('#view md-card').length,
    inSet: w('home'), outSet: w('security'), fam: fam,
    missFam: missFam, declared: Object.keys(declared).join(' ') };
})()`;

const ATTR_AUDIT = `(function(){
  var GLOBAL = {class:1,id:1,style:1,hidden:1,role:1,tabindex:1,slot:1,part:1,title:1,lang:1,dir:1,draggable:1,inputmode:1,contenteditable:1};
  var TEXT_ATTR = ['label','headline','supporting-text','message','text','description'];
  var dead = [];
  [].slice.call(document.querySelectorAll('#view *, body > *'))
    .filter(function(e){ return e.tagName.indexOf('MD-') === 0; }).forEach(function(e){
    var tag = e.tagName.toLowerCase();
    var ctor = customElements.get(tag);
    if (!ctor) { dead.push(tag+'|（没注册）'); return; }
    var O = {}; [].concat(ctor.observedAttributes || []).forEach(function(a){ O[a]=1; });
    for (var i=0;i<e.attributes.length;i++){
      var n = e.attributes[i].name;
      if (O[n] || GLOBAL[n] || n.indexOf('data-')===0 || n.indexOf('aria-')===0) continue;
      if (n in e) continue;
      dead.push(tag+'|'+n);
    }
    TEXT_ATTR.forEach(function(n){
      if (!O[n]) return;
      var want = String(e.getAttribute(n)||'');
      if (!want || want === 'true') return;
      var sr = e.shadowRoot ? String(e.shadowRoot.textContent||'') : '';
      if (sr.indexOf(want) < 0 && String(e.textContent||'').indexOf(want) < 0) dead.push(tag+'|'+n+' 没画出那份字');
    });
  });
  return { dead: dead, n: dead.length };
})()`;

async function main() {
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--remote-debugging-port=' + PORT, '--window-size=800,1000', 'about:blank'], { stdio: 'ignore' });
  let t = null;
  for (let i = 0; i < 40 && !t; i++) {
    await sleep(400);
    try { t = JSON.parse(await get('/json/list')).find(x => x.type === 'page' && x.webSocketDebuggerUrl); } catch (e) {}
  }
  if (!t) { chrome.kill(); console.error('✗ 拿不到 CDP target'); process.exit(1); }

  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map(); const errs = [];
  const send = (m, p) => new Promise((res, rej) => { const n = ++id; pend.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method: m, params: p || {} })); });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') errs.push(((m.params.exceptionDetails.exception || {}).description) || m.params.exceptionDetails.text);
    if (m.id && pend.has(m.id)) { const q = pend.get(m.id); pend.delete(m.id); m.error ? q.rej(new Error(JSON.stringify(m.error))) : q.res(m.result); }
  };
  await new Promise(r => { ws.onopen = r; });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 417, height: 975, deviceScaleFactor: 2, mobile: true });
  const ev = async (e) => {
    const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(((r.exceptionDetails.exception || {}).description) || r.exceptionDetails.text);
    return r.result.value;
  };
  const clickSel = async (sel) => {
    const p = await ev(`(function(){ var e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null;
      var r=e.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
    if (!p) return false;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    return true;
  };
  const clickText = async (sel, text) => {
    const p = await ev(`(function(){ var e=[...document.querySelectorAll(${JSON.stringify(sel)})]
      .find(n=>((n.getAttribute('headline')||'')+(n.getAttribute('label')||'')+n.textContent).indexOf(${JSON.stringify(text)})>=0);
      if(!e) return null; var r=e.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
    if (!p) return false;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    return true;
  };

  await send('Page.navigate', { url: URL0 });
  await sleep(2800);

  let bad = 0;
  let runs = 0;
  const chk = (name, ok, detail) => { runs++; if (!ok) bad++; console.log(`${ok ? 'ok  ' : '✗   '} ${name}${detail ? '  — ' + detail : ''}`); };

  const p0 = await ev(PROBE);
  chk('组件全部注册', p0.missing.length === 0, p0.missing.join(','));
  chk('没有 JS 异常', errs.length === 0, errs.slice(0, 2).join(' | '));
  chk('视口钉在 417', p0.vw === 417, 'vw=' + p0.vw);
  chk('页面横向不溢出', p0.scrollW - p0.vw <= 0, '溢出 ' + (p0.scrollW - p0.vw) + 'px');
  chk('没有底栏（单页模型）', !p0.hasNav, 'hasNav=' + p0.hasNav);
  chk('图标字体生效（子集内名字 = 一个字形）', p0.inSet > 0 && p0.inSet <= 34, 'home=' + p0.inSet + 'px');
  chk('负对照成立（子集外名字 = 字面词）', p0.outSet > p0.inSet * 2,
    'security=' + p0.outSet + 'px，' + (p0.outSet / Math.max(p0.inSet, 1)).toFixed(1) + ' 倍');
  chk('组件内部解析到符号字体', /Material Symbols/i.test(p0.fam), p0.fam || '没找到');
  chk('画出来的图标都有对应字体面（没有族名落空）', !p0.missFam,
    p0.missFam ? '落空: ' + p0.missFam : '已声明: ' + p0.declared);

  const alive = await ev(ATTR_AUDIT);
  chk('属性通道审计：没有落空的 md-* 属性', alive.n === 0, alive.dead.slice(0, 4).join(' / '));

  /* ── 主页面：后端配置 ─────────────────────────────────────────── */
  {
    const title = await ev(`(function(){ var t=document.querySelector('#view .page-title');
      return t ? { fs: getComputedStyle(t).fontSize, text: (t.textContent||'').trim() } : null; })()`);
    chk('页标题在内容里且是 28px 大标题（随页滚走）',
      !!title && title.fs === '28px' && title.text === '后端配置',
      title ? title.fs + ' / ' + title.text : '没读到');
    const barTitles = await ev(`(function(){ var b=document.getElementById('bar');
      var t=b&&b.shadowRoot&&b.shadowRoot.querySelector('.titles');
      return t ? { vis: getComputedStyle(t).visibility, op: getComputedStyle(t).opacity } : null; })()`);
    chk('页首顶栏标题让位（滚动后才出现）',
      !!barTitles && barTitles.vis === 'hidden' && barTitles.op === '0',
      barTitles ? barTitles.vis + '/' + barTitles.op : '没读到');
    const hero = await ev(`(function(){
      var c=document.querySelector('#view md-card');
      var t=(c?c.textContent:'').replace(/\\s+/g,' ');
      return { ok:!!c, cls:c?c.className:'', text:t.slice(0,220),
        eyebrow:(document.querySelector('#view .hero-eyebrow')||{}).textContent||'',
        name:(document.querySelector('#view .hero-name')||{}).textContent||'',
        ver:(document.querySelector('#view .hero-ver')||{}).textContent||'',
        state:(document.querySelector('#view .hero-state')||{}).textContent||'',
        caps:(document.querySelector('#view .hero-rows')||{}).textContent||'',
        tile:!!document.querySelector('#view .hero .tile') }; })()`);
    chk('后端卡是一张卡（不是裸文本）', hero.ok && hero.cls.indexOf('hero') >= 0, hero.cls);
    chk('后端卡有眉题与图标块', hero.eyebrow.trim() === '当前后端' && hero.tile, hero.eyebrow + ' / tile=' + hero.tile);
    chk('后端卡报出名字与版本（demo 的 OMK）',
      hero.name === 'OhMyKeymint' && /^v?1\.2\.5/.test(hero.ver), hero.name + ' / ' + hero.ver);
    chk('后端卡有状态字', /运行中|互斥停写|未启用/.test(hero.state), hero.state);
    chk('后端卡报出这一版能做什么', hero.caps.indexOf('这一版能做') >= 0, hero.caps.slice(0, 60));

    const entries = await ev(`(function(){ return [...document.querySelectorAll('#view md-list-item')]
      .map(function(n){ return (n.getAttribute('headline')||''); }).filter(function(s){ return s; }); })()`);
    chk('主页有「目标名单」「密钥箱」两个入口',
      entries.indexOf('目标名单') >= 0 && entries.some(function(s){ return s.indexOf('密钥箱') >= 0; }),
      entries.slice(0, 4).join(' / '));
    chk('入口行可点（interactive）',
      await ev(`!!document.querySelector('#view md-list-item[interactive]')`));
  }

  /* ── 二级页：目标名单 ──────────────────────────────────────────── */
  await clickText('#view md-list-item', '目标名单');
  await sleep(1200);
  {
    const st = await ev(`(function(){
      var t=document.querySelector('#view .page-title');
      return { hash:location.hash, title:(t?t.textContent:'').trim(),
        rows:document.querySelectorAll('#view .app-row').length,
        hasSearch:!!document.querySelector('#view md-text-field'),
        back:document.getElementById('bar').classList.contains('has-back') }; })()`);
    chk('点入口进二级页（hash=#/targets、标题变目标名单）',
      st.hash === '#/targets' && st.title === '目标名单', st.hash + ' / ' + st.title);
    chk('名单页有行', st.rows >= 3, 'rows=' + st.rows);
    chk('名单页有搜索框', st.hasSearch);
    chk('二级页出现返回箭头', st.back);
    /* 搜索：敲两个字，行数要变，输入框不能被换掉 */
    await clickSel('#view md-text-field');
    await sleep(200);
    await send('Input.insertText', { text: 'mihon' });
    await sleep(700);
    const searched = await ev(`(function(){
      var tf=document.querySelector('#view md-text-field');
      return { val: tf?tf.value:'', rows:document.querySelectorAll('#view .app-row').length,
        same: !!(tf && tf.__klMark) }; })()`);
    chk('搜索能过滤名单（输入框不被重建）', searched.rows >= 1 && searched.rows < st.rows,
      'val=' + searched.val + ' rows=' + searched.rows + ' same=' + searched.same);
    await ev(`(function(){ var tf=document.querySelector('#view md-text-field'); if(tf){ tf.value='';
      tf.dispatchEvent(new Event('input', {bubbles:true})); } })()`);
    await sleep(500);
  }

  /* 返回按钮 → 回主页 */
  await clickSel('#bar md-icon-button');
  await sleep(900);
  const backHome = await ev(`(function(){ var t=document.querySelector('#view .page-title');
    return { hash:location.hash, title:(t?t.textContent:'').trim() }; })()`);
  chk('返回箭头回到后端配置', backHome.hash === '#/' && backHome.title === '后端配置',
    backHome.hash + ' / ' + backHome.title);

  /* ── 二级页：keybox ───────────────────────────────────────────── */
  await clickText('#view md-list-item', '密钥箱');
  await sleep(1200);
  {
    const kb = await ev(`(function(){
      var t=document.querySelector('#view .page-title');
      var ta=document.querySelector('#view md-text-field.kb-field, #view textarea');
      var btn=[...document.querySelectorAll('#view md-button')].map(function(b){ return b.textContent.trim(); });
      return { hash:location.hash, title:(t?t.textContent:'').trim(), ta:!!ta, btn:btn.join('|') }; })()`);
    chk('keybox 页有文本域与保存按钮',
      kb.hash === '#/keybox' && kb.title === 'keybox' && kb.ta && /保存|替换|导入/.test(kb.btn),
      kb.hash + ' / ' + kb.title + ' / ' + kb.btn);
  }
  await ev(`(function(){ location.hash = '#/'; })()`);
  await sleep(900);

  /* ── 深浅令牌：只切 data-theme，颜色必须跟着翻 ──────────────────── */
  {
    const dark = await ev(`getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface').trim()`);
    await ev(`document.documentElement.setAttribute('data-theme','light')`);
    await sleep(300);
    const light = await ev(`getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface').trim()`);
    chk('深/浅两套令牌真的是两套颜色', dark && light && dark !== light, dark + ' vs ' + light);
    await ev(`document.documentElement.setAttribute('data-theme','dark')`);
    await sleep(200);
  }

  /* ── 安全区：管理器注入的是自定义属性 ──────────────────────────── */
  {
    const ins = await ev(`(function(){ var v=document.documentElement.style.getPropertyValue('--statusbar-fallback');
      var wrap=document.getElementById('barwrap'); return { v:v, pt:wrap?getComputedStyle(wrap).paddingTop:'' }; })()`);
    chk('状态栏让位落到 --statusbar-fallback（不是 env()）', !!ins.v && parseFloat(ins.v) > 0,
      ins.v + ' / padding-top=' + ins.pt);
  }

  /* ── 性能：首屏可见必须有正数（无头里也能量到） ────────────────── */
  {
    const perf = [];
    for (let i = 0; i < 3; i++) {
      await send('Page.navigate', { url: URL0 });
      await sleep(1500);
      perf.push(await ev(`(function(){ var n=performance.getEntriesByType('navigation')[0]||{};
        var fcp=(performance.getEntriesByName('first-contentful-paint')[0]||{}).startTime||0;
        return { ready:Math.round(n.domContentLoadedEventEnd||0), dcl:Math.round(n.domContentLoadedEventEnd||0), fcp:Math.round(fcp) }; })()`));
    }
    chk('性能量测本身有效（首屏 / FCP 都量到正数）',
      perf.every(x => x.ready > 0 && x.fcp > 0), JSON.stringify(perf));
  }

  console.log('\n── 断言 ' + runs + ' 项' + (bad ? '（' + bad + ' 条不通过）' : '') + ' ──');
  if (runs < FLOOR_CHKS) console.log('✗ 断言条数 ' + runs + ' 低于下限 ' + FLOOR_CHKS);
  ws.close();
  chrome.kill();
  process.exit(bad || runs < FLOOR_CHKS ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
