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

const MAX_LEFT_WIDTH = 760;
const MAX_RIGHT_WIDTH = 1100;
const MAX_COMPOSER_HEIGHT = 560;
const MAX_REPLY_HEIGHT = 420;
const MAX_CONSOLE_HEIGHT = 840;

interface LayoutBounds {
  minLeft: number;
  maxLeft: number;
  minCenter: number;
  minRight: number;
  maxRight: number;
  composerMax: number;
  replyMax: number;
  consoleMax: number;
}

function layoutBounds(viewport: { width: number; height: number }): LayoutBounds {
  const w = Math.max(viewport.width, 800);
  const h = Math.max(viewport.height, 600);
  const minLeft = clamp(w * 0.15, 170, 220);
  const minCenter = clamp(w * 0.2, 260, 340);
  const minRight = clamp(w * 0.18, 220, 300);
  const maxLeft = Math.max(minLeft, Math.min(MAX_LEFT_WIDTH, w - minCenter - minRight));
  const maxRight = Math.max(minRight, Math.min(MAX_RIGHT_WIDTH, w - minLeft - minCenter));
  return {
    minLeft,
    maxLeft,
    minCenter,
    minRight,
    maxRight,
    composerMax: Math.max(76, Math.min(MAX_COMPOSER_HEIGHT, h - 44 - 24 - 140)),
    replyMax: Math.max(76, Math.min(MAX_REPLY_HEIGHT, h - 44 - 180)),
    consoleMax: Math.max(120, Math.min(MAX_CONSOLE_HEIGHT, h - 44 - 24 - 38 - 26 - 90)),
  };
}

export function computeEffectiveLayout(
  viewport: { width: number; height: number },
  layout: LayoutSettings,
): EffectiveLayout {
  const w = Math.max(viewport.width, 800);
  const h = Math.max(viewport.height, 600);
  const bounds = layoutBounds({ width: w, height: h });
  const { minLeft, maxLeft, minCenter, minRight } = bounds;
  const leftWidth = clamp(layout.leftWidth, Math.min(minLeft, maxLeft), maxLeft);
  const maxRight = Math.max(minRight, Math.min(bounds.maxRight, w - leftWidth - minCenter));
  const rightWidth = clamp(layout.rightWidth, Math.min(minRight, maxRight), maxRight);

  const projectsMax = Math.max(40, Math.min(280, h - 278 - 48 - 150));
  const projectsHeight = clamp(layout.projectsHeight, 40, projectsMax);

  const composerHeight = clamp(
    layout.composerHeight,
    Math.min(76, bounds.composerMax),
    bounds.composerMax,
  );

  const replyHeight = clamp(
    layout.replyHeight,
    Math.min(76, bounds.replyMax),
    bounds.replyMax,
  );

  const consoleHeight = clamp(
    layout.consoleHeight,
    80,
    bounds.consoleMax,
  );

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

    const bounds = layoutBounds({ width: vw, height: vh });

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let nextValue: number | null = null;
      if (kind === "left") {
        const maxLeftForRight = Math.max(
          bounds.minLeft,
          Math.min(bounds.maxLeft, vw - bounds.minCenter - start.rightWidth),
        );
        nextValue = clamp(
          start.leftWidth + dx,
          Math.min(bounds.minLeft, maxLeftForRight),
          maxLeftForRight,
        );
        latest = { ...latest, leftWidth: nextValue };
      } else if (kind === "right") {
        const currentLeft = latest.leftWidth ?? start.leftWidth;
        const maxRight = Math.max(
          bounds.minRight,
          Math.min(bounds.maxRight, vw - currentLeft - bounds.minCenter),
        );
        nextValue = clamp(
          start.rightWidth - dx,
          Math.min(bounds.minRight, maxRight),
          maxRight,
        );
        latest = { ...latest, rightWidth: nextValue };
      } else if (kind === "projects") {
        const max = Math.max(40, Math.min(280, vh - 278 - 48 - 150));
        nextValue = clamp(start.projectsHeight - dy, 40, max);
        latest = { ...latest, projectsHeight: nextValue };
      } else if (kind === "composer") {
        nextValue = clamp(
          start.composerHeight - dy,
          Math.min(76, bounds.composerMax),
          bounds.composerMax,
        );
        latest = { ...latest, composerHeight: nextValue };
      } else if (kind === "reply") {
        nextValue = clamp(
          start.replyHeight - dy,
          Math.min(76, bounds.replyMax),
          bounds.replyMax,
        );
        latest = { ...latest, replyHeight: nextValue };
      } else {
        nextValue = clamp(start.consoleHeight - dy, 80, bounds.consoleMax);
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
