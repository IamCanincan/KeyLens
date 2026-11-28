import assert from 'node:assert/strict';
import { collectSnapshot, diffSnapshots } from '../tools/diagnostics/snapshot.mjs';

const listing = [
  'ro.product.cpu.abi\tarm64-v8a',
  'ro.product.manufacturer\tExample',
  'ro.product.model\tExample phone',
  'ro.build.version.release\t15',
  'ro.build.version.sdk',
  'ro.build.version.security_patch\t',
].join('\r\n');
let calls = 0;
const snapshot = await collectSnapshot('synthetic-device', async (file, args) => {
  calls += 1;
  assert.equal(file, 'adb');
  assert.deepEqual(args.slice(0, 4), ['-s', 'synthetic-device', 'shell', '-T']);
  return { stdout: listing };
});
assert.equal(calls, 1);
assert.equal(snapshot.fields.find(field => field.id === 'android.sdk').status, 'error');
assert.equal(snapshot.fields.find(field => field.id === 'android.security_patch').status, 'unavailable');
assert.ok(!JSON.stringify(snapshot).includes('synthetic-device'));
const after = structuredClone(snapshot);
after.collected_at = '2026-01-02T00:00:00.000Z';
assert.deepEqual(diffSnapshots(snapshot, after).changes, []);
after.fields.find(field => field.id === 'android.model').value = 'Updated model';
const patch = after.fields.find(field => field.id === 'android.security_patch');
patch.status = 'ok';
patch.value = '2026-01-01';
delete patch.reason;
after.fields.shift();
after.fields.push({ id: 'android.future', status: 'unsupported', source: 'fixture' });
assert.deepEqual(diffSnapshots(snapshot, after).changes.map(({ id, change }) => [id, change]), [
  ['android.abi', 'removed'], ['android.future', 'added'],
  ['android.model', 'changed'], ['android.security_patch', 'status_changed'],
]);
assert.throws(() => diffSnapshots({ ...snapshot, schema_version: 2 }, after), /schema version/);
assert.throws(() => diffSnapshots({ ...snapshot, fields: [patch, patch] }, after), /duplicate field/);
await assert.rejects(collectSnapshot('synthetic-device', async () => ({ stdout: listing.split('\r\n')[0] })), /incomplete/);
await assert.rejects(collectSnapshot('synthetic-device', async () => {
  throw Object.assign(new Error(), { stderr: 'error: device unauthorized' });
}), /unauthorized/);
await assert.rejects(collectSnapshot('synthetic-device', async () => {
  throw Object.assign(new Error(), { stderr: 'error: device disconnected' });
}), /connection/);
console.log('KeyLens diagnostic snapshot checks passed');
