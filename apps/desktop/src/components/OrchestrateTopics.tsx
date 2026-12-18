import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type {
  AgentModel,
  AgentProviderProfile,
  CoreRequest,
  CoreResponse,
  OrchestrateMemory,
  OrchestrateSnapshot,
  OrchestrateTopic,
  OrchestrateWorktree,
  WorkspaceSnapshot,
} from "../core/types";
import {
  AGENT_PROVIDER_DEFINITIONS,
  agentProviderLabel,
  agentProviderSeedModels,
  defaultModelForProvider,
  getAgentProviderProfile,
  normalizeAgentEffort,
  normalizeAgentProvider,
  normalizePermissionMode,
} from "../agentProviders";
import { resolveAgentChatStyle } from "../agentStyle";
import { effectiveWorktreeStatus, workerForWorktree } from "../core/orchestrateStatus";
import { ClaudeTimeline } from "./ClaudeTimeline";
import { CodexTimeline } from "./CodexTimeline";
import { FloatingPopover } from "./FloatingPopover";
import { WorktreeCreateModal } from "./OrchestrateWorktrees";
import { ModelEffortControl } from "./ModelEffortControl";
import { PermissionControl } from "./PermissionControl";
import {
  ChatIcon,
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  CodeIcon,
  EditIcon,
  FolderTreeIcon,
  GitIcon,
  PinIcon,
  PlusIcon,
  ProviderIcon,
  SearchIcon,
  SendUpIcon,
  SparklesIcon,
  StopIcon,
  TerminalIcon,
  ThreadIcon,
  TrashIcon,
} from "./Icons";
import { tr, trf, useUiLocale } from "../i18n";

const TOPIC_COLORS = ["#3b82f6", "#14b8a6", "#a855f7", "#f59e0b", "#ef4444", "#06b6d4"];

type TopicVisibility = "global" | "branch" | "current" | "ancestor" | "sibling";
type MemoryFilter = "all" | "pinned" | "global" | "current";

function shortThreadId(id: string | null | undefined): string {
  if (!id) return "";
  return id.length <= 16 ? id : `${id.slice(0, 8)}…${id.slice(-4)}`;
}

function topicPath(topics: OrchestrateTopic[], topicId: string): OrchestrateTopic[] {
  const path: OrchestrateTopic[] = [];
  const seen = new Set<string>();
  let current = topics.find((topic) => topic.id === topicId);
  while (current && !seen.has(current.id)) {
    path.unshift(current);
    seen.add(current.id);
    current = current.parentId ? topics.find((topic) => topic.id === current!.parentId) : undefined;
  }
  return path;
}

function topicDescendants(topics: OrchestrateTopic[], topicId: string): string[] {
  const output = [topicId];
  for (let index = 0; index < output.length; index += 1) {
    for (const topic of topics) {
      if (topic.parentId === output[index] && !output.includes(topic.id)) output.push(topic.id);
    }
  }
  return output;
}

function topicStatusLabel(status: string, locale: ReturnType<typeof useUiLocale>): string {
  const labels: Record<string, string> = {
    open: "Open",
    running: "Running",
    queued: "Queued",
    needs_you: "Needs you",
    done: "Done",
    blocked: "Blocked",
    paused: "Paused",
    failed: "Failed",
  };
  return tr(locale, labels[status] ?? status);
}

function memoryKindLabel(kind: string, locale: ReturnType<typeof useUiLocale>): string {
  const labels: Record<string, string> = {
    decision: "Decision",
    preference: "Preference",
    fact: "Fact",
    summary: "Summary",
    openQuestion: "Open question",
    open_question: "Open question",
    note: "Note",
  };
  return tr(locale, labels[kind] ?? kind);
}

function memorySourceLabel(memory: OrchestrateMemory, locale: ReturnType<typeof useUiLocale>): string {
  if (memory.scope === "global") return tr(locale, "Global");
  const title = memory.sourceTopicTitle || tr(locale, "Untitled topic");
  if (memory.scope === "branch") {
    return trf(locale, "Branch · {topic}", { topic: title });
  }
  return trf(locale, "Topic · {topic}", { topic: title });
}

function visibleMemoriesFor(
  memories: OrchestrateMemory[],
  topics: OrchestrateTopic[],
  topic: OrchestrateTopic,
): Array<{ memory: OrchestrateMemory; visibility: TopicVisibility }> {
  const pathIds = new Set(topicPath(topics, topic.id).map((item) => item.id));
  const siblingIds = new Set(
    topic.parentId
      ? topics
          .filter((item) => item.parentId === topic.parentId && item.id !== topic.id)
          .map((item) => item.id)
      : [],
  );
  const output: Array<{ memory: OrchestrateMemory; visibility: TopicVisibility }> = [];
  for (const memory of memories) {
    if (memory.scope === "global") {
      output.push({ memory, visibility: "global" });
    } else if (memory.scope === "branch" && memory.rootId === topic.rootId) {
      output.push({
        memory,
        visibility: memory.topicId === topic.id ? "current" : "branch",
      });
    } else if (memory.scope === "topic" && memory.topicId && pathIds.has(memory.topicId)) {
      output.push({
        memory,
        visibility: memory.topicId === topic.id ? "current" : "ancestor",
      });
    } else if (
      memory.scope === "topic" &&
      memory.kind === "summary" &&
      memory.topicId &&
      siblingIds.has(memory.topicId)
    ) {
      output.push({ memory, visibility: "sibling" });
    }
  }
  return output;
}

