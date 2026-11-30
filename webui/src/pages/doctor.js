/* 体检：23 项自检。
 *
 * 平时首页会自动查一次，只有真的出问题时才从这里进来细看。
 */

import { load } from '../api.js';
import {
  el, card, section, badge, icon, iconBtn, disclosure, pageHead,
} from '../ui.js';

async function doctorPage(ctx) {
  const dr = await load('doctor', {}, { noCache: true });
  const page = el('div', 'kl-page');
  page.appendChild(pageHead(
    '体检',
    dr.data ? dr.data.checks + ' 项 · ' + dr.data.bad + ' 异常 / ' + dr.data.warn + ' 注意' : '读取中',
    [iconBtn('back', { label: '返回', onClick: () => ctx.go('features') })],
  ));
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
    page.appendChild(section('没有需要处理的项', card('kl-card-pad', el('p', 'kl-hint', rows.length + ' 项都正常。'))));
  }
  if (rows.length) {
    const all = card('kl-card-pad kl-check-list');
    for (const r of rows) all.appendChild(lineOf(r));
    page.appendChild(disclosure('全部 ' + rows.length + ' 项明细', () => all, { hint: '排障或报问题时看' }));
  }

  return page;
}

export async function render(ctx) {
  return doctorPage(ctx);
}