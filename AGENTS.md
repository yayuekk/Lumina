# Project Rules

## LUMINA Agent IDE UI — mandatory for all interface work

This repository (`D:\Rust_Project\Code-IDE`) uses the approved **LUMINA Agent IDE Orca-style flat dark visual system**.

The primary desktop implementation is now **Tauri 2 + React + TypeScript** in `apps/desktop`, backed by the Rust core in `crates/lumina-core` and the versioned protocol in `crates/lumina-protocol`. The legacy egui shell in `src/` remains as a visual parity reference / fallback. Any new frontend, layout, theme, editor shell, mode switching, Sidebar, Detail, Composer, Console, file tree, Agent/Orchestrate view, plugin surface, or visual-state change must be implemented in `apps/desktop`.

Visual and implementation sources in order:

1. Approved design references (1600×960):
   - `design/lumina/lumina-code-mode.png`
   - `design/lumina/lumina-agent-mode.png`
   - `design/lumina/lumina-orchestrate-mode.png`
2. Current Tauri acceptance captures (2000×1200 physical at 125% DPI = 1600×960 logical):
   - `design/lumina/lumina-tauri-code.png`
   - `design/lumina/lumina-tauri-agent.png`
   - `design/lumina/lumina-tauri-orchestrate.png`
3. Legacy egui parity captures:
   - `design/lumina/lumina-rust-code.png`
   - `design/lumina/lumina-rust-agent.png`
   - `design/lumina/lumina-rust-orchestrate.png`
4. Detailed rule: `.agents/rules/lumina-ide-ui.md`
5. Implementation skill: `.agents/skills/lumina-ide-ui/SKILL.md`

Hard constraints:

- Keep the flat three-column Orca-style shell: Left Sidebar is the primary mode switcher (`Agents`, `Fleet`, `Code`; no `Tasks` or `Automations`) + current-mode section + Projects + footer; Center Workspace has an open-file tab strip in Code mode, a single `Agent`/`Orchestrate` workspace tab in the other modes, active mode content + AI Composer + Center Footer; Right Detail with tabs + context content + Reply.
- Modes are `Code | Agent | Orchestrate`, mapped from the left sidebar as `Code` → Code, `Agents` → Agent, `Fleet` → Orchestrate. Switching must update the center workspace, sidebar section, right detail, and footer.
- **Reuse the real code editor** in Code mode (`apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx`, CodeMirror 6) with multi-file open tabs, dirty state, activation, and close actions. Do not replace editing with static text. Legacy egui uses `show_code_editor` / `show_demo_editor` / `show_real_editor`.
- **Every main module edge is resizable by mouse drag**: left Sidebar width, right Detail width, Projects height, Composer height, Reply height, and Code Console height. Tauri uses `useResizableLayout` + CSS variables + `ResizeHandle`; legacy egui uses `LayoutState` + `OrcaLayout::compute`. Never hardcode fixed panel sizes in render components.
- Hover or drag on a handle must set the matching resize cursor and show an accent highlight line.
- Do **not** revert to the old LUMINA floating-glass violet shell or a full VS Code-style layout: no permanent activity bar, no full-height Explorer-only sidebar, no permanent Debug/Git sidebar, no bottom terminal stack, and no center mode-tab strip (mode switching lives in the left sidebar). Code mode's VS Code-style open-file tabs are the intended center top bar.
- Sidebar footer uses a gear for Settings and a sun for Brightness settings; brightness is persisted through Rust core `AppSettings.brightness`.
- Legacy egui fallback (`src/`) still uses the previous fixed mode-tab shell until the next legacy parity pass; the Tauri `apps/desktop` implementation and the `.agents` / `.claude` UI rules are authoritative for this revision.
- Use the Orca charcoal + orange token system from `apps/desktop/src/styles/tokens.css`; keep `src/theme.rs` in sync for the legacy egui shell. Do not introduce a new theme or default blue VS Code styling.
- **File-type icons are borderless**: render `TS`, `TSX`, `{}`, `M↓`, etc. as bare colored monospace glyphs. Do not wrap file-type marks in boxes, rounded backgrounds, or outlines. Folder icons and brand/workspace tiles are exempt.
- Desktop reference canvas is 1600×960; app baseline is 1600×960 logical pixels (min 1120×720). Clamp columns on narrow windows so they never overlap, and let content scroll inside panels.
- Current implementation map:
  - `apps/desktop/src/App.tsx` — shell composition, mode/layout/terminal/workspace state, shortcuts.
  - `apps/desktop/src/components/` — Sidebar, TabBar, CodeCanvas, CodeEditor, AgentView, OrchestrateView, DetailPanel, Composer, ReplyBox, ResizeHandle, Icons.
  - `apps/desktop/src/styles/` — `tokens.css`, `shell.css`, `editor.css`, `views.css`.
  - `crates/lumina-core/` — workspace, document revisions/edits/save, terminal process service, settings.
  - `crates/lumina-protocol/` — Rust schema; TypeScript bindings generated into `apps/desktop/src/core/generated/` by `ts-rs`.
  - `apps/desktop/src-tauri/` — thin Tauri 2 host (window controls, native dialogs, RPC and terminal event bridge).
  - Legacy egui shell: `src/app.rs`, `src/theme.rs`, `src/file_tree.rs`, `src/editor.rs`, `src/highlight.rs`, `src/terminal.rs`.
