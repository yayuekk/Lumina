#!/usr/bin/env node
// LUMINA first-party Python debugger plugin host.
// JSON-RPC over stdio. It contributes debugpy DAP launch/attach configs and
// never touches the editor UI directly.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

let initialized = false;
let activated = false;
let pluginRoot = path.resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function respond(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function respondError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function resolvePython() {
  const candidates = [
    process.env.LUMINA_PYTHON,
    "python",
    "python3",
    "py",
  ].filter(Boolean);
  return candidates[0];
}

function findDebugpy() {
  const candidates = [
    process.env.LUMINA_DEBUGPY_PATH,
    path.join(pluginRoot, "bundled", "debugpy"),
    path.join(process.env.USERPROFILE || "", ".vscode", "extensions"),
  ].filter(Boolean);
  if (candidates[0]) return candidates[0];
  return "python -m debugpy.adapter";
}

function detectPythonProjects(root) {
  if (!root || !fs.existsSync(root)) return [];
  const markers = ["pyproject.toml", "requirements.txt", "setup.py", "manage.py"];
  return markers.filter((name) => fs.existsSync(path.join(root, name)));
}

function launchConfig(args) {
  const program = args?.program || args?.sourcePath || "";
  const cwd = args?.cwd || (program ? path.dirname(program) : process.cwd());
  return {
    type: "debugpy",
    request: args?.request || "launch",
    program,
    cwd,
    args: Array.isArray(args?.args) ? args.args : [],
    env: args?.env && typeof args.env === "object" ? args.env : {},
    stopOnEntry: args?.stopOnEntry !== false,
    justMyCode: args?.justMyCode !== false,
    console: "internalConsole",
  };
}

function adapterDescriptor(args) {
  // debugpy's adapter is started by the Rust core through this descriptor.
  // The core only sees a generic adapter command + DAP launch config.
  const python = resolvePython();
  return {
    adapter: "debugpy",
    transport: "stdio",
    command: python,
    args: ["-m", "debugpy.adapter"],
    env: {
      DEBUGPY_LOG_DIR: process.env.DEBUGPY_LOG_DIR || "",
    },
    launch: launchConfig(args),
  };
}

function handleRequest(request) {
  const { id, method, params } = request;
  switch (method) {
    case "initialize":
      initialized = true;
      respond(id, { protocolVersion: "1", capabilities: { debuggers: true, projectDetectors: true } });
      return;
    case "activated":
      activated = true;
      respond(id, { activated: true });
      return;
    case "deactivate":
      respond(id, { deactivated: true });
      setTimeout(() => process.exit(0), 10);
      return;
    case "project/detect": {
      const root = params?.root || "";
      const markers = detectPythonProjects(root);
      respond(id, { detected: markers.length > 0, markers, language: "python" });
      return;
    }
    case "debugger/resolve": {
      if (!activated) {
        respondError(id, -32001, "Plugin is not active");
        return;
      }
      respond(id, adapterDescriptor(params || {}));
      return;
    }
    case "debugger/capabilities":
      respond(id, {
        supportsLaunch: true,
        supportsAttach: true,
        supportsConfigurationDoneRequest: true,
        supportsConditionalBreakpoints: true,
        supportsEvaluation: true,
      });
      return;
    case "notifications/initialized":
    case "initialized":
      activated = true;
      respond(id, { ok: true });
      return;
    default:
      respondError(id, -32601, `Unknown method ${method}`);
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index = -1;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message.id !== undefined) {
      handleRequest(message);
    } else if (message.method === "activated" || message.method === "initialized") {
      activated = true;
    }
  }
});
process.stdin.on("end", () => process.exit(0));


