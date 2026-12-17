/**
 * e2e.test.mjs —— 端到端回归测试（零依赖，只用 Node.js 内置的 node:test）。
 *
 * 用真实脚本、真实文件系统、真实符号链接跑，覆盖「盘点 → 铺设 → 建链 → 终验」整条链路，
 * 并用反向用例证明守卫真的会变红——一路绿灯的测试证明不了任何事。
 *
 * 隔离原则（任何一条被破坏都会写坏运行者的真实家目录）：
 *   1. 所有沙盒都在 os.tmpdir() 下新建，结束后 finally 清理；
 *   2. 所有调用都显式传 --home 与 AGENT_ASSET_HOME=<沙盒家目录>，从不省略它们去依赖默认的 os.homedir()；
 *   3. Git 全局配置与系统配置在子进程里指向空文件，不读运行者自己的 user.name / hooks / templateDir；
 *      唯一允许写全局配置的 hook 安装用例，把 HOME 与 GIT_CONFIG_GLOBAL 一起重定向到沙盒再执行。
 *
 * 跨平台：不假设有 bash、不写 POSIX 专用命令；Windows 上目录链接退化为 junction 时，
 * 所有路径断言都走 realpath 比较而不是逐字比较，且只断言「指向本仓库的真源」。
 *
 * 运行：node --test tests/e2e.test.mjs      （CI 在 Linux / macOS / Windows × Node 20 / 22 上跑同一份）
 */

import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = path.join(ROOT, 'scripts', 'scan-existing.mjs');
const INIT = path.join(ROOT, 'scripts', 'init-scaffold.mjs');
const WIN = process.platform === 'win32';
const NODE = process.execPath;

/** 沿 AGENT_ASSET_HOME / os.homedir 解析里最容易出事的几个变量逐个剔除，保证子进程看到的是沙盒。 */
const HOME_ENV_KEYS = [
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'XDG_CONFIG_HOME',
  'APPDATA',
  'LOCALAPPDATA',
  'AGENT_ASSET_HOME',
  'AGENT_HOST_ROLE',
];

/**
 * 建一个完全隔离的沙盒：tmp 根 + 家目录 + 两个 GOPATH 风格的空 Git 全局配置。
 * 返回的 opts 供 run() 使用；cleanup() 必须在 finally 里调。
 */
function sandbox(t, label = 'case') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `asb-${label}-`));
  const home = path.join(dir, 'home');
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(home, {recursive: true});
  fs.mkdirSync(repo, {recursive: true});
  const gitConfig = path.join(dir, 'gitconfig');
  const emptyConfig = path.join(dir, 'empty-gitconfig');
  fs.writeFileSync(gitConfig, '', 'utf8');
  fs.writeFileSync(emptyConfig, '', 'utf8');
  const env = {};
  for (const key of Object.keys(process.env)) if (!HOME_ENV_KEYS.includes(key)) env[key] = process.env[key];
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    AGENT_ASSET_HOME: home,
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '0',
    // 关掉 Git 版本库模板与协议幻觉，避免 subprocess 继承奇怪行为；core.autocrlf 在需要时由用例显式设置。
    GIT_TEMPLATE_DIR: '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
  });
  // Windows 下 Git for Windows 读家目录时还可能回退到 HOMEDRIVE + HOMEPATH；
  // 不同步它们，子进程仍可能解析到运行者的真实用户目录。拆成「盘符」+「去掉盘符的相对路径」。
  if (WIN) {
    const root = path.parse(home).root; // "C:\" 之类；UNC 路径下是 "\\server\share\"
    if (/^[A-Za-z]:\\$/.test(root)) {
      env.HOMEDRIVE = root.replace(/\\$/, ''); // "C:"
      env.HOMEPATH = home.slice(2); // 保留前导 "\"，与 Windows 惯例一致
    } else {
      // UNC 路径没有可拆的盘符：只驱动指向沙盒根，HOMEPATH 指向沙盒本身
      env.HOMEDRIVE = path.parse(home).root;
      env.HOMEPATH = home.slice(path.parse(home).root.length);
    }
  }
  const cleanup = () => {
    try {
      fs.rmSync(dir, {recursive: true, force: true, maxRetries: 3, retryDelay: 50});
    } catch {
      /* 临时目录删不掉不应让测试判红：它已在系统 temp 下 */
    }
  };
  return {dir, home, repo, env, gitConfig, emptyConfig, cleanup};
}

/** 子进程统一入口：显式一次性传全 env、cwd、超时，返回 {code, stdout, stderr, out}。 */
function run(file, args, opts) {
  const r = spawnSync(NODE, [file, ...args], {
    cwd: opts.cwd,
    env: opts.env,
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  });
  const stdout = r.stdout || '';
  const stderr = r.stderr || '';
  return {code: r.status, signal: r.signal, stdout, stderr, out: `${stdout}\n${stderr}`};
}

/** 调本仓库的脚本（scan / init-scaffold）。 */
const runScript = (file, args, opts) => run(file, args, opts);
/** 调被初始化出来的仓库里的治理工具。 */
const runTool = (name, args, opts) => run(path.join(opts.repo, 'tools', name), args, {...opts, cwd: opts.repo});
/** 与 opts 同环境，但把「当前仓库」换成另一个目录（跨仓绑定锁用例）。 */
const withRepo = (opts, repo) => ({...opts, repo});

/** 建链 + 终验，两步都断言成功，失败时把完整输出带进断言消息。 */
function linkAndVerify(t, opts, extraLinkArgs = []) {
  const link = runTool('skill-ctl.mjs', ['link', '--apply', '--home', opts.home, ...extraLinkArgs], opts);
  assert.equal(link.code, 0, `link --apply 应成功，实际退出码 ${link.code}\n${link.out}`);
  const verify = runTool('skill-ctl.mjs', ['verify', '--home', opts.home, ...extraLinkArgs], opts);
  assert.match(verify.stdout, /VERIFY: PASS/, `verify 应 PASS，实际退出码 ${verify.code}\n${verify.out}`);
  assert.equal(verify.code, 0, `verify 应返回 0到底，实际 ${verify.code}\n${verify.out}`);
  return {link, verify};
}

/** 断言 verify 变红：非 0 退出码 + FAIL 结论 + 指定报错片段。 */
function expectVerifyRed(opts, pattern, why) {
  const r = runTool('skill-ctl.mjs', ['verify', '--home', opts.home], opts);
  assert.notEqual(r.code, 0, `${why}：verify 必须返回非 0，实际 ${r.code}\n${r.out}`);
  assert.match(r.stdout, /VERIFY: FAIL/, `${why}：verify 结论必须是 FAIL\n${r.out}`);
  assert.match(r.out, pattern, `${why}：报错应包含「${pattern}」\n${r.out}`);
  return r;
}

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const exists = p => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
/** 真实路径（消解 /var → /private/var、junction、8.3 短名等）用于比较，不逐字比字符串。 */
const realpath = p => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return fs.realpathSync(p);
  }
};
const samePath = (a, b) => path.resolve(realpath(a)).toLowerCase() === path.resolve(realpath(b)).toLowerCase();

const DEFAULT_SKILLS = [
  'agent-decision-boundary',
  'architecture-first',
  'continuous-evolution',
  'feature-review',
  'project-doc-system',
  'registry-first',
  'skill-authoring',
  'subagent-collaboration',
  'package-distribution',
];
const DEFAULT_DOCS = [
  'project-doc-system：项目文档体系规范.md',
  '工程设计与同类根治指南.md',
  '多代理委托、异源盲审与并发纪律.md',
  '记忆分层与编写取向.md',
  '分发包设计与安装器规范.md',
];

// ================================================================ Test 1 只读扫描

