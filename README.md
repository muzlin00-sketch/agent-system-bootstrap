<div align="center">

# agent-system-bootstrap

**给你的 AI 装一副自有资产外骨骼。**

只读盘点 · 唯一真源 · 三层记忆漏斗 · 确定性守卫 · 九大工程治理支柱

[![CI](https://github.com/muzlin00-sketch/agent-system-bootstrap/actions/workflows/ci.yml/badge.svg)](https://github.com/muzlin00-sketch/agent-system-bootstrap/actions/workflows/ci.yml)
[![Node >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-3c873a?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](#设计取舍)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.en.md) | 简体中文 · [设计理念](#设计理念) · [架构与内置底座](#改造后的架构长什么样) · [快速上手](#快速上手) · [安全承诺](#五阶段安全改造承诺)

</div>

---

## English TL;DR

`agent-system-bootstrap` is a zero-dependency AI skill that turns a messy multi-tool setup — several agents, each with its own copy of global prompts and skills, drifting apart — into **one canonical source of truth**, a layered memory funnel, deterministic guards, and nine engineering pillars. It scans read-only first, asks you to approve the blueprint, backs up every original file as `.bak-<timestamp>` (never deletes), then links each tool's entry to the canonical repo and verifies everything.

Architecture over templates: the ceiling is your judgment, not a fixed formula. It ships no bloated bundle of unfamiliar skills — it ships the machinery to grow your own. Node.js `>= 18`, no npm install, MIT licensed.

## 设计理念

多工具环境的问题几乎都一样：每个 AI 客户端都想当老大，于是全局提示词在每个工具目录里各存一份，改了一处漏两处；技能同名不同版本，哪份生效取决于你今天开了哪个工具；真正值钱的经验埋在对话里，换个会话就消失；谁也不清楚现在到底哪条规则在起作用。

大部分「解决方案」走向两个极端：

- **塞一个几百个技能的预制菜全家桶**。装完感觉能力暴涨，实际是几十个你不认识、也不会用的技能常驻上下文，触发词互相打架，改一个还要读懂别人的架构。技能数量不等于能力。
- **只解决「同步」**。把文件从 A 拷到 B，把仓库 clone 过去。它确实让文件一致了，但一致的内容依然没有结构、没有预算、没有守卫，分叉只是被搬运到了更多机器上。

**这套框架的选择是：架构优先。** 它不替你写业务技能，它给你一套机制——唯一真源、分层判据、字符预算、确定性守卫、按任务路由——让你自己的判断力成为上限。

**上限取决于人的审美与判断，而非死公式与模板。** 模板只负责把「地基」浇平：目录怎么分、规则放第几层、守卫在哪卡、什么时候必须停下来问人。地基之上长什么，取决于你对自己工作流的理解。所以这里的每一份内置规范都在写**取向判据**——遇到什么情况怎么判断、例外从哪里走——而不是塞给你一长串「必须/禁止」的死词表。死词表今天能拦住错误，明天就拦住正确。

**最终产物是一副自有资产外骨骼**：你不再依赖某个工具的提示词目录，也不再依赖这个引导技能。改造完成后，那套工具链就在你自己的仓库里，按你的规范运转。

### 三个反复出现的问题，各有一个机制在管

| 你遇到的问题 | 这套框架的对策 |
|---|---|
| 同一份规则改了三次，只有一处生效 | **唯一真源**：实体只在一处，各工具目录里全是链接 |
| 全局提示词越写越长，越写越没人看 | **字符预算 + 三层记忆漏斗**：常驻只留红线与路由，流程下沉技能，长文沉到知识库 |
| 「AI 说它改好了」，其实守卫没过 | **确定性守卫**：`verify` 一条命令，坏了就非 0 退出，人不用记 |

## 改造后的架构长什么样

改造完成后，机器上只有**一份**全局提示词、**一份**技能目录是实体，全在<u>你自己的仓库</u>里；各 AI 工具目录下的入口都是指向它的链接。

```text
~/agent-assets/                       ← 你的真源仓库（位置由你定，推荐独立目录）
├── AGENTS.md                         全局红线与路由，受字符预算约束（默认 12288）
├── config/
│   ├── categories.json               知识分类表：唯一权威源，生成器与守卫都读它
│   ├── governance.json               预算阈值：maxAgentsChars / maxRuleChars
│   └── governance.example.json       本机配置的参考示例（对照着写 ~/.agents/config/local.json）
├── skills/                           技能真源，一个技能一个目录
│   ├── skill-authoring/              9 个核心底座技能（见下表）
│   │   ├── SKILL.md
│   │   └── agents/openai.yaml        中文显示名与触发说明
│   └── ...
├── knowledge/
│   ├── index.json                    知识库唯一机器索引（字段校验 + 孤儿文档检测）
│   └── <分类>/                       奠基规范与长文
├── tools/
│   ├── skill-ctl.mjs                 新建 / 分类 / 审计 / 建链 / 终验
│   ├── check-all.mjs                 五组硬断言
│   └── gen-readme.mjs                目录生成（不许手改）
└── .githooks/pre-push                推送前自动跑守卫

~/.agents/skills/<技能>      ──▶ 链接到 ~/agent-assets/skills/<技能>
~/.codex/skills/<技能>       ──▶ 同上（工具自带的 .system 原样保留）
~/.claude/CLAUDE.md          ──▶ 链接到 ~/agent-assets/AGENTS.md
~/.dsh/skills/<技能>         ──▶ 同上
~/.agents/config/local.json  本机名单与绑定登记（凭据物理隔离在这里，不进任何仓库）
```

上面这棵树是改造完成后**你自己的**资产仓库。本引导仓库自身的 `tests/`、`.github/`、`package.json` 等工程文件只用于本包开发自检：它们既不会被复制进你的新资产仓库，也不影响你把本仓库直接 clone 进技能目录使用。

**为什么凭据一定要在 `~/.agents/config/`**：判断标准只有一条——能不能给同事看。账号、token、私钥、内部主机与私有项目名属于「换台机器就该不存在」的东西，它们只活在 git 之外的本机配置里，仓库正文里只写键名与取用方式。这不是洁癖，是因为一旦泄漏就无法收回。

### 三层记忆漏斗

内容放错层，是体系烂掉的最常见原因。三条判据，一条一个去处：

| 内容 | 放在哪 | 判据 |
|---|---|---|
| 每次会话都必须遵守的红线、总路由 | `AGENTS.md` | 违反的后果不可逆，或几乎每个任务都相关 |
| 只在某类任务里用的可执行流程 | `skills/<name>/` | 需要有步骤、参数与验收标准 |
| 原理、参数表、案例、排障记录 | `knowledge/` + `index.json` 登记 | 描述性内容，需要时查阅，不常驻上下文 |

下沉时**在原位置留一句能点开的指针**，不要直接删掉规则——删掉之后没人知道它曾经存在过。

### 九个核心底座技能

脚手架默认装的是完整底座，不是空壳。它们不解决具体业务，而是让「长期维护」这件事本身变得可行：

| 技能 | 解决什么 |
|---|---|
| `skill-authoring` | 技能与知识库怎么维护：归属判定、中文元数据、分层放置、守卫收尾 |
| `project-doc-system` | 业务仓库的文档体系：寿命分层、七段骨架、`路径#符号` 索引、陷阱清单 |
| `architecture-first` | 动手前划触碰面、单推方案、锁翻车底线；修缺陷时治一整类 |
| `registry-first` | 清单只留一份真源，由它生成或派发，消灭多处硬编码与双份维护 |
| `agent-decision-boundary` | 判断留给模型、护栏留给系统，反死词表与机械填空 |
| `subagent-collaboration` | 多代理怎么分工、怎么写任务书、并发写域与交付验收 |
| `feature-review` | 换人换上下文盲审，防「改弱断言自我放行」，结论必须落地 |
| `continuous-evolution` | 收尾清同步债，纠错先辨前提错还是做法错，教训分级沉淀 |
| `package-distribution` | 物理分包、幂等安装与回滚、跨平台压缩与双层校验 |

配套 5 篇基石规范沉在 `knowledge/`：记忆分层与编写取向、项目文档体系、工程设计与同类根治、多代理委托与异源盲审、分发包设计与安装器。它们如何互相咬合成闭环，见 [九大支柱如何协同](references/architecture-pillars.md)。

**只想要一个干净的收纳柜？** 加 `--minimal`，只装 `skill-authoring` 与 1 篇基础规范，`AGENTS.md` 里也不会渲染指向不存在技能的架构路由行（不留死链）。之后随时不带 `--minimal` 重跑即可补齐——已有的自定义条目与分类都会原样保留。

## 快速上手

四种安装方式，任选其一——它们装进去的是同一个技能，区别只在由谁托管、怎么更新。

| 方式 | 适合谁 | 更新方式 |
|---|---|---|
| **一键通用安装**（`skills.sh` 生态，75+ 客户端） | 想用一条命令装到多个客户端 | `npx skills update` |
| **Claude Code 原生插件市场** | 与 Claude Code 的插件、版本管理一起走 | `/plugin` 里更新 |
| **纯 Git Clone** | 不想引入任何工具链 | `git pull` |
| **Release 离线压缩包** | 离线机器、或者不想碰 git | 重新下载（可校验） |

### 方式 1：一键通用安装（75+ Agents，`skills.sh` 生态）

```bash
npx skills add muzlin00-sketch/agent-system-bootstrap -g
```

这个生态的扫描顺序里，**仓库根的 `SKILL.md` 是第一顺位**，所以不需要任何生成步骤。（`npx skills` 本身要求 Node.js 22.20 或更新。）

### 方式 2：Claude Code 原生插件市场

```text
/plugin marketplace add muzlin00-sketch/agent-system-bootstrap
/plugin install agent-system-bootstrap@agent-system-bootstrap-marketplace
```

这里刻意**不建顶层 `skills/` 目录、也不写 `skills` 字段**：Claude Code 的规则是「插件根有 `SKILL.md`、没有 `skills/` 目录、也没有 `skills` 键时，根目录的 `SKILL.md` 直接作为一个技能加载」，留空才能命中这条官方路径。

### 方式 3：纯 Git Clone（零工具）

```bash
# 任选你的 AI 工具目录之一
git clone https://github.com/muzlin00-sketch/agent-system-bootstrap.git ~/.agents/skills/agent-system-bootstrap
# 或：~/.claude/skills/agent-system-bootstrap
# 或：~/.codex/skills/agent-system-bootstrap
# 或：~/.dsh/skills/agent-system-bootstrap
```

仓库根目录本身就是一个合法的标准 AI Skill（`SKILL.md` + `agents/` + `references/` + `scripts/` + `templates/`），**clone 完就能用，不需要编译、不需要 `npm install`**。

### 方式 4：离线压缩包

离线包可直接运行 `node scripts/package-release.mjs --out <目录>`；解压后的目录已包含版本清单与打包脚本，可再次发出。


从 [Releases](https://github.com/muzlin00-sketch/agent-system-bootstrap/releases) 下载 `agent-system-bootstrap.zip`，解压后把 `agent-system-bootstrap/` 整个目录放进任意一个技能的存放位置（同上）。

压缩包里附 `SHA256SUMS`（逐文件校验）与 `agent-system-bootstrap.zip.sha256`（对压缩包本身校验），离线也能确认内容没被改过：

```bash
sha256sum -c agent-system-bootstrap.zip.sha256    # Windows: certutil -hashfile agent-system-bootstrap.zip SHA256
```

### 然后对你的 AI 说

> 用 `agent-system-bootstrap` 帮我盘点本机各 AI 工具的提示词与技能现状，给出改造方案并逐步落地。

> Use `agent-system-bootstrap` to audit the prompts and skills across the AI tools on my machine, propose a migration plan, and implement it step by step.

它不会直接动手改你的文件。完整流程是：

```text
阶段 1 盘点     node scripts/scan-existing.mjs --home "$HOME"       只读，看清现状
阶段 2 对齐     把诊断结果与改造蓝图交给你拍板                       你不点头就什么都不改
阶段 3 铺设     node scripts/init-scaffold.mjs --repo ~/agent-assets --home "$HOME"
阶段 4 迁移     存量提示词四向分流，旧技能补齐规范
阶段 5 建链      node tools/skill-ctl.mjs link --apply → verify      备份后建链，守卫全绿交付
```

想自己先跑一遍看看？只读扫描器没有任何副作用：

```bash
node scripts/scan-existing.mjs --home "$HOME"
node scripts/scan-existing.mjs --home "$HOME" --json    # 机器可读；凭据只报文件、行号、类型，不含明文
```

## 五阶段安全改造承诺

这是一次结构性改造，所以每条承诺都是硬的：

1. **先只读扫描**：阶段 1 不建目录、不写文件、不建链接，磁盘上什么都不变。
2. **用户拍板蓝图**：阶段 2 之前不改任何提示词。每一处入口会变成什么、哪个技能归到哪一类、冲突以哪份为准，你都会先看到。
3. **原文件一律备份，绝不删除**：被替换的入口与技能目录只改名为 `.bak-<时间戳>`，内容逐字保留；遇到实体目录也只备份，从不递归删除。
4. **守卫不作假**：守卫红了就改内容或修数据，绝不放宽断言来「通过」。测试里专门有一组反向用例，证明这些守卫真的会变红。
5. **改造完成后完全独立自举**：这套工具链会长在<u>你的仓库</u>里。删掉这个引导技能，甚至忘掉它存在过，体系仍按新规范运转——你拥有的是那套机制，不是这个技能。

还有一个容易踩的坑已经替你堵上：`link --apply` 有**跨仓绑定锁**。家目录登记的真源仓库与当前仓库不一致时直接拒绝改绑，避免在临时仓库里漏传 `--home` 就把你真实环境的入口悄悄改走。确需切换绑定，才显式加 `--force-rebind`。

## 设计取舍

这几件事是刻意不做的：

- **零第三方 npm 依赖**。只用 Node.js 内置模块。装不上依赖的机器上，这套工具链必须照样能跑。
- **不做预制菜**。不塞几十上百个你可能永远不会用的技能。需要什么，用 `skill-ctl new` 长什么。
- **不做「一次性脚本」**。所有脚本幂等：缺则装、有则不动、`--force` 也只备份后覆盖。
- **不把易变的东西写成死规矩**。型号、阈值、词表都会过期，判据不会。
- **不替你拍板结构**。只读盘点是自动的，改不改、怎么改，你说了算。

和常见做法的定位对比：

| 方案 | 它给你什么 | 边界 |
|---|---|---|
| 技能全家桶（如 `superpowers`、`ECC` 一类） | 大量现成技能，装完立刻有很多可调用能力 | 是「内容」，不是「机制」；装得越多上下文越贵，且版本与触发词由上游决定 |
| 单纯同步脚本 / dotfiles 仓库 | 把配置从 A 搬到 B，保持文件一致 | 一致不等于有结构；没有预算、没有守卫、没有分层判据，分叉只是被搬运开 |
| **本框架** | 唯一真源 + 三层漏斗 + 确定性守卫 + 九大治理支柱，以及可成长的空位 | 不自带业务技能；产出质量取决于你对自己工作流的理解与判断 |

三者并不冲突：你可以只用本框架搭好骨架，把别人的技能当作内容装进去。

## 本地运行测试

测试完全在系统临时目录里建沙盒，显式传 `--home` 与 `AGENT_ASSET_HOME`，**不会碰你真实的 `$HOME`**：

```bash
git clone https://github.com/muzlin00-sketch/agent-system-bootstrap.git
cd agent-system-bootstrap
node --test tests/e2e.test.mjs     # 等价于 npm test
```

覆盖范围：只读扫描（分叉 / 同名冲突 / 跳过内置 / 凭据只报行号 / 零明文泄漏）、完整模式全链路与安全备份、`--minimal` 升级补齐、自定义分类与真源直驻（防 `ELOOP` 自链）、跨仓绑定锁、以及一组「故意破坏后守卫必须变红」的反向证伪。CI 在 Linux / macOS / Windows × Node 18 / 20 / 22 上跑同一份用例。

## 引用资料

- [方法论与分层](references/methodology-and-layers.md) —— 三层架构、预算怎么定、写作取向怎么把握
- [迁移手册](references/migration-playbook.md) —— 合并冲突、拆分臃肿技能、安全回滚
- [九大支柱如何协同](references/architecture-pillars.md) —— 各机制之间如何互相咬合成闭环
- [SKILL.md](SKILL.md) —— 完整的五阶段执行清单与红线
- [English README](README.en.md) —— 完整英文导览
- [llms.txt](llms.txt) —— 面向联网 AI 与检索代理的结构化索引与 FAQ

## 许可证

[MIT License](LICENSE) · Copyright (c) 2026 Mooz
