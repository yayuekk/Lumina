import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CoreRequest,
  CoreResponse,
  GitChangedFile,
  OrchestrateReviewComment,
  OrchestrateSnapshot,
  OrchestrateWorktree,
} from "../core/types";
import { CheckIcon, FileGlyph, FolderTreeIcon, PlusIcon, SendUpIcon, TrashIcon } from "./Icons";
import { tr, trf, useUiLocale } from "../i18n";

interface ReviewLine {
  kind: "add" | "del" | "ctx" | "hunk";
  text: string;
  oldLine: number | null;
  newLine: number | null;
  lineNumber: number;
}

function parseUnifiedDiff(diff: string): ReviewLine[] {
  const lines: ReviewLine[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const raw of diff.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line.startsWith("@@")) {
      const match = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (match) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
      }
      lines.push({
        kind: "hunk",
        text: line,
        oldLine: null,
        newLine: null,
        lineNumber: newLine,
      });
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      lines.push({ kind: "add", text: line.slice(1), oldLine: null, newLine, lineNumber: newLine });
      newLine += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      lines.push({ kind: "del", text: line.slice(1), oldLine, newLine: null, lineNumber: newLine });
      oldLine += 1;
    } else if (line.startsWith(" ")) {
      lines.push({ kind: "ctx", text: line.slice(1), oldLine, newLine, lineNumber: newLine });
      oldLine += 1;
      newLine += 1;
    } else if (line.length > 0) {
      lines.push({ kind: "ctx", text: line, oldLine, newLine, lineNumber: newLine });
    }
  }
  return lines;
}

function lineRange(comment: OrchestrateReviewComment): string {
  const start = comment.startLine && comment.startLine !== comment.lineNumber ? comment.startLine : null;
  return start ? `${start}–${comment.lineNumber}` : `${comment.lineNumber}`;
}

