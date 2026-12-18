use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use crate::terminal::TerminalManager;
use lumina_protocol::{
    AgentApproval, AgentBootstrap, AgentEvent, AgentFileChange, AgentItem, AgentModel,
    AgentPlanStep, AgentProviderProfile, AgentRuntimeDetection, AgentSessionSnapshot, AgentThread,
    CoreError, TerminalOwner,
};
use serde_json::{Value, json};

pub type AgentEventSink = Arc<dyn Fn(AgentEvent) + Send + Sync + 'static>;

const APP_SERVER_REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_TEXT_PREVIEW: usize = 12_000;
const MAX_SIDEBAR_TITLE: usize = 80;

pub(crate) const AGENT_PROVIDER_IDS: &[&str] = &[
    "codex",
    "claude",
    "hermes",
    "workbuddy",
    "antigravity",
    "grokbuild",
];

fn known_agent_provider(value: &str) -> Option<&'static str> {
    match value.trim().to_ascii_lowercase().as_str() {
        "codex" | "openai" => Some("codex"),
        "claude" | "claude-code" | "claudecode" | "anthropic" => Some("claude"),
        "hermes" | "hermes-agent" | "deepseek" | "deepseek-hermes" => Some("hermes"),
        "workbuddy" | "work-buddy" | "tencent-workbuddy" | "codebuddy" => Some("workbuddy"),
        "antigravity" | "google-antigravity" => Some("antigravity"),
        "grokbuild" | "grok-build" | "grok" | "xai-grok" => Some("grokbuild"),
        _ => None,
    }
}

pub(crate) fn normalize_agent_provider(value: &str, fallback: &str) -> String {
    known_agent_provider(value)
        .or_else(|| known_agent_provider(fallback))
        .unwrap_or("codex")
        .to_string()
}

pub(crate) fn is_native_cli_provider(provider: &str) -> bool {
    matches!(
        normalize_agent_provider(provider, "codex").as_str(),
        "hermes" | "workbuddy" | "antigravity" | "grokbuild"
    )
}

pub(crate) fn native_cli_default_commands(provider: &str) -> &'static [&'static str] {
    match normalize_agent_provider(provider, "codex").as_str() {
        "hermes" => &["hermes", "hermes-agent"],
        "workbuddy" => &["workbuddy", "codebuddy"],
        "antigravity" => &["antigravity", "agy"],
        "grokbuild" => &["grok", "grok-cli", "grokbuild"],
        _ => &[],
    }
}

pub(crate) fn agent_provider_label(provider: &str) -> &'static str {
    match normalize_agent_provider(provider, "codex").as_str() {
        "claude" => "Claude Code",
        "hermes" => "Hermes",
        "workbuddy" => "WorkBuddy",
        "antigravity" => "Antigravity",
        "grokbuild" => "Grokbuild",
        _ => "Codex",
    }
}

pub(crate) fn agent_default_permission(provider: &str) -> &'static str {
    match normalize_agent_provider(provider, "codex").as_str() {
        "claude" => "manual",
        "hermes" | "workbuddy" | "antigravity" | "grokbuild" => "ask",
        _ => "requestApproval",
    }
}

fn agent_permission_modes(provider: &str) -> &'static [&'static str] {
    match normalize_agent_provider(provider, "codex").as_str() {
        "claude" => &["manual", "acceptEdits", "plan", "auto", "ultracode"],
        "hermes" => &["ask", "acceptEdits", "fullAccess"],
        "workbuddy" | "antigravity" => &["ask", "acceptEdits", "auto", "fullAccess"],
        "grokbuild" => &["ask", "fullAccess"],
        _ => &["requestApproval", "approveForMe", "fullAccess"],
    }
}

pub(crate) fn normalize_agent_permission(provider: &str, value: &str) -> String {
    let provider = normalize_agent_provider(provider, "codex");
    if agent_permission_modes(&provider).contains(&value.trim()) {
        return value.trim().to_string();
    }
    agent_default_permission(&provider).to_string()
}

pub(crate) fn agent_effort_modes(provider: &str) -> &'static [&'static str] {
    match normalize_agent_provider(provider, "codex").as_str() {
        "hermes" => &[],
        "workbuddy" => &["minimal", "low", "medium", "high", "xhigh", "max"],
        "antigravity" => &["low", "medium", "high"],
        "grokbuild" => &["low", "medium", "high", "xhigh"],
        _ => &["low", "medium", "high", "xhigh", "max"],
    }
}

pub(crate) fn agent_default_effort(provider: &str) -> &'static str {
    match normalize_agent_provider(provider, "codex").as_str() {
        "workbuddy" => "medium",
        _ => "high",
    }
}

pub(crate) fn agent_default_model_id(provider: &str) -> &'static str {
    match normalize_agent_provider(provider, "codex").as_str() {
        "workbuddy" => "default-model",
        "grokbuild" => "grok-4.7",
        _ => "",
    }
}

pub(crate) fn normalize_agent_effort_for_provider(provider: &str, value: &str) -> String {
    let provider = normalize_agent_provider(provider, "codex");
    let normalized = value.trim().to_ascii_lowercase();
    let normalized = if normalized == "x-high" {
        "xhigh".to_string()
    } else {
        normalized
    };
    if agent_effort_modes(&provider).contains(&normalized.as_str()) {
        return normalized;
    }
    agent_default_effort(&provider).to_string()
}

fn canonical_codex_permission(mode: &str) -> Option<&'static str> {
    match mode.trim() {
        "requestApproval" | "ask" | "guarded" | "confirm" | "guided" => Some("requestApproval"),
        "approveForMe" | "acceptEdits" | "auto" | "workspace" | "assisted" | "fast" => {
            Some("approveForMe")
        }
        "fullAccess" | "unrestricted" | "autonomous" => Some("fullAccess"),
        _ => None,
    }
}

struct PendingApproval {
    server_request_id: Value,
    kind: String,
    params: Value,
}

struct AgentState {
    session: AgentSessionSnapshot,
    threads: Vec<AgentThread>,
    models: Vec<AgentModel>,
    pending_approvals: HashMap<String, PendingApproval>,
    default_model: String,
    default_effort: String,
    provider_label: String,
    pinned_section: Option<String>,
    native_thread_items: HashMap<String, Vec<AgentItem>>,
}

