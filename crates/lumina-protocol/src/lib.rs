use serde::{Deserialize, Serialize};
use ts_rs::TS;

const EXPORT_DIR: &str = "../../../apps/desktop/src/core/generated/";

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct BootstrapResponse {
    pub protocol_version: String,
    pub app_version: String,
    pub initial_mode: Option<String>,
    pub initial_stage: Option<String>,
    pub capture: bool,
    pub initial_path: Option<String>,
    pub initial_console_open: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct FileNode {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub has_children: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct WorkspaceSnapshot {
    pub root: String,
    pub name: String,
    pub children: Vec<FileNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DocumentSnapshot {
    pub doc_id: u32,
    pub path: Option<String>,
    pub name: String,
    pub content: String,
    pub revision: u32,
    pub language: String,
    pub line_ending: String,
    pub dirty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct TextChange {
    /// UTF-16 code unit offset, matching CodeMirror's change ranges.
    pub from: usize,
    pub to: usize,
    pub insert: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct ApplyEditsResult {
    pub doc_id: u32,
    pub revision: u32,
    pub dirty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct SaveDocumentResult {
    pub doc_id: u32,
    pub path: String,
    pub name: String,
    pub revision: u32,
    pub dirty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct TerminalRunResult {
    pub run_id: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct TerminalEvent {
    pub run_id: u32,
    pub line: Option<String>,
    pub done: bool,
    pub exit_code: Option<i32>,
    pub canceled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct LayoutSettings {
    pub left_width: f32,
    pub right_width: f32,
    pub projects_height: f32,
    pub composer_height: f32,
    pub reply_height: f32,
    pub console_height: f32,
}

impl Default for LayoutSettings {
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

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AppSettings {
    pub layout: LayoutSettings,
    pub brightness: f32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            layout: LayoutSettings::default(),
            brightness: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(
    tag = "method",
    content = "params",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub enum CoreRequest {
    WorkspaceOpenFolder {
        path: Option<String>,
    },
    WorkspaceListDir {
        path: String,
    },
    DocumentOpen {
        path: String,
    },
    DocumentNew,
    DocumentApplyEdits {
        doc_id: u32,
        base_revision: u32,
        changes: Vec<TextChange>,
    },
    DocumentSave {
        doc_id: u32,
    },
    DocumentSaveAs {
        doc_id: u32,
        path: String,
    },
    DocumentClose {
        doc_id: u32,
    },
    TerminalRun {
        cwd: Option<String>,
        command: String,
    },
    SettingsGet,
    SettingsSet {
        settings: AppSettings,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    content = "data",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub enum CoreResponse {
    Workspace(WorkspaceSnapshot),
    FileNodes(Vec<FileNode>),
    Document(DocumentSnapshot),
    EditApplied(ApplyEditsResult),
    Saved(SaveDocumentResult),
    Closed,
    TerminalStarted(TerminalRunResult),
    Settings(AppSettings),
    Ok,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct CoreError {
    pub code: String,
    pub message: String,
}

impl CoreError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

// Keep the constant referenced so the export path is documented next to the types.
#[allow(dead_code)]
fn _export_dir() -> &'static str {
    EXPORT_DIR
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protocol_serializes_as_camel_case() {
        let req = CoreRequest::DocumentApplyEdits {
            doc_id: 7,
            base_revision: 3,
            changes: vec![TextChange {
                from: 0,
                to: 1,
                insert: "x".into(),
            }],
        };
        let value = serde_json::to_value(&req).unwrap();
        assert_eq!(value["method"], "documentApplyEdits");
        assert_eq!(value["params"]["docId"], 7);
        assert_eq!(value["params"]["baseRevision"], 3);
        assert_eq!(value["params"]["changes"][0]["insert"], "x");
    }
}
