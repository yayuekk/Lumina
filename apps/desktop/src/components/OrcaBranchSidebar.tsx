import { useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type {
  BotProfile,
  BotWorkItem,
  GitWorktreeEntry,
  OrchestrateRun,
  OrchestrateTopic,
  OrchestrateWorktree,
} from "../core/types";
import type { BotTone } from "../types";
import { agentProviderLabel, normalizeAgentProvider } from "../agentProviders";
import type { UiLocale } from "../i18n";
import { tr, trf, useUiLocale } from "../i18n";
import { ContextMenu } from "./ContextMenu";
import {
  BotAvatar,
  ChatIcon,
  CodeIcon,
  CopyIcon,
  EditIcon,
  ExternalIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderTreeIcon,
  GitIcon,
  MoreIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ProviderIcon,
  SearchIcon,
  TerminalIcon,
  TrashIcon,
} from "./Icons";

export interface OrcaGitInfo {
  available: boolean;
  branch: string;
  changedFiles?: number;
  additions?: number;
  deletions?: number;
  branches?: string[];
  localBranches?: string[];
  worktrees?: GitWorktreeEntry[];
}

export interface OrcaBranchItem {
  key: string;
  projectRoot: string;
  projectName: string;
  branchName: string;
  branchDetail: string;
  path: string;
  worktreeId: string | null;
  isPrimary: boolean;
  isGit: boolean;
  isExternal: boolean;
  changedFiles: number;
  additions: number;
  deletions: number;
  sessions: OrchestrateTopic[];
}

export interface OrcaProjectGroup {
  root: string;
  name: string;
  isGit: boolean;
  branches: OrcaBranchItem[];
}

export interface BuildOrcaProjectsInput {
  projectRoots: string[];
  worktrees: OrchestrateWorktree[];
  topics: OrchestrateTopic[];
  gitInfoByRoot: Record<string, OrcaGitInfo>;
  locale: UiLocale;
}

const BOT_TONES: BotTone[] = [
  "scout",
  "lumina",
  "lead",
  "ci",
  "review",
  "release",
  "standup",
  "docs",
];

function botTone(value: string): BotTone {
  return BOT_TONES.includes(value as BotTone) ? (value as BotTone) : "lead";
}

export function orcaPathKey(value: string | null | undefined): string {
  return (value ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function orcaProjectName(root: string): string {
  const clean = root.replace(/[\\/]+$/, "");
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || clean || "Workspace";
}

function gitWorktreeBranchName(
  entry: GitWorktreeEntry,
  fallback: string,
  locale: UiLocale,
): string {
  if (entry.detached) {
    const head = entry.head.trim().slice(0, 7);
    return head
      ? trf(locale, "Detached at {head}", { head })
      : tr(locale, "Detached HEAD");
  }
  return entry.branch.trim() || fallback || tr(locale, "Unknown branch");
}

export function buildOrcaProjectGroups({
  projectRoots,
  worktrees,
  topics,
  gitInfoByRoot,
  locale,
}: BuildOrcaProjectsInput): OrcaProjectGroup[] {
  const roots: string[] = [];
  const rootKeys = new Set<string>();
  for (const raw of projectRoots) {
    const root = (raw ?? "").trim();
    const key = orcaPathKey(root);
    if (!root || !key || rootKeys.has(key)) continue;
    rootKeys.add(key);
    roots.push(root);
  }

  // A linked worktree becomes part of the Git repository that owns it instead
  // of rendering a second project row when a workspace points at that checkout.
  const groups: OrcaProjectGroup[] = [];
  const groupByEffectiveRoot = new Map<string, OrcaProjectGroup>();
  for (const candidateRoot of roots) {
    const info = gitInfoByRoot[orcaPathKey(candidateRoot)];
    const mainEntry = info?.worktrees?.find((entry) => entry.isMain && !entry.bare);
    const effectiveRoot = mainEntry?.path?.trim() || candidateRoot;
    const effectiveKey = orcaPathKey(effectiveRoot);
    if (!effectiveKey || groupByEffectiveRoot.has(effectiveKey)) continue;

    const gitEntries = info?.worktrees ?? [];
    const mainGit = gitEntries.find((entry) => entry.isMain && !entry.bare) ?? null;
    const root = mainGit?.path?.trim() || effectiveRoot;
    const rootKey = orcaPathKey(root);
    const name = orcaProjectName(root);
    const isGit = Boolean(info?.available) || gitEntries.length > 0;
    const primaryPath = mainGit?.path?.trim() || root;
    const primaryBranchName = mainGit
      ? gitWorktreeBranchName(mainGit, info?.branch || "", locale)
      : info?.branch || "main";

    const primary: OrcaBranchItem = {
      key: `project:${rootKey}`,
      projectRoot: root,
      projectName: name,
      branchName: isGit
        ? primaryBranchName || tr(locale, "Primary workspace")
        : tr(locale, "Whole folder"),
      branchDetail: isGit ? tr(locale, "Primary workspace") : name,
      path: primaryPath,
      worktreeId: null,
      isPrimary: true,
      isGit,
      isExternal: false,
      changedFiles: info?.changedFiles ?? 0,
      additions: info?.additions ?? 0,
      deletions: info?.deletions ?? 0,
      sessions: [],
    };

    const knownPaths = new Set<string>([
      rootKey,
      orcaPathKey(candidateRoot),
      orcaPathKey(primaryPath),
      ...gitEntries.map((entry) => orcaPathKey(entry.path)).filter(Boolean),
    ]);
    const matchingManaged = worktrees.filter((worktree) => {
      if (worktree.isMain) return false;
      const pathKey = orcaPathKey(worktree.path);
      const repoKey = orcaPathKey(worktree.repoRoot);
      return knownPaths.has(pathKey) || knownPaths.has(repoKey) || repoKey === rootKey;
    });
    const managedByPath = new Map<string, OrchestrateWorktree>();
    for (const worktree of matchingManaged) {
      const pathKey = orcaPathKey(worktree.path);
      if (pathKey && !managedByPath.has(pathKey)) managedByPath.set(pathKey, worktree);
    }

    const branches: OrcaBranchItem[] = [primary];
    const seenPaths = new Set<string>([orcaPathKey(primaryPath)]);
    const seenManagedIds = new Set<string>();

    // Git is the source of truth for every checkout in this repository,
    // including worktrees created outside LUMINA or by another tool.
    for (const entry of gitEntries) {
      if (entry.isMain || entry.bare) continue;
      const path = entry.path.trim();
      const pathKey = orcaPathKey(path);
      if (!path || !pathKey || seenPaths.has(pathKey)) continue;
      seenPaths.add(pathKey);
      const managed = managedByPath.get(pathKey) ?? null;
      if (managed) seenManagedIds.add(managed.id);
      const managedName = managed?.name?.trim() || "";
      const folderName = orcaProjectName(path);
      const fallback = managed?.branch || info?.branch || "main";
      const branchName = gitWorktreeBranchName(entry, fallback, locale);
      const detail =
        managedName && managedName !== branchName
          ? managedName
          : folderName && folderName !== branchName
            ? folderName
            : tr(locale, "Git worktree");
      branches.push({
        key: managed ? `worktree:${managed.id}` : `gitworktree:${pathKey}`,
        projectRoot: root,
        projectName: name,
        branchName,
        branchDetail: detail,
        path,
        worktreeId: managed?.id ?? null,
        isPrimary: false,
        isGit: true,
        isExternal: !managed,
        changedFiles: managed?.changedFiles ?? 0,
        additions: managed?.additions ?? 0,
        deletions: managed?.deletions ?? 0,
        sessions: [],
      });
    }

    // Keep LUMINA-managed worktrees visible even when Git inspection is
    // temporarily unavailable or the checkout lives on a remote machine.
    for (const managed of matchingManaged) {
      if (seenManagedIds.has(managed.id)) continue;
      const pathKey = orcaPathKey(managed.path);
      if (pathKey && seenPaths.has(pathKey)) continue;
      seenManagedIds.add(managed.id);
      if (pathKey) seenPaths.add(pathKey);
      branches.push({
        key: `worktree:${managed.id}`,
        projectRoot: root,
        projectName: name,
        branchName: managed.branch || managed.name || tr(locale, "Worktree"),
        branchDetail:
          managed.name && managed.name !== managed.branch
            ? managed.name
            : tr(locale, "Worktree"),
        path: managed.path,
        worktreeId: managed.id,
        isPrimary: false,
        isGit: true,
        isExternal: false,
        changedFiles: managed.changedFiles ?? 0,
        additions: managed.additions ?? 0,
        deletions: managed.deletions ?? 0,
        sessions: [],
      });
    }

    const group: OrcaProjectGroup = { root, name, isGit, branches };
    groups.push(group);
    groupByEffectiveRoot.set(effectiveKey, group);
  }

  const branchByKey = new Map<string, OrcaBranchItem>();
  const branchByWorktreeId = new Map<string, OrcaBranchItem>();
  const branchByPath = new Map<string, OrcaBranchItem>();
  const primaryByProject = new Map<string, OrcaBranchItem>();
  for (const group of groups) {
    for (const branch of group.branches) {
      branchByKey.set(branch.key, branch);
      if (branch.worktreeId) branchByWorktreeId.set(branch.worktreeId, branch);
      const pathKey = orcaPathKey(branch.path);
      if (pathKey && !branchByPath.has(pathKey)) branchByPath.set(pathKey, branch);
      if (branch.isPrimary) primaryByProject.set(orcaPathKey(branch.projectRoot), branch);
    }
  }

  // A worktree can carry a linked Topic. Prefer the newest linked worktree so
  // creating a worktree from a Topic moves that chat to the new worktree.
  const linkedWorktreeByTopic = new Map<string, OrchestrateWorktree>();
  for (const worktree of worktrees) {
    if (!worktree.topicId) continue;
    const previous = linkedWorktreeByTopic.get(worktree.topicId);
    if (!previous || worktree.createdAt > previous.createdAt) {
      linkedWorktreeByTopic.set(worktree.topicId, worktree);
    }
  }

  for (const topic of topics) {
    const topicPath = orcaPathKey(topic.projectRoot);
    let branch: OrcaBranchItem | undefined;
    const linkedWorktree = linkedWorktreeByTopic.get(topic.id);
    if (linkedWorktree) branch = branchByWorktreeId.get(linkedWorktree.id);
    if (!branch && topicPath) branch = branchByPath.get(topicPath);
    if (!branch && topicPath) branch = primaryByProject.get(topicPath);
    if (!branch && !topicPath && groups.length === 1) {
      branch = groups[0]?.branches.find((item) => item.isPrimary);
    }
    if (branch) branch.sessions.push(topic);
  }

  for (const branch of branchByKey.values()) {
    branch.sessions.sort(
      (left, right) =>
        (right.lastActiveAt ?? right.updatedAt) - (left.lastActiveAt ?? left.updatedAt),
    );
  }

  return groups;
}

interface OrcaBranchSidebarProps {
  projects: OrcaProjectGroup[];
  bots: BotProfile[];
  botItems: BotWorkItem[];
  runs: OrchestrateRun[];
  selectedBotId: string | null;
  selectedBranchKey: string | null;
  selectedTopicId: string | null;
  selectedProjectRoot: string;
  onSelectProject: (root: string) => void;
  onSelectBranch: (branch: OrcaBranchItem) => void;
  onSelectSession: (branch: OrcaBranchItem, topicId: string) => void;
  onSelectBot: (botId: string) => void;
  onOpenBot: (botId: string) => void;
  onOpenBots: () => void;
  onCreateBot: () => void;
  onUpdateBot: (bot: BotProfile) => void;
  onDeleteBot: (botId: string) => void;
  onRunBot: (bot: BotProfile) => void | Promise<void>;
  onImportProject: () => void | Promise<void>;
  onNewBranch: (projectRoot: string) => void;
  onNewChatInProject: (projectRoot: string) => void | Promise<void>;
  onNewChatInBranch: (branch: OrcaBranchItem) => void | Promise<void>;
  onPinProject: (projectRoot: string) => void | Promise<void>;
  onRemoveProject: (projectRoot: string) => void | Promise<void>;
  onHandProjectToBot: (projectRoot: string) => void | Promise<void>;
  onRemoveWorktree: (branch: OrcaBranchItem) => void | Promise<void>;
  onMergeWorktree: (branch: OrcaBranchItem) => void | Promise<void>;
  onOpenTerminal: (path: string) => void | Promise<void>;
  onOpenWorkspace: (path: string) => void | Promise<void>;
  onOpenReview: (worktreeId: string | null) => void;
  onCopyText: (text: string, message: string) => void | Promise<void>;
}

type SidebarMenu =
  | { kind: "project"; x: number; y: number; project: OrcaProjectGroup }
  | { kind: "branch"; x: number; y: number; project: OrcaProjectGroup; branch: OrcaBranchItem }
  | { kind: "bot"; x: number; y: number; bot: BotProfile };

function botStatusLabel(
  bot: BotProfile,
  items: BotWorkItem[],
  runs: OrchestrateRun[],
): { label: string; tone: "paused" | "needs" | "working" | "ready" } {
  if (!bot.enabled) return { label: "Paused", tone: "paused" };
  if (items.some((item) => item.status === "needs_you")) {
    return { label: "Needs you", tone: "needs" };
  }
  if (
    items.some((item) => item.status === "running") ||
    runs.some((run) =>
      run.workers.some((worker) => worker.name === bot.name && worker.status === "running"),
    )
  ) {
    return { label: "Working", tone: "working" };
  }
  return { label: "Ready", tone: "ready" };
}

export function OrcaBranchSidebar({
  projects,
  bots,
  botItems,
  runs,
  selectedBotId,
  selectedBranchKey,
  selectedTopicId,
  selectedProjectRoot,
  onSelectProject,
  onSelectBranch,
  onSelectSession,
  onSelectBot,
  onOpenBot,
  onOpenBots,
  onCreateBot,
  onUpdateBot,
  onDeleteBot,
  onRunBot,
  onImportProject,
  onNewBranch,
  onNewChatInProject,
  onNewChatInBranch,
  onPinProject,
  onRemoveProject,
  onHandProjectToBot,
  onRemoveWorktree,
  onMergeWorktree,
  onOpenTerminal,
  onOpenWorkspace,
  onOpenReview,
  onCopyText,
}: OrcaBranchSidebarProps) {
  const locale = useUiLocale();
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<SidebarMenu | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const needle = query.trim().toLowerCase();

  const filteredProjects = useMemo(() => {
    if (!needle) return projects;
    return projects
      .map((project) => {
        const projectMatches = `${project.name} ${project.root}`.toLowerCase().includes(needle);
        const branches = projectMatches
          ? project.branches
          : project.branches.filter((branch) =>
              `${branch.branchName} ${branch.branchDetail} ${branch.path} ${branch.sessions
                .map((session) => session.title)
                .join(" ")}`
                .toLowerCase()
                .includes(needle),
            );
        return { ...project, branches };
      })
      .filter((project) => project.branches.length > 0);
  }, [needle, projects]);

  const filteredBots = useMemo(() => {
    if (!needle) return bots;
    return bots.filter((bot) =>
      `${bot.name} ${bot.purpose} ${bot.provider}`.toLowerCase().includes(needle),
    );
  }, [bots, needle]);

  const showBots = !needle || filteredBots.length > 0;
  const selectedProjectKey = orcaPathKey(selectedProjectRoot);
  const activeBotId = selectedBotId || bots[0]?.id || null;

  const openMenuFromButton = (
    event: ReactMouseEvent<HTMLButtonElement>,
    build: (x: number, y: number) => SidebarMenu,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu(build(rect.left, rect.bottom + 4));
  };

  const openMenuAt = (
    event: ReactMouseEvent,
    build: (x: number, y: number) => SidebarMenu,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu(build(event.clientX, event.clientY));
  };

  const runMenuAction = (action: () => void | Promise<void>) => {
    setMenu(null);
    void action();
  };

  return (
    <div className="orca-branch-sidebar">
      <div className="orca-branches-top">
        <div className="orca-branches-search">
          <SearchIcon size={12} />
          <input
            ref={searchInputRef}
            className="orch-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={tr(locale, "Search projects, worktrees, bots…")}
            aria-label={tr(locale, "Search projects, worktrees, and bots")}
          />
        </div>
      </div>

      {showBots ? (
        <section className="orca-bots-section" data-orca-bots-section="true">
          <div className="orca-side-section-head">
            <span>{tr(locale, "Bots")}</span>
            <div className="orca-side-section-actions">
              <button
                type="button"
                className="orca-section-icon-button"
                data-orca-bots-search="true"
                title={tr(locale, "Search bots")}
                aria-label={tr(locale, "Search bots")}
                onClick={() => {
                  setQuery("");
                  window.requestAnimationFrame(() => searchInputRef.current?.focus());
                }}
              >
                <SearchIcon size={12} />
              </button>
              <button
                type="button"
                className="orca-section-icon-button"
                data-orca-bots-add="true"
                title={tr(locale, "New bot")}
                aria-label={tr(locale, "New bot")}
                onClick={() => onCreateBot()}
              >
                <PlusIcon size={12} />
              </button>
            </div>
          </div>

          <div className="orca-bots-list">
            {filteredBots.length === 0 ? (
              <button
                type="button"
                className="orca-bots-empty"
                data-orca-bots-empty="true"
                onClick={() => onCreateBot()}
              >
                <BotAvatar tone="lead" size={24} />
                <span>
                  <strong>{tr(locale, "No bots yet")}</strong>
                  <em>{tr(locale, "Create a bot for recurring work and inbox tasks.")}</em>
                </span>
                <PlusIcon size={12} />
              </button>
            ) : (
              filteredBots.map((bot) => {
                const active = bot.id === activeBotId;
                const status = botStatusLabel(bot, botItems, runs);
                const providerLabel = agentProviderLabel(normalizeAgentProvider(bot.provider));
                return (
                  <div
                    key={bot.id}
                    className={`orca-bot-group ${active ? "is-active" : ""}`}
                  >
                    <button
                      type="button"
                      className={`orca-bot-row ${active ? "is-active" : ""}`}
                      data-orca-bot-row={bot.id}
                      title={bot.purpose || bot.name}
                      onClick={() => onSelectBot(bot.id)}
                      onDoubleClick={() => onOpenBot(bot.id)}
                      onContextMenu={(event) =>
                        openMenuAt(event, (x, y) => ({ kind: "bot", x, y, bot }))
                      }
                    >
                      <BotAvatar tone={botTone(bot.avatarTone)} size={24} />
                      <span className="orca-bot-copy">
                        <strong>{bot.name}</strong>
                        <em>{bot.purpose || tr(locale, "No purpose yet")}</em>
                      </span>
                      <span className="orca-bot-tail">
                        <ProviderIcon
                          provider={bot.provider}
                          label={providerLabel}
                          size={12}
                          plain
                        />
                        <i className={`orca-bot-status status-${status.tone}`} />
                      </span>
                    </button>
                    {active ? (
                      <button
                        type="button"
                        className="orca-bot-main-chat"
                        data-orca-bot-main-chat={bot.id}
                        onClick={() => onOpenBot(bot.id)}
                      >
                        <ChatIcon size={11} />
                        <span>{tr(locale, "Main chat")}</span>
                        <em>{tr(locale, status.label)}</em>
                      </button>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </section>
      ) : null}

      <div className="orca-projects-head">
        <span>{tr(locale, "Projects")}</span>
        <div className="orca-side-section-actions">
          <button
            type="button"
            className="small-button is-accent orca-import-project"
            data-orca-import-project="true"
            onClick={() => void onImportProject()}
            title={tr(locale, "Import project")}
          >
            <PlusIcon size={11} />
            {tr(locale, "Import project")}
          </button>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="orca-branch-sidebar-empty">
          <FolderTreeIcon size={22} />
          <strong>{tr(locale, "No projects yet")}</strong>
          <span>{tr(locale, "Import a folder to start a whole workspace.")}</span>
          <button
            type="button"
            className="small-button is-accent orca-import-project"
            data-orca-import-project="empty"
            onClick={() => void onImportProject()}
          >
            <PlusIcon size={11} />
            {tr(locale, "Import project")}
          </button>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="orca-branch-sidebar-empty is-compact">
          <SearchIcon size={18} />
          <strong>{tr(locale, "No matches")}</strong>
          <span>{tr(locale, "Try a project, worktree, or chat name.")}</span>
        </div>
      ) : (
        <div className="orca-project-scroll">
          {filteredProjects.map((project) => {
            const isSelectedProject = orcaPathKey(project.root) === selectedProjectKey;
            return (
              <section
                className={`orca-project-group ${isSelectedProject ? "is-selected" : ""}`}
                key={project.root}
                data-orca-project={project.root}
              >
                <header
                  className="orca-project-head"
                  onContextMenu={(event) =>
                    openMenuAt(event, (x, y) => ({ kind: "project", x, y, project }))
                  }
                >
                  <button
                    type="button"
                    className="orca-project-button"
                    onClick={() => onSelectProject(project.root)}
                    title={project.root}
                  >
                    <FolderIcon size={13} />
                    <span className="orca-project-copy">
                      <strong>{project.name}</strong>
                      <em>
                        {project.isGit
                          ? project.branches.length === 1
                            ? trf(locale, "{count} worktree", { count: project.branches.length })
                            : trf(locale, "{count} worktrees", { count: project.branches.length })
                          : tr(locale, "Whole workspace")}
                      </em>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="square-icon-button orca-project-new-branch"
                    data-orca-new-worktree={project.root}
                    title={tr(locale, "New worktree")}
                    aria-label={tr(locale, "New worktree")}
                    onClick={(event) => {
                      event.stopPropagation();
                      onNewBranch(project.root);
                    }}
                  >
                    <PlusIcon size={11} />
                  </button>
                  <button
                    type="button"
                    className="square-icon-button orca-project-more"
                    data-orca-project-more={project.root}
                    title={tr(locale, "Project actions")}
                    aria-label={tr(locale, "Project actions")}
                    onClick={(event) =>
                      openMenuFromButton(event, (x, y) => ({
                        kind: "project",
                        x,
                        y,
                        project,
                      }))
                    }
                  >
                    <MoreIcon size={12} />
                  </button>
                </header>
                <div className="orca-branch-list">
                  {project.branches.map((branch) => {
                    const active = branch.key === selectedBranchKey;
                    const agentCount = branch.sessions.length;
                    return (
                      <div
                        key={branch.key}
                        role="button"
                        tabIndex={0}
                        className={`orca-branch-card ${active ? "is-active" : ""} ${
                          branch.isPrimary ? "is-primary" : ""
                        }`}
                        data-orca-branch={branch.key}
                        data-orca-branch-git={branch.isGit ? "true" : "false"}
                        data-orca-worktree-path={branch.path}
                        data-orca-worktree-id={branch.worktreeId ?? ""}
                        data-orca-worktree-external={branch.isExternal ? "true" : "false"}
                        title={branch.path}
                        onClick={() => onSelectBranch(branch)}
                        onContextMenu={(event) =>
                          openMenuAt(event, (x, y) => ({
                            kind: "branch",
                            x,
                            y,
                            project,
                            branch,
                          }))
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            onSelectBranch(branch);
                          }
                        }}
                      >
                        <span className="orca-branch-glyph">
                          {branch.isGit ? <GitIcon size={13} /> : <FolderIcon size={13} />}
                        </span>
                        <span className="orca-branch-copy">
                          <strong>{branch.branchName}</strong>
                          <em>{branch.branchDetail}</em>
                        </span>
                        <span
                          className="orca-branch-agents"
                          aria-label={trf(locale, "{count} agent chats", { count: agentCount })}
                        >
                          {branch.sessions.slice(0, 3).map((session) => {
                            const sessionProvider = normalizeAgentProvider(session.provider);
                            const providerLabel = agentProviderLabel(sessionProvider);
                            return (
                              <button
                                key={session.id}
                                type="button"
                                className={`orca-branch-agent-chip ${
                                  session.id === selectedTopicId ? "is-active" : ""
                                }`}
                                data-orca-branch-agent={sessionProvider}
                                title={`${providerLabel} · ${session.title}`}
                                aria-label={`${providerLabel} · ${session.title}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onSelectSession(branch, session.id);
                                }}
                              >
                                <ProviderIcon
                                  provider={sessionProvider}
                                  label={providerLabel}
                                  size={10}
                                  plain
                                />
                                <i className={`orca-agent-status status-${session.status}`} />
                              </button>
                            );
                          })}
                          {agentCount > 3 ? (
                            <span className="orca-branch-agent-more">+{agentCount - 3}</span>
                          ) : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          className="orca-context-menu"
          ariaLabel={
            menu.kind === "project"
              ? tr(locale, "Project actions")
              : menu.kind === "branch"
                ? tr(locale, "Branch actions")
                : tr(locale, "Bot actions")
          }
        >
          {menu.kind === "project" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onSelectProject(menu.project.root))}
              >
                <span className="context-menu-icon"><FolderOpenIcon size={13} /></span>
                <span>{tr(locale, "Open project")}</span>
              </button>
              {!menu.project.isGit ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runMenuAction(() => onNewChatInProject(menu.project.root))}
                >
                  <span className="context-menu-icon"><ChatIcon size={13} /></span>
                  <span>{tr(locale, "New chat in project")}</span>
                </button>
              ) : null}
              {menu.project.isGit ? (
                <button
                  type="button"
                  role="menuitem"
                  data-orca-project-menu-new-worktree={menu.project.root}
                  onClick={() => runMenuAction(() => onNewBranch(menu.project.root))}
                >
                  <span className="context-menu-icon"><GitIcon size={13} /></span>
                  <span>{tr(locale, "New worktree")}</span>
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onPinProject(menu.project.root))}
              >
                <span className="context-menu-icon"><PlayIcon size={13} /></span>
                <span>{tr(locale, "Pin to top")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onHandProjectToBot(menu.project.root))}
              >
                <span className="context-menu-icon"><BotAvatar tone="lead" size={17} /></span>
                <span>{tr(locale, "Hand to bot…")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onOpenBots())}
              >
                <span className="context-menu-icon"><BotAvatar tone="scout" size={17} /></span>
                <span>{tr(locale, "Open bots")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onOpenTerminal(menu.project.root))}
              >
                <span className="context-menu-icon"><TerminalIcon size={13} /></span>
                <span>{tr(locale, "Open terminal")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onOpenWorkspace(menu.project.root))}
              >
                <span className="context-menu-icon"><ExternalIcon size={13} /></span>
                <span>{tr(locale, "Open in Code")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() =>
                  runMenuAction(() =>
                    onCopyText(menu.project.root, tr(locale, "Copied project path")),
                  )
                }
              >
                <span className="context-menu-icon"><CopyIcon size={13} /></span>
                <span>{tr(locale, "Copy project path")}</span>
              </button>
              <span className="codex-context-separator" />
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                data-orca-remove-project={menu.project.root}
                onClick={() => runMenuAction(() => onRemoveProject(menu.project.root))}
              >
                <span className="context-menu-icon"><TrashIcon size={13} /></span>
                <span>{tr(locale, "Remove from Orca")}</span>
              </button>
            </>
          ) : null}

          {menu.kind === "branch" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onSelectBranch(menu.branch))}
              >
                <span className="context-menu-icon"><FolderOpenIcon size={13} /></span>
                <span>{tr(locale, "Open branch")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onNewChatInBranch(menu.branch))}
              >
                <span className="context-menu-icon"><ChatIcon size={13} /></span>
                <span>{tr(locale, "New chat")}</span>
              </button>
              {menu.project.isGit ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runMenuAction(() => onNewBranch(menu.project.root))}
                >
                  <span className="context-menu-icon"><GitIcon size={13} /></span>
                  <span>{tr(locale, "New worktree")}</span>
                </button>
              ) : null}
              {menu.branch.isGit ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runMenuAction(() => onOpenReview(menu.branch.worktreeId))}
                >
                  <span className="context-menu-icon"><CodeIcon size={13} /></span>
                  <span>{tr(locale, "Review changes")}</span>
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onOpenTerminal(menu.branch.path))}
              >
                <span className="context-menu-icon"><TerminalIcon size={13} /></span>
                <span>{tr(locale, "Open terminal")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onOpenWorkspace(menu.branch.path))}
              >
                <span className="context-menu-icon"><ExternalIcon size={13} /></span>
                <span>{tr(locale, "Open in Code")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() =>
                  runMenuAction(() =>
                    onCopyText(menu.branch.branchName, tr(locale, "Copied branch name")),
                  )
                }
              >
                <span className="context-menu-icon"><CopyIcon size={13} /></span>
                <span>{tr(locale, "Copy branch name")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() =>
                  runMenuAction(() =>
                    onCopyText(menu.branch.path, tr(locale, "Copied branch path")),
                  )
                }
              >
                <span className="context-menu-icon"><CopyIcon size={13} /></span>
                <span>{tr(locale, "Copy branch path")}</span>
              </button>
              {!menu.branch.isPrimary && menu.branch.isGit ? (
                <>
                  <span className="codex-context-separator" />
                  {menu.branch.worktreeId ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runMenuAction(() => onMergeWorktree(menu.branch))}
                    >
                      <span className="context-menu-icon"><GitIcon size={13} /></span>
                      <span>{tr(locale, "Merge worktree")}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    className="is-danger"
                    data-orca-remove-worktree={menu.branch.worktreeId ?? menu.branch.path}
                    onClick={() => runMenuAction(() => onRemoveWorktree(menu.branch))}
                  >
                    <span className="context-menu-icon"><TrashIcon size={13} /></span>
                    <span>{tr(locale, "Remove worktree")}</span>
                  </button>
                </>
              ) : null}
            </>
          ) : null}

          {menu.kind === "bot" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onOpenBot(menu.bot.id))}
              >
                <span className="context-menu-icon"><ChatIcon size={13} /></span>
                <span>{tr(locale, "Open bot")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onOpenBot(menu.bot.id))}
              >
                <span className="context-menu-icon"><EditIcon size={13} /></span>
                <span>{tr(locale, "Edit bot")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => onCreateBot())}
              >
                <span className="context-menu-icon"><PlusIcon size={13} /></span>
                <span>{tr(locale, "New bot")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!menu.bot.enabled}
                data-orca-run-bot={menu.bot.id}
                onClick={() => runMenuAction(() => onRunBot(menu.bot))}
              >
                <span className="context-menu-icon"><PlayIcon size={13} /></span>
                <span>
                  {menu.bot.schedulePrompt.trim()
                    ? tr(locale, "Run schedule now")
                    : tr(locale, "Open task runner")}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() =>
                  runMenuAction(() => onUpdateBot({ ...menu.bot, enabled: !menu.bot.enabled }))
                }
              >
                <span className="context-menu-icon">
                  {menu.bot.enabled ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
                </span>
                <span>{menu.bot.enabled ? tr(locale, "Pause bot") : tr(locale, "Resume bot")}</span>
              </button>
              <span className="codex-context-separator" />
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                data-orca-delete-bot={menu.bot.id}
                onClick={() => runMenuAction(() => onDeleteBot(menu.bot.id))}
              >
                <span className="context-menu-icon"><TrashIcon size={13} /></span>
                <span>{tr(locale, "Delete bot")}</span>
              </button>
            </>
          ) : null}
        </ContextMenu>
      ) : null}
    </div>
  );
}
