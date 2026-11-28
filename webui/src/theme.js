/* 主题：auto / light / dark，跟着系统走或手动锁定。 */

const KEY = 'keylens.theme';
const MODES = ['auto', 'light', 'dark'];

export function read() {
  try {
    const v = localStorage.getItem(KEY);
    if (MODES.includes(v)) return v;
  } catch (e) { /* 隐私模式 */ }
  return 'auto';
}

export function apply(mode) {
  const root = document.documentElement;
  if (!root) return;
  if (mode === 'auto') {
    root.removeAttribute('data-theme');
    if (root.dataset) root.dataset.theme = '';
  } else {
    root.setAttribute('data-theme', mode);
    if (root.dataset) root.dataset.theme = mode;
  }
}

export function set(mode) {
  if (!MODES.includes(mode)) return;
  try {
    localStorage.setItem(KEY, mode);
  } catch (e) { /* 忽略 */ }
  apply(mode);
}

export function modes() {
  return [
    { id: 'auto', label: '跟随系统' },
    { id: 'light', label: '浅色' },
    { id: 'dark', label: '深色' },
  ];
}
