# LUMINA — Agent IDE

LUMINA is a cross-platform AI-native desktop code IDE with a custom Orca-style dark interface. The desktop UI is built with **Tauri 2 + React + TypeScript**, while the core logic stays in **Rust**.

![LUMINA Code mode](design/lumina/lumina-code-mode.png)

## Highlights

- **Code / Agent / Orchestrate** three-mode workspace; Orchestrate uses an Orca-style branch-first command center while Code and Agent use the IDE shell
- **Orca Topics / Topic-first Worktrees**: each branch can host multiple persistent agent threads, automatic shared memory injection, a shared-memory layer and merge-to-parent summaries; Git projects create real worktree branches while non-Git folders remain one whole workspace; Topics create, attach and launch linked worktrees/workers that inherit topic context and write results, review notes and Git events back
- **Orca branch-first Orchestrate workspace**: LUMINA-styled left project list with visible Import project and branch/worktree cards (agent icons on the right), center Agent session tabs where `+` opens the agent picker and the active chat has one composer, and a persistent right Shared memory layer
- **Orchestrate v2**: Tools menu for Start a run, Orca Bots, parallel Orchestrate Agents, Run Anywhere hosts, line-level Review AI Output, Worktree commit/push + PR checks, a global Worktrees overview/control plane, Design Mode and Split Anything
- Real **CodeMirror 6** editor with syntax highlighting, folding, selections, Find and save
- Real project tree with lazy directory loading, file open and native dialogs
- Code/Agent right-hand contextual detail panel with a visible 48px restore rail
- Resizable Sidebar, Detail, Composer, Reply and Console panels in the Code/Agent IDE shell; fixed collapsible Topic-tree and Shared-memory rails in Orchestrate
- Integrated Console backed by real command execution in Rust
- Rust-owned workspace, document revisions, file save, terminal process and settings persistence
- Versioned Rust protocol with generated TypeScript bindings (`ts-rs`)
- Six first-class provider identities across Agent, Code AI and Orchestrate: Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild; the four named additions reuse the Codex conversation renderer but execute and send messages through their own native CLI adapters
- Orca-style **Agent setup** in Settings → Agents: live command/version detection, executable and config-directory overrides, default model, launch arguments and isolated environment variables applied directly to the real runtime without ccswitch
- [`docs/orca-parity.md`](docs/orca-parity.md) is the explicit Orca capability ledger: local implemented workflows are verified, while external-service or cross-device gaps are marked rather than simulated
- LUMINA host-rendered declarative plugin surface (no raw HTML/CSS/plugin injection)
- Legacy egui shell retained under `src/` as a visual parity reference and fallback

## Screenshots

| Code | Agent |
|---|---|
| ![Code mode](design/lumina/lumina-tauri-code.png) | ![Agent mode](design/lumina/lumina-tauri-agent.png) |

![Orchestrate mode](design/lumina/lumina-tauri-orchestrate.png)

![Orca Topics inside Orchestrate](design/lumina/lumina-tauri-orca-topics.png)

![Orca Topic details popover](design/lumina/lumina-tauri-orca-topic-details.png)

## Quick start

### Open the built app

Windows build artifacts are kept in `releases/`:

- `releases/lumina-desktop.exe` — portable executable
- `releases/Lumina-0.1.0-x64-setup.exe` — NSIS installer
- `releases/Lumina-0.1.0-x64.msi` — MSI installer

> Generated binaries and `target/` are ignored by Git. Build them locally with the commands below.

The one-click launcher is `scripts/run-lumina.bat`. It starts the newest local build from `target/release/lumina-desktop.exe` first and falls back to the portable copy in `releases/lumina-desktop.exe`. After rebuilding, refresh the portable copy if you want `releases/` to match:

```powershell
Copy-Item target\release\lumina-desktop.exe releases\lumina-desktop.exe -Force
```

### Development

Prerequisites: Rust stable, Node.js 20+, npm, and the Tauri 2 platform dependencies for your OS.

```powershell
npm --prefix apps/desktop install
npm --prefix apps/desktop run tauri dev
```

### Production build

```powershell
npm --prefix apps/desktop run tauri build
```

The executable is written to `target/release/lumina-desktop.exe`; installers are written under `target/release/bundle/`.
The launcher (`scripts/run-lumina.bat`) always prefers this newer executable over the portable fallback.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+1` / `Ctrl+2` / `Ctrl+3` | Switch Code / Agent / Orchestrate |
| `Ctrl+J` | Toggle Code Console |
| `F5` / `F7` | Run / build through Console |
| `Ctrl+O` | Open file |
| `Ctrl+Shift+O` | Open folder |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / Save As |
| `Ctrl+N` | New file |
| `Ctrl+W` | Close active document |
| `Ctrl+K` | Focus search |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Editor font size |

## Architecture

```text
apps/desktop/                 Tauri 2 desktop shell
  src/                        React + TypeScript UI
    App.tsx                   shell orchestration, state, shortcuts
    components/               Sidebar, TabBar, CodeCanvas, CodeEditor, AgentView,
                              OrchestrateOrcaMode, OrchestrateTopics, OrchestrateWorkspace,
                              DetailPanel, Composer, ReplyBox, SettingsView, ...
    styles/                   LUMINA tokens + shell/editor/view styles
    core/                     typed client + generated protocol bindings
    hooks/useResizableLayout  CSS-variable drag resizing
  src-tauri/                  thin Rust host (RPC, dialogs, window, terminal events)

crates/lumina-core/           Rust core services
crates/lumina-protocol/       Rust schema -> TypeScript bindings

src/                          legacy egui shell (parity reference / fallback)
design/lumina/                approved design references + acceptance screenshots
scripts/                      verification, capture and launcher helpers
```

The Tauri host exposes a small bridge (`bootstrap`, `core_request`, `window_control`, dialog hosts, and `lumina://terminal` events). Business state stays in Rust; the UI owns view/input state only.

## Verification

Use the fast loop while iterating (no release build, single default `target/`):

```powershell
node scripts/verify-fast.mjs
node scripts/verify-fast.mjs --ui
```

Before finishing, run the one-shot final verification once:

```powershell
node scripts/verify-full.mjs
```

It runs the mandatory checks below, browser interaction verification, one release Tauri build, real Tauri integration checks, and fresh screenshot capture. Never pass a custom `--target-dir` for verification or copy the whole `target/` directory.

Manual equivalent:

```powershell
# Rust workspace
cargo fmt --all -- --check
cargo check --workspace
cargo build --workspace
cargo test --workspace

# Frontend
npm --prefix apps/desktop run build

# Browser interaction checks (Vite on :1420)
node scripts/verify-ui.mjs

# Real Tauri integration checks (WebView2 DevTools on :9334)
node scripts/verify-tauri.mjs

# Capture fresh Tauri screenshots into design/lumina/lumina-tauri-*.png
node scripts/capture-tauri-screens.mjs
```

See [`apps/desktop/README.md`](apps/desktop/README.md) and [`design/lumina/README.md`](design/lumina/README.md) for implementation and capture details.

## License

Apache License 2.0 — see [LICENSE](LICENSE).
