/* 首页：一眼看清「注入、名单、keybox、证词、体检」四件事。 */

import { load, write } from '../api.js';
import { el, card, section, row, stat, chip, btn, icon, toast, fmtDays } from '../ui.js';

function stateOf(status) {
  const ks = (status && status.keystore) || {};
  if (!ks.running) return { tone: 'bad', label: 'Keystore 未运行', detail: 'keystore2 没有响应，开机脚本可能没跑完' };
  if (!ks.injected) return { tone: 'warn', label: '未注入', detail: '库已同步但还没进 keystore2，等看门狗重试或重启模块' };
  return { tone: 'ok', label: '运行中', detail: 'keystore2 已加载模块库，目标应用走软件 TA' };
}

function hero(status) {
  const s = stateOf(status);
  const ks = (status && status.keystore) || {};
  const wd = (status && status.watchdog) || {};
  const box = card('kl-hero kl-hero-' + s.tone);
  const top = el('div', 'kl-hero-top');
  const pill = el('span', 'kl-hero-pill');
  pill.appendChild(icon(s.tone === 'ok' ? 'check' : s.tone === 'warn' ? 'warn' : 'bad'));
  pill.appendChild(el('span', null, s.label));
  top.appendChild(pill);
  const ver = String((status && status.version) || '5.0.0').replace(/^v/i, '');
  top.appendChild(el('span', 'kl-hero-version', 'v' + ver));
  box.appendChild(top);
  box.appendChild(el('h2', 'kl-hero-title', s.detail));
  const meta = el('div', 'kl-hero-meta');
  meta.appendChild(chip('keystore pid ' + (ks.pid || '—')));
  meta.appendChild(chip(wd.running ? 'watchdog ' + (wd.pid || '') : 'watchdog 未运行', wd.running ? '' : 'warn'));
  if (status && status.lib_state) meta.appendChild(chip('库 ' + status.lib_state, status.lib_state === 'synced' ? '' : 'warn'));
  box.appendChild(meta);
  return box;
}

/* 上手三步：只在确实缺东西时出现，平时不占首屏。 */
function nextSteps(status, pi, ctx) {
  const kb = (status && status.keybox) || {};
  const tg = (status && status.targets) || {};
  const steps = [];
  if (!kb.selected) {
    steps.push(['还没有 keybox', '导入一份有效的 keybox，模块才能签出完整的证明链。', 'evidence', '去导入']);
  } else if (kb.strong_ready && Number(kb.days_left) <= 7) {
    steps.push(['keybox 快到期了', '还剩 ' + (kb.days_left ?? '?') + ' 天，换一份新的可以避免 STRONG 掉档。', 'evidence', '去换一份']);
  }
  if (!Number(tg.count || 0)) {
    steps.push(['名单是空的', '选几个要拦截的应用，它们才会拿到伪装后的身份。', 'targets', '去选应用']);
  }
  if (!steps.length) return null;
  const box = card('kl-card-pad');
  for (const [title, desc, tab, label] of steps) {
    const line = el('div', 'kl-row');
    const text = el('div', 'kl-entry-text');
    text.appendChild(el('span', 'kl-entry-label', title));
    text.appendChild(el('span', 'kl-entry-desc', desc));
    line.appendChild(text);
    line.appendChild(btn(label, { variant: 'tonal', onClick: () => ctx.go(tab) }));
    box.appendChild(line);
  }
  return section('先做这两件', box);
}

function metrics(status, doctor) {
  const kb = (status && status.keybox) || {};
  const tg = (status && status.targets) || {};
  const at = (status && status.attest) || {};
  const grid = el('div', 'kl-grid-2');

  const kbTone = kb.strong_ready ? (Number(kb.days_left) <= 7 ? 'warn' : 'ok') : 'bad';
  grid.appendChild(stat('目标名单', String(tg.count || 0) + ' 个', tg.root ? '含系统应用' : '只含第三方'));
  grid.appendChild(stat('keybox', fmtDays(kb.days_left), kb.strong_ready ? 'Google 根 · ' + (kb.certs || '?') + ' 张' : '根不是 Google 或链不完整', kbTone));
  grid.appendChild(stat('证词版本', 'v' + ((at.version || 0) / 100 || '—'), (at.ids || 0) + ' 项标识 · ' + (at.stage || '—')));
  const bad = doctor ? doctor.bad : '—';
  const warn = doctor ? doctor.warn : '—';
  grid.appendChild(stat('体检', bad === 0 ? '全部正常' : bad + ' 项异常', warn + ' 项注意 · ' + (doctor ? doctor.checks : '—') + ' 项', bad === 0 ? 'ok' : 'bad'));
  return grid;
}

function readyCard(pi, ctx) {
  if (!pi) {
    return card('kl-card-pad', el('p', 'kl-hint', '这版核心还没有 pi 自检，升级后再看。'));
  }
  const tone = pi.ready ? 'ok' : 'bad';
  const box = card('kl-card-pad kl-ready-' + tone);
  const head = el('div', 'kl-row-between');
  const pill = el('span', 'kl-chip kl-chip-' + tone);
  pill.appendChild(icon(pi.ready ? 'check' : 'bad'));
  pill.appendChild(el('span', null, pi.ready ? '三绿就绪' : '三绿有阻塞'));
  head.appendChild(pill);
  head.appendChild(el('span', 'kl-hint', 'keybox ' + (pi.leaf_days_left ?? '—') + ' 天 · 池里 ' + (pi.pool ?? 0) + ' 份'));
  box.appendChild(head);
  box.appendChild(el('p', 'kl-hint', pi.summary || ''));
  for (const b of pi.blockers || []) {
    const line = el('div', 'kl-problem kl-problem-bad');
    line.appendChild(icon('bad'));
    line.appendChild(el('span', null, b));
    box.appendChild(line);
  }
  for (const n of pi.notes || []) {
    const line = el('div', 'kl-problem kl-problem-warn');
    line.appendChild(icon('warn'));
    line.appendChild(el('span', null, n));
    box.appendChild(line);
  }
  const act = el('div', 'kl-actions');
  act.appendChild(btn('重新自检', {
    icon: 'check',
    variant: 'tonal',
    onClick: async () => {
      const r = await load('pi', {}, { noCache: true });
      toast(r.error ? '自检失败：' + r.error : (r.data.ready ? '三绿就绪' : '有阻塞：' + (r.data.blockers || []).join('；')), r.error || !r.data.ready ? 'bad' : 'ok');
      ctx.refresh();
    },
  }));
  box.appendChild(act);
  return box;
}

