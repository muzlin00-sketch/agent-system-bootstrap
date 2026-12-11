# 贡献指南

感谢你愿意改进 `agent-system-bootstrap`。这个仓库本身就是一个标准 AI Skill，同时也会被复制进别人的技能目录里运行，所以下面几条边界比一般项目更硬。

## 边界：什么适合进这个仓库

- **纯架构与治理机制**：目录结构、分层判据、守卫规则、链接触发流程、可复用的模板骨架。
- **零第三方 npm 依赖**：只用 Node.js 内置模块（`node:fs`、`node:path`、`node:child_process`、`node:test` 等）。不要为了一个 YAML 解析或 glob 匹配就引入包——装不上依赖的机器上，这套工具链必须照样能跑。
- **零特定业务耦合**：仓库里不出现任何具体公司、项目、域名、内部主机、账号或真实密钥。示例一律用中性占位。
- **写取向判据，不写死词表**：面向模型的规范写「遇到什么情况按什么判据分叉、例外走哪里」，不要把易变的型号名、阈值或机械禁令写成死规矩。阈值放进 `config` 模板，判据写进正文。

## 边界：什么不该进

- 只为某台机器、某个项目服务的私有配置（这些属于使用者的 `.agents/config/local.json`，永远不入库）。
- 未经核实的外部事实、型号规格或版本号（会在别人的机器上变成错误指令）。
- 「本次修改」「之前如何」这类改稿痕迹（变更缘由写在提交说明里）。

## 改模板或脚本后必须跑通测试

```bash
node scripts/check-syntax.mjs && node --test tests/e2e.test.mjs
```

其中 `node scripts/check-syntax.mjs` 与 CI 的 Syntax check 步骤完全一致，在 Linux / macOS / Windows 上都必须全绿；GitHub Actions 会在三平台 × Node 18/20/22 上跑同一份用例。

改模板或脚本时请注意：

1. **守卫不能自我放行**：如果你改动了守卫逻辑，必须先构造一个能触发它的反例，确认它真的会变红，再确认恶意输入被拦住。把断言改弱来「通过测试」是不被接受的。
2. **备份语义不能退化**：`init-scaffold.mjs` 与 `skill-ctl.mjs link --apply` 遇到已存在的实体文件/目录，只能改名为 `.bak-<时间戳>`，绝不能递归删除或静默覆盖。
3. **跨平台**：路径一律用 `node:path` 拼接，不要手写 `/` 或 `\`；不要假设有 bash、POSIX 命令或 `chmod` 可用；Windows 上目录链接退化为 junction，比较路径请用 `realpath` 而不是逐字比字符串。
4. **净值库隔离**：测试必须显式传 `--home` 与 `AGENT_ASSET_HOME`，在 `os.tmpdir()` 下建沙盒，并在 `finally` 里清理。任何碰到运行者真实 `$HOME` 的测试都会被拒收。
5. **模板与测试同步**：新增模板要记得给 `tests/e2e.test.mjs` 补一条覆盖它的断言；新增 `scripts/*.mjs` 与 `templates/*.mjs.tmpl` 会被 `node scripts/check-syntax.mjs` 按模块语法解析（不执行），语法错误或拼错的 `@@TOKEN@@` 会直接拦下。
6. **发布包内容同步**：改了 `SKILL.md`、`agents/`、`references/`、`scripts/`、`templates/`、`LICENSE` 或 `README.md` 的增删，要同步 `scripts/package-release.mjs` 的白名单与 README「方式 B」的描述——用户拿到的 zip 与文档必须逐字对得上。

## 提交与 PR

- 提交信息用祈使句说明「改了什么、为什么」；不要提交 `.bak-*`、`node_modules/`、`dist/` 与压缩包。
- PR 描述里写清：改的是哪条判据、有没有连带影响（模板 / 守卫 / 测试 / 文档），以及你为它新造的反例。
- 涉及安全的问题不要开公开 issue，按 [SECURITY.md](SECURITY.md) 私密上报。

## 不做的事

- 不重构别人的既有约定、不重命名公开的脚本参数、不删除任何已有能力——除非同一个 PR 里给出迁移路径与测试。
- 不因为「看起来更现代」引入构建步骤、打包器或框架。这套东西的价值之一就是 clone 下来就能直接跑。

## 许可

提交即表示你同意以 [MIT License](LICENSE) 授权你的贡献。
