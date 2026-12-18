import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { windowControl } from "../core/client";
import type { BotProfile, OrchestrateSnapshot, OrchestrateTopic } from "../core/types";
import type { OrchestrateOpenRequest, OrchestrateWorkspaceProps } from "./OrchestrateWorkspace";
import { OrchestrateWorkspace } from "./OrchestrateWorkspace";
import { OrchestrateTopics } from "./OrchestrateTopics";
import { createBot } from "./OrchestrateBots";
import { WorktreeCreateModal } from "./OrchestrateWorktrees";
import {
  OrcaBranchSidebar,
  buildOrcaProjectGroups,
  orcaPathKey,
  orcaProjectName,
  type OrcaBranchItem,
  type OrcaGitInfo,
} from "./OrcaBranchSidebar";
import { OrcaSessionTabs } from "./OrcaSessionTabs";
import { FloatingPopover } from "./FloatingPopover";
import {
  ArrowLeftIcon,
  BotIcon,
  ChatIcon,
  CloseIcon,
  CodeIcon,
  FolderTreeIcon,
  GearIcon,
  GitIcon,
  GlobeIcon,
  LayoutIcon,
  MoreIcon,
  NodesIcon,
  PanelIcon,
  PlayIcon,
  PlusIcon,
  ProviderIcon,
  SlidersIcon,
  SparklesIcon,
  TerminalIcon,
} from "./Icons";
import {
  AGENT_PROVIDER_DEFINITIONS,
  agentProviderLabel,
  getAgentProviderProfile,
  normalizeAgentProvider,
} from "../agentProviders";
import { startWindowDrag, toggleMaximizeFromTitlebar } from "../windowDrag";
import { tr, trf, useUiLocale } from "../i18n";

export interface OrchestrateOrcaModeProps extends OrchestrateWorkspaceProps {
  leftCollapsed: boolean;
  onToggleLeft: () => void;
  rightCollapsed: boolean;
  onToggleRight: () => void;
  onOpenSettings: () => void;
}

const REMOVED_PROJECTS_KEY = "lumina.orca.removedProjects.v1";
const CLOSED_SESSIONS_KEY = "lumina.orca.closedSessions.v1";

