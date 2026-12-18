import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentModel,
  AgentProviderProfile,
  BotProfile,
  BotWorkItem,
  CoreRequest,
  CoreResponse,
  OrchestrateMachine,
  OrchestrateRun,
  OrchestrateTopic,
  WorkspaceSnapshot,
} from "../core/types";
import { BotAvatar, FolderTreeIcon, PlayIcon, PlusIcon, ProviderIcon, TrashIcon } from "./Icons";
import { tr, trf, useUiLocale, type UiLocale } from "../i18n";
import {
  AGENT_PROVIDER_DEFINITIONS,
  agentProviderCompactLabel,
  defaultEffortForProvider,
  defaultPermissionForProvider,
  effortOptionsForProvider,
  getAgentProviderProfile,
  normalizeAgentEffort,
  normalizeAgentProvider,
  permissionOptionsForProvider,
  type AgentProviderId,
} from "../agentProviders";

const SOURCES = [
  { id: "manual", label: "Chat" },
  { id: "github", label: "GitHub" },
  { id: "linear", label: "Linear" },
  { id: "slack", label: "Slack" },
  { id: "schedule", label: "Schedule" },
] as const;

export function createBot(bots: BotProfile[], locale: UiLocale = "en"): BotProfile {
  const base = bots[0];
  const provider = normalizeAgentProvider(base?.provider);
  const unique = Date.now().toString(36).slice(-5);
  let name = tr(locale, "New bot");
  let suffix = 2;
  while (bots.some((bot) => bot.name.toLowerCase() === name.toLowerCase())) {
    name = `${tr(locale, "New bot")} ${suffix++}`;
  }
  return {
    id: `bot-${unique}`,
    name,
    purpose: tr(locale, "Describe who this bot is and what it should take care of."),
    avatarTone: "lead",
    provider,
    model: "",
    reasoningEffort: "high",
    permissionMode: defaultPermissionForProvider(provider),
    projectRoot: base?.projectRoot ?? "",
    soul:
      locale === "zh-CN"
        ? "# SOUL.md\n\n你是一名专注的软件协作者。修改前先检查，做出小而可审查的更改，运行检查，并汇报改了什么。"
        : "# SOUL.md\n\nYou are a focused software teammate. Inspect before editing, make small reviewable changes, run checks, and report what changed.",
    memory:
      locale === "zh-CN"
        ? "# MEMORY.md\n\n- 简要记录决策、约定和后续事项。\n"
        : "# MEMORY.md\n\n- Keep a short record of decisions, conventions, and follow-ups.\n",
    enabled: true,
    scheduleEnabled: false,
    scheduleIntervalMinutes: 1440,
    schedulePrompt: "",
    sources: ["manual", "github", "linear", "slack", "schedule"],
  };
}

function botStatus(
  bot: BotProfile,
  items: BotWorkItem[],
  runs: OrchestrateRun[],
): { label: string; tone: string } {
  if (!bot.enabled) return { label: "Paused", tone: "muted" };
  if (items.some((item) => item.status === "needs_you")) return { label: "Needs you", tone: "accent" };
  if (items.some((item) => item.status === "running")) return { label: "Working", tone: "mint" };
  if (runs.some((run) => run.workers.some((worker) => worker.name === bot.name && worker.status === "running"))) {
    return { label: "Working", tone: "mint" };
  }
  return { label: "Ready", tone: "muted" };
}

