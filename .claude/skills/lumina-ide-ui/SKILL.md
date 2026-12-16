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
- **Acceptance captures**: current Tauri captures are `lumina-tauri-code.png`, `lumina-tauri-agent.png`, `lumina-tauri-orchestrate.png`; `lumina-rust-*.png` are legacy parity captures.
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
   - `apps/desktop/src/components/` — Sidebar, TabBar, CodeCanvas, CodeEditor, AgentView, OrchestrateView, DetailPanel, Composer, ReplyBox, ResizeHandle, Icons
   - `apps/desktop/src/styles/` — `tokens.css`, `shell.css`, `editor.css`, `views.css`
   - `apps/desktop/src/hooks/useResizableLayout.ts`, `apps/desktop/src/core/client.ts`
   - `crates/lumina-core/`, `crates/lumina-protocol/`, `apps/desktop/src-tauri/`
   - legacy parity: `src/app.rs`, `src/theme.rs`, `src/file_tree.rs`, `src/editor.rs`, `src/highlight.rs`, `src/terminal.rs`

If a reference image and a render function disagree, the image and approved rule win unless the user explicitly asks for a new direction.

## Product model

LUMINA is an AI-native desktop code IDE with three first-class work modes and resizable modules:

- **Code** — real code editing plus AI composer and contextual thread/diff detail.
- **Agent** — single-agent activity stream, task detail, and quick replies.
- **Orchestrate** — coordinator lead, parallel workers, worktree plan, activity, and worker detail.

The persistent shell concepts are:

- **Left Sidebar**: global search, mode switcher (`Agents`, `Fleet`, `Code`), mode-specific files/agents/fleet section, Projects, footer.
- **Center Workspace**: Code open-file tab strip (VS Code-style, closable), Agent/Orchestrate single workspace tab, active mode content + AI Composer + Center Footer.
- **Right Detail**: contextual thread/task/worker panel + resizable Reply box.
- **Resizable boundaries**: every main module edge can be dragged by the user.

Never solve a feature by adding a permanent sidebar, a center mode-tab strip, or a permanent bottom terminal stack.

## Layout contract

Reference canvas is 1600×960 logical pixels; application default is 1600×960 with minimum 1120×720.

```text
┌──────────────────── Left Sidebar ────────────────────┬──────────── Center Workspace ────────────┬──────────── Right Detail ────────────┐
│ traffic dots  Lumina                    panel toggle │ [TS auth.controller.ts ×] [TS session.ts ×] + │ [Thread 1] [Diff] [Files] [Activity] │
│ Search                                                │ ───────────────────────────────────────  │ crumb / title / status / chips       │
│ Agents / Fleet / Code                                 │ Code: filebar + editor + status          │ chat row / done means                │
│                                                       │ Agent/Fleet: single workspace tab        │ diff card / message card             │
│ Files / Agents / Fleet section                        │  Agent: activity stream                  │ activity list                        │
│                                                       │  Orchestrate: plan/workers/activity      │                                      │
│ Projects (resizable height)                           │ Console drawer (Code, resizable)         │                                      │
│ footer (gear + sun)                                   │ AI Composer (resizable)                  │ resizable Reply box                  │
└───────────────────────────────────────────────────────┴──────────────────────────────────────────┴──────────────────────────────────────┘
```

### Column widths and resizing

- Left Sidebar default 340, range 180–480.
- Right Detail default 510, range 220–720.
- Center fills remaining width with a minimum target of ~280.
- When the window narrows, clamp the side columns so they never overlap; content scrolls inside its panel.
- All bounds are computed in `computeEffectiveLayout(...)` / `useResizableLayout(...)` for Tauri and applied as CSS variables; legacy egui uses `OrcaLayout::compute(...)` from `LayoutState`.

### Resizable module edges

| Module | Edge | Field | Default | Range | Cursor |
|---|---|---|---|---|---|
| Left Sidebar | right | `left_width` | 340 | 180–480 | `ResizeHorizontal` |
| Right Detail | left | `right_width` | 510 | 220–720 | `ResizeHorizontal` |
| Projects | top | `projects_height` | 40 | 40–280 | `ResizeVertical` |
| Center Composer | top | `composer_height` | 96 | 76–300 | `ResizeVertical` |
| Right Reply | top | `reply_height` | 88 | 76–240 | `ResizeVertical` |
| Code Console | top | `console_height` | 190 | 80–420 | `ResizeVertical` |

