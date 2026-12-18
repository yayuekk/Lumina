import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9333;
const BASE = "http://127.0.0.1:1420";
const PROFILE = `${process.env.TEMP || "."}\\lumina-cdp-profile-${process.pid}-${Date.now()}`;

if (!existsSync(CHROME)) {
  throw new Error("Chrome executable not found");
}

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-gpu-sandbox",
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${PORT}`,
    "--remote-allow-origins=*",
    "--window-size=1600,960",
    "--force-device-scale-factor=1",
    "about:blank",
  ],
  { stdio: "ignore" },
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPageTarget() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await response.json();
      const page = targets.find((item) => item.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // Chrome is still starting.
    }
    await sleep(100);
  }
  throw new Error("Timed out waiting for Chrome DevTools");
}

const wsUrl = await waitForPageTarget();
const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});

let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  }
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
    throw new Error(result.exceptionDetails.text || "Evaluation failed");
  }
  return result.result.value;
}

async function waitFor(expression, timeout = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await evaluate(`Boolean(${expression})`)) return;
    } catch (error) {
      if (!/Inspected target navigated or closed|Execution context was destroyed/i.test(String(error?.message || error))) {
        throw error;
      }
    }
    await sleep(60);
  }
  throw new Error(`Timed out waiting for: ${expression}`);
}

async function clickByText(selector, text) {
  const clicked = await evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.textContent.includes(${JSON.stringify(text)}));
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!clicked) {
    const available = await evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].slice(0, 8).map((node) => node.textContent.trim()).join(' | ')`);
    throw new Error(`Could not click ${selector} with text ${text}. Available: ${available}`);
  }
  await sleep(80);
}

async function switchModeViaSettings(mode) {
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  const clicked = await evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(`[data-mode-choice="${mode}"]`)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`Mode choice ${mode} not found in Settings`);
  await sleep(180);
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  await sleep(220);
}

async function openOrcaTool(label) {
  const orcaMode = await evaluate("document.querySelector('.app-shell')?.classList.contains('is-orca-mode') || false");
  if (!orcaMode) {
    await clickByText(".orch-pane.is-active .orch-tab", label);
    return;
  }
  const overlayOpen = await evaluate("Boolean(document.querySelector('.orca-tools-view'))");
  if (label === "Topics") {
    if (overlayOpen) {
      await evaluate("document.querySelector('.orca-back-button')?.click(); true");
      await waitFor("!document.querySelector('.orca-tools-view') && document.querySelector('.orca-mode-shell')");
    }
    return;
  }
  if (!overlayOpen) {
    const menuLabel = label === "Design" ? "Design Mode" : label;
    await evaluate("document.querySelector('.orca-tools-trigger')?.click(); true");
    await waitFor("document.querySelector('.orca-tools-menu')");
    const clicked = await evaluate(`(() => {
      const button = [...document.querySelectorAll('.orca-tools-menu button')].find((node) => node.querySelector('strong')?.textContent?.trim() === ${JSON.stringify(menuLabel)});
      button?.click();
      return Boolean(button);
    })()`);
    if (!clicked) throw new Error(`Orca tool ${menuLabel} not found`);
    await waitFor("document.querySelector('.orca-tools-view')");
    await sleep(180);
    return;
  }
  const tabLabel = label === "Design Mode" ? "Design" : label;
  await clickByText(".orch-pane.is-active .orch-tab", tabLabel);
  await sleep(120);
}