test('Test 1: scan-existing 只读盘点——分叉、同名冲突、跳过内置、凭据只报行号', t => {
  const sb = sandbox(t, 'scan');
  try {
    const {home} = sb;
    // 假凭据：运行时按规则拼出来，仓库里不出现任何形似真实密钥的字面量（否则会触发推送保护与误报）
    const FAKE_KEY = `sk-${'FAKE'.toLowerCase()}${'TESTKEY1234567890ABCDEF'}`;

    // 多工具提示词：两份内容不同的实体（分叉）+ 一份链接（已跟随真源）
    fs.mkdirSync(path.join(home, '.codex'), {recursive: true});
    fs.mkdirSync(path.join(home, '.claude'), {recursive: true});
    fs.mkdirSync(path.join(home, '.dsh'), {recursive: true});
    fs.writeFileSync(path.join(home, '.codex', 'AGENTS.md'), `# Codex 全局规则\n第二行说明\n ENDPOINT: ${FAKE_KEY}\n`, 'utf8');
    fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), '# Claude 全局规则\n内容与 Codex 不同\n', 'utf8');
    const realPrompt = path.join(home, '.dsh', 'AGENTS.md');
    fs.writeFileSync(realPrompt, '# DSH 规则（真源）\n', 'utf8');
    // 顶层 AGENTS.md 是链接，不是副本。
    // Windows 非管理员且未开开发者模式时文件 symlink 会抛 EPERM：此时跳过这条断言，
    // 改由下方「目录 junction」用例覆盖链接识别（junction 建目录链接不需要特殊权限）。
    let fileLink = true;
    try {
      fs.symlinkSync(realPrompt, path.join(home, 'AGENTS.md'), 'file');
    } catch (e) {
      if (process.platform === 'win32' && (e.code === 'EPERM' || e.code === 'EACCES')) {
        fileLink = false;
        fs.writeFileSync(path.join(home, 'AGENTS.md'), '# DSH 规则（真源）\n', 'utf8');
        console.warn(`[skip] Windows 文件符号链接不可用（${e.code}）：改用 junction 用例覆盖链接识别`);
      } else throw e;
    }
    // 目录链接：POSIX 用 dir 链接，Windows 用 junction（无需管理员权限）
    const dirTarget = path.join(home, '.dsh', 'skills');
    fs.mkdirSync(path.join(dirTarget, 'linked-skill'), {recursive: true});
    fs.writeFileSync(path.join(dirTarget, 'linked-skill', 'SKILL.md'), '# 通过链接可见的技能\n', 'utf8');
    fs.mkdirSync(path.join(home, '.codex', 'skills'), {recursive: true});
    fs.symlinkSync(dirTarget, path.join(home, '.codex', 'skills', 'linked-skill'), WIN ? 'junction' : 'dir');

    // 同名技能：codex 与 claude 都有 legacy-skill，但内容不同（跨工具冲突）
    for (const [tool, text] of [
      ['.codex', '# legacy-skill\n版本 A\n'],
      ['.claude', '# legacy-skill\n版本 B 不同\n'],
    ]) {
      fs.mkdirSync(path.join(home, tool, 'skills', 'legacy-skill'), {recursive: true});
      fs.writeFileSync(path.join(home, tool, 'skills', 'legacy-skill', 'SKILL.md'), text, 'utf8');
    }
    // 工具内置条目：必须跳过，不能计成「只出现在一处的旧技能」
    fs.mkdirSync(path.join(home, '.codex', 'skills', '.system'), {recursive: true});
    fs.writeFileSync(path.join(home, '.codex', 'skills', '.system', 'SKILL.md'), '# builtin\n', 'utf8');

    // 只读：记录扫描前的整棵目录树快照
    const snapshot = () => {
      const rows = [];
      const walk = d => {
        for (const e of fs.readdirSync(d, {withFileTypes: true}).sort((a, b) => (a.name < b.name ? -1 : 1))) {
          const p = path.join(d, e.name);
          const st = fs.lstatSync(p);
          rows.push(`${path.relative(home, p)}|${st.isSymbolicLink() ? `l>${fs.readlinkSync(p)}` : st.isDirectory() ? 'd' : 'f'}|${st.mtimeMs}`);
          if (e.isDirectory() && !e.isSymbolicLink()) walk(p);
        }
      };
      walk(home);
      return rows.join('\n');
    };
    const before = snapshot();

    const human = runScript(SCAN, ['--home', home], sb);
    assert.equal(human.code, 0, `扫描应成功（问题是给人看的产出，不是错误）\n${human.out}`);
    assert.equal(human.stderr.trim(), '', `干净扫描不应写 stderr\n${human.stderr}`);

    // 1a 提示词分叉：两份不同内容的实体必须被判为 diverged
    assert.match(human.stdout, /✗ 分叉：/, `应报出提示词分叉\n${human.stdout}`);
    assert.match(human.stdout, /\.codex\/AGENTS\.md/, '分叉明细应列出 codex 入口');
    assert.match(human.stdout, /\.claude\/CLAUDE\.md/, '分叉明细应列出 claude 入口');
    // 链接入口应被识别为「已链接」而不是副本
    if (fileLink) {
      assert.match(human.stdout, /→ 已链接：AGENTS\.md/, `顶层 AGENTS.md 应识别为链接\n${human.stdout}`);
    }
    // 目录链接（POSIX dir / Windows junction）必须是活链接，且不能被算成实体副本
    assert.match(human.stdout, /linked-skill\s+\[链接 → /, `目录链接应识别为链接而非实体\n${human.stdout}`);
    // 按工具分段核对：.codex 名下这一条是链接，.dsh 名下那一份才是实体真源
    const codexBlock = human.stdout.split('- codex     .codex/skills')[1]?.split('  - claude')[0] || '';
    assert.match(codexBlock, /linked-skill\s+\[链接 → /, `.codex/skills/linked-skill 必须是链接\n${codexBlock}`);
    assert.doesNotMatch(codexBlock, /linked-skill\s+\[实体/, `.codex/skills/linked-skill 不得被当成实体\n${codexBlock}`);

    // 1b 同名技能跨工具冲突：legacy-skill（实体 A vs 实体 B）与 linked-skill（链接 vs .dsh 实体）各一组
    assert.match(human.stdout, /同名技能跨工具冲突：2/, `应报出 2 组同名冲突\n${human.stdout}`);
    // 1c 内置 .system 被跳过
    assert.match(human.stdout, /跳过内置 \.system/, `应明示跳过了 .system\n${human.stdout}`);
    assert.match(human.stdout, /工具内置条目（已跳过）：1/, `内置条目计数应为 1\n${human.stdout}`);

    // 1d 凭据：只报行号与类型
    assert.match(human.stdout, /疑似硬编码凭据：1/, `应报出 1 处凭据\n${human.stdout}`);
    assert.match(human.stdout, /疑似凭据 1 处：第 3 行 openai-style-key/, `凭据应只报第 3 行与类型\n${human.stdout}`);

    // 1e 明文零泄漏：人读格式与 JSON 都不得出现密钥片段
    const json = runScript(SCAN, ['--home', home, '--json'], sb);
    assert.equal(json.code, 0, `JSON 扫描应成功\n${json.out}`);
    for (const [label, text] of [
      ['人读输出', human.stdout + human.stderr],
      ['JSON 输出', json.stdout + json.stderr],
    ]) {
      assert.ok(!text.includes(FAKE_KEY), `${label}泄漏了凭据明文`);
      assert.ok(!text.includes('TESTKEY1234567890'), `${label}泄漏了凭据明文片段`);
    }

    // 1f JSON 结构可被机读消费
    const report = JSON.parse(json.stdout);
    assert.equal(report.schema, 'agent-system-scan/1');
    assert.equal(report.summary.promptDiverged, true, 'summary.promptDiverged 应为 true');
    assert.equal(report.summary.skillConflicts, 2, 'summary.skillConflicts 应为 2（legacy-skill 与 linked-skill）');
    assert.equal(report.summary.builtinSkipped, 1, 'summary.builtinSkipped 应为 1');
    assert.equal(report.summary.secretHits, 1, 'summary.secretHits 应为 1');
    assert.deepEqual(report.secrets.map(s => [s.file, s.line, s.type]), [['.codex/AGENTS.md', 3, 'openai-style-key']]);
    assert.ok(!/版本 A|版本 B/.test(json.stdout) || report.skillConflicts === 1, '冲突明细不应把技能正文漏出来');

    // 1g 只读：扫描不创建、不修改、不删除任何东西
    assert.equal(snapshot(), before, '扫描器必须是零副作用：目录、链接、mtime 都不应变');
  } finally {
    sb.cleanup();
  }
});

// ================================================================ Test 2 完整模式全链路

test('Test 2: 完整模式——9 技能 + 5 规范 → 安全备份建链 → VERIFY: PASS', t => {
  const sb = sandbox(t, 'full');
  try {
    const {home, repo} = sb;
    // 预置真实存量：同名的实体技能、旧提示词实体，都必须在建链时被备份而不是被删除
    fs.mkdirSync(path.join(home, '.codex', 'skills', 'feature-review'), {recursive: true});
    fs.writeFileSync(path.join(home, '.codex', 'skills', 'feature-review', 'SKILL.md'), '# 旧版 feature-review\n原始内容必须留档\n', 'utf8');
    fs.mkdirSync(path.join(home, '.claude'), {recursive: true});
    fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), '# 旧的 Claude 全局提示词\n', 'utf8');
    const legacyPrompt = fs.readFileSync(path.join(home, '.codex', 'skills', 'feature-review', 'SKILL.md'), 'utf8');
    const legacyClaude = fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8');

    // 2a 默认完整模式
    const init = runScript(INIT, ['--repo', repo, '--home', home], sb);
    assert.equal(init.code, 0, `init-scaffold 应成功\n${init.out}`);
    assert.match(init.stdout, /模式：完整底座（9 个技能 \+ 5 篇规范）/, `应明示装了完整底座\n${init.stdout}`);

    const skills = fs.readdirSync(path.join(repo, 'skills'), {withFileTypes: true}).filter(e => e.isDirectory()).map(e => e.name).sort();
    assert.deepEqual(skills, [...DEFAULT_SKILLS].sort(), '完整模式必须装齐 9 个核心技能');
    for (const name of DEFAULT_SKILLS) {
      assert.ok(exists(path.join(repo, 'skills', name, 'SKILL.md')), `缺 ${name}/SKILL.md`);
      assert.ok(exists(path.join(repo, 'skills', name, 'agents', 'openai.yaml')), `缺 ${name}/agents/openai.yaml（中文元数据）`);
    }
    const docFiles = [];
    for (const cat of fs.readdirSync(path.join(repo, 'knowledge'), {withFileTypes: true}).filter(e => e.isDirectory())) {
      for (const f of fs.readdirSync(path.join(repo, 'knowledge', cat.name))) if (f.endsWith('.md') && f !== 'README.md') docFiles.push(f);
    }
    assert.deepEqual(docFiles.sort(), DEFAULT_DOCS.map(s => s.split('：').pop()).sort(), '完整模式必须装齐 5 篇基石规范');
    const gov = readJson(path.join(repo, 'config', 'governance.json')).governance;
    assert.equal(gov.maxAgentsChars, 12288, 'AGENTS.md 预算默认应为 12288');

    // 2b 建链：实体入口与同名实体技能一律备份为 .bak-<时间戳>
    const link = runTool('skill-ctl.mjs', ['link', '--apply', '--home', home], sb);
    assert.equal(link.code, 0, `link --apply 应成功\n${link.out}`);

    const backs = p => {
      const dir = path.dirname(p);
      const base = path.basename(p);
      return exists(dir) ? fs.readdirSync(dir).filter(x => x.startsWith(`${base}.bak-`)) : [];
    };
    const codexBackups = backs(path.join(home, '.codex', 'skills', 'feature-review'));
    assert.equal(codexBackups.length, 1, `.codex/skills/feature-review 原目录应备份为一份 .bak-*，实际 ${codexBackups.length}`);
    assert.match(codexBackups[0], /^feature-review\.bak-\d{8}-\d{6}/, `备份名应为 .bak-<时间戳>：${codexBackups[0]}`);
    assert.equal(
      fs.readFileSync(path.join(home, '.codex', 'skills', codexBackups[0], 'SKILL.md'), 'utf8'),
      legacyPrompt,
      '备份里的内容必须与原文件逐字一致（只改名，绝不删除或改写）',
    );
    const claudeBackups = backs(path.join(home, '.claude', 'CLAUDE.md'));
    assert.equal(claudeBackups.length, 1, '旧 CLAUDE.md 应备份为一份 .bak-*');
    assert.equal(fs.readFileSync(path.join(home, '.claude', claudeBackups[0]), 'utf8'), legacyClaude, '备份的 CLAUDE.md 必须与原文一致');

    // 建链后每个入口都应指向本仓库真源
    assert.ok(samePath(path.join(home, '.codex', 'AGENTS.md'), path.join(repo, 'AGENTS.md')), '.codex/AGENTS.md 应指向仓库 AGENTS.md');
    assert.ok(samePath(path.join(home, '.claude', 'CLAUDE.md'), path.join(repo, 'AGENTS.md')), '.claude/CLAUDE.md 应指向仓库 AGENTS.md');
    assert.ok(samePath(path.join(home, '.codex', 'skills', 'feature-review'), path.join(repo, 'skills', 'feature-review')), '同名技能应改指仓库真源');
    for (const name of DEFAULT_SKILLS) {
      assert.ok(samePath(path.join(home, '.agents', 'skills', name), path.join(repo, 'skills', name)), `.agents/skills/${name} 应指向仓库`);
    }

    // 2c 终验 PASS
    const verify = runTool('skill-ctl.mjs', ['verify', '--home', home], sb);
    assert.match(verify.stdout, /VERIFY: PASS/, `verify 应 PASS\n${verify.out}`);
    assert.equal(verify.code, 0, `verify 应返回 0\n${verify.out}`);
    // 三个工具目录（.agents / .codex / .claude）各挂 9 个技能 = 27 项链接
    assert.match(verify.stdout, /✓ 链接状态：入口与 27 项技能链接全部指向仓库/, '应报告 27 项技能链接就绪');

    // 2d 本机配置登记了真源仓库（绑定凭据），且是按键合并写出来的
    const local = readJson(path.join(home, '.agents', 'config', 'local.json'));
    assert.ok(samePath(local.paths.assetRepo, repo), `local.json 应登记 paths.assetRepo=${repo}`);

    // 2e 幂等：再跑一次 init 全部跳过，再跑一次 link 不产生新备份
    const reinit = runScript(INIT, ['--repo', repo, '--home', home], sb);
    assert.equal(reinit.code, 0, `重复 init 应成功\n${reinit.out}`);
    const relay = runTool('skill-ctl.mjs', ['link', '--apply', '--home', home], sb);
    assert.equal(relay.code, 0, `重复 link 应成功\n${relay.out}`);
    assert.equal(backs(path.join(home, '.claude', 'CLAUDE.md')).length, 1, '重复建链不应再产生备份（已就绪即跳过）');
    assert.equal(backs(path.join(home, '.codex', 'skills', 'feature-review')).length, 1, '重复建链不应再产生备份');
  } finally {
    sb.cleanup();
  }
});

