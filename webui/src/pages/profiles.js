/* 按应用覆盖：从「设备身份」进的三级页。
 *
 * 只影响身份层——该应用进程看到的机型/指纹/补丁级别可以不一样，证词仍用全局身份。
 * 列表复用名单那套板块行；覆盖值存在 /data/adb/keylens/profiles/<包名>.prop。
 */

import { load, write, b64 } from '../api.js';
import {
  el, btn, iconBtn, toast, field, empty, sheet, closeDialog, pageHead,
} from '../ui.js';
import { loadMeta as loadAppMeta, metaCache, fillRow as fillAppRow, pkgShell } from '../appmeta.js';

/* `profile` 返回的字段表 → 便于展示的对象。 */
function fieldMap(fields) {
  const map = Object.create(null);
  for (const f of fields || []) map[f.key] = f.value;
  return map;
}

function summary(fields) {
  const m = fieldMap(fields);
  const bits = [];
  if (m.MODEL) bits.push(m.MODEL);
  if (m.SECURITY_PATCH) bits.push('补丁 ' + m.SECURITY_PATCH);
  if (!bits.length && m.FINGERPRINT) bits.push('自定义指纹');
  return bits.join(' · ') || '已配置';
}

function appLine(item, meta) {
  const info = meta.get(item.pkg) || {};
  const label = info.label && info.label !== item.pkg ? info.label : '';
  const row = el('div', 'kl-pkg');
  const iconBox = el('span', 'kl-app-icon');
  if (info.icon) {
    const img = el('img', 'kl-app-pic');
    img.src = 'data:image/webp;base64,' + info.icon;
    img.alt = '';
    iconBox.appendChild(img);
  } else {
    iconBox.textContent = (label || item.pkg).slice(0, 1).toUpperCase();
  }
  row.appendChild(iconBox);
  return { row, label };
}

