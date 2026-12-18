# LUMINA Agent IDE — Component Specification

> **Current implementation note (Tauri 2):** Code and Agent use the three-column IDE shell below. Orchestrate swaps in the LUMINA-styled Orca branch-first shell (`OrchestrateOrcaMode.tsx`, `OrcaBranchSidebar.tsx`, `OrcaSessionTabs.tsx`): project/branch list on the left, Agent session tabs + full-height active chat with a top-right details popover in the center, persistent Shared memory on the right. The old outer shell is unmounted so only one Topic composer exists. The primary UI is `apps/desktop/src/` (React + TypeScript + CSS tokens). `OrcaLayout::compute` maps to `computeEffectiveLayout` / `useResizableLayout` + CSS variables; the legacy egui shell in `src/` remains as visual parity reference only.

Use this file when implementing, extending or reviewing individual regions. Values are for the 1600×960 reference; the minimum supported logical window is 1120×720. All sizes are logical pixels.

## Shell geometry

| Region | Default | Resizable range | Notes |
|---|---|---|---|
| Window | 1600×960 | min 1120×720 | full-bleed dark application, no outer glass frame |
| Left Sidebar | 340px wide | 180–760 | Code/Agent files or project chats + footer; Orchestrate uses a 270–330px project/branch column |
| Center Workspace | remaining width | minimum target ~280 | Code/Agent editor or chat; Orchestrate Agent session tabs + active chat or Tools overlay |
| Right Detail | 510px wide | 220–1100 (viewport-clamped) | Code/Agent contextual detail; Orchestrate uses a 280–350px persistent Shared memory column |
| Left column handle | 6px hit zone | edge | horizontal drag |
| Right column handle | 6px hit zone | edge | horizontal drag |
| Center Composer band | 96px high | 76–560 | Code/Agent only; Orchestrate composer lives inside the active Topic thread |
| Right Reply area | 88px high | 76–420 | Code/Agent only; Orchestrate has no global/right Reply area |
| Code Console / Debug dock | 190px high | 80–840 (viewport-clamped) | optional, Code mode only, top-edge drag |
| Changes file tree | 220px wide | 150–560 (diff keeps ≥220px) | internal vertical drag |
| Debug sub-panels | 1.05:1:1:1.35 | min 76px each, remaining space distributed | three internal vertical drags |

### Layout computation

Tauri: `computeEffectiveLayout(viewport, layout)` / `useResizableLayout` is the single source of truth and feeds CSS variables. Legacy egui: `OrcaLayout::compute(screen, state, mode, console_open)`. Both must compute:

- `sidebar`, `center`, `detail`
- `left_handle`, `right_handle`
- `side_header`, `search`, `section`, `footer` (no `nav` or `projects`; `projects_height` remains compatibility-only)
- `tabbar`, `content`, `filebar`, `editor`, `editor_status`, `console`, `console_handle`
- `composer_band`, `composer_handle`, `center_footer`
- `detail_tabs`, `detail_main`, `reply`, `reply_handle`

Never recompute arbitrary fixed sizes inside region components. Tauri consumes the `--*-width/height` CSS variables produced by `useResizableLayout`; legacy egui uses the rects provided by `OrcaLayout`.

## Left Sidebar

### Header

- Height 48px.
- Three traffic dots: red `#FF5F57`, yellow `#FEBC2E`, green `#28C840`.
- Brand `Lumina` in 17px semibold `TEXT`.
- Right-aligned single panel toggle collapses/restores the **left** sidebar; collapsed state keeps a visible toggle in the 48px rail. Right Detail has its own collapse button and a 48px restore rail.

### Search

- Height 36px; horizontal margin 14px.
- Background `BG_CARD`; 1px `BORDER`; radius 9px.
- Magnifier icon, `Search` hint, `⌘K`/`Ctrl K` keycap.
- Bound to `CodeIdeApp.project_search`; in Tauri filters files in Code and projects/chats in Agent.

### Mode switching

- No navigation/mode-switcher rows in the sidebar.
- Modes are chosen from Settings → General → Workspace mode (Code / Agent / Orchestrate), with Ctrl+1/2/3 shortcuts retained.