export function OrchestrateBots({
  bots,
  selectedBotId,
  botItems,
  runs,
  topics,
  machines,
  workspace,
  selectedMachineId,
  providerProfiles = [],
  onSelectBot,
  onUpdateBots,
  onSelectMachine,
  onRequest,
  onSelectRun,
  onOpenSurface,
  onToast,
}: {
  bots: BotProfile[];
  selectedBotId: string | null;
  botItems: BotWorkItem[];
  runs: OrchestrateRun[];
  topics: OrchestrateTopic[];
  machines: OrchestrateMachine[];
  workspace: WorkspaceSnapshot | null;
  selectedMachineId: string;
  providerProfiles?: AgentProviderProfile[];
  onSelectBot: (botId: string) => void;
  onUpdateBots: (bots: BotProfile[]) => void;
  onSelectMachine: (machineId: string) => void;
  onRequest: (request: CoreRequest) => Promise<CoreResponse | null>;
  onSelectRun: (runId: string) => void;
  onOpenSurface: (surface: string, targetId?: string) => void;
  onToast: (message: string) => void;
}) {
  const locale = useUiLocale();
  const selectedBot = bots.find((bot) => bot.id === selectedBotId) ?? bots[0] ?? null;
  const [source, setSource] = useState<(typeof SOURCES)[number]["id"]>("manual");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [topicId, setTopicId] = useState("");
  const [memoryTab, setMemoryTab] = useState<"soul" | "memory" | "launch">("soul");
  const [busy, setBusy] = useState(false);
  const selectedProviderId = selectedBot ? normalizeAgentProvider(selectedBot.provider) : null;
  const [providerModels, setProviderModels] = useState<Partial<Record<string, AgentModel[]>>>({});
  const [loadingProviderModels, setLoadingProviderModels] = useState<Partial<Record<string, boolean>>>({});
  const requestedProviderModelsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setTitle("");
    setPrompt("");
  }, [selectedBot?.id]);

  useEffect(() => {
    if (!selectedProviderId || requestedProviderModelsRef.current.has(selectedProviderId)) return;
    requestedProviderModelsRef.current.add(selectedProviderId);
    setLoadingProviderModels((prev) => ({ ...prev, [selectedProviderId]: true }));
    void onRequest({ method: "agentListModels", params: { provider: selectedProviderId } })
      .then((response) => {
        const models = response?.kind === "agentModels" ? response.data : [];
        setProviderModels((prev) => ({ ...prev, [selectedProviderId]: models }));
      })
      .catch(() => {
        setProviderModels((prev) => ({ ...prev, [selectedProviderId]: [] }));
      })
      .finally(() => {
        setLoadingProviderModels((prev) => ({ ...prev, [selectedProviderId]: false }));
      });
  }, [onRequest, selectedProviderId]);

  const selectedItems = useMemo(
    () => (selectedBot ? botItems.filter((item) => item.botId === selectedBot.id) : []),
    [botItems, selectedBot],
  );

  if (!selectedBot) {
    return (
      <div className="orch-empty-panel">
        <strong>{tr(locale, "No bots yet")}</strong>
        <span>{tr(locale, "Create a bot to take tasks from chat, GitHub, Linear, Slack, or a schedule.")}</span>
        <button
          type="button"
          className="small-button is-accent"
          onClick={() => {
            const next = [...bots, createBot(bots, locale)];
            onUpdateBots(next);
            onSelectBot(next[next.length - 1].id);
          }}
        >
          <PlusIcon size={11} />
          {tr(locale, "New bot")}
        </button>
      </div>
    );
  }

  const updateSelectedBot = (patch: Partial<BotProfile>) => {
    onUpdateBots(bots.map((bot) => (bot.id === selectedBot.id ? { ...bot, ...patch } : bot)));
  };

  const runTask = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const response = await onRequest({
        method: "orchestrateBotAsk",
        params: {
          botId: selectedBot.id,
          prompt: trimmed,
          source,
          title: title.trim() || null,
          externalUrl: source === "github" || source === "linear" || source === "slack" ? title.trim() || null : null,
          topicId: topicId || null,
        },
      });
      if (response?.kind === "orchestrate") {
        const active = response.data.activeRunId;
        if (active) onSelectRun(active);
        setTitle("");
        setPrompt("");
        onToast(trf(locale, "{name} picked up the job", { name: selectedBot.name }));
      }
    } finally {
      setBusy(false);
    }
  };

  const runScheduleNow = async () => {
    if (!selectedBot.schedulePrompt.trim() || busy) return;
    setBusy(true);
    try {
      const response = await onRequest({
        method: "orchestrateBotAsk",
        params: {
          botId: selectedBot.id,
          prompt: selectedBot.schedulePrompt,
          source: "schedule",
          title: trf(locale, "Scheduled · {name}", { name: selectedBot.name }),
          externalUrl: null,
          topicId: topicId || null,
        },
      });
      if (response?.kind === "orchestrate" && response.data.activeRunId) {
        onSelectRun(response.data.activeRunId);
        onToast(tr(locale, "Schedule started now"));
      }
    } finally {
      setBusy(false);
    }
  };

  const status = botStatus(selectedBot, selectedItems, runs);
  const provider = normalizeAgentProvider(selectedBot.provider);
  const permissions = permissionOptionsForProvider(provider);
  const providerLabel = agentProviderCompactLabel(provider);
  const providerProfile = getAgentProviderProfile(providerProfiles, provider);
  const configuredDefaultModel = providerProfile.defaultModel.trim();
  const availableModels = providerModels[provider] ?? [];
  const modelsLoading = Boolean(loadingProviderModels[provider]);
  const modelChoices: Array<{ id: string; label: string }> = [];
  if (configuredDefaultModel && !availableModels.some((model) => model.id === configuredDefaultModel)) {
    modelChoices.push({
      id: configuredDefaultModel,
      label: `${configuredDefaultModel} · ${tr(locale, "Configured")}`,
    });
  }
  for (const model of availableModels) {
    if (modelChoices.some((choice) => choice.id === model.id)) continue;
    // Native CLI providers can report a placeholder "Provider default" model;
    // the select already exposes that choice as the empty value.
    if (model.id === "default" && model.displayName.trim().toLowerCase() === "provider default") {
      continue;
    }
    modelChoices.push({ id: model.id, label: model.displayName || model.id });
  }
  if (selectedBot.model && !modelChoices.some((choice) => choice.id === selectedBot.model)) {
    modelChoices.push({ id: selectedBot.model, label: selectedBot.model });
  }
  const targetMachine = machines.find((machine) => machine.id === selectedMachineId) ?? machines[0];

  const selectProvider = (nextProvider: AgentProviderId) => {
    if (nextProvider === provider) return;
    const nextProfile = getAgentProviderProfile(providerProfiles, nextProvider);
    updateSelectedBot({
      provider: nextProvider,
      permissionMode: nextProfile.permissionMode || defaultPermissionForProvider(nextProvider),
      reasoningEffort: nextProfile.reasoningEffort || defaultEffortForProvider(nextProvider),
      model: nextProfile.defaultModel.trim(),
    });
  };

  return (
    <div className="bots-workspace">
      <aside className="bots-roster" aria-label={tr(locale, "Bots")}>
        <div className="orch-surface-head">
          <span>{tr(locale, "Bots")}</span>
          <button
            type="button"
            className="icon-button"
            aria-label={tr(locale, "New bot")}
            title={tr(locale, "New bot")}
            onClick={() => {
              const next = [...bots, createBot(bots, locale)];
              onUpdateBots(next);
              onSelectBot(next[next.length - 1].id);
            }}
          >
            <PlusIcon size={11} />
          </button>
        </div>
        <div className="bots-roster-list">
          {bots.map((bot) => {
            const items = botItems.filter((item) => item.botId === bot.id);
            const itemStatus = botStatus(bot, items, runs);
            const working = items.filter((item) => item.status === "running").length;
            return (
              <button
                type="button"
                key={bot.id}
                className={`bot-roster-row ${bot.id === selectedBot.id ? "is-active" : ""}`}
                onClick={() => onSelectBot(bot.id)}
              >
                <BotAvatar tone={(bot.avatarTone as "lead" | "scout") || "lead"} size={28} />
                <span className="bot-roster-copy">
                  <strong>{bot.name}</strong>
                  <em>{bot.purpose || tr(locale, "No purpose yet")}</em>
                </span>
                <span className="bot-roster-tail">
                  <ProviderIcon provider={bot.provider} size={16} plain />
                  <i className={`bot-status-dot tone-${itemStatus.tone}`} />
                  {working > 0 && <span>{working}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <div className="bots-detail">
        <header className="bot-detail-header">
          <BotAvatar tone={(selectedBot.avatarTone as "lead" | "scout") || "lead"} size={38} />
          <div className="bot-detail-title">
            <div>
              <strong>{selectedBot.name}</strong>
              <span className={`bot-status-text tone-${status.tone}`}>{tr(locale, status.label)}</span>
            </div>
            <p>{selectedBot.purpose || tr(locale, "No purpose set yet.")}</p>
          </div>
          <div className="bot-detail-actions">
            <span className="bot-provider-chip">
              <ProviderIcon provider={selectedBot.provider} size={16} />
              {providerLabel}
            </span>
            <label className="bot-toggle">
              <input
                type="checkbox"
                checked={selectedBot.enabled}
                onChange={(event) => updateSelectedBot({ enabled: event.target.checked })}
              />
              <span>{selectedBot.enabled ? tr(locale, "Enabled") : tr(locale, "Paused")}</span>
            </label>
            <button
              type="button"
              className="icon-button"
              aria-label={trf(locale, "Delete {name}", { name: selectedBot.name })}
              title={tr(locale, "Delete bot")}
              onClick={() => {
                const next = bots.filter((bot) => bot.id !== selectedBot.id);
                onUpdateBots(next);
                onSelectBot(next[0]?.id ?? "");
                onToast(trf(locale, "Deleted {name}", { name: selectedBot.name }));
              }}
            >
              <TrashIcon size={13} />
            </button>
          </div>
        </header>

        <div className="bots-detail-scroll">
          <section className="bot-job-card">
            <div className="bot-section-head">
              <strong>{trf(locale, "Give {name} a job", { name: selectedBot.name })}</strong>
              <span>
                {trf(locale, "Runs on {host}", {
                  host: targetMachine?.name ? tr(locale, targetMachine.name) : tr(locale, "This computer"),
                })}
              </span>
            </div>
            <div className="bot-source-row">
              {SOURCES.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={source === item.id ? "is-active" : ""}
                  onClick={() => setSource(item.id)}
                >
                  {tr(locale, item.label)}
                </button>
              ))}
            </div>
            <input
              className="orch-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={tr(locale, "Title or issue link (optional)")}
            />
            <textarea
              className="orch-textarea"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={tr(locale, "Ask the bot to fix a bug, triage an issue, or prepare a pull request…")}
              rows={3}
            />
            <label className="bot-topic-target">
              <span>{tr(locale, "Topic context")}</span>
              <div>
                <FolderTreeIcon size={12} />
                <select
                  className="orch-select"
                  value={topicId}
                  onChange={(event) => setTopicId(event.target.value)}
                >
                  <option value="">{tr(locale, "No topic")}</option>
                  {topics.map((topic) => (
                    <option key={topic.id} value={topic.id}>
                      {topic.kind === "subtopic" ? "↳ " : ""}
                      {topic.title}
                    </option>
                  ))}
                </select>
              </div>
            </label>
            <div className="bot-job-actions">
              <span>
                {providerLabel} ·{" "}
                {selectedMachineId === "local"
                  ? tr(locale, "This computer")
                  : targetMachine?.name && tr(locale, targetMachine.name)}
              </span>
              <button
                type="button"
                className="small-button is-accent"
                disabled={busy || !prompt.trim()}
                onClick={() => void runTask()}
              >
                <PlayIcon size={10} />
                {tr(locale, "Ask bot")}
              </button>
            </div>
          </section>

          <section className="bot-inbox-section">
            <div className="bot-section-head">
              <strong>{tr(locale, "Inbox")}</strong>
              <span>{trf(locale, "{count} items", { count: selectedItems.length })}</span>
            </div>
            {selectedItems.length === 0 && (
              <div className="detail-empty-card">
                {tr(locale, "No jobs yet. Start with chat, a GitHub/Linear/Slack item, or the schedule below.")}
              </div>
            )}
            <div className="bot-inbox-list">
              {selectedItems.map((item) => (
                <article key={item.id} className={`bot-inbox-row status-${item.status}`}>
                  <div className="bot-inbox-main">
                    <span className="bot-source-tag">
                      {tr(locale, SOURCES.find((entry) => entry.id === item.source)?.label ?? item.source)}
                    </span>
                    <strong>{item.title}</strong>
                    <p>{item.summary || item.prompt}</p>
                    {item.topicId ? (
                      <button
                        type="button"
                        className="bot-topic-chip"
                        onClick={() => onOpenSurface("topics", item.topicId!)}
                      >
                        <FolderTreeIcon size={10} />
                        {topics.find((topic) => topic.id === item.topicId)?.title ??
                          tr(locale, "Linked topic")}
                      </button>
                    ) : null}
                  </div>
                  <div className="bot-inbox-actions">
                    <span className={`bot-item-status status-${item.status}`}>{tr(locale, item.status)}</span>
                    {item.runId && (
                      <button
                        type="button"
                        className="small-button"
                        onClick={() => {
                          onSelectRun(item.runId!);
                          onOpenSurface("fleet");
                        }}
                      >
                        {tr(locale, "Open run")}
                      </button>
                    )}
                    {(item.status === "queued" || item.status === "failed") && (
                      <button
                        type="button"
                        className="small-button"
                        onClick={() =>
                          void onRequest({
                            method: "orchestrateBotRunItem",
                            params: { botId: selectedBot.id, itemId: item.id },
                          })
                        }
                      >
                        {tr(locale, "Run")}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="bot-config-card">
            <div className="bot-config-tabs" role="tablist" aria-label={tr(locale, "Bot configuration")}>
              {[
                ["soul", "SOUL.md"],
                ["memory", "MEMORY.md"],
                ["launch", tr(locale, "Launch & Schedule")],
              ].map(([id, label]) => (
                <button
                  type="button"
                  role="tab"
                  key={id}
                  aria-selected={memoryTab === id}
                  className={memoryTab === id ? "is-active" : ""}
                  onClick={() => setMemoryTab(id as "soul" | "memory" | "launch")}
                >
                  {label}
                </button>
              ))}
            </div>
            {memoryTab === "soul" && (
              <textarea
                className="orch-textarea bot-memory-editor"
                value={selectedBot.soul}
                onChange={(event) => updateSelectedBot({ soul: event.target.value })}
                aria-label="SOUL.md"
                rows={8}
              />
            )}
            {memoryTab === "memory" && (
              <textarea
                className="orch-textarea bot-memory-editor"
                value={selectedBot.memory}
                onChange={(event) => updateSelectedBot({ memory: event.target.value })}
                aria-label="MEMORY.md"
                rows={8}
              />
            )}
            {memoryTab === "launch" && (
              <div className="bot-launch-grid">
                <label className="bot-launch-wide">
                  <span>{tr(locale, "Provider")}</span>
                  <div className="orch-segmented bot-provider-segmented">
                    {AGENT_PROVIDER_DEFINITIONS.map((definition) => (
                      <button
                        type="button"
                        key={definition.id}
                        className={provider === definition.id ? "is-active" : ""}
                        title={definition.label}
                        aria-pressed={provider === definition.id}
                        onClick={() => selectProvider(definition.id)}
                      >
                        <ProviderIcon provider={definition.id} size={15} />
                        <span className="bot-provider-option-label">
                          {agentProviderCompactLabel(definition.id)}
                        </span>
                      </button>
                    ))}
                  </div>
                </label>
                <label>
                  <span>{tr(locale, "Model")}</span>
                  <select
                    className="orch-select"
                    value={selectedBot.model}
                    onChange={(event) => {
                      const nextModel = event.target.value;
                      const model = availableModels.find((item) => item.id === nextModel);
                      const patch: Partial<BotProfile> = { model: nextModel };
                      if (
                        model &&
                        model.supportedEfforts.length > 0 &&
                        !model.supportedEfforts.includes(selectedBot.reasoningEffort)
                      ) {
                        patch.reasoningEffort = normalizeAgentEffort(
                          provider,
                          model.defaultEffort || model.supportedEfforts[0],
                        );
                      }
                      updateSelectedBot(patch);
                    }}
                    aria-label={trf(locale, "{provider} model", { provider: providerLabel })}
                    aria-busy={modelsLoading || undefined}
                    title={modelsLoading ? tr(locale, "Loading models…") : undefined}
                  >
                    <option value="">{tr(locale, "Provider default")}</option>
                    {modelChoices.map((choice) => (
                      <option key={choice.id} value={choice.id}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{tr(locale, "Reasoning effort")}</span>
                  <select
                    className="orch-select"
                    value={selectedBot.reasoningEffort}
                    onChange={(event) => updateSelectedBot({ reasoningEffort: event.target.value })}
                  >
                    {effortOptionsForProvider(selectedBot.provider).map((effort) => (
                      <option key={effort.id} value={effort.id}>
                        {tr(locale, effort.label)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{tr(locale, "Permission")}</span>
                  <select
                    className="orch-select"
                    value={selectedBot.permissionMode}
                    onChange={(event) => updateSelectedBot({ permissionMode: event.target.value })}
                  >
                    {permissions.map((permission) => (
                      <option key={permission.id} value={permission.id}>
                        {tr(locale, permission.label)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="bot-launch-wide">
                  <span>{tr(locale, "Project folder")}</span>
                  <input
                    className="orch-input"
                    value={selectedBot.projectRoot}
                    onChange={(event) => updateSelectedBot({ projectRoot: event.target.value })}
                    placeholder={workspace?.root ?? tr(locale, "Inherit the open workspace")}
                  />
                </label>
                <label>
                  <span>{tr(locale, "Default run target")}</span>
                  <select
                    className="orch-select"
                    value={selectedMachineId}
                    onChange={(event) => onSelectMachine(event.target.value)}
                  >
                    {machines.map((machine) => (
                      <option key={machine.id} value={machine.id}>
                        {tr(locale, machine.name)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="bot-schedule-box bot-launch-wide">
                  <label className="bot-toggle">
                    <input
                      type="checkbox"
                      checked={selectedBot.scheduleEnabled}
                      onChange={(event) => updateSelectedBot({ scheduleEnabled: event.target.checked })}
                    />
                    <span>{tr(locale, "Run on a schedule")}</span>
                  </label>
                  <div className="bot-schedule-row">
                    <input
                      className="orch-input"
                      type="number"
                      min={5}
                      max={10080}
                      value={selectedBot.scheduleIntervalMinutes}
                      onChange={(event) =>
                        updateSelectedBot({
                          scheduleIntervalMinutes: Math.max(5, Math.min(10080, Number(event.target.value) || 60)),
                        })
                      }
                      aria-label={tr(locale, "Schedule interval minutes")}
                    />
                    <span>{tr(locale, "minutes between runs")}</span>
                    <button
                      type="button"
                      className="small-button"
                      disabled={busy || !selectedBot.schedulePrompt.trim()}
                      onClick={() => void runScheduleNow()}
                    >
                      {tr(locale, "Run now")}
                    </button>
                  </div>
                  <textarea
                    className="orch-textarea"
                    value={selectedBot.schedulePrompt}
                    onChange={(event) => updateSelectedBot({ schedulePrompt: event.target.value })}
                    placeholder={tr(locale, "What should this bot do on each scheduled run?")}
                    rows={2}
                  />
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
