import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { coreRequest, saveFileDialog } from "../core/client";
import type { CoreError, DebugBreakpoint, DebugSessionSnapshot, SaveDocumentResult, TextChange } from "../core/types";
import type { ResizeKind } from "../hooks/useResizableLayout";
import type { DemoDocSnapshot } from "../types";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor";
import {
  BreakpointIcon,
  FileGlyph,
  PauseIcon,
  PlayIcon,
  StepInIcon,
  StepOutIcon,
  StepOverIcon,
  StopIcon,
} from "./Icons";
import { ResizeHandle } from "./ResizeHandle";
import { tr, useUiLocale } from "../i18n";

export interface CodeCanvasHandle {
  flush: () => Promise<void>;
  save: () => Promise<void>;
  saveAs: () => Promise<void>;
  focus: () => void;
  find: () => void;
  requestMeasure: () => void;
  revealLine: (line: number) => void;
  getSnapshot: () => {
    content: string;
    dirty: boolean;
    cursorLine: number;
    cursorCol: number;
  };
}

interface CodeCanvasProps {
  isDemo: boolean;
  fileName: string | null;
  filePath: string | null;
  pathText: string;
  language: string;
  initialContent: string;
  initialDirty: boolean;
  lineOffset: number;
  initialCursorLine: number;
  initialCursorCol: number;
  docId: number | null;
  initialRevision: number;
  debugSourcePath: string | null;
  debugBreakpoints: DebugBreakpoint[];
  debugExecutionLine: number | null;
  onToggleBreakpoint: (line: number) => void;
  consoleOpen: boolean;
  consoleNode: ReactNode;
  editorFontSize: number;
  editorFontFamily: string;
  editorLineHeight: number;
  editorTabSize: number;
  editorRenderWhitespace: boolean;
  editorMinimap: boolean;
  editorWordWrap: boolean;
  editorLigatures: boolean;
  editorFontSmoothing: boolean;
  editorBreadcrumbs: boolean;
  editorAutoSave: string;
  editorTrimWhitespace: boolean;
  onEditorFontSizeReset?: () => void;
  onToggleConsole: () => void;
  onRunCommand: () => void;
  debugSession: DebugSessionSnapshot | null;
  onDebugStart: () => void;
  onDebugContinue: () => void;
  onDebugPause: () => void;
  onDebugStepOver: () => void;
  onDebugStepIn: () => void;
  onDebugStepOut: () => void;
  onDebugStop: () => void;
  onOpenFileDialog: () => void;
  onOpenFolderDialog: () => void;
  onPersistDemo: (snapshot: DemoDocSnapshot) => void;
  onDocumentSaved: (result: SaveDocumentResult) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onToast: (message: string) => void;
  onStartResize: (kind: ResizeKind, event: PointerEvent) => void;
}

const LANGUAGE_LABELS: Record<string, string> = {
  typescript: "TypeScript",
  tsx: "TypeScript",
  javascript: "JavaScript",
  rust: "Rust",
  json: "JSON",
  markdown: "Markdown",
  plaintext: "Plain",
};

function directoryOf(path: string | null): string | null {
  if (!path) return null;
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index > 0 ? normalized.slice(0, index) : null;
}

