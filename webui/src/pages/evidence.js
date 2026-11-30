/* 证据：keybox 池、链详情、出证日志、启动度量。
 * 这一页对应三绿的关键证据链——keybox 根是不是 Google、链是否连续、谁在出证。
 */

import { load, write, b64 } from '../api.js';
import {
  el, card, section, row, chip, badge, btn, icon, iconBtn, toast, field, sheet, closeDialog,
  fmtDays, fmtTime, fmtBytes, empty, table, pageHead, disclosure,
} from '../ui.js';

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
  ops.appendChild(iconBtn('search', { label: '验证', title: '验证链', onClick: () => verifyKeybox(e.name) }));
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
  const wrap = el('div');
  const top = el('div', 'kl-chain-top');
  const ok = !!data.strong_ready;
  top.appendChild(badge(ok ? 'ok' : 'bad'));
  top.appendChild(el('span', 'kl-chain-title', ok ? '链完整，根是 Google' : '链不合格'));
  wrap.appendChild(top);

  const meta = card('kl-card-pad');
  meta.appendChild(row('文件', data.name));
  meta.appendChild(row('大小', fmtBytes(data.bytes)));
  meta.appendChild(row('证书', (data.certs || 0) + ' 张'));
  meta.appendChild(row('链连续', data.linked ? '是' : '否'));
  meta.appendChild(row('Google 根', data.google_root ? '是' : '否'));
  meta.appendChild(row('叶证书到期', fmtDays(data.days_left)));
  meta.appendChild(row('启动度量', data.rot_present ? '来自 keybox 扩展' : '来自安装种子'));
  wrap.appendChild(meta);

  const chain = (data.chain || []).slice().reverse();
  if (chain.length) {
    const box = card('kl-card-pad kl-chain');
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
  }
  return wrap;
}

async function verifyKeybox(name) {
  const r = await load('keybox-verify', name ? { name } : {}, { noCache: true });
  if (r.error) {
    toast('验证失败：' + r.error, 'bad');
    return;
  }
  sheet({ title: '证书链', content: chainSheet(r.data) });
}

function saveSheet(ctx) {
  const wrap = el('div');
  const name = field({ label: '文件名（可选）', placeholder: 'keybox-<日期>.xml', mono: true });
  const data = field({
    label: 'keybox XML',
    multiline: true,
    rows: 8,
    mono: true,
    placeholder: '<Keybox DeviceID="…">…</Keybox>',
    hint: '内容会写进池里并清点证书；同名同内容不会重复。',
  });
  wrap.appendChild(name);
  wrap.appendChild(data);
  return {
    content: wrap,
    actions: [
      btn('取消', { variant: 'text', onClick: closeDialog }),
      btn('保存', {
        variant: 'filled',
        onClick: async () => {
          const xml = (data.querySelector('textarea') || {}).value || '';
          if (!xml.trim()) {
            toast('先把 keybox 内容贴进来', 'bad');
            return;
          }
          const nm = (name.querySelector('input') || {}).value || '';
          const args = { data: b64(xml) };
          if (nm.trim()) args.name = nm.trim();
          const r = await write('keybox-save', args);
          if (!r.ok) {
            toast('保存失败：' + r.error, 'bad');
            return;
          }
          closeDialog();
          toast('已保存 ' + (r.data.file || '') + (r.data.google_root ? '（Google 根）' : '（根不是 Google）'), r.data.google_root ? 'ok' : 'warn');
          ctx.refresh();
        },
      }),
    ],
  };
}

function importSheet(ctx) {
  const wrap = el('div');
  const url = field({
    label: '链接或设备路径',
    placeholder: 'https://…/keybox.xml 或 /sdcard/Download/keybox.xml',
    mono: true,
    hint: '模块自己下载到 /data/adb/keylens 再导入；同内容不会重复入池。',
  });
  wrap.appendChild(url);
  return {
    content: wrap,
    actions: [
      btn('取消', { variant: 'text', onClick: closeDialog }),
      btn('导入', {
        variant: 'filled',
        onClick: async () => {
          const v = ((url.querySelector('input') || {}).value || '').trim();
          if (!v) {
            toast('先填链接或路径', 'bad');
            return;
          }
          const args = /^https?:\/\//.test(v) ? { url: v } : { path: v };
          const r = await write('keybox-save', args);
          if (!r.ok) {
            toast('导入失败：' + r.error, 'bad');
            return;
          }
          closeDialog();
          toast('已导入 ' + (r.data.file || '') + (r.data.google_root ? '（Google 根）' : '（根不是 Google）'), r.data.google_root ? 'ok' : 'warn');
          ctx.refresh();
        },
      }),
    ],
  };
}

