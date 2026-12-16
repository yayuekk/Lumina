# LUMINA — Agent IDE

LUMINA is a cross-platform AI-native desktop code IDE with a custom Orca-style dark interface. The desktop UI is built with **Tauri 2 + React + TypeScript**, while the core logic stays in **Rust**.

![LUMINA Code mode](design/lumina/lumina-code-mode.png)

## Highlights

- **Code / Agent / Orchestrate** three-mode workspace
- Real **CodeMirror 6** editor with syntax highlighting, folding, selections, Find and save
- Real project tree with lazy directory loading, file open and native dialogs
- Right-hand **Thread / Diff / Files / Activity** contextual detail panel
- Resizable Sidebar, Detail, Projects, Composer, Reply and Console panels
- Integrated Console backed by real command execution in Rust
- Rust-owned workspace, document revisions, file save, terminal process and settings persistence
- Versioned Rust protocol with generated TypeScript bindings (`ts-rs`)
- LUMINA host-rendered declarative plugin surface (no raw HTML/CSS/plugin injection)
- Legacy egui shell retained under `src/` as a visual parity reference and fallback

## Screenshots

| Code | Agent |
|---|---|
| ![Code mode](design/lumina/lumina-tauri-code.png) | ![Agent mode](design/lumina/lumina-tauri-agent.png) |

![Orchestrate mode](design/lumina/lumina-tauri-orchestrate.png)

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
    components/               Sidebar, TabBar, CodeCanvas, CodeEditor,
                              AgentView, OrchestrateView, DetailPanel, ...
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
