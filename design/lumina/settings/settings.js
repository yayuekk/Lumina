/* LUMINA Settings — interactive design prototype (no framework, no build step). */

const ICONS = {
  search:
    '<circle cx="11" cy="11" r="6.2"/><path d="M15.6 15.6L20 20"/>',
  sliders:
    '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  code: '<path d="M8.5 7L4 12l4.5 5M15.5 7L20 12l-4.5 5M13.5 5l-3 14"/>',
  folder:
    '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l1.8 2h7.2a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  git: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M8 7h5a5 5 0 0 1 5 5v5"/>',
  terminal:
    '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7 9.5l3 2.7-3 2.8M12.5 15h4.5"/>',
  cloud:
    '<path d="M7 18h10a3.5 3.5 0 0 0 .6-6.95A5.5 5.5 0 0 0 7 10.2 4 4 0 0 0 7 18z"/>',
  palette:
    '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2.2-.8 2.2-1.9 0-1.2-1-1.7-1-2.8 0-.9.8-1.5 1.8-1.5h1.7a3.8 3.8 0 0 0 3.8-3.8c0-3.8-3.8-7-8.5-7z"/><circle cx="7.8" cy="11.8" r="1"/><circle cx="10" cy="7.8" r="1"/><circle cx="14.8" cy="7.6" r="1"/>',
  type: '<path d="M5 6.5V5h14v1.5M12 5v14M9 19h6"/>',
  keyboard:
    '<rect x="2.5" y="6" width="19" height="12" rx="2.2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7 14h10"/>',
  bot: '<rect x="4" y="7.5" width="16" height="11" rx="3.2"/><path d="M12 7.5V4.5M8.5 12.5v1M15.5 12.5v1"/>',
  spark:
    '<path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"/><path d="M18.2 15.5l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z"/>',
  cogs:
    '<circle cx="12" cy="12" r="2.7"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6L18 18M18 6l-1.4 1.4M7.4 16.6L6 18"/>',
  shield:
    '<path d="M12 3.5l7 2.8v5.2c0 4.2-2.8 7.5-7 9-4.2-1.5-7-4.8-7-9V6.3z"/><path d="M9 12l2 2 4-4.2"/>',
  braces: '<path d="M8 4.5c-1.8 0-2.5 1-2.5 2.5v2.3c0 1.2-.6 2-2 2.5 1.4.5 2 1.3 2 2.5V17c0 1.5.7 2.5 2.5 2.5M16 4.5c1.8 0 2.5 1 2.5 2.5v2.3c0 1.2.6 2 2 2.5-1.4.5-2 1.3-2 2.5V17c0 1.5-.7 2.5-2.5 2.5"/>',
  info: '<circle cx="12" cy="12" r="8.2"/><path d="M12 11v5M12 7.8h.01"/>',
  check: '<path d="M5 12.5l4.3 4.2L19 6.8"/>',
  chevronRight: '<path d="M9 5.5l6.5 6.5L9 18.5"/>',
  chevronDown: '<path d="M5.5 9L12 15.5 18.5 9"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v2a6 6 0 0 1-12 0zM12 16v5"/>',
  rotate:
    '<path d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4"/><path d="M4.5 4.5V9H9"/>',
  trash:
    '<path d="M4.5 7h15M9 7V4.8h6V7M7 7l.8 12h8.4L17 7M10.2 10.5v5M13.8 10.5v5"/>',
  eye: '<path d="M2.8 12s3.3-5.7 9.2-5.7 9.2 5.7 9.2 5.7-3.3 5.7-9.2 5.7S2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.5"/>',
  chip: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/><path d="M9.5 3v3.5M14.5 3v3.5M9.5 17.5V21M14.5 17.5V21M3 9.5h3.5M3 14.5h3.5M17.5 9.5H21M17.5 14.5H21"/>',
  globe:
    '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.5 3.6 5.4 3.6 8.5s-1.2 6-3.6 8.5c-2.4-2.5-3.6-5.4-3.6-8.5S9.6 6 12 3.5z"/>',
  file: '<path d="M6 3.5h7l5 5V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z"/><path d="M13 3.5v5h5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  layers:
    '<path d="M12 3.5l8.5 4.4L12 12.3 3.5 7.9z"/><path d="M4 12.5l8 4.2 8-4.2M4 16.5l8 4.2 8-4.2"/>',
  timer: '<circle cx="12" cy="13" r="7.2"/><path d="M12 9v4.3l2.8 1.8M9.5 3.5h5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l2.5-2.5a4 4 0 0 0-5.7-5.7L11.4 6.9"/><path d="M14 10a4 4 0 0 0-5.7 0l-2.5 2.5a4 4 0 0 0 5.7 5.7l1.1-1.1"/>',
  zap: '<path d="M13 3L5.5 13.2H11L10 21l7.5-10.2H12z"/>',
};

