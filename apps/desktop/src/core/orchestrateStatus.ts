import type {
  OrchestrateSnapshot,
  OrchestrateWorker,
  OrchestrateWorktree,
} from "./types";

const WORKER_STATUSES = new Set([
  "queued",
  "running",
  "needs_you",
  "paused",
  "done",
  "failed",
]);

const GIT_STATUSES = new Set(["unknown", "clean", "dirty", "merged", "error"]);

export function workerForWorktree(
  worktree: OrchestrateWorktree,
  snapshot: OrchestrateSnapshot | null,
): OrchestrateWorker | null {
  if (!worktree.runId || !worktree.workerId) return null;
  const run = snapshot?.runs.find((item) => item.id === worktree.runId);
  return run?.workers.find((worker) => worker.id === worktree.workerId) ?? null;
}

export function gitStatusForWorktree(worktree: OrchestrateWorktree): string {
  if (worktree.gitStatus !== "unknown" && GIT_STATUSES.has(worktree.gitStatus)) {
    return worktree.gitStatus;
  }
  if (["clean", "dirty", "merged", "error"].includes(worktree.status)) {
    return worktree.status;
  }
  return "unknown";
}

export function effectiveWorktreeStatus(
  worktree: OrchestrateWorktree,
  snapshot: OrchestrateSnapshot | null,
): string {
  return worktreeState(worktree, snapshot).status;
}

function worktreeState(
  worktree: OrchestrateWorktree,
  snapshot: OrchestrateSnapshot | null,
): { status: string; gitStatus: string } {
  let gitStatus = gitStatusForWorktree(worktree);
  const worker = workerForWorktree(worktree, snapshot);
  const workerActive = Boolean(
    worker && ["queued", "running", "needs_you", "paused"].includes(worker.status),
  );
  if (gitStatus === "merged" && workerActive) gitStatus = "unknown";

  let status: string;
  if (gitStatus === "error") {
    status = "error";
  } else if (worker && WORKER_STATUSES.has(worker.status)) {
    status = gitStatus === "merged" ? "merged" : worker.status;
  } else if (["merged", "clean", "dirty"].includes(gitStatus)) {
    status = gitStatus;
  } else {
    status = worktree.changedFiles > 0 ? "dirty" : "clean";
  }
  return { status, gitStatus };
}

export function reconcileOrchestrateSnapshot(
  snapshot: OrchestrateSnapshot,
): OrchestrateSnapshot {
  let changed = false;
  const worktrees = snapshot.worktrees.map((worktree) => {
    const { status, gitStatus } = worktreeState(worktree, snapshot);
    if (status === worktree.status && gitStatus === worktree.gitStatus) return worktree;
    changed = true;
    return { ...worktree, status, gitStatus };
  });
  return changed ? { ...snapshot, worktrees } : snapshot;
}
