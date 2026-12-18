import type { CSSProperties, ReactNode } from "react";
import type { BotTone } from "../types";

export interface IconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
}

function Svg({
  size = 14,
  className,
  style,
  strokeWidth = 1.55,
  children,
}: IconProps & { children: ReactNode; strokeWidth?: number | string }) {
  const iconStyle = { ...style, ["--icon-size" as string]: `${size}px` } as CSSProperties;
  return (
    <svg
      className={`icon ${className ?? ""}`}
      style={iconStyle}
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

/* --------------------------------------------------------------- navigation */

export function CodeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.5 3.6 2.1 8l3.4 4.4" />
      <path d="M10.5 3.6 13.9 8l-3.4 4.4" />
      <path d="m9.1 2.8-2.2 10.4" />
    </Svg>
  );
}

export function BotIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.2 7.3c0-1.6 1.3-2.9 2.9-2.9h3.8c1.6 0 2.9 1.3 2.9 2.9v2.5c0 1.6-1.3 2.9-2.9 2.9H6.8a3.6 3.6 0 0 1-2.6-1.1L2.7 13V9.8c-.3-.6-.5-1.4-.5-2.5Z" />
      <path d="M8 2.4v2" />
      <circle cx="8" cy="2" r=".8" fill="currentColor" stroke="none" />
      <circle cx="6" cy="7.8" r=".75" fill="currentColor" stroke="none" />
      <circle cx="10" cy="7.8" r=".75" fill="currentColor" stroke="none" />
      <path d="M6.1 10.2c1.2.8 2.6.8 3.8 0" />
    </Svg>
  );
}

export function NodesIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="3.4" cy="4.1" r="1.55" />
      <circle cx="12.6" cy="4.1" r="1.55" />
      <circle cx="8" cy="12" r="1.55" />
      <path d="M4.8 4.7 6.9 6.7M11.2 4.7 9.1 6.7M7.1 11.6 5.2 5.5M8.9 11.6l1.9-6.1" />
    </Svg>
  );
}

export function ListIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.4 4h7M5.4 8h7M5.4 12h7" />
      <circle cx="2.8" cy="4" r=".7" fill="currentColor" stroke="none" />
      <circle cx="2.8" cy="8" r=".7" fill="currentColor" stroke="none" />
      <circle cx="2.8" cy="12" r=".7" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function BoltIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9.5 1.8 3.7 8.7h3.8L6.5 14.2l5.8-7H8.6l.9-5.4Z" />
    </Svg>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M1.8 4.2c0-.8.6-1.4 1.4-1.4h2.9l1.4 1.5h5.3c.8 0 1.4.6 1.4 1.4v5.7c0 .8-.6 1.4-1.4 1.4H3.2c-.8 0-1.4-.6-1.4-1.4V4.2Z" />
      <path d="M2 6.2h12" opacity=".45" />
    </Svg>
  );
}

export function FolderOpenIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M1.7 5.2V3.8c0-.7.5-1.2 1.2-1.2h2.7l1.3 1.4h4.6c.8 0 1.4.6 1.4 1.4v.5" />
      <path d="M2 5.6h12l-1.2 7.1c-.1.6-.6 1-1.2 1H2.8c-.6 0-1.1-.4-1.2-1L1.2 7.7c-.1-.9.3-1.5.8-2.1Z" />
    </Svg>
  );
}

export function FolderTreeIcon({ open, size = 14, className }: IconProps & { open?: boolean }) {
  return (
    <svg
      className={`folder-tree-icon ${className ?? ""}`}
      style={{ ["--icon-width" as string]: `${size}px`, ["--icon-height" as string]: `${size}px` }}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d={open ? "M1.4 5.1V3.4c0-.6.4-1 1-1h3l1.1 1.2h4.8c.6 0 1 .4 1 1v.5H1.4Z" : "M1.5 4.2V3c0-.6.4-1 1-1h3l1.1 1.2h4.5c.6 0 1 .4 1 1v.7H1.5Z"}
        fill="currentColor"
        fillOpacity=".62"
      />
      <path
        d={open ? "M1.4 5.1h13.2l-1.1 7.2c-.1.5-.5.8-1 .8H2.3c-.5 0-.9-.4-1-.8L1.4 5.1Z" : "M1.5 4.2h13v7.6c0 .6-.5 1.1-1.1 1.1h-11c-.6 0-1.1-.5-1.1-1.1V4.2Z"}
        fill="currentColor"
        fillOpacity={open ? ".26" : ".18"}
        stroke="currentColor"
        strokeWidth=".9"
        strokeOpacity=".72"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="7" cy="7" r="4.15" />
      <path d="m10.1 10.1 3.1 3.1" />
    </Svg>
  );
}

