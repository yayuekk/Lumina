import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  AgentProviderProfile,
  BotProfile,
  CoreRequest,
  CoreResponse,
  OrchestrateMachine,
  OrchestratePaneLayout,
  OrchestratePaneState,
  OrchestrateRun,
  OrchestrateSettings,
  OrchestrateSnapshot,
  OrchestrateWorker,
  OrchestrateWorktree,
  TerminalSessionInfo,
  WorkspaceSnapshot,
} from "../core/types";
import {
  AGENT_PROVIDER_DEFINITIONS,
  agentProviderLabel,
  getAgentProviderProfile,
  normalizeAgentProvider,
} from "../agentProviders";
import {
  BotAvatar,
  BotIcon,
  ChatIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  CloseIcon,
  CodeIcon,
  FileGlyph,
  FolderTreeIcon,
  GitIcon,
  GlobeIcon,
  LayoutIcon,
  MoreIcon,
  NodesIcon,
  PlusIcon,
  TerminalIcon,
  TrashIcon,
} from "./Icons";
import { FloatingPopover } from "./FloatingPopover";
import { RichText } from "./RichText";
import { OrchestrateBots, createBot } from "./OrchestrateBots";
import { OrchestrateDesign } from "./OrchestrateDesign";
import { OrchestrateTopics } from "./OrchestrateTopics";
import {
  OrchestrateMachines,
  OrchestrateTerminalPane,
  OrchestrateWorkerChat,
} from "./OrchestratePanels";
import { OrchestrateReview } from "./OrchestrateReview";
import {
  OrchestrateWorktrees,
  WorktreeCreateModal,
} from "./OrchestrateWorktrees";
import { tr, trActivity, trf, useUiLocale, type UiLocale } from "../i18n";

export interface OrchestrateOpenRequest {
  surface: string;
  targetId?: string;
  nonce: number;
}

export interface OrchestrateWorkspaceProps {
  snapshot: OrchestrateSnapshot | null;
  settings: OrchestrateSettings;
  workspace: WorkspaceSnapshot | null;
  selectedRunId: string | null;
  selectedWorkerId: string | null;
  selectedBotId: string | null;
  openRequest: OrchestrateOpenRequest | null;
  provider: string;
  providerProfiles: AgentProviderProfile[];
  selectedEffort: string;
  permissionMode: string;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onUpdateSettings: (next: OrchestrateSettings) => void;
  onAddProject: () => void | Promise<void>;
  onSelectRun: (runId: string) => void;
  onSelectWorker: (runId: string, workerId: string | null) => void;
  onSelectBot: (botId: string) => void;
  onWorkerMessage: (runId: string, workerId: string, text: string) => Promise<void>;
  onOpenWorkspace: (path: string) => Promise<boolean>;
  onToast: (message: string) => void;
  terminalSessions: TerminalSessionInfo[];
  activeTerminalId: string | null;
  terminalData: Record<string, string[]>;
  onSelectTerminal: (sessionId: string) => void;
  onTerminalInput: (data: string) => void;
  onTerminalResize: (cols: number, rows: number) => void;
  onCreateTerminal: (cwd?: string | null) => Promise<string | null>;
  onKillTerminal: (sessionId: string) => void;
  terminalFontFamily?: string;
  terminalFontSize?: number;
  terminalCursorBlink?: boolean;
  terminalCursorStyle?: string;
  terminalScrollback?: number;
}

const SURFACES = [
  { id: "fleet", label: "Fleet" },
  { id: "topics", label: "Topics" },
  { id: "bots", label: "Bots" },
  { id: "worktrees", label: "Worktrees" },
  { id: "review", label: "Review" },
  { id: "design", label: "Design" },
  { id: "machines", label: "Run Anywhere" },
  { id: "chat", label: "Worker Chat" },
  { id: "terminal", label: "Terminal" },
] as const;

const SURFACE_IDS = new Set<string>(SURFACES.map((surface) => surface.id));

function surfaceLabel(id: string, locale: UiLocale): string {
  const label = SURFACES.find((surface) => surface.id === id)?.label;
  return label ? tr(locale, label) : id;
}

function renderSurfaceIcon(id: string, size = 12) {
  switch (id) {
    case "fleet":
      return <NodesIcon size={size} />;
    case "topics":
      return <FolderTreeIcon size={size} />;
    case "bots":
      return <BotIcon size={size} />;
    case "worktrees":
      return <GitIcon size={size} />;
    case "review":
      return <CodeIcon size={size} />;
    case "design":
      return <GlobeIcon size={size} />;
    case "machines":
      return <LayoutIcon size={size} />;
    case "chat":
      return <ChatIcon size={size} />;
    case "terminal":
      return <TerminalIcon size={size} />;
    default:
      return <LayoutIcon size={size} />;
  }
}

function normalizeLayout(input: OrchestratePaneLayout): OrchestratePaneLayout {
  const mode = ["single", "columns", "rows", "quad"].includes(input.mode) ? input.mode : "single";
  const capacity = mode === "quad" ? 4 : mode === "single" ? 1 : 2;
  const ratio = Number.isFinite(input.ratio) ? Math.min(0.75, Math.max(0.25, input.ratio)) : 0.5;
  const panes: OrchestratePaneState[] = input.panes.slice(0, capacity).map((pane, index) => {
    const tabs = pane.tabs.filter((tab, tabIndex, list) => SURFACE_IDS.has(tab) && list.indexOf(tab) === tabIndex);
    if (tabs.length === 0) tabs.push("fleet");
    return {
      id: pane.id || `pane-${index + 1}`,
      tabs,
      activeTab: tabs.includes(pane.activeTab) ? pane.activeTab : tabs[0],
    };
  });
  const fallback = ["fleet", "review", "design", "chat"];
  let nextIndex = panes.length;
  while (panes.length < capacity) {
    const surface = fallback[nextIndex] ?? "review";
    panes.push({
      id: `pane-${nextIndex + 1}`,
      tabs: [surface],
      activeTab: surface,
    });
    nextIndex += 1;
  }
  if (!panes.some((pane) => pane.tabs.includes("topics"))) {
    panes[0].tabs = [...panes[0].tabs, "topics"];
  }
  return { mode, ratio, panes };
}

function withSurfaceOnPane(
  layout: OrchestratePaneLayout,
  paneId: string,
  surface: string,
): OrchestratePaneLayout {
  const target = layout.panes.some((pane) => pane.id === paneId) ? paneId : layout.panes[0]?.id;
  if (!target || !SURFACE_IDS.has(surface)) return layout;
  return {
    ...layout,
    panes: layout.panes.map((pane) =>
      pane.id === target
        ? {
            ...pane,
            tabs: pane.tabs.includes(surface) ? pane.tabs : [...pane.tabs, surface],
            activeTab: surface,
          }
        : pane,
    ),
  };
}

function workerTone(worker: OrchestrateWorker): "accent" | "muted" | "amber" {
  if (worker.status === "needs_you") return "amber";
  if (worker.status === "running" || worker.status === "done") return "accent";
  return "muted";
}

function workerStatusLabel(worker: OrchestrateWorker, locale: UiLocale): string {
  switch (worker.status) {
    case "running":
      return tr(locale, "RUNNING");
    case "needs_you":
      return tr(locale, "NEEDS YOU");
    case "done":
      return tr(locale, "DONE");
    case "failed":
      return tr(locale, "FAILED");
    case "paused":
      return tr(locale, "PAUSED");
    default:
      return tr(locale, "QUEUED");
  }
}

