/* 证据：keybox 池、链详情、出证日志、启动度量。
 * 这一页对应判定结果的关键证据链——keybox 根是不是 Google、链是否连续、谁在出证。
 */

import { load, write, b64 } from '../api.js';
import {
  el, card, section, row, chip, badge, btn, icon, iconBtn, toast, field, sheet, closeDialog,
  fmtDays, fmtTime, fmtBytes, empty, disclosure,
} from '../ui.js';

/* 文件选择拿到的只是浏览器的 File 对象，读成文本后再走 data= 导入；
 * keybox XML 可能是 UTF-16（记事本另存），按 BOM 或首字节判断。 */
async function readXmlFile(file) {
  const buf = await file.arrayBuffer();
  const b = new Uint8Array(buf);
  const le = (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0x3c && b[1] === 0x00);
  const be = (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0x00 && b[1] === 0x3c);
  return new TextDecoder(le ? 'utf-16le' : be ? 'utf-16be' : 'utf-8').decode(buf);
}

const STATUS_TEXT = { active: '生效中', valid: '可用', soon: '快到期', expired: '已过期' };

function keyboxRow(e, ctx) {
  const r = el('div', 'kl-kb' + (e.active ? ' kl-kb-active' : ''));
  const main = el('div', 'kl-kb-main');
  const line1 = el('div', 'kl-kb-line1');
  line1.appendChild(el('span', 'kl-kb-name', e.name));
  line1.appendChild(chip(STATUS_TEXT[e.status] || e.status, e.status === 'expired' ? 'bad' : e.status === 'soon' ? 'warn' : e.status === 'active' ? 'ok' : ''));
  main.appendChild(line1);
  const line2 = el('div', 'kl-kb-line2');
  line2.appendChild(el('span', 'kl-kb-meta', fmtBytes(e.bytes) + ' · ' + fmtDays(e.days_left)));
  line2.appendChild(el('span', 'kl-kb-sha mono', String(e.sha || '').slice(0, 12)));
  main.appendChild(line2);
  r.appendChild(main);

  const ops = el('div', 'kl-kb-ops');
  if (!e.active) {
    ops.appendChild(iconBtn('play', { label: '启用', title: '启用', onClick: () => useKeybox(e, ctx) }));
  }
  ops.appendChild(iconBtn('search', { label: '验证', title: '验证链', onClick: () => verifyKeybox(e.name, e) }));
  if (!e.active) {
    ops.appendChild(iconBtn('trash', { label: '删除', title: '删除', onClick: () => delKeybox(e, ctx) }));
  }
  r.appendChild(ops);
  return r;
}

async function useKeybox(e, ctx) {
  const r = await write('keybox-use', { name: e.name });
  if (!r.ok) {
    toast('启用失败：' + r.error, 'bad');
    return;
  }
  toast('已切换到 ' + e.name + '，GMS 正在重新出证', 'ok');
  ctx.refresh();
}

async function delKeybox(e, ctx) {
  const r = await write('keybox-delete', { name: e.name });
  if (!r.ok) {
    toast('删除失败：' + r.error, 'bad');
    return;
  }
  toast('已删除 ' + e.name, 'ok');
  ctx.refresh();
}

