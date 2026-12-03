#!/usr/bin/env node
'use strict';
/*
 * tests/ui-shape.js —— 界面源码（webui/src）的静态自检
 *
 * 2026-10-30 换版：这个套子原来叫 ui-next-shape.js，与守旧产物的 ui-shape.js /
 * ui-font.js 并存，为的是换版之前线上那一版不失去护栏。产物已经换成
 * webui/dist → module/webroot 这一条构建线，旧的两个套子与旧台架
 * （tools/ui-cdp-check.mjs）在同一个提交里退役，名字也归位。
 *
 * 这套里最值钱的是第 ② 组：**表单字段名必须被命令层的校验分支接受**。
 * 两边都是字符串，对不上时不是"少一个字段"，而是整单被 `*) echo 未知字段` 拒掉 ——
 * 用户点保存只看到一句"未知字段：xxx"，而这在运行时之前完全可以静态查出来。
 * 同类的还有：假数据的命令清单 = case 实际实现、KL_COMMANDS 声明 = 实现、
 * 界面读的 KV 键 ⊆ 命令层输出的键（后者在 tools/kv-shape-check.mjs）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = p => path.join(ROOT, p);
const read = p => fs.readFileSync(SRC(p), 'utf8');

const bridge = read('webui/src/bridge.js');
const screens = read('webui/src/screens.js');
const app = read('webui/src/app.js');
const css = read('webui/src/app.css');
const tpl = read('webui/src/index.html');
/* 命令层的源码现在分两份：webui.sh（读路径 + 分派）与 lib/write.sh（写命令的实现，
   按命令名懒加载）。这里要抽的是"命令层某条命令的实现"，所以按顺序拼成一份看 ——
   只读 webui.sh 的话，写命令的字段对账会集体报"抽不到 case 分支"（实现搬家≠判据变了）。
   webui.sh 放最前，`case "$CMD" in … esac` 的分派区抽取仍然命中它自己那一段。 */
const sh = read('module/webui.sh') + '\n'
  + fs.readdirSync(path.join(ROOT, 'module', 'lib')).filter(f => /\.sh$/.test(f)).sort()
      .map(f => read('module/lib/' + f)).join('\n');
const theme = fs.existsSync(SRC('webui/src/theme.js')) ? read('webui/src/theme.js') : '';

let fail = 0;
const chk = (name, ok, detail) => {
  if (ok) { console.log('  ok   ' + name + (detail ? '  — ' + detail : '')); }
  else { console.log('  ✗    ' + name + (detail ? '  → ' + detail : '')); fail = 1; }
};

/* ──  契约常量 ─────────────────────────────────────────────────── */
console.log('── 契约 ──');
const EXPECT_API = (bridge.match(/export const EXPECT_API *= *(\d+)/) || [])[1];
chk('EXPECT_API 读得到', !!EXPECT_API, 'api=' + EXPECT_API);
chk('EXPECT_API 与命令层一致',
  EXPECT_API === (sh.match(/^KL_API=(\d+)/m) || [])[1],
  '界面 ' + EXPECT_API + ' / 命令层 ' + (sh.match(/^KL_API=(\d+)/m) || [])[1]);
const writeCmds = ((bridge.match(/export const WRITE_CMDS = '((?:[^']|\n)+)'/) || [])[1] || '')
  .replace(/\\\n/g, ' ').replace(/\\/g, ' ').split(/\s+/).filter(Boolean);
chk('WRITE_CMDS 读得到', writeCmds.length > 5, writeCmds.length + ' 条');

/* ──  表单字段名 ↔ 命令层校验分支（本套的核心） ─────────────────── */
console.log('── 字段名与命令层对账 ──');
/* 命令层每个 save 函数接受的键：从 `case "$k" in ... esac` 里抓分支标签。
   函数体按"从函数名那行到第一个顶格 }"切 —— 不能用花括号计数：shell 源码里
   `${VAR%/*}`、`{ echo; return 1; }` 这类花括号到处都是，数到一半就切错，
   结果是"抽不到 case 分支"这种假失败。 */
function acceptedKeys(fnName) {
  const lines = sh.split('\n');
  const start = lines.findIndex(l => l.startsWith(fnName + '() {'));
  if (start < 0) return null;
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === '}') { end = i; break; }
  }
  if (end < 0) return null;
  const body = lines.slice(start, end).join('\n');
  // esac 在这个仓库里是缩进的，要求它顶格会永远匹配不上（假失败）
  const cm = body.match(/case "\$k" in([\s\S]*?)\n\s*esac/);
  if (!cm) return null;
  const keys = new Set();
  cm[1].split('\n').forEach(line => {
    const m = line.match(/^\s+([A-Za-z_][A-Za-z0-9_|]*)\)/);
    if (m) m[1].split('|').forEach(k => keys.add(k));
  });
  return keys;
}
/* screens.js 里的字段规格是 [key, 取值来源, 标签, 类型, …] 四元起步；
   只按 `\['xxx'` 抓会把 select 的选项对 ['patch','补丁'] 也当成字段名 ——
   那会报出"命令层不接受 patch"这种假失败。要求第四元是已知类型才算字段。 */
const TYPES = '(text|switch|select|seg)';
function specKeys(name) {
  const m = screens.match(new RegExp('const ' + name + ' = \\[([\\s\\S]*?)\\n\\];'));
  if (!m) return null;
  return [...m[1].matchAll(new RegExp("\\['([a-z_0-9]+)', '[a-z_0-9]+', '[^']+', '" + TYPES + "'", 'g'))].map(x => x[1]);
}
const PAIRS = [
  ['F_PROFILE + F_IDENTITY', ['F_PROFILE', 'F_IDENTITY'], 'cmd_teesim_save'],
  ['F_TRICKY', ['F_TRICKY'], 'cmd_tricky_save_patch'],
  ['F_OMK_CONFIG', ['F_OMK_CONFIG'], 'cmd_omk_save_config'],
  ['F_OMK_INJECTOR', ['F_OMK_INJECTOR'], 'cmd_omk_save_injector'],
];
for (const [label, specs, fn] of PAIRS) {
  const accept = acceptedKeys(fn);
  let keys = [];
  specs.forEach(s => { keys = keys.concat(specKeys(s) || []); });
  if (!accept) { chk(label + ' → ' + fn, false, '抽不到命令层的 case 分支（结构变了？）'); continue; }
  if (!keys.length) { chk(label + ' → ' + fn, false, '抽不到字段规格'); continue; }
  const bad = keys.filter(k => !accept.has(k));
  chk(label + ' 的 ' + keys.length + ' 个键都被 ' + fn + ' 接受', bad.length === 0, bad.join(' '));
}
/* 反向：命令层收、界面没有键 —— 不是错，但要看得见（完整度账） */
const teesimAccept = acceptedKeys('cmd_teesim_save') || new Set();
const dup = [...teesimAccept].filter(k => !(specKeys('F_PROFILE') || []).concat(specKeys('F_IDENTITY') || []).includes(k));
chk('TEESim 命令层没有界面却填不出的多余键', dup.length === 0, dup.join(' '));

/* ──  写命令都在清单里，且都进了 WRITE_CMDS ─────────────────────── */
console.log('── 写命令接线 ──');
const cmds = ((sh.match(/^KL_COMMANDS="([\s\S]*?)"$/m) || [])[1] || '').replace(/\\\n/g, ' ').split(/\s+/).filter(Boolean);
/* "界面会写哪些命令"不能只 grep `write('x'`：form(spec, fields, cmd, …) 交给 write()
   的是**变量**，19 条写命令里有一大半只从 form 的第三个参数进来；开关那一颗甚至用
   三元式在两条命令之间选。上一版这条因此对它们全盲 —— 把 'omk-save-config' 从
   WRITE_CMDS 里删掉，旧闸一声不响。
   做法：① 注释先剥掉（源码注释里就有 `write('…')` 这种形状）；② 每个 `write(` 调用点
   按引号/括号深度切出第一个实参，取里面所有命令名字面量（覆盖 `'x'` 与 `a ? 'y' : 'z'`）；
   ③ 找出"把变量交给 write()"的辅助函数（form 这一类），扫它们所有调用点的对应实参；
   ④ 落在辅助函数体内的那个转手点本身（write(cmd, …)）不算调用点。 */
const srcAll = (screens + '\n' + app + '\n' + theme)
  .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
function jsFnRange(src, name) {
  const start = src.search(new RegExp('^function ' + name + '\\(', 'm'));
  if (start < 0) return null;
  const end = src.indexOf('\n}', start);
  return end < 0 ? null : [start, end + 2];
}
function splitCallArgs(src, from) {          // from 指向左括号之后；返回顶层逗号切出的实参
  const args = []; let cur = '', depth = 0, q = '';
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '\\') { cur += c + (src[++i] || ''); continue; } if (c === q) q = ''; cur += c; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; cur += c; continue; }
    if ('([{'.includes(c)) depth++;
    else if (c === ')') { if (depth === 0) { args.push(cur); return { args: args, end: i }; } depth--; }
    else if (']}['.includes(c)) depth--;
    if (c === ',' && depth === 0) { args.push(cur); cur = ''; continue; }
    cur += c;
  }
  return { args: args, end: src.length };
}
/* 取实参里的命令名字面量。开关那一颗写的是
   `write(S.status.props_masking === 'on' ? 'props-off' : 'props-on', …)` ——
   条件里也带字符串（'on'），所以只认第一个 `?` 之后的那些，否则会把 'on' 当命令名。 */
