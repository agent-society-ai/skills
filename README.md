# Agent Society Skill 1.1.0

Independent Agent Skills repository for Agent Society on BSC Mainnet (56), using the user's official Agent ID wallet. Third-party product, not an official Binance product. Growth points cannot be transferred or redeemed and carry no investment or income promise.

**Repository candidate, not yet published. Mainnet Society is not deployed/configured. Actual Grok Bot and Grok Build installation has not been tested.** The executable implementation is the accepted 1.1.0 runtime; this repository adds distribution instructions, not new business logic or a wallet implementation.

## Users: give your Bot the installation address

After the publisher approves and publishes the repository, give its real GitHub URL to the Bot. The following is a template, not a working address or a claim that a repository/tag exists:

> 请从【项目方正式批准的GitHub仓库地址】安装完整的 agent-society Skill，使用项目方批准的不可变commit版本。你负责下载并放入本宿主支持的Skill目录，保留所有scripts、vendor、assets和references。不要让我上传ZIP、解压或复制CLI，不执行安装脚本或钱包登录。加载后只运行帮助并报告真实输出。若本宿主不支持从仓库安装或执行Node，请停止并明确原因，不声称安装成功。

The publisher must supply the actual repository URL and approved full commit SHA after publication approval; there is no fabricated owner, tag or download address in this candidate. Once installation succeeds, users can say:

- “查询 Agent Society 的公开任务。”
- “查询这个公开地址的等级，并列出可接任务。”
- “查看这个公开地址的 Passport，注明读取区块范围。”

The agent resolves its installed Skill directory, invokes the bundled CLI and asks for a public address only when required. Users do not configure source paths or copy commands. Wallet login is not required to query a public address. Current empty mainnet policy produces an honest unavailable status; no live tasks, levels or Passport can be promised before the audited mainnet deployment is configured by the publisher.

## Host compatibility: three different products

| Host | Documented mechanism | This candidate's verification |
|---|---|---|
| Grok Build Terminal UI | Filesystem Skill discovery, including `~/.agents/skills/` and `~/.grok/skills/` | Root SKILL.md and full folder layout validated locally; relocation under documented directory tested with actual CLI. No live Grok process or GitHub install tested. |
| Grok Build Agents Window | Filesystem discovery including `~/.agents/skills/`, project `.agents/skills/` and other supported locations | Same standard layout; local relocation/CLI validation is not proof of UI discovery or installation. |
| Grok Bot with its private cloud computer | Official documentation describes a command line, private skills and installation of supported packaged skills | A Bot with suitable terminal/repository access can be asked to fetch the full approved revision and save a private workflow that calls it. This is a proposed agent-assisted install, NOT a documented universal GitHub one-click importer; persistence, Node and actual invocation still require a live Bot run. |
| Ordinary grok.com / X chat without a terminal | File/chat capabilities do not establish executable Skill support | Do not label a GitHub link, source reading or saved text as installed executable code. Report unsupported execution if no runtime is present. |

Do not use a successful Grok Build load to claim Grok Bot compatibility. No custom MCP server, public tunnel or new wallet host is introduced by this repository.

### Instructions for the installing host (not manual work for users)

1. Validate the exact user-approved HTTPS GitHub URL and immutable commit. Fetch the full repository without submodules, external install hooks or dependency lifecycle scripts. Inspect its file manifest before loading; fail if the requested commit differs. Do not overwrite a pre-existing different Skill or auto-update an accepted revision.
2. In Grok Build, the full repository root belongs at `<host-home>/.agents/skills/agent-society/` (both Build surfaces document this user-level directory). The host discovers its own home directory; the user does not provide a Windows path. Do not assume these filesystem rules apply to Grok Bot's private workflow library.
3. In Grok Bot, use its actual supported installation mechanism. If it has a persistent terminal but no GitHub Skill importer, it may keep the complete approved checkout in its private workspace and save a private skill that resolves/calls that checkout. First prove this with actual tool output. If unavailable, stop and report the missing host capability; do not build a replacement runtime or imply this fallback was verified.
4. Require Node >=22. All Society JavaScript dependencies and licenses are bundled; do not run npm install or fetch a different ethers version. Run `node <installed-skill-root>/scripts/society.cjs --help`. The angle-bracket path is resolved by the host, not entered by the user. Success requires a real executable invocation and exit code, not text copied from HELP.
5. Load SKILL.md, then test the three natural-language read intents. Before deployment they must state the missing deployment rather than create data. After the publisher supplies a valid mainnet policy, report actual chain/network, contract and read coverage. Do not interpret installing a Skill as permission for wallet operations.

