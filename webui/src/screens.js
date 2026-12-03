/*=============================================================================
 * webui/src/screens.js — 各屏的渲染
 *
 * 结构按三家后端**文档里的能力面**排，不按上一版的菜单形状排：
 *  - TEESim 的 profiles 是一张名字→配置表（上一版只写 default）；
 *  - Tricky 有 tee_status（为什么只能走 leaf hack）与按包 [包名] 补丁块；
 *  - OMK 的字段分"热生效 / 要重启 keymint / 要重启手机"三档，界面上必须标出来。
 *===========================================================================*/
import { S, EXPECT_API, hasCmd, b64, bytesLabel, timeLabel, call, parseKV, failText, loadIcons,
  loadSystem } from './bridge.js';
import { loadOverrides } from './bridge.js';
/* KL 标识：淡粉底 #FCE4EC + 墨色字 #031019，构建时内联为 data URL */
import logoUrl from './logo.png';

/* 图标名一律取自库自带的子集（见 tools/md3e-build/vendor/icons.txt）。
   越界的名字会被组件当**字面词**画出来，icon-gate 在构建时就会拒绝。 */
export const ICON = {
  home: 'home', func: 'category', log: 'article', settings: 'settings',
  back: 'arrow_back', next: 'chevron_right',
  about: 'info',
  sync: 'refresh', read: 'download', list: 'group',
  keybox: 'https', patch: 'label', tee: 'verified', restart: 'tune', save: 'save',
  addPkg: 'add', del: 'delete', moon: 'dark_mode', edit: 'edit', tune: 'tune',
  ok: 'check', warn: 'warning', bad: 'error', none: 'help', history: 'history',
};

export function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}
export function card(cls) { const c = h('md-card', 'card ' + (cls || '')); return c; }

export function section(title) {
  const wrap = h('section', 'sec');
  const head = h('div', 'sec-h');
  head.appendChild(h('b', null, title));
  wrap.appendChild(head);
  return wrap;
}

export function item(o) {
  const it = h('md-list-item');
  if (o.icon) it.setAttribute('icon', o.icon);
  it.setAttribute('headline', o.headline);
  if (o.supporting != null) it.setAttribute('supporting-text', String(o.supporting));
  if (o.arrow) { it.setAttribute('data-arrow', ''); it.setAttribute('trailing-text', '\u203a'); }
  if (o.trailing != null) it.setAttribute('trailing-text', String(o.trailing));
  if (o.tone) it.setAttribute('data-tone', o.tone);
  if (o.mono) it.setAttribute('data-mono', '');
  if (o.interactive) it.setAttribute('interactive', '');
  /* 行标题 16px/500。
     组件的 headline 字号写死在 shadow 里，四个 typescale 变量都撬不动
     （var-probe 逐个试过），只能注入构造样式表 —— item() 是所有行的唯一出口。 */
  try { it.shadowRoot.adoptedStyleSheets = it.shadowRoot.adoptedStyleSheets.concat([rowSkin()]); } catch (e) {}
  return it;
}
let skinSheet = null;
function rowSkin() {
  if (!skinSheet) {
    skinSheet = new CSSStyleSheet();
    /* 三件事（都只能从 shadow 里改，外层够不到）：
       ① 行标题 16px/500 —— 组件写死 16px/400，typescale 变量逐个试过都撬不动；
       ② 行底色 surface-container、圆角继承宿主 —— 参考图的行是一块面，
          分组圆角（首/末行大角）由外层按 :first-child/:last-child 设给宿主；
       ③ 图标与行尾垂直居中 —— 组件把 leading/trailing 绝对定位并对着
          **首行**排，多行行里图标就偏上（探针量到 -22px）；钉到 50% 才对得上
          "图标在中轴上"。 */
    skinSheet.replaceSync(
      '.headline{font-size:16px;font-weight:500;line-height:22px;letter-spacing:0}'
      + '.supporting-text{font-size:14px;line-height:20px}'
      /* 技术值（包名、摘要、指纹）走等宽字，和正文分开 —— 这是 KeyLens 的仪表感 */
      + ':host([data-mono]) .supporting-text{font-family:var(--kl-mono);font-size:13px;letter-spacing:0}'
      + ':host([data-tone="ok"]) .trailing{color:var(--kl-ok)!important}'
      + ':host([data-tone="warn"]) .trailing{color:var(--kl-warn)!important}'
      + ':host([data-tone="bad"]) .trailing{color:var(--kl-bad)!important}'
      + ':host([data-arrow]) .trailing{font:400 22px/22px system-ui,sans-serif!important;color:var(--md-sys-color-on-surface-variant)!important}'
      /* 行底色取 --kl-row-bg：默认与卡片同档，卡内（.panel）再亮一档 ——
         外层只改自定义属性，shadow 里的规则不用重写。 */
      + '.item{background:var(--kl-row-bg,var(--md-sys-color-surface-container-high))!important;border-radius:inherit!important}'
      + '.leading-slot{top:50%!important;transform:translateY(-50%)!important}'
      /* 组件把正文块按 top:14px 定死：单行行只剩上半截字，双行也偏上。
         和图标/行尾一样在 50% 处居中，行高变化时文字仍在视觉中轴。 */
      + '.content{top:50%!important;transform:translateY(-50%)!important}'
      + '.trailing{top:50%!important;transform:translateY(-50%)!important;font:500 13px/18px system-ui,sans-serif}'
    );
  }
  return skinSheet;
}

export function list(items) {
  const l = h('md-list');
  items.forEach(function (x) { if (x) l.appendChild(x); });
  return l;
}

/* 系统设置那种"彩色圆底 + 图标"的行首（2026-10-31 用户给的对照图 + "学得不够到位"）。
   配色不用 tonal 容器色 —— 那套在深色下又暗又灰，跟参考图对不上；参考图是
   **亮圆底 + 深色图形，深浅两态同一套**（Android 设置正是这么干的），所以这里
   放固定色值。interactive 的主色（按钮/选中态）仍走动态配色。 */
/* 行首图标：单色小方块。以前每个入口一种粉彩色，
   五个入口并排时颜色比内容还抢眼；彩色只留给状态与操作。 */
export function avatar(iconName) {
  const s = h('span', 'ic-avatar', iconName);
  s.setAttribute('slot', 'start');
  s.setAttribute('aria-hidden', 'true');
  return s;
}

/* 行首图标方块（Opticon 的 IconTile）：40px 见方、小圆角、图标 22px。
   与 .ic-avatar 的区别是有底色 —— 一个区块里几行并排时，色块让左缘对齐
   看得见，而图标本身的颜色退到 on-surface-variant，不跟内容抢。 */
export function tile(iconName, cls) {
  const s = h('span', 'tile' + (cls ? ' ' + cls : ''), iconName);
  s.setAttribute('slot', 'start');
  s.setAttribute('aria-hidden', 'true');
  return s;
}

/* 英雄卡右上的水印图标：132px、10% 不透明、探出卡角 —— Opticon 用它给整张
   卡一个"这里是讲什么"的底纹，装饰性的，读屏跳过。 */
export function watermark(iconName) {
  const s = h('span', 'hero-watermark', iconName);
  s.setAttribute('aria-hidden', 'true');
  return s;
}

/* 属性行的状态点：比整颗彩色圆底轻 —— 17 行挨着排，圆底会吵，色点刚好。
   tone: ok / warn / bad / none */
export function dot(tone) {
  const s = h('span', 'dot dot-' + (tone || 'none'));
  s.setAttribute('slot', 'start');
  s.setAttribute('aria-hidden', 'true');
  return s;
}

export function button(label, o) {
  const b = h('md-button');
  b.setAttribute('variant', (o && o.variant) || 'text');
  if (o && o.icon) b.setAttribute('icon', o.icon);
  if (o && o.size) b.setAttribute('size', o.size);
  if (o && o.disabled) b.setAttribute('disabled', '');
  /* 标签走 label **属性**（库的用法示例就是 label="…"）；设成 DOM 属性不一定反映。 */
  b.setAttribute('label', label);
  b.textContent = label;
  if (o && o.on) b.addEventListener('click', o.on);
  return b;
}

/* 破坏性动作的两段式按钮：第一下只把字换成「再点确认 · …」，4 秒内没有第二下就收回。
   不用 confirm()（WebView 里它可能被静默忽略，「备份与回滚」那一段就是这么做的）。
   「目标名单」里那三个批量按钮是同一个思路，但它们要把条数写进字里、且屏幕换了一批
   行之前那一下就该作废，所以那边按签名自己管状态，没共用这一颗。 */
function dangerButton(label, o, run) {
  const b = button(label, o);
  const set = function (t) { b.setAttribute('label', t); b.textContent = t; };
  let timer = 0;
  b.addEventListener('click', function () {
    if (b.hasAttribute('data-armed')) {
      b.removeAttribute('data-armed');
      clearTimeout(timer);
      set(label);
      run();
      return;
    }
    b.setAttribute('data-armed', '');
    set('再点确认 · ' + label);
    timer = setTimeout(function () { b.removeAttribute('data-armed'); set(label); }, 4000);
  });
  return b;
}

/* 筛选芯片：四颗 md-button 在 417px 里放不下，会折成两排（截图里第四颗掉到第二行）。
   md-chip 的 filter 变体正是 MD3 里做筛选的标准控件，宽度也只到按钮的三分之二。 */
export function chip(label, selected, on) {
  const c = h('md-chip');
  c.setAttribute('variant', 'filter');
  /* 只设 label 属性：md-chip 会把属性**和**槽里的文本都画出来，两样都设就变成
     "名单 3名单 3"（md-button 不会，它只认属性 —— 两者别混着抄）。 */
  c.setAttribute('label', label);
  if (selected) c.setAttribute('selected', '');
  if (on) c.addEventListener('click', on);
  return c;
}

/* 状态 → 语气。规则沿用上一版：正常不上色（一个点就够），只有要处理的才着色。 */
export function toneOfState(st) {
  if (st === 'ok') return ['ok', '运行中'];
  if (st === 'failed') return ['bad', '写入失败'];
  if (st === 'stopped') return ['bad', '已停止'];
  if (st === 'conflict') return ['warn', '两个后端同时启用'];
  return ['none', '状态未知'];
}

/* 顶部让位到底用了哪个数 —— 自检卡照实报：生效值、管理器注入值、dumpsys 兜底。
   "头被切"这类问题没有这行就只能靠猜（哪一路给了多少 px）。 */
function insetNote() {
  const cs = getComputedStyle(document.documentElement);
  const g = k => (cs.getPropertyValue(k) || '').trim() || '—';
  /* --inset-top 是 max() 表达式，自定义属性取出来不解析；要读**用出来的**值
     就量包壳的 padding-top。 */
  const used = (getComputedStyle(document.getElementById('barwrap')).paddingTop || '').trim() || '0px';
  return '顶部让位 ' + used + '（注入 ' + g('--safe-area-inset-top')
    + ' / 兜底 ' + g('--statusbar-fallback') + '）';
}

/* 界面自检：不再是独立的一格目的地 —— 它是排障材料，跟着状态页走更顺手。
   报的是"界面自己看到了什么"：桥接扫过哪些名字、契约号与命令数、当前视口。 */

/* ── 名单页：语法按后端分叉，这是文档里最实在的差异 ─────────────────── */
/* Tricky 只吃包名 + ?/!；TEESim 额外认 pkg@用户 与 uid:数字；OMK 的 scoop
   只吃精确包名（明确不支持 @user / uid / 后缀）。用同一套输入框去接三家，
   就会让用户写出某一后端根本读不懂的条目。 */
export const SYNTAX = {
  tricky: { label: '包名，结尾 ? = 叶证书、! = 证书生成', users: false, uid: false, modes: true },
  teesim: { label: '包名 / 包名@用户号 / uid:数字', users: true, uid: true, modes: false },
  omk: { label: '只吃精确包名（不支持 @用户、uid、后缀）', users: false, uid: false, modes: false },
};
export const MODE_LABEL = { auto: '自动', leaf: '叶证书', generate: '证书生成' };

/* 名单页每一档的一句话说明。芯片只有名字和数字，看不出"这一档为什么存在"——
   主人那句「不够明了」里有一半是这个：五颗芯片里「待加入」「移出过」这种词，
   不解释就只能靠猜。用词也从行话改过（未纳入→待加入、排除→移出过）。 */
export const VIEW_NOTE = {
  targets: '这一档就是后端真正读到的名单。点一行 = 把它移出名单。',
  apps: '手机上装的第三方应用。勾着的排最前，其余按应用名排。',
  missing: '装了但还没写进名单的。要一次补齐就点下面的「全选」。',
  excluded: '你手动移出过的那些：下一次自动同步不会把它们再加回来。',
  system: '系统包。默认只列有启动器入口的那些，其余收成下面那一句。',
};

export function baseOf(tok) {
  var t = String(tok);
  if (/^uid:/.test(t)) return '';
  return t.replace(/[?!]$/, '').replace(/@[0-9]+$/, '');
}
/* 装了但还没写进名单的条数 —— 菜单摘要与名单页的「待加入」档必须用同一个算法，
   否则菜单上写 0、点进去却有一串，比不写更糟。 */
export function pendingCount() {
  var bs = {};
  S.targets.forEach(function (t) { const b = baseOf(t); if (b) bs[b] = 1; });
  return S.apps.filter(function (a) { return !bs[a]; }).length;
}
export function tokenValidFor(backend, tok) {
  var s = SYNTAX[backend] || SYNTAX.omk;
  if (!tok) return '空的';
  if (/^uid:/.test(tok)) return s.uid ? '' : '这个后端不认 uid: 条目';
  if (/[?!]$/.test(tok)) return s.modes ? '' : '这个后端没有证书模式后缀';
  var m = tok.match(/^(.*)@(\d+)$/);
  if (m) return s.users ? (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(m[1]) ? '' : '包名部分不合法') : '这个后端不认 @用户 写法';
  return /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(tok) ? '' : '不是合法包名';
}

