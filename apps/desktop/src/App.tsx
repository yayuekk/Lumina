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
  DEFAULT_ORCHESTRATE_SETTINGS,
  pickFile,
  pickFolder,
  subscribeAgentEvent,
  subscribeDebugEvent,
  subscribeOrchestrateEvent,
  subscribeTerminal,
  subscribeTerminalSession,
} from "./core/client";
import { reconcileOrchestrateSnapshot } from "./core/orchestrateStatus";
import type {
  AgentBootstrap,
  AppSettings,
  AgentSessionSnapshot,
  BotProfile,
  BotWorkItem,
  DebugBootstrap,
  DebugSessionSnapshot,
  PluginDebuggerContribution,
  AgentThread,
  CoreError,
  CoreRequest,
  CoreResponse,
  DocumentSnapshot,
  LayoutSettings,
  OrchestrateEvent,
  OrchestrateRun,
  OrchestrateSettings,
  OrchestrateSnapshot,
  OrchestrateWorker,
  OrchestrateWorktree,
  SaveDocumentResult,
  TerminalOwner,
  TerminalSessionInfo,
  WorkspaceSnapshot,
} from "./core/types";
import { DEMO_FILES } from "./data/demo";
import { DEFAULT_LAYOUT, useResizableLayout } from "./hooks/useResizableLayout";
import type { AppMode, DemoDocSnapshot } from "./types";
import type { PointerEvent as ReactPointerEvent } from "react";
import { AgentView } from "./components/AgentView";
import { CenterFooter } from "./components/CenterFooter";
import { CodeCanvas, type CodeCanvasHandle } from "./components/CodeCanvas";
import { Composer } from "./components/Composer";
import { ConsoleDrawer } from "./components/ConsoleDrawer";
import { BottomDock, type DockTab } from "./components/BottomDock";
import { DetailPanel } from "./components/DetailPanel";
import { OrchestrateWorkspace } from "./components/OrchestrateWorkspace";
import { OrchestrateOrcaMode } from "./components/OrchestrateOrcaMode";
import { ReplyBox } from "./components/ReplyBox";
import { ResizeHandle } from "./components/ResizeHandle";
import { Sidebar } from "./components/Sidebar";
import { SettingsView } from "./components/SettingsView";
import { TabBar, type WorkspaceTabItem } from "./components/TabBar";
import { RightPanelIcon } from "./components/Icons";
import { LocaleContext, resolveLocale, tr, trf } from "./i18n";
import {
  AGENT_PROVIDER_DEFINITIONS,
  agentProviderIsClaude,
  agentProviderLabel as getAgentProviderLabel,
  agentProviderMatches,
  agentProviderSeedModels,
  agentProviderUsesCodex,
  defaultAgentProviderProfiles,
  defaultModelForProvider,
  getAgentProviderProfile,
  normalizeAgentEffort,
  normalizeAgentProvider,
  normalizePermissionMode,
  updateAgentProviderProfile,
} from "./agentProviders";

const EDITOR_DEFAULT_FONT = 14;
const UI_DEFAULT_FONT = 13;

function mergeAgentThreads(previous: AgentThread[], incoming: AgentThread[]): AgentThread[] {
  const byId = new Map<string, AgentThread>();
  for (const thread of previous) byId.set(thread.id, thread);
  for (const thread of incoming) byId.set(thread.id, thread);
  return [...byId.values()];
}

function applyOrchestrateEvent(
  previous: OrchestrateSnapshot | null,
  event: OrchestrateEvent,
): OrchestrateSnapshot | null {
  if (event.kind === "snapshot") return reconcileOrchestrateSnapshot(event.data.snapshot);
  if (!previous) return previous;
  if (event.kind === "runUpdated") {
    const exists = previous.runs.some((run) => run.id === event.data.run.id);
    return reconcileOrchestrateSnapshot({
      ...previous,
      runs: exists
        ? previous.runs.map((run) => (run.id === event.data.run.id ? event.data.run : run))
        : [event.data.run, ...previous.runs],
      updatedAt: Date.now(),
    });
  }
  if (event.kind === "workerUpdated") {
    return reconcileOrchestrateSnapshot({
      ...previous,
      runs: previous.runs.map((run) =>
        run.id === event.data.runId
          ? {
              ...run,
              workers: run.workers.map((worker) =>
                worker.id === event.data.worker.id ? event.data.worker : worker,
              ),
            }
          : run,
      ),
      updatedAt: Date.now(),
    });
  }
  if (event.kind === "worktreeUpdated") {
    const exists = previous.worktrees.some((worktree) => worktree.id === event.data.worktree.id);
    return reconcileOrchestrateSnapshot({
      ...previous,
      worktrees: exists
        ? previous.worktrees.map((worktree) =>
            worktree.id === event.data.worktree.id ? event.data.worktree : worktree,
          )
        : [event.data.worktree, ...previous.worktrees],
      updatedAt: Date.now(),
    });
  }
  if (event.kind === "topicUpdated") {
    const exists = previous.topics.some((topic) => topic.id === event.data.topic.id);
    return reconcileOrchestrateSnapshot({
      ...previous,
      topics: exists
        ? previous.topics.map((topic) =>
            topic.id === event.data.topic.id ? event.data.topic : topic,
          )
        : [...previous.topics, event.data.topic],
      updatedAt: Date.now(),
    });
  }
  if (event.kind === "memoriesUpdated") {
    return {
      ...previous,
      topicMemories: event.data.memories,
      updatedAt: Date.now(),
    };
  }
  if (event.kind === "botItemUpdated") {
    const exists = previous.botItems.some((item) => item.id === event.data.item.id);
    return {
      ...previous,
      botItems: exists
        ? previous.botItems.map((item) => (item.id === event.data.item.id ? event.data.item : item))
        : [event.data.item, ...previous.botItems],
      updatedAt: Date.now(),
    };
  }
  return previous;
}


function directoryOf(path: string | null): string | null {
  if (!path) return null;
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index > 0 ? normalized.slice(0, index) : null;
}

