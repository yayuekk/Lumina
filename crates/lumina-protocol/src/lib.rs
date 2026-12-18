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
pub struct GitChangedFile {
    pub path: String,
    pub old_path: Option<String>,
    /// added | modified | deleted | renamed
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
    pub binary: bool,
    pub truncated: bool,
    /// Unified diff hunk body (starting at `@@`), without git file headers.
    pub diff: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct GitWorktreeEntry {
    pub path: String,
    pub branch: String,
    pub head: String,
    pub is_main: bool,
    pub bare: bool,
    pub detached: bool,
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct WorkspaceGitChanges {
    pub available: bool,
    pub error: Option<String>,
    pub root: Option<String>,
    pub branch: String,
    pub base_ref: Option<String>,
    pub branches: Vec<String>,
    pub local_branches: Vec<String>,
    pub worktrees: Vec<GitWorktreeEntry>,
    pub additions: u32,
    pub deletions: u32,
    pub files: Vec<GitChangedFile>,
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

/// The owner of an interactive terminal session. Agent sessions are isolated from
/// user sessions unless the user explicitly takes them over in the UI.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub enum TerminalOwner {
    User,
    Agent,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct TerminalSessionInfo {
    pub id: String,
    pub title: String,
    pub owner: TerminalOwner,
    pub shell: String,
    pub cwd: Option<String>,
    pub cols: u16,
    pub rows: u16,
    pub running: bool,
    pub exit_code: Option<i32>,
    pub created_at_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct TerminalCreateResult {
    pub session: TerminalSessionInfo,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct TerminalReadResult {
    pub session_id: String,
    pub data: String,
    pub next_seq: u64,
    pub running: bool,
    pub exit_code: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct TerminalExecResult {
    pub session_id: String,
    pub command: String,
    pub output: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub canceled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    content = "data",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub enum TerminalSessionEvent {
    Created {
        session: TerminalSessionInfo,
    },
    Data {
        session_id: String,
        seq: u64,
        data: String,
    },
    Title {
        session_id: String,
        title: String,
    },
    Exit {
        session_id: String,
        exit_code: Option<i32>,
        canceled: bool,
    },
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

#[derive(Debug, Clone, Serialize, Deserialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct PluginEngines {
    pub lumina: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct PluginDebuggerContribution {
    pub id: String,
    pub name: String,
    pub adapter: String,
    pub languages: Vec<String>,
    pub extensions: Vec<String>,
    pub supports_launch: bool,
    pub supports_attach: bool,
    pub default_request: String,
    pub default_stop_on_entry: bool,
    pub program_template: Option<String>,
    pub adapter_command: Vec<String>,
    pub adapter_env: Vec<DebugEnvVar>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct PluginContributes {
    pub commands: Vec<String>,
    pub debuggers: Vec<PluginDebuggerContribution>,
    pub languages: Vec<String>,
    pub project_detectors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default = "default_protocol_version")]
    pub protocol_version: String,
    pub description: String,
    pub runtime: String,
    pub main: String,
    pub activation_events: Vec<String>,
    pub permissions: Vec<String>,
    #[serde(default)]
    pub contributes: PluginContributes,
    #[serde(default)]
    pub engines: PluginEngines,
}

fn default_protocol_version() -> String {
    "1".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct PluginSummary {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub runtime: String,
    pub activated: bool,
    pub debugger_count: u32,
    pub permissions: Vec<String>,
    pub error: Option<String>,
    /// default | custom | official
    pub category: String,
    pub install_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct PluginBootstrap {
    pub plugins: Vec<PluginSummary>,
    pub debuggers: Vec<PluginDebuggerContribution>,
}
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugConfiguration {
    pub id: String,
    pub name: String,
    /// launch | attach
    pub request: String,
    pub adapter: String,
    pub program: Option<String>,
    pub cwd: Option<String>,
    pub args: Vec<String>,
    pub env: Vec<DebugEnvVar>,
    pub stop_on_entry: bool,
    pub adapter_command: Option<String>,
    pub adapter_args: Vec<String>,
    #[serde(default)]
    pub adapter_env: Vec<DebugEnvVar>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugEnvVar {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugBreakpoint {
    pub id: String,
    pub source_path: String,
    pub line: u32,
    pub column: Option<u32>,
    pub condition: Option<String>,
    pub hit_condition: Option<String>,
    pub log_message: Option<String>,
    pub verified: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugThread {
    pub id: i64,
    pub name: String,
    pub stopped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugSource {
    pub name: String,
    pub path: Option<String>,
    pub line: u32,
    pub column: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugStackFrame {
    pub id: i64,
    pub thread_id: i64,
    pub name: String,
    pub source: Option<DebugSource>,
    pub line: u32,
    pub column: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugScope {
    pub name: String,
    pub variables_reference: i64,
    pub expensive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugVariable {
    pub name: String,
    pub value: String,
    pub kind: Option<String>,
    pub variables_reference: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugOutputEntry {
    pub category: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugSessionSnapshot {
    pub session_id: Option<String>,
    /// idle | launching | configuring | running | stopped | terminated | failed
    pub status: String,
    pub configuration: Option<DebugConfiguration>,
    pub capabilities: Vec<String>,
    pub threads: Vec<DebugThread>,
    pub active_thread_id: Option<i64>,
    pub stack_frames: Vec<DebugStackFrame>,
    pub active_frame_id: Option<i64>,
    pub scopes: Vec<DebugScope>,
    pub variables: Vec<DebugVariable>,
    pub breakpoints: Vec<DebugBreakpoint>,
    pub output: Vec<DebugOutputEntry>,
    pub error: Option<String>,
}

impl Default for DebugSessionSnapshot {
    fn default() -> Self {
        Self {
            session_id: None,
            status: "idle".to_string(),
            configuration: None,
            capabilities: Vec::new(),
            threads: Vec::new(),
            active_thread_id: None,
            stack_frames: Vec::new(),
            active_frame_id: None,
            scopes: Vec::new(),
            variables: Vec::new(),
            breakpoints: Vec::new(),
            output: Vec::new(),
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    content = "data",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub enum DebugEvent {
    Session {
        session: DebugSessionSnapshot,
    },
    Output {
        session_id: String,
        category: String,
        text: String,
    },
    Breakpoints {
        breakpoints: Vec<DebugBreakpoint>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct DebugBootstrap {
    pub available: bool,
    pub error: Option<String>,
    pub adapter: String,
    pub adapter_label: String,
    pub supports_launch: bool,
    pub supports_attach: bool,
    pub configurations: Vec<DebugConfiguration>,
    pub debuggers: Vec<PluginDebuggerContribution>,
}

impl Default for DebugBootstrap {
    fn default() -> Self {
        Self {
            available: true,
            error: None,
            adapter: "mock".to_string(),
            adapter_label: "Mock DAP".to_string(),
            supports_launch: true,
            supports_attach: false,
            debuggers: Vec::new(),
            configurations: vec![DebugConfiguration {
                id: "mock-launch".to_string(),
                name: "Mock DAP: Current File".to_string(),
                request: "launch".to_string(),
                adapter: "mock".to_string(),
                program: Some("${file}".to_string()),
                cwd: Some("${workspace}".to_string()),
                args: vec![],
                env: vec![],
                stop_on_entry: true,
                adapter_command: None,
                adapter_args: Vec::new(),
                adapter_env: Vec::new(),
            }],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct GeneralSettings {
    pub language: String,
    pub startup: String,
    pub auto_update: bool,
    pub update_channel: String,
    pub restore_session: bool,
    pub workspace_trust: bool,
    pub telemetry: bool,
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            language: "English".to_string(),
            startup: "restoreLastWorkspace".to_string(),
            auto_update: true,
            update_channel: "stable".to_string(),
            restore_session: true,
            workspace_trust: true,
            telemetry: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AppearanceSettings {
    pub theme: String,
    pub accent: String,
    pub density: String,
    pub ui_font: String,
    pub ui_font_size: f32,
    pub ui_scale: f32,
    pub reduced_motion: bool,
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            theme: "charcoal".to_string(),
            accent: "orange".to_string(),
            density: "compact".to_string(),
            ui_font: "Inter".to_string(),
            ui_font_size: 13.0,
            ui_scale: 100.0,
            reduced_motion: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct EditorSettings {
    pub font_size: f32,
    pub font_family: String,
    pub line_height: f32,
    pub word_wrap: bool,
    pub ligatures: bool,
    pub tab_size: u32,
    pub font_smoothing: bool,
    pub minimap: bool,
    pub breadcrumbs: bool,
    pub render_whitespace: bool,
    pub auto_save: String,
    pub format_on_save: bool,
    pub trim_whitespace: bool,
}

impl Default for EditorSettings {
    fn default() -> Self {
        Self {
            font_size: 14.0,
            font_family: "Fira Code".to_string(),
            line_height: 1.6,
            word_wrap: false,
            ligatures: true,
            tab_size: 2,
            font_smoothing: true,
            minimap: false,
            breadcrumbs: true,
            render_whitespace: false,
            auto_save: "afterDelay".to_string(),
            format_on_save: true,
            trim_whitespace: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct TerminalSettings {
    pub font_size: f32,
    pub font_family: String,
    pub cursor_blink: bool,
    pub scrollback: u32,
    pub shell: String,
    pub start_directory: String,
    pub cursor_style: String,
    pub reveal_on_launch: bool,
}

impl Default for TerminalSettings {
    fn default() -> Self {
        Self {
            font_size: 12.0,
            font_family: "Cascadia Code".to_string(),
            cursor_blink: true,
            scrollback: 5000,
            shell: "auto".to_string(),
            start_directory: "workspaceRoot".to_string(),
            cursor_style: "bar".to_string(),
            reveal_on_launch: false,
        }
    }
}

/// Per-agent configuration stored in the Rust core. `id` matches the agent
/// identifier used by the sidebar and future orchestration workers.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentConfig {
    pub id: String,
    pub name: String,
    pub role: String,
    pub enabled: bool,
    pub model: String,
    pub fallback_model: String,
    pub reasoning_effort: String,
    pub tool_access: String,
    pub context_window: String,
    pub memory: bool,
    pub stream_responses: bool,
    pub isolation: String,
    pub approval_policy: String,
    pub budget: String,
    pub instructions: String,
}

impl Default for AgentConfig {
    fn default() -> Self {
        Self {
            id: "scout".to_string(),
            name: "Scout".to_string(),
            role: "Bug triage & investigation".to_string(),
            enabled: true,
            model: "".to_string(),
            fallback_model: "automatic".to_string(),
            reasoning_effort: "high".to_string(),
            tool_access: "askBeforeChanges".to_string(),
            context_window: "workspaceOpenFiles".to_string(),
            memory: true,
            stream_responses: true,
            isolation: "gitWorktree".to_string(),
            approval_policy: "alwaysAsk".to_string(),
            budget: "noLimit".to_string(),
            instructions: "You are working in this workspace. Prefer small, reviewable edits. Run tests before proposing a diff.".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentEnvironmentVariable {
    pub key: String,
    pub value: String,
}

impl Default for AgentEnvironmentVariable {
    fn default() -> Self {
        Self {
            key: String::new(),
            value: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentProviderProfile {
    pub provider: String,
    pub enabled: bool,
    /// Optional executable or command override. Empty means automatic PATH discovery.
    pub executable: String,
    /// Extra arguments passed to the local runtime before LUMINA's protocol arguments.
    pub arguments: Vec<String>,
    /// Environment overrides applied only to this Agent's runtime process.
    pub environment: Vec<AgentEnvironmentVariable>,
    /// Optional agent-specific home/config directory.
    pub config_dir: String,
    /// Model selected for new conversations with this Agent. Empty uses runtime default.
    pub default_model: String,
    pub reasoning_effort: String,
    pub permission_mode: String,
}

impl Default for AgentProviderProfile {
    fn default() -> Self {
        Self {
            provider: "codex".to_string(),
            enabled: true,
            executable: String::new(),
            arguments: Vec::new(),
            environment: Vec::new(),
            config_dir: String::new(),
            default_model: String::new(),
            reasoning_effort: "high".to_string(),
            permission_mode: "requestApproval".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentRuntimeDetection {
    pub provider: String,
    pub label: String,
    pub configured_command: String,
    pub resolved_path: Option<String>,
    pub available: bool,
    pub version: Option<String>,
    /// automatic | override | disabled | missing
    pub source: String,
    pub error: Option<String>,
}

impl Default for AgentRuntimeDetection {
    fn default() -> Self {
        Self {
            provider: "codex".to_string(),
            label: "Codex".to_string(),
            configured_command: "codex".to_string(),
            resolved_path: None,
            available: false,
            version: None,
            source: "missing".to_string(),
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentSettings {
    pub provider: String,
    pub project_roots: Vec<String>,
    pub default_agent: String,
    pub parallel_workers: u32,
    pub retry_failed_runs: u32,
    pub timeout_minutes: u32,
    pub auto_approve: bool,
    /// Runtime permission profile for Codex chats (requestApproval, approveForMe, fullAccess).
    pub codex_permission_mode: String,
    /// Runtime permission profile for Claude Code chats (manual, acceptEdits, plan, auto, ultracode).
    pub claude_permission_mode: String,
    /// Per-provider reasoning effort and permission defaults for all supported agents.
    pub provider_profiles: Vec<AgentProviderProfile>,
    pub agents: Vec<AgentConfig>,
}

impl Default for AgentSettings {
    fn default() -> Self {
        Self {
            provider: "codex".to_string(),
            project_roots: Vec::new(),
            default_agent: "scout".to_string(),
            parallel_workers: 3,
            retry_failed_runs: 2,
            timeout_minutes: 15,
            auto_approve: false,
            codex_permission_mode: "requestApproval".to_string(),
            claude_permission_mode: "manual".to_string(),
            provider_profiles: Vec::new(),
            agents: vec![],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct ModelSettings {
    pub anthropic_enabled: bool,
    pub openai_enabled: bool,
    pub local_enabled: bool,
    pub default_model: String,
    pub fallback_on_error: bool,
    pub send_context: bool,
    pub local_endpoint: String,
}

impl Default for ModelSettings {
    fn default() -> Self {
        Self {
            anthropic_enabled: true,
            openai_enabled: true,
            local_enabled: false,
            default_model: "auto".to_string(),
            fallback_on_error: true,
            send_context: true,
            local_endpoint: "http://localhost:11434".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct PermissionSettings {
    pub file_access: String,
    pub terminal_commands: String,
    pub network_requests: String,
    pub secrets: String,
    pub plugin_access: String,
    pub clipboard_read: bool,
    pub clipboard_history: bool,
    pub audit_log: bool,
    pub retention: String,
}

impl Default for PermissionSettings {
    fn default() -> Self {
        Self {
            file_access: "ask".to_string(),
            terminal_commands: "ask".to_string(),
            network_requests: "ask".to_string(),
            secrets: "alwaysAsk".to_string(),
            plugin_access: "workspaceOnly".to_string(),
            clipboard_read: true,
            clipboard_history: false,
            audit_log: true,
            retention: "30d".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct ShortcutSettings {
    pub keymap: String,
    pub conflict_policy: String,
    pub show_hints: bool,
}

impl Default for ShortcutSettings {
    fn default() -> Self {
        Self {
            keymap: "lumina".to_string(),
            conflict_policy: "warn".to_string(),
            show_hints: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AdvancedSettings {
    pub log_level: String,
    pub hardware_acceleration: bool,
    pub proxy_mode: String,
    pub proxy_url: String,
    pub cache_path: String,
    pub share_diagnostics: bool,
}

impl Default for AdvancedSettings {
    fn default() -> Self {
        Self {
            log_level: "info".to_string(),
            hardware_acceleration: true,
            proxy_mode: "system".to_string(),
            proxy_url: "http://localhost:7890".to_string(),
            cache_path: "App data / cache".to_string(),
            share_diagnostics: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AppSettings {
    pub layout: LayoutSettings,
    pub brightness: f32,
    pub general: GeneralSettings,
    pub appearance: AppearanceSettings,
    pub editor: EditorSettings,
    pub terminal: TerminalSettings,
    pub agent: AgentSettings,
    pub orchestrate: OrchestrateSettings,
    pub models: ModelSettings,
    pub permissions: PermissionSettings,
    pub shortcuts: ShortcutSettings,
    pub advanced: AdvancedSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            layout: LayoutSettings::default(),
            brightness: 1.0,
            general: GeneralSettings::default(),
            appearance: AppearanceSettings::default(),
            editor: EditorSettings::default(),
            terminal: TerminalSettings::default(),
            agent: AgentSettings::default(),
            orchestrate: OrchestrateSettings::default(),
            models: ModelSettings::default(),
            permissions: PermissionSettings::default(),
            shortcuts: ShortcutSettings::default(),
            advanced: AdvancedSettings::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentModel {
    pub id: String,
    pub display_name: String,
    pub is_default: bool,
    pub default_effort: String,
    pub supported_efforts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentThread {
    pub id: String,
    pub title: String,
    pub preview: String,
    pub cwd: Option<String>,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    pub provider: Option<String>,
    /// idle | running | needs_you | not_loaded | system_error
    pub status: String,
    #[serde(default)]
    pub pinned: bool,
    pub updated_at: f64,
    pub created_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentFileChange {
    pub path: String,
    pub kind: String,
    pub diff: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentItem {
    pub id: String,
    pub thread_id: String,
    pub turn_id: Option<String>,
    /// userMessage | assistantMessage | reasoning | plan | commandExecution | fileChange | mcpToolCall | activity | error
    pub kind: String,
    /// inProgress | completed | failed | declined | interrupted
    pub status: String,
    pub title: String,
    pub text: String,
    pub detail: Option<String>,
    pub command: Option<String>,
    pub cwd: Option<String>,
    pub output: Option<String>,
    pub exit_code: Option<i32>,
    pub duration_ms: Option<f64>,
    pub changes: Vec<AgentFileChange>,
    pub tool_name: Option<String>,
    pub server_name: Option<String>,
    pub created_at_ms: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentPlanStep {
    pub step: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentApproval {
    pub request_id: String,
    pub thread_id: String,
    pub turn_id: Option<String>,
    pub item_id: Option<String>,
    /// commandExecution | fileChange | permissions | userInput | mcpElicitation | unknown
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub command: Option<String>,
    pub cwd: Option<String>,
    pub reason: Option<String>,
    pub question_id: Option<String>,
    pub question: Option<String>,
    pub options: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentSessionSnapshot {
    pub thread_id: Option<String>,
    pub thread: Option<AgentThread>,
    pub items: Vec<AgentItem>,
    pub active_turn_id: Option<String>,
    pub pending_approvals: Vec<AgentApproval>,
    pub diff: Option<String>,
    pub plan: Vec<AgentPlanStep>,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    pub cwd: Option<String>,
    pub running: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct AgentBootstrap {
    pub available: bool,
    pub error: Option<String>,
    pub codex_binary: Option<String>,
    pub provider: String,
    pub provider_label: String,
    pub default_model: String,
    pub default_effort: String,
    pub models: Vec<AgentModel>,
    pub threads: Vec<AgentThread>,
    pub workspace_root: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    content = "data"
)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub enum AgentEvent {
    ThreadList {
        threads: Vec<AgentThread>,
    },
    ThreadUpdated {
        thread: AgentThread,
    },
    Session {
        session: AgentSessionSnapshot,
    },
    ItemUpserted {
        item: AgentItem,
    },
    ItemDelta {
        thread_id: String,
        turn_id: Option<String>,
        item_id: String,
        target: String,
        delta: String,
    },
    TurnStarted {
        thread_id: String,
        turn_id: String,
    },
    TurnCompleted {
        thread_id: String,
        turn_id: String,
        status: String,
        error: Option<String>,
    },
    ApprovalRequested {
        approval: AgentApproval,
    },
    ApprovalResolved {
        request_id: String,
        decision: Option<String>,
    },
    DiffUpdated {
        thread_id: String,
        diff: String,
    },
    PlanUpdated {
        thread_id: String,
        explanation: Option<String>,
        steps: Vec<AgentPlanStep>,
    },
    Warning {
        thread_id: Option<String>,
        message: String,
    },
    Error {
        thread_id: Option<String>,
        message: String,
    },
}

impl AgentEvent {
    pub fn thread_id(&self) -> Option<String> {
        match self {
            AgentEvent::ThreadList { .. } => None,
            AgentEvent::ThreadUpdated { thread } => Some(thread.id.clone()),
            AgentEvent::Session { session } => session.thread_id.clone(),
            AgentEvent::ItemUpserted { item } => Some(item.thread_id.clone()),
            AgentEvent::ItemDelta { thread_id, .. } => Some(thread_id.clone()),
            AgentEvent::TurnStarted { thread_id, .. } => Some(thread_id.clone()),
            AgentEvent::TurnCompleted { thread_id, .. } => Some(thread_id.clone()),
            AgentEvent::ApprovalRequested { approval } => Some(approval.thread_id.clone()),
            AgentEvent::ApprovalResolved { .. } => None,
            AgentEvent::DiffUpdated { thread_id, .. } => Some(thread_id.clone()),
            AgentEvent::PlanUpdated { thread_id, .. } => Some(thread_id.clone()),
            AgentEvent::Warning { thread_id, .. } => thread_id.clone(),
            AgentEvent::Error { thread_id, .. } => thread_id.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestratePaneState {
    pub id: String,
    pub tabs: Vec<String>,
    pub active_tab: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestratePaneLayout {
    /// single | columns | rows | quad
    pub mode: String,
    pub ratio: f32,
    pub panes: Vec<OrchestratePaneState>,
}

impl Default for OrchestratePaneLayout {
    fn default() -> Self {
        Self {
            mode: "single".to_string(),
            ratio: 0.5,
            panes: vec![OrchestratePaneState {
                id: "main".to_string(),
                tabs: vec![
                    "fleet".to_string(),
                    "topics".to_string(),
                    "bots".to_string(),
                    "worktrees".to_string(),
                    "review".to_string(),
                    "design".to_string(),
                ],
                active_tab: "fleet".to_string(),
            }],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct BotProfile {
    pub id: String,
    pub name: String,
    pub purpose: String,
    pub avatar_tone: String,
    pub provider: String,
    pub model: String,
    pub reasoning_effort: String,
    pub permission_mode: String,
    pub project_root: String,
    /// Markdown persona stored alongside a bot's workspace.
    pub soul: String,
    /// Markdown memory passed to every bot run and editable by the user.
    pub memory: String,
    pub enabled: bool,
    pub schedule_enabled: bool,
    pub schedule_interval_minutes: u32,
    pub schedule_prompt: String,
    pub sources: Vec<String>,
}

impl Default for BotProfile {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            purpose: String::new(),
            avatar_tone: "lead".to_string(),
            provider: "codex".to_string(),
            model: String::new(),
            reasoning_effort: "high".to_string(),
            permission_mode: "requestApproval".to_string(),
            project_root: String::new(),
            soul: String::new(),
            memory: String::new(),
            enabled: false,
            schedule_enabled: false,
            schedule_interval_minutes: 1440,
            schedule_prompt: String::new(),
            sources: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateMachine {
    pub id: String,
    pub name: String,
    /// ssh | cloud
    pub kind: String,
    pub host: String,
    pub user: String,
    pub port: u16,
    pub remote_root: String,
    pub worktree_root: String,
    /// unknown | checking | online | offline
    pub status: String,
    pub detail: String,
    pub last_checked_at: f64,
}

impl Default for OrchestrateMachine {
    fn default() -> Self {
        Self {
            id: "ssh-host".to_string(),
            name: "Remote host".to_string(),
            kind: "ssh".to_string(),
            host: String::new(),
            user: String::new(),
            port: 22,
            remote_root: String::new(),
            worktree_root: String::new(),
            status: "unknown".to_string(),
            detail: "Not checked yet".to_string(),
            last_checked_at: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateSettings {
    pub layout: OrchestratePaneLayout,
    pub selected_machine_id: String,
    pub worktree_root: String,
    pub project_roots: Vec<String>,
    pub selected_project_root: String,
    pub bots: Vec<BotProfile>,
    pub machines: Vec<OrchestrateMachine>,
}

impl Default for OrchestrateSettings {
    fn default() -> Self {
        Self {
            layout: OrchestratePaneLayout::default(),
            selected_machine_id: "local".to_string(),
            worktree_root: String::new(),
            project_roots: Vec::new(),
            selected_project_root: String::new(),
            bots: Vec::new(),
            machines: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestratePlanStep {
    pub id: String,
    pub title: String,
    /// done | active | todo | blocked
    pub status: String,
    pub owner: String,
    pub meta: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateActivity {
    pub id: String,
    pub kind: String,
    pub text: String,
    pub time: String,
    pub worker_id: Option<String>,
    pub created_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateWorker {
    pub id: String,
    pub name: String,
    /// implement | test | review | custom
    pub role: String,
    pub provider: String,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    pub permission_mode: Option<String>,
    /// queued | running | needs_you | paused | done | failed
    pub status: String,
    pub progress: u32,
    pub task: String,
    pub instructions: String,
    pub summary: Option<String>,
    pub error: Option<String>,
    pub worktree_id: Option<String>,
    #[serde(default)]
    pub topic_id: Option<String>,
    pub branch: String,
    pub worktree_path: Option<String>,
    pub machine_id: String,
    pub session_id: Option<String>,
    pub additions: u32,
    pub deletions: u32,
    pub transcript: Vec<AgentItem>,
    pub pending_approvals: Vec<AgentApproval>,
    pub started_at: Option<f64>,
    pub finished_at: Option<f64>,
    pub updated_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateRun {
    pub id: String,
    pub title: String,
    pub prompt: String,
    /// running | paused | needs_you | completed | failed
    pub status: String,
    pub lead_provider: String,
    pub lead_message: String,
    pub machine_id: String,
    #[serde(default)]
    pub topic_id: Option<String>,
    pub is_sample: bool,
    pub plan: Vec<OrchestratePlanStep>,
    pub workers: Vec<OrchestrateWorker>,
    pub activities: Vec<OrchestrateActivity>,
    pub created_at: f64,
    pub updated_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateWorktree {
    pub id: String,
    pub name: String,
    pub branch: String,
    pub path: String,
    pub repo_root: String,
    pub base_ref: String,
    pub machine_id: String,
    pub machine_label: String,
    pub worker_id: Option<String>,
    pub run_id: Option<String>,
    #[serde(default)]
    pub topic_id: Option<String>,
    /// queued | running | needs_you | paused | done | failed | clean | dirty | merged | error
    pub status: String,
    /// unknown | clean | dirty | merged | error
    #[serde(default = "default_worktree_git_status")]
    pub git_status: String,
    pub additions: u32,
    pub deletions: u32,
    pub changed_files: u32,
    pub is_main: bool,
    pub created_at: f64,
    pub updated_at: f64,
}

fn default_worktree_git_status() -> String {
    "unknown".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct BotWorkItem {
    pub id: String,
    pub bot_id: String,
    /// manual | github | linear | slack | schedule | webhook
    pub source: String,
    pub title: String,
    pub prompt: String,
    pub external_url: Option<String>,
    /// queued | running | needs_you | completed | failed
    pub status: String,
    pub run_id: Option<String>,
    #[serde(default)]
    pub topic_id: Option<String>,
    pub summary: Option<String>,
    pub created_at: f64,
    pub updated_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateReviewComment {
    pub id: String,
    pub worktree_id: String,
    pub worker_id: Option<String>,
    pub file_path: String,
    pub start_line: Option<u32>,
    pub line_number: u32,
    pub body: String,
    pub resolved: bool,
    pub sent_at: Option<f64>,
    pub created_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateTopic {
    pub id: String,
    pub parent_id: Option<String>,
    pub root_id: String,
    /// main | subtopic
    pub kind: String,
    pub title: String,
    pub description: String,
    /// open | running | needs_you | done | blocked | paused | failed
    pub status: String,
    pub color: String,
    pub sort_order: i32,
    pub collapsed: bool,
    pub provider: String,
    pub model: String,
    pub reasoning_effort: String,
    pub permission_mode: String,
    pub project_root: String,
    pub session_id: Option<String>,
    pub summary: String,
    pub memory_ids: Vec<String>,
    pub transcript: Vec<AgentItem>,
    pub pending_approvals: Vec<AgentApproval>,
    pub created_at: f64,
    pub updated_at: f64,
    pub last_active_at: Option<f64>,
}

impl Default for OrchestrateTopic {
    fn default() -> Self {
        Self {
            id: String::new(),
            parent_id: None,
            root_id: String::new(),
            kind: "main".to_string(),
            title: String::new(),
            description: String::new(),
            status: "open".to_string(),
            color: "#3b82f6".to_string(),
            sort_order: 0,
            collapsed: false,
            provider: "codex".to_string(),
            model: String::new(),
            reasoning_effort: "high".to_string(),
            permission_mode: "requestApproval".to_string(),
            project_root: String::new(),
            session_id: None,
            summary: String::new(),
            memory_ids: Vec::new(),
            transcript: Vec::new(),
            pending_approvals: Vec::new(),
            created_at: 0.0,
            updated_at: 0.0,
            last_active_at: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateMemory {
    pub id: String,
    pub source_key: Option<String>,
    pub content: String,
    pub content_hash: String,
    /// decision | preference | fact | summary | openQuestion | note
    pub kind: String,
    /// global | branch | topic
    pub scope: String,
    pub topic_id: Option<String>,
    pub root_id: Option<String>,
    pub source_topic_title: Option<String>,
    pub importance: i32,
    pub pinned: bool,
    pub tags: Vec<String>,
    pub use_count: u32,
    pub created_at: f64,
    pub updated_at: f64,
    pub last_used_at: Option<f64>,
}

impl Default for OrchestrateMemory {
    fn default() -> Self {
        Self {
            id: String::new(),
            source_key: None,
            content: String::new(),
            content_hash: String::new(),
            kind: "note".to_string(),
            scope: "branch".to_string(),
            topic_id: None,
            root_id: None,
            source_topic_title: None,
            importance: 3,
            pinned: false,
            tags: Vec::new(),
            use_count: 0,
            created_at: 0.0,
            updated_at: 0.0,
            last_used_at: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateSnapshot {
    pub available: bool,
    pub error: Option<String>,
    pub active_run_id: Option<String>,
    pub runs: Vec<OrchestrateRun>,
    pub worktrees: Vec<OrchestrateWorktree>,
    pub bot_items: Vec<BotWorkItem>,
    pub machines: Vec<OrchestrateMachine>,
    pub review_comments: Vec<OrchestrateReviewComment>,
    #[serde(default)]
    pub topics: Vec<OrchestrateTopic>,
    #[serde(default)]
    pub topic_memories: Vec<OrchestrateMemory>,
    pub updated_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub struct OrchestrateDesignPage {
    pub url: Option<String>,
    pub html: String,
    pub title: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    content = "data"
)]
#[ts(export, export_to = "../../../apps/desktop/src/core/generated/")]
pub enum OrchestrateEvent {
    Snapshot {
        snapshot: OrchestrateSnapshot,
    },
    RunUpdated {
        run: OrchestrateRun,
    },
    WorkerUpdated {
        run_id: String,
        worker: OrchestrateWorker,
    },
    WorktreeUpdated {
        worktree: OrchestrateWorktree,
    },
    BotItemUpdated {
        item: BotWorkItem,
    },
    TopicUpdated {
        topic: OrchestrateTopic,
    },
    MemoriesUpdated {
        memories: Vec<OrchestrateMemory>,
    },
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
    WorkspaceGitChanges {
        cwd: Option<String>,
        base: Option<String>,
    },
    WorkspaceRemoveGitWorktree {
        repo_root: String,
        path: String,
        force: Option<bool>,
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
    TerminalCreate {
        cwd: Option<String>,
        shell: Option<String>,
        cols: u16,
        rows: u16,
        owner: TerminalOwner,
        title: Option<String>,
    },
    TerminalWrite {
        session_id: String,
        data: String,
    },
    TerminalResize {
        session_id: String,
        cols: u16,
        rows: u16,
    },
    TerminalKill {
        session_id: String,
    },
    TerminalList,
    TerminalRead {
        session_id: String,
        after_seq: Option<u64>,
        max_bytes: Option<u32>,
    },
    TerminalExec {
        session_id: Option<String>,
        cwd: Option<String>,
        command: String,
        timeout_ms: Option<u64>,
        owner: TerminalOwner,
    },
    TerminalTakeOver {
        session_id: String,
    },
    SettingsGet,
    SettingsSet {
        settings: AppSettings,
    },
    AgentBootstrap {
        cwd: Option<String>,
        #[serde(default)]
        provider: Option<String>,
    },
    AgentListThreads {
        cwd: Option<String>,
        #[serde(default)]
        provider: Option<String>,
    },
    /// Lists the models exposed by one provider runtime without switching the active Agent.
    AgentListModels {
        #[serde(default)]
        provider: Option<String>,
    },
    AgentOpenThread {
        thread_id: String,
    },
    AgentSendMessage {
        thread_id: Option<String>,
        text: String,
        cwd: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        #[serde(default)]
        provider: Option<String>,
        #[serde(default)]
        instructions: Option<String>,
        #[serde(default)]
        tool_access: Option<String>,
        #[serde(default)]
        approval_policy: Option<String>,
        /// Provider-specific runtime permission profile selected in Code/Agent mode.
        #[serde(default)]
        permission_mode: Option<String>,
    },
    AgentInterrupt {
        thread_id: String,
        turn_id: String,
    },
    AgentDeleteThread {
        thread_id: String,
    },
    AgentRenameThread {
        thread_id: String,
        name: String,
    },
    AgentPinThread {
        thread_id: String,
        pinned: bool,
    },
    AgentRespondApproval {
        request_id: String,
        decision: Option<String>,
        answer: Option<String>,
    },
    AgentDetectRuntime {
        provider: String,
    },
    OrchestrateGet,
    OrchestrateTopicCreate {
        title: String,
        description: Option<String>,
        parent_id: Option<String>,
        provider: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        permission_mode: Option<String>,
        project_root: Option<String>,
    },
    OrchestrateTopicUpdate {
        topic_id: String,
        title: Option<String>,
        description: Option<String>,
        status: Option<String>,
        parent_id: Option<String>,
        collapsed: Option<bool>,
        provider: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        permission_mode: Option<String>,
    },
    OrchestrateTopicDelete {
        topic_id: String,
    },
    OrchestrateTopicMove {
        topic_id: String,
        parent_id: Option<String>,
        before_id: Option<String>,
        after_id: Option<String>,
    },
    OrchestrateTopicMessage {
        topic_id: String,
        text: String,
    },
    OrchestrateTopicStop {
        topic_id: String,
    },
    OrchestrateTopicRespondApproval {
        topic_id: String,
        request_id: String,
        decision: Option<String>,
        answer: Option<String>,
    },
    OrchestrateTopicMerge {
        topic_id: String,
    },
    OrchestrateTopicAttachWorktree {
        topic_id: String,
        worktree_id: String,
    },
    OrchestrateTopicDetachWorktree {
        topic_id: Option<String>,
        worktree_id: String,
    },
    OrchestrateMemoryCreate {
        content: String,
        kind: Option<String>,
        scope: Option<String>,
        topic_id: Option<String>,
        importance: Option<i32>,
        pinned: Option<bool>,
        tags: Option<Vec<String>>,
    },
    OrchestrateMemoryUpdate {
        memory_id: String,
        content: Option<String>,
        kind: Option<String>,
        scope: Option<String>,
        topic_id: Option<String>,
        importance: Option<i32>,
        pinned: Option<bool>,
        tags: Option<Vec<String>>,
    },
    OrchestrateMemoryDelete {
        memory_id: String,
    },
    OrchestrateStart {
        prompt: String,
        title: Option<String>,
        provider: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        permission_mode: Option<String>,
        machine_id: Option<String>,
        project_root: Option<String>,
        worker_count: Option<u32>,
        topic_id: Option<String>,
    },
    OrchestrateAddWorker {
        run_id: Option<String>,
        prompt: String,
        name: Option<String>,
        role: Option<String>,
        provider: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        permission_mode: Option<String>,
        machine_id: Option<String>,
        base_ref: Option<String>,
    },
    OrchestrateCreateWorktree {
        name: String,
        base_ref: Option<String>,
        branch_mode: Option<String>,
        branch_name: Option<String>,
        machine_id: Option<String>,
        repo_root: Option<String>,
        provider: Option<String>,
        prompt: Option<String>,
        topic_id: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        permission_mode: Option<String>,
    },
    OrchestrateRemoveWorktree {
        worktree_id: String,
        force: Option<bool>,
    },
    OrchestrateMergeWorktree {
        worktree_id: String,
        target_ref: Option<String>,
    },
    OrchestrateCreatePr {
        worktree_id: String,
        title: String,
        body: String,
    },
    /// Stage and commit the worktree, optionally pushing the branch to its origin.
    OrchestrateCommitWorktree {
        worktree_id: String,
        message: String,
        push: bool,
    },
    /// Read actionable failing checks and requested review changes from the current GitHub PR.
    /// When `send_to_worker` is true, an attached worker receives the feedback as a follow-up.
    OrchestratePullRequestFeedback {
        worktree_id: String,
        send_to_worker: bool,
    },
    OrchestrateWorkerMessage {
        run_id: String,
        worker_id: String,
        text: String,
    },
    OrchestrateWorkerStop {
        run_id: String,
        worker_id: String,
    },
    OrchestrateWorkerRetry {
        run_id: String,
        worker_id: String,
    },
    OrchestrateRemoveWorker {
        run_id: String,
        worker_id: String,
    },
    OrchestrateRespondApproval {
        request_id: String,
        decision: Option<String>,
        answer: Option<String>,
    },
    OrchestrateSetPaused {
        run_id: Option<String>,
        paused: bool,
    },
    OrchestrateBotAsk {
        bot_id: String,
        prompt: String,
        source: Option<String>,
        title: Option<String>,
        external_url: Option<String>,
        topic_id: Option<String>,
    },
    OrchestrateBotRunItem {
        bot_id: String,
        item_id: String,
    },
    OrchestrateBotTick,
    OrchestrateMachineCheck {
        machine_id: String,
    },
    OrchestrateReviewAddComment {
        worktree_id: String,
        worker_id: Option<String>,
        file_path: String,
        start_line: Option<u32>,
        line_number: u32,
        body: String,
    },
    OrchestrateReviewRemoveComment {
        comment_id: String,
    },
    OrchestrateReviewResolveComment {
        comment_id: String,
        resolved: bool,
    },
    OrchestrateReviewSend {
        worktree_id: String,
        worker_id: Option<String>,
        run_id: Option<String>,
        extra_text: Option<String>,
    },
    OrchestrateWorktreeDiff {
        worktree_id: String,
    },
    OrchestrateDesignLoad {
        url: Option<String>,
        html: Option<String>,
    },
    PluginBootstrap,
    PluginInstall {
        path: String,
    },
    PluginRemove {
        id: String,
    },
    DebugBootstrap,
    DebugSessionGet,
    DebugStart {
        configuration: Option<DebugConfiguration>,
        source_path: Option<String>,
    },
    DebugStop,
    DebugContinue {
        thread_id: Option<i64>,
    },
    DebugPause {
        thread_id: Option<i64>,
    },
    DebugStepOver {
        thread_id: Option<i64>,
    },
    DebugStepIn {
        thread_id: Option<i64>,
    },
    DebugStepOut {
        thread_id: Option<i64>,
    },
    DebugSetBreakpoint {
        source_path: String,
        line: u32,
        condition: Option<String>,
    },
    DebugRemoveBreakpoint {
        breakpoint_id: String,
    },
    DebugSelectFrame {
        frame_id: i64,
    },
    DebugEvaluate {
        expression: String,
        frame_id: Option<i64>,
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
    WorkspaceGitChanges(WorkspaceGitChanges),
    Document(DocumentSnapshot),
    EditApplied(ApplyEditsResult),
    Saved(SaveDocumentResult),
    Closed,
    TerminalStarted(TerminalRunResult),
    TerminalCreated(TerminalCreateResult),
    TerminalSession(TerminalSessionInfo),
    TerminalList(Vec<TerminalSessionInfo>),
    TerminalRead(TerminalReadResult),
    TerminalExec(TerminalExecResult),
    Settings(AppSettings),
    AgentBootstrap(AgentBootstrap),
    AgentThreads(Vec<AgentThread>),
    AgentSession(AgentSessionSnapshot),
    AgentThread(AgentThread),
    AgentResponded,
    AgentRuntime(AgentRuntimeDetection),
    AgentModels(Vec<AgentModel>),
    Orchestrate(OrchestrateSnapshot),
    OrchestrateDesign(OrchestrateDesignPage),
    PluginBootstrap(PluginBootstrap),
    DebugBootstrap(DebugBootstrap),
    DebugSession(DebugSessionSnapshot),
    DebugBreakpoints(Vec<DebugBreakpoint>),
    DebugEvaluated(String),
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

    #[test]
    fn agent_events_serialize_as_camel_case_tagged_union() {
        let event = AgentEvent::TurnCompleted {
            thread_id: "t1".into(),
            turn_id: "u1".into(),
            status: "completed".into(),
            error: None,
        };
        let value = serde_json::to_value(&event).unwrap();
        assert_eq!(value["kind"], "turnCompleted");
        assert_eq!(value["data"]["threadId"], "t1");
        assert_eq!(value["data"]["turnId"], "u1");
    }
}
