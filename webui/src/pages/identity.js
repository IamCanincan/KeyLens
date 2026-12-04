/* 身份：只认随包目录里的预设。
 *
 * 指纹与安全补丁必须自洽（机型/构建号/补丁级别都从指纹推导），让用户手改很容易
 * 拼出「补丁比构建还新」这种组合，Play 直接只给 BASIC。所以编辑面只剩一件事：
 * 从 identities.json 里挑一份，其余字段由 core 推导。
 */

import { load, write, identities, b64 } from '../api.js';
import {
  el, card, chip, iconBtn, toast, row, section, pageHead, empty, icon, sheet, closeDialog,
  menuRow, panelGroup, switchRow, field, btn,
} from '../ui.js';
import { render as profilesPage } from './profiles.js';

const draft = { loaded: false, fingerprint: '', patch: '', label: '' };

function seedDraft(data) {
  const map = {};
  for (const f of (data && data.fields) || []) map[f.key] = f.value;
  draft.fingerprint = map.FINGERPRINT || '';
  draft.patch = map.SECURITY_PATCH || '';
  draft.label = (data && data.model) || '';
  draft.loaded = true;
}

function payload(fp, patch, model, manufacturer) {
  const lines = ['FINGERPRINT=' + fp, 'SECURITY_PATCH=' + patch];
  if (manufacturer) lines.push('MANUFACTURER=' + manufacturer);
  if (model) lines.push('MODEL=' + model);
  return lines.join('\n');
}

async function apply(pick, ctx) {
  if (!pick.FINGERPRINT) {
    toast('这份身份没有指纹，换一份', 'bad');
    return;
  }
  const r = await write('identity-save', {
    data: b64(payload(pick.FINGERPRINT, pick.SECURITY_PATCH || '', pick.MODEL || '', pick.MANUFACTURER || '')),
  });
  if (!r.ok) {
    toast('切换失败：' + r.error, 'bad');
    return;
  }
  toast('已切到 ' + (pick.MODEL || pick.label || '这份身份') + '，GMS 会重新读取', 'ok');
  draft.loaded = false;
  ctx.refresh();
}

/* 目录项只取指纹与安全补丁，其余字段由 core 推导。点一份就直接切过去。 */
function pickRow(e, ctx) {
  const item = el('button', 'kl-pick-item');
  item.type = 'button';
  const l = el('div', 'kl-pick-text');
  l.appendChild(el('span', 'kl-pick-name', e.label || e.id || '未命名'));
  const age = e.__real ? '' : (e.RELEASE ? String(e.RELEASE).replace('-', '.') + ' 发售' : '');
  const sub = e.__real
    ? (e.version_mismatch
        ? '真机指纹写 Android ' + e.fp_release + '、系统是 ' + e.system_release + ' · 选它大概率只有 BASIC'
        : '真机原始身份 · 只换 keybox')
    : [age, e.MODEL, e.SECURITY_PATCH ? '补丁 ' + e.SECURITY_PATCH : ''].filter(Boolean).join(' · ');
  l.appendChild(el('span', 'kl-pick-sub', sub || e.FINGERPRINT || ''));
  item.appendChild(l);
  const on = e.FINGERPRINT && e.FINGERPRINT === draft.fingerprint;
  if (on) item.classList.add('kl-pick-on');
  item.appendChild(icon(on ? 'check' : 'chevron'));
  item.addEventListener('click', () => {
    closeDialog();
    if (on) return;
    apply(e, ctx);
  });
  return item;
}

function picker(ctx, real) {
  const box = el('div', 'kl-picker');
  box.appendChild(el('p', 'kl-hint', '真机身份排第一，其余来自模块随包目录；点一份即时生效'));
  const list = el('div', 'kl-pick-list');
  box.appendChild(list);
  if (real && real.fingerprint) {
    list.appendChild(pickRow({
      label: '本机（真机）',
      FINGERPRINT: real.fingerprint,
      SECURITY_PATCH: real.security_patch,
      MODEL: real.model,
      MANUFACTURER: real.manufacturer,
      version_mismatch: real.version_mismatch,
      fp_release: real.fp_release,
      system_release: real.system_release,
      __real: true,
    }, ctx));
  }
  identities().then((entries) => {
    if (!entries.length && !(real && real.fingerprint)) {
      list.appendChild(empty('没有可用的目录项', '检查 webroot/identities.json 是否随包'));
      return;
    }
    for (const e of entries) {
      list.appendChild(pickRow(e, ctx));
    }
  });
  return box;
}

