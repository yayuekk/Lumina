import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { coreRequest, windowControl } from "../core/client";
import type {
  AgentThread,
  BotProfile,
  FileNode,
  OrchestrateRun,
  OrchestrateSettings,
  OrchestrateSnapshot,
  WorkspaceSnapshot,
} from "../core/types";
import { DEMO_TREE } from "../data/demo";
import type { AppMode, FileKind } from "../types";
import {
  BotAvatar,
  ChatIcon,
  CheckIcon,
  ChevronIcon,
  CopyIcon,
  EditIcon,
  FileGlyph,
  FolderTreeIcon,
  GearIcon,
  MoreIcon,
  PanelIcon,
  PinIcon,
  PlusIcon,
  ProviderIcon,
  SearchIcon,
  SoundBarsIcon,
  SunIcon,
  TrashIcon,
} from "./Icons";
import { ContextMenu } from "./ContextMenu";
import { FloatingPopover } from "./FloatingPopover";
import { tr, trf, useUiLocale } from "../i18n";
import { startWindowDrag, toggleMaximizeFromTitlebar } from "../windowDrag";
import { agentProviderCompactLabel, agentProviderLabel } from "../agentProviders";

function projectPathKey(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function projectDisplayName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

interface SidebarProps {
  mode: AppMode;
  search: string;
  onSearchChange: (value: string) => void;
  demoMode: boolean;
  workspace: WorkspaceSnapshot | null;
  workspaceName: string;
  selectedDemoFile: string | null;
  selectedRealPath: string | null;
  onSelectDemoFile: (name: string) => void;
  onSelectRealFile: (path: string) => void;
  onOpenFileDialog: () => void;
  onOpenFolderDialog: () => void;
  onAddAgentProject: () => void;
  onToast: (message: string) => void;
  onOpenSettings: () => void;
  brightness: number;
  onBrightnessChange: (value: number) => void;
  agentThreads: AgentThread[];
  agentProjectRoots: string[];
  activeThreadId: string | null;
  agentAvailable: boolean;
  agentProviderLabel: string;
  onOpenAgentThread: (threadId: string) => void;
  onNewAgentThread: (cwd?: string | null) => void;
  onDeleteAgentThread: (threadId: string) => void;
  onRenameAgentThread: (threadId: string, name: string) => void;
  onPinAgentThread: (threadId: string, pinned: boolean) => void;
  orchestrateSnapshot: OrchestrateSnapshot | null;
  orchestrateSettings: OrchestrateSettings;
  orchestrateProjectRoot: string;
  orchestrateProjectName: string;
  selectedOrchestrateRunId: string | null;
  selectedOrchestrateWorkerId: string | null;
  selectedOrchestrateBotId: string | null;
  onSelectOrchestrateWorker: (runId: string, workerId: string) => void;
  onSelectOrchestrateBot: (botId: string) => void;
  onAddOrchestrateProject: () => void;
  onSelectOrchestrateProject: (root: string) => void;
  onOpenOrchestrateSurface: (surface: string, targetId?: string) => void;
  leftCollapsed: boolean;
  onToggleLeft: () => void;
}

const BRIGHTNESS_PRESETS = [
  { label: "Dim", value: 0.9 },
  { label: "Standard", value: 1 },
  { label: "Bright", value: 1.1 },
] as const;

function fileGlyphClass(kind: FileKind) {
  if (kind === "folder-open" || kind === "folder-closed") return "";
  return `tree-glyph tree-glyph-${kind}`;
}

const DEMO_FOLDER_OPEN_IDS = new Set(
  DEMO_TREE.filter((node) => node.kind === "folder-open").map((node) => node.id),
);

function DemoTrees({
  search,
  selectedFile,
  onSelectFile,
}: {
  search: string;
  selectedFile: string | null;
  onSelectFile: (name: string) => void;
}) {
  const locale = useUiLocale();
  const [openFolders, setOpenFolders] = useState<Set<number>>(() => new Set(DEMO_FOLDER_OPEN_IDS));
  const query = search.trim().toLowerCase();

  const visibleRows = useMemo(() => {
    if (query) {
      return DEMO_TREE.filter((node) => {
        const isFolder = node.kind.startsWith("folder");
        return !isFolder && node.name.toLowerCase().includes(query);
      });
    }
    const visible = new Set<number>();
    for (const node of DEMO_TREE) {
      let parent = node.parent;
      let hidden = false;
      while (parent !== null && parent !== undefined) {
        if (!openFolders.has(parent)) {
          hidden = true;
          break;
        }
        parent = DEMO_TREE[parent]?.parent ?? null;
      }
      if (!hidden) visible.add(node.id);
    }
    return DEMO_TREE.filter((node) => visible.has(node.id));
  }, [openFolders, query]);

  if (visibleRows.length === 0) {
    return <div className="tree-empty">{tr(locale, "No files match this view")}</div>;
  }

  return (
    <div className="tree-list" role="tree" aria-label="Project files">
      {visibleRows.map((row) => {
        const isFolder = row.kind === "folder-open" || row.kind === "folder-closed";
        const isOpen = openFolders.has(row.id);
        const isSelected = !isFolder && row.name === selectedFile;
        const leftPad = 5 + row.depth * 11;
        return (
          <button
            key={row.id}
            type="button"
            className={`tree-row ${isSelected ? "is-selected" : ""}`}
            style={{ paddingLeft: leftPad }}
            role="treeitem"
            aria-selected={isSelected}
            onClick={() => {
              if (isFolder) {
                setOpenFolders((prev) => {
                  const next = new Set(prev);
                  if (next.has(row.id)) next.delete(row.id);
                  else next.add(row.id);
                  return next;
                });
              } else {
                onSelectFile(row.name);
              }
            }}
          >
            {isFolder ? (
              <>
                <ChevronIcon size={9} down={isOpen} className="tree-chevron" />
                <span className={isOpen ? "tree-folder-open" : "tree-folder-muted"}>
                  <FolderTreeIcon open={isOpen} size={14} />
                </span>
                <span className="tree-name tree-folder-name">{row.name}</span>
              </>
            ) : (
              <>
                <span className={fileGlyphClass(row.kind)}>
                  <FileGlyph name={row.name} />
                </span>
                <span className="tree-name">{row.name}</span>
                <span className="tree-tail">
                  {row.status === "FLOW" && <span className="flow-chip">FLOW</span>}
                  {(row.status === "M" || row.status === "U") && (
                    <span className={`tree-status tree-status-${row.status.toLowerCase()}`}>{row.status}</span>
                  )}
                  {row.status !== "FLOW" && row.status !== "M" && row.status !== "U" && row.flow && (
                    <i className="flow-dot" />
                  )}
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

function RealTree({
  workspace,
  search,
  selectedPath,
  onSelectFile,
  onOpenFolderDialog,
}: {
  workspace: WorkspaceSnapshot | null;
  search: string;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  onOpenFolderDialog: () => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [children, setChildren] = useState<Record<string, FileNode[]>>({});
  const locale = useUiLocale();
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const query = search.trim().toLowerCase();

  useEffect(() => {
    setExpanded(new Set());
    if (workspace) {
      setChildren({ [workspace.root]: workspace.children });
    } else {
      setChildren({});
    }
  }, [workspace]);

  const toggleDir = async (node: FileNode) => {
    const path = node.path;
    if (expanded.has(path)) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      return;
    }
    if (!children[path] && !loading.has(path)) {
      setLoading((prev) => new Set(prev).add(path));
      try {
        const response = await coreRequest({ method: "workspaceListDir", params: { path } });
        if (response.kind === "fileNodes") {
          setChildren((prev) => ({ ...prev, [path]: response.data }));
        }
      } catch {
        setChildren((prev) => ({ ...prev, [path]: [] }));
      } finally {
        setLoading((prev) => {
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
      }
    }
    setExpanded((prev) => new Set(prev).add(path));
  };

  const renderNodes = (nodes: FileNode[], depth: number): JSX.Element[] => {
    const rows: JSX.Element[] = [];
    for (const node of nodes) {
      if (query && !node.name.toLowerCase().includes(query)) {
        continue;
      }
      const isOpen = expanded.has(node.path);
      const isSelected = !node.isDir && selectedPath === node.path;
      rows.push(
        <button
          key={node.path}
          type="button"
          className={`tree-row ${isSelected ? "is-selected" : ""}`}
          style={{ paddingLeft: 5 + depth * 11 }}
          role="treeitem"
          aria-selected={isSelected}
          onClick={() => {
            if (node.isDir) void toggleDir(node);
            else onSelectFile(node.path);
          }}
        >
          {node.isDir ? (
            <>
              <ChevronIcon size={9} down={isOpen} className="tree-chevron" />
              <span className={isOpen ? "tree-folder-open" : "tree-folder-muted"}>
                <FolderTreeIcon open={isOpen} size={14} />
              </span>
              <span className="tree-name tree-folder-name">{node.name}</span>
            </>
          ) : (
            <>
              <span className="tree-glyph">
                <FileGlyph name={node.name} />
              </span>
              <span className="tree-name">{node.name}</span>
            </>
          )}
        </button>,
      );
      if (node.isDir && isOpen && children[node.path]) {
        rows.push(...renderNodes(children[node.path], depth + 1));
      }
    }
    return rows;
  };

  if (!workspace) {
    return (
      <div className="tree-empty tree-empty-action">
        <span>{tr(locale, "No folder open")}</span>
        <button type="button" className="small-ghost-button" onClick={onOpenFolderDialog}>
          {tr(locale, "Open folder")}
        </button>
      </div>
    );
  }

  const rows = renderNodes(workspace.children, 0);
  if (rows.length === 0) {
    return <div className="tree-empty">{tr(locale, "No files match this view")}</div>;
  }
  return (
    <div className="tree-list" role="tree" aria-label="Workspace files">
      {rows}
    </div>
  );
}

function normalizeCwd(cwd: string | null): string | null {
  if (!cwd?.trim()) return null;
  let value = cwd.trim();
  if (value.startsWith("\\\\?\\")) value = value.slice(4);
  if (value.startsWith("file://")) value = value.slice(7);
  value = value.replace(/\\/g, "/").replace(/\/+$/, "");
  return value || null;
}

function agentProjectName(cwd: string | null, fallback: string): string {
  const normalized = normalizeCwd(cwd);
  if (!normalized) return fallback;
  const parts = normalized.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? fallback;
}

interface AgentProjectGroup {
  key: string;
  label: string;
  cwd: string | null;
  threads: AgentThread[];
}

function groupAgentThreads(
  threads: AgentThread[],
  projectRoots: string[],
  workspaceName: string,
): AgentProjectGroup[] {
  const groups = new Map<string, AgentProjectGroup>();
  const ensure = (cwd: string | null, fallback: string) => {
    const cleanCwd = normalizeCwd(cwd);
    const normalized = cleanCwd?.toLowerCase() ?? "";
    const key = normalized || `fallback:${fallback.toLowerCase()}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        label: agentProjectName(cleanCwd, fallback),
        cwd: cleanCwd,
        threads: [],
      };
      groups.set(key, group);
    }
    return group;
  };

  const order = new Map<string, number>();
  projectRoots.forEach((root, index) => {
    const clean = normalizeCwd(root);
    if (clean) order.set(clean.toLowerCase(), index);
  });
  for (const root of projectRoots) {
    ensure(root, agentProjectName(root, workspaceName));
  }
  for (const thread of threads) {
    const cwd = normalizeCwd(thread.cwd) ? thread.cwd : projectRoots[0] ?? null;
    ensure(cwd, cwd ? agentProjectName(cwd, workspaceName) : workspaceName).threads.push(thread);
  }
  if (groups.size === 0) ensure(null, workspaceName || "Workspace");

  return [...groups.values()].sort((a, b) => {
    const ai = order.get(a.key) ?? Number.MAX_SAFE_INTEGER;
    const bi = order.get(b.key) ?? Number.MAX_SAFE_INTEGER;
    return ai - bi || a.label.localeCompare(b.label);
  });
}

function AgentChatsSection({
  search,
  threads,
  activeThreadId,
  available,
  providerLabel,
  workspaceRoot,
  workspaceName,
  projectRoots,
  onOpenThread,
  onNewThread,
  onDeleteThread,
  onRenameThread,
  onPinThread,
  onAddProject,
}: {
  search: string;
  threads: AgentThread[];
  activeThreadId: string | null;
  available: boolean;
  providerLabel: string;
  workspaceRoot: string | null;
  workspaceName: string;
  projectRoots: string[];
  onOpenThread: (threadId: string) => void;
  onNewThread: (cwd?: string | null) => void;
  onDeleteThread: (threadId: string) => void;
  onRenameThread: (threadId: string, name: string) => void;
  onPinThread: (threadId: string, pinned: boolean) => void;
  onAddProject: () => void;
}) {
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => new Set());
  const [menu, setMenu] = useState<{
    type: "thread" | "project";
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const locale = useUiLocale();
  const query = search.trim().toLowerCase();

  const providerFiltered = useMemo(() => {
    const seen = new Set<string>();
    return threads.filter((thread) => {
      if (seen.has(thread.id)) return false;
      seen.add(thread.id);
      const provider = (thread.provider ?? "").toLowerCase();
      const active = providerLabel.toLowerCase().includes("claude") ? "claude" : "codex";
      if (!provider) return true;
      if (active === "claude") return provider.includes("claude") || provider.includes("anthropic");
      return !provider.includes("claude") && !provider.includes("anthropic");
    });
  }, [providerLabel, threads]);

  const groups = useMemo(() => {
    const effectiveRoots = projectRoots.length > 0
      ? projectRoots
      : workspaceRoot
        ? [workspaceRoot]
        : [];
    const allGroups = groupAgentThreads(providerFiltered, effectiveRoots, workspaceName);
    if (!query) return allGroups;
    return allGroups
      .map((group) => {
        const projectMatches =
          group.label.toLowerCase().includes(query) ||
          (group.cwd ?? "").toLowerCase().includes(query);
        const matchingThreads = projectMatches
          ? group.threads
          : group.threads.filter(
              (thread) =>
                thread.title.toLowerCase().includes(query) ||
                thread.preview.toLowerCase().includes(query),
            );
        return { ...group, threads: matchingThreads };
      })
      .filter(
        (group) =>
          group.threads.length > 0 ||
          group.label.toLowerCase().includes(query) ||
          (group.cwd ?? "").toLowerCase().includes(query),
      );
  }, [providerFiltered, projectRoots, query, workspaceName, workspaceRoot]);

  const openThreadMenu = (event: ReactMouseEvent, thread: AgentThread) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ type: "thread", id: thread.id, x: event.clientX, y: event.clientY });
  };

  const openProjectMenu = (event: ReactMouseEvent, group: AgentProjectGroup) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ type: "project", id: group.key, x: event.clientX, y: event.clientY });
  };

  const toggleProject = (key: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderThread = (thread: AgentThread) => {
    const isActive = thread.id === activeThreadId;
    return (
      <div
        key={thread.id}
        className={`agent-thread-item ${isActive ? "is-selected" : ""}`}
        onContextMenu={(event) => openThreadMenu(event, thread)}
      >
        <button
          type="button"
          className="agent-thread-main"
          title={thread.title}
          onClick={() => onOpenThread(thread.id)}
        >
          <span className="agent-thread-icon">
            <ProviderIcon provider={providerLabel} size={17} plain />
          </span>
          <span className="agent-thread-copy">
            <span className="agent-thread-title">
              {thread.pinned && <i className="agent-thread-pin" aria-label="Pinned" />}
              {renamingId === thread.id ? (
                <input
                  className="agent-thread-rename"
                  autoFocus
                  value={renameValue}
                  onChange={(event) => setRenameValue(event.target.value)}
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      const next = renameValue.trim();
                      if (next) onRenameThread(thread.id, next);
                      setRenamingId(null);
                    } else if (event.key === "Escape") {
                      setRenamingId(null);
                    }
                  }}
                  onBlur={() => setRenamingId(null)}
                />
              ) : (
                <span>{thread.title || "New chat"}</span>
              )}
            </span>
            <span className="agent-thread-meta">
              {thread.status === "running"
                ? tr(locale, "Working")
                : thread.status === "needs_you"
                  ? tr(locale, "Needs you")
                  : thread.preview || "workspace"}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="icon-button agent-thread-more"
          aria-label={`Chat actions for ${thread.title}`}
          aria-haspopup="menu"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
            setMenu({
              type: "thread",
              id: thread.id,
              x: rect.right - 164,
              y: rect.bottom + 4,
            });
          }}
        >
          <MoreIcon size={11} />
        </button>
      </div>
    );
  };

  const menuThread = menu?.type === "thread" ? threads.find((thread) => thread.id === menu.id) ?? null : null;
  const menuProject = menu?.type === "project" ? groups.find((group) => group.key === menu.id) ?? null : null;

  return (
    <div className="codex-agent-sidebar">
      <div className="codex-projects-toolbar">
        <span>{tr(locale, "Projects")}</span>
        <button
          type="button"
          className="icon-button"
          aria-label={tr(locale, "Add project")}
          title={tr(locale, "Add project")}
          onClick={onAddProject}
        >
          <PlusIcon size={12} />
        </button>
      </div>

      {groups.length === 0 && (
        <div className="codex-project-empty">
          {available ? tr(locale, "No projects or chats match this view.") : `${providerLabel} ${tr(locale, "is unavailable. Check the local CLI.")}`}
        </div>
      )}

      {groups.map((group) => {
        const isCollapsed = collapsedProjects.has(group.key);
        return (
          <section
            className={`codex-project-group ${isCollapsed ? "is-collapsed" : ""}`}
            key={group.key}
            onContextMenu={(event) => openProjectMenu(event, group)}
          >
            <div className="codex-project-head">
              <button
                type="button"
                className="codex-project-toggle"
                onClick={() => toggleProject(group.key)}
                title={group.cwd ?? group.label}
                aria-expanded={!isCollapsed}
              >
                <ChevronIcon size={9} down={!isCollapsed} />
                <FolderTreeIcon open={!isCollapsed} size={14} />
                <ProviderIcon provider={providerLabel} size={17} className="codex-project-provider" />
                <span className="codex-project-name">{group.label}</span>
              </button>
              <span className="codex-project-count">{group.threads.length}</span>
              <button
                type="button"
                className="icon-button codex-project-new-chat"
                aria-label={`New chat in ${group.label}`}
                title={tr(locale, "New chat in this project")}
                onClick={(event) => {
                  event.stopPropagation();
                  onNewThread(group.cwd);
                }}
              >
                <PlusIcon size={11} />
              </button>
            </div>
            {!isCollapsed && (
              <div className="codex-project-threads">
                {group.threads.length === 0 && (
                  <div className="codex-project-empty">
                    {available ? tr(locale, "No chats in this project yet.") : `${providerLabel} ${tr(locale, "unavailable")}`}
                  </div>
                )}
                {group.threads.map(renderThread)}
              </div>
            )}
          </section>
        );
      })}

      <button type="button" className="codex-add-project" onClick={onAddProject}>
        <PlusIcon size={12} />
        <span>{tr(locale, "Add project")}</span>
      </button>

      {menu && (menuThread || menuProject) && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          ariaLabel={menuThread ? "Chat actions" : "Project actions"}
        >
          {menuThread && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  onOpenThread(menuThread.id);
                }}
              >
                <span className="context-menu-icon"><ChatIcon size={13} /></span>
                <span>{tr(locale, "Open chat")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  setRenameValue(menuThread.title);
                  setRenamingId(menuThread.id);
                }}
              >
                <span className="context-menu-icon"><EditIcon size={13} /></span>
                <span>{tr(locale, "Rename")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  onPinThread(menuThread.id, !menuThread.pinned);
                }}
              >
                <span className="context-menu-icon"><PinIcon size={13} /></span>
                <span>{menuThread.pinned ? tr(locale, "Unpin from top") : tr(locale, "Pin to top")}</span>
              </button>
              {menuThread.cwd && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    void navigator.clipboard?.writeText(menuThread.cwd ?? "").catch(() => {});
                  }}
                >
                  <span className="context-menu-icon"><CopyIcon size={13} /></span>
                  <span>{tr(locale, "Copy project path")}</span>
                </button>
              )}
              <span className="codex-context-separator" />
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                onClick={() => {
                  setMenu(null);
                  onDeleteThread(menuThread.id);
                }}
              >
                <span className="context-menu-icon"><TrashIcon size={13} /></span>
                <span>{tr(locale, "Delete chat")}</span>
              </button>
            </>
          )}
          {menuProject && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  onNewThread(menuProject.cwd);
                }}
              >
                <span className="context-menu-icon"><ChatIcon size={13} /></span>
                <span>{tr(locale, "New chat in project")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  onAddProject();
                }}
              >
                <span className="context-menu-icon"><PlusIcon size={13} /></span>
                <span>{tr(locale, "Add / open project…")}</span>
              </button>
              {menuProject.cwd && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    void navigator.clipboard?.writeText(menuProject.cwd ?? "").catch(() => {});
                  }}
                >
                  <span className="context-menu-icon"><CopyIcon size={13} /></span>
                  <span>Copy project path</span>
                </button>
              )}
            </>
          )}
        </ContextMenu>
      )}
    </div>
  );
}

function FleetSection({
  search,
  snapshot,
  settings,
  projectRoot,
  selectedRunId,
  selectedWorkerId,
  selectedBotId,
  onSelectWorker,
  onSelectBot,
  onAddProject,
  onSelectProject,
  onOpenSurface,
}: {
  search: string;
  snapshot: OrchestrateSnapshot | null;
  settings: OrchestrateSettings;
  projectRoot: string;
  selectedRunId: string | null;
  selectedWorkerId: string | null;
  selectedBotId: string | null;
  onSelectWorker: (runId: string, workerId: string) => void;
  onSelectBot: (botId: string) => void;
  onAddProject: () => void;
  onSelectProject: (root: string) => void;
  onOpenSurface: (surface: string, targetId?: string) => void;
}) {
  const locale = useUiLocale();
  const query = search.trim().toLowerCase();
  const activeRun: OrchestrateRun | null =
    snapshot?.runs.find((run) => run.id === selectedRunId) ??
    snapshot?.runs.find((run) => run.id === snapshot.activeRunId) ??
    snapshot?.runs[0] ??
    null;
  const workers = (activeRun?.workers ?? [])
    .map((worker) => ({
      id: worker.id,
      name: worker.name,
      provider: worker.provider,
      model: worker.model,
      status: worker.status,
      branch: worker.branch,
      note: worker.summary || `+${worker.additions} −${worker.deletions}`,
      active: worker.id === selectedWorkerId || worker.status === "running",
      needs: worker.status === "needs_you",
    }))
    .filter(
    (worker) =>
      !query ||
      worker.name.toLowerCase().includes(query) ||
      worker.branch.toLowerCase().includes(query) ||
      worker.status.toLowerCase().includes(query) ||
      agentProviderCompactLabel(worker.provider).toLowerCase().includes(query) ||
      agentProviderLabel(worker.provider).toLowerCase().includes(query),
  );
  const linkedFiles = (() => {
    const byFile = new Map<string, { file: string; name: string; owner: string; worktreeId?: string }>();
    for (const worker of activeRun?.workers ?? []) {
      for (const item of worker.transcript) {
        if (item.kind !== "fileChange") continue;
        for (const change of item.changes) {
          byFile.set(change.path, {
            file: change.path,
            name: change.path.split(/[\\/]/).pop() || change.path,
            owner: worker.id,
            worktreeId: snapshot?.worktrees.find(
              (worktree) => worktree.runId === activeRun?.id && worktree.workerId === worker.id,
            )?.id,
          });
        }
      }
    }
    return [...byFile.values()].slice(0, 5);
  })();
  const bots = settings.bots.filter(
    (bot) =>
      !query ||
      bot.name.toLowerCase().includes(query) ||
      bot.purpose.toLowerCase().includes(query),
  );
  const projects = settings.projectRoots.filter(
    (root) =>
      !query ||
      root.toLowerCase().includes(query) ||
      projectDisplayName(root).toLowerCase().includes(query),
  );
  const doneSteps = activeRun?.plan.filter((step) => step.status === "done").length ?? 0;
  const totalSteps = activeRun?.plan.length ?? 0;
  const progress = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : 0;
  const workerTone = (status: string, needs: boolean) => {
    if (needs || status === "needs_you") return "amber";
    if (status === "running" || status === "active") return "accent";
    if (status === "done") return "mint";
    return "muted";
  };
  return (
    <div className="fleet-list">
      <div className="fleet-subhead">
        <span>{tr(locale, "Projects")}</span>
        <button
          type="button"
          className="icon-button"
          aria-label={tr(locale, "Add project")}
          title={tr(locale, "Add project")}
          onClick={onAddProject}
        >
          <PlusIcon size={11} />
        </button>
      </div>
      <div className="fleet-projects">
        {projects.map((root) => {
          const active = projectPathKey(root) === projectPathKey(projectRoot);
          return (
            <button
              type="button"
              key={root}
              className={`fleet-project-row ${active ? "is-active" : ""}`}
              title={root}
              onClick={() => onSelectProject(root)}
            >
              <FolderTreeIcon size={14} />
              <span>
                <strong>{projectDisplayName(root)}</strong>
                <em>{root}</em>
              </span>
              {active && <CheckIcon size={11} />}
            </button>
          );
        })}
      </div>
      <button type="button" className="fleet-add-project" onClick={onAddProject}>
        <PlusIcon size={11} />
        {tr(locale, "Add project")}
      </button>
      <div className="fleet-subhead">
        <span>{tr(locale, "Bots")}</span>
        <button
          type="button"
          className="icon-button"
          aria-label={tr(locale, "New bot")}
          title={tr(locale, "New bot")}
          onClick={() => onOpenSurface("bots", "new")}
        >
          <PlusIcon size={11} />
        </button>
      </div>
      <div className="fleet-bots">
        {bots.map((bot) => {
          const items = snapshot?.botItems.filter((item) => item.botId === bot.id) ?? [];
          const working = items.filter((item) => item.status === "running").length;
          const waiting = items.filter((item) => item.status === "needs_you").length;
          return (
            <button
              type="button"
              key={bot.id}
              className={`fleet-bot-row ${bot.id === selectedBotId ? "is-active" : ""}`}
              onClick={() => {
                onSelectBot(bot.id);
                onOpenSurface("bots", bot.id);
              }}
            >
              <BotAvatar tone={(bot.avatarTone as "lead" | "scout") || "lead"} size={20} />
              <span className="fleet-bot-copy">
                <strong>{bot.name}</strong>
                <em>{bot.purpose || tr(locale, "No purpose yet")}</em>
              </span>
              <ProviderIcon provider={bot.provider} size={16} plain />
              {(working > 0 || waiting > 0) && (
                <span className={`fleet-bot-count ${waiting ? "is-warn" : ""}`}>
                  {waiting
                    ? trf(locale, "{count} needs you", { count: waiting })
                    : trf(locale, "{count} working", { count: working })}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="fleet-subhead fleet-subhead-lead">
        <span>{tr(locale, "Fleet")}</span>
        <span>{trf(locale, "{count} workers", { count: workers.length })}</span>
      </div>
      <button
        type="button"
        className="fleet-lead-card"
        onClick={() => onOpenSurface("fleet")}
      >
        <div className="fleet-lead-top">
          <BotAvatar tone="lead" size={21} />
          <span className="fleet-lead-name">Lumina Lead</span>
          <span className="fleet-running">
            {!activeRun
              ? tr(locale, "Idle")
              : activeRun.status === "paused"
                ? tr(locale, "Paused")
                : activeRun.status === "completed"
                  ? tr(locale, "Done")
                  : activeRun.status === "failed"
                    ? tr(locale, "Stopped")
                    : activeRun.status === "needs_you"
                      ? tr(locale, "Needs you")
                      : tr(locale, "Running")}
          </span>
        </div>
        <div className="fleet-lead-task">{activeRun?.title ?? tr(locale, "No active run")}</div>
        <div className="fleet-progress">
          <i style={{ width: `${progress}%` }} />
        </div>
      </button>
      <div className="fleet-workers">
        {workers.map((worker) => {
          const { status, branch, note, active, needs, provider, model } = worker;
          const agentLabel = agentProviderCompactLabel(provider);
          const agentTitle = model
            ? `${agentProviderLabel(provider)} · ${model}`
            : agentProviderLabel(provider);
          return (
            <button
              type="button"
              key={worker.id}
              className={`fleet-worker ${active ? "is-active" : ""} ${needs ? "needs-you" : ""}`}
              onClick={() => {
                if (activeRun) {
                  onSelectWorker(activeRun.id, worker.id);
                  onOpenSurface("chat", worker.id);
                }
              }}
            >
              <div className="fleet-worker-top">
                <span className="fleet-worker-id">{worker.id}</span>
                <span className="fleet-worker-name">{tr(locale, worker.name)}</span>
                <span className="fleet-worker-agent" title={agentTitle}>
                  <ProviderIcon provider={provider} size={13} plain />
                  <span>{agentLabel}</span>
                </span>
                <span className={`fleet-worker-status status-${workerTone(status, needs)}`}>
                  {tr(locale, status)}
                </span>
              </div>
              <div className="fleet-worker-sub">
                {branch} · {note}
              </div>
            </button>
          );
        })}
      </div>
      {activeRun && (
        <button
          type="button"
          className="fleet-add-worker"
          onClick={() => onOpenSurface("fleet", "add-worker")}
        >
          <PlusIcon size={11} />
          {tr(locale, "Add worker")}
        </button>
      )}
      <div className="fleet-linked">
        <div className="fleet-linked-head">
          <span>{tr(locale, "Linked files")}</span>
          <span className="fleet-linked-count">{linkedFiles.length}</span>
        </div>
        {linkedFiles.map((item) => (
          <button
            key={item.file}
            type="button"
            className="fleet-file-row"
            title={item.file}
            onClick={() => onOpenSurface("review", item.worktreeId)}
          >
            <FileGlyph name={item.name} />
            <span className="fleet-file-name">{item.name}</span>
            <em>{item.owner}</em>
          </button>
        ))}
        {linkedFiles.length === 0 && (
          <div className="fleet-file-row fleet-file-empty">
            <span>{tr(locale, "No file changes reported yet")}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export const Sidebar = memo(function Sidebar({
  mode,
  search,
  onSearchChange,
  demoMode,
  workspace,
  workspaceName,
  selectedDemoFile,
  selectedRealPath,
  onSelectDemoFile,
  onSelectRealFile,
  onOpenFileDialog,
  onOpenFolderDialog,
  onAddAgentProject,
  onToast,
  onOpenSettings,
  brightness,
  onBrightnessChange,
  agentThreads,
  agentProjectRoots,
  activeThreadId,
  agentAvailable,
  agentProviderLabel,
  onOpenAgentThread,
  onNewAgentThread,
  onDeleteAgentThread,
  onRenameAgentThread,
  onPinAgentThread,
  orchestrateSnapshot,
  orchestrateSettings,
  orchestrateProjectRoot,
  orchestrateProjectName,
  selectedOrchestrateRunId,
  selectedOrchestrateWorkerId,
  selectedOrchestrateBotId,
  onSelectOrchestrateWorker,
  onSelectOrchestrateBot,
  onAddOrchestrateProject,
  onSelectOrchestrateProject,
  onOpenOrchestrateSurface,
  leftCollapsed,
  onToggleLeft,
}: SidebarProps) {
  const locale = useUiLocale();
  const [brightnessOpen, setBrightnessOpen] = useState(false);
  const brightnessControlRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setBrightnessOpen(false);
  }, [mode]);

  const workspaceLabel =
    mode === "orchestrate"
      ? orchestrateProjectName
        ? `${orchestrateProjectName} / main`
        : tr(locale, "No project")
      : demoMode
        ? "Aurora / main"
        : workspace
          ? `${workspace.name} / main`
          : tr(locale, "No folder open");

  const contextText =
    mode === "code"
      ? workspace
        ? `${workspace.name} · main`
        : demoMode
          ? tr(locale, "Folder · main")
          : tr(locale, "Folder · none")
      : mode === "agent"
        ? trf(locale, "{count} chats · {provider}", {
            count: agentThreads.length,
            provider: agentProviderLabel,
          })
        : trf(locale, "Fleet · {count} worktrees", {
            count: orchestrateSnapshot?.worktrees.length ?? 0,
          });

  return (
    <aside className={`sidebar ${mode === "agent" ? "is-agent-mode" : ""}`} aria-label="Lumina sidebar" data-mode={mode}>
      <div
        className="side-header"
        onMouseDown={startWindowDrag}
        onDoubleClick={toggleMaximizeFromTitlebar}
      >
        <div className="traffic-lights" aria-label="Window controls">
          <button
            type="button"
            className="traffic-dot traffic-close"
            aria-label="Close window"
            onClick={() => void windowControl("close")}
          />
          <button
            type="button"
            className="traffic-dot traffic-minimize"
            aria-label="Minimize window"
            onClick={() => void windowControl("minimize")}
          />
          <button
            type="button"
            className="traffic-dot traffic-maximize"
            aria-label="Maximize window"
            onClick={() => void windowControl("maximize")}
          />
        </div>
        <span className="brand">Lumina</span>
        <div className="side-header-actions">
          <button
            type="button"
            className={`icon-button sidebar-toggle ${leftCollapsed ? "is-active" : ""}`}
            aria-label={leftCollapsed ? "Expand left sidebar" : "Collapse left sidebar"}
            title={leftCollapsed ? "Expand left sidebar" : "Collapse left sidebar"}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={onToggleLeft}
          >
            <PanelIcon size={15} />
          </button>
        </div>
      </div>

      {!leftCollapsed && (
        <>
          <label className="search-box">
            <SearchIcon size={12} />
            <input
              id="lumina-search-input"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={mode === "agent" ? tr(locale, "Search chats") : tr(locale, "Search")}
              spellCheck={false}
              autoComplete="off"
            />
            <kbd>⌘K</kbd>
          </label>

          <section className="side-section">
            <div className="section-head">
              {mode === "code" && (
                <>
                  <span className="section-title">{tr(locale, "Files")}</span>
                  <span className="section-workspace">{workspaceLabel}</span>
                  <div className="section-actions">
                    <button type="button" className="icon-button" aria-label={tr(locale, "Open file")} title={tr(locale, "Open file")} onClick={onOpenFileDialog}>
                      <PlusIcon size={11} />
                    </button>
                    <button type="button" className="icon-button" aria-label={tr(locale, "Open folder")} title={tr(locale, "Open folder")} onClick={onOpenFolderDialog}>
                      <FolderTreeIcon open size={12} />
                    </button>
                    <button type="button" className="icon-button" aria-label={tr(locale, "More file actions")} onClick={() => onToast("File actions: Ctrl+O open file, Ctrl+Shift+O open folder")}>
                      <MoreIcon size={11} />
                    </button>
                  </div>
                </>
              )}
              {mode === "orchestrate" && (
                <>
                  <span className="section-title">{tr(locale, "Fleet")}</span>
                  <span className="section-workspace">{workspaceLabel}</span>
                  <div className="section-actions">
                    <button type="button" className="icon-button" aria-label={tr(locale, "Add worker")} onClick={() => onOpenOrchestrateSurface("fleet", "add-worker")}>
                      <PlusIcon size={11} />
                    </button>
                    <button type="button" className="icon-button" aria-label={tr(locale, "More fleet actions")} onClick={() => onOpenOrchestrateSurface("worktrees")}>
                      <MoreIcon size={11} />
                    </button>
                  </div>
                </>
              )}
            </div>
            {mode !== "agent" && (
              <div className="section-body">
                {mode === "code" &&
                  (demoMode ? (
                    <DemoTrees search={search} selectedFile={selectedDemoFile} onSelectFile={onSelectDemoFile} />
                  ) : (
                    <RealTree
                      workspace={workspace}
                      search={search}
                      selectedPath={selectedRealPath}
                      onSelectFile={onSelectRealFile}
                      onOpenFolderDialog={onOpenFolderDialog}
                    />
                  ))}
                {mode === "orchestrate" && (
                  <FleetSection
                    search={search}
                    snapshot={orchestrateSnapshot}
                    settings={orchestrateSettings}
                    projectRoot={orchestrateProjectRoot}
                    selectedRunId={selectedOrchestrateRunId}
                    selectedWorkerId={selectedOrchestrateWorkerId}
                    selectedBotId={selectedOrchestrateBotId}
                    onSelectWorker={onSelectOrchestrateWorker}
                    onSelectBot={onSelectOrchestrateBot}
                    onAddProject={onAddOrchestrateProject}
                    onSelectProject={onSelectOrchestrateProject}
                    onOpenSurface={onOpenOrchestrateSurface}
                  />
                )}
              </div>
            )}
            {mode === "agent" && (
              <div className="section-body">
                <AgentChatsSection
                  search={search}
                  threads={agentThreads}
                  activeThreadId={activeThreadId}
                  available={agentAvailable}
                  providerLabel={agentProviderLabel}
                  workspaceRoot={workspace?.root ?? null}
                  workspaceName={workspace?.name ?? workspaceName}
                  projectRoots={agentProjectRoots}
                  onOpenThread={onOpenAgentThread}
                  onNewThread={onNewAgentThread}
                  onDeleteThread={onDeleteAgentThread}
                  onRenameThread={onRenameAgentThread}
                  onPinThread={onPinAgentThread}
                  onAddProject={onAddAgentProject}
                />
              </div>
            )}
          </section>

          <footer className="side-footer">
            <div className="side-footer-left">
              <button
                type="button"
                className="icon-button"
                data-sidebar-action="settings"
                aria-label={tr(locale, "Settings")}
                title={tr(locale, "Settings")}
                onClick={onOpenSettings}
              >
                <GearIcon size={14} />
              </button>
              <div className="brightness-control" ref={brightnessControlRef}>
                <button
                  type="button"
                  className={`icon-button ${brightnessOpen ? "is-active" : ""}`}
                  aria-label={tr(locale, "Brightness settings")}
                  title={tr(locale, "Brightness settings")}
                  aria-haspopup="menu"
                  aria-expanded={brightnessOpen}
                  onClick={() => setBrightnessOpen((open) => !open)}
                >
                  <SunIcon size={14} />
                </button>
                <FloatingPopover
                  open={brightnessOpen}
                  anchorRef={brightnessControlRef}
                  onDismiss={() => setBrightnessOpen(false)}
                  placement="top-start"
                  offset={8}
                  className="brightness-menu"
                  role="menu"
                  ariaLabel={tr(locale, "Brightness settings")}
                >
                  <div className="brightness-menu-head">
                    <span>{tr(locale, "Brightness")}</span>
                    <strong>{Math.round(brightness * 100)}%</strong>
                  </div>
                  <input
                    className="brightness-slider"
                    data-slider="brightness"
                    type="range"
                    min="80"
                    max="120"
                    step="1"
                    value={Math.round(brightness * 100)}
                    aria-label="Brightness"
                    style={{
                      ["--fill" as string]: `${Math.max(0, Math.min(100, ((Math.round(brightness * 100) - 80) / 40) * 100))}%`,
                    }}
                    onChange={(event) => onBrightnessChange(Number(event.target.value) / 100)}
                  />
                  <div className="brightness-presets">
                    {BRIGHTNESS_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className={Math.abs(brightness - preset.value) < 0.021 ? "is-active" : ""}
                        onClick={() => onBrightnessChange(preset.value)}
                      >
                        {tr(locale, preset.label)}
                      </button>
                    ))}
                  </div>
                </FloatingPopover>
              </div>
            </div>
            <div className="side-footer-right">
              <SoundBarsIcon size={13} />
              <span>{contextText}</span>
            </div>
          </footer>
        </>
      )}
    </aside>
  );
});