/* AUTO 不是一种模式，是"照当下 TEE 探测结果现算"（Config.kt:225-229）：
   AVAILABLE→叶证书、FAILED→证书生成、UNAVAILABLE→**不匹配**（这个包根本不会被改写）。
   只显示"自动"等于什么也没说 —— 用户要的是"那台机器上它到底走哪条"。
   探测结果读不到时不许猜：宁可不显示，也不能把 UNAVAILABLE 当成会走叶证书。
   读的是上游写下的 tee_status 文件，不是此刻重新探测 —— 所以标注"上次探测"。 */
export function resolveAuto(tee, why) {
  if (!tee) return { to: '', tone: 'warn', note: why || S.teeWhy || '读不到 tee_status，无法判定' };
  switch (tee.status) {
    case 'AVAILABLE': return { to: 'leaf', tone: 'ok', note: '上次探测：TEE 可用 → 自动走叶证书' };
    case 'FAILED': return { to: 'generate', tone: 'warn', note: '上次探测：TEE 探测失败 → 自动退到证书生成' };
    case 'UNAVAILABLE': return { to: 'none', tone: 'bad', note: '上次探测：TEE 不可用 → 自动条目不匹配，包不会被改写' };
  }
  /* 两代 Tricky 的 tee_status 格式不一样：
       - TrickyStore（原版，含 OSS v3.1.0 这一代）：**只有一行** teeBroken=true|false|unknown；
       - OSS 新主分支：四行 status/category/serviceErrorCode/teeBroken。
     只认 status 的话，旧格式会落进"不认识"——真机实测 OSS v3.1.0 就是单行，
     界面于是显示"无法判定"，而 teeBroken 明明就在文件里。这里按 teeBroken
     回退（true=探测失败→生成、false=可用→叶证书、unknown=不判定）。 */
  const tb = String(tee.tee_broken || '').toLowerCase();
  if (tb === 'false') return { to: 'leaf', tone: 'ok', note: '上次探测：teeBroken=false（旧版 tee_status 只有这一行）→ 自动走叶证书' };
  if (tb === 'true') return { to: 'generate', tone: 'warn', note: '上次探测：teeBroken=true（旧版 tee_status 只有这一行）→ 自动退到证书生成' };
  if (tb === 'unknown') return { to: '', tone: 'warn', note: '上次探测：teeBroken=unknown（旧版格式），无法判定' };
  return { to: '', tone: 'warn', note: 'tee_status.status=' + (tee.status || '空') + '，不认识的取值，无法判定' };
}

/* 返回 { el, note }：note 要写进条目的 supporting 行 —— 触屏上没有 tooltip，
   藏在 title 里等于没写。 */

let askedIcons = {};
/* 取过一轮仍然没有图标的包：同一屏里不再重问（每次都是 root 命令），
   但**重新进入名单页会清空并重试一次** —— 以前 askedIcons 一置位就永远不撤，
   一次失败就让那个包在这一整轮里一直是首字块，只能重开界面。 */
let iconFailed = {};
function iconsSettled(list) {
  list.forEach(function (b) {
    if (S.icons[b]) delete iconFailed[b];
    else { iconFailed[b] = 1; delete askedIcons[b]; }
  });
}
/* 一批的量必须 = 命令层冷路一次能补的上限（shell 的 `-ge` 与 Rust 的 `miss.len()`），
   tests/ui-shape.js 钉这三个数。以前界面一次问 200 而命令层只答 120，
   差额既没被请求、又被标成"问过了" ⇒ 那一屏后面几十行永远只有首字块。 */
const ICON_BATCH = 120;
let iconsBusy = false, iconsWanted = [];
function askIcons(list) {
  iconsWanted = iconsWanted.concat(list || []);
  if (iconsBusy) return Promise.resolve(false);
  return drainIcons(false);
}
function drainIcons(issued) {
  const uniq = [], seen = {};
  iconsWanted.forEach(function (b) {
    if (b && !seen[b] && !S.icons[b] && !askedIcons[b] && !iconFailed[b]) { seen[b] = 1; uniq.push(b); }
  });
  if (!uniq.length) return Promise.resolve(!!issued);
  const batch = uniq.slice(0, ICON_BATCH);
  iconsWanted = uniq.slice(ICON_BATCH);      // 没发出去的**不**算问过了
  batch.forEach(function (b) { askedIcons[b] = 1; });
  iconsBusy = true;
  return loadIcons(batch).then(function () {
    iconsBusy = false; swapIcons(); iconsSettled(batch); return drainIcons(true);
  }, function () {
    iconsBusy = false; iconsSettled(batch); return drainIcons(true);
  });
}
function loadIconsFor(shown) {
  /* 原生 pm（KernelSU 的 ksu://icon）在这一帧已经把每行的图标地址写好了：
     谁滚到屏上谁去拉，这里什么都不用问（命令层那批 120 个要 1823ms）。 */
  if (S.appsNative) return Promise.resolve(false);
  const need = [];
  shown.forEach(function (t) { const b = baseOf(t); if (b) need.push(b); });
  return askIcons(need);
}
/* 首进名单的预取：先拿 lists 的包名，再取图标/显示名，最后才画列表。
   这样第一帧就是应用名 + 图标，不会先露出包名再原位替换。
   首屏只等**一批**（120）—— 再多的行先带首字块画出来，剩下的到货原位补，
   不让一屏 200 行的机器把入场拖成两三次 root 命令的时间。 */
const PREFETCH_ICONS = ICON_BATCH;
/* 「系统应用」那一档的分面：235 个系统包里，按平台自己的判据（有没有启动器入口）
   只有 17 个是"应用"，其余是覆盖层/服务/资源包 —— 全塞在一屏里就是"翻不到想找的东西"。
   所以默认只列可启动的，组件收进一句可点开的话里。launchable 没取到（老命令层不认这一档）
   时**不筛**，照全列：宁可长，也不拿一个没读到的判据把人该看的东西藏起来。 */
function sysSplit() {
  var sys = S.system || [];
  if (!S.launchable) return { apps: sys, comps: [] };
  var L = {};
  S.launchable.forEach(function (p) { L[p] = 1; });
  return { apps: sys.filter(function (p) { return L[p]; }),
    comps: sys.filter(function (p) { return !L[p]; }) };
}
function systemSource() {
  var sp = sysSplit();
  return S.showSysComp ? sp.apps.concat(sp.comps) : sp.apps;
}

/* 当前档位的数据源：与 listSection 的 src 同一套规则（targets / apps / system / missing / excluded）。
   两处各写一份的话，预取与真正画出来的集合一旦分叉，就会出现"预取了没画"或
   "画了没预取" —— 后者正是首帧闪一下。 */
function listSource() {
  if (S.view === 'apps') return S.apps;
  if (S.view === 'system') return systemSource();
  if (S.view === 'excluded') return S.excluded;
  if (S.view === 'missing') {
    const baseSet = {};
    S.targets.forEach(function (t) { const b = baseOf(t); if (b) baseSet[b] = 1; });
    return S.apps.filter(function (a) { return !baseSet[a]; });
  }
  return S.targets;
}
function listBases() {
  const bases = [], seen = {};
  listSource().forEach(function (t) {
    const b = baseOf(t);
    if (!b || seen[b]) return;
    seen[b] = 1;
    bases.push(b);
  });
  return bases;
}
/* 返回 true = 这次进入还需要等：lists 还没到、Tricky 的 tee_status 还没到，
   或这一档前 200 个包的应用名/图标还没被问过。 */
export function targetsPending() {
  if (!S.loaded || !S.loaded.lists) return true;
  /* Tricky 行尾「自动 →」的判定读 tee_status：名单页也要等它，
     否则首进显示"未探测"、逛过一次后端配置再回来才正确。 */
  if (S.backendInfo.backend === 'tricky' && !S.loaded.teestatus) return true;
  /* 原生 pm 那一帧就把显示名和图标地址都给了：没有"等图标"这回事，直接画。 */
  if (S.appsNative) return false;
  const bases = listBases().slice(0, PREFETCH_ICONS);
  for (let i = 0; i < bases.length; i++) {
    /* 取过但失败的（iconFailed）不再算"还要等" —— 否则图标命令一失败，
       这一页就永远停在骨架屏上，而它本来可以带着首字块先画出来。 */
    if (!askedIcons[bases[i]] && !iconFailed[bases[i]]) return true;
  }
  return false;
}
export function prefetchListIcons() {
  /* 每次"进入/重读"都清一次失败表：这是重试的唯一入口（同一屏内不重问，见 askIcons），
     否则一次权限/读取抖动就永久少几个图标。 */
  iconFailed = {};
  if (S.appsNative) return Promise.resolve(false);
  return askIcons(listBases().slice(0, PREFETCH_ICONS));
}
/* 打开 WebUI 的启动页：品牌标识先出来，壳和数据在下面就位后整层淡出。
   不用裸 spinner —— 空页面突然换成主页就是用户说的"很生硬"。 */
/* 启动页：MD3E 语言 —— 一枚圆角方图标（primary-container 底）、品牌名、状态短语，
   底部一条不确定进度条（MD3 线性指示器的"生长—滑走"两段动画，不是转圈齿轮）。
   骨架屏留给真正进页后的首屏，这里只交代"正在启动"。 */
export function bootSplash() {
  const s = h('div', 'boot-splash');
  s.setAttribute('role', 'status');
  s.setAttribute('aria-label', 'KeyLens 正在启动');
  const brand = h('div', 'boot-brand');
  /* 不带任何图标/徽标：启动页只留品牌名、状态短语和一条进度条
     （主人 2026-12-03 12:43：「不要这个图标了」）。 */
  brand.appendChild(h('b', 'boot-name', 'KeyLens'));
  brand.appendChild(h('span', 'boot-sub', '正在读取设备状态…'));
  s.appendChild(brand);
  const bar = h('div', 'boot-progress');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', '正在启动');
  bar.appendChild(h('span', 'boot-ind'));
  s.appendChild(bar);
  return s;
}

/* 过渡加载页（骨架屏）：不是一小张转圈卡 —— 骨架填满首屏、和真实内容同构，
   数据到齐后整页替换，等待时看起来是"正在长出一页"而不是"卡住了"。
   名单 / 日志 / 表单各有自己的形状。 */
function skLine(width) {
  const l = h('span', 'sk-line');
  l.style.width = width;
  return l;
}
function skRow() {
  const r = h('div', 'sk-row');
  r.appendChild(h('span', 'sk-ic'));
  const lines = h('div', 'sk-lines');
  lines.appendChild(skLine('54%'));
  lines.appendChild(skLine('32%'));
  r.appendChild(lines);
  return r;
}
function skRows(n) {
  const w = h('div', 'sk-rows');
  for (let i = 0; i < n; i++) w.appendChild(skRow());
  return w;
}
function skChips() {
  const w = h('div', 'sk-chips');
  [64, 64, 72, 64].forEach(function (px) {
    const c = h('span', 'sk-chip');
    c.style.width = px + 'px';
    w.appendChild(c);
  });
  return w;
}
function skConsole() {
  const c = h('div', 'sk-console');
  [62, 44, 78, 55, 38, 70, 48, 60, 36, 52].forEach(function (pct) {
    const l = h('span', 'sk-cline');
    l.style.width = pct + '%';
    c.appendChild(l);
  });
  return c;
}
export function renderPending(text, kind) {
  const box = h('div', 'stack');
  const w = h('div', 'load-card');
  if (kind === 'home') {
    /* 与主页同构：英雄卡（标识 + 品牌行 + 三格统计）+ 三家矩阵 */
    const hero = h('div', 'sk-hero');
    const top = h('div', 'sk-hero-top');
    top.appendChild(h('span', 'sk-hero-logo'));
    const lines = h('div', 'sk-lines');
    lines.appendChild(skLine('40%'));
    lines.appendChild(skLine('62%'));
    top.appendChild(lines);
    hero.appendChild(top);
    const stats = h('div', 'sk-hero-stats');
    [['版本', '42%'], ['生效名单', '48%'], ['属性伪装', '38%'], ['体检', '44%']].forEach(function (s) {
      const d = h('div', 'sk-stat');
      d.appendChild(skLine(s[1]));
      d.appendChild(skLine('34%'));
      stats.appendChild(d);
    });
    hero.appendChild(stats);
    w.appendChild(hero);
    w.appendChild(skRows(3));
  } else if (kind === 'list') {
    /* 与名单页同构：两行说明 → 筛选芯片 → 搜索框 → 分组行 */
    const hints = h('div', 'sk-hints');
    hints.appendChild(skLine('72%'));
    hints.appendChild(skLine('46%'));
    w.appendChild(hints);
    w.appendChild(skChips());
    w.appendChild(h('div', 'sk-search'));
    w.appendChild(skRows(7));
  } else if (kind === 'console') {
    w.appendChild(skChips());
    w.appendChild(skConsole());
  } else {
    const hints = h('div', 'sk-hints');
    hints.appendChild(skLine('34%'));
    w.appendChild(hints);
    w.appendChild(skRows(5));
  }
  box.appendChild(w);
  box.appendChild(h('p', 'hint', text || '正在读取…'));
  return box;
}

