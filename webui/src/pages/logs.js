/* 日志：模块运行日志。
 *
 * 底栏第四个之前的「更多 → 日志」，现在是顶栏一级页；不再带返回按钮。
 */

import { load, write } from '../api.js';
import {
  el, card, btn, empty, pageHead, toast, confirmDialog,
} from '../ui.js';

export async function render(ctx) {
  const r = await load('log', { lines: '200' }, { noCache: true });
  const page = el('div', 'kl-page');
  /* core 的 log 回包：lines 是总行数，text 才是内容数组（老版本可能给 lines 数组） */
  const raw = r.data || {};
  const lines = Array.isArray(raw.text) ? raw.text : Array.isArray(raw.lines) ? raw.lines : [];
  const count = typeof raw.lines === 'number' ? raw.lines : lines.length;
  page.appendChild(pageHead('日志', r.data ? count + ' 行' : '读取中'));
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