import type { AppMode } from "../types";

export function CenterFooter({
  mode,
  workspaceName,
  languageLabel,
}: {
  mode: AppMode;
  workspaceName: string;
  languageLabel: string;
}) {
  if (mode === "code") {
    return (
      <footer className="center-footer">
        <div className="center-footer-left">
          <span>{workspaceName} · main</span>
          <span>feature/auth-flow</span>
        </div>
        <div className="center-footer-right">
          <span>{languageLabel}</span>
          <span>Spaces: 2</span>
          <span>UTF-8</span>
        </div>
      </footer>
    );
  }
  if (mode === "agent") {
    return (
      <footer className="center-footer">
        <div className="center-footer-left">
          <span>Maya&apos;s MacBook Pro</span>
          <span>Scout · Home Chat</span>
        </div>
        <div className="center-footer-right">
          <span>Folder</span>
        </div>
      </footer>
    );
  }
  return (
    <footer className="center-footer">
      <div className="center-footer-left">
        <span>Aurora · 3 worktrees</span>
        <span>feature/auth-flow</span>
      </div>
      <div className="center-footer-right">
        <span className="footer-status is-running">
          <i /> 2 running
        </span>
        <span className="footer-status is-waiting">
          <i /> 1 needs you
        </span>
      </div>
    </footer>
  );
}
