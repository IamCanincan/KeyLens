/* 把 .png 之类 esbuild 内联资源当成模块导入，让 Node 也能跑 screens.js。
 * 只给 tools/ui-render.mjs 用；浏览器里由 build.mjs 的内联逻辑负责。
 */
export async function resolve(specifier, context, next) {
  if (/\.(png|jpg|woff2?|ttf|svg)$/i.test(specifier)) {
    return { url: new URL(specifier, context.parentURL).href, shortCircuit: true };
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (/\.(png|jpg|woff2?|ttf|svg)$/i.test(url)) {
    const kind = url.split('.').pop().toLowerCase();
    const mime = kind === 'png' ? 'image/png' : kind === 'svg' ? 'image/svg+xml' : 'application/octet-stream';
    return {
      format: 'module',
      source: `export default "data:${mime};base64,";`,
      shortCircuit: true,
    };
  }
  return next(url, context);
}
