# LUMINA Agent IDE UI Rules

本文件是 LUMINA Agent IDE 的界面规范。任何涉及界面、布局、主题、编辑器外壳、模式切换、Sidebar、Detail、Composer、Agent 面板、Fleet 面板、Console、响应式或可拖动尺寸的改动，都必须按本规则执行。

## 1. 视觉源与优先级

视觉真相按以下顺序使用：

1. 设计参考（1600×960）：
   - `design/lumina/lumina-code-mode.png`
   - `design/lumina/lumina-agent-mode.png`
   - `design/lumina/lumina-orchestrate-mode.png`
2. 当前 Tauri 2 实际运行截图（2000×1200 物理像素，125% DPI = 1600×960 逻辑像素）：
   - `design/lumina/lumina-tauri-code.png`
   - `design/lumina/lumina-tauri-agent.png`
   - `design/lumina/lumina-tauri-orchestrate.png`
   - `design/lumina/lumina-tauri-orca-topics.png`
3. 历史 Rust/egui 对照截图：
   - `design/lumina/lumina-rust-code.png`
   - `design/lumina/lumina-rust-agent.png`
   - `design/lumina/lumina-rust-orchestrate.png`
4. 当前 Tauri 实现：`apps/desktop/src/App.tsx`、`apps/desktop/src/components/`、`apps/desktop/src/styles/`；Rust 核心在 `crates/lumina-core/` 与 `crates/lumina-protocol/`，Tauri Host 在 `apps/desktop/src-tauri/`。旧 egui Shell 在 `src/` 保留作为视觉对照/回退。
5. `.agents/skills/lumina-ide-ui/SKILL.md` 与 `references/component-spec.md`。

用户最新明确要求 > 设计参考图 > 本规则 > Skill 实现建议。若需要演进视觉方向，必须同时更新设计参考、实际截图、本规则、Skill 与 Claude Code 镜像。`n`n> **实现说明：当前主 UI 为 `apps/desktop` 中的 Tauri 2 + React/TypeScript Shell，CodeMirror 6 编辑器，CSS tokens；Rust Core 与协议位于 `crates/`。`src/` 中的 egui Shell 仅作为视觉对照/回退，新界面改动不得只改 egui 而不同步 Tauri。**

## 2. 必须保留的界面骨架（MUST）

### 2.1 全幅三列平面深色 Shell

- 使用全幅、贴边、1px 分隔线的三列布局：Code / Agent 使用 **Left Sidebar / Center Workspace / Right Detail**；Orchestrate 使用 Orca 的 **Project branches / Session tabs + active chat / Persistent Shared memory** 三栏。两套壳共用 LUMINA charcoal + orange tokens，不引入第二套视觉语言。
- 不使用旧的 LUMINA 悬浮玻璃卡片、紫色主题或大圆角外框。
- 不使用 VS Code 式永久 Activity Bar、Explorer-only 侧栏、全高 Git/Debug 侧栏或底部终端堆叠。Code 模式顶部使用 VS Code 风格“已打开文件”标签条（可切换、可关闭）；Agent 顶部只显示单个不可关闭的 `Agent` 工作区标签。Orchestrate 不渲染这套外层栏，直接进入 Orca 三栏工作区。
- Orchestrate 激活时必须卸载旧 Sidebar / Center / Detail / 全局 Composer / 隐藏的重复 Topics，不得用 CSS 藏第二套聊天输入；主屏同时只允许一个可见主题输入框。

### 2.2 Left Sidebar

必须从上到下包含：

- 窗口头：三个交通灯点、`Lumina` 品牌、**只控制 Left Sidebar 收起/展开的单个 panel toggle**；左侧栏收起后保留 48px rail，按钮仍可见可再次展开。Right Detail 的收起/还原由 Detail Header 左侧按钮负责。
- Search 输入框：支持过滤，保持深色输入框样式（Code 模式过滤文件，Agent 模式过滤项目/聊天；Tauri 使用 App 状态；legacy egui 使用 `project_search`）。
- **不再在 Left Sidebar 放置 `Agents / Fleet / Code` 模式切换条**。模式切换统一移到 Settings → General → Workspace mode；保留 `Ctrl+1 / Ctrl+2 / Ctrl+3` 快捷键。
- 当前模式对应的主区域：
  - `Code`：Files 文件树（demo 模式展示完整文件树；真实模式读取实际目录并可展开/打开）。
  - `Agent`：按项目分组的聊天侧栏，支持多项目、每个项目多个聊天、项目折叠、项目内新建聊天、添加项目、左键打开和右键菜单（重命名 / Pin / 删除 / 复制路径）。项目根路径持久化在 `AppSettings.agent.projectRoots`；**Add project 只添加项目，不切换模式、不影响 Code 工作区**。
  - `Orchestrate`：Orca 项目/分支侧栏：顶部搜索与显著的 `Import project` 按钮，按项目分组显示 Branch/Worktree 卡片，卡片右侧堆叠该分支内已打开 Agent 会话的 ProviderIcon/状态点；点击分支切换工作区，点击图标切换对应 Agent 会话。没有 Git 管理的文件夹只显示一张“整个工作区/Whole folder”卡片，不伪造分支。左侧绝不列出会话或 Topic 树。
- **移除底部 Projects 区域**；Agent 的项目结构由聊天侧栏内的项目分组承担。
- Code/Agent 最底部 footer：齿轮（Settings）图标、太阳（Brightness settings）图标、声音条、当前上下文文本；Brightness 通过 Rust core `AppSettings.brightness` 持久化（0.8–1.2）。Orchestrate 左栏使用独立的 Orca footer（Shared memory library 数量 + Settings），右栏关闭后保留 48px Memory restore rail。

