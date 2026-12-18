import { useRef, useState, type ReactNode } from "react";
import type { OrchestrateTopic } from "../core/types";
import {
  AGENT_PROVIDER_DEFINITIONS,
  agentProviderLabel,
  normalizeAgentProvider,
} from "../agentProviders";
import { tr, trf, useUiLocale } from "../i18n";
import { ContextMenu } from "./ContextMenu";
import { FloatingPopover } from "./FloatingPopover";
import {
  ChatIcon,
  CloseIcon,
  CopyIcon,
  PlusIcon,
  ProviderIcon,
} from "./Icons";

interface OrcaSessionTabsProps {
  sessions: OrchestrateTopic[];
  selectedSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onCloseSession: (sessionId: string) => void;
  onCloseSessions: (sessionIds: string[]) => void;
  onNewSession: (provider: string) => void | Promise<void>;
  toolsMenu?: ReactNode;
  topbarEnd?: ReactNode;
}

export function OrcaSessionTabs({
  sessions,
  selectedSessionId,
  onSelectSession,
  onCloseSession,
  onCloseSessions,
  onNewSession,
  toolsMenu,
  topbarEnd,
}: OrcaSessionTabsProps) {
  const locale = useUiLocale();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    session: OrchestrateTopic;
  } | null>(null);
  const anchorRef = useRef<HTMLElement | null>(null);

  const copyTitle = async (title: string) => {
    try {
      await navigator.clipboard.writeText(title);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = title;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
  };

  const launchAgent = async (provider: string) => {
    if (creating) return;
    setCreating(provider);
    try {
      await onNewSession(provider);
      setOpen(false);
    } finally {
      setCreating(null);
    }
  };

  return (
    <>
      <header className="orca-session-topbar">
      <div
        className="orca-session-tab-strip"
        role="tablist"
        aria-label={tr(locale, "Agent sessions")}
      >
        {sessions.map((session) => {
          const active = session.id === selectedSessionId;
          const sessionProvider = normalizeAgentProvider(session.provider);
          const providerLabel = agentProviderLabel(sessionProvider);
          return (
            <div
              key={session.id}
              className={`orca-session-tab ${active ? "is-active" : ""}`}
              data-orca-session-tab={session.id}
              data-orca-session-provider={sessionProvider}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setMenu({ x: event.clientX, y: event.clientY, session });
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="orca-session-tab-main"
                onClick={() => onSelectSession(session.id)}
                title={session.title}
              >
                <ChatIcon size={12} />
                <span className="orca-session-tab-title">{session.title}</span>
              </button>
              <span
                className="orca-session-tab-agent"
                data-orca-session-agent={sessionProvider}
                title={providerLabel}
                aria-label={providerLabel}
              >
                <ProviderIcon provider={sessionProvider} label={providerLabel} size={10} plain />
              </span>
              <button
                type="button"
                className="orca-session-tab-close"
                aria-label={tr(locale, "Close chat")}
                title={tr(locale, "Close chat")}
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseSession(session.id);
                }}
              >
                <CloseIcon size={9} />
              </button>
            </div>
          );
        })}
        {sessions.length === 0 ? (
          <span className="orca-session-tab-empty">{tr(locale, "No chats yet")}</span>
        ) : null}
        <button
          ref={(node) => {
            anchorRef.current = node;
          }}
          type="button"
          className="orca-session-tab-add"
          data-orca-new-session="true"
          aria-label={tr(locale, "New chat")}
          title={tr(locale, "New chat")}
          onClick={() => setOpen((value) => !value)}
        >
          <PlusIcon size={13} />
        </button>
      </div>

      <div className="orca-session-topbar-right">
        {toolsMenu}
        {topbarEnd}
      </div>

      <FloatingPopover
        open={open}
        anchorRef={anchorRef}
        onDismiss={() => setOpen(false)}
        placement="bottom-start"
        className="orch-menu orca-new-chat-menu"
        role="menu"
        ariaLabel={tr(locale, "New chat")}
      >
        <div className="orca-new-chat-menu-head">
          <strong>{tr(locale, "New chat")}</strong>
          <span>{tr(locale, "Choose an agent for this worktree")}</span>
        </div>
        {AGENT_PROVIDER_DEFINITIONS.map((definition) => (
          <button
            key={definition.id}
            type="button"
            role="menuitem"
            data-orca-launch-agent={definition.id}
            disabled={creating !== null}
            onClick={() => void launchAgent(definition.id)}
          >
            <span>
              <strong>{definition.label}</strong>
              <em>
                {creating === definition.id
                  ? tr(locale, "Starting…")
                  : tr(locale, "New agent chat in this worktree")}
              </em>
            </span>
            <ProviderIcon
              provider={definition.id}
              label={definition.label}
              size={13}
            />
          </button>
        ))}


      </FloatingPopover>
      </header>

      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          className="orca-context-menu"
          ariaLabel={tr(locale, "Chat actions")}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const sessionId = menu.session.id;
              setMenu(null);
              onSelectSession(sessionId);
            }}
          >
            <span className="context-menu-icon"><ChatIcon size={13} /></span>
            <span>{tr(locale, "Open chat")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-orca-session-menu-new-same-agent="true"
            onClick={() => {
              const provider = menu.session.provider;
              setMenu(null);
              void onNewSession(provider);
            }}
          >
            <span className="context-menu-icon"><PlusIcon size={13} /></span>
            <span>
              {trf(locale, "New {agent} chat", {
                agent: agentProviderLabel(normalizeAgentProvider(menu.session.provider)),
              })}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const title = menu.session.title;
              setMenu(null);
              void copyTitle(title);
            }}
          >
            <span className="context-menu-icon"><CopyIcon size={13} /></span>
            <span>{tr(locale, "Copy chat title")}</span>
          </button>
          <span className="codex-context-separator" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const sessionId = menu.session.id;
              setMenu(null);
              onCloseSession(sessionId);
            }}
          >
            <span className="context-menu-icon"><CloseIcon size={13} /></span>
            <span>{tr(locale, "Close chat")}</span>
          </button>
          {sessions.length > 1 ? (
            <button
              type="button"
              role="menuitem"
              data-orca-session-menu-close-others="true"
              onClick={() => {
                const sessionId = menu.session.id;
                setMenu(null);
                onCloseSessions(
                  sessions.filter((session) => session.id !== sessionId).map((session) => session.id),
                );
              }}
            >
              <span className="context-menu-icon"><CloseIcon size={13} /></span>
              <span>{tr(locale, "Close other chats")}</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            data-orca-session-menu-close-all="true"
            onClick={() => {
              setMenu(null);
              onCloseSessions(sessions.map((session) => session.id));
            }}
          >
            <span className="context-menu-icon"><CloseIcon size={13} /></span>
            <span>{tr(locale, "Close all chats")}</span>
          </button>
        </ContextMenu>
      ) : null}
    </>
  );
}
