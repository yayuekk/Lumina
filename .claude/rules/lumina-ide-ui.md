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
3. 历史 Rust/egui 对照截图：
   - `design/lumina/lumina-rust-code.png`
   - `design/lumina/lumina-rust-agent.png`
   - `design/lumina/lumina-rust-orchestrate.png`
4. 当前 Tauri 实现：`apps/desktop/src/App.tsx`、`apps/desktop/src/components/`、`apps/desktop/src/styles/`；Rust 核心在 `crates/lumina-core/` 与 `crates/lumina-protocol/`，Tauri Host 在 `apps/desktop/src-tauri/`。旧 egui Shell 在 `src/` 保留作为视觉对照/回退。
5. `.agents/skills/lumina-ide-ui/SKILL.md` 与 `references/component-spec.md`。

用户最新明确要求 > 设计参考图 > 本规则 > Skill 实现建议。若需要演进视觉方向，必须同时更新设计参考、实际截图、本规则、Skill 与 Claude Code 镜像。`n`n> **实现说明：当前主 UI 为 `apps/desktop` 中的 Tauri 2 + React/TypeScript Shell，CodeMirror 6 编辑器，CSS tokens；Rust Core 与协议位于 `crates/`。`src/` 中的 egui Shell 仅作为视觉对照/回退，新界面改动不得只改 egui 而不同步 Tauri。**

## 2. 必须保留的界面骨架（MUST）

### 2.1 全幅三列平面深色 Shell

- 使用全幅、贴边、1px 分隔线的三列布局：**Left Sidebar / Center Workspace / Right Detail**。
- 不使用旧的 LUMINA 悬浮玻璃卡片、紫色主题或大圆角外框。
- 不使用 VS Code 式永久 Activity Bar、Explorer-only 侧栏、全高 Git/Debug 侧栏或底部终端堆叠。Code 模式顶部使用 VS Code 风格“已打开文件”标签条（可切换、可关闭）；Agent/Fleet 顶部只显示单个不可关闭的 `Agent`/`Orchestrate` 工作区标签。

### 2.2 Left Sidebar

必须从上到下包含：

- 窗口头：三个交通灯点、`Lumina` 品牌、右侧 panel toggle 图标。
- Search 输入框：支持过滤，保持深色输入框样式（Tauri 使用 App 状态；legacy egui 使用 `project_search`）。
- 导航项即模式切换：`Agents`、`Fleet`、`Code`（不再显示 `Tasks`、`Automations`）。
- 当前模式对应的主区域：
  - `Code`：Files 文件树（demo 模式展示 18 行；真实模式读取实际目录并可展开/打开）。
  - `Agent`：Agents/Bot 列表、状态、子任务、时间。
  - `Orchestrate`：Fleet（Lumina Lead、W1/W2/W3、Add worker、Linked files）。
- 底部 `Projects` 区域：可展开、可拖动高度，默认只显示标题行。
- 最底部 footer：齿轮（Settings）图标、太阳（Brightness settings）图标、声音条、当前上下文文本；Brightness 通过 Rust core `AppSettings.brightness` 持久化（0.8–1.2）。

### 2.3 Center Workspace

顶部 Tab Bar 不再放模式切换按钮（模式由 Left Sidebar 切换）：

- Code 模式：只显示当前打开的代码文件标签（VS Code 风格），每个脚本一个标签，支持切换和 `×` 关闭；不显示模式切换项或上下文 Tab。标签区右侧保留 `+`（打开文件）与更多菜单。
- Agent 模式：只显示一个不可关闭的 `Agent` 工作区标签。
- Fleet 模式：只显示一个不可关闭的 `Orchestrate` 工作区标签。
- 切换模式必须真实改变中央内容、左侧主区域和右侧 Detail 内容；关闭当前 Code 标签后自动激活相邻标签。

各模式内容：

#### Code 模式

