import { useEffect, useRef, useState } from "react";
import type {
  CoreRequest,
  CoreResponse,
  GitWorktreeEntry,
  OrchestrateMachine,
  OrchestrateSnapshot,
  OrchestrateTopic,
  OrchestrateWorktree,
  WorkspaceSnapshot,
} from "../core/types";
import {
  AGENT_PROVIDER_DEFINITIONS,
  agentProviderLabel,
  normalizeAgentProvider,
} from "../agentProviders";
import {
  effectiveWorktreeStatus,
  gitStatusForWorktree,
  workerForWorktree,
} from "../core/orchestrateStatus";
import {
  CloseIcon,
  FileGlyph,
  FolderTreeIcon,
  GitIcon,
  PlayIcon,
  PlusIcon,
  ProviderIcon,
  TerminalIcon,
  TrashIcon,
} from "./Icons";
import { tr, trf, useUiLocale } from "../i18n";

const SLUG = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "worktree";

function projectName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function WorktreeCreateModal({
  open,
  snapshot,
  workspace,
  projectRoots,
  selectedProjectRoot,
  selectedMachineId,
  initialTopicId = null,
  initialName = "",
  initialPrompt = "",
  initialProvider = null,
  onSelectProject,
  onAddProject,
  onClose,
  onRequest,
  onCreated,
  onToast,
}: {
  open: boolean;
  snapshot: OrchestrateSnapshot | null;
  workspace: WorkspaceSnapshot | null;
  projectRoots: string[];
  selectedProjectRoot: string;
  selectedMachineId: string;
  initialTopicId?: string | null;
  initialName?: string;
  initialPrompt?: string;
  initialProvider?: string | null;
  onSelectProject: (root: string) => void;
  onAddProject?: () => void | Promise<void>;
  onClose: () => void;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onCreated?: (snapshot: OrchestrateSnapshot) => void;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const topics = snapshot?.topics ?? [];
  const presetTopic = initialTopicId
    ? topics.find((topic) => topic.id === initialTopicId) ?? null
    : null;
  const repoRoot =
    selectedProjectRoot.trim() || presetTopic?.projectRoot.trim() || workspace?.root || "";
  const [topicId, setTopicId] = useState(initialTopicId ?? "");
  const [name, setName] = useState(initialName);
  const [branchMode, setBranchMode] = useState<"new" | "existing">("new");
  const [existingBranch, setExistingBranch] = useState("");
  const [newBranchName, setNewBranchName] = useState("");
  const [baseBranch, setBaseBranch] = useState("");
  const [repoGit, setRepoGit] = useState<{
    available: boolean;
    currentBranch: string;
    branches: string[];
    localBranches: string[];
    worktrees: GitWorktreeEntry[];
  } | null>(null);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [machineId, setMachineId] = useState(selectedMachineId || "local");
  const [agent, setAgent] = useState<string>(() =>
    normalizeAgentProvider(initialProvider ?? "codex"),
  );
  const [prompt, setPrompt] = useState(initialPrompt);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setTopicId(initialTopicId ?? "");
    setName(initialName ?? "");
    setPrompt(initialPrompt ?? "");
    setBranchMode("new");
    setExistingBranch("");
    setNewBranchName("");
    setBaseBranch("");
    setRepoGit(null);
    setMachineId(selectedMachineId || "local");
    setAgent(normalizeAgentProvider(initialProvider ?? presetTopic?.provider ?? "codex"));
  }, [
    open,
    initialTopicId,
    initialName,
    initialPrompt,
    initialProvider,
    selectedMachineId,
  ]);
  useEffect(() => {
    if (!open || !repoRoot) {
      setRepoGit(null);
      setBranchesLoading(false);
      return;
    }
    let cancelled = false;
    setBranchesLoading(true);
    setRepoGit(null);
    void onRequest({
      method: "workspaceGitChanges",
      params: { cwd: repoRoot, base: null },
    })
      .then((response) => {
        if (cancelled) return;
        if (response?.kind === "workspaceGitChanges") {
          const data = response.data;
          const branches = data.branches ?? [];
          setRepoGit({
            available: data.available,
            currentBranch: data.branch || "",
            branches,
            localBranches: data.localBranches ?? branches,
            worktrees: data.worktrees ?? [],
          });
          setBaseBranch((previous) =>
            previous && branches.includes(previous) ? previous : data.branch || "",
          );
        } else {
          setRepoGit({
            available: false,
            currentBranch: "",
            branches: [],
            localBranches: [],
            worktrees: [],
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRepoGit({
            available: false,
            currentBranch: "",
            branches: [],
            localBranches: [],
            worktrees: [],
          });
        }
      })
      .finally(() => {
        if (!cancelled) setBranchesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, repoRoot, onRequest]);
  if (!open) return null;
  const selectedTopic = topics.find((topic) => topic.id === topicId) ?? null;
  const selectedTopicMatchesAgent =
    Boolean(selectedTopic) &&
    agent !== "none" &&
    normalizeAgentProvider(selectedTopic!.provider) === normalizeAgentProvider(agent);
  const projectKey = (path: string) =>
    path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const projectChoices =
    repoRoot && !projectRoots.some((root) => projectKey(root) === projectKey(repoRoot))
      ? [repoRoot, ...projectRoots]
      : projectRoots;
  const machines = snapshot?.machines ?? [
    {
      id: "local",
      name: "This computer",
      kind: "local",
      host: "",
      user: "",
      port: 0,
      remoteRoot: "",
      worktreeRoot: "",
      status: "online",
      detail: "Local workspace",
      lastCheckedAt: Date.now(),
    },
  ];
  const activeMachine = machines.find((machine) => machine.id === machineId) ?? machines[0];
  const gitAvailable = Boolean(repoGit?.available);
  const occupiedBranches = new Set(
    (repoGit?.worktrees ?? [])
      .filter((entry) => !entry.bare && entry.branch.trim())
      .map((entry) => entry.branch.trim()),
  );
  const existingBranchChoices = (repoGit?.localBranches ?? []).filter(
    (branch) => branch.trim() && !occupiedBranches.has(branch.trim()),
  );
  const baseBranchChoices = Array.from(
    new Set(
      [repoGit?.currentBranch, ...(repoGit?.branches ?? [])].filter(
        (value): value is string => Boolean(value?.trim()),
      ),
    ),
  );
  const effectiveExistingBranch = existingBranchChoices.includes(existingBranch)
    ? existingBranch
    : existingBranchChoices[0] ?? "";
  const effectiveBaseBranch = baseBranchChoices.includes(baseBranch)
    ? baseBranch
    : repoGit?.currentBranch || baseBranchChoices[0] || "";
  const cleanNewBranchName = newBranchName.trim();
  const resolvedBranchLabel =
    branchMode === "existing"
      ? effectiveExistingBranch || tr(locale, "Automatic name")
      : cleanNewBranchName ||
        (name.trim() ? `worktree/${SLUG(name)}` : tr(locale, "Automatic name"));
  const canCreate =
    !busy &&
    !branchesLoading &&
    Boolean(repoRoot) &&
    Boolean(name.trim()) &&
    gitAvailable &&
    (branchMode === "new" || Boolean(effectiveExistingBranch));

  const create = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      onToast(tr(locale, "Give the worktree a name"));
      return;
    }
    if (!repoRoot) {
      onToast(tr(locale, "Add or select a Git project first."));
      return;
    }
    if (!gitAvailable) {
      onToast(tr(locale, "Choose a Git repository to create a worktree."));
      return;
    }
    if (branchesLoading) return;
    if (branchMode === "existing" && !effectiveExistingBranch) {
      onToast(tr(locale, "Choose an existing local branch for this worktree."));
      return;
    }
    if (
      branchMode === "new" &&
      cleanNewBranchName &&
      (repoGit?.localBranches ?? []).includes(cleanNewBranchName)
    ) {
      onToast(tr(locale, "That branch already exists. Choose it as an existing branch."));
      return;
    }
    setBusy(true);
    try {
      const response = await onRequest({
        method: "orchestrateCreateWorktree",
        params: {
          name: cleanName,
          baseRef: branchMode === "new" ? effectiveBaseBranch || null : null,
          branchMode,
          branchName:
            branchMode === "existing"
              ? effectiveExistingBranch || null
              : cleanNewBranchName || null,
          machineId,
          repoRoot,
          provider: agent === "none" ? null : agent,
          prompt: prompt.trim() || null,
          topicId: topicId || null,
          model: selectedTopicMatchesAgent ? selectedTopic?.model || null : null,
          reasoningEffort: selectedTopicMatchesAgent
            ? selectedTopic?.reasoningEffort || null
            : null,
          permissionMode: selectedTopicMatchesAgent
            ? selectedTopic?.permissionMode || null
            : null,
        },
      });
      if (response?.kind !== "orchestrate") return;
      if (prompt.trim()) {
        const agentName =
          agent === "none" ? tr(locale, "worker") : agentProviderLabel(normalizeAgentProvider(agent));
        onToast(
          selectedTopic
            ? trf(locale, "{agent} started in {name} from topic {topic}", {
                agent: agentName,
                name: cleanName,
                topic: selectedTopic.title,
              })
            : trf(locale, "{agent} started in {name}", { agent: agentName, name: cleanName }),
        );
      } else {
        onToast(
          selectedTopic
            ? trf(locale, "Created {name} and linked to {topic}", {
                name: cleanName,
                topic: selectedTopic.title,
              })
            : trf(locale, "Created {name}", { name: cleanName }),
        );
      }
      onCreated?.(response.data);
      setTopicId(initialTopicId ?? "");
      setName("");
      setNewBranchName("");
      setBaseBranch("");
      setPrompt("");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="orch-modal-scrim" role="dialog" aria-modal="true" aria-label={tr(locale, "Create worktree")} onClick={onClose}>
      <section className="orch-modal" onClick={(event) => event.stopPropagation()}>
        <header className="orch-modal-head">
          <div>
            <strong>{tr(locale, "Create worktree")}</strong>
            <span>{tr(locale, "An isolated checkout on the machine you choose, with an optional worker and Topic context.")}</span>
          </div>
          <button type="button" className="icon-button" aria-label={tr(locale, "Close")} onClick={onClose}>
            <CloseIcon size={13} />
          </button>
        </header>
        <div className="orch-modal-grid">
          <label>
            <span>{tr(locale, "Project")}</span>
            <div className="orch-project-field">
              <select
                className="orch-select"
                value={repoRoot}
                onChange={(event) => onSelectProject(event.target.value)}
                disabled={projectChoices.length === 0}
              >
                {projectChoices.length === 0 && (
                  <option value="">{tr(locale, "No project selected")}</option>
                )}
                {projectChoices.map((root) => (
                  <option key={root} value={root}>
                    {projectName(root)}
                  </option>
                ))}
              </select>
              {onAddProject ? (
                <button type="button" className="small-button" onClick={() => void onAddProject()}>
                  <PlusIcon size={11} />
                  {tr(locale, "Add project")}
                </button>
              ) : null}
            </div>
            <em>{repoRoot || tr(locale, "Add a Git repository to start")}</em>
          </label>
          <label>
            <span>{tr(locale, "Run on")}</span>
            <select className="orch-select" value={machineId} onChange={(event) => setMachineId(event.target.value)}>
              {machines.map((machine) => (
                <option key={machine.id} value={machine.id}>
                  {tr(locale, machine.name)} · {machine.status === "online" ? tr(locale, "ready") : tr(locale, machine.status)}
                </option>
              ))}
            </select>
            <em>{activeMachine?.detail && tr(locale, activeMachine.detail)}</em>
          </label>
          <label className="orch-modal-wide">
            <span>{tr(locale, "Name")}</span>
            <input
              className="orch-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={tr(locale, "e.g. Fix Safari pay tap")}
              autoFocus
            />
            <em>{trf(locale, "Branch: {branch}", { branch: resolvedBranchLabel })}</em>
          </label>
          <fieldset className="orch-modal-wide worktree-branch-choice" data-worktree-branch-choice="true">
            <legend>{tr(locale, "Branch for this worktree")}</legend>
            <div className="worktree-branch-options">
              <label
                className={`worktree-branch-option ${branchMode === "existing" ? "is-active" : ""} ${
                  !gitAvailable || existingBranchChoices.length === 0 ? "is-disabled" : ""
                }`}
              >
                <input
                  type="radio"
                  name="worktree-branch-mode"
                  value="existing"
                  data-worktree-branch-mode="existing"
                  checked={branchMode === "existing"}
                  disabled={!gitAvailable || existingBranchChoices.length === 0}
                  onChange={() => {
                    setBranchMode("existing");
                    if (!existingBranchChoices.includes(existingBranch)) {
                      setExistingBranch(existingBranchChoices[0] ?? "");
                    }
                  }}
                />
                <span>
                  <strong>{tr(locale, "Existing branch")}</strong>
                  <em>{tr(locale, "New commits go on this branch.")}</em>
                </span>
              </label>
              <label
                className={`worktree-branch-option ${branchMode === "new" ? "is-active" : ""} ${
                  !gitAvailable ? "is-disabled" : ""
                }`}
              >
                <input
                  type="radio"
                  name="worktree-branch-mode"
                  value="new"
                  data-worktree-branch-mode="new"
                  checked={branchMode === "new"}
                  disabled={!gitAvailable}
                  onChange={() => setBranchMode("new")}
                />
                <span>
                  <strong>{tr(locale, "New branch")}</strong>
                  <em>{tr(locale, "Create a new local branch")}</em>
                </span>
              </label>
            </div>
            {branchesLoading ? (
              <em className="worktree-branch-hint">{tr(locale, "Reading branches from Git…")}</em>
            ) : !gitAvailable ? (
              <em className="worktree-branch-hint">{tr(locale, "Choose a Git repository to create a worktree.")}</em>
            ) : branchMode === "existing" ? (
              <div className="worktree-branch-fields">
                <label>
                  <span>{tr(locale, "Branch")}</span>
                  <select
                    className="orch-select"
                    data-worktree-existing-branch="true"
                    value={effectiveExistingBranch}
                    disabled={existingBranchChoices.length === 0}
                    onChange={(event) => setExistingBranch(event.target.value)}
                  >
                    {existingBranchChoices.length === 0 ? (
                      <option value="">{tr(locale, "No available local branches")}</option>
                    ) : (
                      existingBranchChoices.map((branch) => (
                        <option key={branch} value={branch}>
                          {branch}
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <em className="worktree-branch-hint">
                  {existingBranchChoices.length === 0
                    ? tr(locale, "Branches already checked out elsewhere are unavailable. Create a new branch instead.")
                    : tr(locale, "New commits go on this branch.")}
                </em>
              </div>
            ) : (
              <div className="worktree-branch-fields">
                <label>
                  <span>{tr(locale, "New branch name")}</span>
                  <input
                    className="orch-input"
                    data-worktree-new-branch-name="true"
                    value={newBranchName}
                    onChange={(event) => setNewBranchName(event.target.value)}
                    placeholder={tr(locale, "Automatic name")}
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </label>
                <label>
                  <span>{tr(locale, "Branch from")}</span>
                  <select
                    className="orch-select"
                    data-worktree-base-branch="true"
                    value={effectiveBaseBranch}
                    onChange={(event) => setBaseBranch(event.target.value)}
                  >
                    {baseBranchChoices.length === 0 ? (
                      <option value="">{tr(locale, "Current branch")}</option>
                    ) : (
                      baseBranchChoices.map((branch) => (
                        <option key={branch} value={branch}>
                          {branch === repoGit?.currentBranch
                            ? trf(locale, "{branch} (current)", { branch })
                            : branch}
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <em className="worktree-branch-hint">
                  {tr(locale, "The new worktree starts from this branch and commits to its own local branch.")}
                </em>
              </div>
            )}
          </fieldset>
          <label className="orch-modal-wide worktree-topic-context">
            <span>{tr(locale, "Topic context")}</span>
            <div className="orch-project-field">
              <select
                className="orch-select"
                value={topicId}
                onChange={(event) => {
                  const nextId = event.target.value;
                  setTopicId(nextId);
                  const nextTopic = topics.find((topic) => topic.id === nextId);
                  if (nextTopic) {
                    if (nextTopic.projectRoot.trim()) onSelectProject(nextTopic.projectRoot);
                    setAgent(normalizeAgentProvider(nextTopic.provider));
                  }
                }}
              >
                <option value="">{tr(locale, "No topic")}</option>
                {topics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.kind === "subtopic" ? "↳ " : ""}
                    {topic.title}
                  </option>
                ))}
              </select>
              {selectedTopic ? <FolderTreeIcon size={13} /> : null}
            </div>
            <em>
              {selectedTopic
                ? trf(locale, "Worker gets path, summary and shared memory from {topic}.", {
                    topic: selectedTopic.title,
                  })
                : tr(locale, "Optional. Link this worktree to a Topic for shared context and result write-back.")}
            </em>
          </label>
          <label>
            <span>{tr(locale, "Agent")}</span>
            <select
              className="orch-select"
              value={agent}
              onChange={(event) => setAgent(event.target.value)}
            >
              {AGENT_PROVIDER_DEFINITIONS.map((definition) => (
                <option key={definition.id} value={definition.id}>
                  {definition.label}
                </option>
              ))}
              <option value="none">{tr(locale, "No agent yet")}</option>
            </select>
            {agent !== "none" && (
              <em className="orch-agent-choice">
                <ProviderIcon provider={agent} size={15} plain />
                {agentProviderLabel(agent)}
              </em>
            )}
          </label>
          <label className="orch-modal-wide">
            <span>{tr(locale, "Initial task (optional)")}</span>
            <textarea
              className="orch-textarea"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={tr(locale, "What should the agent do when the worktree opens?")}
              rows={3}
            />
          </label>
        </div>
        <footer className="orch-modal-foot">
          <span>
            {!repoRoot
              ? tr(locale, "Add or select a Git project first.")
              : !gitAvailable
                ? tr(locale, "Choose a Git repository to create a worktree.")
                : machineId === "local"
                  ? tr(locale, "Uses git worktree in the local repository.")
                  : tr(locale, "Runs git worktree and the agent over SSH on the selected host.")}
          </span>
          <div>
            <button type="button" className="small-button" onClick={onClose}>
              {tr(locale, "Cancel")}
            </button>
            <button
              type="button"
              className="small-button is-accent"
              data-worktree-create="true"
              disabled={!canCreate}
              onClick={() => void create()}
            >
              {busy
                ? tr(locale, "Creating…")
                : prompt.trim()
                  ? tr(locale, "Create & start")
                  : tr(locale, "Create worktree")}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export function OrchestrateWorktrees({
  snapshot,
  workspace,
  projectRoots,
  selectedProjectRoot,
  machineId,
  focusedWorktreeId,
  onSelectProject,
  onAddProject,
  onSelectMachine,
  onRequest,
  onOpenWorkspace,
  onOpenSurface,
  onCreateTerminal,
  onContinueInTerminal,
  onToast,
}: {
  snapshot: OrchestrateSnapshot | null;
  workspace: WorkspaceSnapshot | null;
  projectRoots: string[];
  selectedProjectRoot: string;
  machineId: string;
  focusedWorktreeId: string | null;
  onSelectProject: (root: string) => void;
  onAddProject?: () => void | Promise<void>;
  onSelectMachine: (machineId: string) => void;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onOpenWorkspace: (path: string) => Promise<boolean>;
  onOpenSurface: (surface: string, targetId?: string) => void;
  onCreateTerminal: (cwd?: string | null) => Promise<string | null>;
  onContinueInTerminal?: (runId: string, workerId: string) => Promise<void>;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const [showCreate, setShowCreate] = useState(false);
  const [prTarget, setPrTarget] = useState<OrchestrateWorktree | null>(null);
  const [commitTarget, setCommitTarget] = useState<OrchestrateWorktree | null>(null);
  const [removeTarget, setRemoveTarget] = useState<OrchestrateWorktree | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [commitPush, setCommitPush] = useState(true);
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const worktrees = snapshot?.worktrees ?? [];

  useEffect(() => {
    if (!focusedWorktreeId) return;
    const frame = window.requestAnimationFrame(() => {
      cardRefs.current.get(focusedWorktreeId)?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusedWorktreeId, worktrees.length]);

  const runWorktreeAction = async (
    worktree: OrchestrateWorktree,
    request: CoreRequest,
    success: string,
  ): Promise<boolean> => {
    setBusyId(worktree.id);
    try {
      const response = await onRequest(request);
      if (response) onToast(success);
      return Boolean(response);
    } finally {
      setBusyId(null);
    }
  };

  const openTerminal = async (worktree: OrchestrateWorktree) => {
    const sessionId = await onCreateTerminal(worktree.path);
    if (sessionId) {
      onOpenSurface("terminal");
      onToast(trf(locale, "Opened terminal in {name}", { name: worktree.name }));
    }
  };

  return (
    <div className="worktrees-workspace">
      <div className="worktrees-toolbar">
        <div>
          <strong>{tr(locale, "Worktrees")}</strong>
          <span>{trf(locale, "{count} isolated checkouts · global overview", { count: worktrees.length })}</span>
        </div>
        <span className="worktrees-toolbar-spacer" />
        <label className="worktrees-run-on">
          <span>{tr(locale, "Run on")}</span>
          <select className="orch-select" value={machineId} onChange={(event) => onSelectMachine(event.target.value)}>
            {(snapshot?.machines ?? [])
              .reduce<OrchestrateMachine[]>((list, machine) => {
                if (!list.some((item) => item.id === machine.id)) list.push(machine);
                return list;
              }, [])
              .map((machine) => (
                <option key={machine.id} value={machine.id}>
                  {tr(locale, machine.name)}
                </option>
              ))}
          </select>
        </label>
        <button type="button" className="small-button is-accent" onClick={() => setShowCreate(true)}>
          <PlusIcon size={11} />
          {tr(locale, "New worktree")}
        </button>
      </div>

      <div className="worktrees-scroll">
        {workspace && (
          <article className="worktree-card is-main">
            <div className="worktree-card-head">
              <span className="worktree-icon"><GitIcon size={14} /></span>
              <div>
                <strong>{workspace.name}</strong>
                <span>{tr(locale, "main checkout · primary workspace")}</span>
              </div>
              <span className="worktree-state is-main">{tr(locale, "MAIN")}</span>
            </div>
            <div className="worktree-path">{workspace.root}</div>
            <div className="worktree-card-actions">
              <button type="button" className="small-button" onClick={() => void onOpenWorkspace(workspace.root)}>
                {tr(locale, "Open in Code")}
              </button>
              <button type="button" className="small-button" onClick={() => onOpenSurface("review")}>
                {tr(locale, "Review")}
              </button>
            </div>
          </article>
        )}

        {worktrees.length === 0 && (
          <div className="orch-empty-panel worktrees-empty">
            <strong>{tr(locale, "No isolated worktrees yet")}</strong>
            <span>
              {tr(locale, "Worktrees are execution branches for Topics. Create or launch them from a Topic first; this surface is the global overview for every checkout.")}
            </span>
            <button type="button" className="small-button is-accent" onClick={() => setShowCreate(true)}>
              <PlusIcon size={11} />
              {tr(locale, "Create worktree")}
            </button>
          </div>
        )}

        <div className="worktree-grid">
          {worktrees.map((worktree) => {
            const busy = busyId === worktree.id;
            const status = effectiveWorktreeStatus(worktree, snapshot);
            const gitStatus = gitStatusForWorktree(worktree);
            const linkedWorker = workerForWorktree(worktree, snapshot);
            const linkedTopic = worktree.topicId
              ? snapshot?.topics.find((topic) => topic.id === worktree.topicId) ?? null
              : null;
            const showGitState =
              Boolean(linkedWorker) &&
              ["clean", "dirty"].includes(gitStatus) &&
              gitStatus !== status;
            return (
              <article
                key={worktree.id}
                ref={(node) => {
                  if (node) cardRefs.current.set(worktree.id, node);
                  else cardRefs.current.delete(worktree.id);
                }}
                data-worktree-id={worktree.id}
                data-topic-id={linkedTopic?.id ?? undefined}
                className={`worktree-card status-${status} ${focusedWorktreeId === worktree.id ? "is-focused" : ""}`}
              >
                <div className="worktree-card-head">
                  <span className="worktree-icon"><GitIcon size={14} /></span>
                  <div>
                    <strong>{worktree.name}</strong>
                    <span>{worktree.branch}</span>
                  </div>
                  <span className={`worktree-state is-${status}`}>{tr(locale, status)}</span>
                </div>
                <div className="worktree-chips">
                  {linkedTopic && (
                    <button
                      type="button"
                      className="worktree-topic-chip"
                      title={tr(locale, "Open linked topic")}
                      onClick={() => onOpenSurface("topics", linkedTopic.id)}
                    >
                      <FolderTreeIcon size={10} />
                      {linkedTopic.title}
                    </button>
                  )}
                  <span>{tr(locale, worktree.machineLabel)}</span>
                  {worktree.workerId && <span>{worktree.workerId}</span>}
                  {showGitState && (
                    <span className={`worktree-git-chip is-${gitStatus}`}>{tr(locale, gitStatus)}</span>
                  )}
                  <span>+{worktree.additions}</span>
                  <span>−{worktree.deletions}</span>
                  <span>{trf(locale, "{count} files", { count: worktree.changedFiles })}</span>
                </div>
                <div className="worktree-path" title={worktree.path}>
                  {worktree.path}
                </div>
                <div className="worktree-card-actions">
                  <button
                    type="button"
                    className="small-button is-accent"
                    data-worktree-open="true"
                    title={
                      linkedWorker && worktree.runId
                        ? tr(locale, "Open worker chat")
                        : tr(locale, "Open in Code")
                    }
                    onClick={() => {
                      if (linkedWorker && worktree.runId) {
                        onOpenSurface("chat", `${worktree.runId}:${linkedWorker.id}`);
                        return;
                      }
                      void onOpenWorkspace(worktree.path).then((ok) => {
                        if (ok) onToast(trf(locale, "Opened {name} in Code", { name: worktree.name }));
                      });
                    }}
                  >
                    {linkedWorker && worktree.runId
                      ? tr(locale, "Open chat")
                      : tr(locale, "Open")}
                  </button>
                  <button
                    type="button"
                    className="small-button"
                    onClick={() => {
                      onOpenSurface("review", worktree.id);
                      onToast(trf(locale, "Reviewing {name}", { name: worktree.name }));
                    }}
                  >
                    {tr(locale, "Review")}
                  </button>
                  {onContinueInTerminal &&
                    linkedWorker?.sessionId &&
                    worktree.runId &&
                    !["queued", "running", "needs_you"].includes(linkedWorker.status) && (
                      <button
                        type="button"
                        className="small-button"
                        onClick={() => void onContinueInTerminal(worktree.runId!, linkedWorker.id)}
                      >
                        <PlayIcon size={11} />
                        {tr(locale, "Resume")}
                      </button>
                    )}
                  <button type="button" className="small-button" onClick={() => void openTerminal(worktree)}>
                    <TerminalIcon size={11} />
                    {tr(locale, "Terminal")}
                  </button>
                  <button
                    type="button"
                    className="small-button"
                    disabled={busy || ["queued", "running", "needs_you"].includes(status)}
                    onClick={() => {
                      setCommitTarget(worktree);
                      setCommitMessage(worktree.name);
                      setCommitPush(true);
                    }}
                  >
                    {tr(locale, "Commit")}
                  </button>
                  <button
                    type="button"
                    className="small-button"
                    disabled={
                      busy ||
                      status === "merged" ||
                      ["queued", "running", "needs_you", "paused"].includes(status)
                    }
                    onClick={() =>
                      void runWorktreeAction(
                        worktree,
                        {
                          method: "orchestrateMergeWorktree",
                          params: { worktreeId: worktree.id, targetRef: null },
                        },
                        trf(locale, "Merged {branch}", { branch: worktree.branch }),
                      )
                    }
                  >
                    {tr(locale, "Merge")}
                  </button>
                  <button
                    type="button"
                    className="small-button"
                    onClick={() => {
                      setPrTarget(worktree);
                      setPrTitle(worktree.name);
                      setPrBody(trf(locale, "Changes from {branch} prepared in LUMINA Orchestrate.", { branch: worktree.branch }));
                    }}
                  >
                    {tr(locale, "PR")}
                  </button>
                  <button
                    type="button"
                    className="small-button"
                    disabled={busy}
                    title={tr(locale, "Read the latest GitHub checks and review changes, then send actionable feedback to the attached worker.")}
                    onClick={() =>
                      void runWorktreeAction(
                        worktree,
                        {
                          method: "orchestratePullRequestFeedback",
                          params: { worktreeId: worktree.id, sendToWorker: Boolean(worktree.workerId) },
                        },
                        worktree.workerId
                          ? trf(locale, "Checked PR feedback for {name}", { name: worktree.name })
                          : trf(locale, "Checked GitHub checks for {name}", { name: worktree.name }),
                      )
                    }
                  >
                    {tr(locale, "PR checks")}
                  </button>
                  <button
                    type="button"
                    className="small-button is-danger"
                    disabled={busy}
                    onClick={() => setRemoveTarget(worktree)}
                  >
                    <TrashIcon size={11} />
                    {tr(locale, "Remove")}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>

      <WorktreeCreateModal
        open={showCreate}
        snapshot={snapshot}
        workspace={workspace}
        projectRoots={projectRoots}
        selectedProjectRoot={selectedProjectRoot}
        onSelectProject={onSelectProject}
        onAddProject={onAddProject}
        selectedMachineId={machineId}
        onClose={() => setShowCreate(false)}
        onRequest={onRequest}
        onToast={onToast}
      />

      {removeTarget && (
        <div
          className="orch-modal-scrim"
          role="dialog"
          aria-modal="true"
          aria-label={tr(locale, "Remove worktree")}
          onClick={() => setRemoveTarget(null)}
        >
          <section className="orch-modal orch-modal-small" onClick={(event) => event.stopPropagation()}>
            <header className="orch-modal-head">
              <div>
                <strong>{tr(locale, "Remove worktree")}</strong>
                <span>{removeTarget.branch}</span>
              </div>
              <button type="button" className="icon-button" aria-label={tr(locale, "Close")} onClick={() => setRemoveTarget(null)}>
                <CloseIcon size={13} />
              </button>
            </header>
            <div className="orch-modal-stack">
              <p className="orch-remove-warning">
                {trf(locale, "Remove {name} from disk? Uncommitted and untracked files in this worktree will be discarded. Commits that have not been merged stay on the branch for recovery.", {
                  name: removeTarget.name,
                })}
              </p>
              <div className="detail-empty-card">
                {tr(locale, "The worker record and transcript stay in the current run. Remove the worker separately from Worker Chat if you no longer want it listed.")}
              </div>
            </div>
            <footer className="orch-modal-foot">
              <span>{removeTarget.path}</span>
              <div>
                <button type="button" className="small-button" onClick={() => setRemoveTarget(null)}>
                  {tr(locale, "Cancel")}
                </button>
                <button
                  type="button"
                  className="small-button is-danger"
                  disabled={busyId === removeTarget.id}
                  onClick={() => {
                    const target = removeTarget;
                    void runWorktreeAction(
                      target,
                      {
                        method: "orchestrateRemoveWorktree",
                        params: { worktreeId: target.id, force: true },
                      },
                      trf(locale, "Removed {name}", { name: target.name }),
                    ).then((removed) => {
                      if (removed) setRemoveTarget(null);
                    });
                  }}
                >
                  <TrashIcon size={11} />
                  {tr(locale, "Remove & discard")}
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}

      {commitTarget && (
        <div
          className="orch-modal-scrim"
          role="dialog"
          aria-modal="true"
          aria-label={tr(locale, "Commit worktree")}
          onClick={() => setCommitTarget(null)}
        >
          <section className="orch-modal orch-modal-small" onClick={(event) => event.stopPropagation()}>
            <header className="orch-modal-head">
              <div>
                <strong>{tr(locale, "Commit worktree")}</strong>
                <span>{commitTarget.branch}</span>
              </div>
              <button type="button" className="icon-button" onClick={() => setCommitTarget(null)}>
                <CloseIcon size={13} />
              </button>
            </header>
            <div className="orch-modal-stack">
              <label>
                <span>{tr(locale, "Commit message")}</span>
                <textarea
                  className="orch-textarea"
                  value={commitMessage}
                  onChange={(event) => setCommitMessage(event.target.value)}
                  rows={3}
                  autoFocus
                />
              </label>
              <label className="bot-toggle">
                <input
                  type="checkbox"
                  checked={commitPush}
                  onChange={(event) => setCommitPush(event.target.checked)}
                />
                <span>{tr(locale, "Push to origin after committing")}</span>
              </label>
              <div className="detail-empty-card">
                {tr(locale, "LUMINA stages all worktree changes, creates the commit, and can push the branch without leaving Orchestrate.")}
              </div>
            </div>
            <footer className="orch-modal-foot">
              <span>{commitTarget.path}</span>
              <div>
                <button type="button" className="small-button" onClick={() => setCommitTarget(null)}>
                  {tr(locale, "Cancel")}
                </button>
                <button
                  type="button"
                  className="small-button is-accent"
                  disabled={busyId === commitTarget.id || !commitMessage.trim()}
                  onClick={() => {
                    const target = commitTarget;
                    void runWorktreeAction(
                      target,
                      {
                        method: "orchestrateCommitWorktree",
                        params: {
                          worktreeId: target.id,
                          message: commitMessage.trim(),
                          push: commitPush,
                        },
                      },
                      commitPush
                        ? trf(locale, "Committed and pushed {branch}", { branch: target.branch })
                        : trf(locale, "Committed {branch}", { branch: target.branch }),
                    ).then((done) => {
                      if (done) setCommitTarget(null);
                    });
                  }}
                >
                  {commitPush ? tr(locale, "Commit & push") : tr(locale, "Commit")}
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}

      {prTarget && (
        <div className="orch-modal-scrim" role="dialog" aria-modal="true" aria-label={tr(locale, "Create pull request")} onClick={() => setPrTarget(null)}>
          <section className="orch-modal orch-modal-small" onClick={(event) => event.stopPropagation()}>
            <header className="orch-modal-head">
              <div>
                <strong>{tr(locale, "Create pull request")}</strong>
                <span>{prTarget.branch}</span>
              </div>
              <button type="button" className="icon-button" onClick={() => setPrTarget(null)}>
                <CloseIcon size={13} />
              </button>
            </header>
            <div className="orch-modal-stack">
              <label>
                <span>{tr(locale, "Title")}</span>
                <input className="orch-input" value={prTitle} onChange={(event) => setPrTitle(event.target.value)} />
              </label>
              <label>
                <span>{tr(locale, "Body")}</span>
                <textarea className="orch-textarea" value={prBody} onChange={(event) => setPrBody(event.target.value)} rows={4} />
              </label>
            </div>
            <footer className="orch-modal-foot">
              <span>{tr(locale, "Uses the local GitHub CLI (`gh`) on the worktree's host.")}</span>
              <div>
                <button type="button" className="small-button" onClick={() => setPrTarget(null)}>
                  {tr(locale, "Cancel")}
                </button>
                <button
                  type="button"
                  className="small-button is-accent"
                  disabled={!prTitle.trim()}
                  onClick={() => {
                    const target = prTarget;
                    setPrTarget(null);
                    void runWorktreeAction(
                      target,
                      {
                        method: "orchestrateCreatePr",
                        params: { worktreeId: target.id, title: prTitle.trim(), body: prBody.trim() },
                      },
                      trf(locale, "Pull request requested for {branch}", { branch: target.branch }),
                    );
                  }}
                >
                  {tr(locale, "Create PR")}
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