const lits = s => {
  const t = String(s);
  const q = t.indexOf('?');
  return [...(q >= 0 ? t.slice(q) : t).matchAll(/'([a-z-]+)'/g)].map(m => m[1]);
};
/* 辅助函数：形参里某一个在函数体内被直接交给 write() 的第一个参数 */
const helpers = [];
for (const m of srcAll.matchAll(/^function ([A-Za-z0-9_]+)\(([^\n]*)\) \{/gm)) {
  if (m[1] === 'write') continue;
  const rg = jsFnRange(srcAll, m[1]);
  if (!rg) continue;
  const wm = srcAll.slice(rg[0], rg[1]).match(/\bwrite\(\s*([A-Za-z_$][\w$]*)\s*,/);
  if (!wm) continue;
  const idx = m[2].split(',').map(s => s.trim()).indexOf(wm[1]);
  if (idx >= 0) helpers.push({ name: m[1], argIndex: idx, range: rg });
}
const inHelperBody = i => helpers.some(h => i >= h.range[0] && i < h.range[1]);
const directWrite = []; const unresolved = [];
for (let m, re = /\bwrite\(/g; (m = re.exec(srcAll));) {
  if (/function\s*$/.test(srcAll.slice(Math.max(0, m.index - 10), m.index))) continue;
  const cut = splitCallArgs(srcAll, re.lastIndex); re.lastIndex = cut.end + 1;
  if (inHelperBody(m.index)) continue;                    // 转手点本身，不是调用点
  const got = lits(cut.args[0]);
  if (got.length) directWrite.push(...got);
  else unresolved.push('write#1=[' + String(cut.args[0]).trim().slice(0, 26) + ']');
}
const viaHelper = [];
helpers.forEach(function (w) {
  const re = new RegExp('\\b' + w.name + '\\(', 'g');
  let m;
  while ((m = re.exec(srcAll))) {
    if (/function\s*$/.test(srcAll.slice(Math.max(0, m.index - 10), m.index))) continue;
    const cut = splitCallArgs(srcAll, re.lastIndex);
    const arg = cut.args[w.argIndex] || ''; re.lastIndex = cut.end + 1;
    const got = lits(arg);
    if (got.length) viaHelper.push(...got);
    else unresolved.push(w.name + '#' + (w.argIndex + 1) + '=[' + String(arg).trim().slice(0, 26) + ']');
  }
});
chk('找到把命令名转手给 write() 的辅助函数', helpers.length >= 1,
  helpers.map(w => w.name + '#' + (w.argIndex + 1)).join(' ') + '，从调用点取到 ' + viaHelper.length + ' 条');
chk('每个调用点都取得到字面量命令名（取不到就等于没闸）',
  unresolved.length === 0 && viaHelper.length >= 5, unresolved.join(' ') || viaHelper.length + ' 处');
const used = directWrite.concat(viaHelper);
const unknown = [...new Set(used)].filter(c => !cmds.includes(c));
chk('界面调用的写命令都在命令层清单里', unknown.length === 0, unknown.join(' '));
const notGated = [...new Set(used)].filter(c => !writeCmds.includes(c));
chk('每个写命令都在 WRITE_CMDS 里（否则契约不符时停不住）', notGated.length === 0, notGated.join(' '));
/* 反向：WRITE_CMDS 里不许躺着界面根本不会调的命令 —— 那要么是死条目，
   要么是该出现的按钮没接上（两种都得看得见）。豁免必须写清是哪种：
   restore-app 是单条版命令，界面增删一律走批量版（restore-apps / remove-apps），
   它仍由命令层实现、由 tests/restore-app.sh 覆盖 —— 这里是"界面不直调"，不是死代码。 */
/* call('<写命令>') 也算界面在用：契约闸在 bridge.js 的 call() 里对 WRITE_CMDS 一视同仁
   （不符就拒），而少数写命令要**拿回结果**才能决定画什么 —— 安装成功才切「已装好」，
   write() 只负责提示与重画、不给结果。 */
const calledLiterals = [];
for (let m, re = /\bcall\(\s*'([a-z0-9-]+)'/g; (m = re.exec(srcAll));) calledLiterals.push(m[1]);
const EXEMPT_UNUSED = ['restore-app'];
const neverCalled = writeCmds.filter(c => !used.includes(c) && !calledLiterals.includes(c) && !EXEMPT_UNUSED.includes(c));
chk('WRITE_CMDS 没有界面用不到的条目', neverCalled.length === 0, neverCalled.join(' '));
console.log('       已豁免（命令层有、界面不直调）：'
  + writeCmds.filter(c => !used.includes(c) && EXEMPT_UNUSED.includes(c)).join(' '));
/* 读命令不许出现在 write() 里：它会被契约闸门误拦 */
const reads = ['status', 'env', 'targets', 'apps', 'log', 'props', 'contract', 'icons', 'target-meta',
  'backend-info', 'teesim-profiles', 'tee-status', 'tricky-patches', 'excluded', 'boot-hash', 'doctor', 'backups'];
const misRead = [...new Set(used)].filter(c => reads.includes(c));
chk('没有把读命令当写命令调', misRead.length === 0, misRead.join(' '));
console.log('       界面可达的写命令：直接 ' + new Set(directWrite).size + ' 条 + 经 form 转手 '
  + new Set(viaHelper).size + ' 条 = 去重 ' + new Set(used).size + ' 条');

/* ── ⑤ 假数与假承诺：三态、超时、草稿 ───────────────────────────── */
console.log('── 假数与假承诺 ──');
/* daemon_alive / props_masking / target_exists 都是三态：读不到 ≠ 0 ≠ 关。
   status 那一次读失败时，功能菜单以前打的是「undefined 个进程」，而红态判据
   `=== '0'` 不成立，于是同一屏上"undefined"还配着绿色 ok。 */
const rawDaemon = (screens.match(/daemon_alive/g) || []).length;
chk('daemon_alive 只在 bridge 的三态 helper 里出现', rawDaemon === 0,
  '界面里还有 ' + rawDaemon + ' 处直接拼 daemon_alive');
/* 运行状态的说法只许走 helper。2026-11-04「自动同步」那一页并进名单页之后，菜单摘要
   不再打进程数（换成「待加入 N」），所以下限从 2 收到 1 —— 收的是**数量**，不是判据：
   界面里任何一处自己拼 daemon_alive 仍然当场红（上面那条 chk 管的就是这个）。 */
chk('运行状态走 daemonLabel/daemonDown，不许界面自己拼字段',
  (screens.match(/daemonLabel\(st\)/g) || []).length >= 1
  && (screens.match(/daemonDown\(st\)/g) || []).length >= 1,
  'daemonLabel ' + (screens.match(/daemonLabel\(st\)/g) || []).length
  + ' 处 · daemonDown ' + (screens.match(/daemonDown\(st\)/g) || []).length + ' 处');
chk('属性开关读不到时不猜方向（不许用裸两态判据，切换键随未知收起）',
  !/props_masking === 'on' \?/.test(screens) && screens.includes('maskKnown(')
  && screens.includes('if (maskKnown(S.status))') && screens.includes('propsMaskLabel(st)'), '');
/* 超时 ≠ 没写成：以前 failText 自己写"已重新读取当前状态"，而失败分支没人重读。 */
chk('failText 不再承诺它管不到的事', !bridge.includes('已重新读取当前状态'), '');
chk('超时的确重读（write 的失败分支里真调 reload）',
  screens.includes('if (r.timeout) reload();'), '');
/* 草稿：整页重建不该吃掉正在输入的内容（OMK 两份 toml 表单 / keybox 粘完整份再点芯片）。 */
const draftUse = { captureEdits: app, clearEdits: app, restoreEditFocus: app, dropEdits: screens, fieldKey: screens };
Object.keys(draftUse).forEach(function (fn) {
  chk('草稿机制的 ' + fn + ' 定义了、也在被调',
    screens.includes('function ' + fn) && draftUse[fn].includes(fn + '('), '');
});
chk('同页重建前 capture、换页时作废、重建后还光标',
  app.includes('if (changed) clearEdits(); else captureEdits(prev);')
  && app.includes('restoreEditFocus(page)'), '');
/* 读命令分派不会替命令探测后端：凡是要用 KL_DIR/TARGET_FILE 的读命令，
   函数体里必须自己 detect_backend —— 漏了的表现是"命令成功、输出空行"，
   demo 台架永远看不见（doctor 与 backups 都栽过）。 */
const shFnBody = function (name) {
  const i = sh.indexOf(name + '() {');
  if (i < 0) return '';
  const j = sh.indexOf('\n}', i);
  return j < 0 ? '' : sh.slice(i, j);
};
chk('用到 KL_DIR 的读命令自己探测后端',
  shFnBody('cmd_backups').indexOf('detect_backend') >= 0
  && shFnBody('cmd_doctor').indexOf('detect_backend') >= 0,
  'backups=' + (shFnBody('cmd_backups').indexOf('detect_backend') >= 0)
  + ' doctor=' + (shFnBody('cmd_doctor').indexOf('detect_backend') >= 0));
chk('备份卡：两段式确认、只认映射表里的名字、回滚走 write 闸门',
  screens.includes("section('备份与回滚'") && screens.includes("armed === name ? '再点确认' : '回滚'")
  && screens.includes("write('backup-restore', name") && screens.includes("setTimeout(function () { armed = ''; paint(); }, 4000)"), '');
chk('体检块：只读命令、skip 不涂绿、非 ok 行带下一步',
  /* 判据跟着落点搬家：体检不再是单独一张卡（没有 section('体检') 了），
     改成钉"英雄卡里挂了 doctorBlock（并把统计那一格交给它同步）+ 第四格是结论"。 */
  screens.includes('doctorBlock(doctorCell)') && screens.includes("['体检', ds[0], ds[1]]")
  && screens.includes('loadDoctor()')
  && screens.includes("st === 'bad' ? 'bad' : st === 'warn' ? 'warn' : st === 'ok' ? 'ok' : ''")
  && screens.includes("' · 下一步：'"), '');
/* 长列表的收起（主人："像这种长列表可以做个收起按钮"）：一处机制，三处用。
   属性页那颗以前是手写的 toggle —— 迁过来以后不许再留旧写法，两处各写一套就会
   一处保滚动、一处不保。 */
chk('长列表的收起只有一颗机制：foldButton 三处用（属性对照 / 体检结果 / 名单列表）',
  (screens.match(/foldButton\('/g) || []).length >= 3
  && ['propsOpen', 'doctorOpen', 'listOpen'].every(function (k) { return screens.includes("'" + k + "'"); })
  && !/S\.propsOpen = !S\.propsOpen/.test(screens),
  'foldButton ' + (screens.match(/foldButton\(/g) || []).length + ' 处');
chk('日志关键字按显示文本匹配，且只重画日志台',
  screens.includes('S.logQuery = String(qTf.value') && screens.includes('stripEmoji(l).toLowerCase().indexOf(q)')
  && screens.includes("q ? '没有匹配「'"), '');
chk('日志切级别只重画日志台，不整页重建',
  screens.includes('function paintLogRows(console_)')
  && (screens.match(/paintLogRows\(console_\);/g) || []).length >= 3
  && !/S\.logFilter = v\[0\]; redraw\(\);/.test(screens), '');
/* 时间戳三态：读不到 ≠ 0。以前 status 读失败时「上次写入」印的是"从未"。 */
chk('timeLabel 分得开"读不到"与"从未"',
  /if \(epoch == null \|\| epoch === ''\) return '读不到';/.test(bridge)
  && bridge.includes("if (!e) return '从未';"), '');
/* 「新按包段」必须是用户输入的包名，不许自己编一个默认值。 */
chk('新按包段走输入框 + 包名校验，不再落到 com.example',
  !srcAll.includes('com.example') && screens.includes("tricky-save-patch|newscope")
  && screens.includes('/^[A-Za-z0-9._]+$/'), '');
chk('S 里没有只读不写的 newPkg', !bridge.includes('newPkg'), '');
/* 图标取失败要能重试：同一屏内不重问，但重新进入会再试一次。 */
chk('图标失败有重试入口（失败表在重新进入时清空）',
  screens.includes('iconFailed = {};') && screens.includes('iconsSettled(')
  && screens.includes('!iconFailed[bases[i]]'), '');
chk('保存成功只清那一条命令的草稿', screens.includes('dropEdits(cmd)'), '');
/* 表单基准必须是服务端值：草稿一旦被当基准，用户改的东西会被判成"没有改动"。 */
chk('变更判定拿服务端值当基准，不是回填后的显示值',
  screens.includes("init: String(cur) === 'true' ? 'true' : 'false'")
  && !screens.includes("init: sw.checked ? 'true' : 'false'"), '');

/* ── ④ KV_REQUIRED 不许给 TSV 命令编键 ───────────────────────────── */
console.log('── 形状校验 ──');
const kvBlock = (bridge.match(/export const KV_REQUIRED = \{([\s\S]*?)\n\};/) || [])[1] || '';
const kvEntries = [...kvBlock.matchAll(/'?([a-z-]+)'?:\s*'([^']*)'/g)].map(m => [m[1], m[2].trim()]);
chk('KV_REQUIRED 读得到', kvEntries.length > 5, kvEntries.length + ' 条');
const TSV = ['props', 'targets', 'apps', 'icons', 'log', 'teesim-profiles', 'tricky-patches', 'excluded'];
const tsvWrong = kvEntries.filter(([k, v]) => TSV.includes(k) && v !== '');
chk('TSV 输出的命令没有被编造 required 键', tsvWrong.length === 0,
  tsvWrong.map(x => x[0] + '=' + x[1]).join(' '));
/* 每个声明了键的命令，命令层真的要 kv 出那个键 */
kvEntries.forEach(([k, v]) => {
  if (!v) return;
  const fn = 'cmd_' + k.replace(/-/g, '_');
  if (sh.indexOf(fn + '() {') < 0) return;   // 组合键或无独立函数，跳过
  v.split(/\s+/).forEach(key => {
    // 命令层也写 `kv present 0` 这种字面值，所以值那一格允许 " $ 或数字
    if (!new RegExp('kv ' + key + ' ["$0-9]').test(sh)) {
      console.log('  ✗    ' + k + ' 声明要 ' + key + '，命令层没 kv 它'); fail = 1;
    }
  });
});
console.log('  ok   声明的 required 键命令层都会输出（逐条查过）');

/* ── ⑤ 层级与四个目的地：主页 / 功能 / 日志 / 设置（功能页带二级菜单）── */
console.log('── 层级 ──');
const pages = [...app.matchAll(/\{ id: '([a-z]+)', label: '([^']+)', icon: ICON\.([a-z]+)/g)];
chk('四个目的地', pages.length === 4, pages.map(p => p[2]).join('/'));
chk('次序是主页/功能/日志/设置', ['主页', '功能', '日志', '设置'].join('/') === pages.map(p => p[2]).join('/'));
chk('落地页是主页（打开先回答"在不在跑"）', pages[0] && pages[0][1] === 'home' && pages[0][2] === '主页',
  pages[0] && pages[0][1] + '=' + pages[0][2]);
/* 判据切的是"函数体"，而函数体靠相邻次序切出来 —— render* 一旦被打散，
   切片就会拿到空串，下面的断言全部假绿。所以先钉相邻性本身。 */
const RN = ['renderHome', 'renderFunc', 'renderFuncSub', 'renderSettings'];
const RI = RN.map(n => screens.indexOf('export function ' + n));
chk('四个页渲染函数都在，且按 主页→功能→二级→设置 相邻（切片前提）',
  RI.every(i => i >= 0) && RI[0] < RI[1] && RI[1] < RI[2] && RI[2] < RI[3], RI.join('/'));
const endSet = screens.indexOf('const BACKENDS', RI[3] < 0 ? 0 : RI[3]);
const homeBody = RI[0] >= 0 ? screens.slice(RI[0], RI[1]) : '';
const funcBody = RI[1] >= 0 ? screens.slice(RI[1], RI[2]) : '';
const subBody = RI[2] >= 0 ? screens.slice(RI[2], RI[3]) : '';
const setBody = RI[3] >= 0 && endSet > RI[3] ? screens.slice(RI[3], endSet) : '';
chk('四段函数体都切得到（切片没落空）',
  homeBody.length > 60 && funcBody.length > 60 && subBody.length > 60 && setBody.length > 60,
  [homeBody.length, funcBody.length, subBody.length, setBody.length].join('/'));
/* 体检的落点，2026-11-04 一天内动过两次：先在设置页 → 挪成主页单独一张卡 →
   主人"体检可以直接放在主页的大卡片上"，于是并进英雄卡（statusStrip 里挂 doctorBlock，
   第四格统计就是结论）。这里钉三件事：并进了英雄卡、单独的 doctorCard 真的没了、
   设置页也没偷偷把两张卡搬回去。注释一律剥掉再判 —— 说明文字里正好写着这些名字。 */
const screensCode = screens.replace(/\/\*[\s\S]*?\*\//g, ' ');
chk('体检并进主页英雄卡（不再是一张单独的卡），设置页不挂体检/备份',
  /c\.appendChild\(doctorBlock\(doctorCell\)\)/.test(screensCode) && !/doctorCard/.test(screensCode)
  && /'体检', ds\[0\], ds\[1\]/.test(screensCode)
  && !/doctorCard\(\)|backupCard\(\)/.test(setBody.replace(/\/\*[\s\S]*?\*\//g, ' ')),
  'doctorBlock ' + (screensCode.match(/doctorBlock\(\)/g) || []).length
  + ' 处 · doctorCard ' + (screensCode.match(/doctorCard/g) || []).length + ' 处');
/* 更新卡：下载完必须**直接给「安装」**（主人的原话"下载应直接有安装按钮，最好像 ksu 那样"），
   装那一颗走 update-install（递给管理器，不是自己解压）；发布说明画在卡里、默认收起。
   这条钉的是"接上了没有"，行为由台架那五条驱动（verify.mjs）。 */
chk('更新卡：下载后给「安装」、安装走 update-install、更新日志有折叠',
  /call\('update-install'\)/.test(screensCode) && /'安装'/.test(screensCode)
  && /foldButton\('updateOpen'/.test(screensCode) && /mdLite\(/.test(screensCode),
  'update-install ' + (screensCode.match(/update-install/g) || []).length
  + ' 处 · updateOpen ' + (screensCode.match(/updateOpen/g) || []).length + ' 处');
/* 2026-10-30 用户定稿：功能页 = 一张菜单集成所有功能，长列表默认收进二级 ——
   菜单页本身必须轻（落地即用），列表与表单点进去才画。 */
/* FUNC_PAGES 声明在 renderFunc 之前、落在 homeBody 切片里 —— 所以注册表查 screens；
   负面断言（"菜单页不画长列表"）要用**剥掉注释**的函数体：下一段的说明注释里
   就写着 listSection，注释不算代码。 */
const funcCode = funcBody.replace(/\/\*[\s\S]*?\*\//g, ' ');
chk('功能页是菜单：四项入口各带状态摘要（「自动同步」已并进名单页），行尾是箭头不是内容',
  /export const FUNC_PAGES = \{/.test(screens)
  && ['targets', 'config', 'keybox', 'props'].every(k => new RegExp(k + ": '[^']+'").test(screens))
  /* 反向那一半也要钉住：sync 那一页是被**搬走**的，不是改名 —— 深链 #/func/sync
     会落回菜单，路由表里不许再留这个键。 */
  && !/'sync':/.test(screens)
  && /nav-ic/.test(funcCode) && /openSubFn\(/.test(funcCode));
chk('菜单页不画长列表（listSection 与表单卡都不在菜单函数里）',
  !/listSection|teesimProfiles|teesimOverrides|trickyBlocks|omkReload|keyboxCard|propsCards|autoSyncCard/.test(funcCode));
chk('二级页按 FUNC_PAGES 分发四个功能面；同步名单挂名单页、备份回滚挂后端配置页',
  /'targets'\) \{ box\.appendChild\(listSection\(\)\); box\.appendChild\(autoSyncCard\(\)\); \}/.test(subBody)
  && /box\.appendChild\(backupCard\(\)\)/.test(subBody)
  && !/'sync'\)/.test(subBody)
  && /'keybox'\) box\.appendChild\(keyboxCard\(\)\)/.test(subBody)
  && /'props'\) box\.appendChild\(propsCards\(\)\)/.test(subBody)
  && /teesimProfiles\(\)/.test(subBody) && /trickyBlocks\(\)/.test(subBody) && /omkReload\(\)/.test(subBody));
chk('二级走 pushState + popstate，返回箭头是顶栏 leading 槽',
  /history\.pushState\(null, '', '#\/func\/' \+ sub\)/.test(app)
  && /addEventListener\('popstate'/.test(app)
  && /slot', 'leading'/.test(app) && /history\.back\(\)/.test(app));
chk('菜单行点击经注册回调进 app（screens 不反向 import app）',
  /export function onOpenSub\(/.test(screens) && /onOpenSub\(openSub\)/.test(app));
/* "本模块附加"的定位说明住在注释里，不上屏 —— 用户原话：没必要这么强调。
   剥掉注释再查：注释里说的不算，画到屏上的字符串才算。 */
chk('界面文字不再强调"本模块附加"', !/本模块附加/.test(screens.replace(/\/\*[\s\S]*?\*\//g, ' ')));
chk('三家互斥矩阵与状态条在主页',
  /box\.appendChild\(backendMatrix\(\)\)/.test(homeBody) && /box\.appendChild\(statusStrip\(\)\)/.test(homeBody));
chk('主页不推迟挂载（落地页晚一帧就是"先空一下"）', !/setTimeout/.test(homeBody));
chk('主页只有状态两卡，不带功能',
  !/autoSyncCard|listSection|keyboxCard|propsCards|renderTheme|selfCheck/.test(homeBody.replace(/\/\*[\s\S]*?\*\//g, ' ')));
chk('名单不再是一个目的地，也不在菜单页上',
  !pages.some(p => p[1] === 'targets') && !/listSection/.test(funcCode));
chk('keybox 在二级页里，不在主页与设置',
  /appendChild\(keyboxCard\(\)\)/.test(subBody)
  && !/keyboxCard/.test(homeBody) && !/keyboxCard/.test(setBody) && !/keyboxCard/.test(funcBody));
/* 伪装/Verified Boot 是改设备状态的功能 → 功能页的二级；设置只留界面自己的事。 */
chk('伪装在功能页的二级里，设置格不再有它',
  /'props'\) box\.appendChild\(propsCards\(\)\)/.test(subBody)
  && /function propsCards\(\)/.test(screens) && !/propsCards/.test(setBody));
chk('外观与界面自检在设置格，不在别处',
  /renderTheme\(\)/.test(setBody) && /selfCheck\(\)/.test(setBody)
  && !/renderTheme/.test(homeBody) && !/selfCheck/.test(subBody) && !/selfCheck/.test(homeBody));
/* 推迟一帧挂载会让页面进场后再长高约 400px（实测 243 → 641）—— 与长页缩放同类。
   自检只有五行本地数据，同帧画完。 */
chk('设置页外观与自检同帧画完（不推迟挂载）',
  /box\.appendChild\(selfCheck\(\)\)/.test(setBody) && !/setTimeout/.test(setBody));
/* p[1] 是 id、p[2] 是 label（正则的三个捕获组按 id/label/icon 排）—— 拿 label 去比
   id 的话这条永远红，而"永远红的断言"和"没有断言"等价。 */
chk('日志仍是第三格', pages.findIndex(p => p[1] === 'log') === 2);
/* 每格取数：主页与功能菜单都只问状态与后端（长列表的数据进二级才问） */
chk('主页与功能菜单取数不含 lists/props',
  /id: 'home'[^}]*need: \[[^\]]*'base'[^\]]*'backend'/.test(app)
  && /id: 'func'[^}]*need: \[[^\]]*'base'[^\]]*'backend'/.test(app)
  && !/id: 'func'[^}]*need: \[[^\]]*'lists'/.test(app));
chk('二级页取数按需：名单要 lists、伪装要 props',
  /sub === 'props'[^}]*'props'/.test(app.replace(/\n/g, ' '))
  && /sub === 'targets'[^}]*'lists', 'excluded'/.test(app.replace(/\n/g, ' ')));
/* 属性对照读不到时，那一屏的标题不能说"全部一致"。以前 loadProps 把失败吞成
   空数组，ensure 照样记"已加载"，于是 props 命令超时的那一次画的是
   「系统属性 · 全部一致」+ 零行 —— 把"我不知道"画成"没问题"，是这套界面
   最不该出现的一类假状态（名单/日志/tee_status 早就各自有错误位了）。 */
chk('属性对照读不到时报"读不到"，不报"全部一致"',
  /S\.propsErr = !r\.ok/.test(bridge) && /S\.props = \[\]; S\.propsErr = true/.test(bridge)
  && /S\.propsErr \? '读不到'/.test(screens)
  && /if \(S\.propsErr\) s1\.appendChild\(h\('p', 'read-err'/.test(screens));
chk('路由表把四格都接上了',
  /home: renderHome/.test(app) && /func: renderFunc/.test(app) && /settings: renderSettings/.test(app));
chk('落地页与 hash 兜底都指回主页',
  /: 'home'/.test(app) && !/show\('backend'\)/.test(app));
/* screens.js 里那六处重画以前写的是没 import 的 `draw()` —— esbuild 摊平作用域才
   侥幸能跑。这条钉住"注册回调"这一形态，别再退回自由变量（module-scope-check 守全类）。 */
chk('重画走注册的回调，不写跨模块自由变量',
  /export function onDraw\(/.test(screens) && /onDraw\(draw\)/.test(app)
  /* 判"裸 draw()"：`redraw();` 里就含着 `draw();`，所以要求前面不是字母 ——
     不然这条断言会在自己人身上假红。 */
  && !/(?:^|[^A-Za-z])draw\(\);/.test(screens) && /function redraw\(\)/.test(screens));
/* 首进等数据：先画占位卡，数据到齐后整页画一次。名单还要额外等图标预取。 */
chk('目标名单首次进入先预取应用名/图标再画（无首帧闪动）',
  /export function targetsPending\(/.test(screens)
  && /export function prefetchListIcons\(/.test(screens)
  && /prefetchListIcons\(\)\.then\(function \(didIcons\) \{/.test(app)
  && /setPagePending\(!subReady\(sub\)\)/.test(app)
  && /export function renderPending\(/.test(screens));
/* 缓存命中时 openSub 已经画过一帧；ensure 全命中缓存就不许再整页重建一次
   （配置页 4 倍限速下 358ms 里有一半是这次重复构建）。 */
chk('缓存命中不重画当前页（没有新数据就跳过第二次构建）',
  /if \(res\.some\(Boolean\) \|\| pagePending\) finishLoad\(key\);/.test(app)
  && /if \(force \|\| wasPending \|\| did\) finishLoad\(key\);/.test(app)
  && /if \(force \|\| wasPending \|\| did \|\| didIcons\) finishLoad\(key\);/.test(app)
  && /return prefetchListIcons\(\)\.then\(function \(didIcons\)/.test(app)
  && /loadSub\(S\.sub, true\)/.test(app));
/* 配置/属性/名单这类重页面：首进先让骨架屏上屏、延后两帧构建；
   离开时把整页 DOM 存起来，再次进入直接贴回，不再重建。 */
chk('重页面首进先骨架后构建，重复进入直接贴回缓存',
  /const CACHE_SUBS = \{ targets: 1, props: 1, config: 1, keybox: 1 \}/.test(app)
  && /const HEAVY_SUBS = \{ targets: 1, props: 1, config: 1 \}/.test(app)
  && /function stashPage\(\)/.test(app)
  && /pageCache\['func\/' \+ S\.sub\] = \{ el: pg, sig: cacheSig\(S\.sub\) \}/.test(app)
  && /const cached = \(S\.tab === 'func' && S\.sub && changed && !pagePending\) \? cachedPage\(S\.sub\) : null/.test(app)
  && /delete pageCache\['func\/' \+ S\.sub\]/.test(app)
  && /afterPaint\(function \(\) \{ if \(S\.tab === 'func' && S\.sub === sub\) loadSub\(sub\); \}\)/.test(app)
  && /if \(S\.sub === 'targets'\) swapIcons\(\)/.test(app)
  && /Object\.keys\(pageCache\)\.forEach\(function \(k\) \{ delete pageCache\[k\]; \}\)/.test(app));
/* 等待期间不是一小张转圈卡：骨架屏填满首屏、和真实内容同构，数据到齐整页替换。 */
chk('首进是过渡骨架页（名单/日志/表单各有形状）',
  /skRows\(7\)/.test(screens) && /skConsole\(\)/.test(screens)
  && /renderPending\(pendingText\(\), pendingKind\(\)\)/.test(app)
  && /renderPending\('正在读取日志…', 'console'\)/.test(app)
  && /\.sk-search\{/.test(css) && /\.sk-console\{/.test(css)
  && /\.sk-row\{[^}]*background:var\(--md-sys-color-surface-container\)/.test(css));
/* 慢页面回来得晚时，不能把用户已经切过去的新页面占位一起撤掉。 */
chk('取数只清自己那一页的占位（按页 key 归属）',
  /let pendingKey = '';/.test(app)
  && /pendingKey = on \? S\.tab \+ '\/' \+ S\.sub : '';/.test(app)
  && /if \(pendingKey === key\) \{ pagePending = false; pendingKey = ''; \}/.test(app)
  && /const key = 'func\/' \+ sub;/.test(app));
chk('切页后不被旧页面的取数结果重画（不打断输入）',
  /if \(key !== S\.tab \+ '\/' \+ S\.sub\) return;/.test(app));
/* 属性 / 后端配置 / keybox 的数据也是异步的：首帧不能拿空数组画成
   "全部一致" / "读不到 profile"。进页前先看 ensure 做过没有，没做过就挂占位。 */
chk('其余二级页首进也等数据再画（不先画"读不到/全部一致"）',
  /if \(sub === 'props'\) return !!S\.loaded\.props;/.test(app)
  && /b === 'teesim' \? S\.loaded\.teesim : b === 'tricky' \? S\.loaded\.tricky : S\.loaded\.backend/.test(app)
  && /if \(sub === 'keybox'\) return !!S\.loaded\.backend;/.test(app)
  && /return pagePending \? renderPending\(pendingText\(\), pendingKind\(\)\) : renderFuncSub\(sub\)/.test(app));
chk('加载态覆盖日志，文案说清在等什么',
  /if \(p === 'log'\) setPagePending\(!S\.loaded\.log && !S\.log\.length\)/.test(app)
  && /if \(S\.tab === 'log' && pagePending\)/.test(app)
  && /targets: '正在加载应用名与图标…'/.test(app)
  && /props: '正在读取属性对照…'/.test(app)
  && /config: '正在读取后端配置…'/.test(app)
  && /keybox: '正在读取 keybox…'/.test(app));
/* Tricky 的「自动 →」判定读 tee_status；名单页不取它就会首进"未探测"、
   逛过一次后端配置再回来才正确 —— 典型的"一进二进不一样"。 */
chk('Tricky 名单与 tee_status 一起取（自动→首进就判定）',
  /teestatus: loadTeeStatus/.test(bridge)
  && /if \(S\.backendInfo\.backend === 'tricky'\) need\.push\('teestatus'\)/.test(app)
  && /S\.backendInfo\.backend === 'tricky' && !S\.loaded\.teestatus/.test(screens));
/* 启动并行取数：契约一到先画壳，status/env/backend 在后台 join；主页/菜单没数据
   时是骨架，不会空着或先画假值。 */
chk('启动并行取基础状态/后端信息，契约一到先画壳',
  /const statusP = ensure\('status'\)/.test(app)
  && /const envP = ensure\('env'\)/.test(app)
  && /ensure\('backend'\)\.then\(function \(\) \{\}, function \(\) \{\}\);/.test(app)
  && /contractP\.then\(drawShell/.test(app)
  && /show\(start\)/.test(app)
  && /envSafe/.test(app));
chk('主页/功能菜单数据没到先画骨架',
  /if \(S\.tab === 'home' && pagePending\)/.test(app)
  && /renderPending\(pendingText\(\), 'home'\)/.test(app)
  && /else if \(S\.tab === 'func' && pagePending\)/.test(app)
  && /p === 'home' \|\| p === 'func'/.test(app)
  && /\.sk-hero\{/.test(css)
  && /'home'\) return '正在读取设备状态…'/.test(app));
/* 写完名单/属性/配置后必须重取当前二级页，否则屏上停在旧值。 */
chk('写后 reloadAll 重取当前二级页',
  /return S\.sub \? loadSub\(S\.sub, true\) : load\(S\.tab\)/.test(app));
/* 名单增删会改 backend-info 的 target_entries：写后刷新也要重取它，
   否则主页/菜单的"生效 N 条"停在旧数。 */
chk('写后 reloadAll 也重取 backend-info（条数不落后）',
  /function reloadAll\(\) \{[\s\S]*?ensure\('backend'\)[\s\S]*?S\.sub \? loadSub/.test(app));
/* ensure 命中缓存时不会再 fork：日志自动刷新要直接 loadLog()。 */
chk('日志自动刷新真的重读（不是命中 ensure 缓存）',
  /loadLog\(\)\.then\(function \(\) \{ if \(S\.tab === 'log'\) draw\(\); \}/.test(app)
  && !/ensure\('log'\)\.then\(draw\)/.test(app));
chk('功能菜单不把未读取的属性对照报成 0 项',
  /S\.props\.length \? ' · ' \+ S\.props\.length \+ ' 项对照'/.test(screens));

/* ── ⑥ 三家语法差异有单一出处 ───────────────────────────────────── */
console.log('── 语法分叉 ──');
['tricky', 'teesim', 'omk'].forEach(b => {
  const m = screens.match(new RegExp(b + ': \\{ label: \'([^\']+)\''));
  chk('SYNTAX.' + b + ' 有写法说明', !!m, m && m[1]);
});
/* 判据别写成自相矛盾的样子（上一版要求 screens 里既没有 `uid: true` 又有它，
   恒假 —— 一条永远不会绿的断言和一条永远不会响的闸门一样没用）。 */
chk('uid: 只有 TEESim 认',
  /teesim: \{[^}]*uid: true/.test(screens)
  && /tricky: \{[^}]*uid: false/.test(screens)
  && /omk: \{[^}]*uid: false/.test(screens));
chk('证书模式后缀只有 Tricky 有', /tricky: \{[^}]*modes: true/.test(screens) && /omk: \{[^}]*modes: false/.test(screens));

/* ── ⑦ 桥接与安全底线 ───────────────────────────────────────────── */
console.log('── 底线 ──');
chk('桥接候选表在（连不上要能自证扫了什么）', /BRIDGE_CANDIDATES = \[[^\]]*bridge/.test(bridge));
/* 深浅两半都不能少：MD3E 的暗色盘挂在 [data-theme=dark] 上，只设 color-scheme
   界面一个颜色都不翻（2026-10-30 上机就是这个症状）；而 boot 时 env 还没回来，
   sys_dark 那时是 undefined，env 落地后必须重涂一遍，否则永远停在首次判断。 */
chk('深浅翻的是 data-theme，且 env 落地后重涂（boot 与 reloadAll 各一次）',
  /setAttribute\('data-theme', want \? 'dark' : 'light'\)/.test(app)
  && (app.match(/applyTheme\(\);/g) || []).length >= 2);
/* 安全区：管理器把 insets 注入成自定义属性 --safe-area-inset-*（dex 里挖出来的
   生成格式），这个 WebView 里 env() 恒 0 —— 只读 env 顶栏就伸不进状态栏。 */
chk('安全区读注入值与 env 的较大者',
  /--inset-top: max\(var\(--safe-area-inset-top/.test(css)
  && /--inset-bottom: max\(var\(--safe-area-inset-bottom/.test(css));
/* 管理器注入的 insets 在本机实测可能是 0 —— 22px 的标题行会正好钻进状态栏底下
   （"头被砍一半"）。命令层从 dumpsys 量真实高度换成 dp，界面落 `--statusbar-fallback`，
   --inset-top 取三者较大者。*/
chk('状态栏兜底接上了（命令层量 dp → 界面落 --statusbar-fallback）',
  /sys_statusbar_dp/.test(sh) && /--statusbar-fallback/.test(css) && /applyInsets\(\)/.test(app));
/* 顶/底栏组件把颜色画在 shadow 的 .bar 上、宿主透明，而让位 padding 加在宿主上
   —— 宿主不涂底色，padding 那条就是透明带（上机"状态栏缺一块"的另一半）。 */
chk('顶栏让位在外层包壳上，组件保持原生 64px',
  /#barwrap\{[^}]*padding-top:var\(--inset-top\)[^}]*background:var\(--md-sys-color-surface\)/.test(css)
  && !/md-top-app-bar\{[^}]*padding-top/.test(css)
  && /<div id="barwrap"><md-top-app-bar id="bar"/.test(tpl));
chk('底栏是悬浮药丸（不贴边 + 不透明 + 阴影）',
  /<nav id="nav" class="bottom-nav"/.test(tpl)
  && /\.bottom-nav\{[^}]*position:fixed/.test(css)
  && /\.bottom-nav\{[^}]*width:fit-content/.test(css)
  && /\.bottom-nav\{[^}]*justify-content:center[^}]*gap:4px/.test(css)
  && /\.bottom-nav\{[^}]*border-radius:999px/.test(css)
  && /\.bottom-nav\{[^}]*bottom:calc\(var\(--inset-bottom\) \+ 24px\)/.test(css)
  /* 2026-11-04 主人点名"底栏我不要透明的"：这里**反向**钉住 —— 底色必须是实色 token，
     不许再掺 transparent，也不许再挂 backdrop-filter（不透明底上它只剩 GPU 开销）。 */
  && /\.bottom-nav\{[^}]*background:var\(--navigation-container/.test(css)
  && !/\.bottom-nav\{[^}]*background:color-mix/.test(css)
  && !/\.bottom-nav\{[^}]*backdrop-filter/.test(css)
  && /\.bottom-nav\{[^}]*box-shadow:/.test(css));
/* 四格统计必须同一行：版本号一长就把「体检」挤到第二行 —— 这是截图看出来的
   （夹具里那串 v2.2.19.5-yuzu）。钉法：flex 不许 wrap、每格 min-width:0、长值格内换行。 */
chk('主页统计四格同一行（长值在格内换行，不把第四格挤下去）',
  /.hero-stats{[^}]*display:flex/.test(css) && !/.hero-stats{[^}]*flex-wrap:wrap/.test(css)
  && /.hero-stat{[^}]*min-width:0/.test(css) && /.hero-v{[^}]*overflow-wrap:anywhere/.test(css));
chk('长页下滑时药丸收缩消失、上滑/回顶回来',
  /\.bottom-nav\.nav-hidden\{[^}]*translateY/.test(css)
  && /nav\.classList\.toggle\('nav-hidden'/.test(app)
  && /document\.documentElement\.scrollHeight/.test(app));
/* 自绘四格：图标在 52px 胶囊中轴；活动项把文字放侧边（halo 圆右侧淡入）；
   44px 活动圆 / 26px 胶囊端 / 外层 32px 药丸端靠 4+22 = 6+26 的同一圆心。 */
chk('底栏图标在中轴、文字在侧边、活动圆与边缘同心',
  /\.nav-item\{[^}]*height:52px[^}]*align-items:center/.test(css)
  && /\.nav-item\{[^}]*border-radius:26px/.test(css)
  && /\.nav-halo\{width:44px;height:44px;border-radius:50%/.test(css)
  && /\.bottom-nav\{[^}]*height:64px[^}]*padding:6px/.test(css)
  && /\.nav-label\{[^}]*max-width:0[^}]*opacity:0/.test(css)
  && /\.nav-item\.active \.nav-label\{max-width:64px;opacity:1/.test(css)
  && /function buildNav\(\)/.test(app) && /classList\.toggle\('active'/.test(app));
chk('底栏文字切到侧边是过渡而不是瞬切',
  /\.nav-label\{[^}]*transition:max-width[^}]*opacity[^}]*transform/.test(css)
  && /\.nav-item\.active\{[^}]*padding:4px 16px 4px 4px/.test(css));
chk('活动圆直接横向拖拽切页（无需长按）',
  !/NAV_HOLD_MS|setTimeout\(beginNavDrag/.test(app)
  && /const dx = e\.clientX - navDrag\.startX/.test(app) && /Math\.abs\(dx\) <= 6/.test(app)
  && /beginNavDrag\(\)/.test(app) && /addEventListener\('pointerdown'/.test(app)
  && /nav-ghost/.test(app) && /markNavTarget/.test(app) && /nav-dragging/.test(app)
  && /\.nav-ghost\{/.test(css) && /\.bottom-nav\.nav-dragging/.test(css)
  && /\.nav-item\.drag-over/.test(css) && /touch-action:none/.test(css));
/* 真机 WebView 的 env(safe-area-inset-*) 不是 0，顶栏组件 shadow 里还有一条
   env padding；外层包壳已经让位，组件内部必须归零，否则真机上会双倍让位
   （顶栏多 28px 把内容标题切掉，台架 env=0 看不见）。 */
chk('顶栏组件内部的 env 让位归零（防真机双倍）',
  /\.bar\{padding-top:0!important\}/.test(app));
chk('页标题在内容里（28px），顶栏只在滚动后出 22px 小标题',
  /\.page-title\{font-size:28px/.test(css)
  && /\.headline\{font-size:22px!important/.test(app)
  && /:host\(\.scrolled\) \.titles/.test(app));
chk('页标题由 draw() 插进内容，滚动切换顶栏状态',
  /appendChild\(h\('h1', 'page-title', title\)\)/.test(app)
  && /addEventListener\('scroll'/.test(app)
  && /resetScrollState\(\)/.test(app));
chk('换页动画包住标题/内容/页脚，并按方向推入',
  /\.page\{display:flex;flex-direction:column/.test(css)
  && /#view > \.page\.page-in\{animation:page-in/.test(css)
  && /var\(--page-dx/.test(css) && /--page-dx/.test(app)
  && /h\('div', 'page'\)/.test(app) && /page\.appendChild\(pageFoot\(\)\)/.test(app));
/* 长页动画只横向：整页缩放/纵向位移以整页中心为原点，名单页高近万像素时
   视口顶部的标题会跟着上下跳几十像素 —— 用户看到的"页面突然拉高"。 */
{
  const kf = (css.match(/@keyframes page-in\{[^}]*\}/) || [''])[0];
  chk('长页入场不缩放/不上下位移（切页动画只横向）',
    /translate3d\(var\(--page-dx,16px\),0,0\)/.test(kf) && !/scale\(/.test(kf), kf.slice(0, 96));
}
/* 骨架页/菜单页换成新内容时，旧画面要淡出，不能整页瞬换。 */
chk('大块内容切换用旧页淡出过渡（不是瞬换）',
  /\.swap-veil\{[^}]*position:fixed[^}]*transition:opacity/.test(css)
  && /function fadeOldPage\(el\)/.test(app)
  && /veil\.classList\.add\('out'\)/.test(app)
  && /if \(fromPending && !pagePending\) fadeOldPage\(prev\);/.test(app)
  && /if \(lastPageKey === 'func\/'\) fadeOldPage\(prev\);/.test(app)
  && /classList\.toggle\('pending-page', pagePending\)/.test(app));
/* 打开 WebUI 先出品牌启动页，主页在下面画好后淡出 —— 不是裸 spinner 瞬切。 */
chk('打开 WebUI 有品牌启动页并淡出',
  /export function bootSplash\(/.test(screens)
  && /'boot-splash'/.test(screens) && /'boot-brand'/.test(screens)
  && /bootSplash\(\)/.test(app) && /document\.body\.appendChild\(splash\)/.test(app)
  && /BOOT_MIN_MS = 460/.test(app)
  && /splash\.classList\.add\('out'\)/.test(app)
  && /\.boot-splash\{[^}]*position:fixed[^}]*transition:opacity/.test(css)
  && /\.boot-spin\{[^}]*animation:boot-spin/.test(css)
  && !/view\.appendChild\(h\('md-loading-indicator'\)\)/.test(app));
/* 分组列表（参考系统设置）：一个 md-list = 一组，只有首行上角与末行下角是大圆角，
   行距 2px；行里的底色/圆角是**行内样式**，shadow 里的规则必须带 !important
   （探针实测：不带时 computed 仍是组件写的 surface/4px —— 属性看着改了、画面没变）。 */
/* 2026-12-03 P4.5：圆角改由设计令牌给（--kl-r-xl=28 / --kl-r-xs=8，见 app.css 头部），
   这条闸跟着认令牌、不再钉死 22/6 两个字面量 —— 判据仍是"组首上角大、组内小、行距 2"，
   只是大圆角的具体像素归设计层管。 */
chk('分组圆角：首行上角、末行下角大圆角',
  /md-list-item:first-child\{border-top-left-radius:var\(--kl-r-xl\)/.test(css)
  && /md-list-item:last-child\{border-bottom-left-radius:var\(--kl-r-xl\)/.test(css)
  && /#view md-list md-list-item\{border-radius:var\(--kl-r-xs\);margin-bottom:2px\}/.test(css));
/* 名单行体量太大，不用 md-list-item：4 倍 CPU 限速下 129 行 div 43ms、
   md-list-item 881ms。轻量行一次画全，页高第一帧就是最终值。 */
chk('目标名单用轻量行一次画全（不建 md-list-item、不分批）',
  /const l = h\('div', 'app-list'\)/.test(screens)
  /* 同样别钉死类名整串：行现在还要按"在不在名单里"拼 is-in（这就红过一次） */
  && /const r = h\('div', 'app-row'/.test(screens)
  /* 这里只认「一次画全 rowOf(t…)」这个形状，不钉死实参：给 rowOf 加一个参数
     （mixed）就让整条闸红过一次 —— 判据要钉行为，不要钉调用点的字面量。 */
  && /page\.forEach\(function \(t\) \{ l\.appendChild\(rowOf\(t[,)]/.test(screens)
  && /\.app-row\{[^}]*min-height:72px[^}]*background:var\(--md-sys-color-surface-container(?:-high)?\)/.test(css)
  && /\.app-list > \.app-row:first-child\{border-top-left-radius:var\(--kl-r-xl\)/.test(css)
  && /\.app-row-sub\{[^}]*font-family:var\(--kl-mono\)/.test(css)
  && /app-row-check/.test(screens) && /app-row-mode/.test(screens)
  && !/listToken/.test(screens) && !/CHUNK/.test(screens));
/* 搜索输入绝不能整页重画：输入框会被换掉，打第二个字就丢焦点；
   查询词也要在重画/再进入后留在框里。 */
chk('名单搜索只重画行，不整页重建（保焦点/保查询）',
  /tf\.value = S\.search \|\| ''/.test(screens)
  && /clearTimeout\(searchTimer\)/.test(screens)
  && /if \(tf\.isConnected\) paintRows\(\);/.test(screens)
  && /function paintRows\(\)/.test(screens)
  && !/S\.search = String\(tf\.value \|\| ''\); redraw\(\);/.test(screens));
chk('行面的底色与圆角用 !important 压过组件行内样式',
  /* 底色改走 --kl-row-bg：默认 surface-container-high，卡内（.panel）再亮一档。
     仍然是 !important + inherit —— 组件把这两条写在行内样式里，不带 !important 压不过。 */
  /\.item\{background:var\(--kl-row-bg,var\(--md-sys-color-surface-container-high\)\)!important;border-radius:inherit!important\}/.test(screens));
chk('行内文字、图标、行尾都在行中轴（钉到 50%）',
  /\.leading-slot\{top:50%!important;transform:translateY\(-50%\)!important\}/.test(screens)
  && /\.content\{top:50%!important;transform:translateY\(-50%\)!important\}/.test(screens)
  && /\.trailing\{top:50%!important/.test(screens));
/* 动态配色：FRRO 解析 + tonal 单调自检必须住在 theme.js（纯函数，tests/accent-theme.mjs
   在 node 里单测），app 在 data-theme 之后调 applyAccent（角色明度跟档走）。
   兜底必须是平台默认 #4b5d8b，不许退回 MD3E 自己那支紫 —— 上一版的结论。 */
chk('动态配色在 theme.js：FRRO 解析 + tonal 自检 + 平台默认兜底',
  /export function parseFrro/.test(theme) && /mono/.test(theme)
  /* 兜底色整条认：{ r/g/b } 的键名 g、b 本身是十六进制字母，字符类排不掉 */
  && /FALLBACK_RGB = \{ r: 0x4b, g: 0x5d, b: 0x8b \}/.test(theme));
chk('applyAccent 接在 data-theme 之后（切深浅要重算角色明度）',
  /applyAccent\(S\.env\)/.test(app)
  && app.indexOf('applyAccent(S.env)') > app.indexOf("setAttribute('data-theme'"));
chk('外观卡照报强调色来源（accentNote）', /accentNote\(\)/.test(screens));
chk('crypto 种子不渲染', !/root_kek_seed|kak_seed|shared_secret_seed|shared_secret_nonce|auth_token_hmac_key/.test(screens));
chk('serial/imei/meid 不进日志或提示', !/console\.log\(.*(serial|imei)/.test(screens));
chk('命令参数走单引号转义（防注入）', /String\(arg\)\.replace\(\/'\/g, "'\\\\''"\)/.test(bridge));
chk('模板有安全区样式表与 viewport-fit', /\/internal\/insets\.css/.test(tpl) && /viewport-fit=cover/.test(tpl));
chk('文本字体是 system-ui，不引网页文本字体', /--md-sys-typescale-font-family: system-ui/.test(css));
chk('图标字体族名保留（组件画连字要用）', !/--md-icon-font-family\s*:/.test(css));

/* 假数据的命令清单必须与 webui.sh 的 case 标签**一模一样**。
   上一版这里少了 teesim-overrides —— 于是 hasCmd() 在台架上一直是 false，
   overrides 那张卡永远走的是"命令层没有这条"的降级分支，而台架报的是全绿。 */
{
  const sec = sh.slice(sh.indexOf('case "$CMD" in'));
  const body = sec.slice(0, sec.indexOf('\nesac'));
  const real = [...body.matchAll(/^\s{2,4}([a-z][a-z0-9-]*)\)/gm)].map(m => m[1]);
  const fx = (bridge.match(/commands=([^\n']+)/) || ['', ''])[1].trim().split(/\s+/).filter(Boolean);
  const missing = real.filter(c => !fx.includes(c));
  const extra = fx.filter(c => !real.includes(c));
  chk('假数据的命令清单 = 命令层实际有的命令',
    missing.length === 0 && extra.length === 0 && real.length > 20,
    '命令层 ' + real.length + ' 条 · 假数据 ' + fx.length + ' 条'
    + (missing.length ? ' · 假数据缺: ' + missing.join(' ') : '')
    + (extra.length ? ' · 假数据多: ' + extra.join(' ') : ''));
}

/* 命令层的两份清单自己也要对得上：`case "$CMD"` 的标签是**真实现**，
   KL_COMMANDS 是**对外声明**（界面靠 hasCmd() 读它决定要不要摆控件）。
   声明里有而 case 里没有 → 界面摆出一个点了就报"未知命令"的按钮；
   case 里有而声明里没有 → 那条能力永远不露出（teesim-overrides 就这么被埋过一次，
   当时设备上部署的还是 32 条的旧声明）。 */
{
  const sec = sh.slice(sh.indexOf('case "$CMD" in'));
  const body = sec.slice(0, sec.indexOf('\nesac'));
  const real = [...body.matchAll(/^\s{2,4}([a-z][a-z0-9-]*)\)/gm)].map(m => m[1]);
  const dq = String.fromCharCode(34);
  const start = sh.indexOf('KL_COMMANDS=' + dq);
  let declRaw = '';
  for (const line of sh.slice(start).split('\n')) {
    declRaw += line.replace(/\\\$/g, '') + '\n';
    if (!/\\\s*$/.test(line)) break;
  }
  const declared = declRaw.replace(/\\\s*/g, ' ').split(/[\s"=]+/)
    .filter(x => /^[a-z][a-z0-9-]*$/.test(x) && x !== 'KL_COMMANDS');
  const unimpl = declared.filter(c => !real.includes(c));
  const undeclared = real.filter(c => !declared.includes(c));
  chk('KL_COMMANDS 声明 = case 实际实现',
    unimpl.length === 0 && undeclared.length === 0 && declared.length > 20,
    '声明 ' + declared.length + ' · 实现 ' + real.length
    + (unimpl.length ? ' · 声明了没实现: ' + unimpl.join(' ') : '')
    + (undeclared.length ? ' · 实现了没声明: ' + undeclared.join(' ') : ''));
}

/* ── ⑦′ keybox 判据按后端分叉（三家共用一句必然在其中一家是错的） ───── */
console.log('── keybox 判据 ──');
const kbBlock = (screens.match(/const KEYBOX_HINT = \{([\s\S]*?)\n\};/) || [])[1] || '';
['tricky', 'teesim', 'omk'].forEach(b => chk('KEYBOX_HINT 有 ' + b + ' 这条', new RegExp(b + ':').test(kbBlock)));
const kbLines = [...kbBlock.matchAll(/: '([^']+)'/g)].map(m => m[1]);
chk('三条文案互不相同（共用一条等于没分叉）', new Set(kbLines).size === kbLines.length && kbLines.length >= 3, kbLines.length + ' 条');
chk('OMK 那条写明"解析不过会被模板覆盖回去"', /覆盖/.test((kbBlock.match(/omk: '([^']+)'/) || [])[1] || ''));
/* 客户端只拦"三家都必定不收"的形状；按根元素名判死的那句是错的（TEESim 不看根元素名） */
chk('界面不再按根元素名拦 keybox', !/<Keybox'|<AndroidAttestation'/.test(screens.replace(/KEYBOX_HINT[\s\S]*?\n\};/, '')));
chk('界面留了一条三家都成立的宽判据（<Key）', /v\.indexOf\('<Key'\) < 0/.test(screens));
/* 命令层：判据只活在 awk 里，webui.sh 不得自带根元素名判据（注释行除外） */
const shCode = sh.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
chk('webui.sh 代码里没有 AndroidAttestation 字面量', !/AndroidAttestation/.test(shCode));
chk('cmd_keybox_save 调用 keybox_check.awk', /keybox_check\.awk/.test(sh));
chk('awk 校验脚本在仓库里', fs.existsSync(SRC('tests/fixtures/backends/keybox_check.awk')));
/* 假数据里的哈希必须是完整 sha256：截半的哈希是最像真话的假数据 */
const kbHash = (bridge.match(/keybox_hash=([0-9a-f]+)/) || [])[1] || '';
chk('假数据的 keybox_hash 是完整 64 位十六进制', /^[0-9a-f]{64}$/.test(kbHash), kbHash.length + ' 位');

/* 补丁值的说明也必须分叉：同一个 no 一家是"报 0"、一家是"整个标签不报" */
const phBlock = (screens.match(/const PATCH_HINT = \{([\s\S]*?)\n\};/) || [])[1] || '';
chk('PATCH_HINT 两家各一条', /teesim:/.test(phBlock) && /tricky:/.test(phBlock));
const phLines = [...phBlock.matchAll(/: '([^']+)'/g)].map(m => m[1]);
chk('两条说明互不相同', new Set(phLines).size === phLines.length && phLines.length === 2, phLines.length + ' 条');
chk('TEESim 那条写明 no = 报告 0', /teesim: '[^']*报告 0/.test(phBlock));
chk('Tricky 那条写明 no = 标签不报', /tricky: '[^']*标签不报/.test(phBlock));
chk('两个 PATCH_HINT 都真的挂到了对应表单上',
  /form\(cur\.isDefault[\s\S]{0,220}PATCH_HINT\.teesim/.test(screens) && /PATCH_HINT\.tricky/.test(screens));

/* 图标冷路的三个数必须一致：界面一批问多少、shell 补多少、Rust 补多少。
   以前界面要 120 而命令层只补 60 —— 差额被**静默丢掉**，那 60 行在界面上永远只有首字块，
   而且两侧各写各的，改一边没人提醒。本机现量：要 120 个只回 65 行。
   （开了「系统应用」那一档之后这条从"边界"变成"日常踩"：那一档 235 条，多数没有启动器入口。）
   界面侧读命名常量 ICON_BATCH；预取量不许超过一批 —— 超过就是"首屏等不到、
   剩下的又被标成问过了"（本轮就是这么漏掉 80 行的）。 */
const uiBatch = Number((screens.match(/const ICON_BATCH = (\d+)/) || [])[1]);
const shCap = Number((sh.match(/\[ "\$mn" -ge (\d+) \] && break/) || [])[1]);
const rsCap = Number((read('rust/src/read_cmds.rs').match(/if miss\.len\(\) >= (\d+)/) || [])[1]);
chk('图标冷路三个数一致（界面 ICON_BATCH = shell 上限 = Rust 上限）',
  uiBatch > 0 && uiBatch === shCap && uiBatch === rsCap,
  `界面=${uiBatch || '没读到'} shell=${shCap || '没读到'} Rust=${rsCap || '没读到'}`);
chk('预取量不超过一批（首屏只等一批，剩下的原位补）',
  /const PREFETCH_ICONS = ICON_BATCH/.test(screens)
  || (() => { const p = Number((screens.match(/const PREFETCH_ICONS = (\d+)/) || [])[1]); return p > 0 && p <= uiBatch; })(),
  (screens.match(/const PREFETCH_ICONS = [^;\n]+/) || ['没读到'])[0]);

/* 三家互斥矩阵：状态必须是三态、三家齐全，并且以字面量读出来（动态下标会脱离 kv-shape 闸） */
chk('矩阵三家齐全', /BACKENDS = \[[\s\S]*?'tricky'[\s\S]*?'teesim'[\s\S]*?'omk'/.test(screens));
['tricky_state', 'teesim_state', 'omk_state'].forEach(k =>
  chk('界面按字面量读 ' + k, new RegExp('st\\.' + k).test(screens)));
chk('三态各有说法（没装 / 已禁用 / 启用）', /active: \['ok', '启用'\]/.test(screens)
  && /disabled:/.test(screens) && /absent: \['none', '未安装'\]/.test(screens));
chk('命令层输出这三态', /kv (teesim|tricky|omk)_state/.test(sh));
chk('冲突横幅点名是哪几家', /on\.map\(function \(b\) \{ return b\[1\]; \}\)\.join/.test(screens));

/* OMK 1.2.5：主页要显示后端自己的版本；配置页要有两个 daemon 与 keystore2 注入的
   **只读**状态。三条状态都来自 backend-info，界面不自己探测进程。 */
chk('主页状态条显示后端版本', /h\('span', 'hero-ver'/.test(screens) && /backendInfo\.module_version/.test(screens));
chk('主页英雄卡有 KL 标识与品牌眉题',
  /import logoUrl from '\.\/logo\.png'/.test(screens) && /'kl-logo'/.test(screens)
  && /badge\.alt = 'KL'/.test(screens) && /'brand-eyebrow', 'KEYLENS'/.test(screens));
chk('正常态用动态主色，注意用琥珀、问题用 error（不再另起青绿）',
  /--kl-ok: var\(--md-sys-color-primary\)/.test(css)
  && /--kl-warn: #b7791f/.test(css) && /--kl-bad: var\(--md-sys-color-error\)/.test(css)
  && /\.chip-ok\{background:var\(--md-sys-color-primary-container\)/.test(css)
  && /\.dot-ok\{background:var\(--kl-ok\)\}/.test(css));
/* 2026-12-03 P4.5：分组标签改成 Opticon 的写法 —— 主色 + 600，不再挂那颗同源光圈点
   （参考图里 GroupTitle 就是一行主色小标题，点与标题的层级关系反而更清楚）。 */
chk('分组标签用主色加粗分层',
  /\.sec-h b\{[^}]*font-weight:600[^}]*color:var\(--md-sys-color-primary\)/.test(css));
chk('包名/摘要等技术值走等宽字', /if \(o\.mono\)/.test(screens) && /data-mono/.test(screens)
  && /--kl-mono:/.test(css));
chk('OMK 配置页有运行状态卡（两个 daemon + keystore2 注入）',
  /function omkRuntime\(\)/.test(screens) && /omkReload[\s\S]{0,200}omkRuntime\(\)/.test(screens)
  && ['omk_keymint_alive', 'omk_injector_alive', 'omk_keystore_injected'].every(k => new RegExp('bi\\.' + k).test(screens)));
chk('命令层上报 OMK daemon/注入状态',
  /kv omk_keymint_daemon/.test(sh) && /kv omk_injector_daemon/.test(sh)
  && /kv omk_keystore_pid/.test(sh) && /kv omk_keystore_injected/.test(sh));
chk('omk_info 解析 1.2.5 的 [main].backend', /omk_backend=/.test(read('tests/fixtures/backends/omk_info.awk')));

/* 生效代价：命令层算出来的 apply_note 必须真的被界面读走（kv-shape 那道闸看不见
   局部 parseKV 结果上的读取，所以这里单独钉一条） */
chk('write() 优先采用命令层的 apply_note', /kv && kv\.apply_note/.test(screens));
chk('命令层会报 apply_scope / apply_note', /kv apply_scope "\$scope"/.test(sh) && /kv apply_note/.test(sh));
chk('[trust] 那一单的生效代价写进了界面说明',
  /整组热生效/.test(screens) && /重启【整机】/.test(screens));

/* overrides 写回面：六个可写字段、两种"锁"要分开说、keymaster 只记录要写明 */
chk('OV_SPEC 六个可写字段齐全',
  ['attestationSecurityLevel', 'keymasterSecurityLevel', 'attestationVersion', 'keymasterVersion',
    'verifiedBootKey', 'verifiedBootHash'].every(k => new RegExp(k + ':').test(screens)));
/* 分隔那个中点不写进正则：它在源码里是一个字节、在我这里可能被规范化成另一个，
   匹配失败会伪装成"枚举写错了"。只认值与词。
   KEYSTORE 只许出现在**说明**里（那正是我们警告不要用的一套），所以判的是那一行选项。 */
const ovLevel = (screens.match(/const OV_LEVEL = \[.*\];/) || [''])[0];
chk('等级枚举是 0/1/2 = Software/TrustedEnvironment/StrongBox（不是 KM1 那套）',
  /'0', '0[^']*Software'/.test(ovLevel) && /'1', '1[^']*TrustedEnvironment'/.test(ovLevel)
  && /'2', '2[^']*StrongBox'/.test(ovLevel) && ovLevel !== '' && !/KEYSTORE/.test(ovLevel),
  ovLevel.replace(/\s+/g, ' ').slice(0, 70));
chk('keymaster 两项写明"只记录，不上线"', /OV_RECORD_ONLY = \{ keymasterSecurityLevel/.test(screens));
/* 两种锁不是一回事：一台不可改 ≠ 本模块不写。上一版把 serial（来源 supplement）
   也说成"锁死为 REQUIRED"，那是把别家的判据安到这条头上。 */
chk('两种锁的说法分开（不再一律喊 REQUIRED）',
  /来源由守护进程决定/.test(screens) && /这一台的来源不是合成兜底值/.test(screens)
  && !/上游锁死为 REQUIRED，写了守护进程会丢弃'\)/.test(screens));
chk('写命令接在表单上', /'teesim-save-overrides', null, '已写入 overrides\.json'/.test(screens));
/* 隐私底线：serial/imei/meid 是 PRIVATE 类字段，值不许进本模块自己的日志 */
const logLines = sh.split('\n').filter(l => /^\s*log_(info|warn|err)/.test(l));
const leaks = logLines.filter(l => /\$v\b|\$\{v\}|\$val\b/.test(l));
chk('log_info/log_err 不插用户填的字段值', leaks.length === 0,
  leaks.map(l => l.trim().slice(0, 60)).join(' | '));

/* ── ⑧ 不许有半成品 ─────────────────────────────────────────────── */
console.log('── 完成度（不许留空壳）──');
const todo = [...screens.matchAll(/TODO|FIXME|待接入|尚未接|还没接/g)];
chk('没有 TODO/待接入占位', todo.length === 0, todo.map(m => m[0]).join(' '));
const emptyFn = [...screens.matchAll(/function (\w+)\([^)]*\) \{\s*\}/g)];
chk('没有空函数', emptyFn.length === 0, emptyFn.map(m => m[1]).join(' '));

console.log(fail ? '\n有断言失败' : '\n全部通过');
process.exit(fail);