impl AgentState {
    fn new(cwd: Option<String>) -> Self {
        Self {
            session: AgentSessionSnapshot {
                thread_id: None,
                thread: None,
                items: vec![],
                active_turn_id: None,
                pending_approvals: vec![],
                diff: None,
                plan: vec![],
                model: None,
                reasoning_effort: None,
                cwd,
                running: false,
            },
            threads: vec![],
            models: vec![],
            pending_approvals: HashMap::new(),
            default_model: String::new(),
            default_effort: "high".to_string(),
            provider_label: "Codex".to_string(),
            pinned_section: None,
            native_thread_items: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct CodexPermissionPlan {
    sandbox: &'static str,
    approval_policy: &'static str,
    approvals_reviewer: &'static str,
}

fn codex_permission_plan(
    permission_mode: Option<&str>,
    tool_access: Option<&str>,
    approval_policy: Option<&str>,
) -> CodexPermissionPlan {
    match permission_mode {
        Some("requestApproval") => CodexPermissionPlan {
            sandbox: "workspace-write",
            approval_policy: "on-request",
            approvals_reviewer: "user",
        },
        Some("approveForMe") => CodexPermissionPlan {
            sandbox: "workspace-write",
            approval_policy: "on-request",
            approvals_reviewer: "auto_review",
        },
        Some("fullAccess") => CodexPermissionPlan {
            sandbox: "danger-full-access",
            approval_policy: "never",
            approvals_reviewer: "user",
        },
        _ => {
            let sandbox = match tool_access {
                Some("readOnly") => "read-only",
                Some("fullAccess") => "danger-full-access",
                _ => "workspace-write",
            };
            let (approval_policy, approvals_reviewer) = match approval_policy {
                Some("approveForMe") => ("on-request", "auto_review"),
                Some("autoApproveSafe") | Some("neverAsk") => ("never", "user"),
                _ => ("on-request", "user"),
            };
            CodexPermissionPlan {
                sandbox,
                approval_policy,
                approvals_reviewer,
            }
        }
    }
}

const CLAUDE_READ_ONLY_TOOLS: &str = "Read,Grep,Glob,Task,TodoWrite";
const CLAUDE_EDIT_TOOLS: &str = "Read,Grep,Glob,Edit,Write,Task,TodoWrite";
const CLAUDE_AUTO_TOOLS: &str = "Read,Grep,Glob,Edit,Write,Bash,Task,TodoWrite";
const CLAUDE_ULTRACODE_TOOLS: &str =
    "Read,Grep,Glob,Edit,Write,Bash,WebFetch,WebSearch,NotebookEdit,Task,TodoWrite";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ClaudePermissionPlan {
    permission_mode: &'static str,
    allowed_tools: &'static str,
}

fn claude_permission_plan(
    permission_mode: Option<&str>,
    tool_access: Option<&str>,
    approval_policy: Option<&str>,
) -> ClaudePermissionPlan {
    match permission_mode {
        Some("manual") => ClaudePermissionPlan {
            permission_mode: "default",
            allowed_tools: CLAUDE_READ_ONLY_TOOLS,
        },
        Some("acceptEdits") => ClaudePermissionPlan {
            permission_mode: "acceptEdits",
            allowed_tools: CLAUDE_EDIT_TOOLS,
        },
        Some("plan") => ClaudePermissionPlan {
            permission_mode: "plan",
            allowed_tools: CLAUDE_READ_ONLY_TOOLS,
        },
        Some("auto") => ClaudePermissionPlan {
            permission_mode: "auto",
            allowed_tools: CLAUDE_AUTO_TOOLS,
        },
        Some("ultracode") => ClaudePermissionPlan {
            permission_mode: "bypassPermissions",
            allowed_tools: CLAUDE_ULTRACODE_TOOLS,
        },
        _ => {
            let permission_mode = match approval_policy {
                Some("neverAsk") => "bypassPermissions",
                Some("autoApproveSafe") => match tool_access {
                    Some("readOnly") => "plan",
                    _ => "acceptEdits",
                },
                _ => match tool_access {
                    Some("readOnly") => "plan",
                    Some("askBeforeChanges") => "default",
                    Some("fullAccess") => "bypassPermissions",
                    _ => "acceptEdits",
                },
            };
            let allowed_tools = match tool_access {
                Some("readOnly") => CLAUDE_READ_ONLY_TOOLS,
                Some("fullAccess") => CLAUDE_ULTRACODE_TOOLS,
                _ => CLAUDE_EDIT_TOOLS,
            };
            ClaudePermissionPlan {
                permission_mode,
                allowed_tools,
            }
        }
    }
}

pub struct AgentManager {
    state: Arc<Mutex<AgentState>>,
    client: Option<Arc<CodexClient>>,
    sink: Option<AgentEventSink>,
    default_cwd: Option<PathBuf>,
    codex_binary: Option<String>,
    claude_binary: Option<String>,
    claude_children: Arc<Mutex<HashMap<String, Arc<Mutex<Child>>>>>,
    claude_interrupted: Arc<Mutex<HashSet<String>>>,
    terminal_manager: Option<Arc<TerminalManager>>,
    runtime_profiles: HashMap<String, AgentProviderProfile>,
    runtime_provider: String,
    client_launch_signature: Option<String>,
    model_catalog_cache: HashMap<String, Vec<AgentModel>>,
}

struct CodexClient {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<std::process::ChildStdin>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Value, CoreError>>>>,
    next_id: AtomicU64,
    closed: Mutex<bool>,
    state: Arc<Mutex<AgentState>>,
    sink: Option<AgentEventSink>,
    terminal_manager: Option<Arc<TerminalManager>>,
}

impl CodexClient {
    fn spawn(
        state: Arc<Mutex<AgentState>>,
        sink: Option<AgentEventSink>,
        terminal_manager: Option<Arc<TerminalManager>>,
        profile: &AgentProviderProfile,
    ) -> Result<(Arc<Self>, String), CoreError> {
        let binary = resolve_codex_binary_for_profile(profile)?;
        let mut command = if cfg!(windows) && binary.to_ascii_lowercase().ends_with(".cmd") {
            let mut cmd = Command::new("cmd");
            cmd.arg("/C")
                .arg(&binary)
                .args(&profile.arguments)
                .arg("app-server");
            cmd
        } else {
            let mut cmd = Command::new(&binary);
            cmd.args(&profile.arguments);
            cmd.arg("app-server");
            cmd
        };
        apply_runtime_environment(&mut command, profile);
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        crate::hide_console_window(&mut command);
        let mut child = command.spawn().map_err(|e| {
            CoreError::new(
                "codexSpawn",
                format!("Unable to start Codex app-server ({binary}): {e}"),
            )
        })?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| CoreError::new("codexSpawn", "Codex app-server stdin is unavailable"))?;
        let stdout = child.stdout.take().ok_or_else(|| {
            CoreError::new("codexSpawn", "Codex app-server stdout is unavailable")
        })?;
        let stderr = child.stderr.take();

        let client = Arc::new(Self {
            child: Mutex::new(Some(child)),
            stdin: Mutex::new(Some(stdin)),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            closed: Mutex::new(false),
            state,
            sink,
            terminal_manager,
        });
        let reader_client = Arc::clone(&client);
        thread::Builder::new()
            .name("lumina-codex-reader".to_string())
            .spawn(move || reader_client.reader_loop(stdout))
            .map_err(|e| {
                CoreError::new("codexThread", format!("Unable to start Codex reader: {e}"))
            })?;

        if let Some(stderr) = stderr {
            let _ = thread::Builder::new()
                .name("lumina-codex-stderr".to_string())
                .spawn(move || {
                    let mut reader = BufReader::new(stderr);
                    let mut line = String::new();
                    while reader.read_line(&mut line).unwrap_or(0) > 0 {
                        line.clear();
                    }
                });
        }

        Ok((client, binary))
    }

    fn next_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    fn write_json(&self, value: &Value) -> Result<(), CoreError> {
        let mut guard = self
            .stdin
            .lock()
            .map_err(|_| CoreError::new("codexLock", "Codex stdin lock is poisoned"))?;
        let stdin = guard
            .as_mut()
            .ok_or_else(|| CoreError::new("codexClosed", "Codex app-server is closed"))?;
        let line = serde_json::to_string(value).map_err(|e| {
            CoreError::new("codexSerialize", format!("Unable to encode request: {e}"))
        })?;
        stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(|e| CoreError::new("codexWrite", format!("Unable to write to Codex: {e}")))
    }

    fn request(&self, method: &str, params: Value) -> Result<Value, CoreError> {
        if self.closed.lock().map(|closed| *closed).unwrap_or(true) {
            return Err(CoreError::new(
                "codexClosed",
                "Codex app-server is not running",
            ));
        }
        let id = self.next_id();
        let (tx, rx) = mpsc::channel();
        self.pending
            .lock()
            .map_err(|_| CoreError::new("codexLock", "Codex pending lock is poisoned"))?
            .insert(id, tx);
        if let Err(error) =
            self.write_json(&json!({ "id": id, "method": method, "params": params }))
        {
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(&id);
            }
            return Err(error);
        }
        match rx.recv_timeout(APP_SERVER_REQUEST_TIMEOUT) {
            Ok(result) => result,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&id);
                }
                Err(CoreError::new(
                    "codexTimeout",
                    format!("Codex app-server request timed out: {method}"),
                ))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(CoreError::new(
                "codexClosed",
                format!("Codex app-server exited while waiting for {method}"),
            )),
        }
    }

    fn notify(&self, method: &str, params: Value) -> Result<(), CoreError> {
        self.write_json(&json!({ "method": method, "params": params }))
    }

    fn respond(&self, id: Value, result: Value) -> Result<(), CoreError> {
        self.write_json(&json!({ "id": id, "result": result }))
    }

    fn respond_error(&self, id: Value, code: i32, message: &str) -> Result<(), CoreError> {
        self.write_json(&json!({ "id": id, "error": { "code": code, "message": message } }))
    }

    fn emit(&self, event: AgentEvent) {
        if let Some(sink) = &self.sink {
            sink(event);
        }
    }

    fn reader_loop(self: Arc<Self>, stdout: std::process::ChildStdout) {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let Ok(message) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            let method = message.get("method").and_then(Value::as_str);
            let id = message.get("id").cloned();
            match (method, id) {
                (Some(method), Some(id)) => {
                    self.handle_server_request(
                        id,
                        method,
                        message.get("params").cloned().unwrap_or(Value::Null),
                    );
                }
                (Some(method), None) => {
                    self.handle_notification(
                        method,
                        message.get("params").cloned().unwrap_or(Value::Null),
                    );
                }
                (None, Some(id)) => {
                    let Some(numeric_id) = id.as_u64() else {
                        continue;
                    };
                    let sender = self
                        .pending
                        .lock()
                        .ok()
                        .and_then(|mut pending| pending.remove(&numeric_id));
                    let Some(sender) = sender else { continue };
                    if let Some(error) = message.get("error") {
                        let text = error
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("Codex app-server returned an error");
                        let _ = sender.send(Err(CoreError::new("codexRpcError", text)));
                    } else {
                        let _ =
                            sender.send(Ok(message.get("result").cloned().unwrap_or(Value::Null)));
                    }
                }
                (None, None) => {}
            }
        }
        self.fail_pending(CoreError::new(
            "codexClosed",
            "Codex app-server closed its output stream",
        ));
        if let Ok(mut closed) = self.closed.lock() {
            *closed = true;
        }
        if let Ok(mut stdin) = self.stdin.lock() {
            *stdin = None;
        }
    }

    fn handle_server_request(self: &Arc<Self>, id: Value, method: &str, params: Value) {
        let request_key = id
            .as_str()
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| id.to_string());
        let thread_id = string_field(&params, "threadId").unwrap_or_default();
        let turn_id = string_field(&params, "turnId");
        let item_id = string_field(&params, "itemId");
        if method == "item/tool/call" {
            let client = Arc::clone(self);
            thread::spawn(move || client.handle_terminal_tool_call(id, &params));
            return;
        }
        let (kind, title, detail, command, cwd, reason, question_id, question, options) =
            match method {
                "item/commandExecution/requestApproval" => {
                    let command = string_field(&params, "command");
                    let cwd = string_field(&params, "cwd");
                    let reason = string_field(&params, "reason");
                    (
                        "commandExecution",
                        "Approve command".to_string(),
                        reason
                            .clone()
                            .unwrap_or_else(|| "Codex wants to run a command".to_string()),
                        command,
                        cwd,
                        reason,
                        None,
                        None,
                        vec![
                            "accept".into(),
                            "acceptForSession".into(),
                            "decline".into(),
                            "cancel".into(),
                        ],
                    )
                }
                "item/fileChange/requestApproval" => {
                    let reason = string_field(&params, "reason");
                    let grant_root = string_field(&params, "grantRoot");
                    (
                        "fileChange",
                        "Approve file changes".to_string(),
                        reason
                            .clone()
                            .or_else(|| {
                                grant_root
                                    .clone()
                                    .map(|root| format!("Write access requested for {root}"))
                            })
                            .unwrap_or_else(|| "Codex wants to edit files".to_string()),
                        None,
                        grant_root,
                        reason,
                        None,
                        None,
                        vec![
                            "accept".into(),
                            "acceptForSession".into(),
                            "decline".into(),
                            "cancel".into(),
                        ],
                    )
                }
                "item/permissions/requestApproval" => {
                    let reason = string_field(&params, "reason");
                    let cwd = string_field(&params, "cwd");
                    (
                        "permissions",
                        "Approve permissions".to_string(),
                        reason.clone().unwrap_or_else(|| {
                            "Codex requested additional permissions".to_string()
                        }),
                        None,
                        cwd,
                        reason,
                        None,
                        None,
                        vec!["accept".into(), "acceptForSession".into(), "decline".into()],
                    )
                }
                "item/tool/requestUserInput" => {
                    let question = params
                        .get("questions")
                        .and_then(Value::as_array)
                        .and_then(|questions| questions.first())
                        .cloned()
                        .unwrap_or(Value::Null);
                    let question_id =
                        string_field(&question, "id").or_else(|| Some("answer".to_string()));
                    let header = string_field(&question, "header");
                    let text = string_field(&question, "question")
                        .or(header.clone())
                        .unwrap_or_else(|| "Codex needs your input".to_string());
                    let options = question
                        .get("options")
                        .and_then(Value::as_array)
                        .map(|items| {
                            items
                                .iter()
                                .filter_map(|option| {
                                    option
                                        .get("label")
                                        .and_then(Value::as_str)
                                        .or_else(|| option.as_str())
                                        .map(ToOwned::to_owned)
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    (
                        "userInput",
                        header.unwrap_or_else(|| "Codex question".to_string()),
                        text.clone(),
                        None,
                        None,
                        None,
                        question_id,
                        Some(text),
                        options,
                    )
                }
                "mcpServer/elicitation/request" => {
                    let server =
                        string_field(&params, "serverName").unwrap_or_else(|| "MCP".to_string());
                    let message = string_field(&params, "message")
                        .unwrap_or_else(|| "MCP server needs your input".to_string());
                    (
                        "mcpElicitation",
                        format!("{server} request"),
                        message.clone(),
                        None,
                        None,
                        None,
                        None,
                        Some(message),
                        vec!["accept".into(), "cancel".into()],
                    )
                }
                _ => {
                    let _ = self.respond_error(
                        id,
                        -32601,
                        &format!("Lumina does not support Codex request: {method}"),
                    );
                    self.emit(AgentEvent::Warning {
                        thread_id: (!thread_id.is_empty()).then_some(thread_id),
                        message: format!("Unsupported Codex request: {method}"),
                    });
                    return;
                }
            };

        let approval = AgentApproval {
            request_id: request_key.clone(),
            thread_id: thread_id.clone(),
            turn_id: turn_id.clone(),
            item_id: item_id.clone(),
            kind: kind.to_string(),
            title,
            detail: detail.clone(),
            command,
            cwd,
            reason,
            question_id,
            question,
            options,
        };
        if let Ok(mut state) = self.state.lock() {
            state.pending_approvals.insert(
                request_key,
                PendingApproval {
                    server_request_id: id,
                    kind: kind.to_string(),
                    params,
                },
            );
            if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                state.session.pending_approvals.push(approval.clone());
                state.session.thread.as_mut().map(|thread| {
                    thread.status = "needs_you".to_string();
                });
                let snapshot = state.session.clone();
                self.emit(AgentEvent::Session { session: snapshot });
            }
        }
        self.emit(AgentEvent::ApprovalRequested { approval });
    }

    fn handle_terminal_tool_call(&self, id: Value, params: &Value) {
        let tool = string_field(params, "tool").unwrap_or_default();
        let args = params.get("arguments").cloned().unwrap_or(Value::Null);
        let result = match (self.terminal_manager.as_ref(), tool.as_str()) {
            (Some(manager), "terminal_exec") => {
                let command = string_field(&args, "command").unwrap_or_default();
                let cwd = string_field(&args, "cwd");
                let session_id = string_field(&args, "sessionId");
                let timeout = args.get("timeoutMs").and_then(Value::as_u64);
                manager
                    .exec(session_id, cwd, command, timeout, TerminalOwner::Agent)
                    .map(|result| serde_json::to_value(result).unwrap_or(Value::Null))
            }
            (Some(manager), "terminal_create") => {
                let cwd = string_field(&args, "cwd");
                let shell = string_field(&args, "shell");
                let title = string_field(&args, "title");
                let cols = args.get("cols").and_then(Value::as_u64).unwrap_or(120) as u16;
                let rows = args.get("rows").and_then(Value::as_u64).unwrap_or(30) as u16;
                manager
                    .create(cwd, shell, cols, rows, TerminalOwner::Agent, title)
                    .map(|created| serde_json::to_value(created.session).unwrap_or(Value::Null))
            }
            (Some(manager), "terminal_write") => {
                let session_id = string_field(&args, "sessionId").unwrap_or_default();
                let data = string_field(&args, "data").unwrap_or_default();
                manager.write(&session_id, &data).map(|_| {
                    json!({
                        "sessionId": session_id,
                        "written": data.len()
                    })
                })
            }
            (Some(manager), "terminal_resize") => {
                let session_id = string_field(&args, "sessionId").unwrap_or_default();
                let cols = args.get("cols").and_then(Value::as_u64).unwrap_or(120) as u16;
                let rows = args.get("rows").and_then(Value::as_u64).unwrap_or(30) as u16;
                manager.resize(&session_id, cols, rows).map(|_| {
                    json!({
                        "sessionId": session_id,
                        "cols": cols,
                        "rows": rows
                    })
                })
            }
            (Some(manager), "terminal_read") => {
                let session_id = string_field(&args, "sessionId").unwrap_or_default();
                let after_seq = args.get("afterSeq").and_then(Value::as_u64);
                let max_bytes = args
                    .get("maxBytes")
                    .and_then(Value::as_u64)
                    .map(|v| v as u32);
                manager
                    .read(&session_id, after_seq, max_bytes)
                    .map(|read| serde_json::to_value(read).unwrap_or(Value::Null))
            }
            (Some(manager), "terminal_list") => Ok(json!({ "sessions": manager.list() })),
            (Some(manager), "terminal_kill") => {
                let session_id = string_field(&args, "sessionId").unwrap_or_default();
                manager.kill(&session_id).map(|_| {
                    json!({
                        "sessionId": session_id,
                        "killed": true
                    })
                })
            }
            (None, _) => Err(CoreError::new(
                "terminalUnavailable",
                "LUMINA terminal manager is not attached to the Agent runtime",
            )),
            (_, other) => Err(CoreError::new(
                "unknownTool",
                format!("Unsupported LUMINA dynamic tool: {other}"),
            )),
        };
        let (success, payload) = match result {
            Ok(value) => (true, value),
            Err(error) => (
                false,
                json!({ "error": { "code": error.code, "message": error.message } }),
            ),
        };
        let content = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
        let _ = self.respond(
            id,
            json!({
                "contentItems": [{ "type": "inputText", "text": content }],
                "success": success
            }),
        );
        self.emit(AgentEvent::Warning {
            thread_id: string_field(params, "threadId"),
            message: if success {
                format!("LUMINA terminal tool completed: {tool}")
            } else {
                format!("LUMINA terminal tool failed: {tool}")
            },
        });
    }

    fn handle_notification(&self, method: &str, params: Value) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let mut events: Vec<AgentEvent> = Vec::new();
        match method {
            "turn/started" => {
                let thread_id = string_field(&params, "threadId");
                let turn = params.get("turn").cloned().unwrap_or(Value::Null);
                let turn_id = turn
                    .get("id")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned);
                if state.session.thread_id.as_deref() == thread_id.as_deref() {
                    state.session.active_turn_id = turn_id.clone();
                    state.session.running = true;
                    if let Some(thread_id) = thread_id.as_deref() {
                        apply_turn_items(&mut state.session, thread_id, &turn);
                    }
                    let snapshot = state.session.clone();
                    events.push(AgentEvent::Session { session: snapshot });
                }
                if let (Some(thread_id), Some(turn_id)) = (thread_id, turn_id) {
                    events.push(AgentEvent::TurnStarted { thread_id, turn_id });
                }
            }
            "turn/completed" => {
                let thread_id = string_field(&params, "threadId");
                let turn = params.get("turn").cloned().unwrap_or(Value::Null);
                let turn_id = turn
                    .get("id")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
                    .unwrap_or_default();
                let status = turn
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("completed")
                    .to_string();
                let error = turn
                    .get("error")
                    .and_then(|error| error.get("message"))
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned);
                if state.session.thread_id.as_deref() == thread_id.as_deref() {
                    if let Some(thread_id) = thread_id.as_deref() {
                        apply_turn_items(&mut state.session, thread_id, &turn);
                    }
                    state.session.running = false;
                    state.session.active_turn_id = None;
                    if let Some(thread) = &mut state.session.thread {
                        thread.status = if status == "failed" {
                            "system_error".to_string()
                        } else {
                            "idle".to_string()
                        };
                    }
                    let snapshot = state.session.clone();
                    events.push(AgentEvent::Session { session: snapshot });
                }
                if let Some(thread_id) = thread_id {
                    events.push(AgentEvent::TurnCompleted {
                        thread_id,
                        turn_id,
                        status,
                        error,
                    });
                }
            }
            "item/started" | "item/completed" | "item/updated" => {
                let thread_id = string_field(&params, "threadId");
                let turn_id = string_field(&params, "turnId");
                if let Some(thread_id) = thread_id {
                    let raw_item = params.get("item").cloned().unwrap_or(Value::Null);
                    if let Some(item) = map_thread_item(&thread_id, turn_id.as_deref(), &raw_item) {
                        if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                            upsert_session_item(&mut state.session, item.clone());
                        }
                        events.push(AgentEvent::ItemUpserted { item });
                    }
                }
            }
            "item/agentMessage/delta"
            | "item/reasoning/summaryTextDelta"
            | "item/reasoning/textDelta"
            | "item/plan/delta" => {
                handle_item_delta(&mut state.session, &params, "text", &mut events);
            }
            "item/commandExecution/outputDelta" | "item/fileChange/outputDelta" => {
                handle_item_delta(&mut state.session, &params, "output", &mut events);
            }
            "item/fileChange/patchUpdated" => {
                let thread_id = string_field(&params, "threadId");
                let item_id = string_field(&params, "itemId");
                if let (Some(thread_id), Some(item_id)) = (thread_id, item_id) {
                    let changes = parse_changes(params.get("changes"));
                    if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                        if let Some(item) = state
                            .session
                            .items
                            .iter_mut()
                            .find(|item| item.id == item_id)
                        {
                            item.changes = changes;
                            item.status = "inProgress".to_string();
                            events.push(AgentEvent::ItemUpserted { item: item.clone() });
                        }
                    }
                }
            }
            "turn/diff/updated" => {
                let thread_id = string_field(&params, "threadId").unwrap_or_default();
                let diff = params
                    .get("diff")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                    state.session.diff = Some(diff.clone());
                }
                events.push(AgentEvent::DiffUpdated { thread_id, diff });
            }
            "turn/plan/updated" => {
                let thread_id = string_field(&params, "threadId").unwrap_or_default();
                let explanation = string_field(&params, "explanation");
                let steps: Vec<AgentPlanStep> = params
                    .get("plan")
                    .and_then(Value::as_array)
                    .map(|steps| {
                        steps
                            .iter()
                            .filter_map(|step| {
                                Some(AgentPlanStep {
                                    step: step.get("step")?.as_str()?.to_string(),
                                    status: step
                                        .get("status")
                                        .and_then(Value::as_str)
                                        .unwrap_or("pending")
                                        .to_string(),
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                    state.session.plan = steps.clone();
                }
                events.push(AgentEvent::PlanUpdated {
                    thread_id,
                    explanation,
                    steps,
                });
            }
            "thread/name/updated" => {
                let thread_id = string_field(&params, "threadId").unwrap_or_default();
                let thread_name = string_field(&params, "threadName");
                if let Some(thread) = state.threads.iter_mut().find(|t| t.id == thread_id) {
                    if let Some(name) = &thread_name {
                        thread.title = name.clone();
                    }
                    events.push(AgentEvent::ThreadUpdated {
                        thread: thread.clone(),
                    });
                }
                if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                    if let Some(thread) = &mut state.session.thread {
                        if let Some(name) = thread_name {
                            thread.title = name;
                        }
                        let snapshot = state.session.clone();
                        events.push(AgentEvent::Session { session: snapshot });
                    }
                }
            }
            "error" => {
                let message = params
                    .pointer("/error/message")
                    .and_then(Value::as_str)
                    .unwrap_or("Codex reported an error")
                    .to_string();
                events.push(AgentEvent::Error {
                    thread_id: string_field(&params, "threadId"),
                    message,
                });
            }
            "warning" | "configWarning" | "guardianWarning" | "deprecationNotice" => {
                let message = params
                    .get("message")
                    .and_then(Value::as_str)
                    .or_else(|| params.get("summary").and_then(Value::as_str))
                    .unwrap_or("Codex warning")
                    .to_string();
                events.push(AgentEvent::Warning {
                    thread_id: string_field(&params, "threadId"),
                    message,
                });
            }
            "serverRequest/resolved" => {
                if let Some(request_id) = string_field(&params, "requestId") {
                    state.pending_approvals.remove(&request_id);
                    if state
                        .session
                        .pending_approvals
                        .iter()
                        .any(|approval| approval.request_id == request_id)
                    {
                        state
                            .session
                            .pending_approvals
                            .retain(|approval| approval.request_id != request_id);
                        events.push(AgentEvent::ApprovalResolved {
                            request_id,
                            decision: None,
                        });
                        let snapshot = state.session.clone();
                        events.push(AgentEvent::Session { session: snapshot });
                    }
                }
            }
            _ => {}
        }
        drop(state);
        for event in events {
            self.emit(event);
        }
    }

    fn fail_pending(&self, error: CoreError) {
        if let Ok(mut pending) = self.pending.lock() {
            for (_, sender) in pending.drain() {
                let _ = sender.send(Err(error.clone()));
            }
        }
    }

    fn close(&self) {
        if let Ok(mut closed) = self.closed.lock() {
            *closed = true;
        }
        if let Ok(mut stdin) = self.stdin.lock() {
            *stdin = None;
        }
        if let Ok(mut child) = self.child.lock() {
            if let Some(mut process) = child.take() {
                let _ = process.kill();
                let _ = process.wait();
            }
        }
    }
}

impl Drop for CodexClient {
    fn drop(&mut self) {
        if let Ok(mut stdin) = self.stdin.lock() {
            *stdin = None;
        }
        if let Ok(mut child) = self.child.lock() {
            if let Some(mut process) = child.take() {
                let _ = process.kill();
                let _ = process.wait();
            }
        }
    }
}

impl AgentManager {
    pub fn new(default_cwd: Option<PathBuf>, sink: Option<AgentEventSink>) -> Self {
        let cwd = default_cwd
            .as_ref()
            .filter(|path| path.is_dir())
            .map(|path| path.to_string_lossy().into_owned());
        Self {
            state: Arc::new(Mutex::new(AgentState::new(cwd))),
            client: None,
            sink,
            default_cwd,
            codex_binary: None,
            claude_binary: None,
            claude_children: Arc::new(Mutex::new(HashMap::new())),
            claude_interrupted: Arc::new(Mutex::new(HashSet::new())),
            terminal_manager: None,
            runtime_profiles: HashMap::new(),
            runtime_provider: "codex".to_string(),
            client_launch_signature: None,
            model_catalog_cache: HashMap::new(),
        }
    }

    fn sync_runtime_profiles(&mut self, profiles: Vec<AgentProviderProfile>) {
        let mut next = HashMap::new();
        for profile in profiles {
            let id = normalize_agent_provider(&profile.provider, "codex");
            let mut profile = profile;
            profile.provider = id.clone();
            next.insert(id, profile);
        }
        self.runtime_profiles = next;
    }

    pub fn configure_runtime(&mut self, profiles: Vec<AgentProviderProfile>, provider: String) {
        let provider = normalize_agent_provider(&provider, "codex");
        self.sync_runtime_profiles(profiles);
        self.runtime_provider = provider;
        let signature = self
            .runtime_profiles
            .get(&self.runtime_provider)
            .map(runtime_profile_signature)
            .unwrap_or_default();
        if self.client_launch_signature.as_deref() != Some(signature.as_str()) {
            if let Some(client) = self.client.take() {
                client.close();
            }
            self.codex_binary = None;
            self.claude_binary = None;
            self.client_launch_signature = Some(signature);
        }
    }

    /// Lists the models exposed by a provider runtime without switching the active
    /// Agent runtime or emitting UI events.
    pub fn list_models(
        &mut self,
        provider: Option<String>,
        profiles: Vec<AgentProviderProfile>,
    ) -> Vec<AgentModel> {
        self.sync_runtime_profiles(profiles);
        let provider = Self::resolve_provider(provider);
        if provider == "claude" {
            return claude_models();
        }
        if is_native_cli_provider(&provider) {
            let profile = self
                .runtime_profiles
                .get(&provider)
                .cloned()
                .unwrap_or_else(|| AgentProviderProfile {
                    provider: provider.clone(),
                    ..AgentProviderProfile::default()
                });
            return native_cli_models(&provider, &profile);
        }
        let profile = self
            .runtime_profiles
            .get(&provider)
            .cloned()
            .unwrap_or_else(|| AgentProviderProfile {
                provider: provider.clone(),
                ..AgentProviderProfile::default()
            });
        if !profile.enabled {
            return Vec::new();
        }
        let signature = model_catalog_signature(&profile);
        if let Some(models) = self.model_catalog_cache.get(&signature) {
            return models.clone();
        }
        let models = self
            .query_codex_models(&provider, &profile)
            .unwrap_or_default();
        self.model_catalog_cache.insert(signature, models.clone());
        models
    }

    fn query_codex_models(
        &self,
        provider: &str,
        profile: &AgentProviderProfile,
    ) -> Result<Vec<AgentModel>, CoreError> {
        if provider == self.runtime_provider {
            if let Some(client) = &self.client {
                let closed = client.closed.lock().map(|closed| *closed).unwrap_or(true);
                if !closed {
                    let result = client.request("model/list", json!({ "limit": 50 }))?;
                    return Ok(parse_model_list(&result));
                }
            }
        }
        // Use isolated state and no event sink so listing models never disturbs the
        // active Agent conversation or its thread list.
        let state = Arc::new(Mutex::new(AgentState::new(None)));
        let (client, _binary) = CodexClient::spawn(Arc::clone(&state), None, None, profile)?;
        let result = self
            .initialize(&client)
            .and_then(|_| client.request("model/list", json!({ "limit": 50 })));
        client.close();
        Ok(parse_model_list(&result?))
    }

    fn current_runtime_profile(&self) -> AgentProviderProfile {
        self.runtime_profiles
            .get(&self.runtime_provider)
            .cloned()
            .unwrap_or_else(|| AgentProviderProfile {
                provider: self.runtime_provider.clone(),
                ..AgentProviderProfile::default()
            })
    }

    pub fn set_agent_sink(&mut self, sink: AgentEventSink) {
        self.sink = Some(sink);
    }

    pub fn set_terminal_manager(&mut self, terminal_manager: Arc<TerminalManager>) {
        self.terminal_manager = Some(terminal_manager);
    }

    pub fn terminal_manager(&self) -> Option<Arc<TerminalManager>> {
        self.terminal_manager.clone()
    }

    pub fn set_default_cwd(&mut self, cwd: Option<PathBuf>) {
        self.default_cwd = cwd;
        if let Ok(mut state) = self.state.lock() {
            state.session.cwd = self
                .default_cwd
                .as_ref()
                .filter(|path| path.is_dir())
                .map(|path| path.to_string_lossy().into_owned());
        }
    }

    fn emit(&self, event: AgentEvent) {
        if let Some(sink) = &self.sink {
            sink(event);
        }
    }

    fn cwd_string(&self) -> Option<String> {
        self.default_cwd
            .as_ref()
            .filter(|path| path.is_dir())
            .map(|path| path.to_string_lossy().into_owned())
    }

    fn resolve_requested_cwd(&self, requested: Option<String>) -> Option<String> {
        requested
            .filter(|value| !value.trim().is_empty())
            .or_else(|| self.cwd_string())
    }

    fn resolve_provider(provider: Option<String>) -> String {
        let fallback = std::env::var("LUMINA_AGENT_PROVIDER").unwrap_or_default();
        normalize_agent_provider(provider.as_deref().unwrap_or_default(), &fallback)
    }

    fn ensure_client(&mut self) -> Result<Arc<CodexClient>, CoreError> {
        if let Some(client) = &self.client {
            let closed = client.closed.lock().map(|c| *c).unwrap_or(true);
            if !closed {
                return Ok(Arc::clone(client));
            }
        }
        self.client = None;
        let profile = self.current_runtime_profile();
        let (client, binary) = CodexClient::spawn(
            Arc::clone(&self.state),
            self.sink.clone(),
            self.terminal_manager.clone(),
            &profile,
        )?;
        self.codex_binary = Some(binary);
        self.client = Some(Arc::clone(&client));
        self.initialize(&client)?;
        Ok(client)
    }

    fn initialize(&self, client: &CodexClient) -> Result<(), CoreError> {
        client.request(
            "initialize",
            json!({
                "clientInfo": { "name": "lumina_desktop", "title": "Lumina", "version": "0.1.0" },
                "capabilities": {
                    "experimentalApi": true,
                    "requestAttestation": false,
                    "mcpServerOpenaiFormElicitation": false
                }
            }),
        )?;
        client.notify("initialized", json!({}))?;
        Ok(())
    }

    pub fn bootstrap(
        &mut self,
        cwd: Option<String>,
        provider: Option<String>,
    ) -> Result<AgentBootstrap, CoreError> {
        let provider = Self::resolve_provider(provider);
        if provider == "claude" {
            return self.bootstrap_claude(cwd);
        }
        if is_native_cli_provider(&provider) {
            return self.bootstrap_native_cli(cwd, &provider);
        }
        let provider_label = agent_provider_label(&provider).to_string();
        if let Some(path) = self.resolve_requested_cwd(cwd.clone()) {
            let path = PathBuf::from(path);
            if path.is_dir() {
                self.default_cwd = Some(path);
            }
        }
        let client = match self.ensure_client() {
            Ok(client) => client,
            Err(error) => {
                let (default_model, default_effort, models, threads) = self
                    .state
                    .lock()
                    .map(|state| {
                        (
                            state.default_model.clone(),
                            state.default_effort.clone(),
                            state.models.clone(),
                            state.threads.clone(),
                        )
                    })
                    .unwrap_or_else(|_| (String::new(), "high".to_string(), vec![], vec![]));
                return Ok(AgentBootstrap {
                    available: false,
                    error: Some(error.message),
                    codex_binary: self.codex_binary.clone(),
                    provider: provider.clone(),
                    provider_label,
                    default_model,
                    default_effort,
                    models,
                    threads,
                    workspace_root: self.cwd_string(),
                });
            }
        };

        let config_value = client
            .request("config/read", json!({}))
            .ok()
            .unwrap_or(Value::Null);
        let config = config_value.get("config").cloned().unwrap_or(Value::Null);
        let default_model = config
            .get("model")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_default();
        let default_effort = config
            .get("model_reasoning_effort")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| "high".to_string());
        let model_result = client
            .request("model/list", json!({ "limit": 50 }))
            .unwrap_or(Value::Null);
        let models: Vec<AgentModel> = parse_model_list(&model_result);
        let runtime_profile = self.current_runtime_profile();
        let mut selected_model = if runtime_profile.default_model.trim().is_empty() {
            default_model
        } else {
            runtime_profile.default_model.trim().to_string()
        };
        if selected_model.is_empty() {
            selected_model = models
                .iter()
                .find(|model| model.is_default)
                .map(|model| model.id.clone())
                .unwrap_or_default();
        }
        let mut selected_effort = default_effort;
        if let Some(model) = models.iter().find(|model| model.id == selected_model) {
            if !model
                .supported_efforts
                .iter()
                .any(|effort| effort == &selected_effort)
                && !model.default_effort.is_empty()
            {
                selected_effort = model.default_effort.clone();
            }
        }

        let threads = self.load_threads(client.as_ref(), self.cwd_string())?;
        if let Ok(mut state) = self.state.lock() {
            state.models = models.clone();
            state.threads = threads.clone();
            state.default_model = selected_model.clone();
            state.default_effort = selected_effort.clone();
            state.provider_label = provider_label.clone();
        }
        self.emit(AgentEvent::ThreadList {
            threads: threads.clone(),
        });

        Ok(AgentBootstrap {
            available: true,
            error: None,
            codex_binary: self.codex_binary.clone(),
            provider,
            provider_label,
            default_model: selected_model,
            default_effort: selected_effort,
            models,
            threads,
            workspace_root: self.cwd_string(),
        })
    }

    pub fn list_threads(
        &mut self,
        cwd: Option<String>,
        provider: Option<String>,
    ) -> Result<Vec<AgentThread>, CoreError> {
        let provider = Self::resolve_provider(provider);
        if provider == "claude" {
            return self.list_claude_threads(cwd);
        }
        if is_native_cli_provider(&provider) {
            let threads = self
                .state
                .lock()
                .map(|state| {
                    state
                        .threads
                        .iter()
                        .filter(|thread| thread.provider.as_deref() == Some(provider.as_str()))
                        .cloned()
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            self.emit(AgentEvent::ThreadList {
                threads: threads.clone(),
            });
            return Ok(threads);
        }
        let client = self.ensure_client()?;
        let filter = self.resolve_requested_cwd(cwd);
        let threads = self.load_threads(client.as_ref(), filter)?;
        if let Ok(mut state) = self.state.lock() {
            state.threads = threads.clone();
        }
        self.emit(AgentEvent::ThreadList {
            threads: threads.clone(),
        });
        Ok(threads)
    }

    fn load_threads(
        &self,
        client: &CodexClient,
        cwd: Option<String>,
    ) -> Result<Vec<AgentThread>, CoreError> {
        let mut params = json!({
            "limit": 80,
            "sortKey": "updated_at",
            "sortDirection": "desc"
        });
        if let Some(cwd) = cwd {
            params["cwd"] = json!(cwd);
        }
        let result = client.request("thread/list", params)?;
        let parsed: Vec<AgentThread> = result
            .get("data")
            .and_then(Value::as_array)
            .map(|threads| {
                threads
                    .iter()
                    .map(|thread| parse_thread_with_provider(thread, "codex"))
                    .collect()
            })
            .unwrap_or_default();
        Ok(dedupe_threads(parsed))
    }

    pub fn open_thread(&mut self, thread_id: &str) -> Result<AgentSessionSnapshot, CoreError> {
        if let Some(provider) = self.thread_provider(thread_id) {
            if is_native_cli_provider(&provider) {
                return self.open_native_cli_thread(thread_id, &provider);
            }
        }
        let is_claude = self.is_claude_thread(thread_id) || claude_state_file(thread_id).is_some();
        if is_claude {
            return self.open_claude_thread(thread_id);
        }
        let client = self.ensure_client()?;
        let resumed = client.request(
            "thread/resume",
            json!({
                "threadId": thread_id,
                "approvalPolicy": "on-request",
                "approvalsReviewer": "user",
                "sandbox": "workspace-write",
                "excludeTurns": true
            }),
        );
        let (resumed, read_only_fallback) = match resumed {
            Ok(value) => (value, false),
            Err(error) if error.message.to_ascii_lowercase().contains("active writer") => {
                let read = client
                    .request("thread/read", json!({ "threadId": thread_id }))
                    .unwrap_or_else(|_| {
                        json!({
                            "thread": { "id": thread_id, "status": { "type": "notLoaded" } }
                        })
                    });
                (read, true)
            }
            Err(error) => {
                if let Some(cached) = self.state.lock().ok().and_then(|state| {
                    state
                        .threads
                        .iter()
                        .find(|thread| thread.id == thread_id)
                        .cloned()
                }) {
                    let snapshot = AgentSessionSnapshot {
                        thread_id: Some(thread_id.to_string()),
                        thread: Some(cached),
                        items: Vec::new(),
                        active_turn_id: None,
                        pending_approvals: Vec::new(),
                        diff: None,
                        plan: Vec::new(),
                        model: None,
                        reasoning_effort: None,
                        cwd: self.cwd_string(),
                        running: false,
                    };
                    if let Ok(mut state) = self.state.lock() {
                        state.session = snapshot.clone();
                    }
                    self.emit(AgentEvent::Session {
                        session: snapshot.clone(),
                    });
                    return Ok(snapshot);
                }
                return Err(error);
            }
        };
        let thread = resumed.get("thread").map(parse_thread).or_else(|| {
            self.state
                .lock()
                .ok()
                .and_then(|state| state.threads.iter().find(|t| t.id == thread_id).cloned())
        });
        let model = resumed
            .get("model")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .or_else(|| thread.as_ref().and_then(|t| t.model.clone()));
        let effort = resumed
            .get("reasoningEffort")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .or_else(|| thread.as_ref().and_then(|t| t.reasoning_effort.clone()));
        let cwd = thread
            .as_ref()
            .and_then(|t| t.cwd.clone())
            .or_else(|| self.cwd_string());

        // Resume is metadata-only so modern Codex clients do not emit the deprecated
        // full-history warning. Hydrate turns with the supported paginated API; older
        // builds that cannot page still open with the metadata snapshot.
        let turns = match self.load_thread_turns(client.as_ref(), thread_id) {
            Ok(turns) => turns,
            Err(_) => resumed
                .pointer("/thread/turns")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
        };
        let items = parse_thread_turns(thread_id, &turns);
        let mut snapshot = AgentSessionSnapshot {
            thread_id: Some(thread_id.to_string()),
            thread,
            items,
            active_turn_id: None,
            pending_approvals: vec![],
            diff: None,
            plan: vec![],
            model,
            reasoning_effort: effort,
            cwd,
            running: false,
        };
        if let Ok(mut state) = self.state.lock() {
            state.session = snapshot.clone();
            if let Some(thread) = &mut state.session.thread {
                if thread.status == "not_loaded" {
                    thread.status = "idle".to_string();
                }
                if read_only_fallback {
                    thread.status = "needs_you".to_string();
                }
            }
            snapshot = state.session.clone();
        }
        self.emit(AgentEvent::Session {
            session: snapshot.clone(),
        });
        Ok(snapshot)
    }

    fn load_thread_turns(
        &self,
        client: &CodexClient,
        thread_id: &str,
    ) -> Result<Vec<Value>, CoreError> {
        let mut turns = Vec::new();
        let mut cursor: Option<String> = None;
        for _ in 0..20 {
            let mut params = json!({
                "threadId": thread_id,
                "limit": 100,
                "sortDirection": "asc",
                "itemsView": "full"
            });
            if let Some(value) = cursor.take() {
                params["cursor"] = json!(value);
            }
            let result = client.request("thread/turns/list", params)?;
            if let Some(data) = result.get("data").and_then(Value::as_array) {
                turns.extend(data.iter().cloned());
            }
            cursor = result
                .get("nextCursor")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            if cursor.is_none() {
                break;
            }
        }
        Ok(turns)
    }

    pub fn send_message(
        &mut self,
        thread_id: Option<String>,
        text: String,
        cwd: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        provider: Option<String>,
        instructions: Option<String>,
        tool_access: Option<String>,
        approval_policy: Option<String>,
        permission_mode: Option<String>,
    ) -> Result<AgentSessionSnapshot, CoreError> {
        let provider = Self::resolve_provider(provider);
        if provider == "claude" {
            return self.send_claude_message(
                thread_id,
                text,
                cwd,
                model,
                reasoning_effort,
                instructions,
                tool_access,
                approval_policy,
                permission_mode,
            );
        }
        if is_native_cli_provider(&provider) {
            return self.send_native_cli_message(
                thread_id,
                text,
                cwd,
                model,
                reasoning_effort,
                provider,
                instructions,
                permission_mode,
            );
        }
        let provider_label = agent_provider_label(&provider).to_string();
        let normalized_permission = permission_mode
            .as_deref()
            .and_then(canonical_codex_permission);
        let codex_plan = codex_permission_plan(
            normalized_permission,
            tool_access.as_deref(),
            approval_policy.as_deref(),
        );
        let sandbox = codex_plan.sandbox;
        let codex_approval = codex_plan.approval_policy;
        let approvals_reviewer = codex_plan.approvals_reviewer;
        let system_instructions = instructions.unwrap_or_default().trim().to_string();
        let text = text.trim().to_string();
        if text.is_empty() {
            return Err(CoreError::new("emptyMessage", "Message is empty"));
        }
        let client = self.ensure_client()?;
        let cwd = self.resolve_requested_cwd(cwd);
        let (default_model, default_effort) = self
            .state
            .lock()
            .map(|state| (state.default_model.clone(), state.default_effort.clone()))
            .unwrap_or_default();
        let model = model
            .filter(|value| !value.trim().is_empty())
            .or_else(|| (!default_model.is_empty()).then_some(default_model));
        let effort = reasoning_effort
            .filter(|value| !value.trim().is_empty())
            .or_else(|| (!default_effort.is_empty()).then_some(default_effort));

        let thread_id = match thread_id {
            Some(id) if !id.trim().is_empty() => {
                let same_session = self
                    .state
                    .lock()
                    .map(|state| state.session.thread_id.as_deref() == Some(id.as_str()))
                    .unwrap_or(false);
                if !same_session {
                    self.open_thread(&id)?;
                }
                let mut resume_params = json!({
                    "threadId": id,
                    "approvalPolicy": codex_approval,
                    "approvalsReviewer": approvals_reviewer,
                    "sandbox": sandbox,
                    "excludeTurns": true
                });
                if !system_instructions.is_empty() {
                    resume_params["developerInstructions"] = json!(system_instructions.clone());
                }
                let resume_error = client.request("thread/resume", resume_params);
                if let Err(error) = resume_error {
                    if error.message.to_ascii_lowercase().contains("active writer") {
                        return Err(CoreError::new(
                            "threadActiveElsewhere",
                            "This chat is currently open in another Codex client. Close it there before sending a new message.",
                        ));
                    }
                    return Err(error);
                }
                id
            }
            _ => {
                let mut params = json!({
                    "approvalPolicy": codex_approval,
                    "approvalsReviewer": approvals_reviewer,
                    "sandbox": sandbox,
                    "dynamicTools": terminal_dynamic_tools()
                });
                if let Some(cwd) = cwd.clone() {
                    params["cwd"] = json!(cwd);
                }
                if let Some(model) = model.clone() {
                    params["model"] = json!(model);
                }
                if !system_instructions.is_empty() {
                    params["developerInstructions"] = json!(system_instructions.clone());
                }
                let response = client.request("thread/start", params)?;
                let thread_value = response.get("thread").cloned().unwrap_or(Value::Null);
                let thread = parse_thread(&thread_value);
                let id = thread.id.clone();
                if let Ok(mut state) = self.state.lock() {
                    state.session = AgentSessionSnapshot {
                        thread_id: Some(id.clone()),
                        thread: Some(thread.clone()),
                        items: vec![],
                        active_turn_id: None,
                        pending_approvals: vec![],
                        diff: None,
                        plan: vec![],
                        model: model.clone(),
                        reasoning_effort: effort.clone(),
                        cwd: cwd.clone(),
                        running: false,
                    };
                    state.threads.retain(|thread| thread.id != id);
                    state.threads.insert(0, thread);
                }
                if let Ok(state) = self.state.lock() {
                    let snapshot = state.session.clone();
                    let threads = state.threads.clone();
                    drop(state);
                    self.emit(AgentEvent::ThreadList { threads });
                    self.emit(AgentEvent::Session { session: snapshot });
                }
                id
            }
        };
        if let Ok(mut state) = self.state.lock() {
            state.provider_label = provider_label.clone();
            if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                if let Some(thread) = state.session.thread.as_mut() {
                    thread.provider = Some(provider.clone());
                }
            }
            if let Some(thread) = state
                .threads
                .iter_mut()
                .find(|thread| thread.id == thread_id)
            {
                thread.provider = Some(provider.clone());
            }
        }

        let client_user_message_id = format!("lumina-{}", next_local_id());
        let now = now_ms();
        let provisional_id = format!("local-user-{client_user_message_id}");
        let provisional = AgentItem {
            id: provisional_id.clone(),
            thread_id: thread_id.clone(),
            turn_id: None,
            kind: "userMessage".to_string(),
            status: "completed".to_string(),
            title: "You".to_string(),
            text: text.clone(),
            detail: None,
            command: None,
            cwd: cwd.clone(),
            output: None,
            exit_code: None,
            duration_ms: None,
            changes: vec![],
            tool_name: None,
            server_name: None,
            created_at_ms: Some(now),
        };
        if let Ok(mut state) = self.state.lock() {
            if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                upsert_session_item(&mut state.session, provisional);
            }
        }
        self.emit(AgentEvent::ItemUpserted {
            item: AgentItem {
                id: provisional_id,
                thread_id: thread_id.clone(),
                turn_id: None,
                kind: "userMessage".to_string(),
                status: "completed".to_string(),
                title: "You".to_string(),
                text: text.clone(),
                detail: None,
                command: None,
                cwd: cwd.clone(),
                output: None,
                exit_code: None,
                duration_ms: None,
                changes: vec![],
                tool_name: None,
                server_name: None,
                created_at_ms: Some(now),
            },
        });

        let mut params = json!({
            "threadId": thread_id,
            "clientUserMessageId": client_user_message_id,
            "input": [{ "type": "text", "text": text.clone(), "text_elements": [] }]
        });
        if let Some(model) = model.clone() {
            params["model"] = json!(model);
        }
        if let Some(effort) = effort.clone() {
            params["effort"] = json!(effort);
        }
        if let Some(cwd) = cwd.clone() {
            params["cwd"] = json!(cwd);
        }

        let response = client.request("turn/start", params)?;
        let turn_id = response
            .get("turn")
            .and_then(|turn| turn.get("id"))
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let mut snapshot = None;
        if let Ok(mut state) = self.state.lock() {
            if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                state.session.active_turn_id = turn_id.clone();
                state.session.running = true;
                state.session.model = model;
                state.session.reasoning_effort = effort;
                state.session.cwd = cwd;
                if let Some(turn) = response.get("turn") {
                    apply_turn_items(&mut state.session, &thread_id, turn);
                }
                snapshot = Some(state.session.clone());
            }
        }
        if let Some(snapshot) = snapshot {
            self.emit(AgentEvent::Session {
                session: snapshot.clone(),
            });
            if let Some(turn_id) = turn_id {
                self.emit(AgentEvent::TurnStarted { thread_id, turn_id });
            }
            return Ok(snapshot);
        }
        Err(CoreError::new(
            "threadChanged",
            "The active Codex thread changed while starting the turn",
        ))
    }

    pub fn interrupt(&mut self, thread_id: &str, turn_id: &str) -> Result<(), CoreError> {
        if self.interrupt_claude_thread(thread_id) {
            return Ok(());
        }
        let client = self.ensure_client()?;
        client.request(
            "turn/interrupt",
            json!({ "threadId": thread_id, "turnId": turn_id }),
        )?;
        let snapshot = self.state.lock().ok().and_then(|mut state| {
            if state.session.thread_id.as_deref() == Some(thread_id) {
                state.session.running = false;
                state.session.active_turn_id = None;
                Some(state.session.clone())
            } else {
                None
            }
        });
        if let Some(snapshot) = snapshot {
            self.emit(AgentEvent::Session { session: snapshot });
        }
        Ok(())
    }

    pub fn delete_thread(&mut self, thread_id: &str) -> Result<(), CoreError> {
        let provider = self.thread_provider(thread_id);
        if provider.as_deref() == Some("claude") {
            if let Some(path) = claude_state_file(thread_id) {
                let _ = std::fs::remove_file(path);
            }
            if let Ok(mut children) = self.claude_children.lock() {
                if let Some(child) = children.remove(thread_id) {
                    if let Ok(mut process) = child.lock() {
                        let _ = process.kill();
                    }
                }
            }
        } else if provider.as_deref().is_some_and(is_native_cli_provider) {
            if let Ok(mut children) = self.claude_children.lock() {
                if let Some(child) = children.remove(thread_id) {
                    if let Ok(mut process) = child.lock() {
                        let _ = process.kill();
                    }
                }
            }
            if let Ok(mut state) = self.state.lock() {
                state.native_thread_items.remove(thread_id);
            }
        } else {
            let client = self.ensure_client()?;
            client.request("thread/delete", json!({ "threadId": thread_id }))?;
        }
        let (threads, snapshot) = self
            .state
            .lock()
            .map(|mut state| {
                state.threads.retain(|thread| thread.id != thread_id);
                let reset_session = state.session.thread_id.as_deref() == Some(thread_id);
                if reset_session {
                    state.session = AgentSessionSnapshot {
                        thread_id: None,
                        thread: None,
                        items: vec![],
                        active_turn_id: None,
                        pending_approvals: vec![],
                        diff: None,
                        plan: vec![],
                        model: None,
                        reasoning_effort: None,
                        cwd: self.cwd_string(),
                        running: false,
                    };
                }
                (
                    state.threads.clone(),
                    reset_session.then(|| state.session.clone()),
                )
            })
            .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
        if let Some(snapshot) = snapshot {
            self.emit(AgentEvent::Session { session: snapshot });
        }
        self.emit(AgentEvent::ThreadList { threads });
        Ok(())
    }

    fn is_claude_thread(&self, thread_id: &str) -> bool {
        self.thread_provider(thread_id).as_deref() == Some("claude")
    }

    fn thread_provider(&self, thread_id: &str) -> Option<String> {
        self.state.lock().ok().and_then(|state| {
            state
                .threads
                .iter()
                .find(|thread| thread.id == thread_id)
                .and_then(|thread| thread.provider.as_deref())
                .map(|provider| normalize_agent_provider(provider, "codex"))
        })
    }

    fn open_native_cli_thread(
        &mut self,
        thread_id: &str,
        provider: &str,
    ) -> Result<AgentSessionSnapshot, CoreError> {
        let snapshot = {
            let mut state = self
                .state
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
            let thread = state
                .threads
                .iter()
                .find(|thread| thread.id == thread_id)
                .cloned()
                .ok_or_else(|| CoreError::new("threadNotFound", "Chat is no longer in the list"))?;
            let items = state
                .native_thread_items
                .get(thread_id)
                .cloned()
                .unwrap_or_default();
            state.provider_label = agent_provider_label(provider).to_string();
            state.session = AgentSessionSnapshot {
                thread_id: Some(thread_id.to_string()),
                thread: Some(thread.clone()),
                items,
                active_turn_id: None,
                pending_approvals: Vec::new(),
                diff: None,
                plan: Vec::new(),
                model: thread.model.clone(),
                reasoning_effort: thread.reasoning_effort.clone(),
                cwd: thread.cwd.clone(),
                running: false,
            };
            state.session.clone()
        };
        self.emit(AgentEvent::Session {
            session: snapshot.clone(),
        });
        Ok(snapshot)
    }

    pub fn rename_thread(&mut self, thread_id: &str, name: &str) -> Result<AgentThread, CoreError> {
        let provider = self.thread_provider(thread_id);
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(CoreError::new("invalidName", "Chat name cannot be empty"));
        }
        if provider.as_deref() == Some("claude") {
            claude_rename_thread(thread_id, trimmed);
        } else if !provider.as_deref().is_some_and(is_native_cli_provider) {
            let client = self.ensure_client()?;
            client.request(
                "thread/name/set",
                json!({ "threadId": thread_id, "name": trimmed }),
            )?;
        }
        let updated = self
            .state
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
            .map(|thread| {
                thread.title = trimmed.to_string();
                thread.clone()
            })
            .ok_or_else(|| CoreError::new("threadNotFound", "Chat is no longer in the list"))?;
        if let Ok(mut state) = self.state.lock() {
            if state.session.thread_id.as_deref() == Some(thread_id) {
                if let Some(thread) = &mut state.session.thread {
                    thread.title = trimmed.to_string();
                }
                let snapshot = state.session.clone();
                self.emit(AgentEvent::Session { session: snapshot });
            }
        }
        self.emit(AgentEvent::ThreadUpdated {
            thread: updated.clone(),
        });
        Ok(updated)
    }

    pub fn pin_thread(&mut self, thread_id: &str, pinned: bool) -> Result<AgentThread, CoreError> {
        let provider = self.thread_provider(thread_id);
        if provider.as_deref() == Some("claude") {
            claude_pin_thread(thread_id, pinned);
        } else if !provider.as_deref().is_some_and(is_native_cli_provider) {
            let client = self.ensure_client()?;
            let section_id = if pinned {
                self.ensure_pinned_section(client.as_ref())?
            } else {
                String::new()
            };
            let section = if pinned {
                Some(section_id.clone())
            } else {
                None
            };
            client.request(
                "thread/section/move",
                json!({ "threadId": thread_id, "sectionId": section }),
            )?;
        }
        let updated = self
            .state
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?
            .threads
            .iter_mut()
            .find(|thread| thread.id == thread_id)
            .map(|thread| {
                thread.pinned = pinned;
                thread.clone()
            })
            .ok_or_else(|| CoreError::new("threadNotFound", "Chat is no longer in the list"))?;
        self.emit(AgentEvent::ThreadUpdated {
            thread: updated.clone(),
        });
        Ok(updated)
    }

    fn ensure_pinned_section(&mut self, client: &CodexClient) -> Result<String, CoreError> {
        if let Some(section_id) = self
            .state
            .lock()
            .ok()
            .and_then(|state| state.pinned_section.clone())
        {
            return Ok(section_id);
        }
        let list = client.request("threadSection/list", json!({ "limit": 100 }))?;
        let existing = list
            .get("data")
            .and_then(Value::as_array)
            .and_then(|sections| {
                sections.iter().find_map(|section| {
                    let name = section.get("name").and_then(Value::as_str)?;
                    if name.eq_ignore_ascii_case("Pinned") {
                        section
                            .get("id")
                            .and_then(Value::as_str)
                            .map(ToOwned::to_owned)
                    } else {
                        None
                    }
                })
            });
        let section_id = if let Some(id) = existing {
            id
        } else {
            let created = client.request("threadSection/create", json!({ "name": "Pinned" }))?;
            created
                .pointer("/section/id")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
                .ok_or_else(|| {
                    CoreError::new("sectionCreate", "Codex did not return a pinned section")
                })?
        };
        if let Ok(mut state) = self.state.lock() {
            state.pinned_section = Some(section_id.clone());
        }
        Ok(section_id)
    }

    pub fn respond_approval(
        &mut self,
        request_id: &str,
        decision: Option<String>,
        answer: Option<String>,
    ) -> Result<(), CoreError> {
        let pending = self
            .state
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?
            .pending_approvals
            .remove(request_id)
            .ok_or_else(|| {
                CoreError::new("approvalNotFound", "Approval request is no longer pending")
            })?;
        let client = self
            .client
            .as_ref()
            .ok_or_else(|| CoreError::new("codexClosed", "Codex app-server is not running"))?;
        let decision = decision.unwrap_or_else(|| "decline".to_string());
        let result = match pending.kind.as_str() {
            "commandExecution" | "fileChange" => json!({ "decision": decision }),
            "permissions" => {
                if decision == "accept" || decision == "acceptForSession" {
                    let permissions = pending
                        .params
                        .get("permissions")
                        .cloned()
                        .unwrap_or_else(|| json!({}));
                    json!({
                        "permissions": permissions,
                        "scope": if decision == "acceptForSession" { "session" } else { "turn" }
                    })
                } else {
                    json!({ "permissions": {}, "scope": "turn" })
                }
            }
            "userInput" => {
                let question_id = pending
                    .params
                    .pointer("/questions/0/id")
                    .and_then(Value::as_str)
                    .unwrap_or("answer")
                    .to_string();
                let value = answer.unwrap_or_default();
                let mut answers = serde_json::Map::new();
                answers.insert(question_id, json!({ "answers": [value] }));
                json!({ "answers": answers })
            }
            "mcpElicitation" => json!({
                "action": if decision == "accept" { "accept" } else { "cancel" },
                "content": null,
                "_meta": null
            }),
            _ => json!({}),
        };
        client.respond(pending.server_request_id, result)?;
        let snapshot = self.state.lock().ok().and_then(|mut state| {
            state
                .session
                .pending_approvals
                .retain(|approval| approval.request_id != request_id);
            let changed = state.session.thread_id.is_some();
            if changed {
                if let Some(thread) = &mut state.session.thread {
                    if thread.status == "needs_you" {
                        thread.status = "running".to_string();
                    }
                }
                Some(state.session.clone())
            } else {
                None
            }
        });
        if let Some(snapshot) = snapshot {
            self.emit(AgentEvent::Session { session: snapshot });
        }
        self.emit(AgentEvent::ApprovalResolved {
            request_id: request_id.to_string(),
            decision: Some(decision),
        });
        Ok(())
    }

    pub fn bootstrap_claude(&mut self, cwd: Option<String>) -> Result<AgentBootstrap, CoreError> {
        let cwd = self.resolve_requested_cwd(cwd);
        let runtime_profile = self.current_runtime_profile();
        let binary = match resolve_claude_binary_for_profile(&runtime_profile) {
            Ok(binary) => binary,
            Err(error) => {
                let models = claude_models();
                return Ok(AgentBootstrap {
                    available: false,
                    error: Some(error.message),
                    codex_binary: None,
                    provider: "claude".to_string(),
                    provider_label: "Claude Code".to_string(),
                    default_model: models
                        .iter()
                        .find(|model| model.is_default)
                        .map(|model| model.id.clone())
                        .unwrap_or_default(),
                    default_effort: "high".to_string(),
                    models,
                    threads: Vec::new(),
                    workspace_root: cwd,
                });
            }
        };
        self.claude_binary = Some(binary);
        let threads = claude_threads(cwd.as_deref());
        let models = claude_models();
        let default_model = if runtime_profile.default_model.trim().is_empty() {
            models
                .iter()
                .find(|model| model.is_default)
                .map(|model| model.id.clone())
                .unwrap_or_default()
        } else {
            runtime_profile.default_model.trim().to_string()
        };
        if let Ok(mut state) = self.state.lock() {
            state.models = models.clone();
            state.threads = threads.clone();
            state.default_model = default_model.clone();
            state.default_effort = "high".to_string();
            state.provider_label = "Claude Code".to_string();
            state.session.cwd = cwd.clone();
            state.session.model = Some(default_model.clone());
            state.session.reasoning_effort = Some("high".to_string());
        }
        self.emit(AgentEvent::ThreadList {
            threads: threads.clone(),
        });
        Ok(AgentBootstrap {
            available: true,
            error: None,
            codex_binary: None,
            provider: "claude".to_string(),
            provider_label: "Claude Code".to_string(),
            default_model,
            default_effort: "high".to_string(),
            models,
            threads,
            workspace_root: cwd,
        })
    }

    fn bootstrap_native_cli(
        &mut self,
        cwd: Option<String>,
        provider: &str,
    ) -> Result<AgentBootstrap, CoreError> {
        let cwd = self.resolve_requested_cwd(cwd);
        let profile = self.current_runtime_profile();
        let label = agent_provider_label(provider).to_string();
        let models = native_cli_models(provider, &profile);
        let default_effort =
            normalize_agent_effort_for_provider(provider, &profile.reasoning_effort);
        let default_model = if profile.default_model.trim().is_empty() {
            models
                .iter()
                .find(|model| model.is_default)
                .map(|model| model.id.clone())
                .unwrap_or_else(|| "default".to_string())
        } else {
            profile.default_model.trim().to_string()
        };
        let resolution = resolve_native_cli_binary_for_profile(provider, &profile);
        if let Err(error) = resolution {
            return Ok(AgentBootstrap {
                available: false,
                error: Some(error.message),
                codex_binary: None,
                provider: provider.to_string(),
                provider_label: label,
                default_model,
                default_effort,
                models,
                threads: Vec::new(),
                workspace_root: cwd,
            });
        }
        let threads = self
            .state
            .lock()
            .map(|state| {
                state
                    .threads
                    .iter()
                    .filter(|thread| thread.provider.as_deref() == Some(provider))
                    .cloned()
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        if let Ok(mut state) = self.state.lock() {
            state.models = models.clone();
            let mut merged = threads.clone();
            merged.extend(
                state
                    .threads
                    .iter()
                    .filter(|thread| thread.provider.as_deref() != Some(provider))
                    .cloned(),
            );
            state.threads = merged;
            state.default_model = default_model.clone();
            state.default_effort = default_effort.clone();
            state.provider_label = label.clone();
            state.session.cwd = cwd.clone();
            state.session.model = Some(default_model.clone());
            state.session.reasoning_effort = Some(default_effort.clone());
        }
        self.emit(AgentEvent::ThreadList {
            threads: threads.clone(),
        });
        Ok(AgentBootstrap {
            available: true,
            error: None,
            codex_binary: None,
            provider: provider.to_string(),
            provider_label: label,
            default_model,
            default_effort,
            models,
            threads,
            workspace_root: cwd,
        })
    }

    pub fn list_claude_threads(
        &mut self,
        cwd: Option<String>,
    ) -> Result<Vec<AgentThread>, CoreError> {
        let cwd = self.resolve_requested_cwd(cwd);
        let threads = claude_threads(cwd.as_deref());
        if let Ok(mut state) = self.state.lock() {
            state.threads = threads.clone();
            state.provider_label = "Claude Code".to_string();
        }
        self.emit(AgentEvent::ThreadList {
            threads: threads.clone(),
        });
        Ok(threads)
    }

    pub fn open_claude_thread(
        &mut self,
        thread_id: &str,
    ) -> Result<AgentSessionSnapshot, CoreError> {
        let thread = self
            .state
            .lock()
            .ok()
            .and_then(|state| {
                state
                    .threads
                    .iter()
                    .find(|thread| thread.id == thread_id)
                    .cloned()
            })
            .or_else(|| claude_find_thread(thread_id))
            .ok_or_else(|| {
                CoreError::new("threadNotFound", "Claude Code chat is no longer available")
            })?;
        let items = claude_read_items(thread_id).unwrap_or_default();
        let snapshot = AgentSessionSnapshot {
            thread_id: Some(thread_id.to_string()),
            thread: Some(thread.clone()),
            items,
            active_turn_id: None,
            pending_approvals: Vec::new(),
            diff: None,
            plan: Vec::new(),
            model: thread.model.clone(),
            reasoning_effort: thread.reasoning_effort.clone(),
            cwd: thread.cwd.clone(),
            running: false,
        };
        if let Ok(mut state) = self.state.lock() {
            if !state.threads.iter().any(|item| item.id == thread.id) {
                state.threads.insert(0, thread.clone());
            }
            state.provider_label = "Claude Code".to_string();
            state.session = snapshot.clone();
        }
        self.emit(AgentEvent::Session {
            session: snapshot.clone(),
        });
        Ok(snapshot)
    }

    fn activate_claude_thread(
        &mut self,
        thread_id: String,
        cwd: Option<String>,
        model: Option<String>,
        effort: Option<String>,
        title: String,
    ) -> Result<AgentThread, CoreError> {
        let existing = self.state.lock().ok().and_then(|state| {
            state
                .threads
                .iter()
                .find(|thread| thread.id == thread_id)
                .cloned()
        });
        if let Some(thread) = existing {
            let session_matches = self
                .state
                .lock()
                .ok()
                .map(|state| state.session.thread_id.as_deref() == Some(thread_id.as_str()))
                .unwrap_or(false);
            if !session_matches {
                let _ = self.open_claude_thread(&thread_id)?;
            }
            return Ok(thread);
        }
        let now = now_ms();
        let thread = AgentThread {
            id: thread_id.clone(),
            title: truncate_chars(&title, MAX_SIDEBAR_TITLE),
            preview: truncate_chars(&title, MAX_SIDEBAR_TITLE),
            cwd: cwd.clone(),
            model: model.clone(),
            reasoning_effort: effort.clone(),
            provider: Some("claude".to_string()),
            status: "idle".to_string(),
            pinned: false,
            updated_at: now / 1000.0,
            created_at: now / 1000.0,
        };
        let snapshot = AgentSessionSnapshot {
            thread_id: Some(thread_id.clone()),
            thread: Some(thread.clone()),
            items: Vec::new(),
            active_turn_id: None,
            pending_approvals: Vec::new(),
            diff: None,
            plan: Vec::new(),
            model: model.clone(),
            reasoning_effort: effort.clone(),
            cwd: cwd.clone(),
            running: false,
        };
        if let Ok(mut state) = self.state.lock() {
            state.threads.retain(|item| item.id != thread_id);
            state.threads.insert(0, thread.clone());
            state.session = snapshot;
        }
        Ok(thread)
    }

    fn send_native_cli_message(
        &mut self,
        thread_id: Option<String>,
        text: String,
        cwd: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        provider: String,
        instructions: Option<String>,
        permission_mode: Option<String>,
    ) -> Result<AgentSessionSnapshot, CoreError> {
        let text = text.trim().to_string();
        if text.is_empty() {
            return Err(CoreError::new("emptyMessage", "Message is empty"));
        }
        let profile = self.current_runtime_profile();
        let binary = resolve_native_cli_binary_for_profile(&provider, &profile)?;
        let cwd = self.resolve_requested_cwd(cwd).or_else(|| {
            std::env::current_dir()
                .ok()
                .map(|path| path.to_string_lossy().into_owned())
        });
        let thread_id = match thread_id {
            Some(id) if !id.trim().is_empty() => id,
            _ => generate_uuid_v4(),
        };
        let effort = normalize_agent_effort_for_provider(
            &provider,
            reasoning_effort
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(profile.reasoning_effort.as_str()),
        );
        let model = model
            .filter(|value| !value.trim().is_empty())
            .or_else(|| {
                (!profile.default_model.trim().is_empty()).then(|| profile.default_model.clone())
            })
            .and_then(|value| {
                let value = value.trim().to_string();
                if matches!(provider.as_str(), "hermes" | "antigravity") && value == "default" {
                    None
                } else {
                    Some(value)
                }
            });
        let permission_mode = normalize_agent_permission(
            &provider,
            permission_mode
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(profile.permission_mode.as_str()),
        );
        let (history, prompt) = {
            let state = self
                .state
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
            let history = if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                state.session.items.clone()
            } else {
                state
                    .native_thread_items
                    .get(&thread_id)
                    .cloned()
                    .unwrap_or_default()
            };
            let prompt = build_native_cli_prompt(
                &history,
                &text,
                instructions.as_deref().unwrap_or_default(),
            );
            (history, prompt)
        };
        let args = native_cli_arguments(
            &provider,
            &profile,
            &prompt,
            model.as_deref().unwrap_or_default(),
            &permission_mode,
            &effort,
        );
        if self
            .claude_children
            .lock()
            .ok()
            .map(|children| children.contains_key(&thread_id))
            .unwrap_or(false)
        {
            return Err(CoreError::new(
                "nativeAgentBusy",
                format!(
                    "{} is still working on this chat.",
                    agent_provider_label(&provider)
                ),
            ));
        }
        let mut command = command_for_runtime_binary(&binary);
        command
            .args(&args)
            .current_dir(cwd.clone().unwrap_or_else(|| ".".to_string()))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        apply_runtime_environment(&mut command, &profile);
        command.env("LUMINA_AGENT_PROVIDER", &provider);
        command.env("LUMINA_AGENT_PERMISSION_MODE", &permission_mode);
        command.env("LUMINA_AGENT_REASONING_EFFORT", &effort);
        if let Some(model) = model.as_deref() {
            command.env("LUMINA_AGENT_MODEL", model);
        }
        crate::hide_console_window(&mut command);
        let mut child = command.spawn().map_err(|error| {
            CoreError::new(
                "nativeAgentSpawn",
                format!(
                    "Unable to start {} ({binary}): {error}",
                    agent_provider_label(&provider)
                ),
            )
        })?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| CoreError::new("nativeAgentSpawn", "Agent stdout is unavailable"))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| CoreError::new("nativeAgentSpawn", "Agent stderr is unavailable"))?;
        let child = Arc::new(Mutex::new(child));
        if let Ok(mut children) = self.claude_children.lock() {
            children.insert(thread_id.clone(), Arc::clone(&child));
        }

        let now = now_ms();
        let turn_id = format!("native-turn-{}", next_local_id());
        let user_item = AgentItem {
            id: format!("local-user-{}", next_local_id()),
            thread_id: thread_id.clone(),
            turn_id: Some(turn_id.clone()),
            kind: "userMessage".to_string(),
            status: "completed".to_string(),
            title: "You".to_string(),
            text: text.clone(),
            detail: None,
            command: None,
            cwd: cwd.clone(),
            output: None,
            exit_code: None,
            duration_ms: None,
            changes: Vec::new(),
            tool_name: None,
            server_name: None,
            created_at_ms: Some(now),
        };
        let mut items = history;
        items.push(user_item);
        let thread = AgentThread {
            id: thread_id.clone(),
            title: truncate_chars(&text, MAX_SIDEBAR_TITLE),
            preview: truncate_chars(&text, MAX_SIDEBAR_TITLE),
            cwd: cwd.clone(),
            model: model.clone(),
            reasoning_effort: Some(effort.clone()),
            provider: Some(provider.clone()),
            status: "running".to_string(),
            pinned: false,
            updated_at: now / 1000.0,
            created_at: now / 1000.0,
        };
        let snapshot = {
            let mut state = self
                .state
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Agent state is unavailable"))?;
            let next_thread = match state.threads.iter_mut().find(|item| item.id == thread_id) {
                Some(existing) => {
                    existing.status = "running".to_string();
                    existing.updated_at = now / 1000.0;
                    if let Some(model) = &model {
                        existing.model = Some(model.clone());
                    }
                    existing.reasoning_effort = Some(effort.clone());
                    existing.clone()
                }
                None => {
                    state.threads.insert(0, thread);
                    state.threads[0].clone()
                }
            };
            state.provider_label = agent_provider_label(&provider).to_string();
            state.session = AgentSessionSnapshot {
                thread_id: Some(thread_id.clone()),
                thread: Some(next_thread),
                items: items.clone(),
                active_turn_id: Some(turn_id.clone()),
                pending_approvals: Vec::new(),
                diff: None,
                plan: Vec::new(),
                model: model.clone(),
                reasoning_effort: Some(effort.clone()),
                cwd: cwd.clone(),
                running: true,
            };
            state
                .native_thread_items
                .insert(thread_id.clone(), items.clone());
            state.session.clone()
        };
        self.emit(AgentEvent::Session {
            session: snapshot.clone(),
        });

        let state = Arc::clone(&self.state);
        let sink = self.sink.clone();
        let children = Arc::clone(&self.claude_children);
        let interrupted = Arc::clone(&self.claude_interrupted);
        let thread_id_for_thread = thread_id.clone();
        let turn_id_for_thread = turn_id.clone();
        let provider_for_thread = provider.clone();
        let model_for_thread = model.clone();
        let effort_for_thread = effort.clone();
        let cwd_for_thread = cwd.clone();
        let spawn_result = thread::Builder::new()
            .name(format!("lumina-native-{provider}"))
            .spawn(move || {
                run_native_cli_turn(
                    child,
                    stdout,
                    stderr,
                    state,
                    sink,
                    children,
                    interrupted,
                    thread_id_for_thread,
                    turn_id_for_thread,
                    provider_for_thread,
                    model_for_thread,
                    effort_for_thread,
                    cwd_for_thread,
                );
            });
        if let Err(error) = spawn_result {
            if let Ok(mut children) = self.claude_children.lock() {
                children.remove(&thread_id);
            }
            return Err(CoreError::new(
                "nativeAgentThread",
                format!("Unable to start native Agent reader: {error}"),
            ));
        }
        Ok(snapshot)
    }

    pub fn send_claude_message(
        &mut self,
        thread_id: Option<String>,
        text: String,
        cwd: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        instructions: Option<String>,
        tool_access: Option<String>,
        approval_policy: Option<String>,
        permission_mode: Option<String>,
    ) -> Result<AgentSessionSnapshot, CoreError> {
        let text = text.trim().to_string();
        if text.is_empty() {
            return Err(CoreError::new("emptyMessage", "Message is empty"));
        }
        let runtime_profile = self.current_runtime_profile();
        let binary = match self.claude_binary.clone() {
            Some(binary) => binary,
            None => {
                let binary = resolve_claude_binary_for_profile(&runtime_profile)?;
                self.claude_binary = Some(binary.clone());
                binary
            }
        };
        let cwd = self.resolve_requested_cwd(cwd).or_else(|| {
            std::env::current_dir()
                .ok()
                .map(|path| path.to_string_lossy().into_owned())
        });
        let thread_id = match thread_id {
            Some(id) if !id.trim().is_empty() => id,
            _ => generate_uuid_v4(),
        };
        let effort = reasoning_effort
            .filter(|value| !value.trim().is_empty())
            .or_else(|| Some("high".to_string()));
        let model = model.filter(|value| !value.trim().is_empty());
        if self
            .claude_children
            .lock()
            .ok()
            .map(|children| children.contains_key(&thread_id))
            .unwrap_or(false)
        {
            return Err(CoreError::new(
                "claudeBusy",
                "Claude Code is still working on this chat. Stop it before sending another message.",
            ));
        }
        let thread = self.activate_claude_thread(
            thread_id.clone(),
            cwd.clone(),
            model.clone(),
            effort.clone(),
            text.clone(),
        )?;
        let turn_id = format!("claude-turn-{}", next_local_id());
        let now = now_ms();
        let provisional_id = format!("local-user-{}", next_local_id());
        let provisional = AgentItem {
            id: provisional_id.clone(),
            thread_id: thread_id.clone(),
            turn_id: Some(turn_id.clone()),
            kind: "userMessage".to_string(),
            status: "completed".to_string(),
            title: "You".to_string(),
            text: text.clone(),
            detail: None,
            command: None,
            cwd: cwd.clone(),
            output: None,
            exit_code: None,
            duration_ms: None,
            changes: Vec::new(),
            tool_name: None,
            server_name: None,
            created_at_ms: Some(now),
        };
        if let Ok(mut state) = self.state.lock() {
            if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                upsert_session_item(&mut state.session, provisional.clone());
                state.session.running = true;
                state.session.active_turn_id = Some(turn_id.clone());
                state.session.model = model.clone();
                state.session.reasoning_effort = effort.clone();
                state.session.cwd = cwd.clone();
                if let Some(current) = state.session.thread.as_mut() {
                    current.status = "running".to_string();
                    current.updated_at = now / 1000.0;
                }
                if let Some(listed) = state.threads.iter_mut().find(|item| item.id == thread_id) {
                    listed.status = "running".to_string();
                    listed.updated_at = now / 1000.0;
                    if listed.title == "New chat" || listed.title.is_empty() {
                        listed.title = truncate_chars(&text, MAX_SIDEBAR_TITLE);
                    }
                }
            }
        }
        let claude_plan = claude_permission_plan(
            permission_mode.as_deref(),
            tool_access.as_deref(),
            approval_policy.as_deref(),
        );
        let permission_mode = claude_plan.permission_mode;
        let allowed_tools = claude_plan.allowed_tools;
        let mut args: Vec<String> = vec![
            "--print".to_string(),
            "--output-format".to_string(),
            "stream-json".to_string(),
            "--verbose".to_string(),
            "--input-format".to_string(),
            "stream-json".to_string(),
            "--permission-mode".to_string(),
            permission_mode.to_string(),
        ];
        args.push("--allowedTools".to_string());
        args.push(allowed_tools.to_string());
        if let Some(instructions) = instructions.filter(|value| !value.trim().is_empty()) {
            args.push("--append-system-prompt".to_string());
            args.push(instructions);
        }
        let existing_session = claude_state_file(&thread_id).is_some();
        if existing_session {
            args.push("--resume".to_string());
            args.push(thread_id.clone());
        } else {
            args.push("--session-id".to_string());
            args.push(thread_id.clone());
        }
        if let Some(model) = &model {
            if !model.eq_ignore_ascii_case("default") {
                args.push("--model".to_string());
                args.push(model.clone());
            }
        }
        if let Some(effort) = &effort {
            args.push("--effort".to_string());
            args.push(effort.clone());
        }
        args.extend(runtime_profile.arguments.clone());
        let lower = binary.to_ascii_lowercase();
        let mut command = if cfg!(windows) && (lower.ends_with(".cmd") || lower.ends_with(".bat")) {
            let mut cmd = Command::new("cmd");
            cmd.arg("/C").arg(&binary);
            cmd
        } else {
            Command::new(&binary)
        };
        command
            .args(&args)
            .current_dir(cwd.clone().unwrap_or_else(|| ".".to_string()))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        apply_runtime_environment(&mut command, &runtime_profile);
        crate::hide_console_window(&mut command);
        let mut child = command.spawn().map_err(|error| {
            CoreError::new(
                "claudeSpawn",
                format!("Unable to start Claude Code ({binary}): {error}"),
            )
        })?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| CoreError::new("claudeSpawn", "Claude Code stdin is unavailable"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| CoreError::new("claudeSpawn", "Claude Code stdout is unavailable"))?;
        let child = Arc::new(Mutex::new(child));
        if let Ok(mut children) = self.claude_children.lock() {
            children.insert(thread_id.clone(), Arc::clone(&child));
        }
        let payload = json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [{ "type": "text", "text": text }]
            }
        });
        let state = Arc::clone(&self.state);
        let sink = self.sink.clone();
        let children = Arc::clone(&self.claude_children);
        let interrupted = Arc::clone(&self.claude_interrupted);
        let run_thread_id = thread_id.clone();
        let run_turn_id = turn_id.clone();
        let run_model = model.clone();
        let run_effort = effort.clone();
        let run_cwd = cwd.clone();
        let spawn_result = thread::Builder::new()
            .name("lumina-claude-turn".to_string())
            .spawn(move || {
                run_claude_turn(
                    child,
                    stdin,
                    stdout,
                    payload,
                    state,
                    sink,
                    children,
                    interrupted,
                    run_thread_id,
                    run_turn_id,
                    run_model,
                    run_effort,
                    run_cwd,
                );
            });
        if let Err(error) = spawn_result {
            if let Ok(mut children) = self.claude_children.lock() {
                children.remove(&thread_id);
            }
            return Err(CoreError::new(
                "claudeThread",
                format!("Unable to start Claude Code reader: {error}"),
            ));
        }
        let snapshot = self
            .state
            .lock()
            .ok()
            .map(|state| state.session.clone())
            .unwrap_or(AgentSessionSnapshot {
                thread_id: Some(thread_id.clone()),
                thread: Some(thread),
                items: vec![provisional],
                active_turn_id: Some(turn_id.clone()),
                pending_approvals: vec![],
                diff: None,
                plan: vec![],
                model,
                reasoning_effort: effort,
                cwd,
                running: true,
            });
        self.emit(AgentEvent::Session {
            session: snapshot.clone(),
        });
        self.emit(AgentEvent::ItemUpserted {
            item: snapshot
                .items
                .iter()
                .find(|item| item.id == provisional_id)
                .cloned()
                .unwrap_or(AgentItem {
                    id: provisional_id,
                    thread_id: thread_id.clone(),
                    turn_id: Some(turn_id.clone()),
                    kind: "userMessage".to_string(),
                    status: "completed".to_string(),
                    title: "You".to_string(),
                    text,
                    detail: None,
                    command: None,
                    cwd: snapshot.cwd.clone(),
                    output: None,
                    exit_code: None,
                    duration_ms: None,
                    changes: Vec::new(),
                    tool_name: None,
                    server_name: None,
                    created_at_ms: Some(now),
                }),
        });
        self.emit(AgentEvent::TurnStarted { thread_id, turn_id });
        Ok(snapshot)
    }

    pub fn interrupt_claude_thread(&mut self, thread_id: &str) -> bool {
        let child = self
            .claude_children
            .lock()
            .ok()
            .and_then(|children| children.get(thread_id).cloned());
        let Some(child) = child else { return false };
        if let Ok(mut interrupted) = self.claude_interrupted.lock() {
            interrupted.insert(thread_id.to_string());
        }
        if let Ok(mut process) = child.lock() {
            let _ = process.kill();
        }
        true
    }

    pub fn shutdown(&mut self) {
        if let Some(client) = self.client.take() {
            client.close();
        }
        if let Ok(mut children) = self.claude_children.lock() {
            for (_, child) in children.drain() {
                if let Ok(mut process) = child.lock() {
                    let _ = process.kill();
                }
            }
        }
        if let Ok(mut state) = self.state.lock() {
            state.pending_approvals.clear();
        }
    }
}

