---
name: lumina-ide-ui
description: Implement, extend, or review the LUMINA Agent IDE interface in this repository using the approved Orca-style flat dark three-column visual system. Use for any change to the desktop shell, theme, Sidebar, mode switcher, workspace file tabs, Code/Agent/Orchestrate workspaces, Detail panel, Composer, Console, resizable module boundaries, or UI states.
metadata:
  short-description: Build LUMINA Agent IDE to the approved Orca-style design
---

# LUMINA Agent IDE UI

Build interface work from the approved **Orca-style LUMINA Agent IDE** visual system. Do not revert to the previous LUMINA floating-glass purple shell.

## Current implementation (Tauri 2 primary)

- **Primary UI**: `apps/desktop/src/` — React + TypeScript + Vite, CodeMirror 6, CSS tokens, Tauri 2 shell.
- **Rust core**: `crates/lumina-core/`; versioned protocol: `crates/lumina-protocol/` (TypeScript bindings generated into `apps/desktop/src/core/generated/`).
- **Tauri host**: `apps/desktop/src-tauri/` — window controls, native dialogs, core RPC bridge, terminal event bridge.
- **Legacy egui shell**: `src/` — retained for visual parity/fallback only. New UI work belongs in `apps/desktop`.
- **Acceptance captures**: current Tauri captures are `lumina-tauri-code.png`, `lumina-tauri-agent.png`, `lumina-tauri-orchestrate.png`, `lumina-tauri-orca-topics.png`; `lumina-rust-*.png` are legacy parity captures.
- **Validation**: `cargo fmt --all -- --check`, `cargo check --workspace`, `cargo build --workspace`, `cargo test --workspace`, `npm --prefix apps/desktop run build`, `node scripts/verify-ui.mjs`, `node scripts/verify-tauri.mjs`, `node scripts/capture-tauri-screens.mjs`.


## Required reading order

1. Open the visual sources of truth:
   - `design/lumina/lumina-code-mode.png`
   - `design/lumina/lumina-agent-mode.png`
   - `design/lumina/lumina-orchestrate-mode.png`
2. Open the current Tauri 2 acceptance captures:
   - `design/lumina/lumina-tauri-code.png`
   - `design/lumina/lumina-tauri-agent.png`
   - `design/lumina/lumina-tauri-orchestrate.png`
3. Open the legacy Rust/egui parity captures:
   - `design/lumina/lumina-rust-code.png`
   - `design/lumina/lumina-rust-agent.png`
   - `design/lumina/lumina-rust-orchestrate.png`
4. Read `.agents/rules/lumina-ide-ui.md` and `references/component-spec.md`.
5. Inspect the current implementation:
   - `apps/desktop/src/App.tsx` — shell composition, mode/layout/workspace/terminal state, shortcuts
   - `apps/desktop/src/components/` — Sidebar, TabBar, CodeCanvas, CodeEditor, AgentView, OrchestrateOrcaMode, OrcaBranchSidebar, OrcaSessionTabs, OrchestrateTopics, OrchestrateWorkspace, DetailPanel, Composer, ReplyBox, ResizeHandle, Icons
   - `apps/desktop/src/styles/` — `tokens.css`, `shell.css`, `editor.css`, `views.css`
   - `apps/desktop/src/hooks/useResizableLayout.ts`, `apps/desktop/src/core/client.ts`
   - `crates/lumina-core/`, `crates/lumina-protocol/`, `apps/desktop/src-tauri/`
   - legacy parity: `src/app.rs`, `src/theme.rs`, `src/file_tree.rs`, `src/editor.rs`, `src/highlight.rs`, `src/terminal.rs`

If a reference image and a render function disagree, the image and approved rule win unless the user explicitly asks for a new direction.

## Product model

LUMINA is an AI-native desktop code IDE with three first-class work modes and resizable modules:

- **Code** — real code editing with Run and debug controls (no `Code / Tests 12 / Preview` pills) in the **Code filebar/top bar**; right Detail has no Diff tabs and is a VS Code Claude Code-style timeline (user bubble, Thinking, Bash IN/OUT, per-file changes with Apply/Compare) + matching input card; no AI Composer.
- **Agent** — multi-project chat sidebar (project roots persisted in `AppSettings.agent.projectRoots`, Add project stays in Agent mode), provider-specific center chat style + composer, Changes/Terminal detail, and settings-owned provider selection. Claude Code uses the Claude Code for VS Code timeline; Codex and the four native CLI providers reuse the Codex conversation renderer while keeping their own role, icon, effort, permission and execution backend.
- **Orchestrate** — branch-first Orca workspace using the same LUMINA visual tokens: left project/branch list with visible Import project, top Agent session tabs (+ opens the agent picker; provider icon sits on the right), active chat with one composer, and right persistent Shared memory layer. No-Git folders stay one Whole folder workspace.

The persistent shell concepts are:

- **Code/Agent Left Sidebar**: global search, mode-specific files or multi-project chats, footer, and one panel toggle that collapses/restores the code/agent sidebar.
- **Code/Agent Center Workspace**: Code open-file tab strip plus filebar/editor; Agent single workspace tab, chat stream and bottom composer; Code/Agent Center Footer. Orchestrate never mounts this shell.
- **Code/Agent Right Detail**: contextual content with its own collapse/restore rail. Code shows the VS Code Claude Code timeline and reply card; Agent shows Changes/Terminal.
- **Orchestrate Shell**: LUMINA-styled Orca three columns — Project branches / Agent session tabs + active chat / Persistent Shared memory. Each side rail collapses to 48px and restores in place; only one visible Topic composer exists. Tools opens advanced surfaces in the center with Back to Topic while the branch list and Memory remain mounted.
- **Resizable boundaries (Code/Agent)**: left sidebar, right detail, composer, reply, and console can be dragged by the user.

Never solve a feature by adding a permanent sidebar, a center mode-tab strip, or a permanent bottom terminal stack.

## Layout contract

Reference canvas is 1600×960 logical pixels; application default is 1600×960 with minimum 1120×720.

```text
Code / Agent shell
┌──────────── Left Sidebar ────────────┬──────────── Center Workspace ────────────┬──────────── Right Detail ────────────┐
│ files / project chats + footer        │ Code tabs + editor + console             │ Code timeline + Reply card           │
│ one left-rail toggle                  │ Agent tab + chat + Composer + footer     │ Agent Changes / Terminal             │
└───────────────────────────────────────┴──────────────────────────────────────────┴──────────────────────────────────────┘

Orchestrate shell (same LUMINA tokens)
┌──────── Project branches ────────────┬────── Agent session tabs + chat ──────────┬──────── Shared memory ─────────┐
│ Import project / project groups       │ session tabs (ProviderIcon on right) + + │ MEMORY LAYER / filters / cards     │
│ Branch cards + right agent icon stack │ active Topic thread + one composer      │ active agent icon + current thread │
└───────────────────────────────────────┴──────────────────────────────────────────┴────────────────────────────────────┘
```

### Column widths and resizing

- Left Sidebar default 340, range 180–760.
- Right Detail default 510, range 220–1100 (viewport-clamped).
- Center fills remaining width with a minimum target of ~280.
- When the window narrows, clamp the side columns so they never overlap; content scrolls inside its panel.
- All bounds are computed in `computeEffectiveLayout(...)` / `useResizableLayout(...)` for Tauri and applied as CSS variables; legacy egui uses `OrcaLayout::compute(...)` from `LayoutState`.

### Resizable module edges

| Module | Edge | Field | Default | Range | Cursor |
|---|---|---|---|---|---|
| Left Sidebar | right | `left_width` | 340 | 180–760 | `ResizeHorizontal` |
| Right Detail | left | `right_width` | 510 | 220–1100 (viewport-clamped) | `ResizeHorizontal` |
| Center Composer | top | `composer_height` | 96 | 76–560 | `ResizeVertical` |
| Right Reply | top | `reply_height` | 88 | 76–420 | `ResizeVertical` |
| Code Console / Debug | dock top edge | `console_height` | 190 | 80–840 (viewport-clamped) | `ResizeVertical` |
| Changes file tree | internal divider | `--wc-tree-width` | 220 | 150–560 (220px diff minimum) | `col-resize` |
| Debug columns | 3 internal dividers | `debugWeights` | 1.05:1:1:1.35 | min 76px each | `col-resize` |

Implementation rules:

- Tauri: use `ResizeHandle` + pointer events + the CSS variables from `useResizableLayout`; commit `LayoutSettings` to Rust core when dragging ends.
- Legacy egui: create hit areas in `show_orca_resize_handles` using `ui.interact(rect, id, Sense::drag())`.
- Clamp to the ranges above and never let columns overlap.
- Hover/drag sets the resize cursor and draws a 2px accent edge.
- Default handle hit area is 6px wide/tall; never hide the handle behind content.
- Do not hardcode panel sizes inside individual view components/functions.

## Shell source of truth

Current Tauri shell:

- `apps/desktop/src/App.tsx` renders the Code/Agent three-column IDE shell only while `mode !== "orchestrate"`; Code/Agent share document state through App refs so returning to Code restores the editor cleanly.
- `apps/desktop/src/components/OrchestrateOrcaMode.tsx` owns the LUMINA-styled Orca shell. It mounts exactly three `OrchestrateTopics` instances with `view="tree"`, `view="thread"` and `view="memory"`; each instance conditionally renders only its own panel so there are no hidden duplicate composers or tree rows. Advanced tools mount one `OrchestrateWorkspace` inside the center `.orca-tools-view` with `Back to Topic`.
- `apps/desktop/src/components/Sidebar.tsx` owns the Code/Agent file tree or multi-project Agent chats, left-sidebar collapse toggle, and footer. Orca mode uses `OrcaBranchSidebar.tsx` + `OrcaSessionTabs.tsx` instead of mounting `OrchestrateTopics view="tree"`.
- `apps/desktop/src/components/DetailPanel.tsx` owns right-detail collapse/restore, Code history/new-chat actions, the VS Code Claude Code-style timeline (user bubble, Thinking, Bash IN/OUT, file diffs, Apply/Compare), and Changes/Terminal Agent detail.
- `apps/desktop/src/components/ClaudeTimeline.tsx` is the shared Claude Code for VS Code timeline used by Code Detail and Claude Agent-mode center chat; `apps/desktop/src/components/ModelEffortControl.tsx` is the shared model + reasoning-effort selector used by Agent Composer and Code Reply.
- `apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx` own the real CodeMirror editor, file bar, status line, console drawer, and revisioned Rust document sync.

Legacy egui shell remains in `src/app.rs` (`AppMode`, `LayoutState`, `OrcaLayout::compute`, `show_orca_shell`, region renderers) as a visual parity reference.

## Component specifications

### Left Sidebar

- Header 48px: traffic light dots, `Lumina` wordmark, and one panel toggle that collapses/restores the **left** sidebar. Collapsed state is a 48px rail whose toggle remains visible. Right detail has its own collapse button.
- Search: dark rounded input with magnifier; filters files in Code and projects/chats in Agent; bound to `project_search` in legacy.
- No mode-switcher rows in the sidebar; mode selection lives in Settings → General → Workspace mode (plus Ctrl+1/2/3).
- `Code` section:
  - Header `Files` + workspace label + plus/more.
  - Demo tree must show all 18 rows without clipping.
  - Real tree opens actual files and expands directories lazily.
  - File type glyphs are borderless colored monospace (`TS`, `TSX`, `{}`, `M↓`).
- `Agent` section:
  - Project-grouped chat list: multiple projects, each with a count, new-chat button, collapsible header, and right-click menu (New chat / Open project / Copy path).
  - Chat rows open on left click and expose a right-click/more menu (Open / Rename / Pin / Delete / Copy project path).
  - `Add project` dashed button at the bottom opens a folder picker, appends the path to `AppSettings.agent.projectRoots`, and **does not switch modes**; multiple imported projects stay listed.
- `Orchestrate` section: Orca project/branch sidebar with a visible Import project button, project groups, Branch/Worktree cards, per-branch right-side agent icon stack, and Shared memory/Settings footer. The left header has Lumina, Orca pill, active provider badge and one collapse toggle.
  - The old Fleet/Lead/W1 sidebar is retired; Fleet, Worker Chat and all advanced surfaces live in the center Tools overlay.
- No Projects panel; project structure lives inside the Agent sidebar groups.
- Code/Agent footer 48px: gear Settings + sun Brightness popover, sound bars, context label. Orchestrate footer is Shared memory library + Settings only.

### Center workspace tabs

- Height 44px; no center mode-switching tabs.
- Code: VS Code-style open file tabs, each with borderless file glyph, name, dirty dot, and close `×`; active tab has `#202020` background + 2px top accent. Clicking activates; closing selects neighbor. Right side keeps `+` (open file) and more menu.
- Agent: single non-closable `Agent` workspace tab. Orchestrate: no outer workspace tab bar; the center is either the active Topic thread or the current Tools overlay.
- Mode switching lives in Settings → General → Workspace mode; keyboard shortcuts remain available.

### Code mode

