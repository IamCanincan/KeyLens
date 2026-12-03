/* 管理器的原生包信息桥。
 *
 * KernelSU 的 WebViewInterface.kt 暴露了 listPackages(type) / getPackagesInfo(json)：
 * 包名、uid、是否系统应用、显示名都在管理器进程的内存里（SuperUserViewModel.apps），
 * 同步返回，不用像 core 的 app-meta 那样起一次 app_process（冷启动约 1.9s）。
 *
 * 旧的 KernelSU / 其它管理器 / 桌面浏览器没有这两个方法 —— 那时返回空，调用方
 * 退回 core 的 app-meta 路径，行为与以前一致。
 */

let cached;

function bridge() {
  if (cached !== undefined) return cached || null;
  const k = globalThis.ksu;
  cached = k && typeof k.listPackages === 'function' && typeof k.getPackagesInfo === 'function' ? k : false;
  return cached || null;
}

export function hasNativeApps() {
  return !!bridge();
}

/* 一次问一批包：返回 Map(pkg -> { pkg, label, uid, system })，取不到的包不在表里。 */
export function nativeInfo(pkgs) {
  const out = new Map();
  const b = bridge();
  if (!b) return out;
  const want = [...new Set(pkgs)].filter(Boolean);
  for (let i = 0; i < want.length; i += 200) {
    const part = want.slice(i, i + 200);
    let arr;
    try {
      arr = JSON.parse(b.getPackagesInfo(JSON.stringify(part)));
    } catch (_) {
      return out;
    }
    for (const o of arr || []) {
      if (!o || !o.packageName || o.error) continue;
      out.set(o.packageName, {
        pkg: o.packageName,
        label: o.appLabel || '',
        uid: typeof o.uid === 'number' ? o.uid : null,
        system: o.isSystem === true,
      });
    }
  }
  return out;
}