Implementation rules:

- Tauri: use `ResizeHandle` + pointer events + the CSS variables from `useResizableLayout`; commit `LayoutSettings` to Rust core when dragging ends.
- Legacy egui: create hit areas in `show_orca_resize_handles` using `ui.interact(rect, id, Sense::drag())`.
- Clamp to the ranges above and never let columns overlap.
- Hover/drag sets the resize cursor and draws a 2px accent edge.
- Default handle hit area is 6px wide/tall; never hide the handle behind content.
- Do not hardcode panel sizes inside individual view components/functions.

## Shell source of truth

Current Tauri shell:

- `apps/desktop/src/App.tsx` composes the three columns: `Sidebar`, `center-column` (`TabBar` workspace tabs + mode panes + `Composer` + `CenterFooter`), and `detail-column` (`DetailPanel` + `ReplyBox`).
- Mode panes stay mounted and toggle via `.mode-pane.is-active` so the CodeMirror editor state survives Agent/Orchestrate round trips.
- `apps/desktop/src/components/Sidebar.tsx` owns navigation, file/agent/fleet sections, Projects, footer, and the Projects resize handle.
- `apps/desktop/src/components/DetailPanel.tsx` owns detail tabs and thread/diff/files/activity content.
- `apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx` own the real CodeMirror editor, file bar, status line, console drawer, and revisioned Rust document sync.

Legacy egui shell remains in `src/app.rs` (`AppMode`, `LayoutState`, `OrcaLayout::compute`, `show_orca_shell`, region renderers) as a visual parity reference.

## Component specifications

### Left Sidebar

- Header 48px: traffic light dots, `Lumina` wordmark, panel toggle icon.
- Search: dark rounded input with magnifier; bound to `project_search`.
- Nav row height 32px; the three mode rows are `Agents` (6), `Fleet` (3), `Code`; active mode row uses `BG_SELECTED`.
- `Code` section:
  - Header `Files` + workspace label + plus/more.
  - Demo tree must show all 18 rows without clipping.
  - Real tree opens actual files and expands directories lazily.
  - File type glyphs are borderless colored monospace (`TS`, `TSX`, `{}`, `M↓`).
- `Agent` section:
  - Scrollable bot list with avatars, status dots, subitems and timestamps.
- `Orchestrate` section:
  - Lead card with progress, W1/W2/W3 rows with state/worktree, `Add worker`, Linked files.
- `Projects`:
  - Default collapsed 40px header; drag top edge or click header to expand.
  - Expanded list shows project rows with branch metadata.
- Footer 48px: gear Settings button + sun Brightness settings popover (slider/presets, persisted via Rust core `AppSettings.brightness`), sound bars, context label.

### Center workspace tabs

- Height 44px; no center mode-switching tabs.
- Code: VS Code-style open file tabs, each with borderless file glyph, name, dirty dot, and close `×`; active tab has `#202020` background + 2px top accent. Clicking activates; closing selects neighbor. Right side keeps `+` (open file) and more menu.
- Agent: single non-closable `Agent` workspace tab. Fleet/Orchestrate: single non-closable `Orchestrate` workspace tab.
- Mode switching lives exclusively in the left sidebar (`Agents` / `Fleet` / `Code`).

### Code mode

- File bar 38px: file type glyph, filename, edited chip/text, path, `Code / Tests 12 / Preview`, Run button.
- Editor: reuse the real CodeMirror editor in `CodeCanvas.tsx` / `CodeEditor.tsx`; legacy egui uses `show_demo_editor` / `show_real_editor` / `show_code_editor`. Do not replace with a mock.
- Demo `auth.controller.ts` may show the inline guard chip at line 41 for visual consistency, but real files must stay editable.
- Console drawer is optional, only in Code mode, with its own resize handle.
- Editor status 26px: `Ln/Col`, spaces, language, encoding; right side test/main/changes/Console toggle.
- AI Composer: multiline `ai_input`, context chip, model label, mic, send orb.
- Center Footer 24px.

### Agent mode

- Scrollable activity stream.
- Meta line `Scheduled · Morning bug digest · 9:00 AM`.
- Narrative paragraphs with inline code chips and bold spans rendered by `orca_paragraph`.
- Activity rows with icon + wrapped content + pill chips.
- Compose rows `Worked for ...`.
- No literal `**` or backticks in text widgets; parse rich markers through `push_rich_segments`.
- Keep content readable and scrollable when zoomed or resized.

