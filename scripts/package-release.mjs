#!/usr/bin/env node
/**
 * scripts/package-release.mjs —— 给 Release 打包一份干干净净的技能目录。
 *
 * 产物（默认写进系统临时目录下的 staging 目录）：
 *   agent-system-bootstrap/               技能本体 + 各客户端插件清单 + README 中英 + llms.txt（见下方白名单）
 *   agent-system-bootstrap/SHA256SUMS     上面那些文件的校验和（供解压后逐文件核对）
 *   agent-system-bootstrap.zip            压缩包（顶层目录为 agent-system-bootstrap/，解压即得技能目录）
 *   agent-system-bootstrap.zip.sha256     压缩包自身的校验和（单独一个文件，方便 curl 后直接校验）
 *
 * 刻意**不**打包 tests/、.github/、package.json 等本仓库的工程文件：
 * 用户解压后拿到的是可以直接放进技能目录的东西，不是一个要开发的仓库。
 *
 * 用法:
 *   node scripts/package-release.mjs [--out <目录>]
 *     --out <目录>     产物写到哪，默认 os.tmpdir() 下的随机 staging 目录
 *
 * 版本号只认 package.json 一处（v1.1.0 起不再接受 --version 覆盖）：
 * 各客户端清单里的 version 由 Test 6 强制与它一致，打包时也用同一个值，
 * 这样发布出来的包不可能带着某个客户端清单的旧版本号。
 *
 * 只依赖 Node.js 内置模块 + 系统 zip（GitHub 的 ubuntu-latest 预装 zip）。退出码：0 成功 / 1 失败。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const NAME = 'agent-system-bootstrap';

/**
 * 打包白名单：与 README「快速上手 / 方式 4」的描述逐字对应，多一项都要先改这里再改文档。
 * 技能本体（SKILL.md + agents/ + references/ + scripts/ + templates/）是根目录即技能的基础；
 * 其余清单让同一个 zip 在 Claude Code / Codex / Cursor / Gemini CLI 里都能被识别为插件或扩展。
 */
const FILES = ['SKILL.md'];
const DIRS = ['agents', 'references', 'scripts', 'templates', '.claude-plugin', '.codex-plugin', '.cursor-plugin'];
const TOP_FILES = ['LICENSE', 'README.md', 'README.en.md', 'llms.txt', 'gemini-extension.json'];

function parseArgs(list) {
  const out = {out: null};
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const eq = a.indexOf('=');
    const flag = eq > 0 ? a.slice(0, eq) : a;
    if (flag === '--out') {
      const v = eq > 0 ? a.slice(eq + 1) : list[++i];
      if (!v) throw new Error(`${flag} 需要一个值`);
      out.out = v;
    } else if (flag === '--version') {
      // 版本号只有一个真源（package.json）；这里显式拒绝，避免发出与清单不一致的包
      throw new Error('--version 已移除：版本号以 package.json 为唯一真源，改版本请改 package.json（各客户端清单由 Test 6 强制一致）');
    } else if (a.startsWith('--')) {
      throw new Error(`未知参数：${a}`);
    }
  }
  return out;
}

function walk(rel) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, rel), {withFileTypes: true}).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.name === '.DS_Store' || e.name === 'Thumbs.db') continue;
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/** 组装文件清单：缺失必需项直接失败，避免发出一个残包。 */
function collect() {
  const missing = [];
  for (const f of [...FILES, ...TOP_FILES]) if (!fs.existsSync(path.join(ROOT, f))) missing.push(f);
  for (const d of DIRS) {
    if (!fs.existsSync(path.join(ROOT, d)) || !fs.statSync(path.join(ROOT, d)).isDirectory()) missing.push(`${d}/`);
  }
  if (missing.length) throw new Error(`打包清单缺项：${missing.join('、')}`);
  const files = [...FILES, ...TOP_FILES];
  for (const d of DIRS) files.push(...walk(d));
  return files;
}

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\n用法: node scripts/package-release.mjs [--out <目录>]`);
    return 1;
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.version;
  const outDir = args.out ? path.resolve(args.out) : fs.mkdtempSync(path.join(os.tmpdir(), `${NAME}-release-`));
  fs.mkdirSync(outDir, {recursive: true});

  const files = collect();
  const stage = path.join(outDir, NAME);
  fs.rmSync(stage, {recursive: true, force: true});
  fs.mkdirSync(stage, {recursive: true});

  // 1) 复制白名单文件，保持相对路径
  for (const rel of files) {
    const dest = path.join(stage, ...rel.split('/'));
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    fs.copyFileSync(path.join(ROOT, rel), dest);
  }

  // 2) SHA256SUMS：对包内文件逐个求校验和，解压后可 `sha256sum -c` 核对
  const sumLines = files.map(rel => {
    const hash = sha256(fs.readFileSync(path.join(stage, ...rel.split('/'))));
    return `${hash}  ${rel}`;
  });
  fs.writeFileSync(path.join(stage, 'SHA256SUMS'), `${sumLines.join('\n')}\n`, 'utf8');

  // 3) zip：从 staging 的父目录压，保证解压后顶层的目录名就是 agent-system-bootstrap/
  const zipPath = path.join(outDir, `${NAME}.zip`);
  fs.rmSync(zipPath, {force: true});
  const zip = spawnSync('zip', ['-q', '-r', '-X', `${NAME}.zip`, NAME], {cwd: outDir, encoding: 'utf8', windowsHide: true});
  if (zip.error || zip.status !== 0) {
    console.error(`打包失败（需要系统 zip 命令）：${zip.error?.message || zip.stderr || `退出码 ${zip.status}`}`);
    return 1;
  }

  // 4) 压缩包自身的校验和：单独一个文件，供 curl 后直接校验
  const zipHash = sha256(fs.readFileSync(zipPath));
  fs.writeFileSync(`${zipPath}.sha256`, `${zipHash}  ${NAME}.zip\n`, 'utf8');

  console.log(`版本：${version}`);
  console.log(`staging：${stage}（${files.length} 个文件 + SHA256SUMS）`);
  console.log(`压缩包：${zipPath}`);
  console.log(`校验和：${zipPath}.sha256（${zipHash}）`);
  return 0;
}

process.exitCode = main();
