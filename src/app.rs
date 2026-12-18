//! LUMINA IDE shell — floating task-centric workspace built with egui/eframe.
//!
//! Layout: Command Bar / Task Flow + Project Files / Code Canvas + Stage + Dock / Lumina Thread.

#![allow(dead_code)]

use std::collections::{BTreeMap, hash_map::DefaultHasher};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use eframe::egui::{
    self, Align, Align2, Color32, CornerRadius, FontId, Key, Layout, Margin, Modifiers, Pos2, Rect,
    RichText, ScrollArea, Sense, Stroke, StrokeKind, TextStyle, Ui, UiBuilder,
};

use crate::editor::{Document, EditorState, hash_text, line_col_of, normalize_path};
use crate::file_tree::TreeNode;
use crate::highlight::{self, Language};
use crate::terminal::TerminalState;
use crate::theme::{self, Palette};

const DEFAULT_FONT: f32 = 14.0;
const MIN_FONT: f32 = 9.0;
const MAX_FONT: f32 = 30.0;

#[derive(Clone, Copy, PartialEq, Eq)]
enum StageMode {
    Debug,
    Git,
    Tests,
    Console,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TreeFilter {
    All,
    Changed,
    Flow,
}

#[derive(Clone, Copy)]
enum DemoKind {
    FolderOpen,
    FolderClosed,
    Ts,
    Tsx,
    Json,
    Md,
}

struct DemoRow {
    name: &'static str,
    depth: u8,
    kind: DemoKind,
    status: &'static str,
    flow: bool,
    changed: bool,
}

const DEMO_TREE: &[DemoRow] = &[
    DemoRow {
        name: "src",
        depth: 0,
        kind: DemoKind::FolderOpen,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "components",
        depth: 1,
        kind: DemoKind::FolderOpen,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "App.tsx",
        depth: 2,
        kind: DemoKind::Tsx,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "LoginScreen.tsx",
        depth: 2,
        kind: DemoKind::Tsx,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "Button.tsx",
        depth: 2,
        kind: DemoKind::Tsx,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "services",
        depth: 1,
        kind: DemoKind::FolderOpen,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "auth.controller.ts",
        depth: 2,
        kind: DemoKind::Ts,
        status: "FLOW",
        flow: true,
        changed: true,
    },
    DemoRow {
        name: "session.ts",
        depth: 2,
        kind: DemoKind::Ts,
        status: "M",
        flow: true,
        changed: true,
    },
    DemoRow {
        name: "api.client.ts",
        depth: 2,
        kind: DemoKind::Ts,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "hooks",
        depth: 1,
        kind: DemoKind::FolderClosed,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "lib",
        depth: 1,
        kind: DemoKind::FolderClosed,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "utils",
        depth: 1,
        kind: DemoKind::FolderClosed,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "tests",
        depth: 1,
        kind: DemoKind::FolderOpen,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "auth.test.ts",
        depth: 2,
        kind: DemoKind::Ts,
        status: "U",
        flow: true,
        changed: true,
    },
    DemoRow {
        name: "public",
        depth: 0,
        kind: DemoKind::FolderClosed,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "package.json",
        depth: 0,
        kind: DemoKind::Json,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "tsconfig.json",
        depth: 0,
        kind: DemoKind::Json,
        status: "",
        flow: false,
        changed: false,
    },
    DemoRow {
        name: "README.md",
        depth: 0,
        kind: DemoKind::Md,
        status: "",
        flow: false,
        changed: false,
    },
];

struct ShellRects {
    topbar: Rect,
    task: Rect,
    project: Rect,
    canvas: Rect,
    stage: Option<Rect>,
    dock: Rect,
    thread: Option<Rect>,
}

impl ShellRects {
    fn compute(screen: Rect, task_open: bool, stage_open: bool) -> Self {
        let w = screen.width();
        let compact = w < 1280.0;
        let margin = if compact { 12.0 } else { 18.0 };
        let gap = if compact { 10.0 } else { 14.0 };
        let top_h = if screen.height() < 760.0 { 54.0 } else { 60.0 };

        let topbar = Rect::from_min_size(
            egui::pos2(screen.left() + margin, screen.top() + margin),
            egui::vec2((w - 2.0 * margin).max(300.0), top_h),
        );

        let main = Rect::from_min_max(
            egui::pos2(screen.left() + margin, topbar.bottom() + gap),
            egui::pos2(screen.right() - margin, screen.bottom() - margin),
        );

        let show_thread = w >= 1220.0;
        let left_w = (w * 0.18).clamp(250.0, 318.0);
        let right_w = if show_thread {
            (w * 0.19).clamp(288.0, 360.0)
        } else {
            0.0
        };
        let center_w =
            (main.width() - left_w - right_w - gap * if show_thread { 2.0 } else { 1.0 })
                .max(320.0);

        let left = Rect::from_min_size(main.min, egui::vec2(left_w, main.height()));
        let center = Rect::from_min_size(
            egui::pos2(left.right() + gap, main.top()),
            egui::vec2(center_w, main.height()),
        );
        let thread = show_thread.then(|| {
            Rect::from_min_size(
                egui::pos2(center.right() + gap, main.top()),
                egui::vec2(right_w, main.height()),
            )
        });

        let task_h = if task_open {
            (main.height() * 0.43).clamp(282.0, 396.0)
        } else {
            52.0
        }
        .min((main.height() - 120.0).max(52.0));
        let task = Rect::from_min_size(left.min, egui::vec2(left.width(), task_h));
        let project = Rect::from_min_max(egui::pos2(left.left(), task.bottom() + 12.0), left.max);

        let dock_h = if main.height() < 650.0 { 60.0 } else { 66.0 };
        let stage_h = if stage_open {
            (main.height() * 0.29).clamp(214.0, 286.0)
        } else {
            0.0
        };
        let gaps = if stage_open { 2.0 } else { 1.0 };
        let canvas_h = (main.height() - dock_h - stage_h - gap * gaps).max(240.0);
        let canvas = Rect::from_min_size(center.min, egui::vec2(center.width(), canvas_h));
        let stage = stage_open.then(|| {
            Rect::from_min_size(
                egui::pos2(center.left(), canvas.bottom() + gap),
                egui::vec2(center.width(), stage_h),
            )
        });
        let dock_top = stage.map_or(canvas.bottom(), |r| r.bottom()) + gap;
        let dock = Rect::from_min_size(
            egui::pos2(center.left(), dock_top),
            egui::vec2(center.width(), dock_h.min(main.bottom() - dock_top)),
        );

        Self {
            topbar,
            task,
            project,
            canvas,
            stage,
            dock,
            thread,
        }
    }
}

struct DemoDoc {
    content: String,
    language: Language,
    galley_cache: Option<(u64, Arc<egui::Galley>)>,
    cursor_line: usize,
    cursor_col: usize,
    line_offset: usize,
    initial_hash: u64,
    dirty: bool,
    cursor_initialized: bool,
}

impl DemoDoc {
    fn from_name(name: &str) -> Self {
        let (code, first_line) = demo_file_code(name);
        let content = code.to_string();
        let initial_hash = hash_text(&content);
        let (cursor_line, cursor_col) = if name == "auth.controller.ts" {
            (14, 48)
        } else {
            (1, 1)
        };
        Self {
            content,
            language: Language::TypeScript,
            galley_cache: None,
            cursor_line,
            cursor_col,
            line_offset: first_line.saturating_sub(1),
            initial_hash,
            dirty: false,
            cursor_initialized: false,
        }
    }
}

pub struct CodeIdeApp {
    editor: EditorState,
    root: Option<PathBuf>,
    tree: Vec<TreeNode>,
    terminal: TerminalState,
    font_size: f32,
    palette: Palette,
    show_about: bool,
    task_open: bool,
    stage_open: bool,
    stage_mode: StageMode,
    tree_filter: TreeFilter,
    project_search: String,
    selected_demo_file: String,
    demo_docs: BTreeMap<String, DemoDoc>,
    ai_input: String,
    mode: AppMode,
    layout: LayoutState,
    console_open: bool,
    reply_input: String,
    screenshot_path: Option<PathBuf>,
    screenshot_frames: u32,
    screenshot_requested: bool,
}

impl CodeIdeApp {
    pub fn new(cc: &eframe::CreationContext<'_>, initial: Option<PathBuf>) -> Self {
        theme::install_fonts(&cc.egui_ctx);
        theme::apply_theme(&cc.egui_ctx, DEFAULT_FONT);

        let mut app = Self {
            editor: EditorState::new(),
            root: None,
            tree: Vec::new(),
            terminal: TerminalState::default(),
            font_size: DEFAULT_FONT,
            palette: theme::dark_palette(),
            show_about: false,
            task_open: true,
            stage_open: true,
            stage_mode: StageMode::Debug,
            tree_filter: TreeFilter::All,
            project_search: String::new(),
            selected_demo_file: "auth.controller.ts".to_owned(),
            demo_docs: BTreeMap::new(),
            ai_input: String::new(),
            mode: AppMode::Code,
            layout: LayoutState::default(),
            console_open: false,
            reply_input: String::new(),
            screenshot_path: None,
            screenshot_frames: 4,
            screenshot_requested: false,
        };

        if let Ok(stage) = std::env::var("LUMINA_STAGE") {
            app.stage_mode = match stage.to_ascii_lowercase().as_str() {
                "git" => StageMode::Git,
                "tests" => StageMode::Tests,
                "console" => StageMode::Console,
                _ => StageMode::Debug,
            };
            app.stage_open = true;
        }
        if app.stage_mode == StageMode::Console {
            app.console_open = true;
        }

        if let Ok(mode) = std::env::var("LUMINA_MODE") {
            app.mode = match mode.to_ascii_lowercase().as_str() {
                "agent" => AppMode::Agent,
                "orchestrate" => AppMode::Orchestrate,
                _ => AppMode::Code,
            };
        }
        if let Ok(path) = std::env::var("LUMINA_SCREENSHOT") {
            if !path.trim().is_empty() {
                app.screenshot_path = Some(PathBuf::from(path));
            }
        }

        app.ensure_demo_doc("auth.controller.ts");

        if let Some(path) = initial {
            if path.is_dir() {
                app.open_folder(path);
            } else {
                app.open_file(path);
            }
        }
        app
    }

    fn demo_mode(&self) -> bool {
        self.root.is_none() && self.editor.tabs.is_empty()
    }

    fn ensure_demo_doc(&mut self, name: &str) {
        if !self.demo_docs.contains_key(name) {
            self.demo_docs
                .insert(name.to_owned(), DemoDoc::from_name(name));
        }
    }

    // ---------------------------------------------------------------- actions

    fn open_folder(&mut self, dir: PathBuf) {
        let dir = normalize_path(&dir);
        if !dir.is_dir() {
            self.log_error(&format!("不是有效的文件夹: {}", dir.display()));
            return;
        }
        self.tree = TreeNode::load_dir(&dir);
        self.root = Some(dir);
        self.tree_filter = TreeFilter::All;
        self.project_search.clear();
    }

    fn open_file(&mut self, path: PathBuf) {
        if let Err(e) = self.editor.open_path(&path) {
            self.log_error(&e);
        }
    }

    fn action_open_file(&mut self) {
        if let Some(path) = rfd::FileDialog::new().pick_file() {
            self.open_file(path);
        }
    }

    fn action_open_folder(&mut self) {
        if let Some(dir) = rfd::FileDialog::new().pick_folder() {
            self.open_folder(dir);
        }
    }

    fn action_save(&mut self) {
        match self.editor.save_active() {
            Ok(Some(_)) => {}
            Ok(None) => self.action_save_as(),
            Err(e) => self.log_error(&e),
        }
    }

    fn action_save_as(&mut self) {
        let Some(doc) = self.editor.active_doc() else {
            return;
        };
        let mut dialog = rfd::FileDialog::new().set_file_name(&doc.name);
        if let Some(dir) = doc.path.as_ref().and_then(|p| p.parent()) {
            dialog = dialog.set_directory(dir);
        }
        if let Some(path) = dialog.save_file() {
            if let Err(e) = self.editor.save_active_as(&path) {
                self.log_error(&e);
            }
        }
    }

    fn action_close_active_tab(&mut self) {
        if !self.editor.tabs.is_empty() {
            self.editor.close_tab(self.editor.active);
        }
    }

    fn action_build(&mut self) {
        self.run_in_terminal("cargo build");
    }

    fn action_run(&mut self) {
        self.run_in_terminal("cargo run");
    }

    fn run_in_terminal(&mut self, cmd: &str) {
        self.stage_open = true;
        self.stage_mode = StageMode::Console;
        self.console_open = true;
        let cwd = self.workspace_dir();
        self.terminal.run(cwd.as_deref(), cmd);
    }

    fn workspace_dir(&self) -> Option<PathBuf> {
        self.root
            .clone()
            .or_else(|| {
                self.editor
                    .active_doc()
                    .and_then(|d| d.path.as_ref())
                    .and_then(|p| p.parent().map(Path::to_path_buf))
            })
            .or_else(|| std::env::current_dir().ok())
    }

    fn log_error(&mut self, msg: &str) {
        self.stage_open = true;
        self.stage_mode = StageMode::Console;
        self.console_open = true;
        self.terminal.push_line(&format!("[错误] {msg}"));
    }

    fn zoom_font(&mut self, delta: f32, ctx: &egui::Context) {
        self.set_font_size(self.font_size + delta, ctx);
    }

    fn set_font_size(&mut self, size: f32, ctx: &egui::Context) {
        self.font_size = size.clamp(MIN_FONT, MAX_FONT);
        ctx.all_styles_mut(|style| {
            style
                .text_styles
                .insert(TextStyle::Monospace, theme::editor_font(self.font_size));
        });
    }

    // ---------------------------------------------------------------- shortcuts

