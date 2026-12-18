// Render the LUMINA Settings design prototype to 1600x960@2x PNGs via Chrome DevTools.
// Usage: node design/lumina/settings/capture.mjs
// Requires Google Chrome or Microsoft Edge installed; no npm dependencies.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const BROWSERS = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];
const browser = BROWSERS.find((p) => existsSync(p));
if (!browser) throw new Error("No Chromium-based browser found");

const here = resolve("design/lumina/settings");
const outDir = join(here, "captures");
mkdirSync(outDir, { recursive: true });
const profile = join(process.env.TEMP || ".", `lumina-settings-capture-${process.pid}`);
const port = 9351;
const url = pathToFileURL(join(here, "index.html")).href;
const pages = [
  "general",
  "appearance",
  "editor",
  "agents",
  "models",
  "permissions",
  "shortcuts",
  "advanced",
  "terminal",
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const child = spawn(
  browser,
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
    "--allow-file-access-from-files",
    "--hide-scrollbars",
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*",
    "--window-size=1600,960",
    url,
  ],
  { stdio: "ignore" },
);

async function findTarget() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((t) => t.type === "page" && t.url.includes("settings/index.html"));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(150);
  }
  throw new Error("Timed out waiting for settings page target");
}

let ws;
try {
  ws = new WebSocket(await findTarget());
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("WebSocket open timeout")), 5000);
    ws.addEventListener("open", () => (clearTimeout(timer), ok()), { once: true });
    ws.addEventListener("error", () => (clearTimeout(timer), fail(new Error("WebSocket open failed"))), {
      once: true,
    });
  });
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve: done, reject: fail } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? fail(new Error(msg.error.message)) : done(msg.result);
  });
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = nextId++;
      pending.set(id, { resolve: done, reject: fail });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1600,
    height: 960,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await send("Page.reload", { ignoreCache: true });
  await sleep(900);

  const probe = await evaluate(`(() => ({
    title: document.title,
    nav: document.querySelectorAll('.rail-item').length,
    overflowX: document.documentElement.scrollWidth > innerWidth,
    viewport: [innerWidth, innerHeight],
  }))()`);
  console.log(JSON.stringify(probe));

  for (const page of pages) {
    await evaluate(`(() => {
      const link = document.querySelector('[data-page-link="${page}"]');
      if (!link) return false;
      link.click();
      document.getElementById('toast')?.classList.remove('is-visible');
      return true;
    })()`);
    await sleep(260);
    // Dismiss any toast that a previous interaction may have left behind.
    await evaluate(`document.getElementById('toast')?.classList.remove('is-visible'); true`);
    await sleep(40);
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false,
    });
    writeFileSync(join(outDir, `${page}.png`), Buffer.from(shot.data, "base64"));
    console.log("captured", page);
  }
} finally {
  try {
    ws?.close();
  } catch {}
  child.kill();
  await sleep(300);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