export function FilterIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.4 4.2h11.2M4.8 8h6.4M6.6 11.8h2.8" />
    </Svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 3v10M3 8h10" />
    </Svg>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <Svg {...props} strokeWidth="0">
      <circle cx="3.2" cy="8" r="1.05" fill="currentColor" />
      <circle cx="8" cy="8" r="1.05" fill="currentColor" />
      <circle cx="12.8" cy="8" r="1.05" fill="currentColor" />
    </Svg>
  );
}

export function PanelIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.1" y="2.6" width="11.8" height="10.8" rx="1.6" />
      <path d="M6.1 2.9v10.2" />
      <path d="M3.9 5.3h.6M3.9 7.5h.6" opacity=".65" />
    </Svg>
  );
}

export function RightPanelIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.1" y="2.6" width="11.8" height="10.8" rx="1.6" />
      <path d="M9.9 2.9v10.2" />
      <path d="M11.6 5.3h.6M11.6 7.5h.6" opacity=".65" />
    </Svg>
  );
}

export function TerminalIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.1" y="2.8" width="11.8" height="10.4" rx="1.7" />
      <path d="m4.8 6 2.2 1.9L4.8 9.8M8.4 10h2.8" />
    </Svg>
  );
}

export function ThreadIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 4.3c0-1 .8-1.8 1.8-1.8h7.4c1 0 1.8.8 1.8 1.8v4.5c0 1-.8 1.8-1.8 1.8H7.2l-3.2 2.6v-2.6c-.9-.1-1.5-.8-1.5-1.8V4.3Z" />
      <path d="M5.2 6h5.6M5.2 8.2h3.8" />
    </Svg>
  );
}

export function PlugIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 2.7v2.6M10 2.7v2.6M4.5 5.3h7v1.9a3.5 3.5 0 0 1-7 0V5.3ZM8 10.7v2.6" />
    </Svg>
  );
}

export function ChatIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.6 4.2c0-.9.7-1.6 1.6-1.6h7.6c.9 0 1.6.7 1.6 1.6v4.5c0 .9-.7 1.6-1.6 1.6H7.1l-2.8 2.2v-2.2h-.1c-.9 0-1.6-.7-1.6-1.6V4.2Z" />
      <path d="M5.2 6.2h5.6M5.2 8.3h3.3" />
    </Svg>
  );
}

export function ActivityIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.2 4.4h3.3M6.4 4.4h7.4M2.2 8h7M10.1 8h3.7M2.2 11.6h5.1M8.2 11.6h5.6" />
    </Svg>
  );
}

export function StackIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m8 2.1 5.4 2.7L8 7.5 2.6 4.8 8 2.1Z" />
      <path d="m2.8 7 5.2 2.6L13.2 7M2.8 9.6 8 12.2l5.2-2.6" />
    </Svg>
  );
}

export function GitIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="4.2" cy="3.8" r="1.55" />
      <circle cx="11.8" cy="5" r="1.55" />
      <circle cx="4.2" cy="12.2" r="1.55" />
      <path d="M4.2 5.4v5.3M11.8 6.6c0 2.2-1.7 3.1-4.1 3.1-1.6 0-3.5.5-3.5 2.5" />
    </Svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m3 8.2 3 3 7-7" />
    </Svg>
  );
}

export function CheckCircleIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.6" />
      <path d="m5.3 8.1 1.8 1.8 3.7-3.8" />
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
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.8v3.5l2.2 1.3" />
    </Svg>
  );
}

/* ------------------------------------------------------------------ actions */

export function PlayIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m5 3.2 7 4.8-7 4.8V3.2Z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function PauseIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.5 3.3v9.4M10.5 3.3v9.4" strokeWidth="2" />
    </Svg>
  );
}

export function StopIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4.1" y="4.1" width="7.8" height="7.8" rx="1.2" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function BreakpointIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="4.2" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function StepOverIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 12.4h10" />
      <path d="M4.1 9.2c2.5 0 4.2-1 5.2-3.4M9.8 4.1l1.8.2-.2 1.8" />
    </Svg>
  );
}

