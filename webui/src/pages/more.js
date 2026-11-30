/* 更多：体检、备份、日志、更新、设置、关于。
 * 二级页面用 hash 承载（#/more/doctor 之类），返回键回上一层。
 */

import { load, write } from '../api.js';
import * as theme from '../theme.js';
import { simple, setSimple } from '../mode.js';
import {
  el, card, section, row, badge, btn, icon, iconBtn, toast, field, switchRow, disclosure,
  fmtBytes, fmtTime, empty, pageHead, spinner, confirmDialog,
} from '../ui.js';

/* simple: false 的入口只在完整模式出现（备份、设置这种一年动一次的）。 */
const ENTRIES = [
  { sub: 'doctor', label: '体检', desc: '出问题时再看；平时首页会自动查', icon: 'check', simple: false },
  { sub: 'logs', label: '日志', desc: '模块运行日志', icon: 'logs', simple: true },
  { sub: 'update', label: '更新', desc: '检查渠道与安装新版本', icon: 'update', simple: true },
  { sub: 'about', label: '关于', desc: '版本、路径、契约', icon: 'info', simple: true },
  { sub: 'backups', label: '备份', desc: '名单 / 身份 / 开关的快照', icon: 'backup', simple: false },
  { sub: 'settings', label: '设置', desc: '主题、属性伪装、环境自查', icon: 'settings', simple: false },
];

function backHead(title, subtitle, ctx) {
  return pageHead(title, subtitle, [iconBtn('back', { label: '返回', onClick: () => ctx.go('more') })]);
}

/* ---------- 体检 ---------- */

async function doctorPage(ctx) {
  const [dr, au] = await Promise.all([load('doctor', {}, { noCache: true }), load('audit')]);
  const page = el('div', 'kl-page');
  page.appendChild(backHead('体检', dr.data ? dr.data.checks + ' 项 · ' + dr.data.bad + ' 异常 / ' + dr.data.warn + ' 注意' : '读取中', ctx));
  if (!dr.data) {
    page.appendChild(card('kl-card-pad', el('p', 'kl-hint', '读不到体检结果：' + dr.error)));
    return page;
  }
  const sum = card('kl-hero ' + (dr.data.bad === 0 ? 'kl-hero-ok' : 'kl-hero-bad'));
  const top = el('div', 'kl-hero-top');
  const pill = el('span', 'kl-hero-pill');
  pill.appendChild(icon(dr.data.bad === 0 ? 'check' : 'bad'));
  pill.appendChild(el('span', null, dr.data.bad === 0 ? (dr.data.warn ? '可用，有几项注意' : '全部正常') : '有异常'));
  top.appendChild(pill);
  sum.appendChild(top);
  sum.appendChild(el('h2', 'kl-hero-title', dr.data.bad === 0 ? '没有阻塞项' : dr.data.bad + ' 项需要处理'));
  page.appendChild(sum);

  const box = card('kl-card-pad kl-check-list');
  const lineOf = (r) => {
    const line = el('div', 'kl-check kl-check-' + r.status);
    line.appendChild(badge(r.status));
    const t = el('div', 'kl-check-text');
    t.appendChild(el('span', 'kl-check-name', r.name));
    t.appendChild(el('span', 'kl-check-detail', r.detail));
    if (r.hint && r.status !== 'ok') t.appendChild(el('span', 'kl-check-hint', r.hint));
    line.appendChild(t);
    return line;
  };
  // 默认只列要处理的：平时这一页应该是空的或只有一两条留意项。
  const rows = dr.data.rows || [];
  const bad = rows.filter((r) => r.status === 'bad');
  const warn = rows.filter((r) => r.status === 'warn');
  if (bad.length) {
    for (const r of bad) box.appendChild(lineOf(r));
    page.appendChild(section('需要处理 · ' + bad.length, box));
  }
  if (warn.length) {
    const wbox = card('kl-card-pad kl-check-list');
    for (const r of warn) wbox.appendChild(lineOf(r));
    page.appendChild(section('可以留意 · ' + warn.length, wbox));
  }
  if (!bad.length && !warn.length) {
    page.appendChild(section('没有需要处理的项', card('kl-card-pad', el('p', 'kl-hint', rows.length + ' 项都正常。真出问题时再回来这里看。'))));
  }
  if (rows.length) {
    const all = card('kl-card-pad kl-check-list');
    for (const r of rows) all.appendChild(lineOf(r));
    page.appendChild(disclosure('全部 ' + rows.length + ' 项明细', () => all, { hint: '排障或报问题时看' }));
  }

  if (au.data) {
    const a = card('kl-card-pad');
    a.appendChild(row('模块痕迹', au.data.ok ? '没有别的应用能读到的暴露' : (au.data.issues || []).length + ' 处'));
    a.appendChild(row('检查项', au.data.checked));
    a.appendChild(el('p', 'kl-hint', au.data.summary || ''));
    page.appendChild(section('环境自查', a));
  }
  return page;
}