impl Drop for AgentManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn upsert_session_item(session: &mut AgentSessionSnapshot, item: AgentItem) {
    if item.kind == "userMessage" && !item.id.starts_with("local-user-") {
        if let Some(index) = session.items.iter().position(|existing| {
            existing.id.starts_with("local-user-")
                && existing.kind == "userMessage"
                && existing.text == item.text
        }) {
            session.items[index] = item;
            return;
        }
    }
    if let Some(existing) = session
        .items
        .iter_mut()
        .find(|existing| existing.id == item.id)
    {
        *existing = item;
    } else {
        session.items.push(item);
    }
}

fn apply_turn_items(session: &mut AgentSessionSnapshot, thread_id: &str, turn: &Value) {
    let turn_id = turn.get("id").and_then(Value::as_str);
    if let Some(items) = turn.get("items").and_then(Value::as_array) {
        for raw in items {
            if let Some(mut item) = map_thread_item(thread_id, turn_id, raw) {
                if item.created_at_ms.is_none() {
                    item.created_at_ms = turn
                        .get("startedAt")
                        .and_then(Value::as_i64)
                        .map(|seconds| (seconds * 1000) as f64);
                }
                upsert_session_item(session, item);
            }
        }
    }
}

fn handle_item_delta(
    session: &mut AgentSessionSnapshot,
    params: &Value,
    target: &str,
    events: &mut Vec<AgentEvent>,
) {
    let thread_id = string_field(params, "threadId");
    let turn_id = string_field(params, "turnId");
    let item_id = string_field(params, "itemId");
    let delta = params
        .get("delta")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let (Some(thread_id), Some(item_id)) = (thread_id, item_id) else {
        return;
    };
    if session.thread_id.as_deref() == Some(thread_id.as_str()) {
        if let Some(item) = session.items.iter_mut().find(|item| item.id == item_id) {
            if target == "output" {
                let output = item.output.get_or_insert_with(String::new);
                output.push_str(&delta);
                if output.len() > MAX_TEXT_PREVIEW * 2 {
                    let start = output.len() - MAX_TEXT_PREVIEW * 2;
                    *output = output[start..].to_string();
                }
            } else {
                item.text.push_str(&delta);
                if item.text.len() > MAX_TEXT_PREVIEW * 2 {
                    let start = item.text.len() - MAX_TEXT_PREVIEW * 2;
                    item.text = item.text[start..].to_string();
                }
            }
            item.status = "inProgress".to_string();
        }
    }
    events.push(AgentEvent::ItemDelta {
        thread_id,
        turn_id,
        item_id,
        target: target.to_string(),
        delta,
    });
}

