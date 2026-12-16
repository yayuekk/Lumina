#![allow(dead_code)]
//! Lumina / Code-IDE Orca-style dark theme tokens, fonts, global visuals, and icon.

use std::sync::Arc;

use eframe::egui::{
    self, Color32, FontData, FontDefinitions, FontFamily, FontId, Stroke, TextStyle,
};

pub const BG_ROOT: Color32 = Color32::from_rgb(0x14, 0x14, 0x14);
pub const BG_APP: Color32 = Color32::from_rgb(0x15, 0x15, 0x15);
pub const BG_PANEL: Color32 = Color32::from_rgb(0x1b, 0x1b, 0x1b);
pub const BG_PANEL_SOFT: Color32 = Color32::from_rgb(0x18, 0x18, 0x18);
pub const BG_CARD: Color32 = Color32::from_rgb(0x1f, 0x1f, 0x1f);
pub const BG_EDITOR: Color32 = Color32::from_rgb(0x11, 0x11, 0x11);
pub const BG_STAGE: Color32 = Color32::from_rgb(0x1a, 0x1a, 0x1a);
pub const BG_TERMINAL: Color32 = BG_EDITOR;
pub const BG_STATUS: Color32 = Color32::from_rgb(0x13, 0x13, 0x13);
pub const BG_INPUT: Color32 = Color32::from_rgb(0x20, 0x20, 0x20);
pub const BG_HOVER: Color32 = Color32::from_rgb(0x29, 0x29, 0x29);
pub const BG_SELECTED: Color32 = Color32::from_rgb(0x2b, 0x2b, 0x2b);

pub const BORDER: Color32 = Color32::from_rgb(0x2a, 0x2a, 0x2a);
pub const BORDER_SOFT: Color32 = Color32::from_rgb(0x22, 0x22, 0x22);
pub const BORDER_STRONG: Color32 = Color32::from_rgb(0x38, 0x38, 0x38);

pub const TEXT: Color32 = Color32::from_rgb(0xe6, 0xe6, 0xe6);
pub const TEXT_SECONDARY: Color32 = Color32::from_rgb(0xb4, 0xb4, 0xb4);
pub const TEXT_MUTED: Color32 = Color32::from_rgb(0x83, 0x83, 0x83);
pub const TEXT_FAINT: Color32 = Color32::from_rgb(0x5c, 0x5c, 0x5c);
pub const TEXT_DIM: Color32 = TEXT_MUTED;

pub const ACCENT: Color32 = Color32::from_rgb(0xf0, 0xa4, 0x3a);
pub const ACCENT_LIGHT: Color32 = Color32::from_rgb(0xf4, 0xbe, 0x77);
pub const ACCENT_SOFT: Color32 = Color32::from_rgba_unmultiplied_const(240, 164, 58, 30);
pub const ACCENT_BORDER: Color32 = Color32::from_rgba_unmultiplied_const(240, 164, 58, 78);
pub const ACCENT_GLOW: Color32 = Color32::from_rgba_unmultiplied_const(240, 164, 58, 20);

pub const MINT: Color32 = Color32::from_rgb(0x56, 0xc9, 0x94);
pub const MINT_SOFT: Color32 = Color32::from_rgba_unmultiplied_const(86, 201, 148, 26);
pub const CYAN: Color32 = Color32::from_rgb(0x76, 0xc8, 0xc3);
pub const AMBER: Color32 = Color32::from_rgb(0xe7, 0xb4, 0x5a);
pub const AMBER_SOFT: Color32 = Color32::from_rgba_unmultiplied_const(231, 180, 90, 26);
pub const RED: Color32 = Color32::from_rgb(0xef, 0x77, 0x77);
pub const RED_SOFT: Color32 = Color32::from_rgba_unmultiplied_const(239, 119, 119, 26);
pub const BLUE: Color32 = Color32::from_rgb(0x78, 0xa8, 0xf5);
pub const PURPLE: Color32 = Color32::from_rgb(0xb6, 0xa0, 0xf0);
pub const GUTTER_TEXT: Color32 = Color32::from_rgb(0x4f, 0x4f, 0x4f);

/// Syntax palette for the Orca-style dark code canvas.
#[derive(Clone)]
pub struct Palette {
    pub default_text: Color32,
    pub keyword: Color32,
    pub type_name: Color32,
    pub function: Color32,
    pub string: Color32,
    pub number: Color32,
    pub comment: Color32,
    pub macro_name: Color32,
}

pub fn dark_palette() -> Palette {
    Palette {
        default_text: Color32::from_rgb(0xc7, 0xc7, 0xc7),
        keyword: Color32::from_rgb(0xb7, 0xa1, 0xf2),
        type_name: Color32::from_rgb(0x73, 0xc5, 0xd5),
        function: Color32::from_rgb(0x77, 0xa9, 0xf7),
        string: Color32::from_rgb(0xa7, 0xd7, 0x8f),
        number: Color32::from_rgb(0xd9, 0xa4, 0x6f),
        comment: Color32::from_rgb(0x5f, 0x5f, 0x5f),
        macro_name: Color32::from_rgb(0xe0, 0xa5, 0xd8),
    }
}