/* 编辑器：指纹可整行覆盖，其余留空就沿用全局。 */
function editor(ctx, pkg, fields, meta) {
  const m = fieldMap(fields);
  const draft = {
    fingerprint: m.FINGERPRINT || '',
    patch: m.SECURITY_PATCH || '',
    manufacturer: m.MANUFACTURER || '',
    model: m.MODEL || '',
    osVersion: m.OS_VERSION || '',
    osPatch: m.OS_PATCH || '',
    vendorPatch: m.VENDOR_PATCH || '',
    bootPatch: m.BOOT_PATCH || '',
    sdkInt: m.DEVICE_INITIAL_SDK_INT || '',
  };
  const info = meta.get(pkg) || {};

  /* 先建应用头，再依次挂字段——假 DOM 没有 insertBefore，按顺序 append。 */
  const head = el('div', 'kl-pkg kl-pkg-bound');
  const iconBox = el('span', 'kl-app-icon');
  if (info.icon) {
    const img = el('img', 'kl-app-pic');
    img.src = 'data:image/webp;base64,' + info.icon;
    img.alt = '';
    iconBox.appendChild(img);
  } else {
    iconBox.textContent = (info.label || pkg).slice(0, 1).toUpperCase();
  }
  head.appendChild(iconBox);
  const headNames = el('div', 'kl-pkg-names');
  headNames.appendChild(el('span', 'kl-pkg-name', info.label && info.label !== pkg ? info.label : pkg));
  if (info.label && info.label !== pkg) headNames.appendChild(el('span', 'kl-pkg-id', pkg));
  head.appendChild(headNames);

  const body = el('div', 'kl-form');
  body.appendChild(head);
  body.appendChild(field({
    label: '指纹（可选）',
    value: draft.fingerprint,
    mono: true,
    multiline: true,
    rows: 2,
    placeholder: 'google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys',
    hint: '留空沿用全局身份；填了就以这一行为准，机型与厂商会从这里推导',
    onInput: (e) => { draft.fingerprint = e.target.value.trim(); },
  }));
  body.appendChild(field({
    label: '安全补丁（可选）',
    value: draft.patch,
    mono: true,
    placeholder: '2025-10-05',
    hint: '同时决定这个应用出证时的系统/厂商/启动补丁级别',
    onInput: (e) => { draft.patch = e.target.value.trim(); },
  }));
  body.appendChild(field({
    label: '厂商（可选）',
    value: draft.manufacturer,
    placeholder: 'Google',
    onInput: (e) => { draft.manufacturer = e.target.value.trim(); },
  }));
  body.appendChild(field({
    label: '机型（可选）',
    value: draft.model,
    placeholder: 'Pixel 10',
    onInput: (e) => { draft.model = e.target.value.trim(); },
  }));

  /* 补丁四档 + SDK：和 OMK 那些「证词字段」对应，每次出证都会重新读配置，
     所以保存后对下一次出证立即生效；已经在跑的进程要重启才会重新问 KeyMint。 */
  body.appendChild(el('p', 'kl-hint',
    '下面五项是证词里的补丁级别与系统版本号，留空即沿用全局身份推导出的值。保存后对下一次出证立即生效，正在运行的进程需要重启。'));
  body.appendChild(field({
    label: '系统版本号（可选）',
    value: draft.osVersion,
    mono: true,
    placeholder: '170000',
    hint: 'Android 17 = 170000，15 = 150000；一般不用改',
    onInput: (e) => { draft.osVersion = e.target.value.trim(); },
  }));
  body.appendChild(field({
    label: '系统补丁级别（可选）',
    value: draft.osPatch,
    mono: true,
    placeholder: '202610',
    hint: 'YYYYMM 六位；留空跟随安全补丁',
    onInput: (e) => { draft.osPatch = e.target.value.trim(); },
  }));
  body.appendChild(field({
    label: '厂商补丁级别（可选）',
    value: draft.vendorPatch,
    mono: true,
    placeholder: '202610',
    hint: 'YYYYMM 六位；留空跟随系统补丁',
    onInput: (e) => { draft.vendorPatch = e.target.value.trim(); },
  }));
  body.appendChild(field({
    label: '启动补丁级别（可选）',
    value: draft.bootPatch,
    mono: true,
    placeholder: '202610',
    hint: 'YYYYMM 六位；留空跟随系统补丁',
    onInput: (e) => { draft.bootPatch = e.target.value.trim(); },
  }));
  body.appendChild(field({
    label: '初始 SDK（可选）',
    value: draft.sdkInt,
    mono: true,
    placeholder: '37',
    hint: 'DEVICE_INITIAL_SDK_INT，设备首次发布的 API 级别',
    onInput: (e) => { draft.sdkInt = e.target.value.trim(); },
  }));

  const acts = el('div', 'kl-actions');
  if (fields && fields.length) {
    acts.appendChild(btn('删除覆盖', {
      variant: 'text',
      onClick: async () => {
        const r = await write('profile', { pkg, del: '1' });
        if (!r.ok) {
          toast('删除失败：' + r.error, 'bad');
          return;
        }
        toast('已删除，新启动的应用按全局身份走', 'ok');
        closeDialog();
        ctx.refresh();
      },
    }));
  }
  acts.appendChild(btn('保存覆盖', {
    variant: 'filled',
    onClick: async () => {
      const lines = [];
      if (draft.fingerprint) lines.push('FINGERPRINT=' + draft.fingerprint);
      if (draft.patch) lines.push('SECURITY_PATCH=' + draft.patch);
      if (draft.manufacturer) lines.push('MANUFACTURER=' + draft.manufacturer);
      if (draft.model) lines.push('MODEL=' + draft.model);
      if (draft.osVersion) lines.push('OS_VERSION=' + draft.osVersion);
      if (draft.osPatch) lines.push('OS_PATCH=' + draft.osPatch);
      if (draft.vendorPatch) lines.push('VENDOR_PATCH=' + draft.vendorPatch);
      if (draft.bootPatch) lines.push('BOOT_PATCH=' + draft.bootPatch);
      if (draft.sdkInt) lines.push('DEVICE_INITIAL_SDK_INT=' + draft.sdkInt);
      if (!lines.length) {
        toast('至少填一项，或者删掉这个覆盖', 'bad');
        return;
      }
      const r = await write('profile', { pkg, data: b64(lines.join('\n')) });
      if (!r.ok) {
        toast('保存失败：' + r.error, 'bad');
        return;
      }
      toast('覆盖已保存，重启该应用后生效', 'ok');
      closeDialog();
      ctx.refresh();
    },
  }));
  body.appendChild(acts);
  sheet({ title: '按应用覆盖', content: body });
}

