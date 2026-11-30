/* 首页：先给一句话结论（有没有在跑、判定过没过），再给该做的两三步与数字。 */

import { load } from '../api.js';
import { el, card, section, stat, chip, icon, fmtDays, hero } from '../ui.js';

function stateOf(status) {
  const ks = (status && status.keystore) || {};
  if (!ks.running) return { tone: 'bad', pill: 'Keystore 未运行', title: '开机脚本可能没跑完', detail: 'keystore2 没有响应' };
  if (!ks.injected) return { tone: 'bad', pill: '未注入', title: '库已同步，还没进 keystore2', detail: '等看门狗重试，或重启一次模块' };
  return { tone: 'ok', pill: '运行中', title: '目标应用走软件 TA 出证', detail: 'keystore2 已加载模块库' };
}

/* 判定结果：pi 命令给的 labels 是唯一可信来源，三项分别对应 BASIC / DEVICE / STRONG。 */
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
      ? '完整性判定通过'
      : '有 ' + (3 - p.count) + ' 项判定未通过'
    : s.title;
  const meta = [];
  meta.push(chip('keystore ' + (ks.pid ? 'pid ' + ks.pid : '未起'), ks.running ? '' : 'bad'));
  meta.push(chip(wd.running ? '看门狗在跑' : '看门狗停了', wd.running ? '' : 'warn'));
  if (status && status.lib_state) meta.push(chip('库 ' + status.lib_state, status.lib_state === 'synced' ? '' : 'warn'));
  if (pi) for (const k of ['BASIC', 'DEVICE', 'STRONG']) meta.push(chip(k, p[k.toLowerCase()] ? 'ok' : 'bad'));
  const ver = String((status && status.version) || '5.0.0').replace(/^v/i, '');
  return hero({ pill: s.pill, tone, title, meta, version: 'v' + ver });
}

/* 上手进度：只报「还差什么」，不做跳转——每个功能只有「功能」页那一个入口，
 * 这里再放按钮就变成第二个入口了。 */
function setupStatus(status) {
  const kb = (status && status.keybox) || {};
  const tg = (status && status.targets) || {};
  const steps = [
    {
      title: '放一份 keybox',
      done: !!kb.selected && !!kb.strong_ready,
      desc: !kb.selected
        ? '没有它只能靠真 TEE 出证，拿不到 STRONG；在「功能 → keybox 与出证」里放'
        : kb.strong_ready
          ? (kb.certs || '?') + ' 张证书 · ' + fmtDays(kb.days_left)
          : '根不是 Google 或链不完整，换一份',
    },
    {
      title: '选要伪装的应用',
      done: Number(tg.count || 0) > 0,
      desc: Number(tg.count || 0) > 0 ? '已选 ' + tg.count + ' 个' : '默认含 GMS、Play 商店与 GSF；在「功能 → 目标名单」里确认',
    },
  ];
  const left = steps.filter((s2) => !s2.done).length;
  const box = el('div', 'kl-steps');
  for (let i = 0; i < steps.length; i += 1) {
    const s2 = steps[i];
    const line = el('div', 'kl-step kl-step-static' + (s2.done ? ' kl-step-done' : ''));
    line.appendChild(el('span', 'kl-step-no', s2.done ? '✓' : String(i + 1)));
    const text = el('div', 'kl-step-text');
    text.appendChild(el('span', 'kl-step-label', s2.title));
    text.appendChild(el('span', 'kl-step-hint', s2.desc));
    line.appendChild(text);
    box.appendChild(line);
  }
  return section(left ? '还差 ' + left + ' 步' : '都设置好了', box);
}

function metrics(status) {
  const kb = (status && status.keybox) || {};
  const tg = (status && status.targets) || {};
  const at = (status && status.attest) || {};
  const grid = el('div', 'kl-grid-2');

  const kbTone = kb.strong_ready ? (Number(kb.days_left) <= 7 ? 'warn' : 'ok') : 'bad';
  grid.appendChild(stat('目标名单', String(tg.count || 0) + ' 个', tg.root ? '含系统应用' : '只含第三方'));
  grid.appendChild(stat('keybox', fmtDays(kb.days_left), kb.strong_ready ? 'Google 根 · ' + (kb.certs || '?') + ' 张' : '根不是 Google 或链不完整', kbTone));
  grid.appendChild(stat('证词版本', 'v' + ((at.version || 0) / 100 || '—'), (at.ids || 0) + ' 项标识 · ' + (at.stage || '—')));
  return grid;
}

function problems(status) {
  const items = [];
  for (const e of (status && status.errors) || []) items.push({ tone: 'bad', text: String(e) });
  if (!items.length) return null;
  const box = el('div', 'kl-problem-list');
  for (const it of items.slice(0, 8)) {
    const line = el('div', 'kl-problem kl-problem-' + it.tone);
    line.appendChild(icon(it.tone === 'bad' ? 'bad' : 'warn'));
    line.appendChild(el('span', null, it.text));
    box.appendChild(line);
  }
  if (items.length > 8) box.appendChild(el('p', 'kl-hint', '还有 ' + (items.length - 8) + ' 项没显示'));
  return box;
}

export async function render() {
  const [st, pi] = await Promise.all([
    load('status', {}, { noCache: true }),
    load('pi'),
  ]);
  if (!st.data) {
    return card(null, el('p', 'kl-hint', '读不到状态（' + (st.code || 'E_UNKNOWN') + '）：' + st.error));
  }
  const status = st.data;
  const page = el('div', 'kl-page');

  page.appendChild(topHero(status, pi.data));
  page.appendChild(setupStatus(status));
  page.appendChild(section('关键指标', metrics(status)));

  const probs = problems(status);
  if (probs) page.appendChild(section('需要留意', probs));

  const foot = el('p', 'kl-foot');
  foot.textContent = '模块 v' + (status.version_code || '') + ' · 日志 ' + (status.log_file || '—');
  page.appendChild(foot);
  return page;
}