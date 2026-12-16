import type { PointerEvent } from "react";
import type { ResizeKind } from "../hooks/useResizableLayout";

export function ResizeHandle({
  kind,
  direction,
  onStart,
  title,
}: {
  kind: ResizeKind;
  direction: "horizontal" | "vertical";
  onStart: (kind: ResizeKind, event: PointerEvent) => void;
  title?: string;
}) {
  return (
    <div
      className={`resize-handle resize-handle-${kind} resize-${direction}`}
      onPointerDown={(event) => onStart(kind, event)}
      title={title}
      role="separator"
      aria-orientation={direction === "horizontal" ? "vertical" : "horizontal"}
      aria-label={title ?? `Resize ${kind}`}
    >
      <span className="resize-line" />
    </div>
  );
}