- Plugin-provided UI is rendered through host components/declarative contributions and must follow the LUMINA tokens; never allow raw egui/CSS/DOM injection as the default plugin UI model.
- Before declaring UI work complete, run `cargo fmt --all`, `cargo check --workspace`, `cargo build --workspace`, `cargo test --workspace`, `npm --prefix apps/desktop run build`, `node scripts/verify-ui.mjs`, and (with the Tauri app running) `node scripts/verify-tauri.mjs`, then `npm --prefix apps/desktop run tauri build -- --no-bundle`. Capture fresh Tauri screenshots via `scripts/capture-tauri-screens.mjs` and compare against both the design references and current Tauri acceptance captures. Use the checklist in `.agents/rules/lumina-ide-ui.md`.
- Capture hooks: `LUMINA_MODE=code|agent|orchestrate` selects the initial mode; `LUMINA_CAPTURE=1` offsets the Tauri window; `LUMINA_STAGE=console` opens the console initially. Tauri acceptance captures use WebView2 DevTools (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334`) and `scripts/capture-tauri-screens.mjs`.

## Rust Cargo cleanup — periodic target cleanup

- Follow `.agents/skills/rust-cargo-cleanup/SKILL.md`.
- At the start of a new Codex session in this repository, and after long debug/release-build sessions, run the due-check script:
  - Windows: `powershell -ExecutionPolicy Bypass -File .agents\skills\rust-cargo-cleanup\scripts\cargo-cleanup.ps1`
  - macOS/Linux: `bash .agents/skills/rust-cargo-cleanup/scripts/cargo-cleanup.sh`
- Policy: clean at most once every **7 days** per project, or immediately if `target/` reaches **8 GiB**. State lives in `.git/cargo-cleanup.last` (fallback `.cargo-cleanup.last`).
- Use `-DryRun`/`--dry-run` to inspect only; `-Force`/`--force` only when the user explicitly asks.
- Never run `cargo clean` during an active build/test/rust-analyzer write, and never manually delete `target/`; always use `cargo clean`.
- Claude Code mirrors these instructions in `CLAUDE.md` and `.claude/skills/`; keep both copies in sync.

## Plugin system — Rust core with Tauri 2 host UI and JS/TS bridge

Any work on extensions, SDKs, scripts, or engine adapters must read:

- `.agents/rules/lumina-plugin-system.md`
- `.agents/skills/lumina-plugin-system/SKILL.md`

Key invariants:

- **Core must stay Rust**: workspace, document model, command bus, plugin manager, permissions, process/filesystem/network brokers, LSP/DAP clients, settings, storage, update logic, and plugin lifecycle are Rust.
- **Tauri UI is the host**: the desktop UI is React/TypeScript rendered by Tauri 2, consuming the versioned core protocol. It owns view/input state only; it must not become a second source of truth for workspace, document, terminal, plugin, or AI state.
- **JS/TS plugin bridge is not the UI runtime**: bundled bridge host talks to Rust core over the versioned protocol; no Electron/Node core, no ambient OS access from JS, no hand-written drifting TS protocol.
- **Stable plugin boundary**: prefer isolated native/WASM hosts with language-neutral JSON-RPC/protocol over unstable Rust `cdylib` trait ABI.
- **Engines/scripts are plugins**: Unity, Unreal Engine, Godot, Cocos Creator, Python, Lua, Shell, etc. are plugin/adaptor packages; never hardcode engine-specific branches into the core editor.
- Contributions include commands, menus, settings, host-rendered views, languages/LSP, debuggers/DAP, tasks, project detectors, templates, status items, and AI tools.
- Permissions are deny-by-default; plugin I/O runs off the UI thread with cancellation, timeouts, crash isolation, and bounded queues.
- Follow the manifest, permission, lifecycle, testing, and delivery-order requirements in the plugin rule and Skill.

## Rule / Skill synchronization convention

When the user says **“添加 rule 和 skill”**, **“加一个 rule 和 skill”**, **“add rule and skill”**, or asks to add/update a project rule or skill, update **both Codex and Claude Code** unless explicitly told otherwise:

- Codex: `AGENTS.md` + `.agents/rules/<name>.md` + `.agents/skills/<name>/`
- Claude Code: `CLAUDE.md` + `.claude/rules/<name>.md` + `.claude/skills/<name>/`

Mirror the rule/skill bodies and scripts, add pointers in both entrypoint files, and verify mirrored files by hash. Details: `.agents/rules/codex-claude-sync.md` and `.agents/skills/codex-claude-sync/SKILL.md`.

Current mirrored rule/skill sets: `lumina-ide-ui`, `rust-cargo-cleanup`, `lumina-plugin-system`, `codex-claude-sync`.

If the user's latest instruction conflicts with this file, the user's latest instruction wins; update these rules and design references in the same change rather than silently diverging.
