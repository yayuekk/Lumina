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

- Keep the LUMINA flat dark visual system and avoid the old floating-glass/violet shell. Code and Agent use the three-column IDE shell (Left Sidebar: files or multi-project chats + footer, no mode-switcher rows/Projects panel, one left toggle; Center: Code file tabs or single `Agent` workspace tab, mode content, Agent Composer, Center Footer; Right Detail: contextual content with a visible 48px restore rail and Code reply card). Orchestrate uses the LUMINA-styled Orca branch-first three-column workspace: Left project/branch list with a visible Import project button and branch cards carrying right-side Agent icons, Center Agent session tabs (+ opens the agent picker) + active chat with one composer (or a Tools overlay with Back to Topic), Right persistent Shared memory with a compact active ProviderIcon and a 48px restore rail. Orca keeps the active chat full-height by collapsing the topic title/actions/linked-worktrees header into a compact top-right button that opens and closes a portaled details popover; the popover omits the duplicate thread title and large Agent badge, and session-tab/provider marks stay compact. Git projects show primary/worktree branches; non-Git folders stay one Whole folder card. Orchestrate must unmount the legacy sidebar/center/detail/global composer and keep at most one visible Topic composer. The left sidebar never lists chats as sessions; sessions live in the top Agent tab strip.
- Modes are `Code | Agent | Orchestrate`; switching lives in **Settings → General → Workspace mode** (plus `Ctrl+1/2/3`) and switches the active workspace: Code/Agent update their sidebar/center/detail/footer, while Orchestrate enters the LUMINA-styled Orca branch-first three-column shell.
- Agent provider selection lives in **Settings → Agents** and supports Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild. Codex uses Codex app-server, Claude uses Claude CLI, and the four named additions use native CLI adapters with their own send-message path; they may reuse the Codex chat renderer but must not reuse its backend. Each provider keeps its own icon, output role, reasoning effort and permission profile in `AppSettings.agent.providerProfiles`. The profile also carries the Orca-style per-Agent setup: enabled state, executable/command override, config directory, default model, newline-separated arguments with `{prompt}` / `{model}` / `{permission}` placeholders, per-Agent environment variables, and real `agentDetectRuntime` detection/version testing; these values drive actual provider processes, including local/remote Orchestrate workers. Claude Code keeps the Claude Code timeline; imported Agent projects persist in `AppSettings.agent.projectRoots`, Add project stays in Agent mode, and multiple projects are shown. Code mode removes the AI Composer and places **only Run + debug controls** in the Code filebar top bar (no Code/Tests/Preview pills); right Detail is a tab-less VS Code Claude Code-style timeline with user bubble, Thinking, Bash IN/OUT, per-file diffs with Apply/Compare, and a bottom input card whose model/custom-model/reasoning-effort control shares state with the Agent bottom Composer. Code open-project uses a window-parented native folder dialog, replaces the workspace and clears stale tabs. Agent detail shows only centered `Changes` and `Terminal` tabs.
- IDE font size / UI scale scale all interface text and SVG icons proportionally; code font size remains independent.
- **Orchestrate mode** uses the LUMINA-styled Orca branch-first three-column layout (project/branch list / Agent session tabs + active chat / persistent Shared memory) with the old Code/Agent shell unmounted. A single Tools menu opens Start a run, Fleet, Worktrees, Review, Worker Chat, Terminal, Bots, Design Mode and Run Anywhere in the Center with Back to Topic while the Tree and Memory columns remain mounted. It must provide real code-backed **Orchestrate projects** (its own persisted `projectRoots` / `selectedProjectRoot`, with a visible `Import project` in the Orca branch sidebar and `Add project` in the New Worktree modal, without replacing the Code workspace or leaving the mode), **Orca Bots** (roster, `SOUL.md` / `MEMORY.md`, Chat/GitHub/Linear/Slack/Schedule inbox, provider/model/effort/permission/schedule), **Orca Topics / Topic-first Worktrees** (left lists projects and branches, not session chats; each branch hosts one or more independent persistent Topic agent threads; the old Subtopic action becomes a real Git-branch New branch action while a non-Git folder remains one Whole folder workspace, automatic shared-memory extraction/injection, shared-memory view and merge-to-parent; a topic can create, attach, detach and launch linked Worktree/Worker branches, inject topic path/summary/shared memory into the worker, write worker results/review/commit/merge/PR events back into the topic and shared memory, and open Worktree/Review/Worker Chat/Terminal in both directions; the Worktrees surface is the global overview and Git control plane, not a separate primary workflow), **Orchestrate Agents** (Lead plan + parallel workers in isolated git worktrees, Pause/Resume, Add worker, Worker Chat, approvals, Stop/Retry/Remove worker), **Run Anywhere** (Local / SSH / Cloud VM host profiles + connection checks), **Review AI Output** (real worktree diff opened for the requested worktree, line/range notes, batch send to worker), **Parallel Worktrees** (create/open/review/terminal/commit/push/PR/checks/merge/confirmed force-remove), **Design Mode** (sandboxed URL/HTML preview with injected element picker capturing selector/DOM/CSS), and **Split Anything** (draggable pane tabs, single/columns/rows/quad layouts, 6px split handles persisted in `AppSettings.orchestrate.layout`). All six Agent providers are valid for Lead, Bots, Workers and New Worktree. A stopped/completed Worker can resume its same Codex/Claude CLI thread in the worktree terminal; PR checks and requested review changes read through `gh` can be returned to the attached Worker. Selected Orchestrate projects drive New Worktree, orchestration runs, bots and Orchestrate terminals. Removing a worker stops it and removes its run/plan card while preserving its worktree and files; worktree removal requires explicit confirmation before discarding untracked or uncommitted files. Every surface must start clean when no user data exists: no seeded run, default bot, sample worker/file, prefilled Design URL or sample preview. Only untouched legacy sample records may be migrated out; real user records must be preserved. Do not regress these surfaces to toast-only placeholders. The capability ledger is `docs/orca-parity.md`; external services that are not wired must remain explicitly marked instead of being faked.
- **Reuse the real code editor** in Code mode (`apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx`, CodeMirror 6) with multi-file open tabs, dirty state, activation, and close actions; do not replace editing with static text.
- **Main module edges are resizable**: left Sidebar width, right Detail width, Composer height, Reply height, and Code Console height. Tauri uses `useResizableLayout` + CSS variables + `ResizeHandle`; no hardcoded panel sizes in render components. `projects_height` is compatibility-only.
- Hover/drag must show resize cursor and accent highlight.
- Do not reintroduce center mode tabs; Code mode's top bar is for open file tabs, Agent shows a single workspace tab, and Orchestrate goes directly to the Orca project/branch list / Agent session tabs + active chat / Shared memory columns without an outer tab bar or global Composer.
- Code/Agent Sidebar footer uses a gear for Settings and a sun for Brightness settings (persisted through Rust core `AppSettings.brightness`); Orchestrate uses Shared memory library + Settings footer controls.
- Use the Orca charcoal + orange token system in `apps/desktop/src/styles/tokens.css`; keep `src/theme.rs` in sync for the legacy egui fallback. Theme/accent tokens must update all three columns, Settings, portals and terminal together.
- Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild use distinct `ProviderIcon` marks across the Agent tab, project/chat sidebar, Bots, Workers, Composer, Detail header, Reply chip, Center Footer and Settings → Agents; Orca top-bar/session-tab marks stay compact (10px plain marks, 13px transparent tab wrappers, 18px borderless branch chips) with no oversized nested badge; global ProviderIcon sizes must follow `--provider-size` rather than a fixed 30px `.provider-mark` override. Code mode keeps a functional Rider-like top-right file/workspace toolbar. Settings are functional-only (General, Appearance, Editor, Terminal, Agents, Plugins, Shortcuts, Advanced), with Plugins separating bundled Default, custom folder-installed Custom, and reserved Official plugins; right-click menus portal and clamp inside the viewport.
- **File-type icons are borderless**: `TS`, `TSX`, `{}`, `M↓`, etc. are bare colored monospace glyphs with no box, background, or outline. Folder icons and brand/workspace tiles are exempt.
- Plugin-contributed views/status items/settings use host-rendered components and LUMINA tokens; do not allow raw egui/CSS/DOM injection as the default extension UI model.
- Visual references live in `design/lumina/`:
  - approved references: `lumina-code-mode.png`, `lumina-agent-mode.png`, `lumina-orchestrate-mode.png`
  - current Tauri captures: `lumina-tauri-code.png`, `lumina-tauri-agent.png`, `lumina-tauri-orchestrate.png`, `lumina-tauri-orca-topics.png`, `lumina-tauri-orca-topic-details.png`
  - legacy egui captures: `lumina-rust-code.png`, `lumina-rust-agent.png`, `lumina-rust-orchestrate.png`