// ================================================================ Test 3 极简 → 升级补齐

test('Test 3: --minimal 极简 → 升级补齐完整模式，用户自定义条目不丢失', t => {
  const sb = sandbox(t, 'minimal');
  try {
    const {home, repo} = sb;
    fs.mkdirSync(path.join(home, '.codex'), {recursive: true});

    // 3a 极简：只有 skill-authoring + 1 篇基础规范
    const init = runScript(INIT, ['--repo', repo, '--home', home, '--minimal'], sb);
    assert.equal(init.code, 0, `--minimal 应成功\n${init.out}`);
    assert.match(init.stdout, /模式：--minimal/, `应明示极简模式\n${init.stdout}`);
    assert.deepEqual(
      fs.readdirSync(path.join(repo, 'skills'), {withFileTypes: true}).filter(e => e.isDirectory()).map(e => e.name),
      ['skill-authoring'],
      '极简模式只装 skill-authoring',
    );
    const minimalIndex = readJson(path.join(repo, 'knowledge', 'index.json'));
    assert.equal(minimalIndex.items.length, 1, '极简模式只登记 1 篇规范');
    // 不留死链：极简模式下 AGENTS.md 不应出现扩展技能的路由行
    const minimalAgents = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
    for (const name of DEFAULT_SKILLS.filter(n => n !== 'skill-authoring')) {
      assert.ok(!minimalAgents.includes(`skills/${name}/SKILL.md`), `极简模式 AGENTS.md 不应引用未安装的 ${name}`);
    }
    // 先建链并终验：极简态本身必须是绿的
    linkAndVerify(t, sb);

    // 3b 用户自己登记一条知识条目 + 写文档（升级时这条必须原样保留）
    const indexPath = path.join(repo, 'knowledge', 'index.json');
    const index = readJson(indexPath);
    const mine = {
      id: 'local.spec.my-own-note',
      title: '我自己的规范',
      path: 'knowledge/通用规范/我自己的规范.md',
      category: '通用规范',
      kind: 'spec',
      authority: 'canonical',
      scope: 'shared',
      status: 'active',
      summary: '用户自己写的一条规范，用于验证升级补齐全套时不丢失既有条目。',
      updatedAt: '2026-01-01',
    };
    index.items.push(mine);
    fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(repo, 'knowledge', '通用规范', '我自己的规范.md'), '# 我自己的规范\n\n正文。\n', 'utf8');

    // 3c 升级重跑：补齐技能与规范，并补登索引
    const upgrade = runScript(INIT, ['--repo', repo, '--home', home], sb);
    assert.equal(upgrade.code, 0, `升级重跑应成功\n${upgrade.out}`);
    // 记忆分层为首条基线规范，其余四篇补齐，共 5 篇。
    assert.match(upgrade.stdout, /\[merge\].*knowledge[\\/]+index\.json.*补登 4 条内置条目/, `应补登 4 条内置条目\n${upgrade.stdout}`);

    const upgraded = readJson(indexPath);
    const ids = upgraded.items.map(x => x.id);
    assert.ok(ids.includes(mine.id), '升级后用户自定义条目必须还在');
    assert.deepEqual(upgraded.items.find(x => x.id === mine.id), mine, '用户条目必须逐字保留');
    for (const id of ['general.spec.project-doc-system', 'general.method.multi-agent-review', 'engineering.method.root-cause']) {
      assert.ok(ids.includes(id), `升级后应补登内置条目 ${id}`);
    }
    assert.equal(new Set(ids).size, ids.length, '索引 id 不应重复');
    // 补登条目指向的文档必须真的落地（否则立刻变成孤儿/缺文件）
    for (const item of upgraded.items) {
      assert.ok(exists(path.join(repo, item.path)), `索引条目 ${item.id} 指向的文档不存在：${item.path}`);
    }
    const skillDirs = fs.readdirSync(path.join(repo, 'skills'), {withFileTypes: true}).filter(e => e.isDirectory()).map(e => e.name).sort();
    assert.deepEqual(skillDirs, [...DEFAULT_SKILLS].sort(), '升级后必须补齐 9 个核心技能');

    // 3d --force 刷新 AGENTS.md 路由表；原文件备份，用户条目依旧保留
    const force = runScript(INIT, ['--repo', repo, '--home', home, '--force'], sb);
    assert.equal(force.code, 0, `--force 重跑应成功\n${force.out}`);
    assert.ok(fs.readdirSync(repo).some(x => /^AGENTS\.md\.bak-\d{8}-\d{6}$/.test(x)), '--force 覆盖前应备份 AGENTS.md');
    const forcedIds = readJson(indexPath).items.map(x => x.id);
    assert.ok(forcedIds.includes(mine.id), '--force 覆盖索引时不得冲掉用户条目');
    const forcedAgents = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
    for (const name of DEFAULT_SKILLS.filter(n => n !== 'skill-authoring')) {
      assert.ok(forcedAgents.includes(`skills/${name}/SKILL.md`), `--force 后路由表应补上 ${name}`);
    }

    // 3e 升级后重新建链 + 终验必须 PASS
    //    --force 的备份是本次用例自己造出来的：守卫会把仓库内的 .bak-* 判为残留物（这是正确的），
    //    所以先把这次产生的备份移出仓库（移到沙盒 tmp 根，等同用户自己归档），再终验。
    let moved = 0;
    const evacuate = d => {
      for (const e of fs.readdirSync(d, {withFileTypes: true})) {
        const from = path.join(d, e.name);
        if (e.isDirectory()) {
          if (e.name !== '.git') evacuate(from);
        } else if (/\.bak-\d{8}-\d{6}$/.test(e.name)) {
          fs.renameSync(from, path.join(sb.dir, `evacuated-${moved++}-${e.name}`));
        }
      }
    };
    evacuate(repo);
    assert.ok(moved > 0, '--force 应留下备份放在这里验证『移出后绿、不移出红』');
    assert.ok(!fs.readdirSync(repo).some(x => x.includes('.bak-')), '移出后仓库根不应残留备份文件');
    linkAndVerify(t, sb);
  } finally {
    sb.cleanup();
  }
});

