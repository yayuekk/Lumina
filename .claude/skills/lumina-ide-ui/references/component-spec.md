# LUMINA Agent IDE — Component Specification

> **Current implementation note (Tauri 2):** all measurements below are unchanged. The primary UI is `apps/desktop/src/` (React + TypeScript + CSS tokens). `OrcaLayout::compute` maps to `computeEffectiveLayout` / `useResizableLayout` + CSS variables; `show_code_editor` / `show_demo_editor` / `show_real_editor` map to `apps/desktop/src/components/CodeCanvas.tsx` + `CodeEditor.tsx` (CodeMirror 6). The legacy egui shell in `src/` remains as visual parity reference only.

Use this file when implementing, extending or reviewing individual regions. Values are for the 1600×960 reference; the minimum supported logical window is 1120×720. All sizes are logical pixels.

## Shell geometry

| Region | Default | Resizable range | Notes |
|---|---|---|---|
| Window | 1600×960 | min 1120×720 | full-bleed dark application, no outer glass frame |
| Left Sidebar | 340px wide | 180–480 | navigation + mode section + Projects + footer |
| Center Workspace | remaining width | minimum target ~280 | modes, editor/stream, composer, footer |
| Right Detail | 510px wide | 220–720 | tabs + content + reply |
| Left column handle | 6px hit zone | edge | horizontal drag |
| Right column handle | 6px hit zone | edge | horizontal drag |
| Projects | 40px high | 40–280 | starts collapsed, top-edge vertical drag |
| Center Composer band | 96px high | 76–300 | top-edge vertical drag |
| Right Reply area | 88px high | 76–240 | top-edge vertical drag |
| Code Console drawer | 190px high | 80–420 | optional, Code mode only, top-edge drag |

### Layout computation

Tauri: `computeEffectiveLayout(viewport, layout)` / `useResizableLayout` is the single source of truth and feeds CSS variables. Legacy egui: `OrcaLayout::compute(screen, state, mode, console_open)`. Both must compute:

- `sidebar`, `center`, `detail`
- `left_handle`, `right_handle`
- `side_header`, `search`, `nav`, `section`, `projects`, `projects_handle`, `footer`
- `tabbar`, `content`, `filebar`, `editor`, `editor_status`, `console`, `console_handle`
- `composer_band`, `composer_handle`, `center_footer`
- `detail_tabs`, `detail_main`, `reply`, `reply_handle`

Never recompute arbitrary fixed sizes inside region components. Tauri consumes the `--*-width/height` CSS variables produced by `useResizableLayout`; legacy egui uses the rects provided by `OrcaLayout`.

## Left Sidebar

### Header

- Height 48px.
- Three traffic dots: red `#FF5F57`, yellow `#FEBC2E`, green `#28C840`.
- Brand `Lumina` in 17px semibold `TEXT`.
- Right-aligned panel toggle icon.

### Search

- Height 36px; horizontal margin 14px.
- Background `BG_CARD`; 1px `BORDER`; radius 9px.
- Magnifier icon, `Search` hint, `⌘K`/`Ctrl K` keycap.
- Bound to `CodeIdeApp.project_search`.

### Navigation

- Inner horizontal padding 8px; 3 rows each 32px with 2px gaps.
- Items in order: `Agents` (count 6), `Fleet` (count 3), `Code`; no `Tasks` or `Automations`.
- Active row uses `BG_SELECTED`; hover uses `BG_HOVER`.
- Clicking `Agents` switches to Agent mode, `Fleet` to Orchestrate, `Code` to Code mode.

### Mode sections

#### Code — Files

- Header: `Files` + workspace (`Aurora / main`) + plus/more icons.
- Demo tree: 18 rows, row height fits the available section height; selected `auth.controller.ts` uses selected row background and `FLOW` marker.
- Real tree: actual directory tree with expansion and file open behavior.
- File-type marks are borderless colored monospace glyphs: `TS`, `TSX`, `{}`, `M↓`.

#### Agent — Agents

- Header: `Agents` + search/filter/plus icons.
- Scrollable list.
- Scout card: active selected row, avatar + status dot, `1 needs you`, right spinner/time; four indented sub-items (`Home Chat`, `safari-pay-click`, `webkit-repro-test`, `#eng · checkout on Safari?`).
- Additional bots: `CI Watch`, `Review buddy`, `Release notes`, `Standup`, `Docs helper` with avatars, subtitles and right meta.

#### Orchestrate — Fleet

- Header: `Fleet` + workspace + plus/more.
- Lead card: avatar, `Lumina Lead`, `Running`, task title, 50% progress bar.
- Rows: `W1 Auth API` (active, running), `W2 Tests` (queued), `W3 Review` (needs you).
- `+ Add worker` dashed row.
- `Linked files` list with `Flow 3`, files and owner chips W1/W2.

### Projects

- Default 40px header: chevron, `Projects`, tools icons.
- Clicking header or dragging top edge can expand it; expanded state shows project rows with branch metadata.
- Collapsed state must not push footer off-screen.

### Footer

- Height 48px; 1px top border.
- Left: gear Settings button and sun Brightness settings popover (slider 80–120%, Dim/Standard/Bright presets, persisted through Rust core `AppSettings.brightness`).
- Right: sound bars + context label (`Folder · main`, `Scout · Folder`, `Fleet · 3 worktrees`), separated — no overlap between bars and text.

## Center Workspace

### Workspace Tab Bar