export function swapIcons() {
  if (S.tab !== 'func' || S.sub !== 'targets') return;
  [].forEach.call(document.querySelectorAll('#view .app-row[data-base]'), function (it) {
    const b = it.getAttribute('data-base');
    const ic = S.icons[b];
    if (!ic) return;
    /* 显示名也一起补：首次进入若先画了包名，图标到货后标题要原位变成应用名，
       否则会和第二次进入（缓存命中、直接画应用名）长得不一样。 */
    const sup = (function () {
      if (!ic.label) return '';
      const tok = it.getAttribute('data-tok') || b || '';
      const note = it.getAttribute('data-note') || '';
      return [tok, note, it.getAttribute('data-flag') || ''].filter(Boolean).join(' · ');
    })();
    if (ic.label) {
      const t = it.querySelector('.app-row-title');
      if (t) t.textContent = ic.label;
      it.setAttribute('headline', ic.label);
      it.setAttribute('supporting-text', sup);
      const tx = it.querySelector('.app-row-text');
      let s = it.querySelector('.app-row-sub');
      if (!s && sup && tx) { s = h('span', 'app-row-sub', sup); tx.appendChild(s); }
      else if (s) s.textContent = sup;
    }
    if (!ic.src || it.querySelector('img.app-ic')) return;
    const fb = it.querySelector('.app-ic-fallback');
    if (!fb) return;
    const img = h('img', 'app-ic'); img.src = ic.src; img.alt = '';
    img.loading = 'lazy'; img.decoding = 'async';
    img.addEventListener('error', function () { /* 贴图打不开就保持首字块 */ });
    fb.parentNode.replaceChild(img, fb);
  });
}

/* 能力位由命令层给（caps 逗号串，见 rust/src/backends.rs 的 caps_csv）。
   这一处只做「名 → 短中文」的映射，矩阵据此讲清「这一版能做什么」，界面别按后端名猜。 */

/* 菜单项／入口行 → 二级页：照 onToast/onReload 的套路注册，screens 不反向 import app。 */
let openSubFn = function () {};
export function onOpenSub(fn) { openSubFn = fn; }
const CAP_LABEL = {
  targets: '名单', keybox: 'keybox', patches: '补丁表', identity: '身份',
  per_app: '按应用', hot_apply: '热生效', intercept: '拦截',
};
function capsLabel(csv) {
  return String(csv || '').split(',').filter(Boolean)
    .map(function (c) { return CAP_LABEL[c] || c; }).join(' · ');
}

/* 状态条：一行讲清"还在不在跑、写的哪一版"，不再占一整屏 */
/* 状态条：主页的英雄卡。以前是四段小字用 · 连起来 —— 信息都在，
   但"在不在跑、跑的是谁"要凑近看；现在芯片 + 大字后端名 + 三个小统计。 */
/* 长列表的收起/展开，一处机制三处用（体检结果 / 属性对照表 / 名单那一屏的应用列表）。
   主人："像这种长列表可以做个收起按钮"。两条规矩是从属性页那一轮学来的：
   ① 按钮放在列表**上面** —— 列表一长，压在底下就得先滚到底才找得到；
   ② 收起不是全藏 —— 把"没有信息量"的那些（一致 / 正常）藏掉，有问题的留在屏上。
   状态存 S 上的键：整页重画、切页回来都还是用户选的那一面。 */
function foldButton(key, labelWhenShut, labelWhenOpen, repaint) {
  /* 第 4 个参数是"只重画这一处"的回调：整页 redraw 会把 #view 清空再重建，
     屏上闪一下、滚动位置也被重新夹一遍（主人报的"闪一下并向上跳"）。没有就给整页重画。 */
  const b = button(!!S[key] ? labelWhenOpen : labelWhenShut, {
    variant: 'text', on: function () { S[key] = !S[key]; (repaint || redraw)(); } });
  b.setAttribute('data-fold', key);
  return b;
}

/* 体检不再是一张单独的卡：主人"体检可以直接放在主页的大卡片上"。
   汇总数进英雄卡的统计行，按钮和逐行结果跟在统计下面同一张卡里展开。 */
function bi_entries() { return S.backendInfo.target_entries || ''; }