    fn handle_shortcuts(&mut self, ctx: &egui::Context) {
        let cmd = Modifiers::COMMAND;
        let cmd_shift = Modifiers::COMMAND | Modifiers::SHIFT;

        if ctx.input_mut(|i| i.consume_key(cmd_shift, Key::S)) {
            self.action_save_as();
        }
        if ctx.input_mut(|i| i.consume_key(cmd_shift, Key::O)) {
            self.action_open_folder();
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::N)) {
            self.editor.new_file();
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::O)) {
            self.action_open_file();
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::S)) {
            self.action_save();
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::W)) {
            self.action_close_active_tab();
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::P)) {
            self.action_open_file();
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::K)) {
            self.action_open_file();
        }
        if ctx.input_mut(|i| i.consume_key(Modifiers::NONE, Key::F7)) {
            self.action_build();
        }
        if ctx.input_mut(|i| i.consume_key(Modifiers::NONE, Key::F5)) {
            self.action_run();
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::Equals) || i.consume_key(cmd, Key::Plus)) {
            self.zoom_font(1.0, ctx);
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::Minus)) {
            self.zoom_font(-1.0, ctx);
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::Num0)) {
            self.set_font_size(DEFAULT_FONT, ctx);
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::Num1)) {
            self.mode = AppMode::Code;
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::Num2)) {
            self.mode = AppMode::Agent;
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::Num3)) {
            self.mode = AppMode::Orchestrate;
        }
        if ctx.input_mut(|i| i.consume_key(cmd, Key::J)) {
            self.console_open = !self.console_open;
        }
    }

    // ---------------------------------------------------------------- top bar

    fn show_topbar(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        paint_panel(&p, rect, 20, theme::BG_PANEL, theme::BORDER);

        let cy = rect.center().y;
        let left = rect.left();
        let right = rect.right();

        // Traffic dots.
        for (i, color) in [
            Color32::from_rgb(0xff, 0x62, 0x5a),
            Color32::from_rgb(0xff, 0xc0, 0x44),
            Color32::from_rgb(0x30, 0xc9, 0x56),
        ]
        .into_iter()
        .enumerate()
        {
            p.circle_filled(egui::pos2(left + 22.0 + i as f32 * 13.0, cy), 4.3, color);
        }

        // Brand orb + name.
        let orb = Rect::from_min_size(egui::pos2(left + 64.0, cy - 14.0), egui::vec2(28.0, 28.0));
        paint_card(&p, orb, 9, theme::ACCENT, theme::ACCENT_BORDER);
        let oc = orb.center();
        p.line_segment(
            [
                egui::pos2(oc.x - 3.0, oc.y - 6.0),
                egui::pos2(oc.x - 3.0, oc.y + 5.0),
            ],
            Stroke::new(1.8, Color32::WHITE),
        );
        p.line_segment(
            [
                egui::pos2(oc.x - 3.5, oc.y + 5.0),
                egui::pos2(oc.x + 5.0, oc.y + 5.0),
            ],
            Stroke::new(1.8, Color32::WHITE),
        );
        p.circle_filled(egui::pos2(oc.x + 5.0, oc.y - 5.0), 1.7, Color32::WHITE);
        p.text(
            egui::pos2(left + 100.0, cy),
            Align2::LEFT_CENTER,
            "LUMINA",
            FontId::proportional(11.2),
            theme::TEXT,
        );

        // Workspace pill.
        let ws_rect =
            Rect::from_min_size(egui::pos2(left + 166.0, cy - 17.0), egui::vec2(120.0, 34.0));
        let ws_resp = ui.interact(ws_rect, ui.scope_id().with("top_workspace"), Sense::click());
        paint_card(
            &p,
            ws_rect,
            11,
            if ws_resp.hovered() {
                alpha(Color32::WHITE, 16)
            } else {
                alpha(Color32::WHITE, 8)
            },
            alpha(Color32::WHITE, 14),
        );
        let ws_icon = Rect::from_min_size(
            egui::pos2(ws_rect.left() + 6.0, ws_rect.top() + 6.0),
            egui::vec2(22.0, 22.0),
        );
        paint_card(&p, ws_icon, 7, theme::ACCENT_SOFT, theme::ACCENT_BORDER);
        p.text(
            ws_icon.center(),
            Align2::CENTER_CENTER,
            "A",
            FontId::proportional(11.0),
            theme::ACCENT_LIGHT,
        );
        p.text(
            egui::pos2(ws_rect.left() + 35.0, cy - 1.0),
            Align2::LEFT_CENTER,
            "Aurora",
            FontId::proportional(10.3),
            theme::TEXT,
        );
        p.text(
            egui::pos2(ws_rect.left() + 47.0, cy + 13.0),
            Align2::CENTER_CENTER,
            "PRO",
            FontId::proportional(6.5),
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(ws_rect.right() - 12.0, cy),
            Align2::CENTER_CENTER,
            "▾",
            FontId::proportional(9.0),
            theme::TEXT_MUTED,
        );

        // Command orb.
        let orb_w = if rect.width() < 1200.0 { 440.0 } else { 560.0 };
        let cmd_rect =
            Rect::from_center_size(egui::pos2(rect.center().x, cy), egui::vec2(orb_w, 40.0));
        let cmd_resp = ui.interact(cmd_rect, ui.scope_id().with("top_command"), Sense::click());
        paint_card(
            &p,
            cmd_rect,
            14,
            if cmd_resp.hovered() {
                alpha(Color32::WHITE, 18)
            } else {
                alpha(Color32::WHITE, 12)
            },
            theme::ACCENT_BORDER,
        );
        p.line_segment(
            [
                egui::pos2(cmd_rect.left() + 48.0, cmd_rect.bottom() - 1.0),
                egui::pos2(cmd_rect.right() - 48.0, cmd_rect.bottom() - 1.0),
            ],
            Stroke::new(1.0, alpha(theme::ACCENT_LIGHT, 105)),
        );
        let glyph = Rect::from_min_size(
            egui::pos2(cmd_rect.left() + 9.0, cmd_rect.top() + 8.0),
            egui::vec2(24.0, 24.0),
        );
        paint_card(&p, glyph, 8, theme::ACCENT_SOFT, theme::ACCENT_BORDER);
        paint_sparkle(&p, glyph.center(), 6.0, theme::ACCENT_LIGHT);

        let key_text = shortcut("K");
        let key_w = if cfg!(target_os = "macos") {
            34.0
        } else {
            48.0
        };
        let key_rect = Rect::from_min_size(
            egui::pos2(cmd_rect.right() - key_w - 9.0, cy - 11.0),
            egui::vec2(key_w, 22.0),
        );
        paint_keycap(&p, key_rect, &key_text);

        let text_x = cmd_rect.left() + 42.0;
        let g1 = p.layout_no_wrap(
            "Jump to a file,".to_owned(),
            FontId::proportional(11.2),
            theme::TEXT,
        );
        let g2 = p.layout_no_wrap(
            "  ask Lumina, or run a command…".to_owned(),
            FontId::proportional(11.2),
            theme::TEXT_MUTED,
        );
        let text_y = cy - g1.size().y * 0.5;
        let w1 = g1.size().x;
        p.galley(egui::pos2(text_x, text_y), g1, theme::TEXT);
        p.galley(egui::pos2(text_x + w1, text_y), g2, theme::TEXT_MUTED);

        // Right cluster.
        let bell = Rect::from_min_size(egui::pos2(right - 40.0, cy - 15.0), egui::vec2(30.0, 30.0));
        let bell_resp = ui.interact(bell, ui.scope_id().with("top_bell"), Sense::click());
        paint_card(
            &p,
            bell,
            10,
            alpha(Color32::WHITE, if bell_resp.hovered() { 18 } else { 8 }),
            alpha(Color32::WHITE, 16),
        );
        let bc = bell.center();
        p.rect_stroke(
            Rect::from_center_size(egui::pos2(bc.x, bc.y - 1.0), egui::vec2(10.0, 12.0)),
            5,
            Stroke::new(1.3, theme::TEXT_MUTED),
            StrokeKind::Inside,
        );
        p.line_segment(
            [
                egui::pos2(bc.x - 4.0, bc.y + 7.5),
                egui::pos2(bc.x + 4.0, bc.y + 7.5),
            ],
            Stroke::new(1.3, theme::TEXT_MUTED),
        );
        p.circle_filled(egui::pos2(bc.x, bc.y + 9.2), 1.3, theme::TEXT_MUTED);

        let avatar_front = Rect::from_min_size(
            egui::pos2(bell.left() - 10.0 - 26.0, cy - 13.0),
            egui::vec2(26.0, 26.0),
        );
        let avatar_back = avatar_front.translate(egui::vec2(-19.0, 0.0));
        paint_card(
            &p,
            avatar_back,
            9,
            Color32::from_rgb(86, 70, 222),
            Color32::from_rgb(112, 96, 246),
        );
        p.text(
            avatar_back.center(),
            Align2::CENTER_CENTER,
            "LM",
            FontId::proportional(7.2),
            Color32::WHITE,
        );
        paint_card(
            &p,
            avatar_front,
            9,
            Color32::from_rgb(36, 141, 129),
            Color32::from_rgb(75, 198, 172),
        );
        p.text(
            avatar_front.center(),
            Align2::CENTER_CENTER,
            "AY",
            FontId::proportional(7.2),
            Color32::WHITE,
        );

        let score_rect = Rect::from_min_size(
            egui::pos2(avatar_back.left() - 8.0 - 66.0, cy - 15.0),
            egui::vec2(66.0, 30.0),
        );
        let score_resp = ui.interact(score_rect, ui.scope_id().with("top_score"), Sense::click());
        paint_card(
            &p,
            score_rect,
            10,
            alpha(Color32::WHITE, if score_resp.hovered() { 15 } else { 8 }),
            alpha(Color32::WHITE, 15),
        );
        p.text(
            egui::pos2(score_rect.left() + 8.0, cy),
            Align2::LEFT_CENTER,
            "✓",
            FontId::proportional(10.0),
            theme::MINT,
        );
        p.text(
            egui::pos2(score_rect.left() + 23.0, cy),
            Align2::LEFT_CENTER,
            "12 / 12",
            FontId::proportional(9.4),
            theme::TEXT,
        );

        let show_signal = rect.width() >= 1180.0;
        if show_signal {
            let signal_rect = Rect::from_min_size(
                egui::pos2(score_rect.left() - 8.0 - 98.0, cy - 15.0),
                egui::vec2(98.0, 30.0),
            );
            paint_card(
                &p,
                signal_rect,
                10,
                alpha(Color32::WHITE, 8),
                alpha(Color32::WHITE, 15),
            );
            p.circle_filled(egui::pos2(signal_rect.left() + 13.0, cy), 3.0, theme::MINT);
            p.text(
                egui::pos2(signal_rect.left() + 22.0, cy),
                Align2::LEFT_CENTER,
                "Agent online",
                FontId::proportional(9.0),
                theme::TEXT_SECONDARY,
            );
        }

        if ws_resp.clicked() {
            self.action_open_folder();
        }
        if cmd_resp.clicked() {
            self.action_open_file();
        }
        if score_resp.clicked() {
            self.stage_open = true;
            self.stage_mode = StageMode::Tests;
        }
    }

    // ---------------------------------------------------------------- left column

    fn show_task_panel(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        paint_panel(&p, rect, 24, theme::BG_PANEL, theme::BORDER);

        let x = rect.left();
        let y = rect.top();
        let mut toggle_task = false;

        p.text(
            egui::pos2(x + 15.0, y + 10.0),
            Align2::LEFT_TOP,
            "WORKSPACE",
            FontId::proportional(7.8),
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(x + 15.0, y + 22.0),
            Align2::LEFT_TOP,
            "Aurora",
            FontId::proportional(17.0),
            theme::TEXT,
        );
        p.text(
            egui::pos2(x + 82.0, y + 27.0),
            Align2::LEFT_TOP,
            "Web",
            FontId::proportional(10.0),
            theme::TEXT_MUTED,
        );

        let fold = Rect::from_min_size(
            egui::pos2(rect.right() - 38.0, y + 12.0),
            egui::vec2(26.0, 26.0),
        );
        let fold_resp = ui.interact(fold, ui.scope_id().with("task_fold"), Sense::click());
        paint_card(
            &p,
            fold,
            9,
            alpha(Color32::WHITE, if fold_resp.hovered() { 17 } else { 8 }),
            alpha(Color32::WHITE, 15),
        );
        p.text(
            fold.center(),
            Align2::CENTER_CENTER,
            if self.task_open { "▴" } else { "▾" },
            FontId::proportional(11.0),
            theme::TEXT_SECONDARY,
        );
        if fold_resp.clicked() {
            toggle_task = true;
        }

        if !self.task_open {
            let chip = Rect::from_min_size(egui::pos2(x + 138.0, y + 21.0), egui::vec2(88.0, 21.0));
            paint_chip(
                &p,
                chip,
                theme::ACCENT_SOFT,
                theme::ACCENT_BORDER,
                "FLOW · 3 files",
                theme::ACCENT_LIGHT,
                7.8,
                false,
            );
            if fold_resp.clicked()
                || ui
                    .interact(
                        rect,
                        ui.scope_id().with("task_header_click"),
                        Sense::click(),
                    )
                    .clicked()
            {
                toggle_task = true;
            }
            if toggle_task {
                self.task_open = !self.task_open;
            }
            return;
        }

        // Focus card.
        let focus = Rect::from_min_size(
            egui::pos2(x + 12.0, y + 56.0),
            egui::vec2(rect.width() - 24.0, 92.0),
        );
        paint_card(
            &p,
            focus,
            18,
            Color32::from_rgb(28, 30, 59),
            theme::ACCENT_BORDER,
        );
        p.rect_filled(
            Rect::from_min_size(
                focus.min + egui::vec2(1.0, 1.0),
                egui::vec2(focus.width() - 2.0, 26.0),
            ),
            CornerRadius {
                nw: 17,
                ne: 17,
                sw: 0,
                se: 0,
            },
            alpha(theme::ACCENT, 22),
        );
        p.text(
            egui::pos2(focus.left() + 12.0, focus.top() + 10.0),
            Align2::LEFT_TOP,
            "FOCUS",
            FontId::proportional(7.5),
            theme::ACCENT_LIGHT,
        );
        let state_pill = Rect::from_min_size(
            egui::pos2(focus.right() - 78.0, focus.top() + 8.0),
            egui::vec2(66.0, 19.0),
        );
        paint_chip(
            &p,
            state_pill,
            alpha(theme::ACCENT, 38),
            theme::ACCENT_BORDER,
            "IN PROGRESS",
            theme::ACCENT_LIGHT,
            6.3,
            false,
        );
        p.text(
            egui::pos2(focus.left() + 12.0, focus.top() + 31.0),
            Align2::LEFT_TOP,
            "Secure the session flow",
            FontId::proportional(14.2),
            theme::TEXT,
        );
        p.text(
            egui::pos2(focus.left() + 12.0, focus.top() + 51.0),
            Align2::LEFT_TOP,
            "3 linked files · 12 tests · feature/auth-flow",
            FontId::proportional(8.4),
            theme::TEXT_MUTED,
        );
        let bar_y = focus.bottom() - 15.0;
        let bar_gap = 5.0;
        let bar_w = (focus.width() - 24.0 - 2.0 * bar_gap) / 3.0;
        for i in 0..3 {
            let r = Rect::from_min_size(
                egui::pos2(focus.left() + 12.0 + i as f32 * (bar_w + bar_gap), bar_y),
                egui::vec2(bar_w, 4.0),
            );
            paint_card(
                &p,
                r,
                3,
                if i < 2 {
                    theme::ACCENT
                } else {
                    alpha(Color32::WHITE, 20)
                },
                Color32::TRANSPARENT,
            );
        }

        // Linked files.
        let section_y = focus.bottom() + 6.0;
        p.text(
            egui::pos2(x + 15.0, section_y),
            Align2::LEFT_TOP,
            "LINKED FILES",
            FontId::proportional(7.8),
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(rect.right() - 15.0, section_y),
            Align2::RIGHT_TOP,
            "in this task",
            FontId::proportional(7.6),
            theme::TEXT_FAINT,
        );

        let links = [
            (
                "auth.controller.ts",
                "controller · editing now",
                "LIVE",
                0u8,
            ),
            ("session.ts", "service · expiresAt", "+6 −2", 1u8),
            ("auth.test.ts", "tests · regression", "NEW", 2u8),
        ];
        let rows_y = section_y + 20.0;
        for (i, (name, meta, badge, kind)) in links.into_iter().enumerate() {
            let rr = Rect::from_min_size(
                egui::pos2(x + 12.0, rows_y + i as f32 * 37.0),
                egui::vec2(rect.width() - 24.0, 32.0),
            );
            let resp = ui.interact(rr, ui.scope_id().with(("task_link", i)), Sense::click());
            let selected = self.selected_demo_file == name;
            let fill = if selected {
                Color32::from_rgb(29, 30, 59)
            } else if resp.hovered() {
                alpha(Color32::WHITE, 14)
            } else {
                alpha(Color32::WHITE, 7)
            };
            let stroke = if selected {
                theme::ACCENT_BORDER
            } else {
                alpha(Color32::WHITE, 13)
            };
            paint_card(&p, rr, 11, fill, stroke);
            paint_file_tile(
                &p,
                Rect::from_min_size(rr.min + egui::vec2(7.0, 5.0), egui::vec2(22.0, 22.0)),
                "TS",
                theme::BLUE,
            );
            p.text(
                egui::pos2(rr.left() + 36.0, rr.top() + 5.0),
                Align2::LEFT_TOP,
                name,
                FontId::proportional(9.4),
                if selected {
                    theme::TEXT
                } else {
                    theme::TEXT_SECONDARY
                },
            );
            p.text(
                egui::pos2(rr.left() + 36.0, rr.top() + 18.0),
                Align2::LEFT_TOP,
                meta,
                FontId::proportional(7.5),
                theme::TEXT_MUTED,
            );
            let badge_w = match kind {
                0 => 31.0,
                1 => 34.0,
                _ => 27.0,
            };
            let badge_rect = Rect::from_min_size(
                egui::pos2(rr.right() - badge_w - 7.0, rr.top() + 7.0),
                egui::vec2(badge_w, 18.0),
            );
            let (bfill, bstroke, bcolor) = match kind {
                0 => (
                    theme::ACCENT_SOFT,
                    theme::ACCENT_BORDER,
                    theme::ACCENT_LIGHT,
                ),
                1 => (theme::MINT_SOFT, alpha(theme::MINT, 36), theme::MINT),
                _ => (theme::AMBER_SOFT, alpha(theme::AMBER, 36), theme::AMBER),
            };
            paint_chip(&p, badge_rect, bfill, bstroke, badge, bcolor, 7.2, true);
            if resp.clicked() && self.demo_mode() {
                self.selected_demo_file = name.to_owned();
                self.ensure_demo_doc(name);
            }
        }

        // Pulse strip anchored at bottom.
        let pulse = Rect::from_min_size(
            egui::pos2(x + 12.0, rect.bottom() - 50.0),
            egui::vec2(rect.width() - 24.0, 38.0),
        );
        paint_card(
            &p,
            pulse,
            13,
            alpha(Color32::WHITE, 7),
            alpha(Color32::WHITE, 13),
        );
        let cols = [
            ("12", "tests", theme::MINT),
            ("3", "changed", theme::TEXT),
            ("0", "issues", theme::TEXT),
        ];
        for (i, (num, label, color)) in cols.into_iter().enumerate() {
            let cx = pulse.left() + pulse.width() * (i as f32 + 0.5) / 3.0;
            if i > 0 {
                let lx = pulse.left() + pulse.width() * i as f32 / 3.0;
                p.line_segment(
                    [
                        egui::pos2(lx, pulse.top() + 7.0),
                        egui::pos2(lx, pulse.bottom() - 7.0),
                    ],
                    Stroke::new(1.0, alpha(Color32::WHITE, 15)),
                );
            }
            let g = p.layout_no_wrap(num.to_owned(), FontId::proportional(14.2), color);
            let nw = g.size().x;
            p.galley(
                egui::pos2(cx - nw * 0.5 - 8.0, pulse.center().y - g.size().y * 0.5),
                g,
                color,
            );
            p.text(
                egui::pos2(cx - nw * 0.5 + 3.0, pulse.center().y + 1.0),
                Align2::LEFT_CENTER,
                label,
                FontId::proportional(7.7),
                theme::TEXT_MUTED,
            );
        }

        if toggle_task {
            self.task_open = !self.task_open;
        }
    }

    fn show_project_panel(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        paint_panel(&p, rect, 24, theme::BG_PANEL, theme::BORDER);

        let x = rect.left();
        let y = rect.top();
        let demo = self.demo_mode();
        let folder_label = if demo {
            "Aurora / main".to_owned()
        } else if let Some(root) = &self.root {
            let name = root
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("workspace");
            format!("{name} / main")
        } else {
            "No folder open".to_owned()
        };

        p.text(
            egui::pos2(x + 13.0, y + 9.0),
            Align2::LEFT_TOP,
            "PROJECT FILES",
            FontId::proportional(7.8),
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(x + 13.0, y + 21.0),
            Align2::LEFT_TOP,
            &folder_label,
            FontId::proportional(13.2),
            theme::TEXT,
        );

        let sparkle = Rect::from_min_size(
            egui::pos2(rect.right() - 59.0, y + 10.0),
            egui::vec2(22.0, 22.0),
        );
        let more = Rect::from_min_size(
            egui::pos2(rect.right() - 33.0, y + 10.0),
            egui::vec2(22.0, 22.0),
        );
        let s_resp = ui.interact(
            sparkle,
            ui.scope_id().with("project_open_folder"),
            Sense::click(),
        );
        let m_resp = ui.interact(more, ui.scope_id().with("project_more"), Sense::click());
        paint_card(
            &p,
            sparkle,
            7,
            if s_resp.hovered() {
                alpha(theme::ACCENT, 38)
            } else {
                theme::ACCENT_SOFT
            },
            theme::ACCENT_BORDER,
        );
        paint_sparkle(&p, sparkle.center(), 5.4, theme::ACCENT_LIGHT);
        paint_card(
            &p,
            more,
            7,
            alpha(Color32::WHITE, if m_resp.hovered() { 15 } else { 7 }),
            alpha(Color32::WHITE, 14),
        );
        p.text(
            more.center(),
            Align2::CENTER_CENTER,
            "⋯",
            FontId::proportional(11.0),
            theme::TEXT_MUTED,
        );

        // Search box.
        let search = Rect::from_min_size(
            egui::pos2(x + 10.0, y + 42.0),
            egui::vec2(rect.width() - 20.0, 30.0),
        );
        paint_card(
            &p,
            search,
            10,
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 15),
        );
        let sc = egui::pos2(search.left() + 12.0, search.center().y);
        p.circle_stroke(
            egui::pos2(sc.x - 1.0, sc.y - 1.0),
            3.4,
            Stroke::new(1.3, theme::TEXT_MUTED),
        );
        p.line_segment(
            [
                egui::pos2(sc.x + 1.6, sc.y + 1.6),
                egui::pos2(sc.x + 4.2, sc.y + 4.2),
            ],
            Stroke::new(1.3, theme::TEXT_MUTED),
        );
        let key_text = shortcut("P");
        let key_w = if cfg!(target_os = "macos") {
            33.0
        } else {
            45.0
        };
        let key_rect = Rect::from_min_size(
            egui::pos2(search.right() - key_w - 6.0, search.center().y - 9.0),
            egui::vec2(key_w, 18.0),
        );
        paint_keycap(&p, key_rect, &key_text);
        let edit_rect = Rect::from_min_max(
            egui::pos2(search.left() + 23.0, search.top() + 3.0),
            egui::pos2(key_rect.left() - 4.0, search.bottom() - 3.0),
        );
        ui.put(
            edit_rect,
            egui::TextEdit::singleline(&mut self.project_search)
                .frame(egui::Frame::NONE)
                .hint_text("Find a file or symbol…")
                .font(FontId::proportional(9.2))
                .text_color(theme::TEXT)
                .margin(Margin::ZERO),
        );

        // Filter pills.
        let filters = [
            (TreeFilter::All, "All 18", 45.0),
            (TreeFilter::Changed, "Changed 3", 63.0),
            (TreeFilter::Flow, "Flow 3", 44.0),
        ];
        let mut fx = x + 10.0;
        let fy = y + 78.0;
        for (i, (filter, label, width)) in filters.into_iter().enumerate() {
            let r = Rect::from_min_size(egui::pos2(fx, fy), egui::vec2(width, 22.0));
            let resp = pill_button(
                ui,
                r,
                label,
                self.tree_filter == filter,
                theme::ACCENT,
                8.2,
                &format!("tree_filter_{i}"),
            );
            if resp.clicked() {
                self.tree_filter = filter;
            }
            fx += width + 4.0;
        }
        if rect.width() >= 292.0 {
            let branch_x = fx + 4.0;
            p.line_segment(
                [
                    egui::pos2(branch_x + 4.0, fy + 5.0),
                    egui::pos2(branch_x + 4.0, fy + 16.0),
                ],
                Stroke::new(1.1, theme::ACCENT_LIGHT),
            );
            p.circle_filled(
                egui::pos2(branch_x + 4.0, fy + 5.0),
                2.0,
                theme::ACCENT_LIGHT,
            );
            p.circle_filled(
                egui::pos2(branch_x + 4.0, fy + 16.0),
                2.0,
                theme::ACCENT_LIGHT,
            );
            p.line_segment(
                [
                    egui::pos2(branch_x + 4.0, fy + 10.0),
                    egui::pos2(branch_x + 9.0, fy + 10.0),
                ],
                Stroke::new(1.1, theme::ACCENT_LIGHT),
            );
            p.text(
                egui::pos2(branch_x + 14.0, fy + 11.0),
                Align2::LEFT_CENTER,
                "feature/auth-flow",
                FontId::monospace(7.2),
                theme::TEXT_MUTED,
            );
        }

        // Tree body.
        let tree_rect = Rect::from_min_max(
            egui::pos2(x + 8.0, y + 104.0),
            egui::pos2(rect.right() - 8.0, rect.bottom() - 7.0),
        );
        let mut tree_ui = ui.new_child(
            UiBuilder::new()
                .id_salt("project_tree_body")
                .max_rect(tree_rect)
                .layout(Layout::top_down(Align::Min)),
        );
        tree_ui.set_clip_rect(tree_rect);

        if demo {
            self.show_demo_tree(&mut tree_ui, tree_rect);
        } else if self.root.is_some() {
            self.show_real_tree(&mut tree_ui);
        } else {
            p.text(
                tree_rect.center(),
                Align2::CENTER_CENTER,
                "Open a folder to browse files",
                FontId::proportional(9.4),
                theme::TEXT_MUTED,
            );
        }

        if s_resp.clicked() {
            self.action_open_folder();
        }
    }

    fn show_demo_tree(&mut self, ui: &mut Ui, tree_rect: Rect) {
        let query = self.project_search.trim().to_lowercase();
        let rows: Vec<&DemoRow> = DEMO_TREE
            .iter()
            .filter(|row| {
                let is_file = !matches!(row.kind, DemoKind::FolderOpen | DemoKind::FolderClosed);
                if !query.is_empty() {
                    return is_file && row.name.to_lowercase().contains(&query);
                }
                match self.tree_filter {
                    TreeFilter::All => true,
                    TreeFilter::Changed => is_file && row.changed,
                    TreeFilter::Flow => is_file && row.flow,
                }
            })
            .collect();

        if rows.is_empty() {
            ui.painter().text(
                tree_rect.center(),
                Align2::CENTER_CENTER,
                "No files match this view",
                FontId::proportional(9.2),
                theme::TEXT_MUTED,
            );
            return;
        }

        ui.spacing_mut().item_spacing.y = 0.0;

        let row_h = if self.tree_filter == TreeFilter::All && query.is_empty() {
            (tree_rect.height() / 18.0).clamp(14.0, 23.0)
        } else {
            25.0
        };
        let indent_step = 11.0;

        for row in rows {
            let (rect, resp) = ui.allocate_exact_size(
                egui::vec2(ui.available_width().max(120.0), row_h),
                Sense::click(),
            );
            let is_folder = matches!(row.kind, DemoKind::FolderOpen | DemoKind::FolderClosed);
            let is_selected = !is_folder && self.selected_demo_file == row.name;

            if is_selected {
                paint_card(
                    &ui.painter().clone(),
                    rect,
                    6,
                    alpha(theme::ACCENT, 36),
                    alpha(theme::ACCENT_BORDER, 36),
                );
                ui.painter().rect_filled(
                    Rect::from_min_size(
                        egui::pos2(rect.left() + 4.0, rect.top() + 3.0),
                        egui::vec2(2.0, rect.height() - 6.0),
                    ),
                    1,
                    theme::ACCENT,
                );
            } else if resp.hovered() {
                paint_card(
                    &ui.painter().clone(),
                    rect,
                    6,
                    alpha(Color32::WHITE, 11),
                    Color32::TRANSPARENT,
                );
            }

            let base_x = rect.left() + 5.0 + row.depth as f32 * indent_step;
            let cy = rect.center().y;
            if is_folder {
                let open = matches!(row.kind, DemoKind::FolderOpen);
                ui.painter().text(
                    egui::pos2(base_x + 4.0, cy),
                    Align2::CENTER_CENTER,
                    if open { "▾" } else { "▸" },
                    FontId::proportional(8.2),
                    theme::TEXT_FAINT,
                );
                paint_folder_icon(
                    &ui.painter().clone(),
                    Rect::from_center_size(egui::pos2(base_x + 17.0, cy), egui::vec2(14.0, 12.0)),
                    open,
                    if open {
                        theme::ACCENT_LIGHT
                    } else {
                        theme::TEXT_MUTED
                    },
                );
                ui.painter().text(
                    egui::pos2(base_x + 28.0, cy),
                    Align2::LEFT_CENTER,
                    row.name,
                    FontId::proportional(9.4),
                    theme::TEXT_SECONDARY,
                );
            } else {
                let (tile_color, tile_fill) = match row.kind {
                    DemoKind::Ts => (
                        theme::BLUE,
                        Color32::from_rgba_unmultiplied(55, 151, 206, 38),
                    ),
                    DemoKind::Tsx => (
                        Color32::from_rgb(0x7d, 0xdc, 0xff),
                        Color32::from_rgba_unmultiplied(54, 151, 190, 34),
                    ),
                    DemoKind::Json => (
                        Color32::from_rgb(0xe7, 0xc1, 0x6b),
                        Color32::from_rgba_unmultiplied(225, 184, 85, 22),
                    ),
                    _ => (
                        Color32::from_rgb(0x98, 0xa8, 0xbf),
                        Color32::from_rgba_unmultiplied(140, 157, 184, 24),
                    ),
                };
                let label = match row.kind {
                    DemoKind::Ts => "TS",
                    DemoKind::Tsx => "TSX",
                    DemoKind::Json => "{}",
                    DemoKind::Md => "M↓",
                    _ => "",
                };
                paint_file_tile(
                    &ui.painter().clone(),
                    Rect::from_center_size(egui::pos2(base_x + 14.0, cy), egui::vec2(15.0, 15.0)),
                    label,
                    tile_color,
                );
                let _ = tile_fill;
                ui.painter().text(
                    egui::pos2(base_x + 26.0, cy),
                    Align2::LEFT_CENTER,
                    row.name,
                    FontId::proportional(9.3),
                    if is_selected {
                        theme::TEXT
                    } else {
                        theme::TEXT_SECONDARY
                    },
                );

                let mut tail_x = rect.right() - 5.0;
                if row.status == "M" || row.status == "U" {
                    let color = if row.status == "M" {
                        theme::AMBER
                    } else {
                        theme::MINT
                    };
                    ui.painter().text(
                        egui::pos2(tail_x, cy),
                        Align2::RIGHT_CENTER,
                        row.status,
                        FontId::monospace(8.0),
                        color,
                    );
                    tail_x -= 11.0;
                }
                if row.status == "FLOW" {
                    let badge = Rect::from_min_size(
                        egui::pos2(tail_x - 28.0, cy - 7.0),
                        egui::vec2(28.0, 14.0),
                    );
                    paint_chip(
                        &ui.painter().clone(),
                        badge,
                        theme::ACCENT_SOFT,
                        theme::ACCENT_BORDER,
                        "FLOW",
                        theme::ACCENT_LIGHT,
                        6.2,
                        false,
                    );
                } else if row.flow {
                    ui.painter().circle_filled(
                        egui::pos2(tail_x - 3.0, cy),
                        2.4,
                        theme::ACCENT_LIGHT,
                    );
                }
            }

            if resp.clicked() && !is_folder && self.demo_mode() {
                self.selected_demo_file = row.name.to_owned();
                self.ensure_demo_doc(row.name);
            }
        }
    }

    fn show_real_tree(&mut self, ui: &mut Ui) {
        let selected = self.editor.active_doc().and_then(|d| d.path.clone());
        let query = self.project_search.trim().to_lowercase();
        let mut opened = None;
        {
            let tree = &mut self.tree;
            ScrollArea::both()
                .id_salt("file_tree_scroll")
                .auto_shrink([false, false])
                .show(ui, |ui| {
                    paint_real_nodes(ui, tree, selected.as_deref(), 0, &query, &mut opened);
                });
        }
        if let Some(path) = opened {
            self.open_file(path);
        }
    }

    // ---------------------------------------------------------------- center column

    fn show_code_canvas(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        paint_panel(&p, rect, 24, theme::BG_EDITOR, theme::BORDER);

        let demo = self.demo_mode();
        let selected_demo = self.selected_demo_file.clone();
        let demo_dirty = if demo {
            self.ensure_demo_doc(&selected_demo);
            self.demo_docs
                .get(&selected_demo)
                .map(|doc| doc.dirty)
                .unwrap_or(false)
        } else {
            false
        };
        let (file_name, path_text, language, edited) = if demo {
            (
                selected_demo.clone(),
                demo_file_path(&selected_demo).to_owned(),
                "TypeScript",
                if demo_dirty {
                    "Unsaved"
                } else {
                    "Edited 2m ago"
                },
            )
        } else if let Some(doc) = self.editor.active_doc() {
            (
                doc.name.clone(),
                doc.path
                    .as_ref()
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "untitled".to_owned()),
                doc.language.name(),
                if doc.is_dirty() { "Unsaved" } else { "" },
            )
        } else {
            (
                "No file open".to_owned(),
                "Open a file or folder to begin".to_owned(),
                "Plain",
                "",
            )
        };

        let header_h = 56.0;
        let foot_h = 34.0;
        let editor_rect = Rect::from_min_max(
            egui::pos2(rect.left(), rect.top() + header_h),
            egui::pos2(rect.right(), rect.bottom() - foot_h),
        );
        let foot_rect =
            Rect::from_min_max(egui::pos2(rect.left(), rect.bottom() - foot_h), rect.max);

        // Header.
        let tile = Rect::from_min_size(
            egui::pos2(rect.left() + 15.0, rect.top() + 11.0),
            egui::vec2(34.0, 34.0),
        );
        let (tile_label, tile_color) = if language == "Rust" {
            ("RS", Color32::from_rgb(0xf0, 0x98, 0x63))
        } else {
            ("TS", theme::BLUE)
        };
        p.text(
            tile.center(),
            Align2::CENTER_CENTER,
            tile_label,
            FontId::monospace(11.2),
            tile_color,
        );
        let name_rect = p.text(
            egui::pos2(rect.left() + 59.0, rect.top() + 12.0),
            Align2::LEFT_TOP,
            &file_name,
            FontId::proportional(12.8),
            theme::TEXT,
        );
        if !edited.is_empty() {
            let chip = Rect::from_min_size(
                egui::pos2(name_rect.right() + 8.0, rect.top() + 12.0),
                egui::vec2(if edited.len() > 10 { 68.0 } else { 46.0 }, 19.0),
            );
            paint_chip(
                &p,
                chip,
                alpha(Color32::WHITE, 7),
                alpha(Color32::WHITE, 13),
                edited,
                theme::TEXT_MUTED,
                7.2,
                false,
            );
        }
        p.text(
            egui::pos2(rect.left() + 59.0, rect.top() + 31.0),
            Align2::LEFT_TOP,
            &path_text,
            FontId::monospace(8.2),
            theme::TEXT_MUTED,
        );

        // Segmented Code / Tests / Preview.
        let control_w = 172.0;
        let control = Rect::from_min_size(
            egui::pos2(rect.right() - control_w - 44.0, rect.top() + 12.0),
            egui::vec2(control_w, 32.0),
        );
        paint_card(
            &p,
            control,
            11,
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 14),
        );
        let code_r =
            Rect::from_min_size(control.min + egui::vec2(3.0, 3.0), egui::vec2(44.0, 26.0));
        let tests_r =
            Rect::from_min_size(control.min + egui::vec2(48.0, 3.0), egui::vec2(72.0, 26.0));
        let preview_r =
            Rect::from_min_size(control.min + egui::vec2(121.0, 3.0), egui::vec2(48.0, 26.0));
        let code_resp = ui.interact(code_r, ui.scope_id().with("canvas_code"), Sense::click());
        let tests_resp = ui.interact(tests_r, ui.scope_id().with("canvas_tests"), Sense::click());
        let preview_resp = ui.interact(
            preview_r,
            ui.scope_id().with("canvas_preview"),
            Sense::click(),
        );
        paint_card(
            &p,
            code_r,
            8,
            alpha(theme::ACCENT, 34),
            theme::ACCENT_BORDER,
        );
        p.text(
            code_r.center(),
            Align2::CENTER_CENTER,
            "Code",
            FontId::proportional(8.7),
            theme::TEXT,
        );
        p.text(
            tests_r.center(),
            Align2::CENTER_CENTER,
            "Tests 12",
            FontId::proportional(8.5),
            if tests_resp.hovered() {
                theme::TEXT
            } else {
                theme::TEXT_MUTED
            },
        );
        p.text(
            preview_r.center(),
            Align2::CENTER_CENTER,
            "Preview",
            FontId::proportional(8.5),
            if preview_resp.hovered() {
                theme::TEXT
            } else {
                theme::TEXT_MUTED
            },
        );
        let split_r = Rect::from_min_size(
            egui::pos2(rect.right() - 35.0, rect.top() + 14.0),
            egui::vec2(28.0, 28.0),
        );
        paint_card(
            &p,
            split_r,
            9,
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 14),
        );
        paint_split_icon(&p, split_r.shrink(8.0), theme::TEXT_MUTED);

        p.line_segment(
            [
                egui::pos2(rect.left() + 1.0, rect.top() + header_h),
                egui::pos2(rect.right() - 1.0, rect.top() + header_h),
            ],
            Stroke::new(1.0, alpha(Color32::WHITE, 14)),
        );

        // Editor.
        let painter = ui.painter().clone();
        let editor_bg = Rect::from_min_max(
            egui::pos2(rect.left() + 1.0, editor_rect.top()),
            egui::pos2(rect.right() - 1.0, editor_rect.bottom()),
        );
        painter.rect_filled(editor_bg, 0.0, theme::BG_EDITOR);

        if demo {
            self.show_demo_editor(ui, editor_rect, &file_name);
        } else if !self.editor.tabs.is_empty() {
            self.show_real_editor(ui, editor_rect);
        } else {
            let c = editor_rect.center();
            p.text(
                egui::pos2(c.x, c.y - 30.0),
                Align2::CENTER_CENTER,
                "Ready when you are",
                FontId::proportional(18.0),
                theme::TEXT,
            );
            p.text(
                egui::pos2(c.x, c.y - 5.0),
                Align2::CENTER_CENTER,
                "Open a file, open a folder, or press Ctrl+K to start",
                FontId::proportional(10.2),
                theme::TEXT_MUTED,
            );
            let open_file =
                Rect::from_center_size(egui::pos2(c.x - 60.0, c.y + 30.0), egui::vec2(108.0, 30.0));
            let open_folder =
                Rect::from_center_size(egui::pos2(c.x + 60.0, c.y + 30.0), egui::vec2(108.0, 30.0));
            if solid_button(
                ui,
                open_file,
                "Open file",
                theme::ACCENT,
                9.2,
                "empty_open_file",
            )
            .clicked()
            {
                self.action_open_file();
            }
            if pill_button(
                ui,
                open_folder,
                "Open folder",
                false,
                theme::ACCENT,
                9.2,
                "empty_open_folder",
            )
            .clicked()
            {
                self.action_open_folder();
            }
        }

        // Footer.
        paint_card(
            &p,
            foot_rect,
            0,
            Color32::from_rgba_unmultiplied(8, 11, 17, 150),
            Color32::TRANSPARENT,
        );
        p.line_segment(
            [
                egui::pos2(rect.left() + 1.0, foot_rect.top()),
                egui::pos2(rect.right() - 1.0, foot_rect.top()),
            ],
            Stroke::new(1.0, alpha(Color32::WHITE, 12)),
        );

        let (line_text, lang_text) = if demo {
            if let Some(doc) = self.demo_docs.get(&self.selected_demo_file) {
                (
                    format!(
                        "Ln {}, Col {}",
                        doc.cursor_line + doc.line_offset,
                        doc.cursor_col
                    ),
                    "TypeScript",
                )
            } else {
                ("Ln 1, Col 1".to_owned(), "TypeScript")
            }
        } else if let Some(doc) = self.editor.active_doc() {
            (
                format!("Ln {}, Col {}", doc.cursor_line, doc.cursor_col),
                doc.language.name(),
            )
        } else {
            ("Ln 1, Col 1".to_owned(), "Plain")
        };

        let mut chip_x = foot_rect.left() + 14.0;
        for label in [line_text.as_str(), "Spaces: 2", lang_text] {
            let w = (label.len() as f32 * 4.7 + 16.0).clamp(44.0, 92.0);
            let r = Rect::from_min_size(
                egui::pos2(chip_x, foot_rect.center().y - 10.0),
                egui::vec2(w, 20.0),
            );
            paint_chip(
                &p,
                r,
                alpha(Color32::WHITE, 6),
                alpha(Color32::WHITE, 11),
                label,
                theme::TEXT_MUTED,
                7.4,
                true,
            );
            chip_x += w + 5.0;
        }
        let debug_live = demo
            && self.selected_demo_file == "auth.controller.ts"
            && self.stage_open
            && self.stage_mode == StageMode::Debug;
        let git_live = demo && self.stage_open && self.stage_mode == StageMode::Git;
        if debug_live {
            let r = Rect::from_min_size(
                egui::pos2(chip_x, foot_rect.center().y - 10.0),
                egui::vec2(104.0, 20.0),
            );
            paint_chip(
                &p,
                r,
                theme::AMBER_SOFT,
                alpha(theme::AMBER, 35),
                "Paused · breakpoint 1",
                theme::AMBER,
                7.4,
                false,
            );
        } else if git_live {
            let r = Rect::from_min_size(
                egui::pos2(chip_x, foot_rect.center().y - 10.0),
                egui::vec2(100.0, 20.0),
            );
            paint_chip(
                &p,
                r,
                theme::ACCENT_SOFT,
                theme::ACCENT_BORDER,
                "Inline suggestion ready",
                theme::ACCENT_LIGHT,
                7.4,
                false,
            );
        }

        let hint = if debug_live {
            "Inline values on    Alt + click to inspect"
        } else if git_live {
            "Press Tab to accept"
        } else {
            "Ctrl K  command"
        };
        p.text(
            egui::pos2(foot_rect.right() - 15.0, foot_rect.center().y),
            Align2::RIGHT_CENTER,
            hint,
            FontId::proportional(7.9),
            theme::TEXT_MUTED,
        );

        if tests_resp.clicked() {
            self.stage_open = true;
            self.stage_mode = StageMode::Tests;
        }
        if preview_resp.clicked() {
            self.stage_open = true;
            self.stage_mode = StageMode::Console;
        }
        let _ = code_resp;
    }

    fn show_demo_editor(&mut self, ui: &mut Ui, rect: Rect, file_name: &str) {
        self.ensure_demo_doc(file_name);
        let palette = self.palette.clone();
        let font_size = self.font_size;
        let (breakpoint_row, paused_row, inline_hint) = if file_name == "auth.controller.ts" {
            (
                Some(13usize),
                Some(13usize),
                Some("Lumina · session expiry guard"),
            )
        } else {
            (None, None, None)
        };

        if let Some(doc) = self.demo_docs.get_mut(file_name) {
            let editor_id = ui.make_persistent_id(("demo_code_editor", file_name));
            let initial_cursor = if !doc.cursor_initialized {
                paused_row.map(|row_idx| char_index_of_line_end(&doc.content, row_idx))
            } else {
                None
            };
            show_code_editor(
                ui,
                rect,
                &mut doc.content,
                doc.language,
                font_size,
                &palette,
                &mut doc.galley_cache,
                editor_id,
                doc.line_offset,
                &mut doc.cursor_line,
                &mut doc.cursor_col,
                breakpoint_row,
                paused_row,
                inline_hint,
                initial_cursor,
            );
            doc.cursor_initialized = true;
            doc.dirty = hash_text(&doc.content) != doc.initial_hash;
        }
        ui.ctx().request_repaint();
    }

    fn show_real_editor(&mut self, ui: &mut Ui, rect: Rect) {
        let active = self.editor.active.min(self.editor.tabs.len() - 1);
        let palette = self.palette.clone();
        let font_size = self.font_size;
        let doc = &mut self.editor.tabs[active];
        let editor_id = ui.make_persistent_id(("code_editor", doc.id));
        let Document {
            content,
            language,
            galley_cache,
            cursor_line,
            cursor_col,
            ..
        } = doc;
        show_code_editor(
            ui,
            rect,
            content,
            *language,
            font_size,
            &palette,
            galley_cache,
            editor_id,
            0,
            cursor_line,
            cursor_col,
            None,
            None,
            None,
            None,
        );
    }

    // ---------------------------------------------------------------- Stage

    fn show_stage(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        paint_panel(&p, rect, 24, theme::BG_PANEL, theme::BORDER);

        let head_h = 40.0;
        let head = Rect::from_min_size(rect.min, egui::vec2(rect.width(), head_h));
        paint_card(&p, head, 0, alpha(Color32::WHITE, 6), Color32::TRANSPARENT);
        p.line_segment(
            [
                egui::pos2(rect.left() + 1.0, head.bottom()),
                egui::pos2(rect.right() - 1.0, head.bottom()),
            ],
            Stroke::new(1.0, alpha(Color32::WHITE, 13)),
        );

        p.text(
            egui::pos2(rect.left() + 14.0, head.center().y),
            Align2::LEFT_CENTER,
            "STAGE",
            FontId::proportional(7.8),
            theme::TEXT_MUTED,
        );

        let tabs = [
            (StageMode::Debug, "●  Debug", 64.0),
            (StageMode::Git, "Git  3", 68.0),
            (StageMode::Tests, "✓  Tests  12", 84.0),
            (StageMode::Console, "Console", 76.0),
        ];
        let mut tx = rect.left() + 56.0;
        for (i, (mode, label, width)) in tabs.into_iter().enumerate() {
            let tab = Rect::from_min_size(
                egui::pos2(tx, head.center().y - 13.0),
                egui::vec2(width, 26.0),
            );
            let active = self.stage_mode == mode;
            let resp = pill_button(
                ui,
                tab,
                label,
                active,
                if mode == StageMode::Debug {
                    theme::AMBER
                } else {
                    theme::ACCENT
                },
                8.6,
                &format!("stage_tab_{i}"),
            );
            if resp.clicked() {
                self.stage_mode = mode;
                self.stage_open = true;
            }
            tx += width + 4.0;
        }

        let runtime = match self.stage_mode {
            StageMode::Debug => ("● Paused · 00:03.84 · Node 22", theme::AMBER),
            StageMode::Git => ("● main · 3 changes", theme::MINT),
            StageMode::Tests => ("● 12 passing", theme::MINT),
            StageMode::Console => {
                if self.terminal.running {
                    ("● running", theme::AMBER)
                } else {
                    ("● cargo · zsh", theme::MINT)
                }
            }
        };
        let close = Rect::from_min_size(
            egui::pos2(rect.right() - 34.0, head.center().y - 12.0),
            egui::vec2(24.0, 24.0),
        );
        let fold = Rect::from_min_size(
            egui::pos2(rect.right() - 62.0, head.center().y - 12.0),
            egui::vec2(24.0, 24.0),
        );
        let close_resp = ui.interact(close, ui.scope_id().with("stage_close"), Sense::click());
        let fold_resp = ui.interact(fold, ui.scope_id().with("stage_fold"), Sense::click());
        paint_card(
            &p,
            close,
            7,
            alpha(Color32::WHITE, if close_resp.hovered() { 16 } else { 7 }),
            alpha(Color32::WHITE, 13),
        );
        p.text(
            close.center(),
            Align2::CENTER_CENTER,
            "×",
            FontId::proportional(12.0),
            theme::TEXT_MUTED,
        );
        paint_card(
            &p,
            fold,
            7,
            alpha(Color32::WHITE, if fold_resp.hovered() { 16 } else { 7 }),
            alpha(Color32::WHITE, 13),
        );
        p.text(
            fold.center(),
            Align2::CENTER_CENTER,
            "^",
            FontId::proportional(9.0),
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(fold.left() - 10.0, head.center().y),
            Align2::RIGHT_CENTER,
            runtime.0,
            FontId::monospace(7.6),
            runtime.1,
        );

        let body = Rect::from_min_max(
            egui::pos2(rect.left() + 12.0, head.bottom() + 9.0),
            egui::pos2(rect.right() - 12.0, rect.bottom() - 11.0),
        );

        match self.stage_mode {
            StageMode::Debug => self.paint_debug_stage(&p, body),
            StageMode::Git => self.paint_git_stage(&p, body),
            StageMode::Tests => self.paint_tests_stage(&p, body),
            StageMode::Console => self.show_console_stage(ui, body),
        }

        if close_resp.clicked() || fold_resp.clicked() {
            self.stage_open = false;
        }
    }

    fn paint_debug_stage(&self, p: &egui::Painter, body: Rect) {
        let gap = 10.0;
        let total = body.width();
        let c1 = (total * 0.24).clamp(156.0, 238.0);
        let c3 = (total * 0.28).clamp(176.0, 255.0);
        let c2 = (total - c1 - c3 - 2.0 * gap).max(190.0);
        let r1 = Rect::from_min_size(body.min, egui::vec2(c1, body.height()));
        let r2 = Rect::from_min_size(
            egui::pos2(r1.right() + gap, body.top()),
            egui::vec2(c2, body.height()),
        );
        let r3 = Rect::from_min_size(
            egui::pos2(r2.right() + gap, body.top()),
            egui::vec2((total - c1 - c2 - 2.0 * gap).max(160.0), body.height()),
        );

        // Call stack.
        paint_module(p, r1, "CALL STACK", "4 frames");
        let frames = [
            ("login", "auth.controller.ts:41", true),
            ("handleRequest", "router.ts:88", false),
            ("runMicrotasks", "<anonymous>", false),
            ("processTicks", "node:internal", false),
        ];
        let row_h = ((r1.height() - 34.0) / 4.0 - 3.0).clamp(25.0, 36.0);
        for (i, (name, loc, active)) in frames.into_iter().enumerate() {
            let rr = Rect::from_min_size(
                egui::pos2(r1.left() + 8.0, r1.top() + 30.0 + i as f32 * (row_h + 3.0)),
                egui::vec2(r1.width() - 16.0, row_h),
            );
            if active {
                paint_card(p, rr, 8, theme::AMBER_SOFT, alpha(theme::AMBER, 46));
                p.rect_filled(
                    Rect::from_min_size(
                        rr.min + egui::vec2(0.0, 3.0),
                        egui::vec2(2.0, rr.height() - 6.0),
                    ),
                    1,
                    theme::AMBER,
                );
            }
            p.text(
                egui::pos2(rr.left() + 9.0, rr.top() + 4.0),
                Align2::LEFT_TOP,
                name,
                FontId::proportional(9.3),
                if active {
                    theme::AMBER
                } else {
                    theme::TEXT_SECONDARY
                },
            );
            p.text(
                egui::pos2(rr.left() + 9.0, rr.bottom() - 12.0),
                Align2::LEFT_TOP,
                loc,
                FontId::monospace(7.2),
                theme::TEXT_MUTED,
            );
        }

        // Variables.
        paint_module(p, r2, "VARIABLES", "");
        let scope_w = 116.0;
        let sx = r2.right() - scope_w - 8.0;
        for (i, (label, w)) in [("Local", 37.0), ("Closure", 44.0), ("Global", 39.0)]
            .into_iter()
            .enumerate()
        {
            let rr = Rect::from_min_size(
                egui::pos2(
                    sx + match i {
                        0 => 0.0,
                        1 => 39.0,
                        _ => 85.0,
                    },
                    r2.top() + 7.0,
                ),
                egui::vec2(w, 18.0),
            );
            if i == 0 {
                paint_card(
                    p,
                    rr,
                    6,
                    alpha(Color32::WHITE, 14),
                    alpha(Color32::WHITE, 18),
                );
            }
            p.text(
                rr.center(),
                Align2::CENTER_CENTER,
                label,
                FontId::proportional(6.8),
                if i == 0 {
                    theme::TEXT_SECONDARY
                } else {
                    theme::TEXT_FAINT
                },
            );
        }
        let vars = [
            (
                "email",
                "\"ada@aurora.dev\"",
                Color32::from_rgb(0xa9, 0xdd, 0xa0),
            ),
            (
                "parsed.success",
                "true",
                Color32::from_rgb(0x71, 0xd6, 0xdf),
            ),
            ("user.id", "\"u_92f7\"", Color32::from_rgb(0xa9, 0xdd, 0xa0)),
            (
                "user.role",
                "\"admin\"",
                Color32::from_rgb(0xa9, 0xdd, 0xa0),
            ),
            ("sessionTTL", "3600", theme::AMBER),
            ("password.length", "14", theme::AMBER),
        ];
        let grid_top = r2.top() + 33.0;
        let cell_w = (r2.width() - 20.0 - 8.0) / 2.0;
        let cell_h = ((r2.height() - 42.0 - 12.0) / 3.0).clamp(34.0, 48.0);
        for (i, (key, value, color)) in vars.into_iter().enumerate() {
            let col = i % 2;
            let row = i / 2;
            let rr = Rect::from_min_size(
                egui::pos2(
                    r2.left() + 10.0 + col as f32 * (cell_w + 8.0),
                    grid_top + row as f32 * (cell_h + 6.0),
                ),
                egui::vec2(cell_w, cell_h),
            );
            paint_card(
                p,
                rr,
                9,
                alpha(Color32::WHITE, 6),
                alpha(Color32::WHITE, 11),
            );
            p.text(
                egui::pos2(rr.left() + 7.0, rr.top() + 5.0),
                Align2::LEFT_TOP,
                key,
                FontId::monospace(7.8),
                theme::TEXT_MUTED,
            );
            p.text(
                egui::pos2(rr.left() + 7.0, rr.top() + 19.0),
                Align2::LEFT_TOP,
                value,
                FontId::monospace(8.2),
                color,
            );
        }

        // Watch + breakpoints.
        paint_module(p, r3, "WATCH", "2 expressions");
        let watches = [
            ("user.id", "\"u_92f7\"", theme::MINT),
            ("createSession(user.id)", "<pending>", theme::AMBER),
        ];
        let mut wy = r3.top() + 29.0;
        for (expr, value, color) in watches {
            let rr = Rect::from_min_size(
                egui::pos2(r3.left() + 8.0, wy),
                egui::vec2(r3.width() - 16.0, 27.0),
            );
            paint_card(
                p,
                rr,
                8,
                alpha(Color32::WHITE, 6),
                alpha(Color32::WHITE, 10),
            );
            p.text(
                egui::pos2(rr.left() + 8.0, rr.center().y),
                Align2::LEFT_CENTER,
                expr,
                FontId::monospace(7.7),
                theme::TEXT_SECONDARY,
            );
            p.text(
                egui::pos2(rr.right() - 8.0, rr.center().y),
                Align2::RIGHT_CENTER,
                value,
                FontId::monospace(7.7),
                color,
            );
            wy += 31.0;
        }
        let div_y = wy + 2.0;
        p.line_segment(
            [
                egui::pos2(r3.left() + 10.0, div_y),
                egui::pos2(r3.right() - 10.0, div_y),
            ],
            Stroke::new(1.0, alpha(Color32::WHITE, 13)),
        );
        p.text(
            egui::pos2(r3.left() + 10.0, div_y + 5.0),
            Align2::LEFT_TOP,
            "BREAKPOINTS",
            FontId::proportional(7.2),
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(r3.right() - 10.0, div_y + 5.0),
            Align2::RIGHT_TOP,
            "2",
            FontId::monospace(7.1),
            theme::TEXT_FAINT,
        );
        let mut by = div_y + 19.0;
        for (i, text) in ["auth.controller.ts:41", "session.ts:18"]
            .into_iter()
            .enumerate()
        {
            p.circle_filled(
                egui::pos2(r3.left() + 13.0, by + 6.0),
                2.8,
                if i == 0 {
                    theme::RED
                } else {
                    Color32::from_rgb(0x44, 0x50, 0x65)
                },
            );
            p.text(
                egui::pos2(r3.left() + 21.0, by + 6.0),
                Align2::LEFT_CENTER,
                text,
                FontId::monospace(7.2),
                theme::TEXT_MUTED,
            );
            by += 17.0;
        }
        let trace = Rect::from_min_size(
            egui::pos2(r3.left() + 8.0, r3.bottom() - 27.0),
            egui::vec2(r3.width() - 16.0, 20.0),
        );
        paint_card(
            p,
            trace,
            7,
            alpha(theme::AMBER, 16),
            alpha(theme::AMBER, 28),
        );
        let bars = [5.0, 8.0, 13.0, 7.0, 15.0, 10.0, 5.0, 12.0, 8.0];
        for (i, h) in bars.into_iter().enumerate() {
            let bx = trace.left() + 9.0 + i as f32 * 5.0;
            p.rect_filled(
                Rect::from_min_size(
                    egui::pos2(bx, trace.center().y - h * 0.5),
                    egui::vec2(2.6, h),
                ),
                1,
                alpha(theme::AMBER, 190),
            );
        }
        p.text(
            egui::pos2(trace.right() - 8.0, trace.center().y),
            Align2::RIGHT_CENTER,
            "3.84s",
            FontId::monospace(7.0),
            theme::AMBER,
        );
    }

    fn paint_git_stage(&self, p: &egui::Painter, body: Rect) {
        let gap = 10.0;
        let total = body.width();
        let c1 = (total * 0.25).clamp(168.0, 238.0);
        let c3 = (total * 0.25).clamp(168.0, 238.0);
        let c2 = (total - c1 - c3 - 2.0 * gap).max(190.0);
        let r1 = Rect::from_min_size(body.min, egui::vec2(c1, body.height()));
        let r2 = Rect::from_min_size(
            egui::pos2(r1.right() + gap, body.top()),
            egui::vec2(c2, body.height()),
        );
        let r3 = Rect::from_min_size(
            egui::pos2(r2.right() + gap, body.top()),
            egui::vec2((total - c1 - c2 - 2.0 * gap).max(160.0), body.height()),
        );

        // Working tree.
        paint_module(p, r1, "WORKING TREE", "3 files");
        let branch = Rect::from_min_size(
            egui::pos2(r1.left() + 9.0, r1.top() + 28.0),
            egui::vec2((r1.width() - 55.0).max(70.0), 23.0),
        );
        paint_card(p, branch, 8, alpha(theme::ACCENT, 28), theme::ACCENT_BORDER);
        paint_git_icon(
            &p,
            egui::pos2(branch.left() + 12.0, branch.center().y),
            4.8,
            theme::ACCENT_LIGHT,
        );
        p.text(
            egui::pos2(branch.left() + 18.0, branch.center().y),
            Align2::LEFT_CENTER,
            "feature/auth-flow",
            FontId::monospace(7.3),
            theme::ACCENT_LIGHT,
        );
        let ahead = Rect::from_min_size(
            egui::pos2(r1.right() - 46.0, r1.top() + 28.0),
            egui::vec2(37.0, 23.0),
        );
        paint_card(
            p,
            ahead,
            8,
            alpha(Color32::WHITE, 7),
            alpha(Color32::WHITE, 12),
        );
        p.text(
            ahead.center(),
            Align2::CENTER_CENTER,
            "1↑ 0↓",
            FontId::monospace(7.0),
            theme::TEXT_MUTED,
        );

        let mut gy = r1.top() + 55.0;
        p.text(
            egui::pos2(r1.left() + 10.0, gy + 7.0),
            Align2::LEFT_CENTER,
            "STAGED  1",
            FontId::proportional(7.0),
            theme::TEXT_MUTED,
        );
        gy += 15.0;
        paint_git_file_row(
            p,
            Rect::from_min_size(
                egui::pos2(r1.left() + 8.0, gy),
                egui::vec2(r1.width() - 16.0, 21.0),
            ),
            "auth.test.ts",
            "+18",
            "",
            true,
            false,
        );
        gy += 23.0;
        p.text(
            egui::pos2(r1.left() + 10.0, gy + 7.0),
            Align2::LEFT_CENTER,
            "CHANGES  2",
            FontId::proportional(7.0),
            theme::TEXT_MUTED,
        );
        gy += 15.0;
        paint_git_file_row(
            p,
            Rect::from_min_size(
                egui::pos2(r1.left() + 8.0, gy),
                egui::vec2(r1.width() - 16.0, 21.0),
            ),
            "session.ts",
            "+6",
            "−2",
            false,
            true,
        );
        gy += 22.0;
        paint_git_file_row(
            p,
            Rect::from_min_size(
                egui::pos2(r1.left() + 8.0, gy),
                egui::vec2(r1.width() - 16.0, 21.0),
            ),
            "auth.controller.ts",
            "+4",
            "−1",
            false,
            false,
        );

        // Diff preview.
        paint_module(p, r2, "DIFF PREVIEW", "session.ts");
        let file_head = Rect::from_min_size(
            egui::pos2(r2.left() + 9.0, r2.top() + 28.0),
            egui::vec2(r2.width() - 18.0, 24.0),
        );
        paint_card(
            p,
            file_head,
            7,
            alpha(Color32::WHITE, 7),
            alpha(Color32::WHITE, 12),
        );
        paint_file_tile(
            p,
            Rect::from_min_size(file_head.min + egui::vec2(5.0, 4.0), egui::vec2(16.0, 16.0)),
            "TS",
            theme::BLUE,
        );
        p.text(
            egui::pos2(file_head.left() + 26.0, file_head.center().y),
            Align2::LEFT_CENTER,
            "session.ts",
            FontId::monospace(7.8),
            theme::TEXT_SECONDARY,
        );
        p.text(
            egui::pos2(file_head.right() - 7.0, file_head.center().y),
            Align2::RIGHT_CENTER,
            "+6  −2",
            FontId::monospace(7.3),
            theme::MINT,
        );

        let diff = Rect::from_min_size(
            egui::pos2(r2.left() + 9.0, file_head.bottom() + 4.0),
            egui::vec2(
                r2.width() - 18.0,
                (r2.bottom() - file_head.bottom() - 14.0).max(40.0),
            ),
        );
        paint_card(
            p,
            diff,
            8,
            Color32::from_rgb(8, 12, 19),
            alpha(Color32::WHITE, 11),
        );
        let lines = [
            ("−", "if (!session) return null;", -1i8),
            ("+", "if (!session || session.expired) {", 1),
            ("+", "  await revokeSession(session.id);", 1),
            ("+", "  return null;", 1),
            ("+", "}", 1),
            (" ", "return session;", 0),
        ];
        let line_h = ((diff.height() - 8.0) / 6.0).clamp(13.0, 17.0);
        let clip = p.with_clip_rect(diff);
        for (i, (sign, text, kind)) in lines.into_iter().enumerate() {
            let y = diff.top() + 4.0 + i as f32 * line_h;
            let row = Rect::from_min_size(
                egui::pos2(diff.left() + 1.0, y),
                egui::vec2(diff.width() - 2.0, line_h),
            );
            if kind > 0 {
                clip.rect_filled(row, 0, Color32::from_rgba_unmultiplied(80, 200, 158, 17));
            }
            if kind < 0 {
                clip.rect_filled(row, 0, Color32::from_rgba_unmultiplied(255, 104, 122, 15));
            }
            let color = if kind > 0 {
                Color32::from_rgb(0xc3, 0xd9, 0xd2)
            } else if kind < 0 {
                Color32::from_rgb(0xd5, 0xb8, 0xbe)
            } else {
                theme::TEXT_SECONDARY
            };
            clip.text(
                egui::pos2(diff.left() + 7.0, y + line_h * 0.5),
                Align2::LEFT_CENTER,
                sign,
                FontId::monospace(7.8),
                if kind > 0 {
                    theme::MINT
                } else if kind < 0 {
                    theme::RED
                } else {
                    theme::TEXT_MUTED
                },
            );
            clip.text(
                egui::pos2(diff.left() + 19.0, y + line_h * 0.5),
                Align2::LEFT_CENTER,
                text,
                FontId::monospace(7.8),
                color,
            );
        }

        // Commit.
        paint_module(p, r3, "COMMIT", "Lumina summary");
        let msg = Rect::from_min_size(
            egui::pos2(r3.left() + 9.0, r3.top() + 29.0),
            egui::vec2(r3.width() - 18.0, 58.0),
        );
        paint_card(
            p,
            msg,
            9,
            alpha(Color32::WHITE, 7),
            alpha(Color32::WHITE, 12),
        );
        let galley = p.layout(
            "Harden expired session handling and add regression coverage for the 401 path."
                .to_owned(),
            FontId::proportional(8.8),
            Color32::from_rgb(0xc4, 0xcc, 0xdc),
            msg.width() - 16.0,
        );
        p.with_clip_rect(msg).galley(
            msg.min + egui::vec2(8.0, 7.0),
            galley,
            theme::TEXT_SECONDARY,
        );
        p.text(
            egui::pos2(msg.left(), msg.bottom() + 7.0),
            Align2::LEFT_TOP,
            "feature/auth-flow → main",
            FontId::monospace(6.7),
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(msg.right(), msg.bottom() + 7.0),
            Align2::RIGHT_TOP,
            "1 commit ahead",
            FontId::monospace(6.7),
            theme::MINT,
        );
        let btn_y = r3.bottom() - 33.0;
        let primary_w = (r3.width() - 18.0) * 0.57;
        let primary = Rect::from_min_size(
            egui::pos2(r3.left() + 9.0, btn_y),
            egui::vec2(primary_w, 26.0),
        );
        let secondary = Rect::from_min_size(
            egui::pos2(primary.right() + 6.0, btn_y),
            egui::vec2(r3.right() - 9.0 - primary.right() - 6.0, 26.0),
        );
        solid_button_painter(p, primary, "✓ Commit 3 files", theme::ACCENT, 8.0);
        pill_button_painter(p, secondary, "Commit & push", false, theme::ACCENT, 7.4);
    }

    fn paint_tests_stage(&self, p: &egui::Painter, body: Rect) {
        let gap = 10.0;
        let left_w = (body.width() * 0.30).clamp(170.0, 310.0);
        let left = Rect::from_min_size(body.min, egui::vec2(left_w, body.height()));
        let right = Rect::from_min_size(
            egui::pos2(left.right() + gap, body.top()),
            egui::vec2(body.width() - left_w - gap, body.height()),
        );

        paint_module(p, left, "TEST RUN", "vitest");
        p.text(
            egui::pos2(left.left() + 16.0, left.top() + 42.0),
            Align2::LEFT_TOP,
            "12",
            FontId::proportional(34.0),
            theme::MINT,
        );
        p.text(
            egui::pos2(left.left() + 78.0, left.top() + 54.0),
            Align2::LEFT_TOP,
            "tests passing",
            FontId::proportional(11.0),
            theme::TEXT_SECONDARY,
        );
        p.text(
            egui::pos2(left.left() + 17.0, left.top() + 86.0),
            Align2::LEFT_TOP,
            "1.24s  ·  0 failed  ·  0 skipped",
            FontId::monospace(8.2),
            theme::TEXT_MUTED,
        );
        let bars = [
            6.0, 12.0, 8.0, 18.0, 11.0, 23.0, 14.0, 8.0, 17.0, 12.0, 20.0, 9.0,
        ];
        for (i, h) in bars.into_iter().enumerate() {
            let bx = left.left() + 18.0 + i as f32 * 9.0;
            p.rect_filled(
                Rect::from_min_size(egui::pos2(bx, left.bottom() - 24.0 - h), egui::vec2(4.0, h)),
                2,
                alpha(
                    if i % 3 == 0 {
                        theme::MINT
                    } else {
                        theme::ACCENT_LIGHT
                    },
                    150,
                ),
            );
        }

        paint_module(p, right, "src/services/auth.test.ts", "12 tests");
        let tests = [
            ("✓", "accepts valid credentials", "18ms"),
            ("✓", "rejects an invalid password", "9ms"),
            ("✓", "refreshes an expired session", "14ms"),
            ("✓", "sets an httpOnly session cookie", "11ms"),
            ("✓", "returns 401 for a missing user", "7ms"),
        ];
        let row_h = ((right.height() - 40.0) / 5.0).clamp(20.0, 28.0);
        for (i, (check, name, time)) in tests.into_iter().enumerate() {
            let rr = Rect::from_min_size(
                egui::pos2(right.left() + 10.0, right.top() + 31.0 + i as f32 * row_h),
                egui::vec2(right.width() - 20.0, row_h - 3.0),
            );
            if i % 2 == 0 {
                paint_card(p, rr, 7, alpha(Color32::WHITE, 5), Color32::TRANSPARENT);
            }
            p.text(
                egui::pos2(rr.left() + 9.0, rr.center().y),
                Align2::LEFT_CENTER,
                check,
                FontId::proportional(9.5),
                theme::MINT,
            );
            p.text(
                egui::pos2(rr.left() + 25.0, rr.center().y),
                Align2::LEFT_CENTER,
                name,
                FontId::proportional(9.0),
                theme::TEXT_SECONDARY,
            );
            p.text(
                egui::pos2(rr.right() - 9.0, rr.center().y),
                Align2::RIGHT_CENTER,
                time,
                FontId::monospace(7.4),
                theme::TEXT_MUTED,
            );
        }
    }

    fn show_console_stage(&mut self, ui: &mut Ui, body: Rect) {
        let p = ui.painter().clone();
        paint_card(&p, body, 15, theme::BG_EDITOR, theme::BORDER);
        p.text(
            egui::pos2(body.left() + 11.0, body.top() + 8.0),
            Align2::LEFT_TOP,
            "CONSOLE",
            FontId::proportional(8.0),
            theme::TEXT_MUTED,
        );
        let status = if self.terminal.running {
            ("● running", theme::AMBER)
        } else {
            ("● cargo · zsh", theme::MINT)
        };
        p.text(
            egui::pos2(body.right() - 11.0, body.top() + 8.0),
            Align2::RIGHT_TOP,
            status.0,
            FontId::monospace(7.4),
            status.1,
        );
        p.line_segment(
            [
                egui::pos2(body.left() + 10.0, body.top() + 27.0),
                egui::pos2(body.right() - 10.0, body.top() + 27.0),
            ],
            Stroke::new(1.0, alpha(Color32::WHITE, 12)),
        );

        let default_output = "aurora-web  git:(feature/auth-flow)  pnpm test auth\n\n✓ src/services/auth.test.ts (12 tests)  184ms\n  ✓ accepts valid credentials               18ms\n  ✓ rejects an invalid password              9ms\n  ✓ refreshes an expired session            14ms\n\n Test Files  1 passed (1)     Tests  12 passed (12)     Duration  1.24s";
        let text = if self.terminal.output.is_empty() {
            default_output.to_owned()
        } else {
            self.terminal.output.clone()
        };
        let output_rect = Rect::from_min_max(
            egui::pos2(body.left() + 11.0, body.top() + 33.0),
            egui::pos2(body.right() - 11.0, body.bottom() - 35.0),
        );
        let mut output_ui = ui.new_child(
            UiBuilder::new()
                .id_salt("console_output")
                .max_rect(output_rect)
                .layout(Layout::top_down(Align::Min)),
        );
        output_ui.set_clip_rect(output_rect);
        ScrollArea::vertical()
            .id_salt("console_scroll")
            .stick_to_bottom(true)
            .auto_shrink([false, false])
            .show(&mut output_ui, |ui| {
                ui.add(
                    egui::Label::new(
                        RichText::new(text)
                            .monospace()
                            .size(8.6)
                            .color(theme::TEXT_SECONDARY),
                    )
                    .selectable(true)
                    .extend(),
                );
            });

        let input = Rect::from_min_size(
            egui::pos2(body.left() + 10.0, body.bottom() - 30.0),
            egui::vec2(body.width() - 20.0, 23.0),
        );
        paint_card(
            &p,
            input,
            7,
            alpha(Color32::WHITE, 6),
            alpha(Color32::WHITE, 12),
        );
        p.text(
            egui::pos2(input.left() + 7.0, input.center().y),
            Align2::LEFT_CENTER,
            "❯",
            FontId::monospace(9.0),
            theme::ACCENT_LIGHT,
        );
        let edit_rect = Rect::from_min_max(
            egui::pos2(input.left() + 20.0, input.top() + 2.0),
            egui::pos2(input.right() - 5.0, input.bottom() - 2.0),
        );
        let resp = ui.put(
            edit_rect,
            egui::TextEdit::singleline(&mut self.terminal.command)
                .frame(egui::Frame::NONE)
                .hint_text("输入命令，回车执行")
                .font(FontId::monospace(8.8))
                .text_color(theme::TEXT)
                .margin(Margin::ZERO),
        );
        let enter = resp.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
        let up = resp.has_focus() && ui.input(|i| i.key_pressed(Key::ArrowUp));
        let down = resp.has_focus() && ui.input(|i| i.key_pressed(Key::ArrowDown));
        if up {
            self.terminal.history_prev();
        }
        if down {
            self.terminal.history_next();
        }
        if enter {
            resp.request_focus();
            let cmd = self.terminal.command.trim().to_string();
            self.terminal.command.clear();
            if !cmd.is_empty() {
                self.terminal.push_history(&cmd);
                let cwd = self.workspace_dir();
                self.terminal.run(cwd.as_deref(), &cmd);
            }
        }
    }

    // ---------------------------------------------------------------- Dock

    fn show_dock(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        paint_panel(&p, rect, 21, theme::BG_PANEL, theme::BORDER);
        let mode = if self.stage_open {
            self.stage_mode
        } else {
            StageMode::Tests
        };
        let cy = rect.center().y;

        match mode {
            StageMode::Debug => {
                let orb = Rect::from_min_size(
                    egui::pos2(rect.left() + 12.0, cy - 20.0),
                    egui::vec2(40.0, 40.0),
                );
                paint_card(
                    &p,
                    orb,
                    14,
                    Color32::from_rgb(0xe7, 0xa8, 0x4f),
                    Color32::from_rgb(0xf4, 0xc4, 0x7e),
                );
                p.rect_filled(
                    Rect::from_center_size(
                        orb.center() + egui::vec2(-3.5, 0.0),
                        egui::vec2(3.0, 13.0),
                    ),
                    1,
                    Color32::WHITE,
                );
                p.rect_filled(
                    Rect::from_center_size(
                        orb.center() + egui::vec2(3.5, 0.0),
                        egui::vec2(3.0, 13.0),
                    ),
                    1,
                    Color32::WHITE,
                );
                p.text(
                    egui::pos2(orb.right() + 10.0, cy - 7.0),
                    Align2::LEFT_CENTER,
                    "Paused",
                    FontId::proportional(10.3),
                    theme::TEXT,
                );
                p.text(
                    egui::pos2(orb.right() + 10.0, cy + 8.0),
                    Align2::LEFT_CENTER,
                    "on breakpoint",
                    FontId::proportional(7.8),
                    theme::TEXT_MUTED,
                );

                let div_x = orb.right() + 92.0;
                p.line_segment(
                    [
                        egui::pos2(div_x, rect.top() + 15.0),
                        egui::pos2(div_x, rect.bottom() - 15.0),
                    ],
                    Stroke::new(1.0, alpha(Color32::WHITE, 16)),
                );

                let mut bx = div_x + 12.0;
                let buttons = [
                    ("Continue  F5", 98.0, true),
                    ("Step over  F10", 98.0, false),
                    ("Into", 58.0, false),
                    ("Out", 52.0, false),
                ];
                let mut continue_clicked = false;
                let mut stop_clicked = false;
                for (i, (label, w, primary)) in buttons.into_iter().enumerate() {
                    let rr = Rect::from_min_size(egui::pos2(bx, cy - 17.0), egui::vec2(w, 34.0));
                    let resp = if primary {
                        solid_button(ui, rr, label, theme::AMBER, 8.8, "debug_continue")
                    } else {
                        pill_button(
                            ui,
                            rr,
                            label,
                            false,
                            theme::AMBER,
                            8.7,
                            &format!("debug_btn_{i}"),
                        )
                    };
                    if resp.clicked() && primary {
                        continue_clicked = true;
                    }
                    bx += w + 5.0;
                }
                let restart =
                    Rect::from_min_size(egui::pos2(bx, cy - 17.0), egui::vec2(34.0, 34.0));
                let stop = Rect::from_min_size(
                    egui::pos2(restart.right() + 5.0, cy - 17.0),
                    egui::vec2(34.0, 34.0),
                );
                paint_card(
                    &p,
                    restart,
                    10,
                    alpha(Color32::WHITE, 8),
                    alpha(Color32::WHITE, 15),
                );
                p.text(
                    restart.center(),
                    Align2::CENTER_CENTER,
                    "↻",
                    FontId::proportional(14.0),
                    theme::TEXT_SECONDARY,
                );
                let stop_resp = ui.interact(stop, ui.scope_id().with("debug_stop"), Sense::click());
                paint_card(
                    &p,
                    stop,
                    10,
                    alpha(Color32::WHITE, if stop_resp.hovered() { 15 } else { 8 }),
                    alpha(Color32::WHITE, 15),
                );
                p.text(
                    stop.center(),
                    Align2::CENTER_CENTER,
                    "×",
                    FontId::proportional(14.0),
                    theme::TEXT_SECONDARY,
                );

                let changes = Rect::from_min_size(
                    egui::pos2(rect.right() - 86.0, cy - 16.0),
                    egui::vec2(74.0, 32.0),
                );
                let loc_text = "auth.controller.ts:41";
                p.text(
                    egui::pos2(changes.left() - 16.0, cy),
                    Align2::RIGHT_CENTER,
                    loc_text,
                    FontId::monospace(7.8),
                    theme::TEXT_MUTED,
                );
                p.circle_filled(
                    egui::pos2(changes.left() - 19.0 - loc_text.len() as f32 * 4.5, cy),
                    2.5,
                    theme::RED,
                );
                let changes_resp = pill_button(
                    ui,
                    changes,
                    "3 changes",
                    false,
                    theme::ACCENT,
                    8.2,
                    "debug_changes",
                );
                if continue_clicked {
                    self.stage_mode = StageMode::Tests;
                }
                if stop_resp.clicked() {
                    stop_clicked = true;
                }
                if changes_resp.clicked() {
                    self.stage_mode = StageMode::Git;
                    self.stage_open = true;
                }
                if stop_clicked {
                    self.stage_open = false;
                }
            }
            StageMode::Git => {
                let orb = Rect::from_min_size(
                    egui::pos2(rect.left() + 12.0, cy - 20.0),
                    egui::vec2(40.0, 40.0),
                );
                paint_card(&p, orb, 14, theme::ACCENT, theme::ACCENT_BORDER);
                paint_git_icon(&p, orb.center(), 8.6, Color32::WHITE);
                p.text(
                    egui::pos2(orb.right() + 10.0, cy - 7.0),
                    Align2::LEFT_CENTER,
                    "Git",
                    FontId::proportional(10.3),
                    theme::TEXT,
                );
                p.text(
                    egui::pos2(orb.right() + 10.0, cy + 8.0),
                    Align2::LEFT_CENTER,
                    "feature/auth-flow · 1 ahead",
                    FontId::proportional(7.7),
                    theme::TEXT_MUTED,
                );
                let div_x = orb.right() + 148.0;
                p.line_segment(
                    [
                        egui::pos2(div_x, rect.top() + 15.0),
                        egui::pos2(div_x, rect.bottom() - 15.0),
                    ],
                    Stroke::new(1.0, alpha(Color32::WHITE, 16)),
                );

                let summary_x = div_x + 12.0;
                let g1 = p.layout_no_wrap("+28".to_owned(), FontId::monospace(8.4), theme::MINT);
                let g2 = p.layout_no_wrap(" −3".to_owned(), FontId::monospace(8.4), theme::RED);
                let g3 = p.layout_no_wrap(
                    "  across 3 files".to_owned(),
                    FontId::monospace(7.6),
                    theme::TEXT_MUTED,
                );
                let w1 = g1.size().x;
                let w2 = g2.size().x;
                p.galley(
                    egui::pos2(summary_x, cy - g1.size().y * 0.5),
                    g1,
                    theme::MINT,
                );
                p.galley(
                    egui::pos2(summary_x + w1, cy - g2.size().y * 0.5),
                    g2,
                    theme::RED,
                );
                p.galley(
                    egui::pos2(summary_x + w1 + w2, cy - g3.size().y * 0.5),
                    g3,
                    theme::TEXT_MUTED,
                );

                let commit_w = 112.0;
                let commit = Rect::from_min_size(
                    egui::pos2(rect.right() - commit_w - 12.0, cy - 18.0),
                    egui::vec2(commit_w, 36.0),
                );
                let open_pr = Rect::from_min_size(
                    egui::pos2(commit.left() - 8.0 - 70.0, cy - 17.0),
                    egui::vec2(70.0, 34.0),
                );
                let push = Rect::from_min_size(
                    egui::pos2(open_pr.left() - 5.0 - 58.0, cy - 17.0),
                    egui::vec2(58.0, 34.0),
                );
                let pull = Rect::from_min_size(
                    egui::pos2(push.left() - 5.0 - 52.0, cy - 17.0),
                    egui::vec2(52.0, 34.0),
                );
                pill_button(ui, pull, "Pull", false, theme::ACCENT, 8.3, "git_pull");
                pill_button(ui, push, "Push 1", false, theme::ACCENT, 8.3, "git_push");
                if rect.width() >= 760.0 {
                    pill_button(ui, open_pr, "Open PR", false, theme::ACCENT, 8.3, "git_pr");
                }
                let c_resp = solid_button(
                    ui,
                    commit,
                    "Commit 3 files  ›",
                    theme::ACCENT,
                    8.8,
                    "git_commit_dock",
                );
                if c_resp.clicked() {
                    self.stage_mode = StageMode::Git;
                }
            }
            StageMode::Tests | StageMode::Console => {
                let orb = Rect::from_min_size(
                    egui::pos2(rect.left() + 12.0, cy - 20.0),
                    egui::vec2(40.0, 40.0),
                );
                let orb_resp = ui.interact(orb, ui.scope_id().with("run_orb"), Sense::click());
                paint_card(
                    &p,
                    orb,
                    14,
                    if orb_resp.hovered() {
                        theme::ACCENT_LIGHT
                    } else {
                        theme::ACCENT
                    },
                    theme::ACCENT_BORDER,
                );
                paint_play_icon(&p, orb.center() + egui::vec2(1.0, 0.0), 6.4, Color32::WHITE);
                p.text(
                    egui::pos2(orb.right() + 10.0, cy - 7.0),
                    Align2::LEFT_CENTER,
                    "Run",
                    FontId::proportional(10.3),
                    theme::TEXT,
                );
                p.text(
                    egui::pos2(orb.right() + 10.0, cy + 8.0),
                    Align2::LEFT_CENTER,
                    "dev · auth flow",
                    FontId::proportional(7.7),
                    theme::TEXT_MUTED,
                );
                let div_x = orb.right() + 84.0;
                p.line_segment(
                    [
                        egui::pos2(div_x, rect.top() + 15.0),
                        egui::pos2(div_x, rect.bottom() - 15.0),
                    ],
                    Stroke::new(1.0, alpha(Color32::WHITE, 16)),
                );
                p.circle_filled(egui::pos2(div_x + 20.0, cy), 3.2, theme::MINT);
                p.text(
                    egui::pos2(div_x + 30.0, cy - 7.0),
                    Align2::LEFT_CENTER,
                    "12 tests passing",
                    FontId::proportional(9.2),
                    theme::TEXT,
                );
                p.text(
                    egui::pos2(div_x + 30.0, cy + 8.0),
                    Align2::LEFT_CENTER,
                    "1.24s · just now",
                    FontId::proportional(7.5),
                    theme::TEXT_MUTED,
                );
                let bars = [7.0, 12.0, 18.0, 10.0, 22.0, 14.0, 19.0, 11.0, 15.0];
                for (i, h) in bars.into_iter().enumerate() {
                    let bx = div_x + 144.0 + i as f32 * 5.0;
                    p.rect_filled(
                        Rect::from_min_size(egui::pos2(bx, cy - h * 0.5), egui::vec2(2.7, h)),
                        1,
                        alpha(theme::ACCENT_LIGHT, 190),
                    );
                }
                let commit = Rect::from_min_size(
                    egui::pos2(rect.right() - 126.0, cy - 18.0),
                    egui::vec2(114.0, 36.0),
                );
                let changes = Rect::from_min_size(
                    egui::pos2(commit.left() - 8.0 - 76.0, cy - 16.0),
                    egui::vec2(76.0, 32.0),
                );
                let ch_resp = pill_button(
                    ui,
                    changes,
                    "3 changes",
                    false,
                    theme::ACCENT,
                    8.1,
                    "run_changes",
                );
                solid_button(
                    ui,
                    commit,
                    "Review & commit  ›",
                    theme::ACCENT,
                    8.4,
                    "run_commit",
                );
                if orb_resp.clicked() {
                    self.action_run();
                }
                if ch_resp.clicked() {
                    self.stage_mode = StageMode::Git;
                    self.stage_open = true;
                }
            }
        }
    }

    // ---------------------------------------------------------------- right thread

    fn show_thread(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        paint_panel(&p, rect, 24, theme::BG_PANEL, theme::BORDER);

        let header_h = 58.0;
        let orb = Rect::from_min_size(
            egui::pos2(rect.left() + 14.0, rect.top() + 14.0),
            egui::vec2(30.0, 30.0),
        );
        paint_card(&p, orb, 10, theme::ACCENT, theme::ACCENT_BORDER);
        paint_sparkle(&p, orb.center(), 6.8, Color32::WHITE);
        p.text(
            egui::pos2(orb.right() + 10.0, rect.top() + 19.0),
            Align2::LEFT_TOP,
            "LUMINA",
            FontId::proportional(10.0),
            theme::TEXT,
        );
        p.circle_filled(
            egui::pos2(orb.right() + 14.0, rect.top() + 40.0),
            2.3,
            theme::MINT,
        );
        p.text(
            egui::pos2(orb.right() + 21.0, rect.top() + 40.0),
            Align2::LEFT_CENTER,
            "Live context",
            FontId::proportional(8.0),
            theme::TEXT_MUTED,
        );
        let more2 = Rect::from_min_size(
            egui::pos2(rect.right() - 42.0, rect.top() + 15.0),
            egui::vec2(27.0, 27.0),
        );
        let hist = Rect::from_min_size(
            egui::pos2(more2.left() - 34.0, rect.top() + 15.0),
            egui::vec2(27.0, 27.0),
        );
        paint_card(
            &p,
            hist,
            9,
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 14),
        );
        p.text(
            hist.center(),
            Align2::CENTER_CENTER,
            "↻",
            FontId::proportional(11.0),
            theme::TEXT_MUTED,
        );
        paint_card(
            &p,
            more2,
            9,
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 14),
        );
        p.text(
            more2.center(),
            Align2::CENTER_CENTER,
            "⋯",
            FontId::proportional(11.0),
            theme::TEXT_MUTED,
        );
        p.line_segment(
            [
                egui::pos2(rect.left() + 1.0, rect.top() + header_h),
                egui::pos2(rect.right() - 1.0, rect.top() + header_h),
            ],
            Stroke::new(1.0, alpha(Color32::WHITE, 14)),
        );

        // Composer shell (painted first so child widgets sit on top).
        let composer_h = 106.0;
        let composer = Rect::from_min_max(
            egui::pos2(rect.left() + 12.0, rect.bottom() - composer_h - 10.0),
            egui::pos2(rect.right() - 12.0, rect.bottom() - 10.0),
        );
        paint_card(
            &p,
            composer,
            18,
            Color32::from_rgb(20, 26, 40),
            theme::ACCENT_BORDER,
        );
        let input_rect = Rect::from_min_max(
            egui::pos2(composer.left() + 12.0, composer.top() + 8.0),
            egui::pos2(composer.right() - 12.0, composer.top() + 36.0),
        );
        let input_resp = ui.put(
            input_rect,
            egui::TextEdit::singleline(&mut self.ai_input)
                .frame(egui::Frame::NONE)
                .hint_text("Ask, explain, or change something…")
                .font(FontId::proportional(10.2))
                .text_color(theme::TEXT)
                .margin(Margin::ZERO),
        );
        let send_clicked = self.ai_input.len() > 0
            && input_resp.lost_focus()
            && ui.input(|i| i.key_pressed(Key::Enter));
        // Input controls row.
        let row_c = egui::pos2(composer.left() + 24.0, composer.bottom() - 24.0);
        paint_card(
            &p,
            Rect::from_center_size(row_c, egui::vec2(26.0, 26.0)),
            8,
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 14),
        );
        p.text(
            row_c,
            Align2::CENTER_CENTER,
            "+",
            FontId::proportional(14.0),
            theme::TEXT_SECONDARY,
        );
        let ctx_pill = Rect::from_min_size(
            egui::pos2(row_c.x + 21.0, row_c.y - 13.0),
            egui::vec2(116.0, 26.0),
        );
        paint_chip(
            &p,
            ctx_pill,
            theme::ACCENT_SOFT,
            theme::ACCENT_BORDER,
            "AI  auth.controller.ts",
            theme::ACCENT_LIGHT,
            7.4,
            true,
        );
        p.text(
            egui::pos2(composer.right() - 45.0, row_c.y),
            Align2::RIGHT_CENTER,
            "Agent",
            FontId::proportional(8.4),
            theme::TEXT_MUTED,
        );
        let send_rect = Rect::from_center_size(
            egui::pos2(composer.right() - 24.0, row_c.y),
            egui::vec2(30.0, 30.0),
        );
        let send_resp = ui.interact(send_rect, ui.scope_id().with("thread_send"), Sense::click());
        paint_card(
            &p,
            send_rect,
            10,
            if send_resp.hovered() {
                theme::ACCENT_LIGHT
            } else {
                theme::ACCENT
            },
            theme::ACCENT_BORDER,
        );
        p.text(
            send_rect.center(),
            Align2::CENTER_CENTER,
            "→",
            FontId::proportional(11.0),
            Color32::WHITE,
        );
        if send_resp.clicked() || send_clicked {
            if !self.ai_input.trim().is_empty() {
                self.ai_input.clear();
            }
        }

        let body_rect = Rect::from_min_max(
            egui::pos2(rect.left() + 10.0, rect.top() + header_h + 3.0),
            egui::pos2(rect.right() - 10.0, composer.top() - 8.0),
        );
        let mut thread_ui = ui.new_child(
            UiBuilder::new()
                .id_salt("lumina_thread_body")
                .max_rect(body_rect)
                .layout(Layout::top_down(Align::Min)),
        );
        thread_ui.set_clip_rect(body_rect);
        ScrollArea::vertical()
            .id_salt("thread_scroll")
            .auto_shrink([false, false])
            .show(&mut thread_ui, |ui| {
                ui.spacing_mut().item_spacing = egui::vec2(0.0, 7.0);
                ui.set_width(ui.available_width());
                self.show_thread_content(ui);
            });
    }

    fn show_thread_content(&mut self, ui: &mut Ui) {
        // User intent.
        thread_card(
            ui,
            Color32::from_rgba_unmultiplied(54, 46, 125, 96),
            Color32::from_rgba_unmultiplied(145, 132, 255, 58),
            17,
            11,
            |ui| {
                ui.label(RichText::new("YOU").size(7.2).color(theme::ACCENT_LIGHT));
                ui.add_space(4.0);
                ui.add(
                    egui::Label::new(
                        RichText::new("Refactor login to handle expired sessions and add tests.")
                            .size(10.8)
                            .color(theme::TEXT),
                    )
                    .wrap(),
                );
            },
        );

        // Assistant intro.
        ui.add_space(2.0);
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = 8.0;
            let (r, _) = ui.allocate_exact_size(egui::vec2(23.0, 23.0), Sense::hover());
            paint_card(ui.painter(), r, 8, theme::ACCENT_SOFT, theme::ACCENT_BORDER);
            paint_sparkle(ui.painter(), r.center(), 5.0, theme::ACCENT_LIGHT);
            ui.add(
                egui::Label::new(
                    RichText::new("I found a clean path through session.ts. Here’s the plan:")
                        .size(9.8)
                        .color(theme::TEXT_SECONDARY),
                )
                .wrap(),
            );
        });

        // Plan steps.
        ui.add_space(2.0);
        for (i, (mark, color, text)) in [
            ("✓", theme::MINT, "Mapped expiry paths across 3 files"),
            ("✓", theme::MINT, "Drafted a safer login sequence"),
            ("●", theme::ACCENT_LIGHT, "Prepared 3 regression tests"),
        ]
        .into_iter()
        .enumerate()
        {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = 8.0;
                ui.add_space(10.0);
                ui.add(egui::Label::new(RichText::new(mark).size(9.2).color(color)));
                ui.add(
                    egui::Label::new(RichText::new(text).size(9.2).color(if i == 2 {
                        theme::TEXT
                    } else {
                        theme::TEXT_SECONDARY
                    }))
                    .wrap(),
                );
            });
        }

        // Change card.
        ui.add_space(3.0);
        let change_card = thread_card_frame(ui, theme::BG_EDITOR, alpha(Color32::WHITE, 26));
        change_card.show(ui, |ui| {
            let w = ui.available_width();
            ui.set_width(w);
            ui.add_space(8.0);
            ui.horizontal(|ui| {
                ui.add_space(9.0);
                ui.add(egui::Label::new(
                    RichText::new("TS").monospace().size(7.4).color(theme::BLUE),
                ));
                ui.add_space(5.0);
                ui.add(egui::Label::new(
                    RichText::new("session.ts")
                        .monospace()
                        .size(9.0)
                        .color(theme::TEXT_SECONDARY),
                ));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.add_space(9.0);
                    ui.add(egui::Label::new(
                        RichText::new("+6").monospace().size(8.0).color(theme::MINT),
                    ));
                    ui.add(egui::Label::new(
                        RichText::new("−2").monospace().size(8.0).color(theme::RED),
                    ));
                });
            });
            ui.add_space(4.0);
            let diff = [
                ("−", "if (!session) return null;", -1i8),
                ("+", "if (!session || session.expired) {", 1),
                ("+", "  await revokeSession(session.id);", 1),
                ("+", "  return null;", 1),
                ("+", "}", 1),
            ];
            for (sign, text, kind) in diff {
                let fill = if kind > 0 {
                    Color32::from_rgba_unmultiplied(80, 200, 158, 17)
                } else {
                    Color32::from_rgba_unmultiplied(255, 104, 122, 15)
                };
                egui::Frame::NONE
                    .fill(fill)
                    .inner_margin(Margin::symmetric(9, 1))
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.add(egui::Label::new(
                            RichText::new(format!("{sign}  {text}"))
                                .monospace()
                                .size(8.0)
                                .color(if kind > 0 {
                                    Color32::from_rgb(0xc3, 0xd9, 0xd2)
                                } else {
                                    Color32::from_rgb(0xd5, 0xb8, 0xbe)
                                }),
                        ));
                    });
            }
            ui.add_space(6.0);
            let w = ui.available_width();
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = 6.0;
                ui.add_space(7.0);
                let apply = egui::Button::new(
                    RichText::new("✓  Apply change")
                        .size(8.8)
                        .color(Color32::WHITE),
                )
                .fill(theme::ACCENT)
                .stroke(Stroke::new(1.0, theme::ACCENT_BORDER))
                .corner_radius(9)
                .min_size(egui::vec2((w * 0.57).max(80.0), 27.0));
                if ui.add(apply).clicked() {
                    self.stage_mode = StageMode::Git;
                    self.stage_open = true;
                }
                let compare = egui::Button::new(
                    RichText::new("Compare")
                        .size(8.2)
                        .color(theme::TEXT_SECONDARY),
                )
                .fill(Color32::from_rgba_unmultiplied(255, 255, 255, 9))
                .stroke(Stroke::new(1.0, alpha(Color32::WHITE, 16)))
                .corner_radius(9)
                .min_size(egui::vec2((w * 0.30).max(54.0), 27.0));
                let _ = ui.add(compare);
                ui.add_space(7.0);
            });
            ui.add_space(7.0);
        });

        // Impact preview.
        thread_card(
            ui,
            alpha(Color32::WHITE, 6),
            alpha(Color32::WHITE, 12),
            15,
            9,
            |ui| {
                ui.horizontal(|ui| {
                    ui.label(
                        RichText::new("IMPACT PREVIEW")
                            .size(7.2)
                            .color(theme::TEXT_MUTED),
                    );
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(RichText::new("3 files").size(7.2).color(theme::TEXT_FAINT));
                    });
                });
                ui.add_space(5.0);
                for (name, delta, color) in [
                    ("auth.controller.ts", "+4  −1", theme::MINT),
                    ("auth.test.ts", "+18", theme::MINT),
                ] {
                    ui.horizontal(|ui| {
                        ui.add(egui::Label::new(
                            RichText::new("TS").monospace().size(7.0).color(theme::BLUE),
                        ));
                        ui.add_space(4.0);
                        ui.add(egui::Label::new(
                            RichText::new(name)
                                .monospace()
                                .size(8.0)
                                .color(theme::TEXT_SECONDARY),
                        ));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            ui.add(egui::Label::new(
                                RichText::new(delta).monospace().size(7.7).color(color),
                            ));
                        });
                    });
                }
            },
        );

        // Suggested next actions.
        ui.add_space(3.0);
        ui.label(
            RichText::new("SUGGESTED NEXT")
                .size(7.2)
                .color(theme::TEXT_MUTED),
        );
        ui.add_space(3.0);
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing = egui::vec2(6.0, 5.0);
            let add = egui::Button::new(
                RichText::new("Add rate limiting")
                    .size(8.0)
                    .color(theme::TEXT_SECONDARY),
            )
            .fill(Color32::from_rgba_unmultiplied(255, 255, 255, 8))
            .stroke(Stroke::new(1.0, alpha(Color32::WHITE, 15)))
            .corner_radius(8)
            .min_size(egui::vec2(0.0, 24.0));
            let _ = ui.add(add);
            let run = egui::Button::new(
                RichText::new("Run tests after apply")
                    .size(8.0)
                    .color(theme::TEXT_SECONDARY),
            )
            .fill(Color32::from_rgba_unmultiplied(255, 255, 255, 8))
            .stroke(Stroke::new(1.0, alpha(Color32::WHITE, 15)))
            .corner_radius(8)
            .min_size(egui::vec2(0.0, 24.0));
            let _ = ui.add(run);
        });
    }

    // ---------------------------------------------------------------- about

    fn show_about_window(&mut self, ctx: &egui::Context) {
        if !self.show_about {
            return;
        }
        egui::Window::new("About LUMINA")
            .open(&mut self.show_about)
            .collapsible(false)
            .resizable(false)
            .anchor(egui::Align2::CENTER_CENTER, [0.0, 0.0])
            .frame(
                egui::Frame::NONE
                    .fill(theme::BG_PANEL)
                    .corner_radius(18)
                    .stroke(Stroke::new(1.0, theme::BORDER_STRONG))
                    .inner_margin(Margin::same(18)),
            )
            .show(ctx, |ui| {
                ui.vertical_centered(|ui| {
                    ui.label(
                        RichText::new("LUMINA")
                            .size(24.0)
                            .color(theme::ACCENT_LIGHT),
                    );
                    ui.label(format!("Code IDE · v{}", env!("CARGO_PKG_VERSION")));
                    ui.add_space(6.0);
                    ui.label(
                        RichText::new("Rust + egui / eframe · Windows & macOS")
                            .size(10.5)
                            .color(theme::TEXT_MUTED),
                    );
                    ui.add_space(6.0);
                    ui.label(
                        RichText::new("MIT License")
                            .size(9.5)
                            .color(theme::TEXT_FAINT),
                    );
                });
            });
    }
}

