use std::collections::{HashMap, hash_map::DefaultHasher};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use lumina_protocol::{
    AppSettings, ApplyEditsResult, CoreError, CoreRequest, CoreResponse, DocumentSnapshot,
    FileNode, SaveDocumentResult, TerminalEvent, TerminalRunResult, TextChange, WorkspaceSnapshot,
};

const MAX_FILE_SIZE: u64 = 8 * 1024 * 1024;
const SKIP_DIRS: &[&str] = &["target", "node_modules", "__pycache__", "dist", "build"];

pub type TerminalSink = Arc<dyn Fn(TerminalEvent) + Send + Sync + 'static>;

struct DocumentRecord {
    id: u32,
    path: Option<PathBuf>,
    name: String,
    content: String,
    revision: u32,
    saved_hash: u64,
    language: String,
    line_ending: String,
}

impl DocumentRecord {
    fn dirty(&self) -> bool {
        hash_text(&self.content) != self.saved_hash
    }

    fn snapshot(&self) -> DocumentSnapshot {
        DocumentSnapshot {
            doc_id: self.id,
            path: self.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
            name: self.name.clone(),
            content: self.content.clone(),
            revision: self.revision,
            language: self.language.clone(),
            line_ending: self.line_ending.clone(),
            dirty: self.dirty(),
        }
    }
}

struct CoreState {
    workspace_root: Option<PathBuf>,
    documents: HashMap<u32, DocumentRecord>,
    next_doc_id: u32,
    settings: AppSettings,
}

pub struct Core {
    state: Mutex<CoreState>,
    settings_path: PathBuf,
    next_run_id: AtomicU32,
}

impl Core {
    pub fn new(settings_path: PathBuf) -> Self {
        let settings = load_settings(&settings_path).unwrap_or_default();
        Self {
            state: Mutex::new(CoreState {
                workspace_root: None,
                documents: HashMap::new(),
                next_doc_id: 1,
                settings,
            }),
            settings_path,
            next_run_id: AtomicU32::new(1),
        }
    }

    pub fn settings(&self) -> AppSettings {
        self.state
            .lock()
            .map(|s| s.settings.clone())
            .unwrap_or_default()
    }

    pub fn terminal_run(
        &self,
        cwd: Option<String>,
        command: String,
        sink: TerminalSink,
    ) -> Result<TerminalRunResult, CoreError> {
        let command = command.trim().to_string();
        if command.is_empty() {
            return Err(CoreError::new("emptyCommand", "Command is empty"));
        }
        let resolved_cwd = {
            let state = self
                .state
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Core state is unavailable"))?;
            let requested = cwd.map(PathBuf::from).filter(|p| p.is_dir());
            requested
                .or_else(|| state.workspace_root.clone().filter(|p| p.is_dir()))
                .or_else(|| std::env::current_dir().ok())
        };

        let run_id = self.next_run_id.fetch_add(1, Ordering::Relaxed);
        spawn_terminal(run_id, resolved_cwd, command, sink)?;
        Ok(TerminalRunResult { run_id })
    }

