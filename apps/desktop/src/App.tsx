import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  bootstrap,
  coreRequest,
  pickFile,
  pickFolder,
  subscribeTerminal,
} from "./core/client";
import type {
  CoreError,
  DocumentSnapshot,
  LayoutSettings,
  SaveDocumentResult,
  WorkspaceSnapshot,
} from "./core/types";
import { DEMO_FILES } from "./data/demo";
import { DEFAULT_LAYOUT, useResizableLayout } from "./hooks/useResizableLayout";
import type { AppMode, DemoDocSnapshot } from "./types";
import { AgentView } from "./components/AgentView";
import { CenterFooter } from "./components/CenterFooter";
import { CodeCanvas, type CodeCanvasHandle } from "./components/CodeCanvas";
import { Composer } from "./components/Composer";
import { ConsoleDrawer } from "./components/ConsoleDrawer";
import { DetailPanel } from "./components/DetailPanel";
import { OrchestrateView } from "./components/OrchestrateView";
import { ReplyBox } from "./components/ReplyBox";
import { ResizeHandle } from "./components/ResizeHandle";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";

const EDITOR_DEFAULT_FONT = 14;

function directoryOf(path: string | null): string | null {
  if (!path) return null;
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index > 0 ? normalized.slice(0, index) : null;
}

function inferLanguageFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tsx")) return "tsx";
  if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".cts")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "javascript";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".toml")) return "toml";
  return "plaintext";
}

function languageDisplayLabel(language: string): string {
  switch (language) {
    case "typescript":
    case "tsx":
      return "TypeScript";
    case "javascript":
      return "JavaScript";
    case "rust":
      return "Rust";
    case "json":
      return "JSON";
    case "markdown":
      return "Markdown";
    case "html":
      return "HTML";
    case "css":
      return "CSS";
    case "python":
      return "Python";
    case "toml":
      return "TOML";
    default:
      return "Plain";
  }
}