### Mode sections

#### Code — Files

- Header: `Files` + workspace (`Aurora / main`) + plus/more icons.
- Demo tree: 18 rows, row height fits the available section height; selected `auth.controller.ts` uses selected row background and `FLOW` marker.
- Real tree: actual directory tree with expansion and file open behavior.
- File-type marks are borderless colored monospace glyphs: `TS`, `TSX`, `{}`, `M↓`.

#### Agent — Project chats

- Header: `Projects` label + `+` add-project button.
- Grouped by project (`cwd`): each project header shows a chevron, folder glyph, project name, chat count, and per-project new-chat button.
- Chat rows support left-click open and right-click/more menu (Open, Rename, Pin, Copy path, Delete).
- `Add project` dashed button appends a project root to `AppSettings.agent.projectRoots` and does **not** switch modes; multiple imported projects stay visible and persist.
- No standalone New chat / Search chats / Open project / Plugins rows; no provider switch in the sidebar.

#### Orchestrate — Project branches

- Header: visible `Import project` button, project/branch search, and the single left-rail collapse toggle; Lumina + Orca pill + active Agent provider badge live in the rail header.
- Search projects and branches; project groups with primary branch and managed Worktree branch cards; each branch card shows its open Agent chat ProviderIcon stack on the right as compact 18px borderless chips with 10px plain marks and 4px status dots.
- Empty state: `No projects yet`, `Import a folder to start a whole workspace.`, and one `Import project` action. A non-Git folder renders a single `Whole folder` workspace card, not invented branches.
- Footer: Shared memory library + Settings. Collapsed rail is 48px wide with a static branch glyph/count and one expand control in the header (do not duplicate expand buttons).
- Collapsed rail: 48px wide with a static Topic glyph/count and one expand control in the header (do not duplicate expand buttons).

### Projects

- Removed from the Code/Agent sidebar. Project grouping lives in the Agent project-chat section and the Orchestrate project/branch sidebar; `projects_height` is kept only for settings compatibility.

### Footer

- Height 48px; 1px top border.
- Left: gear Settings button and sun Brightness settings popover (slider 80–120%, Dim/Standard/Bright presets, persisted through Rust core `AppSettings.brightness`).
- Code/Agent right: sound bars + context label; Orchestrate footer uses Shared memory library + Settings only.

## Center Workspace

### Workspace Tab Bar

- Height 44px; background `#181818`; 1px bottom border; no center mode-switching tabs.
- Code: VS Code-style open file tabs; each has borderless file glyph, name, dirty dot, and close `×`; active tab uses `#202020` background + 2px top accent. Clicking activates; closing selects the neighbor. Right side keeps `+` (open file) and more menu.
- Agent: single non-closable `Agent` tab. Orchestrate: no legacy outer workspace tab bar; the center starts with a dedicated 44px Agent session tab strip (compact 10px plain ProviderIcon in a 13px transparent wrapper on the right of each tab, with clear spacing before the close button, `+` opens the New chat agent picker, then Tools plus the top-right details trigger), followed by the full-height active chat or Tools overlay. The details trigger opens a portaled popover rather than reserving an inline header above the chat.

### Code Mode

- File bar: 38px high; background `#171717`; bottom border.
  - File glyph + filename + edited text + monospace path.
  - The right side of the filebar is the Code top bar hosting **only Run and all debug controls** (start/continue, pause, step over/in/out, stop); no `Code / Tests 12 / Preview` pills.
- Editor:
  - Reuse the real CodeMirror editor in `CodeCanvas.tsx` / `CodeEditor.tsx` (legacy egui: `show_code_editor` / `show_demo_editor` / `show_real_editor`).
  - Background `BG_EDITOR`.
  - Demo `auth.controller.ts` can show amber active line + inline guard chip `Lumina · session expiry guard`.
  - Real files edit and save normally; cursor line/column updates.
  - Spaces stay plain spaces: do not enable CodeMirror `highlightWhitespace` or expose a Render whitespace switch.
  - Breakpoints toggle by clicking the debug gutter, the filebar breakpoint button, or `F9`; markers persist in the Rust debug session and execute lines highlight in the editor.
