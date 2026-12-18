import type { MouseEvent as ReactMouseEvent } from "react";
import { windowControl } from "./core/client";

const INTERACTIVE_SELECTOR = [
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "option",
  "label",
  "[role='button']",
  "[role='tab']",
  "[role='menuitem']",
  "[contenteditable='true']",
  "[data-no-window-drag]",
].join(",");

function canDragFrom(event: ReactMouseEvent<HTMLElement>): boolean {
  if (event.button !== 0 || event.defaultPrevented) return false;
  const target = event.target;
  return !(target instanceof Element && target.closest(INTERACTIVE_SELECTOR));
}

export function startWindowDrag(event: ReactMouseEvent<HTMLElement>) {
  if (!canDragFrom(event)) return;
  event.preventDefault();
  void windowControl("drag");
}

export function toggleMaximizeFromTitlebar(event: ReactMouseEvent<HTMLElement>) {
  if (!canDragFrom(event)) return;
  event.preventDefault();
  void windowControl("maximize");
}