/* 证词里的 RootOfTrust：来源四档 + 四项取值。数据层早就有（core 的 rot 模块 + TA 的 load_rot），缺的是入口。 */
const ROT_MODES = [
  ['keybox', '跟随 keybox', '用生效箱子里 attestation 扩展声明的启动状态'],
  ['system', '跟随本机', '用本机 vbmeta 摘要与 verified boot 状态'],
  ['seed', '安装种子', '由安装种子派生的固定值'],
  ['manual', '手动', '四项自己填，换身份/换箱子都不会覆盖'],
];
const ROT_STATE = { 0: '绿色（已验证）', 1: '黄色（自签）', 2: '橙色（未验证）', 3: '红色（失败）' };

function shortHex(v) {
  const t = String(v || '');
  return t.length > 16 ? t.slice(0, 8) + '…' + t.slice(-6) : (t || '—');
}

function rotSheet(ctx, data) {
  const state = { mode: data.mode || 'keybox', state: data.state == null ? 0 : data.state };
  const body = el('div', 'kl-sheet-body');
  body.appendChild(el('p', 'kl-hint',
    '这两项会写进证词的 RootOfTrust：设备是否锁定、系统是否已验证。改完不用重启，下一次出证就按新值写。'));
  const chips = el('div', 'kl-inline');
  const buttons = ROT_MODES.map(([id, label]) => {
    const b = chip(label);
    b.addEventListener('click', () => {
      state.mode = id;
      buttons.forEach((x) => x.classList.toggle('kl-chip-on', x === b));
    });
    if (id === state.mode) b.classList.add('kl-chip-on');
    chips.appendChild(b);
    return b;
  });
  body.appendChild(chips);
  for (const [, , desc] of ROT_MODES) body.appendChild(el('p', 'kl-hint', '· ' + desc));
  const manual = { vbKey: data.vb_key || '', vbHash: data.vb_hash || '', locked: data.device_locked !== false };
  body.appendChild(field({ label: 'vbmeta 公钥摘要（手动档）', value: manual.vbKey, mono: true, onInput: (e) => { manual.vbKey = e.target.value.trim(); } }));
  body.appendChild(field({ label: 'vbmeta 摘要（手动档）', value: manual.vbHash, mono: true, onInput: (e) => { manual.vbHash = e.target.value.trim(); } }));
  body.appendChild(switchRow('设备已锁定（手动档）', manual.locked, (on) => { manual.locked = on; return true; }));
  const chips2 = el('div', 'kl-inline');
  const states = [0, 1, 2, 3].map((v) => {
    const b = chip(ROT_STATE[v].split('（')[0]);
    b.addEventListener('click', () => {
      state.state = v;
      states.forEach((x) => x.classList.toggle('kl-chip-on', x === b));
    });
    if (v === state.state) b.classList.add('kl-chip-on');
    chips2.appendChild(b);
    return b;
  });
  body.appendChild(chips2);
  const acts = el('div', 'kl-actions');
  acts.appendChild(btn('保存', {
    variant: 'filled',
    onClick: async () => {
      const payload = { mode: state.mode };
      if (state.mode === 'manual') {
        payload.vb_key = manual.vbKey;
        payload.vb_hash = manual.vbHash;
        payload.device_locked = manual.locked ? '1' : '0';
        payload.state = String(state.state);
      }
      const r = await write('boot-source', payload);
      if (!r.ok) { toast('改不动：' + r.error, 'bad'); return; }
      toast('已切换' + (state.mode === 'manual' ? '手动取值' : '来源') + '，下一次出证生效', 'ok');
      closeDialog();
      if (ctx && ctx.refresh) ctx.refresh();
    },
  }));
  body.appendChild(acts);
  sheet({ title: '证词启动状态', content: body });
}