fn terminal_dynamic_tools() -> Value {
    json!([
        {
            "type": "function",
            "name": "terminal_exec",
            "description": "Run a shell command in the LUMINA terminal runtime and return output and exit code. Prefer this over guessing filesystem or build state. The command runs in the workspace by default; keep commands scoped to the user's task.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "command": { "type": "string", "description": "Shell command to execute" },
                    "cwd": { "type": ["string", "null"], "description": "Working directory; defaults to the active workspace" },
                    "timeoutMs": { "type": ["integer", "null"], "description": "Timeout in milliseconds" },
                    "sessionId": { "type": ["string", "null"], "description": "Existing session id, if continuing a session" }
                },
                "required": ["command"]
            }
        },
        {
            "type": "function",
            "name": "terminal_create",
            "description": "Create an interactive LUMINA terminal session owned by the Agent. The user can inspect it in the right-hand Terminal view.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "cwd": { "type": ["string", "null"] },
                    "shell": { "type": ["string", "null"] },
                    "title": { "type": ["string", "null"] },
                    "cols": { "type": ["integer", "null"] },
                    "rows": { "type": ["integer", "null"] }
                }
            }
        },
        {
            "type": "function",
            "name": "terminal_read",
            "description": "Read buffered output from a LUMINA terminal session.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sessionId": { "type": "string" },
                    "afterSeq": { "type": ["integer", "null"] },
                    "maxBytes": { "type": ["integer", "null"] }
                },
                "required": ["sessionId"]
            }
        },
        {
            "type": "function",
            "name": "terminal_write",
            "description": "Write raw input bytes to a LUMINA terminal session. Use only for an Agent-owned session or after explicit user takeover approval.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sessionId": { "type": "string" },
                    "data": { "type": "string" }
                },
                "required": ["sessionId", "data"]
            }
        },
        {
            "type": "function",
            "name": "terminal_resize",
            "description": "Resize a LUMINA terminal session.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sessionId": { "type": "string" },
                    "cols": { "type": "integer" },
                    "rows": { "type": "integer" }
                },
                "required": ["sessionId", "cols", "rows"]
            }
        },
        {
            "type": "function",
            "name": "terminal_list",
            "description": "List LUMINA terminal sessions with owner, cwd, shell, dimensions, and running state.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "type": "function",
            "name": "terminal_kill",
            "description": "Terminate a LUMINA terminal session.",
            "inputSchema": {
                "type": "object",
                "properties": { "sessionId": { "type": "string" } },
                "required": ["sessionId"]
            }
        }
    ])
}

