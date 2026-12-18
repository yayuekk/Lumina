# LUMINA Agent IDE — Approved Design References

本目录包含 LUMINA Agent IDE 的 Orca-style 平面深色设计参考、当前 Tauri 2 实际运行截图，以及历史 Rust/egui 对照截图。

## 设计参考（1600×960 CSS 高保真稿）

- `lumina-code-mode.png`：Code 模式。左侧文件树，中央代码编辑器 + AI Composer，右侧 Thread / Diff / Activity，顶部可切换 `Code | Agent | Orchestrate`。
- `lumina-agent-mode.png`：Agent 模式。左侧 Agent/Bot 列表，中央活动流，右侧任务详情与 Quick Reply，复刻 Orca 参考截图的紧凑信息密度。
- `lumina-orchestrate-mode.png`：Orchestrate 模式。左侧 Fleet（Lead + Workers），中央 Plan / Workers / Activity / Recent changes，右侧选中 Worker 的详情、Diff 与回复区。

三张共享同一骨架：左侧导航与文件/Agent/Fleet 侧栏、中央模式工作区、右侧上下文面板。所有主要模块边界均可拖动调整尺寸。

## 当前 Tauri 2 实际运行截图

- `lumina-tauri-code.png`：`LUMINA_MODE=code` 的真实 Tauri 2 WebView2 截图。
- `lumina-tauri-agent.png`：`LUMINA_MODE=agent` 的真实 Tauri 2 WebView2 截图。
- `lumina-tauri-orchestrate.png`：Orca 模式内 Advanced Orchestration 工作区的真实 Tauri 2 截图。
- `lumina-tauri-orca-topics.png`：Topic-first Orca 工作区。左侧为项目下真实 Git worktree（含外部检出），顶部为当前 worktree 内按 Agent 区分的聊天标签，右侧为共享记忆。
- `lumina-tauri-orca-topic-details.png`：话题详情弹出层与“新建工作树”入口。
- `lumina-tauri-orca-new-worktree.png`：新建工作树弹窗，支持 Existing branch / New branch、新分支名称与 Branch from。

当前主应用默认 1600×960 逻辑像素，最小 1120×720；Windows 125% DPI 下截图为 2000×1200 物理像素。旧 egui 实现的对照截图仍保留为 `lumina-rust-code.png`、`lumina-rust-agent.png`、`lumina-rust-orchestrate.png`。

## 截图与交互复现

### Tauri 2 当前主实现

```powershell
# 启动 Tauri 开发模式
npm --prefix apps/desktop run tauri dev

# 构建发布版可执行文件
npm --prefix apps/desktop run tauri build -- --no-bundle
```

真实 WebView2 验收截图：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9334 --remote-allow-origins=* --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"
$env:LUMINA_MODE = "code"   # code | agent | orchestrate
$env:LUMINA_CAPTURE = "1"
D:\Rust_Project\Code-IDE\target\release\lumina-desktop.exe
node scripts\capture-tauri-screens.mjs
```

### Legacy egui 对照实现

```powershell
$env:LUMINA_MODE = "code"        # code | agent | orchestrate
$env:LUMINA_CAPTURE = "1"        # 偏移窗口，避开桌面左侧悬浮物
$env:LUMINA_SCREENSHOT = "D:\Rust_Project\Code-IDE\design\lumina\lumina-rust-code.png"
cargo run
```

应用在截图写入后会自行关闭。也可用 `Ctrl+1` / `Ctrl+2` / `Ctrl+3` 切换模式，`Ctrl+J` 开关 Code 模式的 Console 抽屉。

## 可拖动模块边界

- 左栏右侧边缘：调整 Sidebar 宽度。
- 右栏左侧边缘：调整 Detail 宽度。
- 左侧 Projects 上边缘：调整 Projects 高度。
- 中央 Composer 上边缘：调整 AI Composer 高度。
- 右侧 Reply 上边缘：调整回复区高度。
- Code 模式 Console 抽屉上边缘：调整控制台高度。

悬停时应出现横向/纵向 resize 光标，并显示强调色高亮线。

## 规范入口

- `AGENTS.md` / `CLAUDE.md`：项目总规则与校验流程。
- `.agents/rules/lumina-ide-ui.md` / `.claude/rules/lumina-ide-ui.md`：详细 UI 规范。
- `.agents/skills/lumina-ide-ui/SKILL.md` / `.claude/skills/lumina-ide-ui/SKILL.md`：实现与验收 Skill。
- `.agents/skills/lumina-ide-ui/references/component-spec.md`：组件尺寸、布局与状态规格。
