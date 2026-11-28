#!/usr/bin/env node
// SPDX-License-Identifier: MIT
//
// Inspect an Android keybox XML without printing private key material.
// Useful before rotating the KeyLens keybox: Play Integrity only accepts a
// chain that reaches Google's *genuine* attestation root (pinned by root public
// key / SPKI, not by cert fingerprint or subject string) with valid signatures
// at every link.
//
// Usage: KEYLENS_PROXY=http://127.0.0.1:7890 node tools/check-keybox.cjs <keybox.xml>

const fs = require('fs');
const { verifyKeybox, checkRevocation } = require('./keybox-verify.cjs');

const file = process.argv[2];
if (!file) {
  console.error('usage: node tools/check-keybox.cjs <keybox.xml>');
  process.exit(2);
}

const xml = fs.readFileSync(file, 'utf8');
const proxy = process.env.KEYLENS_PROXY;
const { blocks, googleRoot, notAfter, liveFetch } = verifyKeybox(xml, { proxy });
if (blocks.length === 0) {
  console.error('no <Key algorithm="..."> blocks found');
  process.exit(1);
}

const allSerials = [];
for (const b of blocks) {
  console.log(`== ${b.algorithm} (${b.certCount} certs)`);
  console.log(`  key matches leaf: ${b.keyMatches}`);
  console.log(`  chain signatures valid: ${b.chainValid}`);
  console.log(`  root self-signed: ${b.rootSelfSigned}`);
  console.log(`  root fp256: ${b.rootFp}`);
  console.log(`  root spki256: ${b.rootSpki}`);
  console.log(`  leaf notAfter: ${b.notAfter ? new Date(b.notAfter).toISOString() : 'n/a'}`);
  console.log(`  google_root (pinned): ${b.googleRoot ? 'yes' : 'NO'}`);
  allSerials.push(...b.serials);
}

const rev = checkRevocation(allSerials, proxy);
if (rev.checked) {
  console.log(`\nrevocation list: ${rev.total} entries; revoked serials: ${rev.revoked.length ? rev.revoked.join(', ') : 'none'}`);
} else {
  console.log('\nrevocation list: not fetched (network); public list is partial anyway');
}
console.log(`live Google root fetch: ${liveFetch ? 'ok' : 'fallback to hardcoded pins'}`);
console.log(`\ngoogle_root: ${googleRoot ? 'yes' : 'NO — Play Integrity will reject this chain'}`);
if (notAfter) {
  const days = (notAfter - Date.now()) / 86400000;
  console.log(`expires: ${new Date(notAfter).toISOString()} (${days.toFixed(1)} days from now)`);
}
process.exit(googleRoot && rev.revoked.length === 0 ? 0 : 1);