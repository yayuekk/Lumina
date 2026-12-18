# LUMINA Settings — 二级设置界面设计提案

面向 `apps/desktop`（Tauri 2 + React + TypeScript）的 Settings 全屏二级界面设计稿。视觉完全沿用 LUMINA Orca-style 平面深色系统（`tokens.css`），与 Code / Agent / Orchestrate 主界面保持同一骨架语言。

![General](./captures/general.png)

## 设计概念：设置是工作区，不是弹窗

- **两级导航**：左侧 Settings Rail（270px）负责定位设置域，右侧单滚动页面负责当前页内容；不再使用小弹窗或全屏级联模态。
- **平铺工作区**：左侧栏沿用主界面面板 token（`--bg-panel` / `--border`）；右侧内容区使用 `--bg-app` 画布 + 卡片（`--bg-card`），不引入玻璃、渐变发光或新主题。
- **橙色只表达状态**：选中项左侧 2px 橙条、开启的 Switch、主操作 Done、焦点高亮；危险操作使用 `--red`。
- **即时生效**：修改立即应用到 IDE 并持久化到 Rust core，顶部只保留 `Reset page` 与 `Done`，不设置底部保存栏。
- **每个设置域一页**：页面统一为「Hero → 2 列卡片网格」，卡片内部是 54px 行高的 label / description / control 三段式，适配 1600×960 目标画布与 1120×720 最小窗口。

## 信息架构

| 分组 | 页面 | 覆盖内容 |
|---|---|---|
| Workspace | **General** | 语言、启动行为、更新通道、默认应用行为、隐私、配置导出 |
| Theme & Display | **Appearance** | 主题（Orca Charcoal / Graphite Blue / Sandstone / Carbon Mono）、强调色、亮度（80–120%）、密度 |
| Text & Editing | **Editor** | 字体、字号、行高、连字、字体平滑、自动保存、格式化、编辑器行为（实时预览） |
| Shell | **Terminal** | 默认 Shell、启动目录、环境变量、终端字体/字号/光标、滚动缓冲、Code Console 集成 |
| Agent Configuration | **Agents** | 默认 Agent、工作区隔离、审批策略、并行数、重试、预算、单个 Agent 的显示名、模型、回退模型、推理强度、工具权限、上下文、记忆、指令（AGENT.md）、能力 |
| Model Providers | **Models & Providers** | Anthropic / OpenAI / 本地 Ollama 连接状态、密钥管理、默认路由、回退、模型目录 |
| Policy & Access | **Permissions** | 文件/终端/网络/密钥/插件权限、工作区信任、剪贴板、审计日志 |
| Keyboard | **Shortcuts** | 快捷键列表、预设 keymap、冲突策略、快捷提示开关 |
| System | **Advanced** | 日志级别、硬件加速、诊断导出、代理、缓存、危险区（恢复默认）、关于 |

## 关键交互

- **搜索设置**：Rail 顶部搜索框，Ctrl K 聚焦；输入即时过滤左栏条目，无结果时给出建议。
- **主题与强调色**：选择后立即重写 `--accent*` 与 `--bg-*` CSS 变量，整个设置界面立即换肤并同步到主界面。
- **亮度**：与侧栏 footer 太阳按钮同一个 `AppSettings.brightness`（0.8–1.2），滑块拖动实时更新 `--settings-brightness`，范围与 Rust core 的 clamp 保持一致。
- **Agent 配置**：左侧 Agent roster 选中某个 Agent，右侧详情卡片即切换为该 Agent 的配置；行为卡片中的默认项对全部 Agent 生效。
- **实时预览**：Editor 页顶部的代码预览随字号/行高/字体变化；Appearance 页顶部是三栏 shell 缩略预览 + 当前主题名。
- **键盘**：Esc 返回工作区（对应主界面 `Back to workspace`）；Ctrl K 聚焦搜索。

## 文件清单

| 文件 | 说明 |
|---|---|
| `index.html` | 设置窗口壳层（rail + surface + 顶栏 + 页面容器） |
| `settings.css` | 全部样式，直接复用 `apps/desktop/src/styles/tokens.css` 的变量 |
| `settings.js` | 9 个设置页的渲染与交互（无框架、无构建，直接双击可预览） |
| `capture.mjs` | 用本机 Chrome/Edge 无头模式按 1600×960@2x 重新生成全部设计稿截图（`node design/lumina/settings/capture.mjs`） |

