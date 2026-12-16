import { useEffect, useRef, useState } from "react";
import type { AppMode } from "../types";
import { BotIcon, CloseIcon, FileGlyph, MoreIcon, NodesIcon, PlusIcon } from "./Icons";

export interface WorkspaceTabItem {
  id: string;
  name: string;
  dirty: boolean;
  path: string | null;
}

interface TabBarProps {
  mode: AppMode;
  openTabs: WorkspaceTabItem[];
  activeTabId: string | null;
  onActivateTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onOpenFileDialog: () => void;
  onOpenFolderDialog: () => void;
  onToggleConsole: () => void;
  onSave: () => void;
}

export function TabBar({
  mode,
  openTabs,
  activeTabId,
  onActivateTab,
  onCloseTab,
  onOpenFileDialog,
  onOpenFolderDialog,
  onToggleConsole,
  onSave,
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

  if (mode !== "code") {
    return (
      <header className="tabbar workspace-tabbar is-mode" aria-label="Workspace tab">
        <div className="workspace-mode-tabs" role="tablist" aria-label="Workspace mode">
          <div className="workspace-mode-tab" role="tab" aria-selected="true">
            {mode === "agent" ? <BotIcon size={14} /> : <NodesIcon size={14} />}
            <span>{mode === "agent" ? "Agent" : "Orchestrate"}</span>
          </div>
        </div>
        <div className="workspace-tabs-spacer" />
      </header>
    );
  }

  return (
    <header className="tabbar workspace-tabbar is-code" aria-label="Open files">
      <div className="editor-tabs" role="tablist" aria-label="Open code files">
        {openTabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div key={tab.id} className={`editor-tab ${active ? "is-active" : ""}`}>
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="editor-tab-main"
                title={tab.path ?? tab.name}
                onClick={() => onActivateTab(tab.id)}
              >
                <FileGlyph name={tab.name} />
                <span className="editor-tab-name">{tab.name}</span>
                {tab.dirty && <span className="editor-tab-dirty" aria-label="Unsaved changes" />}
              </button>
              <button
                type="button"
                className="editor-tab-close"
                aria-label={`Close ${tab.name}`}
                title={`Close ${tab.name}`}
                onClick={() => onCloseTab(tab.id)}
              >
                <CloseIcon size={10} />
              </button>
            </div>
          );
        })}
        {openTabs.length === 0 && <span className="editor-tabs-empty">No open files</span>}
      </div>

      <button
        type="button"
        className="tab-plus"
        aria-label="Open file"
        title="Open file"
        onClick={onOpenFileDialog}
      >
        <PlusIcon size={11} />
      </button>

      <div className="tabbar-status">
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