- Console / Debug dock:
  - Optional; opened by F5/F7, Console toggle, or dock tabs.
  - Console and Debug share one top-edge vertical resize handle placed in flex flow at the dock boundary; dragging upward grows up to 840px (viewport-clamped while keeping ~90px editor visible).
  - Call Stack / Variables / Breakpoints / Debug Console columns are separated by draggable 8px vertical splitters; minimum column width is 76px and remaining width is freely distributed.
  - Uses the bottom dock with real terminal input/output, debugger stack/variables/console, and history.
- Editor status line:
  - 26px high; `BG_STATUS`; top border.
  - Left: `Ln X, Col Y`, `Spaces: 2`, language, `UTF-8`.
  - Right: `✓ 12 / 12 tests`, `main`, `3 changes`, `Console ▸/▾`.
- No AI Composer in Code mode. Agent uses the Center Composer; Orchestrate uses only the single composer inside the active Topic thread (never a global composer).
- Center Footer:
  - 24px high; `BG_STATUS`; left workspace/branch; right language/spacing/encoding.

### Agent Mode

- Sidebar displays multi-project grouped chats persisted in `AppSettings.agent.projectRoots`; Add project keeps the app in Agent mode and never switches to Code. Provider selection for Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild lives in Settings → Agents; each provider persists its own effort and permission profile.
- Center chat must render the active provider's own visual language: Claude Code uses the shared Claude Code for VS Code timeline, Codex keeps the Codex stream. Every new Agent integration must ship both its provider adapter and its matching chat renderer/style.
- Center keeps the AI Composer with a live-filled reasoning-effort slider and Custom model input.
- Scrollable center content; margin 20px horizontal / 12px top.
- Typography:
  - Meta line 11.5px muted.
  - Paragraphs 15px, line-height ~1.5, `TEXT_SECONDARY`, inline code chips with `BG_CARD` background via `push_rich_segments`.
  - Activity rows 12.5px muted with 16px icon column.
- Required content order:
  1. `Scheduled · Morning bug digest · 9:00 AM`
  2. Bug triage paragraph
  3. `Linear · Triage new bugs · Issue created · ENG-482`
  4. `Worked for 48s`
  5. Pay button bug paragraph
  6. `Added and moved [Pay button ignores first tap on Safari] to In progress`
  7. `Started safari-pay-click`
  8. `Started webkit-repro-test`
  9. `Worked for 6m 12s`
  10. `Found it. PayButton ... 38 of 38 ...` paragraph
  11. `Worked for 1m 24s`
  12. Open PR / Pushed commit / Linked issue / Added note / Asked you rows
- All inline status pills and activity content must wrap without overflowing; bold/inline-code markers must be rendered, never shown as literal `**` or backticks.

### Orchestrate Mode
- Top-level shell is the Orca branch-first three-column workspace, styled only with LUMINA tokens and `--ui-font-scale`.
- Left: Project branches (visible Import project, search, project groups, primary/worktree branch cards with right-side Agent ProviderIcon stack, Shared memory/Settings footer). Collapses to 48px with one restore control.
- Center: Agent session tab strip + full-height active Topic thread (timeline and single composer; no inline title/actions header) or six-agent branch empty state. The top-right details button opens a 390px portaled popover with status, Thread ID, description, actions (New branch / Edit / Merge / Shared memory / Link), linked-worktree cards and the injected-memory note; it does not repeat the thread title or a large Agent badge. Clicking the same button, the popover close button, outside click or Escape dismisses it. The New chat `+` menu lists Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild; the old Subtopic action becomes a real New branch worktree action for Git projects.
- Right: persistent Shared memory layer (stats/filters/search/cards/Add memory/current-thread facts) with a compact active Agent ProviderIcon (10px); closes to a 48px Memory restore rail.
- `Tools` opens Start a run, Fleet, Worktrees, Review, Worker Chat, Terminal, Bots, Design Mode and Run Anywhere in the center `.orca-tools-view` with Back to Topic; the project/branch list and memory layer stay mounted.
- The old outer Sidebar, Center tab/footer, Detail panel and global Composer are unmounted in Orchestrate. Exactly one Topic composer may be visible and each `OrchestrateTopics` instance renders only its own panel.

