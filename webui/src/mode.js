/* 显示模式：默认「简单」——只露日常收发件需要的那几页；完整模式再放出身份与高级入口。
 *
 * 存在 localStorage 里（键 kl-simple=1/0），改完发一个 `kl-mode` 事件，
 * 外壳监听它重建底栏，页面监听它重渲染。
 */

const KEY = 'kl-simple';

function store() {
  try {
    return globalThis.localStorage || null;
  } catch (e) {
    return null;
  }
}

/** 是否简单模式。读不到存储时按简单处理（新用户默认就该简单）。 */
export function simple() {
  const s = store();
  if (!s) return true;
  try {
    const v = s.getItem(KEY);
    return v === null ? true : v === '1';
  } catch (e) {
    return true;
  }
}

export function setSimple(on) {
  const s = store();
  try {
    if (s) s.setItem(KEY, on ? '1' : '0');
  } catch (e) { /* 隐私模式写不进去就只影响这次 */ }
  try {
    globalThis.dispatchEvent(new CustomEvent('kl-mode'));
  } catch (e) { /* 影子 DOM 里没有 window */ }
}
