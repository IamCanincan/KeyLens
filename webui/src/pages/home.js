/* 首页：先给一句话结论（有没有在跑、三绿通没通），再给该做的两三步与数字。 */

import { load } from '../api.js';
import { el, card, section, row, stat, chip, btn, icon, toast, fmtDays, hero, menuRow, groupRows, iconBtn } from '../ui.js';

function stateOf(status) {
  const ks = (status && status.keystore) || {};
  if (!ks.running) return { tone: 'bad', pill: 'Keystore 未运行', title: '开机脚本可能没跑完', detail: 'keystore2 没有响应' };
  if (!ks.injected) return { tone: 'bad', pill: '未注入', title: '库已同步，还没进 keystore2', detail: '等看门狗重试，或重启一次模块' };
  return { tone: 'ok', pill: '运行中', title: '目标应用走软件 TA 出证', detail: 'keystore2 已加载模块库' };
}

/* 三绿状态：pi 命令给的 labels 是唯一可信来源。 */
function piOf(pi) {
  const labels = (pi && pi.labels) || [];
  const has = (k) => labels.some((x) => String(x).toUpperCase().includes(k));
  return { basic: has('BASIC'), device: has('DEVICE'), strong: has('STRONG'), count: labels.length };
}

function topHero(status, pi) {
  const s = stateOf(status);
  const ks = (status && status.keystore) || {};
  const wd = (status && status.watchdog) || {};
  const p = piOf(pi);
  const ready = p.count >= 3;
  const tone = s.tone === 'ok' && (pi ? ready : true) ? 'ok' : 'bad';
  const title = pi
    ? ready
      ? '三绿已就绪'
      : '三绿还差 ' + (3 - p.count) + ' 项'
    : s.title;
  const meta = [];
  meta.push(chip('keystore ' + (ks.pid ? 'pid ' + ks.pid : '未起'), ks.running ? '' : 'bad'));
  meta.push(chip(wd.running ? '看门狗在跑' : '看门狗停了', wd.running ? '' : 'warn'));
  if (status && status.lib_state) meta.push(chip('库 ' + status.lib_state, status.lib_state === 'synced' ? '' : 'warn'));
  if (pi) for (const k of ['BASIC', 'DEVICE', 'STRONG']) meta.push(chip(k, p[k.toLowerCase()] ? 'ok' : 'bad'));
  const ver = String((status && status.version) || '5.0.0').replace(/^v/i, '');
  return hero({ pill: s.pill, tone, title, meta, version: 'v' + ver });
}

/* 上手两步：常驻首屏（新用户照着点就行），做完后变成「都设置好了」。 */
function onboarding(status, doctor, ctx) {
  const kb = (status && status.keybox) || {};
  const tg = (status && status.targets) || {};
  const steps = [
    {
      title: '放一份 keybox',
      done: !!kb.selected && !!kb.strong_ready,
      desc: !kb.selected
        ? '没有它只能靠真 TEE 出证，拿不到 STRONG'
        : kb.strong_ready
          ? (kb.certs || '?') + ' 张证书 · ' + fmtDays(kb.days_left)
          : '根不是 Google 或链不完整，换一份',
      tab: 'evidence',
      label: kb.selected ? '查看' : '去导入',
    },
    {
      title: '选要伪装的应用',
      done: Number(tg.count || 0) > 0,
      desc: Number(tg.count || 0) > 0 ? '已选 ' + tg.count + ' 个' : '默认含 GMS、Play 商店与 GSF，确认一下就好',
      tab: 'targets',
      label: '去选',
    },
  ];
  // 体检不占步骤：平时首页自动查，只有真出问题时才冒一行出来。
  if (doctor && doctor.bad > 0) {
    steps.push({
      title: '体检发现 ' + doctor.bad + ' 项异常',
      done: false,
      desc: '点开看是哪一项，按提示处理',
      tab: 'more/doctor',
      label: '去看看',
    });
  }
  const left = steps.filter((s2) => !s2.done).length;
  const box = el('div', 'kl-steps');
  for (let i = 0; i < steps.length; i += 1) {
    const s2 = steps[i];
    const line = el('button', 'kl-step' + (s2.done ? ' kl-step-done' : ''));
    line.type = 'button';
    line.appendChild(el('span', 'kl-step-no', s2.done ? '✓' : String(i + 1)));
    const text = el('div', 'kl-step-text');
    text.appendChild(el('span', 'kl-step-label', s2.title));
    text.appendChild(el('span', 'kl-step-hint', s2.desc));
    line.appendChild(text);
    line.appendChild(icon('chevron'));
    line.addEventListener('click', () => ctx.go(s2.tab));
    box.appendChild(line);
  }
  return section(left ? '开始用（还剩 ' + left + ' 步）' : '都设置好了', box);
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
    return card(null, el('p', 'kl-hint', '这版核心还没有 pi 自检，升级后再看。'));
  }
  const p = piOf(pi);
  const tone = pi.ready ? 'ok' : 'bad';
  const box = card();
  const head = el('div', 'kl-row-between');
  head.appendChild(chip(pi.ready ? '三绿就绪' : '三绿有阻塞', tone === 'ok' ? 'ok' : 'bad'));
  head.appendChild(el('span', 'kl-hint', 'keybox ' + (pi.leaf_days_left ?? '—') + ' 天 · 池里 ' + (pi.pool ?? 0) + ' 份'));
  box.appendChild(head);
  const labels = el('div', 'kl-actions');
  for (const k of ['BASIC', 'DEVICE', 'STRONG']) labels.appendChild(chip(k, p[k.toLowerCase()] ? 'ok' : 'bad'));
  if (p.count) box.appendChild(labels);
  if (pi.summary) box.appendChild(el('p', 'kl-hint', pi.summary));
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
    icon: 'refresh',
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

/* 模块这一层的入口都收在「更多」里，首页只留最短路径。 */
function shortcuts(ctx) {
  return groupRows(
    menuRow({ icon: 'identity', label: '身份伪装', desc: '机型、指纹、商店签名', onClick: () => ctx.go('identity') }),
    menuRow({ icon: 'shield', label: 'keybox 与按应用绑定', desc: '证书链、剩余天数、绑定', onClick: () => ctx.go('evidence') }),
    menuRow({ icon: 'list', label: '目标名单', desc: '哪些应用走软件 TA', onClick: () => ctx.go('targets') }),
  );
}

export async function render(ctx) {
  const [st, dr, pi] = await Promise.all([
    load('status', {}, { noCache: true }),
    load('doctor'),
    load('pi'),
  ]);
  if (!st.data) {
    return card(null, el('p', 'kl-hint', '读不到状态（' + (st.code || 'E_UNKNOWN') + '）：' + st.error));
  }
  const status = st.data;
  const doctor = dr.data;
  const page = el('div', 'kl-page');

  page.appendChild(topHero(status, pi.data));
  page.appendChild(onboarding(status, doctor, ctx));
  page.appendChild(section('关键指标', metrics(status, doctor)));
  page.appendChild(section('三绿就绪', readyCard(pi.data, ctx)));
  page.appendChild(section('快捷操作', quickActions(ctx)));

  const probs = problems(status, doctor);
  if (probs) page.appendChild(section('需要留意', probs));
  page.appendChild(section('入口', shortcuts(ctx)));

  const foot = el('p', 'kl-foot');
  foot.textContent = '模块 v' + (status.version_code || '') + ' · 日志 ' + (status.log_file || '—');
  page.appendChild(foot);
  return page;
}