    pub fn handle(&self, request: CoreRequest) -> Result<CoreResponse, CoreError> {
        match request {
            CoreRequest::WorkspaceOpenFolder { path } => {
                let path =
                    path.ok_or_else(|| CoreError::new("missingPath", "Folder path is required"))?;
                let root = canonical_dir(&path)?;
                let children = load_children(&root)?;
                let name = root
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("workspace")
                    .to_string();
                let mut state = self.lock_state()?;
                state.workspace_root = Some(root.clone());
                Ok(CoreResponse::Workspace(WorkspaceSnapshot {
                    root: root.to_string_lossy().into_owned(),
                    name,
                    children,
                }))
            }
            CoreRequest::WorkspaceListDir { path } => {
                let dir = canonical_dir(&path)?;
                let children = load_children(&dir)?;
                Ok(CoreResponse::FileNodes(children))
            }
            CoreRequest::DocumentOpen { path } => {
                let abs = canonical_file(&path)?;
                let mut state = self.lock_state()?;
                if let Some(existing) = state
                    .documents
                    .values()
                    .find(|d| d.path.as_deref() == Some(abs.as_path()))
                {
                    return Ok(CoreResponse::Document(existing.snapshot()));
                }
                let meta = fs::metadata(&abs).map_err(|e| {
                    CoreError::new(
                        "fileMetadata",
                        format!("Unable to read {}: {e}", abs.display()),
                    )
                })?;
                if meta.len() > MAX_FILE_SIZE {
                    return Err(CoreError::new(
                        "fileTooLarge",
                        format!(
                            "{} is {:.1} MB; files over {} MB are not supported yet",
                            abs.display(),
                            meta.len() as f64 / 1024.0 / 1024.0,
                            MAX_FILE_SIZE / 1024 / 1024
                        ),
                    ));
                }
                let bytes = fs::read(&abs).map_err(|e| {
                    CoreError::new("fileRead", format!("Unable to read {}: {e}", abs.display()))
                })?;
                if bytes.iter().take(4096).any(|&b| b == 0) {
                    return Err(CoreError::new(
                        "binaryFile",
                        "Binary files are not supported in the text editor",
                    ));
                }
                let raw = String::from_utf8_lossy(&bytes).into_owned();
                let line_ending = if raw.contains("\r\n") { "CRLF" } else { "LF" };
                let content = normalize_newlines(&raw);
                let name = abs
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("untitled")
                    .to_string();
                let language = language_from_path(&abs).to_string();
                let id = state.next_doc_id;
                state.next_doc_id += 1;
                let record = DocumentRecord {
                    id,
                    path: Some(abs),
                    name,
                    revision: 0,
                    saved_hash: hash_text(&content),
                    content,
                    language,
                    line_ending: line_ending.to_string(),
                };
                let snapshot = record.snapshot();
                state.documents.insert(id, record);
                Ok(CoreResponse::Document(snapshot))
            }
            CoreRequest::DocumentNew => {
                let mut state = self.lock_state()?;
                let id = state.next_doc_id;
                state.next_doc_id += 1;
                let name = format!("Untitled-{id}");
                let record = DocumentRecord {
                    id,
                    path: None,
                    name,
                    content: String::new(),
                    revision: 0,
                    saved_hash: hash_text(""),
                    language: "plaintext".to_string(),
                    line_ending: "LF".to_string(),
                };
                let snapshot = record.snapshot();
                state.documents.insert(id, record);
                Ok(CoreResponse::Document(snapshot))
            }
            CoreRequest::DocumentApplyEdits {
                doc_id,
                base_revision,
                changes,
            } => {
                let mut state = self.lock_state()?;
                let doc = state
                    .documents
                    .get_mut(&doc_id)
                    .ok_or_else(|| CoreError::new("documentNotFound", "Document is not open"))?;
                if doc.revision != base_revision {
                    return Err(CoreError::new(
                        "revisionConflict",
                        format!(
                            "Document revision mismatch: expected {}, got {}",
                            doc.revision, base_revision
                        ),
                    ));
                }
                apply_text_changes(&mut doc.content, &changes)?;
                doc.revision += 1;
                let dirty = doc.dirty();
                Ok(CoreResponse::EditApplied(ApplyEditsResult {
                    doc_id,
                    revision: doc.revision,
                    dirty,
                }))
            }
            CoreRequest::DocumentSave { doc_id } => {
                let mut state = self.lock_state()?;
                let doc = state
                    .documents
                    .get_mut(&doc_id)
                    .ok_or_else(|| CoreError::new("documentNotFound", "Document is not open"))?;
                let path = doc
                    .path
                    .clone()
                    .ok_or_else(|| CoreError::new("needsPath", "This document has no path yet"))?;
                write_document(&path, &doc.content, &doc.line_ending)?;
                doc.saved_hash = hash_text(&doc.content);
                Ok(CoreResponse::Saved(SaveDocumentResult {
                    doc_id,
                    path: path.to_string_lossy().into_owned(),
                    name: doc.name.clone(),
                    revision: doc.revision,
                    dirty: false,
                }))
            }
            CoreRequest::DocumentSaveAs { doc_id, path } => {
                let abs = absolute_path(&path)?;
                let mut state = self.lock_state()?;
                let doc = state
                    .documents
                    .get_mut(&doc_id)
                    .ok_or_else(|| CoreError::new("documentNotFound", "Document is not open"))?;
                write_document(&abs, &doc.content, &doc.line_ending)?;
                doc.path = Some(abs.clone());
                doc.name = abs
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("untitled")
                    .to_string();
                doc.language = language_from_path(&abs).to_string();
                doc.saved_hash = hash_text(&doc.content);
                Ok(CoreResponse::Saved(SaveDocumentResult {
                    doc_id,
                    path: abs.to_string_lossy().into_owned(),
                    name: doc.name.clone(),
                    revision: doc.revision,
                    dirty: false,
                }))
            }
            CoreRequest::DocumentClose { doc_id } => {
                let mut state = self.lock_state()?;
                state.documents.remove(&doc_id);
                Ok(CoreResponse::Closed)
            }
            CoreRequest::TerminalRun { .. } => Err(CoreError::new(
                "transportError",
                "TerminalRun must be dispatched through the host event bridge",
            )),
            CoreRequest::SettingsGet => Ok(CoreResponse::Settings(self.settings())),
            CoreRequest::SettingsSet { mut settings } => {
                if !settings.brightness.is_finite() {
                    settings.brightness = 1.0;
                }
                settings.brightness = settings.brightness.clamp(0.8, 1.2);
                let mut state = self.lock_state()?;
                state.settings = settings.clone();
                save_settings(&self.settings_path, &settings)?;
                Ok(CoreResponse::Settings(settings))
            }
        }
    }