/* 名单：作为后端配置的一部分呈现（语法跟着后端走） */
function listSection() {
  const bi = S.backendInfo, syn = SYNTAX[bi.backend] || SYNTAX.omk;
  const baseSet = {};
  S.targets.forEach(function (t) { const b = baseOf(t); if (b) baseSet[b] = 1; });
  const c = card();
  /* 二级页标题已经是「目标名单」，这里不再重复同名分组标题；
     第一行直接给目标文件与写法，信息密度更自然。 */
  const s = h('div');
  /* 这一档的"怎么写的"说明做成页脚注：压在芯片与搜索下面会挤掉真正的名单，
     而它是解释性内容，看完行再看更合理（主人 2026-12-03：二级页要更 MD3E）。 */
  const notes = h('div', 'list-notes');
  /* 读不到时不许说"是空的" —— 命令层在目标文件缺失时就是 return 1，
     这条错误必须在名单卡的第一行，而不是滚到页尾的黄条里。 */
  if (S.listErr) s.appendChild(h('p', 'read-err', '名单读不到：' + S.listErr));
  /* 路径不再塞进标题：`/data/misc/keystore/omk/injector.toml` 会把标题折成三行，
     而且从词中间断开（截图里 "injector.to" / "ml"）。放说明行里整条给。 */
  notes.appendChild(h('p', 'hint', '目标文件：' + (bi.target_file || '—')));
  notes.appendChild(h('p', 'hint', '这个后端接受的写法：' + syn.label));
  /* §5.19 #2：TEESim 的名单只有 default 那一份 —— 在别的 profile 页面上点加/减，
     改的仍是 profiles.default.apps，而这一屏原来一句话都没说（假成功）。 */
  if (bi.backend === 'teesim') {
    notes.appendChild(h('p', 'hint', S.profile && S.profile !== 'default'
      ? '注意：现在选中的 profile 是「' + S.profile + '」，但名单只有一份 —— 加/减写的都是 profiles.default.apps。'
      : '这一档的加/减写的是 profiles.default.apps（TEESim 的名单只有 default 那一份）。'));
  }
  const seg = h('div', 'acts filter-grid');
  const sysSp = sysSplit();
  const missCount = pendingCount();
  /* 芯片行的账（417px 视口现量）：五颗标签总宽 505 > 容器 460 ⇒ 第五颗被切掉 45px，
     画成"系统应"半截。两处一起收：① 标签缩短；② 计数为 0 的档不占位
     （这台机常年「待加入 0」「移出过 0」，两颗空档挤掉了真正要点的那颗）。
     当前选中的那一档即使为 0 也留着 —— 不然切进去芯片自己消失，看着像坏了。
     用词照主人那句"行话看不懂"改过：「未纳入 → 待加入」「排除 → 移出过」，
     每档另外在芯片下面给一句话（VIEW_NOTE），别让人靠猜。
     「系统」那一颗以前没读过时写「系统 …」—— 现在 app.js 进这一页就后台预取，
     真没读到也只说「系统 读不到」，不再留一个像坏掉的省略号。 */
  const chipDefs = [
    ['targets', '名单 ' + S.targets.length, false],
    ['apps', '已装 ' + S.apps.length, false],
    ['missing', '待加入 ' + missCount, true],
    ['excluded', '移出过 ' + S.excluded.length, true],
    ['system', S.system === null ? (S.systemErr ? '系统 读不到' : '系统') : '系统 ' + sysSp.apps.length, false],
  ];
  chipDefs.filter(function (d) {
    /* 「计数为 0 的档不占位」以前写成 `d[1].slice(-1) !== '0'` —— 那是按**末位字符**比的，
       于是「待加入 250」「移出过 10」这种数也被一起藏掉（台架 ?many=1 那档当场撞见：
       芯片整颗消失，切档切不过去）。要藏的是数值为 0，不是字以 0 结尾。 */
    if (!d[2]) return true;
    const n = Number((/([0-9]+)\s*$/.exec(d[1]) || [])[1]);
    return n !== 0 || d[0] === S.view;
  }).forEach(function (v) {
    seg.appendChild(chip(v[1], v[0] === S.view, function () {
      /* 切档是换一批内容，回页首是对的（同页重画默认会保滚动位置，见 app.js draw）；
         「继续显示」的进度也在这里归零 —— 新的一档从头画起 */
      S.jumpTop = 1;
      S.shownLimit = 0;
      S.view = v[0];
      if (v[0] === 'system' && S.system === null) loadSystem().then(redraw);
      redraw();
    }));
  });
  /* 芯片与搜索框要一起吸顶（NN/g 的吸顶头三原则：尽可能小、高对比、别浪费屏）：
     129 行往下滚 20 行就够不着搜索框了，而"往上滚回顶部才能搜"在触屏上等于没有搜索。
     所以这三样（芯片 / 搜索 / 计数）进 .list-head，说明句和列表留在里面滚走。 */
  const head = h('div', 'list-head');
  /* 溢出时给一道右渐隐：横滑本身是合法模式，"半颗芯片被切掉又没有任何提示"不是 ——
     上一版截图里那颗「系统应」就是这么让人看不出来还能滑。 */
  setTimeout(function () {
    if (seg.scrollWidth > seg.clientWidth + 1) seg.setAttribute('data-scrolls', '');
    else seg.removeAttribute('data-scrolls');
  }, 0);
  /* 被启动器判据筛掉的那些（覆盖层 / 服务 / 资源包）收起来，但一句话点名、点得开 ——
     要 spoof com.android.bluetooth 的人必须还找得到它。先攥在手里，等吸顶那一层装好再挂。 */
  let sysCompBtn = null;
  if (S.view === 'system' && S.system !== null && sysSp.comps.length) {
    sysCompBtn = button(S.showSysComp ? '收起那 ' + sysSp.comps.length + ' 条系统组件'
      : '另有 ' + sysSp.comps.length + ' 条系统组件（覆盖层 / 服务 / 资源包）· 点开才列',
      { variant: 'text', on: function () { S.showSysComp = !S.showSysComp; redraw(); } });
  }
  const tf = h('md-text-field');
  tf.setAttribute('variant', 'filled');
  tf.setAttribute('single-line', '');
  tf.setAttribute('label', '搜索包名或应用名');
  /* 保留上一次的搜索词：整页重画/重新进入后输入框和过滤结果要一致。 */
  tf.value = S.search || '';
  /* 只在输入框下面换行，不重画整页 —— 重画会把输入框连同焦点一起换掉，
     打第二个字就丢焦点；90ms 防抖只用来合并连续按键。 */
  let searchTimer = 0;
  tf.addEventListener('input', function () {
    S.search = String(tf.value || '');
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { if (tf.isConnected) paintRows(); }, 90);
  });
  /* 名单行不用 md-list-item：129 行时，轻量 div 行构建+布局 43ms，
     md-list-item 要 881ms（4 倍 CPU 限速同机实测）—— 后者就是"点进二级页
     卡一下"的根因。轻量行一次画全，页面高度第一帧就是最终值，也不再分批撑高。 */
  const l = h('div', 'app-list');
  const empty = h('p', 'empty');
  empty.hidden = true;
  const countHint = h('p', 'hint');
  const LIMIT = 200;
  /* 一次只画 LIMIT 行是给首屏让路的。但"截断"以前只留一句「只画前 200 条」：
     「系统应用」这一档有 235 条（本机现量），余下 35 条在界面上**摸都摸不到**，
     只能靠搜索框碰运气 —— 所以补一颗「继续显示」，点一次多画一档。 */
  /* 「继续显示」的进度存在 S 上，不放闭包：以前它是局部变量，任何一次整页重画
     （写入后的 reload、展开/收起体检、切页回来）都会把它悄悄抹回 200 ——
     刚点开的那 50 行又没了，而且没有任何地方说过为什么。切档时才归零（换了一批内容）。 */
  const more = button('继续显示', { variant: 'tonal', on: function () {
    S.shownLimit = (S.shownLimit || LIMIT) + LIMIT; paintRows();
  } });
  more.setAttribute('data-role', 'list-more');
  more.hidden = true;
  function letterBlock(text) {
    return h('span', 'app-ic-fallback', (String(text || '?').trim().charAt(0) || '?').toUpperCase());
  }
  function leading(ic, title) {
    if (ic && ic.src) {
      /* 图片必须有尺寸（CSS 里 40px）：裸 img 会按原图 256px 渲染，整行被撑开。 */
      const img = h('img', 'app-ic'); img.src = ic.src; img.alt = '';
      img.loading = 'lazy'; img.decoding = 'async';
      /* 图标文件缺失时不要留浏览器的破图符：退回"首字块"。 */
      img.addEventListener('error', function () {
        const fb = letterBlock(ic.label || title);
        if (img.parentNode) img.parentNode.replaceChild(fb, img);
      });
      return img;
    }
    return letterBlock((ic && ic.label) || title);
  }
  function rowOf(tok, mixed) {
    const b = baseOf(tok), ic = S.icons[b];
    const meta = (S.targetMeta || {})[tok];
    const isTrickyTargets = S.view === 'targets' && bi.backend === 'tricky' && syn.modes;
    const m = isTrickyTargets ? modeButton(tok, meta, S.teeStatus) : null;
    const detail = (ic && ic.label ? tok : '') || (meta && meta.detail ? (meta.kind === 'user' ? '用户 ' + meta.detail : 'UID ' + meta.detail) : '');
    const title = (ic && ic.label) || b || tok;
    const note = m ? (m.note || '') : '';
    /* 「已在名单里」照 Tricky-Addon 的做法：整行就是那个开关 —— 行尾一枚复选框
       显示选没选、已选的行着色、并且（非名单档里）已选的排在最前。
       原来那枚 ± 小按钮只管一半（切档时按钮语义还会变），扫一眼仍然要读行尾的图标；
       主人原话"哪些选了哪些没选都不明了"，指的就是这个。 */
    const inList = !!baseSet[b || tok];
    /* 着色只在"这一屏有混有没混"时给：本机「已装」129 条全在名单里，整屏铺同一层色
       反而把对比度拉平了，勾选框已经说清了。 */
    const tinted = inList && S.view !== 'targets' && mixed;
    /* 名单档里在应用名后面补一句身份（系统应用 / 本机查不到 / 按 UID）——
       这一档里躺着一批不在「已装」档的东西，不标出来就只能靠人自己猜为什么。 */
    const flag = rowFlag(tok, b);
    const sup = [detail, note, flag].filter(Boolean).join(' · ');
    const r = h('div', 'app-row' + (tinted ? ' is-in' : ''));
    r.setAttribute('role', 'button');
    r.tabIndex = 0;
    r.setAttribute('aria-pressed', inList ? 'true' : 'false');
    r.setAttribute('aria-label', (inList ? '移出 ' : '加入 ') + (b || tok));
    /* 行属性给台架读（真实文字在下面的 DOM 里）：headline / supporting-text
       与旧 md-list-item 的属性同形，第一/第二次进入的对照不用改判据。 */
    r.setAttribute('headline', title);
    r.setAttribute('supporting-text', sup);
    r.setAttribute('data-base', b || tok);
    r.setAttribute('data-tok', tok);
    r.setAttribute('data-note', note);
    /* 身份标记也落到属性上：图标到货时 swapIcons 会原位重写这行的文字，
       不从这里读回来那句「系统应用 / 本机查不到」就会在那一刻被抹掉
       （台架"第一次与第二次进入文字一致"那条抓的就是这个）。 */
    r.setAttribute('data-flag', flag);
    r.setAttribute('data-mono', '');
    /* 记下这一行**打算**用哪个图（真机上可能是 ksu://icon/<包名>）：图打不开时 DOM 里只剩
       首字块，光看 DOM 分不清"没给地址"和"给了但拉不动" —— 台架量的是这个属性。 */
    if (ic && ic.src) r.setAttribute('data-icon-src', ic.src);
    r.appendChild(leading(ic, title));
    const tx = h('div', 'app-row-text');
    tx.appendChild(h('b', 'app-row-title', title));
    if (sup) tx.appendChild(h('span', 'app-row-sub', sup));
    r.appendChild(tx);
    /* Tricky 的证书模式按钮还在（那是这一档特有的第三种动作），点它不该连带切换勾选 */
    if (m) {
      m.el.addEventListener('click', function (e) { e.stopPropagation(); });
      r.appendChild(m.el);
    }
    const check = h('span', 'app-row-check', inList ? 'check_box' : 'check_box_outline_blank');
    check.setAttribute('aria-hidden', 'true');
    r.appendChild(check);
    if (!m) {
      /* 两个写命令用**字面量**分支调用：写成三目会让 ui-shape 的 write('…')
         扫描看不见它们（算出来的参数是那道闸的盲区）。 */
      r.addEventListener('click', function () {
        if (inList) write('remove-apps', b || tok, '已移出：' + (b || tok));
        else write('restore-apps', b || tok, '已加入：' + (b || tok));
      });
      r.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); r.click(); }
      });
    }
    return r;
  }
  /* 搜索/切档只重画行：输入框、芯片和页面容器都留在原地。 */
  function filteredTokens() {
    const src = listSource();
    const q = (S.search || '').toLowerCase();
    const shown = q ? src.filter(function (t) {
      return String(t).toLowerCase().indexOf(q) >= 0 || baseOf(t).toLowerCase().indexOf(q) >= 0
        || ((S.icons[baseOf(t)] || {}).label || '').toLowerCase().indexOf(q) >= 0;
    }) : src.slice();
    /* 按**显示名**排：人找应用是按名字找的。本机现量（按包名排）相机在第 201 行、
       浏览器第 213 行、短信第 84 行。名字还没到货的行按包名参与排序；名字到货只原位
       改文字、不重排（免得手指底下突然跳一下），所以第二次进这一屏就是完整按名字排的。
       「已装 / 系统」这几档里**已选的排最前**（再按名字）：Tricky-Addon 就是这么排的，
       一屏之内先看见自己已经选过的那些，不用逐行读复选框。 */
    shown.sort(function (x, y) {
      if (S.view !== 'targets') {
        const ix = !!baseSet[baseOf(x)], iy = !!baseSet[baseOf(y)];
        if (ix !== iy) return ix ? -1 : 1;
      }
      const lx = (S.icons[baseOf(x)] || {}).label || String(x);
      const ly = (S.icons[baseOf(y)] || {}).label || String(y);
      return String(lx).localeCompare(String(ly), 'zh') || String(x).localeCompare(String(y));
    });
    return shown;
  }
  /* 移走这些包名之后名单会不会空 —— 命令层拒绝清空，界面先在按钮上拦住 */
  function wouldEmpty(basesCsv) {
    const kill = {};
    String(basesCsv || '').split(/[,;\s]+/).filter(Boolean).forEach(function (b) { kill[b] = 1; });
    return S.targets.filter(function (t) { const b = baseOf(t); return !(b && kill[b]); }).length === 0;
  }
  function csvCount(s) { return s ? s.split(',').length : 0; }
  function basesOf(rows) { return rows.map(baseOf).filter(Boolean).join(','); }
  /* 批量动作的账：先算清「这一下会动几条」，再决定画不画、要不要第二下。
     - 没得动的动作不画（一排点不动的字比没有这一行更让人迷惑）；
     - 会把名单清空的留着但置灰 + 点名原因（命令层本来就拒绝清空，界面先拦住）；
     - 「反选」只在这屏既有勾着的又有没有勾的时候才存在：一侧为空时它跟旁边那颗
       做的是同一件事，并排两颗一样的字就是迷惑；
     - 一次动多于一条的要第二下确认：本机现量「已装」129 条全在 131 条名单里，
       旧版那一记「全不选」一弹就抹掉 129 条。点一行只动一条，那一下不需要确认 ——
       乘以一百二十九就不是同一个动作了（两段式同「备份与回滚」）。 */
  function bulkPlan(page) {
    const on = page.filter(function (t) { return !!baseSet[baseOf(t)]; });
    const off = page.filter(function (t) { return !baseSet[baseOf(t)]; });
    const acts = [];
    if (off.length) acts.push({ key: 'add', label: '全选', n: off.length, add: basesOf(off), del: '' });
    if (on.length) acts.push({ key: 'del', label: '全不选', n: on.length, add: '', del: basesOf(on) });
    if (on.length && off.length) acts.push({ key: 'inv', label: '反选', n: page.length, add: basesOf(off), del: basesOf(on) });
    acts.forEach(function (a) { a.empty = !!a.del && wouldEmpty(a.del); });
    return { acts: acts, off: off };
  }
  function runBulk(a) {
    const doAdd = function () {
      if (a.add) write('restore-apps', a.add, '已加入 ' + csvCount(a.add) + ' 条');
    };
    if (!a.del) { doAdd(); return; }
    /* 反选先移后加：顺序反了会把刚加进去的又删掉 */
    write('remove-apps', a.del, '已移出 ' + csvCount(a.del) + ' 条').then(doAdd);
  }
  /* 「再点确认」的签名带完整参数：搜索一改或点了「继续显示」，画出来的行就换了一批 ——
     之前按住的那一下已经不是这个动作，不能算数。 */
  let lastPage = [];
  let armedSig = '';
  let armTimer = 0;
  function repaintBulk() {
    if (bulkHost && bulkHost.isConnected) fillBulk(bulkHost, lastPage);
  }
  function fillBulk(host, page) {
    host.textContent = '';
    if (!page.length) return;
    const plan = bulkPlan(page);
    /* 整屏都已在名单里：先说一句状态，再给那颗真的还动得了的「全不选」（带条数） */
    if (!plan.off.length) host.appendChild(h('span', 'hint', '这一屏 ' + page.length + ' 条都已在名单里'));
    let blocked = false;
    plan.acts.forEach(function (a) {
      const sig = a.key + '|' + a.del + '|' + a.add;
      const armed = !a.empty && armedSig === sig;
      /* 条数写在字上：要确认的那一下，人点的应该是「这 129 条」这个数字本身 */
      const label = (a.empty ? a.label : (armed ? '再点确认' : a.label))
        + (a.n > 1 ? '（' + a.n + ' 条）' : '');
      const b = button(label, { variant: 'text', disabled: a.empty });
      b.setAttribute('data-role', 'bulk');
      b.setAttribute('data-bulk', a.key);
      if (a.empty) { blocked = true; }
      else b.addEventListener('click', function () {
        if (a.n > 1 && !armed) {
          armedSig = sig;
          clearTimeout(armTimer);
          armTimer = setTimeout(repaintBulk, 4000);
          repaintBulk();
          return;
        }
        armedSig = '';
        clearTimeout(armTimer);
        runBulk(a);
      });
      host.appendChild(b);
    });
    if (blocked) host.appendChild(h('span', 'hint', '会清空名单的那一下不给（至少要留一条）'));
  }
  function paintRows() {
    const shown = filteredTokens();
    const page = shown.slice(0, S.shownLimit || LIMIT);
    lastPage = page;
    /* 这一屏是不是"混着"（有在名单里的、也有不在的）：着色只在这时候有信息量 */
    const inCount = shown.filter(function (t) { return !!baseSet[baseOf(t)]; }).length;
    const mixed = inCount > 0 && inCount < shown.length;
    /* 收起这一屏（主人："像这种长列表可以做个收起按钮"）：132 行压在头上，
       下面的「同步名单」够不着。收起时**一行都不建** —— 省的不只是滚动距离，
       还有那 132 行的构建与图标请求（现量 43ms + 一批 icons 命令）。 */
    const openList = S.listOpen !== false;
    l.textContent = '';
    if (openList) page.forEach(function (t) { l.appendChild(rowOf(t, mixed)); });
    /* 批量那一行跟着"这一屏画出来的行"走（搜索/继续显示一变就重建按钮的可用态） */
    if (bulkHost) fillBulk(bulkHost, openList ? page : []);
    /* 收起/展开那颗放在列表上面（属性页那一轮的教训：列表一长，压在底下就得先滚到底才找得到） */
    foldHost.textContent = '';
    if (shown.length) {
      foldHost.appendChild(foldButton('listOpen',
        '展开这 ' + shown.length + ' 行', '收起这 ' + shown.length + ' 行'));
    }
    const rest = shown.length - page.length;
    more.hidden = rest <= 0 || !openList;
    /* md-button 自己设了 display:flex，会盖掉 UA 的 [hidden]{display:none} ——
       只写 hidden 的话那颗画全之后还占着一格 48px 的空壳在台架上量得到、人也看得见
       （台架那条"屏上真看不见"的断言就是为这个红的）。所以显式收掉。 */
    more.style.display = (rest > 0 && openList) ? '' : 'none';
    /* 藏起来的时候把标签也清空：留着一句"继续显示余下 N 条"会被台架的 peek 读成
       屏上的文字（它在 DOM 里，只是不可见），对照就不干净了。 */
    const moreLabel = (rest > 0 && openList) ? '继续显示余下 ' + rest + ' 条' : '';
    more.setAttribute('label', moreLabel);
    more.textContent = moreLabel;
    /* 计数挨着筛选器（NN/g：筛选器紧邻总数/已加载/剩余），并把"已勾多少"一起报 ——
       以前只有画了多少，勾了多少要自己数复选框。收起时这句就是全部信息，
       所以"已收起"要写进去，不能让人对着一行数字猜屏上为什么是空的。 */
    countHint.textContent = '共 ' + shown.length + ' 条 · 已勾 ' + inCount + ' 条'
      + (rest > 0 && openList ? ' · 已画 ' + page.length + ' 条' : '')
      + (openList ? '' : ' · 列表已收起');
    /* 搜索没命中 ≠ 这一档是空的：说清是"没匹配到"，并把清除筛选那颗递到手边。 */
    if (!shown.length && S.search) {
      empty.textContent = '没有匹配「' + S.search + '」的条目。换个词，或清掉筛选看全部。';
      clearBtn.hidden = false;
      clearBtn.style.display = '';
    } else {
      clearBtn.hidden = true;
      clearBtn.style.display = 'none';
      empty.textContent = (S.view === 'system' && S.systemErr)
        ? '系统应用读不到：' + S.systemErr
        : (S.listErr ? '读不到，所以这一类画不出来。' : '这一类现在是空的。');
    }
    empty.hidden = shown.length > 0;
    /* 收起时连图标都不问：那一屏的行不在屏上，取名字/图标是给看不见的东西花钱 */
    if (openList) loadIconsFor(page);
  }
  /* 名单档里"这条是什么身份"要能看出来。判据是两份宇宙（已装 + 系统）**都读到了**
     才算数 —— 把"没读到"说成"没装"是假消息，所以读不到时一个字都不标。 */
  const appSet = {};
  S.apps.forEach(function (p) { appSet[p] = 1; });
  const sysSet = {};
  (S.system || []).forEach(function (p) { sysSet[p] = 1; });
  const universeKnown = S.system !== null && !S.systemErr;
  function rowFlag(tok, b) {
    if (S.view !== 'targets' || !universeKnown) return '';
    if (/^uid:/.test(tok)) return '按 UID 的条目';
    const k = b || tok;
    if (!appSet[k] && !sysSet[k]) return '本机查不到';
    if (sysSet[k]) return '系统应用';
    return '';
  }
  /* 卸载残留单独点名 + 一键清出（走既有 remove-apps，多于一条照样要第二下确认） */
  let staleHost = null;
  if (S.view === 'targets' && universeKnown) {
    const stale = S.targets.filter(function (t) {
      const b = baseOf(t);
      return b && !appSet[b] && !sysSet[b];
    });
    if (stale.length) {
      staleHost = h('div', 'stale-row');
      staleHost.appendChild(h('p', 'hint', '名单里 ' + stale.length + ' 条本机已经查不到这个应用（卸载残留 / 别处带来的）'));
      staleHost.appendChild(dangerButton('清出这 ' + stale.length + ' 条', { variant: 'text' }, function () {
        write('remove-apps', stale.map(baseOf).join(','), '已清出 ' + stale.length + ' 条');
      }));
    }
  }
  const clearBtn = button('清除筛选', { variant: 'tonal', on: function () {
    S.search = '';
    tf.value = '';
    paintRows();
  } });
  clearBtn.setAttribute('data-role', 'clear-search');
  /* 收起/展开那颗的容器：内容由 paintRows 填（条数要跟着这一档与搜索词变）。
     它不放在列表上面 —— 列表一长，那颗按钮要么被吸顶层挡住、要么得往上翻才找得到
     （台架第一版就是这么打不中它的）；改成和计数并排，**在吸顶那一行里**，滚到哪儿都点得到。 */
  const foldHost = h('div', 'list-fold');
  const countRow = h('div', 'list-count-row');
  /* 装配顺序：吸顶层（芯片 + 搜索 + 计数与收起）→ 这一档的一句话 → 系统组件那颗 → 残留那几条
     → 批量行 → 列表 → 空态 → 清除筛选 → 继续显示。
     吸顶层挂在卡**外面**：md-card 的影子层自己裁边（圆角），sticky 元素被它裁住就永远
     贴不上去 —— 实测顶栏下面滚 1600px 后那颗搜索框跑到 y=-1364。卡本身是透明底
     （md-card.card 的容器色就是 transparent），挪出来视觉上没区别。 */
  head.appendChild(seg);
  head.appendChild(tf);
  countRow.appendChild(countHint);
  countRow.appendChild(foldHost);
  head.appendChild(countRow);
  s.appendChild(h('p', 'hint view-note', VIEW_NOTE[S.view] || ''));
  if (sysCompBtn) s.appendChild(sysCompBtn);
  if (staleHost) s.appendChild(staleHost);
  /* 批量那一行要出现在列表**上面**：先挂空壳、再挂列表（不折腾 insertBefore）。
     按钮在 paintRows 里按"这一屏画出来的行"重建（搜索/继续显示一变就重算可用态）。 */
  let bulkHost = null;
  if (S.view !== 'targets') { bulkHost = h('div', 'bulk-row'); s.appendChild(bulkHost); }
  s.appendChild(l);
  /* 空态也放列表 **外面**：裸节点塞进列表没有白底、还会压到相邻行上。 */
  s.appendChild(empty);
  s.appendChild(clearBtn);
  s.appendChild(more);
  s.appendChild(notes);
  c.appendChild(s);
  paintRows();
  /* 吸顶层在卡外面、和卡做兄弟（理由见上面那段）；repaintBulk 找批量行仍走 #view 查询，
     换父级不影响它。 */
  const frag = document.createDocumentFragment();
  frag.appendChild(head);
  frag.appendChild(c);
  return frag;
}

