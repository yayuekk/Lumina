import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppSettings,
  BootstrapResponse,
  CoreError,
  CoreRequest,
  CoreResponse,
  TerminalEvent,
} from "./types";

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

const DEFAULT_SETTINGS: AppSettings = { layout: DEFAULT_LAYOUT, brightness: 1 };

function isCoreError(value: unknown): value is CoreError {
  return typeof value === "object" && value !== null && "code" in value && "message" in value;
}

function toCoreError(value: unknown): CoreError {
  if (isCoreError(value)) return value;
  if (value instanceof Error) return { code: "unknown", message: value.message };
  return { code: "unknown", message: String(value ?? "Unknown core error") };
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

export async function subscribeTerminal(handler: (event: TerminalEvent) => void): Promise<() => void> {
  if (TAURI) {
    return listen<TerminalEvent>("lumina://terminal", (event) => handler(event.payload));
  }
  browserTerminalListeners.add(handler);
  return () => browserTerminalListeners.delete(handler);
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
    return {
      layout: { ...DEFAULT_LAYOUT, ...(parsed.layout ?? {}) },
      brightness,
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
let browserRunId = 1;

async function browserFallbackRequest(request: CoreRequest): Promise<CoreResponse> {
  switch (request.method) {
    case "settingsGet":
      return { kind: "settings", data: readStoredSettings() };
    case "settingsSet":
      writeStoredSettings(request.params.settings);
      return { kind: "settings", data: request.params.settings };
    case "documentNew":
      return {
        kind: "document",
        data: {
          docId: 1,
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
    default:
      throw {
        code: "previewUnavailable",
        message: "This action needs the native desktop runtime.",
      } satisfies CoreError;
  }
}