impl eframe::App for CodeIdeApp {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        self.terminal.poll(&ctx);
        self.handle_shortcuts(&ctx);

        let screen = ui.max_rect();
        self.show_orca_shell(ui, screen);
        self.show_about_window(&ctx);
        self.maybe_capture_screenshot(&ctx);
    }
}

// ---------------------------------------------------------------- paint helpers

fn shortcut(key: &str) -> String {
    if cfg!(target_os = "macos") {
        format!("⌘ {key}")
    } else {
        format!("Ctrl {key}")
    }
}

fn alpha(color: Color32, a: u8) -> Color32 {
    Color32::from_rgba_unmultiplied(color.r(), color.g(), color.b(), a)
}

fn paint_glow(p: &egui::Painter, center: Pos2, radius: f32, color: Color32) {
    for i in 0..8 {
        let t = i as f32 / 7.0;
        let r = radius * (1.0 - 0.105 * i as f32);
        let a = (color.a() as f32 * (0.06 + 0.11 * t)).min(255.0) as u8;
        p.circle_filled(
            center,
            r,
            Color32::from_rgba_unmultiplied(color.r(), color.g(), color.b(), a),
        );
    }
}

fn paint_app_background(ui: &mut Ui, screen: Rect) {
    let p = ui.painter().clone();
    p.rect_filled(screen, 0.0, theme::BG_ROOT);
    paint_glow(
        &p,
        egui::pos2(screen.right() - screen.width() * 0.22, screen.top() + 60.0),
        screen.width() * 0.42,
        Color32::from_rgba_unmultiplied(104, 83, 255, 48),
    );
    paint_glow(
        &p,
        egui::pos2(screen.left() + 100.0, screen.bottom() - 50.0),
        screen.width() * 0.36,
        Color32::from_rgba_unmultiplied(31, 133, 149, 34),
    );

    // Fine tech grid behind the floating panels.
    let grid = Color32::from_rgba_unmultiplied(164, 180, 220, 7);
    let step = 48.0;
    let mut x = screen.left() + step;
    while x < screen.right() {
        p.line_segment(
            [egui::pos2(x, screen.top()), egui::pos2(x, screen.bottom())],
            Stroke::new(1.0, grid),
        );
        x += step;
    }
    let mut y = screen.top() + step;
    while y < screen.bottom() {
        p.line_segment(
            [egui::pos2(screen.left(), y), egui::pos2(screen.right(), y)],
            Stroke::new(1.0, grid),
        );
        y += step;
    }
    p.circle_stroke(
        egui::pos2(screen.right() - 360.0, screen.top() + 210.0),
        248.0,
        Stroke::new(1.0, alpha(theme::ACCENT_LIGHT, 20)),
    );
    p.circle_stroke(
        egui::pos2(screen.right() - 360.0, screen.top() + 210.0),
        172.0,
        Stroke::new(1.0, alpha(theme::ACCENT_LIGHT, 15)),
    );
}

