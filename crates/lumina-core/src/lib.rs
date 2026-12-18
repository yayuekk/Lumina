use std::collections::{HashMap, hash_map::DefaultHasher};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use crate::agent::AgentManager;
use crate::debug::DebugManager;
use crate::orchestrate::OrchestrateManager;
use crate::plugin_host::PluginHostManager;
use lumina_protocol::{
    AppSettings, ApplyEditsResult, CoreError, CoreRequest, CoreResponse, DocumentSnapshot,
    FileNode, SaveDocumentResult, TerminalEvent, TerminalRunResult, TextChange, WorkspaceSnapshot,
};

pub mod agent;
pub mod debug;
pub mod git_changes;
pub mod orchestrate;
pub mod plugin;
pub mod plugin_host;
pub mod terminal;
pub mod topic_memory;

#[cfg(target_os = "windows")]
pub(crate) fn hide_console_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn hide_console_window(_command: &mut Command) {}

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
    agent: Mutex<AgentManager>,
    orchestrate: Mutex<OrchestrateManager>,
    debug: Mutex<DebugManager>,
    plugins: Mutex<PluginHostManager>,
    terminals: Arc<crate::terminal::TerminalManager>,
}

impl Core {
    pub fn new(settings_path: PathBuf) -> Self {
        Self::with_plugin_host(settings_path, PluginHostManager::with_default_roots())
    }

    pub fn with_plugin_dirs(
        settings_path: PathBuf,
        bundled: Option<PathBuf>,
        custom: Option<PathBuf>,
        official: Option<PathBuf>,
    ) -> Self {
        Self::with_plugin_host(
            settings_path,
            PluginHostManager::with_plugin_dirs(bundled, custom, official),
        )
    }

    fn with_plugin_host(settings_path: PathBuf, plugin_host: PluginHostManager) -> Self {
        let mut settings = load_settings(&settings_path).unwrap_or_default();
        sanitize_settings(&mut settings);
        let default_cwd = std::env::current_dir().ok().filter(|path| path.is_dir());
        let terminals = Arc::new(crate::terminal::TerminalManager::new());
        let mut agent = AgentManager::new(default_cwd.clone(), None);
        agent.set_terminal_manager(Arc::clone(&terminals));
        let orchestrate_state_path = settings_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("orchestrate-state.json");
        Self {
            state: Mutex::new(CoreState {
                workspace_root: default_cwd.clone(),
                documents: HashMap::new(),
                next_doc_id: 1,
                settings,
            }),
            settings_path,
            next_run_id: AtomicU32::new(1),
            agent: Mutex::new(agent),
            orchestrate: Mutex::new(OrchestrateManager::new(
                orchestrate_state_path,
                default_cwd.clone(),
            )),
            debug: Mutex::new(DebugManager::new(default_cwd, None)),
            plugins: Mutex::new(plugin_host),
            terminals,
        }
    }

    pub fn set_agent_sink(&self, sink: crate::agent::AgentEventSink) {
        if let Ok(mut agent) = self.agent.lock() {
            agent.set_agent_sink(sink);
        }
    }

    pub fn set_orchestrate_sink(&self, sink: crate::orchestrate::OrchestrateEventSink) {
        if let Ok(mut orchestrate) = self.orchestrate.lock() {
            orchestrate.set_sink(sink);
        }
    }

    pub fn set_debug_sink(&self, sink: crate::debug::DebugEventSink) {
        if let Ok(mut debug) = self.debug.lock() {
            debug.set_sink(sink);
        }
    }

    pub fn plugin_bootstrap(&self) -> lumina_protocol::PluginBootstrap {
        self.plugins
            .lock()
            .map(|mut plugins| plugins.bootstrap())
            .unwrap_or(lumina_protocol::PluginBootstrap {
                plugins: Vec::new(),
                debuggers: Vec::new(),
            })
    }

    pub fn debug_manager(&self) -> std::sync::MutexGuard<'_, DebugManager> {
        self.debug
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn agent_manager(&self) -> std::sync::MutexGuard<'_, AgentManager> {
        self.agent
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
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

    pub fn set_terminal_sink(&self, sink: crate::terminal::TerminalSessionSink) {
        self.terminals.set_sink(sink);
    }

