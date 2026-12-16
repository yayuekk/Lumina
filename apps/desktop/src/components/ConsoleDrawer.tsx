import { useEffect, useRef, useState } from "react";

const DEFAULT_OUTPUT = `aurora-web  git:(feature/auth-flow)  pnpm test auth

✓ src/services/auth.test.ts (12 tests)  184ms
  ✓ accepts valid credentials               18ms
  ✓ rejects an invalid password              9ms
  ✓ refreshes an expired session            14ms

 Test Files  1 passed (1)     Tests  12 passed (12)     Duration  1.24s`;

interface ConsoleDrawerProps {
  output: string;
  running: boolean;
  onRun: (command: string) => void;
}

export function ConsoleDrawer({ output, running, onRun }: ConsoleDrawerProps) {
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
  }, [output, running]);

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
    <section className="console-drawer" aria-label="Console">
      <div className="console-head">
        <span className="console-label">CONSOLE</span>
        <span className={`console-status ${running ? "is-running" : ""}`}>
          {running ? "● running" : "● cargo · zsh"}
        </span>
      </div>
      <div className="console-divider" />
      <div
        className="console-output"
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        <pre>{output || DEFAULT_OUTPUT}</pre>
      </div>
      <div className="console-input-row">
        <span className="console-prompt">❯</span>
        <input
          value={command}
          onChange={(event) => {
            setCommand(event.target.value);
            historyPos.current = null;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              execute();
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              moveHistory(-1);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              moveHistory(1);
            }
          }}
          placeholder="输入命令，回车执行"
          spellCheck={false}
          autoComplete="off"
        />
      </div>
    </section>
  );
}