function diffStats(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
    if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
  }
  return { additions, deletions };
}

function OrchestrateFleet({
  run,
  snapshot,
  selectedWorkerId,
  onSelectWorker,
  onOpenSurface,
  onRequest,
}: {
  run: OrchestrateRun | null;
  snapshot: OrchestrateSnapshot | null;
  selectedWorkerId: string | null;
  onSelectWorker: (runId: string, workerId: string | null) => void;
  onOpenSurface: (surface: string, targetId?: string) => void;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
}) {
  const locale = useUiLocale();
  if (!run) {
    return (
      <div className="orch-empty-panel">
        <strong>{tr(locale, "Nothing orchestrated yet")}</strong>
        <span>{tr(locale, "Describe a task in the composer below. Lumina Lead will split it across isolated worktrees.")}</span>
      </div>
    );
  }
  const paused = run.status === "paused";
  const activeCount = run.workers.filter((worker) => worker.status === "running").length;
  const needsCount = run.workers.filter((worker) => worker.status === "needs_you").length;
  const canPause = run.workers.some((worker) =>
    ["running", "queued", "needs_you"].includes(worker.status),
  );
  const doneSteps = run.plan.filter((step) => step.status === "done").length;
  const plan = run.plan;
  const workers = run.workers;
  const liveChanges = (() => {
    const byFile = new Map<string, { file: string; owner: string; add: number; del: number }>();
    for (const worker of run.workers) {
      for (const item of worker.transcript) {
        if (item.kind !== "fileChange") continue;
        for (const change of item.changes) {
          const stats = diffStats(change.diff);
          const current = byFile.get(change.path);
          byFile.set(change.path, {
            file: change.path,
            owner: worker.id,
            add: Math.max(current?.add ?? 0, stats.additions),
            del: Math.max(current?.del ?? 0, stats.deletions),
          });
        }
      }
    }
    if (byFile.size === 0) {
      for (const worktree of snapshot?.worktrees.filter((item) => item.runId === run.id) ?? []) {
        if (worktree.changedFiles > 0) {
          byFile.set(worktree.branch, {
            file: worktree.branch,
            owner: worktree.workerId ?? "Lead",
            add: worktree.additions,
            del: worktree.deletions,
          });
        }
      }
    }
    return [...byFile.values()].slice(0, 6).map((item) => ({
      file: item.file,
      owner: item.owner,
      add: `+${item.add}`,
      del: `−${item.del}`,
    }));
  })();
  const leadStatus = tr(
    locale,
    run.status === "completed"
      ? "Lead done"
      : run.status === "failed"
        ? "Lead stopped"
        : run.status === "needs_you"
          ? "Lead needs you"
          : "Lead running",
  );
  const metaText = paused
    ? trf(locale, "Lead paused · {active} active · {needs} needs you", {
        active: activeCount,
        needs: needsCount,
      })
    : trf(locale, "{status} · {active} active · {needs} needs you", {
        status: leadStatus,
        active: activeCount,
        needs: needsCount,
      });
  const runTopic = run.topicId
    ? snapshot?.topics.find((topic) => topic.id === run.topicId) ?? null
    : null;

  return (
    <div className="orchestrate-body">
      <div className="orch-header">
        <div>
          <div className="orch-title">{run.title}</div>
          <div className="orch-meta">
            <i className={`orch-meta-dot ${paused ? "is-paused" : ""}`} />
            <span>{metaText}</span>
          </div>
        </div>
        <div className="orch-header-actions">
          {runTopic && (
            <button
              type="button"
              className="small-button worker-topic-chip"
              title={tr(locale, "Open linked topic")}
              onClick={() => onOpenSurface("topics", runTopic.id)}
            >
              <FolderTreeIcon size={10} />
              {runTopic.title}
            </button>
          )}
          {(paused || canPause) && (
            <button
              type="button"
              className="small-button"
              onClick={() =>
                void onRequest({
                  method: "orchestrateSetPaused",
                  params: { runId: run.id, paused: !paused },
                })
              }
            >
              {paused ? tr(locale, "Resume all") : tr(locale, "Pause all")}
            </button>
          )}
          <button
            type="button"
            className="square-icon-button"
            aria-label={tr(locale, "More orchestration actions")}
            onClick={() => onOpenSurface("worktrees")}
          >
            <MoreIcon size={12} />
          </button>
        </div>
      </div>

      <div className="orch-lead-row">
        <BotAvatar tone="lead" size={27} />
        <p className="orch-lead-text">
          <RichText
            text={
              run.leadMessage ||
              trf(locale, "**Lumina Lead**  I split `{title}` across {count} isolated worktrees.", {
                title: run.title,
                count: workers.length,
              })
            }
          />
        </p>
      </div>

      <section className="plan-card">
        <div className="plan-head">
          <span className="plan-title">{tr(locale, "Plan")}</span>
          <span className="plan-count">
            {trf(locale, "{done} / {total} steps", { done: doneSteps, total: plan.length })}
          </span>
        </div>
        <div className="plan-rows">
          {plan.map((step) => (
            <div
              key={step.id ?? step.title}
              className={`plan-row ${step.status === "active" ? "is-active" : ""}`}
            >
              <span className={`plan-status-icon plan-status-${step.status}`}>
                {step.status === "done" ? <CheckIcon size={11} /> : <i />}
              </span>
              <span className="plan-name">{tr(locale, step.title)}</span>
              <span className="plan-owner">{tr(locale, step.owner)}</span>
              <span className="plan-step-meta">{tr(locale, step.meta)}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="worker-grid">
        {workers.map((worker) => {
          const tone = workerTone(worker);
          const active = worker.status === "running";
          const needs = worker.status === "needs_you";
          return (
            <button
              type="button"
              key={worker.id}
              className={`worker-card ${active ? "is-active" : ""} ${needs ? "needs-you" : ""} ${
                worker.id === selectedWorkerId ? "is-selected" : ""
              }`}
              onClick={() => {
                onSelectWorker(run.id, worker.id);
                onOpenSurface("chat", worker.id);
              }}
            >
              <div className="worker-card-top">
                <span className={`worker-id worker-id-${tone}`}>{worker.id}</span>
                <span className="worker-name">{tr(locale, worker.name)}</span>
                <span className={`worker-status worker-status-${tone}`}>{workerStatusLabel(worker, locale)}</span>
              </div>
              <div className="worker-card-sub">
                <span>{worker.branch}</span>
                <span>
                  {worker.status === "queued"
                    ? tr(locale, "waiting")
                    : needs
                      ? worker.summary || tr(locale, "needs your call")
                      : `+${worker.additions} −${worker.deletions}`}
                </span>
              </div>
              <div className="worker-progress">
                <i style={{ width: `${worker.progress}%` }} />
              </div>
            </button>
          );
        })}
        <button
          type="button"
          className="worker-add-card"
          onClick={() => onOpenSurface("fleet", "add-worker")}
        >
          <PlusIcon size={12} />
          {tr(locale, "Add worker")}
        </button>
      </div>

      <div className="orch-section-head">
        <span>{tr(locale, "Activity")}</span>
        <span className="orch-section-meta">
          {trf(locale, "{count} workers · {machine}", {
            count: run.workers.length,
            machine: run.machineId === "local" ? tr(locale, "local") : run.machineId,
          })}
        </span>
      </div>
      <div className="orch-activity">
        {(run.activities.length ? run.activities : []).map((activity) => (
          <div className="activity-line" key={activity.id}>
            <span className="activity-line-icon">
              {activity.kind === "edit" ? (
                <FileGlyph name="file.ts" />
              ) : activity.kind === "git" ? (
                <GitIcon size={14} />
              ) : activity.kind === "chat" ? (
                <ChatIcon size={14} />
              ) : activity.kind === "check" ? (
                <CheckIcon size={14} />
              ) : activity.kind === "clock" ? (
                <ClockIcon size={14} />
              ) : (
                <NodesIcon size={14} />
              )}
            </span>
            <div className="activity-line-parts">
              <span className="activity-line-text">
                <RichText text={trActivity(locale, activity.text)} />
              </span>
            </div>
          </div>
        ))}
        {run.activities.length === 0 && (
          <div className="activity-line">
            <span className="activity-line-icon">
              <ClockIcon size={14} />
            </span>
            <div className="activity-line-parts">
              <span className="activity-line-text">{tr(locale, "Waiting for the first worker report…")}</span>
            </div>
          </div>
        )}
      </div>

      <div className="orch-section-head">
        <span>{tr(locale, "Recent changes")}</span>
        <span className="orch-section-meta">{trf(locale, "{count} files", { count: liveChanges.length })}</span>
      </div>
      <section className="recent-changes-card">
        {liveChanges.map((change) => (
          <div className="change-row" key={change.file}>
            <FileGlyph name={change.file} />
            <span className="change-file">{change.file}</span>
            <em className="change-owner">{tr(locale, change.owner)}</em>
            <span className="change-add">{change.add}</span>
            <span className="change-del">{change.del}</span>
          </div>
        ))}
        {liveChanges.length === 0 && (
          <div className="change-row">
            <span className="change-file">{tr(locale, "No file changes reported yet")}</span>
          </div>
        )}
      </section>
    </div>
  );
}

function AddWorkerModal({
  open,
  run,
  machines,
  defaultMachineId,
  provider,
  providerProfiles,
  effort,
  permissionMode,
  onClose,
  onRequest,
  onToast,
}: {
  open: boolean;
  run: OrchestrateRun | null;
  machines: OrchestrateMachine[];
  defaultMachineId: string;
  provider: string;
  providerProfiles: AgentProviderProfile[];
  effort: string;
  permissionMode: string;
  onClose: () => void;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const [name, setName] = useState("");
  const [role, setRole] = useState("custom");
  const [agent, setAgent] = useState(() => normalizeAgentProvider(provider));
  const [machineId, setMachineId] = useState(defaultMachineId);
  const [baseRef, setBaseRef] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setAgent(normalizeAgentProvider(provider));
    setMachineId(defaultMachineId);
  }, [defaultMachineId, open, provider]);
  if (!open) return null;
  const submit = async () => {
    const text = prompt.trim();
    if (!text) {
      onToast(tr(locale, "Describe what the worker should do"));
      return;
    }
    setBusy(true);
    try {
      const selectedProfile = getAgentProviderProfile(providerProfiles, agent);
      const response = await onRequest({
        method: "orchestrateAddWorker",
        params: {
          runId: run?.id ?? null,
          prompt: text,
          name: name.trim() || null,
          role,
          provider: agent,
          model: null,
          reasoningEffort: selectedProfile.reasoningEffort || effort,
          permissionMode: selectedProfile.permissionMode || permissionMode,
          machineId,
          baseRef: baseRef.trim() || null,
        },
      });
      if (response) {
        onToast(
          trf(locale, "Started {name} in a parallel worktree", {
            name: name.trim() || tr(locale, "new worker"),
          }),
        );
        setName("");
        setPrompt("");
        setBaseRef("");
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="orch-modal-scrim" role="dialog" aria-modal="true" aria-label={tr(locale, "Add worker")} onClick={onClose}>
      <section className="orch-modal" onClick={(event) => event.stopPropagation()}>
        <header className="orch-modal-head">
          <div>
            <strong>{tr(locale, "Add worker")}</strong>
            <span>
              {trf(locale, "Starts an agent in a new parallel worktree and adds it to {target}.", {
                target: run?.title ?? tr(locale, "the fleet"),
              })}
            </span>
          </div>
          <button type="button" className="icon-button" aria-label={tr(locale, "Close")} onClick={onClose}>
            <CloseIcon size={13} />
          </button>
        </header>
        <div className="orch-modal-grid">
          <label>
            <span>{tr(locale, "Name")}</span>
            <input className="orch-input" value={name} onChange={(event) => setName(event.target.value)} placeholder={tr(locale, "Billing audit")} />
          </label>
          <label>
            <span>{tr(locale, "Role")}</span>
            <select className="orch-select" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="implement">{tr(locale, "Implementation")}</option>
              <option value="test">{tr(locale, "Tests")}</option>
              <option value="review">{tr(locale, "Review")}</option>
              <option value="custom">{tr(locale, "Custom")}</option>
            </select>
          </label>
          <label>
            <span>{tr(locale, "Agent")}</span>
            <select
              className="orch-select"
              value={agent}
              onChange={(event) => setAgent(normalizeAgentProvider(event.target.value))}
            >
              {AGENT_PROVIDER_DEFINITIONS.map((definition) => (
                <option key={definition.id} value={definition.id}>
                  {definition.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{tr(locale, "Run on")}</span>
            <select className="orch-select" value={machineId} onChange={(event) => setMachineId(event.target.value)}>
              {machines.map((machine) => (
                <option key={machine.id} value={machine.id}>
                  {tr(locale, machine.name)}
                </option>
              ))}
            </select>
          </label>
          <label className="orch-modal-wide">
            <span>{tr(locale, "Branch from")}</span>
            <input className="orch-input" value={baseRef} onChange={(event) => setBaseRef(event.target.value)} placeholder={tr(locale, "Current branch / main")} />
          </label>
          <label className="orch-modal-wide">
            <span>{tr(locale, "Task")}</span>
            <textarea
              className="orch-textarea"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={tr(locale, "Describe the worker's task and expected result…")}
              rows={4}
              autoFocus
            />
          </label>
        </div>
        <footer className="orch-modal-foot">
          <span>{tr(locale, "Each worker gets its own git worktree, branch, and agent session.")}</span>
          <div>
            <button type="button" className="small-button" onClick={onClose}>
              {tr(locale, "Cancel")}
            </button>
            <button type="button" className="small-button is-accent" disabled={busy || !prompt.trim()} onClick={() => void submit()}>
              {busy ? tr(locale, "Starting…") : tr(locale, "Add worker")}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export function OrchestrateWorkspace({
  snapshot,
  settings,
  workspace,
  selectedRunId,
  selectedWorkerId,
  selectedBotId,
  openRequest,
  provider,
  providerProfiles,
  selectedEffort,
  permissionMode,
  onRequest,
  onUpdateSettings,
  onAddProject,
  onSelectRun,
  onSelectWorker,
  onSelectBot,
  onWorkerMessage,
  onOpenWorkspace,
  onToast,
  terminalSessions,
  activeTerminalId,
  terminalData,
  onSelectTerminal,
  onTerminalInput,
  onTerminalResize,
  onCreateTerminal,
  onKillTerminal,
  terminalFontFamily,
  terminalFontSize,
  terminalCursorBlink,
  terminalCursorStyle,
  terminalScrollback,
}: OrchestrateWorkspaceProps) {
  const locale = useUiLocale();
  const layout = useMemo(() => normalizeLayout(settings.layout), [settings.layout]);
  const [selectedPaneId, setSelectedPaneId] = useState(() => layout.panes[0]?.id ?? "main");
  const [liveRatio, setLiveRatio] = useState(layout.ratio);
  const [ratioDragging, setRatioDragging] = useState(false);
  const [draggedTab, setDraggedTab] = useState<{ surface: string; paneId: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ paneId: string; zone: "center" | "right" | "bottom" } | null>(null);
  const [openTabPaneId, setOpenTabPaneId] = useState<string | null>(null);
  const [showRunMenu, setShowRunMenu] = useState(false);
  const [showMachineMenu, setShowMachineMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showCreateWorktree, setShowCreateWorktree] = useState(false);
  const [showAddWorker, setShowAddWorker] = useState(false);
  const [reviewWorktreeId, setReviewWorktreeId] = useState<string | null>(null);
  const [focusedWorktreeId, setFocusedWorktreeId] = useState<string | null>(null);
  const [focusedTopicId, setFocusedTopicId] = useState<string | null>(null);
  const clearFocusedTopic = useCallback(() => setFocusedTopicId(null), []);
  const [removeWorkerTarget, setRemoveWorkerTarget] = useState<{
    runId: string;
    workerId: string;
    label: string;
  } | null>(null);
  const [removingWorker, setRemovingWorker] = useState(false);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const addTabAnchorRef = useRef<HTMLElement | null>(null);
  const runMenuAnchorRef = useRef<HTMLElement | null>(null);
  const machineMenuAnchorRef = useRef<HTMLElement | null>(null);
  const moreAnchorRef = useRef<HTMLElement | null>(null);

  const activeRun = useMemo(
    () =>
      snapshot?.runs.find((run) => run.id === selectedRunId) ??
      snapshot?.runs.find((run) => run.id === snapshot.activeRunId) ??
      snapshot?.runs[0] ??
      null,
    [selectedRunId, snapshot],
  );
  const selectedWorker = useMemo(
    () => activeRun?.workers.find((worker) => worker.id === selectedWorkerId) ?? activeRun?.workers[0] ?? null,
    [activeRun, selectedWorkerId],
  );
  const selectedWorktree =
    snapshot?.worktrees.find(
      (worktree) =>
        worktree.runId === activeRun?.id && worktree.workerId === selectedWorker?.id,
    ) ??
    snapshot?.worktrees.find((worktree) => worktree.id === selectedWorker?.worktreeId) ??
    null;
  const selectedWorkerTopic =
    snapshot?.topics.find(
      (topic) =>
        topic.id === selectedWorker?.topicId || topic.id === selectedWorktree?.topicId,
    ) ?? null;
  const allMachines = useMemo(() => {
    const map = new Map((snapshot?.machines ?? []).map((machine) => [machine.id, machine]));
    for (const machine of settings.machines) {
      const existing = map.get(machine.id);
      map.set(
        machine.id,
        existing
          ? { ...machine, ...existing }
          : {
              ...machine,
              status: machine.status || "unknown",
              detail: machine.detail || machine.host || "Not checked yet",
            },
      );
    }
    return [...map.values()];
  }, [settings.machines, snapshot?.machines]);
  const selectedMachine =
    allMachines.find((machine) => machine.id === settings.selectedMachineId) ??
    allMachines[0] ??
    null;

  useEffect(() => {
    if (!ratioDragging) setLiveRatio(layout.ratio);
  }, [layout.ratio, ratioDragging]);

  useEffect(() => {
    if (!layout.panes.some((pane) => pane.id === selectedPaneId)) {
      setSelectedPaneId(layout.panes[0]?.id ?? "main");
    }
  }, [layout, selectedPaneId]);

  const commitLayout = useCallback(
    (next: OrchestratePaneLayout) => {
      onUpdateSettings({ ...settings, layout: normalizeLayout(next) });
    },
    [onUpdateSettings, settings],
  );

  const setPaneTab = useCallback(
    (paneId: string, surface: string) => {
      if (!SURFACE_IDS.has(surface)) return;
      commitLayout(withSurfaceOnPane(layout, paneId, surface));
      setSelectedPaneId(paneId);
      setOpenTabPaneId(null);
    },
    [commitLayout, layout],
  );

  const openSurface = useCallback(
    (surface: string, targetId?: string) => {
      const paneId = layout.panes.some((pane) => pane.id === selectedPaneId)
        ? selectedPaneId
        : layout.panes[0]?.id ?? "main";
      if (surface === "fleet" && targetId === "add-worker") setShowAddWorker(true);
      if (surface === "chat" && targetId) {
        const separator = targetId.indexOf(":");
        if (separator > 0) {
          onSelectWorker(targetId.slice(0, separator), targetId.slice(separator + 1));
        } else if (activeRun) {
          onSelectWorker(activeRun.id, targetId);
        }
      }
      if (surface === "topics") setFocusedTopicId(targetId ?? null);
      if (surface === "review" && targetId) setReviewWorktreeId(targetId);
      if (surface === "worktrees") setFocusedWorktreeId(targetId ?? null);
      if (surface !== "fleet" || targetId !== "add-worker") {
        commitLayout(withSurfaceOnPane(layout, paneId, surface));
        setSelectedPaneId(paneId);
      }
    },
    [activeRun, commitLayout, layout, onSelectWorker, selectedPaneId],
  );

  useEffect(() => {
    if (!openRequest) return;
    const paneId = layout.panes.some((pane) => pane.id === selectedPaneId)
      ? selectedPaneId
      : layout.panes[0]?.id ?? "main";
    let nextSettings: OrchestrateSettings | null = null;
    let targetSurface = openRequest.surface;
    if (openRequest.surface === "bots") {
      if (openRequest.targetId === "new") {
        const bot = createBot(settings.bots, locale);
        nextSettings = { ...(nextSettings ?? settings), bots: [...settings.bots, bot] };
        onSelectBot(bot.id);
      } else if (openRequest.targetId) {
        onSelectBot(openRequest.targetId);
      }
    }
    if (openRequest.surface === "chat" && openRequest.targetId) {
      const separator = openRequest.targetId.indexOf(":");
      if (separator > 0) {
        onSelectWorker(
          openRequest.targetId.slice(0, separator),
          openRequest.targetId.slice(separator + 1),
        );
      } else if (activeRun) {
        onSelectWorker(activeRun.id, openRequest.targetId);
      }
    }
    if (openRequest.surface === "topics" && openRequest.targetId) {
      setFocusedTopicId(openRequest.targetId);
    }
    if (openRequest.surface === "review" && openRequest.targetId) {
      setReviewWorktreeId(openRequest.targetId);
    }
    if (openRequest.surface === "worktrees" && openRequest.targetId) {
      setFocusedWorktreeId(openRequest.targetId);
    }
    if (openRequest.surface === "fleet" && openRequest.targetId === "add-worker") {
      setShowAddWorker(true);
    } else if (SURFACE_IDS.has(targetSurface)) {
      const nextLayout = withSurfaceOnPane(
        normalizeLayout(nextSettings?.layout ?? settings.layout),
        paneId,
        targetSurface,
      );
      nextSettings = { ...(nextSettings ?? settings), layout: nextLayout };
      setSelectedPaneId(paneId);
    }
    if (nextSettings) onUpdateSettings(nextSettings);
  }, [openRequest?.nonce]);

  const splitTo = (mode: string) => {
    commitLayout({ ...layout, mode, panes: layout.panes });
  };

  const startRatioDrag = (axis: "columns" | "rows") => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const rect = splitRef.current?.getBoundingClientRect();
    if (!rect) return;
    setRatioDragging(true);
    let latest = layout.ratio;
    const onMove = (move: PointerEvent) => {
      latest =
        axis === "columns"
          ? Math.min(0.75, Math.max(0.25, (move.clientX - rect.left) / rect.width))
          : Math.min(0.75, Math.max(0.25, (move.clientY - rect.top) / rect.height));
      setLiveRatio(latest);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setRatioDragging(false);
      commitLayout({ ...layout, ratio: latest });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  };

  const handleDragStart = (paneId: string, surface: string, event: DragEvent<HTMLDivElement>) => {
    setDraggedTab({ paneId, surface });
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", surface);
  };

  const handleDrop = (targetPaneId: string) => {
    if (!draggedTab) return;
    const { surface, paneId: sourceId } = draggedTab;
    const zone = dropTarget?.paneId === targetPaneId ? dropTarget.zone : "center";
    if (layout.mode === "single" && (zone === "right" || zone === "bottom")) {
      const source = layout.panes[0];
      const sourceTabs = source.tabs.length > 1 ? source.tabs.filter((tab) => tab !== surface) : source.tabs;
      const nextSource: OrchestratePaneState = {
        ...source,
        tabs: sourceTabs,
        activeTab: source.activeTab === surface ? sourceTabs[0] : source.activeTab,
      };
      const newPane: OrchestratePaneState = {
        id: `pane-${Date.now().toString(36)}`,
        tabs: [surface],
        activeTab: surface,
      };
      const next = normalizeLayout({
        ...layout,
        mode: zone === "right" ? "columns" : "rows",
        ratio: 0.5,
        panes: [nextSource, newPane],
      });
      commitLayout(next);
      setSelectedPaneId(newPane.id);
    } else if (sourceId === targetPaneId) {
      setPaneTab(targetPaneId, surface);
    } else {
      const nextPanes = layout.panes.map((pane) => {
        if (pane.id === targetPaneId) {
          return {
            ...pane,
            tabs: pane.tabs.includes(surface) ? pane.tabs : [...pane.tabs, surface],
            activeTab: surface,
          };
        }
        if (pane.id === sourceId && pane.tabs.length > 1) {
          const tabs = pane.tabs.filter((tab) => tab !== surface);
          return {
            ...pane,
            tabs,
            activeTab: pane.activeTab === surface ? tabs[0] : pane.activeTab,
          };
        }
        return pane;
      });
      commitLayout({ ...layout, panes: nextPanes });
      setSelectedPaneId(targetPaneId);
    }
    setDraggedTab(null);
    setDropTarget(null);
  };

  const updateBots = (bots: BotProfile[]) => onUpdateSettings({ ...settings, bots });
  const continueWorkerInTerminal = async (runId: string, workerId: string) => {
    const run = snapshot?.runs.find((item) => item.id === runId);
    const worker = run?.workers.find((item) => item.id === workerId);
    const sessionToken = worker?.sessionId?.trim() ?? "";
    const cwd = worker?.worktreePath?.trim() ?? "";
    if (
      !run ||
      !worker ||
      !cwd ||
      !sessionToken ||
      ["running", "queued", "needs_you"].includes(worker.status)
    ) {
      onToast(tr(locale, "Stop the active worker before continuing its conversation in the terminal."));
      return;
    }
    if (!/^[A-Za-z0-9._:-]+$/.test(sessionToken)) {
      onToast(tr(locale, "This conversation id cannot be resumed safely from the terminal."));
      return;
    }
    const terminalId = await onCreateTerminal(cwd);
    if (!terminalId) return;
    const provider = normalizeAgentProvider(worker.provider);
    if (provider !== "codex" && provider !== "claude") {
      openSurface("terminal");
      onToast(
        trf(locale, "Opened terminal in {worker}'s worktree. Continue with {provider}.", {
          worker: worker.id,
          provider: agentProviderLabel(provider),
        }),
      );
      return;
    }
    const command =
      provider === "claude"
        ? `claude --resume ${sessionToken}`
        : `codex resume ${sessionToken}`;
    const response = await onRequest({
      method: "terminalWrite",
      params: { sessionId: terminalId, data: `${command}\r` },
    });
    if (response) {
      openSurface("terminal");
      onToast(
        trf(locale, "Resumed {worker}'s conversation with {command}", {
          worker: worker.id,
          command: provider === "claude" ? "Claude Code" : "Codex CLI",
        }),
      );
    }
  };
  const selectMachine = (machineId: string) => {
    onUpdateSettings({ ...settings, selectedMachineId: machineId });
    setShowMachineMenu(false);
    const host = allMachines.find((machine) => machine.id === machineId)?.name;
    onToast(
      trf(locale, "New worktrees will run on {host}", {
        host: host ? tr(locale, host) : tr(locale, "the selected host"),
      }),
    );
  };

  const renderSurface = (surface: string) => {
    switch (surface) {
      case "fleet":
        return (
          <OrchestrateFleet
            run={activeRun}
            snapshot={snapshot}
            selectedWorkerId={selectedWorker?.id ?? null}
            onSelectWorker={onSelectWorker}
            onOpenSurface={openSurface}
            onRequest={onRequest}
          />
        );
      case "topics":
        return (
          <OrchestrateTopics
            snapshot={snapshot}
            workspace={workspace}
            projectRoot={workspace?.root ?? settings.selectedProjectRoot ?? ""}
            provider={provider}
            providerProfiles={providerProfiles}
            selectedEffort={selectedEffort}
            permissionMode={permissionMode}
            focusedTopicId={focusedTopicId}
            onFocusedTopicHandled={clearFocusedTopic}
            onRequest={onRequest}
            onOpenSurface={openSurface}
            onCreateTerminal={onCreateTerminal}
            onContinueInTerminal={continueWorkerInTerminal}
            onToast={onToast}
          />
        );
      case "bots":
        return (
          <OrchestrateBots
            bots={settings.bots}
            selectedBotId={selectedBotId}
            botItems={snapshot?.botItems ?? []}
            runs={snapshot?.runs ?? []}
            topics={snapshot?.topics ?? []}
            machines={allMachines}
            workspace={workspace}
            selectedMachineId={settings.selectedMachineId}
            providerProfiles={providerProfiles}
            onSelectBot={onSelectBot}
            onUpdateBots={updateBots}
            onSelectMachine={selectMachine}
            onRequest={onRequest}
            onSelectRun={onSelectRun}
            onOpenSurface={openSurface}
            onToast={onToast}
          />
        );
      case "worktrees":
        return (
          <OrchestrateWorktrees
            snapshot={snapshot}
            workspace={workspace}
            projectRoots={settings.projectRoots}
            selectedProjectRoot={settings.selectedProjectRoot}
            machineId={settings.selectedMachineId}
            focusedWorktreeId={focusedWorktreeId}
            onSelectProject={(root) =>
              onUpdateSettings({ ...settings, selectedProjectRoot: root })
            }
            onAddProject={onAddProject}
            onSelectMachine={selectMachine}
            onRequest={onRequest}
            onOpenWorkspace={onOpenWorkspace}
            onOpenSurface={openSurface}
            onCreateTerminal={onCreateTerminal}
            onContinueInTerminal={continueWorkerInTerminal}
            onToast={onToast}
          />
        );
      case "review":
        return (
          <OrchestrateReview
            snapshot={snapshot}
            initialWorktreeId={reviewWorktreeId}
            onRequest={onRequest}
            onOpenWorkspace={onOpenWorkspace}
            onOpenSurface={openSurface}
            onToast={onToast}
          />
        );
      case "design":
        return (
          <OrchestrateDesign
            runs={snapshot?.runs ?? []}
            selectedRunId={activeRun?.id ?? null}
            selectedWorkerId={selectedWorker?.id ?? null}
            topicTitle={selectedWorkerTopic?.title ?? null}
            onOpenTopic={() => {
              if (selectedWorkerTopic) openSurface("topics", selectedWorkerTopic.id);
            }}
            onRequest={onRequest}
            onWorkerMessage={onWorkerMessage}
            onSelectWorker={onSelectWorker}
            onToast={onToast}
          />
        );
      case "machines":
        return (
          <OrchestrateMachines
            snapshot={snapshot}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onRequest={onRequest}
            onToast={onToast}
          />
        );
      case "chat":
        return (
          <OrchestrateWorkerChat
            run={activeRun}
            worker={selectedWorker}
            worktree={selectedWorktree}
            topic={selectedWorkerTopic}
            onOpenTopic={() => {
              if (selectedWorkerTopic) openSurface("topics", selectedWorkerTopic.id);
            }}
            onWorkerMessage={onWorkerMessage}
            onStop={(runId, workerId) =>
              void onRequest({ method: "orchestrateWorkerStop", params: { runId, workerId } })
            }
            onRetry={(runId, workerId) =>
              void onRequest({ method: "orchestrateWorkerRetry", params: { runId, workerId } })
            }
            onRemoveWorker={(runId, workerId) => {
              const run = snapshot?.runs.find((item) => item.id === runId);
              const worker = run?.workers.find((item) => item.id === workerId);
              setRemoveWorkerTarget({
                runId,
                workerId,
                label: worker ? `${worker.id} · ${worker.name}` : workerId,
              });
            }}
            onRespondApproval={(requestId, decision, answer) =>
              void onRequest({
                method: "orchestrateRespondApproval",
                params: { requestId, decision, answer: answer ?? null },
              })
            }
            onOpenWorktree={() => {
              if (selectedWorktree) openSurface("worktrees", selectedWorktree.id);
              else onToast(tr(locale, "This worker has no isolated worktree."));
            }}
            onShowDiff={() => openSurface("review", selectedWorktree?.id)}
            onApplyChange={() => openSurface("review", selectedWorktree?.id)}
            onContinueInTerminal={continueWorkerInTerminal}
          />
        );
      case "terminal":
        return (
          <OrchestrateTerminalPane
            terminalSessions={terminalSessions}
            activeTerminalId={activeTerminalId}
            terminalData={terminalData}
            worktrees={snapshot?.worktrees ?? []}
            workspaceRoot={workspace?.root ?? null}
            onSelectTerminal={onSelectTerminal}
            onTerminalInput={onTerminalInput}
            onTerminalResize={onTerminalResize}
            onCreateTerminal={onCreateTerminal}
            onKillTerminal={onKillTerminal}
            terminalFontFamily={terminalFontFamily}
            terminalFontSize={terminalFontSize}
            terminalCursorBlink={terminalCursorBlink}
            terminalCursorStyle={terminalCursorStyle}
            terminalScrollback={terminalScrollback}
          />
        );
      default:
        return null;
    }
  };

  const gridStyle: CSSProperties = {};
  if (layout.mode === "columns" || layout.mode === "quad") {
    gridStyle.gridTemplateColumns = `minmax(0, ${liveRatio}fr) 6px minmax(0, ${1 - liveRatio}fr)`;
  } else {
    gridStyle.gridTemplateColumns = "minmax(0, 1fr)";
  }
  if (layout.mode === "rows" || layout.mode === "quad") {
    gridStyle.gridTemplateRows = `minmax(0, ${liveRatio}fr) 6px minmax(0, ${1 - liveRatio}fr)`;
  } else {
    gridStyle.gridTemplateRows = "minmax(0, 1fr)";
  }
  const panePositions: Array<{ column: string; row: string }> =
    layout.mode === "quad"
      ? [
          { column: "1", row: "1" },
          { column: "3", row: "1" },
          { column: "1", row: "3" },
          { column: "3", row: "3" },
        ]
      : layout.mode === "columns"
        ? [
            { column: "1", row: "1" },
            { column: "3", row: "1" },
          ]
        : layout.mode === "rows"
          ? [
              { column: "1", row: "1" },
              { column: "1", row: "3" },
            ]
          : [{ column: "1", row: "1" }];

  return (
    <div className="view-scroll orchestrate-view" aria-label={tr(locale, "Orchestration workspace")}>
      <div className="orch-toolbar">
        <div className="orch-toolbar-run">
          <button
            type="button"
            className="orch-toolbar-title"
            ref={(node) => { runMenuAnchorRef.current = node; }}
            onClick={() => setShowRunMenu((open) => !open)}
            title={tr(locale, "Switch orchestration run")}
          >
            <span>
              <small>{tr(locale, "Orchestrate")}</small>
              <strong>{activeRun?.title ?? tr(locale, "No active run")}</strong>
            </span>
            <ChevronIcon size={10} down />
          </button>
          <FloatingPopover
            open={showRunMenu}
            anchorRef={runMenuAnchorRef}
            onDismiss={() => setShowRunMenu(false)}
            placement="bottom-start"
            className="orch-menu"
            role="menu"
            ariaLabel={tr(locale, "Orchestration runs")}
          >
            {(snapshot?.runs ?? []).map((run) => (
              <button
                type="button"
                key={run.id}
                className={run.id === activeRun?.id ? "is-active" : ""}
                onClick={() => {
                  onSelectRun(run.id);
                  setShowRunMenu(false);
                }}
              >
                <span>
                  <strong>{run.title}</strong>
                  <em>
                    {tr(locale, run.status)} · {trf(locale, "{count} workers", { count: run.workers.length })}
                  </em>
                </span>
                {run.id === activeRun?.id && <CheckIcon size={12} />}
              </button>
            ))}
          </FloatingPopover>
        </div>

        <div className="orch-toolbar-actions">
          <button
            type="button"
            className="orch-toolbar-button"
            ref={(node) => { machineMenuAnchorRef.current = node; }}
            onClick={() => setShowMachineMenu((open) => !open)}
            title={tr(locale, "Choose where new worktrees run")}
          >
            <span className={`machine-dot status-${selectedMachine?.status ?? "unknown"}`} />
            <span>{selectedMachine?.name ? tr(locale, selectedMachine.name) : tr(locale, "This computer")}</span>
            <ChevronIcon size={9} down />
          </button>
          <FloatingPopover
            open={showMachineMenu}
            anchorRef={machineMenuAnchorRef}
            onDismiss={() => setShowMachineMenu(false)}
            placement="bottom-end"
            className="orch-menu"
            role="menu"
            ariaLabel={tr(locale, "Run on")}
          >
            {allMachines.map((machine) => (
              <button
                type="button"
                key={machine.id}
                className={machine.id === settings.selectedMachineId ? "is-active" : ""}
                onClick={() => selectMachine(machine.id)}
              >
                <span>
                  <strong>{tr(locale, machine.name)}</strong>
                  <em>{tr(locale, machine.detail)}</em>
                </span>
                <span className={`machine-dot status-${machine.status}`} />
              </button>
            ))}
            <div className="orch-menu-sep" />
            <button
              type="button"
              onClick={() => {
                setShowMachineMenu(false);
                openSurface("machines");
              }}
            >
              <span>
                <strong>{tr(locale, "Manage hosts…")}</strong>
                <em>{tr(locale, "SSH targets, cloud VMs, connections")}</em>
              </span>
            </button>
          </FloatingPopover>

          <button type="button" className="orch-toolbar-button" onClick={() => setShowCreateWorktree(true)}>
            <PlusIcon size={11} />
            {tr(locale, "New worktree")}
          </button>
          <div className="orch-split-actions" role="group" aria-label={tr(locale, "Split panes")}>
            <button
              type="button"
              className={`orch-mini-button ${layout.mode === "columns" ? "is-active" : ""}`}
              data-split-action="right"
              aria-label={tr(locale, "Split right")}
              title={tr(locale, "Split pane right")}
              onClick={() => splitTo("columns")}
            >
              <span className="split-glyph is-columns" />
            </button>
            <button
              type="button"
              className={`orch-mini-button ${layout.mode === "rows" ? "is-active" : ""}`}
              data-split-action="down"
              aria-label={tr(locale, "Split down")}
              title={tr(locale, "Split pane down")}
              onClick={() => splitTo("rows")}
            >
              <span className="split-glyph is-rows" />
            </button>
            <button
              type="button"
              className={`orch-mini-button ${layout.mode === "quad" ? "is-active" : ""}`}
              data-split-action="quad"
              aria-label={tr(locale, "Split into four")}
              title={tr(locale, "Four panes")}
              onClick={() => splitTo("quad")}
            >
              <span className="split-glyph is-quad" />
            </button>
            {layout.mode !== "single" && (
              <button
                type="button"
                className="orch-mini-button"
                data-split-action="reset"
                aria-label={tr(locale, "Reset split")}
                title={tr(locale, "Back to one pane")}
                onClick={() => splitTo("single")}
              >
                <LayoutIcon size={12} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="square-icon-button"
            ref={(node) => { moreAnchorRef.current = node; }}
            aria-label={tr(locale, "More orchestration actions")}
            onClick={() => setShowMoreMenu((open) => !open)}
          >
            <MoreIcon size={12} />
          </button>
          <FloatingPopover
            open={showMoreMenu}
            anchorRef={moreAnchorRef}
            onDismiss={() => setShowMoreMenu(false)}
            placement="bottom-end"
            className="orch-menu"
            role="menu"
            ariaLabel={tr(locale, "Orchestration actions")}
          >
            <button type="button" onClick={() => { setShowMoreMenu(false); setShowCreateWorktree(true); }}>
              <span><strong>{tr(locale, "New worktree")}</strong><em>{tr(locale, "Isolated checkout on any machine")}</em></span>
            </button>
            <button type="button" onClick={() => { setShowMoreMenu(false); setShowAddWorker(true); }}>
              <span><strong>{tr(locale, "Add worker")}</strong><em>{tr(locale, "Start another agent in parallel")}</em></span>
            </button>
            <button type="button" onClick={() => { setShowMoreMenu(false); openSurface("review"); }}>
              <span><strong>{tr(locale, "Open Review")}</strong><em>{tr(locale, "Annotate the AI diff line by line")}</em></span>
            </button>
            <button type="button" onClick={() => { setShowMoreMenu(false); openSurface("design"); }}>
              <span><strong>{tr(locale, "Open Design Mode")}</strong><em>{tr(locale, "Pick elements and send DOM to an agent")}</em></span>
            </button>
            <div className="orch-menu-sep" />
            <button type="button" onClick={() => { setShowMoreMenu(false); splitTo("single"); }}>
              <span><strong>{tr(locale, "Reset split")}</strong><em>{tr(locale, "Back to one pane")}</em></span>
            </button>
          </FloatingPopover>
        </div>
      </div>

      <div
        ref={splitRef}
        className={`orch-split-grid mode-${layout.mode} ${ratioDragging ? "is-resizing" : ""}`}
        style={gridStyle}
      >
        {layout.panes.map((pane, index) => {
          const position = panePositions[index] ?? { column: "1", row: "1" };
          const isActivePane = pane.id === selectedPaneId;
          const drop = dropTarget?.paneId === pane.id ? dropTarget.zone : null;
          return (
            <section
              key={pane.id}
              className={`orch-pane ${isActivePane ? "is-active" : ""} ${drop ? `is-drop-${drop}` : ""}`}
              style={{ gridColumn: position.column, gridRow: position.row }}
              onClick={() => setSelectedPaneId(pane.id)}
              onDragOver={(event) => {
                if (!draggedTab) return;
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                const rx = (event.clientX - rect.left) / Math.max(1, rect.width);
                const ry = (event.clientY - rect.top) / Math.max(1, rect.height);
                const zone: "center" | "right" | "bottom" =
                  layout.mode === "single"
                    ? rx > 0.72
                      ? "right"
                      : ry > 0.72
                        ? "bottom"
                        : "center"
                    : "center";
                setDropTarget({ paneId: pane.id, zone });
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDropTarget((current) => (current?.paneId === pane.id ? null : current));
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                handleDrop(pane.id);
              }}
            >
              <div className="orch-pane-tabs" role="tablist" aria-label={`${surfaceLabel(pane.activeTab, locale)} ${tr(locale, "pane")}`}>
                {pane.tabs.map((tab) => (
                  <div
                    key={tab}
                    role="tab"
                    tabIndex={0}
                    draggable
                    aria-selected={pane.activeTab === tab}
                    className={`orch-tab ${pane.activeTab === tab ? "is-active" : ""}`}
                    data-surface={tab}
                    title={`${surfaceLabel(tab, locale)} · ${tr(locale, "drag to move or split")}`}
                    onDragStart={(event) => handleDragStart(pane.id, tab, event)}
                    onDragEnd={() => {
                      setDraggedTab(null);
                      setDropTarget(null);
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      setPaneTab(pane.id, tab);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setPaneTab(pane.id, tab);
                      }
                    }}
                  >
                    {renderSurfaceIcon(tab, 12)}
                    <span>{surfaceLabel(tab, locale)}</span>
                    {pane.tabs.length > 1 && (
                      <button
                        type="button"
                        className="orch-tab-close"
                        aria-label={`${tr(locale, "Close")} ${surfaceLabel(tab, locale)}`}
                        onMouseDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          const tabs = pane.tabs.filter((item) => item !== tab);
                          commitLayout({
                            ...layout,
                            panes: layout.panes.map((item) =>
                              item.id === pane.id
                                ? {
                                    ...item,
                                    tabs,
                                    activeTab: item.activeTab === tab ? tabs[0] : item.activeTab,
                                  }
                                : item,
                            ),
                          });
                        }}
                      >
                        <CloseIcon size={9} />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  className="orch-tab-add"
                  aria-label={tr(locale, "Add tab to pane")}
                  title={tr(locale, "Add tab")}
                  ref={(node) => {
                    if (openTabPaneId === pane.id) addTabAnchorRef.current = node;
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    addTabAnchorRef.current = event.currentTarget;
                    setOpenTabPaneId(openTabPaneId === pane.id ? null : pane.id);
                  }}
                >
                  <PlusIcon size={11} />
                </button>
                <span className="orch-pane-spacer" />
                {layout.panes.length > 1 && (
                  <span className="orch-pane-index">{trf(locale, "Pane {n}", { n: index + 1 })}</span>
                )}
              </div>
              <div className="orch-pane-body">{renderSurface(pane.activeTab)}</div>
            </section>
          );
        })}

        {(layout.mode === "columns" || layout.mode === "quad") && (
          <div
            className={`orch-split-handle is-columns ${ratioDragging ? "is-dragging" : ""}`}
            style={{
              gridColumn: "2",
              gridRow: layout.mode === "quad" ? "1 / span 3" : "1",
            }}
            role="separator"
            aria-orientation="vertical"
            aria-label={tr(locale, "Resize split panes")}
            onPointerDown={startRatioDrag("columns")}
          />
        )}
        {(layout.mode === "rows" || layout.mode === "quad") && (
          <div
            className={`orch-split-handle is-rows ${ratioDragging ? "is-dragging" : ""}`}
            style={{
              gridColumn: layout.mode === "quad" ? "1 / span 3" : "1",
              gridRow: "2",
            }}
            role="separator"
            aria-orientation="horizontal"
            aria-label={tr(locale, "Resize split panes")}
            onPointerDown={startRatioDrag("rows")}
          />
        )}
      </div>

      <FloatingPopover
        open={Boolean(openTabPaneId)}
        anchorRef={addTabAnchorRef}
        onDismiss={() => setOpenTabPaneId(null)}
        placement="bottom-start"
        className="orch-menu orch-tab-menu"
        role="menu"
        ariaLabel={tr(locale, "Add tab")}
      >
        {SURFACES.map((surface) => (
          <button
            type="button"
            key={surface.id}
            onClick={() => {
              if (openTabPaneId) setPaneTab(openTabPaneId, surface.id);
            }}
          >
            <span>
              <strong>{tr(locale, surface.label)}</strong>
              <em>
                {surface.id === "fleet" && tr(locale, "Plan, workers, activity")}
                {surface.id === "topics" && tr(locale, "Topic tree, persistent threads, shared memory")}
                {surface.id === "bots" && tr(locale, "Persistent bots, memory, inbox")}
                {surface.id === "worktrees" && tr(locale, "Parallel git worktrees")}
                {surface.id === "review" && tr(locale, "Inline diff comments")}
                {surface.id === "design" && tr(locale, "Click elements in a browser")}
                {surface.id === "machines" && tr(locale, "Local, SSH and cloud hosts")}
                {surface.id === "chat" && tr(locale, "Worker transcript and approvals")}
                {surface.id === "terminal" && tr(locale, "Real PTY inside a worktree")}
              </em>
            </span>
            {renderSurfaceIcon(surface.id, 13)}
          </button>
        ))}
      </FloatingPopover>

      <WorktreeCreateModal
        open={showCreateWorktree}
        snapshot={snapshot}
        workspace={workspace}
        projectRoots={settings.projectRoots}
        selectedProjectRoot={workspace?.root ?? settings.selectedProjectRoot}
        onSelectProject={(root) =>
          onUpdateSettings({ ...settings, selectedProjectRoot: root })
        }
        onAddProject={onAddProject}
        selectedMachineId={settings.selectedMachineId}
        onClose={() => setShowCreateWorktree(false)}
        onRequest={onRequest}
        onToast={onToast}
      />
      <AddWorkerModal
        open={showAddWorker}
        run={activeRun}
        machines={allMachines}
        defaultMachineId={settings.selectedMachineId}
        provider={provider}
        providerProfiles={providerProfiles}
        effort={selectedEffort}
        permissionMode={permissionMode}
        onClose={() => setShowAddWorker(false)}
        onRequest={onRequest}
        onToast={onToast}
      />

      {removeWorkerTarget && (
        <div
          className="orch-modal-scrim"
          role="dialog"
          aria-modal="true"
          aria-label={tr(locale, "Remove worker")}
          onClick={() => {
            if (!removingWorker) setRemoveWorkerTarget(null);
          }}
        >
          <section className="orch-modal orch-modal-small" onClick={(event) => event.stopPropagation()}>
            <header className="orch-modal-head">
              <div>
                <strong>{tr(locale, "Remove worker")}</strong>
                <span>{removeWorkerTarget.label}</span>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={tr(locale, "Close")}
                disabled={removingWorker}
                onClick={() => setRemoveWorkerTarget(null)}
              >
                <CloseIcon size={13} />
              </button>
            </header>
            <div className="orch-modal-stack">
              <p className="orch-remove-warning">
                {trf(locale, "Remove {name} from this run? Any running work is stopped, its worker card disappears, and its plan step returns to the Lead.", {
                  name: removeWorkerTarget.label,
                })}
              </p>
              <div className="detail-empty-card">
                {tr(locale, "The worktree and all files remain available in Worktrees. Remove that worktree separately when you no longer need it.")}
              </div>
            </div>
            <footer className="orch-modal-foot">
              <span>{tr(locale, "Worktree files are not deleted.")}</span>
              <div>
                <button
                  type="button"
                  className="small-button"
                  disabled={removingWorker}
                  onClick={() => setRemoveWorkerTarget(null)}
                >
                  {tr(locale, "Cancel")}
                </button>
                <button
                  type="button"
                  className="small-button is-danger"
                  disabled={removingWorker}
                  onClick={() => {
                    const target = removeWorkerTarget;
                    if (!target || removingWorker) return;
                    setRemovingWorker(true);
                    void onRequest({
                      method: "orchestrateRemoveWorker",
                      params: { runId: target.runId, workerId: target.workerId },
                    })
                      .then((response) => {
                        if (response?.kind !== "orchestrate") return;
                        const run = response.data.runs.find((item) => item.id === target.runId);
                        onSelectWorker(target.runId, run?.workers[0]?.id ?? null);
                        setRemoveWorkerTarget(null);
                        onToast(trf(locale, "Removed {name}", { name: target.label }));
                      })
                      .finally(() => setRemovingWorker(false));
                  }}
                >
                  <TrashIcon size={11} />
                  {removingWorker ? tr(locale, "Removing…") : tr(locale, "Remove worker")}
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