function picker(ctx, meta, taken) {
  const body = el('div', 'kl-picker');
  const search = field({
    placeholder: '搜索应用名或包名',
    onInput: (e) => paint(e.target.value.trim().toLowerCase()),
  });
  body.appendChild(search);
  const list = el('div', 'kl-pick-list');
  body.appendChild(list);

  const paint = (q) => {
    list.textContent = '';
    if (!meta.apps.length) {
      list.appendChild(empty('读不到应用列表'));
      return;
    }
    const hits = meta.apps
      .filter((it) => !taken.has(it.pkg))
      .filter((it) => !q || it.pkg.toLowerCase().includes(q)
        || String((meta.info.get(it.pkg) || {}).label || '').toLowerCase().includes(q))
      .slice(0, 200);
    if (!hits.length) {
      list.appendChild(empty(q ? '没有匹配的应用' : '所有应用都已有覆盖'));
      return;
    }
    for (const it of hits) {
      const item = pkgShell(it.pkg, '', 'button');
      fillAppRow(item, it.pkg);
      item.addEventListener('click', () => {
        closeDialog();
        editor(ctx, it.pkg, [], meta.info);
      });
      list.appendChild(item);
    }
  };
  paint('');
  return body;
}

export async function render(ctx) {
  const [res, allApps] = await Promise.all([
    load('profile', {}, { noCache: true }),
    load('apps', { mode: 'all' }, { noCache: true }),
  ]);
  if (!res.data) return el('p', 'kl-hint', '读不到覆盖列表：' + res.error);

  const overrides = res.data.profiles || [];
  const apps = (allApps.data && allApps.data.rows) || [];
  const taken = new Set(overrides.map((o) => o.pkg));
  await loadAppMeta([...apps.map((a) => a.pkg), ...overrides.map((o) => o.pkg)], { icons: true });
  const meta = { info: metaCache, apps };

  const page = el('div', 'kl-page');
  page.appendChild(pageHead('', '只影响该应用看到的机型与补丁；证词仍是全局身份', [
    iconBtn('add', {
      label: '新建覆盖',
      onClick: () => {
        if (!meta.apps.length) {
          toast('读不到应用列表', 'bad');
          return;
        }
        sheet({ title: '选择应用', content: picker(ctx, meta, taken) });
      },
    }),
  ]));

  const listBox = el('div', 'kl-pkg-list');
  page.appendChild(listBox);

  if (!overrides.length) {
    listBox.appendChild(empty('还没有按应用覆盖'));
    listBox.appendChild(el('p', 'kl-hint', '点右上角「+」选一个应用，只给它换机型、指纹或补丁级别。'));
    return page;
  }

  for (const o of overrides) {
    const info = meta.info.get(o.pkg) || {};
    const { row, label } = appLine({ pkg: o.pkg }, meta.info);
    row.classList.add('kl-pkg-bound');
    const names = el('div', 'kl-pkg-names');
    names.appendChild(el('span', 'kl-pkg-name', label || o.pkg));
    /* 显示名和包名重复时不写两遍；副标题只说「覆盖了什么」。 */
    names.appendChild(el('span', 'kl-pkg-id', label ? summary(o.fields) : o.pkg + ' · ' + summary(o.fields)));
    row.appendChild(names);

    const acts = el('div', 'kl-pkg-actions');
    acts.appendChild(btn('编辑', {
      variant: 'text',
      onClick: () => editor(ctx, o.pkg, o.fields, meta.info),
    }));
    acts.appendChild(iconBtn('bad', {
      label: '删除 ' + o.pkg + ' 的覆盖',
      onClick: async () => {
        const r = await write('profile', { pkg: o.pkg, del: '1' });
        if (!r.ok) {
          toast('删除失败：' + r.error, 'bad');
          return;
        }
        toast('已删除 ' + o.pkg + ' 的覆盖', 'ok');
        ctx.refresh();
      },
    }));
    row.appendChild(acts);
    listBox.appendChild(row);
  }
  return page;
}
