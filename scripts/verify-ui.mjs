import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9333;
const BASE = "http://127.0.0.1:1420";
const PROFILE = `${process.env.TEMP || "."}\\lumina-cdp-profile-${process.pid}`;

if (!existsSync(CHROME)) {
  throw new Error("Chrome executable not found");
}

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--disable-gpu",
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
    if (await evaluate(`Boolean(${expression})`)) return;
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
  if (!clicked) throw new Error(`Could not click ${selector} with text ${text}`);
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

  // Initial Code mode
  const initial = await evaluate(`(() => ({
    activeMode: document.querySelector('.nav-row.is-active span')?.textContent?.trim(),
    navLabels: [...document.querySelectorAll('.nav-row')].map((row) => row.querySelector('span')?.textContent?.trim() || ''),
    activeTab: document.querySelector('.editor-tab.is-active .editor-tab-name')?.textContent?.trim(),
    hasModeTabs: Boolean(document.querySelector('.mode-tab')),
    hasBrightness: Boolean(document.querySelector('.brightness-control button')),
    fileName: document.querySelector('.filebar-name')?.textContent?.trim(),
    detailTitle: document.querySelector('.detail-title')?.textContent?.trim(),
    lineCount: document.querySelectorAll('.cm-line').length,
    hasGuard: document.body.innerText.includes('session expiry guard'),
    leftColumn: getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()
  }))()`);
  check("boots into Code mode", initial.activeMode === "Code", JSON.stringify(initial));
  check("left sidebar is the three-mode switcher", JSON.stringify(initial.navLabels) === JSON.stringify(["Agents", "Fleet", "Code"]), JSON.stringify(initial.navLabels));
  check("code mode top bar only shows open file tabs", initial.activeTab === "auth.controller.ts" && !initial.hasModeTabs, JSON.stringify({ activeTab: initial.activeTab, hasModeTabs: initial.hasModeTabs }));
  check("footer exposes brightness settings", initial.hasBrightness, String(initial.hasBrightness));
  check("opens auth.controller.ts demo", initial.fileName === "auth.controller.ts", initial.fileName);
  check("renders detail thread title", initial.detailTitle === "Refactor login session flow", initial.detailTitle);
  check("renders editable CodeMirror content", initial.lineCount >= 20, String(initial.lineCount));
  check("shows session guard decoration", initial.hasGuard, "chip");
  check("default left width is 340px", initial.leftColumn === "340px", initial.leftColumn);

  // Mode switching
  await clickByText(".nav-row", "Agents");
  await waitFor("document.querySelector('.agent-pane.is-active')");
  const agentState = await evaluate(`(() => ({
    title: document.querySelector('.detail-title')?.textContent?.trim(),
    tab: document.querySelector('.workspace-mode-tab')?.textContent?.trim()
  }))()`);
  check("Agents opens Agent workspace and detail", agentState.title?.includes("Pay button ignores first tap on Safari") && agentState.tab === "Agent", JSON.stringify(agentState));

  await clickByText(".nav-row", "Fleet");
  await waitFor("document.querySelector('.orchestrate-pane.is-active')");
  const orch = await evaluate(`(() => ({
    title: document.querySelector('.detail-title')?.textContent?.trim(),
    tab: document.querySelector('.workspace-mode-tab')?.textContent?.trim(),
    workers: document.querySelectorAll('.worker-card').length,
    planRows: document.querySelectorAll('.plan-row').length
  }))()`);
  check("Fleet renders Orchestrate workspace", orch.title === "Fix expired session handling" && orch.tab === "Orchestrate" && orch.workers === 3 && orch.planRows === 4, JSON.stringify(orch));

  // Pause all interaction
  await clickByText(".small-button", "Pause all");
  const paused = await evaluate("document.querySelector('.orch-meta')?.textContent || ''");
  check("Pause all toggles orchestration status", paused.includes("Lead paused"), paused);

  // Back to code, select session.ts
  await clickByText(".nav-row", "Code");
  await waitFor("document.querySelector('.code-pane.is-active')");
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

  // Detail apply change path
  await clickByText(".tree-row", "auth.controller.ts");
  await waitFor("document.querySelector('.filebar-name')?.textContent?.includes('auth.controller.ts')");
  await clickByText(".message-action", "Apply change");
  await waitFor("(document.querySelector('.cm-content')?.textContent || '').includes('resolveSession')");
  const applied = await evaluate(`(() => ({
    file: document.querySelector('.filebar-name')?.textContent?.trim(),
    hasGuard: (document.querySelector('.cm-content')?.textContent || '').includes('session.expired')
  }))()`);
  check("Apply change patches session.ts and opens it", applied.file === "session.ts" && applied.hasGuard, JSON.stringify(applied));

  // Detail tab navigation
  await clickByText(".detail-tab", "Diff");
  await sleep(80);
  const diffTitle = await evaluate("document.querySelector('.detail-title')?.textContent?.trim()");
  check("detail tabs switch content", diffTitle === "Thread changes", diffTitle || "");

  // Console toggle + command
  await clickByText(".console-toggle", "Console");
  await waitFor("document.querySelector('.console-drawer')");
  await evaluate(`(() => { const input = document.querySelector('.console-input-row input'); input.focus(); return true; })()`);
  await send("Input.insertText", { text: "echo ui-check" });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await waitFor("(document.querySelector('.console-output')?.textContent || '').includes('preview command completed')");
  const consoleText = await evaluate("document.querySelector('.console-output')?.textContent || ''");
  check("console runs a real command path", consoleText.includes("echo ui-check"), consoleText.slice(-100));

  // Brightness settings popover
  await evaluate("document.querySelector('.brightness-control button')?.click(); true");
  await waitFor("document.querySelector('.brightness-menu')");
  const brightnessInput = await evaluate(`(() => {
    const input = document.querySelector('.brightness-slider');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '110');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(100);
  const brightnessValue = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--ui-brightness').trim()");
  check("brightness setting updates the shell", brightnessInput && brightnessValue === "1.1", `${brightnessInput} ${brightnessValue}`);
  await evaluate("document.querySelector('.brightness-control button')?.click(); true");

  // Composer interaction
  await clickByText(".send-button", "");
  const sendWorks = await evaluate(`(() => {
    const ta = document.querySelector('.composer-input');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, 'Polish the login flow');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(60);
  const clickSend = await evaluate(`(() => {
    const btn = document.querySelector('.send-button');
    btn.click();
    return true;
  })()`);
  await sleep(80);
  const composerState = await evaluate(`(() => ({
    value: document.querySelector('.composer-input')?.value,
    toast: document.querySelector('.toast')?.textContent || ''
  }))()`);
  check("composer sends and clears", sendWorks && clickSend && composerState.value === "" && composerState.toast.includes("Sent to Lumina"), JSON.stringify(composerState));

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
  const resizeAfter = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()");
  check("sidebar resize commits smoothly", resizeBefore === "340px" && resizeAfter === "390px", `${resizeBefore} -> ${resizeAfter}`);

  // Reload persistence in browser fallback
  await send("Page.reload");
  await waitFor("document.querySelector('.app-shell') && document.querySelector('.cm-content')");
  await sleep(150);
  const persisted = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--left-width').trim()");
  check("layout persists via settings", persisted === "390px", persisted);
  const persistedBrightness = await evaluate("getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--ui-brightness').trim()");
  check("brightness persists via settings", persistedBrightness === "1.1", persistedBrightness);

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

