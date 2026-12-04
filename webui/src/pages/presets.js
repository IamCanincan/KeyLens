/* 配置档案：把一份「keybox + 身份 + 补丁」存成一套，换机器时一键切过去。
 *
 * 主流方案（TEESimulator v4.0）管这个叫 profile：一份档就是一套证书链加一套
 * 设备身份，可以整体切换、也可以指派给某个应用。我们这边原本散在三个页面，
 * 换一台机器要跑三趟，还要自己记住哪份 keybox 配哪份指纹。
 *
 * 档案只存在本机 localStorage（webui/src/presets.js），真正的写盘仍然走
 * keybox-use / identity-save / keybox-bind / profile 这些既有命令 —— 不新增
 * 契约命令，档案丢了最多重存一次，不会影响出证链路。
 */

import { load } from '../api.js';
import { list, save, remove, describe, applyGlobal, applyApp, exportJson, importJson } from '../presets.js';
import { loadMeta, metaCache, pkgShell, fillRow } from '../appmeta.js';
import {
  el, card, btn, iconBtn, empty, toast, sheet, closeDialog, field, chip,
} from '../ui.js';

/* 一行档案：名字 + 组成（keybox · 机型 · 补丁）+ 应用/删除。 */
function presetRow(p, ctx, cur) {
  const box = card('kl-card-pad kl-preset');
  const text = el('div', 'kl-preset-text');
  text.appendChild(el('span', 'kl-preset-name', p.name));
  text.appendChild(el('span', 'kl-preset-sub', describe(p)));
  if (cur && p.keybox === cur.keybox && p.fingerprint === cur.fingerprint) {
    text.appendChild(chip('当前生效', 'ok'));
  }
  box.appendChild(text);

  const acts = el('div', 'kl-preset-acts');
  acts.appendChild(btn('应用', {
    variant: 'filled',
    onClick: async () => {
      const r = await applyGlobal(p);
      if (!r.ok) {
        const where = r.step === 'keybox' ? '换 keybox 时' : '写身份时';
        toast(where + '失败：' + r.error, 'bad');
        return;
      }
      toast('已切到「' + p.name + '」', 'ok');
      ctx.refresh();
    },
  }));
  acts.appendChild(btn('指派', {
    variant: 'text',
    onClick: () => sheet({ title: '把「' + p.name + '」指派给应用', content: assignSheet(p, ctx) }),
  }));
  acts.appendChild(iconBtn('trash', {
    label: '删除「' + p.name + '」',
    title: '删除',
    onClick: () => {
      remove(p.id);
      toast('已删除「' + p.name + '」', 'ok');
      ctx.refresh();
    },
  }));
  box.appendChild(acts);
  return box;
}

/* 指派：挑一个应用，把这份档的 keybox 与指纹/补丁写到它头上。 */
function assignSheet(p, ctx) {
  const box = el('div', 'kl-picker');
  box.appendChild(el('p', 'kl-hint',
    '指派后这个应用单独用这份档案的 keybox 与身份，其他应用不受影响；新启动时生效。'));
  const list = el('div', 'kl-pick-list');
  box.appendChild(list);
  const items = new Map();

  load('apps', { mode: 'user' }).then((res) => {
    const rows = ((res.data && res.data.rows) || []).slice();
    if (!rows.length) {
      list.appendChild(empty('没有可指派的第三方应用'));
      return;
    }
    for (const r of rows) {
      const item = pkgShell(r.pkg, '', 'button');
      fillRow(item, r.pkg);
      item.addEventListener('click', async () => {
        const out = await applyApp(p, r.pkg);
        if (!out.ok) {
          const where = out.step === 'keybox' ? '换 keybox 时' : '写覆盖时';
          toast(where + '失败：' + out.error, 'bad');
          return;
        }
        const info = metaCache.get(r.pkg) || {};
        toast('已指派给 ' + (info.label || r.pkg), 'ok');
        closeDialog();
        ctx.refresh();
      });
      items.set(r.pkg, item);
      list.appendChild(item);
    }
    loadMeta(rows.map((r) => r.pkg), {
      icons: true,
      onMeta: () => { for (const [pkg, item] of items) fillRow(item, pkg); },
    }).catch(() => {});
  });
  return box;
}

