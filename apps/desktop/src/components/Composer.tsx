import { useRef, useState, type PointerEvent } from "react";
import type { AppMode } from "../types";
import type { ResizeKind } from "../hooks/useResizableLayout";
import { ResizeHandle } from "./ResizeHandle";
import { ChevronIcon, FileGlyph, MicIcon, PaperclipIcon, SendUpIcon } from "./Icons";

interface ComposerProps {
  mode: AppMode;
  contextName: string;
  onSend: (text: string, mode: AppMode) => void;
  onToast: (message: string) => void;
  onStartResize: (kind: ResizeKind, event: PointerEvent) => void;
}

const HINTS: Record<AppMode, string> = {
  code: "Ask Lumina to edit this file, @ mention an agent, / for commands",
  agent: "Ask anything, @ to mention bots or files, / for commands",
  orchestrate: "Ask the lead, assign a worker, or type / for commands",
};

export function Composer({ mode, contextName, onSend, onToast, onStartResize }: ComposerProps) {
  const [value, setValue] = useState("");
  const [micActive, setMicActive] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const send = () => {
    const text = value.trim();
    if (!text) return;
    onSend(text, mode);
    setValue("");
    inputRef.current?.focus();
  };

  const isCode = mode === "code";

  return (
    <section className={`composer-band composer-${mode}`} aria-label="Lumina composer">
      <ResizeHandle kind="composer" direction="vertical" onStart={onStartResize} title="Resize composer" />
      <div className="composer-card">
        <textarea
          ref={inputRef}
          className="composer-input"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={HINTS[mode]}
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
              aria-label="Add context"
              onClick={() => onToast("Attach files, selections, or workspace context")}
            >
              <PaperclipIcon size={15} />
            </button>
            <button
              type="button"
              className="context-chip"
              onClick={() => onToast(`Current context: ${contextName}`)}
            >
              {isCode ? (
                <FileGlyph name={contextName} />
              ) : (
                <i className="context-dot" />
              )}
              <span>{isCode ? contextName : mode === "agent" ? "Scout" : "Lumina Lead"}</span>
            </button>
          </div>
          <div className="composer-right">
            <button
              type="button"
              className="model-picker"
              onClick={() => onToast("Model: Claude Opus 5.5 Med")}
            >
              <span>Claude Opus 5.5 Med</span>
              <ChevronIcon size={9} down />
            </button>
            <button
              type="button"
              className={`composer-icon-button ${micActive ? "is-active" : ""}`}
              aria-label="Voice input"
              onClick={() => {
                setMicActive((active) => !active);
                onToast(micActive ? "Voice input off" : "Voice input is not enabled in this preview");
              }}
            >
              <MicIcon size={14} />
            </button>
            <button type="button" className="send-button" aria-label="Send message" onClick={send}>
              <SendUpIcon size={13} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}


