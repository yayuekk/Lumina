import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AgentBootstrap,
  AgentEvent,
  AgentItem,
  AgentModel,
  AgentRuntimeDetection,
  AgentSessionSnapshot,
  AgentThread,
  AppSettings,
  BootstrapResponse,
  BotProfile,
  BotWorkItem,
  CoreError,
  CoreRequest,
  CoreResponse,
  DebugBootstrap,
  DebugBreakpoint,
  DebugConfiguration,
  DebugEvent,
  DebugSessionSnapshot,
  DocumentSnapshot,
  FileNode,
  OrchestrateDesignPage,
  OrchestrateEvent,
  OrchestrateMachine,
  OrchestrateMemory,
  OrchestrateRun,
  OrchestrateSettings,
  OrchestrateSnapshot,
  OrchestrateTopic,
  OrchestrateWorker,
  OrchestrateWorktree,
  PluginBootstrap,
  PluginDebuggerContribution,
  TerminalEvent,
  TerminalOwner,
  TerminalSessionEvent,
  TerminalSessionInfo,
  WorkspaceGitChanges,
  WorkspaceSnapshot,
} from "./types";
import { reconcileOrchestrateSnapshot } from "./orchestrateStatus";
import {
  agentProviderIsClaude,
  agentProviderDefaultCommand,
  agentProviderLabel,
  agentProviderSeedModels,
  defaultAgentProviderProfiles,
  defaultModelForProvider,
  defaultPermissionForProvider,
  getAgentProviderProfile,
  normalizeAgentEffort,
  normalizeAgentProvider,
  normalizeAgentProviderProfiles,
  normalizePermissionMode,
} from "../agentProviders";

const TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const SETTINGS_KEY = "lumina.settings.v1";

const DEFAULT_LAYOUT = {
  leftWidth: 340,
  rightWidth: 510,
  projectsHeight: 40,
  composerHeight: 96,
  replyHeight: 88,
  consoleHeight: 190,
};

const DEFAULT_GENERAL_SETTINGS: AppSettings["general"] = { language: "English", startup: "restoreLastWorkspace", autoUpdate: true, updateChannel: "stable", restoreSession: true, workspaceTrust: true, telemetry: false };
const DEFAULT_APPEARANCE = { theme: "charcoal", accent: "orange", density: "compact", uiFont: "Inter", uiFontSize: 13, uiScale: 100, reducedMotion: false };
const DEFAULT_EDITOR = {
  fontSize: 14,
  fontFamily: "Fira Code",
  lineHeight: 1.6,
  wordWrap: false,
  ligatures: true,
  tabSize: 2,
  fontSmoothing: true,
  minimap: false,
  breadcrumbs: true,
  renderWhitespace: false,
  autoSave: "afterDelay",
  formatOnSave: true,
  trimWhitespace: false,
};
const DEFAULT_TERMINAL = {
  fontSize: 12,
  fontFamily: "Cascadia Mono",
  cursorBlink: true,
  scrollback: 5000,
  shell: "auto",
  startDirectory: "workspaceRoot",
  cursorStyle: "bar",
  revealOnLaunch: false,
};
const DEFAULT_AGENT_SETTINGS: AppSettings["agent"] = {
  provider: "codex",
  projectRoots: [],
  defaultAgent: "scout",
  parallelWorkers: 3,
  retryFailedRuns: 2,
  timeoutMinutes: 15,
  autoApprove: false,
  codexPermissionMode: "requestApproval",
  claudePermissionMode: "manual",
  providerProfiles: defaultAgentProviderProfiles(),
  agents: [],
};
const DEFAULT_ORCHESTRATE_LAYOUT: OrchestrateSettings["layout"] = {
  mode: "single",
  ratio: 0.5,
  panes: [
    {
      id: "main",
      tabs: ["fleet", "topics", "bots", "worktrees", "review", "design"],
      activeTab: "fleet",
    },
  ],
};
export const DEFAULT_ORCHESTRATE_SETTINGS: OrchestrateSettings = {
  layout: DEFAULT_ORCHESTRATE_LAYOUT,
  selectedMachineId: "local",
  worktreeRoot: "",
  projectRoots: [],
  selectedProjectRoot: "",
  bots: [],
  machines: [],
};
const DEFAULT_EXTRA_SETTINGS = { models: { anthropicEnabled: true, openaiEnabled: true, localEnabled: false, defaultModel: "auto", fallbackOnError: true, sendContext: true, localEndpoint: "http://localhost:11434" }, permissions: { fileAccess: "ask", terminalCommands: "ask", networkRequests: "ask", secrets: "alwaysAsk", pluginAccess: "workspaceOnly", clipboardRead: true, clipboardHistory: false, auditLog: true, retention: "30d" }, shortcuts: { keymap: "lumina", conflictPolicy: "warn", showHints: true }, advanced: { logLevel: "info", hardwareAcceleration: true, proxyMode: "system", proxyUrl: "http://localhost:7890", cachePath: "App data / cache", shareDiagnostics: false } }; const DEFAULT_SETTINGS: AppSettings = {
  layout: DEFAULT_LAYOUT,
  brightness: 1,
  general: DEFAULT_GENERAL_SETTINGS,
  appearance: DEFAULT_APPEARANCE,
  editor: DEFAULT_EDITOR,
  terminal: DEFAULT_TERMINAL,
  agent: DEFAULT_AGENT_SETTINGS,
  orchestrate: DEFAULT_ORCHESTRATE_SETTINGS,
  models: { anthropicEnabled: true, openaiEnabled: true, localEnabled: false, defaultModel: "auto", fallbackOnError: true, sendContext: true, localEndpoint: "http://localhost:11434" },
  permissions: { fileAccess: "ask", terminalCommands: "ask", networkRequests: "ask", secrets: "alwaysAsk", pluginAccess: "workspaceOnly", clipboardRead: true, clipboardHistory: false, auditLog: true, retention: "30d" },
  shortcuts: { keymap: "lumina", conflictPolicy: "warn", showHints: true },
  advanced: { logLevel: "info", hardwareAcceleration: true, proxyMode: "system", proxyUrl: "http://localhost:7890", cachePath: "App data / cache", shareDiagnostics: false },
};

function isCoreError(value: unknown): value is CoreError {
  return typeof value === "object" && value !== null && "code" in value && "message" in value;
}

function toCoreError(value: unknown): CoreError {
  if (isCoreError(value)) return value;
  if (value instanceof Error) return { code: "unknown", message: value.message };
  return { code: "unknown", message: String(value ?? "Unknown core error") };
}

function isLegacyDefaultBot(bot: BotProfile): boolean {
  return (
    bot.id === "orbit" &&
    bot.name === "Lumina Bot" &&
    bot.purpose === "Fix bugs, triage issues, and keep work moving in isolated worktrees." &&
    bot.avatarTone === "lead" &&
    bot.provider === "codex" &&
    bot.model === "" &&
    bot.reasoningEffort === "high" &&
    bot.permissionMode === "requestApproval" &&
    bot.projectRoot === "" &&
    bot.soul ===
      "# SOUL.md\n\nYou are a focused software teammate. Inspect before editing, make small reviewable changes, run checks, and report what changed." &&
    bot.memory === "# MEMORY.md\n\n- Prefer concise summaries with file paths and test results.\n" &&
    bot.enabled &&
    !bot.scheduleEnabled &&
    bot.scheduleIntervalMinutes === 1440 &&
    bot.schedulePrompt === "" &&
    bot.sources.join(",") === "manual,github,linear,slack,schedule"
  );
}

export async function bootstrap(): Promise<BootstrapResponse> {
  if (TAURI) {
    return invoke<BootstrapResponse>("bootstrap");
  }
  const params = new URLSearchParams(window.location.search);
  return {
    protocolVersion: "1.0.0",
    appVersion: "0.1.0",
    initialMode: params.get("mode"),
    initialStage: params.get("stage"),
    capture: false,
    initialPath: null,
    initialConsoleOpen: params.get("stage") === "console",
  };
}

export async function coreRequest(request: CoreRequest): Promise<CoreResponse> {
  if (TAURI) {
    try {
      return await invoke<CoreResponse>("core_request", { request });
    } catch (error) {
      throw toCoreError(error);
    }
  }
  return browserFallbackRequest(request);
}

export async function windowControl(action: "minimize" | "maximize" | "drag" | "close"): Promise<void> {
  if (TAURI) {
    await invoke("window_control", { action });
  }
}

export async function pickFile(): Promise<string | null> {
  if (TAURI) return invoke<string | null>("host_pick_file");
  return null;
}

export async function pickFolder(): Promise<string | null> {
  if (TAURI) return invoke<string | null>("host_pick_folder");
  if (typeof window !== "undefined") {
    return window.prompt("Open project folder", "D:/Rust_Project/Code-IDE");
  }
  return null;
}

export async function saveFileDialog(
  defaultName?: string | null,
  directory?: string | null,
): Promise<string | null> {
  if (TAURI) {
    return invoke<string | null>("host_save_file", {
      request: {
        defaultName: defaultName ?? null,
        directory: directory ?? null,
      },
    });
  }
  if (typeof window !== "undefined") {
    return window.prompt("Save file as", defaultName ?? "untitled.ts");
  }
  return null;
}

export async function subscribeAgentEvent(handler: (event: AgentEvent) => void): Promise<() => void> {
  if (TAURI) {
    return listen<AgentEvent>("lumina://agent", (event) => handler(event.payload));
  }
  browserAgentListeners.add(handler);
  return () => browserAgentListeners.delete(handler);
}

export async function subscribeOrchestrateEvent(
  handler: (event: OrchestrateEvent) => void,
): Promise<() => void> {
  if (TAURI) {
    return listen<OrchestrateEvent>("lumina://orchestrate", (event) => handler(event.payload));
  }
  browserOrchestrateListeners.add(handler);
  return () => browserOrchestrateListeners.delete(handler);
}

export async function subscribeDebugEvent(handler: (event: DebugEvent) => void): Promise<() => void> {
  if (TAURI) {
    return listen<DebugEvent>("lumina://debug", (event) => handler(event.payload));
  }
  browserDebugListeners.add(handler);
  return () => browserDebugListeners.delete(handler);
}
export async function subscribeTerminal(handler: (event: TerminalEvent) => void): Promise<() => void> {
  if (TAURI) {
    return listen<TerminalEvent>("lumina://terminal", (event) => handler(event.payload));
  }
  browserTerminalListeners.add(handler);
  return () => browserTerminalListeners.delete(handler);
}

export async function subscribeTerminalSession(
  handler: (event: TerminalSessionEvent) => void,
): Promise<() => void> {
  if (TAURI) {
    return listen<TerminalSessionEvent>("lumina://terminal-session", (event) =>
      handler(event.payload),
    );
  }
  browserTerminalSessionListeners.add(handler);
  return () => browserTerminalSessionListeners.delete(handler);
}

export function readStoredSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const brightness =
      typeof parsed.brightness === "number" && Number.isFinite(parsed.brightness)
        ? Math.min(1.2, Math.max(0.8, parsed.brightness))
        : DEFAULT_SETTINGS.brightness;
    const mergedAgent = { ...DEFAULT_AGENT_SETTINGS, ...(parsed.agent ?? {}) };
    const provider = normalizeAgentProvider(mergedAgent.provider);
    const providerProfiles = normalizeAgentProviderProfiles(mergedAgent.providerProfiles, {
      codexPermissionMode: mergedAgent.codexPermissionMode,
      claudePermissionMode: mergedAgent.claudePermissionMode,
    });
    const codexPermissionMode =
      providerProfiles.find((profile) => profile.provider === "codex")?.permissionMode ??
      DEFAULT_AGENT_SETTINGS.codexPermissionMode;
    const claudePermissionMode =
      providerProfiles.find((profile) => profile.provider === "claude")?.permissionMode ??
      DEFAULT_AGENT_SETTINGS.claudePermissionMode;
    const storedOrchestrate = parsed.orchestrate ?? DEFAULT_ORCHESTRATE_SETTINGS;
    const orchestrateLayout =
      storedOrchestrate.layout && Array.isArray(storedOrchestrate.layout.panes) && storedOrchestrate.layout.panes.length > 0
        ? { ...DEFAULT_ORCHESTRATE_LAYOUT, ...storedOrchestrate.layout }
        : DEFAULT_ORCHESTRATE_LAYOUT;
    const orchestrate: OrchestrateSettings = {
      ...DEFAULT_ORCHESTRATE_SETTINGS,
      ...storedOrchestrate,
      layout: orchestrateLayout,
      projectRoots: Array.isArray(storedOrchestrate.projectRoots)
        ? [...new Set(storedOrchestrate.projectRoots.map((root) => root.trim()).filter(Boolean))].slice(0, 32)
        : [],
      selectedProjectRoot:
        typeof storedOrchestrate.selectedProjectRoot === "string"
          ? storedOrchestrate.selectedProjectRoot.trim()
          : "",
      bots: Array.isArray(storedOrchestrate.bots)
        ? storedOrchestrate.bots.filter((bot) => !isLegacyDefaultBot(bot))
        : DEFAULT_ORCHESTRATE_SETTINGS.bots,
      machines: Array.isArray(storedOrchestrate.machines) ? storedOrchestrate.machines : [],
    };
    if (!orchestrate.projectRoots.includes(orchestrate.selectedProjectRoot)) {
      orchestrate.selectedProjectRoot = orchestrate.projectRoots[0] ?? "";
    }
    return {
      layout: { ...DEFAULT_LAYOUT, ...(parsed.layout ?? {}) },
      brightness,
      general: { ...DEFAULT_GENERAL_SETTINGS, ...(parsed.general ?? {}) },
      appearance: { ...DEFAULT_APPEARANCE, ...(parsed.appearance ?? {}) },
      editor: { ...DEFAULT_EDITOR, ...(parsed.editor ?? {}) },
      terminal: { ...DEFAULT_TERMINAL, ...(parsed.terminal ?? {}) },
      agent: {
        ...mergedAgent,
        provider,
        providerProfiles,
        codexPermissionMode,
        claudePermissionMode,
      },
      orchestrate,
      models: { ...DEFAULT_EXTRA_SETTINGS.models, ...(parsed.models ?? {}) },
      permissions: { ...DEFAULT_EXTRA_SETTINGS.permissions, ...(parsed.permissions ?? {}) },
      shortcuts: { ...DEFAULT_EXTRA_SETTINGS.shortcuts, ...(parsed.shortcuts ?? {}) },
      advanced: { ...DEFAULT_EXTRA_SETTINGS.advanced, ...(parsed.advanced ?? {}) },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function writeStoredSettings(settings: AppSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Local storage is optional in the browser preview.
  }
}

