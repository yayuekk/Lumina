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
   - `design/lumina/lumina-tauri-orca-topics.png`
   - `design/lumina/lumina-tauri-orca-topic-details.png`
3. Legacy egui parity captures:
   - `design/lumina/lumina-rust-code.png`
   - `design/lumina/lumina-rust-agent.png`
   - `design/lumina/lumina-rust-orchestrate.png`
4. Detailed rule: `.agents/rules/lumina-ide-ui.md`
5. Implementation skill: `.agents/skills/lumina-ide-ui/SKILL.md`

Hard constraints:

- Keep the LUMINA flat dark visual system and avoid the old floating-glass/violet shell. Code and Agent use the three-column IDE shell (Left Sidebar: files or multi-project chats + footer, no mode-switcher rows/Projects panel, one left toggle; Center: Code file tabs or the single `Agent` workspace tab, mode content, Agent Composer, Center Footer; Right Detail: contextual content with a visible 48px restore rail and the Code reply card). Orchestrate uses the Orca branch-first three-column workspace inside the same LUMINA tokens: Left project/branch list with a visible Import project button and branch cards carrying right-side Agent icons, Center Agent session tabs (+ opens the agent picker) + active chat with one composer (or a Tools overlay with Back to Topic), Right persistent Shared memory with a compact active ProviderIcon and a 48px restore rail. Orca keeps the active chat full-height by collapsing the topic title/actions/linked-worktrees header into a compact top-right button that opens and closes a portaled details popover; the popover omits the duplicate thread title and large Agent badge, and session-tab/provider marks stay compact. Git projects show primary/worktree branches; non-Git folders stay one Whole folder card.
- Orchestrate mode must unmount the legacy Code/Agent Sidebar, Center pane, Detail pane, global Composer and Center Footer so there is only one real Orchestrate workspace in the DOM and at most one visible Topic composer. Never solve layout with duplicate hidden chat inputs. The left sidebar must never list chats as sessions; sessions live in the top Agent tab strip.
- Orchestrate exposes one `Tools` menu for Start a run, Fleet, Worktrees, Review, Worker Chat, Terminal, Bots, Design Mode and Run Anywhere. Selecting a tool replaces only the Center column with the full Orchestrate workspace and a `Back to Topic` action while the project/branch list and Shared memory layer stay mounted and stateful.
- Modes are `Code | Agent | Orchestrate`; switching lives in **Settings → General → Workspace mode** (plus `Ctrl+1/2/3`) and switches the active workspace: Code/Agent update their sidebar/center/detail/footer, while Orchestrate enters the LUMINA-styled Orca branch-first three-column shell.
- Agent provider selection lives in **Settings → Agents** and persists through `AppSettings.agent.provider`. The six providers are Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild. Runtime routing is explicit: Codex uses Codex app-server, Claude uses Claude CLI, and Hermes/WorkBuddy/Antigravity/Grokbuild use their own native CLI adapters and message-send path. The latter four may render with the shared Codex chat UI, but their core execution must not use Codex app-server; each keeps its own executable, arguments, environment, output role, icon, reasoning strength and permission profile. Settings → Agents owns the Orca-style per-Agent setup: enabled state, executable/command override, config directory, default model, newline-separated arguments (supporting `{prompt}`, `{model}`, `{permission}` placeholders), per-Agent environment variables and real `agentDetectRuntime` detection/version testing. These fields persist in `AppSettings.agent.providerProfiles` and drive the actual provider process, including local/remote Orchestrate workers. Claude Code keeps its Claude Code timeline; imported Agent projects persist in `AppSettings.agent.projectRoots`; Add project stays in Agent mode and supports multiple projects without affecting Code.
- Code mode removes the AI Composer and places **only Run + all debug controls** in the **Code filebar top bar** (no `Code / Tests 12 / Preview` pills). The Code AI input card exposes the same model list, custom model, and reasoning-effort controls as the Agent bottom Composer, sharing one selected model/effort state. Code right Detail has no Diff/Files/Activity/Terminal tabs; it is a VS Code Claude Code-style timeline with user message, collapsible Thinking, Bash IN/OUT tool cards, per-file diff cards with Apply/Compare, and a bottom Claude Code input card. Opening a project from Code uses a window-parented native folder dialog, replaces the workspace, clears stale tabs, and reloads the file tree. Agent detail shows only centered `Changes` and `Terminal` tabs.
- IDE font size / UI scale (`Appearance.uiFontSize` / `uiScale`) scale all IDE text and SVG icons proportionally through `--ui-font-scale`; code font size remains independent under Editor settings.
- **Orchestrate mode** uses the LUMINA-styled Orca branch-first three-column layout (project/branch list / Agent session tabs + active chat / persistent Shared memory) with the old Code/Agent shell unmounted. It must provide real code-backed **Orchestrate projects** (its own persisted `projectRoots` / `selectedProjectRoot`, with a visible `Import project` in the Orca branch sidebar and `Add project` in the New Worktree modal, without replacing the Code workspace or leaving the mode), **Orca Bots** (roster, `SOUL.md` / `MEMORY.md`, Chat/GitHub/Linear/Slack/Schedule inbox, provider/model/effort/permission/schedule), **Orca Topics / Topic-first Worktrees** (left lists projects and branches, not session chats; each branch hosts one or more independent persistent Topic agent threads; the old Subtopic action becomes a real Git-branch New branch action while a non-Git folder remains one Whole folder workspace, automatic shared-memory extraction/injection, shared-memory view and merge-to-parent; a topic can create, attach, detach and launch linked Worktree/Worker branches, inject topic path/summary/shared memory into the worker, write worker results/review/commit/merge/PR events back into the topic and shared memory, and open Worktree/Review/Worker Chat/Terminal in both directions; the Worktrees surface is the global overview and Git control plane, not a separate primary workflow), **Orchestrate Agents** (Lead plan + parallel workers in isolated git worktrees, Pause/Resume, Add worker, Worker Chat, approvals, Stop/Retry/Remove worker), **Run Anywhere** (Local / SSH / Cloud VM host profiles + connection checks), **Review AI Output** (real worktree diff opened for the requested worktree, line/range notes, batch send to worker), **Parallel Worktrees** (create/open/review/terminal/commit/push/PR/checks/merge/confirmed force-remove), **Design Mode** (sandboxed URL/HTML preview with injected element picker capturing selector/DOM/CSS), and **Split Anything** (draggable pane tabs, single/columns/rows/quad layouts, 6px split handles persisted in `AppSettings.orchestrate.layout`). All six Agent providers are valid for Lead, Bots, Workers and New Worktree. A stopped/completed Worker can resume its same Codex/Claude CLI thread in the worktree terminal; PR checks and requested review changes read through `gh` can be returned to the attached Worker. Selected Orchestrate projects drive New Worktree, orchestration runs, bots and Orchestrate terminals. Removing a worker stops it and removes its run/plan card while preserving its worktree and files; worktree removal requires explicit confirmation before discarding untracked or uncommitted files. Every surface must start clean when no user data exists: no seeded run, default bot, sample worker/file, prefilled Design URL or sample preview. Only untouched legacy sample records may be migrated out; real user records must be preserved. Do not regress these surfaces to toast-only placeholders. The capability ledger is `docs/orca-parity.md`; external services that are not wired must remain explicitly marked instead of being faked.
- **Reuse the real code editor** in Code mode (`apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx`, CodeMirror 6) with multi-file open tabs, dirty state, activation, and close actions. Do not replace editing with static text. Legacy egui uses `show_code_editor` / `show_demo_editor` / `show_real_editor`.
- **Main module edges are resizable by mouse drag**: left Sidebar width, right Detail width, Composer height, Reply height, and Code Console height. Tauri uses `useResizableLayout` + CSS variables + `ResizeHandle`; legacy egui uses `LayoutState` + `OrcaLayout::compute`. Never hardcode fixed panel sizes in render components. `projects_height` remains compatibility-only. These drag handles apply to the Code/Agent shell; Orchestrate uses fixed-width collapsible Topic-tree and Memory rails.
- Hover or drag on a handle must set the matching resize cursor and show an accent highlight line.
- Do **not** revert to the old LUMINA floating-glass violet shell or a full VS Code-style layout: no permanent activity bar, no full-height Explorer-only sidebar, no permanent Debug/Git sidebar, no bottom terminal stack, and no center mode-tab strip (mode switching lives in Settings). Code mode's VS Code-style open-file tabs are the intended center top bar.
- Code/Agent Sidebar footer uses a gear for Settings and a sun for Brightness settings (persisted through Rust core `AppSettings.brightness`); Orchestrate uses Shared memory library + Settings footer controls.
- Legacy egui fallback (`src/`) still uses the previous fixed mode-tab shell until the next legacy parity pass; the Tauri `apps/desktop` implementation and the `.agents` / `.claude` UI rules are authoritative for this revision.
- Use the Orca charcoal + orange token system from `apps/desktop/src/styles/tokens.css`; keep `src/theme.rs` in sync for the legacy egui shell. Do not introduce a new theme or default blue VS Code styling. Theme and accent tokens must update the Sidebar, Center Workspace, Detail, Settings, portals and terminal together; never leave the center or right columns on fixed legacy grays.
- Agent provider icons are mandatory: Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild use distinct `ProviderIcon` marks everywhere after switching, including the Agent workspace tab, project/chat sidebar, Bots, Workers, Composer, Code detail header, Reply model chip, Center Footer and Settings → Agents; Orca top-bar/session-tab marks stay compact (10px plain marks, 13px transparent tab wrappers, 18px borderless branch chips) with no oversized nested badge; global ProviderIcon sizes must follow `--provider-size` rather than a fixed 30px `.provider-mark` override. Code mode keeps a Rider-like functional top-right toolbar (New/Open File, Open Folder, Save, Save All, Find, Console, More, Settings).
- Settings must contain only functional controls: General, Appearance, Editor, Terminal, Agents, Plugins, Shortcuts, Advanced. Plugins separates bundled Default plugins, developer-installed Custom plugins (install from folder / remove), and a reserved Official plugin download area. Wire language/font/theme/editor/terminal/agent settings to real frontend or Rust behavior, and remove placeholder controls instead of persisting no-op values. Editor spaces stay plain spaces (no whitespace-dot rendering). Right-click/context menus portal to the viewport with clamping and inherit root theme/font/scale variables.
- **File-type icons are borderless**: render `TS`, `TSX`, `{}`, `M↓`, etc. as bare colored monospace glyphs. Do not wrap file-type marks in boxes, rounded backgrounds, or outlines. Folder icons and brand/workspace tiles are exempt.
- Desktop reference canvas is 1600×960; app baseline is 1600×960 logical pixels (min 1120×720). Clamp columns on narrow windows so they never overlap, and let content scroll inside panels.
- Current implementation map:
  - `apps/desktop/src/App.tsx` — shell composition, mode/layout/terminal/workspace state, shortcuts.
  - `apps/desktop/src/components/` — Sidebar, TabBar, CodeCanvas, CodeEditor, AgentView, OrchestrateOrcaMode, OrchestrateTopics, OrchestrateWorkspace (Fleet/WorkerChat/Terminal/Run Anywhere), OrchestrateBots, OrchestrateWorktrees, OrchestrateReview, OrchestrateDesign, DetailPanel, Composer, ReplyBox, SettingsView, ResizeHandle, Icons.
  - `apps/desktop/src/styles/` — `tokens.css`, `shell.css`, `editor.css`, `views.css`.
  - `crates/lumina-core/` — workspace, document revisions/edits/save, terminal process service, settings.
  - `crates/lumina-protocol/` — Rust schema; TypeScript bindings generated into `apps/desktop/src/core/generated/` by `ts-rs`.
  - `apps/desktop/src-tauri/` — thin Tauri 2 host (window controls, native dialogs, RPC and terminal event bridge).
  - Legacy egui shell: `src/app.rs`, `src/theme.rs`, `src/file_tree.rs`, `src/editor.rs`, `src/highlight.rs`, `src/terminal.rs`.
