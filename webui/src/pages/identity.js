/* 身份：给调用方看的那套设备信息（指纹、厂商、型号、补丁级别、伪装开关）。 */

import { load, write, identities, b64 } from '../api.js';
import {
  el, card, section, chip, btn, icon, iconBtn, toast, field, switchRow, sheet, closeDialog,
  pageHead, empty, disclosure,
} from '../ui.js';

const TEXT_KEYS = [
  ['FINGERPRINT', '指纹', true],
  ['MANUFACTURER', '厂商', false],
  ['MODEL', '型号', false],
  ['SECURITY_PATCH', '安全补丁', false],
  ['OS_VERSION', '系统版本号', false],
  ['OS_PATCH', '系统补丁级别', false],
  ['VENDOR_PATCH', '厂商补丁级别', false],
  ['BOOT_PATCH', '启动补丁级别', false],
  ['DEVICE_INITIAL_SDK_INT', '初始 SDK', false],
];
const SPOOFS = [
  ['spoofBuild', '指纹伪装', '把 ro.build.* 换成上面的指纹'],
  ['spoofProps', '属性伪装', '替换 vbmeta / 调试状态等 17 个启动属性'],
  ['spoofVendingBuild', '商店指纹', '只对 Play 商店换指纹'],
  // 第四项是「旧文件里没这个键时的默认」：商店签名会改回包内容，默认不擅自打开。
  ['spoofSignature', '商店签名', '把应用查到的 Play 商店签名换成 Google 原版（改回包）', false],
];

const draft = { loaded: false, values: {}, spoofs: {}, label: '' };

export function resetDraft() {
  draft.loaded = false;
  draft.values = {};
  draft.spoofs = {};
}

function fieldsMap(data) {
  const map = {};
  for (const f of (data && data.fields) || []) map[f.key] = f.value;
  return map;
}

function seedDraft(data) {
  const map = fieldsMap(data);
  draft.values = {};
  for (const [k] of TEXT_KEYS) draft.values[k] = map[k] !== undefined ? map[k] : '';
  draft.spoofs = {};
  for (const [k, , , dflt] of SPOOFS) {
    const raw = map[k] !== undefined ? map[k] : (dflt === false ? 'false' : 'true');
    draft.spoofs[k] = String(raw) === 'true';
  }
  draft.label = (data && data.model) || '';
  draft.loaded = true;
}

function payload() {
  const lines = [];
  for (const [k] of TEXT_KEYS) lines.push(k + '=' + (draft.values[k] || ''));
  lines.push('PROP_OVERRIDES=');
  for (const [k] of SPOOFS) lines.push(k + '=' + (draft.spoofs[k] ? 'true' : 'false'));
  return lines.join('\n');
}

async function save(ctx) {
  const text = payload();
  if (!draft.values.FINGERPRINT || draft.values.FINGERPRINT.split('/').length < 3) {
    toast('指纹格式不对，至少要 brand/product/device:…', 'bad');
    return;
  }
  const r = await write('identity-save', { data: b64(text) });
  if (!r.ok) {
    toast('保存失败：' + r.error, 'bad');
    return;
  }
  toast('身份已保存，GMS 会重新读取', 'ok');
  resetDraft();
  ctx.refresh();
}

function picker(ctx) {
  const box = el('div', 'kl-picker');
  const head = el('p', 'kl-hint', '来自模块随包的 fingerprints 目录，离线可用');
  box.appendChild(head);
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
        applyEntry(e);
        ctx.refresh();
      });
      list.appendChild(item);
    }
  });
  return box;
}

function applyEntry(e) {
  draft.loaded = true;
  draft.label = e.label || draft.label;
  for (const [k] of TEXT_KEYS) {
    if (e[k] !== undefined && e[k] !== null && e[k] !== '') draft.values[k] = String(e[k]);
  }
  for (const [k] of SPOOFS) {
    if (e[k] !== undefined) draft.spoofs[k] = e[k] === true || e[k] === 'true';
  }
}

