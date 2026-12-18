#!/usr/bin/env node
// LUMINA mock DAP adapter: deterministic stdio DAP for core + UI verification.
import fs from "node:fs";

const input = process.stdin;
let buffer = Buffer.alloc(0);
const breakpoints = new Map();
let seq = 1;
let initialized = false;
let launched = false;
let sourcePath = "";
let currentLine = 1;
let lineCount = 24;
let stopped = false;
let stopOnEntry = false;
let programArgs = [];
let pendingConfigurationDone = false;

function send(message) {
  const payload = JSON.stringify({ seq: seq++, ...message });
  const bytes = Buffer.byteLength(payload, "utf8");
  process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${payload}`);
}

function sendResponse(request, body = {}) {
  send({ type: "response", request_seq: request.seq, success: true, command: request.command, body });
}

function sendEvent(event, body = {}) {
  send({ type: "event", event, body });
}

function sourceInfo(path) {
  if (!path) return { name: "mock-program", path: null };
  const normalized = path.replace(/\\/g, "/");
  return { name: normalized.split("/").pop() || "mock-program", path };
}

function allBreakpoints() {
  const result = [];
  for (const [path, lines] of breakpoints.entries()) {
    for (const line of lines) result.push({ path, line });
  }
  return result.sort((a, b) => a.line - b.line);
}

function lineLimit(path) {
  if (!path || path.startsWith("demo://")) return 24;
  try {
    const text = fs.readFileSync(path, "utf8");
    return Math.max(1, text.split(/\r?\n/).length);
  } catch {
    return 24;
  }
}

function nextBreakpointAfter(line) {
  return allBreakpoints().find((bp) => bp.line > line) ?? null;
}

function sendStopped(reason, description = "") {
  stopped = true;
  sendEvent("stopped", {
    reason,
    description,
    threadId: 1,
    allThreadsStopped: true,
  });
}

function sendTerminated() {
  stopped = false;
  sendEvent("terminated", {});
  sendEvent("exited", { exitCode: 0 });
}

function refreshSource() {
  lineCount = lineLimit(sourcePath);
  if (currentLine < 1) currentLine = 1;
  if (currentLine > lineCount) currentLine = lineCount;
}

function continueToBreakpoint() {
  const next = nextBreakpointAfter(currentLine);
  if (next) {
    currentLine = Math.min(Math.max(1, next.line), lineCount);
    sendStopped("breakpoint", `Paused on breakpoint at line ${currentLine}`);
    return;
  }
  sendTerminated();
}

function stepTo(line) {
  if (line > lineCount) {
    sendTerminated();
    return;
  }
  currentLine = line;
  sendStopped("step", `Stepped to line ${currentLine}`);
}

function handleRequest(request) {
  switch (request.command) {
    case "initialize": {
      initialized = true;
      sendResponse(request, {
        supportsConfigurationDoneRequest: true,
        supportsFunctionBreakpoints: false,
        supportsConditionalBreakpoints: true,
        supportsHitConditionalBreakpoints: true,
        supportsEvaluateForHovers: true,
        supportsStepBack: false,
        supportsSetVariable: false,
        supportsTerminateRequest: true,
        supportsRestartRequest: false,
        supportsExceptionInfoRequest: true,
        exceptionBreakpointFilters: [],
      });
      sendEvent("initialized", {});
      return;
    }
    case "launch": {
      launched = true;
      sourcePath = request.arguments?.program || request.arguments?.sourcePath || "";
      if (sourcePath.startsWith("demo://")) lineCount = 24;
      stopOnEntry = Boolean(request.arguments?.stopOnEntry);
      programArgs = Array.isArray(request.arguments?.args) ? request.arguments.args : [];
      refreshSource();
      sendResponse(request);
      return;
    }
    case "attach": {
      launched = true;
      sourcePath = request.arguments?.program || request.arguments?.sourcePath || "";
      stopOnEntry = Boolean(request.arguments?.stopOnEntry);
      refreshSource();
      sendResponse(request);
      return;
    }
    case "setBreakpoints": {
      const path = request.arguments?.source?.path || sourcePath;
      const requested = Array.isArray(request.arguments?.breakpoints) ? request.arguments.breakpoints : [];
      const lines = requested.map((bp) => Number(bp.line)).filter((n) => Number.isFinite(n) && n > 0);
      breakpoints.set(path, lines);
      const verified = lines.map((line) => ({ verified: true, line }));
      sendResponse(request, { breakpoints: verified });
      return;
    }
    case "configurationDone": {
      sendResponse(request);
      pendingConfigurationDone = true;
      if (!launched) return;
      refreshSource();
      if (stopOnEntry) {
        currentLine = Math.min(1, lineCount);
        sendStopped("entry", "Mock debugger stopped on entry");
      } else {
        const first = allBreakpoints()[0];
        if (first) {
          currentLine = Math.min(first.line, lineCount);
          sendStopped("breakpoint", `Paused on breakpoint at line ${currentLine}`);
        } else {
          sendTerminated();
        }
      }
      return;
    }
    case "threads": {
      sendResponse(request, {
        threads: [{ id: 1, name: "Main Thread" }],
      });
      return;
    }
    case "stackTrace": {
      const frameId = 1000 + currentLine;
      sendResponse(request, {
        stackFrames: [{
          id: frameId,
          name: "mock.main",
          source: sourceInfo(sourcePath),
          line: currentLine,
          column: 1,
        }],
        totalFrames: 1,
      });
      return;
    }
    case "scopes": {
      sendResponse(request, {
        scopes: [{
          name: "Locals",
          variablesReference: 2000 + currentLine,
          expensive: false,
        }],
      });
      return;
    }
    case "variables": {
      const ref = Number(request.arguments?.variablesReference || 0);
      const line = ref >= 2000 ? ref - 2000 : currentLine;
      sendResponse(request, {
        variables: [
          { name: "line", value: String(line), type: "number", variablesReference: 0 },
          { name: "source", value: sourcePath || "mock-program", type: "string", variablesReference: 0 },
          { name: "args", value: JSON.stringify(programArgs), type: "array", variablesReference: 0 },
          { name: "session", value: JSON.stringify({ active: launched, stopped }), type: "object", variablesReference: 0 },
        ],
      });
      return;
    }
    case "continue": {
      sendResponse(request, { allThreadsContinued: true });
      stopped = false;
      continueToBreakpoint();
      return;
    }
    case "next":
    case "stepIn": {
      sendResponse(request);
      stopped = false;
      stepTo(currentLine + 1);
      return;
    }
    case "stepOut": {
      sendResponse(request);
      stopped = false;
      stepTo(Math.min(currentLine + 2, lineCount + 1));
      return;
    }
    case "pause": {
      sendResponse(request);
      if (!stopped) sendStopped("pause", "Paused by user");
      return;
    }
    case "evaluate": {
      const expr = String(request.arguments?.expression || "");
      const value = expr.includes("line") ? currentLine : `${expr} => mock-value`;
      sendResponse(request, {
        result: `${value}`,
        type: "string",
        variablesReference: 0,
      });
      return;
    }
    case "disconnect":
    case "terminate": {
      sendResponse(request);
      launched = false;
      sendTerminated();
      setTimeout(() => process.exit(0), 10);
      return;
    }
    default: {
      sendResponse(request);
    }
  }
}

function consume() {
  while (true) {
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd < 0) return;
    const header = buffer.slice(0, headerEnd).toString("utf8");
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    if (!match) {
      buffer = buffer.slice(headerEnd + 4);
      continue;
    }
    const length = Number(match[1]);
    const total = headerEnd + 4 + length;
    if (buffer.length < total) return;
    const body = buffer.slice(headerEnd + 4, total).toString("utf8");
    buffer = buffer.slice(total);
    try {
      const message = JSON.parse(body);
      if (message.type === "request") handleRequest(message);
    } catch (error) {
      sendEvent("output", { category: "stderr", output: `mock adapter parse error: ${error}\n` });
    }
  }
}

input.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  consume();
});
input.on("end", () => process.exit(0));