function icon(name, size = 16, stroke = 1.6) {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function chevron(size = 12) {
  return `<span class="select-caret">${icon("chevronDown", size, 1.7)}</span>`;
}

const NAV = [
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
      { id: "agents", label: "Agents", icon: "bot", meta: "6" },
      { id: "models", label: "Models & Providers", icon: "spark" },
      { id: "permissions", label: "Permissions", icon: "shield" },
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

const PAGE_META = {
  general: { kicker: "Workspace", title: "General", sub: "Workspace, language and how LUMINA starts up." },
  appearance: { kicker: "Theme & Display", title: "Appearance", sub: "Theme, accent color, density and brightness for the IDE shell." },
  editor: { kicker: "Text & Editing", title: "Editor", sub: "Fonts, line height, indentation and behavior for the code editor." },
  terminal: { kicker: "Shell", title: "Terminal", sub: "Default shell, environment and terminal rendering." },
  agents: { kicker: "Agent Configuration", title: "Agents", sub: "Configure every agent, assign models and control how they behave." },
  models: { kicker: "Model Providers", title: "Models & Providers", sub: "Connect model providers and set credentials for LUMINA." },
  permissions: { kicker: "Policy & Access", title: "Permissions", sub: "Control what agents and plugins may access on this machine." },
  shortcuts: { kicker: "Keyboard", title: "Shortcuts", sub: "Review and remap keyboard shortcuts." },
  advanced: { kicker: "System", title: "Advanced", sub: "Storage, network, updates and diagnostics." },
};

const DEFAULT_STATE = {
  language: "English",
  startup: "Restore last workspace",
  autoUpdate: true,
  telemetry: false,
  theme: "charcoal",
  accent: "orange",
  density: "compact",
  brightness: 100,
  brightFollow: true,
  uiFont: "Segoe UI Variable",
  editorFont: "Cascadia Code",
  editorSize: 13,
  lineHeight: 160,
  uiScale: 100,
  ligatures: true,
  fontSmoothing: true,
  wordWrap: false,
  minimap: false,
  breadcrumbs: true,
  renderSpaces: true,
  bracketPairs: true,
  autoSave: "After delay",
  autoSaveDelay: "1.0 s",
  formatOnSave: true,
  trimWhitespace: false,
  showWelcome: true,
  updateChannel: "Stable",
  languageServer: true,
  autoDownload: false,
  shell: "Auto detect",
  scrollback: 5000,
  cursorStyle: "Block",
  terminalBlink: true,
  terminalFontSize: 12,
  terminalIntegrate: true,
  agentDefault: "Scout",
  agentIsolation: "Git worktree",
  agentApproval: "Always ask",
  agentAutoApprove: false,
  agentParallel: 3,
  agentRetry: 2,
  agentTimeout: 15,
  agentTool: "Ask before changes",
  agentContext: "Workspace + open files",
  agentMemory: true,
  agentStream: true,
  agentInstructions: "You are working in Aurora, a TypeScript monorepo.\nPrefer small, reviewable edits. Run tests before proposing a diff.\nNever touch secrets or files outside the workspace.",
  providerAnthropic: true,
  providerOpenAI: true,
  providerLocal: false,
  providerAuto: "Auto",
  permFiles: "Ask",
  permTerminal: "Ask",
  permNetwork: "Ask",
  permSecrets: "Always ask",
  permPlugins: "Workspace only",
  permClipboard: true,
  permClipboardHistory: false,
  permAudit: true,
  permRetention: "30 days",
  openNewWindow: false,
  restoreTerminals: false,
  restoreSession: true,
  workspaceTrust: true,
  compactSidebar: false,
  showHints: true,
  terminalStart: "Workspace root",
  terminalFont: "Cascadia Mono",
  terminalReveal: false,
  agentModel: "Claude Opus 5.5",
  agentFallback: "Automatic",
  agentEffort: "Medium",
  agentBudget: "No limit",
  providerFallback: true,
  providerContext: true,
  keymap: "LUMINA",
  keymapConflict: "Warn",
  autoProfile: "Off",
  profileAgents: false,
  telemetryAdvanced: false,
  crashReports: true,
  proxy: "System",
  cachePath: "App data / cache",
  logLevel: "Info",
  hardwareAccel: true,
};

const ACCENT_TOKENS = {
  orange: { accent: "#f0a43a", light: "#f4be77", soft: "rgba(240, 164, 58, 0.12)", border: "rgba(240, 164, 58, 0.34)" },
  blue: { accent: "#78a8f5", light: "#a6c6ff", soft: "rgba(120, 168, 245, 0.12)", border: "rgba(120, 168, 245, 0.34)" },
  mint: { accent: "#56c994", light: "#8fe3b9", soft: "rgba(86, 201, 148, 0.12)", border: "rgba(86, 201, 148, 0.34)" },
  violet: { accent: "#b6a0f0", light: "#d2c2ff", soft: "rgba(182, 160, 240, 0.12)", border: "rgba(182, 160, 240, 0.34)" },
};

const THEME_TOKENS = {
  charcoal: { app: "#151515", panel: "#1b1b1b", soft: "#181818", card: "#1f1f1f", editor: "#111111", border: "#2a2a2a", borderSoft: "#222222" },
  graphite: { app: "#17191e", panel: "#1f2229", soft: "#1b1e24", card: "#252932", editor: "#121419", border: "#303540", borderSoft: "#272b34" },
  sandstone: { app: "#1d1915", panel: "#28221c", soft: "#221d18", card: "#302820", editor: "#16120e", border: "#3b3128", borderSoft: "#2f2720" },
  carbon: { app: "#0f0f0f", panel: "#161616", soft: "#121212", card: "#1b1b1b", editor: "#0b0b0b", border: "#2c2c2c", borderSoft: "#212121" },
};

function applyAppearance() {
  const root = document.documentElement.style;
  const accent = ACCENT_TOKENS[state.accent] || ACCENT_TOKENS.orange;
  root.setProperty("--accent", accent.accent);
  root.setProperty("--accent-light", accent.light);
  root.setProperty("--accent-soft", accent.soft);
  root.setProperty("--accent-border", accent.border);
  const theme = THEME_TOKENS[state.theme] || THEME_TOKENS.charcoal;
  root.setProperty("--bg-app", theme.app);
  root.setProperty("--bg-panel", theme.panel);
  root.setProperty("--bg-panel-soft", theme.soft);
  root.setProperty("--bg-card", theme.card);
  root.setProperty("--bg-editor", theme.editor);
  root.setProperty("--border", theme.border);
  root.setProperty("--border-soft", theme.borderSoft);
}

let state = { ...DEFAULT_STATE };
let currentPage = "general";
let railQuery = "";
let toastTimer = null;

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function showToast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-visible"), 2200);
}

function setState(patch, toastText) {
  Object.assign(state, patch);
  if (toastText) showToast(toastText);
  render();
}

function bindAttrs(el, updates) {
  Object.entries(updates).forEach(([attr, value]) => {
    if (attr === "checked") el.checked = Boolean(value);
    else el.setAttribute(attr, String(value));
  });
}

function switchControl(key, label) {
  return `<button type="button" class="switch" role="switch" aria-label="${esc(
    label,
  )}" aria-checked="${state[key] ? "true" : "false"}" data-switch="${key}"><span class="switch-thumb"></span></button>`;
}

function selectControl(key, options, label) {
  return `<label class="select-wrap"><select aria-label="${esc(label)}" data-select="${key}">${options
    .map(
      (option) =>
        `<option value="${esc(option)}" ${String(state[key]) === String(option) ? "selected" : ""}>${esc(option)}</option>`,
    )
    .join("")}</select>${chevron()}</label>`;
}

function segmented(key, options, label) {
  return `<div class="segmented" role="group" aria-label="${esc(label)}">${options
    .map(
      (option) =>
        `<button type="button" class="${state[key] === option ? "is-active" : ""}" data-seg="${key}" data-value="${esc(
          option,
        )}">${esc(option)}</button>`,
    )
    .join("")}</div>`;
}

function stepper(key, label, min, max, step = 1, suffix = "") {
  const value = state[key];
  return `<div class="stepper" role="group" aria-label="${esc(label)}">${`<button type="button" data-step="${key}" data-dir="-1" data-min="${min}" data-max="${max}" data-inc="${step}" aria-label="Decrease ${esc(
    label,
  )}">${icon("minus", 11, 1.8)}</button>`}<span class="stepper-value">${esc(value)}${suffix}</span><button type="button" data-step="${key}" data-dir="1" data-min="${min}" data-max="${max}" data-inc="${step}" aria-label="Increase ${esc(
    label,
  )}">${icon("plus", 11, 1.8)}</button></div>`;
}

function slider(key, label, min, max, unit = "%", onInput) {
  const value = Number(state[key]);
  const fill = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return `<div class="slider-wrap"><input type="range" aria-label="${esc(label)}" min="${min}" max="${max}" value="${value}" style="--fill:${fill}%" data-range="${key}" ${
    onInput ? `data-oninput="${onInput}"` : ""
  }><span class="slider-value">${value}${unit}</span></div>`;
}

function toggleRow({ title, desc, control, tag = "" }) {
  return `<div class="setting-row"><div class="setting-copy"><div class="setting-title">${esc(
    title,
  )}${tag ? `<span class="tag ${tag.tone || ""}">${esc(tag.text)}</span>` : ""}</div><div class="setting-desc">${esc(
    desc,
  )}</div></div><div class="setting-control">${control}</div></div>`;
}

function card({ title, sub, iconName, meta = "", body, note = "", flush = false, className = "" }) {
  return `<section class="card ${className}">${
    title
      ? `<header class="card-head"><div class="card-title-wrap"><span class="card-icon">${icon(
          iconName || "sliders",
          14,
        )}</span><div><h2 class="card-title">${esc(title)}</h2>${sub ? `<p class="card-sub">${esc(sub)}</p>` : ""}</div></div>${
          meta ? `<span class="card-meta">${meta}</span>` : ""
        }</header>`
      : ""
  }<div class="card-body ${flush ? "flush" : ""}">${body}</div>${
    note
      ? `<div class="card-note">${icon("info", 13)}<span>${esc(note)}</span></div>`
      : ""
  }</section>`;
}

