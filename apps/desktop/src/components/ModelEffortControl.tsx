import { useRef, useState } from "react";
import type { AgentModel } from "../core/types";
import { ChevronIcon, ProviderIcon } from "./Icons";
import { FloatingPopover } from "./FloatingPopover";
import { tr, useUiLocale } from "../i18n";
import {
  effortLabelForProvider,
  effortOptionsForProvider,
  normalizeAgentEffort,
} from "../agentProviders";

export const EFFORT_LABELS: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

interface ModelEffortControlProps {
  models: AgentModel[];
  selectedModel: string;
  selectedEffort: string;
  provider: string;
  providerLabel: string;
  onSelectModel: (model: string) => void;
  onSelectEffort: (effort: string) => void;
  compact?: boolean;
  showProviderIcon?: boolean;
  className?: string;
}

export function ModelEffortControl({
  models,
  selectedModel,
  selectedEffort,
  provider,
  providerLabel,
  onSelectModel,
  onSelectEffort,
  compact = false,
  showProviderIcon = false,
  className = "",
}: ModelEffortControlProps) {
  const locale = useUiLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const [customModel, setCustomModel] = useState("");
  const [customModelError, setCustomModelError] = useState("");
  const controlRef = useRef<HTMLDivElement | null>(null);

  const currentModel = models.find((model) => model.id === selectedModel);
  const customModelActive = Boolean(selectedModel) && !currentModel;
  const providerEfforts = effortOptionsForProvider(provider).map((option) => option.id);
  const supportsEffort = providerEfforts.length > 0;
  const normalizedSelectedEffort = normalizeAgentEffort(provider, selectedEffort);
  const supportedEfforts = currentModel?.supportedEfforts?.length
    ? providerEfforts.filter((effort) => currentModel.supportedEfforts.includes(effort))
    : providerEfforts;
  const effectiveSelectedEffort = supportsEffort
    ? supportedEfforts.includes(normalizedSelectedEffort)
      ? normalizedSelectedEffort
      : supportedEfforts.includes(currentModel?.defaultEffort ?? "")
        ? currentModel!.defaultEffort
        : supportedEfforts[0] ?? normalizedSelectedEffort
    : normalizedSelectedEffort;
  const effortOptions = supportsEffort && !supportedEfforts.includes(effectiveSelectedEffort)
    ? [...supportedEfforts, effectiveSelectedEffort]
    : supportedEfforts;
  const effortIndex = Math.max(0, effortOptions.indexOf(effectiveSelectedEffort));
  const effortFill = effortOptions.length > 1 ? (effortIndex / (effortOptions.length - 1)) * 100 : 0;
  const modelLabel = currentModel?.displayName ?? (selectedModel || `${providerLabel} default model`);
  const effortLabel = effortLabelForProvider(provider, effectiveSelectedEffort);

  const applyCustomModel = () => {
    const next = customModel.trim();
    if (!next) {
      setCustomModelError(tr(locale, "Enter a model ID or display name."));
      return;
    }
    onSelectModel(next);
    setCustomModelError("");
    setCustomModel("");
  };

  return (
    <div
      className={`codex-model-control ${compact ? "is-compact" : ""} ${className}`.trim()}
      ref={controlRef}
      data-model-control="true"
    >
      <button
        type="button"
        className="codex-model-trigger"
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        aria-label={tr(locale, "Model and reasoning")}
        title={supportsEffort ? `${modelLabel} · ${effortLabel}` : modelLabel}
        onClick={() => setMenuOpen((open) => !open)}
      >
        {showProviderIcon && <ProviderIcon provider={provider} label={providerLabel} size={15} plain />}
        <span className="codex-model-trigger-name">{modelLabel}</span>
        {customModelActive && <span className="codex-model-trigger-custom">{tr(locale, "Custom")}</span>}
        {supportsEffort && <span className="codex-model-trigger-effort">{effortLabel}</span>}
        <ChevronIcon size={9} down />
      </button>
      <FloatingPopover
        open={menuOpen}
        anchorRef={controlRef}
        onDismiss={() => setMenuOpen(false)}
        placement="top-end"
        offset={6}
        className="codex-model-popover"
        ariaLabel={tr(locale, "Model and reasoning")}
      >
          <div className="codex-model-popover-head">
            <span>{tr(locale, "Model")}</span>
            {supportsEffort && <em>{tr(locale, effortLabel)} effort</em>}
          </div>
          <div className="codex-model-list">
            {models.length === 0 && (
              <span className="agent-picker-empty">
                {locale === "zh-CN"
                  ? `使用本地 ${providerLabel} 默认模型`
                  : `Using local ${providerLabel} default`}
              </span>
            )}
            {models.map((model) => (
              <button
                key={model.id}
                type="button"
                className={`codex-model-row ${model.id === selectedModel ? "is-active" : ""}`}
                data-model-id={model.id}
                onClick={() => {
                  setCustomModelError("");
                  onSelectModel(model.id);
                  if (!model.supportedEfforts.includes(effectiveSelectedEffort)) {
                    onSelectEffort(
                      normalizeAgentEffort(
                        provider,
                        model.defaultEffort || model.supportedEfforts[0] || "high",
                      ),
                    );
                  }
                }}
              >
                <span className="codex-model-radio" />
                <span className="codex-model-row-copy">
                  <strong>{model.displayName}</strong>
                  <em>{model.id}</em>
                </span>
              </button>
            ))}
            {customModelActive && (
              <div className="codex-model-row is-active is-custom">
                <span className="codex-model-radio" />
                <span className="codex-model-row-copy">
                  <strong>{selectedModel}</strong>
                  <em>{tr(locale, "Custom model")}</em>
                </span>
              </div>
            )}
          </div>
          <div className="codex-custom-model">
            <div className="codex-custom-model-head">
              <span>{tr(locale, "Custom model")}</span>
              <em>{tr(locale, "Model ID or name")}</em>
            </div>
            <div className="codex-custom-model-row">
              <input
                type="text"
                value={customModel}
                aria-label={tr(locale, "Custom model")}
                placeholder="e.g. my-model-id"
                spellCheck={false}
                onChange={(event) => {
                  setCustomModel(event.target.value);
                  if (customModelError) setCustomModelError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyCustomModel();
                  }
                }}
              />
              <button type="button" disabled={!customModel.trim()} onClick={applyCustomModel}>
                {tr(locale, "Use")}
              </button>
            </div>
            {customModelError && <span className="codex-custom-model-error">{customModelError}</span>}
          </div>
          {supportsEffort && (
            <div className="codex-effort-slider-block">
              <div className="codex-effort-slider-head">
                <span>{tr(locale, "Reasoning effort")}</span>
                <strong>{tr(locale, effortLabel)}</strong>
              </div>
              <input
                className="codex-effort-slider"
                data-slider="reasoning-effort"
                type="range"
                min={0}
                max={Math.max(0, effortOptions.length - 1)}
                step={1}
                value={effortIndex}
                aria-label={tr(locale, "Reasoning effort")}
                style={{ ["--fill" as string]: `${effortFill}%` }}
                onChange={(event) => {
                  const next = effortOptions[Number(event.target.value)];
                  if (next) onSelectEffort(next);
                }}
              />
              <div className="codex-effort-labels">
                {effortOptions.map((effort) => (
                  <button
                    key={effort}
                    type="button"
                    className={effort === effectiveSelectedEffort ? "is-active" : ""}
                    onClick={() => onSelectEffort(effort)}
                  >
                    {tr(locale, effortLabelForProvider(provider, effort))}
                  </button>
                ))}
              </div>
            </div>
          )}
      </FloatingPopover>
    </div>
  );
}