function highlightMatch(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const index = lower.indexOf(needle);
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="topics-tree-mark">{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}
export type OrchestrateTopicsView = "full" | "tree" | "thread" | "memory";

export interface OrchestrateTopicsProps {
  view?: OrchestrateTopicsView;
  selectedTopicId?: string | null;
  onSelectTopic?: (topicId: string | null) => void;
  onToggleMemory?: () => void;
  topicDetailsOpen?: boolean;
  onTopicDetailsOpenChange?: (open: boolean) => void;
  topicDetailsAnchorRef?: RefObject<HTMLElement | null>;
  headerActions?: ReactNode;
  snapshot: OrchestrateSnapshot | null;
  workspace: WorkspaceSnapshot | null;
  projectRoot: string;
  provider: string;
  providerProfiles: AgentProviderProfile[];
  selectedEffort: string;
  permissionMode: string;
  gitContext?: {
    projectName: string;
    worktreeName?: string;
    branchName?: string;
    isGit?: boolean;
    changedFiles?: number;
    additions?: number;
    deletions?: number;
    worktreeId?: string | null;
  } | null;
  focusedTopicId?: string | null;
  onFocusedTopicHandled?: () => void;
  strictSelection?: boolean;
  onCreateBranchFromTopic?: (topic: OrchestrateTopic) => void;
  canCreateBranch?: boolean;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onOpenSurface: (surface: string, targetId?: string) => void;
  onCreateTerminal: (cwd?: string | null) => Promise<string | null>;
  onContinueInTerminal: (runId: string, workerId: string) => Promise<void>;
  onToast: (message: string) => void;
}

interface TopicEditorState {
  mode: "new-main" | "new-child" | "edit";
  topic?: OrchestrateTopic;
  parentId?: string | null;
}

interface MemoryEditorState {
  mode: "new" | "edit";
  memory?: OrchestrateMemory;
}

interface DeleteTarget {
  kind: "topic" | "memory";
  id: string;
  label: string;
}

export function OrchestrateTopics({
  view = "full",
  selectedTopicId: controlledSelectedTopicId,
  onSelectTopic,
  onToggleMemory,
  topicDetailsOpen = false,
  onTopicDetailsOpenChange,
  topicDetailsAnchorRef,
  headerActions,
  snapshot,
  workspace,
  projectRoot,
  provider,
  providerProfiles,
  selectedEffort,
  permissionMode,
  gitContext,
  focusedTopicId,
  onFocusedTopicHandled,
  strictSelection = false,
  onCreateBranchFromTopic,
  canCreateBranch = true,
  onRequest,
  onOpenSurface,
  onCreateTerminal,
  onContinueInTerminal,
  onToast,
}: OrchestrateTopicsProps) {
  const locale = useUiLocale();
  const topics = snapshot?.topics ?? [];
  const memories = snapshot?.topicMemories ?? [];
  const worktrees = snapshot?.worktrees ?? [];
  const [internalSelectedTopicId, setInternalSelectedTopicId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("lumina.orchestrate.topic");
    } catch {
      return null;
    }
  });
  const selectedTopicId =
    controlledSelectedTopicId !== undefined
      ? controlledSelectedTopicId
      : internalSelectedTopicId;
  const selectTopic = (topicId: string | null) => {
    if (controlledSelectedTopicId === undefined) {
      setInternalSelectedTopicId(topicId);
    }
    onSelectTopic?.(topicId);
  };
  const [treeQuery, setTreeQuery] = useState("");
  const [showMemory, setShowMemory] = useState(false);
  const [memoryFilter, setMemoryFilter] = useState<MemoryFilter>("all");
  const [memoryQuery, setMemoryQuery] = useState("");
  const [composerText, setComposerText] = useState("");
  const [sending, setSending] = useState(false);
  const [topicEditor, setTopicEditor] = useState<TopicEditorState | null>(null);
  const [memoryEditor, setMemoryEditor] = useState<MemoryEditorState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [dragTopicId, setDragTopicId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; mode: "into" | "before" | "after" } | null>(null);
  const [showCreateWorktree, setShowCreateWorktree] = useState(false);
  const [showLinkWorktree, setShowLinkWorktree] = useState(false);
  const [providerModels, setProviderModels] = useState<Partial<Record<string, AgentModel[]>>>({});
  const requestedProviderModelsRef = useRef<Map<string, string>>(new Map());
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const fallbackTopicDetailsAnchorRef = useRef<HTMLElement | null>(null);

  const selectedTopic = useMemo(() => {
    const exact = topics.find((topic) => topic.id === selectedTopicId) ?? null;
    if (exact || strictSelection) return exact;
    return (
      topics.find((topic) => topic.kind === "main") ??
      topics[0] ??
      null
    );
  }, [selectedTopicId, strictSelection, topics]);
  const embeddedTree = view === "tree";
  const embeddedThread = view === "thread";
  const embeddedMemory = view === "memory";
  const memoryVisible = embeddedMemory || (view === "full" && showMemory);
  const linkedWorktrees = selectedTopic
    ? worktrees.filter((worktree) => worktree.topicId === selectedTopic.id)
    : [];
  const linkableWorktrees = worktrees.filter(
    (worktree) => worktree.topicId !== selectedTopic?.id,
  );

  useEffect(() => {
    if (strictSelection || !topics.length) return;
    if (!selectedTopicId || !topics.some((topic) => topic.id === selectedTopicId)) {
      const next = topics.find((topic) => topic.kind === "main") ?? topics[0];
      selectTopic(next.id);
    }
  }, [selectedTopicId, strictSelection, topics]);

  useEffect(() => {
    if (!focusedTopicId) return;
    if (topics.some((topic) => topic.id === focusedTopicId)) {
      selectTopic(focusedTopicId);
      setShowMemory(false);
    }
    onFocusedTopicHandled?.();
  }, [focusedTopicId, onFocusedTopicHandled, snapshot?.topics]);

  useEffect(() => {
    if (!selectedTopicId) return;
    try {
      window.localStorage.setItem("lumina.orchestrate.topic", selectedTopicId);
    } catch {
      // Optional in restricted previews.
    }
  }, [selectedTopicId]);

  useEffect(() => {
    setComposerText("");
  }, [selectedTopic?.id]);

  useEffect(() => {
    const element = timelineRef.current;
    if (!element) return;
    const frame = window.requestAnimationFrame(() => {
      element.scrollTop = element.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedTopic?.id, selectedTopic?.transcript.length, selectedTopic?.status]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, OrchestrateTopic[]>();
    for (const topic of topics) {
      const key = topic.parentId ?? null;
      const list = map.get(key) ?? [];
      list.push(topic);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((left, right) => left.sortOrder - right.sortOrder || left.createdAt - right.createdAt);
    }
    return map;
  }, [topics]);

  const searchMatchedIds = useMemo(() => {
    const query = treeQuery.trim().toLowerCase();
    if (!query) return null;
    const matches = new Set<string>();
    const byId = new Map(topics.map((topic) => [topic.id, topic]));
    for (const topic of topics) {
      if (`${topic.title} ${topic.description}`.toLowerCase().includes(query)) {
        matches.add(topic.id);
        let parent = topic.parentId ? byId.get(topic.parentId) : undefined;
        while (parent) {
          matches.add(parent.id);
          parent = parent.parentId ? byId.get(parent.parentId) : undefined;
        }
      }
    }
    return matches;
  }, [treeQuery, topics]);

  const path = selectedTopic ? topicPath(topics, selectedTopic.id) : [];
  const selectedProvider = normalizeAgentProvider(selectedTopic?.provider || provider || "codex");
  const selectedProviderLabel = agentProviderLabel(selectedProvider);
  const selectedProviderProfile = getAgentProviderProfile(providerProfiles, selectedProvider);
  const fetchedProviderModels = providerModels[selectedProvider] ?? [];
  const selectedProviderModels = fetchedProviderModels.length
    ? fetchedProviderModels
    : agentProviderSeedModels(selectedProvider);
  const selectedChatStyle = resolveAgentChatStyle(selectedProvider, selectedProviderLabel);
  const activeModel =
    selectedTopic?.model?.trim() ||
    selectedProviderProfile.defaultModel.trim() ||
    selectedProviderModels.find((model) => model.isDefault)?.id ||
    defaultModelForProvider(selectedProvider);
  const activeEffort = normalizeAgentEffort(
    selectedProvider,
    selectedTopic?.reasoningEffort ||
      selectedProviderProfile.reasoningEffort ||
      selectedEffort,
  );
  const activePermissionMode = normalizePermissionMode(
    selectedProvider,
    selectedTopic?.permissionMode ||
      selectedProviderProfile.permissionMode ||
      permissionMode,
  );

  useEffect(() => {
    if (!selectedProvider) return;
    const signature = [
      selectedProviderProfile.executable,
      selectedProviderProfile.configDir,
      selectedProviderProfile.defaultModel,
    ].join("|");
    if (requestedProviderModelsRef.current.get(selectedProvider) === signature) return;
    requestedProviderModelsRef.current.set(selectedProvider, signature);
    void onRequest({ method: "agentListModels", params: { provider: selectedProvider } })
      .then((response) => {
        const models = response?.kind === "agentModels" ? response.data : [];
        setProviderModels((previous) => ({ ...previous, [selectedProvider]: models }));
      })
      .catch(() => {
        setProviderModels((previous) => ({ ...previous, [selectedProvider]: [] }));
      });
  }, [
    onRequest,
    selectedProvider,
    selectedProviderProfile.configDir,
    selectedProviderProfile.defaultModel,
    selectedProviderProfile.executable,
  ]);

  const isRunning = Boolean(selectedTopic && ["running", "queued"].includes(selectedTopic.status));
  const needsYou = selectedTopic?.status === "needs_you";
  const canStop = Boolean(selectedTopic && ["running", "queued", "needs_you"].includes(selectedTopic.status));

  const visibleMemories = useMemo(
    () => (selectedTopic ? visibleMemoriesFor(memories, topics, selectedTopic) : []),
    [memories, selectedTopic, topics],
  );

  const memoryStats = useMemo(() => {
    return {
      global: memories.filter((memory) => memory.scope === "global").length,
      branch: memories.filter((memory) => memory.scope === "branch").length,
      current: visibleMemories.filter(
        (entry) => entry.visibility === "current" || entry.visibility === "ancestor",
      ).length,
      pinned: memories.filter((memory) => memory.pinned).length,
    };
  }, [memories, visibleMemories]);

  const filteredMemoryList = useMemo(() => {
    const query = memoryQuery.trim().toLowerCase();
    return visibleMemories
      .map((entry) => entry)
      .filter((entry) => {
        if (memoryFilter === "pinned") return entry.memory.pinned;
        if (memoryFilter === "global") return entry.memory.scope === "global";
        if (memoryFilter === "current") {
          return entry.visibility === "current" || entry.visibility === "ancestor";
        }
        return true;
      })
      .filter((entry) => {
        if (!query) return true;
        const memory = entry.memory;
        return (
          memory.content.toLowerCase().includes(query) ||
          memory.tags.some((tag) => tag.toLowerCase().includes(query)) ||
          (memory.sourceTopicTitle ?? "").toLowerCase().includes(query)
        );
      })
      .sort(
        (left, right) =>
          Number(right.memory.pinned) - Number(left.memory.pinned) ||
          right.memory.importance - left.memory.importance ||
          right.memory.updatedAt - left.memory.updatedAt,
      );
  }, [memoryFilter, memoryQuery, visibleMemories]);

  const request = async (value: CoreRequest) => {
    const response = await onRequest(value);
    return response?.kind === "orchestrate" ? response.data : null;
  };

  const createTopic = async (input: {
    title: string;
    description: string;
    parentId: string | null;
    provider: string;
    model: string;
    reasoningEffort: string;
    permissionMode: string;
  }) => {
    const before = new Set(topics.map((topic) => topic.id));
    const data = await request({
      method: "orchestrateTopicCreate",
      params: {
        title: input.title,
        description: input.description || null,
        parentId: input.parentId,
        provider: input.provider,
        model: input.model || null,
        reasoningEffort: input.reasoningEffort || null,
        permissionMode: input.permissionMode || null,
        projectRoot: projectRoot || workspace?.root || null,
      },
    });
    if (!data) return;
    const created = data.topics.find((topic) => !before.has(topic.id));
    setTopicEditor(null);
    if (created) selectTopic(created.id);
    onToast(
      created?.kind === "subtopic"
        ? tr(locale, "Subtopic created")
        : tr(locale, "Topic created"),
    );
  };

  const updateTopic = async (
    topicId: string,
    patch: {
      title?: string;
      description?: string;
      status?: string;
      collapsed?: boolean;
      provider?: string;
      model?: string;
      reasoningEffort?: string;
      permissionMode?: string;
    },
    options: { silent?: boolean } = {},
  ) => {
    const data = await request({
      method: "orchestrateTopicUpdate",
      params: {
        topicId,
        title: patch.title ?? null,
        description: patch.description ?? null,
        status: patch.status ?? null,
        parentId: null,
        collapsed: patch.collapsed ?? null,
        provider: patch.provider ?? null,
        model: patch.model ?? null,
        reasoningEffort: patch.reasoningEffort ?? null,
        permissionMode: patch.permissionMode ?? null,
      },
    });
    if (data && !options.silent) onToast(tr(locale, "Topic updated"));
    return data;
  };

  const saveSelectedTopicSettings = (patch: {
    model?: string;
    reasoningEffort?: string;
    permissionMode?: string;
  }) => {
    if (!selectedTopic) return;
    void updateTopic(selectedTopic.id, patch, { silent: true });
  };

  const moveTopic = async (
    draggedId: string,
    targetId: string,
    mode: "into" | "before" | "after",
  ) => {
    const target = topics.find((topic) => topic.id === targetId);
    if (!target || draggedId === targetId) return;
    const parentId = mode === "into" ? target.id : target.parentId;
    if (parentId && topicDescendants(topics, draggedId).includes(parentId)) {
      onToast(tr(locale, "A topic cannot move under its own subtopic."));
      return;
    }
    const data = await request({
      method: "orchestrateTopicMove",
      params: {
        topicId: draggedId,
        parentId: parentId || null,
        beforeId: mode === "before" ? target.id : null,
        afterId: mode === "after" ? target.id : null,
      },
    });
    if (data) onToast(tr(locale, "Topic moved"));
  };

  const removeTopic = async (topicId: string) => {
    const target = topics.find((topic) => topic.id === topicId);
    const removed = new Set(topicDescendants(topics, topicId));
    const data = await request({
      method: "orchestrateTopicDelete",
      params: { topicId },
    });
    if (!data) return;
    if (selectedTopicId && removed.has(selectedTopicId)) {
      const fallback =
        data.topics.find((topic) => topic.id === target?.parentId) ??
        data.topics.find((topic) => topic.kind === "main") ??
        data.topics[0];
      selectTopic(fallback?.id ?? null);
    }
    setDeleteTarget(null);
    onToast(tr(locale, "Topic deleted"));
  };

  const sendTopicMessage = async () => {
    if (!selectedTopic || sending) return;
    const text = composerText.trim();
    if (!text) return;
    setSending(true);
    try {
      const data = await request({
        method: "orchestrateTopicMessage",
        params: { topicId: selectedTopic.id, text },
      });
      if (data) setComposerText("");
    } finally {
      setSending(false);
    }
  };

  const stopTopic = async () => {
    if (!selectedTopic) return;
    await request({
      method: "orchestrateTopicStop",
      params: { topicId: selectedTopic.id },
    });
  };

  const respondTopicApproval = async (requestId: string, decision: string) => {
    if (!selectedTopic) return;
    await request({
      method: "orchestrateTopicRespondApproval",
      params: { topicId: selectedTopic.id, requestId, decision, answer: null },
    });
  };

  const mergeSelectedTopic = async () => {
    if (!selectedTopic) return;
    const data = await request({
      method: "orchestrateTopicMerge",
      params: { topicId: selectedTopic.id },
    });
    if (data) onToast(tr(locale, "Merged into parent shared memory"));
  };

  const attachWorktreeToTopic = async (worktree: OrchestrateWorktree) => {
    if (!selectedTopic) return;
    const data = await request({
      method: "orchestrateTopicAttachWorktree",
      params: { topicId: selectedTopic.id, worktreeId: worktree.id },
    });
    if (data) {
      setShowLinkWorktree(false);
      onToast(
        trf(locale, "Linked {worktree} to {topic}", {
          worktree: worktree.name,
          topic: selectedTopic.title,
        }),
      );
    }
  };

  const detachWorktreeFromTopic = async (worktree: OrchestrateWorktree) => {
    if (!selectedTopic) return;
    const data = await request({
      method: "orchestrateTopicDetachWorktree",
      params: { topicId: selectedTopic.id, worktreeId: worktree.id },
    });
    if (data) {
      onToast(
        trf(locale, "Unlinked {worktree} from {topic}", {
          worktree: worktree.name,
          topic: selectedTopic.title,
        }),
      );
    }
  };

  const openWorktreeTerminal = async (worktree: OrchestrateWorktree) => {
    const worker = workerForWorktree(worktree, snapshot);
    if (
      worker?.sessionId &&
      worktree.runId &&
      !["queued", "running", "needs_you"].includes(worker.status)
    ) {
      await onContinueInTerminal(worktree.runId, worker.id);
      return;
    }
    const sessionId = await onCreateTerminal(worktree.path);
    if (sessionId) {
      onOpenSurface("terminal");
      onToast(trf(locale, "Opened terminal in {name}", { name: worktree.name }));
    }
  };

  const toggleMemoryPin = async (memory: OrchestrateMemory) => {
    await request({
      method: "orchestrateMemoryUpdate",
      params: {
        memoryId: memory.id,
        content: null,
        kind: null,
        scope: null,
        topicId: null,
        importance: null,
        pinned: !memory.pinned,
        tags: null,
      },
    });
  };

  const saveMemory = async (input: {
    mode: "new" | "edit";
    id?: string;
    content: string;
    kind: string;
    scope: string;
    topicId: string | null;
    importance: number;
    pinned: boolean;
    tags: string[];
  }) => {
    const data =
      input.mode === "edit" && input.id
        ? await request({
            method: "orchestrateMemoryUpdate",
            params: {
              memoryId: input.id,
              content: input.content,
              kind: input.kind,
              scope: input.scope,
              topicId: input.scope === "global" ? null : input.topicId,
              importance: input.importance,
              pinned: input.pinned,
              tags: input.tags,
            },
          })
        : await request({
            method: "orchestrateMemoryCreate",
            params: {
              content: input.content,
              kind: input.kind,
              scope: input.scope,
              topicId: input.scope === "global" ? null : input.topicId,
              importance: input.importance,
              pinned: input.pinned,
              tags: input.tags,
            },
          });
    if (data) {
      setMemoryEditor(null);
      onToast(input.mode === "edit" ? tr(locale, "Memory updated") : tr(locale, "Memory added"));
    }
  };

  const removeMemory = async (memoryId: string) => {
    const data = await request({
      method: "orchestrateMemoryDelete",
      params: { memoryId },
    });
    if (data) {
      setDeleteTarget(null);
      onToast(tr(locale, "Memory deleted"));
    }
  };

  const renderTreeNodes = (parentId: string | null, depth: number) => {
    const nodes = childrenByParent.get(parentId) ?? [];
    return nodes.map((topic) => {
      if (searchMatchedIds && !searchMatchedIds.has(topic.id)) return null;
      const children = childrenByParent.get(topic.id) ?? [];
      const hasChildren = children.length > 0;
      const expanded = searchMatchedIds ? true : !topic.collapsed;
      const selected = selectedTopic?.id === topic.id;
      const drop = dropTarget?.id === topic.id ? dropTarget.mode : null;
      const linkedWorktreeCount = worktrees.filter(
        (worktree) => worktree.topicId === topic.id,
      ).length;
      return (
        <div key={topic.id} className="topics-tree-node">
          <div
            className={`topics-tree-row ${selected ? "is-selected" : ""} ${drop ? `is-drop-${drop}` : ""}`}
            style={{ ["--topic-depth" as string]: depth }}
            draggable
            onClick={() => selectTopic(topic.id)}
            onDragStart={(event: ReactDragEvent<HTMLDivElement>) => {
              setDragTopicId(topic.id);
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", topic.id);
            }}
            onDragEnd={() => {
              setDragTopicId(null);
              setDropTarget(null);
            }}
            onDragOver={(event: ReactDragEvent<HTMLDivElement>) => {
              if (!dragTopicId || dragTopicId === topic.id) return;
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              const ratio = (event.clientY - rect.top) / Math.max(1, rect.height);
              const mode = ratio < 0.28 ? "before" : ratio > 0.72 ? "after" : "into";
              setDropTarget({ id: topic.id, mode });
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setDropTarget((current) => (current?.id === topic.id ? null : current));
              }
            }}
            onDrop={(event: ReactDragEvent<HTMLDivElement>) => {
              event.preventDefault();
              const mode = dropTarget?.id === topic.id ? dropTarget.mode : "into";
              const dragged = dragTopicId ?? event.dataTransfer.getData("text/plain");
              setDragTopicId(null);
              setDropTarget(null);
              if (dragged && dragged !== topic.id) void moveTopic(dragged, topic.id, mode);
            }}
          >
            <button
              type="button"
              className={`topics-tree-toggle ${hasChildren ? "" : "is-leaf"} ${expanded ? "is-expanded" : ""}`}
              aria-label={tr(locale, expanded ? "Collapse" : "Expand")}
              onClick={(event) => {
                event.stopPropagation();
                if (hasChildren) {
                  void updateTopic(topic.id, { collapsed: !topic.collapsed }, { silent: true });
                }
              }}
            >
              {hasChildren ? <ChevronIcon size={10} /> : null}
            </button>
            <span
              className={`topics-tree-dot status-${topic.status}`}
              style={{ ["--topic-color" as string]: topic.color }}
            />
            <div className="topics-tree-label">
              <strong>{highlightMatch(topic.title, treeQuery)}</strong>
              <span>
                {topic.kind === "main" ? tr(locale, "Main") : tr(locale, "Subtopic")}
                {topic.transcript.length > 0 ? ` · ${topic.transcript.length}` : ""}
                {linkedWorktreeCount > 0
                  ? ` · ${trf(locale, "{count} worktrees", { count: linkedWorktreeCount })}`
                  : ""}
              </span>
            </div>
            <div className="topics-tree-row-actions">
              <button
                type="button"
                className="small-button"
                title={tr(locale, "New subtopic")}
                onClick={(event) => {
                  event.stopPropagation();
                  setTopicEditor({ mode: "new-child", parentId: topic.id });
                }}
              >
                <PlusIcon size={10} />
              </button>
              <button
                type="button"
                className="small-button"
                title={tr(locale, "Edit topic")}
                onClick={(event) => {
                  event.stopPropagation();
                  setTopicEditor({ mode: "edit", topic });
                }}
              >
                <EditIcon size={10} />
              </button>
              <button
                type="button"
                className="small-button is-danger"
                title={tr(locale, "Delete topic")}
                onClick={(event) => {
                  event.stopPropagation();
                  setDeleteTarget({ kind: "topic", id: topic.id, label: topic.title });
                }}
              >
                <TrashIcon size={10} />
              </button>
            </div>
          </div>
          {hasChildren && expanded ? renderTreeNodes(topic.id, depth + 1) : null}
        </div>
      );
    });
  };

  const resolvedTopicDetailsAnchorRef = topicDetailsAnchorRef ?? fallbackTopicDetailsAnchorRef;
  const closeTopicDetails = () => {
    if (embeddedThread) onTopicDetailsOpenChange?.(false);
  };
  const topicDescription = selectedTopic?.description ? (
    <div className="topics-thread-description">{selectedTopic.description}</div>
  ) : null;
  const topicMemoryNote = selectedTopic && selectedTopic.memoryIds.length > 0 ? (
    <div className="topics-thread-memory-note">
      <SparklesIcon size={10} />
      {trf(locale, "{count} shared memories injected into this turn", {
        count: selectedTopic.memoryIds.length,
      })}
    </div>
  ) : null;
  const topicActionButtons = selectedTopic ? (
  <div className="topics-thread-actions">
    {onCreateBranchFromTopic ? (
      canCreateBranch ? (
        <button
          type="button"
          className="small-button"
          data-orca-new-worktree-from-topic="true"
          onClick={() => {
            closeTopicDetails();
            onCreateBranchFromTopic(selectedTopic);
          }}
        >
          <GitIcon size={10} />
          {tr(locale, "New worktree")}
        </button>
      ) : null
    ) : (
      <button
        type="button"
        className="small-button"
        onClick={() => {
            closeTopicDetails();
            setTopicEditor({ mode: "new-child", parentId: selectedTopic.id });
          }}
      >
        <PlusIcon size={10} />
        {tr(locale, "Subtopic")}
      </button>
    )}
    <button
      type="button"
      className="small-button"
      onClick={() => {
        closeTopicDetails();
        setTopicEditor({ mode: "edit", topic: selectedTopic });
      }}
    >
      <EditIcon size={10} />
      {tr(locale, "Edit")}
    </button>
    {selectedTopic.parentId ? (
      <button type="button" className="small-button" onClick={() => {
          closeTopicDetails();
          void mergeSelectedTopic();
        }}>
        <CheckIcon size={10} />
        {tr(locale, "Merge to parent")}
      </button>
    ) : null}
    <button
      type="button"
      className={`small-button ${!embeddedThread && showMemory ? "is-accent" : ""}`}
      onClick={() => {
        closeTopicDetails();
        if (embeddedThread && onToggleMemory) {
          onToggleMemory();
        } else {
          setShowMemory((value) => !value);
        }
      }}
    >
      <SparklesIcon size={10} />
      {trf(locale, "Shared memory {count}", { count: visibleMemories.length })}
    </button>
    {!onCreateBranchFromTopic ? (
      <button
        type="button"
        className="small-button"
        onClick={() => {
          closeTopicDetails();
          setShowCreateWorktree(true);
        }}
      >
        <GitIcon size={10} />
        {tr(locale, "Worktree")}
      </button>
    ) : null}
    <button
      type="button"
      className="small-button"
      onClick={() => {
        closeTopicDetails();
        setShowLinkWorktree(true);
      }}
    >
      <PlusIcon size={10} />
      {tr(locale, "Link")}
    </button>
    {headerActions}
  </div>
  ) : null;
  const linkedWorktreesSection = selectedTopic ? (
  <div className="topics-worktree-section">
    <div className="topics-worktree-section-head">
      <span>
        <GitIcon size={11} />
        {trf(locale, "Linked worktrees {count}", {
          count: linkedWorktrees.length,
        })}
      </span>
      <div>
        {!onCreateBranchFromTopic ? (
          <button
            type="button"
            className="small-button"
            onClick={() => {
              closeTopicDetails();
              setShowCreateWorktree(true);
            }}
          >
            <PlusIcon size={10} />
            {tr(locale, "New")}
          </button>
        ) : null}
        <button
          type="button"
          className="small-button"
          onClick={() => {
            closeTopicDetails();
            setShowLinkWorktree(true);
          }}
        >
          {tr(locale, "Link existing")}
        </button>
      </div>
    </div>
    {linkedWorktrees.length > 0 ? (
      <div className="topics-worktree-list">
        {linkedWorktrees.map((worktree) => {
          const run = worktree.runId
            ? snapshot?.runs.find((item) => item.id === worktree.runId) ?? null
            : null;
          const worker = workerForWorktree(worktree, snapshot);
          const status = effectiveWorktreeStatus(worktree, snapshot);
          return (
            <article
              key={worktree.id}
              className="topics-worktree-card"
              data-topic-worktree-id={worktree.id}
            >
              <div className="topics-worktree-card-main">
                <strong>{worktree.name}</strong>
                <span>{worktree.branch}</span>
              </div>
              <div className="topics-worktree-card-meta">
                <span className={`topics-worktree-status is-${status}`}>
                  {tr(locale, status)}
                </span>
                {worker ? (
                  <span>
                    {worker.id} · {tr(locale, worker.status)}
                  </span>
                ) : (
                  <span>{tr(locale, "No worker")}</span>
                )}
                <span>+{worktree.additions}</span>
                <span>−{worktree.deletions}</span>
              </div>
              <div className="topics-worktree-card-actions">
                {run && worker ? (
                  <button
                    type="button"
                    className="small-button"
                    onClick={() => {
                    closeTopicDetails();
                    onOpenSurface("chat", `${run.id}:${worker.id}`);
                  }}
                  >
                    <ChatIcon size={10} />
                    {tr(locale, "Chat")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="small-button"
                  onClick={() => {
                  closeTopicDetails();
                  onOpenSurface("review", worktree.id);
                }}
                >
                  <CodeIcon size={10} />
                  {tr(locale, "Review")}
                </button>
                <button
                  type="button"
                  className="small-button"
                  onClick={() => {
                  closeTopicDetails();
                  onOpenSurface("worktrees", worktree.id);
                }}
                >
                  <GitIcon size={10} />
                  {tr(locale, "Worktree")}
                </button>
                <button
                  type="button"
                  className="small-button"
                  onClick={() => {
                  closeTopicDetails();
                  void openWorktreeTerminal(worktree);
                }}
                >
                  <TerminalIcon size={10} />
                  {worker?.sessionId ? tr(locale, "Resume") : tr(locale, "Terminal")}
                </button>
                <button
                  type="button"
                  className="small-button is-danger"
                  title={tr(locale, "Unlink worktree")}
                  onClick={() => void detachWorktreeFromTopic(worktree)}
                >
                  <CloseIcon size={10} />
                  {tr(locale, "Unlink")}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    ) : (
      <div className="topics-worktree-empty">
        <span>
          {onCreateBranchFromTopic
            ? tr(
                locale,
                "No branch linked yet. Create a branch or link an existing checkout.",
              )
            : tr(
                locale,
                "No worktree linked yet. Create one from this topic or link an existing checkout.",
              )}
        </span>
        {!onCreateBranchFromTopic ? (
          <button
            type="button"
            className="small-button"
            onClick={() => {
              closeTopicDetails();
              setShowCreateWorktree(true);
            }}
          >
            <GitIcon size={10} />
            {tr(locale, "Create worktree")}
          </button>
        ) : null}
      </div>
    )}
  </div>
  ) : null;

  return (
    <div className={`topics-workspace view-${view}`}>
      {view !== "thread" && view !== "memory" ? (
      <aside className="topics-tree-panel">
        <header className="topics-panel-head">
          <div>
            <strong>{tr(locale, "Orca Topics")}</strong>
            <span>
              {embeddedTree
                ? tr(locale, "Topic tree · independent threads · shared memory")
                : tr(locale, "Main topics, subtopics, independent threads")}
            </span>
          </div>
          {embeddedTree ? (
            <ProviderIcon
              provider={normalizeAgentProvider(provider)}
              label={agentProviderLabel(normalizeAgentProvider(provider))}
              size={15}
            />
          ) : (
            <button
              type="button"
              className="small-button is-accent"
              onClick={() => setTopicEditor({ mode: "new-main", parentId: null })}
            >
              <PlusIcon size={11} />
              {tr(locale, "New topic")}
            </button>
          )}
        </header>
        <div className="topics-tree-search">
          <SearchIcon size={12} />
          <input
            className="orch-input"
            value={treeQuery}
            onChange={(event) => setTreeQuery(event.target.value)}
            placeholder={tr(locale, "Search topics…")}
          />
        </div>
        {embeddedTree ? (
          <>
            <button
              type="button"
              className="small-button is-accent topics-orca-new"
              onClick={() => setTopicEditor({ mode: "new-main", parentId: null })}
            >
              <PlusIcon size={11} />
              {tr(locale, "New main topic")}
            </button>
            <div className="topics-tree-caption">
              <span>{tr(locale, "Topic tree")}</span>
              <span>{topics.length}</span>
            </div>
          </>
        ) : null}
        <div className="topics-tree-scroll">
          {topics.length > 0 ? (
            renderTreeNodes(null, 0)
          ) : (
            <div className="topics-tree-empty">
              <FolderTreeIcon size={18} />
              <strong>{tr(locale, "No topics yet")}</strong>
              <span>{tr(locale, "Create a main topic to start.")}</span>
              <button
                type="button"
                className="small-button is-accent"
                onClick={() => setTopicEditor({ mode: "new-main", parentId: null })}
              >
                <PlusIcon size={11} />
                {tr(locale, "New topic")}
              </button>
            </div>
          )}
        </div>
        <footer className="topics-tree-foot">
          <span>{trf(locale, "{count} topics", { count: topics.length })}</span>
          <button
            type="button"
            className="small-button"
            onClick={() =>
              embeddedTree && onToggleMemory
                ? onToggleMemory()
                : setShowMemory((value) => !value)
            }
          >
            <SparklesIcon size={10} />
            {trf(
              locale,
              embeddedTree ? "Shared memory {count}" : "Memory {count}",
              { count: visibleMemories.length },
            )}
          </button>
        </footer>
      </aside>
      ) : null}

      {view !== "tree" ? (
      <section
        className={`topics-thread-panel ${embeddedThread ? "is-orca-thread" : ""} ${embeddedMemory ? "is-orca-memory" : ""}`}
      >
        {embeddedThread && selectedTopic ? (
          <FloatingPopover
            open={Boolean(topicDetailsOpen)}
            anchorRef={resolvedTopicDetailsAnchorRef}
            onDismiss={() => onTopicDetailsOpenChange?.(false)}
            placement="bottom-end"
            className="topics-details-popover"
            ariaLabel={tr(locale, "Chat details")}
          >
            <div className="topics-details-popover-body" data-orca-topic-details-popover="true">
              <div className="topics-details-popover-top">
                <div className="topics-details-popover-meta">
                  <span className={`topics-status-chip status-${selectedTopic.status}`}>
                    {topicStatusLabel(selectedTopic.status, locale)}
                  </span>
                  <span className="topics-thread-id" title={selectedTopic.sessionId ?? undefined}>
                    <ThreadIcon size={10} />
                    {selectedTopic.sessionId
                      ? shortThreadId(selectedTopic.sessionId)
                      : tr(locale, "New thread")}
                  </span>
                </div>
                <button
                  type="button"
                  className="square-icon-button topics-details-close"
                  aria-label={tr(locale, "Close chat details")}
                  title={tr(locale, "Close chat details")}
                  onClick={() => onTopicDetailsOpenChange?.(false)}
                >
                  <CloseIcon size={11} />
                </button>
              </div>
              {topicDescription}
              {topicActionButtons}
              {topicMemoryNote}
              {linkedWorktreesSection}
            </div>
          </FloatingPopover>
        ) : null}

        {memoryVisible ? (
          <div className="topics-memory-panel">

          <header className="topics-memory-head">
            <div>
              {embeddedMemory ? (
                <span className="topics-memory-kicker">{tr(locale, "Memory layer")}</span>
              ) : null}
              <strong>{tr(locale, "Shared memory")}</strong>
              <span>{trf(locale, "{count} visible", { count: visibleMemories.length })}</span>
            </div>
            {selectedTopic ? (
              <span
                className="topics-memory-active-agent"
                data-orca-memory-agent={selectedProvider}
                title={selectedProviderLabel}
              >
                <ProviderIcon provider={selectedProvider} label={selectedProviderLabel} size={10} />
                <span>{selectedProviderLabel}</span>
              </span>
            ) : null}
            {embeddedMemory ? (
              <button
                type="button"
                className="square-icon-button"
                aria-label={tr(locale, "Close shared memory")}
                title={tr(locale, "Close shared memory")}
                onClick={() => onToggleMemory?.()}
              >
                <CloseIcon size={12} />
              </button>
            ) : (
              <button
                type="button"
                className="small-button"
                onClick={() => setShowMemory(false)}
              >
                <ChevronIcon size={10} />
                {tr(locale, "Back to thread")}
              </button>
            )}
          </header>
          <div className="topics-memory-stats">
            <div className="topics-memory-stat">
              <strong>{memoryStats.global}</strong>
              <span>{tr(locale, "Global")}</span>
            </div>
            <div className="topics-memory-stat">
              <strong>{memoryStats.branch}</strong>
              <span>{tr(locale, "Branch")}</span>
            </div>
            <div className="topics-memory-stat">
              <strong>{memoryStats.current}</strong>
              <span>{tr(locale, "Current")}</span>
            </div>
            <div className="topics-memory-stat">
              <strong>{memoryStats.pinned}</strong>
              <span>{tr(locale, "Pinned")}</span>
            </div>
          </div>
          <div className="topics-memory-tools">
            <div className="topics-memory-filter">
              {(["all", "pinned", "global", "current"] as MemoryFilter[]).map((filter) => (
                <button
                  key={filter}
                  type="button"
                  className={memoryFilter === filter ? "is-active" : ""}
                  onClick={() => setMemoryFilter(filter)}
                >
                  {tr(
                    locale,
                    filter === "all"
                      ? "All"
                      : filter === "pinned"
                        ? "Pinned"
                        : filter === "global"
                          ? "Global"
                          : "Current",
                  )}
                </button>
              ))}
            </div>
            <div className="topics-memory-search">
              <SearchIcon size={11} />
              <input
                className="orch-input"
                value={memoryQuery}
                onChange={(event) => setMemoryQuery(event.target.value)}
                placeholder={tr(locale, "Search shared memory…")}
              />
            </div>
          </div>
          <div className="topics-memory-scroll">
            {filteredMemoryList.length > 0 ? (
              filteredMemoryList.map(({ memory }) => (
                <article
                  key={memory.id}
                  className={`topics-memory-card ${memory.pinned ? "is-pinned" : ""}`}
                >
                  <div className="topics-memory-card-head">
                    <span className={`topics-memory-kind kind-${memory.kind}`}>
                      {memoryKindLabel(memory.kind, locale)}
                    </span>
                    <button
                      type="button"
                      className={`square-icon-button ${memory.pinned ? "is-accent" : ""}`}
                      onClick={() => void toggleMemoryPin(memory)}
                      title={memory.pinned ? tr(locale, "Unpin") : tr(locale, "Pin")}
                    >
                      <PinIcon size={10} />
                    </button>
                  </div>
                  <p className="topics-memory-content">{memory.content}</p>
                  <div className="topics-memory-foot">
                    <span className="topics-memory-source" title={memorySourceLabel(memory, locale)}>
                      {memorySourceLabel(memory, locale)}
                    </span>
                    <span>{trf(locale, "Used {count}", { count: memory.useCount })}</span>
                    <div className="topics-memory-actions">
                      <button
                        type="button"
                        className="square-icon-button"
                        onClick={() => setMemoryEditor({ mode: "edit", memory })}
                        title={tr(locale, "Edit memory")}
                      >
                        <EditIcon size={10} />
                      </button>
                      <button
                        type="button"
                        className="square-icon-button is-danger"
                        onClick={() =>
                          setDeleteTarget({ kind: "memory", id: memory.id, label: memory.content })
                        }
                        title={tr(locale, "Delete memory")}
                      >
                        <TrashIcon size={10} />
                      </button>
                    </div>
                  </div>
                </article>
              ))
            ) : (
              <div className="topics-memory-empty">
                <SparklesIcon size={18} />
                <strong>{tr(locale, "No shared memories here yet")}</strong>
                <span>
                  {tr(
                    locale,
                    "Durable decisions, preferences and facts are captured automatically each turn.",
                  )}
                </span>
              </div>
            )}
          </div>
          <div className="topics-memory-add">
            <button
              type="button"
              className="small-button"
              onClick={() => setMemoryEditor({ mode: "new" })}
            >
              <PlusIcon size={11} />
              {tr(locale, "Add memory")}
            </button>
          </div>
          {embeddedMemory && selectedTopic ? (
            <div className="topics-memory-thread-info">
              <div className="topics-memory-thread-head">
                <span>{tr(locale, "Current thread")}</span>
                <span
                  className="topics-memory-agent-chip"
                  data-orca-memory-agent={selectedProvider}
                  title={selectedProviderLabel}
                >
                  <ProviderIcon provider={selectedProvider} label={selectedProviderLabel} size={10} />
                  <span>{selectedProviderLabel}</span>
                </span>
                <strong>{topicStatusLabel(selectedTopic.status, locale)}</strong>
              </div>
              <dl>
                <div>
                  <dt>{tr(locale, "Type")}</dt>
                  <dd>
                    {selectedTopic.kind === "main" ? tr(locale, "Main topic") : tr(locale, "Subtopic")}
                  </dd>
                </div>
                <div>
                  <dt>{tr(locale, "Thread ID")}</dt>
                  <dd>
                    {selectedTopic.sessionId
                      ? shortThreadId(selectedTopic.sessionId)
                      : tr(locale, "Created on first message")}
                  </dd>
                </div>
                <div>
                  <dt>{tr(locale, "Messages")}</dt>
                  <dd>{selectedTopic.transcript.length}</dd>
                </div>
                <div>
                  <dt>{tr(locale, "Memories")}</dt>
                  <dd>{visibleMemories.length}</dd>
                </div>
                <div>
                  <dt>{tr(locale, "Engine")}</dt>
                  <dd>{selectedProviderLabel}</dd>
                </div>
              </dl>
            </div>
          ) : null}

          </div>
        ) : selectedTopic ? (
          <>
            {!embeddedThread ? (
              <header className="topics-thread-head">
                <div className="topics-breadcrumb">
                  {path.map((item, index) => (
                    <span key={item.id} className="topics-breadcrumb-item">
                      {index > 0 ? <span className="topics-breadcrumb-sep">/</span> : null}
                      <button
                        type="button"
                        className={index === path.length - 1 ? "is-current" : ""}
                        onClick={() => selectTopic(item.id)}
                      >
                        {item.title}
                      </button>
                    </span>
                  ))}
                </div>
                <div className="topics-thread-title-row">
                  <ProviderIcon provider={selectedProvider} label={selectedProviderLabel} size={14} />
                  <h3>{selectedTopic.title}</h3>
                  <span className={`topics-status-chip status-${selectedTopic.status}`}>
                    {topicStatusLabel(selectedTopic.status, locale)}
                  </span>
                  <span className="topics-thread-id" title={selectedTopic.sessionId ?? undefined}>
                    <ThreadIcon size={10} />
                    {selectedTopic.sessionId
                      ? shortThreadId(selectedTopic.sessionId)
                      : tr(locale, "New thread")}
                  </span>
                  <span
                    className="topics-thread-agent-badge"
                    data-orca-thread-agent={selectedProvider}
                    title={selectedProviderLabel}
                  >
                    <ProviderIcon provider={selectedProvider} label={selectedProviderLabel} size={13} />
                    <span>{selectedProviderLabel}</span>
                  </span>
                </div>
                {topicActionButtons}
                {topicDescription}
                {topicMemoryNote}
                {linkedWorktreesSection}
              </header>
            ) : null}

            <div className="topics-timeline-scroll" ref={timelineRef}>
              <div className="topics-timeline-inner">
                {selectedTopic.pendingApprovals.map((approval) => (
                  <div className="topics-approval-card" key={approval.requestId}>
                    <div className="orch-kicker">{tr(locale, "Approval requested")}</div>
                    <strong>{approval.title}</strong>
                    <p>
                      {approval.detail ||
                        approval.reason ||
                        tr(locale, "The agent needs your decision to continue.")}
                    </p>
                    {approval.command ? <code>{approval.command}</code> : null}
                    <div className="worker-approval-actions">
                      <button
                        type="button"
                        className="small-button is-accent"
                        onClick={() => void respondTopicApproval(approval.requestId, "accept")}
                      >
                        {tr(locale, "Accept")}
                      </button>
                      <button
                        type="button"
                        className="small-button"
                        onClick={() => void respondTopicApproval(approval.requestId, "acceptForSession")}
                      >
                        {tr(locale, "Accept for session")}
                      </button>
                      <button
                        type="button"
                        className="small-button is-danger"
                        onClick={() => void respondTopicApproval(approval.requestId, "decline")}
                      >
                        {tr(locale, "Decline")}
                      </button>
                    </div>
                  </div>
                ))}

                {selectedTopic.transcript.length > 0 ? (
                  selectedChatStyle === "claude-code" ? (
                    <ClaudeTimeline
                      items={selectedTopic.transcript}
                      providerLabel={selectedProviderLabel}
                      className="topics-timeline"
                    />
                  ) : (
                    <CodexTimeline
                      items={selectedTopic.transcript}
                      provider={selectedProvider}
                      providerLabel={selectedProviderLabel}
                      className="topics-timeline"
                    />
                  )
                ) : (
                  <div className="topics-empty-thread">
                    <span className="topics-empty-icon">
                      <FolderTreeIcon size={22} />
                    </span>
                    <strong>{selectedTopic.title}</strong>
                    <p>
                      {selectedTopic.description ||
                        tr(
                          locale,
                          "This topic is an independent thread. Shared memory and ancestor summaries are injected automatically.",
                        )}
                    </p>
                    <div className="topics-suggestion-row">
                      {[
                        "Summarize the key decisions",
                        "What should we focus on next?",
                        "Check shared memory for context",
                      ].map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          className="small-button"
                          onClick={() => setComposerText(tr(locale, suggestion))}
                        >
                          {tr(locale, suggestion)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {isRunning || needsYou ? (
                  <div className="topics-thinking">
                    <span className="topics-spinner" aria-hidden="true" />
                    {needsYou
                      ? tr(locale, "Waiting for your approval")
                      : tr(locale, "Thinking…")}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="topics-composer">
              <textarea
                className="orch-textarea"
                value={composerText}
                onChange={(event) => setComposerText(event.target.value)}
                onKeyDown={(event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void sendTopicMessage();
                  }
                }}
                placeholder={trf(locale, "Message {topic} in this independent thread…", {
                  topic: selectedTopic.title,
                })}
                rows={2}
              />
              <div className="topics-composer-foot">
                <div className="topics-composer-meta" data-orca-composer-meta="true">
                  <div className="topics-composer-controls">
                    <span className="topics-composer-provider">
                      <ProviderIcon provider={selectedProvider} label={selectedProviderLabel} size={12} />
                      <span>{selectedProviderLabel}</span>
                    </span>
                    <div
                      className="orca-composer-control-slot"
                      data-orca-composer-permission={selectedProvider}
                    >
                      <PermissionControl
                        className="topics-permission-control"
                        compact
                        provider={selectedProvider}
                        providerLabel={selectedProviderLabel}
                        value={activePermissionMode}
                        onChange={(value) => saveSelectedTopicSettings({ permissionMode: value })}
                      />
                    </div>
                    <div
                      className="orca-composer-control-slot"
                      data-orca-composer-model={selectedProvider}
                    >
                      <ModelEffortControl
                        className="topics-model-control"
                        compact
                        showProviderIcon
                        models={selectedProviderModels}
                        selectedModel={activeModel}
                        selectedEffort={activeEffort}
                        provider={selectedProvider}
                        providerLabel={selectedProviderLabel}
                        onSelectModel={(model) => saveSelectedTopicSettings({ model })}
                        onSelectEffort={(effort) =>
                          saveSelectedTopicSettings({ reasoningEffort: effort })
                        }
                      />
                    </div>
                  </div>
                  {gitContext ? (
                    <div className="topics-composer-context" data-orca-composer-context="true">
                      <span className="topics-context-pill" data-orca-context-project="true">
                        <FolderTreeIcon size={10} />
                        {gitContext.projectName}
                      </span>
                      {gitContext.isGit ? (
                        <>
                          {gitContext.worktreeName ? (
                            <span className="topics-context-pill" data-orca-context-worktree="true">
                              <GitIcon size={10} />
                              {gitContext.worktreeName}
                            </span>
                          ) : null}
                          <span className="topics-context-pill" data-orca-context-branch="true">
                            <GitIcon size={10} />
                            {gitContext.branchName || tr(locale, "Primary workspace")}
                          </span>
                          <button
                            type="button"
                            className="topics-context-pill is-action"
                            data-orca-context-files="true"
                            title={tr(locale, "Open changed files")}
                            onClick={() =>
                              onOpenSurface(
                                gitContext.worktreeId ? "review" : "worktrees",
                                gitContext.worktreeId ?? undefined,
                              )
                            }
                          >
                            <CodeIcon size={10} />
                            {trf(locale, "{count} files", {
                              count: gitContext.changedFiles ?? 0,
                            })}
                            {(gitContext.additions ?? 0) > 0 ? (
                              <b className="is-add">+{gitContext.additions}</b>
                            ) : null}
                            {(gitContext.deletions ?? 0) > 0 ? (
                              <b className="is-del">−{gitContext.deletions}</b>
                            ) : null}
                          </button>
                        </>
                      ) : (
                        <span className="topics-context-pill">
                          <FolderTreeIcon size={10} />
                          {tr(locale, "Whole folder")}
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
                <div className="topics-composer-buttons">
                  {canStop ? (
                    <button
                      type="button"
                      className="small-button is-danger"
                      onClick={() => void stopTopic()}
                    >
                      <StopIcon size={11} />
                      {tr(locale, "Stop")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="small-button is-accent"
                      disabled={sending || !composerText.trim()}
                      onClick={() => void sendTopicMessage()}
                    >
                      <SendUpIcon size={11} />
                      {sending ? tr(locale, "Sending…") : tr(locale, "Send")}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="orch-empty-panel topics-orca-empty">
            {headerActions ? (
              <div className="topics-empty-header-actions">{headerActions}</div>
            ) : null}
            <FolderTreeIcon size={22} />
            <strong>{tr(locale, "No topics yet")}</strong>
            <span>
              {tr(
                locale,
                "Create a main topic to start an independent Orca thread with automatic shared memory.",
              )}
            </span>
            <button
              type="button"
              className="small-button is-accent"
              onClick={() => setTopicEditor({ mode: "new-main", parentId: null })}
            >
              <PlusIcon size={11} />
              {tr(locale, "New topic")}
            </button>
          </div>
        )}
      </section>
      ) : null}

      {showCreateWorktree && selectedTopic
        ? createPortal(
            <TopicWorktreeCreateModal
              open={showCreateWorktree}
              topic={selectedTopic}
              snapshot={snapshot}
              projectRoot={selectedTopic.projectRoot || projectRoot}
              providerProfiles={providerProfiles}
              onClose={() => setShowCreateWorktree(false)}
              onRequest={onRequest}
              onToast={onToast}
            />,
            document.body,
          )
        : null}

      {showLinkWorktree && selectedTopic
        ? createPortal(
            <div
              className="orch-modal-scrim"
              role="dialog"
              aria-modal="true"
              aria-label={tr(locale, "Link worktree to topic")}
              onClick={() => setShowLinkWorktree(false)}
            >
              <section
                className="orch-modal topics-link-modal"
                onClick={(event) => event.stopPropagation()}
              >
                <header className="orch-modal-head">
                  <div>
                    <strong>{tr(locale, "Link worktree to topic")}</strong>
                    <span>
                      {trf(locale, "Choose an existing worktree for {topic}.", {
                        topic: selectedTopic.title,
                      })}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={tr(locale, "Close")}
                    onClick={() => setShowLinkWorktree(false)}
                  >
                    <CloseIcon size={13} />
                  </button>
                </header>
                <div className="topics-link-list">
                  {linkableWorktrees.length > 0 ? (
                    linkableWorktrees.map((worktree) => {
                      const linkedTopic = worktree.topicId
                        ? topics.find((topic) => topic.id === worktree.topicId) ?? null
                        : null;
                      const worker = workerForWorktree(worktree, snapshot);
                      const status = effectiveWorktreeStatus(worktree, snapshot);
                      return (
                        <div className="topics-link-row" key={worktree.id}>
                          <div className="topics-link-row-copy">
                            <strong>{worktree.name}</strong>
                            <span>{worktree.branch}</span>
                            {linkedTopic ? (
                              <em>
                                {trf(locale, "Currently linked to {topic}", {
                                  topic: linkedTopic.title,
                                })}
                              </em>
                            ) : null}
                          </div>
                          <div className="topics-link-row-meta">
                            <span className={`topics-worktree-status is-${status}`}>
                              {tr(locale, status)}
                            </span>
                            {worker ? <span>{worker.id}</span> : null}
                            <span>+{worktree.additions}</span>
                            <span>−{worktree.deletions}</span>
                          </div>
                          <button
                            type="button"
                            className="small-button is-accent"
                            onClick={() => void attachWorktreeToTopic(worktree)}
                          >
                            {linkedTopic ? tr(locale, "Move here") : tr(locale, "Link")}
                          </button>
                        </div>
                      );
                    })
                  ) : (
                    <div className="orch-empty-panel">
                      <GitIcon size={20} />
                      <strong>{tr(locale, "No worktrees available")}</strong>
                      <span>
                        {tr(
                          locale,
                          "Create a worktree first, then link it to this topic from here.",
                        )}
                      </span>
                    </div>
                  )}
                </div>
                <footer className="orch-modal-foot">
                  <span>
                    {tr(
                      locale,
                      "Linked workers receive topic context and shared memory; results write back automatically.",
                    )}
                  </span>
                  <div>
                    <button
                      type="button"
                      className="small-button"
                      onClick={() => setShowLinkWorktree(false)}
                    >
                      {tr(locale, "Close")}
                    </button>
                  </div>
                </footer>
              </section>
            </div>,
            document.body,
          )
        : null}

      {topicEditor
        ? createPortal(
            <TopicEditorModal
              state={topicEditor}
              providerProfiles={providerProfiles}
              defaultProvider={normalizeAgentProvider(provider)}
              defaultEffort={selectedEffort}
              defaultPermission={permissionMode}
              onClose={() => setTopicEditor(null)}
              onSubmit={(values) => {
                if (topicEditor.mode === "edit" && topicEditor.topic) {
                  void updateTopic(topicEditor.topic.id, {
                    title: values.title,
                    description: values.description,
                    status: values.status,
                    provider: values.provider,
                    model: values.model,
                    reasoningEffort: values.reasoningEffort,
                    permissionMode: values.permissionMode,
                  }).then((data) => {
                    if (data) setTopicEditor(null);
                  });
                } else {
                  void createTopic({
                    title: values.title,
                    description: values.description,
                    parentId: topicEditor.parentId ?? null,
                    provider: values.provider,
                    model: values.model,
                    reasoningEffort: values.reasoningEffort,
                    permissionMode: values.permissionMode,
                  });
                }
              }}
            />,
            document.body,
          )
        : null}

      {memoryEditor
        ? createPortal(
            <MemoryEditorModal
              state={memoryEditor}
              topics={topics}
              selectedTopicId={selectedTopic?.id ?? null}
              onClose={() => setMemoryEditor(null)}
              onSubmit={(values) =>
                void saveMemory({
                  ...values,
                  mode: memoryEditor.mode,
                  id: memoryEditor.memory?.id,
                  tags: memoryEditor.memory?.tags ?? [],
                })
              }
            />,
            document.body,
          )
        : null}

      {deleteTarget
        ? createPortal(
            <ConfirmModal
              target={deleteTarget}
              onClose={() => setDeleteTarget(null)}
              onConfirm={() => {
                if (deleteTarget.kind === "topic") void removeTopic(deleteTarget.id);
                else void removeMemory(deleteTarget.id);
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

function TopicWorktreeCreateModal({
  open,
  topic,
  snapshot,
  projectRoot,
  onClose,
  onRequest,
  onToast,
}: {
  open: boolean;
  topic: OrchestrateTopic;
  snapshot: OrchestrateSnapshot | null;
  projectRoot: string;
  providerProfiles: AgentProviderProfile[];
  onClose: () => void;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onToast: (message: string) => void;
}) {
  const project = (topic.projectRoot || projectRoot || "").trim();
  const selectedMachineId =
    snapshot?.machines.find((machine) => machine.id === "local")?.id ??
    snapshot?.machines[0]?.id ??
    "local";
  return (
    <WorktreeCreateModal
      open={open}
      snapshot={snapshot}
      workspace={null}
      projectRoots={project ? [project] : []}
      selectedProjectRoot={project}
      selectedMachineId={selectedMachineId}
      initialTopicId={topic.id}
      initialName={topic.title}
      initialPrompt={topic.description}
      initialProvider={topic.provider}
      onSelectProject={() => undefined}
      onClose={onClose}
      onRequest={onRequest}
      onToast={onToast}
    />
  );
}
function TopicEditorModal({
  state,
  providerProfiles,
  defaultProvider,
  defaultEffort,
  defaultPermission,
  onClose,
  onSubmit,
}: {
  state: TopicEditorState;
  providerProfiles: AgentProviderProfile[];
  defaultProvider: string;
  defaultEffort: string;
  defaultPermission: string;
  onClose: () => void;
  onSubmit: (values: {
    title: string;
    description: string;
    provider: string;
    model: string;
    reasoningEffort: string;
    permissionMode: string;
    status: string;
  }) => void;
}) {
  const locale = useUiLocale();
  const editing = state.mode === "edit" && Boolean(state.topic);
  const initialProvider = normalizeAgentProvider(editing ? state.topic!.provider : defaultProvider);
  const initialProfile = getAgentProviderProfile(providerProfiles, initialProvider);
  const initialDefinition =
    AGENT_PROVIDER_DEFINITIONS.find((item) => item.id === initialProvider) ??
    AGENT_PROVIDER_DEFINITIONS[0];
  const [title, setTitle] = useState(state.topic?.title ?? "");
  const [description, setDescription] = useState(state.topic?.description ?? "");
  const [provider, setProvider] = useState(initialProvider);
  const [model, setModel] = useState(
    (editing ? state.topic!.model.trim() : initialProfile.defaultModel.trim()) ||
      defaultModelForProvider(initialProvider),
  );
  const [effort, setEffort] = useState(
    normalizeAgentEffort(
      initialProvider,
      editing
        ? state.topic!.reasoningEffort || initialDefinition.defaultEffort
        : initialProfile.reasoningEffort || defaultEffort || initialDefinition.defaultEffort,
    ),
  );
  const [permission, setPermission] = useState(
    normalizePermissionMode(
      initialProvider,
      editing
        ? state.topic!.permissionMode || initialDefinition.defaultPermission
        : initialProfile.permissionMode || defaultPermission || initialDefinition.defaultPermission,
    ),
  );
  const [status, setStatus] = useState(state.topic?.status ?? "open");
  const definition =
    AGENT_PROVIDER_DEFINITIONS.find((item) => item.id === provider) ??
    AGENT_PROVIDER_DEFINITIONS[0];

  const selectProvider = (next: string) => {
    const normalized = normalizeAgentProvider(next);
    const nextDefinition =
      AGENT_PROVIDER_DEFINITIONS.find((item) => item.id === normalized) ??
      AGENT_PROVIDER_DEFINITIONS[0];
    const nextProfile = getAgentProviderProfile(providerProfiles, normalized);
    setProvider(normalized);
    setModel(
      nextProfile.defaultModel.trim() || defaultModelForProvider(normalized),
    );
    setEffort(
      normalizeAgentEffort(
        normalized,
        nextProfile.reasoningEffort || nextDefinition.defaultEffort,
      ),
    );
    setPermission(
      normalizePermissionMode(
        normalized,
        nextProfile.permissionMode || nextDefinition.defaultPermission,
      ),
    );
  };

  return (
    <div
      className="topics-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        className="topics-modal"
        onSubmit={(event) => {
          event.preventDefault();
          const cleanTitle = title.trim();
          if (!cleanTitle) return;
          onSubmit({
            title: cleanTitle,
            description: description.trim(),
            provider,
            model: model.trim(),
            reasoningEffort: effort,
            permissionMode: permission,
            status,
          });
        }}
      >
        <header className="topics-modal-head">
          <div>
            <div className="orch-kicker">{tr(locale, "Orca Topics")}</div>
            <h3>
              {state.mode === "edit"
                ? tr(locale, "Edit topic")
                : state.mode === "new-child"
                  ? tr(locale, "New subtopic")
                  : tr(locale, "New main topic")}
            </h3>
            <p>
              {state.mode === "new-child"
                ? tr(
                    locale,
                    "This subtopic gets its own persistent agent thread and reads ancestor summaries plus shared memory automatically.",
                  )
                : tr(
                    locale,
                    "Each topic is an independent thread; decisions and facts are shared across the tree automatically.",
                  )}
            </p>
          </div>
          <button type="button" className="square-icon-button" onClick={onClose} aria-label={tr(locale, "Close")}>
            <CloseIcon size={12} />
          </button>
        </header>
        <div className="topics-modal-body">
          <label className="topics-field">
            <span>{tr(locale, "Title")}</span>
            <input
              className="orch-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={tr(locale, "e.g. Shared memory architecture")}
              autoFocus
            />
          </label>
          <label className="topics-field">
            <span>{tr(locale, "Description")}</span>
            <textarea
              className="orch-textarea"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={tr(locale, "What should this branch resolve?")}
              rows={3}
            />
          </label>
          <div className="topics-form-grid">
            <label className="topics-field">
              <span>{tr(locale, "Agent provider")}</span>
              <select className="orch-select" value={provider} onChange={(event) => selectProvider(event.target.value)}>
                {AGENT_PROVIDER_DEFINITIONS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="topics-field">
              <span>{tr(locale, "Model")}</span>
              <input
                className="orch-input"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder={tr(locale, "Provider default")}
              />
            </label>
          </div>
          <div className="topics-form-grid">
            <label className="topics-field">
              <span>{tr(locale, "Reasoning effort")}</span>
              <select className="orch-select" value={effort} onChange={(event) => setEffort(event.target.value)}>
                {definition.efforts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="topics-field">
              <span>{tr(locale, "Permission")}</span>
              <select className="orch-select" value={permission} onChange={(event) => setPermission(event.target.value)}>
                {definition.permissions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {editing ? (
            <label className="topics-field">
              <span>{tr(locale, "Status")}</span>
              <select className="orch-select" value={status} onChange={(event) => setStatus(event.target.value)}>
                {["open", "done", "blocked", "paused"].map((item) => (
                  <option key={item} value={item}>
                    {topicStatusLabel(item, locale)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        <footer className="topics-modal-foot">
          <button type="button" className="small-button" onClick={onClose}>
            {tr(locale, "Cancel")}
          </button>
          <button type="submit" className="small-button is-accent" disabled={!title.trim()}>
            <CheckIcon size={11} />
            {state.mode === "edit" ? tr(locale, "Save") : tr(locale, "Create topic")}
          </button>
        </footer>
      </form>
    </div>
  );
}

function MemoryEditorModal({
  state,
  topics,
  selectedTopicId,
  onClose,
  onSubmit,
}: {
  state: MemoryEditorState;
  topics: OrchestrateTopic[];
  selectedTopicId: string | null;
  onClose: () => void;
  onSubmit: (values: {
    content: string;
    kind: string;
    scope: string;
    topicId: string | null;
    importance: number;
    pinned: boolean;
  }) => void;
}) {
  const locale = useUiLocale();
  const editing = state.mode === "edit" && Boolean(state.memory);
  const [content, setContent] = useState(state.memory?.content ?? "");
  const [kind, setKind] = useState(state.memory?.kind ?? "note");
  const [scope, setScope] = useState(state.memory?.scope ?? "branch");
  const [topicId, setTopicId] = useState(
    state.memory?.topicId ?? selectedTopicId ?? topics[0]?.id ?? "",
  );
  const [importance, setImportance] = useState(state.memory?.importance ?? 4);
  const [pinned, setPinned] = useState(state.memory?.pinned ?? false);

  return (
    <div
      className="topics-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        className="topics-modal"
        onSubmit={(event) => {
          event.preventDefault();
          const clean = content.trim();
          if (!clean) return;
          onSubmit({
            content: clean,
            kind,
            scope,
            topicId: scope === "global" ? null : topicId || null,
            importance,
            pinned,
          });
        }}
      >
        <header className="topics-modal-head">
          <div>
            <div className="orch-kicker">{tr(locale, "Shared memory")}</div>
            <h3>{editing ? tr(locale, "Edit memory") : tr(locale, "Add memory")}</h3>
            <p>{tr(locale, "Durable facts, decisions and preferences are injected into matching topic threads automatically.")}</p>
          </div>
          <button type="button" className="square-icon-button" onClick={onClose} aria-label={tr(locale, "Close")}>
            <CloseIcon size={12} />
          </button>
        </header>
        <div className="topics-modal-body">
          <label className="topics-field">
            <span>{tr(locale, "Content")}</span>
            <textarea
              className="orch-textarea"
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder={tr(locale, "e.g. Decision: share topic summaries with sibling branches.")}
              rows={4}
              autoFocus
            />
          </label>
          <div className="topics-form-grid">
            <label className="topics-field">
              <span>{tr(locale, "Kind")}</span>
              <select className="orch-select" value={kind} onChange={(event) => setKind(event.target.value)}>
                {[
                  ["decision", "Decision"],
                  ["preference", "Preference"],
                  ["fact", "Fact"],
                  ["summary", "Summary"],
                  ["openQuestion", "Open question"],
                  ["note", "Note"],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {tr(locale, label)}
                  </option>
                ))}
              </select>
            </label>
            <label className="topics-field">
              <span>{tr(locale, "Scope")}</span>
              <select className="orch-select" value={scope} onChange={(event) => setScope(event.target.value)}>
                <option value="branch">{tr(locale, "Branch (same main topic tree)")}</option>
                <option value="topic">{tr(locale, "Topic and descendants")}</option>
                <option value="global">{tr(locale, "Global (all topics)")}</option>
              </select>
            </label>
          </div>
          <div className="topics-form-grid">
            <label className="topics-field">
              <span>{tr(locale, "Source topic")}</span>
              <select
                className="orch-select"
                value={topicId}
                disabled={scope === "global"}
                onChange={(event) => setTopicId(event.target.value)}
              >
                {topics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="topics-field">
              <span>{tr(locale, "Importance")}</span>
              <select className="orch-select" value={importance} onChange={(event) => setImportance(Number(event.target.value))}>
                {[5, 4, 3, 2, 1].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="topics-check-field">
            <input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} />
            <span>{tr(locale, "Pin to prioritize injection")}</span>
          </label>
        </div>
        <footer className="topics-modal-foot">
          <button type="button" className="small-button" onClick={onClose}>
            {tr(locale, "Cancel")}
          </button>
          <button type="submit" className="small-button is-accent" disabled={!content.trim()}>
            <CheckIcon size={11} />
            {editing ? tr(locale, "Save memory") : tr(locale, "Add memory")}
          </button>
        </footer>
      </form>
    </div>
  );
}

function ConfirmModal({
  target,
  onClose,
  onConfirm,
}: {
  target: DeleteTarget;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const locale = useUiLocale();
  return (
    <div
      className="topics-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="topics-modal topics-confirm-modal">
        <header className="topics-modal-head">
          <div>
            <div className="orch-kicker">{tr(locale, "Orca Topics")}</div>
            <h3>{target.kind === "topic" ? tr(locale, "Delete topic") : tr(locale, "Delete memory")}</h3>
            <p>
              {target.kind === "topic"
                ? tr(locale, "This removes the topic and its subtopics. Shared memories are preserved.")
                : tr(locale, "This shared memory will no longer be injected into topic threads.")}
            </p>
          </div>
          <button type="button" className="square-icon-button" onClick={onClose} aria-label={tr(locale, "Close")}>
            <CloseIcon size={12} />
          </button>
        </header>
        <div className="topics-modal-body">
          <div className="topics-confirm-target">{target.label}</div>
        </div>
        <footer className="topics-modal-foot">
          <button type="button" className="small-button" onClick={onClose}>
            {tr(locale, "Cancel")}
          </button>
          <button type="button" className="small-button is-danger" onClick={onConfirm}>
            <TrashIcon size={11} />
            {tr(locale, "Delete")}
          </button>
        </footer>
      </div>
    </div>
  );
}
