import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { coreRequest } from "../core/client";
import type {
  AgentSessionSnapshot,
  GitChangedFile,
  WorkspaceGitChanges,
} from "../core/types";
import { tr, useUiLocale } from "../i18n";
import { FloatingPopover } from "./FloatingPopover";
import {
  ChevronIcon,
  CopyIcon,
  ExternalIcon,
  FileGlyph,
  FolderIcon,
  GitIcon,
  InfoIcon,
  MoreIcon,
  PanelIcon,
  RefreshIcon,
  SearchIcon,
  SlidersIcon,
} from "./Icons";

interface WorkspaceChangesProps {
  cwd: string | null;
  workspaceRoot: string | null;
  session: AgentSessionSnapshot | null;
  providerLabel?: string;
  onOpenFile?: (root: string, path: string) => void;
  onToast?: (message: string) => void;
}

type DiffKind = "ctx" | "add" | "del" | "hunk" | "meta";

interface ParsedDiffLine {
  kind: DiffKind;
  oldLine: number | null;
  newLine: number | null;
  marker: string;
  text: string;
}

interface SplitRow {
  full?: ParsedDiffLine;
  left?: ParsedDiffLine;
  right?: ParsedDiffLine;
}

interface TreeFileEntry {
  name: string;
  file: GitChangedFile;
}

interface TreeFolderNode {
  name: string;
  path: string;
  folders: TreeFolderNode[];
  files: TreeFileEntry[];
}

const MAX_VISIBLE_LINES_PER_PAGE = 1200;
const LARGE_DIFF_THRESHOLD = 2000;

function formatCount(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function parseUnifiedDiff(diff: string): ParsedDiffLine[] {
  if (!diff.trim()) return [];
  const rawLines = diff.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const result: ParsedDiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;

  for (let index = 0; index < rawLines.length; index += 1) {
    const raw = rawLines[index];
    if (raw.startsWith("@@")) {
      const match = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/.exec(raw);
      if (match) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
      }
      const context = match?.[3]?.trim() ?? "";
      const oldStart = Number(match?.[1] ?? "0");
      result.push({
        kind: "hunk",
        oldLine: null,
        newLine: null,
        marker: "",
        text: oldStart === 0 ? context : context || raw,
      });
      continue;
    }
    if (raw.startsWith("\\")) {
      result.push({
        kind: "meta",
        oldLine: null,
        newLine: null,
        marker: "",
        text: raw,
      });
      continue;
    }
    if (raw.length === 0) {
      if (index === rawLines.length - 1) continue;
      result.push({
        kind: "ctx",
        oldLine,
        newLine,
        marker: " ",
        text: "",
      });
      oldLine += 1;
      newLine += 1;
      continue;
    }

    const prefix = raw[0];
    if (prefix === "+") {
      result.push({
        kind: "add",
        oldLine: null,
        newLine,
        marker: "+",
        text: raw.slice(1),
      });
      newLine += 1;
    } else if (prefix === "-") {
      result.push({
        kind: "del",
        oldLine,
        newLine: null,
        marker: "-",
        text: raw.slice(1),
      });
      oldLine += 1;
    } else {
      result.push({
        kind: "ctx",
        oldLine,
        newLine,
        marker: " ",
        text: prefix === " " ? raw.slice(1) : raw,
      });
      oldLine += 1;
      newLine += 1;
    }
  }
  return result;
}

function buildSplitRows(lines: ParsedDiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.kind === "hunk" || line.kind === "meta") {
      rows.push({ full: line });
      index += 1;
      continue;
    }
    if (line.kind === "ctx") {
      rows.push({ left: line, right: line });
      index += 1;
      continue;
    }
    if (line.kind === "del") {
      const deletions: ParsedDiffLine[] = [];
      while (index < lines.length && lines[index].kind === "del") {
        deletions.push(lines[index]);
        index += 1;
      }
      const additions: ParsedDiffLine[] = [];
      while (index < lines.length && lines[index].kind === "add") {
        additions.push(lines[index]);
        index += 1;
      }
      const count = Math.max(deletions.length, additions.length);
      for (let pair = 0; pair < count; pair += 1) {
        rows.push({ left: deletions[pair], right: additions[pair] });
      }
      continue;
    }
    if (line.kind === "add") {
      rows.push({ right: line });
      index += 1;
      continue;
    }
    rows.push({ left: line, right: line });
    index += 1;
  }
  return rows;
}