export const CodeCanvas = forwardRef<CodeCanvasHandle, CodeCanvasProps>(function CodeCanvas(
  {
    isDemo,
    fileName,
    filePath,
    pathText,
    language,
    initialContent,
    initialDirty,
    lineOffset,
    initialCursorLine,
    initialCursorCol,
    docId,
    initialRevision,
    debugSourcePath,
    debugBreakpoints,
    debugExecutionLine,
    onToggleBreakpoint,
    consoleOpen,
    consoleNode,
    editorFontSize,
    onEditorFontSizeReset,
    editorFontFamily,
    editorLineHeight,
    editorTabSize,
    editorRenderWhitespace,
    editorMinimap,
    editorWordWrap,
    editorLigatures,
    editorFontSmoothing,
    editorBreadcrumbs,
    editorAutoSave,
    editorTrimWhitespace,
    onToggleConsole,
    onRunCommand,
    debugSession,
    onDebugStart,
    onDebugContinue,
    onDebugPause,
    onDebugStepOver,
    onDebugStepIn,
    onDebugStepOut,
    onDebugStop,
    onOpenFileDialog,
    onOpenFolderDialog,
    onPersistDemo,
    onDocumentSaved,
    onDirtyChange,
    onToast,
    onStartResize,
  },
  ref,
) {
  const locale = useUiLocale();
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const [dirty, setDirty] = useState(initialDirty);
  const [editTick, setEditTick] = useState(0);
  const debugActive = Boolean(debugSession?.sessionId);
  const dirtyRef = useRef(initialDirty);
  const [cursor, setCursor] = useState({
    line: initialCursorLine,
    col: initialCursorCol,
  });
  const cursorRef = useRef(cursor);
  const latestContentRef = useRef(initialContent);
  const revisionRef = useRef(initialRevision);
  const queueRef = useRef<TextChange[][]>([]);
  const drainingRef = useRef(false);
  const waitersRef = useRef<Array<() => void>>([]);

  const isDemoRef = useRef(isDemo);
  const lineOffsetRef = useRef(lineOffset);
  const fileNameRef = useRef(fileName);
  const filePathRef = useRef(filePath);
  const docIdRef = useRef(docId);
  const trimWhitespaceRef = useRef(editorTrimWhitespace);
  trimWhitespaceRef.current = editorTrimWhitespace;
  const persistRef = useRef(onPersistDemo);
  const savedRef = useRef(onDocumentSaved);
  const dirtyChangeRef = useRef(onDirtyChange);
  const toastRef = useRef(onToast);
  isDemoRef.current = isDemo;
  fileNameRef.current = fileName;
  filePathRef.current = filePath;
  docIdRef.current = docId;
  persistRef.current = onPersistDemo;
  savedRef.current = onDocumentSaved;
  dirtyChangeRef.current = onDirtyChange;
  toastRef.current = onToast;

  const markDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirty((prev) => (prev === value ? prev : value));
    dirtyChangeRef.current?.(value);
  }, []);

  const notifyIdle = useCallback(() => {
    if (drainingRef.current || queueRef.current.length > 0) return;
    const waiters = waitersRef.current;
    waitersRef.current = [];
    for (const resolve of waiters) resolve();
  }, []);

  const drainQueue = useCallback(async () => {
    if (drainingRef.current) return;
    if (queueRef.current.length === 0) {
      notifyIdle();
      return;
    }
    drainingRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        const changes = queueRef.current.shift()!;
        const id = docIdRef.current;
        if (id === null) continue;
        try {
          const response = await coreRequest({
            method: "documentApplyEdits",
            params: {
              docId: id,
              baseRevision: revisionRef.current,
              changes,
            },
          });
          if (response.kind === "editApplied") {
            revisionRef.current = response.data.revision;
          }
        } catch (error) {
          const coreError = error as CoreError;
          toastRef.current(`Document sync failed: ${coreError.message ?? String(error)}`);
        }
      }
    } finally {
      drainingRef.current = false;
      if (queueRef.current.length > 0) {
        void drainQueue();
      } else {
        notifyIdle();
      }
    }
  }, [notifyIdle]);

  const flush = useCallback(async () => {
    while (drainingRef.current || queueRef.current.length > 0) {
      await new Promise<void>((resolve) => {
        waitersRef.current.push(resolve);
        if (!drainingRef.current && queueRef.current.length === 0) resolve();
      });
    }
  }, []);

  const handleChanges = useCallback(
    (changes: TextChange[], content: string) => {
      latestContentRef.current = content;
      markDirty(true);
      setEditTick((value) => value + 1);
      if (isDemoRef.current) {
        persistRef.current({
          content,
          dirty: true,
          cursorLine: cursorRef.current.line,
          cursorCol: cursorRef.current.col,
        });
      } else if (docIdRef.current !== null) {
        queueRef.current.push(changes);
        void drainQueue();
      }
    },
    [drainQueue, markDirty],
  );

  const handleCursor = useCallback(
    (line: number, col: number, content: string) => {
      latestContentRef.current = content;
      cursorRef.current = { line, col };
      setCursor((prev) => (prev.line === line && prev.col === col ? prev : { line, col }));
      if (isDemoRef.current) {
        persistRef.current({
          content,
          dirty: dirtyRef.current,
          cursorLine: line,
          cursorCol: col,
        });
      }
    },
    [],
  );

  const saveAsInternal = useCallback(async () => {
    if (isDemoRef.current) {
      toastRef.current("Demo files stay in the preview workspace; open a folder to save to disk");
      return;
    }
    const id = docIdRef.current;
    if (id === null) return;
    const path = await saveFileDialog(fileNameRef.current, directoryOf(filePathRef.current));
    if (!path) return;
    await flush();
    try {
      const response = await coreRequest({
        method: "documentSaveAs",
        params: { docId: id, path },
      });
      if (response.kind === "saved") {
        markDirty(false);
        savedRef.current(response.data);
        toastRef.current(`Saved as ${response.data.name}`);
      }
    } catch (error) {
      const coreError = error as CoreError;
      toastRef.current(`Save failed: ${coreError.message ?? String(error)}`);
    }
  }, [flush, markDirty]);

  const saveInternal = useCallback(async () => {
    if (trimWhitespaceRef.current) {
      editorRef.current?.trimTrailingWhitespace();
    }
    await flush();
    if (isDemoRef.current) {
      markDirty(false);
      persistRef.current({
        content: latestContentRef.current,
        dirty: false,
        cursorLine: cursorRef.current.line,
        cursorCol: cursorRef.current.col,
      });
      toastRef.current(`Saved ${fileNameRef.current ?? "file"}`);
      return;
    }
    const id = docIdRef.current;
    if (id === null) return;
    if (!filePathRef.current) {
      await saveAsInternal();
      return;
    }
    try {
      const response = await coreRequest({ method: "documentSave", params: { docId: id } });
      if (response.kind === "saved") {
        markDirty(false);
        savedRef.current(response.data);
        toastRef.current(`Saved ${response.data.name}`);
      }
    } catch (error) {
      const coreError = error as CoreError;
      if (coreError.code === "needsPath") {
        await saveAsInternal();
      } else {
        toastRef.current(`Save failed: ${coreError.message ?? String(error)}`);
      }
    }
  }, [flush, markDirty, saveAsInternal]);

  useEffect(() => {
    if (editorAutoSave !== "afterDelay" || !dirty || isDemoRef.current) return;
    const timer = window.setTimeout(() => {
      void saveInternal();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [dirty, editTick, editorAutoSave, saveInternal]);

  const handleEditorBlur = useCallback(() => {
    if (editorAutoSave === "onFocusChange" && dirtyRef.current && !isDemoRef.current) {
      void saveInternal();
    }
  }, [editorAutoSave, saveInternal]);

  useImperativeHandle(
    ref,
    () => ({
      flush,
      save: saveInternal,
      saveAs: saveAsInternal,
      focus: () => editorRef.current?.focus(),
      find: () => editorRef.current?.openSearch(),
      requestMeasure: () => editorRef.current?.requestMeasure(),
      revealLine: (line: number) => editorRef.current?.revealLine(line, lineOffsetRef.current),
      getSnapshot: () => ({
        content: latestContentRef.current,
        dirty: dirtyRef.current,
        cursorLine: cursorRef.current.line,
        cursorCol: cursorRef.current.col,
      }),
    }),
    [flush, saveAsInternal, saveInternal],
  );

  const languageLabel = useMemo(
    () => LANGUAGE_LABELS[language] ?? (language ? language[0].toUpperCase() + language.slice(1) : "Plain"),
    [language],
  );

  const editedLabel = !fileName ? "" : dirty ? tr(locale, "Unsaved") : isDemo ? tr(locale, "Edited 2m ago") : "";
  const breadcrumbParts = useMemo(() => {
    const raw = (pathText || fileName || "").replace(/\\/g, "/").split("/").filter(Boolean);
    const parts = raw.length > 0 ? raw : fileName ? [fileName] : [];
    return parts.length > 5 ? ["…", ...parts.slice(-4)] : parts;
  }, [fileName, pathText]);

  return (
    <div
      className="code-canvas"
      onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "0" && onEditorFontSizeReset) { event.preventDefault(); onEditorFontSizeReset(); } }}
      data-canvas="1">
      <div className="filebar">
        <div className="filebar-left">
          <span className="filebar-glyph">
            {fileName ? <FileGlyph name={fileName} /> : <FileGlyph name="untitled.ts" />}
          </span>
          <span className="filebar-name">{fileName ?? tr(locale, "No file open")}</span>
          {editedLabel && <span className="filebar-edited">{editedLabel}</span>}
          <span className="filebar-path">{fileName ? pathText : tr(locale, "Open a file or folder to begin")}</span>
        </div>
        <div className="filebar-controls code-compile-toolbar" aria-label="Compile, run and debug controls">
          <button type="button" className="run-button" title={tr(locale, "Run command")} onClick={onRunCommand}>
            <PlayIcon size={11} />
            <span>{tr(locale, "Run")}</span>
          </button>
          <div className="debug-tools" role="group" aria-label="Debug controls">
            <button
              type="button"
              className="debug-tool debug-tool-breakpoint"
              title={tr(locale, "Toggle breakpoint (F9)")}
              aria-label="Toggle breakpoint"
              disabled={!fileName}
              onClick={() => {
                if (fileName) onToggleBreakpoint(cursor.line + 1 + lineOffset);
              }}
            >
              <BreakpointIcon size={11} />
            </button>
            <button
              type="button"
              className="debug-tool"
              title={debugActive ? tr(locale, "Continue (F5)") : tr(locale, "Start debugging (F5)")}
              aria-label={debugActive ? "Continue" : "Start debugging"}
              onClick={debugActive ? onDebugContinue : onDebugStart}
            >
              <PlayIcon size={11} />
            </button>
            <button type="button" className="debug-tool" title={tr(locale, "Pause (F6)")} aria-label="Pause" disabled={!debugActive} onClick={onDebugPause}>
              <PauseIcon size={11} />
            </button>
            <button type="button" className="debug-tool" title={tr(locale, "Step over (F10)")} aria-label="Step over" disabled={!debugActive} onClick={onDebugStepOver}>
              <StepOverIcon size={11} />
            </button>
            <button type="button" className="debug-tool" title={tr(locale, "Step into (F11)")} aria-label="Step into" disabled={!debugActive} onClick={onDebugStepIn}>
              <StepInIcon size={11} />
            </button>
            <button type="button" className="debug-tool" title={tr(locale, "Step out (Shift+F11)")} aria-label="Step out" disabled={!debugActive} onClick={onDebugStepOut}>
              <StepOutIcon size={11} />
            </button>
            <button type="button" className="debug-tool is-stop" title={tr(locale, "Stop (Shift+F5)")} aria-label="Stop" disabled={!debugActive} onClick={onDebugStop}>
              <StopIcon size={10} />
            </button>
          </div>
        </div>
      </div>

      <div className="code-body">
        <div className="editor-area">
          {editorBreadcrumbs && fileName && (
            <div className="editor-breadcrumbs" aria-label="Editor breadcrumbs">
              {breadcrumbParts.map((part, index) => (
                <span key={`${part}-${index}`} className={index === breadcrumbParts.length - 1 ? "is-current" : ""}>
                  {index > 0 && <i>/</i>}
                  {part}
                </span>
              ))}
              <span className="editor-breadcrumb-language">{languageLabel}</span>
            </div>
          )}
          {fileName ? (
            <CodeEditor
              ref={editorRef}
              content={initialContent}
              language={language}
              lineOffset={lineOffset}
              cursorLine={initialCursorLine}
              cursorCol={initialCursorCol}
              debugSourcePath={debugSourcePath}
              debugBreakpoints={debugBreakpoints}
              debugExecutionLine={debugExecutionLine}
              isDemoGuard={isDemo && fileName === "auth.controller.ts"}
              onToggleBreakpoint={onToggleBreakpoint}
              fontSize={editorFontSize}
              onEditorFontSizeReset={onEditorFontSizeReset}
              fontFamily={editorFontFamily}
              lineHeight={editorLineHeight}
              tabSize={editorTabSize}
              renderWhitespace={editorRenderWhitespace}
              minimap={editorMinimap}
              wordWrap={editorWordWrap}
              ligatures={editorLigatures}
              fontSmoothing={editorFontSmoothing}
              onChanges={handleChanges}
              onBlur={handleEditorBlur}
              onCursor={handleCursor}
            />
          ) : (
            <div className="editor-empty">
              <div className="editor-empty-title">{tr(locale, "Ready when you are")}</div>
              <div className="editor-empty-sub">{tr(locale, "Open a file, open a folder, or press Ctrl+O to start")}</div>
              <div className="editor-empty-actions">
                <button type="button" className="pill-button" onClick={onOpenFileDialog}>
                  {tr(locale, "Open file")}
                </button>
                <button type="button" className="pill-button is-primary" onClick={onOpenFolderDialog}>
                  {tr(locale, "Open folder")}
                </button>
              </div>
            </div>
          )}
        </div>

        {consoleOpen && (
          <>
            <ResizeHandle
              kind="console"
              direction="vertical"
              onStart={onStartResize}
              title="Resize console"
            />
            {consoleNode}
          </>
        )}
      </div>

      <div className="editor-status">
        <div className="editor-status-left">
          <span>
            Ln {cursor.line + 1 + lineOffset}, Col {cursor.col + 1}
          </span>
          <span>Spaces: 2</span>
          <span>{languageLabel}</span>
          <span>UTF-8</span>
        </div>
        <div className="editor-status-right">
          <span className="status-tests">✓ 12 / 12 tests</span>
          <span className="status-branch">
            <i className="status-dot" />
            main
          </span>
          <span>3 changes</span>
          <button
            type="button"
            className={`console-toggle ${consoleOpen ? "is-open" : ""}`}
            onClick={onToggleConsole}
          >
            Console {consoleOpen ? "▾" : "▸"}
          </button>
        </div>
      </div>
    </div>
  );
});