pub fn editor_font(size: f32) -> FontId {
    FontId::new(size, FontFamily::Monospace)
}

fn first_existing(paths: &[&str]) -> Option<Vec<u8>> {
    paths.iter().find_map(|path| std::fs::read(path).ok())
}

fn ui_font_candidates() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &[
            r"C:\Windows\Fonts\SegUIVar.ttf",
            r"C:\Windows\Fonts\segoeui.ttf",
        ]
    } else if cfg!(target_os = "macos") {
        &[
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
        ]
    } else {
        &[
            "/usr/share/fonts/truetype/inter/Inter-Regular.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    }
}

fn code_font_candidates() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &[
            r"C:\Windows\Fonts\CascadiaCode.ttf",
            r"C:\Windows\Fonts\CascadiaMono.ttf",
            r"C:\Windows\Fonts\consola.ttf",
        ]
    } else if cfg!(target_os = "macos") {
        &[
            "/System/Library/Fonts/SFNSMono.ttf",
            "/System/Library/Fonts/Menlo.ttc",
        ]
    } else {
        &[
            "/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Regular.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        ]
    }
}

fn cjk_font_candidates() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &[
            r"C:\Windows\Fonts\msyh.ttc",
            r"C:\Windows\Fonts\msyh.ttf",
            r"C:\Windows\Fonts\simhei.ttf",
        ]
    } else if cfg!(target_os = "macos") {
        &[
            "/System/Library/Fonts/PingFang.ttc",
            "/System/Library/Fonts/STHeiti Light.ttc",
        ]
    } else {
        &[
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
            "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    }
}

/// Install the UI face, code face, and a CJK fallback.
pub fn install_fonts(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();

    if let Some(bytes) = first_existing(ui_font_candidates()) {
        fonts.font_data.insert(
            "lumina_ui".to_owned(),
            Arc::new(FontData::from_owned(bytes)),
        );
        if let Some(family) = fonts.families.get_mut(&FontFamily::Proportional) {
            family.insert(0, "lumina_ui".to_owned());
        }
    }

    if let Some(bytes) = first_existing(code_font_candidates()) {
        fonts.font_data.insert(
            "lumina_code".to_owned(),
            Arc::new(FontData::from_owned(bytes)),
        );
        if let Some(family) = fonts.families.get_mut(&FontFamily::Monospace) {
            family.insert(0, "lumina_code".to_owned());
        }
    }

    if let Some(bytes) = first_existing(cjk_font_candidates()) {
        fonts.font_data.insert(
            "lumina_cjk".to_owned(),
            Arc::new(FontData::from_owned(bytes)),
        );
        for family in [FontFamily::Proportional, FontFamily::Monospace] {
            fonts
                .families
                .entry(family)
                .or_default()
                .push("lumina_cjk".to_owned());
        }
    }

    ctx.set_fonts(fonts);
}

/// Apply the Orca-style dark visual system and base text sizes.
pub fn apply_theme(ctx: &egui::Context, code_font_size: f32) {
    let mut visuals = egui::Visuals::dark();
    visuals.panel_fill = BG_APP;
    visuals.window_fill = BG_PANEL;
    visuals.extreme_bg_color = BG_EDITOR;
    visuals.faint_bg_color = BG_PANEL_SOFT;
    visuals.selection.bg_fill = Color32::from_rgba_unmultiplied(240, 164, 58, 82);
    visuals.selection.stroke = Stroke::new(1.0, ACCENT_LIGHT);
    visuals.hyperlink_color = BLUE;

    visuals.widgets.noninteractive.bg_fill = BG_PANEL;
    visuals.widgets.noninteractive.weak_bg_fill = BG_PANEL_SOFT;
    visuals.widgets.noninteractive.bg_stroke = Stroke::new(1.0, BORDER);
    visuals.widgets.noninteractive.fg_stroke = Stroke::new(1.0, TEXT_SECONDARY);
    visuals.widgets.noninteractive.corner_radius = egui::CornerRadius::same(8);

    visuals.widgets.inactive.bg_fill = Color32::from_rgb(0x24, 0x24, 0x24);
    visuals.widgets.inactive.weak_bg_fill = Color32::from_rgb(0x20, 0x20, 0x20);
    visuals.widgets.inactive.bg_stroke = Stroke::new(1.0, BORDER);
    visuals.widgets.inactive.fg_stroke = Stroke::new(1.0, TEXT_SECONDARY);
    visuals.widgets.inactive.corner_radius = egui::CornerRadius::same(8);

    visuals.widgets.hovered.bg_fill = Color32::from_rgb(0x2e, 0x2e, 0x2e);
    visuals.widgets.hovered.weak_bg_fill = Color32::from_rgb(0x2a, 0x2a, 0x2a);
    visuals.widgets.hovered.bg_stroke = Stroke::new(1.0, BORDER_STRONG);
    visuals.widgets.hovered.fg_stroke = Stroke::new(1.0, TEXT);
    visuals.widgets.hovered.corner_radius = egui::CornerRadius::same(8);

    visuals.widgets.active.bg_fill = Color32::from_rgb(0x3b, 0x2e, 0x1c);
    visuals.widgets.active.weak_bg_fill = ACCENT_SOFT;
    visuals.widgets.active.bg_stroke = Stroke::new(1.0, ACCENT_BORDER);
    visuals.widgets.active.fg_stroke = Stroke::new(1.0, Color32::WHITE);
    visuals.widgets.active.corner_radius = egui::CornerRadius::same(8);

    visuals.widgets.open.bg_fill = Color32::from_rgb(0x2a, 0x2a, 0x2a);
    visuals.widgets.open.weak_bg_fill = ACCENT_SOFT;
    visuals.widgets.open.bg_stroke = Stroke::new(1.0, ACCENT_BORDER);
    visuals.widgets.open.fg_stroke = Stroke::new(1.0, TEXT);
    visuals.widgets.open.corner_radius = egui::CornerRadius::same(8);

    ctx.set_visuals(visuals);

    ctx.all_styles_mut(|style| {
        style.spacing.item_spacing = egui::vec2(8.0, 5.0);
        style.spacing.button_padding = egui::vec2(10.0, 5.0);
        style.spacing.menu_margin = egui::Margin::same(7);
        style
            .text_styles
            .insert(TextStyle::Body, FontId::new(13.0, FontFamily::Proportional));
        style.text_styles.insert(
            TextStyle::Button,
            FontId::new(11.5, FontFamily::Proportional),
        );
        style.text_styles.insert(
            TextStyle::Small,
            FontId::new(10.0, FontFamily::Proportional),
        );
        style.text_styles.insert(
            TextStyle::Heading,
            FontId::new(18.0, FontFamily::Proportional),
        );
        style
            .text_styles
            .insert(TextStyle::Monospace, editor_font(code_font_size));
    });
}

/// Programmatic 64×64 app icon: dark rounded tile with an orange `L` spark.
pub fn app_icon() -> egui::IconData {
    const S: u32 = 64;
    let mut rgba = vec![0u8; (S * S * 4) as usize];

    let top = [0x2c as f32, 0x2c as f32, 0x2c as f32];
    let bottom = [0x18 as f32, 0x18 as f32, 0x18 as f32];
    let radius = 15.0_f32;
    let half = 3.2_f32;
    let segments: [(f32, f32, f32, f32); 3] = [
        (23.0, 18.0, 23.0, 46.0),
        (23.0, 46.0, 44.0, 46.0),
        (39.0, 21.0, 45.0, 27.0),
    ];

    for y in 0..S {
        for x in 0..S {
            let fx = x as f32;
            let fy = y as f32;

            let cx = fx.clamp(radius, (S as f32 - 1.0) - radius);
            let cy = fy.clamp(radius, (S as f32 - 1.0) - radius);
            let dist = ((fx - cx).powi(2) + (fy - cy).powi(2)).sqrt();
            let shape_cov = (radius - dist + 0.5).clamp(0.0, 1.0);
            if shape_cov <= 0.0 {
                continue;
            }

            let t = fy / S as f32;
            let mut c = [
                top[0] + (bottom[0] - top[0]) * t,
                top[1] + (bottom[1] - top[1]) * t,
                top[2] + (bottom[2] - top[2]) * t,
            ];

            let mut glyph = 0.0_f32;
            for (ax, ay, bx, by) in segments {
                let d = dist_to_segment(fx, fy, ax, ay, bx, by);
                glyph = glyph.max((half - d + 0.5).clamp(0.0, 1.0));
            }
            if glyph > 0.0 {
                let orange = [0xf4 as f32, 0xbe as f32, 0x77 as f32];
                for k in 0..3 {
                    c[k] = c[k] + (orange[k] - c[k]) * glyph;
                }
            }

            let idx = ((y * S + x) * 4) as usize;
            rgba[idx] = c[0] as u8;
            rgba[idx + 1] = c[1] as u8;
            rgba[idx + 2] = c[2] as u8;
            rgba[idx + 3] = (shape_cov * 255.0) as u8;
        }
    }

    egui::IconData {
        rgba,
        width: S,
        height: S,
    }
}

fn dist_to_segment(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    let (dx, dy) = (bx - ax, by - ay);
    let len2 = dx * dx + dy * dy;
    let t = if len2 <= f32::EPSILON {
        0.0
    } else {
        (((px - ax) * dx + (py - ay) * dy) / len2).clamp(0.0, 1.0)
    };
    let (qx, qy) = (ax + t * dx, ay + t * dy);
    ((px - qx).powi(2) + (py - qy).powi(2)).sqrt()
}
