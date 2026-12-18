import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { AgentModel, AgentSessionSnapshot } from "../core/types";
import type { AppMode } from "../types";
import type { ResizeKind } from "../hooks/useResizableLayout";
import { ResizeHandle } from "./ResizeHandle";
import { ModelEffortControl } from "./ModelEffortControl";
import { PermissionControl } from "./PermissionControl";
import { ChevronIcon, FileGlyph, MicIcon, PaperclipIcon, ProviderIcon, SendUpIcon } from "./Icons";
import { tr, useUiLocale } from "../i18n";

interface ComposerProps {
  mode: AppMode;
  contextName: string;
  session: AgentSessionSnapshot | null;
  models: AgentModel[];
  selectedModel: string;
  selectedEffort: string;
  permissionMode: string;
  provider: string;
  providerLabel: string;
  onSelectModel: (model: string) => void;
  onSelectEffort: (effort: string) => void;
  onSelectPermissionMode: (mode: string) => void;
  onSend: (text: string, mode: AppMode) => void;
  onStop: () => void;
  busy?: boolean;
  onToast: (message: string) => void;
  onStartResize: (kind: ResizeKind, event: ReactPointerEvent) => void;
}

const HINTS: Record<AppMode, string> = {
  code: "Ask Lumina to edit this file, @ mention an agent, / for commands",
  agent: "Ask the selected agent anything. @ to mention files, / for commands",
  orchestrate: "Ask the lead, assign a worker, or type / for commands",
};

export function Composer({
  mode,
  contextName,
  session,
  models,
  selectedModel,
  selectedEffort,
  permissionMode,
  provider,
  providerLabel,
  onSelectModel,
  onSelectEffort,
  onSelectPermissionMode,
  onSend,
  onStop,
  busy = false,
  onToast,
  onStartResize,
}: ComposerProps) {
  const locale = useUiLocale();
  const [value, setValue] = useState("");
  const [micActive, setMicActive] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const isCode = mode === "code";
  const isAgent = mode === "agent";
  const isOrchestrate = mode === "orchestrate";
  const running = Boolean(session?.running) || busy;

  const send = () => {
    const text = value.trim();
    if (!text) return;
    onSend(text, mode);
    setValue("");
    inputRef.current?.focus();
  };

  return (
    <section className={`composer-band composer-${mode}`} aria-label="Lumina composer">
      <ResizeHandle kind="composer" direction="vertical" onStart={onStartResize} title="Resize composer" />
      <div className="composer-card">
        <textarea
          ref={inputRef}
          className="composer-input"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={tr(locale, HINTS[mode])}
          rows={1}
          spellCheck={false}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
        />
        <div className="composer-row">
          <div className="composer-left">
            <button
              type="button"
              className="composer-icon-button"
              aria-label={tr(locale, "Add context")}
              onClick={() => onToast(tr(locale, "Attach files, selections, or workspace context"))}
            >
              <PaperclipIcon size={15} />
            </button>
            <button
              type="button"
              className="context-chip"
              onClick={() => onToast(`Current context: ${contextName}`)}
            >
              {isCode ? <FileGlyph name={contextName} /> : isAgent ? <ProviderIcon provider={provider} label={providerLabel} size={18} plain /> : <i className="context-dot" />}
              <span>{isCode ? contextName : isAgent ? providerLabel : "Lumina Lead"}</span>
            </button>
          </div>
          <div className="composer-right">
            {isAgent || isOrchestrate ? (
              <PermissionControl
                className="composer-permission-control"
                provider={provider}
                providerLabel={providerLabel}
                value={permissionMode}
                onChange={onSelectPermissionMode}
              />
            ) : null}
            {isAgent || isOrchestrate ? (
              <ModelEffortControl
                models={models}
                selectedModel={selectedModel}
                selectedEffort={selectedEffort}
                provider={provider}
                providerLabel={providerLabel}
                onSelectModel={onSelectModel}
                onSelectEffort={onSelectEffort}
                className="composer-model-control"
              />
            ) : (
              <button
                type="button"
                className="model-picker"
                onClick={() => onToast("Model: Claude Opus 5.5 Med")}
              >
                <span>Claude Opus 5.5 Med</span>
                <ChevronIcon size={9} down />
              </button>
            )}
            <button
              type="button"
              className={`composer-icon-button ${micActive ? "is-active" : ""}`}
              aria-label={tr(locale, "Voice input")}
              onClick={() => {
                setMicActive((active) => !active);
                onToast(micActive ? "Voice input off" : "Voice input is not enabled in this preview");
              }}
            >
              <MicIcon size={14} />
            </button>
{(isAgent || isOrchestrate) && running ? (
              <button type="button" className="send-button is-stop" aria-label={`Stop ${providerLabel}`} onClick={onStop}>
                <span className="stop-square" />
              </button>
            ) : (
              <button type="button" className="send-button" aria-label={tr(locale, "Send message")} onClick={send}>
                <SendUpIcon size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
