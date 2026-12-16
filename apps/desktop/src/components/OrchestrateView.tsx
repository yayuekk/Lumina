import { useState } from "react";
import {
  ORCHESTRATE_PLAN,
  ORCHESTRATE_RECENT_CHANGES,
  ORCHESTRATE_WORKERS,
} from "../data/orchestrate";
import {
  BotAvatar,
  ChatIcon,
  CheckIcon,
  ClockIcon,
  FileGlyph,
  MoreIcon,
  NodesIcon,
  PlusIcon,
} from "./Icons";
import { RichText } from "./RichText";

export function OrchestrateView({ onToast }: { onToast: (message: string) => void }) {
  const [paused, setPaused] = useState(false);

  return (
    <div className="view-scroll orchestrate-view" aria-label="Orchestration workspace">
      <div className="orchestrate-body">
        <div className="orch-header">
          <div>
            <div className="orch-title">Fix expired session handling</div>
            <div className="orch-meta">
              <i className={`orch-meta-dot ${paused ? "is-paused" : ""}`} />
              <span>
                {paused ? "Lead paused" : "Lead running"} · 2 active · 1 needs you
              </span>
            </div>
          </div>
          <div className="orch-header-actions">
            <button type="button" className="small-button" onClick={() => setPaused((value) => !value)}>
              {paused ? "Resume all" : "Pause all"}
            </button>
            <button
              type="button"
              className="square-icon-button"
              aria-label="More orchestration actions"
              onClick={() => onToast("Orchestration actions: Pause all, Review plan, Open worker")}
            >
              <MoreIcon size={12} />
            </button>
          </div>
        </div>

        <div className="orch-lead-row">
          <BotAvatar tone="lead" size={27} />
          <p className="orch-lead-text">
            <RichText text="**Lumina Lead**  I split the work across 3 worktrees. W1 is patching `session.ts`, W2 is waiting on the diff, and W3 needs your call on the API contract." />
          </p>
        </div>

        <section className="plan-card">
          <div className="plan-head">
            <span className="plan-title">Plan</span>
            <span className="plan-count">2 / 4 steps</span>
          </div>
          <div className="plan-rows">
            {ORCHESTRATE_PLAN.map((step) => (
              <div
                key={step.name}
                className={`plan-row ${step.status === "active" ? "is-active" : ""}`}
              >
                <span className={`plan-status-icon plan-status-${step.status}`}>
                  {step.status === "done" ? <CheckIcon size={11} /> : <i />}
                </span>
                <span className="plan-name">{step.name}</span>
                <span className="plan-owner">{step.owner}</span>
                <span className="plan-step-meta">{step.meta}</span>
              </div>
            ))}
          </div>
        </section>

        <div className="worker-grid">
          {ORCHESTRATE_WORKERS.map((worker) => (
            <article
              key={worker.id}
              className={`worker-card ${worker.active ? "is-active" : ""} ${worker.needs ? "needs-you" : ""}`}
            >
              <div className="worker-card-top">
                <span className={`worker-id worker-id-${worker.tone}`}>{worker.id}</span>
                <span className="worker-name">{worker.name}</span>
                <span className={`worker-status worker-status-${worker.tone}`}>{worker.status}</span>
              </div>
              <div className="worker-card-sub">
                <span>{worker.branch}</span>
                <span>{worker.note}</span>
              </div>
              <div className="worker-progress">
                <i style={{ width: `${worker.progress}%` }} />
              </div>
            </article>
          ))}
        </div>

        <div className="orch-section-head">
          <span>Activity</span>
          <span className="orch-section-meta">3 worktrees · main</span>
        </div>
        <div className="orch-activity">
          <div className="activity-line">
            <span className="activity-line-icon"><NodesIcon size={14} /></span>
            <div className="activity-line-parts">
              <span className="activity-line-text">Lead assigned W1 · Auth API to</span>
              <span className="stream-pill is-mono">session.ts</span>
            </div>
          </div>
          <div className="activity-line">
            <span className="activity-line-icon"><PlusIcon size={13} /></span>
            <div className="activity-line-parts">
              <span className="activity-line-text">W1 started worktree</span>
              <span className="stream-pill is-mono">worktree/auth</span>
            </div>
          </div>
          <div className="activity-line">
            <span className="activity-line-icon"><FileGlyph name="session.ts" /></span>
            <div className="activity-line-parts">
              <span className="activity-line-text">W1 edited</span>
              <span className="stream-pill">session.ts</span>
              <span className="stream-pill is-mono">+6 −2</span>
            </div>
          </div>
          <div className="activity-line">
            <span className="activity-line-icon"><ChatIcon size={14} /></span>
            <div className="activity-line-parts">
              <span className="activity-line-text">W3 needs you:</span>
              <span className="stream-pill is-accent">
                <i className="stream-pill-dot" />
                Keep refresh-token drift behind the contract?
              </span>
            </div>
          </div>
          <div className="activity-line">
            <span className="activity-line-icon"><ClockIcon size={14} /></span>
            <div className="activity-line-parts">
              <span className="activity-line-text">W2 queued Add regression tests until W1 finishes</span>
            </div>
          </div>
        </div>

        <div className="orch-section-head">
          <span>Recent changes</span>
          <span className="orch-section-meta">3 files</span>
        </div>
        <section className="recent-changes-card">
          {ORCHESTRATE_RECENT_CHANGES.map((change) => (
            <div className="change-row" key={change.file}>
              <FileGlyph name={change.file} />
              <span className="change-file">{change.file}</span>
              <em className="change-owner">{change.owner}</em>
              <span className="change-add">{change.add}</span>
              <span className="change-del">{change.del}</span>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}