/* ---------- 备份 ---------- */

async function backupsPage(ctx) {
  const r = await load('backups', {}, { noCache: true });
  const page = el('div', 'kl-page');
  page.appendChild(backHead('备份', '名单、身份与开关的快照', ctx));
  if (!r.data) {
    page.appendChild(card('kl-card-pad', el('p', 'kl-hint', '读不到备份：' + r.error)));
    return page;
  }
  const list = card('kl-card-pad');
  if (!(r.data.rows || []).length) list.appendChild(empty('还没有备份', '点下面的按钮建一个'));
  for (const b of r.data.rows || []) {
    const line = el('div', 'kl-backup');
    const t = el('div', 'kl-backup-text');
    t.appendChild(el('span', 'kl-backup-name', b.name));
    t.appendChild(el('span', 'kl-backup-meta', (b.files || 0) + ' 个文件 · ' + fmtBytes(b.bytes) + ' · ' + fmtTime(Number(b.created) * 1000)));
    line.appendChild(t);
    const ops = el('div', 'kl-kb-ops');
    ops.appendChild(iconBtn('backup', {
      label: '恢复',
      title: '恢复',
      onClick: () => confirmDialog('恢复备份', '会用「' + b.name + '」覆盖当前名单与身份，确定吗？', '恢复', async () => {
        const res = await write('backup-restore', { name: b.name });
        if (!res.ok) toast('恢复失败：' + res.error, 'bad');
        else toast('已恢复 ' + b.name, 'ok');
        ctx.refresh();
      }),
    }));
    ops.appendChild(iconBtn('trash', {
      label: '删除',
      title: '删除',
      onClick: async () => {
        const res = await write('backup-delete', { name: b.name });
        if (!res.ok) toast('删除失败：' + res.error, 'bad');
        else toast('已删除 ' + b.name, 'ok');
        ctx.refresh();
      },
    }));
    line.appendChild(ops);
    list.appendChild(line);
  }
  page.appendChild(section('快照 · ' + (r.data.count || 0), list));

  const name = field({ label: '新备份名', placeholder: 'before-换指纹', mono: true });
  const acts = el('div', 'kl-actions');
  acts.appendChild(btn('创建备份', {
    icon: 'backup',
    variant: 'filled',
    onClick: async () => {
      const nm = (name.querySelector('input') || {}).value || '';
      const res = await write('backup-create', nm.trim() ? { name: nm.trim() } : {});
      if (!res.ok) toast('创建失败：' + res.error, 'bad');
      else toast('已创建 ' + (res.data.name || '备份'), 'ok');
      ctx.refresh();
    },
  }));
  page.appendChild(card('kl-card-pad', name, acts));
  return page;
}

/* ---------- 日志 ---------- */

