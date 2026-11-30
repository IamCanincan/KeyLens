/* 更多：体检、备份、日志、更新、设置、关于。
 * 二级页面用 hash 承载（#/more/doctor 之类），返回键回上一层。
 */

import { load, write } from '../api.js';
import * as theme from '../theme.js';
import {
  el, card, section, row, badge, btn, icon, iconBtn, toast, field, disclosure,
  empty, pageHead, spinner, confirmDialog,
} from '../ui.js';

/* 入口按「多久动一次」排：身份与日志是常看的，备份/设置一年动一次放后面。
 * identity 不是一个子页，而是独立页，所以用 go 直接指定路由。 */
const ENTRIES = [
  { sub: 'identity', go: 'identity', label: '身份', desc: '机型伪装、作用域、商店签名', icon: 'identity' },
  { sub: 'doctor', label: '体检', desc: '出问题时再看；平时首页会自动查', icon: 'check' },
  { sub: 'logs', label: '日志', desc: '模块运行日志', icon: 'logs' },
  { sub: 'settings', label: '设置', desc: '主题与属性伪装', icon: 'settings' },
  { sub: 'about', label: '关于', desc: '版本、路径、契约', icon: 'info' },
];

function backHead(title, subtitle, ctx) {
  return pageHead(title, subtitle, [iconBtn('back', { label: '返回', onClick: () => ctx.go('more') })]);
}

/* ---------- 体检 ---------- */

async function doctorPage(ctx) {
  const dr = await load('doctor', {}, { noCache: true });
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
  return page;
}

/* ---------- 关于 ---------- */

async function aboutPage(ctx) {
  const [contract, st] = await Promise.all([
    load('contract', {}, { noCache: true }), load('status'),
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


  if (st.data) {
    /* 详情页只放「一眼要看的运行事实」；宽表（hash/路径/字节数）属于日志和命令行 */
    const b = card('kl-card-pad');
    const s = st.data;
    b.appendChild(row('版本', s.version + ' · ' + s.version_code));
    b.appendChild(row('keystore', s.keystore && s.keystore.running ? 'pid ' + s.keystore.pid + (s.keystore.injected ? ' · 已注入' : ' · 未注入') : '未运行'));
    b.appendChild(row('KeyMint HAL', s.hook && s.hook.present ? 'v' + s.hook.hal_version + (s.hook.supported ? ' · 门禁通过' : ' · 版本不支持') : '未发现'));
    b.appendChild(row('keybox', s.keybox && s.keybox.selected ? s.keybox.selected + ' · ' + s.keybox.days_left + ' 天' : '没有生效中的 keybox'));
    b.appendChild(row('名单', String(s.targets && s.targets.count || 0) + ' 个应用'));
    page.appendChild(section('运行状态', b));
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
      case 'logs': return logsPage(ctx);
      case 'settings': return settingsPage(ctx);
      case 'about': return aboutPage(ctx);
      default: break;
    }
  }
  const page = el('div', 'kl-page');
  page.appendChild(pageHead('更多', '身份、体检与运行设置'));
  const list = card('kl-card-pad kl-entries');
  for (const e of ENTRIES) {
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
    item.addEventListener('click', () => ctx.go(e.go || 'more/' + e.sub));
    list.appendChild(item);
  }
  page.appendChild(list);
  return page;
}
