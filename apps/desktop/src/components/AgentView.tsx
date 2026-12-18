import type { AgentApproval, AgentSessionSnapshot } from "../core/types";
import { resolveAgentChatStyle } from "../agentStyle";
import { tr, useUiLocale } from "../i18n";
import { ActivityKindIcon, ProviderIcon } from "./Icons";
import { ClaudeTimeline } from "./ClaudeTimeline";
import { CodexTimeline } from "./CodexTimeline";

interface AgentViewProps {
  session: AgentSessionSnapshot;
  activeThreadId: string | null;
  provider: string;
  providerLabel: string;
  onOpenApproval: (approval: AgentApproval) => void;
}

function ApprovalCard({
  approval,
  onOpen,
}: {
  approval: AgentApproval;
  onOpen: (approval: AgentApproval) => void;
}) {
  const locale = useUiLocale();
  return (
    <div className={`agent-codex-approval kind-${approval.kind}`}>
      <div className="agent-codex-approval-head">
        <span className="agent-codex-approval-badge">{tr(locale, "Needs you")}</span>
        <strong>{approval.title}</strong>
      </div>
      <p>{approval.detail}</p>
      {approval.command && <pre className="agent-codex-approval-command">{approval.command}</pre>}
      <button type="button" className="agent-codex-approval-button" onClick={() => onOpen(approval)}>
        {tr(locale, "Review in panel")}
      </button>
    </div>
  );
}

export function AgentView({ session, activeThreadId, provider, providerLabel, onOpenApproval }: AgentViewProps) {
  const locale = useUiLocale();
  const hasThread = Boolean(session.threadId);
  const pending = session.pendingApprovals;
  const items = session.items;
  const chatStyle = resolveAgentChatStyle(provider, providerLabel);
  const threadTitle = session.thread?.title ?? tr(locale, "New conversation");
  const threadMeta = `${session.model ?? "local config"} · ${session.reasoningEffort ?? "high"} · ${session.running ? tr(locale, "Working") : tr(locale, "Ready")}`;

  if (!hasThread && items.length === 0) {
    return (
      <div className="agent-codex-empty" data-chat-style={chatStyle}>
        <div className="agent-codex-empty-mark">
          <ProviderIcon provider={provider} label={providerLabel} size={42} />
        </div>
        <h2>{tr(locale, "What are you working on?")}</h2>
        <p>
          {locale === "zh-CN"
            ? "让 " + providerLabel + " 检查文件、运行命令或修改代码。它使用本地 " + providerLabel + " 配置，并在执行敏感操作前请求确认。"
            : "Ask " + providerLabel + " to inspect files, run commands, or make changes. It uses your local " + providerLabel + " configuration and asks before running actions that need approval."}
        </p>
        {activeThreadId && <div className="agent-codex-empty-hint">Ready for {activeThreadId.slice(0, 8)}</div>}
      </div>
    );
  }

  const pendingCards = pending.map((approval) => (
    <ApprovalCard key={approval.requestId} approval={approval} onOpen={onOpenApproval} />
  ));
  const planSummary = session.plan.length > 0 ? (
    <div className="agent-codex-plan-summary">
      <div className="agent-codex-plan-head">
        <ActivityKindIcon kind="list" size={13} />
        <strong>{tr(locale, "Plan")}</strong>
        <span>{session.plan.length} steps</span>
      </div>
      {session.plan.map((step, index) => (
        <div className="agent-codex-plan-line" key={`${step.step}-${index}`}>
          <i className={`plan-${step.status}`} />
          <span>{step.step}</span>
          <em>{step.status}</em>
        </div>
      ))}
    </div>
  ) : null;
  const working = session.running ? (
    <div className="agent-codex-working">
      <span className="agent-codex-spinner" />
      <span>{providerLabel} is working</span>
    </div>
  ) : null;

  if (chatStyle === "claude-code") {
    return (
      <div className="view-scroll agent-codex-view agent-claude-view" aria-label={`${providerLabel} chat`} data-chat-style="claude-code">
        <div className="agent-claude-stream">
          <div className="agent-claude-head">
            <div className="agent-claude-title-row">
              <ProviderIcon provider={provider} label={providerLabel} size={22} />
              <div>
                <strong>{threadTitle}</strong>
                <span>{threadMeta}</span>
              </div>
            </div>
          </div>
          {pendingCards}
          {planSummary}
          {items.length > 0 ? (
            <ClaudeTimeline items={items} providerLabel={providerLabel} className="agent-claude-timeline" />
          ) : (
            <div className="agent-claude-empty">{providerLabel} · {tr(locale, "New conversation")}</div>
          )}
          {working}
        </div>
      </div>
    );
  }

  return (
    <div className="view-scroll agent-codex-view" aria-label={`${providerLabel} chat`} data-chat-style="codex">
      <div className="agent-codex-stream">
        <div className="agent-codex-thread-line">
          <span className="agent-codex-dot" />
          <span>{threadTitle}</span>
          <span className="agent-codex-thread-meta">{threadMeta}</span>
        </div>
        {pendingCards}
        {planSummary}
        <CodexTimeline items={items} provider={provider} providerLabel={providerLabel} />
        {working}
      </div>
    </div>
  );
}
