import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CoreRequest,
  CoreResponse,
  OrchestrateDesignPage,
} from "../core/types";
import { CopyIcon, FolderTreeIcon, SendUpIcon } from "./Icons";
import { tr, trf, useUiLocale } from "../i18n";

interface DesignSelection {
  tag: string;
  selector: string;
  text: string;
  html: string;
  styles: Record<string, string>;
}

interface DesignAnnotation extends DesignSelection {
  id: string;
  note: string;
}

function annotationPrompt(annotations: DesignAnnotation[]): string {
  return [
    "Design Mode context from the LUMINA browser preview.",
    "",
    ...annotations.flatMap((item, index) => [
      `## Element ${index + 1}: ${item.tag} (${item.selector})`,
      item.note.trim() ? `Requested change: ${item.note.trim()}` : "Requested change: match the surrounding design.",
      item.text.trim() ? `Visible text: ${item.text.trim()}` : "",
      "Computed styles:",
      "```css",
      ...Object.entries(item.styles).map(([key, value]) => `${key}: ${value};`),
      "```",
      "HTML:",
      "```html",
      item.html.slice(0, 2400),
      "```",
      "",
    ]),
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

export function OrchestrateDesign({
  runs,
  selectedRunId,
  selectedWorkerId,
  topicTitle,
  onOpenTopic,
  onRequest,
  onWorkerMessage,
  onSelectWorker,
  onToast,
}: {
  runs: import("../core/types").OrchestrateRun[];
  selectedRunId: string | null;
  selectedWorkerId: string | null;
  topicTitle?: string | null;
  onOpenTopic?: () => void;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onWorkerMessage: (runId: string, workerId: string, text: string) => Promise<void>;
  onSelectWorker: (runId: string, workerId: string | null) => void;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const [source, setSource] = useState("");
  const [inputMode, setInputMode] = useState<"url" | "html">("url");
  const [page, setPage] = useState<OrchestrateDesignPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [hoverTag, setHoverTag] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<DesignAnnotation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  const activeAnnotation = annotations.find((item) => item.id === activeId) ?? annotations[annotations.length - 1] ?? null;
  const activeRun = runs.find((run) => run.id === selectedRunId) ?? runs[0] ?? null;
  const activeWorker =
    activeRun?.workers.find((worker) => worker.id === selectedWorkerId) ?? activeRun?.workers[0] ?? null;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as {
        source?: string;
        type?: string;
        tag?: string;
        selector?: string;
        text?: string;
        html?: string;
        styles?: Record<string, string>;
      };
      if (!data || data.source !== "lumina-design") return;
      if (data.type === "hover") {
        setHoverTag(data.tag ?? null);
      } else if (data.type === "cancel") {
        setSelecting(false);
        setHoverTag(null);
      } else if (data.type === "select" && selecting && data.tag && data.selector) {
        const annotation: DesignAnnotation = {
          id: `design-${Date.now().toString(36)}-${annotations.length}`,
          tag: data.tag,
          selector: data.selector,
          text: data.text ?? "",
          html: data.html ?? "",
          styles: data.styles ?? {},
          note: "",
        };
        setAnnotations((previous) => [...previous, annotation]);
        setActiveId(annotation.id);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [annotations.length, selecting]);

  const load = async () => {
    if (loading || !source.trim()) {
      if (!source.trim()) onToast(tr(locale, "Enter a URL or HTML document first"));
      return;
    }
    setLoading(true);
    try {
      const response = await onRequest({
        method: "orchestrateDesignLoad",
        params:
          inputMode === "html"
            ? { url: null, html: source }
            : { url: source.trim(), html: null },
      });
      if (response?.kind === "orchestrateDesign") {
        setPage(response.data);
        setAnnotations([]);
        setActiveId(null);
        setSelecting(true);
        setHoverTag(null);
        if (response.data.error) onToast(response.data.error);
      }
    } finally {
      setLoading(false);
    }
  };

  const updateNote = (id: string, note: string) => {
    setAnnotations((previous) => previous.map((item) => (item.id === id ? { ...item, note } : item)));
  };

  const removeAnnotation = (id: string) => {
    setAnnotations((previous) => previous.filter((item) => item.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const sendToWorker = async () => {
    if (!annotations.length) {
      onToast(tr(locale, "Click an element in the preview first"));
      return;
    }
    if (!activeRun || !activeWorker) {
      onToast(tr(locale, "Select a worker in Fleet or Worker Chat first"));
      return;
    }
    await onWorkerMessage(activeRun.id, activeWorker.id, annotationPrompt(annotations));
    setAnnotations([]);
    setActiveId(null);
    onToast(trf(locale, "Design context sent to {id}", { id: activeWorker.id }));
  };

  const copyContext = async () => {
    if (!annotations.length) {
      onToast(tr(locale, "Nothing to copy yet"));
      return;
    }
    try {
      await navigator.clipboard?.writeText(annotationPrompt(annotations));
      onToast(tr(locale, "Design context copied"));
    } catch {
      onToast(tr(locale, "Clipboard is unavailable"));
    }
  };

  return (
    <div className="design-workspace">
      <div className="design-toolbar">
        <div className="design-mode-tabs">
          <button
            type="button"
            className={inputMode === "url" ? "is-active" : ""}
            onClick={() => setInputMode("url")}
          >
            URL
          </button>
          <button
            type="button"
            className={inputMode === "html" ? "is-active" : ""}
            onClick={() => setInputMode("html")}
          >
            HTML
          </button>
        </div>
        {inputMode === "url" ? (
          <input
            className="orch-input design-source-input"
            value={source}
            onChange={(event) => setSource(event.target.value)}
            placeholder={tr(locale, "Enter a URL or local HTML file path")}
            onKeyDown={(event) => {
              if (event.key === "Enter") void load();
            }}
          />
        ) : (
          <input
            className="orch-input design-source-input"
            value={source}
            onChange={(event) => setSource(event.target.value)}
            placeholder={tr(locale, "Paste an HTML snippet or document")}
          />
        )}
        <button type="button" className="small-button is-accent" disabled={loading} onClick={() => void load()}>
          {loading ? tr(locale, "Loading…") : tr(locale, "Load preview")}
        </button>
        <span className="design-toolbar-spacer" />
        <button
          type="button"
          className={`small-button ${selecting ? "is-accent" : ""}`}
          onClick={() => setSelecting((value) => !value)}
          title={tr(locale, "Toggle element picker (Esc cancels)")}
        >
          {selecting ? tr(locale, "Selecting element") : tr(locale, "Select element")}
        </button>
      </div>

      <div className="design-body">
        <div className="design-browser">
          <div className="design-browser-chrome">
            <span className="design-browser-dot" />
            <span className="design-browser-dot" />
            <span className="design-browser-dot" />
            <span className="design-browser-url">
              {page?.url || page?.title || tr(locale, "Design preview")}
            </span>
            <span className={`design-picker-state ${selecting ? "is-on" : ""}`}>
              {selecting
                ? hoverTag
                  ? `<${hoverTag}>`
                  : tr(locale, "Click an element")
                : tr(locale, "Picker off")}
            </span>
          </div>
          <div className="design-frame-wrap">
            {page ? (
              <iframe
                ref={frameRef}
                title={tr(locale, "Design Mode preview")}
                className="design-frame"
                sandbox="allow-scripts"
                srcDoc={page.html}
              />
            ) : (
              <div className="orch-empty-panel design-empty">
                <strong>{tr(locale, "Inspect any rendered UI")}</strong>
                <span>
                  {tr(locale, "Enter a local app URL, an HTML file path, or paste markup above. Nothing is preloaded until you choose a page.")}
                </span>
              </div>
            )}
          </div>
        </div>

        <aside className="design-inspector" aria-label={tr(locale, "Design annotations")}>
          <div className="orch-surface-head">
            <span>{tr(locale, "Annotations")}</span>
            <span>{annotations.length}</span>
          </div>
          <div className="design-annotations">
            {annotations.length === 0 && (
              <div className="design-hint">
                {tr(locale, "Hover the preview to highlight an element, then click it. Add an instruction for each element and send the batch to your selected worker.")}
              </div>
            )}
            {annotations.map((item, index) => (
              <article
                key={item.id}
                className={`design-annotation ${item.id === activeAnnotation?.id ? "is-active" : ""}`}
                onClick={() => setActiveId(item.id)}
              >
                <div className="design-annotation-head">
                  <strong>{index + 1}. &lt;{item.tag}&gt;</strong>
                  <code>{item.selector}</code>
                  <button
                    type="button"
                    aria-label={tr(locale, "Remove annotation")}
                    onClick={(event) => {
                      event.stopPropagation();
                      removeAnnotation(item.id);
                    }}
                  >
                    ×
                  </button>
                </div>
                <textarea
                  className="orch-textarea"
                  value={item.note}
                  onChange={(event) => updateNote(item.id, event.target.value)}
                  placeholder={tr(locale, "What should change on this element?")}
                  rows={2}
                  onClick={(event) => event.stopPropagation()}
                />
              </article>
            ))}
          </div>

          {activeAnnotation && (
            <div className="design-selected">
              <div className="orch-surface-head">
                <span>{tr(locale, "Element")}</span>
                <code>{activeAnnotation.tag}</code>
              </div>
              <dl className="design-props">
                {Object.entries(activeAnnotation.styles)
                  .slice(0, 12)
                  .map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
              </dl>
              <pre className="design-html">{activeAnnotation.html.slice(0, 1400)}</pre>
            </div>
          )}

          {topicTitle && onOpenTopic ? (
            <button
              type="button"
              className="design-topic-target"
              title={tr(locale, "Open linked topic")}
              onClick={onOpenTopic}
            >
              <FolderTreeIcon size={11} />
              <span>{tr(locale, "Target topic")}</span>
              <strong>{topicTitle}</strong>
            </button>
          ) : null}
          <div className="design-send-row">
            <span>
              {trf(locale, "Send to {worker}", {
                worker: activeWorker ? `${activeWorker.id} · ${activeWorker.name}` : tr(locale, "a worker"),
              })}
            </span>
            <div>
              <button type="button" className="small-button" onClick={() => void copyContext()}>
                <CopyIcon size={12} />
                {tr(locale, "Copy")}
              </button>
              <button
                type="button"
                className="small-button is-accent"
                disabled={!annotations.length || !activeWorker}
                onClick={() => void sendToWorker()}
              >
                <SendUpIcon size={11} />
                {tr(locale, "Send")}
              </button>
            </div>
          </div>
          {!activeWorker && activeRun?.workers.length ? (
            <div className="design-worker-picker">
              {activeRun.workers.map((worker) => (
                <button
                  key={worker.id}
                  type="button"
                  className="small-button"
                  onClick={() => onSelectWorker(activeRun.id, worker.id)}
                >
                  {worker.id} {worker.name}
                </button>
              ))}
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
