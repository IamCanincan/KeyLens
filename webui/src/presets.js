/* 配置档案：把「keybox + 身份 + 补丁」存成一份可以整体切换的档。
 *
 * 主流方案（TEESimulator v4.0）把这种组合叫 profile：一份档 = 一套 keybox、
 * 一套设备身份、一套补丁级别，指派给应用。我们这边三样原本散在三个页面里，
 * 换一台机器要跑三趟；这里只是把它们打包，落盘仍在 localStorage，
 * 真正生效还是调原有的 keybox-use / identity-save / keybox-bind / profile。
 *
 * 不引入新命令是有意的：契约面与 core 都不动，档丢了最多重新存一次，
 * 但不会因为一个 UI 功能把出证链路搞出回归。
 */

import { write, b64 } from './api.js';

const KEY = 'kl.presets.v1';

/* localStorage 在演示模式（无宿主）下也可能不存在，全部读写都兜一层。 */
function storage() {
  try {
    return globalThis.localStorage || null;
  } catch (e) {
    return null;
  }
}

function read() {
  const s = storage();
  if (!s) return { items: [] };
  try {
    const raw = s.getItem(KEY);
    if (!raw) return { items: [] };
    const doc = JSON.parse(raw);
    return { items: Array.isArray(doc.items) ? doc.items : [] };
  } catch (e) {
    return { items: [] };
  }
}

function writeDoc(doc) {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(KEY, JSON.stringify({ items: doc.items }));
    return true;
  } catch (e) {
    return false;
  }
}

export function list() {
  return read().items.slice().sort((a, b) => (b.at || 0) - (a.at || 0));
}

export function find(id) {
  return read().items.find((p) => p.id === id) || null;
}

export function save(preset) {
  const doc = read();
  const entry = {
    id: preset.id || 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    at: Date.now(),
    name: String(preset.name || '').trim() || '未命名档案',
    keybox: String(preset.keybox || '').trim(),
    fingerprint: String(preset.fingerprint || '').trim(),
    patch: String(preset.patch || '').trim(),
    model: String(preset.model || '').trim(),
    manufacturer: String(preset.manufacturer || '').trim(),
  };
  const i = doc.items.findIndex((p) => p.id === entry.id);
  if (i >= 0) doc.items[i] = entry;
  else doc.items.push(entry);
  writeDoc(doc);
  return entry;
}

export function remove(id) {
  const doc = read();
  doc.items = doc.items.filter((p) => p.id !== id);
  writeDoc(doc);
}

/* ---------- 生效 ---------- */

function identityLines(p, withModel) {
  const lines = [];
  if (p.fingerprint) lines.push('FINGERPRINT=' + p.fingerprint);
  if (p.patch) lines.push('SECURITY_PATCH=' + p.patch);
  if (withModel) {
    if (p.manufacturer) lines.push('MANUFACTURER=' + p.manufacturer);
    if (p.model) lines.push('MODEL=' + p.model);
  }
  return lines;
}

/** 全局生效：先换 keybox，再写身份。任一步失败就停在原地并说明卡在哪一步。 */
export async function applyGlobal(p) {
  if (p.keybox) {
    const r = await write('keybox-use', { name: p.keybox });
    if (!r.ok) return { ok: false, step: 'keybox', error: r.error };
  }
  const lines = identityLines(p, false);
  if (lines.length) {
    const r = await write('identity-save', { data: b64(lines.join('\n')) });
    if (!r.ok) return { ok: false, step: 'identity', error: r.error };
  }
  return { ok: true };
}

/** 指派给单个应用：按包名绑 keybox，再写这个应用的覆盖（指纹/补丁/机型）。 */
export async function applyApp(p, pkg) {
  if (p.keybox) {
    const r = await write('keybox-bind', { pkg, name: p.keybox });
    if (!r.ok) return { ok: false, step: 'keybox', error: r.error };
  }
  const lines = identityLines(p, true);
  if (lines.length) {
    const r = await write('profile', { pkg, data: b64(lines.join('\n')) });
    if (!r.ok) return { ok: false, step: 'identity', error: r.error };
  }
  return { ok: true };
}

/** 把当前状态原样存成档案：身份来自 identity，keybox 取池里 active 的那份。 */
export function fromCurrent(identityData, poolData, name) {
  const active = ((poolData && poolData.entries) || []).find((e) => e.status === 'active' || e.active);
  return save({
    name,
    keybox: (active && active.name) || '',
    fingerprint: (identityData && identityData.fingerprint) || '',
    patch: (identityData && identityData.security_patch) || '',
    model: (identityData && identityData.model) || '',
    manufacturer: (identityData && identityData.manufacturer) || '',
  });
}

/** 导出成一段 JSON：用户可以把档案抄到别的机器上（模块不联网，不走云）。 */
export function exportJson() {
  return JSON.stringify({ v: 1, items: list() }, null, 2);
}

/** 导入：接受导出那段 JSON，按 id 合并（同名不同 id 视为两条）。返回并入的条数。 */
export function importJson(text) {
  let doc;
  try {
    doc = JSON.parse(String(text || '').trim());
  } catch (e) {
    return { ok: false, count: 0, error: '不是合法的 JSON' };
  }
  const items = Array.isArray(doc) ? doc : (doc && Array.isArray(doc.items) ? doc.items : null);
  if (!items) return { ok: false, count: 0, error: '缺少 items 数组' };
  const cur = read();
  let added = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id || '').trim() || 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    if (cur.items.some((p) => p.id === id)) continue;
    cur.items.push({
      id,
      at: Number(raw.at) || Date.now(),
      name: String(raw.name || '导入的档案'),
      keybox: String(raw.keybox || ''),
      fingerprint: String(raw.fingerprint || ''),
      patch: String(raw.patch || ''),
      model: String(raw.model || ''),
      manufacturer: String(raw.manufacturer || ''),
    });
    added += 1;
  }
  writeDoc(cur);
  return { ok: true, count: added };
}

export function describe(p) {
  const bits = [p.keybox || '沿用当前 keybox'];
  if (p.model) bits.push(p.model);
  if (p.patch) bits.push('补丁 ' + p.patch);
  return bits.join(' · ');
}