#### Fleet surface (Tools → Fleet)

- The metrics, names and rows below describe a populated Fleet surface inside the Tools overlay; first entry with no user state must render the clean empty state and never inject these examples.
- Scrollable content; margin 18px horizontal / 14px top.
- Header:
  - Title 16px strong: `Fix expired session handling`
  - Meta: orange dot + `Lead running · 2 active · 1 needs you`
  - Right: `Pause all` and `⋯` buttons.
- Lead message: avatar + `Lumina Lead` + plan summary with inline `session.ts`.
- Plan card:
  - Fill `BG_PANEL_SOFT`, border `BORDER`, radius 10, padding 10.
  - Header `Plan` + `2 / 4 steps`.
  - 4 rows: Done (mint check), Active (orange dot + selected row), Todo (faint circle), owner chip, meta.
- Workers:
  - 3 cards when width ≥ 500px; otherwise vertical stack.
  - W1: `W1 Auth API`, RUNNING, `worktree/auth`, `+3 −1`, progress 64%, orange left accent.
  - W2: `W2 Tests`, QUEUED, `worktree/tests`, `waiting on W1`, empty progress.
  - W3: `W3 Review`, NEEDS YOU, `worktree/review`, `1 question`, progress 38%, orange-tinted card.
- Activity feed: Lead assigned, W1 started, W1 edited, W3 needs you pill, W2 queued.
- Recent changes card: session.ts W1 +6 −2, auth.controller.ts W1 +4 −1, auth.test.ts W2 +18 −0.

#### Advanced Tools surfaces (inside the center Overlay)

