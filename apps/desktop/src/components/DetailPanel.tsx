import { useMemo, type ReactNode } from "react";
import { ORCHESTRATE_PLAN } from "../data/orchestrate";
import type { AppMode, BotTone } from "../types";
import {
  ActivityKindIcon,
  ArrowLeftIcon,
  BotAvatar,
  CheckIcon,
  DetailTabIcon,
  ExternalIcon,
  FileGlyph,
  PlayIcon,
} from "./Icons";
import { RichText } from "./RichText";

interface DetailTabDef {
  id: string;
  label: string;
  badge?: string;
  icon: string;
}

const DETAIL_TABS: Record<AppMode, DetailTabDef[]> = {
  code: [
    { id: "thread", label: "Thread", badge: "1", icon: "thread" },
    { id: "diff", label: "Diff", icon: "code" },
    { id: "files", label: "Files", icon: "folder" },
    { id: "activity", label: "Activity", icon: "activity" },
  ],
  agent: [
    { id: "home", label: "Home", badge: "1", icon: "bot" },
    { id: "connectors", label: "Connectors", icon: "plug" },
    { id: "chats", label: "Chats", icon: "chat" },
    { id: "files", label: "Files", icon: "folder" },
  ],
  orchestrate: [
    { id: "worker", label: "Worker", badge: "1", icon: "bot" },
    { id: "plan", label: "Plan", badge: "1", icon: "nodes" },
    { id: "chats", label: "Chats", icon: "chat" },
    { id: "files", label: "Files", icon: "folder" },
  ],
};

type DotTone = "accent" | "mint" | "blue" | "red" | "muted";

const DOT_COLORS: Record<DotTone, string> = {
  accent: "#f0a43a",
  mint: "#56c994",
  blue: "#78a8f5",
  red: "#ef7777",
  muted: "#838383",
};

function Crumb({ prefix, tone, name }: { prefix: string; tone?: BotTone; name?: string }) {
  return (
    <div className="detail-crumb">
      <ArrowLeftIcon size={12} />
      <span>{prefix}</span>
      {tone && name && (
        <>
          <BotAvatar tone={tone} size={20} />
          <strong>{name}</strong>
        </>
      )}
    </div>
  );
}

function DetailTitle({ children }: { children: ReactNode }) {
  return <h2 className="detail-title">{children}</h2>;
}

function DetailStatus({
  dot,
  status,
  meta,
}: {
  dot: DotTone;
  status: string;
  meta: string;
}) {
  return (
    <div className="detail-status">
      <i style={{ background: DOT_COLORS[dot] }} />
      <span>{status}</span>
      <span className="detail-status-meta">{meta}</span>
    </div>
  );
}

function Pill({
  dot,
  label,
  mono,
}: {
  dot?: DotTone;
  label: string;
  mono?: boolean;
}) {
  return (
    <span className={`detail-pill ${mono ? "is-mono" : ""}`}>
      {dot && <i style={{ background: DOT_COLORS[dot] }} />}
      {label}
    </span>
  );
}

function Chips({ chips }: { chips: Array<{ label: string; dot: DotTone }> }) {
  return (
    <div className="detail-chips">
      {chips.map((chip) => (
        <Pill key={chip.label} dot={chip.dot} label={chip.label} />
      ))}
    </div>
  );
}

function ChatRow({ label, link }: { label: string; link: string }) {
  return (
    <div className="detail-chat-row">
      <strong>{label}</strong>
      <span>{link}</span>
      <ExternalIcon size={11} />
    </div>
  );
}

