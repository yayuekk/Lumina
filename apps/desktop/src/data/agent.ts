import type { BotDef } from "../types";

export const AGENT_BOTS: BotDef[] = [
  {
    id: "scout",
    name: "Scout",
    subtitle: "1 needs you",
    dot: "accent",
    time: "2",
    tail: "↻ 2",
    tone: "scout",
    children: [
      { label: "Home Chat", meta: "2m", tone: "active" },
      { label: "safari-pay-click", meta: "6m", tone: "idle" },
      { label: "webkit-repro-test", meta: "2m 41s", tone: "idle" },
      { label: "#eng · checkout on Safari?", meta: "18m", tone: "idle" },
    ],
  },
  { id: "ci", name: "CI Watch", subtitle: "e2e/cart.spec is flaky, not a re...", dot: "mint", time: "2h", tail: "›", tone: "ci" },
  { id: "review", name: "Review buddy", subtitle: "2 working", dot: "accent", tail: "↻ 2", tone: "review" },
  { id: "release", name: "Release notes", subtitle: "Notes for 4.12 are in #eng.", time: "1d", tail: "›", tone: "release" },
  { id: "standup", name: "Standup", subtitle: "Posted today's standup to #en...", time: "5h", tail: "›", tone: "standup" },
  { id: "docs", name: "Docs helper", subtitle: "Opened acme/docs#212 for th...", time: "3d", tail: "›", tone: "docs" },
];

export type AgentStreamItem =
  | { type: "meta"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "activity"; icon: string; parts: Array<{ kind: "text" | "pill" | "pill-accent" | "pill-mono"; text: string }> }
  | { type: "worked"; text: string };

export const AGENT_STREAM: AgentStreamItem[] = [
  { type: "meta", text: "Scheduled · Morning bug digest · 9:00 AM" },
  { type: "paragraph", text: "Three new bugs overnight, none urgent. I moved ENG-479 to the payments team and closed ENG-470 as a duplicate of the cart badge bug." },
  { type: "activity", icon: "stack", parts: [{ kind: "text", text: "Linear · Triage new bugs · Issue created · ENG-482" }] },
  { type: "worked", text: "Worked for 48s" },
  { type: "paragraph", text: "New bug from support: the Pay button does nothing on the first tap in Safari. 14 reports since yesterday's deploy, all Safari 18 on iOS and macOS. I reproduced it on WebKit, so it's ours, not the payment provider." },
  { type: "activity", icon: "list", parts: [
    { kind: "text", text: "Added and moved" },
    { kind: "pill-accent", text: "Pay button ignores first tap on Safari" },
    { kind: "text", text: "to In progress" },
  ] },
  { type: "activity", icon: "refresh", parts: [{ kind: "text", text: "Started safari-pay-click" }] },
  { type: "activity", icon: "refresh", parts: [{ kind: "text", text: "Started webkit-repro-test" }] },
  { type: "worked", text: "Worked for 6m 12s" },
  { type: "paragraph", text: "Found it. `PayButton` starts the payment on `pointerdown`, and Safari drops that event while the sticky cart footer overlaps the button. The fix listens for `click` instead. WebKit tests pass, **38 of 38**, and the new repro test fails without it." },
  { type: "worked", text: "Worked for 1m 24s" },
  { type: "activity", icon: "git", parts: [
    { kind: "text", text: "Opened" },
    { kind: "pill", text: "acme/web#1287" },
    { kind: "text", text: "· Fix Safari Pay tap" },
  ] },
  { type: "activity", icon: "check", parts: [
    { kind: "text", text: "Pushed" },
    { kind: "pill-mono", text: "91a2d7e" },
    { kind: "text", text: "· WebKit tests 38 of 38 passing" },
  ] },
  { type: "activity", icon: "git", parts: [
    { kind: "text", text: "Linked" },
    { kind: "pill", text: "acme/web#1287" },
    { kind: "text", text: "to" },
    { kind: "pill-accent", text: "Pay button ignores first tap on Safari" },
  ] },
  { type: "activity", icon: "list", parts: [
    { kind: "text", text: "Added" },
    { kind: "pill", text: "Sticky cart footer covers Pay on small screens" },
  ] },
  { type: "activity", icon: "list", parts: [
    { kind: "text", text: "Asked you about" },
    { kind: "pill-accent", text: "Pay button ignores first tap on Safari" },
  ] },
];