function buildTree(files: GitChangedFile[]): TreeFolderNode {
  const root: TreeFolderNode = { name: "", path: "", folders: [], files: [] };
  for (const file of files) {
    const normalized = normalizePath(file.path);
    const parts = normalized.split("/").filter(Boolean);
    if (parts.length === 0) continue;
    let current = root;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const name = parts[index];
      const path = parts.slice(0, index + 1).join("/");
      let folder = current.folders.find((item) => item.path === path);
      if (!folder) {
        folder = { name, path, folders: [], files: [] };
        current.folders.push(folder);
      }
      current = folder;
    }
    current.files.push({ name: parts[parts.length - 1], file });
  }

  const sortNode = (node: TreeFolderNode) => {
    node.folders.sort((left, right) => left.name.localeCompare(right.name));
    node.files.sort((left, right) => left.name.localeCompare(right.name));
    node.folders.forEach(sortNode);
  };
  sortNode(root);
  return root;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to the legacy selection path below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "added":
      return "Added";
    case "deleted":
      return "Deleted";
    case "renamed":
      return "Renamed";
    default:
      return "Modified";
  }
}

function statusMark(status: string): string {
  switch (status) {
    case "added":
      return "+";
    case "deleted":
      return "−";
    case "renamed":
      return "R";
    default:
      return "M";
  }
}

function DiffStats({
  additions,
  deletions,
  compact = false,
}: {
  additions: number;
  deletions: number;
  compact?: boolean;
}) {
  return (
    <span className={`wc-diff-stats ${compact ? "is-compact" : ""}`}>
      <span className="is-add">+{formatCount(additions)}</span>
      <span className="is-del">−{formatCount(deletions)}</span>
    </span>
  );
}

