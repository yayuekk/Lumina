import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const PORT = 9334;
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const WORKSPACE = join(ROOT, "artifacts", "test-workspace");
const HELLO = join(WORKSPACE, "src", "hello.ts");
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
    if (await evaluate(`Boolean(${expression})`)) return;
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

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` :: ${detail}`}`);
}

try {
  await send("Runtime.enable");
  await waitFor("document.querySelector('.app-shell')");
  await sleep(350);

  const runtime = await evaluate(`(() => ({
    tauri: Boolean(window.__TAURI_INTERNALS__),
    workspaceLabel: document.querySelector('.section-workspace')?.textContent?.trim() || '',
    rows: [...document.querySelectorAll('.tree-row')].map((row) => row.textContent.trim())
  }))()`);
  check("runs inside Tauri WebView", runtime.tauri, JSON.stringify(runtime));
  check("core opens workspace from CLI argument", runtime.workspaceLabel.includes("test-workspace / main") && runtime.rows.some((row) => row.includes("src")), JSON.stringify(runtime));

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
  await waitFor("document.querySelector('.filebar-edited')?.textContent?.trim() === 'Unsaved'");
  const typed = await evaluate("document.querySelector('.cm-content')?.textContent || ''");
  check("edits sync into dirty state", typed.includes("tauri integration check"), "unsaved");

  await clickByText(".tabbar-more", "");
  await clickByText(".tabbar-menu button", "Save");
  await waitFor("(document.querySelector('.toast')?.textContent || '').includes('Saved hello.ts')", 5000);
  await sleep(250);
  const disk = readFileSync(HELLO, "utf8");
  check("Ctrl/menu save writes through Rust core", disk.includes("tauri integration check"), disk.slice(-80));
  const savedUi = await evaluate("document.querySelector('.filebar-edited')?.textContent?.trim() || ''");
  check("saved tab clears dirty label", savedUi === "", savedUi);

  await clickByText(".nav-row", "Agents");
  await waitFor("document.querySelector('.agent-pane.is-active')");
  const agentTab = await evaluate("document.querySelector('.workspace-mode-tab')?.textContent?.trim()");
  check("Agents nav opens the Agent workspace tab", agentTab === "Agent", agentTab || "");
  await clickByText(".nav-row", "Fleet");
  await waitFor("document.querySelector('.orchestrate-pane.is-active')");
  const fleetTab = await evaluate("document.querySelector('.workspace-mode-tab')?.textContent?.trim()");
  check("Fleet nav opens the Orchestrate workspace tab", fleetTab === "Orchestrate", fleetTab || "");
  await clickByText(".nav-row", "Code");
  await waitFor("document.querySelector('.code-pane.is-active')");
  const afterModeRoundTrip = await evaluate(`(() => ({
    file: document.querySelector('.filebar-name')?.textContent?.trim(),
    content: document.querySelector('.cm-content')?.textContent || ''
  }))()`);
  check("editor survives mode switch without reloading", afterModeRoundTrip.file === "hello.ts" && afterModeRoundTrip.content.includes("tauri integration check"), afterModeRoundTrip.file || "");

  await evaluate("document.querySelector('.brightness-control button')?.click(); true");
  await waitFor("document.querySelector('.brightness-menu')");
  const brightnessChanged = await evaluate(`(() => {
    const input = document.querySelector('.brightness-slider');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '110');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(250);
  const brightnessSettings = await evaluate("window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsGet' } })");
  check("brightness setting persists through Rust core", brightnessChanged && Math.abs((brightnessSettings?.data?.brightness ?? 0) - 1.1) < 0.001, JSON.stringify({ brightness: brightnessSettings?.data?.brightness }));
  await evaluate("document.querySelector('.brightness-control button')?.click(); true");

  await clickByText(".console-toggle", "Console");
  await waitFor("document.querySelector('.console-drawer')");
  await evaluate("document.querySelector('.console-input-row input').focus(); true");
  await send("Input.insertText", { text: "echo tauri-integration" });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await waitFor("(document.querySelector('.console-output')?.textContent || '').includes('tauri-integration')", 8000);
  await waitFor("!document.querySelector('.console-status')?.textContent?.includes('running')", 8000);
  const terminal = await evaluate("document.querySelector('.console-output')?.textContent || ''");
  check("real PTY/process bridge streams output and completes", terminal.includes("echo tauri-integration") && terminal.includes("tauri-integration"), terminal.slice(-140));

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
  check("resize updates layout immediately", before === "340px" && after === "380px", `${before} -> ${after}`);
  check("layout persists via Rust core settings", Math.round(settings?.data?.layout?.leftWidth ?? 0) === 380, JSON.stringify(settings?.data?.layout || settings));

  await evaluate(`(() => {
    const handle = document.querySelector('.resize-handle-left');
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 380, clientY: 400, pointerId: 2 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 340, clientY: 400, pointerId: 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 340, clientY: 400, pointerId: 2 }));
    return true;
  })()`);
  await sleep(200);

  const failures = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failures.length}/${results.length} Tauri checks passed`);
  if (failures.length > 0) process.exitCode = 1;
} finally {
  ws.close();
}