    pub fn handle(&self, request: CoreRequest) -> Result<CoreResponse, CoreError> {
        if let Some(response) = self.handle_orchestrate_request(&request)? {
            return Ok(response);
        }
        if let Some(response) = self.handle_plugin_request(&request)? {
            return Ok(response);
        }
        if let Some(response) = self.handle_terminal_request(&request)? {
            return Ok(response);
        }
        if let Some(response) = self.handle_debug_request(&request)? {
            return Ok(response);
        }
        if matches!(
            request,
            CoreRequest::AgentBootstrap { .. }
                | CoreRequest::AgentListThreads { .. }
                | CoreRequest::AgentOpenThread { .. }
                | CoreRequest::AgentSendMessage { .. }
                | CoreRequest::AgentInterrupt { .. }
                | CoreRequest::AgentDeleteThread { .. }
                | CoreRequest::AgentRenameThread { .. }
                | CoreRequest::AgentPinThread { .. }
                | CoreRequest::AgentRespondApproval { .. }
        ) {
            let settings = self.settings();
            let provider = match &request {
                CoreRequest::AgentBootstrap { provider, .. }
                | CoreRequest::AgentListThreads { provider, .. }
                | CoreRequest::AgentSendMessage { provider, .. } => provider
                    .clone()
                    .unwrap_or_else(|| settings.agent.provider.clone()),
                _ => settings.agent.provider.clone(),
            };
            if let Ok(mut agent) = self.agent.lock() {
                agent.configure_runtime(settings.agent.provider_profiles, provider);
            }
        }
        if let Some(response) = self.handle_agent_request(&request)? {
            return Ok(response);
        }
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
                drop(state);
                if let Ok(mut agent) = self.agent.lock() {
                    agent.set_default_cwd(Some(root.clone()));
                }
                if let Ok(mut orchestrate) = self.orchestrate.lock() {
                    orchestrate.set_default_cwd(Some(root.clone()));
                }
                if let Ok(mut debug) = self.debug.lock() {
                    debug.set_workspace_root(root.clone());
                }
                self.terminals.set_default_cwd(Some(root.clone()));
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
            CoreRequest::WorkspaceGitChanges { cwd, base } => {
                let fallback_root = self
                    .state
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Core state is unavailable"))?
                    .workspace_root
                    .clone();
                let changes =
                    crate::git_changes::collect_workspace_changes(cwd, base, fallback_root);
                Ok(CoreResponse::WorkspaceGitChanges(changes))
            }
            CoreRequest::WorkspaceRemoveGitWorktree {
                repo_root,
                path,
                force,
            } => {
                crate::git_changes::remove_git_worktree(repo_root, path, force.unwrap_or(false))
                    .map_err(|message| CoreError::new("workspaceRemoveWorktree", message))?;
                Ok(CoreResponse::Ok)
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
            CoreRequest::TerminalRun { .. }
            | CoreRequest::TerminalCreate { .. }
            | CoreRequest::TerminalWrite { .. }
            | CoreRequest::TerminalResize { .. }
            | CoreRequest::TerminalKill { .. }
            | CoreRequest::TerminalList
            | CoreRequest::TerminalRead { .. }
            | CoreRequest::TerminalExec { .. }
            | CoreRequest::TerminalTakeOver { .. } => Err(CoreError::new(
                "transportError",
                "Terminal requests must be dispatched through the terminal handler",
            )),
            CoreRequest::SettingsGet => Ok(CoreResponse::Settings(self.settings())),
            CoreRequest::SettingsSet { mut settings } => {
                sanitize_settings(&mut settings);
                let mut state = self.lock_state()?;
                state.settings = settings.clone();
                save_settings(&self.settings_path, &settings)?;
                Ok(CoreResponse::Settings(settings))
            }
            CoreRequest::AgentBootstrap { .. }
            | CoreRequest::AgentListThreads { .. }
            | CoreRequest::AgentListModels { .. }
            | CoreRequest::AgentOpenThread { .. }
            | CoreRequest::AgentSendMessage { .. }
            | CoreRequest::AgentInterrupt { .. }
            | CoreRequest::AgentDeleteThread { .. }
            | CoreRequest::AgentRenameThread { .. }
            | CoreRequest::AgentPinThread { .. }
            | CoreRequest::AgentRespondApproval { .. }
            | CoreRequest::AgentDetectRuntime { .. } => Err(CoreError::new(
                "agentRoute",
                "Agent request was not handled",
            )),
            CoreRequest::OrchestrateGet
            | CoreRequest::OrchestrateTopicCreate { .. }
            | CoreRequest::OrchestrateTopicUpdate { .. }
            | CoreRequest::OrchestrateTopicDelete { .. }
            | CoreRequest::OrchestrateTopicMove { .. }
            | CoreRequest::OrchestrateTopicMessage { .. }
            | CoreRequest::OrchestrateTopicStop { .. }
            | CoreRequest::OrchestrateTopicRespondApproval { .. }
            | CoreRequest::OrchestrateTopicMerge { .. }
            | CoreRequest::OrchestrateTopicAttachWorktree { .. }
            | CoreRequest::OrchestrateTopicDetachWorktree { .. }
            | CoreRequest::OrchestrateMemoryCreate { .. }
            | CoreRequest::OrchestrateMemoryUpdate { .. }
            | CoreRequest::OrchestrateMemoryDelete { .. }
            | CoreRequest::OrchestrateStart { .. }
            | CoreRequest::OrchestrateAddWorker { .. }
            | CoreRequest::OrchestrateCreateWorktree { .. }
            | CoreRequest::OrchestrateRemoveWorktree { .. }
            | CoreRequest::OrchestrateMergeWorktree { .. }
            | CoreRequest::OrchestrateCreatePr { .. }
            | CoreRequest::OrchestrateCommitWorktree { .. }
            | CoreRequest::OrchestratePullRequestFeedback { .. }
            | CoreRequest::OrchestrateWorkerMessage { .. }
            | CoreRequest::OrchestrateWorkerStop { .. }
            | CoreRequest::OrchestrateWorkerRetry { .. }
            | CoreRequest::OrchestrateRemoveWorker { .. }
            | CoreRequest::OrchestrateRespondApproval { .. }
            | CoreRequest::OrchestrateSetPaused { .. }
            | CoreRequest::OrchestrateBotAsk { .. }
            | CoreRequest::OrchestrateBotRunItem { .. }
            | CoreRequest::OrchestrateBotTick
            | CoreRequest::OrchestrateMachineCheck { .. }
            | CoreRequest::OrchestrateReviewAddComment { .. }
            | CoreRequest::OrchestrateReviewRemoveComment { .. }
            | CoreRequest::OrchestrateReviewResolveComment { .. }
            | CoreRequest::OrchestrateReviewSend { .. }
            | CoreRequest::OrchestrateWorktreeDiff { .. }
            | CoreRequest::OrchestrateDesignLoad { .. } => Err(CoreError::new(
                "orchestrateRoute",
                "Orchestration request was not handled",
            )),
            CoreRequest::PluginBootstrap
            | CoreRequest::PluginInstall { .. }
            | CoreRequest::PluginRemove { .. }
            | CoreRequest::DebugBootstrap
            | CoreRequest::DebugSessionGet
            | CoreRequest::DebugStart { .. }
            | CoreRequest::DebugStop
            | CoreRequest::DebugContinue { .. }
            | CoreRequest::DebugPause { .. }
            | CoreRequest::DebugStepOver { .. }
            | CoreRequest::DebugStepIn { .. }
            | CoreRequest::DebugStepOut { .. }
            | CoreRequest::DebugSetBreakpoint { .. }
            | CoreRequest::DebugRemoveBreakpoint { .. }
            | CoreRequest::DebugSelectFrame { .. }
            | CoreRequest::DebugEvaluate { .. } => Err(CoreError::new(
                "debugRoute",
                "Debug request was not handled",
            )),
        }
    }

