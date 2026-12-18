import { useRef, useState } from "react";
import { ChevronIcon, ShieldIcon } from "./Icons";
import { FloatingPopover } from "./FloatingPopover";
import { tr, useUiLocale } from "../i18n";
import {
  normalizeAgentProvider,
  normalizePermissionMode,
  permissionOptionsForProvider,
  type AgentPermissionOption,
} from "../agentProviders";

export type PermissionOption = AgentPermissionOption;
export const CODEX_PERMISSION_OPTIONS = permissionOptionsForProvider("codex");
export const CLAUDE_PERMISSION_OPTIONS = permissionOptionsForProvider("claude");

const PERMISSION_DESCRIPTION_ZH: Record<string, string> = {
  "codex:requestApproval": "需要执行命令或修改文件时先请求批准。",
  "codex:approveForMe": "由自动审核器处理工作区内的常规批准请求。",
  "codex:fullAccess": "不限制文件、命令与网络访问。",
  "claude:manual": "编辑或执行命令前进行确认。",
  "claude:acceptEdits": "自动接受文件编辑，命令仍需批准。",
  "claude:plan": "只读规划模式，不修改文件。",
  "claude:auto": "由 Claude Code 自动选择并批准常规操作。",
  "claude:ultracode": "跳过权限提示，启用最高自主度与多智能体工作流。",
  "hermes:ask": "Hermes 在执行命令或修改文件前先询问你。",
  "hermes:acceptEdits": "自动接受 Hermes 的文件编辑，命令执行前仍会询问。",
  "hermes:fullAccess": "允许 Hermes 不经批准执行命令和修改文件。",
  "workbuddy:ask": "WorkBuddy 在执行命令或修改文件前先询问你。",
  "workbuddy:acceptEdits": "自动接受 WorkBuddy 的文件编辑，命令执行前仍会询问。",
  "workbuddy:auto": "由 WorkBuddy 的模型自动审核并批准常规操作。",
  "workbuddy:fullAccess": "允许 WorkBuddy 不经批准执行命令和修改文件。",
  "antigravity:ask": "Antigravity 在执行命令或修改文件前先询问你。",
  "antigravity:acceptEdits": "自动接受 Antigravity 的文件编辑，命令执行前仍会询问。",
  "antigravity:auto": "由 Antigravity 自动审核并批准常规操作。",
  "antigravity:fullAccess": "允许 Antigravity 不经批准执行命令和修改文件。",
  "grokbuild:ask": "Grokbuild 在执行命令或修改代码前先询问你。",
  "grokbuild:fullAccess": "允许 Grokbuild 不经批准执行命令和修改代码。",
};

interface PermissionControlProps {
  provider: string;
  providerLabel: string;
  value: string;
  onChange: (value: string) => void;
  compact?: boolean;
  className?: string;
}

export function PermissionControl({
  provider,
  providerLabel,
  value,
  onChange,
  compact = false,
  className = "",
}: PermissionControlProps) {
  const locale = useUiLocale();
  const [open, setOpen] = useState(false);
  const controlRef = useRef<HTMLDivElement | null>(null);
  const providerId = normalizeAgentProvider(provider);
  const options = permissionOptionsForProvider(provider);
  const normalized = normalizePermissionMode(provider, value);
  const current = options.find((option) => option.id === normalized) ?? options[0];
  const currentLabel = tr(locale, current.label);
  const title = locale === "zh-CN" ? "智能体权限" : "Agent permissions";

  return (
    <div
      className={`permission-control ${compact ? "is-compact" : ""} ${className}`.trim()}
      ref={controlRef}
      data-permission-provider={provider}
      data-permission-mode={current.id}
    >
      <button
        type="button"
        className="permission-trigger"
        data-risk={current.risk}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${title}: ${currentLabel}`}
        title={`${providerLabel} · ${currentLabel}`}
        onClick={() => setOpen((previous) => !previous)}
      >
        <ShieldIcon size={compact ? 11 : 12} className="permission-trigger-icon" />
        <span className="permission-trigger-label">{currentLabel}</span>
        <ChevronIcon size={9} down className="permission-trigger-caret" />
      </button>
      <FloatingPopover
        open={open}
        anchorRef={controlRef}
        onDismiss={() => setOpen(false)}
        placement="top-end"
        offset={5}
        className="permission-popover"
        role="menu"
        ariaLabel={title}
      >
        <div className="permission-popover-head">
          <span>{title}</span>
          <em>{providerLabel}</em>
        </div>
        <div className="permission-options">
          {options.map((option) => {
            const optionLabel = tr(locale, option.label);
            const description =
              locale === "zh-CN"
                ? PERMISSION_DESCRIPTION_ZH[`${providerId}:${option.id}`] ?? option.description
                : option.description;
            const active = option.id === current.id;
            return (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`permission-option ${active ? "is-active" : ""}`}
                data-permission-option={option.id}
                data-risk={option.risk}
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                }}
              >
                <span className="permission-option-radio" />
                <span className="permission-option-copy">
                  <strong>{optionLabel}</strong>
                  <em>{description}</em>
                </span>
              </button>
            );
          })}
        </div>
      </FloatingPopover>
    </div>
  );
}
