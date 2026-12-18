import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppMode } from "../types";
import { tr, useUiLocale } from "../i18n";
import { FloatingPopover } from "./FloatingPopover";
import { startWindowDrag, toggleMaximizeFromTitlebar } from "../windowDrag";
import {
  BotIcon,
  CloseAllIcon,
  CloseIcon,
  FileGlyph,
  FilePlusIcon,
  FolderOpenIcon,
  GearIcon,
  MoreIcon,
  NodesIcon,
  ProviderIcon,
  OpenFileIcon,
  SaveAllIcon,
  SaveIcon,
  SearchIcon,
  TerminalIcon,
} from "./Icons";

export interface WorkspaceTabItem {
  id: string;
  name: string;
  dirty: boolean;
  path: string | null;
}

interface TabBarProps {
  mode: AppMode;
  provider?: string;
  providerLabel?: string;
  openTabs: WorkspaceTabItem[];
  activeTabId: string | null;
  onActivateTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewFile: () => void;
  onOpenFileDialog: () => void;
  onOpenFolderDialog: () => void;
  onToggleConsole: () => void;
  onSave: () => void;
  onSaveAll: () => void;
  onCloseAll: () => void;
  onFind: () => void;
  onOpenSettings: () => void;
}

function ToolButton({
  label,
  onClick,
  children,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  const locale = useUiLocale();
  const translatedLabel = tr(locale, label);
  return (
    <button
      type="button"
      className="tabbar-tool"
      aria-label={translatedLabel}
      title={translatedLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function TabBar({
  mode,
  provider = "codex",
  providerLabel = "Codex",
  openTabs,
  activeTabId,
  onActivateTab,
  onCloseTab,
  onNewFile,
  onOpenFileDialog,
  onOpenFolderDialog,
  onToggleConsole,
  onSave,
  onSaveAll,
  onCloseAll,
  onFind,
  onOpenSettings,
}: TabBarProps) {
  const locale = useUiLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [mode]);

  const runMenuAction = (action: () => void) => {
    setMenuOpen(false);
    action();
  };

  if (mode !== "code") {
    return (
      <header
        className="tabbar workspace-tabbar is-mode"
        aria-label="Workspace tab"
        onMouseDown={startWindowDrag}
        onDoubleClick={toggleMaximizeFromTitlebar}
      >
        <div className="workspace-mode-tabs" role="tablist" aria-label="Workspace mode">
          <div className="workspace-mode-tab" role="tab" aria-selected="true">
            {mode === "agent" ? <ProviderIcon provider={provider} label={providerLabel} size={18} /> : <NodesIcon size={14} />}
            <span>{mode === "agent" ? "Agent" : "Orchestrate"}</span>
          </div>
        </div>
        <div className="workspace-tabs-spacer" />
      </header>
    );
  }

  return (
    <header
      className="tabbar workspace-tabbar is-code"
      aria-label="Open files"
      onMouseDown={startWindowDrag}
      onDoubleClick={toggleMaximizeFromTitlebar}
    >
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
        {openTabs.length === 0 && <span className="editor-tabs-empty">{tr(locale, "No open files")}</span>}
      </div>

      <div className="tabbar-toolbar" role="toolbar" aria-label="Code workspace actions">
        <ToolButton label="New file (Ctrl+N)" onClick={onNewFile}>
          <FilePlusIcon size={14} />
        </ToolButton>
        <ToolButton label="Open file (Ctrl+O)" onClick={onOpenFileDialog}>
          <OpenFileIcon size={14} />
        </ToolButton>
        <ToolButton label="Open folder (Ctrl+Shift+O)" onClick={onOpenFolderDialog}>
          <FolderOpenIcon size={14} />
        </ToolButton>
        <span className="tabbar-tool-separator" />
        <ToolButton label="Save (Ctrl+S)" onClick={onSave} disabled={openTabs.length === 0}>
          <SaveIcon size={14} />
        </ToolButton>
        <ToolButton label="Save all (Ctrl+Alt+S)" onClick={onSaveAll} disabled={openTabs.length === 0}>
          <SaveAllIcon size={14} />
        </ToolButton>
        <span className="tabbar-tool-separator" />
        <ToolButton label="Find in file (Ctrl+F)" onClick={onFind}>
          <SearchIcon size={14} />
        </ToolButton>
        <ToolButton label="Toggle console (Ctrl+J)" onClick={onToggleConsole}>
          <TerminalIcon size={14} />
        </ToolButton>
      </div>

      <div className="tabbar-status">
        <div className="tabbar-menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="tabbar-more"
            aria-label="Workspace actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <MoreIcon size={13} />
          </button>
          <FloatingPopover
            open={menuOpen}
            anchorRef={menuRef}
            onDismiss={() => setMenuOpen(false)}
            placement="bottom-end"
            offset={6}
            className="tabbar-menu"
            role="menu"
            ariaLabel="Workspace actions"
          >
              <button type="button" role="menuitem" onClick={() => runMenuAction(onNewFile)}>
                <span>{tr(locale, "New file")}</span><kbd>Ctrl N</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => runMenuAction(onOpenFileDialog)}>
                <span>{tr(locale, "Open file")}…</span><kbd>Ctrl O</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => runMenuAction(onOpenFolderDialog)}>
                <span>{tr(locale, "Open folder")}…</span><kbd>Ctrl ⇧ O</kbd>
              </button>
              <span className="menu-separator" />
              <button type="button" role="menuitem" onClick={() => runMenuAction(onSave)}>
                <span>{tr(locale, "Save")}</span><kbd>Ctrl S</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => runMenuAction(onSaveAll)}>
                <span>{tr(locale, "Save all")}</span><kbd>Ctrl Alt S</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => runMenuAction(onCloseAll)}>
                <span>{tr(locale, "Close all")}</span><kbd>Ctrl K W</kbd>
              </button>
              <span className="menu-separator" />
              <button type="button" role="menuitem" onClick={() => runMenuAction(onFind)}>
                <span>{tr(locale, "Find in file")}</span><kbd>Ctrl F</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => runMenuAction(onToggleConsole)}>
                <span>{tr(locale, "Toggle console")}</span><kbd>Ctrl J</kbd>
              </button>
              <span className="menu-separator" />
              <button type="button" role="menuitem" onClick={() => runMenuAction(onOpenSettings)}>
                <span>{tr(locale, "Settings")}</span><kbd>Ctrl ,</kbd>
              </button>
          </FloatingPopover>
        </div>
        <ToolButton label="Workspace settings (Ctrl+,)" onClick={onOpenSettings}>
          <GearIcon size={14} />
        </ToolButton>
      </div>
    </header>
  );
}
