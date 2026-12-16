import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { coreRequest, windowControl } from "../core/client";
import type { FileNode, WorkspaceSnapshot } from "../core/types";
import { AGENT_BOTS } from "../data/agent";
import { DEMO_TREE } from "../data/demo";
import { ORCHESTRATE_WORKERS } from "../data/orchestrate";
import type { AppMode, FileKind } from "../types";
import type { ResizeKind } from "../hooks/useResizableLayout";
import {
  BotAvatar,
  BotIcon,
  ChevronIcon,
  CodeIcon,
  FileGlyph,
  FilterIcon,
  FolderTreeIcon,
  GearIcon,
  MoreIcon,
  NodesIcon,
  PanelIcon,
  PlusIcon,
  SearchIcon,
  SlidersIcon,
  SoundBarsIcon,
  SunIcon,
} from "./Icons";
import { ResizeHandle } from "./ResizeHandle";

interface SidebarProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  search: string;
  onSearchChange: (value: string) => void;
  demoMode: boolean;
  workspace: WorkspaceSnapshot | null;
  selectedDemoFile: string | null;
  selectedRealPath: string | null;
  onSelectDemoFile: (name: string) => void;
  onSelectRealFile: (path: string) => void;
  onOpenFileDialog: () => void;
  onOpenFolderDialog: () => void;
  onToast: (message: string) => void;
  onStartResize: (kind: ResizeKind, event: ReactPointerEvent) => void;
  projectsExpanded: boolean;
  onToggleProjects: () => void;
  brightness: number;
  onBrightnessChange: (value: number) => void;
}

const NAV_ITEMS: Array<{
  label: string;
  icon: "bot" | "nodes" | "code";
  target: AppMode;
  count?: string;
}> = [
  { label: "Agents", icon: "bot", target: "agent", count: "6" },
  { label: "Fleet", icon: "nodes", target: "orchestrate", count: "3" },
  { label: "Code", icon: "code", target: "code" },
];

const BRIGHTNESS_PRESETS = [
  { label: "Dim", value: 0.9 },
  { label: "Standard", value: 1 },
  { label: "Bright", value: 1.1 },
] as const;

function NavIcon({ kind }: { kind: string }) {
  switch (kind) {
    case "bot":
      return <BotIcon size={14} />;
    case "nodes":
      return <NodesIcon size={14} />;
    case "code":
      return <CodeIcon size={14} />;
    default:
      return <CodeIcon size={14} />;
  }
}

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
    return <div className="tree-empty">No files match this view</div>;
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
        <span>No folder open</span>
        <button type="button" className="small-ghost-button" onClick={onOpenFolderDialog}>
          Open folder
        </button>
      </div>
    );
  }

  const rows = renderNodes(workspace.children, 0);
  if (rows.length === 0) {
    return <div className="tree-empty">No files match this view</div>;
  }
  return (
    <div className="tree-list" role="tree" aria-label="Workspace files">
      {rows}
    </div>
  );
}