- Workspace toolbar (`.orch-toolbar`): active run picker, Run Anywhere host picker, `New worktree`, split controls (`Split right`, `Split down`, `Split into four`, `Reset split`), More menu. All anchored menus use `FloatingPopover` and portal to `document.body`.
- **Orchestrate Projects** (`AppSettings.orchestrate.projectRoots` / `selectedProjectRoot`): the old Projects sidebar is not rendered in Orca mode. `WorktreeCreateModal` owns the Project selector and `Add project` folder picker; the selected Topic `projectRoot` takes priority, then `selectedProjectRoot` / workspace root, and drives worktree `repoRoot`, runs, bots and Orchestrate terminal cwd.
- **Split Anything** (`.orca-tools-content .orch-split-grid`, `.orch-pane`): pane-local tab strip with close/add controls and drag-to-move/drag-to-edge split; single/columns/rows/quad modes, 6px divider, persisted `AppSettings.orchestrate.layout`. Surfaces: Fleet, Topics, Bots, Worktrees, Review, Design, Run Anywhere, Worker Chat, Terminal.
- **Fleet / Orchestrate Agents**: existing lead/plan/worker/activity/recent-changes layout inside a pane; worker cards are clickable and open Worker Chat; Pause all / Resume all calls `orchestrateSetPaused`; Add worker modal calls `orchestrateAddWorker` and starts a real worker in a new git worktree.
- **Orca Bots** (`.bots-workspace`): bot roster (`.bot-roster-row`) and detail (`.bot-detail-header`, `.bots-detail-scroll`); job source tabs (`Chat / GitHub / Linear / Slack / Schedule`), title/prompt intake, `Ask bot` calls `orchestrateBotAsk`; Inbox (`.bot-inbox-row`) shows per-item state, run link and retry; `SOUL.md` / `MEMORY.md` editors persist in `AppSettings.orchestrate.bots`; Launch & Schedule configures all six providers, model, provider-specific effort/permission, project, Run Anywhere host, schedule interval/prompt and `Run now`. Manual service-source intake must not be labeled as a native GitHub/Linear/Slack connection.
- **Parallel Worktrees** (`.worktrees-workspace`): main checkout card for the selected Orchestrate project plus managed worktree cards (`.worktree-card`) with branch, path, host, owner, `+/-`, changed-file count, and actions Open / Review / Terminal / Commit / Merge / PR / PR checks / Remove. Commit calls `orchestrateCommitWorktree` to stage all files, commit with a user message and optionally push `origin`. PR checks calls `orchestratePullRequestFeedback`; real `gh pr view` failures surface as errors and actionable failing checks/requested reviews are sent to the attached worker. Review opens that exact worktree. Remove opens a confirmation that uncommitted and untracked files will be discarded, then calls `orchestrateRemoveWorktree(force=true)`; active workers must be stopped or removed first. `WorktreeCreateModal` collects an existing Orchestrate Project or `Add project`, Run on, Name, Branch from, any of the six Agents and optional Initial task; creates a real `git worktree` (or remote SSH worktree) via `orchestrateCreateWorktree`.
- **Review AI Output** (`.review-workspace`): file list (`.review-files`) and diff (`.review-diff`), line/range selection via gutter `+` (Shift-click extends), draft note saved through `orchestrateReviewAddComment`, inline `.review-comment-card` with Sent chip, Resolve/Reopen and Delete; `Send to agent` batches unresolved notes via `orchestrateReviewSend`; `Open in Code` calls `orchestrateWorktreeDiff` target path.
- **Run Anywhere** (`.machines-workspace`): machine cards for Local / SSH / Cloud VM with online/offline state, remote repo/worktree roots, `Run here`, `Test connection`, Edit/Remove; add/edit host form for kind, name, host, user, port, remote repository path and optional worktree root. `orchestrateMachineCheck` confirms SSH connectivity; selecting a host persists `selectedMachineId`.
- **Design Mode** (`.design-workspace`): empty URL/HTML input and `Load preview` only, no prefilled URL, sample markup or Sample action; sandboxed iframe (`.design-frame`) with injected `lumina-design` picker script, hover/picker state bar, annotation tray (`.design-annotation`, note textarea, remove), selected element props/HTML inspector, Copy and Send to selected worker actions.
- **Worker Chat** (`.worker-chat-workspace`): selected worker header/status/actions, progress, provider-specific timeline, approvals and follow-up input. `Continue in Terminal` resumes a stopped/completed Codex/Claude session in the worker worktree PTY. Remove confirms, stops, removes the run/plan card and keeps the worktree. Fleet/Worktree linked files show basenames with ellipsis and full paths in `title`.
- **Terminal** (`.orchestrate-terminal-pane`): reuses the real xterm `TerminalView`; dropdowns choose existing PTY or a workspace/worktree cwd for a new terminal.
- **Orchestrate advanced detail** lives in the center Tools overlay and uses real `orchestrateSnapshot` data for Worker/Plan/Chats/Files with explicit empty states. The right column is the persistent Shared memory layer, not the old Detail panel; there is no sample Fleet fallback. The Topic composer shares `ModelEffortControl` and `PermissionControl` with Agent/Code instead of a mock model picker.

### Center Footer

- Height 24px; background `BG_STATUS`.
- Code: `Aurora · main`, `feature/auth-flow`; right `TypeScript`, `Spaces: 2`, `UTF-8`.
- Agent: `Maya's MacBook Pro`, `Scout · Home Chat`; right `Folder`.
- Orchestrate: not rendered (the center Topic workspace owns its composer/status; the right column is Shared memory).

## Right Detail Panel

### Header & Tabs

- Header 44px; background `#191919`; bottom border; left collapse button hides the Right Detail and collapses it to a 48px rail with the restore button still visible.
- The entire top bar across Sidebar, Center tabs, and Detail is a window drag region; interactive controls are excluded. Double-clicking empty header space toggles maximize.
- Tab height 29px; active tab background `BG_SELECTED`; numbers use orange circular badge.
- Code: **no tabs**; top bar shows the provider/conversation title, Conversation history, New conversation, and the collapse/restore button. Compile/run/debug buttons live in the Code filebar top bar.
- Agent: only `Changes`, `Terminal`.
- Orchestrate: no old Right Detail tabs; the right rail is the persistent Shared memory layer with MEMORY LAYER, compact active Agent ProviderIcon, stats, filters, cards, Add memory and current-thread facts.