// ================================================================ Test 4 自定义分类 + 真源直驻 + 绑定锁

test('Test 4: 自定义分类 / 真源直驻不 ELOOP / 跨仓绑定锁拒绝改绑', t => {
  const sb = sandbox(t, 'custom');
  try {
    const {home} = sb;
    fs.mkdirSync(path.join(home, '.codex'), {recursive: true});
    const repo = path.join(sb.dir, 'repo-custom');

    // 4a 自定义分类：分类表、索引分类、物理目录三者必须自洽，且整个仓库能通过终验
    const init = runScript(INIT, ['--repo', repo, '--home', home, '--categories', '规范,研发'], sb);
    assert.equal(init.code, 0, `自定义分类初始化应成功\n${init.out}`);
    const cats = readJson(path.join(repo, 'config', 'categories.json')).categories;
    assert.deepEqual(Object.keys(cats), ['规范', '研发'], `分类表应以 --categories 为准，实际 ${JSON.stringify(Object.keys(cats))}`);
    const index = readJson(path.join(repo, 'knowledge', 'index.json'));
    for (const item of index.items) {
      assert.ok(['规范', '研发'].includes(item.category), `索引条目 ${item.id} 的分类 ${item.category} 不在自定义分类里`);
      assert.ok(exists(path.join(repo, item.path)), `索引条目 ${item.id} 的文档路径不存在：${item.path}`);
    }
    assert.ok(exists(path.join(repo, 'knowledge', '研发')), '应创建第二个分类目录');
    linkAndVerify(t, withRepo(sb, repo), ['--check-links']);

    // 4b 真源直驻：仓库根就是 ~/.agents。一个家目录只能绑定一个真源仓库，所以单独开一个沙盒测。
    const r2 = sandbox(t, 'resident');
    try {
      const rh = r2.home;
      fs.mkdirSync(path.join(rh, '.codex'), {recursive: true});
      const resident = path.join(rh, '.agents');
      fs.mkdirSync(resident, {recursive: true});
      const initResident = runScript(INIT, ['--repo', resident, '--home', rh], r2);
      assert.equal(initResident.code, 0, `真源直驻初始化应成功\n${initResident.out}`);
      assert.match(initResident.stdout, /真源直驻/, '应提示这是真源直驻模式');
      const residentOpts = withRepo(r2, resident);
      const resLink = runTool('skill-ctl.mjs', ['link', '--apply', '--home', rh], residentOpts);
      assert.equal(resLink.code, 0, `真源直驻建链应成功\n${resLink.out}`);
      assert.match(resLink.stdout, /位于真源仓库内，无需建链/, '直驻入口应被识别为「无需建链」');
      // 自指链接在 macOS / Linux 上会直接变成 ELOOP，在 Windows 上会解析成自己：两种都是错的
      assert.ok(!fs.lstatSync(path.join(resident, 'AGENTS.md')).isSymbolicLink(), '直驻时 AGENTS.md 绝不能被换成链接（自指即 ELOOP）');
      assert.ok(!fs.lstatSync(path.join(resident, 'skills', 'skill-authoring')).isSymbolicLink(), '直驻时技能目录绝不能被换成自指链接');
      assert.equal(fs.readdirSync(resident).filter(x => x.startsWith('AGENTS.md.bak-')).length, 0, '直驻时不得把自己备份成 .bak');
      // 其他工具入口仍应正常建链
      assert.ok(samePath(path.join(rh, '.codex', 'AGENTS.md'), path.join(resident, 'AGENTS.md')), '.codex/AGENTS.md 应指向直驻真源');
      const resVerify = runTool('skill-ctl.mjs', ['verify', '--home', rh, '--check-links'], residentOpts);
      assert.match(resVerify.stdout, /VERIFY: PASS/, `真源直驻终验应 PASS\n${resVerify.out}`);
      assert.ok(!/ELOOP/i.test(resVerify.out), '不应出现 ELOOP 自链错误');
    } finally {
      r2.cleanup();
    }

    // 4c 跨仓绑定锁：本家目录已绑定 repo-custom；另建一个仓库，未经 --force-rebind 必须拒绝改绑
    const bound = readJson(path.join(home, '.agents', 'config', 'local.json')).paths.assetRepo;
    assert.ok(samePath(bound, repo), '前置条件：家目录应已绑定 repo-custom');
    const entry = path.join(home, '.codex', 'AGENTS.md');
    assert.ok(samePath(entry, path.join(repo, 'AGENTS.md')), '前置条件：.codex 入口应指向 repo-custom');

    const other = path.join(sb.dir, 'repo-other');
    const initOther = runScript(INIT, ['--repo', other, '--home', home], sb);
    assert.equal(initOther.code, 0, `第二仓库初始化应成功\n${initOther.out}`);
    // 按键合并不得改写已有键：绑定必须仍是 repo-custom，否则绑定锁形同虚设
    const afterOtherInit = readJson(path.join(home, '.agents', 'config', 'local.json')).paths.assetRepo;
    assert.ok(samePath(afterOtherInit, repo), `init 按键合并不得改写已有的 paths.assetRepo（实际 ${afterOtherInit}）`);

    const otherOpts = withRepo(sb, other);
    const refused = runTool('skill-ctl.mjs', ['link', '--apply', '--home', home], otherOpts);
    assert.notEqual(refused.code, 0, `绑定不符时必须拒绝建链，实际退出码 ${refused.code}\n${refused.out}`);
    assert.match(refused.stdout + refused.stderr, /已绑定另一真源仓库/, `应明说家目录已绑定别的仓库\n${refused.out}`);
    assert.match(refused.out, /--force-rebind/, '应提示确需切换绑定加 --force-rebind');
    assert.ok(samePath(entry, path.join(repo, 'AGENTS.md')), '被拒绝后 .codex 入口不得被改绑到第二个仓库');

    // 预览（不带 --apply）不落盘，但要把「会被拒绝」说出来
    const preview = runTool('skill-ctl.mjs', ['link', '--home', home], otherOpts);
    assert.equal(preview.code, 0, `预览不应失败\n${preview.out}`);
    assert.match(preview.stdout, /--apply 会被拒绝/, '预览应提示 --apply 会被拒绝');
    assert.ok(samePath(entry, path.join(repo, 'AGENTS.md')), '预览不得改绑任何入口');

    // 显式 --force-rebind 才允许切换，切换后入口指向新仓库
    const rebind = runTool('skill-ctl.mjs', ['link', '--apply', '--home', home, '--force-rebind'], otherOpts);
    assert.equal(rebind.code, 0, `--force-rebind 应允许切换\n${rebind.out}`);
    assert.match(rebind.stdout, /--force-rebind 改绑/, '应打印改绑提示');
    assert.ok(samePath(entry, path.join(other, 'AGENTS.md')), '改绑后 .codex 入口应指向第二仓库');
  } finally {
    sb.cleanup();
  }
});