export async function render(ctx) {
  const id = await load('identity', {}, { noCache: true });
  if (!id.data) {
    return card('kl-card-pad', el('p', 'kl-hint', '读不到身份：' + id.error));
  }
  if (!draft.loaded) seedDraft(id.data);

  const page = el('div', 'kl-page');
  page.appendChild(pageHead('身份伪装', '出证时写进证词的设备信息', [
    iconBtn('back', { label: '返回', onClick: () => ctx.go('more') }),
    iconBtn('refresh', { label: '重读', onClick: ctx.refresh }),
  ]));

  /* 当前身份卡 */
  const cur = card('kl-hero kl-hero-ok');
  const top = el('div', 'kl-hero-top');
  top.appendChild(el('span', 'kl-hero-pill', id.data.model || draft.values.MODEL || '未知机型'));
  if (id.data.manufacturer) top.appendChild(chip(id.data.manufacturer));
  cur.appendChild(top);
  cur.appendChild(el('p', 'kl-fingerprint mono', draft.values.FINGERPRINT || '—'));
  const meta = el('div', 'kl-hero-meta');
  meta.appendChild(chip('补丁 ' + (draft.values.SECURITY_PATCH || '—')));
  meta.appendChild(chip('SDK ' + (draft.values.DEVICE_INITIAL_SDK_INT || '—')));
  cur.appendChild(meta);
  page.appendChild(cur);

  /* 伪装开关 */
  const swBox = card('kl-card-pad');
  for (const [k, label, hint] of SPOOFS) {
    swBox.appendChild(switchRow(label, draft.spoofs[k], (on) => {
      draft.spoofs[k] = on;
    }, hint));
  }
  page.appendChild(section('伪装项', swBox));

  /* 身份层作用域：只改 identity.prop 的一行，新启动的应用立即按新作用域走 */
  const scBox = card('kl-card-pad');
  const scRow = el('div', 'kl-row kl-row-wrap');
  const SCOPES = [
    ['play', '只服务 Play', '只对 GMS 的 DroidGuard 与商店生效（默认）'],
    ['targets', '按拦截名单', '名单里的每个应用都看到伪装后的机型与属性'],
    ['all', '所有应用', '对设备上所有应用生效，副作用最大'],
  ];
  const current = (id.data.fields || []).find((f) => f.key === 'IDENTITY_SCOPE');
  const scValue = (current && current.value) || 'play';
  for (const [key, label, hint] of SCOPES) {
    const b = btn(label, {
      variant: key === scValue ? 'filled' : 'text',
      onClick: async () => {
        const r = await write('identity-scope', { scope: key });
        if (!r.ok) return toast(r.error || '切换失败');
        toast('作用域已设为 ' + key + '（新启动的应用生效）');
        ctx.refresh();
      },
    });
    b.title = hint;
    scRow.appendChild(b);
  }
  scBox.appendChild(scRow);
  scBox.appendChild(el('p', 'kl-hint', '作用域改的是配置，立刻对新启动的应用生效；身份层代码本身要重启手机才换。'));
  const advSections = [section('身份层作用域', scBox)];

  /* 商店签名范围：只装 binder hook 改写 PackageInfo 回包，不做机型/属性伪装 */
  const sgBox = card('kl-card-pad');
  const sgRow = el('div', 'kl-row kl-row-wrap');
  const sgField = (id.data.fields || []).find((f) => f.key === 'SPOOF_SIG_SCOPE');
  const sgValue = (sgField && sgField.value) || 'play';
  const SIG_SCOPES = [
    ['play', '跟随身份作用域', '只有商店与 DroidGuard 进程看到改写后的签名（默认）'],
    ['all', '所有应用', '每个应用进程都装 binder hook，只改回包，不带机型伪装'],
  ];
  for (const [key, label, hint] of SIG_SCOPES) {
    const b = btn(label, {
      variant: key === sgValue ? 'filled' : 'text',
      onClick: async () => {
        const r = await write('identity-save', { data: b64('SPOOF_SIG_SCOPE=' + key) });
        if (!r.ok) return toast(r.error || '切换失败');
        toast('签名伪装范围已设为 ' + key + '（新启动的应用生效）');
        ctx.refresh();
      },
    });
    b.title = hint;
    sgRow.appendChild(b);
  }
  sgBox.appendChild(sgRow);
  sgBox.appendChild(el('p', 'kl-hint', '只对上面的「商店签名」开着时有效；32 位应用进程装不了这个 hook。'));
  advSections.push(section('商店签名范围', sgBox));

  /* 身份自动更新：从清单拉候选（PIF 风格 JSON 或 KEY=VALUE），补丁最新优先，失败退回缓存 */
  const rfBox = card('kl-card-pad');
  const rfUrl = id.data.refresh_url || '';
  const rfDays = id.data.refresh_days === undefined || id.data.refresh_days === null ? 7 : id.data.refresh_days;
  const rfAge = id.data.refresh_cache_age_hours;
  const rfState = el('div', 'kl-row kl-row-wrap');
  rfState.appendChild(chip(rfUrl ? '来源已配置' : '来源未配置'));
  rfState.appendChild(chip(rfAge === null || rfAge === undefined ? '无缓存' : '缓存 ' + rfAge + ' 小时前'));
  rfState.appendChild(chip((id.data.refresh_entries || 0) + ' 条候选'));
  rfBox.appendChild(rfState);

  const rfDraft = { url: rfUrl, days: String(rfDays) };
  rfBox.appendChild(field({
    label: '指纹清单地址',
    value: rfDraft.url,
    mono: true,
    placeholder: 'https://…/fingerprints.json',
    hint: '支持 PIF 风格 JSON 或 KEY=VALUE 清单；留空 = 关掉自动更新',
    onInput: (e) => { rfDraft.url = e.target.value.trim(); },
  }));
  rfBox.appendChild(field({
    label: '缓存天数',
    type: 'number',
    inputmode: 'numeric',
    value: rfDraft.days,
    hint: '这段时间内不联网，直接用本地缓存；0 = 只在手动点「立即更新」时联网',
    onInput: (e) => { rfDraft.days = e.target.value.trim(); },
  }));

  const rfRow = el('div', 'kl-row kl-row-wrap');
  rfRow.appendChild(btn('保存来源', {
    variant: 'filled',
    onClick: async () => {
      const days = Number(rfDraft.days);
      if (!Number.isInteger(days) || days < 0 || days > 365) return toast('缓存天数要 0–365', 'bad');
      if (rfDraft.url && !/^https?:\/\//.test(rfDraft.url)) return toast('地址要以 http(s):// 开头', 'bad');
      const text = 'IDENTITY_REFRESH_URL=' + rfDraft.url + '\nIDENTITY_REFRESH_DAYS=' + days;
      const r = await write('identity-save', { data: b64(text) });
      if (!r.ok) return toast('保存失败：' + r.error, 'bad');
      toast(rfDraft.url ? '已保存，管家每 6 小时会按这个来源检查一次' : '已关掉自动更新', 'ok');
      ctx.refresh();
    },
  }));
  rfRow.appendChild(btn('试跑一次', {
    onClick: async () => {
      if (!rfDraft.url) return toast('先填地址', 'bad');
      const r = await write('identity-refresh', { url: rfDraft.url, dry_run: 1 });
      if (!r.ok) return toast('试跑失败：' + r.error, 'bad');
      const d = r.data || {};
      const changed = (d.changed || []).join('、');
      toast(d.applied ? '会更新：' + changed : (d.reason || '没有可更新的条目') + (changed ? '（' + changed + '）' : ''), 'ok');
    },
  }));
  rfRow.appendChild(btn('立即更新', {
    onClick: async () => {
      if (!rfDraft.url) return toast('先填地址', 'bad');
      const r = await write('identity-refresh', { url: rfDraft.url, force: 1 });
      if (!r.ok) return toast('更新失败：' + r.error, 'bad');
      const d = r.data || {};
      if (!d.applied) return toast(d.reason || '身份已是最新', 'ok');
      toast('已更新：' + (d.changed || []).join('、'), 'ok');
      ctx.refresh();
    },
  }));
  rfBox.appendChild(rfRow);
  rfBox.appendChild(el('p', 'kl-hint', '拉下来的清单会缓存在模块目录，断网时退回上一份；改完身份对之后新启动的应用生效，GMS 与商店会自动重启。'));
  advSections.push(section('身份自动更新', rfBox));

  // 日常只改伪装开关与明细；作用域、签名范围、自动更新都是「配一次就不动」的，收进折叠。
  page.appendChild(disclosure('高级：作用域、签名范围、自动更新', () => advSections, {
    hint: '配一次就不常改',
  }));

  /* 按应用的身份：profiles/<包名>.prop，覆盖全局身份的个别键。 */
  const profs = await load('profile-list', {}, { noCache: true });
  const pBox = card('kl-card-pad');
  const rows = (profs.data && profs.data.profiles) || [];
  if (!rows.length) {
    pBox.appendChild(el('p', 'kl-hint', '还没有按应用单独配置的身份；默认所有应用共用上面的全局身份。'));
  }
  for (const row of rows) {
    const line = el('div', 'kl-row');
    const name = btn(row.pkg, {
      variant: 'text',
      title: '查看这个应用覆盖了哪些键',
      onClick: async () => {
        const shown = await load('profile-list', { pkg: row.pkg }, { noCache: true });
        const box = card('kl-card-pad');
        const fields = (shown.data && shown.data.fields) || [];
        if (!fields.length) box.appendChild(el('p', 'kl-hint', '这份配置读不出来：' + shown.error));
        for (const f of fields) {
          const r = el('div', 'kl-row');
          r.appendChild(el('span', 'kl-mono', f.key));
          const v = el('span', 'kl-mono', f.value);
          v.style.flex = '1';
          v.style.textAlign = 'right';
          v.style.wordBreak = 'break-all';
          r.appendChild(v);
          box.appendChild(r);
        }
        box.appendChild(el('p', 'kl-hint', '这些键只在这个应用的进程里覆盖全局身份。'));
        sheet({ title: row.pkg + ' 的身份覆盖', content: box });
      },
    });
    name.style.flex = '1';
    name.style.justifyContent = 'flex-start';
    name.style.textAlign = 'left';
    line.appendChild(name);
    line.appendChild(iconBtn('delete', {
      label: '删除',
      onClick: async () => {
        await write('profile-delete', { pkg: row.pkg });
        toast(`已删除 ${row.pkg} 的配置`);
        ctx.refresh();
      },
    }));
    pBox.appendChild(line);
  }
  pBox.appendChild(btn('给某个应用单独配置', {
    icon: 'add',
    variant: 'tonal',
    onClick: () => sheet({ title: '按应用的身份', content: profileSheet(ctx) }),
  }));
  pBox.appendChild(el('p', 'kl-hint', '只写要覆盖的键（如 MODEL=Pixel 10），其余沿用全局身份；改完对新启动的进程生效。'));
  page.appendChild(section('按应用的身份', pBox));

  /* 编辑表单 */
  const form = card('kl-card-pad');
  form.appendChild(field({
    label: '指纹（brand/product/device:类型/构建号/时间戳:类型/签名）',
    value: draft.values.FINGERPRINT,
    mono: true,
    multiline: true,
    rows: 2,
    spellcheck: false,
    onInput: (e) => {
      draft.values.FINGERPRINT = e.target.value.trim();
    },
  }));
  const grid = el('div', 'kl-form-grid');
  for (const [k, label] of TEXT_KEYS) {
    if (k === 'FINGERPRINT') continue;
    grid.appendChild(field({
      label,
      value: draft.values[k],
      mono: k !== 'MANUFACTURER' && k !== 'MODEL' ? true : false,
      onInput: (e) => {
        draft.values[k] = e.target.value.trim();
      },
    }));
  }
  form.appendChild(grid);
  page.appendChild(section('明细', form));

  const actions = el('div', 'kl-actions');
  actions.appendChild(btn('从目录选择', {
    icon: 'list',
    variant: 'tonal',
    onClick: () => sheet({ title: '选择指纹', content: picker(ctx) }),
  }));
  actions.appendChild(btn('保存并生效', { icon: 'save', variant: 'filled', onClick: () => save(ctx) }));
  page.appendChild(actions);

  const note = el('p', 'kl-foot');
  note.textContent = '保存后会重启 GMS 与 Play 商店让它们重新出证；真机序列号 / IMEI 始终取自本机。';
  page.appendChild(note);

  return page;
}

/** 「按应用的身份」编辑面板：包名 + 若干 KEY=VALUE。 */
function profileSheet(ctx) {
  const box = el('div', 'kl-form');
  const draft = { pkg: '', text: 'MODEL=Pixel 10\nMANUFACTURER=Google\n' };
  box.appendChild(field({
    label: '包名',
    value: draft.pkg,
    mono: true,
    onInput: (e) => {
      draft.pkg = e.target.value.trim();
    },
  }));
  box.appendChild(field({
    label: '要覆盖的键（KEY=VALUE，每行一条）',
    value: draft.text,
    mono: true,
    multiline: true,
    rows: 6,
    onInput: (e) => {
      draft.text = e.target.value;
    },
  }));
  box.appendChild(btn('保存', {
    icon: 'save',
    variant: 'filled',
    onClick: async () => {
      await write('profile-save', { pkg: draft.pkg, data: b64(draft.text) });
      toast(`已保存 ${draft.pkg} 的身份`);
      closeDialog();
      ctx.refresh();
    },
  }));
  return box;
}