export function StepInIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.7v7.4M5.4 7.6 8 10.2l2.6-2.6M3.4 13h9.2" />
    </Svg>
  );
}

export function StepOutIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 10.3V2.9M5.4 5.5 8 2.9l2.6 2.6M3.4 13h9.2" />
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
      <path d="m6 3.7 4.3 4.3L6 12.3" />
    </Svg>
  );
}

export function SlidersIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.3 4.4h11.4M2.3 8h11.4M2.3 11.6h11.4" />
      <circle cx="5.6" cy="4.4" r="1.25" fill="var(--bg-panel)" />
      <circle cx="10.3" cy="8" r="1.25" fill="var(--bg-panel)" />
      <circle cx="7" cy="11.6" r="1.25" fill="var(--bg-panel)" />
    </Svg>
  );
}

export function GearIcon(props: IconProps) {
  return (
    <Svg {...props} strokeWidth="1.35">
      <path d="M6.75 1.8h2.5l.35 1.5c.38.16.73.37 1.05.62l1.44-.47 1.77 1.77-.47 1.44c.25.32.46.67.62 1.05l1.49.35v2.5l-1.49.35a6.5 6.5 0 0 1-.62 1.05l.47 1.44-1.77 1.77-1.44-.47a6.4 6.4 0 0 1-1.05.62l-.35 1.5h-2.5l-.35-1.5a6.4 6.4 0 0 1-1.05-.62l-1.44.47-1.77-1.77.47-1.44a6.5 6.5 0 0 1-.62-1.05l-1.49-.35v-2.5l1.49-.35c.16-.38.37-.73.62-1.05l-.47-1.44 1.77-1.77 1.44.47c.32-.25.67-.46 1.05-.62l.35-1.5Z" />
      <circle cx="8" cy="8" r="2.1" />
    </Svg>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="2.45" />
      <path d="M8 1.6v1.2M8 13.2v1.2M1.6 8h1.2M13.2 8h1.2M3.5 3.5l.85.85M11.65 11.65l.85.85M12.5 3.5l-.85.85M4.35 11.65l-.85.85" />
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
      <circle cx="8" cy="8" r="5.55" />
      <path d="M6.2 6.3a1.85 1.85 0 1 1 2.95 1.5c-.75.5-1.15.9-1.15 1.65" />
      <circle cx="8" cy="11.5" r=".68" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function SoundBarsIcon(props: IconProps) {
  return (
    <Svg {...props} strokeWidth="1.85">
      <path d="M3.2 10.7V8M6.2 11.4V5.5M9.2 10.8V6.4M12.2 11.6V4.2" />
    </Svg>
  );
}

export function MicIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="6.1" y="2.2" width="3.8" height="6.2" rx="1.9" />
      <path d="M4.2 7.7a3.8 3.8 0 0 0 7.6 0M8 11.6v2.1M6 13.7h4" />
    </Svg>
  );
}

export function SendUpIcon(props: IconProps) {
  return (
    <Svg {...props} strokeWidth="1.65">
      <path d="M8 13V3.2M4.2 6.8 8 3l3.8 3.8" />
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

export function FilePlusIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 1.9h4.4l3.2 3.2v7.1c0 .8-.6 1.4-1.4 1.4H4c-.8 0-1.4-.6-1.4-1.4V3.3c0-.8.6-1.4 1.4-1.4Z" />
      <path d="M8.3 2v3.3h3.2M5.3 9.1h4.2M7.4 7v4.2" />
    </Svg>
  );
}

export function OpenFileIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 1.9h4.4l3.2 3.2v3.1M8.3 2v3.3h3.2" />
      <path d="M2.7 8.5h10.6l-1 4.8c-.1.5-.5.8-1 .8H3.2c-.5 0-.9-.4-.9-.9l.4-4.7Z" />
    </Svg>
  );
}

export function SaveIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.6 2.5h8.8l2.1 2.1v8.9H2.6v-11Z" />
      <path d="M5 2.7v3.5h5V2.8M5 13.3V9.5h6v3.8" />
    </Svg>
  );
}

export function SaveAllIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.4 2.2h7l1.7 1.7v7.4H5.4V2.2Z" />
      <path d="M7.5 2.4v2.8h3.8V2.5M7.3 11.3v2.5h7.4V6.1l-1.1-1.1M2.1 4.3v9.5h6.6" />
      <path d="m8.7 8.5 1.1 1.1 2.2-2.3" />
    </Svg>
  );
}

