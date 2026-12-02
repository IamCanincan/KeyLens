/* 设置：外观、启动属性伪装、关于。
 *
 * 一级页，不带返回；「关于」原本是二级页，现在并进来减少一层跳转。
 */

import { load, write } from '../api.js';
import * as theme from '../theme.js';
import { dynamicEnabled, setDynamicEnabled } from '../dynamic-color.js';
import {
  el, card, section, panelGroup, row, toast, disclosure, switchRow,
} from '../ui.js';

export async function render(ctx) {
  const st = await load('status');
  const page = el('div', 'kl-page');

  const themePanel = card('kl-theme-panel');
  const modes = el('div', 'kl-segmented');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', '主题');
  const cur = theme.read();
  for (const m of theme.modes()) {
    const b = el('button', 'kl-seg' + (m.id === cur ? ' active' : ''));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(m.id === cur));
    b.textContent = m.label;
    b.addEventListener('click', () => {
      theme.set(m.id);
      for (const choice of modes.children) {
        choice.classList.toggle('active', choice === b);
        choice.setAttribute('aria-pressed', String(choice === b));
      }
    });
    modes.appendChild(b);
  }
  themePanel.appendChild(el('h3', 'kl-seg-label', '主题'));
  themePanel.appendChild(modes);

  /* 动态取色：Android 12+ 跟随壁纸，取不到就退回固定粉。 */
  const dynOn = dynamicEnabled();
  const dyn = switchRow('动态取色', dynOn, async (next) => {
    await setDynamicEnabled(next);
    toast(next ? '已跟随系统配色' : '已改回固定色板', 'ok');
    ctx.refresh();
  }, '跟随系统壁纸配色');
  page.appendChild(panelGroup('外观', themePanel, dyn));

  const maskingOn = !!st.data?.props_masking;
  const changeMasking = st.data ? async (next) => {
    const res = await write('props', { mode: next ? 'on' : 'off' });
    if (!res.ok) {
      toast('切换失败：' + res.error, 'bad');
      return false;
    }
    toast(next ? '已开启属性伪装' : '已关闭属性伪装', 'ok');
  } : null;
  const maskingHint = st.data ? '与身份页的按进程设置独立' : '无法读取当前配置';
  page.appendChild(disclosure('高级设置', () => switchRow('全局启动属性覆盖', maskingOn, changeMasking,
    maskingHint, { cls: 'kl-switch-row-inset' }), { hint: '全局启动属性' }));

  const about = card('kl-card-pad');
  about.appendChild(row('版本', st.data?.version || '—'));
  about.appendChild(row('许可证', 'MIT'));
  page.appendChild(section('关于', about));
  return page;
}
