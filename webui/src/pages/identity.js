/* 身份：给调用方看的那套设备信息（指纹、厂商、型号、补丁级别、伪装开关）。 */

import { load, write, identities, b64 } from '../api.js';
import {
  el, card, section, panelGroup, chip, btn, icon, iconBtn, toast, field, row, selectField, switchRow, sheet, closeDialog,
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
  // 最后三项默认关：商店进程单独伪装副作用面大，开了要自己确认商店还能用。
  ['spoofVendingFinger', '商店指纹（进程）', '只把 Play 商店进程的 ro.build.fingerprint 换成上面的指纹，不动整机属性', false],
  ['spoofVendingSdk', '商店 SDK', '把 Play 商店进程的 SDK_INT 报成 32（Android 12L），用于骗过只认旧版商店的检测', false],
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
  page.appendChild(pageHead('', '出证时写进证词的设备信息', [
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
  const spoofPanels = SPOOFS.map(([key, label, hint]) => switchRow(label, draft.spoofs[key], (on) => {
    draft.spoofs[key] = on;
  }, hint));
  const spoofSection = panelGroup('伪装项', spoofPanels);
  /* 提示放在分组之外：kl-panel-group 的子元素必须是成组的卡片行（布局自检要求 2px 缝 + 圆角）。 */
  spoofSection.appendChild(el('p', 'kl-hint', '「商店指纹（进程）」与「商店 SDK」只改 Play 商店自己的进程：开了以后商店会按旧版行为工作，返回手势、登录、下载都可能变，确认没问题再留开。'));
  page.appendChild(spoofSection);

  /* 按应用覆盖：profiles/<包名>.prop。只换这个应用看到的机型与属性，证词仍用全局身份。 */
  const PF_FIELDS = [
    ['MANUFACTURER', '厂商'],
    ['MODEL', '型号'],
    ['SECURITY_PATCH', '安全补丁'],
    ['OS_VERSION', '系统版本号'],
  ];
  const pf = await load('profile', {}, { noCache: true });
  const pfBox = card('kl-card-pad');
  const pfItems = (pf.data && pf.data.profiles) || [];
  if (!pfItems.length) {
    pfBox.appendChild(el('p', 'kl-hint', '还没有按应用覆盖：所有应用都用上面的全局身份。'));
  }

  /* 覆盖编辑器：选应用 + 覆盖字段；留空的项沿用全局身份。 */
  const openEditor = async (existing) => {
    const apps = await load('apps', { mode: 'user' }, { noCache: true });
    const pkgs = (apps.data && apps.data.packages) || [];
    const values = {};
    for (const [k] of TEXT_KEYS) values[k] = draft.values[k] || '';
    if (existing) for (const f of existing.fields || []) values[f.key] = f.value;
    const chosen = { pkg: existing ? existing.pkg : (pkgs[0] || '') };
    const box = el('div', 'kl-picker');
    if (existing) {
      box.appendChild(row('应用', existing.pkg, { mono: true }));
    } else if (pkgs.length) {
      box.appendChild(selectField({
        label: '应用',
        value: chosen.pkg,
        options: pkgs.map((p) => ({ value: p, label: p })),
        hint: '按包名覆盖；只影响这个应用看到的机型与属性',
        onChange: (v) => { chosen.pkg = v; },
      }));
    } else {
      box.appendChild(field({
        label: '包名',
        value: chosen.pkg,
        mono: true,
        placeholder: 'com.example.app',
        onInput: (e) => { chosen.pkg = e.target.value.trim(); },
      }));
    }
    box.appendChild(field({
      label: '指纹',
      value: values.FINGERPRINT,
      mono: true,
      multiline: true,
      rows: 2,
      onInput: (e) => { values.FINGERPRINT = e.target.value.trim(); },
    }));
    const grid = el('div', 'kl-form-grid');
    for (const [k, label] of PF_FIELDS) {
      grid.appendChild(field({
        label,
        value: values[k],
        mono: k !== 'MANUFACTURER' && k !== 'MODEL',
        onInput: (e) => { values[k] = e.target.value.trim(); },
      }));
    }
    box.appendChild(grid);
    box.appendChild(el('p', 'kl-hint', '留空的项沿用全局身份；证词里仍然是全局身份，覆盖只改应用读到的 Build / 属性，重启该应用后生效。'));
    box.appendChild(btn('保存覆盖', {
      icon: 'save',
      variant: 'filled',
      onClick: async () => {
        if (!/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)+$/.test(chosen.pkg)) return toast('先选一个应用或填合法包名', 'bad');
        if (values.FINGERPRINT && values.FINGERPRINT.split('/').length < 3) return toast('指纹格式不对，至少要 brand/product/device:…', 'bad');
        const lines = [];
        if (values.FINGERPRINT) lines.push('FINGERPRINT=' + values.FINGERPRINT);
        for (const [k] of PF_FIELDS) if (values[k]) lines.push(k + '=' + values[k]);
        if (!lines.length) return toast('至少填一项；想取消覆盖就直接删掉这条', 'bad');
        const r = await write('profile', { pkg: chosen.pkg, data: b64(lines.join('\n')) });
        if (!r.ok) return toast('保存失败：' + r.error, 'bad');
        toast('覆盖已保存，重启该应用后生效', 'ok');
        closeDialog();
        ctx.refresh();
      },
    }));
    sheet({ title: existing ? '按应用覆盖' : '新建按应用覆盖', content: box });
  };

  for (const item of pfItems) {
    const line = el('div', 'kl-row kl-row-wrap');
    const text = el('div', 'kl-pick-text');
    text.appendChild(el('span', 'kl-pick-name', item.pkg));
    const m = {};
    for (const f of item.fields || []) m[f.key] = f.value;
    text.appendChild(el('span', 'kl-pick-sub', [m.MODEL, m.SECURITY_PATCH].filter(Boolean).join(' · ') || '仅覆盖部分字段'));
    text.addEventListener('click', () => openEditor(item));
    line.appendChild(text);
    line.appendChild(iconBtn('bad', {
      label: '删除 ' + item.pkg + ' 的覆盖',
      onClick: async () => {
        const r = await write('profile', { pkg: item.pkg, del: 1 });
        if (!r.ok) return toast('删除失败：' + r.error, 'bad');
        toast('已删除 ' + item.pkg + ' 的覆盖', 'ok');
        ctx.refresh();
      },
    }));
    pfBox.appendChild(line);
  }
  pfBox.appendChild(btn('新建覆盖', { icon: 'add', variant: 'tonal', onClick: () => openEditor(null) }));
  page.appendChild(section('按应用覆盖', pfBox));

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

  /* 编辑表单 */
  const form = card('kl-form-card');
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

  page.appendChild(disclosure('高级身份设置', () => advSections, {
    hint: '作用域、签名范围与自动更新',
  }));

  return page;
}

