import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { AppMode } from "../types";
import type { ResizeKind } from "../hooks/useResizableLayout";
import { ResizeHandle } from "./ResizeHandle";
import { PaperclipIcon, SendUpIcon } from "./Icons";

interface ReplySeed {
  text: string;
  nonce: number;
}

interface ReplyBoxProps {
  mode: AppMode;
  activeFileName: string;
  seed: ReplySeed | null;
  onSend: (text: string) => void;
  onStartResize: (kind: ResizeKind, event: PointerEvent) => void;
}

export function ReplyBox({ mode, activeFileName, seed, onSend, onStartResize }: ReplyBoxProps) {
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
        ? "Ship it to everyone, or behind the safa..."
        : "W1 · Auth API";

  const hint =
    mode === "code"
      ? "Reply or tell Lumina what to change…"
      : mode === "agent"
        ? "Reply in your own words, or pick an option..."
        : "Reply to W1 or tell the lead what to change…";

  const send = () => {
    const text = value.trim();
    if (!text) return;
    onSend(text);
    setValue("");
    inputRef.current?.focus();
  };

  return (
    <section className="reply-area" aria-label="Reply">
      <ResizeHandle kind="reply" direction="vertical" onStart={onStartResize} title="Resize reply" />
      <div className="reply-card">
        <div className="reply-to">
          <span>Replying to: </span>
          <strong>{entity}</strong>
        </div>
        <div className="reply-row">
          <button
            type="button"
            className="reply-icon-button"
            aria-label="Add attachment"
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
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
          />
          <button type="button" className="reply-send-button" aria-label="Send reply" onClick={send}>
            <SendUpIcon size={12} />
          </button>
        </div>
      </div>
    </section>
  );
}


