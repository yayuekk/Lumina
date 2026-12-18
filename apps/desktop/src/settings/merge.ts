import type { AppSettings } from "../core/types";

export type SettingsPatch = Partial<AppSettings>;

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<unknown> ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export type DeepSettingsPatch = DeepPartial<AppSettings>;

export function mergeSettings(current: AppSettings, patch: DeepSettingsPatch): AppSettings {
  return {
    ...current,
    ...patch,
    layout: { ...current.layout, ...(patch.layout ?? {}) },
    general: { ...current.general, ...(patch.general ?? {}) },
    appearance: { ...current.appearance, ...(patch.appearance ?? {}) },
    editor: { ...current.editor, ...(patch.editor ?? {}) },
    terminal: { ...current.terminal, ...(patch.terminal ?? {}) },
    agent: { ...current.agent, ...(patch.agent ?? {}) },
    orchestrate: {
      ...current.orchestrate,
      ...(patch.orchestrate ?? {}),
      layout: {
        ...current.orchestrate.layout,
        ...(patch.orchestrate?.layout ?? {}),
        panes: patch.orchestrate?.layout?.panes ?? current.orchestrate.layout.panes,
      },
      bots: patch.orchestrate?.bots ?? current.orchestrate.bots,
      machines: patch.orchestrate?.machines ?? current.orchestrate.machines,
    },
    models: { ...current.models, ...(patch.models ?? {}) },
    permissions: { ...current.permissions, ...(patch.permissions ?? {}) },
    shortcuts: { ...current.shortcuts, ...(patch.shortcuts ?? {}) },
    advanced: { ...current.advanced, ...(patch.advanced ?? {}) },
  };
}

export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}