async function setTopicDetailsOpen(open) {
  const isOpen = await evaluate("Boolean(document.querySelector('.topics-details-popover'))");
  if (isOpen === open) return;
  const clicked = await evaluate(`(() => {
    const button = document.querySelector('[data-orca-topic-details-trigger="true"]');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error("Topic details trigger not found");
  await waitFor(open ? "document.querySelector('.topics-details-popover')" : "!document.querySelector('.topics-details-popover')");
  await sleep(80);
}

const results = [];
function check(name, condition, detail = "") {
  results.push({ name, ok: Boolean(condition), detail });
  if (!condition) console.error(`FAIL ${name} ${detail}`);
  else console.log(`PASS ${name}`);
}

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: `${BASE}/?mode=code` });
  await waitFor("document.querySelector('.app-shell') && document.querySelector('.cm-content')");
  await evaluate("localStorage.removeItem('lumina.settings.v1'); true");
  await send("Page.reload");
  await waitFor("document.querySelector('.app-shell') && document.querySelector('.cm-content')");
  await sleep(260);

  // Initial Code mode
  const initial = await evaluate(`(() => ({
    mode: document.querySelector('.app-shell')?.dataset.mode,
    hasModeSwitcher: Boolean(document.querySelector('.nav-row')),
    hasProjects: Boolean(document.querySelector('.projects-section')),
    hasComposer: Boolean(document.querySelector('.composer-band')),
    activeTab: document.querySelector('.editor-tab.is-active .editor-tab-name')?.textContent?.trim(),
    hasModeTabs: Boolean(document.querySelector('.mode-tab')),
    hasConsoleDrawer: Boolean(document.querySelector('.console-drawer')),
    hasBrightness: Boolean(document.querySelector('.brightness-control button')),
    filebarControls: Boolean(document.querySelector('.filebar-controls.code-compile-toolbar')),
    codeToolbarButtons: document.querySelectorAll('.tabbar-toolbar .tabbar-tool').length,
    codeToolbarHasSettings: Boolean(document.querySelector('.tabbar-status .tabbar-tool[aria-label*="settings" i], .tabbar-status .tabbar-tool[aria-label*="Settings"]')),
    runButton: Boolean(document.querySelector('.filebar-controls .run-button')),
    hasViewSegment: Boolean(document.querySelector('.filebar-controls .segmented-control')),
    debugButtons: document.querySelectorAll('.filebar-controls .debug-tool').length,
    emptyChat: Boolean(document.querySelector('.claude-new-chat')),
    emptyProvider: document.querySelector('.claude-new-chat')?.getAttribute('data-provider') || '',
    emptyIcon: Boolean(document.querySelector('.claude-new-chat [data-provider="codex"]')),
    codeDetailToolbar: Boolean(document.querySelector('.code-detail-toolbar')),
    detailTabs: document.querySelectorAll('.detail-tab').length,
    claudeTimeline: Boolean(document.querySelector('.claude-timeline')),
    claudeUserBubble: Boolean(document.querySelector('.claude-user-bubble')),
    thinkingRows: document.querySelectorAll('.claude-thinking-row').length,
    toolCards: document.querySelectorAll('.claude-tool-card').length,
    codeFileDiffs: document.querySelectorAll('.claude-change-file').length,
    detailChatStyle: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '',
    collapseButton: Boolean(document.querySelector('.detail-collapse')),
    historyButton: Boolean(document.querySelector('[aria-label="Conversation history"]')),
    newConversationButton: Boolean(document.querySelector('[aria-label="New conversation"]')),
    replyClaude: Boolean(document.querySelector('.reply-card.is-claude-code')),
    replyCodex: Boolean(document.querySelector('.reply-card.is-codex')),
    replyControlsInsideCard: (() => {
      const card = document.querySelector('.reply-card.reply-code-card')?.getBoundingClientRect();
      const icon = document.querySelector('.reply-card.reply-code-card .reply-icon-button')?.getBoundingClientRect();
      const send = document.querySelector('.reply-card.reply-code-card .reply-send-button')?.getBoundingClientRect();
      if (!card || !icon || !send) return false;
      return icon.left >= card.left && icon.right <= card.right && icon.bottom <= card.bottom && send.left >= card.left && send.right <= card.right && send.bottom <= card.bottom;
    })(),
    replyModelControl: Boolean(document.querySelector('.reply-model-control .codex-model-trigger')),
    replyPermissionControl: Boolean(document.querySelector('.reply-permission-control .permission-trigger')),
    permissionLabel: document.querySelector('.reply-permission-control .permission-trigger-label')?.textContent?.trim() || '',
    fileName: document.querySelector('.filebar-name')?.textContent?.trim(),
    detailTitle: document.querySelector('.claude-conversation-title strong')?.textContent?.trim(),
    lineCount: document.querySelectorAll('.cm-line').length,
    hasGuard: document.body.innerText.includes('session expiry guard'),
    leftColumn: getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()
  }))()`);
  check("boots into Code mode", initial.mode === "code", JSON.stringify(initial));
  check("mode switcher moved out of the sidebar", !initial.hasModeSwitcher, String(initial.hasModeSwitcher));
  check("Projects section removed from the sidebar", !initial.hasProjects, String(initial.hasProjects));
  check("Code mode no longer renders the AI composer", !initial.hasComposer, String(initial.hasComposer));
  check("Code top bar hosts Run and debug controls without Code/Tests/Preview pills", initial.filebarControls && initial.runButton && !initial.hasViewSegment && initial.debugButtons >= 5, JSON.stringify({ filebarControls: initial.filebarControls, runButton: initial.runButton, hasViewSegment: initial.hasViewSegment, debugButtons: initial.debugButtons }));
  check("Code top-right toolbar exposes Rider-like file and workspace actions", initial.codeToolbarButtons >= 7 && initial.codeToolbarHasSettings, JSON.stringify({ buttons: initial.codeToolbarButtons, settings: initial.codeToolbarHasSettings }));
  check(
    "Code detail opens as a clean provider-specific new chat without stale history",
    initial.detailTabs === 0 && !initial.codeDetailToolbar && initial.emptyChat && initial.emptyProvider === "codex" && initial.emptyIcon && initial.detailChatStyle === "codex" && !initial.claudeTimeline && !initial.claudeUserBubble && initial.thinkingRows === 0 && initial.toolCards === 0 && initial.codeFileDiffs === 0,
    JSON.stringify({ detailTabs: initial.detailTabs, codeDetailToolbar: initial.codeDetailToolbar, emptyChat: initial.emptyChat, emptyProvider: initial.emptyProvider, emptyIcon: initial.emptyIcon, detailChatStyle: initial.detailChatStyle, claudeTimeline: initial.claudeTimeline, claudeUserBubble: initial.claudeUserBubble, thinkingRows: initial.thinkingRows, toolCards: initial.toolCards, codeFileDiffs: initial.codeFileDiffs }),
  );
  check("Code detail header has collapse, history and new conversation", initial.collapseButton && initial.historyButton && initial.newConversationButton, JSON.stringify({ collapseButton: initial.collapseButton, historyButton: initial.historyButton, newConversationButton: initial.newConversationButton }));
  check("Code reply box follows the active provider and keeps model controls inside the card", initial.replyCodex && !initial.replyClaude && initial.replyControlsInsideCard && initial.replyModelControl, JSON.stringify({ replyCodex: initial.replyCodex, replyClaude: initial.replyClaude, replyControlsInsideCard: initial.replyControlsInsideCard, replyModelControl: initial.replyModelControl }));
  check("Code AI input exposes provider permission selector", initial.replyPermissionControl && initial.permissionLabel === "Request approval", JSON.stringify({ control: initial.replyPermissionControl, label: initial.permissionLabel }));
  check("code mode top bar only shows open file tabs", initial.activeTab === "auth.controller.ts" && !initial.hasModeTabs, JSON.stringify({ activeTab: initial.activeTab, hasModeTabs: initial.hasModeTabs }));
  check("boots without an open terminal drawer", !initial.hasConsoleDrawer, String(initial.hasConsoleDrawer));
  check("footer exposes brightness settings", initial.hasBrightness, String(initial.hasBrightness));
  check("opens auth.controller.ts demo", initial.fileName === "auth.controller.ts", initial.fileName);
  check("renders new provider chat title", initial.detailTitle === "New Codex conversation", initial.detailTitle);
  check("renders editable CodeMirror content", initial.lineCount >= 20, String(initial.lineCount));
  check("shows session guard decoration", initial.hasGuard, "chip");
  check("default left width is 340px", initial.leftColumn === "340px", initial.leftColumn);

  // Sidebar toggle semantics: left button controls left sidebar; right rail remains restorable
  await evaluate("document.querySelector('.sidebar-toggle')?.click(); true");
  await waitFor("document.querySelector('.app-shell')?.classList.contains('is-left-collapsed')");
  const leftToggleState = await evaluate("(() => ({ leftCollapsed: document.querySelector('.app-shell')?.classList.contains('is-left-collapsed'), rightCollapsed: document.querySelector('.detail-column')?.classList.contains('is-collapsed'), toggleVisible: document.querySelector('.sidebar-toggle')?.getBoundingClientRect().width > 0 }))()");
  check("left sidebar toggle controls the left sidebar only and stays visible", leftToggleState.leftCollapsed && !leftToggleState.rightCollapsed && leftToggleState.toggleVisible, JSON.stringify(leftToggleState));
  await evaluate("document.querySelector('.sidebar-toggle')?.click(); true");
  await waitFor("!document.querySelector('.app-shell')?.classList.contains('is-left-collapsed')");

  await evaluate("document.querySelector('.detail-collapse')?.click(); true");
  await waitFor("document.querySelector('.detail-restore-rail')");
  const rightCollapseState = await evaluate("(() => { const rail = document.querySelector('.detail-restore-rail'); return { rightCollapsed: document.querySelector('.detail-column')?.classList.contains('is-collapsed'), railWidth: rail?.getBoundingClientRect().width || 0, leftCollapsed: document.querySelector('.app-shell')?.classList.contains('is-left-collapsed') }; })()");
  check("right sidebar collapse leaves a visible restore control", rightCollapseState.rightCollapsed && rightCollapseState.railWidth >= 40 && !rightCollapseState.leftCollapsed, JSON.stringify(rightCollapseState));
  await evaluate("document.querySelector('.detail-restore-rail')?.click(); true");
  await waitFor("document.querySelector('.detail-panel') && !document.querySelector('.detail-column')?.classList.contains('is-collapsed')");

  // Code conversation history + new conversation controls
  await evaluate("document.querySelector('[aria-label=\"Conversation history\"]')?.click(); true");
  await waitFor("document.querySelector('.detail-history-menu')");
  const codeHistory = await evaluate("(() => { const menu = document.querySelector('.detail-history-menu'); return { rows: document.querySelectorAll('.detail-history-row').length, hasNew: Boolean(document.querySelector('.detail-history-new')), provider: document.querySelector('.detail-history-head em')?.textContent?.trim() || '', parent: menu?.parentElement === document.body, zIndex: Number(menu ? getComputedStyle(menu).zIndex : 0) }; })()");
  check("Code conversation history lists provider chats", codeHistory.rows >= 2 && codeHistory.hasNew && codeHistory.provider.length > 0, JSON.stringify(codeHistory));
  check("Code conversation history menu portals above shell panels", codeHistory.parent && codeHistory.zIndex >= 4000, JSON.stringify({ parent: codeHistory.parent, zIndex: codeHistory.zIndex }));
  await evaluate("document.querySelector('.detail-history-row')?.click(); true");
  await waitFor("document.querySelector('.claude-conversation-title strong')?.textContent?.includes('Preview chat')");
  const liveChatBound = await evaluate("(() => ({ title: document.querySelector('.claude-conversation-title strong')?.textContent?.trim() || '', empty: Boolean(document.querySelector('.claude-timeline-empty')), chatStyle: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '', replyCodex: Boolean(document.querySelector('.reply-card.is-codex')) }))()");
  check("selecting history binds the live conversation title in Code mode", liveChatBound.title === "Preview chat" && liveChatBound.empty && liveChatBound.chatStyle === "codex" && liveChatBound.replyCodex, JSON.stringify(liveChatBound));
  await evaluate("document.querySelector('[aria-label=\"New conversation\"]')?.click(); true");
  await sleep(120);
  const clearedChat = await evaluate("(() => ({ title: document.querySelector('.claude-conversation-title strong')?.textContent?.trim() || '', preview: (document.querySelector('.claude-conversation-title strong')?.textContent || '').includes('Preview chat'), emptyChat: Boolean(document.querySelector('.claude-new-chat')), toolCards: document.querySelectorAll('.claude-tool-card').length, diffs: document.querySelectorAll('.claude-change-file').length }))()");
  check("new conversation resets the active Code chat to a clean starter", clearedChat.title.startsWith('New ') && !clearedChat.preview && clearedChat.emptyChat && clearedChat.toolCards === 0 && clearedChat.diffs === 0, JSON.stringify(clearedChat));

  // Agent mode visual contracts (mode switching now lives in Settings)
  await switchModeViaSettings("agent");
  await waitFor("document.querySelector('.agent-pane.is-active')");
  const agentOnly = await evaluate(`(() => ({
    mode: document.querySelector('.app-shell')?.dataset.mode,
    topNav: [...document.querySelectorAll('.codex-agent-nav-row')].map((el) => el.textContent.trim()),
    providerSwitch: Boolean(document.querySelector('.codex-provider-switch')),
    compactModes: [...document.querySelectorAll('.codex-mode-chip')].map((el) => el.textContent.trim()),
    projectGroups: document.querySelectorAll('.codex-project-group').length,
    threads: document.querySelectorAll('.agent-thread-item').length,
    projectNewChats: document.querySelectorAll('.codex-project-new-chat').length,
    addProject: Boolean(document.querySelector('.codex-add-project')),
    searchPlaceholder: document.querySelector('.search-box input')?.placeholder || '',
    searchDisplay: getComputedStyle(document.querySelector('.search-box')).display,
    hasConsoleDrawer: Boolean(document.querySelector('.console-drawer')),
    hasAgentReply: Boolean(document.querySelector('.reply-area')),
    hasComposer: Boolean(document.querySelector('.composer-band')),
    emptyChat: Boolean(document.querySelector('.agent-codex-empty')),
    emptyProvider: document.querySelector('.agent-codex-empty [data-provider]')?.getAttribute('data-provider') || '',
    emptyItems: document.querySelectorAll('.agent-codex-view .claude-user-bubble, .agent-codex-view .agent-codex-message').length,
    permissionLabel: document.querySelector('.composer-permission-control .permission-trigger-label')?.textContent?.trim() || '',
    modelTrigger: document.querySelector('.codex-model-trigger')?.textContent?.trim() || '',
    detailTabs: [...document.querySelectorAll('.detail-tab span')].map((el) => el.textContent.trim()),
    collapseButton: Boolean(document.querySelector('.detail-collapse')),
    detailTabJustify: getComputedStyle(document.querySelector('.detail-header-row .detail-tabs')).justifyContent,
    projectsSection: Boolean(document.querySelector('.projects-section'))
  }))()`);
  check("Agent sidebar is project-grouped and drops legacy provider/mode chrome",
    agentOnly.mode === "agent" && agentOnly.projectGroups >= 2 && agentOnly.threads >= 2 &&
    agentOnly.projectNewChats >= 2 && agentOnly.addProject && !agentOnly.providerSwitch &&
    agentOnly.topNav.length === 0 && agentOnly.compactModes.length === 0 &&
    agentOnly.searchDisplay !== "none" && agentOnly.searchPlaceholder === "Search chats" && !agentOnly.projectsSection,
    JSON.stringify(agentOnly));
  check("Agent keeps composer and hides Code/Console/Reply chrome",
    !agentOnly.hasConsoleDrawer && !agentOnly.hasAgentReply && agentOnly.hasComposer && agentOnly.modelTrigger.includes("DeepSeek"),
    JSON.stringify(agentOnly));
  check("Agent detail shows only centered Changes and Terminal tabs",
    JSON.stringify(agentOnly.detailTabs) === JSON.stringify(["Changes", "Terminal"]) &&
    String(agentOnly.detailTabJustify).includes("center") && agentOnly.collapseButton,
    JSON.stringify({ tabs: agentOnly.detailTabs, justify: agentOnly.detailTabJustify, collapse: agentOnly.collapseButton }));
  check("Agent mode opens as a new chat with the active provider icon",
    agentOnly.emptyChat && agentOnly.emptyProvider === "codex" && agentOnly.emptyItems === 0,
    JSON.stringify({ emptyChat: agentOnly.emptyChat, emptyProvider: agentOnly.emptyProvider, emptyItems: agentOnly.emptyItems }));
  check("Agent composer exposes provider permission selector",
    agentOnly.permissionLabel === "Request approval",
    JSON.stringify({ permissionLabel: agentOnly.permissionLabel }));

  // Floating approval controls must stay above the chat terminal in every panel
  await clickByText(".detail-tab", "Terminal");
  await waitFor("document.querySelector('.detail-terminal-view')");
  await evaluate("document.querySelector('.detail-terminal-empty button')?.click(); true");
  await sleep(240);
  await evaluate("document.querySelector('.composer-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  const permissionLayer = await evaluate(`(() => {
    const menu = document.querySelector('.permission-popover');
    const rect = menu?.getBoundingClientRect();
    const hit = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(rect.height / 2, 80)) : null;
    return {
      parent: menu?.parentElement === document.body,
      zIndex: Number(menu ? getComputedStyle(menu).zIndex : 0),
      hit: Boolean(hit?.closest('.permission-popover')),
      options: [...document.querySelectorAll('.permission-option strong')].map((node) => node.textContent.trim()),
      terminalVisible: Boolean(document.querySelector('.detail-terminal-view'))
    };
  })()`);
  check("permission popover portals above the chat terminal",
    permissionLayer.terminalVisible && permissionLayer.parent && permissionLayer.zIndex >= 4000 && permissionLayer.hit,
    JSON.stringify(permissionLayer));
  check("Codex exposes request, approve-for-me and full-access modes",
    JSON.stringify(permissionLayer.options) === JSON.stringify(["Request approval", "Approve for me", "Full access"]),
    JSON.stringify(permissionLayer.options));
  await evaluate("[...document.querySelectorAll('.permission-option')].find((node) => node.textContent.includes('Approve for me'))?.click(); true");
  await sleep(160);
  const codexPermissionState = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); const stored = raw ? JSON.parse(raw) : null; return { label: document.querySelector('.composer-permission-control .permission-trigger-label')?.textContent?.trim() || '', stored: stored?.agent?.codexPermissionMode || '' }; })()");
  check("Codex permission selection updates the trigger and persists",
    codexPermissionState.label === "Approve for me" && codexPermissionState.stored === "approveForMe",
    JSON.stringify(codexPermissionState));
  await clickByText(".detail-tab", "Changes");
  if (await evaluate("Boolean(document.querySelector('.console-drawer'))")) {
    await evaluate("document.querySelector('.console-toggle')?.click(); true");
    await waitFor("!document.querySelector('.console-drawer')");
  }

  const codexChanges = await evaluate(`(() => ({
    visible: Boolean(document.querySelector('.workspace-changes')),
    branch: document.querySelector('.wc-branch-button')?.innerText.replace(/\\s+/g, ' ').trim() || '',
    stats: [...document.querySelectorAll('.wc-stat')].map((node) => node.textContent.trim()),
    files: document.querySelectorAll('.wc-tree-file').length,
    selected: document.querySelector('.wc-tree-file.is-selected')?.innerText.trim() || '',
    diffRows: document.querySelectorAll('.wdiff-row').length,
    addLines: document.querySelectorAll('.wdiff-row.is-add').length,
    delLines: document.querySelectorAll('.wdiff-row.is-del').length,
    filter: Boolean(document.querySelector('.wc-filter input')),
    treeToggle: Boolean(document.querySelector('[aria-label="Toggle changed files tree"]'))
  }))()`);
  check("Agent Changes renders the Codex review layout",
    codexChanges.visible && codexChanges.branch.includes('main') && codexChanges.branch.includes('origin/main') &&
    codexChanges.stats.length === 2 && codexChanges.files >= 3 && codexChanges.selected.length > 0 &&
    codexChanges.diffRows > 0 && codexChanges.addLines > 0 && codexChanges.delLines > 0 &&
    codexChanges.filter && codexChanges.treeToggle,
    JSON.stringify(codexChanges));
  await evaluate("document.querySelector('[aria-label=\"Toggle split diff view\"]')?.click(); true");
  await sleep(100);
  const splitChanges = await evaluate("document.querySelectorAll('.wdiff-split-row').length");
  check("Agent Changes supports side-by-side split diff", splitChanges > 0, String(splitChanges));
  await evaluate("document.querySelector('[aria-label=\"Toggle split diff view\"]')?.click(); true");
  await sleep(80);
  const selectedBefore = await evaluate("document.querySelector('.wc-tree-file.is-selected')?.getAttribute('title') || ''");
  await evaluate("(document.querySelectorAll('.wc-tree-file')[1] || document.querySelectorAll('.wc-tree-file')[0])?.click(); true");
  await sleep(80);
  const selectedAfter = await evaluate("document.querySelector('.wc-tree-file.is-selected')?.getAttribute('title') || ''");
  check("Agent Changes file tree selects a different diff", Boolean(selectedAfter), `${selectedBefore} -> ${selectedAfter}`);
  const changesTreeBefore = await evaluate(`(() => {
    const handle = document.querySelector('.wc-tree-resizer');
    const tree = document.querySelector('.wc-tree');
    if (!handle || !tree) return 0;
    const rect = handle.getBoundingClientRect();
    const width = tree.getBoundingClientRect().width;
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rect.left + 4, clientY: rect.top + 40, pointerId: 41 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left - 55, clientY: rect.top + 40, pointerId: 41 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.left - 55, clientY: rect.top + 40, pointerId: 41 }));
    return width;
  })()`);
  await sleep(120);
  const changesTreeAfter = await evaluate("document.querySelector('.wc-tree')?.getBoundingClientRect().width || 0");
  check("Agent Changes divider resizes the changed-files tree", changesTreeAfter >= changesTreeBefore + 30, `${changesTreeBefore} -> ${changesTreeAfter}`);

  // Project/chat interactivity: left click collapse, right click actions, per-project new chat
  const collapseBefore = await evaluate("document.querySelectorAll('.codex-project-group.is-collapsed').length");
  await evaluate("document.querySelector('.codex-project-toggle')?.click(); true");
  await sleep(100);
  const collapseAfter = await evaluate("document.querySelectorAll('.codex-project-group.is-collapsed').length");
  check("project groups collapse on left click", collapseAfter === collapseBefore + 1, `${collapseBefore} -> ${collapseAfter}`);
  await evaluate("document.querySelector('.codex-project-toggle')?.click(); true");
  await sleep(80);
  await evaluate(`(() => {
    const row = document.querySelector('.agent-thread-item');
    row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 180 }));
    return true;
  })()`);
  await waitFor("document.querySelector('.codex-context-menu')");
  const threadMenuItems = await evaluate("[...document.querySelectorAll('.codex-context-menu button')].map((b) => b.textContent.trim())");
  check("chat rows expose working right-click actions", threadMenuItems.includes("Open chat") && threadMenuItems.includes("Rename") && threadMenuItems.includes("Delete chat"), JSON.stringify(threadMenuItems));
  await evaluate(`(() => {
    const row = document.querySelector('.agent-thread-item');
    row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: window.innerWidth - 2, clientY: window.innerHeight - 2 }));
    return true;
  })()`);
  await sleep(120);
  const contextGeometry = await evaluate(`(() => {
    const menu = document.querySelector('.codex-context-menu');
    if (!menu) return null;
    const rect = menu.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + 18, rect.top + 18)?.closest('.codex-context-menu');
    const cs = getComputedStyle(menu);
    return {
      parent: menu.parentElement === document.body,
      left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
      vw: window.innerWidth, vh: window.innerHeight,
      zIndex: Number(cs.zIndex), backgroundColor: cs.backgroundColor,
      fontSize: parseFloat(cs.fontSize), fontFamily: cs.fontFamily,
      hit: Boolean(hit)
    };
  })()`);
  check(
    "right-click menu portals above panels and clamps inside the viewport",
    contextGeometry && contextGeometry.parent && contextGeometry.left >= 7 && contextGeometry.top >= 7 &&
      contextGeometry.right <= contextGeometry.vw - 7 && contextGeometry.bottom <= contextGeometry.vh - 7 &&
      contextGeometry.zIndex >= 4000 && contextGeometry.hit && contextGeometry.backgroundColor !== 'rgba(0, 0, 0, 0)' && contextGeometry.fontSize >= 11,
    JSON.stringify(contextGeometry),
  );
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
  await waitFor("!document.querySelector('.codex-context-menu')");
  await sleep(80);

  const groupsBeforeAdd = await evaluate("document.querySelectorAll('.codex-project-group').length");
  await evaluate("window.prompt = () => 'D:/Projects/Nebula'; document.querySelector('.codex-add-project')?.click(); true");
  await waitFor(`document.querySelectorAll('.codex-project-group').length >= ${groupsBeforeAdd + 1}`);
  const addedProjectState = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); const stored = raw ? JSON.parse(raw) : null; return { mode: document.querySelector('.app-shell')?.dataset.mode, groups: document.querySelectorAll('.codex-project-group').length, added: [...document.querySelectorAll('.codex-project-name')].some((node) => node.textContent.trim() === 'Nebula'), storedRoots: stored?.agent?.projectRoots || [] }; })()");
  check("Agent Add project keeps the mode and supports multiple projects", addedProjectState.mode === 'agent' && addedProjectState.groups >= groupsBeforeAdd + 1 && addedProjectState.added && addedProjectState.storedRoots.some((root) => root.includes('Nebula')), JSON.stringify(addedProjectState));

  // Model popover: slider progress + custom model
  await evaluate("document.querySelector('.codex-model-trigger')?.click(); true");
  await waitFor("document.querySelector('.codex-model-popover')");
  const sliderResult = await evaluate(`(() => {
    const input = document.querySelector('.codex-effort-slider');
    const popover = document.querySelector('.codex-model-popover');
    if (!input) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, input.max);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      max: input.max,
      parent: popover?.parentElement === document.body,
      zIndex: Number(popover ? getComputedStyle(popover).zIndex : 0)
    };
  })()`);
  await sleep(120);
  const effortState = await evaluate("(() => { const input = document.querySelector('.codex-effort-slider'); const trackRule = [...document.styleSheets].flatMap((sheet) => { try { return [...sheet.cssRules]; } catch { return []; } }).find((rule) => rule.selectorText?.includes('input[type=\"range\"]::-webkit-slider-runnable-track'))?.cssText || ''; return { fill: input?.style.getPropertyValue('--fill'), label: document.querySelector('.codex-effort-slider-head strong')?.textContent?.trim(), appearance: input ? getComputedStyle(input).appearance : '', trackRule }; })()");
  check("reasoning effort fill updates with the slider value", sliderResult && effortState.fill === "100%" && effortState.label === "Max" && effortState.appearance === "none" && effortState.trackRule.includes("var(--fill"), JSON.stringify({ sliderResult, effortState }));
  check("model and effort popover portals above shell panels", sliderResult && sliderResult.parent && sliderResult.zIndex >= 4000, JSON.stringify(sliderResult));
  await evaluate(`(() => {
    const input = document.querySelector('.codex-custom-model input');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'custom-deepseek-pro');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  await evaluate("document.querySelector('.codex-custom-model-row button')?.click(); true");
  await sleep(140);
  const customModelState = await evaluate("(() => ({ name: document.querySelector('.codex-model-trigger-name')?.textContent?.trim() || '', badge: Boolean(document.querySelector('.codex-model-trigger-custom')), activeRow: document.querySelector('.codex-model-row.is-custom strong')?.textContent?.trim() || '' }))()");
  check("composer supports a custom model option", customModelState.name === "custom-deepseek-pro" && customModelState.badge && customModelState.activeRow === "custom-deepseek-pro", JSON.stringify(customModelState));
  await evaluate("document.querySelector('.codex-model-row')?.click(); document.querySelector('.composer-input')?.click(); true");
  await sleep(80);

  // Orchestrate: LUMINA-styled Orca branch-first three-column layout
  await switchModeViaSettings("orchestrate");
  await waitFor("document.querySelector('.orca-mode-shell') && document.querySelector('.orca-branch-sidebar') && document.querySelector('.orca-session-topbar')");
  const orcaLayout = await evaluate(`(() => {
    const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    return {
      shell: rect('.orca-mode-shell'),
      sidebar: rect('.orca-sidebar'),
      center: rect('.orca-center-column'),
      memory: rect('.orca-memory-column'),
      branches: Boolean(document.querySelector('.orca-branch-sidebar')),
      topbar: Boolean(document.querySelector('.orca-session-topbar')),
      memoryPanel: Boolean(document.querySelector('.orca-memory-column .topics-memory-panel')),
      importProject: Boolean(document.querySelector('[data-orca-import-project]')),
      emptyState: Boolean(document.querySelector('.orca-center-column .orca-branch-empty')),
      visibleChatInputs: [...document.querySelectorAll('.topics-composer, .composer-band, .reply-card')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length,
      globalComposerVisible: Boolean(document.querySelector('.composer-band') && document.querySelector('.composer-band').getBoundingClientRect().width > 0),
      outerDetailVisible: Boolean(document.querySelector('.detail-column') && document.querySelector('.detail-column').getBoundingClientRect().width > 0),
      topLeftBrand: document.querySelector('.orca-side-header .brand')?.textContent?.trim() || '',
    };
  })()`);
  check(
    "Orchestrate opens as a LUMINA-styled Orca branch-first three-column workspace with one chat surface",
    orcaLayout.branches &&
      orcaLayout.topbar &&
      orcaLayout.memoryPanel &&
      orcaLayout.importProject &&
      orcaLayout.emptyState &&
      orcaLayout.sidebar?.w >= 250 &&
      orcaLayout.center?.w >= 500 &&
      orcaLayout.memory?.w >= 250 &&
      orcaLayout.sidebar.x < orcaLayout.center.x &&
      orcaLayout.center.x < orcaLayout.memory.x &&
      orcaLayout.visibleChatInputs === 0 &&
      !orcaLayout.globalComposerVisible &&
      !orcaLayout.outerDetailVisible &&
      orcaLayout.topLeftBrand === "Lumina",
    JSON.stringify(orcaLayout),
  );

  await evaluate("document.querySelector('.orca-tools-trigger')?.click(); true");
  await waitFor("document.querySelector('.orca-tools-menu')");
  const orcaToolEntries = await evaluate("[...document.querySelectorAll('.orca-tools-menu button strong')].map((node) => node.textContent.trim())");
  check(
    "Orca Tools keeps Fleet, Worktrees, Review, Worker Chat, Terminal, Bots, Design and Run Anywhere one click away",
    ["Start a run", "Fleet", "Worktrees", "Review", "Worker Chat", "Terminal", "Bots", "Design Mode", "Run Anywhere"].every((label) => orcaToolEntries.includes(label)),
    JSON.stringify(orcaToolEntries),
  );

  await clickByText(".orca-tools-menu button", "Start a run");
  await waitFor("document.querySelector('.orca-run-modal')");
  const runFilled = await evaluate(`(() => {
    const ta = document.querySelector('.orca-run-modal textarea.orch-textarea');
    if (!ta) return false;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Plan auth regression');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  await evaluate("document.querySelector('.orca-run-modal .small-button.is-accent')?.click(); true");
  await waitFor("(document.querySelector('.toast')?.textContent || '').includes('Started 3 workers')", 5000);
  const runStarted = await evaluate("(() => ({ toast: document.querySelector('.toast')?.textContent || '', modalClosed: !document.querySelector('.orca-run-modal') }))()");
  check("Orca Start a run launches parallel workers from the current branch workspace", runFilled && runStarted.modalClosed && runStarted.toast.includes("Started 3 workers"), JSON.stringify({ runFilled, runStarted }));

  await evaluate("document.querySelector('.orca-side-header .sidebar-toggle')?.click(); true");
  await waitFor("document.querySelector('.orca-mode-shell.is-sidebar-collapsed')");
  const collapsedOrcaLeft = await evaluate("(() => ({ width: Math.round(document.querySelector('.orca-sidebar')?.getBoundingClientRect().width || 0), toggles: document.querySelectorAll('.orca-side-header .sidebar-toggle, .orca-side-rail button').length, visible: Boolean(document.querySelector('.orca-side-header .sidebar-toggle')?.getBoundingClientRect().width) }))()");
  await evaluate("document.querySelector('.orca-side-header .sidebar-toggle')?.click(); true");
  await waitFor("!document.querySelector('.orca-mode-shell.is-sidebar-collapsed') && document.querySelector('.orca-sidebar .orca-branch-sidebar')");
  await evaluate("document.querySelector('.orca-memory-column .topics-memory-head .square-icon-button')?.click(); true");
  await waitFor("document.querySelector('.orca-mode-shell.is-memory-collapsed') && document.querySelector('.orca-memory-restore')");
  const collapsedOrcaMemory = await evaluate("(() => ({ width: Math.round(document.querySelector('.orca-memory-column')?.getBoundingClientRect().width || 0), restore: document.querySelector('.orca-memory-restore')?.textContent?.trim() || '' }))()");
  await evaluate("document.querySelector('.orca-memory-restore')?.click(); true");
  await waitFor("!document.querySelector('.orca-mode-shell.is-memory-collapsed') && document.querySelector('.orca-memory-column .topics-memory-panel')");
  const restoredOrca = await evaluate("(() => ({ sidebar: Math.round(document.querySelector('.orca-sidebar')?.getBoundingClientRect().width || 0), memory: Math.round(document.querySelector('.orca-memory-column')?.getBoundingClientRect().width || 0), textareas: [...document.querySelectorAll('.topics-composer, .composer-band, .reply-card')].filter((node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length }))()");
  check(
    "Orca sidebar and memory layer collapse to rails and restore without spawning another chat surface",
    collapsedOrcaLeft.width >= 40 && collapsedOrcaLeft.width <= 60 && collapsedOrcaLeft.toggles === 1 && collapsedOrcaLeft.visible &&
      collapsedOrcaMemory.width >= 40 && collapsedOrcaMemory.width <= 60 && collapsedOrcaMemory.restore.includes("Memory") &&
      restoredOrca.sidebar >= 250 && restoredOrca.memory >= 250 && restoredOrca.textareas <= 1,
    JSON.stringify({ collapsedOrcaLeft, collapsedOrcaMemory, restoredOrca }),
  );

  await openOrcaTool("Fleet");
  await waitFor("document.querySelectorAll('.worker-card').length === 3");

  // Pause all interaction
  await clickByText(".small-button", "Pause all");
  await waitFor("(document.querySelector('.orch-meta')?.textContent || '').includes('Lead paused')");
  const paused = await evaluate("document.querySelector('.orch-meta')?.textContent || ''");
  check("Pause all toggles orchestration status", paused.includes("Lead paused"), paused);
  await clickByText(".orch-pane.is-active .orch-tab", "Worktrees");
  await waitFor("document.querySelector('.worktrees-workspace')");
  const pausedWorktreeStatuses = await evaluate("(() => [...document.querySelectorAll('.worktree-card:not(.is-main)')].map((card) => card.querySelector('.worktree-state')?.textContent?.trim() || ''))()");
  check(
    "worktree badges follow the paused worker lifecycle",
    pausedWorktreeStatuses.length === 3 && pausedWorktreeStatuses.every((status) => status.toLowerCase() === "paused"),
    JSON.stringify(pausedWorktreeStatuses),
  );
  await clickByText(".orch-pane.is-active .orch-tab", "Fleet");
  await waitFor("document.querySelector('.orchestrate-body')");
  const workerCardOpened = await evaluate(`(() => {
    const card = document.querySelector('.worker-card');
    card?.click();
    return Boolean(card);
  })()`);
  await waitFor("document.querySelector('.worker-chat-workspace')");
  await waitFor("document.querySelector('[data-action=\"continue-in-terminal\"]')");
  await evaluate("document.querySelector('[data-action=\"continue-in-terminal\"]')?.click(); true");
  await waitFor("document.querySelector('.orchestrate-terminal-pane')");
  const terminalHandoff = await evaluate("(() => ({ open: Boolean(document.querySelector('.orchestrate-terminal-pane')), toast: document.querySelector('.toast')?.textContent || '' }))()");
  check(
    "Worker Chat resumes the same Codex-backed conversation in a worktree terminal",
    workerCardOpened && terminalHandoff.open && terminalHandoff.toast.includes("Resumed W1's conversation with Codex CLI"),
    JSON.stringify({ workerCardOpened, terminalHandoff }),
  );
  await clickByText(".orch-pane.is-active .orch-tab", "Fleet");
  await waitFor("document.querySelector('.worker-card')");
  await evaluate("document.querySelector('.worker-card')?.click(); true");
  await waitFor("document.querySelector('[data-action=\"open-worktree-surface\"]')");
  await evaluate("document.querySelector('[data-action=\"open-worktree-surface\"]')?.click(); true");
  await waitFor("document.querySelector('.worktrees-workspace .worktree-card.is-focused')");
  const worktreeSurface = await evaluate(`(() => ({
    mode: document.querySelector('.app-shell')?.dataset.mode || '',
    activeSurface: document.querySelector('.orch-pane.is-active .orch-tab.is-active span')?.textContent?.trim() || '',
    focusedWorker: document.querySelector('.worktree-card.is-focused')?.textContent || '',
    codeModeVisible: Boolean(document.querySelector('.code-pane.is-active'))
  }))()`);
  check(
    "Open worktree from Worker Chat stays in Orchestrate and focuses the worktree surface",
    worktreeSurface.mode === "orchestrate" && worktreeSurface.activeSurface === "Worktrees" && worktreeSurface.focusedWorker.includes("W1") && !worktreeSurface.codeModeVisible,
    JSON.stringify(worktreeSurface),
  );

  const worktreeOpenButton = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.worktree-card:not(.is-main)')].find((item) => item.textContent?.includes('W1'));
    const button = card?.querySelector('[data-worktree-open]');
    button?.click();
    return {
      found: Boolean(button),
      label: button?.textContent?.trim() || '',
      title: button?.getAttribute('title') || '',
    };
  })()`);
  await waitFor("document.querySelector('.worker-chat-workspace')");
  const worktreeOpenChat = await evaluate(`(() => ({
    mode: document.querySelector('.app-shell')?.dataset.mode || '',
    codeModeVisible: Boolean(document.querySelector('.code-pane.is-active')),
    activeSurface: document.querySelector('.orch-pane.is-active .orch-tab.is-active span')?.textContent?.trim() || '',
    workerChat: Boolean(document.querySelector('.worker-chat-workspace')),
  }))()`);
  check(
    "Worktree card Open opens the associated Worker Chat instead of leaving Orchestrate for Code mode",
    worktreeOpenButton.found &&
      worktreeOpenButton.label === "Open chat" &&
      worktreeOpenButton.title === "Open worker chat" &&
      worktreeOpenChat.mode === "orchestrate" &&
      !worktreeOpenChat.codeModeVisible &&
      worktreeOpenChat.activeSurface === "Worker Chat" &&
      worktreeOpenChat.workerChat,
    JSON.stringify({ worktreeOpenButton, worktreeOpenChat }),
  );

  // Orchestrate v2: Split Anything, Parallel Worktrees, Review AI Output, Design Mode, Run Anywhere, Bots
  const orchChrome = await evaluate(`(() => ({
    toolbar: Boolean(document.querySelector('.orch-toolbar')),
    panes: document.querySelectorAll('.orch-pane').length,
    tabs: [...document.querySelectorAll('.orch-pane.is-active .orch-tab span')].map((node) => node.textContent.trim()),
    splitActions: document.querySelectorAll('.orch-split-actions .orch-mini-button').length
  }))()`);
  check(
    "Orchestrate workspace exposes Fleet, Bots, Worktrees, Review, Design and Split controls",
    orchChrome.toolbar && orchChrome.panes === 1 && orchChrome.tabs.includes("Fleet") &&
      orchChrome.tabs.includes("Bots") && orchChrome.tabs.includes("Worktrees") &&
      orchChrome.tabs.includes("Review") && orchChrome.tabs.includes("Design") && orchChrome.splitActions >= 3,
    JSON.stringify(orchChrome),
  );

  await evaluate("document.querySelector('[aria-label=\"Split right\"]')?.click(); true");
  await waitFor("document.querySelectorAll('.orch-pane').length === 2 && document.querySelector('.orch-split-handle.is-columns')");
  const splitCols = await evaluate("(() => ({ panes: document.querySelectorAll('.orch-pane').length, handle: Boolean(document.querySelector('.orch-split-handle.is-columns')) }))()");
  await evaluate("document.querySelector('[aria-label=\"Split into four\"]')?.click(); true");
  await waitFor("document.querySelectorAll('.orch-pane').length === 4");
  const splitQuad = await evaluate("(() => ({ panes: document.querySelectorAll('.orch-pane').length, handles: document.querySelectorAll('.orch-split-handle').length }))()");
  await evaluate("document.querySelector('[aria-label=\"Reset split\"]')?.click(); true");
  await waitFor("document.querySelectorAll('.orch-pane').length === 1");
  const splitReset = await evaluate("document.querySelectorAll('.orch-pane').length");
  check(
    "Split Anything supports columns, quad and reset with draggable split handles",
    splitCols.panes === 2 && splitCols.handle && splitQuad.panes === 4 && splitQuad.handles === 2 && splitReset === 1,
    JSON.stringify({ splitCols, splitQuad, splitReset }),
  );

  await clickByText(".orch-pane.is-active .orch-tab", "Worktrees");
  await waitFor("document.querySelector('.worktrees-workspace')");
  const worktreesBefore = await evaluate("document.querySelectorAll('.worktree-card:not(.is-main)').length");
  await clickByText(".worktrees-toolbar .small-button", "New worktree");
  await waitFor("document.querySelector('.orch-modal')");
  await evaluate("window.__luminaPrompt = window.prompt; window.prompt = () => 'D:/Rust_Project/Code-IDE'; true");
  await clickByText(".orch-modal .orch-project-field .small-button", "Add project");
  await sleep(140);
  await evaluate("window.prompt = window.__luminaPrompt; delete window.__luminaPrompt; true");
  const modalProject = await evaluate(`(() => {
    const agentLabel = [...document.querySelectorAll('.orch-modal-grid label')].find((node) => node.querySelector('span')?.textContent.trim() === 'Agent');
    const stored = JSON.parse(localStorage.getItem('lumina.settings.v1') || '{}');
    return {
      value: document.querySelector('.orch-project-field select')?.value || '',
      add: Boolean([...document.querySelectorAll('.orch-project-field button')].find((node) => node.textContent.includes('Add project'))),
      agentOptions: [...(agentLabel?.querySelectorAll('select option') || [])].map((node) => node.textContent.trim()),
      storedRoots: stored?.orchestrate?.projectRoots || [],
      selected: stored?.orchestrate?.selectedProjectRoot || '',
    };
  })()`);
  const modalFilled = await evaluate(`(() => {
    const label = [...document.querySelectorAll('.orch-modal-grid label')].find((node) => node.querySelector('span')?.textContent.trim() === 'Name');
    const input = label?.querySelector('input');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'Pay button Safari fix');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  await evaluate("document.querySelector('.orch-modal-foot .small-button.is-accent')?.click(); true");
  await waitFor(`document.querySelectorAll('.worktree-card:not(.is-main)').length >= ${worktreesBefore + 1}`);
  const worktreeCreated = await evaluate(`(() => ({ count: document.querySelectorAll('.worktree-card:not(.is-main)').length, modalClosed: !document.querySelector('.orch-modal'), hasCard: [...document.querySelectorAll('.worktree-card')].some((card) => card.textContent.includes('Pay button Safari fix')) }))()`);
  check("Parallel Worktrees uses the selected Orchestrate project and exposes every configured agent", modalProject.value === "D:/Rust_Project/Code-IDE" && modalProject.add && modalProject.storedRoots.includes("D:/Rust_Project/Code-IDE") && modalProject.selected === "D:/Rust_Project/Code-IDE" && ["Codex", "Claude Code", "Hermes", "WorkBuddy", "Antigravity", "Grokbuild"].every((label) => modalProject.agentOptions.includes(label)) && modalFilled && worktreeCreated.count === worktreesBefore + 1 && worktreeCreated.modalClosed && worktreeCreated.hasCard, JSON.stringify({ modalProject, modalFilled, worktreeCreated }));

  const commitOpened = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.worktree-card')].find((node) => node.textContent.includes('Pay button Safari fix'));
    const button = [...(card?.querySelectorAll('.small-button') || [])].find((node) => node.textContent.trim() === 'Commit');
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor("document.querySelector('.orch-modal-scrim[aria-label=\"Commit worktree\"]')");
  await evaluate("document.querySelector('.orch-modal-scrim[aria-label=\"Commit worktree\"] .small-button.is-accent')?.click(); true");
  await waitFor("!document.querySelector('.orch-modal-scrim[aria-label=\"Commit worktree\"]')");
  const commitResult = await evaluate("document.querySelector('.toast')?.textContent || ''");
  check(
    "Worktree commit stages, commits and updates the isolated branch without leaving Orchestrate",
    commitOpened && commitResult.includes("Committed and pushed"),
    JSON.stringify({ commitOpened, commitResult }),
  );

  const prChecksClicked = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.worktree-card')].find((node) => node.textContent.includes('Pay button Safari fix'));
    const button = [...(card?.querySelectorAll('.small-button') || [])].find((node) => node.textContent.trim() === 'PR checks');
    button?.click();
    return Boolean(button);
  })()`);
  await sleep(160);
  const prChecksResult = await evaluate("document.querySelector('.toast')?.textContent || ''");
  check(
    "Parallel Worktrees exposes GitHub PR check and review feedback retrieval",
    prChecksClicked && prChecksResult.includes("Checked GitHub checks"),
    JSON.stringify({ prChecksClicked, prChecksResult }),
  );

  const removeWorktreeRequested = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.worktree-card')].find((node) => node.textContent.includes('Pay button Safari fix'));
    const button = [...(card?.querySelectorAll('.small-button') || [])].find((node) => node.textContent.trim() === 'Remove');
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor("document.querySelector('.orch-modal-scrim[aria-label=\"Remove worktree\"] .orch-remove-warning')");
  await clickByText(".orch-modal-foot .small-button.is-danger", "Remove & discard");
  await waitFor(`document.querySelectorAll('.worktree-card:not(.is-main)').length === ${worktreesBefore}`);
  const worktreeRemoved = await evaluate("document.querySelectorAll('.worktree-card:not(.is-main)').length");
  check("Parallel Worktrees confirmation force-removes a card without deleting the worker", removeWorktreeRequested && worktreeRemoved === worktreesBefore, JSON.stringify({ removeWorktreeRequested, worktreeRemoved }));

  const reviewTargetRequested = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.worktree-card')].find((node) => node.querySelector('strong')?.textContent.trim() === 'Tests');
    const button = [...(card?.querySelectorAll('.small-button') || [])].find((node) => node.textContent.trim() === 'Review');
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor("document.querySelector('.review-workspace')");
  await waitFor("(document.querySelector('.review-toolbar select option:checked')?.textContent || '').includes('Tests')");
  const reviewWorktree = await evaluate("document.querySelector('.review-toolbar select option:checked')?.textContent.trim() || ''");
  await waitFor("document.querySelectorAll('.review-diff-lines .review-line').length > 0", 5000);
  await evaluate("document.querySelector('.review-line-gutter button')?.click(); true");
  await waitFor("document.querySelector('.review-comment-draft textarea')");
  await evaluate(`(() => {
    const ta = document.querySelector('.review-comment-draft textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, 'Keep the expiry check inside resolveSession.');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(60);
  await evaluate("document.querySelector('.review-draft-actions .small-button.is-accent')?.click(); true");
  await waitFor("document.querySelector('.review-comment-card')");
  const reviewSaved = await evaluate("(() => ({ cards: document.querySelectorAll('.review-comment-card').length, text: document.querySelector('.review-comment-card')?.textContent || '' }))()");
  await evaluate("document.querySelector('.review-toolbar .small-button.is-accent')?.click(); true");
  await waitFor("document.querySelector('.review-sent-chip')", 5000);
  const reviewSent = await evaluate("(() => ({ sent: Boolean(document.querySelector('.review-sent-chip')), toast: document.querySelector('.toast')?.textContent || '' }))()");
  check("Review opens the requested worktree, pins line notes and sends one batch back to the worker", reviewTargetRequested && reviewWorktree.includes("Tests") && reviewSaved.cards >= 1 && reviewSaved.text.includes("Keep the expiry check") && reviewSent.sent && reviewSent.toast.includes("Review notes sent"), JSON.stringify({ reviewTargetRequested, reviewWorktree, reviewSaved, reviewSent }));

  await clickByText(".orch-pane.is-active .orch-tab", "Design");
  await waitFor("document.querySelector('.design-workspace')");
  const designClean = await evaluate("(() => !document.querySelector('iframe.design-frame') && !document.querySelector('.design-source-input')?.value && !document.querySelector('.design-toolbar')?.textContent.includes('Sample'))()");
  await clickByText(".design-mode-tabs button", "HTML");
  await evaluate(`(() => {
    const input = document.querySelector('.design-source-input');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '<button id="cta">Buy now</button>');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  await clickByText(".design-toolbar .small-button", "Load preview");
  await waitFor("document.querySelector('iframe.design-frame')", 5000);
  const designState = await evaluate("(() => ({ iframe: Boolean(document.querySelector('iframe.design-frame')), picker: document.querySelector('.design-picker-state')?.classList.contains('is-on'), pickerScript: (document.querySelector('iframe.design-frame')?.getAttribute('srcdoc') || '').includes('lumina-design') }))()");
  check("Design Mode starts clean and loads only a user-supplied page with the picker", designClean && designState.iframe && designState.picker && designState.pickerScript, JSON.stringify({ designClean, designState }));

  await evaluate("document.querySelector('[title=\"Choose where new worktrees run\"]')?.click(); true");
  await waitFor("document.querySelector('.orch-menu')");
  await clickByText(".orch-menu button", "Manage hosts");
  await waitFor("document.querySelector('.machines-workspace')");
  const machineBefore = await evaluate("document.querySelectorAll('.machine-card').length");
  await evaluate(`(() => {
    const fields = [...document.querySelectorAll('.machine-form-grid label')];
    const fill = (label, value) => {
      const input = fields.find((node) => node.querySelector('span')?.textContent.trim() === label)?.querySelector('input');
      if (!input) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fill('Name', 'build-box');
    fill('Host', '10.0.0.5');
    fill('Remote repository path', '/home/deploy/acme-web');
    return true;
  })()`);
  await sleep(80);
  await clickByText(".machine-form-foot .small-button", "Add host");
  await waitFor(`document.querySelectorAll('.machine-card').length >= ${machineBefore + 1}`);
  await evaluate(`(() => {
    const card = [...document.querySelectorAll('.machine-card')].find((node) => node.textContent.includes('build-box'));
    const button = [...(card?.querySelectorAll('.small-button') || [])].find((node) => node.textContent.includes('Test connection'));
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor("(document.querySelector('.toast')?.textContent || '').includes('build-box is ready')", 4000);
  const machineState = await evaluate("(() => ({ cards: document.querySelectorAll('.machine-card').length, ready: (document.querySelector('.toast')?.textContent || '').includes('build-box is ready'), selected: document.querySelector('.machines-default-chip')?.textContent || '' }))()");
  check("Run Anywhere adds an SSH host profile and verifies its connection", machineState.cards >= machineBefore + 1 && machineState.ready, JSON.stringify(machineState));

  await clickByText(".orch-pane.is-active .orch-tab", "Fleet");
  await waitFor("document.querySelectorAll('.worker-card').length === 3");
  await evaluate(`(() => {
    const card = [...document.querySelectorAll('.worker-card')].find((node) => node.textContent.includes('W3') && node.textContent.includes('Review'));
    card?.click();
    return Boolean(card);
  })()`);
  await waitFor("document.querySelector('.worker-chat-workspace')");
  await clickByText(".worker-chat-actions .small-button.is-danger", "Remove");
  await waitFor("document.querySelector('.orch-modal-scrim[aria-label=\"Remove worker\"] .orch-remove-warning')");
  await clickByText(".orch-modal-foot .small-button.is-danger", "Remove worker");
  await waitFor("!document.querySelector('.orch-modal-scrim[aria-label=\"Remove worker\"]')");
  await clickByText(".orch-pane.is-active .orch-tab", "Fleet");
  await waitFor("document.querySelectorAll('.worker-card').length === 2");
  const workersAfterRemove = await evaluate("document.querySelectorAll('.worker-card').length");
  await clickByText(".orch-pane.is-active .orch-tab", "Worktrees");
  await waitFor("document.querySelector('.worktrees-workspace')");
  const workerRemoved = await evaluate("(() => ({ worktrees: document.querySelectorAll('.worktree-card:not(.is-main)').length, toast: document.querySelector('.toast')?.textContent || '' }))()");
  check("Removing a worker stops and unlists only that worker while keeping its worktree", workersAfterRemove === 2 && workerRemoved.worktrees === worktreesBefore && workerRemoved.toast.includes("Removed W3 · Review"), JSON.stringify({ workersAfterRemove, workerRemoved }));

  await clickByText(".orch-pane.is-active .orch-tab", "Bots");
  await waitFor("(document.querySelector('.orch-pane.is-active .orch-empty-panel')?.textContent || '').includes('No bots yet')");
  const botsClean = await evaluate("(() => document.querySelectorAll('.bot-roster-row').length === 0 && !document.querySelector('.bot-memory-editor') && document.querySelector('.orch-empty-panel')?.textContent.includes('No bots yet'))()");
  await clickByText(".orch-empty-panel .small-button", "New bot");
  await waitFor("document.querySelectorAll('.bot-roster-row').length === 1");
  const botsShell = await evaluate("(() => ({ roster: document.querySelectorAll('.bot-roster-row').length, memory: Boolean(document.querySelector('.bot-memory-editor')), job: Boolean(document.querySelector('.bot-job-card textarea')) }))()");
  await evaluate(`(() => {
    const memory = document.querySelector('.bot-memory-editor');
    if (!memory) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(memory, memory.value + '\\n- Prefer small commits.\\n');
    memory.dispatchEvent(new Event('input', { bubbles: true }));
    const job = document.querySelector('.bot-job-card textarea');
    if (job) {
      const jobSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      jobSetter.call(job, 'Review the nightly checkout failure and propose a fix.');
      job.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  })()`);
  await sleep(100);
  const botMemoryPersisted = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); const stored = raw ? JSON.parse(raw) : null; return Boolean(stored?.orchestrate?.bots?.[0]?.soul?.includes('Prefer small commits.')); })()");
  await evaluate("document.querySelector('.bot-job-card .small-button.is-accent')?.click(); true");
  await waitFor("document.querySelector('.bot-inbox-row')", 5000);
  const botState = await evaluate("(() => ({ inbox: document.querySelectorAll('.bot-inbox-row').length, text: document.querySelector('.bot-inbox-row')?.textContent || '', toast: document.querySelector('.toast')?.textContent || '' }))()");
  check("Orca Bots starts empty, then persists a new bot and dispatches its inbox job", botsClean && botsShell.roster === 1 && botsShell.memory && botsShell.job && botMemoryPersisted && botState.inbox >= 1 && botState.text.includes("nightly checkout failure"), JSON.stringify({ botsClean, botsShell, botMemoryPersisted, botState }));

  // Orca branch-first workspace: projects -> branches -> agent sessions + shared memory.
  async function fillTopicField(selector, value) {
    const ok = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    if (!ok) throw new Error(`Missing topic field ${selector}`);
    await sleep(70);
  }

  async function fillOrcaModalField(labelText, value) {
    const ok = await evaluate(`(() => {
      const label = [...document.querySelectorAll('.orch-modal label')].find((node) => node.querySelector('span')?.textContent?.trim() === ${JSON.stringify(labelText)});
      const el = label?.querySelector('input, textarea');
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    if (!ok) throw new Error(`Missing worktree modal field ${labelText}`);
    await sleep(80);
  }

  await openOrcaTool("Topics");
  await waitFor("document.querySelector('.orca-branch-sidebar') && !document.querySelector('.orca-tools-view')");

  const projectsBeforeImport = await evaluate("document.querySelectorAll('.orca-project-group').length");
  await evaluate("window.__luminaPrompt = window.prompt; window.prompt = () => 'D:/Orca Branch Workspace'; true");
  await evaluate("document.querySelector('[data-orca-import-project=\"true\"]')?.click(); true");
  await waitFor(`document.querySelectorAll('.orca-project-group').length >= ${projectsBeforeImport + 1}`, 5000);
  await evaluate("window.prompt = window.__luminaPrompt; delete window.__luminaPrompt; true");
  await waitFor("[...document.querySelectorAll('.orca-project-group')].some((group) => group.textContent?.includes('Orca Branch Workspace'))");
  await waitFor("document.querySelector('.orca-project-group.is-selected')?.textContent?.includes('Orca Branch Workspace')", 5000);
  await sleep(450);
  const importedBranchSidebar = await evaluate(`(() => {
    const selected = document.querySelector('.orca-project-group.is-selected');
    const active = selected?.querySelector('.orca-branch-card.is-active');
    return {
      projects: document.querySelectorAll('.orca-project-group').length,
      selectedProject: selected?.querySelector('.orca-project-copy strong')?.textContent?.trim() || '',
      branches: selected?.querySelectorAll('.orca-branch-card').length || 0,
      activeBranch: active?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      activeGit: active?.getAttribute('data-orca-branch-git') || '',
      importVisible: [...document.querySelectorAll('[data-orca-import-project]')].some((node) => node.getBoundingClientRect().width > 0),
      legacyTreeRows: document.querySelectorAll('.orca-sidebar .topics-tree-row').length,
      sessionTabsInSidebar: document.querySelectorAll('.orca-sidebar .orca-session-tab').length,
    };
  })()`);
  check(
    "Orca restores visible project import and replaces session lists with project -> branch cards",
    importedBranchSidebar.selectedProject === "Orca Branch Workspace" &&
      importedBranchSidebar.branches >= 1 &&
      importedBranchSidebar.activeBranch.includes("Primary workspace") &&
      importedBranchSidebar.activeGit === "true" &&
      importedBranchSidebar.importVisible &&
      importedBranchSidebar.legacyTreeRows === 0 &&
      importedBranchSidebar.sessionTabsInSidebar === 0,
    JSON.stringify(importedBranchSidebar),
  );

  const nonGitBranchModel = await evaluate(`import('/src/components/OrcaBranchSidebar.tsx').then((mod) => {
    const groups = mod.buildOrcaProjectGroups({
      projectRoots: ['D:/Plain Folder'],
      worktrees: [],
      topics: [],
      gitInfoByRoot: { 'd:/plain folder': { available: false, branch: '' } },
      locale: 'en',
    });
    return {
      projects: groups.length,
      isGit: groups[0]?.isGit,
      branches: groups[0]?.branches.length,
      name: groups[0]?.branches[0]?.branchName,
      detail: groups[0]?.branches[0]?.branchDetail,
    };
  })`);
  check(
    "A folder without Git stays one whole-workspace card instead of showing invented branches",
    nonGitBranchModel.projects === 1 &&
      nonGitBranchModel.isGit === false &&
      nonGitBranchModel.branches === 1 &&
      nonGitBranchModel.name === "Whole folder" &&
      nonGitBranchModel.detail === "Plain Folder",
    JSON.stringify(nonGitBranchModel),
  );

  const gitWorktreeProjectModel = await evaluate(`import('/src/components/OrcaBranchSidebar.tsx').then((mod) => {
    const gitInfo = {
      available: true,
      branch: 'main',
      localBranches: ['main', 'fix/checkout', 'review'],
      branches: ['main', 'fix/checkout', 'review'],
      worktrees: [
        { path: 'D:/Repo', branch: 'main', head: '1111111', isMain: true, bare: false, detached: false, locked: false },
        { path: 'D:/Repo-worktrees/fix', branch: 'fix/checkout', head: '2222222', isMain: false, bare: false, detached: false, locked: false },
        { path: 'D:/Repo-worktrees/review', branch: 'review', head: '3333333', isMain: false, bare: false, detached: false, locked: false },
      ],
    };
    const managed = {
      id: 'wt-fix',
      name: 'Fix checkout',
      branch: 'fix/checkout',
      path: 'D:/Repo-worktrees/fix',
      repoRoot: 'D:/Repo',
      isMain: false,
      topicId: null,
      changedFiles: 2,
      additions: 5,
      deletions: 1,
      createdAt: 2,
    };
    const topic = {
      id: 'chat-review',
      rootId: 'chat-review',
      parentId: null,
      projectRoot: 'D:/Repo-worktrees/review',
      title: 'Review chat',
      lastActiveAt: 10,
      updatedAt: 10,
    };
    const groups = mod.buildOrcaProjectGroups({
      projectRoots: ['D:/Repo', 'D:/Repo-worktrees/fix'],
      worktrees: [managed],
      topics: [topic],
      gitInfoByRoot: { 'd:/repo': gitInfo, 'd:/repo-worktrees/fix': gitInfo },
      locale: 'en',
    });
    const branches = groups[0]?.branches || [];
    const fix = branches.find((branch) => branch.branchName === 'fix/checkout');
    const review = branches.find((branch) => branch.branchName === 'review');
    return {
      groups: groups.length,
      root: groups[0]?.root || '',
      branchNames: branches.map((branch) => branch.branchName),
      managedWorktreeId: fix?.worktreeId || '',
      managedExternal: fix?.isExternal,
      externalWorktreeId: review ? review.worktreeId : 'missing',
      external: review?.isExternal,
      externalSessions: review?.sessions.length || 0,
    };
  })`);
  check(
    "The sidebar folds linked roots into one project and lists every real Git worktree, including unmanaged external checkouts",
    gitWorktreeProjectModel.groups === 1 &&
      gitWorktreeProjectModel.root === 'D:/Repo' &&
      ['main', 'fix/checkout', 'review'].every((branch) => gitWorktreeProjectModel.branchNames.includes(branch)) &&
      gitWorktreeProjectModel.managedWorktreeId === 'wt-fix' &&
      gitWorktreeProjectModel.managedExternal === false &&
      gitWorktreeProjectModel.externalWorktreeId === null &&
      gitWorktreeProjectModel.external === true &&
      gitWorktreeProjectModel.externalSessions === 1,
    JSON.stringify(gitWorktreeProjectModel),
  );

  const branchesBeforeTopChat = await evaluate("document.querySelectorAll('.orca-branch-card').length");
  await evaluate("document.querySelector('[data-orca-new-session=\"true\"]')?.click(); true");
  await waitFor("document.querySelector('.orca-new-chat-menu')");
  const orcaAgentPicker = await evaluate(`(() => ({
    agents: [...document.querySelectorAll('.orca-new-chat-menu [data-orca-launch-agent]')].map((node) => node.getAttribute('data-orca-launch-agent')),
    branchAction: Boolean(document.querySelector('.orca-new-chat-menu [data-orca-new-branch-menu]')),
    importAction: Boolean(document.querySelector('.orca-new-chat-menu [data-orca-import-project-menu]')),
  }))()`);
  check(
    "Orca top + opens only a New chat agent picker before any session is created",
    ["codex", "claude", "hermes", "workbuddy", "antigravity", "grokbuild"].every((agent) => orcaAgentPicker.agents.includes(agent)) &&
      !orcaAgentPicker.branchAction &&
      !orcaAgentPicker.importAction,
    JSON.stringify(orcaAgentPicker),
  );

  await evaluate("document.querySelector('.orca-new-chat-menu [data-orca-launch-agent=\"codex\"]')?.click(); true");
  await waitFor("document.querySelector('.orca-session-tab.is-active .orca-session-tab-title')", 5000);
  await sleep(250);
  const codexSession = await evaluate(`(() => {
    const tab = document.querySelector('.orca-session-tab.is-active');
    const main = tab?.querySelector('.orca-session-tab-main');
    const agent = tab?.querySelector('.orca-session-tab-agent');
    return {
      tabs: document.querySelectorAll('.orca-session-tab').length,
      tabProvider: tab?.getAttribute('data-orca-session-provider') || '',
      tabAgentRight: agent?.getAttribute('data-orca-session-agent') || '',
      agentAfterTitle: Boolean(main && agent && (main.compareDocumentPosition(agent) & Node.DOCUMENT_POSITION_FOLLOWING)),
      centerAgentBadge: Boolean(document.querySelector('.orca-center-column [data-orca-thread-agent]')),
      memoryAgent: document.querySelector('.orca-memory-column [data-orca-memory-agent]')?.getAttribute('data-orca-memory-agent') || '',
      branchAgents: [...document.querySelectorAll('.orca-branch-card.is-active [data-orca-branch-agent]')].map((node) => node.getAttribute('data-orca-branch-agent')),
      title: document.querySelector('.orca-session-tab.is-active .orca-session-tab-title')?.textContent?.trim() || '',
      visibleComposers: [...document.querySelectorAll('.topics-composer, .composer-band, .reply-card')].filter((node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length,
      branchCards: document.querySelectorAll('.orca-branch-card').length,
    };
  })()`);
  check(
    "Choosing an agent in the top bar creates a tab and shows compact agent icons on the tab, memory layer, and branch card without a large chat header",
    codexSession.tabs === 1 &&
      codexSession.tabProvider === "codex" &&
      codexSession.tabAgentRight === "codex" &&
      codexSession.agentAfterTitle &&
      !codexSession.centerAgentBadge &&
      codexSession.memoryAgent === "codex" &&
      codexSession.branchAgents.includes("codex") &&
      codexSession.title === "Codex" &&
      codexSession.visibleComposers === 1 &&
      codexSession.branchCards === branchesBeforeTopChat,
    JSON.stringify(codexSession),
  );

  const collapsedTopicDetails = await evaluate(`(() => {
    const topbar = document.querySelector('.orca-session-topbar')?.getBoundingClientRect();
    const timeline = document.querySelector('.topics-timeline-scroll')?.getBoundingClientRect();
    return {
      inlineHeader: Boolean(document.querySelector('.orca-center-column .topics-thread-head')),
      popover: Boolean(document.querySelector('.topics-details-popover')),
      trigger: Boolean(document.querySelector('[data-orca-topic-details-trigger="true"]')),
      fullHeightChat: Boolean(topbar && timeline && timeline.top <= topbar.bottom + 2),
    };
  })()`);
  check(
    "Orca chat header is collapsed into a top-right popover trigger so the chat starts directly below the tab strip",
    collapsedTopicDetails.trigger &&
      !collapsedTopicDetails.inlineHeader &&
      !collapsedTopicDetails.popover &&
      collapsedTopicDetails.fullHeightChat,
    JSON.stringify(collapsedTopicDetails),
  );
  await setTopicDetailsOpen(true);
  const topicDetailsPopover = await evaluate(`(() => {
    const popover = document.querySelector('.topics-details-popover');
    return {
      open: Boolean(popover),
      portal: popover?.parentElement === document.body,
      title: Boolean(popover?.querySelector('h3, .topics-thread-title-row')),
      agentBadge: Boolean(popover?.querySelector('[data-orca-thread-agent], .topics-thread-agent-badge')),
      actions: popover?.querySelectorAll('.topics-thread-actions .small-button').length || 0,
      worktrees: Boolean(popover?.querySelector('.topics-worktree-section')),
      closeButton: Boolean(popover?.querySelector('.topics-details-close')),
      triggerExpanded: document.querySelector('[data-orca-topic-details-trigger="true"]')?.getAttribute('aria-expanded') || '',
    };
  })()`);
  check(
    "Topic details open as a portaled popover without a duplicate title or large agent badge and close from the top-right button",
    topicDetailsPopover.open &&
      topicDetailsPopover.portal &&
      !topicDetailsPopover.title &&
      !topicDetailsPopover.agentBadge &&
      topicDetailsPopover.actions >= 2 &&
      topicDetailsPopover.worktrees &&
      topicDetailsPopover.closeButton &&
      topicDetailsPopover.triggerExpanded === "true",
    JSON.stringify(topicDetailsPopover),
  );
  await setTopicDetailsOpen(false);

  await waitFor("document.querySelector('.topics-composer [data-orca-composer-model=\"codex\"] .codex-model-trigger') && document.querySelector('.topics-composer [data-orca-composer-permission=\"codex\"] .permission-trigger')", 5000);
  await waitFor("document.querySelector('[data-orca-context-project]') && document.querySelector('[data-orca-context-branch]') && document.querySelector('[data-orca-context-files]')", 5000);
  const composerBefore = await evaluate(`(() => ({
    provider: document.querySelector('.topics-composer-provider')?.textContent?.trim() || '',
    permission: document.querySelector('.topics-composer [data-orca-composer-permission=\"codex\"] .permission-control')?.getAttribute('data-permission-mode') || '',
    project: document.querySelector('[data-orca-context-project]')?.textContent?.trim() || '',
    branch: document.querySelector('[data-orca-context-branch]')?.textContent?.trim() || '',
    files: document.querySelector('[data-orca-context-files]')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
  }))()`);
  await evaluate("document.querySelector('.topics-composer [data-orca-composer-model=\"codex\"] .codex-model-trigger')?.click(); true");
  await waitFor("document.querySelector('.codex-model-popover [data-model-id=\"glm-5.4\"]')", 5000);
  await evaluate("document.querySelector('.codex-model-popover [data-model-id=\"glm-5.4\"]')?.click(); true");
  await evaluate("document.querySelector('.topics-composer textarea')?.click(); true");
  await waitFor("document.querySelector('.topics-composer .codex-model-trigger-name')?.textContent?.trim() === 'GLM-5.4'", 5000);
  await evaluate("document.querySelector('.topics-composer [data-orca-composer-permission=\"codex\"] .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover [data-permission-option=\"fullAccess\"]')", 5000);
  await evaluate("document.querySelector('.permission-popover [data-permission-option=\"fullAccess\"]')?.click(); true");
  await waitFor("document.querySelector('.topics-composer [data-orca-composer-permission=\"codex\"] .permission-control')?.getAttribute('data-permission-mode') === 'fullAccess'", 5000);
  const composerAfter = await evaluate(`(() => ({
    model: document.querySelector('.topics-composer .codex-model-trigger-name')?.textContent?.trim() || '',
    permission: document.querySelector('.topics-composer [data-orca-composer-permission=\"codex\"] .permission-control')?.getAttribute('data-permission-mode') || '',
  }))()`);
  check(
    "Topic composer exposes live model and permission selectors plus project, branch and changed-file context",
    composerBefore.provider.includes("Codex") &&
      /requestApproval|approveForMe/.test(composerBefore.permission) &&
      composerAfter.model === "GLM-5.4" &&
      composerAfter.permission === "fullAccess" &&
      composerBefore.project.includes("Orca Branch Workspace") &&
      composerBefore.branch.includes("main") &&
      /\d+ files/.test(composerBefore.files),
    JSON.stringify({ composerBefore, composerAfter }),
  );

  await evaluate("document.querySelector('[data-orca-new-session=\"true\"]')?.click(); true");
  await waitFor("document.querySelector('.orca-new-chat-menu')");
  await evaluate("document.querySelector('.orca-new-chat-menu [data-orca-launch-agent=\"claude\"]')?.click(); true");
  await waitFor("document.querySelectorAll('.orca-session-tab').length === 2", 5000);
  await sleep(300);
  const twoSessions = await evaluate(`(() => ({
    tabs: document.querySelectorAll('.orca-session-tab').length,
    activeProvider: document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-provider') || '',
    activeAgent: document.querySelector('.orca-session-tab.is-active [data-orca-session-agent]')?.getAttribute('data-orca-session-agent') || '',
    centerAgentBadge: Boolean(document.querySelector('.orca-center-column [data-orca-thread-agent]')),
    memoryAgent: document.querySelector('.orca-memory-column [data-orca-memory-agent]')?.getAttribute('data-orca-memory-agent') || '',
    branchAgents: [...new Set([...document.querySelectorAll('.orca-branch-card.is-active [data-orca-branch-agent]')].map((node) => node.getAttribute('data-orca-branch-agent')))].sort(),
  }))()`);
  check(
    "Multiple agent chats live as top tabs inside one branch while the branch card stacks their agent icons",
    twoSessions.tabs === 2 &&
      twoSessions.activeProvider === "claude" &&
      twoSessions.activeAgent === "claude" &&
      !twoSessions.centerAgentBadge &&
      twoSessions.memoryAgent === "claude" &&
      twoSessions.branchAgents.includes("codex") &&
      twoSessions.branchAgents.includes("claude"),
    JSON.stringify(twoSessions),
  );

  const compactAgentIconLayout = await evaluate(`(() => {
    const rect = (node) => {
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return { left: box.left, right: box.right, w: box.width, h: box.height };
    };
    const activeTab = document.querySelector('.orca-session-tab.is-active');
    const tabAgent = rect(activeTab?.querySelector('.orca-session-tab-agent'));
    const tabMark = rect(activeTab?.querySelector('.orca-session-tab-agent .provider-mark'));
    const close = rect(activeTab?.querySelector('.orca-session-tab-close'));
    const branchChips = [...document.querySelectorAll('.orca-branch-card.is-active .orca-branch-agent-chip')].map((chip) => ({
      chip: rect(chip),
      mark: rect(chip.querySelector('.provider-mark')),
    }));
    return {
      tabAgent,
      tabMark,
      closeGap: close && tabAgent ? close.left - tabAgent.right : -1,
      branchChips,
    };
  })()`);
  check(
    "Orca top-tab and branch-card agent marks stay compact and leave clear room for the tab close button",
    compactAgentIconLayout.tabAgent?.w <= 15 &&
      compactAgentIconLayout.tabMark?.w <= 14 &&
      compactAgentIconLayout.closeGap >= 1 &&
      compactAgentIconLayout.branchChips.length === 2 &&
      compactAgentIconLayout.branchChips.every((item) => item.chip?.w <= 20 && item.chip?.h <= 20 && item.mark?.w <= 14 && item.mark?.h <= 14),
    JSON.stringify(compactAgentIconLayout),
  );

  await waitFor("document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-provider') === 'claude'");
  const claudeIndependent = await evaluate(`(() => ({
    title: document.querySelector('.orca-session-tab.is-active .orca-session-tab-title')?.textContent?.trim() || '',
    model: document.querySelector('.topics-composer .codex-model-trigger-name')?.textContent?.trim() || '',
    permission: document.querySelector('.topics-composer [data-orca-composer-permission=\"claude\"] .permission-control')?.getAttribute('data-permission-mode') || '',
  }))()`);
  await evaluate("document.querySelector('.orca-session-tab[data-orca-session-provider=\"codex\"] .orca-session-tab-main')?.click(); true");
  await waitFor("document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-provider') === 'codex'");
  const codexPersisted = await evaluate(`(() => ({
    model: document.querySelector('.topics-composer .codex-model-trigger-name')?.textContent?.trim() || '',
    permission: document.querySelector('.topics-composer [data-orca-composer-permission=\"codex\"] .permission-control')?.getAttribute('data-permission-mode') || '',
  }))()`);
  check(
    "Model and permission settings persist independently per agent thread and new thread titles use the agent name",
    claudeIndependent.title === "Claude Code" &&
      claudeIndependent.permission === "manual" &&
      claudeIndependent.model !== "GLM-5.4" &&
      codexPersisted.model === "GLM-5.4" &&
      codexPersisted.permission === "fullAccess",
    JSON.stringify({ claudeIndependent, codexPersisted }),
  );
  await evaluate("document.querySelector('.orca-session-tab[data-orca-session-provider=\"claude\"] .orca-session-tab-main')?.click(); true");
  await waitFor("document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-provider') === 'claude'");

  await fillTopicField(".topics-composer textarea", "决定：所有对话统一使用中文，并自动共享上下文记忆。");
  await evaluate("document.querySelector('.topics-composer-buttons .small-button.is-accent')?.click(); true");
  await waitFor("document.querySelector('.topics-timeline')?.textContent?.includes('决定：继续聚焦')", 6000);
  await waitFor("[...document.querySelectorAll('.orca-memory-column .topics-memory-card')].some((card) => card.textContent?.includes('统一使用中文'))", 4000);
  await evaluate("document.querySelector('.orca-session-tab[data-orca-session-provider=\"codex\"] .orca-session-tab-main')?.click(); true");
  await waitFor("document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-provider') === 'codex'");
  await sleep(200);
  await fillTopicField(".topics-composer textarea", "之前共享记忆里决定了什么？");
  await evaluate("document.querySelector('.topics-composer-buttons .small-button.is-accent')?.click(); true");
  await waitFor("(document.querySelector('.topics-timeline')?.textContent || '').includes('统一使用中文')", 6000);
  const sharedMemorySessions = await evaluate(`(() => ({
    activeProvider: document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-provider') || '',
    activeAgentIcon: document.querySelector('.orca-session-tab.is-active [data-orca-session-agent]')?.getAttribute('data-orca-session-agent') || '',
    centerAgentBadge: Boolean(document.querySelector('.orca-center-column [data-orca-thread-agent]')),
    memoryVisible: [...document.querySelectorAll('.orca-memory-column .topics-memory-card')].some((card) => card.textContent?.includes('统一使用中文')),
    readSharedMemory: (document.querySelector('.topics-timeline')?.textContent || '').includes('我读取到了当前话题可用的共享记忆'),
  }))()`);
  check(
    "Switching agent sessions keeps the selected agent icons in sync and injects shared memory into the sibling chat",
    sharedMemorySessions.activeProvider === "codex" &&
      sharedMemorySessions.activeAgentIcon === "codex" &&
      !sharedMemorySessions.centerAgentBadge &&
      sharedMemorySessions.memoryVisible &&
      sharedMemorySessions.readSharedMemory,
    JSON.stringify(sharedMemorySessions),
  );

  const closedCodexId = await evaluate("document.querySelector('.orca-session-tab[data-orca-session-provider=\"codex\"]')?.getAttribute('data-orca-session-tab') || ''");
  await evaluate("document.querySelector('.orca-session-tab[data-orca-session-provider=\"codex\"] .orca-session-tab-close')?.click(); true");
  await waitFor("document.querySelectorAll('.orca-session-tab').length === 1");
  await waitFor(`JSON.parse(localStorage.getItem('lumina.orca.closedSessions.v1') || '[]').includes(${JSON.stringify(closedCodexId)})`, 3000);
  await evaluate(`(() => {
    const branch = document.querySelector('.orca-branch-card.is-active');
    branch?.querySelector('[data-orca-branch-agent="codex"]')?.click();
    return Boolean(branch);
  })()`);
  await waitFor("document.querySelectorAll('.orca-session-tab').length === 2 && document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-provider') === 'codex'");
  await waitFor(`!JSON.parse(localStorage.getItem('lumina.orca.closedSessions.v1') || '[]').includes(${JSON.stringify(closedCodexId)})`, 3000);
  const reopenedAgentTab = await evaluate(`(() => ({
    tabs: document.querySelectorAll('.orca-session-tab').length,
    activeProvider: document.querySelector('.orca-session-tab.is-active')?.getAttribute('data-orca-session-provider') || '',
    rightIcon: document.querySelector('.orca-session-tab.is-active [data-orca-session-agent]')?.getAttribute('data-orca-session-agent') || '',
    persistedClosed: JSON.parse(localStorage.getItem('lumina.orca.closedSessions.v1') || '[]'),
  }))()`);
  check(
    "Closing an agent tab persists its closed state, keeps its branch icon, and reopening it clears the persisted close",
    Boolean(closedCodexId) &&
      reopenedAgentTab.tabs === 2 &&
      reopenedAgentTab.activeProvider === "codex" &&
      reopenedAgentTab.rightIcon === "codex" &&
      !reopenedAgentTab.persistedClosed.includes(closedCodexId),
    JSON.stringify({ closedCodexId, reopenedAgentTab }),
  );

  await evaluate("document.querySelector('.orca-session-tab[data-orca-session-provider=\"codex\"] .orca-session-tab-main')?.click(); true");
  await waitFor("document.querySelector('.orca-session-tab.is-active .orca-session-tab-title')?.textContent?.trim() === 'Codex'");
  const linkedTopicTitle = await evaluate("document.querySelector('.orca-session-tab.is-active .orca-session-tab-title')?.textContent?.trim() || ''");

  await setTopicDetailsOpen(true);
  await evaluate("document.querySelector('[data-orca-new-worktree-from-topic=\"true\"]')?.click(); true");
  await waitFor("document.querySelector('.orch-modal-scrim[aria-label=\"Create worktree\"] .orch-modal')");
  await waitFor("document.querySelector('[data-worktree-branch-choice]') && document.querySelector('[data-worktree-new-branch-name]') && document.querySelector('[data-worktree-base-branch]')", 5000);
  const worktreeBranchUi = await evaluate(`(() => {
    const choice = document.querySelector('[data-worktree-branch-choice]');
    const existing = choice?.querySelector('[data-worktree-branch-mode="existing"]');
    const fresh = choice?.querySelector('[data-worktree-branch-mode="new"]');
    const base = choice?.querySelector('[data-worktree-base-branch]');
    return {
      exists: Boolean(choice),
      existingLabel: existing?.closest('label')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      newLabel: fresh?.closest('label')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      existingDisabled: Boolean(existing?.disabled),
      defaultNew: Boolean(fresh?.checked),
      newBranchInput: Boolean(choice?.querySelector('[data-worktree-new-branch-name]')),
      baseBranch: base?.value || '',
      baseOptions: [...(base?.querySelectorAll('option') || [])].map((option) => option.value),
      branchFromLabel: [...(choice?.querySelectorAll('label span') || [])].some((node) => node.textContent?.trim() === 'Branch from'),
    };
  })()`);
  check(
    "New worktree modal offers Existing branch / New branch, a branch-from picker and automatic or custom new branch names",
    worktreeBranchUi.exists &&
      worktreeBranchUi.existingLabel.includes("Existing branch") &&
      worktreeBranchUi.newLabel.includes("New branch") &&
      worktreeBranchUi.newLabel.includes("Create a new local branch") &&
      !worktreeBranchUi.existingDisabled &&
      worktreeBranchUi.defaultNew &&
      worktreeBranchUi.newBranchInput &&
      worktreeBranchUi.baseBranch === "main" &&
      worktreeBranchUi.baseOptions.includes("main") &&
      worktreeBranchUi.branchFromLabel,
    JSON.stringify(worktreeBranchUi),
  );
  await fillOrcaModalField("Name", "Topic Linked Worktree");
  await fillOrcaModalField("New branch name", "worktree/topic-linked");
  await fillOrcaModalField("Initial task (optional)", "修复 checkout 超时并补充测试，保留 Topic-first 关联。");
  await evaluate("document.querySelector('[data-worktree-create=\"true\"]')?.click(); true");
  await waitFor("[...document.querySelectorAll('.orca-branch-card')].some((card) => card.textContent?.includes('Topic Linked Worktree'))", 6000);
  await waitFor("(document.querySelector('.topics-timeline')?.textContent || '').includes('Worker W1 · done')", 7000);
  await setTopicDetailsOpen(true);
  const topicWorktreeFlow = await evaluate(`(() => {
    const worktreeCard = [...document.querySelectorAll('.topics-worktree-card')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    const branchCard = [...document.querySelectorAll('.orca-branch-card')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    return {
      modalClosed: !document.querySelector('.orch-modal-scrim[aria-label="Create worktree"]'),
      worktreeCard: Boolean(worktreeCard),
      cardText: worktreeCard?.textContent || '',
      branchCard: Boolean(branchCard),
      branchText: branchCard?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      branchKey: branchCard?.getAttribute('data-orca-branch') || '',
      branchAgents: [...(branchCard?.querySelectorAll('[data-orca-branch-agent]') || [])].map((node) => node.getAttribute('data-orca-branch-agent')),
      timeline: document.querySelector('.topics-timeline')?.textContent || '',
      status: document.querySelector('.topics-status-chip')?.textContent?.trim() || '',
      wroteBack: Boolean(worktreeCard?.textContent?.includes('W1 · done')),
    };
  })()`);
  check(
    "Creating a worktree from a Topic creates the chosen branch, runs a worker, moves the agent icon to that worktree and writes the result back",
    topicWorktreeFlow.modalClosed &&
      topicWorktreeFlow.worktreeCard &&
      topicWorktreeFlow.branchCard &&
      topicWorktreeFlow.branchText.includes("worktree/topic-linked") &&
      topicWorktreeFlow.branchKey.startsWith("worktree:") &&
      topicWorktreeFlow.branchAgents.includes("codex") &&
      topicWorktreeFlow.cardText.includes("W1") &&
      topicWorktreeFlow.timeline.includes("Worker W1 · done") &&
      topicWorktreeFlow.wroteBack &&
      topicWorktreeFlow.status !== "Running",
    JSON.stringify(topicWorktreeFlow),
  );

  await waitFor(
    "[...document.querySelectorAll('.orca-memory-column .topics-memory-card')].some((card) => card.textContent?.includes('Topic Linked Worktree'))",
    5000,
  );
  const linkedWorkerMemory = await evaluate(`(() => ({
    cards: document.querySelectorAll('.orca-memory-column .topics-memory-card').length,
    workerResult: [...document.querySelectorAll('.orca-memory-column .topics-memory-card')].some((card) => card.textContent?.includes('Topic Linked Worktree') && card.textContent?.includes('W1')),
    workspace: Boolean(document.querySelector('.orca-memory-column .topics-memory-panel')),
  }))()`);
  check(
    "Worker completion writes a linked result into the Topic shared memory",
    linkedWorkerMemory.workerResult && linkedWorkerMemory.workspace,
    JSON.stringify(linkedWorkerMemory),
  );

  await evaluate(`(() => {
    const card = [...document.querySelectorAll('.topics-worktree-card')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    card?.querySelector('.small-button.is-danger')?.click();
    return Boolean(card);
  })()`);
  await waitFor("![...document.querySelectorAll('.topics-worktree-card')].some((card) => card.textContent?.includes('Topic Linked Worktree'))");
  await waitFor(`(() => {
    const card = [...document.querySelectorAll('.orca-branch-card')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    return Boolean(card) && card.querySelectorAll('[data-orca-branch-agent]').length === 0;
  })()`);
  await clickByText(".topics-worktree-section-head .small-button", "Link existing");
  await waitFor("document.querySelector('.topics-link-modal')");
  const linkExistingClicked = await evaluate(`(() => {
    const row = [...document.querySelectorAll('.topics-link-row')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    row?.querySelector('.small-button.is-accent')?.click();
    return Boolean(row);
  })()`);
  await waitFor("!document.querySelector('.topics-link-modal')");
  await setTopicDetailsOpen(true);
  await waitFor("[...document.querySelectorAll('.topics-worktree-card')].some((card) => card.textContent?.includes('Topic Linked Worktree'))");
  await waitFor(`(() => {
    const card = [...document.querySelectorAll('.orca-branch-card')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    return Boolean(card?.querySelector('[data-orca-branch-agent="codex"]'));
  })()`);
  check(
    "Unlinking a branch returns the agent icon to the primary branch, and attaching it moves the icon back",
    linkExistingClicked,
    String(linkExistingClicked),
  );

  const openTopicWorkerChat = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.topics-worktree-card')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    const button = [...(card?.querySelectorAll('.small-button') || [])].find((item) => item.textContent?.includes('Chat'));
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor("document.querySelector('.worker-chat-workspace')");
  const workerChatTopic = await evaluate(`document.querySelector('.worker-topic-chip')?.textContent?.includes(${JSON.stringify(linkedTopicTitle)}) || false`);
  check(
    "Topic-linked Worker Chat carries the Topic relationship and can return to the Topic",
    openTopicWorkerChat && workerChatTopic,
    JSON.stringify({ openTopicWorkerChat, workerChatTopic }),
  );
  await evaluate("document.querySelector('.orca-back-button')?.click(); true");
  await waitFor("!document.querySelector('.orca-tools-view') && document.querySelector('.orca-mode-shell') && document.querySelector('.orca-branch-sidebar')");
  await setTopicDetailsOpen(true);

  const openTopicReview = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.topics-worktree-card')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    const button = [...(card?.querySelectorAll('.small-button') || [])].find((item) => item.textContent?.includes('Review'));
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor("document.querySelector('.review-workspace')");
  const reviewTopicLink = await evaluate(`document.querySelector('.review-topic-chip')?.textContent?.includes(${JSON.stringify(linkedTopicTitle)}) || false`);
  check(
    "Review keeps the linked Topic visible and navigable",
    openTopicReview && reviewTopicLink,
    JSON.stringify({ openTopicReview, reviewTopicLink }),
  );
  await evaluate("document.querySelector('.orca-back-button')?.click(); true");
  await waitFor("!document.querySelector('.orca-tools-view') && document.querySelector('.orca-mode-shell') && document.querySelector('.orca-branch-sidebar')");
  await setTopicDetailsOpen(true);

  const openTopicWorktreeOverview = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.topics-worktree-card')].find((item) => item.textContent?.includes('Topic Linked Worktree'));
    const button = [...(card?.querySelectorAll('.small-button') || [])].find((item) => item.textContent?.includes('Worktree'));
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor("document.querySelector('.worktrees-workspace')");
  const worktreeOverview = await evaluate(`(() => ({
    global: (document.querySelector('.worktrees-toolbar')?.textContent || '').includes('global overview'),
    linked: [...document.querySelectorAll('.worktree-card[data-topic-id]')].some((card) => card.textContent?.includes(${JSON.stringify(linkedTopicTitle)})),
    chip: document.querySelector('.worktree-topic-chip')?.textContent?.includes(${JSON.stringify(linkedTopicTitle)}) || false,
  }))()`);
  check(
    "Worktrees is a global overview that keeps the Topic link and can jump back",
    openTopicWorktreeOverview && worktreeOverview.global && worktreeOverview.linked && worktreeOverview.chip,
    JSON.stringify({ openTopicWorktreeOverview, worktreeOverview }),
  );
  await evaluate("document.querySelector('.orca-back-button')?.click(); true");
  await waitFor("!document.querySelector('.orca-tools-view') && document.querySelector('.orca-mode-shell') && document.querySelector('.orca-branch-sidebar')");

  // Orca sidebar bots, project/branch controls and context menus
  await waitFor("document.querySelector('[data-orca-bots-section]') && document.querySelector('.orca-bot-row')", 5000);
  const botId = await evaluate("document.querySelector('.orca-bot-row')?.getAttribute('data-orca-bot-row') || ''");
  await evaluate("document.querySelector('[data-orca-bots-search]')?.click(); true");
  await waitFor("document.activeElement === document.querySelector('.orca-branches-search input')", 3000);
  const botSearchFocused = await evaluate("document.activeElement === document.querySelector('.orca-branches-search input')");
  await evaluate(`(() => { const row = document.querySelector('.orca-bot-row'); if (!row) return false; const r = row.getBoundingClientRect(); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 24, clientY: r.top + 12 })); return true; })()`);
  await waitFor("document.querySelector('.orca-context-menu')");
  const botMenuState = await evaluate(`(() => {
    const menu = document.querySelector('.orca-context-menu');
    const rect = menu.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(24, rect.height / 2));
    return {
      parentBody: menu.parentElement === document.body,
      zIndex: Number(getComputedStyle(menu).zIndex),
      hit: Boolean(hit?.closest('.orca-context-menu')),
      items: [...menu.querySelectorAll('button')].map((node) => node.textContent?.trim() || ''),
      runAction: Boolean(menu.querySelector('[data-orca-run-bot]')),
    };
  })()`);
  await evaluate(`(() => { const button = [...document.querySelectorAll('.orca-context-menu button')].find((node) => node.textContent?.includes('Pause bot')); button?.click(); return Boolean(button); })()`);
  await waitFor(`JSON.parse(localStorage.getItem('lumina.settings.v1') || '{}')?.orchestrate?.bots?.find((bot) => bot.id === ${JSON.stringify(botId)})?.enabled === false`, 5000);
  await waitFor("!document.querySelector('.orca-context-menu')", 5000);
  await sleep(80);
  await evaluate(`(() => { const row = document.querySelector('.orca-bot-row'); const r = row.getBoundingClientRect(); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 24, clientY: r.top + 12 })); return true; })()`);
  await waitFor("document.querySelector('.orca-context-menu')");
  await evaluate(`(() => { const button = [...document.querySelectorAll('.orca-context-menu button')].find((node) => node.textContent?.includes('Resume bot')); button?.click(); return Boolean(button); })()`);
  await waitFor(`JSON.parse(localStorage.getItem('lumina.settings.v1') || '{}')?.orchestrate?.bots?.find((bot) => bot.id === ${JSON.stringify(botId)})?.enabled === true`, 5000);

  const botsBeforeAdd = await evaluate("document.querySelectorAll('.orca-bot-row').length");
  await evaluate("document.querySelector('[data-orca-bots-add]')?.click(); true");
  await waitFor(`document.querySelectorAll('.orca-bot-row').length === ${botsBeforeAdd + 1} && document.querySelector('.orca-tools-view .bots-workspace')`, 5000);
  const newBotId = await evaluate("(() => { const rows = [...document.querySelectorAll('.orca-bot-row')]; return rows[rows.length - 1]?.getAttribute('data-orca-bot-row') || ''; })()");
  await evaluate(`(() => { const row = document.querySelector('[data-orca-bot-row="${newBotId}"]'); if (!row) return false; const r = row.getBoundingClientRect(); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 24, clientY: r.top + 12 })); return true; })()`);
  await waitFor("document.querySelector('.orca-context-menu')");
  await evaluate("document.querySelector('[data-orca-delete-bot]')?.click(); true");
  await waitFor(`document.querySelectorAll('.orca-bot-row').length === ${botsBeforeAdd}`, 5000);
  const botSettingsAfterDelete = await evaluate("JSON.parse(localStorage.getItem('lumina.settings.v1') || '{}')?.orchestrate?.bots?.length ?? 0");
  await evaluate("document.querySelector('.orca-back-button')?.click(); true");
  await waitFor("!document.querySelector('.orca-tools-view') && document.querySelector('.orca-branch-sidebar')");
  await sleep(120);
  check(
    "Orca sidebar restores Bots with query focus, real pause/resume, create and delete actions plus top-layer right-click menu",
    botMenuState.parentBody &&
      botMenuState.zIndex >= 5000 &&
      botMenuState.hit &&
      botMenuState.items.includes("Open bot") &&
      botMenuState.items.includes("Edit bot") &&
      botMenuState.items.includes("New bot") &&
      botMenuState.runAction &&
      botSearchFocused &&
      botSettingsAfterDelete === botsBeforeAdd,
    JSON.stringify({ botMenuState, botSearchFocused, botsBeforeAdd, botSettingsAfterDelete }),
  );

  await evaluate("document.querySelector('.orca-project-group.is-selected .orca-branch-card.is-primary')?.click(); true");
  await waitFor("document.querySelector('.orca-branch-card.is-active.is-primary')");
  await sleep(120);
  await evaluate(`(() => { const head = document.querySelector('.orca-project-group.is-selected .orca-project-head'); const r = head.getBoundingClientRect(); head.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 24, clientY: r.top + 12 })); return Boolean(head); })()`);
  await waitFor("document.querySelector('.orca-context-menu')");
  const projectMenuState = await evaluate(`(() => {
    const menu = document.querySelector('.orca-context-menu');
    const rect = menu.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(24, rect.height / 2));
    return {
      parentBody: menu.parentElement === document.body,
      zIndex: Number(getComputedStyle(menu).zIndex),
      hit: Boolean(hit?.closest('.orca-context-menu')),
      items: [...menu.querySelectorAll('button')].map((node) => node.textContent?.trim() || ''),
    };
  })()`);
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
  await waitFor("!document.querySelector('.orca-context-menu')");
  await evaluate("document.querySelector('.orca-project-group.is-selected [data-orca-project-more]')?.click(); true");
  await waitFor("document.querySelector('.orca-context-menu [data-orca-project-menu-new-worktree]')");
  const projectMoreWorks = await evaluate("Boolean(document.querySelector('.orca-context-menu [data-orca-project-menu-new-worktree]'))");
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
  await waitFor("!document.querySelector('.orca-context-menu')");
  await evaluate("document.querySelector('.orca-project-group.is-selected [data-orca-new-worktree]')?.click(); true");
  await waitFor("document.querySelector('.orch-modal-scrim[aria-label=\"Create worktree\"] .orch-modal')");
  await waitFor("document.querySelector('[data-worktree-branch-choice]') && document.querySelector('[data-worktree-new-branch-name]')", 5000);
  const projectPlusWorks = await evaluate("Boolean(document.querySelector('.orch-modal-scrim[aria-label=\"Create worktree\"] .orch-modal'))");
  await evaluate("document.querySelector('[data-worktree-branch-mode=\"existing\"]')?.click(); true");
  await waitFor("document.querySelector('[data-worktree-existing-branch]')");
  const existingBranchModal = await evaluate(`(() => {
    const select = document.querySelector('[data-worktree-existing-branch]');
    return {
      selectedMode: document.querySelector('[data-worktree-branch-mode="existing"]')?.checked === true,
      options: [...(select?.querySelectorAll('option') || [])].map((option) => option.value),
      value: select?.value || '',
      newNameHidden: !document.querySelector('[data-worktree-new-branch-name]'),
      baseHidden: !document.querySelector('[data-worktree-base-branch]'),
    };
  })()`);
  check(
    "Existing branch mode lists reusable local branches and hides checked-out branches that Git cannot attach twice",
    existingBranchModal.selectedMode &&
      existingBranchModal.options.includes("feature/agent-detail") &&
      !existingBranchModal.options.includes("main") &&
      existingBranchModal.value === "feature/agent-detail" &&
      existingBranchModal.newNameHidden &&
      existingBranchModal.baseHidden,
    JSON.stringify(existingBranchModal),
  );
  await evaluate("document.querySelector('.orch-modal-scrim[aria-label=\"Create worktree\"] .orch-modal-head .icon-button')?.click(); true");
  await waitFor("!document.querySelector('.orch-modal-scrim[aria-label=\"Create worktree\"]')");

  const tabsBeforeBranchChat = await evaluate("document.querySelectorAll('.orca-session-tab').length");
  await evaluate(`(() => { const card = document.querySelector('.orca-branch-card.is-active'); const r = card.getBoundingClientRect(); card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 24, clientY: r.top + 12 })); return Boolean(card); })()`);
  await waitFor("document.querySelector('.orca-context-menu')");
  const branchMenuState = await evaluate(`(() => {
    const menu = document.querySelector('.orca-context-menu');
    const rect = menu.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(24, rect.height / 2));
    return {
      parentBody: menu.parentElement === document.body,
      zIndex: Number(getComputedStyle(menu).zIndex),
      hit: Boolean(hit?.closest('.orca-context-menu')),
      items: [...menu.querySelectorAll('button')].map((node) => node.textContent?.trim() || ''),
    };
  })()`);
  await evaluate(`(() => { const button = [...document.querySelectorAll('.orca-context-menu button')].find((node) => node.textContent?.trim() === 'New chat'); button?.click(); return Boolean(button); })()`);
  await waitFor(`document.querySelectorAll('.orca-session-tab').length === ${tabsBeforeBranchChat + 1}`, 5000);
  const managedBranchFound = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.orca-branch-card')].find((node) => Boolean(node.getAttribute('data-orca-worktree-id')));
    if (!card) return false;
    const r = card.getBoundingClientRect();
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 24, clientY: r.top + 12 }));
    return true;
  })()`);
  await waitFor("document.querySelector('.orca-context-menu')");
  const managedBranchMenuState = await evaluate(`(() => {
    const menu = document.querySelector('.orca-context-menu');
    return {
      items: [...menu.querySelectorAll('button')].map((node) => node.textContent?.trim() || ''),
      parentBody: menu.parentElement === document.body,
    };
  })()`);
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
  await waitFor("!document.querySelector('.orca-context-menu')");
  check(
    "Project + and ... controls and project/branch right-click menus are functional and render above the workspace",
    projectMenuState.parentBody &&
      projectMenuState.zIndex >= 5000 &&
      projectMenuState.hit &&
      projectMenuState.items.includes("New worktree") &&
      projectMenuState.items.includes("Hand to bot…") &&
      projectMenuState.items.includes("Open terminal") &&
      projectMenuState.items.includes("Remove from Orca") &&
      projectMoreWorks &&
      projectPlusWorks &&
      branchMenuState.parentBody &&
      branchMenuState.zIndex >= 5000 &&
      branchMenuState.hit &&
      branchMenuState.items.includes("Open branch") &&
      branchMenuState.items.includes("New chat") &&
      branchMenuState.items.includes("New worktree") &&
      branchMenuState.items.includes("Open terminal") &&
      managedBranchFound &&
      managedBranchMenuState.parentBody &&
      managedBranchMenuState.items.includes("Review changes") &&
      managedBranchMenuState.items.includes("Merge worktree") &&
      managedBranchMenuState.items.includes("Remove worktree"),
    JSON.stringify({ projectMenuState, projectMoreWorks, projectPlusWorks, branchMenuState, managedBranchMenuState, tabsBeforeBranchChat }),
  );

  const projectCountBeforeRemove = await evaluate("document.querySelectorAll('.orca-project-group').length");
  await evaluate("window.__luminaPrompt = window.prompt; window.prompt = () => 'D:/Orca Remove Me'; true");
  await evaluate("document.querySelector('[data-orca-import-project=\"true\"]')?.click(); true");
  await waitFor("[...document.querySelectorAll('.orca-project-group')].some((group) => group.textContent?.includes('Orca Remove Me'))", 5000);
  await waitFor("document.querySelector('.orca-project-group.is-selected')?.textContent?.includes('Orca Remove Me')", 5000);
  await evaluate("window.prompt = window.__luminaPrompt; delete window.__luminaPrompt; true");
  await evaluate(`(() => { const group = [...document.querySelectorAll('.orca-project-group')].find((node) => node.textContent?.includes('Orca Remove Me')); const button = group?.querySelector('[data-orca-project-more]'); button?.click(); return Boolean(button); })()`);
  await waitFor("document.querySelector('[data-orca-remove-project]')");
  await evaluate("document.querySelector('[data-orca-remove-project]')?.click(); true");
  await waitFor("![...document.querySelectorAll('.orca-project-group')].some((group) => group.textContent?.includes('Orca Remove Me'))", 5000);
  await waitFor(`document.querySelectorAll('.orca-project-group').length === ${projectCountBeforeRemove}`, 5000);
  const projectRemoval = await evaluate(`(() => {
    const settings = JSON.parse(localStorage.getItem('lumina.settings.v1') || '{}');
    const removed = JSON.parse(localStorage.getItem('lumina.orca.removedProjects.v1') || '[]');
    return {
      settingsRoots: settings?.orchestrate?.projectRoots || [],
      removed,
      selected: document.querySelector('.orca-project-group.is-selected .orca-project-copy strong')?.textContent?.trim() || '',
    };
  })()`);
  check(
    "Remove from Orca removes a project from the sidebar and persisted project roots without touching disk",
    !projectRemoval.settingsRoots.some((root) => root.toLowerCase().includes('orca remove me')) &&
      projectRemoval.removed.includes('d:/orca remove me') &&
      projectRemoval.selected !== 'Orca Remove Me',
    JSON.stringify(projectRemoval),
  );

  await evaluate("document.querySelector('.orca-project-group.is-selected .orca-branch-card.is-primary')?.click(); true");
  await waitFor("document.querySelector('.orca-branch-card.is-active.is-primary')");

  let tabCount = await evaluate("document.querySelectorAll('.orca-session-tab').length");
  const wrapAgents = ["hermes", "workbuddy", "antigravity", "grokbuild", "codex", "claude"];
  for (let index = 0; tabCount < 14; index += 1) {
    const agent = wrapAgents[index % wrapAgents.length];
    await evaluate("document.querySelector('[data-orca-new-session=\"true\"]')?.click(); true");
    await waitFor("document.querySelector('.orca-new-chat-menu')");
    await evaluate(`document.querySelector('.orca-new-chat-menu [data-orca-launch-agent="${agent}"]')?.click(); true`);
    await waitFor(`document.querySelectorAll('.orca-session-tab').length >= ${tabCount + 1}`, 5000);
    await sleep(80);
    tabCount += 1;
  }

  const wrappedTabs = await evaluate(`(() => {
    const strip = document.querySelector('.orca-session-tab-strip');
    const tabs = [...strip.querySelectorAll('.orca-session-tab')];
    const rows = [...new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().top)))].sort((a, b) => a - b);
    const firstLeft = Math.min(...tabs.filter((tab) => Math.round(tab.getBoundingClientRect().top) === rows[0]).map((tab) => tab.getBoundingClientRect().left));
    const secondLeft = rows.length > 1
      ? Math.min(...tabs.filter((tab) => Math.round(tab.getBoundingClientRect().top) === rows[1]).map((tab) => tab.getBoundingClientRect().left))
      : firstLeft;
    const stripRect = strip.getBoundingClientRect();
    return {
      count: tabs.length,
      flexWrap: getComputedStyle(strip).flexWrap,
      justifyContent: getComputedStyle(strip).justifyContent,
      rows: rows.length,
      firstLeft,
      secondLeft,
      tabHeight: Math.round(tabs[0]?.getBoundingClientRect().height || 0),
      stripHeight: Math.round(stripRect.height),
      overflowX: strip.scrollWidth > strip.clientWidth + 1,
    };
  })()`);
  check(
    "Many session tabs shrink and wrap onto a second left-aligned row without horizontal overflow",
    wrappedTabs.count >= 14 &&
      wrappedTabs.flexWrap === "wrap" &&
      ["flex-start", "flow-start", "normal"].includes(wrappedTabs.justifyContent) &&
      wrappedTabs.rows >= 2 &&
      Math.abs(wrappedTabs.secondLeft - wrappedTabs.firstLeft) <= 2 &&
      wrappedTabs.tabHeight <= 26 &&
      wrappedTabs.stripHeight <= 56 &&
      !wrappedTabs.overflowX,
    JSON.stringify(wrappedTabs),
  );

  const runSessionContextAction = async (selector) => {
    await evaluate(`(() => {
      const tab = document.querySelector(${JSON.stringify(selector)}) || document.querySelector('.orca-session-tab.is-active') || document.querySelector('.orca-session-tab');
      if (!tab) return false;
      const rect = tab.getBoundingClientRect();
      tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: rect.left + Math.min(24, rect.width / 2), clientY: rect.top + Math.min(12, rect.height / 2) }));
      return true;
    })()`);
    await waitFor("document.querySelector('.orca-context-menu')");
  };

  await runSessionContextAction('.orca-session-tab.is-active');
  const sessionMenuState = await evaluate(`(() => {
    const menu = document.querySelector('.orca-context-menu');
    const rect = menu.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(24, rect.height / 2));
    return {
      parentBody: menu.parentElement === document.body,
      zIndex: Number(getComputedStyle(menu).zIndex),
      hit: Boolean(hit?.closest('.orca-context-menu')),
      items: [...menu.querySelectorAll('button')].map((node) => node.textContent?.trim() || ''),
      sameAgent: Boolean(menu.querySelector('[data-orca-session-menu-new-same-agent]')),
      closeOthers: Boolean(menu.querySelector('[data-orca-session-menu-close-others]')),
      closeAll: Boolean(menu.querySelector('[data-orca-session-menu-close-all]')),
    };
  })()`);
  const tabsBeforeSameAgent = await evaluate("document.querySelectorAll('.orca-session-tab').length");
  await evaluate("document.querySelector('[data-orca-session-menu-new-same-agent]')?.click(); true");
  await waitFor(`document.querySelectorAll('.orca-session-tab').length === ${tabsBeforeSameAgent + 1}`, 5000);

  await runSessionContextAction('.orca-session-tab.is-active');
  await evaluate("document.querySelector('[data-orca-session-menu-close-others]')?.click(); true");
  await waitFor("document.querySelectorAll('.orca-session-tab').length === 1", 5000);

  await runSessionContextAction('.orca-session-tab.is-active');
  await evaluate("document.querySelector('[data-orca-session-menu-close-all]')?.click(); true");
  await waitFor("document.querySelectorAll('.orca-session-tab').length === 0", 5000);
  check(
    "Session-tab right-click menu sits at the top layer and creates, closes-other and closes-all real agent threads",
    sessionMenuState.parentBody &&
      sessionMenuState.zIndex >= 5000 &&
      sessionMenuState.hit &&
      sessionMenuState.items.includes("Open chat") &&
      sessionMenuState.items.includes("Copy chat title") &&
      sessionMenuState.items.includes("Close chat") &&
      sessionMenuState.items.includes("Close other chats") &&
      sessionMenuState.items.includes("Close all chats") &&
      sessionMenuState.sameAgent &&
      sessionMenuState.closeOthers &&
      sessionMenuState.closeAll,
    JSON.stringify({ sessionMenuState, tabsBeforeSameAgent }),
  );

  // Back to code, select session.ts
  await switchModeViaSettings("code");
  await waitFor("document.querySelector('.code-pane.is-active')");
  const codePermissionFromAgent = await evaluate("document.querySelector('.reply-permission-control .permission-trigger-label')?.textContent?.trim() || ''");
  check("Code permission control stays aligned with the Agent permission", codePermissionFromAgent === "Approve for me", codePermissionFromAgent);
  await clickByText(".tree-row", "session.ts");
  await waitFor("document.querySelector('.filebar-name')?.textContent?.includes('session.ts')");
  const sessionContent = await evaluate("document.querySelector('.cm-content')?.textContent || ''");
  check("file tree switches demo document", sessionContent.includes("createSession"), sessionContent.slice(0, 80));
  const openedTabs = await evaluate("[...document.querySelectorAll('.editor-tab .editor-tab-name')].map((tab) => tab.textContent.trim())");
  check("opening a file adds a closable editor tab", openedTabs.length === 2 && openedTabs.includes("auth.controller.ts") && openedTabs.includes("session.ts"), JSON.stringify(openedTabs));

  await clickByText(".editor-tab-main", "auth.controller.ts");
  await waitFor("document.querySelector('.editor-tab.is-active .editor-tab-name')?.textContent?.trim() === 'auth.controller.ts'");
  const closedTab = await evaluate(`(() => {
    const tab = [...document.querySelectorAll('.editor-tab')].find((node) => node.textContent.includes('auth.controller.ts'));
    const button = tab?.querySelector('.editor-tab-close');
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor("document.querySelectorAll('.editor-tab').length === 1");
  const afterClose = await evaluate(`(() => ({
    tabs: [...document.querySelectorAll('.editor-tab .editor-tab-name')].map((tab) => tab.textContent.trim()),
    active: document.querySelector('.editor-tab.is-active .editor-tab-name')?.textContent?.trim()
  }))()`);
  check("file tab closes and activates the neighbor", closedTab && afterClose.tabs.length === 1 && afterClose.tabs[0] === "session.ts" && afterClose.active === "session.ts", JSON.stringify(afterClose));

  // Editor typing marks dirty
  await evaluate("document.querySelector('.cm-content').focus(); true");
  await send("Input.insertText", { text: "// typed\n" });
  await sleep(150);
  const afterTyping = await evaluate(`(() => ({
    edited: document.querySelector('.filebar-edited')?.textContent?.trim(),
    dirtyDot: Boolean(document.querySelector('.editor-tab.is-active .editor-tab-dirty')),
    hasTyped: (document.querySelector('.cm-content')?.textContent || '').includes('// typed')
  }))()`);
  check("CodeMirror accepts typing and marks unsaved", afterTyping.hasTyped && afterTyping.edited === "Unsaved" && afterTyping.dirtyDot, JSON.stringify(afterTyping));

  // Live Code AI turn: send a change request, then apply its generated diff
  await clickByText(".tree-row", "auth.controller.ts");
  await waitFor("document.querySelector('.filebar-name')?.textContent?.includes('auth.controller.ts')");
  await evaluate("document.querySelector('.reply-code-input')?.focus(); true");
  await send("Input.insertText", { text: "Fix session expiry guard" });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await waitFor("document.querySelector('.agent-codex-files .agent-codex-change-actions .message-action')", 4000);
  await clickByText(".message-action", "Apply change");
  await waitFor("(document.querySelector('.cm-content')?.textContent || '').includes('resolveSession')");
  const applied = await evaluate(`(() => ({
    file: document.querySelector('.filebar-name')?.textContent?.trim(),
    hasGuard: (document.querySelector('.cm-content')?.textContent || '').includes('session.expired')
  }))()`);
  check("Apply change patches session.ts and opens it", applied.file === "session.ts" && applied.hasGuard, JSON.stringify(applied));
  // Breakpoint gutter marker on the active real/demo file
  await evaluate(`(() => {
    const gutter = document.querySelector('.cm-debug-gutter');
    const line = gutter?.querySelector('.cm-gutterElement');
    if (!line) return false;
    line.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 }));
    return true;
  })()`);
  await sleep(120);
  const hasBreakpoint = await evaluate("Boolean(document.querySelector('.cm-debug-breakpoint'))");
  check("editor gutter adds a breakpoint marker", hasBreakpoint, String(hasBreakpoint));

  // Code detail renders the active provider's chat style and keeps per-file actions
  const codeDetailState = await evaluate("(() => ({ tabs: document.querySelectorAll('.detail-tab').length, style: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '', codexTimeline: Boolean(document.querySelector('.codex-timeline')), codexFiles: document.querySelectorAll('.agent-codex-files').length, codexCommands: document.querySelectorAll('.agent-codex-command').length, codexReasoning: document.querySelectorAll('.agent-codex-reasoning').length, codexUser: Boolean(document.querySelector('.agent-codex-message.is-user')), claudeTimeline: Boolean(document.querySelector('.claude-timeline')), title: document.querySelector('.claude-conversation-title strong')?.textContent?.trim() || '' }))()");
  check(
    "Code detail renders Codex chat for Codex and preserves reasoning, commands and file-change sections",
    codeDetailState.tabs === 0 && codeDetailState.style === "codex" && codeDetailState.codexTimeline && codeDetailState.codexFiles >= 1 && codeDetailState.codexCommands >= 1 && codeDetailState.codexReasoning >= 1 && codeDetailState.codexUser && !codeDetailState.claudeTimeline && codeDetailState.title.length > 0,
    JSON.stringify(codeDetailState),
  );

  // Console toggle + command
  await clickByText(".console-toggle", "Console");
  await waitFor("document.querySelector('.console-drawer')");
  await waitFor("document.querySelector('.lumina-terminal-view .xterm-helper-textarea')", 8000);
  const xtermReady = await evaluate("Boolean(document.querySelector('.lumina-terminal-view .xterm-screen'))");
  check("xterm.js native terminal view mounts", xtermReady, String(xtermReady));
  const consoleDrag = await evaluate(`(() => {
    const shell = document.querySelector('.app-shell');
    const handle = document.querySelector('.resize-handle-console');
    const drawer = document.querySelector('.console-drawer');
    if (!shell || !handle || !drawer) return null;
    const before = parseFloat(getComputedStyle(shell).getPropertyValue('--console-height'));
    const rect = handle.getBoundingClientRect();
    const drawerRect = drawer.getBoundingClientRect();
    const centerY = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(rect.left + 30, centerY);
    const geometryOk = Math.abs(centerY - drawerRect.top) <= 18 && Boolean(hit?.closest('.resize-handle-console'));
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rect.left + 30, clientY: centerY, pointerId: 21 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left + 30, clientY: rect.top - 300, pointerId: 21 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.left + 30, clientY: rect.top - 300, pointerId: 21 }));
    return { before, geometryOk, handleTop: rect.top, handleHeight: rect.height, drawerTop: drawerRect.top };
  })()`);
  await sleep(140);
  const consoleHeightAfter = await evaluate("parseFloat(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--console-height'))");
  check(
    "Console drawer handle sits on the dock edge and drags upward through a large range",
    consoleDrag !== null && consoleDrag.geometryOk && consoleHeightAfter >= consoleDrag.before + 240,
    JSON.stringify({ drag: consoleDrag, after: consoleHeightAfter }),
  );
  await evaluate("document.querySelector('.lumina-terminal-view .xterm-helper-textarea')?.focus(); true");
  await send("Input.insertText", { text: "echo ui-check" });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await waitFor("(document.querySelector('.lumina-terminal-view .xterm-screen')?.textContent || '').includes('ui-check')", 8000);
  const consoleText = await evaluate("document.querySelector('.lumina-terminal-view .xterm-screen')?.textContent || ''");
  check("console runs a real PTY command path", consoleText.includes("echo ui-check") && consoleText.includes("ui-check"), consoleText.slice(-140));

  // Bottom dock Debug tab + mock DAP roundtrip
  await clickByText(".dock-tab", "DEBUG");
  await waitFor("document.querySelector('.debug-pane')");
  const debugDragBefore = await evaluate("parseFloat(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--console-height'))");
  await evaluate(`(() => {
    const handle = document.querySelector('.resize-handle-console');
    const rect = handle.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rect.left + 30, clientY: rect.top + 3, pointerId: 22 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left + 30, clientY: rect.top - 45, pointerId: 22 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.left + 30, clientY: rect.top - 45, pointerId: 22 }));
    return true;
  })()`);
  await sleep(140);
  const debugDragAfter = await evaluate("parseFloat(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--console-height'))");
  check("Debug dock shares the same upward drag resize", debugDragAfter >= debugDragBefore + 35, `${debugDragBefore} -> ${debugDragAfter}`);
  await clickByText(".debug-action", "Start");
  await waitFor("document.querySelector('.debug-pane')?.getAttribute('data-debug-status') === 'stopped'", 4000);
  const debugStarted = await evaluate(`(() => ({
    status: document.querySelector('.debug-pane')?.getAttribute('data-debug-status'),
    stack: document.querySelectorAll('.debug-row').length,
    vars: document.querySelectorAll('.debug-var-row').length,
    name: document.querySelector('.debug-config-name')?.textContent?.trim()
  }))()`);
  check("debug dock starts a mock DAP session", debugStarted.status === "stopped" && debugStarted.stack > 0 && debugStarted.vars > 0, JSON.stringify(debugStarted));
  const debugPanelBefore = await evaluate(`(() => {
    const handle = document.querySelectorAll('.debug-splitter')[0];
    const panel = document.querySelector('.debug-col-stack');
    if (!handle || !panel) return 0;
    const rect = handle.getBoundingClientRect();
    const width = panel.getBoundingClientRect().width;
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rect.left + 4, clientY: rect.top + 40, pointerId: 42 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left + 64, clientY: rect.top + 40, pointerId: 42 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.left + 64, clientY: rect.top + 40, pointerId: 42 }));
    return width;
  })()`);
  await sleep(120);
  const debugPanelAfter = await evaluate("document.querySelector('.debug-col-stack')?.getBoundingClientRect().width || 0");
  check("debug sub-panels resize with their vertical dividers", debugPanelAfter >= debugPanelBefore + 30, `${debugPanelBefore} -> ${debugPanelAfter}`);

  await waitFor("(() => { const b = [...document.querySelectorAll('.debug-action')].find((el) => el.title?.startsWith('Step Over')); return b && !b.disabled; })()", 4000);
  await evaluate("(() => { const b = [...document.querySelectorAll('.debug-action')].find((el) => el.title?.startsWith('Step Over')); b?.click(); return Boolean(b); })()");
  await sleep(180);
  await waitFor("document.querySelector('.debug-row-meta')?.textContent?.includes(':2')", 5000);
  const debugStepped = await evaluate("document.querySelector('.debug-row-meta')?.textContent?.trim() || ''");
  check("step over updates stopped stack frame", debugStepped.includes(":2"), debugStepped);

  await waitFor("document.querySelector('.debug-input-row input') && !document.querySelector('.debug-input-row input').disabled", 4000);
  await evaluate(`(() => {
    const input = document.querySelector('.debug-input-row input');
    if (!input) return false;
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'line');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await waitFor("(document.querySelector('.debug-console-output')?.textContent || '').includes('mock-value')", 4000);
  const debugEvaluated = await evaluate("document.querySelector('.debug-console-output')?.textContent || ''");
  check("debug evaluate returns adapter result", debugEvaluated.includes("mock-value"), debugEvaluated.slice(-100));

  // Return to Console tab for existing console checks
  await clickByText(".dock-tab", "CONSOLE");
  await waitFor("document.querySelector('.lumina-terminal-view .xterm-helper-textarea')");
  // Brightness settings popover must float above the open terminal and track its slider fill
  await evaluate("document.querySelector('.brightness-control button')?.click(); true");
  await waitFor("document.querySelector('.brightness-menu')");
  const brightnessInput = await evaluate(`(() => {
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
      hit: Boolean(hit?.closest('.brightness-menu')),
      terminal: Boolean(document.querySelector('.lumina-terminal-view'))
    };
  })()`);
  await sleep(120);
  const brightnessState = await evaluate(`(() => {
    const input = document.querySelector('.brightness-slider');
    return {
      shell: getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--ui-brightness').trim(),
      fill: input?.style.getPropertyValue('--fill') || '',
      label: document.querySelector('.brightness-menu-head strong')?.textContent?.trim() || ''
    };
  })()`);
  check("brightness popover portals above the open terminal and stays clickable", brightnessInput && brightnessInput.terminal && brightnessInput.parent && brightnessInput.zIndex >= 4000 && brightnessInput.hit, JSON.stringify(brightnessInput));
  check("brightness slider fill and shell follow the dragged value", brightnessInput && brightnessState.shell === "1.1" && brightnessState.fill === "75%" && brightnessState.label === "110%", JSON.stringify(brightnessState));
  await evaluate("document.querySelector('.brightness-control button')?.click(); true");

  // Search filter
  await evaluate(`(() => {
    const input = document.getElementById('lumina-search-input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'session');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(120);
  const filtered = await evaluate(`(() => ({
    rows: [...document.querySelectorAll('.tree-row')].map((row) => row.textContent.trim())
  }))()`);
  check("search filters the file tree", filtered.rows.length === 1 && filtered.rows[0].includes("session.ts"), JSON.stringify(filtered));
  await evaluate(`(() => {
    const input = document.getElementById('lumina-search-input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);

  // Resize handle (left sidebar)
  const resizeBefore = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()");
  await evaluate(`(() => {
    const handle = document.querySelector('.resize-handle-left');
    const down = new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 340, clientY: 400, pointerId: 1 });
    handle.dispatchEvent(down);
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 390, clientY: 400, pointerId: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 390, clientY: 400, pointerId: 1 }));
    return true;
  })()`);
  await sleep(120);
  await waitFor(`(() => {
    const raw = localStorage.getItem('lumina.settings.v1');
    return raw ? JSON.parse(raw)?.layout?.leftWidth === 390 : false;
  })()`, 2000);
  const resizeAfter = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()");
  const storedLayoutBeforeReload = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); return raw ? JSON.parse(raw)?.layout?.leftWidth : null; })()");
  check("sidebar resize commits smoothly", resizeBefore === "340px" && resizeAfter === "390px", `${resizeBefore} -> ${resizeAfter} stored=${storedLayoutBeforeReload}`);
  await evaluate(`(() => {
    const handle = document.querySelector('.resize-handle-left');
    const rect = handle.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rect.left + 3, clientY: 400, pointerId: 31 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left + 520, clientY: 400, pointerId: 31 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.left + 520, clientY: 400, pointerId: 31 }));
    return true;
  })()`);
  await sleep(120);
  const leftMax = await evaluate("parseFloat(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width'))");
  check("sidebar can expand to the larger maximum width", leftMax >= 740, String(leftMax));
  await evaluate(`(() => {
    const handle = document.querySelector('.resize-handle-left');
    const rect = handle.getBoundingClientRect();
    const current = parseFloat(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width'));
    const startX = rect.left + 3;
    const targetX = startX - (current - 390);
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rect.left + 3, clientY: 400, pointerId: 32 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: targetX, clientY: 400, pointerId: 32 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: targetX, clientY: 400, pointerId: 32 }));
    return true;
  })()`);
  await sleep(120);
  const restoredLeft = await evaluate("parseFloat(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width'))");
  check("sidebar returns to the persisted working width after max test", Math.abs(restoredLeft - 390) <= 2, String(restoredLeft));

  // Reload persistence in browser fallback
  await send("Page.reload");
  await waitFor("document.querySelector('.app-shell') && document.querySelector('.cm-content')");
  await sleep(150);
  const persisted = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()");
  check("layout persists via settings", persisted === "390px", persisted);
  const persistedBrightness = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--ui-brightness').trim()");
  check("brightness persists via settings", persistedBrightness === "1.1", persistedBrightness);

  // ------------------------------------------------------------------ Settings UI
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  const settingsBoot = await evaluate("(() => ({ page: document.querySelector('.settings-overlay')?.dataset.page, nav: document.querySelectorAll('.settings-overlay .rail-item').length, cards: document.querySelectorAll('.settings-overlay .card').length }))()");
  check("settings overlay opens from footer gear", settingsBoot.page === "general" && settingsBoot.nav === 8 && settingsBoot.cards >= 3, JSON.stringify(settingsBoot));
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"plugins\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'plugins'");
  await waitFor("document.querySelectorAll('.plugin-row').length >= 1");
  const pluginsPage = await evaluate(`(() => ({
    page: document.querySelector('.settings-overlay')?.dataset.page,
    cards: [...document.querySelectorAll('.settings-overlay .card-title')].map((node) => node.textContent.trim()),
    rows: document.querySelectorAll('.plugin-row').length,
    install: Boolean([...document.querySelectorAll('.settings-overlay button')].find((node) => node.textContent.includes('Install from folder'))),
    officialReserved: Boolean(document.querySelector('.plugin-official-note'))
  }))()`);
  check("settings Plugins page organizes bundled, custom and reserved official plugins",
    pluginsPage.page === "plugins" && pluginsPage.cards.includes("Default plugins") &&
    pluginsPage.cards.includes("Custom plugins") && pluginsPage.cards.includes("Official plugins") &&
    pluginsPage.rows >= 1 && pluginsPage.install && pluginsPage.officialReserved,
    JSON.stringify(pluginsPage));
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"appearance\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'appearance'");
  const surfacesBefore = await evaluate(`(() => {
    const bg = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
    return { sidebar: bg('.sidebar'), center: bg('.center-column'), editor: bg('.editor-area'), detail: bg('.detail-column'), tabbar: bg('.tabbar') };
  })()`);
  await evaluate("[...document.querySelectorAll('.settings-overlay .theme-tile')].find((b) => b.dataset.theme === 'graphite')?.click(); true");
  await evaluate("[...document.querySelectorAll('.settings-overlay .accent-card')].find((b) => b.textContent.includes('Signal Blue'))?.click(); true");
  await sleep(200);
  const appearance = await evaluate("(() => ({ cls: document.querySelector('.app-shell')?.className || '', overlayCls: document.querySelector('.settings-overlay')?.className || '', bg: getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--bg-panel').trim(), rootTheme: document.documentElement.dataset.theme || '' }))()");
  check("theme and accent apply to the live shell", appearance.cls.includes("theme-graphite") && appearance.cls.includes("accent-blue") && appearance.overlayCls.includes("theme-graphite") && appearance.rootTheme === "graphite", JSON.stringify(appearance));
  const surfacesAfter = await evaluate(`(() => {
    const bg = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
    return { sidebar: bg('.sidebar'), center: bg('.center-column'), editor: bg('.editor-area'), detail: bg('.detail-column'), tabbar: bg('.tabbar') };
  })()`);
  const allSurfacesChanged = Object.keys(surfacesBefore).every((key) => surfacesBefore[key] !== surfacesAfter[key] && surfacesAfter[key] !== 'rgba(0, 0, 0, 0)');
  check("theme reaches the center editor and right detail surfaces", allSurfacesChanged, JSON.stringify({ before: surfacesBefore, after: surfacesAfter }));
  const settingsBrightnessInput = await evaluate(`(() => {
    const input = document.querySelector('.settings-overlay [data-slider="settings-brightness"]');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '105');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(120);
  const settingsBrightnessState = await evaluate(`(() => {
    const input = document.querySelector('.settings-overlay [data-slider="settings-brightness"]');
    return {
      fill: input?.style.getPropertyValue('--fill') || '',
      value: input?.closest('.slider-wrap')?.querySelector('.slider-value')?.textContent?.trim() || ''
    };
  })()`);
  check("settings brightness slider fill tracks the input value", settingsBrightnessInput && settingsBrightnessState.fill === "62.5%" && settingsBrightnessState.value === "105%", JSON.stringify(settingsBrightnessState));
  await evaluate(`(() => {
    const input = document.querySelector('.settings-overlay [data-slider="settings-brightness"]');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '110');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(120);
  const densityBefore = await evaluate("parseFloat(getComputedStyle(document.querySelector('.tree-row')).height)");
  await evaluate("[...document.querySelectorAll('.settings-overlay .segmented button')].find((b) => b.textContent.trim() === 'comfortable')?.click(); true");
  await sleep(150);
  const densityAfter = await evaluate("(() => ({ data: document.querySelector('.app-shell')?.dataset.density || '', height: parseFloat(getComputedStyle(document.querySelector('.tree-row')).height) }))()");
  await evaluate("[...document.querySelectorAll('.settings-overlay .segmented button')].find((b) => b.textContent.trim() === 'compact')?.click(); true");
  await sleep(120);
  check("UI density changes real shell row spacing", densityAfter.data === 'comfortable' && densityAfter.height > densityBefore + 2, JSON.stringify({ before: densityBefore, after: densityAfter }));
  const uiFontSelected = await evaluate(`(() => {
    const select = [...document.querySelectorAll('.settings-overlay select')].find((node) => node.getAttribute('aria-label') === 'Interface font');
    if (!select) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, 'Segoe UI Variable');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(150);
  const uiFontApplied = await evaluate("getComputedStyle(document.querySelector('.app-shell')).fontFamily.toLowerCase()");
  await evaluate(`(() => {
    const select = [...document.querySelectorAll('.settings-overlay select')].find((node) => node.getAttribute('aria-label') === 'Interface font');
    if (!select) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, 'Inter');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  check("interface font reaches the live shell typography", uiFontSelected && uiFontApplied.includes("segoe ui variable"), uiFontApplied);
  // Language changes real chrome copy, then restore English for the remaining assertions
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"general\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'general'");
  await evaluate(`(() => {
    const select = [...document.querySelectorAll('.settings-overlay select')].find((node) => node.getAttribute('aria-label') === 'Display language');
    if (!select) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, '简体中文');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(260);
  const chineseState = await evaluate("(() => ({ lang: document.documentElement.lang, pageTitle: document.querySelector('.settings-overlay .page-title')?.textContent?.trim() || '', group: document.querySelector('.settings-overlay .rail-group-label')?.textContent?.trim() || '', sidebarTitle: document.querySelector('.sidebar .section-title')?.textContent?.trim() || '' }))()");
  check("display language changes the real workspace chrome", chineseState.lang === 'zh-CN' && chineseState.pageTitle === '常规' && chineseState.group === '工作区' && chineseState.sidebarTitle === '文件', JSON.stringify(chineseState));
  await evaluate(`(() => {
    const select = [...document.querySelectorAll('.settings-overlay select')].find((node) => node.getAttribute('aria-label') === 'Display language');
    if (!select) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, 'English');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(220);
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"editor\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'editor'");
  const editorSelects = await evaluate("(() => { const sel = [...document.querySelectorAll('.settings-overlay select')].find((s) => s.getAttribute('aria-label') === 'Editor font'); if (!sel) return false; const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(sel, 'Fira Code'); sel.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await sleep(200);
  const editorState = await evaluate("(() => { const primary = document.querySelector('.cm-scroller'); const select = [...document.querySelectorAll('.settings-overlay select')].find((s) => s.getAttribute('aria-label') === 'Editor font'); return { family: primary ? getComputedStyle(primary).fontFamily : '', selected: select?.value || '' }; })()");
  check("editor font setting reaches the real CodeMirror editor", editorSelects && editorState.family.toLowerCase().includes("fira code") && editorState.selected === "Fira Code", JSON.stringify(editorState));
  const editorFeaturesInitial = await evaluate(`(() => {
    const row = (title) => [...document.querySelectorAll('.settings-overlay .setting-row')].find((node) => node.querySelector('.setting-title')?.textContent?.trim() === title);
    row('Minimap')?.querySelector('.switch')?.click();
    return { crumbs: Boolean(document.querySelector('.editor-breadcrumbs')), smoothing: Boolean(document.querySelector('.code-editor-shell.font-smoothing-on')), whitespaceControl: Boolean(row('Render whitespace')), whitespace: document.querySelectorAll('.cm-highlightSpace').length };
  })()`);
  await sleep(220);
  const editorFeaturesOn = await evaluate("(() => ({ minimap: Boolean(document.querySelector('.cm-minimap')) }))()");
  await evaluate(`(() => {
    const row = (title) => [...document.querySelectorAll('.settings-overlay .setting-row')].find((node) => node.querySelector('.setting-title')?.textContent?.trim() === title);
    row('Minimap')?.querySelector('.switch')?.click();
    return true;
  })()`);
  await sleep(160);
  const whitespaceOff = await evaluate("document.querySelectorAll('.cm-highlightSpace').length");
  check(
    "editor settings control real CodeMirror minimap, breadcrumbs and smoothing while spaces stay plain",
    editorFeaturesInitial.crumbs && editorFeaturesInitial.smoothing && !editorFeaturesInitial.whitespaceControl && editorFeaturesInitial.whitespace === 0 && editorFeaturesOn.minimap && whitespaceOff === 0,
    JSON.stringify({ initial: editorFeaturesInitial, on: editorFeaturesOn, whitespaceOff }),
  );
  const scaleBefore = await evaluate("(() => { const brand = document.querySelector('.sidebar .brand'); const icon = document.querySelector('.sidebar .sidebar-toggle .icon'); return { brand: parseFloat(getComputedStyle(brand).fontSize), icon: icon.getBoundingClientRect().width, scale: Number(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--ui-font-scale').trim()) }; })()");
  let ideFontStepped = true;
  for (let step = 0; step < 4; step += 1) {
    const clicked = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.settings-overlay .setting-row')].find((node) => node.textContent.includes('IDE text size'));
      const button = row?.querySelector('button[aria-label*="Increase"]');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!clicked) ideFontStepped = false;
    await sleep(70);
  }
  await sleep(120);
  const scaleAfter = await evaluate("(() => { const brand = document.querySelector('.sidebar .brand'); const icon = document.querySelector('.sidebar .sidebar-toggle .icon'); return { brand: parseFloat(getComputedStyle(brand).fontSize), icon: icon.getBoundingClientRect().width, scale: Number(getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--ui-font-scale').trim()) }; })()");
  const textRatio = scaleAfter.brand / scaleBefore.brand;
  const iconRatio = scaleAfter.icon / scaleBefore.icon;
  check("IDE text size scales all UI text and icons proportionally", ideFontStepped && scaleAfter.scale > 1.2 && textRatio > 1.2 && iconRatio > 1.2 && Math.abs(textRatio - iconRatio) < 0.05, JSON.stringify({ scaleBefore, scaleAfter, textRatio, iconRatio }));
  for (let step = 0; step < 4; step += 1) {
    await evaluate(`(() => {
      const row = [...document.querySelectorAll('.settings-overlay .setting-row')].find((node) => node.textContent.includes('IDE text size'));
      row?.querySelector('button[aria-label*="Decrease"]')?.click();
      return true;
    })()`);
    await sleep(70);
  }
  await sleep(120);
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"agents\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'agents'");
  const providerSwitched = await evaluate(`(() => {
    const group = [...document.querySelectorAll('.settings-overlay .segmented')].find((node) => node.getAttribute('aria-label') === 'Agent provider');
    const button = [...(group?.querySelectorAll('button') ?? [])].find((node) => node.textContent.includes('Claude'));
    button?.click();
    return Boolean(button);
  })()`);
  await sleep(320);
  const selectedProvider = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); return raw ? JSON.parse(raw)?.agent?.provider : ''; })()");
  check("agent provider switch lives in Settings and persists", providerSwitched && selectedProvider === "claude", JSON.stringify({ providerSwitched, selectedProvider }));
  const providerIcons = await evaluate(`(() => ({
    codex: Boolean(document.querySelector('.settings-overlay .provider-segmented [data-provider="codex"]')),
    claude: Boolean(document.querySelector('.settings-overlay .provider-segmented [data-provider="claude"]')),
    activeClaude: Boolean([...document.querySelectorAll('.settings-overlay .provider-segmented button')].find((node) => node.textContent.includes('Claude') && node.classList.contains('is-active'))),
    cardClaude: Boolean(document.querySelector('.settings-overlay .card-meta [data-provider="claude"]'))
  }))()`);
  check("Codex and Claude Code expose distinct provider icons", providerIcons.codex && providerIcons.claude && providerIcons.activeClaude && providerIcons.cardClaude, JSON.stringify(providerIcons));
  const namedProviders = await evaluate(`(() => ({
    buttons: [...document.querySelectorAll('.settings-overlay .provider-segmented [data-agent-provider]')].map((node) => node.getAttribute('data-agent-provider')),
    icons: ['hermes', 'workbuddy', 'antigravity', 'grokbuild'].map((provider) => Boolean(document.querySelector('.settings-overlay .provider-segmented [data-provider="' + provider + '"]'))),
    profiles: Boolean(document.querySelector('select[aria-label="Hermes reasoning effort"]') && document.querySelector('select[aria-label="WorkBuddy permission"]') && document.querySelector('select[aria-label="Antigravity reasoning effort"]') && document.querySelector('select[aria-label="Grokbuild permission"]')),
    nativeRuntimes: (document.querySelector('.settings-overlay')?.textContent || '').split('Native CLI adapter').length - 1
  }))()`);
  check(
    "Settings exposes Hermes, WorkBuddy, Antigravity and Grokbuild with own icons, profiles and native CLI runtimes",
    namedProviders.buttons.includes("hermes") && namedProviders.buttons.includes("workbuddy") && namedProviders.buttons.includes("antigravity") && namedProviders.buttons.includes("grokbuild") && namedProviders.icons.every(Boolean) && namedProviders.profiles && namedProviders.nativeRuntimes >= 4,
    JSON.stringify(namedProviders),
  );
  await waitFor("document.querySelector('.agent-runtime-card[data-agent-detection=\"claude\"].is-ready')");
  const setupShell = await evaluate("(() => ({ card: Boolean(document.querySelector('.agent-runtime-card.is-ready')), executable: Boolean(document.querySelector('input[aria-label=\"Claude Code executable or command\"]')), configDir: Boolean(document.querySelector('input[aria-label=\"Claude Code config directory\"]')), defaultModel: Boolean(document.querySelector('input[aria-label=\"Claude Code default model\"]')), args: Boolean(document.querySelector('textarea[aria-label=\"Claude Code extra launch arguments\"]')) }))()");
  await evaluate(`(() => {
    const setValue = (selector, value) => {
      const input = document.querySelector(selector);
      if (!input) return false;
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    };
    setValue('input[aria-label="Claude Code executable or command"]', 'C:/Tools/claude-wrapper.exe');
    return true;
  })()`);
  await sleep(90);
  await evaluate(`(() => {
    const setValue = (selector, value) => {
      const input = document.querySelector(selector);
      if (!input) return false;
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    };
    setValue('input[aria-label="Claude Code config directory"]', 'C:/AgentConfigs/Claude');
    setValue('input[aria-label="Claude Code default model"]', 'claude-custom');
    setValue('textarea[aria-label="Claude Code extra launch arguments"]', '--profile\\nenterprise');
    document.querySelector('[data-action="add-agent-environment"]')?.click();
    return true;
  })()`);
  await sleep(120);
  await waitFor("document.querySelector('input[aria-label=\"Claude Code environment key 1\"]')");
  await evaluate(`(() => {
    const setValue = (selector, value) => {
      const input = document.querySelector(selector);
      if (!input) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    };
    setValue('input[aria-label="Claude Code environment key 1"]', 'CLAUDE_API_KEY');
    setValue('input[aria-label="Claude Code environment value 1"]', 'configured-in-orca-setup');
    return true;
  })()`);
  await sleep(120);
  await evaluate("document.querySelector('[data-action=\"detect-agent-runtime\"]')?.click(); true");
  await waitFor("(document.querySelector('.agent-runtime-card[data-agent-detection=\"claude\"]')?.textContent || '').includes('browser-preview')");
  const orcaAgentSetup = await evaluate(`(() => {
    const raw = localStorage.getItem('lumina.settings.v1');
    const stored = raw ? JSON.parse(raw) : null;
    const profile = stored?.agent?.providerProfiles?.find((item) => item.provider === 'claude');
    return {
      detected: document.querySelector('.agent-runtime-card.is-ready')?.textContent || '',
      executable: profile?.executable || '',
      configDir: profile?.configDir || '',
      defaultModel: profile?.defaultModel || '',
      args: profile?.arguments || [],
      environment: profile?.environment || []
    };
  })()`);
  check(
    "Orca agent setup persists executable, config directory, arguments, environment and default model with live detection",
    setupShell.card && setupShell.executable && setupShell.configDir && setupShell.defaultModel && setupShell.args &&
      orcaAgentSetup.detected.includes("Claude Code detected") &&
      orcaAgentSetup.executable === "C:/Tools/claude-wrapper.exe" &&
      orcaAgentSetup.configDir === "C:/AgentConfigs/Claude" &&
      orcaAgentSetup.defaultModel === "claude-custom" &&
      JSON.stringify(orcaAgentSetup.args) === JSON.stringify(["--profile", "enterprise"]) &&
      orcaAgentSetup.environment.length === 1 &&
      orcaAgentSetup.environment[0].key === "CLAUDE_API_KEY" &&
      orcaAgentSetup.environment[0].value === "configured-in-orca-setup",
    JSON.stringify({ setupShell, orcaAgentSetup }),
  );
  await clickByText(".agent-setup-actions .btn", "Reset launch settings");
  await sleep(120);
  await evaluate(`(() => {
    const setSelect = (label, value) => {
      const select = document.querySelector('select[aria-label="' + label + '"]');
      if (!select) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(select, value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    };
    setSelect('Hermes permission', 'acceptEdits');
    document.querySelector('.settings-overlay .provider-segmented [data-agent-provider="hermes"]')?.click();
    return true;
  })()`);
  await sleep(320);
  const hermesProfileStored = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); const stored = raw ? JSON.parse(raw) : null; const profile = stored?.agent?.providerProfiles?.find((item) => item.provider === 'hermes'); return { provider: stored?.agent?.provider || '', effort: profile?.reasoningEffort || '', permission: profile?.permissionMode || '' }; })()");
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  const hermesCodeState = await evaluate(`(() => ({
    title: document.querySelector('.claude-conversation-title strong')?.textContent?.trim() || '',
    icon: Boolean(document.querySelector('.claude-new-chat [data-provider="hermes"]')),
    chatStyle: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '',
    replyCodex: Boolean(document.querySelector('.reply-card.is-codex')),
    permission: document.querySelector('.reply-permission-control .permission-trigger-label')?.textContent?.trim() || '',
    effort: document.querySelector('.reply-model-control .codex-model-trigger-effort')?.textContent?.trim() || '',
    model: document.querySelector('.reply-model-control .codex-model-trigger-name')?.textContent?.trim() || ''
  }))()`);
  await evaluate("document.querySelector('.reply-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  const hermesPermissions = await evaluate("[...document.querySelectorAll('.permission-option strong')].map((node) => node.textContent.trim())");
  await evaluate("document.querySelector('.reply-permission-control .permission-trigger')?.click(); true");
  check(
    "Hermes uses its own native contract: config-default model, no fabricated effort menu and ask/accept/full permissions",
    hermesProfileStored.provider === "hermes" && hermesProfileStored.effort === "high" && hermesProfileStored.permission === "acceptEdits" && hermesCodeState.title === "New Hermes conversation" && hermesCodeState.icon && hermesCodeState.chatStyle === "codex" && hermesCodeState.replyCodex && hermesCodeState.permission === "Accept edits" && hermesCodeState.effort === "" && hermesCodeState.model === "Provider default" && JSON.stringify(hermesPermissions) === JSON.stringify(["Ask", "Accept edits", "Full access"]),
    JSON.stringify({ hermesProfileStored, hermesCodeState, hermesPermissions }),
  );
  await evaluate(`(() => {
    const input = document.querySelector('.reply-code-input');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(input, 'Show the Hermes role');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  await evaluate("document.querySelector('.reply-send-button')?.click(); true");
  await waitFor("document.querySelector('.detail-content .agent-codex-message.is-assistant')", 5000);
  const hermesOutputRole = await evaluate("(() => ({ role: document.querySelector('.detail-content .agent-codex-message.is-assistant .agent-codex-message-meta strong')?.textContent?.trim() || '', icon: Boolean(document.querySelector('.detail-content .agent-codex-message.is-assistant [data-provider=\"hermes\"]')), style: document.querySelector('.detail-content .codex-timeline')?.getAttribute('data-chat-style') || '' }))()");
  check(
    "Hermes responses render with the Hermes output role and icon on the Codex timeline",
    hermesOutputRole.role === "Hermes" && hermesOutputRole.icon && hermesOutputRole.style === "codex",
    JSON.stringify(hermesOutputRole),
  );
  await evaluate("document.querySelector('[aria-label=\"New conversation\"]')?.click(); true");
  await waitFor("document.querySelector('.claude-new-chat[data-provider=\"hermes\"]')");
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"agents\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'agents'");
  for (const profile of [
    ["WorkBuddy", "workbuddy", "xhigh", "auto"],
    ["Antigravity", "antigravity", "medium", "acceptEdits"],
    ["Grokbuild", "grokbuild", "high", "fullAccess"],
  ]) {
    const [label, provider, effort, permission] = profile;
    await evaluate(`(() => {
      const select = document.querySelector(${JSON.stringify(`select[aria-label="${label} reasoning effort"]`)});
      if (!select) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(select, ${JSON.stringify(effort)});
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(100);
    await evaluate(`(() => {
      const select = document.querySelector(${JSON.stringify(`select[aria-label="${label} permission"]`)});
      if (!select) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(select, ${JSON.stringify(permission)});
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(100);
    await evaluate(`document.querySelector('.settings-overlay .provider-segmented [data-agent-provider="${provider}"]')?.click(); true`);
    await sleep(180);
  }
  const namedProfilesStored = await evaluate(`(() => {
    const raw = localStorage.getItem('lumina.settings.v1');
    const stored = raw ? JSON.parse(raw) : null;
    return Object.fromEntries(['workbuddy', 'antigravity', 'grokbuild'].map((provider) => {
      const profile = stored?.agent?.providerProfiles?.find((item) => item.provider === provider);
      return [provider, { effort: profile?.reasoningEffort || '', permission: profile?.permissionMode || '' }];
    }));
  })()`);
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  const grokbuildCodeState = await evaluate(`(() => ({
    title: document.querySelector('.claude-conversation-title strong')?.textContent?.trim() || '',
    icon: Boolean(document.querySelector('.claude-new-chat [data-provider="grokbuild"]')),
    chatStyle: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '',
    replyCodex: Boolean(document.querySelector('.reply-card.is-codex')),
    permission: document.querySelector('.reply-permission-control .permission-trigger-label')?.textContent?.trim() || '',
    effort: document.querySelector('.reply-model-control .codex-model-trigger-effort')?.textContent?.trim() || '',
    model: document.querySelector('.reply-model-control .codex-model-trigger-name')?.textContent?.trim() || ''
  }))()`);
  await evaluate(`(() => {
    const input = document.querySelector('.reply-code-input');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(input, 'Show the Grokbuild role');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(80);
  await evaluate("document.querySelector('.reply-send-button')?.click(); true");
  await waitFor("document.querySelector('.detail-content .agent-codex-message.is-assistant')", 5000);
  const grokbuildOutputRole = await evaluate("(() => ({ role: document.querySelector('.detail-content .agent-codex-message.is-assistant .agent-codex-message-meta strong')?.textContent?.trim() || '', icon: Boolean(document.querySelector('.detail-content .agent-codex-message.is-assistant [data-provider=\"grokbuild\"]')), style: document.querySelector('.detail-content .codex-timeline')?.getAttribute('data-chat-style') || '' }))()");
  check(
    "WorkBuddy, Antigravity and Grokbuild keep their real Orca catalogs and Grokbuild uses its own Codex-stream role",
    namedProfilesStored.workbuddy.effort === "xhigh" && namedProfilesStored.workbuddy.permission === "auto" &&
      namedProfilesStored.antigravity.effort === "medium" && namedProfilesStored.antigravity.permission === "acceptEdits" &&
      namedProfilesStored.grokbuild.effort === "high" && namedProfilesStored.grokbuild.permission === "fullAccess" &&
      grokbuildCodeState.title === "New Grokbuild conversation" && grokbuildCodeState.icon &&
      grokbuildCodeState.chatStyle === "codex" && grokbuildCodeState.replyCodex &&
      grokbuildCodeState.permission === "Full access" && grokbuildCodeState.effort === "High" && grokbuildCodeState.model === "Grok 4.7" &&
      grokbuildOutputRole.role === "Grokbuild" && grokbuildOutputRole.icon && grokbuildOutputRole.style === "codex",
    JSON.stringify({ namedProfilesStored, grokbuildCodeState, grokbuildOutputRole }),
  );

  const readProviderComposer = async (modelSelector, permissionSelector) => {
    const surface = await evaluate(`(() => ({
      provider: document.querySelector(${JSON.stringify(permissionSelector)})?.getAttribute('data-permission-provider') || '',
      permission: document.querySelector(${JSON.stringify(permissionSelector + ' .permission-trigger-label')})?.textContent?.trim() || '',
      model: document.querySelector(${JSON.stringify(modelSelector + ' .codex-model-trigger-name')})?.textContent?.trim() || '',
      effort: document.querySelector(${JSON.stringify(modelSelector + ' .codex-model-trigger-effort')})?.textContent?.trim() || ''
    }))()`);
    const opened = await evaluate(`(() => {
      const trigger = document.querySelector(${JSON.stringify(modelSelector + ' .codex-model-trigger')});
      trigger?.click();
      return Boolean(trigger);
    })()`);
    if (!opened) return { ...surface, models: [], efforts: [] };
    await waitFor("document.querySelector('.codex-model-popover')");
    const menu = await evaluate(`(() => ({
      models: [...document.querySelectorAll('.codex-model-popover .codex-model-row strong')].map((node) => node.textContent?.trim() || ''),
      efforts: [...document.querySelectorAll('.codex-model-popover .codex-effort-labels button')].map((node) => node.textContent?.trim() || '')
    }))()`);
    await evaluate(`document.querySelector(${JSON.stringify(modelSelector + ' .codex-model-trigger')})?.click(); true`);
    await waitFor("!document.querySelector('.codex-model-popover')");
    return { ...surface, ...menu };
  };

  const newProviderCatalogCases = [
    {
      provider: "workbuddy",
      label: "WorkBuddy",
      permission: "Auto",
      model: "Default",
      effort: "Extra high",
      models: ["Default", "Fast", "Balanced", "Primary", "Deep"],
      efforts: ["Minimal", "Low", "Medium", "High", "Extra high", "Max"],
    },
    {
      provider: "antigravity",
      label: "Antigravity",
      permission: "Accept edits",
      model: "Config default",
      effort: "Medium",
      models: ["Config default"],
      efforts: ["Low", "Medium", "High"],
    },
    {
      provider: "hermes",
      label: "Hermes",
      permission: "Accept edits",
      model: "Provider default",
      effort: "",
      models: ["Provider default"],
      efforts: [],
    },
    {
      provider: "grokbuild",
      label: "Grokbuild",
      permission: "Full access",
      model: "Grok 4.7",
      effort: "High",
      models: ["Grok 4.7", "Grok 4.6", "Grok 4.5"],
      efforts: ["Low", "Medium", "High", "Extra high"],
    },
  ];
  const threeModeCatalogs = [];
  for (const item of newProviderCatalogCases) {
    await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
    await waitFor("document.querySelector('.settings-overlay')");
    await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"agents\"]')?.click(); true");
    await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'agents'");
    await evaluate(`document.querySelector('.settings-overlay .provider-segmented [data-agent-provider="${item.provider}"]')?.click(); true`);
    await sleep(220);
    await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
    await waitFor("!document.querySelector('.settings-overlay')");
    await waitFor(`document.querySelector('.reply-permission-control')?.getAttribute('data-permission-provider') === ${JSON.stringify(item.provider)}`);
    const code = await readProviderComposer('.reply-model-control', '.reply-permission-control');

    await switchModeViaSettings("agent");
    await waitFor(`document.querySelector('.composer-permission-control')?.getAttribute('data-permission-provider') === ${JSON.stringify(item.provider)}`);
    const agent = await readProviderComposer('.composer-model-control', '.composer-permission-control');

    await switchModeViaSettings("orchestrate");
    await waitFor("document.querySelector('.orca-mode-shell')");
    if (await evaluate("Boolean(document.querySelector('.orca-tools-view'))")) {
      await evaluate("document.querySelector('.orca-back-button')?.click(); true");
      await waitFor("!document.querySelector('.orca-tools-view')");
    }
    await evaluate("document.querySelector('[data-orca-new-session=\"true\"]')?.click(); true");
    await waitFor("document.querySelector('.orca-new-chat-menu')");
    await evaluate(`document.querySelector('.orca-new-chat-menu [data-orca-launch-agent="${item.provider}"]')?.click(); true`);
    await waitFor(`document.querySelector('.topics-permission-control')?.getAttribute('data-permission-provider') === ${JSON.stringify(item.provider)}`);
    await sleep(120);
    const orchestrate = await readProviderComposer('.topics-model-control', '.topics-permission-control');

    const shapeMatches = (surface) =>
      surface.provider === item.provider &&
      surface.permission === item.permission &&
      surface.model === item.model &&
      surface.effort === item.effort &&
      JSON.stringify(surface.models) === JSON.stringify(item.models) &&
      JSON.stringify(surface.efforts) === JSON.stringify(item.efforts);
    threeModeCatalogs.push({ provider: item.provider, code, agent, orchestrate, ok: shapeMatches(code) && shapeMatches(agent) && shapeMatches(orchestrate) });
    await switchModeViaSettings("code");
    await waitFor("document.querySelector('.code-pane.is-active')");
  }
  check(
    "Code, Agent and Orchestrate composers show the exact same provider-specific model, permission and effort catalogs",
    threeModeCatalogs.every((entry) => entry.ok),
    JSON.stringify(threeModeCatalogs),
  );

  await evaluate("document.querySelector('[aria-label=\"New conversation\"]')?.click(); true");
  await waitFor("document.querySelector('.claude-new-chat[data-provider=\"grokbuild\"]')");
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"agents\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'agents'");
  await evaluate(`(() => {
    const group = [...document.querySelectorAll('.settings-overlay .segmented')].find((node) => node.getAttribute('aria-label') === 'Agent provider');
    const button = [...(group?.querySelectorAll('button') ?? [])].find((node) => node.textContent.includes('Codex'));
    button?.click();
    return true;
  })()`);
  await sleep(260);
  const agentsBefore = await evaluate("document.querySelectorAll('.settings-overlay .roster-row').length");
  await evaluate("document.querySelector('.settings-overlay .card-meta .btn')?.click(); true");
  await sleep(160);
  const agentsAfter = await evaluate("document.querySelectorAll('.settings-overlay .roster-row').length");
  check("multi-agent roster supports adding an agent", agentsAfter === agentsBefore + 1, agentsBefore + " -> " + agentsAfter);
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"advanced\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'advanced'");
  const advancedControls = await evaluate("document.querySelectorAll('.settings-overlay .setting-row').length + document.querySelectorAll('.settings-overlay .danger-row').length");
  check("Advanced page renders layout reset and diagnostics controls", advancedControls >= 3, String(advancedControls));
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  await send("Page.reload");
  await waitFor("document.querySelector('.app-shell') && document.querySelector('.cm-content')");
  await sleep(220);
  const persistedSettings = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); const s = raw ? JSON.parse(raw) : null; return { theme: s?.appearance?.theme, accent: s?.appearance?.accent, editorFont: s?.editor?.fontFamily, provider: s?.agent?.provider, agentCount: s?.agent?.agents?.length || 0, cls: document.querySelector('.app-shell')?.className || '' }; })()");
  check("settings persist through browser fallback storage", persistedSettings.theme === 'graphite' && persistedSettings.accent === 'blue' && persistedSettings.editorFont === 'Fira Code' && persistedSettings.provider === 'codex' && persistedSettings.agentCount >= 7 && persistedSettings.cls.includes('theme-graphite'), JSON.stringify(persistedSettings));

  // Code mode Open folder: load a real workspace, clear stale tabs, and open files from it
  await evaluate("window.prompt = () => 'D:/Projects/OpenedWorkspace'; document.querySelector('.section-actions .icon-button[aria-label=\"Open folder\"]')?.click(); true");
  await waitFor("document.querySelector('.section-workspace')?.textContent?.includes('OpenedWorkspace')");
  await waitFor("document.querySelectorAll('.tree-row').length >= 2");
  const projectOpenState = await evaluate("(() => ({ mode: document.querySelector('.app-shell')?.dataset.mode, workspace: document.querySelector('.section-workspace')?.textContent?.trim() || '', tabs: [...document.querySelectorAll('.editor-tab .editor-tab-name')].map((tab) => tab.textContent.trim()), filebar: document.querySelector('.filebar-name')?.textContent?.trim() || '', rows: document.querySelectorAll('.tree-row').length, realTree: Boolean(document.querySelector('.tree-list')), toast: document.querySelector('.toast')?.textContent || '' }))()");
  check(
    "Code Open folder replaces the workspace cleanly without stale demo files",
    projectOpenState.mode === 'code' && projectOpenState.workspace.includes('OpenedWorkspace') && projectOpenState.tabs.length === 0 && projectOpenState.filebar === 'No file open' && projectOpenState.rows >= 2 && projectOpenState.realTree && !projectOpenState.toast.includes('needs the native'),
    JSON.stringify(projectOpenState),
  );
  await clickByText(".tree-row", "src");
  await waitFor("[...document.querySelectorAll('.tree-row')].some((row) => row.textContent.includes('hello.ts'))");
  await clickByText(".tree-row", "hello.ts");
  await waitFor("document.querySelector('.filebar-name')?.textContent?.trim() === 'hello.ts'");
  const openedProjectFile = await evaluate("(() => ({ file: document.querySelector('.filebar-name')?.textContent?.trim(), content: document.querySelector('.cm-content')?.textContent || '' }))()");
  check("files open from the newly opened Code project", openedProjectFile.file === 'hello.ts' && openedProjectFile.content.includes('greet'), JSON.stringify(openedProjectFile));

  // Code AI input exposes the same model + reasoning effort control as the Agent bottom bar
  await evaluate("document.querySelector('.reply-model-control .codex-model-trigger')?.click(); true");
  await waitFor("document.querySelector('.codex-model-popover')");
  const codeModelPicked = await evaluate(`(() => {
    const popover = document.querySelector('.codex-model-popover');
    const row = [...popover.querySelectorAll('.codex-model-row')].find((node) => node.textContent.includes('GLM-5.4'));
    row?.click();
    return Boolean(row);
  })()`);
  await sleep(120);
  const codeEffortPicked = await evaluate(`(() => {
    const popover = document.querySelector('.codex-model-popover');
    const button = [...popover.querySelectorAll('.codex-effort-labels button')].find((node) => node.textContent.trim() === 'Max');
    button?.click();
    return Boolean(button);
  })()`);
  await sleep(140);
  const codeReplyModelState = await evaluate("document.querySelector('.reply-model-control .codex-model-trigger')?.textContent?.trim() || ''");
  check("Code AI input selects model and reasoning effort", codeModelPicked && codeEffortPicked && codeReplyModelState.includes("GLM-5.4") && codeReplyModelState.includes("Max"), JSON.stringify({ codeModelPicked, codeEffortPicked, codeReplyModelState }));

  await evaluate("document.querySelector('.reply-model-control .codex-model-trigger')?.click(); true");
  await sleep(100);
  await switchModeViaSettings("agent");
  await waitFor("document.querySelector('.agent-pane.is-active')");
  const agentBottomModelState = await evaluate("document.querySelector('.composer-band .codex-model-trigger')?.textContent?.trim() || ''");
  check("Code AI model and effort align with Agent bottom controls", agentBottomModelState.includes("GLM-5.4") && agentBottomModelState.includes("Max"), agentBottomModelState);
  const agentPermissionRoundTrip = await evaluate("document.querySelector('.composer-permission-control .permission-trigger-label')?.textContent?.trim() || ''");
  check("Agent permission stays aligned with the Code permission", agentPermissionRoundTrip === "Approve for me", agentPermissionRoundTrip);
  await switchModeViaSettings("code");
  await waitFor("document.querySelector('.code-pane.is-active')");
  const codeReplyModelRoundTrip = await evaluate("document.querySelector('.reply-model-control .codex-model-trigger')?.textContent?.trim() || ''");
  check("Code AI model and effort survive an Agent round trip", codeReplyModelRoundTrip.includes("GLM-5.4") && codeReplyModelRoundTrip.includes("Max"), codeReplyModelRoundTrip);

  // Restore the default model + high effort for clean follow-up state
  await evaluate("document.querySelector('.reply-model-control .codex-model-trigger')?.click(); true");
  await waitFor("document.querySelector('.codex-model-popover')");
  await evaluate(`(() => {
    const popover = document.querySelector('.codex-model-popover');
    const row = [...popover.querySelectorAll('.codex-model-row')].find((node) => node.textContent.includes('DeepSeek V4.1'));
    row?.click();
    return Boolean(row);
  })()`);
  await sleep(100);
  await evaluate(`(() => {
    const popover = document.querySelector('.codex-model-popover');
    const button = [...popover.querySelectorAll('.codex-effort-labels button')].find((node) => node.textContent.trim() === 'High');
    button?.click();
    return Boolean(button);
  })()`);
  await sleep(100);
  await evaluate("document.querySelector('.reply-model-control .codex-model-trigger')?.click(); true");
  await sleep(80);

  // Agent mode renders the chat style of the active provider (Claude Code for VS Code for Claude)
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"agents\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'agents'");
  const claudeProviderSelected = await evaluate(`(() => {
    const group = [...document.querySelectorAll('.settings-overlay .segmented')].find((node) => node.getAttribute('aria-label') === 'Agent provider');
    const button = [...(group?.querySelectorAll('button') ?? [])].find((node) => node.textContent.includes('Claude'));
    button?.click();
    return Boolean(button);
  })()`);
  await sleep(420);
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  const claudeCodeCleanState = await evaluate(`(() => ({
    title: document.querySelector('.claude-conversation-title strong')?.textContent?.trim() || '',
    empty: Boolean(document.querySelector('.claude-new-chat[data-provider="claude"]')),
    icon: Boolean(document.querySelector('.claude-new-chat [data-provider="claude"]')),
    chatStyle: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '',
    replyClaude: Boolean(document.querySelector('.reply-card.is-claude-code')),
    replyCodex: Boolean(document.querySelector('.reply-card.is-codex')),
    stale: document.querySelectorAll('.claude-user-bubble, .claude-change-card').length,
    permission: document.querySelector('.reply-permission-control .permission-trigger-label')?.textContent?.trim() || ''
  }))()`);
  check("Switching provider resets Code chat to a clean Claude conversation with matching icon",
    claudeCodeCleanState.title === "New Claude Code conversation" && claudeCodeCleanState.empty && claudeCodeCleanState.icon && claudeCodeCleanState.chatStyle === "claude-code" && claudeCodeCleanState.replyClaude && !claudeCodeCleanState.replyCodex && claudeCodeCleanState.stale === 0 && claudeCodeCleanState.permission === "Manual",
    JSON.stringify(claudeCodeCleanState));
  await evaluate("document.querySelector('.reply-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  const claudeOptions = await evaluate("[...document.querySelectorAll('.permission-option strong')].map((node) => node.textContent.trim())");
  check("Claude Code exposes Manual, Accept edits, Plan, Auto and Ultracode modes",
    JSON.stringify(claudeOptions) === JSON.stringify(["Manual", "Accept edits", "Plan", "Auto", "Ultracode"]),
    JSON.stringify(claudeOptions));
  await evaluate("[...document.querySelectorAll('.permission-option')].find((node) => node.querySelector('strong')?.textContent.trim() === 'Auto')?.click(); true");
  await sleep(160);
  const claudePermissionFromCode = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); const stored = raw ? JSON.parse(raw) : null; return { label: document.querySelector('.reply-permission-control .permission-trigger-label')?.textContent?.trim() || '', stored: stored?.agent?.claudePermissionMode || '' }; })()");
  check("Claude permission selection from Code persists",
    claudePermissionFromCode.label === "Auto" && claudePermissionFromCode.stored === "auto",
    JSON.stringify(claudePermissionFromCode));
  await switchModeViaSettings("agent");
  await waitFor("document.querySelector('.agent-pane.is-active')");
  const claudeAgentCleanState = await evaluate(`(() => ({
    empty: Boolean(document.querySelector('.agent-codex-empty')),
    icon: Boolean(document.querySelector('.agent-codex-empty [data-provider="claude"]')),
    chatStyle: document.querySelector('.agent-codex-empty')?.getAttribute('data-chat-style') || '',
    stale: document.querySelectorAll('.agent-codex-view .claude-user-bubble, .agent-codex-view .agent-codex-message').length,
    permission: document.querySelector('.composer-permission-control .permission-trigger-label')?.textContent?.trim() || ''
  }))()`);
  check("Agent mode opens a clean Claude chat with the current provider icon",
    claudeAgentCleanState.empty && claudeAgentCleanState.icon && claudeAgentCleanState.chatStyle === "claude-code" && claudeAgentCleanState.stale === 0 && claudeAgentCleanState.permission === "Auto",
    JSON.stringify(claudeAgentCleanState));
  await evaluate("document.querySelector('.composer-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  await evaluate("[...document.querySelectorAll('.permission-option')].find((node) => node.querySelector('strong')?.textContent.trim() === 'Ultracode')?.click(); true");
  await sleep(160);
  const claudePermissionFromAgent = await evaluate("(() => { const raw = localStorage.getItem('lumina.settings.v1'); const stored = raw ? JSON.parse(raw) : null; return { label: document.querySelector('.composer-permission-control .permission-trigger-label')?.textContent?.trim() || '', stored: stored?.agent?.claudePermissionMode || '' }; })()");
  check("Agent Claude permission selection updates shared per-provider state",
    claudePermissionFromAgent.label === "Ultracode" && claudePermissionFromAgent.stored === "ultracode",
    JSON.stringify(claudePermissionFromAgent));
  await waitFor("document.querySelector('.agent-thread-item')", 5000);
  const claudeThreadOpened = await evaluate(`(() => {
    const row = document.querySelector('.agent-thread-item');
    row?.click();
    return Boolean(row);
  })()`);
  await sleep(260);
  await evaluate("document.querySelector('.composer-input')?.focus(); true");
  await send("Input.insertText", { text: "Fix the Claude Code timeline" });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await waitFor("document.querySelector('.agent-claude-view .claude-timeline')", 5000);
  const claudeAgentChat = await evaluate(`(() => ({
    style: document.querySelector('.agent-codex-view')?.getAttribute('data-chat-style') || '',
    timeline: Boolean(document.querySelector('.agent-claude-view .claude-timeline')),
    user: Boolean(document.querySelector('.agent-claude-view .claude-user-bubble')),
    assistant: Boolean(document.querySelector('.agent-claude-view .claude-assistant-row')),
    thinkingOpen: Boolean(document.querySelector('.agent-claude-view .claude-thinking-row[open]')),
    thinkingText: document.querySelector('.agent-claude-view .claude-thinking-row p')?.textContent?.trim() || '',
    toolOpen: Boolean(document.querySelector('.agent-claude-view .claude-tool-card[open]')),
    toolBody: Boolean(document.querySelector('.agent-claude-view .claude-tool-body')),
    toolInput: document.querySelector('.agent-claude-view .claude-tool-io pre')?.textContent?.trim() || '',
    codexTimeline: Boolean(document.querySelector('.agent-claude-view .codex-timeline')),
    legacyCodex: Boolean(document.querySelector('.agent-claude-view .agent-codex-message'))
  }))()`);
  check(
    "Agent mode uses Claude Code style and shows thinking and tool input/output",
    claudeProviderSelected && claudeThreadOpened && claudeAgentChat.style === "claude-code" && claudeAgentChat.timeline && claudeAgentChat.user && claudeAgentChat.assistant && claudeAgentChat.thinkingOpen && claudeAgentChat.thinkingText.length > 0 && claudeAgentChat.toolOpen && claudeAgentChat.toolBody && claudeAgentChat.toolInput.length > 0 && !claudeAgentChat.codexTimeline && !claudeAgentChat.legacyCodex,
    JSON.stringify({ claudeProviderSelected, claudeThreadOpened, ...claudeAgentChat }),
  );
  await evaluate("document.querySelector('.composer-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  await evaluate("[...document.querySelectorAll('.permission-option')].find((node) => node.querySelector('strong')?.textContent.trim() === 'Manual')?.click(); true");
  await sleep(120);
  await switchModeViaSettings("code");
  await waitFor("document.querySelector('.code-pane.is-active')");
  const claudeCodeChat = await evaluate(`(() => ({
    style: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '',
    timeline: Boolean(document.querySelector('.detail-content .claude-timeline')),
    user: Boolean(document.querySelector('.detail-content .claude-user-bubble')),
    thinkingOpen: Boolean(document.querySelector('.detail-content .claude-thinking-row[open]')),
    thinkingText: document.querySelector('.detail-content .claude-thinking-row p')?.textContent?.trim() || '',
    toolOpen: Boolean(document.querySelector('.detail-content .claude-tool-card[open]')),
    toolBody: Boolean(document.querySelector('.detail-content .claude-tool-body')),
    toolInput: document.querySelector('.detail-content .claude-tool-io pre')?.textContent?.trim() || '',
    codexTimeline: Boolean(document.querySelector('.detail-content .codex-timeline')),
    replyClaude: Boolean(document.querySelector('.reply-card.is-claude-code')),
    replyCodex: Boolean(document.querySelector('.reply-card.is-codex'))
  }))()`);
  check(
    "Code mode uses Claude Code style and exposes thinking and tool details for Claude",
    claudeProviderSelected && claudeCodeChat.style === "claude-code" && claudeCodeChat.timeline && claudeCodeChat.user && claudeCodeChat.thinkingOpen && claudeCodeChat.thinkingText.length > 0 && claudeCodeChat.toolOpen && claudeCodeChat.toolBody && claudeCodeChat.toolInput.length > 0 && !claudeCodeChat.codexTimeline && claudeCodeChat.replyClaude && !claudeCodeChat.replyCodex,
    JSON.stringify(claudeCodeChat),
  );

  // Restore Codex provider and Code mode for clean acceptance.
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  await evaluate("document.querySelector('.settings-overlay [data-settings-page=\"agents\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')?.dataset.page === 'agents'");
  await evaluate(`(() => {
    const group = [...document.querySelectorAll('.settings-overlay .segmented')].find((node) => node.getAttribute('aria-label') === 'Agent provider');
    const button = [...(group?.querySelectorAll('button') ?? [])].find((node) => node.textContent.includes('Codex'));
    button?.click();
    return Boolean(button);
  })()`);
  await sleep(360);
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  await switchModeViaSettings("code");
  await waitFor("document.querySelector('.code-pane.is-active')");

  const codexReturnState = await evaluate(`(() => ({
    title: document.querySelector('.claude-conversation-title strong')?.textContent?.trim() || '',
    empty: Boolean(document.querySelector('.claude-new-chat[data-provider="codex"]')),
    icon: Boolean(document.querySelector('.claude-new-chat [data-provider="codex"]')),
    chatStyle: document.querySelector('.claude-conversation-title')?.getAttribute('data-chat-style') || '',
    replyCodex: Boolean(document.querySelector('.reply-card.is-codex')),
    stale: document.querySelectorAll('.claude-user-bubble, .claude-change-card').length,
    permission: document.querySelector('.reply-permission-control .permission-trigger-label')?.textContent?.trim() || ''
  }))()`);
  check("Switching back to Codex resets to a clean Codex chat and keeps per-provider permission",
    codexReturnState.title === "New Codex conversation" && codexReturnState.empty && codexReturnState.icon && codexReturnState.chatStyle === "codex" && codexReturnState.replyCodex && codexReturnState.stale === 0 && codexReturnState.permission === "Approve for me",
    JSON.stringify(codexReturnState));
  await evaluate("document.querySelector('.reply-permission-control .permission-trigger')?.click(); true");
  await waitFor("document.querySelector('.permission-popover')");
  await evaluate("[...document.querySelectorAll('.permission-option')].find((node) => node.querySelector('strong')?.textContent.trim() === 'Request approval')?.click(); true");
  await sleep(120);

  // Restore default layout for clean acceptance
  await evaluate(`(() => {
    const handle = document.querySelector('.resize-handle-left');
    const down = new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 390, clientY: 400, pointerId: 2 });
    handle.dispatchEvent(down);
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 340, clientY: 400, pointerId: 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 340, clientY: 400, pointerId: 2 }));
    return true;
  })()`);
  await sleep(100);

  const failures = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failures.length}/${results.length} checks passed`);
  if (failures.length > 0) process.exitCode = 1;
} finally {
  ws.close();
  try {
    chrome.kill();
  } catch {
    // ignore
  }
}

