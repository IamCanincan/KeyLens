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
const EXEMPT_UNUSED = ['restore-app', 'set-mode', 'sync'];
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

/* 状态色仍挂在主色/错误色上，不另起一套青绿。 */
chk('正常态用动态主色、问题用 error',
  /--kl-ok: var\(--md-sys-color-primary\)/.test(css)
  && /--kl-warn: #b7791f/.test(css) && /--kl-bad: var\(--md-sys-color-error\)/.test(css));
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


/* ── ⑥ 单页结构：后端配置 + 两个二级页（没有底栏、没有日志/设置/属性页）── */
console.log('── 单页结构 ──');
chk('路由只有 main / targets / keybox 三个面',
  /const page = SUB_TITLES\[raw\] \? raw : 'main';/.test(app), '');
chk('没有 PAGES 四格表（底栏那套已经删了）', !/PAGES = \[/.test(app), '');
chk('模板里没有底栏 <nav>', !/<nav\b/.test(tpl), '');
chk('应用里没有 bottom-nav 的挂载点', !app.includes('bottom-nav'), '');
chk('三个面的渲染函数都在（renderMain / renderSub + SUB_TITLES）',
  /export function renderMain\(/.test(screens) && /export function renderSub\(/.test(screens)
  && /SUB_TITLES\s*=/.test(screens), '');
chk('keybox 只在二级页：SUB_TITLES 里有它', /keybox:\s*'keybox'/.test(screens), '');
const mainBody = (function () {
  const i = screens.indexOf('function renderMain(');
  return i < 0 ? '' : screens.slice(i, screens.indexOf('\n}', i));
})();
chk('主页不直接画 keybox 卡（它要点进去）', !/keyboxCard\(/.test(mainBody), '');
chk('入口行把名单与 keybox 都挂上（entriesCard）',
  /function entriesCard\(/.test(screens) && /openSubFn\('targets'\)/.test(screens) && /openSubFn\('keybox'\)/.test(screens), '');
/* 已删的页面/组件不许悄悄复活 —— 复活就等于"多余功能"又长回来了。 */
['renderLog', 'renderSettings', 'propsCards', 'backupCard', 'doctorBlock', 'updateCard',
 'autoSyncCard', 'renderTheme', 'selfCheck', 'statusStrip', 'backendMatrix'].forEach(function (fn) {
  chk('已删的 ' + fn + ' 没有复活', !screens.includes('function ' + fn + '('), '');
});
chk('bridge 里没有已删命令的加载器',
  !/loadLog|loadProps|loadDoctor|loadBackups|checkUpdate/.test(bridge), '');
chk('后端卡吃 backends 命令的输出（版本/能力位）',
  /ensure\('backends'\)/.test(bridge) && /S\.backends/.test(screens), '');
/* 2026-12-03：标题收进顶栏、页内不再有第二枚大标题，这条改成守
   「顶栏注入还在、且不再靠滚动才露标题」——两个方向都要卡住。 */
chk('顶栏标题页首常显（注入还在、不再等滚动）',
  app.includes('injectSheet') && !app.includes(':host(.scrolled) .titles')
  && !app.includes("'page-title'"), '');
chk('二级页返回是 leading 槽 + popstate',
  app.includes("'has-back'") && app.includes("addEventListener('popstate'"), '');

console.log(fail ? '\n有断言失败' : '\n全部通过');
process.exit(fail);