- Height 44px; background `#181818`; 1px bottom border; no center mode-switching tabs.
- Code: VS Code-style open file tabs; each has borderless file glyph, name, dirty dot, and close `×`; active tab uses `#202020` background + 2px top accent. Clicking activates; closing selects the neighbor. Right side keeps `+` (open file) and more menu.
- Agent: single non-closable `Agent` tab. Fleet/Orchestrate: single non-closable `Orchestrate` tab.
- Mode switching lives exclusively in the left sidebar (`Agents` / `Fleet` / `Code`).

### Code Mode

- File bar: 38px high; background `#171717`; bottom border.
  - File glyph + filename + edited text + monospace path.
  - Right: segmented `Code | Tests 12 | Preview` + `Run` button.
- Editor:
  - Reuse the real CodeMirror editor in `CodeCanvas.tsx` / `CodeEditor.tsx` (legacy egui: `show_code_editor` / `show_demo_editor` / `show_real_editor`).
  - Background `BG_EDITOR`.
  - Demo `auth.controller.ts` can show amber active line + inline guard chip `Lumina · session expiry guard`.
  - Real files edit and save normally; cursor line/column updates.
- Console drawer:
  - Optional; opened by F5/F7, Console toggle, or Tests/Preview controls.
  - Top edge has vertical resize handle.
  - Uses existing `show_console_stage` with real terminal command input/output and history.
- Editor status line:
  - 26px high; `BG_STATUS`; top border.
  - Left: `Ln X, Col Y`, `Spaces: 2`, language, `UTF-8`.
  - Right: `✓ 12 / 12 tests`, `main`, `3 changes`, `Console ▸/▾`.
- AI Composer:
  - Resizable band height controlled by `LayoutState.composer_height`.
  - Card fill `BG_CARD`; border `BORDER`; radius 14; focus border `ACCENT_BORDER`.
  - Multiline `ai_input` with mode-specific hint.
  - Bottom row: plus icon, context chip, `Claude Opus 5.5 Med`, chevron, mic, send circle.
- Center Footer:
  - 24px high; `BG_STATUS`; left workspace/branch; right language/spacing/encoding.

### Agent Mode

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

### Center Footer

- Height 24px; background `BG_STATUS`.
- Code: `Aurora · main`, `feature/auth-flow`; right `TypeScript`, `Spaces: 2`, `UTF-8`.
- Agent: `Maya's MacBook Pro`, `Scout · Home Chat`; right `Folder`.
- Orchestrate: `Aurora · 3 worktrees`, `feature/auth-flow`; right `● 2 running`, `● 1 needs you`.

## Right Detail Panel

### Tabs

- Height 44px; background `#191919`; bottom border.
- Tab height 29px; active tab background `BG_SELECTED`; numbers use orange circular badge.
- Code: `Thread 1`, `Diff`, `Files`, `Activity`.
- Agent: `Home 1`, `Connectors`, `Chats`, `Files`.
- Orchestrate: `Worker 1`, `Plan 1`, `Chats`, `Files`.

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
- Top line: `Replying to:  <accent entity>`.
- Input: editable `reply_input` with mode-specific hint.
- Left plus icon, right send circle.

## Resize handle behavior

| Handle | Hit rect | Drag direction | Update formula | Limit behavior |
|---|---|---|---|---|
| Left Sidebar | 6px wide at sidebar right | horizontal | `left_width += delta.x` | clamp 180–480 and keep center/right minimum |
| Right Detail | 6px wide at detail left | horizontal | `right_width -= delta.x` | clamp 220–720 and use effective sidebar width |
| Projects | 6px tall at projects top | vertical | `projects_height -= delta.y` | 40–280 and max `h - 278 - 48 - 150` |
| Center Composer | 6px tall at composer top | vertical | `composer_height -= delta.y` | 76–300 and keep main height |
| Right Reply | 6px tall at reply top | vertical | `reply_height -= delta.y` | 76–240 and keep detail main height |
| Code Console | 6px tall at console top | vertical | `console_height -= delta.y` | 80–420 and keep editor ≥96 |

Visual feedback:

- Normal: subtle 1px short grip line (`alpha(TEXT, 42)`).
- Hover/drag: 2px accent line along the boundary.
- Cursor: `ResizeHorizontal` for left/right column handles; `ResizeVertical` for horizontal handles.

## State model

```text
AppMode = Code | Agent | Orchestrate

LayoutState:
  left_width: f32 = 340
  right_width: f32 = 510
  projects_height: f32 = 40
  composer_height: f32 = 96
  reply_height: f32 = 88
  console_height: f32 = 190

Tauri App:
  mode: AppMode
  layout: LayoutSettings
  open_tabs: Vec<OpenTab>        # demo / real files
  active_tab_id: Option<String>
  brightness: f32                # 0.8–1.2, persisted by Rust core
  console_open: bool
  ai_input: String
  reply_input: String
  project_search: String

Legacy egui CodeIdeApp also keeps:
  selected_demo_file: String
  demo_docs: BTreeMap<String, DemoDoc>
```

## Interaction invariants

- Switching modes updates the sidebar mode row, center workspace tab/content, detail content, and footer; there is no center mode-tab strip.
- Clicking `Agents` / `Fleet` / `Code` nav switches modes.
- In Code mode, file tree clicks open/tab files; clicking a tab activates it; clicking `×` closes it and activates its neighbor.
- Sidebar footer gear opens Settings; sun opens Brightness settings and persists `AppSettings.brightness`.
- Switching mode must not lose the layout resize state.
- Composer and Reply text inputs remain focusable/editable.
- File tree clicks select/open files; `show_console_stage` command input remains functional.
- Resize handles update state and repaint; no fixed layout constants are used instead of the state fields.
- At 1120×720, columns clamp and content scrolls; no horizontal overflow or overlapping regions.