### Content

Common order:

1. Crumb (`← Home/Fleet` + small avatar + context name)
2. Detail title (19px, wrap)
3. Status line (colored dot + status + muted meta)
4. Chip row (`auth.controller.ts`, `session.ts`, `12 tests`, etc.)
5. Divider
6. Chat tab row
7. `Done means` row (label 80px + wrapped text)
8. Optional stat chips / Diff card / Message card
9. Activity list
10. Reply area

Code-mode content is the shared VS Code Claude Code timeline: a conversation title, a user bubble with time, collapsible `Thinking` rows, `Bash` tool cards with `IN` / `OUT` code blocks, and changed-file cards with file glyph, status, real add/delete diff lines, and `Apply change` / `Compare` actions. A live Agent session renders its real items; before a thread is bound, the starter timeline keeps the panel useful. Empty live sessions show a concise start state. The bottom input card uses an accent border, file context chip, shared model/reasoning control, attach, and send.

Agent Changes matches the Codex review view:

- Top bar: `Branch`, green additions, red deletions, current branch `→` compare base (interactive branch picker), refresh, unified/split toggle, changed-files toggle, and More actions.
- Large diffs show `This diff is large, showing one file at a time` with previous/next changed-file buttons.
- Main pane: selected file header with borderless file glyph, full path, `+N −N`, copy path/open controls; scrollable unified diff with old/new line numbers, hunk dividers, and soft green/red line backgrounds. Split mode renders side-by-side old/new cells.
- Right pane: `Filter files...` input, collapsible `Changed files` heading, nested folder tree with per-file `+N −N` and status marks; selected row uses the accent outline. The divider between diff and tree is draggable (150–560px, preserving at least 220px for the diff). The tree becomes an overlay drawer below 390px component width.
- Data comes from Rust core `workspaceGitChanges`: `git diff <base>` (base defaults to upstream, else `origin/HEAD`/main/master/HEAD) plus untracked text files. Total additions/deletions must match the Codex view for the same workspace.
- Pending approvals remain actionable in a slim strip above the Changes view; Plan and command activity live in the chat stream.

Diff card:

- Header: `TS`, filename, right `+6 −2`.
- 5 monospace diff lines with green add / red delete backgrounds.

Message card:

- `BG_CARD`, 1px `BORDER`, radius 12, padding 10.
- Header: small avatar + name + right time.
- Body: rich paragraph with inline code.
- Quick buttons: primary (orange tint/border) or neutral.

Activity list:

- Each row uses a fixed-width time gutter so right-aligned times never leave the panel.
- Required row format: 15px icon column, rich text (bold/inline code allowed), optional subline, right-aligned time.

Reply area:

- Default height 88px, resizable 76–240px by top edge.
- Card fill `BG_CARD`, border `BORDER`, radius 12.
- Code: Claude Code-style multi-line input + current-file context chip + the shared model/custom-model/reasoning-effort control + attach/send, no `Replying to:` line.
- Orchestrate: no Right Reply / global composer; the only input is the active Topic composer in the center column.
- Agent: no Reply area (central Composer is used).

## Resize handle behavior
- In Orchestrate mode the two side columns are fixed-width Orca rails that collapse/restore to 48px; no drag handle is rendered around the project/branch list or Shared memory column. The Topic composer is the only visible chat input.

| Handle | Hit rect | Drag direction | Update formula | Limit behavior |
|---|---|---|---|---|
| Left Sidebar | 6px wide at sidebar right | horizontal | `left_width += delta.x` | clamp 180–760 and keep center/right minimum |
| Right Detail | 6px wide at detail left | horizontal | `right_width -= delta.x` | clamp 220–1100 and use effective sidebar width |
| Center Composer | 6px tall at composer top | vertical | `composer_height -= delta.y` | 76–560 and keep main height |
| Right Reply | 6px tall at reply top | vertical | `reply_height -= delta.y` | 76–420 and keep detail main height |
| Code Console / Debug | 12px flex-flow hit zone at dock top | vertical | `console_height -= delta.y` | 80–840 and keep ~90px editor visible via viewport clamp |
| Changes tree | 8px divider between diff and tree | horizontal | `--wc-tree-width -= delta.x` | 150–560, diff ≥220px |
| Debug columns | 8px splitters between 4 columns | horizontal | redistribute adjacent `debugWeights` | min 76px each |

