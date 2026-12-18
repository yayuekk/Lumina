import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const PORT = Number(process.env.LUMINA_VERIFY_PORT || 9334);
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const WORKSPACE = join(ROOT, "artifacts", "test-workspace");
const HELLO = join(WORKSPACE, "src", "hello.ts");
const ORCH_REPO = join(ROOT, "artifacts", `orch-worktree-${Date.now()}`);
const ORCH_EXTERNAL = join(ROOT, "artifacts", `orch-external-worktree-${Date.now()}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

mkdirSync(join(WORKSPACE, "src"), { recursive: true });
writeFileSync(
  HELLO,
  `export async function greet(name: string) {\n  return \`Hello, \${name}!\`;\n}\n`,
  "utf8",
);
writeFileSync(
  join(WORKSPACE, "notes.md"),
  "# Test Workspace\n\nA small workspace used to verify the Tauri core bridge.\n",
  "utf8",
);
writeFileSync(
  join(WORKSPACE, "package.json"),
  `{\n  "name": "lumina-test-workspace",\n  "private": true\n}\n`,
  "utf8",
);
mkdirSync(ORCH_REPO, { recursive: true });
writeFileSync(join(ORCH_REPO, "README.md"), "# Orchestrate Tauri test\n", "utf8");
execFileSync("git", ["-C", ORCH_REPO, "init", "-q"]);
execFileSync("git", ["-C", ORCH_REPO, "add", "README.md"]);
execFileSync("git", [
  "-C",
  ORCH_REPO,
  "-c",
  "user.name=Lumina Test",
  "-c",
  "user.email=test@lumina.local",
  "commit",
  "-q",
  "-m",
  "initial",
]);
execFileSync("git", ["-C", ORCH_REPO, "branch", "feature/existing"]);
execFileSync("git", ["-C", ORCH_REPO, "worktree", "add", "-q", "-b", "external/review", ORCH_EXTERNAL]);

async function waitForTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = targets.find((item) => item.type === "page" && item.url.startsWith("http://tauri.localhost"));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // Wait for WebView2.
    }
    await sleep(100);
  }
  throw new Error("Tauri WebView2 DevTools endpoint not found");
}

const ws = new WebSocket(await waitForTarget());
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});

let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (!msg.id || !pending.has(msg.id)) return;
  const { resolve, reject } = pending.get(msg.id);
  pending.delete(msg.id);
  if (msg.error) reject(new Error(msg.error.message));
  else resolve(msg.result);
});

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "Evaluation failed");
  }
  return result.result.value;
}

async function waitFor(expression, timeout = 6000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await evaluate(`Boolean(${expression})`)) return;
    } catch (error) {
      if (!/Inspected target navigated or closed|Execution context was destroyed/i.test(String(error?.message || error))) {
        throw error;
      }
    }
    await sleep(80);
  }
  throw new Error(`Timed out waiting for: ${expression}`);
}

async function clickByText(selector, text) {
  const ok = await evaluate(`(() => {
    const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent.includes(${JSON.stringify(text)}));
    if (!node) return false;
    node.click();
    return true;
  })()`);
  if (!ok) throw new Error(`Unable to click ${selector}: ${text}`);
  await sleep(100);
}

async function switchModeViaSettings(mode) {
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  const ok = await evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(`[data-mode-choice="${mode}"]`)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!ok) throw new Error(`Mode choice ${mode} unavailable`);
  await sleep(220);
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  await sleep(280);
}

async function switchAgentProvider(label) {
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"agents\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'agents'");
  const ok = await evaluate(`(() => {
    const group = [...document.querySelectorAll('.settings-overlay .segmented')].find((node) => node.getAttribute('aria-label') === 'Agent provider');
    const button = [...(group?.querySelectorAll('button') ?? [])].find((node) => node.textContent.includes(${JSON.stringify(label)}));
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!ok) throw new Error(`Agent provider ${label} unavailable`);
  await sleep(700);
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  await sleep(320);
}

let initialSettings = null;
let initialOrchestrateSelection = null;
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` :: ${detail}`}`);
}

