import type { AppMode } from "../types";
import { ProviderIcon } from "./Icons";
import { tr, trf, useUiLocale } from "../i18n";

export function CenterFooter({
  mode,
  workspaceName,
  languageLabel,
  agentModel,
  agentProvider,
  agentStatus,
  orchestrateWorktrees,
  orchestrateRunning,
  orchestrateNeedsYou,
}: {
  mode: AppMode;
  workspaceName: string;
  languageLabel: string;
  agentModel?: string | null;
  agentProvider?: string | null;
  agentStatus?: string;
  orchestrateWorktrees?: number;
  orchestrateRunning?: number;
  orchestrateNeedsYou?: number;
}) {
  const locale = useUiLocale();
  if (mode === "code") {
    return (
      <footer className="center-footer">
        <div className="center-footer-left">
          <span>{workspaceName} · main</span>
          <span>feature/auth-flow</span>
        </div>
        <div className="center-footer-right">
          <span>{languageLabel}</span>
          <span>{tr(locale, "Spaces: 2")}</span>
          <span>UTF-8</span>
        </div>
      </footer>
    );
  }
  if (mode === "agent") {
    return (
      <footer className="center-footer">
        <div className="center-footer-left">
          <span className="footer-provider"><ProviderIcon provider={agentProvider} size={14} plain /><span>{agentProvider ?? "Codex"}</span></span>
          <span>{agentModel ?? tr(locale, "local config")}</span>
        </div>
        <div className="center-footer-right">
          <span>{agentStatus ? tr(locale, agentStatus) : tr(locale, "Ready")}</span>
          <span>{workspaceName}</span>
        </div>
      </footer>
    );
  }
  return (
    <footer className="center-footer">
      <div className="center-footer-left">
        <span>
          {workspaceName} · {trf(locale, "{count} worktrees", { count: orchestrateWorktrees ?? 0 })}
        </span>
        <span>feature/auth-flow</span>
      </div>
      <div className="center-footer-right">
        <span className="footer-status is-running">
          <i /> {trf(locale, "{count} running", { count: orchestrateRunning ?? 0 })}
        </span>
        <span className="footer-status is-waiting">
          <i /> {trf(locale, "{count} needs you", { count: orchestrateNeedsYou ?? 0 })}
        </span>
      </div>
    </footer>
  );
}
