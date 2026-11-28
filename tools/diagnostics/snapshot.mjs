import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const properties = {
  'android.abi': 'ro.product.cpu.abi',
  'android.manufacturer': 'ro.product.manufacturer',
  'android.model': 'ro.product.model',
  'android.release': 'ro.build.version.release',
  'android.sdk': 'ro.build.version.sdk',
  'android.security_patch': 'ro.build.version.security_patch',
};
const statuses = new Set(['ok', 'unavailable', 'unsupported', 'error']);
const propertyNames = new Set(Object.values(properties));
const command = `for key in ${Object.values(properties).join(' ')}; do ` +
  'if value=$(getprop "$key" 2>/dev/null); then ' +
  'printf "%s\\t%s\\n" "$key" "$value"; ' +
  'else printf "%s\\n" "$key"; fi; done';

export async function collectSnapshot(serial, execute = run) {
  if (!/^[A-Za-z0-9_:.\-\[\]%]+$/.test(serial || '')) {
    throw new Error('Provide a valid device identifier with --serial.');
  }
  let stdout;
  try {
    ({ stdout } = await execute('adb', ['-s', serial, 'shell', '-T', command], {
      timeout: 10_000, maxBuffer: 32_768, windowsHide: true,
    }));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('ADB is unavailable. Add Android platform-tools to PATH.');
    if (error.killed) throw new Error('ADB did not finish within the collection limits.');
    if (/unauthorized/i.test(error.stderr || '')) throw new Error('ADB is unauthorized. Approve USB debugging on the device.');
    throw new Error('ADB could not read the device. Check its connection and the selected device identifier.');
  }
  const rows = new Map();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const key = tab === -1 ? line : line.slice(0, tab);
    if (!propertyNames.has(key) || rows.has(key)) throw new Error('ADB returned malformed diagnostic data.');
    const value = tab === -1 ? null : line.slice(tab + 1);
    if (value !== null && !/^[^\x00-\x1f\x7f\ufffd]{0,256}$/u.test(value)) {
      throw new Error('ADB returned an invalid property value.');
    }
    rows.set(key, value);
  }
  if (rows.size !== propertyNames.size) throw new Error('ADB returned an incomplete snapshot.');
  const fields = Object.entries(properties).map(([id, property]) => {
    const value = rows.get(property);
    const source = `getprop:${property}`;
    if (value === null) return { id, source, status: 'error', reason: 'read_failed' };
    if (value === '') return { id, source, status: 'unavailable', reason: 'empty_property' };
    return { id, source, status: 'ok', value };
  });
  return { schema_version: 1, collected_at: new Date().toISOString(), fields };
}

function indexFields(snapshot) {
  if (snapshot?.schema_version !== 1) throw new Error('Unsupported snapshot schema version.');
  if (!Array.isArray(snapshot.fields)) throw new Error('Snapshot fields must be an array.');
  const index = new Map();
  for (const field of snapshot.fields) {
    const { id, source, status, value, reason } = field ?? {};
    if (typeof id !== 'string' || !/^[a-z0-9_.-]{1,100}$/.test(id) || index.has(id) ||
        typeof source !== 'string' || !source || !statuses.has(status) ||
        (status === 'ok' ? typeof value !== 'string' : value !== undefined) ||
        (reason !== undefined && typeof reason !== 'string')) {
      throw new Error('Snapshot contains an invalid or duplicate field.');
    }
    index.set(id, { source, status, value, reason });
  }
  return index;
}

export function diffSnapshots(before, after) {
  const oldFields = indexFields(before);
  const newFields = indexFields(after);
  const changes = [];
  for (const id of [...new Set([...oldFields.keys(), ...newFields.keys()])].sort()) {
    const oldField = oldFields.get(id);
    const newField = newFields.get(id);
    if (!oldField) changes.push({ id, change: 'added', after: newField });
    else if (!newField) changes.push({ id, change: 'removed', before: oldField });
    else if (oldField.status !== newField.status) changes.push({ id, change: 'status_changed', before: oldField, after: newField });
    else if (oldField.value !== newField.value || oldField.source !== newField.source || oldField.reason !== newField.reason) {
      changes.push({ id, change: 'changed', before: oldField, after: newField });
    }
  }
  return { schema_version: 1, changes };
}