/* TEESim 的第二块可写面：overrides.json（上一版完全没有） */
/* 本模块允许写的只有这六个（其余在上游是 REQUIRED 锁死的，写了守护进程会丢弃
   并记一条日志 —— Harvester.kt:403-405）。等级只认 0/1/2 = Software /
   TrustedEnvironment / StrongBox（Const.kt:75-77），**不是** KM1 那套
   KEYSTORE=1 / TRUSTED_ENVIRONMENT=2 / STRONGBOX=3 —— 写 3 上游直接丢。 */
const OV_LEVEL = [['', '留空 = 删掉这一项'], ['0', '0 · Software'], ['1', '1 · TrustedEnvironment'], ['2', '2 · StrongBox']];
const OV_SPEC = {
  attestationSecurityLevel: ['select', OV_LEVEL, 'attestation 侧安全等级'],
  keymasterSecurityLevel: ['select', OV_LEVEL, 'keymaster 侧安全等级'],
  attestationVersion: ['text', null, 'attestation 版本（1–100000）'],
  keymasterVersion: ['text', null, 'keymaster 版本（1–100000）'],
  verifiedBootKey: ['text', null, 'verifiedBootKey（64 位十六进制）'],
  verifiedBootHash: ['text', null, 'verifiedBootHash（64 位十六进制）'],
};
/* 上游 Resolver 只读 attestation* 那几条，keymaster* 写了不进证书（Resolver.kt 全文
   没有 keymasterSecurityLevel / keymasterVersion）—— 不写明白，用户会以为改了生效。 */
const OV_RECORD_ONLY = { keymasterSecurityLevel: 1, keymasterVersion: 1 };
function teesimOverrides() {
  const c = card();
  const s = section('overrides.json · 安全等级与版本', ICON.patch);
  s.appendChild(h('p', 'hint', '这块与 profile 是硬边界：设备标识只能在 profile 里改，安全等级/版本/启动键哈希只能在这里。'
    + 'verifiedBootKey / verifiedBootHash 只有当守护进程自己那份是合成兜底值时才可编辑。'));
  if (!S.overrides.length) {
    s.appendChild(h('p', 'empty', hasCmd('teesim-overrides')
      ? '读不到 overrides.json 与 harvested.json 的 overrides 段。'
      : '这一版命令层没有 teesim-overrides —— 重装模块后可以读出各项当前值与可否编辑。'));
    c.appendChild(s); return c;
  }
  const canWrite = hasCmd('teesim-save-overrides');
  const edit = [], locked = [];
  S.overrides.forEach(function (o) {
    if (canWrite && o.editable && OV_SPEC[o.field]) edit.push(o); else locked.push(o);
  });
  if (locked.length) {
    s.appendChild(list(locked.map(function (o) {
      /* 两种"锁"不是一回事，别说成一种：
           · 在白名单里但这一台不可改 —— 启动键/哈希的来源不是合成兜底值
           · 根本不在白名单里 —— 上游按 REQUIRED / SUPPLEMENT 决定，本模块不写 */
      const why = OV_SPEC[o.field]
        ? ' · 这一台的来源不是合成兜底值，上游判为不可改'
        : ' · 来源由守护进程决定（' + o.source + '），本模块不提供写入';
      return item({
        headline: o.field,
        supporting: '来源 ' + o.source + why,
        trailing: o.value || '（空）',
        tone: OV_SPEC[o.field] ? 'warn' : 'none',
      });
    })));
  }
  if (edit.length) {
    const spec = {};
    edit.forEach(function (o) { spec[o.field] = o.value; });
    const fields = edit.map(function (o) {
      const sp = OV_SPEC[o.field];
      return [o.field, o.field, sp[2] + (OV_RECORD_ONLY[o.field] ? '（只记录，不上线）' : ''), sp[0], null, sp[1]];
    });
    s.appendChild(form(spec, fields, 'teesim-save-overrides', null, '已写入 overrides.json'));
    s.appendChild(h('p', 'hint', '可编辑性是**数据决定**的：启动键/哈希只有当守护进程自己那份是合成兜底值时才可改，'
      + '所以这两格随来源变化，不是写死的开关。留空 = 删掉这一项（守护进程复位成默认）。'));
    s.appendChild(h('p', 'hint', 'keymaster 那两项上游 Resolver 从不读取，写进去只影响记录，不改线上证书内容。'
      + '保存后 TEESim 监听该文件自行热生效，不需要重启任何进程。'));
  } else if (canWrite) {
    s.appendChild(h('p', 'empty', '这一台目前没有任何一项处于可编辑状态 —— 上面每一格的来源都不是合成兜底值。'));
  } else {
    s.appendChild(h('p', 'hint', '这一版命令层还不能写 overrides.json（只有只读汇总）—— 重装模块后可以改。'));
  }
  c.appendChild(s);
  return c;
}

/* ── 自动更新：本模块附加的功能，不是后端自带的 ─────────────────────── */
/* 自动同步：本模块附加的功能，不是后端自带的能力。
   2026-10-30 用户定稿：它在**后端格里**、配置面之后 —— 它维护的就是这一格的
   名单文件，跟"这一家的配置面"同格才是它的语境；不占独立目的地（附加功能
   占一格 = 摆到主体前面）。这里同时吸掉了原来那张"自动纳入"卡：
   只有 TEESim 有这个概念，用一段说明带过即可。 */

/* 同一个 `no` 在两家意思相反，同一个 `yyyy` 在两家一边能认一边不认 ——
   这套值不能共用一句说明（判据与出处见 webui.sh 的 valid_patch / valid_tricky_patch
   与 tests/patch-keywords.sh）。 */
const PATCH_HINT = {
  teesim: '补丁值的写法：留空 = 用采集值 · today · no = **报告 0**（标签还在，值是 0）· system_property · YYYY-MM / YYYY-MM-DD / YYYYMM / YYYYMMDD。关键字不分大小写；日期里的模板令牌必须大写，单独一个 YYYY/MM/DD 会被拒（替换完过不了上游自己的日期判据，等于静默不报）。',
  tricky: '补丁值的写法：prop（默认，跟着系统安全补丁属性）· device_default = 保留设备真值 · no = **整个组件标签不报**（与 TEESim 的「no = 报 0」不同）· YYYY-MM / YYYY-MM-DD / YYYYMM / YYYYMMDD。这一家连模板令牌都不分大小写（AndroidUtils.kt:167-171 的 replace 带 ignoreCase）。',
};

/* ── 编辑表单：字段规格集中一份，渲染与提交都读它 ───────────────────── */
/* [key, 取值来源, 标签, 类型, 分组小标题?]
   key 必须与命令层校验表逐字对上（webui.sh 的 cmd_*_save 里那个 case），
   对不上就是"未知字段"整单被拒。 */
const F_PROFILE = [
  ['mode', 'default_mode', '模式', 'seg', null, [['patch', '补丁'], ['generation', '证书生成']]],
  ['keybox', 'default_keybox', '密钥箱文件名', 'text'],
  ['patch_system', 'default_patch_system', 'system 补丁', 'text'],
  ['patch_vendor', 'default_patch_vendor', 'vendor 补丁', 'text'],
  ['patch_boot', 'default_patch_boot', 'boot 补丁', 'text'],
  ['os_version', 'default_os_version', 'OS 版本', 'text'],
  ['auto_include', 'default_auto_include', '自动纳入新应用', 'switch'],
];
const F_IDENTITY = [
  ['brand', 'default_brand', '品牌', 'text', '设备身份'],
  ['device', 'default_device', '设备', 'text'],
  ['product', 'default_product', '产品', 'text'],
  ['manufacturer', 'default_manufacturer', '制造商', 'text'],
  ['model', 'default_model', '型号', 'text'],
  ['serial', 'default_serial', '序列号', 'text'],
  ['imei', 'default_imei', 'IMEI', 'text'],
  ['meid', 'default_meid', 'MEID', 'text'],
  ['imei2', 'default_imei2', 'IMEI2', 'text'],
];
const F_TRICKY = [
  ['patch_system', 'patch_system', 'system', 'text'],
  ['patch_vendor', 'patch_vendor', 'vendor', 'text'],
  ['patch_boot', 'patch_boot', 'boot', 'text'],
  ['patch_all', 'patch_all', 'all（三项共用）', 'text'],
];
const LOG_LEVELS = [['off', 'off'], ['error', 'error'], ['warn', 'warn'], ['info', 'info'], ['debug', 'debug'], ['trace', 'trace']];
const F_OMK_CONFIG = [
  ['cfg_log_level', 'config_log_level', '日志级别', 'select', null, LOG_LEVELS],
  ['cfg_force_skip_biometric', 'cfg_force_skip_biometric', '跳过生物识别校验（不推荐）', 'switch'],
  ['cfg_retire_stale_keys', 'cfg_retire_stale_keys', '淘汰旧 keybox 绑定的密钥', 'switch'],
  ['trust_os_version', 'trust_os_version', 'OS 版本（auto 或 0–99）', 'text', '信任链 [trust]'],
  ['trust_security_patch', 'trust_security_patch', '安全补丁（auto|latest|YYYY-MM-DD）', 'text'],
  ['trust_os_patchlevel', 'trust_os_patchlevel', '系统补丁级别', 'text'],
  ['trust_vendor_patchlevel', 'trust_vendor_patchlevel', 'vendor 补丁级别', 'text'],
  ['trust_boot_patchlevel', 'trust_boot_patchlevel', 'boot 补丁级别', 'text'],
  ['trust_vb_key', 'trust_vb_key', 'vb_key', 'text', 'auto：每次开机解析真实值上报，不会被改写；找不到来源才生成并钉进 config.toml。想固定就填 64 hex，想每次换就 random。'],
  ['trust_vb_hash', 'trust_vb_hash', 'vb_hash', 'text', 'auto：重启后解析成真实 vbmeta digest 上报（看到的那串字符就是它，文件里仍是 auto，与真机 bootloader 一致才算正常）。想固定就填 64 hex。'],
  ['trust_verified_boot', 'trust_verified_boot', 'verified_boot_state', 'switch'],
  ['trust_device_locked', 'trust_device_locked', 'device_locked', 'switch'],
  ['dev_brand', 'dev_brand', '品牌', 'text', '设备身份 [device]'],
  ['dev_device', 'dev_device', '设备', 'text'],
  ['dev_product', 'dev_product', '产品', 'text'],
  ['dev_manufacturer', 'dev_manufacturer', '制造商', 'text'],
  ['dev_model', 'dev_model', '型号', 'text'],
  ['dev_serial', 'dev_serial', '序列号', 'text'],
  ['dev_imei', 'dev_imei', 'IMEI', 'text'],
  ['dev_meid', 'dev_meid', 'MEID', 'text'],
  ['dev_imei2', 'dev_imei2', 'IMEI2', 'text'],
];
const F_OMK_INJECTOR = [
  ['inj_main_enabled', 'injector_main_enabled', '启用 injector', 'switch'],
  ['inj_log_level', 'injector_log_level', '日志级别（可写 warning）', 'select', null,
    LOG_LEVELS.concat([['warning', 'warning']])],
  ['filter_enabled', 'filter_enabled', '启用过滤器', 'switch', '过滤 [filter]'],
  ['filter_block_android', 'filter_block_android', '拦截 android 包', 'switch'],
  ['filter_allow_unknown', 'filter_allow_unknown', '允许未知包', 'switch'],
  ['filter_deny', 'filter_deny_list', '拒绝包名（逗号分隔）', 'text'],
];
/* OMK 的 10 个拦截方法：文档说它们是各自独立的路由开关，界面就一项一开关，
   不做"全选/常用"这种合并 —— 合并等于替用户猜他要拦哪几个。 */
