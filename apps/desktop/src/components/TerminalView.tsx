import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";

interface TerminalViewProps {
  /** Base64 encoded raw PTY chunks in arrival order. */
  chunks?: string[] | null;
  fontSize?: number;
  fontFamily?: string;
  cursorBlink?: boolean;
  cursorStyle?: string;
  scrollback?: number;
  onInput?: (data: string) => void;
  onResize?: (cols: number, rows: number) => void;
  className?: string;
  readOnly?: boolean;
  autoFocus?: boolean;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

const TERMINAL_THEME = {
  background: "#111111",
  foreground: "#d6d6d6",
  cursor: "#f0a43a",
  cursorAccent: "#111111",
  selectionBackground: "rgba(240, 164, 58, 0.24)",
  black: "#111111",
  red: "#ef7777",
  green: "#56c994",
  yellow: "#e7b45a",
  blue: "#78a8f5",
  magenta: "#b6a0f0",
  cyan: "#76c8c3",
  white: "#d6d6d6",
  brightBlack: "#6d6d6d",
  brightRed: "#ef8f8f",
  brightGreen: "#72d6a8",
  brightYellow: "#efc878",
  brightBlue: "#91b9f8",
  brightMagenta: "#c7b4f5",
  brightCyan: "#8fd8d4",
  brightWhite: "#f1f1f1",
} as const;

function resolveTerminalTheme() {
  const styles = getComputedStyle(document.documentElement);
  const background = styles.getPropertyValue("--surface-0").trim() || TERMINAL_THEME.background;
  const foreground = styles.getPropertyValue("--text").trim() || TERMINAL_THEME.foreground;
  const accent = styles.getPropertyValue("--accent").trim() || TERMINAL_THEME.cursor;
  return {
    ...TERMINAL_THEME,
    background,
    foreground,
    cursor: accent,
    cursorAccent: background,
    selectionBackground: styles.getPropertyValue("--accent-soft").trim() || TERMINAL_THEME.selectionBackground,
    black: background,
  };
}

export function TerminalView({
  chunks = null,
  fontSize = 12,
  fontFamily = "Cascadia Mono",
  cursorBlink = true,
  cursorStyle = "bar",
  scrollback = 5000,
  onInput,
  onResize,
  className = "",
  readOnly = false,
  autoFocus = false,
}: TerminalViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const inputRef = useRef(onInput);
  const resizeRef = useRef(onResize);
  const writtenChunksRef = useRef(0);
  inputRef.current = onInput;
  resizeRef.current = onResize;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const terminal = new Terminal({
      convertEol: false,
      cursorBlink,
      cursorStyle: cursorStyle === "block" ? "block" : cursorStyle === "underline" ? "underline" : "bar",
      disableStdin: readOnly,
      fontFamily: `${fontFamily}, Cascadia Mono, Consolas, monospace`,
      fontSize,
      lineHeight: 1.2,
      scrollback,
      theme: resolveTerminalTheme(),
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    const links = new WebLinksAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(links);
    terminal.open(host);
    terminalRef.current = terminal;
    fitRef.current = fit;

    const inputDisposable = terminal.onData((value) => {
      if (!readOnly) inputRef.current?.(value);
    });
    const resizeDisposable = terminal.onResize(({ cols, rows }) => {
      resizeRef.current?.(cols, rows);
    });

    const fitNow = () => {
      try {
        fit.fit();
      } catch {
        // The panel may be hidden during a mode transition.
      }
    };
    requestAnimationFrame(fitNow);
    const observer = new ResizeObserver(() => {
      requestAnimationFrame(fitNow);
    });
    observer.observe(host);

    if (autoFocus) {
      requestAnimationFrame(() => terminal.focus());
    }

    return () => {
      observer.disconnect();
      inputDisposable.dispose();
      resizeDisposable.dispose();
      terminal.dispose();
      terminalRef.current = null;
      fitRef.current = null;
    };
    // The terminal instance is intentionally stable for the component lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const applyTheme = () => {
      terminal.options.theme = resolveTerminalTheme();
    };
    applyTheme();
    const observer = new MutationObserver(applyTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.fontSize = fontSize;
    terminal.options.fontFamily = `${fontFamily}, Cascadia Mono, Consolas, monospace`;
    terminal.options.cursorBlink = cursorBlink;
    terminal.options.cursorStyle = cursorStyle === "block" ? "block" : cursorStyle === "underline" ? "underline" : "bar";
    terminal.options.scrollback = scrollback;
    requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        // Ignore fit while hidden.
      }
    });
  }, [fontSize, fontFamily, cursorBlink, cursorStyle, scrollback]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const list = chunks ?? [];
    if (list.length < writtenChunksRef.current) {
      writtenChunksRef.current = 0;
      terminal.reset();
    }
    for (let index = writtenChunksRef.current; index < list.length; index += 1) {
      terminal.write(decodeBase64(list[index]));
    }
    writtenChunksRef.current = list.length;
  }, [chunks]);

  return <div ref={hostRef} className={`lumina-terminal-view ${className}`} />;
}