export function WorkspaceChanges({
  cwd,
  workspaceRoot,
  session,
  onOpenFile,
  onToast,
}: WorkspaceChangesProps) {
  const locale = useUiLocale();
  const targetCwd = cwd ?? session?.thread?.cwd ?? session?.cwd ?? workspaceRoot ?? null;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const branchButtonRef = useRef<HTMLButtonElement | null>(null);
  const moreButtonRef = useRef<HTMLDivElement | null>(null);
  const diffScrollRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);
  const wasRunningRef = useRef(false);

  const [changes, setChanges] = useState<WorkspaceGitChanges | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [baseOverride, setBaseOverride] = useState<string | null>(null);
  const [branchOpen, setBranchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(true);
  const [changedGroupOpen, setChangedGroupOpen] = useState(true);
  const [filter, setFilter] = useState("");
  const [splitView, setSplitView] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [visibleLimit, setVisibleLimit] = useState(MAX_VISIBLE_LINES_PER_PAGE);
  const [compact, setCompact] = useState(false);
  const [containerWidth, setContainerWidth] = useState(510);
  const [treeWidth, setTreeWidth] = useState(220);
  const [treeResizing, setTreeResizing] = useState(false);

  const loadChanges = useCallback(
    async (base: string | null, quiet = false) => {
      const sequence = ++requestSeqRef.current;
      if (!quiet) setLoading(true);
      setLoadError(null);
      try {
        const response = await coreRequest({
          method: "workspaceGitChanges",
          params: { cwd: targetCwd, base },
        });
        if (sequence !== requestSeqRef.current) return;
        if (response.kind === "workspaceGitChanges") {
          setChanges(response.data);
          if (!response.data.available) {
            setLoadError(response.data.error ?? "Git changes are unavailable for this workspace.");
          }
          setSelectedPath((previous) => {
            if (previous && response.data.files.some((file) => file.path === previous)) {
              return previous;
            }
            return response.data.files[0]?.path ?? null;
          });
        }
      } catch (error) {
        if (sequence !== requestSeqRef.current) return;
        const message =
          typeof error === "object" && error !== null && "message" in error
            ? String((error as { message: unknown }).message)
            : String(error);
        setLoadError(message);
      } finally {
        if (sequence === requestSeqRef.current) setLoading(false);
      }
    },
    [targetCwd],
  );

  useEffect(() => {
    setBaseOverride(null);
    setFilter("");
    setSelectedPath(null);
    setChanges(null);
  }, [targetCwd, session?.threadId]);

  useEffect(() => {
    void loadChanges(baseOverride);
  }, [baseOverride, loadChanges, session?.threadId]);

  useEffect(() => {
    const running = Boolean(session?.running);
    if (wasRunningRef.current && !running) {
      void loadChanges(baseOverride, true);
    }
    wasRunningRef.current = running;
  }, [baseOverride, loadChanges, session?.running]);

  useEffect(() => {
    const element = rootRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      const nextCompact = width > 0 && width < 390;
      setCompact(nextCompact);
      if (width > 0) setContainerWidth(width);
      if (nextCompact) setTreeOpen(false);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const clampTreeWidth = useCallback(
    (value: number) => {
      const width = containerWidth > 0 ? containerWidth : 510;
      const minimumDiff = compact ? 0 : 220;
      const maximum = Math.max(160, Math.min(560, width - minimumDiff - 8));
      return Math.min(Math.max(value, 150), maximum);
    },
    [compact, containerWidth],
  );

  useEffect(() => {
    setTreeWidth((current) => clampTreeWidth(current));
  }, [clampTreeWidth]);

  const startTreeResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !treeOpen) return;
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startWidth = treeWidth;
      setTreeResizing(true);
      document.body.classList.add("lumina-resizing");
      const onMove = (moveEvent: PointerEvent) => {
        const next = startWidth - (moveEvent.clientX - startX);
        setTreeWidth(clampTreeWidth(next));
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        document.body.classList.remove("lumina-resizing");
        setTreeResizing(false);
      };
      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerup", onUp, { once: true });
      window.addEventListener("pointercancel", onUp, { once: true });
    },
    [clampTreeWidth, treeOpen, treeWidth],
  );

  useEffect(() => {
    setVisibleLimit(MAX_VISIBLE_LINES_PER_PAGE);
    diffScrollRef.current?.scrollTo({ top: 0 });
  }, [selectedPath, splitView]);

  const files = changes?.files ?? [];
  const additions = changes?.additions ?? 0;
  const deletions = changes?.deletions ?? 0;
  const branch = changes?.branch || "HEAD";
  const baseRef = changes?.baseRef || "HEAD";
  const selectedIndex = Math.max(
    0,
    files.findIndex((file) => file.path === selectedPath),
  );
  const selectedFile = files[selectedIndex] ?? null;

  const filteredFiles = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return files;
    return files.filter(
      (file) =>
        file.path.toLowerCase().includes(query) ||
        (file.oldPath ?? "").toLowerCase().includes(query),
    );
  }, [files, filter]);

  const tree = useMemo(() => buildTree(filteredFiles), [filteredFiles]);
  const parsedLines = useMemo(
    () => parseUnifiedDiff(selectedFile?.diff ?? ""),
    [selectedFile?.diff],
  );
  const splitRows = useMemo(
    () => (splitView ? buildSplitRows(parsedLines) : []),
    [parsedLines, splitView],
  );
  const totalRows = splitView ? splitRows.length : parsedLines.length;
  const hasLargeDiff =
    additions + deletions >= LARGE_DIFF_THRESHOLD || files.length >= 25;

  const selectFile = useCallback((path: string) => {
    setSelectedPath(path);
  }, []);

  const selectRelativeFile = useCallback(
    (delta: number) => {
      if (files.length === 0) return;
      const index = Math.min(files.length - 1, Math.max(0, selectedIndex + delta));
      setSelectedPath(files[index].path);
    },
    [files, selectedIndex],
  );

  const toggleFolder = useCallback((path: string) => {
    setCollapsedFolders((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const showToast = useCallback(
    (message: string) => {
      onToast?.(message);
    },
    [onToast],
  );

  const copyText = useCallback(
    async (text: string, message: string) => {
      const copied = await copyToClipboard(text);
      showToast(copied ? message : "Unable to copy to the clipboard");
    },
    [showToast],
  );

  const refresh = useCallback(() => {
    void loadChanges(baseOverride);
  }, [baseOverride, loadChanges]);

  const unrenderedCount = Math.max(0, totalRows - visibleLimit);
  const branchBase = changes?.baseRef;
  const branches = changes?.branches?.length ? changes.branches : [baseRef];

  const toggleTree = () => {
    setTreeOpen((open) => !open);
  };

  const renderFolder = (folder: TreeFolderNode, depth: number): ReactNode => {
    const collapsed = collapsedFolders.has(folder.path);
    return (
      <div className="wc-tree-folder" key={folder.path}>
        <button
          type="button"
          className="wc-tree-folder-row"
          style={{ paddingLeft: `calc(${8 + depth * 12}px * var(--ui-font-scale, 1))` }}
          onClick={() => toggleFolder(folder.path)}
          aria-expanded={!collapsed}
        >
          <ChevronIcon size={9} down={!collapsed} />
          <FolderIcon size={13} />
          <span>{folder.name}</span>
        </button>
        {!collapsed && (
          <div className="wc-tree-children">
            {folder.folders.map((child) => renderFolder(child, depth + 1))}
            {folder.files.map(({ name, file }) => {
              const selected = file.path === selectedFile?.path;
              return (
                <button
                  type="button"
                  key={file.path}
                  className={`wc-tree-file ${selected ? "is-selected" : ""}`}
                  style={{ paddingLeft: `calc(${20 + depth * 12}px * var(--ui-font-scale, 1))` }}
                  title={file.path}
                  onClick={() => selectFile(file.path)}
                  onDoubleClick={() => {
                    if (onOpenFile && changes?.root) onOpenFile(changes.root, file.path);
                  }}
                >
                  <FileGlyph name={name} />
                  <span className="wc-tree-file-name">{name}</span>
                  <DiffStats
                    additions={file.additions}
                    deletions={file.deletions}
                    compact
                  />
                  <span
                    className={`wc-tree-status is-${file.status}`}
                    title={statusLabel(file.status)}
                  >
                    {statusMark(file.status)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const visibleUnifiedLines = parsedLines.slice(0, visibleLimit);
  const visibleSplitRows = splitRows.slice(0, visibleLimit);

  return (
    <div
      ref={rootRef}
      className={`workspace-changes ${compact ? "is-compact" : ""} ${treeResizing ? "is-tree-resizing" : ""}`}
      style={{ ["--wc-tree-width" as string]: `${treeWidth}px` } as CSSProperties}
      data-changes-view="codex"
    >
      <div className="wc-topbar">
        <div className="wc-summary">
          <span className="wc-summary-label">
            <GitIcon size={13} />
            <span>{tr(locale, "Branch")}</span>
          </span>
          <span className="wc-stat is-add">+{formatCount(additions)}</span>
          <span className="wc-stat is-del">−{formatCount(deletions)}</span>
        </div>
        <span className="wc-topbar-divider" />
        <div className="wc-branch-wrap">
          <button
            ref={branchButtonRef}
            type="button"
            className={`wc-branch-button ${branchOpen ? "is-active" : ""}`}
            onClick={() => setBranchOpen((open) => !open)}
            aria-haspopup="dialog"
            aria-expanded={branchOpen}
            title={tr(locale, "Change comparison branch")}
          >
            <span className="wc-branch-current">{branch}</span>
            <span className="wc-branch-arrow">→</span>
            <span className="wc-branch-base">{baseRef}</span>
            <ChevronIcon size={9} down={branchOpen} />
          </button>
          <FloatingPopover
            open={branchOpen}
            anchorRef={branchButtonRef}
            onDismiss={() => setBranchOpen(false)}
            placement="bottom-start"
            offset={6}
            className="wc-branch-popover"
            ariaLabel="Compare branch"
          >
            <div className="wc-popover-heading">{tr(locale, "Compare against")}</div>
            <div className="wc-branch-list">
              {branches.map((reference) => (
                <button
                  type="button"
                  key={reference}
                  className={`wc-branch-option ${reference === branchBase ? "is-active" : ""}`}
                  onClick={() => {
                    setBaseOverride(reference === branchBase ? null : reference);
                    setBranchOpen(false);
                  }}
                >
                  <GitIcon size={12} />
                  <span>{reference}</span>
                  {reference === branchBase && <i />}
                </button>
              ))}
            </div>
          </FloatingPopover>
        </div>
        <div className="wc-toolbar">
          <div className="wc-more-wrap" ref={moreButtonRef}>
            <button
              type="button"
              className={`wc-icon-button ${moreOpen ? "is-active" : ""}`}
              aria-label={tr(locale, "More change actions")}
              title={tr(locale, "More change actions")}
              onClick={() => setMoreOpen((open) => !open)}
            >
              <MoreIcon size={14} />
            </button>
            <FloatingPopover
              open={moreOpen}
              anchorRef={moreButtonRef}
              onDismiss={() => setMoreOpen(false)}
              placement="bottom-end"
              offset={6}
              className="wc-more-menu"
              role="menu"
              ariaLabel="Change actions"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  void copyText(
                    `${branch} → ${baseRef} · +${formatCount(additions)} −${formatCount(deletions)} · ${files.length} files`,
                    "Copied change summary",
                  );
                }}
              >
                <CopyIcon size={12} />
                <span>{tr(locale, "Copy summary")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  void copyText(
                    files.map((file) => file.path).join("\n"),
                    `Copied ${files.length} file paths`,
                  );
                }}
              >
                <CopyIcon size={12} />
                <span>{tr(locale, "Copy changed paths")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setCollapsedFolders(new Set());
                }}
              >
                <ChevronIcon size={11} down />
                <span>{tr(locale, "Expand all folders")}</span>
              </button>
            </FloatingPopover>
          </div>
          <button
            type="button"
            className={`wc-icon-button ${loading ? "is-spinning" : ""}`}
            aria-label={tr(locale, "Refresh changes")}
            title={tr(locale, "Refresh changes")}
            onClick={refresh}
          >
            <RefreshIcon size={14} />
          </button>
          <button
            type="button"
            className={`wc-icon-button ${splitView ? "is-active" : ""}`}
            aria-label={tr(locale, "Toggle split diff view")}
            title={tr(locale, "Toggle split diff view")}
            onClick={() => setSplitView((value) => !value)}
          >
            <SlidersIcon size={14} />
          </button>
          <button
            type="button"
            className={`wc-icon-button ${treeOpen ? "is-active" : ""}`}
            aria-label={tr(locale, "Toggle changed files tree")}
            title={tr(locale, "Toggle changed files tree")}
            onClick={toggleTree}
          >
            <PanelIcon size={14} />
          </button>
        </div>
      </div>

      {hasLargeDiff && files.length > 0 && (
        <div className="wc-notice">
          <InfoIcon size={14} />
          <span>{tr(locale, "This diff is large, showing one file at a time")}</span>
          <div className="wc-notice-nav">
            <button
              type="button"
              aria-label={tr(locale, "Previous changed file")}
              title={tr(locale, "Previous changed file")}
              disabled={selectedIndex <= 0}
              onClick={() => selectRelativeFile(-1)}
            >
              <ChevronIcon size={11} />
            </button>
            <button
              type="button"
              aria-label={tr(locale, "Next changed file")}
              title={tr(locale, "Next changed file")}
              disabled={selectedIndex >= files.length - 1}
              onClick={() => selectRelativeFile(1)}
            >
              <ChevronIcon size={11} />
            </button>
          </div>
        </div>
      )}

      <div className={`wc-body ${treeOpen ? "is-tree-open" : "is-tree-hidden"}`}>
        <section className="wc-diff-pane" aria-label={tr(locale, "Changed file diff")}>
          {loading && !changes ? (
            <div className="wc-center-state">
              <RefreshIcon size={18} />
              <strong>{tr(locale, "Reading workspace changes")}</strong>
              <span>{tr(locale, "Comparing this branch against its base.")}</span>
            </div>
          ) : !changes || !changes.available ? (
            <div className="wc-center-state is-error">
              <GitIcon size={20} />
              <strong>{tr(locale, "Changes unavailable")}</strong>
              <span>{loadError ?? changes?.error ?? tr(locale, "Open a Git workspace to inspect changes.")}</span>
              <button type="button" className="message-action" onClick={refresh}>
                {tr(locale, "Try again")}
              </button>
            </div>
          ) : files.length === 0 ? (
            <div className="wc-center-state">
              <GitIcon size={20} />
              <strong>{tr(locale, "Working tree clean")}</strong>
              <span>{tr(locale, "There are no changes between this branch and its base.")}</span>
            </div>
          ) : selectedFile ? (
            <>
              <header className="wc-file-head">
                <FileGlyph name={selectedFile.path} />
                <span className="wc-file-path" title={selectedFile.path}>
                  {selectedFile.oldPath ? (
                    <>
                      <s>{selectedFile.oldPath}</s>
                      <span aria-hidden="true"> → </span>
                    </>
                  ) : null}
                  {selectedFile.path}
                </span>
                <DiffStats
                  additions={selectedFile.additions}
                  deletions={selectedFile.deletions}
                />
                <button
                  type="button"
                  className="wc-icon-button"
                  aria-label={tr(locale, "Copy file path")}
                  title={tr(locale, "Copy file path")}
                  onClick={() =>
                    void copyText(selectedFile.path, `Copied ${selectedFile.path}`)
                  }
                >
                  <CopyIcon size={12} />
                </button>
                {onOpenFile && changes.root && (
                  <button
                    type="button"
                    className="wc-icon-button"
                    onClick={() => {
                      if (changes.root) onOpenFile(changes.root, selectedFile.path);
                    }}
                    title={tr(locale, "Open changed file in Code")}
                    aria-label={tr(locale, "Open changed file in Code")}
                  >
                    <ExternalIcon size={12} />
                  </button>
                )}
              </header>
              <div className="wc-diff-scroll" ref={diffScrollRef}>
                {selectedFile.binary ? (
                  <div className="wc-diff-message">
                    {tr(locale, "Binary file — textual diff is not available.")}
                  </div>
                ) : parsedLines.length === 0 ? (
                  <div className="wc-diff-message">
                    {tr(locale, "No textual line changes in this file.")}
                  </div>
                ) : splitView ? (
                  <div className="wdiff-split-table" role="table" aria-label={selectedFile.path}>
                    {visibleSplitRows.map((row, index) => {
                      if (row.full) {
                        if (row.full.kind === "hunk" && !row.full.text) {
                          return (
                            <div
                              className="wdiff-split-full is-empty"
                              key={`full-${index}`}
                              aria-hidden="true"
                            />
                          );
                        }
                        return (
                          <div
                            className={`wdiff-split-full is-${row.full.kind}`}
                            key={`full-${index}`}
                          >
                            {row.full.text}
                          </div>
                        );
                      }
                      return (
                        <div className="wdiff-split-row" key={`split-${index}`}>
                          <SplitCell line={row.left} side="old" />
                          <SplitCell line={row.right} side="new" />
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="wdiff-table" role="table" aria-label={selectedFile.path}>
                    {visibleUnifiedLines.map((line, index) => {
                      if (line.kind === "hunk" || line.kind === "meta") {
                        if (line.kind === "hunk" && !line.text) {
                          return (
                            <div
                              key={`${index}-${line.kind}`}
                              className="wdiff-hunk is-empty"
                              aria-hidden="true"
                            />
                          );
                        }
                        return (
                          <div
                            key={`${index}-${line.kind}`}
                            className={`wdiff-hunk is-${line.kind}`}
                          >
                            {line.text}
                          </div>
                        );
                      }
                      return (
                        <div
                          key={`${index}-${line.kind}`}
                          className={`wdiff-row is-${line.kind}`}
                          role="row"
                        >
                          <span className="wdiff-num is-old">{line.oldLine ?? ""}</span>
                          <span className="wdiff-num is-new">{line.newLine ?? ""}</span>
                          <span className="wdiff-marker">{line.marker}</span>
                          <code className="wdiff-code">{line.text || " "}</code>
                        </div>
                      );
                    })}
                  </div>
                )}
                {selectedFile.truncated && (
                  <div className="wc-diff-message is-warning">
                    {tr(locale, "Diff output was truncated for display.")}
                  </div>
                )}
                {unrenderedCount > 0 && (
                  <div className="wc-more-lines">
                    <button
                      type="button"
                      className="message-action"
                      onClick={() =>
                        setVisibleLimit((limit) => limit + MAX_VISIBLE_LINES_PER_PAGE)
                      }
                    >
                      {tr(locale, "Show more lines")} ({formatCount(unrenderedCount)})
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </section>

        {treeOpen && (
          <>
            <div
              className="wc-tree-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label={tr(locale, "Resize changed files")}
              title={tr(locale, "Drag to resize changed files")}
              onPointerDown={startTreeResize}
            >
              <span />
            </div>
            <aside className="wc-tree" aria-label={tr(locale, "Changed files")}>
            <label className="wc-filter">
              <SearchIcon size={12} />
              <input
                type="text"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={tr(locale, "Filter files...")}
                aria-label={tr(locale, "Filter changed files")}
                spellCheck={false}
              />
            </label>
            <button
              type="button"
              className="wc-tree-heading"
              onClick={() => setChangedGroupOpen((open) => !open)}
              aria-expanded={changedGroupOpen}
            >
              <ChevronIcon size={9} down={changedGroupOpen} />
              <span>{tr(locale, "Changed files")}</span>
              <em>{files.length}</em>
            </button>
            {changedGroupOpen && (
              <div className="wc-tree-scroll">
                {filteredFiles.length === 0 ? (
                  <div className="wc-tree-empty">{tr(locale, "No matching files")}</div>
                ) : (
                  <>
                    {tree.folders.map((folder) => renderFolder(folder, 0))}
                    {tree.files.map(({ name, file }) => {
                      const selected = file.path === selectedFile?.path;
                      return (
                        <button
                          type="button"
                          key={file.path}
                          className={`wc-tree-file ${selected ? "is-selected" : ""}`}
                          style={{ paddingLeft: "calc(12px * var(--ui-font-scale, 1))" }}
                          title={file.path}
                          onClick={() => selectFile(file.path)}
                          onDoubleClick={() => {
                            if (onOpenFile && changes?.root) {
                              onOpenFile(changes.root, file.path);
                            }
                          }}
                        >
                          <FileGlyph name={name} />
                          <span className="wc-tree-file-name">{name}</span>
                          <DiffStats
                            additions={file.additions}
                            deletions={file.deletions}
                            compact
                          />
                          <span
                            className={`wc-tree-status is-${file.status}`}
                            title={statusLabel(file.status)}
                          >
                            {statusMark(file.status)}
                          </span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            )}
            </aside>
          </>
        )}
      </div>
    </div>
  );
}

function SplitCell({
  line,
  side,
}: {
  line?: ParsedDiffLine;
  side: "old" | "new";
}) {
  if (!line) {
    return (
      <div className={`wdiff-split-cell is-empty is-${side}`}>
        <span className="wdiff-num" />
        <span className="wdiff-marker" />
        <code className="wdiff-code" />
      </div>
    );
  }
  const lineNumber = side === "old" ? line.oldLine : line.newLine;
  return (
    <div className={`wdiff-split-cell is-${line.kind} is-${side}`}>
      <span className="wdiff-num">{lineNumber ?? ""}</span>
      <span className="wdiff-marker">
        {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
      </span>
      <code className="wdiff-code">{line.text || " "}</code>
    </div>
  );
}