const OMK_INTERCEPTS = ['get_security_level', 'get_key_entry', 'update_subcomponent', 'list_entries',
  'delete_key', 'grant', 'ungrant', 'get_number_of_entries', 'list_entries_batched',
  'get_supplementary_attestation_info'];

/* 通用表单渲染：值从 bi 里取，提交时只发改动过的键 */
function form(spec, fields, cmd, extra, note) {
  const wrap = h('div', 'form');
  const ctrls = [];
  fields.forEach(function (f) {
    const key = f[0], from = f[1], label = f[2], type = f[3], sub = f[4], opts = f[5];
    if (sub) wrap.appendChild(h('div', 'form-sub', sub));
    const cur = biValue(spec, from);
    /* 命令层没上报这一项的当前值（非默认 profile 就是这样）—— 下面按"未知"画，
       不拿缺值冒充一个确定状态。 */
    const unknown = cur == null || cur === '';
    const ek = cmd + '|' + key;          // 草稿按"哪条命令的哪个字段"存，见文件末尾
    if (type === 'switch') {
      const row = h('div', 'row');
      /* 读不到当前值时不能画成"关"（§5.19 #10）：用户会照着这个"现状"做决定。
         开关照样能拨 —— 它表达的是"要改成什么"，不是"现在是什么"。 */
      row.appendChild(h('span', 'row-t', label + (unknown ? ' · 当前值未知' : '')));
      const sw = h('md-switch');
      sw.checked = String(cur) === 'true';
      row.appendChild(sw);
      wrap.appendChild(row);
      fieldKey(sw, ek);
      ctrls.push({ key: key, get: function () { return sw.checked ? 'true' : 'false'; },
        /* init 取**服务端值**而不是回填后的显示值：草稿一旦变成基准，保存时就被
           判成"没有改动"，用户改的东西反而不进 payload。 */
        init: String(cur) === 'true' ? 'true' : 'false' });
    } else if (type === 'select' || type === 'seg') {
      const row = h('div', 'row');
      row.appendChild(h('span', 'row-t', label + (unknown ? ' · 当前值未知' : '')));
      const sel = h('md-select');
      /* 缺值时以前直接落到**第一项**（"补丁"），于是"没上报"被画成"就是这一档"。
         这里插一颗不可选的占位，选中它 = 留空 = 不改这一项。 */
      if (unknown && (opts || []).length && !opts.some(function (o) { return o[0] === ''; })) {
        const ph = h('md-option');
        ph.value = ''; ph.textContent = '（当前值未知 · 留空即不改）';
        ph.setAttribute('disabled', '');
        sel.appendChild(ph);
      }
      (opts || []).forEach(function (o) { const op = h('md-option'); op.value = o[0]; op.textContent = o[1]; sel.appendChild(op); });
      sel.value = unknown ? '' : String(cur);
      const baseSel = String(sel.value || '');
      row.appendChild(sel);
      wrap.appendChild(row);
      fieldKey(sel, ek);
      ctrls.push({ key: key, get: function () { return String(sel.value || ''); }, init: baseSel });
    } else {
      const tf = h('md-text-field');
  tf.setAttribute('variant', 'filled');
  tf.setAttribute('single-line', '');
      tf.setAttribute('label', label);
      tf.value = cur == null ? '' : String(cur);
      const baseTxt = String(tf.value || '');
      wrap.appendChild(tf);
      fieldKey(tf, ek);
      ctrls.push({ key: key, get: function () { return String(tf.value || ''); }, init: baseTxt });
    }
  });
  const acts = h('div', 'acts');
  const btn = button('保存', { variant: 'filled', icon: ICON.save });
  btn.addEventListener('click', function () {
    /* 预览块还开着时再点保存是叠弹——确认或取消之前忽略后续点击 */
    if (wrap.querySelector('.diffbox')) return;
    const payload = [];
    if (extra) extra.forEach(function (kv) { payload.push(kv[0] + '=' + b64(kv[1])); });
    ctrls.forEach(function (c) {
      const v = c.get();
      if (v !== c.init) payload.push(c.key + '=' + b64(v));
    });
    if (!payload.length) { toastFn('没有改动'); return; }
    const arg = b64(payload.join('\n'));
    /* 写前 diff 预览：命令层只出差异不落盘，摆在眼前确认才写。这个 call 不经
       write()，也不在调用点审计的扫描面上（那里只扫 write(）。 */
    if (/^(teesim-save|teesim-save-overrides|teesim-profile-new|teesim-profile-del|omk-save-injector|omk-save-config|tricky-save-patch|tricky-drop-patch|keybox-save)$/.test(cmd)) {
      call('preview-' + cmd, arg).then(function (r) {
        const pv = r.ok ? parseKV(r.text || '') : null;
        const diff = (pv && pv.preview === '1' && pv.diff) ? b64ToText(pv.diff) : '';
        if (!diff) { write(cmd, arg, note || '已保存'); return; }
        const box = h('div', 'diffbox');
        diff.split('\n').forEach(function (ln) {
          const t = ln.charAt(0) === '+' ? 'add' : ln.charAt(0) === '-' ? 'del' : 'ctx';
          box.appendChild(h('div', 'diff-line t-' + t, ln));
        });
        const pact = h('div', 'acts');
        pact.appendChild(button('确认写入', { variant: 'filled', icon: ICON.save,
          on: function () { pact.remove(); head.remove(); box.remove(); write(cmd, arg, note || '已保存'); } }));
        pact.appendChild(button('取消', { variant: 'text',
          on: function () { pact.remove(); head.remove(); box.remove(); } }));
        const head = h('p', 'hint', '保存会把这些改动写进后端文件（写前自动留 .bak）——确认无误再写：');
        wrap.appendChild(head); wrap.appendChild(box); wrap.appendChild(pact);
        box.scrollIntoView({ block: 'nearest' });
      }, function () { write(cmd, arg, note || '已保存'); });
      return;
    }
    write(cmd, b64(payload.join('\n')), note || '已保存');
  });
  acts.appendChild(btn);
  wrap.appendChild(acts);
  return wrap;
}
function biValue(spec, from) { return spec[from]; }

/* ── 日志行（时间 · 级别图标 · 正文） ───────────────────────────────── */
const EMOJI_RE = /\p{Extended_Pictographic}(?:\uFE0F)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*\s?/gu;
export function stripEmoji(s) { return String(s == null ? '' : s).replace(EMOJI_RE, ''); }
/* 级别判据一律用 \u 转义 + new RegExp 写，源码里不出现裸 emoji：上一版在这里掉了
   一个字符，正则字面量就退化成"空分支"（两个竖线之间什么都没有），而空分支匹配
   任意字符串 —— 于是每一行日志都判成错误、整屏涂红，语法检查一声不响。
   check-artifact.mjs 会扫这一类形状。 */
var RE_BAD = new RegExp('[\\u274C\\u26D4]|失败|超时|错误');
var RE_WARN = new RegExp('\\u26A0|警告|未能|不存在|未找到');
var RE_OK = new RegExp('\\u2705|完成|就绪');

/* TEESim：profiles 是一张表 —— 先选哪一份，再编辑那一份 */
function teesimProfiles() {
  const box = h('div', 'stack');
  const c = card();
  const s = section('Profile 表', ICON.list);
  if (!S.profiles.length) {
    s.appendChild(h('p', 'empty', hasCmd('teesim-profiles') ? '读不到 profile 列表。'
      : '这一版命令层没有 teesim-profiles —— 重装模块后可以列出并编辑全部 profile。'));
    c.appendChild(s); box.appendChild(c); return box;
  }
  const cur = S.profiles.filter(function (p) { return p.name === S.profile; })[0] || S.profiles[0];
  const seg = h('div', 'acts');
  S.profiles.forEach(function (p) {
    seg.appendChild(button(p.name + (p.isDefault ? '（默认）' : '') + ' · ' + p.apps + ' 条', {
      variant: p.name === S.profile ? 'filled' : 'text',
      on: function () { S.profile = p.name; redraw(); },
    }));
  });
  s.appendChild(seg);
  /* 管理：新建（复制 default 的整份配置）+ 删除当前选中的（default 不可删）。
     删除把选择挪回 default —— 删掉的正好是选中那份时，编辑区的标题和表单
     不能指向一个已经不存在的 profile。 */
  const mg = h('div', 'acts');
  if (!cur.isDefault) {
    mg.appendChild(dangerButton('删除 · ' + cur.name, { variant: 'text', icon: ICON.del }, function () {
      const n = cur.name; S.profile = 'default';
      write('teesim-profile-del', n, '已删除 profile：' + n);
    }));
  }
  s.appendChild(mg);
  s.appendChild(fold(function () {
    const w = h('div', 'form');
    const tf = h('md-text-field');
    tf.setAttribute('variant', 'filled');
    tf.setAttribute('single-line', '');
    tf.setAttribute('label', '新 profile 的名字（字母数字 . _ -，不能叫 default）');
    fieldKey(tf, 'teesim-profile-new|name');
    w.appendChild(tf);
    const a = h('div', 'acts');
    a.appendChild(button('新建（复制 default）', { variant: 'filled', icon: ICON.addPkg, on: function () {
      const n = String(tf.value || '').trim();
      if (!/^[A-Za-z0-9._-]+$/.test(n)) { toast('名字只能用字母、数字、. _ -', true); return; }
      S.profile = n;
      write('teesim-profile-new', n, '已新建 profile：' + n);
    } }));
    w.appendChild(a);
    return w;
  }, '新建 profile'));
  s.appendChild(h('p', 'hint', 'profile 是名字→配置的表：每份自带 keybox、模式、三档补丁级别与设备身份。新建的 profile 复制 default 的整份配置，再逐项改。'));
  c.appendChild(s);
  box.appendChild(c);

  const e = card();
  const es = section('编辑 profile · ' + cur.name, ICON.patch);
  /* 表单读的是 backend-info 里 default profile 的那批字段；非 default 的字段值
     命令层还没逐份上报，所以这里明确说"当前值未知，留空即不改"，不假装看得见。 */
  es.appendChild(h('p', 'hint', cur.isDefault ? '下面显示的是该 profile 的当前值。'
    : '命令层目前只上报 default 的字段值 —— 非默认 profile 的输入框是空的，留空的字段不会被改动。'));
  e.appendChild(es);
  e.appendChild(form(cur.isDefault ? S.backendInfo : {}, F_PROFILE.concat(F_IDENTITY),
    'teesim-save', [['profile', cur.name]], '已保存 profile：' + cur.name));
  e.appendChild(h('p', 'hint', PATCH_HINT.teesim));
  box.appendChild(e);
  return box;
}

/* Tricky：全局段 + 按包段；tee_status 是只读事实 */
/* 上游写的是 Kotlin 布尔的字面量（Config.kt:127-143）：AVAILABLE→false、
   FAILED→true、UNAVAILABLE→unknown。命令层把键改成下划线风格输出，
   所以这里读 tee_broken / service_error_code，不是文件里的 teeBroken。 */