fn claude_models() -> Vec<AgentModel> {
    let efforts = vec![
        "low".to_string(),
        "medium".to_string(),
        "high".to_string(),
        "xhigh".to_string(),
        "max".to_string(),
    ];
    vec![
        AgentModel {
            id: "default".to_string(),
            display_name: "Claude Code default".to_string(),
            is_default: true,
            default_effort: "high".to_string(),
            supported_efforts: efforts.clone(),
        },
        AgentModel {
            id: "sonnet".to_string(),
            display_name: "Claude Sonnet".to_string(),
            is_default: false,
            default_effort: "high".to_string(),
            supported_efforts: efforts.clone(),
        },
        AgentModel {
            id: "opus".to_string(),
            display_name: "Claude Opus".to_string(),
            is_default: false,
            default_effort: "high".to_string(),
            supported_efforts: efforts.clone(),
        },
        AgentModel {
            id: "haiku".to_string(),
            display_name: "Claude Haiku".to_string(),
            is_default: false,
            default_effort: "medium".to_string(),
            supported_efforts: efforts,
        },
    ]
}

fn resolve_native_cli_binary_for_profile(
    provider: &str,
    profile: &AgentProviderProfile,
) -> Result<String, CoreError> {
    if !profile.enabled {
        return Err(CoreError::new(
            "agentDisabled",
            format!(
                "{} is disabled in Settings → Agents",
                agent_provider_label(provider)
            ),
        ));
    }
    if !profile.executable.trim().is_empty() {
        return resolve_command_override(&profile.executable);
    }
    let commands = native_cli_default_commands(provider);
    let mut errors = Vec::new();
    for command in commands {
        match resolve_command_override(command) {
            Ok(path) => return Ok(path),
            Err(error) => errors.push(error.message),
        }
    }
    Err(CoreError::new(
        "nativeAgentNotFound",
        format!(
            "{} CLI was not found ({}). Set its executable in Settings → Agents.",
            agent_provider_label(provider),
            commands.join(" / ")
        ),
    ))
}

fn native_effort_slice(provider: &str, ceiling: &str) -> Vec<String> {
    let modes = agent_effort_modes(provider);
    let end = modes
        .iter()
        .position(|mode| *mode == ceiling)
        .map(|index| index + 1)
        .unwrap_or(modes.len());
    modes[..end]
        .iter()
        .map(|mode| (*mode).to_string())
        .collect()
}

fn native_model(
    id: &str,
    display_name: &str,
    is_default: bool,
    requested_effort: &str,
    efforts: Vec<String>,
) -> AgentModel {
    let default_effort = if efforts.iter().any(|effort| effort == requested_effort) {
        requested_effort.to_string()
    } else {
        efforts
            .last()
            .cloned()
            .unwrap_or_else(|| agent_default_effort("codex").to_string())
    };
    AgentModel {
        id: id.to_string(),
        display_name: display_name.to_string(),
        is_default,
        default_effort,
        supported_efforts: efforts,
    }
}

fn probe_native_cli_output(
    binary: &str,
    profile: &AgentProviderProfile,
    args: &[&str],
) -> Option<String> {
    let mut command = command_for_runtime_binary(binary);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_runtime_environment(&mut command, profile);
    crate::hide_console_window(&mut command);
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(60)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let output = child.wait_with_output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = if output.stdout.is_empty() {
        String::from_utf8_lossy(&output.stderr).into_owned()
    } else {
        String::from_utf8_lossy(&output.stdout).into_owned()
    };
    (!text.trim().is_empty()).then_some(text)
}

fn native_model_label(id: &str) -> String {
    if let Some(rest) = id.strip_prefix("grok-") {
        return format!("Grok {rest}");
    }
    id.to_string()
}

fn parse_grok_models(output: &str, default_effort: &str) -> Vec<AgentModel> {
    let mut models = Vec::new();
    let mut in_models = false;
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line == "Available models:" {
            in_models = true;
            continue;
        }
        if !in_models {
            continue;
        }
        if line.is_empty() && !models.is_empty() {
            break;
        }
        let Some(body) = line
            .strip_prefix('*')
            .or_else(|| line.strip_prefix('-'))
            .map(str::trim)
        else {
            continue;
        };
        let Some(id) = body.split_whitespace().next() else {
            continue;
        };
        if models.iter().any(|model: &AgentModel| model.id == id) {
            continue;
        }
        let ceiling = if id == "grok-4.5" { "high" } else { "xhigh" };
        let is_default = body.contains("(default)");
        models.push(native_model(
            id,
            &native_model_label(id),
            is_default,
            default_effort,
            native_effort_slice("grokbuild", ceiling),
        ));
    }
    if !models.is_empty() && !models.iter().any(|model| model.is_default) {
        models[0].is_default = true;
    }
    models
}

fn parse_antigravity_models(output: &str, default_effort: &str) -> Vec<AgentModel> {
    let efforts = native_effort_slice("antigravity", "high");
    let mut models = Vec::new();
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let (id, label) = if let Some((id, label)) = line.split_once('\t') {
            let id = id.trim();
            let label = label.trim();
            (id, if label.is_empty() { id } else { label })
        } else if line.ends_with(" (low)")
            || line.ends_with(" (medium)")
            || line.ends_with(" (high)")
            || line.ends_with(" (thinking)")
        {
            (line, line)
        } else {
            continue;
        };
        if id.is_empty()
            || id.eq_ignore_ascii_case("id")
            || id.eq_ignore_ascii_case("model")
            || id.chars().any(char::is_whitespace)
            || models.iter().any(|model: &AgentModel| model.id == id)
        {
            continue;
        }
        models.push(native_model(
            id,
            label,
            id == "default",
            default_effort,
            efforts.clone(),
        ));
        if models.len() >= 64 {
            break;
        }
    }
    if !models.is_empty() && !models.iter().any(|model| model.is_default) {
        models[0].is_default = true;
    }
    models
}

fn native_cli_models(provider: &str, profile: &AgentProviderProfile) -> Vec<AgentModel> {
    let provider = normalize_agent_provider(provider, "codex");
    let requested_effort =
        normalize_agent_effort_for_provider(&provider, &profile.reasoning_effort);
    let mut models = match provider.as_str() {
        "workbuddy" => {
            let efforts = native_effort_slice("workbuddy", "max");
            [
                ("default-model", "Default", true),
                ("fast-model", "Fast", false),
                ("balanced-model", "Balanced", false),
                ("primary-model", "Primary", false),
                ("deep-model", "Deep", false),
            ]
            .into_iter()
            .map(|(id, label, is_default)| {
                native_model(id, label, is_default, &requested_effort, efforts.clone())
            })
            .collect::<Vec<_>>()
        }
        "grokbuild" => {
            let seeded = vec![
                native_model(
                    "grok-4.7",
                    "Grok 4.7",
                    true,
                    &requested_effort,
                    native_effort_slice("grokbuild", "xhigh"),
                ),
                native_model(
                    "grok-4.6",
                    "Grok 4.6",
                    false,
                    &requested_effort,
                    native_effort_slice("grokbuild", "xhigh"),
                ),
                native_model(
                    "grok-4.5",
                    "Grok 4.5",
                    false,
                    &requested_effort,
                    native_effort_slice("grokbuild", "high"),
                ),
            ];
            resolve_native_cli_binary_for_profile(&provider, profile)
                .ok()
                .and_then(|binary| probe_native_cli_output(&binary, profile, &["models"]))
                .map(|output| parse_grok_models(&output, &requested_effort))
                .filter(|models| !models.is_empty())
                .unwrap_or(seeded)
        }
        "antigravity" => {
            let fallback = vec![native_model(
                "default",
                "Config default",
                true,
                &requested_effort,
                native_effort_slice("antigravity", "high"),
            )];
            resolve_native_cli_binary_for_profile(&provider, profile)
                .ok()
                .and_then(|binary| probe_native_cli_output(&binary, profile, &["models"]))
                .map(|output| parse_antigravity_models(&output, &requested_effort))
                .filter(|models| !models.is_empty())
                .unwrap_or(fallback)
        }
        _ => vec![native_model(
            "default",
            "Provider default",
            true,
            &requested_effort,
            native_effort_slice(&provider, ""),
        )],
    };
    let configured = profile.default_model.trim();
    if !configured.is_empty() {
        if let Some(index) = models.iter().position(|model| model.id == configured) {
            for (model_index, model) in models.iter_mut().enumerate() {
                model.is_default = model_index == index;
            }
        } else {
            for model in &mut models {
                model.is_default = false;
            }
            models.insert(
                0,
                native_model(
                    configured,
                    configured,
                    true,
                    &requested_effort,
                    native_effort_slice(&provider, ""),
                ),
            );
        }
    }
    models
}

fn native_cli_prompt_arguments(provider: &str, prompt: &str) -> Vec<String> {
    match normalize_agent_provider(provider, "codex").as_str() {
        "hermes" => vec!["-p".to_string(), prompt.to_string()],
        "workbuddy" => vec!["-p".to_string(), prompt.to_string()],
        "antigravity" => vec!["-p".to_string(), prompt.to_string()],
        "grokbuild" => vec!["-p".to_string(), prompt.to_string()],
        _ => vec!["-p".to_string(), prompt.to_string()],
    }
}

fn expand_native_cli_argument(
    argument: &str,
    prompt: &str,
    model: &str,
    permission: &str,
    effort: &str,
) -> String {
    argument
        .replace("{prompt}", prompt)
        .replace("{model}", model)
        .replace("{permission}", permission)
        .replace("{effort}", effort)
}

pub(crate) fn native_cli_arguments(
    provider: &str,
    profile: &AgentProviderProfile,
    prompt: &str,
    model: &str,
    permission: &str,
    effort: &str,
) -> Vec<String> {
    let configured_prompt = profile
        .arguments
        .iter()
        .any(|argument| argument.contains("{prompt}"));
    let mut args = profile
        .arguments
        .iter()
        .map(|argument| expand_native_cli_argument(argument, prompt, model, permission, effort))
        .collect::<Vec<_>>();
    if !configured_prompt {
        args.extend(native_cli_prompt_arguments(provider, prompt));
    }
    args
}

fn tail_chars(text: &str, max_chars: usize) -> String {
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_string();
    }
    text.chars().skip(count - max_chars).collect()
}

fn build_native_cli_prompt(history: &[AgentItem], text: &str, instructions: &str) -> String {
    let mut parts = Vec::new();
    if !instructions.trim().is_empty() {
        parts.push(instructions.trim().to_string());
    }
    let conversation = history
        .iter()
        .filter(|item| matches!(item.kind.as_str(), "userMessage" | "assistantMessage"))
        .filter(|item| !item.text.trim().is_empty())
        .rev()
        .take(18)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|item| {
            let role = if item.kind == "userMessage" {
                "User"
            } else {
                "Assistant"
            };
            format!("[{role}]\n{}", truncate_chars(&item.text, 4000))
        })
        .collect::<Vec<_>>();
    if !conversation.is_empty() {
        parts.push(format!(
            "Continue this conversation. Stay in the workspace and build on the prior turns.\n\n{}",
            conversation.join("\n\n")
        ));
    }
    parts.push(format!("[Current user message]\n{text}"));
    tail_chars(&parts.join("\n\n"), 24_000)
}

fn strip_terminal_control_sequences(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(character) = chars.next() {
        if character != '\u{1b}' {
            if character != '\r' {
                output.push(character);
            }
            continue;
        }
        match chars.next() {
            Some('[') => {
                for next in chars.by_ref() {
                    if ('@'..='~').contains(&next) {
                        break;
                    }
                }
            }
            Some(']') => {
                let mut escaped = false;
                for next in chars.by_ref() {
                    if next == '\u{7}' || (escaped && next == '\\') {
                        break;
                    }
                    escaped = next == '\u{1b}';
                }
            }
            Some(_) | None => {}
        }
    }
    output.trim().to_string()
}

fn runtime_profile_signature(profile: &AgentProviderProfile) -> String {
    serde_json::to_string(profile).unwrap_or_default()
}

fn model_catalog_signature(profile: &AgentProviderProfile) -> String {
    serde_json::to_string(&(
        profile.executable.as_str(),
        profile.arguments.as_slice(),
        profile.environment.as_slice(),
        profile.config_dir.as_str(),
    ))
    .unwrap_or_default()
}

fn parse_model_list(model_result: &Value) -> Vec<AgentModel> {
    model_result
        .get("data")
        .and_then(Value::as_array)
        .map(|models| models.iter().filter_map(parse_model).collect())
        .unwrap_or_default()
}

fn apply_runtime_environment(command: &mut Command, profile: &AgentProviderProfile) {
    for variable in &profile.environment {
        let key = variable.key.trim();
        if is_valid_environment_key(key) {
            command.env(key, &variable.value);
        }
    }
    let config_dir = expand_user_path(profile.config_dir.trim());
    if !config_dir.is_empty() {
        let key = match normalize_agent_provider(&profile.provider, "codex").as_str() {
            "claude" => "CLAUDE_CONFIG_DIR",
            "hermes" => "HERMES_HOME",
            "workbuddy" => "CODEBUDDY_HOME",
            "antigravity" => "ANTIGRAVITY_HOME",
            "grokbuild" => "GROK_HOME",
            _ => "CODEX_HOME",
        };
        command.env(key, config_dir);
    }
}

fn expand_user_path(value: &str) -> String {
    if value == "~" {
        return std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .unwrap_or_else(|_| value.to_string());
    }
    if let Some(rest) = value
        .strip_prefix("~/")
        .or_else(|| value.strip_prefix("~\\"))
    {
        if let Some(home) = std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .ok()
        {
            return PathBuf::from(home)
                .join(rest)
                .to_string_lossy()
                .into_owned();
        }
    }
    value.to_string()
}

fn is_valid_environment_key(key: &str) -> bool {
    let mut chars = key.chars();
    chars
        .next()
        .is_some_and(|first| first == '_' || first.is_ascii_alphabetic())
        && chars.all(|character| character == '_' || character.is_ascii_alphanumeric())
}

fn resolve_command_override(command: &str) -> Result<String, CoreError> {
    let expanded = expand_user_path(command.trim());
    let command = expanded.as_str();
    if command.is_empty() {
        return Err(CoreError::new(
            "commandMissing",
            "Set an executable path first.",
        ));
    }
    let path = Path::new(command);
    if path.is_file() {
        return Ok(path.to_string_lossy().into_owned());
    }
    if command.contains('/') || command.contains('\\') {
        return Err(CoreError::new(
            "commandNotFound",
            format!("Executable was not found: {command}"),
        ));
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for directory in std::env::split_paths(&path_var) {
            let candidate = directory.join(command);
            if candidate.is_file() {
                return Ok(candidate.to_string_lossy().into_owned());
            }
            if cfg!(windows) && !command.to_ascii_lowercase().contains('.') {
                for extension in ["exe", "cmd", "bat", "com"] {
                    let candidate = directory.join(format!("{command}.{extension}"));
                    if candidate.is_file() {
                        return Ok(candidate.to_string_lossy().into_owned());
                    }
                }
            }
        }
    }
    Err(CoreError::new(
        "commandNotFound",
        format!("Executable was not found on PATH: {command}"),
    ))
}

fn resolve_codex_binary_for_profile(profile: &AgentProviderProfile) -> Result<String, CoreError> {
    if !profile.enabled {
        return Err(CoreError::new(
            "agentDisabled",
            format!(
                "{} is disabled in Settings → Agents",
                agent_provider_label(&profile.provider)
            ),
        ));
    }
    if profile.executable.trim().is_empty() {
        resolve_codex_binary()
    } else {
        resolve_command_override(&profile.executable)
    }
}

fn resolve_claude_binary_for_profile(profile: &AgentProviderProfile) -> Result<String, CoreError> {
    if !profile.enabled {
        return Err(CoreError::new(
            "agentDisabled",
            "Claude Code is disabled in Settings → Agents",
        ));
    }
    if profile.executable.trim().is_empty() {
        resolve_claude_binary()
    } else {
        resolve_command_override(&profile.executable)
    }
}

fn command_for_runtime_binary(binary: &str) -> Command {
    let lower = binary.to_ascii_lowercase();
    if cfg!(windows) && (lower.ends_with(".cmd") || lower.ends_with(".bat")) {
        let mut command = Command::new("cmd");
        command.arg("/C").arg(binary);
        command
    } else {
        Command::new(binary)
    }
}

fn probe_runtime_version(binary: &str, profile: &AgentProviderProfile) -> Option<String> {
    let mut command = command_for_runtime_binary(binary);
    command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_runtime_environment(&mut command, profile);
    crate::hide_console_window(&mut command);
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(60)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let output = child.wait_with_output().ok()?;
    let text = if output.stdout.is_empty() {
        String::from_utf8_lossy(&output.stderr)
    } else {
        String::from_utf8_lossy(&output.stdout)
    };
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| truncate_chars(line, 120))
}

