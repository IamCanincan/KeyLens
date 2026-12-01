/* 设置：外观、启动属性伪装、关于。
 *
 * 一级页，不带返回；「关于」原本是二级页，现在并进来减少一层跳转。
 */

import { load, write } from '../api.js';
import * as theme from '../theme.js';
import { dynamicEnabled, setDynamicEnabled } from '../dynamic-color.js';
import {
  el, card, section, row, pageHead, toast,
} from '../ui.js';

async function aboutSection(st) {
  const contract = await load('contract', {}, { noCache: true });
  const ver = card('kl-card-pad');
  if (contract.data) {
    ver.appendChild(row('契约版本', 'api ' + contract.data.api));
    ver.appendChild(row('核心版本', contract.data.version || '—'));
    ver.appendChild(row('命令数', (contract.data.commands || []).length));
  }
  if (st.data) {
    /* 详情页只放「一眼要看的运行事实」；宽表（hash/路径/字节数）属于日志和命令行 */
    const s = st.data;
    ver.appendChild(row('版本', s.version + ' · ' + s.version_code));
    ver.appendChild(row('keystore', s.keystore && s.keystore.running ? 'pid ' + s.keystore.pid + (s.keystore.injected ? ' · 已注入' : ' · 未注入') : '未运行'));
    ver.appendChild(row('KeyMint HAL', s.hook && s.hook.present ? 'v' + s.hook.hal_version + (s.hook.supported ? ' · 门禁通过' : ' · 版本不支持') : '未发现'));
    ver.appendChild(row('keybox', s.keybox && s.keybox.selected ? s.keybox.selected + ' · ' + s.keybox.days_left + ' 天' : '没有生效中的 keybox'));
    ver.appendChild(row('名单', String(s.targets && s.targets.count || 0) + ' 个应用'));
  }
  return ver;
}

export async function render(ctx) {
  const st = await load('status');
  const page = el('div', 'kl-page');
  page.appendChild(pageHead('', '主题、伪装开关与环境'));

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

  /* 动态取色：Android 12+ 跟随壁纸，取不到就退回固定粉。 */
  const dynOn = dynamicEnabled();
  const dyn = el('label', 'kl-switch-row kl-switch-row-flat');
  const dynTxt = el('div', 'kl-switch-text');
  dynTxt.appendChild(el('span', 'kl-switch-label', '动态取色'));
  dynTxt.appendChild(el('span', 'kl-switch-hint', dynOn ? '跟随系统壁纸的配色' : '用固定的樱粉色板'));
  dyn.appendChild(dynTxt);
  const dynPill = el('span', 'kl-switch' + (dynOn ? ' on' : ''));
  dynPill.appendChild(el('span', 'kl-switch-knob'));
  dyn.appendChild(dynPill);
  dyn.addEventListener('click', async () => {
    const next = !dynamicEnabled();
    await setDynamicEnabled(next);
    toast(next ? '已跟随系统配色' : '已改回固定色板', 'ok');
    ctx.refresh();
  });
  th.appendChild(dyn);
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

  page.appendChild(section('关于', await aboutSection(st)));

  const foot = el('p', 'kl-foot');
  foot.textContent = 'KeyLens v5 · 自托管软件 KeyMint · MIT';
  page.appendChild(foot);
  return page;
}