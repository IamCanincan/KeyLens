/* 功能：模块的三个主要操作面。
 *
 * 底栏四项是「主页 / 功能 / 日志 / 设置」，具体的管理面都收在这一页里，
 * 点进去仍是独立页面（名单、证据、身份），带返回。
 */

import { menuRow, panelGroup, el } from '../ui.js';

const ENTRIES = [
  {
    go: 'targets',
    label: '目标名单',
    desc: '选择生效的应用',
    icon: 'list',
  },
  {
    go: 'evidence',
    label: 'keybox 与出证',
    desc: '导入、切换和查看证书状态',
    icon: 'shield',
  },
  {
    go: 'identity',
    label: '设备身份',
    desc: '指纹与安全补丁，其余自动推导',
    icon: 'identity',
  },
  {
    go: 'presets',
    label: '配置档案',
    desc: 'keybox + 身份存成一套，换机器一键切',
    icon: 'backup',
  },
];

export async function render(ctx) {
  const page = el('div', 'kl-page');
  const rows = ENTRIES.map((e) => menuRow({
    icon: e.icon,
    label: e.label,
    desc: e.desc,
    onClick: () => ctx.go(e.go),
  }));
  page.appendChild(panelGroup('模块配置', rows));
  return page;
}

export { ENTRIES };