export function OrchestrateReview({
  snapshot,
  initialWorktreeId,
  onRequest,
  onOpenWorkspace,
  onOpenSurface,
  onToast,
}: {
  snapshot: OrchestrateSnapshot | null;
  initialWorktreeId?: string | null;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onOpenWorkspace: (path: string) => Promise<boolean>;
  onOpenSurface: (surface: string, targetId?: string) => void;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const worktrees = snapshot?.worktrees ?? [];
  const [worktreeId, setWorktreeId] = useState<string>(initialWorktreeId ?? "");
  const [files, setFiles] = useState<GitChangedFile[]>([]);
  const [fileIndex, setFileIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ path: string; start: number; end: number } | null>(null);
  const [draft, setDraft] = useState("");
  const [overallNote, setOverallNote] = useState("");
  const [sending, setSending] = useState(false);
  const draftRef = useRef<HTMLTextAreaElement | null>(null);

  const selectedWorktree = useMemo<OrchestrateWorktree | null>(
    () => worktrees.find((worktree) => worktree.id === worktreeId) ?? worktrees[0] ?? null,
    [worktreeId, worktrees],
  );
  const linkedTopic = selectedWorktree?.topicId
    ? snapshot?.topics.find((topic) => topic.id === selectedWorktree.topicId) ?? null
    : null;
  const activeFile = files[Math.min(fileIndex, Math.max(0, files.length - 1))] ?? null;

  useEffect(() => {
    if (initialWorktreeId && worktrees.some((worktree) => worktree.id === initialWorktreeId)) {
      setWorktreeId(initialWorktreeId);
    }
  }, [initialWorktreeId, worktrees]);

  useEffect(() => {
    if (!worktreeId && worktrees[0]) {
      setWorktreeId(worktrees[0].id);
      return;
    }
    if (worktreeId && !worktrees.some((worktree) => worktree.id === worktreeId)) {
      setWorktreeId(worktrees[0]?.id ?? "");
    }
  }, [worktreeId, worktrees]);

  useEffect(() => {
    if (!selectedWorktree) {
      setFiles([]);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void onRequest({
      method: "orchestrateWorktreeDiff",
      params: { worktreeId: selectedWorktree.id },
    }).then((response) => {
      if (cancelled) return;
      if (response?.kind === "workspaceGitChanges") {
        if (response.data.available) {
          setFiles(response.data.files);
          setFileIndex((index) => Math.min(index, Math.max(0, response.data.files.length - 1)));
          setError(null);
        } else {
          setFiles([]);
          setError(response.data.error ?? "Unable to load the worktree diff.");
        }
      }
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [onRequest, selectedWorktree?.id]);

  useEffect(() => {
    if (selection) {
      requestAnimationFrame(() => draftRef.current?.focus());
    }
  }, [selection]);

  const parsedLines = useMemo(() => (activeFile ? parseUnifiedDiff(activeFile.diff) : []), [activeFile]);
  const comments = useMemo(
    () =>
      (snapshot?.reviewComments ?? []).filter(
        (comment) => selectedWorktree && comment.worktreeId === selectedWorktree.id && comment.filePath === activeFile?.path,
      ),
    [activeFile?.path, selectedWorktree?.id, snapshot?.reviewComments],
  );
  const unresolvedCount = (snapshot?.reviewComments ?? []).filter(
    (comment) => selectedWorktree && comment.worktreeId === selectedWorktree.id && !comment.resolved,
  ).length;

  const selectLine = (lineNumber: number, extend: boolean) => {
    if (!activeFile) return;
    if (extend && selection && selection.path === activeFile.path) {
      setSelection({
        path: activeFile.path,
        start: Math.min(selection.start, lineNumber),
        end: Math.max(selection.end, lineNumber),
      });
    } else {
      setSelection({ path: activeFile.path, start: lineNumber, end: lineNumber });
    }
    if (!selection || selection.path !== activeFile.path) setDraft("");
  };

  const saveComment = async () => {
    const body = draft.trim();
    if (!body || !selection || !selectedWorktree || !activeFile) return;
    const response = await onRequest({
      method: "orchestrateReviewAddComment",
      params: {
        worktreeId: selectedWorktree.id,
        workerId: selectedWorktree.workerId,
        filePath: activeFile.path,
        startLine: selection.start === selection.end ? null : selection.start,
        lineNumber: selection.end,
        body,
      },
    });
    if (response) {
      setDraft("");
      setSelection(null);
    }
  };

  const sendReview = async () => {
    if (!selectedWorktree || sending) return;
    if (unresolvedCount === 0 && !overallNote.trim()) {
      onToast(tr(locale, "Add a line note or an overall instruction first"));
      return;
    }
    setSending(true);
    try {
      const response = await onRequest({
        method: "orchestrateReviewSend",
        params: {
          worktreeId: selectedWorktree.id,
          workerId: selectedWorktree.workerId,
          runId: selectedWorktree.runId,
          extraText: overallNote.trim() || null,
        },
      });
      if (response) {
        setOverallNote("");
        onToast(
          trf(locale, "Review notes sent to {worker} ({count} line notes)", {
            worker: selectedWorktree.workerId ?? tr(locale, "worker"),
            count: unresolvedCount,
          }),
        );
      }
    } finally {
      setSending(false);
    }
  };

  if (!selectedWorktree) {
    return (
      <div className="orch-empty-panel">
        <strong>{tr(locale, "No worktree to review")}</strong>
        <span>{tr(locale, "Create an isolated worktree, let a worker edit it, then annotate the diff line by line here.")}</span>
        <button
          type="button"
          className="small-button is-accent"
          onClick={() => onOpenSurface("worktrees", "create")}
        >
          <PlusIcon size={11} />
          {tr(locale, "New worktree")}
        </button>
      </div>
    );
  }

  return (
    <div className="review-workspace">
      <div className="review-toolbar">
        <select
          className="orch-select"
          value={selectedWorktree.id}
          onChange={(event) => {
            setWorktreeId(event.target.value);
            setFiles([]);
            setFileIndex(0);
            setSelection(null);
          }}
          aria-label={tr(locale, "Worktree to review")}
        >
          {worktrees.map((worktree) => (
            <option key={worktree.id} value={worktree.id}>
              {worktree.name} · {worktree.branch}
            </option>
          ))}
        </select>
        <span className="review-worktree-chip">
          <i className={`machine-dot status-${selectedWorktree.status}`} />
          {selectedWorktree.machineLabel}
        </span>
        {linkedTopic && (
          <button
            type="button"
            className="review-topic-chip"
            title={tr(locale, "Open linked topic")}
            onClick={() => onOpenSurface("topics", linkedTopic.id)}
          >
            <FolderTreeIcon size={10} />
            {linkedTopic.title}
          </button>
        )}
        <button
          type="button"
          className="small-button"
          onClick={() =>
            void onOpenWorkspace(selectedWorktree.path).then(() =>
              onToast(trf(locale, "Opened {name}", { name: selectedWorktree.name })),
            )
          }
        >
          {tr(locale, "Open in Code")}
        </button>
        <span className="review-toolbar-spacer" />
        <input
          className="orch-input review-overall-note"
          value={overallNote}
          onChange={(event) => setOverallNote(event.target.value)}
          placeholder={tr(locale, "Overall instruction (optional)")}
        />
        <button
          type="button"
          className="small-button is-accent"
          disabled={sending || (unresolvedCount === 0 && !overallNote.trim())}
          onClick={() => void sendReview()}
        >
          <SendUpIcon size={11} />
          {tr(locale, "Send to agent")}
          {unresolvedCount > 0 && <em>{unresolvedCount}</em>}
        </button>
      </div>

      <div className="review-body">
        <aside className="review-files" aria-label={tr(locale, "Changed files")}>
          <div className="orch-surface-head">
            <span>{tr(locale, "Changes")}</span>
            <span>{trf(locale, "{count} files", { count: files.length })}</span>
          </div>
          {loading && <div className="review-loading">{tr(locale, "Loading diff…")}</div>}
          {error && <div className="review-error">{tr(locale, error)}</div>}
          {!loading && !error && files.length === 0 && (
            <div className="review-empty">{tr(locale, "This worktree has no changes yet.")}</div>
          )}
          {files.map((file, index) => (
            <button
              key={file.path}
              type="button"
              className={`review-file-row ${index === fileIndex ? "is-active" : ""}`}
              onClick={() => {
                setFileIndex(index);
                setSelection(null);
              }}
            >
              <FileGlyph name={file.path} />
              <span className="review-file-copy">
                <strong>{file.path.split("/").pop()}</strong>
                <em>{file.path}</em>
              </span>
              <span className="review-file-stats">
                <i>+{file.additions}</i>
                <b>−{file.deletions}</b>
              </span>
            </button>
          ))}
        </aside>

        <section className="review-diff" aria-label={tr(locale, "Diff reviewer")}>
          {activeFile ? (
            <>
              <header className="review-diff-head">
                <FileGlyph name={activeFile.path} />
                <strong>{activeFile.path}</strong>
                <span className="review-file-status">{tr(locale, activeFile.status)}</span>
                <span className="review-diff-stats">
                  <i>+{activeFile.additions}</i>
                  <b>−{activeFile.deletions}</b>
                </span>
              </header>
              <div className="review-diff-lines">
                {parsedLines.map((line, index) => {
                  if (line.kind === "hunk") {
                    return (
                      <div className="review-hunk-row" key={`hunk-${index}`}>
                        <span />
                        <span />
                        <code>{line.text}</code>
                      </div>
                    );
                  }
                  const lineComments = comments.filter((comment) => comment.lineNumber === line.lineNumber);
                  const selected =
                    selection?.path === activeFile.path &&
                    line.lineNumber >= selection.start &&
                    line.lineNumber <= selection.end;
                  return (
                    <div key={`line-${index}-${line.lineNumber}`} className="review-line-block">
                      <div
                        className={`review-line is-${line.kind} ${selected ? "is-selected" : ""}`}
                        onClick={(event) => selectLine(line.lineNumber, event.shiftKey)}
                      >
                        <span className="review-line-number">{line.oldLine ?? ""}</span>
                        <span className="review-line-number">{line.newLine ?? ""}</span>
                        <span className="review-line-gutter">
                          <button
                            type="button"
                            aria-label={trf(locale, "Comment on line {line}", { line: line.lineNumber })}
                            title={tr(locale, "Add review note (Shift-click to extend a range)")}
                            onClick={(event) => {
                              event.stopPropagation();
                              selectLine(line.lineNumber, event.shiftKey);
                            }}
                          >
                            +
                          </button>
                        </span>
                        <code>
                          <i className="review-line-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</i>
                          {line.text}
                        </code>
                      </div>
                      {lineComments.map((comment) => (
                        <article
                          key={comment.id}
                          className={`review-comment-card ${comment.resolved ? "is-resolved" : ""}`}
                        >
                          <div className="review-comment-head">
                            <strong>{activeFile.path}:{lineRange(comment)}</strong>
                            {comment.sentAt && <span className="review-sent-chip">{tr(locale, "Sent")}</span>}
                            <button
                              type="button"
                              title={comment.resolved ? tr(locale, "Reopen note") : tr(locale, "Resolve note")}
                              onClick={() =>
                                void onRequest({
                                  method: "orchestrateReviewResolveComment",
                                  params: { commentId: comment.id, resolved: !comment.resolved },
                                })
                              }
                            >
                              <CheckIcon size={12} />
                              {comment.resolved ? tr(locale, "Reopen") : tr(locale, "Resolve")}
                            </button>
                            <button
                              type="button"
                              title={tr(locale, "Delete note")}
                              onClick={() =>
                                void onRequest({
                                  method: "orchestrateReviewRemoveComment",
                                  params: { commentId: comment.id },
                                })
                              }
                            >
                              <TrashIcon size={12} />
                            </button>
                          </div>
                          <p>{comment.body}</p>
                        </article>
                      ))}
                      {selection?.path === activeFile.path && selection.end === line.lineNumber && (
                        <div className="review-comment-draft">
                          <div className="review-comment-head">
                            <strong>
                              {trf(locale, "Note {file}:{range}", {
                                file: activeFile.path,
                                range:
                                  selection.start === selection.end
                                    ? selection.start
                                    : `${selection.start}–${selection.end}`,
                              })}
                            </strong>
                            <span>{tr(locale, "Enter to save · Shift+Enter for a new line · Esc to cancel")}</span>
                          </div>
                          <textarea
                            ref={draftRef}
                            className="orch-textarea"
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            placeholder={tr(locale, "What should the agent change here?")}
                            rows={2}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                setSelection(null);
                                setDraft("");
                              } else if (event.key === "Enter" && !event.shiftKey) {
                                event.preventDefault();
                                void saveComment();
                              }
                            }}
                          />
                          <div className="review-draft-actions">
                            <button
                              type="button"
                              className="small-button"
                              onClick={() => {
                                setSelection(null);
                                setDraft("");
                              }}
                            >
                              {tr(locale, "Cancel")}
                            </button>
                            <button
                              type="button"
                              className="small-button is-accent"
                              disabled={!draft.trim()}
                              onClick={() => void saveComment()}
                            >
                              {tr(locale, "Save note")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            !loading && (
              <div className="orch-empty-panel">
                <strong>{tr(locale, "No diff selected")}</strong>
                <span>{tr(locale, "Select a changed file to annotate exact lines and send one focused batch back to the worker.")}</span>
              </div>
            )
          )}
        </section>
      </div>
    </div>
  );
}
