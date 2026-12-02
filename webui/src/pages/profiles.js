/* 按应用覆盖：从「设备身份」进的三级页。
 *
 * 只影响身份层——该应用进程看到的机型/指纹/补丁级别可以不一样，证词仍用全局身份。
 * 列表复用名单那套板块行；覆盖值存在 /data/adb/keylens/profiles/<包名>.prop。
 */

import { load, write, b64 } from '../api.js';
import {
  el, btn, iconBtn, toast, field, empty, sheet, closeDialog, pageHead,
} from '../ui.js';

const META_LIMIT = 400;

async function ensureMeta(pkgs) {
  const want = [...new Set(pkgs)].slice(0, META_LIMIT);
  if (!want.length) return new Map();
  const r = await load('app-meta', { pkgs: want.join(',') }, { noCache: true });
  const out = new Map();
  for (const a of (r.data && r.data.apps) || []) out.set(a.pkg, a);
  return out;
}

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
      const info = meta.info.get(it.pkg) || {};
      const label = info.label && info.label !== it.pkg ? info.label : '';
      const item = el('button', 'kl-pick-item');
      item.type = 'button';
      item.appendChild(el('span', 'kl-app-icon',
        (label || it.pkg).slice(0, 1).toUpperCase()));
      const text = el('div', 'kl-pick-text');
      text.appendChild(el('span', 'kl-pick-name', label || it.pkg));
      text.appendChild(el('span', 'kl-pick-sub', it.pkg));
      item.appendChild(text);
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
  const [res, userApps, systemApps] = await Promise.all([
    load('profile', {}, { noCache: true }),
    load('apps', { mode: 'user' }, { noCache: true }),
    load('apps', { mode: 'system' }, { noCache: true }),
  ]);
  if (!res.data) return el('p', 'kl-hint', '读不到覆盖列表：' + res.error);

  const overrides = res.data.profiles || [];
  const rows = (r) => (r.data && r.data.rows) || [];
  const allApps = [...rows(userApps), ...rows(systemApps)];
  const taken = new Set(overrides.map((o) => o.pkg));
  const meta = {
    info: await ensureMeta([...allApps.map((a) => a.pkg), ...overrides.map((o) => o.pkg)]),
    apps: allApps,
  };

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
