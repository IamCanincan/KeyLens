#!/usr/bin/env node
/**
 * 检查 keybox 里的证书是否在 Google 的吊销名单里。
 *
 *   node tools/keybox-revocation.mjs [keybox.xml]
 *
 * 数据源：https://android.googleapis.com/attestation/status（Google 官方的
 * attestation 证书吊销列表，JSON 里 revocations 的键是证书序列号的十六进制）。
 * 走代理：环境变量 HTTPS_PROXY / 参数 --proxy 都行。
 */
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
let proxy = process.env.HTTPS_PROXY || process.env.https_proxy || '';
let file = 'native/out/keybox.xml';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--proxy') proxy = args[++i] ?? proxy;
  else file = args[i];
}

function curl(url) {
  const base = ['-fsSL', '--max-time', '30'];
  if (proxy) base.push('-x', proxy);
  let last;
  // 有的代理只接受默认协商，有的只吃 HTTP/1.1；两种都试。
  for (const extra of [[], ['--http1.1'], [], ['--http1.1']]) {
    try {
      return execFileSync('curl', [...base, ...extra, url], { encoding: 'utf8', maxBuffer: 32 << 20 });
    } catch (e) {
      last = e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }
  }
  throw last;
}

const xml = readFileSync(file, 'utf8');
const pems = [...xml.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)]
  .map(m => m[1].replace(/[^A-Za-z0-9+/=]/g, ''))
  .filter(b => b.length > 64)
  .map(b => `-----BEGIN CERTIFICATE-----\n${b.replace(/(.{64})/g, '$1\n').trim()}\n-----END CERTIFICATE-----\n`);
if (!pems.length) {
  console.error(`keybox: 没找到证书（${file}）`);
  process.exit(2);
}

const certs = pems.map(pem => new X509Certificate(pem));
const norm = s => (s || '').replace(/^0x/i, '').replace(/^0+(?=[0-9a-f])/i, '').toUpperCase();

let status;
try {
  status = JSON.parse(curl('https://android.googleapis.com/attestation/status'));
} catch (e) {
  console.error(`status: 拉取失败（${e.message.split('\n')[0]}）`);
  console.error('  提示：PC 侧代理可用时加 --proxy http://127.0.0.1:7890');
  process.exit(2);
}

const entries = status.entries || status.revocations || {};
const bySerial = new Map();
for (const [serial, info] of Object.entries(entries)) bySerial.set(norm(serial), info);

const cn = s => (s || '').split('\n').find(l => l.startsWith('CN='))?.slice(3) ?? s;
let revoked = 0;
certs.forEach((c, i) => {
  const serial = norm(c.serialNumber);
  const hit = bySerial.get(serial);
  const expire = new Date(c.validTo);
  const days = Math.floor((expire - Date.now()) / 86400000);
  const name = i === 0 ? '叶' : (i === certs.length - 1 ? '根' : `CA${i}`);
  if (hit) revoked++;
  const reason = hit ? `  ← 已吊销(${hit.reason || 'unspecified'})` : '';
  console.log(`${hit ? 'REVOKED' : 'ok     '} ${name} ${cn(c.subject)}  序列号=${serial.slice(0, 16)}… 到期=${c.validTo.slice(0, 10)}(${days} 天)${reason}`);
});
console.log(`\n名单条目 ${bySerial.size} 条，本 keybox ${certs.length} 张，命中吊销 ${revoked} 张`);
process.exit(revoked ? 1 : 0);