fn paint_panel(p: &egui::Painter, rect: Rect, radius: u8, fill: Color32, stroke: Color32) {
    let shadow = egui::Shadow {
        offset: [0, 14],
        blur: 34,
        spread: 0,
        color: Color32::from_rgba_unmultiplied(0, 0, 0, 92),
    };
    p.add(shadow.as_shape(rect, CornerRadius::same(radius)));
    p.rect_filled(rect, CornerRadius::same(radius), fill);
    p.rect_stroke(
        rect,
        CornerRadius::same(radius),
        Stroke::new(1.0, stroke),
        StrokeKind::Inside,
    );
    p.line_segment(
        [
            egui::pos2(rect.left() + radius as f32, rect.top() + 1.0),
            egui::pos2(rect.right() - radius as f32, rect.top() + 1.0),
        ],
        Stroke::new(1.0, alpha(Color32::WHITE, 16)),
    );
}

fn paint_card(p: &egui::Painter, rect: Rect, radius: u8, fill: Color32, stroke: Color32) {
    p.rect_filled(rect, CornerRadius::same(radius), fill);
    if stroke != Color32::TRANSPARENT {
        p.rect_stroke(
            rect,
            CornerRadius::same(radius),
            Stroke::new(1.0, stroke),
            StrokeKind::Inside,
        );
    }
}

fn paint_chip(
    p: &egui::Painter,
    rect: Rect,
    fill: Color32,
    stroke: Color32,
    text: &str,
    text_color: Color32,
    font_size: f32,
    mono: bool,
) {
    let radius = CornerRadius::same((rect.height() * 0.34).clamp(5.0, 12.0) as u8);
    p.rect_filled(rect, radius, fill);
    if stroke != Color32::TRANSPARENT {
        p.rect_stroke(rect, radius, Stroke::new(1.0, stroke), StrokeKind::Inside);
    }
    let font = if mono {
        FontId::monospace(font_size)
    } else {
        FontId::proportional(font_size)
    };
    p.text(rect.center(), Align2::CENTER_CENTER, text, font, text_color);
}

fn paint_keycap(p: &egui::Painter, rect: Rect, text: &str) {
    paint_card(
        p,
        rect,
        6,
        alpha(Color32::WHITE, 14),
        alpha(Color32::WHITE, 25),
    );
    p.text(
        rect.center(),
        Align2::CENTER_CENTER,
        text,
        FontId::monospace(7.0),
        theme::TEXT_SECONDARY,
    );
}

fn paint_file_tile(p: &egui::Painter, rect: Rect, label: &str, color: Color32) {
    // File-type glyphs are intentionally borderless; only the colored type mark is shown.
    p.text(
        rect.center(),
        Align2::CENTER_CENTER,
        label,
        FontId::monospace((rect.height() * 0.48).clamp(7.0, 10.0)),
        color,
    );
}

fn paint_folder_icon(p: &egui::Painter, rect: Rect, open: bool, color: Color32) {
    let top = Rect::from_min_size(
        rect.min + egui::vec2(0.0, 0.0),
        egui::vec2(rect.width() * 0.62, 2.5),
    );
    p.rect_filled(top, 1.0, alpha(color, if open { 210 } else { 130 }));
    let body = Rect::from_min_size(
        rect.min + egui::vec2(0.0, 2.0),
        egui::vec2(rect.width(), rect.height() - 2.0),
    );
    p.rect_filled(body, 2.0, alpha(color, if open { 94 } else { 52 }));
    p.rect_stroke(
        body,
        2.0,
        Stroke::new(1.0, alpha(color, 180)),
        StrokeKind::Inside,
    );
}

fn char_to_byte_index(text: &str, char_idx: usize) -> usize {
    text.char_indices()
        .nth(char_idx)
        .map(|(byte_idx, _)| byte_idx)
        .unwrap_or(text.len())
}

fn char_index_of_line_end(text: &str, line_idx: usize) -> usize {
    let mut cursor = 0usize;
    for (i, line) in text.split('\n').enumerate() {
        if i == line_idx {
            return cursor + line.chars().count();
        }
        cursor += line.chars().count() + 1;
    }
    text.chars().count()
}

fn show_code_editor(
    ui: &mut Ui,
    rect: Rect,
    content: &mut String,
    language: Language,
    font_size: f32,
    palette: &Palette,
    galley_cache: &mut Option<(u64, Arc<egui::Galley>)>,
    editor_id: egui::Id,
    line_offset: usize,
    cursor_line: &mut usize,
    cursor_col: &mut usize,
    breakpoint_row: Option<usize>,
    paused_row: Option<usize>,
    inline_hint: Option<&str>,
    initial_cursor: Option<usize>,
) {
    if rect.width() < 120.0 || rect.height() < 60.0 {
        return;
    }

    let enter_pressed = ui.input(|i| {
        i.events.iter().any(|event| {
            matches!(
                event,
                egui::Event::Key { key: Key::Enter, pressed: true, modifiers, .. }
                    if !modifiers.ctrl && !modifiers.command && !modifiers.alt
            )
        })
    });
    let tab_pressed = ui.input(|i| {
        i.events.iter().any(|event| {
            matches!(
                event,
                egui::Event::Key { key: Key::Tab, pressed: true, modifiers, .. }
                    if !modifiers.shift && !modifiers.ctrl && !modifiers.command && !modifiers.alt
            )
        })
    });
    let close_curly_pressed = ui.input(|i| {
        i.events.iter().any(|event| {
            matches!(
                event,
                egui::Event::Key { key: Key::CloseCurlyBracket, pressed: true, modifiers, .. }
                    if !modifiers.ctrl && !modifiers.command && !modifiers.alt
            )
        })
    });

    // A fixed gutter: line numbers are painted from the TextEdit galley below, so they stay
    // vertically synchronized while horizontal scrolling only affects the code viewport.
    let p = ui.painter().clone();
    let gutter_w = 54.0;
    let gutter_rect = Rect::from_min_max(
        egui::pos2(rect.left() + 1.0, rect.top() + 1.0),
        egui::pos2(rect.left() + gutter_w, rect.bottom() - 1.0),
    );
    p.rect_filled(gutter_rect, 0.0, theme::BG_EDITOR);
    p.line_segment(
        [
            egui::pos2(gutter_rect.right(), gutter_rect.top()),
            egui::pos2(gutter_rect.right(), gutter_rect.bottom()),
        ],
        Stroke::new(1.0, alpha(Color32::WHITE, 10)),
    );

    let code_rect = Rect::from_min_max(
        egui::pos2(rect.left() + gutter_w, rect.top() + 4.0),
        egui::pos2(rect.right() - 2.0, rect.bottom() - 4.0),
    );
    let mut code_ui = ui.new_child(
        UiBuilder::new()
            .id_salt(("code_viewport", editor_id))
            .max_rect(code_rect)
            .layout(Layout::top_down(Align::Min)),
    );
    code_ui.set_clip_rect(code_rect);
    code_ui.spacing_mut().item_spacing = egui::vec2(0.0, 0.0);

    let font_id = theme::editor_font(font_size);
    let layout_font = font_id.clone();
    let mut layouter =
        move |ui: &egui::Ui, buf: &dyn egui::TextBuffer, _wrap_width: f32| -> Arc<egui::Galley> {
            let text = buf.as_str();
            let key = galley_key(text, language, layout_font.size);
            if let Some((cached_key, galley)) = galley_cache.as_ref() {
                if *cached_key == key {
                    return galley.clone();
                }
            }
            let mut job = highlight::highlight(text, language, layout_font.clone(), palette);
            job.wrap.max_width = f32::INFINITY;
            let galley = ui.fonts_mut(|f| f.layout_job(job));
            *galley_cache = Some((key, galley.clone()));
            galley
        };

    if let Some(cursor_idx) = initial_cursor {
        let mut state = egui::text_edit::TextEditState::default();
        state
            .cursor
            .set_char_range(Some(egui::text::CCursorRange::one(
                egui::text::CCursor::new(cursor_idx),
            )));
        state.store(ui.ctx(), editor_id);
    }

    let mut output = ScrollArea::both()
        .id_salt(("editor_scroll", editor_id))
        .auto_shrink([false, false])
        .animated(true)
        .show(&mut code_ui, |ui| {
            egui::TextEdit::multiline(content)
                .id(editor_id)
                .code_editor()
                .cursor_at_end(false)
                .frame(egui::Frame::NONE)
                .margin(Margin {
                    left: 10,
                    right: 16,
                    top: 8,
                    bottom: 10,
                })
                .desired_width(f32::INFINITY)
                .min_size(egui::vec2(0.0, (code_rect.height() - 8.0).max(1.0)))
                .desired_rows(1)
                .layouter(&mut layouter)
                .show(ui)
        })
        .inner;

    if let Some(range) = output.cursor_range {
        let idx = range.primary.index.0;
        let (line, col) = line_col_of(content, idx);
        *cursor_line = line;
        *cursor_col = col;
    }

    // Rider-like indentation: Tab inserts two spaces, Enter keeps the current indentation and
    // adds one level after an opening block, and typing a closing brace at line start dedents.
    let mut new_cursor_idx: Option<usize> = None;
    if let Some(range) = output.cursor_range {
        let cursor = range.primary.index.0;
        let chars: Vec<char> = content.chars().collect();
        let cur = cursor.min(chars.len());
        if tab_pressed {
            if cur > 0 && chars[cur - 1] == '\t' {
                let byte = char_to_byte_index(content, cur - 1);
                content.replace_range(byte..byte + 1, "  ");
                new_cursor_idx = Some(cur + 1);
            }
        } else if close_curly_pressed {
            if cur > 0 && chars[cur - 1] == '}' {
                let line_start = chars[..cur - 1]
                    .iter()
                    .rposition(|&c| c == '\n')
                    .map(|i| i + 1)
                    .unwrap_or(0);
                if chars[line_start..cur - 1]
                    .iter()
                    .all(|c| *c == ' ' || *c == '\t')
                {
                    let mut remove = 0usize;
                    while remove < 2
                        && line_start + remove < cur - 1
                        && chars[line_start + remove] == ' '
                    {
                        remove += 1;
                    }
                    if remove > 0 {
                        let start_byte = char_to_byte_index(content, line_start);
                        let end_byte = char_to_byte_index(content, line_start + remove);
                        content.replace_range(start_byte..end_byte, "");
                        new_cursor_idx = Some(cur - remove);
                    }
                }
            }
        } else if enter_pressed {
            if cur > 0 && chars[cur - 1] == '\n' {
                let prev_line_end = cur - 1;
                let prev_line_start = chars[..prev_line_end]
                    .iter()
                    .rposition(|&c| c == '\n')
                    .map(|i| i + 1)
                    .unwrap_or(0);
                let prev_line: String = chars[prev_line_start..prev_line_end].iter().collect();
                let base_indent: String = prev_line
                    .chars()
                    .take_while(|c| *c == ' ' || *c == '\t')
                    .collect();
                let trimmed = prev_line.trim_end();
                let extra = if trimmed.ends_with('{')
                    || trimmed.ends_with('(')
                    || trimmed.ends_with('[')
                    || trimmed.ends_with(':')
                {
                    "  "
                } else {
                    ""
                };
                let indent = format!("{base_indent}{extra}");
                if !indent.is_empty() {
                    let byte = char_to_byte_index(content, cur);
                    content.insert_str(byte, &indent);
                    new_cursor_idx = Some(cur + indent.chars().count());
                }
            }
        }
    }
    if let Some(idx) = new_cursor_idx {
        let range = egui::text::CCursorRange::one(egui::text::CCursor::new(idx));
        output.state.cursor.set_char_range(Some(range));
        output.state.store(ui.ctx(), output.response.id);
        output.cursor_range = Some(range);
        let (line, col) = line_col_of(content, idx);
        *cursor_line = line;
        *cursor_col = col;
        ui.ctx().request_repaint();
    }

    let active_row = cursor_line.saturating_sub(1);
    let gutter_clip = Rect::from_min_max(
        egui::pos2(rect.left() + 1.0, rect.top()),
        egui::pos2(gutter_rect.right(), rect.bottom()),
    );
    let gutter_painter = ui.painter().with_clip_rect(gutter_clip);
    let code_clip = Rect::from_min_max(
        egui::pos2(code_rect.left(), rect.top()),
        egui::pos2(code_rect.right(), rect.bottom()),
    );
    let code_painter = ui.painter().with_clip_rect(code_clip);

    for (row_idx, placed_row) in output.galley.rows.iter().enumerate() {
        let row_rect = placed_row.rect();
        let y = output.galley_pos.y + row_rect.top();
        let height = row_rect.height().max(font_size + 4.0);
        let center_y = y + height * 0.5;
        if center_y < rect.top() - height || center_y > rect.bottom() + height {
            continue;
        }
        let paused = paused_row == Some(row_idx);
        let active = active_row == row_idx;
        let line_color = if paused {
            theme::AMBER
        } else if active {
            theme::ACCENT_LIGHT
        } else {
            theme::GUTTER_TEXT
        };

        if active && !paused {
            gutter_painter.rect_filled(
                Rect::from_min_size(
                    egui::pos2(rect.left() + 1.0, y),
                    egui::vec2(gutter_w - 1.0, height),
                ),
                3,
                alpha(theme::ACCENT, 22),
            );
            code_painter.rect_filled(
                Rect::from_min_size(
                    egui::pos2(code_rect.left(), y),
                    egui::vec2(code_rect.width(), height),
                ),
                3,
                alpha(theme::ACCENT, 11),
            );
        }
        if paused {
            gutter_painter.rect_filled(
                Rect::from_min_size(
                    egui::pos2(rect.left() + 1.0, y),
                    egui::vec2(gutter_w - 1.0, height),
                ),
                3,
                alpha(theme::AMBER, 34),
            );
            gutter_painter.rect_filled(
                Rect::from_min_size(egui::pos2(rect.left() + 1.0, y), egui::vec2(2.0, height)),
                1,
                theme::AMBER,
            );
            code_painter.rect_filled(
                Rect::from_min_size(
                    egui::pos2(code_rect.left(), y),
                    egui::vec2(code_rect.width(), height),
                ),
                3,
                alpha(theme::AMBER, 13),
            );
        }

        let line_num = line_offset + row_idx + 1;
        gutter_painter.text(
            egui::pos2(rect.left() + 43.0, center_y),
            Align2::RIGHT_CENTER,
            line_num.to_string(),
            FontId::monospace(9.2),
            line_color,
        );
        if breakpoint_row == Some(row_idx) {
            gutter_painter.circle_filled(egui::pos2(rect.left() + 13.0, center_y), 3.2, theme::RED);
        }
        if paused {
            if let Some(hint) = inline_hint {
                let hint_w = (hint.len() as f32 * 5.0 + 18.0).clamp(82.0, 190.0);
                let hint_rect = Rect::from_min_size(
                    egui::pos2(output.galley_pos.x + row_rect.right() + 8.0, y + 2.0),
                    egui::vec2(hint_w, (height - 4.0).max(16.0)),
                );
                if hint_rect.left() > code_rect.left()
                    && hint_rect.right() < code_rect.right() - 8.0
                {
                    paint_chip(
                        &code_painter,
                        hint_rect,
                        theme::AMBER_SOFT,
                        alpha(theme::AMBER, 45),
                        hint,
                        theme::AMBER,
                        7.4,
                        true,
                    );
                }
            }
        }
    }
}

fn paint_sparkle(p: &egui::Painter, center: Pos2, r: f32, color: Color32) {
    let thin = Stroke::new((r * 0.20).clamp(0.9, 1.4), color);
    p.line_segment(
        [center + egui::vec2(0.0, -r), center + egui::vec2(0.0, r)],
        thin,
    );
    p.line_segment(
        [
            center + egui::vec2(-r * 0.78, 0.0),
            center + egui::vec2(r * 0.78, 0.0),
        ],
        thin,
    );
    let q = r * 0.36;
    p.line_segment(
        [center + egui::vec2(-q, -q), center + egui::vec2(q, q)],
        thin,
    );
    p.line_segment(
        [center + egui::vec2(-q, q), center + egui::vec2(q, -q)],
        thin,
    );
    p.circle_filled(center, (r * 0.17).max(0.8), Color32::WHITE);
}

fn paint_git_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new((size * 0.16).clamp(1.0, 1.7), color);
    let a = center + egui::vec2(-size * 0.28, -size * 0.34);
    let b = center + egui::vec2(-size * 0.28, size * 0.34);
    let c = center + egui::vec2(size * 0.30, -size * 0.10);
    p.line_segment([a, b], stroke);
    p.line_segment([a, c], stroke);
    let node = (size * 0.19).max(1.5);
    p.circle_filled(a, node, color);
    p.circle_filled(b, node, color);
    p.circle_filled(c, node, color);
}

fn paint_split_icon(p: &egui::Painter, rect: Rect, color: Color32) {
    let stroke = Stroke::new(1.15, color);
    p.rect_stroke(rect, CornerRadius::same(2), stroke, StrokeKind::Inside);
    let x = rect.center().x;
    p.line_segment(
        [
            egui::pos2(x, rect.top() + 1.0),
            egui::pos2(x, rect.bottom() - 1.0),
        ],
        stroke,
    );
}

fn paint_play_icon(p: &egui::Painter, center: Pos2, r: f32, color: Color32) {
    let a = center + egui::vec2(-r * 0.58, -r);
    let b = center + egui::vec2(r * 0.92, 0.0);
    let c = center + egui::vec2(-r * 0.58, r);
    p.add(egui::Shape::convex_polygon(
        vec![a, b, c],
        color,
        Stroke::NONE,
    ));
}

fn paint_module(p: &egui::Painter, rect: Rect, title: &str, meta: &str) {
    paint_card(p, rect, 15, Color32::from_rgb(16, 21, 32), theme::BORDER);
    p.text(
        egui::pos2(rect.left() + 10.0, rect.top() + 8.0),
        Align2::LEFT_TOP,
        title,
        FontId::proportional(7.7),
        theme::TEXT_MUTED,
    );
    if !meta.is_empty() {
        p.text(
            egui::pos2(rect.right() - 10.0, rect.top() + 8.0),
            Align2::RIGHT_TOP,
            meta,
            FontId::monospace(7.2),
            theme::TEXT_MUTED,
        );
    }
}

fn paint_git_file_row(
    p: &egui::Painter,
    rect: Rect,
    name: &str,
    add: &str,
    del: &str,
    checked: bool,
    selected: bool,
) {
    if selected {
        paint_card(p, rect, 7, alpha(theme::ACCENT, 34), theme::ACCENT_BORDER);
    }
    let cc = egui::pos2(rect.left() + 10.0, rect.center().y);
    if checked {
        p.circle_filled(cc, 5.5, Color32::from_rgba_unmultiplied(94, 216, 174, 30));
        p.circle_stroke(cc, 5.5, Stroke::new(1.0, alpha(theme::MINT, 100)));
        p.text(
            cc,
            Align2::CENTER_CENTER,
            "✓",
            FontId::proportional(7.0),
            theme::MINT,
        );
    } else {
        p.circle_stroke(cc, 5.5, Stroke::new(1.0, Color32::from_rgb(79, 92, 112)));
    }
    p.text(
        egui::pos2(rect.left() + 21.0, rect.center().y),
        Align2::LEFT_CENTER,
        name,
        FontId::proportional(8.8),
        if selected {
            theme::TEXT
        } else {
            theme::TEXT_SECONDARY
        },
    );
    let mut dx = rect.right() - 7.0;
    if !del.is_empty() {
        p.text(
            egui::pos2(dx, rect.center().y),
            Align2::RIGHT_CENTER,
            del,
            FontId::monospace(7.2),
            theme::RED,
        );
        dx -= 17.0;
    }
    p.text(
        egui::pos2(dx, rect.center().y),
        Align2::RIGHT_CENTER,
        add,
        FontId::monospace(7.2),
        theme::MINT,
    );
}

fn pill_button(
    ui: &Ui,
    rect: Rect,
    label: &str,
    active: bool,
    accent: Color32,
    font_size: f32,
    id_salt: &str,
) -> egui::Response {
    let resp = ui.interact(rect, ui.scope_id().with(("pill", id_salt)), Sense::click());
    let hovered = resp.hovered();
    let (fill, stroke, text) = if active {
        (alpha(accent, 36), alpha(accent, 84), theme::TEXT)
    } else if hovered {
        (
            alpha(Color32::WHITE, 15),
            alpha(Color32::WHITE, 24),
            theme::TEXT,
        )
    } else {
        (
            alpha(Color32::WHITE, 7),
            alpha(Color32::WHITE, 13),
            theme::TEXT_SECONDARY,
        )
    };
    paint_card(
        ui.painter(),
        rect,
        (rect.height() * 0.32).clamp(6.0, 11.0) as u8,
        fill,
        stroke,
    );
    ui.painter().text(
        rect.center(),
        Align2::CENTER_CENTER,
        label,
        FontId::proportional(font_size),
        text,
    );
    resp
}