    fn handle_terminal_request(
        &self,
        request: &CoreRequest,
    ) -> Result<Option<CoreResponse>, CoreError> {
        match request {
            CoreRequest::TerminalCreate {
                cwd,
                shell,
                cols,
                rows,
                owner,
                title,
            } => {
                let result = self.terminals.create(
                    cwd.clone(),
                    shell.clone(),
                    *cols,
                    *rows,
                    *owner,
                    title.clone(),
                )?;
                Ok(Some(CoreResponse::TerminalCreated(result)))
            }
            CoreRequest::TerminalWrite { session_id, data } => {
                self.terminals.write(session_id, data)?;
                Ok(Some(CoreResponse::Ok))
            }
            CoreRequest::TerminalResize {
                session_id,
                cols,
                rows,
            } => {
                self.terminals.resize(session_id, *cols, *rows)?;
                Ok(Some(CoreResponse::Ok))
            }
            CoreRequest::TerminalKill { session_id } => {
                self.terminals.kill(session_id)?;
                Ok(Some(CoreResponse::Ok))
            }
            CoreRequest::TerminalList => {
                Ok(Some(CoreResponse::TerminalList(self.terminals.list())))
            }
            CoreRequest::TerminalRead {
                session_id,
                after_seq,
                max_bytes,
            } => {
                let result = self.terminals.read(session_id, *after_seq, *max_bytes)?;
                Ok(Some(CoreResponse::TerminalRead(result)))
            }
            CoreRequest::TerminalExec {
                session_id,
                cwd,
                command,
                timeout_ms,
                owner,
            } => {
                let result = self.terminals.exec(
                    session_id.clone(),
                    cwd.clone(),
                    command.clone(),
                    *timeout_ms,
                    *owner,
                )?;
                Ok(Some(CoreResponse::TerminalExec(result)))
            }
            CoreRequest::TerminalTakeOver { session_id } => {
                let info = self.terminals.take_over(session_id)?;
                Ok(Some(CoreResponse::TerminalSession(info)))
            }
            _ => Ok(None),
        }
    }

    fn handle_orchestrate_request(
        &self,
        request: &CoreRequest,
    ) -> Result<Option<CoreResponse>, CoreError> {
        let is_orchestrate = matches!(
            request,
            CoreRequest::OrchestrateGet
                | CoreRequest::OrchestrateTopicCreate { .. }
                | CoreRequest::OrchestrateTopicUpdate { .. }
                | CoreRequest::OrchestrateTopicDelete { .. }
                | CoreRequest::OrchestrateTopicMove { .. }
                | CoreRequest::OrchestrateTopicMessage { .. }
                | CoreRequest::OrchestrateTopicStop { .. }
                | CoreRequest::OrchestrateTopicRespondApproval { .. }
                | CoreRequest::OrchestrateTopicMerge { .. }
                | CoreRequest::OrchestrateTopicAttachWorktree { .. }
                | CoreRequest::OrchestrateTopicDetachWorktree { .. }
                | CoreRequest::OrchestrateMemoryCreate { .. }
                | CoreRequest::OrchestrateMemoryUpdate { .. }
                | CoreRequest::OrchestrateMemoryDelete { .. }
                | CoreRequest::OrchestrateStart { .. }
                | CoreRequest::OrchestrateAddWorker { .. }
                | CoreRequest::OrchestrateCreateWorktree { .. }
                | CoreRequest::OrchestrateRemoveWorktree { .. }
                | CoreRequest::OrchestrateMergeWorktree { .. }
                | CoreRequest::OrchestrateCreatePr { .. }
                | CoreRequest::OrchestrateCommitWorktree { .. }
                | CoreRequest::OrchestratePullRequestFeedback { .. }
                | CoreRequest::OrchestrateWorkerMessage { .. }
                | CoreRequest::OrchestrateWorkerStop { .. }
                | CoreRequest::OrchestrateWorkerRetry { .. }
                | CoreRequest::OrchestrateRemoveWorker { .. }
                | CoreRequest::OrchestrateRespondApproval { .. }
                | CoreRequest::OrchestrateSetPaused { .. }
                | CoreRequest::OrchestrateBotAsk { .. }
                | CoreRequest::OrchestrateBotRunItem { .. }
                | CoreRequest::OrchestrateBotTick
                | CoreRequest::OrchestrateMachineCheck { .. }
                | CoreRequest::OrchestrateReviewAddComment { .. }
                | CoreRequest::OrchestrateReviewRemoveComment { .. }
                | CoreRequest::OrchestrateReviewResolveComment { .. }
                | CoreRequest::OrchestrateReviewSend { .. }
                | CoreRequest::OrchestrateWorktreeDiff { .. }
                | CoreRequest::OrchestrateDesignLoad { .. }
        );
        if !is_orchestrate {
            return Ok(None);
        }
        let settings = self.settings();
        let workspace_root = self
            .state
            .lock()
            .ok()
            .and_then(|state| state.workspace_root.clone())
            .map(|root| root.to_string_lossy().into_owned());
        let request = request.clone();
        let mut orchestrate = self
            .orchestrate
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        orchestrate
            .handle(request, &settings, workspace_root)
            .map(Some)
    }

    fn handle_plugin_request(
        &self,
        request: &CoreRequest,
    ) -> Result<Option<CoreResponse>, CoreError> {
        match request {
            CoreRequest::PluginBootstrap => {
                let mut plugins = self
                    .plugins
                    .lock()
                    .map_err(|_| CoreError::new("pluginLock", "Plugin manager is unavailable"))?;
                Ok(Some(CoreResponse::PluginBootstrap(plugins.bootstrap())))
            }
            CoreRequest::PluginInstall { path } => {
                let mut plugins = self
                    .plugins
                    .lock()
                    .map_err(|_| CoreError::new("pluginLock", "Plugin manager is unavailable"))?;
                let bootstrap = plugins.install_plugin(Path::new(path))?;
                Ok(Some(CoreResponse::PluginBootstrap(bootstrap)))
            }
            CoreRequest::PluginRemove { id } => {
                let mut plugins = self
                    .plugins
                    .lock()
                    .map_err(|_| CoreError::new("pluginLock", "Plugin manager is unavailable"))?;
                let bootstrap = plugins.remove_plugin(id)?;
                Ok(Some(CoreResponse::PluginBootstrap(bootstrap)))
            }
            _ => Ok(None),
        }
    }