function hero(page) {
  const meta = PAGE_META[page];
  return `<div class="page-hero"><div><div class="hero-kicker">${esc(meta.kicker)}</div><h1 class="page-title">${esc(
    meta.title,
  )}</h1><p class="page-desc">${esc(meta.sub)}</p></div><div class="hero-aside"><span class="hero-chip"><span class="hero-chip-dot"></span>Synced to Rust core</span></div></div>`;
}

/* ---------------------------------------------------------------- Pages */

function pageGeneral() {
  return `
    ${hero("general")}
    <div class="grid-2 wide-left">
      <div class="stack">
        ${card({
          title: "Workspace & startup",
          sub: "Defaults used when LUMINA launches on this computer.",
          iconName: "sliders",
          body: `
            ${toggleRow({
              title: "Display language",
              desc: "Used across the editor, menus and agent responses.",
              control: selectControl("language", ["English", "简体中文", "日本語", "Deutsch", "Français", "Español"], "Display language"),
            })}
            ${toggleRow({
              title: "On launch",
              desc: "Choose what opens first after sign-in.",
              control: selectControl("startup", ["Restore last workspace", "Open Home", "Continue last agent thread", "Show project picker"], "On launch"),
            })}
            ${toggleRow({
              title: "Open workspace in new window",
              desc: "Keep the current project open when opening a folder from Finder or the terminal.",
              control: switchControl("openNewWindow", "Open workspace in new window"),
            })}
            ${toggleRow({
              title: "Restore terminal sessions",
              desc: "Reattach running shells and agent processes after relaunch.",
              control: switchControl("restoreTerminals", "Restore terminal sessions"),
            })}
          `,
        })}
        ${card({
          title: "Updates",
          sub: "LUMINA checks for updates quietly in the background.",
          iconName: "rotate",
          meta: "Version 0.1.0",
          body: `
            ${toggleRow({
              title: "Automatic updates",
              desc: "Download stable updates and install them on the next restart.",
              control: switchControl("autoUpdate", "Automatic updates"),
            })}
            ${toggleRow({
              title: "Update channel",
              desc: "Early access builds include features before they are stable.",
              control: selectControl("updateChannel", ["Stable", "Preview", "Nightly"], "Update channel"),
            })}
            <div class="setting-row"><div class="setting-copy"><div class="setting-title">Check for updates</div><div class="setting-desc">Last checked 2 minutes ago · You're up to date.</div></div><div class="setting-control"><button type="button" class="btn sm" data-action="check-updates">Check now</button></div></div>
          `,
        })}
      </div>
      <div class="stack">
        ${card({
          title: "App defaults",
          sub: "Used for new projects unless a workspace overrides them.",
          iconName: "folder",
          body: `
            ${toggleRow({
              title: "Show welcome screen",
              desc: "Offer recent projects and templates when no workspace is open.",
              control: switchControl("showWelcome", "Show welcome screen"),
            })}
            ${toggleRow({
              title: "Reopen last session",
              desc: "Restore open files, agent threads and layout.",
              control: switchControl("restoreSession", "Reopen last session"),
            })}
            ${toggleRow({
              title: "Workspace trust",
              desc: "Ask before enabling agents and tasks in a new folder.",
              control: switchControl("workspaceTrust", "Workspace trust"),
            })}
          `,
        })}
        ${card({
          title: "Privacy",
          sub: "Control optional usage data.",
          iconName: "shield",
          body: `
            ${toggleRow({
              title: "Usage analytics",
              desc: "Share anonymous feature and performance data.",
              control: switchControl("telemetry", "Usage analytics"),
            })}
            ${toggleRow({
              title: "Crash reports",
              desc: "Send a crash trace when LUMINA closes unexpectedly.",
              control: switchControl("crashReports", "Crash reports"),
            })}
          `,
          note: "Workspace contents, prompts and terminal output are never included in telemetry.",
        })}
        ${card({
          title: "Storage",
          sub: "Local files LUMINA keeps on this computer.",
          iconName: "layers",
          body: `
            ${toggleRow({
              title: "Settings location",
              desc: "Settings sync through the Rust core. Export as JSON any time.",
              control: `<button type="button" class="btn sm" data-action="export">${icon("file", 12)} Export</button>`,
            })}
          `,
        })}
      </div>
    </div>
  `;
}

function pageAppearance() {
  const themes = [
    { id: "charcoal", name: "Orca Charcoal", active: true },
    { id: "graphite", name: "Graphite Blue", active: false },
    { id: "sandstone", name: "Sandstone", active: false },
    { id: "carbon", name: "Carbon Mono", active: false },
  ];
  const accents = [
    { id: "orange", name: "Lumina Orange", desc: "Default Orca accent", color: "#f0a43a" },
    { id: "blue", name: "Signal Blue", desc: "Cool, technical contrast", color: "#78a8f5" },
    { id: "mint", name: "Terminal Mint", desc: "Calm success-led accent", color: "#56c994" },
    { id: "violet", name: "Electric Violet", desc: "High-energy, creative", color: "#b6a0f0" },
  ];
  const activeTheme = themes.find((t) => t.id === state.theme) || themes[0];
  return `
    ${hero("appearance")}
    <div class="appearance-hero" data-theme="${state.theme}" data-accent="${state.accent}">
      <div class="large-preview">
        <div class="lp-window" aria-hidden="true" data-theme="${state.theme}">
          <div class="lp-panel">
            <div class="lp-head"></div>
            <div class="lp-row"></div>
            <div class="lp-row short"></div>
            <div class="lp-row accent"></div>
            <div class="lp-row"></div>
            <div class="lp-row short"></div>
            <div class="lp-row"></div>
          </div>
          <div class="lp-panel center">
            <div class="lp-head"></div>
            <div class="lp-code">
              <div class="cl a"></div><div class="cl c"></div><div class="cl b"></div>
              <div class="cl c"></div><div class="cl a"></div><div class="cl b"></div>
              <div class="cl c"></div><div class="cl a"></div>
            </div>
          </div>
          <div class="lp-panel">
            <div class="lp-head"></div>
            <div class="lp-row"></div>
            <div class="lp-row accent"></div>
            <div class="lp-row"></div>
            <div class="lp-row short"></div>
            <div class="lp-row"></div>
            <div class="lp-row short"></div>
          </div>
        </div>
        <div class="lp-caption"><div><strong id="lp-theme-name">${activeTheme.name}</strong><span>Live preview · follows your accent and brightness</span></div><span class="tag accent">Active</span></div>
      </div>
      <div class="accent-cards">
        ${accents
          .map(
            (accent) => `<button type="button" class="accent-card ${state.accent === accent.id ? "is-active" : ""}" data-action="set-accent" data-value="${accent.id}"><span class="accent-preview"><span style="background:${accent.color}"></span></span><span class="accent-copy"><span class="accent-name">${accent.name}</span><span class="accent-desc">${accent.desc}</span></span><span class="accent-check">${icon("check", 14, 2)}</span></button>`,
          )
          .join("")}
      </div>
    </div>
    ${card({
      title: "Theme",
      sub: "Choose a base color system for every surface in the IDE.",
      iconName: "palette",
      body: `<div class="theme-grid" role="radiogroup" aria-label="Theme">${themes
        .map(
          (theme) => `<button type="button" role="radio" aria-checked="${theme.id === state.theme}" class="theme-tile ${
            theme.id === state.theme ? "is-active" : ""
          }" data-action="set-theme" data-value="${theme.id}" data-theme="${theme.id}"><span class="theme-preview"><span class="tp-side"><span class="tp-bar short"></span><span class="tp-bar mid"></span><span class="tp-bar"></span></span><span class="tp-main"><span class="tp-bar accent"></span><span class="tp-line w80"></span><span class="tp-line w60 c-blue"></span><span class="tp-line w72 c-orange"></span><span class="tp-line w80"></span></span></span><span class="theme-tile-label"><span class="theme-name">${theme.name}</span><span class="theme-check">${icon("check", 12, 2)}</span></span></button>`,
        )
        .join("")}</div>`,
      flush: true,
      className: "theme-card",
    })}
    <div class="grid-2" style="margin-top:16px">
      ${card({
        title: "Brightness",
        sub: "The same control as the sun button in the LUMINA sidebar footer.",
        iconName: "spark",
        meta: "80–120%",
        body: `
          ${toggleRow({
            title: "Interface brightness",
            desc: "Applies to the full shell and is persisted via AppSettings.brightness.",
            control: slider("brightness", "Interface brightness", 80, 120, "%", "brightness"),
          })}
          ${toggleRow({
            title: "Match display brightness",
            desc: "Follow the system display setting when it changes.",
            control: switchControl("brightFollow", "Match display brightness"),
          })}
        `,
      })}
      ${card({
        title: "Density",
        sub: "Adjust spacing without changing text size.",
        iconName: "layers",
        body: `<div class="density-samples"><button type="button" class="density-sample ${
          state.density === "compact" ? "is-active" : ""
        }" data-action="set-density" data-value="compact"><div class="ds-title">Compact <span class="tag accent">Default</span></div><div class="ds-lines"><i></i><i></i><i></i></div></button><button type="button" class="density-sample comfortable ${
          state.density === "comfortable" ? "is-active" : ""
        }" data-action="set-density" data-value="comfortable"><div class="ds-title">Comfortable</div><div class="ds-lines"><i></i><i></i><i></i></div></button></div>${toggleRow(
          {
            title: "Sidebar icons",
            desc: "Show icon-only navigation when the window is narrow.",
            control: switchControl("compactSidebar", "Sidebar icons"),
          },
        )}`,
      })}
    </div>
  `;
}