const TEE_BROKEN = {
  'false': ['ok', 'false = 探测成功，证书来自 TEE'],
  'true': ['warn', 'true = 探测失败，Tricky 退到自建证书'],
  'unknown': ['bad', 'unknown = 上游没给出探测结论，自动条目不会被改写'],
};
function trickyBlocks() {
  const box = h('div', 'stack');
  const t = S.teeStatus;
  const c = card();
  const s = section('TEE 探测结果', ICON.tee);
  if (t) {
    const [btone, bsup] = TEE_BROKEN[t.tee_broken] || ['none', '取值不在 false/true/unknown 里，按原样显示'];
    const r = resolveAuto(t);
    s.appendChild(list([
      item({ headline: 'status', trailing: t.status || '—', tone: r.tone,
        supporting: t.status ? r.note : '旧格式 tee_status 只有 teeBroken 一行 · ' + r.note }),
      item({ headline: 'tee_broken', trailing: t.tee_broken || '—', tone: btone, supporting: bsup }),
      item({ headline: 'category', trailing: t.category || '—',
        supporting: '上游用文字描述失败原因（not_run、aaid_timeout、异常名…），不是编号' }),
      item({ headline: 'service_error_code', trailing: t.service_error_code || '—' }),
      item({ headline: '自动条目现在走', trailing: r.to === 'none' ? '不匹配' : (MODE_LABEL[r.to] || '未探测'),
        tone: r.tone, supporting: '这个值是按下表现算的，不是写在 target.txt 里的' }),
    ]));
    s.appendChild(h('p', 'hint', '来源文件：' + (t.file || '—') + '（探测之后才写，可能比此刻的探测旧）'));
  } else {
    s.appendChild(list([item({ headline: 'tee_status', trailing: '读不到', tone: 'warn',
      supporting: S.teeWhy || (hasCmd('tee-status') ? '文件不存在或后端不是 Tricky' : '这一版命令层没有 tee-status') })]));
  }
  c.appendChild(s); box.appendChild(c);

  const p = card();
  const ps = section('补丁级别', ICON.patch);
  const seg = h('div', 'acts');
  const scopes = [{ scope: 'global', label: '全局' }].concat(S.trickyPatches.filter(function (b) { return b.scope !== 'global'; })
    .map(function (b) { return { scope: b.scope, label: b.scope }; }));
  scopes.forEach(function (o) {
    seg.appendChild(button(o.label, { variant: o.scope === S.scope ? 'filled' : 'text',
      on: function () { S.scope = o.scope; redraw(); } }));
  });
  /* 「新按包段」以前直接落到 'com.example'：S.newPkg 全工程没有输入口，
     点下去等于替用户编了一个包名，保存后文件里就真多出那一段。现在给它一个
     真的输入框（草稿机制会保住正在打的字），校验过才切过去。 */
  /* 按包段可删：先把选择挪回全局，再发删除 —— 删掉的正好是当前选中的段时，
     表单不该还指着一个已经不存在的作用域。全局段不给删（命令层也会拒）。 */
  if (S.scope !== 'global') {
    seg.appendChild(dangerButton('删除这一段', { variant: 'text', icon: ICON.del }, function () {
      const sc = S.scope; S.scope = 'global';
      write('tricky-drop-patch', sc, '已删除补丁段：' + sc);
    }));
  }
  ps.appendChild(seg);
  const nsRow = h('div', 'row');
  const nsTf = h('md-text-field');
  nsTf.setAttribute('variant', 'filled');
  nsTf.setAttribute('single-line', '');
  nsTf.setAttribute('label', '新按包段：包名');
  fieldKey(nsTf, 'tricky-save-patch|newscope');
  nsRow.appendChild(nsTf);
  nsRow.appendChild(button('新建这一段', { variant: 'tonal', icon: ICON.addPkg, on: function () {
    const v = String(nsTf.value || '').trim();
    if (!/^[A-Za-z0-9._]+$/.test(v)) { toast('包名只能用字母、数字、. 和 _', true); return; }
    S.scope = v;
    redraw();
  } }));
  ps.appendChild(nsRow);
  const cur = S.trickyPatches.filter(function (b) { return b.scope === S.scope; })[0];
  ps.appendChild(h('p', 'hint', cur ? '本段当前：system ' + cur.system + ' · vendor ' + cur.vendor + ' · boot ' + cur.boot
    : (S.scope === 'global' ? '全局段还没有值。' : '还没有 [' + S.scope + '] 这个段 —— 保存会新建它。')));
  p.appendChild(ps);
  p.appendChild(form(cur ? { patch_system: cur.system === '-' ? '' : cur.system,
    patch_vendor: cur.vendor === '-' ? '' : cur.vendor, patch_boot: cur.boot === '-' ? '' : cur.boot } : {},
    F_TRICKY, 'tricky-save-patch', [['scope', S.scope]], '已保存补丁段：' + S.scope));
  p.appendChild(h('p', 'hint', PATCH_HINT.tricky));
  box.appendChild(p);
  return box;
}

/* OMK：两份 toml 分开编辑，因为它们的生效代价不同 */
/* 折叠块：默认只给一个「编辑」按钮，点开才建控件。
   为什么不在进页面时就建：真机 128 条名单下切到后端页要 1010ms，采样分析器显示
   大头是 md-text-field / md-switch 自己的布局测量（getBoundingClientRect 8%、
   contentSize/measure 11%），不是我们的渲染函数。这两块表单 30 多个控件，
   用户不点「编辑」时没必要付这笔钱；顺便也让这一页从 7000px 缩回可读长度。 */
function fold(build, openText) {
  const wrap = h('div', 'fold');
  const head = h('div', 'acts');
  const btn = button(openText || '编辑', { variant: 'tonal', icon: ICON.edit });
  const body = h('div', 'fold-body');
  body.hidden = true;
  let built = false;
  btn.addEventListener('click', function () {
    if (!built) { body.appendChild(build()); built = true; }
    body.hidden = !body.hidden;
    btn.textContent = body.hidden ? (openText || '编辑') : '收起';
  });
  head.appendChild(btn);
  wrap.appendChild(head);
  wrap.appendChild(body);
  return wrap;
}

/* OMK 1.2.5 起 keymint / injector 是两个独立 daemon，keystore2 由 injector 注入。
   这三条是"证书为什么没生效"的第一现场；命令层只读上报，旧命令层没有这批键时
   整张卡不画 —— 不拿"读不到"冒充"未运行"。 */
function omkRuntime() {
  const bi = S.backendInfo;
  if (bi.omk_keymint_alive === undefined) return null;
  const km = bi.omk_keymint_alive === '1';
  const inj = bi.omk_injector_alive === '1';
  const ks = bi.omk_keystore_injected === '1';
  const pid = function (v) { return v ? 'PID ' + v : 'PID 读不到'; };
  const c = card();
  const s = section('运行状态', ICON.tee);
  s.appendChild(list([
    item({ headline: 'keymint 守护进程', trailing: km ? pid(bi.omk_keymint_daemon) : '未运行',
      tone: km ? 'ok' : 'bad',
      supporting: km ? 'OMK 自己的 keymint daemon，证书由它提供' : 'daemon 没起来：检查 OMK 模块是否启用、是否需要重启' }),
    item({ headline: 'injector 守护进程', trailing: inj ? pid(bi.omk_injector_daemon) : '未运行',
      tone: inj ? 'ok' : 'bad',
      supporting: inj ? '负责把 OMK 注入 keystore2' : '没有它，keystore2 不会加载 OMK' }),
    item({ headline: 'keystore2 注入', trailing: ks ? '已注入' : '未注入',
      tone: ks ? 'ok' : 'bad',
      supporting: 'keystore2 ' + (bi.omk_keystore_pid ? 'PID ' + bi.omk_keystore_pid : 'PID 读不到')
        + ' · 依据 injector.payload 里的 pid 与标识' }),
  ]));
  const mode = bi.omk_backend ? ' · 后端 ' + bi.omk_backend : '';
  s.appendChild(h('p', 'hint', 'OMK ' + (bi.module_version || '版本读不到') + ' · config v'
    + (bi.config_version || '?') + mode + ' —— 下面「生效代价」的按钮就是让这两个 daemon 重载。'));
  if (!km || !inj || !ks) {
    s.appendChild(h('p', 'read-err', '有状态不正常：先重启一次 OMK 模块或手机，再回来读；仍红就看 '
      + '/data/misc/keystore/omk/logs/ 里的 keymint.log / injector.log。'));
  }
  c.appendChild(s);
  return c;
}

function omkReload() {
  const box = h('div', 'stack');
  const rt = omkRuntime();
  if (rt) box.appendChild(rt);
  const c = card();
  const s = section('生效代价', ICON.restart);
  s.appendChild(list([
    item({ icon: 'check', headline: '热生效', supporting: '三档补丁级别 + os_patchlevel、跳过生物识别、回收旧 keybox 绑定的密钥' }),
    item({ icon: 'refresh', headline: '要重启 keymint', supporting: '其余 [trust] 与 [device] 字段：保存后触发 restart.keymint', tone: 'warn' }),
    item({ icon: 'warning', headline: '要重启手机', supporting: 'vb_key / vb_hash 从 random 改回 auto', tone: 'bad' }),
    item({ icon: 'https', headline: '界面上永不显示', supporting: '[crypto] 的五个种子是密钥材料' }),
  ]));
  if (hasCmd('omk-restart')) {
    const acts = h('div', 'acts');
    ['keymint', 'injector', 'all'].forEach(function (w) {
      acts.appendChild(button('触发 restart.' + w, { variant: w === 'all' ? 'tonal' : 'outlined',
        icon: ICON.restart, on: function () { write('omk-restart', w, '已请求重载：' + w); } }));
    });
    s.appendChild(acts);
  }
  c.appendChild(s); box.appendChild(c);

  const i = card();
  const is = section('injector.toml · 名单与路由', ICON.func);
  is.appendChild(h('p', 'hint', 'scoop 就是目标名单本身，只吃精确包名 —— 加/减包请在「名单」那一格做。'));
  const onN = OMK_INTERCEPTS.filter(function (m) { return String(S.backendInfo['intercept_' + m]) === 'true'; }).length;
  is.appendChild(list([
    item({ headline: '拦截方法', trailing: onN + ' / ' + OMK_INTERCEPTS.length + ' 开启' }),
    item({ headline: '主开关', trailing: S.backendInfo.injector_main_enabled || '—' }),
    item({ headline: '日志级别', trailing: S.backendInfo.injector_log_level || '—' }),
  ]));
  i.appendChild(is);
  i.appendChild(fold(function () {
    const f = h('div');
    f.appendChild(form(S.backendInfo, F_OMK_INJECTOR, 'omk-save-injector', null, '已保存 injector.toml'));
    /* 10 个独立开关放在自己的 .form 面里纵向排 —— 原来用的是 .acts（横向换行
       flex），每一行成了 flex 项，于是两三个开关挤在同一行、宽度参差。 */
    const ic = h('div', 'form');
    ic.appendChild(h('div', 'form-sub', '拦截方法 [intercept] · 10 项独立开关'));
    OMK_INTERCEPTS.forEach(function (m) {
      const row = h('div', 'row');
      row.appendChild(h('span', 'row-t', m));
      const sw = h('md-switch');
      sw.checked = String(S.backendInfo['intercept_' + m]) === 'true';
      sw.addEventListener('change', function () {
        write('omk-save-injector', b64('intercept_' + m + '=' + b64(sw.checked ? 'true' : 'false')), m + ' → ' + (sw.checked ? '拦' : '不拦'));
      });
      row.appendChild(sw);
      ic.appendChild(row);
    });
    f.appendChild(ic);
    return f;
  }, '编辑 injector.toml'));
  box.appendChild(i);

  const k = card();
  const ks = section('config.toml · 信任链与设备身份', ICON.tune);
  ks.appendChild(h('p', 'hint', '生效代价按这一单里动了哪些字段算（CONFIGURATION.md:415-425）：'
    + '只动四个补丁级别 → keymint 运行中整组热生效；掺进别的字段 → 重启 keymint；'
    + 'vb_key / vb_hash 从 random 改成 auto → 要重启【整机】。保存后的真实结果以提示条为准。'));
  ks.appendChild(list([
    item({ headline: '日志级别', trailing: S.backendInfo.config_log_level || '—' }),
    item({ headline: '跳过生物识别', trailing: S.backendInfo.cfg_force_skip_biometric || '未设置' }),
    /* 上游只在显式配置时才写这一行（旧配置里没有），命令层如实不输出。
       把空值显示成"关"就是错的事实 —— 如实写"未设置（默认 true）"。 */
    item({ headline: '回收旧 keybox 绑定的密钥', trailing: S.backendInfo.cfg_retire_stale_keys || '未设置（上游默认 true）' }),
    item({ headline: '补丁级别', supporting: 'security ' + (S.backendInfo.trust_security_patch || '—')
      + ' · os ' + (S.backendInfo.trust_os_patchlevel || '—')
      + ' · vendor ' + (S.backendInfo.trust_vendor_patchlevel || '—')
      + ' · boot ' + (S.backendInfo.trust_boot_patchlevel || '—') }),
  ]));
  k.appendChild(ks);
  k.appendChild(fold(function () {
    return form(S.backendInfo, F_OMK_CONFIG, 'omk-save-config', null, '已保存 config.toml');
  }, '编辑 config.toml'));
  box.appendChild(k);
  return box;
}

/* keybox：三家都有，路径与指纹来自 backend-info */
/* 三家的 keybox 判据互不相同，共用一句校验必然在其中一家是错的
   （判据与出处见 tests/fixtures/backends/keybox_check.awk 抬头）。 */