export function CloseAllIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.8 5.4h8.4v7.8H4.8V5.4Z" />
      <path d="M2.8 3.3h8M2.8 3.3v7.6M7 7.6l4 4M11 7.6l-4 4" />
    </Svg>
  );
}

export function EditIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m10.5 2.8 2.7 2.7-7.3 7.3-3.4.7.7-3.4 7.3-7.3Z" />
      <path d="m9.2 4.1 2.7 2.7" />
    </Svg>
  );
}

export function PinIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m9.5 2.2 4.3 4.3-1.7 1.1-.7 3.6-2.6-2.5-3.9 3.9-.9.9.9-.9 2.4-3.3-2.5-2.6 3.5-.8 1.2-1.7Z" />
    </Svg>
  );
}

export function CopyIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="5.4" y="5.4" width="8" height="8" rx="1.3" />
      <path d="M3.7 10.5h-.8c-.6 0-1-.4-1-1V3.3c0-.6.4-1 1-1h6.2c.6 0 1 .4 1 1v.8" />
    </Svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.7 4.3h10.6M6 4.3V2.6h4v1.7M4 4.5l.6 8.6c0 .5.4.8.9.8h5c.5 0 .9-.3.9-.8l.6-8.6" />
      <path d="M6.5 7v3.7M9.5 7v3.7" />
    </Svg>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M8 7.2v3.7" />
      <circle cx="8" cy="4.9" r=".7" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/* ----------------------------------------------------------- settings icons */

export function PaletteIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.1a5.9 5.9 0 0 0 0 11.8c.9 0 1.2-.6 1-1.3-.2-.6.1-1.2.8-1.2h1.1c1.4 0 2.5-1.1 2.5-2.8A5.9 5.9 0 0 0 8 2.1Z" />
      <circle cx="5.2" cy="7.3" r=".7" fill="currentColor" stroke="none" />
      <circle cx="7.1" cy="5" r=".7" fill="currentColor" stroke="none" />
      <circle cx="10.1" cy="5.2" r=".7" fill="currentColor" stroke="none" />
      <circle cx="11.6" cy="7.7" r=".7" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function KeyboardIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="1.7" y="3.6" width="12.6" height="8.8" rx="1.5" />
      <path d="M4.1 6.1h.1M6.3 6.1h.1M8.5 6.1h.1M10.7 6.1h.1M12.2 6.1h.1M4.1 8.2h.1M6.3 8.2h.1M8.5 8.2h.1M10.7 8.2h.1M12.2 8.2h.1M5.2 10.1h5.6" strokeWidth="1.8" />
    </Svg>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 1.8 12.8 3.5v4.1c0 3-1.9 5.2-4.8 6.6-2.9-1.4-4.8-3.6-4.8-6.6V3.5L8 1.8Z" />
      <path d="m5.8 8 1.5 1.5 3-3.1" />
    </Svg>
  );
}

export function SparklesIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m7.2 2.1 1 2.8 2.8 1-2.8 1-1 2.8-1-2.8-2.8-1 2.8-1 1-2.8Z" />
      <path d="m11.8 8.7.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7.7-1.9Z" />
    </Svg>
  );
}

export function CogsIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="5.2" cy="5.4" r="2.1" />
      <path d="M5.2 1.8v1.1M5.2 7.9v1.1M1.6 5.4h1.1M7.7 5.4h1.1M2.6 2.8l.8.8M7 6.4l.8.8M7.8 2.8 7 3.6M3.4 6.4l-.8.8" />
      <circle cx="11.2" cy="11.1" r="1.8" />
      <path d="M11.2 8v1M11.2 13.2v1M8.1 11.1h1M13.3 11.1h1" />
    </Svg>
  );
}

export function GlobeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M2.6 8h10.8M8 2.4c1.6 1.6 2.4 3.5 2.4 5.6S9.6 12 8 13.6M8 2.4C6.4 4 5.6 5.9 5.6 8s.8 4 2.4 5.6" />
    </Svg>
  );
}

export function TypeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 3.3h10M8 3.3v9.8M5.6 13.1h4.8" />
    </Svg>
  );
}

export function ScaleIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 4.4h10M5.3 4.4 3.4 9h3.8L5.3 4.4ZM10.7 4.4 8.8 9h3.8l-1.9-4.6ZM8 4.4v8.5M5.8 13h4.4" />
    </Svg>
  );
}