    pub fn debug_configurations_for_source(
        &self,
        source_path: Option<&str>,
    ) -> Vec<lumina_protocol::DebugConfiguration> {
        let Ok(mut plugins) = self.plugins.lock() else {
            return Vec::new();
        };
        let debugger = source_path
            .and_then(|path| plugins.debugger_for_source(path))
            .or_else(|| plugins.bootstrap().debuggers.into_iter().next());
        let Some(debugger) = debugger else {
            return Vec::new();
        };
        if plugins.activate_debugger(&debugger.id).is_err() {
            return Vec::new();
        }
        let mut adapter_command_parts = debugger.adapter_command.clone().into_iter();
        let adapter_command = adapter_command_parts
            .next()
            .filter(|value| !value.trim().is_empty());
        let adapter_args = adapter_command_parts.collect::<Vec<_>>();
        let mut config = lumina_protocol::DebugConfiguration {
            id: format!("{}-launch", debugger.id),
            name: format!("{}: Current File", debugger.name),
            request: if debugger.default_request.is_empty() {
                "launch".to_string()
            } else {
                debugger.default_request.clone()
            },
            adapter: debugger.adapter.clone(),
            program: debugger
                .program_template
                .clone()
                .or_else(|| source_path.map(ToOwned::to_owned)),
            cwd: Some("${workspace}".to_string()),
            args: Vec::new(),
            env: Vec::new(),
            stop_on_entry: debugger.default_stop_on_entry,
            adapter_command,
            adapter_args,
            adapter_env: debugger.adapter_env.clone(),
        };
        if let Some(path) = source_path {
            config.program = Some(path.to_string());
        }
        vec![config]
    }

    fn handle_debug_request(
        &self,
        request: &CoreRequest,
    ) -> Result<Option<CoreResponse>, CoreError> {
        match request {
            CoreRequest::DebugBootstrap => {
                let plugin_state = self.plugin_bootstrap();
                let debug = self.debug_manager();
                let mut bootstrap = crate::debug::DebugManager::bootstrap_with_debuggers(
                    debug.bootstrap(),
                    plugin_state.debuggers,
                );
                if bootstrap.configurations.is_empty() {
                    bootstrap.configurations = self.debug_configurations_for_source(None);
                }
                Ok(Some(CoreResponse::DebugBootstrap(bootstrap)))
            }
            CoreRequest::DebugSessionGet => {
                let debug = self.debug_manager();
                Ok(Some(CoreResponse::DebugSession(debug.snapshot())))
            }
            CoreRequest::DebugStart {
                configuration,
                source_path,
            } => {
                let mut config = configuration.clone();
                let workspace_ref = self.lock_state().ok().and_then(|state| {
                    state
                        .workspace_root
                        .as_ref()
                        .map(|p| p.to_string_lossy().into_owned())
                });
                let source = source_path.clone().filter(|value| !value.trim().is_empty());
                let debugger = self.plugins.lock().ok().and_then(|mut plugins| {
                    let matched = source
                        .as_deref()
                        .and_then(|path| plugins.debugger_for_source(path));
                    if let Some(found) = matched.as_ref() {
                        let _ = plugins.activate_debugger(&found.id);
                    }
                    if config.is_some() {
                        matched
                    } else {
                        matched.or_else(|| plugins.registry().list_debuggers().into_iter().next())
                    }
                });

                if let Some(debugger) = debugger {
                    let resolved = self.plugins.lock().ok().and_then(|mut plugins| {
                        plugins
                            .resolve_debugger(
                                &debugger.id,
                                source.as_deref(),
                                workspace_ref.as_deref(),
                            )
                            .ok()
                    });
                    let manifest_command = debugger.adapter_command.clone();
                    let (resolved_command, resolved_args, resolved_env) =
                        parse_resolved_adapter(resolved.as_ref(), &manifest_command);
                    let next_config = config.get_or_insert_with(|| {
                        let mut fallback = manifest_command.iter();
                        lumina_protocol::DebugConfiguration {
                            id: format!("{}-launch", debugger.id),
                            name: format!("{}: Current File", debugger.name),
                            request: if debugger.default_request.is_empty() {
                                "launch".to_string()
                            } else {
                                debugger.default_request.clone()
                            },
                            adapter: debugger.adapter.clone(),
                            program: source.clone(),
                            cwd: Some("${workspace}".to_string()),
                            args: Vec::new(),
                            env: Vec::new(),
                            stop_on_entry: debugger.default_stop_on_entry,
                            adapter_command: fallback
                                .next()
                                .filter(|value| !value.trim().is_empty())
                                .cloned(),
                            adapter_args: fallback.cloned().collect(),
                            adapter_env: debugger.adapter_env.clone(),
                        }
                    });
                    if next_config.name.trim().is_empty() || next_config.adapter == "mock" {
                        next_config.id = format!("{}-launch", debugger.id);
                        next_config.name = format!("{}: Current File", debugger.name);
                        next_config.adapter = debugger.adapter.clone();
                    }
                    if next_config.program.is_none()
                        || next_config.program.as_deref() == Some("${file}")
                    {
                        next_config.program = source.clone();
                    }
                    if resolved_command.is_some() {
                        next_config.adapter_command = resolved_command;
                    }
                    if !resolved_args.is_empty() {
                        next_config.adapter_args = resolved_args;
                    }
                    if !resolved_env.is_empty() {
                        next_config.adapter_env = resolved_env;
                    }
                    if let Some(resolved) = resolved.as_ref() {
                        merge_resolved_launch(next_config, resolved);
                    }
                }
                let mut debug = self.debug_manager();
                let session = debug.start(config, source_path.clone())?;
                Ok(Some(CoreResponse::DebugSession(session)))
            }
            CoreRequest::DebugStop => {
                let mut debug = self.debug_manager();
                let session = debug.stop()?;
                Ok(Some(CoreResponse::DebugSession(session)))
            }
            CoreRequest::DebugContinue { thread_id } => {
                let mut debug = self.debug_manager();
                let session = debug.continue_thread(*thread_id)?;
                Ok(Some(CoreResponse::DebugSession(session)))
            }
            CoreRequest::DebugPause { thread_id } => {
                let mut debug = self.debug_manager();
                let session = debug.pause_thread(*thread_id)?;
                Ok(Some(CoreResponse::DebugSession(session)))
            }
            CoreRequest::DebugStepOver { thread_id } => {
                let mut debug = self.debug_manager();
                let session = debug.step("next", *thread_id)?;
                Ok(Some(CoreResponse::DebugSession(session)))
            }
            CoreRequest::DebugStepIn { thread_id } => {
                let mut debug = self.debug_manager();
                let session = debug.step("stepIn", *thread_id)?;
                Ok(Some(CoreResponse::DebugSession(session)))
            }
            CoreRequest::DebugStepOut { thread_id } => {
                let mut debug = self.debug_manager();
                let session = debug.step("stepOut", *thread_id)?;
                Ok(Some(CoreResponse::DebugSession(session)))
            }
            CoreRequest::DebugSetBreakpoint {
                source_path,
                line,
                condition,
            } => {
                let mut debug = self.debug_manager();
                let breakpoints =
                    debug.set_breakpoint(source_path.clone(), *line, condition.clone())?;
                Ok(Some(CoreResponse::DebugBreakpoints(breakpoints)))
            }
            CoreRequest::DebugRemoveBreakpoint { breakpoint_id } => {
                let mut debug = self.debug_manager();
                let breakpoints = debug.remove_breakpoint(breakpoint_id)?;
                Ok(Some(CoreResponse::DebugBreakpoints(breakpoints)))
            }
            CoreRequest::DebugSelectFrame { frame_id } => {
                let mut debug = self.debug_manager();
                let session = debug.select_frame(*frame_id)?;
                Ok(Some(CoreResponse::DebugSession(session)))
            }
            CoreRequest::DebugEvaluate {
                expression,
                frame_id,
            } => {
                let mut debug = self.debug_manager();
                let result = debug.evaluate(expression.clone(), *frame_id)?;
                Ok(Some(CoreResponse::DebugEvaluated(result)))
            }
            _ => Ok(None),
        }
    }

