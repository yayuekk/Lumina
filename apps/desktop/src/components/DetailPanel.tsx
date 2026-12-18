import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  AgentApproval,
  AgentSessionSnapshot,
  AgentThread,
  CoreRequest,
  CoreResponse,
  OrchestrateSnapshot,
  TerminalSessionInfo,
} from "../core/types";
import type { AppMode, BotTone } from "../types";
import {
  ActivityKindIcon,
  ArrowLeftIcon,
  BotAvatar,
  CheckIcon,
  ClockIcon,
  DetailTabIcon,
  ExternalIcon,
  FileGlyph,
  PlusIcon,
  ProviderIcon,
  RightPanelIcon,
} from "./Icons";
import { RichText } from "./RichText";
import { TerminalView } from "./TerminalView";
import { ClaudeTimeline } from "./ClaudeTimeline";
import { CodexTimeline } from "./CodexTimeline";
import { FloatingPopover } from "./FloatingPopover";
import { WorkspaceChanges } from "./WorkspaceChanges";
import { resolveAgentChatStyle } from "../agentStyle";
import { tr, trActivity, trf, useUiLocale } from "../i18n";
import { startWindowDrag, toggleMaximizeFromTitlebar } from "../windowDrag";

interface DetailTabDef {
  id: string;
  label: string;
  badge?: string;
  icon: string;
}

const DETAIL_TABS: Record<AppMode, DetailTabDef[]> = {
  code: [],
  agent: [
    { id: "changes", label: "Changes", icon: "code" },
    { id: "terminal", label: "Terminal", icon: "terminal" },
  ],
  orchestrate: [
    { id: "worker", label: "Worker", icon: "bot" },
    { id: "plan", label: "Plan", icon: "nodes" },
    { id: "chats", label: "Chats", icon: "chat" },
    { id: "files", label: "Files", icon: "folder" },
    { id: "terminal", label: "Terminal", icon: "terminal" },
  ],
};

type DotTone = "accent" | "mint" | "blue" | "red" | "muted";

const DOT_COLORS: Record<DotTone, string> = {
  accent: "var(--accent)",
  mint: "var(--mint)",
  blue: "var(--blue)",
  red: "var(--red)",
  muted: "var(--text-muted)",
};

function Crumb({
  prefix,
  tone,
  name,
  provider,
}: {
  prefix: string;
  tone?: BotTone;
  name?: string;
  provider?: string;
}) {
  const locale = useUiLocale();
  return (
    <div className="detail-crumb">
      <ArrowLeftIcon size={12} />
      <span>{tr(locale, prefix)}</span>
      {tone && name && provider ? (
        <>
          <ProviderIcon provider={provider} size={20} />
          <strong>{tr(locale, name)}</strong>
        </>
      ) : tone && name ? (
        <>
          <BotAvatar tone={tone} size={20} />
          <strong>{name}</strong>
        </>
      ) : null}
    </div>
  );
}

function DetailTitle({ children }: { children: ReactNode }) {
  const locale = useUiLocale();
  return <h2 className="detail-title">{typeof children === "string" ? tr(locale, children) : children}</h2>;
}

function DetailStatus({
  dot,
  status,
  meta,
}: {
  dot: DotTone;
  status: string;
  meta: string;
}) {
  return (
    <div className="detail-status">
      <i style={{ background: DOT_COLORS[dot] }} />
      <span>{status}</span>
      <span className="detail-status-meta">{meta}</span>
    </div>
  );
}

function Pill({
  dot,
  label,
  mono,
}: {
  dot?: DotTone;
  label: string;
  mono?: boolean;
}) {
  return (
    <span className={`detail-pill ${mono ? "is-mono" : ""}`}>
      {dot && <i style={{ background: DOT_COLORS[dot] }} />}
      {label}
    </span>
  );
}

function Chips({ chips }: { chips: Array<{ label: string; dot: DotTone }> }) {
  return (
    <div className="detail-chips">
      {chips.map((chip) => (
        <Pill key={chip.label} dot={chip.dot} label={chip.label} />
      ))}
    </div>
  );
}