- 顶部 File Bar：文件类型字形（无框）、文件名、编辑状态、路径、`Code / Tests 12 / Preview` 分段控件、Run 按钮。
- 中央代码编辑器必须复用真实编辑器实现：Tauri 使用 `apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx`（CodeMirror 6）；legacy egui 使用 `show_code_editor` / `show_demo_editor` / `show_real_editor`。不得用静态文本替代真实编辑器。
- 编辑器保持：行号、语法高亮、光标行列、文本编辑、滚动、保存、打开、真实文件与 demo 文件切换。
- Console 为 Code 模式下的可展开、可拖动高度抽屉；F5/F7 与 Console 按钮可打开。
- 编辑器底部状态行：`Ln / Col`、`Spaces`、语言、`UTF-8`、测试状态、`main`、`3 changes`、Console 开关。
- 底部 AI Composer：多行输入、`@`/`/` 提示、上下文 chip、模型标签、mic、send。
- 最底部 Center Footer：工作区、分支和语言/编码状态。

#### Agent 模式

- 中央为 Orca 风格活动流：调度时间、任务段落、活动行、Worked 行、inline code chip、回复/状态 pill。
- 不把每段内容做成厚重卡片；保持紧凑、平铺、可滚动的信息流。
- 活动流中的超长文本必须可换行，时间列必须始终留在 Detail/Panel 边界内。
- 底部 AI Composer 与 Center Footer 保留。

#### Orchestrate 模式

- 顶部：任务标题、`Lead running · 2 active · 1 needs you`、Pause all / more 控件。
- Lead 说明区：Coordinator 的头像、名称、拆分说明和 inline code。
- Plan 卡片：4 步计划，显示 Done / Active / Todo、owner、耗时/阻塞状态。
- Workers 区：W1/W2/W3 卡片，显示状态、worktree、变更统计或等待/问题说明、进度条；窄宽度时自动改为纵向堆叠。
- Activity 区：Lead 指派、W1 开始、W1 编辑、W3 needs you、W2 queued。
- Recent changes 卡片：文件、owner、+/− 统计。
- 底部 Composer 与 Center Footer。

### 2.4 Right Detail Panel

必须包含：

- 顶部 Detail Tabs：
  - Code：`Thread 1 / Diff / Files / Activity`
  - Agent：`Home 1 / Connectors / Chats / Files`
  - Orchestrate：`Worker 1 / Plan 1 / Chats / Files`
- 中间内容区：Crumb、标题、状态、chips、分隔线、Chat 行、Done means、Diff/Change 卡片、消息卡、Activity。
- 底部 Reply 区：`Replying to: …`、可编辑输入框、发送按钮；高度可拖动。
- 内容区必须可垂直滚动；Activity 的时间必须在面板内部右对齐，不能溢出或被裁剪。

### 2.5 Code Editor 复用（MUST）

- 真实编辑器实现继续使用：
  - `show_code_editor`
  - `show_demo_editor`
  - `show_real_editor`
  - `EditorState` / `Document` / `highlight.rs`
- 不得把 Code 模式改成只读截图、纯文本预览或 mock 代码。
- 所有既有快捷键、文件打开/保存、缩放和终端命令能力必须保持可用。

## 3. 可拖动尺寸（MUST）

每个主要模块边界都必须支持鼠标悬停识别与拖动调整，不能写死尺寸。

| 模块 | 拖动边缘 | 状态字段 | 范围（逻辑像素） | 默认值 | 光标 |
|---|---|---|---|---|---|
| Left Sidebar | 右侧边缘 | `LayoutState.left_width` | 180–480 | 340 | `ResizeHorizontal` |
| Right Detail | 左侧边缘 | `LayoutState.right_width` | 220–720 | 510 | `ResizeHorizontal` |
| Projects | 上边缘 | `LayoutState.projects_height` | 40–280 | 40 | `ResizeVertical` |
| Center Composer | 上边缘 | `LayoutState.composer_height` | 76–300 | 96 | `ResizeVertical` |
| Right Reply | 上边缘 | `LayoutState.reply_height` | 76–240 | 88 | `ResizeVertical` |
| Code Console | 上边缘 | `LayoutState.console_height` | 80–420 | 190 | `ResizeVertical` |

