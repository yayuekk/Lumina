import type { CSSProperties, ReactNode } from "react";
import type { BotTone } from "../types";

interface IconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
}

function Svg({ size = 14, className, style, strokeWidth = 1.35, children }: IconProps & { children: ReactNode; strokeWidth?: number | string }) {
  return (
    <svg
      className={`icon ${className ?? ""}`}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function CodeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.6 4.2 2.3 8l3.3 3.8" />
      <path d="M10.4 4.2 13.7 8l-3.3 3.8" />
      <path d="m9.1 3.2-2.2 9.6" />
    </Svg>
  );
}

export function BotIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.2" y="4.9" width="9.6" height="7.4" rx="2.1" />
      <path d="M8 2.4v2.5" />
      <circle cx="8" cy="2.2" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="5.9" cy="8.3" r="0.7" fill="currentColor" stroke="none" />
      <circle cx="10.1" cy="8.3" r="0.7" fill="currentColor" stroke="none" />
      <path d="M6.1 10.4h3.8" />
    </Svg>
  );
}

export function NodesIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="3.5" cy="4" r="1.6" />
      <circle cx="12.5" cy="4" r="1.6" />
      <circle cx="8" cy="12" r="1.6" />
      <path d="M5 4.5 7 6.6M11 4.5 9 6.6M7 11.4 5.3 5.4M9 11.4l1.7-6" />
    </Svg>
  );
}

export function ListIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.2 4h7.2M5.2 8h7.2M5.2 12h7.2" />
      <circle cx="2.7" cy="4" r="0.7" fill="currentColor" stroke="none" />
      <circle cx="2.7" cy="8" r="0.7" fill="currentColor" stroke="none" />
      <circle cx="2.7" cy="12" r="0.7" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function BoltIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9.4 1.8 3.7 8.7h3.8L6.6 14.2l5.7-6.9H8.5l.9-5.5Z" />
    </Svg>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M1.8 4.2c0-.8.6-1.4 1.4-1.4h3l1.4 1.5h5.2c.8 0 1.4.6 1.4 1.4v5.7c0 .8-.6 1.4-1.4 1.4H3.2c-.8 0-1.4-.6-1.4-1.4V4.2Z" />
    </Svg>
  );
}

export function FolderTreeIcon({ open, size = 14, className }: IconProps & { open?: boolean }) {
  return (
    <svg
      className={`folder-tree-icon ${className ?? ""}`}
      width={size}
      height={size - 1}
      viewBox="0 0 16 14"
      fill="none"
      aria-hidden="true"
    >
      <path
        d={open ? "M1.4 4.6h13.2l-1.1 7.1c-.1.5-.5.8-1 .8H2.3c-.5 0-.9-.4-1-.8L1.4 4.6Z" : "M1.5 4.1h13v7.7c0 .6-.5 1.1-1.1 1.1h-11c-.6 0-1.1-.5-1.1-1.1V4.1Z"}
        fill="currentColor"
        fillOpacity={open ? 0.34 : 0.24}
      />
      <path
        d={open ? "M1.4 4.6V3.1c0-.6.4-1 1-1h3.1l1.1 1.3h4.6c.6 0 1 .4 1 1v.2H1.4Z" : "M1.5 4.1V2.8c0-.6.4-1 1-1h3l1.2 1.2h4.3c.6 0 1 .5 1 1.1H1.5Z"}
        fill="currentColor"
        fillOpacity="0.62"
      />
      <path
        d={open ? "M1.4 4.6h13.2l-1.1 7.1c-.1.5-.5.8-1 .8H2.3c-.5 0-.9-.4-1-.8L1.4 4.6Z" : "M1.5 4.1h13v7.7c0 .6-.5 1.1-1.1 1.1h-11c-.6 0-1.1-.5-1.1-1.1V4.1Z"}
        stroke="currentColor"
        strokeWidth="0.9"
        strokeOpacity="0.75"
      />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="7" cy="7" r="4.2" />
      <path d="m10.2 10.2 3 3" />
    </Svg>
  );
}

export function FilterIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 4.2h11M5 8h6M6.7 11.8h2.6" />
    </Svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 3.1v9.8M3.1 8h9.8" />
    </Svg>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <Svg {...props} strokeWidth="0">
      <circle cx="3.3" cy="8" r="1.1" fill="currentColor" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" />
      <circle cx="12.7" cy="8" r="1.1" fill="currentColor" />
    </Svg>
  );
}

