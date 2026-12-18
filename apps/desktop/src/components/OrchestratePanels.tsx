import { useEffect, useMemo, useState } from "react";
import type {
  CoreRequest,
  CoreResponse,
  OrchestrateMachine,
  OrchestrateRun,
  OrchestrateSettings,
  OrchestrateSnapshot,
  OrchestrateTopic,
  OrchestrateWorker,
  OrchestrateWorktree,
  TerminalSessionInfo,
} from "../core/types";
import { resolveAgentChatStyle } from "../agentStyle";
import { agentProviderLabel, normalizeAgentProvider } from "../agentProviders";
import { ClaudeTimeline } from "./ClaudeTimeline";
import { CodexTimeline } from "./CodexTimeline";
import { TerminalView } from "./TerminalView";
import {
  CheckIcon,
  CloseIcon,
  FolderTreeIcon,
  GlobeIcon,
  PlayIcon,
  PlusIcon,
  SendUpIcon,
  StopIcon,
  TerminalIcon,
  TrashIcon,
} from "./Icons";
import { tr, trf, useUiLocale } from "../i18n";

/* --------------------------------------------------------------- Run Anywhere */

const EMPTY_MACHINE: OrchestrateMachine = {
  id: "",
  name: "",
  kind: "ssh",
  host: "",
  user: "",
  port: 22,
  remoteRoot: "",
  worktreeRoot: "",
  status: "unknown",
  detail: "Not checked yet",
  lastCheckedAt: 0,
};