Visual feedback:

- Normal: subtle 1px short grip line (`alpha(TEXT, 42)`).
- Hover/drag: 2px accent line along the boundary.
- Cursor: `ResizeHorizontal` for left/right column handles; `ResizeVertical` for horizontal handles.

## Icon system

- All Tauri icons live in `apps/desktop/src/components/Icons.tsx` and share a rounded 16px line style with consistent optical weight.
- File-type marks stay borderless colored glyphs (`TS`, `TSX`, `{}`, `M↓`, `RS`, `#`, `<>`, `PY`).
- Codex, Claude Code, Hermes, WorkBuddy, Antigravity and Grokbuild use six distinct marks rendered by `ProviderIcon`. Provider marks and their own visible output roles appear in the Agent workspace tab, project/chat sidebar, Bots, Workers, New Worktree, Composer, Code detail header, Reply model chip, Center Footer and Settings → Agents.
- Toolbar and menu controls use the same icon set; no text arrows or Unicode glyph placeholders for primary actions.

## Context menus and overlays

- The shared `ContextMenu` portals to `document.body`, measures after render, and clamps inside the viewport with a 16px margin.
- Root-level CSS variables provide theme, accent, interface font, `--ui-font-scale`, selection and brightness so portal content cannot inherit stale colors or fonts.
- Agent thread/project menus expose icons for Open, Rename, Pin, Copy path and Delete; menus must remain above Sidebar, Center and Detail stacking contexts and must not be clipped by scrolling ancestors.
- All anchored popovers (Brightness, Model/Effort, Runtime permission, Conversation history, TabBar actions) use `FloatingPopover` to portal to `document.body` with fixed positioning, viewport clamping and z-index 4500; `ContextMenu` uses 5000 and `.toast` 6000. They must stay clickable above Terminal/xterm and must not be absolutely positioned inside panel stacking contexts.
- Runtime permission selector renders in both Code Reply and Agent Composer with provider-specific options: Codex `Request approval` / `Approve for me` / `Full access`, Claude Code `Manual` / `Accept edits` / `Plan` / `Auto` / `Ultracode`. Selections persist in `AppSettings.agent.codexPermissionMode` / `claudePermissionMode` and flow through `agentSendMessage.permissionMode`.
- Initial Code/Agent chat renders a clean new-chat empty state with the active provider icon; hardcoded fallback/demo history is forbidden, and browser preview storage is keyed by thread id.
- All range sliders (Sidebar Brightness, Settings Brightness, Reasoning effort) set `--fill` on the input so the track progress and numeric label update continuously while dragging.

## Settings overlay

The Settings overlay has eight real pages: General, Appearance, Editor, Terminal, Agents, Plugins, Shortcuts, Advanced. Plugins separates Default (bundled `resource_dir/plugins`), Custom (installed into app-data `plugins`, with install-from-folder and remove), and Official (reserved for signed server downloads). Every control must be wired:

The overlay must not remove window-titlebar affordances: `rail-head` renders real close/minimize/maximize buttons, and both `rail-head` and `surface-top` are draggable across empty space. Interactive navigation, tabs, search, and buttons are excluded from drag handling.

| Page | Wired behavior |
|---|---|
| General | Workspace mode, display language (English / 简体中文), startup mode |
| Appearance | Theme tokens for the entire three-column shell, accent, density, UI font, IDE font size, UI scale, reduced motion, brightness |
| Editor | CodeMirror font family/size, IDE text size, line height, tab size, word wrap, ligatures, minimap, breadcrumbs, whitespace rendering, font smoothing, delayed/focus auto-save, trim trailing whitespace on save |
| Terminal | PTY shell/start directory, xterm font family/size, cursor shape/blink, scrollback |
| Agents | Six-provider switch and Codex/Claude runtime availability, Orca agent setup (live detection/version, enabled switch, executable command + file picker, config directory, Agent default model, launch arguments, environment variables), default model/context sharing, per-provider reasoning strength and permission profile, AgentConfig CRUD, global auto-approve |
| Shortcuts | Keyboard hint visibility and actual shortcut reference |
| Advanced | Reset layout, copy diagnostics, reset all settings, about |