pub fn detect_agent_runtime(
    provider: &str,
    profile: &AgentProviderProfile,
) -> AgentRuntimeDetection {
    let provider = normalize_agent_provider(provider, "codex");
    let configured = profile.executable.trim();
    let fallback = match provider.as_str() {
        "claude" => "claude",
        "hermes" => native_cli_default_commands("hermes")
            .first()
            .copied()
            .unwrap_or("hermes"),
        "workbuddy" => native_cli_default_commands("workbuddy")
            .first()
            .copied()
            .unwrap_or("workbuddy"),
        "antigravity" => native_cli_default_commands("antigravity")
            .first()
            .copied()
            .unwrap_or("antigravity"),
        "grokbuild" => native_cli_default_commands("grokbuild")
            .first()
            .copied()
            .unwrap_or("grokbuild"),
        _ => "codex",
    };
    let configured_command = if configured.is_empty() {
        fallback.to_string()
    } else {
        configured.to_string()
    };
    if !profile.enabled {
        return AgentRuntimeDetection {
            provider: provider.clone(),
            label: agent_provider_label(&provider).to_string(),
            configured_command,
            resolved_path: None,
            available: false,
            version: None,
            source: "disabled".to_string(),
            error: Some("Disabled in Settings → Agents".to_string()),
        };
    }
    let resolved = if provider == "claude" {
        resolve_claude_binary_for_profile(profile)
    } else if is_native_cli_provider(&provider) {
        resolve_native_cli_binary_for_profile(&provider, profile)
    } else {
        resolve_codex_binary_for_profile(profile)
    };
    match resolved {
        Ok(path) => AgentRuntimeDetection {
            provider: provider.clone(),
            label: agent_provider_label(&provider).to_string(),
            configured_command,
            resolved_path: Some(path.clone()),
            available: true,
            version: probe_runtime_version(&path, profile),
            source: if configured.is_empty() {
                "automatic".to_string()
            } else {
                "override".to_string()
            },
            error: None,
        },
        Err(error) => AgentRuntimeDetection {
            provider: provider.clone(),
            label: agent_provider_label(&provider).to_string(),
            configured_command,
            resolved_path: None,
            available: false,
            version: None,
            source: "missing".to_string(),
            error: Some(error.message),
        },
    }
}

fn resolve_claude_binary() -> Result<String, CoreError> {
    if let Ok(path) = std::env::var("LUMINA_CLAUDE_BIN") {
        if Path::new(&path).exists() {
            return Ok(path);
        }
    }
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            let names: &[&str] = if cfg!(windows) {
                &["claude.exe", "claude.cmd", "claude.bat"]
            } else {
                &["claude", "claude.exe", "claude.cmd", "claude.bat"]
            };
            for name in names {
                let candidate = dir.join(name);
                if candidate.exists() {
                    return Ok(candidate.to_string_lossy().into_owned());
                }
            }
        }
    }
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .ok()
        .map(PathBuf::from);
    if let Some(home) = home {
        let mut candidates = vec![
            home.join(".local").join("bin").join("claude.exe"),
            home.join(".local").join("bin").join("claude.cmd"),
            home.join(".codemoss")
                .join("dependencies")
                .join("claude-sdk")
                .join("node_modules")
                .join("@anthropic-ai")
                .join("claude-agent-sdk-win32-x64")
                .join("claude.exe"),
        ];
        let cursor = home.join(".cursor").join("extensions");
        if let Ok(entries) = std::fs::read_dir(&cursor) {
            let mut extensions: Vec<PathBuf> = entries
                .flatten()
                .map(|entry| entry.path())
                .filter(|path| {
                    path.file_name()
                        .and_then(|name| name.to_str())
                        .map(|name| name.starts_with("anthropic.claude-code-"))
                        .unwrap_or(false)
                })
                .collect();
            extensions.sort();
            for extension in extensions.into_iter().rev() {
                candidates.push(
                    extension
                        .join("resources")
                        .join("native-binary")
                        .join("claude.exe"),
                );
            }
        }
        for candidate in candidates {
            if candidate.exists() {
                return Ok(candidate.to_string_lossy().into_owned());
            }
        }
    }
    Err(CoreError::new(
        "claudeNotFound",
        "Claude Code CLI was not found. Install Claude Code or set LUMINA_CLAUDE_BIN.",
    ))
}

fn claude_home() -> Option<PathBuf> {
    std::env::var("CLAUDE_CONFIG_DIR")
        .ok()
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var("USERPROFILE")
                .or_else(|_| std::env::var("HOME"))
                .ok()
                .map(|home| PathBuf::from(home).join(".claude"))
        })
}

fn claude_project_dirs() -> Vec<PathBuf> {
    let Some(root) = claude_home().map(|home| home.join("projects")) else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect()
}

fn claude_state_file(thread_id: &str) -> Option<PathBuf> {
    if thread_id.is_empty()
        || thread_id.contains('/')
        || thread_id.contains('\\')
        || thread_id.contains("..")
    {
        return None;
    }
    for directory in claude_project_dirs() {
        let candidate = directory.join(format!("{thread_id}.jsonl"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn normalize_path(value: &str) -> String {
    value
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

fn claude_threads(cwd: Option<&str>) -> Vec<AgentThread> {
    let filter = cwd.map(normalize_path);
    let mut threads = Vec::new();
    for directory in claude_project_dirs() {
        let Ok(entries) = std::fs::read_dir(&directory) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|value| value.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(thread) = claude_thread_from_file(&path) else {
                continue;
            };
            if let Some(filter) = &filter {
                let matches = thread
                    .cwd
                    .as_deref()
                    .map(|cwd| normalize_path(cwd) == *filter)
                    .unwrap_or(false);
                if !matches {
                    continue;
                }
            }
            threads.push(thread);
        }
    }
    threads.sort_by(|left, right| {
        right
            .updated_at
            .partial_cmp(&left.updated_at)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    dedupe_threads(threads)
}

fn claude_thread_from_file(path: &Path) -> Option<AgentThread> {
    let id = path.file_stem()?.to_string_lossy().into_owned();
    if id.is_empty() {
        return None;
    }
    let content = std::fs::read_to_string(path).ok()?;
    let mut title = String::new();
    let mut preview = String::new();
    let mut cwd: Option<String> = None;
    let mut model: Option<String> = None;
    let mut pinned = false;
    let mut updated_ms = 0.0_f64;
    let mut created_ms: Option<f64> = None;
    for line in content.lines() {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if cwd.is_none() {
            cwd = value
                .get("cwd")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
        }
        if let Some(value) = value.get("luminaPinned").and_then(Value::as_bool) {
            pinned = value;
        }
        if value.get("luminaTitle").and_then(Value::as_str).is_some() {
            if let Some(custom) = value.get("luminaTitle").and_then(Value::as_str) {
                title = custom.to_string();
            }
        }
        let message_type = value
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if message_type != "user" && message_type != "assistant" {
            continue;
        }
        let timestamp = value
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(parse_rfc3339_ms);
        if let Some(timestamp) = timestamp {
            created_ms = Some(created_ms.map_or(timestamp, |current| current.min(timestamp)));
            updated_ms = updated_ms.max(timestamp);
        }
        if model.is_none() {
            model = value
                .pointer("/message/model")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
        }
        if let Some(message) = value.get("message") {
            let text = claude_message_text(message);
            if message_type == "user" && !text.trim().is_empty() {
                if preview.is_empty() {
                    preview = truncate_chars(text.trim(), MAX_SIDEBAR_TITLE);
                }
                if title.is_empty() {
                    title = truncate_chars(text.trim(), MAX_SIDEBAR_TITLE);
                }
            }
            if message_type == "assistant" && !text.trim().is_empty() {
                preview = truncate_chars(text.trim(), MAX_SIDEBAR_TITLE);
            }
        }
    }
    if title.is_empty() {
        title = "New chat".to_string();
    }
    let fallback_ms = path
        .metadata()
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as f64)
        .unwrap_or_default();
    if updated_ms == 0.0 {
        updated_ms = fallback_ms;
    }
    Some(AgentThread {
        id,
        title,
        preview,
        cwd,
        model,
        reasoning_effort: Some("high".to_string()),
        provider: Some("claude".to_string()),
        status: "idle".to_string(),
        pinned,
        updated_at: updated_ms / 1000.0,
        created_at: created_ms.unwrap_or(updated_ms) / 1000.0,
    })
}

fn claude_find_thread(thread_id: &str) -> Option<AgentThread> {
    claude_state_file(thread_id).and_then(|path| claude_thread_from_file(&path))
}

fn claude_message_text(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|part| {
                if part.get("type").and_then(Value::as_str) != Some("text") {
                    return None;
                }
                part.get("text")
                    .and_then(Value::as_str)
                    .filter(|text| !text.trim().is_empty())
                    .map(ToOwned::to_owned)
            })
            .collect::<Vec<_>>()
            .join("\n\n"),
        _ => String::new(),
    }
}

fn claude_tool_result_item_text(value: &Value) -> String {
    if let Some(text) = value.as_str() {
        return text.to_string();
    }
    if let Some(text) = value.get("text").and_then(Value::as_str) {
        return text.to_string();
    }
    if value.get("type").and_then(Value::as_str) == Some("image") {
        return "[image]".to_string();
    }
    compact_json(value)
}

fn claude_tool_result_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Array(items) => items
            .iter()
            .map(claude_tool_result_item_text)
            .filter(|text| !text.trim().is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Object(_) => claude_tool_result_item_text(value),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn claude_tool_input_text(input: &Value) -> String {
    if input.is_null() {
        return String::new();
    }
    let text = serde_json::to_string_pretty(input).unwrap_or_else(|_| compact_json(input));
    truncate_chars(&text, MAX_TEXT_PREVIEW)
}

fn claude_tool_title(tool_name: &str, input: &Value) -> String {
    for key in [
        "description",
        "file_path",
        "notebook_path",
        "path",
        "pattern",
        "query",
        "url",
        "prompt",
    ] {
        if let Some(value) = input
            .get(key)
            .and_then(Value::as_str)
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
        {
            return truncate_chars(value, 120);
        }
    }
    if tool_name.eq_ignore_ascii_case("bash") {
        "Run command".to_string()
    } else {
        tool_name.to_string()
    }
}

fn claude_item(
    id: String,
    thread_id: &str,
    turn_id: Option<&str>,
    kind: &str,
    status: &str,
    title: &str,
    text: String,
    cwd: Option<String>,
    created_at_ms: Option<f64>,
) -> AgentItem {
    AgentItem {
        id,
        thread_id: thread_id.to_string(),
        turn_id: turn_id.map(ToOwned::to_owned),
        kind: kind.to_string(),
        status: status.to_string(),
        title: title.to_string(),
        text,
        detail: None,
        command: None,
        cwd,
        output: None,
        exit_code: None,
        duration_ms: None,
        changes: Vec::new(),
        tool_name: None,
        server_name: None,
        created_at_ms,
    }
}

struct ClaudeItemBuilder {
    thread_id: String,
    turn_id: Option<String>,
    cwd: Option<String>,
    include_user_text: bool,
    seq: u64,
    items: Vec<AgentItem>,
    item_index: HashMap<String, usize>,
    tool_index: HashMap<String, usize>,
}

impl ClaudeItemBuilder {
    fn new(
        thread_id: String,
        turn_id: Option<String>,
        cwd: Option<String>,
        include_user_text: bool,
    ) -> Self {
        Self {
            thread_id,
            turn_id,
            cwd,
            include_user_text,
            seq: 0,
            items: Vec::new(),
            item_index: HashMap::new(),
            tool_index: HashMap::new(),
        }
    }

    fn next_seq(&mut self) -> u64 {
        self.seq += 1;
        self.seq
    }

    fn upsert(&mut self, item: AgentItem) -> (AgentItem, usize) {
        if let Some(index) = self.item_index.get(&item.id).copied() {
            self.items[index] = item.clone();
            return (item, index);
        }
        let index = self.items.len();
        self.item_index.insert(item.id.clone(), index);
        self.items.push(item.clone());
        (item, index)
    }

    fn make_text_item(
        &self,
        event_type: &str,
        text: String,
        id: String,
        cwd: Option<String>,
        created_at_ms: Option<f64>,
    ) -> AgentItem {
        if event_type == "user" {
            claude_item(
                id,
                &self.thread_id,
                self.turn_id.as_deref(),
                "userMessage",
                "completed",
                "You",
                text,
                cwd,
                created_at_ms,
            )
        } else {
            claude_item(
                id,
                &self.thread_id,
                self.turn_id.as_deref(),
                "assistantMessage",
                "completed",
                "Claude Code",
                text,
                cwd,
                created_at_ms,
            )
        }
    }

    fn flush_text(
        &mut self,
        event_type: &str,
        text_parts: &mut Vec<String>,
        start_part: usize,
        base_id: &str,
        cwd: &Option<String>,
        created_at_ms: Option<f64>,
        changed: &mut Vec<AgentItem>,
    ) {
        if text_parts.is_empty() {
            return;
        }
        let text = text_parts.join("\n\n");
        text_parts.clear();
        if text.trim().is_empty() {
            return;
        }
        let seq = self.next_seq();
        let id = format!("{base_id}:{event_type}:text:{start_part}:{seq}");
        let item = self.make_text_item(event_type, text, id, cwd.clone(), created_at_ms);
        changed.push(self.upsert(item).0);
    }

    fn ingest_event(&mut self, value: &Value) -> Vec<AgentItem> {
        let event_type = value
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if event_type != "user" && event_type != "assistant" {
            return Vec::new();
        }
        if value.get("isSidechain").and_then(Value::as_bool) == Some(true) {
            return Vec::new();
        }
        let Some(message) = value.get("message") else {
            return Vec::new();
        };
        let created_at_ms = value
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(parse_rfc3339_ms)
            .or_else(|| {
                value
                    .get("sentAtMs")
                    .and_then(Value::as_i64)
                    .map(|value| value as f64)
            });
        let event_cwd = value
            .get("cwd")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .or_else(|| self.cwd.clone());
        let base_id = value
            .get("uuid")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .or_else(|| {
                message
                    .get("id")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .unwrap_or_else(|| format!("claude-{}", self.thread_id));
        let mut changed = Vec::new();
        match message.get("content") {
            Some(Value::String(text)) => {
                if (event_type == "assistant" || self.include_user_text) && !text.trim().is_empty()
                {
                    let seq = self.next_seq();
                    let id = format!("{base_id}:{event_type}:text:{seq}");
                    let item = self.make_text_item(
                        event_type,
                        text.clone(),
                        id,
                        event_cwd.clone(),
                        created_at_ms,
                    );
                    changed.push(self.upsert(item).0);
                }
            }
            Some(Value::Array(parts)) => {
                let mut text_parts = Vec::new();
                let mut text_start = 0usize;
                for (part_index, part) in parts.iter().enumerate() {
                    let part_type = part.get("type").and_then(Value::as_str).unwrap_or_default();
                    if part_type == "text" {
                        if event_type == "assistant" || self.include_user_text {
                            if let Some(text) = part.get("text").and_then(Value::as_str) {
                                if !text.trim().is_empty() {
                                    if text_parts.is_empty() {
                                        text_start = part_index;
                                    }
                                    text_parts.push(text.to_string());
                                }
                            }
                        }
                        continue;
                    }
                    self.flush_text(
                        event_type,
                        &mut text_parts,
                        text_start,
                        &base_id,
                        &event_cwd,
                        created_at_ms,
                        &mut changed,
                    );
                    match part_type {
                        "thinking" => {
                            let text = part
                                .get("thinking")
                                .and_then(Value::as_str)
                                .or_else(|| part.get("text").and_then(Value::as_str))
                                .unwrap_or_default()
                                .trim();
                            if !text.is_empty() {
                                let seq = self.next_seq();
                                let id = format!("{base_id}:thinking:{part_index}:{seq}");
                                let item = claude_item(
                                    id,
                                    &self.thread_id,
                                    self.turn_id.as_deref(),
                                    "reasoning",
                                    "completed",
                                    "Thinking",
                                    truncate_chars(text, MAX_TEXT_PREVIEW),
                                    event_cwd.clone(),
                                    created_at_ms,
                                );
                                changed.push(self.upsert(item).0);
                            }
                        }
                        "tool_use" => {
                            let tool_id = part
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .trim()
                                .to_string();
                            let raw_name = part
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or("tool")
                                .trim();
                            let tool_name = if raw_name.is_empty() {
                                "Tool".to_string()
                            } else if raw_name.eq_ignore_ascii_case("bash") {
                                "Bash".to_string()
                            } else {
                                raw_name.to_string()
                            };
                            let input = part.get("input").cloned().unwrap_or(Value::Null);
                            let title = claude_tool_title(&tool_name, &input);
                            let seq = self.next_seq();
                            let id = if tool_id.is_empty() {
                                format!("{base_id}:tool:{part_index}:{seq}")
                            } else {
                                format!("claude-tool-{tool_id}")
                            };
                            let mut item = if tool_name.eq_ignore_ascii_case("bash") {
                                let command = input
                                    .get("command")
                                    .and_then(Value::as_str)
                                    .map(|value| value.trim().to_string())
                                    .filter(|value| !value.is_empty())
                                    .or_else(|| {
                                        input
                                            .as_str()
                                            .map(|value| value.trim().to_string())
                                            .filter(|value| !value.is_empty())
                                    });
                                let mut item = claude_item(
                                    id,
                                    &self.thread_id,
                                    self.turn_id.as_deref(),
                                    "commandExecution",
                                    "inProgress",
                                    &title,
                                    String::new(),
                                    event_cwd.clone(),
                                    created_at_ms,
                                );
                                item.command = command;
                                if item.command.is_none() {
                                    item.text = claude_tool_input_text(&input);
                                }
                                item
                            } else {
                                claude_item(
                                    id,
                                    &self.thread_id,
                                    self.turn_id.as_deref(),
                                    "mcpToolCall",
                                    "inProgress",
                                    &title,
                                    claude_tool_input_text(&input),
                                    event_cwd.clone(),
                                    created_at_ms,
                                )
                            };
                            item.tool_name = Some(tool_name);
                            let (item, index) = self.upsert(item);
                            if !tool_id.is_empty() {
                                self.tool_index.insert(tool_id, index);
                            }
                            changed.push(item);
                        }
                        "tool_result" => {
                            let tool_id = part
                                .get("tool_use_id")
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .trim()
                                .to_string();
                            let failed = part
                                .get("is_error")
                                .and_then(Value::as_bool)
                                .unwrap_or(false);
                            let status = if failed { "failed" } else { "completed" };
                            let output = part
                                .get("content")
                                .map(claude_tool_result_text)
                                .unwrap_or_default();
                            let output = truncate_chars(output.trim(), MAX_TEXT_PREVIEW);
                            if let Some(index) = self.tool_index.get(&tool_id).copied() {
                                if let Some(item) = self.items.get_mut(index) {
                                    if !output.is_empty() {
                                        item.output = Some(output);
                                    }
                                    item.status = status.to_string();
                                    if item.kind == "commandExecution" {
                                        item.exit_code = Some(if failed { 1 } else { 0 });
                                    }
                                    changed.push(item.clone());
                                }
                            } else if !output.is_empty() {
                                let seq = self.next_seq();
                                let id = if tool_id.is_empty() {
                                    format!("{base_id}:result:{part_index}:{seq}")
                                } else {
                                    format!("claude-tool-{tool_id}")
                                };
                                let mut item = claude_item(
                                    id,
                                    &self.thread_id,
                                    self.turn_id.as_deref(),
                                    "mcpToolCall",
                                    status,
                                    "Tool result",
                                    output,
                                    event_cwd.clone(),
                                    created_at_ms,
                                );
                                item.tool_name = Some("Tool".to_string());
                                changed.push(self.upsert(item).0);
                            }
                        }
                        _ => {}
                    }
                }
                self.flush_text(
                    event_type,
                    &mut text_parts,
                    text_start,
                    &base_id,
                    &event_cwd,
                    created_at_ms,
                    &mut changed,
                );
            }
            _ => {}
        }
        changed
    }

    fn finish_pending(&mut self, final_status: &str) -> Vec<AgentItem> {
        let mut changed = Vec::new();
        for item in &mut self.items {
            if item.status == "inProgress" {
                item.status = final_status.to_string();
                if item.kind == "commandExecution" && item.exit_code.is_none() {
                    item.exit_code = Some(if final_status == "failed" { 1 } else { 0 });
                }
                changed.push(item.clone());
            }
        }
        changed
    }

    fn into_items(self) -> Vec<AgentItem> {
        self.items
    }
}

fn claude_read_items(thread_id: &str) -> Option<Vec<AgentItem>> {
    let path = claude_state_file(thread_id)?;
    let content = std::fs::read_to_string(path).ok()?;
    if content.len() > 2_000_000 {
        return None;
    }
    let mut builder = ClaudeItemBuilder::new(thread_id.to_string(), None, None, true);
    for line in content.lines() {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        builder.ingest_event(&value);
    }
    builder.finish_pending("completed");
    Some(builder.into_items())
}

fn claude_path_for_thread(thread_id: &str) -> Option<PathBuf> {
    claude_state_file(thread_id)
}

fn claude_append_meta(thread_id: &str, key: &str, value: Value) {
    if let Some(path) = claude_path_for_thread(thread_id) {
        if let Ok(mut file) = std::fs::OpenOptions::new().append(true).open(path) {
            let payload = json!({ key: value });
            let line = serde_json::to_string(&payload).unwrap_or_default();
            let _ = writeln!(file, "{line}");
        }
    }
}

fn claude_rename_thread(thread_id: &str, name: &str) {
    claude_append_meta(thread_id, "luminaTitle", json!(name));
}

fn claude_pin_thread(thread_id: &str, pinned: bool) {
    claude_append_meta(thread_id, "luminaPinned", json!(pinned));
}

fn generate_uuid_v4() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let local = next_local_id() as u128;
    let x = nanos ^ (local.wrapping_mul(0x9e37_79b9_7f4a_7c15_1234_5678));
    let y = x.rotate_left(57) ^ 0xa5a5_5a5a_f0f0_0f0f_1234_5678_9abc_def0;
    let a = (x as u64) as u32;
    let b = (x >> 32) as u16;
    let c = (((x >> 48) as u16) & 0x0fff) | 0x4000;
    let d = (((y >> 16) as u16) & 0x3fff) | 0x8000;
    let e = (y as u64) & 0xffff_ffff_ffff;
    format!("{a:08x}-{b:04x}-{c:04x}-{d:04x}-{e:012x}")
}

fn parse_rfc3339_ms(value: &str) -> Option<f64> {
    let trimmed = value.trim();
    let (date, time) = trimmed.split_once('T')?;
    let mut date_parts = date.split('-');
    let year: i64 = date_parts.next()?.parse().ok()?;
    let month: i64 = date_parts.next()?.parse().ok()?;
    let day: i64 = date_parts.next()?.parse().ok()?;
    let time = time.trim_end_matches('Z');
    let (clock, fraction) = match time.split_once('.') {
        Some((clock, fraction)) => (clock, Some(fraction)),
        None => (time, None),
    };
    let mut clock_parts = clock.split(':');
    let hour: i64 = clock_parts.next()?.parse().ok()?;
    let minute: i64 = clock_parts.next()?.parse().ok()?;
    let second: i64 = clock_parts.next()?.parse().ok()?;
    let days = days_from_civil(year, month, day);
    let millis_part = fraction
        .map(|fraction| {
            let digits: String = fraction.chars().take(3).collect();
            let padded = format!("{digits:0<3}");
            padded.parse::<i64>().unwrap_or(0)
        })
        .unwrap_or(0);
    Some(((days * 86_400 + hour * 3_600 + minute * 60 + second) * 1000 + millis_part) as f64)
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = year - if month <= 2 { 1 } else { 0 };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let yoe = year - era * 400;
    let mp = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn run_native_cli_turn(
    child: Arc<Mutex<Child>>,
    mut stdout: ChildStdout,
    mut stderr: ChildStderr,
    state: Arc<Mutex<AgentState>>,
    sink: Option<AgentEventSink>,
    children: Arc<Mutex<HashMap<String, Arc<Mutex<Child>>>>>,
    interrupted: Arc<Mutex<HashSet<String>>>,
    thread_id: String,
    turn_id: String,
    provider: String,
    model: Option<String>,
    effort: String,
    cwd: Option<String>,
) {
    let stderr_thread = thread::spawn(move || {
        let mut buffer = String::new();
        let _ = stderr.read_to_string(&mut buffer);
        buffer
    });
    let mut stdout_text = String::new();
    let _ = stdout.read_to_string(&mut stdout_text);
    let stderr_text = stderr_thread.join().unwrap_or_default();
    let exit = child
        .lock()
        .ok()
        .and_then(|mut process| process.wait().ok());
    let was_interrupted = interrupted
        .lock()
        .ok()
        .map(|mut set| set.remove(&thread_id))
        .unwrap_or(false);
    if let Ok(mut active) = children.lock() {
        active.remove(&thread_id);
    }
    let success = exit.as_ref().is_some_and(|status| status.success());
    let final_status = if was_interrupted {
        "interrupted"
    } else if success {
        "completed"
    } else {
        "failed"
    };
    let raw_output =
        if !stderr_text.trim().is_empty() && (stdout_text.trim().is_empty() || !success) {
            format!("{stdout_text}\n{stderr_text}")
        } else {
            stdout_text
        };
    let mut rendered = strip_terminal_control_sequences(&raw_output);
    if rendered.is_empty() {
        rendered = if final_status == "completed" {
            format!(
                "{} completed without text output.",
                agent_provider_label(&provider)
            )
        } else if let Some(code) = exit.as_ref().and_then(|status| status.code()) {
            format!(
                "{} exited with status {code}.",
                agent_provider_label(&provider)
            )
        } else {
            format!("{} did not return output.", agent_provider_label(&provider))
        };
    }
    let rendered = truncate_chars(&rendered, MAX_TEXT_PREVIEW);
    let completed_at = now_ms();
    let assistant = AgentItem {
        id: format!("native-assistant-{turn_id}"),
        thread_id: thread_id.clone(),
        turn_id: Some(turn_id.clone()),
        kind: "assistantMessage".to_string(),
        status: if final_status == "completed" {
            "completed"
        } else if final_status == "interrupted" {
            "interrupted"
        } else {
            "failed"
        }
        .to_string(),
        title: agent_provider_label(&provider).to_string(),
        text: rendered,
        detail: None,
        command: None,
        cwd,
        output: None,
        exit_code: exit.as_ref().and_then(|status| status.code()),
        duration_ms: None,
        changes: Vec::new(),
        tool_name: None,
        server_name: None,
        created_at_ms: Some(completed_at),
    };
    let (session_event, turn_status, turn_error) = {
        let Ok(mut guard) = state.lock() else {
            return;
        };
        let stored = guard
            .native_thread_items
            .entry(thread_id.clone())
            .or_default();
        if let Some(existing) = stored.iter_mut().find(|item| item.id == assistant.id) {
            *existing = assistant.clone();
        } else {
            stored.push(assistant.clone());
        }
        let mut session_event = None;
        if guard.session.thread_id.as_deref() == Some(thread_id.as_str()) {
            upsert_session_item(&mut guard.session, assistant);
            guard.session.running = false;
            guard.session.active_turn_id = None;
            if let Some(thread) = guard.session.thread.as_mut() {
                thread.status = if success { "idle" } else { "system_error" }.to_string();
                thread.updated_at = completed_at / 1000.0;
            }
            session_event = Some(AgentEvent::Session {
                session: guard.session.clone(),
            });
        }
        if let Some(thread) = guard.threads.iter_mut().find(|item| item.id == thread_id) {
            thread.status = if success { "idle" } else { "system_error" }.to_string();
            thread.updated_at = completed_at / 1000.0;
            if let Some(model) = &model {
                thread.model = Some(model.clone());
            }
            thread.reasoning_effort = Some(effort);
        }
        (
            session_event,
            final_status.to_string(),
            (!success && !was_interrupted).then(|| {
                exit.as_ref()
                    .and_then(|status| status.code())
                    .map(|code| {
                        format!(
                            "{} exited with status {code}",
                            agent_provider_label(&provider)
                        )
                    })
                    .unwrap_or_else(|| {
                        format!("{} exited unexpectedly", agent_provider_label(&provider))
                    })
            }),
        )
    };
    if let Some(sink) = sink {
        if let Some(event) = session_event {
            sink(event);
        }
        sink(AgentEvent::TurnCompleted {
            thread_id,
            turn_id,
            status: turn_status,
            error: turn_error,
        });
    }
}

fn run_claude_turn(
    child: Arc<Mutex<Child>>,
    mut stdin: std::process::ChildStdin,
    stdout: std::process::ChildStdout,
    payload: Value,
    state: Arc<Mutex<AgentState>>,
    sink: Option<AgentEventSink>,
    children: Arc<Mutex<HashMap<String, Arc<Mutex<Child>>>>>,
    interrupted: Arc<Mutex<HashSet<String>>>,
    thread_id: String,
    turn_id: String,
    model: Option<String>,
    effort: Option<String>,
    cwd: Option<String>,
) {
    if let Ok(line) = serde_json::to_string(&payload) {
        let _ = stdin.write_all(line.as_bytes());
        let _ = stdin.write_all(b"\n");
        let _ = stdin.flush();
    }
    drop(stdin);
    let reader = BufReader::new(stdout);
    let mut last_error: Option<String> = None;
    let mut builder =
        ClaudeItemBuilder::new(thread_id.clone(), Some(turn_id.clone()), cwd.clone(), false);
    for line in reader.lines() {
        let Ok(line) = line else { break };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let event_type = value
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if event_type == "assistant" || event_type == "user" {
            let changed = builder.ingest_event(&value);
            if changed.is_empty() {
                continue;
            }
            let mut snapshot = None;
            if let Ok(mut state) = state.lock() {
                if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
                    for item in &changed {
                        upsert_session_item(&mut state.session, item.clone());
                    }
                    snapshot = Some(state.session.clone());
                }
            }
            if let Some(sink) = &sink {
                for item in changed {
                    sink(AgentEvent::ItemUpserted { item });
                }
                if let Some(snapshot) = snapshot {
                    sink(AgentEvent::Session { session: snapshot });
                }
            }
        } else if event_type == "result" {
            if value.get("is_error").and_then(Value::as_bool) == Some(true) {
                last_error = value
                    .get("result")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
                    .or_else(|| Some("Claude Code returned an error".to_string()));
            }
        }
    }
    let exit = child
        .lock()
        .ok()
        .and_then(|mut process| process.wait().ok());
    let was_interrupted = interrupted
        .lock()
        .ok()
        .map(|mut set| set.remove(&thread_id))
        .unwrap_or(false);
    if last_error.is_none() && !was_interrupted {
        if let Some(code) = exit
            .as_ref()
            .and_then(|status| status.code())
            .filter(|code| *code != 0)
        {
            last_error = Some(format!("Claude Code exited with status {code}"));
        }
    }
    if let Ok(mut children) = children.lock() {
        children.remove(&thread_id);
    }
    let completed_at = now_ms();
    let final_status = if last_error.is_some() {
        "failed"
    } else if was_interrupted {
        "interrupted"
    } else {
        "completed"
    };
    let final_items = builder.finish_pending(final_status);
    let (session_event, turn_event) = {
        let Ok(mut state) = state.lock() else {
            return;
        };
        let mut session_event = None;
        if state.session.thread_id.as_deref() == Some(thread_id.as_str()) {
            for item in final_items {
                upsert_session_item(&mut state.session, item);
            }
            state.session.running = false;
            state.session.active_turn_id = None;
            let fallback_title = state
                .session
                .items
                .iter()
                .find(|item| item.kind == "userMessage")
                .map(|item| item.text.clone());
            if let Some(thread) = state.session.thread.as_mut() {
                thread.status = if last_error.is_some() {
                    "system_error".to_string()
                } else {
                    "idle".to_string()
                };
                thread.updated_at = completed_at / 1000.0;
                if let Some(model) = &model {
                    thread.model = Some(model.clone());
                }
                if let Some(effort) = &effort {
                    thread.reasoning_effort = Some(effort.clone());
                }
                if thread.title == "New chat" || thread.title.is_empty() {
                    if let Some(first_user) = &fallback_title {
                        thread.title = truncate_chars(first_user, MAX_SIDEBAR_TITLE);
                    }
                }
            }
            let fallback_title = fallback_title.clone();
            if let Some(listed) = state.threads.iter_mut().find(|item| item.id == thread_id) {
                listed.status = "idle".to_string();
                listed.updated_at = completed_at / 1000.0;
                if listed.title == "New chat" || listed.title.is_empty() {
                    if let Some(first_user) = &fallback_title {
                        listed.title = truncate_chars(first_user, MAX_SIDEBAR_TITLE);
                        listed.preview = listed.title.clone();
                    }
                }
                if let Some(model) = &model {
                    listed.model = Some(model.clone());
                }
            }
            session_event = Some(AgentEvent::Session {
                session: state.session.clone(),
            });
        }
        (
            session_event,
            AgentEvent::TurnCompleted {
                thread_id,
                turn_id,
                status: final_status.to_string(),
                error: last_error,
            },
        )
    };
    if let Some(sink) = sink {
        if let Some(event) = session_event {
            sink(event);
        }
        sink(turn_event);
    }
}

fn resolve_codex_binary() -> Result<String, CoreError> {
    if let Ok(path) = std::env::var("LUMINA_CODEX_BIN") {
        if Path::new(&path).exists() {
            return Ok(path);
        }
    }
    if cfg!(windows) {
        let local_cmd = std::env::var("USERPROFILE").ok().map(|home| {
            PathBuf::from(home)
                .join(".local")
                .join("bin")
                .join("codex.cmd")
        });
        if let Some(path) = local_cmd {
            if path.exists() {
                return Ok(path.to_string_lossy().into_owned());
            }
        }
        if let Ok(entries) = std::fs::read_dir(r"C:\Program Files\WindowsApps") {
            let mut candidates: Vec<PathBuf> = entries
                .flatten()
                .map(|entry| entry.path().join("app").join("resources").join("codex.exe"))
                .filter(|path| path.exists())
                .collect();
            candidates.sort();
            if let Some(path) = candidates.pop() {
                return Ok(path.to_string_lossy().into_owned());
            }
        }
    }
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            let candidate = if cfg!(windows) {
                dir.join("codex.exe")
            } else {
                dir.join("codex")
            };
            if candidate.exists() {
                return Ok(candidate.to_string_lossy().into_owned());
            }
        }
    }
    Err(CoreError::new(
        "codexNotFound",
        "Codex CLI was not found. Install Codex or set LUMINA_CODEX_BIN.",
    ))
}

fn parse_model(value: &Value) -> Option<AgentModel> {
    let id = value.get("id").and_then(Value::as_str)?.to_string();
    let display_name = value
        .get("displayName")
        .and_then(Value::as_str)
        .unwrap_or(&id)
        .to_string();
    let is_default = value
        .get("isDefault")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let default_effort = value
        .get("defaultReasoningEffort")
        .and_then(Value::as_str)
        .unwrap_or("high")
        .to_string();
    let supported_efforts = value
        .get("supportedReasoningEfforts")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    item.get("reasoningEffort")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned)
                })
                .collect()
        })
        .unwrap_or_default();
    Some(AgentModel {
        id,
        display_name,
        is_default,
        default_effort,
        supported_efforts,
    })
}