export function OrchestrateMachines({
  snapshot,
  settings,
  onUpdateSettings,
  onRequest,
  onToast,
}: {
  snapshot: OrchestrateSnapshot | null;
  settings: OrchestrateSettings;
  onUpdateSettings: (next: OrchestrateSettings) => void;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const machines = useMemo(() => {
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
  const [draft, setDraft] = useState<OrchestrateMachine>({ ...EMPTY_MACHINE });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);

  const saveHost = () => {
    if (!draft.name.trim() || !draft.host.trim()) {
      onToast(tr(locale, "Name and host are required"));
      return;
    }
    const id = editingId || `host-${Date.now().toString(36)}`;
    const next: OrchestrateMachine = {
      ...draft,
      id,
      name: draft.name.trim(),
      kind: draft.kind === "cloud" ? "cloud" : "ssh",
      host: draft.host.trim(),
      user: draft.user.trim(),
      port: Math.max(1, Math.min(65535, Number(draft.port) || 22)),
      remoteRoot: draft.remoteRoot.trim(),
      worktreeRoot: draft.worktreeRoot.trim(),
      status: "unknown",
      detail: `${draft.user.trim() ? `${draft.user.trim()}@` : ""}${draft.host.trim()}`,
    };
    const nextMachines = editingId
      ? settings.machines.map((machine) => (machine.id === editingId ? next : machine))
      : [...settings.machines, next];
    onUpdateSettings({ ...settings, machines: nextMachines });
    setDraft({ ...EMPTY_MACHINE });
    setEditingId(null);
    onToast(editingId ? tr(locale, "Updated host") : tr(locale, "Added host"));
  };

  const check = async (machine: OrchestrateMachine) => {
    setCheckingId(machine.id);
    try {
      const response = await onRequest({
        method: "orchestrateMachineCheck",
        params: { machineId: machine.id },
      });
      if (response?.kind === "orchestrate") {
        const updated = response.data.machines.find((item) => item.id === machine.id);
        onToast(
          updated?.status === "online"
            ? trf(locale, "{name} is ready", { name: tr(locale, machine.name) })
            : updated?.detail
              ? tr(locale, updated.detail)
              : trf(locale, "{name} is offline", { name: tr(locale, machine.name) }),
        );
      }
    } finally {
      setCheckingId(null);
    }
  };

  return (
    <div className="machines-workspace">
      <div className="machines-head">
        <div>
          <strong>{tr(locale, "Run Anywhere")}</strong>
          <span>
            {tr(locale, "Keep the editor and UI here, while worktrees and agents run on this computer, an SSH host, or a cloud VM profile you control.")}
          </span>
        </div>
        <span className="machines-default-chip">
          {trf(locale, "New worktrees run on {host}", {
            host: tr(
              locale,
              machines.find((machine) => machine.id === settings.selectedMachineId)?.name ?? "This computer",
            ),
          })}
        </span>
      </div>

      <div className="machines-grid">
        {machines.map((machine) => (
          <article key={machine.id} className={`machine-card status-${machine.status}`}>
            <div className="machine-card-head">
              <span className="machine-icon">
                {machine.kind === "local" ? <TerminalIcon size={15} /> : <GlobeIcon size={15} />}
              </span>
              <div>
                <strong>{tr(locale, machine.name)}</strong>
                <span>
                  {machine.kind === "local"
                    ? tr(locale, "Local desktop")
                    : machine.kind === "cloud"
                      ? tr(locale, "Cloud VM · SSH")
                      : tr(locale, "SSH target")}
                </span>
              </div>
              <span className={`machine-state is-${machine.status}`}>{tr(locale, machine.status)}</span>
            </div>
            <div className="machine-detail">{tr(locale, machine.detail)}</div>
            {machine.kind !== "local" && (
              <div className="machine-roots">
                <code>{machine.remoteRoot || tr(locale, "No repository path set")}</code>
                <code>{machine.worktreeRoot || tr(locale, "Sibling -worktrees directory")}</code>
              </div>
            )}
            <div className="machine-card-actions">
              <button
                type="button"
                className={`small-button ${settings.selectedMachineId === machine.id ? "is-accent" : ""}`}
                onClick={() => {
                  onUpdateSettings({ ...settings, selectedMachineId: machine.id });
                  onToast(trf(locale, "New worktrees will run on {host}", { host: tr(locale, machine.name) }));
                }}
              >
                <CheckIcon size={11} />
                {settings.selectedMachineId === machine.id
                  ? tr(locale, "Selected")
                  : tr(locale, "Run here")}
              </button>
              <button
                type="button"
                className="small-button"
                disabled={checkingId === machine.id}
                onClick={() => void check(machine)}
              >
                {checkingId === machine.id ? tr(locale, "Checking…") : tr(locale, "Test connection")}
              </button>
              {machine.kind !== "local" && (
                <>
                  <button
                    type="button"
                    className="small-button"
                    onClick={() => {
                      setEditingId(machine.id);
                      setDraft({ ...machine });
                    }}
                  >
                    {tr(locale, "Edit")}
                  </button>
                  <button
                    type="button"
                    className="small-button is-danger"
                    onClick={() => {
                      const nextMachines = settings.machines.filter((item) => item.id !== machine.id);
                      onUpdateSettings({
                        ...settings,
                        machines: nextMachines,
                        selectedMachineId:
                          settings.selectedMachineId === machine.id ? "local" : settings.selectedMachineId,
                      });
                      onToast(trf(locale, "Removed {name}", { name: tr(locale, machine.name) }));
                    }}
                  >
                    <TrashIcon size={11} />
                    {tr(locale, "Remove")}
                  </button>
                </>
              )}
            </div>
          </article>
        ))}
      </div>

      <section className="machine-form-card">
        <div className="orch-surface-head">
          <span>{editingId ? tr(locale, "Edit host") : tr(locale, "Add host")}</span>
          <span>{tr(locale, "SSH or per-workspace cloud VM")}</span>
        </div>
        <div className="machine-form-grid">
          <label>
            <span>{tr(locale, "Kind")}</span>
            <select
              className="orch-select"
              value={draft.kind}
              onChange={(event) => setDraft({ ...draft, kind: event.target.value })}
            >
              <option value="ssh">{tr(locale, "SSH host")}</option>
              <option value="cloud">{tr(locale, "Cloud VM · SSH")}</option>
            </select>
          </label>
          <label>
            <span>{tr(locale, "Name")}</span>
            <input
              className="orch-input"
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              placeholder={tr(locale, "build-box")}
            />
          </label>
          <label>
            <span>{tr(locale, "Host")}</span>
            <input
              className="orch-input"
              value={draft.host}
              onChange={(event) => setDraft({ ...draft, host: event.target.value })}
              placeholder={tr(locale, "192.168.1.20 or host.example.com")}
            />
          </label>
          <label>
            <span>{tr(locale, "User")}</span>
            <input
              className="orch-input"
              value={draft.user}
              onChange={(event) => setDraft({ ...draft, user: event.target.value })}
              placeholder={tr(locale, "deploy")}
            />
          </label>
          <label>
            <span>{tr(locale, "Port")}</span>
            <input
              className="orch-input"
              type="number"
              min={1}
              max={65535}
              value={draft.port}
              onChange={(event) => setDraft({ ...draft, port: Number(event.target.value) })}
            />
          </label>
          <label>
            <span>{tr(locale, "Remote repository path")}</span>
            <input
              className="orch-input"
              value={draft.remoteRoot}
              onChange={(event) => setDraft({ ...draft, remoteRoot: event.target.value })}
              placeholder={tr(locale, "/home/deploy/acme-web")}
            />
          </label>
          <label className="machine-form-wide">
            <span>{tr(locale, "Worktree root (optional)")}</span>
            <input
              className="orch-input"
              value={draft.worktreeRoot}
              onChange={(event) => setDraft({ ...draft, worktreeRoot: event.target.value })}
              placeholder={tr(locale, "/home/deploy/acme-web-worktrees")}
            />
          </label>
        </div>
        <div className="machine-form-foot">
          <span>{tr(locale, "Runs `git worktree`, diffs, and the selected agent CLI over SSH with BatchMode and an 8s connect timeout.")}</span>
          <div>
            {editingId && (
              <button
                type="button"
                className="small-button"
                onClick={() => {
                  setEditingId(null);
                  setDraft({ ...EMPTY_MACHINE });
                }}
              >
                {tr(locale, "Cancel")}
              </button>
            )}
            <button type="button" className="small-button is-accent" onClick={saveHost}>
              <PlusIcon size={11} />
              {editingId ? tr(locale, "Save host") : tr(locale, "Add host")}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

/* --------------------------------------------------------------- Worker chat */

export function OrchestrateWorkerChat({
  run,
  worker,
  worktree,
  topic,
  onOpenTopic,
  onWorkerMessage,
  onStop,
  onRetry,
  onRemoveWorker,
  onRespondApproval,
  onOpenWorktree,
  onShowDiff,
  onApplyChange,
  onContinueInTerminal,
}: {
  run: OrchestrateRun | null;
  worker: OrchestrateWorker | null;
  worktree: OrchestrateWorktree | null;
  topic: OrchestrateTopic | null;
  onOpenTopic: () => void;
  onWorkerMessage: (runId: string, workerId: string, text: string) => Promise<void>;
  onStop: (runId: string, workerId: string) => void;
  onRetry: (runId: string, workerId: string) => void;
  onRemoveWorker: (runId: string, workerId: string) => void;
  onRespondApproval: (requestId: string, decision: string, answer?: string) => void;
  onOpenWorktree: () => void;
  onShowDiff: () => void;
  onApplyChange: () => void;
  onContinueInTerminal: (runId: string, workerId: string) => Promise<void>;
}) {
  const locale = useUiLocale();
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setValue("");
  }, [worker?.id]);

  if (!run || !worker) {
    return (
      <div className="orch-empty-panel">
        <strong>{tr(locale, "No worker selected")}</strong>
        <span>{tr(locale, "Select a worker in Fleet to see its agent transcript, approvals, and follow-up chat.")}</span>
      </div>
    );
  }

  const providerLabel = agentProviderLabel(worker.provider);
  const chatStyle = resolveAgentChatStyle(worker.provider, providerLabel);
  const send = async () => {
    const text = value.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await onWorkerMessage(run.id, worker.id, text);
      setValue("");
    } finally {
      setSending(false);
    }
  };

  const canStop = ["running", "queued", "needs_you"].includes(worker.status);
  const canRetry =
    Boolean(worker.worktreePath?.trim()) && ["paused", "failed", "done"].includes(worker.status);
  const canContinueInTerminal =
    Boolean(worker.sessionId?.trim() && worker.worktreePath?.trim()) &&
    !["running", "queued", "needs_you"].includes(worker.status);
  const terminalLabel = agentProviderLabel(worker.provider);

  return (
    <div className="worker-chat-workspace">
      <header className="worker-chat-head">
        <div>
          <strong>
            {worker.id} · {worker.name}
          </strong>
          <span>
            {providerLabel} · {worker.branch} ·{" "}
            {worktree?.machineLabel ?? worker.machineId}
          </span>
        </div>
        <div className="worker-chat-actions">
          <span className={`worker-chat-status status-${worker.status}`}>{tr(locale, worker.status)}</span>
          {topic && (
            <button
              type="button"
              className="small-button worker-topic-chip"
              data-action="open-topic-from-worker"
              title={tr(locale, "Open linked topic")}
              onClick={onOpenTopic}
            >
              <FolderTreeIcon size={10} />
              {topic.title}
            </button>
          )}
          {worktree && (
            <button
              type="button"
              className="small-button"
              data-action="open-worktree-surface"
              onClick={onOpenWorktree}
            >
              {tr(locale, "Open worktree")}
            </button>
          )}
          {canContinueInTerminal && (
            <button
              type="button"
              className="small-button"
              data-action="continue-in-terminal"
              title={trf(locale, "Resume this conversation with the {agent} CLI in the worktree terminal.", {
                agent: terminalLabel,
              })}
              onClick={() => void onContinueInTerminal(run.id, worker.id)}
            >
              <TerminalIcon size={11} />
              {tr(locale, "Continue in Terminal")}
            </button>
          )}
          {canStop ? (
            <button type="button" className="small-button" onClick={() => onStop(run.id, worker.id)}>
              <StopIcon size={11} />
              {tr(locale, "Stop")}
            </button>
          ) : canRetry ? (
            <button type="button" className="small-button" onClick={() => onRetry(run.id, worker.id)}>
              <PlayIcon size={11} />
              {tr(locale, "Retry")}
            </button>
          ) : null}
          <button
            type="button"
            className="small-button is-danger"
            onClick={() => onRemoveWorker(run.id, worker.id)}
          >
            <TrashIcon size={11} />
            {tr(locale, "Remove")}
          </button>
        </div>
      </header>

      <div className="worker-chat-progress">
        <i style={{ width: `${worker.progress}%` }} />
      </div>

      <div className="worker-chat-scroll">
        {worker.transcript.length > 0 ? (
          chatStyle === "claude-code" ? (
            <ClaudeTimeline
              items={worker.transcript}
              providerLabel={providerLabel}
              onApplyChange={onApplyChange}
              onShowDiff={onShowDiff}
            />
          ) : (
            <CodexTimeline
              items={worker.transcript}
              provider={worker.provider}
              providerLabel={providerLabel}
              onApplyChange={onApplyChange}
              onShowDiff={onShowDiff}
            />
          )
        ) : (
          <section className="worker-start-card">
            <span className="orch-kicker">{tr(locale, "Task")}</span>
            <p>{worker.task}</p>
            {worker.summary && (
              <>
                <span className="orch-kicker">{trf(locale, "Latest from {id}", { id: worker.id })}</span>
                <p>{worker.summary}</p>
              </>
            )}
            {worker.error && <div className="worker-error-line">{worker.error}</div>}
          </section>
        )}

        {worker.pendingApprovals.map((approval) => (
          <section className="worker-approval-card" key={approval.requestId}>
            <div>
              <strong>{approval.title}</strong>
              <p>{approval.detail}</p>
              {approval.command && <code>{approval.command}</code>}
            </div>
            <div className="worker-approval-actions">
              <button
                type="button"
                className="small-button is-accent"
                onClick={() => onRespondApproval(approval.requestId, "accept")}
              >
                {tr(locale, "Approve once")}
              </button>
              <button
                type="button"
                className="small-button"
                onClick={() => onRespondApproval(approval.requestId, "acceptForSession")}
              >
                {tr(locale, "Approve for session")}
              </button>
              <button
                type="button"
                className="small-button is-danger"
                onClick={() => onRespondApproval(approval.requestId, "decline")}
              >
                <CloseIcon size={11} />
                {tr(locale, "Decline")}
              </button>
              <button
                type="button"
                className="small-button"
                onClick={() => onRespondApproval(approval.requestId, "cancel")}
              >
                {tr(locale, "Cancel")}
              </button>
            </div>
          </section>
        ))}
      </div>

      <div className="worker-chat-compose">
        <textarea
          className="orch-textarea"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={trf(locale, "Message {id} · {name}…", { id: worker.id, name: worker.name })}
          rows={2}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button
          type="button"
          className="reply-send-button"
          aria-label={trf(locale, "Send message to {id}", { id: worker.id })}
          disabled={sending || !value.trim()}
          onClick={() => void send()}
        >
          <SendUpIcon size={13} />
        </button>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- Terminal pane */

export function OrchestrateTerminalPane({
  terminalSessions,
  activeTerminalId,
  terminalData,
  worktrees,
  workspaceRoot,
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
}: {
  terminalSessions: TerminalSessionInfo[];
  activeTerminalId: string | null;
  terminalData: Record<string, string[]>;
  worktrees: OrchestrateWorktree[];
  workspaceRoot: string | null;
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
}) {
  const locale = useUiLocale();
  const [cwd, setCwd] = useState(workspaceRoot ?? "");
  const activeSession =
    terminalSessions.find((session) => session.id === activeTerminalId) ??
    terminalSessions[terminalSessions.length - 1] ??
    null;
  const options = [
    ...(workspaceRoot ? [{ label: "Workspace", path: workspaceRoot }] : []),
    ...worktrees.map((worktree) => ({ label: worktree.name, path: worktree.path })),
  ];

  return (
    <div className="orchestrate-terminal-pane">
      <div className="orchestrate-terminal-head">
        <select
          className="orch-select"
          value={activeSession?.id ?? ""}
          onChange={(event) => onSelectTerminal(event.target.value)}
          aria-label={tr(locale, "Terminal session")}
        >
          {terminalSessions.length === 0 && <option value="">{tr(locale, "No terminal")}</option>}
          {terminalSessions.map((session) => (
            <option key={session.id} value={session.id}>
              {session.title} · {session.owner === "agent" ? tr(locale, "Agent") : tr(locale, "You")}
            </option>
          ))}
        </select>
        <select
          className="orch-select"
          value={cwd}
          onChange={(event) => setCwd(event.target.value)}
          aria-label={tr(locale, "New terminal folder")}
        >
          {options.length === 0 && <option value="">{tr(locale, "Workspace root")}</option>}
          {options.map((option) => (
            <option key={option.path} value={option.path}>
              {tr(locale, option.label)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="small-button is-accent"
          onClick={() => void onCreateTerminal(cwd || workspaceRoot)}
        >
          <PlusIcon size={11} />
          {tr(locale, "New terminal")}
        </button>
        {activeSession && (
          <button
            type="button"
            className="small-button is-danger"
            onClick={() => onKillTerminal(activeSession.id)}
          >
            {tr(locale, "Kill")}
          </button>
        )}
      </div>
      {activeSession ? (
        <TerminalView
          key={activeSession.id}
          chunks={terminalData[activeSession.id] ?? null}
          fontFamily={terminalFontFamily}
          fontSize={terminalFontSize}
          cursorBlink={terminalCursorBlink}
          cursorStyle={terminalCursorStyle}
          scrollback={terminalScrollback}
          className="orchestrate-terminal-host"
          readOnly={activeSession.owner === "agent"}
          onInput={onTerminalInput}
          onResize={onTerminalResize}
        />
      ) : (
        <div className="orch-empty-panel">
          <strong>{tr(locale, "No terminal session")}</strong>
          <span>{tr(locale, "Start a terminal at the workspace root or inside any worktree.")}</span>
          <button
            type="button"
            className="small-button is-accent"
            onClick={() => void onCreateTerminal(cwd || workspaceRoot)}
          >
            <PlusIcon size={11} />
            {tr(locale, "New terminal")}
          </button>
        </div>
      )}
    </div>
  );
}
