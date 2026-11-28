/* 界面数据链路自检：用真机采到的 core JSON 冒充 exec 输出，走 bridge.call()
 * 的真实路径（含契约校验与 KV_REQUIRED），确认界面拿到的每个读命令都 ok。
 * 用法：node tools/ui-selftest.mjs [fixturesDir]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const fix = process.argv[2] || 'tests/fixtures/corejson';
globalThis.location = { search: '' };
const { attachBridge, call, checkContract } = await import('../native/webui/src/bridge.js');

function fixtureFor(cmd) {
  try { return readFileSync(join(fix, `${cmd}.json`), 'utf8'); } catch { return ''; }
}
function fakeExec(full, a, b) {
  const cb = typeof a === 'function' ? a : b;
  const m = /keylens-core (\S+)/.exec(full);
  const out = m ? fixtureFor(m[1]) : '';
  const res = out ? { errno: 0, stdout: out, stderr: '' } : { errno: 1, stdout: '', stderr: 'no fixture' };
  if (cb) { setTimeout(() => cb(res), 0); return undefined; }
  return res;
}
attachBridge({ obj: { exec: fakeExec }, kind: 'selftest', label: 'fixture', seen: [] });

await checkContract();
const cmds = ['status', 'env', 'targets', 'apps', 'props', 'identity', 'attest-log',
  'keybox-pool', 'backend-info', 'backups', 'boot-hash', 'doctor', 'log', 'target-meta'];
let fail = 0;
for (const cmd of cmds) {
  const arg = cmd === 'target-meta' ? 'com.google.android.gms' : undefined;
  const r = await call(cmd, arg);
  if (!r.ok) { console.log(`FAIL ${cmd}: ${r.text}`); fail++; }
  else console.log(`ok   ${cmd}: ${r.text.split('\n').filter(Boolean).length} 行`);
}
if (fail) { console.log(`\n${fail} 项失败`); process.exit(1); }
console.log('\n界面链路自检通过');