fn dedupe_threads(threads: Vec<AgentThread>) -> Vec<AgentThread> {
    let mut seen = std::collections::HashSet::new();
    threads
        .into_iter()
        .filter(|thread| !thread.id.is_empty() && seen.insert(thread.id.clone()))
        .collect()
}

fn parse_thread_with_provider(value: &Value, provider: &str) -> AgentThread {
    let mut thread = parse_thread(value);
    thread.provider = Some(provider.to_string());
    thread
}

fn parse_thread(value: &Value) -> AgentThread {
    let id = value
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let preview = value
        .get("preview")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .lines()
        .next()
        .unwrap_or_default()
        .trim()
        .to_string();
    let name = value
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.trim().is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| {
            if preview.is_empty() {
                "New chat".to_string()
            } else {
                truncate_chars(&preview, MAX_SIDEBAR_TITLE)
            }
        });
    let status = match value.get("status") {
        Some(Value::Object(status)) => match status.get("type").and_then(Value::as_str) {
            Some("active") => {
                let flags = status
                    .get("activeFlags")
                    .and_then(Value::as_array)
                    .map(|flags| {
                        flags
                            .iter()
                            .filter_map(Value::as_str)
                            .any(|flag| flag == "waitingOnApproval" || flag == "waitingOnUserInput")
                    })
                    .unwrap_or(false);
                if flags {
                    "needs_you".to_string()
                } else {
                    "running".to_string()
                }
            }
            Some("notLoaded") => "not_loaded".to_string(),
            Some("systemError") => "system_error".to_string(),
            _ => "idle".to_string(),
        },
        _ => "idle".to_string(),
    };
    AgentThread {
        id,
        title: name,
        preview,
        cwd: value
            .get("cwd")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned),
        model: value
            .get("model")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned),
        reasoning_effort: value
            .get("reasoningEffort")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned),
        provider: Some("codex".to_string()),
        status,
        pinned: value
            .pointer("/section/name")
            .and_then(Value::as_str)
            .map(|name| name.eq_ignore_ascii_case("Pinned"))
            .unwrap_or(false),
        updated_at: value
            .get("updatedAt")
            .and_then(Value::as_i64)
            .unwrap_or_default() as f64,
        created_at: value
            .get("createdAt")
            .and_then(Value::as_i64)
            .unwrap_or_default() as f64,
    }
}

fn parse_thread_turns(thread_id: &str, turns: &[Value]) -> Vec<AgentItem> {
    let mut items = Vec::new();
    for turn in turns {
        let turn_id = turn.get("id").and_then(Value::as_str);
        let started_at = turn
            .get("startedAt")
            .and_then(Value::as_i64)
            .map(|seconds| (seconds * 1000) as f64);
        if let Some(raw_items) = turn.get("items").and_then(Value::as_array) {
            for raw in raw_items {
                if let Some(mut item) = map_thread_item(thread_id, turn_id, raw) {
                    if item.created_at_ms.is_none() {
                        item.created_at_ms = started_at;
                    }
                    items.push(item);
                }
            }
        }
    }
    items
}

fn map_thread_item(thread_id: &str, turn_id: Option<&str>, item: &Value) -> Option<AgentItem> {
    let item_type = item.get("type").and_then(Value::as_str)?;
    let id = item
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or(item_type)
        .to_string();
    let created_at_ms = item
        .get("startedAtMs")
        .and_then(Value::as_i64)
        .or_else(|| item.get("completedAtMs").and_then(Value::as_i64))
        .map(|value| value as f64);
    let base = |kind: &str, status: &str, title: &str, text: String| AgentItem {
        id: id.clone(),
        thread_id: thread_id.to_string(),
        turn_id: turn_id.map(ToOwned::to_owned),
        kind: kind.to_string(),
        status: status.to_string(),
        title: title.to_string(),
        text,
        detail: None,
        command: None,
        cwd: None,
        output: None,
        exit_code: None,
        duration_ms: None,
        changes: vec![],
        tool_name: None,
        server_name: None,
        created_at_ms,
    };
    match item_type {
        "userMessage" => {
            let text = content_text(item.get("content"));
            let mut out = base("userMessage", "completed", "You", text);
            out.detail = item
                .get("clientId")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            Some(out)
        }
        "agentMessage" => {
            let text = item
                .get("text")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| content_text(item.get("content")));
            Some(base("assistantMessage", "completed", "Codex", text))
        }
        "reasoning" => {
            let text = join_text_arrays(item.get("summary"))
                .or_else(|| join_text_arrays(item.get("content")))
                .unwrap_or_default();
            Some(base("reasoning", "completed", "Thinking", text))
        }
        "plan" => Some(base(
            "plan",
            "completed",
            "Plan",
            item.get("text")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
        )),
        "commandExecution" => {
            let command = item
                .get("command")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let status = map_exec_status(item.get("status").and_then(Value::as_str));
            let mut out = base("commandExecution", &status, "Run command", command.clone());
            out.command = Some(command);
            out.cwd = item
                .get("cwd")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            out.output = item
                .get("aggregatedOutput")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            out.exit_code = item
                .get("exitCode")
                .and_then(Value::as_i64)
                .map(|v| v as i32);
            out.duration_ms = item
                .get("durationMs")
                .and_then(Value::as_i64)
                .map(|value| value as f64);
            Some(out)
        }
        "fileChange" => {
            let changes = parse_changes(item.get("changes"));
            let status = map_exec_status(item.get("status").and_then(Value::as_str));
            let title = if changes.len() == 1 {
                "Edit file".to_string()
            } else {
                format!("Edit {} files", changes.len())
            };
            let mut out = base("fileChange", &status, &title, String::new());
            out.changes = changes;
            Some(out)
        }
        "mcpToolCall" => {
            let server = item.get("server").and_then(Value::as_str).unwrap_or("MCP");
            let tool = item.get("tool").and_then(Value::as_str).unwrap_or("tool");
            let status = map_exec_status(item.get("status").and_then(Value::as_str));
            let title = format!("{server} · {tool}");
            let text = item.get("arguments").map(compact_json).unwrap_or_default();
            let output = item
                .get("result")
                .map(compact_json)
                .or_else(|| item.get("error").map(compact_json));
            let mut out = base("mcpToolCall", &status, &title, text);
            out.server_name = Some(server.to_string());
            out.tool_name = Some(tool.to_string());
            out.output = output;
            out.duration_ms = item
                .get("durationMs")
                .and_then(Value::as_i64)
                .map(|value| value as f64);
            Some(out)
        }
        "dynamicToolCall" => {
            let tool = item.get("tool").and_then(Value::as_str).unwrap_or("tool");
            let status = if item.get("success").and_then(Value::as_bool) == Some(false) {
                "failed".to_string()
            } else {
                map_exec_status(item.get("status").and_then(Value::as_str))
            };
            let mut out = base(
                "mcpToolCall",
                &status,
                tool,
                item.get("arguments").map(compact_json).unwrap_or_default(),
            );
            out.tool_name = Some(tool.to_string());
            out.output = item.get("contentItems").map(compact_json);
            Some(out)
        }
        "functionCallOutput" => {
            let name = item.get("name").and_then(Value::as_str).unwrap_or("tool");
            let mut out = base(
                "activity",
                "completed",
                name,
                item.get("output").map(compact_json).unwrap_or_default(),
            );
            out.tool_name = Some(name.to_string());
            Some(out)
        }
        "collabAgentToolCall" => {
            let tool = item
                .get("tool")
                .and_then(Value::as_str)
                .unwrap_or("subagent");
            let status = map_exec_status(item.get("status").and_then(Value::as_str));
            let text = item
                .get("prompt")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            Some(base("activity", &status, tool, text))
        }
        "subAgentActivity" => {
            let kind = item
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("activity");
            Some(base("activity", "completed", "Subagent", kind.to_string()))
        }
        "webSearch" => {
            let query = item
                .get("query")
                .and_then(Value::as_str)
                .unwrap_or("Web search")
                .to_string();
            Some(base("activity", "completed", "Web search", query))
        }
        "imageView" | "imageGeneration" | "sleep" | "contextCompaction" | "enteredReviewMode"
        | "exitedReviewMode" => Some(base("activity", "completed", item_type, String::new())),
        "hookPrompt" => {
            let text = join_text_arrays(item.get("fragments")).unwrap_or_default();
            Some(base("activity", "completed", "Hook", text))
        }
        other => {
            let text = item
                .get("text")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| compact_json(item));
            Some(base("activity", "completed", other, text))
        }
    }
}

fn content_text(value: Option<&Value>) -> String {
    let Some(items) = value.and_then(Value::as_array) else {
        return value
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
    };
    let mut parts = Vec::new();
    for item in items {
        match item.get("type").and_then(Value::as_str) {
            Some("text") => {
                if let Some(text) = item.get("text").and_then(Value::as_str) {
                    parts.push(text.to_string());
                }
            }
            Some("image") | Some("localImage") => parts.push("[image]".to_string()),
            _ => {}
        }
    }
    parts.join("\n")
}