### 2.3 Center Workspace

顶部 Tab Bar 不再放模式切换按钮（模式由 Settings 的 Workspace mode 或快捷键切换）：

- Code 模式：只显示当前打开的代码文件标签（VS Code 风格），每个脚本一个标签，支持切换和 `×` 关闭；不显示模式切换项或上下文 Tab。标签区右侧保留 `+`（打开文件）与更多菜单。
- Agent 模式：只显示一个不可关闭的 `Agent` 工作区标签。
- Orchestrate 模式：不显示外层 Tab Bar、Center Footer 或旧 Topics 树；中央顶部是 Agent 会话标签条与 `+` 新会话按钮，下面显示当前会话或分支空态，且只有一个 Topic composer。
- 切换模式必须真实改变中央内容、左侧主区域和右侧 Detail 内容；关闭当前 Code 标签后自动激活相邻标签。

各模式内容：

#### Code 模式

- 顶部 File Bar（Code 顶部栏）：左侧文件类型字形（无框）、文件名、编辑状态、路径；右端**只承载 Run 与全部调试控制按钮**（启动/继续、暂停、单步跳过/进入/跳出、停止）。**不得恢复 `Code / Tests 12 / Preview` 这三个分段按钮。** Code 模式的右侧 Detail 不再有 `Diff / Files / Activity / Terminal` 这些 Tabs。
- 中央代码编辑器必须复用真实编辑器实现：Tauri 使用 `apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx`（CodeMirror 6）；legacy egui 使用 `show_code_editor` / `show_demo_editor` / `show_real_editor`。不得用静态文本替代真实编辑器。
- 编辑器保持：行号、语法高亮、光标行列、文本编辑、滚动、保存、打开、真实文件与 demo 文件切换。
- 编辑器中的空格保持普通空格，不启用 `highlightWhitespace` 点状字符；Settings 不再提供 Render whitespace 开关。Gutter 点击与 `F9` 都可切换当前行断点，断点标记随 debug session 持久化。
- Console 与 Debug 共用 Code 模式底部 Dock，由顶部 flex-flow `ResizeHandle` 拖动变高；F5/F7 与 Console 按钮可打开。Debug 内部 Call Stack / Variables / Breakpoints / Debug Console 四栏之间的竖线可拖动重新分配宽度（单栏最小 76px）。
- Code 模式打开项目：Files 头部的 Open folder / `Ctrl+Shift+O` 调起以主窗口为 parent 的原生目录对话框；Rust core 规范化路径并去除 Windows `\\?\` 前缀；成功后替换 workspace、清空旧 real/demo tabs 和文档状态、刷新真实文件树，不保留旧项目内容。
- 编辑器底部状态行：`Ln / Col`、`Spaces`、语言、`UTF-8`、测试状态、`main`、`3 changes`、Console 开关。
- **Code 模式不显示 AI Composer**；Agent 使用底部 Composer，Orchestrate 只使用当前 Topic 线程内的单个 composer，不渲染全局 composer。
- 最底部 Center Footer：工作区、分支和语言/编码状态。

#### Agent 模式

- 中央为 Orca 风格活动流：调度时间、任务段落、活动行、Worked 行、inline code chip、回复/状态 pill。
- 不把每段内容做成厚重卡片；保持紧凑、平铺、可滚动的信息流。
- 活动流中的超长文本必须可换行，时间列必须始终留在 Detail/Panel 边界内。
- 底部 AI Composer 与 Center Footer 保留；模型选择弹层包含可随滑块实时更新的 Reasoning effort 进度条，以及 Custom model 输入项。
- 中央聊天必须按当前 Agent provider 渲染对应聊天风格：Claude Code 使用 Claude Code for VS Code 时间线（用户气泡、Thinking、Bash IN/OUT、文件变更 diff），Codex 保留 Codex 聊天流；后续新增 Agent 必须同时实现 provider 接入与对应聊天渲染/风格，不能只接后端。

#### Orchestrate 模式（Orca Branch-first 三栏）

- 主壳固定三栏：左为项目/分支栏（搜索、Import project、项目分组、Branch/Worktree 卡片、每张分支卡右侧的 Agent ProviderIcon 栈、Shared memory library 与 Settings footer），中为会话标签条 + 当前 Agent 会话/分支空态，右为持久 Shared memory layer。左右栏各自可收起为 48px rail，并保留同一位置的恢复按钮；左栏只有一个展开控制，不重复。
- 中央会话区：顶部 `.orca-session-topbar` 显示当前分支的 Agent 会话标签，每个标签的 Agent 图标必须紧凑（10px plain mark / 13px 透明 wrapper，去掉嵌套大边框，必须给关闭按钮留出清晰间距，不得压住关闭按钮或压过标签标题）；左侧分支卡右侧的 Agent 会话图标使用 18px 无边框 chip + 10px plain ProviderIcon + 4px 状态点；`+` 打开 New chat 菜单，必须先展示全部六个 Agent（Codex / Claude Code / Hermes / WorkBuddy / Antigravity / Grokbuild）并让用户选择一个，再创建新的持久 Topic 会话。Orca 模式下中央聊天默认不渲染内联标题/操作/关联工作树头部，聊天时间线直接从会话标签条下方开始，保持全高；右上角 `Tools` 旁的详情按钮打开/关闭 Portal 到 body 的紧凑弹窗，弹窗内不再重复线程标题或大号 Agent 标志，只保留 status、Thread ID、描述、操作行（Orca 模式把旧 Subtopic 替换为创建 Git 分支的 New branch，Edit / Merge to parent / Shared memory / Link）、关联 Worktree 区和注入记忆提示。弹窗可再次点击同一按钮、关闭按钮、点击外部或按 Esc 关闭。无会话时显示分支空态与六个 Agent 启动卡。
- 右侧 Memory layer：`MEMORY LAYER` / `Shared memory` 标题、Global/Branch/Current/Pinned 统计、All/Pinned/Global/Current 过滤、搜索、记忆卡（pin/edit/delete）、Add memory、当前线程摘要；关闭后收成 48px `Memory` restore rail。
- 顶部 `Tools` 菜单继续作为高级功能的唯一入口：`Start a run`（在当前分支下启动并行 Worker）、Fleet、Worktrees、Review、Worker Chat、Terminal、Bots、Design Mode、Run Anywhere。选择工具后仅替换中央栏为 `.orca-tools-view`，显示 `Back to Topic`；左项目/分支栏与右 Memory layer 保持原位和状态。
- 主屏不出现旧 Orchestrate 顶栏、外层 workspace tab、Center Footer、全局 Composer、平行聊天输入、旧 Topics 树或多个挂载的 Topics workspace；左侧是分支，不是会话。
- **Orchestrate v2 工作区**（上述三栏壳内，Tools overlay 中心承载真实功能；状态与 API 由 `crates/lumina-core/src/orchestrate.rs`、协议和 `apps/desktop` 承载，不能退回静态 demo）：
  - Tools 内的 Orchestrate 工具栏：Run 选择、Run Anywhere 机器选择（Local / SSH / Cloud VM）、New worktree、Split right/down/quad/reset、More 菜单。
  - **Orchestrate Projects**：持久化在 `AppSettings.orchestrate.projectRoots` / `selectedProjectRoot`；Orca 左栏顶部始终有可见的 `Import project` 按钮（调用原生文件夹选择器，追加项目并设为 `selectedProjectRoot`，不切换模式、不替换 Code workspace），下方按项目分组展示主分支与 managed worktree 分支卡。New Worktree modal 仍提供 Project 选择器与 `Add project`。Git 项目显示主工作区与各 Worktree 分支；未使用 Git 管理的文件夹只显示单张 `Whole folder` 卡片。当前 Topic 的 `projectRoot` 优先，缺失时回退到 `selectedProjectRoot` / workspace root。
  - **Split Anything（Tools overlay）**：每个 pane 有可拖拽的 surface tabs、可关闭标签、`+` 添加 tab；支持 1/2/4 pane（single / columns / rows / quad）、6px 可拖拽 divider、拖 tab 到另一 pane 移动、拖到单 pane 右侧/底部边缘拆分；布局持久化到 `AppSettings.orchestrate.layout`。pane surface 为 Fleet、Topics、Bots、Worktrees、Review、Design、Run Anywhere、Worker Chat、Terminal。
  - **Orca Bots**：左侧 Bots roster，中央 Bots surface；每个 bot 有 purpose、六个 provider（Codex / Claude Code / Hermes / WorkBuddy / Antigravity / Grokbuild）、model/effort、permission、project、`SOUL.md`、`MEMORY.md`、sources（Chat / GitHub / Linear / Slack / Schedule）与 schedule；支持创建/删除/暂停 bot、编辑记忆、通过 `orchestrateBotAsk` 将 job 派发到隔离 worktree、Inbox 展示状态和 open run。GitHub/Linear/Slack 的手填 intake 不是原生账号连接；未实现的 OAuth/监听服务必须在 `docs/orca-parity.md` 明确标记。
  - **Orchestrate Agents**：`orchestrateStart` 创建并行 workers（默认 3，每个 worker 独立 git worktree）；支持 Pause/Resume All、Add worker、Worker Chat、审批 Allow/Deny、Stop/Retry/Remove worker；每个 worker 保留 provider、model、effort、permission、task、transcript、summary 与变更统计。Remove worker 必须先停止通道并从 run 删除 worker 记录，将计划步归还 Lead，同时把对应 worktree detach 后保留在 Worktrees 中，不能静默删除文件。Lead、Bot、Worker 和 New Worktree 都可选择全部六个 provider；Hermes/WorkBuddy/Antigravity/Grokbuild 的聊天界面复用 Codex renderer，但内部必须走各自 native CLI adapter 和自己的发送链路，不能借 Codex app-server 执行；各自图标、输出角色、强度选项、权限名称和启动配置持久化到 `AppSettings.agent.providerProfiles`。
  - **Run Anywhere**：Local、SSH host、Cloud VM（SSH）machine profiles；展示状态点、remote repo/worktree root、Test connection；选择默认 host 后新 worktree/worker 在该 host 执行（SSH 使用 BatchMode + 8s 超时）；不得把机器切换写死成本地。
  - **Review AI Output**：读取真实 worktree diff；逐行或范围添加 review note，支持 Resolve/Reopen/Delete，一条 batch 通过 `orchestrateReviewSend` 发回对应 worker；命中行有清楚 hover `+` 与选中范围。
  - **Git Integration**：Worktree 支持真实 stage/commit/可选 push（`orchestrateCommitWorktree`）；PR checks 通过本机或 SSH 主机的 `gh pr view` 读取失败检查与 requested review（`orchestratePullRequestFeedback`），有 attached worker 时作为 follow-up 发回。没有 GitHub 登录、无 PR 或 `gh` 缺失时必须显示真实错误，不能伪造通过。
  - **Chat ↔ Terminal**：停止或完成的 Worker 若保存了 Codex/Claude session id，可在 Worker Chat 点击 `Continue in Terminal`，在新 worktree PTY 中运行 `codex resume <id>` / `claude --resume <id>`；该终端必须出现在 Orchestrate 的 Terminal surface，不得误打开 Code Console。反向从任意终端会话导入 Chat 尚未实现，需在 parity ledger 中明确标记。
  - **Topic-first Worktrees**：左栏主结构是项目/分支而不是会话树；每个分支卡右侧显示该分支内 Agent 会话的 ProviderIcon 栈。分支内可以有多个持久 Topic 会话（顶部标签），会话内旧 `Subtopic` 操作替换为创建/切换真实 Git 分支的 `New branch`（通过 Worktree）；Topic、Worktree、Run、Worker 继续持久化 `topicId`。Worker 启动与续聊注入当前分支 Topic 路径、摘要、祖先/分支共享记忆；Worker 结果、Review 批注、commit/merge/PR 事件回写 Topic 线程与共享记忆。Worker Chat、Review、Design、Bots、Fleet 提供返回当前 Topic 的入口；Terminal 可从 Topic/Worktree 续接 Worker session。无法使用 Git 的文件夹保持单工作区，不伪造分支。
  - **Parallel Worktrees**：展示 main checkout 与 managed worktrees；Create worktree（Project / Run on / Name / Branch from / 六个 Agent 选择 / Initial task），可 Open in Code、Review、Terminal、Commit（stage/commit/可选 push）、Merge、Create PR（`gh`）、PR checks、Remove；每个 worktree 显示 branch、path、host、worker、`+/-` 与状态。PR checks 通过 `gh pr view` 读取失败检查和 requested review，并有 attached worker 时可作为 follow-up 发回；卡片上的 Review 必须打开该 worktree；Remove 必须弹出确认，说明未提交/未跟踪文件会被丢弃，确认后通过 `orchestrateRemoveWorktree(force=true)` 删除；活跃 worker 的 worktree 必须先 Stop/Remove worker。
  - **Design Mode**：URL / HTML 输入，加载到 sandboxed iframe 预览并注入 element picker；hover/click 捕获 tag、selector、outerHTML、computed CSS 与 visible text；多个 annotation 可编辑说明、复制或批量发送到选中的 worker。
  - 所有 Orchestrate 交互必须调用真实 `coreRequest` / Tauri 事件或 mock fallback，不允许只用 toast 假动作；小屏/窄 panel 下 surface 内部可滚动。
- **首次进入必须干净**：没有真实用户数据时，Fleet 不得预置 Lead Run/Worker/Plan/Activity、Recent changes 或 Linked files；左项目/分支栏必须空态可见 `Import project`；New Worktree modal 无可选项目时必须显示 `Add project` 入口；Orca Bots 的 `bots` 必须为空并显示创建入口；Worktrees 只可展示真实选中的 Orchestrate project 与真实 managed worktrees；Review 无 worktree/diff 时显示空状态；Design Mode 不得预填 URL、注入示例 HTML 或提供 “Load sample”；Run Anywhere 只展示真实 local/explicit host profiles。Rust core 不得在 `OrchestrateManager::new` 中创建 sample Run，`OrchestrateSettings::default()` 不得注入 default Bot；加载旧状态时只迁移删除未修改的旧内置样例并保留真实用户记录。Fleet、Project/Branch、Shared memory、Tools/Footer 的计数缺失值必须为 0，禁止用 3/2/1 等演示兜底。
  - **长路径显示**：Linked files 只显示 basename，`title` 保留完整路径；文件名必须单行省略，owner chip 固定宽度，不得换行、重叠或撑破 23px 行高。

### 2.4 Right Detail Panel

必须包含：

- 顶部 Detail Header：
  - 左侧固定一个“隐藏/还原右侧栏”按钮；右侧栏收起后缩为 48px rail，**该按钮保持可见**（不消失），点击可恢复完整 Detail。
  - Code：**不显示 Diff / Files / Activity / Terminal Tabs**；顶部居中显示 Agent 会话标题，右侧放 Conversation history 与 New conversation；内容采用 Claude Code for VS Code 时间线：用户消息气泡、可折叠 `Thinking` 行、`Bash` 工具卡（`IN` / `OUT`）、逐文件 diff 变更卡（`Apply change` / `Compare`），底部保留橙边 Claude Code 风格输入卡。
  - Agent：**只显示 `Changes` 与 `Terminal`**，居中显示。Changes 使用与 Codex 一致的 Git 变更审查布局：顶部 `Branch` 统计（`+`/`-`）、当前分支与比较基线；大 diff 显示 “This diff is large, showing one file at a time” 提示与上一/下一文件；主区显示单文件 unified/split diff（行号、新增/删除背景、截断提示）；右侧为可搜索、可折叠的 `Changed files` 目录树（逐文件 `+N -N` 与状态）；主区与文件树之间的竖向分隔线可拖动调整宽度；支持刷新、复制路径、展开全部、打开文件。统计基于 `git diff <base>` 与未跟踪文本文件。存在 Pending approval 时在 Changes 顶部保留可操作审批条。
- Orchestrate：不渲染旧 Right Detail；右栏固定为持久 Shared memory layer（Global/Branch/Current/Pinned、filters、search、cards、current-thread info），标题与 Current thread 区的 Agent 标记使用紧凑尺寸（10px ProviderIcon），收起为 48px Memory rail。
- 中间内容区：Crumb、标题、状态、chips、分隔线、Chat 行、Done means、Diff/Change 卡片、消息卡、Activity；内容必须可滚动，不能因面板缩放被压缩或裁剪。
- 底部 Reply 区：
  - Code：参考 Claude Code for VS Code 的聊天输入卡片（多行输入 + 当前文件 context chip + 模型与推理强度选择器 + attach + send，不使用 `Replying to:` 标题行）；模型/强度控件与 Agent 底部 Composer 使用同一 ModelEffortControl 状态。
- Orchestrate：不使用 Right Reply；输入只出现在中央当前 Topic composer。
  - Agent：不显示 Reply 区，由中央 Composer 承担输入。

### 2.5 Code Editor 复用（MUST）

- 真实编辑器实现继续使用：
  - `show_code_editor`
  - `show_demo_editor`
  - `show_real_editor`
  - `EditorState` / `Document` / `highlight.rs`
- 不得把 Code 模式改成只读截图、纯文本预览或 mock 代码。
- 所有既有快捷键、文件打开/保存、缩放和终端命令能力必须保持可用。

### 2.6 顶部窗口栏与设置（MUST）

- 整条顶部窗口栏（Left Sidebar header、Center TabBar、Right Detail header）都是窗口拖动区域；按钮、标签、输入框、菜单项等交互控件命中时不触发拖动；双击空白区域切换最大化。
- Settings 覆盖层打开后顶部栏不得失去窗口能力：左侧 `rail-head` 使用真实可点击的关闭/最小化/最大化按钮，`rail-head` 与右侧 `surface-top` 空白区域均支持拖动；禁止用装饰性交通灯或覆盖层阻断顶部栏。
- Agent 历史对话打开必须采用 `thread/resume(excludeTurns=true)` + `thread/turns/list(itemsView="full")` 的分页历史恢复；不得依赖尚未发布的 `thread/items/list`，也不得为加载历史触发全量 `includeTurns` 弃用提示。

## 3. 可拖动尺寸（MUST）

每个主要模块边界都必须支持鼠标悬停识别与拖动调整，不能写死尺寸。

| 模块 | 拖动边缘 | 状态字段 | 范围（逻辑像素） | 默认值 | 光标 |
|---|---|---|---|---|---|
| Left Sidebar | 右侧边缘 | `LayoutState.left_width` | 180–760 | 340 | `ResizeHorizontal` |
| Right Detail | 左侧边缘 | `LayoutState.right_width` | 220–1100（视口钳制） | 510 | `ResizeHorizontal` |
| Center Composer | 上边缘 | `LayoutState.composer_height` | 76–560 | 96 | `ResizeVertical` |
| Right Reply | 上边缘 | `LayoutState.reply_height` | 76–420 | 88 | `ResizeVertical` |
| Code Console / Debug | Dock 上边缘 | `LayoutState.console_height` | 80–840（视口钳制） | 190 | `ResizeVertical` |
| Changes 文件树 | 内部分隔线 | `--wc-tree-width` | 150–560（保留 diff 最少 220） | 220 | `col-resize` |
| Debug 子面板 | 三条内部竖线 | `debugWeights` | 单栏最小 76，剩余空间自由分配 | 1.05:1:1:1.35 | `col-resize` |

实现约束：

- Tauri 布局统一由 `useResizableLayout` + CSS variables 计算；legacy egui 在每帧由 `OrcaLayout::compute(screen, &self.layout, self.mode, self.console_open)` 根据实际窗口大小计算。禁止在渲染函数中散落固定宽度/高度（`projects_height` 字段仅为旧配置兼容保留，Tauri 不再渲染 Projects 面板）。
- 拖动使用 `ui.interact(handle_rect, id, Sense::drag())`、`Response::drag_delta()`、上下限 clamp 与 `ctx.request_repaint()`。
- hover 或 drag 时必须设置对应 resize 光标，并在边缘绘制强调色高亮线。
- 窗口变窄时先压缩/钳制左右列，保证三列不重叠；内容在各自区域内滚动或裁剪，不允许横向溢出。
- 默认 1600×960，最小 1120×720；Handle 命中区域宽度至少 6px。
- Console/Debug 顶部 Handle 必须位于 Dock 与编辑器的 flex-flow 交界处（不可用绝对定位停在 Code Body 顶部），拖动可把 Dock 拉高到 840px 并按视口剩余高度 clamp（至少保留约 90px 编辑区）。
- 内部 Changes / Debug 分隔线必须使用 pointer events 或等效拖动逻辑，hover/drag 显示 `col-resize` 与 2px 强调线；拖动结束保持宽度并随容器 resize clamp。

## 4. 明确禁止的布局（MUST NOT）

- 禁止回退到旧 LUMINA 紫色玻璃悬浮面板布局。
- 禁止恢复永久 Activity Bar、独立 Debug/Git 侧栏、中心模式切换 Tab 条或底部 Terminal 堆叠；Code 模式的文件标签条是唯一例外，且不得出现模式切换按钮。
- 禁止把 Debug/Git/Tests/Console 做成新的永久侧栏；Console 只作为 Code 模式可折叠抽屉。
- 禁止文件类型图标加边框、圆角底块或描边；`TS`、`TSX`、`{}`、`M↓` 只显示彩色等宽字形。
- 禁止新增未经 `apps/desktop/src/styles/tokens.css`（legacy 同步 `src/theme.rs`）定义的硬编码主题色或默认亮蓝色控件。
- 禁止在界面中使用营销大标题、emoji 图标墙、夸张渐变或高饱和霓虹。
- 禁止在 Activity/Plan/Worker 文本中出现字面量 `**` 或反引号；富文本标记必须由渲染器解析。
- 禁止让模块尺寸固定不可拖动；Handle 不能只在截图里存在，必须真正更新布局状态。
- 禁止把 Code 模式文件标签做成不可关闭的静态文本；打开、切换、关闭都必须使用真实状态。

## 5. 色彩与材质

UI 色值统一放在 `apps/desktop/src/styles/tokens.css`；legacy egui 的 `src/theme.rs` 必须保持同一组色值：

| Token | Value | 用途 |
|---|---|---|
| `BG_ROOT` | `#141414` | 窗口底色 |
| `BG_APP` | `#151515` | Center 背景 |
| `BG_PANEL` | `#1B1B1B` | Sidebar 背景 |
| `BG_PANEL_SOFT` | `#181818` | Detail 背景 / 卡片底 |
| `BG_CARD` | `#1F1F1F` | Composer / Message / Pill |
| `BG_EDITOR` | `#111111` | 编辑器背景 |
| `BG_INPUT` | `#202020` | 输入类控件 |
| `BG_HOVER` | `#292929` | Hover |
| `BG_SELECTED` | `#2B2B2B` | 选中行 |
| `BORDER` | `#2A2A2A` | 1px 分隔 |
| `BORDER_SOFT` | `#222222` | 弱分隔 |
| `BORDER_STRONG` | `#383838` | 强调边框 |
| `TEXT` | `#E6E6E6` | 主文字 |
| `TEXT_SECONDARY` | `#B4B4B4` | 次级文字 |
| `TEXT_MUTED` | `#838383` | 辅助文字 |
| `TEXT_FAINT` | `#5C5C5C` | 弱提示 |
| `ACCENT` | `#F0A43A` | 橙色主强调、选中、needs you |
| `ACCENT_LIGHT` | `#F4BE77` | 橙色高亮 |
| `MINT` | `#56C994` | 成功、运行中、通过 |
| `AMBER` | `#E7B45A` | 警告、等待 |
| `RED` | `#EF7777` | 错误、删除 |
| `BLUE` | `#78A8F5` | TS/TSX、链接、上下文 |

