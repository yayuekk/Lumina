# Lumina Desktop (Tauri 2 + React/TypeScript)

LUMINA Agent IDE desktop shell. The visual system matches the approved Orca-style LUMINA design references, while the Rust core remains authoritative for workspace, documents, terminal, settings, and protocol.

## Architecture

```text
apps/desktop/
  src/                 React + TypeScript UI
    App.tsx            shell, mode/layout/workspace/terminal state, shortcuts
    components/        Sidebar, TabBar, CodeCanvas, CodeEditor, AgentView,
                       OrchestrateWorkspace (Fleet/Worker Chat/Terminal/Run Anywhere),
                       OrchestrateBots, OrchestrateWorktrees, OrchestrateReview,
                       OrchestrateDesign, DetailPanel, Composer, ReplyBox
    styles/            Orca tokens + shell/editor/views CSS
    hooks/             useResizableLayout (CSS-variable drag resizing)
    core/              typed Tauri client + ts-rs generated bindings
  src-tauri/           thin Tauri 2 host (RPC, dialogs, window, terminal events)

crates/lumina-core/     Rust core: workspace, revisioned documents, terminal, settings,
                        agent sessions, orchestration runs/worktrees/review/design
crates/lumina-protocol/ Rust schema -> generated TypeScript bindings
```

`src/` at the repository root is the legacy egui shell, kept as a visual parity reference and fallback.

## Run / build

```powershell
# Dev
npm --prefix apps/desktop install
npm --prefix apps/desktop run tauri dev

# Frontend check
npm --prefix apps/desktop run build

# Release executable (no installer bundle)
npm --prefix apps/desktop run tauri build -- --no-bundle

# One-click launcher (prefers target/release, then releases fallback)
scripts\run-lumina.bat
```

The release executable is written to `target/release/lumina-desktop.exe` (workspace root `target/`).
The desktop-only Tauri host builds as `rlib` with a speed-oriented release profile (`lto = false`, `codegen-units = 16`, `opt-level = 2`). All verification uses the workspace default `target/`; never create alternate target directories.
After a build, the launcher starts that newest executable; copy it to `releases/lumina-desktop.exe` when refreshing the portable fallback.

## Verification

Fast iteration (scoped Rust checks/tests + frontend build; add `--ui` for browser coverage):

```powershell
node scripts/verify-fast.mjs
node scripts/verify-fast.mjs --ui
```

Final one-shot verification (mandatory checks + browser checks + one release Tauri build + real Tauri checks + screenshot capture):

```powershell
node scripts/verify-full.mjs
```

Manual components:

```powershell
# Browser preview interaction test (Vite dev server on :1420)
node scripts/verify-ui.mjs

# Real Tauri integration test (launch with WebView2 DevTools on :9334)
node scripts/verify-tauri.mjs

# Capture real Tauri screenshots into design/lumina/lumina-tauri-*.png
node scripts/capture-tauri-screens.mjs
```

Current Tauri acceptance captures are `design/lumina/lumina-tauri-code.png`, `lumina-tauri-agent.png`, and `lumina-tauri-orchestrate.png`.

## Core protocol

Tauri exposes a small host bridge:

- `bootstrap` — initial mode/stage/path from environment/CLI.
- `core_request` — versioned `CoreRequest` → `CoreResponse` dispatch to `lumina-core`.
- `window_control` — custom title-bar minimize/maximize/drag/close.
- `host_pick_file`, `host_pick_folder`, `host_save_file` — native dialogs.
- `lumina://terminal` — streamed terminal stdout/stderr/done events.
- `lumina://agent` — session, item and turn events for Codex, Claude Code and the four native CLI adapters (Hermes, WorkBuddy, Antigravity, Grokbuild).
- `lumina://orchestrate` — run, worker, worktree and bot inbox updates.

Workspace files, document revisions/edits/save, terminal process execution, settings persistence, agent sessions, and Orchestrate v2 (Bots, parallel workers/worktrees, Run Anywhere hosts, diff review, Design Mode, pane layout, Git stage/commit/push, PR check feedback, and Worker-to-CLI conversation handoff) are implemented in `crates/lumina-core`.
