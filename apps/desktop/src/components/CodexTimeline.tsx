import { useState } from "react";
import type { AgentItem } from "../core/types";
import { tr, useUiLocale } from "../i18n";
import { ActivityKindIcon, ChevronIcon, FileGlyph, ProviderIcon } from "./Icons";
import { RichText } from "./RichText";

function timeLabel(ms: number | null): string {
  if (!ms) return "";
  const date = new Date(ms);
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function itemIcon(item: AgentItem): string {
  switch (item.kind) {
    case "commandExecution":
      return "code";
    case "fileChange":
      return "git";
    case "mcpToolCall":
      return "stack";
    case "plan":
      return "list";
    case "reasoning":
      return "refresh";
    case "error":
      return "clock";
    default:
      return "chat";
  }
}

function CommandItem({ item }: { item: AgentItem }) {
  const [open, setOpen] = useState(false);
  const locale = useUiLocale();
  return (
    <div className={`agent-codex-item agent-codex-command status-${item.status} ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="agent-codex-item-head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="agent-codex-item-icon">
          <ActivityKindIcon kind="code" size={13} />
        </span>
        <span className="agent-codex-item-title">{item.command ?? item.title}</span>
        <span className={`agent-codex-status status-${item.status}`}>
          {item.status === "inProgress" ? tr(locale, "Running") : item.status}
        </span>
        <ChevronIcon size={9} down={open} />
      </button>
      {open && item.output && (
        <pre className="agent-codex-output">{item.output.length > 2400 ? item.output.slice(-2400) : item.output}</pre>
      )}
    </div>
  );
}

function FileChangeItem({
  item,
  onApplyChange,
  onShowDiff,
}: {
  item: AgentItem;
  onApplyChange?: () => void;
  onShowDiff?: () => void;
}) {
  const locale = useUiLocale();
  return (
    <div className={`agent-codex-item agent-codex-files status-${item.status}`}>
      <div className="agent-codex-item-head">
        <span className="agent-codex-item-icon">
          <ActivityKindIcon kind="git" size={13} />
        </span>
        <span className="agent-codex-item-title">{item.title}</span>
        <span className={`agent-codex-status status-${item.status}`}>{item.status}</span>
      </div>
      {item.changes.map((change) => (
        <div className="agent-codex-change-row" key={`${change.path}-${change.kind}`}>
          <FileGlyph name={change.path} />
          <span>{change.path}</span>
          <em>{change.kind}</em>
        </div>
      ))}
      {(onApplyChange || onShowDiff) && (
        <div className="agent-codex-change-actions">
          {onApplyChange && (
            <button type="button" className="message-action is-primary" onClick={onApplyChange}>
              {tr(locale, "Apply change")}
            </button>
          )}
          {onShowDiff && (
            <button type="button" className="message-action" onClick={onShowDiff}>
              {tr(locale, "Compare")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ToolItem({ item }: { item: AgentItem }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`agent-codex-item agent-codex-tool status-${item.status} ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="agent-codex-item-head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="agent-codex-item-icon">
          <ActivityKindIcon kind={itemIcon(item)} size={13} />
        </span>
        <span className="agent-codex-item-title">{item.title}</span>
        {item.durationMs !== null && <span className="agent-codex-duration">{item.durationMs}ms</span>}
        <span className={`agent-codex-status status-${item.status}`}>{item.status}</span>
        <ChevronIcon size={9} down={open} />
      </button>
      {open && item.text && <pre className="agent-codex-output is-tool-input">{item.text}</pre>}
      {open && item.output && (
        <pre className="agent-codex-output">
          {item.output.length > 1800 ? item.output.slice(-1800) : item.output}
        </pre>
      )}
    </div>
  );
}

function MessageItem({
  item,
  provider,
  providerLabel,
}: {
  item: AgentItem;
  provider?: string;
  providerLabel: string;
}) {
  const locale = useUiLocale();
  const isUser = item.kind === "userMessage";
  const speaker =
    item.threadId.startsWith("orca-worker") && item.title.trim()
      ? item.title
      : providerLabel;
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(item.text);
    } catch {
      // Clipboard can be unavailable in preview contexts.
    }
  };
  if (isUser) {
    return (
      <div
        className="agent-codex-message is-user"
        onContextMenu={(event) => {
          event.preventDefault();
          void copyText();
        }}
      >
        <div className="agent-codex-bubble">
          <div className="agent-codex-message-meta">
            <strong>{tr(locale, "You")}</strong>
            <time>{timeLabel(item.createdAtMs)}</time>
          </div>
          <RichText text={item.text} />
        </div>
      </div>
    );
  }
  return (
    <div className="agent-codex-message is-assistant">
      <ProviderIcon provider={provider} label={providerLabel} size={20} />
      <div className="agent-codex-message-content">
        <div className="agent-codex-message-meta">
          <strong>{speaker}</strong>
          {item.status === "inProgress" && <span className="agent-codex-streaming">...</span>}
          <time>{timeLabel(item.createdAtMs)}</time>
          <button
            type="button"
            className="agent-message-copy"
            title={tr(locale, "Copy response")}
            onClick={() => void copyText()}
          >
            {tr(locale, "Copy")}
          </button>
        </div>
        <div className="agent-codex-message-body">
          <RichText text={item.text || " "} />
        </div>
      </div>
    </div>
  );
}

function PlanItem({ item }: { item: AgentItem }) {
  const lines = item.text.split("\n").filter(Boolean);
  return (
    <div className="agent-codex-plan">
      <div className="agent-codex-plan-head">
        <ActivityKindIcon kind="list" size={13} />
        <strong>{item.title}</strong>
      </div>
      {lines.map((line, index) => (
        <div className="agent-codex-plan-line" key={`${line}-${index}`}>
          <i />
          <span>{line}</span>
        </div>
      ))}
    </div>
  );
}

export function CodexTimeline({
  items,
  provider,
  providerLabel,
  onApplyChange,
  onShowDiff,
  className = "",
}: {
  items: AgentItem[];
  provider?: string;
  providerLabel: string;
  onApplyChange?: () => void;
  onShowDiff?: () => void;
  className?: string;
}) {
  const locale = useUiLocale();
  return (
    <div className={`codex-timeline ${className}`.trim()} data-chat-style="codex">
      {items.map((item) => {
        if (item.kind === "userMessage" || item.kind === "assistantMessage") {
          return (
            <MessageItem
              key={item.id}
              item={item}
              provider={provider}
              providerLabel={providerLabel}
            />
          );
        }
        if (item.kind === "commandExecution") {
          return <CommandItem key={item.id} item={item} />;
        }
        if (item.kind === "fileChange") {
          return (
            <FileChangeItem
              key={item.id}
              item={item}
              onApplyChange={onApplyChange}
              onShowDiff={onShowDiff}
            />
          );
        }
        if (item.kind === "plan") {
          return <PlanItem key={item.id} item={item} />;
        }
        if (item.kind === "reasoning") {
          return (
            <details className="agent-codex-reasoning" key={item.id}>
              <summary>
                <ActivityKindIcon kind="refresh" size={12} />
                <span>{tr(locale, "Thinking")}</span>
                <ChevronIcon size={9} down />
              </summary>
              <pre>{item.text}</pre>
            </details>
          );
        }
        if (item.kind === "error") {
          return (
            <div className="agent-codex-error" key={item.id}>
              <ActivityKindIcon kind="clock" size={13} />
              <span>{item.text}</span>
            </div>
          );
        }
        return <ToolItem key={item.id} item={item} />;
      })}
    </div>
  );
}
