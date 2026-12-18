use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use lumina_protocol::{
    AgentEvent, AgentItem, AgentProviderProfile, AppSettings, BotProfile, BotWorkItem, CoreError,
    CoreRequest, CoreResponse, GitChangedFile, OrchestrateActivity, OrchestrateDesignPage,
    OrchestrateEvent, OrchestrateMachine, OrchestrateMemory, OrchestratePlanStep,
    OrchestrateReviewComment, OrchestrateRun, OrchestrateSettings, OrchestrateSnapshot,
    OrchestrateTopic, OrchestrateWorker, OrchestrateWorktree, WorkspaceGitChanges,
};

use crate::agent::AgentManager;
use crate::git_changes::{collect_workspace_changes, parse_unified_patch};
use crate::topic_memory;

pub type OrchestrateEventSink = Arc<dyn Fn(OrchestrateEvent) + Send + Sync + 'static>;
type SinkRef = Arc<Mutex<Option<OrchestrateEventSink>>>;
type StoreRef = Arc<Mutex<PersistedOrchestration>>;

const MAX_ACTIVITIES: usize = 120;
const MAX_TRANSCRIPT_ITEMS: usize = 80;
const MAX_ITEM_TEXT: usize = 16_000;
const MAX_BOT_MEMORY: usize = 24_000;

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct MachineStatusRecord {
    status: String,
    detail: String,
    last_checked_at: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedOrchestration {
    active_run_id: Option<String>,
    runs: Vec<OrchestrateRun>,
    worktrees: Vec<OrchestrateWorktree>,
    bot_items: Vec<BotWorkItem>,
    review_comments: Vec<OrchestrateReviewComment>,
    bot_schedule_state: HashMap<String, f64>,
    machine_status: HashMap<String, MachineStatusRecord>,
    next_run_seq: u64,
    next_worktree_seq: u64,
    next_item_seq: u64,
    next_comment_seq: u64,
    #[serde(default)]
    topics: Vec<OrchestrateTopic>,
    #[serde(default)]
    topic_memories: Vec<OrchestrateMemory>,
}

impl Default for PersistedOrchestration {
    fn default() -> Self {
        Self {
            active_run_id: None,
            runs: Vec::new(),
            worktrees: Vec::new(),
            bot_items: Vec::new(),
            review_comments: Vec::new(),
            bot_schedule_state: HashMap::new(),
            machine_status: HashMap::new(),
            next_run_seq: 0,
            next_worktree_seq: 0,
            next_item_seq: 0,
            next_comment_seq: 0,
            topics: Vec::new(),
            topic_memories: Vec::new(),
        }
    }
}

#[derive(Debug, Clone)]
enum WorkerCommand {
    Message(String),
    Stop,
    RespondApproval {
        request_id: String,
        decision: Option<String>,
        answer: Option<String>,
    },
    Shutdown,
}

#[derive(Debug, Clone)]
enum WorkerSignal {
    Agent(AgentEvent),
    Command(WorkerCommand),
}

#[derive(Debug, Clone)]
struct WorktreePlacement {
    repo_root: String,
    path: String,
    branch: String,
    base_ref: String,
    machine: OrchestrateMachine,
    machine_label: String,
}

#[derive(Debug, Clone)]
struct StartOptions {
    prompt: String,
    title: Option<String>,
    provider: Option<String>,
    model: Option<String>,
    reasoning_effort: Option<String>,
    permission_mode: Option<String>,
    machine_id: Option<String>,
    project_root: Option<String>,
    worker_count: u32,
    instructions: Option<String>,
    single_worker_name: Option<String>,
    bot_id: Option<String>,
    base_ref: Option<String>,
    worktree_branch_name: Option<String>,
    reuse_existing_branch: bool,
    topic_id: Option<String>,
}

pub struct OrchestrateManager {
    state_path: PathBuf,
    store: StoreRef,
    sink: SinkRef,
    workers: HashMap<String, mpsc::Sender<WorkerSignal>>,
    default_cwd: Option<PathBuf>,
}

impl OrchestrateManager {
    pub fn new(state_path: PathBuf, default_cwd: Option<PathBuf>) -> Self {
        let mut data = load_state(&state_path);
        let sample_run_ids: HashSet<String> = data
            .runs
            .iter()
            .filter(|run| run.is_sample || run.id == "sample-auth")
            .map(|run| run.id.clone())
            .collect();
        let removed_samples = !sample_run_ids.is_empty();
        if removed_samples {
            data.runs.retain(|run| !sample_run_ids.contains(&run.id));
            let sample_worktree_ids: HashSet<String> = data
                .worktrees
                .iter()
                .filter(|worktree| {
                    worktree
                        .run_id
                        .as_ref()
                        .is_some_and(|run_id| sample_run_ids.contains(run_id))
                })
                .map(|worktree| worktree.id.clone())
                .collect();
            data.worktrees.retain(|worktree| {
                worktree
                    .run_id
                    .as_ref()
                    .is_none_or(|run_id| !sample_run_ids.contains(run_id))
            });
            data.bot_items.retain(|item| {
                item.run_id
                    .as_ref()
                    .is_none_or(|run_id| !sample_run_ids.contains(run_id))
            });
            data.review_comments.retain(|comment| {
                !sample_worktree_ids.contains(&comment.worktree_id)
                    && !sample_run_ids.contains(&comment.worktree_id)
            });
        }
        if data
            .active_run_id
            .as_ref()
            .map(|id| !data.runs.iter().any(|run| &run.id == id))
            .unwrap_or(true)
        {
            data.active_run_id = data.runs.first().map(|run| run.id.clone());
        }
        let mut persist = removed_samples;
        for run in &mut data.runs {
            let now = now_ms();
            let mut interrupted_workers = Vec::new();
            for worker in &mut run.workers {
                if matches!(worker.status.as_str(), "running" | "queued" | "needs_you") {
                    worker.status = "paused".to_string();
                    worker.error = Some("Interrupted when LUMINA closed.".to_string());
                    worker.pending_approvals.clear();
                    worker.finished_at = Some(now);
                    worker.updated_at = now;
                    interrupted_workers.push(worker.id.clone());
                    persist = true;
                }
            }
            for worker_id in interrupted_workers {
                set_plan_owner_status(&mut run.plan, &worker_id, "paused");
            }
            let previous_status = run.status.clone();
            recalc_run_status(run);
            if run.status != previous_status {
                persist = true;
            }
        }
        if reconcile_worktree_statuses(&mut data) {
            persist = true;
        }
        for topic in &mut data.topics {
            if matches!(topic.status.as_str(), "running" | "queued" | "needs_you") {
                topic.status = "paused".to_string();
                topic.pending_approvals.clear();
                topic.updated_at = now_ms();
                persist = true;
            }
        }
        let store = Arc::new(Mutex::new(data));
        if persist {
            persist_store(&state_path, &store);
        }
        Self {
            state_path,
            store,
            sink: Arc::new(Mutex::new(None)),
            workers: HashMap::new(),
            default_cwd,
        }
    }

    pub fn set_sink(&mut self, sink: OrchestrateEventSink) {
        if let Ok(mut guard) = self.sink.lock() {
            *guard = Some(sink);
        }
    }

    pub fn set_default_cwd(&mut self, cwd: Option<PathBuf>) {
        self.default_cwd = cwd;
    }

    pub fn shutdown(&mut self) {
        for (_, tx) in self.workers.drain() {
            let _ = tx.send(WorkerSignal::Command(WorkerCommand::Shutdown));
        }
    }

    pub fn snapshot(&self, settings: &AppSettings) -> OrchestrateSnapshot {
        let mut data = self
            .store
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default();
        for topic in &mut data.topics {
            let provider = normalize_provider(Some(&topic.provider), &settings.agent.provider);
            topic.provider = provider.clone();
            topic.reasoning_effort = crate::agent::normalize_agent_effort_for_provider(
                &topic.provider,
                &topic.reasoning_effort,
            );
            topic.permission_mode =
                crate::agent::normalize_agent_permission(&topic.provider, &topic.permission_mode);
        }
        let now = now_ms();
        for run in &mut data.runs {
            recalc_run_status(run);
            for activity in &mut run.activities {
                activity.time = relative_time(activity.created_at, now);
            }
        }
        reconcile_worktree_statuses(&mut data);
        let mut machines = vec![local_machine()];
        for machine in &settings.orchestrate.machines {
            let mut projected = machine.clone();
            if let Some(live) = data.machine_status.get(&machine.id) {
                projected.status = live.status.clone();
                projected.detail = live.detail.clone();
                projected.last_checked_at = live.last_checked_at;
            }
            if projected.status.trim().is_empty() {
                projected.status = "unknown".to_string();
            }
            if projected.detail.trim().is_empty() {
                projected.detail = host_detail(&projected);
            }
            machines.push(projected);
        }
        OrchestrateSnapshot {
            available: true,
            error: None,
            active_run_id: data.active_run_id,
            runs: data.runs,
            worktrees: data.worktrees,
            bot_items: data.bot_items,
            machines,
            review_comments: data.review_comments,
            topics: data.topics,
            topic_memories: data.topic_memories,
            updated_at: now,
        }
    }

    pub fn handle(
        &mut self,
        request: CoreRequest,
        settings: &AppSettings,
        workspace_root: Option<String>,
    ) -> Result<CoreResponse, CoreError> {
        match request {
            CoreRequest::OrchestrateGet => Ok(CoreResponse::Orchestrate(self.snapshot(settings))),
            CoreRequest::OrchestrateTopicCreate {
                title,
                description,
                parent_id,
                provider,
                model,
                reasoning_effort,
                permission_mode,
                project_root,
            } => {
                self.create_topic(
                    settings,
                    workspace_root.as_deref(),
                    title,
                    description,
                    parent_id,
                    provider,
                    model,
                    reasoning_effort,
                    permission_mode,
                    project_root,
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicUpdate {
                topic_id,
                title,
                description,
                status,
                parent_id,
                collapsed,
                provider,
                model,
                reasoning_effort,
                permission_mode,
            } => {
                self.update_topic(
                    settings,
                    &topic_id,
                    title,
                    description,
                    status,
                    parent_id,
                    collapsed,
                    provider,
                    model,
                    reasoning_effort,
                    permission_mode,
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicDelete { topic_id } => {
                self.delete_topic(settings, &topic_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicMove {
                topic_id,
                parent_id,
                before_id,
                after_id,
            } => {
                self.move_topic(settings, &topic_id, parent_id, before_id, after_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicMessage { topic_id, text } => {
                self.send_topic_message(settings, &topic_id, &text)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicStop { topic_id } => {
                self.stop_topic(settings, &topic_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicRespondApproval {
                topic_id,
                request_id,
                decision,
                answer,
            } => {
                self.respond_topic_approval(settings, &topic_id, &request_id, decision, answer)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicMerge { topic_id } => {
                self.merge_topic(settings, &topic_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicAttachWorktree {
                topic_id,
                worktree_id,
            } => {
                self.attach_topic_worktree(settings, &topic_id, &worktree_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateTopicDetachWorktree {
                topic_id,
                worktree_id,
            } => {
                self.detach_topic_worktree(settings, topic_id.as_deref(), &worktree_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateMemoryCreate {
                content,
                kind,
                scope,
                topic_id,
                importance,
                pinned,
                tags,
            } => {
                self.create_memory(
                    settings, content, kind, scope, topic_id, importance, pinned, tags,
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateMemoryUpdate {
                memory_id,
                content,
                kind,
                scope,
                topic_id,
                importance,
                pinned,
                tags,
            } => {
                self.update_memory(
                    settings, &memory_id, content, kind, scope, topic_id, importance, pinned, tags,
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateMemoryDelete { memory_id } => {
                self.delete_memory(settings, &memory_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateStart {
                prompt,
                title,
                provider,
                model,
                reasoning_effort,
                permission_mode,
                machine_id,
                project_root,
                worker_count,
                topic_id,
            } => {
                let options = StartOptions {
                    prompt,
                    title,
                    provider,
                    model,
                    reasoning_effort,
                    permission_mode,
                    machine_id,
                    project_root,
                    worker_count: worker_count.unwrap_or(3),
                    instructions: None,
                    single_worker_name: None,
                    bot_id: None,
                    base_ref: None,
                    worktree_branch_name: None,
                    reuse_existing_branch: false,
                    topic_id,
                };
                let _ = self.start_run(settings, workspace_root, options)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateAddWorker {
                run_id,
                prompt,
                name,
                role,
                provider,
                model,
                reasoning_effort,
                permission_mode,
                machine_id,
                base_ref,
            } => {
                self.add_worker(
                    settings,
                    workspace_root,
                    run_id,
                    prompt,
                    name,
                    role,
                    provider,
                    model,
                    reasoning_effort,
                    permission_mode,
                    machine_id,
                    base_ref,
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateCreateWorktree {
                name,
                base_ref,
                branch_mode,
                branch_name,
                machine_id,
                repo_root,
                provider,
                prompt,
                topic_id,
                model,
                reasoning_effort,
                permission_mode,
            } => {
                self.create_worktree_request(
                    settings,
                    workspace_root,
                    name,
                    base_ref,
                    branch_mode,
                    branch_name,
                    machine_id,
                    repo_root,
                    provider,
                    prompt,
                    topic_id,
                    model,
                    reasoning_effort,
                    permission_mode,
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateRemoveWorktree { worktree_id, force } => {
                self.remove_worktree(settings, &worktree_id, force.unwrap_or(false))?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateMergeWorktree {
                worktree_id,
                target_ref,
            } => {
                self.merge_worktree(settings, &worktree_id, target_ref.as_deref())?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateCreatePr {
                worktree_id,
                title,
                body,
            } => {
                self.create_pr(settings, &worktree_id, &title, &body)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateCommitWorktree {
                worktree_id,
                message,
                push,
            } => {
                self.commit_worktree(settings, &worktree_id, &message, push)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestratePullRequestFeedback {
                worktree_id,
                send_to_worker,
            } => {
                self.pull_request_feedback(settings, &worktree_id, send_to_worker)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateWorkerMessage {
                run_id,
                worker_id,
                text,
            } => {
                self.send_worker_message(settings, &run_id, &worker_id, &text)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateWorkerStop { run_id, worker_id } => {
                self.stop_worker(settings, &run_id, &worker_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateWorkerRetry { run_id, worker_id } => {
                self.retry_worker(settings, &run_id, &worker_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateRemoveWorker { run_id, worker_id } => {
                self.remove_worker(settings, &run_id, &worker_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateRespondApproval {
                request_id,
                decision,
                answer,
            } => {
                self.respond_approval(settings, &request_id, decision, answer)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateSetPaused { run_id, paused } => {
                self.set_paused(settings, run_id.as_deref(), paused)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateBotAsk {
                bot_id,
                prompt,
                source,
                title,
                external_url,
                topic_id,
            } => {
                self.ask_bot(
                    settings,
                    workspace_root,
                    &bot_id,
                    prompt,
                    source,
                    title,
                    external_url,
                    topic_id,
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateBotRunItem { bot_id, item_id } => {
                self.run_bot_item(settings, workspace_root, &bot_id, &item_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateBotTick => {
                self.tick_bots(settings, workspace_root)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateMachineCheck { machine_id } => {
                self.check_machine(settings, &machine_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateReviewAddComment {
                worktree_id,
                worker_id,
                file_path,
                start_line,
                line_number,
                body,
            } => {
                self.add_review_comment(
                    settings,
                    worktree_id,
                    worker_id,
                    file_path,
                    start_line,
                    line_number,
                    body,
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateReviewRemoveComment { comment_id } => {
                self.remove_review_comment(settings, &comment_id)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateReviewResolveComment {
                comment_id,
                resolved,
            } => {
                self.resolve_review_comment(settings, &comment_id, resolved)?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateReviewSend {
                worktree_id,
                worker_id,
                run_id,
                extra_text,
            } => {
                self.send_review(
                    settings,
                    &worktree_id,
                    worker_id.as_deref(),
                    run_id.as_deref(),
                    extra_text.as_deref(),
                )?;
                Ok(CoreResponse::Orchestrate(self.snapshot(settings)))
            }
            CoreRequest::OrchestrateWorktreeDiff { worktree_id } => {
                let changes = self.worktree_diff(settings, &worktree_id)?;
                Ok(CoreResponse::WorkspaceGitChanges(changes))
            }
            CoreRequest::OrchestrateDesignLoad { url, html } => Ok(
                CoreResponse::OrchestrateDesign(load_design_page(url, html)?),
            ),
            _ => Err(CoreError::new(
                "orchestrateRoute",
                "Unsupported orchestration request",
            )),
        }
    }
}

impl OrchestrateManager {
    #[allow(clippy::too_many_arguments)]
    fn create_topic(
        &mut self,
        settings: &AppSettings,
        workspace_root: Option<&str>,
        title: String,
        description: Option<String>,
        parent_id: Option<String>,
        provider: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        permission_mode: Option<String>,
        project_root: Option<String>,
    ) -> Result<(), CoreError> {
        let title = title.trim().to_string();
        if title.is_empty() {
            return Err(CoreError::new(
                "topicTitleRequired",
                "Topic title is required.",
            ));
        }
        let parent_id = parent_id
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        let provider = normalize_provider(provider.as_deref(), &settings.agent.provider);
        let profile = settings
            .agent
            .provider_profiles
            .iter()
            .find(|profile| profile.provider == provider)
            .cloned()
            .unwrap_or_else(|| AgentProviderProfile {
                provider: provider.clone(),
                ..AgentProviderProfile::default()
            });
        let model = model
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| {
                let configured = profile.default_model.trim();
                if configured.is_empty() {
                    crate::agent::agent_default_model_id(&provider).to_string()
                } else {
                    configured.to_string()
                }
            });
        let requested_effort = reasoning_effort
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| profile.reasoning_effort.trim().to_string());
        let effort =
            crate::agent::normalize_agent_effort_for_provider(&provider, &requested_effort);
        let permission = resolve_permission(&provider, permission_mode.as_deref(), settings);
        let project_root = project_root
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .or_else(|| {
                let selected = settings.orchestrate.selected_project_root.trim();
                (!selected.is_empty()).then(|| selected.to_string())
            })
            .or_else(|| {
                workspace_root
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty())
            })
            .or_else(|| {
                self.default_cwd
                    .as_ref()
                    .map(|path| path.to_string_lossy().into_owned())
            })
            .unwrap_or_default();
        let mut data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        if let Some(parent_id) = parent_id.as_deref() {
            if !data.topics.iter().any(|topic| topic.id == parent_id) {
                return Err(CoreError::new(
                    "topicParentMissing",
                    "Parent topic no longer exists.",
                ));
            }
        }
        let existing_ids: HashSet<String> =
            data.topics.iter().map(|topic| topic.id.clone()).collect();
        let mut id = format!("topic-{}-{}", now_ms() as u64, data.topics.len() + 1);
        let mut seq = data.topics.len() + 2;
        while existing_ids.contains(&id) {
            id = format!("topic-{}-{seq}", now_ms() as u64);
            seq += 1;
        }
        let parent = parent_id
            .as_deref()
            .and_then(|parent_id| data.topics.iter().find(|topic| topic.id == parent_id))
            .cloned();
        let root_id = parent
            .as_ref()
            .map(|topic| topic.root_id.clone())
            .unwrap_or_else(|| id.clone());
        let kind = if parent.is_some() { "subtopic" } else { "main" };
        let sibling_count = data
            .topics
            .iter()
            .filter(|topic| topic.parent_id == parent_id)
            .count();
        let sort_order = data
            .topics
            .iter()
            .filter(|topic| topic.parent_id == parent_id)
            .map(|topic| topic.sort_order)
            .max()
            .unwrap_or(-1)
            + 1;
        let now = now_ms();
        let topic = OrchestrateTopic {
            id,
            parent_id,
            root_id,
            kind: kind.to_string(),
            title,
            description: description
                .map(|value| value.trim().to_string())
                .unwrap_or_default(),
            status: "open".to_string(),
            color: TOPIC_COLORS[sibling_count % TOPIC_COLORS.len()].to_string(),
            sort_order,
            collapsed: false,
            provider,
            model,
            reasoning_effort: effort,
            permission_mode: permission,
            project_root,
            session_id: None,
            summary: String::new(),
            memory_ids: Vec::new(),
            transcript: Vec::new(),
            pending_approvals: Vec::new(),
            created_at: now,
            updated_at: now,
            last_active_at: Some(now),
        };
        data.topics.push(topic);
        drop(data);
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn update_topic(
        &mut self,
        settings: &AppSettings,
        topic_id: &str,
        title: Option<String>,
        description: Option<String>,
        status: Option<String>,
        parent_id: Option<String>,
        collapsed: Option<bool>,
        provider: Option<String>,
        model: Option<String>,
        reasoning_effort: Option<String>,
        permission_mode: Option<String>,
    ) -> Result<(), CoreError> {
        let mut data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let index = data
            .topics
            .iter()
            .position(|topic| topic.id == topic_id)
            .ok_or_else(|| CoreError::new("topicMissing", "Topic no longer exists."))?;
        let mut next_parent = data.topics[index].parent_id.clone();
        let mut next_root = data.topics[index].root_id.clone();
        let mut parent_changed = false;
        if let Some(requested_parent) = parent_id {
            let requested_parent = requested_parent.trim().to_string();
            if !requested_parent.is_empty() && requested_parent != topic_id {
                let parent = data
                    .topics
                    .iter()
                    .find(|topic| topic.id == requested_parent)
                    .cloned()
                    .ok_or_else(|| {
                        CoreError::new("topicParentMissing", "Parent topic no longer exists.")
                    })?;
                let descendants = topic_descendant_ids(&data.topics, topic_id);
                if descendants.iter().any(|id| id == &requested_parent) {
                    return Err(CoreError::new(
                        "topicCycle",
                        "A topic cannot move under its own subtopic.",
                    ));
                }
                next_parent = Some(parent.id);
                next_root = parent.root_id;
                parent_changed = true;
            }
        }
        let previous_provider = data.topics[index].provider.clone();
        let next_provider =
            provider.map(|value| normalize_provider(Some(&value), &previous_provider));
        let target_provider = next_provider
            .clone()
            .unwrap_or_else(|| previous_provider.clone());
        let target_profile = settings
            .agent
            .provider_profiles
            .iter()
            .find(|profile| profile.provider == target_provider)
            .cloned()
            .unwrap_or_else(|| lumina_protocol::AgentProviderProfile {
                provider: target_provider.clone(),
                ..lumina_protocol::AgentProviderProfile::default()
            });
        {
            let topic = &mut data.topics[index];
            if let Some(value) = title {
                let value = value.trim().to_string();
                if !value.is_empty() {
                    topic.title = value;
                }
            }
            if let Some(value) = description {
                topic.description = value.trim().to_string();
            }
            if let Some(value) = status {
                let normalized = value.trim();
                if matches!(
                    normalized,
                    "open" | "running" | "needs_you" | "done" | "blocked" | "paused" | "failed"
                ) {
                    topic.status = normalized.to_string();
                }
            }
            if let Some(value) = collapsed {
                topic.collapsed = value;
            }
            if let Some(value) = next_provider {
                if value != topic.provider {
                    topic.provider = value;
                    topic.session_id = None;
                    topic.pending_approvals.clear();
                    topic.model = if target_profile.default_model.trim().is_empty() {
                        crate::agent::agent_default_model_id(&topic.provider).to_string()
                    } else {
                        target_profile.default_model.trim().to_string()
                    };
                    topic.reasoning_effort = crate::agent::normalize_agent_effort_for_provider(
                        &topic.provider,
                        &target_profile.reasoning_effort,
                    );
                    topic.permission_mode = crate::agent::normalize_agent_permission(
                        &topic.provider,
                        &target_profile.permission_mode,
                    );
                }
            }
            if let Some(value) = model {
                topic.model = value.trim().to_string();
            }
            if let Some(value) = reasoning_effort {
                let value = value.trim();
                if !value.is_empty() {
                    topic.reasoning_effort =
                        crate::agent::normalize_agent_effort_for_provider(&topic.provider, value);
                }
            }
            if let Some(value) = permission_mode {
                let value = value.trim();
                if !value.is_empty() {
                    topic.permission_mode =
                        crate::agent::normalize_agent_permission(&topic.provider, value);
                }
            }
            topic.reasoning_effort = crate::agent::normalize_agent_effort_for_provider(
                &topic.provider,
                &topic.reasoning_effort,
            );
            topic.permission_mode =
                crate::agent::normalize_agent_permission(&topic.provider, &topic.permission_mode);
            if parent_changed {
                topic.parent_id = next_parent.clone();
                topic.root_id = next_root.clone();
                topic.kind = if next_parent.is_some() {
                    "subtopic".to_string()
                } else {
                    "main".to_string()
                };
            }
            topic.updated_at = now_ms();
        }
        if parent_changed {
            let descendants = topic_descendant_ids(&data.topics, topic_id);
            for topic in &mut data.topics {
                if descendants.iter().any(|id| id == &topic.id) {
                    topic.root_id = next_root.clone();
                }
            }
        }
        drop(data);
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn delete_topic(&mut self, settings: &AppSettings, topic_id: &str) -> Result<(), CoreError> {
        let _ = settings;
        let removed_ids: HashSet<String> = {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            let ids = topic_descendant_ids(&data.topics, topic_id);
            let removed: HashSet<String> = ids.into_iter().collect();
            if removed.is_empty() {
                return Err(CoreError::new("topicMissing", "Topic no longer exists."));
            }
            data.topics.retain(|topic| !removed.contains(&topic.id));
            for memory in &mut data.topic_memories {
                if let Some(memory_topic) = memory.topic_id.as_deref() {
                    if removed.contains(memory_topic) {
                        if memory.kind == "summary" && memory.source_key.is_some() {
                            memory.source_key = None;
                        }
                        memory.topic_id = None;
                    }
                }
            }
            for worktree in &mut data.worktrees {
                if worktree
                    .topic_id
                    .as_deref()
                    .is_some_and(|topic_id| removed.contains(topic_id))
                {
                    worktree.topic_id = None;
                    worktree.updated_at = now_ms();
                }
            }
            for run in &mut data.runs {
                if run
                    .topic_id
                    .as_deref()
                    .is_some_and(|topic_id| removed.contains(topic_id))
                {
                    run.topic_id = None;
                }
                for worker in &mut run.workers {
                    if worker
                        .topic_id
                        .as_deref()
                        .is_some_and(|topic_id| removed.contains(topic_id))
                    {
                        worker.topic_id = None;
                    }
                }
            }
            removed
        };
        for id in &removed_ids {
            if let Some(tx) = self.workers.remove(&topic_key(id)) {
                let _ = tx.send(WorkerSignal::Command(WorkerCommand::Shutdown));
            }
        }
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn move_topic(
        &mut self,
        settings: &AppSettings,
        topic_id: &str,
        parent_id: Option<String>,
        before_id: Option<String>,
        after_id: Option<String>,
    ) -> Result<(), CoreError> {
        let _ = settings;
        let mut data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let index = data
            .topics
            .iter()
            .position(|topic| topic.id == topic_id)
            .ok_or_else(|| CoreError::new("topicMissing", "Topic no longer exists."))?;
        let next_parent = parent_id
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        if let Some(parent_id) = next_parent.as_deref() {
            if parent_id == topic_id
                || topic_descendant_ids(&data.topics, topic_id)
                    .iter()
                    .any(|id| id == parent_id)
            {
                return Err(CoreError::new(
                    "topicCycle",
                    "A topic cannot move under its own subtopic.",
                ));
            }
            if !data.topics.iter().any(|topic| topic.id == parent_id) {
                return Err(CoreError::new(
                    "topicParentMissing",
                    "Parent topic no longer exists.",
                ));
            }
        }
        let next_root = next_parent
            .as_deref()
            .and_then(|parent_id| data.topics.iter().find(|topic| topic.id == parent_id))
            .map(|parent| parent.root_id.clone())
            .unwrap_or_else(|| topic_id.to_string());
        {
            let topic = &mut data.topics[index];
            topic.parent_id = next_parent.clone();
            topic.root_id = next_root.clone();
            topic.kind = if next_parent.is_some() {
                "subtopic".to_string()
            } else {
                "main".to_string()
            };
            topic.updated_at = now_ms();
        }
        let descendants = topic_descendant_ids(&data.topics, topic_id);
        for topic in &mut data.topics {
            if descendants.iter().any(|id| id == &topic.id) {
                topic.root_id = next_root.clone();
            }
        }
        let mut siblings: Vec<String> = data
            .topics
            .iter()
            .filter(|topic| topic.id != topic_id && topic.parent_id == next_parent)
            .collect::<Vec<_>>()
            .into_iter()
            .map(|topic| topic.id.clone())
            .collect();
        siblings.sort_by(|left, right| {
            let a = data.topics.iter().find(|topic| &topic.id == left);
            let b = data.topics.iter().find(|topic| &topic.id == right);
            a.map(|topic| topic.sort_order)
                .unwrap_or(0)
                .cmp(&b.map(|topic| topic.sort_order).unwrap_or(0))
        });
        let mut insert_index = siblings.len();
        if let Some(before) = before_id.as_deref() {
            if let Some(position) = siblings.iter().position(|id| id == before) {
                insert_index = position;
            }
        } else if let Some(after) = after_id.as_deref() {
            if let Some(position) = siblings.iter().position(|id| id == after) {
                insert_index = position + 1;
            }
        }
        siblings.insert(insert_index, topic_id.to_string());
        for (sort_order, id) in siblings.iter().enumerate() {
            if let Some(topic) = data.topics.iter_mut().find(|topic| &topic.id == id) {
                topic.sort_order = sort_order as i32;
            }
        }
        drop(data);
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn send_topic_message(
        &mut self,
        settings: &AppSettings,
        topic_id: &str,
        text: &str,
    ) -> Result<(), CoreError> {
        let text = text.trim().to_string();
        if text.is_empty() {
            return Err(CoreError::new("emptyMessage", "Message is empty."));
        }
        let topic = {
            let data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.topics
                .iter()
                .find(|topic| topic.id == topic_id)
                .cloned()
                .ok_or_else(|| CoreError::new("topicMissing", "Topic no longer exists."))?
        };
        let key = topic_key(topic_id);
        if let Some(tx) = self.workers.get(&key) {
            if tx
                .send(WorkerSignal::Command(WorkerCommand::Message(text.clone())))
                .is_ok()
            {
                if let Some(updated) = update_topic_record(&self.store, topic_id, |topic| {
                    topic.transcript.push(make_topic_user_item(topic, &text));
                    if topic.transcript.len() > 160 {
                        let excess = topic.transcript.len() - 160;
                        topic.transcript.drain(0..excess);
                    }
                    topic.status = "running".to_string();
                    topic.updated_at = now_ms();
                    topic.last_active_at = Some(now_ms());
                    topic.pending_approvals.clear();
                }) {
                    emit_topic_updated(&self.sink, &updated);
                }
                persist_store(&self.state_path, &self.store);
                return Ok(());
            }
            self.workers.remove(&key);
        }
        let cwd = if !topic.project_root.trim().is_empty() {
            topic.project_root.clone()
        } else if let Some(default_cwd) = &self.default_cwd {
            default_cwd.to_string_lossy().into_owned()
        } else {
            ".".to_string()
        };
        if let Some(updated) = update_topic_record(&self.store, topic_id, |topic| {
            topic.transcript.push(make_topic_user_item(topic, &text));
            if topic.transcript.len() > 160 {
                let excess = topic.transcript.len() - 160;
                topic.transcript.drain(0..excess);
            }
            topic.status = "running".to_string();
            topic.pending_approvals.clear();
            topic.last_active_at = Some(now_ms());
            topic.updated_at = now_ms();
        }) {
            emit_topic_updated(&self.sink, &updated);
        }
        persist_store(&self.state_path, &self.store);
        let (tx, rx) = mpsc::channel::<WorkerSignal>();
        let agent_tx = tx.clone();
        let runtime_profiles = settings.agent.provider_profiles.clone();
        let store = Arc::clone(&self.store);
        let sink = Arc::clone(&self.sink);
        let state_path = self.state_path.clone();
        let thread_topic_id = topic_id.to_string();
        let thread_name = format!("lumina-orch-topic-{topic_id}");
        let spawn_result = thread::Builder::new().name(thread_name).spawn(move || {
            run_topic_thread(
                thread_topic_id,
                cwd,
                topic.provider,
                topic.model,
                topic.reasoning_effort,
                topic.permission_mode,
                runtime_profiles,
                text,
                store,
                sink,
                state_path,
                rx,
                agent_tx,
            );
        });
        if let Err(error) = spawn_result {
            return Err(CoreError::new("topicThread", error.to_string()));
        }
        self.workers.insert(key, tx);
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn stop_topic(&mut self, settings: &AppSettings, topic_id: &str) -> Result<(), CoreError> {
        let _ = settings;
        if let Some(tx) = self.workers.get(&topic_key(topic_id)) {
            let _ = tx.send(WorkerSignal::Command(WorkerCommand::Stop));
        }
        if let Some(updated) = update_topic_record(&self.store, topic_id, |topic| {
            topic.status = "paused".to_string();
            topic.pending_approvals.clear();
            topic.updated_at = now_ms();
        }) {
            emit_topic_updated(&self.sink, &updated);
        }
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn respond_topic_approval(
        &mut self,
        settings: &AppSettings,
        topic_id: &str,
        request_id: &str,
        decision: Option<String>,
        answer: Option<String>,
    ) -> Result<(), CoreError> {
        let _ = settings;
        let tx = self
            .workers
            .get(&topic_key(topic_id))
            .ok_or_else(|| CoreError::new("topicInactive", "The topic thread is not running."))?;
        tx.send(WorkerSignal::Command(WorkerCommand::RespondApproval {
            request_id: request_id.to_string(),
            decision,
            answer,
        }))
        .map_err(|_| CoreError::new("topicInactive", "The topic thread is not running."))?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn create_memory(
        &mut self,
        settings: &AppSettings,
        content: String,
        kind: Option<String>,
        scope: Option<String>,
        topic_id: Option<String>,
        importance: Option<i32>,
        pinned: Option<bool>,
        tags: Option<Vec<String>>,
    ) -> Result<(), CoreError> {
        let _ = settings;
        let content = topic_memory::truncate_chars(content.trim(), 600);
        if content.is_empty() {
            return Err(CoreError::new(
                "memoryContentRequired",
                "Memory content is required.",
            ));
        }
        let kind = normalize_memory_kind(kind.as_deref());
        let scope = normalize_memory_scope(scope.as_deref());
        let hash = topic_memory::content_hash(&content);
        let mut data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        if let Some(existing) = data
            .topic_memories
            .iter_mut()
            .find(|memory| memory.content_hash == hash)
        {
            if let Some(value) = importance {
                existing.importance = value.clamp(1, 5);
            }
            if let Some(value) = pinned {
                existing.pinned = value;
            }
            existing.updated_at = now_ms();
            drop(data);
            persist_store(&self.state_path, &self.store);
            emit_memories_updated(&self.sink, &self.store);
            return Ok(());
        }
        let topic = if scope == "global" {
            None
        } else {
            let topic = topic_id
                .as_deref()
                .and_then(|id| data.topics.iter().find(|topic| topic.id == id))
                .cloned()
                .ok_or_else(|| {
                    CoreError::new("topicMissing", "Memory scope requires an existing topic.")
                })?;
            Some(topic)
        };
        let now = now_ms();
        let memory = OrchestrateMemory {
            id: topic_memory::next_memory_id(),
            source_key: None,
            content,
            content_hash: hash,
            kind: kind.to_string(),
            scope: scope.to_string(),
            topic_id: topic.as_ref().map(|topic| topic.id.clone()),
            root_id: topic.as_ref().map(|topic| topic.root_id.clone()),
            source_topic_title: topic.as_ref().map(|topic| topic.title.clone()),
            importance: importance.unwrap_or(4).clamp(1, 5),
            pinned: pinned.unwrap_or(false),
            tags: tags.unwrap_or_default(),
            use_count: 0,
            created_at: now,
            updated_at: now,
            last_used_at: None,
        };
        data.topic_memories.push(memory);
        drop(data);
        persist_store(&self.state_path, &self.store);
        emit_memories_updated(&self.sink, &self.store);
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn update_memory(
        &mut self,
        settings: &AppSettings,
        memory_id: &str,
        content: Option<String>,
        kind: Option<String>,
        scope: Option<String>,
        topic_id: Option<String>,
        importance: Option<i32>,
        pinned: Option<bool>,
        tags: Option<Vec<String>>,
    ) -> Result<(), CoreError> {
        let _ = settings;
        let mut data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let index = data
            .topic_memories
            .iter()
            .position(|memory| memory.id == memory_id)
            .ok_or_else(|| CoreError::new("memoryMissing", "Memory no longer exists."))?;
        if let Some(content) = content {
            let content = topic_memory::truncate_chars(content.trim(), 600);
            if content.is_empty() {
                return Err(CoreError::new(
                    "memoryContentRequired",
                    "Memory content is required.",
                ));
            }
            let hash = topic_memory::content_hash(&content);
            if data
                .topic_memories
                .iter()
                .enumerate()
                .any(|(i, memory)| i != index && memory.content_hash == hash)
            {
                return Err(CoreError::new(
                    "memoryDuplicate",
                    "An identical memory already exists.",
                ));
            }
            data.topic_memories[index].content = content;
            data.topic_memories[index].content_hash = hash;
        }
        if let Some(kind) = kind {
            data.topic_memories[index].kind = normalize_memory_kind(Some(&kind)).to_string();
        }
        if let Some(scope) = scope {
            let scope = normalize_memory_scope(Some(&scope));
            data.topic_memories[index].scope = scope.to_string();
            if scope == "global" {
                data.topic_memories[index].topic_id = None;
                data.topic_memories[index].root_id = None;
            } else if let Some(topic_id) = topic_id.as_deref() {
                if let Some(topic) = data
                    .topics
                    .iter()
                    .find(|topic| topic.id == topic_id)
                    .cloned()
                {
                    data.topic_memories[index].topic_id = Some(topic.id);
                    data.topic_memories[index].root_id = Some(topic.root_id);
                    data.topic_memories[index].source_topic_title = Some(topic.title);
                }
            }
        } else if let Some(topic_id) = topic_id.as_deref() {
            if let Some(topic) = data
                .topics
                .iter()
                .find(|topic| topic.id == topic_id)
                .cloned()
            {
                data.topic_memories[index].topic_id = Some(topic.id);
                data.topic_memories[index].root_id = Some(topic.root_id);
                data.topic_memories[index].source_topic_title = Some(topic.title);
            }
        }
        if let Some(value) = importance {
            data.topic_memories[index].importance = value.clamp(1, 5);
        }
        if let Some(value) = pinned {
            data.topic_memories[index].pinned = value;
        }
        if let Some(value) = tags {
            data.topic_memories[index].tags = value;
        }
        data.topic_memories[index].updated_at = now_ms();
        drop(data);
        persist_store(&self.state_path, &self.store);
        emit_memories_updated(&self.sink, &self.store);
        Ok(())
    }

    fn delete_memory(&mut self, settings: &AppSettings, memory_id: &str) -> Result<(), CoreError> {
        let _ = settings;
        let mut data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let before = data.topic_memories.len();
        data.topic_memories.retain(|memory| memory.id != memory_id);
        if data.topic_memories.len() == before {
            return Err(CoreError::new("memoryMissing", "Memory no longer exists."));
        }
        drop(data);
        persist_store(&self.state_path, &self.store);
        emit_memories_updated(&self.sink, &self.store);
        Ok(())
    }

    fn merge_topic(&mut self, settings: &AppSettings, topic_id: &str) -> Result<(), CoreError> {
        let _ = settings;
        let mut data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let topic = data
            .topics
            .iter()
            .find(|topic| topic.id == topic_id)
            .cloned()
            .ok_or_else(|| CoreError::new("topicMissing", "Topic no longer exists."))?;
        let parent_id = topic.parent_id.clone().ok_or_else(|| {
            CoreError::new(
                "topicNoParent",
                "The main topic cannot be merged into a parent.",
            )
        })?;
        let _ = topic_memory::merge_topic_to_parent(&mut data.topic_memories, &topic)
            .ok_or_else(|| CoreError::new("topicMergeFailed", "Topic has no summary to merge."))?;
        let now = now_ms();
        if let Some(child) = data.topics.iter_mut().find(|item| item.id == topic_id) {
            child.status = "done".to_string();
            child.updated_at = now;
        }
        if let Some(parent) = data.topics.iter_mut().find(|item| item.id == parent_id) {
            parent
                .transcript
                .push(topic_memory::make_merge_notice_item(&topic));
            if parent.transcript.len() > 160 {
                let excess = parent.transcript.len() - 160;
                parent.transcript.drain(0..excess);
            }
            parent.updated_at = now;
        }
        let updated_child = data.topics.iter().find(|item| item.id == topic_id).cloned();
        let updated_parent = data
            .topics
            .iter()
            .find(|item| item.id == parent_id)
            .cloned();
        drop(data);
        persist_store(&self.state_path, &self.store);
        emit_memories_updated(&self.sink, &self.store);
        if let Some(topic) = updated_child {
            emit_topic_updated(&self.sink, &topic);
        }
        if let Some(topic) = updated_parent {
            emit_topic_updated(&self.sink, &topic);
        }
        Ok(())
    }

    fn attach_topic_worktree(
        &mut self,
        settings: &AppSettings,
        topic_id: &str,
        worktree_id: &str,
    ) -> Result<(), CoreError> {
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if !data.topics.iter().any(|topic| topic.id == topic_id) {
                return Err(CoreError::new("topicMissing", "Topic no longer exists."));
            }
            let worktree = data
                .worktrees
                .iter_mut()
                .find(|worktree| worktree.id == worktree_id)
                .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
            worktree.topic_id = Some(topic_id.to_string());
            worktree.updated_at = now_ms();
            let worktree_name = worktree.name.clone();
            let branch = worktree.branch.clone();
            let worker_id = worktree.worker_id.clone();
            let run_id = worktree.run_id.clone();
            if let Some(run) = run_id
                .as_deref()
                .and_then(|run_id| data.runs.iter_mut().find(|run| run.id == run_id))
            {
                for worker in &mut run.workers {
                    if worker.worktree_id.as_deref() == Some(worktree_id)
                        || worker_id.as_deref() == Some(worker.id.as_str())
                    {
                        worker.topic_id = Some(topic_id.to_string());
                        worker.updated_at = now_ms();
                    }
                }
                let distinct_topics: HashSet<Option<String>> = run
                    .workers
                    .iter()
                    .map(|worker| worker.topic_id.clone())
                    .collect();
                run.topic_id = if distinct_topics.len() == 1 {
                    distinct_topics.into_iter().next().flatten()
                } else {
                    None
                };
                run.updated_at = now_ms();
            }
            if let Some(topic) = data.topics.iter_mut().find(|topic| topic.id == topic_id) {
                push_topic_activity(
                    topic,
                    "plan",
                    "Worktree linked",
                    format!(
                        "已将 worktree **{worktree_name}**（`{branch}`）关联到此话题。后续 Worker 会接收到当前话题路径、摘要和共享记忆；Worker 结果会自动回写到这里。"
                    ),
                );
                recalc_topic_status_from_links(&mut data, topic_id);
            }
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn detach_topic_worktree(
        &mut self,
        settings: &AppSettings,
        topic_id: Option<&str>,
        worktree_id: &str,
    ) -> Result<(), CoreError> {
        let previous_topic_id = {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            let worktree = data
                .worktrees
                .iter_mut()
                .find(|worktree| worktree.id == worktree_id)
                .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
            let previous = worktree.topic_id.clone();
            if let Some(requested) = topic_id {
                if previous.as_deref() != Some(requested) {
                    return Err(CoreError::new(
                        "worktreeNotLinked",
                        "That worktree is not linked to this topic.",
                    ));
                }
            }
            if previous.is_none() {
                return Err(CoreError::new(
                    "worktreeNotLinked",
                    "That worktree is not linked to a topic.",
                ));
            }
            worktree.topic_id = None;
            worktree.updated_at = now_ms();
            let worktree_name = worktree.name.clone();
            let worker_id = worktree.worker_id.clone();
            let run_id = worktree.run_id.clone();
            if let Some(run) = run_id
                .as_deref()
                .and_then(|run_id| data.runs.iter_mut().find(|run| run.id == run_id))
            {
                for worker in &mut run.workers {
                    if worker.worktree_id.as_deref() == Some(worktree_id)
                        || worker_id.as_deref() == Some(worker.id.as_str())
                    {
                        worker.topic_id = None;
                        worker.updated_at = now_ms();
                    }
                }
                let distinct_topics: HashSet<Option<String>> = run
                    .workers
                    .iter()
                    .map(|worker| worker.topic_id.clone())
                    .collect();
                run.topic_id = if distinct_topics.len() == 1 {
                    distinct_topics.into_iter().next().flatten()
                } else {
                    None
                };
                run.updated_at = now_ms();
            }
            if let Some(previous_topic) = previous.as_deref() {
                if let Some(topic) = data
                    .topics
                    .iter_mut()
                    .find(|topic| topic.id == previous_topic)
                {
                    push_topic_activity(
                        topic,
                        "plan",
                        "Worktree unlinked",
                        format!(
                            "已取消 worktree **{worktree_name}** 与此话题的关联；worktree 本身仍保留。"
                        ),
                    );
                }
            }
            if let Some(previous_topic) = previous.as_deref() {
                recalc_topic_status_from_links(&mut data, previous_topic);
            }
            previous
        };
        let _ = previous_topic_id;
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }
}

const TOPIC_COLORS: [&str; 6] = [
    "#3b82f6", "#14b8a6", "#a855f7", "#f59e0b", "#ef4444", "#06b6d4",
];

const TOPIC_SYSTEM_INSTRUCTIONS: &str = "你正在 LUMINA IDE 的 Orca Topics 线程中工作。聚焦当前主话题或子话题；优先给出清晰结论；把可复用的决策、偏好和事实写成完整句子，方便自动沉淀到共享记忆。";

fn topic_key(topic_id: &str) -> String {
    format!("topic:{topic_id}")
}

fn topic_descendant_ids(topics: &[OrchestrateTopic], topic_id: &str) -> Vec<String> {
    let mut output = vec![topic_id.to_string()];
    let mut index = 0;
    while index < output.len() {
        let parent = output[index].clone();
        for topic in topics {
            if topic.parent_id.as_deref() == Some(parent.as_str()) && !output.contains(&topic.id) {
                output.push(topic.id.clone());
            }
        }
        index += 1;
    }
    output
}

fn update_topic_record<F>(store: &StoreRef, topic_id: &str, update: F) -> Option<OrchestrateTopic>
where
    F: FnOnce(&mut OrchestrateTopic),
{
    let mut data = store.lock().ok()?;
    let topic = data.topics.iter_mut().find(|topic| topic.id == topic_id)?;
    update(topic);
    topic.updated_at = now_ms();
    Some(topic.clone())
}

fn emit_topic_updated(sink: &SinkRef, topic: &OrchestrateTopic) {
    emit_event(
        sink,
        OrchestrateEvent::TopicUpdated {
            topic: topic.clone(),
        },
    );
}

fn emit_memories_updated(sink: &SinkRef, store: &StoreRef) {
    let memories = store
        .lock()
        .ok()
        .map(|data| data.topic_memories.clone())
        .unwrap_or_default();
    emit_event(sink, OrchestrateEvent::MemoriesUpdated { memories });
}

fn resolve_worker_topic_id(
    data: &PersistedOrchestration,
    run: &OrchestrateRun,
    worker: &OrchestrateWorker,
) -> Option<String> {
    worker
        .topic_id
        .clone()
        .or_else(|| run.topic_id.clone())
        .or_else(|| {
            worker.worktree_id.as_deref().and_then(|worktree_id| {
                data.worktrees
                    .iter()
                    .find(|worktree| worktree.id == worktree_id)
                    .and_then(|worktree| worktree.topic_id.clone())
            })
        })
}

fn recalc_topic_status_from_links(data: &mut PersistedOrchestration, topic_id: &str) {
    let mut statuses = Vec::new();
    for run in &data.runs {
        for worker in &run.workers {
            if resolve_worker_topic_id(data, run, worker).as_deref() == Some(topic_id) {
                statuses.push(worker.status.clone());
            }
        }
    }
    if statuses.is_empty() {
        return;
    }
    let has_needs_you = statuses.iter().any(|status| status == "needs_you");
    let has_running = statuses
        .iter()
        .any(|status| matches!(status.as_str(), "running" | "queued"));
    let has_paused = statuses.iter().any(|status| status == "paused");
    let has_failed = statuses.iter().any(|status| status == "failed");
    if let Some(topic) = data.topics.iter_mut().find(|topic| topic.id == topic_id) {
        let next = if has_needs_you {
            Some("needs_you")
        } else if has_running {
            Some("running")
        } else if matches!(topic.status.as_str(), "running" | "needs_you" | "paused") {
            if has_failed {
                Some("failed")
            } else if has_paused {
                Some("paused")
            } else {
                Some("open")
            }
        } else {
            None
        };
        if let Some(next) = next {
            if topic.status != next {
                topic.status = next.to_string();
                topic.updated_at = now_ms();
            }
        }
    }
}

fn push_topic_activity(topic: &mut OrchestrateTopic, kind: &str, title: &str, text: String) {
    let now = now_ms();
    let item = AgentItem {
        id: format!(
            "orca-activity-{}-{}",
            now as u64,
            topic.transcript.len() + 1
        ),
        thread_id: "orca-topic-activity".to_string(),
        turn_id: None,
        kind: kind.to_string(),
        status: "completed".to_string(),
        title: title.to_string(),
        text,
        detail: None,
        command: None,
        cwd: None,
        output: None,
        exit_code: None,
        duration_ms: None,
        changes: Vec::new(),
        tool_name: None,
        server_name: None,
        created_at_ms: Some(now),
    };
    topic.transcript.push(item);
    if topic.transcript.len() > 160 {
        let excess = topic.transcript.len() - 160;
        topic.transcript.drain(0..excess);
    }
    topic.updated_at = now;
    topic.last_active_at = Some(now);
}

fn upsert_worker_result_memory(
    memories: &mut Vec<OrchestrateMemory>,
    topic: &OrchestrateTopic,
    worker: &OrchestrateWorker,
    run_id: &str,
    status: &str,
    summary: &str,
) -> bool {
    let summary = summary.trim();
    if summary.is_empty() {
        return false;
    }
    let source_key = format!("worker-result:{run_id}:{}", worker.id);
    let label = match status {
        "done" | "completed" => "完成",
        "failed" => "失败",
        "paused" => "暂停",
        "needs_you" => "等待确认",
        other => other,
    };
    let content = truncate_chars(
        &format!(
            "{} · {}（{}）：{}",
            worker.id,
            worker.name,
            label,
            summary.replace('\n', " ")
        ),
        420,
    );
    let hash = topic_memory::content_hash(&format!("{source_key}:{content}"));
    let now = now_ms();
    if let Some(existing) = memories
        .iter_mut()
        .find(|memory| memory.source_key.as_deref() == Some(source_key.as_str()))
    {
        let changed = existing.content != content
            || existing.kind != "summary"
            || existing.tags.last().is_none_or(|tag| tag != status);
        existing.content = content;
        existing.content_hash = hash;
        existing.kind = "summary".to_string();
        existing.scope = "branch".to_string();
        existing.topic_id = Some(topic.id.clone());
        existing.root_id = Some(topic.root_id.clone());
        existing.source_topic_title = Some(topic.title.clone());
        existing.importance = 4;
        existing.pinned = false;
        existing.tags = vec![
            "worker".to_string(),
            "worktree".to_string(),
            worker.id.clone(),
            status.to_string(),
        ];
        existing.updated_at = now;
        return changed;
    }
    memories.push(OrchestrateMemory {
        id: topic_memory::next_memory_id(),
        source_key: Some(source_key),
        content,
        content_hash: hash,
        kind: "summary".to_string(),
        scope: "branch".to_string(),
        topic_id: Some(topic.id.clone()),
        root_id: Some(topic.root_id.clone()),
        source_topic_title: Some(topic.title.clone()),
        importance: 4,
        pinned: false,
        tags: vec![
            "worker".to_string(),
            "worktree".to_string(),
            worker.id.clone(),
            status.to_string(),
        ],
        use_count: 0,
        created_at: now,
        updated_at: now,
        last_used_at: None,
    });
    true
}

#[allow(clippy::too_many_arguments)]
fn record_topic_activity(
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    topic_id: &str,
    kind: &str,
    title: &str,
    text: &str,
    memory: Option<(&str, &str)>,
) -> Option<OrchestrateTopic> {
    let (topic, memories_changed) = {
        let mut data = store.lock().ok()?;
        let index = data.topics.iter().position(|topic| topic.id == topic_id)?;
        push_topic_activity(&mut data.topics[index], kind, title, text.to_string());
        let mut memories_changed = false;
        let topic_root_id = data.topics[index].root_id.clone();
        let topic_title = data.topics[index].title.clone();
        if let Some((memory_kind, memory_text)) = memory {
            let content = truncate_chars(memory_text.trim(), 420);
            if !content.is_empty() {
                let source_key = format!(
                    "topic-activity:{}:{}",
                    topic_id,
                    topic_memory::content_hash(&format!("{title}:{content}"))
                );
                let hash = topic_memory::content_hash(&format!("{source_key}:{content}"));
                let now = now_ms();
                if let Some(existing) = data
                    .topic_memories
                    .iter_mut()
                    .find(|item| item.source_key.as_deref() == Some(source_key.as_str()))
                {
                    existing.content = content;
                    existing.content_hash = hash;
                    existing.kind = normalize_memory_kind(Some(memory_kind)).to_string();
                    existing.scope = "branch".to_string();
                    existing.topic_id = Some(topic_id.to_string());
                    existing.root_id = Some(topic_root_id.clone());
                    existing.source_topic_title = Some(topic_title.clone());
                    existing.importance = 4;
                    existing.updated_at = now;
                } else {
                    data.topic_memories.push(OrchestrateMemory {
                        id: topic_memory::next_memory_id(),
                        source_key: Some(source_key),
                        content,
                        content_hash: hash,
                        kind: normalize_memory_kind(Some(memory_kind)).to_string(),
                        scope: "branch".to_string(),
                        topic_id: Some(topic_id.to_string()),
                        root_id: Some(topic_root_id),
                        source_topic_title: Some(topic_title),
                        importance: 4,
                        pinned: false,
                        tags: vec!["worktree".to_string(), memory_kind.to_string()],
                        use_count: 0,
                        created_at: now,
                        updated_at: now,
                        last_used_at: None,
                    });
                }
                memories_changed = true;
            }
        }
        let topic_snapshot = data.topics[index].clone();
        if !topic_memory::capture_memories(
            &mut data.topic_memories,
            &topic_snapshot,
            text,
            "worker",
        )
        .is_empty()
        {
            memories_changed = true;
        }
        if memories_changed {
            let topic_snapshot = data.topics[index].clone();
            let _ = topic_memory::upsert_topic_summary(&mut data.topic_memories, &topic_snapshot);
        }
        (data.topics[index].clone(), memories_changed)
    };
    persist_store(state_path, store);
    emit_topic_updated(sink, &topic);
    if memories_changed {
        emit_memories_updated(sink, store);
    }
    Some(topic)
}

fn record_topic_worker_instruction(
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    run_id: &str,
    worker_id: &str,
    topic_id: &str,
    text: &str,
) {
    let preview = truncate_chars(text.trim(), 700);
    if preview.is_empty() {
        return;
    }
    let _ = record_topic_activity(
        store,
        sink,
        state_path,
        topic_id,
        "plan",
        &format!("Instruction sent · {worker_id}"),
        &format!(
            "Worker **{worker_id}** received a follow-up from the linked topic/worktree workflow.\n\n{preview}"
        ),
        None,
    );
    let _ = run_id;
}

fn sync_topic_worker_state(
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    run_id: &str,
    worker_id: &str,
) {
    let topic = {
        let Ok(mut data) = store.lock() else {
            return;
        };
        let Some(run) = data.runs.iter().find(|run| run.id == run_id).cloned() else {
            return;
        };
        let Some(worker) = run.workers.iter().find(|worker| worker.id == worker_id) else {
            return;
        };
        let Some(topic_id) = resolve_worker_topic_id(&data, &run, worker) else {
            return;
        };
        recalc_topic_status_from_links(&mut data, &topic_id);
        data.topics
            .iter()
            .find(|topic| topic.id == topic_id)
            .cloned()
    };
    if let Some(topic) = topic {
        persist_store(state_path, store);
        emit_topic_updated(sink, &topic);
    }
}

fn record_topic_worker_result(
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    run_id: &str,
    worker_id: &str,
    topic_id: &str,
    status: &str,
    summary: Option<&str>,
) -> Option<OrchestrateTopic> {
    let mut memories_changed = false;
    let updated_topic = {
        let mut data = store.lock().ok()?;
        let worker = data
            .runs
            .iter()
            .find(|run| run.id == run_id)
            .and_then(|run| run.workers.iter().find(|worker| worker.id == worker_id))
            .cloned()?;
        let index = data.topics.iter().position(|topic| topic.id == topic_id)?;
        let summary_text = summary.unwrap_or_default().trim().to_string();
        let failed = status == "failed";
        let label = match status {
            "done" | "completed" => "done",
            "failed" => "failed",
            "paused" => "paused",
            "needs_you" => "needs_you",
            other => other,
        };
        let now = now_ms();
        let text = if summary_text.is_empty() {
            format!(
                "{} · {} · `{}` · {}",
                worker.id, worker.name, worker.branch, label
            )
        } else {
            format!(
                "{} · {} · `{}`\n\n{}",
                worker.id,
                worker.name,
                worker.branch,
                truncate_chars(&summary_text, 1200)
            )
        };
        let item = AgentItem {
            id: format!(
                "orca-worker-{}-{}-{}",
                run_id,
                worker_id,
                topic_memory::content_hash(&text)
            ),
            thread_id: format!("orca-worker:{run_id}:{worker_id}"),
            turn_id: None,
            kind: if failed { "error" } else { "assistantMessage" }.to_string(),
            status: if failed { "failed" } else { "completed" }.to_string(),
            title: format!("Worker {} · {}", worker.id, label),
            text: text.clone(),
            detail: None,
            command: None,
            cwd: worker.worktree_path.clone(),
            output: None,
            exit_code: None,
            duration_ms: None,
            changes: Vec::new(),
            tool_name: None,
            server_name: None,
            created_at_ms: Some(now),
        };
        {
            let topic = &mut data.topics[index];
            topic.transcript.push(item);
            if topic.transcript.len() > 160 {
                let excess = topic.transcript.len() - 160;
                topic.transcript.drain(0..excess);
            }
            if !summary_text.is_empty() {
                topic.summary = truncate_chars(&summary_text, 800);
            }
            topic.last_active_at = Some(now);
            topic.updated_at = now;
        }
        let topic_snapshot = data.topics[index].clone();
        if !summary_text.is_empty() {
            let _ = topic_memory::capture_memories(
                &mut data.topic_memories,
                &topic_snapshot,
                &summary_text,
                "worker",
            );
            let _ = upsert_worker_result_memory(
                &mut data.topic_memories,
                &topic_snapshot,
                &worker,
                run_id,
                label,
                &summary_text,
            );
            let _ = topic_memory::upsert_topic_summary(&mut data.topic_memories, &topic_snapshot);
            memories_changed = true;
        }
        recalc_topic_status_from_links(&mut data, topic_id);
        Some(data.topics[index].clone())
    }?;
    persist_store(state_path, store);
    emit_topic_updated(sink, &updated_topic);
    if memories_changed {
        emit_memories_updated(sink, store);
    }
    Some(updated_topic)
}

fn build_worker_topic_context(
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    topic_id: &str,
    query: &str,
) -> Result<Option<String>, CoreError> {
    let (context, updated_topic) = {
        let mut data = store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let Some(index) = data.topics.iter().position(|topic| topic.id == topic_id) else {
            return Ok(None);
        };
        let topics_snapshot = data.topics.clone();
        let topic_snapshot = topics_snapshot[index].clone();
        let (selected, section) = topic_memory::retrieve_memories(
            &mut data.topic_memories,
            &topics_snapshot,
            &topic_snapshot,
            query,
            8,
            1400,
            true,
        );
        let context =
            topic_memory::build_worker_topic_context(&topics_snapshot, &topic_snapshot, &section);
        let topic = &mut data.topics[index];
        topic.memory_ids = selected.iter().map(|memory| memory.id.clone()).collect();
        topic.updated_at = now_ms();
        (context, topic.clone())
    };
    emit_topic_updated(sink, &updated_topic);
    emit_memories_updated(sink, store);
    persist_store(state_path, store);
    Ok(Some(context))
}

fn normalize_memory_kind(value: Option<&str>) -> &'static str {
    match value
        .map(str::trim)
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "decision" => "decision",
        "preference" => "preference",
        "fact" => "fact",
        "summary" => "summary",
        "openquestion" | "open_question" | "open-question" => "openQuestion",
        "note" => "note",
        _ => "note",
    }
}

fn normalize_memory_scope(value: Option<&str>) -> &'static str {
    match value
        .map(str::trim)
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "global" => "global",
        "topic" => "topic",
        "branch" => "branch",
        _ => "branch",
    }
}

fn latest_topic_assistant_text(transcript: &[AgentItem]) -> Option<String> {
    transcript
        .iter()
        .rev()
        .find(|item| {
            item.kind == "assistantMessage"
                && item.thread_id != "orca-system"
                && !item.text.trim().is_empty()
        })
        .map(|item| topic_memory::truncate_chars(item.text.trim(), 800))
}

fn build_topic_turn_prompt(
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    topic_id: &str,
    text: &str,
) -> Result<String, CoreError> {
    let (prompt, updated_topic) = {
        let mut data = store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let index = data
            .topics
            .iter()
            .position(|topic| topic.id == topic_id)
            .ok_or_else(|| CoreError::new("topicMissing", "Topic no longer exists."))?;
        let topics_snapshot = data.topics.clone();
        let topic_snapshot = topics_snapshot[index].clone();
        topic_memory::capture_memories(&mut data.topic_memories, &topic_snapshot, text, "user");
        let (selected, section) = topic_memory::retrieve_memories(
            &mut data.topic_memories,
            &topics_snapshot,
            &topic_snapshot,
            text,
            8,
            1400,
            true,
        );
        let prompt =
            topic_memory::build_topic_prompt(&topics_snapshot, &topic_snapshot, text, &section);
        let topic = &mut data.topics[index];
        topic.memory_ids = selected.iter().map(|memory| memory.id.clone()).collect();
        topic.status = "running".to_string();
        topic.last_active_at = Some(now_ms());
        topic.updated_at = now_ms();
        let updated = topic.clone();
        (prompt, updated)
    };
    emit_topic_updated(sink, &updated_topic);
    emit_memories_updated(sink, store);
    persist_store(state_path, store);
    Ok(prompt)
}

fn make_topic_user_item(topic: &OrchestrateTopic, text: &str) -> AgentItem {
    let now = now_ms();
    AgentItem {
        id: format!("orca-user-{}-{}", now as u64, topic.transcript.len() + 1),
        thread_id: topic
            .session_id
            .clone()
            .unwrap_or_else(|| "orca-pending".to_string()),
        turn_id: None,
        kind: "userMessage".to_string(),
        status: "completed".to_string(),
        title: "You".to_string(),
        text: text.to_string(),
        detail: None,
        command: None,
        cwd: None,
        output: None,
        exit_code: None,
        duration_ms: None,
        changes: Vec::new(),
        tool_name: None,
        server_name: None,
        created_at_ms: Some(now),
    }
}

fn append_topic_error(
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    topic_id: &str,
    message: &str,
) {
    let now = now_ms();
    let item = AgentItem {
        id: format!("orca-topic-error-{}", now as u64),
        thread_id: "orca-system".to_string(),
        turn_id: None,
        kind: "error".to_string(),
        status: "failed".to_string(),
        title: "Orca".to_string(),
        text: message.to_string(),
        detail: None,
        command: None,
        cwd: None,
        output: None,
        exit_code: None,
        duration_ms: None,
        changes: Vec::new(),
        tool_name: None,
        server_name: None,
        created_at_ms: Some(now),
    };
    if let Some(topic) = update_topic_record(store, topic_id, |topic| {
        topic.transcript.push(item);
        if topic.transcript.len() > 160 {
            let excess = topic.transcript.len() - 160;
            topic.transcript.drain(0..excess);
        }
        topic.status = "failed".to_string();
        topic.pending_approvals.clear();
        topic.last_active_at = Some(now);
    }) {
        emit_topic_updated(sink, &topic);
    }
    persist_store(state_path, store);
}

#[allow(clippy::too_many_arguments)]
fn send_topic_agent_turn(
    manager: &mut AgentManager,
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    topic_id: &str,
    cwd: &str,
    provider: &str,
    model: &str,
    effort: &str,
    permission: &str,
    text: &str,
) -> Result<(Option<String>, Option<String>), CoreError> {
    let prompt = build_topic_turn_prompt(store, sink, state_path, topic_id, text)?;
    let session_id = {
        let data = store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        data.topics
            .iter()
            .find(|topic| topic.id == topic_id)
            .and_then(|topic| topic.session_id.clone())
    };
    let snapshot = manager.send_message(
        session_id,
        prompt,
        Some(cwd.to_string()),
        (!model.trim().is_empty()).then(|| model.to_string()),
        (!effort.trim().is_empty()).then(|| effort.to_string()),
        Some(provider.to_string()),
        Some(TOPIC_SYSTEM_INSTRUCTIONS.to_string()),
        None,
        None,
        Some(permission.to_string()),
    )?;
    if let Some(topic) = update_topic_record(store, topic_id, |topic| {
        topic.session_id = snapshot.thread_id.clone();
        topic.pending_approvals = snapshot.pending_approvals.clone();
        topic.status = if snapshot.pending_approvals.is_empty() {
            "running".to_string()
        } else {
            "needs_you".to_string()
        };
        topic.last_active_at = Some(now_ms());
    }) {
        emit_topic_updated(sink, &topic);
    }
    persist_store(state_path, store);
    Ok((snapshot.thread_id, snapshot.active_turn_id))
}

#[allow(clippy::too_many_arguments)]
fn run_topic_thread(
    topic_id: String,
    cwd: String,
    provider: String,
    model: String,
    reasoning_effort: String,
    permission_mode: String,
    runtime_profiles: Vec<AgentProviderProfile>,
    initial_text: String,
    store: StoreRef,
    sink: SinkRef,
    state_path: PathBuf,
    rx: mpsc::Receiver<WorkerSignal>,
    agent_tx: mpsc::Sender<WorkerSignal>,
) {
    let agent_sink: crate::agent::AgentEventSink = Arc::new(move |event| {
        let _ = agent_tx.send(WorkerSignal::Agent(event));
    });
    let mut manager = AgentManager::new(Some(PathBuf::from(&cwd)), Some(agent_sink));
    manager.configure_runtime(runtime_profiles, provider.clone());
    let mut thread_id: Option<String> = None;
    let mut active_turn_id: Option<String> = None;
    let mut last_assistant_text = String::new();
    match send_topic_agent_turn(
        &mut manager,
        &store,
        &sink,
        &state_path,
        &topic_id,
        &cwd,
        &provider,
        &model,
        &reasoning_effort,
        &permission_mode,
        &initial_text,
    ) {
        Ok((next_thread, next_turn)) => {
            thread_id = next_thread;
            active_turn_id = next_turn;
        }
        Err(error) => append_topic_error(&store, &sink, &state_path, &topic_id, &error.message),
    }

    for signal in rx {
        match signal {
            WorkerSignal::Agent(event) => match event {
                AgentEvent::Session { session } => {
                    if let Some(id) = session.thread_id.clone() {
                        thread_id = Some(id);
                    }
                    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                        if let Some(id) = session.thread_id.clone() {
                            topic.session_id = Some(id);
                        }
                        topic.pending_approvals = session.pending_approvals.clone();
                        if !session.pending_approvals.is_empty() {
                            topic.status = "needs_you".to_string();
                        } else if session.running {
                            topic.status = "running".to_string();
                        }
                        topic.last_active_at = Some(now_ms());
                    }) {
                        emit_topic_updated(&sink, &topic);
                    }
                    persist_store(&state_path, &store);
                }
                AgentEvent::ItemUpserted { item } => {
                    if let Some(session_thread) = thread_id.as_deref() {
                        if !item.thread_id.is_empty() && item.thread_id != session_thread {
                            continue;
                        }
                    }
                    if item.kind == "userMessage" {
                        continue;
                    }
                    if item.kind == "assistantMessage" && !item.text.trim().is_empty() {
                        last_assistant_text = item.text.clone();
                    }
                    let now = now_ms();
                    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                        if let Some(existing) = topic
                            .transcript
                            .iter_mut()
                            .find(|entry| entry.id == item.id)
                        {
                            *existing = item.clone();
                        } else {
                            topic.transcript.push(item.clone());
                        }
                        if topic.transcript.len() > 160 {
                            let excess = topic.transcript.len() - 160;
                            topic.transcript.drain(0..excess);
                        }
                        if item.kind == "assistantMessage" && !item.text.trim().is_empty() {
                            topic.summary = topic_memory::truncate_chars(item.text.trim(), 800);
                        }
                        if topic.status != "paused" && topic.pending_approvals.is_empty() {
                            topic.status = "running".to_string();
                        }
                        topic.last_active_at = Some(now);
                    }) {
                        emit_topic_updated(&sink, &topic);
                    }
                    persist_store(&state_path, &store);
                }
                AgentEvent::ItemDelta {
                    item_id,
                    target,
                    delta,
                    ..
                } => {
                    let now = now_ms();
                    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                        if let Some(item) =
                            topic.transcript.iter_mut().find(|item| item.id == item_id)
                        {
                            if target == "output" {
                                let output = item.output.get_or_insert_with(String::new);
                                output.push_str(&delta);
                                if output.chars().count() > MAX_ITEM_TEXT {
                                    *output = truncate_chars(output, MAX_ITEM_TEXT);
                                }
                            } else {
                                item.text.push_str(&delta);
                                if item.text.chars().count() > MAX_ITEM_TEXT {
                                    item.text = truncate_chars(&item.text, MAX_ITEM_TEXT);
                                }
                            }
                            item.status = "inProgress".to_string();
                        }
                        if let Some(text) = latest_topic_assistant_text(&topic.transcript) {
                            topic.summary = text;
                        }
                        topic.last_active_at = Some(now);
                    }) {
                        emit_topic_updated(&sink, &topic);
                    }
                }
                AgentEvent::TurnStarted { turn_id, .. } => {
                    active_turn_id = Some(turn_id);
                    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                        if topic.pending_approvals.is_empty() {
                            topic.status = "running".to_string();
                        }
                        topic.last_active_at = Some(now_ms());
                    }) {
                        emit_topic_updated(&sink, &topic);
                    }
                    persist_store(&state_path, &store);
                }
                AgentEvent::TurnCompleted { status, error, .. } => {
                    active_turn_id = None;
                    let terminal_status = if status == "completed" {
                        "open"
                    } else if status == "interrupted" || status == "cancelled" {
                        "paused"
                    } else {
                        "failed"
                    };
                    let error_text = error.clone();
                    let completed_assistant = last_assistant_text.clone();
                    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                        let pending = topic.pending_approvals.len();
                        topic.status = if status == "completed" && pending > 0 {
                            "needs_you".to_string()
                        } else {
                            terminal_status.to_string()
                        };
                        if let Some(error) = error_text.clone() {
                            if topic.summary.trim().is_empty() {
                                topic.summary = topic_memory::truncate_chars(&error, 800);
                            }
                        }
                        topic.last_active_at = Some(now_ms());
                    }) {
                        emit_topic_updated(&sink, &topic);
                    }
                    persist_store(&state_path, &store);
                    if status == "completed" && !completed_assistant.trim().is_empty() {
                        if let Ok(mut data) = store.lock() {
                            if let Some(topic) = data
                                .topics
                                .iter()
                                .find(|topic| topic.id == topic_id)
                                .cloned()
                            {
                                topic_memory::capture_memories(
                                    &mut data.topic_memories,
                                    &topic,
                                    &completed_assistant,
                                    "assistant",
                                );
                                topic_memory::upsert_topic_summary(
                                    &mut data.topic_memories,
                                    &topic,
                                );
                            }
                        }
                        persist_store(&state_path, &store);
                        emit_memories_updated(&sink, &store);
                    }
                }
                AgentEvent::ApprovalRequested { approval } => {
                    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                        if !topic
                            .pending_approvals
                            .iter()
                            .any(|item| item.request_id == approval.request_id)
                        {
                            topic.pending_approvals.push(approval.clone());
                        }
                        topic.status = "needs_you".to_string();
                        topic.last_active_at = Some(now_ms());
                    }) {
                        emit_topic_updated(&sink, &topic);
                    }
                    persist_store(&state_path, &store);
                }
                AgentEvent::ApprovalResolved { request_id, .. } => {
                    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                        topic
                            .pending_approvals
                            .retain(|approval| approval.request_id != request_id);
                        if topic.pending_approvals.is_empty() && topic.status == "needs_you" {
                            topic.status = "running".to_string();
                        }
                        topic.last_active_at = Some(now_ms());
                    }) {
                        emit_topic_updated(&sink, &topic);
                    }
                    persist_store(&state_path, &store);
                }
                AgentEvent::Error { message, .. } => {
                    append_topic_error(&store, &sink, &state_path, &topic_id, &message);
                }
                _ => {}
            },
            WorkerSignal::Command(command) => match command {
                WorkerCommand::Message(text) => {
                    let text = text.trim().to_string();
                    if text.is_empty() {
                        continue;
                    }
                    last_assistant_text.clear();
                    match send_topic_agent_turn(
                        &mut manager,
                        &store,
                        &sink,
                        &state_path,
                        &topic_id,
                        &cwd,
                        &provider,
                        &model,
                        &reasoning_effort,
                        &permission_mode,
                        &text,
                    ) {
                        Ok((next_thread, next_turn)) => {
                            thread_id = next_thread;
                            active_turn_id = next_turn;
                        }
                        Err(error) => append_topic_error(
                            &store,
                            &sink,
                            &state_path,
                            &topic_id,
                            &error.message,
                        ),
                    }
                }
                WorkerCommand::Stop => {
                    if let (Some(id), Some(turn)) = (thread_id.as_deref(), active_turn_id.clone()) {
                        let _ = manager.interrupt(id, &turn);
                    }
                    active_turn_id = None;
                    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                        if matches!(topic.status.as_str(), "running" | "needs_you" | "queued") {
                            topic.status = "paused".to_string();
                        }
                        topic.pending_approvals.clear();
                        topic.last_active_at = Some(now_ms());
                    }) {
                        emit_topic_updated(&sink, &topic);
                    }
                    persist_store(&state_path, &store);
                }
                WorkerCommand::RespondApproval {
                    request_id,
                    decision,
                    answer,
                } => {
                    if manager
                        .respond_approval(&request_id, decision, answer)
                        .is_ok()
                    {
                        if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
                            topic
                                .pending_approvals
                                .retain(|approval| approval.request_id != request_id);
                            if topic.pending_approvals.is_empty() && topic.status == "needs_you" {
                                topic.status = "running".to_string();
                            }
                            topic.last_active_at = Some(now_ms());
                        }) {
                            emit_topic_updated(&sink, &topic);
                        }
                        persist_store(&state_path, &store);
                    }
                }
                WorkerCommand::Shutdown => {
                    manager.shutdown();
                    break;
                }
            },
        }
    }
    if let Some(topic) = update_topic_record(&store, &topic_id, |topic| {
        if matches!(topic.status.as_str(), "running" | "queued") {
            topic.status = "paused".to_string();
        }
        topic.pending_approvals.clear();
    }) {
        emit_topic_updated(&sink, &topic);
    }
    persist_store(&state_path, &store);
}

impl Drop for OrchestrateManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn load_state(path: &Path) -> PersistedOrchestration {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn persist_store(path: &Path, store: &StoreRef) {
    let Some(data) = store.lock().ok().map(|guard| guard.clone()) else {
        return;
    };
    persist_data(path, &data);
}

fn persist_data(path: &Path, data: &PersistedOrchestration) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(raw) = serde_json::to_string_pretty(data) {
        let _ = fs::write(path, raw);
    }
}

fn emit_event(sink: &SinkRef, event: OrchestrateEvent) {
    let callback = sink.lock().ok().and_then(|guard| guard.clone());
    if let Some(callback) = callback {
        callback(event);
    }
}

fn emit_snapshot(manager: &OrchestrateManager, settings: &AppSettings) {
    emit_event(
        &manager.sink,
        OrchestrateEvent::Snapshot {
            snapshot: manager.snapshot(settings),
        },
    );
}

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as f64)
        .unwrap_or(0.0)
}

fn relative_time(created_at: f64, now: f64) -> String {
    let seconds = ((now - created_at) / 1000.0).max(0.0) as u64;
    if seconds < 5 {
        "now".to_string()
    } else if seconds < 60 {
        format!("{seconds}s ago")
    } else if seconds < 3600 {
        format!("{}m ago", seconds / 60)
    } else if seconds < 86_400 {
        format!("{}h ago", seconds / 3600)
    } else {
        format!("{}d ago", seconds / 86_400)
    }
}

fn clean_opt(value: Option<String>) -> Option<String> {
    value
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
}

fn truncate_chars(value: &str, max: usize) -> String {
    if value.chars().count() <= max {
        return value.to_string();
    }
    value
        .chars()
        .take(max.saturating_sub(1))
        .collect::<String>()
        + "…"
}

fn normalize_provider(value: Option<&str>, fallback: &str) -> String {
    let raw = value
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .unwrap_or(fallback);
    crate::agent::normalize_agent_provider(raw, fallback)
}

fn resolve_permission(provider: &str, requested: Option<&str>, settings: &AppSettings) -> String {
    let provider = crate::agent::normalize_agent_provider(provider, "codex");
    let requested = requested.map(str::trim).unwrap_or_default();
    if !requested.is_empty() {
        let normalized = crate::agent::normalize_agent_permission(&provider, requested);
        if normalized == requested {
            return normalized;
        }
    }
    if let Some(profile) = settings
        .agent
        .provider_profiles
        .iter()
        .find(|profile| profile.provider == provider)
    {
        return crate::agent::normalize_agent_permission(&provider, &profile.permission_mode);
    }
    if provider == "claude" {
        return settings.agent.claude_permission_mode.clone();
    }
    if provider == "codex" {
        return settings.agent.codex_permission_mode.clone();
    }
    crate::agent::agent_default_permission(&provider).to_string()
}

fn slugify(value: &str) -> String {
    let mut output = String::new();
    let mut last_dash = false;
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() {
            output.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash && !output.is_empty() {
            output.push('-');
            last_dash = true;
        }
    }
    let trimmed = output.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "worktree".to_string()
    } else {
        truncate_chars(&trimmed, 42)
    }
}

fn title_from_prompt(prompt: &str) -> String {
    let compact = prompt.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.is_empty() {
        "Orchestration run".to_string()
    } else {
        truncate_chars(&compact, 68)
    }
}

fn strip_windows_prefix(path: &Path) -> PathBuf {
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
    path.to_path_buf()
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

fn local_machine() -> OrchestrateMachine {
    OrchestrateMachine {
        id: "local".to_string(),
        name: "This computer".to_string(),
        kind: "local".to_string(),
        host: String::new(),
        user: String::new(),
        port: 0,
        remote_root: String::new(),
        worktree_root: String::new(),
        status: "online".to_string(),
        detail: "Local workspace".to_string(),
        last_checked_at: now_ms(),
    }
}

fn host_detail(machine: &OrchestrateMachine) -> String {
    if machine.host.trim().is_empty() {
        return "Host is not configured".to_string();
    }
    let target = if machine.user.trim().is_empty() {
        machine.host.trim().to_string()
    } else {
        format!("{}@{}", machine.user.trim(), machine.host.trim())
    };
    if machine.port > 0 && machine.port != 22 {
        format!("{target}:{}", machine.port)
    } else {
        target
    }
}

fn select_machine(settings: &OrchestrateSettings, requested: Option<&str>) -> OrchestrateMachine {
    let wanted = requested
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(settings.selected_machine_id.as_str());
    if wanted == "local" || wanted.is_empty() {
        return local_machine();
    }
    settings
        .machines
        .iter()
        .find(|machine| machine.id == wanted)
        .cloned()
        .unwrap_or_else(local_machine)
}

fn machine_label(machine: &OrchestrateMachine) -> String {
    if machine.kind == "local" {
        "This computer".to_string()
    } else if !machine.name.trim().is_empty() {
        machine.name.clone()
    } else {
        host_detail(machine)
    }
}

fn run_git(dir: &Path, args: &[&str]) -> Result<Output, CoreError> {
    let mut command = Command::new("git");
    command
        .current_dir(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::hide_console_window(&mut command);
    command
        .output()
        .map_err(|error| CoreError::new("gitSpawn", format!("Unable to run Git: {error}")))
}

fn git_error(output: &Output, fallback: &str) -> CoreError {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let message = stderr
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("warning:"))
        .map(|line| line.strip_prefix("fatal: ").unwrap_or(line))
        .unwrap_or(fallback);
    CoreError::new("gitError", message.to_string())
}

fn git_verify_ref(dir: &Path, reference: &str) -> bool {
    run_git(
        dir,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("{reference}^{{commit}}"),
        ],
    )
    .map(|output| output.status.success())
    .unwrap_or(false)
}

fn git_branch_exists(dir: &Path, branch: &str) -> bool {
    run_git(
        dir,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("refs/heads/{branch}"),
        ],
    )
    .map(|output| output.status.success())
    .unwrap_or(false)
}

fn resolve_base_ref_local(dir: &Path, requested: Option<&str>) -> String {
    if let Some(reference) = requested.map(str::trim).filter(|value| !value.is_empty()) {
        if git_verify_ref(dir, reference) {
            return reference.to_string();
        }
    }
    run_git(dir, &["branch", "--show-current"])
        .ok()
        .map(|output| output.stdout)
        .map(|stdout| String::from_utf8_lossy(&stdout).trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "HEAD".to_string())
}

fn ssh_base_command(machine: &OrchestrateMachine) -> Result<Command, CoreError> {
    let host = machine.host.trim();
    if host.is_empty() {
        return Err(CoreError::new(
            "machineHost",
            "This machine has no host configured.",
        ));
    }
    let target = if machine.user.trim().is_empty() {
        host.to_string()
    } else {
        format!("{}@{host}", machine.user.trim())
    };
    let mut command = Command::new("ssh");
    command
        .arg("-o")
        .arg("BatchMode=yes")
        .arg("-o")
        .arg("ConnectTimeout=8")
        .arg("-o")
        .arg("StrictHostKeyChecking=accept-new");
    if machine.port > 0 && machine.port != 22 {
        command.arg("-p").arg(machine.port.to_string());
    }
    command.arg(target);
    crate::hide_console_window(&mut command);
    Ok(command)
}

fn run_remote_shell(
    machine: &OrchestrateMachine,
    cwd: Option<&str>,
    command: &str,
) -> Result<Output, CoreError> {
    let mut process = ssh_base_command(machine)?;
    let remote = match cwd.map(str::trim).filter(|value| !value.is_empty()) {
        Some(dir) => format!("cd {} && {}", shell_quote(dir), command),
        None => command.to_string(),
    };
    process
        .arg(remote)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    process
        .output()
        .map_err(|error| CoreError::new("sshSpawn", format!("Unable to run SSH: {error}")))
}

fn run_remote_git(
    machine: &OrchestrateMachine,
    dir: &str,
    args: &[&str],
) -> Result<Output, CoreError> {
    let joined = args
        .iter()
        .map(|arg| shell_quote(arg))
        .collect::<Vec<_>>()
        .join(" ");
    run_remote_shell(machine, Some(dir), &format!("git {joined}"))
}

fn prepare_worktree(
    settings: &OrchestrateSettings,
    machine: &OrchestrateMachine,
    repo_hint: Option<String>,
    name: &str,
    base_ref: Option<&str>,
    slug_hint: &str,
    branch_name: Option<&str>,
    reuse_existing_branch: bool,
) -> Result<WorktreePlacement, CoreError> {
    let slug = slugify(if slug_hint.trim().is_empty() {
        name
    } else {
        slug_hint
    });
    if machine.kind == "local" {
        let hint = clean_opt(repo_hint)
            .or_else(|| {
                std::env::current_dir()
                    .ok()
                    .map(|path| path.to_string_lossy().into_owned())
            })
            .ok_or_else(|| {
                CoreError::new(
                    "workspaceMissing",
                    "Open a project before creating a worktree.",
                )
            })?;
        let hint_path = PathBuf::from(&hint);
        let hint_dir = if hint_path.is_file() {
            hint_path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or(hint_path)
        } else {
            hint_path
        };
        let top = run_git(&hint_dir, &["rev-parse", "--show-toplevel"])?;
        if !top.status.success() {
            return Err(CoreError::new(
                "notGitRepository",
                "Parallel worktrees need a Git repository. Open a Git project and try again.",
            ));
        }
        let repo_root =
            strip_windows_prefix(Path::new(String::from_utf8_lossy(&top.stdout).trim()));
        let repo_name = repo_root
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("workspace");
        let base_dir = if !settings.worktree_root.trim().is_empty() {
            let configured = PathBuf::from(settings.worktree_root.trim());
            if configured.is_absolute() {
                configured
            } else {
                repo_root.join(configured)
            }
        } else {
            repo_root
                .parent()
                .unwrap_or(repo_root.as_path())
                .join(format!("{repo_name}-worktrees"))
        };
        fs::create_dir_all(&base_dir).map_err(|error| {
            CoreError::new(
                "worktreeRoot",
                format!(
                    "Unable to create worktree folder {}: {error}",
                    base_dir.display()
                ),
            )
        })?;
        if reuse_existing_branch {
            let existing_branch = clean_opt(branch_name.map(ToOwned::to_owned))
                .or_else(|| clean_opt(base_ref.map(ToOwned::to_owned)))
                .ok_or_else(|| {
                    CoreError::new(
                        "branchRequired",
                        "Choose an existing branch for this worktree.",
                    )
                })?;
            if !git_branch_exists(&repo_root, &existing_branch) {
                return Err(CoreError::new(
                    "branchMissing",
                    format!("Branch {existing_branch} does not exist."),
                ));
            }
            let path = base_dir.join(&slug);
            if path.exists() {
                return Err(CoreError::new(
                    "worktreePathExists",
                    "That worktree folder already exists.",
                ));
            }
            let path_text = path.to_string_lossy().into_owned();
            let output = run_git(
                &repo_root,
                &["worktree", "add", &path_text, &existing_branch],
            )?;
            if !output.status.success() {
                return Err(git_error(
                    &output,
                    "Unable to create Git worktree for that branch. It may already be checked out.",
                ));
            }
            let resolved_base = resolve_base_ref_local(&repo_root, base_ref);
            return Ok(WorktreePlacement {
                repo_root: repo_root.to_string_lossy().into_owned(),
                path: path_text,
                branch: existing_branch,
                base_ref: resolved_base,
                machine: machine.clone(),
                machine_label: machine_label(machine),
            });
        }
        let requested_branch_name = clean_opt(branch_name.map(ToOwned::to_owned));
        if let Some(custom_branch) = requested_branch_name.as_deref() {
            let check = run_git(&repo_root, &["check-ref-format", "--branch", custom_branch])?;
            if !check.status.success() {
                return Err(CoreError::new(
                    "branchName",
                    "That branch name is not valid.",
                ));
            }
            if git_branch_exists(&repo_root, custom_branch) {
                return Err(CoreError::new(
                    "branchExists",
                    format!("Branch {custom_branch} already exists."),
                ));
            }
        }
        let mut attempt = 1u32;
        loop {
            let candidate = if attempt == 1 {
                slug.clone()
            } else {
                format!("{slug}-{attempt}")
            };
            let branch = requested_branch_name
                .clone()
                .unwrap_or_else(|| format!("worktree/{candidate}"));
            let path = base_dir.join(&candidate);
            if path.exists() || git_branch_exists(&repo_root, &branch) {
                attempt += 1;
                if attempt > 99 {
                    return Err(CoreError::new(
                        "worktreeName",
                        "Unable to allocate a unique worktree branch name.",
                    ));
                }
                continue;
            }
            let resolved_base = resolve_base_ref_local(&repo_root, base_ref);
            let path_text = path.to_string_lossy().into_owned();
            let output = run_git(
                &repo_root,
                &["worktree", "add", "-b", &branch, &path_text, &resolved_base],
            )?;
            if !output.status.success() {
                return Err(git_error(&output, "Unable to create Git worktree."));
            }
            return Ok(WorktreePlacement {
                repo_root: repo_root.to_string_lossy().into_owned(),
                path: path_text,
                branch,
                base_ref: resolved_base,
                machine: machine.clone(),
                machine_label: machine_label(machine),
            });
        }
    }

    let remote_root = machine.remote_root.trim().trim_end_matches('/').to_string();
    if remote_root.is_empty() {
        return Err(CoreError::new(
            "remoteRoot",
            "Set a remote repository path on this machine before creating worktrees.",
        ));
    }
    let worktree_base = if machine.worktree_root.trim().is_empty() {
        format!("{remote_root}-worktrees")
    } else {
        machine
            .worktree_root
            .trim()
            .trim_end_matches('/')
            .to_string()
    };
    let check_base = run_remote_git(machine, &remote_root, &["branch", "--show-current"])?;
    if !check_base.status.success() {
        return Err(git_error(
            &check_base,
            "The remote repository could not be reached.",
        ));
    }
    let resolved_base = clean_opt(base_ref.map(ToOwned::to_owned)).unwrap_or_else(|| {
        let branch = String::from_utf8_lossy(&check_base.stdout)
            .trim()
            .to_string();
        if branch.is_empty() {
            "HEAD".to_string()
        } else {
            branch
        }
    });
    if reuse_existing_branch {
        let existing_branch = clean_opt(branch_name.map(ToOwned::to_owned))
            .or_else(|| clean_opt(base_ref.map(ToOwned::to_owned)))
            .ok_or_else(|| {
                CoreError::new(
                    "branchRequired",
                    "Choose an existing branch for this worktree.",
                )
            })?;
        let branch_check = run_remote_git(
            machine,
            &remote_root,
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                &format!("refs/heads/{existing_branch}"),
            ],
        )?;
        if !branch_check.status.success() {
            return Err(CoreError::new(
                "branchMissing",
                format!("Branch {existing_branch} does not exist."),
            ));
        }
        let path = format!("{worktree_base}/{slug}");
        let command = format!(
            "mkdir -p {} && git -C {} worktree add {} {}",
            shell_quote(&worktree_base),
            shell_quote(&remote_root),
            shell_quote(&path),
            shell_quote(&existing_branch),
        );
        let output = run_remote_shell(machine, None, &command)?;
        if !output.status.success() {
            return Err(git_error(
                &output,
                "Unable to create remote Git worktree for that branch.",
            ));
        }
        return Ok(WorktreePlacement {
            repo_root: remote_root,
            path,
            branch: existing_branch,
            base_ref: resolved_base,
            machine: machine.clone(),
            machine_label: machine_label(machine),
        });
    }
    let requested_branch_name = clean_opt(branch_name.map(ToOwned::to_owned));
    if let Some(custom_branch) = requested_branch_name.as_deref() {
        let check = run_remote_git(
            machine,
            &remote_root,
            &["check-ref-format", "--branch", custom_branch],
        )?;
        if !check.status.success() {
            return Err(CoreError::new(
                "branchName",
                "That branch name is not valid.",
            ));
        }
        let existing = run_remote_git(
            machine,
            &remote_root,
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                &format!("refs/heads/{custom_branch}"),
            ],
        )?;
        if existing.status.success() {
            return Err(CoreError::new(
                "branchExists",
                format!("Branch {custom_branch} already exists."),
            ));
        }
    }
    let mut attempt = 1u32;
    loop {
        let candidate = if attempt == 1 {
            slug.clone()
        } else {
            format!("{slug}-{attempt}")
        };
        let branch = requested_branch_name
            .clone()
            .unwrap_or_else(|| format!("worktree/{candidate}"));
        let path = format!("{worktree_base}/{candidate}");
        let branch_check = run_remote_git(
            machine,
            &remote_root,
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                &format!("refs/heads/{branch}"),
            ],
        )?;
        if branch_check.status.success() {
            attempt += 1;
            if attempt > 99 {
                return Err(CoreError::new(
                    "worktreeName",
                    "Unable to allocate a unique remote worktree branch name.",
                ));
            }
            continue;
        }
        let command = format!(
            "mkdir -p {} && git -C {} worktree add -b {} {} {}",
            shell_quote(&worktree_base),
            shell_quote(&remote_root),
            shell_quote(&branch),
            shell_quote(&path),
            shell_quote(&resolved_base),
        );
        let output = run_remote_shell(machine, None, &command)?;
        if !output.status.success() {
            return Err(git_error(&output, "Unable to create remote Git worktree."));
        }
        return Ok(WorktreePlacement {
            repo_root: remote_root,
            path,
            branch,
            base_ref: resolved_base,
            machine: machine.clone(),
            machine_label: machine_label(machine),
        });
    }
}

fn cleanup_placements(placements: &[WorktreePlacement]) {
    for placement in placements {
        if placement.machine.kind == "local" {
            if let Ok(repo) = Path::new(&placement.repo_root).canonicalize() {
                let _ = run_git(&repo, &["worktree", "remove", &placement.path]);
                let _ = run_git(&repo, &["branch", "-D", &placement.branch]);
            }
        }
    }
}

fn role_blueprint(index: usize) -> (&'static str, &'static str, &'static str) {
    match index {
        0 => ("Implementation", "implement", "implement"),
        1 => ("Tests", "test", "tests"),
        2 => ("Review", "review", "review"),
        _ => ("Verification", "custom", "verify"),
    }
}

fn role_task(role: &str, prompt: &str) -> String {
    match role {
        "implement" => format!(
            "Implement the requested change in this isolated worktree.\n\nTask:\n{prompt}\n\nInspect the repository, make focused edits, run relevant checks, and finish with a concise summary of files changed and verification."
        ),
        "test" => format!(
            "Add or update automated tests for this task in this isolated worktree.\n\nTask:\n{prompt}\n\nFocus on regression coverage. Do not refactor unrelated code. Report the test commands and results."
        ),
        "review" => format!(
            "Review the repository and the requested change in this isolated worktree.\n\nTask:\n{prompt}\n\nIdentify correctness risks, edge cases, security issues, and missing tests. Make only minimal safe fixes and report concrete findings."
        ),
        _ => format!(
            "Independently verify this task in this isolated worktree.\n\nTask:\n{prompt}\n\nInspect relevant code, run checks or builds, and report concrete findings and remaining risks."
        ),
    }
}

fn default_worker_instructions(worker_id: &str, name: &str) -> String {
    format!(
        "You are {name} ({worker_id}) in a LUMINA orchestrated run. Work only in the assigned Git worktree. Keep changes focused and reviewable. End with a concise summary of what changed, what you verified, and anything that needs the coordinator."
    )
}

fn add_activity(
    activities: &mut Vec<OrchestrateActivity>,
    kind: &str,
    text: impl Into<String>,
    worker_id: Option<&str>,
) -> OrchestrateActivity {
    let created_at = now_ms();
    let activity = OrchestrateActivity {
        id: format!("act-{}-{}", created_at as u64, activities.len()),
        kind: kind.to_string(),
        text: text.into(),
        time: "now".to_string(),
        worker_id: worker_id.map(ToOwned::to_owned),
        created_at,
    };
    activities.push(activity.clone());
    if activities.len() > MAX_ACTIVITIES {
        let overflow = activities.len() - MAX_ACTIVITIES;
        activities.drain(0..overflow);
    }
    activity
}

fn is_worker_lifecycle_status(status: &str) -> bool {
    matches!(
        status,
        "queued" | "running" | "needs_you" | "paused" | "done" | "failed"
    )
}

fn recalc_run_status(run: &mut OrchestrateRun) {
    if run.workers.is_empty() {
        return;
    }
    let next = if run
        .workers
        .iter()
        .any(|worker| worker.status == "needs_you")
    {
        "needs_you"
    } else if run
        .workers
        .iter()
        .any(|worker| matches!(worker.status.as_str(), "running" | "queued"))
    {
        "running"
    } else if run.workers.iter().all(|worker| worker.status == "done") {
        "completed"
    } else if run.workers.iter().any(|worker| worker.status == "failed") {
        "failed"
    } else if run.workers.iter().any(|worker| worker.status == "paused") {
        "paused"
    } else {
        return;
    };
    if run.status != next {
        run.status = next.to_string();
    }
    run.updated_at = now_ms();
}

fn set_plan_owner_status(plan: &mut [OrchestratePlanStep], worker_id: &str, status: &str) {
    let (plan_status, meta) = match status {
        "done" => ("done", "done"),
        "blocked" | "failed" => ("blocked", "failed"),
        "paused" => ("todo", "paused"),
        "queued" => ("active", "queued"),
        "needs_you" => ("active", "needs_you"),
        "active" | "running" => ("active", "running"),
        _ => ("todo", "queued"),
    };
    for step in plan {
        if step.owner == worker_id {
            step.status = plan_status.to_string();
            step.meta = meta.to_string();
        }
    }
}

fn normalize_worktree_git_status(worktree: &mut OrchestrateWorktree) -> bool {
    if worktree.git_status == "unknown" {
        if matches!(
            worktree.status.as_str(),
            "clean" | "dirty" | "merged" | "error"
        ) {
            worktree.git_status = worktree.status.clone();
            return true;
        }
        return false;
    }
    if matches!(
        worktree.git_status.as_str(),
        "clean" | "dirty" | "merged" | "error"
    ) {
        return false;
    }
    worktree.git_status = match worktree.status.as_str() {
        "clean" | "dirty" | "merged" | "error" => worktree.status.clone(),
        _ => "unknown".to_string(),
    };
    true
}

fn reconcile_worktree_status(
    worktree: &mut OrchestrateWorktree,
    worker_status: Option<&str>,
) -> bool {
    let before_status = worktree.status.clone();
    let before_git_status = worktree.git_status.clone();
    normalize_worktree_git_status(worktree);
    if worktree.git_status == "error" {
        worktree.status = "error".to_string();
    } else if let Some(status) = worker_status.filter(|status| is_worker_lifecycle_status(status)) {
        if worktree.git_status == "merged" {
            if matches!(status, "queued" | "running" | "needs_you" | "paused") {
                worktree.git_status = "unknown".to_string();
                worktree.status = status.to_string();
            } else {
                worktree.status = "merged".to_string();
            }
        } else {
            worktree.status = status.to_string();
        };
    } else if matches!(
        worktree.git_status.as_str(),
        "clean" | "dirty" | "merged" | "error"
    ) {
        worktree.status = worktree.git_status.clone();
    } else {
        worktree.status = if worktree.changed_files > 0 {
            "dirty"
        } else {
            "clean"
        }
        .to_string();
    }
    let changed = worktree.status != before_status || worktree.git_status != before_git_status;
    if changed {
        worktree.updated_at = now_ms();
    }
    changed
}

fn reconcile_worktree_statuses(data: &mut PersistedOrchestration) -> bool {
    let worker_statuses: HashMap<(String, String), String> = data
        .runs
        .iter()
        .flat_map(|run| {
            run.workers
                .iter()
                .map(move |worker| ((run.id.clone(), worker.id.clone()), worker.status.clone()))
        })
        .collect();
    let mut changed = false;
    for worktree in &mut data.worktrees {
        let worker_status = match (&worktree.run_id, &worktree.worker_id) {
            (Some(run_id), Some(worker_id)) => worker_statuses
                .get(&(run_id.clone(), worker_id.clone()))
                .map(String::as_str),
            _ => None,
        };
        changed |= reconcile_worktree_status(worktree, worker_status);
    }
    changed
}

fn sync_worktree_for_worker(
    data: &mut PersistedOrchestration,
    run_id: &str,
    worker_id: &str,
    worker_status: &str,
) {
    for worktree in &mut data.worktrees {
        if worktree.run_id.as_deref() == Some(run_id)
            && worktree.worker_id.as_deref() == Some(worker_id)
        {
            reconcile_worktree_status(worktree, Some(worker_status));
        }
    }
}

fn next_worker_slot(workers: &[OrchestrateWorker]) -> usize {
    let mut slot = 1;
    while workers.iter().any(|worker| worker.id == format!("W{slot}")) {
        slot += 1;
    }
    slot
}

fn upsert_item(items: &mut Vec<AgentItem>, item: AgentItem) {
    let mut item = item;
    if item.text.chars().count() > MAX_ITEM_TEXT {
        item.text = truncate_chars(&item.text, MAX_ITEM_TEXT);
    }
    if item
        .output
        .as_ref()
        .map(|text| text.chars().count() > MAX_ITEM_TEXT)
        .unwrap_or(false)
    {
        item.output = item
            .output
            .as_ref()
            .map(|text| truncate_chars(text, MAX_ITEM_TEXT));
    }
    if let Some(existing) = items.iter_mut().find(|entry| entry.id == item.id) {
        *existing = item;
    } else {
        items.push(item);
        if items.len() > MAX_TRANSCRIPT_ITEMS {
            let overflow = items.len() - MAX_TRANSCRIPT_ITEMS;
            items.drain(0..overflow);
        }
    }
}

fn latest_assistant_text(items: &[AgentItem]) -> Option<String> {
    items
        .iter()
        .rev()
        .find(|item| item.kind == "assistantMessage" && !item.text.trim().is_empty())
        .map(|item| truncate_chars(item.text.trim(), 800))
}

fn update_bot_item_for_run(
    store: &StoreRef,
    run_id: &str,
    status: &str,
    summary: Option<&str>,
) -> Option<BotWorkItem> {
    let mut data = store.lock().ok()?;
    let item = data
        .bot_items
        .iter_mut()
        .find(|item| item.run_id.as_deref() == Some(run_id))?;
    item.status = status.to_string();
    if let Some(summary) = summary {
        item.summary = Some(truncate_chars(summary, 800));
    }
    item.updated_at = now_ms();
    Some(item.clone())
}

fn update_worker<F>(
    store: &StoreRef,
    run_id: &str,
    worker_id: &str,
    mutator: F,
) -> Option<(OrchestrateRun, OrchestrateWorker)>
where
    F: FnOnce(&mut OrchestrateRun, usize),
{
    let mut data = store.lock().ok()?;
    let run_index = data.runs.iter().position(|run| run.id == run_id)?;
    let worker_index = data.runs[run_index]
        .workers
        .iter()
        .position(|worker| worker.id == worker_id)?;
    {
        let run = &mut data.runs[run_index];
        mutator(run, worker_index);
    }
    let worker_status = data.runs[run_index].workers[worker_index].status.clone();
    sync_worktree_for_worker(&mut data, run_id, worker_id, &worker_status);
    Some((
        data.runs[run_index].clone(),
        data.runs[run_index].workers[worker_index].clone(),
    ))
}

fn worker_key(run_id: &str, worker_id: &str) -> String {
    format!("{run_id}:{worker_id}")
}

impl OrchestrateManager {
    fn start_run(
        &mut self,
        settings: &AppSettings,
        workspace_root: Option<String>,
        options: StartOptions,
    ) -> Result<String, CoreError> {
        let prompt = options.prompt.trim().to_string();
        if prompt.is_empty() {
            return Err(CoreError::new(
                "emptyPrompt",
                "Describe the task to orchestrate.",
            ));
        }
        let topic_id = clean_opt(options.topic_id.clone());
        let topic_snapshot = if let Some(topic_id) = topic_id.as_deref() {
            self.store.lock().ok().and_then(|data| {
                data.topics
                    .iter()
                    .find(|topic| topic.id == topic_id)
                    .cloned()
            })
        } else {
            None
        };
        if topic_id.is_some() && topic_snapshot.is_none() {
            return Err(CoreError::new("topicMissing", "Topic no longer exists."));
        }
        let provider = normalize_provider(
            options
                .provider
                .as_deref()
                .or_else(|| topic_snapshot.as_ref().map(|topic| topic.provider.as_str())),
            &settings.agent.provider,
        );
        let model = clean_opt(options.model.clone()).or_else(|| {
            topic_snapshot
                .as_ref()
                .map(|topic| topic.model.trim().to_string())
                .filter(|value| !value.is_empty())
        });
        let reasoning_effort = clean_opt(options.reasoning_effort.clone()).or_else(|| {
            topic_snapshot
                .as_ref()
                .map(|topic| topic.reasoning_effort.trim().to_string())
                .filter(|value| !value.is_empty())
        });
        let permission_mode = clean_opt(options.permission_mode.clone()).or_else(|| {
            topic_snapshot
                .as_ref()
                .map(|topic| topic.permission_mode.trim().to_string())
                .filter(|value| !value.is_empty())
        });
        let topic_project_root = topic_snapshot
            .as_ref()
            .map(|topic| topic.project_root.trim().to_string())
            .filter(|value| !value.is_empty());
        let title = clean_opt(options.title).unwrap_or_else(|| title_from_prompt(&prompt));
        let machine = select_machine(&settings.orchestrate, options.machine_id.as_deref());
        let repo_hint = if machine.kind == "local" {
            clean_opt(options.project_root)
                .or(topic_project_root)
                .or(workspace_root)
                .or_else(|| {
                    self.default_cwd
                        .as_ref()
                        .map(|path| path.to_string_lossy().into_owned())
                })
        } else {
            clean_opt(Some(machine.remote_root.clone()))
        };
        let worker_count = options.worker_count.clamp(1, 4);
        let (run_seq, worktree_ids) = {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.next_run_seq += 1;
            let run_seq = data.next_run_seq;
            let mut ids = Vec::new();
            for _ in 0..worker_count {
                data.next_worktree_seq += 1;
                ids.push(format!("wt-{}", data.next_worktree_seq));
            }
            (run_seq, ids)
        };
        let run_id = format!("run-{run_seq}");
        let mut placements = Vec::new();
        let mut worktrees = Vec::new();
        for index in 0..worker_count as usize {
            let (name, _role, slug) = role_blueprint(index);
            let worker_id = format!("W{}", index + 1);
            let branch_name = if index == 0 {
                options.worktree_branch_name.as_deref()
            } else {
                None
            };
            let reuse_existing_branch = index == 0 && options.reuse_existing_branch;
            let placement = match prepare_worktree(
                &settings.orchestrate,
                &machine,
                repo_hint.clone(),
                name,
                options.base_ref.as_deref(),
                slug,
                branch_name,
                reuse_existing_branch,
            ) {
                Ok(placement) => placement,
                Err(error) => {
                    cleanup_placements(&placements);
                    return Err(error);
                }
            };
            let created_at = now_ms();
            worktrees.push(OrchestrateWorktree {
                id: worktree_ids[index].clone(),
                name: name.to_string(),
                branch: placement.branch.clone(),
                path: placement.path.clone(),
                repo_root: placement.repo_root.clone(),
                base_ref: placement.base_ref.clone(),
                machine_id: placement.machine.id.clone(),
                machine_label: placement.machine_label.clone(),
                worker_id: Some(worker_id),
                run_id: Some(run_id.clone()),
                topic_id: topic_id.clone(),
                status: "queued".to_string(),
                git_status: "unknown".to_string(),
                additions: 0,
                deletions: 0,
                changed_files: 0,
                is_main: false,
                created_at,
                updated_at: created_at,
            });
            placements.push(placement);
        }
        let now = now_ms();
        let mut workers = Vec::new();
        for index in 0..worker_count as usize {
            let (name, role, _) = role_blueprint(index);
            let worker_id = format!("W{}", index + 1);
            let single_name = options.single_worker_name.clone().filter(|_| index == 0);
            let worker_name = single_name.unwrap_or_else(|| name.to_string());
            let task = role_task(role, &prompt);
            let instructions = options
                .instructions
                .clone()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or_else(|| default_worker_instructions(&worker_id, &worker_name));
            let permission = resolve_permission(&provider, permission_mode.as_deref(), settings);
            workers.push(OrchestrateWorker {
                id: worker_id,
                name: worker_name,
                role: role.to_string(),
                provider: provider.clone(),
                model: model.clone(),
                reasoning_effort: reasoning_effort.clone(),
                permission_mode: Some(permission),
                status: "queued".to_string(),
                progress: 0,
                task,
                instructions,
                summary: None,
                error: None,
                worktree_id: Some(worktree_ids[index].clone()),
                topic_id: topic_id.clone(),
                branch: worktrees[index].branch.clone(),
                worktree_path: Some(worktrees[index].path.clone()),
                machine_id: machine.id.clone(),
                session_id: None,
                additions: 0,
                deletions: 0,
                transcript: Vec::new(),
                pending_approvals: Vec::new(),
                started_at: None,
                finished_at: None,
                updated_at: now,
            });
        }
        let mut run = OrchestrateRun {
            id: run_id.clone(),
            title: title.clone(),
            prompt: prompt.clone(),
            status: "running".to_string(),
            lead_provider: provider,
            lead_message: format!(
                "**Lumina Lead**  I split `{title}` across {worker_count} isolated worktree{} on **{}**. W1 is implementing, W2 is preparing verification, and W3 is reviewing the change.",
                if worker_count == 1 { "" } else { "s" },
                machine_label(&machine)
            ),
            machine_id: machine.id.clone(),
            topic_id: topic_id.clone(),
            is_sample: false,
            plan: vec![
                OrchestratePlanStep {
                    id: format!("{run_id}-scope"),
                    title: "Scope the task".to_string(),
                    status: "done".to_string(),
                    owner: "Lead".to_string(),
                    meta: "just now".to_string(),
                },
                OrchestratePlanStep {
                    id: format!("{run_id}-implement"),
                    title: workers
                        .first()
                        .map(|worker| worker.name.clone())
                        .unwrap_or_else(|| "Implement change".to_string()),
                    status: "active".to_string(),
                    owner: "W1".to_string(),
                    meta: "queued".to_string(),
                },
                OrchestratePlanStep {
                    id: format!("{run_id}-verify"),
                    title: "Add regression tests".to_string(),
                    status: "todo".to_string(),
                    owner: if worker_count >= 2 {
                        "W2".to_string()
                    } else {
                        "Lead".to_string()
                    },
                    meta: "queued".to_string(),
                },
                OrchestratePlanStep {
                    id: format!("{run_id}-review"),
                    title: "Review + merge".to_string(),
                    status: if worker_count >= 3 {
                        "active".to_string()
                    } else {
                        "blocked".to_string()
                    },
                    owner: if worker_count >= 3 {
                        "W3".to_string()
                    } else {
                        "Lead".to_string()
                    },
                    meta: "waiting".to_string(),
                },
            ],
            workers,
            activities: Vec::new(),
            created_at: now,
            updated_at: now,
        };
        add_activity(
            &mut run.activities,
            "nodes",
            format!(
                "Lead split the task across {worker_count} worktree{} on **{}**",
                if worker_count == 1 { "" } else { "s" },
                machine_label(&machine)
            ),
            None,
        );
        for worker in &run.workers {
            add_activity(
                &mut run.activities,
                "git",
                format!(
                    "{} assigned **{}** · `{}`",
                    worker.id, worker.name, worker.branch
                ),
                Some(&worker.id),
            );
        }
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.worktrees.extend(worktrees.iter().cloned());
            data.runs.retain(|existing| existing.id != run_id);
            data.runs.insert(0, run.clone());
            if data.runs.len() > 20 {
                data.runs.truncate(20);
            }
            if let Some(bot_id) = options.bot_id.as_deref() {
                if let Some(item) = data.bot_items.iter_mut().find(|item| {
                    item.bot_id == bot_id && item.status == "queued" && item.run_id.is_none()
                }) {
                    item.run_id = Some(run_id.clone());
                    item.status = "running".to_string();
                    item.updated_at = now;
                }
            }
            data.active_run_id = Some(run_id.clone());
            if let Some(topic_id) = topic_id.as_deref() {
                if let Some(topic) = data.topics.iter_mut().find(|topic| topic.id == topic_id) {
                    topic.status = "running".to_string();
                    let branches = worktrees
                        .iter()
                        .map(|worktree| format!("{} · `{}`", worktree.name, worktree.branch))
                        .collect::<Vec<_>>()
                        .join("\n");
                    push_topic_activity(
                        topic,
                        "plan",
                        "Worktree run started",
                        format!(
                            "已从话题启动 {worker_count} 个隔离 worktree：\n{branches}\n\nWorker 会自动接收话题路径、摘要和共享记忆；完成后结果会回写到这里。"
                        ),
                    );
                }
            }
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);

        for worker in &run.workers {
            let fresh_prompt = worker.task.clone();
            let _ = self.spawn_worker(settings, &run_id, &worker.id, Some(&fresh_prompt));
        }
        persist_store(&self.state_path, &self.store);
        Ok(run_id)
    }

    #[allow(clippy::too_many_arguments)]
    fn create_worktree_request(
        &mut self,
        settings: &AppSettings,
        workspace_root: Option<String>,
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
    ) -> Result<(), CoreError> {
        let name = name.trim().to_string();
        if name.is_empty() {
            return Err(CoreError::new("worktreeName", "Worktree name is required."));
        }
        let reuse_existing_branch = branch_mode
            .as_deref()
            .map(|value| value.eq_ignore_ascii_case("existing"))
            .unwrap_or(false);
        let requested_branch_name = clean_opt(branch_name.clone()).or_else(|| {
            if reuse_existing_branch {
                clean_opt(base_ref.clone())
            } else {
                None
            }
        });
        let resolved_base_ref = if reuse_existing_branch {
            None
        } else {
            base_ref.clone()
        };
        let topic_id = clean_opt(topic_id);
        let topic = if let Some(topic_id) = topic_id.as_deref() {
            Some(
                self.store
                    .lock()
                    .ok()
                    .and_then(|data| {
                        data.topics
                            .iter()
                            .find(|topic| topic.id == topic_id)
                            .cloned()
                    })
                    .ok_or_else(|| CoreError::new("topicMissing", "Topic no longer exists."))?,
            )
        } else {
            None
        };
        let provider = provider.or_else(|| topic.as_ref().map(|topic| topic.provider.clone()));
        let topic_id_for_worker = topic_id.clone();
        let model = clean_opt(model).or_else(|| {
            topic
                .as_ref()
                .map(|topic| topic.model.trim().to_string())
                .filter(|value| !value.is_empty())
        });
        let reasoning_effort = clean_opt(reasoning_effort).or_else(|| {
            topic
                .as_ref()
                .map(|topic| topic.reasoning_effort.trim().to_string())
                .filter(|value| !value.is_empty())
        });
        let permission_mode = clean_opt(permission_mode).or_else(|| {
            topic
                .as_ref()
                .map(|topic| topic.permission_mode.trim().to_string())
                .filter(|value| !value.is_empty())
        });
        let repo_root = clean_opt(repo_root).or_else(|| {
            topic
                .as_ref()
                .map(|topic| topic.project_root.trim().to_string())
                .filter(|value| !value.is_empty())
        });
        if let Some(prompt) = clean_opt(prompt) {
            let options = StartOptions {
                prompt,
                title: Some(name.clone()),
                provider,
                model,
                reasoning_effort,
                permission_mode,
                machine_id,
                project_root: repo_root.or(workspace_root.clone()),
                worker_count: 1,
                instructions: None,
                single_worker_name: Some(name),
                bot_id: None,
                base_ref: resolved_base_ref.clone(),
                worktree_branch_name: requested_branch_name.clone(),
                reuse_existing_branch,
                topic_id: topic_id_for_worker,
            };
            let _ = self.start_run(settings, workspace_root, options)?;
            return Ok(());
        }
        let machine = select_machine(&settings.orchestrate, machine_id.as_deref());
        let repo_hint = if machine.kind == "local" {
            repo_root.or(workspace_root)
        } else {
            None
        };
        let placement = prepare_worktree(
            &settings.orchestrate,
            &machine,
            repo_hint,
            &name,
            resolved_base_ref.as_deref(),
            &name,
            requested_branch_name.as_deref(),
            reuse_existing_branch,
        )?;
        let id = {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.next_worktree_seq += 1;
            format!("wt-{}", data.next_worktree_seq)
        };
        let now = now_ms();
        let worktree = OrchestrateWorktree {
            id,
            name: name.clone(),
            branch: placement.branch,
            path: placement.path,
            repo_root: placement.repo_root,
            base_ref: placement.base_ref,
            machine_id: placement.machine.id,
            machine_label: placement.machine_label,
            worker_id: None,
            run_id: None,
            topic_id: topic_id_for_worker.clone(),
            status: "clean".to_string(),
            git_status: "clean".to_string(),
            additions: 0,
            deletions: 0,
            changed_files: 0,
            is_main: false,
            created_at: now,
            updated_at: now,
        };
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.worktrees.push(worktree.clone());
            if let Some(topic_id) = topic_id.as_deref() {
                if let Some(topic) = data.topics.iter_mut().find(|topic| topic.id == topic_id) {
                    push_topic_activity(
                        topic,
                        "plan",
                        "Worktree created",
                        format!(
                            "已创建并关联 worktree **{}**（`{}`）。还没有运行 Worker；可以从这个话题或 Worktree 页面启动。",
                            worktree.name, worktree.branch
                        ),
                    );
                }
            }
        }
        persist_store(&self.state_path, &self.store);
        emit_event(&self.sink, OrchestrateEvent::WorktreeUpdated { worktree });
        emit_snapshot(self, settings);
        Ok(())
    }

    fn add_worker(
        &mut self,
        settings: &AppSettings,
        workspace_root: Option<String>,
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
    ) -> Result<(), CoreError> {
        let prompt = prompt.trim().to_string();
        if prompt.is_empty() {
            return Err(CoreError::new(
                "emptyPrompt",
                "Describe what the new worker should do.",
            ));
        }
        let run_id = run_id
            .filter(|id| !id.trim().is_empty())
            .or_else(|| {
                self.store
                    .lock()
                    .ok()
                    .and_then(|data| data.active_run_id.clone())
            })
            .ok_or_else(|| CoreError::new("runMissing", "Start an orchestration run first."))?;
        let existing_run = self
            .store
            .lock()
            .ok()
            .and_then(|data| data.runs.iter().find(|run| run.id == run_id).cloned())
            .ok_or_else(|| {
                CoreError::new("runMissing", "That orchestration run no longer exists.")
            })?;
        let topic_id = existing_run.topic_id.clone().or_else(|| {
            self.store.lock().ok().and_then(|data| {
                data.worktrees
                    .iter()
                    .find(|worktree| worktree.run_id.as_deref() == Some(run_id.as_str()))
                    .and_then(|worktree| worktree.topic_id.clone())
            })
        });
        let slot = next_worker_slot(&existing_run.workers);
        let worker_id = format!("W{slot}");
        let (default_name, default_role, slug) = role_blueprint(slot.saturating_sub(1));
        let worker_name = clean_opt(name).unwrap_or_else(|| default_name.to_string());
        let worker_role = clean_opt(role).unwrap_or_else(|| default_role.to_string());
        let machine = select_machine(
            &settings.orchestrate,
            machine_id
                .as_deref()
                .or(Some(existing_run.machine_id.as_str())),
        );
        let repo_hint = if machine.kind == "local" {
            workspace_root.or_else(|| {
                self.store.lock().ok().and_then(|data| {
                    data.worktrees
                        .iter()
                        .find(|worktree| worktree.run_id.as_deref() == Some(run_id.as_str()))
                        .map(|worktree| worktree.repo_root.clone())
                })
            })
        } else {
            Some(machine.remote_root.clone())
        };
        let placement = prepare_worktree(
            &settings.orchestrate,
            &machine,
            repo_hint,
            &worker_name,
            base_ref.as_deref(),
            slug,
            None,
            false,
        )?;
        let worktree_id = {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.next_worktree_seq += 1;
            format!("wt-{}", data.next_worktree_seq)
        };
        let now = now_ms();
        let worker_provider = normalize_provider(provider.as_deref(), &existing_run.lead_provider);
        let permission = resolve_permission(&worker_provider, permission_mode.as_deref(), settings);
        let task = role_task(&worker_role, &prompt);
        let instructions = default_worker_instructions(&worker_id, &worker_name);
        let worker = OrchestrateWorker {
            id: worker_id.clone(),
            name: worker_name.clone(),
            role: worker_role,
            provider: worker_provider,
            model: clean_opt(model),
            reasoning_effort: clean_opt(reasoning_effort),
            permission_mode: Some(permission),
            status: "queued".to_string(),
            progress: 0,
            task,
            instructions,
            summary: None,
            error: None,
            worktree_id: Some(worktree_id.clone()),
            topic_id: topic_id.clone(),
            branch: placement.branch.clone(),
            worktree_path: Some(placement.path.clone()),
            machine_id: machine.id.clone(),
            session_id: None,
            additions: 0,
            deletions: 0,
            transcript: Vec::new(),
            pending_approvals: Vec::new(),
            started_at: None,
            finished_at: None,
            updated_at: now,
        };
        let worktree = OrchestrateWorktree {
            id: worktree_id,
            name: worker_name,
            branch: placement.branch.clone(),
            path: placement.path.clone(),
            repo_root: placement.repo_root,
            base_ref: placement.base_ref,
            machine_id: placement.machine.id,
            machine_label: placement.machine_label,
            worker_id: Some(worker_id.clone()),
            run_id: Some(run_id.clone()),
            topic_id: topic_id.clone(),
            status: "queued".to_string(),
            git_status: "unknown".to_string(),
            additions: 0,
            deletions: 0,
            changed_files: 0,
            is_main: false,
            created_at: now,
            updated_at: now,
        };
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.worktrees.push(worktree.clone());
            let run = data
                .runs
                .iter_mut()
                .find(|run| run.id == run_id)
                .ok_or_else(|| {
                    CoreError::new("runMissing", "That orchestration run no longer exists.")
                })?;
            run.workers.push(worker.clone());
            run.plan.insert(
                run.plan.len().saturating_sub(1),
                OrchestratePlanStep {
                    id: format!("{run_id}-{}", worker.id),
                    title: worker.name.clone(),
                    status: "active".to_string(),
                    owner: worker.id.clone(),
                    meta: "queued".to_string(),
                },
            );
            add_activity(
                &mut run.activities,
                "nodes",
                format!(
                    "Lead added **{} · {}** in `{}`",
                    worker.id, worker.name, worker.branch
                ),
                Some(&worker.id),
            );
            recalc_run_status(run);
            if let Some(topic_id) = topic_id.as_deref() {
                if let Some(topic) = data.topics.iter_mut().find(|topic| topic.id == topic_id) {
                    topic.status = "running".to_string();
                    push_topic_activity(
                        topic,
                        "plan",
                        "Worker added",
                        format!(
                            "已向话题关联的并行 run 添加 **{} · {}**（`{}`）。新 Worker 会继承此话题的上下文与共享记忆。",
                            worker.id, worker.name, worker.branch
                        ),
                    );
                }
            }
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        self.spawn_worker(settings, &run_id, &worker.id, None)?;
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn spawn_worker(
        &mut self,
        settings: &AppSettings,
        run_id: &str,
        worker_id: &str,
        prompt_override: Option<&str>,
    ) -> Result<(), CoreError> {
        let (worker, topic_id) = {
            let data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            let run = data
                .runs
                .iter()
                .find(|run| run.id == run_id)
                .ok_or_else(|| {
                    CoreError::new("runMissing", "Orchestration run no longer exists.")
                })?;
            let worker = run
                .workers
                .iter()
                .find(|worker| worker.id == worker_id)
                .cloned()
                .ok_or_else(|| CoreError::new("workerMissing", "Worker no longer exists."))?;
            let topic_id = resolve_worker_topic_id(&data, run, &worker);
            (worker, topic_id)
        };
        let machine = select_machine(&settings.orchestrate, Some(&worker.machine_id));
        let base_prompt = prompt_override
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| worker.task.clone());
        let prompt = if let Some(topic_id) = topic_id.as_deref() {
            match build_worker_topic_context(
                &self.store,
                &self.sink,
                &self.state_path,
                topic_id,
                &base_prompt,
            )? {
                Some(context) => format!("{context}\n\n[Worker Task]\n{base_prompt}"),
                None => base_prompt,
            }
        } else {
            base_prompt
        };
        let instructions = if worker.instructions.trim().is_empty() {
            default_worker_instructions(&worker.id, &worker.name)
        } else {
            worker.instructions.clone()
        };
        let Some(worktree_path) = worker
            .worktree_path
            .clone()
            .filter(|path| !path.trim().is_empty())
        else {
            let error = CoreError::new("worktreeMissing", "Worker has no worktree path.");
            fail_worker(
                &self.store,
                &self.sink,
                &self.state_path,
                run_id,
                worker_id,
                &error.message,
            );
            return Err(error);
        };
        let (tx, rx) = mpsc::channel::<WorkerSignal>();
        if machine.kind == "local" {
            let store = Arc::clone(&self.store);
            let sink = Arc::clone(&self.sink);
            let state_path = self.state_path.clone();
            let run_id = run_id.to_string();
            let worker_id = worker_id.to_string();
            let provider = worker.provider.clone();
            let model = worker.model.clone();
            let effort = worker.reasoning_effort.clone();
            let permission = worker.permission_mode.clone();
            let runtime_profiles = settings.agent.provider_profiles.clone();
            let agent_tx = tx.clone();
            let thread_name = format!("lumina-orch-{run_id}-{worker_id}");
            let thread_run_id = run_id.clone();
            let thread_worker_id = worker_id.clone();
            let spawn_result = thread::Builder::new().name(thread_name).spawn(move || {
                run_local_worker_thread(
                    thread_run_id,
                    thread_worker_id,
                    worktree_path,
                    provider,
                    model,
                    effort,
                    permission,
                    runtime_profiles,
                    prompt,
                    instructions,
                    store,
                    sink,
                    state_path,
                    rx,
                    agent_tx,
                );
            });
            if let Err(error) = spawn_result {
                let error = CoreError::new("workerThread", error.to_string());
                fail_worker(
                    &self.store,
                    &self.sink,
                    &self.state_path,
                    &run_id,
                    &worker_id,
                    &error.message,
                );
                return Err(error);
            }
        } else {
            let store = Arc::clone(&self.store);
            let sink = Arc::clone(&self.sink);
            let state_path = self.state_path.clone();
            let run_id = run_id.to_string();
            let worker_id = worker_id.to_string();
            let machine_clone = machine.clone();
            let runtime_profiles = settings.agent.provider_profiles.clone();
            let thread_name = format!("lumina-orch-{run_id}-{worker_id}");
            let thread_run_id = run_id.clone();
            let thread_worker_id = worker_id.clone();
            let spawn_result = thread::Builder::new().name(thread_name).spawn(move || {
                run_remote_worker_thread(
                    thread_run_id,
                    thread_worker_id,
                    worker.provider.clone(),
                    worker.model.clone(),
                    worker.reasoning_effort.clone(),
                    worker.permission_mode.clone(),
                    runtime_profiles,
                    prompt,
                    instructions,
                    worktree_path,
                    machine_clone,
                    store,
                    sink,
                    state_path,
                );
            });
            if let Err(error) = spawn_result {
                let error = CoreError::new("workerThread", error.to_string());
                fail_worker(
                    &self.store,
                    &self.sink,
                    &self.state_path,
                    &run_id,
                    &worker_id,
                    &error.message,
                );
                return Err(error);
            }
        }
        self.workers.insert(worker_key(run_id, worker_id), tx);
        Ok(())
    }
}

fn run_local_worker_thread(
    run_id: String,
    worker_id: String,
    cwd: String,
    provider: String,
    model: Option<String>,
    reasoning_effort: Option<String>,
    permission_mode: Option<String>,
    runtime_profiles: Vec<lumina_protocol::AgentProviderProfile>,
    prompt: String,
    instructions: String,
    store: StoreRef,
    sink: SinkRef,
    state_path: PathBuf,
    rx: mpsc::Receiver<WorkerSignal>,
    agent_tx: mpsc::Sender<WorkerSignal>,
) {
    let agent_sink: crate::agent::AgentEventSink = Arc::new(move |event| {
        let _ = agent_tx.send(WorkerSignal::Agent(event));
    });
    let mut manager = AgentManager::new(Some(PathBuf::from(&cwd)), Some(agent_sink));
    manager.configure_runtime(runtime_profiles, provider.clone());
    let initial = manager.send_message(
        None,
        prompt.clone(),
        Some(cwd.clone()),
        model.clone(),
        reasoning_effort.clone(),
        Some(provider.clone()),
        Some(instructions.clone()),
        None,
        None,
        permission_mode.clone(),
    );
    let mut thread_id: Option<String>;
    let mut active_turn_id: Option<String>;
    let mut activity_items: HashSet<String> = HashSet::new();
    match initial {
        Ok(snapshot) => {
            thread_id = snapshot.thread_id.clone();
            active_turn_id = snapshot.active_turn_id.clone();
            let now = now_ms();
            if let Some((run, worker)) = update_worker(&store, &run_id, &worker_id, |run, index| {
                let worker = &mut run.workers[index];
                let wid = worker.id.clone();
                let branch = worker.branch.clone();
                worker.status = if snapshot.pending_approvals.is_empty() {
                    "running".to_string()
                } else {
                    "needs_you".to_string()
                };
                worker.session_id = snapshot.thread_id.clone();
                worker.started_at = Some(now);
                worker.finished_at = None;
                worker.error = None;
                worker.progress = 12;
                worker.updated_at = now;
                worker.pending_approvals = snapshot.pending_approvals.clone();
                if !snapshot.items.is_empty() {
                    worker.transcript = snapshot.items.clone();
                }
                set_plan_owner_status(&mut run.plan, &wid, "running");
                add_activity(
                    &mut run.activities,
                    "git",
                    format!("{} started on **{}**", wid, branch),
                    Some(&wid),
                );
                recalc_run_status(run);
            }) {
                emit_event(
                    &sink,
                    OrchestrateEvent::WorkerUpdated {
                        run_id: run_id.clone(),
                        worker,
                    },
                );
                emit_event(&sink, OrchestrateEvent::RunUpdated { run });
            }
            persist_store(&state_path, &store);
            sync_topic_worker_state(&store, &sink, &state_path, &run_id, &worker_id);
        }
        Err(error) => {
            fail_worker(
                &store,
                &sink,
                &state_path,
                &run_id,
                &worker_id,
                &error.message,
            );
            return;
        }
    }

    for signal in rx {
        match signal {
            WorkerSignal::Command(command) => match command {
                WorkerCommand::Shutdown => {
                    manager.shutdown();
                    break;
                }
                WorkerCommand::Stop => {
                    if let Some(id) = thread_id.as_deref() {
                        let turn = active_turn_id.clone().unwrap_or_default();
                        let _ = manager.interrupt(id, &turn);
                    }
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            if !matches!(worker.status.as_str(), "running" | "queued" | "needs_you")
                            {
                                return;
                            }
                            let wid = worker.id.clone();
                            worker.status = "paused".to_string();
                            worker.pending_approvals.clear();
                            worker.progress = worker.progress.min(95);
                            worker.updated_at = now_ms();
                            set_plan_owner_status(&mut run.plan, &wid, "paused");
                            recalc_run_status(run);
                        })
                    {
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                    }
                    persist_store(&state_path, &store);
                    sync_topic_worker_state(&store, &sink, &state_path, &run_id, &worker_id);
                }
                WorkerCommand::RespondApproval {
                    request_id,
                    decision,
                    answer,
                } => {
                    let result = manager.respond_approval(&request_id, decision, answer);
                    if result.is_ok() {
                        if let Some((run, worker)) =
                            update_worker(&store, &run_id, &worker_id, |run, index| {
                                let worker = &mut run.workers[index];
                                let wid = worker.id.clone();
                                worker
                                    .pending_approvals
                                    .retain(|approval| approval.request_id != request_id);
                                if worker.pending_approvals.is_empty()
                                    && worker.status == "needs_you"
                                {
                                    worker.status = "running".to_string();
                                    worker.finished_at = None;
                                }
                                worker.updated_at = now_ms();
                                let plan_status = if worker.status == "needs_you" {
                                    "needs_you"
                                } else if worker.status == "running" {
                                    "running"
                                } else {
                                    worker.status.as_str()
                                };
                                set_plan_owner_status(&mut run.plan, &wid, plan_status);
                                recalc_run_status(run);
                            })
                        {
                            emit_event(
                                &sink,
                                OrchestrateEvent::WorkerUpdated {
                                    run_id: run_id.clone(),
                                    worker,
                                },
                            );
                            emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                        }
                        persist_store(&state_path, &store);
                        sync_topic_worker_state(&store, &sink, &state_path, &run_id, &worker_id);
                    }
                }
                WorkerCommand::Message(text) => {
                    let text = text.trim().to_string();
                    if text.is_empty() {
                        continue;
                    }
                    let result = manager.send_message(
                        thread_id.clone(),
                        text,
                        Some(cwd.clone()),
                        model.clone(),
                        reasoning_effort.clone(),
                        Some(provider.clone()),
                        Some(instructions.clone()),
                        None,
                        None,
                        permission_mode.clone(),
                    );
                    match result {
                        Ok(snapshot) => {
                            active_turn_id = snapshot.active_turn_id.clone();
                            if let Some((run, worker)) =
                                update_worker(&store, &run_id, &worker_id, |run, index| {
                                    let worker = &mut run.workers[index];
                                    let wid = worker.id.clone();
                                    worker.status = "running".to_string();
                                    worker.progress = worker.progress.min(20);
                                    worker.finished_at = None;
                                    worker.error = None;
                                    worker.updated_at = now_ms();
                                    set_plan_owner_status(&mut run.plan, &wid, "running");
                                    add_activity(
                                        &mut run.activities,
                                        "chat",
                                        format!("You sent a follow-up to **{wid}**"),
                                        Some(&wid),
                                    );
                                    recalc_run_status(run);
                                })
                            {
                                emit_event(
                                    &sink,
                                    OrchestrateEvent::WorkerUpdated {
                                        run_id: run_id.clone(),
                                        worker,
                                    },
                                );
                                emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                            }
                            persist_store(&state_path, &store);
                        }
                        Err(error) => {
                            if let Some((run, worker)) =
                                update_worker(&store, &run_id, &worker_id, |run, index| {
                                    let worker = &mut run.workers[index];
                                    let wid = worker.id.clone();
                                    worker.status = "failed".to_string();
                                    worker.error = Some(error.message.clone());
                                    worker.finished_at = Some(now_ms());
                                    worker.updated_at = now_ms();
                                    set_plan_owner_status(&mut run.plan, &wid, "blocked");
                                    recalc_run_status(run);
                                })
                            {
                                emit_event(
                                    &sink,
                                    OrchestrateEvent::WorkerUpdated {
                                        run_id: run_id.clone(),
                                        worker,
                                    },
                                );
                                emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                            }
                        }
                    }
                }
            },
            WorkerSignal::Agent(event) => match event {
                AgentEvent::Session { session } => {
                    if let Some(session_thread) = session.thread_id.as_deref() {
                        if thread_id.as_deref().is_none() {
                            thread_id = Some(session_thread.to_string());
                        } else if thread_id.as_deref() != Some(session_thread) {
                            continue;
                        }
                    }
                    active_turn_id = session.active_turn_id.clone();
                    let summary = latest_assistant_text(&session.items);
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            let wid = worker.id.clone();
                            worker.session_id = session.thread_id.clone();
                            worker.pending_approvals = session.pending_approvals.clone();
                            if !session.items.is_empty() {
                                worker.transcript = session.items.clone();
                            }
                            if let Some(summary) = summary {
                                worker.summary = Some(summary);
                            }
                            if !worker.pending_approvals.is_empty() && worker.status != "done" {
                                worker.status = "needs_you".to_string();
                            } else if session.running
                                && matches!(worker.status.as_str(), "queued" | "paused")
                            {
                                worker.status = "running".to_string();
                            }
                            let worker_status = worker.status.clone();
                            worker.updated_at = now_ms();
                            set_plan_owner_status(&mut run.plan, &wid, &worker_status);
                            recalc_run_status(run);
                        })
                    {
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                    }
                }
                AgentEvent::ItemUpserted { item } => {
                    if let Some(session_thread) = thread_id.as_deref() {
                        if !item.thread_id.is_empty() && item.thread_id != session_thread {
                            continue;
                        }
                    }
                    let item_id = item.id.clone();
                    let item_kind = item.kind.clone();
                    let item_status = item.status.clone();
                    let summary = if item.kind == "assistantMessage" && !item.text.trim().is_empty()
                    {
                        Some(truncate_chars(item.text.trim(), 800))
                    } else {
                        None
                    };
                    let activity_text = if item_kind == "commandExecution"
                        && activity_items.insert(item_id.clone())
                    {
                        Some((
                            "terminal",
                            format!(
                                "{} ran `{}`",
                                worker_id,
                                truncate_chars(item.command.as_deref().unwrap_or(&item.title), 96)
                            ),
                        ))
                    } else if item_kind == "fileChange" && activity_items.insert(item_id.clone()) {
                        let names = item
                            .changes
                            .iter()
                            .map(|change| change.path.clone())
                            .take(3)
                            .collect::<Vec<_>>()
                            .join(", ");
                        Some((
                            "edit",
                            format!(
                                "{} edited {}",
                                worker_id,
                                if names.is_empty() {
                                    "files".to_string()
                                } else {
                                    names
                                }
                            ),
                        ))
                    } else {
                        None
                    };
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            let wid = worker.id.clone();
                            upsert_item(&mut worker.transcript, item.clone());
                            if let Some(summary) = summary {
                                worker.summary = Some(summary);
                            }
                            if item_kind == "fileChange" {
                                let additions: u32 = item
                                    .changes
                                    .iter()
                                    .map(|change| {
                                        change
                                            .diff
                                            .lines()
                                            .filter(|line| {
                                                line.starts_with('+') && !line.starts_with("+++")
                                            })
                                            .count() as u32
                                    })
                                    .sum();
                                let deletions: u32 = item
                                    .changes
                                    .iter()
                                    .map(|change| {
                                        change
                                            .diff
                                            .lines()
                                            .filter(|line| {
                                                line.starts_with('-') && !line.starts_with("---")
                                            })
                                            .count() as u32
                                    })
                                    .sum();
                                worker.additions = worker.additions.max(additions);
                                worker.deletions = worker.deletions.max(deletions);
                            }
                            if item_status == "inProgress" {
                                worker.progress = worker.progress.max(25).min(92);
                            } else {
                                worker.progress = (worker.progress + 6).min(92);
                            }
                            worker.updated_at = now_ms();
                            if let Some((kind, text)) = activity_text {
                                add_activity(&mut run.activities, kind, text, Some(&wid));
                            }
                        })
                    {
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                    }
                    persist_store(&state_path, &store);
                }
                AgentEvent::ItemDelta {
                    item_id,
                    target,
                    delta,
                    ..
                } => {
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            if let Some(item) =
                                worker.transcript.iter_mut().find(|item| item.id == item_id)
                            {
                                if target == "output" {
                                    let output = item.output.get_or_insert_with(String::new);
                                    output.push_str(&delta);
                                    if output.chars().count() > MAX_ITEM_TEXT {
                                        *output = truncate_chars(output, MAX_ITEM_TEXT);
                                    }
                                } else {
                                    item.text.push_str(&delta);
                                    if item.text.chars().count() > MAX_ITEM_TEXT {
                                        item.text = truncate_chars(&item.text, MAX_ITEM_TEXT);
                                    }
                                }
                                item.status = "inProgress".to_string();
                            }
                            worker.updated_at = now_ms();
                            if let Some(text) = latest_assistant_text(&worker.transcript) {
                                worker.summary = Some(text);
                            }
                        })
                    {
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        let _ = run;
                    }
                }
                AgentEvent::TurnStarted { turn_id, .. } => {
                    active_turn_id = Some(turn_id);
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            let wid = worker.id.clone();
                            worker.status = "running".to_string();
                            worker.updated_at = now_ms();
                            set_plan_owner_status(&mut run.plan, &wid, "running");
                            recalc_run_status(run);
                        })
                    {
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                    }
                }
                AgentEvent::ApprovalRequested { approval } => {
                    let title = approval.title.clone();
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            let wid = worker.id.clone();
                            if !worker
                                .pending_approvals
                                .iter()
                                .any(|item| item.request_id == approval.request_id)
                            {
                                worker.pending_approvals.push(approval.clone());
                            }
                            worker.status = "needs_you".to_string();
                            worker.updated_at = now_ms();
                            set_plan_owner_status(&mut run.plan, &wid, "needs_you");
                            add_activity(
                                &mut run.activities,
                                "chat",
                                format!("{wid} needs you: {title}"),
                                Some(&wid),
                            );
                            recalc_run_status(run);
                        })
                    {
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                    }
                    persist_store(&state_path, &store);
                    sync_topic_worker_state(&store, &sink, &state_path, &run_id, &worker_id);
                }
                AgentEvent::ApprovalResolved { request_id, .. } => {
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            let wid = worker.id.clone();
                            worker
                                .pending_approvals
                                .retain(|approval| approval.request_id != request_id);
                            if worker.pending_approvals.is_empty() && worker.status == "needs_you" {
                                worker.status = "running".to_string();
                            }
                            worker.updated_at = now_ms();
                            let plan_status = if worker.status == "needs_you" {
                                "needs_you"
                            } else if worker.status == "running" {
                                "running"
                            } else {
                                worker.status.as_str()
                            };
                            set_plan_owner_status(&mut run.plan, &wid, plan_status);
                            recalc_run_status(run);
                        })
                    {
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                    }
                    sync_topic_worker_state(&store, &sink, &state_path, &run_id, &worker_id);
                }
                AgentEvent::TurnCompleted { status, error, .. } => {
                    active_turn_id = None;
                    let terminal_status = if status == "completed" {
                        "done"
                    } else if status == "interrupted" || status == "cancelled" {
                        "paused"
                    } else {
                        "failed"
                    };
                    let error_text = error.clone();
                    let now = now_ms();
                    let (topic_id, summary) = store
                        .lock()
                        .ok()
                        .and_then(|data| {
                            let run = data.runs.iter().find(|run| run.id == run_id)?;
                            let worker =
                                run.workers.iter().find(|worker| worker.id == worker_id)?;
                            Some((
                                resolve_worker_topic_id(&data, run, worker),
                                worker
                                    .summary
                                    .clone()
                                    .or_else(|| latest_assistant_text(&worker.transcript)),
                            ))
                        })
                        .unwrap_or((None, None));
                    let mut result_status = terminal_status.to_string();
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            let wid = worker.id.clone();
                            worker.status = if terminal_status == "done"
                                && !worker.pending_approvals.is_empty()
                            {
                                "needs_you".to_string()
                            } else {
                                terminal_status.to_string()
                            };
                            worker.progress = if worker.status == "done" {
                                100
                            } else {
                                worker.progress.max(40)
                            };
                            worker.finished_at = Some(now);
                            worker.error = error_text.clone();
                            if worker.summary.is_none() {
                                worker.summary = Some(if worker.status == "done" {
                                    "Completed".to_string()
                                } else {
                                    error_text.clone().unwrap_or_else(|| worker.status.clone())
                                });
                            }
                            let status_label = worker.status.clone();
                            set_plan_owner_status(&mut run.plan, &wid, &status_label);
                            add_activity(
                                &mut run.activities,
                                if status_label == "failed" {
                                    "clock"
                                } else {
                                    "check"
                                },
                                format!(
                                    "{} {}",
                                    wid,
                                    match status_label.as_str() {
                                        "done" => "finished",
                                        "paused" => "paused",
                                        "needs_you" => "needs you",
                                        _ => "failed",
                                    }
                                ),
                                Some(&wid),
                            );
                            recalc_run_status(run);
                        })
                    {
                        result_status = worker.status.clone();
                        if let Some(item) = update_bot_item_for_run(
                            &store,
                            &run_id,
                            match worker.status.as_str() {
                                "done" => "completed",
                                "needs_you" => "needs_you",
                                _ => "failed",
                            },
                            summary.as_deref().or(worker.summary.as_deref()),
                        ) {
                            emit_event(&sink, OrchestrateEvent::BotItemUpdated { item });
                        }
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                    }
                    persist_store(&state_path, &store);
                    if let Some(topic_id) = topic_id.as_deref() {
                        record_topic_worker_result(
                            &store,
                            &sink,
                            &state_path,
                            &run_id,
                            &worker_id,
                            topic_id,
                            &result_status,
                            summary.as_deref(),
                        );
                    }
                }
                AgentEvent::Error { message, .. } => {
                    if let Some((run, worker)) =
                        update_worker(&store, &run_id, &worker_id, |run, index| {
                            let worker = &mut run.workers[index];
                            let wid = worker.id.clone();
                            worker.error = Some(message.clone());
                            worker.updated_at = now_ms();
                            add_activity(
                                &mut run.activities,
                                "clock",
                                format!("{wid} error: {}", truncate_chars(&message, 140)),
                                Some(&wid),
                            );
                        })
                    {
                        emit_event(
                            &sink,
                            OrchestrateEvent::WorkerUpdated {
                                run_id: run_id.clone(),
                                worker,
                            },
                        );
                        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
                    }
                    persist_store(&state_path, &store);
                }
                _ => {}
            },
        }
    }
}

fn run_remote_worker_thread(
    run_id: String,
    worker_id: String,
    provider: String,
    model: Option<String>,
    reasoning_effort: Option<String>,
    permission_mode: Option<String>,
    runtime_profiles: Vec<lumina_protocol::AgentProviderProfile>,
    prompt: String,
    instructions: String,
    worktree_path: String,
    machine: OrchestrateMachine,
    store: StoreRef,
    sink: SinkRef,
    state_path: PathBuf,
) {
    let now = now_ms();
    if let Some((run, worker)) = update_worker(&store, &run_id, &worker_id, |run, index| {
        let worker = &mut run.workers[index];
        let wid = worker.id.clone();
        worker.status = "running".to_string();
        worker.started_at = Some(now);
        worker.error = None;
        worker.progress = 20;
        worker.updated_at = now;
        set_plan_owner_status(&mut run.plan, &wid, "running");
        add_activity(
            &mut run.activities,
            "git",
            format!("{wid} started remotely on **{}**", machine_label(&machine)),
            Some(&wid),
        );
        recalc_run_status(run);
    }) {
        emit_event(
            &sink,
            OrchestrateEvent::WorkerUpdated {
                run_id: run_id.clone(),
                worker,
            },
        );
        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
    }
    persist_store(&state_path, &store);
    sync_topic_worker_state(&store, &sink, &state_path, &run_id, &worker_id);
    let full_prompt = if instructions.trim().is_empty() {
        prompt.clone()
    } else {
        format!("{instructions}\n\n{prompt}")
    };
    let command = if provider == "claude" {
        let mut parts = vec![
            "claude".to_string(),
            "--print".to_string(),
            "--output-format".to_string(),
            "text".to_string(),
            "--permission-mode".to_string(),
            shell_quote(permission_mode.as_deref().unwrap_or("manual")),
        ];
        if let Some(model) = model
            .as_deref()
            .filter(|value| !value.is_empty() && *value != "default")
        {
            parts.push("--model".to_string());
            parts.push(shell_quote(model));
        }
        if let Some(effort) = reasoning_effort
            .as_deref()
            .filter(|value| !value.is_empty())
        {
            parts.push("--effort".to_string());
            parts.push(shell_quote(effort));
        }
        parts.push(shell_quote(&full_prompt));
        parts.join(" ")
    } else if crate::agent::is_native_cli_provider(&provider) {
        let profile = runtime_profiles
            .iter()
            .find(|profile| profile.provider == provider)
            .cloned()
            .unwrap_or_else(|| lumina_protocol::AgentProviderProfile {
                provider: provider.clone(),
                ..lumina_protocol::AgentProviderProfile::default()
            });
        let executable = if profile.executable.trim().is_empty() {
            crate::agent::native_cli_default_commands(&provider)
                .first()
                .copied()
                .unwrap_or(&provider)
                .to_string()
        } else {
            profile.executable.trim().to_string()
        };
        let model_value = model
            .clone()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| profile.default_model.clone());
        let model_value = if matches!(provider.as_str(), "hermes" | "antigravity")
            && model_value.trim() == "default"
        {
            String::new()
        } else {
            model_value.trim().to_string()
        };
        let permission_value = crate::agent::normalize_agent_permission(
            &provider,
            permission_mode
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(profile.permission_mode.as_str()),
        );
        let effort_value = crate::agent::normalize_agent_effort_for_provider(
            &provider,
            reasoning_effort
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(profile.reasoning_effort.as_str()),
        );
        let args = crate::agent::native_cli_arguments(
            &provider,
            &profile,
            &full_prompt,
            &model_value,
            &permission_value,
            &effort_value,
        );
        let mut parts = Vec::new();
        for variable in &profile.environment {
            let key = variable.key.trim();
            if !key.is_empty() {
                parts.push(format!("{}={}", key, shell_quote(&variable.value)));
            }
        }
        if !profile.config_dir.trim().is_empty() {
            let key = match provider.as_str() {
                "hermes" => "HERMES_HOME",
                "workbuddy" => "CODEBUDDY_HOME",
                "antigravity" => "ANTIGRAVITY_HOME",
                "grokbuild" => "GROK_HOME",
                _ => "CODEX_HOME",
            };
            parts.push(format!("{}={}", key, shell_quote(&profile.config_dir)));
        }
        parts.push(format!("LUMINA_AGENT_PROVIDER={}", shell_quote(&provider)));
        parts.push(format!(
            "LUMINA_AGENT_PERMISSION_MODE={}",
            shell_quote(&permission_value)
        ));
        parts.push(format!(
            "LUMINA_AGENT_REASONING_EFFORT={}",
            shell_quote(&effort_value)
        ));
        if !model_value.is_empty() {
            parts.push(format!("LUMINA_AGENT_MODEL={}", shell_quote(&model_value)));
        }
        parts.push(shell_quote(&executable));
        parts.extend(args.iter().map(|argument| shell_quote(argument)));
        parts.join(" ")
    } else {
        format!(
            "codex exec --skip-git-repo-check --sandbox workspace-write {}",
            shell_quote(&full_prompt)
        )
    };
    let output = run_remote_shell(&machine, Some(&worktree_path), &command);
    let (success, stdout, stderr) = match output {
        Ok(output) => (
            output.status.success(),
            String::from_utf8_lossy(&output.stdout).to_string(),
            String::from_utf8_lossy(&output.stderr).to_string(),
        ),
        Err(error) => (false, String::new(), error.message),
    };
    let summary = if success {
        truncate_chars(stdout.trim(), 1200)
    } else {
        truncate_chars(
            if stderr.trim().is_empty() {
                &stdout
            } else {
                &stderr
            }
            .trim(),
            1200,
        )
    };
    let final_status = if success { "done" } else { "failed" };
    let user_item = AgentItem {
        id: format!("remote-user-{}", now_ms() as u64),
        thread_id: worker_id.clone(),
        turn_id: None,
        kind: "userMessage".to_string(),
        status: "completed".to_string(),
        title: "You".to_string(),
        text: prompt,
        detail: None,
        command: None,
        cwd: Some(worktree_path.clone()),
        output: None,
        exit_code: None,
        duration_ms: None,
        changes: Vec::new(),
        tool_name: None,
        server_name: None,
        created_at_ms: Some(now),
    };
    let assistant_item = AgentItem {
        id: format!("remote-assistant-{}", now_ms() as u64),
        thread_id: worker_id.clone(),
        turn_id: None,
        kind: "assistantMessage".to_string(),
        status: if success { "completed" } else { "failed" }.to_string(),
        title: if success {
            "Worker result"
        } else {
            "Worker error"
        }
        .to_string(),
        text: summary.clone(),
        detail: None,
        command: None,
        cwd: Some(worktree_path.clone()),
        output: None,
        exit_code: None,
        duration_ms: None,
        changes: Vec::new(),
        tool_name: None,
        server_name: None,
        created_at_ms: Some(now_ms()),
    };
    let finished = now_ms();
    let mut topic_id = None;
    if let Some((run, worker)) = update_worker(&store, &run_id, &worker_id, |run, index| {
        let worker = &mut run.workers[index];
        let wid = worker.id.clone();
        worker.status = final_status.to_string();
        worker.progress = if success { 100 } else { 50 };
        worker.finished_at = Some(finished);
        worker.summary = Some(if summary.is_empty() {
            "Remote worker completed".to_string()
        } else {
            summary.clone()
        });
        worker.error = if success { None } else { Some(summary.clone()) };
        worker.updated_at = finished;
        upsert_item(&mut worker.transcript, user_item);
        upsert_item(&mut worker.transcript, assistant_item);
        set_plan_owner_status(
            &mut run.plan,
            &wid,
            if success { "done" } else { "blocked" },
        );
        add_activity(
            &mut run.activities,
            if success { "check" } else { "clock" },
            format!(
                "{wid} {} remotely",
                if success { "finished" } else { "failed" }
            ),
            Some(&wid),
        );
        recalc_run_status(run);
    }) {
        topic_id = worker
            .topic_id
            .clone()
            .or_else(|| run.topic_id.clone())
            .or_else(|| {
                worker.worktree_id.as_deref().and_then(|worktree_id| {
                    store.lock().ok().and_then(|data| {
                        data.worktrees
                            .iter()
                            .find(|worktree| worktree.id == worktree_id)
                            .and_then(|worktree| worktree.topic_id.clone())
                    })
                })
            });
        if let Some(item) = update_bot_item_for_run(
            &store,
            &run_id,
            if success { "completed" } else { "failed" },
            Some(&summary),
        ) {
            emit_event(&sink, OrchestrateEvent::BotItemUpdated { item });
        }
        emit_event(
            &sink,
            OrchestrateEvent::WorkerUpdated {
                run_id: run_id.clone(),
                worker,
            },
        );
        emit_event(&sink, OrchestrateEvent::RunUpdated { run });
    }
    persist_store(&state_path, &store);
    if let Some(topic_id) = topic_id.as_deref() {
        record_topic_worker_result(
            &store,
            &sink,
            &state_path,
            &run_id,
            &worker_id,
            topic_id,
            final_status,
            Some(&summary),
        );
    }
}

fn fail_worker(
    store: &StoreRef,
    sink: &SinkRef,
    state_path: &Path,
    run_id: &str,
    worker_id: &str,
    message: &str,
) {
    let mut topic_id = None;
    if let Some((run, worker)) = update_worker(store, run_id, worker_id, |run, index| {
        let worker = &mut run.workers[index];
        let wid = worker.id.clone();
        worker.status = "failed".to_string();
        worker.error = Some(message.to_string());
        worker.finished_at = Some(now_ms());
        worker.updated_at = now_ms();
        set_plan_owner_status(&mut run.plan, &wid, "blocked");
        add_activity(
            &mut run.activities,
            "clock",
            format!("{wid} failed: {}", truncate_chars(message, 160)),
            Some(&wid),
        );
        recalc_run_status(run);
    }) {
        topic_id = worker
            .topic_id
            .clone()
            .or_else(|| run.topic_id.clone())
            .or_else(|| {
                worker.worktree_id.as_deref().and_then(|worktree_id| {
                    store.lock().ok().and_then(|data| {
                        data.worktrees
                            .iter()
                            .find(|worktree| worktree.id == worktree_id)
                            .and_then(|worktree| worktree.topic_id.clone())
                    })
                })
            });
        if let Some(item) = update_bot_item_for_run(store, run_id, "failed", Some(message)) {
            emit_event(sink, OrchestrateEvent::BotItemUpdated { item });
        }
        emit_event(
            sink,
            OrchestrateEvent::WorkerUpdated {
                run_id: run_id.to_string(),
                worker,
            },
        );
        emit_event(sink, OrchestrateEvent::RunUpdated { run });
    }
    persist_store(state_path, store);
    if let Some(topic_id) = topic_id.as_deref() {
        record_topic_worker_result(
            store,
            sink,
            state_path,
            run_id,
            worker_id,
            topic_id,
            "failed",
            Some(message),
        );
    }
}

impl OrchestrateManager {
    fn send_worker_message(
        &mut self,
        settings: &AppSettings,
        run_id: &str,
        worker_id: &str,
        text: &str,
    ) -> Result<(), CoreError> {
        let text = text.trim().to_string();
        if text.is_empty() {
            return Err(CoreError::new("emptyMessage", "Message is empty."));
        }
        let (worker, topic_id) = {
            let data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            let run = data
                .runs
                .iter()
                .find(|run| run.id == run_id)
                .ok_or_else(|| {
                    CoreError::new("runMissing", "Orchestration run no longer exists.")
                })?;
            let worker = run
                .workers
                .iter()
                .find(|worker| worker.id == worker_id)
                .cloned()
                .ok_or_else(|| CoreError::new("workerMissing", "Worker no longer exists."))?;
            let topic_id = resolve_worker_topic_id(&data, run, &worker);
            (worker, topic_id)
        };
        let follow_up = if let Some(topic_id) = topic_id.as_deref() {
            match build_worker_topic_context(
                &self.store,
                &self.sink,
                &self.state_path,
                topic_id,
                &text,
            )? {
                Some(context) => format!("{context}\n\n[Follow-up from user]\n{text}"),
                None => text.clone(),
            }
        } else {
            text.clone()
        };
        let key = worker_key(run_id, worker_id);
        let delivered = self
            .workers
            .get(&key)
            .map(|tx| {
                tx.send(WorkerSignal::Command(WorkerCommand::Message(
                    follow_up.clone(),
                )))
                .is_ok()
            })
            .unwrap_or(false);
        if delivered {
            if let Some((run, worker)) =
                update_worker(&self.store, run_id, worker_id, |run, index| {
                    let worker = &mut run.workers[index];
                    let wid = worker.id.clone();
                    worker.status = "running".to_string();
                    worker.progress = worker.progress.min(10);
                    worker.finished_at = None;
                    worker.error = None;
                    worker.updated_at = now_ms();
                    set_plan_owner_status(&mut run.plan, &wid, "running");
                    add_activity(
                        &mut run.activities,
                        "chat",
                        format!("You sent a follow-up to **{wid}**"),
                        Some(&wid),
                    );
                    recalc_run_status(run);
                })
            {
                emit_event(
                    &self.sink,
                    OrchestrateEvent::WorkerUpdated {
                        run_id: run_id.to_string(),
                        worker,
                    },
                );
                emit_event(&self.sink, OrchestrateEvent::RunUpdated { run });
            }
            persist_store(&self.state_path, &self.store);
            sync_topic_worker_state(&self.store, &self.sink, &self.state_path, run_id, worker_id);
            if let Some(topic_id) = topic_id.as_deref() {
                record_topic_worker_instruction(
                    &self.store,
                    &self.sink,
                    &self.state_path,
                    run_id,
                    worker_id,
                    topic_id,
                    &text,
                );
            }
            persist_store(&self.state_path, &self.store);
            return Ok(());
        }
        if worker
            .worktree_path
            .as_deref()
            .unwrap_or("")
            .trim()
            .is_empty()
        {
            return Err(CoreError::new(
                "worktreeMissing",
                "Worker has no worktree to continue in.",
            ));
        }
        let fresh_prompt = format!(
            "Continue this worker's task in the same worktree.\n\nOriginal task:\n{}\n\nFollow-up from the user:\n{}",
            worker.task, text
        );
        if let Some((run, _)) = update_worker(&self.store, run_id, worker_id, |run, index| {
            let worker = &mut run.workers[index];
            let wid = worker.id.clone();
            worker.status = "queued".to_string();
            worker.progress = 0;
            worker.error = None;
            worker.finished_at = None;
            worker.pending_approvals.clear();
            worker.updated_at = now_ms();
            set_plan_owner_status(&mut run.plan, &wid, "queued");
            add_activity(
                &mut run.activities,
                "chat",
                format!("Restarting **{wid}** with your follow-up"),
                Some(&wid),
            );
            recalc_run_status(run);
        }) {
            emit_event(&self.sink, OrchestrateEvent::RunUpdated { run });
        }
        self.spawn_worker(settings, run_id, worker_id, Some(&fresh_prompt))?;
        persist_store(&self.state_path, &self.store);
        sync_topic_worker_state(&self.store, &self.sink, &self.state_path, run_id, worker_id);
        if let Some(topic_id) = topic_id.as_deref() {
            record_topic_worker_instruction(
                &self.store,
                &self.sink,
                &self.state_path,
                run_id,
                worker_id,
                topic_id,
                &text,
            );
        }
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn stop_worker(
        &mut self,
        _settings: &AppSettings,
        run_id: &str,
        worker_id: &str,
    ) -> Result<(), CoreError> {
        if let Some(tx) = self.workers.get(&worker_key(run_id, worker_id)) {
            let _ = tx.send(WorkerSignal::Command(WorkerCommand::Stop));
        }
        if let Some((run, worker)) = update_worker(&self.store, run_id, worker_id, |run, index| {
            let worker = &mut run.workers[index];
            if !matches!(worker.status.as_str(), "running" | "queued" | "needs_you") {
                return;
            }
            let wid = worker.id.clone();
            worker.status = "paused".to_string();
            worker.pending_approvals.clear();
            worker.progress = worker.progress.min(95);
            worker.updated_at = now_ms();
            set_plan_owner_status(&mut run.plan, &wid, "paused");
            recalc_run_status(run);
        }) {
            emit_event(
                &self.sink,
                OrchestrateEvent::WorkerUpdated {
                    run_id: run_id.to_string(),
                    worker,
                },
            );
            emit_event(&self.sink, OrchestrateEvent::RunUpdated { run });
        }
        persist_store(&self.state_path, &self.store);
        sync_topic_worker_state(&self.store, &self.sink, &self.state_path, run_id, worker_id);
        Ok(())
    }

    fn remove_worker(
        &mut self,
        settings: &AppSettings,
        run_id: &str,
        worker_id: &str,
    ) -> Result<(), CoreError> {
        if let Some(tx) = self.workers.remove(&worker_key(run_id, worker_id)) {
            let _ = tx.send(WorkerSignal::Command(WorkerCommand::Shutdown));
        }
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            let run_index = data
                .runs
                .iter()
                .position(|run| run.id == run_id)
                .ok_or_else(|| {
                    CoreError::new("runMissing", "That orchestration run no longer exists.")
                })?;
            let index = data.runs[run_index]
                .workers
                .iter()
                .position(|worker| worker.id == worker_id)
                .ok_or_else(|| CoreError::new("workerMissing", "Worker no longer exists."))?;
            let worker = data.runs[run_index].workers.remove(index);
            let mut linked_topics = HashSet::new();
            for worktree in &mut data.worktrees {
                if worktree.run_id.as_deref() == Some(run_id)
                    && worktree.worker_id.as_deref() == Some(worker_id)
                {
                    worktree.worker_id = None;
                    worktree.run_id = None;
                    worktree.updated_at = now_ms();
                    if let Some(topic_id) = worktree.topic_id.clone() {
                        linked_topics.insert(topic_id);
                    }
                }
            }
            let run = &mut data.runs[run_index];
            for step in &mut run.plan {
                if step.owner == worker_id {
                    step.status = "blocked".to_string();
                    step.owner = "Lead".to_string();
                    step.meta = "worker removed".to_string();
                }
            }
            add_activity(
                &mut run.activities,
                "clock",
                format!(
                    "Removed **{} · {}** from the run. Its worktree and files remain available.",
                    worker.id, worker.name
                ),
                Some(worker_id),
            );
            if run.workers.is_empty() {
                if run.status != "paused" {
                    run.status = "completed".to_string();
                }
                run.updated_at = now_ms();
            } else {
                recalc_run_status(run);
            }
            reconcile_worktree_statuses(&mut data);
            for topic_id in linked_topics {
                recalc_topic_status_from_links(&mut data, &topic_id);
            }
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn retry_worker(
        &mut self,
        settings: &AppSettings,
        run_id: &str,
        worker_id: &str,
    ) -> Result<(), CoreError> {
        let worker = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.runs
                    .iter()
                    .find(|run| run.id == run_id)
                    .and_then(|run| {
                        run.workers
                            .iter()
                            .find(|worker| worker.id == worker_id)
                            .cloned()
                    })
            })
            .ok_or_else(|| CoreError::new("workerMissing", "Worker no longer exists."))?;
        if worker.worktree_path.as_deref().unwrap_or("").is_empty() {
            return Err(CoreError::new(
                "worktreeMissing",
                "Worker has no worktree to retry.",
            ));
        }
        let prompt = format!(
            "Retry and complete this worker's task in the assigned worktree.\n\nTask:\n{}\n\nPrevious error:\n{}",
            worker.task,
            worker
                .error
                .as_deref()
                .unwrap_or("The previous attempt did not finish.")
        );
        if let Some((run, _)) = update_worker(&self.store, run_id, worker_id, |run, index| {
            let worker = &mut run.workers[index];
            let wid = worker.id.clone();
            worker.status = "queued".to_string();
            worker.progress = 0;
            worker.error = None;
            worker.finished_at = None;
            worker.pending_approvals.clear();
            worker.updated_at = now_ms();
            set_plan_owner_status(&mut run.plan, &wid, "queued");
            recalc_run_status(run);
        }) {
            emit_event(&self.sink, OrchestrateEvent::RunUpdated { run });
        }
        self.spawn_worker(settings, run_id, worker_id, Some(&prompt))?;
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn respond_approval(
        &mut self,
        _settings: &AppSettings,
        request_id: &str,
        decision: Option<String>,
        answer: Option<String>,
    ) -> Result<(), CoreError> {
        let data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let found = data.runs.iter().find_map(|run| {
            run.workers.iter().find_map(|worker| {
                worker
                    .pending_approvals
                    .iter()
                    .any(|approval| approval.request_id == request_id)
                    .then(|| (run.id.clone(), worker.id.clone()))
            })
        });
        drop(data);
        let (run_id, worker_id) = found.ok_or_else(|| {
            CoreError::new(
                "approvalMissing",
                "That worker approval is no longer pending.",
            )
        })?;
        let tx = self
            .workers
            .get(&worker_key(&run_id, &worker_id))
            .ok_or_else(|| {
                CoreError::new("workerInactive", "The worker is not currently running.")
            })?;
        tx.send(WorkerSignal::Command(WorkerCommand::RespondApproval {
            request_id: request_id.to_string(),
            decision,
            answer,
        }))
        .map_err(|_| CoreError::new("workerInactive", "The worker is no longer running."))?;
        Ok(())
    }

    fn set_paused(
        &mut self,
        settings: &AppSettings,
        run_id: Option<&str>,
        paused: bool,
    ) -> Result<(), CoreError> {
        let target = run_id
            .map(ToOwned::to_owned)
            .or_else(|| {
                self.store
                    .lock()
                    .ok()
                    .and_then(|data| data.active_run_id.clone())
            })
            .ok_or_else(|| CoreError::new("runMissing", "No orchestration run is active."))?;
        if paused {
            let active_workers: Vec<String> = self
                .store
                .lock()
                .ok()
                .and_then(|data| {
                    data.runs.iter().find(|run| run.id == target).map(|run| {
                        run.workers
                            .iter()
                            .filter(|worker| {
                                matches!(worker.status.as_str(), "running" | "queued" | "needs_you")
                            })
                            .map(|worker| worker.id.clone())
                            .collect()
                    })
                })
                .unwrap_or_default();
            for worker_id in active_workers {
                if let Some(tx) = self.workers.get(&worker_key(&target, &worker_id)) {
                    let _ = tx.send(WorkerSignal::Command(WorkerCommand::Stop));
                }
            }
        }
        let mut resumed_workers: Vec<String> = Vec::new();
        let now = now_ms();
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if let Some(run) = data.runs.iter_mut().find(|run| run.id == target) {
                if paused {
                    let mut paused_workers = Vec::new();
                    for worker in &mut run.workers {
                        if matches!(worker.status.as_str(), "running" | "queued" | "needs_you") {
                            worker.status = "paused".to_string();
                            worker.pending_approvals.clear();
                            worker.progress = worker.progress.min(95);
                            worker.updated_at = now;
                            paused_workers.push(worker.id.clone());
                        }
                    }
                    for worker_id in paused_workers {
                        set_plan_owner_status(&mut run.plan, &worker_id, "paused");
                    }
                } else {
                    let mut queued_workers = Vec::new();
                    for worker in &mut run.workers {
                        if worker.status == "paused" {
                            worker.status = "queued".to_string();
                            worker.error = None;
                            worker.finished_at = None;
                            worker.updated_at = now;
                            queued_workers.push(worker.id.clone());
                            resumed_workers.push(worker.id.clone());
                        }
                    }
                    for worker_id in queued_workers {
                        set_plan_owner_status(&mut run.plan, &worker_id, "queued");
                    }
                }
                recalc_run_status(run);
            }
        }
        for worker_id in resumed_workers {
            let key = worker_key(&target, &worker_id);
            let resume_text = "Resume and continue the assigned task from where you paused. Re-check the worktree state before editing.";
            let delivered = self
                .workers
                .get(&key)
                .map(|tx| {
                    tx.send(WorkerSignal::Command(WorkerCommand::Message(
                        resume_text.to_string(),
                    )))
                    .is_ok()
                })
                .unwrap_or(false);
            if delivered {
                if let Some((run, worker)) =
                    update_worker(&self.store, &target, &worker_id, |run, index| {
                        let worker = &mut run.workers[index];
                        let wid = worker.id.clone();
                        worker.status = "running".to_string();
                        worker.error = None;
                        worker.finished_at = None;
                        worker.updated_at = now_ms();
                        set_plan_owner_status(&mut run.plan, &wid, "running");
                        add_activity(
                            &mut run.activities,
                            "play",
                            format!("Resumed **{wid}**"),
                            Some(&wid),
                        );
                        recalc_run_status(run);
                    })
                {
                    emit_event(
                        &self.sink,
                        OrchestrateEvent::WorkerUpdated {
                            run_id: target.clone(),
                            worker,
                        },
                    );
                    emit_event(&self.sink, OrchestrateEvent::RunUpdated { run });
                }
            } else {
                let _ = self.spawn_worker(settings, &target, &worker_id, None);
            }
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn remove_worktree(
        &mut self,
        settings: &AppSettings,
        worktree_id: &str,
        force: bool,
    ) -> Result<(), CoreError> {
        let worktree = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.worktrees
                    .iter()
                    .find(|item| item.id == worktree_id)
                    .cloned()
            })
            .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
        if worktree.is_main {
            return Err(CoreError::new(
                "mainWorktree",
                "The main workspace cannot be removed.",
            ));
        }
        {
            let data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if data.runs.iter().any(|run| {
                run.workers.iter().any(|worker| {
                    worker.worktree_id.as_deref() == Some(worktree_id)
                        && matches!(
                            worker.status.as_str(),
                            "running" | "queued" | "needs_you" | "paused"
                        )
                })
            }) {
                return Err(CoreError::new(
                    "workerActive",
                    "Stop or remove the worker before deleting its worktree.",
                ));
            }
        }
        let machine = select_machine(&settings.orchestrate, Some(&worktree.machine_id));
        if machine.kind == "local" {
            let repo = PathBuf::from(&worktree.repo_root);
            let mut args = vec!["worktree", "remove"];
            if force {
                args.push("--force");
            }
            args.push(&worktree.path);
            let output = run_git(&repo, &args)?;
            if !output.status.success() {
                return Err(git_error(
                    &output,
                    if force {
                        "Unable to force-remove this worktree."
                    } else {
                        "Unable to remove worktree. Confirm discard for uncommitted or untracked files."
                    },
                ));
            }
            // Removing a worktree must never delete a branch the user may have
            // reused or still need for recovery. Branch cleanup stays explicit.
        } else {
            let force_arg = if force { " --force" } else { "" };
            let command = format!(
                "git -C {} worktree remove{} {}",
                shell_quote(&worktree.repo_root),
                force_arg,
                shell_quote(&worktree.path)
            );
            let output = run_remote_shell(&machine, None, &command)?;
            if !output.status.success() {
                return Err(git_error(&output, "Unable to remove remote worktree."));
            }
        }
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.worktrees.retain(|item| item.id != worktree_id);
            data.review_comments
                .retain(|comment| comment.worktree_id != worktree_id);
            for run in &mut data.runs {
                for worker in &mut run.workers {
                    if worker.worktree_id.as_deref() == Some(worktree_id) {
                        worker.worktree_id = None;
                        worker.worktree_path = None;
                        worker.updated_at = now_ms();
                    }
                }
            }
            if let Some(topic_id) = worktree.topic_id.as_deref() {
                if let Some(topic) = data.topics.iter_mut().find(|topic| topic.id == topic_id) {
                    push_topic_activity(
                        topic,
                        "plan",
                        "Worktree removed",
                        format!(
                            "已移除 worktree **{}**（`{}`）；话题与 Worker 历史记录保留，关联关系仍可在 Worker 记录中追溯。",
                            worktree.name, worktree.branch
                        ),
                    );
                }
                recalc_topic_status_from_links(&mut data, topic_id);
            }
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn merge_worktree(
        &mut self,
        settings: &AppSettings,
        worktree_id: &str,
        target_ref: Option<&str>,
    ) -> Result<(), CoreError> {
        let worktree = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.worktrees
                    .iter()
                    .find(|item| item.id == worktree_id)
                    .cloned()
            })
            .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
        {
            let data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if data.runs.iter().any(|run| {
                run.workers.iter().any(|worker| {
                    worker.worktree_id.as_deref() == Some(worktree_id)
                        && matches!(
                            worker.status.as_str(),
                            "running" | "queued" | "needs_you" | "paused"
                        )
                })
            }) {
                return Err(CoreError::new(
                    "workerActive",
                    "Finish or remove the worker before merging its worktree.",
                ));
            }
        }
        let machine = select_machine(&settings.orchestrate, Some(&worktree.machine_id));
        let target = clean_opt(target_ref.map(ToOwned::to_owned)).unwrap_or_else(|| {
            if machine.kind == "local" {
                resolve_base_ref_local(Path::new(&worktree.repo_root), None)
            } else {
                "main".to_string()
            }
        });
        if machine.kind == "local" {
            let repo = PathBuf::from(&worktree.repo_root);
            let status = run_git(&repo, &["status", "--porcelain"])?;
            if !status.status.success()
                || !String::from_utf8_lossy(&status.stdout).trim().is_empty()
            {
                return Err(CoreError::new(
                    "workspaceDirty",
                    "The main workspace has uncommitted changes. Clean it before merging a worktree.",
                ));
            }
            let checkout = run_git(&repo, &["checkout", &target])?;
            if !checkout.status.success() {
                return Err(git_error(
                    &checkout,
                    "Unable to switch to the merge target branch.",
                ));
            }
            let output = run_git(&repo, &["merge", "--no-edit", &worktree.branch])?;
            if !output.status.success() {
                return Err(git_error(&output, "Unable to merge the worktree branch."));
            }
        } else {
            let command = format!(
                "cd {} && git checkout {} && git merge --no-edit {}",
                shell_quote(&worktree.repo_root),
                shell_quote(&target),
                shell_quote(&worktree.branch)
            );
            let output = run_remote_shell(&machine, None, &command)?;
            if !output.status.success() {
                return Err(git_error(
                    &output,
                    "Unable to merge the remote worktree branch.",
                ));
            }
        }
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if let Some(item) = data
                .worktrees
                .iter_mut()
                .find(|item| item.id == worktree_id)
            {
                item.status = "merged".to_string();
                item.git_status = "merged".to_string();
                item.updated_at = now_ms();
            }
            if let Some(run_id) = worktree.run_id.as_deref() {
                if let Some(run) = data.runs.iter_mut().find(|run| run.id == run_id) {
                    add_activity(
                        &mut run.activities,
                        "check",
                        format!("Merged **{}** into `{}`", worktree.branch, target),
                        None,
                    );
                }
            }
        }
        if let Some(topic_id) = worktree.topic_id.as_deref() {
            let memory = format!(
                "已合并 worktree 分支 `{}` 到 `{}`（{}）。",
                worktree.branch, target, worktree.name
            );
            let _ = record_topic_activity(
                &self.store,
                &self.sink,
                &self.state_path,
                topic_id,
                "plan",
                &format!("Worktree merged · {}", worktree.name),
                &format!(
                    "**{}** 已合并到 `{}`，并已同步到关联话题。",
                    worktree.branch, target
                ),
                Some(("fact", memory.as_str())),
            );
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn commit_worktree(
        &mut self,
        settings: &AppSettings,
        worktree_id: &str,
        message: &str,
        push: bool,
    ) -> Result<(), CoreError> {
        let message = message.trim();
        if message.is_empty() {
            return Err(CoreError::new(
                "commitMessageRequired",
                "Write a commit message first.",
            ));
        }
        let worktree = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.worktrees
                    .iter()
                    .find(|item| item.id == worktree_id)
                    .cloned()
            })
            .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
        {
            let data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if data.runs.iter().any(|run| {
                run.workers.iter().any(|worker| {
                    worker.worktree_id.as_deref() == Some(worktree_id)
                        && matches!(worker.status.as_str(), "running" | "queued" | "needs_you")
                })
            }) {
                return Err(CoreError::new(
                    "workerActive",
                    "Wait for or stop the worker before committing its worktree.",
                ));
            }
        }
        let machine = select_machine(&settings.orchestrate, Some(&worktree.machine_id));
        let mut committed = false;
        let mut pushed = false;
        if machine.kind == "local" {
            let path = PathBuf::from(&worktree.path);
            let add = run_git(&path, &["add", "-A"])?;
            if !add.status.success() {
                return Err(git_error(&add, "Unable to stage worktree changes."));
            }
            let staged = run_git(&path, &["diff", "--cached", "--quiet"])?;
            if !staged.status.success() {
                if staged.status.code() != Some(1) {
                    return Err(git_error(&staged, "Unable to inspect staged changes."));
                }
                let commit = run_git(&path, &["commit", "-m", message])?;
                if !commit.status.success() {
                    return Err(git_error(&commit, "Unable to commit worktree changes."));
                }
                committed = true;
            } else if !push {
                return Err(CoreError::new(
                    "nothingToCommit",
                    "This worktree has no changes to commit.",
                ));
            }
            if push {
                let remote = run_git(&path, &["push", "-u", "origin", "HEAD"])?;
                if !remote.status.success() {
                    return Err(git_error(&remote, "Unable to push the worktree branch."));
                }
                pushed = true;
            }
        } else {
            let stage_and_commit = format!(
                "git -C {} add -A && if ! git -C {} diff --cached --quiet; then git -C {} commit -m {}; fi",
                shell_quote(&worktree.path),
                shell_quote(&worktree.path),
                shell_quote(&worktree.path),
                shell_quote(message),
            );
            let command = if push {
                format!(
                    "{stage_and_commit} && git -C {} push -u origin HEAD",
                    shell_quote(&worktree.path)
                )
            } else {
                stage_and_commit
            };
            let output = run_remote_shell(&machine, None, &command)?;
            if !output.status.success() {
                return Err(git_error(
                    &output,
                    "Unable to commit or push the remote worktree.",
                ));
            }
            committed = true;
            pushed = push;
        }
        let detail = match (committed, pushed) {
            (true, true) => format!("Committed and pushed **{}**", worktree.branch),
            (true, false) => format!("Committed **{}**", worktree.branch),
            (false, true) => format!("Pushed **{}**", worktree.branch),
            (false, false) => String::new(),
        };
        if let Some(run_id) = worktree.run_id.as_deref() {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if let Some(run) = data.runs.iter_mut().find(|run| run.id == run_id) {
                add_activity(&mut run.activities, "git", detail.clone(), None);
            }
        }
        if !detail.is_empty() {
            if let Some(topic_id) = worktree.topic_id.as_deref() {
                let _ = record_topic_activity(
                    &self.store,
                    &self.sink,
                    &self.state_path,
                    topic_id,
                    "plan",
                    &format!("Worktree commit · {}", worktree.name),
                    &format!("{}（`{}`）", detail, worktree.branch),
                    Some(("fact", detail.as_str())),
                );
            }
        }
        let _ = self.worktree_diff(settings, worktree_id);
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn pull_request_feedback(
        &mut self,
        settings: &AppSettings,
        worktree_id: &str,
        send_to_worker: bool,
    ) -> Result<(), CoreError> {
        let worktree = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.worktrees
                    .iter()
                    .find(|item| item.id == worktree_id)
                    .cloned()
            })
            .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
        let machine = select_machine(&settings.orchestrate, Some(&worktree.machine_id));
        let fields = "number,url,state,reviewDecision,statusCheckRollup,reviews";
        let output = if machine.kind == "local" {
            let mut command = Command::new("gh");
            command
                .current_dir(&worktree.repo_root)
                .args(["pr", "view", "--json", fields])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            crate::hide_console_window(&mut command);
            command.output().map_err(|error| {
                CoreError::new("ghMissing", format!("GitHub CLI is unavailable: {error}"))
            })?
        } else {
            run_remote_shell(
                &machine,
                None,
                &format!(
                    "cd {} && gh pr view --json {}",
                    shell_quote(&worktree.repo_root),
                    shell_quote(fields)
                ),
            )?
        };
        if !output.status.success() {
            return Err(git_error(
                &output,
                "Unable to read pull request checks and reviews.",
            ));
        }
        let feedback =
            pr_feedback_from_json(&String::from_utf8_lossy(&output.stdout), &worktree.branch)?;
        let (activity_text, detail) = if let Some(detail) = feedback {
            let prompt = format!(
                "GitHub pull request feedback for `{}`:\n\n{}\n\nAddress the actionable feedback in this worktree, keep the change focused, run the relevant checks, and summarize what changed.",
                worktree.branch, detail
            );
            let mut delivered = false;
            if send_to_worker {
                if let (Some(run_id), Some(worker_id)) =
                    (worktree.run_id.as_deref(), worktree.worker_id.as_deref())
                {
                    self.send_worker_message(settings, run_id, worker_id, &prompt)?;
                    delivered = true;
                } else {
                    return Err(CoreError::new(
                        "workerMissing",
                        "This worktree has no attached worker to receive the PR feedback.",
                    ));
                }
            }
            if delivered {
                (
                    format!(
                        "Sent PR checks and review feedback for **{}** to its worker",
                        worktree.branch
                    ),
                    detail,
                )
            } else {
                (
                    format!("Found actionable PR feedback for **{}**", worktree.branch),
                    detail,
                )
            }
        } else {
            (
                format!(
                    "No failing checks or requested changes on **{}**",
                    worktree.branch
                ),
                String::new(),
            )
        };
        if let Some(run_id) = worktree.run_id.as_deref() {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if let Some(run) = data.runs.iter_mut().find(|run| run.id == run_id) {
                add_activity(&mut run.activities, "git", activity_text.clone(), None);
            }
        }
        if let Some(topic_id) = worktree.topic_id.as_deref() {
            let body = if detail.trim().is_empty() {
                activity_text.clone()
            } else {
                format!("{activity_text}\n\n{detail}")
            };
            let _ = record_topic_activity(
                &self.store,
                &self.sink,
                &self.state_path,
                topic_id,
                "plan",
                "GitHub PR checks",
                &body,
                (!detail.trim().is_empty()).then_some(("note", detail.as_str())),
            );
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn create_pr(
        &mut self,
        settings: &AppSettings,
        worktree_id: &str,
        title: &str,
        body: &str,
    ) -> Result<(), CoreError> {
        let worktree = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.worktrees
                    .iter()
                    .find(|item| item.id == worktree_id)
                    .cloned()
            })
            .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
        let machine = select_machine(&settings.orchestrate, Some(&worktree.machine_id));
        let title = if title.trim().is_empty() {
            &worktree.name
        } else {
            title.trim()
        };
        let body = if body.trim().is_empty() {
            "Created from LUMINA Orchestrate."
        } else {
            body.trim()
        };
        let output = if machine.kind == "local" {
            let mut command = Command::new("gh");
            command
                .current_dir(&worktree.repo_root)
                .args([
                    "pr",
                    "create",
                    "--title",
                    title,
                    "--body",
                    body,
                    "--head",
                    &worktree.branch,
                ])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            crate::hide_console_window(&mut command);
            command.output().map_err(|error| {
                CoreError::new("ghMissing", format!("GitHub CLI is unavailable: {error}"))
            })?
        } else {
            let command = format!(
                "cd {} && gh pr create --title {} --body {} --head {}",
                shell_quote(&worktree.repo_root),
                shell_quote(title),
                shell_quote(body),
                shell_quote(&worktree.branch)
            );
            run_remote_shell(&machine, None, &command)?
        };
        if !output.status.success() {
            return Err(git_error(&output, "Unable to create a pull request."));
        }
        let url = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if let Some(run_id) = worktree.run_id.as_deref() {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if let Some(run) = data.runs.iter_mut().find(|run| run.id == run_id) {
                add_activity(
                    &mut run.activities,
                    "git",
                    format!(
                        "Pull request ready for **{}**{}",
                        worktree.branch,
                        if url.is_empty() {
                            String::new()
                        } else {
                            format!(": {url}")
                        }
                    ),
                    None,
                );
            }
        }
        if let Some(topic_id) = worktree.topic_id.as_deref() {
            let memory = if url.is_empty() {
                format!("Created pull request for `{}`.", worktree.branch)
            } else {
                format!("Pull request ready for `{}`: {url}", worktree.branch)
            };
            let _ = record_topic_activity(
                &self.store,
                &self.sink,
                &self.state_path,
                topic_id,
                "plan",
                "Pull request created",
                &memory,
                Some(("fact", memory.as_str())),
            );
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }
}

fn pr_feedback_from_json(input: &str, branch: &str) -> Result<Option<String>, CoreError> {
    let value: serde_json::Value = serde_json::from_str(input).map_err(|error| {
        CoreError::new(
            "prFeedbackParse",
            format!("GitHub CLI returned invalid pull request data: {error}"),
        )
    })?;
    let url = value
        .get("url")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    let number = value
        .get("number")
        .and_then(serde_json::Value::as_i64)
        .map(|number| format!(" #{number}"))
        .unwrap_or_default();
    let review_decision = value
        .get("reviewDecision")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    let mut failed_checks = Vec::new();
    if let Some(checks) = value
        .get("statusCheckRollup")
        .and_then(serde_json::Value::as_array)
    {
        for check in checks {
            let conclusion = check
                .get("conclusion")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default();
            let state = check
                .get("state")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default();
            let result_state = if conclusion.is_empty() {
                state
            } else {
                conclusion
            };
            if !matches!(
                result_state.to_ascii_uppercase().as_str(),
                "FAILURE" | "ERROR" | "TIMED_OUT" | "ACTION_REQUIRED" | "STARTUP_FAILURE" | "STALE"
            ) {
                continue;
            }
            let name = check
                .get("name")
                .and_then(serde_json::Value::as_str)
                .or_else(|| check.get("context").and_then(serde_json::Value::as_str))
                .unwrap_or("Unnamed check");
            let link = check
                .get("detailsUrl")
                .and_then(serde_json::Value::as_str)
                .or_else(|| check.get("targetUrl").and_then(serde_json::Value::as_str))
                .or_else(|| check.get("url").and_then(serde_json::Value::as_str))
                .unwrap_or_default();
            failed_checks.push(format!(
                "- `{name}` — {result_state}{}",
                if link.is_empty() {
                    String::new()
                } else {
                    format!(" ({link})")
                }
            ));
        }
    }
    failed_checks.sort();
    failed_checks.dedup();
    let mut review_notes = Vec::new();
    if let Some(reviews) = value.get("reviews").and_then(serde_json::Value::as_array) {
        for review in reviews {
            if !review
                .get("state")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|state| state.eq_ignore_ascii_case("CHANGES_REQUESTED"))
            {
                continue;
            }
            let author = review
                .get("author")
                .and_then(|author| author.get("login"))
                .and_then(serde_json::Value::as_str)
                .unwrap_or("Reviewer");
            let body = review
                .get("body")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .trim();
            if body.is_empty() {
                review_notes.push(format!("- **{author}** requested changes."));
            } else {
                review_notes.push(format!(
                    "- **{author}**: {}",
                    truncate_chars(body, 900).replace('\n', " ")
                ));
            }
        }
    }
    let changes_requested = review_decision.eq_ignore_ascii_case("CHANGES_REQUESTED");
    if failed_checks.is_empty() && review_notes.is_empty() && !changes_requested {
        return Ok(None);
    }
    let mut output = format!(
        "Pull request{number} for branch `{branch}`{}:\n",
        if url.is_empty() {
            String::new()
        } else {
            format!(" — {url}")
        }
    );
    if !failed_checks.is_empty() {
        output.push_str("\nFailing checks:\n");
        output.push_str(&failed_checks.join("\n"));
        output.push('\n');
    }
    if changes_requested || !review_notes.is_empty() {
        output.push_str("\nRequested review changes:\n");
        if review_notes.is_empty() {
            output.push_str(
                "- Reviewers requested changes; inspect the latest review threads in GitHub.\n",
            );
        } else {
            output.push_str(&review_notes.join("\n"));
            output.push('\n');
        }
    }
    Ok(Some(output.trim().to_string()))
}

fn ask_bot_internal(
    manager: &mut OrchestrateManager,
    settings: &AppSettings,
    workspace_root: Option<String>,
    bot: &BotProfile,
    item: &BotWorkItem,
) -> Result<(), CoreError> {
    let instructions = format!(
        "You are {}, a LUMINA bot.\n\nPurpose: {}\n\nSOUL.md:\n{}\n\nMEMORY.md:\n{}",
        bot.name, bot.purpose, bot.soul, bot.memory
    );
    let provider = normalize_provider(Some(&bot.provider), &settings.agent.provider);
    let permission = resolve_permission(&provider, Some(&bot.permission_mode), settings);
    let project_root = clean_opt(Some(bot.project_root.clone()))
        .or_else(|| clean_opt(Some(settings.orchestrate.selected_project_root.clone())))
        .or_else(|| settings.orchestrate.project_roots.first().cloned())
        .or(workspace_root);
    let options = StartOptions {
        prompt: item.prompt.clone(),
        title: Some(item.title.clone()),
        provider: Some(provider),
        model: clean_opt(Some(bot.model.clone())),
        reasoning_effort: clean_opt(Some(bot.reasoning_effort.clone())),
        permission_mode: Some(permission),
        machine_id: Some(settings.orchestrate.selected_machine_id.clone()),
        project_root,
        worker_count: 1,
        instructions: Some(instructions),
        single_worker_name: Some(bot.name.clone()),
        bot_id: Some(bot.id.clone()),
        base_ref: None,
        worktree_branch_name: None,
        reuse_existing_branch: false,
        topic_id: item.topic_id.clone(),
    };
    let run_id = manager.start_run(settings, None, options)?;
    let mut data = manager
        .store
        .lock()
        .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
    if let Some(entry) = data.bot_items.iter_mut().find(|entry| entry.id == item.id) {
        entry.run_id = Some(run_id);
        entry.status = "running".to_string();
        entry.updated_at = now_ms();
    }
    drop(data);
    persist_store(&manager.state_path, &manager.store);
    emit_snapshot(manager, settings);
    Ok(())
}

impl OrchestrateManager {
    fn ask_bot(
        &mut self,
        settings: &AppSettings,
        workspace_root: Option<String>,
        bot_id: &str,
        prompt: String,
        source: Option<String>,
        title: Option<String>,
        external_url: Option<String>,
        topic_id: Option<String>,
    ) -> Result<(), CoreError> {
        let bot = settings
            .orchestrate
            .bots
            .iter()
            .find(|bot| bot.id == bot_id)
            .cloned()
            .ok_or_else(|| CoreError::new("botMissing", "That bot does not exist."))?;
        if !bot.enabled {
            return Err(CoreError::new(
                "botDisabled",
                "Enable this bot before asking it to work.",
            ));
        }
        let prompt = prompt.trim().to_string();
        if prompt.is_empty() {
            return Err(CoreError::new(
                "emptyPrompt",
                "Tell the bot what to work on.",
            ));
        }
        let source = clean_opt(source).unwrap_or_else(|| "manual".to_string());
        let title = clean_opt(title).unwrap_or_else(|| title_from_prompt(&prompt));
        let topic_id = clean_opt(topic_id);
        let item = {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if let Some(topic_id) = topic_id.as_deref() {
                if !data.topics.iter().any(|topic| topic.id == topic_id) {
                    return Err(CoreError::new("topicMissing", "Topic no longer exists."));
                }
            }
            data.next_item_seq += 1;
            let now = now_ms();
            let item = BotWorkItem {
                id: format!("item-{}", data.next_item_seq),
                bot_id: bot.id.clone(),
                source,
                title,
                prompt,
                external_url: clean_opt(external_url),
                status: "queued".to_string(),
                run_id: None,
                topic_id: topic_id.clone(),
                summary: None,
                created_at: now,
                updated_at: now,
            };
            data.bot_items.insert(0, item.clone());
            if data.bot_items.len() > 200 {
                data.bot_items.truncate(200);
            }
            item
        };
        emit_event(
            &self.sink,
            OrchestrateEvent::BotItemUpdated { item: item.clone() },
        );
        persist_store(&self.state_path, &self.store);
        ask_bot_internal(self, settings, workspace_root, &bot, &item)
    }

    fn run_bot_item(
        &mut self,
        settings: &AppSettings,
        workspace_root: Option<String>,
        bot_id: &str,
        item_id: &str,
    ) -> Result<(), CoreError> {
        let bot = settings
            .orchestrate
            .bots
            .iter()
            .find(|bot| bot.id == bot_id)
            .cloned()
            .ok_or_else(|| CoreError::new("botMissing", "That bot does not exist."))?;
        if !bot.enabled {
            return Err(CoreError::new(
                "botDisabled",
                "Enable this bot before running its inbox item.",
            ));
        }
        let item = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.bot_items
                    .iter()
                    .find(|item| item.id == item_id && item.bot_id == bot_id)
                    .cloned()
            })
            .ok_or_else(|| {
                CoreError::new("itemMissing", "That bot inbox item no longer exists.")
            })?;
        if item.status == "running" {
            return Err(CoreError::new(
                "itemRunning",
                "That item is already running.",
            ));
        }
        ask_bot_internal(self, settings, workspace_root, &bot, &item)
    }

    fn tick_bots(
        &mut self,
        settings: &AppSettings,
        workspace_root: Option<String>,
    ) -> Result<(), CoreError> {
        let now = now_ms();
        let mut due: Vec<(BotProfile, BotWorkItem)> = Vec::new();
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            for bot in &settings.orchestrate.bots {
                if !bot.enabled
                    || !bot.schedule_enabled
                    || bot.schedule_prompt.trim().is_empty()
                    || bot.schedule_interval_minutes < 5
                {
                    continue;
                }
                let last = data.bot_schedule_state.get(&bot.id).copied().unwrap_or(0.0);
                if last <= 0.0 {
                    data.bot_schedule_state.insert(bot.id.clone(), now);
                    continue;
                }
                let interval_ms = bot.schedule_interval_minutes as f64 * 60_000.0;
                if now - last < interval_ms {
                    continue;
                }
                data.bot_schedule_state.insert(bot.id.clone(), now);
                data.next_item_seq += 1;
                let item = BotWorkItem {
                    id: format!("item-{}", data.next_item_seq),
                    bot_id: bot.id.clone(),
                    source: "schedule".to_string(),
                    title: format!("Scheduled · {}", title_from_prompt(&bot.schedule_prompt)),
                    prompt: bot.schedule_prompt.clone(),
                    external_url: None,
                    status: "queued".to_string(),
                    run_id: None,
                    topic_id: None,
                    summary: None,
                    created_at: now,
                    updated_at: now,
                };
                data.bot_items.insert(0, item.clone());
                due.push((bot.clone(), item));
            }
        }
        for (bot, item) in due {
            emit_event(
                &self.sink,
                OrchestrateEvent::BotItemUpdated { item: item.clone() },
            );
            if let Err(error) =
                ask_bot_internal(self, settings, workspace_root.clone(), &bot, &item)
            {
                if let Ok(mut data) = self.store.lock() {
                    if let Some(entry) = data.bot_items.iter_mut().find(|entry| entry.id == item.id)
                    {
                        entry.status = "failed".to_string();
                        entry.summary = Some(error.message);
                        entry.updated_at = now_ms();
                    }
                }
            }
        }
        persist_store(&self.state_path, &self.store);
        Ok(())
    }

    fn check_machine(&mut self, settings: &AppSettings, machine_id: &str) -> Result<(), CoreError> {
        let machine = if machine_id == "local" {
            local_machine()
        } else {
            settings
                .orchestrate
                .machines
                .iter()
                .find(|machine| machine.id == machine_id)
                .cloned()
                .ok_or_else(|| {
                    CoreError::new("machineMissing", "That machine is not configured.")
                })?
        };
        let record = if machine.kind == "local" {
            MachineStatusRecord {
                status: "online".to_string(),
                detail: "Local workspace".to_string(),
                last_checked_at: now_ms(),
            }
        } else if machine.host.trim().is_empty() {
            MachineStatusRecord {
                status: "offline".to_string(),
                detail: "Set a host address first".to_string(),
                last_checked_at: now_ms(),
            }
        } else {
            let mut command = ssh_base_command(&machine)?;
            command
                .arg("printf lumina-ok")
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let output = command.output().map_err(|error| {
                CoreError::new("sshSpawn", format!("Unable to run SSH: {error}"))
            })?;
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            if output.status.success() && stdout.contains("lumina-ok") {
                MachineStatusRecord {
                    status: "online".to_string(),
                    detail: format!("{} · SSH ready", host_detail(&machine)),
                    last_checked_at: now_ms(),
                }
            } else {
                MachineStatusRecord {
                    status: "offline".to_string(),
                    detail: truncate_chars(
                        stderr
                            .lines()
                            .find(|line| !line.trim().is_empty())
                            .unwrap_or("SSH connection failed"),
                        160,
                    ),
                    last_checked_at: now_ms(),
                }
            }
        };
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.machine_status.insert(machine_id.to_string(), record);
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn worktree_diff(
        &mut self,
        settings: &AppSettings,
        worktree_id: &str,
    ) -> Result<WorkspaceGitChanges, CoreError> {
        let worktree = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.worktrees
                    .iter()
                    .find(|item| item.id == worktree_id)
                    .cloned()
            })
            .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
        let machine = select_machine(&settings.orchestrate, Some(&worktree.machine_id));
        let changes = if machine.kind == "local" {
            collect_workspace_changes(
                Some(worktree.path.clone()),
                Some(worktree.base_ref.clone()),
                Some(PathBuf::from(&worktree.repo_root)),
            )
        } else {
            remote_worktree_changes(&machine, &worktree)
        };
        if changes.available {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            let linked_worker_status = worktree
                .run_id
                .as_deref()
                .zip(worktree.worker_id.as_deref())
                .and_then(|(run_id, worker_id)| {
                    data.runs
                        .iter()
                        .find(|run| run.id == run_id)
                        .and_then(|run| run.workers.iter().find(|worker| worker.id == worker_id))
                        .map(|worker| worker.status.clone())
                });
            let mut updated_worktree = None;
            if let Some(item) = data
                .worktrees
                .iter_mut()
                .find(|item| item.id == worktree_id)
            {
                item.additions = changes.additions;
                item.deletions = changes.deletions;
                item.changed_files = changes.files.len() as u32;
                if item.git_status != "merged" && item.git_status != "error" {
                    item.git_status = if changes.files.is_empty() {
                        "clean"
                    } else {
                        "dirty"
                    }
                    .to_string();
                }
                reconcile_worktree_status(item, linked_worker_status.as_deref());
                item.updated_at = now_ms();
                updated_worktree = Some(item.clone());
            }
            drop(data);
            persist_store(&self.state_path, &self.store);
            if let Some(worktree) = updated_worktree {
                emit_event(&self.sink, OrchestrateEvent::WorktreeUpdated { worktree });
            }
        }
        Ok(changes)
    }

    fn add_review_comment(
        &mut self,
        settings: &AppSettings,
        worktree_id: String,
        worker_id: Option<String>,
        file_path: String,
        start_line: Option<u32>,
        line_number: u32,
        body: String,
    ) -> Result<(), CoreError> {
        let body = body.trim().to_string();
        if body.is_empty() {
            return Err(CoreError::new("emptyComment", "Write a review note first."));
        }
        if line_number == 0 {
            return Err(CoreError::new(
                "lineRequired",
                "Select a diff line to annotate.",
            ));
        }
        let mut data = self
            .store
            .lock()
            .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
        let worktree = data
            .worktrees
            .iter()
            .find(|worktree| worktree.id == worktree_id)
            .cloned()
            .ok_or_else(|| CoreError::new("worktreeMissing", "That worktree no longer exists."))?;
        let topic_id = worktree.topic_id.clone().or_else(|| {
            worktree.run_id.as_deref().and_then(|run_id| {
                data.runs
                    .iter()
                    .find(|run| run.id == run_id)
                    .and_then(|run| run.topic_id.clone())
            })
        });
        data.next_comment_seq += 1;
        let comment_id = format!("rc-{}", data.next_comment_seq);
        let comment_text = format!("Review note · {}:{} — {}", file_path, line_number, body);
        let comment = OrchestrateReviewComment {
            id: comment_id.clone(),
            worktree_id,
            worker_id,
            file_path,
            start_line: start_line.filter(|value| *value > 0 && *value <= line_number),
            line_number,
            body,
            resolved: false,
            sent_at: None,
            created_at: now_ms(),
        };
        data.review_comments.push(comment);
        let mut memory_added = false;
        if let Some(topic_id) = topic_id.as_deref() {
            if let Some(topic) = data
                .topics
                .iter()
                .find(|topic| topic.id == topic_id)
                .cloned()
            {
                let content = truncate_chars(&comment_text, 420);
                let source_key = format!("review:{comment_id}");
                let hash = topic_memory::content_hash(&format!("{source_key}:{content}"));
                let now = now_ms();
                data.topic_memories.push(OrchestrateMemory {
                    id: topic_memory::next_memory_id(),
                    source_key: Some(source_key),
                    content,
                    content_hash: hash,
                    kind: "note".to_string(),
                    scope: "branch".to_string(),
                    topic_id: Some(topic.id.clone()),
                    root_id: Some(topic.root_id.clone()),
                    source_topic_title: Some(topic.title.clone()),
                    importance: 3,
                    pinned: false,
                    tags: vec![
                        "review".to_string(),
                        "worktree".to_string(),
                        worktree.name.clone(),
                    ],
                    use_count: 0,
                    created_at: now,
                    updated_at: now,
                    last_used_at: None,
                });
                memory_added = true;
            }
        }
        drop(data);
        persist_store(&self.state_path, &self.store);
        if memory_added {
            emit_memories_updated(&self.sink, &self.store);
        }
        emit_snapshot(self, settings);
        Ok(())
    }

    fn remove_review_comment(
        &mut self,
        settings: &AppSettings,
        comment_id: &str,
    ) -> Result<(), CoreError> {
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            data.review_comments
                .retain(|comment| comment.id != comment_id);
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn resolve_review_comment(
        &mut self,
        settings: &AppSettings,
        comment_id: &str,
        resolved: bool,
    ) -> Result<(), CoreError> {
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            if let Some(comment) = data
                .review_comments
                .iter_mut()
                .find(|comment| comment.id == comment_id)
            {
                comment.resolved = resolved;
            }
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }

    fn send_review(
        &mut self,
        settings: &AppSettings,
        worktree_id: &str,
        worker_id: Option<&str>,
        run_id: Option<&str>,
        extra_text: Option<&str>,
    ) -> Result<(), CoreError> {
        let worktree = self
            .store
            .lock()
            .ok()
            .and_then(|data| {
                data.worktrees
                    .iter()
                    .find(|item| item.id == worktree_id)
                    .cloned()
            })
            .ok_or_else(|| CoreError::new("worktreeMissing", "Worktree no longer exists."))?;
        let comments: Vec<_> = self
            .store
            .lock()
            .ok()
            .map(|data| {
                data.review_comments
                    .iter()
                    .filter(|comment| comment.worktree_id == worktree_id && !comment.resolved)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        let extra = extra_text.map(str::trim).unwrap_or_default();
        if comments.is_empty() && extra.is_empty() {
            return Err(CoreError::new(
                "emptyReview",
                "Add at least one unresolved line note or follow-up instruction.",
            ));
        }
        let mut prompt =
            String::from("Please revise this worktree using the review notes below.\n\n");
        for comment in &comments {
            let range = comment
                .start_line
                .filter(|start| *start != comment.line_number)
                .map(|start| format!(" (lines {start}-{})", comment.line_number))
                .unwrap_or_default();
            prompt.push_str(&format!(
                "- `{}` line {}{}: {}\n",
                comment.file_path, comment.line_number, range, comment.body
            ));
        }
        if !extra.is_empty() {
            prompt.push_str("\nAdditional instruction:\n");
            prompt.push_str(extra);
            prompt.push('\n');
        }
        let target_run_id = run_id
            .map(ToOwned::to_owned)
            .or_else(|| worktree.run_id.clone())
            .ok_or_else(|| {
                CoreError::new(
                    "runMissing",
                    "This worktree has no worker chat to receive review notes.",
                )
            })?;
        let target_worker_id = worker_id
            .map(ToOwned::to_owned)
            .or_else(|| worktree.worker_id.clone())
            .or_else(|| {
                self.store.lock().ok().and_then(|data| {
                    data.runs
                        .iter()
                        .find(|run| run.id == target_run_id)
                        .and_then(|run| run.workers.first().map(|worker| worker.id.clone()))
                })
            })
            .ok_or_else(|| {
                CoreError::new("workerMissing", "No worker is assigned to this worktree.")
            })?;
        self.send_worker_message(settings, &target_run_id, &target_worker_id, &prompt)?;
        {
            let mut data = self
                .store
                .lock()
                .map_err(|_| CoreError::new("stateLocked", "Orchestration state is unavailable"))?;
            let now = now_ms();
            for comment in &mut data.review_comments {
                if comment.worktree_id == worktree_id && !comment.resolved {
                    comment.sent_at = Some(now);
                }
            }
        }
        if let Some(topic_id) = worktree.topic_id.as_deref() {
            let summary = comments
                .iter()
                .map(|comment| {
                    format!(
                        "{}:{} — {}",
                        comment.file_path, comment.line_number, comment.body
                    )
                })
                .chain((!extra.is_empty()).then(|| format!("补充指令：{extra}")))
                .collect::<Vec<_>>()
                .join("\n");
            let _ = record_topic_activity(
                &self.store,
                &self.sink,
                &self.state_path,
                topic_id,
                "plan",
                &format!("Review sent · {target_worker_id}"),
                &format!(
                    "已将 worktree **{}** 的 Review 意见发送给 **{}**，并同步给关联话题。\n\n{}",
                    worktree.branch, target_worker_id, summary
                ),
                Some(("note", &summary)),
            );
        }
        persist_store(&self.state_path, &self.store);
        emit_snapshot(self, settings);
        Ok(())
    }
}

fn remote_worktree_changes(
    machine: &OrchestrateMachine,
    worktree: &OrchestrateWorktree,
) -> WorkspaceGitChanges {
    let output = run_remote_shell(
        machine,
        Some(&worktree.path),
        &format!(
            "git -c core.quotepath=false -c color.ui=false diff --no-ext-diff --no-color --unified=3 --find-renames {} --",
            shell_quote(&worktree.base_ref)
        ),
    );
    let Ok(output) = output else {
        return WorkspaceGitChanges {
            available: false,
            error: Some("Unable to reach the remote worktree.".to_string()),
            root: Some(worktree.path.clone()),
            branch: worktree.branch.clone(),
            base_ref: Some(worktree.base_ref.clone()),
            branches: Vec::new(),
            local_branches: Vec::new(),
            worktrees: Vec::new(),
            additions: 0,
            deletions: 0,
            files: Vec::new(),
        };
    };
    if !output.status.success() {
        return WorkspaceGitChanges {
            available: false,
            error: Some(String::from_utf8_lossy(&output.stderr).trim().to_string()),
            root: Some(worktree.path.clone()),
            branch: worktree.branch.clone(),
            base_ref: Some(worktree.base_ref.clone()),
            branches: Vec::new(),
            local_branches: Vec::new(),
            worktrees: Vec::new(),
            additions: 0,
            deletions: 0,
            files: Vec::new(),
        };
    }
    let mut files = parse_unified_patch(&String::from_utf8_lossy(&output.stdout));
    if let Ok(status) = run_remote_shell(
        machine,
        Some(&worktree.path),
        "git status --porcelain=v1 --untracked-files=all",
    ) {
        if status.status.success() {
            for line in String::from_utf8_lossy(&status.stdout).lines() {
                if let Some(path) = line.strip_prefix("?? ") {
                    if !files.iter().any(|file| file.path == path) {
                        files.push(GitChangedFile {
                            path: path.to_string(),
                            old_path: None,
                            status: "added".to_string(),
                            additions: 0,
                            deletions: 0,
                            binary: false,
                            truncated: true,
                            diff: String::new(),
                        });
                    }
                }
            }
        }
    }
    let additions = files.iter().map(|file| file.additions).sum();
    let deletions = files.iter().map(|file| file.deletions).sum();
    WorkspaceGitChanges {
        available: true,
        error: None,
        root: Some(worktree.path.clone()),
        branch: worktree.branch.clone(),
        base_ref: Some(worktree.base_ref.clone()),
        branches: vec![worktree.branch.clone(), worktree.base_ref.clone()],
        local_branches: vec![worktree.branch.clone()],
        worktrees: Vec::new(),
        additions,
        deletions,
        files,
    }
}

fn load_design_page(
    url: Option<String>,
    html: Option<String>,
) -> Result<OrchestrateDesignPage, CoreError> {
    let requested_url = clean_opt(url);
    let provided_html = clean_opt(html);
    let mut page: String;
    let mut title: Option<String> = None;
    if let Some(html) = provided_html {
        page = html;
    } else if let Some(url) = requested_url.clone() {
        if url.contains('<') && url.contains('>') {
            page = url;
        } else if url.starts_with("http://") || url.starts_with("https://") {
            let curl = if cfg!(windows) { "curl.exe" } else { "curl" };
            let mut command = Command::new(curl);
            command
                .args([
                    "-L",
                    "--fail",
                    "--silent",
                    "--show-error",
                    "--max-time",
                    "15",
                    &url,
                ])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            crate::hide_console_window(&mut command);
            let output = command.output().map_err(|error| {
                CoreError::new("designFetch", format!("Unable to fetch page: {error}"))
            })?;
            if !output.status.success() {
                return Ok(OrchestrateDesignPage {
                    url: Some(url),
                    html: String::new(),
                    title: None,
                    error: Some(
                        String::from_utf8_lossy(&output.stderr)
                            .lines()
                            .find(|line| !line.trim().is_empty())
                            .unwrap_or("Unable to fetch page")
                            .to_string(),
                    ),
                });
            }
            page = String::from_utf8_lossy(&output.stdout).into_owned();
        } else {
            let path = PathBuf::from(&url);
            if path.is_file() {
                page = fs::read_to_string(&path).map_err(|error| {
                    CoreError::new(
                        "designRead",
                        format!("Unable to read {}: {error}", path.display()),
                    )
                })?;
                title = path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .map(ToOwned::to_owned);
            } else {
                return Ok(OrchestrateDesignPage {
                    url: Some(url),
                    html: String::new(),
                    title: None,
                    error: Some(
                        "Enter an http(s) URL, an HTML file path, or paste HTML.".to_string(),
                    ),
                });
            }
        }
    } else {
        return Err(CoreError::new(
            "designInput",
            "Enter a URL, an HTML file path, or paste HTML to inspect.",
        ));
    }
    if page.len() > 2_000_000 {
        page.truncate(2_000_000);
    }
    if !page.to_ascii_lowercase().contains("<html") {
        page = format!(
            "<!doctype html><html><head><meta charset=\"utf-8\"><title>Design preview</title></head><body>{page}</body></html>"
        );
    }
    if let Some(url) = requested_url.as_deref() {
        if !page.to_ascii_lowercase().contains("<base ") {
            let base = if url.starts_with("http://") || url.starts_with("https://") {
                url.to_string()
            } else {
                let path = PathBuf::from(url);
                path.parent()
                    .map(|parent| format!("{}/", parent.to_string_lossy().replace('\\', "/")))
                    .unwrap_or_default()
            };
            if !base.is_empty() {
                let head_insert = format!("<base href=\"{}\">", base.replace('"', "%22"));
                if let Some(index) = page.to_ascii_lowercase().find("<head") {
                    if let Some(end) = page[index..].find('>') {
                        page.insert_str(index + end + 1, &head_insert);
                    }
                } else {
                    page = format!("{head_insert}{page}");
                }
            }
        }
    }
    let script = design_picker_script();
    if let Some(index) = page.to_ascii_lowercase().rfind("</body>") {
        page.insert_str(index, &script);
    } else {
        page.push_str(&script);
    }
    Ok(OrchestrateDesignPage {
        url: requested_url,
        html: page,
        title,
        error: None,
    })
}

fn design_picker_script() -> String {
    r#"
<script>
(function(){
  const send = (type, payload) => parent.postMessage(Object.assign({source:'lumina-design', type}, payload || {}), '*');
  const selectorFor = (el) => {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 4) {
      let part = node.tagName.toLowerCase();
      if (node.classList && node.classList.length) {
        part += '.' + [...node.classList].slice(0, 2).map((name) => CSS.escape(name)).join('.');
      }
      const parent = node.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter((child) => child.tagName === node.tagName);
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  };
  const styleKeys = ['display','position','width','height','margin','padding','font-family','font-size','font-weight','line-height','color','background-color','border','border-radius','gap','align-items','justify-content','grid-template-columns'];
  const snapshot = (el) => {
    const computed = getComputedStyle(el);
    const styles = {};
    for (const key of styleKeys) {
      const value = computed.getPropertyValue(key);
      if (value) styles[key] = value;
    }
    return {
      tag: el.tagName.toLowerCase(),
      selector: selectorFor(el),
      text: (el.innerText || el.textContent || '').trim().slice(0, 1200),
      html: el.outerHTML.slice(0, 6000),
      styles
    };
  };
  const overlay = document.createElement('style');
  overlay.textContent = '[data-lumina-hover]{outline:2px solid #f0a43a !important;outline-offset:2px !important;cursor:crosshair !important;}';
  (document.head || document.documentElement).appendChild(overlay);
  let hovered = null;
  document.addEventListener('mouseover', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (hovered) hovered.removeAttribute('data-lumina-hover');
    hovered = target;
    hovered.setAttribute('data-lumina-hover', '');
    send('hover', { selector: selectorFor(target), tag: target.tagName.toLowerCase() });
  }, true);
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    event.preventDefault();
    event.stopPropagation();
    send('select', snapshot(target));
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') send('cancel', {});
  }, true);
  send('ready', { title: document.title || '' });
})();
</script>
"#
    .to_string()
}

fn is_legacy_default_bot(bot: &BotProfile) -> bool {
    bot.id == "orbit"
        && bot.name == "Lumina Bot"
        && bot.purpose == "Fix bugs, triage issues, and keep work moving in isolated worktrees."
        && bot.avatar_tone == "lead"
        && bot.provider == "codex"
        && bot.model.is_empty()
        && bot.reasoning_effort == "high"
        && bot.permission_mode == "requestApproval"
        && bot.project_root.is_empty()
        && bot.soul
            == "# SOUL.md\n\nYou are a focused software teammate. Inspect before editing, make small reviewable changes, run checks, and report what changed."
        && bot.memory
            == "# MEMORY.md\n\n- Prefer concise summaries with file paths and test results.\n"
        && bot.enabled
        && !bot.schedule_enabled
        && bot.schedule_interval_minutes == 1440
        && bot.schedule_prompt.is_empty()
        && bot.sources
            == [
                "manual".to_string(),
                "github".to_string(),
                "linear".to_string(),
                "slack".to_string(),
                "schedule".to_string(),
            ]
}

pub fn sanitize_orchestrate_settings(settings: &mut OrchestrateSettings) {
    let modes = ["single", "columns", "rows", "quad"];
    if !modes.contains(&settings.layout.mode.as_str()) {
        settings.layout.mode = "single".to_string();
    }
    if !settings.layout.ratio.is_finite() {
        settings.layout.ratio = 0.5;
    }
    settings.layout.ratio = settings.layout.ratio.clamp(0.25, 0.75);
    let surfaces = [
        "fleet",
        "bots",
        "worktrees",
        "review",
        "design",
        "machines",
        "terminal",
        "chat",
    ];
    if settings.layout.panes.is_empty() {
        settings.layout = lumina_protocol::OrchestratePaneLayout::default();
    }
    settings.layout.panes.truncate(4);
    for (index, pane) in settings.layout.panes.iter_mut().enumerate() {
        if pane.id.trim().is_empty() {
            pane.id = format!("pane-{index}");
        }
        let mut seen = HashSet::new();
        pane.tabs
            .retain(|tab| surfaces.contains(&tab.as_str()) && seen.insert(tab.clone()));
        if pane.tabs.is_empty() {
            pane.tabs.push("fleet".to_string());
        }
        if !pane.tabs.contains(&pane.active_tab) {
            pane.active_tab = pane.tabs[0].clone();
        }
    }
    let pane_capacity = match settings.layout.mode.as_str() {
        "columns" | "rows" => 2,
        "quad" => 4,
        _ => 1,
    };
    settings.layout.panes.truncate(pane_capacity);
    while settings.layout.panes.len() < pane_capacity {
        let id = format!("pane-{}", settings.layout.panes.len() + 1);
        let surface = if settings.layout.panes.len() == 1 {
            "review"
        } else if settings.layout.panes.len() == 2 {
            "design"
        } else {
            "chat"
        };
        settings
            .layout
            .panes
            .push(lumina_protocol::OrchestratePaneState {
                id,
                tabs: vec![surface.to_string()],
                active_tab: surface.to_string(),
            });
    }
    settings.worktree_root = settings.worktree_root.trim().to_string();
    let mut project_roots = Vec::new();
    for root in settings.project_roots.drain(..) {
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
    settings.project_roots = project_roots;
    settings.selected_project_root = settings.selected_project_root.trim().to_string();
    if !settings
        .project_roots
        .iter()
        .any(|root| root.eq_ignore_ascii_case(&settings.selected_project_root))
    {
        settings.selected_project_root =
            settings.project_roots.first().cloned().unwrap_or_default();
    }

    let mut machine_ids = HashSet::new();
    settings.machines.retain_mut(|machine| {
        machine.id = machine.id.trim().to_string();
        if machine.id.is_empty() || machine.id == "local" || !machine_ids.insert(machine.id.clone())
        {
            return false;
        }
        machine.name = if machine.name.trim().is_empty() {
            machine.id.clone()
        } else {
            truncate_chars(machine.name.trim(), 64)
        };
        machine.kind = if machine.kind.trim().eq_ignore_ascii_case("cloud") {
            "cloud".to_string()
        } else {
            "ssh".to_string()
        };
        machine.host = machine.host.trim().to_string();
        machine.user = machine.user.trim().to_string();
        if machine.port == 0 {
            machine.port = 22;
        }
        machine.remote_root = machine.remote_root.trim().to_string();
        machine.worktree_root = machine.worktree_root.trim().to_string();
        if !matches!(machine.status.as_str(), "online" | "offline" | "checking") {
            machine.status = "unknown".to_string();
        }
        let detail = if machine.detail.trim().is_empty() {
            host_detail(machine)
        } else {
            truncate_chars(machine.detail.trim(), 160)
        };
        machine.detail = detail;
        true
    });
    settings.machines.truncate(12);
    if settings.selected_machine_id != "local"
        && !settings
            .machines
            .iter()
            .any(|machine| machine.id == settings.selected_machine_id)
    {
        settings.selected_machine_id = "local".to_string();
    }

    let mut bot_ids = HashSet::new();
    let mut bot_names = HashSet::new();
    settings.bots.retain_mut(|bot| {
        if is_legacy_default_bot(bot) {
            return false;
        }
        bot.id = bot.id.trim().to_string();
        if bot.id.is_empty() || !bot_ids.insert(bot.id.clone()) {
            return false;
        }
        bot.name = if bot.name.trim().is_empty() {
            bot.id.clone()
        } else {
            truncate_chars(bot.name.trim(), 48)
        };
        if !bot_names.insert(bot.name.to_ascii_lowercase()) {
            bot.name = format!("{} {}", bot.name, bot_ids.len());
            bot_names.insert(bot.name.to_ascii_lowercase());
        }
        bot.purpose = truncate_chars(bot.purpose.trim(), 280);
        bot.provider = normalize_provider(Some(&bot.provider), "codex");
        bot.permission_mode =
            crate::agent::normalize_agent_permission(&bot.provider, &bot.permission_mode);
        bot.reasoning_effort =
            crate::agent::normalize_agent_effort_for_provider(&bot.provider, &bot.reasoning_effort);
        bot.model = truncate_chars(bot.model.trim(), 96);
        bot.project_root = bot.project_root.trim().to_string();
        bot.soul = truncate_chars(&bot.soul, MAX_BOT_MEMORY);
        bot.memory = truncate_chars(&bot.memory, MAX_BOT_MEMORY);
        bot.schedule_interval_minutes = bot.schedule_interval_minutes.clamp(5, 10_080);
        bot.schedule_prompt = truncate_chars(bot.schedule_prompt.trim(), 4000);
        let sources = ["manual", "github", "linear", "slack", "schedule", "webhook"];
        let mut seen = HashSet::new();
        bot.sources
            .retain(|source| sources.contains(&source.as_str()) && seen.insert(source.clone()));
        true
    });
    settings.bots.truncate(12);
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumina_protocol::AppSettings;

    fn temp_repo(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("lumina-orchestrate-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let git = |args: &[&str]| {
            let output = Command::new("git")
                .current_dir(&dir)
                .args(args)
                .env("GIT_AUTHOR_NAME", "Lumina Test")
                .env("GIT_AUTHOR_EMAIL", "test@lumina.local")
                .env("GIT_COMMITTER_NAME", "Lumina Test")
                .env("GIT_COMMITTER_EMAIL", "test@lumina.local")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "git {:?}: {}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q"]);
        git(&["config", "user.name", "Lumina Test"]);
        git(&["config", "user.email", "test@lumina.local"]);
        fs::write(dir.join("README.md"), "# Test\n").unwrap();
        git(&["add", "README.md"]);
        git(&["commit", "-q", "-m", "initial"]);
        dir
    }

    fn sample_worker(id: &str, status: &str, worktree_id: Option<&str>) -> OrchestrateWorker {
        let now = now_ms();
        OrchestrateWorker {
            id: id.to_string(),
            name: format!("Worker {id}"),
            role: "custom".to_string(),
            provider: "codex".to_string(),
            model: None,
            reasoning_effort: None,
            permission_mode: None,
            status: status.to_string(),
            progress: if status == "done" { 100 } else { 0 },
            task: "Test".to_string(),
            instructions: String::new(),
            summary: None,
            error: None,
            worktree_id: worktree_id.map(ToOwned::to_owned),
            topic_id: None,
            branch: "worktree/test".to_string(),
            worktree_path: worktree_id.map(|id| format!("D:/worktrees/{id}")),
            machine_id: "local".to_string(),
            session_id: None,
            additions: 0,
            deletions: 0,
            transcript: Vec::new(),
            pending_approvals: Vec::new(),
            started_at: None,
            finished_at: None,
            updated_at: now,
        }
    }

    fn sample_run(id: &str, status: &str, workers: Vec<OrchestrateWorker>) -> OrchestrateRun {
        let now = now_ms();
        OrchestrateRun {
            id: id.to_string(),
            title: "Test run".to_string(),
            prompt: "Test".to_string(),
            status: status.to_string(),
            lead_provider: "codex".to_string(),
            lead_message: String::new(),
            machine_id: "local".to_string(),
            topic_id: None,
            is_sample: false,
            plan: Vec::new(),
            workers,
            activities: Vec::new(),
            created_at: now,
            updated_at: now,
        }
    }

    fn sample_worktree(
        id: &str,
        run_id: Option<&str>,
        worker_id: Option<&str>,
        status: &str,
        git_status: &str,
        changed_files: u32,
    ) -> OrchestrateWorktree {
        let now = now_ms();
        OrchestrateWorktree {
            id: id.to_string(),
            name: "Test worktree".to_string(),
            branch: "worktree/test".to_string(),
            path: format!("D:/worktrees/{id}"),
            repo_root: "D:/repo".to_string(),
            base_ref: "HEAD".to_string(),
            machine_id: "local".to_string(),
            machine_label: "This computer".to_string(),
            worker_id: worker_id.map(ToOwned::to_owned),
            run_id: run_id.map(ToOwned::to_owned),
            topic_id: None,
            status: status.to_string(),
            git_status: git_status.to_string(),
            additions: 0,
            deletions: 0,
            changed_files,
            is_main: false,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn starts_with_a_clean_orchestration_state() {
        let path = std::env::temp_dir().join(format!(
            "lumina-orchestrate-clean-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        let manager = OrchestrateManager::new(path, None);
        let snapshot = manager.snapshot(&AppSettings::default());
        assert!(snapshot.runs.is_empty());
        assert!(snapshot.worktrees.is_empty());
        assert!(snapshot.bot_items.is_empty());
        assert!(snapshot.review_comments.is_empty());
        assert!(
            snapshot
                .machines
                .iter()
                .any(|machine| machine.id == "local")
        );
        assert!(AppSettings::default().orchestrate.bots.is_empty());
    }

    #[test]
    fn recalculates_run_status_from_all_worker_lifecycle_states() {
        let mut run = sample_run(
            "run-status",
            "running",
            vec![
                sample_worker("W1", "done", Some("wt-1")),
                sample_worker("W2", "paused", Some("wt-2")),
            ],
        );
        recalc_run_status(&mut run);
        assert_eq!(run.status, "paused");

        run.workers[1].status = "running".to_string();
        recalc_run_status(&mut run);
        assert_eq!(run.status, "running");

        run.workers[1].status = "failed".to_string();
        recalc_run_status(&mut run);
        assert_eq!(run.status, "failed");

        run.workers[1].status = "done".to_string();
        recalc_run_status(&mut run);
        assert_eq!(run.status, "completed");
    }

    #[test]
    fn worktree_status_tracks_worker_lifecycle_while_preserving_git_state() {
        let mut worktree = sample_worktree("wt-1", Some("run-1"), Some("W1"), "done", "dirty", 2);
        reconcile_worktree_status(&mut worktree, Some("running"));
        assert_eq!(worktree.status, "running");
        assert_eq!(worktree.git_status, "dirty");

        reconcile_worktree_status(&mut worktree, Some("done"));
        assert_eq!(worktree.status, "done");
        assert_eq!(worktree.git_status, "dirty");

        worktree.worker_id = None;
        worktree.run_id = None;
        reconcile_worktree_status(&mut worktree, None);
        assert_eq!(worktree.status, "dirty");
        assert_eq!(worktree.git_status, "dirty");

        let mut merged = sample_worktree(
            "wt-merged",
            Some("run-1"),
            Some("W2"),
            "merged",
            "merged",
            0,
        );
        reconcile_worktree_status(&mut merged, Some("failed"));
        assert_eq!(merged.status, "merged");
        reconcile_worktree_status(&mut merged, Some("running"));
        assert_eq!(merged.status, "running");
        assert_eq!(merged.git_status, "unknown");
    }

    #[test]
    fn legacy_worktree_status_migrates_to_git_status() {
        let legacy = sample_worktree("wt-legacy", None, None, "dirty", "unknown", 1);
        let mut value = serde_json::to_value(legacy).unwrap();
        value.as_object_mut().unwrap().remove("gitStatus");
        let mut worktree: OrchestrateWorktree = serde_json::from_value(value).unwrap();
        assert_eq!(worktree.git_status, "unknown");
        reconcile_worktree_status(&mut worktree, None);
        assert_eq!(worktree.git_status, "dirty");
        assert_eq!(worktree.status, "dirty");
    }

    #[test]
    fn reload_reconciles_interrupted_worker_run_and_worktree_status() {
        let path = std::env::temp_dir().join(format!(
            "lumina-orchestrate-reload-status-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        let mut worker = sample_worker("W1", "needs_you", Some("wt-reload"));
        worker
            .pending_approvals
            .push(lumina_protocol::AgentApproval {
                request_id: "approval-1".to_string(),
                thread_id: "thread-1".to_string(),
                turn_id: None,
                item_id: None,
                kind: "commandExecution".to_string(),
                title: "Run command".to_string(),
                detail: String::new(),
                command: None,
                cwd: None,
                reason: None,
                question_id: None,
                question: None,
                options: Vec::new(),
            });
        let data = PersistedOrchestration {
            active_run_id: Some("run-reload".to_string()),
            runs: vec![sample_run("run-reload", "needs_you", vec![worker])],
            worktrees: vec![sample_worktree(
                "wt-reload",
                Some("run-reload"),
                Some("W1"),
                "active",
                "unknown",
                0,
            )],
            ..PersistedOrchestration::default()
        };
        persist_data(&path, &data);

        let manager = OrchestrateManager::new(path.clone(), None);
        let snapshot = manager.snapshot(&AppSettings::default());
        assert_eq!(snapshot.runs[0].status, "paused");
        assert_eq!(snapshot.runs[0].workers[0].status, "paused");
        assert!(snapshot.runs[0].workers[0].pending_approvals.is_empty());
        assert_eq!(snapshot.worktrees[0].status, "paused");
        let persisted: PersistedOrchestration =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(persisted.runs[0].status, "paused");
        assert_eq!(persisted.worktrees[0].status, "paused");
        let _ = fs::remove_file(path);
    }

    #[test]
    fn next_worker_slot_never_reuses_an_existing_id() {
        let workers = vec![
            sample_worker("W1", "done", None),
            sample_worker("W3", "done", None),
        ];
        assert_eq!(next_worker_slot(&workers), 2);
        let workers = vec![
            sample_worker("W1", "done", None),
            sample_worker("W2", "done", None),
            sample_worker("W3", "done", None),
        ];
        assert_eq!(next_worker_slot(&workers), 4);
    }

    #[test]
    fn pausing_a_completed_run_keeps_it_completed() {
        let path = std::env::temp_dir().join(format!(
            "lumina-orchestrate-pause-completed-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        let mut manager = OrchestrateManager::new(path.clone(), None);
        {
            let mut data = manager.store.lock().unwrap();
            data.active_run_id = Some("run-complete".to_string());
            data.runs.push(sample_run(
                "run-complete",
                "completed",
                vec![sample_worker("W1", "done", Some("wt-complete"))],
            ));
            data.worktrees.push(sample_worktree(
                "wt-complete",
                Some("run-complete"),
                Some("W1"),
                "done",
                "clean",
                0,
            ));
        }
        manager
            .set_paused(&AppSettings::default(), Some("run-complete"), true)
            .unwrap();
        let snapshot = manager.snapshot(&AppSettings::default());
        assert_eq!(snapshot.runs[0].status, "completed");
        assert_eq!(snapshot.runs[0].workers[0].status, "done");
        assert_eq!(snapshot.worktrees[0].status, "done");
        let _ = fs::remove_file(path);
    }

    #[test]
    fn migrates_legacy_sample_state_and_default_bot_without_removing_user_data() {
        let path = std::env::temp_dir().join(format!(
            "lumina-orchestrate-migration-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        let now = now_ms();
        let legacy_run = OrchestrateRun {
            id: "sample-auth".to_string(),
            title: "Legacy sample".to_string(),
            prompt: "Legacy sample".to_string(),
            status: "running".to_string(),
            lead_provider: "codex".to_string(),
            lead_message: String::new(),
            machine_id: "local".to_string(),
            topic_id: None,
            is_sample: true,
            plan: Vec::new(),
            workers: Vec::new(),
            activities: Vec::new(),
            created_at: now,
            updated_at: now,
        };
        let legacy_data = PersistedOrchestration {
            active_run_id: Some("sample-auth".to_string()),
            runs: vec![legacy_run],
            ..PersistedOrchestration::default()
        };
        persist_data(&path, &legacy_data);

        let manager = OrchestrateManager::new(path.clone(), None);
        let snapshot = manager.snapshot(&AppSettings::default());
        assert!(snapshot.runs.is_empty());
        assert!(snapshot.active_run_id.is_none());
        let migrated: PersistedOrchestration =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert!(migrated.runs.is_empty());
        assert!(migrated.active_run_id.is_none());

        let legacy_bot = BotProfile {
            id: "orbit".to_string(),
            name: "Lumina Bot".to_string(),
            purpose:
                "Fix bugs, triage issues, and keep work moving in isolated worktrees."
                    .to_string(),
            avatar_tone: "lead".to_string(),
            provider: "codex".to_string(),
            model: String::new(),
            reasoning_effort: "high".to_string(),
            permission_mode: "requestApproval".to_string(),
            project_root: String::new(),
            soul: "# SOUL.md\n\nYou are a focused software teammate. Inspect before editing, make small reviewable changes, run checks, and report what changed.".to_string(),
            memory: "# MEMORY.md\n\n- Prefer concise summaries with file paths and test results.\n".to_string(),
            enabled: true,
            schedule_enabled: false,
            schedule_interval_minutes: 1440,
            schedule_prompt: String::new(),
            sources: vec![
                "manual".to_string(),
                "github".to_string(),
                "linear".to_string(),
                "slack".to_string(),
                "schedule".to_string(),
            ],
        };
        let mut user_bot = legacy_bot.clone();
        user_bot.id = "my-bot".to_string();
        user_bot.name = "My bot".to_string();
        user_bot.purpose = "Review pull requests.".to_string();
        let mut settings = OrchestrateSettings {
            bots: vec![legacy_bot, user_bot],
            ..OrchestrateSettings::default()
        };
        sanitize_orchestrate_settings(&mut settings);
        assert_eq!(settings.bots.len(), 1);
        assert_eq!(settings.bots[0].id, "my-bot");
        let _ = fs::remove_file(path);
    }

    #[test]
    fn creates_and_removes_a_real_git_worktree() {
        let repo = temp_repo("worktree");
        let state = std::env::temp_dir().join(format!(
            "lumina-orchestrate-state-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&state);
        let mut manager = OrchestrateManager::new(state, Some(repo.clone()));
        let settings = AppSettings::default();
        manager
            .create_worktree_request(
                &settings,
                Some(repo.to_string_lossy().into_owned()),
                "Feature Test".to_string(),
                None,
                None,
                None,
                Some("local".to_string()),
                None,
                None,
                None,
                None,
                None,
                None,
                None,
            )
            .unwrap();
        let snapshot = manager.snapshot(&settings);
        let worktree = snapshot
            .worktrees
            .iter()
            .find(|worktree| worktree.name == "Feature Test")
            .cloned()
            .expect("worktree created");
        assert!(Path::new(&worktree.path).is_dir());
        assert!(worktree.branch.starts_with("worktree/"));
        fs::write(
            Path::new(&worktree.path).join("untracked.txt"),
            "temporary\n",
        )
        .unwrap();
        assert!(
            manager
                .remove_worktree(&settings, &worktree.id, false)
                .is_err()
        );
        manager
            .remove_worktree(&settings, &worktree.id, true)
            .unwrap();
        assert!(!Path::new(&worktree.path).exists());
        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn commits_and_pushes_a_real_worktree_branch() {
        let repo = temp_repo("commit-push");
        let origin = std::env::temp_dir().join(format!(
            "lumina-orchestrate-commit-origin-{}.git",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&origin);
        let init = Command::new("git")
            .args(["init", "--bare", "-q"])
            .arg(&origin)
            .output()
            .unwrap();
        assert!(init.status.success());
        assert!(
            run_git(
                &repo,
                &["remote", "add", "origin", origin.to_string_lossy().as_ref()]
            )
            .unwrap()
            .status
            .success()
        );
        assert!(
            run_git(&repo, &["push", "-u", "origin", "HEAD"])
                .unwrap()
                .status
                .success()
        );
        let state = std::env::temp_dir().join(format!(
            "lumina-orchestrate-commit-state-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&state);
        let mut manager = OrchestrateManager::new(state.clone(), Some(repo.clone()));
        let settings = AppSettings::default();
        manager
            .create_worktree_request(
                &settings,
                Some(repo.to_string_lossy().into_owned()),
                "Commit Push".to_string(),
                None,
                None,
                None,
                Some("local".to_string()),
                None,
                None,
                None,
                None,
                None,
                None,
                None,
            )
            .unwrap();
        let snapshot = manager.snapshot(&settings);
        let worktree = snapshot
            .worktrees
            .iter()
            .find(|worktree| worktree.name == "Commit Push")
            .cloned()
            .unwrap();
        fs::write(Path::new(&worktree.path).join("feature.txt"), "changed\n").unwrap();
        manager
            .commit_worktree(&settings, &worktree.id, "Add feature file", true)
            .unwrap();
        let head = run_git(Path::new(&worktree.path), &["log", "-1", "--pretty=%s"]).unwrap();
        assert_eq!(
            String::from_utf8_lossy(&head.stdout).trim(),
            "Add feature file"
        );
        let remote = run_git(&repo, &["ls-remote", "--heads", "origin", &worktree.branch]).unwrap();
        assert!(!String::from_utf8_lossy(&remote.stdout).trim().is_empty());
        manager
            .remove_worktree(&settings, &worktree.id, true)
            .unwrap();
        let _ = fs::remove_dir_all(&repo);
        let _ = fs::remove_dir_all(&origin);
        let _ = fs::remove_file(state);
    }

    #[test]
    fn extracts_actionable_feedback_from_github_pull_request_json() {
        let payload = r#"{
            "number": 42,
            "url": "https://github.com/acme/web/pull/42",
            "reviewDecision": "CHANGES_REQUESTED",
            "statusCheckRollup": [
                {"name": "cargo test", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://example.test/run/1"},
                {"name": "lint", "status": "COMPLETED", "conclusion": "SUCCESS"}
            ],
            "reviews": [
                {"author": {"login": "reviewer"}, "state": "CHANGES_REQUESTED", "body": "Handle the empty state."}
            ]
        }"#;
        let feedback = pr_feedback_from_json(payload, "worktree/fix")
            .unwrap()
            .expect("actionable feedback");
        assert!(feedback.contains("#42"));
        assert!(feedback.contains("cargo test"));
        assert!(!feedback.contains("`lint`"));
        assert!(feedback.contains("Handle the empty state."));
        assert!(feedback.contains("Requested review changes"));

        let passing = r#"{
            "number": 9,
            "url": "https://github.com/acme/web/pull/9",
            "reviewDecision": "APPROVED",
            "statusCheckRollup": [
                {"name": "cargo test", "status": "COMPLETED", "conclusion": "SUCCESS"}
            ],
            "reviews": []
        }"#;
        assert!(
            pr_feedback_from_json(passing, "worktree/pass")
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn removes_worker_and_keeps_its_worktree_available() {
        let state = std::env::temp_dir().join(format!(
            "lumina-orchestrate-remove-worker-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&state);
        let mut manager = OrchestrateManager::new(state.clone(), None);
        let settings = AppSettings::default();
        let now = now_ms();
        let worker = OrchestrateWorker {
            id: "W1".to_string(),
            name: "Removable".to_string(),
            role: "implement".to_string(),
            provider: "codex".to_string(),
            model: None,
            reasoning_effort: None,
            permission_mode: None,
            status: "done".to_string(),
            progress: 100,
            task: "Keep working".to_string(),
            instructions: String::new(),
            summary: Some("Finished".to_string()),
            error: None,
            worktree_id: Some("wt-keep".to_string()),
            topic_id: None,
            branch: "worktree/removable".to_string(),
            worktree_path: Some("D:/example/worktree".to_string()),
            machine_id: "local".to_string(),
            session_id: None,
            additions: 0,
            deletions: 0,
            transcript: Vec::new(),
            pending_approvals: Vec::new(),
            started_at: None,
            finished_at: Some(now),
            updated_at: now,
        };
        {
            let mut data = manager.store.lock().unwrap();
            data.active_run_id = Some("run-remove".to_string());
            data.runs.push(OrchestrateRun {
                id: "run-remove".to_string(),
                title: "Remove worker".to_string(),
                prompt: "Remove worker".to_string(),
                status: "completed".to_string(),
                lead_provider: "codex".to_string(),
                lead_message: String::new(),
                machine_id: "local".to_string(),
                topic_id: None,
                is_sample: false,
                plan: vec![OrchestratePlanStep {
                    id: "step".to_string(),
                    title: "Work".to_string(),
                    status: "done".to_string(),
                    owner: "W1".to_string(),
                    meta: "done".to_string(),
                }],
                workers: vec![worker],
                activities: Vec::new(),
                created_at: now,
                updated_at: now,
            });
            data.worktrees.push(OrchestrateWorktree {
                id: "wt-keep".to_string(),
                name: "Keep".to_string(),
                branch: "worktree/removable".to_string(),
                path: "D:/example/worktree".to_string(),
                repo_root: "D:/example/repo".to_string(),
                base_ref: "HEAD".to_string(),
                machine_id: "local".to_string(),
                machine_label: "This computer".to_string(),
                worker_id: Some("W1".to_string()),
                run_id: Some("run-remove".to_string()),
                topic_id: None,
                status: "clean".to_string(),
                git_status: "clean".to_string(),
                additions: 0,
                deletions: 0,
                changed_files: 0,
                is_main: false,
                created_at: now,
                updated_at: now,
            });
        }
        manager
            .remove_worker(&settings, "run-remove", "W1")
            .unwrap();
        let snapshot = manager.snapshot(&settings);
        let run = snapshot
            .runs
            .iter()
            .find(|run| run.id == "run-remove")
            .unwrap();
        assert!(run.workers.is_empty());
        assert_eq!(run.plan[0].status, "blocked");
        assert_eq!(run.plan[0].owner, "Lead");
        let worktree = snapshot
            .worktrees
            .iter()
            .find(|worktree| worktree.id == "wt-keep")
            .unwrap();
        assert!(worktree.worker_id.is_none());
        assert!(worktree.run_id.is_none());
        assert_eq!(worktree.status, "clean");
        assert_eq!(worktree.git_status, "clean");
        let _ = fs::remove_file(state);
    }

    #[test]
    fn sanitizes_orchestrate_project_roots_and_selection() {
        let mut settings = OrchestrateSettings {
            project_roots: vec![
                "  D:/work/app  ".to_string(),
                "d:/WORK/APP".to_string(),
                String::new(),
                "C:/work/api".to_string(),
            ],
            selected_project_root: "D:/work/missing".to_string(),
            ..OrchestrateSettings::default()
        };
        sanitize_orchestrate_settings(&mut settings);
        assert_eq!(settings.project_roots, vec!["D:/work/app", "C:/work/api"]);
        assert_eq!(settings.selected_project_root, "D:/work/app");

        settings.selected_project_root = "c:/WORK/API".to_string();
        sanitize_orchestrate_settings(&mut settings);
        assert_eq!(settings.selected_project_root, "c:/WORK/API");
    }

    #[test]
    fn loads_html_and_injects_design_picker() {
        let page = load_design_page(None, Some("<button id=\"cta\">Buy</button>".to_string()))
            .expect("design page");
        assert!(page.html.contains("lumina-design"));
        assert!(page.html.contains("Buy"));
    }
    #[test]
    fn topics_create_move_memory_merge_and_persist() {
        let path = std::env::temp_dir().join(format!(
            "lumina-orchestrate-topics-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        let settings = AppSettings::default();
        let mut manager = OrchestrateManager::new(path.clone(), None);

        manager
            .handle(
                CoreRequest::OrchestrateTopicCreate {
                    title: "Main topic".to_string(),
                    description: Some("Root discussion".to_string()),
                    parent_id: None,
                    provider: Some("codex".to_string()),
                    model: Some(String::new()),
                    reasoning_effort: Some("high".to_string()),
                    permission_mode: Some("requestApproval".to_string()),
                    project_root: Some("D:/work/app".to_string()),
                },
                &settings,
                None,
            )
            .expect("create main");
        let snapshot = manager.snapshot(&settings);
        let main = snapshot.topics[0].clone();
        assert_eq!(main.kind, "main");
        assert_eq!(main.root_id, main.id);

        manager
            .handle(
                CoreRequest::OrchestrateTopicCreate {
                    title: "Child topic".to_string(),
                    description: None,
                    parent_id: Some(main.id.clone()),
                    provider: None,
                    model: None,
                    reasoning_effort: None,
                    permission_mode: None,
                    project_root: None,
                },
                &settings,
                None,
            )
            .expect("create child");
        manager
            .handle(
                CoreRequest::OrchestrateTopicCreate {
                    title: "Sibling topic".to_string(),
                    description: None,
                    parent_id: Some(main.id.clone()),
                    provider: None,
                    model: None,
                    reasoning_effort: None,
                    permission_mode: None,
                    project_root: None,
                },
                &settings,
                None,
            )
            .expect("create sibling");
        let snapshot = manager.snapshot(&settings);
        let child = snapshot
            .topics
            .iter()
            .find(|topic| topic.title == "Child topic")
            .cloned()
            .expect("child");
        let sibling = snapshot
            .topics
            .iter()
            .find(|topic| topic.title == "Sibling topic")
            .cloned()
            .expect("sibling");
        assert_eq!(child.kind, "subtopic");
        assert_eq!(child.root_id, main.id);

        manager
            .handle(
                CoreRequest::OrchestrateTopicMove {
                    topic_id: child.id.clone(),
                    parent_id: Some(sibling.id.clone()),
                    before_id: None,
                    after_id: None,
                },
                &settings,
                None,
            )
            .expect("move child under sibling");
        let snapshot = manager.snapshot(&settings);
        let moved = snapshot
            .topics
            .iter()
            .find(|topic| topic.id == child.id)
            .unwrap();
        assert_eq!(moved.parent_id.as_deref(), Some(sibling.id.as_str()));
        assert_eq!(moved.root_id, main.id);

        manager
            .handle(
                CoreRequest::OrchestrateTopicUpdate {
                    topic_id: child.id.clone(),
                    title: Some("Renamed child".to_string()),
                    description: Some("Updated description".to_string()),
                    status: Some("blocked".to_string()),
                    parent_id: None,
                    collapsed: Some(true),
                    provider: None,
                    model: None,
                    reasoning_effort: Some("xhigh".to_string()),
                    permission_mode: Some("approveForMe".to_string()),
                },
                &settings,
                None,
            )
            .expect("update child");
        let snapshot = manager.snapshot(&settings);
        let updated = snapshot
            .topics
            .iter()
            .find(|topic| topic.id == child.id)
            .unwrap();
        assert_eq!(updated.title, "Renamed child");
        assert_eq!(updated.status, "blocked");
        assert!(updated.collapsed);
        assert_eq!(updated.reasoning_effort, "xhigh");
        assert_eq!(updated.permission_mode, "approveForMe");

        manager
            .handle(
                CoreRequest::OrchestrateMemoryCreate {
                    content: "决定：所有子话题共享同一个记忆池。".to_string(),
                    kind: Some("decision".to_string()),
                    scope: Some("branch".to_string()),
                    topic_id: Some(child.id.clone()),
                    importance: Some(5),
                    pinned: Some(true),
                    tags: None,
                },
                &settings,
                None,
            )
            .expect("create memory");
        manager
            .handle(
                CoreRequest::OrchestrateMemoryCreate {
                    content: "偏好：全局默认使用中文。".to_string(),
                    kind: Some("preference".to_string()),
                    scope: Some("global".to_string()),
                    topic_id: None,
                    importance: Some(4),
                    pinned: Some(false),
                    tags: Some(vec!["偏好".to_string()]),
                },
                &settings,
                None,
            )
            .expect("create global memory");
        let snapshot = manager.snapshot(&settings);
        assert_eq!(snapshot.topic_memories.len(), 2);
        let branch_memory = snapshot
            .topic_memories
            .iter()
            .find(|memory| memory.scope == "branch")
            .unwrap();
        assert_eq!(branch_memory.root_id.as_deref(), Some(main.id.as_str()));
        let global_memory = snapshot
            .topic_memories
            .iter()
            .find(|memory| memory.scope == "global")
            .unwrap();
        assert!(global_memory.topic_id.is_none());
        assert!(global_memory.root_id.is_none());

        manager
            .handle(
                CoreRequest::OrchestrateMemoryUpdate {
                    memory_id: global_memory.id.clone(),
                    content: None,
                    kind: None,
                    scope: None,
                    topic_id: None,
                    importance: None,
                    pinned: Some(true),
                    tags: None,
                },
                &settings,
                None,
            )
            .expect("pin global memory");
        let snapshot = manager.snapshot(&settings);
        assert!(
            snapshot
                .topic_memories
                .iter()
                .find(|memory| memory.id == global_memory.id)
                .unwrap()
                .pinned
        );

        {
            let mut data = manager.store.lock().unwrap();
            let topic = data
                .topics
                .iter_mut()
                .find(|topic| topic.id == child.id)
                .unwrap();
            let now = now_ms();
            topic.transcript.push(AgentItem {
                id: "u1".to_string(),
                thread_id: "thread-child".to_string(),
                turn_id: None,
                kind: "userMessage".to_string(),
                status: "completed".to_string(),
                title: "You".to_string(),
                text: "这个子话题讨论什么？".to_string(),
                detail: None,
                command: None,
                cwd: None,
                output: None,
                exit_code: None,
                duration_ms: None,
                changes: Vec::new(),
                tool_name: None,
                server_name: None,
                created_at_ms: Some(now),
            });
            topic.transcript.push(AgentItem {
                id: "a1".to_string(),
                thread_id: "thread-child".to_string(),
                turn_id: None,
                kind: "assistantMessage".to_string(),
                status: "completed".to_string(),
                title: "Orca".to_string(),
                text: "决定：子话题摘要会回填父话题共享记忆。".to_string(),
                detail: None,
                command: None,
                cwd: None,
                output: None,
                exit_code: None,
                duration_ms: None,
                changes: Vec::new(),
                tool_name: None,
                server_name: None,
                created_at_ms: Some(now),
            });
        }
        manager
            .handle(
                CoreRequest::OrchestrateTopicMerge {
                    topic_id: child.id.clone(),
                },
                &settings,
                None,
            )
            .expect("merge topic");
        let snapshot = manager.snapshot(&settings);
        assert_eq!(
            snapshot
                .topics
                .iter()
                .find(|topic| topic.id == child.id)
                .unwrap()
                .status,
            "done"
        );
        assert!(
            snapshot
                .topic_memories
                .iter()
                .any(|memory| memory.content.contains("汇入自子话题「Renamed child」"))
        );

        manager
            .handle(
                CoreRequest::OrchestrateTopicDelete {
                    topic_id: main.id.clone(),
                },
                &settings,
                None,
            )
            .expect("delete main");
        let snapshot = manager.snapshot(&settings);
        assert!(snapshot.topics.is_empty());
        assert!(
            snapshot
                .topic_memories
                .iter()
                .any(|memory| memory.scope == "global")
        );

        let reloaded = OrchestrateManager::new(path.clone(), None);
        let snapshot = reloaded.snapshot(&settings);
        assert!(snapshot.topics.is_empty());
        assert!(
            snapshot
                .topic_memories
                .iter()
                .any(|memory| memory.scope == "global")
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn topic_worktree_links_share_context_and_write_results_back() {
        let repo = temp_repo("topic-worktree-collab");
        let state = std::env::temp_dir().join(format!(
            "lumina-orchestrate-topic-worktree-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&state);
        let settings = AppSettings::default();
        let mut manager = OrchestrateManager::new(state.clone(), Some(repo.clone()));
        let repo_root = repo.to_string_lossy().into_owned();

        manager
            .handle(
                CoreRequest::OrchestrateTopicCreate {
                    title: "Checkout topic".to_string(),
                    description: Some("Fix the checkout race without touching main.".to_string()),
                    parent_id: None,
                    provider: Some("codex".to_string()),
                    model: Some("gpt-5".to_string()),
                    reasoning_effort: Some("high".to_string()),
                    permission_mode: Some("requestApproval".to_string()),
                    project_root: Some(repo_root.clone()),
                },
                &settings,
                Some(repo_root.clone()),
            )
            .expect("create topic");
        let topic = manager.snapshot(&settings).topics[0].clone();

        manager
            .handle(
                CoreRequest::OrchestrateMemoryCreate {
                    content: "决定：Worktree Worker 必须继承当前话题的共享记忆。".to_string(),
                    kind: Some("decision".to_string()),
                    scope: Some("branch".to_string()),
                    topic_id: Some(topic.id.clone()),
                    importance: Some(5),
                    pinned: Some(true),
                    tags: None,
                },
                &settings,
                None,
            )
            .expect("create topic memory");

        let context = build_worker_topic_context(
            &manager.store,
            &manager.sink,
            &manager.state_path,
            &topic.id,
            "实现 checkout race 修复并更新测试",
        )
        .expect("build context")
        .expect("topic context");
        assert!(context.contains("[Orca Topic Context · Worktree Worker]"));
        assert!(context.contains("Checkout topic"));
        assert!(context.contains("Worktree Worker 必须继承当前话题的共享记忆"));
        let snapshot = manager.snapshot(&settings);
        assert!(
            !snapshot
                .topics
                .iter()
                .find(|item| item.id == topic.id)
                .unwrap()
                .memory_ids
                .is_empty()
        );

        manager
            .handle(
                CoreRequest::OrchestrateCreateWorktree {
                    name: "Topic Scoped Fix".to_string(),
                    base_ref: None,
                    branch_mode: None,
                    branch_name: None,
                    machine_id: Some("local".to_string()),
                    repo_root: Some(repo_root.clone()),
                    provider: Some("codex".to_string()),
                    prompt: None,
                    topic_id: Some(topic.id.clone()),
                    model: Some("gpt-5".to_string()),
                    reasoning_effort: Some("high".to_string()),
                    permission_mode: Some("requestApproval".to_string()),
                },
                &settings,
                Some(repo_root.clone()),
            )
            .expect("create linked worktree");
        manager
            .handle(
                CoreRequest::OrchestrateCreateWorktree {
                    name: "Unlinked Fix".to_string(),
                    base_ref: None,
                    branch_mode: None,
                    branch_name: None,
                    machine_id: Some("local".to_string()),
                    repo_root: Some(repo_root.clone()),
                    provider: Some("codex".to_string()),
                    prompt: None,
                    topic_id: None,
                    model: None,
                    reasoning_effort: None,
                    permission_mode: None,
                },
                &settings,
                Some(repo_root.clone()),
            )
            .expect("create unlinked worktree");

        let snapshot = manager.snapshot(&settings);
        let linked = snapshot
            .worktrees
            .iter()
            .find(|worktree| worktree.name == "Topic Scoped Fix")
            .cloned()
            .expect("linked worktree");
        let unlinked = snapshot
            .worktrees
            .iter()
            .find(|worktree| worktree.name == "Unlinked Fix")
            .cloned()
            .expect("unlinked worktree");
        assert_eq!(linked.topic_id.as_deref(), Some(topic.id.as_str()));
        assert!(Path::new(&linked.path).exists());
        assert!(
            snapshot
                .topics
                .iter()
                .find(|item| item.id == topic.id)
                .unwrap()
                .transcript
                .iter()
                .any(|item| item.title.contains("Worktree created"))
        );

        manager
            .handle(
                CoreRequest::OrchestrateTopicAttachWorktree {
                    topic_id: topic.id.clone(),
                    worktree_id: unlinked.id.clone(),
                },
                &settings,
                None,
            )
            .expect("attach existing worktree");
        let snapshot = manager.snapshot(&settings);
        assert_eq!(
            snapshot
                .worktrees
                .iter()
                .find(|worktree| worktree.id == unlinked.id)
                .unwrap()
                .topic_id
                .as_deref(),
            Some(topic.id.as_str())
        );
        manager
            .handle(
                CoreRequest::OrchestrateTopicDetachWorktree {
                    topic_id: Some(topic.id.clone()),
                    worktree_id: unlinked.id.clone(),
                },
                &settings,
                None,
            )
            .expect("detach worktree");
        assert!(
            manager
                .snapshot(&settings)
                .worktrees
                .iter()
                .find(|worktree| worktree.id == unlinked.id)
                .unwrap()
                .topic_id
                .is_none()
        );

        {
            let mut data = manager.store.lock().unwrap();
            let mut worker = sample_worker("W1", "done", Some(&linked.id));
            worker.topic_id = Some(topic.id.clone());
            let mut run = sample_run("run-topic-collab", "running", vec![worker]);
            run.topic_id = Some(topic.id.clone());
            data.runs.push(run);
            if let Some(worktree) = data
                .worktrees
                .iter_mut()
                .find(|worktree| worktree.id == linked.id)
            {
                worktree.run_id = Some("run-topic-collab".to_string());
                worktree.worker_id = Some("W1".to_string());
            }
        }
        record_topic_worker_result(
            &manager.store,
            &manager.sink,
            &manager.state_path,
            "run-topic-collab",
            "W1",
            &topic.id,
            "done",
            Some("实现了 checkout 修复。决定：保留 Topic-first worktree 关联。"),
        )
        .expect("record worker result");
        let snapshot = manager.snapshot(&settings);
        let updated_topic = snapshot
            .topics
            .iter()
            .find(|item| item.id == topic.id)
            .unwrap();
        assert!(
            updated_topic
                .summary
                .contains("保留 Topic-first worktree 关联")
        );
        assert!(updated_topic.transcript.iter().any(|item| {
            item.thread_id
                .starts_with("orca-worker:run-topic-collab:W1")
        }));
        assert!(snapshot.topic_memories.iter().any(|memory| {
            memory
                .source_key
                .as_deref()
                .is_some_and(|key| key == "worker-result:run-topic-collab:W1")
                && memory.content.contains("保留 Topic-first worktree 关联")
        }));

        let mut reloaded = OrchestrateManager::new(state.clone(), Some(repo));
        let snapshot = reloaded.snapshot(&settings);
        assert_eq!(
            snapshot
                .worktrees
                .iter()
                .find(|worktree| worktree.id == linked.id)
                .unwrap()
                .topic_id
                .as_deref(),
            Some(topic.id.as_str())
        );
        assert!(snapshot.topic_memories.iter().any(
            |memory| memory.source_key.as_deref() == Some("worker-result:run-topic-collab:W1")
        ));

        reloaded
            .handle(
                CoreRequest::OrchestrateTopicDelete {
                    topic_id: topic.id.clone(),
                },
                &settings,
                None,
            )
            .expect("delete topic");
        let snapshot = reloaded.snapshot(&settings);
        assert!(
            snapshot
                .worktrees
                .iter()
                .all(|worktree| worktree.topic_id.is_none())
        );
        assert!(snapshot.runs.iter().all(|run| run.topic_id.is_none()));
        assert!(
            snapshot
                .runs
                .iter()
                .flat_map(|run| run.workers.iter())
                .all(|worker| worker.topic_id.is_none())
        );

        for worktree in snapshot.worktrees {
            let _ = reloaded.handle(
                CoreRequest::OrchestrateRemoveWorktree {
                    worktree_id: worktree.id,
                    force: Some(true),
                },
                &settings,
                None,
            );
        }
        let _ = fs::remove_file(&state);
    }
}