- File bar 38px: file type glyph, filename, edited chip/text, path. Its right side is the Code top bar hosting **only Run and all debug controls**; do not restore the `Code / Tests 12 / Preview` segmented pills.
- Editor: reuse the real CodeMirror editor in `CodeCanvas.tsx` / `CodeEditor.tsx`; legacy egui uses `show_demo_editor` / `show_real_editor` / `show_code_editor`. Do not replace with a mock.
- Demo `auth.controller.ts` may show the inline guard chip at line 41 for visual consistency, but real files must stay editable.
- Opening a project from Code uses the Files header folder button / `Ctrl+Shift+O`: the native dialog is parented to the Tauri window, Rust core removes Windows `\\?\` verbatim prefixes, the app replaces the workspace, clears stale real/demo tabs and document refs, and reloads the real file tree.
- Console drawer is optional, only in Code mode. Console and Debug share one bottom dock whose top-edge handle is a flex-flow child (so it actually sits at the dock boundary and can be dragged upward to 840px, clamped to the viewport while keeping ~90px editor visible). The four Debug columns (Call Stack / Variables / Breakpoints / Debug Console) are independently resizable with three vertical dividers.
- Spaces in the editor remain plain spaces: never enable CodeMirror `highlightWhitespace` or expose a Render whitespace control. Gutter click and `F9` toggle a breakpoint for the current line.
- Editor status 26px: `Ln/Col`, spaces, language, encoding; right side test/main/changes/Console toggle.
- No AI Composer in Code mode.
- Right detail has no Diff/Files/Activity/Terminal tabs; its header shows the provider chat title, Conversation history and New conversation, and a left collapse button. Content is a VS Code Claude Code-style timeline: user bubble with time, collapsible `Thinking` rows, `Bash` tool cards with `IN` / `OUT`, changed-file cards with real diff lines and `Apply change` / `Compare`, and an empty/start state for a new live chat. Real Agent items render when a thread is bound; the starter timeline is shown before a thread is bound.
- Code Reply is a Claude Code-style input card with an accent border, file context chip, the same model list / custom model / reasoning-effort control as the Agent bottom composer, and attach/send controls (no Replying-to line).
- Center Footer 24px.

### Agent mode

- Sidebar lists project groups and chats; provider selection lives in Settings → Agents.
- Center chat renders the active provider's style: Claude Code uses the Claude Code for VS Code timeline (user bubble, Thinking, Bash IN/OUT, file diff cards), while Codex, Hermes, WorkBuddy, Antigravity and Grokbuild reuse the Codex conversation renderer with provider-specific role/icon/profile. The shared renderer is presentation only: Hermes/WorkBuddy/Antigravity/Grokbuild must dispatch sends through their own native CLI adapters rather than Codex app-server.
- Center keeps the AI Composer with a Reasoning effort slider whose track fill follows the value and a Custom model input.
- Right detail shows only centered Changes and Terminal tabs; approval/plan/files/commands live inside Changes.
- Scrollable activity stream.
- Meta line `Scheduled · Morning bug digest · 9:00 AM`.
- Narrative paragraphs with inline code chips and bold spans rendered by `orca_paragraph`.
- Activity rows with icon + wrapped content + pill chips.
- Compose rows `Worked for ...`.
- No literal `**` or backticks in text widgets; parse rich markers through `push_rich_segments`.
- Keep content readable and scrollable when zoomed or resized.

### Orchestrate mode

- Primary workspace is the LUMINA-styled Orca branch-first layout: left Project branches, center Agent session tabs + active chat, right persistent Shared memory. No old outer Sidebar, Center tab, Detail panel, global Composer or Center Footer is mounted in Orchestrate.
- Project branches: search, a visible Import project button, project groups, primary/worktree branch cards, and a per-branch right-side ProviderIcon stack for open agent chats (18px borderless buttons, 10px plain marks, 4px status dots). A non-Git folder renders one Whole folder card. The left rail has one collapse/expand control and becomes a 48px rail when collapsed.
- Agent session area: `.orca-session-topbar` session tabs with a compact plain ProviderIcon (10px mark in a 13px transparent wrapper with clear spacing before the close button) on the right; `+` opens New chat and lists all six agents before creating a persistent Topic session. In Orca mode the active chat renders no inline title/action header, so the timeline starts directly below the tab strip and uses the full chat height. A compact top-right details button opens/closes a portaled `.topics-details-popover` containing only status, Thread ID, description, Edit / Merge / Memory / Link actions (Subtopic becomes the real New branch worktree action when Git is available), linked worktrees and memory-injection note; the popover intentionally omits the duplicate thread title and large Agent badge. The same button, its close button, outside click and Esc dismiss it. Empty branches show the six-agent launch cards.
- Shared memory layer: persistent right column with MEMORY LAYER heading, Global/Branch/Current/Pinned stats, All/Pinned/Global/Current filters, search, memory cards (pin/edit/delete), Add memory and current-thread facts, plus a compact active Agent ProviderIcon. Closing it leaves a 48px Memory restore rail.
- Tools menu: Start a run, Fleet, Worktrees, Review, Worker Chat, Terminal, Bots, Design Mode and Run Anywhere. Selecting a tool replaces only the center column with `.orca-tools-view` and Back to Topic; the project/branch list and Memory remain mounted.
- **Orchestrate v2 surfaces** open inside the center Tools overlay (all actions call real Rust core/request paths or the browser fallback; never toast-only placeholders).
  - Top workspace toolbar: run switcher, Run Anywhere host selector, New worktree, Split right/down/quad/reset, More menu.
  - **Orchestrate Projects**: persist `AppSettings.orchestrate.projectRoots` / `selectedProjectRoot`. The old Projects sidebar is intentionally absent in Orca mode; New Worktree modal owns the Project selector and Add project picker. The selected Topic `projectRoot` takes priority, then `selectedProjectRoot` / workspace root, and drives worktree `repoRoot`, runs, bot fallback and Orchestrate terminal cwd.
  - **Split Anything (inside Tools overlay)**: pane-local tabs with drag-to-move and drag-to-edge split; 1/2/4 pane modes, draggable 6px divider, closable/addable tabs and persisted `AppSettings.orchestrate.layout`. Surfaces: Fleet, Topics, Bots, Worktrees, Review, Design, Run Anywhere, Worker Chat, Terminal.
  - **Orca Bots**: roster + inbox + job intake (Chat / GitHub / Linear / Slack / Schedule), editable `SOUL.md` / `MEMORY.md`, per-bot selection across all six providers (Codex / Claude Code / Hermes / WorkBuddy / Antigravity / Grokbuild), own model/effort/permission, project, schedule, create/delete/pause and run-to-worktree via `orchestrateBotAsk`. Manual GitHub/Linear/Slack intake is not an OAuth connection; keep external-service gaps explicit in `docs/orca-parity.md`.
  - **Orchestrate Agents**: real parallel workers in isolated git worktrees; Pause/Resume all, Add worker, Worker Chat, approvals, Stop/Retry/Remove worker; Lead, Bots, Workers and New Worktree accept all six providers. Hermes/WorkBuddy/Antigravity/Grokbuild reuse the Codex renderer but execute through their own native CLI adapters, keeping their own icon, output role, effort labels and permission names persisted in `AgentProviderProfile`. Removing a worker stops it, removes its run card and returns its plan step to the Lead, while its worktree/files remain available.
  - **Run Anywhere**: Local / SSH / Cloud VM profiles, connection check, remote repository/worktree roots, default host selection, SSH execution with BatchMode and timeout.
  - **Review AI Output**: real worktree diff, line/range review notes with Resolve/Reopen/Delete, batch send back to the worker via `orchestrateReviewSend`.
  - **Topic-first Worktrees inside branch-first UI**: projects and branches are the primary sidebar navigation; each branch can contain multiple persistent Topic/agent chats. The in-topic Subtopic action becomes New branch and creates a real Git worktree; persist `topicId` on worktrees, runs and workers; inject topic path, summary and shared memory into worker start/follow-up; write worker results, review notes, commit/merge/PR events back into the topic transcript and shared memory; keep Topic chips and bidirectional navigation in Worktree, Review, Worker Chat, Fleet, Design and Bots. Terminal resume uses the linked worker session and worktree cwd.
  - **Parallel Worktrees**: release main checkout plus managed worktrees, create/list/open/review/terminal/stage-commit-push/merge/PR/checks/confirmed force-remove, per-worktree host/worker/+/-/state. `orchestrateCommitWorktree` runs real Git commands locally or over SSH. `orchestratePullRequestFeedback` reads failing checks and requested review notes through `gh pr view` and can send them to the attached worker; missing `gh`, auth, or PR must surface as an error. Review opens the clicked worktree; Remove warns before discarding uncommitted/untracked files, and an active worker blocks worktree deletion until stopped or removed.
  - **Design Mode**: URL/HTML/file load into a sandboxed iframe with injected picker; capture selector, outerHTML, computed CSS and text; editable annotations, copy, batch send to the selected worker.
  - **Worker Chat and terminal handoff**: a stopped/completed worker with a saved Codex/Claude session id exposes `Continue in Terminal` and resumes that same thread in a new PTY under the worker worktree (`codex resume` / `claude --resume`). The terminal opens in the Orchestrate Terminal surface, never as Code's Console drawer. LUMINA does not yet import an arbitrary terminal-started session back into Chat; do not claim full bidirectional parity.
  - All actions must call real Rust core/request paths (plus the browser fallback) rather than toast-only placeholders.
- **Clean first entry**: with no real user data, every surface opens empty. Never seed a Lead run, worker, plan, activity, recent change, linked file, default bot, prefilled Design URL or sample HTML page. When no project is available, the New Worktree modal must still expose `Add project`. Missing counts are `0`; no `3/2/1` demo fallbacks. On load, migrate out only untouched legacy sample records while preserving real user runs, bots, worktrees and comments.
- Linked files in Fleet/Worktree lists show only basenames in fixed single-line rows with ellipsis and the full path in `title`; owner chips never wrap or overlap.

### Right Detail

- Header: left collapse/restore button (hides Right Detail); when collapsed the detail column becomes a 48px rail and the restore button stays visible.
  - Code: no tab strip; centered provider chat title + history/new-chat. Compile/run/debug controls are in the Code filebar top bar.
  - Agent: only Changes / Terminal.
  - Orchestrate: the right column is the persistent Shared memory layer, not the old Detail panel; it shows the active Agent ProviderIcon and current-thread facts, and its close button leaves a 48px Memory restore rail.
- Scrollable content stack:
  - Code: VS Code Claude Code-style timeline — user bubble, collapsible Thinking, Bash IN/OUT tool cards, per-file diff change cards with Apply/Compare, bound real Agent stream when active.
  - Agent: Codex-style workspace Changes / Terminal. Changes shows branch `+/-` totals and compare target, a large-diff one-file notice with previous/next, a single-file unified/split diff with line numbers and soft add/delete backgrounds, and a searchable collapsible Changed files tree with per-file stats and status. The divider between diff and tree is draggable. Git stats combine `git diff <base>` with untracked text files. Pending approvals remain actionable in a slim strip above Changes.
  - Orchestrate: advanced Worker/Review/Fleet detail lives in the center Tools overlay; the right column remains Shared memory.
- Diff card uses soft green/red line backgrounds.
- Activity rows right-align time inside panel bounds with fixed `detail_activity` layout.
- Reply/input contract: Code uses a Claude Code-style multi-line reply card; Agent uses the center Composer; Orchestrate uses only the active Topic composer inside the center column (no Right Reply and no global Composer).

## Theme tokens

Centralized in `apps/desktop/src/styles/tokens.css` (legacy egui: `src/theme.rs`):

- Surfaces: `#141414`, `#151515`, `#1B1B1B`, `#181818`, `#1F1F1F`, `#111111`.
- Borders: `#2A2A2A`, `#222222`, `#383838`.
- Text: `#E6E6E6`, `#B4B4B4`, `#838383`, `#5C5C5C`.
- Accent: orange `#F0A43A` / `#F4BE77`.
- Semantic: mint `#56C994`, amber `#E7B45A`, red `#EF7777`, blue `#78A8F5`.