function chainSheet(data) {
  const wrap = el('div', 'kl-chain-body');
  const top = el('div', 'kl-chain-top');
  const ok = !!data.strong_ready;
  top.appendChild(badge(ok ? 'ok' : 'bad'));
  top.appendChild(el('span', 'kl-chain-title', ok ? '本地证书检查通过' : '本地证书检查未通过'));
  wrap.appendChild(top);

  if (data.error) wrap.appendChild(el('p', 'kl-hint', '读取失败：' + data.error));

  const meta = card('kl-card-pad');
  /* 不带 name 去验证时，core 用 "active" 当显示名；那不是池里的文件名，别直接展示。 */
  meta.appendChild(row('文件', data.name === 'active' ? '当前生效的 keybox' : (data.name || '当前 keybox')));
  meta.appendChild(row('大小', fmtBytes(data.bytes)));
  meta.appendChild(row('证书', (data.certs || 0) + ' 张'));
  meta.appendChild(row('链连续', data.linked ? '是' : '否'));
  meta.appendChild(row('Google 根', data.google_root ? '是' : '否'));
  meta.appendChild(row('叶证书到期', fmtDays(data.days_left)));
  meta.appendChild(row('启动度量', data.rot_present ? '来自 keybox 扩展' : '来自安装种子'));
  wrap.appendChild(meta);

  const chain = (data.chain || []).slice().reverse();
  if (chain.length) {
    const box = el('div', 'kl-chain');
    chain.forEach((c, i) => {
      const item = el('div', 'kl-chain-item');
      item.appendChild(el('span', 'kl-chain-dot' + (i === 0 ? ' root' : '')));
      const t = el('div', 'kl-chain-text');
      t.appendChild(el('span', 'kl-chain-cn', c.cn || '未命名'));
      t.appendChild(el('span', 'kl-chain-date', fmtTime(Number(c.not_after) * 1000)));
      item.appendChild(t);
      box.appendChild(item);
    });
    wrap.appendChild(box);
  } else {
    wrap.appendChild(el('p', 'kl-hint', '这份 keybox 没有可展开的中间证书，只能核对根与到期日。'));
  }
  return wrap;
}

