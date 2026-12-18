import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { Compartment, EditorSelection, EditorState, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  GutterMarker,
  crosshairCursor,
  gutter,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from "@codemirror/search";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import {
  HighlightStyle,
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { rust } from "@codemirror/lang-rust";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { tags as t } from "@lezer/highlight";
import { RangeSet } from "@codemirror/state";
import type { DebugBreakpoint, TextChange } from "../core/types";

export interface CodeEditorHandle {
  focus: () => void;
  getContent: () => string;
  getCursor: () => { line: number; col: number };
  requestMeasure: () => void;
  revealLine: (line: number, lineOffset?: number) => void;
  trimTrailingWhitespace: () => void;
  openSearch: () => void;
}

interface CodeEditorProps {
  content: string;
  language: string;
  lineOffset: number;
  cursorLine: number;
  cursorCol: number;
  debugSourcePath: string | null;
  debugBreakpoints: DebugBreakpoint[];
  debugExecutionLine: number | null;
  isDemoGuard: boolean;
  fontFamily: string;
  lineHeight: number;
  tabSize: number;
  renderWhitespace: boolean;
  minimap: boolean;
  wordWrap: boolean;
  ligatures: boolean;
  fontSmoothing: boolean;
  onToggleBreakpoint: (line: number) => void;
  fontSize: number;
  onEditorFontSizeReset?: () => void;
  onChanges: (changes: TextChange[], content: string) => void;
  onCursor: (line: number, col: number, content: string) => void;
  onBlur?: () => void;
}


const debugBreakpointCompartment = new Compartment();
const debugLineCompartment = new Compartment();
const debugDecorationsRef = {
  breakpoints: [] as DebugBreakpoint[],
  executionLine: null as number | null,
  lineOffset: 0,
  toggle: (_line: number) => {},
};
const executionLineMarker = new (class extends GutterMarker {
  elementClass = "cm-debug-execution-marker";
})();

function makeDebugGutter() {
  return gutter({
    class: "cm-debug-gutter",
    markers: (view) => {
      const markers = [];
      for (const bp of debugDecorationsRef.breakpoints) {
        const localLine = bp.line - debugDecorationsRef.lineOffset;
        if (localLine < 1 || localLine > view.state.doc.lines) continue;
        markers.push(breakpointMarker.range(view.state.doc.line(localLine).from));
      }
      return markers.length > 0 ? RangeSet.of(markers, true) : RangeSet.empty;
    },
    lineMarker: (view, line) => {
      const execution = debugDecorationsRef.executionLine;
      if (execution === null) return null;
      const localLine = execution - debugDecorationsRef.lineOffset;
      if (localLine < 1 || localLine > view.state.doc.lines) return null;
      return view.state.doc.lineAt(line.from).number === localLine ? executionLineMarker : null;
    },
    domEventHandlers: {
      mousedown: (view, line) => {
        const lineNo = view.state.doc.lineAt(line.from).number;
        debugDecorationsRef.toggle(lineNo + debugDecorationsRef.lineOffset);
        return true;
      },
    },
    initialSpacer: () => breakpointMarker,
  });
}

const breakpointMarker = new (class extends GutterMarker {
  toDOM() {
    const dot = document.createElement("span");
    dot.className = "cm-debug-breakpoint";
    return dot;
  }
})();

function buildDebugLineDecorations(view: EditorView): DecorationSet {
  const execution = debugDecorationsRef.executionLine;
  if (execution === null) return Decoration.none;
  const localLine = execution - debugDecorationsRef.lineOffset;
  if (localLine < 1 || localLine > view.state.doc.lines) return Decoration.none;
  const line = view.state.doc.line(localLine);
  return Decoration.set([Decoration.line({ class: "cm-debug-execution-line" }).range(line.from)]);
}
const luminaHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword], color: "#b7a1f2" },
  { tag: [t.typeName, t.className, t.namespace], color: "#73c5d5" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#77a9f7" },
  { tag: [t.definition(t.variableName), t.variableName, t.propertyName], color: "#c7c7c7" },
  { tag: [t.string, t.special(t.string)], color: "#a7d78f" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "#d9a46f" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#5f5f5f", fontStyle: "italic" },
  { tag: [t.macroName, t.special(t.variableName)], color: "#e0a5d8" },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: "#b4b4b4" },
  { tag: [t.regexp, t.escape], color: "#a7d78f" },
  { tag: [t.tagName], color: "#77a9f7" },
  { tag: [t.attributeName], color: "#73c5d5" },
  { tag: [t.heading], color: "var(--accent-light)", fontWeight: "600" },
  { tag: [t.strong], color: "#e6e6e6", fontWeight: "600" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.link, t.url], color: "#78a8f5", textDecoration: "underline" },
  { tag: [t.meta], color: "#838383" },
]);

const editorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      backgroundColor: "transparent",
      color: "var(--text)",
      fontSize: "var(--editor-font-size, 13px)",
    },
    ".cm-scroller": {
      fontFamily: "var(--editor-font-family, var(--font-mono))",
      lineHeight: "var(--editor-line-height, 1.62)",
      fontVariantLigatures: "var(--editor-font-ligatures, normal)",
      overflow: "auto",
      padding: "0",
    },
    ".cm-content": {
      caretColor: "var(--accent-light)",
      padding: "10px 0 24px",
      minHeight: "100%",
    },
    ".cm-line": {
      padding: "0 14px 0 8px",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      color: "var(--text-faint)",
      border: "none",
      paddingLeft: "2px",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      minWidth: "37px",
      padding: "0 10px 0 8px",
      fontVariantNumeric: "tabular-nums",
    },
    ".cm-foldGutter .cm-gutterElement": {
      padding: "0 2px",
      color: "var(--text-faint)",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--accent-light)",
      borderLeftWidth: "1.5px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "var(--selection)",
    },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in srgb, var(--accent) 4%, transparent)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "color-mix(in srgb, var(--accent) 6%, transparent)",
      color: "var(--text-secondary)",
      boxShadow: "inset 2px 0 0 var(--accent)",
    },
    ".cm-guard-line": {
      backgroundColor: "color-mix(in srgb, var(--accent) 5%, transparent)",
    },
    ".cm-matchingBracket": {
      backgroundColor: "var(--accent-soft)",
      outline: "1px solid var(--accent-border)",
    },
    ".cm-tooltip": {
      backgroundColor: "var(--bg-card)",
      border: "1px solid var(--border)",
      color: "var(--text)",
      borderRadius: "8px",
      boxShadow: "0 12px 28px rgba(0, 0, 0, 0.35)",
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "var(--bg-selected)",
      color: "var(--text)",
    },
    ".cm-panels": {
      backgroundColor: "var(--bg-panel-soft)",
      color: "var(--text)",
      borderColor: "var(--border)",
    },
    ".cm-searchMatch": {
      backgroundColor: "color-mix(in srgb, var(--accent) 26%, transparent)",
      outline: "1px solid var(--accent-border)",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "color-mix(in srgb, var(--accent) 42%, transparent)",
    },
  },
  { dark: true },
);

class GuardWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const chip = document.createElement("span");
    chip.className = "cm-guard-chip";
    const dot = document.createElement("i");
    dot.className = "cm-guard-dot";
    const text = document.createElement("span");
    text.textContent = "Lumina · session expiry guard";
    chip.append(dot, text);
    return chip;
  }

  ignoreEvent() {
    return true;
  }
}

const guardWidget = new GuardWidget();

function buildGuardDecorations(view: EditorView, enabled: boolean): DecorationSet {
  if (!enabled) return Decoration.none;
  const doc = view.state.doc;
  for (let lineNo = 1; lineNo <= doc.lines; lineNo += 1) {
    const line = doc.line(lineNo);
    if (line.text.includes("const session = await createSession")) {
      return Decoration.set(
        [
          Decoration.line({ class: "cm-guard-line" }).range(line.from),
          Decoration.widget({ widget: guardWidget, side: 1 }).range(line.to),
        ],
        true,
      );
    }
  }
  return Decoration.none;
}

function languageExtension(language: string) {
  switch (language) {
    case "typescript":
      return javascript({ typescript: true, jsx: false });
    case "tsx":
      return javascript({ typescript: true, jsx: true });
    case "javascript":
      return javascript({ jsx: true });
    case "rust":
      return rust();
    case "json":
      return json();
    case "markdown":
      return markdown();
    default:
      return [];
  }
}

