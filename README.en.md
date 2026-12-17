<div align="center">

# agent-system-bootstrap

**An exoskeleton for your own AI assets.**

Read-only audit · Single source of truth · Three-layer memory funnel · Deterministic guards · Nine engineering pillars

[![CI](https://github.com/muzlin00-sketch/agent-system-bootstrap/actions/workflows/ci.yml/badge.svg)](https://github.com/muzlin00-sketch/agent-system-bootstrap/actions/workflows/ci.yml)
[![Node >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-3c873a?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](#design-tradeoffs)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.en.md) | [简体中文](README.md) · [Design](#why-architecture-first) · [Architecture](#what-the-end-state-looks-like) · [Quick start](#quick-start) · [Safety](#the-five-phase-safety-commitment)

</div>

---

## Why architecture first

The problem looks different on every machine and is identical underneath. Each AI client insists on being the center of the world, so the global prompt exists once per tool directory and an edit reaches one copy out of three. Same-name skills drift into different versions, and which one wins depends on which tool you happened to open. The experience worth keeping is buried in conversations that no one will read again. Nobody can say which rule is actually in force.

Most "solutions" take one of two shortcuts:

- **Ship a hundred-skill bundle.** It feels like a huge upgrade on install day. In practice it means dozens of skills you do not recognize sitting in context, with trigger words that overlap and an architecture you must learn before you can change anything. Skill count is not capability.
- **Solve only for synchronization.** Copy files from A to B, clone the repo, done. The files are consistent, but consistency has no structure, no budget, and no guards. Divergence has merely been copied to more machines.

**This framework chooses architecture.** It does not write domain skills for you. It provides the machinery: a single source of truth, layering criteria, a character budget, deterministic guards, and task-based routing, so your own judgment becomes the ceiling.

**The ceiling is your taste and judgment, not a fixed formula or a template.** Templates only level the foundation: where things live, which layer a rule belongs to, where a guard blocks, when a human must be consulted. What grows on top is yours. That is why every bundled spec states **judgment criteria** (what to weigh, where the exceptions go) rather than a list of hard "must" and "never" tokens. A dead word list blocks the wrong thing eventually, you just will not know when.

**The end state is an exoskeleton you own.** After the migration you no longer depend on any tool's prompt directory, and you no longer depend on this skill. The toolchain lives in your repository and runs by your rules.

### Three recurring problems, one mechanism each

| The problem you keep hitting | What handles it |
|---|---|
| You changed the same rule three times and only one copy took effect | **Single source of truth**: one real file, everything else is a link |
| Your global prompt grows until nobody reads it | **Character budget + memory funnel**: only red lines and routing stay resident |
| "I fixed it" was never true | **Deterministic guards**: one `verify` command, non-zero exit on failure |

## What the end state looks like

One global prompt and one skills directory exist as real files, inside *your* repository. Every AI tool directory holds a link to them.

```text
~/agent-assets/                       ← your canonical repository (any location you like)
├── AGENTS.md                         red lines and routing, under a character budget (default 12288)
├── config/
│   ├── categories.json               knowledge categories, the single authority
│   ├── governance.json               budget thresholds: maxAgentsChars / maxRuleChars
│   └── governance.example.json       a reference for your local config
├── skills/                           one directory per skill
├── knowledge/
│   ├── index.json                    machine index with field validation and orphan detection
│   └── <category>/
├── tools/
│   ├── skill-ctl.mjs                 new / classify / audit / link / verify
│   ├── check-all.mjs                 five groups of hard assertions
│   └── gen-readme.mjs                generated indexes, never edited by hand
└── .githooks/pre-push                run the guards before every push

~/.agents/skills/<skill>      ──▶ links to ~/agent-assets/skills/<skill>
~/.codex/skills/<skill>       ──▶ same (tool-bundled entries such as .system stay untouched)
~/.claude/CLAUDE.md          ──▶ links to ~/agent-assets/AGENTS.md
~/.dsh/skills/<skill>         ──▶ same
~/.agents/config/local.json   machine-local lists and binding record, physically outside git
```

This tree is *your* asset repository after migration. This repository's own `tests/`, `.github/`, and `package.json` exist only to develop this package: they are never copied into your new asset repository, and they do not affect cloning this repository straight into a skills directory.

**Why credentials must live in `~/.agents/config/`**: there is only one test that matters, can a colleague read it. Accounts, tokens, private keys, internal hosts, and private project names must not exist on another machine, so they live only in machine-local config outside git. The repository mentions key names and how to fetch them, never values. This is not tidiness; a leak cannot be undone.

### The three-layer memory funnel

Misplacing content is how these systems rot. Three criteria, three destinations:

| Content | Where it goes | The criterion |
|---|---|---|
| Red lines and routing needed in every session | `AGENTS.md` | Breaking it is irreversible, or nearly every task depends on it |
| Executable procedure for one class of task | `skills/<name>/` | It needs steps, parameters, and acceptance criteria |
| Principles, parameter tables, case notes, troubleshooting | `knowledge/` + `index.json` | Descriptive; read on demand, must not stay resident |

When you sink a rule, **leave a clickable pointer in its original place**. Deleting it outright means no one will know it ever existed.

### The nine core pillars

The scaffold installs a full foundation, not an empty shell. These do not solve your domain problem; they make long-term maintenance possible:

| Skill | What it prevents |
|---|---|
| `skill-authoring` | Skills and knowledge drifting out of spec: ownership, metadata, layering, guard cleanup |
| `project-doc-system` | Documentation nobody can navigate: lifetime tiers, a seven-part skeleton, symbol indexes |
| `architecture-first` | Writing fluently on a wrong premise; patching only the one symptom that surfaced |
| `registry-first` | The same list maintained in three places; adding a feature means editing four files |
| `agent-decision-boundary` | Encoding judgment as fixed branches; longer prompts that perform no better |
| `subagent-collaboration` | The main agent writing and reviewing its own work; two writers colliding on one file |
| `feature-review` | The implementer defining what "correct" means; new guards weakened in the same commit |
| `continuous-evolution` | Unpaid synchronization debts and superficial corrections |
| `package-distribution` | Mixed private assets, unsafe installers and fragile archives; physical separation, rollback and checksums |

Five foundational specs sit in `knowledge/`. How they interlock is described in [How the nine pillars fit together](references/architecture-pillars.md).

**Want a clean cabinet only?** Add `--minimal` to install just `skill-authoring` and one spec. `AGENTS.md` then omits routing rows for skills that are not installed, so no dead links appear. Rerun without `--minimal` later to fill in the rest; your own entries and categories are preserved.

## Quick start

### 1. Any agent, 75+ clients (`skills.sh` ecosystem)

```bash
npx skills add muzlin00-sketch/agent-system-bootstrap -g
```

The root `SKILL.md` is the first location this ecosystem scans, so there is nothing to generate. The CLI itself requires Node.js 22.20 or newer.

### 2. Claude Code native plugin marketplace

```text
/plugin marketplace add muzlin00-sketch/agent-system-bootstrap
/plugin install agent-system-bootstrap@agent-system-bootstrap-marketplace
```

No `skills/` directory and no `skills` key exist on purpose, which keeps the official "single skill at the plugin root" path in effect.

### 3. Plain git clone, no tooling

```bash
git clone https://github.com/muzlin00-sketch/agent-system-bootstrap.git ~/.agents/skills/agent-system-bootstrap
# or ~/.claude/skills/agent-system-bootstrap, ~/.codex/skills/..., ~/.dsh/skills/...
```

### 4. Offline release archive

Download `agent-system-bootstrap.zip` from [Releases](https://github.com/muzlin00-sketch/agent-system-bootstrap/releases) and unpack it into any skills directory. Unpacked, `node scripts/package-release.mjs --out <dir>` works again. From your governance repo, `node tools/pack-framework.mjs --out <dir>` exports the verified framework without personal skills or data. The archive contains `SHA256SUMS` for a per-file check, and `agent-system-bootstrap.zip.sha256` for the archive itself.

### Then tell your agent

> Use `agent-system-bootstrap` to audit the prompts and skills across the AI tools on my machine, propose a migration plan, and implement it step by step.

In Chinese: 用 `agent-system-bootstrap` 帮我盘点本机各 AI 工具的提示词与技能现状，给出改造方案并逐步落地。

It will not touch your files immediately. The flow is five phases: read-only scan, blueprint approval, scaffolding, migration, then linking with a final verification.

Want to look before you leap? The scanner has no side effects:

```bash
node scripts/scan-existing.mjs --home "$HOME"          # human-readable
node scripts/scan-existing.mjs --home "$HOME" --json   # credentials reported by file, line, and type only
```

## The five-phase safety commitment

1. **Scan read-only first.** Phase one creates nothing, writes nothing, links nothing.
2. **You approve the blueprint.** No prompt is modified before you have seen what each entry becomes.
3. **Originals are backed up, never deleted.** Replaced entries and skill directories are renamed to `.bak-<timestamp>` with byte-identical content.
4. **Guards cannot be faked.** A failing guard is fixed by changing content or data, never by weakening the assertion. The test suite includes deliberate sabotage cases proving the guards turn red.
5. **The result stands on its own.** The toolchain lives in *your* repository. Delete this skill, forget it existed, and your system keeps running by its own rules.

One subtle trap is already closed: `link --apply` has a **cross-repository binding lock**. If the home directory records a different canonical repository, the link step refuses to repoint it, so a missing `--home` in a scratch repository cannot silently rewire your real environment.

## Design tradeoffs

Deliberately not done:

- **No third-party npm dependencies.** Built-in modules only, so the toolchain works on machines that cannot install packages.
- **No ready-made skill bundle.** Nothing you will never use. Create what you need with `skill-ctl new`.
- **No one-shot scripts.** Everything is idempotent: install what is missing, leave what exists, and back up before any overwrite.
- **No volatile facts turned into hard rules.** Model names and thresholds expire; criteria do not.
- **No decision on your behalf about structure.** The scan is automatic; the change is yours to approve.

Positioning:

| Approach | What it gives you | Its boundary |
|---|---|---|
| Skill bundles (e.g. `superpowers`, ECC-class projects) | A large set of ready-made skills, many capabilities on day one | Content, not machinery. Context cost grows with install size, and trigger behavior belongs to upstream |
| Sync scripts or dotfiles repos | File consistency between machines | Consistency without structure: no budget, no guards, no layering, and divergence is merely spread wider |
| **This framework** | Single source + funnel + deterministic guards + nine pillars, plus room to grow | No domain skills; output quality follows your understanding of your own workflow |

They are not exclusive: scaffold with this framework and install other skills as content.

## How it stays correct

Test suites build isolated sandboxes in the OS temp directory and always pass `--home` and `AGENT_ASSET_HOME` explicitly, so your real `$HOME` is never touched:

```bash
node scripts/check-syntax.mjs   # parse every script and template as ESM
node --test tests/e2e.test.mjs  # equivalent to npm test
```

Coverage: read-only scanning (divergence, same-name conflicts, skipped built-ins, credentials by line number, zero plaintext leakage), the full-mode pipeline with safe backups, minimal-mode upgrade, custom categories, direct-resident repositories (no `ELOOP` self-links), the binding lock, and a set of sabotage cases where the guards must turn red. CI runs the same suite on Linux, macOS, and Windows across Node.js 18, 20, and 22.

## Further reading

- [Methodology and layering](references/methodology-and-layers.md)
- [Migration playbook](references/migration-playbook.md)
- [How the nine pillars fit together](references/architecture-pillars.md)
- [SKILL.md](SKILL.md): the agent-facing five-phase checklist and red lines
- [Machine-readable overview for search agents](llms.txt)

## License

[MIT License](LICENSE) · Copyright (c) 2026 Mooz
