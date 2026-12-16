import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  crosshairCursor,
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
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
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
import type { TextChange } from "../core/types";

export interface CodeEditorHandle {
  focus: () => void;
  getContent: () => string;
  getCursor: () => { line: number; col: number };
  requestMeasure: () => void;
}

interface CodeEditorProps {
  content: string;
  language: string;
  lineOffset: number;
  cursorLine: number;
  cursorCol: number;
  isDemoGuard: boolean;
  fontSize: number;
  onChanges: (changes: TextChange[], content: string) => void;
  onCursor: (line: number, col: number, content: string) => void;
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
  { tag: [t.heading], color: "#f4be77", fontWeight: "600" },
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
      color: "#c7c7c7",
      fontSize: "var(--editor-font-size, 13px)",
    },
    ".cm-scroller": {
      fontFamily: "var(--font-mono)",
      lineHeight: "1.62",
      overflow: "auto",
      padding: "0",
    },
    ".cm-content": {
      caretColor: "#f4be77",
      padding: "10px 0 24px",
      minHeight: "100%",
    },
    ".cm-line": {
      padding: "0 14px 0 8px",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      color: "#4f4f4f",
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
      color: "#5c5c5c",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#f4be77",
      borderLeftWidth: "1.5px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "rgba(120, 168, 245, 0.22)",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(240, 164, 58, 0.04)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(240, 164, 58, 0.06)",
      color: "#b4b4b4",
      boxShadow: "inset 2px 0 0 #f0a43a",
    },
    ".cm-guard-line": {
      backgroundColor: "rgba(240, 164, 58, 0.045)",
    },
    ".cm-matchingBracket": {
      backgroundColor: "rgba(240, 164, 58, 0.16)",
      outline: "1px solid rgba(240, 164, 58, 0.35)",
    },
    ".cm-tooltip": {
      backgroundColor: "#1f1f1f",
      border: "1px solid #2a2a2a",
      color: "#e6e6e6",
      borderRadius: "8px",
      boxShadow: "0 12px 28px rgba(0, 0, 0, 0.35)",
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "#2b2b2b",
      color: "#e6e6e6",
    },
    ".cm-panels": {
      backgroundColor: "#181818",
      color: "#e6e6e6",
      borderColor: "#2a2a2a",
    },
    ".cm-searchMatch": {
      backgroundColor: "rgba(240, 164, 58, 0.26)",
      outline: "1px solid rgba(240, 164, 58, 0.45)",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "rgba(240, 164, 58, 0.44)",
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

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  {
    content,
    language,
    lineOffset,
    cursorLine,
    cursorCol,
    isDemoGuard,
    fontSize,
    onChanges,
    onCursor,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartment = useRef(new Compartment());
  const callbacksRef = useRef({ onChanges, onCursor });
  callbacksRef.current = { onChanges, onCursor };
  const guardRef = useRef(isDemoGuard);
  guardRef.current = isDemoGuard;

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
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        indentUnit.of("  "),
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
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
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

  return (
    <div
      ref={hostRef}
      className="code-editor-host"
      style={{ ["--editor-font-size" as string]: `${fontSize}px` }}
    />
  );
});