fn pill_button_painter(
    p: &egui::Painter,
    rect: Rect,
    label: &str,
    active: bool,
    accent: Color32,
    font_size: f32,
) {
    let _ = active;
    paint_card(
        p,
        rect,
        (rect.height() * 0.32).clamp(6.0, 11.0) as u8,
        alpha(Color32::WHITE, 8),
        alpha(Color32::WHITE, 14),
    );
    p.text(
        rect.center(),
        Align2::CENTER_CENTER,
        label,
        FontId::proportional(font_size),
        theme::TEXT_SECONDARY,
    );
    let _ = accent;
}

fn solid_button(
    ui: &Ui,
    rect: Rect,
    label: &str,
    accent: Color32,
    font_size: f32,
    id_salt: &str,
) -> egui::Response {
    let resp = ui.interact(rect, ui.scope_id().with(("solid", id_salt)), Sense::click());
    let fill = if resp.hovered() {
        alpha(accent, 245)
    } else {
        accent
    };
    let shadow = egui::Shadow {
        offset: [0, 5],
        blur: 13,
        spread: 0,
        color: alpha(accent, 75),
    };
    ui.painter().add(shadow.as_shape(
        rect,
        CornerRadius::same((rect.height() * 0.32).clamp(6.0, 11.0) as u8),
    ));
    paint_card(
        ui.painter(),
        rect,
        (rect.height() * 0.32).clamp(6.0, 11.0) as u8,
        fill,
        alpha(Color32::WHITE, 42),
    );
    ui.painter().text(
        rect.center(),
        Align2::CENTER_CENTER,
        label,
        FontId::proportional(font_size),
        Color32::WHITE,
    );
    resp
}

fn solid_button_painter(
    p: &egui::Painter,
    rect: Rect,
    label: &str,
    accent: Color32,
    font_size: f32,
) {
    let shadow = egui::Shadow {
        offset: [0, 5],
        blur: 13,
        spread: 0,
        color: alpha(accent, 75),
    };
    p.add(shadow.as_shape(
        rect,
        CornerRadius::same((rect.height() * 0.32).clamp(6.0, 11.0) as u8),
    ));
    paint_card(
        p,
        rect,
        (rect.height() * 0.32).clamp(6.0, 11.0) as u8,
        accent,
        alpha(Color32::WHITE, 42),
    );
    p.text(
        rect.center(),
        Align2::CENTER_CENTER,
        label,
        FontId::proportional(font_size),
        Color32::WHITE,
    );
}

fn thread_card_frame(ui: &mut Ui, fill: Color32, stroke: Color32) -> egui::Frame {
    let _ = ui;
    egui::Frame::NONE
        .fill(fill)
        .stroke(Stroke::new(1.0, stroke))
        .corner_radius(egui::CornerRadius::same(16))
        .inner_margin(Margin::ZERO)
}

fn thread_card<R>(
    ui: &mut Ui,
    fill: Color32,
    stroke: Color32,
    radius: u8,
    margin: i8,
    add: impl FnOnce(&mut Ui) -> R,
) -> R {
    let width = ui.available_width();
    egui::Frame::NONE
        .fill(fill)
        .stroke(Stroke::new(1.0, stroke))
        .corner_radius(CornerRadius::same(radius))
        .inner_margin(Margin::same(margin))
        .show(ui, |ui| {
            ui.set_width((width - 2.0 * margin as f32).max(40.0));
            add(ui)
        })
        .inner
}

fn paint_real_nodes(
    ui: &mut Ui,
    nodes: &mut [TreeNode],
    selected: Option<&Path>,
    depth: usize,
    query: &str,
    opened: &mut Option<PathBuf>,
) {
    for node in nodes.iter_mut() {
        let is_dir = node.is_dir;
        if !query.is_empty() && !is_dir && !node.name.to_lowercase().contains(query) {
            continue;
        }
        let (rect, resp) = ui.allocate_exact_size(
            egui::vec2(ui.available_width().max(120.0), 21.0),
            Sense::click(),
        );
        let is_selected = selected == Some(node.path.as_path());
        if is_selected {
            paint_card(
                ui.painter(),
                rect,
                6,
                alpha(theme::ACCENT, 36),
                alpha(theme::ACCENT_BORDER, 38),
            );
            ui.painter().rect_filled(
                Rect::from_min_size(
                    egui::pos2(rect.left() + 4.0, rect.top() + 3.0),
                    egui::vec2(2.0, rect.height() - 6.0),
                ),
                1,
                theme::ACCENT,
            );
        } else if resp.hovered() {
            paint_card(
                ui.painter(),
                rect,
                6,
                alpha(Color32::WHITE, 11),
                Color32::TRANSPARENT,
            );
        }

        let base = rect.left() + 5.0 + depth as f32 * 11.0;
        let cy = rect.center().y;
        if is_dir {
            ui.painter().text(
                egui::pos2(base + 4.0, cy),
                Align2::CENTER_CENTER,
                if node.expanded { "▾" } else { "▸" },
                FontId::proportional(8.2),
                theme::TEXT_FAINT,
            );
            paint_folder_icon(
                ui.painter(),
                Rect::from_center_size(egui::pos2(base + 17.0, cy), egui::vec2(14.0, 12.0)),
                node.expanded,
                if node.expanded {
                    theme::ACCENT_LIGHT
                } else {
                    theme::TEXT_MUTED
                },
            );
            ui.painter().text(
                egui::pos2(base + 28.0, cy),
                Align2::LEFT_CENTER,
                &node.name,
                FontId::proportional(9.3),
                theme::TEXT_SECONDARY,
            );
        } else {
            let color = file_color(&node.name);
            paint_file_tile(
                ui.painter(),
                Rect::from_center_size(egui::pos2(base + 14.0, cy), egui::vec2(15.0, 15.0)),
                file_badge(&node.name),
                color,
            );
            ui.painter().text(
                egui::pos2(base + 26.0, cy),
                Align2::LEFT_CENTER,
                &node.name,
                FontId::proportional(9.2),
                if is_selected {
                    theme::TEXT
                } else {
                    theme::TEXT_SECONDARY
                },
            );
        }

        if resp.clicked() {
            if is_dir {
                node.expanded = !node.expanded;
                if node.expanded && !node.loaded {
                    node.children = TreeNode::load_dir(&node.path);
                    node.loaded = true;
                }
            } else {
                *opened = Some(node.path.clone());
            }
        }
        if is_dir && node.expanded {
            paint_real_nodes(ui, &mut node.children, selected, depth + 1, query, opened);
        }
    }
}

fn file_color(name: &str) -> Color32 {
    let lower = name.to_lowercase();
    if lower.ends_with(".ts") || lower.ends_with(".tsx") {
        Color32::from_rgb(0x70, 0xbc, 0xff)
    } else if lower.ends_with(".json") || lower.ends_with(".toml") {
        Color32::from_rgb(0xe7, 0xc1, 0x6b)
    } else if lower.ends_with(".rs") {
        Color32::from_rgb(0xf0, 0x98, 0x63)
    } else if lower.ends_with(".md") {
        Color32::from_rgb(0x98, 0xa8, 0xbf)
    } else {
        theme::TEXT_MUTED
    }
}

fn file_badge(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    if lower.ends_with(".tsx") {
        "TSX"
    } else if lower.ends_with(".ts") {
        "TS"
    } else if lower.ends_with(".rs") {
        "RS"
    } else if lower.ends_with(".json") || lower.ends_with(".toml") {
        "{}"
    } else if lower.ends_with(".md") {
        "M↓"
    } else {
        "·"
    }
}

fn demo_file_path(name: &str) -> &'static str {
    match name {
        "auth.controller.ts" => "services / auth.controller.ts",
        "session.ts" => "services / session.ts",
        "auth.test.ts" => "tests / auth.test.ts",
        "App.tsx" => "components / App.tsx",
        "LoginScreen.tsx" => "components / LoginScreen.tsx",
        "Button.tsx" => "components / Button.tsx",
        "api.client.ts" => "services / api.client.ts",
        "package.json" => "package.json",
        "tsconfig.json" => "tsconfig.json",
        "README.md" => "README.md",
        _ => "Aurora / Web",
    }
}

fn demo_file_code(name: &str) -> (&'static str, usize) {
    match name {
        "auth.controller.ts" => (
            r#"export async function login(req: Request, res: Response) {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid credentials' });
  }

  const { email, password } = parsed.data;
  const user = await users.findByEmail(email);
  if (!user || !(await verifyPassword(password, user.hash))) {
    logger.warn('Failed login attempt', { email });
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const session = await createSession(user.id);
  res.cookie('session', session.token, { httpOnly: true });
  return res.status(200).json({ user: sanitize(user) });
}"#,
            28,
        ),
        "session.ts" => (
            r#"export type Session = {
  id: string;
  token: string;
  expiresAt: number;
};

export async function createSession(userId: string) {
  const expiresAt = Date.now() + SESSION_TTL;
  return db.sessions.insert({ userId, expiresAt });
}

export async function revokeSession(id?: string) {
  if (!id) return;
  await db.sessions.delete(id);
}"#,
            1,
        ),
        "auth.test.ts" => (
            r#"describe('login', () => {
  it('accepts valid credentials', async () => {
    const res = await login(validUser);
    expect(res.status).toBe(200);
  });

  it('rejects an invalid password', async () => {
    const res = await login(wrongPassword);
    expect(res.status).toBe(401);
  });

  it('revokes an expired session', async () => {
    await expect(createSession('u_92f7')).resolves.toBeTruthy();
  });
});"#,
            1,
        ),
        "LoginScreen.tsx" => (
            r#"export function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  return (
    <form onSubmit={handleLogin}>
      <input value={email} onChange={(e) => setEmail(e.target.value)} />
      <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <Button type="submit">Continue</Button>
    </form>
  );
}"#,
            1,
        ),
        _ => (
            r#"export const workspace = {
  name: 'Aurora',
  branch: 'feature/auth-flow',
  files: 18,
  tests: 12,
};"#,
            1,
        ),
    }
}