function quickActions(ctx) {
  const wrap = el('div', 'kl-actions');
  wrap.appendChild(btn('重新体检', {
    icon: 'check',
    variant: 'tonal',
    onClick: async () => {
      const r = await load('doctor', {}, { noCache: true });
      toast(r.error ? '体检失败：' + r.error : '体检完成：' + (r.data.bad === 0 ? '没有异常' : r.data.bad + ' 项异常'), r.error ? 'bad' : 'ok');
      ctx.refresh();
    },
  }));
  wrap.appendChild(btn('复检 keybox', {
    icon: 'shield',
    variant: 'tonal',
    onClick: async () => {
      const r = await load('keybox-verify', {}, { noCache: true });
      if (r.error) toast('复检失败：' + r.error, 'bad');
      else toast(r.data.strong_ready ? '链完整，根是 ' + (r.data.root_cn || 'Google') : '链不合格：' + (r.data.certs || 0) + ' 张', r.data.strong_ready ? 'ok' : 'bad');
      ctx.refresh();
    },
  }));
  wrap.appendChild(btn('检查更新', {
    icon: 'update',
    variant: 'tonal',
    onClick: async () => {
      const r = await load('update-fetch', {}, { noCache: true });
      if (r.error) toast('检查失败：' + r.error, 'bad');
      else toast(r.data.available ? '有新版本 ' + r.data.version : '已是最新（' + (r.data.version || '未知') + '）', r.data.available ? 'ok' : 'info');
    },
  }));
  wrap.appendChild(btn('兼容自检', {
    icon: 'shield',
    variant: 'tonal',
    onClick: async () => {
      const r = await load('compat', {}, { noCache: true });
      if (r.error) return toast('自检失败：' + r.error, 'bad');
      const d = r.data;
      const badRows = (d.rows || []).filter((x) => x.status === 'bad');
      const warnRows = (d.rows || []).filter((x) => x.status === 'warn');
      if (badRows.length) toast('这台机器有 ' + badRows.length + ' 项不适合：' + badRows[0].name + ' — ' + badRows[0].detail, 'bad');
      else if (warnRows.length) toast('能跑，但 ' + warnRows.length + ' 项要注意：' + warnRows[0].name + ' — ' + warnRows[0].detail, 'warn');
      else toast('兼容自检通过：' + d.checks + ' 项全部适合这台机器（' + (d.note || '') + '）', 'ok');
    },
  }));
  return wrap;
}

function problems(status, doctor) {
  const items = [];
  for (const e of (status && status.errors) || []) items.push({ tone: 'bad', text: String(e) });
  for (const r of (doctor && doctor.rows) || []) {
    if (r.status === 'bad' || r.status === 'warn') items.push({ tone: r.status, text: r.name + '：' + r.detail + (r.hint ? '（' + r.hint + '）' : '') });
  }
  if (!items.length) return null;
  const box = el('div', 'kl-problem-list');
  for (const it of items.slice(0, 8)) {
    const line = el('div', 'kl-problem kl-problem-' + it.tone);
    line.appendChild(icon(it.tone === 'bad' ? 'bad' : 'warn'));
    line.appendChild(el('span', null, it.text));
    box.appendChild(line);
  }
  if (items.length > 8) box.appendChild(el('p', 'kl-hint', '还有 ' + (items.length - 8) + ' 项，见「更多 → 体检」'));
  return box;
}

export async function render(ctx) {
  const [st, dr, boot, pi] = await Promise.all([
    load('status', {}, { noCache: true }),
    load('doctor'),
    load('boot-hash'),
    load('pi'),
  ]);
  if (!st.data) {
    return card('kl-card-pad', el('p', 'kl-hint', '读不到状态（' + (st.code || 'E_UNKNOWN') + '）：' + st.error));
  }
  const status = st.data;
  const doctor = dr.data;
  const page = el('div', 'kl-page');

  page.appendChild(hero(status));
  const steps = nextSteps(status, pi.data, ctx);
  if (steps) page.appendChild(steps);
  page.appendChild(section('关键指标', metrics(status, doctor)));
  page.appendChild(section('三绿就绪', readyCard(pi.data, ctx)));

  if (boot.data) {
    const bh = card('kl-card-pad');
    bh.appendChild(row('启动度量来源', boot.data.source === 'cache' ? '显式配置' : boot.data.source === 'keybox' ? 'keybox 叶证书' : '安装种子'));
    bh.appendChild(row('当前摘要', String(boot.data.current || '').slice(0, 24) + '…', { mono: true }));
    page.appendChild(section('启动度量', bh));
  }

  page.appendChild(section('快捷操作', quickActions(ctx)));

  const probs = problems(status, doctor);
  if (probs) page.appendChild(section('需要留意', probs));

  const foot = el('p', 'kl-foot');
  foot.textContent = '模块 v' + (status.version_code || '') + ' · 日志 ' + (status.log_file || '—');
  page.appendChild(foot);
  return page;
}