function DoneMeans({ text }: { text: string }) {
  return (
    <div className="done-means">
      <span>Done means</span>
      <p>{text}</p>
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="detail-section-label">{children}</div>;
}

const DIFF_LINES = [
  { sign: "−", text: "if (!session) return null;", kind: "del" as const },
  { sign: "+", text: "if (!session || session.expired) {", kind: "add" as const },
  { sign: "+", text: "  await revokeSession(session.id);", kind: "add" as const },
  { sign: "+", text: "  return null;", kind: "add" as const },
  { sign: "+", text: "}", kind: "add" as const },
];

function DiffCard({ file, add, del }: { file: string; add: string; del: string }) {
  return (
    <section className="diff-card">
      <div className="diff-card-head">
        <FileGlyph name={file} />
        <span className="diff-file">{file}</span>
        <span className="diff-stats">
          <span className="diff-add">{add}</span>
          <span className="diff-del">{del}</span>
        </span>
      </div>
      <div className="diff-lines">
        {DIFF_LINES.map((line, index) => (
          <div className={`diff-line is-${line.kind}`} key={index}>
            {line.sign}  {line.text}
          </div>
        ))}
      </div>
    </section>
  );
}

interface MessageAction {
  label: string;
  primary?: boolean;
  onClick?: () => void;
}

function MessageCard({
  tone,
  name,
  time,
  text,
  actions,
}: {
  tone: BotTone;
  name: string;
  time: string;
  text: string;
  actions: MessageAction[];
}) {
  return (
    <section className="detail-message-card">
      <div className="message-head">
        <BotAvatar tone={tone} size={20} />
        <strong>{name}</strong>
        <time>{time}</time>
      </div>
      <div className="message-body">
        {text.split("\n\n").map((paragraph, index) => (
          <p key={index}>
            <RichText text={paragraph} />
          </p>
        ))}
      </div>
      {actions.length > 0 && (
        <div className="message-actions">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={`message-action ${action.primary ? "is-primary" : ""}`}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

interface ActivityRow {
  icon: string;
  text: string;
  time: string;
  sub?: string;
}

function ActivityList({ items }: { items: ActivityRow[] }) {
  return (
    <div className="detail-activity-list">
      {items.map((item) => (
        <div className="detail-activity-row" key={`${item.time}-${item.text}`}>
          <span className="detail-activity-icon">
            <ActivityKindIcon kind={item.icon} size={13} />
          </span>
          <div className="detail-activity-copy">
            <div>
              <RichText text={item.text} />
            </div>
            {item.sub && <span className="detail-activity-sub">{item.sub}</span>}
          </div>
          <time>{item.time}</time>
        </div>
      ))}
    </div>
  );
}

function StatChips() {
  return (
    <div className="detail-chips">
      <Pill dot="mint" label="+3 additions" mono />
      <Pill dot="red" label="−1 deletions" mono />
      <Pill label="2 files changed" />
    </div>
  );
}

function FileListCard({
  files,
}: {
  files: Array<{ name: string; path: string; note: string; tone?: DotTone }>;
}) {
  return (
    <section className="file-list-card">
      {files.map((file) => (
        <div className="detail-file-row" key={file.name}>
          <FileGlyph name={file.name} />
          <div>
            <strong>{file.name}</strong>
            <span>{file.path}</span>
          </div>
          <em style={{ color: file.tone ? DOT_COLORS[file.tone] : undefined }}>{file.note}</em>
        </div>
      ))}
    </section>
  );
}

function ListCard({
  rows,
}: {
  rows: Array<{ title: string; meta: string; dot?: DotTone; active?: boolean }>;
}) {
  return (
    <section className="simple-list-card">
      {rows.map((row) => (
        <div className={`simple-list-row ${row.active ? "is-active" : ""}`} key={row.title}>
          {row.dot && <i style={{ background: DOT_COLORS[row.dot] }} />}
          <span>{row.title}</span>
          <time>{row.meta}</time>
        </div>
      ))}
    </section>
  );
}

const CODE_ACTIVITY: ActivityRow[] = [
  { icon: "code", text: "Lumina read **auth.controller.ts**", time: "2m ago" },
  { icon: "check", text: "Lumina edited **session.ts** +6 −2", time: "1m ago" },
  { icon: "check", text: "Tests **12 / 12 passing**", time: "30s ago" },
  { icon: "clock", text: "Waiting for your review", time: "now" },
];

const AGENT_ACTIVITY: ActivityRow[] = [
  { icon: "plus", text: "**Scout** added this item", time: "9:02 AM" },
  { icon: "play", text: "Worker started: **Fix Safari Pay tap**", time: "9:03 AM" },
  {
    icon: "check",
    text: "Worker finished: **WebKit repro test**",
    time: "9:06 AM",
    sub: "Repro fails before the fix, passes after",
  },
  { icon: "git", text: "**Scout** linked **acme/web#1287**", time: "9:08 AM" },
];

const ORCH_ACTIVITY: ActivityRow[] = [
  { icon: "nodes", text: "Lead assigned **W1 · Auth API**", time: "9:01 AM" },
  { icon: "git", text: "W1 started **worktree/auth**", time: "9:02 AM" },
  { icon: "check", text: "W1 edited **session.ts**", time: "9:04 AM" },
  { icon: "refresh", text: "Regression tests running", time: "now" },
];

interface DetailPanelProps {
  mode: AppMode;
  activeTab: number;
  onTabChange: (index: number) => void;
  onApplyChange: () => void;
  onShowDiff: () => void;
  onQuickReply: (text: string) => void;
  onOpenInCode: () => void;
  onToast: (message: string) => void;
}

export function DetailPanel({
  mode,
  activeTab,
  onTabChange,
  onApplyChange,
  onShowDiff,
  onQuickReply,
  onOpenInCode,
  onToast,
}: DetailPanelProps) {
  const tabs = useMemo(() => DETAIL_TABS[mode], [mode]);
  const activeId = tabs[activeTab]?.id ?? tabs[0].id;

  let content: ReactNode = null;

  if (mode === "code") {
    if (activeId === "thread") {
      content = (
        <>
          <Crumb prefix="Home" tone="lumina" name="Lumina" />
          <DetailTitle>Refactor login session flow</DetailTitle>
          <DetailStatus dot="accent" status="Live context" meta="· auth.controller.ts" />
          <Chips
            chips={[
              { label: "auth.controller.ts", dot: "accent" },
              { label: "session.ts", dot: "mint" },
              { label: "12 tests", dot: "blue" },
            ]}
          />
          <div className="detail-separator" />
          <ChatRow label="Chat" link="auth.controller.ts" />
          <DoneMeans text="Expired sessions are rejected and covered by regression tests." />
          <SectionLabel>Changes</SectionLabel>
          <DiffCard file="session.ts" add="+6" del="−2" />
          <MessageCard
            tone="lumina"
            name="Lumina"
            time="1m ago"
            text="I found the session expiry gap in `session.ts`. The guard is ready; tests are next."
            actions={[
              { label: "✓ Apply change", primary: true, onClick: onApplyChange },
              { label: "Compare", onClick: onShowDiff },
              { label: "Open diff", onClick: onShowDiff },
            ]}
          />
          <SectionLabel>Activity</SectionLabel>
          <ActivityList items={CODE_ACTIVITY} />
        </>
      );
    } else if (activeId === "diff") {
      content = (
        <>
          <Crumb prefix="Home" tone="lumina" name="Lumina" />
          <DetailTitle>Thread changes</DetailTitle>
          <DetailStatus dot="accent" status="Live context" meta="· 2 files changed" />
          <Chips
            chips={[
              { label: "session.ts", dot: "mint" },
              { label: "auth.controller.ts", dot: "accent" },
              { label: "1 pending", dot: "blue" },
            ]}
          />
          <div className="detail-separator" />
          <SectionLabel>Proposed change</SectionLabel>
          <DiffCard file="session.ts" add="+6" del="−2" />
          <MessageCard
            tone="lumina"
            name="Lumina"
            time="1m ago"
            text="This guard keeps the existing login contract stable while expiring stale sessions before they reach the cookie-policy path."
            actions={[
              { label: "✓ Apply change", primary: true, onClick: onApplyChange },
              { label: "Back to thread", onClick: () => onTabChange(0) },
            ]}
          />
        </>
      );
    } else if (activeId === "files") {
      content = (
        <>
          <Crumb prefix="Home" tone="lumina" name="Lumina" />
          <DetailTitle>Thread files</DetailTitle>
          <DetailStatus dot="accent" status="3 related files" meta="· Aurora / main" />
          <div className="detail-separator" />
          <FileListCard
            files={[
              { name: "auth.controller.ts", path: "services / auth.controller.ts", note: "Open", tone: "accent" },
              { name: "session.ts", path: "services / session.ts", note: "+6 −2", tone: "mint" },
              { name: "auth.test.ts", path: "tests / auth.test.ts", note: "12 tests", tone: "blue" },
            ]}
          />
        </>
      );
    } else {
      content = (
        <>
          <Crumb prefix="Home" tone="lumina" name="Lumina" />
          <DetailTitle>Thread activity</DetailTitle>
          <DetailStatus dot="mint" status="12 / 12 passing" meta="· 30s ago" />
          <div className="detail-separator" />
          <ActivityList items={CODE_ACTIVITY} />
        </>
      );
    }
  } else if (mode === "agent") {
    if (activeId === "home") {
      content = (
        <>
          <Crumb prefix="Home" tone="scout" name="Scout" />
          <DetailTitle>#41&nbsp; Pay button ignores first tap on Safari</DetailTitle>
          <DetailStatus dot="accent" status="Needs you  ▾" meta="Item 41 · Home Chat · 9:02 AM" />
          <Chips
            chips={[
              { label: "Fix Safari Pay tap", dot: "accent" },
              { label: "WebKit repro test", dot: "mint" },
              { label: "acme/web#1287", dot: "mint" },
            ]}
          />
          <div className="detail-separator" />
          <ChatRow label="Chat" link="Home Chat" />
          <DoneMeans text="The first tap on Pay works in Safari, and the fix is live." />
          <SectionLabel>Activity</SectionLabel>
          <ActivityList items={AGENT_ACTIVITY} />
          <MessageCard
            tone="scout"
            name="Scout"
            time="9:09 AM"
            text={"The fix is ready in `acme/web#1287`.\n\n**Ship it to everyone, or behind the `safari_pay_click` flag first?**"}
            actions={[
              {
                label: "Behind a flag  Recommended",
                onClick: () => onQuickReply("Ship behind the safari_pay_click flag first."),
              },
              { label: "To everyone", onClick: () => onQuickReply("Ship the Safari Pay fix to everyone.") },
            ]}
          />
        </>
      );
    } else if (activeId === "connectors") {
      content = (
        <>
          <Crumb prefix="Home" tone="scout" name="Scout" />
          <DetailTitle>Connectors</DetailTitle>
          <DetailStatus dot="mint" status="3 connected" meta="· Aurora workspace" />
          <div className="detail-separator" />
          <ListCard
            rows={[
              { title: "Linear · Triage new bugs", meta: "Connected", dot: "mint" },
              { title: "GitHub · acme/web", meta: "Connected", dot: "mint" },
              { title: "Slack · #eng", meta: "Connected", dot: "mint" },
            ]}
          />
        </>
      );
    } else if (activeId === "chats") {
      content = (
        <>
          <Crumb prefix="Home" tone="scout" name="Scout" />
          <DetailTitle>Agent chats</DetailTitle>
          <DetailStatus dot="accent" status="1 needs you" meta="· 4 threads" />
          <div className="detail-separator" />
          <ListCard
            rows={[
              { title: "Home Chat", meta: "2m", dot: "accent", active: true },
              { title: "#eng · checkout on Safari?", meta: "18m", dot: "muted" },
              { title: "safari-pay-click", meta: "6m", dot: "mint" },
              { title: "webkit-repro-test", meta: "2m 41s", dot: "mint" },
            ]}
          />
        </>
      );
    } else {
      content = (
        <>
          <Crumb prefix="Home" tone="scout" name="Scout" />
          <DetailTitle>Session files</DetailTitle>
          <DetailStatus dot="accent" status="3 linked files" meta="· acme/web" />
          <div className="detail-separator" />
          <FileListCard
            files={[
              { name: "auth.controller.ts", path: "services / auth.controller.ts", note: "Read", tone: "blue" },
              { name: "session.ts", path: "services / session.ts", note: "+6 −2", tone: "mint" },
              { name: "auth.test.ts", path: "tests / auth.test.ts", note: "38 tests", tone: "accent" },
            ]}
          />
        </>
      );
    }
  } else {
    if (activeId === "worker") {
      content = (
        <>
          <Crumb prefix="Fleet" tone="lead" name="W1 · Auth API" />
          <DetailTitle>Fix expired session handling</DetailTitle>
          <DetailStatus dot="mint" status="Running" meta="· worktree/auth · started 6m ago" />
          <Chips
            chips={[
              { label: "worktree/auth", dot: "accent" },
              { label: "2 files", dot: "mint" },
              { label: "1 test passing", dot: "blue" },
            ]}
          />
          <div className="detail-separator" />
          <ChatRow label="Chat" link="Home Chat" />
          <DoneMeans text="Expired sessions are rejected and the login API contract stays stable." />
          <StatChips />
          <DiffCard file="session.ts" add="+6" del="−2" />
          <MessageCard
            tone="lead"
            name="W1 · Auth API"
            time="1m ago"
            text="I patched `session.ts` with an expiry guard and kept the login API contract stable. Regression tests are running now."
            actions={[
              { label: "Open in Code", primary: true, onClick: onOpenInCode },
              { label: "Pause", onClick: () => onToast("Worker paused; press Resume to continue") },
              { label: "Take over", onClick: () => onToast("You are now reviewing worktree/auth directly") },
            ]}
          />
          <SectionLabel>Activity</SectionLabel>
          <ActivityList items={ORCH_ACTIVITY} />
        </>
      );
    } else if (activeId === "plan") {
      content = (
        <>
          <Crumb prefix="Fleet" tone="lead" name="Lumina Lead" />
          <DetailTitle>Fleet plan</DetailTitle>
          <DetailStatus dot="accent" status="2 / 4 steps" meta="· 2 active · 1 needs you" />
          <div className="detail-separator" />
          <section className="plan-card detail-plan-card">
            {ORCHESTRATE_PLAN.map((step) => (
              <div key={step.name} className={`plan-row ${step.status === "active" ? "is-active" : ""}`}>
                <span className={`plan-status-icon plan-status-${step.status}`}>
                  {step.status === "done" ? <CheckIcon size={11} /> : <i />}
                </span>
                <span className="plan-name">{step.name}</span>
                <span className="plan-owner">{step.owner}</span>
                <span className="plan-step-meta">{step.meta}</span>
              </div>
            ))}
          </section>
          <MessageCard
            tone="lead"
            name="Lumina Lead"
            time="2m ago"
            text="W1 is patching `session.ts`, W2 is queued on the regression suite, and W3 is waiting for your call on the API contract."
            actions={[{ label: "Open in Code", primary: true, onClick: onOpenInCode }]}
          />
        </>
      );
    } else if (activeId === "chats") {
      content = (
        <>
          <Crumb prefix="Fleet" tone="lead" name="Lumina Lead" />
          <DetailTitle>Fleet chats</DetailTitle>
          <DetailStatus dot="accent" status="1 needs you" meta="· 3 worktrees" />
          <div className="detail-separator" />
          <ListCard
            rows={[
              { title: "W1 · Auth API", meta: "1m", dot: "mint", active: true },
              { title: "W2 · Tests", meta: "queued", dot: "muted" },
              { title: "W3 · Review", meta: "needs you", dot: "accent" },
            ]}
          />
        </>
      );
    } else {
      content = (
        <>
          <Crumb prefix="Fleet" tone="lead" name="Lumina Lead" />
          <DetailTitle>Linked files</DetailTitle>
          <DetailStatus dot="mint" status="3 files" meta="· 3 worktrees" />
          <div className="detail-separator" />
          <FileListCard
            files={[
              { name: "session.ts", path: "worktree/auth · W1", note: "+6 −2", tone: "mint" },
              { name: "auth.controller.ts", path: "worktree/auth · W1", note: "+4 −1", tone: "mint" },
              { name: "auth.test.ts", path: "worktree/tests · W2", note: "+18 −0", tone: "blue" },
            ]}
          />
        </>
      );
    }
  }

  return (
    <section className="detail-panel" aria-label="Detail panel">
      <div className="detail-tabs" role="tablist" aria-label="Detail tabs">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={index === activeTab}
            className={`detail-tab ${index === activeTab ? "is-active" : ""}`}
            onClick={() => onTabChange(index)}
          >
            <DetailTabIcon kind={tab.icon} size={13} />
            <span>{tab.label}</span>
            {tab.badge && <em>{tab.badge}</em>}
          </button>
        ))}
      </div>
      <div className="detail-main">
        <div className="detail-content">{content}</div>
      </div>
    </section>
  );
}
