#!/usr/bin/env node
// SPDX-License-Identifier: MIT
//
// Validate a keybox, add it to the on-device pool, and hot-swap it into the
// running KeyLens backend.  Requires adb root.  The private key is pushed to
// /data/adb/keylens/keyboxes (root-only, 0600); it is never printed.
//
// Usage: node tools/install-keybox.cjs path/to/keybox.xml

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { verifyKeybox, checkRevocation } = require('./keybox-verify.cjs');

const file = process.argv[2];
if (!file) {
  console.error('usage: node tools/install-keybox.cjs <keybox.xml>');
  process.exit(2);
}

const xml = fs.readFileSync(file, 'utf8');
const proxy = process.env.KEYLENS_PROXY;
const { blocks, googleRoot, notAfter, liveFetch } = verifyKeybox(xml, { proxy });
if (blocks.length === 0) throw new Error('no <Key algorithm="..."> blocks');

for (const b of blocks) {
  console.log(`== ${b.algorithm}: leaf notAfter=${b.notAfter ? new Date(b.notAfter).toISOString() : 'n/a'} keyMatches=${b.keyMatches} chainValid=${b.chainValid} googleRoot=${b.googleRoot}`);
}
console.log(`live Google root fetch: ${liveFetch ? 'ok' : 'fallback to hardcoded pins'}`);

if (!googleRoot) {
  console.error('NOT a genuine Google-rooted keybox (root public key pinned + chain signatures); Play Integrity will reject it');
  process.exit(1);
}
if (!blocks.some((b) => b.keyMatches)) {
  console.error('private key does not match the leaf certificate');
  process.exit(1);
}
const serials = blocks.flatMap((b) => b.serials);
const rev = checkRevocation(serials, proxy);
if (rev.checked) {
  console.log(`revocation list: ${rev.total} entries; revoked: ${rev.revoked.length ? rev.revoked.join(', ') : 'none'}`);
  if (rev.revoked.length) {
    console.error('keybox certificate is on Google\'s revocation list; refusing to install');
    process.exit(1);
  }
} else {
  console.log('revocation list: not fetched (network); installing without revocation check');
}
if (notAfter && notAfter < Date.now()) {
  console.error('keybox leaf is already expired; refusing to install');
  process.exit(1);
}

const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const name = `${sha.slice(0, 16)}.xml`;
console.log(`sha256=${sha}`);
console.log(`pool name=${name} notAfter=${new Date(notAfter).toISOString()}`);

function adb(args, options = {}) {
  return execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
}

adb(['root']);
adb(['wait-for-device']);
adb(['shell', 'mkdir -p /data/adb/keylens/keyboxes; chmod 700 /data/adb/keylens /data/adb/keylens/keyboxes']);
adb(['push', file, '/data/local/tmp/keylens-keybox.xml']);
adb(['shell', [
  `cp -f /data/local/tmp/keylens-keybox.xml /data/adb/keylens/keyboxes/${name}`,
  `chown root:root /data/adb/keylens/keyboxes/${name}`,
  `chmod 600 /data/adb/keylens/keyboxes/${name}`,
].join('; ')]);

let manifest = '';
try {
  manifest = adb(['shell', 'cat /data/adb/keylens/keyboxes/manifest.tsv']);
} catch {
  manifest = '';
}
const lines = manifest.split('\n').filter((line) => {
  const parts = line.split('\t');
  return parts.length === 3 && parts[0] !== sha;
});
lines.push(`${sha}\t${notAfter}\t${name}`);
const manifestFile = path.join(os.tmpdir(), 'keylens-keyboxes.tsv');
fs.writeFileSync(manifestFile, lines.join('\n') + '\n');
adb(['push', manifestFile, '/data/local/tmp/keylens-keyboxes.tsv']);
adb(['shell', [
  'cp -f /data/local/tmp/keylens-keyboxes.tsv /data/adb/keylens/keyboxes/manifest.tsv',
  'chown root:root /data/adb/keylens/keyboxes/manifest.tsv',
  'chmod 600 /data/adb/keylens/keyboxes/manifest.tsv',
  'cp -f /data/local/tmp/keylens-keybox.xml /data/misc/keystore/.kl-keybox.xml',
  'chown keystore:keystore /data/misc/keystore/.kl-keybox.xml',
  'chmod 600 /data/misc/keystore/.kl-keybox.xml',
  'chcon u:object_r:keystore_data_file:s0 /data/misc/keystore/.kl-keybox.xml',
  'touch /data/misc/keystore/.kl-keybox.xml',
  'rm -f /data/local/tmp/keylens-keybox.xml /data/local/tmp/keylens-keyboxes.tsv',
].join('; ')]);

console.log('installed; the running hook reloads the keybox within ~2s');