/* 自动拉取来源：keybox.sources 一行一个链接，管家每 6 小时按它拉一次 */
function sourcesSheet(ctx, current) {
  const wrap = el('div');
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
  const [pool, verify, logr, boot] = await Promise.all([
    load('keybox-pool', {}, { noCache: true }),
    load('keybox-verify', {}, { noCache: true }),
    load('attest-log', { limit: '80' }),
    load('boot-hash'),
  ]);
  if (!pool.data) return card('kl-card-pad', el('p', 'kl-hint', '读不到 keybox 池：' + pool.error));
  const page = el('div', 'kl-page');
  page.appendChild(pageHead('三绿证据', 'keybox 链、出证记录与启动度量'));

  /* 当前链状态 */
  const st = verify.data;
  if (st) {
    const hero = card('kl-hero ' + (st.strong_ready ? 'kl-hero-ok' : 'kl-hero-bad'));
    const top = el('div', 'kl-hero-top');
    const pill = el('span', 'kl-hero-pill');
    pill.appendChild(icon(st.strong_ready ? 'check' : 'bad'));
    pill.appendChild(el('span', null, st.strong_ready ? 'STRONG 前提满足' : 'STRONG 前提缺失'));
    top.appendChild(pill);
    top.appendChild(el('span', 'kl-hero-version', fmtDays(st.days_left)));
    hero.appendChild(top);
    hero.appendChild(el('h2', 'kl-hero-title', st.strong_ready ? '当前 keybox 的根是 ' + (st.root_cn || 'Google') : '当前 keybox 根不是 Google，或链不连续'));
    const meta = el('div', 'kl-hero-meta');
    meta.appendChild(chip((st.certs || 0) + ' 张证书'));
    meta.appendChild(chip(st.linked ? '链接完整' : '链断开', st.linked ? '' : 'bad'));
    meta.appendChild(chip(st.rot_present ? 'ROT 来自证书' : 'ROT 来自种子'));
    hero.appendChild(meta);
    hero.appendChild(btn('看完整链', { icon: 'cert', variant: 'text', onClick: () => verifyKeybox(st.name) }));
    page.appendChild(hero);
  }

  /* 池 */
  const poolData = pool.data;
  const poolBox = card('kl-card-pad kl-kb-list');
  for (const e of poolData.entries || []) poolBox.appendChild(keyboxRow(e, ctx));
  if (!(poolData.entries || []).length) poolBox.appendChild(empty('池里还没有 keybox'));
  page.appendChild(section('keybox 池 · ' + (poolData.count || 0) + ' 份', poolBox));

  /* 按应用绑定 */
  const binds = await load('keybox-bind-list', {}, { noCache: true });
  const bindBox = card('kl-card-pad kl-kb-list');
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
  /* 这三段是「出问题才看」的细节，统一收进一个折叠，首屏只留当前链与三个主按钮。 */
  const details = [section('按应用 keybox', bindBox)];

  // 首屏只留三件事：拿到新 keybox、换一份、查吊销。其余一年用一次，收进折叠。
  const acts = el('div', 'kl-actions kl-actions-wrap');
  acts.appendChild(btn('保存新 keybox', { icon: 'save', variant: 'filled', onClick: () => sheet(Object.assign({ title: '保存 keybox' }, saveSheet(ctx))) }));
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
  acts.appendChild(btn('吊销检查', {
    icon: 'shield',
    variant: 'tonal',
    onClick: async () => {
      const r = await load('keybox-revoke-check', {}, { noCache: true });
      if (r.error) toast('检查失败：' + r.error, 'bad');
      else if (!r.data.network) toast('没有网络，稍后再试', 'warn');
      else toast((r.data.revoked || []).length ? '命中吊销：' + r.data.revoked.join(', ') : '没有命中吊销名单（' + (r.data.checked || 0) + ' 张）', (r.data.revoked || []).length ? 'bad' : 'ok');
    },
  }));
  page.appendChild(acts);

  const moreActs = el('div', 'kl-actions kl-actions-wrap');
  moreActs.appendChild(btn('从链接导入', { icon: 'download', variant: 'text', onClick: () => sheet(Object.assign({ title: '导入 keybox' }, importSheet(ctx))) }));
  moreActs.appendChild(btn('清理过期', {
    icon: 'trash',
    variant: 'text',
    onClick: async () => {
      const r = await write('keybox-prune');
      if (!r.ok) toast('清理失败：' + r.error, 'bad');
      else toast(r.data.removed ? '已归档 ' + r.data.removed + ' 份过期 keybox' : '没有需要清理的', 'ok');
      ctx.refresh();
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
  page.appendChild(disclosure('更多 keybox 操作', () => moreActs, { hint: '导入链接、过期清理、重签、自动拉取' }));

  /* 启动度量 */
  if (boot.data) {
    const bh = card('kl-card-pad');
    bh.appendChild(row('来源', boot.data.source === 'cache' ? '显式配置' : boot.data.source === 'keybox' ? 'keybox 叶证书' : '安装种子'));
    bh.appendChild(row('模式', boot.data.mode || '—'));
    bh.appendChild(row('摘要', String(boot.data.current || '').slice(0, 40) + '…', { mono: true }));
    bh.appendChild(row('比对', boot.data.status || '—'));
    details.push(section('启动度量', bh));
  }

  /* 出证日志 */
  if (logr.data) {
    const rows = (logr.data.rows || []).slice(0, 40).map((r) => [
      fmtTime(Number(r.ts) * 1000).slice(5),
      r.pkg || ('uid ' + r.uid),
      r.kind || '',
      String(r.certs || ''),
    ]);
    const box = card('kl-card-pad');
    box.appendChild(table(['时间', '应用', '动作', '链'], rows));
    box.appendChild(el('p', 'kl-hint', '共 ' + (logr.data.count || 0) + ' 条，显示最近 ' + rows.length + ' 条'));
    details.push(section('出证记录', box));
  }

  if (details.length > 1) {
    page.appendChild(disclosure('更多细节', () => details, { hint: '按应用绑定、启动度量、最近的出证记录' }));
  } else {
    page.appendChild(details[0]);
  }

  return page;
}