- Current implementation map:
  - `apps/desktop/src/App.tsx`, `OrchestrateOrcaMode.tsx`, `OrchestrateTopics.tsx`, `OrchestrateWorkspace.tsx`, `apps/desktop/src/components/`, `apps/desktop/src/styles/`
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

## Rust / Tauri build speed — fast iteration, single release verification

- Follow `.claude/rules/rust-build-speed.md` and `.claude/skills/rust-build-speed/SKILL.md`.
- Use only the workspace default `target/`; never create `target/final`, `target/verify-tauri`, or copy target caches. Copy only `lumina-desktop.exe` when an executable snapshot is needed.
- During iteration run `node scripts/verify-fast.mjs` (`--ui` for browser verification) and use `npm --prefix apps/desktop run tauri build -- --debug --no-bundle` for Tauri-only verification; do not run a release build after every tweak.
- Finish with a single `node scripts/verify-full.mjs` run. It wraps the mandatory fmt/check/build/test, frontend build, `verify-ui`, one release `tauri build -- --no-bundle`, `verify-tauri`, and screenshot capture.
- Keep the speed-oriented release profile (`lto = false`, `codegen-units = 16`, `opt-level = 2`) and desktop-only `crate-type = ["rlib"]`; restore mobile crate types only when mobile targets are added.
- Codex mirrors these instructions in `AGENTS.md` and `.agents/skills/`; keep both copies in sync.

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

Current mirrored rule/skill sets: `lumina-ide-ui`, `rust-cargo-cleanup`, `rust-build-speed`, `lumina-plugin-system`, `codex-claude-sync`.

## Verification

Use `node scripts/verify-fast.mjs` during iteration for scoped Rust checks/tests and the frontend build; add `--ui` when browser interaction coverage is needed. Before finishing, run `node scripts/verify-full.mjs` once. It executes the mandatory checks below, browser verification, a single release Tauri build, real Tauri verification, and screenshot capture.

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
