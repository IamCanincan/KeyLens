/* 功能：模块的四个主要操作面。
 *
 * 底栏四项是「主页 / 功能 / 日志 / 设置」，具体的管理面都收在这一页里，
 * 点进去仍是独立页面（名单、证据、身份、体检），带返回。
 */

import { pageHead, menuRow, groupRows, el } from '../ui.js';

const ENTRIES = [
  {
    go: 'targets',
    label: '目标名单',
    desc: '哪些应用走软件 TA；自动同步开关',
    icon: 'list',
  },
  {
    go: 'evidence',
    label: 'keybox 与出证',
    desc: '证书链、剩余天数、按应用绑定、最近的出证记录',
    icon: 'shield',
  },
  {
    go: 'identity',
    label: '身份伪装',
    desc: '机型、指纹、系统属性、商店签名与自动更新',
    icon: 'identity',
  },
  {
    go: 'doctor',
    label: '体检',
    desc: '23 项自检；平时首页会自动查，出问题再来',
    icon: 'check',
  },
];

export async function render(ctx) {
  const page = el('div', 'kl-page');
  page.appendChild(pageHead('', '名单、keybox、身份与体检'));
  const rows = ENTRIES.map((e) => menuRow({
    icon: e.icon,
    label: e.label,
    desc: e.desc,
    onClick: () => ctx.go(e.go),
  }));
  page.appendChild(groupRows(rows));
  return page;
}

export { ENTRIES };