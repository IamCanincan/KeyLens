/* compat 自检：拿真机采下来的 core JSON 过一遍 toLegacy，确认 v4 界面要的键都在。
 * 用法：node tools/compat-test.mjs [fixturesDir] [goldenDir]
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { toLegacy } from '../native/webui/src/compat.js';

const fix = process.argv[2] || 'tests/fixtures/corejson';
const golden = process.argv[3] || 'tests/fixtures/v4';

// kv 型命令必须出现的键
const KV = {
  status: ['state', 'backend', 'mod_version', 'target_file', 'target_entries', 'keybox_file', 'keybox_exists', 'injected', 'lib_state', 'description'],
  env: ['resetprop', 'awk', 'root_user', 'device', 'android', 'sdk'],
  identity: ['FINGERPRINT', 'MODEL', 'MANUFACTURER'],
  'boot-hash': ['mode', 'source', 'effective', 'current', 'status'],
  doctor: ['checks', 'bad', 'warn', 'skip'],
  contract: ['api', 'version', 'commands'],
  'backend-info': ['keybox_sha16'],
};
// tsv 型命令的首行列数
const TSV = { props: 4, 'keybox-pool': 5 };
// 纯列表型命令（每行一项）
const LIST = new Set(['targets', 'apps', 'attest-log', 'log', 'target-meta']);

function kvKeys(text) {
  const out = new Set();
  text.split('\n').forEach((line) => {
    const i = line.indexOf('=');
    if (i > 0) out.add(line.slice(0, i).trim());
  });
  return out;
}

let fail = 0;
let checked = 0;
for (const file of readdirSync(fix).filter((f) => f.endsWith('.json')).sort()) {
  const cmd = file.replace(/\.json$/, '');
  if (!(cmd in KV) && !(cmd in TSV) && !LIST.has(cmd)) continue;
  let pkt;
  try { pkt = JSON.parse(readFileSync(join(fix, file), 'utf8')); } catch (e) { console.log(`FAIL ${cmd}: JSON 解析失败 ${e.message}`); fail++; continue; }
  if (!pkt.ok) { console.log(`FAIL ${cmd}: 夹具是失败包`); fail++; continue; }
  const arg = cmd === 'target-meta' ? pkt.data && pkt.data.pkg : undefined;
  const text = toLegacy(cmd, pkt.data, arg);
  const lines = text.split('\n').filter(Boolean);
  if (!lines.length) { console.log(`FAIL ${cmd}: 输出为空`); fail++; continue; }
  if (KV[cmd]) {
    const have = kvKeys(text);
    const missing = KV[cmd].filter((k) => !have.has(k));
    if (missing.length) { console.log(`FAIL ${cmd}: 缺键 ${missing.join(',')}`); fail++; continue; }
  }
  if (TSV[cmd] && lines[0].split('\t').length < TSV[cmd]) {
    console.log(`FAIL ${cmd}: 首行列数 ${lines[0].split('\t').length} < ${TSV[cmd]}`); fail++; continue;
  }
  const g = join(golden, `${cmd}.txt`);
  if (existsSync(g)) {
    const gl = readFileSync(g, 'utf8').split('\n').filter(Boolean).length;
    if (gl !== lines.length) console.log(`warn ${cmd}: ${lines.length} 行，v4 真机是 ${gl}`);
  }
  console.log(`ok   ${cmd}: ${lines.length} 行`);
  checked++;
}
if (!checked) { console.log('没有可用夹具'); process.exit(1); }

// 写命令：v4 界面按 0/1 与具体键取值（`saved=1`、`created=1`、`applied=N`），单独钉一遍。
const WRITES = process.argv[4] || 'tests/fixtures/corejson-writes';
const WANT = {
  'autosync-off': { autosync: 'off' },
  'autosync-on': { autosync: 'on' },
  'props-off': { props_masking: 'off' },
  'props-on': { props_masking: 'on' },
  'props-apply': { applied: '17', mismatch: '0' },
  'backup-create': { created: '1', name: 'demo', files: '2' },
  'backup-delete': { deleted: '1', name: 'demo' },
  'keybox-delete': { __fail: 'E_BAD_STATE' },
};
let wchecked = 0;
if (existsSync(WRITES)) {
  for (const file of readdirSync(WRITES).filter((f) => f.endsWith('.json')).sort()) {
    const cmd = file.replace(/\.json$/, '');
    const want = WANT[cmd];
    if (!want) continue;
    let pkt;
    try { pkt = JSON.parse(readFileSync(join(WRITES, file), 'utf8')); } catch (e) { console.log(`FAIL ${cmd}: JSON 解析失败 ${e.message}`); fail++; continue; }
    if (want.__fail) {
      if (pkt.ok || !pkt.error || pkt.error.code !== want.__fail) { console.log(`FAIL ${cmd}: 期望 ${want.__fail} 失败包`); fail++; continue; }
      console.log(`ok   ${cmd}: 失败包 ${want.__fail}`);
      wchecked++;
      continue;
    }
    if (!pkt.ok) { console.log(`FAIL ${cmd}: 夹具是失败包`); fail++; continue; }
    const text = toLegacy(cmd, pkt.data);
    const have = kvKeys(text);
    const bad = [];
    Object.keys(want).forEach((k) => {
      const line = text.split('\n').find((l) => l.startsWith(k + '='));
      const v = line ? line.slice(k.length + 1) : undefined;
      if (v !== want[k]) bad.push(`${k}=${v === undefined ? '缺' : v}（期望 ${want[k]}）`);
    });
    if (bad.length) { console.log(`FAIL ${cmd}: ${bad.join('；')}`); fail++; continue; }
    console.log(`ok   ${cmd}: ${have.size} 键`);
    wchecked++;
  }
}

if (fail) { console.log(`\n${fail} 项失败`); process.exit(1); }
console.log(`\n兼容层自检通过（${checked} 条读 + ${wchecked} 条写）`);