实现约束：

- 布局必须在每帧由 `OrcaLayout::compute(screen, &self.layout, self.mode, self.console_open)` 根据实际窗口大小计算，禁止在渲染函数中散落固定宽度/高度。
- 拖动使用 `ui.interact(handle_rect, id, Sense::drag())`、`Response::drag_delta()`、上下限 clamp 与 `ctx.request_repaint()`。
- hover 或 drag 时必须设置对应 resize 光标，并在边缘绘制强调色高亮线。
- 窗口变窄时先压缩/钳制左右列，保证三列不重叠；内容在各自区域内滚动或裁剪，不允许横向溢出。
- 默认 1600×960，最小 1120×720；Handle 命中区域宽度至少 6px。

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

- 左侧 `Agents` / `Fleet` / `Code` 是唯一模式切换入口；映射为 Agent / Orchestrate / Code。
- Code 模式顶部显示打开的脚本标签：点击标签激活，点击 `×` 关闭，关闭当前标签后自动激活相邻标签。
- Agent/Fleet 模式顶部只显示不可关闭的 `Agent` / `Orchestrate` 标签。
- 左下角 footer：齿轮打开 Settings，太阳打开 Brightness 设置。
- `Ctrl+1` / `Ctrl+2` / `Ctrl+3` 切换 Code / Agent / Orchestrate。
- `Ctrl+J` 切换 Code Console；F5/F7 会打开 Console 并执行命令。
- 拖动已定义模块 Handle 时必须实时更新布局：Tauri 使用 CSS variables + `LayoutSettings`；legacy egui 使用 `LayoutState`。不依赖固定像素。
- 搜索框、Composer、Reply 输入、文件树、文件标签、亮度设置、Handle 都使用真实交互（Tauri: React/CodeMirror；legacy: egui）。
- 截图验证 Hook（当前 Tauri 实现）：
  - `LUMINA_MODE=code|agent|orchestrate` 选择初始模式
  - `LUMINA_CAPTURE=1` 偏移窗口
  - `LUMINA_STAGE=console` 初始打开 Console
  - 真实 Tauri 截图通过 WebView2 DevTools（9334）与 `node scripts/capture-tauri-screens.mjs` 写入 `design/lumina/lumina-tauri-*.png`
- Legacy egui 回退仍支持 `LUMINA_SCREENSHOT=<absolute path>`。

## 8. 完成前强制检查

- 运行 `cargo fmt --all`、`cargo check --workspace`、`cargo build --workspace`、`cargo test --workspace`、`npm --prefix apps/desktop run build`。
- 运行 `node scripts/verify-ui.mjs` 验证浏览器预览交互；启动 Tauri 后运行 `node scripts/verify-tauri.mjs` 验证真实 Core/文件/保存/终端/设置链路。
- 通过 `node scripts/capture-tauri-screens.mjs` 捕获三模式 `design/lumina/lumina-tauri-*.png`，并与 `design/lumina/lumina-*-mode.png`、`lumina-rust-*.png` 逐项比对：
  - 三列平面深色结构正确
  - Center 顶部 Code 文件标签（可切换/关闭）与 Agent/Fleet 单标签正确；无中心模式切换 Tab
  - Code 模式真实编辑器可编辑
  - Agent/Orchestrate 内容无字面量富文本标记
  - Detail 时间/按钮/文本不超出边界
  - 左栏 18 行文件树完整可见
  - 左下角齿轮 Settings 与太阳 Brightness 可交互，亮度通过设置持久化
- 验证六个可拖动边界：hover 光标、拖动更新、上下限 clamp、窄窗口不重叠。
- 更新设计参考、实际截图（`lumina-tauri-*`）、本规则、Skill、`component-spec.md`、`AGENTS.md`、`CLAUDE.md`，并同步 `.agents/` 与 `.claude/` 镜像后比对哈希。

