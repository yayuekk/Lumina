use std::path::PathBuf;
use std::sync::Arc;

use lumina_core::Core;
use lumina_protocol::{
    AgentEvent, BootstrapResponse, CoreError, CoreRequest, CoreResponse, DebugEvent,
    OrchestrateEvent, TerminalEvent, TerminalSessionEvent,
};
use tauri::{Emitter, Manager, State};

struct AppState {
    core: Arc<Core>,
    bootstrap: BootstrapResponse,
}

#[tauri::command]
fn bootstrap(state: State<'_, AppState>) -> BootstrapResponse {
    state.bootstrap.clone()
}

#[tauri::command]
fn window_control(window: tauri::WebviewWindow, action: String) -> Result<(), String> {
    match action.as_str() {
        "minimize" => window.minimize().map_err(|e| e.to_string()),
        "maximize" => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize().map_err(|e| e.to_string())
            } else {
                window.maximize().map_err(|e| e.to_string())
            }
        }
        "drag" => window.start_dragging().map_err(|e| e.to_string()),
        "close" => window.close().map_err(|e| e.to_string()),
        _ => Err(format!("Unsupported window action: {action}")),
    }
}

#[tauri::command]
async fn core_request(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    request: CoreRequest,
) -> Result<CoreResponse, CoreError> {
    if let CoreRequest::TerminalRun { cwd, command } = request {
        let core = state.core.clone();
        let sink = Arc::new(move |event: TerminalEvent| {
            let _ = app.emit("lumina://terminal", event);
        });
        let result = core.terminal_run(cwd, command, sink)?;
        return Ok(CoreResponse::TerminalStarted(result));
    }

    let core = state.core.clone();
    tauri::async_runtime::spawn_blocking(move || core.handle(request))
        .await
        .map_err(|e| CoreError::new("taskJoin", e.to_string()))?
}

fn user_facing_path_string(path: PathBuf) -> String {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }
        if let Some(rest) = text.strip_prefix(r"\\?\") {
            return rest.to_string();
        }
    }
    path.to_string_lossy().into_owned()
}

#[tauri::command]
async fn host_pick_file(window: tauri::WebviewWindow) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("Open File")
            .set_parent(&window)
            .pick_file()
            .map(user_facing_path_string)
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
async fn host_pick_folder(window: tauri::WebviewWindow) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("Open Project Folder")
            .set_parent(&window)
            .pick_folder()
            .map(user_facing_path_string)
    })
    .await
    .ok()
    .flatten()
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveDialogRequest {
    default_name: Option<String>,
    directory: Option<String>,
}

#[tauri::command]
async fn host_save_file(
    window: tauri::WebviewWindow,
    request: SaveDialogRequest,
) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("Save File")
            .set_parent(&window);
        if let Some(name) = request.default_name {
            dialog = dialog.set_file_name(name);
        }
        if let Some(dir) = request.directory {
            dialog = dialog.set_directory(dir);
        }
        dialog.save_file().map(user_facing_path_string)
    })
    .await
    .ok()
    .flatten()
}

fn initial_path_from_args() -> Option<String> {
    std::env::args()
        .skip(1)
        .find(|arg| !arg.starts_with('-') && PathBuf::from(arg).exists())
        .map(|arg| {
            user_facing_path_string(
                std::fs::canonicalize(&arg).unwrap_or_else(|_| PathBuf::from(&arg)),
            )
        })
}

pub fn run() {
    let capture = std::env::var("LUMINA_CAPTURE").ok().as_deref() == Some("1");
    let initial_stage = std::env::var("LUMINA_STAGE")
        .ok()
        .filter(|v| !v.trim().is_empty());
    let initial_console_open = initial_stage
        .as_deref()
        .map(|stage| stage.eq_ignore_ascii_case("console"))
        .unwrap_or(false);
    let bootstrap_data = BootstrapResponse {
        protocol_version: "1.0.0".to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        initial_mode: std::env::var("LUMINA_MODE")
            .ok()
            .filter(|v| !v.trim().is_empty()),
        initial_stage,
        capture,
        initial_path: initial_path_from_args(),
        initial_console_open,
    };

    tauri::Builder::default()
        .setup(move |app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("lumina-agent-ide"));
            let settings_path = data_dir.join("settings.json");
            let bundled_plugins = app
                .path()
                .resource_dir()
                .ok()
                .map(|dir| dir.join("plugins"));
            let custom_plugins = Some(data_dir.join("plugins"));
            let official_plugins = Some(data_dir.join("official-plugins"));
            let core = Arc::new(Core::with_plugin_dirs(
                settings_path,
                bundled_plugins,
                custom_plugins,
                official_plugins,
            ));
            let agent_app = app.handle().clone();
            core.set_agent_sink(Arc::new(move |event: AgentEvent| {
                let _ = agent_app.emit("lumina://agent", event);
            }));
            let orchestrate_app = app.handle().clone();
            core.set_orchestrate_sink(Arc::new(move |event: OrchestrateEvent| {
                let _ = orchestrate_app.emit("lumina://orchestrate", event);
            }));
            let debug_app = app.handle().clone();
            core.set_debug_sink(Arc::new(move |event: DebugEvent| {
                let _ = debug_app.emit("lumina://debug", event);
            }));
            let terminal_app = app.handle().clone();
            core.set_terminal_sink(Arc::new(move |event: TerminalSessionEvent| {
                let _ = terminal_app.emit("lumina://terminal-session", event);
            }));
            app.manage(AppState {
                core,
                bootstrap: bootstrap_data.clone(),
            });

            if bootstrap_data.capture {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_position(tauri::LogicalPosition::new(360.0, 70.0));
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            window_control,
            core_request,
            host_pick_file,
            host_pick_folder,
            host_save_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running LUMINA desktop shell");
}