export function PanelIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.4" />
      <path d="M6.2 3v10" />
    </Svg>
  );
}

export function ThreadIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 4.2c0-1 .8-1.8 1.8-1.8h7.4c1 0 1.8.8 1.8 1.8v4.6c0 1-.8 1.8-1.8 1.8H7.1l-3.1 2.5v-2.5h-.1c-.8 0-1.4-.6-1.4-1.4V4.2Z" />
      <path d="M5.3 6.1h5.4M5.3 8.4h3.4" />
    </Svg>
  );
}

export function PlugIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 2.8v2.6M10 2.8v2.6M4.5 5.4h7v1.8a3.5 3.5 0 0 1-7 0V5.4ZM8 10.7v2.5" />
    </Svg>
  );
}

export function ChatIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.6 4.1c0-.9.7-1.6 1.6-1.6h7.6c.9 0 1.6.7 1.6 1.6v4.6c0 .9-.7 1.6-1.6 1.6H7.1l-2.8 2.2v-2.2c-1 0-1.7-.7-1.7-1.7V4.1Z" />
    </Svg>
  );
}

export function ActivityIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.2 4.4h3.4M6.5 4.4h7.3M2.2 8h7.1M10.2 8h3.6M2.2 11.6h5.2M8.3 11.6h5.5" />
    </Svg>
  );
}

export function StackIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m8 2.2 5.4 2.7L8 7.6 2.6 4.9 8 2.2Z" />
      <path d="m2.8 7.1 5.2 2.6 5.2-2.6M2.8 9.7 8 12.3l5.2-2.6" />
    </Svg>
  );
}

export function GitIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="4.2" cy="3.8" r="1.6" />
      <circle cx="11.8" cy="5" r="1.6" />
      <circle cx="4.2" cy="12.2" r="1.6" />
      <path d="M4.2 5.4v5.2M11.8 6.6c0 2.1-1.7 3-4.1 3-1.6 0-3.5.5-3.5 2.6" />
    </Svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m3.1 8.2 3 3 6.8-6.9" />
    </Svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13 8a5 5 0 1 1-1.7-3.8" />
      <path d="M13.2 2.7v3.1H10" />
    </Svg>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.4" />
      <path d="M8 4.8v3.5l2.2 1.3" />
    </Svg>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m5.1 3.2 6.8 4.8-6.8 4.8V3.2Z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13 8H3M7 4 3 8l4 4" />
    </Svg>
  );
}

export function ExternalIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.2 3.2h6.6v6.6M12.8 3.2 5.5 10.5" />
    </Svg>
  );
}

export function ChevronIcon({ down = false, ...props }: IconProps & { down?: boolean }) {
  return (
    <Svg {...props} style={{ transform: down ? "rotate(90deg)" : undefined, ...props.style }}>
      <path d="m6 3.6 4.4 4.4L6 12.4" />
    </Svg>
  );
}

export function SlidersIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.3 4.5h11.4M2.3 8h11.4M2.3 11.5h11.4" />
      <circle cx="5.7" cy="4.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.2" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="7" cy="11.5" r="1.1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function GearIcon(props: IconProps) {
  return (
    <Svg {...props} strokeWidth="1.2">
      <path d="M6.8 1.8h2.4l.35 1.5c.38.16.73.37 1.05.62l1.45-.47 1.7 1.7-.47 1.45c.25.32.46.67.62 1.05l1.5.35v2.4l-1.5.35c-.16.38-.37.73-.62 1.05l.47 1.45-1.7 1.7-1.45-.47c-.32.25-.67.46-1.05.62l-.35 1.5H6.8l-.35-1.5a6.4 6.4 0 0 1-1.05-.62l-1.45.47-1.7-1.7.47-1.45a6.4 6.4 0 0 1-.62-1.05l-1.5-.35V7.2l1.5-.35c.16-.38.37-.73.62-1.05l-.47-1.45 1.7-1.7 1.45.47c.32-.25.67-.46 1.05-.62l.35-1.5Z" />
      <circle cx="8" cy="8" r="2.15" />
    </Svg>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="2.5" />
      <path d="M8 1.7v1.2M8 13.1v1.2M1.7 8h1.2M13.1 8h1.2M3.55 3.55l.85.85M11.6 11.6l.85.85M12.45 3.55l-.85.85M4.4 11.6l-.85.85" />
    </Svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6" />
    </Svg>
  );
}