function readRemovedProjectRoots(): Set<string> {
  try {
    const raw = window.localStorage.getItem(REMOVED_PROJECTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

function readClosedSessionIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(CLOSED_SESSIONS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}
const TOOL_SURFACES = [
  { id: "fleet", label: "Fleet", icon: NodesIcon },
  { id: "worktrees", label: "Worktrees", icon: GitIcon },
  { id: "review", label: "Review", icon: CodeIcon },
  { id: "chat", label: "Worker Chat", icon: ChatIcon },
  { id: "terminal", label: "Terminal", icon: TerminalIcon },
  { id: "bots", label: "Bots", icon: BotIcon },
  { id: "design", label: "Design Mode", icon: GlobeIcon },
  { id: "machines", label: "Run Anywhere", icon: LayoutIcon },
] as const;

function toolSurfaceLabel(surface: string): string {
  return TOOL_SURFACES.find((item) => item.id === surface)?.label ?? "Workspace";
}

export function OrchestrateOrcaMode(props: OrchestrateOrcaModeProps) {
  const {
    leftCollapsed,
    onToggleLeft,
    rightCollapsed,
    onToggleRight,
    onOpenSettings,
    ...orchestrateProps
  } = props;
  const locale = useUiLocale();
  const {
    snapshot,
    settings,
    workspace,
    provider,
    providerProfiles,
    selectedEffort,
    permissionMode,
    selectedBotId,
    onSelectBot,
    onRequest,
    onUpdateSettings,
    onAddProject,
    onSelectRun,
    onOpenWorkspace,
    onCreateTerminal,
    onToast,
  } = orchestrateProps;
  const topics = useMemo(() => snapshot?.topics ?? [], [snapshot]);
  const worktrees = useMemo(() => snapshot?.worktrees ?? [], [snapshot]);
  const [selectedTopicId, setSelectedTopicIdState] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("lumina.orchestrate.topic");
    } catch {
      return null;
    }
  });
  const selectTopic = useCallback((topicId: string | null) => {
    setSelectedTopicIdState(topicId);
    try {
      if (topicId) window.localStorage.setItem("lumina.orchestrate.topic", topicId);
      else window.localStorage.removeItem("lumina.orchestrate.topic");
    } catch {
      // Optional in restricted previews.
    }
  }, []);
  const [selectedBranchKey, setSelectedBranchKey] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("lumina.orca.branch");
    } catch {
      return null;
    }
  });
  const selectBranchKey = useCallback((branchKey: string | null) => {
    setSelectedBranchKey(branchKey);
    try {
      if (branchKey) window.localStorage.setItem("lumina.orca.branch", branchKey);
    } catch {
      // Optional in restricted previews.
    }
  }, []);
  const [closedSessionIds, setClosedSessionIds] = useState<Set<string>>(readClosedSessionIds);
  useEffect(() => {
    try {
      window.localStorage.setItem(CLOSED_SESSIONS_KEY, JSON.stringify([...closedSessionIds]));
    } catch {
      // Optional in restricted previews.
    }
  }, [closedSessionIds]);
  const [removedProjectRoots, setRemovedProjectRoots] = useState<Set<string>>(
    readRemovedProjectRoots,
  );
  const saveRemovedProjectRoots = useCallback((next: Set<string>) => {
    try {
      window.localStorage.setItem(REMOVED_PROJECTS_KEY, JSON.stringify([...next]));
    } catch {
      // Optional in restricted previews.
    }
  }, []);
  const [gitInfoByRoot, setGitInfoByRoot] = useState<Record<string, OrcaGitInfo>>({});
  const [gitRefreshNonce, setGitRefreshNonce] = useState(0);
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchTopicId, setNewBranchTopicId] = useState<string | null>(null);
  const [newBranchProjectRoot, setNewBranchProjectRoot] = useState<string | null>(null);
  const branchBeforeRef = useRef<Set<string>>(new Set());
  const pendingProjectImportRef = useRef(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [toolRequest, setToolRequest] = useState<OrchestrateOpenRequest | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsAnchorRef = useRef<HTMLElement | null>(null);
  const [topicDetailsOpen, setTopicDetailsOpen] = useState(false);
  const topicDetailsAnchorRef = useRef<HTMLButtonElement | null>(null);
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [runPrompt, setRunPrompt] = useState("");
  const [runWorkers, setRunWorkers] = useState(3);
  const [runBusy, setRunBusy] = useState(false);
  const providerId = normalizeAgentProvider(provider);
  const providerLabel = agentProviderLabel(providerId);

  const projectRoots = useMemo(() => {
    const values = [
      ...(settings.projectRoots ?? []),
      settings.selectedProjectRoot,
      workspace?.root ?? "",
    ];
    const seen = new Set<string>();
    const output: string[] = [];
    for (const raw of values) {
      const value = (raw ?? "").trim();
      const key = orcaPathKey(value);
      if (!key || seen.has(key) || removedProjectRoots.has(key)) continue;
      seen.add(key);
      output.push(value);
    }
    return output;
  }, [
    settings.projectRoots,
    settings.selectedProjectRoot,
    workspace?.root,
    removedProjectRoots,
  ]);
  const projectRootSignature = useMemo(
    () => projectRoots.map(orcaPathKey).join("|"),
    [projectRoots],
  );
  const worktreeSignature = useMemo(
    () =>
      worktrees
        .map((worktree) =>
          `${worktree.id}:${orcaPathKey(worktree.path)}:${worktree.branch}:${worktree.topicId ?? ""}`,
        )
        .join("|"),
    [worktrees],
  );

  useEffect(() => {
    let cancelled = false;
    if (!projectRoots.length) {
      setGitInfoByRoot({});
      return;
    }
    void Promise.all(
      projectRoots.map(async (root) => {
        const response = await onRequest({
          method: "workspaceGitChanges",
          params: { cwd: root, base: null },
        });
        if (response?.kind === "workspaceGitChanges") {
          return [
            orcaPathKey(root),
            {
              available: response.data.available,
              branch: response.data.branch || "",
              changedFiles: response.data.files.length,
              additions: response.data.additions,
              deletions: response.data.deletions,
              branches: response.data.branches,
              localBranches: response.data.localBranches,
              worktrees: response.data.worktrees,
            },
          ] as const;
        }
        return [
          orcaPathKey(root),
          {
            available: false,
            branch: "",
            changedFiles: 0,
            additions: 0,
            deletions: 0,
            branches: [],
            localBranches: [],
            worktrees: [],
          },
        ] as const;
      }),
    ).then((entries) => {
      if (!cancelled) setGitInfoByRoot(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [projectRootSignature, worktreeSignature, gitRefreshNonce, onRequest]);

  useEffect(() => {
    const refresh = () => setGitRefreshNonce((value) => value + 1);
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const projects = useMemo(
    () =>
      buildOrcaProjectGroups({
        projectRoots,
        worktrees,
        topics,
        gitInfoByRoot,
        locale,
      }),
    [projectRoots, worktrees, topics, gitInfoByRoot, locale],
  );
  const allBranches = useMemo(
    () => projects.flatMap((project) => project.branches),
    [projects],
  );
  const topicBranch = selectedTopicId
    ? allBranches.find((branch) => branch.sessions.some((session) => session.id === selectedTopicId)) ??
      null
    : null;
  const selectedBranch =
    topicBranch ??
    allBranches.find((branch) => branch.key === selectedBranchKey) ??
    allBranches.find(
      (branch) => orcaPathKey(branch.path) === orcaPathKey(settings.selectedProjectRoot),
    ) ??
    allBranches.find(
      (branch) =>
        branch.isPrimary &&
        orcaPathKey(branch.projectRoot) === orcaPathKey(settings.selectedProjectRoot),
    ) ??
    allBranches.find((branch) => branch.isPrimary) ??
    allBranches[0] ??
    null;
  const branchOpenSessions = selectedBranch
    ? selectedBranch.sessions.filter((session) => !closedSessionIds.has(session.id))
    : [];
  const selectedTopic = selectedBranch
    ? branchOpenSessions.find((session) => session.id === selectedTopicId) ??
      branchOpenSessions[0] ??
      null
    : null;

  useEffect(() => {
    setTopicDetailsOpen(false);
  }, [selectedTopic?.id, activeTool]);
  const projectRoot =
    selectedBranch?.projectRoot ||
    selectedTopic?.projectRoot ||
    workspace?.root ||
    settings.selectedProjectRoot ||
    "";
  const composerGitContext = selectedBranch
    ? {
        projectName: selectedBranch.projectName,
        worktreeName: selectedBranch.isPrimary ? "" : selectedBranch.branchDetail,
        branchName: selectedBranch.branchName,
        isGit: selectedBranch.isGit,
        changedFiles: selectedBranch.changedFiles,
        additions: selectedBranch.additions,
        deletions: selectedBranch.deletions,
        worktreeId: selectedBranch.worktreeId,
      }
    : null;

  const openTool = useCallback(
    (surface: string, targetId?: string) => {
      if (surface === "topics") {
        if (targetId) selectTopic(targetId);
        setActiveTool(null);
        setToolsOpen(false);
        return;
      }
      setActiveTool(surface);
      setToolRequest({ surface, targetId, nonce: Date.now() });
      setToolsOpen(false);
    },
    [selectTopic],
  );

  const handleSelectSession = useCallback(
    (sessionId: string) => {
      const branch = allBranches.find((item) =>
        item.sessions.some((session) => session.id === sessionId),
      );
      if (branch) selectBranchKey(branch.key);
      setClosedSessionIds((previous) => {
        if (!previous.has(sessionId)) return previous;
        const next = new Set(previous);
        next.delete(sessionId);
        return next;
      });
      selectTopic(sessionId);
      setActiveTool(null);
    },
    [allBranches, selectBranchKey, selectTopic],
  );

  const closeSessions = useCallback(
    (sessionIds: string[]) => {
      if (!sessionIds.length) return;
      const closing = new Set(sessionIds);
      setClosedSessionIds((previous) => {
        const next = new Set(previous);
        closing.forEach((id) => next.add(id));
        return next;
      });
      if (selectedTopic?.id && closing.has(selectedTopic.id)) {
        const remaining = branchOpenSessions.filter((session) => !closing.has(session.id));
        selectTopic(remaining[0]?.id ?? null);
      }
    },
    [branchOpenSessions, selectedTopic?.id, selectTopic],
  );

  const handleCloseSession = useCallback(
    (sessionId: string) => closeSessions([sessionId]),
    [closeSessions],
  );

  const selectBranch = useCallback(
    (branch: OrcaBranchItem) => {
      selectBranchKey(branch.key);
      if (orcaPathKey(branch.projectRoot) !== orcaPathKey(settings.selectedProjectRoot)) {
        onUpdateSettings({ ...settings, selectedProjectRoot: branch.projectRoot });
      }
      const firstOpen =
        branch.sessions.find((session) => !closedSessionIds.has(session.id)) ?? null;
      selectTopic(firstOpen?.id ?? null);
      setActiveTool(null);
    },
    [closedSessionIds, onUpdateSettings, selectBranchKey, selectTopic, settings],
  );

  const selectProject = useCallback(
    (root: string) => {
      const primary = allBranches.find(
        (branch) =>
          branch.isPrimary && orcaPathKey(branch.projectRoot) === orcaPathKey(root),
      );
      if (primary) {
        selectBranch(primary);
      } else if (orcaPathKey(root) !== orcaPathKey(settings.selectedProjectRoot)) {
        onUpdateSettings({ ...settings, selectedProjectRoot: root });
      }
    },
    [allBranches, onUpdateSettings, selectBranch, settings],
  );

  const createSessionInBranch = useCallback(
    async (providerKey: string, branch: OrcaBranchItem | null = selectedBranch) => {
      if (!branch) {
        onToast(tr(locale, "Import or select a project first."));
        return;
      }
      const agentId = normalizeAgentProvider(providerKey);
      const profile = getAgentProviderProfile(providerProfiles, agentId);
      const baseTitle = agentProviderLabel(agentId);
      const titles = new Set(topics.map((topic) => topic.title));
      let title = baseTitle;
      let suffix = 2;
      while (titles.has(title)) {
        title = `${baseTitle} ${suffix}`;
        suffix += 1;
      }
      const anchor =
        branch.sessions.find((topic) => topic.id === topic.rootId) ??
        branch.sessions[0] ??
        null;
      const before = new Set(topics.map((topic) => topic.id));
      const response = await onRequest({
        method: "orchestrateTopicCreate",
        params: {
          title,
          description: null,
          parentId: anchor?.id ?? null,
          provider: agentId,
          model: profile.defaultModel.trim() || null,
          reasoningEffort: profile.reasoningEffort || selectedEffort || null,
          permissionMode: profile.permissionMode || permissionMode || null,
          projectRoot: branch.path || branch.projectRoot || null,
        },
      });
      if (response?.kind !== "orchestrate") return;
      const created = response.data.topics.find((topic) => !before.has(topic.id));
      if (!created) return;
      setClosedSessionIds((previous) => {
        if (!previous.has(created.id)) return previous;
        const next = new Set(previous);
        next.delete(created.id);
        return next;
      });
      selectBranchKey(branch.key);
      selectTopic(created.id);
      setActiveTool(null);
      onToast(
        trf(locale, "Started a new {agent} chat", {
          agent: agentProviderLabel(agentId),
        }),
      );
    },
    [
      locale,
      onRequest,
      onToast,
      permissionMode,
      providerProfiles,
      selectBranchKey,
      selectedBranch,
      selectedEffort,
      selectTopic,
      topics,
    ],
  );

  const importProject = useCallback(async () => {
    pendingProjectImportRef.current = true;
    await onAddProject();
    window.setTimeout(() => {
      pendingProjectImportRef.current = false;
    }, 1400);
  }, [onAddProject]);

  const openNewBranch = useCallback(
    (root?: string, topicId: string | null = null) => {
      const targetRoot =
        root ||
        selectedBranch?.projectRoot ||
        settings.selectedProjectRoot ||
        projectRoots[0] ||
        "";
      branchBeforeRef.current = new Set(
        (snapshot?.worktrees ?? []).map((worktree) => worktree.id),
      );
      setNewBranchProjectRoot(targetRoot || null);
      setNewBranchTopicId(topicId);
      setNewBranchOpen(true);
      if (
        targetRoot &&
        orcaPathKey(targetRoot) !== orcaPathKey(settings.selectedProjectRoot)
      ) {
        onUpdateSettings({ ...settings, selectedProjectRoot: targetRoot });
      }
    },
    [
      onUpdateSettings,
      projectRoots,
      selectedBranch?.projectRoot,
      settings,
      snapshot,
    ],
  );

  const handleBranchCreated = useCallback(
    (updated: OrchestrateSnapshot) => {
      const created =
        updated.worktrees.find((worktree) => !branchBeforeRef.current.has(worktree.id)) ??
        [...updated.worktrees].sort((left, right) => right.createdAt - left.createdAt)[0];
      if (!created) return;
      setNewBranchOpen(false);
      setNewBranchProjectRoot(null);
      selectBranchKey(`worktree:${created.id}`);
      if (created.topicId) {
        const topicId = created.topicId;
        setClosedSessionIds((previous) => {
          if (!previous.has(topicId)) return previous;
          const next = new Set(previous);
          next.delete(topicId);
          return next;
        });
        selectTopic(topicId);
      } else {
        selectTopic(null);
      }
      setActiveTool(null);
      setGitRefreshNonce((value) => value + 1);
      onToast(
        created.topicId
          ? trf(locale, "Created worktree {branch}", { branch: created.branch })
          : trf(locale, "Created worktree {branch} with no active chat", {
              branch: created.branch,
            }),
      );
    },
    [locale, onToast, selectBranchKey, selectTopic],
  );

  const createSessionInProject = useCallback(
    async (root: string) => {
      const primary = allBranches.find(
        (branch) => branch.isPrimary && orcaPathKey(branch.projectRoot) === orcaPathKey(root),
      );
      if (!primary) return;
      await createSessionInBranch(selectedTopic?.provider || providerId, primary);
    },
    [allBranches, createSessionInBranch, providerId, selectedTopic?.provider],
  );

  const openTerminalAt = useCallback(
    async (path: string) => {
      const terminalId = await onCreateTerminal(path);
      if (terminalId) openTool("terminal");
    },
    [onCreateTerminal, openTool],
  );

  const openWorkspaceAt = useCallback(
    async (path: string) => {
      await onOpenWorkspace(path);
    },
    [onOpenWorkspace],
  );

  const copyTextToClipboard = useCallback(
    async (text: string, message: string) => {
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch {
        // Fall through to the legacy clipboard path.
      }
      if (!copied) {
        try {
          const textarea = document.createElement("textarea");
          textarea.value = text;
          textarea.style.position = "fixed";
          textarea.style.opacity = "0";
          document.body.appendChild(textarea);
          textarea.select();
          copied = document.execCommand("copy");
          textarea.remove();
        } catch {
          copied = false;
        }
      }
      onToast(copied ? message : tr(locale, "Unable to copy to clipboard"));
    },
    [locale, onToast],
  );

  const removeProject = useCallback(
    (root: string) => {
      const rootKey = orcaPathKey(root);
      const nextRemoved = new Set(removedProjectRoots);
      nextRemoved.add(rootKey);
      setRemovedProjectRoots(nextRemoved);
      saveRemovedProjectRoots(nextRemoved);

      const nextRoots = (settings.projectRoots ?? []).filter(
        (item) => orcaPathKey(item) !== rootKey,
      );
      const remainingBranches = allBranches.filter(
        (branch) => orcaPathKey(branch.projectRoot) !== rootKey,
      );
      const nextBranch =
        remainingBranches.find((branch) => branch.isPrimary) ?? remainingBranches[0] ?? null;
      const removingSelected = orcaPathKey(selectedBranch?.projectRoot) === rootKey;
      const nextSelectedRoot = removingSelected
        ? nextBranch?.projectRoot ?? ""
        : settings.selectedProjectRoot;

      onUpdateSettings({
        ...settings,
        projectRoots: nextRoots,
        selectedProjectRoot: nextSelectedRoot,
      });

      if (removingSelected) {
        if (nextBranch) {
          selectBranchKey(nextBranch.key);
          const firstOpen =
            nextBranch.sessions.find((session) => !closedSessionIds.has(session.id)) ?? null;
          selectTopic(firstOpen?.id ?? null);
        } else {
          selectBranchKey(null);
          selectTopic(null);
          setActiveTool(null);
        }
      }
      onToast(trf(locale, "Removed {name} from Orca", { name: orcaProjectName(root) }));
    },
    [
      allBranches,
      closedSessionIds,
      locale,
      onToast,
      onUpdateSettings,
      removedProjectRoots,
      saveRemovedProjectRoots,
      selectBranchKey,
      selectedBranch?.projectRoot,
      selectTopic,
      settings,
    ],
  );

  const pinProject = useCallback(
    (root: string) => {
      const rootKey = orcaPathKey(root);
      const nextRoots = [
        root,
        ...(settings.projectRoots ?? []).filter((item) => orcaPathKey(item) !== rootKey),
      ];
      if (removedProjectRoots.has(rootKey)) {
        const nextRemoved = new Set(removedProjectRoots);
        nextRemoved.delete(rootKey);
        setRemovedProjectRoots(nextRemoved);
        saveRemovedProjectRoots(nextRemoved);
      }
      onUpdateSettings({ ...settings, projectRoots: nextRoots });
      onToast(trf(locale, "Pinned {name} to the top", { name: orcaProjectName(root) }));
    },
    [
      locale,
      onToast,
      onUpdateSettings,
      removedProjectRoots,
      saveRemovedProjectRoots,
      settings,
    ],
  );

  const handProjectToBot = useCallback(
    (root: string) => {
      const rootKey = orcaPathKey(root);
      const existing =
        settings.bots.find((bot) => orcaPathKey(bot.projectRoot) === rootKey) ??
        settings.bots[0];
      if (existing) {
        onUpdateSettings({
          ...settings,
          bots: settings.bots.map((bot) =>
            bot.id === existing.id ? { ...bot, projectRoot: root } : bot,
          ),
        });
        onSelectBot(existing.id);
        openTool("bots", existing.id);
        return;
      }
      const bot = { ...createBot(settings.bots, locale), projectRoot: root };
      onUpdateSettings({ ...settings, bots: [...settings.bots, bot] });
      onSelectBot(bot.id);
      openTool("bots", bot.id);
    },
    [locale, onSelectBot, onUpdateSettings, openTool, settings],
  );

  const removeWorktreeFromBranch = useCallback(
    async (branch: OrcaBranchItem) => {
      if (branch.isPrimary) {
        onToast(
          tr(locale, "The primary worktree cannot be removed. Remove the project instead."),
        );
        return;
      }
      let removed = false;
      if (branch.worktreeId) {
        const response = await onRequest({
          method: "orchestrateRemoveWorktree",
          params: { worktreeId: branch.worktreeId, force: false },
        });
        removed = response?.kind === "orchestrate";
      } else if (branch.isGit) {
        const response = await onRequest({
          method: "workspaceRemoveGitWorktree",
          params: {
            repoRoot: branch.projectRoot,
            path: branch.path,
            force: false,
          },
        });
        removed = response?.kind === "ok";
        if (removed) setGitRefreshNonce((value) => value + 1);
      }
      if (!removed) return;
      if (selectedBranch?.key === branch.key) {
        const primary = allBranches.find(
          (item) =>
            item.isPrimary &&
            orcaPathKey(item.projectRoot) === orcaPathKey(branch.projectRoot),
        );
        if (primary) {
          selectBranchKey(primary.key);
          const firstOpen =
            primary.sessions.find((session) => !closedSessionIds.has(session.id)) ?? null;
          selectTopic(firstOpen?.id ?? null);
        } else {
          selectBranchKey(null);
          selectTopic(null);
        }
      }
      onToast(trf(locale, "Removed worktree {branch}", { branch: branch.branchName }));
    },
    [
      allBranches,
      closedSessionIds,
      locale,
      onRequest,
      onToast,
      selectBranchKey,
      selectedBranch?.key,
      selectTopic,
    ],
  );
  const mergeWorktreeFromBranch = useCallback(
    async (branch: OrcaBranchItem) => {
      if (!branch.worktreeId) return;
      const response = await onRequest({
        method: "orchestrateMergeWorktree",
        params: { worktreeId: branch.worktreeId, targetRef: null },
      });
      if (response?.kind === "orchestrate") {
        onToast(trf(locale, "Merged {branch}", { branch: branch.branchName }));
      }
    },
    [locale, onRequest, onToast],
  );

  const openReview = useCallback(
    (worktreeId: string | null) => {
      openTool("review", worktreeId ?? undefined);
    },
    [openTool],
  );

  const openBotWorkspace = useCallback(
    (botId: string) => {
      onSelectBot(botId);
      openTool("bots", botId);
    },
    [onSelectBot, openTool],
  );

  const createBotInOrca = useCallback(() => {
    const bot = createBot(settings.bots, locale);
    onUpdateSettings({ ...settings, bots: [...settings.bots, bot] });
    onSelectBot(bot.id);
    openTool("bots", bot.id);
  }, [locale, onSelectBot, onUpdateSettings, openTool, settings]);

  const updateBot = useCallback(
    (bot: BotProfile) => {
      onUpdateSettings({
        ...settings,
        bots: settings.bots.map((item) => (item.id === bot.id ? bot : item)),
      });
    },
    [onUpdateSettings, settings],
  );

  const deleteBot = useCallback(
    (botId: string) => {
      const nextBots = settings.bots.filter((bot) => bot.id !== botId);
      onUpdateSettings({ ...settings, bots: nextBots });
      if (selectedBotId === botId) onSelectBot(nextBots[0]?.id ?? "");
      onToast(tr(locale, "Bot deleted"));
    },
    [locale, onSelectBot, onToast, onUpdateSettings, selectedBotId, settings],
  );

  const runBot = useCallback(
    async (bot: BotProfile) => {
      const prompt = bot.schedulePrompt.trim();
      if (!prompt) {
        openBotWorkspace(bot.id);
        return;
      }
      const response = await onRequest({
        method: "orchestrateBotAsk",
        params: {
          botId: bot.id,
          prompt,
          source: "schedule",
          title: trf(locale, "Scheduled · {name}", { name: bot.name }),
          externalUrl: null,
          topicId: selectedTopic?.id ?? null,
        },
      });
      if (response?.kind === "orchestrate") {
        const runId = response.data.activeRunId ?? response.data.runs[0]?.id ?? null;
        if (runId) onSelectRun(runId);
        onSelectBot(bot.id);
        openTool("fleet");
        onToast(trf(locale, "{name} picked up the job", { name: bot.name }));
      }
    },
    [locale, onRequest, onSelectBot, onSelectRun, onToast, openBotWorkspace, openTool, selectedTopic?.id],
  );

  useEffect(() => {
    if (!orchestrateProps.openRequest) return;
    const request = orchestrateProps.openRequest;
    if (request.surface === "topics") {
      if (request.targetId) selectTopic(request.targetId);
      setActiveTool(null);
    } else {
      setActiveTool(request.surface);
      setToolRequest(request);
    }
  }, [orchestrateProps.openRequest?.nonce, selectTopic]);

  useEffect(() => {
    if (selectedBranch && selectedBranch.key !== selectedBranchKey) {
      selectBranchKey(selectedBranch.key);
    }
  }, [selectedBranch, selectedBranchKey, selectBranchKey]);

  useEffect(() => {
    if (!pendingProjectImportRef.current) return;
    const rootKey = orcaPathKey(settings.selectedProjectRoot);
    if (!rootKey) return;
    if (
      removedProjectRoots.has(rootKey) &&
      (settings.projectRoots ?? []).some((root) => orcaPathKey(root) === rootKey)
    ) {
      const nextRemoved = new Set(removedProjectRoots);
      nextRemoved.delete(rootKey);
      setRemovedProjectRoots(nextRemoved);
      saveRemovedProjectRoots(nextRemoved);
      return;
    }
    const primary = allBranches.find(
      (branch) => branch.isPrimary && orcaPathKey(branch.projectRoot) === rootKey,
    );
    if (!primary) return;
    pendingProjectImportRef.current = false;
    selectBranch(primary);
  }, [
    allBranches,
    removedProjectRoots,
    saveRemovedProjectRoots,
    selectBranch,
    settings.projectRoots,
    settings.selectedProjectRoot,
  ]);

  const startRun = async () => {
    const prompt = runPrompt.trim();
    if (!prompt || runBusy) return;
    setRunBusy(true);
    try {
      const response = await onRequest({
        method: "orchestrateStart",
        params: {
          prompt,
          title: null,
          provider: providerId,
          model: null,
          reasoningEffort: selectedEffort || null,
          permissionMode: permissionMode || null,
          machineId: settings.selectedMachineId || "local",
          projectRoot: projectRoot || null,
          workerCount: runWorkers,
          topicId: selectedTopic?.id ?? null,
        },
      });
      if (response?.kind === "orchestrate") {
        const runId = response.data.activeRunId ?? response.data.runs[0]?.id ?? null;
        if (runId) onSelectRun(runId);
        setRunPrompt("");
        setRunModalOpen(false);
        onToast(
          selectedTopic
            ? trf(locale, "Started {count} workers under {topic}", {
                count: runWorkers,
                topic: selectedTopic.title,
              })
            : trf(locale, "Started {count} workers", { count: runWorkers }),
        );
      }
    } finally {
      setRunBusy(false);
    }
  };

  const continueWorkerInTerminal = async (runId: string, workerId: string) => {
    const run = snapshot?.runs.find((item) => item.id === runId);
    const worker = run?.workers.find((item) => item.id === workerId);
    const sessionToken = worker?.sessionId?.trim() ?? "";
    const cwd = worker?.worktreePath?.trim() ?? "";
    if (
      !run ||
      !worker ||
      !cwd ||
      !sessionToken ||
      ["running", "queued", "needs_you"].includes(worker.status)
    ) {
      onToast(
        tr(locale, "Stop the active worker before continuing its conversation in the terminal."),
      );
      return;
    }
    if (!/^[A-Za-z0-9._:-]+$/.test(sessionToken)) {
      onToast(tr(locale, "This conversation id cannot be resumed safely from the terminal."));
      return;
    }
    const terminalId = await orchestrateProps.onCreateTerminal(cwd);
    if (!terminalId) return;
    const workerProvider = normalizeAgentProvider(worker.provider);
    if (workerProvider !== "codex" && workerProvider !== "claude") {
      openTool("terminal");
      onToast(
        trf(locale, "Opened terminal in {worker}'s worktree. Continue with {provider}.", {
          worker: worker.id,
          provider: agentProviderLabel(workerProvider),
        }),
      );
      return;
    }
    const command =
      workerProvider === "claude"
        ? `claude --resume ${sessionToken}`
        : `codex resume ${sessionToken}`;
    const response = await onRequest({
      method: "terminalWrite",
      params: { sessionId: terminalId, data: `${command}\r` },
    });
    if (response) {
      openTool("terminal");
      onToast(
        trf(locale, "Resumed {worker}'s conversation with {command}", {
          worker: worker.id,
          command: workerProvider === "claude" ? "Claude Code" : "Codex CLI",
        }),
      );
    }
  };

  const activeProviderId = normalizeAgentProvider(selectedTopic?.provider || providerId);
  const activeProviderLabel = agentProviderLabel(activeProviderId);
  const branchCount = projects.reduce(
    (total, project) => total + project.branches.length,
    0,
  );

  const topicsProps = {
    snapshot,
    workspace,
    projectRoot,
    provider,
    providerProfiles,
    selectedEffort,
    permissionMode,
    gitContext: composerGitContext,
    selectedTopicId: selectedTopic?.id ?? null,
    onSelectTopic: selectTopic,
    onRequest,
    onOpenSurface: openTool,
    onCreateTerminal: orchestrateProps.onCreateTerminal,
    onContinueInTerminal: continueWorkerInTerminal,
    onToast,
    strictSelection: true,
    topicDetailsOpen,
    topicDetailsAnchorRef,
    onTopicDetailsOpenChange: setTopicDetailsOpen,
    canCreateBranch: selectedBranch?.isGit ?? false,
    onCreateBranchFromTopic: (topic: OrchestrateTopic) =>
      openNewBranch(selectedBranch?.projectRoot || topic.projectRoot, topic.id),
  };

  const toolsMenu = (
    <>
      <button
        type="button"
        className="small-button orca-tools-trigger"
        ref={(node) => {
          toolsAnchorRef.current = node;
        }}
        onClick={() => setToolsOpen((open) => !open)}
      >
        <MoreIcon size={11} />
        {tr(locale, "Tools")}
      </button>
      <FloatingPopover
        open={toolsOpen}
        anchorRef={toolsAnchorRef}
        onDismiss={() => setToolsOpen(false)}
        placement="bottom-end"
        className="orch-menu orca-tools-menu"
        role="menu"
        ariaLabel={tr(locale, "Orchestrate tools")}
      >
        <button
          type="button"
          data-orca-tool="start-run"
          onClick={() => {
            setToolsOpen(false);
            setRunModalOpen(true);
          }}
        >
          <span>
            <strong>{tr(locale, "Start a run")}</strong>
            <em>{tr(locale, "Launch parallel workers under this branch")}</em>
          </span>
        </button>
        <div className="orch-menu-sep" />
        {TOOL_SURFACES.map((tool) => {
          const Icon = tool.icon;
          return (
            <button
              type="button"
              key={tool.id}
              data-orca-tool={tool.id}
              onClick={() => openTool(tool.id)}
            >
              <span>
                <strong>{tr(locale, tool.label)}</strong>
                <em>{tr(locale, toolDescription(tool.id))}</em>
              </span>
              <Icon size={13} />
            </button>
          );
        })}
      </FloatingPopover>
    </>
  );

  return (
    <div
      className={`orca-mode-shell ${leftCollapsed ? "is-sidebar-collapsed" : ""} ${rightCollapsed ? "is-memory-collapsed" : ""}`}
      aria-label={tr(locale, "Orca workspace")}
    >
      <aside className="orca-sidebar">
        <div
          className="side-header orca-side-header"
          onMouseDown={startWindowDrag}
          onDoubleClick={toggleMaximizeFromTitlebar}
        >
          {leftCollapsed ? (
            <button
              type="button"
              className="icon-button sidebar-toggle"
              aria-label="Expand branch sidebar"
              title="Expand branch sidebar"
              onClick={onToggleLeft}
            >
              <PanelIcon size={15} />
            </button>
          ) : (
            <>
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
              <span className="orca-mode-pill">Orca</span>
              <span className="orca-provider-badge" title={activeProviderLabel}>
                <ProviderIcon
                  provider={activeProviderId}
                  label={activeProviderLabel}
                  size={10}
                />
                <span>{activeProviderLabel}</span>
              </span>
              <button
                type="button"
                className="icon-button sidebar-toggle"
                aria-label="Collapse branch sidebar"
                title="Collapse branch sidebar"
                onClick={onToggleLeft}
              >
                <PanelIcon size={15} />
              </button>
            </>
          )}
        </div>
        {leftCollapsed ? (
          <div className="orca-side-rail" aria-label={tr(locale, "Branches collapsed")}>
            <span className="orca-side-rail-icon">
              <FolderTreeIcon size={14} />
            </span>
            <span>{branchCount}</span>
          </div>
        ) : (
          <>
            <div className="orca-sidebar-body">
              <OrcaBranchSidebar
                projects={projects}
                bots={settings.bots}
                botItems={snapshot?.botItems ?? []}
                runs={snapshot?.runs ?? []}
                selectedBotId={selectedBotId}
                selectedBranchKey={selectedBranch?.key ?? null}
                selectedTopicId={selectedTopic?.id ?? null}
                selectedProjectRoot={settings.selectedProjectRoot || projectRoot}
                onSelectProject={selectProject}
                onSelectBranch={selectBranch}
                onSelectSession={(branch, topicId) => {
                  selectBranchKey(branch.key);
                  handleSelectSession(topicId);
                }}
                onSelectBot={onSelectBot}
                onOpenBot={openBotWorkspace}
                onOpenBots={() => openTool("bots")}
                onCreateBot={createBotInOrca}
                onUpdateBot={updateBot}
                onDeleteBot={deleteBot}
                onRunBot={runBot}
                onImportProject={importProject}
                onNewBranch={(root) => openNewBranch(root, null)}
                onNewChatInProject={createSessionInProject}
                onNewChatInBranch={(branch) =>
                  createSessionInBranch(selectedTopic?.provider || providerId, branch)
                }
                onPinProject={pinProject}
                onRemoveProject={removeProject}
                onHandProjectToBot={handProjectToBot}
                onRemoveWorktree={removeWorktreeFromBranch}
                onMergeWorktree={mergeWorktreeFromBranch}
                onOpenTerminal={openTerminalAt}
                onOpenWorkspace={openWorkspaceAt}
                onOpenReview={openReview}
                onCopyText={copyTextToClipboard}
              />
            </div>
            <footer className="orca-sidebar-footer">
              <button
                type="button"
                className="orca-sidebar-footer-button"
                onClick={() => {
                  if (rightCollapsed) onToggleRight();
                }}
              >
                <SparklesIcon size={13} />
                <span>{tr(locale, "Shared memory library")}</span>
                <b>{snapshot?.topicMemories.length ?? 0}</b>
              </button>
              <button
                type="button"
                className="orca-sidebar-footer-button"
                data-sidebar-action="settings"
                onClick={onOpenSettings}
              >
                <GearIcon size={13} />
                <span>{tr(locale, "Settings")}</span>
              </button>
            </footer>
          </>
        )}
      </aside>

      <main className="orca-center-column">
        <OrcaSessionTabs
          sessions={branchOpenSessions}
          selectedSessionId={selectedTopic?.id ?? null}
          onSelectSession={handleSelectSession}
          onCloseSession={handleCloseSession}
          onCloseSessions={closeSessions}
          onNewSession={(agentId) => createSessionInBranch(agentId, selectedBranch)}
          toolsMenu={toolsMenu}
          topbarEnd={
            selectedTopic && !activeTool ? (
              <button
                ref={(node) => {
                  topicDetailsAnchorRef.current = node;
                }}
                type="button"
                className={`icon-button orca-topic-details-trigger ${topicDetailsOpen ? "is-active" : ""}`}
                data-orca-topic-details-trigger="true"
                data-open={topicDetailsOpen ? "true" : "false"}
                aria-expanded={topicDetailsOpen}
                aria-label={tr(
                  locale,
                  topicDetailsOpen ? "Close chat details" : "Chat details",
                )}
                title={tr(locale, topicDetailsOpen ? "Close chat details" : "Chat details")}
                onClick={() => setTopicDetailsOpen((open) => !open)}
              >
                <SlidersIcon size={12} />
              </button>
            ) : null
          }
        />

        {activeTool ? (
          <div className="orca-tools-view">
            <header className="orca-tools-header">
              <button
                type="button"
                className="small-button orca-back-button"
                onClick={() => setActiveTool(null)}
              >
                <ArrowLeftIcon size={11} />
                {tr(locale, "Back to Topic")}
              </button>
              <strong>{tr(locale, toolSurfaceLabel(activeTool))}</strong>
              <span className="orca-tools-hint">
                {tr(locale, "Advanced orchestration workspace")}
              </span>
            </header>
            <div className="orca-tools-content">
              <OrchestrateWorkspace
                {...orchestrateProps}
                openRequest={toolRequest}
              />
            </div>
          </div>
        ) : selectedTopic ? (
          <OrchestrateTopics
            {...topicsProps}
            view="thread"
            onToggleMemory={onToggleRight}
          />
        ) : (
          <div className="orca-branch-empty" data-orca-branch-empty="true">
            <span className="orca-branch-empty-icon">
              {selectedBranch?.isGit ? (
                <GitIcon size={25} />
              ) : (
                <FolderTreeIcon size={25} />
              )}
            </span>
            <strong>
              {selectedBranch
                ? selectedBranch.branchName
                : tr(locale, "No project selected")}
            </strong>
            <p>
              {selectedBranch
                ? selectedBranch.isGit
                  ? tr(locale, "Choose an agent to start a new chat in this worktree.")
                  : tr(
                      locale,
                      "This folder is not managed by Git, so it is one whole workspace. Choose an agent to start a chat.",
                    )
                : tr(locale, "Import a project to start using Orca mode.")}
            </p>
            {selectedBranch ? (
              <>
                <div className="orca-agent-launch-grid">
                  {AGENT_PROVIDER_DEFINITIONS.map((definition) => (
                    <button
                      key={definition.id}
                      type="button"
                      className="orca-agent-launch-card"
                      data-orca-empty-agent={definition.id}
                      onClick={() => void createSessionInBranch(definition.id, selectedBranch)}
                    >
                      <ProviderIcon
                        provider={definition.id}
                        label={definition.label}
                        size={18}
                      />
                      <span>
                        <strong>{definition.label}</strong>
                        <em>{tr(locale, "New chat")}</em>
                      </span>
                    </button>
                  ))}
                </div>
                {selectedBranch.isGit ? (
                  <button
                    type="button"
                    className="small-button"
                    data-orca-empty-new-worktree="true"
                    onClick={() => openNewBranch(selectedBranch.projectRoot, null)}
                  >
                    <GitIcon size={11} />
                    {tr(locale, "New worktree")}
                  </button>
                ) : null}
              </>
            ) : (
              <button
                type="button"
                className="small-button is-accent"
                onClick={() => void importProject()}
              >
                <PlusIcon size={11} />
                {tr(locale, "Import project")}
              </button>
            )}
          </div>
        )}
      </main>

      <aside className={`orca-memory-column ${rightCollapsed ? "is-collapsed" : ""}`}>
        {rightCollapsed ? (
          <button
            type="button"
            className="orca-memory-restore"
            onClick={onToggleRight}
            title={tr(locale, "Show shared memory")}
          >
            <SparklesIcon size={14} />
            <span>{tr(locale, "Memory")}</span>
          </button>
        ) : (
          <OrchestrateTopics
            {...topicsProps}
            view="memory"
            onToggleMemory={onToggleRight}
          />
        )}
      </aside>

      {newBranchOpen
        ? createPortal(
            <WorktreeCreateModal
              open={newBranchOpen}
              snapshot={snapshot}
              workspace={workspace}
              projectRoots={projectRoots}
              selectedProjectRoot={newBranchProjectRoot || settings.selectedProjectRoot || projectRoots[0] || ""}
              selectedMachineId={settings.selectedMachineId || "local"}
              initialTopicId={newBranchTopicId}
              initialProvider={selectedTopic?.provider ?? providerId}
              onSelectProject={(root) => {
                setNewBranchProjectRoot(root);
                onUpdateSettings({ ...settings, selectedProjectRoot: root });
              }}
              onAddProject={importProject}
              onClose={() => {
                setNewBranchOpen(false);
                setNewBranchProjectRoot(null);
              }}              onRequest={onRequest}
              onCreated={handleBranchCreated}
              onToast={onToast}
            />,
            document.body,
          )
        : null}

      {runModalOpen
        ? createPortal(
            <div
              className="orch-modal-scrim"
              role="dialog"
              aria-modal="true"
              aria-label={tr(locale, "Start a run")}
              onClick={() => {
                if (!runBusy) setRunModalOpen(false);
              }}
            >
              <section
                className="orch-modal orca-run-modal"
                onClick={(event) => event.stopPropagation()}
              >
                <header className="orch-modal-head">
                  <div>
                    <strong>{tr(locale, "Start a run")}</strong>
                    <span>
                      {selectedTopic
                        ? trf(locale, "Launch parallel workers under {topic}", {
                            topic: selectedTopic.title,
                          })
                        : selectedBranch
                          ? trf(locale, "Launch parallel workers in {branch}", {
                              branch: selectedBranch.branchName,
                            })
                          : tr(locale, "Launch parallel workers")}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={tr(locale, "Close")}
                    onClick={() => setRunModalOpen(false)}
                  >
                    <CloseIcon size={13} />
                  </button>
                </header>
                <div className="orch-modal-stack">
                  <label>
                    <span>{tr(locale, "Task")}</span>
                    <textarea
                      className="orch-textarea"
                      rows={4}
                      value={runPrompt}
                      onChange={(event) => setRunPrompt(event.target.value)}
                      placeholder={tr(locale, "Describe the change to split across parallel workers…")}
                      autoFocus
                    />
                  </label>
                  <label>
                    <span>{tr(locale, "Workers")}</span>
                    <select
                      className="orch-select"
                      value={runWorkers}
                      onChange={(event) => setRunWorkers(Number(event.target.value))}
                    >
                      {[1, 2, 3, 4].map((count) => (
                        <option key={count} value={count}>
                          {trf(locale, "{count} workers", { count })}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <footer className="orch-modal-foot">
                  <span>
                    {selectedTopic
                      ? trf(locale, "Workers inherit the context of {topic}", {
                          topic: selectedTopic.title,
                        })
                      : tr(locale, "Workers run in isolated worktrees.")}
                  </span>
                  <div>
                    <button
                      type="button"
                      className="small-button"
                      onClick={() => setRunModalOpen(false)}
                    >
                      {tr(locale, "Cancel")}
                    </button>
                    <button
                      type="button"
                      className="small-button is-accent"
                      disabled={runBusy || !runPrompt.trim()}
                      onClick={() => void startRun()}
                    >
                      <PlayIcon size={11} />
                      {runBusy ? tr(locale, "Starting…") : tr(locale, "Start run")}
                    </button>
                  </div>
                </footer>
              </section>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function toolDescription(id: string): string {
  switch (id) {
    case "fleet":
      return "Runs, plans and activity";
    case "worktrees":
      return "All checkouts and Git operations";
    case "review":
      return "Diff and inline review";
    case "chat":
      return "Worker transcript and approvals";
    case "terminal":
      return "Worktree PTY";
    case "bots":
      return "Persistent bots and inbox";
    case "design":
      return "Browser element picker";
    case "machines":
      return "Local, SSH and cloud hosts";
    default:
      return "Advanced orchestration surface";
  }
}