Do not add new UI colors inside component code.

## State and interactions

```text
AppMode = Code | Agent | Orchestrate
LayoutSettings = leftWidth, rightWidth, projectsHeight, composerHeight,
                 replyHeight, consoleHeight
App state also has:
  consoleOpen, search, openTabs (demo/real), activeTabId, brightness, terminal output,
  reply seed, active detail tab
Legacy egui:
  LayoutState = left_width, ...; CodeIdeApp with console_open, ai_input, ...
```

- Mode switching lives in Settings → General → Workspace mode; `Ctrl+1/2/3` remain shortcuts.
- Agent provider switching lives in Settings → Agents and persists through `AppSettings.agent.provider`.
- IDE text size (`Appearance.uiFontSize`) and UI scale drive `--ui-font-scale`, scaling all interface text and SVG icons proportionally; code font size remains independent.
- `Ctrl+J` toggles Console.
- F5/F7 opens Console and starts real terminal command.
- All existing edit/open/save/close/zoom shortcuts continue to work.
- All Code file tabs, file tree rows, project/chat controls (left/right click, Add project without mode switch), branch card agent icons, session-tab close/reopen, Import project, New chat agent picker, Code top-bar compile/run/debug controls, history/new-chat, model sliders/custom model, brightness controls, Agent Composer, Orchestrate Topic composer, Reply inputs and resize handles must be real interactions (Tauri: React/CodeMirror; legacy: egui).
- The entire top window bar across Sidebar, Center TabBar, and Right Detail is draggable; interactive controls are excluded. Settings keeps the same window affordances: real close/minimize/maximize buttons in `rail-head`, with both `rail-head` and `surface-top` draggable.
- Opening a historical Agent thread uses metadata-only `thread/resume(excludeTurns=true)` followed by `thread/turns/list(itemsView="full")`; never block opening on `thread/items/list` or trigger the deprecated full-history `includeTurns` hydration path.