## 截图

| 页面 | 1600×960@2x 设计稿 |
|---|---|
| General | `captures/general.png` |
| Appearance | `captures/appearance.png` |
| Editor | `captures/editor.png` |
| Agents | `captures/agents.png` |
| Models & Providers | `captures/models.png` |
| Permissions | `captures/permissions.png` |
| Shortcuts | `captures/shortcuts.png` |
| Advanced | `captures/advanced.png` |
| Terminal | `captures/terminal.png` |

## 落地映射（后续实现到 `apps/desktop`）

1. **入口**：`Sidebar.tsx` 左下角齿轮（Settings）→ `App.tsx` 中 `settingsOpen` 状态，渲染全屏 `SettingsView` 覆盖主 shell；Esc / Done 关闭并返回原模式。
2. **组件拆分**：`components/settings/SettingsShell.tsx`、`SettingsNav.tsx`、`SettingsPage.tsx`、`SettingRow.tsx`、`controls/{Switch,Select,Stepper,Segmented,Slider,ThemeGrid}.tsx`。
3. **样式**：新增 `styles/settings.css`，只用 `tokens.css` 已有变量；不再引入独立颜色。
4. **协议**：扩展 `crates/lumina-protocol` 的 `AppSettings`（theme、accent、fontSize、lineHeight、editorFont、autoSave、terminal、agent 默认项与单个 Agent 配置等），由 `crates/lumina-core` 校验（字号/亮度 clamp）并持久化；TS 绑定由 `ts-rs` 生成。
5. **Agent 配置存储**：Agent 实例配置属于 workspace 级数据，由 Rust core 的 AgentManager 管理；`Agents` 页只读写这一份数据，UI 不成为第二数据源。
6. **主题应用**：CSS 变量由 `Settings` 的派生值写入 `document.documentElement.style`（或 `.app-shell` 的 `style`），确保主界面 Code / Agent / Orchestrate 同步换肤。

## 已落地的 Tauri 实现（apps/desktop）

- `apps/desktop/src/components/SettingsView.tsx`：9 个页面完整实现（General / Appearance / Editor / Terminal / Agents / Models & Providers / Permissions / Shortcuts / Advanced），全部为受控 React 组件，修改即时生效。
- `apps/desktop/src/styles/settings.css`：设置 overlay 的 LUMINA Orca 平面深色样式；`tokens.css` 追加了 11 组离线字体 `@font-face`（Fira Code、JetBrains Mono、Cascadia Code、IBM Plex Mono、Source Code Pro、Roboto Mono、Inconsolata、Space Mono、DM Mono、Inter、IBM Plex Sans）。
- 入口：`Sidebar.tsx` 左下角齿轮 → `openSettings`；`App.tsx` 渲染 `SettingsView`，支持 `Ctrl+,` / `Ctrl+G` 打开与 `Esc` / `Back to workspace` / `Done` 关闭。
- 持久化：`AppSettings` 扩展为 `layout / brightness / general / appearance / editor / terminal / agent / models / permissions / shortcuts / advanced`；`crates/lumina-core` 负责 clamp 与落盘，`crates/lumina-protocol` 生成 TypeScript 绑定。
- 多 Agent：`AgentSettings.agents: AgentConfig[]` 保存每个 agent 的模型、回退模型、推理强度、工具权限、上下文窗口、记忆、流式响应、隔离方式、审批策略、预算与系统指令；`Agents` 页面支持新增 Agent 并切换编辑。
- 实时生效：主题/强调色/亮度/UI 密度/字体作用于主 shell CSS 变量；编辑器字体/字号/行高/换行/连字/缩进作用于 CodeMirror；终端字体/字号/光标/滚动缓冲作用于 xterm.js；Agent 默认配置用于新会话。
- 验收脚本：`node scripts/verify-ui.mjs` 已覆盖设置入口、主题、强调色、编辑器字体、添加 Agent、权限页与持久化，38/38 通过。
- 实现截图：`design/lumina/settings/tauri-*.png`（1600×960@2x，由 `node scripts/capture-settings-ui.mjs` 生成）。