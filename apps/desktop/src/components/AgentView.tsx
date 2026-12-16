import { AGENT_BOTS, AGENT_STREAM } from "../data/agent";
import { ActivityKindIcon, BotAvatar, ClockIcon } from "./Icons";
import { RichText } from "./RichText";

export function AgentView() {
  const scout = AGENT_BOTS[0];
  return (
    <div className="view-scroll agent-view" aria-label="Agent activity">
      <div className="agent-stream">
        {AGENT_STREAM.map((item, index) => {
          if (item.type === "meta") {
            return (
              <div className="stream-meta" key={index}>
                <ClockIcon size={11} />
                <span>{item.text}</span>
              </div>
            );
          }
          if (item.type === "paragraph") {
            return (
              <p className="stream-paragraph" key={index}>
                <RichText text={item.text} />
              </p>
            );
          }
          if (item.type === "worked") {
            return (
              <div className="worked-row" key={index}>
                <BotAvatar tone={scout.tone} size={18} />
                <span>{item.text}</span>
                <span className="worked-chevron">›</span>
              </div>
            );
          }
          return (
            <div className="activity-line" key={index}>
              <span className="activity-line-icon">
                <ActivityKindIcon kind={item.icon} size={14} />
              </span>
              <div className="activity-line-parts">
                {item.parts.map((part, partIndex) => {
                  if (part.kind === "pill" || part.kind === "pill-accent" || part.kind === "pill-mono") {
                    return (
                      <span
                        key={partIndex}
                        className={`stream-pill ${part.kind === "pill-accent" ? "is-accent" : ""} ${part.kind === "pill-mono" ? "is-mono" : ""}`}
                      >
                        {part.kind === "pill-accent" && <i className="stream-pill-dot" />}
                        {part.text}
                      </span>
                    );
                  }
                  return (
                    <span className="activity-line-text" key={partIndex}>
                      {part.text}
                    </span>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