async function logsPage(ctx) {
  const r = await load('log', { lines: '200' }, { noCache: true });
  const page = el('div', 'kl-page');
  /* core 的 log 回包：lines 是总行数，text 才是内容数组（老版本可能给 lines 数组） */
  const raw = r.data || {};
  const lines = Array.isArray(raw.text) ? raw.text : Array.isArray(raw.lines) ? raw.lines : [];
  const count = typeof raw.lines === 'number' ? raw.lines : lines.length;
  page.appendChild(backHead('日志', r.data ? count + ' 行' : '读取中', ctx));
  if (!r.data) {
    page.appendChild(card('kl-card-pad', el('p', 'kl-hint', '读不到日志：' + r.error)));
    return page;
  }
  const box = card('kl-card-pad');
  const view = lines.slice(-200).reverse();
  if (!view.length) box.appendChild(empty('日志是空的'));
  const pre = el('div', 'kl-log');
  for (const line of view) pre.appendChild(el('div', 'kl-log-line', line));
  box.appendChild(pre);
  page.appendChild(box);
  const acts = el('div', 'kl-actions');
  acts.appendChild(btn('刷新', { icon: 'refresh', variant: 'tonal', onClick: ctx.refresh }));
  acts.appendChild(btn('清空日志', {
    icon: 'trash',
    variant: 'text',
    onClick: () => confirmDialog('清空日志', '会删掉模块日志，确定吗？', '清空', async () => {
      const res = await write('clear-log');
      if (!res.ok) toast('清空失败：' + res.error, 'bad');
      else toast('已清空', 'ok');
      ctx.refresh();
    }),
  }));
  page.appendChild(acts);
  return page;
}

/* ---------- 更新 ---------- */

async function updatePage(ctx) {
  const page = el('div', 'kl-page');
  page.appendChild(backHead('更新', '渠道优先，拿不到再问 GitHub', ctx));
  const host = el('div');
  page.appendChild(host);
  host.appendChild(card('kl-card-pad', spinner('检查中')));
  const r = await load('update-fetch', {}, { noCache: true });
  host.textContent = '';
  const info = card('kl-card-pad');
  if (r.error) {
    info.appendChild(el('p', 'kl-hint', '检查失败：' + r.error));
  } else {
    info.appendChild(row('来源', r.data.source === 'channel' ? '渠道 update.json' : 'GitHub Release'));
    info.appendChild(row('可用版本', (r.data.version || '—') + ' (' + (r.data.version_code || '—') + ')'));
    info.appendChild(row('当前版本', (r.data.installed_version || '—') + ' (' + (r.data.installed_code || '—') + ')'));
    info.appendChild(row('状态', r.data.available ? '有新版本' : '已是最新'));
    if (r.data.available) {
      info.appendChild(btn('下载并安装', {
        icon: 'download',
        variant: 'filled',
        onClick: async () => {
          const res = await write('update-install', {});
          if (!res.ok) toast('安装失败：' + res.error, 'bad');
          else toast('已交给 kernelSU 安装，稍后重启生效', 'ok');
        },
      }));
    }
  }
  host.appendChild(info);
  return page;
}

/* ---------- 设置 ---------- */

async function settingsPage(ctx) {
  const [props, st] = await Promise.all([load('props'), load('status')]);
  const page = el('div', 'kl-page');
  page.appendChild(backHead('设置', '主题、伪装开关与环境', ctx));

  const th = card('kl-card-pad');
  const modes = el('div', 'kl-segmented');
  const cur = theme.read();
  for (const m of theme.modes()) {
    const b = el('button', 'kl-seg' + (m.id === cur ? ' active' : ''));
    b.type = 'button';
    b.textContent = m.label;
    b.addEventListener('click', () => {
      theme.set(m.id);
      [...modes.children].forEach((c) => c.classList.toggle('active', c === b));
    });
    modes.appendChild(b);
  }
  th.appendChild(el('div', 'kl-seg-label', '外观'));
  th.appendChild(modes);
  page.appendChild(section('外观', th));

  const mask = card('kl-card-pad');
  const on = !!(st.data && st.data.props_masking);
  const sw = el('label', 'kl-switch-row kl-switch-row-flat');
  const txt = el('div', 'kl-switch-text');
  txt.appendChild(el('span', 'kl-switch-label', '属性伪装'));
  txt.appendChild(el('span', 'kl-switch-hint', on ? '正在伪装 17 个启动属性' : '已关闭，真机属性原样暴露'));
  sw.appendChild(txt);
  const pill = el('span', 'kl-switch' + (on ? ' on' : ''));
  pill.appendChild(el('span', 'kl-switch-knob'));
  sw.appendChild(pill);
  sw.addEventListener('click', async () => {
    const res = await write('props', { mode: on ? 'off' : 'on' });
    if (!res.ok) toast('切换失败：' + res.error, 'bad');
    else toast(on ? '已关闭属性伪装' : '已开启属性伪装', 'ok');
    ctx.refresh();
  });
  mask.appendChild(sw);
  page.appendChild(section('启动属性', mask));

  const audit = card('kl-card-pad');
  audit.appendChild(el('p', 'kl-hint', '检查模块目录与 keystore 目录里有没有别的应用能读到的文件。'));
  audit.appendChild(btn('运行环境自查', {
    icon: 'shield',
    variant: 'tonal',
    onClick: async () => {
      const res = await load('audit', {}, { noCache: true });
      if (res.error) toast('自查失败：' + res.error, 'bad');
      else toast(res.data.ok ? '没有暴露：' + res.data.checked + ' 项通过' : '发现 ' + (res.data.issues || []).length + ' 处暴露', res.data.ok ? 'ok' : 'bad');
    },
  }));
  page.appendChild(section('环境', audit));
  return page;
}

