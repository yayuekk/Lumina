import type { AgentItem } from "../core/types";
import { ChevronIcon, FileGlyph } from "./Icons";
import { RichText } from "./RichText";
import { tr, useUiLocale } from "../i18n";

function DiffCode({ text }: { text: string }) {
  return (
    <pre className="claude-diff-code">
      {text.split("\n").map((line, index) => {
        const kind = line.startsWith("+") ? "add" : line.startsWith("−") || line.startsWith("-") ? "del" : "ctx";
        return (
          <span className={`claude-diff-line is-${kind}`} key={index}>
            {line || " "}
          </span>
        );
      })}
    </pre>
  );
}

function formatTimelineTime(item: AgentItem): string {
  if (item.createdAtMs && Number.isFinite(item.createdAtMs)) {
    return new Date(item.createdAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return item.threadId === "code-preview" ? "3:26 PM" : "Now";
}

export interface ClaudeTimelineProps {
  items: AgentItem[];
  providerLabel: string;
  onApplyChange?: () => void;
  onShowDiff?: () => void;
  className?: string;
}

export function ClaudeTimeline({
  items,
  providerLabel,
  onApplyChange,
  onShowDiff,
  className = "",
}: ClaudeTimelineProps) {
  const locale = useUiLocale();
  return (
    <div className={`claude-timeline ${className}`.trim()} data-chat-style="claude-code">
      {items.map((item) => {
        if (item.kind === "userMessage") {
          return (
            <div className="claude-timeline-row is-user" key={item.id}>
              <div className="claude-user-wrap">
                <time>{formatTimelineTime(item)}</time>
                <div className="claude-user-bubble">{item.text}</div>
              </div>
            </div>
          );
        }
        if (item.kind === "reasoning") {
          return (
            <details className="claude-thinking-row" key={item.id} open>
              <summary>
                <span className="claude-timeline-dot" />
                <span>{tr(locale, "Thinking")}</span>
                <ChevronIcon size={9} />
              </summary>
              <p>{item.text}</p>
            </details>
          );
        }
        if (item.kind === "commandExecution" || item.kind === "mcpToolCall") {
          const failed = item.status === "failed" || (item.exitCode !== null && item.exitCode !== 0);
          const input = item.command?.trim() ? item.command : item.text;
          const toolLabel = item.toolName ?? item.serverName ?? (item.kind === "mcpToolCall" ? "Tool" : "Bash");
          return (
            <details className="claude-tool-card" key={item.id} open data-status={item.status}>
              <summary className="claude-tool-head">
                <span className={`claude-timeline-dot ${failed ? "is-error" : "is-active"}`} />
                <strong>{toolLabel}</strong>
                <span className="claude-tool-title">{item.title}</span>
                <ChevronIcon size={9} />
              </summary>
              {(input || item.output) && (
                <div className="claude-tool-body">
                  {input && (
                    <div className="claude-tool-io">
                      <span className="claude-io-label">IN</span>
                      <pre>{input}</pre>
                    </div>
                  )}
                  {item.output && (
                    <div className="claude-tool-io">
                      <span className="claude-io-label">OUT</span>
                      <pre>{item.output}</pre>
                    </div>
                  )}
                </div>
              )}
            </details>
          );
        }
        if (item.kind === "fileChange") {
          return (
            <section className="claude-change-card" key={item.id}>
              <div className="claude-tool-head">
                <span className="claude-timeline-dot is-active" />
                <strong>{tr(locale, "Changes")}</strong>
                <span className="claude-tool-title">{item.title || tr(locale, "Review changed files")}</span>
                <span className="claude-change-count">{item.changes.length} files</span>
              </div>
              {item.changes.length > 0 && (
                <div className="claude-change-files">
                  {item.changes.map((change) => (
                    <div className="claude-change-file" key={`${change.path}-${change.kind}`}>
                      <div className="claude-change-file-head">
                        <FileGlyph name={change.path} />
                        <span className="claude-change-path">{change.path}</span>
                        <em>{change.kind}</em>
                      </div>
                      {change.diff && <DiffCode text={change.diff} />}
                    </div>
                  ))}
                </div>
              )}
              {(onApplyChange || onShowDiff) && (
                <div className="claude-change-actions">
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
            </section>
          );
        }
        if (item.kind === "plan") {
          return (
            <section className="claude-thinking-row" key={item.id}>
              <div className="claude-timeline-dot is-active" />
              <div>
                <strong>{item.title || tr(locale, "Plan")}</strong>
                <p>{item.text}</p>
              </div>
            </section>
          );
        }
        if (item.kind === "error") {
          return (
            <div className="claude-error-row" key={item.id}>
              <span className="claude-timeline-dot is-error" />
              <span>{item.text}</span>
            </div>
          );
        }
        return (
          <div className="claude-assistant-row" key={item.id}>
            <span className="claude-timeline-dot is-active" />
            <div>
              <strong>
                {item.threadId.startsWith("orca-worker") && item.title.trim()
                  ? item.title
                  : item.kind === "assistantMessage"
                    ? providerLabel
                    : item.title || tr(locale, "Activity")}
              </strong>
              <p>
                <RichText text={item.text || item.output || item.title} />
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
