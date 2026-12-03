/* 身份：只认随包目录里的预设。
 *
 * 指纹与安全补丁必须自洽（机型/构建号/补丁级别都从指纹推导），让用户手改很容易
 * 拼出「补丁比构建还新」这种组合，Play 直接只给 BASIC。所以编辑面只剩一件事：
 * 从 identities.json 里挑一份，其余字段由 core 推导。
 */

import { load, write, identities, b64 } from '../api.js';
import {
  el, card, chip, btn, iconBtn, toast, row, section, pageHead, empty, icon, sheet, closeDialog,
  menuRow, panelGroup,
} from '../ui.js';
import { render as profilesPage } from './profiles.js';

const draft = { loaded: false, fingerprint: '', patch: '', label: '', base: '' };

function seedDraft(data) {
  const map = {};
  for (const f of (data && data.fields) || []) map[f.key] = f.value;
  draft.fingerprint = map.FINGERPRINT || '';
  draft.patch = map.SECURITY_PATCH || '';
  draft.label = (data && data.model) || '';
  draft.base = draft.fingerprint + '\n' + draft.patch;
  draft.loaded = true;
}

function payload() {
  return ['FINGERPRINT=' + draft.fingerprint, 'SECURITY_PATCH=' + draft.patch].join('\n');
}

function dirty() {
  return draft.fingerprint + '\n' + draft.patch !== draft.base;
}

async function save(ctx) {
  if (!draft.fingerprint) {
    toast('先选一份身份', 'bad');
    return;
  }
  const r = await write('identity-save', { data: b64(payload()) });
  if (!r.ok) {
    toast('保存失败：' + r.error, 'bad');
    return;
  }
  toast('身份已保存，GMS 会重新读取', 'ok');
  draft.loaded = false;
  ctx.refresh();
}

/* 目录项只取指纹与安全补丁，其余字段由 core 推导。 */
function picker(ctx) {
  const box = el('div', 'kl-picker');
  box.appendChild(el('p', 'kl-hint', '来自模块随包的 fingerprints 目录，离线可用'));
  const list = el('div', 'kl-pick-list');
  box.appendChild(list);
  identities().then((entries) => {
    if (!entries.length) {
      list.appendChild(empty('没有可用的目录项', '检查 webroot/identities.json 是否随包'));
      return;
    }
    for (const e of entries) {
      const item = el('button', 'kl-pick-item');
      item.type = 'button';
      const l = el('div', 'kl-pick-text');
      l.appendChild(el('span', 'kl-pick-name', e.label || e.id || '未命名'));
      const sub = [e.MODEL, e.SECURITY_PATCH ? '补丁 ' + e.SECURITY_PATCH : ''].filter(Boolean).join(' · ');
      l.appendChild(el('span', 'kl-pick-sub', sub || e.FINGERPRINT || ''));
      item.appendChild(l);
      const on = e.FINGERPRINT && e.FINGERPRINT === draft.fingerprint;
      if (on) item.classList.add('kl-pick-on');
      item.appendChild(icon(on ? 'check' : 'chevron'));
      item.addEventListener('click', () => {
        closeDialog();
        if (e.FINGERPRINT) draft.fingerprint = e.FINGERPRINT;
        if (e.SECURITY_PATCH) draft.patch = e.SECURITY_PATCH;
        draft.label = e.MODEL || e.label || draft.label;
        ctx.refresh();
      });
      list.appendChild(item);
    }
  });
  return box;
}

export async function render(ctx) {
  if (ctx && ctx.sub === 'profiles') return profilesPage(ctx);
  const id = await load('identity', {}, { noCache: true });
  if (!id.data) {
    return card('kl-card-pad', el('p', 'kl-hint', '读不到身份：' + id.error));
  }
  if (!draft.loaded) seedDraft(id.data);
  const d = id.data;

  const page = el('div', 'kl-page');
  page.appendChild(pageHead('', '出证时写进证词的设备信息', [
    iconBtn('refresh', { label: '重读', onClick: ctx.refresh }),
  ]));

  /* 按应用覆盖：给单个应用换机型/指纹/补丁，不影响别人。放最上面，别让它藏在推导卡下面。 */
  page.appendChild(panelGroup('按应用', [
    menuRow({
      icon: 'identity',
      label: '按应用覆盖',
      desc: '只给一个应用换机型、指纹或补丁级别',
      onClick: () => ctx.go('identity/profiles'),
    }),
  ]));

  /* 当前身份：只读，值全部由指纹推导。 */
  const cur = card('kl-identity');
  const top = el('div', 'kl-hero-top');
  const pill = el('span', 'kl-hero-pill');
  pill.appendChild(icon('identity'));
  pill.appendChild(el('span', null, d.model || draft.label || '未知机型'));
  top.appendChild(pill);
  if (d.manufacturer) top.appendChild(chip(d.manufacturer));
  cur.appendChild(top);
  cur.appendChild(el('p', 'kl-fingerprint mono', d.fingerprint || '—'));
  const meta = el('div', 'kl-inline');
  meta.appendChild(chip('补丁 ' + (d.security_patch || '—')));
  meta.appendChild(chip('Android ' + (d.os_version || '—')));
  cur.appendChild(meta);
  page.appendChild(section('当前身份', cur));

  /* 换一份：只给预设，不给手改。 */
  const edit = card('kl-card-pad');
  edit.appendChild(row('选中机型', draft.label || '—'));
  edit.appendChild(row('安全补丁', chip(draft.patch || '—')));
  edit.appendChild(el('p', 'kl-hint kl-hint-tight',
    '只能从随包目录里挑：顺手改指纹很容易拼出与补丁不自洽的组合，Play 会只给 BASIC。要换就整条换。'));

  const acts = el('div', 'kl-actions');
  acts.appendChild(btn('从目录选择', {
    variant: 'tonal',
    onClick: () => sheet({ title: '选择身份', content: picker(ctx) }),
  }));
  const saveBtn = btn('保存并生效', { variant: 'filled', onClick: () => save(ctx) });
  const dirtyChip = chip('有未保存的改动', 'warn');
  acts.appendChild(dirtyChip);
  acts.appendChild(saveBtn);
  edit.appendChild(acts);

  const syncDirty = () => {
    const on = dirty();
    saveBtn.disabled = !on;
    dirtyChip.style.display = on ? '' : 'none';
  };
  syncDirty();
  page.appendChild(section('换一份身份', edit));

  /* 推导结果，让人看清这份预设会变成什么。 */
  const derived = card('kl-card-pad');
  derived.appendChild(row('厂商', d.manufacturer || '—'));
  derived.appendChild(row('机型', d.model || '—'));
  derived.appendChild(row('品牌 / 产品 / 设备', [d.brand, d.product, d.device].filter(Boolean).join(' · ') || '—'));
  derived.appendChild(row('系统版本号', d.os_version || '—'));
  page.appendChild(section('由上面的值推导', derived));

  return page;
}
