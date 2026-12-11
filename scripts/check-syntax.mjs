#!/usr/bin/env node
/**
 * scripts/check-syntax.mjs —— 语法自检：把 scripts/ 与 templates/ 下的 ESM 全部按模块语法解析一遍，不执行。
 *
 * 为什么不用 `node --check <文件>`：模板是 .mjs.tmpl 后缀，且正文里含 @@TOKEN@@ 占位符，
 * `node --check <file.tmpl>` 会以 ERR_UNKNOWN_FILE_EXTENSION 直接失败，与代码是否正确无关。
 * 这里把源码从 stdin 喂给 `node --check --input-type=module`：按 ESM 语法检查，后缀与占位符都不影响，
 * 也不需要任何实验性开关（Node 18 起即可用）。
 *
 * 顺带检查模板里的 @@TOKEN@@ 是否都能被 init-scaffold 的 fill() 替换（拼错会原样漏进产物）。
 *
 * 用法: node scripts/check-syntax.mjs
 * 退出码：0 全部通过 / 1 有文件解析失败或占位符拼错。
 */

import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

/** init-scaffold.mjs 的 fill() 认得的占位符；模板里出现别的 @@…@@ 就是拼错了。 */
const KNOWN_TOKENS = new Set(['@@DATE@@', '@@MAIN_CATEGORY@@', '@@ARCH_CATEGORY@@', '@@MAX_AGENTS_CHARS@@', '@@ARCH_ROUTES@@']);

function esmFiles() {
  const out = [];
  for (const dir of ['scripts', 'templates']) {
    const abs = path.join(ROOT, dir);
    for (const e of fs.readdirSync(abs, {withFileTypes: true}).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!e.isFile()) continue;
      if (e.name.endsWith('.mjs') || e.name.endsWith('.mjs.tmpl')) out.push(path.join(abs, e.name));
    }
  }
  return out;
}

/** 从 stdin 做 ESM 语法检查：只看语法树，不执行、不解析依赖。 */
function parsesAsModule(src) {
  const r = spawnSync(process.execPath, ['--check', '--input-type=module'], {
    input: src,
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
  if (r.status === 0) return {ok: true};
  const reason = (r.stderr || '').split('\n').filter(Boolean).slice(0, 3).join(' ');
  return {ok: false, reason: reason || `退出码 ${r.status}`};
}

let failed = 0;
const files = esmFiles();
for (const file of files) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  let src;
  try {
    src = fs.readFileSync(file, 'utf8');
  } catch (e) {
    failed++;
    console.error(`✗ ${rel}: 读不出来（${e.code || e.message}）`);
    continue;
  }
  // 占位符检查只针对模板；脚本正文是成品，不该带 @@…@@
  if (file.endsWith('.tmpl')) {
    for (const m of src.matchAll(/@@[A-Z0-9_]+@@/g)) {
      if (KNOWN_TOKENS.has(m[0])) continue;
      failed++;
      console.error(`✗ ${rel}: 未知占位符 ${m[0]}（init-scaffold 不会替换它，会原样漏进产物）`);
    }
  }
  const r = parsesAsModule(src);
  if (r.ok) console.log(`✓ ${rel}`);
  else {
    failed++;
    console.error(`✗ ${rel}: 语法错误 ${r.reason}`);
  }
}

console.log('');
console.log(`语法自检：${files.length} 个文件，${failed} 项问题`);
process.exit(failed ? 1 : 0);
