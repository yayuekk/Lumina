import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const isWindows = process.platform === "win32";
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function runCommand(label, command, args, options = {}) {
  const started = performance.now();
  console.log(`\n[verify] > ${label}`);
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
    ...options,
  });
  const seconds = (performance.now() - started) / 1000;
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? "unknown"} after ${seconds.toFixed(1)}s`);
  }
  console.log(`[verify] < ${label}: ${seconds.toFixed(1)}s`);
  return seconds;
}

export function runCargo(label, args) {
  return runCommand(label, "cargo", args);
}

function quoteCmdArg(value) {
  if (!/[\s"&|<>^]/.test(value)) return value;
  return `"${value.replaceAll('"', '""')}"`;
}

export function runNpm(label, args) {
  if (!isWindows) {
    return runCommand(label, "npm", args);
  }
  const comspec = process.env.ComSpec || "cmd.exe";
  const commandLine = ["npm", ...args.map(quoteCmdArg)].join(" ");
  return runCommand(label, comspec, ["/d", "/s", "/c", commandLine]);
}

export function runNodeScript(label, scriptPath, args = []) {
  return runCommand(label, process.execPath, [scriptPath, ...args]);
}

export async function fetchWithin(url, timeoutMs = 800) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

export async function waitForHttp(url, timeoutMs = 30000, options = {}) {
  const { child = null, validate = null } = options;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child && child.exitCode !== null) {
      throw new Error(`Process exited before ${url} became ready (exit code ${child.exitCode})`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        const body = await response.text();
        if (!validate || validate(body)) return body;
      }
    } catch {
      // Server is still starting.
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

export async function stopChild(child, timeoutMs = 4000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Best effort only.
      }
      finish();
    }, timeoutMs);
    child.once("exit", finish);
  });
}

export async function withVite(fn) {
  if (await fetchWithin("http://127.0.0.1:1420")) {
    console.log("[verify] Reusing existing Vite server on http://127.0.0.1:1420");
    return fn();
  }

  const viteBin = join(ROOT, "apps", "desktop", "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(viteBin)) {
    throw new Error("Vite is not installed. Run: npm --prefix apps/desktop install");
  }

  console.log("[verify] Starting Vite dev server on http://127.0.0.1:1420");
  const child = spawn(
    process.execPath,
    [viteBin, "--port", "1420", "--strictPort"],
    {
      cwd: join(ROOT, "apps", "desktop"),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";
  const capture = (chunk) => {
    output = `${output}${chunk.toString()}`.slice(-8000);
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);

  try {
    await waitForHttp("http://127.0.0.1:1420", 30000, { child });
    return await fn();
  } catch (error) {
    if (output.trim()) console.error(`[verify] Vite output:\n${output.trim()}`);
    throw error;
  } finally {
    await stopChild(child);
  }
}

export function ensureTauriTestWorkspace() {
  const workspace = join(ROOT, "artifacts", "test-workspace");
  mkdirSync(join(workspace, "src"), { recursive: true });
  writeFileSync(
    join(workspace, "src", "hello.ts"),
    "export async function greet(name: string) {\n  return `Hello, ${name}!`;\n}\n",
    "utf8",
  );
  writeFileSync(
    join(workspace, "notes.md"),
    "# Test Workspace\n\nA small workspace used to verify the Tauri core bridge.\n",
    "utf8",
  );
  writeFileSync(
    join(workspace, "package.json"),
    "{\n  \"name\": \"lumina-test-workspace\",\n  \"private\": true\n}\n",
    "utf8",
  );
  return workspace;
}

export function launchTauriRelease(workspace = ensureTauriTestWorkspace()) {
  const configuredTarget = (process.env.CARGO_TARGET_DIR ?? "").trim();
  const targetRoot = configuredTarget
    ? (isAbsolute(configuredTarget) ? configuredTarget : resolve(ROOT, configuredTarget))
    : join(ROOT, "target");
  const exe = join(targetRoot, "release", isWindows ? "lumina-desktop.exe" : "lumina-desktop");
  if (!existsSync(exe)) {
    throw new Error(`Tauri release executable not found: ${exe}`);
  }
  const requiredFlags = [
    "--remote-debugging-port=9334",
    "--remote-allow-origins=*",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
  ];
  const existingFlags = (process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ?? "").trim();
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: existingFlags ? `${existingFlags} ${requiredFlags.join(" ")}` : requiredFlags.join(" "),
    LUMINA_CAPTURE: "1",
    LUMINA_MODE: "",
    LUMINA_STAGE: "",
  };
  const child = spawn(exe, [workspace], { cwd: ROOT, env, stdio: "ignore" });
  return { child, exe, workspace };
}

export async function waitForCdp(port = 9334, timeoutMs = 30000, child = null) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child && child.exitCode !== null) {
      const code = child.exitCode;
      const sandboxHint =
        code === 3221226505 || code === -1073740791
          ? " WebView2 likely failed to initialize (restricted AppData/sandbox access or an existing profile lock). Run outside a restricted sandbox and close any running Lumina instance."
          : "";
      throw new Error(`Tauri exited before WebView2 DevTools was ready (exit code ${code}).${sandboxHint}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find((item) => item.type === "page" && String(item.url).startsWith("http://tauri.localhost"));
        if (page?.webSocketDebuggerUrl) return page;
      }
    } catch {
      // WebView2 DevTools is still starting.
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for Tauri WebView2 DevTools on :${port}`);
}