## Icon and settings contract

- Keep all Tauri icons in `apps/desktop/src/components/Icons.tsx`; use the same rounded 16px line language and borderless file-type glyphs.
- `ProviderIcon` differentiates Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild everywhere: Agent workspace tab, project/thread sidebar, Bots, Workers, Composer, Detail headers, Reply model chip, Center Footer and Settings → Agents. Do not fall back to a generic bot glyph after switching providers. In Orca's top bar, session tabs and chat-details popover, keep provider marks compact (10px) and never render the large thread-badge treatment the current user request removed. Keep `ProviderIcon` sized by `--provider-size`; scope legacy fixed-size `.provider-mark` rules under `.provider .provider-mark` so they cannot override the global token contract.
- Code mode's top-right toolbar is Rider-like and functional: New file, Open file, Open folder, Save, Save all, Find, Console, More and Settings. Reuse `App` actions and keep `Ctrl+N/O/Shift+O/S/Alt+S/F/J/,` discoverable.
- Settings navigation is intentionally eight real pages: General, Appearance, Editor, Terminal, Agents, Plugins, Shortcuts, Advanced. Plugins separates Default (bundled resources), Custom (developer-installed under app-data; install-from-folder and remove), and Official (reserved for signed registry downloads). Remove controls that only mutate state without wiring them to a real surface; do not reintroduce placeholder Models/Permissions pages.
- Every visible setting must be connected: theme/accent tokens across all columns, density and reduced motion, interface font/size/scale, CodeMirror font/minimap/breadcrumbs/whitespace/smoothing/auto-save/trim, xterm/PTY terminal preferences, language copy, provider availability/default model/context, and per-agent configuration.
- Render context menus through the shared portal component, clamp them to the viewport (16px safety margin), and inherit root theme, font, scale and brightness variables. They must never be clipped by a panel's overflow or stacked behind the center column.
- Render context menus and every anchored popover through the shared portal components (`ContextMenu` / `FloatingPopover`), clamp them to the viewport (8–16px safety margin), and inherit root theme, font, scale and brightness variables. Popovers use `position: fixed` with z-index 4500, context menus 5000, toasts 6000. They must never be clipped by panel `contain`/`overflow` or covered by Terminal, editor, or chat surfaces.
- Runtime permission controls belong in both Code Reply and Agent Composer. Codex is `Request approval` / `Approve for me` / `Full access`; Claude Code is `Manual` / `Accept edits` / `Plan` / `Auto` / `Ultracode`; Hermes, WorkBuddy, Antigravity and Grokbuild keep the vocabulary declared in `agentProviders.ts` and Rust `agent.rs`. Persist the canonical per-provider profile in `AppSettings.agent.providerProfiles`, send `permissionMode` in `agentSendMessage`, and route Codex to app-server controls, Claude to CLI flags, and the four native adapters through `{permission}` argument expansion plus `LUMINA_AGENT_PERMISSION_MODE`.
- Settings → Agents contains the Orca-style **Orca agent setup** card for the selected provider: live detection/version status, enabled switch, executable/command override with file picker and Auto reset, config directory with folder picker, Agent-specific default model, newline-separated launch arguments with `{prompt}` / `{model}` / `{effort}` / `{permission}` placeholders, and add/remove environment-variable rows. These fields persist in `AgentProviderProfile` and affect the real runtime: Codex app-server for Codex, Claude CLI for Claude, and each named provider's own native CLI process for Hermes/WorkBuddy/Antigravity/Grokbuild (local and remote Orchestrate workers included). Without `{prompt}`, native adapters append `-p <prompt>`. Disabled providers fail with `agentDisabled`; missing executables report the actual detection error rather than silently falling back.
- Opening Code AI or Agent chat, switching provider, or pressing New conversation must start a clean new chat with the active provider icon. Never populate initial chat from hardcoded demo/fallback items, and never share browser-preview messages across threads or providers.
- All range sliders (Sidebar Brightness, Settings Brightness, Reasoning effort) use a live `--fill` custom property so the track, thumb, numeric label and applied state follow the value while dragging. Do not hardcode slider fill at 50% or let a component rule override the global fill.
- Language selection must update real UI copy (`i18n.ts`, `LocaleContext`, `tr()`) and `document.documentElement.lang`, not just persist a string.