function buildMinimapRows(text: string): Array<{ indent: number; width: number }> {
  return text
    .split(/\r?\n/)
    .slice(0, 260)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return { indent: 0, width: 0 };
      const leading = line.length - line.trimStart().length;
      return {
        indent: Math.min(42, Math.round((leading / Math.max(24, line.length)) * 42)),
        width: Math.min(100, Math.max(10, Math.round((trimmed.length / 68) * 100))),
      };
    });
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  {
    content,
    language,
    lineOffset,
    cursorLine,
    cursorCol,
    debugSourcePath,
    debugBreakpoints,
    debugExecutionLine,
    isDemoGuard,
    onToggleBreakpoint,
    fontSize,
    onEditorFontSizeReset,
    fontFamily,
    lineHeight,
    tabSize,
    renderWhitespace: _renderWhitespace,
    minimap,
    wordWrap,
    ligatures,
    fontSmoothing,
    onChanges,
    onCursor,
    onBlur,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartment = useRef(new Compartment());
  const wrapCompartment = useRef(new Compartment());
  const ligatureCompartment = useRef(new Compartment());
  const indentCompartment = useRef(new Compartment());
  const debugBreakpointCompartmentRef = useRef(new Compartment());
  const debugLineCompartmentRef = useRef(new Compartment());
  const callbacksRef = useRef({ onChanges, onCursor, onBlur });
  callbacksRef.current = { onChanges, onCursor, onBlur };
  const minimapRef = useRef(minimap);
  minimapRef.current = minimap;
  const [minimapRows, setMinimapRows] = useState<Array<{ indent: number; width: number }>>(() =>
    buildMinimapRows(content),
  );
  const guardRef = useRef(isDemoGuard);
  guardRef.current = isDemoGuard;
  debugDecorationsRef.breakpoints = debugSourcePath
    ? debugBreakpoints.filter((bp) => bp.sourcePath === debugSourcePath)
    : [];
  debugDecorationsRef.executionLine = debugExecutionLine;
  debugDecorationsRef.lineOffset = lineOffset;
  debugDecorationsRef.toggle = onToggleBreakpoint;

  useImperativeHandle(ref, () => ({
    focus: () => viewRef.current?.focus(),
    getContent: () => viewRef.current?.state.doc.toString() ?? content,
    getCursor: () => {
      const view = viewRef.current;
      if (!view) return { line: 1, col: 1 };
      const head = view.state.selection.main.head;
      const line = view.state.doc.lineAt(head);
      return { line: line.number - 1, col: head - line.from };
    },
    requestMeasure: () => viewRef.current?.requestMeasure(),
    revealLine: (line: number, offset = 0) => {
      const view = viewRef.current;
      if (!view) return;
      const local = Math.min(Math.max(1, line - offset), view.state.doc.lines);
      const target = view.state.doc.line(local);
      view.dispatch({
        selection: EditorSelection.cursor(target.from),
        effects: EditorView.scrollIntoView(target.from, { y: "center" }),
      });
      view.focus();
    },
    trimTrailingWhitespace: () => {
      const view = viewRef.current;
      if (!view) return;
      const changes: Array<{ from: number; to: number; insert: string }> = [];
      for (let lineNo = 1; lineNo <= view.state.doc.lines; lineNo += 1) {
        const line = view.state.doc.line(lineNo);
        const match = /[ \t]+$/.exec(line.text);
        if (match) changes.push({ from: line.to - match[0].length, to: line.to, insert: "" });
      }
      if (changes.length > 0) view.dispatch({ changes, userEvent: "input.trim" });
    },
    openSearch: () => {
      const view = viewRef.current;
      if (!view) return;
      view.focus();
      openSearchPanel(view);
    },
  }));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const doc = EditorState.create({
      doc: content,
      extensions: [
        lineNumbers({
          formatNumber: (lineNo) => String(lineNo + lineOffset),
        }),
        debugBreakpointCompartmentRef.current.of(makeDebugGutter()),
        debugLineCompartmentRef.current.of(
          EditorView.decorations.of((view) => buildDebugLineDecorations(view)),
        ),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        indentCompartment.current.of(indentUnit.of(" ".repeat(Math.max(1, tabSize)))),
        syntaxHighlighting(luminaHighlightStyle),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        foldGutter({ openText: "▾", closedText: "▸" }),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
        ]),
        languageCompartment.current.of(languageExtension(language)),
        wrapCompartment.current.of(wordWrap ? EditorView.lineWrapping : []),
        ligatureCompartment.current.of(EditorView.theme({ ".cm-scroller": { fontVariantLigatures: ligatures ? "normal" : "none" } })),
        ViewPlugin.fromClass(
          class {
            decorations: DecorationSet;

            constructor(view: EditorView) {
              this.decorations = buildGuardDecorations(view, guardRef.current);
            }

            update(update: ViewUpdate) {
              if (update.docChanged || update.viewportChanged) {
                this.decorations = buildGuardDecorations(update.view, guardRef.current);
              }
            }
          },
          { decorations: (plugin) => plugin.decorations },
        ),
        editorTheme,
        EditorView.domEventHandlers({
          blur: () => {
            callbacksRef.current.onBlur?.();
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            setMinimapRows(buildMinimapRows(update.state.doc.toString()));
            const changes: TextChange[] = [];
            update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
              changes.push({ from: fromA, to: toA, insert: inserted.toString() });
            });
            if (changes.length > 0) {
              callbacksRef.current.onChanges(changes, update.state.doc.toString());
            }
          }
          if (update.docChanged || update.selectionSet) {
            const head = update.state.selection.main.head;
            const line = update.state.doc.lineAt(head);
            callbacksRef.current.onCursor(
              line.number - 1,
              head - line.from,
              update.state.doc.toString(),
            );
          }
        }),
      ],
    });

    const initialLineNo = Math.min(cursorLine + 1, doc.doc.lines);
    const initialLine = doc.doc.line(initialLineNo);
    const initialPos = Math.min(initialLine.from + cursorCol, initialLine.to);
    const state = doc.update({
      selection: EditorSelection.cursor(initialPos),
    }).state;

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    callbacksRef.current.onCursor(line.number - 1, initialPos - initialLine.from, view.state.doc.toString());
    view.requestMeasure();

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The component is keyed by document identity, so the initial document is created once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: languageCompartment.current.reconfigure(languageExtension(language)),
    });
  }, [language]);
  useEffect(() => {
    if (!minimap) return;
    const current = viewRef.current?.state.doc.toString() ?? content;
    setMinimapRows(buildMinimapRows(current));
  }, [minimap, content]);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        wrapCompartment.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
        ligatureCompartment.current.reconfigure(
          EditorView.theme({
            ".cm-scroller": { fontVariantLigatures: ligatures ? "normal" : "none" },
          }),
        ),
      ],
    });
  }, [wordWrap, ligatures]);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: indentCompartment.current.reconfigure(indentUnit.of(" ".repeat(Math.max(1, tabSize)))),
    });
  }, [tabSize]);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        debugBreakpointCompartmentRef.current.reconfigure(makeDebugGutter()),
        debugLineCompartmentRef.current.reconfigure(
          EditorView.decorations.of((current) => buildDebugLineDecorations(current)),
        ),
      ],
    });
  }, [debugSourcePath, debugBreakpoints, debugExecutionLine, lineOffset]);

  return (
    <div className={`code-editor-shell ${minimap ? "has-minimap" : ""} ${fontSmoothing ? "font-smoothing-on" : "font-smoothing-off"}`}>
      <div
        ref={hostRef}
        className={`code-editor-host ${minimap ? "has-minimap" : ""}`}
        style={{
          ["--editor-font-size" as string]: `${fontSize}px`,
          ["--editor-font-family" as string]: fontFamily,
          ["--editor-line-height" as string]: String(lineHeight > 10 ? lineHeight / 100 : Math.max(1, lineHeight)),
        } as CSSProperties}
      />
      {minimap && (
        <div className="cm-minimap" aria-hidden="true">
          <div className="cm-minimap-visible" />
          {minimapRows.map((row, index) => (
            <span
              key={index}
              className={row.width === 0 ? "is-empty" : ""}
              style={{ marginLeft: `${row.indent}%`, width: `${row.width}%` }}
            />
          ))}
        </div>
      )}
    </div>
  );
});