    fn lock_state(&self) -> Result<std::sync::MutexGuard<'_, CoreState>, CoreError> {
        self.state
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Core state is unavailable"))
    }
}

fn hash_text(text: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    hasher.finish()
}

fn normalize_newlines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn write_document(path: &Path, content: &str, line_ending: &str) -> Result<(), CoreError> {
    let bytes = if line_ending == "CRLF" {
        content.replace('\n', "\r\n")
    } else {
        content.to_string()
    };
    fs::write(path, bytes.as_bytes()).map_err(|e| {
        CoreError::new(
            "fileWrite",
            format!("Unable to save {}: {e}", path.display()),
        )
    })
}

fn absolute_path(path: &str) -> Result<PathBuf, CoreError> {
    let p = PathBuf::from(path);
    if p.is_absolute() {
        Ok(p)
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(&p))
            .map_err(|e| CoreError::new("pathError", format!("Unable to resolve path: {e}")))
    }
}

fn canonical_dir(path: &str) -> Result<PathBuf, CoreError> {
    let p = fs::canonicalize(path)
        .map_err(|e| CoreError::new("folderNotFound", format!("Unable to open folder: {e}")))?;
    if !p.is_dir() {
        return Err(CoreError::new("notFolder", "Path is not a folder"));
    }
    Ok(p)
}

fn canonical_file(path: &str) -> Result<PathBuf, CoreError> {
    let p = fs::canonicalize(path)
        .map_err(|e| CoreError::new("fileNotFound", format!("Unable to open file: {e}")))?;
    if !p.is_file() {
        return Err(CoreError::new("notFile", "Path is not a file"));
    }
    Ok(p)
}

fn load_children(path: &Path) -> Result<Vec<FileNode>, CoreError> {
    let rd = fs::read_dir(path).map_err(|e| {
        CoreError::new(
            "folderRead",
            format!("Unable to read {}: {e}", path.display()),
        )
    })?;
    let mut nodes = Vec::new();
    for entry in rd.filter_map(|e| e.ok()) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let entry_path = entry.path();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        nodes.push(FileNode {
            path: entry_path.to_string_lossy().into_owned(),
            name,
            is_dir,
            has_children: is_dir,
        });
    }
    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(nodes)
}

fn language_from_path(path: &Path) -> &'static str {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if matches!(name, "Cargo.toml" | "pyproject.toml") {
        return "toml";
    }
    if matches!(name, "Dockerfile" | "Makefile" | "CMakeLists.txt") {
        return "plaintext";
    }
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "ts" | "mts" | "cts" => "typescript",
        "tsx" => "tsx",
        "js" | "jsx" | "mjs" | "cjs" => "javascript",
        "rs" => "rust",
        "json" | "jsonc" => "json",
        "md" | "markdown" => "markdown",
        "html" | "htm" | "vue" => "html",
        "css" | "scss" | "less" => "css",
        "py" | "pyw" | "pyi" => "python",
        "toml" => "toml",
        _ => "plaintext",
    }
}

fn utf16_to_byte_index(text: &str, target: usize) -> Result<usize, CoreError> {
    let mut units = 0usize;
    for (byte, ch) in text.char_indices() {
        if units == target {
            return Ok(byte);
        }
        if units > target {
            return Err(CoreError::new(
                "invalidEditRange",
                "Edit range falls inside a UTF-16 surrogate pair",
            ));
        }
        units += ch.len_utf16();
    }
    if units == target {
        Ok(text.len())
    } else {
        Err(CoreError::new(
            "invalidEditRange",
            "Edit range is outside the document",
        ))
    }
}