function normalizePathKey(path: string | null): string {
  if (!path) return "";
  let value = path.trim();
  if (value.startsWith("\\\\?\\")) value = value.slice(4);
  if (value.startsWith("file://")) value = value.slice(7);
  return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function projectNameFromPath(path: string): string {
  const normalized = normalizePathKey(path);
  const parts = normalized.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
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
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [terminalOutput, setTerminalOutput] = useState("");
  const [terminalRunning, setTerminalRunning] = useState(false);
  const [terminalSessions, setTerminalSessions] = useState<TerminalSessionInfo[]>([]);
  const [activeTerminalId, setActiveTerminalId] = useState<string | null>(null);
  const [terminalData, setTerminalData] = useState<Record<string, string[]>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [detailTabs, setDetailTabs] = useState<Record<AppMode, number>>({
    code: 0,
    agent: 0,
    orchestrate: 0,
  });
  const [replySeed, setReplySeed] = useState<{ text: string; nonce: number } | null>(null);
  const [settingsReady, setSettingsReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>({
    layout: { ...DEFAULT_LAYOUT },
    brightness: 1,
    general: { language: "English", startup: "restoreLastWorkspace", autoUpdate: true, updateChannel: "stable", restoreSession: true, workspaceTrust: true, telemetry: false },
    appearance: { theme: "charcoal", accent: "orange", density: "compact", uiFont: "Inter", uiFontSize: 13, uiScale: 100, reducedMotion: false },
    editor: { fontSize: EDITOR_DEFAULT_FONT, fontFamily: "Fira Code", lineHeight: 1.6, wordWrap: false, ligatures: true, tabSize: 2, fontSmoothing: true, minimap: false, breadcrumbs: true, renderWhitespace: false, autoSave: "afterDelay", formatOnSave: true, trimWhitespace: false },
    terminal: { fontSize: 12, fontFamily: "Cascadia Mono", cursorBlink: true, scrollback: 5000, shell: "auto", startDirectory: "workspaceRoot", cursorStyle: "bar", revealOnLaunch: false },
    agent: { provider: "codex", projectRoots: [], defaultAgent: "scout", parallelWorkers: 3, retryFailedRuns: 2, timeoutMinutes: 15, autoApprove: false, codexPermissionMode: "requestApproval", claudePermissionMode: "manual", providerProfiles: defaultAgentProviderProfiles(), agents: [] },
    orchestrate: DEFAULT_ORCHESTRATE_SETTINGS,
    models: { anthropicEnabled: true, openaiEnabled: true, localEnabled: false, defaultModel: "auto", fallbackOnError: true, sendContext: true, localEndpoint: "http://localhost:11434" },
    permissions: { fileAccess: "ask", terminalCommands: "ask", networkRequests: "ask", secrets: "alwaysAsk", pluginAccess: "workspaceOnly", clipboardRead: true, clipboardHistory: false, auditLog: true, retention: "30d" },
    shortcuts: { keymap: "lumina", conflictPolicy: "warn", showHints: true },
    advanced: { logLevel: "info", hardwareAcceleration: true, proxyMode: "system", proxyUrl: "http://localhost:7890", cachePath: "App data / cache", shareDiagnostics: false },
  });
  const uiFontScale = Math.max(0.82, Math.min(1.65, (appSettings.appearance.uiFontSize / UI_DEFAULT_FONT) * (appSettings.appearance.uiScale / 100)));
  const uiLocale = resolveLocale(appSettings.general.language);
  const settingsCssVars: CSSProperties = {
    ["--font-ui" as string]: `"${appSettings.appearance.uiFont}", "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`,
    ["--font-mono" as string]: `"${appSettings.editor.fontFamily}", "Fira Code", "JetBrains Mono", "Cascadia Code", Consolas, "SF Mono", Menlo, monospace`,
    ["--ui-font-size" as string]: `${appSettings.appearance.uiFontSize}px`,
    ["--ui-scale" as string]: String(appSettings.appearance.uiScale / 100),
    ["--ui-font-scale" as string]: String(uiFontScale),
    ["--terminal-font-size" as string]: `${appSettings.terminal.fontSize}px`,
    ["--terminal-font-family" as string]: `"${appSettings.terminal.fontFamily}", "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace`,
    ["--selection" as string]: "var(--accent-soft)",
  };
  const [agentProvider, setAgentProvider] = useState(() => {
    if (typeof window === "undefined") return "codex";
    const requested = new URLSearchParams(window.location.search).get("provider");
    return requested ? normalizeAgentProvider(requested) : "codex";
  });
  const [agentBootstrap, setAgentBootstrap] = useState<AgentBootstrap | null>(null);
  const [agentThreads, setAgentThreads] = useState<AgentThread[]>([]);
  const [agentProjectRoots, setAgentProjectRoots] = useState<string[]>([]);
  const [agentSession, setAgentSession] = useState<AgentSessionSnapshot | null>(null);
  const [agentSelectedModel, setAgentSelectedModel] = useState("");
  const [agentSelectedEffort, setAgentSelectedEffort] = useState("high");
  const [orchestrateSnapshot, setOrchestrateSnapshot] = useState<OrchestrateSnapshot | null>(null);
  const [selectedOrchestrateRunId, setSelectedOrchestrateRunId] = useState<string | null>(null);
  const [selectedOrchestrateWorkerId, setSelectedOrchestrateWorkerId] = useState<string | null>(null);
  const [selectedOrchestrateBotId, setSelectedOrchestrateBotId] = useState<string | null>(null);
  const [orchestrateOpenRequest, setOrchestrateOpenRequest] = useState<{
    surface: string;
    targetId?: string;
    nonce: number;
  } | null>(null);
  const [dockTab, setDockTab] = useState<DockTab>("console");
  const [debugBootstrap, setDebugBootstrap] = useState<DebugBootstrap | null>(null);
  const [pluginDebuggers, setPluginDebuggers] = useState<PluginDebuggerContribution[]>([]);
  const [debugSession, setDebugSession] = useState<DebugSessionSnapshot>({
    sessionId: null,
    status: "idle",
    configuration: null,
    capabilities: [],
    threads: [],
    activeThreadId: null,
    stackFrames: [],
    activeFrameId: null,
    scopes: [],
    variables: [],
    breakpoints: [],
    output: [],
    error: null,
  });
  const debugSessionRef = useRef<DebugSessionSnapshot | null>(null);
  debugSessionRef.current = debugSession;
  const agentThreadsRef = useRef<AgentThread[]>([]);
  const agentProjectRootsRef = useRef<string[]>([]);
  const agentSessionRef = useRef<AgentSessionSnapshot | null>(null);
  const agentSelectedModelRef = useRef("");
  const agentSelectedEffortRef = useRef("high");
  const agentProviderRef = useRef(agentProvider);
  const pendingAgentCwdRef = useRef<string | null>(null);

  const demoDocsRef = useRef<Map<string, DemoDocSnapshot>>(new Map());
  const realDocsRef = useRef<Map<number, DocumentSnapshot>>(new Map());
  const codeCanvasRef = useRef<CodeCanvasHandle | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const settingsReadyRef = useRef(false);
  const brightnessRef = useRef(1);
  const appSettingsRef = useRef<AppSettings>(appSettings);
  appSettingsRef.current = appSettings;

  useEffect(() => {
    const root = document.documentElement;
    const themes = ["theme-charcoal", "theme-graphite", "theme-sandstone", "theme-carbon"];
    const accents = ["accent-orange", "accent-blue", "accent-mint", "accent-violet"];
    root.classList.remove(...themes, ...accents);
    root.classList.add(`theme-${appSettings.appearance.theme}`, `accent-${appSettings.appearance.accent}`);
    root.lang = uiLocale;
    root.dataset.theme = appSettings.appearance.theme;
    root.dataset.accent = appSettings.appearance.accent;
    root.dataset.density = appSettings.appearance.density;
    root.dataset.locale = uiLocale;
    document.body.dataset.density = appSettings.appearance.density;
    root.style.setProperty("--font-ui", `"${appSettings.appearance.uiFont}", "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`);
    root.style.setProperty("--font-mono", `"${appSettings.editor.fontFamily}", "Fira Code", "JetBrains Mono", "Cascadia Code", Consolas, "SF Mono", Menlo, monospace`);
    root.style.setProperty("--ui-font-size", `${appSettings.appearance.uiFontSize}px`);
    root.style.setProperty("--ui-font-scale", String(uiFontScale));
    root.style.setProperty("--selection", "var(--accent-soft)");
    root.style.setProperty("--ui-brightness", String(brightness));
  }, [appSettings.appearance.theme, appSettings.appearance.accent, appSettings.appearance.density, appSettings.appearance.uiFont, appSettings.appearance.uiFontSize, appSettings.appearance.uiScale, appSettings.editor.fontFamily, brightness, uiFontScale, uiLocale]);
  const terminalBufferRef = useRef("");
  const terminalFrameRef = useRef<number | null>(null);
  const terminalRunningRef = useRef(false);
  const activeTerminalIdRef = useRef<string | null>(null);
  const terminalManagerReadyRef = useRef(false);
  const terminalSessionsRef = useRef<TerminalSessionInfo[]>([]);
  activeTerminalIdRef.current = activeTerminalId;
  terminalSessionsRef.current = terminalSessions;
  const workspaceRef = useRef<WorkspaceSnapshot | null>(null);
  const activeDocRef = useRef<DocumentSnapshot | null>(null);
  const activeRealDocIdRef = useRef<number | null>(null);
  workspaceRef.current = workspace;
  activeRealDocIdRef.current = activeRealDocId;
  brightnessRef.current = brightness;
  agentThreadsRef.current = agentThreads;
  agentProjectRootsRef.current = agentProjectRoots;
  agentSessionRef.current = agentSession;
  agentSelectedModelRef.current = agentSelectedModel;
  agentSelectedEffortRef.current = agentSelectedEffort;
  agentProviderRef.current = agentProvider;

  const activeRealDoc = useMemo(
    () =>
      activeRealDocId === null
        ? null
        : realTabs.find((tab) => tab.docId === activeRealDocId) ?? null,
    [activeRealDocId, realTabs],
  );
  activeDocRef.current = activeRealDoc;
  const demoMode = !workspace && !hasRealEditors;
  const activeDebugPath = demoMode
    ? activeDemoFile
      ? `demo://${activeDemoFile}`
      : null
    : activeRealDoc?.path ?? null;
  const activeDebugPathRef = useRef<string | null>(null);
  activeDebugPathRef.current = activeDebugPath;
  const [debugReveal, setDebugReveal] = useState<{ path: string; line: number; nonce: number } | null>(null);
  const revealDebugSource = useCallback((path: string, line: number) => {
    setDebugReveal({ path, line, nonce: Date.now() });
    setDockTab("debug");
    if (path.startsWith("demo://")) {
      const name = path.slice("demo://".length);
      setDemoTabs((prev) => (prev.includes(name) ? prev : [...prev, name]));
      setActiveDemoFile(name);
      setMode("code");
      requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
      return;
    }
    void openRealFile(path);
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const persistSettings = useCallback((next: AppSettings) => {
    if (!settingsReadyRef.current) return;
    void coreRequest({ method: "settingsSet", params: { settings: next } }).catch(() => {
      // Settings persistence is best-effort and must never block editing.
    });
  }, []);

  const saveSettings = useCallback((nextLayout: LayoutSettings, nextBrightness = brightnessRef.current) => {
    const merged = { ...appSettingsRef.current, layout: nextLayout, brightness: nextBrightness };
    appSettingsRef.current = merged;
    setAppSettings(merged);
    persistSettings(merged);
  }, [persistSettings]);

  const handleSettingsChange = useCallback((next: AppSettings) => {
    appSettingsRef.current = next;
    setAppSettings(next);
    setAgentProjectRoots(next.agent.projectRoots ?? []);
    agentProjectRootsRef.current = next.agent.projectRoots ?? [];
    setLayout(next.layout);
    brightnessRef.current = next.brightness;
    setBrightness(next.brightness);
    persistSettings(next);
  }, [persistSettings]);

  const commitLayout = useCallback(
    (next: LayoutSettings) => {
      setLayout(next);
      saveSettings(next);
    },
    [saveSettings],
  );

  const { shellRef, effective, startResize } = useResizableLayout(layout, commitLayout);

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

  const appendTerminalChunk = useCallback((sessionId: string, base64: string) => {
    setTerminalData((prev) => {
      const current = prev[sessionId] ?? [];
      const next = [...current, base64];
      return { ...prev, [sessionId]: next.length > 900 ? next.slice(next.length - 900) : next };
    });
  }, []);

  const upsertTerminalSession = useCallback((session: TerminalSessionInfo) => {
    setTerminalSessions((prev) => {
      const exists = prev.some((item) => item.id === session.id);
      return exists ? prev.map((item) => (item.id === session.id ? { ...item, ...session } : item)) : [...prev, session];
    });
  }, []);

  const terminalLaunchConfig = useCallback(() => {
    const terminalSettings = appSettingsRef.current.terminal;
    const workspaceRoot = workspaceRef.current?.root ?? null;
    const fileFolder = directoryOf(activeDocRef.current?.path ?? null);
    const cwd =
      terminalSettings.startDirectory === "home"
        ? null
        : terminalSettings.startDirectory === "currentFileFolder"
          ? fileFolder ?? workspaceRoot
          : workspaceRoot ?? fileFolder;
    const shell = terminalSettings.shell === "auto" ? null : terminalSettings.shell;
    return { cwd, shell };
  }, []);

  const createTerminalSession = useCallback(async (cwdOverride?: string | null): Promise<string | null> => {
    try {
      const launch = terminalLaunchConfig();
      const cwd = cwdOverride?.trim() ? cwdOverride.trim() : launch.cwd;
      const response = await coreRequest({
        method: "terminalCreate",
        params: {
          cwd,
          shell: launch.shell, cols: 100, rows: 24,
          owner: "user" as TerminalOwner, title: null,
        },
      });
      if (response.kind === "terminalCreated") {
        upsertTerminalSession(response.data.session);
        setActiveTerminalId(response.data.session.id);
        activeTerminalIdRef.current = response.data.session.id;
        if (mode === "code") setConsoleOpen(true);
        return response.data.session.id;
      }
      return null;
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
      return null;
    }
  }, [mode, showToast, terminalLaunchConfig, upsertTerminalSession]);

  const ensureUserTerminal = useCallback(async (openPanel = true): Promise<string | null> => {
    if (openPanel) setConsoleOpen(true);
    if (!terminalManagerReadyRef.current) return null;
    const existing = terminalSessionsRef.current.find((session) => session.owner === "user" && session.running);
    if (existing) { setActiveTerminalId(existing.id); activeTerminalIdRef.current = existing.id; return existing.id; }
    try {
      const launch = terminalLaunchConfig();
      const response = await coreRequest({
        method: "terminalCreate",
        params: { cwd: launch.cwd, shell: launch.shell, cols: 100, rows: 24, owner: "user" as TerminalOwner, title: null },
      });
      if (response.kind === "terminalCreated") {
        upsertTerminalSession(response.data.session);
        setActiveTerminalId(response.data.session.id);
        activeTerminalIdRef.current = response.data.session.id;
        return response.data.session.id;
      }
    } catch (error) { showToast((error as CoreError).message ?? String(error)); }
    return null;
  }, [showToast, terminalLaunchConfig, upsertTerminalSession]);

  const sendTerminalInput = useCallback((data: string) => {
    const sessionId = activeTerminalIdRef.current;
    if (!sessionId) return;
    void coreRequest({ method: "terminalWrite", params: { sessionId, data } }).catch((error) => showToast((error as CoreError).message ?? String(error)));
  }, [showToast]);

  const resizeTerminal = useCallback((cols: number, rows: number) => {
    const sessionId = activeTerminalIdRef.current;
    if (!sessionId) return;
    void coreRequest({ method: "terminalResize", params: { sessionId, cols, rows } }).catch(() => {});
  }, []);

  const killTerminalSession = useCallback((sessionId: string) => {
    void coreRequest({ method: "terminalKill", params: { sessionId } }).then(() => {
      setTerminalSessions((prev) => prev.filter((session) => session.id !== sessionId));
      setTerminalData((prev) => { const next = { ...prev }; delete next[sessionId]; return next; });
      setActiveTerminalId((current) => (current === sessionId ? null : current));
    }).catch((error) => showToast((error as CoreError).message ?? String(error)));
  }, [showToast]);

  const runTerminalCommand = useCallback(
    async (command: string) => {
      const cmd = command.trim();
      if (!cmd) return;
      setConsoleOpen(true);
      setDockTab("console");
      setTerminalRunningSafe(true);
      const cwd = workspaceRef.current?.root ?? directoryOf(activeDocRef.current?.path ?? null);
      try {
        const response = await coreRequest({
          method: "terminalExec",
          params: { sessionId: null, cwd, command: cmd, timeoutMs: BigInt(120_000), owner: "user" as TerminalOwner },
        });
        if (response.kind === "terminalExec") {
          appendTerminal("> " + cmd + "\n" + response.data.output + (response.data.output.endsWith("\n") ? "" : "\n"));
          if (response.data.exitCode !== null && response.data.exitCode !== 0) appendTerminal("[exit " + response.data.exitCode + "]\n");
        }
      } catch (error) {
        const coreError = error as CoreError;
        appendTerminal("[错误] " + (coreError.message ?? String(error)) + "\n");
      } finally {
        setTerminalRunningSafe(false);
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
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void subscribeTerminalSession((event) => {
      if (disposed) return;
      if (event.kind === "created") { upsertTerminalSession(event.data.session); return; }
      if (event.kind === "data") { appendTerminalChunk(event.data.sessionId, event.data.data); return; }
      if (event.kind === "title") { setTerminalSessions((prev) => prev.map((session) => session.id === event.data.sessionId ? { ...session, title: event.data.title } : session)); return; }
      if (event.kind === "exit") { setTerminalSessions((prev) => prev.map((session) => session.id === event.data.sessionId ? { ...session, running: false, exitCode: event.data.exitCode } : session)); }
    }).then((fn) => { if (disposed) fn(); else unlisten = fn; });
    return () => { disposed = true; unlisten?.(); };
  }, [appendTerminalChunk, upsertTerminalSession]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        let loadedSettings: AppSettings | null = null;
        const boot = await bootstrap();
        if (cancelled) return;
        const initialMode = boot.initialMode?.toLowerCase();
        if (initialMode === "code" || initialMode === "agent" || initialMode === "orchestrate") {
          setMode(initialMode);
        }
        if (boot.initialConsoleOpen) setConsoleOpen(true);

        const settingsResponse = await coreRequest({ method: "settingsGet" });
        if (!cancelled && settingsResponse.kind === "settings") {
          loadedSettings = settingsResponse.data;
          setAppSettings(settingsResponse.data);
          setAgentProjectRoots(settingsResponse.data.agent.projectRoots ?? []);
          agentProjectRootsRef.current = settingsResponse.data.agent.projectRoots ?? [];
          setLayout(settingsResponse.data.layout);
          const nextBrightness = Math.min(1.2, Math.max(0.8, settingsResponse.data.brightness));
          brightnessRef.current = nextBrightness;
          setBrightness(nextBrightness);
          const queryProvider = typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("provider")
            : null;
          const savedProvider = normalizeAgentProvider(settingsResponse.data.agent.provider);
          const codexEnabled = settingsResponse.data.models.openaiEnabled;
          const claudeEnabled = settingsResponse.data.models.anthropicEnabled;
          const savedProfile = getAgentProviderProfile(
            settingsResponse.data.agent.providerProfiles,
            savedProvider,
          );
          const runtimeFallback = agentProviderUsesCodex(savedProvider)
            ? (!codexEnabled && claudeEnabled ? "claude" : savedProvider)
            : agentProviderIsClaude(savedProvider)
              ? !claudeEnabled && codexEnabled
                ? "codex"
                : savedProvider
              : savedProvider;
          const fallbackProfile = getAgentProviderProfile(
            settingsResponse.data.agent.providerProfiles,
            runtimeFallback,
          );
          const resolvedProvider =
            savedProfile.enabled !== false && fallbackProfile.enabled !== false
              ? runtimeFallback
              : AGENT_PROVIDER_DEFINITIONS.find((definition) => {
                  const profile = getAgentProviderProfile(
                    settingsResponse.data.agent.providerProfiles,
                    definition.id,
                  );
                  return (
                    profile.enabled !== false &&
                    (definition.runtime === "codex"
                      ? codexEnabled
                      : definition.runtime === "claude"
                        ? claudeEnabled
                        : true)
                  );
                })?.id ?? runtimeFallback;
          if (!queryProvider && resolvedProvider !== agentProviderRef.current) {
            agentProviderRef.current = resolvedProvider;
            setAgentProvider(resolvedProvider);
          }
          if (!initialMode) {
            const persistedMode = window.localStorage.getItem("lumina.lastMode");
            const startup = settingsResponse.data.general.startup;
            const startupMode: AppMode =
              startup === "continueLastAgentThread"
                ? "agent"
                : startup === "restoreLastWorkspace" && (persistedMode === "code" || persistedMode === "agent" || persistedMode === "orchestrate")
                  ? persistedMode
                  : "code";
            setMode(startupMode);
          }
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
              workspaceRef.current = res.data;
              setHasRealEditors(true);
              if (!initialMode) setMode("code");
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
                if (!initialMode) setMode("code");
              }
            } catch (error) {
              if (!cancelled) showToast((error as CoreError).message ?? String(error));
            }
          }
        }
        const requestProvider = agentProviderRef.current;
        const agentResponse = await coreRequest({
          method: "agentBootstrap",
          params: { cwd: workspaceRef.current?.root ?? null, provider: requestProvider },
        });
        if (!cancelled && agentResponse.kind === "agentBootstrap" && agentProviderRef.current === requestProvider) {
          const data = agentResponse.data;
          setAgentBootstrap(data);
          setAgentThreads(data.threads);
          const profile = getAgentProviderProfile(
            loadedSettings?.agent.providerProfiles,
            requestProvider,
          );
          setAgentSelectedModel(
            profile.defaultModel.trim() || data.defaultModel || defaultModelForProvider(requestProvider),
          );
          setAgentSelectedEffort(
            normalizeAgentEffort(requestProvider, profile.reasoningEffort || data.defaultEffort),
          );
        }
        const pluginResponse = await coreRequest({ method: "pluginBootstrap" });
        if (!cancelled && pluginResponse.kind === "pluginBootstrap") {
          setPluginDebuggers(pluginResponse.data.debuggers);
        }
        const debugResponse = await coreRequest({ method: "debugBootstrap" });
        if (!cancelled && debugResponse.kind === "debugBootstrap") {
          setDebugBootstrap(debugResponse.data);
        }
        const terminalList = await coreRequest({ method: "terminalList" });
        terminalManagerReadyRef.current = true;
        if (!cancelled && terminalList.kind === "terminalList") {
          setTerminalSessions(terminalList.data);
          const firstUser = terminalList.data.find((session) => session.owner === "user");
          if (firstUser) { setActiveTerminalId(firstUser.id); activeTerminalIdRef.current = firstUser.id; }
        }
        const orchestrateResponse = await coreRequest({ method: "orchestrateGet" });
        if (!cancelled && orchestrateResponse.kind === "orchestrate") {
          const snapshot = orchestrateResponse.data;
          setOrchestrateSnapshot(reconcileOrchestrateSnapshot(snapshot));
          const activeRun =
            snapshot.runs.find((run) => run.id === snapshot.activeRunId) ?? snapshot.runs[0] ?? null;
          setSelectedOrchestrateRunId(activeRun?.id ?? null);
          setSelectedOrchestrateWorkerId(activeRun?.workers[0]?.id ?? null);
          setSelectedOrchestrateBotId(loadedSettings?.orchestrate.bots[0]?.id ?? "orbit");
        }
      } catch (error) {
        if (!cancelled) showToast((error as CoreError).message ?? String(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void subscribeOrchestrateEvent((event) => {
      if (disposed) return;
      setOrchestrateSnapshot((previous) => applyOrchestrateEvent(previous, event));
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!orchestrateSnapshot) return;
    setSelectedOrchestrateRunId((previous) =>
      previous && orchestrateSnapshot.runs.some((run) => run.id === previous)
        ? previous
        : orchestrateSnapshot.activeRunId ?? orchestrateSnapshot.runs[0]?.id ?? null,
    );
  }, [orchestrateSnapshot]);

  useEffect(() => {
    if (!selectedOrchestrateRunId) {
      setSelectedOrchestrateWorkerId((previous) => (previous === null ? previous : null));
      return;
    }
    const run = orchestrateSnapshot?.runs.find((item) => item.id === selectedOrchestrateRunId);
    if (!run) {
      setSelectedOrchestrateWorkerId((previous) => (previous === null ? previous : null));
      return;
    }
    setSelectedOrchestrateWorkerId((previous) =>
      previous && run.workers.some((worker) => worker.id === previous)
        ? previous
        : run.workers[0]?.id ?? null,
    );
  }, [orchestrateSnapshot, selectedOrchestrateRunId]);

  useEffect(() => {
    if (
      selectedOrchestrateBotId &&
      appSettings.orchestrate.bots.some((bot) => bot.id === selectedOrchestrateBotId)
    ) {
      return;
    }
    const firstBot = appSettings.orchestrate.bots[0];
    setSelectedOrchestrateBotId((previous) => firstBot?.id ?? (previous === null ? previous : null));
  }, [appSettings.orchestrate.bots, selectedOrchestrateBotId]);

  useEffect(() => {
    if (!settingsReady) return;
    const timer = window.setInterval(() => {
      void coreRequest({ method: "orchestrateBotTick" })
        .then((response) => {
          if (response.kind === "orchestrate") {
            setOrchestrateSnapshot(reconcileOrchestrateSnapshot(response.data));
          }
        })
        .catch(() => {
          // Scheduled bot checks are best-effort while the app is open.
        });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [settingsReady]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void subscribeAgentEvent((event) => {
      if (disposed) return;
      switch (event.kind) {
        case "threadList": {
          const activeProvider = agentProviderRef.current;
          const matching = event.data.threads.filter((thread) =>
            agentProviderMatches(activeProvider, thread.provider),
          );
          setAgentThreads(mergeAgentThreads([], matching));
          break;
        }
        case "threadUpdated":
          if (agentProviderMatches(agentProviderRef.current, event.data.thread.provider)) {
            setAgentThreads((prev) => mergeAgentThreads(prev, [event.data.thread]));
          }
          break;
        case "session": {
          const sessionProvider = event.data.session.thread?.provider ?? "";
          const activeProvider = agentProviderRef.current;
          if (!agentProviderMatches(activeProvider, sessionProvider)) {
            break;
          }
          setAgentSession(event.data.session);
          if (event.data.session.model) {
            setAgentSelectedModel(event.data.session.model);
          }
          if (event.data.session.reasoningEffort) {
            setAgentSelectedEffort(
              normalizeAgentEffort(activeProvider, event.data.session.reasoningEffort),
            );
          }
          if (event.data.session.thread) {
            const thread = event.data.session.thread;
            setAgentThreads((prev) => mergeAgentThreads(prev, [thread]));
          }
          break;
        }
        case "itemUpserted":
          setAgentSession((prev) => {
            if (!prev || prev.threadId !== event.data.item.threadId) return prev;
            const incoming = event.data.item;
            let base = prev.items;
            if (incoming.kind === "userMessage" && !incoming.id.startsWith("local-user-")) {
              base = base.filter(
                (item) =>
                  !(
                    item.id.startsWith("local-user-") &&
                    item.kind === "userMessage" &&
                    item.text === incoming.text
                  ),
              );
            }
            const exists = base.some((item) => item.id === incoming.id);
            const items = exists
              ? base.map((item) => (item.id === incoming.id ? incoming : item))
              : [...base, incoming];
            return { ...prev, items };
          });
          break;
        case "itemDelta":
          setAgentSession((prev) => {
            if (!prev || prev.threadId !== event.data.threadId) return prev;
            return {
              ...prev,
              items: prev.items.map((item) => {
                if (item.id !== event.data.itemId) return item;
                if (event.data.target === "output") {
                  return { ...item, output: (item.output ?? "") + event.data.delta, status: "inProgress" };
                }
                return { ...item, text: item.text + event.data.delta, status: "inProgress" };
              }),
            };
          });
          break;
        case "turnStarted":
          setAgentSession((prev) =>
            prev && prev.threadId === event.data.threadId
              ? { ...prev, running: true, activeTurnId: event.data.turnId }
              : prev,
          );
          break;
        case "turnCompleted":
          setAgentSession((prev) =>
            prev && prev.threadId === event.data.threadId
              ? { ...prev, running: false, activeTurnId: null }
              : prev,
          );
          break;
        case "approvalRequested":
          setAgentSession((prev) => {
            if (!prev || prev.threadId !== event.data.approval.threadId) return prev;
            if (prev.pendingApprovals.some((approval) => approval.requestId === event.data.approval.requestId)) {
              return prev;
            }
            return { ...prev, pendingApprovals: [...prev.pendingApprovals, event.data.approval] };
          });
          break;
        case "approvalResolved":
          setAgentSession((prev) =>
            prev
              ? {
                  ...prev,
                  pendingApprovals: prev.pendingApprovals.filter(
                    (approval) => approval.requestId !== event.data.requestId,
                  ),
                }
              : prev,
          );
          break;
        case "diffUpdated":
          setAgentSession((prev) =>
            prev && prev.threadId === event.data.threadId ? { ...prev, diff: event.data.diff } : prev,
          );
          break;
        case "planUpdated":
          setAgentSession((prev) =>
            prev && prev.threadId === event.data.threadId ? { ...prev, plan: event.data.steps } : prev,
          );
          break;
        case "warning":
          if (event.data.message) showToast(event.data.message);
          break;
        case "error":
          showToast(event.data.message);
          break;
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [showToast]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void subscribeDebugEvent((event) => {
      if (disposed) return;
      if (event.kind === "session") {
        setDebugSession(event.data.session);
      } else if (event.kind === "breakpoints") {
        setDebugSession((prev) => (prev ? { ...prev, breakpoints: event.data.breakpoints } : prev));
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const ensureDebugSession = useCallback(async () => {
    if (debugSessionRef.current) return debugSessionRef.current;
    const response = await coreRequest({ method: "debugSessionGet" });
    if (response.kind === "debugSession") {
      setDebugSession(response.data);
      return response.data;
    }
    return null;
  }, []);

  const configurationForSource = useCallback(
    (sourcePath: string | null) => {
      if (!sourcePath) return debugBootstrap?.configurations?.[0] ?? null;
      const lower = sourcePath.toLowerCase();
      const debuggerContribution = pluginDebuggers.find((item) =>
        item.extensions.some((extension) => lower.endsWith(extension.toLowerCase())),
      );
      if (!debuggerContribution) {
        if (sourcePath.startsWith("demo://") || debugBootstrap?.adapter === "mock") {
          return debugBootstrap?.configurations?.[0] ?? {
            id: "mock-launch",
            name: "Mock DAP: Current File",
            request: "launch",
            adapter: "mock",
            program: sourcePath,
            cwd: null,
            args: [],
            env: [],
            stopOnEntry: true,
            adapterCommand: null,
            adapterArgs: [],
            adapterEnv: [],
          };
        }
        return debugBootstrap?.configurations?.[0] ?? null;
      }
      return {
        id: `${debuggerContribution.id}-launch`,
        name: `${debuggerContribution.name}: Current File`,
        request: debuggerContribution.defaultRequest || "launch",
        adapter: debuggerContribution.adapter,
        program: sourcePath,
        cwd: workspaceRef.current?.root ?? null,
        args: [],
        env: [],
        stopOnEntry: debuggerContribution.defaultStopOnEntry,
        adapterCommand: null,
        adapterArgs: [],
        adapterEnv: debuggerContribution.adapterEnv,
      };
    },
    [debugBootstrap, pluginDebuggers],
  );
  const handleDebugStart = useCallback(async () => {
    try {
      const response = await coreRequest({
        method: "debugStart",
        params: {
          configuration: configurationForSource(activeDebugPathRef.current),
          sourcePath: activeDebugPathRef.current ?? null,
        },
      });
      if (response.kind === "debugSession") setDebugSession(response.data);
      setConsoleOpen(true);
      setDockTab("debug");
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [configurationForSource, showToast]);

  const runDebugCommand = useCallback(
    async (requestFactory: () => Parameters<typeof coreRequest>[0]) => {
      try {
        const response = await coreRequest(requestFactory());
        if (response.kind === "debugSession") setDebugSession(response.data);
        if (response.kind === "debugBreakpoints") {
          setDebugSession((prev) =>
            prev ? { ...prev, breakpoints: response.data } : prev,
          );
        }
        if (response.kind === "debugEvaluated") return response.data;
        return "";
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
        return "";
      }
    },
    [showToast],
  );

  const handleDebugContinue = useCallback(() => {
    const session = debugSessionRef.current;
    if (!session?.sessionId) return;
    void runDebugCommand(() => ({
      method: "debugContinue",
      params: { threadId: session.activeThreadId },
    }));
  }, [runDebugCommand]);

  const handleDebugPause = useCallback(() => {
    const session = debugSessionRef.current;
    if (!session?.sessionId) return;
    void runDebugCommand(() => ({
      method: "debugPause",
      params: { threadId: session.activeThreadId },
    }));
  }, [runDebugCommand]);

  const handleDebugStep = useCallback(
    (method: "debugStepOver" | "debugStepIn" | "debugStepOut") => {
      const session = debugSessionRef.current;
      if (!session?.sessionId) return;
      void runDebugCommand(() => ({
        method,
        params: { threadId: session.activeThreadId },
      }));
    },
    [runDebugCommand],
  );

  const handleDebugStop = useCallback(() => {
    void runDebugCommand(() => ({ method: "debugStop" }));
  }, [runDebugCommand]);

  const handleDebugSelectFrame = useCallback(
    (frameId: bigint) => {
      void runDebugCommand(() => ({
        method: "debugSelectFrame",
        params: { frameId },
      }));
      const frame = debugSessionRef.current?.stackFrames.find((item) => item.id === frameId);
      if (frame?.source?.path) revealDebugSource(frame.source.path, frame.line);
    },
    [revealDebugSource, runDebugCommand],
  );

  const handleDebugEvaluate = useCallback(
    async (expression: string) =>
      (await runDebugCommand(() => ({
        method: "debugEvaluate",
        params: {
          expression,
          frameId: debugSessionRef.current?.activeFrameId ?? null,
        },
      }))) || "",
    [runDebugCommand],
  );

  const handleToggleBreakpoint = useCallback(
    async (line: number) => {
      const activePath = activeDebugPathRef.current;
      if (!activePath) {
        showToast("Open a file before setting a breakpoint");
        return;
      }
      const session = await ensureDebugSession();
      if (!session) return;
      const existing = session.breakpoints.find(
        (breakpoint) => breakpoint.sourcePath === activePath && breakpoint.line === line,
      );
      if (existing) {
        await runDebugCommand(() => ({
          method: "debugRemoveBreakpoint",
          params: { breakpointId: existing.id },
        }));
      } else {
        await runDebugCommand(() => ({
          method: "debugSetBreakpoint",
          params: { sourcePath: activePath, line, condition: null },
        }));
      }
    },
    [ensureDebugSession, runDebugCommand, showToast],
  );

  const refreshAgentBootstrap = useCallback(async (cwd: string | null) => {
    try {
      const response = await coreRequest({ method: "agentBootstrap", params: { cwd, provider: agentProviderRef.current } });
      if (response.kind === "agentBootstrap") {
        if (response.data.provider && !agentProviderMatches(agentProviderRef.current, response.data.provider)) return;
        setAgentBootstrap(response.data);
        setAgentThreads(response.data.threads);
        const profile = getAgentProviderProfile(
          appSettingsRef.current.agent.providerProfiles,
          agentProviderRef.current,
        );
        setAgentSelectedModel(
          profile.defaultModel.trim() ||
            response.data.defaultModel ||
            defaultModelForProvider(agentProviderRef.current),
        );
        setAgentSelectedEffort(
          normalizeAgentEffort(
            agentProviderRef.current,
            profile.reasoningEffort || response.data.defaultEffort,
          ),
        );
      }
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [showToast]);

  const openingThreadRef = useRef<string | null>(null);
  const openAgentThread = useCallback(
    async (threadId: string) => {
      if (agentSessionRef.current?.threadId === threadId) return;
      if (openingThreadRef.current === threadId) return;
      openingThreadRef.current = threadId;
      try {
        const response = await coreRequest({ method: "agentOpenThread", params: { threadId } });
        if (response.kind === "agentSession") {
          const sessionProvider = response.data.thread?.provider ?? "";
          const activeProvider = agentProviderRef.current;
          if (!agentProviderMatches(activeProvider, sessionProvider)) {
            return;
          }
          setAgentSession(response.data);
          if (response.data.model) setAgentSelectedModel(response.data.model);
          if (response.data.reasoningEffort) {
            setAgentSelectedEffort(normalizeAgentEffort(activeProvider, response.data.reasoningEffort));
          }
        }
      } catch (error) {
        const coreError = error as CoreError;
        if (coreError.code === "threadNotFound") {
          setAgentThreads((prev) => prev.filter((thread) => thread.id !== threadId));
          showToast("That chat is no longer available. The chat list has been refreshed.");
        } else {
          showToast(coreError.message ?? String(error));
        }
      } finally {
        if (openingThreadRef.current === threadId) openingThreadRef.current = null;
      }
    },
    [showToast],
  );

  const switchAgentProvider = useCallback(async (provider: string) => {
    const nextProvider = normalizeAgentProvider(provider);
    if (nextProvider === agentProviderRef.current) return;
    const nextProfile = getAgentProviderProfile(
      appSettingsRef.current.agent.providerProfiles,
      nextProvider,
    );
    if (nextProfile.enabled === false) {
      showToast(`${getAgentProviderLabel(nextProvider)} is disabled in Settings → Agents`);
      return;
    }
    const providerSettings = appSettingsRef.current.models;
    if (agentProviderIsClaude(nextProvider) && !providerSettings.anthropicEnabled) {
      showToast("Claude Code is disabled in Settings → Agents → Provider availability");
      return;
    }
    if (agentProviderUsesCodex(nextProvider) && !providerSettings.openaiEnabled) {
      showToast(`${getAgentProviderLabel(nextProvider)} requires the Codex runtime in Settings → Agents`);
      return;
    }
    agentProviderRef.current = nextProvider;
    setAgentProvider(nextProvider);
    setAgentBootstrap(null);
    setAgentSession(null);
    setAgentThreads([]);
    setAgentSelectedModel(
      nextProfile.defaultModel.trim() || defaultModelForProvider(nextProvider),
    );
    setAgentSelectedEffort(
      normalizeAgentEffort(nextProvider, nextProfile.reasoningEffort),
    );
    const merged: AppSettings = {
      ...appSettingsRef.current,
      agent: { ...appSettingsRef.current.agent, provider: nextProvider },
    };
    appSettingsRef.current = merged;
    setAppSettings(merged);
    persistSettings(merged);
    try {
      const response = await coreRequest({
        method: "agentBootstrap",
        params: { cwd: workspaceRef.current?.root ?? null, provider: nextProvider },
      });
      if (response.kind === "agentBootstrap" && agentProviderRef.current === nextProvider) {
        setAgentBootstrap(response.data);
        setAgentThreads(response.data.threads);
        const profile = getAgentProviderProfile(
          appSettingsRef.current.agent.providerProfiles,
          nextProvider,
        );
        setAgentSelectedModel(
          profile.defaultModel.trim() ||
            response.data.defaultModel ||
            defaultModelForProvider(nextProvider),
        );
        setAgentSelectedEffort(
          normalizeAgentEffort(nextProvider, profile.reasoningEffort || response.data.defaultEffort),
        );
      }
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [persistSettings, showToast]);

  useEffect(() => {
    if (!settingsReady) return;
    const configured = normalizeAgentProvider(appSettings.agent.provider);
    if (configured !== agentProviderRef.current) {
      void switchAgentProvider(configured);
    }
  }, [appSettings.agent.provider, settingsReady, switchAgentProvider]);

  useEffect(() => {
    if (!settingsReady) return;
    if (
      agentProviderUsesCodex(agentProviderRef.current) &&
      !appSettings.models.openaiEnabled &&
      appSettings.models.anthropicEnabled
    ) {
      void switchAgentProvider("claude");
    } else if (
      agentProviderIsClaude(agentProviderRef.current) &&
      !appSettings.models.anthropicEnabled &&
      appSettings.models.openaiEnabled
    ) {
      void switchAgentProvider("codex");
    }
  }, [appSettings.models.openaiEnabled, appSettings.models.anthropicEnabled, settingsReady, switchAgentProvider]);

  const providerSelectionSyncKeyRef = useRef("");
  useEffect(() => {
    if (!settingsReady) return;
    const profile = getAgentProviderProfile(
      appSettings.agent.providerProfiles,
      agentProvider,
    );
    const profileModel = profile.defaultModel.trim();
    const bootstrapModel =
      agentBootstrap?.provider && agentProviderMatches(agentProvider, agentBootstrap.provider)
        ? agentBootstrap.defaultModel
        : "";
    const nextModel =
      profileModel || bootstrapModel || defaultModelForProvider(agentProvider);
    const nextEffort = normalizeAgentEffort(agentProvider, profile.reasoningEffort);
    const syncKey = `${agentProvider}|${profileModel}|${bootstrapModel}|${nextEffort}`;
    if (providerSelectionSyncKeyRef.current === syncKey) return;
    providerSelectionSyncKeyRef.current = syncKey;
    if (nextModel && nextModel !== agentSelectedModelRef.current) {
      setAgentSelectedModel(nextModel);
    }
    if (nextEffort !== agentSelectedEffortRef.current) {
      setAgentSelectedEffort(nextEffort);
    }
  }, [agentProvider, appSettings.agent.providerProfiles, agentBootstrap, settingsReady]);

  const newAgentThread = useCallback((cwd?: string | null) => {
    setAgentBootstrap((prev) => (prev ? { ...prev } : prev));
    const nextCwd = cwd ?? pendingAgentCwdRef.current ?? workspaceRef.current?.root ?? null;
    const provider = normalizeAgentProvider(agentProviderRef.current);
    const profile = getAgentProviderProfile(
      appSettingsRef.current.agent.providerProfiles,
      provider,
    );
    const model =
      agentSelectedModelRef.current ||
      profile.defaultModel.trim() ||
      agentBootstrap?.defaultModel ||
      defaultModelForProvider(provider) ||
      null;
    if (model && model !== agentSelectedModelRef.current) {
      agentSelectedModelRef.current = model;
      setAgentSelectedModel(model);
    }
    pendingAgentCwdRef.current = nextCwd;
    setAgentSession({
      threadId: null,
      thread: null,
      items: [],
      activeTurnId: null,
      pendingApprovals: [],
      diff: null,
      plan: [],
      model,
      reasoningEffort: normalizeAgentEffort(
        provider,
        agentSelectedEffortRef.current || profile.reasoningEffort,
      ),
      cwd: nextCwd,
      running: false,
    });
  }, [agentBootstrap?.defaultModel]);

  const deleteAgentThread = useCallback(
    async (threadId: string) => {
      try {
        await coreRequest({ method: "agentDeleteThread", params: { threadId } });
        setAgentThreads((prev) => prev.filter((thread) => thread.id !== threadId));
        if (agentSessionRef.current?.threadId === threadId) {
          setAgentSession(null);
        }
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
      }
    },
    [showToast],
  );

  const renameAgentThread = useCallback(
    async (threadId: string, name: string) => {
      try {
        const response = await coreRequest({ method: "agentRenameThread", params: { threadId, name } });
        if (response.kind === "agentThread") {
          const updated = response.data;
          setAgentThreads((prev) => prev.map((thread) => (thread.id === threadId ? updated : thread)));
          setAgentSession((prev) =>
            prev?.threadId === threadId && prev.thread
              ? { ...prev, thread: { ...prev.thread, title: updated.title } }
              : prev,
          );
        }
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
      }
    },
    [showToast],
  );

  const pinAgentThread = useCallback(
    async (threadId: string, pinned: boolean) => {
      try {
        const response = await coreRequest({ method: "agentPinThread", params: { threadId, pinned } });
        if (response.kind === "agentThread") {
          const updated = response.data;
          setAgentThreads((prev) => prev.map((thread) => (thread.id === threadId ? updated : thread)));
        }
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
      }
    },
    [showToast],
  );

  const respondAgentApproval = useCallback(
    async (requestId: string, decision: string, answer?: string) => {
      try {
        await coreRequest({
          method: "agentRespondApproval",
          params: { requestId, decision, answer: answer ?? null },
        });
        setAgentSession((prev) =>
          prev
            ? {
                ...prev,
                pendingApprovals: prev.pendingApprovals.filter(
                  (approval) => approval.requestId !== requestId,
                ),
              }
            : prev,
        );
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
      }
    },
    [showToast],
  );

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

  const toggleLeftPanel = useCallback(() => {
    setLeftCollapsed((collapsed) => !collapsed);
  }, []);

  const toggleRightPanel = useCallback(() => {
    setRightCollapsed((collapsed) => !collapsed);
  }, []);

  const requestOrchestrate = useCallback(
    async (request: CoreRequest): Promise<CoreResponse | null> => {
      try {
        const response = await coreRequest(request);
        if (response.kind === "orchestrate") {
          setOrchestrateSnapshot(reconcileOrchestrateSnapshot(response.data));
        }
        return response;
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
        return null;
      }
    },
    [showToast],
  );

  const updateOrchestrateSettings = useCallback(
    (next: OrchestrateSettings) => {
      handleSettingsChange({ ...appSettingsRef.current, orchestrate: next });
    },
    [handleSettingsChange],
  );

  const selectOrchestrateProject = useCallback(
    (root: string) => {
      const clean = root.trim();
      if (!clean) return;
      const current = appSettingsRef.current;
      const match =
        current.orchestrate.projectRoots.find(
          (item) => normalizePathKey(item) === normalizePathKey(clean),
        ) ?? clean;
      if (
        normalizePathKey(current.orchestrate.selectedProjectRoot) === normalizePathKey(match)
      ) {
        return;
      }
      handleSettingsChange({
        ...current,
        orchestrate: { ...current.orchestrate, selectedProjectRoot: match },
      });
      showToast(
        trf(uiLocale, "Selected project {name}", { name: projectNameFromPath(match) }),
      );
    },
    [handleSettingsChange, showToast, uiLocale],
  );

  const addOrchestrateProject = useCallback(async () => {
    const picked = await pickFolder();
    if (!picked) return;
    const clean = picked.trim();
    if (!clean) return;
    const current = appSettingsRef.current;
    const existing = current.orchestrate.projectRoots.find(
      (root) => normalizePathKey(root) === normalizePathKey(clean),
    );
    const selected = existing ?? clean;
    const projectRoots = existing
      ? current.orchestrate.projectRoots
      : [...current.orchestrate.projectRoots, clean].slice(0, 32);
    handleSettingsChange({
      ...current,
      orchestrate: {
        ...current.orchestrate,
        projectRoots,
        selectedProjectRoot: selected,
      },
    });
    showToast(
      trf(uiLocale, "Added project {name}", { name: projectNameFromPath(selected) }),
    );
  }, [handleSettingsChange, showToast, uiLocale]);

  const selectOrchestrateWorker = useCallback((runId: string, workerId: string | null) => {
    setSelectedOrchestrateRunId(runId);
    setSelectedOrchestrateWorkerId(workerId);
  }, []);

  const openOrchestrateSurface = useCallback((surface: string, targetId?: string) => {
    setOrchestrateOpenRequest({ surface, targetId, nonce: Date.now() });
  }, []);

  const startOrchestration = useCallback(
    async (
      text: string,
      options: {
        title?: string;
        workerCount?: number;
        provider?: string;
        machineId?: string;
        projectRoot?: string;
        topicId?: string | null;
      } = {},
    ) => {
      const trimmed = text.trim();
      if (!trimmed) return null;
      const settings = appSettingsRef.current;
      const provider = normalizeAgentProvider(options.provider ?? agentProviderRef.current);
      const providerProfile = getAgentProviderProfile(
        settings.agent.providerProfiles,
        provider,
      );
      const permission = normalizePermissionMode(provider, providerProfile.permissionMode);
      const response = await requestOrchestrate({
        method: "orchestrateStart",
        params: {
          prompt: trimmed,
          title: options.title ?? null,
          provider,
          model: agentSelectedModelRef.current || null,
          reasoningEffort: providerProfile.reasoningEffort || agentSelectedEffortRef.current || null,
          permissionMode: permission,
          machineId: options.machineId ?? settings.orchestrate.selectedMachineId,
          projectRoot:
            options.projectRoot ??
            (settings.orchestrate.selectedProjectRoot ||
              settings.orchestrate.projectRoots[0] ||
              workspaceRef.current?.root ||
              null),
          workerCount: options.workerCount ?? settings.agent.parallelWorkers,
          topicId: options.topicId ?? null,
        },
      });
      if (response?.kind === "orchestrate") {
        const activeId = response.data.activeRunId ?? response.data.runs[0]?.id ?? null;
        const run = response.data.runs.find((item) => item.id === activeId) ?? null;
        setSelectedOrchestrateRunId(activeId);
        setSelectedOrchestrateWorkerId(run?.workers[0]?.id ?? null);
      }
      return response;
    },
    [requestOrchestrate],
  );

  const handleOrchestrateWorkerMessage = useCallback(
    async (runId: string, workerId: string, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const response = await requestOrchestrate({
        method: "orchestrateWorkerMessage",
        params: { runId, workerId, text: trimmed },
      });
      if (response) {
        setSelectedOrchestrateRunId(runId);
        setSelectedOrchestrateWorkerId(workerId);
        showToast(
          trf(uiLocale, "Sent to {worker}: {text}", {
            worker: workerId,
            text: `${trimmed.slice(0, 42)}${trimmed.length > 42 ? "…" : ""}`,
          }),
        );
      }
    },
    [requestOrchestrate, showToast, uiLocale],
  );

  const handleModeChange = useCallback((next: AppMode) => {
    // Orchestrate unmounts the Code/Agent shell, so snapshot the live editor
    // before leaving Code to preserve both saved and unsaved document content.
    const snapshot = codeCanvasRef.current?.getSnapshot();
    const activeId = activeRealDocIdRef.current;
    if (snapshot && activeId !== null) {
      const current = realDocsRef.current.get(activeId);
      if (current) {
        realDocsRef.current.set(activeId, {
          ...current,
          content: snapshot.content,
          dirty: snapshot.dirty,
        });
      }
      setRealTabs((prev) =>
        prev.map((tab) =>
          tab.docId === activeId
            ? { ...tab, content: snapshot.content, dirty: snapshot.dirty }
            : tab,
        ),
      );
    }
    setMode(next);
    try {
      window.localStorage.setItem("lumina.lastMode", next);
    } catch {
      // Workspace mode preference is optional in restricted previews.
    }
    if (next === "agent") {
      // Agent mode starts with the Codex chat surface; the terminal is opened explicitly.
      setConsoleOpen(false);
    }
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

  const handleAddAgentProject = useCallback(async () => {
    const picked = await pickFolder();
    if (!picked) return;
    const clean = picked.trim();
    if (!clean) return;
    const key = normalizePathKey(clean);
    const existingRoots = agentProjectRootsRef.current.length > 0
      ? agentProjectRootsRef.current
      : workspaceRef.current?.root
        ? [workspaceRef.current.root]
        : [];
    if (existingRoots.some((root) => normalizePathKey(root) === key)) {
      showToast("That project is already in Agent mode");
      return;
    }
    const nextRoots = [...existingRoots, clean];
    agentProjectRootsRef.current = nextRoots;
    setAgentProjectRoots(nextRoots);
    const merged: AppSettings = {
      ...appSettingsRef.current,
      agent: { ...appSettingsRef.current.agent, projectRoots: nextRoots },
    };
    appSettingsRef.current = merged;
    setAppSettings(merged);
    persistSettings(merged);
    showToast(`Added project ${projectNameFromPath(clean)}`);
  }, [persistSettings, showToast]);

  const openWorkspacePath = useCallback(async (path: string): Promise<boolean> => {
    if (!path.trim()) return false;
    try {
      await flushCode().catch(() => {});
      const response = await coreRequest({
        method: "workspaceOpenFolder",
        params: { path },
      });
      if (response.kind === "workspace") {
        const previousDocIds = [...realDocsRef.current.keys()];
        for (const docId of previousDocIds) {
          try {
            await coreRequest({ method: "documentClose", params: { docId } });
          } catch {
            // Best-effort cleanup when switching projects.
          }
        }
        realDocsRef.current.clear();
        activeRealDocIdRef.current = null;
        activeDocRef.current = null;
        demoDocsRef.current.clear();
        setRealTabs([]);
        setActiveRealDocId(null);
        setDemoTabs([]);
        setActiveDemoFile(null);
        setDemoDirty({});
        setWorkspace(response.data);
        workspaceRef.current = response.data;
        setHasRealEditors(true);
        setMode("code");
        void refreshAgentBootstrap(response.data.root);
        requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
        showToast(`Opened ${response.data.name} / main`);
        return true;
      } else {
        showToast("Unable to open that project folder");
        return false;
      }
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
      return false;
    }
  }, [flushCode, refreshAgentBootstrap, showToast]);

  const handleOpenFolderDialog = useCallback(async () => {
    const path = await pickFolder();
    if (path) await openWorkspacePath(path);
  }, [openWorkspacePath]);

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

  const handleSaveAll = useCallback(async () => {
    await flushCode();
    if (demoMode) {
      const names = Array.from(demoDocsRef.current.keys());
      for (const name of names) {
        const current = demoDocsRef.current.get(name);
        if (current) demoDocsRef.current.set(name, { ...current, dirty: false });
      }
      setDemoDirty({});
      showToast("Saved all preview files");
      return;
    }
    let savedCount = 0;
    let untitled = 0;
    for (const tab of realTabs) {
      try {
        const response = await coreRequest({ method: "documentSave", params: { docId: tab.docId } });
        if (response.kind === "saved") {
          savedCount += 1;
          const patch = { revision: response.data.revision, dirty: false, path: response.data.path, name: response.data.name };
          const current = realDocsRef.current.get(tab.docId);
          if (current) realDocsRef.current.set(tab.docId, { ...current, ...patch });
          setRealTabs((prev) => prev.map((item) => (item.docId === tab.docId ? { ...item, ...patch } : item)));
        }
      } catch (error) {
        if ((error as CoreError).code === "needsPath") untitled += 1;
        else throw error;
      }
    }
    if (savedCount > 0) showToast(`Saved ${savedCount} file${savedCount === 1 ? "" : "s"}`);
    else if (untitled > 0) showToast("Untitled files need a path before they can be saved");
    else showToast("All files are already saved");
  }, [demoMode, flushCode, realTabs, showToast]);

  const handleCloseAll = useCallback(async () => {
    await handleSaveAll();
    await flushCode();
    if (demoMode) {
      setDemoTabs([]);
      setActiveDemoFile(null);
      showToast("Closed all preview tabs");
      return;
    }
    for (const tab of realTabs) {
      try {
        await coreRequest({ method: "documentClose", params: { docId: tab.docId } });
      } catch {
        // The document may already be closed in the core.
      }
      realDocsRef.current.delete(tab.docId);
    }
    setRealTabs([]);
    setActiveRealDocId(null);
    showToast("Closed all tabs");
  }, [demoMode, flushCode, handleSaveAll, realTabs, showToast]);

  const handleFind = useCallback(() => {
    if (!fileName) {
      showToast("Open a file before searching");
      return;
    }
    codeCanvasRef.current?.find();
  }, [fileName, showToast]);

  const handleDocumentSaved = useCallback((result: SaveDocumentResult) => {
    const snapshot = codeCanvasRef.current?.getSnapshot();
    const patch = {
      path: result.path,
      name: result.name,
      revision: result.revision,
      dirty: result.dirty,
      language: inferLanguageFromPath(result.path),
      ...(snapshot ? { content: snapshot.content } : {}),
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
    setConsoleOpen((open) => {
      const next = !open;
      if (next && !terminalSessionsRef.current.some((session) => session.owner === "user" && session.running)) {
        void ensureUserTerminal(false);
      }
      return next;
    });
  }, [ensureUserTerminal]);

  const handleRunCommand = useCallback(() => {
    void runTerminalCommand("cargo run");
  }, [runTerminalCommand]);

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
    showToast("Showing changed files in the Code detail panel");
    requestAnimationFrame(() => codeCanvasRef.current?.requestMeasure());
  }, [showToast]);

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

  const sendAgentMessage = useCallback(
    async (text: string, explicitThreadId?: string | null) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const threadId = explicitThreadId ?? agentSessionRef.current?.threadId ?? null;
      const agentSettings = appSettingsRef.current.agent;
      if (agentSettings.agents.length > 0 && !agentSettings.agents.some((agent) => agent.enabled)) {
        showToast("Enable at least one agent in Settings → Agents before sending");
        return;
      }
      const activeAgent =
        agentSettings.agents.find((agent) => agent.id === agentSettings.defaultAgent && agent.enabled) ??
        agentSettings.agents.find((agent) => agent.enabled) ??
        agentSettings.agents.find((agent) => agent.id === agentSettings.defaultAgent) ??
        agentSettings.agents[0] ?? {
          id: agentSettings.defaultAgent || "scout",
          name: "Scout",
          role: "Bug triage & investigation",
          enabled: true,
          model: "auto",
          fallbackModel: "automatic",
          reasoningEffort: "high",
          toolAccess: "askBeforeChanges",
          contextWindow: "workspaceOpenFiles",
          memory: true,
          streamResponses: true,
          isolation: "gitWorktree",
          approvalPolicy: "alwaysAsk",
          budget: "noLimit",
          instructions: "Prefer small, reviewable edits. Run tests before proposing a diff.",
        };
      const activeProvider = normalizeAgentProvider(agentProviderRef.current);
      const currentProviderProfile = getAgentProviderProfile(
        appSettingsRef.current.agent.providerProfiles,
        activeProvider,
      );
      const requestedModel =
        agentSelectedModelRef.current && agentSelectedModelRef.current !== "auto"
          ? agentSelectedModelRef.current
          : currentProviderProfile.defaultModel.trim() ||
            (activeAgent?.model && activeAgent.model !== "auto" ? activeAgent.model : null);
      const requestedEffort = normalizeAgentEffort(
        activeProvider,
        agentSelectedEffortRef.current ||
          currentProviderProfile.reasoningEffort ||
          activeAgent?.reasoningEffort,
      );
      const baseApproval = activeAgent?.approvalPolicy || "alwaysAsk";
      const requestedApproval =
        agentSettings.autoApprove && baseApproval === "alwaysAsk"
          ? "autoApproveSafe"
          : baseApproval;
      const requestedPermissionMode = normalizePermissionMode(
        activeProvider,
        currentProviderProfile.permissionMode || agentSettings.codexPermissionMode,
      );
      const contextBits: string[] = [];
      if (appSettingsRef.current.models.sendContext) {
        const workspaceRoot = workspaceRef.current?.root;
        if (workspaceRoot) contextBits.push(`Workspace root: ${workspaceRoot}`);
        const activePath = demoMode ? activeDemoFile : activeDocRef.current?.path ?? null;
        if (activePath) contextBits.push(`Active file: ${activePath}`);
      }
      const requestedInstructions = [activeAgent?.instructions?.trim(), contextBits.length ? `Context:\n${contextBits.join("\n")}` : ""]
        .filter(Boolean)
        .join("\n\n");
      try {
        const response = await coreRequest({
          method: "agentSendMessage",
          params: {
            threadId,
            text: trimmed,
            cwd: threadId
              ? agentSessionRef.current?.cwd ?? workspaceRef.current?.root ?? null
              : pendingAgentCwdRef.current ?? agentSessionRef.current?.cwd ?? workspaceRef.current?.root ?? null,
            model: requestedModel,
            reasoningEffort: requestedEffort,
            provider: activeProvider,
            instructions: requestedInstructions || null,
            toolAccess: activeAgent?.toolAccess ?? null,
            approvalPolicy: requestedApproval,
            permissionMode: requestedPermissionMode,
          },
        });
        if (response.kind === "agentSession") {
          pendingAgentCwdRef.current = null;
          setAgentSession(response.data);
          if (response.data.threadId) {
            const current = agentThreadsRef.current.find((thread) => thread.id === response.data.threadId);
            if (current) {
              setAgentThreads((prev) => prev.map((thread) => (thread.id === current.id ? current : thread)));
            }
          }
        }
      } catch (error) {
        showToast((error as CoreError).message ?? String(error));
      }
    },
    [activeDemoFile, demoMode, showToast],
  );

  const stopAgentTurn = useCallback(async () => {
    const session = agentSessionRef.current;
    if (!session?.threadId || !session.activeTurnId) return;
    try {
      await coreRequest({
        method: "agentInterrupt",
        params: { threadId: session.threadId, turnId: session.activeTurnId },
      });
    } catch (error) {
      showToast((error as CoreError).message ?? String(error));
    }
  }, [showToast]);

  const handleReplySend = useCallback(
    (text: string) => {
      if (mode === "agent" || mode === "code") {
        void sendAgentMessage(text);
        return;
      }
      if (selectedOrchestrateRunId && selectedOrchestrateWorkerId) {
        void handleOrchestrateWorkerMessage(
          selectedOrchestrateRunId,
          selectedOrchestrateWorkerId,
          text,
        );
        return;
      }
      void startOrchestration(text);
      showToast(
        trf(uiLocale, "Reply queued: {text}", {
          text: `${text.slice(0, 38)}${text.length > 38 ? "…" : ""}`,
        }),
      );
    },
    [
      handleOrchestrateWorkerMessage,
      mode,
      selectedOrchestrateRunId,
      selectedOrchestrateWorkerId,
      sendAgentMessage,
      showToast,
      startOrchestration,
      uiLocale,
    ],
  );

  const handleComposerSend = useCallback(
    (text: string, currentMode: AppMode) => {
      if (currentMode === "agent") {
        void sendAgentMessage(text);
        return;
      }
      if (currentMode === "orchestrate") {
        void startOrchestration(text);
        showToast(
          trf(uiLocale, "Sent to {worker}: {text}", {
            worker: "Lumina Lead",
            text: `${text.slice(0, 42)}${text.length > 42 ? "…" : ""}`,
          }),
        );
        return;
      }
      const target = currentMode === "code" ? "Lumina" : "Lumina Lead";
      showToast(`Sent to ${target}: ${text.slice(0, 42)}${text.length > 42 ? "…" : ""}`);
    },
    [sendAgentMessage, showToast, startOrchestration, uiLocale],
  );

  const resetSettingsToDefaults = useCallback(() => {
    const defaults: AppSettings = { ...appSettingsRef.current, brightness: 1, general: { language: "English", startup: "restoreLastWorkspace", autoUpdate: true, updateChannel: "stable", restoreSession: true, workspaceTrust: true, telemetry: false }, appearance: { theme: "charcoal", accent: "orange", density: "compact", uiFont: "Inter", uiFontSize: 13, uiScale: 100, reducedMotion: false }, editor: { fontSize: 14, fontFamily: "Fira Code", lineHeight: 1.6, wordWrap: false, ligatures: true, tabSize: 2, fontSmoothing: true, minimap: false, breadcrumbs: true, renderWhitespace: false, autoSave: "afterDelay", formatOnSave: true, trimWhitespace: false }, terminal: { fontSize: 12, fontFamily: "Cascadia Mono", cursorBlink: true, scrollback: 5000, shell: "auto", startDirectory: "workspaceRoot", cursorStyle: "bar", revealOnLaunch: false }, agent: { provider: "codex", projectRoots: [], defaultAgent: "scout", parallelWorkers: 3, retryFailedRuns: 2, timeoutMinutes: 15, autoApprove: false, codexPermissionMode: "requestApproval", claudePermissionMode: "manual", providerProfiles: defaultAgentProviderProfiles(), agents: [] }, orchestrate: DEFAULT_ORCHESTRATE_SETTINGS, models: { anthropicEnabled: true, openaiEnabled: true, localEnabled: false, defaultModel: "auto", fallbackOnError: true, sendContext: true, localEndpoint: "http://localhost:11434" }, permissions: { fileAccess: "ask", terminalCommands: "ask", networkRequests: "ask", secrets: "alwaysAsk", pluginAccess: "workspaceOnly", clipboardRead: true, clipboardHistory: false, auditLog: true, retention: "30d" }, shortcuts: { keymap: "lumina", conflictPolicy: "warn", showHints: true }, advanced: { logLevel: "info", hardwareAcceleration: true, proxyMode: "system", proxyUrl: "http://localhost:7890", cachePath: "App data / cache", shareDiagnostics: false } };
    handleSettingsChange(defaults);
  }, [handleSettingsChange]);

  const resetLayoutToDefaults = useCallback(() => {
    setLayout({ ...DEFAULT_LAYOUT });
    saveSettings({ ...DEFAULT_LAYOUT });
    showToast("Layout reset to defaults");
  }, [saveSettings, showToast]);

  const updateEditorFontSize = useCallback(
    (value: number) => {
      const next = Math.min(30, Math.max(9, Math.round(value)));
      handleSettingsChange({
        ...appSettingsRef.current,
        editor: { ...appSettingsRef.current.editor, fontSize: next },
      });
    },
    [handleSettingsChange],
  );

  const handleBrightnessChange = useCallback(
    (value: number) => {
      const next = Math.min(1.2, Math.max(0.8, value));
      brightnessRef.current = next;
      setBrightness(next);
      const merged = { ...appSettingsRef.current, brightness: next, layout };
      appSettingsRef.current = merged;
      setAppSettings(merged);
      persistSettings(merged);
    },
    [layout, persistSettings],
  );

  const handlePermissionModeChange = useCallback(
    (nextMode: string) => {
      const current = appSettingsRef.current;
      const provider = normalizeAgentProvider(agentProviderRef.current);
      const permissionMode = normalizePermissionMode(provider, nextMode);
      const providerProfiles = updateAgentProviderProfile(
        current.agent.providerProfiles,
        provider,
        { permissionMode },
      );
      const agent = {
        ...current.agent,
        providerProfiles,
        ...(provider === "claude"
          ? { claudePermissionMode: permissionMode }
          : provider === "codex"
            ? { codexPermissionMode: permissionMode }
            : {}),
      };
      handleSettingsChange({ ...current, agent });
    },
    [handleSettingsChange],
  );

  const handleAgentEffortChange = useCallback(
    (nextEffort: string) => {
      const provider = normalizeAgentProvider(agentProviderRef.current);
      const reasoningEffort = normalizeAgentEffort(provider, nextEffort);
      setAgentSelectedEffort(reasoningEffort);
      const current = appSettingsRef.current;
      const providerProfiles = updateAgentProviderProfile(
        current.agent.providerProfiles,
        provider,
        { reasoningEffort },
      );
      handleSettingsChange({
        ...current,
        agent: { ...current.agent, providerProfiles },
      });
    },
    [handleSettingsChange],
  );

  const handleAgentModelChange = useCallback(
    (nextModel: string) => {
      const provider = normalizeAgentProvider(agentProviderRef.current);
      const model = nextModel.trim();
      setAgentSelectedModel(model);
      const persistedModel =
        (provider === "antigravity" || provider === "hermes") && model === "default"
          ? ""
          : model;
      const current = appSettingsRef.current;
      const providerProfiles = updateAgentProviderProfile(
        current.agent.providerProfiles,
        provider,
        { defaultModel: persistedModel },
      );
      handleSettingsChange({
        ...current,
        agent: { ...current.agent, providerProfiles },
      });
    },
    [handleSettingsChange],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && (key === "," || key === "g")) { event.preventDefault(); setSettingsOpen(true); return; }
      if (event.key === "Escape" && settingsOpen) { event.preventDefault(); setSettingsOpen(false); return; }
      if (event.key === "F5" && event.shiftKey) {
        event.preventDefault();
        setDockTab("debug");
        handleDebugStop();
        return;
      }
      if (event.key === "F5") {
        event.preventDefault();
        setConsoleOpen(true);
        setDockTab("debug");
        if (debugSessionRef.current?.sessionId) void handleDebugContinue();
        else void handleDebugStart();
        return;
      }
      if (event.key === "F6") {
        event.preventDefault();
        setConsoleOpen(true);
        setDockTab("debug");
        handleDebugPause();
        return;
      }
      if (event.key === "F10") {
        event.preventDefault();
        setConsoleOpen(true);
        setDockTab("debug");
        handleDebugStep("debugStepOver");
        return;
      }
      if (event.key === "F11" && event.shiftKey) {
        event.preventDefault();
        setConsoleOpen(true);
        setDockTab("debug");
        handleDebugStep("debugStepOut");
        return;
      }
      if (event.key === "F11") {
        event.preventDefault();
        setConsoleOpen(true);
        setDockTab("debug");
        handleDebugStep("debugStepIn");
        return;
      }
      if (event.key === "F7") {
        event.preventDefault();
        void runTerminalCommand("cargo build");
        return;
      }
      if (event.key === "F9") {
        event.preventDefault();
        const snapshot = codeCanvasRef.current?.getSnapshot();
        if (snapshot) {
          void handleToggleBreakpoint(snapshot.cursorLine + 1 + lineOffset);
        }
        return;
      }
      if (!mod) return;
      if (event.altKey && key === "s") {
        event.preventDefault();
        void handleSaveAll();
        return;
      }
      if (event.altKey && key === "w") {
        event.preventDefault();
        void handleCloseAll();
        return;
      }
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
        updateEditorFontSize(appSettingsRef.current.editor.fontSize + 1);
      } else if (key === "-") {
        event.preventDefault();
        updateEditorFontSize(appSettingsRef.current.editor.fontSize - 1);
      } else if (key === "0") {
        event.preventDefault();
        updateEditorFontSize(EDITOR_DEFAULT_FONT);
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [
    handleCloseAll,
    handleCloseDocument,
    handleModeChange,
    handleNewFile,
    handleSaveAll,
    handleOpenFileDialog,
    handleOpenFolderDialog,
    handleToggleBreakpoint,
    lineOffset,
    runTerminalCommand,
    updateEditorFontSize,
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

  useEffect(() => {
    if (!debugReveal || debugReveal.path !== activeDebugPath) return;
    const frame = requestAnimationFrame(() => {
      codeCanvasRef.current?.revealLine(debugReveal.line);
    });
    return () => cancelAnimationFrame(frame);
  }, [activeDebugPath, debugReveal]);

  useEffect(() => {
    const activeFrame = debugSession?.stackFrames.find((frame) => frame.id === debugSession.activeFrameId);
    if (!activeFrame?.source?.path) return;
    if (activeFrame.source.path === activeDebugPath) {
      codeCanvasRef.current?.revealLine(activeFrame.line);
    }
  }, [activeDebugPath, debugSession?.activeFrameId, debugSession?.stackFrames]);
  const workspaceName = workspace?.name ?? "Aurora";
  const configuredOrchestrateRoots = appSettings.orchestrate.projectRoots ?? [];
  const orchestrateProjectRoot =
    configuredOrchestrateRoots.find(
      (root) =>
        normalizePathKey(root) ===
        normalizePathKey(appSettings.orchestrate.selectedProjectRoot),
    ) ??
    configuredOrchestrateRoots[0] ??
    workspace?.root ??
    "";
  const orchestrateProjectName = orchestrateProjectRoot
    ? projectNameFromPath(orchestrateProjectRoot)
    : "";
  const orchestrateWorkspace: WorkspaceSnapshot | null = orchestrateProjectRoot
    ? { root: orchestrateProjectRoot, name: orchestrateProjectName, children: [] }
    : null;
  const agentProviderLabel = getAgentProviderLabel(agentProvider);
  const currentProviderProfile = getAgentProviderProfile(
    appSettings.agent.providerProfiles,
    agentProvider,
  );
  const currentProviderModels =
    agentBootstrap?.provider &&
    agentProviderMatches(agentProvider, agentBootstrap.provider) &&
    agentBootstrap.models.length > 0
      ? agentBootstrap.models
      : agentProviderSeedModels(agentProvider);
  const currentPermissionMode = normalizePermissionMode(
    agentProvider,
    currentProviderProfile.permissionMode,
  );
  const contextName = fileName ?? "No file open";
  const activeOrchestrateRun =
    orchestrateSnapshot?.runs.find((run) => run.id === selectedOrchestrateRunId) ??
    orchestrateSnapshot?.runs.find((run) => run.id === orchestrateSnapshot.activeRunId) ??
    orchestrateSnapshot?.runs[0] ??
    null;
  const selectedOrchestrateWorker =
    activeOrchestrateRun?.workers.find((worker) => worker.id === selectedOrchestrateWorkerId) ??
    activeOrchestrateRun?.workers[0] ??
    null;
  const orchestrateReplyEntity = selectedOrchestrateWorker
    ? `${selectedOrchestrateWorker.id} · ${tr(uiLocale, selectedOrchestrateWorker.name)}`
    : "Lumina Lead";

  return (
    <LocaleContext.Provider value={uiLocale}>
      <div
        className={`app-shell theme-${appSettings.appearance.theme} accent-${appSettings.appearance.accent} ${leftCollapsed ? "is-left-collapsed" : ""} ${rightCollapsed ? "is-right-collapsed" : ""} ${mode === "orchestrate" ? "is-orca-mode" : ""} ${appSettings.appearance.reducedMotion ? "reduce-motion" : ""} ${appSettings.shortcuts.showHints ? "" : "hide-shortcut-hints"}`}
        ref={shellRef}
        style={{ ...shellStyle, ...settingsCssVars }}
        data-settings-ready={settingsReady ? "1" : "0"}
        data-mode={mode}
        data-density={appSettings.appearance.density}
        data-locale={uiLocale}
        data-ui-font-size={appSettings.appearance.uiFontSize}
        data-ui-font-scale={uiFontScale.toFixed(3)}
      >
      {mode !== "orchestrate" && (
        <>
      <Sidebar
        mode={mode}
        search={search}
        onSearchChange={setSearch}
        demoMode={demoMode}
        workspace={workspace}
        workspaceName={workspaceName}
        selectedDemoFile={activeDemoFile}
        selectedRealPath={activeRealDoc?.path ?? null}
        onSelectDemoFile={(name) => void handleSelectDemoFile(name)}
        onSelectRealFile={(path) => void openRealFile(path)}
        onOpenFileDialog={() => void handleOpenFileDialog()}
        onOpenFolderDialog={() => void handleOpenFolderDialog()}
        onAddAgentProject={() => void handleAddAgentProject()}
        onToast={showToast}
        onOpenSettings={() => setSettingsOpen(true)}
        brightness={brightness}
        onBrightnessChange={handleBrightnessChange}
        agentThreads={agentThreads}
        agentProjectRoots={agentProjectRoots}
        activeThreadId={agentSession?.threadId ?? null}
        agentAvailable={Boolean(agentBootstrap?.available)}
        agentProviderLabel={agentProviderLabel}
        onOpenAgentThread={(threadId) => void openAgentThread(threadId)}
        onNewAgentThread={(cwd) => newAgentThread(cwd)}
        onDeleteAgentThread={(threadId) => void deleteAgentThread(threadId)}
        onRenameAgentThread={(threadId, name) => void renameAgentThread(threadId, name)}
        onPinAgentThread={(threadId, pinned) => void pinAgentThread(threadId, pinned)}
        orchestrateSnapshot={orchestrateSnapshot}
        orchestrateSettings={appSettings.orchestrate}
        orchestrateProjectRoot={orchestrateProjectRoot}
        orchestrateProjectName={orchestrateProjectName}
        selectedOrchestrateRunId={selectedOrchestrateRunId}
        selectedOrchestrateWorkerId={selectedOrchestrateWorkerId}
        selectedOrchestrateBotId={selectedOrchestrateBotId}
        onSelectOrchestrateWorker={selectOrchestrateWorker}
        onSelectOrchestrateBot={(botId) => setSelectedOrchestrateBotId(botId)}
        onAddOrchestrateProject={() => void addOrchestrateProject()}
        onSelectOrchestrateProject={selectOrchestrateProject}
        onOpenOrchestrateSurface={openOrchestrateSurface}
        leftCollapsed={leftCollapsed}
        onToggleLeft={toggleLeftPanel}
      />

      <main className="center-column">
        <TabBar
          mode={mode}
          provider={agentProvider}
          providerLabel={agentProviderLabel}
          openTabs={codeTabs}
          activeTabId={activeTabId}
          onActivateTab={(id) => void handleActivateTab(id)}
          onCloseTab={(id) => void handleCloseTab(id)}
          onNewFile={() => void handleNewFile()}
          onOpenFileDialog={() => void handleOpenFileDialog()}
          onOpenFolderDialog={() => void handleOpenFolderDialog()}
          onToggleConsole={handleToggleConsole}
          onSave={handleSave}
          onSaveAll={() => void handleSaveAll()}
          onCloseAll={() => void handleCloseAll()}
          onFind={handleFind}
          onOpenSettings={() => setSettingsOpen(true)}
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
                  <BottomDock
                    output={terminalOutput}
                    terminalSessions={terminalSessions}
                    activeTerminalId={activeTerminalId}
                    terminalData={terminalData}
                    onTerminalInput={sendTerminalInput}
                    onTerminalResize={resizeTerminal}
                    onSelectTerminal={(sessionId) => {
                      setActiveTerminalId(sessionId);
                      activeTerminalIdRef.current = sessionId;
                    }}
                    onNewTerminal={() => void createTerminalSession()}
                    onKillTerminal={killTerminalSession}
                    running={terminalRunning}
                    onRun={runTerminalCommand}
                    debugSession={
                      debugSession ?? {
                        sessionId: null,
                        status: "idle",
                        configuration: null,
                        capabilities: [],
                        threads: [],
                        activeThreadId: null,
                        stackFrames: [],
                        activeFrameId: null,
                        scopes: [],
                        variables: [],
                        breakpoints: [],
                        output: [],
                        error: null,
                      }
                    }
                    activeDebugPath={activeDebugPath}
                    onDebugStart={() => void handleDebugStart()}
                    onDebugContinue={handleDebugContinue}
                    onDebugPause={handleDebugPause}
                    onDebugStepOver={() => handleDebugStep("debugStepOver")}
                    onDebugStepIn={() => handleDebugStep("debugStepIn")}
                    onDebugStepOut={() => handleDebugStep("debugStepOut")}
                    onDebugStop={handleDebugStop}
                    onDebugSelectFrame={handleDebugSelectFrame}
                    onDebugRemoveBreakpoint={(breakpointId) =>
                      void runDebugCommand(() => ({
                        method: "debugRemoveBreakpoint",
                        params: { breakpointId },
                      }))
                    }
                    onDebugEvaluate={handleDebugEvaluate}
                    onOpenSource={(path, line) => revealDebugSource(path, line)}
                    tab={dockTab}
                    onTabChange={setDockTab}
                    terminalFontFamily={appSettings.terminal.fontFamily}
                    terminalFontSize={appSettings.terminal.fontSize}
                    terminalCursorBlink={appSettings.terminal.cursorBlink}
                    terminalCursorStyle={appSettings.terminal.cursorStyle}
                    terminalScrollback={appSettings.terminal.scrollback}
                  />
              }
              debugSourcePath={activeDebugPath}
              debugBreakpoints={debugSession?.breakpoints ?? []}
              debugExecutionLine={
                debugSession?.stackFrames.find((frame) => frame.id === debugSession.activeFrameId)?.line ?? null
              }
              onToggleBreakpoint={(line) => void handleToggleBreakpoint(line)}
              onEditorFontSizeReset={() => updateEditorFontSize(EDITOR_DEFAULT_FONT)}
              editorFontSize={appSettings.editor.fontSize}
              editorFontFamily={appSettings.editor.fontFamily}
              editorLineHeight={appSettings.editor.lineHeight}
              editorTabSize={appSettings.editor.tabSize}
              editorRenderWhitespace={appSettings.editor.renderWhitespace}
              editorMinimap={appSettings.editor.minimap}
              editorWordWrap={appSettings.editor.wordWrap}
              editorLigatures={appSettings.editor.ligatures}
              editorFontSmoothing={appSettings.editor.fontSmoothing}
              editorBreadcrumbs={appSettings.editor.breadcrumbs}
              editorAutoSave={appSettings.editor.autoSave}
              editorTrimWhitespace={appSettings.editor.trimWhitespace}
              onToggleConsole={handleToggleConsole}
              onRunCommand={handleRunCommand}
              debugSession={debugSession}
              onDebugStart={() => void handleDebugStart()}
              onDebugContinue={handleDebugContinue}
              onDebugPause={handleDebugPause}
              onDebugStepOver={() => handleDebugStep("debugStepOver")}
              onDebugStepIn={() => handleDebugStep("debugStepIn")}
              onDebugStepOut={() => handleDebugStep("debugStepOut")}
              onDebugStop={handleDebugStop}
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
            <AgentView
              session={agentSession ?? {
                threadId: null,
                thread: null,
                items: [],
                activeTurnId: null,
                pendingApprovals: [],
                diff: null,
                plan: [],
                model: agentSelectedModel || null,
                reasoningEffort: agentSelectedEffort || null,
                cwd: workspace?.root ?? null,
                running: false,
              }}
              activeThreadId={agentSession?.threadId ?? null}
              provider={agentProvider}
              providerLabel={agentProviderLabel}
              onOpenApproval={() => setDetailTabs((prev) => ({ ...prev, agent: 0 }))}
            />
          </div>
        </div>

        {mode !== "code" && (
          <Composer
            mode={mode}
            contextName={contextName}
            session={agentSession}
            models={currentProviderModels}
            selectedModel={agentSelectedModel}
            selectedEffort={agentSelectedEffort}
            permissionMode={currentPermissionMode}
            provider={agentProvider}
            providerLabel={agentProviderLabel}
            onSelectModel={handleAgentModelChange}
            onSelectEffort={handleAgentEffortChange}
            onSelectPermissionMode={handlePermissionModeChange}
            onSend={handleComposerSend}
            busy={false}
            onStop={() => void stopAgentTurn()}
            onToast={showToast}
            onStartResize={startResize}
          />
        )}

        <CenterFooter
          mode={mode}
          workspaceName={workspaceName}
          languageLabel={languageDisplayLabel(language)}
          agentModel={
            agentSelectedModel ||
            (agentBootstrap?.provider && agentProviderMatches(agentProvider, agentBootstrap.provider)
              ? agentBootstrap.defaultModel
              : defaultModelForProvider(agentProvider)) ||
            null
          }
          agentProvider={agentProviderLabel}
          agentStatus={agentSession?.running ? "Running" : "Ready"}
          orchestrateWorktrees={orchestrateSnapshot?.worktrees.length ?? 0}
          orchestrateRunning={
            activeOrchestrateRun?.workers.filter((worker) => worker.status === "running").length ?? 0
          }
          orchestrateNeedsYou={
            activeOrchestrateRun?.workers.filter((worker) => worker.status === "needs_you").length ?? 0
          }
        />
      </main>

      <aside className={`detail-column ${rightCollapsed ? "is-collapsed" : ""}`}>
        {rightCollapsed ? (
          <button
            type="button"
            className="detail-restore-rail"
            aria-label="Show right sidebar"
            title="Show right sidebar"
            onClick={toggleRightPanel}
          >
            <RightPanelIcon size={15} />
          </button>
        ) : (
          <>
            <DetailPanel
          mode={mode}
          activeTab={detailTabs[mode]}
          onTabChange={(index) => setDetailTabs((prev) => ({ ...prev, [mode]: index }))}
          onToggleRight={toggleRightPanel}
          provider={agentProvider}
          providerLabel={agentProviderLabel}
          onOpenAgentThread={(threadId) => void openAgentThread(threadId)}
          onNewCodeConversation={() => {
            newAgentThread(null);
            setDetailTabs((prev) => ({ ...prev, code: 0 }));
          }}
          onApplyChange={() => void handleApplyChange()}
          onShowDiff={handleShowDiff}
          onQuickReply={handleQuickReply}
          onOpenInCode={handleOpenInCode}
          onOpenWorkspaceFile={(root, path) => {
            const base = root.replace(/[\\/]+$/, "");
            const separator = base.includes("\\") ? "\\" : "/";
            void openRealFile(`${base}${separator}${path.split("/").join(separator)}`);
          }}
          onToast={showToast}
          agentSession={agentSession}
          agentThreads={agentThreads}
          workspaceRoot={workspace?.root ?? null}
          orchestrateSnapshot={orchestrateSnapshot}
          selectedOrchestrateRunId={selectedOrchestrateRunId}
          selectedOrchestrateWorkerId={selectedOrchestrateWorkerId}
          onSelectOrchestrateWorker={selectOrchestrateWorker}
          onOrchestrateOpenWorkspace={openWorkspacePath}
          onOrchestrateOpenWorkerChat={(workerId) => openOrchestrateSurface("chat", workerId)}
          onOrchestrateRequest={requestOrchestrate}
          terminalSessions={terminalSessions}
          activeTerminalId={activeTerminalId}
          terminalData={terminalData}
          onTerminalInput={sendTerminalInput}
          onTerminalResize={resizeTerminal}
          onSelectTerminal={(sessionId) => {
            setActiveTerminalId(sessionId);
            activeTerminalIdRef.current = sessionId;
          }}
          onNewTerminal={() => void createTerminalSession()}
          onKillTerminal={killTerminalSession}
          onRespondApproval={(requestId, decision, answer) =>
            void respondAgentApproval(requestId, decision, answer)
          }
          terminalFontFamily={appSettings.terminal.fontFamily}
          terminalFontSize={appSettings.terminal.fontSize}
          terminalCursorBlink={appSettings.terminal.cursorBlink}
          terminalCursorStyle={appSettings.terminal.cursorStyle}
          terminalScrollback={appSettings.terminal.scrollback}
        />
            {mode !== "agent" && (
              <ReplyBox
                mode={mode}
                provider={agentProvider}
                providerLabel={agentProviderLabel}
                models={currentProviderModels}
                selectedModel={agentSelectedModel}
                selectedEffort={agentSelectedEffort}
                permissionMode={currentPermissionMode}
                onSelectModel={handleAgentModelChange}
                onSelectEffort={handleAgentEffortChange}
                onSelectPermissionMode={handlePermissionModeChange}
                activeFileName={fileName ?? tr(uiLocale, "No file open")}
                seed={replySeed}
                onSend={handleReplySend}
                onStartResize={startResize}
                orchestrateEntity={orchestrateReplyEntity}
              />
            )}
          </>
        )}
      </aside>

      {!leftCollapsed && (
        <ResizeHandle kind="left" direction="horizontal" onStart={startResize} title="Resize sidebar" />
      )}
      {!rightCollapsed && (
        <ResizeHandle kind="right" direction="horizontal" onStart={startResize} title="Resize detail" />
      )}
        </>
      )}

      {mode === "orchestrate" && (
        <OrchestrateOrcaMode
          snapshot={orchestrateSnapshot}
          settings={appSettings.orchestrate}
          workspace={orchestrateWorkspace}
          selectedRunId={selectedOrchestrateRunId}
          selectedWorkerId={selectedOrchestrateWorkerId}
          selectedBotId={selectedOrchestrateBotId}
          openRequest={orchestrateOpenRequest}
          provider={agentProvider}
          providerProfiles={appSettings.agent.providerProfiles}
          selectedEffort={agentSelectedEffort}
          permissionMode={currentPermissionMode}
          onRequest={requestOrchestrate}
          onUpdateSettings={updateOrchestrateSettings}
          onAddProject={addOrchestrateProject}
          onSelectRun={(runId) => setSelectedOrchestrateRunId(runId)}
          onSelectWorker={selectOrchestrateWorker}
          onSelectBot={(botId) => setSelectedOrchestrateBotId(botId)}
          onWorkerMessage={handleOrchestrateWorkerMessage}
          onOpenWorkspace={openWorkspacePath}
          onToast={showToast}
          terminalSessions={terminalSessions}
          activeTerminalId={activeTerminalId}
          terminalData={terminalData}
          onSelectTerminal={(sessionId) => {
            setActiveTerminalId(sessionId);
            activeTerminalIdRef.current = sessionId;
          }}
          onTerminalInput={sendTerminalInput}
          onTerminalResize={resizeTerminal}
          onCreateTerminal={createTerminalSession}
          onKillTerminal={killTerminalSession}
          terminalFontFamily={appSettings.terminal.fontFamily}
          terminalFontSize={appSettings.terminal.fontSize}
          terminalCursorBlink={appSettings.terminal.cursorBlink}
          terminalCursorStyle={appSettings.terminal.cursorStyle}
          terminalScrollback={appSettings.terminal.scrollback}
          leftCollapsed={leftCollapsed}
          onToggleLeft={toggleLeftPanel}
          rightCollapsed={rightCollapsed}
          onToggleRight={toggleRightPanel}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {settingsOpen && (
        <SettingsView
          settings={appSettings}
          mode={mode}
          onModeChange={handleModeChange}
          agentProvider={agentProvider}
          agentProviderLabel={agentProviderLabel}
          onAgentProviderChange={(provider) => void switchAgentProvider(provider)}
          workspaceName={workspaceName}
          workspaceRoot={workspace?.root ?? null}
          models={currentProviderModels}
          onChange={handleSettingsChange}
          onReset={resetSettingsToDefaults}
          onResetLayout={resetLayoutToDefaults}
          onClose={() => setSettingsOpen(false)}
          onToast={showToast}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
      </div>
    </LocaleContext.Provider>
  );
}