fn galley_key(text: &str, lang: Language, font_size: f32) -> u64 {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    (lang as u8).hash(&mut hasher);
    font_size.to_bits().hash(&mut hasher);
    hasher.finish()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum AppMode {
    Code,
    Agent,
    Orchestrate,
}

#[derive(Clone, Copy)]
struct LayoutState {
    left_width: f32,
    right_width: f32,
    projects_height: f32,
    composer_height: f32,
    reply_height: f32,
    console_height: f32,
}

impl Default for LayoutState {
    fn default() -> Self {
        Self {
            left_width: 340.0,
            right_width: 510.0,
            projects_height: 40.0,
            composer_height: 96.0,
            reply_height: 88.0,
            console_height: 190.0,
        }
    }
}

#[derive(Clone, Copy)]
struct OrcaLayout {
    screen: Rect,
    sidebar: Rect,
    center: Rect,
    detail: Rect,
    side_header: Rect,
    search: Rect,
    nav: Rect,
    section: Rect,
    projects: Rect,
    projects_handle: Rect,
    footer: Rect,
    tabbar: Rect,
    content: Rect,
    filebar: Option<Rect>,
    editor: Option<Rect>,
    editor_status: Option<Rect>,
    console: Option<Rect>,
    console_handle: Option<Rect>,
    composer_band: Rect,
    composer_handle: Rect,
    center_footer: Rect,
    detail_tabs: Rect,
    detail_main: Rect,
    reply: Rect,
    reply_handle: Rect,
    left_handle: Rect,
    right_handle: Rect,
}

impl OrcaLayout {
    fn compute(screen: Rect, state: &LayoutState, mode: AppMode, console_open: bool) -> Self {
        let w = screen.width();
        let h = screen.height();
        let min_left = (w * 0.18).clamp(180.0, 240.0);
        let min_center = (w * 0.28).clamp(280.0, 380.0);
        let min_right = (w * 0.25).clamp(240.0, 340.0);
        let max_left = (w - min_center - min_right).max(min_left).min(480.0);
        let left_w = state.left_width.clamp(min_left.min(max_left), max_left);
        let max_right = (w - left_w - min_center).max(min_right).min(720.0);
        let right_w = state.right_width.clamp(min_right.min(max_right), max_right);

        let sidebar = Rect::from_min_max(
            screen.min,
            egui::pos2(screen.left() + left_w, screen.bottom()),
        );
        let detail = Rect::from_min_max(
            egui::pos2(screen.right() - right_w, screen.top()),
            screen.max,
        );
        let center = Rect::from_min_max(
            egui::pos2(sidebar.right(), screen.top()),
            egui::pos2(detail.left(), screen.bottom()),
        );

        let left_handle = Rect::from_min_max(
            egui::pos2(sidebar.right() - 3.0, screen.top()),
            egui::pos2(sidebar.right() + 3.0, screen.bottom()),
        );
        let right_handle = Rect::from_min_max(
            egui::pos2(detail.left() - 3.0, screen.top()),
            egui::pos2(detail.left() + 3.0, screen.bottom()),
        );

        let side_header = Rect::from_min_size(sidebar.min, egui::vec2(left_w, 48.0));
        let search = Rect::from_min_size(
            egui::pos2(sidebar.left() + 14.0, sidebar.top() + 54.0),
            egui::vec2((left_w - 28.0).max(60.0), 36.0),
        );
        let nav = Rect::from_min_size(
            egui::pos2(sidebar.left() + 8.0, sidebar.top() + 98.0),
            egui::vec2((left_w - 16.0).max(60.0), 168.0),
        );
        let footer_h = 48.0;
        let footer = Rect::from_min_max(
            egui::pos2(sidebar.left(), screen.bottom() - footer_h),
            sidebar.max,
        );
        let projects_max = (h - 278.0 - footer_h - 150.0).max(40.0).min(280.0);
        let projects_h = state.projects_height.clamp(40.0, projects_max);
        let projects = Rect::from_min_max(
            egui::pos2(sidebar.left(), screen.bottom() - footer_h - projects_h),
            egui::pos2(sidebar.right(), screen.bottom() - footer_h),
        );
        let projects_handle = Rect::from_min_max(
            egui::pos2(sidebar.left(), projects.top() - 3.0),
            egui::pos2(sidebar.right(), projects.top() + 3.0),
        );
        let section = Rect::from_min_max(
            egui::pos2(sidebar.left(), screen.top() + 278.0),
            egui::pos2(sidebar.right(), projects.top()),
        );

        let tabbar = Rect::from_min_size(center.min, egui::vec2(center.width(), 44.0));
        let center_footer = Rect::from_min_max(
            egui::pos2(center.left(), center.bottom() - 24.0),
            center.max,
        );
        let composer_max = (center.height() - 44.0 - 24.0 - 160.0).max(76.0).min(300.0);
        let composer_h = state
            .composer_height
            .clamp((76.0_f32).min(composer_max), composer_max);
        let composer_band = Rect::from_min_max(
            egui::pos2(center.left(), center_footer.top() - composer_h),
            egui::pos2(center.right(), center_footer.top()),
        );
        let composer_handle = Rect::from_min_max(
            egui::pos2(center.left(), composer_band.top() - 3.0),
            egui::pos2(center.right(), composer_band.top() + 3.0),
        );
        let content = Rect::from_min_max(
            egui::pos2(center.left(), tabbar.bottom()),
            egui::pos2(center.right(), composer_band.top()),
        );

        let mut filebar = None;
        let mut editor = None;
        let mut editor_status = None;
        let mut console = None;
        let mut console_handle = None;

        if mode == AppMode::Code {
            let fb = Rect::from_min_size(content.min, egui::vec2(content.width(), 38.0));
            let status = Rect::from_min_max(
                egui::pos2(content.left(), content.bottom() - 26.0),
                content.max,
            );
            let body = Rect::from_min_max(
                egui::pos2(content.left(), fb.bottom()),
                egui::pos2(content.right(), status.top()),
            );
            let mut ed = body;
            if console_open && body.height() > 120.0 {
                let max_console = (body.height() - 96.0).max(80.0).min(420.0);
                let ch = state
                    .console_height
                    .clamp((80.0_f32).min(max_console), max_console);
                let con = Rect::from_min_max(egui::pos2(body.left(), body.bottom() - ch), body.max);
                let handle = Rect::from_min_max(
                    egui::pos2(con.left(), con.top() - 3.0),
                    egui::pos2(con.right(), con.top() + 3.0),
                );
                ed = Rect::from_min_max(body.min, egui::pos2(body.right(), con.top()));
                console = Some(con);
                console_handle = Some(handle);
            }
            filebar = Some(fb);
            editor = Some(ed);
            editor_status = Some(status);
        }

        let detail_tabs = Rect::from_min_size(detail.min, egui::vec2(detail.width(), 44.0));
        let reply_max = (detail.height() - 44.0 - 260.0).max(76.0).min(240.0);
        let reply_h = state
            .reply_height
            .clamp((76.0_f32).min(reply_max), reply_max);
        let reply = Rect::from_min_max(
            egui::pos2(detail.left(), detail.bottom() - reply_h),
            detail.max,
        );
        let reply_handle = Rect::from_min_max(
            egui::pos2(detail.left(), reply.top() - 3.0),
            egui::pos2(detail.right(), reply.top() + 3.0),
        );
        let detail_main = Rect::from_min_max(
            egui::pos2(detail.left(), detail_tabs.bottom()),
            egui::pos2(detail.right(), reply.top()),
        );

        Self {
            screen,
            sidebar,
            center,
            detail,
            side_header,
            search,
            nav,
            section,
            projects,
            projects_handle,
            footer,
            tabbar,
            content,
            filebar,
            editor,
            editor_status,
            console,
            console_handle,
            composer_band,
            composer_handle,
            center_footer,
            detail_tabs,
            detail_main,
            reply,
            reply_handle,
            left_handle,
            right_handle,
        }
    }
}

impl CodeIdeApp {
    fn show_orca_shell(&mut self, ui: &mut Ui, screen: Rect) {
        let l = OrcaLayout::compute(screen, &self.layout, self.mode, self.console_open);
        let p = ui.painter().clone();
        p.rect_filled(screen, 0.0, theme::BG_ROOT);
        p.rect_filled(l.sidebar, 0.0, theme::BG_PANEL);
        p.rect_filled(l.center, 0.0, theme::BG_APP);
        p.rect_filled(l.detail, 0.0, theme::BG_PANEL_SOFT);
        p.line_segment(
            [
                egui::pos2(l.sidebar.right(), screen.top()),
                egui::pos2(l.sidebar.right(), screen.bottom()),
            ],
            Stroke::new(1.0, theme::BORDER),
        );
        p.line_segment(
            [
                egui::pos2(l.detail.left(), screen.top()),
                egui::pos2(l.detail.left(), screen.bottom()),
            ],
            Stroke::new(1.0, theme::BORDER),
        );

        self.show_orca_sidebar(ui, &l);
        self.show_orca_center(ui, &l);
        self.show_orca_detail(ui, &l);
        self.show_orca_resize_handles(ui, &l);
    }

    fn show_orca_sidebar(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let p = ui.painter().clone();
        let r = l.sidebar;

        // Window header.
        let cy = l.side_header.center().y;
        for (i, color) in [
            Color32::from_rgb(0xff, 0x5f, 0x57),
            Color32::from_rgb(0xfe, 0xbc, 0x2e),
            Color32::from_rgb(0x28, 0xc8, 0x40),
        ]
        .into_iter()
        .enumerate()
        {
            p.circle_filled(
                egui::pos2(r.left() + 17.0 + i as f32 * 12.0, cy),
                4.2,
                color,
            );
        }
        p.text(
            egui::pos2(r.left() + 58.0, cy),
            Align2::LEFT_CENTER,
            "Lumina",
            FontId::proportional(17.0),
            theme::TEXT,
        );
        paint_panel_icon(
            &p,
            egui::pos2(r.right() - 25.0, cy),
            15.0,
            theme::TEXT_MUTED,
        );

        // Search field.
        paint_card(&p, l.search, 9, theme::BG_CARD, theme::BORDER);
        paint_search_icon(
            &p,
            egui::pos2(l.search.left() + 17.0, l.search.center().y),
            12.0,
            theme::TEXT_MUTED,
        );
        let key_w = 34.0;
        let key_rect = Rect::from_min_size(
            egui::pos2(l.search.right() - key_w - 8.0, l.search.center().y - 9.0),
            egui::vec2(key_w, 18.0),
        );
        paint_keycap(&p, key_rect, "⌘K");
        let edit_rect = Rect::from_min_max(
            egui::pos2(l.search.left() + 31.0, l.search.top() + 6.0),
            egui::pos2(key_rect.left() - 5.0, l.search.bottom() - 6.0),
        );
        ui.put(
            edit_rect,
            egui::TextEdit::singleline(&mut self.project_search)
                .frame(egui::Frame::NONE)
                .hint_text("Search")
                .font(FontId::proportional(12.5))
                .text_color(theme::TEXT)
                .margin(Margin::ZERO),
        );

        // Navigation.
        let nav_items = [
            ("Tasks", NavIcon::List, None, ""),
            ("Automations", NavIcon::Bolt, None, ""),
            ("Agents", NavIcon::Bot, Some(AppMode::Agent), "6"),
            ("Fleet", NavIcon::Nodes, Some(AppMode::Orchestrate), "3"),
            ("Files", NavIcon::Folder, Some(AppMode::Code), ""),
        ];
        for (i, (label, icon, target, count)) in nav_items.into_iter().enumerate() {
            let row = Rect::from_min_size(
                egui::pos2(l.nav.left(), l.nav.top() + i as f32 * 34.0),
                egui::vec2(l.nav.width(), 32.0),
            );
            let resp = ui.interact(row, ui.scope_id().with(("orca_nav", i)), Sense::click());
            let active = matches!(
                (self.mode, target),
                (AppMode::Code, Some(AppMode::Code))
                    | (AppMode::Agent, Some(AppMode::Agent))
                    | (AppMode::Orchestrate, Some(AppMode::Orchestrate))
            );
            if active {
                paint_card(&p, row, 7, theme::BG_SELECTED, Color32::TRANSPARENT);
            } else if resp.hovered() {
                paint_card(&p, row, 7, theme::BG_HOVER, Color32::TRANSPARENT);
            }
            paint_nav_icon(
                &p,
                egui::pos2(row.left() + 17.0, row.center().y),
                14.0,
                icon,
                if active {
                    theme::TEXT_SECONDARY
                } else {
                    theme::TEXT_MUTED
                },
            );
            p.text(
                egui::pos2(row.left() + 34.0, row.center().y),
                Align2::LEFT_CENTER,
                label,
                FontId::proportional(13.2),
                if active {
                    theme::TEXT
                } else {
                    theme::TEXT_SECONDARY
                },
            );
            if !count.is_empty() {
                p.text(
                    egui::pos2(row.right() - 12.0, row.center().y),
                    Align2::RIGHT_CENTER,
                    count,
                    FontId::proportional(10.5),
                    theme::TEXT_MUTED,
                );
            }
            if resp.clicked() {
                if let Some(mode) = target {
                    self.mode = mode;
                }
            }
        }

        // Mode-specific sidebar section.
        match self.mode {
            AppMode::Code => self.show_orca_files_section(ui, l.section),
            AppMode::Agent => self.show_orca_agents_section(ui, l.section),
            AppMode::Orchestrate => self.show_orca_fleet_section(ui, l.section),
        }

        self.show_orca_projects(ui, l);
        self.show_orca_side_footer(ui, l);
    }

    fn show_orca_files_section(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        let header_h = 26.0;
        let workspace = if self.demo_mode() {
            "Aurora / main".to_owned()
        } else if let Some(root) = &self.root {
            format!(
                "{} / main",
                root.file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("workspace")
            )
        } else {
            "No folder open".to_owned()
        };
        p.text(
            egui::pos2(rect.left() + 14.0, rect.top() + 9.0),
            Align2::LEFT_TOP,
            "Files",
            FontId::proportional(12.5),
            theme::TEXT_SECONDARY,
        );
        p.text(
            egui::pos2(rect.left() + 47.0, rect.top() + 10.0),
            Align2::LEFT_TOP,
            &workspace,
            FontId::proportional(10.5),
            theme::TEXT_MUTED,
        );
        paint_plus_icon(
            &p,
            egui::pos2(rect.right() - 32.0, rect.top() + 13.0),
            11.0,
            theme::TEXT_MUTED,
        );
        paint_more_icon(
            &p,
            egui::pos2(rect.right() - 15.0, rect.top() + 13.0),
            11.0,
            theme::TEXT_MUTED,
        );

        let tree_rect = Rect::from_min_max(
            egui::pos2(rect.left() + 4.0, rect.top() + header_h),
            egui::pos2(rect.right() - 4.0, rect.bottom()),
        );
        if tree_rect.height() <= 8.0 {
            return;
        }
        let mut child = ui.new_child(
            UiBuilder::new()
                .id_salt("orca_sidebar_tree")
                .max_rect(tree_rect)
                .layout(Layout::top_down(Align::Min)),
        );
        child.set_clip_rect(tree_rect);
        if self.demo_mode() {
            self.show_demo_tree(&mut child, tree_rect);
        } else {
            self.show_real_tree(&mut child);
        }
    }

    fn show_orca_agents_section(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        let header_h = 26.0;
        p.text(
            egui::pos2(rect.left() + 14.0, rect.top() + 9.0),
            Align2::LEFT_TOP,
            "Agents",
            FontId::proportional(12.5),
            theme::TEXT_SECONDARY,
        );
        paint_search_icon(
            &p,
            egui::pos2(rect.right() - 56.0, rect.top() + 13.0),
            11.0,
            theme::TEXT_MUTED,
        );
        paint_filter_icon(
            &p,
            egui::pos2(rect.right() - 38.0, rect.top() + 13.0),
            11.0,
            theme::TEXT_MUTED,
        );
        paint_plus_icon(
            &p,
            egui::pos2(rect.right() - 19.0, rect.top() + 13.0),
            11.0,
            theme::TEXT_MUTED,
        );

        let body = Rect::from_min_max(
            egui::pos2(rect.left() + 6.0, rect.top() + header_h),
            egui::pos2(rect.right() - 6.0, rect.bottom()),
        );
        if body.height() <= 8.0 {
            return;
        }
        vertical_scroll_child(ui, body, "orca_agents_scroll", |ui| {
            let width = ui.available_width();
            let bots = [
                (
                    "Scout",
                    "1 needs you",
                    Some(theme::ACCENT),
                    Some("2"),
                    Some("↻ 2"),
                    BotTone::Scout,
                ),
                (
                    "CI Watch",
                    "e2e/cart.spec is flaky, not a re...",
                    Some(Color32::from_rgb(0x4e, 0xc9, 0x8b)),
                    Some("2h"),
                    Some("›"),
                    BotTone::Ci,
                ),
                (
                    "Review buddy",
                    "2 working",
                    Some(theme::ACCENT),
                    None,
                    Some("↻ 2"),
                    BotTone::Review,
                ),
                (
                    "Release notes",
                    "Notes for 4.12 are in #eng.",
                    None,
                    Some("1d"),
                    Some("›"),
                    BotTone::Release,
                ),
                (
                    "Standup",
                    "Posted today's standup to #en...",
                    None,
                    Some("5h"),
                    Some("›"),
                    BotTone::Standup,
                ),
                (
                    "Docs helper",
                    "Opened acme/docs#212 for th...",
                    None,
                    Some("3d"),
                    Some("›"),
                    BotTone::Docs,
                ),
            ];
            for (i, (name, sub, dot, time, tail, tone)) in bots.into_iter().enumerate() {
                let (row, resp) = ui.allocate_exact_size(egui::vec2(width, 52.0), Sense::click());
                if i == 0 || resp.hovered() {
                    paint_card(
                        ui.painter(),
                        row,
                        10,
                        if i == 0 {
                            theme::BG_SELECTED
                        } else {
                            theme::BG_HOVER
                        },
                        Color32::TRANSPARENT,
                    );
                }
                let avatar = Rect::from_min_size(
                    egui::pos2(row.left() + 9.0, row.center().y - 17.0),
                    egui::vec2(34.0, 34.0),
                );
                paint_bot_avatar(ui.painter(), avatar, tone, dot);
                ui.painter().text(
                    egui::pos2(row.left() + 53.0, row.top() + 15.0),
                    Align2::LEFT_CENTER,
                    name,
                    FontId::proportional(13.2),
                    theme::TEXT,
                );
                ui.painter().text(
                    egui::pos2(row.left() + 53.0, row.top() + 33.0),
                    Align2::LEFT_CENTER,
                    sub,
                    FontId::proportional(11.2),
                    theme::TEXT_MUTED,
                );
                if let Some(t) = time {
                    ui.painter().text(
                        egui::pos2(row.right() - 10.0, row.top() + 18.0),
                        Align2::RIGHT_CENTER,
                        t,
                        FontId::proportional(10.8),
                        theme::TEXT_MUTED,
                    );
                }
                if let Some(t) = tail {
                    ui.painter().text(
                        egui::pos2(row.right() - 10.0, row.top() + 36.0),
                        Align2::RIGHT_CENTER,
                        t,
                        FontId::proportional(10.8),
                        if i == 0 || i == 2 {
                            theme::ACCENT
                        } else {
                            theme::TEXT_MUTED
                        },
                    );
                }
                if i == 0 {
                    let sub_rows = [
                        ("Home Chat", "2m", true),
                        ("safari-pay-click", "6m", false),
                        ("webkit-repro-test", "2m 41s", false),
                        ("#eng · checkout on Safari?", "18m", false),
                    ];
                    for (label, t, active) in sub_rows {
                        let (sr, _) =
                            ui.allocate_exact_size(egui::vec2(width, 27.0), Sense::hover());
                        let sx = sr.left() + 49.0;
                        if active {
                            paint_clock_icon(
                                ui.painter(),
                                egui::pos2(sx + 5.0, sr.center().y),
                                11.0,
                                theme::ACCENT,
                            );
                        } else {
                            ui.painter().circle_stroke(
                                egui::pos2(sx + 5.0, sr.center().y),
                                4.2,
                                Stroke::new(1.2, theme::MINT),
                            );
                        }
                        ui.painter().text(
                            egui::pos2(sx + 16.0, sr.center().y),
                            Align2::LEFT_CENTER,
                            label,
                            FontId::proportional(11.8),
                            if active {
                                theme::TEXT
                            } else {
                                theme::TEXT_MUTED
                            },
                        );
                        ui.painter().text(
                            egui::pos2(sr.right() - 10.0, sr.center().y),
                            Align2::RIGHT_CENTER,
                            t,
                            FontId::proportional(10.5),
                            theme::TEXT_FAINT,
                        );
                    }
                }
            }
        });
    }

    fn show_orca_fleet_section(&mut self, ui: &mut Ui, rect: Rect) {
        let p = ui.painter().clone();
        let header_h = 26.0;
        p.text(
            egui::pos2(rect.left() + 14.0, rect.top() + 9.0),
            Align2::LEFT_TOP,
            "Fleet",
            FontId::proportional(12.5),
            theme::TEXT_SECONDARY,
        );
        p.text(
            egui::pos2(rect.left() + 48.0, rect.top() + 10.0),
            Align2::LEFT_TOP,
            "Aurora / main",
            FontId::proportional(10.5),
            theme::TEXT_MUTED,
        );
        paint_plus_icon(
            &p,
            egui::pos2(rect.right() - 31.0, rect.top() + 13.0),
            11.0,
            theme::TEXT_MUTED,
        );
        paint_more_icon(
            &p,
            egui::pos2(rect.right() - 15.0, rect.top() + 13.0),
            11.0,
            theme::TEXT_MUTED,
        );

        let body = Rect::from_min_max(
            egui::pos2(rect.left() + 6.0, rect.top() + header_h),
            egui::pos2(rect.right() - 6.0, rect.bottom()),
        );
        if body.height() <= 8.0 {
            return;
        }
        vertical_scroll_child(ui, body, "orca_fleet_scroll", |ui| {
            let width = ui.available_width();

            let (lead, _) = ui.allocate_exact_size(egui::vec2(width, 76.0), Sense::hover());
            paint_card(
                ui.painter(),
                lead,
                10,
                Color32::from_rgb(0x24, 0x24, 0x24),
                theme::BORDER,
            );
            paint_bot_avatar(
                ui.painter(),
                Rect::from_min_size(
                    egui::pos2(lead.left() + 9.0, lead.top() + 9.0),
                    egui::vec2(21.0, 21.0),
                ),
                BotTone::Lead,
                None,
            );
            ui.painter().text(
                egui::pos2(lead.left() + 36.0, lead.top() + 19.0),
                Align2::LEFT_CENTER,
                "Lumina Lead",
                FontId::proportional(12.0),
                theme::TEXT,
            );
            ui.painter().text(
                egui::pos2(lead.right() - 9.0, lead.top() + 19.0),
                Align2::RIGHT_CENTER,
                "Running",
                FontId::proportional(10.5),
                theme::MINT,
            );
            ui.painter().text(
                egui::pos2(lead.left() + 10.0, lead.top() + 39.0),
                Align2::LEFT_CENTER,
                "Fix expired session handling",
                FontId::proportional(11.2),
                theme::TEXT_SECONDARY,
            );
            let bar = Rect::from_min_size(
                egui::pos2(lead.left() + 10.0, lead.bottom() - 15.0),
                egui::vec2(lead.width() - 20.0, 4.0),
            );
            ui.painter()
                .rect_filled(bar, 2.0, Color32::from_rgb(0x33, 0x33, 0x33));
            ui.painter().rect_filled(
                Rect::from_min_size(bar.min, egui::vec2(bar.width() * 0.5, bar.height())),
                2.0,
                theme::ACCENT,
            );

            let workers = [
                (
                    "W1",
                    "Auth API",
                    "RUNNING",
                    "worktree/auth · 2 files +3 −1",
                    true,
                    false,
                ),
                (
                    "W2",
                    "Tests",
                    "QUEUED",
                    "worktree/tests · waiting on W1",
                    false,
                    false,
                ),
                (
                    "W3",
                    "Review",
                    "NEEDS YOU",
                    "worktree/review · API contract",
                    false,
                    true,
                ),
            ];
            for (id, name, status, sub, active, needs) in workers {
                let (row, _) = ui.allocate_exact_size(egui::vec2(width, 50.0), Sense::hover());
                let fill = if active {
                    theme::BG_SELECTED
                } else if needs {
                    Color32::from_rgba_unmultiplied(240, 164, 58, 14)
                } else {
                    Color32::TRANSPARENT
                };
                let stroke = if active {
                    theme::BORDER_STRONG
                } else if needs {
                    theme::ACCENT_BORDER
                } else {
                    Color32::TRANSPARENT
                };
                paint_card(ui.painter(), row, 8, fill, stroke);
                if active {
                    ui.painter().rect_filled(
                        Rect::from_min_size(
                            egui::pos2(row.left(), row.top() + 7.0),
                            egui::vec2(2.0, row.height() - 14.0),
                        ),
                        1.0,
                        theme::ACCENT,
                    );
                }
                ui.painter().circle_filled(
                    egui::pos2(row.left() + 13.0, row.top() + 19.0),
                    3.2,
                    if active || needs {
                        theme::ACCENT
                    } else {
                        Color32::from_rgb(0x5c, 0x5c, 0x5c)
                    },
                );
                ui.painter().text(
                    egui::pos2(row.left() + 23.0, row.top() + 18.0),
                    Align2::LEFT_CENTER,
                    format!("{id}  {name}"),
                    FontId::proportional(12.0),
                    theme::TEXT,
                );
                ui.painter().text(
                    egui::pos2(row.right() - 8.0, row.top() + 18.0),
                    Align2::RIGHT_CENTER,
                    status,
                    FontId::proportional(9.5),
                    if needs {
                        theme::ACCENT
                    } else if active {
                        theme::MINT
                    } else {
                        theme::TEXT_MUTED
                    },
                );
                ui.painter().text(
                    egui::pos2(row.left() + 23.0, row.top() + 35.0),
                    Align2::LEFT_CENTER,
                    sub,
                    FontId::proportional(10.5),
                    theme::TEXT_MUTED,
                );
            }

            let (add, _) = ui.allocate_exact_size(egui::vec2(width, 27.0), Sense::hover());
            paint_card(
                ui.painter(),
                add,
                7,
                Color32::TRANSPARENT,
                theme::BORDER_STRONG,
            );
            paint_plus_icon(
                ui.painter(),
                egui::pos2(add.center().x - 34.0, add.center().y),
                10.0,
                theme::TEXT_MUTED,
            );
            ui.painter().text(
                add.center() + egui::vec2(6.0, 0.0),
                Align2::CENTER_CENTER,
                "Add worker",
                FontId::proportional(11.0),
                theme::TEXT_MUTED,
            );

            ui.add_space(2.0);
            let (lh, _) = ui.allocate_exact_size(egui::vec2(width, 20.0), Sense::hover());
            ui.painter().text(
                egui::pos2(lh.left() + 4.0, lh.center().y),
                Align2::LEFT_CENTER,
                "Linked files",
                FontId::proportional(12.0),
                theme::TEXT_MUTED,
            );
            ui.painter().text(
                egui::pos2(lh.right() - 4.0, lh.center().y),
                Align2::RIGHT_CENTER,
                "Flow 3",
                FontId::proportional(10.5),
                theme::TEXT_MUTED,
            );

            for (name, owner) in [
                ("auth.controller.ts", "W1"),
                ("session.ts", "W1"),
                ("auth.test.ts", "W2"),
            ] {
                let (row, _) = ui.allocate_exact_size(egui::vec2(width, 26.0), Sense::hover());
                paint_file_tile(
                    ui.painter(),
                    Rect::from_min_size(
                        egui::pos2(row.left() + 4.0, row.top() + 4.0),
                        egui::vec2(18.0, 18.0),
                    ),
                    "TS",
                    theme::BLUE,
                );
                ui.painter().text(
                    egui::pos2(row.left() + 26.0, row.center().y),
                    Align2::LEFT_CENTER,
                    name,
                    FontId::proportional(11.4),
                    theme::TEXT_SECONDARY,
                );
                let chip = Rect::from_min_size(
                    egui::pos2(row.right() - 30.0, row.center().y - 8.0),
                    egui::vec2(25.0, 16.0),
                );
                paint_card(ui.painter(), chip, 4, theme::BG_CARD, Color32::TRANSPARENT);
                ui.painter().text(
                    chip.center(),
                    Align2::CENTER_CENTER,
                    owner,
                    FontId::monospace(9.0),
                    theme::TEXT_MUTED,
                );
            }
        });
    }

    fn show_orca_projects(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let p = ui.painter().clone();
        let rect = l.projects;
        p.line_segment(
            [
                egui::pos2(rect.left(), rect.top()),
                egui::pos2(rect.right(), rect.top()),
            ],
            Stroke::new(1.0, theme::BORDER),
        );
        let header = Rect::from_min_max(rect.min, egui::pos2(rect.right(), rect.top() + 40.0));
        let resp = ui.interact(
            header,
            ui.scope_id().with("orca_projects_header"),
            Sense::click(),
        );
        if resp.hovered() {
            p.rect_filled(header, 0.0, alpha(Color32::WHITE, 4));
        }
        let open = rect.height() > 52.0;
        paint_chevron_icon(
            &p,
            egui::pos2(rect.left() + 15.0, rect.top() + 20.0),
            9.0,
            theme::TEXT_FAINT,
            !open,
        );
        p.text(
            egui::pos2(rect.left() + 28.0, rect.top() + 20.0),
            Align2::LEFT_CENTER,
            "Projects",
            FontId::proportional(12.5),
            theme::TEXT_MUTED,
        );
        paint_sliders_icon(
            &p,
            egui::pos2(rect.right() - 39.0, rect.top() + 20.0),
            11.0,
            theme::TEXT_MUTED,
        );
        paint_plus_icon(
            &p,
            egui::pos2(rect.right() - 20.0, rect.top() + 20.0),
            11.0,
            theme::TEXT_MUTED,
        );
        if resp.clicked() {
            self.layout.projects_height = if self.layout.projects_height <= 48.0 {
                168.0
            } else {
                40.0
            };
        }

        if open {
            let list = Rect::from_min_max(
                egui::pos2(rect.left() + 8.0, rect.top() + 42.0),
                egui::pos2(rect.right() - 8.0, rect.bottom() - 4.0),
            );
            let p = ui.painter().clone();
            let projects = [
                ("Aurora / Web", "feature/auth-flow"),
                ("Docs site", "main"),
                ("API sandbox", "main"),
            ];
            let row_h = 28.0;
            for (i, (name, branch)) in projects.into_iter().enumerate() {
                let y = list.top() + i as f32 * row_h;
                if y + row_h > list.bottom() + 1.0 {
                    break;
                }
                let row = Rect::from_min_size(
                    egui::pos2(list.left(), y),
                    egui::vec2(list.width(), row_h),
                );
                if i == 0 {
                    paint_card(&p, row, 6, theme::BG_SELECTED, Color32::TRANSPARENT);
                }
                paint_folder_icon(
                    &p,
                    Rect::from_center_size(
                        egui::pos2(row.left() + 13.0, row.center().y),
                        egui::vec2(14.0, 12.0),
                    ),
                    false,
                    theme::TEXT_MUTED,
                );
                p.text(
                    egui::pos2(row.left() + 26.0, row.center().y),
                    Align2::LEFT_CENTER,
                    name,
                    FontId::proportional(11.5),
                    theme::TEXT_SECONDARY,
                );
                p.text(
                    egui::pos2(row.right() - 6.0, row.center().y),
                    Align2::RIGHT_CENTER,
                    branch,
                    FontId::monospace(9.2),
                    theme::TEXT_FAINT,
                );
            }
        }
    }

    fn show_orca_side_footer(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let p = ui.painter().clone();
        let rect = l.footer;
        p.line_segment(
            [
                egui::pos2(rect.left(), rect.top()),
                egui::pos2(rect.right(), rect.top()),
            ],
            Stroke::new(1.0, theme::BORDER),
        );
        paint_gear_icon(
            &p,
            egui::pos2(rect.left() + 17.0, rect.center().y),
            12.0,
            theme::TEXT_MUTED,
        );
        paint_help_icon(
            &p,
            egui::pos2(rect.left() + 41.0, rect.center().y),
            12.0,
            theme::TEXT_MUTED,
        );
        let text = match self.mode {
            AppMode::Code => "Folder · main",
            AppMode::Agent => "Scout · Folder",
            AppMode::Orchestrate => "Fleet · 3 worktrees",
        };
        let text_g = p.layout_no_wrap(
            text.to_owned(),
            FontId::proportional(10.5),
            theme::TEXT_MUTED,
        );
        let tx = rect.right() - 12.0 - text_g.size().x;
        p.galley(
            egui::pos2(tx, rect.center().y - text_g.size().y * 0.5),
            text_g,
            theme::TEXT_MUTED,
        );
        paint_sound_bars(
            &p,
            egui::pos2(tx - 24.0, rect.center().y),
            theme::TEXT_FAINT,
        );
    }

    fn show_orca_center(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        self.show_orca_tabbar(ui, l);
        match self.mode {
            AppMode::Code => self.show_code_mode(ui, l),
            AppMode::Agent => self.show_agent_mode(ui, l),
            AppMode::Orchestrate => self.show_orchestrate_mode(ui, l),
        }
        self.show_orca_composer(ui, l);
        self.show_center_footer(ui, l);
    }

    fn show_orca_tabbar(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let p = ui.painter().clone();
        let rect = l.tabbar;
        p.rect_filled(rect, 0.0, Color32::from_rgb(0x18, 0x18, 0x18));
        p.line_segment(
            [
                egui::pos2(rect.left(), rect.bottom()),
                egui::pos2(rect.right(), rect.bottom()),
            ],
            Stroke::new(1.0, theme::BORDER),
        );

        let mut x = rect.left();
        let tabs = [
            (AppMode::Code, "Code", 84.0),
            (AppMode::Agent, "Agent", 84.0),
            (AppMode::Orchestrate, "Orchestrate", 106.0),
        ];
        for (mode, label, width) in tabs {
            let tab =
                Rect::from_min_size(egui::pos2(x, rect.top()), egui::vec2(width, rect.height()));
            let resp = ui.interact(
                tab,
                ui.scope_id().with(("orca_mode_tab", label)),
                Sense::click(),
            );
            let active = self.mode == mode;
            if active {
                p.rect_filled(tab, 0.0, Color32::from_rgb(0x20, 0x20, 0x20));
                p.line_segment(
                    [
                        egui::pos2(tab.left() + 4.0, tab.bottom() - 1.0),
                        egui::pos2(tab.right() - 4.0, tab.bottom() - 1.0),
                    ],
                    Stroke::new(2.0, theme::TEXT),
                );
            } else if resp.hovered() {
                p.rect_filled(tab, 0.0, Color32::from_rgb(0x1d, 0x1d, 0x1d));
            }
            p.line_segment(
                [
                    egui::pos2(tab.right(), tab.top()),
                    egui::pos2(tab.right(), tab.bottom()),
                ],
                Stroke::new(1.0, theme::BORDER_SOFT),
            );
            paint_mode_icon(
                &p,
                egui::pos2(tab.left() + 18.0, tab.center().y),
                14.0,
                mode,
                if active {
                    theme::TEXT
                } else {
                    theme::TEXT_MUTED
                },
            );
            p.text(
                egui::pos2(tab.left() + 34.0, tab.center().y),
                Align2::LEFT_CENTER,
                label,
                FontId::proportional(12.2),
                if active {
                    theme::TEXT
                } else {
                    theme::TEXT_MUTED
                },
            );
            if resp.clicked() {
                self.mode = mode;
            }
            x += width;
        }

        // Context tabs.
        let contexts: Vec<(AppMode, &str, f32, ContextIcon)> = match self.mode {
            AppMode::Code => vec![(AppMode::Code, "auth.controller.ts", 146.0, ContextIcon::Ts)],
            AppMode::Agent => vec![
                (AppMode::Agent, "Scout", 84.0, ContextIcon::Scout),
                (
                    AppMode::Agent,
                    "#eng · checkout on Safari?",
                    180.0,
                    ContextIcon::Hash,
                ),
            ],
            AppMode::Orchestrate => vec![
                (
                    AppMode::Orchestrate,
                    "Fleet plan",
                    112.0,
                    ContextIcon::Nodes,
                ),
                (AppMode::Orchestrate, "session.ts", 102.0, ContextIcon::Ts),
            ],
        };
        for (mode, label, width, icon) in contexts {
            if x + width > rect.right() - 46.0 {
                break;
            }
            let tab =
                Rect::from_min_size(egui::pos2(x, rect.top()), egui::vec2(width, rect.height()));
            let resp = ui.interact(
                tab,
                ui.scope_id().with(("orca_context_tab", label)),
                Sense::click(),
            );
            if resp.hovered() {
                p.rect_filled(tab, 0.0, Color32::from_rgb(0x1d, 0x1d, 0x1d));
            }
            p.line_segment(
                [
                    egui::pos2(tab.right(), tab.top()),
                    egui::pos2(tab.right(), tab.bottom()),
                ],
                Stroke::new(1.0, theme::BORDER_SOFT),
            );
            match icon {
                ContextIcon::Ts => paint_glyph(
                    &p,
                    egui::pos2(tab.left() + 16.0, tab.center().y),
                    "TS",
                    theme::BLUE,
                ),
                ContextIcon::Nodes => paint_nodes_icon(
                    &p,
                    egui::pos2(tab.left() + 16.0, tab.center().y),
                    13.0,
                    theme::TEXT_MUTED,
                ),
                ContextIcon::Scout => {
                    paint_bot_avatar(
                        &p,
                        Rect::from_center_size(
                            egui::pos2(tab.left() + 17.0, tab.center().y),
                            egui::vec2(18.0, 18.0),
                        ),
                        BotTone::Scout,
                        None,
                    );
                }
                ContextIcon::Hash => {}
            }
            let text_x = if matches!(icon, ContextIcon::Hash) {
                14.0
            } else {
                31.0
            };
            p.text(
                egui::pos2(tab.left() + text_x, tab.center().y),
                Align2::LEFT_CENTER,
                label,
                FontId::proportional(11.5),
                theme::TEXT_MUTED,
            );
            if resp.clicked() {
                self.mode = mode;
            }
            x += width;
        }

        if x + 34.0 < rect.right() - 40.0 {
            let plus =
                Rect::from_min_size(egui::pos2(x, rect.top()), egui::vec2(34.0, rect.height()));
            let resp = ui.interact(plus, ui.scope_id().with("orca_tab_plus"), Sense::click());
            if resp.hovered() {
                p.rect_filled(plus, 0.0, Color32::from_rgb(0x1d, 0x1d, 0x1d));
            }
            paint_plus_icon(&p, plus.center(), 11.0, theme::TEXT_MUTED);
            if resp.clicked() {
                self.action_open_file();
            }
        }

        p.circle_filled(
            egui::pos2(rect.right() - 31.0, rect.center().y),
            2.4,
            theme::ACCENT,
        );
        paint_more_icon(
            &p,
            egui::pos2(rect.right() - 16.0, rect.center().y),
            12.0,
            theme::TEXT_MUTED,
        );
    }

    fn show_code_mode(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let p = ui.painter().clone();
        let Some(filebar) = l.filebar else {
            return;
        };
        let Some(editor_rect) = l.editor else {
            return;
        };
        let Some(status_rect) = l.editor_status else {
            return;
        };

        p.rect_filled(filebar, 0.0, Color32::from_rgb(0x17, 0x17, 0x17));
        p.line_segment(
            [
                egui::pos2(filebar.left(), filebar.bottom()),
                egui::pos2(filebar.right(), filebar.bottom()),
            ],
            Stroke::new(1.0, theme::BORDER_SOFT),
        );

        let demo = self.demo_mode();
        let selected_demo = self.selected_demo_file.clone();
        let demo_dirty = if demo {
            self.ensure_demo_doc(&selected_demo);
            self.demo_docs
                .get(&selected_demo)
                .map(|d| d.dirty)
                .unwrap_or(false)
        } else {
            false
        };
        let (file_name, path_text, language, edited) = if demo {
            (
                selected_demo.clone(),
                demo_file_path(&selected_demo).to_owned(),
                "TypeScript".to_owned(),
                if demo_dirty {
                    "Unsaved".to_owned()
                } else {
                    "Edited 2m ago".to_owned()
                },
            )
        } else if let Some(doc) = self.editor.active_doc() {
            (
                doc.name.clone(),
                doc.path
                    .as_ref()
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "untitled".to_owned()),
                doc.language.name().to_owned(),
                if doc.is_dirty() {
                    "Unsaved".to_owned()
                } else {
                    String::new()
                },
            )
        } else {
            (
                "No file open".to_owned(),
                "Open a file or folder to begin".to_owned(),
                "Plain".to_owned(),
                String::new(),
            )
        };

        // File identity.
        let (glyph, glyph_color) = if language == "Rust" {
            ("RS", Color32::from_rgb(0xe4, 0x9a, 0x72))
        } else {
            ("TS", theme::BLUE)
        };
        let cy = filebar.center().y;
        paint_file_tile(
            &p,
            Rect::from_center_size(
                egui::pos2(filebar.left() + 24.0, cy),
                egui::vec2(22.0, 20.0),
            ),
            glyph,
            glyph_color,
        );
        let mut fx = filebar.left() + 38.0;
        let name_g = p.layout_no_wrap(file_name.clone(), FontId::proportional(12.8), theme::TEXT);
        p.galley(
            egui::pos2(fx, cy - name_g.size().y * 0.5),
            name_g.clone(),
            theme::TEXT,
        );
        fx += name_g.size().x + 10.0;
        if !edited.is_empty() && fx + 70.0 < filebar.right() - 270.0 {
            let eg = p.layout_no_wrap(
                edited.clone(),
                FontId::proportional(10.5),
                theme::TEXT_MUTED,
            );
            p.galley(
                egui::pos2(fx, cy - eg.size().y * 0.5),
                eg.clone(),
                theme::TEXT_MUTED,
            );
            fx += eg.size().x + 14.0;
        }
        if fx + 100.0 < filebar.right() - 270.0 {
            p.text(
                egui::pos2(fx, cy),
                Align2::LEFT_CENTER,
                &path_text,
                FontId::monospace(10.5),
                theme::TEXT_FAINT,
            );
        }

        // Right controls.
        let run_w = 58.0;
        let seg_w = 166.0;
        let right_pad = 12.0;
        let run_rect = Rect::from_min_size(
            egui::pos2(filebar.right() - right_pad - run_w, cy - 13.0),
            egui::vec2(run_w, 26.0),
        );
        let seg_rect = Rect::from_min_size(
            egui::pos2(run_rect.left() - 7.0 - seg_w, cy - 14.0),
            egui::vec2(seg_w, 28.0),
        );
        paint_card(
            &p,
            seg_rect,
            7,
            Color32::from_rgb(0x1c, 0x1c, 0x1c),
            theme::BORDER,
        );
        let seg_items = [
            ("Code", 44.0, true),
            ("Tests 12", 68.0, false),
            ("Preview", 50.0, false),
        ];
        let mut sx = seg_rect.left() + 2.0;
        for (label, w, active) in seg_items {
            let seg =
                Rect::from_min_size(egui::pos2(sx, seg_rect.top() + 2.0), egui::vec2(w, 24.0));
            let resp = ui.interact(seg, ui.scope_id().with(("orca_seg", label)), Sense::click());
            if active {
                paint_card(
                    &p,
                    seg,
                    5,
                    Color32::from_rgb(0x2c, 0x2c, 0x2c),
                    Color32::TRANSPARENT,
                );
            } else if resp.hovered() {
                paint_card(&p, seg, 5, theme::BG_HOVER, Color32::TRANSPARENT);
            }
            p.text(
                seg.center(),
                Align2::CENTER_CENTER,
                label,
                FontId::proportional(10.5),
                if active {
                    theme::TEXT
                } else {
                    theme::TEXT_MUTED
                },
            );
            if resp.clicked() && !active {
                self.console_open = true;
                self.stage_open = true;
                self.stage_mode = if label.starts_with("Tests") {
                    StageMode::Tests
                } else {
                    StageMode::Console
                };
            }
            sx += w + 1.0;
        }
        let run_resp = ui.interact(run_rect, ui.scope_id().with("orca_run_btn"), Sense::click());
        paint_card(
            &p,
            run_rect,
            7,
            if run_resp.hovered() {
                theme::BG_HOVER
            } else {
                Color32::from_rgb(0x26, 0x26, 0x26)
            },
            theme::BORDER,
        );
        paint_play_icon(
            &p,
            egui::pos2(run_rect.left() + 15.0, run_rect.center().y),
            5.0,
            theme::TEXT_SECONDARY,
        );
        p.text(
            egui::pos2(run_rect.left() + 25.0, run_rect.center().y),
            Align2::LEFT_CENTER,
            "Run",
            FontId::proportional(11.0),
            theme::TEXT_SECONDARY,
        );
        if run_resp.clicked() {
            self.action_run();
        }

        // Editor body.
        p.rect_filled(editor_rect, 0.0, theme::BG_EDITOR);
        if demo {
            self.show_demo_editor(ui, editor_rect, &file_name);
        } else if !self.editor.tabs.is_empty() {
            self.show_real_editor(ui, editor_rect);
        } else {
            let c = editor_rect.center();
            p.text(
                egui::pos2(c.x, c.y - 28.0),
                Align2::CENTER_CENTER,
                "Ready when you are",
                FontId::proportional(18.0),
                theme::TEXT,
            );
            p.text(
                egui::pos2(c.x, c.y - 4.0),
                Align2::CENTER_CENTER,
                "Open a file, open a folder, or press Ctrl+K to start",
                FontId::proportional(10.5),
                theme::TEXT_MUTED,
            );
            let open_file =
                Rect::from_center_size(egui::pos2(c.x - 60.0, c.y + 30.0), egui::vec2(108.0, 30.0));
            let open_folder =
                Rect::from_center_size(egui::pos2(c.x + 60.0, c.y + 30.0), egui::vec2(108.0, 30.0));
            if solid_button(
                ui,
                open_file,
                "Open file",
                theme::ACCENT,
                9.5,
                "orca_empty_open_file",
            )
            .clicked()
            {
                self.action_open_file();
            }
            if pill_button(
                ui,
                open_folder,
                "Open folder",
                false,
                theme::ACCENT,
                9.5,
                "orca_empty_open_folder",
            )
            .clicked()
            {
                self.action_open_folder();
            }
        }

        // Console drawer.
        if let Some(con) = l.console {
            let con_rect = Rect::from_min_max(
                egui::pos2(con.left() + 8.0, con.top() + 4.0),
                egui::pos2(con.right() - 8.0, con.bottom() - 4.0),
            );
            self.show_console_stage(ui, con_rect);
        }

        // Editor status line.
        p.rect_filled(status_rect, 0.0, theme::BG_STATUS);
        p.line_segment(
            [
                egui::pos2(status_rect.left(), status_rect.top()),
                egui::pos2(status_rect.right(), status_rect.top()),
            ],
            Stroke::new(1.0, theme::BORDER_SOFT),
        );
        let (line_text, lang_text) = if demo {
            if let Some(doc) = self.demo_docs.get(&self.selected_demo_file) {
                (
                    format!(
                        "Ln {}, Col {}",
                        doc.cursor_line + doc.line_offset,
                        doc.cursor_col
                    ),
                    "TypeScript".to_owned(),
                )
            } else {
                ("Ln 1, Col 1".to_owned(), "TypeScript".to_owned())
            }
        } else if let Some(doc) = self.editor.active_doc() {
            (
                format!("Ln {}, Col {}", doc.cursor_line, doc.cursor_col),
                doc.language.name().to_owned(),
            )
        } else {
            ("Ln 1, Col 1".to_owned(), "Plain".to_owned())
        };
        let mut tx = status_rect.left() + 14.0;
        for text in [line_text.as_str(), "Spaces: 2", lang_text.as_str(), "UTF-8"] {
            p.text(
                egui::pos2(tx, status_rect.center().y),
                Align2::LEFT_CENTER,
                text,
                FontId::proportional(10.5),
                theme::TEXT_MUTED,
            );
            let w = p
                .layout_no_wrap(
                    text.to_owned(),
                    FontId::proportional(10.5),
                    theme::TEXT_MUTED,
                )
                .size()
                .x;
            tx += w + 16.0;
        }
        let console_label = if self.console_open {
            "Console ▾"
        } else {
            "Console ▸"
        };
        let console_w = 58.0;
        let console_rect = Rect::from_min_size(
            egui::pos2(
                status_rect.right() - 14.0 - console_w,
                status_rect.center().y - 10.0,
            ),
            egui::vec2(console_w, 20.0),
        );
        let console_resp = ui.interact(
            console_rect,
            ui.scope_id().with("orca_console_toggle"),
            Sense::click(),
        );
        if console_resp.hovered() {
            paint_card(&p, console_rect, 5, theme::BG_HOVER, Color32::TRANSPARENT);
        }
        p.text(
            console_rect.center(),
            Align2::CENTER_CENTER,
            console_label,
            FontId::proportional(10.5),
            if self.console_open {
                theme::ACCENT_LIGHT
            } else {
                theme::TEXT_MUTED
            },
        );
        if console_resp.clicked() {
            self.console_open = !self.console_open;
        }
        let mut rx = console_rect.left() - 12.0;
        for (text, color, dot) in [
            ("3 changes", theme::TEXT_MUTED, false),
            ("main", theme::MINT, true),
            ("✓ 12 / 12 tests", theme::MINT, false),
        ] {
            let w = p
                .layout_no_wrap(text.to_owned(), FontId::proportional(10.5), color)
                .size()
                .x;
            let x = rx - w - if dot { 10.0 } else { 0.0 };
            if dot {
                p.circle_filled(egui::pos2(x - 5.0, status_rect.center().y), 2.5, color);
            }
            p.text(
                egui::pos2(x, status_rect.center().y),
                Align2::LEFT_CENTER,
                text,
                FontId::proportional(10.5),
                color,
            );
            rx = x - 16.0;
            if rx < status_rect.center().x {
                break;
            }
        }
    }

    fn show_agent_mode(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        vertical_scroll_child(ui, l.content, "orca_agent_stream", |ui| {
            egui::Frame::NONE
                .inner_margin(Margin { left: 20, right: 20, top: 12, bottom: 8 })
                .show(ui, |ui| {
                    ui.spacing_mut().item_spacing.y = 9.0;
                    ui.set_width(ui.available_width());
                    ui.horizontal(|ui| {
                        paint_clock_icon(ui.painter(), egui::pos2(ui.cursor().left() + 6.0, ui.cursor().top() + 9.0), 11.0, theme::TEXT_MUTED);
                        ui.add_space(16.0);
                        ui.add(egui::Label::new(RichText::new("Scheduled · Morning bug digest · 9:00 AM").size(11.5).color(theme::TEXT_MUTED)));
                    });
                    orca_paragraph(ui, "Three new bugs overnight, none urgent. I moved ENG-479 to the payments team and closed ENG-470 as a duplicate of the cart badge bug.", 15.0, theme::TEXT_SECONDARY);
                    orca_activity_row(ui, ActivityIcon::Stack, |ui| {
                        ui.add(egui::Label::new(RichText::new("Linear · Triage new bugs · Issue created · ENG-482").size(12.5).color(theme::TEXT_MUTED)));
                    });
                    orca_worked_row(ui, "Worked for 48s", BotTone::Scout);
                    orca_paragraph(ui, "New bug from support: the Pay button does nothing on the first tap in Safari. 14 reports since yesterday's deploy, all Safari 18 on iOS and macOS. I reproduced it on WebKit, so it's ours, not the payment provider.", 15.0, theme::TEXT_SECONDARY);
                    orca_activity_row(ui, ActivityIcon::List, |ui| {
                        ui.add(egui::Label::new(RichText::new("Added and moved").size(12.5).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, Some(theme::ACCENT), "Pay button ignores first tap on Safari", false);
                        ui.add(egui::Label::new(RichText::new("to In progress").size(12.5).color(theme::TEXT_MUTED)));
                    });
                    orca_activity_row(ui, ActivityIcon::Refresh, |ui| {
                        ui.add(egui::Label::new(RichText::new("Started safari-pay-click").size(12.5).color(theme::TEXT_MUTED)));
                    });
                    orca_activity_row(ui, ActivityIcon::Refresh, |ui| {
                        ui.add(egui::Label::new(RichText::new("Started webkit-repro-test").size(12.5).color(theme::TEXT_MUTED)));
                    });
                    orca_worked_row(ui, "Worked for 6m 12s", BotTone::Scout);
                    orca_paragraph(ui, "Found it. `PayButton` starts the payment on `pointerdown`, and Safari drops that event while the sticky cart footer overlaps the button. The fix listens for `click` instead. WebKit tests pass, **38 of 38**, and the new repro test fails without it.", 15.0, theme::TEXT_SECONDARY);
                    orca_worked_row(ui, "Worked for 1m 24s", BotTone::Scout);
                    orca_activity_row(ui, ActivityIcon::Git, |ui| {
                        ui.add(egui::Label::new(RichText::new("Opened").size(12.5).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, None, "acme/web#1287", false);
                        ui.add(egui::Label::new(RichText::new("· Fix Safari Pay tap").size(12.5).color(theme::TEXT_MUTED)));
                    });
                    orca_activity_row(ui, ActivityIcon::Check, |ui| {
                        ui.add(egui::Label::new(RichText::new("Pushed").size(12.5).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, None, "91a2d7e", true);
                        ui.add(egui::Label::new(RichText::new("· WebKit tests 38 of 38 passing").size(12.5).color(theme::TEXT_MUTED)));
                    });
                    orca_activity_row(ui, ActivityIcon::Git, |ui| {
                        ui.add(egui::Label::new(RichText::new("Linked").size(12.5).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, None, "acme/web#1287", false);
                        ui.add(egui::Label::new(RichText::new("to").size(12.5).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, Some(theme::ACCENT), "Pay button ignores first tap on Safari", false);
                    });
                    orca_activity_row(ui, ActivityIcon::List, |ui| {
                        ui.add(egui::Label::new(RichText::new("Added").size(12.5).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, None, "Sticky cart footer covers Pay on small screens", false);
                    });
                    orca_activity_row(ui, ActivityIcon::List, |ui| {
                        ui.add(egui::Label::new(RichText::new("Asked you about").size(12.5).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, Some(theme::ACCENT), "Pay button ignores first tap on Safari", false);
                    });
                });
        });
    }

    fn show_orchestrate_mode(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        vertical_scroll_child(ui, l.content, "orca_orchestrate_stream", |ui| {
            egui::Frame::NONE
                .inner_margin(Margin { left: 18, right: 18, top: 14, bottom: 8 })
                .show(ui, |ui| {
                    ui.spacing_mut().item_spacing.y = 10.0;
                    ui.set_width(ui.available_width());

                    ui.horizontal(|ui| {
                        ui.vertical(|ui| {
                            ui.add(egui::Label::new(RichText::new("Fix expired session handling").size(16.0).strong().color(theme::TEXT)));
                            ui.horizontal(|ui| {
                                let (r, _) = ui.allocate_exact_size(egui::vec2(8.0, 12.0), Sense::hover());
                                ui.painter().circle_filled(r.center(), 3.0, theme::ACCENT);
                                ui.add(egui::Label::new(RichText::new("Lead running · 2 active · 1 needs you").size(11.5).color(theme::TEXT_MUTED)));
                            });
                        });
                        ui.with_layout(Layout::right_to_left(Align::TOP), |ui| {
                            let more = small_button(ui, "⋯", theme::BG_CARD, theme::TEXT_MUTED);
                            let _ = more;
                            let _ = small_button(ui, "Pause all", theme::BG_CARD, theme::TEXT_SECONDARY);
                        });
                    });

                    ui.horizontal(|ui| {
                        let (av, _) = ui.allocate_exact_size(egui::vec2(27.0, 27.0), Sense::hover());
                        paint_bot_avatar(ui.painter(), av, BotTone::Lead, None);
                        ui.add_space(1.0);
                        orca_paragraph(ui, "**Lumina Lead**  I split the work across 3 worktrees. W1 is patching `session.ts`, W2 is waiting on the diff, and W3 needs your call on the API contract.", 12.8, theme::TEXT_SECONDARY);
                    });

                    // Plan card.
                    egui::Frame::NONE
                        .fill(theme::BG_PANEL_SOFT)
                        .stroke(Stroke::new(1.0, theme::BORDER))
                        .corner_radius(10)
                        .inner_margin(Margin::same(10))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.horizontal(|ui| {
                                ui.add(egui::Label::new(RichText::new("Plan").size(12.0).strong().color(theme::TEXT_SECONDARY)));
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    ui.add(egui::Label::new(RichText::new("2 / 4 steps").size(11.0).color(theme::TEXT_MUTED)));
                                });
                            });
                            ui.add_space(4.0);
                            for (status, name, owner, meta) in [
                                (PlanStatus::Done, "Scope auth API", "Lead", "2m ago"),
                                (PlanStatus::Active, "Patch session.ts", "W1", "6m 12s"),
                                (PlanStatus::Todo, "Add regression tests", "W2", "queued"),
                                (PlanStatus::Todo, "Review + merge", "Lead", "blocked"),
                            ] {
                                let (row, _) = ui.allocate_exact_size(egui::vec2(ui.available_width(), 29.0), Sense::hover());
                                paint_plan_row(ui.painter(), row, status, name, owner, meta);
                            }
                        });

                    // Workers.
                    let narrow = ui.available_width() < 500.0;
                    if narrow {
                        for (id, name, status, color, branch, note, plus, minus, progress, active, needs) in worker_data() {
                            let (card, _) = ui.allocate_exact_size(egui::vec2(ui.available_width(), 76.0), Sense::hover());
                            paint_worker_card(ui.painter(), card, id, name, status, color, branch, note, plus, minus, progress, active, needs);
                        }
                    } else {
                        let gap = 8.0;
                        let card_w = ((ui.available_width() - gap * 2.0) / 3.0).max(80.0);
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = gap;
                            for (id, name, status, color, branch, note, plus, minus, progress, active, needs) in worker_data() {
                                let (card, _) = ui.allocate_exact_size(egui::vec2(card_w, 76.0), Sense::hover());
                                paint_worker_card(ui.painter(), card, id, name, status, color, branch, note, plus, minus, progress, active, needs);
                            }
                        });
                    }

                    ui.horizontal(|ui| {
                        ui.add(egui::Label::new(RichText::new("Activity").size(12.0).color(theme::TEXT_MUTED)));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            ui.add(egui::Label::new(RichText::new("3 worktrees · main").size(10.5).color(theme::TEXT_FAINT)));
                        });
                    });
                    orca_activity_row(ui, ActivityIcon::Nodes, |ui| {
                        ui.add(egui::Label::new(RichText::new("Lead assigned W1 · Auth API to").size(12.3).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, None, "session.ts", true);
                    });
                    orca_activity_row(ui, ActivityIcon::Git, |ui| {
                        ui.add(egui::Label::new(RichText::new("W1 started worktree").size(12.3).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, None, "worktree/auth", true);
                    });
                    orca_activity_row(ui, ActivityIcon::Code, |ui| {
                        ui.add(egui::Label::new(RichText::new("W1 edited").size(12.3).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, None, "session.ts", false);
                        orca_status_pill(ui, None, "+6 −2", true);
                    });
                    orca_activity_row(ui, ActivityIcon::Chat, |ui| {
                        ui.add(egui::Label::new(RichText::new("W3 needs you:").size(12.3).color(theme::TEXT_MUTED)));
                        orca_status_pill(ui, Some(theme::ACCENT), "Keep refresh-token drift behind the contract?", false);
                    });
                    orca_activity_row(ui, ActivityIcon::Clock, |ui| {
                        ui.add(egui::Label::new(RichText::new("W2 queued Add regression tests until W1 finishes").size(12.3).color(theme::TEXT_MUTED)));
                    });

                    // Recent changes.
                    ui.horizontal(|ui| {
                        ui.add(egui::Label::new(RichText::new("Recent changes").size(12.0).color(theme::TEXT_MUTED)));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            ui.add(egui::Label::new(RichText::new("3 files").size(10.5).color(theme::TEXT_FAINT)));
                        });
                    });
                    egui::Frame::NONE
                        .fill(theme::BG_PANEL_SOFT)
                        .stroke(Stroke::new(1.0, theme::BORDER))
                        .corner_radius(10)
                        .inner_margin(Margin::same(6))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            for (file, owner, add, del) in [
                                ("session.ts", "W1", "+6", "−2"),
                                ("auth.controller.ts", "W1", "+4", "−1"),
                                ("auth.test.ts", "W2", "+18", "−0"),
                            ] {
                                let (row, _) = ui.allocate_exact_size(egui::vec2(ui.available_width(), 27.0), Sense::hover());
                                paint_change_row(ui.painter(), row, file, owner, add, del);
                            }
                        });
                });
        });
    }

    fn show_orca_detail(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        self.show_orca_detail_tabs(ui, l);
        vertical_scroll_child(ui, l.detail_main, "orca_detail_scroll", |ui| {
            egui::Frame::NONE
                .inner_margin(Margin {
                    left: 15,
                    right: 15,
                    top: 13,
                    bottom: 10,
                })
                .show(ui, |ui| {
                    ui.spacing_mut().item_spacing.y = 10.0;
                    ui.set_width(ui.available_width());
                    match self.mode {
                        AppMode::Code => self.show_detail_code(ui),
                        AppMode::Agent => self.show_detail_agent(ui),
                        AppMode::Orchestrate => self.show_detail_orchestrate(ui),
                    }
                });
        });
        self.show_orca_reply(ui, l);
    }

    fn show_orca_detail_tabs(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let p = ui.painter().clone();
        let rect = l.detail_tabs;
        p.rect_filled(rect, 0.0, Color32::from_rgb(0x19, 0x19, 0x19));
        p.line_segment(
            [
                egui::pos2(rect.left(), rect.bottom()),
                egui::pos2(rect.right(), rect.bottom()),
            ],
            Stroke::new(1.0, theme::BORDER),
        );
        let tabs: &[(&str, Option<&str>, DetailIcon)] = match self.mode {
            AppMode::Code => &[
                ("Thread", Some("1"), DetailIcon::Thread),
                ("Diff", None, DetailIcon::Code),
                ("Files", None, DetailIcon::Folder),
                ("Activity", None, DetailIcon::List),
            ],
            AppMode::Agent => &[
                ("Home", Some("1"), DetailIcon::Bot),
                ("Connectors", None, DetailIcon::Plug),
                ("Chats", None, DetailIcon::Chat),
                ("Files", None, DetailIcon::Folder),
            ],
            AppMode::Orchestrate => &[
                ("Worker", Some("1"), DetailIcon::Bot),
                ("Plan", Some("1"), DetailIcon::Nodes),
                ("Chats", None, DetailIcon::Chat),
                ("Files", None, DetailIcon::Folder),
            ],
        };
        let mut x = rect.left() + 12.0;
        for (i, (label, num, icon)) in tabs.iter().enumerate() {
            let label_w = p
                .layout_no_wrap(
                    (*label).to_owned(),
                    FontId::proportional(11.8),
                    theme::TEXT_MUTED,
                )
                .size()
                .x;
            let num_w = if num.is_some() { 20.0 } else { 0.0 };
            let tab_w = label_w + 28.0 + num_w;
            if x + tab_w > rect.right() - 8.0 {
                break;
            }
            let tab = Rect::from_min_size(
                egui::pos2(x, rect.center().y - 14.5),
                egui::vec2(tab_w, 29.0),
            );
            let active = i == 0;
            if active {
                paint_card(&p, tab, 7, theme::BG_SELECTED, Color32::TRANSPARENT);
            }
            paint_detail_icon(
                &p,
                egui::pos2(tab.left() + 13.0, tab.center().y),
                12.0,
                *icon,
                if active {
                    theme::TEXT_SECONDARY
                } else {
                    theme::TEXT_MUTED
                },
            );
            p.text(
                egui::pos2(tab.left() + 23.0, tab.center().y),
                Align2::LEFT_CENTER,
                *label,
                FontId::proportional(11.8),
                if active {
                    theme::TEXT
                } else {
                    theme::TEXT_MUTED
                },
            );
            if let Some(num) = num {
                let badge = Rect::from_min_size(
                    egui::pos2(tab.right() - 20.0, tab.center().y - 8.0),
                    egui::vec2(16.0, 16.0),
                );
                p.circle_filled(badge.center(), 8.0, theme::ACCENT);
                p.text(
                    badge.center(),
                    Align2::CENTER_CENTER,
                    num,
                    FontId::proportional(9.5),
                    Color32::from_rgb(0x19, 0x19, 0x19),
                );
            }
            x += tab_w + 3.0;
        }
    }

    fn show_detail_code(&mut self, ui: &mut Ui) {
        detail_crumb(ui, "Home", Some((BotTone::Lumina, "Lumina")));
        detail_title(ui, "Refactor login session flow");
        detail_status(ui, theme::ACCENT, "Live context", "· auth.controller.ts");
        detail_chips(
            ui,
            &[
                ("auth.controller.ts", theme::ACCENT),
                ("session.ts", theme::MINT),
                ("12 tests", theme::BLUE),
            ],
        );
        ui.add_space(2.0);
        ui.add(egui::Separator::default().spacing(1.0));
        detail_chat_tab(ui, "Chat", "auth.controller.ts");
        detail_done_means(
            ui,
            "Expired sessions are rejected and covered by regression tests.",
        );
        detail_section_label(ui, "Changes");
        detail_diff_card(ui, "session.ts", "+6", "−2");
        let resp = detail_message_card(
            ui,
            BotTone::Lumina,
            "Lumina",
            "1m ago",
            "I found the session expiry gap in `session.ts`. The guard is ready; tests are next.",
            &[
                ("✓ Apply change", true),
                ("Compare", false),
                ("Open diff", false),
            ],
        );
        let _ = resp;
        detail_section_label(ui, "Activity");
        detail_activity(
            ui,
            ActivityIcon::Code,
            "Lumina read **auth.controller.ts**",
            "2m ago",
            None,
        );
        detail_activity(
            ui,
            ActivityIcon::Check,
            "Lumina edited **session.ts** +6 −2",
            "1m ago",
            None,
        );
        detail_activity(
            ui,
            ActivityIcon::Check,
            "Tests **12 / 12 passing**",
            "30s ago",
            None,
        );
        detail_activity(
            ui,
            ActivityIcon::Clock,
            "Waiting for your review",
            "now",
            None,
        );
    }

    fn show_detail_agent(&mut self, ui: &mut Ui) {
        detail_crumb(ui, "Home", Some((BotTone::Scout, "Scout")));
        detail_title(ui, "#41  Pay button ignores first tap on Safari");
        detail_status(
            ui,
            theme::ACCENT,
            "Needs you  ▾",
            "Item 41 · Home Chat · 9:02 AM",
        );
        detail_chips(
            ui,
            &[
                ("Fix Safari Pay tap", theme::ACCENT),
                ("WebKit repro test", theme::MINT),
                ("acme/web#1287", theme::MINT),
            ],
        );
        ui.add_space(2.0);
        ui.add(egui::Separator::default().spacing(1.0));
        detail_chat_tab(ui, "Chat", "Home Chat");
        detail_done_means(
            ui,
            "The first tap on Pay works in Safari, and the fix is live.",
        );
        detail_section_label(ui, "Activity");
        detail_activity(
            ui,
            ActivityIcon::Plus,
            "**Scout** added this item",
            "9:02 AM",
            None,
        );
        detail_activity(
            ui,
            ActivityIcon::Play,
            "Worker started: **Fix Safari Pay tap**",
            "9:03 AM",
            None,
        );
        detail_activity(
            ui,
            ActivityIcon::Check,
            "Worker finished: **WebKit repro test**",
            "9:06 AM",
            Some("Repro fails before the fix, passes after"),
        );
        detail_activity(
            ui,
            ActivityIcon::Git,
            "**Scout** linked **acme/web#1287**",
            "9:08 AM",
            None,
        );
        ui.add_space(2.0);
        detail_message_card(
            ui,
            BotTone::Scout,
            "Scout",
            "9:09 AM",
            "The fix is ready in `acme/web#1287`.\n\n**Ship it to everyone, or behind the `safari_pay_click` flag first?**",
            &[
                ("Behind a flag  Recommended", false),
                ("To everyone", false),
            ],
        );
    }

    fn show_detail_orchestrate(&mut self, ui: &mut Ui) {
        detail_crumb(ui, "Fleet", Some((BotTone::Lead, "W1 · Auth API")));
        detail_title(ui, "Fix expired session handling");
        detail_status(
            ui,
            theme::MINT,
            "Running",
            "· worktree/auth · started 6m ago",
        );
        detail_chips(
            ui,
            &[
                ("worktree/auth", theme::ACCENT),
                ("2 files", theme::MINT),
                ("1 test passing", theme::BLUE),
            ],
        );
        ui.add_space(2.0);
        ui.add(egui::Separator::default().spacing(1.0));
        detail_chat_tab(ui, "Chat", "Home Chat");
        detail_done_means(
            ui,
            "Expired sessions are rejected and the login API contract stays stable.",
        );
        detail_stat_chips(ui);
        detail_diff_card(ui, "session.ts", "+6", "−2");
        detail_message_card(
            ui,
            BotTone::Lead,
            "W1 · Auth API",
            "1m ago",
            "I patched `session.ts` with an expiry guard and kept the login API contract stable. Regression tests are running now.",
            &[
                ("Open in Code", true),
                ("Pause", false),
                ("Take over", false),
            ],
        );
        detail_section_label(ui, "Activity");
        detail_activity(
            ui,
            ActivityIcon::Nodes,
            "Lead assigned **W1 · Auth API**",
            "9:01 AM",
            None,
        );
        detail_activity(
            ui,
            ActivityIcon::Git,
            "W1 started **worktree/auth**",
            "9:02 AM",
            None,
        );
        detail_activity(
            ui,
            ActivityIcon::Check,
            "W1 edited **session.ts**",
            "9:04 AM",
            None,
        );
        detail_activity(
            ui,
            ActivityIcon::Refresh,
            "Regression tests running",
            "now",
            None,
        );
    }

    fn show_orca_composer(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let band = l.composer_band;
        let card = Rect::from_min_max(
            egui::pos2(band.left() + 12.0, band.top() + 6.0),
            egui::pos2(band.right() - 12.0, band.bottom() - 6.0),
        );
        if card.height() < 38.0 || card.width() < 120.0 {
            return;
        }
        let p = ui.painter().clone();
        let focused = ui.memory(|m| m.has_focus(ui.scope_id().with("orca_composer_input")));
        paint_card(
            &p,
            card,
            14,
            theme::BG_CARD,
            if focused {
                theme::ACCENT_BORDER
            } else {
                theme::BORDER
            },
        );

        let bottom_row_h = 28.0;
        let input_rect = Rect::from_min_max(
            egui::pos2(card.left() + 12.0, card.top() + 8.0),
            egui::pos2(
                card.right() - 12.0,
                (card.bottom() - bottom_row_h - 2.0).max(card.top() + 24.0),
            ),
        );
        let hint = match self.mode {
            AppMode::Code => "Ask Lumina to edit this file, @ mention an agent, / for commands",
            AppMode::Agent => "Ask anything, @ to mention bots or files, / for commands",
            AppMode::Orchestrate => "Ask the lead, assign a worker, or type / for commands",
        };
        if input_rect.height() >= 16.0 {
            ui.put(
                input_rect,
                egui::TextEdit::multiline(&mut self.ai_input)
                    .id(ui.scope_id().with("orca_composer_input"))
                    .frame(egui::Frame::NONE)
                    .hint_text(
                        egui::RichText::new(hint)
                            .size(13.0)
                            .color(theme::TEXT_FAINT),
                    )
                    .font(FontId::proportional(13.0))
                    .text_color(theme::TEXT)
                    .margin(Margin::ZERO)
                    .desired_width(f32::INFINITY)
                    .desired_rows(1),
            );
        }

        let row = Rect::from_min_max(
            egui::pos2(card.left() + 10.0, card.bottom() - bottom_row_h - 2.0),
            egui::pos2(card.right() - 10.0, card.bottom() - 3.0),
        );
        let cy = row.center().y;
        paint_plus_icon(
            &p,
            egui::pos2(row.left() + 10.0, cy),
            14.0,
            theme::TEXT_MUTED,
        );

        let (ctx_name, ctx_is_ts, ctx_dot) = match self.mode {
            AppMode::Code => ("auth.controller.ts", true, None),
            AppMode::Agent => ("Scout", false, Some(theme::ACCENT)),
            AppMode::Orchestrate => ("Lumina Lead", false, Some(theme::ACCENT)),
        };
        let ctx_w = p
            .layout_no_wrap(ctx_name.to_owned(), FontId::proportional(11.0), theme::TEXT)
            .size()
            .x
            + if ctx_is_ts { 34.0 } else { 28.0 };
        let ctx_rect = Rect::from_min_size(
            egui::pos2(row.left() + 28.0, cy - 11.0),
            egui::vec2(ctx_w, 22.0),
        );
        paint_card(&p, ctx_rect, 6, theme::BG_HOVER, theme::BORDER);
        if ctx_is_ts {
            paint_glyph(
                &p,
                egui::pos2(ctx_rect.left() + 11.0, cy),
                "TS",
                theme::BLUE,
            );
        } else if let Some(dot) = ctx_dot {
            p.circle_filled(egui::pos2(ctx_rect.left() + 11.0, cy), 3.0, dot);
        }
        p.text(
            egui::pos2(ctx_rect.left() + if ctx_is_ts { 23.0 } else { 18.0 }, cy),
            Align2::LEFT_CENTER,
            ctx_name,
            FontId::proportional(11.0),
            theme::TEXT_SECONDARY,
        );

        let send_center = egui::pos2(card.right() - 24.0, cy);
        let send_rect = Rect::from_center_size(send_center, egui::vec2(28.0, 28.0));
        let send_resp = ui.interact(send_rect, ui.scope_id().with("orca_send"), Sense::click());
        paint_play_icon(&p, send_center, 5.5, theme::TEXT);
        p.circle_filled(
            send_center,
            13.5,
            if send_resp.hovered() {
                theme::BG_HOVER
            } else {
                Color32::from_rgb(0x34, 0x34, 0x34)
            },
        );
        paint_send_up_icon(&p, send_center, 11.0, theme::TEXT);
        if send_resp.clicked() {
            self.ai_input.clear();
        }

        paint_mic_icon(
            &p,
            egui::pos2(card.right() - 53.0, cy),
            12.0,
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(card.right() - 70.0, cy),
            Align2::RIGHT_CENTER,
            "Claude Opus 5.5 Med",
            FontId::proportional(11.5),
            theme::TEXT_SECONDARY,
        );
        paint_chevron_icon(
            &p,
            egui::pos2(card.right() - 127.0, cy),
            8.0,
            theme::TEXT_FAINT,
            true,
        );
    }

    fn show_center_footer(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let p = ui.painter().clone();
        let rect = l.center_footer;
        p.rect_filled(rect, 0.0, theme::BG_STATUS);
        p.line_segment(
            [
                egui::pos2(rect.left(), rect.top()),
                egui::pos2(rect.right(), rect.top()),
            ],
            Stroke::new(1.0, theme::BORDER_SOFT),
        );
        let cy = rect.center().y;
        match self.mode {
            AppMode::Code => {
                p.text(
                    egui::pos2(rect.left() + 14.0, cy),
                    Align2::LEFT_CENTER,
                    "Aurora · main",
                    FontId::proportional(10.5),
                    Color32::from_rgb(0x63, 0x63, 0x63),
                );
                p.text(
                    egui::pos2(rect.left() + 96.0, cy),
                    Align2::LEFT_CENTER,
                    "feature/auth-flow",
                    FontId::proportional(10.5),
                    theme::TEXT_FAINT,
                );
                p.text(
                    egui::pos2(rect.right() - 14.0, cy),
                    Align2::RIGHT_CENTER,
                    "UTF-8",
                    FontId::proportional(10.5),
                    Color32::from_rgb(0x63, 0x63, 0x63),
                );
                p.text(
                    egui::pos2(rect.right() - 52.0, cy),
                    Align2::RIGHT_CENTER,
                    "Spaces: 2",
                    FontId::proportional(10.5),
                    Color32::from_rgb(0x63, 0x63, 0x63),
                );
                p.text(
                    egui::pos2(rect.right() - 112.0, cy),
                    Align2::RIGHT_CENTER,
                    "TypeScript",
                    FontId::proportional(10.5),
                    Color32::from_rgb(0x63, 0x63, 0x63),
                );
            }
            AppMode::Agent => {
                p.text(
                    egui::pos2(rect.left() + 14.0, cy),
                    Align2::LEFT_CENTER,
                    "Maya's MacBook Pro",
                    FontId::proportional(10.5),
                    Color32::from_rgb(0x63, 0x63, 0x63),
                );
                p.text(
                    egui::pos2(rect.left() + 130.0, cy),
                    Align2::LEFT_CENTER,
                    "Scout · Home Chat",
                    FontId::proportional(10.5),
                    theme::TEXT_FAINT,
                );
                p.text(
                    egui::pos2(rect.right() - 14.0, cy),
                    Align2::RIGHT_CENTER,
                    "Folder",
                    FontId::proportional(10.5),
                    Color32::from_rgb(0x63, 0x63, 0x63),
                );
            }
            AppMode::Orchestrate => {
                p.text(
                    egui::pos2(rect.left() + 14.0, cy),
                    Align2::LEFT_CENTER,
                    "Aurora · 3 worktrees",
                    FontId::proportional(10.5),
                    Color32::from_rgb(0x63, 0x63, 0x63),
                );
                p.text(
                    egui::pos2(rect.left() + 122.0, cy),
                    Align2::LEFT_CENTER,
                    "feature/auth-flow",
                    FontId::proportional(10.5),
                    theme::TEXT_FAINT,
                );
                p.circle_filled(egui::pos2(rect.right() - 118.0, cy), 2.5, theme::MINT);
                p.text(
                    egui::pos2(rect.right() - 110.0, cy),
                    Align2::LEFT_CENTER,
                    "2 running",
                    FontId::proportional(10.5),
                    theme::MINT,
                );
                p.circle_filled(egui::pos2(rect.right() - 45.0, cy), 2.5, theme::ACCENT);
                p.text(
                    egui::pos2(rect.right() - 37.0, cy),
                    Align2::LEFT_CENTER,
                    "1 needs you",
                    FontId::proportional(10.5),
                    theme::ACCENT,
                );
            }
        }
    }

    fn show_orca_reply(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let area = l.reply;
        let card = Rect::from_min_max(
            egui::pos2(area.left() + 12.0, area.top() + 6.0),
            egui::pos2(area.right() - 12.0, area.bottom() - 8.0),
        );
        if card.height() < 36.0 || card.width() < 100.0 {
            return;
        }
        let p = ui.painter().clone();
        paint_card(&p, card, 12, theme::BG_CARD, theme::BORDER);

        let (entity, hint) = match self.mode {
            AppMode::Code => ("auth.controller.ts", "Reply or tell Lumina what to change…"),
            AppMode::Agent => (
                "Ship it to everyone, or behind the safa...",
                "Reply in your own words, or pick an option...",
            ),
            AppMode::Orchestrate => (
                "W1 · Auth API",
                "Reply to W1 or tell the lead what to change…",
            ),
        };
        let top = Rect::from_min_size(card.min, egui::vec2(card.width(), 26.0));
        let prefix = "Replying to:  ";
        let g_prefix = p.layout_no_wrap(
            prefix.to_owned(),
            FontId::proportional(10.8),
            theme::TEXT_MUTED,
        );
        let x = top.left() + 11.0;
        p.galley(
            egui::pos2(x, top.center().y - g_prefix.size().y * 0.5),
            g_prefix.clone(),
            theme::TEXT_MUTED,
        );
        p.text(
            egui::pos2(x + g_prefix.size().x, top.center().y),
            Align2::LEFT_CENTER,
            entity,
            FontId::proportional(10.8),
            theme::ACCENT_LIGHT,
        );

        let row = Rect::from_min_max(
            egui::pos2(card.left() + 26.0, card.top() + 26.0),
            egui::pos2(card.right() - 38.0, card.bottom() - 5.0),
        );
        paint_plus_icon(
            &p,
            egui::pos2(card.left() + 14.0, card.bottom() - 18.0),
            13.0,
            theme::TEXT_MUTED,
        );
        let send_center = egui::pos2(card.right() - 18.0, card.bottom() - 18.0);
        paint_send_up_icon(&p, send_center, 11.0, theme::TEXT_SECONDARY);
        p.circle_filled(send_center, 12.5, Color32::from_rgb(0x34, 0x34, 0x34));

        if row.height() >= 12.0 {
            ui.put(
                row,
                egui::TextEdit::multiline(&mut self.reply_input)
                    .id(ui.scope_id().with("orca_reply_input"))
                    .frame(egui::Frame::NONE)
                    .hint_text(
                        egui::RichText::new(hint)
                            .size(12.2)
                            .color(theme::TEXT_FAINT),
                    )
                    .font(FontId::proportional(12.2))
                    .text_color(theme::TEXT)
                    .margin(Margin::ZERO)
                    .desired_width(f32::INFINITY)
                    .desired_rows(1),
            );
        }
    }

    fn show_orca_resize_handles(&mut self, ui: &mut Ui, l: &OrcaLayout) {
        let left = ui.interact(
            l.left_handle,
            ui.scope_id().with("orca_resize_left"),
            Sense::drag(),
        );
        let right = ui.interact(
            l.right_handle,
            ui.scope_id().with("orca_resize_right"),
            Sense::drag(),
        );
        let projects = ui.interact(
            l.projects_handle,
            ui.scope_id().with("orca_resize_projects"),
            Sense::drag(),
        );
        let composer = ui.interact(
            l.composer_handle,
            ui.scope_id().with("orca_resize_composer"),
            Sense::drag(),
        );
        let reply = ui.interact(
            l.reply_handle,
            ui.scope_id().with("orca_resize_reply"),
            Sense::drag(),
        );
        let console = l
            .console_handle
            .map(|r| ui.interact(r, ui.scope_id().with("orca_resize_console"), Sense::drag()));

        let p = ui.painter().clone();
        let draw_v = |resp: &egui::Response, x: f32| {
            let active = resp.hovered() || resp.dragged();
            p.line_segment(
                [
                    egui::pos2(x, l.screen.top() + 64.0),
                    egui::pos2(x, l.screen.bottom() - 64.0),
                ],
                Stroke::new(
                    if active { 2.0 } else { 1.0 },
                    if active {
                        theme::ACCENT
                    } else {
                        alpha(theme::TEXT, 42)
                    },
                ),
            );
        };
        let draw_h = |resp: &egui::Response, rect: Rect| {
            let active = resp.hovered() || resp.dragged();
            p.line_segment(
                [
                    egui::pos2(rect.center().x - 16.0, rect.center().y),
                    egui::pos2(rect.center().x + 16.0, rect.center().y),
                ],
                Stroke::new(
                    if active { 2.0 } else { 1.0 },
                    if active {
                        theme::ACCENT
                    } else {
                        alpha(theme::TEXT, 42)
                    },
                ),
            );
        };
        draw_v(&left, l.sidebar.right());
        draw_v(&right, l.detail.left());
        draw_h(&projects, l.projects_handle);
        draw_h(&composer, l.composer_handle);
        draw_h(&reply, l.reply_handle);
        if let (Some(handle), Some(resp)) = (l.console_handle, &console) {
            draw_h(resp, handle);
        }

        if left.hovered() || left.dragged() {
            ui.ctx().set_cursor_icon(egui::CursorIcon::ResizeHorizontal);
        }
        if right.hovered() || right.dragged() {
            ui.ctx().set_cursor_icon(egui::CursorIcon::ResizeHorizontal);
        }
        if projects.hovered()
            || projects.dragged()
            || composer.hovered()
            || composer.dragged()
            || reply.hovered()
            || reply.dragged()
            || console.as_ref().is_some_and(|r| r.hovered() || r.dragged())
        {
            ui.ctx().set_cursor_icon(egui::CursorIcon::ResizeVertical);
        }

        if left.dragged() {
            let max_left = (l.screen.width() - 680.0).max(180.0).min(480.0);
            self.layout.left_width = (self.layout.left_width + left.drag_delta().x)
                .clamp(180.0_f32.min(max_left), max_left);
        }
        if right.dragged() {
            let min_right = (l.screen.width() * 0.24).clamp(220.0, 300.0);
            let max_right = (l.screen.width() - l.sidebar.width() - 320.0)
                .max(min_right)
                .min(720.0);
            self.layout.right_width =
                (self.layout.right_width - right.drag_delta().x).clamp(min_right, max_right);
        }
        if projects.dragged() {
            let max_projects = (l.screen.height() - 278.0 - 48.0 - 150.0)
                .max(40.0)
                .min(280.0);
            self.layout.projects_height =
                (self.layout.projects_height - projects.drag_delta().y).clamp(40.0, max_projects);
        }
        if composer.dragged() {
            let max_composer = (l.screen.height() - 44.0 - 24.0 - 160.0)
                .max(76.0)
                .min(300.0);
            self.layout.composer_height =
                (self.layout.composer_height - composer.drag_delta().y).clamp(76.0, max_composer);
        }
        if reply.dragged() {
            let max_reply = (l.screen.height() - 44.0 - 260.0).max(76.0).min(240.0);
            self.layout.reply_height =
                (self.layout.reply_height - reply.drag_delta().y).clamp(76.0, max_reply);
        }
        if let Some(resp) = console {
            if resp.dragged() {
                let max_console = (l.screen.height() - 44.0 - 24.0 - 180.0)
                    .max(80.0)
                    .min(420.0);
                self.layout.console_height =
                    (self.layout.console_height - resp.drag_delta().y).clamp(80.0, max_console);
            }
        }
    }
}

