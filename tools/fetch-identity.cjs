#!/usr/bin/env node
// Fetch the current Pixel Canary build metadata from Google's public endpoints
// and write a keylens-identity.prop.  This is our own implementation of the
// fingerprint refresh; it does not use PlayIntegrityFix.
//
// Usage:
//   KEYLENS_PROXY=http://127.0.0.1:7890 node tools/fetch-identity.cjs [--push]
//
// --push also copies the result to /data/adb/keylens/identity.prop and restarts
// the Play Store / DroidGuard processes over adb.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PRODUCTS = [
  'blazer_beta', 'mustang_beta', 'frankel_beta', 'rango_beta',
  'cubs_beta', 'grizzly_beta', 'kodiak_beta', 'yogi_beta',
  'caiman_beta', 'komodo_beta', 'comet_beta', 'tokay_beta', 'tegu_beta',
  'husky_beta', 'shiba_beta', 'akita_beta',
  'cheetah_beta', 'panther_beta', 'lynx_beta', 'felix_beta',
  'tangorpro_beta', 'bluejay_beta', 'oriole_beta', 'raven_beta',
];

const MODELS = {
  blazer: 'Pixel 10 Pro', mustang: 'Pixel 10 Pro XL', frankel: 'Pixel 10',
  rango: 'Pixel 10 Pro Fold', stallion: 'Pixel 10a',
  cubs: 'Pixel 11', grizzly: 'Pixel 11 Pro', kodiak: 'Pixel 11 Pro XL',
  yogi: 'Pixel 11 Pro Fold',
  caiman: 'Pixel 9 Pro', komodo: 'Pixel 9 Pro XL', comet: 'Pixel 9 Pro Fold',
  tokay: 'Pixel 9', tegu: 'Pixel 9a',
  husky: 'Pixel 8 Pro', shiba: 'Pixel 8', akita: 'Pixel 8a',
  cheetah: 'Pixel 7 Pro', panther: 'Pixel 7', lynx: 'Pixel 7a', felix: 'Pixel Fold',
  tangorpro: 'Pixel Tablet', bluejay: 'Pixel 6a', oriole: 'Pixel 6', raven: 'Pixel 6 Pro',
};

const INITIAL_SDK = {
  blazer: 36, mustang: 36, frankel: 36, rango: 36, stallion: 35,
  cubs: 37, grizzly: 37, kodiak: 37, yogi: 37,
  caiman: 34, komodo: 34, comet: 34, tokay: 34, tegu: 35,
  husky: 34, shiba: 34, akita: 34,
  cheetah: 33, panther: 33, lynx: 33, felix: 33, tangorpro: 33,
  bluejay: 32, oriole: 31, raven: 31,
};

