# LUMINA Plugin System Rule

> **当前实现说明（Tauri 2 主 UI）**：桌面 UI 宿主是 `apps/desktop` 中的 Tauri 2 + React/TypeScript，Shell 状态与输入只是视图状态；工作区、文档、命令、终端、插件生命周期、权限、LSP/DAP、设置与 AI 工具仍由 Rust Core 与版本化协议掌控（`crates/lumina-core`、`crates/lumina-protocol`）。插件 UI 仍只能通过声明式 contribution 由 LUMINA 宿主组件渲染，禁止默认注入原始 DOM/CSS/egui。

本规则适用于 LUMINA IDE 的插件平台、扩展 SDK、JS/TS 桥接层，以及 Unity、Unreal Engine、Godot、Cocos Creator、Python、Lua、Shell 等后续适配器的设计、实现和评审。实现前先阅读 `.agents/skills/lumina-plugin-system/SKILL.md`（Claude Code 对应 `.claude/skills/lumina-plugin-system/SKILL.md`）。

## 1. 核心原则（MUST）

- **核心必须是 Rust**：工作区模型、文档权威状态、命令总线、插件管理器、权限系统、文件/进程/网络代理、LSP/DAP 客户端、设置、存储、更新机制和插件生命周期都属于 Rust 核心。Tauri 2 的 React/TypeScript 主 UI 只持有视图/输入状态，并通过版本化协议消费 Rust 核心；插件 UI 仍由 LUMINA 宿主组件按声明式 contribution 渲染。
- **JS/TS 只做桥接层**：JS/TS 插件通过受控桥接运行时接入，不得成为第二套核心；不得把 Electron/Node 作为 IDE 核心运行时。
- **插件边界语言中立且稳定**：不要把不稳定的 Rust `cdylib` trait ABI 当作公共插件边界；优先使用带版本协议的独立 Host/Sidecar 或受控 WASM 组件。
- **引擎与脚本支持插件化**：Unity、Unreal Engine、Godot、Cocos Creator、Python、Lua、Shell 等必须作为插件/第一方适配器包接入，禁止在核心编辑器里写死 `if unity / unreal / godot / cocos` 分支。
- **插件不能任意绘制 UI**：插件通过声明式 contribution 或宿主提供的受控组件进入界面，必须遵守 LUMINA 视觉 token；默认禁止 raw egui/DOM/CSS 注入。Tauri 主 UI 中的插件表面也必须走宿主组件映射。

## 2. 推荐的插件运行时

- Rust 插件：使用 `plugin-sdk-rust`，编译为独立宿主/二进制，通过 JSON-RPC 2.0（或统一协议）与核心通信；纯逻辑插件可选 WASM 沙箱。
- JS/TS 插件：打包为 JS，通过内置/随应用分发的 JS bridge host 运行，使用与 Rust 插件相同的协议。
- 协议类型以 Rust schema 为唯一真相，通过 `ts-rs`、`schemars` 或同类方案生成 TypeScript 类型，禁止长期维护手写、易漂移的 TS 协议副本。
- 传输层优先支持 stdio JSON-RPC；协议必须包含 `initialize`、`activate`、`deactivate`、命令执行、事件订阅、任务、LSP/DAP 桥接、资源读取和取消/超时语义。

## 3. Manifest 与贡献点

插件必须带声明式 `plugin.json`（或项目最终确定并写入规则的等价格式），至少声明：`id`、`name`、`version`、`engines.lumina`、`runtime`、`main`、`activationEvents`、`permissions`、`contributes`。

至少支持以下贡献点：

- `commands`、`menus`、`keybindings`
- `settings`、`statusItems`、宿主渲染的 `views` / 面板
- `languages`、语法高亮、LSP 客户端
- `debuggers`、DAP 适配器
- `tasks`、终端 profile、脚本运行器
- `projectDetectors`、模板、文件图标/主题
- Lumina AI 工具与上下文提供器

## 4. 生命周期与运行时约束