try {
  await send("Runtime.enable");
  await waitFor("document.querySelector('.app-shell')");
  await sleep(350);

  // Make permission checks deterministic across repeated runs, then restore the
  // caller's settings when the verification finishes.
  const settingsResponse = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsGet' } })");
  initialSettings = settingsResponse?.data ?? null;
  initialOrchestrateSelection = await evaluate("({ topic: localStorage.getItem('lumina.orchestrate.topic'), branch: localStorage.getItem('lumina.orca.branch'), closed: localStorage.getItem('lumina.orca.closedSessions.v1') })");
  if (initialSettings) {
    const testProfiles = (initialSettings.agent.providerProfiles ?? []).map((profile) => {
      if (profile.provider === "codex") {
        return {
          ...profile,
          enabled: true,
          executable: "",
          arguments: [],
          environment: [],
          configDir: "",
          defaultModel: "",
          permissionMode: "requestApproval",
        };
      }
      if (profile.provider === "claude") {
        return {
          ...profile,
          enabled: true,
          executable: "",
          arguments: [],
          environment: [],
          configDir: "",
          defaultModel: "",
          permissionMode: "manual",
        };
      }
      return profile;
    });
    const testSettings = {
      ...initialSettings,
      layout: {
        ...initialSettings.layout,
        leftWidth: 340,
        rightWidth: 510,
        projectsHeight: 40,
        composerHeight: 96,
        replyHeight: 88,
        consoleHeight: 190,
      },
      agent: {
        ...initialSettings.agent,
        provider: "codex",
        codexPermissionMode: "requestApproval",
        claudePermissionMode: "manual",
        ...(testProfiles.length > 0 ? { providerProfiles: testProfiles } : {}),
      },
      orchestrate: {
        ...(initialSettings.orchestrate ?? {}),
        projectRoots: [ORCH_REPO],
        selectedProjectRoot: ORCH_REPO,
      },
      general: {
        ...initialSettings.general,
        language: "English",
      },
    };
    await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsSet', params: { settings: ${JSON.stringify(testSettings)} } } })`);
    await evaluate("localStorage.removeItem('lumina.orchestrate.topic'); localStorage.removeItem('lumina.orca.branch'); localStorage.removeItem('lumina.orca.closedSessions.v1'); true");
    await evaluate("window.__luminaVerifyReloadMarker = true; true");
    await send("Page.reload");
    await waitFor("window.__luminaVerifyReloadMarker !== true && document.querySelector('.app-shell') && document.querySelector('.section-workspace')?.textContent?.includes('test-workspace') && document.querySelectorAll('.tree-row').length > 0");
    await sleep(300);
  }

  const runtime = await evaluate(`(() => ({
    tauri: Boolean(window.__TAURI_INTERNALS__),
    hasConsoleDrawer: Boolean(document.querySelector('.console-drawer')),
    workspaceLabel: document.querySelector('.section-workspace')?.textContent?.trim() || '',
    rows: [...document.querySelectorAll('.tree-row')].map((row) => row.textContent.trim())
  }))()`);
  check("runs inside Tauri WebView", runtime.tauri, JSON.stringify(runtime));
  check("starts without an open terminal drawer", !runtime.hasConsoleDrawer, String(runtime.hasConsoleDrawer));
  check("core opens workspace from CLI argument", runtime.workspaceLabel.includes("test-workspace / main") && runtime.rows.some((row) => row.includes("src")), JSON.stringify(runtime));
  const runtimeDetection = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'agentDetectRuntime', params: { provider: 'codex' } } })");
  check(
    "Orca agent setup detects the configured local runtime through Rust core",
    runtimeDetection?.kind === "agentRuntime" &&
      runtimeDetection.data?.provider === "codex" &&
      runtimeDetection.data?.label === "Codex" &&
      runtimeDetection.data?.configuredCommand === "codex" &&
      (runtimeDetection.data?.available
        ? Boolean(runtimeDetection.data?.resolvedPath)
        : Boolean(runtimeDetection.data?.error)),
    JSON.stringify(runtimeDetection),
  );
  const nativeRuntimeDetection = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'agentDetectRuntime', params: { provider: 'hermes' } } })");
  check(
    "Hermes detection uses its native command instead of Codex",
    nativeRuntimeDetection?.kind === "agentRuntime" &&
      nativeRuntimeDetection.data?.provider === "hermes" &&
      nativeRuntimeDetection.data?.label === "Hermes" &&
      nativeRuntimeDetection.data?.configuredCommand === "hermes" &&
      (nativeRuntimeDetection.data?.available
        ? Boolean(nativeRuntimeDetection.data?.resolvedPath)
        : String(nativeRuntimeDetection.data?.error || "").includes("Hermes")),
    JSON.stringify(nativeRuntimeDetection),
  );

  const codeChrome = await evaluate(`(() => ({
    topBarControls: Boolean(document.querySelector('.filebar-controls.code-compile-toolbar')),
    runButton: Boolean(document.querySelector('.filebar-controls .run-button')),
    hasViewSegment: Boolean(document.querySelector('.filebar-controls .segmented-control')),
    debugButtons: document.querySelectorAll('.filebar-controls .debug-tool').length,
    detailTabs: document.querySelectorAll('.detail-tab').length,
    emptyChat: Boolean(document.querySelector('.claude-new-chat')),
    emptyProvider: document.querySelector('.claude-new-chat')?.getAttribute('data-provider') || '',
    emptyIcon: Boolean(document.querySelector('.claude-new-chat [data-provider="codex"]')),
    detailChatStyle: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '',
    claudeTimeline: Boolean(document.querySelector('.claude-timeline')),
    replyCodex: Boolean(document.querySelector('.reply-card.is-codex')),
    staleItems: document.querySelectorAll('.claude-user-bubble, .claude-tool-card, .claude-change-file').length,
    replyModelControl: Boolean(document.querySelector('.reply-model-control .codex-model-trigger')),
    replyPermissionControl: Boolean(document.querySelector('.reply-permission-control .permission-trigger')),
    replyPermissionMode: document.querySelector('.reply-permission-control')?.getAttribute('data-permission-mode') || '',
    rightDetailToolbar: Boolean(document.querySelector('.code-detail-toolbar'))
  }))()`);
  check(
    "Code top bar owns Run/debug controls and detail opens as a clean Codex chat",
    codeChrome.topBarControls && codeChrome.runButton && !codeChrome.hasViewSegment && codeChrome.debugButtons >= 5 && codeChrome.detailTabs === 0 && !codeChrome.rightDetailToolbar && codeChrome.emptyChat && codeChrome.emptyProvider === "codex" && codeChrome.emptyIcon && codeChrome.detailChatStyle === "codex" && !codeChrome.claudeTimeline && codeChrome.replyCodex && codeChrome.staleItems === 0 && codeChrome.replyModelControl && codeChrome.replyPermissionControl && codeChrome.replyPermissionMode === "requestApproval",
    JSON.stringify(codeChrome),
  );

  await evaluate("document.querySelector('.reply-model-control .codex-model-trigger')?.click(); true");
  await waitFor("document.querySelector('.codex-model-popover')");
  const codeModelControl = await evaluate("(() => { const popover = document.querySelector('.codex-model-popover'); return { custom: Boolean(popover?.querySelector('.codex-custom-model input')), slider: Boolean(popover?.querySelector('.codex-effort-slider')), efforts: popover?.querySelectorAll('.codex-effort-labels button').length || 0, parent: popover?.parentElement === document.body, zIndex: Number(popover ? getComputedStyle(popover).zIndex : 0) }; })()");
  check("Code AI input exposes portaled model/custom-model and reasoning effort controls in Tauri", codeModelControl.custom && codeModelControl.slider && codeModelControl.efforts >= 2 && codeModelControl.parent && codeModelControl.zIndex >= 4000, JSON.stringify(codeModelControl));
  await evaluate("document.querySelector('.reply-model-control .codex-model-trigger')?.click(); true");
  await sleep(100);

  await evaluate("document.querySelector('.sidebar-toggle')?.click(); true");
  await waitFor("document.querySelector('.app-shell')?.classList.contains('is-left-collapsed')");
  const leftToggle = await evaluate("(() => ({ left: document.querySelector('.app-shell')?.classList.contains('is-left-collapsed'), right: document.querySelector('.detail-column')?.classList.contains('is-collapsed'), visible: document.querySelector('.sidebar-toggle')?.getBoundingClientRect().width > 0 }))()");
  check("left sidebar toggle controls the left sidebar and stays visible", leftToggle.left && !leftToggle.right && leftToggle.visible, JSON.stringify(leftToggle));
  await evaluate("document.querySelector('.sidebar-toggle')?.click(); true");
  await waitFor("!document.querySelector('.app-shell')?.classList.contains('is-left-collapsed')");

  await evaluate("document.querySelector('.detail-collapse')?.click(); true");
  await waitFor("document.querySelector('.detail-restore-rail')");
  const rightToggle = await evaluate("(() => ({ collapsed: document.querySelector('.detail-column')?.classList.contains('is-collapsed'), railWidth: document.querySelector('.detail-restore-rail')?.getBoundingClientRect().width || 0 }))()");
  check("right sidebar collapse leaves a visible restore control", rightToggle.collapsed && rightToggle.railWidth >= 40, JSON.stringify(rightToggle));
  await evaluate("document.querySelector('.detail-restore-rail')?.click(); true");
  await waitFor("document.querySelector('.detail-panel') && !document.querySelector('.detail-column')?.classList.contains('is-collapsed')");

  await clickByText(".tree-row", "src");
  await waitFor("[...document.querySelectorAll('.tree-row')].some((row) => row.textContent.includes('hello.ts'))");
  await clickByText(".tree-row", "hello.ts");
  await waitFor("document.querySelector('.filebar-name')?.textContent?.trim() === 'hello.ts'");
  const opened = await evaluate(`(() => ({
    file: document.querySelector('.filebar-name')?.textContent?.trim(),
    tab: document.querySelector('.editor-tab.is-active .editor-tab-name')?.textContent?.trim(),
    path: document.querySelector('.filebar-path')?.textContent?.trim(),
    content: document.querySelector('.cm-content')?.textContent || ''
  }))()`);
  check("real file opens through Rust core", opened.file === "hello.ts" && opened.tab === "hello.ts" && opened.content.includes("export async function greet"), JSON.stringify({ file: opened.file, tab: opened.tab, path: opened.path }));

  await clickByText(".tree-row", "notes.md");
  await waitFor("document.querySelector('.editor-tab.is-active .editor-tab-name')?.textContent?.trim() === 'notes.md'");
  const twoTabs = await evaluate("[...document.querySelectorAll('.editor-tab .editor-tab-name')].map((tab) => tab.textContent.trim())");
  check("opening a second real file adds a tab", twoTabs.length === 2 && twoTabs.includes("hello.ts") && twoTabs.includes("notes.md"), JSON.stringify(twoTabs));
  await evaluate(`(() => {
    const tab = [...document.querySelectorAll('.editor-tab')].find((node) => node.textContent.includes('notes.md'));
    tab?.querySelector('.editor-tab-close')?.click();
    return true;
  })()`);
  await waitFor("document.querySelectorAll('.editor-tab').length === 1");
  const afterClose = await evaluate(`(() => ({
    tabs: [...document.querySelectorAll('.editor-tab .editor-tab-name')].map((tab) => tab.textContent.trim()),
    active: document.querySelector('.editor-tab.is-active .editor-tab-name')?.textContent?.trim()
  }))()`);
  check("closing a real tab returns to the previous file", afterClose.tabs.length === 1 && afterClose.tabs[0] === "hello.ts" && afterClose.active === "hello.ts", JSON.stringify(afterClose));

  await evaluate("document.querySelector('.cm-content').focus(); true");
  await send("Input.insertText", { text: "\n// tauri integration check" });
  await sleep(300);
  await waitFor("(document.querySelector('.filebar-edited')?.textContent?.trim() || '').length > 0");
  const typed = await evaluate("document.querySelector('.cm-content')?.textContent || ''");
  check("edits sync into dirty state", typed.includes("tauri integration check"), "unsaved");

  await evaluate("document.querySelector('.tabbar-more')?.click(); true");
  await waitFor("document.querySelector('.tabbar-menu')");
  await evaluate("(() => { const button = [...document.querySelectorAll('.tabbar-menu button')].find((el) => el.querySelector('kbd')?.textContent?.trim() === 'Ctrl S'); button?.click(); return Boolean(button); })()");
  await waitFor("(document.querySelector('.toast')?.textContent || '').includes('Saved hello.ts')", 5000);
  await sleep(250);
  const disk = readFileSync(HELLO, "utf8");
  check("Ctrl/menu save writes through Rust core", disk.includes("tauri integration check"), disk.slice(-80));
  const savedUi = await evaluate("document.querySelector('.filebar-edited')?.textContent?.trim() || ''");
  check("saved tab clears dirty label", savedUi === "", savedUi);

  await switchModeViaSettings("agent");
  await waitFor("document.querySelector('.agent-pane.is-active')");
  const agentTab = await evaluate("document.querySelector('.workspace-mode-tab')?.textContent?.trim()");
  check("Settings mode switch opens the Agent workspace tab", agentTab === "Agent", agentTab || "");
  const agentChrome = await evaluate(`(() => ({
    providersInSidebar: Boolean(document.querySelector('.codex-provider-switch')),
    projectGroups: document.querySelectorAll('.codex-project-group').length,
    addProject: Boolean(document.querySelector('.codex-add-project')),
    detailTabs: [...document.querySelectorAll('.detail-tab span')].map((node) => node.textContent.trim()),
    collapseButton: Boolean(document.querySelector('.detail-collapse')),
    hasComposer: Boolean(document.querySelector('.composer-band')),
    hasReply: Boolean(document.querySelector('.reply-area')),
    emptyChat: Boolean(document.querySelector('.agent-codex-empty')),
    emptyProvider: document.querySelector('.agent-codex-empty [data-provider]')?.getAttribute('data-provider') || '',
    permissionMode: document.querySelector('.composer-permission-control')?.getAttribute('data-permission-mode') || ''
  }))()`);
  const detailTabsOk = agentChrome.detailTabs.length === 2 && (agentChrome.detailTabs[0] === "Changes" || agentChrome.detailTabs[0] === "变更") && (agentChrome.detailTabs[1] === "Terminal" || agentChrome.detailTabs[1] === "终端");
  check("Agent mode removes sidebar chrome and centers only Changes/Terminal", !agentChrome.providersInSidebar && agentChrome.projectGroups >= 1 && agentChrome.addProject && detailTabsOk && agentChrome.collapseButton && agentChrome.hasComposer && !agentChrome.hasReply, JSON.stringify(agentChrome));
  check("Agent mode opens a clean provider chat with permission selector", agentChrome.emptyChat && agentChrome.emptyProvider === "codex" && agentChrome.permissionMode === "requestApproval", JSON.stringify({ emptyChat: agentChrome.emptyChat, emptyProvider: agentChrome.emptyProvider, permissionMode: agentChrome.permissionMode }));

  await evaluate("document.querySelector('.composer-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  const codexPermissionOptions = await evaluate("[...document.querySelectorAll('.permission-option')].map((node) => node.getAttribute('data-permission-option'))");
  check("Codex exposes request, approve-for-me and full-access modes in Tauri", JSON.stringify(codexPermissionOptions) === JSON.stringify(["requestApproval", "approveForMe", "fullAccess"]), JSON.stringify(codexPermissionOptions));
  await evaluate("document.querySelector('.permission-option[data-permission-option=\"approveForMe\"]')?.click(); true");
  await sleep(260);
  const codexPermissionSettings = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsGet' } })");
  check("Codex permission selection persists through Rust core", codexPermissionSettings?.data?.agent?.codexPermissionMode === "approveForMe", JSON.stringify(codexPermissionSettings?.data?.agent?.codexPermissionMode));

  await switchAgentProvider("Claude");
  await waitFor("document.querySelector('.codex-model-trigger-name')?.textContent?.toLowerCase().includes('claude') || document.querySelector('.agent-codex-empty p')?.textContent?.includes('Claude')", 8000);
  const claudeTauri = await evaluate("(() => ({ label: document.querySelector('.agent-codex-empty p')?.textContent || '', model: document.querySelector('.codex-model-trigger-name')?.textContent?.trim() || '', threads: document.querySelectorAll('.agent-thread-item').length, emptyIcon: Boolean(document.querySelector('.agent-codex-empty [data-provider=\"claude\"]')), permissionMode: document.querySelector('.composer-permission-control')?.getAttribute('data-permission-mode') || '' }))()");
  check("Claude Code provider binds through Settings and the Rust core", claudeTauri.label.includes("Claude Code") && claudeTauri.model.toLowerCase().includes("claude") && claudeTauri.emptyIcon && claudeTauri.permissionMode === "manual", JSON.stringify(claudeTauri));
  await evaluate("document.querySelector('.composer-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  const claudePermissionOptions = await evaluate("[...document.querySelectorAll('.permission-option')].map((node) => node.getAttribute('data-permission-option'))");
  check("Claude Code exposes five permission profiles in Tauri", JSON.stringify(claudePermissionOptions) === JSON.stringify(["manual", "acceptEdits", "plan", "auto", "ultracode"]), JSON.stringify(claudePermissionOptions));
  await evaluate("document.querySelector('.permission-option[data-permission-option=\"auto\"]')?.click(); true");
  await sleep(260);
  const claudePermissionSettings = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsGet' } })");
  check("Claude permission selection persists while keeping Codex permission isolated", claudePermissionSettings?.data?.agent?.claudePermissionMode === "auto" && claudePermissionSettings?.data?.agent?.codexPermissionMode === "approveForMe", JSON.stringify({ claude: claudePermissionSettings?.data?.agent?.claudePermissionMode, codex: claudePermissionSettings?.data?.agent?.codexPermissionMode }));

  await switchAgentProvider("Codex");
  await waitFor("document.querySelector('.codex-model-trigger-name')?.textContent?.toLowerCase().includes('deepseek') || !document.querySelector('.agent-codex-empty p')?.textContent?.includes('Claude')", 8000);
  const codexReturn = await evaluate("(() => ({ icon: Boolean(document.querySelector('.agent-codex-empty [data-provider=\"codex\"]')), permissionMode: document.querySelector('.composer-permission-control')?.getAttribute('data-permission-mode') || '' }))()");
  check("Provider switches keep Codex permission isolated from Claude", codexReturn.icon && codexReturn.permissionMode === "approveForMe", JSON.stringify(codexReturn));
  await evaluate("document.querySelector('.composer-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  await evaluate("document.querySelector('.permission-option[data-permission-option=\"requestApproval\"]')?.click(); true");
  await sleep(220);
  await switchModeViaSettings("orchestrate");
  await waitFor("document.querySelector('.orca-mode-shell') && document.querySelector('.orca-branch-sidebar') && document.querySelector('.orca-session-topbar')");
  const orcaTauri = await evaluate(`(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return { x: Math.round(box.x), w: Math.round(box.width), h: Math.round(box.height) };
    };
    return {
      shell: rect('.orca-mode-shell'),
      sidebar: rect('.orca-sidebar'),
      center: rect('.orca-center-column'),
      memory: rect('.orca-memory-column'),
      branches: Boolean(document.querySelector('.orca-branch-sidebar')),
      topbar: Boolean(document.querySelector('.orca-session-topbar')),
      memoryPanel: Boolean(document.querySelector('.orca-memory-column .topics-memory-panel')),
      botsSection: Boolean(document.querySelector('[data-orca-bots-section]')),
      botAdd: Boolean(document.querySelector('[data-orca-bots-add]')),
      projects: document.querySelectorAll('.orca-project-group').length,
      projectMore: Boolean(document.querySelector('[data-orca-project-more]')),
      importProject: Boolean(document.querySelector('[data-orca-import-project]')),
      emptyBranch: Boolean(document.querySelector('.orca-branch-empty')),
      legacyTree: Boolean(document.querySelector('.topics-tree-panel')),
      tools: Boolean(document.querySelector('.orca-tools-trigger')),
      brand: document.querySelector('.orca-side-header .brand')?.textContent?.trim() || '',
      providerBadge: document.querySelector('.orca-provider-badge')?.textContent?.trim() || '',
      visibleChatInputs: [...document.querySelectorAll('.topics-composer, .composer-band, .reply-card')].filter((node) => {
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      }).length,
      legacyPane: Boolean(document.querySelector('.orchestrate-pane')),
      outerSidebar: Boolean(document.querySelector('.sidebar')),
    };
  })()`);
  check(
    "Tauri Orca mode renders the LUMINA-styled three-column branch-first workspace",
    orcaTauri.branches && orcaTauri.topbar && orcaTauri.memoryPanel && orcaTauri.importProject &&
      orcaTauri.botsSection && orcaTauri.botAdd && orcaTauri.projects >= 1 && orcaTauri.projectMore &&
      orcaTauri.tools && !orcaTauri.legacyTree &&
      orcaTauri.sidebar?.w >= 250 && orcaTauri.center?.w >= 500 && orcaTauri.memory?.w >= 250 &&
      orcaTauri.sidebar.x < orcaTauri.center.x && orcaTauri.center.x < orcaTauri.memory.x &&
      orcaTauri.brand === "Lumina" && Boolean(orcaTauri.providerBadge) &&
      orcaTauri.visibleChatInputs <= 1 && !orcaTauri.legacyPane && !orcaTauri.outerSidebar,
    JSON.stringify(orcaTauri),
  );

  await waitFor("[...document.querySelectorAll('.orca-project-group')].some((group) => group.textContent?.toLowerCase().includes('orch-worktree-'))", 5000);
  await evaluate(`(() => { const group = [...document.querySelectorAll('.orca-project-group')].find((node) => node.textContent?.toLowerCase().includes('orch-worktree-')); group?.querySelector('.orca-project-button')?.click(); return Boolean(group); })()`);
  await waitFor("[...document.querySelectorAll('.orca-project-group')].some((node) => node.classList.contains('is-selected') && node.textContent?.toLowerCase().includes('orch-worktree-'))", 5000);
  await waitFor("document.querySelector('.orca-branch-card.is-active[data-orca-branch-git=\"true\"]')", 5000);
  const repoGitInspection = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'workspaceGitChanges', params: { cwd: ${JSON.stringify(ORCH_REPO)}, base: null } } })`);
  check(
    "Tauri Workspace Git inspection returns all worktrees and local branches from Git",
    repoGitInspection?.kind === "workspaceGitChanges" &&
      repoGitInspection.data.available &&
      repoGitInspection.data.worktrees.some((worktree) => worktree.isMain) &&
      repoGitInspection.data.worktrees.some((worktree) => worktree.branch === "external/review" && !worktree.isMain) &&
      repoGitInspection.data.localBranches.includes("feature/existing"),
    JSON.stringify({
      branches: repoGitInspection?.data?.localBranches,
      worktrees: repoGitInspection?.data?.worktrees?.map((worktree) => ({ branch: worktree.branch, isMain: worktree.isMain })),
    }),
  );
  await waitFor("[...document.querySelectorAll('.orca-branch-card')].some((card) => card.textContent?.includes('external/review') && card.getAttribute('data-orca-worktree-external') === 'true')", 5000);
  const externalWorktreeUi = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.orca-branch-card')].find((node) => node.textContent?.includes('external/review'));
    return {
      branches: document.querySelectorAll('.orca-branch-card').length,
      text: card?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      external: card?.getAttribute('data-orca-worktree-external') || '',
      worktreeId: card?.getAttribute('data-orca-worktree-id') || '',
      path: card?.getAttribute('data-orca-worktree-path') || '',
    };
  })()`);
  check(
    "Tauri Orca sidebar renders an external git worktree created outside LUMINA under its project",
    externalWorktreeUi.branches >= 2 &&
      externalWorktreeUi.text.includes("external/review") &&
      externalWorktreeUi.external === "true" &&
      externalWorktreeUi.worktreeId === "" &&
      externalWorktreeUi.path.toLowerCase().includes("orch-external-worktree-"),
    JSON.stringify(externalWorktreeUi),
  );

  await evaluate("document.querySelector('.orca-project-group.is-selected [data-orca-new-worktree]')?.click(); true");
  await waitFor("document.querySelector('.orch-modal-scrim[aria-label=\"Create worktree\"] [data-worktree-branch-choice]')");
  await waitFor("document.querySelector('[data-worktree-new-branch-name]') && document.querySelector('[data-worktree-base-branch]')", 5000);
  const tauriNewBranchUi = await evaluate(`(() => ({
    project: document.querySelector('.orch-modal .orch-project-field select')?.value || '',
    defaultNew: document.querySelector('[data-worktree-branch-mode="new"]')?.checked === true,
    newName: Boolean(document.querySelector('[data-worktree-new-branch-name]')),
    base: document.querySelector('[data-worktree-base-branch]')?.value || '',
  }))()`);
  await evaluate("document.querySelector('[data-worktree-branch-mode=\"existing\"]')?.click(); true");
  await waitFor("document.querySelector('[data-worktree-existing-branch]')");
  const tauriExistingBranchUi = await evaluate(`(() => {
    const select = document.querySelector('[data-worktree-existing-branch]');
    return {
      options: [...(select?.querySelectorAll('option') || [])].map((option) => option.value),
      value: select?.value || '',
      newNameHidden: !document.querySelector('[data-worktree-new-branch-name]'),
    };
  })()`);
  check(
    "Tauri New worktree modal reads real Git branches and offers Existing branch / New branch plus Branch from",
    tauriNewBranchUi.project === ORCH_REPO &&
      tauriNewBranchUi.defaultNew &&
      tauriNewBranchUi.newName &&
      Boolean(tauriNewBranchUi.base) &&
      tauriExistingBranchUi.options.includes("feature/existing") &&
      !tauriExistingBranchUi.options.includes(repoGitInspection.data.branch) &&
      !tauriExistingBranchUi.options.includes("external/review") &&
      tauriExistingBranchUi.value === "feature/existing" &&
      tauriExistingBranchUi.newNameHidden,
    JSON.stringify({ tauriNewBranchUi, tauriExistingBranchUi, currentBranch: repoGitInspection.data.branch }),
  );
  await evaluate("document.querySelector('.orch-modal-scrim[aria-label=\"Create worktree\"] .orch-modal-head .icon-button')?.click(); true");
  await waitFor("!document.querySelector('.orch-modal-scrim[aria-label=\"Create worktree\"]')");
  const branchCardsBeforeTopChat = await evaluate("document.querySelectorAll('.orca-branch-card').length");
  await evaluate("document.querySelector('[data-orca-new-session]')?.click(); true");
  await waitFor("document.querySelector('.orca-new-chat-menu')");
  const orcaAgentMenuState = await evaluate(`(() => ({
    agents: [...document.querySelectorAll('.orca-new-chat-menu [data-orca-launch-agent]')].map((node) => node.getAttribute('data-orca-launch-agent')),
    newBranch: Boolean(document.querySelector('.orca-new-chat-menu [data-orca-new-branch-menu]')),
    importProject: Boolean(document.querySelector('.orca-new-chat-menu [data-orca-import-project-menu]')),
  }))()`);
  check(
    "Tauri Orca top + opens a chat-only agent picker and never creates a worktree or branch",
    ["codex", "claude", "hermes", "workbuddy", "antigravity", "grokbuild"].every((agent) => orcaAgentMenuState.agents.includes(agent)) &&
      !orcaAgentMenuState.newBranch &&
      !orcaAgentMenuState.importProject,
    JSON.stringify(orcaAgentMenuState),
  );
  await evaluate("document.querySelector('.orca-new-chat-menu [data-orca-launch-agent=\"codex\"]')?.click(); true");
  await waitFor("document.querySelector('.orca-session-tab.is-active') && document.querySelector('.topics-composer [data-orca-composer-model=\"codex\"] .codex-model-trigger')", 5000);
  await waitFor("document.querySelector('[data-orca-composer-context]') || document.querySelector('[data-orca-context-project]')", 5000);
  const tauriTopicComposer = await evaluate(`(() => ({
    title: document.querySelector('.orca-session-tab.is-active .orca-session-tab-title')?.textContent?.trim() || '',
    modelTrigger: document.querySelector('.topics-composer [data-orca-composer-model=\"codex\"] .codex-model-trigger')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
    permissionMode: document.querySelector('.topics-composer [data-orca-composer-permission=\"codex\"] .permission-control')?.getAttribute('data-permission-mode') || '',
    contextContainer: Boolean(document.querySelector('[data-orca-composer-context]')),
    project: document.querySelector('[data-orca-context-project]')?.textContent?.trim() || '',
    branch: document.querySelector('[data-orca-context-branch]')?.textContent?.trim() || '',
    files: document.querySelector('[data-orca-context-files]')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
    projectGroups: document.querySelectorAll('.orca-project-group').length,
    activeBranchGit: document.querySelector('.orca-branch-card.is-active')?.getAttribute('data-orca-branch-git') || '',
    activeBranchText: document.querySelector('.orca-branch-card.is-active')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
    branchCards: document.querySelectorAll('.orca-branch-card').length,
  }))()`);
  check(
    "Tauri Orca Topic composer exposes the agent model/permission controls and Git context",
    tauriTopicComposer.title.startsWith("Codex") &&
      Boolean(tauriTopicComposer.modelTrigger) &&
      tauriTopicComposer.permissionMode === "requestApproval" &&
      Boolean(tauriTopicComposer.project) &&
      Boolean(tauriTopicComposer.branch) &&
      /\d+ files/.test(tauriTopicComposer.files) &&
      tauriTopicComposer.branchCards === branchCardsBeforeTopChat,
    JSON.stringify(tauriTopicComposer),
  );
  const tauriTopicHeader = await evaluate(`(() => {
    const topbar = document.querySelector('.orca-session-topbar')?.getBoundingClientRect();
    const timeline = document.querySelector('.topics-timeline-scroll')?.getBoundingClientRect();
    return {
      trigger: Boolean(document.querySelector('[data-orca-topic-details-trigger="true"]')),
      inlineHeader: Boolean(document.querySelector('.orca-center-column .topics-thread-head')),
      popover: Boolean(document.querySelector('.topics-details-popover')),
      fullHeightChat: Boolean(topbar && timeline && timeline.top <= topbar.bottom + 2),
    };
  })()`);
  check(
    "Tauri Orca keeps the active chat full-height with topic details collapsed into a top-right button",
    tauriTopicHeader.trigger && !tauriTopicHeader.inlineHeader && !tauriTopicHeader.popover && tauriTopicHeader.fullHeightChat,
    JSON.stringify(tauriTopicHeader),
  );
  await evaluate("document.querySelector('[data-orca-topic-details-trigger=\"true\"]')?.click(); true");
  await waitFor("document.querySelector('.topics-details-popover')");
  const tauriTopicPopover = await evaluate(`(() => {
    const popover = document.querySelector('.topics-details-popover');
    return {
      portal: popover?.parentElement === document.body,
      title: Boolean(popover?.querySelector('h3, .topics-thread-title-row')),
      agentBadge: Boolean(popover?.querySelector('[data-orca-thread-agent], .topics-thread-agent-badge')),
      actions: popover?.querySelectorAll('.topics-thread-actions .small-button').length || 0,
      worktrees: Boolean(popover?.querySelector('.topics-worktree-section')),
    };
  })()`);
  check(
    "Tauri Topic details popover has no duplicate title or large agent badge and can be closed from its top-right trigger",
    tauriTopicPopover.portal && !tauriTopicPopover.title && !tauriTopicPopover.agentBadge && tauriTopicPopover.actions >= 2 && tauriTopicPopover.worktrees,
    JSON.stringify(tauriTopicPopover),
  );
  await evaluate("document.querySelector('[data-orca-topic-details-trigger=\"true\"]')?.click(); true");
  await waitFor("!document.querySelector('.topics-details-popover')");
  await evaluate("document.querySelector('[data-orca-new-session]')?.click(); true");
  await waitFor("document.querySelector('.orca-new-chat-menu')");
  await evaluate("document.querySelector('.orca-new-chat-menu [data-orca-launch-agent=\"claude\"]')?.click(); true");
  await waitFor("document.querySelectorAll('.orca-session-tab').length === 2", 5000);
  await sleep(220);
  const closedTabId = await evaluate("document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-tab') || ''");
  await evaluate("document.querySelector('.orca-session-tab.is-active .orca-session-tab-close')?.click(); true");
  await waitFor("document.querySelectorAll('.orca-session-tab').length === 1", 5000);
  await sleep(180);
  const closedBeforeReload = await evaluate(`(() => ({
    stored: JSON.parse(localStorage.getItem('lumina.orca.closedSessions.v1') || '[]'),
    tabs: [...document.querySelectorAll('.orca-session-tab')].map((tab) => tab.getAttribute('data-orca-session-tab')),
  }))()`);
  await send("Page.reload");
  await waitFor("document.querySelector('.app-shell')");
  await switchModeViaSettings("orchestrate");
  await waitFor("document.querySelector('.orca-mode-shell')", 10000);
  await waitFor("document.querySelectorAll('.orca-session-tab').length === 1", 5000);
  const closedAfterReload = await evaluate(`(() => ({
    stored: JSON.parse(localStorage.getItem('lumina.orca.closedSessions.v1') || '[]'),
    tabs: [...document.querySelectorAll('.orca-session-tab')].map((tab) => tab.getAttribute('data-orca-session-tab')),
  }))()`);
  check(
    "Tauri Orca remembers closed chats after restart and does not restore them",
    Boolean(closedTabId) &&
      closedBeforeReload.stored.includes(closedTabId) &&
      closedAfterReload.tabs.length === 1 &&
      !closedAfterReload.tabs.includes(closedTabId) &&
      closedAfterReload.stored.includes(closedTabId),
    JSON.stringify({ closedTabId, closedBeforeReload, closedAfterReload }),
  );
  await switchModeViaSettings("code");
  await waitFor("document.querySelector('.code-pane.is-active') && document.querySelector('.tree-row')", 5000);
  await clickByText(".tree-row", "src");
  await waitFor("[...document.querySelectorAll('.tree-row')].some((row) => row.textContent.includes('hello.ts'))", 5000);
  await clickByText(".tree-row", "hello.ts");
  await waitFor("document.querySelector('.filebar-name')?.textContent?.trim() === 'hello.ts'", 5000);
  await switchModeViaSettings("orchestrate");
  await waitFor("document.querySelector('.orca-mode-shell') && document.querySelectorAll('.orca-session-tab').length === 1", 5000);
  const tauriTopicId = await evaluate("document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-tab') || ''");
  if (tauriTopicId) {
    await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicDelete', params: { topicId: ${JSON.stringify(tauriTopicId)} } } })`);
  }
  await sleep(200);

  await evaluate("document.querySelector('.orca-tools-trigger')?.click(); true");
  await waitFor("document.querySelector('.orca-tools-menu')");
  const orcaToolEntries = await evaluate("[...document.querySelectorAll('.orca-tools-menu button strong')].map((node) => node.textContent.trim())");
  check(
    "Tauri Orca Tools exposes every advanced orchestration surface from the branch workspace",
    ["Start a run", "Fleet", "Worktrees", "Review", "Worker Chat", "Terminal", "Bots", "Design Mode", "Run Anywhere"].every((label) => orcaToolEntries.includes(label)),
    JSON.stringify(orcaToolEntries),
  );

  await clickByText(".orca-tools-menu button", "Fleet");
  await waitFor("document.querySelector('.orca-tools-view .orch-toolbar')");
  const orchestrateChrome = await evaluate(`(() => ({
    toolOverlay: Boolean(document.querySelector('.orca-tools-view')),
    toolbar: Boolean(document.querySelector('.orca-tools-content .orch-toolbar')),
    panes: document.querySelectorAll('.orca-tools-content .orch-pane').length,
    tabs: [...document.querySelectorAll('.orca-tools-content .orch-pane.is-active .orch-tab')].map((node) => node.getAttribute('data-surface')),
    branches: Boolean(document.querySelector('.orca-sidebar .orca-branch-sidebar')),
    topbar: Boolean(document.querySelector('.orca-session-topbar')),
    memory: Boolean(document.querySelector('.orca-memory-column .topics-memory-panel')),
  }))()`);
  check(
    "Tauri Orca Tools hosts the full Orchestrate workspace without leaving the branch-first three-column shell",
    orchestrateChrome.toolOverlay && orchestrateChrome.toolbar && orchestrateChrome.panes === 1 &&
      orchestrateChrome.tabs.length >= 1 &&
      orchestrateChrome.tabs.every((surface) => ["fleet", "topics", "bots", "worktrees", "review", "design", "machines", "chat", "terminal"].includes(surface)) &&
      orchestrateChrome.branches && orchestrateChrome.topbar && orchestrateChrome.memory,
    JSON.stringify(orchestrateChrome),
  );

  await evaluate("document.querySelector('.orca-tools-content [data-split-action=\"right\"]')?.click(); true");
  await waitFor("document.querySelectorAll('.orca-tools-content .orch-pane').length === 2 && document.querySelector('.orca-tools-content .orch-split-handle.is-columns')");
  await evaluate("document.querySelector('.orca-tools-content [data-split-action=\"reset\"]')?.click(); true");
  await waitFor("document.querySelectorAll('.orca-tools-content .orch-pane').length === 1");
  await evaluate("document.querySelector('.orca-tools-content .orch-pane.is-active .orch-tab[data-surface=\"bots\"]')?.click(); true");
  await waitFor("document.querySelector('.orca-tools-content .bots-workspace') || document.querySelector('.orca-tools-content .orch-pane.is-active .orch-empty-panel')");
  const botsTauri = await evaluate("(() => ({ roster: document.querySelectorAll('.orca-tools-content .bot-roster-row').length, empty: Boolean(document.querySelector('.orca-tools-content .orch-pane.is-active .orch-empty-panel')), memory: Boolean(document.querySelector('.orca-tools-content .bot-memory-editor')), launch: Boolean(document.querySelector('.orca-tools-content .bot-job-card textarea')) }))()");
  check(
    "Tauri Orca Bots starts clean, while persisted user bots render normally",
    (botsTauri.roster === 0 && botsTauri.empty) || (botsTauri.roster > 0 && botsTauri.memory && botsTauri.launch),
    JSON.stringify(botsTauri),
  );

  const getOrchestrate = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateGet' } })");
  check(
    "Rust core returns orchestration state without legacy sample runs",
    getOrchestrate?.kind === "orchestrate" && Array.isArray(getOrchestrate.data.runs) &&
      getOrchestrate.data.runs.every((run) => !run.isSample && run.id !== "sample-auth") &&
      getOrchestrate.data.machines.some((machine) => machine.id === "local"),
    JSON.stringify({ kind: getOrchestrate?.kind, runs: getOrchestrate?.data?.runs?.length, machines: getOrchestrate?.data?.machines?.map((machine) => machine.id) }),
  );
  const topicsBefore = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateGet' } }).then((r) => ({ topics: r.data.topics.length, memories: r.data.topicMemories.length }))");
  const topicMainCreate = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicCreate', params: { title: 'Tauri Topic Main', description: 'Topic verification', parentId: null, provider: 'codex', model: null, reasoningEffort: null, permissionMode: null, projectRoot: ${JSON.stringify(ORCH_REPO)} } } })`);
  const mainTopicId = topicMainCreate?.data?.topics?.find((topic) => topic.title === "Tauri Topic Main")?.id;
  const topicPreferenceUpdate = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicUpdate', params: { topicId: ${JSON.stringify(mainTopicId)}, title: null, description: null, status: null, parentId: null, collapsed: null, provider: null, model: 'glm-5.4', reasoningEffort: 'max', permissionMode: 'approveForMe' } } })`);
  const updatedMainTopic = topicPreferenceUpdate?.data?.topics?.find((topic) => topic.id === mainTopicId);
  check(
    "Rust core persists Topic model, reasoning effort and permission mode",
    updatedMainTopic?.model === "glm-5.4" && updatedMainTopic?.reasoningEffort === "max" && updatedMainTopic?.permissionMode === "approveForMe",
    JSON.stringify({ model: updatedMainTopic?.model, effort: updatedMainTopic?.reasoningEffort, permission: updatedMainTopic?.permissionMode }),
  );
  const topicChildCreate = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicCreate', params: { title: 'Tauri Topic Child', description: null, parentId: ${JSON.stringify(mainTopicId)}, provider: null, model: null, reasoningEffort: null, permissionMode: null, projectRoot: null } } })`);
  const childTopic = topicChildCreate?.data?.topics?.find((topic) => topic.title === "Tauri Topic Child");
  const topicMemoryCreate = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateMemoryCreate', params: { content: 'Tauri topic decision memory', kind: 'decision', scope: 'branch', topicId: ${JSON.stringify(childTopic?.id)}, importance: 5, pinned: true, tags: ['tauri'] } } })`);
  const topicMemory = topicMemoryCreate?.data?.topicMemories?.find((memory) => memory.content === "Tauri topic decision memory");
  const topicMemoryPin = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateMemoryUpdate', params: { memoryId: ${JSON.stringify(topicMemory?.id)}, content: null, kind: null, scope: null, topicId: null, importance: null, pinned: false, tags: null } } })`);
  const topicMemoryUpdated = topicMemoryPin?.data?.topicMemories?.find((memory) => memory.id === topicMemory?.id);
  const topicMemoryDelete = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateMemoryDelete', params: { memoryId: ${JSON.stringify(topicMemory?.id)} } } })`);
  const topicMainDelete = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicDelete', params: { topicId: ${JSON.stringify(mainTopicId)} } } })`);
  const topicsAfter = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateGet' } }).then((r) => ({ topics: r.data.topics.length, memories: r.data.topicMemories.length }))");
  check(
    "Rust core persists Orca topic trees, branch-root inheritance and shared memory CRUD",
    Boolean(mainTopicId) && childTopic?.parentId === mainTopicId && childTopic?.rootId === mainTopicId &&
      topicMemory?.rootId === mainTopicId && topicMemory?.pinned === true && topicMemoryUpdated?.pinned === false &&
      topicMemoryDelete?.data?.topicMemories?.every((memory) => memory.id !== topicMemory?.id) &&
      topicMainDelete?.data?.topics?.every((topic) => topic.id !== mainTopicId) &&
      topicsAfter.topics === topicsBefore.topics && topicsAfter.memories === topicsBefore.memories,
    JSON.stringify({ mainTopicId, childTopic: childTopic?.id, memory: topicMemory?.id, topicsBefore, topicsAfter }),
  );
  const getSettings = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsGet' } })");
  check(
    "Rust core migrates the untouched legacy default bot out of persisted settings",
    getSettings?.kind === "settings" &&
      !getSettings.data.orchestrate.bots.some((bot) =>
        bot.id === "orbit" &&
        bot.name === "Lumina Bot" &&
        bot.purpose === "Fix bugs, triage issues, and keep work moving in isolated worktrees." &&
        bot.avatarTone === "lead" &&
        bot.provider === "codex" &&
        bot.model === "" &&
        bot.reasoningEffort === "high" &&
        bot.permissionMode === "requestApproval" &&
        bot.projectRoot === "" &&
        bot.soul === "# SOUL.md\n\nYou are a focused software teammate. Inspect before editing, make small reviewable changes, run checks, and report what changed." &&
        bot.memory === "# MEMORY.md\n\n- Prefer concise summaries with file paths and test results.\n" &&
        bot.enabled &&
        !bot.scheduleEnabled &&
        bot.scheduleIntervalMinutes === 1440 &&
        bot.schedulePrompt === "" &&
        bot.sources.join(",") === "manual,github,linear,slack,schedule"
      ),
    JSON.stringify({ kind: getSettings?.kind, bots: getSettings?.data?.orchestrate?.bots?.map((bot) => bot.id) }),
  );
  const machineCheck = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateMachineCheck', params: { machineId: 'local' } } })");
  check(
    "Run Anywhere machine check marks the local computer ready",
    machineCheck?.kind === "orchestrate" && machineCheck.data.machines.find((machine) => machine.id === "local")?.status === "online",
    JSON.stringify({ kind: machineCheck?.kind }),
  );
  const worktreeTopicCreate = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicCreate', params: { title: 'Tauri Topic Worktree', description: 'Topic-first worktree verification', parentId: null, provider: 'codex', model: null, reasoningEffort: null, permissionMode: null, projectRoot: ${JSON.stringify(ORCH_REPO)} } } })`);
  const worktreeTopicId = worktreeTopicCreate?.data?.topics?.find((topic) => topic.title === "Tauri Topic Worktree")?.id;
  const worktreeCreate = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateCreateWorktree', params: { name: 'Tauri Verified Worktree', baseRef: null, branchMode: 'new', branchName: 'tauri/verified', machineId: 'local', repoRoot: ${JSON.stringify(ORCH_REPO)}, provider: null, prompt: null, topicId: ${JSON.stringify(worktreeTopicId)}, model: null, reasoningEffort: null, permissionMode: null } } })`);
  const createdWorktree = worktreeCreate?.data?.worktrees?.find((worktree) => worktree.name === "Tauri Verified Worktree");
  const worktreeTopic = worktreeCreate?.data?.topics?.find((topic) => topic.id === worktreeTopicId);
  check(
    "Topic-first Worktree creates a real git worktree linked to its Topic with shared context activity",
    worktreeCreate?.kind === "orchestrate" &&
      Boolean(worktreeTopicId) &&
      Boolean(createdWorktree) &&
      existsSync(createdWorktree.path) &&
      createdWorktree.branch === "tauri/verified" &&
      createdWorktree.topicId === worktreeTopicId &&
      worktreeTopic?.transcript?.some((item) => item.title === "Worktree created"),
    JSON.stringify({ kind: worktreeCreate?.kind, path: createdWorktree?.path, topicId: createdWorktree?.topicId, worktreeTopicId }),
  );
  if (createdWorktree) {
    writeFileSync(
      join(createdWorktree.path, "README.md"),
      "# Orchestrate Tauri test\n\nEdited by worker.\n",
      "utf8",
    );
    const diffResponse = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateWorktreeDiff', params: { worktreeId: ${JSON.stringify(createdWorktree.id)} } } })`);
    check(
      "Review AI Output reads the real worktree diff",
      diffResponse?.kind === "workspaceGitChanges" && diffResponse.data.available && diffResponse.data.files.length >= 1 && diffResponse.data.additions >= 1,
      JSON.stringify({ kind: diffResponse?.kind, available: diffResponse?.data?.available, files: diffResponse?.data?.files?.length }),
    );
    const commentResponse = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateReviewAddComment', params: { worktreeId: ${JSON.stringify(createdWorktree.id)}, workerId: null, filePath: 'README.md', startLine: null, lineNumber: 1, body: 'Tauri review note' } } })`);
    const reviewMemory = commentResponse?.data?.topicMemories?.find(
      (memory) => memory.topicId === worktreeTopicId && memory.content?.includes("Tauri review note"),
    );
    check(
      "Review notes persist as line-anchored comments and sync into the linked Topic shared memory",
      commentResponse?.kind === "orchestrate" &&
        commentResponse.data.reviewComments.some((comment) => comment.body === "Tauri review note" && comment.lineNumber === 1) &&
        Boolean(reviewMemory),
      JSON.stringify({ kind: commentResponse?.kind, reviewMemory: reviewMemory?.id }),
    );
    const detachResponse = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicDetachWorktree', params: { topicId: ${JSON.stringify(worktreeTopicId)}, worktreeId: ${JSON.stringify(createdWorktree.id)} } } })`);
    const detachLinked = detachResponse?.data?.worktrees?.find((worktree) => worktree.id === createdWorktree.id)?.topicId === null;
    const attachResponse = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicAttachWorktree', params: { topicId: ${JSON.stringify(worktreeTopicId)}, worktreeId: ${JSON.stringify(createdWorktree.id)} } } })`);
    const attachLinked = attachResponse?.data?.worktrees?.find((worktree) => worktree.id === createdWorktree.id)?.topicId === worktreeTopicId;
    const worktreeTopicDelete = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicDelete', params: { topicId: ${JSON.stringify(worktreeTopicId)} } } })`);
    const deleteCleared =
      worktreeTopicDelete?.data?.worktrees?.find((worktree) => worktree.id === createdWorktree.id)?.topicId === null &&
      worktreeTopicDelete?.data?.topics?.every((topic) => topic.id !== worktreeTopicId);
    check(
      "Topic-first worktree supports detach/attach and Topic deletion safely clears relation links",
      detachLinked && attachLinked && deleteCleared,
      JSON.stringify({ detachLinked, attachLinked, deleteCleared }),
    );
    if (reviewMemory?.id) {
      await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateMemoryDelete', params: { memoryId: ${JSON.stringify(reviewMemory.id)} } } })`);
    }
    const removeResponse = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateRemoveWorktree', params: { worktreeId: ${JSON.stringify(createdWorktree.id)}, force: true } } })`);
    check(
      "Parallel Worktrees force-removes a modified worktree and its review state",
      removeResponse?.kind === "orchestrate" && !removeResponse.data.worktrees.some((worktree) => worktree.id === createdWorktree.id) && !existsSync(createdWorktree.path),
      JSON.stringify({ kind: removeResponse?.kind, removed: !existsSync(createdWorktree.path) }),
    );
  }
  const existingBranchCreate = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateCreateWorktree', params: { name: 'Tauri Existing Branch Worktree', baseRef: null, branchMode: 'existing', branchName: 'feature/existing', machineId: 'local', repoRoot: ${JSON.stringify(ORCH_REPO)}, provider: null, prompt: null, topicId: null, model: null, reasoningEffort: null, permissionMode: null } } })`);
  const existingBranchWorktree = existingBranchCreate?.data?.worktrees?.find((worktree) => worktree.name === "Tauri Existing Branch Worktree");
  check(
    "Tauri Worktree creation supports attaching an existing local branch",
    existingBranchCreate?.kind === "orchestrate" &&
      Boolean(existingBranchWorktree) &&
      existingBranchWorktree.branch === "feature/existing" &&
      existsSync(existingBranchWorktree.path),
    JSON.stringify({ kind: existingBranchCreate?.kind, branch: existingBranchWorktree?.branch, path: existingBranchWorktree?.path }),
  );
  if (existingBranchWorktree) {
    await waitFor("[...document.querySelectorAll('.orca-branch-card')].some((card) => card.textContent?.includes('feature/existing'))", 5000);
    const managedWorktreeSidebar = await evaluate(`(() => {
      const cards = [...document.querySelectorAll('.orca-branch-card')];
      const existing = cards.find((card) => card.textContent?.includes('feature/existing'));
      const external = cards.find((card) => card.textContent?.includes('external/review'));
      return {
        exists: Boolean(existing),
        worktreeId: existing?.getAttribute('data-orca-worktree-id') || '',
        externalFlag: existing?.getAttribute('data-orca-worktree-external') || '',
        externalStillVisible: Boolean(external) && external?.getAttribute('data-orca-worktree-external') === 'true',
      };
    })()`);
    check(
      "Tauri sidebar keeps every managed Git worktree visible beside externally created checkouts",
      managedWorktreeSidebar.exists &&
        managedWorktreeSidebar.worktreeId.startsWith("wt-") &&
        managedWorktreeSidebar.externalFlag === "false" &&
        managedWorktreeSidebar.externalStillVisible,
      JSON.stringify(managedWorktreeSidebar),
    );
    const removeExistingBranch = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateRemoveWorktree', params: { worktreeId: ${JSON.stringify(existingBranchWorktree.id)}, force: true } } })`);
    const afterExistingRemove = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'workspaceGitChanges', params: { cwd: ${JSON.stringify(ORCH_REPO)}, base: null } } })`);
    check(
      "Removing an existing-branch worktree cleans the checkout without deleting its local branch",
      removeExistingBranch?.kind === "orchestrate" &&
        !existsSync(existingBranchWorktree.path) &&
        !removeExistingBranch.data.worktrees.some((worktree) => worktree.id === existingBranchWorktree.id) &&
        afterExistingRemove?.data?.localBranches?.includes("feature/existing") &&
        !afterExistingRemove?.data?.worktrees?.some((worktree) => worktree.branch === "feature/existing"),
      JSON.stringify({
        kind: removeExistingBranch?.kind,
        removed: !existsSync(existingBranchWorktree.path),
        branchKept: afterExistingRemove?.data?.localBranches?.includes("feature/existing"),
      }),
    );
  }
  await evaluate(`(() => {
    const card = [...document.querySelectorAll('.orca-branch-card')].find((item) => item.textContent?.includes('external/review'));
    card?.click();
    return Boolean(card);
  })()`);
  await waitFor("document.querySelector('.orca-branch-card.is-active[data-orca-worktree-external=\"true\"]')", 5000);
  await evaluate(`(() => {
    const card = document.querySelector('.orca-branch-card.is-active');
    const rect = card.getBoundingClientRect();
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: rect.left + 24, clientY: rect.top + 12 }));
    return Boolean(card);
  })()`);
  await waitFor("document.querySelector('.orca-context-menu [data-orca-remove-worktree]')");
  const externalRemoveMenu = await evaluate(`(() => {
    const menu = document.querySelector('.orca-context-menu');
    return {
      items: [...menu.querySelectorAll('button')].map((node) => node.textContent?.trim() || ''),
      removeValue: menu.querySelector('[data-orca-remove-worktree]')?.getAttribute('data-orca-remove-worktree') || '',
    };
  })()`);
  await evaluate("document.querySelector('.orca-context-menu [data-orca-remove-worktree]')?.click(); true");
  await waitFor("![...document.querySelectorAll('.orca-branch-card')].some((card) => card.textContent?.includes('external/review'))", 5000);
  await waitFor("document.querySelector('.orca-branch-card.is-active.is-primary')", 5000);
  const afterExternalRemove = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'workspaceGitChanges', params: { cwd: ${JSON.stringify(ORCH_REPO)}, base: null } } })`);
  check(
    "Tauri left worktree right-click removes the selected external worktree without deleting its branch",
    !existsSync(ORCH_EXTERNAL) &&
      externalRemoveMenu.items.includes("Remove worktree") &&
      !externalRemoveMenu.items.includes("Merge worktree") &&
      externalRemoveMenu.removeValue.toLowerCase().includes("orch-external-worktree-") &&
      afterExternalRemove?.data?.localBranches?.includes("external/review") &&
      !afterExternalRemove?.data?.worktrees?.some((worktree) => worktree.branch === "external/review") &&
      afterExternalRemove?.data?.worktrees?.some((worktree) => worktree.isMain),
    JSON.stringify({ removed: !existsSync(ORCH_EXTERNAL), externalRemoveMenu, branches: afterExternalRemove?.data?.localBranches }),
  );  const designResponse = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateDesignLoad', params: { url: null, html: '<button id=\"cta\">Buy now</button>' } } })");
  check(
    "Design Mode injects the element picker into loaded HTML",
    designResponse?.kind === "orchestrateDesign" && designResponse.data.html.includes("lumina-design") && designResponse.data.html.includes("Buy now"),
    JSON.stringify({ kind: designResponse?.kind, hasPicker: designResponse?.data?.html?.includes("lumina-design") }),
  );
  await switchModeViaSettings("code");
  await waitFor("document.querySelector('.code-pane.is-active')");
  const afterModeRoundTrip = await evaluate(`(() => ({
    file: document.querySelector('.filebar-name')?.textContent?.trim(),
    content: document.querySelector('.cm-content')?.textContent || ''
  }))()`);
  check("editor survives mode switch without reloading", afterModeRoundTrip.file === "hello.ts" && afterModeRoundTrip.content.includes("tauri integration check"), afterModeRoundTrip.file || "");

  await evaluate("document.querySelector('.brightness-control button')?.click(); true");
  await waitFor("document.querySelector('.brightness-menu')");
  const brightnessChanged = await evaluate(`(() => {
    const menu = document.querySelector('.brightness-menu');
    const input = document.querySelector('.brightness-slider');
    if (!menu || !input) return null;
    const rect = menu.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '110');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      parent: menu.parentElement === document.body,
      zIndex: Number(getComputedStyle(menu).zIndex),
      hit: Boolean(hit?.closest('.brightness-menu'))
    };
  })()`);
  await sleep(250);
  const brightnessState = await evaluate("(() => { const input = document.querySelector('.brightness-slider'); return { fill: input?.style.getPropertyValue('--fill') || '', label: document.querySelector('.brightness-menu-head strong')?.textContent?.trim() || '' }; })()");
  const brightnessSettings = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsGet' } })");
  check("brightness setting persists through Rust core", brightnessChanged && Math.abs((brightnessSettings?.data?.brightness ?? 0) - 1.1) < 0.001, JSON.stringify({ brightness: brightnessSettings?.data?.brightness }));
  check("brightness popover portals above shell panels and its slider fill tracks the value", brightnessChanged && brightnessChanged.parent && brightnessChanged.zIndex >= 4000 && brightnessChanged.hit && brightnessState.fill === "75%" && brightnessState.label === "110%", JSON.stringify({ brightnessChanged, brightnessState }));
  await evaluate("document.querySelector('.brightness-control button')?.click(); true");

  await clickByText(".console-toggle", "Console");
  await waitFor("document.querySelector('.console-drawer')");
  await waitFor("document.querySelector('.lumina-terminal-view .xterm-helper-textarea')", 8000);
  const xtermReady = await evaluate("Boolean(document.querySelector('.lumina-terminal-view .xterm-screen'))");
  check("xterm.js native terminal view mounts", xtermReady, String(xtermReady));
  await evaluate("document.querySelector('.lumina-terminal-view .xterm-helper-textarea')?.focus(); true");
  await send("Input.insertText", { text: "echo tauri-integration" });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await waitFor("(document.querySelector('.lumina-terminal-view .xterm-screen')?.textContent || '').includes('tauri-integration')", 8000);
  await waitFor("!document.querySelector('.console-status')?.textContent?.includes('running')", 8000);
  const terminal = await evaluate("document.querySelector('.lumina-terminal-view .xterm-screen')?.textContent || ''");
  check("real PTY terminal streams output and completes", terminal.includes("tauri-integration"), terminal.slice(-140));

  await evaluate(`(() => {
    const shell = document.querySelector('.app-shell');
    const handle = document.querySelector('.resize-handle-console');
    if (!shell || !handle) return false;
    const before = parseFloat(getComputedStyle(shell).getPropertyValue('--console-height'));
    if (before > 240) {
      const rect = handle.getBoundingClientRect();
      const centerY = rect.top + rect.height / 2;
      handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rect.left + 30, clientY: centerY, pointerId: 30 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left + 30, clientY: centerY + (before - 170), pointerId: 30 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.left + 30, clientY: centerY + (before - 170), pointerId: 30 }));
    }
    return true;
  })()`);
  await sleep(160);
  const tauriConsoleResize = await evaluate(`(() => {
    const shell = document.querySelector('.app-shell');
    const handle = document.querySelector('.resize-handle-console');
    const drawer = document.querySelector('.console-drawer');
    if (!shell || !handle || !drawer) return null;
    const rect = handle.getBoundingClientRect();
    const centerY = rect.top + rect.height / 2;
    const drawerRect = drawer.getBoundingClientRect();
    const before = parseFloat(getComputedStyle(shell).getPropertyValue('--console-height'));
    const hit = document.elementFromPoint(rect.left + 30, centerY);
    const geometryOk = Math.abs(centerY - drawerRect.top) <= 18 && Boolean(hit?.closest('.resize-handle-console'));
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rect.left + 30, clientY: centerY, pointerId: 31 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left + 30, clientY: centerY - 260, pointerId: 31 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.left + 30, clientY: centerY - 260, pointerId: 31 }));
    return { before, geometryOk };
  })()`);
  await sleep(150);
  const tauriConsoleAfter = await evaluate("parseFloat(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--console-height'))");
  check("Tauri console dock drags upward from its real top-edge handle", tauriConsoleResize !== null && tauriConsoleResize.geometryOk && tauriConsoleAfter >= tauriConsoleResize.before + 120 && tauriConsoleAfter >= 400, JSON.stringify({ resize: tauriConsoleResize, after: tauriConsoleAfter }));

  const cleanWorkspace = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'workspaceOpenFolder', params: { path: 'D:/Rust_Project/Code-IDE/artifacts/test-workspace' } } })`);
  const cleanPaths = Boolean(cleanWorkspace?.kind === 'workspace' && cleanWorkspace.data.root && !String(cleanWorkspace.data.root).startsWith('\\\\?\\') && (cleanWorkspace.data.children ?? []).every((node) => !String(node.path).startsWith('\\\\?\\')));
  check("Rust core returns clean Windows workspace paths for Code open project", cleanPaths, JSON.stringify({ root: cleanWorkspace?.data?.root, first: cleanWorkspace?.data?.children?.[0]?.path }));

  const before = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()");
  await evaluate(`(() => {
    const handle = document.querySelector('.resize-handle-left');
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 340, clientY: 400, pointerId: 1 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 380, clientY: 400, pointerId: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 380, clientY: 400, pointerId: 1 }));
    return true;
  })()`);
  await sleep(350);
  const after = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()");
  const settings = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsGet' } })");
  const beforeWidth = Number.parseFloat(before);
  const afterWidth = Number.parseFloat(after);
  const movedBy = Number((afterWidth - beforeWidth).toFixed(1));
  check("resize updates layout immediately", movedBy === 40, `${before} -> ${after}`);
  check(
    "layout persists via Rust core settings",
    Math.abs((settings?.data?.layout?.leftWidth ?? -1) - afterWidth) < 0.2,
    JSON.stringify(settings?.data?.layout || settings),
  );

  await evaluate(`(() => {
    const handle = document.querySelector('.resize-handle-left');
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: ${afterWidth}, clientY: 400, pointerId: 2 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: ${beforeWidth}, clientY: 400, pointerId: 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: ${beforeWidth}, clientY: 400, pointerId: 2 }));
    return true;
  })()`);
  await sleep(200);

  const failures = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failures.length}/${results.length} Tauri checks passed`);
  if (failures.length > 0) process.exitCode = 1;
} finally {
  if (initialSettings) {
    try {
      await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsSet', params: { settings: ${JSON.stringify(initialSettings)} } } })`);
    } catch {
      // The page may already be closed after a failed launch.
    }
  }
  if (initialOrchestrateSelection) {
    try {
      await evaluate(`(() => {
        const selection = ${JSON.stringify(initialOrchestrateSelection)};
        if (selection.topic) localStorage.setItem('lumina.orchestrate.topic', selection.topic);
        else localStorage.removeItem('lumina.orchestrate.topic');
        if (selection.branch) localStorage.setItem('lumina.orca.branch', selection.branch);
        else localStorage.removeItem('lumina.orca.branch');
        if (selection.closed) localStorage.setItem('lumina.orca.closedSessions.v1', selection.closed);
        else localStorage.removeItem('lumina.orca.closedSessions.v1');
        return true;
      })()`);
    } catch {
      // The page may already be closed after a failed launch.
    }
  }
  ws.close();
}