/* ---------- 关于 ---------- */

async function aboutPage(ctx) {
  const [env, contract, au, backend, rkp, store, ident] = await Promise.all([
    load('env'), load('contract', {}, { noCache: true }), load('audit'), load('backend-info'),
    load('rkp'), load('store-check'), load('identity', {}, { noCache: true }),
  ]);
  const page = el('div', 'kl-page');
  page.appendChild(backHead('关于', '版本、路径与契约', ctx));

  const ver = card('kl-card-pad');
  if (contract.data) {
    ver.appendChild(row('契约版本', 'api ' + contract.data.api));
    ver.appendChild(row('核心版本', contract.data.version || '—'));
    ver.appendChild(row('命令数', (contract.data.commands || []).length));
  }
  page.appendChild(section('模块', ver));

  if (env.data) {
    const p = card('kl-card-pad');
    p.appendChild(row('模块目录', env.data.paths.moddir, { mono: true }));
    p.appendChild(row('数据目录', env.data.paths.home, { mono: true }));
    p.appendChild(row('keystore', env.data.paths.keystore, { mono: true }));
    page.appendChild(section('路径', p));
    const sys = card('kl-card-pad');
    sys.appendChild(row('Android', env.data.system.android + ' · SDK ' + env.data.system.sdk));
    sys.appendChild(row('内核', env.data.system.kernel));
    sys.appendChild(row('SELinux', env.data.system.selinux ? 'enforcing' : 'permissive'));
    sys.appendChild(row('toybox / sh', (env.data.tools.toybox ? '有' : '无') + ' / ' + (env.data.tools.sh ? '有' : '无')));
    page.appendChild(section('系统', sys));
  }

  if (backend.data) {
    const b = card('kl-card-pad');
    /* backend-info 是给老界面用的宽表，含 hash/路径等长值；这里只挑人要看的那几个 */
    const pick = [
      ['backend', '后端'],
      ['backend_name', '后端名'],
      ['module_version', '模块版本'],
      ['module_dir', '模块目录'],
      ['target_entries', '名单条数'],
      ['keybox_bytes', 'keybox 大小'],
      ['keybox_not_after', 'keybox 到期'],
      ['keystore_pid', 'keystore pid'],
    ];
    let shown = 0;
    for (const [k, label] of pick) {
      if (backend.data[k] === undefined || backend.data[k] === null || backend.data[k] === '') continue;
      let v = backend.data[k];
      if (k === 'keybox_not_after') {
        const ms = Number(v);
        v = ms > 0 ? fmtTime(ms) : '—';
      } else if (k === 'keybox_bytes') {
        v = fmtBytes(Number(v));
      }
      b.appendChild(row(label, String(v), { mono: k === 'module_dir' }));
      shown++;
    }
    if (!shown) {
      const keys = Object.keys(backend.data).filter((k) => String(backend.data[k]).length <= 40);
      for (const k of keys.slice(0, 8)) b.appendChild(row(k, String(backend.data[k]), { mono: true }));
    }
    page.appendChild(section('KeyMint HAL', b));
  }

  if (au.data) {
    const a = card('kl-card-pad');
    a.appendChild(row('环境自查', au.data.ok ? '通过' : '有问题'));
    a.appendChild(row('检查项', au.data.checked));
    a.appendChild(el('p', 'kl-hint', au.data.summary || ''));
    page.appendChild(section('环境', a));
  }

  if (store.data) {
    /* 商店签名：形如 PF 的机型被重签时要靠 spoofSignature，这里先说「要不要」和「开没开」 */
    const flags = {};
    for (const f of (ident.data && ident.data.fields) || []) flags[f.key] = f.value;
    const sigOn = flags.spoofSignature === 'true';
    const sigScope = flags.SPOOF_SIG_SCOPE === 'all' ? '所有应用' : '跟随身份作用域';
    const s = card('kl-card-pad');
    s.appendChild(row('Play 商店', store.data.installed ? '已安装' : '没装'));
    if (store.data.installed) {
      s.appendChild(row('签名', store.data.play_signature ? store.data.play_signature + '…' : '未知', { mono: true }));
      s.appendChild(row('原版签名', store.data.genuine ? '是' : '不是'));
      s.appendChild(row('需要 spoofSignature', store.data.needs_spoof_signature ? '需要' : '不需要'));
      s.appendChild(row('spoofSignature', sigOn ? '已开（' + sigScope + '）' : '关'));
      s.appendChild(row('GMS', store.data.gms_present ? '有' : '没有'));
    }
    for (const line of store.data.notes || []) s.appendChild(el('p', 'kl-hint', line));
    page.appendChild(section('商店兼容', s));
  }

  if (rkp.data) {
    /* RKP 原样交给真 TEE，我们不拦；这里只是把“在不在、会不会被我们改”讲清楚 */
    const k = card('kl-card-pad');
    k.appendChild(row('远端配置组件', rkp.data.present ? '有' : '没有'));
    if (rkp.data.present) {
      k.appendChild(row('协议版本', String(rkp.data.version || '—')));
      k.appendChild(row('由我们拦截', rkp.data.intercepted ? '是' : '否，原样交给真 TEE'));
    }
    k.appendChild(el('p', 'kl-hint', rkp.data.note || ''));
    page.appendChild(section('RKP', k));
  }

  const foot = el('p', 'kl-foot');
  foot.textContent = 'KeyLens v5 · 自托管软件 KeyMint · MIT';
  page.appendChild(foot);
  return page;
}

