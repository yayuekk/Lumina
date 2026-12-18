import type {
  AgentEnvironmentVariable,
  AgentModel,
  AgentProviderProfile,
} from "./core/types";

export type AgentProviderId =
  | "codex"
  | "claude"
  | "hermes"
  | "workbuddy"
  | "antigravity"
  | "grokbuild";

export interface AgentEffortOption {
  id: string;
  label: string;
}

export interface AgentPermissionOption {
  id: string;
  label: string;
  description: string;
  risk: "low" | "medium" | "high";
}

export interface AgentProviderDefinition {
  id: AgentProviderId;
  label: string;
  shortLabel: string;
  vendor: string;
  runtime: "codex" | "claude" | "nativeCli";
  codexBacked: boolean;
  defaultPermission: string;
  defaultEffort: string;
  defaultModel: string;
  defaultModelLabel: string;
  efforts: AgentEffortOption[];
  permissions: AgentPermissionOption[];
  models: AgentModel[];
}

const CODEX_PERMISSIONS: AgentPermissionOption[] = [
  {
    id: "requestApproval",
    label: "Request approval",
    description: "Ask before commands or edits that need approval.",
    risk: "low",
  },
  {
    id: "approveForMe",
    label: "Approve for me",
    description: "Use an automatic reviewer for routine workspace approvals.",
    risk: "medium",
  },
  {
    id: "fullAccess",
    label: "Full access",
    description: "Unrestricted file, command and network access.",
    risk: "high",
  },
];

const CLAUDE_PERMISSIONS: AgentPermissionOption[] = [
  {
    id: "manual",
    label: "Manual",
    description: "Ask before edits or commands.",
    risk: "low",
  },
  {
    id: "acceptEdits",
    label: "Accept edits",
    description: "Accept file edits automatically; commands still need approval.",
    risk: "medium",
  },
  {
    id: "plan",
    label: "Plan",
    description: "Read-only planning mode with no file changes.",
    risk: "low",
  },
  {
    id: "auto",
    label: "Auto",
    description: "Let Claude Code choose and approve routine actions.",
    risk: "medium",
  },
  {
    id: "ultracode",
    label: "Ultracode",
    description: "Bypass permission prompts for maximum autonomous workflows.",
    risk: "high",
  },
];

const ASK_PERMISSION: AgentPermissionOption = {
  id: "ask",
  label: "Ask",
  description: "Ask before running commands or changing files.",
  risk: "low",
};

const ACCEPT_EDITS_PERMISSION: AgentPermissionOption = {
  id: "acceptEdits",
  label: "Accept edits",
  description: "Accept file edits automatically; commands still ask before running.",
  risk: "medium",
};

const AUTO_PERMISSION: AgentPermissionOption = {
  id: "auto",
  label: "Auto",
  description: "Let the agent approve routine actions automatically.",
  risk: "medium",
};

const FULL_ACCESS_PERMISSION: AgentPermissionOption = {
  id: "fullAccess",
  label: "Full access",
  description: "Unrestricted file, command and network access.",
  risk: "high",
};

const HERMES_PERMISSIONS: AgentPermissionOption[] = [
  ASK_PERMISSION,
  ACCEPT_EDITS_PERMISSION,
  FULL_ACCESS_PERMISSION,
];

const WORKBUDDY_PERMISSIONS: AgentPermissionOption[] = [
  ASK_PERMISSION,
  ACCEPT_EDITS_PERMISSION,
  AUTO_PERMISSION,
  FULL_ACCESS_PERMISSION,
];

const ANTIGRAVITY_PERMISSIONS: AgentPermissionOption[] = [
  ASK_PERMISSION,
  ACCEPT_EDITS_PERMISSION,
  AUTO_PERMISSION,
  FULL_ACCESS_PERMISSION,
];

const GROKBUILD_PERMISSIONS: AgentPermissionOption[] = [
  ASK_PERMISSION,
  FULL_ACCESS_PERMISSION,
];

const STANDARD_EFFORTS: AgentEffortOption[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
  { id: "max", label: "Max" },
];