/* 存一份：名字默认「机型 · keybox」，用户只改名字。 */
function saveSheet(ident, pool, ctx) {
  const items = list();
  const active = ((pool && pool.entries) || []).find((e) => e.status === 'active' || e.active);
  const box = el('div', 'kl-form');

  const name = field({
    label: '名字',
    value: [
      (ident && ident.model) || '当前机型',
      (active && active.name) || '',
    ].filter(Boolean).join(' · '),
    hint: '存的是当前 keybox、当前指纹与补丁；以后换机器直接点「应用」',
  });
  box.appendChild(name);
  const nameInput = name.querySelector('.kl-input');

  const meta = el('div', 'kl-inline');
  if (active && active.name) meta.appendChild(chip('keybox ' + active.name));
  if (ident && ident.security_patch) meta.appendChild(chip('补丁 ' + ident.security_patch));
  if (items.length) meta.appendChild(chip('已有 ' + items.length + ' 份'));
  box.appendChild(meta);

  const acts = el('div', 'kl-actions');
  acts.appendChild(btn('取消', { variant: 'text', onClick: () => closeDialog() }));
  acts.appendChild(btn('保存', {
    variant: 'filled',
    onClick: () => {
      const title = ((nameInput && nameInput.value) || '').trim();
      if (!title) {
        toast('给它起个名字', 'bad');
        return;
      }
      save({
        name: title,
        keybox: (active && active.name) || '',
        fingerprint: (ident && ident.fingerprint) || '',
        patch: (ident && ident.security_patch) || '',
        model: (ident && ident.model) || '',
        manufacturer: (ident && ident.manufacturer) || '',
      });
      closeDialog();
      toast('已存成「' + title + '」', 'ok');
      ctx.refresh();
    },
  }));
  box.appendChild(acts);
  sheet({ title: '把当前配置存成档案', content: box });
}

export async function render(ctx) {
  const page = el('div', 'kl-page');
  const ident = await load('identity', {}, { noCache: true });
  const pool = await load('keybox-pool', {}, { noCache: true });
  const items = list();

  const desc = el('p', 'kl-hint', '一份档案 = 一套 keybox + 一套指纹与补丁。'
    + '只存在本机，换机不会自动带走。');
  page.appendChild(desc);

  if (!items.length) {
    page.appendChild(card('kl-card-pad', empty(
      '还没有档案',
      '先把当前 keybox 与身份存成一份，之后再换机型就点一下切过去',
    )));
  } else {
    const active = ((pool.data && pool.data.entries) || []).find((e) => e.status === 'active' || e.active);
    const cur = {
      keybox: (active && active.name) || '',
      fingerprint: (ident.data && ident.data.fingerprint) || '',
    };
    for (const p of items) page.appendChild(presetRow(p, ctx, cur));
  }

  const tools = el('div', 'kl-actions');
  tools.appendChild(btn('导出', {
    variant: 'text',
    disabled: !items.length,
    onClick: () => {
      const box = el('div', 'kl-form');
      box.appendChild(el('p', 'kl-hint', '把这段 JSON 抄到别的机器上，用「导入」贴回去即可；模块本身不联网。'));
      const ta = el('textarea', 'kl-input kl-mono');
      ta.rows = 12;
      ta.value = exportJson();
      ta.readOnly = true;
      box.appendChild(ta);
      sheet({ title: '导出档案', content: box });
    },
  }));
  tools.appendChild(btn('导入', {
    variant: 'text',
    onClick: () => {
      const box = el('div', 'kl-form');
      box.appendChild(el('p', 'kl-hint', '粘贴之前导出的 JSON，同名不同 id 会作为两条合并。'));
      const ta = el('textarea', 'kl-input kl-mono');
      ta.rows = 10;
      ta.setAttribute('placeholder', '{ "v": 1, "items": [ … ] }');
      box.appendChild(ta);
      const acts = el('div', 'kl-actions');
      acts.appendChild(btn('取消', { variant: 'text', onClick: () => closeDialog() }));
      acts.appendChild(btn('导入', {
        variant: 'filled',
        onClick: () => {
          const r = importJson(ta.value);
          if (!r.ok) {
            toast('导入失败：' + r.error, 'bad');
            return;
          }
          closeDialog();
          toast('已导入 ' + r.count + ' 份', 'ok');
          ctx.refresh();
        },
      }));
      box.appendChild(acts);
      sheet({ title: '导入档案', content: box });
    },
  }));
  page.appendChild(tools);

  page.appendChild(btn('把当前配置存成档案', {
    variant: 'filled',
    icon: 'save',
    onClick: () => saveSheet(ident.data, pool.data, ctx),
  }));
  return page;
}