fn join_text_arrays(value: Option<&Value>) -> Option<String> {
    let items = value?.as_array()?;
    let parts: Vec<String> = items
        .iter()
        .filter_map(|item| {
            item.as_str().map(ToOwned::to_owned).or_else(|| {
                item.get("text")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
        })
        .collect();
    Some(parts.join("\n"))
}

fn parse_changes(value: Option<&Value>) -> Vec<AgentFileChange> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(AgentFileChange {
                        path: item.get("path")?.as_str()?.to_string(),
                        kind: item
                            .get("kind")
                            .map(|kind| {
                                kind.get("type").and_then(Value::as_str).unwrap_or("update")
                            })
                            .unwrap_or("update")
                            .to_string(),
                        diff: item
                            .get("diff")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn map_exec_status(status: Option<&str>) -> String {
    match status {
        Some("inProgress") => "inProgress".to_string(),
        Some("completed") => "completed".to_string(),
        Some("failed") => "failed".to_string(),
        Some("declined") => "declined".to_string(),
        Some("interrupted") => "interrupted".to_string(),
        _ => "completed".to_string(),
    }
}

fn compact_json(value: &Value) -> String {
    let text = serde_json::to_string(value).unwrap_or_else(|_| "null".to_string());
    truncate_chars(&text, MAX_TEXT_PREVIEW)
}

fn truncate_chars(value: &str, max: usize) -> String {
    if value.chars().count() <= max {
        return value.to_string();
    }
    let truncated: String = value.chars().take(max.saturating_sub(1)).collect();
    format!("{truncated}…")
}

fn string_field(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}

fn now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as f64)
        .unwrap_or_default()
}

fn next_local_id() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_codex_agent_message_item() {
        let raw = json!({
            "type": "agentMessage",
            "id": "item-1",
            "text": "Hello from Codex"
        });
        let item = map_thread_item("thread-1", Some("turn-1"), &raw).unwrap();
        assert_eq!(item.kind, "assistantMessage");
        assert_eq!(item.text, "Hello from Codex");
    }

    #[test]
    fn maps_command_execution_and_file_changes() {
        let raw = json!({
            "type": "commandExecution",
            "id": "cmd-1",
            "command": "cargo test",
            "cwd": "D:/repo",
            "status": "completed",
            "aggregatedOutput": "ok",
            "exitCode": 0,
            "durationMs": 1200
        });
        let item = map_thread_item("thread-1", Some("turn-1"), &raw).unwrap();
        assert_eq!(item.kind, "commandExecution");
        assert_eq!(item.exit_code, Some(0));
        assert_eq!(item.output.as_deref(), Some("ok"));

        let changes = parse_changes(Some(&json!([
            { "path": "src/a.ts", "kind": { "type": "update" }, "diff": "@@ -1 +1 @@" }
        ])));
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].path, "src/a.ts");
    }

    #[test]
    fn claude_bootstrap_discovers_local_binary_and_history() {
        let mut manager = AgentManager::new(Some(PathBuf::from(r"D:\Rust_Project\Code-IDE")), None);
        let boot = manager
            .bootstrap(
                Some(r"D:\Rust_Project\Code-IDE".to_string()),
                Some("claude".to_string()),
            )
            .expect("claude bootstrap");
        assert_eq!(boot.provider, "claude");
        assert_eq!(boot.provider_label, "Claude Code");
        assert!(
            boot.available || boot.error.is_some(),
            "bootstrap should report availability or a clear error"
        );
        if boot.available {
            assert!(
                !boot.threads.is_empty(),
                "expected local Claude history in the repo"
            );
            let thread = boot.threads.first().cloned().expect("thread");
            assert_eq!(thread.provider.as_deref(), Some("claude"));
            let session = manager.open_thread(&thread.id).expect("open claude thread");
            assert_eq!(session.thread_id.as_deref(), Some(thread.id.as_str()));
            assert!(!session.items.is_empty(), "expected parsed Claude messages");
        }
        manager.shutdown();
    }

    #[test]
    fn claude_models_include_default_and_efforts() {
        let models = claude_models();
        assert!(
            models
                .iter()
                .any(|model| model.is_default && model.id == "default")
        );
        assert!(
            models
                .iter()
                .all(|model| model.supported_efforts.contains(&"high".to_string()))
        );
        assert!(models.iter().any(|model| model.id == "sonnet"));
    }

    #[test]
    fn list_models_returns_claude_catalog_without_switching_active_runtime() {
        let mut manager = AgentManager::new(None, None);
        let models = manager.list_models(Some("claude".to_string()), Vec::new());
        assert!(
            models
                .iter()
                .any(|model| model.is_default && model.id == "default")
        );
        assert!(models.iter().any(|model| model.id == "haiku"));
        assert_eq!(manager.runtime_provider, "codex");
    }

    #[test]
    fn list_models_skips_disabled_codex_provider() {
        let mut manager = AgentManager::new(None, None);
        let profile = AgentProviderProfile {
            provider: "codex".to_string(),
            enabled: false,
            ..AgentProviderProfile::default()
        };
        let models = manager.list_models(Some("codex".to_string()), vec![profile]);
        assert!(models.is_empty());
    }

    #[test]
    fn claude_message_text_only_uses_visible_text_parts() {
        let message = json!({
            "role": "assistant",
            "content": [
                { "type": "thinking", "thinking": "hidden" },
                { "type": "text", "text": "First" },
                { "type": "tool_use", "name": "Read" },
                { "type": "text", "text": "Second" }
            ]
        });
        let text = claude_message_text(&message);
        assert_eq!(text, "First\n\nSecond");
        assert!(!text.contains("Used Read"));
        assert!(!text.contains("hidden"));
    }

    #[test]
    fn claude_items_preserve_thinking_tool_inputs_and_outputs() {
        let mut builder = ClaudeItemBuilder::new(
            "thread-1".to_string(),
            Some("turn-1".to_string()),
            Some("D:/repo".to_string()),
            true,
        );
        let events = vec![
            json!({
                "type": "user",
                "uuid": "user-1",
                "sentAtMs": 1000,
                "message": { "role": "user", "content": [{ "type": "text", "text": "Write a poem" }] }
            }),
            json!({
                "type": "assistant",
                "uuid": "thinking-1",
                "sentAtMs": 1001,
                "message": { "role": "assistant", "content": [{ "type": "thinking", "thinking": "Plan the edit carefully." }] }
            }),
            json!({
                "type": "assistant",
                "uuid": "tool-1",
                "sentAtMs": 1002,
                "message": {
                    "role": "assistant",
                    "content": [{
                        "type": "tool_use",
                        "id": "call_bash",
                        "name": "Bash",
                        "input": { "command": "ls", "description": "List files" }
                    }]
                }
            }),
            json!({
                "type": "user",
                "uuid": "result-1",
                "sentAtMs": 1003,
                "message": {
                    "role": "user",
                    "content": [{ "type": "tool_result", "tool_use_id": "call_bash", "content": "poem.md" }]
                }
            }),
            json!({
                "type": "assistant",
                "uuid": "tool-2",
                "sentAtMs": 1004,
                "message": {
                    "role": "assistant",
                    "content": [{
                        "type": "tool_use",
                        "id": "call_edit",
                        "name": "Edit",
                        "input": {
                            "file_path": "src/poem.md",
                            "old_string": "old line",
                            "new_string": "new line"
                        }
                    }]
                }
            }),
            json!({
                "type": "user",
                "uuid": "result-2",
                "sentAtMs": 1005,
                "message": {
                    "role": "user",
                    "content": [{ "type": "tool_result", "tool_use_id": "call_edit", "content": "File updated" }]
                }
            }),
            json!({
                "type": "assistant",
                "uuid": "done-1",
                "sentAtMs": 1006,
                "message": { "role": "assistant", "content": [{ "type": "text", "text": "Done" }] }
            }),
        ];
        for event in &events {
            builder.ingest_event(event);
        }
        builder.finish_pending("completed");
        let items = builder.into_items();
        let kinds: Vec<&str> = items.iter().map(|item| item.kind.as_str()).collect();
        assert_eq!(
            kinds,
            vec![
                "userMessage",
                "reasoning",
                "commandExecution",
                "mcpToolCall",
                "assistantMessage"
            ]
        );
        assert_eq!(
            items
                .iter()
                .filter(|item| item.kind == "userMessage")
                .count(),
            1
        );
        let thinking = items.iter().find(|item| item.kind == "reasoning").unwrap();
        assert_eq!(thinking.text, "Plan the edit carefully.");
        let command = items
            .iter()
            .find(|item| item.kind == "commandExecution")
            .unwrap();
        assert_eq!(command.tool_name.as_deref(), Some("Bash"));
        assert_eq!(command.title, "List files");
        assert_eq!(command.command.as_deref(), Some("ls"));
        assert_eq!(command.output.as_deref(), Some("poem.md"));
        assert_eq!(command.exit_code, Some(0));
        assert_eq!(command.status, "completed");
        let edit = items
            .iter()
            .find(|item| item.kind == "mcpToolCall")
            .unwrap();
        assert_eq!(edit.tool_name.as_deref(), Some("Edit"));
        assert_eq!(edit.title, "src/poem.md");
        assert!(edit.text.contains("old_string"));
        assert!(edit.text.contains("new_string"));
        assert_eq!(edit.output.as_deref(), Some("File updated"));
        assert_eq!(edit.status, "completed");
    }

    #[test]
    fn claude_live_builder_ignores_echoed_user_text_but_applies_tool_results() {
        let mut builder = ClaudeItemBuilder::new(
            "thread-1".to_string(),
            Some("turn-1".to_string()),
            None,
            false,
        );
        let echoed_user = json!({
            "type": "user",
            "uuid": "user-echo",
            "message": { "role": "user", "content": [{ "type": "text", "text": "Echoed prompt" }] }
        });
        assert!(builder.ingest_event(&echoed_user).is_empty());
        let tool = json!({
            "type": "assistant",
            "uuid": "tool-1",
            "message": { "role": "assistant", "content": [{ "type": "tool_use", "id": "call_1", "name": "Bash", "input": { "command": "pwd" } }] }
        });
        let inserted = builder.ingest_event(&tool);
        assert_eq!(inserted.len(), 1);
        assert_eq!(inserted[0].status, "inProgress");
        let result = json!({
            "type": "user",
            "uuid": "result-1",
            "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "call_1", "content": "D:/repo" }] }
        });
        let updated = builder.ingest_event(&result);
        assert_eq!(updated.len(), 1);
        assert_eq!(updated[0].status, "completed");
        assert_eq!(updated[0].output.as_deref(), Some("D:/repo"));
        assert_eq!(builder.into_items().len(), 1);
    }

    #[test]
    fn normalizes_named_agents_and_their_permission_profiles() {
        assert_eq!(
            normalize_agent_provider("deepseek-hermes", "codex"),
            "hermes"
        );
        assert_eq!(
            normalize_agent_provider("tencent-workbuddy", "codex"),
            "workbuddy"
        );
        assert_eq!(
            normalize_agent_provider("google-antigravity", "codex"),
            "antigravity"
        );
        assert_eq!(normalize_agent_provider("grok-build", "codex"), "grokbuild");
        assert_eq!(agent_provider_label("hermes"), "Hermes");
        assert_eq!(agent_provider_label("workbuddy"), "WorkBuddy");
        assert_eq!(agent_provider_label("antigravity"), "Antigravity");
        assert_eq!(
            normalize_agent_permission("hermes", "acceptEdits"),
            "acceptEdits"
        );
        assert_eq!(normalize_agent_permission("hermes", "auto"), "ask");
        assert_eq!(normalize_agent_permission("workbuddy", "auto"), "auto");
        assert_eq!(normalize_agent_permission("workbuddy", "autonomous"), "ask");
        assert_eq!(
            normalize_agent_permission("antigravity", "acceptEdits"),
            "acceptEdits"
        );
        assert_eq!(normalize_agent_permission("antigravity", "assisted"), "ask");
        assert_eq!(
            normalize_agent_permission("grokbuild", "fullAccess"),
            "fullAccess"
        );
        assert_eq!(normalize_agent_permission("grokbuild", "fast"), "ask");
        assert_eq!(
            canonical_codex_permission("guarded"),
            Some("requestApproval")
        );
        assert_eq!(canonical_codex_permission("assisted"), Some("approveForMe"));
        assert_eq!(canonical_codex_permission("autonomous"), Some("fullAccess"));
    }

    #[test]
    fn native_provider_catalogs_follow_each_agent_contract() {
        let profile = |provider: &str| AgentProviderProfile {
            provider: provider.to_string(),
            enabled: false,
            reasoning_effort: String::new(),
            ..AgentProviderProfile::default()
        };
        let workbuddy = native_cli_models("workbuddy", &profile("workbuddy"));
        assert_eq!(
            workbuddy
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            vec![
                "default-model",
                "fast-model",
                "balanced-model",
                "primary-model",
                "deep-model"
            ]
        );
        assert_eq!(workbuddy[0].default_effort, "medium");
        assert_eq!(
            workbuddy[0].supported_efforts,
            vec!["minimal", "low", "medium", "high", "xhigh", "max"]
        );

        let grok = native_cli_models("grokbuild", &profile("grokbuild"));
        assert_eq!(
            grok.iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            vec!["grok-4.7", "grok-4.6", "grok-4.5"]
        );
        assert_eq!(grok[0].default_effort, "high");
        assert_eq!(
            grok[0].supported_efforts,
            vec!["low", "medium", "high", "xhigh"]
        );

        let antigravity = native_cli_models("antigravity", &profile("antigravity"));
        assert_eq!(antigravity[0].id, "default");
        assert_eq!(antigravity[0].display_name, "Config default");
        assert_eq!(
            antigravity[0].supported_efforts,
            vec!["low", "medium", "high"]
        );

        let hermes = native_cli_models("hermes", &profile("hermes"));
        assert_eq!(hermes[0].id, "default");
        assert_eq!(hermes[0].display_name, "Provider default");
        assert!(hermes[0].supported_efforts.is_empty());
        assert_eq!(
            normalize_agent_effort_for_provider("workbuddy", "xhigh"),
            "xhigh"
        );
        assert_eq!(
            normalize_agent_effort_for_provider("antigravity", "xhigh"),
            "high"
        );
        assert_eq!(normalize_agent_effort_for_provider("hermes", "max"), "high");
    }

    #[test]
    fn detects_a_configured_agent_executable_and_reports_version() {
        let suffix = if cfg!(windows) { ".cmd" } else { "" };
        let path = std::env::temp_dir().join(format!(
            "lumina-agent-detect-{}{}",
            std::process::id(),
            suffix
        ));
        let body = if cfg!(windows) {
            "@echo fake-agent 1.2.3\r\n"
        } else {
            "#!/bin/sh\necho fake-agent 1.2.3\n"
        };
        std::fs::write(&path, body).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = std::fs::metadata(&path).unwrap().permissions();
            permissions.set_mode(0o755);
            std::fs::set_permissions(&path, permissions).unwrap();
        }
        let profile = AgentProviderProfile {
            provider: "hermes".to_string(),
            executable: path.to_string_lossy().into_owned(),
            arguments: vec![
                "--permission".to_string(),
                "{permission}".to_string(),
                "--model".to_string(),
                "{model}".to_string(),
                "{prompt}".to_string(),
            ],
            environment: vec![lumina_protocol::AgentEnvironmentVariable {
                key: "DEEPSEEK_API_KEY".to_string(),
                value: "test-key".to_string(),
            }],
            ..AgentProviderProfile::default()
        };
        let detection = detect_agent_runtime("hermes", &profile);
        assert!(detection.available);
        assert_eq!(detection.provider, "hermes");
        assert_eq!(detection.source, "override");
        assert!(detection.resolved_path.unwrap().ends_with(&format!(
            "lumina-agent-detect-{}{}",
            std::process::id(),
            suffix
        )));
        assert_eq!(detection.version.as_deref(), Some("fake-agent 1.2.3"));
        let disabled = detect_agent_runtime(
            "hermes",
            &AgentProviderProfile {
                enabled: false,
                ..profile
            },
        );
        assert!(!disabled.available);
        assert_eq!(disabled.source, "disabled");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn native_named_agent_runs_its_own_cli_without_codex() {
        let suffix = if cfg!(windows) { ".cmd" } else { ".sh" };
        let path = std::env::temp_dir().join(format!(
            "lumina-native-agent-{}{}",
            std::process::id(),
            suffix
        ));
        let body = if cfg!(windows) {
            "@echo off\r\necho native-response: %1 %2 %3 %4 %5\r\n"
        } else {
            "#!/bin/sh\necho native-response: \"$*\"\n"
        };
        std::fs::write(&path, body).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = std::fs::metadata(&path).unwrap().permissions();
            permissions.set_mode(0o755);
            std::fs::set_permissions(&path, permissions).unwrap();
        }
        let profile = AgentProviderProfile {
            provider: "hermes".to_string(),
            executable: path.to_string_lossy().into_owned(),
            arguments: vec![
                "--permission".to_string(),
                "{permission}".to_string(),
                "--model".to_string(),
                "{model}".to_string(),
                "{prompt}".to_string(),
            ],
            permission_mode: "acceptEdits".to_string(),
            ..AgentProviderProfile::default()
        };
        let mut manager = AgentManager::new(None, None);
        manager.configure_runtime(vec![profile], "hermes".to_string());
        let snapshot = manager
            .send_message(
                None,
                "native-core-test".to_string(),
                None,
                Some("hermes-model".to_string()),
                Some("high".to_string()),
                Some("hermes".to_string()),
                None,
                None,
                None,
                Some("acceptEdits".to_string()),
            )
            .unwrap();
        assert!(snapshot.running);
        let thread_id = snapshot.thread_id.unwrap();
        let mut finished = false;
        for _ in 0..80 {
            if manager
                .state
                .lock()
                .ok()
                .is_some_and(|state| !state.session.running)
            {
                finished = true;
                break;
            }
            thread::sleep(Duration::from_millis(40));
        }
        assert!(finished, "native Agent process did not finish");
        let state = manager.state.lock().unwrap();
        let assistant = state
            .session
            .items
            .iter()
            .find(|item| item.kind == "assistantMessage")
            .expect("assistant response");
        assert!(assistant.text.contains("native-response"));
        assert!(assistant.text.contains("acceptEdits"), "{}", assistant.text);
        assert!(
            assistant.text.contains("hermes-model"),
            "{}",
            assistant.text
        );
        assert!(
            assistant.text.contains("[Current user message]"),
            "{}",
            assistant.text
        );
        assert_eq!(
            state
                .threads
                .iter()
                .find(|thread| thread.id == thread_id)
                .and_then(|thread| thread.provider.as_deref()),
            Some("hermes")
        );
        drop(state);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn claude_uuid_has_version_and_variant_bits() {
        let id = generate_uuid_v4();
        let parts: Vec<&str> = id.split('-').collect();
        assert_eq!(parts.len(), 5);
        assert_eq!(parts[2].chars().next(), Some('4'));
        assert!(matches!(
            parts[3].chars().next(),
            Some('8' | '9' | 'a' | 'b' | 'A' | 'B')
        ));
    }

    #[test]
    fn parses_resumed_thread_turns_without_paginated_items_api() {
        let turns = vec![json!({
            "id": "turn-1",
            "startedAt": 1_700_000_000_i64,
            "items": [
                {
                    "id": "user-1",
                    "type": "userMessage",
                    "content": [{ "type": "text", "text": "Hello" }]
                },
                {
                    "id": "assistant-1",
                    "type": "agentMessage",
                    "text": "Hi there"
                }
            ]
        })];
        let items = parse_thread_turns("thread-1", &turns);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].kind, "userMessage");
        assert_eq!(items[0].text, "Hello");
        assert_eq!(items[0].created_at_ms, Some(1_700_000_000_000.0));
        assert_eq!(items[1].kind, "assistantMessage");
        assert_eq!(items[1].text, "Hi there");
    }

    #[test]
    #[ignore = "requires a real local Codex CLI and network access"]
    fn live_codex_bootstrap_and_open_thread() {
        let manager = AgentManager::new(Some(PathBuf::from(r"D:\Rust_Project\Code-IDE")), None);
        let mut manager = manager;
        let boot = manager
            .bootstrap(Some(r"D:\Rust_Project\Code-IDE".to_string()), None)
            .expect("bootstrap");
        assert!(boot.available, "Codex unavailable: {:?}", boot.error);
        assert!(!boot.models.is_empty());
        assert!(
            boot.models
                .iter()
                .any(|model| model.id == boot.default_model)
        );
        if let Some(thread) = boot.threads.first().map(|thread| thread.id.clone()) {
            let session = manager.open_thread(&thread).expect("open thread");
            assert_eq!(session.thread_id.as_deref(), Some(thread.as_str()));
        }
        manager.shutdown();
    }

    #[test]
    fn terminal_dynamic_tools_are_registered() {
        let tools = terminal_dynamic_tools();
        let names: Vec<&str> = tools
            .as_array()
            .expect("tool list")
            .iter()
            .filter_map(|tool| tool.get("name").and_then(Value::as_str))
            .collect();
        for expected in [
            "terminal_exec",
            "terminal_create",
            "terminal_read",
            "terminal_write",
            "terminal_resize",
            "terminal_list",
            "terminal_kill",
        ] {
            assert!(
                names.contains(&expected),
                "missing terminal tool: {expected}"
            );
        }
    }

    #[test]
    fn maps_thread_status_and_title() {
        let raw = json!({
            "id": "t1",
            "preview": "Fix the login bug",
            "cwd": "D:/repo",
            "status": { "type": "active", "activeFlags": ["waitingOnApproval"] },
            "updatedAt": 1700000000,
            "createdAt": 1699990000
        });
        let thread = parse_thread(&raw);
        assert_eq!(thread.title, "Fix the login bug");
        assert_eq!(thread.status, "needs_you");
    }

    #[test]
    fn maps_codex_permission_profiles_to_app_server_controls() {
        assert_eq!(
            codex_permission_plan(Some("requestApproval"), None, None),
            CodexPermissionPlan {
                sandbox: "workspace-write",
                approval_policy: "on-request",
                approvals_reviewer: "user",
            }
        );
        assert_eq!(
            codex_permission_plan(Some("approveForMe"), None, None),
            CodexPermissionPlan {
                sandbox: "workspace-write",
                approval_policy: "on-request",
                approvals_reviewer: "auto_review",
            }
        );
        assert_eq!(
            codex_permission_plan(Some("fullAccess"), None, None),
            CodexPermissionPlan {
                sandbox: "danger-full-access",
                approval_policy: "never",
                approvals_reviewer: "user",
            }
        );
    }

    #[test]
    fn maps_claude_permission_profiles_to_cli_modes() {
        let manual = claude_permission_plan(Some("manual"), None, None);
        assert_eq!(manual.permission_mode, "default");
        assert!(!manual.allowed_tools.contains("Edit"));
        assert!(!manual.allowed_tools.contains("Bash"));

        let accept = claude_permission_plan(Some("acceptEdits"), None, None);
        assert_eq!(accept.permission_mode, "acceptEdits");
        assert!(accept.allowed_tools.contains("Edit"));
        assert!(!accept.allowed_tools.contains("Bash"));

        let plan = claude_permission_plan(Some("plan"), None, None);
        assert_eq!(plan.permission_mode, "plan");
        assert!(!plan.allowed_tools.split(',').any(|tool| tool == "Write"));

        let auto = claude_permission_plan(Some("auto"), None, None);
        assert_eq!(auto.permission_mode, "auto");
        assert!(auto.allowed_tools.contains("Bash"));

        let ultracode = claude_permission_plan(Some("ultracode"), None, None);
        assert_eq!(ultracode.permission_mode, "bypassPermissions");
        assert!(ultracode.allowed_tools.contains("WebSearch"));
    }
}