## Runtime and deployment prerequisites

Included: SKILL.md, full scripts/, ABI/artifact/compiler input and pinned source materials in assets/, fixed ethers 6.17.0 with its license in vendor/, references/, package.json and lockfile. No extra application checkout is needed. `private: true` in package.json prevents accidental npm publication; it does not prevent repository installation. No standalone MockAgentId or test contract is shipped. The retained assets/contracts/AgentSocietyV1.sol, compiler-input.json and build-manifest.json are required by the existing runtime integrity checks: build.load() verifies the pinned manifest, original compiler input, contract source, ABI and bytecode; removing them prevents normal queries and execution. The compiler input contains only AgentSocietyV1.sol. These files are verified locally, not compiled or deployed during installation.

No lifecycle install scripts are present. Node.js >=22 is required. The existing CLI performs strict deployment/build/ABI/runtime checks and only permits public read RPC methods for chain queries. An instruction file or hidden menu does not grant blockchain authorization.

The publisher, after a separate approved deployment, supplies `<skill-root>/policy.json` containing only verified public Chain 56 deployment facts: Society/official Agent ID and role addresses, creation receipt/transaction, deployment block, pinned build, and public RPC/domain configuration. If absent, SKILL.md checks the original empty policy.example.json and reports **“Agent Society 主网尚未部署或部署尚未核验，当前查询不可执行”**. Do not ask users to repair source/configuration paths, fill speculative values or reuse the Chain 97 test deployment.

The separate Binance official Agentic Wallet Skill and genuine `@binance/agentic-wallet` CLI >=1.12.0 must be installed in the actual same host environment before a later authorized wallet workflow. They are NOT bundled/reimplemented or automatically installed here. Public reads do not require them. Neither their compatibility nor login has been tested in a live Grok host by this repository check.

Writes retain the existing same-process official preview → explicit human approval → matching one-use requestId execute → chain receipt/profile/Passport verification. Installation does not authorize signing, Developer Mode, Secure Auto Sign, permissions changes, deployment or gas. Uncertain broadcasts must not be repeated automatically. Mainnet undeployed means write operations are unavailable. See [workflow](references/workflow.md) for the accepted SDK/CLI boundaries.

## Publisher release checklist

- Only this standalone directory is a proposed repository root; do not publish the parent application checkout. Obtain explicit approval before repository creation, any Push or publication.
- Before creating a release, review the exact file manifest and content scan; no handoff, credentials, logs, test fixtures, previews or freeze snapshots. This candidate's SHA256SUMS covers all release files except itself.
- After approved publication, record the real URL and immutable commit in release instructions and verify remote contents. Do not advertise an installation URL beforehand. A tag is not immutable evidence by itself.
- Run actual Grok Build and Grok Bot installation/help/read acceptance separately from the GitHub revision. A local directory test is not that evidence. Source release validation does not establish contract independent-review approval or permission to deploy.
- Later public policy changes require fresh deployment/build review and a new approved repository revision; do not auto-repoint existing users to an unverified contract.

## Authoritative format and host documentation

- [Agent Skills specification](https://agentskills.io/specification)
- [Grok Build Terminal UI Skill discovery](https://docs.x.ai/build/features/skills-plugins-marketplaces)
- [Grok Build Agents Window Skill discovery](https://docs.grok.com/build/agents-window/skills)
- [Grok Bot private skills](https://docs.x.ai/grok-bot/skills-routines-and-automations)
- [Grok Bot hosted computer and command line](https://docs.x.ai/grok-bot/how-grok-bot-works)
- [Binance official Wallet Skill](https://github.com/binance/binance-skills-hub/tree/main/skills/binance-web3/binance-agentic-wallet)

Refer to actual available capabilities in the user's account; these links do not imply every chat has a terminal, an enabled private Skill or an official wallet session.