## Implementation procedure

1. **Read references and inspect code** before editing.
2. **Map state and layout first**: update `useResizableLayout`/CSS variables or `LayoutState`/`OrcaLayout::compute`; never scatter hardcoded panel sizes.
3. **Paint flat surfaces and borders**; keep the 3-column hierarchy and use LUMINA tokens for both the Code/Agent shell and the Orca branch-first shell.
4. **Render mode-specific content** in `AgentView.tsx` / `CodeCanvas.tsx` for the IDE shell and `OrchestrateOrcaMode.tsx` + `OrchestrateTopics.tsx` + `OrchestrateWorkspace.tsx` for the Orca shell (legacy: using `OrcaLayout` rects).
5. **Wire resize handles** last so they sit on top of content widgets.
6. **Reuse the real code editor** (`CodeEditor.tsx` / CodeMirror 6 for Tauri; `show_code_editor` etc. for legacy egui) inside Code mode.
7. **Run checks**:
   - `cargo fmt --all`
   - `cargo check --workspace`
   - `cargo build --workspace`
   - `cargo test --workspace`
   - `npm --prefix apps/desktop run build`
   - `node scripts/verify-ui.mjs` (browser preview)
   - `node scripts/verify-tauri.mjs` (running Tauri app)
8. **Capture all three Tauri modes plus the Orca branch/session surface** via `node scripts/capture-tauri-screens.mjs` (or legacy `LUMINA_MODE` + `LUMINA_SCREENSHOT` for egui) and inspect the images with `view_image`.
9. **Update docs/mirrors** when the visual contract changes.

## Screenshot hooks