function editorPreview() {
  const code = [
    ['<span class="kw">export</span> <span class="kw">async</span> <span class="kw">function</span> <span class="fn">login</span>(req: <span class="ty">Request</span>, res: <span class="ty">Response</span>) {', 28],
    ['<span class="kw">const</span> parsed = loginSchema.<span class="fn">safeParse</span>(req.body);', 29],
    ['<span class="kw">if</span> (!parsed.success) {', 30],
    ['  <span class="kw">return</span> res.<span class="fn">status</span>(<span class="num">400</span>).<span class="fn">json</span>({ error: <span class="str">\'Invalid credentials\'</span> });', 31],
    ['}', 32],
    ['', 33],
    ['<span class="kw">const</span> user = <span class="kw">await</span> users.<span class="fn">findByEmail</span>(req.body.email);', 34],
    ['<span class="kw">if</span> (!user || !(<span class="kw">await</span> verifyPassword(req.body.password, user.hash))) {', 35],
    ['  <span class="kw">return</span> res.<span class="fn">status</span>(<span class="num">401</span>).<span class="fn">json</span>({ error: <span class="str">\'Unauthorized\'</span> });', 36],
    ['}', 37],
    ['', 38],
    ['<span class="kw">const</span> session = <span class="kw">await</span> <span class="fn">createSession</span>(user.id);', 39],
    ['res.<span class="fn">cookie</span>(<span class="str">\'session\'</span>, session.token, { httpOnly: <span class="kw">true</span> });', 40],
    ['<span class="kw">return</span> res.<span class="fn">status</span>(<span class="num">200</span>).<span class="fn">json</span>({ user: <span class="fn">sanitize</span>(user) });', 41],
    ['}', 42],
  ];
  return `<div class="editor-preview"><div class="ep-tabs"><span class="ep-tab is-active">TS&nbsp; auth.controller.ts</span><span class="ep-tab">TS&nbsp; session.ts</span></div><div class="ep-body"><div class="ep-gutter">${code
    .map(([, line]) => `<span class="gln">${line}</span>`)
    .join("")}</div><div class="ep-code">${code
    .map(([line, number]) => `<span class="ln ${number === 41 ? "active-line" : ""}">${line || " "}</span>`)
    .join("")}</div></div><div class="ep-status"><span>Ln 41, Col 24&nbsp;&nbsp; Spaces: 2&nbsp;&nbsp; TypeScript&nbsp;&nbsp; UTF-8</span><span class="ok">${icon(
    "check",
    10,
    2,
  )} 12 / 12 tests</span></div></div>`;
}

function pageEditor() {
  return `
    ${hero("editor")}
    <div class="grid-2 wide-left">
      <div class="stack">
        ${card({
          title: "Editor preview",
          sub: "Changes to type and spacing are reflected here immediately.",
          iconName: "eye",
          meta: `<span class="tag mint">Live</span>`,
          body: `<div style="padding:0 17px 14px">${editorPreview()}</div>`,
        })}
        ${card({
          title: "Behavior",
          sub: "How files are saved and how the editor assists while typing.",
          iconName: "sliders",
          body: `
            ${toggleRow({
              title: "Word wrap",
              desc: "Wrap long lines instead of horizontal scrolling.",
              control: switchControl("wordWrap", "Word wrap"),
            })}
            ${toggleRow({
              title: "Minimap",
              desc: "Show a compact overview of the file on the right edge.",
              control: switchControl("minimap", "Minimap"),
            })}
            ${toggleRow({
              title: "Breadcrumbs",
              desc: "Show the current symbol path above the file.",
              control: switchControl("breadcrumbs", "Breadcrumbs"),
            })}
            ${toggleRow({
              title: "Render whitespace",
              desc: "Display spaces and tabs as subtle glyphs.",
              control: switchControl("renderSpaces", "Render whitespace"),
            })}
            ${toggleRow({
              title: "Bracket pair colorization",
              desc: "Color matching brackets by nesting depth.",
              control: switchControl("bracketPairs", "Bracket pair colorization"),
            })}
          `,
        })}
      </div>
      <div class="stack">
        ${card({
          title: "Font",
          sub: "Typeface and sizing for code and markdown files.",
          iconName: "type",
          body: `
            ${toggleRow({
              title: "Editor font",
              desc: "Monospace typeface with programming ligatures.",
              control: selectControl("editorFont", ["Cascadia Code", "Cascadia Mono", "JetBrains Mono", "Consolas"], "Editor font"),
            })}
            ${toggleRow({
              title: "Font size",
              desc: "Resize code, line numbers and Markdown.",
              control: stepper("editorSize", "Font size", 10, 24, 1, " px"),
            })}
            ${toggleRow({
              title: "Line height",
              desc: "Vertical rhythm of code lines.",
              control: stepper("lineHeight", "Line height", 120, 200, 10, "%"),
            })}
            ${toggleRow({
              title: "Font ligatures",
              desc: "Render joins such as => and !== as single glyphs.",
              control: switchControl("ligatures", "Font ligatures"),
            })}
            ${toggleRow({
              title: "Font smoothing",
              desc: "Use subpixel antialiasing on supported displays.",
              control: switchControl("fontSmoothing", "Font smoothing"),
            })}
          `,
        })}
        ${card({
          title: "Files",
          sub: "Saving and formatting defaults.",
          iconName: "file",
          body: `
            ${toggleRow({
              title: "Auto save",
              desc: "Write changes automatically after you stop typing.",
              control: selectControl("autoSave", ["After delay", "On focus change", "Off"], "Auto save"),
            })}
            ${toggleRow({
              title: "Auto save delay",
              desc: "Time between the last edit and writing to disk.",
              control: selectControl("autoSaveDelay", ["0.5 s", "1.0 s", "2.0 s", "5.0 s"], "Auto save delay"),
            })}
            ${toggleRow({
              title: "Format on save",
              desc: "Run the workspace formatter when a file is saved.",
              control: switchControl("formatOnSave", "Format on save"),
            })}
            ${toggleRow({
              title: "Trim trailing whitespace",
              desc: "Remove trailing spaces and tabs on save.",
              control: switchControl("trimWhitespace", "Trim trailing whitespace"),
            })}
          `,
        })}
      </div>
    </div>
  `;
}