function rotCard(ctx, data) {
  const c = card('kl-card-pad');
  const modeLabel = (ROT_MODES.find(([id]) => id === data.mode) || ['', '跟随 keybox'])[1];
  c.appendChild(row('来源', modeLabel));
  c.appendChild(row('已验证启动', ROT_STATE[data.state] || '—'));
  c.appendChild(row('设备已锁', data.device_locked === false ? '否' : '是'));
  c.appendChild(row('vbmeta 摘要', shortHex(data.vb_hash)));
  c.appendChild(row('vbmeta 公钥', shortHex(data.vb_key)));
  const act = el('button', 'kl-identity-act');
  act.type = 'button';
  act.appendChild(el('span', 'kl-identity-act-text', '改来源 / 手动取值'));
  act.appendChild(icon('chevron'));
  act.addEventListener('click', () => rotSheet(ctx, data));
  c.appendChild(act);
  return c;
}
export async function render(ctx) {
  if (ctx && ctx.sub === 'profiles') return profilesPage(ctx);
  const id = await load('identity', {}, { noCache: true });
  if (!id.data) {
    return card('kl-card-pad', el('p', 'kl-hint', '读不到身份：' + id.error));
  }
  if (!draft.loaded) seedDraft(id.data);
  const d = id.data;
  /* 真机身份：core 从各分区 build.prop 读的真值，Build.* 与它天然一致。 */
  const real = d.real && d.real.fingerprint ? d.real : null;
  const isReal = !!real && real.fingerprint === d.fingerprint;

  const page = el('div', 'kl-page');

  /* 当前身份：只读，值全部由指纹推导；底部一行就是换身份的唯一入口。 */
  const cur = card('kl-identity');
  const top = el('div', 'kl-identity-head');
  const badge = el('span', 'kl-identity-badge', icon('identity'));
  top.appendChild(badge);
  const who = el('div', 'kl-identity-who');
  who.appendChild(el('span', 'kl-identity-name', d.model || draft.label || '未知机型'));
  const maker = el('span', 'kl-identity-maker', d.manufacturer || '厂商未知');
  who.appendChild(maker);
  top.appendChild(who);
  cur.appendChild(top);
  const fpBox = el('div', 'kl-fp-box');
  fpBox.appendChild(el('span', 'kl-fp-label', '指纹'));
  fpBox.appendChild(el('p', 'kl-fingerprint mono', d.fingerprint || '—'));
  cur.appendChild(fpBox);
  const meta = el('div', 'kl-inline');
  meta.appendChild(chip('补丁 ' + (d.security_patch || '—')));
  meta.appendChild(chip('Android ' + (d.os_version || '—')));
  cur.appendChild(meta);

  identities().then((entries) => {
    const hit = entries.find((e) => e.FINGERPRINT === d.fingerprint);
    const rel = hit && hit.RELEASE;
    if (!rel) return;
    maker.textContent = (d.manufacturer || '厂商未知') + ' · ' + String(rel).replace('-', '.') + ' 发售';
  }).catch(() => {});

  /* 系统属性：默认不动。开了之后普通应用看到的机型/厂商与证词一致，
     但 Play 会拿证词厂商和系统自报厂商对照，不一致就只剩 BASIC。 */
  const spoofOn = (d.fields || []).some((f) => f.key === 'SPOOF_BUILD_MODEL' && f.value === '1');
  cur.appendChild(el('div', 'kl-identity-sep'));
  cur.appendChild(
    switchRow(
      'Build.* 也跟着改',
      spoofOn,
      async (on) => {
        if (isReal && on) {
          toast('本机身份下 Build.* 本来就是这套值，不用再伪装');
          return false;
        }
        const body =
          payload(d.fingerprint || '', d.security_patch || '', d.model || '', d.manufacturer || '') +
          '\nSPOOF_BUILD_MODEL=' + (on ? '1' : '0');
        const r = await write('identity-save', { data: b64(body) });
        if (!r.ok) {
          toast('改不动：' + r.error, 'bad');
          return false;
        }
        toast(on ? '已记下：重启后系统属性换成这套身份' : '已记下：重启后恢复真机值', 'ok');
        ctx.refresh();
      },
      '重启后生效 · Play 可能从 3/3 掉到 BASIC',
      { cls: 'kl-identity-opt' }
    )
  );

  const swap = el('button', 'kl-identity-act');
  swap.type = 'button';
  swap.appendChild(el('span', 'kl-identity-act-text', '换一份身份'));
  swap.appendChild(el('span', 'kl-identity-act-hint', '从随包目录挑'));
  swap.appendChild(icon('chevron'));
  swap.addEventListener('click', () => sheet({ title: '选择身份', content: picker(ctx, real) }));
  cur.appendChild(swap);
  page.appendChild(section('当前身份', cur));


  /* 推导结果，让人看清这份预设会变成什么。 */
  const derived = card('kl-card-pad');
  derived.appendChild(row('厂商', d.manufacturer || '—'));
  derived.appendChild(row('机型', d.model || '—'));
  derived.appendChild(row('品牌 / 产品 / 设备', [d.brand, d.product, d.device].filter(Boolean).join(' · ') || '—'));
  derived.appendChild(row('系统版本号', d.os_version || '—'));
  page.appendChild(section('由上面的值推导', derived));

  const rot = await load('boot-source', {}, { noCache: true });
  if (rot.data) page.appendChild(section('证词启动状态', rotCard(ctx, rot.data)));

  /* 按应用覆盖是另一个作用域：放在最后一条路，避开“当前身份”与推导结果。 */
  page.appendChild(panelGroup('按应用', [
    menuRow({
      icon: 'identity',
      label: '按应用覆盖',
      desc: '只给一个应用换机型、指纹或补丁级别',
      onClick: () => ctx.go('identity/profiles'),
    }),
  ]));

  return page;
}