    fn handle_agent_request(
        &self,
        request: &CoreRequest,
    ) -> Result<Option<CoreResponse>, CoreError> {
        match request {
            CoreRequest::AgentBootstrap { cwd, provider } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                let response = agent.bootstrap(cwd.clone(), provider.clone())?;
                Ok(Some(CoreResponse::AgentBootstrap(response)))
            }
            CoreRequest::AgentListThreads { cwd, provider } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                let threads = agent.list_threads(cwd.clone(), provider.clone())?;
                Ok(Some(CoreResponse::AgentThreads(threads)))
            }
            CoreRequest::AgentListModels { provider } => {
                let settings = self.settings();
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                let models = agent.list_models(provider.clone(), settings.agent.provider_profiles);
                Ok(Some(CoreResponse::AgentModels(models)))
            }
            CoreRequest::AgentOpenThread { thread_id } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                let session = agent.open_thread(thread_id)?;
                Ok(Some(CoreResponse::AgentSession(session)))
            }
            CoreRequest::AgentSendMessage {
                thread_id,
                text,
                cwd,
                model,
                reasoning_effort,
                provider,
                instructions,
                tool_access,
                approval_policy,
                permission_mode,
            } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                let session = agent.send_message(
                    thread_id.clone(),
                    text.clone(),
                    cwd.clone(),
                    model.clone(),
                    reasoning_effort.clone(),
                    provider.clone(),
                    instructions.clone(),
                    tool_access.clone(),
                    approval_policy.clone(),
                    permission_mode.clone(),
                )?;
                Ok(Some(CoreResponse::AgentSession(session)))
            }
            CoreRequest::AgentInterrupt { thread_id, turn_id } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                agent.interrupt(thread_id, turn_id)?;
                Ok(Some(CoreResponse::Ok))
            }
            CoreRequest::AgentDeleteThread { thread_id } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                agent.delete_thread(thread_id)?;
                Ok(Some(CoreResponse::Ok))
            }
            CoreRequest::AgentRenameThread { thread_id, name } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                let thread = agent.rename_thread(thread_id, name)?;
                Ok(Some(CoreResponse::AgentThread(thread)))
            }
            CoreRequest::AgentPinThread { thread_id, pinned } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                let thread = agent.pin_thread(thread_id, *pinned)?;
                Ok(Some(CoreResponse::AgentThread(thread)))
            }
            CoreRequest::AgentRespondApproval {
                request_id,
                decision,
                answer,
            } => {
                let mut agent = self
                    .agent
                    .lock()
                    .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
                agent.respond_approval(request_id, decision.clone(), answer.clone())?;
                Ok(Some(CoreResponse::AgentResponded))
            }
            CoreRequest::AgentDetectRuntime { provider } => {
                let settings = self.settings();
                let provider =
                    crate::agent::normalize_agent_provider(provider, &settings.agent.provider);
                let profile = settings
                    .agent
                    .provider_profiles
                    .iter()
                    .find(|profile| profile.provider == provider)
                    .cloned()
                    .unwrap_or_else(|| lumina_protocol::AgentProviderProfile {
                        provider: provider.clone(),
                        ..lumina_protocol::AgentProviderProfile::default()
                    });
                Ok(Some(CoreResponse::AgentRuntime(
                    crate::agent::detect_agent_runtime(&provider, &profile),
                )))
            }
            _ => Ok(None),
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

