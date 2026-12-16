import type { WorkerDef } from "../types";

export const ORCHESTRATE_WORKERS: WorkerDef[] = [
  {
    id: "W1",
    name: "Auth API",
    status: "RUNNING",
    tone: "accent",
    branch: "worktree/auth",
    note: "+3   −1",
    plus: "+3",
    minus: "−1",
    progress: 64,
    active: true,
    needs: false,
  },
  {
    id: "W2",
    name: "Tests",
    status: "QUEUED",
    tone: "muted",
    branch: "worktree/tests",
    note: "waiting on W1",
    plus: "+18",
    minus: "−0",
    progress: 0,
    active: false,
    needs: false,
  },
  {
    id: "W3",
    name: "Review",
    status: "NEEDS YOU",
    tone: "amber",
    branch: "worktree/review",
    note: "API contract",
    plus: "+0",
    minus: "−0",
    progress: 38,
    active: false,
    needs: true,
  },
];

export const ORCHESTRATE_PLAN = [
  { status: "done", name: "Scope auth API", owner: "Lead", meta: "2m ago" },
  { status: "active", name: "Patch session.ts", owner: "W1", meta: "6m 12s" },
  { status: "todo", name: "Add regression tests", owner: "W2", meta: "queued" },
  { status: "todo", name: "Review + merge", owner: "Lead", meta: "blocked" },
] as const;

export const ORCHESTRATE_RECENT_CHANGES = [
  { file: "session.ts", owner: "W1", add: "+6", del: "−2" },
  { file: "auth.controller.ts", owner: "W1", add: "+4", del: "−1" },
  { file: "auth.test.ts", owner: "W2", add: "+18", del: "−0" },
];