const browserTerminalListeners = new Set<(event: TerminalEvent) => void>();
const browserTerminalSessionListeners = new Set<(event: TerminalSessionEvent) => void>();
const browserAgentListeners = new Set<(event: AgentEvent) => void>();
const browserDebugListeners = new Set<(event: DebugEvent) => void>();
let browserRunId = 1;
let browserTerminalSeq = 1;
const browserTerminalSessions: TerminalSessionInfo[] = [];
const browserTerminalBuffers = new Map<string, string[]>();
function emitBrowserTerminalSession(event: TerminalSessionEvent) {
  for (const handler of browserTerminalSessionListeners) handler(event);
}
function browserTerminalBytes(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function browserTerminalCreate(cwd: string | null): TerminalSessionInfo {
  const session: TerminalSessionInfo = {
    id: `preview-term-${browserTerminalSeq++}`,
    title: "powershell · Terminal",
    owner: "user",
    shell: "powershell",
    cwd: cwd ?? "D:/Rust_Project/Code-IDE",
    cols: 100,
    rows: 24,
    running: true,
    exitCode: null,
    createdAtMs: Date.now(),
  };
  browserTerminalSessions.push(session);
  browserTerminalBuffers.set(session.id, [browserTerminalBytes("LUMINA terminal preview\r\nPS > ")]);
  emitBrowserTerminalSession({ kind: "created", data: { session } });
  return session;
}
function browserTerminalWrite(sessionId: string, data: string) {
  const buffer = browserTerminalBuffers.get(sessionId);
  if (!buffer) return;
  buffer.push(browserTerminalBytes(data));
  if (data.includes("\r") || data.includes("\n")) {
    buffer.push(browserTerminalBytes("\r\npreview command completed\r\nPS > "));
  }
  emitBrowserTerminalSession({ kind: "data", data: { sessionId, seq: BigInt(buffer.length), data: browserTerminalBytes(data) } });
}
let browserAgentThreadId: string | null = null;
let browserAgentThreadSeq = 1;
const browserAgentItemsByThread = new Map<string, AgentSessionSnapshot["items"]>();

function browserAgentItemsFor(threadId: string | null): AgentSessionSnapshot["items"] {
  if (!threadId) return [];
  return browserAgentItemsByThread.get(threadId) ?? [];
}
let browserDocumentSeq = 10;
let browserWorkspaceRoot: string | null = null;
const browserWorkspaceFiles = new Map<string, string>();

function browserWorkspaceOpen(path: string): WorkspaceSnapshot {
  const root = path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const name = root.split("/").filter(Boolean).pop() ?? "workspace";
  const src = `${root}/src`;
  const hello = `${src}/hello.ts`;
  const notes = `${root}/notes.md`;
  const pkg = `${root}/package.json`;
  browserWorkspaceRoot = root;
  browserWorkspaceFiles.set(hello, "export async function greet(name: string) {\n  return `Hello, ${name}!`;\n}\n");
  browserWorkspaceFiles.set(notes, "# Browser Workspace\n\nOpened from the Code mode project picker.\n");
  browserWorkspaceFiles.set(pkg, "{\n  \"name\": \"browser-workspace\",\n  \"private\": true\n}\n");
  const children: FileNode[] = [
    { path: src, name: "src", isDir: true, hasChildren: true },
    { path: notes, name: "notes.md", isDir: false, hasChildren: false },
    { path: pkg, name: "package.json", isDir: false, hasChildren: false },
  ];
  return { root, name, children };
}
const browserDebugBreakpoints: DebugBreakpoint[] = [];
let browserDebugSession: DebugSessionSnapshot = {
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
  breakpoints: browserDebugBreakpoints,
  output: [],
  error: null,
};
let browserDebugBreakpointSeq = 1;

function emitBrowserDebug(event: DebugEvent) {
  for (const handler of browserDebugListeners) handler(event);
}

function browserDebugBootstrap(): DebugBootstrap {
  return {
    available: true,
    error: null,
    adapter: "mock",
    adapterLabel: "Mock DAP",
    supportsLaunch: true,
    supportsAttach: false,
    debuggers: [],
    configurations: [{
      id: "mock-launch",
      name: "Mock DAP: Current File",
      request: "launch",
      adapter: "mock",
      program: "${file}",
      cwd: "${workspace}",
      args: [],
      env: [],
      stopOnEntry: true,
      adapterCommand: null,
      adapterArgs: [],
      adapterEnv: [],
    }],
  };
}

function browserDebugPublish(patch: Partial<DebugSessionSnapshot>) {
  browserDebugSession = { ...browserDebugSession, ...patch, breakpoints: browserDebugBreakpoints };
  emitBrowserDebug({ kind: "session", data: { session: browserDebugSession } });
}


function emitBrowserAgent(event: AgentEvent) {
  for (const handler of browserAgentListeners) handler(event);
}

const browserOrchestrateListeners = new Set<(event: OrchestrateEvent) => void>();
let browserOrchestrateSeq = 1;
const browserOrchestrateNow = () => Date.now();

function emitBrowserOrchestrate(event: OrchestrateEvent) {
  for (const handler of browserOrchestrateListeners) handler(event);
}

function browserLocalMachine(): OrchestrateMachine {
  return {
    id: "local",
    name: "This computer",
    kind: "local",
    host: "",
    user: "",
    port: 0,
    remoteRoot: "",
    worktreeRoot: "",
    status: "online",
    detail: "Local workspace",
    lastCheckedAt: browserOrchestrateNow(),
  };
}

function browserAgentItem(
  threadId: string,
  id: string,
  kind: string,
  title: string,
  text: string,
  overrides: Partial<AgentItem> = {},
): AgentItem {
  return {
    id,
    threadId,
    turnId: `turn-${threadId}`,
    kind,
    status: "completed",
    title,
    text,
    detail: null,
    command: null,
    cwd: null,
    output: null,
    exitCode: null,
    durationMs: null,
    changes: [],
    toolName: null,
    serverName: null,
    createdAtMs: browserOrchestrateNow(),
    ...overrides,
  };
}

let browserOrchestrateSnapshot: OrchestrateSnapshot = {
  available: true,
  error: null,
  activeRunId: null,
  runs: [],
  worktrees: [],
  botItems: [],
  machines: [browserLocalMachine()],
  reviewComments: [],
  topics: [],
  topicMemories: [],
  updatedAt: browserOrchestrateNow(),
};

function browserPublishOrchestrate() {
  browserOrchestrateSnapshot = reconcileOrchestrateSnapshot({
    ...browserOrchestrateSnapshot,
    runs: [...browserOrchestrateSnapshot.runs],
    worktrees: [...browserOrchestrateSnapshot.worktrees],
    botItems: [...browserOrchestrateSnapshot.botItems],
    machines: [...browserOrchestrateSnapshot.machines],
    reviewComments: [...browserOrchestrateSnapshot.reviewComments],
    topics: [...browserOrchestrateSnapshot.topics],
    topicMemories: [...browserOrchestrateSnapshot.topicMemories],
    updatedAt: browserOrchestrateNow(),
  });
  emitBrowserOrchestrate({
    kind: "snapshot",
    data: { snapshot: browserOrchestrateSnapshot },
  });
}

const browserTopicTimers = new Map<string, number>();

function browserTopicHash(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

function browserExtractMemories(text: string): Array<{ content: string; kind: string; importance: number }> {
  const source = text.replace(/```[\s\S]*?```/g, "\n");
  const results: Array<{ content: string; kind: string; importance: number }> = [];
  const seen = new Set<string>();
  const decisions = ["决定", "决议", "敲定", "定为", "采用", "选定", "最终方案", "结论是", "结论：", "结论:", "就这么定", "方案是", "方案为", "统一使用", "统一采用", "decided", "decision is", "we will use", "we'll use", "chosen", "go with"];
  const preferences = ["偏好", "喜欢用", "不喜欢", "不要用", "别再", "必须", "默认用", "默认是", "习惯", "优先考虑", "prefer", "always use", "never use", "default to", "instead of"];
  const facts = ["支持", "包含", "拥有", "绑定", "共享", "位于", "定义", "架构", "模式", "功能", "流程", "目标", "持久化", "自动", "负责", "对应", "基于", "依赖", "存储", "检索", "注入", "uses", "supports", "requires", "means", "consists", "located", "target", "goal", "stores", "retrieves", "injects", "enables"];
  const hasAny = (line: string, list: string[]) => list.some((word) => line.toLowerCase().includes(word.toLowerCase()));
  for (const rawLine of source.split(/\r?\n/)) {
    const cleaned = rawLine.replace(/^\s{0,3}(?:[-*+•]|\d+[.)、]|>|#{1,6})\s+/, "").replace(/\*\*|__|`/g, "").trim();
    if (!cleaned) continue;
    for (const part of cleaned.split(/(?<=[。！？!?])\s*/u)) {
      const line = part.trim();
      if (line.length < 8 || line.length > 220) continue;
      if (line.includes("[Orca Shared Memory]") || line.includes("我读取到了当前话题可用的共享记忆") || line.includes("当前话题还没有可用的共享记忆") || /^话题「.*」摘要：/.test(line) || line.startsWith("汇入自子话题") || (line.startsWith("[") && line.includes(" · "))) continue;
      if (/^(好的?|可以|明白|收到|谢谢|感谢|嗯+|是的|对的|ok|okay|thanks|sure|yes|no)[。.!！,，\s]*$/i.test(line)) continue;
      if (/(我将|我会|接下来我|现在开始|正在处理|稍后|让我先|让我来|先检查|I'll|I will|let me|currently|working on)/i.test(line)) continue;
      const question = /[？?]$/.test(line) || /(什么|怎么|如何|为什么|是否|哪些|哪个|吗)/.test(line);
      const open = /(待定|待确认|待决定|不确定|TODO|open question|to be decided|TBD)/i.test(line);
      if (question && !open) continue;
      const decision = hasAny(line, decisions);
      const preference = hasAny(line, preferences);
      const summary = /^(总结|小结|摘要|summary)/i.test(line);
      const fact = hasAny(line, facts);
      const kind = open && !decision ? "openQuestion" : decision ? "decision" : preference ? "preference" : summary ? "summary" : fact ? "fact" : "";
      if (!kind) continue;
      const norm = browserTopicHash(line);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      results.push({ content: line, kind, importance: decision && /(决定|decided|decision is|统一使用|统一采用)/i.test(line) ? 5 : kind === "preference" || kind === "summary" || kind === "decision" ? 4 : 3 });
      if (results.length >= 8) return results;
    }
  }
  return results;
}

function browserTopicPath(topicId: string): OrchestrateTopic[] {
  const path: OrchestrateTopic[] = [];
  const seen = new Set<string>();
  let current = browserOrchestrateSnapshot.topics.find((topic) => topic.id === topicId);
  while (current && !seen.has(current.id)) {
    path.unshift(current);
    seen.add(current.id);
    current = current.parentId ? browserOrchestrateSnapshot.topics.find((topic) => topic.id === current!.parentId) : undefined;
  }
  return path;
}

function browserTopicDescendants(topicId: string): string[] {
  const output = [topicId];
  for (let index = 0; index < output.length; index += 1) {
    for (const topic of browserOrchestrateSnapshot.topics) {
      if (topic.parentId === output[index] && !output.includes(topic.id)) output.push(topic.id);
    }
  }
  return output;
}

function browserCaptureMemories(topic: OrchestrateTopic, text: string): void {
  for (const candidate of browserExtractMemories(text)) {
    const normalized = browserTopicHash(candidate.content);
    if (!normalized) continue;
    const duplicate = browserOrchestrateSnapshot.topicMemories.some((memory) => {
      if (memory.scope !== "global" && memory.rootId && memory.rootId !== topic.rootId) return false;
      const other = browserTopicHash(memory.content);
      return other === normalized || (other.length >= 10 && normalized.length >= 10 && (other.includes(normalized) || normalized.includes(other)) && Math.min(other.length, normalized.length) / Math.max(other.length, normalized.length) >= 0.72);
    });
    if (duplicate) continue;
    const global = /(全局|所有话题|global memory|across all topics)/i.test(candidate.content);
    const now = browserOrchestrateNow();
    browserOrchestrateSnapshot.topicMemories.push({
      id: `mem-preview-${browserOrchestrateSeq++}`,
      sourceKey: null,
      content: candidate.content,
      contentHash: normalized,
      kind: candidate.kind,
      scope: global ? "global" : "branch",
      topicId: global ? null : topic.id,
      rootId: global ? null : topic.rootId,
      sourceTopicTitle: topic.title,
      importance: candidate.importance,
      pinned: false,
      tags: [candidate.kind],
      useCount: 0,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: null,
    });
  }
}

function browserUpsertTopicSummary(topic: OrchestrateTopic): void {
  const firstUser = topic.transcript.find((item) => item.kind === "userMessage" && item.threadId !== "orca-system" && item.text.trim());
  const lastAssistant = [...topic.transcript].reverse().find((item) => item.kind === "assistantMessage" && item.threadId !== "orca-system" && item.text.trim());
  if (!firstUser && !lastAssistant) return;
  const content = `话题「${topic.title}」摘要：${(firstUser?.text ?? "（无用户消息）").replace(/\s+/g, " ").slice(0, 72)} → ${(lastAssistant?.text ?? "（暂无助手回复）").replace(/\s+/g, " ").slice(0, 110)}`;
  const sourceKey = `topic-summary:${topic.id}`;
  const now = browserOrchestrateNow();
  const existing = browserOrchestrateSnapshot.topicMemories.find((memory) => memory.sourceKey === sourceKey);
  if (existing) {
    if (existing.content === content) return;
    existing.content = content;
    existing.contentHash = browserTopicHash(`summary:${topic.id}:${content}`);
    existing.updatedAt = now;
    return;
  }
  browserOrchestrateSnapshot.topicMemories.push({
    id: `mem-preview-${browserOrchestrateSeq++}`,
    sourceKey,
    content,
    contentHash: browserTopicHash(`summary:${topic.id}:${content}`),
    kind: "summary",
    scope: "topic",
    topicId: topic.id,
    rootId: topic.rootId,
    sourceTopicTitle: topic.title,
    importance: 4,
    pinned: true,
    tags: ["摘要", topic.title],
    useCount: 0,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
  });
}

function browserTopicForWorker(runId: string, workerId: string): OrchestrateTopic | null {
  const run = browserOrchestrateSnapshot.runs.find((item) => item.id === runId);
  const worker = run?.workers.find((item) => item.id === workerId);
  const worktree = worker?.worktreeId
    ? browserOrchestrateSnapshot.worktrees.find((item) => item.id === worker.worktreeId)
    : null;
  const topicId = worker?.topicId || run?.topicId || worktree?.topicId || null;
  return topicId ? browserOrchestrateSnapshot.topics.find((topic) => topic.id === topicId) ?? null : null;
}

function browserRecomputeTopicStatus(topicId: string): void {
  const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === topicId);
  if (!topic) return;
  const statuses: string[] = [];
  for (const run of browserOrchestrateSnapshot.runs) {
    for (const worker of run.workers) {
      const worktree = worker.worktreeId
        ? browserOrchestrateSnapshot.worktrees.find((item) => item.id === worker.worktreeId)
        : null;
      if (worker.topicId === topicId || run.topicId === topicId || worktree?.topicId === topicId) {
        statuses.push(worker.status);
      }
    }
  }
  if (!statuses.length) return;
  if (statuses.includes("needs_you")) {
    topic.status = "needs_you";
  } else if (statuses.some((status) => status === "running" || status === "queued")) {
    topic.status = "running";
  } else if (["running", "needs_you", "paused"].includes(topic.status)) {
    topic.status = statuses.includes("failed") ? "failed" : statuses.includes("paused") ? "paused" : "open";
  }
  topic.updatedAt = browserOrchestrateNow();
}

function browserUpsertExplicitMemory(
  topic: OrchestrateTopic,
  sourceKey: string,
  content: string,
  kind: string,
  tags: string[],
  importance = 4,
): void {
  const now = browserOrchestrateNow();
  const clean = content.replace(/\s+/g, " ").trim().slice(0, 420);
  if (!clean) return;
  const hash = browserTopicHash(`${sourceKey}:${clean}`);
  const existing = browserOrchestrateSnapshot.topicMemories.find((memory) => memory.sourceKey === sourceKey);
  if (existing) {
    existing.content = clean;
    existing.contentHash = hash;
    existing.kind = kind;
    existing.scope = "branch";
    existing.topicId = topic.id;
    existing.rootId = topic.rootId;
    existing.sourceTopicTitle = topic.title;
    existing.tags = tags;
    existing.importance = importance;
    existing.updatedAt = now;
    return;
  }
  browserOrchestrateSnapshot.topicMemories.push({
    id: `mem-preview-${browserOrchestrateSeq++}`,
    sourceKey,
    content: clean,
    contentHash: hash,
    kind,
    scope: "branch",
    topicId: topic.id,
    rootId: topic.rootId,
    sourceTopicTitle: topic.title,
    importance,
    pinned: false,
    tags,
    useCount: 0,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
  });
}

function browserRecordTopicActivity(
  topicId: string,
  kind: string,
  title: string,
  text: string,
  memory?: { kind: string; content: string },
): void {
  const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === topicId);
  if (!topic) return;
  const now = browserOrchestrateNow();
  topic.transcript.push(
    browserAgentItem("orca-topic-activity", `topic-activity-${browserOrchestrateSeq++}`, kind, title, text),
  );
  if (topic.transcript.length > 160) topic.transcript.splice(0, topic.transcript.length - 160);
  if (memory?.content.trim()) {
    browserUpsertExplicitMemory(
      topic,
      `topic-activity:${topicId}:${browserTopicHash(`${title}:${memory.content}`)}`,
      memory.content,
      memory.kind,
      ["worktree", memory.kind],
      4,
    );
  }
  browserCaptureMemories(topic, text);
  browserUpsertTopicSummary(topic);
  topic.updatedAt = now;
  topic.lastActiveAt = now;
}

function browserWorkerTopicContext(topic: OrchestrateTopic, query: string): string {
  const path = browserTopicPath(topic.id)
    .map((item) => item.title)
    .join(" / ");
  const memories = browserRetrieveMemories(topic, query);
  topic.memoryIds = memories.map((memory) => memory.id);
  const lines = [
    "[Orca Topic Context · Worktree Worker]",
    `- 话题路径：${path || topic.title}`,
    `- 当前节点：${topic.title}（${topic.kind === "main" ? "主话题" : "子话题"}）`,
  ];
  if (topic.description.trim()) lines.push(`- 话题说明：${topic.description.trim()}`);
  if (topic.summary.trim()) lines.push(`- 最新话题摘要：${topic.summary.trim().slice(0, 500)}`);
  if (memories.length) {
    lines.push("[Orca Shared Memory]");
    for (const memory of memories.slice(0, 5)) {
      lines.push(`- ${memory.content.replace(/\s+/g, " ").slice(0, 160)}`);
    }
  }
  lines.push("[/Orca Topic Context · Worktree Worker]");
  return lines.join("\n");
}

function browserMirrorWorkerResult(
  runId: string,
  workerId: string,
  status: string,
  summary: string | null,
): void {
  const run = browserOrchestrateSnapshot.runs.find((item) => item.id === runId);
  const worker = run?.workers.find((item) => item.id === workerId);
  const topic = browserTopicForWorker(runId, workerId);
  if (!worker || !topic) return;
  const now = browserOrchestrateNow();
  const text = summary?.trim() || `${worker.id} ${status}`;
  const item = browserAgentItem(
    `orca-worker:${runId}:${workerId}`,
    `worker-result-${browserOrchestrateSeq++}`,
    status === "failed" ? "error" : "assistantMessage",
    `Worker ${worker.id} · ${status}`,
    text,
    { cwd: worker.worktreePath, status: status === "failed" ? "failed" : "completed" },
  );
  topic.transcript.push(item);
  if (topic.transcript.length > 160) topic.transcript.splice(0, topic.transcript.length - 160);
  topic.summary = text.slice(0, 800);
  topic.updatedAt = now;
  topic.lastActiveAt = now;
  if (summary?.trim()) {
    browserCaptureMemories(topic, summary);
    browserUpsertExplicitMemory(
      topic,
      `worker-result:${runId}:${workerId}`,
      `${worker.id} · ${worker.name}（${status}）：${summary}`,
      "summary",
      ["worker", "worktree", worker.id, status],
      4,
    );
    browserUpsertTopicSummary(topic);
  }
  browserRecomputeTopicStatus(topic.id);
}

function browserVisibleMemories(topic: OrchestrateTopic): Array<{ memory: OrchestrateMemory; visibility: string }> {
  const pathIds = new Set(browserTopicPath(topic.id).map((item) => item.id));
  const siblingIds = new Set(topic.parentId ? browserOrchestrateSnapshot.topics.filter((item) => item.parentId === topic.parentId && item.id !== topic.id).map((item) => item.id) : []);
  const output: Array<{ memory: OrchestrateMemory; visibility: string }> = [];
  for (const memory of browserOrchestrateSnapshot.topicMemories) {
    if (memory.scope === "global") output.push({ memory, visibility: "global" });
    else if (memory.scope === "branch" && memory.rootId === topic.rootId) output.push({ memory, visibility: memory.topicId === topic.id ? "current" : "branch" });
    else if (memory.scope === "topic" && memory.topicId && pathIds.has(memory.topicId)) output.push({ memory, visibility: memory.topicId === topic.id ? "current" : "ancestor" });
    else if (memory.scope === "topic" && memory.kind === "summary" && memory.topicId && siblingIds.has(memory.topicId)) output.push({ memory, visibility: "sibling" });
  }
  return output;
}

function browserRetrieveMemories(topic: OrchestrateTopic, _query: string): OrchestrateMemory[] {
  const visible = browserVisibleMemories(topic).sort((a, b) => Number(b.memory.pinned) - Number(a.memory.pinned) || b.memory.importance - a.memory.importance);
  const selected = visible.slice(0, 8).map((item) => item.memory);
  const now = browserOrchestrateNow();
  for (const memory of selected) {
    memory.useCount += 1;
    memory.lastUsedAt = now;
  }
  return selected;
}

function browserTopicReply(topic: OrchestrateTopic, text: string, memories: OrchestrateMemory[]): string {
  const concrete = memories.filter((memory) => memory.kind !== "summary");
  const lines: string[] = [];
  if (/(记忆|之前|共享|决定|结论|总结|summary)/i.test(text)) {
    if (concrete.length) {
      lines.push("我读取到了当前话题可用的共享记忆：");
      for (const memory of concrete.slice(0, 3)) {
        lines.push(`- ${memory.content.replace(/\s+/g, " ").slice(0, 90)}`);
      }
    } else {
      lines.push("当前话题还没有可用的共享记忆。");
    }
  } else {
    lines.push(`关于「${topic.title}」：${topic.description || "继续围绕这个子话题收敛结论。"}`);
    if (concrete.length) {
      lines.push(`- 参考共享记忆：${concrete[0].content.replace(/\s+/g, " ").slice(0, 90)}`);
    }
  }
  lines.push(`决定：继续聚焦「${topic.title}」，并把新的结论自动写入共享记忆。`);
  return lines.join("\n");
}

function browserSimulateTopicTurn(topicId: string, text: string): void {
  const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === topicId);
  if (!topic) throw { code: "topicMissing", message: "Topic no longer exists." } satisfies CoreError;
  const now = browserOrchestrateNow();
  const threadId = topic.sessionId ?? `topic-preview-${topic.id}`;
  topic.sessionId = threadId;
  topic.transcript.push(browserAgentItem(threadId, `topic-user-${browserOrchestrateSeq++}`, "userMessage", "You", text));
  topic.status = "running";
  topic.pendingApprovals = [];
  topic.lastActiveAt = now;
  topic.updatedAt = now;
  browserCaptureMemories(topic, text);
  browserPublishOrchestrate();
  const timer = window.setTimeout(() => {
    browserTopicTimers.delete(topicId);
    const current = browserOrchestrateSnapshot.topics.find((item) => item.id === topicId);
    if (!current || current.status === "paused") return;
    const memories = browserRetrieveMemories(current, text);
    const reply = browserTopicReply(current, text, memories);
    current.memoryIds = memories.map((memory) => memory.id);
    current.transcript.push(browserAgentItem(threadId, `topic-assistant-${browserOrchestrateSeq++}`, "assistantMessage", "Orca", reply));
    if (current.transcript.length > 160) current.transcript.splice(0, current.transcript.length - 160);
    current.summary = reply.slice(0, 800);
    current.status = "open";
    current.updatedAt = browserOrchestrateNow();
    current.lastActiveAt = current.updatedAt;
    browserCaptureMemories(current, reply);
    browserUpsertTopicSummary(current);
    browserPublishOrchestrate();
  }, 120);
  browserTopicTimers.set(topicId, timer);
}

function browserSyncConfiguredMachines() {
  const configured = readStoredSettings().orchestrate.machines;
  const byId = new Map(browserOrchestrateSnapshot.machines.map((machine) => [machine.id, machine]));
  let changed = false;
  for (const machine of configured) {
    if (!byId.has(machine.id)) {
      byId.set(machine.id, {
        ...machine,
        status: machine.status || "unknown",
        detail: machine.detail || machine.host || "Not checked yet",
      });
      changed = true;
    }
  }
  if (changed) {
    browserOrchestrateSnapshot = {
      ...browserOrchestrateSnapshot,
      machines: [...byId.values()],
    };
  }
}

function browserFindRun(runId: string) {
  return browserOrchestrateSnapshot.runs.find((run) => run.id === runId) ?? null;
}

function browserUpdateRun(runId: string, updater: (run: OrchestrateRun) => void) {
  const run = browserFindRun(runId);
  if (!run) return;
  updater(run);
  run.updatedAt = browserOrchestrateNow();
  browserPublishOrchestrate();
}

function browserSimulateWorker(runId: string, workerId: string) {
  window.setTimeout(() => {
    browserUpdateRun(runId, (run) => {
      const worker = run.workers.find((item) => item.id === workerId);
      if (!worker || worker.status === "paused") return;
      worker.status = "running";
      worker.progress = Math.max(worker.progress, 62);
      worker.summary = `${worker.id} is applying the requested change in \`${worker.branch}\`.`;
      run.status = "running";
    });
    window.setTimeout(() => {
      let completedSummary: string | null = null;
      browserUpdateRun(runId, (run) => {
        const worker = run.workers.find((item) => item.id === workerId);
        if (!worker || worker.status === "paused") return;
        worker.status = "done";
        worker.progress = 100;
        worker.finishedAt = browserOrchestrateNow();
        worker.summary = `${worker.id} finished. Summary saved and worktree diff is ready for review.`;
        completedSummary = worker.summary;
        const planStep = run.plan.find((step) => step.owner === worker.id);
        if (planStep) {
          planStep.status = "done";
          planStep.meta = "done";
        }
        if (run.workers.every((item) => item.status === "done")) {
          run.status = "completed";
        }
        run.activities.push({
          id: `act-preview-${browserOrchestrateSeq++}`,
          kind: "check",
          text: `${worker.id} finished ${worker.name}`,
          time: "now",
          workerId: worker.id,
          createdAt: browserOrchestrateNow(),
        });
      });
      if (completedSummary) {
        browserMirrorWorkerResult(runId, workerId, "done", completedSummary);
        browserPublishOrchestrate();
      }
    }, 900);
  }, 220);
}

function browserStartOrchestration(params: {
  prompt: string;
  title?: string | null;
  provider?: string | null;
  model?: string | null;
  reasoningEffort?: string | null;
  permissionMode?: string | null;
  machineId?: string | null;
  projectRoot?: string | null;
  workerCount?: number | null;
  instructions?: string;
  singleWorkerName?: string;
  topicId?: string | null;
  branchMode?: string | null;
  branchName?: string | null;
  baseRef?: string | null;
}): OrchestrateRun {
  const now = browserOrchestrateNow();
  const seq = browserOrchestrateSeq++;
  const runId = `run-preview-${seq}`;
  const topic = params.topicId
    ? browserOrchestrateSnapshot.topics.find((item) => item.id === params.topicId) ?? null
    : null;
  const provider = normalizeAgentProvider(params.provider ?? topic?.provider ?? undefined);
  const workerCount = Math.min(4, Math.max(1, params.workerCount ?? 3));
  const title = params.title?.trim() || params.prompt.split(/\s+/).slice(0, 8).join(" ") || "Orchestration run";
  const machineId = params.machineId || browserOrchestrateSnapshot.machines.find((machine) => machine.id !== "local")?.id || "local";
  const machine = browserOrchestrateSnapshot.machines.find((item) => item.id === machineId) ?? browserLocalMachine();
  const topicContext = topic ? browserWorkerTopicContext(topic, params.prompt) : "";
  const roles = [
    ["Implementation", "implement", "implement"],
    ["Tests", "test", "tests"],
    ["Review", "review", "review"],
    ["Verification", "custom", "verify"],
  ] as const;
  const workers: OrchestrateWorker[] = [];
  const worktrees: OrchestrateWorktree[] = [];
  for (let index = 0; index < workerCount; index += 1) {
    const [roleName, role, slug] = roles[Math.min(index, roles.length - 1)];
    const workerId = `W${index + 1}`;
    const name = index === 0 && params.singleWorkerName ? params.singleWorkerName : roleName;
    const reuseBranch = params.branchMode === "existing";
    const requestedBranch = params.branchName?.trim();
    const branch = reuseBranch
      ? requestedBranch || params.baseRef?.trim() || "main"
      : requestedBranch || `worktree/${slug}-${seq}`;
    const path = machine.kind === "local"
      ? `D:/Rust_Project/Code-IDE-worktrees/${slug}-${seq}`
      : `${machine.remoteRoot.replace(/\/+$/, "")}-worktrees/${slug}-${seq}`;
    const worktreeId = `wt-preview-${seq}-${index + 1}`;
    const task =
      role === "implement"
        ? `Implement the requested change in this isolated worktree.\n\nTask:\n${params.prompt}`
        : role === "test"
          ? `Add or update automated tests for this task in this isolated worktree.\n\nTask:\n${params.prompt}`
          : role === "review"
            ? `Review the change in this isolated worktree and report concrete risks.\n\nTask:\n${params.prompt}`
            : `Independently verify the task and report findings.\n\nTask:\n${params.prompt}`;
    workers.push({
      id: workerId,
      name,
      role,
      provider,
      model: params.model ?? (topic?.model || null),
      reasoningEffort: params.reasoningEffort ?? (topic?.reasoningEffort || "high"),
      permissionMode:
        params.permissionMode ??
        (topic?.permissionMode || defaultPermissionForProvider(provider)),
      status: "queued",
      progress: 0,
      task: topicContext ? `${topicContext}\n\n[Worker Task]\n${task}` : task,
      instructions: params.instructions ?? "",
      summary: null,
      error: null,
      worktreeId,
      topicId: topic?.id ?? null,
      branch,
      worktreePath: path,
      machineId: machine.id,
      sessionId: `thread-preview-${seq}-${index + 1}`,
      additions: 0,
      deletions: 0,
      transcript: [],
      pendingApprovals: [],
      startedAt: null,
      finishedAt: null,
      updatedAt: now,
    });
    worktrees.push({
      id: worktreeId,
      name,
      branch,
      path,
      repoRoot: params.projectRoot ?? topic?.projectRoot ?? "D:/Rust_Project/Code-IDE",
      baseRef: "HEAD",
      machineId: machine.id,
      machineLabel: machine.name,
      workerId,
      runId,
      topicId: topic?.id ?? null,
      status: "queued",
      gitStatus: "unknown",
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      isMain: false,
      createdAt: now,
      updatedAt: now,
    });
  }
  const run: OrchestrateRun = {
    id: runId,
    title,
    prompt: params.prompt,
    status: "running",
    leadProvider: provider,
    leadMessage: `**Lumina Lead**  I split \`${title}\` across ${workerCount} isolated worktree${workerCount === 1 ? "" : "s"} on **${machine.name}**. W1 is implementing, W2 is preparing verification, and W3 is reviewing the change.`,
    machineId: machine.id,
    topicId: topic?.id ?? null,
    isSample: false,
    plan: [
      { id: `${runId}-scope`, title: "Scope the task", status: "done", owner: "Lead", meta: "just now" },
      { id: `${runId}-implement`, title: workers[0].name, status: "active", owner: "W1", meta: "queued" },
      { id: `${runId}-verify`, title: "Add regression tests", status: "todo", owner: workerCount >= 2 ? "W2" : "Lead", meta: "queued" },
      { id: `${runId}-review`, title: "Review + merge", status: workerCount >= 3 ? "active" : "blocked", owner: workerCount >= 3 ? "W3" : "Lead", meta: "waiting" },
    ],
    workers,
    activities: [
      {
        id: `act-${seq}-1`,
        kind: "nodes",
        text: `Lead split the task across ${workerCount} worktree${workerCount === 1 ? "" : "s"} on **${machine.name}**`,
        time: "now",
        workerId: null,
        createdAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
  browserOrchestrateSnapshot = {
    ...browserOrchestrateSnapshot,
    activeRunId: runId,
    runs: [run, ...browserOrchestrateSnapshot.runs].slice(0, 20),
    worktrees: [...worktrees, ...browserOrchestrateSnapshot.worktrees],
  };
  if (topic) {
    topic.status = "running";
    topic.updatedAt = now;
    topic.lastActiveAt = now;
    topic.transcript.push(
      browserAgentItem(
        "orca-topic-activity",
        `topic-activity-${browserOrchestrateSeq++}`,
        "plan",
        "Worktree run started",
        `已从话题启动 ${workerCount} 个隔离 worktree：\n${worktrees
          .map((worktree) => `${worktree.name} · ${worktree.branch}`)
          .join("\n")}\n\nWorker 会自动接收话题上下文与共享记忆；完成后结果回写到这里。`,
      ),
    );
    if (topic.transcript.length > 160) topic.transcript.splice(0, topic.transcript.length - 160);
    browserUpsertTopicSummary(topic);
  }
  return run;
}

function browserDesignPage(url: string | null, html: string | null): OrchestrateDesignPage {
  const trimmedHtml = html?.trim() ?? "";
  const trimmedUrl = url?.trim() ?? "";
  if (!trimmedHtml && !trimmedUrl) {
    return {
      url: null,
      html: "",
      title: null,
      error: "Enter a URL or HTML document before loading the preview.",
    };
  }
  const message = trimmedHtml
    ? trimmedHtml
    : `<!doctype html><html><head><meta charset="utf-8"><title>LUMINA Design preview</title><style>body{font-family:Segoe UI,sans-serif;margin:0;padding:32px;background:#f4f5f7;color:#171717}p{max-width:560px;line-height:1.5}code{overflow-wrap:anywhere}</style></head><body><p>This URL can be previewed in the desktop app. Browser preview cannot fetch remote pages.</p><code>${trimmedUrl
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")}</code></body></html>`;
  const script = `<script>(function(){const send=(type,payload)=>parent.postMessage(Object.assign({source:'lumina-design',type},payload||{}),'*');document.addEventListener('click',e=>{const el=e.target;if(!(el instanceof Element))return;e.preventDefault();e.stopPropagation();send('select',{tag:el.tagName.toLowerCase(),selector:el.id?'#'+el.id:el.tagName.toLowerCase(),text:(el.innerText||'').trim(),html:el.outerHTML,styles:{color:getComputedStyle(el).color,'background-color':getComputedStyle(el).backgroundColor,'font-size':getComputedStyle(el).fontSize}})});document.addEventListener('mouseover',e=>{if(e.target instanceof Element)send('hover',{tag:e.target.tagName.toLowerCase()});});send('ready',{title:document.title});})();</script>`;
  const page = message.toLowerCase().includes("</body>")
    ? message.replace(/<\/body>/i, `${script}</body>`)
    : message + script;
  return {
    url,
    html: page,
    title: trimmedHtml ? null : trimmedUrl,
    error: trimmedHtml ? null : "URL preview is unavailable in browser preview.",
  };
}

function browserWorktreeDiff(worktreeId: string): WorkspaceGitChanges {
  const worktree = browserOrchestrateSnapshot.worktrees.find((item) => item.id === worktreeId);
  const files = [
    {
      path: "src/services/session.ts",
      oldPath: null,
      status: "modified",
      additions: 6,
      deletions: 2,
      binary: false,
      truncated: false,
      diff: [
        "@@ -38,7 +38,11 @@ export async function resolveSession(session: Session | null)",
        " export async function resolveSession(session: Session | null) {",
        "-  if (!session) return null;",
        "+  if (!session || session.expired) {",
        "+    await revokeSession(session.id);",
        "+    return null;",
        "+  }",
        "+  if (session.expiresAt <= Date.now()) {",
        "+    await revokeSession(session.id);",
        "+    return null;",
        "+  }",
        "   return session;",
        " }",
      ].join("\n"),
    },
    {
      path: "src/auth.controller.test.ts",
      oldPath: null,
      status: "modified",
      additions: 18,
      deletions: 0,
      binary: false,
      truncated: false,
      diff: [
        "@@ -10,6 +10,24 @@ describe('auth.controller', () => {",
        "   it('revokes expired sessions', async () => {",
        "+    const expired = { id: 's1', expiresAt: Date.now() - 1 };",
        "+    expect(await resolveSession(expired)).toBeNull();",
        "+    expect(revokeSession).toHaveBeenCalledWith('s1');",
        "+  });",
        "+",
        "+  it('keeps active sessions', async () => {",
        "+    const active = { id: 's2', expiresAt: Date.now() + 60_000 };",
        "+    expect(await resolveSession(active)).toBe(active);",
        "   });",
        " });",
      ].join("\n"),
    },
  ];
  if (worktree) {
    worktree.additions = files.reduce((total, file) => total + file.additions, 0);
    worktree.deletions = files.reduce((total, file) => total + file.deletions, 0);
    worktree.changedFiles = files.length;
    worktree.gitStatus = "dirty";
    worktree.updatedAt = browserOrchestrateNow();
    browserPublishOrchestrate();
  }
  return {
    available: true,
    error: null,
    root: worktree?.path ?? "D:/Rust_Project/Code-IDE-worktrees/review",
    branch: worktree?.branch ?? "worktree/review",
    baseRef: worktree?.baseRef ?? "HEAD",
    branches: [worktree?.branch ?? "worktree/review", "main"],
    localBranches: [worktree?.branch ?? "worktree/review", "main"],
    worktrees: [],
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
    files,
  };
}

function browserAgentModels(provider?: string | null): AgentModel[] {
  const resolvedProvider = normalizeAgentProvider(provider);
  if (agentProviderIsClaude(provider)) {
    return [
      { id: "default", displayName: "Claude Code default", isDefault: true, defaultEffort: "high", supportedEfforts: ["low", "medium", "high", "xhigh", "max"] },
      { id: "sonnet", displayName: "Claude Sonnet", isDefault: false, defaultEffort: "high", supportedEfforts: ["low", "medium", "high", "xhigh", "max"] },
      { id: "opus", displayName: "Claude Opus", isDefault: false, defaultEffort: "high", supportedEfforts: ["low", "medium", "high", "xhigh", "max"] },
    ];
  }
  if (resolvedProvider !== "codex") {
    return agentProviderSeedModels(resolvedProvider);
  }
  return [
    {
      id: "deepseek-v4.1-flash-1214",
      displayName: "DeepSeek V4.1 Flash 1214",
      isDefault: true,
      defaultEffort: "high",
      supportedEfforts: ["low", "high", "max"],
    },
    {
      id: "glm-5.4",
      displayName: "GLM-5.4",
      isDefault: false,
      defaultEffort: "high",
      supportedEfforts: ["low", "high", "max"],
    },
  ];
}

function browserAgentBootstrap(cwd: string | null, provider?: string | null): AgentBootstrap {
  const resolvedProvider = normalizeAgentProvider(provider);
  const providerLabel = agentProviderLabel(resolvedProvider);
  const isClaude = agentProviderIsClaude(resolvedProvider);
  const stored = readStoredSettings();
  const profile = getAgentProviderProfile(stored.agent.providerProfiles, resolvedProvider);
  const defaultModel =
    profile.defaultModel.trim() ||
    (isClaude
      ? "sonnet"
      : resolvedProvider === "codex"
        ? "deepseek-v4.1-flash-1214"
        : defaultModelForProvider(resolvedProvider));
  const defaultEffort = normalizeAgentEffort(resolvedProvider, profile.reasoningEffort);
  const root = cwd ?? "D:/Rust_Project/Code-IDE";
  const now = Math.floor(Date.now() / 1000);
  const makeThread = (
    id: string,
    title: string,
    preview: string,
    projectRoot: string,
    updatedOffset: number,
    pinned = false,
  ): AgentThread => ({
    id,
    title,
    preview,
    cwd: projectRoot,
    model: defaultModel,
    reasoningEffort: defaultEffort,
    provider: resolvedProvider,
    status: "idle",
    pinned,
    updatedAt: now - updatedOffset,
    createdAt: now - updatedOffset - 600,
  });
  const threads = isClaude
    ? [
        makeThread("claude-preview-thread", "Claude preview chat", "Claude Code preview", root, 30, true),
        makeThread("claude-auth-session", "Login session review", "Guard expired sessions before cookie policy", root, 120),
        makeThread("claude-auth-service", "API contract audit", "Check auth-service endpoints", "D:/Rust_Project/auth-service", 420),
      ]
    : [
        makeThread("preview-thread", "Preview chat", "DeepSeek preview", root, 30, true),
        makeThread("preview-auth-guard", "Refactor login session flow", "Session expiry guard and regression tests", root, 180),
        makeThread("preview-auth-service", "Auth service contract", "Review token refresh and expiry handling", "D:/Rust_Project/auth-service", 460),
        makeThread("preview-lumina-web", "Docs and onboarding", "Update getting started guide", "D:/Rust_Project/lumina-web", 900),
      ];
  return {
    available: true,
    error: null,
    codexBinary: isClaude ? null : "preview",
    provider: resolvedProvider,
    providerLabel,
    defaultModel,
    defaultEffort,
    models: browserAgentModels(resolvedProvider),
    threads,
    workspaceRoot: root,
  };
}

function browserAgentSession(threadId: string | null, cwd: string | null, model: string | null, provider?: string | null): AgentSessionSnapshot {
  const resolvedProvider = normalizeAgentProvider(provider);
  const isClaude = agentProviderIsClaude(resolvedProvider) || (threadId ?? "").startsWith("claude");
  const stored = readStoredSettings();
  const profile = getAgentProviderProfile(stored.agent.providerProfiles, resolvedProvider);
  const defaultModel =
    profile.defaultModel.trim() ||
    (isClaude
      ? "sonnet"
      : resolvedProvider === "codex"
        ? "deepseek-v4.1-flash-1214"
        : defaultModelForProvider(resolvedProvider));
  const defaultEffort = normalizeAgentEffort(resolvedProvider, profile.reasoningEffort);
  const sessionModel = model ?? defaultModel;
  const thread: AgentThread | null = threadId
    ? {
        id: threadId,
        title: isClaude ? "Claude preview chat" : "Preview chat",
        preview: isClaude ? "Claude Code preview" : "OpenDesign DeepSeek preview",
        cwd: cwd ?? "D:/Rust_Project/Code-IDE",
        model: sessionModel,
        reasoningEffort: defaultEffort,
        provider: resolvedProvider,
        status: "idle",
        pinned: false,
        updatedAt: Math.floor(Date.now() / 1000),
        createdAt: Math.floor(Date.now() / 1000),
      }
    : null;
  return {
    threadId,
    thread,
    items: browserAgentItemsFor(threadId),
    activeTurnId: null,
    pendingApprovals: [],
    diff: null,
    plan: [],
    model: sessionModel,
    reasoningEffort: defaultEffort,
    cwd: cwd ?? "D:/Rust_Project/Code-IDE",
    running: false,
  };
}
async function browserFallbackRequest(request: CoreRequest): Promise<CoreResponse> {
  switch (request.method) {
    case "settingsGet":
      return { kind: "settings", data: readStoredSettings() };
    case "settingsSet":
      writeStoredSettings(request.params.settings);
      return { kind: "settings", data: request.params.settings };
    case "workspaceOpenFolder": {
      const workspace = browserWorkspaceOpen(request.params.path ?? "D:/Rust_Project/Code-IDE");
      return { kind: "workspace", data: workspace };
    }
    case "workspaceListDir": {
      if (!browserWorkspaceRoot) {
        return { kind: "fileNodes", data: [] };
      }
      const workspace = browserWorkspaceOpen(browserWorkspaceRoot);
      const requested = request.params.path.replace(/\\/g, "/").replace(/\/+$/, "");
      if (requested === `${workspace.root}/src` || requested.endsWith("/src")) {
        const hello = `${workspace.root}/src/hello.ts`;
        return { kind: "fileNodes", data: [{ path: hello, name: "hello.ts", isDir: false, hasChildren: false }] };
      }
      return { kind: "fileNodes", data: workspace.children };
    }
    case "workspaceGitChanges": {
      const root = (request.params.cwd || browserWorkspaceRoot || "D:/Rust_Project/Code-IDE")
        .replace(/\\/g, "/")
        .replace(/\/+$/, "");
      return {
        kind: "workspaceGitChanges",
        data: {
          available: true,
          error: null,
          root,
          branch: "main",
          baseRef: "origin/main",
          branches: ["main", "origin/main", "origin/feature/agent-detail"],
          localBranches: ["main", "feature/agent-detail"],
          worktrees: [
            {
              path: root,
              branch: "main",
              head: "",
              isMain: true,
              bare: false,
              detached: false,
              locked: false,
            },
            ...browserOrchestrateSnapshot.worktrees
              .filter(
                (worktree) =>
                  !worktree.isMain &&
                  worktree.repoRoot
                    .replace(/\\/g, "/")
                    .replace(/\/+$/, "")
                    .toLowerCase() === root.toLowerCase(),
              )
              .map((worktree) => ({
                path: worktree.path,
                branch: worktree.branch,
                head: "",
                isMain: false,
                bare: false,
                detached: false,
                locked: false,
              })),
          ],
          additions: 14,
          deletions: 3,
          files: [
            {
              path: "src/session.ts",
              oldPath: null,
              status: "modified",
              additions: 6,
              deletions: 2,
              binary: false,
              truncated: false,
              diff: [
                "@@ -1,5 +1,9 @@",
                " export interface Session {",
                "   id: string;",
                "-  expired: boolean;",
                "-  token: string;",
                "+  expiresAt: number;",
                "+  token: string;",
                " }",
                "+",
                "+export function isExpired(session: Session) {",
                "+  return session.expiresAt <= Date.now();",
                "+}",
              ].join("\n"),
            },
            {
              path: "src/auth.controller.ts",
              oldPath: null,
              status: "modified",
              additions: 3,
              deletions: 1,
              binary: false,
              truncated: false,
              diff: [
                "@@ -28,4 +28,6 @@ export async function login(req: Request, res: Response) {",
                "-  const session = await createSession(user.id);",
                "+  const session = await createSession(user.id, {",
                "+    expiresAt: Date.now() + SESSION_TTL_MS,",
                "+  });",
              ].join("\n"),
            },
            {
              path: "src/session.test.ts",
              oldPath: null,
              status: "added",
              additions: 5,
              deletions: 0,
              binary: false,
              truncated: false,
              diff: [
                "@@ -0,0 +1,5 @@",
                "+import { isExpired } from \"./session\";",
                "+",
                "+test(\"expires old sessions\", () => {",
                "+  expect(isExpired({ expiresAt: 0 })).toBe(true);",
                "+});",
              ].join("\n"),
            },
          ],
        },
      };
    }
    case "workspaceRemoveGitWorktree": {
      const root = request.params.repoRoot
        .replace(/\\/g, "/")
        .replace(/\/+$/, "")
        .toLowerCase();
      const target = request.params.path
        .replace(/\\/g, "/")
        .replace(/\/+$/, "")
        .toLowerCase();
      if (!target || target === root) {
        throw {
          code: "mainWorktree",
          message: "The primary worktree cannot be removed. Remove the project instead.",
        } satisfies CoreError;
      }
      const index = browserOrchestrateSnapshot.worktrees.findIndex(
        (worktree) => worktree.path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === target,
      );
      if (index >= 0) {
        browserOrchestrateSnapshot.worktrees.splice(index, 1);
        browserPublishOrchestrate();
      }
      return { kind: "ok" } as const;
    }
    case "documentOpen": {
      const path = request.params.path;
      const normalized = path.replace(/\\/g, "/");
      const name = normalized.split("/").filter(Boolean).pop() ?? "untitled";
      const content = browserWorkspaceFiles.get(normalized) ?? `// ${name}\n`;
      const language = name.endsWith(".ts") || name.endsWith(".tsx")
        ? "typescript"
        : name.endsWith(".json")
          ? "json"
          : name.endsWith(".md")
            ? "markdown"
            : "plaintext";
      const document: DocumentSnapshot = {
        docId: ++browserDocumentSeq,
        path,
        name,
        content,
        revision: 1,
        language,
        lineEnding: "LF",
        dirty: false,
      };
      return { kind: "document", data: document };
    }
    case "documentNew":
      return {
        kind: "document",
        data: {
          docId: ++browserDocumentSeq,
          path: null,
          name: "Untitled-1",
          content: "",
          revision: 0,
          language: "plaintext",
          lineEnding: "LF",
          dirty: false,
        },
      };
    case "documentApplyEdits":
      return {
        kind: "editApplied",
        data: {
          docId: request.params.docId,
          revision: request.params.baseRevision + 1,
          dirty: true,
        },
      };
    case "documentSave":
      return {
        kind: "saved",
        data: {
          docId: request.params.docId,
          path: "browser-preview",
          name: "Untitled-1",
          revision: 1,
          dirty: false,
        },
      };
    case "documentSaveAs":
      return {
        kind: "saved",
        data: {
          docId: request.params.docId,
          path: request.params.path,
          name: request.params.path.split(/[\\/]/).pop() ?? "untitled",
          revision: 1,
          dirty: false,
        },
      };
    case "documentClose":
      return { kind: "closed" };
    case "agentBootstrap":
      return { kind: "agentBootstrap", data: browserAgentBootstrap(request.params.cwd, request.params.provider) };
    case "agentDetectRuntime": {
      const settings = readStoredSettings();
      const provider = normalizeAgentProvider(request.params.provider);
      const profile = normalizeAgentProviderProfiles(settings.agent.providerProfiles).find(
        (item) => item.provider === provider,
      );
      const command =
        profile?.executable.trim() || agentProviderDefaultCommand(provider);
      const detection: AgentRuntimeDetection = {
        provider,
        label: agentProviderLabel(provider),
        configuredCommand: command,
        resolvedPath: `browser-preview:${command}`,
        available: profile?.enabled !== false,
        version: profile?.enabled === false ? null : "browser preview",
        source: profile?.enabled === false ? "disabled" : profile?.executable.trim() ? "override" : "automatic",
        error: profile?.enabled === false ? "Disabled in Settings → Agents" : null,
      };
      return { kind: "agentRuntime", data: detection };
    }
    case "agentListThreads": {
      const data = browserAgentBootstrap(request.params.cwd, request.params.provider);
      return { kind: "agentThreads", data: data.threads };
    }
    case "agentListModels":
      return { kind: "agentModels", data: browserAgentModels(request.params.provider) };
    case "agentOpenThread": {
      browserAgentThreadId = request.params.threadId;
      const session = browserAgentSession(browserAgentThreadId, null, null, browserAgentThreadId.startsWith("claude") ? "claude" : "codex");
      emitBrowserAgent({ kind: "session", data: { session } });
      return { kind: "agentSession", data: session };
    }
    case "agentDeleteThread": {
      if (browserAgentThreadId === request.params.threadId) browserAgentThreadId = null;
      browserAgentItemsByThread.delete(request.params.threadId);
      emitBrowserAgent({ kind: "threadList", data: { threads: [] } });
      return { kind: "ok" };
    }
    case "agentRenameThread": {
      const base = browserAgentBootstrap(null).threads[0];
      const thread = { ...base, id: request.params.threadId, title: request.params.name };
      emitBrowserAgent({ kind: "threadUpdated", data: { thread } });
      return { kind: "agentThread", data: thread };
    }
    case "agentPinThread": {
      const base = browserAgentBootstrap(null).threads[0];
      const thread = { ...base, id: request.params.threadId, pinned: request.params.pinned };
      emitBrowserAgent({ kind: "threadUpdated", data: { thread } });
      return { kind: "agentThread", data: thread };
    }
    case "agentInterrupt":
      return { kind: "ok" };
    case "agentRespondApproval":
      emitBrowserAgent({
        kind: "approvalResolved",
        data: { requestId: request.params.requestId, decision: request.params.decision },
      });
      return { kind: "agentResponded" };
    case "pluginBootstrap": {
      const data: PluginBootstrap = {
        plugins: [{
          id: "lumina.debug-python",
          name: "Python Debugger",
          version: "0.1.0",
          description: "First-party Python debugging plugin backed by debugpy DAP.",
          runtime: "node-bridge",
          activated: false,
          debuggerCount: 1,
          permissions: ["workspace:read", "process:spawn", "debugger"],
          error: null,
          category: "default",
          installPath: "plugins/debug-python",
        }],
        debuggers: [{
          id: "python",
          name: "Python Debugger",
          adapter: "debugpy",
          languages: ["python"],
          extensions: [".py", ".pyw", ".pyi"],
          supportsLaunch: true,
          supportsAttach: true,
          defaultRequest: "launch",
          defaultStopOnEntry: true,
          programTemplate: "${file}",
          adapterCommand: ["python", "-m", "debugpy.adapter"],
          adapterEnv: [],
        }],
      };
      return { kind: "pluginBootstrap", data };
    }
    case "pluginInstall":
    case "pluginRemove":
      return browserFallbackRequest({ method: "pluginBootstrap" });
    case "debugSessionGet":
      return { kind: "debugSession", data: browserDebugSession };
    case "debugBootstrap":
      return { kind: "debugBootstrap", data: browserDebugBootstrap() };
    case "debugStart": {
      const config = request.params.configuration ?? browserDebugBootstrap().configurations[0];
      const sourcePath = request.params.sourcePath ?? config.program ?? "browser-preview.ts";
      browserDebugPublish({
        sessionId: `preview-debug-${Date.now()}`,
        status: "stopped",
        configuration: { ...config, program: sourcePath },
        capabilities: ["supportsConfigurationDoneRequest", "supportsConditionalBreakpoints", "supportsEvaluateForHovers"],
        threads: [{ id: 1n, name: "Main Thread", stopped: true }],
        activeThreadId: 1n,
        stackFrames: [{
          id: 1001n,
          threadId: 1n,
          name: "main",
          source: { name: sourcePath.split(/[\\/]/).pop() ?? "source", path: sourcePath, line: 1, column: 1 },
          line: 1,
          column: 1,
        }],
        activeFrameId: 1001n,
        scopes: [{ name: "Locals", variablesReference: 2000n, expensive: false }],
        variables: [
          { name: "line", value: "1", kind: "number", variablesReference: 0n },
          { name: "source", value: sourcePath, kind: "string", variablesReference: 0n },
        ],
        output: [{ category: "console", text: `Mock debugger launched ${sourcePath}\n` }],
        error: null,
      });
      return { kind: "debugSession", data: browserDebugSession };
    }
    case "debugStop":
      browserDebugPublish({
        status: "terminated",
        threads: [],
        activeThreadId: null,
        stackFrames: [],
        activeFrameId: null,
        scopes: [],
        variables: [],
      });
      return { kind: "debugSession", data: browserDebugSession };
    case "debugContinue":
      browserDebugPublish({ status: "running" });
      setTimeout(() => {
        if (browserDebugSession.status !== "running") return;
        const line = Number(browserDebugSession.stackFrames[0]?.line ?? 1) + 1;
        browserDebugPublish({
          status: "stopped",
          threads: [{ id: 1n, name: "Main Thread", stopped: true }],
          stackFrames: browserDebugSession.stackFrames.map((frame) => ({ ...frame, line })),
        });
      }, 180);
      return { kind: "debugSession", data: browserDebugSession };
    case "debugPause":
      browserDebugPublish({ status: "stopped", threads: [{ id: 1n, name: "Main Thread", stopped: true }] });
      return { kind: "debugSession", data: browserDebugSession };
    case "debugStepOver":
    case "debugStepIn":
    case "debugStepOut": {
      const delta = request.method === "debugStepOut" ? 2 : 1;
      const line = Number(browserDebugSession.stackFrames[0]?.line ?? 1) + delta;
      browserDebugPublish({
        status: "stopped",
        threads: [{ id: 1n, name: "Main Thread", stopped: true }],
        stackFrames: browserDebugSession.stackFrames.map((frame) => ({ ...frame, line })),
      });
      return { kind: "debugSession", data: browserDebugSession };
    }
    case "debugSetBreakpoint": {
      const existing = browserDebugBreakpoints.find((bp) => bp.sourcePath === request.params.sourcePath && bp.line === request.params.line);
      if (existing) {
        existing.condition = request.params.condition;
      } else {
        browserDebugBreakpoints.push({
          id: `bp-preview-${browserDebugBreakpointSeq++}`,
          sourcePath: request.params.sourcePath,
          line: request.params.line,
          column: null,
          condition: request.params.condition,
          hitCondition: null,
          logMessage: null,
          verified: browserDebugSession.status === "stopped" || browserDebugSession.status === "running",
        });
      }
      emitBrowserDebug({ kind: "breakpoints", data: { breakpoints: browserDebugBreakpoints } });
      return { kind: "debugBreakpoints", data: browserDebugBreakpoints };
    }
    case "debugRemoveBreakpoint": {
      const index = browserDebugBreakpoints.findIndex((bp) => bp.id === request.params.breakpointId);
      if (index >= 0) browserDebugBreakpoints.splice(index, 1);
      emitBrowserDebug({ kind: "breakpoints", data: { breakpoints: browserDebugBreakpoints } });
      return { kind: "debugBreakpoints", data: browserDebugBreakpoints };
    }
    case "debugSelectFrame": {
      const frame = browserDebugSession.stackFrames.find((item) => item.id === request.params.frameId) ?? browserDebugSession.stackFrames[0];
      browserDebugPublish({ activeFrameId: frame?.id ?? null });
      return { kind: "debugSession", data: browserDebugSession };
    }
    case "debugEvaluate": {
      const result = `${request.params.expression} => mock-value`;
      return { kind: "debugEvaluated", data: result };
    }
    case "agentSendMessage": {
      const resolvedProvider = normalizeAgentProvider(request.params.provider);
      const providerLabel = agentProviderLabel(resolvedProvider);
      const isClaude = agentProviderIsClaude(resolvedProvider);
      const threadId =
        request.params.threadId ??
        `${isClaude ? "claude-preview" : "preview"}-chat-${Date.now()}-${browserAgentThreadSeq++}`;
      browserAgentThreadId = threadId;
      const now = Date.now();
      const turnId = `preview-turn-${now}`;
      const stored = readStoredSettings();
      const profile = getAgentProviderProfile(stored.agent.providerProfiles, resolvedProvider);
      const model =
        request.params.model ??
        (profile.defaultModel.trim() ||
          (isClaude
            ? "sonnet"
            : resolvedProvider === "codex"
              ? "deepseek-v4.1-flash-1214"
              : defaultModelForProvider(resolvedProvider)));
      const makeItem = (
        id: string,
        kind: string,
        title: string,
        itemText: string,
        offset: number,
      ): AgentItem => ({
        id,
        threadId,
        turnId,
        kind,
        status: "completed",
        title,
        text: itemText,
        detail: null,
        command: null,
        cwd: request.params.cwd,
        output: null,
        exitCode: null,
        durationMs: null,
        changes: [],
        toolName: null,
        serverName: null,
        createdAtMs: now + offset,
      });
      const userItem = makeItem(
        `preview-user-${now}`,
        "userMessage",
        "You",
        request.params.text,
        0,
      );
      const previewItems: AgentItem[] = [userItem];
      if (/(apply|change|edit|fix|refactor|guard)/i.test(request.params.text)) {
        previewItems.push(
          makeItem(
            `preview-reasoning-${now}`,
            "reasoning",
            "Thinking",
            "Inspecting the session guard and planning a minimal patch.",
            1,
          ),
          {
            ...makeItem(
              `preview-command-${now}`,
              "commandExecution",
              "Inspect session guard",
              "",
              2,
            ),
            command: isClaude ? "rg -n \"resolveSession\" src" : "rg -n \"resolveSession|revokeSession\" src",
            output: "src/services/session.ts:41: export async function resolveSession(session: Session | null)",
            exitCode: 0,
            durationMs: 128,
            toolName: "Bash",
          },
          {
            ...makeItem(
              `preview-change-${now}`,
              "fileChange",
              "Guard expired sessions",
              "Expiry guard and regression coverage",
              3,
            ),
            changes: [
              {
                path: "session.ts",
                kind: "modified",
                diff: "− if (!session) return null;\n+ if (!session || session.expired) {\n+   await revokeSession(session.id);\n+   return null;\n+ }",
              },
            ],
          },
        );
      }
      const assistantItem = makeItem(
        `preview-assistant-${now}`,
        "assistantMessage",
        providerLabel,
        isClaude
          ? `Claude Code preview response to: ${request.params.text}`
          : resolvedProvider === "codex"
            ? `DeepSeek preview response to: ${request.params.text}`
            : `${providerLabel} preview response to: ${request.params.text}`,
        4,
      );
      previewItems.push(assistantItem);
      browserAgentItemsByThread.set(threadId, previewItems);
      const session = browserAgentSession(threadId, request.params.cwd, model, resolvedProvider);
      emitBrowserAgent({ kind: "session", data: { session } });
      return { kind: "agentSession", data: session };
    }
    case "terminalRun": {
      const runId = browserRunId++;
      const emit = (event: TerminalEvent) => {
        for (const handler of browserTerminalListeners) handler(event);
      };
      setTimeout(() => emit({ runId, line: `❯ ${request.params.command}`, done: false, exitCode: null, canceled: false }), 20);
      setTimeout(() => emit({ runId, line: "✓ preview command completed", done: false, exitCode: null, canceled: false }), 240);
      setTimeout(() => emit({ runId, line: null, done: true, exitCode: 0, canceled: false }), 300);
      return { kind: "terminalStarted", data: { runId } };
    }
    case "terminalList":
      return { kind: "terminalList", data: [...browserTerminalSessions] };
    case "terminalCreate": {
      const session = browserTerminalCreate(request.params.cwd);
      return { kind: "terminalCreated", data: { session } };
    }
    case "terminalWrite": {
      browserTerminalWrite(request.params.sessionId, request.params.data);
      return { kind: "ok" };
    }
    case "terminalResize": {
      const session = browserTerminalSessions.find((item) => item.id === request.params.sessionId);
      if (session) {
        session.cols = request.params.cols;
        session.rows = request.params.rows;
      }
      return { kind: "ok" };
    }
    case "terminalKill": {
      const index = browserTerminalSessions.findIndex((item) => item.id === request.params.sessionId);
      if (index >= 0) {
        const [session] = browserTerminalSessions.splice(index, 1);
        emitBrowserTerminalSession({ kind: "exit", data: { sessionId: session.id, exitCode: 0, canceled: true } });
      }
      return { kind: "ok" };
    }
    case "terminalRead": {
      const chunks = browserTerminalBuffers.get(request.params.sessionId) ?? [];
      const merged = chunks.map((value) => atob(value)).join("");
      return { kind: "terminalRead", data: {
        sessionId: request.params.sessionId,
        data: btoa(merged),
        nextSeq: BigInt(chunks.length),
        running: true,
        exitCode: null,
      } };
    }
    case "terminalExec": {
      const session = browserTerminalCreate(request.params.cwd);
      const output = `$ ${request.params.command}\npreview command completed\n`;
      browserTerminalBuffers.set(session.id, [...(browserTerminalBuffers.get(session.id) ?? []), browserTerminalBytes(output)]);
      emitBrowserTerminalSession({ kind: "data", data: { sessionId: session.id, seq: 2n, data: browserTerminalBytes(output) } });
      return { kind: "terminalExec", data: {
        sessionId: session.id,
        command: request.params.command,
        output,
        exitCode: 0,
        timedOut: false,
        canceled: false,
      } };
    }
    case "orchestrateGet":
      browserSyncConfiguredMachines();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    case "orchestrateTopicCreate": {
      const title = request.params.title.trim();
      if (!title) throw { code: "topicTitleRequired", message: "Topic title is required." } satisfies CoreError;
      const parentId = request.params.parentId?.trim() || null;
      const parent = parentId ? browserOrchestrateSnapshot.topics.find((topic) => topic.id === parentId) : null;
      if (parentId && !parent) throw { code: "topicParentMissing", message: "Parent topic no longer exists." } satisfies CoreError;
      const settings = readStoredSettings();
      const provider = normalizeAgentProvider(request.params.provider || settings.agent.provider || "codex");
      const profile = settings.agent.providerProfiles.find((item) => item.provider === provider);
      const model =
        request.params.model?.trim() ||
        profile?.defaultModel?.trim() ||
        defaultModelForProvider(provider);
      const reasoningEffort = normalizeAgentEffort(
        provider,
        request.params.reasoningEffort?.trim() || profile?.reasoningEffort || "",
      );
      const permissionMode = normalizePermissionMode(
        provider,
        request.params.permissionMode?.trim() ||
          profile?.permissionMode ||
          defaultPermissionForProvider(provider),
      );
      const siblings = browserOrchestrateSnapshot.topics.filter((topic) => topic.parentId === parentId);
      const now = browserOrchestrateNow();
      const id = `topic-preview-${browserOrchestrateSeq++}`;
      const topic: OrchestrateTopic = {
        id,
        parentId,
        rootId: parent?.rootId ?? id,
        kind: parent ? "subtopic" : "main",
        title,
        description: request.params.description?.trim() || "",
        status: "open",
        color: ["#3b82f6", "#14b8a6", "#a855f7", "#f59e0b", "#ef4444", "#06b6d4"][siblings.length % 6],
        sortOrder: siblings.length,
        collapsed: false,
        provider,
        model,
        reasoningEffort,
        permissionMode,
        projectRoot: request.params.projectRoot?.trim() || settings.orchestrate.selectedProjectRoot || "",
        sessionId: null,
        summary: "",
        memoryIds: [],
        transcript: [],
        pendingApprovals: [],
        createdAt: now,
        updatedAt: now,
        lastActiveAt: now,
      };
      browserOrchestrateSnapshot.topics.push(topic);
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicUpdate": {
      const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.topicId);
      if (!topic) throw { code: "topicMissing", message: "Topic no longer exists." } satisfies CoreError;
      if (request.params.title !== null && request.params.title !== undefined) {
        const title = request.params.title.trim();
        if (title) topic.title = title;
      }
      if (request.params.description !== null && request.params.description !== undefined) topic.description = request.params.description.trim();
      if (request.params.status && ["open", "running", "needs_you", "done", "blocked", "paused", "failed"].includes(request.params.status)) topic.status = request.params.status;
      if (request.params.collapsed !== null && request.params.collapsed !== undefined) topic.collapsed = request.params.collapsed;
      if (request.params.provider) {
        const nextProvider = normalizeAgentProvider(request.params.provider);
        if (nextProvider !== topic.provider) {
          const settings = readStoredSettings();
          const nextProfile = settings.agent.providerProfiles.find(
            (item) => item.provider === nextProvider,
          );
          topic.provider = nextProvider;
          topic.sessionId = null;
          topic.pendingApprovals = [];
          topic.model = nextProfile?.defaultModel?.trim() || defaultModelForProvider(nextProvider);
          topic.reasoningEffort = normalizeAgentEffort(
            nextProvider,
            nextProfile?.reasoningEffort || "",
          );
          topic.permissionMode = normalizePermissionMode(
            nextProvider,
            nextProfile?.permissionMode || defaultPermissionForProvider(nextProvider),
          );
        }
      }
      if (request.params.model !== null && request.params.model !== undefined) topic.model = request.params.model.trim();
      if (request.params.reasoningEffort !== null && request.params.reasoningEffort !== undefined) {
        const value = request.params.reasoningEffort.trim();
        if (value) topic.reasoningEffort = normalizeAgentEffort(topic.provider, value);
      }
      if (request.params.permissionMode !== null && request.params.permissionMode !== undefined) {
        const value = request.params.permissionMode.trim();
        if (value) topic.permissionMode = normalizePermissionMode(topic.provider, value);
      }
      topic.reasoningEffort = normalizeAgentEffort(topic.provider, topic.reasoningEffort);
      topic.permissionMode = normalizePermissionMode(topic.provider, topic.permissionMode);
      if (request.params.parentId) {
        const parent = browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.parentId);
        if (parent && parent.id !== topic.id && !browserTopicDescendants(topic.id).includes(parent.id)) {
          topic.parentId = parent.id;
          topic.rootId = parent.rootId;
          topic.kind = "subtopic";
          for (const id of browserTopicDescendants(topic.id)) {
            const child = browserOrchestrateSnapshot.topics.find((item) => item.id === id);
            if (child) child.rootId = parent.rootId;
          }
        }
      }
      topic.updatedAt = browserOrchestrateNow();
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicDelete": {
      const removed = new Set(browserTopicDescendants(request.params.topicId));
      browserOrchestrateSnapshot.topics = browserOrchestrateSnapshot.topics.filter((topic) => !removed.has(topic.id));
      for (const id of removed) {
        const timer = browserTopicTimers.get(id);
        if (timer) window.clearTimeout(timer);
        browserTopicTimers.delete(id);
      }
      for (const memory of browserOrchestrateSnapshot.topicMemories) {
        if (memory.topicId && removed.has(memory.topicId)) {
          memory.topicId = null;
        }
      }
      for (const worktree of browserOrchestrateSnapshot.worktrees) {
        if (worktree.topicId && removed.has(worktree.topicId)) {
          worktree.topicId = null;
          worktree.updatedAt = browserOrchestrateNow();
        }
      }
      for (const run of browserOrchestrateSnapshot.runs) {
        if (run.topicId && removed.has(run.topicId)) run.topicId = null;
        for (const worker of run.workers) {
          if (worker.topicId && removed.has(worker.topicId)) worker.topicId = null;
        }
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicMove": {
      const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.topicId);
      if (!topic) throw { code: "topicMissing", message: "Topic no longer exists." } satisfies CoreError;
      const nextParentId = request.params.parentId?.trim() || null;
      if (nextParentId && (nextParentId === topic.id || browserTopicDescendants(topic.id).includes(nextParentId))) {
        throw { code: "topicCycle", message: "A topic cannot move under its own subtopic." } satisfies CoreError;
      }
      const nextParent = nextParentId ? browserOrchestrateSnapshot.topics.find((item) => item.id === nextParentId) : null;
      if (nextParentId && !nextParent) throw { code: "topicParentMissing", message: "Parent topic no longer exists." } satisfies CoreError;
      topic.parentId = nextParentId;
      topic.rootId = nextParent?.rootId ?? topic.id;
      topic.kind = nextParentId ? "subtopic" : "main";
      for (const id of browserTopicDescendants(topic.id)) {
        const child = browserOrchestrateSnapshot.topics.find((item) => item.id === id);
        if (child) child.rootId = topic.rootId;
      }
      const siblings = browserOrchestrateSnapshot.topics.filter((item) => item.id !== topic.id && item.parentId === nextParentId).sort((a, b) => a.sortOrder - b.sortOrder);
      let index = siblings.length;
      if (request.params.beforeId) {
        const found = siblings.findIndex((item) => item.id === request.params.beforeId);
        if (found >= 0) index = found;
      } else if (request.params.afterId) {
        const found = siblings.findIndex((item) => item.id === request.params.afterId);
        if (found >= 0) index = found + 1;
      }
      siblings.splice(index, 0, topic);
      siblings.forEach((item, order) => { item.sortOrder = order; });
      topic.updatedAt = browserOrchestrateNow();
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicMessage": {
      browserSimulateTopicTurn(request.params.topicId, request.params.text);
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicStop": {
      const timer = browserTopicTimers.get(request.params.topicId);
      if (timer) window.clearTimeout(timer);
      browserTopicTimers.delete(request.params.topicId);
      const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.topicId);
      if (topic) {
        if (["running", "needs_you", "queued"].includes(topic.status)) topic.status = "paused";
        topic.pendingApprovals = [];
        topic.updatedAt = browserOrchestrateNow();
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicRespondApproval": {
      const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.topicId);
      if (topic) {
        topic.pendingApprovals = topic.pendingApprovals.filter((approval) => approval.requestId !== request.params.requestId);
        if (topic.pendingApprovals.length === 0 && topic.status === "needs_you") topic.status = "running";
        topic.updatedAt = browserOrchestrateNow();
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicMerge": {
      const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.topicId);
      if (!topic) throw { code: "topicMissing", message: "Topic no longer exists." } satisfies CoreError;
      if (!topic.parentId) throw { code: "topicNoParent", message: "The main topic cannot be merged into a parent." } satisfies CoreError;
      const summary = browserOrchestrateSnapshot.topicMemories.find((memory) => memory.sourceKey === `topic-summary:${topic.id}`)?.content ?? topic.summary;
      const content = `汇入自子话题「${topic.title}」：${summary.replace(/^话题「[^」]+」摘要：/, "")}`.slice(0, 420);
      const now = browserOrchestrateNow();
      const existing = browserOrchestrateSnapshot.topicMemories.find((memory) => memory.contentHash === browserTopicHash(`merge:${topic.id}:${content}`));
      if (existing) {
        existing.pinned = true;
        existing.importance = 5;
        existing.updatedAt = now;
      } else {
        browserOrchestrateSnapshot.topicMemories.push({
          id: `mem-preview-${browserOrchestrateSeq++}`,
          sourceKey: null,
          content,
          contentHash: browserTopicHash(`merge:${topic.id}:${content}`),
          kind: "summary",
          scope: "branch",
          topicId: topic.id,
          rootId: topic.rootId,
          sourceTopicTitle: topic.title,
          importance: 5,
          pinned: true,
          tags: ["汇入", "子话题摘要"],
          useCount: 0,
          createdAt: now,
          updatedAt: now,
          lastUsedAt: null,
        });
      }
      topic.status = "done";
      topic.updatedAt = now;
      const parent = browserOrchestrateSnapshot.topics.find((item) => item.id === topic.parentId);
      if (parent) {
        parent.transcript.push(browserAgentItem("orca-system", `orca-merge-${browserOrchestrateSeq++}`, "assistantMessage", "Orca", `子话题「${topic.title}」已汇入共享记忆。\n${summary}`));
        parent.updatedAt = now;
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicAttachWorktree": {
      const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.topicId);
      if (!topic) throw { code: "topicMissing", message: "Topic no longer exists." } satisfies CoreError;
      const worktree = browserOrchestrateSnapshot.worktrees.find((item) => item.id === request.params.worktreeId);
      if (!worktree) throw { code: "worktreeMissing", message: "Worktree no longer exists." } satisfies CoreError;
      const now = browserOrchestrateNow();
      worktree.topicId = topic.id;
      worktree.updatedAt = now;
      const run = worktree.runId ? browserFindRun(worktree.runId) : null;
      if (run) {
        run.topicId = topic.id;
        run.updatedAt = now;
        for (const worker of run.workers) {
          if (worker.worktreeId === worktree.id || worker.id === worktree.workerId) {
            worker.topicId = topic.id;
            worker.updatedAt = now;
          }
        }
      }
      browserRecordTopicActivity(
        topic.id,
        "plan",
        "Worktree linked",
        `已将 worktree **${worktree.name}**（\`${worktree.branch}\`）关联到此话题。后续 Worker 会接收到当前话题路径、摘要和共享记忆；Worker 结果会自动回写到这里。`,
      );
      browserRecomputeTopicStatus(topic.id);
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateTopicDetachWorktree": {
      const worktree = browserOrchestrateSnapshot.worktrees.find((item) => item.id === request.params.worktreeId);
      if (!worktree) throw { code: "worktreeMissing", message: "Worktree no longer exists." } satisfies CoreError;
      const previousTopicId = worktree.topicId;
      if (!previousTopicId) throw { code: "worktreeNotLinked", message: "That worktree is not linked to a topic." } satisfies CoreError;
      if (request.params.topicId && request.params.topicId !== previousTopicId) {
        throw { code: "worktreeNotLinked", message: "That worktree is not linked to this topic." } satisfies CoreError;
      }
      const now = browserOrchestrateNow();
      worktree.topicId = null;
      worktree.updatedAt = now;
      const run = worktree.runId ? browserFindRun(worktree.runId) : null;
      if (run) {
        for (const worker of run.workers) {
          if (worker.worktreeId === worktree.id || worker.id === worktree.workerId) {
            worker.topicId = null;
            worker.updatedAt = now;
          }
        }
        const topics = new Set(run.workers.map((worker) => worker.topicId));
        run.topicId = topics.size === 1 ? [...topics][0] : null;
        run.updatedAt = now;
      }
      browserRecordTopicActivity(
        previousTopicId,
        "plan",
        "Worktree unlinked",
        `已取消 worktree **${worktree.name}** 与此话题的关联；worktree 本身仍保留。`,
      );
      browserRecomputeTopicStatus(previousTopicId);
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateMemoryCreate": {
      const content = request.params.content.trim().slice(0, 600);
      if (!content) throw { code: "memoryContentRequired", message: "Memory content is required." } satisfies CoreError;
      const hash = browserTopicHash(content);
      if (browserOrchestrateSnapshot.topicMemories.some((memory) => memory.contentHash === hash)) {
        browserPublishOrchestrate();
        return { kind: "orchestrate", data: browserOrchestrateSnapshot };
      }
      const scope = ["global", "branch", "topic"].includes(request.params.scope || "") ? request.params.scope! : "branch";
      const topic = scope === "global" ? null : browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.topicId) ?? null;
      const now = browserOrchestrateNow();
      browserOrchestrateSnapshot.topicMemories.push({
        id: `mem-preview-${browserOrchestrateSeq++}`,
        sourceKey: null,
        content,
        contentHash: hash,
        kind: request.params.kind || "note",
        scope,
        topicId: topic?.id ?? null,
        rootId: topic?.rootId ?? null,
        sourceTopicTitle: topic?.title ?? null,
        importance: request.params.importance ?? 4,
        pinned: request.params.pinned ?? false,
        tags: request.params.tags ?? [],
        useCount: 0,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: null,
      });
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateMemoryUpdate": {
      const memory = browserOrchestrateSnapshot.topicMemories.find((item) => item.id === request.params.memoryId);
      if (!memory) throw { code: "memoryMissing", message: "Memory no longer exists." } satisfies CoreError;
      if (request.params.content) memory.content = request.params.content.trim().slice(0, 600);
      if (request.params.kind) memory.kind = request.params.kind;
      if (request.params.scope && ["global", "branch", "topic"].includes(request.params.scope)) {
        memory.scope = request.params.scope;
        if (memory.scope === "global") {
          memory.topicId = null;
          memory.rootId = null;
        }
      }
      if (request.params.topicId !== null && request.params.topicId !== undefined) {
        const topic = browserOrchestrateSnapshot.topics.find((item) => item.id === request.params.topicId);
        if (topic) {
          memory.topicId = topic.id;
          memory.rootId = topic.rootId;
          memory.sourceTopicTitle = topic.title;
        }
      }
      if (request.params.importance !== null && request.params.importance !== undefined) memory.importance = request.params.importance;
      if (request.params.pinned !== null && request.params.pinned !== undefined) memory.pinned = request.params.pinned;
      if (request.params.tags) memory.tags = request.params.tags;
      memory.contentHash = browserTopicHash(memory.content);
      memory.updatedAt = browserOrchestrateNow();
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateMemoryDelete": {
      browserOrchestrateSnapshot.topicMemories = browserOrchestrateSnapshot.topicMemories.filter((memory) => memory.id !== request.params.memoryId);
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateStart": {
      const run = browserStartOrchestration({
        prompt: request.params.prompt,
        title: request.params.title,
        provider: request.params.provider,
        model: request.params.model,
        reasoningEffort: request.params.reasoningEffort,
        permissionMode: request.params.permissionMode,
        machineId: request.params.machineId,
        projectRoot: request.params.projectRoot,
        workerCount: request.params.workerCount,
        topicId: request.params.topicId,
      });
      run.workers.forEach((worker, index) => {
        if (index < 2) {
          worker.status = "running";
          worker.progress = 18 + index * 8;
          worker.startedAt = browserOrchestrateNow();
        }
      });
      browserPublishOrchestrate();
      for (const worker of run.workers) browserSimulateWorker(run.id, worker.id);
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateAddWorker": {
      const runId = request.params.runId || browserOrchestrateSnapshot.activeRunId;
      if (!runId) throw { code: "runMissing", message: "Start or select an orchestration run first." } satisfies CoreError;
      const run = browserFindRun(runId);
      if (!run) throw { code: "runMissing", message: "That orchestration run no longer exists." } satisfies CoreError;
      const linkedTopic =
        (run.topicId
          ? browserOrchestrateSnapshot.topics.find((topic) => topic.id === run.topicId)
          : null) ??
        browserOrchestrateSnapshot.topics.find((topic) =>
          browserOrchestrateSnapshot.worktrees.some(
            (worktree) => worktree.runId === run.id && worktree.topicId === topic.id,
          ),
        ) ??
        null;
      const linkedTopicContext = linkedTopic
        ? browserWorkerTopicContext(linkedTopic, request.params.prompt)
        : "";
      const seq = browserOrchestrateSeq++;
      const workerId = `W${run.workers.length + 1}`;
      const name = request.params.name?.trim() || "Worker";
      const role = request.params.role || "custom";
      const slug = request.params.name?.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "worker";
      const branch = `worktree/${slug}-${seq}`;
      const worktreeId = `wt-preview-${seq}`;
      const machine =
        browserOrchestrateSnapshot.machines.find((item) => item.id === (request.params.machineId || run.machineId)) ??
        browserLocalMachine();
      const path =
        machine.kind === "local"
          ? `D:/Rust_Project/Code-IDE-worktrees/${workerId.toLowerCase()}-${seq}`
          : `${machine.remoteRoot}/worktrees/${workerId.toLowerCase()}-${seq}`;
      const worker: OrchestrateWorker = {
        id: workerId,
        name,
        role,
        provider: request.params.provider
          ? normalizeAgentProvider(request.params.provider)
          : run.leadProvider,
        model: request.params.model,
        reasoningEffort: request.params.reasoningEffort || "high",
        permissionMode: request.params.permissionMode,
        status: "running",
        progress: 14,
        task: linkedTopicContext
          ? `${linkedTopicContext}\n\n[Worker Task]\n${request.params.prompt}`
          : request.params.prompt,
        instructions: "",
        summary: null,
        error: null,
        worktreeId,
        topicId: linkedTopic?.id ?? null,
        branch,
        worktreePath: path,
        machineId: machine.id,
        sessionId: `thread-preview-added-${seq}`,
        additions: 0,
        deletions: 0,
        transcript: [
          browserAgentItem(`preview-${workerId}`, `preview-user-${seq}`, "userMessage", "You", request.params.prompt),
        ],
        pendingApprovals: [],
        startedAt: browserOrchestrateNow(),
        finishedAt: null,
        updatedAt: browserOrchestrateNow(),
      };
      run.workers.push(worker);
      run.plan.splice(Math.max(0, run.plan.length - 1), 0, {
        id: `${runId}-${workerId}`,
        title: name,
        status: "active",
        owner: workerId,
        meta: "running",
      });
      run.status = "running";
      run.activities.push({
        id: `act-preview-${seq}`,
        kind: "nodes",
        text: `Lead added **${workerId} · ${name}** in \`${branch}\``,
        time: "now",
        workerId,
        createdAt: browserOrchestrateNow(),
      });
      browserOrchestrateSnapshot.worktrees.unshift({
        id: worktreeId,
        name,
        branch,
        path,
        repoRoot: machine.kind === "local" ? "D:/Rust_Project/Code-IDE" : machine.remoteRoot,
        baseRef: request.params.baseRef || "HEAD",
        machineId: machine.id,
        machineLabel: machine.name,
        workerId,
        runId,
        topicId: linkedTopic?.id ?? null,
        status: "queued",
        gitStatus: "unknown",
        additions: 0,
        deletions: 0,
        changedFiles: 0,
        isMain: false,
        createdAt: browserOrchestrateNow(),
        updatedAt: browserOrchestrateNow(),
      });
      if (linkedTopic) {
        linkedTopic.status = "running";
        browserRecordTopicActivity(
          linkedTopic.id,
          "plan",
          "Worker added",
          `已向话题关联的并行 run 添加 **${worker.id} · ${worker.name}**（\`${worker.branch}\`）。新 Worker 会继承此话题的上下文与共享记忆。`,
        );
      }
      browserPublishOrchestrate();
      browserSimulateWorker(runId, workerId);
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateCreateWorktree": {
      const prompt = request.params.prompt?.trim();
      if (prompt) {
        const run = browserStartOrchestration({
          prompt,
          title: request.params.name,
          provider: request.params.provider,
          machineId: request.params.machineId,
          projectRoot: request.params.repoRoot,
          workerCount: 1,
          singleWorkerName: request.params.name,
          topicId: request.params.topicId,
          model: request.params.model,
          reasoningEffort: request.params.reasoningEffort,
          permissionMode: request.params.permissionMode,
          branchMode: request.params.branchMode,
          branchName: request.params.branchName,
          baseRef: request.params.baseRef,
        });
        browserPublishOrchestrate();
        browserSimulateWorker(run.id, run.workers[0].id);
        return { kind: "orchestrate", data: browserOrchestrateSnapshot };
      }
      const linkedTopic = request.params.topicId
        ? browserOrchestrateSnapshot.topics.find((topic) => topic.id === request.params.topicId) ?? null
        : null;
      if (request.params.topicId && !linkedTopic) {
        throw { code: "topicMissing", message: "Topic no longer exists." } satisfies CoreError;
      }
      const seq = browserOrchestrateSeq++;
      const name = request.params.name.trim();
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "worktree";
      const machine =
        browserOrchestrateSnapshot.machines.find((item) => item.id === (request.params.machineId || "local")) ??
        browserLocalMachine();
      const path =
        machine.kind === "local"
          ? `D:/Rust_Project/Code-IDE-worktrees/${slug}-${seq}`
          : `${machine.remoteRoot}/worktrees/${slug}-${seq}`;
      const reuseBranch = request.params.branchMode === "existing";
      const requestedBranch = request.params.branchName?.trim();
      const branch = reuseBranch
        ? requestedBranch || request.params.baseRef?.trim() || "main"
        : requestedBranch || `worktree/${slug}-${seq}`;
      browserOrchestrateSnapshot.worktrees.unshift({
        id: `wt-preview-${seq}`,
        name,
        branch,
        path,
        repoRoot: machine.kind === "local" ? request.params.repoRoot || "D:/Rust_Project/Code-IDE" : machine.remoteRoot,
        baseRef: request.params.baseRef || "HEAD",
        machineId: machine.id,
        machineLabel: machine.name,
        workerId: null,
        runId: null,
        topicId: linkedTopic?.id ?? null,
        status: "clean",
        gitStatus: "clean",
        additions: 0,
        deletions: 0,
        changedFiles: 0,
        isMain: false,
        createdAt: browserOrchestrateNow(),
        updatedAt: browserOrchestrateNow(),
      });
      if (linkedTopic) {
        browserRecordTopicActivity(
          linkedTopic.id,
          "plan",
          "Worktree created",
          `已创建并关联 worktree **${name}**（\`${branch}\`）。还没有运行 Worker；可以从这个话题或 Worktree 页面启动。`,
        );
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateRemoveWorktree": {
      const removed = browserOrchestrateSnapshot.worktrees.find(
        (worktree) => worktree.id === request.params.worktreeId,
      );
      browserOrchestrateSnapshot = {
        ...browserOrchestrateSnapshot,
        worktrees: browserOrchestrateSnapshot.worktrees.filter((worktree) => worktree.id !== request.params.worktreeId),
        reviewComments: browserOrchestrateSnapshot.reviewComments.filter(
          (comment) => comment.worktreeId !== request.params.worktreeId,
        ),
        runs: browserOrchestrateSnapshot.runs.map((run) => ({
          ...run,
          workers: run.workers.map((worker) => {
            if (worker.worktreeId !== request.params.worktreeId) return worker;
            return {
              ...worker,
              worktreeId: null,
              worktreePath: null,
              updatedAt: browserOrchestrateNow(),
            };
          }),
        })),
      };
      if (removed?.workerId) {
        browserOrchestrateSnapshot = {
          ...browserOrchestrateSnapshot,
          reviewComments: browserOrchestrateSnapshot.reviewComments.filter(
            (comment) => comment.workerId !== removed.workerId,
          ),
        };
      }
      if (removed?.topicId) {
        browserRecordTopicActivity(
          removed.topicId,
          "plan",
          "Worktree removed",
          `已移除 worktree **${removed.name}**（\`${removed.branch}\`）；话题与 Worker 历史记录保留。`,
        );
        browserRecomputeTopicStatus(removed.topicId);
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateMergeWorktree": {
      const worktree = browserOrchestrateSnapshot.worktrees.find((item) => item.id === request.params.worktreeId);
      if (worktree) {
        worktree.status = "merged";
        worktree.gitStatus = "merged";
        worktree.updatedAt = browserOrchestrateNow();
        if (worktree.topicId) {
          browserRecordTopicActivity(
            worktree.topicId,
            "plan",
            `Worktree merged · ${worktree.name}`,
            `**${worktree.branch}** 已合并到目标分支，并已同步到关联话题。`,
            { kind: "fact", content: `已合并 worktree 分支 \`${worktree.branch}\`（${worktree.name}）。` },
          );
          browserRecomputeTopicStatus(worktree.topicId);
        }
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateCreatePr": {
      const worktree = browserOrchestrateSnapshot.worktrees.find((item) => item.id === request.params.worktreeId);
      if (worktree?.runId) {
        browserUpdateRun(worktree.runId, (run) => {
          run.activities.push({
            id: `act-${browserOrchestrateSeq++}`,
            kind: "git",
            text: `Pull request ready for **${worktree.branch}**: https://github.com/acme/web/pull/${browserOrchestrateSeq}`,
            time: "now",
            workerId: worktree.workerId,
            createdAt: browserOrchestrateNow(),
          });
        });
      }
      if (worktree?.topicId) {
        const url = `https://github.com/acme/web/pull/${browserOrchestrateSeq}`;
        browserRecordTopicActivity(
          worktree.topicId,
          "plan",
          "Pull request created",
          `Pull request ready for **${worktree.branch}**: ${url}`,
          { kind: "fact", content: `Pull request ready for \`${worktree.branch}\`: ${url}` },
        );
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateCommitWorktree": {
      const worktree = browserOrchestrateSnapshot.worktrees.find(
        (item) => item.id === request.params.worktreeId,
      );
      if (!worktree) throw { code: "worktreeMissing", message: "Worktree no longer exists." } satisfies CoreError;
      if (worktree.runId) {
        browserUpdateRun(worktree.runId, (run) => {
          run.activities.push({
            id: `act-${browserOrchestrateSeq++}`,
            kind: "git",
            text: request.params.push
              ? `Committed and pushed **${worktree.branch}**`
              : `Committed **${worktree.branch}**`,
            time: "now",
            workerId: worktree.workerId,
            createdAt: browserOrchestrateNow(),
          });
        });
      }
      if (worktree.topicId) {
        const detail = request.params.push
          ? `Committed and pushed **${worktree.branch}**`
          : `Committed **${worktree.branch}**`;
        browserRecordTopicActivity(
          worktree.topicId,
          "plan",
          `Worktree commit · ${worktree.name}`,
          detail,
          { kind: "fact", content: detail },
        );
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestratePullRequestFeedback": {
      const worktree = browserOrchestrateSnapshot.worktrees.find(
        (item) => item.id === request.params.worktreeId,
      );
      if (!worktree) throw { code: "worktreeMissing", message: "Worktree no longer exists." } satisfies CoreError;
      if (worktree.runId) {
        browserUpdateRun(worktree.runId, (run) => {
          run.activities.push({
            id: `act-${browserOrchestrateSeq++}`,
            kind: "git",
            text: request.params.sendToWorker
              ? `Routed latest GitHub checks and review feedback for **${worktree.branch}** to its worker`
              : `Fetched the latest GitHub checks for **${worktree.branch}**`,
            time: "now",
            workerId: worktree.workerId,
            createdAt: browserOrchestrateNow(),
          });
        });
      }
      if (worktree.topicId) {
        browserRecordTopicActivity(
          worktree.topicId,
          "plan",
          "GitHub PR checks",
          request.params.sendToWorker
            ? `已将 **${worktree.branch}** 的最新 GitHub checks 和 Review 反馈发送给关联 Worker。`
            : `已读取 **${worktree.branch}** 的最新 GitHub checks。`,
        );
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateWorkerMessage": {
      const run = browserFindRun(request.params.runId);
      const worker = run?.workers.find((item) => item.id === request.params.workerId);
      if (run && worker) {
        const now = browserOrchestrateNow();
        worker.status = "running";
        worker.finishedAt = null;
        worker.updatedAt = now;
        worker.transcript.push(
          browserAgentItem(worker.sessionId || worker.id, `preview-user-${now}`, "userMessage", "You", request.params.text),
        );
        run.activities.push({
          id: `act-${browserOrchestrateSeq++}`,
          kind: "chat",
          text: `You sent a follow-up to **${worker.id}**`,
          time: "now",
          workerId: worker.id,
          createdAt: now,
        });
        const linkedTopic = browserTopicForWorker(run.id, worker.id);
        if (linkedTopic) {
          browserRecordTopicActivity(
            linkedTopic.id,
            "plan",
            `Instruction sent · ${worker.id}`,
            `Worker **${worker.id}** received a follow-up from the linked topic/worktree workflow.\n\n${request.params.text.slice(0, 700)}`,
          );
          linkedTopic.status = "running";
        }
        browserPublishOrchestrate();
        window.setTimeout(() => {
          const current = browserFindRun(request.params.runId)?.workers.find(
            (item) => item.id === request.params.workerId,
          );
          if (!current) return;
          current.status = "done";
          current.progress = 100;
          current.finishedAt = browserOrchestrateNow();
          current.summary = `Applied follow-up: ${request.params.text.slice(0, 120)}`;
          current.transcript.push(
            browserAgentItem(
              current.sessionId || current.id,
              `preview-assistant-${browserOrchestrateNow()}`,
              "assistantMessage",
              agentProviderLabel(current.provider),
              current.summary,
            ),
          );
          current.updatedAt = browserOrchestrateNow();
          browserMirrorWorkerResult(run.id, worker.id, "done", current.summary);
          browserPublishOrchestrate();
        }, 650);
      }
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateWorkerStop": {
      const worker = browserFindRun(request.params.runId)?.workers.find(
        (item) => item.id === request.params.workerId,
      );
      if (worker) {
        worker.status = "paused";
        worker.updatedAt = browserOrchestrateNow();
        const linkedTopic = browserTopicForWorker(request.params.runId, request.params.workerId);
        if (linkedTopic) browserRecomputeTopicStatus(linkedTopic.id);
        browserPublishOrchestrate();
      }
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateWorkerRetry": {
      const worker = browserFindRun(request.params.runId)?.workers.find(
        (item) => item.id === request.params.workerId,
      );
      if (worker) {
        worker.status = "running";
        worker.error = null;
        worker.finishedAt = null;
        worker.updatedAt = browserOrchestrateNow();
        const linkedTopic = browserTopicForWorker(request.params.runId, request.params.workerId);
        if (linkedTopic) browserRecomputeTopicStatus(linkedTopic.id);
        browserPublishOrchestrate();
        browserSimulateWorker(request.params.runId, request.params.workerId);
      }
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateRemoveWorker": {
      const run = browserFindRun(request.params.runId);
      if (!run) throw { code: "runMissing", message: "That orchestration run no longer exists." } satisfies CoreError;
      const index = run.workers.findIndex((worker) => worker.id === request.params.workerId);
      if (index < 0) throw { code: "workerMissing", message: "Worker no longer exists." } satisfies CoreError;
      const [worker] = run.workers.splice(index, 1);
      for (const worktree of browserOrchestrateSnapshot.worktrees) {
        if (worktree.runId === run.id && worktree.workerId === worker.id) {
          worktree.workerId = null;
          worktree.runId = null;
          worktree.updatedAt = browserOrchestrateNow();
        }
      }
      for (const step of run.plan) {
        if (step.owner === worker.id) {
          step.status = "blocked";
          step.owner = "Lead";
          step.meta = "worker removed";
        }
      }
      run.activities.push({
        id: `act-preview-${browserOrchestrateSeq++}`,
        kind: "clock",
        text: `Removed **${worker.id} · ${worker.name}** from the run. Its worktree and files remain available.`,
        time: "now",
        workerId: worker.id,
        createdAt: browserOrchestrateNow(),
      });
      if (run.workers.length === 0 && run.status !== "paused") {
        run.status = "completed";
      }
      run.updatedAt = browserOrchestrateNow();
      const linkedTopic = browserTopicForWorker(run.id, worker.id);
      if (linkedTopic) browserRecomputeTopicStatus(linkedTopic.id);
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateRespondApproval": {
      for (const run of browserOrchestrateSnapshot.runs) {
        for (const worker of run.workers) {
          if (worker.pendingApprovals.some((approval) => approval.requestId === request.params.requestId)) {
            worker.pendingApprovals = worker.pendingApprovals.filter(
              (approval) => approval.requestId !== request.params.requestId,
            );
            worker.status = "running";
            worker.updatedAt = browserOrchestrateNow();
            const linkedTopic = browserTopicForWorker(run.id, worker.id);
            if (linkedTopic) browserRecomputeTopicStatus(linkedTopic.id);
          }
        }
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateSetPaused": {
      const runId = request.params.runId || browserOrchestrateSnapshot.activeRunId;
      const run = runId ? browserFindRun(runId) : null;
      if (run) {
        run.status = request.params.paused ? "paused" : "running";
        for (const worker of run.workers) {
          if (request.params.paused && (worker.status === "running" || worker.status === "queued")) {
            worker.status = "paused";
          } else if (!request.params.paused && worker.status === "paused") {
            worker.status = "running";
          }
        }
        run.updatedAt = browserOrchestrateNow();
        for (const worker of run.workers) {
          const linkedTopic = browserTopicForWorker(run.id, worker.id);
          if (linkedTopic) browserRecomputeTopicStatus(linkedTopic.id);
        }
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateBotAsk": {
      const settings = readStoredSettings().orchestrate;
      const bot = settings.bots.find((item) => item.id === request.params.botId) || settings.bots[0];
      if (!bot) throw { code: "botMissing", message: "Create a bot before starting a job." } satisfies CoreError;
      const now = browserOrchestrateNow();
      const title =
        request.params.title?.trim() ||
        request.params.prompt.split(/\s+/).slice(0, 8).join(" ") ||
        "Bot task";
      const run = browserStartOrchestration({
        prompt: request.params.prompt,
        title,
        provider: bot.provider,
        model: bot.model || null,
        reasoningEffort: bot.reasoningEffort,
        permissionMode: bot.permissionMode,
        machineId: settings.selectedMachineId,
        projectRoot:
          bot.projectRoot || settings.selectedProjectRoot || settings.projectRoots[0] || null,
        workerCount: 1,
        instructions: `${bot.soul}\n\n${bot.memory}`,
        singleWorkerName: bot.name,
        topicId: request.params.topicId,
      });
      const item: BotWorkItem = {
        id: `item-preview-${browserOrchestrateSeq++}`,
        botId: bot.id,
        source: request.params.source || "manual",
        title,
        prompt: request.params.prompt,
        externalUrl: request.params.externalUrl,
        status: "running",
        runId: run.id,
        topicId: request.params.topicId ?? null,
        summary: null,
        createdAt: now,
        updatedAt: now,
      };
      browserOrchestrateSnapshot = {
        ...browserOrchestrateSnapshot,
        botItems: [item, ...browserOrchestrateSnapshot.botItems],
      };
      run.workers[0].status = "running";
      run.workers[0].progress = 22;
      run.workers[0].startedAt = now;
      browserPublishOrchestrate();
      browserSimulateWorker(run.id, run.workers[0].id);
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateBotRunItem": {
      const item = browserOrchestrateSnapshot.botItems.find((entry) => entry.id === request.params.itemId);
      if (item && item.status !== "running") {
        const settings = readStoredSettings().orchestrate;
        const bot = settings.bots.find((entry) => entry.id === item.botId) || settings.bots[0];
        if (!bot) return { kind: "orchestrate", data: browserOrchestrateSnapshot };
        const run = browserStartOrchestration({
          prompt: item.prompt,
          title: item.title,
          provider: bot.provider,
          model: bot.model || null,
          reasoningEffort: bot.reasoningEffort,
          permissionMode: bot.permissionMode,
          machineId: settings.selectedMachineId,
          projectRoot:
            bot.projectRoot || settings.selectedProjectRoot || settings.projectRoots[0] || null,
          workerCount: 1,
          instructions: `${bot.soul}\n\n${bot.memory}`,
          singleWorkerName: bot.name,
          topicId: item.topicId,
        });
        browserOrchestrateSnapshot = {
          ...browserOrchestrateSnapshot,
          activeRunId: run.id,
          botItems: browserOrchestrateSnapshot.botItems.map((entry) =>
            entry.id === request.params.itemId
              ? {
                  ...entry,
                  status: "running",
                  runId: run.id,
                  updatedAt: browserOrchestrateNow(),
                }
              : entry,
          ),
        };
        browserPublishOrchestrate();
        browserSimulateWorker(run.id, run.workers[0].id);
      }
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateBotTick":
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    case "orchestrateMachineCheck": {
      browserSyncConfiguredMachines();
      const machine = browserOrchestrateSnapshot.machines.find(
        (item) => item.id === request.params.machineId,
      );
      if (machine) {
        const status = machine.kind === "local" || machine.host.trim() ? "online" : "offline";
        const detail =
          machine.kind === "local"
            ? "Local workspace"
            : machine.host.trim()
              ? `${machine.user ? `${machine.user}@` : ""}${machine.host} · SSH ready`
              : "Set a host address first";
        browserOrchestrateSnapshot = {
          ...browserOrchestrateSnapshot,
          machines: browserOrchestrateSnapshot.machines.map((entry) =>
            entry.id === request.params.machineId
              ? {
                  ...entry,
                  status,
                  detail,
                  lastCheckedAt: browserOrchestrateNow(),
                }
              : entry,
          ),
        };
        browserPublishOrchestrate();
      }
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateReviewAddComment": {
      const comment = {
        id: `rc-preview-${browserOrchestrateSeq++}`,
        worktreeId: request.params.worktreeId,
        workerId: request.params.workerId,
        filePath: request.params.filePath,
        startLine: request.params.startLine,
        lineNumber: request.params.lineNumber,
        body: request.params.body,
        resolved: false,
        sentAt: null,
        createdAt: browserOrchestrateNow(),
      };
      browserOrchestrateSnapshot = {
        ...browserOrchestrateSnapshot,
        reviewComments: [...browserOrchestrateSnapshot.reviewComments, comment],
      };
      const worktree = browserOrchestrateSnapshot.worktrees.find(
        (item) => item.id === request.params.worktreeId,
      );
      const topic = worktree?.topicId
        ? browserOrchestrateSnapshot.topics.find((item) => item.id === worktree.topicId) ?? null
        : null;
      if (topic) {
        browserUpsertExplicitMemory(
          topic,
          `review:${comment.id}`,
          `Review note · ${comment.filePath}:${comment.lineNumber} — ${comment.body}`,
          "note",
          ["review", "worktree", worktree?.name ?? "worktree"],
          3,
        );
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateReviewRemoveComment": {
      browserOrchestrateSnapshot = {
        ...browserOrchestrateSnapshot,
        reviewComments: browserOrchestrateSnapshot.reviewComments.filter(
          (comment) => comment.id !== request.params.commentId,
        ),
      };
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateReviewResolveComment": {
      if (browserOrchestrateSnapshot.reviewComments.some((item) => item.id === request.params.commentId)) {
        browserOrchestrateSnapshot = {
          ...browserOrchestrateSnapshot,
          reviewComments: browserOrchestrateSnapshot.reviewComments.map((comment) =>
            comment.id === request.params.commentId
              ? { ...comment, resolved: request.params.resolved }
              : comment,
          ),
        };
        browserPublishOrchestrate();
      }
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateReviewSend": {
      const comments = browserOrchestrateSnapshot.reviewComments.filter(
        (comment) => comment.worktreeId === request.params.worktreeId && !comment.resolved,
      );
      const now = browserOrchestrateNow();
      browserOrchestrateSnapshot = {
        ...browserOrchestrateSnapshot,
        reviewComments: browserOrchestrateSnapshot.reviewComments.map((comment) =>
          comment.worktreeId === request.params.worktreeId && !comment.resolved
            ? { ...comment, sentAt: now }
            : comment,
        ),
      };
      const worktree = browserOrchestrateSnapshot.worktrees.find(
        (item) => item.id === request.params.worktreeId,
      );
      const runId = request.params.runId || worktree?.runId;
      const workerId = request.params.workerId || worktree?.workerId;
      if (runId && workerId) {
        browserUpdateRun(runId, (run) => {
          const worker = run.workers.find((item) => item.id === workerId);
          if (!worker) return;
          const prompt = [
            "Please revise this worktree using the review notes below.",
            ...comments.map((comment) => `- ${comment.filePath}:${comment.lineNumber}: ${comment.body}`),
            request.params.extraText ? `\nAdditional instruction:\n${request.params.extraText}` : "",
          ].join("\n");
          worker.transcript.push(
            browserAgentItem(worker.sessionId || worker.id, `review-user-${now}`, "userMessage", "You", prompt),
          );
          worker.status = "running";
          worker.finishedAt = null;
          worker.updatedAt = now;
        });
        browserSimulateWorker(runId, workerId);
      }
      if (worktree?.topicId) {
        const summary = [
          ...comments.map((comment) => `${comment.filePath}:${comment.lineNumber} — ${comment.body}`),
          request.params.extraText ? `补充指令：${request.params.extraText}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        browserRecordTopicActivity(
          worktree.topicId,
          "plan",
          `Review sent · ${workerId ?? "worker"}`,
          `已将 worktree **${worktree.branch}** 的 Review 意见发送给 **${workerId ?? "worker"}**，并同步给关联话题。\n\n${summary}`,
          summary ? { kind: "note", content: summary } : undefined,
        );
        browserRecomputeTopicStatus(worktree.topicId);
      }
      browserPublishOrchestrate();
      return { kind: "orchestrate", data: browserOrchestrateSnapshot };
    }
    case "orchestrateWorktreeDiff": {
      const changes = browserWorktreeDiff(request.params.worktreeId);
      return { kind: "workspaceGitChanges", data: changes };
    }
    case "orchestrateDesignLoad":
      return {
        kind: "orchestrateDesign",
        data: browserDesignPage(request.params.url, request.params.html),
      };
    default:
      throw {
        code: "previewUnavailable",
        message: "This action needs the native desktop runtime.",
      } satisfies CoreError;
  }
}
