import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type {
  AgentConfig,
  AgentModel,
  AgentProviderProfile,
  AgentRuntimeDetection,
  AppSettings,
  AppearanceSettings,
  EditorSettings,
  GeneralSettings,
  ModelSettings,
  PluginBootstrap,
  PluginSummary,
  ShortcutSettings,
  TerminalSettings,
} from "../core/types";
import { coreRequest, pickFile, pickFolder, windowControl } from "../core/client";
import type { AppMode } from "../types";
import { tr, useUiLocale } from "../i18n";
import { startWindowDrag, toggleMaximizeFromTitlebar } from "../windowDrag";
import { ProviderIcon, SettingsSectionIcon } from "./Icons";
import {
  AGENT_PROVIDER_DEFINITIONS,
  agentProviderDefinition,
  agentProviderUsesCodex,
  defaultAgentProviderProfiles,
  effortOptionsForProvider,
  getAgentProviderProfile,
  permissionOptionsForProvider,
  updateAgentProviderProfile,
} from "../agentProviders";

export type SettingsPageId =
  | "general"
  | "appearance"
  | "editor"
  | "terminal"
  | "agents"
  | "plugins"
  | "shortcuts"
  | "advanced";

type Patch<T> = Partial<T>;
export interface SettingsViewProps {
  settings: AppSettings;
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  agentProvider: string;
  agentProviderLabel: string;
  onAgentProviderChange: (provider: string) => void;
  workspaceName: string;
  workspaceRoot: string | null;
  models: AgentModel[];
  onChange: (next: AppSettings) => void;
  onReset: () => void;
  onResetLayout: () => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

interface NavItem {
  id: SettingsPageId;
  label: string;
  icon: string;
  meta?: string;
}

const NAV: Array<{ group: string; items: NavItem[] }> = [
  {
    group: "Workspace",
    items: [
      { id: "general", label: "General", icon: "sliders" },
      { id: "appearance", label: "Appearance", icon: "palette" },
      { id: "editor", label: "Editor", icon: "code" },
      { id: "terminal", label: "Terminal", icon: "terminal" },
    ],
  },
  {
    group: "Intelligence",
    items: [
      { id: "agents", label: "Agents", icon: "bot", meta: "6 providers" },
      { id: "plugins", label: "Plugins", icon: "plug", meta: "Default · Custom" },
    ],
  },
  {
    group: "System",
    items: [
      { id: "shortcuts", label: "Shortcuts", icon: "keyboard" },
      { id: "advanced", label: "Advanced", icon: "cogs" },
    ],
  },
];

const PAGE_META: Record<SettingsPageId, { kicker: string; title: string; sub: string }> = {
  general: { kicker: "Workspace", title: "General", sub: "Workspace, language and startup defaults." },
  appearance: { kicker: "Theme & Display", title: "Appearance", sub: "Theme, accent color, density, UI font and brightness." },
  editor: { kicker: "Text & Editing", title: "Editor", sub: "Fonts, line height, ligatures and editing behavior with a live preview." },
  terminal: { kicker: "Shell", title: "Terminal", sub: "Default shell, rendering and console integration." },
  agents: { kicker: "Agent Configuration", title: "Agents", sub: "Configure every agent, defaults and future multi-agent workers." },
  plugins: { kicker: "Extensions", title: "Plugins", sub: "Bundled default plugins, developer-installed custom plugins, and reserved official downloads." },
  shortcuts: { kicker: "Keyboard", title: "Shortcuts", sub: "Keymap preset, conflicts and usage reference." },
  advanced: { kicker: "System", title: "Advanced", sub: "Diagnostics, network, cache and reset controls." },
};

const MODE_CHOICES: Array<{ id: AppMode; label: string; hint: string }> = [
  { id: "code", label: "Code", hint: "Editor, files and code detail" },
  { id: "agent", label: "Agent", hint: "Project chats and agent stream" },
  { id: "orchestrate", label: "Orchestrate", hint: "Fleet lead and workers" },
];

const DISPLAY_THEMES = [
  { id: "charcoal", name: "Orca Charcoal", swatch: "#f0a43a" },
  { id: "graphite", name: "Graphite Blue", swatch: "#78a8f5" },
  { id: "sandstone", name: "Sandstone", swatch: "#e8a85e" },
  { id: "carbon", name: "Carbon Mono", swatch: "#d8d8d8" },
];

const ACCENTS = [
  { id: "orange", name: "Lumina Orange", desc: "Default Orca accent", color: "#f0a43a" },
  { id: "blue", name: "Signal Blue", desc: "Cool, technical contrast", color: "#78a8f5" },
  { id: "mint", name: "Terminal Mint", desc: "Calm success-led accent", color: "#56c994" },
  { id: "violet", name: "Electric Violet", desc: "High-energy, creative", color: "#b6a0f0" },
];

const FONT_MONO = [
  "Fira Code",
  "JetBrains Mono",
  "Cascadia Code",
  "Cascadia Mono",
  "IBM Plex Mono",
  "Source Code Pro",
  "Roboto Mono",
  "Inconsolata",
  "Space Mono",
  "DM Mono",
  "SF Mono",
  "Menlo",
  "Monaco",
  "Consolas",
  "Courier New",
  "Ubuntu Mono",
];

const FONT_UI = [
  "Inter",
  "IBM Plex Sans",
  "Segoe UI Variable",
  "Segoe UI",
  "SF Pro Text",
  "Helvetica Neue",
  "PingFang SC",
  "Microsoft YaHei",
  "Microsoft YaHei UI",
  "Helvetica",
  "Arial",
  "San Francisco",
  "Apple SD Gothic Neo",
];

const AGENT_BLUEPRINTS: Array<Pick<AgentConfig, "id" | "name" | "role" | "model" | "reasoningEffort" | "instructions">> = [
  { id: "scout", name: "Scout", role: "Bug triage & investigation", model: "auto", reasoningEffort: "high", instructions: "Investigate issues carefully, cite files and lines, and summarize root causes." },
  { id: "ci", name: "CI Watch", role: "Test & pipeline monitor", model: "auto", reasoningEffort: "medium", instructions: "Watch builds and tests, report failures with the smallest reproducible cause." },
  { id: "review", name: "Review buddy", role: "Pull request reviewer", model: "auto", reasoningEffort: "high", instructions: "Review changes for correctness, regressions, security and maintainability." },
  { id: "release", name: "Release notes", role: "Changelog writer", model: "auto", reasoningEffort: "medium", instructions: "Write concise release notes grouped by features, fixes and breaking changes." },
  { id: "standup", name: "Standup", role: "Daily summary", model: "auto", reasoningEffort: "low", instructions: "Summarize completed work, open risks and the next useful action." },
  { id: "docs", name: "Docs helper", role: "Documentation & examples", model: "auto", reasoningEffort: "medium", instructions: "Write accurate docs with small runnable examples that match the codebase." },
];

const SHORTCUTS: Array<[string, string, string[]]> = [
  ["Command palette", "Global", ["Ctrl", "Shift", "P"]],
  ["Search files", "Global", ["Ctrl", "P"]],
  ["Search settings", "Settings", ["Ctrl", "K"]],
  ["Switch to Code", "Mode", ["Ctrl", "1"]],
  ["Switch to Agents", "Mode", ["Ctrl", "2"]],
  ["Switch to Fleet", "Mode", ["Ctrl", "3"]],
  ["Toggle Code Console", "Code", ["Ctrl", "J"]],
  ["New agent thread", "Agents", ["Ctrl", "N"]],
  ["Open Settings", "Global", ["Ctrl", ","]],
  ["Close Settings", "Settings", ["Esc"]],
];

function defaultAgents(): AgentConfig[] {
  return AGENT_BLUEPRINTS.map((blueprint) => ({
    ...blueprint,
    enabled: true,
    fallbackModel: "automatic",
    toolAccess: "askBeforeChanges",
    contextWindow: "workspaceOpenFiles",
    memory: true,
    streamResponses: true,
    isolation: "gitWorktree",
    approvalPolicy: "alwaysAsk",
    budget: "noLimit",
  }));
}

function normalizeAgents(settings: AppSettings): AgentConfig[] {
  const existing = new Map(settings.agent.agents.map((agent) => [agent.id, agent]));
  return AGENT_BLUEPRINTS.map((blueprint) => ({
    ...blueprint,
    enabled: true,
    fallbackModel: "automatic",
    toolAccess: "askBeforeChanges",
    contextWindow: "workspaceOpenFiles",
    memory: true,
    streamResponses: true,
    isolation: "gitWorktree",
    approvalPolicy: "alwaysAsk",
    budget: "noLimit",
    ...existing.get(blueprint.id),
  })).concat(
    settings.agent.agents.filter(
      (agent) => !AGENT_BLUEPRINTS.some((blueprint) => blueprint.id === agent.id),
    ),
  );
}

function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value.trim());
}

function readableContrast(hex: string): string {
  if (!isHexColor(hex)) return "#1b1408";
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.52 ? "#1b1408" : "#f4f4f4";
}

function cloneSettings(value: AppSettings): AppSettings {
  return JSON.parse(JSON.stringify(value)) as AppSettings;
}

/* ---------------------------------------------------------- primitive controls */

function Switch({
  checked,
  label,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="switch"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" />
    </button>
  );
}

function Select<T extends string>({
  value,
  options,
  label,
  onChange,
  numeric = false,
  labels,
  disabled = false,
}: {
  value: T | number;
  options: readonly (T | number)[];
  label: string;
  onChange: (value: T | number) => void;
  numeric?: boolean;
  labels?: Record<string, string>;
  disabled?: boolean;
}) {
  const locale = useUiLocale();
  return (
    <label className="select-wrap">
      <select
        aria-label={label}
        value={String(value)}
        disabled={disabled}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(numeric ? Number(raw) : (raw as T));
        }}
      >
        {options.map((option) => (
          <option key={String(option)} value={String(option)}>
            {tr(locale, labels?.[String(option)] ?? String(option))}
          </option>
        ))}
      </select>
      <span className="select-caret" aria-hidden="true">
        ▾
      </span>
    </label>
  );
}