fn apply_text_changes(content: &mut String, changes: &[TextChange]) -> Result<(), CoreError> {
    if changes.is_empty() {
        return Ok(());
    }
    let mut sorted: Vec<&TextChange> = changes.iter().collect();
    sorted.sort_by_key(|c| c.from);
    let mut previous_to = 0usize;
    for change in &sorted {
        if change.from > change.to {
            return Err(CoreError::new(
                "invalidEditRange",
                "Edit start is after edit end",
            ));
        }
        if change.from < previous_to {
            return Err(CoreError::new(
                "overlappingEdits",
                "Overlapping edit ranges are not supported",
            ));
        }
        previous_to = change.to;
    }
    for change in sorted.into_iter().rev() {
        let from = utf16_to_byte_index(content, change.from)?;
        let to = utf16_to_byte_index(content, change.to)?;
        if from > to || to > content.len() {
            return Err(CoreError::new(
                "invalidEditRange",
                "Edit range is outside the document",
            ));
        }
        content.replace_range(from..to, &change.insert);
    }
    Ok(())
}

fn load_settings(path: &Path) -> Option<AppSettings> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_settings(path: &Path, settings: &AppSettings) -> Result<(), CoreError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| {
            CoreError::new(
                "settingsWrite",
                format!("Unable to create settings folder: {e}"),
            )
        })?;
    }
    let raw = serde_json::to_string_pretty(settings).map_err(|e| {
        CoreError::new(
            "settingsWrite",
            format!("Unable to serialize settings: {e}"),
        )
    })?;
    fs::write(path, raw)
        .map_err(|e| CoreError::new("settingsWrite", format!("Unable to write settings: {e}")))
}

fn spawn_terminal(
    run_id: u32,
    cwd: Option<PathBuf>,
    command: String,
    sink: TerminalSink,
) -> Result<(), CoreError> {
    let mut child = shell_command(&command);
    if let Some(dir) = cwd {
        child.current_dir(dir);
    }
    child
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::null());
    let mut child = child
        .spawn()
        .map_err(|e| CoreError::new("processSpawn", format!("Unable to start command: {e}")))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let sink_out = sink.clone();
    let out_handle = thread::spawn(move || {
        if let Some(out) = stdout {
            let mut reader = BufReader::new(out);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let line = String::from_utf8_lossy(&buf)
                            .trim_end_matches(['\r', '\n'])
                            .to_string();
                        sink_out(TerminalEvent {
                            run_id,
                            line: Some(line),
                            done: false,
                            exit_code: None,
                            canceled: false,
                        });
                    }
                }
            }
        }
    });
    let sink_err = sink.clone();
    let err_handle = thread::spawn(move || {
        if let Some(err) = stderr {
            let mut reader = BufReader::new(err);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let line = String::from_utf8_lossy(&buf)
                            .trim_end_matches(['\r', '\n'])
                            .to_string();
                        sink_err(TerminalEvent {
                            run_id,
                            line: Some(line),
                            done: false,
                            exit_code: None,
                            canceled: false,
                        });
                    }
                }
            }
        }
    });

    thread::spawn(move || {
        let exit_code = child.wait().ok().and_then(|status| status.code());
        let _ = out_handle.join();
        let _ = err_handle.join();
        sink(TerminalEvent {
            run_id,
            line: None,
            done: true,
            exit_code,
            canceled: false,
        });
    });
    Ok(())
}

#[cfg(target_os = "windows")]
fn shell_command(command: &str) -> Command {
    let mut c = Command::new("cmd");
    c.arg("/C").arg(format!("chcp 65001>nul & {command}"));
    c
}

#[cfg(not(target_os = "windows"))]
fn shell_command(command: &str) -> Command {
    let mut c = Command::new("sh");
    c.arg("-c").arg(command);
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applies_utf16_changes_in_original_coordinates() {
        let mut text = "const x = 1;\nconst y = 2;".to_string();
        let changes = vec![
            TextChange {
                from: 6,
                to: 7,
                insert: "answer".into(),
            },
            TextChange {
                from: 23,
                to: 24,
                insert: "3".into(),
            },
        ];
        apply_text_changes(&mut text, &changes).unwrap();
        assert_eq!(text, "const answer = 1;\nconst y = 3;");
    }

    #[test]
    fn handles_emoji_utf16_offsets() {
        let mut text = "a😀b".to_string();
        let changes = vec![TextChange {
            from: 1,
            to: 3,
            insert: "x".into(),
        }];
        apply_text_changes(&mut text, &changes).unwrap();
        assert_eq!(text, "axb");
    }

    #[test]
    fn rejects_stale_revision() {
        let core = Core::new(std::env::temp_dir().join("lumina-core-test-settings.json"));
        let CoreResponse::Document(doc) =
            core.handle(CoreRequest::DocumentNew).expect("new document")
        else {
            panic!("expected a document");
        };
        let err = core
            .handle(CoreRequest::DocumentApplyEdits {
                doc_id: doc.doc_id,
                base_revision: 9,
                changes: vec![],
            })
            .unwrap_err();
        assert_eq!(err.code, "revisionConflict");
    }
}