fn strip_windows_verbatim_prefix(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = text.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

fn canonical_dir(path: &str) -> Result<PathBuf, CoreError> {
    let p = fs::canonicalize(path)
        .map_err(|e| CoreError::new("folderNotFound", format!("Unable to open folder: {e}")))?;
    if !p.is_dir() {
        return Err(CoreError::new("notFolder", "Path is not a folder"));
    }
    Ok(strip_windows_verbatim_prefix(p))
}

fn canonical_file(path: &str) -> Result<PathBuf, CoreError> {
    let p = fs::canonicalize(path)
        .map_err(|e| CoreError::new("fileNotFound", format!("Unable to open file: {e}")))?;
    if !p.is_file() {
        return Err(CoreError::new("notFile", "Path is not a file"));
    }
    Ok(strip_windows_verbatim_prefix(p))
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

fn sanitize_settings(settings: &mut AppSettings) {
    if !settings.brightness.is_finite() {
        settings.brightness = 1.0;
    }
    settings.brightness = settings.brightness.clamp(0.8, 1.2);

    if !settings.appearance.ui_font_size.is_finite() {
        settings.appearance.ui_font_size = 13.0;
    }
    settings.appearance.ui_font_size = settings.appearance.ui_font_size.clamp(11.0, 18.0);
    if !settings.appearance.ui_scale.is_finite() {
        settings.appearance.ui_scale = 100.0;
    }
    settings.appearance.ui_scale = settings.appearance.ui_scale.clamp(85.0, 125.0);
    if settings.appearance.theme.trim().is_empty() {
        settings.appearance.theme = "charcoal".to_string();
    }
    if settings.appearance.accent.trim().is_empty() {
        settings.appearance.accent = "orange".to_string();
    }
    if settings.appearance.density.trim().is_empty() {
        settings.appearance.density = "compact".to_string();
    }
    if settings.appearance.ui_font.trim().is_empty() {
        settings.appearance.ui_font = "Inter".to_string();
    }

    if !settings.editor.font_size.is_finite() {
        settings.editor.font_size = 14.0;
    }
    settings.editor.font_size = settings.editor.font_size.clamp(9.0, 30.0);
    if !settings.editor.line_height.is_finite() {
        settings.editor.line_height = 1.6;
    }
    settings.editor.line_height = settings.editor.line_height.clamp(1.0, 2.4);
    settings.editor.tab_size = settings.editor.tab_size.clamp(1, 8);
    if settings.editor.font_family.trim().is_empty() {
        settings.editor.font_family = "Fira Code".to_string();
    }

    if !settings.terminal.font_size.is_finite() {
        settings.terminal.font_size = 12.0;
    }
    settings.terminal.font_size = settings.terminal.font_size.clamp(8.0, 24.0);
    settings.terminal.scrollback = settings.terminal.scrollback.clamp(100, 100_000);
    if settings.terminal.font_family.trim().is_empty() {
        settings.terminal.font_family = "Cascadia Mono".to_string();
    }

    settings.agent.provider =
        crate::agent::normalize_agent_provider(&settings.agent.provider, "codex");
    settings.agent.codex_permission_mode =
        crate::agent::normalize_agent_permission("codex", &settings.agent.codex_permission_mode);
    settings.agent.claude_permission_mode =
        crate::agent::normalize_agent_permission("claude", &settings.agent.claude_permission_mode);
    let mut stored_profiles = HashMap::new();
    for mut profile in settings.agent.provider_profiles.drain(..) {
        let provider = crate::agent::normalize_agent_provider(&profile.provider, "codex");
        profile.provider = provider.clone();
        profile.executable = profile.executable.trim().to_string();
        profile.executable.truncate(512);
        profile.arguments = profile
            .arguments
            .into_iter()
            .map(|argument| argument.trim().to_string())
            .filter(|argument| !argument.is_empty())
            .take(32)
            .collect();
        profile.environment.retain_mut(|variable| {
            variable.key = variable.key.trim().to_string();
            let valid_key = !variable.key.is_empty()
                && variable.key.len() <= 96
                && variable.key.chars().enumerate().all(|(index, character)| {
                    (index == 0 && (character == '_' || character.is_ascii_alphabetic()))
                        || (index > 0 && (character == '_' || character.is_ascii_alphanumeric()))
                });
            if !valid_key {
                return false;
            }
            variable.value.truncate(4096);
            true
        });
        profile.environment.truncate(32);
        profile.config_dir = profile.config_dir.trim().to_string();
        profile.config_dir.truncate(1024);
        profile.default_model = profile.default_model.trim().to_string();
        profile.default_model.truncate(160);
        profile.permission_mode =
            crate::agent::normalize_agent_permission(&provider, &profile.permission_mode);
        profile.reasoning_effort =
            crate::agent::normalize_agent_effort_for_provider(&provider, &profile.reasoning_effort);
        stored_profiles.entry(provider).or_insert(profile);
    }
    let mut provider_profiles = Vec::new();
    for provider in crate::agent::AGENT_PROVIDER_IDS {
        let profile = stored_profiles.remove(*provider).unwrap_or_else(|| {
            lumina_protocol::AgentProviderProfile {
                provider: (*provider).to_string(),
                reasoning_effort: crate::agent::agent_default_effort(provider).to_string(),
                permission_mode: match *provider {
                    "codex" => settings.agent.codex_permission_mode.clone(),
                    "claude" => settings.agent.claude_permission_mode.clone(),
                    _ => crate::agent::agent_default_permission(provider).to_string(),
                },
                ..lumina_protocol::AgentProviderProfile::default()
            }
        });
        if *provider == "codex" {
            settings.agent.codex_permission_mode = profile.permission_mode.clone();
        } else if *provider == "claude" {
            settings.agent.claude_permission_mode = profile.permission_mode.clone();
        }
        provider_profiles.push(profile);
    }
    settings.agent.provider_profiles = provider_profiles;
    let mut project_roots = Vec::new();
    for root in settings.agent.project_roots.drain(..) {
        let trimmed = root.trim();
        if !trimmed.is_empty()
            && !project_roots
                .iter()
                .any(|existing: &String| existing.eq_ignore_ascii_case(trimmed))
        {
            project_roots.push(trimmed.to_string());
        }
        if project_roots.len() >= 32 {
            break;
        }
    }
    settings.agent.project_roots = project_roots;
    settings.agent.parallel_workers = settings.agent.parallel_workers.clamp(1, 8);
    settings.agent.retry_failed_runs = settings.agent.retry_failed_runs.clamp(0, 5);
    settings.agent.timeout_minutes = settings.agent.timeout_minutes.clamp(5, 120);
    settings
        .agent
        .agents
        .retain(|agent| !agent.id.trim().is_empty());
    for agent in &mut settings.agent.agents {
        if agent.name.trim().is_empty() {
            agent.name = agent.id.clone();
        }
        if agent.model.trim().is_empty() {
            agent.model = "auto".to_string();
        }
        if agent.fallback_model.trim().is_empty() {
            agent.fallback_model = "automatic".to_string();
        }
        if agent.reasoning_effort.trim().is_empty() {
            agent.reasoning_effort = "high".to_string();
        }
        if agent.tool_access.trim().is_empty() {
            agent.tool_access = "askBeforeChanges".to_string();
        }
        if agent.context_window.trim().is_empty() {
            agent.context_window = "workspaceOpenFiles".to_string();
        }
        if agent.isolation.trim().is_empty() {
            agent.isolation = "gitWorktree".to_string();
        }
        if agent.approval_policy.trim().is_empty() {
            agent.approval_policy = "alwaysAsk".to_string();
        }
        if agent.budget.trim().is_empty() {
            agent.budget = "noLimit".to_string();
        }
    }

    if settings.models.local_endpoint.trim().is_empty() {
        settings.models.local_endpoint = "http://localhost:11434".to_string();
    }
    if settings.models.default_model.trim().is_empty() {
        settings.models.default_model = "auto".to_string();
    }
    if settings.permissions.file_access.trim().is_empty() {
        settings.permissions.file_access = "ask".to_string();
    }
    if settings.permissions.terminal_commands.trim().is_empty() {
        settings.permissions.terminal_commands = "ask".to_string();
    }
    if settings.permissions.network_requests.trim().is_empty() {
        settings.permissions.network_requests = "ask".to_string();
    }
    if settings.permissions.secrets.trim().is_empty() {
        settings.permissions.secrets = "alwaysAsk".to_string();
    }
    if settings.permissions.plugin_access.trim().is_empty() {
        settings.permissions.plugin_access = "workspaceOnly".to_string();
    }
    if settings.permissions.retention.trim().is_empty() {
        settings.permissions.retention = "30d".to_string();
    }
    if settings.shortcuts.keymap.trim().is_empty() {
        settings.shortcuts.keymap = "lumina".to_string();
    }
    if settings.shortcuts.conflict_policy.trim().is_empty() {
        settings.shortcuts.conflict_policy = "warn".to_string();
    }
    crate::orchestrate::sanitize_orchestrate_settings(&mut settings.orchestrate);
    if settings.advanced.proxy_url.trim().is_empty() {
        settings.advanced.proxy_url = "http://localhost:7890".to_string();
    }
    if settings.advanced.cache_path.trim().is_empty() {
        settings.advanced.cache_path = "App data / cache".to_string();
    }
    if settings.advanced.log_level.trim().is_empty() {
        settings.advanced.log_level = "info".to_string();
    }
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
    hide_console_window(&mut child);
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

fn parse_resolved_adapter(
    resolved: Option<&serde_json::Value>,
    manifest_command: &[String],
) -> (
    Option<String>,
    Vec<String>,
    Vec<lumina_protocol::DebugEnvVar>,
) {
    let fallback = || {
        let mut parts = manifest_command.iter();
        (
            parts
                .next()
                .cloned()
                .filter(|value| !value.trim().is_empty()),
            parts.cloned().collect::<Vec<_>>(),
            Vec::new(),
        )
    };
    let Some(resolved) = resolved else {
        return fallback();
    };
    let command = resolved
        .get("command")
        .and_then(serde_json::Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned);
    let args = resolved
        .get("args")
        .and_then(serde_json::Value::as_array)
        .map(|args| {
            args.iter()
                .filter_map(serde_json::Value::as_str)
                .map(ToOwned::to_owned)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let env = parse_json_env(resolved.get("env"));
    if command.is_none() {
        let (fallback_command, fallback_args, _) = fallback();
        return (
            fallback_command,
            if args.is_empty() { fallback_args } else { args },
            env,
        );
    }
    (command, args, env)
}

fn merge_resolved_launch(
    config: &mut lumina_protocol::DebugConfiguration,
    resolved: &serde_json::Value,
) {
    let Some(launch) = resolved.get("launch") else {
        return;
    };
    if config.program.is_none() || config.program.as_deref() == Some("${file}") {
        if let Some(program) = launch
            .get("program")
            .and_then(serde_json::Value::as_str)
            .filter(|value| !value.trim().is_empty())
        {
            config.program = Some(program.to_string());
        }
    }
    if config.cwd.is_none() || config.cwd.as_deref() == Some("${workspace}") {
        if let Some(cwd) = launch
            .get("cwd")
            .and_then(serde_json::Value::as_str)
            .filter(|value| !value.trim().is_empty())
        {
            config.cwd = Some(cwd.to_string());
        }
    }
    if config.args.is_empty() {
        if let Some(args) = launch.get("args").and_then(serde_json::Value::as_array) {
            config.args = args
                .iter()
                .filter_map(serde_json::Value::as_str)
                .map(ToOwned::to_owned)
                .collect();
        }
    }
    if config.env.is_empty() {
        config.env = parse_json_env(launch.get("env"));
    }
}

fn parse_json_env(value: Option<&serde_json::Value>) -> Vec<lumina_protocol::DebugEnvVar> {
    value
        .and_then(serde_json::Value::as_object)
        .map(|map| {
            map.iter()
                .filter_map(|(name, value)| {
                    let value = value.as_str()?;
                    if name.trim().is_empty() || value.is_empty() {
                        return None;
                    }
                    Some(lumina_protocol::DebugEnvVar {
                        name: name.clone(),
                        value: value.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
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
    fn settings_are_sanitized_and_clamped() {
        let core = Core::new(std::env::temp_dir().join(format!(
            "lumina-core-settings-test-{}.json",
            std::process::id()
        )));
        let mut input = AppSettings::default();
        input.brightness = 9.0;
        input.editor.font_size = 100.0;
        input.appearance.ui_scale = 1.0;
        input.agent.provider = "claude".to_string();
        input.agent.project_roots = vec![
            " /tmp/a ".to_string(),
            "/tmp/a".to_string(),
            "".to_string(),
            "/tmp/b".to_string(),
        ];
        input.agent.parallel_workers = 99;
        input.agent.codex_permission_mode = "bogus".to_string();
        input.agent.claude_permission_mode = "ultracode".to_string();
        input.agent.provider_profiles = vec![
            lumina_protocol::AgentProviderProfile {
                provider: "deepseek-hermes".to_string(),
                enabled: true,
                executable: "  C:/Tools/hermes-wrapper.exe  ".to_string(),
                arguments: vec![
                    " --profile ".to_string(),
                    "".to_string(),
                    "work".to_string(),
                ],
                environment: vec![
                    lumina_protocol::AgentEnvironmentVariable {
                        key: " DEEPSEEK_API_KEY ".to_string(),
                        value: "secret".to_string(),
                    },
                    lumina_protocol::AgentEnvironmentVariable {
                        key: "99 INVALID".to_string(),
                        value: "ignored".to_string(),
                    },
                ],
                config_dir: "  C:/AgentConfigs/Hermes  ".to_string(),
                default_model: "  deepseek-v4  ".to_string(),
                reasoning_effort: "MAX".to_string(),
                permission_mode: "acceptEdits".to_string(),
                ..Default::default()
            },
            lumina_protocol::AgentProviderProfile {
                provider: "tencent-workbuddy".to_string(),
                reasoning_effort: "high".to_string(),
                permission_mode: "bogus".to_string(),
                ..Default::default()
            },
        ];
        input.agent.agents.push(lumina_protocol::AgentConfig {
            id: "custom".to_string(),
            name: "".to_string(),
            ..Default::default()
        });
        let CoreResponse::Settings(saved) = core
            .handle(CoreRequest::SettingsSet { settings: input })
            .expect("save settings")
        else {
            panic!("expected settings response");
        };
        assert_eq!(saved.brightness, 1.2);
        assert_eq!(saved.editor.font_size, 30.0);
        assert_eq!(saved.appearance.ui_scale, 85.0);
        assert_eq!(saved.agent.provider, "claude");
        assert_eq!(saved.agent.project_roots, vec!["/tmp/a", "/tmp/b"]);
        assert_eq!(saved.agent.parallel_workers, 8);
        assert_eq!(saved.agent.codex_permission_mode, "requestApproval");
        assert_eq!(saved.agent.claude_permission_mode, "ultracode");
        assert_eq!(saved.agent.provider_profiles.len(), 6);
        assert_eq!(
            saved
                .agent
                .provider_profiles
                .iter()
                .find(|profile| profile.provider == "hermes")
                .map(|profile| profile.permission_mode.as_str()),
            Some("acceptEdits")
        );
        let hermes = saved
            .agent
            .provider_profiles
            .iter()
            .find(|profile| profile.provider == "hermes")
            .unwrap();
        assert_eq!(hermes.executable, "C:/Tools/hermes-wrapper.exe");
        assert_eq!(hermes.arguments, vec!["--profile", "work"]);
        assert_eq!(hermes.environment.len(), 1);
        assert_eq!(hermes.environment[0].key, "DEEPSEEK_API_KEY");
        assert_eq!(hermes.config_dir, "C:/AgentConfigs/Hermes");
        assert_eq!(hermes.default_model, "deepseek-v4");
        assert_eq!(
            saved
                .agent
                .provider_profiles
                .iter()
                .find(|profile| profile.provider == "workbuddy")
                .map(|profile| profile.permission_mode.as_str()),
            Some("ask")
        );
        assert_eq!(saved.agent.agents[0].name, "custom");
    }
    #[cfg(windows)]
    #[test]
    fn strips_windows_verbatim_prefix_for_ui_paths() {
        let drive = strip_windows_verbatim_prefix(PathBuf::from(r"\\?\D:\Rust_Project\Code-IDE"));
        assert_eq!(drive, PathBuf::from(r"D:\Rust_Project\Code-IDE"));
        let unc = strip_windows_verbatim_prefix(PathBuf::from(r"\\?\UNC\server\share\dir"));
        assert_eq!(unc, PathBuf::from(r"\\server\share\dir"));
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

    #[test]
    fn debug_plugin_descriptor_merges_adapter_and_launch_fields() {
        let manifest = vec![
            "python".to_string(),
            "-m".to_string(),
            "debugpy.adapter".to_string(),
        ];
        let resolved = serde_json::json!({
            "command": "py",
            "args": ["-m", "debugpy.adapter"],
            "env": { "DEBUGPY_LOG_DIR": "logs" },
            "launch": {
                "program": "C:/workspace/main.py",
                "cwd": "C:/workspace",
                "args": ["--flag"],
                "env": { "APP_ENV": "test" }
            }
        });
        let (command, args, env) = parse_resolved_adapter(Some(&resolved), &manifest);
        assert_eq!(command.as_deref(), Some("py"));
        assert_eq!(args, vec!["-m".to_string(), "debugpy.adapter".to_string()]);
        assert_eq!(env.len(), 1);
        assert_eq!(env[0].name, "DEBUGPY_LOG_DIR");

        let mut config = lumina_protocol::DebugBootstrap::default().configurations[0].clone();
        merge_resolved_launch(&mut config, &resolved);
        assert_eq!(config.program.as_deref(), Some("C:/workspace/main.py"));
        assert_eq!(config.cwd.as_deref(), Some("C:/workspace"));
        assert_eq!(config.args, vec!["--flag".to_string()]);
        assert_eq!(config.env[0].name, "APP_ENV");
    }
}