function AgentsSection({ search }: { search: string }) {
  const query = search.trim().toLowerCase();
  const bots = query
    ? AGENT_BOTS.filter(
        (bot) =>
          bot.name.toLowerCase().includes(query) || bot.subtitle.toLowerCase().includes(query),
      )
    : AGENT_BOTS;
  return (
    <div className="agents-list">
      {bots.map((bot, index) => (
        <div key={bot.id} className="agent-block">
          <button type="button" className={`agent-row ${index === 0 && !query ? "is-selected" : ""}`}>
            <BotAvatar tone={bot.tone} size={27} dot={bot.dot} />
            <span className="agent-main">
              <span className="agent-name">{bot.name}</span>
              <span className="agent-sub">{bot.subtitle}</span>
            </span>
            <span className="agent-meta">
              {bot.time && <span>{bot.time}</span>}
              {bot.tail && <span className={bot.tail.startsWith("↻") ? "agent-working" : ""}>{bot.tail}</span>}
            </span>
          </button>
          {bot.children && !query && (
            <div className="agent-children">
              {bot.children.map((child) => (
                <button key={child.label} type="button" className="agent-child">
                  <i className={`agent-child-dot ${child.tone === "active" ? "is-active" : ""}`} />
                  <span className="agent-child-label">{child.label}</span>
                  <span className="agent-child-meta">{child.meta}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {bots.length === 0 && <div className="tree-empty">No agents match</div>}
    </div>
  );
}

function FleetSection({
  search,
  onOpenDemoFile,
}: {
  search: string;
  onOpenDemoFile: (name: string) => void;
}) {
  const query = search.trim().toLowerCase();
  const workers = query
    ? ORCHESTRATE_WORKERS.filter(
        (worker) =>
          worker.name.toLowerCase().includes(query) ||
          worker.branch.toLowerCase().includes(query) ||
          worker.status.toLowerCase().includes(query),
      )
    : ORCHESTRATE_WORKERS;
  return (
    <div className="fleet-list">
      <div className="fleet-lead-card">
        <div className="fleet-lead-top">
          <BotAvatar tone="lead" size={21} />
          <span className="fleet-lead-name">Lumina Lead</span>
          <span className="fleet-running">Running</span>
        </div>
        <div className="fleet-lead-task">Fix expired session handling</div>
        <div className="fleet-progress">
          <i style={{ width: "50%" }} />
        </div>
      </div>
      {workers.map((worker) => (
        <div
          key={worker.id}
          className={`fleet-worker ${worker.active ? "is-active" : ""} ${worker.needs ? "needs-you" : ""}`}
        >
          <div className="fleet-worker-top">
            <span className="fleet-worker-id">{worker.id}</span>
            <span className="fleet-worker-name">{worker.name}</span>
            <span className={`fleet-worker-status status-${worker.tone}`}>{worker.status}</span>
          </div>
          <div className="fleet-worker-sub">
            {worker.branch} · {worker.note}
          </div>
        </div>
      ))}
      <button type="button" className="fleet-add-worker">
        <PlusIcon size={11} />
        Add worker
      </button>
      <div className="fleet-linked">
        <div className="fleet-linked-head">
          <span>Linked files</span>
          <span className="fleet-linked-count">Flow 3</span>
        </div>
        {[
          ["auth.controller.ts", "W1"],
          ["session.ts", "W1"],
          ["auth.test.ts", "W2"],
        ].map(([file, owner]) => (
          <button key={file} type="button" className="fleet-file-row" onClick={() => onOpenDemoFile(file)}>
            <FileGlyph name={file} />
            <span>{file}</span>
            <em>{owner}</em>
          </button>
        ))}
      </div>
    </div>
  );
}

export const Sidebar = memo(function Sidebar({
  mode,
  onModeChange,
  search,
  onSearchChange,
  demoMode,
  workspace,
  selectedDemoFile,
  selectedRealPath,
  onSelectDemoFile,
  onSelectRealFile,
  onOpenFileDialog,
  onOpenFolderDialog,
  onToast,
  onStartResize,
  projectsExpanded,
  onToggleProjects,
  brightness,
  onBrightnessChange,
}: SidebarProps) {
  const [brightnessOpen, setBrightnessOpen] = useState(false);
  const brightnessControlRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!brightnessOpen) return;
    const close = (event: PointerEvent) => {
      if (!brightnessControlRef.current?.contains(event.target as Node)) setBrightnessOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [brightnessOpen]);

  useEffect(() => {
    setBrightnessOpen(false);
  }, [mode]);

  const workspaceLabel = demoMode
    ? "Aurora / main"
    : workspace
      ? `${workspace.name} / main`
      : "No folder open";

  const contextText =
    mode === "code"
      ? workspace
        ? `${workspace.name} · main`
        : demoMode
          ? "Folder · main"
          : "Folder · none"
      : mode === "agent"
        ? "Scout · Folder"
        : "Fleet · 3 worktrees";

  const startWindowDrag = (event: ReactMouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    void windowControl("drag");
  };

  return (
    <aside className="sidebar" aria-label="Lumina sidebar">
      <div className="side-header" onMouseDown={startWindowDrag}>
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
        <button type="button" className="icon-button panel-toggle" aria-label="Toggle panel" onMouseDown={(e) => e.stopPropagation()} onClick={() => onToast("Sidebar layout is locked to the LUMINA reference")}>
          <PanelIcon size={15} />
        </button>
      </div>

      <label className="search-box">
        <SearchIcon size={12} />
        <input
          id="lumina-search-input"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search"
          spellCheck={false}
          autoComplete="off"
        />
        <kbd>⌘K</kbd>
      </label>

      <nav className="nav-list" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const active = item.target === mode;
          return (
            <button
              key={item.label}
              type="button"
              className={`nav-row ${active ? "is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => onModeChange(item.target)}
            >
              <NavIcon kind={item.icon} />
              <span>{item.label}</span>
              {item.count && <em>{item.count}</em>}
            </button>
          );
        })}
      </nav>

      <section className="side-section">
        <div className="section-head">
          {mode === "code" && (
            <>
              <span className="section-title">Files</span>
              <span className="section-workspace">{workspaceLabel}</span>
              <div className="section-actions">
                <button type="button" className="icon-button" aria-label="Open file" onClick={onOpenFileDialog}>
                  <PlusIcon size={11} />
                </button>
                <button type="button" className="icon-button" aria-label="More file actions" onClick={() => onToast("File actions: Ctrl+O open file, Ctrl+Shift+O open folder")}>
                  <MoreIcon size={11} />
                </button>
              </div>
            </>
          )}
          {mode === "agent" && (
            <>
              <span className="section-title">Agents</span>
              <div className="section-actions">
                <button type="button" className="icon-button" aria-label="Focus agent search" onClick={() => document.getElementById("lumina-search-input")?.focus()}>
                  <SearchIcon size={11} />
                </button>
                <button type="button" className="icon-button" aria-label="Filter agents" onClick={() => onToast("Agents are filtered by priority")}>
                  <FilterIcon size={11} />
                </button>
                <button type="button" className="icon-button" aria-label="New agent" onClick={() => onToast("Agent creation is coming through the plugin host")}>
                  <PlusIcon size={11} />
                </button>
              </div>
            </>
          )}
          {mode === "orchestrate" && (
            <>
              <span className="section-title">Fleet</span>
              <span className="section-workspace">Aurora / main</span>
              <div className="section-actions">
                <button type="button" className="icon-button" aria-label="Add worker" onClick={() => onToast("Worker slots are ready for the next orchestration task")}>
                  <PlusIcon size={11} />
                </button>
                <button type="button" className="icon-button" aria-label="More fleet actions" onClick={() => onToast("Fleet actions: Pause all, Review plan")}>
                  <MoreIcon size={11} />
                </button>
              </div>
            </>
          )}
        </div>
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
          {mode === "agent" && <AgentsSection search={search} />}
          {mode === "orchestrate" && (
            <FleetSection
              search={search}
              onOpenDemoFile={(name) => {
                onSelectDemoFile(name);
                onModeChange("code");
              }}
            />
          )}
        </div>
      </section>

      <section className="projects-section">
        <ResizeHandle
          kind="projects"
          direction="vertical"
          onStart={onStartResize}
          title="Resize Projects section"
        />
        <button type="button" className="projects-header" onClick={onToggleProjects}>
          <ChevronIcon size={10} down={projectsExpanded} />
          <span>Projects</span>
          <div className="projects-actions">
            <SlidersIcon size={12} />
            <PlusIcon size={12} />
          </div>
        </button>
        {projectsExpanded && (
          <div className="projects-list">
            {[
              ["Aurora", "main"],
              ["Aurora Docs", "docs/v4"],
              ["API Sandbox", "sandbox"],
            ].map(([name, branch]) => (
              <button key={name} type="button" className="project-row">
                <span className="project-dot" />
                <span className="project-name">{name}</span>
                <span className="project-branch">{branch}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <footer className="side-footer">
        <div className="side-footer-left">
          <button
            type="button"
            className="icon-button"
            aria-label="Settings"
            title="Settings"
            onClick={() => onToast("Settings are stored by the Rust core")}
          >
            <GearIcon size={14} />
          </button>
          <div className="brightness-control" ref={brightnessControlRef}>
            <button
              type="button"
              className={`icon-button ${brightnessOpen ? "is-active" : ""}`}
              aria-label="Brightness settings"
              title="Brightness settings"
              aria-haspopup="menu"
              aria-expanded={brightnessOpen}
              onClick={() => setBrightnessOpen((open) => !open)}
            >
              <SunIcon size={14} />
            </button>
            {brightnessOpen && (
              <div className="brightness-menu" role="menu" aria-label="Brightness settings">
                <div className="brightness-menu-head">
                  <span>Brightness</span>
                  <strong>{Math.round(brightness * 100)}%</strong>
                </div>
                <input
                  className="brightness-slider"
                  type="range"
                  min="80"
                  max="120"
                  step="1"
                  value={Math.round(brightness * 100)}
                  aria-label="Brightness"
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
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="side-footer-right">
          <SoundBarsIcon size={13} />
          <span>{contextText}</span>
        </div>
      </footer>
    </aside>
  );
});

