#!/usr/bin/env node
/* 采集一份兼容性报告：把真机的系统信息、模块版本、doctor 体检、keybox 链根
 * 打包成一段可以直接贴进 docs/COMPAT-MATRIX.md 的 Markdown。
 *
 * 用法：
 *   node tools/collect-report.mjs                 # 用 adb 连着的默认设备
 *   node tools/collect-report.mjs --serial XXXX   # 指定设备
 *   node tools/collect-report.mjs --timing        # 额外测三次 status 的耗时
 *   node tools/collect-report.mjs --json          # 只打 JSON（给脚本用）
 *
 * 产物：build/compat-report.md（每次覆盖）与 build/compat-report.json。
 *
 * 为什么读 /system/build.prop 而不是 getprop：模块会把 ro.* 伪装成预设身份，
 * getprop 拿到的是「假身份」，而兼容性表要记的是真机。
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const args = process.argv.slice(2);
const serial = value('--serial');
const timing = args.includes('--timing');
const onlyJson = args.includes('--json');

function value(flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : '';
}

function adb(...cmd) {
  const argv = serial ? ['-s', serial, ...cmd] : cmd;
  const r = spawnSync('adb', argv, { encoding: 'utf8', timeout: 60000 });
  if (r.error) throw new Error(`adb ${cmd.join(' ')}: ${r.error.message}`);
  return (r.stdout || '').trim();
}

function sh(cmd) {
  return adb('shell', cmd);
}

function getpropInFile(file, key) {
  const text = sh(`cat ${file} 2>/dev/null`).split('\n');
  for (const line of text) {
    const i = line.indexOf('=');
    if (i < 0) continue;
    if (line.slice(0, i).trim() === key) return line.slice(i + 1).trim();
  }
  return '';
}

function realProp(key) {
  for (const file of ['/system/build.prop', '/vendor/build.prop', '/product/build.prop', '/odm/build.prop']) {
    const v = getpropInFile(file, key);
    if (v) return v;
  }
  return sh(`getprop ${key}`);
}

function json(text) {
  const clean = text.replace(/^\uFEFF/, '').trim();
  const start = clean.indexOf('{');
  if (start < 0) throw new Error(`不是 JSON：${clean.slice(0, 60)}`);
  return JSON.parse(clean.slice(start));
}

function rowOf(doctor, name) {
  return (doctor.rows || []).find((r) => r.name === name);
}

function main() {
  const devices = adb('devices').split('\n').slice(1).filter((l) => l.trim().endsWith('device'));
  if (!devices.length) throw new Error('没有连接的设备（adb devices 为空）');

  const realModel = realProp('ro.product.model');
  const realMaker = realProp('ro.product.manufacturer');
  const sdk = realProp('ro.build.version.sdk');
  const release = realProp('ro.build.version.release');
  const fp = realProp('ro.build.fingerprint');
  const kernel = sh('uname -r');
  const moduleProp = sh('cat /data/adb/modules/keylens/module.prop 2>/dev/null');
  const moduleVersion = ((moduleProp.match(/^version=(.+)$/m) || [, ''])[1].trim()).replace(/^v/i, '');
  const manager = sh('dumpsys package me.weishu.kernelsu 2>/dev/null | grep -m1 versionName');
  const managerVersion = (manager.match(/versionName=(\S+)/) || [, ''])[1];
  const zygisk = sh('ls /data/adb/modules 2>/dev/null')
    .split('\n')
    .map((n) => n.trim())
    .filter((n) => /zygisk/i.test(n))
    .join(', ');

  let doctor = null;
  let doctorError = '';
  try {
    doctor = json(sh('/data/adb/modules/keylens/bin/keylens-core doctor')).data;
  } catch (e) {
    doctorError = e.message;
  }

  const timings = [];
  if (timing) {
    for (let i = 0; i < 3; i++) {
      const t0 = Number(sh('cut -d" " -f1 /proc/uptime'));
      sh('/data/adb/modules/keylens/bin/keylens-core status >/dev/null 2>&1');
      const t1 = Number(sh('cut -d" " -f1 /proc/uptime'));
      timings.push(Math.round((t1 - t0) * 1000));
    }
  }

  const report = {
    at: new Date().toISOString(),
    device: { manufacturer: realMaker, model: realModel, release, sdk, kernel, fingerprint: fp },
    module: { version: moduleVersion, manager: managerVersion, zygisk },
    doctor: doctor ? { checks: doctor.checks, bad: doctor.bad, warn: doctor.warn, healthy: doctor.healthy } : null,
    doctorError,
    keyboxRoot: doctor ? (rowOf(doctor, 'keybox链') || {}).detail : '',
    ready: doctor ? (rowOf(doctor, '三绿就绪') || {}).detail : '',
    warns: doctor ? (doctor.rows || []).filter((r) => r.status !== 'ok').map((r) => `${r.name}：${r.detail}`) : [],
    statusMs: timings,
  };

  const md = [
    `| ${report.device.manufacturer} ${report.device.model} | Android ${release} (SDK ${sdk}) | ${managerVersion || '—'} | v${moduleVersion || '?'} | ${report.doctor ? `${report.doctor.bad} bad / ${report.doctor.warn} warn` : '未采集'} | ${report.ready || '—'} |`,
  ].join('\n');

  mkdirSync(join(root, 'build'), { recursive: true });
  writeFileSync(join(root, 'build/compat-report.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(root, 'build/compat-report.md'), md + '\n');

  if (onlyJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`设备    ${report.device.manufacturer} ${report.device.model}`);
    console.log(`系统    Android ${release} · SDK ${sdk} · 内核 ${kernel}`);
    console.log(`模块    v${moduleVersion || '?'} · 管理器 ${managerVersion || '—'}${zygisk ? ` · Zygisk：${zygisk}` : ' · 没装 Zygisk'}`);
    if (doctor) {
      console.log(`体检    ${doctor.checks} 项 · ${doctor.bad} bad · ${doctor.warn} warn`);
      console.log(`链根    ${report.keyboxRoot}`);
      console.log(`三绿    ${report.ready}`);
      for (const w of report.warns) console.log(`告警    ${w}`);
    } else {
      console.log(`体检    采集失败：${doctorError}`);
    }
    if (timings.length) console.log(`耗时    status ${timings.join(' / ')} ms`);
    console.log('');
    console.log('贴进 docs/COMPAT-MATRIX.md 的行：');
    console.log(md);
  }
}

main();
