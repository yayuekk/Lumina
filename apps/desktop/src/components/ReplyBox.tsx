import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent } from "react";
import type { AgentModel } from "../core/types";
import type { AppMode } from "../types";
import type { ResizeKind } from "../hooks/useResizableLayout";
import { ResizeHandle } from "./ResizeHandle";
import { ModelEffortControl } from "./ModelEffortControl";
import { PermissionControl } from "./PermissionControl";
import { FileGlyph, PaperclipIcon, SendUpIcon } from "./Icons";
import { resolveAgentChatStyle } from "../agentStyle";
import { tr, trf, useUiLocale } from "../i18n";

interface ReplySeed {
  text: string;
  nonce: number;
}

interface ReplyBoxProps {
  mode: AppMode;
  provider?: string;
  providerLabel?: string;
  models: AgentModel[];
  selectedModel: string;
  selectedEffort: string;
  permissionMode: string;
  onSelectModel: (model: string) => void;
  onSelectEffort: (effort: string) => void;
  onSelectPermissionMode: (mode: string) => void;
  activeFileName: string;
  seed: ReplySeed | null;
  onSend: (text: string) => void;
  onStartResize: (kind: ResizeKind, event: PointerEvent) => void;
  orchestrateEntity?: string;
}

export function ReplyBox({
  mode,
  provider = "codex",
  providerLabel = "Codex",
  models,
  selectedModel,
  selectedEffort,
  permissionMode,
  onSelectModel,
  onSelectEffort,
  onSelectPermissionMode,
  activeFileName,
  seed,
  onSend,
  onStartResize,
  orchestrateEntity,
}: ReplyBoxProps) {
  const locale = useUiLocale();
  const chatStyle = resolveAgentChatStyle(provider, providerLabel);
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!seed) return;
    setValue(seed.text);
    inputRef.current?.focus();
    const el = inputRef.current;
    if (el) {
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    }
  }, [seed]);

  const entity =
    mode === "code"
      ? activeFileName
      : mode === "agent"
        ? providerLabel
        : orchestrateEntity ?? "Lumina Lead";

  const hint =
    mode === "code"
      ? trf(locale, "Ask {provider} to edit this file, @ mention files, / for commands", {
          provider: providerLabel,
        })
      : mode === "agent"
        ? trf(locale, "Reply to {provider} in this chat…", { provider: providerLabel })
        : tr(locale, "Message the selected worker or Lumina Lead…");

  const send = () => {
    const text = value.trim();
    if (!text) return;
    onSend(text);
    setValue("");
    inputRef.current?.focus();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  if (mode === "code") {
    return (
      <section className="reply-area reply-code" aria-label={`${providerLabel} chat input`}>
        <ResizeHandle kind="reply" direction="vertical" onStart={onStartResize} title={tr(locale, "Resize chat input")} />
        <div className={`reply-card reply-code-card ${chatStyle === "claude-code" ? "is-claude-code" : "is-codex"}`}>
          <textarea
            ref={inputRef}
            className="reply-code-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={hint}
            rows={2}
            spellCheck={false}
            onKeyDown={onKeyDown}
          />
          <div className="reply-code-footer">
            <button
              type="button"
              className="reply-icon-button"
              aria-label={tr(locale, "Add attachment")}
              title={tr(locale, "Attach files or context")}
              onClick={() => inputRef.current?.focus()}
            >
              <PaperclipIcon size={14} />
            </button>
            <span className="reply-context-chip" title={activeFileName}>
              <FileGlyph name={activeFileName} />
              <span>{activeFileName}</span>
            </span>
            <span className="reply-footer-spacer" />
            <PermissionControl
              compact
              className="reply-permission-control"
              provider={provider}
              providerLabel={providerLabel}
              value={permissionMode}
              onChange={onSelectPermissionMode}
            />
            <ModelEffortControl
              compact
              showProviderIcon
              className="reply-model-control"
              models={models}
              selectedModel={selectedModel}
              selectedEffort={selectedEffort}
              provider={provider}
              providerLabel={providerLabel}
              onSelectModel={onSelectModel}
              onSelectEffort={onSelectEffort}
            />
            <button type="button" className="reply-send-button" aria-label={tr(locale, "Send reply")} title={tr(locale, "Send reply")} onClick={send}>
              <SendUpIcon size={13} />
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className={`reply-area reply-${mode}`} aria-label={tr(locale, "Reply")}>
      <ResizeHandle kind="reply" direction="vertical" onStart={onStartResize} title={tr(locale, "Resize reply")} />
      <div className="reply-card">
        <div className="reply-to">
          <span>{tr(locale, "Replying to: ")}</span>
          <strong>{entity}</strong>
        </div>
        <div className="reply-row">
          <button
            type="button"
            className="reply-icon-button"
            aria-label={tr(locale, "Add attachment")}
            onClick={() => inputRef.current?.focus()}
          >
            <PaperclipIcon size={13} />
          </button>
          <textarea
            ref={inputRef}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={hint}
            rows={1}
            spellCheck={false}
            onKeyDown={onKeyDown}
          />
          <button type="button" className="reply-send-button" aria-label={tr(locale, "Send reply")} onClick={send}>
            <SendUpIcon size={12} />
          </button>
        </div>
      </div>
    </section>
  );
}