export function HelpIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M6.3 6.3a1.8 1.8 0 1 1 2.8 1.5c-.7.4-1.1.8-1.1 1.6" />
      <circle cx="8" cy="11.4" r="0.7" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function SoundBarsIcon(props: IconProps) {
  return (
    <Svg {...props} strokeWidth="1.8">
      <path d="M3.2 10.5V7.8M6.2 11.4V5.4M9.2 10.8V6.5M12.2 11.6V4.2" />
    </Svg>
  );
}

export function MicIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="6.1" y="2.3" width="3.8" height="6.1" rx="1.9" />
      <path d="M4.2 7.7a3.8 3.8 0 0 0 7.6 0M8 11.6v2.1M6 13.7h4" />
    </Svg>
  );
}

export function SendUpIcon(props: IconProps) {
  return (
    <Svg {...props} strokeWidth="1.5">
      <path d="M8 13V3M4.3 6.6 8 2.9l3.7 3.7" />
    </Svg>
  );
}

export function PaperclipIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m5.2 8.9 4.9-4.9a2 2 0 0 1 2.8 2.8l-6.1 6.1a3.2 3.2 0 0 1-4.5-4.5l6.2-6.2" />
    </Svg>
  );
}

export function ActivityKindIcon({ kind, size = 14 }: { kind: string; size?: number }) {
  switch (kind) {
    case "stack":
      return <StackIcon size={size} />;
    case "refresh":
      return <RefreshIcon size={size} />;
    case "git":
      return <GitIcon size={size} />;
    case "check":
      return <CheckIcon size={size} />;
    case "clock":
      return <ClockIcon size={size} />;
    case "code":
      return <CodeIcon size={size} />;
    case "chat":
      return <ChatIcon size={size} />;
    case "nodes":
      return <NodesIcon size={size} />;
    case "play":
      return <PlayIcon size={size} />;
    case "plus":
      return <PlusIcon size={size} />;
    default:
      return <ListIcon size={size} />;
  }
}

export function DetailTabIcon({ kind, size = 13 }: { kind: string; size?: number }) {
  switch (kind) {
    case "thread":
      return <ThreadIcon size={size} />;
    case "code":
      return <CodeIcon size={size} />;
    case "folder":
      return <FolderIcon size={size} />;
    case "activity":
      return <ActivityIcon size={size} />;
    case "bot":
      return <BotIcon size={size} />;
    case "plug":
      return <PlugIcon size={size} />;
    case "chat":
      return <ChatIcon size={size} />;
    case "nodes":
      return <NodesIcon size={size} />;
    default:
      return <ListIcon size={size} />;
  }
}

export function FileGlyph({ name }: { name: string }) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".tsx")) return <span className="file-glyph file-glyph-tsx">TSX</span>;
  if (lower.endsWith(".ts")) return <span className="file-glyph file-glyph-ts">TS</span>;
  if (lower.endsWith(".rs")) return <span className="file-glyph file-glyph-rs">RS</span>;
  if (lower.endsWith(".json") || lower.endsWith(".toml")) {
    return <span className="file-glyph file-glyph-json">{"{}"}</span>;
  }
  if (lower.endsWith(".md")) return <span className="file-glyph file-glyph-md">M↓</span>;
  return <span className="file-glyph file-glyph-other">·</span>;
}

export function BotAvatar({
  tone,
  size = 21,
  dot,
}: {
  tone: BotTone;
  size?: number;
  dot?: "accent" | "mint";
}) {
  return (
    <span
      className={`bot-avatar bot-avatar-${tone}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.2" y="5.1" width="9.6" height="6.8" rx="2" />
        <path d="M8 2.6v2.5" />
        <circle cx="8" cy="2.3" r="0.7" fill="currentColor" stroke="none" />
        <circle cx="5.9" cy="8.3" r="0.7" fill="currentColor" stroke="none" />
        <circle cx="10.1" cy="8.3" r="0.7" fill="currentColor" stroke="none" />
        <path d="M6.2 10.3h3.6" />
      </svg>
      {dot && <i className={`avatar-dot avatar-dot-${dot}`} />}
    </span>
  );
}

