// Capture the implemented Settings UI (apps/desktop) through Chrome headless + CDP.
// Requires the Vite dev server on port 1420 (npm --prefix apps/desktop run dev).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9336;
const BASE = "http://127.0.0.1:1420/?mode=code";
const OUT = join(process.cwd(), "design", "lumina", "settings");
const PROFILE = `${process.env.TEMP || "."}\\lumina-settings-cdp-${process.pid}`;
if (!existsSync(CHROME)) throw new Error("Chrome executable not found");
mkdirSync(OUT, { recursive: true });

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
    "--force-device-scale-factor=2",
    "about:blank",
  ],
  { stdio: "ignore" },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPage() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = targets.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(100);
  }
  throw new Error("Chrome CDP target not found");
}

let ws;
try {
  const wsUrl = await waitForPage();
  ws = new WebSocket(wsUrl);
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("CDP open timeout")), 5000);
    ws.addEventListener("open", () => { clearTimeout(timer); ok(); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(timer); fail(new Error("CDP error")); }, { once: true });
  });
  let id = 1;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (!m.id || !pending.has(m.id)) return;
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(m.error.message)) : resolve(m.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = id++;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const waitFor = async (expression, timeout = 6000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await sleep(80);
    }
    throw new Error(`Timed out waiting for ${expression}`);
  };

  await Promise.race([send("Runtime.enable"), new Promise((_, reject) => setTimeout(() => reject(new Error("Runtime.enable timeout")), 5000))]);
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1600,
    height: 960,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await send("Page.navigate", { url: BASE });
  await waitFor("document.querySelector('.app-shell')");
  await waitFor("document.querySelector('.cm-content')");
  await sleep(350);

  await evaluate("[...document.querySelectorAll('.side-footer-left .icon-button')][0]?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");

  const pages = [
    ["general", "General"],
    ["appearance", "Appearance"],
    ["editor", "Editor"],
    ["terminal", "Terminal"],
    ["agents", "Agents"],
    ["models", "Models & Providers"],
    ["permissions", "Permissions"],
    ["shortcuts", "Shortcuts"],
    ["advanced", "Advanced"],
  ];
  for (const [id_, label] of pages) {
    const ok = await evaluate(`(() => { const b = [...document.querySelectorAll('.settings-overlay .rail-item')].find((x) => x.textContent.includes(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`);
    if (!ok) throw new Error(`nav item not found: ${label}`);
    await sleep(260);
    const shot = await send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
    writeFileSync(join(OUT, `tauri-${id_}.png`), Buffer.from(shot.data, "base64"));
    console.log("captured", id_);
  }
  const probe = await evaluate(`({ overflowX: document.documentElement.scrollWidth > innerWidth, viewport: [innerWidth, innerHeight], title: document.querySelector('.page-title')?.textContent })`);
  console.log(JSON.stringify(probe));
} finally {
  try { ws?.close(); } catch {}
  chrome.kill();
}