function pageTerminal() {
  return `
    ${hero("terminal")}
    <div class="grid-2">
      ${card({
        title: "Shell",
        sub: "How integrated terminals are started for new workspaces.",
        iconName: "terminal",
        body: `
          ${toggleRow({
            title: "Default shell",
            desc: "Auto detect chooses the best shell for this platform.",
            control: selectControl("shell", ["Auto detect", "PowerShell 7", "Windows PowerShell", "Git Bash", "zsh", "bash"], "Default shell"),
          })}
          ${toggleRow({
            title: "Start directory",
            desc: "Where new terminals open relative to the project.",
            control: selectControl("terminalStart", ["Workspace root", "Current file folder", "Home folder"], "Start directory"),
          })}
          ${toggleRow({
            title: "Terminal environment",
            desc: "Environment variables passed to shells and tasks.",
            control: `<button type="button" class="btn sm" data-action="open-env">${icon("braces", 12)} Edit JSON</button>`,
          })}
        `,
      })}
      ${card({
        title: "Rendering",
        sub: "Text size, cursor and scrollback behavior.",
        iconName: "type",
        body: `
          ${toggleRow({
            title: "Terminal font",
            desc: "Monospace face used by the terminal and console.",
            control: selectControl("terminalFont", ["Cascadia Mono", "Cascadia Code", "Consolas", "JetBrains Mono"], "Terminal font"),
          })}
          ${toggleRow({
            title: "Font size",
            desc: "Size of terminal and console output.",
            control: stepper("terminalFontSize", "Terminal font size", 9, 20, 1, " px"),
          })}
          ${toggleRow({
            title: "Cursor style",
            desc: "Shape of the terminal cursor.",
            control: segmented("cursorStyle", ["Block", "Line", "Underline"], "Cursor style"),
          })}
          ${toggleRow({
            title: "Blinking cursor",
            desc: "Blink when the terminal has focus.",
            control: switchControl("terminalBlink", "Blinking cursor"),
          })}
          ${toggleRow({
            title: "Scrollback",
            desc: "Lines kept in memory for each terminal session.",
            control: selectControl("scrollback", [1000, 5000, 10000, 50000].map((n) => String(n)), "Scrollback"),
          })}
        `,
      })}
    </div>
    <div style="margin-top:16px">${card({
      title: "Integration",
      sub: "Connect terminals with editors and agent sessions.",
      iconName: "plug",
      body: `
        ${toggleRow({
          title: "Show terminal in Code console",
          desc: "Use the resizable Code Console drawer rather than a bottom terminal stack.",
          control: switchControl("terminalIntegrate", "Show terminal in Code console"),
        })}
        ${toggleRow({
          title: "Reveal terminal on process launch",
          desc: "Open the console when a task or agent starts a command.",
          control: switchControl("terminalReveal", "Reveal terminal on process launch"),
        })}
      `,
    })}</div>
  `;
}

const AGENTS = [
  { id: "scout", name: "Scout", role: "Bug triage & investigation", model: "Claude Opus 5.5", tone: "scout", status: "Ready", active: true },
  { id: "ci", name: "CI Watch", role: "Test & pipeline monitor", model: "Claude Sonnet 5", tone: "ci", status: "Ready", active: false },
  { id: "review", name: "Review buddy", role: "Pull request reviewer", model: "GPT-5.2", tone: "review", status: "Ready", active: false },
  { id: "release", name: "Release notes", role: "Changelog writer", model: "Claude Sonnet 5", tone: "release", status: "Ready", active: false },
  { id: "standup", name: "Standup", role: "Daily summary", model: "GPT-5.2 Mini", tone: "standup", status: "Ready", active: false },
  { id: "docs", name: "Docs helper", role: "Documentation & examples", model: "Local · Qwen 3", tone: "docs", status: "Ready", active: false },
];

function pageAgents() {
  const active = AGENTS.find((a) => a.active) || AGENTS[0];
  return `
    ${hero("agents")}
    <div class="stat-strip">
      <div class="stat"><span class="stat-icon">${icon("bot", 15)}</span><div><div class="stat-value">6 agents</div><div class="stat-label">Active in this workspace</div></div></div>
      <div class="stat"><span class="stat-icon mint">${icon("check", 15)}</span><div><div class="stat-value">2 running</div><div class="stat-label">No approvals waiting</div></div></div>
      <div class="stat"><span class="stat-icon blue">${icon("spark", 15)}</span><div><div class="stat-value">${state.agentParallel} max parallel</div><div class="stat-label">Global limit per workspace</div></div></div>
    </div>
    <div class="grid-2 wide-left">
      <div class="stack">
        ${card({
          title: "Agent roster",
          sub: "Select an agent to edit its configuration. Settings apply to this workspace.",
          iconName: "bot",
          meta: `<button type="button" class="btn sm" data-action="new-agent">${icon("plus", 12)} New agent</button>`,
          flush: true,
          body: `<div class="roster">${AGENTS.map(
            (agent) => `<button type="button" class="roster-row" style="width:100%;text-align:left" data-action="select-agent" data-value="${agent.id}"><span class="bot-avatar ${agent.tone}">${agent.name
              .slice(0, 1)
              .toUpperCase()}</span><span class="roster-main"><span class="roster-name-line"><span class="roster-name">${agent.name}</span>${
              agent.active ? `<span class="tag accent">Editing</span>` : ""
            }</span><span class="roster-desc">${agent.role}</span></span><span class="roster-model">${agent.model}</span><span class="status-dot"></span></button>`,
          ).join("")}</div>`,
        })}
        ${card({
          title: "Agent behavior",
          sub: "Defaults inherited by every agent unless overridden.",
          iconName: "sliders",
          body: `
            ${toggleRow({
              title: "Default agent",
              desc: "Used when you start a new conversation from the Composer.",
              control: selectControl("agentDefault", AGENTS.map((a) => a.name), "Default agent"),
            })}
            ${toggleRow({
              title: "Workspace isolation",
              desc: "Each parallel worker gets an isolated checkout.",
              control: selectControl("agentIsolation", ["Git worktree", "Shared workspace", "Read-only copy"], "Workspace isolation"),
            })}
            ${toggleRow({
              title: "Approval policy",
              desc: "When agents may run commands or change files without asking.",
              control: selectControl("agentApproval", ["Always ask", "Ask for risky actions", "Auto approve safe actions", "Never ask"], "Approval policy"),
            })}
            ${toggleRow({
              title: "Parallel workers",
              desc: "Maximum agents working at the same time.",
              control: stepper("agentParallel", "Parallel workers", 1, 8, 1),
            })}
            ${toggleRow({
              title: "Retry failed runs",
              desc: "Automatically retry transient model or tool failures.",
              control: stepper("agentRetry", "Retry failed runs", 0, 5, 1),
            })}
            ${toggleRow({
              title: "Budget per run",
              desc: "Pause the agent when a run reaches this spend.",
              control: selectControl("agentBudget", ["No limit", "$1.00", "$2.50", "$5.00"], "Budget per run"),
            })}
            ${toggleRow({
              title: "Run timeout",
              desc: "Stop an agent run that exceeds this duration.",
              control: stepper("agentTimeout", "Run timeout", 5, 60, 5, " m"),
            })}
          `,
        })}
      </div>
      <div class="stack">
        ${card({
          title: active.name,
          sub: active.role,
          iconName: "bot",
          meta: `<span class="tag mint">Ready</span>`,
          body: `
            ${toggleRow({
              title: "Display name",
              desc: "Shown in the Agents sidebar and on messages.",
              control: `<input class="text-input" type="text" value="${esc(active.name)}" aria-label="Agent display name" data-input="agentName" />`,
            })}
            ${toggleRow({
              title: "Model",
              desc: "Primary model for this agent's runs.",
              control: selectControl("agentModel", ["Claude Opus 5.5", "Claude Sonnet 5", "GPT-5.2", "GPT-5.2 Mini", "Local · Qwen 3"], "Agent model"),
            })}
            ${toggleRow({
              title: "Fallback model",
              desc: "Used when the primary model is unavailable.",
              control: selectControl("agentFallback", ["Automatic", "Claude Sonnet 5", "GPT-5.2", "Local · Qwen 3"], "Fallback model"),
            })}
            ${toggleRow({
              title: "Reasoning effort",
              desc: "How much planning the agent does before acting.",
              control: segmented("agentEffort", ["Low", "Medium", "High"], "Reasoning effort"),
            })}
            ${toggleRow({
              title: "Tool access",
              desc: "What this agent may do outside the conversation.",
              control: selectControl("agentTool", ["Read only", "Ask before changes", "Workspace write", "Full access"], "Tool access"),
            })}
            ${toggleRow({
              title: "Context window",
              desc: "Files and history included with each turn.",
              control: selectControl("agentContext", ["Workspace + open files", "Conversation only", "Entire workspace"], "Context window"),
            })}
            ${toggleRow({
              title: "Memory",
              desc: "Remember project conventions between sessions.",
              control: switchControl("agentMemory", "Memory"),
            })}
          `,
        })}
        ${card({
          title: "Instructions",
          sub: "Prepended to every conversation with this agent.",
          iconName: "braces",
          meta: `<span class="tag">AGENT.md</span>`,
          flush: true,
          body: `<div class="instructions"><div class="instructions-label"><span>System prompt</span><span class="tag mint">Saved</span></div><textarea aria-label="Agent instructions" data-input="agentInstructions" spellcheck="false">${esc(
            state.agentInstructions,
          )}</textarea></div>`,
        })}
        ${card({
          title: "Capabilities",
          sub: "Tools this agent can use without extra confirmation.",
          iconName: "plug",
          body: `<div class="permission-row"><div class="permission-copy"><div class="permission-name">Read workspace files</div><div class="permission-desc">Open source, config and docs inside Aurora.</div></div><span class="tag mint">Allowed</span></div><div class="permission-row"><div class="permission-copy"><div class="permission-name">Run tests and tasks</div><div class="permission-desc">Run build, test and lint commands in the workspace.</div></div><span class="tag accent">Ask first</span></div><div class="permission-row"><div class="permission-copy"><div class="permission-name">Create pull requests</div><div class="permission-desc">Push a branch and open a review in acme/web.</div></div><span class="tag accent">Ask first</span></div></div>`,
        })}
      </div>
    </div>
  `;
}

