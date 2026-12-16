# Claude Code Project Rules

This repository is **LUMINA / Code-IDE**, a LUMINA Agent IDE with a **Tauri 2 + React/TypeScript** desktop shell and a **Rust core**.

## Required skills

1. **LUMINA UI work** — before changing layout, theme, editor shell, Sidebar, mode tabs, Code/Agent/Orchestrate views, Detail, Composer, Console, or resize handles:
   - Read `.claude/skills/lumina-ide-ui/SKILL.md`
   - Read `.claude/rules/lumina-ide-ui.md`
   - Inspect `design/lumina/` reference and acceptance captures
2. **Rust target cleanup** — use `.claude/skills/rust-cargo-cleanup/SKILL.md`.
3. **Plugin system work** — use `.claude/skills/lumina-plugin-system/SKILL.md` and `.claude/rules/lumina-plugin-system.md`.
4. **Rule/skill synchronization** — use `.claude/skills/codex-claude-sync/SKILL.md` and `.claude/rules/codex-claude-sync.md`.

## LUMINA UI constraints

- Keep the flat three-column Orca-style shell: Left Sidebar is the primary mode switcher (`Agents`, `Fleet`, `Code`; no `Tasks` or `Automations`) + current-mode section + Projects + footer; Center Workspace has a VS Code-style open-file tab strip with close actions in Code mode, a single `Agent`/`Orchestrate` workspace tab in the other modes, active mode content + AI Composer + footer; Right Detail has tabs + context content + Reply.
- Modes are `Code | Agent | Orchestrate`; left sidebar labels map `Code` → Code, `Agents` → Agent, `Fleet` → Orchestrate, and switching updates the sidebar, center, detail, and footer content.
- **Reuse the real code editor** in Code mode (`apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx`, CodeMirror 6) with multi-file open tabs, dirty state, activation, and close actions; do not replace editing with static text.
- **Every main module edge is resizable**: left Sidebar width, right Detail width, Projects height, Composer height, Reply height, and Code Console height. Tauri uses `useResizableLayout` + CSS variables + `ResizeHandle`; no hardcoded panel sizes in render components.
- Hover/drag must show resize cursor and accent highlight.
- No VS Code-style permanent activity bar, Explorer-only sidebar, permanent Debug/Git sidebar, bottom terminal stack, or blue status bar. Do not revert to the old violet floating-glass shell. Do not reintroduce center mode tabs; Code mode's top bar is for open file tabs, while Agent/Fleet show a single workspace tab.
- Sidebar footer uses a gear for Settings and a sun for Brightness settings; brightness persists via Rust core `AppSettings.brightness`.
- Use the Orca charcoal + orange token system in `apps/desktop/src/styles/tokens.css`; keep `src/theme.rs` in sync for the legacy egui fallback.
- **File-type icons are borderless**: `TS`, `TSX`, `{}`, `M↓`, etc. are bare colored monospace glyphs with no box, background, or outline. Folder icons and brand/workspace tiles are exempt.
- Plugin-contributed views/status items/settings use host-rendered components and LUMINA tokens; do not allow raw egui/CSS/DOM injection as the default extension UI model.
- Visual references live in `design/lumina/`:
  - approved references: `lumina-code-mode.png`, `lumina-agent-mode.png`, `lumina-orchestrate-mode.png`
  - current Tauri captures: `lumina-tauri-code.png`, `lumina-tauri-agent.png`, `lumina-tauri-orchestrate.png`
  - legacy egui captures: `lumina-rust-code.png`, `lumina-rust-agent.png`, `lumina-rust-orchestrate.png`
- Current implementation map:
  - `apps/desktop/src/App.tsx`, `apps/desktop/src/components/`, `apps/desktop/src/styles/`
  - `apps/desktop/src-tauri/` — Tauri 2 host
  - `crates/lumina-core/`, `crates/lumina-protocol/` — Rust core and generated TypeScript bindings
  - `src/` — legacy egui shell retained as parity reference/fallback

## Cargo cleanup cadence

At the start of each new Claude Code session in this repository, run the due-check script:

```powershell
powershell -ExecutionPolicy Bypass -File .claude\skills\rust-cargo-cleanup\scripts\cargo-cleanup.ps1
```

macOS / Linux:

```bash
bash .claude/skills/rust-cargo-cleanup/scripts/cargo-cleanup.sh
```

Policy:

- Run `cargo clean` at most once every **7 days** per project, or immediately when `target/` is **8 GiB or larger**.
- Last successful cleanup is tracked in `.git/cargo-cleanup.last`; the fallback is `.cargo-cleanup.last` when there is no `.git` directory.
- Use `-DryRun` / `--dry-run` to inspect only; use `-Force` / `--force` only when the user explicitly asks.
- Never run `cargo clean` while a build, test, `cargo run`, or rust-analyzer is actively writing to `target/`.
- Never delete `target/` or any other directory manually; always use `cargo clean`.
- After a long debug or release-build session, run the due-check again.

## Plugin system constraints

- **Core must remain Rust**: workspace, command bus, plugin manager, permissions, brokers, LSP/DAP, settings, storage, updates, and plugin lifecycle.
- **Tauri UI is the host**: React/TypeScript renders view/input state and host components against the versioned Rust protocol; it is not a second source of truth.
- **JS/TS plugin bridge is not the UI runtime**: a bundled bridge runtime uses the same versioned protocol/SDK as Rust plugins; no Electron/Node core and no ambient OS access from JS.
- **Stable plugin boundary**: prefer isolated native/WASM hosts over unstable Rust `cdylib` ABI.
- **Unity / Unreal Engine / Godot / Cocos Creator / Python / Lua / Shell support is plugin-driven**, never hardcoded engine branches in the core.
- Plugin manifests/contributions cover commands, menus, settings, host-rendered views, languages/LSP, debuggers/DAP, tasks, project detectors, templates, status items, and AI tools.
- Permissions are deny-by-default; plugin I/O runs off the UI thread with cancellation, timeouts, crash isolation, and bounded queues.
- See `.claude/skills/lumina-plugin-system/SKILL.md` for full architecture, protocol, engine adapters, and delivery order.

## Rule / skill synchronization convention

When the user says **“添加 rule 和 skill”**, **“加一个 rule 和 skill”**, **“add rule and skill”**, or asks to add/update a project rule or skill, update **both Codex and Claude Code** unless explicitly told otherwise:

- Codex: `AGENTS.md` + `.agents/rules/<name>.md` + `.agents/skills/<name>/`
- Claude Code: `CLAUDE.md` + `.claude/rules/<name>.md` + `.claude/skills/<name>/`

Mirror rule/skill bodies and scripts, add pointers in both entrypoint files, and verify hashes. The Codex equivalents live under `.agents/` and `AGENTS.md`; keep both copies in sync.

Current mirrored rule/skill sets: `lumina-ide-ui`, `rust-cargo-cleanup`, `lumina-plugin-system`, `codex-claude-sync`.

## Verification

Before finishing changes, run:

```powershell
cargo fmt --all -- --check
cargo check --workspace
cargo build --workspace
cargo test --workspace
npm --prefix apps/desktop run build
node scripts/verify-ui.mjs
```

For Tauri integration, launch the release app with WebView2 DevTools on port 9334 and run `node scripts/verify-tauri.mjs`. For any UI change, capture fresh Tauri screenshots via `node scripts/capture-tauri-screens.mjs` and compare with the design references and `design/lumina/lumina-tauri-*.png`.