材质规则：

- 以平铺深灰、细 1px 边框、低差异层级为主；不使用旧版发光阴影。
- 小控件圆角 4–8px，卡片 8–12px，Composer/Reply 12–14px。
- 橙色只用于活跃、注意、主操作；绿色用于成功/运行；红色用于错误/删除。
- 保持 `background > panel > card > pill` 的层级，不把所有模块做成同一种实心矩形。

## 6. 排版与间距

- UI 字体：`Segoe UI Variable / Segoe UI`，代码：`Cascadia Code / Cascadia Mono / Consolas`，中文使用系统 CJK 回退。
- 侧栏名称约 13–14px；正文约 12–15px；标题约 16–19px；代码约 12.5–14px。
- 采用 6–10px 紧凑间距与 44px 顶部 Tab 条高度；Detail/Sidebar 边缘保持 12–16px 内边距。
- 不可为了塞内容而把核心文字压到不可读；优先缩短或滚动。
- Appearance/Editor 设置必须提供 **IDE font size / IDE text size**，参考 Rider 的编辑器文字设置：代码字号独立控制，同时可调整整个 IDE 的文字大小；文字变大时对应图标必须通过 `--ui-font-scale` 等比放大。

## 6.1 图标、设置与浮层契约

- **统一图标系统**：`apps/desktop/src/components/Icons.tsx` 是 Tauri UI 的唯一图标源。常规图标采用 16px 网格、圆角描边与一致的视觉重量；文件类型标记必须保持无框 `TS` / `TSX` / `{}` / `M↓` 等字形。
- **Provider 图标**：Codex、Claude Code、Hermes、WorkBuddy、Antigravity 与 Grokbuild 必须使用各自可区分的品牌标记，并通过 `ProviderIcon` 在 Agent 工作区标签、项目/对话侧栏、Bots、Workers、Composer、Code 详情头、Code Reply 模型/推理强度控件、Center Footer 和设置页保持一致；切换 provider 后所有位置同步切换。Orchestrate 顶部栏、Session tabs 与左侧分支卡会话图标必须使用紧凑尺寸（10px 主标记；分支卡 chip 18px、标签 wrapper 13px），不要放大成带厚重外框的徽章。`ProviderIcon` 的尺寸必须由 `--provider-size` 驱动；像旧设置页 `.provider-mark` 的固定 30px 尺寸只能限定在 `.provider .provider-mark` 作用域内，禁止全局覆盖。
- **Code 右上工具栏**：在 Code 模式 Tab Bar 右侧提供 Rider 风格基础操作：New File、Open File、Open Folder、Save、Save All、Find in File、Toggle Console、More / Settings，全部连接到真实 App 动作而不是 toast 占位。
- **设置只保留真实生效的项目**：导航保留 General / Appearance / Editor / Terminal / Agents / Plugins / Shortcuts / Advanced 八页；已移除无后端或前端作用的 Models / Permissions 假页面。Plugins 页分为 Default（随应用打包的 `resource_dir/plugins`）、Custom（用户安装到 app-data `plugins`，支持从文件夹安装与移除）、Official（签名服务端下载预留区）。SettingRow / Card / Select / Segmented 的静态文案通过 `i18n.ts` 翻译，`English` 与 `简体中文` 必须真实更新界面语言。
- **主题必须覆盖三列**：主题/强调色变量集中定义在 `apps/desktop/src/styles/tokens.css`；token 同时作用于左 Sidebar、中央 Workspace、右 Detail、设置覆盖层、弹层和终端。禁止只在 Sidebar 生效而让中/右栏继续使用旧灰色。
- **右键菜单必须 Portal + 夹紧**：Agent 项目/聊天、菜单与其它浮层通过 `ContextMenu` 渲染到 `document.body`，继承根级主题、字体、`--ui-font-scale` 与亮度变量；测量后在视口内夹紧（至少 16px 安全边距），不得被 Sidebar/Detail 的 `overflow` 或堆叠上下文裁剪，也不得在边缘改变字体。
- **字体与编辑器设置要接通真实控件**：Editor font / code font size / IDE text size / line height / indentation / word wrap / ligatures / minimap / breadcrumbs / font smoothing / auto save / trim trailing whitespace 必须作用于 CodeMirror；Terminal 字体、字号、光标、滚动回看、shell 与起始目录必须作用于 xterm/PTY；Agent 的 provider、模型、推理强度、工具权限、审批策略、instructions 与上下文开关必须传入 Rust agent 请求。空格始终按普通空格显示，不使用点状空白渲染。
- **Code AI 模型与强度**：Code 右栏 AI 输入卡必须提供和 Agent 底部 Composer 相同的模型列表、自定义模型输入、Reasoning effort 滑杆和强度按钮，并与 Agent 共用同一状态、写入 Rust agent 请求；不能只显示静态 chip。
- **浮层必须 Portal 到顶层**：Brightness、Model/Effort、Runtime permission、Conversation history、TabBar menu、ContextMenu 等所有弹出层必须通过 `FloatingPopover` / `ContextMenu` 渲染到 `document.body`，使用 `position: fixed`、视口夹紧和顶层 z-index（popover 4500、context-menu 5000、toast 6000）。不得继续作为 Sidebar/Center/Detail 内部的绝对定位子节点，也不得被 `contain`、`overflow` 或聊天 Terminal 的 canvas 遮挡。
- **Provider 权限模式控制**：Code 的 Reply 输入卡和 Agent 的 Composer 都必须显示当前 provider 的 Runtime permission 选择器，并在 provider 切换时自动切换选项。Codex 选项固定为 `Request approval` / `Approve for me` / `Full access`；Claude Code 选项固定为 `Manual` / `Accept edits` / `Plan` / `Auto` / `Ultracode`。选择必须写入 `AppSettings.agent.codexPermissionMode` / `claudePermissionMode`，随 `agentSendMessage.permissionMode` 发往 Rust core，并分别映射到 Codex app-server（`on-request+user`、`on-request+auto_review`、`never+danger-full-access`）或 Claude CLI（`default`、`acceptEdits`、`plan`、`auto`、`bypassPermissions`）；Code 与 Agent 共用同一 provider 设置。
- **打开即新聊天，禁止静态残留**：Code AI 面板与 Agent 聊天在首次打开、provider 切换、点击 New conversation 时必须从干净的新聊天开始，并显示当前 provider 图标；不得渲染写死的 demo/fallback 对话，也不得显示上一个 thread/provider 的消息。浏览器预览的消息存储也必须按 threadId 隔离，不能使用全局数组复用。
- **滑块填充必须实时跟随**：所有 range slider（Sidebar Brightness、Settings Brightness、Reasoning effort）必须以 `--fill` 驱动轨道进度，并在拖动时同步更新轨道、手柄、数值和实际生效状态；禁止把填充百分比写死为 50% 或让自定义样式覆盖全局 fill。
- **语言实现**：`LocaleContext` + `tr()` 覆盖导航、标题、设置项、工具栏、右键菜单、空状态和关键按钮；`document.documentElement.lang` 与 `data-locale` 同步更新。不要添加未被翻译或没有行为的语言选项。


