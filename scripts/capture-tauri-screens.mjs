import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const PORT = 9334;
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OUT = join(ROOT, "design", "lumina");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync(OUT, { recursive: true });

async function waitTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = targets.find((item) => item.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(100);
  }
  throw new Error("No Tauri page target");
}

const ws = new WebSocket(await waitTarget());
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
  const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || "evaluate failed");
  return res.result.value;
}
async function clickMode(label) {
  await evaluate(`(() => { const el = [...document.querySelectorAll('.mode-tab')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); if (!el) return false; el.click(); return true; })()`);
  await sleep(220);
}
async function capture(name) {
  const result = await send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
  writeFileSync(join(OUT, name), Buffer.from(result.data, "base64"));
}

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await sleep(500);
  const viewport = await evaluate("({w:window.innerWidth,h:window.innerHeight,dpr:window.devicePixelRatio})");
  console.log("viewport", JSON.stringify(viewport));

  await clickMode("Code");
  await evaluate(`(() => { const row = [...document.querySelectorAll('.tree-row')].find((r) => r.textContent.includes('auth.controller.ts')); row?.click(); return true; })()`);
  await sleep(250);
  await capture("lumina-tauri-code.png");

  await clickMode("Agent");
  await capture("lumina-tauri-agent.png");

  await clickMode("Orchestrate");
  await capture("lumina-tauri-orchestrate.png");

  console.log("captured 3 Tauri screenshots");
} finally {
  ws.close();
}
