import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const PORT = 9334;
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OUT = join(ROOT, "design", "lumina");
const WORKSPACE = join(ROOT, "artifacts", "test-workspace");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync(OUT, { recursive: true });
mkdirSync(join(WORKSPACE, "src"), { recursive: true });
writeFileSync(
  join(WORKSPACE, "src", "hello.ts"),
  `export async function greet(name: string) {\n  return \`Hello, \${name}!\`;\n}\n`,
  "utf8",
);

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
async function waitFor(expression, timeout = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(`Boolean(${expression})`)) return;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for: ${expression}`);
}
async function clickMode(mode) {
  await evaluate("document.querySelector('[data-sidebar-action=\"settings\"]')?.click(); true");
  await waitFor("document.querySelector('.settings-overlay')");
  const clicked = await evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(`[data-mode-choice="${mode}"]`)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`Mode choice ${mode} not found`);
  await sleep(220);
  await evaluate("document.querySelector('.settings-overlay .back-workspace')?.click(); true");
  await waitFor("!document.querySelector('.settings-overlay')");
  await sleep(260);
}
async function capture(name) {
  const result = await send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
  writeFileSync(join(OUT, name), Buffer.from(result.data, "base64"));
}

let initialCaptureSettings = null;
let initialCaptureSelection = null;
const showcaseTopicIds = [];
const showcaseMemoryIds = [];

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.reload");
  await waitFor("document.querySelector('.app-shell')");
  await waitFor("document.querySelector('.side-footer-left') && document.querySelector('.code-pane')");
  await sleep(450);
  initialCaptureSettings = (await evaluate("window.__TAURI_INTERNALS__?.invoke('core_request', { request: { method: 'settingsGet' } })"))?.data ?? null;
  initialCaptureSelection = await evaluate("({ topic: localStorage.getItem('lumina.orchestrate.topic'), branch: localStorage.getItem('lumina.orca.branch') })");
  const viewport = await evaluate("({w:window.innerWidth,h:window.innerHeight,dpr:window.devicePixelRatio})");
  console.log("viewport", JSON.stringify(viewport));

  await evaluate("document.querySelector('.brightness-control button')?.click(); true");
  await sleep(80);
  await evaluate(`(() => {
    const standard = [...document.querySelectorAll('.brightness-presets button')].find((button) => button.textContent.trim() === 'Standard');
    standard?.click();
    document.querySelector('.brightness-control button')?.click();
    return true;
  })()`);
  await sleep(120);

  await clickMode("code");
  await evaluate(`(() => {
    const src = [...document.querySelectorAll('.tree-row')].find((r) => r.textContent.includes('src'));
    src?.click();
    return true;
  })()`);
  await sleep(200);
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.tree-row')];
    rows.find((r) => r.textContent.includes('hello.ts'))?.click();
    return true;
  })()`);
  await sleep(350);
  await waitFor("!document.querySelector('.toast')", 5000);
  await capture("lumina-tauri-code.png");

  await clickMode("agent");
  await capture("lumina-tauri-agent.png");

  const showcaseRoot = join(ROOT, "artifacts", `orca-showcase-${Date.now()}`);
  const showcaseMemoryPath = `${showcaseRoot}-memory`;
  const showcaseReviewPath = `${showcaseRoot}-review`;
  mkdirSync(showcaseRoot, { recursive: true });
  writeFileSync(join(showcaseRoot, "README.md"), "# Orca worktree showcase\n", "utf8");
  execFileSync("git", ["-C", showcaseRoot, "init", "-q"]);
  execFileSync("git", ["-C", showcaseRoot, "add", "README.md"]);
  execFileSync("git", ["-C", showcaseRoot, "-c", "user.name=Lumina Showcase", "-c", "user.email=showcase@lumina.local", "commit", "-q", "-m", "Initial commit"]);
  execFileSync("git", ["-C", showcaseRoot, "branch", "-M", "main"]);
  execFileSync("git", ["-C", showcaseRoot, "branch", "feature/payments"]);
  execFileSync("git", ["-C", showcaseRoot, "worktree", "add", "-q", "-b", "feature/memory", showcaseMemoryPath]);
  execFileSync("git", ["-C", showcaseRoot, "worktree", "add", "-q", "-b", "review/ui", showcaseReviewPath]);

  const createShowcaseTopic = async (title, provider, projectRoot, parentId = null) => {
    const response = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicCreate', params: { title: ${JSON.stringify(title)}, description: 'Orca worktree showcase', parentId: ${JSON.stringify(parentId)}, provider: ${JSON.stringify(provider)}, model: null, reasoningEffort: null, permissionMode: null, projectRoot: ${JSON.stringify(projectRoot)} } } })`);
    const topic = response?.data?.topics?.find((item) => item.title === title && item.projectRoot === projectRoot);
    if (topic?.id) showcaseTopicIds.push(topic.id);
    return topic;
  };
  const primaryTopic = await createShowcaseTopic("Codex", "codex", showcaseRoot);
  if (primaryTopic?.id) await createShowcaseTopic("Claude Code", "claude", showcaseRoot, primaryTopic.id);
  const memoryTopic = await createShowcaseTopic("Memory review", "claude", showcaseMemoryPath);
  const reviewTopic = await createShowcaseTopic("UI review", "codex", showcaseReviewPath);
  for (const [content, topicId] of [
    ["Worktree chats share this branch memory and worktree context.", primaryTopic?.id],
    ["Review agents leave concise findings in shared memory.", reviewTopic?.id],
  ]) {
    if (!topicId) continue;
    const response = await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateMemoryCreate', params: { content: ${JSON.stringify(content)}, kind: 'decision', scope: 'branch', topicId: ${JSON.stringify(topicId)}, importance: 5, pinned: true, tags: ['worktree'] } } })`);
    const memory = response?.data?.topicMemories?.find((item) => item.content === content);
    if (memory?.id) showcaseMemoryIds.push(memory.id);
  }
  if (initialCaptureSettings) {
    const showcaseSettings = {
      ...initialCaptureSettings,
      orchestrate: {
        ...(initialCaptureSettings.orchestrate ?? {}),
        projectRoots: [showcaseRoot],
        selectedProjectRoot: showcaseRoot,
        selectedMachineId: initialCaptureSettings.orchestrate?.selectedMachineId || "local",
      },
    };
    await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsSet', params: { settings: ${JSON.stringify(showcaseSettings)} } } })`);
    await evaluate("localStorage.removeItem('lumina.orchestrate.topic'); localStorage.removeItem('lumina.orca.branch'); true");
    await send("Page.reload");
    await waitFor("document.querySelector('.app-shell')");
    await waitFor("document.querySelector('.side-footer-left') && document.querySelector('.code-pane')");
    await sleep(420);
  }

  await clickMode("orchestrate");
  await waitFor("document.querySelector('.orca-mode-shell')");
  await waitFor("document.querySelector('.orca-branch-sidebar') && document.querySelector('.orca-session-topbar') && document.querySelector('.orca-memory-column .topics-memory-panel')");
  await waitFor("[...document.querySelectorAll('.orca-project-group')].some((group) => group.textContent?.toLowerCase().includes('orca-showcase-'))", 5000);
  await evaluate(`(() => {
    const group = [...document.querySelectorAll('.orca-project-group')].find((node) => node.textContent?.toLowerCase().includes('orca-showcase-'));
    group?.querySelector('.orca-project-button')?.click();
    return Boolean(group);
  })()`);
  await waitFor("[...document.querySelectorAll('.orca-branch-card')].some((card) => card.textContent?.includes('feature/memory')) && [...document.querySelectorAll('.orca-branch-card')].some((card) => card.textContent?.includes('review/ui'))", 5000);
  await waitFor("document.querySelector('.orca-session-tab.is-active')", 5000);

  await evaluate("document.querySelector('.orca-tools-trigger')?.click(); true");
  await waitFor("document.querySelector('.orca-tools-menu')");
  const openedFleet = await evaluate(`(() => {
    const button = document.querySelector('.orca-tools-menu [data-orca-tool="fleet"]');
    button?.click();
    return Boolean(button);
  })()`);
  if (!openedFleet) throw new Error("Fleet tool entry unavailable in Orca mode");
  await waitFor("document.querySelector('.orca-tools-view .orch-toolbar')");
  await sleep(360);
  await capture("lumina-tauri-orchestrate.png");

  await evaluate("document.querySelector('.orca-back-button')?.click(); true");
  await waitFor("!document.querySelector('.orca-tools-view') && document.querySelector('.orca-branch-sidebar')");
  await evaluate(`(() => {
    const card = [...document.querySelectorAll('.orca-sidebar .orca-branch-card')].find((node) => node.querySelector('[data-orca-branch-agent]')) || document.querySelector('.orca-sidebar .orca-branch-card');
    card?.click();
    return Boolean(card);
  })()`);
  await sleep(300);
  await capture("lumina-tauri-orca-topics.png");

  const hasTopicDetails = await evaluate("Boolean(document.querySelector('[data-orca-topic-details-trigger=\"true\"]'))");
  let capturedDetails = false;
  if (hasTopicDetails) {
    await evaluate("document.querySelector('[data-orca-topic-details-trigger=\"true\"]')?.click(); true");
    await waitFor("document.querySelector('.topics-details-popover')");
    await sleep(180);
    await capture("lumina-tauri-orca-topic-details.png");
    await evaluate("document.querySelector('[data-orca-topic-details-trigger=\"true\"]')?.click(); true");
    await waitFor("!document.querySelector('.topics-details-popover')");
    capturedDetails = true;
  }

  let capturedNewWorktree = false;
  const newWorktreeTrigger = await evaluate(`(() => {
    const button = document.querySelector('.orca-project-group.is-selected [data-orca-new-worktree]') || document.querySelector('[data-orca-new-worktree]');
    button?.click();
    return { clicked: Boolean(button), selectedProjects: document.querySelectorAll('.orca-project-group.is-selected').length };
  })()`);
  console.log("new worktree trigger", JSON.stringify(newWorktreeTrigger));
  try {
    await waitFor("document.querySelector('.orch-modal-scrim [data-worktree-branch-choice]')", 5000);
    await waitFor("document.querySelector('[data-worktree-new-branch-name]') && document.querySelector('[data-worktree-base-branch]')", 5000);
    await sleep(200);
    await capture("lumina-tauri-orca-new-worktree.png");
    capturedNewWorktree = true;
  } finally {
    await evaluate("document.querySelector('.orch-modal-scrim .orch-modal-head .icon-button')?.click(); true");
    await waitFor("!document.querySelector('.orch-modal-scrim')", 5000);
  }

  const captures = 4 + Number(capturedDetails) + Number(capturedNewWorktree);
  console.log(`captured ${captures} Tauri screenshots`);
} finally {
  for (const memoryId of showcaseMemoryIds) {
    try {
      await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateMemoryDelete', params: { memoryId: ${JSON.stringify(memoryId)} } } })`);
    } catch {}
  }
  for (const topicId of showcaseTopicIds) {
    try {
      await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'orchestrateTopicDelete', params: { topicId: ${JSON.stringify(topicId)} } } })`);
    } catch {}
  }
  if (initialCaptureSettings) {
    try {
      await evaluate(`window.__TAURI_INTERNALS__.invoke('core_request', { request: { method: 'settingsSet', params: { settings: ${JSON.stringify(initialCaptureSettings)} } } })`);
    } catch {
      // Best effort when the renderer is already closing.
    }
  }
  if (initialCaptureSelection) {
    try {
      await evaluate(`(() => {
        const selection = ${JSON.stringify(initialCaptureSelection)};
        if (selection.topic) localStorage.setItem('lumina.orchestrate.topic', selection.topic);
        else localStorage.removeItem('lumina.orchestrate.topic');
        if (selection.branch) localStorage.setItem('lumina.orca.branch', selection.branch);
        else localStorage.removeItem('lumina.orca.branch');
        return true;
      })()`);
    } catch {
      // Best effort when the renderer is already closing.
    }
  }
  ws.close();
}