export function LayoutIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2" y="2.6" width="12" height="10.8" rx="1.5" />
      <path d="M6 2.8v10.4M9.5 6h3M9.5 8.2h3M9.5 10.4h2" />
    </Svg>
  );
}

export function ContrastIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M8 2.4v11.2a5.6 5.6 0 0 0 0-11.2Z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function MoveIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2v12M2 8h12M5.7 4.3 8 2l2.3 2.3M5.7 11.7 8 14l2.3-2.3M4.3 5.7 2 8l2.3 2.3M11.7 5.7 14 8l-2.3 2.3" />
    </Svg>
  );
}

export function WarningIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.1 14 13H2L8 2.1Z" />
      <path d="M8 6.1v3.2" />
      <circle cx="8" cy="11.1" r=".65" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function SettingsSectionIcon({ name, size = 14 }: { name: string; size?: number }) {
  switch (name) {
    case "palette":
      return <PaletteIcon size={size} />;
    case "code":
      return <CodeIcon size={size} />;
    case "terminal":
      return <TerminalIcon size={size} />;
    case "bot":
      return <BotIcon size={size} />;
    case "plug":
      return <PlugIcon size={size} />;
    case "spark":
      return <SparklesIcon size={size} />;
    case "shield":
      return <ShieldIcon size={size} />;
    case "keyboard":
      return <KeyboardIcon size={size} />;
    case "cogs":
      return <CogsIcon size={size} />;
    case "paletteContrast":
      return <ContrastIcon size={size} />;
    case "type":
      return <TypeIcon size={size} />;
    case "scale":
      return <ScaleIcon size={size} />;
    case "layout":
      return <LayoutIcon size={size} />;
    case "globe":
      return <GlobeIcon size={size} />;
    case "folder":
      return <FolderIcon size={size} />;
    case "save":
      return <SaveIcon size={size} />;
    case "contrast":
      return <ContrastIcon size={size} />;
    default:
      return <SlidersIcon size={size} />;
  }
}

/* ---------------------------------------------------------- provider marks */

export type ProviderKind =
  | "codex"
  | "claude"
  | "hermes"
  | "workbuddy"
  | "antigravity"
  | "grokbuild"
  | "custom";

export function providerKind(provider?: string | null, label?: string | null): ProviderKind {
  const value = `${provider ?? ""} ${label ?? ""}`.toLowerCase();
  if (value.includes("hermes") || value.includes("deepseek")) return "hermes";
  if (value.includes("workbuddy") || value.includes("work-buddy") || value.includes("tencent")) {
    return "workbuddy";
  }
  if (value.includes("antigravity")) return "antigravity";
  if (value.includes("grokbuild") || value.includes("grok-build") || value.includes("grok")) {
    return "grokbuild";
  }
  if (value.includes("claude") || value.includes("anthropic")) return "claude";
  if (value.includes("codex") || value.includes("openai") || value.includes("open design")) return "codex";
  return "custom";
}