// ================================================================ Test 5 守卫反向证伪

test('Test 5: 守卫反向证伪——超预算 / 缺元数据 / 孤儿文档 / 未建链技能 / 已跟踪私有技能都必须变红', t => {
  const sb = sandbox(t, 'guard');
  try {
    const {home, repo} = sb;
    fs.mkdirSync(path.join(home, '.codex'), {recursive: true});
    const init = runScript(INIT, ['--repo', repo, '--home', home], sb);
    assert.equal(init.code, 0, `初始化应成功\n${init.out}`);
    // 基线必须先是绿的，否则下面的「变红」证明不了任何事
    linkAndVerify(t, sb);

    const restore = (file, original) => fs.writeFileSync(file, original, 'utf8');
    const agentsPath = path.join(repo, 'AGENTS.md');
    const agentsOriginal = fs.readFileSync(agentsPath, 'utf8');

    // 5a 超字符预算
    const govPath = path.join(repo, 'config', 'governance.json');
    const govOriginal = fs.readFileSync(govPath, 'utf8');
    const gov = JSON.parse(govOriginal);
    const localPath = path.join(home, '.agents', 'config', 'local.json');
    const localOriginal = fs.readFileSync(localPath, 'utf8');
    const local = JSON.parse(localOriginal);
    local.governance = {maxAgentsChars: 100000};
    fs.writeFileSync(localPath, `${JSON.stringify(local, null, 2)}\n`, 'utf8');
    const allowed = runTool('skill-ctl.mjs', ['verify', '--home', home], sb);
    assert.match(allowed.stdout, /VERIFY: PASS/, '本机 governance 显式覆盖应允许更高字符预算');
    local.governance.maxAgentsChars = 200;
    fs.writeFileSync(localPath, `${JSON.stringify(local, null, 2)}\n`, 'utf8');
    expectVerifyRed(sb, /AGENTS\.md 超预算：\d+ \/ 200 字符/, '本机 governance 显式覆盖应压过仓库预算');
    fs.writeFileSync(localPath, localOriginal, 'utf8');
    gov.governance.maxAgentsChars = 200;
    fs.writeFileSync(govPath, `${JSON.stringify(gov, null, 2)}\n`, 'utf8');
    expectVerifyRed(sb, /AGENTS\.md 超预算：\d+ \/ 200 字符/, 'AGENTS.md 超过字符预算');
    restore(govPath, govOriginal);
    linkAndVerify(t, sb); // 还原后必须回到绿

    // 5b 缺 agents/openai.yaml（中文元数据）
    const yamlPath = path.join(repo, 'skills', 'registry-first', 'agents', 'openai.yaml');
    const yamlOriginal = fs.readFileSync(yamlPath, 'utf8');
    fs.rmSync(yamlPath);
    expectVerifyRed(sb, /缺少技能元数据：skills\/registry-first\/agents\/openai\.yaml/, '技能缺 openai.yaml');
    restore(yamlPath, yamlOriginal);
    linkAndVerify(t, sb);

    // 5c 未登记的孤儿知识文档
    fs.writeFileSync(path.join(repo, 'knowledge', '通用规范', '未登记草稿.md'), '# 未登记草稿\n\n随手记的东西。\n', 'utf8');
    expectVerifyRed(sb, /知识库孤儿文档：knowledge\/通用规范\/未登记草稿\.md/, '存在未登记的知识文档');
    fs.rmSync(path.join(repo, 'knowledge', '通用规范', '未登记草稿.md'));
    linkAndVerify(t, sb);

    // 5d 新建技能但没建链：技能在仓库里，各工具目录看不见它
    const created = runTool('skill-ctl.mjs', ['new', 'unlinked-skill', '--scope', 'universal', '--home', home], sb);
    assert.equal(created.code, 0, `new 应成功\n${created.out}`);
    expectVerifyRed(sb, /unlinked-skill/, '新建技能未建链');
    assert.match(runTool('skill-ctl.mjs', ['verify', '--home', home], sb).stdout, /技能链接未就绪/, '应指出技能链接未就绪');
    fs.rmSync(path.join(repo, 'skills', 'unlinked-skill'), {recursive: true, force: true});
    linkAndVerify(t, sb);

    // 5e 私有技能已被 git add：.gitignore 对已跟踪文件无效，必须拦下
    const priv = runTool('skill-ctl.mjs', ['new', 'secret-thing', '--scope', 'private', '--home', home], sb);
    assert.equal(priv.code, 0, `私有技能应能新建\n${priv.out}`);
    assert.match(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), /^skills\/secret-thing\/$/m, '私有技能应自动加入 .gitignore', 'm');
    // 补齐占位符，避免「占位符」这一无关错误干扰本条判据
    const privMd = path.join(repo, 'skills', 'secret-thing', 'SKILL.md');
    const privYaml = path.join(repo, 'skills', 'secret-thing', 'agents', 'openai.yaml');
    fs.writeFileSync(privMd, fs.readFileSync(privMd, 'utf8').replace(/<一句话写清：什么任务用它、什么情况不用>/, '本机私有技能，用于验证守卫能拦住已被跟踪的私有内容。').replace(/# <中文显示名>/, '# 私有草稿').replace(/<[^>\n]+>/g, '本地校验'), 'utf8');
    fs.writeFileSync(privYaml, fs.readFileSync(privYaml, 'utf8').replace(/<中文显示名>/, '私有草稿').replace(/<一句话中文简介：做什么、什么时候用>/, '校验私有技能追踪状态'), 'utf8');
    // 私有技能只进 .agents 总库；这里只关心「已跟踪」的判据，其余错误与它无关
    runTool('skill-ctl.mjs', ['link', '--apply', '--home', home], sb);
    const git = (args, extraEnv = {}) =>
      spawnSync('git', ['-C', repo, '-c', 'core.autocrlf=false', ...args], {
        env: {...sb.env, ...extraEnv},
        encoding: 'utf8',
        timeout: 120000,
        windowsHide: true,
      });
    const gitAdd = git(['add', '-f', '--', 'skills/secret-thing']);
    assert.equal(gitAdd.status, 0, `git add -f 应成功（验证已跟踪状态）\n${gitAdd.stderr}`);
    const tracked = git(['ls-files', '--', 'skills/secret-thing']).stdout.trim();
    assert.ok(tracked.includes('SKILL.md'), '前置条件：私有技能应已被 Git 跟踪');
    expectVerifyRed(sb, /私有技能 skills\/secret-thing 仍被 Git 跟踪/, '私有技能已被 git add');
    // 取消跟踪后应回到绿
    const rmCached = git(['rm', '--cached', '-r', '-q', '--', 'skills/secret-thing']);
    assert.equal(rmCached.status, 0, `git rm --cached 应成功\n${rmCached.stderr}`);
    const afterUntrack = runTool('skill-ctl.mjs', ['verify', '--home', home], sb);
    assert.match(afterUntrack.stdout, /VERIFY: PASS/, `取消跟踪后应恢复 PASS\n${afterUntrack.out}`);
    fs.rmSync(path.join(repo, 'skills', 'secret-thing'), {recursive: true, force: true});

    // 兜底：还原所有被改的文件后终验必须回到绿
    assert.equal(fs.readFileSync(agentsPath, 'utf8'), agentsOriginal, 'AGENTS.md 不应被测试改动');
    linkAndVerify(t, sb);
  } finally {
    sb.cleanup();
  }
});

// ================================================================ Test 6 生态可见性清单的一致性

/**
 * 各生态清单共用的版本号真源。任何一处漏改都会在发版时把某个客户端卡在旧版本上，
 * 而磁盘上不会有任何报错——正是 registry-first 要消灭的那种「同一份清单散在多处」。
 */
const VERSION_MANIFESTS = [
  {file: 'package.json', read: j => j.version},
  {file: '.claude-plugin/plugin.json', read: j => j.version},
  {file: '.claude-plugin/marketplace.json', read: j => j.plugins[0].version},
  {file: '.codex-plugin/plugin.json', read: j => j.version},
  {file: '.cursor-plugin/plugin.json', read: j => j.version},
  {file: 'gemini-extension.json', read: j => j.version},
];

/** 读 SKILL.md frontmatter 里的顶层标量（只认本仓库用到的简写形式）。 */
function frontmatterScalar(text, key) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  if (lines[0].trim() !== '---') return null;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') break;
    if (/^\s/.test(lines[i])) continue;
    const m = new RegExp(`^${key}\\s*:\\s*(.*)$`).exec(lines[i]);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

/** Markdown 里的本地相对链接（跳过 http(s)、锚点、mailto 与行内代码）。 */
function localLinks(text) {
  const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, ' ');
  const out = [];
  for (const m of prose.matchAll(/\]\(\s*<?([^)\s>]+)>?\s*\)/g)) {
    const raw = m[1].trim();
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) continue;
    out.push(raw.split('#')[0]);
  }
  return out.filter(Boolean);
}