// ---------------------------------------------------------------- Orca-style helpers

#[derive(Clone, Copy)]
enum NavIcon {
    List,
    Bolt,
    Bot,
    Nodes,
    Folder,
}

#[derive(Clone, Copy)]
enum BotTone {
    Scout,
    Lumina,
    Lead,
    Ci,
    Review,
    Release,
    Standup,
    Docs,
}

#[derive(Clone, Copy)]
enum ContextIcon {
    Ts,
    Nodes,
    Scout,
    Hash,
}

#[derive(Clone, Copy)]
enum ActivityIcon {
    Stack,
    List,
    Refresh,
    Git,
    Check,
    Clock,
    Code,
    Chat,
    Nodes,
    Play,
    Plus,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PlanStatus {
    Done,
    Active,
    Todo,
}

#[derive(Clone, Copy)]
enum DetailIcon {
    Thread,
    Code,
    Folder,
    List,
    Bot,
    Plug,
    Chat,
    Nodes,
}

fn vertical_scroll_child(ui: &mut Ui, rect: Rect, id_salt: &str, add: impl FnOnce(&mut Ui)) {
    if rect.width() <= 4.0 || rect.height() <= 4.0 {
        return;
    }
    let mut child = ui.new_child(
        UiBuilder::new()
            .id_salt(id_salt)
            .max_rect(rect)
            .layout(Layout::top_down(Align::Min)),
    );
    child.set_clip_rect(rect);
    ScrollArea::vertical()
        .id_salt((id_salt, "scroll"))
        .auto_shrink([false, false])
        .show(&mut child, |ui| {
            add(ui);
        });
}

fn paint_glyph(p: &egui::Painter, center: Pos2, glyph: &str, color: Color32) {
    p.text(
        center,
        Align2::CENTER_CENTER,
        glyph,
        FontId::monospace(10.0),
        color,
    );
}

fn paint_mode_icon(p: &egui::Painter, center: Pos2, size: f32, mode: AppMode, color: Color32) {
    match mode {
        AppMode::Code => {
            let stroke = Stroke::new(1.35, color);
            p.line_segment(
                [
                    center + egui::vec2(-size * 0.42, -size * 0.36),
                    center + egui::vec2(-size * 0.72, 0.0),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(-size * 0.72, 0.0),
                    center + egui::vec2(-size * 0.42, size * 0.36),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(size * 0.42, -size * 0.36),
                    center + egui::vec2(size * 0.72, 0.0),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(size * 0.72, 0.0),
                    center + egui::vec2(size * 0.42, size * 0.36),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(size * 0.16, -size * 0.56),
                    center + egui::vec2(-size * 0.16, size * 0.56),
                ],
                stroke,
            );
        }
        AppMode::Agent => paint_bot_icon(p, center, size, color),
        AppMode::Orchestrate => paint_nodes_icon(p, center, size, color),
    }
}

fn paint_nav_icon(p: &egui::Painter, center: Pos2, size: f32, icon: NavIcon, color: Color32) {
    match icon {
        NavIcon::List => paint_list_icon(p, center, size, color),
        NavIcon::Bolt => paint_bolt_icon(p, center, size, color),
        NavIcon::Bot => paint_bot_icon(p, center, size, color),
        NavIcon::Nodes => paint_nodes_icon(p, center, size, color),
        NavIcon::Folder => {
            paint_folder_icon(
                p,
                Rect::from_center_size(center, egui::vec2(size, size * 0.86)),
                false,
                color,
            );
        }
    }
}

fn paint_detail_icon(p: &egui::Painter, center: Pos2, size: f32, icon: DetailIcon, color: Color32) {
    match icon {
        DetailIcon::Thread => paint_list_icon(p, center, size, color),
        DetailIcon::Code => {
            let stroke = Stroke::new(1.2, color);
            p.line_segment(
                [
                    center + egui::vec2(-size * 0.35, -size * 0.3),
                    center + egui::vec2(-size * 0.65, 0.0),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(-size * 0.65, 0.0),
                    center + egui::vec2(-size * 0.35, size * 0.3),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(size * 0.35, -size * 0.3),
                    center + egui::vec2(size * 0.65, 0.0),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(size * 0.65, 0.0),
                    center + egui::vec2(size * 0.35, size * 0.3),
                ],
                stroke,
            );
        }
        DetailIcon::Folder => paint_folder_icon(
            p,
            Rect::from_center_size(center, egui::vec2(size, size * 0.86)),
            false,
            color,
        ),
        DetailIcon::List => paint_list_icon(p, center, size, color),
        DetailIcon::Bot => paint_bot_icon(p, center, size, color),
        DetailIcon::Plug => {
            let stroke = Stroke::new(1.2, color);
            p.line_segment(
                [
                    center + egui::vec2(-size * 0.18, -size * 0.55),
                    center + egui::vec2(-size * 0.18, -size * 0.2),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(size * 0.18, -size * 0.55),
                    center + egui::vec2(size * 0.18, -size * 0.2),
                ],
                stroke,
            );
            p.rect_stroke(
                Rect::from_center_size(
                    center + egui::vec2(0.0, size * 0.05),
                    egui::vec2(size * 0.7, size * 0.55),
                ),
                2.0,
                stroke,
                StrokeKind::Inside,
            );
            p.line_segment(
                [
                    center + egui::vec2(0.0, size * 0.36),
                    center + egui::vec2(0.0, size * 0.75),
                ],
                stroke,
            );
        }
        DetailIcon::Chat => paint_chat_icon(p, center, size, color),
        DetailIcon::Nodes => paint_nodes_icon(p, center, size, color),
    }
}

fn paint_activity_icon(p: &egui::Painter, center: Pos2, icon: ActivityIcon, color: Color32) {
    match icon {
        ActivityIcon::Stack => {
            let stroke = Stroke::new(1.2, color);
            p.line_segment(
                [
                    center + egui::vec2(-4.0, -2.5),
                    center + egui::vec2(0.0, -4.5),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(0.0, -4.5),
                    center + egui::vec2(4.0, -2.5),
                ],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(-4.0, 0.0),
                    center + egui::vec2(0.0, 2.0),
                ],
                stroke,
            );
            p.line_segment(
                [center + egui::vec2(0.0, 2.0), center + egui::vec2(4.0, 0.0)],
                stroke,
            );
            p.line_segment(
                [
                    center + egui::vec2(-4.0, 2.8),
                    center + egui::vec2(0.0, 4.8),
                ],
                stroke,
            );
            p.line_segment(
                [center + egui::vec2(0.0, 4.8), center + egui::vec2(4.0, 2.8)],
                stroke,
            );
        }
        ActivityIcon::List => paint_list_icon(p, center, 12.0, color),
        ActivityIcon::Refresh => paint_refresh_icon(p, center, 12.0, color),
        ActivityIcon::Git => paint_git_icon(p, center, 13.0, color),
        ActivityIcon::Check => paint_check_icon(p, center, 12.0, color),
        ActivityIcon::Clock => paint_clock_icon(p, center, 12.0, color),
        ActivityIcon::Code => paint_code_icon(p, center, 12.0, color),
        ActivityIcon::Chat => paint_chat_icon(p, center, 12.0, color),
        ActivityIcon::Nodes => paint_nodes_icon(p, center, 12.0, color),
        ActivityIcon::Play => paint_play_icon(p, center, 4.5, color),
        ActivityIcon::Plus => paint_plus_icon(p, center, 11.0, color),
    }
}

fn paint_search_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.3, color);
    p.circle_stroke(center + egui::vec2(-1.5, -1.5), size * 0.34, stroke);
    p.line_segment(
        [
            center + egui::vec2(size * 0.12, size * 0.12),
            center + egui::vec2(size * 0.38, size * 0.38),
        ],
        stroke,
    );
}

fn paint_panel_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let r = Rect::from_center_size(center, egui::vec2(size, size * 0.86));
    let stroke = Stroke::new(1.2, color);
    p.rect_stroke(r, 2.0, stroke, StrokeKind::Inside);
    let x = r.left() + r.width() * 0.38;
    p.line_segment([egui::pos2(x, r.top()), egui::pos2(x, r.bottom())], stroke);
}

