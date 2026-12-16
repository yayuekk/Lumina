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
import { TabBar, type WorkspaceTabItem } from "./components/TabBar";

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
  const [demoTabs, setDemoTabs] = useState<string[]>(["auth.controller.ts"]);
  const [activeDemoFile, setActiveDemoFile] = useState<string | null>("auth.controller.ts");
  const [demoDirty, setDemoDirty] = useState<Record<string, boolean>>({});
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [realTabs, setRealTabs] = useState<DocumentSnapshot[]>([]);
  const [activeRealDocId, setActiveRealDocId] = useState<number | null>(null);
  const [hasRealEditors, setHasRealEditors] = useState(false);
  const [brightness, setBrightness] = useState(1);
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
  const realDocsRef = useRef<Map<number, DocumentSnapshot>>(new Map());
  const codeCanvasRef = useRef<CodeCanvasHandle | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const settingsReadyRef = useRef(false);
  const brightnessRef = useRef(1);
  const terminalBufferRef = useRef("");
  const terminalFrameRef = useRef<number | null>(null);
  const terminalRunningRef = useRef(false);
  const workspaceRef = useRef<WorkspaceSnapshot | null>(null);
  const activeDocRef = useRef<DocumentSnapshot | null>(null);
  const activeRealDocIdRef = useRef<number | null>(null);
  workspaceRef.current = workspace;
  activeRealDocIdRef.current = activeRealDocId;
  brightnessRef.current = brightness;

  const activeRealDoc = useMemo(
    () =>
      activeRealDocId === null
        ? null
        : realTabs.find((tab) => tab.docId === activeRealDocId) ?? null,
    [activeRealDocId, realTabs],
  );
  activeDocRef.current = activeRealDoc;

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const saveSettings = useCallback((nextLayout: LayoutSettings, nextBrightness = brightnessRef.current) => {
    if (!settingsReadyRef.current) return;
    void coreRequest({
      method: "settingsSet",
      params: { settings: { layout: nextLayout, brightness: nextBrightness } },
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

  const demoMode = !workspace && !hasRealEditors;
  const demoDef = activeDemoFile ? DEMO_FILES[activeDemoFile] ?? null : null;
  const demoSnapshot = demoMode && activeDemoFile ? demoDocsRef.current.get(activeDemoFile) : undefined;

  const fileName = demoMode
    ? demoDef?.name ?? null
    : activeRealDoc?.name ?? null;
  const filePath = demoMode ? null : activeRealDoc?.path ?? null;
  const pathText = demoMode ? demoDef?.path ?? "" : activeRealDoc?.path ?? "";
  const language = demoMode ? demoDef?.language ?? "plaintext" : activeRealDoc?.language ?? "plaintext";
  const initialContent = demoMode
    ? demoSnapshot?.content ?? demoDef?.content ?? ""
    : activeRealDoc?.content ?? "";
  const initialDirty = demoMode ? demoSnapshot?.dirty ?? false : activeRealDoc?.dirty ?? false;
  const lineOffset = demoMode ? demoDef?.lineOffset ?? 0 : 0;
  const initialCursorLine = demoMode ? demoSnapshot?.cursorLine ?? demoDef?.cursorLine ?? 0 : 0;
  const initialCursorCol = demoMode ? demoSnapshot?.cursorCol ?? demoDef?.cursorCol ?? 0 : 0;
  const docId = demoMode ? null : activeRealDoc?.docId ?? null;
  const revision = activeRealDoc?.revision ?? 0;
  const canvasKey = demoMode
    ? `demo:${activeDemoFile ?? "empty"}`
    : activeRealDoc
      ? `real:${activeRealDoc.docId}`
      : "real:empty";

  const activeTabId = demoMode
    ? activeDemoFile
      ? `demo:${activeDemoFile}`
      : null
    : activeRealDocId !== null
      ? `real:${activeRealDocId}`
      : null;

  const codeTabs = useMemo<WorkspaceTabItem[]>(
    () =>
      demoMode
        ? demoTabs.map((name) => ({
            id: `demo:${name}`,
            name,
            dirty: demoDirty[name] ?? demoDocsRef.current.get(name)?.dirty ?? false,
            path: null,
          }))
        : realTabs.map((tab) => ({
            id: `real:${tab.docId}`,
            name: tab.name,
            dirty: tab.dirty,
            path: tab.path,
          })),
    [demoDirty, demoMode, demoTabs, realTabs],
  );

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
          const nextBrightness = Math.min(1.2, Math.max(0.8, settingsResponse.data.brightness));
          brightnessRef.current = nextBrightness;
          setBrightness(nextBrightness);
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
              setHasRealEditors(true);
              setMode("code");
            }
          } catch {
            try {
              const res = await coreRequest({
                method: "documentOpen",
                params: { path: boot.initialPath },
              });
              if (!cancelled && res.kind === "document") {
                const doc = res.data;
                realDocsRef.current.set(doc.docId, doc);
                setHasRealEditors(true);
                setRealTabs((prev) => (prev.some((tab) => tab.docId === doc.docId) ? prev : [...prev, doc]));
                setActiveRealDocId(doc.docId);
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

  const syncActiveRealSnapshot = useCallback(async () => {
    const id = activeRealDocIdRef.current;
    if (id === null) return;
    await flushCode();
    const snapshot = codeCanvasRef.current?.getSnapshot();
    const current = realDocsRef.current.get(id);
    if (!snapshot || !current) return;
    realDocsRef.current.set(id, {
      ...current,
      content: snapshot.content,
      dirty: snapshot.dirty,
    });
  }, [flushCode]);

  const mergeLatestRealDocs = useCallback(
    (tabs: DocumentSnapshot[]) =>
      tabs.map((tab) => {
        const latest = realDocsRef.current.get(tab.docId);
        return latest ? { ...tab, ...latest } : tab;
      }),
    [],
  );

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
      setDemoTabs((prev) => (prev.includes(name) ? prev : [...prev, name]));
      setActiveDemoFile(name);
      setMode("code");
      requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
    },
    [demoMode, flushCode, showToast],
  );

  const openRealFile = useCallback(
    async (path: string) => {
      await syncActiveRealSnapshot();
      try {
        const response = await coreRequest({ method: "documentOpen", params: { path } });
        if (response.kind === "document") {
          const doc = response.data;
          realDocsRef.current.set(doc.docId, doc);
          setHasRealEditors(true);
          setRealTabs((prev) => {
            const next = prev.some((tab) => tab.docId === doc.docId)
              ? prev.map((tab) => (tab.docId === doc.docId ? doc : tab))
              : [...prev, doc];
            return mergeLatestRealDocs(next);
          });
          setActiveRealDocId(doc.docId);
          setMode("code");
          requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
          showToast(`Opened ${doc.name}`);
        }
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
      }
    },
    [mergeLatestRealDocs, showToast, syncActiveRealSnapshot],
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
        setHasRealEditors(true);
        setMode("code");
        showToast(`Opened ${response.data.name} / main`);
      }
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [showToast]);

  const handleNewFile = useCallback(async () => {
    await syncActiveRealSnapshot();
    try {
      const response = await coreRequest({ method: "documentNew" });
      if (response.kind === "document") {
        const doc = response.data;
        realDocsRef.current.set(doc.docId, doc);
        setHasRealEditors(true);
        setRealTabs((prev) => [...prev, doc]);
        setActiveRealDocId(doc.docId);
        setMode("code");
        requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
        showToast(`Created ${doc.name}`);
      }
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [showToast, syncActiveRealSnapshot]);

  const handleActivateTab = useCallback(
    async (tabId: string) => {
      if (tabId.startsWith("demo:")) {
        if (!demoMode) return;
        const name = tabId.slice(5);
        await flushCode();
        setActiveDemoFile(name);
        setMode("code");
        requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
        return;
      }
      if (!tabId.startsWith("real:")) return;
      const nextId = Number(tabId.slice(5));
      if (!Number.isFinite(nextId)) return;
      await syncActiveRealSnapshot();
      const nextTabs = mergeLatestRealDocs(realTabs);
      const target = nextTabs.find((tab) => tab.docId === nextId);
      if (!target) return;
      if (nextId === activeRealDocIdRef.current && target.path === null) {
        setActiveRealDocId(nextId);
        setMode("code");
        requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
        return;
      }
      let resolved = target;
      if (target.path) {
        try {
          const response = await coreRequest({ method: "documentOpen", params: { path: target.path } });
          if (response.kind === "document" && response.data.docId === nextId) {
            resolved = { ...target, ...response.data };
            realDocsRef.current.set(nextId, resolved);
          }
        } catch {
          // Keep the cached snapshot if the file cannot be reopened.
        }
      } else {
        const latest = realDocsRef.current.get(nextId);
        if (latest) resolved = { ...target, ...latest };
      }
      setRealTabs(nextTabs.map((tab) => (tab.docId === nextId ? resolved : tab)));
      setActiveRealDocId(nextId);
      setHasRealEditors(true);
      setMode("code");
      requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
    },
    [demoMode, flushCode, mergeLatestRealDocs, realTabs, syncActiveRealSnapshot],
  );

  const handleCloseTab = useCallback(
    async (tabId: string) => {
      if (tabId.startsWith("demo:")) {
        await flushCode();
        const name = tabId.slice(5);
        const index = demoTabs.indexOf(name);
        const nextTabs = demoTabs.filter((tab) => tab !== name);
        setDemoTabs(nextTabs);
        if (activeDemoFile === name) {
          const next = nextTabs[Math.min(index, nextTabs.length - 1)] ?? null;
          setActiveDemoFile(next);
        }
        setMode("code");
        requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
        return;
      }
      if (!tabId.startsWith("real:")) return;
      const closedId = Number(tabId.slice(5));
      if (!Number.isFinite(closedId)) return;
      await flushCode();
      try {
        await coreRequest({ method: "documentClose", params: { docId: closedId } });
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
        return;
      }
      realDocsRef.current.delete(closedId);
      const index = realTabs.findIndex((tab) => tab.docId === closedId);
      const nextTabs = mergeLatestRealDocs(realTabs.filter((tab) => tab.docId !== closedId));
      setRealTabs(nextTabs);
      if (activeRealDocId === closedId) {
        const next = nextTabs[Math.min(index, nextTabs.length - 1)] ?? null;
        setActiveRealDocId(next?.docId ?? null);
      }
      setMode("code");
      requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
    },
    [activeDemoFile, activeRealDocId, demoTabs, flushCode, mergeLatestRealDocs, realTabs, showToast],
  );

  const handleCloseDocument = useCallback(async () => {
    const tabId = demoMode
      ? activeDemoFile
        ? `demo:${activeDemoFile}`
        : null
      : activeRealDocId !== null
        ? `real:${activeRealDocId}`
        : null;
    if (!tabId) return;
    await handleCloseTab(tabId);
  }, [activeDemoFile, activeRealDocId, demoMode, handleCloseTab]);

  const handleSave = useCallback(() => {
    void codeCanvasRef.current?.save();
  }, []);

  const handleDocumentSaved = useCallback((result: SaveDocumentResult) => {
    const patch = {
      path: result.path,
      name: result.name,
      revision: result.revision,
      dirty: result.dirty,
      language: inferLanguageFromPath(result.path),
    };
    const current = realDocsRef.current.get(result.docId);
    if (current) realDocsRef.current.set(result.docId, { ...current, ...patch });
    setRealTabs((prev) => prev.map((tab) => (tab.docId === result.docId ? { ...tab, ...patch } : tab)));
  }, []);

  const handlePersistDemo = useCallback(
    (snapshot: DemoDocSnapshot) => {
      if (!activeDemoFile) return;
      demoDocsRef.current.set(activeDemoFile, snapshot);
      setDemoDirty((prev) =>
        prev[activeDemoFile] === snapshot.dirty ? prev : { ...prev, [activeDemoFile]: snapshot.dirty },
      );
    },
    [activeDemoFile],
  );

  const handleActiveRealDirty = useCallback(
    (dirty: boolean) => {
      if (demoMode) return;
      const id = activeRealDocIdRef.current;
      if (id === null) return;
      const current = realDocsRef.current.get(id);
      if (current) realDocsRef.current.set(id, { ...current, dirty });
      setRealTabs((prev) => {
        const tab = prev.find((item) => item.docId === id);
        if (!tab || tab.dirty === dirty) return prev;
        return prev.map((item) => (item.docId === id ? { ...item, dirty } : item));
      });
    },
    [demoMode],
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
    if (demoMode) {
      setDemoTabs((prev) => (prev.includes("session.ts") ? prev : [...prev, "session.ts"]));
      setActiveDemoFile("session.ts");
    }
    setMode("code");
    setDetailTabs((prev) => ({ ...prev, code: 0 }));
    requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
  }, [demoMode]);

  const handleShowDiff = useCallback(() => {
    setMode("code");
    setDetailTabs((prev) => ({ ...prev, code: 1 }));
    requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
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
    setDemoTabs((prev) => (prev.includes("session.ts") ? prev : [...prev, "session.ts"]));
    setActiveDemoFile("session.ts");
    setDemoDirty((prev) => ({ ...prev, "session.ts": true }));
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

  const handleBrightnessChange = useCallback(
    (value: number) => {
      const next = Math.min(1.2, Math.max(0.8, value));
      brightnessRef.current = next;
      setBrightness(next);
      saveSettings(layout, next);
    },
    [layout, saveSettings],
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
        "--ui-brightness": String(brightness),
      }) as CSSProperties,
    [brightness, effective],
  );

  const workspaceName = workspace?.name ?? "Aurora";
  const contextName = fileName ?? "No file open";

  return (
    <div className="app-shell" ref={shellRef} style={shellStyle} data-settings-ready={settingsReady ? "1" : "0"}>
      <Sidebar
        mode={mode}
        onModeChange={handleModeChange}
        search={search}
        onSearchChange={setSearch}
        demoMode={demoMode}
        workspace={workspace}
        selectedDemoFile={activeDemoFile}
        selectedRealPath={activeRealDoc?.path ?? null}
        onSelectDemoFile={(name) => void handleSelectDemoFile(name)}
        onSelectRealFile={(path) => void openRealFile(path)}
        onOpenFileDialog={() => void handleOpenFileDialog()}
        onOpenFolderDialog={() => void handleOpenFolderDialog()}
        onToast={showToast}
        onStartResize={startResize}
        projectsExpanded={projectsExpanded}
        onToggleProjects={handleToggleProjects}
        brightness={brightness}
        onBrightnessChange={handleBrightnessChange}
      />

      <main className="center-column">
        <TabBar
          mode={mode}
          openTabs={codeTabs}
          activeTabId={activeTabId}
          onActivateTab={(id) => void handleActivateTab(id)}
          onCloseTab={(id) => void handleCloseTab(id)}
          onOpenFileDialog={() => void handleOpenFileDialog()}
          onOpenFolderDialog={() => void handleOpenFolderDialog()}
          onToggleConsole={handleToggleConsole}
          onSave={handleSave}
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
              onDirtyChange={handleActiveRealDirty}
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
          activeFileName={fileName ?? "No file open"}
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