function pageModels() {
  return `
    ${hero("models")}
    <div class="grid-2 wide-left">
      <div class="stack">
        ${card({
          title: "Providers",
          sub: "Credentials are stored in the OS keychain and never leave this machine.",
          iconName: "plug",
          meta: `<button type="button" class="btn sm" data-action="add-provider">${icon("plus", 12)} Add provider</button>`,
          flush: true,
          body: `<div class="provider-list">${[
            { id: "providerAnthropic", mark: "AI", cls: "anthropic", name: "Anthropic", sub: "Claude Opus 5.5 · Sonnet 5", status: "Connected", dot: "" },
            { id: "providerOpenAI", mark: "OA", cls: "openai", name: "OpenAI", sub: "GPT-5.2 · GPT-5.2 Mini", status: "Connected", dot: "" },
            { id: "providerLocal", mark: "OL", cls: "local", name: "Ollama / local", sub: "Qwen 3 · Llama 4", status: "Not configured", dot: "muted" },
          ]
            .map(
              (p) => `<div class="provider"><span class="provider-mark ${p.cls}">${p.mark}</span><div class="provider-main"><div class="provider-name">${p.name}${state[p.id] ? "" : `<span class="tag">Off</span>`}</div><div class="provider-sub">${p.sub}</div></div><span class="provider-status"><span class="status-dot ${p.dot}"></span>${p.status}</span>${switchControl(p.id, p.name)}</div>`,
            )
            .join("")}</div>`,
        })}
        ${card({
          title: "Default routing",
          sub: "Choose how LUMINA picks a model for a new task.",
          iconName: "spark",
          body: `
            ${toggleRow({
              title: "Default model",
              desc: "Used by new chats when no agent is selected.",
              control: selectControl("providerAuto", ["Auto", "Claude Opus 5.5", "Claude Sonnet 5", "GPT-5.2", "Local · Qwen 3"], "Default model"),
            })}
            ${toggleRow({
              title: "Fallback on error",
              desc: "Retry with the next available provider when the first is unavailable.",
              control: switchControl("providerFallback", "Fallback on error"),
            })}
            ${toggleRow({
              title: "Send context to providers",
              desc: "Workspace path and selected file context may be included in requests.",
              control: switchControl("providerContext", "Send context to providers"),
            })}
          `,
        })}
      </div>
      <div class="stack">
        ${card({
          title: "Connected keys",
          sub: "Only the last four characters are ever shown.",
          iconName: "lock",
          body: `
            ${toggleRow({
              title: "Anthropic API key",
              desc: "sk-ant-••••••••••••8f21 · Added Dec 12, 2026",
              control: `<button type="button" class="btn sm" data-action="reveal">${icon("eye", 12)} Show</button>`,
            })}
            ${toggleRow({
              title: "OpenAI API key",
              desc: "sk-proj-••••••••••••2c90 · Added Dec 12, 2026",
              control: `<button type="button" class="btn sm" data-action="reveal">${icon("eye", 12)} Show</button>`,
            })}
            ${toggleRow({
              title: "Local endpoint",
              desc: "http://localhost:11434 · Running",
              control: `<span class="tag mint">Connected</span>`,
            })}
          `,
        })}
        ${card({
          title: "Model catalog",
          sub: "Available models from connected providers.",
          iconName: "layers",
          body: `<div class="kv-list" style="padding:0"><div class="kv-row"><span class="kv-key">Claude Opus 5.5</span><span class="tag accent">High capability</span></div><div class="kv-row"><span class="kv-key">Claude Sonnet 5</span><span class="tag">Balanced</span></div><div class="kv-row"><span class="kv-key">GPT-5.2</span><span class="tag accent">High capability</span></div><div class="kv-row"><span class="kv-key">GPT-5.2 Mini</span><span class="tag">Fast</span></div><div class="kv-row"><span class="kv-key">Qwen 3 · Local</span><span class="tag blue">Private</span></div></div>`,
        })}
      </div>
    </div>
  `;
}

