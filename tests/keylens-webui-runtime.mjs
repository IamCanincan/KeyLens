import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';

// Import the WebUI's browser module on Node without changing the repo's module type.
globalThis.location = { search: '' };
const source = await readFile(new URL('../native/webui/src/bridge.js', import.meta.url));
const { S, attachBridge, call, ensure, invalidateData } = await import(
  'data:text/javascript;base64,' + source.toString('base64')
);

const reads = [];
let pendingProps;
let pendingBoot;
let oldCore = false;
attachBridge({ kind: 'test', obj: { exec(full, callback) {
  reads.push(full);
  if (full.endsWith(' v4-props')) { pendingProps = callback; return; }
  if (full.endsWith(' v4-boot-hash')) { pendingBoot = callback; return; }
  if (full.endsWith(' v4-targets')) return { errno: 0, stdout: 'com.example.one\n' };
  if (full.endsWith(' v4-target-meta')) {
    if (oldCore) return { errno: 1, stderr: 'unsupported' };
    return { errno: 0, stdout: 'com.example.two\tcom.example.two\tplain\t\n'
      + 'com.example.one\tcom.example.one\tplain\t12345\n'
      + 'com.example.one\tcom.example.one\tplain\t12345\n' };
  }
  if (full.endsWith('/webui.sh target-meta')) return { errno: 0, stdout: '' };
  if (full.endsWith(' apps')) return { errno: 0, stdout: 'com.example.one\ncom.example.two\n' };
  assert.fail(full);
} } });

const original = ensure('props');
const boot = ensure('boot');
invalidateData(['props', 'boot']);
const refreshed = ensure('props');
const alsoRefreshed = ensure('props');
assert.equal(reads.filter(full => full.endsWith(' v4-props')).length, 1);
pendingProps({ errno: 0, stdout: 'test.prop\told\tnew\tmismatch\n' });
await original;
await setImmediate();
assert.ok(S.stale.props, 'an earlier response must not mark newer data fresh');
assert.equal(reads.filter(full => full.endsWith(' v4-props')).length, 2);
pendingProps({ errno: 0, stdout: 'test.prop\tnew\tnew\tmatch\n' });
await Promise.all([refreshed, alsoRefreshed]);
assert.equal(S.props[0].cur, 'new');
assert.equal(S.stale.props, false);
assert.equal(reads.filter(full => full.endsWith(' v4-props')).length, 2);
pendingBoot({ errno: 0, stdout: '' });
await boot;

reads.length = 0;
await ensure('lists');
invalidateData(['lists']);
await ensure('lists');
assert.deepEqual(reads.map(full => full.split(' ').at(-1)), [
  'v4-target-meta', 'apps', 'v4-target-meta',
]);
assert.deepEqual(S.apps, ['com.example.one', 'com.example.two']);
assert.deepEqual(S.targets, ['com.example.one', 'com.example.two']);
assert.equal(S.targetMeta['com.example.one'].detail, '12345');
assert.equal(S.targetMeta['com.example.two'].detail, '');

oldCore = true;
reads.length = 0;
invalidateData(['lists']);
await ensure('lists');
assert.deepEqual(reads.map(full => full.split(' ').at(-1)), ['v4-target-meta', 'v4-targets', 'target-meta']);
assert.deepEqual(S.targets, ['com.example.one'], 'older metadata may omit targets');

let callbackName;
let execs = 0;
let expire;
const realTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
globalThis.window = {};
globalThis.setTimeout = fn => { expire = fn; return 1; };
globalThis.clearTimeout = () => {};
try {
  attachBridge({ kind: 'ksu', obj: { exec(_full, _args, name) { execs++; callbackName = name; } } });
  const read = call('status');
  assert.equal(typeof window[callbackName], 'function');
  expire();
  assert.equal((await read).timeout, true);
  assert.equal(window[callbackName], undefined);
  assert.equal(execs, 1, 'timeout must not issue a second command through Shell');
} finally {
  globalThis.setTimeout = realTimeout;
  globalThis.clearTimeout = realClearTimeout;
}
console.log('KeyLens v4 bridge checks passed');