- 插件发现 → manifest/schema 校验 → API 版本检查 → 权限展示/授权 → 按 activation event 懒激活 → 启动 Host → 初始化/注册贡献 → 执行 → 停用/释放。
- 插件来源分为三类，并在 Settings → Plugins 与 `PluginSummary.category` 中明确标识：
  - `default`：随桌面应用打包的内置插件，位于 Tauri `resource_dir/plugins`（同时兼容源码仓库 `plugins/`）；
  - `custom`：开发者自建并安装的插件，位于 app-data 的 `plugins/`，支持从文件夹校验复制安装与移除；
  - `official`：预留给后续服务端签名下载的官方插件，位于 app-data 的 `official-plugins/`，当前只展示预留说明，不伪造可下载状态。
- 安装自定义插件时必须先在源目录完成 manifest / 版本 / main 入口校验，再复制到 app-data 自定义目录；只有 `custom` 分类可被移除，禁止删除内置或官方目录中的插件。
- 插件 I/O 不得阻塞 egui UI 线程；必须使用后台任务、异步通信、有界队列、取消和超时。
- 插件崩溃或卡死必须被隔离，不得拖垮 IDE；支持用户禁用/重启插件。
- 热重载仅用于开发模式；正式安装包需要可复现构建、签名与版本兼容校验。

## 5. 权限与安全

- 权限默认拒绝，按授权范围声明：`workspace:read`、`workspace:write`、`process:spawn`、`network`、`debugger`、`ui:views`、`editor:commands`、`clipboard`、`secrets` 等。
- JS/TS 插件的文件、网络、进程、调试请求必须经 Rust 核心代理，不得拥有环境级任意 OS 权限。
- 日志输出必须做敏感信息脱敏。
- 插件包校验、签名、更新与权限升级流程必须显式可见，禁止静默提权。

## 6. 引擎与脚本适配器边界

- **Unity**：检测 `ProjectSettings/ProjectVersion.txt`、`.csproj`；提供打开/构建/附加调试、C# LSP、日志、场景/预制体元数据等贡献。
- **Unreal Engine**：检测 `.uproject`、`.Target.cs`、`.Build.cs`；提供 UBT/UAT 任务、Editor 启动/调试附加、日志与项目设置贡献。
- **Godot**：检测 `project.godot`、`.tscn`、`.tres`、`.gd`、GDExtension；提供运行/导出/调试、GDScript/C# 支持、DAP 集成。
- **Cocos Creator**：检测 Cocos 项目元数据和 `assets/`；提供 TypeScript 支持、预览/构建任务、场景/资源元数据。
- **脚本语言**：Python、Lua、Shell 等作为独立语言/脚本运行插件，接入语言服务、诊断、任务、REPL/终端和模板；核心只提供通用注册表。

## 7. 代码边界

建议未来按 crate/目录隔离：

- `crates/plugin-api`：协议类型、贡献模型、schema。
- `crates/plugin-host`：发现、生命周期、注册表、权限、RPC、超时和崩溃隔离。
- `crates/plugin-sdk-rust`：Rust 插件作者 SDK。
- `crates/plugin-bridge-js`：JS 运行时桥与生成的 TS SDK。
- `plugins/engine-unity`、`plugins/engine-unreal`、`plugins/engine-godot`、`plugins/engine-cocos`、`plugins/script-*`：适配器插件。

`src/app.rs` 只通过通用插件注册表接入贡献，不直接调用引擎插件内部实现。

## 8. 验证要求

- 对 manifest/schema 校验、权限拒绝、请求取消、崩溃隔离、UI contribution 渲染、Rust/TS 双语言协议一致性做契约测试。
- 对 Default / Custom / Official 分类、自定义插件文件夹安装/覆盖/移除、内置插件随 Tauri resources 打包做回归验证。
- 用 fixture 工程测试 Unity/UE/Godot/Cocos 项目检测、任务和调试配置生成。
- 新增或修改插件系统规则/Skill 时，必须按 `codex-claude-sync` 同步到 `.agents` 和 `.claude` 两套目录。
