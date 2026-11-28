import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { collectSnapshot, diffSnapshots } from './diagnostics/snapshot.mjs';
import { readBoundedFile } from './diagnostics/input.mjs';
import { inspectCertificates } from './diagnostics/certificate.mjs';

const usage = `Usage:
  node tools/keylens-diag.mjs collect --serial DEVICE --out FILE
  node tools/keylens-diag.mjs diff BEFORE.json AFTER.json
  node tools/keylens-diag.mjs cert CHAIN [--roots ROOTS [--crl CRLS.pem]]`;
const json = value => JSON.stringify(value, null, 2) + '\n';

async function readSnapshot(path) {
  const data = await readBoundedFile(path, 'Snapshot');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch {
    throw new Error('Snapshot must contain valid UTF-8 JSON.');
  }
}

async function main([command, ...args]) {
  if (command === '--help' && args.length === 0) {
    console.log(usage);
    return;
  }
  if (command === 'collect') {
    const { values } = parseArgs({ args, options: { serial: { type: 'string' }, out: { type: 'string' } } });
    if (!values.out || !values.serial) throw new Error(usage);
    const snapshot = await collectSnapshot(values.serial);
    await writeFile(values.out, json(snapshot), { flag: 'wx', mode: 0o600 });
    return;
  }
  if (command === 'diff' && args.length === 2) {
    const [before, after] = await Promise.all(args.map(readSnapshot));
    process.stdout.write(json(diffSnapshots(before, after)));
    return;
  }
  if (command === 'cert') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true,
      options: { roots: { type: 'string' }, crl: { type: 'string' } } });
    if (positionals.length !== 1 || values.roots === '' || values.crl === '') throw new Error(usage);
    const result = await inspectCertificates(positionals[0], values.roots, values.crl);
    process.stdout.write(json(result));
    if ((values.roots && result.path_validation.status !== 'verified') ||
        (values.crl && result.revocation.status !== 'verified')) process.exitCode = 2;
    return;
  }
  throw new Error(usage);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`keylens-diag: ${error.code === 'EEXIST' ? 'Snapshot output already exists.' : error.message}`);
  process.exitCode = 1;
}