fn paint_list_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.25, color);
    for i in -1..=1 {
        let y = center.y + i as f32 * size * 0.32;
        p.line_segment(
            [
                egui::pos2(center.x - size * 0.24, y),
                egui::pos2(center.x + size * 0.42, y),
            ],
            stroke,
        );
        p.circle_filled(egui::pos2(center.x - size * 0.48, y), 1.0, color);
    }
}

fn paint_bolt_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.3, color);
    p.line_segment(
        [
            center + egui::vec2(size * 0.12, -size * 0.55),
            center + egui::vec2(-size * 0.34, size * 0.02),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.34, size * 0.02),
            center + egui::vec2(size * 0.02, size * 0.02),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.02, size * 0.02),
            center + egui::vec2(-size * 0.12, size * 0.55),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.12, size * 0.55),
            center + egui::vec2(size * 0.38, -size * 0.12),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.38, -size * 0.12),
            center + egui::vec2(size * 0.02, -size * 0.12),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.02, -size * 0.12),
            center + egui::vec2(size * 0.12, -size * 0.55),
        ],
        stroke,
    );
}

fn paint_bot_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.25, color);
    let head = Rect::from_center_size(
        center + egui::vec2(0.0, size * 0.08),
        egui::vec2(size * 0.82, size * 0.62),
    );
    p.rect_stroke(head, 3.0, stroke, StrokeKind::Inside);
    p.line_segment(
        [
            center + egui::vec2(0.0, -size * 0.22),
            center + egui::vec2(0.0, -size * 0.48),
        ],
        stroke,
    );
    p.circle_filled(center + egui::vec2(-size * 0.2, size * 0.02), 1.1, color);
    p.circle_filled(center + egui::vec2(size * 0.2, size * 0.02), 1.1, color);
    p.line_segment(
        [
            center + egui::vec2(-size * 0.16, size * 0.24),
            center + egui::vec2(size * 0.16, size * 0.24),
        ],
        stroke,
    );
}

fn paint_nodes_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.15, color);
    let r = size * 0.24;
    p.rect_stroke(
        Rect::from_center_size(
            center + egui::vec2(-size * 0.34, -size * 0.34),
            egui::vec2(r * 1.7, r * 1.4),
        ),
        1.5,
        stroke,
        StrokeKind::Inside,
    );
    p.rect_stroke(
        Rect::from_center_size(
            center + egui::vec2(size * 0.34, -size * 0.34),
            egui::vec2(r * 1.7, r * 1.4),
        ),
        1.5,
        stroke,
        StrokeKind::Inside,
    );
    p.rect_stroke(
        Rect::from_center_size(
            center + egui::vec2(0.0, size * 0.38),
            egui::vec2(r * 1.7, r * 1.4),
        ),
        1.5,
        stroke,
        StrokeKind::Inside,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.34, -size * 0.06),
            center + egui::vec2(size * 0.34, -size * 0.06),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(0.0, -size * 0.06),
            center + egui::vec2(0.0, size * 0.14),
        ],
        stroke,
    );
}

fn paint_code_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.25, color);
    p.line_segment(
        [
            center + egui::vec2(-size * 0.3, -size * 0.35),
            center + egui::vec2(-size * 0.62, 0.0),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.62, 0.0),
            center + egui::vec2(-size * 0.3, size * 0.35),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.3, -size * 0.35),
            center + egui::vec2(size * 0.62, 0.0),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.62, 0.0),
            center + egui::vec2(size * 0.3, size * 0.35),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.12, -size * 0.5),
            center + egui::vec2(-size * 0.12, size * 0.5),
        ],
        stroke,
    );
}

fn paint_clock_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.2, color);
    p.circle_stroke(center, size * 0.38, stroke);
    p.line_segment([center, center + egui::vec2(0.0, -size * 0.22)], stroke);
    p.line_segment(
        [center, center + egui::vec2(size * 0.18, size * 0.1)],
        stroke,
    );
}

fn paint_refresh_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.25, color);
    p.circle_stroke(center, size * 0.36, stroke);
    p.line_segment(
        [
            center + egui::vec2(size * 0.1, -size * 0.42),
            center + egui::vec2(size * 0.38, -size * 0.36),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.38, -size * 0.36),
            center + egui::vec2(size * 0.3, -size * 0.64),
        ],
        stroke,
    );
}

fn paint_check_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.55, color);
    p.line_segment(
        [
            center + egui::vec2(-size * 0.42, 0.0),
            center + egui::vec2(-size * 0.12, size * 0.3),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.12, size * 0.3),
            center + egui::vec2(size * 0.46, -size * 0.36),
        ],
        stroke,
    );
}

fn paint_chat_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.2, color);
    let r = Rect::from_center_size(center, egui::vec2(size * 0.9, size * 0.68));
    p.rect_stroke(r, 2.0, stroke, StrokeKind::Inside);
    p.line_segment(
        [
            center + egui::vec2(-size * 0.28, size * 0.34),
            center + egui::vec2(-size * 0.42, size * 0.55),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.42, size * 0.55),
            center + egui::vec2(-size * 0.06, size * 0.34),
        ],
        stroke,
    );
}

fn paint_chevron_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32, down: bool) {
    let stroke = Stroke::new(1.25, color);
    if down {
        p.line_segment(
            [
                center + egui::vec2(-size * 0.45, -size * 0.22),
                center + egui::vec2(0.0, size * 0.22),
            ],
            stroke,
        );
        p.line_segment(
            [
                center + egui::vec2(0.0, size * 0.22),
                center + egui::vec2(size * 0.45, -size * 0.22),
            ],
            stroke,
        );
    } else {
        p.line_segment(
            [
                center + egui::vec2(-size * 0.22, -size * 0.45),
                center + egui::vec2(size * 0.22, 0.0),
            ],
            stroke,
        );
        p.line_segment(
            [
                center + egui::vec2(size * 0.22, 0.0),
                center + egui::vec2(-size * 0.22, size * 0.45),
            ],
            stroke,
        );
    }
}

fn paint_plus_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.35, color);
    p.line_segment(
        [
            center + egui::vec2(-size * 0.45, 0.0),
            center + egui::vec2(size * 0.45, 0.0),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(0.0, -size * 0.45),
            center + egui::vec2(0.0, size * 0.45),
        ],
        stroke,
    );
}

fn paint_more_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    for i in -1..=1 {
        p.circle_filled(center + egui::vec2(i as f32 * size * 0.34, 0.0), 1.0, color);
    }
}

fn paint_filter_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.2, color);
    p.line_segment(
        [
            center + egui::vec2(-size * 0.5, -size * 0.34),
            center + egui::vec2(size * 0.5, -size * 0.34),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.28, 0.0),
            center + egui::vec2(size * 0.28, 0.0),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.08, size * 0.34),
            center + egui::vec2(size * 0.08, size * 0.34),
        ],
        stroke,
    );
}

fn paint_mic_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.2, color);
    let capsule = Rect::from_center_size(
        center + egui::vec2(0.0, -size * 0.08),
        egui::vec2(size * 0.26, size * 0.54),
    );
    p.rect_stroke(capsule, size * 0.13, stroke, StrokeKind::Inside);
    p.line_segment(
        [
            center + egui::vec2(-size * 0.3, size * 0.02),
            center + egui::vec2(-size * 0.3, size * 0.2),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.3, size * 0.02),
            center + egui::vec2(size * 0.3, size * 0.2),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.3, size * 0.2),
            center + egui::vec2(-size * 0.12, size * 0.38),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.3, size * 0.2),
            center + egui::vec2(size * 0.12, size * 0.38),
        ],
        stroke,
    );
}

fn paint_send_up_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.35, color);
    p.line_segment(
        [
            center + egui::vec2(0.0, size * 0.45),
            center + egui::vec2(0.0, -size * 0.45),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(-size * 0.42, -size * 0.02),
            center + egui::vec2(0.0, -size * 0.46),
        ],
        stroke,
    );
    p.line_segment(
        [
            center + egui::vec2(size * 0.42, -size * 0.02),
            center + egui::vec2(0.0, -size * 0.46),
        ],
        stroke,
    );
}

fn paint_sliders_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.2, color);
    for (i, dy) in [-0.34_f32, 0.0, 0.34].into_iter().enumerate() {
        let y = center.y + dy * size;
        p.line_segment(
            [
                egui::pos2(center.x - size * 0.45, y),
                egui::pos2(center.x + size * 0.45, y),
            ],
            stroke,
        );
        let kx = center.x + if i == 1 { size * 0.2 } else { -size * 0.15 };
        p.circle_filled(egui::pos2(kx, y), 1.7, color);
    }
}

fn paint_gear_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.15, color);
    p.circle_stroke(center, size * 0.26, stroke);
    for i in 0..8 {
        let a = i as f32 * std::f32::consts::TAU / 8.0;
        let v = egui::vec2(a.cos(), a.sin());
        p.line_segment([center + v * size * 0.32, center + v * size * 0.46], stroke);
    }
}

fn paint_help_icon(p: &egui::Painter, center: Pos2, size: f32, color: Color32) {
    let stroke = Stroke::new(1.15, color);
    p.circle_stroke(center, size * 0.4, stroke);
    p.text(
        center + egui::vec2(0.0, -0.5),
        Align2::CENTER_CENTER,
        "?",
        FontId::proportional(size * 0.82),
        color,
    );
}

fn paint_sound_bars(p: &egui::Painter, center: Pos2, color: Color32) {
    for (i, h) in [6.0_f32, 11.0, 8.0, 13.0].into_iter().enumerate() {
        let x = center.x + i as f32 * 4.0;
        p.line_segment(
            [
                egui::pos2(x, center.y + 5.0),
                egui::pos2(x, center.y + 5.0 - h),
            ],
            Stroke::new(2.0, color),
        );
    }
}

fn paint_bot_avatar(p: &egui::Painter, rect: Rect, tone: BotTone, dot: Option<Color32>) {
    let bg = match tone {
        BotTone::Scout => Color32::from_rgb(0x5c, 0x6f, 0x8f),
        BotTone::Lumina => Color32::from_rgb(0x80, 0x6f, 0xc9),
        BotTone::Lead => Color32::from_rgb(0x9d, 0x70, 0x3e),
        BotTone::Ci => Color32::from_rgb(0xb6, 0x7c, 0x3f),
        BotTone::Review => Color32::from_rgb(0x4f, 0x88, 0x80),
        BotTone::Release => Color32::from_rgb(0x98, 0x57, 0x57),
        BotTone::Standup => Color32::from_rgb(0x65, 0x69, 0x82),
        BotTone::Docs => Color32::from_rgb(0x55, 0x79, 0xa4),
    };
    let c = rect.center();
    let radius = rect.width().min(rect.height()) * 0.5;
    p.circle_filled(c, radius, bg);
    paint_bot_icon(p, c, radius * 1.25, Color32::from_rgb(0xe8, 0xe8, 0xe8));
    if let Some(color) = dot {
        let r = (radius * 0.34).max(2.5);
        let dc = egui::pos2(rect.right() - r * 0.55, rect.bottom() - r * 0.55);
        p.circle_filled(dc, r + 1.8, theme::BG_PANEL);
        p.circle_filled(dc, r, color);
    }
}

fn orca_status_pill(ui: &mut Ui, dot: Option<Color32>, text: &str, mono: bool) -> egui::Response {
    egui::Frame::NONE
        .fill(theme::BG_CARD)
        .stroke(Stroke::new(1.0, theme::BORDER))
        .corner_radius(6)
        .inner_margin(Margin::symmetric(6, 2))
        .show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = 5.0;
                if let Some(color) = dot {
                    let (r, _) = ui.allocate_exact_size(egui::vec2(6.0, 12.0), Sense::hover());
                    ui.painter().circle_filled(r.center(), 2.8, color);
                }
                let mut rt = RichText::new(text).size(11.0).color(theme::TEXT_SECONDARY);
                if mono {
                    rt = rt.monospace();
                }
                ui.add(egui::Label::new(rt).selectable(false));
            });
        })
        .response
}

fn orca_worked_row(ui: &mut Ui, text: &str, tone: BotTone) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 8.0;
        let (av, _) = ui.allocate_exact_size(egui::vec2(18.0, 18.0), Sense::hover());
        paint_bot_avatar(ui.painter(), av, tone, None);
        ui.add(egui::Label::new(
            RichText::new(text).size(12.5).color(theme::TEXT_MUTED),
        ));
        ui.add(egui::Label::new(
            RichText::new("›").size(13.0).color(theme::TEXT_FAINT),
        ));
    });
}

fn orca_activity_row(ui: &mut Ui, icon: ActivityIcon, add: impl FnOnce(&mut Ui)) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 8.0;
        let (r, _) = ui.allocate_exact_size(egui::vec2(16.0, 18.0), Sense::hover());
        paint_activity_icon(ui.painter(), r.center(), icon, theme::TEXT_MUTED);
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing = egui::vec2(5.0, 2.0);
            add(ui);
        });
    });
}

fn orca_paragraph(ui: &mut Ui, text: &str, size: f32, color: Color32) {
    let width = ui.available_width();
    orca_paragraph_width(ui, text, size, color, width);
}

fn orca_paragraph_width(ui: &mut Ui, text: &str, size: f32, color: Color32, width: f32) {
    let p = ui.painter().clone();
    let mut job = egui::text::LayoutJob::default();
    push_rich_segments(&mut job, text, size, color);
    job.wrap.max_width = width;
    let galley = p.layout_job(job);
    let height = galley.size().y;
    let (rect, _) = ui.allocate_exact_size(egui::vec2(width, height), Sense::hover());
    ui.painter().galley(rect.min, galley, color);
}

fn push_rich_segments(job: &mut egui::text::LayoutJob, text: &str, size: f32, base_color: Color32) {
    let mut in_code = false;
    for part in text.split('`') {
        if !part.is_empty() {
            if in_code {
                let fmt = egui::text::TextFormat {
                    font_id: FontId::monospace((size - 1.0).max(8.0)),
                    color: theme::TEXT,
                    background: theme::BG_CARD,
                    expand_bg: 2.0,
                    line_height: Some(size * 1.5),
                    ..Default::default()
                };
                job.append(part, 0.0, fmt);
            } else {
                let mut bold = false;
                for sub in part.split("**") {
                    if !sub.is_empty() {
                        let fmt = egui::text::TextFormat {
                            font_id: FontId::proportional(size),
                            color: if bold { theme::TEXT } else { base_color },
                            line_height: Some(size * 1.5),
                            ..Default::default()
                        };
                        job.append(sub, 0.0, fmt);
                    }
                    bold = !bold;
                }
            }
        }
        in_code = !in_code;
    }
}

fn small_button(ui: &mut Ui, label: &str, fill: Color32, color: Color32) -> egui::Response {
    ui.add(
        egui::Button::new(RichText::new(label).size(11.0).color(color))
            .fill(fill)
            .stroke(Stroke::new(1.0, theme::BORDER))
            .corner_radius(7)
            .min_size(egui::vec2(0.0, 26.0)),
    )
}

fn worker_data() -> [(
    &'static str,
    &'static str,
    &'static str,
    Color32,
    &'static str,
    &'static str,
    i32,
    i32,
    f32,
    bool,
    bool,
); 3] {
    [
        (
            "W1",
            "Auth API",
            "RUNNING",
            theme::MINT,
            "worktree/auth",
            "",
            3,
            1,
            0.64,
            true,
            false,
        ),
        (
            "W2",
            "Tests",
            "QUEUED",
            theme::TEXT_MUTED,
            "worktree/tests",
            "waiting on W1",
            0,
            0,
            0.0,
            false,
            false,
        ),
        (
            "W3",
            "Review",
            "NEEDS YOU",
            theme::ACCENT,
            "worktree/review",
            "1 question",
            0,
            0,
            0.38,
            false,
            true,
        ),
    ]
}

fn paint_plan_row(
    p: &egui::Painter,
    rect: Rect,
    status: PlanStatus,
    name: &str,
    owner: &str,
    meta: &str,
) {
    if status == PlanStatus::Active {
        paint_card(p, rect, 7, theme::BG_SELECTED, Color32::TRANSPARENT);
    }
    let cy = rect.center().y;
    match status {
        PlanStatus::Done => {
            paint_check_icon(p, egui::pos2(rect.left() + 10.0, cy), 11.0, theme::MINT);
        }
        PlanStatus::Active => {
            p.circle_filled(egui::pos2(rect.left() + 10.0, cy), 3.2, theme::ACCENT);
        }
        PlanStatus::Todo => {
            p.circle_stroke(
                egui::pos2(rect.left() + 10.0, cy),
                3.2,
                Stroke::new(1.0, theme::TEXT_FAINT),
            );
        }
    }
    p.text(
        egui::pos2(rect.left() + 24.0, cy),
        Align2::LEFT_CENTER,
        name,
        FontId::proportional(12.2),
        if status == PlanStatus::Done {
            theme::TEXT_MUTED
        } else if status == PlanStatus::Active {
            theme::TEXT
        } else {
            theme::TEXT_MUTED
        },
    );
    let owner_rect = Rect::from_min_size(
        egui::pos2(rect.right() - 98.0, cy - 9.0),
        egui::vec2(34.0, 18.0),
    );
    paint_card(p, owner_rect, 4, theme::BG_CARD, Color32::TRANSPARENT);
    p.text(
        owner_rect.center(),
        Align2::CENTER_CENTER,
        owner,
        FontId::monospace(9.5),
        theme::TEXT_MUTED,
    );
    p.text(
        egui::pos2(rect.right() - 6.0, cy),
        Align2::RIGHT_CENTER,
        meta,
        FontId::proportional(10.5),
        theme::TEXT_FAINT,
    );
}

fn paint_worker_card(
    p: &egui::Painter,
    rect: Rect,
    id: &str,
    name: &str,
    state: &str,
    state_color: Color32,
    branch: &str,
    note: &str,
    plus: i32,
    minus: i32,
    progress: f32,
    active: bool,
    needs: bool,
) {
    let fill = if active {
        theme::BG_SELECTED
    } else if needs {
        Color32::from_rgba_unmultiplied(240, 164, 58, 14)
    } else {
        theme::BG_PANEL_SOFT
    };
    let stroke = if active {
        theme::ACCENT_BORDER
    } else if needs {
        Color32::from_rgba_unmultiplied(240, 164, 58, 42)
    } else {
        theme::BORDER
    };
    paint_card(p, rect, 10, fill, stroke);
    if active {
        p.rect_filled(
            Rect::from_min_size(
                egui::pos2(rect.left(), rect.top() + 8.0),
                egui::vec2(2.0, rect.height() - 16.0),
            ),
            1.0,
            theme::ACCENT,
        );
    }
    p.text(
        egui::pos2(rect.left() + 9.0, rect.top() + 16.0),
        Align2::LEFT_CENTER,
        id,
        FontId::monospace(9.5),
        theme::TEXT_MUTED,
    );
    p.text(
        egui::pos2(rect.left() + 27.0, rect.top() + 16.0),
        Align2::LEFT_CENTER,
        name,
        FontId::proportional(12.0),
        theme::TEXT,
    );
    p.text(
        egui::pos2(rect.right() - 7.0, rect.top() + 16.0),
        Align2::RIGHT_CENTER,
        state,
        FontId::proportional(9.5),
        state_color,
    );
    p.text(
        egui::pos2(rect.left() + 9.0, rect.top() + 36.0),
        Align2::LEFT_CENTER,
        branch,
        FontId::monospace(9.3),
        theme::TEXT_MUTED,
    );
    if plus != 0 || minus != 0 {
        p.text(
            egui::pos2(rect.right() - 32.0, rect.top() + 36.0),
            Align2::RIGHT_CENTER,
            format!("+{plus}"),
            FontId::monospace(9.3),
            theme::MINT,
        );
        p.text(
            egui::pos2(rect.right() - 7.0, rect.top() + 36.0),
            Align2::RIGHT_CENTER,
            format!("−{minus}"),
            FontId::monospace(9.3),
            theme::RED,
        );
    } else if !note.is_empty() {
        p.text(
            egui::pos2(rect.right() - 7.0, rect.top() + 36.0),
            Align2::RIGHT_CENTER,
            note,
            FontId::proportional(9.5),
            theme::TEXT_FAINT,
        );
    }
    let bar = Rect::from_min_size(
        egui::pos2(rect.left() + 9.0, rect.bottom() - 14.0),
        egui::vec2(rect.width() - 18.0, 4.0),
    );
    p.rect_filled(bar, 2.0, Color32::from_rgb(0x2f, 0x2f, 0x2f));
    if progress > 0.0 {
        p.rect_filled(
            Rect::from_min_size(bar.min, egui::vec2(bar.width() * progress, bar.height())),
            2.0,
            if active { theme::ACCENT } else { theme::AMBER },
        );
    }
}

fn paint_change_row(p: &egui::Painter, rect: Rect, file: &str, owner: &str, add: &str, del: &str) {
    paint_glyph(
        p,
        egui::pos2(rect.left() + 12.0, rect.center().y),
        "TS",
        theme::BLUE,
    );
    p.text(
        egui::pos2(rect.left() + 28.0, rect.center().y),
        Align2::LEFT_CENTER,
        file,
        FontId::proportional(11.4),
        theme::TEXT_SECONDARY,
    );
    let chip = Rect::from_min_size(
        egui::pos2(rect.right() - 92.0, rect.center().y - 8.0),
        egui::vec2(26.0, 16.0),
    );
    paint_card(p, chip, 4, theme::BG_CARD, Color32::TRANSPARENT);
    p.text(
        chip.center(),
        Align2::CENTER_CENTER,
        owner,
        FontId::monospace(9.0),
        theme::TEXT_MUTED,
    );
    p.text(
        egui::pos2(rect.right() - 52.0, rect.center().y),
        Align2::RIGHT_CENTER,
        add,
        FontId::monospace(9.5),
        theme::MINT,
    );
    p.text(
        egui::pos2(rect.right() - 8.0, rect.center().y),
        Align2::RIGHT_CENTER,
        del,
        FontId::monospace(9.5),
        theme::RED,
    );
}

fn detail_crumb(ui: &mut Ui, prefix: &str, avatar: Option<(BotTone, &str)>) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 6.0;
        ui.add(egui::Label::new(
            RichText::new("←").size(12.5).color(theme::TEXT_MUTED),
        ));
        ui.add(egui::Label::new(
            RichText::new(prefix).size(11.8).color(theme::TEXT_MUTED),
        ));
        if let Some((tone, name)) = avatar {
            let (r, _) = ui.allocate_exact_size(egui::vec2(20.0, 20.0), Sense::hover());
            paint_bot_avatar(ui.painter(), r, tone, None);
            ui.add(egui::Label::new(
                RichText::new(name)
                    .size(11.8)
                    .strong()
                    .color(theme::TEXT_SECONDARY),
            ));
        }
    });
}

fn detail_title(ui: &mut Ui, title: &str) {
    ui.add(egui::Label::new(RichText::new(title).size(19.0).strong().color(theme::TEXT)).wrap());
}

fn detail_status(ui: &mut Ui, color: Color32, status: &str, meta: &str) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 7.0;
        let (r, _) = ui.allocate_exact_size(egui::vec2(8.0, 12.0), Sense::hover());
        ui.painter().circle_filled(r.center(), 3.2, color);
        ui.add(egui::Label::new(
            RichText::new(status)
                .size(12.0)
                .color(theme::TEXT_SECONDARY),
        ));
        ui.add(egui::Label::new(
            RichText::new(meta).size(11.5).color(theme::TEXT_MUTED),
        ));
    });
}

fn detail_chips(ui: &mut Ui, chips: &[(&str, Color32)]) {
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = egui::vec2(6.0, 4.0);
        for (label, color) in chips {
            orca_status_pill(ui, Some(*color), label, false);
        }
    });
}

fn detail_chat_tab(ui: &mut Ui, tab: &str, link: &str) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 10.0;
        ui.add(egui::Label::new(
            RichText::new(tab).size(12.0).strong().color(theme::TEXT),
        ));
        ui.add(egui::Label::new(
            RichText::new(link).size(11.5).color(theme::TEXT_MUTED),
        ));
        ui.add(egui::Label::new(
            RichText::new("↗").size(11.5).color(theme::TEXT_MUTED),
        ));
    });
}

fn detail_done_means(ui: &mut Ui, text: &str) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 10.0;
        ui.add_sized(
            [80.0, 18.0],
            egui::Label::new(
                RichText::new("Done means")
                    .size(11.8)
                    .color(theme::TEXT_MUTED),
            ),
        );
        ui.add(
            egui::Label::new(RichText::new(text).size(12.2).color(theme::TEXT_SECONDARY)).wrap(),
        );
    });
}

fn detail_section_label(ui: &mut Ui, text: &str) {
    ui.add(egui::Label::new(
        RichText::new(text).size(11.8).color(theme::TEXT_MUTED),
    ));
}

fn detail_diff_card(ui: &mut Ui, file: &str, add: &str, del: &str) {
    egui::Frame::NONE
        .fill(theme::BG_PANEL_SOFT)
        .stroke(Stroke::new(1.0, theme::BORDER))
        .corner_radius(10)
        .inner_margin(Margin::ZERO)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            let head = Rect::from_min_size(ui.cursor().min, egui::vec2(ui.available_width(), 30.0));
            let (_, _) =
                ui.allocate_exact_size(egui::vec2(ui.available_width(), 30.0), Sense::hover());
            paint_glyph(
                ui.painter(),
                egui::pos2(head.left() + 14.0, head.center().y),
                "TS",
                theme::BLUE,
            );
            ui.painter().text(
                egui::pos2(head.left() + 29.0, head.center().y),
                Align2::LEFT_CENTER,
                file,
                FontId::proportional(11.2),
                theme::TEXT_SECONDARY,
            );
            ui.painter().text(
                egui::pos2(head.right() - 9.0, head.center().y),
                Align2::RIGHT_CENTER,
                del,
                FontId::monospace(9.5),
                theme::RED,
            );
            ui.painter().text(
                egui::pos2(head.right() - 42.0, head.center().y),
                Align2::RIGHT_CENTER,
                add,
                FontId::monospace(9.5),
                theme::MINT,
            );
            ui.painter().line_segment(
                [
                    egui::pos2(head.left(), head.bottom()),
                    egui::pos2(head.right(), head.bottom()),
                ],
                Stroke::new(1.0, theme::BORDER_SOFT),
            );
            for (sign, line, kind) in [
                ("−", "if (!session) return null;", -1i8),
                ("+", "if (!session || session.expired) {", 1),
                ("+", "  await revokeSession(session.id);", 1),
                ("+", "  return null;", 1),
                ("+", "}", 1),
            ] {
                let (row, _) =
                    ui.allocate_exact_size(egui::vec2(ui.available_width(), 19.0), Sense::hover());
                let fill = if kind > 0 {
                    Color32::from_rgba_unmultiplied(86, 201, 148, 22)
                } else {
                    Color32::from_rgba_unmultiplied(239, 119, 119, 22)
                };
                ui.painter().rect_filled(row, 0.0, fill);
                ui.painter().text(
                    egui::pos2(row.left() + 12.0, row.center().y),
                    Align2::LEFT_CENTER,
                    format!("{sign}  {line}"),
                    FontId::monospace(10.2),
                    if kind > 0 {
                        Color32::from_rgb(0x9a, 0xd5, 0xb8)
                    } else {
                        Color32::from_rgb(0xe4, 0xa0, 0xa0)
                    },
                );
            }
        });
}

fn detail_message_card(
    ui: &mut Ui,
    tone: BotTone,
    name: &str,
    time: &str,
    text: &str,
    actions: &[(&str, bool)],
) -> egui::Response {
    egui::Frame::NONE
        .fill(theme::BG_CARD)
        .stroke(Stroke::new(1.0, theme::BORDER))
        .corner_radius(12)
        .inner_margin(Margin::same(10))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.spacing_mut().item_spacing.y = 7.0;
            ui.horizontal(|ui| {
                let (av, _) = ui.allocate_exact_size(egui::vec2(20.0, 20.0), Sense::hover());
                paint_bot_avatar(ui.painter(), av, tone, None);
                ui.add(egui::Label::new(
                    RichText::new(name)
                        .size(12.0)
                        .strong()
                        .color(theme::TEXT_SECONDARY),
                ));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.add(egui::Label::new(
                        RichText::new(time).size(10.5).color(theme::TEXT_FAINT),
                    ));
                });
            });
            for paragraph in text.split("\n\n") {
                orca_paragraph(ui, paragraph, 13.0, theme::TEXT_SECONDARY);
            }
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing = egui::vec2(7.0, 5.0);
                for (label, primary) in actions {
                    let (fill, stroke, color) = if *primary {
                        (
                            Color32::from_rgba_unmultiplied(240, 164, 58, 26),
                            theme::ACCENT_BORDER,
                            theme::ACCENT_LIGHT,
                        )
                    } else {
                        (
                            Color32::from_rgb(0x25, 0x25, 0x25),
                            theme::BORDER_STRONG,
                            theme::TEXT_SECONDARY,
                        )
                    };
                    ui.add(
                        egui::Button::new(RichText::new(*label).size(11.0).color(color))
                            .fill(fill)
                            .stroke(Stroke::new(1.0, stroke))
                            .corner_radius(8)
                            .min_size(egui::vec2(0.0, 29.0)),
                    );
                }
            });
        })
        .response
}

fn detail_activity(ui: &mut Ui, icon: ActivityIcon, text: &str, time: &str, sub: Option<&str>) {
    let p = ui.painter().clone();
    let avail = ui.available_width();
    if avail < 60.0 {
        return;
    }
    let time_g = p.layout_no_wrap(
        time.to_owned(),
        FontId::proportional(10.3),
        theme::TEXT_FAINT,
    );
    let time_w = time_g.size().x;
    let text_w = (avail - 15.0 - 8.0 - 8.0 - time_w).max(40.0);
    let mut job = egui::text::LayoutJob::default();
    push_rich_segments(&mut job, text, 12.0, theme::TEXT_MUTED);
    job.wrap.max_width = text_w;
    let text_g = p.layout_job(job);
    let text_h = text_g.size().y;
    let sub_h = if sub.is_some() { 16.0 } else { 0.0 };
    let row_h = text_h.max(17.0) + sub_h;
    let (row, _) = ui.allocate_exact_size(egui::vec2(avail, row_h), Sense::hover());
    paint_activity_icon(
        &p,
        egui::pos2(row.left() + 7.5, row.top() + 8.5),
        icon,
        theme::TEXT_MUTED,
    );
    let text_x = row.left() + 23.0;
    p.galley(egui::pos2(text_x, row.top()), text_g, theme::TEXT_MUTED);
    p.galley(
        egui::pos2(row.right() - time_g.size().x, row.top() + 1.0),
        time_g,
        theme::TEXT_FAINT,
    );
    if let Some(sub) = sub {
        p.text(
            egui::pos2(text_x, row.top() + text_h + 2.0),
            Align2::LEFT_TOP,
            sub,
            FontId::proportional(10.5),
            theme::TEXT_FAINT,
        );
    }
}

fn detail_stat_chips(ui: &mut Ui) {
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = egui::vec2(6.0, 4.0);
        orca_status_pill(ui, Some(theme::MINT), "+3 additions", true);
        orca_status_pill(ui, Some(theme::RED), "−1 deletions", true);
        orca_status_pill(ui, None, "2 files changed", false);
    });
}

impl CodeIdeApp {
    fn maybe_capture_screenshot(&mut self, ctx: &egui::Context) {
        if self.screenshot_path.is_none() || self.screenshot_requested {
            return;
        }
        if self.screenshot_frames > 0 {
            self.screenshot_frames -= 1;
            ctx.request_repaint();
            return;
        }
        self.screenshot_requested = true;
        let Some(path) = self.screenshot_path.clone() else {
            return;
        };
        let ctx2 = ctx.clone();
        ctx.request_screenshot(move |image| {
            let [w, h] = image.resolution();
            let mut rgba = Vec::with_capacity(w * h * 4);
            for pixel in image.pixels() {
                rgba.extend_from_slice(&pixel.to_srgba_unmultiplied());
            }
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = image::save_buffer(
                &path,
                &rgba,
                w as u32,
                h as u32,
                image::ExtendedColorType::Rgba8,
            );
            ctx2.send_viewport_cmd(egui::ViewportCommand::Close);
        });
    }
}

#[cfg(test)]
mod orca_layout_tests {
    use super::*;

    fn screen() -> Rect {
        Rect::from_min_size(Pos2::ZERO, egui::vec2(1600.0, 960.0))
    }

    #[test]
    fn default_layout_matches_resizable_shell() {
        let l = OrcaLayout::compute(screen(), &LayoutState::default(), AppMode::Code, false);
        assert!((l.sidebar.width() - 340.0).abs() < 0.5);
        assert!((l.detail.width() - 510.0).abs() < 0.5);
        assert!((l.center.width() - 750.0).abs() < 0.5);
        assert!((l.left_handle.center().x - l.sidebar.right()).abs() < 0.5);
        assert!((l.right_handle.center().x - l.detail.left()).abs() < 0.5);
    }

    #[test]
    fn resize_state_changes_panel_extents() {
        let mut state = LayoutState::default();
        state.left_width = 440.0;
        state.right_width = 600.0;
        state.composer_height = 160.0;
        state.reply_height = 150.0;
        state.projects_height = 120.0;
        let l = OrcaLayout::compute(screen(), &state, AppMode::Code, true);
        assert!((l.sidebar.width() - 440.0).abs() < 0.5);
        assert!((l.detail.width() - 600.0).abs() < 0.5);
        assert!((l.center.width() - (1600.0 - 440.0 - 600.0)).abs() < 0.5);
        assert!((l.projects.height() - 120.0).abs() < 0.5);
        assert!((l.composer_band.height() - 160.0).abs() < 0.5);
        assert!((l.reply.height() - 150.0).abs() < 0.5);
        assert!(l.console.is_some());
        assert!(l.console_handle.is_some());
    }

    #[test]
    fn narrow_window_clamps_columns_without_overlap() {
        let small = Rect::from_min_size(Pos2::ZERO, egui::vec2(1120.0, 720.0));
        let l = OrcaLayout::compute(small, &LayoutState::default(), AppMode::Orchestrate, false);
        assert!(l.sidebar.width() >= 180.0);
        assert!(l.detail.width() >= 220.0);
        assert!(l.center.width() >= 250.0);
        assert!((l.sidebar.right() - l.center.left()).abs() < 0.5);
        assert!((l.detail.left() - l.center.right()).abs() < 0.5);
    }
}