function Segmented<T extends string>({
  value,
  options,
  label,
  onChange,
}: {
  value: T;
  options: readonly T[];
  label: string;
  onChange: (value: T) => void;
}) {
  const locale = useUiLocale();
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className={option === value ? "is-active" : ""}
          aria-pressed={option === value}
          onClick={() => onChange(option)}
        >
          {tr(locale, option)}
        </button>
      ))}
    </div>
  );
}

function Stepper({
  value,
  label,
  min,
  max,
  step = 1,
  suffix = "",
  onChange,
}: {
  value: number;
  label: string;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  const clamped = (next: number) => Math.min(max, Math.max(min, Math.round(next / step) * step));
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`Decrease ${label}`} onClick={() => onChange(clamped(value - step))}>
        −
      </button>
      <span className="stepper-value">
        {value}
        {suffix}
      </span>
      <button type="button" aria-label={`Increase ${label}`} onClick={() => onChange(clamped(value + step))}>
        +
      </button>
    </div>
  );
}

function TextInput({
  value,
  label,
  mono = false,
  placeholder,
  onChange,
}: {
  value: string;
  label: string;
  mono?: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      className={`text-input ${mono ? "mono" : ""}`}
      type="text"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function SettingRow({
  title,
  desc,
  control,
}: {
  title: string;
  desc: string;
  control: ReactNode;
}) {
  const locale = useUiLocale();
  return (
    <div className="setting-row">
      <div className="setting-copy">
        <div className="setting-title">{tr(locale, title)}</div>
        <div className="setting-desc">{tr(locale, desc)}</div>
      </div>
      <div className="setting-control">{control}</div>
    </div>
  );
}

function Card({
  title,
  sub,
  icon,
  meta,
  children,
  flush = false,
  note,
}: {
  title: string;
  sub: string;
  icon: string;
  meta?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  note?: string;
}) {
  const locale = useUiLocale();
  return (
    <section className="card">
      <header className="card-head">
        <div className="card-title-wrap">
          <span className="card-icon" aria-hidden="true">
            <SettingsSectionIcon name={icon} size={15} />
          </span>
          <div>
            <h2 className="card-title">{tr(locale, title)}</h2>
            <p className="card-sub">{tr(locale, sub)}</p>
          </div>
        </div>
        {meta && <span className="card-meta">{meta}</span>}
      </header>
      <div className={`card-body ${flush ? "flush" : ""}`}>{children}</div>
      {note && (
        <div className="card-note">
          <span aria-hidden="true">ⓘ</span>
          <span>{tr(locale, note)}</span>
        </div>
      )}
    </section>
  );
}

function Hero({ page }: { page: SettingsPageId }) {
  const locale = useUiLocale();
  const meta = PAGE_META[page];
  return (
    <div className="page-hero">
      <div>
        <div className="hero-kicker">{tr(locale, meta.kicker)}</div>
        <h1 className="page-title">{tr(locale, meta.title)}</h1>
        <p className="page-desc">{tr(locale, meta.sub)}</p>
      </div>
      <div className="hero-aside">
        <span className="hero-chip">
          <span className="hero-chip-dot" />
          {tr(locale, "Synced to Rust core")}
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- previews */

function EditorPreview({ editor }: { editor: EditorSettings }) {
  const lines = [
    "export async function login(req: Request, res: Response) {",
    "  const parsed = loginSchema.safeParse(req.body);",
    "  if (!parsed.success) {",
    "    return res.status(400).json({ error: 'Invalid credentials' });",
    "  }",
    "  const user = await users.findByEmail(parsed.data.email);",
    "  if (!user || !(await verifyPassword(parsed.data.password, user.hash))) {",
    "    return res.status(401).json({ error: 'Unauthorized' });",
    "  }",
    "  const session = await createSession(user.id);",
    "  res.cookie('session', session.token, { httpOnly: true });",
    "  return res.status(200).json({ user: sanitize(user) });",
    "}",
  ];
  return (
    <div className="editor-preview">
      <div className="ep-tabs">
        <span className="ep-tab is-active">TS auth.controller.ts</span>
        <span className="ep-tab">TS session.ts</span>
      </div>
      <div className="ep-body">
        <div className="ep-gutter">
          {lines.map((_, index) => (
            <span className="gln" key={index}>
              {index + 28}
            </span>
          ))}
        </div>
        <div
          className="ep-code"
          style={{
            fontFamily: `"${editor.fontFamily}", var(--font-mono)`,
            fontSize: `${editor.fontSize}px`,
            lineHeight: `${Math.max(1, editor.lineHeight)}`,
            fontVariantLigatures: editor.ligatures ? "normal" : "none",
            whiteSpace: editor.wordWrap ? "pre-wrap" : "pre",
          }}
        >
          {lines.map((line, index) => (
            <span className={`ln ${index === 12 ? "active-line" : ""}`} key={line}>
              {line}
            </span>
          ))}
        </div>
      </div>
      <div className="ep-status">
        <span>
          Ln 41, Col 24 · Spaces: {editor.tabSize} · TypeScript · UTF-8
        </span>
        <span className="ok">✓ 12 / 12 tests</span>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------- pages */

function PageGeneral({
  general,
  settings,
  workspaceName,
  workspaceRoot,
  patch,
  mode,
  onModeChange,
}: {
  general: GeneralSettings;
  settings: AppSettings;
  workspaceName: string;
  workspaceRoot: string | null;
  patch: (section: "general", value: Patch<GeneralSettings>) => void;
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
}) {
  const locale = useUiLocale();
  return (
    <>
      <Hero page="general" />
      <Card
        title="Workspace mode"
        sub="Choose the active LUMINA workspace. Mode switching lives in Settings instead of the sidebar."
        icon="layout"
      >
        <div className="mode-choice-grid" role="group" aria-label="Workspace mode">
          {MODE_CHOICES.map((choice) => (
            <button
              key={choice.id}
              type="button"
              data-mode-choice={choice.id}
              className={`mode-choice ${mode === choice.id ? "is-active" : ""}`}
              aria-pressed={mode === choice.id}
              onClick={() => onModeChange(choice.id)}
            >
              <span className="mode-choice-copy">
                <strong>{tr(locale, choice.label)}</strong>
                <span>{tr(locale, choice.hint)}</span>
              </span>
              <span className="mode-choice-check">✓</span>
            </button>
          ))}
        </div>
      </Card>

      <div className="settings-section-gap" />
      <div className="grid-2 wide-left">
        <Card title="Workspace & startup" sub="Defaults used when LUMINA launches on this computer." icon="sliders">
          <SettingRow
            title="Display language"
            desc="Used across the editor, menus and agent responses."
            control={
              <Select
                value={general.language}
                label="Display language"
                options={["English", "简体中文"]}
                labels={{ English: "English", "简体中文": "简体中文" }}
                onChange={(value) => patch("general", { language: String(value) })}
              />
            }
          />
          <SettingRow
            title="On launch"
            desc="Choose what opens first after sign-in."
            control={
              <Select
                value={general.startup}
                label="On launch"
                options={["restoreLastWorkspace", "openHome", "continueLastAgentThread"]}
                labels={{
                  restoreLastWorkspace: "Restore last workspace",
                  openHome: "Open Code home",
                  continueLastAgentThread: "Continue last agent chat",
                }}
                onChange={(value) => patch("general", { startup: String(value) })}
              />
            }
          />
        </Card>
        <div className="stack">
          <Card title="Workspace" sub="Current workspace and persisted layout." icon="folder">
            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-key">Workspace</span>
                <span className="kv-val">{workspaceName}</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Root</span>
                <span className="kv-val" title={workspaceRoot ?? ""}>{workspaceRoot ?? "Preview workspace"}</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Settings source</span>
                <span className="kv-val">Rust core · AppSettings</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Sidebar width</span>
                <span className="kv-val">{Math.round(settings.layout.leftWidth)} px</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Detail width</span>
                <span className="kv-val">{Math.round(settings.layout.rightWidth)} px</span>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function PageAppearance({
  appearance,
  brightness,
  patch,
  onBrightness,
}: {
  appearance: AppearanceSettings;
  brightness: number;
  patch: (section: "appearance", value: Patch<AppearanceSettings>) => void;
  onBrightness: (value: number) => void;
}) {
  const locale = useUiLocale();
  return (
    <>
      <Hero page="appearance" />
      <div className="appearance-hero">
        <div className="large-preview">
          <div className="lp-window" aria-hidden="true" data-theme={appearance.theme}>
            <div className="lp-panel">
              <div className="lp-head" />
              <div className="lp-row" />
              <div className="lp-row short" />
              <div className="lp-row accent" />
              <div className="lp-row" />
            </div>
            <div className="lp-panel center">
              <div className="lp-head" />
              <div className="lp-code">
                <div className="cl a" />
                <div className="cl c" />
                <div className="cl b" />
                <div className="cl c" />
                <div className="cl a" />
                <div className="cl b" />
              </div>
            </div>
            <div className="lp-panel">
              <div className="lp-head" />
              <div className="lp-row" />
              <div className="lp-row accent" />
              <div className="lp-row short" />
              <div className="lp-row" />
            </div>
          </div>
          <div className="lp-caption">
            <div>
              <strong>{tr(locale, "Live shell preview")}</strong>
              <span>{tr(locale, "Theme, accent and brightness apply instantly to every mode.")}</span>
            </div>
            <span className="tag accent">{tr(locale, "Active")}</span>
          </div>
        </div>
        <div className="accent-cards">
          {ACCENTS.map((accent) => (
            <button
              key={accent.id}
              type="button"
              className={`accent-card ${appearance.accent === accent.id ? "is-active" : ""}`}
              onClick={() => patch("appearance", { accent: accent.id })}
            >
              <span className="accent-preview">
                <span style={{ background: accent.color }} />
              </span>
              <span className="accent-copy">
                <span className="accent-name">{tr(locale, accent.name)}</span>
                <span className="accent-desc">{tr(locale, accent.desc)}</span>
              </span>
              <span className="accent-check">✓</span>
            </button>
          ))}
        </div>
      </div>

      <Card title="Theme" sub="Choose a base color system for every surface in the IDE." icon="palette" flush>
        <div className="theme-grid" role="radiogroup" aria-label={tr(locale, "Theme")}>
          {DISPLAY_THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={appearance.theme === theme.id}
              className={`theme-tile ${appearance.theme === theme.id ? "is-active" : ""}`}
              data-theme={theme.id}
              onClick={() => patch("appearance", { theme: theme.id })}
            >
              <span className="theme-preview">
                <span className="tp-side">
                  <span className="tp-bar short" />
                  <span className="tp-bar mid" />
                  <span className="tp-bar" />
                </span>
                <span className="tp-main">
                  <span className="tp-bar accent" style={{ background: theme.swatch }} />
                  <span className="tp-line w80" />
                  <span className="tp-line w60 c-blue" />
                  <span className="tp-line w72 c-orange" />
                  <span className="tp-line w80" />
                </span>
              </span>
              <span className="theme-tile-label">
                <span className="theme-name">{tr(locale, theme.name)}</span>
                <span className="theme-check">✓</span>
              </span>
            </button>
          ))}
        </div>
      </Card>

      <div className="grid-2" style={{ marginTop: 16 }}>
        <Card title="Brightness" sub="The same control as the sun button in the LUMINA sidebar footer." icon="spark" meta="80–120%">
          <SettingRow
            title="Interface brightness"
            desc="Applies to the full shell and is persisted via AppSettings.brightness."
            control={
              <div className="slider-wrap">
                <input
                  type="range"
                  data-slider="settings-brightness"
                  aria-label={tr(locale, "Interface brightness")}
                  min={80}
                  max={120}
                  step={1}
                  value={Math.round(brightness * 100)}
                  style={{ ["--fill" as string]: `${Math.max(0, Math.min(100, ((brightness * 100 - 80) / 40) * 100))}%` }}
                  onChange={(event) => onBrightness(Number(event.target.value) / 100)}
                />
                <span className="slider-value">{Math.round(brightness * 100)}%</span>
              </div>
            }
          />
        </Card>
        <Card title="Typography & scaling" sub="Scale interface text and icons while keeping the 1600×960 shell stable." icon="sliders">
          <SettingRow
            title="UI density"
            desc="Compact matches the approved Orca shell."
            control={
              <Segmented
                value={appearance.density}
                label="UI density"
                options={["compact", "comfortable"]}
                onChange={(value) => patch("appearance", { density: value })}
              />
            }
          />
          <SettingRow
            title="Interface font"
            desc="Bundled free fonts plus Windows and macOS system fonts."
            control={
              <Select
                value={appearance.uiFont}
                label="Interface font"
                options={FONT_UI}
                onChange={(value) => patch("appearance", { uiFont: String(value) })}
              />
            }
          />
          <SettingRow
            title="IDE font size"
            desc="Scales all IDE text and icons proportionally across every panel and setting."
            control={
              <Stepper
                value={Math.round(appearance.uiFontSize)}
                label="IDE font size"
                min={11}
                max={18}
                suffix=" px"
                onChange={(value) => patch("appearance", { uiFontSize: value })}
              />
            }
          />
          <SettingRow
            title="UI scale"
            desc="Extra multiplier for IDE text and icons on dense displays."
            control={
              <Stepper
                value={Math.round(appearance.uiScale)}
                label="UI scale"
                min={85}
                max={125}
                step={5}
                suffix="%"
                onChange={(value) => patch("appearance", { uiScale: value })}
              />
            }
          />
          <SettingRow
            title="Reduce motion"
            desc="Disable non-essential panel transitions."
            control={
              <Switch
                checked={appearance.reducedMotion}
                label="Reduce motion"
                onChange={(checked) => patch("appearance", { reducedMotion: checked })}
              />
            }
          />
        </Card>
      </div>
    </>
  );
}

function PageEditor({
  editor,
  appearance,
  patch,
  patchAppearance,
  onResetEditor,
}: {
  editor: EditorSettings;
  appearance: AppearanceSettings;
  patch: (section: "editor", value: Patch<EditorSettings>) => void;
  patchAppearance: (section: "appearance", value: Patch<AppearanceSettings>) => void;
  onResetEditor: () => void;
}) {
  const locale = useUiLocale();
  return (
    <>
      <Hero page="editor" />
      <div className="grid-2 wide-left">
        <div className="stack">
          <Card
            title="Editor preview"
            sub="Changes to type and spacing are reflected here immediately."
            icon="sliders"
            meta={
              <button type="button" className="btn sm" onClick={onResetEditor}>
                {tr(locale, "Reset editor defaults")}
              </button>
            }
          >
            <div style={{ padding: "0 17px 14px" }}>
              <EditorPreview editor={editor} />
            </div>
          </Card>
          <Card title="Behavior" sub="How files are saved and how the editor assists while typing." icon="sliders">
            <SettingRow
              title="Word wrap"
              desc="Wrap long lines instead of horizontal scrolling."
              control={<Switch checked={editor.wordWrap} label="Word wrap" onChange={(v) => patch("editor", { wordWrap: v })} />}
            />
            <SettingRow
              title="Minimap"
              desc="Show a compact overview of the file on the right edge."
              control={<Switch checked={editor.minimap} label="Minimap" onChange={(v) => patch("editor", { minimap: v })} />}
            />
            <SettingRow
              title="Breadcrumbs"
              desc="Show the current symbol path above the file."
              control={<Switch checked={editor.breadcrumbs} label="Breadcrumbs" onChange={(v) => patch("editor", { breadcrumbs: v })} />}
            />
            <SettingRow
              title="Font smoothing"
              desc="Use subpixel antialiasing on supported displays."
              control={<Switch checked={editor.fontSmoothing} label="Font smoothing" onChange={(v) => patch("editor", { fontSmoothing: v })} />}
            />
          </Card>
        </div>
        <div className="stack">
          <Card title="Font" sub="Typeface and sizing for code and the whole IDE interface." icon="type">
            <SettingRow
              title="Editor font"
              desc="Bundled free fonts (Fira Code, JetBrains Mono, IBM Plex…) and system mono fonts."
              control={
                <Select
                  value={editor.fontFamily}
                  label="Editor font"
                  options={FONT_MONO}
                  onChange={(value) => patch("editor", { fontFamily: String(value) })}
                />
              }
            />
            <SettingRow
              title="Code font size"
              desc="Resize code, line numbers and Markdown only."
              control={
                <Stepper
                  value={Math.round(editor.fontSize)}
                  label="Editor font size"
                  min={9}
                  max={30}
                  suffix=" px"
                  onChange={(value) => patch("editor", { fontSize: value })}
                />
              }
            />
            <SettingRow
              title="IDE text size"
              desc="Scales the entire IDE interface, including icons, without changing code."
              control={
                <Stepper
                  value={Math.round(appearance.uiFontSize)}
                  label="IDE text size"
                  min={11}
                  max={18}
                  suffix=" px"
                  onChange={(value) => patchAppearance("appearance", { uiFontSize: value })}
                />
              }
            />
            <SettingRow
              title="Line height"
              desc="Vertical rhythm of code lines."
              control={
                <Stepper
                  value={Math.round(editor.lineHeight * 10)}
                  label="Line height"
                  min={10}
                  max={24}
                  step={1}
                  onChange={(value) => patch("editor", { lineHeight: value / 10 })}
                />
              }
            />
            <SettingRow
              title="Indentation"
              desc="Spaces inserted for each tab."
              control={
                <Select
                  value={editor.tabSize}
                  label="Indentation"
                  numeric
                  options={[2, 4, 8]}
                  onChange={(value) => patch("editor", { tabSize: Number(value) })}
                />
              }
            />
            <SettingRow
              title="Ligatures"
              desc="Use programming ligatures such as => and !=."
              control={<Switch checked={editor.ligatures} label="Ligatures" onChange={(v) => patch("editor", { ligatures: v })} />}
            />
          </Card>
          <Card title="Files" sub="Saving defaults used by the real CodeMirror editor." icon="save">
            <SettingRow
              title="Auto save"
              desc="Save changed files in the background."
              control={
                <Select
                  value={editor.autoSave}
                  label="Auto save"
                  options={["afterDelay", "onFocusChange", "off"]}
                  labels={{
                    afterDelay: "After a delay",
                    onFocusChange: "On focus change",
                    off: "Off",
                  }}
                  onChange={(value) => patch("editor", { autoSave: String(value) })}
                />
              }
            />
            <SettingRow
              title="Trim trailing whitespace on save"
              desc="Remove trailing spaces and tabs before writing a file."
              control={<Switch checked={editor.trimWhitespace} label="Trim trailing whitespace on save" onChange={(v) => patch("editor", { trimWhitespace: v })} />}
            />
          </Card>
        </div>
      </div>
    </>
  );
}

function PageTerminal({
  terminal,
  patch,
}: {
  terminal: TerminalSettings;
  patch: (section: "terminal", value: Patch<TerminalSettings>) => void;
}) {
  return (
    <>
      <Hero page="terminal" />
      <div className="grid-2">
        <Card title="Shell" sub="How integrated terminals are started for new workspaces." icon="terminal">
          <SettingRow
            title="Default shell"
            desc="Auto detect chooses the best shell for this platform."
            control={
              <Select
                value={terminal.shell}
                label="Default shell"
                options={["auto", "pwsh", "powershell", "zsh", "bash", "cmd"]}
                onChange={(value) => patch("terminal", { shell: String(value) })}
              />
            }
          />
          <SettingRow
            title="Start directory"
            desc="Where new terminals open relative to the project."
            control={
              <Select
                value={terminal.startDirectory}
                label="Start directory"
                options={["workspaceRoot", "currentFileFolder", "home"]}
                labels={{
                  workspaceRoot: "Workspace root",
                  currentFileFolder: "Current file folder",
                  home: "Home directory",
                }}
                onChange={(value) => patch("terminal", { startDirectory: String(value) })}
              />
            }
          />
        </Card>
        <Card title="Rendering" sub="Text size, cursor and scrollback behavior." icon="sliders">
          <SettingRow
            title="Terminal font"
            desc="Monospace face used by the terminal and console."
            control={
              <Select
                value={terminal.fontFamily}
                label="Terminal font"
                options={FONT_MONO}
                onChange={(value) => patch("terminal", { fontFamily: String(value) })}
              />
            }
          />
          <SettingRow
            title="Font size"
            desc="Size of terminal and console output."
            control={
              <Stepper
                value={Math.round(terminal.fontSize)}
                label="Terminal font size"
                min={8}
                max={24}
                suffix=" px"
                onChange={(value) => patch("terminal", { fontSize: value })}
              />
            }
          />
          <SettingRow
            title="Cursor style"
            desc="Shape of the terminal cursor."
            control={
              <Segmented
                value={terminal.cursorStyle}
                label="Cursor style"
                options={["bar", "block", "underline"]}
                onChange={(value) => patch("terminal", { cursorStyle: value })}
              />
            }
          />
          <SettingRow
            title="Blinking cursor"
            desc="Blink when the terminal has focus."
            control={<Switch checked={terminal.cursorBlink} label="Blinking cursor" onChange={(v) => patch("terminal", { cursorBlink: v })} />}
          />
          <SettingRow
            title="Scrollback"
            desc="Lines kept in memory for each terminal session."
            control={
              <Select
                value={terminal.scrollback}
                label="Scrollback"
                numeric
                options={[1000, 5000, 10000, 50000]}
                onChange={(value) => patch("terminal", { scrollback: Number(value) })}
              />
            }
          />
        </Card>
      </div>
    </>
  );
}

function PageAgents({
  settings,
  models,
  patchAgentSettings,
  patchModels,
  onSelectAgent,
  selectedAgentId,
  agentProvider,
  agentProviderLabel,
  onAgentProviderChange,
  onToast,
}: {
  settings: AppSettings;
  models: AgentModel[];
  patchAgentSettings: (value: Partial<AppSettings["agent"]>) => void;
  patchModels: (value: Partial<ModelSettings>) => void;
  onSelectAgent: (id: string) => void;
  selectedAgentId: string;
  agentProvider: string;
  agentProviderLabel: string;
  onAgentProviderChange: (provider: string) => void;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const agents = normalizeAgents(settings);
  const active = agents.find((agent) => agent.id === selectedAgentId) ?? agents[0];
  const activeProfile = getAgentProviderProfile(
    settings.agent.providerProfiles,
    agentProvider,
  );
  const [runtimeDetections, setRuntimeDetections] = useState<
    Record<string, AgentRuntimeDetection>
  >({});
  const [detectingProvider, setDetectingProvider] = useState<string | null>(null);
  const detectProvider = useCallback(async (provider: string) => {
    setDetectingProvider(provider);
    try {
      const response = await coreRequest({
        method: "agentDetectRuntime",
        params: { provider },
      });
      if (response.kind === "agentRuntime") {
        setRuntimeDetections((current) => ({
          ...current,
          [provider]: response.data,
        }));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setRuntimeDetections((current) => ({
        ...current,
        [provider]: {
          provider,
          label: agentProviderLabel,
          configuredCommand: "",
          resolvedPath: null,
          available: false,
          version: null,
          source: "missing",
          error: message,
        },
      }));
      onToast(message);
    } finally {
      setDetectingProvider(null);
    }
  }, [onToast]);

  useEffect(() => {
    void detectProvider(agentProvider);
  }, [agentProvider, detectProvider]);
  const activeModelValue = active.model || "auto";
  const modelIds = Array.from(new Set(["auto", ...models.map((model) => model.id), active.model].filter(Boolean)));
  const modelLabels = Object.fromEntries([
    ["auto", "Automatic"],
    ...models.map((model) => [model.id, model.displayName || model.id]),
  ]);
  const updateActive = (value: Partial<AgentConfig>) => {
    const nextAgents = agents.map((agent) => (agent.id === active.id ? { ...agent, ...value } : agent));
    patchAgentSettings({ agents: nextAgents });
  };
  const updateProviderProfile = (
    provider: string,
    patch: Partial<AgentProviderProfile>,
  ) => {
    setRuntimeDetections((current) => {
      if (!(provider in current)) return current;
      const next = { ...current };
      delete next[provider];
      return next;
    });
    patchAgentSettings({
      providerProfiles: updateAgentProviderProfile(
        settings.agent.providerProfiles,
        provider,
        patch,
      ),
    });
  };
  const updateProviderEnabled = (kind: "openai" | "anthropic", enabled: boolean) => {
    if (!enabled) {
      const otherEnabled = kind === "openai" ? settings.models.anthropicEnabled : settings.models.openaiEnabled;
      if (!otherEnabled) return;
    }
    const next = kind === "openai" ? { openaiEnabled: enabled } : { anthropicEnabled: enabled };
    patchModels(next);
    if (!enabled) {
      if (
        kind === "openai" &&
        agentProviderUsesCodex(agentProvider) &&
        settings.models.anthropicEnabled
      ) {
        onAgentProviderChange("claude");
      }
      if (kind === "anthropic" && agentProvider === "claude" && settings.models.openaiEnabled) onAgentProviderChange("codex");
    }
  };
  const addAgent = () => {
    const id = `agent-${Date.now().toString(36)}`;
    const next: AgentConfig = {
      id,
      name: "New agent",
      role: "Custom workspace agent",
      enabled: true,
      model: "auto",
      fallbackModel: "automatic",
      reasoningEffort: "medium",
      toolAccess: "askBeforeChanges",
      contextWindow: "workspaceOpenFiles",
      memory: true,
      streamResponses: true,
      isolation: "gitWorktree",
      approvalPolicy: "alwaysAsk",
      budget: "noLimit",
      instructions: "Describe the role and constraints for this agent.",
    };
    patchAgentSettings({ agents: [...agents, next] });
    onSelectAgent(id);
  };
  const deleteActive = () => {
    if (agents.length <= 1) return;
    const remaining = agents.filter((agent) => agent.id !== active.id);
    const nextDefault = settings.agent.defaultAgent === active.id ? remaining[0].id : settings.agent.defaultAgent;
    patchAgentSettings({ agents: remaining, defaultAgent: nextDefault });
    onSelectAgent(remaining[0].id);
  };
  const updateEnvironment = (
    index: number,
    patch: Partial<AgentProviderProfile["environment"][number]>,
  ) => {
    updateProviderProfile(agentProvider, {
      environment: activeProfile.environment.map((variable, variableIndex) =>
        variableIndex === index ? { ...variable, ...patch } : variable,
      ),
    });
  };
  const setProviderEnabled = (provider: string, enabled: boolean) => {
    updateProviderProfile(provider, { enabled });
    if (!enabled && provider === agentProvider) {
      const fallback = AGENT_PROVIDER_DEFINITIONS.find((definition) => {
        if (definition.id === provider) return false;
        const profile = getAgentProviderProfile(settings.agent.providerProfiles, definition.id);
        const runtimeEnabled =
          definition.runtime === "codex"
            ? settings.models.openaiEnabled
            : definition.runtime === "claude"
              ? settings.models.anthropicEnabled
              : true;
        return runtimeEnabled && profile.enabled !== false;
      });
      onAgentProviderChange(fallback?.id ?? (provider === "claude" ? "codex" : "claude"));
    }
  };
  const activeDetection = runtimeDetections[agentProvider];
  const activeRuntimeSource =
    activeProfile.executable.trim()
      ? "Custom executable"
      : agentProviderDefinition(agentProvider).runtime === "codex"
        ? "Automatic · Codex app-server"
        : agentProviderDefinition(agentProvider).runtime === "claude"
          ? "Automatic · Claude Code CLI"
          : `Automatic · ${agentProviderLabel} native CLI`;

  return (
    <>
      <Hero page="agents" />
      <Card
        title="Agent provider"
        sub="Choose the local agent runtime used by Agent mode and the Code conversation panel."
        icon="bot"
        meta={
          <span className="provider-inline">
            <ProviderIcon provider={agentProvider} label={agentProviderLabel} size={20} />
            <strong>{agentProviderLabel}</strong>
          </span>
        }
      >
        <div className="segmented provider-segmented" role="group" aria-label="Agent provider">
          {AGENT_PROVIDER_DEFINITIONS.map((definition) => {
            const profileEnabled =
              getAgentProviderProfile(settings.agent.providerProfiles, definition.id).enabled !== false;
            const disabled =
              !profileEnabled ||
              (definition.runtime === "codex"
                ? !settings.models.openaiEnabled
                : definition.runtime === "claude"
                  ? !settings.models.anthropicEnabled
                  : false);
            return (
              <button
                type="button"
                key={definition.id}
                className={agentProvider === definition.id ? "is-active" : ""}
                disabled={disabled}
                aria-pressed={agentProvider === definition.id}
                data-agent-provider={definition.id}
                onClick={() => onAgentProviderChange(definition.id)}
              >
                <ProviderIcon provider={definition.id} label={definition.label} size={22} />
                <span>{definition.label}</span>
              </button>
            );
          })}
        </div>
      </Card>

      <div className="settings-section-gap" />
      <div className="stat-strip">
        <div className="stat">
          <span className="stat-icon"><ProviderIcon provider={agentProvider} size={22} /></span>
          <div>
            <div className="stat-value">{agents.length} agents</div>
            <div className="stat-label">Configured in this workspace</div>
          </div>
        </div>
        <div className="stat">
          <span className="stat-icon mint">✓</span>
          <div>
            <div className="stat-value">{agents.filter((a) => a.enabled).length} enabled</div>
            <div className="stat-label">Available in the Composer</div>
          </div>
        </div>
        <div className="stat">
          <span className="stat-icon blue">⌘</span>
          <div>
            <div className="stat-value">{agentProviderLabel}</div>
            <div className="stat-label">Active local runtime</div>
          </div>
        </div>
      </div>

      <div className="settings-section-gap" />
      <Card
        title="Orca agent setup"
        sub="Configure how the selected provider is discovered and launched. These values drive that provider's real local runtime process."
        icon="terminal"
        meta={
          <div className="agent-setup-meta">
            <span>{activeRuntimeSource}</span>
            <Switch
              checked={activeProfile.enabled !== false}
              label={`${agentProviderLabel} enabled`}
              onChange={(value) => setProviderEnabled(agentProvider, value)}
            />
          </div>
        }
      >
        <div
          className={`agent-runtime-card ${activeDetection?.available ? "is-ready" : activeProfile.enabled === false ? "is-disabled" : "is-missing"}`}
          data-agent-detection={agentProvider}
        >
          <span className="agent-runtime-mark">
            <ProviderIcon provider={agentProvider} size={24} />
          </span>
          <div className="agent-runtime-copy">
            <strong>
              {detectingProvider === agentProvider
                ? "Checking local installation…"
                : activeDetection?.available
                  ? `${activeDetection.label} detected`
                  : activeProfile.enabled === false
                    ? `${agentProviderLabel} disabled`
                    : `${agentProviderLabel} not found`}
            </strong>
            <span title={activeDetection?.resolvedPath ?? activeDetection?.error ?? activeProfile.executable}>
              {activeDetection?.resolvedPath ??
                activeDetection?.error ??
                (activeProfile.enabled === false
                  ? "Enable this Agent to run detection."
                  : "Run detection to inspect the configured command.")}
            </span>
            {activeDetection?.version && <em>{activeDetection.version}</em>}
          </div>
          <button
            type="button"
            className="btn sm"
            data-action="detect-agent-runtime"
            disabled={detectingProvider === agentProvider}
            onClick={() => void detectProvider(agentProvider)}
          >
            {detectingProvider === agentProvider ? "Checking…" : "Detect / test"}
          </button>
        </div>

        <SettingRow
          title="Executable or command"
          desc="Leave empty for automatic PATH discovery. Override it with an absolute CLI path or a command name."
          control={
            <div className="agent-setup-control">
              <TextInput
                mono
                value={activeProfile.executable}
                label={`${agentProviderLabel} executable or command`}
                placeholder={
                  agentProviderDefinition(agentProvider).runtime === "codex"
                    ? "codex / C:\\Tools\\codex.exe"
                    : agentProviderDefinition(agentProvider).runtime === "claude"
                      ? "claude / C:\\Tools\\claude.exe"
                      : agentProvider === "hermes"
                        ? "hermes / C:\\Tools\\hermes.exe"
                        : agentProvider === "workbuddy"
                          ? "workbuddy / codebuddy"
                          : agentProvider === "antigravity"
                            ? "antigravity / agy"
                            : "grok / C:\\Tools\\grok.exe"
                }
                onChange={(value) => updateProviderProfile(agentProvider, { executable: value })}
              />
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  void pickFile().then((path) => {
                    if (path) updateProviderProfile(agentProvider, { executable: path });
                  })
                }
              >
                Browse
              </button>
              {activeProfile.executable.trim() && (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => updateProviderProfile(agentProvider, { executable: "" })}
                >
                  Auto
                </button>
              )}
            </div>
          }
        />
        <SettingRow
          title="Agent config directory"
          desc={
            agentProviderDefinition(agentProvider).runtime === "codex"
              ? "Optional CODEX_HOME for this Agent's configuration and credentials."
              : agentProviderDefinition(agentProvider).runtime === "claude"
                ? "Optional CLAUDE_CONFIG_DIR for this Agent's Claude configuration and credentials."
                : `Optional provider home: ${agentProvider === "hermes" ? "HERMES_HOME" : agentProvider === "workbuddy" ? "CODEBUDDY_HOME" : agentProvider === "antigravity" ? "ANTIGRAVITY_HOME" : "GROK_HOME"}.`
          }
          control={
            <div className="agent-setup-control">
              <TextInput
                mono
                value={activeProfile.configDir}
                label={`${agentProviderLabel} config directory`}
                placeholder={
                  agentProviderDefinition(agentProvider).runtime === "codex"
                    ? "~/.codex"
                    : agentProviderDefinition(agentProvider).runtime === "claude"
                      ? "~/.claude"
                      : "~/.config/provider"
                }
                onChange={(value) => updateProviderProfile(agentProvider, { configDir: value })}
              />
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  void pickFolder().then((path) => {
                    if (path) updateProviderProfile(agentProvider, { configDir: path });
                  })
                }
              >
                Browse
              </button>
            </div>
          }
        />
        <SettingRow
          title="Default model"
          desc="Use an Agent-specific model for new chats. Leave empty to use the local runtime default."
          control={
            <TextInput
              mono
              value={activeProfile.defaultModel}
              label={`${agentProviderLabel} default model`}
              placeholder="Runtime default"
              onChange={(value) => updateProviderProfile(agentProvider, { defaultModel: value })}
            />
          }
        />
        <div className="agent-setup-editor-row">
          <div>
            <strong>Extra launch arguments</strong>
            <span>
              One argument per line. Use {"{prompt}"}, {"{model}"}, {"{effort}"} and {"{permission}"} placeholders to customize the native CLI invocation; without {"{prompt}"}, LUMINA appends <code>-p &lt;prompt&gt;</code>.
            </span>
          </div>
          <textarea
            className="orch-textarea agent-setup-textarea"
            aria-label={`${agentProviderLabel} extra launch arguments`}
            value={activeProfile.arguments.join("\n")}
            placeholder={"--profile\nenterprise"}
            rows={3}
            onChange={(event) =>
              updateProviderProfile(agentProvider, {
                arguments: event.target.value.split(/\r?\n/),
              })
            }
          />
        </div>
        <div className="agent-environment-section">
          <div className="agent-environment-head">
            <div>
              <strong>Environment variables</strong>
              <span>Applied only to this Agent's runtime process. Child tools inherit these values.</span>
            </div>
            <button
              type="button"
              className="btn sm"
              data-action="add-agent-environment"
              onClick={() =>
                updateProviderProfile(agentProvider, {
                  environment: [...activeProfile.environment, { key: "NEW_VAR", value: "" }],
                })
              }
            >
              + Add variable
            </button>
          </div>
          {activeProfile.environment.length === 0 ? (
            <div className="detail-empty-card">
              No overrides. The Agent inherits LUMINA's environment and the selected config directory.
            </div>
          ) : (
            <div className="agent-environment-list">
              {activeProfile.environment.map((variable, index) => (
                <div className="agent-environment-row" key={index}>
                  <TextInput
                    mono
                    value={variable.key}
                    label={`${agentProviderLabel} environment key ${index + 1}`}
                    placeholder="API_KEY"
                    onChange={(value) => updateEnvironment(index, { key: value })}
                  />
                  <TextInput
                    mono
                    value={variable.value}
                    label={`${agentProviderLabel} environment value ${index + 1}`}
                    placeholder="value"
                    onChange={(value) => updateEnvironment(index, { value })}
                  />
                  <button
                    type="button"
                    className="btn sm is-danger"
                    aria-label={`Remove environment variable ${index + 1}`}
                    onClick={() =>
                      updateProviderProfile(agentProvider, {
                        environment: activeProfile.environment.filter(
                          (_, variableIndex) => variableIndex !== index,
                        ),
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="agent-setup-actions">
          <button
            type="button"
            className="btn sm"
            onClick={() =>
              updateProviderProfile(agentProvider, {
                executable: "",
                arguments: [],
                environment: [],
                configDir: "",
                defaultModel: "",
              })
            }
          >
            Reset launch settings
          </button>
          <span>
            Changes are saved automatically. Detection uses the saved profile.
          </span>
        </div>
      </Card>

      <div className="grid-2 wide-left">
        <div className="stack">
          <Card
            title="Agent roster"
            sub="Select an agent to edit its configuration. Each entry is stored in AppSettings.agent.agents."
            icon="bot"
            meta={
              <button type="button" className="btn sm" data-action="new-agent" onClick={addAgent}>
                + New agent
              </button>
            }
            flush
          >
            <div className="roster">
              {agents.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  className={`roster-row ${agent.id === active.id ? "is-active" : ""}`}
                  style={{ width: "100%", textAlign: "left" }}
                  onClick={() => onSelectAgent(agent.id)}
                >
                  <span className={`bot-avatar ${agent.id}`}>{agent.name.slice(0, 1).toUpperCase()}</span>
                  <span className="roster-main">
                    <span className="roster-name-line">
                      <span className="roster-name">{agent.name}</span>
                      {agent.id === active.id && <span className="tag accent">{tr(locale, "Editing")}</span>}
                      {!agent.enabled && <span className="tag">{tr(locale, "Disabled")}</span>}
                    </span>
                    <span className="roster-desc">{agent.role}</span>
                  </span>
                  <span className="roster-model">{agent.model || "auto"}</span>
                </button>
              ))}
            </div>
          </Card>

          <Card title="Provider availability" sub="Enable or disable the local agent runtimes." icon="spark">
            <SettingRow
              title="Codex app-server"
              desc="Powers the Codex provider only. Hermes, WorkBuddy, Antigravity and Grokbuild use their native adapters configured above."
              control={
                <Switch
                  checked={settings.models.openaiEnabled}
                  label="Codex provider"
                  disabled={!settings.models.anthropicEnabled}
                  onChange={(value) => updateProviderEnabled("openai", value)}
                />
              }
            />
            <SettingRow
              title="Claude Code"
              desc="Use the local Claude Code CLI for Agent mode and Code chat."
              control={
                <Switch
                  checked={settings.models.anthropicEnabled}
                  label="Claude Code provider"
                  disabled={!settings.models.openaiEnabled}
                  onChange={(value) => updateProviderEnabled("anthropic", value)}
                />
              }
            />
            <SettingRow
              title="Send context to providers"
              desc="Include the current workspace and file name with agent instructions."
              control={
                <Switch
                  checked={settings.models.sendContext}
                  label="Send context to providers"
                  onChange={(value) => patchModels({ sendContext: value })}
                />
              }
            />
          </Card>

          <Card
            title="Provider strength and permissions"
            sub="Each agent keeps its own reasoning level and approval profile."
            icon="sliders"
          >
            {AGENT_PROVIDER_DEFINITIONS.map((definition) => {
              const profile = getAgentProviderProfile(
                settings.agent.providerProfiles,
                definition.id,
              );
              const efforts = effortOptionsForProvider(definition.id);
              const effortOptions = efforts.length
                ? efforts
                : [{ id: profile.reasoningEffort, label: "Config default" }];
              const permissions = permissionOptionsForProvider(definition.id);
              return (
                <SettingRow
                  key={definition.id}
                  title={`${definition.label} defaults`}
                  desc={
                    definition.runtime === "codex"
                      ? "Codex app-server"
                      : definition.runtime === "claude"
                        ? "Claude Code CLI"
                        : "Native CLI adapter"
                  }
                  control={
                    <div className="provider-default-controls">
                      <Select
                        value={profile.reasoningEffort}
                        label={`${definition.label} reasoning effort`}
                        options={effortOptions.map((effort) => effort.id)}
                        labels={Object.fromEntries(
                          effortOptions.map((effort) => [effort.id, effort.label]),
                        )}
                        disabled={efforts.length === 0}
                        onChange={(value) =>
                          updateProviderProfile(definition.id, {
                            reasoningEffort: String(value),
                          })
                        }
                      />
                      <Select
                        value={profile.permissionMode}
                        label={`${definition.label} permission`}
                        options={permissions.map((permission) => permission.id)}
                        labels={Object.fromEntries(
                          permissions.map((permission) => [permission.id, permission.label]),
                        )}
                        onChange={(value) =>
                          updateProviderProfile(definition.id, {
                            permissionMode: String(value),
                          })
                        }
                      />
                    </div>
                  }
                />
              );
            })}
          </Card>

          <Card title="Agent defaults" sub="Defaults inherited by every agent unless overridden." icon="sliders">
            <SettingRow
              title="Default agent"
              desc="Used when you start a new conversation."
              control={
                <Select
                  value={settings.agent.defaultAgent}
                  label="Default agent"
                  options={agents.map((agent) => agent.id)}
                  labels={Object.fromEntries(agents.map((agent) => [agent.id, agent.name]))}
                  onChange={(value) => patchAgentSettings({ defaultAgent: String(value) })}
                />
              }
            />
            <SettingRow
              title="Auto approve safe actions"
              desc="Allow low-risk tool calls without a confirmation prompt."
              control={
                <Switch
                  checked={settings.agent.autoApprove}
                  label="Auto approve safe actions"
                  onChange={(value) => patchAgentSettings({ autoApprove: value })}
                />
              }
            />
          </Card>
        </div>

        <div className="stack">
          <Card
            title={active.name}
            sub={active.role}
            icon="bot"
            meta={
              <span className="agent-card-meta">
                {active.enabled ? <span className="tag mint">Ready</span> : <span className="tag">Disabled</span>}
                <button
                  type="button"
                  className="btn sm danger"
                  disabled={agents.length <= 1}
                  onClick={deleteActive}
                >
                  Remove
                </button>
              </span>
            }
          >
            <SettingRow
              title="Display name"
              desc="Shown in the Agents sidebar and on messages."
              control={<TextInput value={active.name} label="Agent display name" onChange={(value) => updateActive({ name: value })} />}
            />
            <SettingRow
              title="Role"
              desc="Short description used in menus and reports."
              control={<TextInput value={active.role} label="Agent role" onChange={(value) => updateActive({ role: value })} />}
            />
            <SettingRow
              title="Enabled"
              desc="Allow this agent to be selected for new runs."
              control={<Switch checked={active.enabled} label="Agent enabled" onChange={(value) => updateActive({ enabled: value })} />}
            />
            <SettingRow
              title="Model"
              desc="Primary model for this agent's runs."
              control={
                <Select
                  value={activeModelValue}
                  label="Agent model"
                  options={modelIds}
                  labels={modelLabels}
                  onChange={(value) => updateActive({ model: String(value) })}
                />
              }
            />
            <SettingRow
              title="Reasoning effort"
              desc="Higher effort spends more time on difficult tasks."
              control={
                <Select
                  value={active.reasoningEffort}
                  label="Reasoning effort"
                  options={["low", "medium", "high", "xhigh"]}
                  labels={{ low: "Low", medium: "Medium", high: "High", xhigh: "Extra high" }}
                  onChange={(value) => updateActive({ reasoningEffort: String(value) })}
                />
              }
            />
            <SettingRow
              title="Tool access"
              desc="Controls how much of the workspace this agent may change."
              control={
                <Select
                  value={active.toolAccess}
                  label="Tool access"
                  options={["readOnly", "askBeforeChanges", "workspaceWrite", "fullAccess"]}
                  labels={{
                    readOnly: "Read only",
                    askBeforeChanges: "Ask before changes",
                    workspaceWrite: "Workspace write",
                    fullAccess: "Full access",
                  }}
                  onChange={(value) => updateActive({ toolAccess: String(value) })}
                />
              }
            />
            <SettingRow
              title="Approval policy"
              desc="When the agent may run commands or change files without asking."
              control={
                <Select
                  value={active.approvalPolicy}
                  label="Approval policy"
                  options={["alwaysAsk", "askForRisky", "autoApproveSafe", "neverAsk"]}
                  labels={{
                    alwaysAsk: "Always ask",
                    askForRisky: "Ask for risky actions",
                    autoApproveSafe: "Auto approve safe actions",
                    neverAsk: "Never ask",
                  }}
                  onChange={(value) => updateActive({ approvalPolicy: String(value) })}
                />
              }
            />
          </Card>
          <Card title="Instructions" sub="Prepended to every conversation with this agent." icon="sliders" meta={<span className="tag">AGENT.md</span>} flush>
            <div className="instructions">
              <div className="instructions-label">
                <span>{tr(locale, "System prompt")}</span>
                <span className="tag mint">{tr(locale, "Saved")}</span>
              </div>
              <textarea
                aria-label="Agent instructions"
                spellCheck={false}
                value={active.instructions}
                onChange={(event) => updateActive({ instructions: event.target.value })}
              />
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function PageShortcuts({
  shortcuts,
  patch,
}: {
  shortcuts: ShortcutSettings;
  patch: (section: "shortcuts", value: Patch<ShortcutSettings>) => void;
}) {
  return (
    <>
      <Hero page="shortcuts" />
      <div className="grid-2 wide-left">
        <Card title="Keyboard" sub="Control which shortcut hints are surfaced around the workspace." icon="keyboard">
          <SettingRow
            title="Show keyboard hints"
            desc="Show shortcut badges and keycaps around the workspace."
            control={
              <Switch
                checked={shortcuts.showHints}
                label="Show keyboard hints"
                onChange={(value) => patch("shortcuts", { showHints: value })}
              />
            }
          />
        </Card>
        <Card title="Quick reference" sub="Shortcuts active in the current workspace." icon="keyboard">
          <div className="kv-list">
            <div className="kv-row"><span className="kv-key">Switch mode</span><span className="kv-val">Ctrl 1 · 2 · 3</span></div>
            <div className="kv-row"><span className="kv-key">Open file / folder</span><span className="kv-val">Ctrl O / Ctrl ⇧ O</span></div>
            <div className="kv-row"><span className="kv-key">Save / Save all</span><span className="kv-val">Ctrl S / Ctrl Alt S</span></div>
            <div className="kv-row"><span className="kv-key">Find in file</span><span className="kv-val">Ctrl F</span></div>
            <div className="kv-row"><span className="kv-key">Toggle console</span><span className="kv-val">Ctrl J</span></div>
            <div className="kv-row"><span className="kv-key">New chat / Settings</span><span className="kv-val">Ctrl N / Ctrl ,</span></div>
            <div className="kv-row"><span className="kv-key">Back to workspace</span><span className="kv-val">Esc</span></div>
          </div>
        </Card>
      </div>
    </>
  );
}

function pluginCategory(plugin: PluginSummary): "default" | "custom" | "official" {
  if (plugin.category === "custom" || plugin.category === "official") return plugin.category;
  return plugin.id.startsWith("lumina.") ? "default" : "custom";
}

function PluginRow({
  plugin,
  removable = false,
  onRemove,
}: {
  plugin: PluginSummary;
  removable?: boolean;
  onRemove?: (plugin: PluginSummary) => void;
}) {
  const locale = useUiLocale();
  const status = plugin.error ? "error" : plugin.activated ? "active" : "installed";
  const statusLabel =
    status === "error"
      ? tr(locale, "Error")
      : status === "active"
        ? tr(locale, "Active")
        : tr(locale, "Installed");
  return (
    <article className="plugin-row" data-plugin-id={plugin.id}>
      <span className="plugin-row-mark" aria-hidden="true">
        <SettingsSectionIcon name="plug" size={16} />
      </span>
      <div className="plugin-row-copy">
        <div className="plugin-row-title">
          <strong>{plugin.name}</strong>
          <span className="plugin-version">v{plugin.version}</span>
          <span className={`plugin-status is-${status}`}>{statusLabel}</span>
        </div>
        <p>{plugin.description || tr(locale, "No description provided.")}</p>
        <div className="plugin-meta">
          <code>{plugin.id}</code>
          <span>{plugin.runtime}</span>
          {plugin.debuggerCount > 0 && (
            <span>
              {plugin.debuggerCount} {plugin.debuggerCount === 1 ? "debugger" : "debuggers"}
            </span>
          )}
        </div>
        {plugin.permissions.length > 0 && (
          <div className="plugin-permissions">
            {plugin.permissions.map((permission) => (
              <span key={permission}>{permission}</span>
            ))}
          </div>
        )}
        {plugin.error && <div className="plugin-error">{plugin.error}</div>}
      </div>
      {removable && onRemove && (
        <button
          type="button"
          className="btn sm danger"
          onClick={() => onRemove(plugin)}
        >
          {tr(locale, "Remove")}
        </button>
      )}
    </article>
  );
}

function PagePlugins({ onToast }: { onToast: (message: string) => void }) {
  const locale = useUiLocale();
  const [bootstrap, setBootstrap] = useState<PluginBootstrap | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPlugins = useCallback(
    async (announce = false) => {
      setError(null);
      try {
        const response = await coreRequest({ method: "pluginBootstrap" });
        if (response.kind === "pluginBootstrap") {
          setBootstrap(response.data);
          if (announce) onToast("Plugins reloaded from disk");
        }
      } catch (reason) {
        const message =
          typeof reason === "object" && reason !== null && "message" in reason
            ? String((reason as { message: unknown }).message)
            : String(reason);
        setError(message);
        onToast(message);
      } finally {
        setLoading(false);
      }
    },
    [onToast],
  );

  useEffect(() => {
    void loadPlugins();
  }, [loadPlugins]);

  const installCustomPlugin = async () => {
    const folder = await pickFolder();
    if (!folder) return;
    setBusy(true);
    setError(null);
    try {
      const response = await coreRequest({ method: "pluginInstall", params: { path: folder } });
      if (response.kind === "pluginBootstrap") {
        setBootstrap(response.data);
        onToast("Custom plugin installed");
      }
    } catch (reason) {
      const message =
        typeof reason === "object" && reason !== null && "message" in reason
          ? String((reason as { message: unknown }).message)
          : String(reason);
      setError(message);
      onToast(message);
    } finally {
      setBusy(false);
    }
  };

  const removePlugin = async (plugin: PluginSummary) => {
    if (!window.confirm(`Remove custom plugin “${plugin.name}”?`)) return;
    setBusy(true);
    setError(null);
    try {
      const response = await coreRequest({ method: "pluginRemove", params: { id: plugin.id } });
      if (response.kind === "pluginBootstrap") {
        setBootstrap(response.data);
        onToast(`Removed ${plugin.name}`);
      }
    } catch (reason) {
      const message =
        typeof reason === "object" && reason !== null && "message" in reason
          ? String((reason as { message: unknown }).message)
          : String(reason);
      setError(message);
      onToast(message);
    } finally {
      setBusy(false);
    }
  };

  const plugins = bootstrap?.plugins ?? [];
  const defaults = plugins.filter((plugin) => pluginCategory(plugin) === "default");
  const custom = plugins.filter((plugin) => pluginCategory(plugin) === "custom");
  const official = plugins.filter((plugin) => pluginCategory(plugin) === "official");

  const listOrEmpty = (
    items: PluginSummary[],
    emptyText: string,
    removable = false,
  ) =>
    items.length === 0 ? (
      <div className="plugin-empty">{tr(locale, emptyText)}</div>
    ) : (
      <div className="plugin-list">
        {items.map((plugin) => (
          <PluginRow
            key={plugin.id}
            plugin={plugin}
            removable={removable}
            onRemove={removable ? (item) => void removePlugin(item) : undefined}
          />
        ))}
      </div>
    );

  return (
    <>
      <Hero page="plugins" />
      <div className="plugin-summary">
        <div className="plugin-summary-card">
          <span>{tr(locale, "Default plugins")}</span>
          <strong>{defaults.length}</strong>
          <em>{tr(locale, "Bundled with LUMINA")}</em>
        </div>
        <div className="plugin-summary-card">
          <span>{tr(locale, "Custom plugins")}</span>
          <strong>{custom.length}</strong>
          <em>{tr(locale, "Installed by developers")}</em>
        </div>
        <div className="plugin-summary-card">
          <span>{tr(locale, "Official plugins")}</span>
          <strong>{official.length}</strong>
          <em>{tr(locale, "Signed downloads · reserved")}</em>
        </div>
      </div>
      <div className="stack">
        <Card
          title="Default plugins"
          sub="Bundled with LUMINA and shipped inside the desktop package."
          icon="plug"
          meta={<span className="plugin-count">{defaults.length}</span>}
        >
          {loading ? (
            <div className="plugin-empty">{tr(locale, "Loading plugins…")}</div>
          ) : (
            listOrEmpty(defaults, "No bundled plugins were discovered.")
          )}
        </Card>
        <Card
          title="Custom plugins"
          sub="Developer plugins installed from the custom plugin folder."
          icon="folder"
          meta={
            <span className="plugin-card-actions">
              <button
                type="button"
                className="btn primary sm"
                onClick={() => void installCustomPlugin()}
                disabled={busy}
              >
                {tr(locale, "Install from folder")}
              </button>
              <button
                type="button"
                className="btn sm"
                onClick={() => void loadPlugins(true)}
                disabled={busy}
              >
                {tr(locale, "Refresh")}
              </button>
            </span>
          }
        >
          {loading ? (
            <div className="plugin-empty">{tr(locale, "Loading plugins…")}</div>
          ) : (
            listOrEmpty(custom, "No custom plugins installed yet.", true)
          )}
        </Card>
        <Card
          title="Official plugins"
          sub="Reserved for signed downloads from the official LUMINA plugin registry."
          icon="globe"
          meta={<span className="plugin-reserved-badge">{tr(locale, "Coming later")}</span>}
        >
          {official.length > 0 ? (
            listOrEmpty(official, "")
          ) : (
            <div className="plugin-official-note">
              <strong>{tr(locale, "Official plugin downloads are reserved")}</strong>
              <span>
                {tr(
                  locale,
                  "This section will connect to the signed official registry in a later release. No plugin can be downloaded or installed here yet.",
                )}
              </span>
            </div>
          )}
        </Card>
        {error && <div className="plugin-error-banner">{error}</div>}
      </div>
    </>
  );
}

function PageAdvanced({
  onReset,
  onResetLayout,
  onToast,
}: {
  onReset: () => void;
  onResetLayout: () => void;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const copyDiagnostics = async () => {
    const report = [
      `LUMINA ${navigator.userAgent}`,
      `Platform: ${navigator.platform}`,
      `Language: ${navigator.language}`,
      `Viewport: ${window.innerWidth}x${window.innerHeight} @ ${window.devicePixelRatio}x`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(report);
      onToast("Diagnostics copied to clipboard");
    } catch {
      onToast("Clipboard is unavailable in this window");
    }
  };
  return (
    <>
      <Hero page="advanced" />
      <div className="grid-2 wide-left">
        <div className="stack">
          <Card title="Maintenance" sub="Real workspace actions backed by the desktop shell." icon="cogs">
            <SettingRow
              title="Window layout"
              desc="Reset sidebar, detail, composer, reply and console sizes to the default layout."
              control={<button type="button" className="btn sm" onClick={onResetLayout}>{tr(locale, "Reset layout")}</button>}
            />
            <SettingRow
              title="Diagnostics"
              desc="Copy runtime and viewport details for troubleshooting."
              control={<button type="button" className="btn sm" onClick={() => void copyDiagnostics()}>{tr(locale, "Copy diagnostics")}</button>}
            />
          </Card>
        </div>
        <div className="stack">
          <Card title="Danger zone" sub="These actions cannot be undone." icon="shield">
            <div className="danger-zone" style={{ padding: 0 }}>
              <div className="danger-row">
                <div>
                  <div className="danger-title">Reset all settings</div>
                  <div className="danger-desc">Return every page to LUMINA defaults. Your projects stay in place.</div>
                </div>
                <button type="button" className="btn sm danger" onClick={onReset}>
                  {tr(locale, "Reset all")}
                </button>
              </div>
            </div>
          </Card>
          <Card title="About LUMINA" sub="Aurora workspace · Tauri 2 / Rust core" icon="sliders">
            <div className="kv-list">
              <div className="kv-row"><span className="kv-key">Version</span><span className="kv-val">0.1.0</span></div>
              <div className="kv-row"><span className="kv-key">Protocol</span><span className="kv-val">lumina-protocol</span></div>
              <div className="kv-row"><span className="kv-key">Core</span><span className="kv-val">Rust · Tauri 2</span></div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------------- view */

export function SettingsView({
  settings,
  mode,
  onModeChange,
  agentProvider,
  agentProviderLabel,
  onAgentProviderChange,
  workspaceName,
  workspaceRoot,
  models,
  onChange,
  onReset,
  onResetLayout,
  onClose,
  onToast,
}: SettingsViewProps) {
  const locale = useUiLocale();
  const [page, setPage] = useState<SettingsPageId>("general");
  const [query, setQuery] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState("scout");
  const [pluginsRefreshKey, setPluginsRefreshKey] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const normalized = useMemo(() => normalizeAgents(settings), [settings]);
  const currentSettings = useMemo<AppSettings>(
    () => ({ ...settings, agent: { ...settings.agent, agents: normalized } }),
    [settings, normalized],
  );

  const patch = <K extends keyof AppSettings>(section: K, value: Partial<AppSettings[K]>) => {
    const nextSection = { ...(currentSettings[section] as object), ...(value as object) };
    onChange({ ...currentSettings, [section]: nextSection } as AppSettings);
  };

  const patchAgents = (value: Partial<AppSettings["agent"]>) => {
    patch("agent", value);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const resetEditor = () => patch("editor", {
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
  });

  const resetCurrentPage = () => {
    if (page === "plugins") {
      setPluginsRefreshKey((value) => value + 1);
      onToast("Plugins refreshed from disk");
      return;
    }
    switch (page) {
      case "general":
        patch("general", { language: "English", startup: "restoreLastWorkspace" });
        break;
      case "appearance":
        patch("appearance", {
          theme: "charcoal",
          accent: "orange",
          density: "compact",
          uiFont: "Inter",
          uiFontSize: 13,
          uiScale: 100,
          reducedMotion: false,
        });
        onChange({ ...currentSettings, brightness: 1, appearance: {
          theme: "charcoal",
          accent: "orange",
          density: "compact",
          uiFont: "Inter",
          uiFontSize: 13,
          uiScale: 100,
          reducedMotion: false,
        } });
        break;
      case "editor":
        resetEditor();
        break;
      case "terminal":
        patch("terminal", {
          fontSize: 12,
          fontFamily: "Cascadia Mono",
          cursorBlink: true,
          scrollback: 5000,
          shell: "auto",
          startDirectory: "workspaceRoot",
          cursorStyle: "bar",
          revealOnLaunch: false,
        });
        break;
      case "agents":
        patchAgents({ defaultAgent: "scout", autoApprove: false, codexPermissionMode: "requestApproval", claudePermissionMode: "manual", providerProfiles: defaultAgentProviderProfiles(), agents: [] });
        break;
      case "shortcuts":
        patch("shortcuts", { keymap: "lumina", conflictPolicy: "warn", showHints: true });
        break;
      case "advanced":
        onResetLayout();
        onReset();
        break;
    }
    onToast(`${PAGE_META[page].title} reset to defaults`);
  };

  const content = (() => {
    switch (page) {
      case "general":
        return (
          <PageGeneral
            general={currentSettings.general}
            settings={currentSettings}
            workspaceName={workspaceName}
            workspaceRoot={workspaceRoot}
            patch={patch}
            mode={mode}
            onModeChange={onModeChange}
          />
        );
      case "appearance":
        return (
          <PageAppearance
            appearance={currentSettings.appearance}
            brightness={currentSettings.brightness}
            patch={patch}
            onBrightness={(value) =>
              onChange({
                ...currentSettings,
                brightness: Math.min(1.2, Math.max(0.8, value)),
              })
            }
          />
        );
      case "editor":
        return (
          <PageEditor
            editor={currentSettings.editor}
            appearance={currentSettings.appearance}
            patch={patch}
            patchAppearance={patch}
            onResetEditor={resetEditor}
          />
        );
      case "terminal":
        return <PageTerminal terminal={currentSettings.terminal} patch={patch} />;
      case "agents":
        return (
          <PageAgents
            settings={currentSettings}
            models={models}
            patchAgentSettings={patchAgents}
            patchModels={(value) => patch("models", value)}
            selectedAgentId={selectedAgentId}
            onSelectAgent={setSelectedAgentId}
            agentProvider={agentProvider}
            agentProviderLabel={agentProviderLabel}
            onAgentProviderChange={onAgentProviderChange}
            onToast={onToast}
          />
        );
      case "plugins":
        return <PagePlugins key={pluginsRefreshKey} onToast={onToast} />;
      case "shortcuts":
        return <PageShortcuts shortcuts={currentSettings.shortcuts} patch={patch} />;
      default:
        return (
          <PageAdvanced
            onReset={onReset}
            onResetLayout={onResetLayout}
            onToast={onToast}
          />
        );
    }
  })();

  const filteredNav = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      const value = query.trim().toLowerCase();
      if (!value) return true;
      return item.label.toLowerCase().includes(value) || tr(locale, item.label).toLowerCase().includes(value);
    }),
  })).filter((group) => group.items.length > 0);

  const uiFontScale = Math.max(
    0.82,
    Math.min(
      1.65,
      (currentSettings.appearance.uiFontSize / 13) * (currentSettings.appearance.uiScale / 100),
    ),
  );
  const themeVars = {
    "--font-ui": `"${currentSettings.appearance.uiFont}", "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`,
    "--font-mono": `"${currentSettings.editor.fontFamily}", "Fira Code", "JetBrains Mono", "Cascadia Code", Consolas, "SF Mono", Menlo, Monaco, monospace`,
    "--ui-font-size": `${currentSettings.appearance.uiFontSize}px`,
    "--ui-scale": String(currentSettings.appearance.uiScale / 100),
    "--ui-font-scale": String(uiFontScale),
    "--settings-brightness": String(currentSettings.brightness),
    "--selection": "var(--accent-soft)",
  } as CSSProperties;

  return (
    <div
      className={`settings-overlay theme-${currentSettings.appearance.theme} accent-${currentSettings.appearance.accent} ${currentSettings.appearance.reducedMotion ? "reduce-motion" : ""} ${currentSettings.shortcuts.showHints ? "" : "hide-shortcut-hints"}`}
      style={themeVars}
      data-page={page}
      data-settings-view="1"
      data-density={currentSettings.appearance.density}
      data-ui-font-size={currentSettings.appearance.uiFontSize}
      data-ui-font-scale={uiFontScale.toFixed(3)}
      data-locale={locale}
    >
      <aside className="rail" aria-label="Settings navigation">
        <header
          className="rail-head"
          onMouseDown={startWindowDrag}
          onDoubleClick={toggleMaximizeFromTitlebar}
        >
          <div className="traffic" aria-label="Window controls">
            <button
              type="button"
              className="traffic-dot tl-red"
              aria-label="Close window"
              title="Close window"
              onClick={() => void windowControl("close")}
            />
            <button
              type="button"
              className="traffic-dot tl-yellow"
              aria-label="Minimize window"
              title="Minimize window"
              onClick={() => void windowControl("minimize")}
            />
            <button
              type="button"
              className="traffic-dot tl-green"
              aria-label="Maximize window"
              title="Maximize window"
              onClick={() => void windowControl("maximize")}
            />
          </div>
          <div className="brand">Lumina</div>
          <span className="rail-badge">{tr(locale, "Settings")}</span>
        </header>
        <div className="rail-search">
          <span className="rail-search-icon" aria-hidden="true">⌕</span>
          <input
            ref={searchRef}
            type="text"
            placeholder={tr(locale, "Search settings")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={tr(locale, "Search settings")}
            spellCheck={false}
          />
          <kbd className="keycap">Ctrl K</kbd>
        </div>
        <nav className="rail-nav" aria-label="Settings sections">
          {filteredNav.length === 0 ? (
            <div className="rail-empty">{tr(locale, "No settings match")} “{query}”.</div>
          ) : (
            filteredNav.map((group) => (
              <div className="rail-group" key={group.group}>
                <div className="rail-group-label">{tr(locale, group.group)}</div>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`rail-item ${item.id === page ? "is-active" : ""}`}
                    data-settings-page={item.id}
                    aria-current={item.id === page ? "page" : undefined}
                    onClick={() => {
                      setPage(item.id);
                      setQuery("");
                    }}
                  >
                    <span className="rail-item-icon" aria-hidden="true">
                      <SettingsSectionIcon name={item.icon} size={14} />
                    </span>
                    <span className="rail-item-label">{tr(locale, item.label)}</span>
                    {item.meta && <span className="rail-item-meta">{item.meta}</span>}
                  </button>
                ))}
              </div>
            ))
          )}
        </nav>
        <div className="rail-bottom">
          <div className="workspace-chip">
            <div className="ws-tile">{workspaceName.slice(0, 1).toUpperCase()}</div>
            <div className="ws-copy">
              <div className="ws-name">{workspaceName}</div>
              <div className="ws-sub" title={workspaceRoot ?? ""}>{workspaceRoot ? "workspace · Rust core" : "Preview workspace"}</div>
            </div>
          </div>
          <div className="rail-status">
            <span className="save-state"><span className="save-icon">✓</span>{tr(locale, "All changes saved")}</span>
            <span className="rail-version">v0.1.0</span>
          </div>
          <button type="button" className="back-workspace" onClick={onClose}>
            <span className="back-icon">←</span>
            <span>{tr(locale, "Back to workspace")}</span>
            <kbd className="keycap">Esc</kbd>
          </button>
        </div>
      </aside>

      <section className="surface">
        <header
          className="surface-top"
          onMouseDown={startWindowDrag}
          onDoubleClick={toggleMaximizeFromTitlebar}
        >
          <div className="crumbs">
            <span className="crumb-root">{tr(locale, "Settings")}</span>
            <span className="crumb-sep">›</span>
            <span className="crumb-current">{tr(locale, PAGE_META[page].title)}</span>
          </div>
          <div className="surface-actions">
            <span className="instant-note"><span className="instant-dot" />{tr(locale, "Changes apply instantly")}</span>
            <button type="button" className="btn ghost" onClick={resetCurrentPage}>
              {tr(locale, page === "plugins" ? "Refresh plugins" : "Reset page")}
            </button>
            <button type="button" className="btn primary" onClick={onClose}>{tr(locale, "Done")}</button>
          </div>
        </header>
        <div className="page-scroll">
          <main className="page">{content}</main>
        </div>
      </section>
    </div>
  );
}
