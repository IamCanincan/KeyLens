#!/usr/bin/env node
/* 文档一致性闸门：许可、版本、链接、文档声明 vs 实现。
 * 为什么需要：README 曾经写着 GPL-3.0 而 LICENSE 文件是 MIT；v4 之后
 * README 还一度自称"三家后端之上的控制台"。文档过时不会让任何测试变红，
 * 只会让用户读到假话。
 * 跑法：node tools/doc-consistency.mjs   （有不一致退 1）
 */
import fs from 'node:fs';

const read = f => fs.readFileSync(f, 'utf8');
let bad = 0;
const chk = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : '✗   '} ${name}${detail !== undefined ? '  — ' + detail : ''}`); };

/* A. 许可证：LICENSE 文件是权威，README 必须与之一致 */
const lic = read('LICENSE');
const isMIT = /^MIT License/.test(lic);
const isGPL = /GNU GENERAL PUBLIC LICENSE/.test(lic);
chk('LICENSE 是已知许可（MIT / GPL-3.0）', isMIT || isGPL);
const rd = read('README.md');
chk('README 许可表述与 LICENSE 一致',
  isMIT ? !/GPL/.test(rd) : /GPL-3\.0/.test(rd),
  (rd.match(/^[^\n]*(GPL|MIT)[^\n]*$/m) || [])[0]);
const notices = read('THIRD_PARTY_NOTICES.md');
chk('THIRD_PARTY_NOTICES 列了实际打包的 Material Symbols（Apache-2.0）',
  /Material Symbols/.test(notices) && /Apache-2\.0/.test(notices));
chk('THIRD_PARTY_NOTICES 不再声称 MD3E/Lit 随包发布',
  /no longer shipped|不再/.test(notices));

/* B. 版本：模块是权威；更新通道允许在发版前落后一个版本 */
const mp = read('native/automation/module.prop');
const vMp = (mp.match(/^version=(.*)$/m) || [])[1];
const cMp = Number((mp.match(/^versionCode=(.*)$/m) || [])[1] || 0);
const uj = JSON.parse(read('update.json'));
chk('module.prop 有 id/version/versionCode',
  /^id=keylens$/m.test(mp) && !!vMp && cMp > 0, `${vMp}/${cMp}`);
chk('update.json 的版本不高于模块（发版前允许落后）',
  Number(uj.versionCode) <= cMp,
  `update=${uj.version}/${uj.versionCode} vs module=${vMp}/${cMp}`);
chk('update.json zipUrl 指向本仓库且版本自洽',
  uj.zipUrl.includes(uj.version) && uj.zipUrl.startsWith('https://github.com/IamCanincan/KeyLens/'));
chk('module.prop updateJson 指向本仓库', /IamCanincan\/KeyLens/.test(mp));

/* CHANGELOG 的形状：允许顶上挂**一条**「未发布」，它的版本必须等于
   module.prop；否则第一个已发布条目必须就是 module.prop 那个版本。 */
const clHeads = [...read('CHANGELOG.md').matchAll(/^### ([^\n]+)$/gm)].map(m => m[1]);
const clTop = clHeads[0];
const unreleased = clHeads.filter(h => /未发布/.test(h));
const firstReleased = clHeads.find(h => !/未发布/.test(h));
chk('CHANGELOG 最多一条「未发布」，且只能在最顶上',
  unreleased.length <= 1 && (unreleased.length === 0 || /未发布/.test(clTop)),
  `未发布 ${unreleased.length} 条 / 顶层=${clTop}`);
chk('CHANGELOG 顶层（或首个已发布条目）对应 module.prop 版本',
  unreleased.length ? (clTop || '').startsWith(vMp.slice(1))
    : (!!firstReleased && firstReleased.startsWith(vMp.slice(1))),
  `顶层=${clTop} / 首个已发布=${firstReleased} vs ${vMp}`);

/* C. README 声明 vs 实现 */
chk('README 说明 v4 是自托管 KeyMint，而不是三家之上的控制台',
  /自托管/.test(rd) && !/不替代任何后端/.test(rd));
chk('README 写明平台边界（Android 12+ / arm64）',
  /Android 12\+/.test(rd) && /arm64/.test(rd));
chk('README 的自动纳入声明与界面一致',
  /自动纳入/.test(rd) && /自动纳入/.test(read('native/webui/src/screens.js')));
chk('module.prop 描述包含 WebUI',
  /WebUI/.test((mp.match(/^description=(.*)$/m) || [])[1] || ''));
chk('README 提到的 LICENSE 存在', fs.existsSync('LICENSE'));

/* D. 会随代码漂移的计数：文档写的对拍条数必须等于台子里的下限常量。
   注意是**所有**出现处（正文表格 + §2 的跑法注释），漏一处就等于没钉。 */
const pf = (read('rust/parity.sh').match(/\[ "\$oks" -lt (\d+) \]/) || [])[1];
const docCounts = [...read('docs/HANDOFF.md').matchAll(/(\d+) 项 chk/g)].map(m => m[1]);
chk('HANDOFF 里每一处对拍条数都 = parity.sh 的下限',
  !!pf && docCounts.length >= 2 && docCounts.every(c => c === pf),
  `文档=${docCounts.join('/') || '没写'} vs 下限=${pf || '没找到'}`);

console.log(bad ? `\n${bad} 处不一致` : '\n全部一致');
process.exit(bad ? 1 : 0);