const WORKBUDDY_EFFORTS: AgentEffortOption[] = [
  { id: "minimal", label: "Minimal" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
  { id: "max", label: "Max" },
];

const ANTIGRAVITY_EFFORTS: AgentEffortOption[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

const GROKBUILD_EFFORTS: AgentEffortOption[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
];

function seedModel(
  id: string,
  displayName: string,
  isDefault: boolean,
  defaultEffort: string,
  efforts: AgentEffortOption[],
): AgentModel {
  return {
    id,
    displayName,
    isDefault,
    defaultEffort,
    supportedEfforts: efforts.map((effort) => effort.id),
  };
}

const WORKBUDDY_MODELS: AgentModel[] = [
  seedModel("default-model", "Default", true, "medium", WORKBUDDY_EFFORTS),
  seedModel("fast-model", "Fast", false, "medium", WORKBUDDY_EFFORTS),
  seedModel("balanced-model", "Balanced", false, "medium", WORKBUDDY_EFFORTS),
  seedModel("primary-model", "Primary", false, "medium", WORKBUDDY_EFFORTS),
  seedModel("deep-model", "Deep", false, "medium", WORKBUDDY_EFFORTS),
];

const GROKBUILD_MODELS: AgentModel[] = [
  seedModel("grok-4.7", "Grok 4.7", true, "high", GROKBUILD_EFFORTS),
  seedModel("grok-4.6", "Grok 4.6", false, "high", GROKBUILD_EFFORTS),
  seedModel("grok-4.5", "Grok 4.5", false, "high", GROKBUILD_EFFORTS.slice(0, 3)),
];

export const AGENT_PROVIDER_DEFINITIONS: AgentProviderDefinition[] = [
  {
    id: "codex",
    label: "Codex",
    shortLabel: "Codex",
    vendor: "OpenAI",
    runtime: "codex",
    codexBacked: true,
    defaultPermission: "requestApproval",
    defaultEffort: "high",
    defaultModel: "default",
    defaultModelLabel: "Provider default",
    efforts: STANDARD_EFFORTS,
    permissions: CODEX_PERMISSIONS,
    models: [],
  },
  {
    id: "claude",
    label: "Claude Code",
    shortLabel: "Claude",
    vendor: "Anthropic",
    runtime: "claude",
    codexBacked: false,
    defaultPermission: "manual",
    defaultEffort: "high",
    defaultModel: "sonnet",
    defaultModelLabel: "Claude Sonnet",
    efforts: STANDARD_EFFORTS,
    permissions: CLAUDE_PERMISSIONS,
    models: [],
  },
  {
    id: "hermes",
    label: "Hermes",
    shortLabel: "Hermes",
    vendor: "Nous Research",
    runtime: "nativeCli",
    codexBacked: false,
    defaultPermission: "ask",
    defaultEffort: "high",
    defaultModel: "default",
    defaultModelLabel: "Provider default",
    efforts: [],
    permissions: HERMES_PERMISSIONS,
    models: [],
  },
  {
    id: "workbuddy",
    label: "WorkBuddy",
    shortLabel: "WorkBuddy",
    vendor: "Tencent",
    runtime: "nativeCli",
    codexBacked: false,
    defaultPermission: "ask",
    defaultEffort: "medium",
    defaultModel: "default-model",
    defaultModelLabel: "Default",
    efforts: WORKBUDDY_EFFORTS,
    permissions: WORKBUDDY_PERMISSIONS,
    models: WORKBUDDY_MODELS,
  },
  {
    id: "antigravity",
    label: "Antigravity",
    shortLabel: "Antigravity",
    vendor: "Google",
    runtime: "nativeCli",
    codexBacked: false,
    defaultPermission: "ask",
    defaultEffort: "high",
    defaultModel: "default",
    defaultModelLabel: "Config default",
    efforts: ANTIGRAVITY_EFFORTS,
    permissions: ANTIGRAVITY_PERMISSIONS,
    models: [],
  },
  {
    id: "grokbuild",
    label: "Grokbuild",
    shortLabel: "Grokbuild",
    vendor: "xAI",
    runtime: "nativeCli",
    codexBacked: false,
    defaultPermission: "ask",
    defaultEffort: "high",
    defaultModel: "grok-4.7",
    defaultModelLabel: "Grok 4.7",
    efforts: GROKBUILD_EFFORTS,
    permissions: GROKBUILD_PERMISSIONS,
    models: GROKBUILD_MODELS,
  },
];

function knownAgentProvider(provider?: string | null): AgentProviderId | null {
  const value = (provider ?? "").trim().toLowerCase();
  if (value === "codex" || value === "openai") return "codex";
  if (value === "claude" || value === "claude-code" || value === "claudecode" || value === "anthropic") {
    return "claude";
  }
  if (value === "hermes" || value === "hermes-agent" || value === "deepseek" || value === "deepseek-hermes") {
    return "hermes";
  }
  if (value === "workbuddy" || value === "work-buddy" || value === "tencent-workbuddy" || value === "codebuddy") {
    return "workbuddy";
  }
  if (value === "antigravity" || value === "google-antigravity") return "antigravity";
  if (value === "grokbuild" || value === "grok-build" || value === "grok" || value === "xai-grok") {
    return "grokbuild";
  }
  return null;
}

export function normalizeAgentProvider(provider?: string | null): AgentProviderId {
  return knownAgentProvider(provider) ?? "codex";
}

export function agentProviderMatches(
  activeProvider?: string | null,
  candidateProvider?: string | null,
): boolean {
  const raw = (candidateProvider ?? "").trim();
  if (!raw) return true;
  const candidate = knownAgentProvider(raw);
  return candidate !== null && candidate === normalizeAgentProvider(activeProvider);
}

export function agentProviderDefinition(provider?: string | null): AgentProviderDefinition {
  const id = normalizeAgentProvider(provider);
  return AGENT_PROVIDER_DEFINITIONS.find((item) => item.id === id) ?? AGENT_PROVIDER_DEFINITIONS[0];
}

export function agentProviderLabel(provider?: string | null): string {
  return agentProviderDefinition(provider).label;
}

/**
 * Compact provider name for dense Orchestrate surfaces (Bot config, Fleet work
 * threads). Product names such as "Claude Code" stay intact.
 */
export function agentProviderCompactLabel(provider?: string | null): string {
  const definition = agentProviderDefinition(provider);
  if (definition.id === "claude") return definition.label;
  return definition.shortLabel;
}

export function defaultEffortForProvider(provider?: string | null): string {
  return agentProviderDefinition(provider).defaultEffort;
}

export function defaultModelForProvider(provider?: string | null): string {
  const definition = agentProviderDefinition(provider);
  return (
    definition.models.find((model) => model.isDefault)?.id ??
    definition.models[0]?.id ??
    definition.defaultModel
  );
}

export function agentProviderSeedModels(provider?: string | null): AgentModel[] {
  const definition = agentProviderDefinition(provider);
  if (definition.models.length > 0) return definition.models;
  return [
    seedModel(
      definition.defaultModel,
      definition.defaultModelLabel,
      true,
      definition.defaultEffort,
      definition.efforts,
    ),
  ];
}

export function agentProviderIsClaude(provider?: string | null): boolean {
  return normalizeAgentProvider(provider) === "claude";
}

export function agentProviderUsesCodex(provider?: string | null): boolean {
  return agentProviderDefinition(provider).runtime === "codex";
}

export function agentProviderUsesNativeCli(provider?: string | null): boolean {
  return agentProviderDefinition(provider).runtime === "nativeCli";
}

export function agentProviderDefaultCommand(provider?: string | null): string {
  switch (agentProviderDefinition(provider).id) {
    case "claude":
      return "claude";
    case "hermes":
      return "hermes";
    case "workbuddy":
      return "workbuddy";
    case "antigravity":
      return "antigravity";
    case "grokbuild":
      return "grok";
    default:
      return "codex";
  }
}

export function permissionOptionsForProvider(provider?: string | null): AgentPermissionOption[] {
  return agentProviderDefinition(provider).permissions;
}

export function defaultPermissionForProvider(provider?: string | null): string {
  return agentProviderDefinition(provider).defaultPermission;
}

export function normalizePermissionMode(provider: string | null | undefined, value: string | null | undefined): string {
  const options = permissionOptionsForProvider(provider);
  const normalized = (value ?? "").trim();
  return options.some((option) => option.id === normalized)
    ? normalized
    : defaultPermissionForProvider(provider);
}

export function effortOptionsForProvider(provider?: string | null): AgentEffortOption[] {
  return agentProviderDefinition(provider).efforts;
}

export function effortLabelForProvider(provider: string | null | undefined, effort: string): string {
  const definition = agentProviderDefinition(provider);
  return (
    definition.efforts.find((item) => item.id === effort)?.label ??
    definition.efforts.find((item) => item.id === definition.defaultEffort)?.label ??
    effort
  );
}

export function normalizeAgentEffort(provider: string | null | undefined, value: string | null | undefined): string {
  const definition = agentProviderDefinition(provider);
  const normalized = (value ?? "").trim().toLowerCase();
  return definition.efforts.some((item) => item.id === normalized)
    ? normalized
    : definition.defaultEffort;
}

export function defaultAgentProviderProfiles(): AgentProviderProfile[] {
  return AGENT_PROVIDER_DEFINITIONS.map((definition) => ({
    provider: definition.id,
    enabled: true,
    executable: "",
    arguments: [],
    environment: [],
    configDir: "",
    defaultModel: "",
    reasoningEffort: definition.defaultEffort,
    permissionMode: definition.defaultPermission,
  }));
}

function normalizeEnvironmentVariables(
  variables: AgentEnvironmentVariable[] | null | undefined,
): AgentEnvironmentVariable[] {
  const seen = new Set<string>();
  const normalized: AgentEnvironmentVariable[] = [];
  for (const variable of variables ?? []) {
    const key = (variable.key ?? "").trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key.length > 96 || seen.has(key)) continue;
    seen.add(key);
    normalized.push({ key, value: String(variable.value ?? "").slice(0, 4096) });
    if (normalized.length >= 32) break;
  }
  return normalized;
}

function normalizeProviderLaunchFields(profile: AgentProviderProfile): AgentProviderProfile {
  return {
    ...profile,
    enabled: profile.enabled !== false,
    executable: String(profile.executable ?? "").trim().slice(0, 512),
    arguments: (profile.arguments ?? [])
      .map((argument) => String(argument).trim())
      .filter(Boolean)
      .slice(0, 32),
    environment: normalizeEnvironmentVariables(profile.environment),
    configDir: String(profile.configDir ?? "").trim().slice(0, 1024),
    defaultModel: String(profile.defaultModel ?? "").trim().slice(0, 160),
  };
}

export function normalizeAgentProviderProfiles(
  profiles: AgentProviderProfile[] | null | undefined,
  legacy?: { codexPermissionMode?: string | null; claudePermissionMode?: string | null },
): AgentProviderProfile[] {
  const byProvider = new Map<AgentProviderId, AgentProviderProfile>();
  for (const profile of profiles ?? []) {
    const provider = normalizeAgentProvider(profile.provider);
    if (byProvider.has(provider)) continue;
    byProvider.set(provider, normalizeProviderLaunchFields({
      provider,
      enabled: profile.enabled,
      executable: profile.executable,
      arguments: profile.arguments,
      environment: profile.environment,
      configDir: profile.configDir,
      defaultModel: profile.defaultModel,
      reasoningEffort: normalizeAgentEffort(provider, profile.reasoningEffort),
      permissionMode: normalizePermissionMode(provider, profile.permissionMode),
    }));
  }
  return AGENT_PROVIDER_DEFINITIONS.map((definition) => {
    const profile = byProvider.get(definition.id);
    if (profile) return profile;
    const legacyPermission =
      definition.id === "codex"
        ? legacy?.codexPermissionMode
        : definition.id === "claude"
          ? legacy?.claudePermissionMode
          : null;
    return {
      provider: definition.id,
      enabled: true,
      executable: "",
      arguments: [],
      environment: [],
      configDir: "",
      defaultModel: "",
      reasoningEffort: definition.defaultEffort,
      permissionMode: normalizePermissionMode(definition.id, legacyPermission),
    };
  });
}

export function getAgentProviderProfile(
  profiles: AgentProviderProfile[] | null | undefined,
  provider?: string | null,
): AgentProviderProfile {
  const id = normalizeAgentProvider(provider);
  return (
    profiles?.find((profile) => normalizeAgentProvider(profile.provider) === id) ?? {
      provider: id,
      enabled: true,
      executable: "",
      arguments: [],
      environment: [],
      configDir: "",
      defaultModel: "",
      reasoningEffort: agentProviderDefinition(id).defaultEffort,
      permissionMode: defaultPermissionForProvider(id),
    }
  );
}

export function updateAgentProviderProfile(
  profiles: AgentProviderProfile[] | null | undefined,
  provider: string,
  patch: Partial<AgentProviderProfile>,
): AgentProviderProfile[] {
  const normalized = normalizeAgentProviderProfiles(profiles);
  const id = normalizeAgentProvider(provider);
  return normalized.map((profile) => {
    if (profile.provider !== id) return profile;
    return {
      ...profile,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled !== false } : {}),
      ...(patch.executable !== undefined
        ? { executable: String(patch.executable).trim().slice(0, 512) }
        : {}),
      ...(patch.arguments !== undefined
        ? {
            arguments: patch.arguments
              .map((argument) => String(argument).trim())
              .filter(Boolean)
              .slice(0, 32),
          }
        : {}),
      ...(patch.environment !== undefined
        ? { environment: normalizeEnvironmentVariables(patch.environment) }
        : {}),
      ...(patch.configDir !== undefined
        ? { configDir: String(patch.configDir).trim().slice(0, 1024) }
        : {}),
      ...(patch.defaultModel !== undefined
        ? { defaultModel: String(patch.defaultModel).trim().slice(0, 160) }
        : {}),
      ...(patch.reasoningEffort !== undefined
        ? { reasoningEffort: normalizeAgentEffort(id, patch.reasoningEffort) }
        : {}),
      ...(patch.permissionMode !== undefined
        ? { permissionMode: normalizePermissionMode(id, patch.permissionMode) }
        : {}),
    };
  });
}
