import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayoutSettings } from "../core/types";

export type ResizeKind = "left" | "right" | "projects" | "composer" | "reply" | "console";

export interface EffectiveLayout extends LayoutSettings {}

export const DEFAULT_LAYOUT: LayoutSettings = {
  leftWidth: 340,
  rightWidth: 510,
  projectsHeight: 40,
  composerHeight: 96,
  replyHeight: 88,
  consoleHeight: 190,
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export function computeEffectiveLayout(
  viewport: { width: number; height: number },
  layout: LayoutSettings,
): EffectiveLayout {
  const w = Math.max(viewport.width, 800);
  const h = Math.max(viewport.height, 600);
  const minLeft = clamp(w * 0.18, 180, 240);
  const minCenter = clamp(w * 0.28, 280, 380);
  const minRight = clamp(w * 0.25, 240, 340);
  const maxLeft = Math.max(minLeft, Math.min(480, w - minCenter - minRight));
  const leftWidth = clamp(layout.leftWidth, Math.min(minLeft, maxLeft), maxLeft);
  const maxRight = Math.max(minRight, Math.min(720, w - leftWidth - minCenter));
  const rightWidth = clamp(layout.rightWidth, Math.min(minRight, maxRight), maxRight);

  const projectsMax = Math.max(40, Math.min(280, h - 278 - 48 - 150));
  const projectsHeight = clamp(layout.projectsHeight, 40, projectsMax);

  const composerMax = Math.max(76, Math.min(300, h - 44 - 24 - 160));
  const composerHeight = clamp(layout.composerHeight, Math.min(76, composerMax), composerMax);

  const replyMax = Math.max(76, Math.min(240, h - 44 - 260));
  const replyHeight = clamp(layout.replyHeight, Math.min(76, replyMax), replyMax);

  const consoleMax = Math.max(
    80,
    Math.min(420, h - 44 - composerHeight - 24 - 38 - 26 - 96),
  );
  const consoleHeight = clamp(layout.consoleHeight, 80, consoleMax);

  return {
    leftWidth,
    rightWidth,
    projectsHeight,
    composerHeight,
    replyHeight,
    consoleHeight,
  };
}

function setCssVar(shell: HTMLElement, kind: ResizeKind, value: number) {
  const name: Record<ResizeKind, string> = {
    left: "--left-width",
    right: "--right-width",
    projects: "--projects-height",
    composer: "--composer-height",
    reply: "--reply-height",
    console: "--console-height",
  };
  shell.style.setProperty(name[kind], `${value}px`);
}

export function useResizableLayout(
  layout: LayoutSettings,
  onCommit: (next: LayoutSettings) => void,
) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window === "undefined" ? 1600 : window.innerWidth,
    height: typeof window === "undefined" ? 960 : window.innerHeight,
  }));
  const effective = useMemo(() => computeEffectiveLayout(viewport, layout), [viewport, layout]);
  const effectiveRef = useRef(effective);
  effectiveRef.current = effective;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setViewport({ width: window.innerWidth, height: window.innerHeight });
      });
    };
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
    };
  }, []);

  const startResize = useCallback((kind: ResizeKind, event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const shell = shellRef.current;
    if (!shell) return;

    const start = { ...effectiveRef.current };
    const rawStart = { ...layoutRef.current };
    const startX = event.clientX;
    const startY = event.clientY;
    let latest = { ...rawStart };
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    shell.dataset.resizing = kind;
    document.body.classList.add("lumina-resizing");

    const minLeft = clamp(vw * 0.18, 180, 240);
    const minCenter = clamp(vw * 0.28, 280, 380);
    const minRight = clamp(vw * 0.25, 240, 340);
    const maxLeft = Math.max(minLeft, Math.min(480, vw - minCenter - minRight));

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let nextValue: number | null = null;
      if (kind === "left") {
        nextValue = clamp(start.leftWidth + dx, Math.min(minLeft, maxLeft), maxLeft);
        latest = { ...latest, leftWidth: nextValue };
      } else if (kind === "right") {
        const currentLeft = latest.leftWidth ?? start.leftWidth;
        const maxRight = Math.max(minRight, Math.min(720, vw - currentLeft - minCenter));
        nextValue = clamp(start.rightWidth - dx, Math.min(minRight, maxRight), maxRight);
        latest = { ...latest, rightWidth: nextValue };
      } else if (kind === "projects") {
        const max = Math.max(40, Math.min(280, vh - 278 - 48 - 150));
        nextValue = clamp(start.projectsHeight - dy, 40, max);
        latest = { ...latest, projectsHeight: nextValue };
      } else if (kind === "composer") {
        const max = Math.max(76, Math.min(300, vh - 44 - 24 - 160));
        nextValue = clamp(start.composerHeight - dy, Math.min(76, max), max);
        latest = { ...latest, composerHeight: nextValue };
      } else if (kind === "reply") {
        const max = Math.max(76, Math.min(240, vh - 44 - 260));
        nextValue = clamp(start.replyHeight - dy, Math.min(76, max), max);
        latest = { ...latest, replyHeight: nextValue };
      } else {
        const consoleMax = Math.max(
          80,
          Math.min(420, vh - 44 - start.composerHeight - 24 - 38 - 26 - 96),
        );
        nextValue = clamp(start.consoleHeight - dy, 80, consoleMax);
        latest = { ...latest, consoleHeight: nextValue };
      }
      if (nextValue !== null) setCssVar(shell, kind, nextValue);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      delete shell.dataset.resizing;
      document.body.classList.remove("lumina-resizing");
      // Keep the last CSS variable in place until React commits the same values.
      commitRef.current(latest);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { once: true });
    window.addEventListener("pointercancel", onUp, { once: true });
  }, []);

  return { shellRef, effective, startResize };
}
