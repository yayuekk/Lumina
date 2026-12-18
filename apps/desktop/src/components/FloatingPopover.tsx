import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

export type FloatingPlacement = "top-start" | "top-end" | "bottom-start" | "bottom-end";

interface FloatingPopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onDismiss: () => void;
  placement?: FloatingPlacement;
  offset?: number;
  className?: string;
  role?: "dialog" | "menu";
  ariaLabel?: string;
  children: ReactNode;
}

const VIEWPORT_MARGIN = 8;

function flipPlacement(placement: FloatingPlacement): FloatingPlacement {
  if (placement === "top-start") return "bottom-start";
  if (placement === "top-end") return "bottom-end";
  if (placement === "bottom-start") return "top-start";
  return "top-end";
}

/**
 * Renders floating menus at the document root so they are never clipped by a
 * panel's `contain`/`overflow` context or covered by the Terminal or editor.
 * Position is clamped inside the viewport and flips when there is not enough
 * space on the preferred side.
 */
export function FloatingPopover({
  open,
  anchorRef,
  onDismiss,
  placement = "top-end",
  offset = 6,
  className = "",
  role = "dialog",
  ariaLabel,
  children,
}: FloatingPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const [position, setPosition] = useState({ left: 0, top: 0, ready: false });

  const reposition = useCallback(() => {
    if (typeof window === "undefined") return;
    const anchor = anchorRef.current;
    const popover = popoverRef.current;
    if (!anchor || !popover) return;
    const anchorRect = anchor.getBoundingClientRect();
    const menuRect = popover.getBoundingClientRect();
    let actual = placement;
    if (
      actual.startsWith("top") &&
      anchorRect.top - menuRect.height - offset < VIEWPORT_MARGIN
    ) {
      actual = flipPlacement(actual);
    } else if (
      actual.startsWith("bottom") &&
      anchorRect.bottom + menuRect.height + offset > window.innerHeight - VIEWPORT_MARGIN
    ) {
      actual = flipPlacement(actual);
    }
    let left = actual.endsWith("end") ? anchorRect.right - menuRect.width : anchorRect.left;
    let top = actual.startsWith("top")
      ? anchorRect.top - menuRect.height - offset
      : anchorRect.bottom + offset;
    left = Math.min(
      Math.max(VIEWPORT_MARGIN, left),
      Math.max(VIEWPORT_MARGIN, window.innerWidth - menuRect.width - VIEWPORT_MARGIN),
    );
    top = Math.min(
      Math.max(VIEWPORT_MARGIN, top),
      Math.max(VIEWPORT_MARGIN, window.innerHeight - menuRect.height - VIEWPORT_MARGIN),
    );
    setPosition((previous) => {
      if (
        previous.ready &&
        Math.abs(previous.left - left) < 0.5 &&
        Math.abs(previous.top - top) < 0.5
      ) {
        return previous;
      }
      return { left, top, ready: true };
    });
  }, [anchorRef, offset, placement]);

  useLayoutEffect(() => {
    if (!open) {
      setPosition({ left: 0, top: 0, ready: false });
      return;
    }
    reposition();
    const frame = requestAnimationFrame(reposition);
    const anchor = anchorRef.current;
    const popover = popoverRef.current;
    const observer =
      typeof ResizeObserver !== "undefined" && (anchor || popover)
        ? new ResizeObserver(reposition)
        : null;
    if (observer) {
      if (anchor) observer.observe(anchor);
      if (popover) observer.observe(popover);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [anchorRef, open, reposition]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      dismissRef.current();
    };
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      dismissRef.current();
    };
    const repositionOnViewport = (event: Event) => {
      if (event.type === "scroll" && popoverRef.current?.contains(event.target as Node)) return;
      reposition();
    };
    const closeOnBlur = () => dismissRef.current();
    window.addEventListener("pointerdown", closeOnOutside, true);
    window.addEventListener("click", closeOnOutside, true);
    window.addEventListener("keydown", closeOnKey, true);
    window.addEventListener("resize", repositionOnViewport);
    window.addEventListener("scroll", repositionOnViewport, true);
    window.addEventListener("blur", closeOnBlur);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutside, true);
      window.removeEventListener("click", closeOnOutside, true);
      window.removeEventListener("keydown", closeOnKey, true);
      window.removeEventListener("resize", repositionOnViewport);
      window.removeEventListener("scroll", repositionOnViewport, true);
      window.removeEventListener("blur", closeOnBlur);
    };
  }, [anchorRef, open, reposition]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={popoverRef}
      className={`floating-popover ${className}`.trim()}
      style={{
        position: "fixed",
        left: position.left,
        top: position.top,
        visibility: position.ready ? "visible" : "hidden",
      }}
      role={role}
      aria-label={ariaLabel}
      data-floating-layer="popover"
    >
      {children}
    </div>,
    document.body,
  );
}