function ChatRow({ label, link }: { label: string; link: string }) {
  return (
    <div className="detail-chat-row">
      <strong>{label}</strong>
      <span>{link}</span>
      <ExternalIcon size={11} />
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  const locale = useUiLocale();
  return <div className="detail-section-label">{typeof children === "string" ? tr(locale, children) : children}</div>;
}

function DetailEmptyState({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="orch-empty-panel detail-orchestrate-empty">
      <strong>{title}</strong>
      <span>{children}</span>
    </div>
  );
}

type DiffLineKind = "add" | "del" | "ctx";
interface DiffLine {
  sign: string;
  text: string;
  kind: DiffLineKind;
}

function DiffCard({
  file,
  add,
  del,
  lines,
}: {
  file: string;
  add: string;
  del: string;
  lines: DiffLine[];
}) {
  return (
    <section className="diff-card code-file-diff-card">
      <div className="diff-card-head">
        <FileGlyph name={file} />
        <span className="diff-file">{file}</span>
        <span className="diff-stats">
          <span className="diff-add">{add}</span>
          <span className="diff-del">{del}</span>
        </span>
      </div>
      <div className="diff-lines">
        {lines.map((line, index) => (
          <div className={`diff-line is-${line.kind}`} key={index}>
            {line.sign}  {line.text}
          </div>
        ))}
      </div>
    </section>
  );
}

interface MessageAction {
  label: string;
  primary?: boolean;
  onClick?: () => void;
}

function MessageCard({
  tone,
  name,
  time,
  text,
  actions,
}: {
  tone: BotTone;
  name: string;
  time: string;
  text: string;
  actions: MessageAction[];
}) {
  return (
    <section className="detail-message-card">
      <div className="message-head">
        <BotAvatar tone={tone} size={20} />
        <strong>{name}</strong>
        <time>{time}</time>
      </div>
      <div className="message-body">
        {text.split("\n\n").map((paragraph, index) => (
          <p key={index}>
            <RichText text={paragraph} />
          </p>
        ))}
      </div>
      {actions.length > 0 && (
        <div className="message-actions">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={`message-action ${action.primary ? "is-primary" : ""}`}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

interface ActivityRow {
  icon: string;
  text: string;
  time: string;
  sub?: string;
}

function ActivityList({ items }: { items: ActivityRow[] }) {
  return (
    <div className="detail-activity-list">
      {items.map((item) => (
        <div className="detail-activity-row" key={`${item.time}-${item.text}`}>
          <span className="detail-activity-icon">
            <ActivityKindIcon kind={item.icon} size={13} />
          </span>
          <div className="detail-activity-copy">
            <div>
              <RichText text={item.text} />
            </div>
            {item.sub && <span className="detail-activity-sub">{item.sub}</span>}
          </div>
          <time>{item.time}</time>
        </div>
      ))}
    </div>
  );
}

function FileListCard({
  files,
}: {
  files: Array<{ name: string; path: string; note: string; tone?: DotTone }>;
}) {
  return (
    <section className="file-list-card">
      {files.map((file) => (
        <div className="detail-file-row" key={file.name}>
          <FileGlyph name={file.name} />
          <div>
            <strong>{file.name}</strong>
            <span>{file.path}</span>
          </div>
          <em style={{ color: file.tone ? DOT_COLORS[file.tone] : undefined }}>{file.note}</em>
        </div>
      ))}
    </section>
  );
}

function ListCard({
  rows,
  onSelect,
}: {
  rows: Array<{ title: string; meta: string; dot?: DotTone; active?: boolean }>;
  onSelect?: (index: number) => void;
}) {
  return (
    <section className="simple-list-card">
      {rows.map((row, index) => (
        <button
          type="button"
          className={`simple-list-row ${row.active ? "is-active" : ""}`}
          key={row.title}
          onClick={() => onSelect?.(index)}
        >
          {row.dot && <i style={{ background: DOT_COLORS[row.dot] }} />}
          <span>{row.title}</span>
          <time>{row.meta}</time>
        </button>
      ))}
    </section>
  );
}

const CODE_ACTIVITY: ActivityRow[] = [
  { icon: "code", text: "Lumina read **auth.controller.ts**", time: "2m ago" },
  { icon: "check", text: "Lumina edited **session.ts** +6 −2", time: "1m ago" },
  { icon: "check", text: "Tests **12 / 12 passing**", time: "30s ago" },
  { icon: "clock", text: "Waiting for your review", time: "now" },
];

const AGENT_ACTIVITY: ActivityRow[] = [
  { icon: "plus", text: "**Scout** added this item", time: "9:02 AM" },
  { icon: "play", text: "Worker started: **Fix Safari Pay tap**", time: "9:03 AM" },
  {
    icon: "check",
    text: "Worker finished: **WebKit repro test**",
    time: "9:06 AM",
    sub: "Repro fails before the fix, passes after",
  },
  { icon: "git", text: "**Scout** linked **acme/web#1287**", time: "9:08 AM" },
];

function AgentApprovalBanner({
  approval,
  providerLabel,
  onRespondApproval,
}: {
  approval: AgentApproval;
  providerLabel: string;
  onRespondApproval: (requestId: string, decision: string, answer?: string) => void;
}) {
  return (
    <section className="agent-approval-detail agent-changes-approval">
      <div className="agent-changes-approval-head">
        <strong>{approval.title}</strong>
        <span>{providerLabel}</span>
      </div>
      <p>{approval.detail}</p>
      {approval.command && (
        <pre className="agent-detail-command-preview">{approval.command}</pre>
      )}
      {approval.cwd && <div className="agent-detail-cwd">{approval.cwd}</div>}
      {approval.kind === "userInput" ? (
        <>
          <textarea
            className="agent-approval-answer"
            placeholder={`Type your answer to ${providerLabel}…`}
            id="lumina-agent-approval-answer"
          />
          <div className="agent-approval-actions">
            <button
              type="button"
              className="message-action is-primary"
              onClick={() => {
                const value =
                  (
                    document.getElementById(
                      "lumina-agent-approval-answer",
                    ) as HTMLTextAreaElement | null
                  )?.value ?? "";
                onRespondApproval(approval.requestId, "accept", value);
              }}
            >
              Send answer
            </button>
            <button
              type="button"
              className="message-action"
              onClick={() => onRespondApproval(approval.requestId, "cancel")}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="agent-approval-actions">
          <button
            type="button"
            className="message-action is-primary"
            onClick={() => onRespondApproval(approval.requestId, "accept")}
          >
            Approve once
          </button>
          <button
            type="button"
            className="message-action"
            onClick={() => onRespondApproval(approval.requestId, "acceptForSession")}
          >
            Approve for session
          </button>
          <button
            type="button"
            className="message-action"
            onClick={() => onRespondApproval(approval.requestId, "decline")}
          >
            Decline
          </button>
          <button
            type="button"
            className="message-action"
            onClick={() => onRespondApproval(approval.requestId, "cancel")}
          >
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}

interface DetailPanelProps {
  mode: AppMode;
  activeTab: number;
  onTabChange: (index: number) => void;
  onToggleRight: () => void;
  provider: string;
  providerLabel: string;
  onOpenAgentThread: (threadId: string) => void;
  onNewCodeConversation: () => void;
  onApplyChange: () => void;
  onShowDiff: () => void;
  onQuickReply: (text: string) => void;
  onOpenInCode: () => void;
  onOpenWorkspaceFile?: (root: string, path: string) => void;
  onToast: (message: string) => void;
  agentSession: AgentSessionSnapshot | null;
  agentThreads: AgentThread[];
  workspaceRoot: string | null;
  orchestrateSnapshot?: OrchestrateSnapshot | null;
  selectedOrchestrateRunId?: string | null;
  selectedOrchestrateWorkerId?: string | null;
  onSelectOrchestrateWorker?: (runId: string, workerId: string | null) => void;
  onOrchestrateOpenWorkspace?: (path: string) => Promise<boolean>;
  onOrchestrateOpenWorkerChat?: (workerId: string) => void;
  onOrchestrateRequest?: (request: CoreRequest) => Promise<CoreResponse | null>;
  terminalFontFamily?: string;
  terminalFontSize?: number;
  terminalCursorBlink?: boolean;
  terminalCursorStyle?: string;
  terminalScrollback?: number;
  terminalSessions: TerminalSessionInfo[];
  activeTerminalId: string | null;
  terminalData: Record<string, string[]>;
  onTerminalInput: (data: string) => void;
  onTerminalResize: (cols: number, rows: number) => void;
  onSelectTerminal: (sessionId: string) => void;
  onNewTerminal: () => void;
  onKillTerminal: (sessionId: string) => void;
  onRespondApproval: (requestId: string, decision: string, answer?: string) => void;
}

export function DetailPanel({
  mode,
  activeTab,
  onTabChange,
  onToggleRight,
  provider,
  providerLabel,
  onOpenAgentThread,
  onNewCodeConversation,
  onApplyChange,
  onShowDiff,
  onQuickReply,
  onOpenInCode,
  onOpenWorkspaceFile,
  onToast,
  agentSession,
  agentThreads,
  workspaceRoot,
  orchestrateSnapshot = null,
  selectedOrchestrateRunId = null,
  selectedOrchestrateWorkerId = null,
  onSelectOrchestrateWorker,
  onOrchestrateOpenWorkspace,
  onOrchestrateOpenWorkerChat,
  onOrchestrateRequest,
  terminalSessions,
  activeTerminalId,
  terminalData,
  onTerminalInput,
  onTerminalResize,
  onSelectTerminal,
  onNewTerminal,
  onKillTerminal,
  onRespondApproval,
  terminalFontFamily,
  terminalFontSize,
  terminalCursorBlink,
  terminalCursorStyle,
  terminalScrollback,
}: DetailPanelProps) {
  const locale = useUiLocale();
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);
  const tabs = useMemo(() => {
    const base = DETAIL_TABS[mode];
    if (mode !== "orchestrate") return base;
    const run =
      orchestrateSnapshot?.runs.find((item) => item.id === selectedOrchestrateRunId) ??
      orchestrateSnapshot?.runs.find((item) => item.id === orchestrateSnapshot.activeRunId) ??
      orchestrateSnapshot?.runs[0] ??
      null;
    return base.map((tab) => {
      if (tab.id === "worker" && run?.workers.length) {
        return { ...tab, badge: String(run.workers.length) };
      }
      if (tab.id === "plan" && run?.plan.length) {
        return { ...tab, badge: String(run.plan.length) };
      }
      return tab;
    });
  }, [
    mode,
    orchestrateSnapshot,
    selectedOrchestrateRunId,
  ]);
  const activeId = tabs[activeTab]?.id ?? tabs[0]?.id ?? "";

  useEffect(() => {
    setHistoryOpen(false);
  }, [mode]);

  let content: ReactNode = null;

  if (mode === "code") {
    const timelineItems = agentSession?.items ?? [];
    const chatStyle = resolveAgentChatStyle(provider, providerLabel);
    const conversationTitle = agentSession?.thread?.title || `New ${providerLabel} conversation`;
    content = (
      <>
        <div className="claude-conversation-title" data-provider={provider} data-chat-style={chatStyle}>
          <strong>{conversationTitle}</strong>
          {agentSession?.running && <time>{tr(locale, "Working")}</time>}
        </div>
        {timelineItems.length > 0 ? (
          chatStyle === "claude-code" ? (
            <ClaudeTimeline
              items={timelineItems}
              providerLabel={providerLabel}
              onApplyChange={onApplyChange}
              onShowDiff={onShowDiff}
            />
          ) : (
            <CodexTimeline
              items={timelineItems}
              provider={provider}
              providerLabel={providerLabel}
              onApplyChange={onApplyChange}
              onShowDiff={onShowDiff}
            />
          )
        ) : (
          <div
            className="claude-new-chat claude-timeline-empty"
            data-empty-chat="1"
            data-provider={provider}
            data-chat-style={chatStyle}
          >
            <div className="claude-new-chat-mark">
              <ProviderIcon provider={provider} label={providerLabel} size={34} />
            </div>
            <strong>New {providerLabel} chat</strong>
            <p>Ask {providerLabel} to inspect or edit the workspace. Commands, thinking steps and file changes will appear here.</p>
          </div>
        )}
      </>
    );
  } else if (mode === "agent") {
    const pendingApproval: AgentApproval | null =
      agentSession?.pendingApprovals[0] ?? null;

    content = (
      <>
        {pendingApproval && (
          <AgentApprovalBanner
            approval={pendingApproval}
            providerLabel={providerLabel}
            onRespondApproval={onRespondApproval}
          />
        )}
        <WorkspaceChanges
          cwd={agentSession?.cwd ?? workspaceRoot}
          workspaceRoot={workspaceRoot}
          session={agentSession}
          providerLabel={providerLabel}
          onOpenFile={onOpenWorkspaceFile}
          onToast={onToast}
        />
      </>
    );
  } else {
    const orchestrateRun =
      orchestrateSnapshot?.runs.find((run) => run.id === selectedOrchestrateRunId) ??
      orchestrateSnapshot?.runs.find((run) => run.id === orchestrateSnapshot.activeRunId) ??
      orchestrateSnapshot?.runs[0] ??
      null;
    const orchestrateWorker =
      orchestrateRun?.workers.find((worker) => worker.id === selectedOrchestrateWorkerId) ??
      orchestrateRun?.workers[0] ??
      null;
    const orchestrateWorktree =
      orchestrateSnapshot?.worktrees.find((worktree) => worktree.workerId === orchestrateWorker?.id) ??
      orchestrateSnapshot?.worktrees.find((worktree) => worktree.id === orchestrateWorker?.worktreeId) ??
      null;
    const orchestrateActivities: ActivityRow[] = (orchestrateRun?.activities ?? []).map((activity) => ({
      icon: activity.kind,
      text: trActivity(locale, activity.text),
      time: /^(\d+)(s|m|h|d) ago$/.test(activity.time) ? trActivity(locale, activity.time) : tr(locale, activity.time),
    }));
    const planRows = orchestrateRun?.plan ?? [];

    if (activeId === "worker") {
      if (!orchestrateRun || !orchestrateWorker) {
        content = (
          <DetailEmptyState title={tr(locale, "No worker selected")}>
            {tr(locale, "Start an orchestration from the composer, then select a worker or open one from Fleet.")}
          </DetailEmptyState>
        );
      } else {
        const workerChanges = orchestrateWorker.transcript
          .flatMap((item) => item.changes ?? [])
          .slice(0, 1);
        const firstChange = workerChanges[0];
        const workerDiffLines: DiffLine[] = firstChange
          ? firstChange.diff
            .split("\n")
            .filter((line) => !line.startsWith("@@"))
            .slice(0, 8)
            .map((raw) => ({
              sign: raw.startsWith("+") ? "+" : raw.startsWith("-") ? "−" : " ",
              text: raw.startsWith("+") || raw.startsWith("-") ? raw.slice(1) : raw,
              kind: raw.startsWith("+") ? "add" : raw.startsWith("-") ? "del" : "ctx",
            }))
          : [];
        const workerOpen = async () => {
          if (orchestrateWorktree?.path && onOrchestrateOpenWorkspace) {
            const opened = await onOrchestrateOpenWorkspace(orchestrateWorktree.path);
            if (opened) return;
          }
          onOpenInCode();
        };
        content = (
          <>
            <Crumb
              prefix={tr(locale, "Fleet")}
              tone="lead"
              name={`${orchestrateWorker.id} · ${tr(locale, orchestrateWorker.name)}`}
            />
            <DetailTitle>{orchestrateRun.title || tr(locale, "Untitled run")}</DetailTitle>
            <DetailStatus
              dot={
                orchestrateWorker.status === "needs_you"
                  ? "accent"
                  : orchestrateWorker.status === "failed"
                    ? "red"
                    : orchestrateWorker.status === "running"
                      ? "mint"
                      : "muted"
              }
              status={tr(locale, orchestrateWorker.status)}
              meta={`· ${orchestrateWorker.branch || tr(locale, "No branch")} · ${tr(
                locale,
                orchestrateWorktree?.machineLabel ?? orchestrateWorker.machineId,
              )}`}
            />
            <Chips
              chips={[
                { label: orchestrateWorker.branch || tr(locale, "No branch"), dot: "accent" },
                {
                  label: trf(locale, "{count} files", { count: orchestrateWorktree?.changedFiles ?? 0 }),
                  dot: "mint",
                },
                {
                  label: trf(locale, "{add} additions · {del} deletions", {
                    add: orchestrateWorker.additions,
                    del: orchestrateWorker.deletions,
                  }),
                  dot: "blue",
                },
              ]}
            />
            <div className="detail-separator" />
            <ChatRow label={tr(locale, "Chat")} link={`${orchestrateWorker.id} · ${tr(locale, orchestrateWorker.name)}`} />
            <div className="done-means">
              <span>{tr(locale, "Task")}</span>
              <p>{orchestrateWorker.task || tr(locale, "No task description.")}</p>
            </div>
            {firstChange ? (
              <DiffCard
                file={firstChange.path}
                add={`+${orchestrateWorker.additions}`}
                del={`−${orchestrateWorker.deletions}`}
                lines={workerDiffLines}
              />
            ) : (
              <div className="detail-empty-card">{tr(locale, "No file changes have been reported by this worker yet.")}</div>
            )}
            <MessageCard
              tone={orchestrateWorker.provider === "claude" ? "review" : "lead"}
              name={`${orchestrateWorker.id} · ${tr(locale, orchestrateWorker.name)}`}
              time={tr(locale, orchestrateWorker.status)}
              text={orchestrateWorker.summary || tr(locale, "No worker summary yet.")}
              actions={[
                ...(onOrchestrateOpenWorkerChat
                  ? [
                      {
                        label: tr(locale, "Open chat"),
                        primary: true,
                        onClick: () => onOrchestrateOpenWorkerChat(orchestrateWorker.id),
                      },
                    ]
                  : []),
                { label: tr(locale, "Open in Code"), primary: !onOrchestrateOpenWorkerChat, onClick: () => void workerOpen() },
                orchestrateWorker.status === "running"
                  ? {
                      label: tr(locale, "Pause"),
                      onClick: () => {
                        if (onOrchestrateRequest) {
                          void onOrchestrateRequest({
                            method: "orchestrateWorkerStop",
                            params: {
                              runId: orchestrateRun.id,
                              workerId: orchestrateWorker.id,
                            },
                          });
                        }
                      },
                    }
                  : {
                      label: tr(locale, "Retry"),
                      onClick: () => {
                        if (onOrchestrateRequest) {
                          void onOrchestrateRequest({
                            method: "orchestrateWorkerRetry",
                            params: {
                              runId: orchestrateRun.id,
                              workerId: orchestrateWorker.id,
                            },
                          });
                        }
                      },
                    },
                {
                  label: tr(locale, "Take over"),
                  onClick: () => void workerOpen(),
                },
              ]}
            />
            <SectionLabel>{tr(locale, "Activity")}</SectionLabel>
            {orchestrateActivities.length > 0 ? (
              <ActivityList items={orchestrateActivities} />
            ) : (
              <div className="detail-empty-card">{tr(locale, "No activity has been reported by this worker yet.")}</div>
            )}
          </>
        );
      }
    } else if (activeId === "plan") {
      if (!orchestrateRun) {
        content = (
          <DetailEmptyState title={tr(locale, "No plan yet")}>
            {tr(locale, "Start an orchestration from the composer to create a plan here.")}
          </DetailEmptyState>
        );
      } else {
        const doneCount = planRows.filter((step) => step.status === "done").length;
        const activeCount = orchestrateRun.workers.filter((worker) => worker.status === "running").length;
        const needsCount = orchestrateRun.workers.filter((worker) => worker.status === "needs_you").length;
        content = (
          <>
            <Crumb prefix={tr(locale, "Fleet")} tone="lead" name="Lumina Lead" />
            <DetailTitle>{orchestrateRun.title || tr(locale, "Fleet plan")}</DetailTitle>
            <DetailStatus
              dot={orchestrateRun.status === "paused" ? "accent" : "accent"}
              status={trf(locale, "{done} / {total} steps", { done: doneCount, total: planRows.length })}
              meta={trf(locale, "· {active} active · {needs} needs you", {
                active: activeCount,
                needs: needsCount,
              })}
            />
            <div className="detail-separator" />
            {planRows.length > 0 ? (
              <section className="plan-card detail-plan-card">
                {planRows.map((step) => (
                  <div key={step.id} className={`plan-row ${step.status === "active" ? "is-active" : ""}`}>
                    <span className={`plan-status-icon plan-status-${step.status}`}>
                      {step.status === "done" ? <CheckIcon size={11} /> : <i />}
                    </span>
                    <span className="plan-name">{tr(locale, step.title)}</span>
                    <span className="plan-owner">{tr(locale, step.owner)}</span>
                    <span className="plan-step-meta">{tr(locale, step.meta)}</span>
                  </div>
                ))}
              </section>
            ) : (
              <div className="detail-empty-card">{tr(locale, "This run has no plan steps yet.")}</div>
            )}
            {orchestrateRun.leadMessage ? (
              <MessageCard
                tone="lead"
                name="Lumina Lead"
                time={tr(locale, orchestrateRun.status)}
                text={orchestrateRun.leadMessage}
                actions={[{ label: tr(locale, "Open in Code"), primary: true, onClick: onOpenInCode }]}
              />
            ) : (
              <div className="detail-empty-card">{tr(locale, "Lumina Lead has not posted an update yet.")}</div>
            )}
          </>
        );
      }
    } else if (activeId === "chats") {
      const workers = (orchestrateRun?.workers ?? []).map((worker) => ({
        id: worker.id,
        name: worker.name,
        status: worker.status,
        branch: worker.branch,
        summary: worker.summary ?? "",
      }));
      const needs = workers.filter((worker) => worker.status === "needs_you").length;
      if (!orchestrateRun || workers.length === 0) {
        content = (
          <DetailEmptyState title={tr(locale, "No worker chats yet")}>
            {tr(locale, "Start an orchestration to create workers and their chat threads.")}
          </DetailEmptyState>
        );
      } else {
        content = (
          <>
            <Crumb prefix={tr(locale, "Fleet")} tone="lead" name="Lumina Lead" />
            <DetailTitle>{tr(locale, "Fleet chats")}</DetailTitle>
            <DetailStatus
              dot="accent"
              status={trf(locale, "{count} needs you", { count: needs })}
              meta={trf(locale, "· {count} worktrees", {
                count: orchestrateSnapshot?.worktrees.length ?? 0,
              })}
            />
            <div className="detail-separator" />
            <ListCard
              rows={workers.map((worker) => ({
                title: `${worker.id} · ${tr(locale, worker.name)}`,
                meta: tr(locale, worker.status),
                dot:
                  worker.status === "needs_you"
                    ? "accent"
                    : worker.status === "running" || worker.status === "done"
                      ? "mint"
                      : "muted",
                active: worker.id === orchestrateWorker?.id,
              }))}
              onSelect={(index) => {
                const worker = workers[index];
                if (worker && orchestrateRun && onSelectOrchestrateWorker) {
                  onSelectOrchestrateWorker(orchestrateRun.id, worker.id);
                  onTabChange(0);
                }
              }}
            />
          </>
        );
      }
    } else {
      const files = (orchestrateSnapshot?.worktrees ?? []).map((worktree) => ({
        name: worktree.name,
        path: `${worktree.branch} · ${tr(locale, worktree.machineLabel)}`,
        note: `+${worktree.additions} −${worktree.deletions}`,
        tone: (worktree.status === "error" ? "red" : worktree.status === "merged" ? "blue" : "mint") as DotTone,
      }));
      if (files.length === 0) {
        content = (
          <DetailEmptyState title={tr(locale, "No linked worktrees")}>
            {tr(locale, "Create a worktree or start an orchestration to see its files here.")}
          </DetailEmptyState>
        );
      } else {
        content = (
          <>
            <Crumb prefix={tr(locale, "Fleet")} tone="lead" name="Lumina Lead" />
            <DetailTitle>{tr(locale, "Linked worktrees")}</DetailTitle>
            <DetailStatus
              dot="mint"
              status={trf(locale, "{count} worktrees", { count: files.length })}
              meta={trf(locale, "· {count} linked", { count: files.length })}
            />
            <div className="detail-separator" />
            <FileListCard files={files} />
          </>
        );
      }
    }
  }

  if (activeId === "terminal") {
    const activeSession = terminalSessions.find((session) => session.id === activeTerminalId)
      ?? terminalSessions[terminalSessions.length - 1]
      ?? null;
    content = (
      <div className="detail-terminal-view" data-active-session={activeSession?.id ?? "none"}>
        <div className="detail-terminal-head">
          <div className="detail-terminal-tabs">
            {terminalSessions.map((session) => (
              <button
                key={session.id}
                type="button"
                className={`detail-terminal-tab ${session.id === activeTerminalId ? "is-active" : ""}`}
                onClick={() => onSelectTerminal(session.id)}
                title={session.cwd ?? session.title}
              >
                <i className={`terminals-dot ${session.running ? "is-live" : ""}`} />
                <span>{session.title}</span>
                <em>{session.owner === "agent" ? tr(locale, "Agent") : tr(locale, "You")}</em>
              </button>
            ))}
            <button type="button" className="detail-terminal-new" onClick={onNewTerminal} title={tr(locale, "New terminal")}>
              +
            </button>
          </div>
          {activeSession && (
            <div className="detail-terminal-meta">
              <span>{activeSession.shell}</span>
              <span>{activeSession.cwd ?? "workspace"}</span>
              <button type="button" onClick={() => onKillTerminal(activeSession.id)}>{tr(locale, "Kill")}</button>
            </div>
          )}
        </div>
        {activeSession ? (
          <TerminalView
            key={activeSession.id}
            chunks={terminalData[activeSession.id] ?? null}
            fontFamily={terminalFontFamily ?? "Cascadia Mono"}
            fontSize={terminalFontSize ?? 11}
            cursorBlink={terminalCursorBlink ?? true}
            cursorStyle={terminalCursorStyle ?? "bar"}
            scrollback={terminalScrollback ?? 5000}
            className="detail-terminal-host"
            readOnly={activeSession.owner === "agent"}
            onInput={onTerminalInput}
            onResize={onTerminalResize}
          />
        ) : (
          <div className="detail-terminal-empty">
            <strong>{tr(locale, "No terminal session")}</strong>
            <span>{tr(locale, "Start a terminal to see live PTY output here.")}</span>
            <button type="button" className="message-action is-primary" onClick={onNewTerminal}>
              {tr(locale, "New terminal")}
            </button>
          </div>
        )}
      </div>
    );
  }

  const providerIsClaude = providerLabel.toLowerCase().includes("claude");
  const historyThreads = agentThreads
    .filter((thread) => {
      const provider = (thread.provider ?? "").toLowerCase();
      if (!provider) return true;
      return providerIsClaude
        ? provider.includes("claude") || provider.includes("anthropic")
        : !provider.includes("claude") && !provider.includes("anthropic");
    })
    .slice(0, 12);

  return (
    <section className="detail-panel" aria-label={tr(locale, "Detail panel")}>
      <header className="detail-header">
        <div
          className={`detail-header-row ${mode === "code" ? "code-chat-header-row" : ""}`}
          onMouseDown={startWindowDrag}
          onDoubleClick={toggleMaximizeFromTitlebar}
        >
          <button
            type="button"
            className="detail-collapse"
            aria-label={tr(locale, "Hide right sidebar")}
            title={tr(locale, "Hide right sidebar")}
            onClick={onToggleRight}
          >
            <RightPanelIcon size={15} />
          </button>

          {mode === "code" ? (
            <div className="code-chat-header-title">
              <ProviderIcon provider={provider} label={providerLabel} size={20} />
              <span>{providerLabel}</span>
              <em>{tr(locale, "Changes & chat")}</em>
            </div>
          ) : (
            <div className="detail-tabs" role="tablist" aria-label="Detail tabs">
              {tabs.map((tab, index) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={index === activeTab}
                  className={`detail-tab ${index === activeTab ? "is-active" : ""}`}
                  onClick={() => onTabChange(index)}
                >
                  <DetailTabIcon kind={tab.icon} size={13} />
                  <span>{tr(locale, tab.label)}</span>
                  {tab.badge && <em>{tab.badge}</em>}
                </button>
              ))}
            </div>
          )}

          {mode === "code" && (
            <div className="detail-header-actions" ref={historyMenuRef}>
              <button
                type="button"
                className={`detail-header-button ${historyOpen ? "is-active" : ""}`}
                aria-label={tr(locale, "Conversation history")}
                aria-haspopup="dialog"
                aria-expanded={historyOpen}
                title={tr(locale, "Conversation history")}
                onClick={() => setHistoryOpen((open) => !open)}
              >
                <ClockIcon size={14} />
              </button>
              <button
                type="button"
                className="detail-header-button"
                aria-label={tr(locale, "New conversation")}
                title={tr(locale, "New conversation")}
                onClick={() => {
                  setHistoryOpen(false);
                  onNewCodeConversation();
                }}
              >
                <PlusIcon size={14} />
              </button>

              <FloatingPopover
                open={historyOpen}
                anchorRef={historyMenuRef}
                onDismiss={() => setHistoryOpen(false)}
                placement="bottom-end"
                offset={6}
                className="detail-history-menu"
                ariaLabel="Conversation history"
              >
                  <div className="detail-history-head">
                    <span>{tr(locale, "History")}</span>
                    <em>{providerLabel}</em>
                  </div>
                  {historyThreads.length === 0 ? (
                    <div className="detail-history-empty">{tr(locale, "No previous conversations")}</div>
                  ) : (
                    historyThreads.map((thread) => (
                      <button
                        type="button"
                        key={thread.id}
                        className={`detail-history-row ${thread.id === agentSession?.threadId ? "is-active" : ""}`}
                        onClick={() => {
                          setHistoryOpen(false);
                          onOpenAgentThread(thread.id);
                          onTabChange(0);
                        }}
                      >
                        <span className="detail-history-title">{thread.title || "New chat"}</span>
                        <span className="detail-history-meta">
                          {thread.cwd?.split(/[\\/]/).filter(Boolean).pop() ?? "workspace"}
                        </span>
                      </button>
                    ))
                  )}
                  <button
                    type="button"
                    className="detail-history-new"
                    onClick={() => {
                      setHistoryOpen(false);
                      onNewCodeConversation();
                    }}
                  >
                    <PlusIcon size={12} />
                    <span>{tr(locale, "New conversation")}</span>
                  </button>
              </FloatingPopover>
            </div>
          )}
        </div>
      </header>
      <div
        className={`detail-main ${
          mode === "agent" && activeId === "changes" ? "is-workspace-changes" : ""
        }`}
      >
        <div className="detail-content">{content}</div>
      </div>
    </section>
  );
}
