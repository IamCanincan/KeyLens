/* 设置：外观、关于。
 *
 * 一级页，不带返回；「关于」原本是二级页，现在并进来减少一层跳转。
 */

import { load } from '../api.js';
import * as theme from '../theme.js';
import { dynamicEnabled, setDynamicEnabled } from '../dynamic-color.js';
import { el, card, section, panelGroup, row, toast, switchRow } from '../ui.js';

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

  const about = card('kl-card-pad');
  about.appendChild(row('版本', st.data?.version || '—'));
  about.appendChild(row('许可证', 'MIT'));
  page.appendChild(section('关于', about));
  return page;
}