### Orchestrate mode

- Header: task title + status meta on left; Pause all + more on right.
- Lead message with avatar and inline code.
- Plan card with 4 rows: Done / Active / Todo, owner chip, meta.
- Worker cards: W1 Auth API (active +3 −1), W2 Tests (queued/waiting), W3 Review (needs you/1 question).
- On narrow widths stack worker cards vertically.
- Activity feed and Recent changes card.
- All text markers parsed, never shown literally.

### Right Detail

- Detail tabs: mode-specific 4 tabs, first tab active with orange count badge.
- Scrollable content stack:
  - Code: Thread / Diff / Activity.
  - Agent: Home / ticket title / task chips / Activity / Scout message card / quick reply.
  - Orchestrate: Worker / task title / worktree chips / diff / worker message / activity.
- Diff card uses soft green/red line backgrounds.
- Activity rows right-align time inside panel bounds with fixed `detail_activity` layout.
- Reply area at bottom: `Replying to:`, editable `reply_input`, plus/send controls; height resizable via top handle.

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

- `Ctrl+1/2/3` switches modes.
- `Ctrl+J` toggles Console.
- F5/F7 opens Console and starts real terminal command.
- All existing edit/open/save/close/zoom shortcuts continue to work.
- All sidebar mode rows, Code file tabs (open/activate/close), file tree rows, brightness controls, Composer/Reply inputs, and resize handles must be real interactions (Tauri: React/CodeMirror; legacy: egui).

## Implementation procedure

1. **Read references and inspect code** before editing.
2. **Map state and layout first**: update `useResizableLayout`/CSS variables or `LayoutState`/`OrcaLayout::compute`; never scatter hardcoded panel sizes.
3. **Paint flat surfaces and borders**; keep the 3-column hierarchy.
4. **Render mode-specific content** in `AgentView.tsx` / `OrchestrateView.tsx` / `CodeCanvas.tsx` (legacy: using `OrcaLayout` rects).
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
8. **Capture all three Tauri modes** via `node scripts/capture-tauri-screens.mjs` (or legacy `LUMINA_MODE` + `LUMINA_SCREENSHOT` for egui) and inspect the images with `view_image`.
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

- Tauri UI: `apps/desktop/src/App.tsx`, `components/`, `styles/`, `hooks/useResizableLayout.ts`, `core/client.ts`.
- Tauri host: `apps/desktop/src-tauri/src/lib.rs` (`bootstrap`, `core_request`, `window_control`, native dialogs, terminal event emission).
- Rust core: `crates/lumina-core/src/lib.rs` (workspace, revisioned documents/edits/save, PTY/process streaming, settings persistence).
- Protocol: `crates/lumina-protocol/src/lib.rs` → generated types in `apps/desktop/src/core/generated/`.
- Legacy egui parity: `src/app.rs` (shell/state/layout/views), `src/theme.rs` (tokens/fonts), `src/editor.rs`, `src/highlight.rs`, `src/file_tree.rs`, `src/terminal.rs`, `src/main.rs`.

## Completion checklist

- [ ] Reference and actual images inspected.
- [ ] Flat three-column Orca-style shell implemented, no old LUMINA floating glass.
- [ ] Sidebar footer gear opens Settings; sun opens Brightness settings persisted via Rust core.
- [ ] Left sidebar `Agents` / `Fleet` / `Code` switches all three regions; Code file tabs open/activate/close; Agent/Fleet show a single workspace tab.
- [ ] Code mode reuses the real code editor and remains editable.
- [ ] Agent stream renders bold/inline-code markers correctly without literal `**`/backticks.
- [ ] Orchestrate plan/workers/changes render correctly; worker stats are per-worker.
- [ ] Right detail activity times and reply controls stay inside panel bounds.
- [ ] All six module edges are draggable with cursor + accent highlight and clamp correctly.
- [ ] Narrow window 1120×720 remains usable without overlap.
- [ ] `cargo fmt --all -- --check`, `cargo check --workspace`, `cargo build --workspace`, `cargo test --workspace`, `npm --prefix apps/desktop run build` pass.
- [ ] `node scripts/verify-ui.mjs` and `node scripts/verify-tauri.mjs` pass.
- [ ] Fresh `lumina-tauri-code.png`, `lumina-tauri-agent.png`, `lumina-tauri-orchestrate.png` captured and compared.
- [ ] `.agents` and `.claude` rule/skill/reference mirrors have identical hashes.