test('Test 6: 生态可见性清单一致——版本号单一真源、保留名与插件根布局、文档链接可达', t => {
  // 6a 版本号：六处清单 + SKILL.md frontmatter 必须完全一致
  const versions = VERSION_MANIFESTS.map(({file, read}) => ({file, version: read(readJson(path.join(ROOT, file)))}));
  const skillVersion = frontmatterScalar(fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8'), 'version');
  assert.ok(skillVersion, 'SKILL.md frontmatter 缺 version：技能自述版本也应与清单一致');
  versions.push({file: 'SKILL.md', version: skillVersion});
  const unique = [...new Set(versions.map(v => v.version))];
  assert.equal(unique.length, 1, `版本号必须完全一致，实际：${versions.map(v => `${v.file}=${v.version}`).join('，')}`);
  assert.match(unique[0], /^\d+\.\d+\.\d+$/, `版本号应为 x.y.z 语义版本，实际 ${unique[0]}`);

  // 6b Claude marketplace：名称、保留名与字段合法性
  const market = readJson(path.join(ROOT, '.claude-plugin/marketplace.json'));
  const plugin = readJson(path.join(ROOT, '.claude-plugin/plugin.json'));

  // 官方保留名（reserved names）+ 冒充官方名 + JS 对象成员名，一律不许碰
  const RESERVED = new Set([
    'claude-code-marketplace', 'claude-code-plugins', 'claude-plugins-official', 'anthropic-marketplace',
    'anthropic-plugins', 'agent-skills', 'anthropic-agent-skills', 'life-sciences', 'knowledge-work-plugins',
    'claude-for-legal', 'claude-for-financial-services', 'financial-services-plugins', 'first-party-plugins',
    'claude-tag-plugins', 'claude-community', 'claude-plugins-community', 'healthcare',
    'anthropic-plugin-directory', 'claude-plugin-directory', 'inline', 'builtin', 'skills-dir', 'synced',
    'claude-plugin-test', 'org', 'org-provisioned', 'unknown',
    'constructor', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'toString', 'valueOf',
    // 下载目录形如 <owner>-<repo>，与仓库自身同名会与「已注册 marketplace 的下载文件夹」撞名
    'muzlin00-sketch-agent-system-bootstrap',
  ]);
  const marketName = market.name;
  assert.ok(!RESERVED.has(marketName), `marketplace.name 撞了保留名：${marketName}`);
  assert.ok(!/^claude-|^claudeai-|^anthropic/i.test(marketName), `marketplace.name 不得以 claude-/claudeai-/anthropic 开头：${marketName}`);
  assert.match(marketName, /^[A-Za-z0-9][A-Za-z0-9._-]*$/, `marketplace.name 只允许字母数字 . _ -，且以字母数字开头：${marketName}`);
  assert.ok(!marketName.includes('..'), 'marketplace.name 不得包含 ..');
  // 同一校验也适用于插件名与 plugin.json 的 name
  for (const n of [plugin.name, market.plugins[0].name]) {
    assert.ok(!RESERVED.has(n), `插件名撞了保留名：${n}`);
    assert.ok(!/^claude-|^anthropic/i.test(n), `插件名不得以 claude-/anthropic 开头：${n}`);
  }
  assert.equal(market.plugins[0].name, plugin.name, 'marketplace 条目名必须与 plugin.json 的 name 一致');
  assert.equal(market.plugins[0].source, './', 'source 必须指向插件根 "./"');
  assert.equal(plugin.name, 'agent-system-bootstrap');

  // 未知字段：Claude Code 只会告警不报错，所以这里按官方文档的字段表逐层核对
  const MARKET_TOP = new Set(['name', 'owner', 'plugins', '$schema', 'description', 'version', 'metadata', 'forceRemoveDeletedPlugins', 'allowCrossMarketplaceDependenciesOn', 'renames']);
  // 条目可用字段 = plugin.json 全部字段 + 条目自身独有字段
  const PLUGIN_FIELDS = new Set(['$schema', 'name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'metadata', 'icon', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl', 'defaultEnabled', 'engines', 'dependencies', 'network', 'userConfig', 'types', 'channels', 'skills', 'commands', 'agents', 'hooks', 'mcpServers', 'lspServers', 'outputStyles', 'workflows', 'experimental']);
  const ENTRY_ONLY = new Set(['source', 'category', 'tags', 'strict', 'relevance', 'headers', 'headersHelper']);
  const unknownTop = Object.keys(market).filter(k => !MARKET_TOP.has(k));
  assert.deepEqual(unknownTop, [], `marketplace.json 顶层有未知字段（会触发 Unknown field 告警）：${unknownTop.join('、')}`);
  const unknownEntry = Object.keys(market.plugins[0]).filter(k => !PLUGIN_FIELDS.has(k) && !ENTRY_ONLY.has(k));
  assert.deepEqual(unknownEntry, [], `marketplace 条目有未知字段：${unknownEntry.join('、')}`);
  const unknownPlugin = Object.keys(plugin).filter(k => !PLUGIN_FIELDS.has(k));
  assert.deepEqual(unknownPlugin, [], `plugin.json 有未知字段：${unknownPlugin.join('、')}`);
  assert.ok(plugin.description.length <= 250, `plugin.json 的 description 应在 250 字符内以便市场卡片完整展示，实际 ${plugin.description.length}`);
  assert.ok(market.owner && market.owner.name, 'marketplace 必须有 owner.name');
  assert.ok(market.description, 'marketplace 必须有 description（否则 validate 告警）');

  // 6c 插件根布局：不得出现会遮蔽根 SKILL.md 的顶层 skills/，也不得写 skills 字段
  assert.ok(!fs.existsSync(path.join(ROOT, 'skills')), '仓库根不得存在 skills/ 目录：它会遮蔽插件根的 SKILL.md 单技能加载');
  assert.ok(exists(path.join(ROOT, 'SKILL.md')), '仓库根必须有 SKILL.md（单技能入口）');
  for (const f of ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
    assert.ok(!('skills' in readJson(path.join(ROOT, f))), `${f} 不得写 skills 字段（会改变默认扫描路径，破坏根 SKILL.md 单技能加载）`);
  }
  // 各客户端清单都必须能独自说明「技能在根目录」
  assert.equal(readJson(path.join(ROOT, '.codex-plugin/plugin.json')).skills, './', '.codex-plugin/plugin.json 的 skills 必须指向根目录');
  assert.equal(readJson(path.join(ROOT, '.cursor-plugin/plugin.json')).skills, './', '.cursor-plugin/plugin.json 的 skills 必须指向根目录');
  const codexInterface = readJson(path.join(ROOT, '.codex-plugin/plugin.json')).interface;
  for (const key of ['displayName', 'shortDescription', 'longDescription', 'developerName', 'category', 'capabilities', 'websiteURL', 'defaultPrompt']) {
    assert.ok(key in codexInterface, `.codex-plugin 的 interface 缺 ${key}`);
  }
  assert.equal(codexInterface.developerName, 'Mooz');
  assert.ok(Array.isArray(codexInterface.defaultPrompt) && codexInterface.defaultPrompt.length > 0, 'defaultPrompt 应为非空数组');
  // agents/ 下不得出现 .md：Claude Code 会把 agents/*.md 当成 Claude Subagent 扫描
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'agents')).filter(f => f.endsWith('.md')), [], 'agents/ 下不得有 .md（会被当成 Claude Subagent）');

  // 6d CITATION.cff：可被 GitHub 解析的最小结构
  const cff = fs.readFileSync(path.join(ROOT, 'CITATION.cff'), 'utf8');
  assert.match(cff, /^cff-version:\s*1\.\d+\.\d+/m, 'CITATION.cff 缺 cff-version');
  assert.match(cff, /^message:/m, 'CITATION.cff 缺 message');
  assert.match(cff, /^title:/m, 'CITATION.cff 缺 title');
  assert.match(cff, /^authors:/m, 'CITATION.cff 缺 authors');
  assert.match(cff, new RegExp(`^version:\\s*${unique[0].replace(/\./g, '\\.')}$`, 'm'), 'CITATION.cff 的 version 必须与 package.json 一致');
  assert.match(cff, /^license:\s*MIT$/m, 'CITATION.cff 的 license 应为 MIT');

  // 6e llms.txt：符合 llmstxt.org 的必需结构（H1 + blockquote 摘要 + 带链接的 H2 小节）
  const llms = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8');
  const firstNonEmpty = llms.split('\n').find(l => l.trim());
  assert.match(firstNonEmpty, /^# \S/, 'llms.txt 首个非空行必须是 H1');
  assert.match(llms, /^>\s+\S/m, 'llms.txt 必须有 blockquote 摘要');
  const h2 = llms.match(/^## .+$/gm) || [];
  assert.ok(h2.length >= 2, `llms.txt 至少要有 Docs/Key Facts 等 H2 小节，实际 ${h2.length} 个`);
  assert.match(llms, /^## Docs$/m, 'llms.txt 缺 ## Docs 小节');
  // FAQ 覆盖开发者最常问 AI 的几类问题
  for (const q of ['keep CLAUDE.md', 'bloating', 'different from superpowers', 'private project skills', 'without installing', 'overwrite']) {
    assert.ok(llms.includes(q), `llms.txt 的 FAQ 覆盖不足，缺问题片段：${q}`);
  }
  // 指向 GitHub 的链接必须是真实存在的路径（原样检查仓库内的相对部分）
  const llmsUrls = [...llms.matchAll(/\]\((https:\/\/github\.com\/muzlin00-sketch\/agent-system-bootstrap\/(?:blob|tree)\/main\/([^)\s#]+))\)/g)].map(m => m[2]);
  assert.ok(llmsUrls.length >= 5, `llms.txt 应链接到主要文档，实际 ${llmsUrls.length} 条`);
  for (const rel of llmsUrls) {
    assert.ok(exists(path.join(ROOT, rel)), `llms.txt 链接指向不存在的文件：${rel}`);
  }

  // 6f 文档链接可达性
  //   README.md / README.en.md 是仓库内浏览的入口，必须用相对链接，且在仓库里真实存在。
  //   llms.txt 会被搜索代理从任意位置抓取，相对路径无从解析（llmstxt.org 为此提供了 Base URL），
  //   所以它统一用绝对链接；这些绝对链接的仓库内路径已在 6e 里逐条核对过存在性。
  for (const doc of ['README.md', 'README.en.md']) {
    const text = fs.readFileSync(path.join(ROOT, doc), 'utf8');
    const links = localLinks(text);
    assert.ok(links.length > 0, `${doc} 里没有任何本地相对链接`);
    for (const rel of links) {
      assert.ok(exists(path.join(ROOT, rel)), `${doc} 的本地链接指向不存在的文件：${rel}`);
    }
  }
  // llms.txt 里不得出现相对链接（否则抓取方会解析到错误地址）
  assert.deepEqual(localLinks(llms), [], `llms.txt 不应含相对链接（抓取方无法解析）：${localLinks(llms).join('、')}`);
  // 中英 README 必须互相可达
  assert.ok(localLinks(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')).includes('README.en.md'), 'README.md 顶部应链接到 README.en.md');
  assert.ok(localLinks(fs.readFileSync(path.join(ROOT, 'README.en.md'), 'utf8')).includes('README.md'), 'README.en.md 顶部应链接回 README.md');

  // 6g 四种安装方式在文档里都有一键命令（生态可见性的承诺必须与文档一致）
  const zh = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  for (const cmd of [
    'npx skills add muzlin00-sketch/agent-system-bootstrap -g',
    '/plugin marketplace add muzlin00-sketch/agent-system-bootstrap',
    '/plugin install agent-system-bootstrap@agent-system-bootstrap-marketplace',
    'git clone https://github.com/muzlin00-sketch/agent-system-bootstrap.git ~/.agents/skills/agent-system-bootstrap',
  ]) {
    assert.ok(zh.includes(cmd), `README.md 的安装矩阵缺这条命令：${cmd}`);
  }
  assert.ok(zh.includes('agent-system-bootstrap.zip'), 'README.md 应给出离线压缩包下载方式');
});

// ================================================================ Test 7 自繁殖重打包闭环

test('Test 7: 外层打包可在解压后运行；二次 bundle 排除私人内容并可在新仓安装', t => {
  const sb = sandbox(t, 'repack');
  try {
    const out1 = path.join(sb.dir, 'release1');
    const pack1 = run(path.join(ROOT, 'scripts', 'package-release.mjs'), ['--out', out1], sb);
    assert.equal(pack1.code, 0, `外层封装应成功\n${pack1.out}`);
    const zip1 = path.join(out1, 'agent-system-bootstrap.zip');
    assert.ok(exists(zip1), '外层 ZIP 应存在');
    assert.ok(exists(`${zip1}.sha256`), '外层 .sha256 应存在');
    assert.equal(
      crypto.createHash('sha256').update(fs.readFileSync(zip1)).digest('hex'),
      fs.readFileSync(`${zip1}.sha256`, 'utf8').trim().split(/\s+/)[0],
      '外层包校验和应可核对',
    );
    const listing1 = spawnSync('unzip', ['-Z1', zip1], {encoding: 'utf8', windowsHide: true});
    assert.equal(listing1.status, 0, `unzip 列表应成功\n${listing1.stderr}`);
    const zipNames1 = listing1.stdout.trim().split(/\r?\n/);
    assert.ok(zipNames1.every(name => name.startsWith('agent-system-bootstrap/')), 'ZIP 必须保留唯一最外层目录');
    assert.ok(zipNames1.includes('agent-system-bootstrap/package.json'), '解压后保留版本元数据');
    assert.ok(zipNames1.includes('agent-system-bootstrap/scripts/package-release.mjs'), '解压后保留打包脚本');
    assert.ok(zipNames1.includes('agent-system-bootstrap/SHA256SUMS'), '包内自带校验清单');
    assert.ok(!zipNames1.some(name => /(^|\/)(tests|\.github|\.git)\//.test(name) || name.endsWith('/.git')), '外层不夹带工程目录');

    // 解压到隔离沙盒 A，从解压目录再打一次包，防止 zip 丢失 package.json 或脚本依赖。
    const a = sandbox(t, 'unpack-a');
    try {
      const unpack = spawnSync('unzip', ['-q', zip1, '-d', a.repo], {encoding: 'utf8', windowsHide: true});
      assert.equal(unpack.status, 0, `解压外层包应成功\n${unpack.stderr}`);
      const installedSkill = path.join(a.repo, 'agent-system-bootstrap');
      const outA = path.join(a.dir, 'release-a');
      const packA = run(path.join(installedSkill, 'scripts', 'package-release.mjs'), ['--out', outA], {...a, cwd: a.repo});
      assert.equal(packA.code, 0, `解压后的技能应能再次运行 package-release\n${packA.out}`);
      const zipA = path.join(outA, 'agent-system-bootstrap.zip');
      assert.ok(exists(zipA), '解压后再次打包应产生 ZIP');

      // 用解压出的技能初始化 Repo A，并加入一个私有技能和一条不公开的业务知识文档。
      const userRepo = path.join(a.dir, 'repo-a');
      const initA = run(path.join(installedSkill, 'scripts', 'init-scaffold.mjs'), ['--repo', userRepo, '--home', a.home], a);
      assert.equal(initA.code, 0, `解压出的 init-scaffold 应可初始化\n${initA.out}`);
      const privateName = 'private-team-only';
      const privateSkill = path.join(userRepo, 'skills', privateName);
      fs.mkdirSync(path.join(privateSkill, 'agents'), {recursive: true});
      fs.writeFileSync(
        path.join(privateSkill, 'SKILL.md'),
        '---\nname: private-team-only\ndescription: 私有技能，仅本机使用。\nscope: personal\nmetadata:\n  visibility: private\n---\n\n# Private team skill\n\nPRIVATE_BODY_SENTINEL\n',
        'utf8',
      );
      fs.writeFileSync(path.join(privateSkill, 'agents', 'openai.yaml'), 'interface:\n  display_name: "私有技能"\n  short_description: "不应分发"\n  default_prompt: "不应分发"\n', 'utf8');
      fs.appendFileSync(path.join(userRepo, '.gitignore'), `\nskills/${privateName}/\n`, 'utf8');
      const privateDocName = '个人业务档案.md';
      fs.writeFileSync(path.join(userRepo, 'knowledge', '通用规范', privateDocName), '# 个人业务档案\n\nPRIVATE_KNOWLEDGE_SENTINEL\n', 'utf8');
      const fakeIndex = readJson(path.join(userRepo, 'knowledge', 'index.json'));
      fakeIndex.items.push({
        id: 'local.spec.private-team-only',
        title: '个人业务档案',
        path: `knowledge/通用规范/${privateDocName}`,
        category: '通用规范',
        kind: 'spec',
        authority: 'canonical',
        scope: 'local',
        status: 'active',
        summary: '验证私有资料不会进入二次分发包。',
        updatedAt: '2026-12-16',
      });
      fs.writeFileSync(path.join(userRepo, 'knowledge', 'index.json'), `${JSON.stringify(fakeIndex, null, 2)}\n`, 'utf8');

      const linkA = run(path.join(userRepo, 'tools', 'skill-ctl.mjs'), ['link', '--apply', '--home', a.home], {...a, repo: userRepo});
      assert.equal(linkA.code, 0, `Repo A link --apply 应成功\n${linkA.out}`);
      const verifyA = run(path.join(userRepo, 'tools', 'skill-ctl.mjs'), ['verify', '--home', a.home], {...a, repo: userRepo});
      assert.equal(verifyA.code, 0, `Repo A verify 应成功\n${verifyA.out}`);
      assert.match(verifyA.stdout, /VERIFY: PASS/, 'Repo A 应通过终验');
      const linkedOut = path.join(a.dir, 'out-link');
      const linkedTarget = path.join(userRepo, 'tools', 'bootstrap-assets');
      fs.symlinkSync(linkedTarget, linkedOut, WIN ? 'junction' : 'dir');
      const selfOut = run(path.join(userRepo, 'tools', 'skill-ctl.mjs'), ['bundle', '--out', linkedOut], {...a, repo: userRepo});
      assert.notEqual(selfOut.code, 0, '符号链接指向治理仓库时必须拒绝输出');
      assert.match(selfOut.stderr, /--out 不能位于源目录内部/, '应明确提示链接输出位于源目录内');
      const blockedZip = path.join(a.dir, 'blocked-zip');
      fs.mkdirSync(path.join(blockedZip, 'agent-system-bootstrap.zip'), {recursive: true});
      const dirOut = run(path.join(userRepo, 'tools', 'skill-ctl.mjs'), ['bundle', '--out', blockedZip, '--force'], {...a, repo: userRepo});
      assert.notEqual(dirOut.code, 0, '目标 ZIP 是目录时必须拒绝覆盖');
      assert.match(dirOut.stderr, /目标路径是目录，拒绝覆盖/, '应指出目录目标拒绝覆盖');
      const blockedSum = path.join(a.dir, 'blocked-sum');
      fs.mkdirSync(path.join(blockedSum, 'agent-system-bootstrap.zip.sha256'), {recursive: true});
      const sumOut = run(path.join(userRepo, 'tools', 'skill-ctl.mjs'), ['bundle', '--out', blockedSum, '--force'], {...a, repo: userRepo});
      assert.notEqual(sumOut.code, 0, '目标校验文件是目录时必须拒绝覆盖');
      assert.match(sumOut.stderr, /目标路径是目录，拒绝覆盖/, '应拒绝把目录当成校验文件输出');
      const restoreMarker = fs.readFileSync(path.join(userRepo, 'tools', 'skill-ctl.mjs'));
      const restoreGen = fs.readFileSync(path.join(userRepo, 'tools', 'gen-readme.mjs'));
      fs.writeFileSync(path.join(userRepo, 'tools', 'skill-ctl.mjs'), `${restoreMarker}\n// drift-skill-ctl\n`, 'utf8');
      fs.writeFileSync(path.join(userRepo, 'tools', 'gen-readme.mjs'), `${restoreGen}\n// drift-gen-readme\n`, 'utf8');
      const driftOut = path.join(a.dir, 'drift');
      const drift = run(path.join(userRepo, 'tools', 'skill-ctl.mjs'), ['bundle', '--out', driftOut], {...a, repo: userRepo});
      assert.notEqual(drift.code, 0, '被改动的框架文件应拒绝分发');
      assert.match(drift.stderr, /tools\/skill-ctl\.mjs/, '指纹异常应列出 skill-ctl');
      assert.match(drift.stderr, /tools\/gen-readme\.mjs/, '指纹异常应一次列出 gen-readme');
      fs.writeFileSync(path.join(userRepo, 'tools', 'skill-ctl.mjs'), restoreMarker);
      fs.writeFileSync(path.join(userRepo, 'tools', 'gen-readme.mjs'), restoreGen);

      // 从 Repo A 触发 bundle（转发到 pack-framework），二次分发的 ZIP 不应携带私人材料。
      const outB = path.join(a.dir, 'release-b');
      const bundleA = run(path.join(userRepo, 'tools', 'skill-ctl.mjs'), ['bundle', '--out', outB], {...a, repo: userRepo});
      assert.equal(bundleA.code, 0, `Repo A bundle 应成功\n${bundleA.out}`);
      const zipB = path.join(outB, 'agent-system-bootstrap.zip');
      assert.ok(exists(zipB), '二次 bundle 应生成 ZIP');
      const listingB = spawnSync('unzip', ['-Z1', zipB], {encoding: 'utf8', windowsHide: true});
      assert.equal(listingB.status, 0, `二次 ZIP 列表应成功\n${listingB.stderr}`);
      const namesB = listingB.stdout.trim().split(/\r?\n/);
      assert.ok(namesB.some(name => name === 'agent-system-bootstrap/SKILL.md'), '二次包应含引导技能');
      assert.ok(namesB.some(name => name === 'agent-system-bootstrap/templates/tool-pack-framework.mjs.tmpl'), '二次包应含打包模板');
      assert.ok(namesB.some(name => name === 'agent-system-bootstrap/templates/skill-package-distribution-SKILL.md.tmpl'), '二次包应含第九技能模板');
      assert.ok(namesB.some(name => name === 'agent-system-bootstrap/templates/doc-package-distribution.md.tmpl'), '二次包应含第五规范模板');
      assert.ok(namesB.includes('agent-system-bootstrap/tools/skill-ctl.mjs'), '二次包应含治理工具');
      assert.ok(namesB.includes('agent-system-bootstrap/config/categories.json'), '二次包应含分类配置');
      assert.ok(namesB.includes('agent-system-bootstrap/scripts/init-scaffold.mjs'), '二次包应含初始化器');
      assert.ok(namesB.every(name => name.startsWith('agent-system-bootstrap/')), '二次包仍必须保留唯一最外层目录');
      const forbidden = [
        `agent-system-bootstrap/${privateName}/SKILL.md`,
        `agent-system-bootstrap/${privateSkill}/SKILL.md`,
        `agent-system-bootstrap/${privateDocName}`,
        'agent-system-bootstrap/knowledge/通用规范/个人业务档案.md',
        'agent-system-bootstrap/config/local.json',
      ];
      for (const name of forbidden) assert.ok(!namesB.includes(name), `二次包不得包含私有材料：${name}`);
      const scanB = spawnSync('unzip', ['-p', zipB], {encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024});
      assert.equal(scanB.status, 0, `读取二次 ZIP 内容应成功\n${scanB.stderr}`);
      assert.ok(!scanB.stdout.includes('PRIVATE_BODY_SENTINEL'), '二次包内容不得含私有技能正文');
      assert.ok(!scanB.stdout.includes('PRIVATE_KNOWLEDGE_SENTINEL'), '二次包内容不得含个人知识正文');
      assert.ok(!scanB.stdout.includes('private-team-only'), '二次包不得含私有技能标识');

      // 全新沙盒 B：从二次包解压，重新初始化、建链、终验。
      const b = sandbox(t, 'unpack-b');
      try {
        const unpackB = spawnSync('unzip', ['-q', zipB, '-d', b.repo], {encoding: 'utf8', windowsHide: true});
        assert.equal(unpackB.status, 0, `解压二次包应成功\n${unpackB.stderr}`);
        const installedB = path.join(b.repo, 'agent-system-bootstrap');
        const repoB = path.join(b.dir, 'repo-b');
        const initB = run(path.join(installedB, 'scripts', 'init-scaffold.mjs'), ['--repo', repoB, '--home', b.home], b);
        assert.equal(initB.code, 0, `二次包 init-scaffold 应成功\n${initB.out}`);
        const linkB = run(path.join(repoB, 'tools', 'skill-ctl.mjs'), ['link', '--apply', '--home', b.home], {...b, repo: repoB});
        assert.equal(linkB.code, 0, `二次包 link --apply 应成功\n${linkB.out}`);
        const verifyB = run(path.join(repoB, 'tools', 'skill-ctl.mjs'), ['verify', '--home', b.home], {...b, repo: repoB});
        assert.equal(verifyB.code, 0, `二次包 verify 应成功\n${verifyB.out}`);
        assert.match(verifyB.stdout, /VERIFY: PASS/, '二次包生成的仓库应通过终验');
        const verifyScript = spawnSync('unzip', ['-p', zipB, 'agent-system-bootstrap/SHA256SUMS'], {encoding: 'utf8', windowsHide: true});
        assert.equal(verifyScript.status, 0, '应可读取包内校验清单');
        for (const line of verifyScript.stdout.trim().split(/\r?\n/)) {
          const m = /^([0-9a-f]{64})  (.+)$/.exec(line);
          assert.ok(m, `SHA256SUMS 行格式正确：${line}`);
          const p = path.join(installedB, ...m[2].split('/'));
          assert.ok(exists(p), `二次包校验项应存在：${m[2]}`);
          assert.equal(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'), m[1], `SHA256SUMS 校验失败：${m[2]}`);
        }
      } finally {
        b.cleanup();
      }
    } finally {
      a.cleanup();
    }
  } finally {
    sb.cleanup();
  }
});