/* ---------- 入口 ---------- */

export async function render(ctx) {
  if (ctx.sub) {
    switch (ctx.sub) {
      case 'doctor': return doctorPage(ctx);
      case 'backups': return backupsPage(ctx);
      case 'logs': return logsPage(ctx);
      case 'update': return updatePage(ctx);
      case 'settings': return settingsPage(ctx);
      case 'about': return aboutPage(ctx);
      default: break;
    }
  }
  const page = el('div', 'kl-page');
  page.appendChild(pageHead('更多', '体检、备份与运行设置'));
  const modeBox = card('kl-card-pad');
  modeBox.appendChild(switchRow('完整模式', !simple(), (on) => {
    setSimple(!on);
    toast(on ? '已切到完整模式' : '已切到简单模式');
  }, '关掉后只留日常几步；身份、备份、设置等高级入口收起来'));
  page.appendChild(section('显示', modeBox));
  const list = card('kl-card-pad kl-entries');
  for (const e of ENTRIES) {
    if (!e.simple && simple()) continue;
    const item = el('button', 'kl-entry');
    item.type = 'button';
    const ic = el('span', 'kl-entry-icon');
    ic.appendChild(icon(e.icon));
    item.appendChild(ic);
    const t = el('div', 'kl-entry-text');
    t.appendChild(el('span', 'kl-entry-label', e.label));
    t.appendChild(el('span', 'kl-entry-desc', e.desc));
    item.appendChild(t);
    item.appendChild(icon('chevron'));
    item.addEventListener('click', () => ctx.go('more/' + e.sub));
    list.appendChild(item);
  }
  page.appendChild(list);
  return page;
}