function errText(err) {
  if (!err) return '未知错误';
  if (typeof err === 'string') return err;
  if (err.message) return err.message + (err.code ? '（' + err.code + '）' : '');
  if (err.code) return err.code;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

async function verifyKeybox(name, entry) {
  /* 先开弹层再读：读的慢或失败时，用户看到的是「正在读取」/具体错误，而不是一个只有标题的空壳。 */
  const body = el('div');
  body.appendChild(el('p', 'kl-hint', '正在读取证书链…'));
  sheet({ title: '证书链', content: body });
  let r;
  try {
    r = await load('keybox-verify', name ? { name } : {}, { noCache: true });
  } catch (err) {
    /* load 在超时/通道断开时会直接抛，别让异常吞掉整个点击。 */
    r = { ok: false, error: err };
  }
  if (!r || r.ok === false || !r.data) {
    /* 命令失败也要把已知信息摆出来：池里有这份 keybox 的字节数、张数与到期日。 */
    const fallback = Object.assign({}, entry || {}, { error: errText(r && r.error) });
    body.replaceChildren(chainSheet(fallback));
    return;
  }
  body.replaceChildren(chainSheet(r.data));
}

function importSheet(ctx) {
  const wrap = el('div', 'kl-form');
  const name = field({ label: '文件名（可选）', placeholder: 'keybox-<日期>.xml' });
  const data = field({
    label: 'keybox XML',
    multiline: true,
    rows: 8,
    mono: true,
    placeholder: '<Keybox DeviceID="…">…</Keybox>',
    hint: '内容会写进池里并清点证书；同名同内容不会重复。',
  });
  const source = field({
    label: '或输入链接 / 设备路径',
    placeholder: 'https://…/keybox.xml 或 /sdcard/Download/keybox.xml',
    mono: true,
  });
  const pick = el('input');
  pick.type = 'file';
  /* 不设 accept：Android 的文件选择器按 MIME 过滤，.xml 常被标成
   * application/octet-stream 或干脆没有 MIME，加了 text/xml 反而全被置灰。
   * 选完由下面读到的内容自己判断是不是 keybox。 */
  pick.hidden = true;
  const pickBtn = btn('从文件选择', {
    icon: 'download',
    variant: 'tonal',
    onClick: () => pick.click(),
  });
  pick.addEventListener('change', async () => {
    const f = pick.files && pick.files[0];
    if (!f) return;
    /* 有些 WebView 把 content:// 的显示名带成百分号编码，中文会变成 %E6%B5%8B…；
     * 能解就解，解不开就按原样用。 */
    let label = f.name || 'keybox.xml';
    if (/%[0-9A-Fa-f]{2}/.test(label)) {
      try { label = decodeURIComponent(label); } catch (e) { /* 保持原样 */ }
    }
    try {
      const text = (await readXmlFile(f)).replace(/^\uFEFF/, '');
      if (!/<Key(?:box)?\b/.test(text)) {
        toast(label + ' 看起来不是 keybox XML', 'bad');
        return;
      }
      data.querySelector('textarea').value = text;
      const target = name.querySelector('input');
      if (!target.value.trim()) target.value = label.replace(/\.xml$/i, '');
      toast('已读入 ' + label + '，点「导入」确认', 'ok');
    } catch (err) {
      toast('读文件失败：' + (err && err.message ? err.message : String(err)), 'bad');
    } finally {
      pick.value = '';
    }
  });
  const pickWrap = el('div', 'kl-field');
  pickWrap.appendChild(pickBtn);
  pickWrap.appendChild(el('p', 'kl-field-hint', '文件管理器会把所有文件都列出来（不按扩展名过滤），找到 keybox 的 .xml 选中即可。'));
  wrap.appendChild(name);
  wrap.appendChild(data);
  wrap.appendChild(pickWrap);
  wrap.appendChild(pick);
  wrap.appendChild(source);
  return {
    content: wrap,
    actions: [
      btn('取消', { variant: 'text', onClick: closeDialog }),
      btn('导入', {
        variant: 'filled',
        onClick: async () => {
          const xml = data.querySelector('textarea').value.trim();
          const location = source.querySelector('input').value.trim();
          if (Boolean(xml) === Boolean(location)) {
            toast('请只填写 XML、链接或设备路径其中一种', 'bad');
            return;
          }
          const filename = name.querySelector('input').value.trim();
          const args = xml ? { data: b64(xml) }
            : /^https?:\/\//.test(location) ? { url: location } : { path: location };
          if (xml && filename) args.name = filename;
          const r = await write('keybox-save', args);
          if (!r.ok) {
            toast('导入失败：' + r.error, 'bad');
            return;
          }
          closeDialog();
          toast(r.data.activated === false
            ? '已放进池里但没有启用：' + (r.data.warning || '没通过校验')
            : r.data.activated === true ? '已启用 ' + (r.data.file || '') : '已导入 ' + (r.data.file || ''),
          r.data.activated === false ? 'warn' : 'ok');
          ctx.refresh();
        },
      }),
    ],
  };
}

/* 自动拉取来源：keybox.sources 一行一个链接，管家每 6 小时按它拉一次 */
function sourcesSheet(ctx, current) {
  const wrap = el('div', 'kl-form');
  const data = field({
    label: '候选链接（一行一个）',
    multiline: true,
    rows: 6,
    mono: true,
    placeholder: 'https://…/keybox.xml',
    hint: '只收 http(s)，最多 32 条，# 开头是注释。管家每 6 小时按这个清单拉一次，候选会先验链（≥2 张、叶→根、Google 根、未过期）再入池。',
  });
  const ta = data.querySelector('textarea');
  if (ta) ta.value = current || '';
  wrap.appendChild(data);
  return {
    content: wrap,
    actions: [
      btn('取消', { variant: 'text', onClick: closeDialog }),
      btn('保存', {
        variant: 'filled',
        onClick: async () => {
          const v = (ta || {}).value || '';
          const r = await write('keybox-sources', { data: b64(v) });
          if (!r.ok) {
            toast('保存失败：' + r.error, 'bad');
            return;
          }
          closeDialog();
          toast(r.data.count ? '已保存 ' + r.data.count + ' 个来源' : '已清空来源清单', 'ok');
          ctx.refresh();
        },
      }),
    ],
  };
}

/* 按应用绑定 keybox：给检测类应用单独用一份箱子 */
function bindRow(b, ctx) {
  const r = el('div', 'kl-kb-row');
  const left = el('div', 'kl-kb-main');
  left.appendChild(el('div', 'kl-kb-name', 'uid ' + b.uid));
  left.appendChild(el('div', 'kl-kb-sub', b.name));
  r.appendChild(left);
  r.appendChild(btn('解除', {
    variant: 'text',
    onClick: async () => {
      const res = await write('keybox-bind', { uid: String(b.uid) });
      if (!res.ok) toast('解除失败：' + res.error, 'bad');
      else toast('已解除 uid ' + b.uid, 'ok');
      ctx.refresh();
    },
  }));
  return r;
}

function bindSheet(ctx, poolNames) {
  const uidSel = el('select', 'kl-input');
  const kbSel = el('select', 'kl-input');
  const status = el('p', 'kl-hint', '载入应用列表…');
  const content = el('div', null);
  content.appendChild(el('p', 'kl-hint', '选一个应用和一份 keybox：它在 Keystore 里的新密钥会用这份箱子签名，其他应用不受影响。'));
  content.appendChild(uidSel);
  content.appendChild(kbSel);
  content.appendChild(status);
  for (const n of poolNames) {
    const o = el('option', null, n);
    o.setAttribute('value', n);
    kbSel.appendChild(o);
  }
  load('targets', {}, { noCache: true }).then((r) => {
    const rows = (r.data && (r.data.rows || r.data.packages)) || [];
    for (const row of rows) {
      const pkg = row.pkg || row.name || '';
      const uid = row.uid || '';
      if (!pkg || !uid) continue;
      const o = el('option', null, pkg + ' · uid ' + uid);
      o.setAttribute('value', String(uid));
      uidSel.appendChild(o);
    }
    status.textContent = rows.length ? '' : '名单是空的，先到「拦截名单」加应用';
  }).catch(() => {
    status.textContent = '应用列表读不到';
  });
  return {
    content,
    actions: [
      btn('取消', { variant: 'text', onClick: closeDialog }),
      btn('绑定', {
        variant: 'filled',
        onClick: async () => {
          if (!uidSel.value || !kbSel.value) {
            toast('先选应用和 keybox', 'bad');
            return false;
          }
          const r = await write('keybox-bind', { uid: uidSel.value, name: kbSel.value });
          if (!r.ok) {
            toast('绑定失败：' + r.error, 'bad');
            return false;
          }
          toast('已绑定 uid ' + uidSel.value, 'ok');
          ctx.refresh();
          return true;
        },
      }),
    ],
  };
}

export async function render(ctx) {
  const [pool, verify] = await Promise.all([
    load('keybox-pool', {}, { noCache: true }),
    load('keybox-verify', {}, { noCache: true }),
  ]);
  if (!pool.data) return card('kl-card-pad', el('p', 'kl-hint', '读不到 keybox 池：' + pool.error));
  const page = el('div', 'kl-page');

  /* 当前链状态 */
  const st = verify.data;
  if (st) {
    const hero = card('kl-hero ' + (st.strong_ready ? 'kl-hero-ok' : 'kl-hero-bad'));
    const top = el('div', 'kl-hero-top');
    const pill = el('span', 'kl-hero-pill');
    pill.appendChild(icon(st.strong_ready ? 'check' : 'bad'));
    pill.appendChild(el('span', null, st.strong_ready ? '本地证书检查通过' : '本地证书检查未通过'));
    top.appendChild(pill);
    top.appendChild(el('span', 'kl-hero-version', fmtDays(st.days_left)));
    hero.appendChild(top);
    const title = st.strong_ready ? '当前 keybox 的根是 ' + (st.root_cn || 'Google')
      : !st.linked ? '当前 keybox 证书链不完整'
        : !st.google_root ? '当前 keybox 的根不是 Google' : '当前 keybox 已过期或有效期无效';
    hero.appendChild(el('h2', 'kl-hero-title', title));
    const meta = el('div', 'kl-hero-meta');
    meta.appendChild(chip((st.certs || 0) + ' 张证书'));
    meta.appendChild(chip(st.linked ? '链接完整' : '链断开', st.linked ? '' : 'bad'));
    meta.appendChild(chip(st.rot_present ? 'ROT 来自证书' : 'ROT 来自种子'));
    hero.appendChild(meta);
    hero.appendChild(btn('看完整链', {
      icon: 'chain',
      variant: 'text',
      /* "active" 是 verify 的显示名，不是池里的文件名；顶部卡片验证的就是生效那份。 */
      onClick: () => verifyKeybox(st.name && st.name !== 'active' ? st.name : null, st),
    }));
    page.appendChild(hero);
  }

  /* 池 */
  const poolData = pool.data;
  const poolBox = el('div', 'kl-kb-list');
  for (const e of poolData.entries || []) poolBox.appendChild(keyboxRow(e, ctx));
  if (!(poolData.entries || []).length) poolBox.appendChild(empty('池里还没有 keybox'));
  page.appendChild(section('keybox 池 · ' + (poolData.count || 0) + ' 份', poolBox));

  /* 按应用绑定 */
  const binds = await load('keybox-bind-list', {}, { noCache: true });
  const bindBox = el('div', 'kl-kb-list');
  const names = (poolData.entries || []).map((e) => e.name).filter(Boolean);
  for (const b of (binds.data && binds.data.binds) || []) bindBox.appendChild(bindRow(b, ctx));
  if (!((binds.data && binds.data.binds) || []).length) {
    bindBox.appendChild(empty('没有按应用绑定：所有应用都用当前生效的那份'));
  }
  const bindActs = el('div', 'kl-actions');
  bindActs.appendChild(btn('绑定应用…', {
    icon: 'key',
    variant: 'tonal',
    onClick: () => sheet(Object.assign({ title: '按应用绑定 keybox' }, bindSheet(ctx, names))),
  }));
  bindBox.appendChild(bindActs);

  const acts = el('div', 'kl-actions kl-actions-wrap');
  acts.appendChild(btn('导入 keybox', { icon: 'download', variant: 'filled', onClick: () => sheet(Object.assign({ title: '导入 keybox' }, importSheet(ctx))) }));
  acts.appendChild(btn('启用下一份', {
    icon: 'play',
    variant: 'tonal',
    onClick: async () => {
      const r = await write('keybox-next');
      if (!r.ok) toast('切换失败：' + r.error, 'bad');
      else toast('已启用 ' + (r.data.file || '下一份'), 'ok');
      ctx.refresh();
    },
  }));
  page.appendChild(acts);

  const moreActs = el('div', 'kl-actions kl-actions-wrap');
  moreActs.appendChild(btn('吊销检查', {
    icon: 'shield',
    variant: 'tonal',
    onClick: async () => {
      const r = await load('keybox-revoke-check', {}, { noCache: true });
      if (r.error) toast('检查失败：' + r.error, 'bad');
      else if (!r.data.network) toast('没有网络，稍后再试', 'warn');
      else toast((r.data.revoked || []).length ? '命中吊销：' + r.data.revoked.join(', ') : '没有命中吊销名单（' + (r.data.checked || 0) + ' 张）', (r.data.revoked || []).length ? 'bad' : 'ok');
    },
  }));
  moreActs.appendChild(btn('重签旧链', {
    icon: 'key',
    variant: 'text',
    onClick: async () => {
      const r = await write('keys', { all: '1' });
      if (!r.ok) toast('重签失败：' + r.error, 'bad');
      else if (!r.data.rewritten) toast('名单里没有带证书的旧链（' + (r.data.uids || 0) + ' 个应用都是对称密钥）', 'ok');
      else toast('已重签 ' + r.data.rewritten + ' 条旧链' + (r.data.failed ? '，失败 ' + r.data.failed : ''), r.data.failed ? 'warn' : 'ok');
      ctx.refresh();
    },
  }));
  moreActs.appendChild(btn('自动拉取来源…', {
    icon: 'download',
    variant: 'text',
    onClick: async () => {
      const r = await load('keybox-sources', {}, { noCache: true });
      const cur = (r.data && r.data.sources) || [];
      sheet(Object.assign({ title: '自动拉取来源' }, sourcesSheet(ctx, cur.join('\n'))));
    },
  }));
  moreActs.appendChild(btn('拉取候选', {
    icon: 'download',
    variant: 'text',
    onClick: async () => {
      const r = await write('keybox-fetch');
      if (!r.ok) toast('拉取失败：' + r.error, 'bad');
      else if (r.data.imported) toast('已入库 ' + (r.data.keybox.file || '新 keybox'), 'ok');
      else if ((r.data.tried || []).length) toast('候选都没通过校验：' + (r.data.rejected || [])[0], 'warn');
      else toast('没有配置来源（点「自动拉取来源…」填，或写 url=… 直接指定一个链接）', 'warn');
      ctx.refresh();
    },
  }));
  page.appendChild(disclosure('高级维护', () => [section('按应用 keybox', bindBox), moreActs], { hint: '按应用绑定、吊销检查、旧链维护与自动来源' }));

  return page;
}
