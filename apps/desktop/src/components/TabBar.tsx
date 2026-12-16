import { useEffect, useRef, useState } from "react";
import type { AppMode } from "../types";
import { BotAvatar, CodeIcon, BotIcon, NodesIcon, PlusIcon, MoreIcon, FileGlyph } from "./Icons";

interface TabBarProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  codeContextName: string | null;
  onOpenFileDialog: () => void;
  onOpenFolderDialog: () => void;
  onToggleConsole: () => void;
  onSave: () => void;
  onOpenDemoFile: (name: string) => void;
  onShowOrchestratePlan: () => void;
  onToast: (message: string) => void;
}

export function TabBar({
  mode,
  onModeChange,
  codeContextName,
  onOpenFileDialog,
  onOpenFolderDialog,
  onToggleConsole,
  onSave,
  onOpenDemoFile,
  onShowOrchestratePlan,
  onToast,
}: TabBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [mode]);

  const runMenuAction = (action: () => void) => {
    setMenuOpen(false);
    action();
  };

  return (
    <header className="tabbar" role="tablist" aria-label="Workspace modes">
      <button
        type="button"
        role="tab"
        aria-selected={mode === "code"}
        className={`mode-tab mode-tab-code ${mode === "code" ? "is-active" : ""}`}
        onClick={() => onModeChange("code")}
      >
        <CodeIcon size={15} />
        <span>Code</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === "agent"}
        className={`mode-tab mode-tab-agent ${mode === "agent" ? "is-active" : ""}`}
        onClick={() => onModeChange("agent")}
      >
        <BotIcon size={15} />
        <span>Agent</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === "orchestrate"}
        className={`mode-tab mode-tab-orchestrate ${mode === "orchestrate" ? "is-active" : ""}`}
        onClick={() => onModeChange("orchestrate")}
      >
        <NodesIcon size={15} />
        <span>Orchestrate</span>
      </button>

      <div className="context-tabs">
        {mode === "code" && codeContextName && (
          <button type="button" className="context-tab" onClick={() => onToast(`Editing ${codeContextName}`)}>
            <FileGlyph name={codeContextName} />
            <span>{codeContextName}</span>
          </button>
        )}
        {mode === "agent" && (
          <>
            <button type="button" className="context-tab" onClick={() => onToast("Scout is the active agent")}>
              <BotAvatar tone="scout" size={18} />
              <span>Scout</span>
            </button>
            <button type="button" className="context-tab" onClick={() => onToast("#eng · checkout on Safari?")}>
              <span className="hash-mark">#eng · checkout on Safari?</span>
            </button>
          </>
        )}
        {mode === "orchestrate" && (
          <>
            <button type="button" className="context-tab" onClick={onShowOrchestratePlan}>
              <NodesIcon size={12} />
              <span>Fleet plan</span>
            </button>
            <button type="button" className="context-tab" onClick={() => onOpenDemoFile("session.ts")}>
              <FileGlyph name="session.ts" />
              <span>session.ts</span>
            </button>
          </>
        )}
      </div>

      <button type="button" className="tab-plus" aria-label="Open file" onClick={onOpenFileDialog}>
        <PlusIcon size={11} />
      </button>

      <div className="tabbar-status">
        <i className="tabbar-orange-dot" />
        <div className="tabbar-menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="tabbar-more"
            aria-label="Workspace actions"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <MoreIcon size={12} />
          </button>
          {menuOpen && (
            <div className="tabbar-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => runMenuAction(onOpenFileDialog)}>
                Open file… <kbd>Ctrl O</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => runMenuAction(onOpenFolderDialog)}>
                Open folder… <kbd>Ctrl ⇧ O</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => runMenuAction(onSave)}>
                Save <kbd>Ctrl S</kbd>
              </button>
              <span className="menu-separator" />
              <button type="button" role="menuitem" onClick={() => runMenuAction(onToggleConsole)}>
                Toggle console <kbd>Ctrl J</kbd>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}


