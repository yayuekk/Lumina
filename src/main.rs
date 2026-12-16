//! Lumina / Code-IDE entry point.
//!
//! The release build hides the Windows console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod editor;
mod file_tree;
mod highlight;
mod terminal;
mod theme;

use std::path::PathBuf;
use std::sync::Arc;

use eframe::egui;

fn main() -> eframe::Result {
    // Open a folder or file supplied by the command line / "Open with".
    let initial: Option<PathBuf> = std::env::args_os().nth(1).map(PathBuf::from);

    let mut viewport = egui::ViewportBuilder::default()
        .with_title("Lumina — Agent IDE")
        .with_app_id("com.lumina.agentide")
        .with_inner_size([1600.0, 960.0])
        .with_min_inner_size([1120.0, 720.0])
        .with_icon(Arc::new(theme::app_icon()));

    // Capture/testing launch mode: keep the window away from desktop overlays on the left.
    if std::env::var("LUMINA_CAPTURE").ok().as_deref() == Some("1") {
        viewport = viewport.with_position([360.0, 70.0]);
    }

    let options = eframe::NativeOptions {
        viewport,
        ..Default::default()
    };

    eframe::run_native(
        "Lumina — Agent IDE",
        options,
        Box::new(move |cc| Ok(Box::new(app::CodeIdeApp::new(cc, initial)))),
    )
}
