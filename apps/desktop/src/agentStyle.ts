export type AgentChatStyle = "claude-code" | "codex";

const AGENT_CHAT_STYLES: Record<string, AgentChatStyle> = {
  codex: "codex",
  claude: "claude-code",
  "claude-code": "claude-code",
  anthropic: "claude-code",
  openai: "codex",
  hermes: "codex",
  workbuddy: "codex",
  antigravity: "codex",
  grokbuild: "codex",
};

export function resolveAgentChatStyle(provider?: string | null, providerLabel = ""): AgentChatStyle {
  const key = (provider ?? "").trim().toLowerCase();
  if (AGENT_CHAT_STYLES[key]) return AGENT_CHAT_STYLES[key];
  const label = providerLabel.trim().toLowerCase();
  if (label.includes("claude") || label.includes("anthropic")) return "claude-code";
  return "codex";
}
