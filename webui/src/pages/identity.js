/* 身份：只留指纹与安全补丁。机型、厂商、版本号、补丁级别全部由指纹推导，
   不再让用户逐项填——填多了反而容易自相矛盾。 */

import { load, write, identities, b64 } from '../api.js';
import {
  el, card, chip, btn, iconBtn, toast, field, row, section, pageHead, empty, icon, sheet, closeDialog,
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
  const fp = draft.fingerprint.trim();
  if (fp.split('/').length < 3) {
    toast('指纹格式不对，至少要 brand/product/device:…', 'bad');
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
      l.appendChild(el('span', 'kl-pick-sub', e.FINGERPRINT || ''));
      item.appendChild(l);
      item.appendChild(icon('chevron'));
      item.addEventListener('click', () => {
        closeDialog();
        if (e.FINGERPRINT) draft.fingerprint = e.FINGERPRINT;
        if (e.SECURITY_PATCH) draft.patch = e.SECURITY_PATCH;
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

  /* 编辑：两项。指纹可改，补丁跟着指纹走。 */
  const edit = card('kl-card-pad');
  const dirtyChip = chip('有未保存的改动', 'warn');
  const saveBtn = btn('保存并生效', { variant: 'filled', onClick: () => save(ctx) });
  const syncDirty = () => {
    const on = dirty();
    saveBtn.disabled = !on;
    dirtyChip.style.display = on ? '' : 'none';
  };
  edit.appendChild(field({
    label: '指纹',
    value: draft.fingerprint,
    mono: true,
    multiline: true,
    rows: 3,
    spellcheck: false,
    hint: 'brand/product/device:版本/构建号:类型/标签；厂商、机型、构建号都从这一行推导',
    onInput: (e) => {
      draft.fingerprint = e.target.value.trim();
      syncDirty();
    },
  }));
  edit.appendChild(row('安全补丁', chip(draft.patch || '—')));
  edit.appendChild(el('p', 'kl-hint kl-hint-tight',
    '跟着指纹走，不能单独改：补丁与构建不一致时 Play 只给 BASIC。要换补丁就用「从目录选择」整条换。'));
  const acts = el('div', 'kl-actions');
  acts.appendChild(btn('从目录选择', {
    variant: 'text',
    onClick: () => sheet({ title: '选择身份', content: picker(ctx) }),
  }));
  acts.appendChild(dirtyChip);
  acts.appendChild(saveBtn);
  edit.appendChild(acts);
  syncDirty();
  page.appendChild(section('修改', edit));

  /* 推导结果，让人看清两项会变成什么。 */
  const derived = card('kl-card-pad');
  derived.appendChild(row('厂商', d.manufacturer || '—'));
  derived.appendChild(row('机型', d.model || '—'));
  derived.appendChild(row('品牌 / 产品 / 设备', [d.brand, d.product, d.device].filter(Boolean).join(' · ') || '—'));
  derived.appendChild(row('系统版本号', d.os_version || '—'));
  page.appendChild(section('由上面的值推导', derived));

  return page;
}
