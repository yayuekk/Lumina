import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type {
  DebugBreakpoint,
  DebugSessionSnapshot,
  PluginDebuggerContribution,
  TerminalSessionInfo,
} from "../core/types";
import { TerminalView } from "./TerminalView";
import { PauseIcon, PlayIcon, StepInIcon, StepOutIcon, StepOverIcon, StopIcon } from "./Icons";

const DEFAULT_OUTPUT = `aurora-web  git:(feature/auth-flow)  pnpm test auth

✓ src/services/auth.test.ts (12 tests)  184ms
  ✓ accepts valid credentials               18ms
  ✓ rejects an invalid password              9ms
  ✓ refreshes an expired session            14ms

 Test Files  1 passed (1)     Tests 12 passed (12)     Duration  1.24s`;

export type DockTab = "console" | "debug";

const DEBUG_PANEL_MIN_WIDTH = 76;
const DEBUG_SPLITTER_WIDTH = 8;
const DEBUG_WEIGHT_TOTAL = 1.05 + 1 + 1 + 1.35;

function DebugSplitter({
  index,
  active,
  onStart,
}: {
  index: number;
  active: boolean;
  onStart: (index: number, event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      className={`debug-splitter ${active ? "is-active" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize debug panel ${index + 1}`}
      title="Drag to resize debug panel"
      onPointerDown={(event) => onStart(index, event)}
    >
      <span />
    </div>
  );
}

function debuggerForPath(
  debuggers: PluginDebuggerContribution[],
  sourcePath: string | null,
): PluginDebuggerContribution | undefined {
  if (!sourcePath) return undefined;
  const lower = sourcePath.toLowerCase();
  return debuggers.find((entry) =>
    entry.extensions.some((extension) => {
      const normalized = extension.startsWith(".")
        ? extension.toLowerCase()
        : `.${extension.toLowerCase()}`;
      return lower.endsWith(normalized);
    }),
  );
}

export interface BottomDockProps {
  output: string;
  terminalSessions: TerminalSessionInfo[];
  activeTerminalId: string | null;
  terminalData: Record<string, string[]>;
  onTerminalInput: (data: string) => void;
  onTerminalResize: (cols: number, rows: number) => void;
  onSelectTerminal: (sessionId: string) => void;
  onNewTerminal: () => void;
  onKillTerminal: (sessionId: string) => void;
  running: boolean;
  onRun: (command: string) => void;
  debugSession: DebugSessionSnapshot;
  activeDebugPath: string | null;
  onDebugStart: () => void;
  onDebugContinue: () => void;
  onDebugPause: () => void;
  onDebugStepOver: () => void;
  onDebugStepIn: () => void;
  onDebugStepOut: () => void;
  onDebugStop: () => void;
  onDebugSelectFrame: (frameId: bigint) => void;
  onDebugRemoveBreakpoint: (breakpointId: string) => void;
  onDebugEvaluate: (expression: string) => Promise<string>;
  onOpenSource: (path: string, line: number) => void;
  debuggers?: PluginDebuggerContribution[];
  terminalFontFamily?: string;
  terminalFontSize?: number;
  terminalCursorBlink?: boolean;
  terminalCursorStyle?: string;
  terminalScrollback?: number;
  tab?: DockTab;
  onTabChange?: (tab: DockTab) => void;
}

function DebugPane({
  debugSession: session,
  activeDebugPath,
  onDebugStart,
  onDebugContinue,
  onDebugPause,
  onDebugStepOver,
  onDebugStepIn,
  onDebugStepOut,
  onDebugStop,
  onDebugSelectFrame,
  onDebugRemoveBreakpoint,
  onDebugEvaluate,
  onOpenSource,
  debuggers = [],
}: Pick<
  BottomDockProps,
  | "debugSession"
  | "activeDebugPath"
  | "onDebugStart"
  | "onDebugContinue"
  | "onDebugPause"
  | "onDebugStepOver"
  | "onDebugStepIn"
  | "onDebugStepOut"
  | "onDebugStop"
  | "onDebugSelectFrame"
  | "onDebugRemoveBreakpoint"
  | "onDebugEvaluate"
  | "onOpenSource"
  | "debuggers"
>) {
  const [expression, setExpression] = useState("");
  const [evalResults, setEvalResults] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [panelWeights, setPanelWeights] = useState([1.05, 1, 1, 1.35]);
  const [resizingPanel, setResizingPanel] = useState<number | null>(null);
  const active = ["launching", "configuring", "running", "stopped"].includes(session.status);
  const stopped = session.status === "stopped";
  const activeFrame =
    session.stackFrames.find((frame) => frame.id === session.activeFrameId) ?? session.stackFrames[0];
  const visibleBreakpoints = activeDebugPath
    ? session.breakpoints.filter((bp) => bp.sourcePath === activeDebugPath)
    : session.breakpoints;
  const matchedDebugger = debuggerForPath(debuggers, activeDebugPath);

  const runAction = async (fn: () => void | Promise<unknown>) => {
    if (busy) return;
    if (fn === onDebugStart) {
      window.setTimeout(() => inputRef.current?.focus(), 160);
    }
    setBusy(true);
    try {
      await fn();
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    } catch (error) {
      setEvalResults((prev) => [`action error: ${String(error)}`, ...prev].slice(0, 20));
    } finally {
      setBusy(false);
    }
  };

  const submitExpression = async () => {
    const query = expression.trim();
    if (!query || busy) return;
    setBusy(true);
    try {
      const result = await onDebugEvaluate(query);
      setEvalResults((prev) => [`${query} = ${result}`, ...prev].slice(0, 20));
      setExpression("");
    } catch (error) {
      setEvalResults((prev) => [`${query} = <error: ${String(error)}>`, ...prev].slice(0, 20));
    } finally {
      setBusy(false);
    }
  };

  const startPanelResize = (
    index: number,
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const body = bodyRef.current;
    if (!body) return;
    const totalWidth = Math.max(
      1,
      body.getBoundingClientRect().width - DEBUG_SPLITTER_WIDTH * 3,
    );
    const startX = event.clientX;
    const startWeights = [...panelWeights];
    const weightsPerPixel = DEBUG_WEIGHT_TOTAL / totalWidth;
    const minWeight = DEBUG_PANEL_MIN_WIDTH * weightsPerPixel;
    setResizingPanel(index);
    document.body.classList.add("lumina-resizing");

    const onMove = (moveEvent: PointerEvent) => {
      const delta = (moveEvent.clientX - startX) * weightsPerPixel;
      let left = startWeights[index] + delta;
      let right = startWeights[index + 1] - delta;
      if (left < minWeight) {
        right += minWeight - left;
        left = minWeight;
      }
      if (right < minWeight) {
        left += minWeight - right;
        right = minWeight;
      }
      const next = [...startWeights];
      next[index] = left;
      next[index + 1] = right;
      setPanelWeights(next);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("lumina-resizing");
      setResizingPanel(null);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { once: true });
    window.addEventListener("pointercancel", onUp, { once: true });
  };

  return (
    <div className="debug-pane" data-debug-status={session.status}>
      <div className="debug-toolbar">
        {!active ? (
          <button type="button" className="debug-action is-primary" onClick={() => void runAction(onDebugStart)} disabled={busy}>
            <PlayIcon size={11} /> Start
          </button>
        ) : (
          <>
            <button
              type="button"
              className="debug-action"
              onClick={() => void runAction(onDebugContinue)}
              disabled={busy || session.status === "running"}
              title="Continue (F5)"
            >
              <PlayIcon size={11} />
            </button>
            <button
              type="button"
              className="debug-action"
              onClick={() => void runAction(onDebugPause)}
              disabled={busy || session.status !== "running"}
              title="Pause (F6)"
            >
              <PauseIcon size={11} />
            </button>
            <button
              type="button"
              className="debug-action"
              onClick={() => void runAction(onDebugStepOver)}
              disabled={busy || !stopped}
              title="Step Over (F10)"
            >
              <StepOverIcon size={11} />
            </button>
            <button
              type="button"
              className="debug-action"
              onClick={() => void runAction(onDebugStepIn)}
              disabled={busy || !stopped}
              title="Step In (F11)"
            >
              <StepInIcon size={11} />
            </button>
            <button
              type="button"
              className="debug-action"
              onClick={() => void runAction(onDebugStepOut)}
              disabled={busy || !stopped}
              title="Step Out (Shift+F11)"
            >
              <StepOutIcon size={11} />
            </button>
            <button
              type="button"
              className="debug-action is-danger"
              onClick={() => void runAction(onDebugStop)}
              disabled={busy}
              title="Stop (Shift+F5)"
            >
              <StopIcon size={10} />
            </button>
          </>
        )}
        <span className="debug-config-name">
          {session.configuration?.name ?? matchedDebugger?.name ?? "Mock DAP"}
        </span>
        <span className={`debug-status status-${session.status}`}>● {session.status}</span>
      </div>

      <div
        ref={bodyRef}
        className="debug-body"
        style={{
          ["--debug-stack-weight" as string]: String(panelWeights[0]),
          ["--debug-vars-weight" as string]: String(panelWeights[1]),
          ["--debug-breakpoints-weight" as string]: String(panelWeights[2]),
          ["--debug-console-weight" as string]: String(panelWeights[3]),
        }}
      >
        <div className="debug-col debug-col-stack">
          <div className="debug-col-head">
            <span>CALL STACK</span>
            {session.threads[0] && <em>{session.threads[0].name}</em>}
          </div>
          <div className="debug-scroll">
            {session.stackFrames.length === 0 ? (
              <div className="debug-empty">No stack frames</div>
            ) : (
              session.stackFrames.map((frame) => (
                <button
                  type="button"
                  key={frame.id.toString()}
                  className={`debug-row ${frame.id === session.activeFrameId ? "is-active" : ""}`}
                  onClick={() => onDebugSelectFrame(frame.id)}
                >
                  <span className="debug-row-name">{frame.name}</span>
                  <span className="debug-row-meta">
                    {frame.source?.name ?? "unknown"}:{frame.line}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <DebugSplitter
          index={0}
          active={resizingPanel === 0}
          onStart={startPanelResize}
        />

        <div className="debug-col debug-col-vars">
          <div className="debug-col-head">
            <span>VARIABLES</span>
            {activeFrame && <em>{activeFrame.name}</em>}
          </div>
          <div className="debug-scroll">
            {session.variables.length === 0 ? (
              <div className="debug-empty">No variables</div>
            ) : (
              session.variables.map((variable) => (
                <div className="debug-var-row" key={variable.name}>
                  <span className="debug-var-name">{variable.name}</span>
                  <span className="debug-var-value" title={variable.value}>
                    {variable.value}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <DebugSplitter
          index={1}
          active={resizingPanel === 1}
          onStart={startPanelResize}
        />

        <div className="debug-col debug-col-breakpoints">
          <div className="debug-col-head">
            <span>BREAKPOINTS</span>
            <em>{visibleBreakpoints.length}</em>
          </div>
          <div className="debug-scroll">
            {visibleBreakpoints.length === 0 ? (
              <div className="debug-empty">Click the editor gutter to add a breakpoint</div>
            ) : (
              visibleBreakpoints.map((bp: DebugBreakpoint) => (
                <div className="debug-bp-row" key={bp.id}>
                  <button
                    type="button"
                    className="debug-bp-link"
                    onClick={() => onOpenSource(bp.sourcePath, bp.line)}
                    title={`${bp.sourcePath}:${bp.line}`}
                  >
                    <span className={`debug-bp-dot ${bp.verified ? "is-verified" : ""}`} />
                    <span>
                      {bp.sourcePath.split(/[\\/]/).pop()}:{bp.line}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="debug-bp-remove"
                    onClick={() => onDebugRemoveBreakpoint(bp.id)}
                    title="Remove breakpoint"
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <DebugSplitter
          index={2}
          active={resizingPanel === 2}
          onStart={startPanelResize}
        />

        <div className="debug-col debug-col-console">
          <div className="debug-col-head">
            <span>DEBUG CONSOLE</span>
            {session.error && <em className="debug-error">{session.error}</em>}
          </div>
          <div className="debug-console-output">
            {session.output.map((entry, index) => (
              <pre
                key={`${index}-${entry.text.slice(0, 8)}`}
                className={`debug-output debug-output-${entry.category}`}
              >
                {entry.text}
              </pre>
            ))}
            {evalResults.map((line) => (
              <pre key={line} className="debug-output debug-output-eval">
                {line}
              </pre>
            ))}
            {session.output.length === 0 && evalResults.length === 0 && (
              <div className="debug-empty">
                Launch a debug session to inspect output and evaluate expressions.
              </div>
            )}
          </div>
          <div className="debug-input-row">
            <span className="console-prompt">❯</span>
            <input
              ref={inputRef}
              value={expression}
              onChange={(event) => setExpression(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submitExpression();
                }
              }}
              placeholder={stopped ? "Evaluate expression…" : "Pause to evaluate"}
              disabled={!stopped}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export function BottomDock(props: BottomDockProps) {
  const [internalTab, setInternalTab] = useState<DockTab>("console");
  const {
    output,
    running,
    onRun,
    terminalSessions,
    activeTerminalId,
    terminalData,
    onTerminalInput,
    onTerminalResize,
    onSelectTerminal,
    onNewTerminal,
    onKillTerminal,
    debugSession,
    activeDebugPath,
    onDebugStart,
    onDebugContinue,
    onDebugPause,
    onDebugStepOver,
    onDebugStepIn,
    onDebugStepOut,
    onDebugStop,
    onDebugSelectFrame,
    onDebugRemoveBreakpoint,
    onDebugEvaluate,
    onOpenSource,
    debuggers,
    terminalFontFamily,
    terminalFontSize,
    terminalCursorBlink,
    terminalCursorStyle,
    terminalScrollback,
    tab: controlledTab,
    onTabChange,
  } = props;

  const tab = controlledTab ?? internalTab;
  const setTab = (next: DockTab) => {
    if (onTabChange) onTabChange(next);
    else setInternalTab(next);
  };

  const [command, setCommand] = useState("");
  const historyRef = useRef<string[]>([]);
  const historyPos = useRef<number | null>(null);
  const draftRef = useRef("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [output, running, tab]);

  const execute = () => {
    const cmd = command.trim();
    if (!cmd || running) return;
    historyRef.current = [...historyRef.current, cmd];
    historyPos.current = null;
    draftRef.current = "";
    setCommand("");
    onRun(cmd);
  };

  const moveHistory = (direction: -1 | 1) => {
    const history = historyRef.current;
    if (history.length === 0) return;
    if (historyPos.current === null) {
      draftRef.current = command;
      historyPos.current = history.length;
    }
    let next = historyPos.current + direction;
    if (next < 0) next = 0;
    if (next >= history.length) {
      historyPos.current = null;
      setCommand(draftRef.current);
      return;
    }
    historyPos.current = next;
    setCommand(history[next]);
  };

  return (
    <section className="console-drawer bottom-dock" aria-label="Bottom dock">
      <div className="dock-tabs" role="tablist" aria-label="Bottom dock tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "console"}
          className={`dock-tab ${tab === "console" ? "is-active" : ""}`}
          onClick={() => setTab("console")}
        >
          CONSOLE
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "debug"}
          className={`dock-tab ${tab === "debug" ? "is-active" : ""}`}
          onClick={() => setTab("debug")}
        >
          DEBUG
          {debugSession.status === "stopped" && <i className="dock-dot is-accent" />}
          {debugSession.status === "running" && <i className="dock-dot is-mint" />}
        </button>
        <span className="dock-spacer" />
        {tab === "console" ? (
          <span className={`console-status ${running ? "is-running" : ""}`}>
            {running ? "● running" : "● cargo · zsh"}
          </span>
        ) : (
          <span className={`debug-status status-${debugSession.status}`}>● {debugSession.status}</span>
        )}
      </div>
      <div className="console-divider" />

      {tab === "console" ? (
        <div className="dock-terminal-wrap">
          <div className="console-output" aria-hidden="true" style={{ display: "none" }} />
          <div className="dock-terminal-bar">
            <div className="dock-terminal-tabs">
              {terminalSessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  className={`dock-terminal-tab ${session.id === activeTerminalId ? "is-active" : ""}`}
                  onClick={() => onSelectTerminal(session.id)}
                  title={session.cwd ?? session.title}
                >
                  <i className={`terminals-dot ${session.running ? "is-live" : ""}`} />
                  <span>{session.title}</span>
                  <em>{session.owner === "agent" ? "Agent" : "You"}</em>
                  <b
                    role="button"
                    tabIndex={0}
                    aria-label="Kill terminal"
                    onClick={(event) => {
                      event.stopPropagation();
                      onKillTerminal(session.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        event.stopPropagation();
                        onKillTerminal(session.id);
                      }
                    }}
                  >
                    ×
                  </b>
                </button>
              ))}
              <button type="button" className="dock-terminal-new" onClick={onNewTerminal} title="New terminal">
                +
              </button>
            </div>
            <span className={`console-status ${running ? "is-running" : ""}`}>
              {running ? "● running" : "● live PTY"}
            </span>
          </div>
          {activeTerminalId ? (
            <TerminalView
              key={activeTerminalId}
              chunks={terminalData[activeTerminalId] ?? null}
              fontFamily={terminalFontFamily ?? "Cascadia Mono"}
              fontSize={terminalFontSize ?? 11}
              cursorBlink={terminalCursorBlink ?? true}
              cursorStyle={terminalCursorStyle ?? "bar"}
              scrollback={terminalScrollback ?? 5000}
              className="dock-terminal-view"
              onInput={onTerminalInput}
              onResize={onTerminalResize}
              autoFocus
            />
          ) : (
            <div className="dock-terminal-empty">
              <span>No terminal session</span>
              <button type="button" className="pill-button is-primary" onClick={onNewTerminal}>
                New terminal
              </button>
            </div>
          )}
        </div>
      ) : (
        <DebugPane
          debuggers={debuggers}
          debugSession={debugSession}
          activeDebugPath={activeDebugPath}
          onDebugStart={onDebugStart}
          onDebugContinue={onDebugContinue}
          onDebugPause={onDebugPause}
          onDebugStepOver={onDebugStepOver}
          onDebugStepIn={onDebugStepIn}
          onDebugStepOut={onDebugStepOut}
          onDebugStop={onDebugStop}
          onDebugSelectFrame={onDebugSelectFrame}
          onDebugRemoveBreakpoint={onDebugRemoveBreakpoint}
          onDebugEvaluate={onDebugEvaluate}
          onOpenSource={onOpenSource}
        />
      )}
    </section>
  );
}





