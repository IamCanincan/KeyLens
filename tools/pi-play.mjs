#!/usr/bin/env node
/**
 * Play 商店自带的完整性检查：头像 → 设置 → 常规 → 开发者选项 → 检查完整性。
 *
 *   node tools/pi-play.mjs [--wait 40]
 *
 * 需要手机已解锁（Play 商店不能从锁屏启动）。除头像按钮（无文字，按坐标）外，
 * 其余步骤都按 dump 里的中文找，不怕版本更新后坐标漂移。
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const ADB = process.env.ADB || 'adb';
const wi = process.argv.indexOf('--wait');
const wait = wi > 0 ? Number(process.argv[wi + 1]) || 40 : 40;
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function adb(args) {
  return execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 32 << 20 });
}
const sh = cmd => adb(['shell', cmd]);

let lastDump = [];
function nodes() {
  try { sh('uiautomator dump /sdcard/ui.xml'); } catch { return lastDump; }
  let xml = '';
  try { xml = sh('cat /sdcard/ui.xml'); } catch { return lastDump; }
  try { writeFileSync('dist/ui.xml', xml); } catch {}
  const out = [];
  for (const m of xml.matchAll(/<node\b([^>]*)>/g)) {
    const a = m[1];
    const pick = k => (a.match(new RegExp(`${k}="([^"]*)"`)) || [])[1] ?? '';
    const text = pick('text') || pick('content-desc');
    const b = (pick('bounds').match(/\d+/g) || []).map(Number);
    if (!text || b.length < 4) continue;
    out.push({ text, x: Math.round((b[0] + b[2]) / 2), y: Math.round((b[1] + b[3]) / 2) });
  }
  if (out.length) lastDump = out;
  return out;
}

function find(pattern, where = null) {
  const re = new RegExp(pattern);
  return (where ?? nodes()).filter(n => re.test(n.text));
}

function tap(pattern, opts = {}) {
  const { tries = 4, last = false } = opts;
  for (let i = 0; i < tries; i++) {
    const hits = find(pattern);
    if (hits.length) {
      const t = last ? hits[hits.length - 1] : hits[0];
      sh(`input tap ${t.x} ${t.y}`);
      sleep(1300);
      return t;
    }
    sleep(800);
  }
  return null;
}

function swipeUp() {
  sh('input swipe 822 3000 822 900 400');
  sleep(1200);
}

function fail(why) {
  console.error(`play: ${why}`);
  const t = nodes().slice(0, 40).map(n => `  ${n.x},${n.y}  ${n.text}`).join('\n');
  console.error(t || '  (UI 树是空的)');
  process.exit(4);
}

// 0) 唤醒 + 解锁检查
sh('input keyevent KEYCODE_WAKEUP');
sleep(700);
if (/isKeyguardShowing=true/.test(sh('dumpsys window | grep isKeyguardShowing'))) {
  fail('手机还锁着，先解锁再跑');
}

// 1) 起 Play 商店（先杀掉：它可能停在上次的开发者选项页，头像不在那个页面上）
sh('am force-stop com.android.vending');
sleep(900);
sh('am start -n com.android.vending/com.google.android.finsky.activities.MainActivity');
sleep(5000);
if (!/vending/.test(sh('dumpsys window | grep mCurrentFocus'))) fail('Play 商店没起来');

// 2) 右上角头像（图标没有文字，按坐标）→ 账号面板 → 设置
function openAccountPanel() {
  sh('input tap 1450 221');
  sleep(1800);
  if (find('付款和订阅|礼品卡').length) return true;
  // 有的版本账号面板收起在底部导航「我」里
  tap('^我$');
  sh('input tap 1450 221');
  sleep(1500);
  return find('付款和订阅|礼品卡').length > 0;
}
let panel = openAccountPanel();
if (!panel) {
  // 第二次机会：重新冷启一遍（首页头像坐标只在首页有效）
  sh('am force-stop com.android.vending');
  sleep(900);
  sh('am start -n com.android.vending/com.google.android.finsky.activities.MainActivity');
  sleep(5000);
  panel = openAccountPanel();
}
if (!panel) fail('账号面板没打开');
for (let i = 0; i < 3 && !find('^设置$').length; i++) swipeUp();
if (!tap('^设置$')) fail('找不到「设置」');
sleep(1200);

// 3) 常规 → 开发者选项 → 检查完整性
if (!tap('^常规$')) fail('找不到「常规」');
sleep(600);
for (let i = 0; i < 4 && !find('开发者选项').length; i++) swipeUp();
let ok = false;
for (let attempt = 0; attempt < 2 && !ok; attempt++) {
  if (tap('开发者选项')) {
    ok = !!find('内部应用分享|Play Integrity');
  }
  if (!ok) {
    sh('input keyevent KEYCODE_BACK');
    sleep(1200);
    for (let i = 0; i < 2 && !find('开发者选项').length; i++) swipeUp();
  }
}
if (!ok) fail('进不去「开发者选项」');
sleep(800);
let checked = tap('检查完整性');
if (!checked) {
  swipeUp();
  checked = tap('检查完整性');
}
if (!checked) fail('找不到「检查完整性」');

// 4) 等判定
const deadline = Date.now() + wait * 1000;
while (Date.now() < deadline) {
  const hits = find('Labels:');
  if (hits.length) {
    const line = hits[0].text;
    const green = ['BASIC', 'DEVICE', 'STRONG'].filter(k => line.includes(k));
    console.log(`play: ${line}`);
    console.log(`play: ${green.length}/3 [${green.join(' ')}]`);
    try {
      sh('uiautomator dump /sdcard/pi-play.xml');
      adb(['pull', '/sdcard/pi-play.xml', 'dist/pi-play.xml']);
      const png = adb(['exec-out', 'screencap', '-p']);
      writeFileSync('dist/pi-play.png', Buffer.from(png, 'binary'));
    } catch {}
    process.exit(green.length === 3 ? 0 : 1);
  }
  sleep(1500);
}
fail('等不到判定（Labels:）');