export function ProviderIcon({
  provider,
  label,
  size = 20,
  plain = false,
  className = "",
}: {
  provider?: string | null;
  label?: string | null;
  size?: number;
  plain?: boolean;
  className?: string;
}) {
  const kind = providerKind(provider, label);
  const style = { ["--provider-size" as string]: `${size}px` } as CSSProperties;
  if (kind === "claude") {
    return (
      <span
        className={`provider-mark provider-mark-claude ${plain ? "is-plain" : ""} ${className}`}
        style={style}
        data-provider="claude"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round">
          {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((angle, index) => (
            <path
              key={angle}
              d={index % 3 === 0 ? "M12 3.4v5.1" : index % 3 === 1 ? "M12 4.6v3.9" : "M12 5.4v3.1"}
              strokeWidth={index % 3 === 0 ? 2.1 : 1.75}
              transform={`rotate(${angle} 12 12)`}
            />
          ))}
          <circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none" />
        </svg>
      </span>
    );
  }
  if (kind === "codex") {
    return (
      <span
        className={`provider-mark provider-mark-codex ${plain ? "is-plain" : ""} ${className}`}
        style={style}
        data-provider="codex"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          {[0, 60, 120, 180, 240, 300].map((angle) => (
            <path
              key={angle}
              d="M12 3.1c2.5 0 4.5 2 4.5 4.5 0 1.25-.5 2.35-1.35 3.15"
              transform={`rotate(${angle} 12 12)`}
            />
          ))}
          <circle cx="12" cy="12" r="2.15" fill="currentColor" stroke="none" />
        </svg>
      </span>
    );
  }
  if (kind === "hermes") {
    return (
      <span
        className={`provider-mark provider-mark-hermes ${plain ? "is-plain" : ""} ${className}`}
        style={style}
        data-provider="hermes"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.8 18.6c2.2-4.9 5.7-7.8 12.8-8.7-2.8 1.2-4.7 3-5.7 5.1 2-.7 3.9-.6 5.7.2-2.5 1.1-4.1 2.5-5 4.4-2-1.2-4.1-1.4-6.2-.7" />
          <path d="m8.8 15.2-2.5 4.1M12.1 15.4l-1.8 4" />
        </svg>
      </span>
    );
  }
  if (kind === "workbuddy") {
    return (
      <span
        className={`provider-mark provider-mark-workbuddy ${plain ? "is-plain" : ""} ${className}`}
        style={style}
        data-provider="workbuddy"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m3.8 7.5 2.7 9.2 3.1-6.8 2 6.8 3.1-9.2" />
          <path d="M17.2 5.2v5M14.7 7.7h5" />
        </svg>
      </span>
    );
  }
  if (kind === "antigravity") {
    return (
      <span
        className={`provider-mark provider-mark-antigravity ${plain ? "is-plain" : ""} ${className}`}
        style={style}
        data-provider="antigravity"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="7.4" />
          <path d="M7.6 17c3-4.8 5.8-8 8.7-10.4-1.1 3.5-2.5 7.2-4.3 10.4M8.4 14.1h7.1" />
        </svg>
      </span>
    );
  }
  if (kind === "grokbuild") {
    return (
      <span
        className={`provider-mark provider-mark-grokbuild ${plain ? "is-plain" : ""} ${className}`}
        style={style}
        data-provider="grokbuild"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18.2 7.1 5.8 17.2M6.1 6.9l11.3 10.5" />
          <path d="M18.4 4.8v5.4M15.7 14.8h4.7" />
        </svg>
      </span>
    );
  }
  return (
    <span
      className={`provider-mark provider-mark-custom ${plain ? "is-plain" : ""} ${className}`}
      style={style}
      data-provider="custom"
      aria-hidden="true"
    >
      <BotIcon size={Math.max(12, Math.round(size * 0.68))} />
    </span>
  );
}

/* --------------------------------------------------------------- type glyph */

export function FileGlyph({ name }: { name: string }) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".tsx")) return <span className="file-glyph file-glyph-tsx">TSX</span>;
  if (lower.endsWith(".ts")) return <span className="file-glyph file-glyph-ts">TS</span>;
  if (lower.endsWith(".rs")) return <span className="file-glyph file-glyph-rs">RS</span>;
  if (lower.endsWith(".json") || lower.endsWith(".toml")) {
    return <span className="file-glyph file-glyph-json">{"{}"}</span>;
  }
  if (lower.endsWith(".md")) return <span className="file-glyph file-glyph-md">M↓</span>;
  if (lower.endsWith(".css")) return <span className="file-glyph file-glyph-css">#</span>;
  if (lower.endsWith(".html")) return <span className="file-glyph file-glyph-html">&lt;&gt;</span>;
  if (lower.endsWith(".py")) return <span className="file-glyph file-glyph-py">PY</span>;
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
      style={{ ["--avatar-size" as string]: `${size}px` }}
      aria-hidden="true"
    >
      <svg
        className="icon"
        style={{ ["--icon-size" as string]: `${size * 0.62}px` }}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3.1" y="5" width="9.8" height="7" rx="2.2" />
        <path d="M8 2.5v2.5" />
        <circle cx="8" cy="2.2" r=".75" fill="currentColor" stroke="none" />
        <circle cx="5.9" cy="8.3" r=".75" fill="currentColor" stroke="none" />
        <circle cx="10.1" cy="8.3" r=".75" fill="currentColor" stroke="none" />
        <path d="M6.2 10.4h3.6" />
      </svg>
      {dot && <i className={`avatar-dot avatar-dot-${dot}`} />}
    </span>
  );
}

/* ----------------------------------------------------------- activity maps */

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
    case "terminal":
      return <TerminalIcon size={size} />;
    case "search":
      return <SearchIcon size={size} />;
    case "edit":
      return <EditIcon size={size} />;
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
    case "terminal":
      return <TerminalIcon size={size} />;
    default:
      return <ListIcon size={size} />;
  }
}