function pagePermissions() {
  const rows = [
    { title: "File access", desc: "Read and write files outside the open workspace.", control: selectControl("permFiles", ["Ask", "Allow", "Block"], "File access") },
    { title: "Terminal commands", desc: "Run shell commands initiated by an agent or plugin.", control: selectControl("permTerminal", ["Ask", "Allow", "Block"], "Terminal commands") },
    { title: "Network requests", desc: "Allow tools and MCP servers to reach the internet.", control: selectControl("permNetwork", ["Ask", "Allow", "Block"], "Network requests") },
    { title: "Secrets & environment", desc: "Read environment variables, keychain entries and .env files.", control: selectControl("permSecrets", ["Always ask", "Ask for workspace secrets", "Allow"], "Secrets and environment") },
    { title: "Plugin access", desc: "What plugin-provided services may touch on this machine.", control: selectControl("permPlugins", ["Workspace only", "Ask every time", "Full access"], "Plugin access") },
  ];
  return `
    ${hero("permissions")}
    <div class="grid-2 wide-left">
      <div class="stack">
        ${card({
          title: "Agent & tool permissions",
          sub: "Deny by default. Changes take effect on the next tool call.",
          iconName: "shield",
          body: rows.map((r) => toggleRow(r)).join(""),
          note: "Agents can never modify files outside the workspace unless you allow it here or approve a single request.",
        })}
        ${card({
          title: "Workspace trust",
          sub: "Aurora / main is trusted for this session.",
          iconName: "folder",
          meta: `<span class="tag mint">Trusted</span>`,
          body: `
            ${toggleRow({
              title: "Trust this workspace",
              desc: "Allow agents, tasks and plugins to run automatically in Aurora.",
              control: `<button type="button" class="btn sm" data-action="trust">Manage trust</button>`,
            })}
            ${toggleRow({
              title: "Protected folders",
              desc: "Never allow edits in .git, secrets or build output.",
              control: `<span class="tag">.git · secrets · dist</span>`,
            })}
          `,
        })}
      </div>
      <div class="stack">
        ${card({
          title: "Clipboard & sharing",
          sub: "Control what leaves the IDE when you copy or share.",
          iconName: "link",
          body: `
            ${toggleRow({ title: "Allow clipboard read", desc: "Let agents read copied text when you paste into a thread.", control: switchControl("permClipboard", "Allow clipboard read") })}
            ${toggleRow({ title: "Include clipboard history", desc: "Make recent copies available to agents.", control: switchControl("permClipboardHistory", "Include clipboard history") })}
            ${toggleRow({ title: "Share diagnostics", desc: "Attach a redacted workspace summary to bug reports.", control: switchControl("telemetryAdvanced", "Share diagnostics") })}
          `,
        })}
        ${card({
          title: "Audit log",
          sub: "Every permission decision is recorded locally.",
          iconName: "timer",
          body: `
            ${toggleRow({ title: "Record approvals", desc: "Keep a log of allowed and denied actions.", control: switchControl("permAudit", "Record approvals") })}
            ${toggleRow({ title: "Keep history for", desc: "Older entries are removed automatically.", control: selectControl("permRetention", ["7 days", "30 days", "90 days", "Forever"], "Keep history for") })}
          `,
        })}
      </div>
    </div>
  `;
}

function pageShortcuts() {
  const shortcuts = [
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
  return `
    ${hero("shortcuts")}
    <div class="grid-2 wide-left">
      ${card({
        title: "Keyboard shortcuts",
        sub: "Click a shortcut to record a new key combination.",
        iconName: "keyboard",
        meta: `<button type="button" class="btn sm" data-action="reset-shortcuts">${icon("rotate", 12)} Reset all</button>`,
        flush: true,
        body: `<table class="shortcut-table"><tbody>${shortcuts
          .map(
            ([action, scope, keys]) =>
              `<tr><td><div class="shortcut-action">${action}</div><div class="shortcut-scope">${scope}</div></td><td><div class="shortcut-keys">${keys
                .map((k) => `<kbd class="keycap">${k}</kbd>`)
                .join("")}</div></td></tr>`,
          )
          .join("")}</tbody></table>`,
      })}
      <div class="stack">
        ${card({
          title: "Keymap",
          sub: "Choose a baseline before customizing keys.",
          iconName: "keyboard",
          body: `
            ${toggleRow({ title: "Preset", desc: "Start from a familiar keymap.", control: selectControl("keymap", ["LUMINA", "VS Code", "JetBrains", "Vim"], "Keymap") })}
            ${toggleRow({ title: "Conflicts", desc: "What happens when a key is already bound.", control: selectControl("keymapConflict", ["Warn", "Replace", "Block"], "Conflict handling") })}
            ${toggleRow({ title: "Show shortcut hints", desc: "Show keys beside commands and tooltips.", control: switchControl("showHints", "Show shortcut hints") })}
          `,
        })}
        ${card({
          title: "Quick reference",
          sub: "Most-used pairs in the LUMINA shell.",
          iconName: "info",
          body: `<div class="kv-list" style="padding:0"><div class="kv-row"><span class="kv-key">Switch mode</span><span class="kv-val">Ctrl 1 · 2 · 3</span></div><div class="kv-row"><span class="kv-key">Toggle console</span><span class="kv-val">Ctrl J</span></div><div class="kv-row"><span class="kv-key">Search settings</span><span class="kv-val">Ctrl K</span></div><div class="kv-row"><span class="kv-key">Back to workspace</span><span class="kv-val">Esc</span></div></div>`,
        })}
      </div>
    </div>
  `;
}

function pageAdvanced() {
  return `
    ${hero("advanced")}
    <div class="grid-2 wide-left">
      <div class="stack">
        ${card({
          title: "Diagnostics",
          sub: "Details used when reporting a problem.",
          iconName: "chip",
          body: `
            ${toggleRow({ title: "Log level", desc: "More verbose logs are useful for debugging.", control: selectControl("logLevel", ["Info", "Debug", "Trace", "Warn"], "Log level") })}
            ${toggleRow({ title: "Hardware acceleration", desc: "Use GPU compositing for the Tauri window.", control: switchControl("hardwareAccel", "Hardware acceleration") })}
            ${toggleRow({ title: "Export diagnostics", desc: "Bundle redacted logs and system information.", control: `<button type="button" class="btn sm" data-action="diagnostics">${icon("file", 12)} Export</button>` })}
          `,
        })}
        ${card({
          title: "Network",
          sub: "How LUMINA reaches update, model and registry services.",
          iconName: "globe",
          body: `
            ${toggleRow({ title: "Proxy", desc: "Override the system proxy for outbound requests.", control: selectControl("proxy", ["System", "None", "Manual"], "Proxy") })}
            ${toggleRow({ title: "Custom proxy URL", desc: "http:// or socks5:// endpoint used for all requests.", control: `<input class="text-input mono" type="text" value="http://localhost:7890" aria-label="Custom proxy URL" />` })}
          `,
        })}
      </div>
      <div class="stack">
        ${card({
          title: "Data & cache",
          sub: "Where LUMINA keeps local state.",
          iconName: "layers",
          body: `
            ${toggleRow({ title: "Cache location", desc: "Model metadata, extension downloads and indexes.", control: `<span class="kv-val">${esc(state.cachePath)}</span>` })}
            ${toggleRow({ title: "Clear cache", desc: "Remove cached model data and extension artifacts. Workspaces are not touched.", control: `<button type="button" class="btn sm" data-action="clear-cache">Clear</button>` })}
          `,
        })}
        ${card({
          title: "Danger zone",
          sub: "These actions cannot be undone.",
          iconName: "trash",
          body: `<div class="danger-zone" style="padding:0 17px 16px"><div class="danger-row"><div><div class="danger-title">Reset all settings</div><div class="danger-desc">Return every page to LUMINA defaults. Your projects stay in place.</div></div><button type="button" class="btn sm danger" data-action="reset-all">${icon("rotate", 12)} Reset all</button></div></div>`,
        })}
        ${card({
          title: "About LUMINA",
          sub: "Aurora workspace · macOS / Windows desktop",
          iconName: "info",
          body: `<div class="kv-list" style="padding:0"><div class="kv-row"><span class="kv-key">Version</span><span class="kv-val">0.1.0</span></div><div class="kv-row"><span class="kv-key">Protocol</span><span class="kv-val">lumina-protocol v1</span></div><div class="kv-row"><span class="kv-key">Core</span><span class="kv-val">Rust · Tauri 2</span></div><div class="kv-row"><span class="kv-key">Build</span><span class="kv-val">2026.12.16</span></div></div>`,
        })}
      </div>
    </div>
  `;
}

const PAGE_RENDERERS = {
  general: pageGeneral,
  appearance: pageAppearance,
  editor: pageEditor,
  terminal: pageTerminal,
  agents: pageAgents,
  models: pageModels,
  permissions: pagePermissions,
  shortcuts: pageShortcuts,
  advanced: pageAdvanced,
};

/* ---------------------------------------------------------------- Shell */

function renderNav() {
  const nav = document.getElementById("rail-nav");
  const query = railQuery.trim().toLowerCase();
  const groups = NAV.map((group) => {
    const items = group.items.filter((item) => !query || item.label.toLowerCase().includes(query));
    return { ...group, items };
  }).filter((group) => group.items.length);

  if (!groups.length) {
    nav.innerHTML = `<div class="rail-empty">No settings match “${esc(railQuery)}”. Try “theme”, “agent” or “font”.</div>`;
    return;
  }

  nav.innerHTML = groups
    .map(
      (group) => `<div class="rail-group"><div class="rail-group-label">${group.group}</div>${group.items
        .map(
          (item) => `<button type="button" class="rail-item ${item.id === currentPage ? "is-active" : ""}" data-page-link="${item.id}" aria-current="${
            item.id === currentPage ? "page" : "false"
          }"><span class="rail-item-icon">${icon(item.icon, 15)}</span><span class="rail-item-label">${esc(
            item.label,
          )}</span>${item.meta ? `<span class="rail-item-meta">${item.meta}</span>` : ""}</button>`,
        )
        .join("")}</div>`,
    )
    .join("");
}