- Plugin-provided UI is rendered through host components/declarative contributions and must follow the LUMINA tokens; never allow raw egui/CSS/DOM injection as the default plugin UI model.
- Before declaring UI work complete, run `cargo fmt --all`, `cargo check --workspace`, `cargo build --workspace`, `cargo test --workspace`, `npm --prefix apps/desktop run build`, `node scripts/verify-ui.mjs`, and (with the Tauri app running) `node scripts/verify-tauri.mjs`, then `npm --prefix apps/desktop run tauri build -- --no-bundle`. Capture fresh Tauri screenshots via `scripts/capture-tauri-screens.mjs` and compare against both the design references and current Tauri acceptance captures. Use the checklist in `.agents/rules/lumina-ide-ui.md`; use the fast-loop / single-release workflow in `.agents/rules/rust-build-speed.md` so these final checks run once at the end.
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

## Rust / Tauri build speed — fast iteration, single release verification

- Follow `.agents/rules/rust-build-speed.md` and `.agents/skills/rust-build-speed/SKILL.md`.
- Use only the workspace default `target/`; never create `target/final`, `target/verify-tauri`, or copy target caches. Copy only `lumina-desktop.exe` when an executable snapshot is needed.
- During iteration run `node scripts/verify-fast.mjs` (`--ui` for browser verification) and use `npm --prefix apps/desktop run tauri build -- --debug --no-bundle` for Tauri-only verification; do not run a release build after every tweak.
- Finish with a single `node scripts/verify-full.mjs` run. It wraps the mandatory fmt/check/build/test, frontend build, `verify-ui`, one release `tauri build -- --no-bundle`, `verify-tauri`, and screenshot capture.
- Keep the speed-oriented release profile (`lto = false`, `codegen-units = 16`, `opt-level = 2`) and desktop-only `crate-type = ["rlib"]`; restore mobile crate types only when mobile targets are added.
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

Current mirrored rule/skill sets: `lumina-ide-ui`, `rust-cargo-cleanup`, `rust-build-speed`, `lumina-plugin-system`, `codex-claude-sync`.

If the user's latest instruction conflicts with this file, the user's latest instruction wins; update these rules and design references in the same change rather than silently diverging.
