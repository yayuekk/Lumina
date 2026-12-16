export type AppMode = "code" | "agent" | "orchestrate";

export type BotTone =
  | "scout"
  | "lumina"
  | "lead"
  | "ci"
  | "review"
  | "release"
  | "standup"
  | "docs";

export type FileKind = "folder-open" | "folder-closed" | "ts" | "tsx" | "json" | "md";

export interface DemoTreeNode {
  id: number;
  parent: number | null;
  name: string;
  depth: number;
  kind: FileKind;
  status: string;
  flow: boolean;
  changed: boolean;
}

export interface DemoFileDef {
  name: string;
  path: string;
  language: string;
  content: string;
  lineOffset: number;
  cursorLine: number;
  cursorCol: number;
}

export interface DemoDocSnapshot {
  content: string;
  dirty: boolean;
  cursorLine: number;
  cursorCol: number;
}

export interface BotDef {
  id: string;
  name: string;
  subtitle: string;
  dot?: "accent" | "mint";
  time?: string;
  tail?: string;
  tone: BotTone;
  children?: Array<{ label: string; meta: string; tone: "active" | "idle" }>;
}

export interface WorkerDef {
  id: string;
  name: string;
  status: "RUNNING" | "QUEUED" | "NEEDS YOU";
  tone: "accent" | "muted" | "amber";
  branch: string;
  note: string;
  plus: string;
  minus: string;
  progress: number;
  active: boolean;
  needs: boolean;
}

export interface TerminalEventView {
  runId: number;
  line: string | null;
  done: boolean;
  exitCode: number | null;
  canceled: boolean;
}