function renderPage() {
  const meta = PAGE_META[currentPage];
  document.getElementById("settings-window").dataset.page = currentPage;
  document.getElementById("crumb-current").textContent = meta.title;
  document.getElementById("page").innerHTML = PAGE_RENDERERS[currentPage]();
  document.getElementById("page-scroll").scrollTop = 0;
}

function render() {
  applyAppearance();
  renderNav();
  renderPage();
}

function applyFixes() {
  document.getElementById("rail-search-icon").innerHTML = icon("search", 14, 1.7);
  document.getElementById("ws-caret").innerHTML = icon("chevronDown", 12, 1.7);
  document.getElementById("crumb-sep").innerHTML = icon("chevronRight", 12, 1.7);
  document.getElementById("save-icon").innerHTML = icon("check", 12, 2);
  document.getElementById("back-icon").innerHTML = icon("arrowLeft", 13, 1.7);
}

function navigate(page) {
  if (!PAGE_META[page]) return;
  currentPage = page;
  render();
  document.getElementById("page-scroll").scrollTop = 0;
}

document.addEventListener("click", (event) => {
  const pageLink = event.target.closest("[data-page-link]");
  if (pageLink) {
    navigate(pageLink.dataset.pageLink);
    return;
  }

  const action = event.target.closest("[data-action]");
  if (action) {
    const value = action.dataset.value;
    switch (action.dataset.action) {
      case "back":
        showToast("Back to workspace · Esc");
        break;
      case "done":
        showToast("Settings saved · Back to workspace");
        break;
      case "reset":
        showToast("Reset to the saved values for this page");
        break;
      case "reset-all":
        state = { ...DEFAULT_STATE };
        render();
        showToast("All settings restored to LUMINA defaults");
        break;
      case "check-updates":
        showToast("LUMINA 0.1.0 is up to date");
        break;
      case "export":
        showToast("Settings exported as lumina-settings.json");
        break;
      case "set-accent":
        state.accent = value;
        render();
        showToast(`Accent set to ${value}`);
        break;
      case "set-theme":
        state.theme = value;
        render();
        showToast(`Theme set to ${value}`);
        break;
      case "set-density":
        state.density = value;
        render();
        showToast(`Density set to ${value}`);
        break;
      case "select-agent":
        AGENTS.forEach((agent) => (agent.active = agent.id === value));
        render();
        break;
      case "new-agent":
        showToast("New agent dialog · name, model and instructions");
        break;
      case "reveal":
        showToast("Key hidden. Use the OS keychain to rotate credentials.");
        break;
      case "add-provider":
        showToast("Connect Anthropic, OpenAI, Azure or a local endpoint");
        break;
      case "open-env":
        showToast("Environment variables open in a JSON editor");
        break;
      case "trust":
        showToast("Aurora / main is trusted for this workspace");
        break;
      case "clear-cache":
        showToast("Cache cleared · 412 MB freed");
        break;
      case "diagnostics":
        showToast("Diagnostics bundle ready to save");
        break;
      case "reset-shortcuts":
        showToast("Shortcuts restored to LUMINA defaults");
        break;
      case "show-hints":
        state.showHints = !state.showHints;
        render();
        break;
      default:
        break;
    }
    return;
  }

  const sw = event.target.closest("[data-switch]");
  if (sw) {
    const key = sw.dataset.switch;
    const next = !state[key];
    setState({ [key]: next }, next ? "Enabled" : "Disabled");
    return;
  }

  const seg = event.target.closest("[data-seg]");
  if (seg) {
    const key = seg.dataset.seg;
    setState({ [key]: seg.dataset.value });
    return;
  }

  const step = event.target.closest("[data-step]");
  if (step) {
    const key = step.dataset.step;
    const dir = Number(step.dataset.dir);
    const inc = Number(step.dataset.inc);
    const min = Number(step.dataset.min);
    const max = Number(step.dataset.max);
    const next = Math.min(max, Math.max(min, Number(state[key]) + dir * inc));
    if (next !== state[key]) setState({ [key]: next });
    return;
  }
});

document.addEventListener("change", (event) => {
  const select = event.target.closest("[data-select]");
  if (select) {
    const key = select.dataset.select;
    const numericKeys = new Set(["scrollback"]);
    setState({ [key]: numericKeys.has(key) ? Number(select.value) : select.value });
    return;
  }
  const range = event.target.closest("[data-range]");
  if (range) {
    const key = range.dataset.range;
    const onInput = range.dataset.oninput;
    const value = Number(range.value);
    applyRangeValue(key, value, onInput);
  }
});

document.addEventListener("input", (event) => {
  const range = event.target.closest("[data-range]");
  if (!range) return;
  if (range.dataset.oninput !== "brightness") return;
  applyRangeValue(range.dataset.range, Number(range.value), range.dataset.oninput);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    showToast("Back to workspace · Esc");
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    document.getElementById("rail-search").focus();
  }
});

document.getElementById("rail-search").addEventListener("input", (event) => {
  railQuery = event.target.value;
  renderNav();
});

function applyRangeValue(key, value, apply) {
  state[key] = value;
  if (apply === "brightness") {
    document.documentElement.style.setProperty("--settings-brightness", String(value / 100));
    const wrap = document.querySelector("[data-range='brightness']")?.closest(".slider-wrap");
    if (wrap) {
      const input = wrap.querySelector("input");
      const label = wrap.querySelector(".slider-value");
      if (input) {
        const fill = ((value - 80) / 40) * 100;
        input.style.setProperty("--fill", `${Math.max(0, Math.min(100, fill))}%`);
      }
      if (label) label.textContent = `${value}%`;
    }
    return;
  }
  render();
}

applyFixes();
render();