function curlOnce(url, extra) {
  const args = ['-sSL', '-m', '60', '--http1.1', '--retry', '2', '--retry-delay', '1',
    '--retry-connrefused', '--tlsv1.2', ...extra];
  if (process.env.KEYLENS_PROXY) args.push('-x', process.env.KEYLENS_PROXY);
  args.push(url);
  return execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function curl(url, extra = []) {
  // 代理链路偶尔会在握手中途断掉（curl 35/56），curl 自己的 --retry 不管 TLS 错误，
  // 所以在这里做进程级重试；三次都失败才向上抛，调用方按「这个型号拿不到」跳过。
  let last = null;
  for (let i = 0; i < 3; i++) {
    try { return curlOnce(url, extra); } catch (e) {
      last = e;
      if (i < 2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
    }
  }
  throw last;
}

function flashKey() {
  const html = curl('https://flash.android.com');
  const match = html.match(/data-client-config="([^"]+)"/);
  if (!match) throw new Error('flash.android.com: client config not found');
  const decoded = match[1].replace(/&quot;/g, '"');
  const key = decoded.match(/"AIza[^"]+"/);
  if (!key) throw new Error('flash.android.com: API key not found');
  return key[0].slice(1, -1);
}

function builds(product, key) {
  const url = `https://content-flashstation-pa.googleapis.com/v1/builds?product=${product}&key=${key}`;
  const json = JSON.parse(curl(url, ['-H', 'Referer: https://flash.android.com']));
  return Array.isArray(json.flashstationBuild) ? json.flashstationBuild : [];
}

let bulletinHtml = null;

function bulletin() {
  // 安全公告页整轮只拉一次：代理链路在连续请求下容易握手失败，重复拉没有意义。
  if (bulletinHtml == null) {
    try { bulletinHtml = curl('https://source.android.com/docs/security/bulletin/pixel'); }
    catch (e) { bulletinHtml = ''; console.error(`bulletin unavailable: ${e.message}`); }
  }
  return bulletinHtml;
}

function securityPatch(canaryId) {
  const march = String(canaryId || '').match(/^canary-(\d{4})(\d{2})$/);
  if (!march) return '';
  const prefix = `${march[1]}-${march[2]}-`;
  const html = bulletin();
  const match = html.match(new RegExp(`<td>(${prefix}\\d{2})</td>`));
  return match ? match[1] : '';
}

function pick(product, list) {
  const canaries = list.filter((b) => b.previewMetadata && b.previewMetadata.canary === true);
  if (canaries.length === 0) return null;
  const active = canaries.filter((b) => b.previewMetadata.active === true);
  const pool = active.length ? active : canaries;
  pool.sort((a, b) => Number(b.buildId) - Number(a.buildId));
  return pool[0];
}

function main() {
  const push = process.argv.includes('--push');
  const catalog = process.argv.includes('--catalog');
  // --device=<codename> forces one product. PIFork v19 reports Google's new
  // prop check only passes bluejay/felix/tangorpro prints, plus Pixel 11
  // (SDK 37) prints when paired with an RKP keybox; blazer (SDK 36) + RKP is
  // not a passing pair, so an RKP setup wants --device=cubs (or grizzly/...).
  const deviceFlag = (process.argv.find((a) => a.startsWith('--device=')) || '').split('=')[1];
  let products = PRODUCTS;
  if (deviceFlag) {
    if (!MODELS[deviceFlag]) throw new Error(`unknown device ${deviceFlag}`);
    products = [`${deviceFlag}_beta`];
  }
  const key = flashKey();
  const patches = new Map();
  const entries = [];
  let chosen = null;
  for (const product of products) {
    let list;
    try {
      list = builds(product, key);
    } catch (error) {
      console.error(`skip ${product}: ${error.message}`);
      continue;
    }
    const build = pick(product, list);
    if (!build) continue;
    if (!chosen || Number(build.buildId) > Number(chosen.build.buildId)) {
      chosen = { product, build };
    }
    if (!catalog) continue;
    const device = product.replace(/_beta$/, '');
    const canaryId = build.previewMetadata.id;
    try {
      if (!patches.has(canaryId)) patches.set(canaryId, securityPatch(canaryId));
      const patch = patches.get(canaryId);
      const model = MODELS[device];
      const initialSdk = INITIAL_SDK[device];
      if (!patch || !model || !initialSdk) continue;
      const digits = patch.replace(/-/g, '');
      entries.push({
        id: device,
        label: `${model} · CANARY`,
        FINGERPRINT: `google/${product}/${device}:CANARY/${build.releaseCandidateName}/${build.buildId}:user/release-keys`,
        MANUFACTURER: 'Google',
        MODEL: model,
        SECURITY_PATCH: patch,
        OS_VERSION: process.env.KEYLENS_OS_VERSION || '170000',
        OS_PATCH: digits.slice(0, 6),
        VENDOR_PATCH: digits,
        BOOT_PATCH: digits,
        DEVICE_INITIAL_SDK_INT: initialSdk,
        PROP_OVERRIDES: '',
        spoofBuild: true,
        spoofProps: true,
        spoofVendingBuild: true,
      });
    } catch (error) {
      console.error(`catalog skip ${product}: ${error.message}`);
    }
  }
  if (!chosen) throw new Error('no canary build found');

  if (catalog) {
    entries.sort((a, b) => String(b.SECURITY_PATCH).localeCompare(String(a.SECURITY_PATCH))
      || String(a.MODEL).localeCompare(String(b.MODEL)));
    // 网络抖动会让整轮只拿到几条；宁可不写，也别拿半份目录覆盖掉好的那份。
    const MIN = Number(process.env.KEYLENS_MIN_ENTRIES || 8);
    if (entries.length < MIN) {
      throw new Error(`catalog only ${entries.length} entries (<${MIN}); keeping existing identities.json`);
    }
    const doc = { version: 1, updated: new Date().toISOString().slice(0, 10), entries };
    const out = path.join(__dirname, '..', 'identities.json');
    fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
    console.log(`catalog: ${entries.length} entries -> ${out}`);
    for (const e of entries) console.log(`  ${e.MODEL}  ${e.SECURITY_PATCH}`);
    // 发布前刷新一次，模块内置身份就不会停留在旧补丁。
    const top = entries[0];
    if (top) {
      const keys = ['FINGERPRINT', 'MANUFACTURER', 'MODEL', 'SECURITY_PATCH', 'OS_VERSION',
        'OS_PATCH', 'VENDOR_PATCH', 'BOOT_PATCH', 'DEVICE_INITIAL_SDK_INT'];
      const prop = keys.map((k) => `${k}=${top[k]}`)
        .concat(['spoofBuild=true', 'spoofProps=true', 'spoofVendingBuild=true', '']).join('\n');
      const modProp = path.join(__dirname, '..', 'module', 'identity.prop');
      fs.writeFileSync(modProp, prop);
      console.log(`module identity refreshed: ${top.MODEL} ${top.SECURITY_PATCH} -> ${modProp}`);
    }
    if (!push) return;
  }

  const { product, build } = chosen;
  const device = product.replace(/_beta$/, '');
  const canaryId = build.previewMetadata.id;
  const patch = securityPatch(canaryId);
  if (!patch) throw new Error(`security patch not found for ${canaryId}`);
  const model = MODELS[device];
  const initialSdk = INITIAL_SDK[device];
  if (!model || !initialSdk) throw new Error(`unknown device ${device}`);

  const digits = patch.replace(/-/g, '');
  const osPatch = digits.slice(0, 6);
  const osVersion = process.env.KEYLENS_OS_VERSION || '170000';
  const fingerprint =
    `google/${product}/${device}:CANARY/${build.releaseCandidateName}/${build.buildId}:user/release-keys`;
  const prop = [
    `FINGERPRINT=${fingerprint}`,
    'MANUFACTURER=Google',
    `MODEL=${model}`,
    `SECURITY_PATCH=${patch}`,
    `OS_VERSION=${osVersion}`,
    `OS_PATCH=${osPatch}`,
    `VENDOR_PATCH=${digits}`,
    `BOOT_PATCH=${digits}`,
    `DEVICE_INITIAL_SDK_INT=${initialSdk}`,
    'spoofBuild=true',
    'spoofProps=true',
    'spoofVendingBuild=true',
    '',
  ].join('\n');

  const out = path.join(__dirname, '..', 'native', 'out', 'keylens-identity.prop');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, prop);
  console.log(prop.trim());
  console.log(`written: ${out}`);

  if (push) {
    execFileSync('adb', ['push', out, '/data/local/tmp/keylens-identity.prop'], { stdio: 'inherit' });
    execFileSync('adb', ['shell', [
      'mkdir -p /data/adb/keylens',
      'cp -f /data/local/tmp/keylens-identity.prop /data/adb/keylens/identity.prop',
      'chown root:root /data/adb/keylens/identity.prop',
      'chmod 600 /data/adb/keylens/identity.prop',
      '[ -f /data/adb/keylens-identity.prop ] && cp -f /data/adb/keylens/identity.prop /data/adb/keylens-identity.prop || true',
      'am force-stop com.android.vending',
      'p=$(pidof com.google.android.gms.unstable); [ -n "$p" ] && kill $p',
      'monkey -p com.android.vending -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1',
    ].join('; ')], { stdio: 'inherit' });
    console.log('pushed and GMS/vending restarted');
  }
}

main();