export function App() {
  const [mode, setMode] = useState<AppMode>("code");
  const [layout, setLayout] = useState<LayoutSettings>({ ...DEFAULT_LAYOUT });
  const [search, setSearch] = useState("");
  const [selectedDemoFile, setSelectedDemoFile] = useState("auth.controller.ts");
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [activeRealDoc, setActiveRealDoc] = useState<DocumentSnapshot | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [terminalOutput, setTerminalOutput] = useState("");
  const [terminalRunning, setTerminalRunning] = useState(false);
  const [editorFontSize, setEditorFontSize] = useState(EDITOR_DEFAULT_FONT);
  const [toast, setToast] = useState<string | null>(null);
  const [detailTabs, setDetailTabs] = useState<Record<AppMode, number>>({
    code: 0,
    agent: 0,
    orchestrate: 0,
  });
  const [replySeed, setReplySeed] = useState<{ text: string; nonce: number } | null>(null);
  const [settingsReady, setSettingsReady] = useState(false);

  const demoDocsRef = useRef<Map<string, DemoDocSnapshot>>(new Map());
  const codeCanvasRef = useRef<CodeCanvasHandle | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const settingsReadyRef = useRef(false);
  const terminalBufferRef = useRef("");
  const terminalFrameRef = useRef<number | null>(null);
  const terminalRunningRef = useRef(false);
  const workspaceRef = useRef<WorkspaceSnapshot | null>(null);
  const activeDocRef = useRef<DocumentSnapshot | null>(null);
  workspaceRef.current = workspace;
  activeDocRef.current = activeRealDoc;

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const saveSettings = useCallback((nextLayout: LayoutSettings) => {
    if (!settingsReadyRef.current) return;
    void coreRequest({
      method: "settingsSet",
      params: { settings: { layout: nextLayout } },
    }).catch(() => {
      // Layout persistence is best-effort and must never block editing.
    });
  }, []);

  const commitLayout = useCallback(
    (next: LayoutSettings) => {
      setLayout(next);
      saveSettings(next);
    },
    [saveSettings],
  );

  const { shellRef, effective, startResize } = useResizableLayout(layout, commitLayout);

  const demoMode = !workspace && !activeRealDoc;
  const demoDef = DEMO_FILES[selectedDemoFile] ?? DEMO_FILES["auth.controller.ts"];
  const demoSnapshot = demoMode ? demoDocsRef.current.get(selectedDemoFile) : undefined;

  const fileName = demoMode
    ? demoDef.name
    : activeRealDoc?.name ?? null;
  const filePath = demoMode ? null : activeRealDoc?.path ?? null;
  const pathText = demoMode ? demoDef.path : activeRealDoc?.path ?? "";
  const language = demoMode ? demoDef.language : activeRealDoc?.language ?? "plaintext";
  const initialContent = demoMode
    ? demoSnapshot?.content ?? demoDef.content
    : activeRealDoc?.content ?? "";
  const initialDirty = demoMode ? demoSnapshot?.dirty ?? false : false;
  const lineOffset = demoMode ? demoDef.lineOffset : 0;
  const initialCursorLine = demoMode ? demoSnapshot?.cursorLine ?? demoDef.cursorLine : 0;
  const initialCursorCol = demoMode ? demoSnapshot?.cursorCol ?? demoDef.cursorCol : 0;
  const docId = demoMode ? null : activeRealDoc?.docId ?? null;
  const revision = activeRealDoc?.revision ?? 0;
  const canvasKey = demoMode
    ? `demo:${selectedDemoFile}`
    : activeRealDoc
      ? `real:${activeRealDoc.docId}`
      : "empty";

  const appendTerminal = useCallback((text: string) => {
    terminalBufferRef.current += text;
    if (terminalFrameRef.current !== null) return;
    terminalFrameRef.current = requestAnimationFrame(() => {
      terminalFrameRef.current = null;
      const chunk = terminalBufferRef.current;
      terminalBufferRef.current = "";
      if (!chunk) return;
      setTerminalOutput((prev) => {
        const next = prev + chunk;
        return next.length > 240_000 ? next.slice(next.length - 240_000) : next;
      });
    });
  }, []);

  const setTerminalRunningSafe = useCallback((value: boolean) => {
    terminalRunningRef.current = value;
    setTerminalRunning(value);
  }, []);

  const runTerminalCommand = useCallback(
    async (command: string) => {
      const cmd = command.trim();
      if (!cmd) return;
      setConsoleOpen(true);
      if (terminalRunningRef.current) {
        appendTerminal("[提示] 已有命令正在运行，请等待其完成。\n");
        return;
      }
      setTerminalRunningSafe(true);
      appendTerminal(`❯ ${cmd}\n`);
      const cwd = workspaceRef.current?.root ?? directoryOf(activeDocRef.current?.path ?? null);
      try {
        await coreRequest({
          method: "terminalRun",
          params: { cwd, command: cmd },
        });
      } catch (error) {
        setTerminalRunningSafe(false);
        const coreError = error as CoreError;
        appendTerminal(`[错误] ${coreError.message ?? String(error)}\n`);
      }
    },
    [appendTerminal, setTerminalRunningSafe],
  );

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void subscribeTerminal((event) => {
      if (event.done) {
        setTerminalRunningSafe(false);
        if (event.exitCode !== null && event.exitCode !== 0) {
          appendTerminal(`\n[进程已退出，退出码 ${event.exitCode}]\n`);
        } else {
          appendTerminal("\n");
        }
      } else if (event.line !== null) {
        appendTerminal(`${event.line}\n`);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
      if (terminalFrameRef.current !== null) {
        cancelAnimationFrame(terminalFrameRef.current);
        terminalFrameRef.current = null;
      }
    };
  }, [appendTerminal, setTerminalRunningSafe]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const boot = await bootstrap();
        if (cancelled) return;
        const initialMode = boot.initialMode?.toLowerCase();
        if (initialMode === "code" || initialMode === "agent" || initialMode === "orchestrate") {
          setMode(initialMode);
        }
        if (boot.initialConsoleOpen) setConsoleOpen(true);

        const settingsResponse = await coreRequest({ method: "settingsGet" });
        if (!cancelled && settingsResponse.kind === "settings") {
          setLayout(settingsResponse.data.layout);
        }
        settingsReadyRef.current = true;
        if (!cancelled) setSettingsReady(true);

        if (boot.initialPath) {
          try {
            const res = await coreRequest({
              method: "workspaceOpenFolder",
              params: { path: boot.initialPath },
            });
            if (!cancelled && res.kind === "workspace") {
              setWorkspace(res.data);
              setMode("code");
            }
          } catch {
            try {
              const res = await coreRequest({
                method: "documentOpen",
                params: { path: boot.initialPath },
              });
              if (!cancelled && res.kind === "document") {
                setActiveRealDoc(res.data);
                setMode("code");
              }
            } catch (error) {
              if (!cancelled) showToast((error as CoreError).message ?? String(error));
            }
          }
        }
      } catch (error) {
        if (!cancelled) showToast((error as CoreError).message ?? String(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  const flushCode = useCallback(async () => {
    await codeCanvasRef.current?.flush();
  }, []);

  const handleModeChange = useCallback((next: AppMode) => {
    setMode(next);
    if (next === "code") {
      requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
    }
  }, []);

  const handleSelectDemoFile = useCallback(
    async (name: string) => {
      await flushCode();
      if (!demoMode) {
        showToast("This is a demo link. Open the file from your real project tree.");
        return;
      }
      setSelectedDemoFile(name);
      setMode("code");
    },
    [demoMode, flushCode, showToast],
  );

  const openRealFile = useCallback(
    async (path: string) => {
      await flushCode();
      try {
        const response = await coreRequest({ method: "documentOpen", params: { path } });
        if (response.kind === "document") {
          setActiveRealDoc(response.data);
          setMode("code");
          requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
          showToast(`Opened ${response.data.name}`);
        }
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
      }
    },
    [flushCode, showToast],
  );

  const handleOpenFileDialog = useCallback(async () => {
    const path = await pickFile();
    if (path) await openRealFile(path);
  }, [openRealFile]);

  const handleOpenFolderDialog = useCallback(async () => {
    const path = await pickFolder();
    if (!path) return;
    try {
      const response = await coreRequest({
        method: "workspaceOpenFolder",
        params: { path },
      });
      if (response.kind === "workspace") {
        setWorkspace(response.data);
        setMode("code");
        showToast(`Opened ${response.data.name} / main`);
      }
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [showToast]);

  const handleNewFile = useCallback(async () => {
    await flushCode();
    try {
      const response = await coreRequest({ method: "documentNew" });
      if (response.kind === "document") {
        setActiveRealDoc(response.data);
        setMode("code");
        showToast(`Created ${response.data.name}`);
      }
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [flushCode, showToast]);

  const handleCloseDocument = useCallback(async () => {
    await flushCode();
    if (!activeRealDoc) return;
    try {
      await coreRequest({ method: "documentClose", params: { docId: activeRealDoc.docId } });
      setActiveRealDoc(null);
      showToast("Closed document");
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [activeRealDoc, flushCode, showToast]);

  const handleSave = useCallback(() => {
    void codeCanvasRef.current?.save();
  }, []);

  const handleDocumentSaved = useCallback((result: SaveDocumentResult) => {
    setActiveRealDoc((prev) =>
      prev && prev.docId === result.docId
        ? {
            ...prev,
            path: result.path,
            name: result.name,
            revision: result.revision,
            dirty: result.dirty,
            language: inferLanguageFromPath(result.path),
          }
        : prev,
    );
  }, []);

  const handlePersistDemo = useCallback(
    (snapshot: DemoDocSnapshot) => {
      demoDocsRef.current.set(selectedDemoFile, snapshot);
    },
    [selectedDemoFile],
  );

  const handleToggleConsole = useCallback(() => {
    setConsoleOpen((open) => !open);
  }, []);

  const handleRunCommand = useCallback(() => {
    void runTerminalCommand("cargo run");
  }, [runTerminalCommand]);

  const handleSegmentClick = useCallback((_kind: "tests" | "preview") => {
    setConsoleOpen(true);
  }, []);

  const handleOpenInCode = useCallback(() => {
    if (demoMode) setSelectedDemoFile("session.ts");
    setMode("code");
    setDetailTabs((prev) => ({ ...prev, code: 0 }));
    requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
  }, [demoMode]);

  const handleShowDiff = useCallback(() => {
    setMode("code");
    setDetailTabs((prev) => ({ ...prev, code: 1 }));
    requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
  }, []);

  const handleShowOrchestratePlan = useCallback(() => {
    setMode("orchestrate");
    setDetailTabs((prev) => ({ ...prev, orchestrate: 1 }));
  }, []);

  const handleApplyChange = useCallback(async () => {
    if (!demoMode) {
      showToast("Open session.ts in your workspace to apply this change.");
      return;
    }
    await flushCode();
    const current =
      demoDocsRef.current.get("session.ts")?.content ?? DEMO_FILES["session.ts"].content;
    if (!current.includes("export async function resolveSession")) {
      const patched =
        current +
        `\n\nexport async function resolveSession(session: Session | null) {\n  if (!session || session.expired) {\n    await revokeSession(session.id);\n    return null;\n  }\n  return session;\n}\n`;
      demoDocsRef.current.set("session.ts", {
        content: patched,
        dirty: true,
        cursorLine: 0,
        cursorCol: 0,
      });
    }
    setSelectedDemoFile("session.ts");
    setMode("code");
    setDetailTabs((prev) => ({ ...prev, code: 0 }));
    showToast("Applied expiry guard to session.ts");
    requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
  }, [demoMode, flushCode, showToast]);

  const handleQuickReply = useCallback((text: string) => {
    setReplySeed({ text, nonce: Date.now() });
  }, []);

  const handleReplySend = useCallback(
    (text: string) => {
      showToast(`Reply queued: ${text.slice(0, 38)}${text.length > 38 ? "…" : ""}`);
    },
    [showToast],
  );

  const handleComposerSend = useCallback(
    (text: string, currentMode: AppMode) => {
      const target = currentMode === "code" ? "Lumina" : currentMode === "agent" ? "Scout" : "Lumina Lead";
      showToast(`Sent to ${target}: ${text.slice(0, 42)}${text.length > 42 ? "…" : ""}`);
    },
    [showToast],
  );

  const projectsExpanded = effective.projectsHeight > 44;
  const handleToggleProjects = useCallback(() => {
    const next = { ...layout, projectsHeight: projectsExpanded ? 40 : 180 };
    setLayout(next);
    saveSettings(next);
  }, [layout, projectsExpanded, saveSettings]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (event.key === "F5") {
        event.preventDefault();
        void runTerminalCommand("cargo run");
        return;
      }
      if (event.key === "F7") {
        event.preventDefault();
        void runTerminalCommand("cargo build");
        return;
      }
      if (!mod) return;
      if (key === "s") {
        event.preventDefault();
        if (event.shiftKey) void codeCanvasRef.current?.saveAs();
        else void codeCanvasRef.current?.save();
      } else if (key === "o") {
        event.preventDefault();
        if (event.shiftKey) void handleOpenFolderDialog();
        else void handleOpenFileDialog();
      } else if (key === "p") {
        event.preventDefault();
        void handleOpenFileDialog();
      } else if (key === "n") {
        event.preventDefault();
        void handleNewFile();
      } else if (key === "w") {
        event.preventDefault();
        void handleCloseDocument();
      } else if (key === "k") {
        event.preventDefault();
        document.getElementById("lumina-search-input")?.focus();
      } else if (key === "j") {
        event.preventDefault();
        setConsoleOpen((open) => !open);
      } else if (key === "1" || key === "2" || key === "3") {
        event.preventDefault();
        handleModeChange(key === "1" ? "code" : key === "2" ? "agent" : "orchestrate");
      } else if (key === "=" || key === "+") {
        event.preventDefault();
        setEditorFontSize((value) => Math.min(30, value + 1));
      } else if (key === "-") {
        event.preventDefault();
        setEditorFontSize((value) => Math.max(9, value - 1));
      } else if (key === "0") {
        event.preventDefault();
        setEditorFontSize(EDITOR_DEFAULT_FONT);
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [
    handleCloseDocument,
    handleModeChange,
    handleNewFile,
    handleOpenFileDialog,
    handleOpenFolderDialog,
    runTerminalCommand,
  ]);

  const shellStyle = useMemo(
    () =>
      ({
        "--left-width": `${effective.leftWidth}px`,
        "--right-width": `${effective.rightWidth}px`,
        "--projects-height": `${effective.projectsHeight}px`,
        "--composer-height": `${effective.composerHeight}px`,
        "--reply-height": `${effective.replyHeight}px`,
        "--console-height": `${effective.consoleHeight}px`,
      }) as CSSProperties,
    [effective],
  );

  const workspaceName = workspace?.name ?? "Aurora";
  const contextName = fileName ?? "auth.controller.ts";

  return (
    <div className="app-shell" ref={shellRef} style={shellStyle} data-settings-ready={settingsReady ? "1" : "0"}>
      <Sidebar
        mode={mode}
        onModeChange={handleModeChange}
        search={search}
        onSearchChange={setSearch}
        demoMode={demoMode}
        workspace={workspace}
        selectedDemoFile={selectedDemoFile}
        selectedRealPath={activeRealDoc?.path ?? null}
        onSelectDemoFile={(name) => void handleSelectDemoFile(name)}
        onSelectRealFile={(path) => void openRealFile(path)}
        onOpenFileDialog={() => void handleOpenFileDialog()}
        onOpenFolderDialog={() => void handleOpenFolderDialog()}
        onToast={showToast}
        onStartResize={startResize}
        projectsExpanded={projectsExpanded}
        onToggleProjects={handleToggleProjects}
      />

      <main className="center-column">
        <TabBar
          mode={mode}
          onModeChange={handleModeChange}
          codeContextName={fileName}
          onOpenFileDialog={() => void handleOpenFileDialog()}
          onOpenFolderDialog={() => void handleOpenFolderDialog()}
          onToggleConsole={handleToggleConsole}
          onSave={handleSave}
          onOpenDemoFile={(name) => void handleSelectDemoFile(name)}
          onShowOrchestratePlan={handleShowOrchestratePlan}
          onToast={showToast}
        />

        <div className="center-content">
          <div className={`mode-pane code-pane ${mode === "code" ? "is-active" : ""}`}>
            <CodeCanvas
              key={canvasKey}
              ref={codeCanvasRef}
              isDemo={demoMode}
              fileName={fileName}
              filePath={filePath}
              pathText={pathText}
              language={language}
              initialContent={initialContent}
              initialDirty={initialDirty}
              lineOffset={lineOffset}
              initialCursorLine={initialCursorLine}
              initialCursorCol={initialCursorCol}
              docId={docId}
              initialRevision={revision}
              consoleOpen={consoleOpen}
              consoleNode={
                <ConsoleDrawer output={terminalOutput} running={terminalRunning} onRun={runTerminalCommand} />
              }
              editorFontSize={editorFontSize}
              onToggleConsole={handleToggleConsole}
              onRunCommand={handleRunCommand}
              onSegmentClick={handleSegmentClick}
              onOpenFileDialog={() => void handleOpenFileDialog()}
              onOpenFolderDialog={() => void handleOpenFolderDialog()}
              onPersistDemo={handlePersistDemo}
              onDocumentSaved={handleDocumentSaved}
              onToast={showToast}
              onStartResize={startResize}
            />
          </div>
          <div className={`mode-pane agent-pane ${mode === "agent" ? "is-active" : ""}`}>
            <AgentView />
          </div>
          <div className={`mode-pane orchestrate-pane ${mode === "orchestrate" ? "is-active" : ""}`}>
            <OrchestrateView onToast={showToast} />
          </div>
        </div>

        <Composer
          mode={mode}
          contextName={contextName}
          onSend={handleComposerSend}
          onToast={showToast}
          onStartResize={startResize}
        />

        <CenterFooter
          mode={mode}
          workspaceName={workspaceName}
          languageLabel={languageDisplayLabel(language)}
        />
      </main>

      <aside className="detail-column">
        <DetailPanel
          mode={mode}
          activeTab={detailTabs[mode]}
          onTabChange={(index) => setDetailTabs((prev) => ({ ...prev, [mode]: index }))}
          onApplyChange={() => void handleApplyChange()}
          onShowDiff={handleShowDiff}
          onQuickReply={handleQuickReply}
          onOpenInCode={handleOpenInCode}
          onToast={showToast}
        />
        <ReplyBox
          mode={mode}
          activeFileName={fileName ?? "auth.controller.ts"}
          seed={replySeed}
          onSend={handleReplySend}
          onStartResize={startResize}
        />
      </aside>

      <ResizeHandle kind="left" direction="horizontal" onStart={startResize} title="Resize sidebar" />
      <ResizeHandle kind="right" direction="horizontal" onStart={startResize} title="Resize detail" />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