## 7. 状态与交互

必须保留的状态模型：

```text
AppMode     = Code | Agent | Orchestrate
LayoutState = left_width, right_width, projects_height,
              composer_height, reply_height, console_height

Tauri App 另有：
  open_tabs: Vec<OpenTab>        # Code 模式的 demo / real 文件标签
  active_tab_id: Option<String>
  brightness: f32                # 0.8–1.2，经 Rust core AppSettings 持久化
Legacy egui 另有：
  console_open: bool
  ai_input: String
  reply_input: String
  project_search: String
  selected_demo_file: String
```

交互不变量：

- 模式切换入口为 Settings → General → Workspace mode；保留 `Ctrl+1 / Ctrl+2 / Ctrl+3` 作为快捷方式。六个 Agent provider 位于 Settings → Agents，不再放左侧栏；每个 provider 的推理强度、权限档位、图标和可见输出角色随切换更新并持久化。Settings → Agents 必须有 **Orca agent setup**：对当前 provider 做真实命令检测与版本测试，配置 enabled、可执行文件/命令（文件选择与 Auto 重置）、config directory、默认模型、额外启动参数（支持 `{prompt}` / `{model}` / `{effort}` / `{permission}`）和每 Agent 环境变量；这些值必须持久化到 `AgentProviderProfile` 并实际作用于 Codex app-server、Claude CLI 及 Hermes/WorkBuddy/Antigravity/Grokbuild 各自 native CLI adapter（包括本地/远端 Orchestrate worker），不能做 no-op 设置。禁用 provider 在 Rust 层返回 `agentDisabled`，检测失败显示真实错误。
- Agent 中央聊天按当前 provider 渲染对应风格（Claude Code → Claude Code for VS Code 时间线；Codex → Codex 聊天流）；新增 Agent 必须登记 provider 与聊天 renderer/style，不能复用无关 Agent 的聊天样式。
- Code AI 面板和 Agent 聊天首次打开、provider 切换、点击 New conversation 时都必须呈现干净的新聊天与当前 provider 图标；只有真实 Agent 返回或用户发送预览消息后才渲染消息、工具和 diff，不能回退到静态 demo 对话。
- Settings 中仅保留真实生效的设置；主题切换必须覆盖左/中/右三列与设置页，右键菜单必须通过 Portal 夹紧在视口内。
- Code 模式顶部显示打开的脚本标签：点击标签激活，点击 `×` 关闭，关闭当前标签后自动激活相邻标签。
- Agent 模式顶部只显示不可关闭的 `Agent` 标签；Orchestrate 无外层 Tab Bar，直接渲染 Orca 三栏。
- Code/Agent 左下角 footer：齿轮打开 Settings，太阳打开 Brightness 设置；左侧栏顶部 panel toggle 只隐藏/显示左侧栏；Right Detail Header 左侧按钮隐藏/显示右侧栏，收起后右侧栏保留 48px restore rail 与可见按钮。Orchestrate 左栏 footer 为 Shared memory library + Settings，左栏顶部仅一个 panel toggle，右栏关闭后保留 48px Memory restore rail。
- `Ctrl+1` / `Ctrl+2` / `Ctrl+3` 切换 Code / Agent / Orchestrate。
- `Ctrl+J` 切换 Code Console；F5/F7 会打开 Console 并执行命令。
- 拖动已定义模块 Handle 时必须实时更新布局：Tauri 使用 CSS variables + `LayoutSettings`；legacy egui 使用 `LayoutState`。不依赖固定像素。
- 搜索框、Agent Composer、Orchestrate Topic composer、分支卡 Agent 图标、会话标签关闭/重开、右上角 Topic details 弹窗按钮、Import project 与 New chat agent picker、Reply 输入、文件树、文件标签、亮度设置、Handle 都使用真实交互（Tauri: React/CodeMirror；legacy: egui）。
- 截图验证 Hook（当前 Tauri 实现）：
  - `LUMINA_MODE=code|agent|orchestrate` 选择初始模式
  - `LUMINA_CAPTURE=1` 偏移窗口
  - `LUMINA_STAGE=console` 初始打开 Console
  - 真实 Tauri 截图通过 WebView2 DevTools（9334）与 `node scripts/capture-tauri-screens.mjs` 写入 `design/lumina/lumina-tauri-*.png`