Current Tauri capture flow:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9334 --remote-allow-origins=* --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"
$env:LUMINA_MODE = "code" # code | agent | orchestrate
$env:LUMINA_CAPTURE = "1"
D:\Rust_Project\Code-IDE\target\release\lumina-desktop.exe
node scripts\capture-tauri-screens.mjs
```

`capture-tauri-screens.mjs` uses WebView2 DevTools `Page.captureScreenshot` and writes `lumina-tauri-*.png` (2000×1200 physical at 125% DPI = 1600×960 logical).

Legacy egui fallback still supports `LUMINA_MODE`, `LUMINA_CAPTURE`, and `LUMINA_SCREENSHOT=<absolute path>` with `cargo run`.

## Implementation mapping

- Tauri UI: `apps/desktop/src/App.tsx`, `OrchestrateOrcaMode.tsx`, `OrchestrateTopics.tsx`, `OrchestrateWorkspace.tsx`, `components/` (including `FloatingPopover.tsx` and `PermissionControl.tsx`), `styles/`, `hooks/useResizableLayout.ts`, `core/client.ts`.
- Tauri host: `apps/desktop/src-tauri/src/lib.rs` (`bootstrap`, `core_request`, `window_control`, native dialogs, terminal event emission).
- Rust core: `crates/lumina-core/src/lib.rs` (workspace, revisioned documents/edits/save, PTY/process streaming, settings persistence).
- Protocol: `crates/lumina-protocol/src/lib.rs` → generated types in `apps/desktop/src/core/generated/`.
- Legacy egui parity: `src/app.rs` (shell/state/layout/views), `src/theme.rs` (tokens/fonts), `src/editor.rs`, `src/highlight.rs`, `src/file_tree.rs`, `src/terminal.rs`, `src/main.rs`.

## Completion checklist

- [ ] Reference and actual images inspected.
- [ ] LUMINA flat three-column shell implemented for Code/Agent, with the LUMINA-styled Orca branch-first three-column shell for Orchestrate and no duplicate hidden chat DOM.
- [ ] Sidebar footer gear opens Settings; sun opens Brightness settings persisted via Rust core.
- [ ] Settings Workspace mode switches all three regions (and Ctrl+1/2/3 works); Code file tabs open/activate/close; Agent shows its single workspace tab; Orchestrate mounts Project branches / Agent session tabs + active chat / Shared memory columns with one visible composer and no outer workspace tab.
- [ ] Sidebar has no mode switcher or Projects panel; Agent sidebar groups chats by project with left/right-click actions.
- [ ] Code mode has no Composer; top bar has only Run/debug controls (no Code/Tests/Preview pills); right detail starts as a clean provider-icon new chat and renders the VS Code Claude Code timeline only after a real/preview turn; bottom input card shares model/reasoning controls and the provider permission selector with Agent.
- [ ] Agent mode center chat renders the active provider's own style (Claude Code timeline / Codex stream), opens as a clean provider-icon chat, and shares the per-provider runtime permission selector with Code mode.
- [ ] All anchored popovers (including Orca's top-right Topic details popover) portal to `document.body` with z-index above Terminal/panels; Brightness and Reasoning effort sliders update their `--fill` tracks live.
- [ ] All six providers keep independent reasoning-effort and permission profiles; the four native CLI providers expose their own output role/icon in the shared Codex renderer while sending through their own backends.
- [ ] Settings → Agents exposes Orca agent setup per provider (enabled, executable, config dir, default model, arguments, environment), detects/version-tests the real command, and applies the launch profile to Codex/Claude/Orchestrate workers.
- [ ] Agent detail shows only Changes and Terminal in the center; provider switch lives in Settings; model slider fill + custom model work.
- [ ] Agent Changes matches the Codex review layout with branch stats, one-file diff, changed-files tree, large-diff notice, refresh/copy/open actions, and Git-backed totals; historical chats open without a missing-method or deprecated-hydration error.
- [ ] Changes and Debug internal vertical dividers resize smoothly, editor spaces never render as dots, and breakpoints can be toggled from the gutter, filebar, or F9.
- [ ] Settings → Plugins lists Default, Custom, and reserved Official plugins; bundled plugins are included in Tauri resources and custom plugin install/remove works through Rust core.
- [ ] The whole top bar (Sidebar, TabBar, Detail, Settings rail/surface headers) supports window dragging, and Settings traffic controls remain clickable.
- [ ] IDE text size scales all UI text and icons proportionally.
- [ ] Code mode reuses the real code editor and remains editable.
- [ ] Agent stream renders bold/inline-code markers correctly without literal `**`/backticks.
- [ ] Orchestrate project/branch list, Agent session tabs, full-height active chat, persistent shared-memory column and one composer render correctly; the top-right details button opens/closes a portaled popover with no duplicate title or large Agent badge; top-bar Agent icons stay compact; Import project and top New chat agent picker work, non-Git folders stay one Whole folder card, and Tools opens Fleet/Worktrees/Review/Worker Chat/Terminal/Bots/Design/Run Anywhere with Back to Topic.
- [ ] Code/Agent detail activity times and reply controls stay inside panel bounds; Orchestrate memory cards and current-thread metadata stay inside the right rail.
- [ ] All five module edges (sidebar, detail, composer, reply, console) are draggable with cursor + accent highlight and clamp correctly.
- [ ] Narrow window 1120×720 remains usable without overlap.
- [ ] `cargo fmt --all -- --check`, `cargo check --workspace`, `cargo build --workspace`, `cargo test --workspace`, `npm --prefix apps/desktop run build` pass.
- [ ] `node scripts/verify-ui.mjs` and `node scripts/verify-tauri.mjs` pass.
- [ ] Fresh `lumina-tauri-code.png`, `lumina-tauri-agent.png`, `lumina-tauri-orchestrate.png` and `lumina-tauri-orca-topics.png` captured and compared.
- [ ] `.agents` and `.claude` rule/skill/reference mirrors have identical hashes.