const KEYBOX_HINT = {
  tricky: 'Tricky 的解析器要求根元素是 <AndroidAttestation>，里面要有 <Keybox>、<Key algorithm>、<PrivateKey> 与 <CertificateChain>。解析不过会留用上一份，不会覆盖。',
  teesim: 'TEESim 运行时不看根元素名，只认 <Key algorithm="rsa"|"ecdsa">（小写）、<PrivateKey> 与至少两张 <Certificate>；读不懂就跳过这个 profile，名单里的应用退回真硬件。',
  omk: 'OMK 按整块正则取每个 <Key algorithm="…">…</Key>：必须有 EC 密钥，且每块自带 <NumberOfCertificates>N</NumberOfCertificates>、本块证书数正好等于 N。解析不过时守护进程会把自带模板【覆盖回这个文件】（本模块覆盖前留 keybox.xml.bak，可还原）。另：换 keybox 会把它绑定的旧密钥全部作废（默认 retire_stale_keybox_bound_keys = true），应用要重新注册一次才能再用。',
};
function keyboxCard() {
  const bi = S.backendInfo;
  const c = card();
  const s = h('div');
  const kbNote = bi.backend === 'teesim' && S.profile && S.profile !== 'default'
    ? '这份属于 default profile；当前选中的是 ' + S.profile + '，它的 keybox 是另一个文件。' : '';
  s.appendChild(list([
    item({ headline: '路径', supporting: (bi.keybox_file || '—') + (kbNote ? ' · ' + kbNote : ''),
      trailing: bi.keybox_exists === '1' ? '存在' : '不存在', tone: bi.keybox_exists === '1' ? 'ok' : 'bad' }),
    item({ headline: '大小与指纹', supporting: (bi.keybox_bytes || '?') + ' 字节 · ' + (bi.keybox_hash_algo || 'sha256') }),
    item({ headline: '指纹', supporting: bi.keybox_hash || '—', mono: !!bi.keybox_hash }),
  ]));
  s.appendChild(h('p', 'hint', KEYBOX_HINT[bi.backend] || KEYBOX_HINT.tricky));
  /* 多行输入也走 MD3 文本框（min/max-lines 决定高度），不再用裸 textarea ——
     裸标签在深色主题下是浏览器默认样式：灰底、字被裁、和整页不是一个语言。 */
  const ta = h('md-text-field');
  ta.setAttribute('variant', 'filled');
  ta.setAttribute('min-lines', '6');
  ta.setAttribute('max-lines', '14');
  ta.setAttribute('label', '粘贴新的 keybox.xml 全文');
  ta.setAttribute('supporting-text', '覆盖前会自动备份为 keybox.xml.bak');
  ta.setAttribute('class', 'kb-field');
  fieldKey(ta, 'keybox-save|xml');
  s.appendChild(ta);
  const acts = h('div', 'acts');
  /* §5.19 #3：上面那句"它的 keybox 是另一个文件"说完，按钮照样写 default 那份并回一句
     「已替换 keybox」—— 那是假成功。逐 profile 的写入还没做，这里就不给这颗按钮。 */
  if (kbNote) {
    acts.appendChild(button('替换 keybox', { variant: 'filled', icon: ICON.save, disabled: true }));
    s.appendChild(h('p', 'read-err', '命令层目前只会写 default 那份 keybox —— 现在选中的是「' + S.profile
      + '」，所以这颗按钮不给（不是坏了，是这条路还没有）。'));
  } else {
    acts.appendChild(button('替换 keybox', { variant: 'filled', icon: ICON.save, on: function () {
      const v = ta.value || '';
      /* 只拦"三家都必定不收"的形状（少了 <Key 块），判据比命令层宽；
         具体结构由 keybox_check.awk 按当前后端判，理由用 toast 原样报出来。 */
      if (v.indexOf('<Key') < 0) { toast('三家都要求至少一个 <Key algorithm="…"> 块，这段里一个也没有', true); return; }
      write('keybox-save', b64(v), '已替换 keybox');
    } }));
  }
  s.appendChild(acts);
  c.appendChild(s);
  return c;
}

/* ── 日志页 ───────────────────────────────────────────────────────── */
/* 只重画日志台（不动芯片/按钮/开关）。切级别档以前走 redraw() —— 整页重建，
   60 行日志（每行三个节点）重造一遍，还会把滚动位置与焦点一起丢掉。 */
let autoFn = function () {};
let applyThemeFn = function () {};
export function onApplyTheme(fn) { applyThemeFn = fn; }

/* base64 → 文本：预览差异是命令层 base64 出来的，atob 只给 Latin1，中文要过 TextDecoder */
function b64ToText(s) {
  const bin = atob(String(s || '').replace(/\s+/g, ''));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(u);
}

/* 写操作：统一走契约闸门，成功后重读。写进行中再点直接忽略——
   模块锁虽然能串行化，但界面会叠 toast、还可能双写。 */
let writeBusy = false;
function write(cmd, arg, note) {
  if (writeBusy) return Promise.resolve();
  writeBusy = true;
  return call(cmd, arg).then(function (r) {
    writeBusy = false;
    /* 命令层可以改口：写了 apply_note 就以它为准。OMK 的生效代价是算出来的
       （只动 [trust] 那四个补丁字段 = 整组热生效、不重启），
       界面这边写死一句"已保存"就会说错话。 */
    var kv = r.ok ? parseKV(r.text || '') : null;
    /* note 可以是函数：有些命令跑完才知道该说什么（同步就是），写死一句
       "已请求同步"会在它**已经做完**的当口说半截话。 */
    if (r.ok) {
      var msg = (kv && kv.apply_note) || (typeof note === 'function' ? note(kv) : note) || '已完成';
      toast(msg); dropEdits(cmd); reload();
    } else {
      /* 超时 ≠ 没写成：命令可能在守护进程那边跑完了，只是回调没回来。
         以前 failText 自己写着"已重新读取当前状态"，而这一句谁都没重读 ——
         屏幕上留的还是旧值。现在文案与动作对齐：这里真的重读一次。 */
      toast(failText(r) + (r.timeout ? '；正在重新读取当前状态' : ''), true);
      if (r.timeout) reload();
    }
  }, function (e) { writeBusy = false; toast(String((e && e.message) || e), true); });
}
let toastFn = function () {};
export function onToast(fn) { toastFn = fn; }
function toast(text, bad) { toastFn(text, !!bad); }
let reloadFn = function () {};
export function onReload(fn) { reloadFn = fn; }
function reload() { return reloadFn(); }
/* 重画当前页（切视图/改搜索词/换 profile 与主题都要立刻重排）。
   以前这六处直接写 `draw()` —— 那是个没 import 的自由变量，产物能跑只是 esbuild
   把三个模块摊进了同一个 IIFE 作用域；换打包器或撞名就当场 ReferenceError，
   而台架只驱动切页、点不到这些按钮，所以它一路绿。守这一类的是
   tools/module-scope-check.mjs。 */
let drawFn = function () {};
export function onDraw(fn) { drawFn = fn; }
function redraw() { drawFn(); }

/* 草稿：写入后的 reloadAll、切视图芯片、换 profile 都会整页重建，以前会把正在输入的
   内容一并抹掉：OMK 那一页有 config.toml 与 injector.toml 两份表单，存一份就把另一份
   正在粘的内容吃掉；keybox 页粘完整份 XML 再点一下 profile 芯片也一样没。
   做法：重建前把当前页上带 data-ek 的控件按 key 收进 S.edits（app.js 的 draw()
   调 captureEdits），重建时同名 key 回填（fieldKey），保存成功只清那一条命令的
   key（dropEdits），换页则整个作废（clearEdits）—— 草稿只在本页内活着，不会哪天
   回到这页突然冒出一周前输入的半截东西。 */
let editFocus = '';
export function fieldKey(el, key) {
  el.setAttribute('data-ek', key);
  const p = S.edits[key];
  if (p == null) return el;
  if (el.localName === 'md-switch') el.checked = (p === 'true'); else el.value = p;
  return el;
}
export function captureEdits(root) {
  if (!root || !root.querySelectorAll) return;
  const act = document.activeElement;
  root.querySelectorAll('[data-ek]').forEach(function (el) {
    const k = el.getAttribute('data-ek');
    S.edits[k] = el.localName === 'md-switch' ? String(!!el.checked) : String(el.value == null ? '' : el.value);
    if (el === act) editFocus = k;
  });
}
export function clearEdits() { S.edits = {}; editFocus = ''; }
export function dropEdits(cmd) {
  const pre = cmd + '|';
  Object.keys(S.edits).forEach(function (k) { if (k.indexOf(pre) === 0) delete S.edits[k]; });
}
/* 重建后把光标还给原来那一格（用户正在打字时被一次写入打断，不该掉回页首）。 */
export function restoreEditFocus(root) {
  const k = editFocus;
  if (!k || !root || !root.querySelector) { editFocus = ''; return; }
  const el = root.querySelector('[data-ek="' + k + '"]');
  editFocus = '';
  if (el && el.focus) { try { el.focus(); } catch (e) { } }
}

/* ── 页面层：只剩「后端配置」+ 目标名单 / keybox 两张二级页 ─────────────
   2026-12-03：主人要求删掉多余功能（"就仅保留后端配置"）。命令层的日志、
   属性伪装、体检、备份、更新都已整体删除，这里也不再留任何入口。
   主页 = 当前后端摘要 + 两个入口 + 这一家的可编辑项，一屏能回答
   "现在装的哪家、名单几条、keybox 有没有、这家能改什么"。 */

export const SUB_TITLES = { targets: '目标名单', keybox: 'keybox', config: '后端配置' };

const BACKEND_META = {
  tricky: { name: 'Tricky Store', icon: 'label', what: 'target.txt + keybox.xml' },
  teesim: { name: 'TEE Simulator', icon: 'verified', what: '多 profile · config.json' },
  omk: { name: 'OhMyKeymint', icon: 'extension', what: 'injector.toml + config.toml' },
};

function activeRow() {
  const rows = (S.backends && S.backends.rows) || [];
  return rows.filter(function (r) { return r.state === 'active'; })[0] || null;
}

/* 状态卡：照 Opticon 的 HeroCard 收成三行 —— 一行状态 + 一行是谁 + 一行路径。
   老版把眉题、大标题、版本 chip、能力串、目标文件全堆上来，一屏半都是这一张卡；
   能力串与版本在下面「这一家的配置」里本来就看得见，这里只回答"现在在跑吗、跑的谁"。 */
function backendCard() {
  const c = card('status');
  const bi = S.backendInfo;
  const id = bi.backend || '';
  const meta = BACKEND_META[id];
  const row = activeRow();
  const ver = (row && row.version && row.version !== '-') ? row.version : (bi.version || '');
  const n = bi_entries();
  const kb = bi.keybox_bytes;
  const bad = !!id && !!S.conflict;

  const top = h('div', 'st-top');
  top.appendChild(tile(id ? (bad ? 'warning' : 'check_circle') : 'help', id ? 'inv' : ''));
  const head = h('div', 'st-head');
  head.appendChild(h('h2', 'st-title', id ? (bad ? '互斥停写' : '运行中') : '未启用'));
  head.appendChild(h('p', 'st-sub', meta ? meta.name : '三家都没装/都被禁用'));
  top.appendChild(head);
  if (n) top.appendChild(h('span', 'st-chip', n + ' 条'));
  c.appendChild(top);

  if (bad) c.appendChild(h('p', 'st-note', '检测到多家后端同时启用 —— 模块的写入已经停掉，先只留一家再回本页重新读取。'));
  const tail = [];
  if (ver) tail.push('v' + ver);
  if (bi.target_file) tail.push(bi.target_file);
  if (tail.length) c.appendChild(h('p', 'st-path', tail.join('  ·  ')));
  else if (!id) c.appendChild(h('p', 'st-path', '装好并启用 Tricky Store / TEE Simulator / OhMyKeymint 其中一家，再回到本页重新读取。'));
  return c;
}

/* 两个入口是同一组的两行（Opticon 的分组行）：同一张卡、2px 缝、首末大圆角。
   分开成两张卡时中间那道 20px 空档会让"同一件事的两个入口"看着像两块不同的东西。 */
function entriesCard() {
  const l = h('md-list');
  l.classList.add('entry-group');
  const bi = S.backendInfo;
  const meta = BACKEND_META[bi.backend || ''];
  const n = bi_entries();
  const kb = bi.keybox_bytes;
  const it1 = item({ icon: 'group', headline: '目标名单', supporting: '当前生效 ' + (n || 0) + ' 条',
    arrow: true, interactive: true });
  it1.addEventListener('click', function () { openSubFn('targets'); });
  it1.classList.add('entry');
  l.appendChild(it1);
  const it2 = item({ icon: 'https', headline: '密钥箱 keybox',
    supporting: kb ? bytesLabel(Number(kb)) : '还没有 keybox',
    arrow: true, interactive: true });
  it2.addEventListener('click', function () { openSubFn('keybox'); });
  it2.classList.add('entry');
  l.appendChild(it2);
  /* 这一家的可编辑项不摊在主页上：主页只回答"在跑吗、谁是后端、名单与 keybox"，
     一屏之内像 Opticon 那样只有一张状态卡 + 一组入口，改配置再点进去。 */
  if (bi.backend) {
    const it3 = item({ icon: (meta && meta.icon) || 'tune', headline: '后端配置',
      supporting: meta ? meta.what : '这一家后端的可编辑项', arrow: true, interactive: true });
    it3.addEventListener('click', function () { openSubFn('config'); });
    it3.classList.add('entry');
    l.appendChild(it3);
  }
  return l;
}

function configArea() {
  const bi = S.backendInfo;
  const box = h('div', 'stack');
  if (bi.backend === 'teesim') { box.appendChild(teesimProfiles()); box.appendChild(teesimOverrides()); }
  if (bi.backend === 'tricky') { box.appendChild(trickyBlocks()); }
  if (bi.backend === 'omk') { box.appendChild(omkReload()); }
  return box;
}

export function renderMain() {
  const box = h('div', 'stack');
  box.appendChild(backendCard());
  if (S.backendInfo.backend) box.appendChild(entriesCard());
  else box.appendChild(h('p', 'read-err', '没有可用的后端：装好并启用 Tricky Store / TEE Simulator / OhMyKeymint 其中一家，再回到本页重新读取。'));
  return box;
}

export function renderSub(page) {
  const box = h('div', 'stack');
  if (page === 'targets') box.appendChild(listSection());
  if (page === 'keybox') box.appendChild(keyboxCard());
  if (page === 'config') {
    const meta = BACKEND_META[S.backendInfo.backend || ''];
    box.appendChild(h('p', 'sub-lead', meta ? (meta.name + ' 的可编辑项：改完点每一项自己的保存。') : '先装一家后端再回来。'));
    box.appendChild(configArea());
  }
  return box;
}