No fake Models or Permissions pages: remove a control rather than persisting a value that no surface or backend request consumes.


## State model

```text
AppMode = Code | Agent | Orchestrate

LayoutState:
  left_width: f32 = 340
  right_width: f32 = 510
  projects_height: f32 = 40  # compatibility only; no Projects panel
  composer_height: f32 = 96
  reply_height: f32 = 88
  console_height: f32 = 190

Tauri App:
  mode: AppMode
  layout: LayoutSettings
  open_tabs: Vec<OpenTab>        # demo / real files
  active_tab_id: Option<String>
  brightness: f32                # 0.8–1.2, persisted by Rust core
  codex_permission_mode: String  # requestApproval | approveForMe | fullAccess
  claude_permission_mode: String # manual | acceptEdits | plan | auto | ultracode
  console_open: bool
  ai_input: String
  reply_input: String
  project_search: String

Legacy egui CodeIdeApp also keeps:
  selected_demo_file: String
  demo_docs: BTreeMap<String, DemoDoc>
```

## Interaction invariants

- Switching modes from Settings → General → Workspace mode updates the Code/Agent sidebar/center/detail or enters the dedicated Orca three-column Topic workspace; Ctrl+1/2/3 also switch modes.
- Left sidebar has no mode-switcher rows and no Projects panel.
- Agent provider switches through Settings → Agents and persists `AppSettings.agent.provider`; imported Agent projects persist in `AppSettings.agent.projectRoots` without switching modes. The Agent center chat follows the active provider's own renderer/style; future Agents must add their matching style.
- Runtime permissions for all six providers are selectable from Code and Agent, persisted independently in `AppSettings.agent.providerProfiles`, sent as `permissionMode`, and never shared across providers. Hermes/WorkBuddy/Antigravity/Grokbuild reuse the Codex conversation renderer only; sends execute through their own native CLI adapters and `{permission}` / environment adapters, not Codex app-server.
- Opening Code AI or Agent chat, switching provider, or starting a new conversation produces a clean new chat with the active provider icon and no stale history.
- Code/Agent left sidebar has one toggle; Right Detail has one collapse button and 48px restore rail. In Orchestrate, the left Topic rail has one header toggle and the right Memory column collapses via its header close button to a 48px Memory restore rail.
- Code top bar owns Run/debug controls only; right Detail has no Code Diff tabs. Initial/new/provider-switched Code chat shows a clean new-chat empty state with the active provider icon; the VS Code Claude Code timeline (tool cards, per-file diffs, Apply/Compare) appears only after a live/preview turn. The input card exposes shared model/effort controls and the provider permission selector.
- IDE text size / UI scale drive `--ui-font-scale` so all UI text and icons scale proportionally; code font size remains separate.
- In Code mode, file tree clicks open/tab files; clicking a tab activates it; clicking `×` closes it and activates its neighbor. Opening a folder replaces the workspace cleanly, clears stale tabs/document refs, reloads the tree, and opens files from the new project.
- Code/Agent sidebar footer gear opens Settings and sun opens Brightness; Orchestrate footer exposes Shared memory library + Settings.
- Switching mode must not lose the layout resize state.
- Agent Composer, Code Reply and the single active Orchestrate Topic composer remain focusable/editable; no hidden or duplicate Topic composer may be mounted. Left is a branch list, not a session list; top Agent tabs and right-side ProviderIcons keep the active agent visible.
- File tree clicks select/open files; `show_console_stage` command input remains functional.
- Code/Agent resize handles (sidebar, detail, composer, reply, console) update state and repaint; Orchestrate side columns are fixed-width collapsible Orca rails with no drag handles.
- At 1120×720, columns clamp and content scrolls; no horizontal overflow or overlapping regions.
