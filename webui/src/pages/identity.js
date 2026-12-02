/* 身份：只留指纹与安全补丁。机型、厂商、版本号、补丁级别全部由指纹推导，
   不再让用户逐项填——填多了反而容易自相矛盾。 */

import { load, write, identities, b64 } from '../api.js';
import {
  el, card, chip, btn, iconBtn, toast, field, row, pageHead, empty, icon, sheet, closeDialog,
  menuRow, panelGroup,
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

function payload() {
  return ['FINGERPRINT=' + draft.fingerprint, 'SECURITY_PATCH=' + draft.patch].join('\n');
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
  const cur = card('kl-hero kl-hero-ok');
  const top = el('div', 'kl-hero-top');
  top.appendChild(el('span', 'kl-hero-pill', id.data.model || draft.label || '未知机型'));
  if (id.data.manufacturer) top.appendChild(chip(id.data.manufacturer));
  cur.appendChild(top);
  cur.appendChild(el('p', 'kl-fingerprint mono', id.data.fingerprint || '—'));
  const meta = el('div', 'kl-hero-meta');
  meta.appendChild(chip('补丁 ' + (id.data.security_patch || '—')));
  meta.appendChild(chip('Android ' + (id.data.os_version || '—')));
  cur.appendChild(meta);
  page.appendChild(cur);

  /* 编辑：两项。 */
  const edit = card('kl-card-pad');
  edit.appendChild(field({
    label: '指纹',
    value: draft.fingerprint,
    mono: true,
    multiline: true,
    rows: 2,
    hint: 'brand/product/device:版本/构建号:类型/标签；厂商、机型、构建号都从这一行推导',
    onInput: (e) => { draft.fingerprint = e.target.value.trim(); },
  }));
  edit.appendChild(field({
    label: '安全补丁',
    value: draft.patch,
    mono: true,
    placeholder: '2026-11-05',
    hint: '同时决定证词里的系统/厂商/启动补丁级别',
    onInput: (e) => { draft.patch = e.target.value.trim(); },
  }));
  const acts = el('div', 'kl-actions');
  acts.appendChild(btn('从目录选择', {
    variant: 'text',
    onClick: () => sheet({ title: '选择身份', content: picker(ctx) }),
  }));
  acts.appendChild(btn('保存并生效', { variant: 'filled', onClick: () => save(ctx) }));
  edit.appendChild(acts);
  page.appendChild(edit);

  /* 推导结果，让人看清两项会变成什么。 */
  const derived = card('kl-card-pad');
  derived.appendChild(el('p', 'kl-section-title', '由上面的值推导'));
  derived.appendChild(row('厂商', id.data.manufacturer || '—'));
  derived.appendChild(row('机型', id.data.model || '—'));
  derived.appendChild(row('品牌 / 产品 / 设备', [id.data.brand, id.data.product, id.data.device].filter(Boolean).join(' · ') || '—'));
  derived.appendChild(row('系统版本号', id.data.os_version || '—'));
  page.appendChild(derived);

  return page;
}