- Legacy egui 回退仍支持 `LUMINA_SCREENSHOT=<absolute path>`。

## 8. 完成前强制检查

- 运行 `cargo fmt --all`、`cargo check --workspace`、`cargo build --workspace`、`cargo test --workspace`、`npm --prefix apps/desktop run build`。
- 运行 `node scripts/verify-ui.mjs` 验证浏览器预览交互；启动 Tauri 后运行 `node scripts/verify-tauri.mjs` 验证真实 Core/文件/保存/终端/设置链路。
- 通过 `node scripts/capture-tauri-screens.mjs` 捕获三模式 `design/lumina/lumina-tauri-*.png`（含 `lumina-tauri-orca-topic-details.png` 弹窗态），并与 `design/lumina/lumina-*-mode.png`、`lumina-rust-*.png` 逐项比对：
  - 三列平面深色结构正确
  - Code 顶部为可切换/关闭的文件标签；Agent 为单 `Agent` 标签；Orchestrate 顶部是 Agent 会话标签条 + New chat `+`，主壳始终是项目/分支栏 / 当前会话 / Shared memory 三栏，左侧不显示会话列表和一个会话 composer
  - Code 模式真实编辑器可编辑
  - Agent/Orchestrate 内容无字面量富文本标记；Orca 当前会话默认不渲染内联标题头，聊天区从会话标签条下方开始；右上角详情按钮可展开/关闭 Portal 弹窗，弹窗内无重复标题和大号 Agent 标志；Tools overlay 的 `Back to Topic` 返回当前会话，左右项目/分支栏与 Memory 栏状态保持；新建会话必须经由 New chat 选择 Agent，分支卡的右侧 Agent 图标和会话标签右侧紧凑 ProviderIcon 必须同步
  - Detail 时间/按钮/文本不超出边界
  - Code 模式真实文件树完整可见，左侧栏无模式切换条/Projects 栏，Code 模式无 Composer；Code 顶部栏只承载运行/调试按钮（无 `Code / Tests 12 / Preview` 分段按钮），右侧 Detail 无 Diff Tabs；初始/新会话显示当前 provider 图标的干净新聊天，收到真实或预览消息后才渲染 Claude Code 时间线（用户消息、Thinking、Bash IN/OUT、逐文件 diff、Apply/Compare、输入卡）；Console/Debug Dock 可从顶部 Handle 向上拖大
  - 左下角齿轮 Settings 与太阳 Brightness 可交互，亮度通过设置持久化；Sidebar/Settings Brightness 与 Reasoning effort 滑杆的 `--fill` 轨道随拖动实时更新
  - Agent 中央聊天按 active provider 显示对应风格；Code AI 输入卡可选择与 Agent 底部一致的模型和推理强度，并共享同一 `permissionMode` 选择
  - Brightness/Model/Effort/Permission/History/TabBar 所有浮层 Portal 到 body 且 z-index 高于 Terminal 和面板；六个 provider 的权限选项、独立持久化、Codex/Claude 映射和可见输出角色均通过验证
  - 首次打开、provider 切换和 New conversation 后 Code/Agent 聊天均无静态历史或跨 thread/provider 残留，并显示当前 provider 图标
- Code/Agent 验证五个可拖动边界（Left Sidebar / Right Detail / Center Composer / Right Reply / Code Console）：hover 光标、拖动更新、上下限 clamp、窄窗口不重叠；Orchestrate 验证项目/分支栏与 Memory layer 各自 48px collapse/restore、单一展开按钮、单一可见 composer、右上角 Topic details 弹窗展开/关闭、弹窗无重复标题或大号 Agent 标志、无 Git 项目显示单张 Whole folder 卡片。
- 更新设计参考、实际截图（`lumina-tauri-*`）、本规则、Skill、`component-spec.md`、`AGENTS.md`、`CLAUDE.md`，并同步 `.agents/` 与 `.claude/` 镜像后比对哈希。

