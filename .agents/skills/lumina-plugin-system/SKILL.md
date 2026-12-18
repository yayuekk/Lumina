---
name: lumina-plugin-system
description: Design, implement, or review the LUMINA plugin architecture, plugin SDK/host protocol, JS/TS bridge, and first-party scripting/engine adapters. Use for extension manifests, contributions, commands/tasks/debug adapters, Rust plugin runtimes, or Unity/Unreal/Godot/Cocos/Python/Lua/Shell support.
metadata:
  short-description: Rust-core plugin system with JS/TS bridge
---

# LUMINA Plugin System

> **Current host note (Tauri 2):** the desktop UI host is React/TypeScript under `apps/desktop`. The Rust core and versioned protocol under `crates/` remain authoritative for workspace, documents, commands, terminal, permissions, plugin lifecycle, LSP/DAP, settings and AI. Plugin UI must still be rendered by LUMINA host components from declarative contributions; no raw DOM/CSS/egui injection.

Build an extension platform comparable to VS Code in capability, but with a **Rust core** and LUMINA-native UI. Never turn the IDE core into an Electron/Node application.

## Non-negotiable architecture

- **Core is Rust.** Workspace model, authoritative document state, command bus, plugin manager, permissions, filesystem/process/network brokering, LSP/DAP clients, settings, storage, updates, and plugin lifecycle live in Rust. The Tauri 2 React/TypeScript host is the view/input layer and renders plugin contributions through LUMINA host components.
- **JS/TS is a bridge, not the core.** JS/TS plugins run through a bundled bridge host and talk to the Rust core over the same versioned protocol as Rust plugins.
- **No unstable Rust ABI as the public plugin boundary.** Prefer isolated plugin hosts/sidecars over loading arbitrary `cdylib` trait objects. A host may be a native Rust sidecar or a sandboxed WASM component; the IPC contract is stable and language-neutral.
- **Plugins do not draw arbitrary DOM, CSS, or egui directly.** They contribute declarative UI contributions or host-owned components. The LUMINA host renders them using the shared tokens so plugins cannot break the visual system.
- **Engine/script support is plugin-driven.** Unity, Unreal Engine, Godot, Cocos Creator, Python, Lua, Shell, and future engines must be first-party plugin packages, never hardcoded branches in the core editor.

## Recommended components

```text
crates/plugin-api       versioned types, contribution schemas, protocol messages
crates/plugin-host      discovery, lifecycle, registry, permissions, RPC, timeouts
crates/plugin-sdk-rust  Rust authoring SDK / sidecar runtime
crates/plugin-bridge-js JS/TS bridge host + generated TypeScript SDK
plugins/engine-unity    first-party Unity adapter
plugins/engine-unreal   first-party Unreal Engine adapter
plugins/engine-godot    first-party Godot adapter
plugins/engine-cocos    first-party Cocos Creator adapter
plugins/script-python   scripting/language adapter
plugins/script-lua      scripting/language adapter
```

Rust plugins compile against `plugin-sdk-rust` and run as isolated hosts speaking JSON-RPC 2.0 over stdio (or the chosen host transport). JS/TS plugins are bundled to JavaScript and run in a bundled bridge runtime with generated types from the Rust schema (`ts-rs`/`schemars` or equivalent). Generated schema is the source of truth; do not maintain a hand-written TS protocol that can drift.

## Manifest and contribution model

Use a declarative `plugin.json` (or project-approved equivalent) with at minimum:

```json
{
  "id": "lumina.engine-godot",
  "name": "Godot",
  "version": "0.1.0",
  "engines": { "lumina": ">=0.1.0" },
  "runtime": "rust-native",
  "main": "./bin/lumina-engine-godot",
  "activationEvents": ["onProject:godot", "onCommand:godot.run"],
  "permissions": ["workspace:read", "workspace:write", "process:spawn", "debugger"],
  "contributes": {
    "projectDetectors": [],
    "commands": [],
    "tasks": [],
    "debuggers": [],
    "languages": [],
    "views": [],
    "settings": []
  }
}
```

Supported contribution points must cover: commands, menus/keybindings, settings, status items, host-rendered side panels/views, language grammars/LSP, debug adapters (DAP), tasks/terminal profiles, project detectors, templates, file icons/themes, and Lumina AI tools/context providers.

## Core / plugin lifecycle

1. Discover manifests from installed plugin roots.
2. Validate schema, API version, capabilities, and signatures.
3. Resolve permissions and show user-facing grants before activation.
4. Activate lazily on activation events.
5. Start the Rust/JS host, complete `initialize`, and register contributions.
6. Route `executeCommand`, task, LSP/DAP, file-event, and UI requests through core-owned brokers.
7. Cancel/timeout requests, enforce queue limits, isolate crashes, and dispose on workspace close or plugin disable.
8. Support hot reload in development mode only; production uses signed/reproducible bundles.

Plugin roots are classified for Settings → Plugins: `default` plugins are bundled in Tauri `resource_dir/plugins` (with repository `plugins/` fallback in development); `custom` plugins live under app-data `plugins/` and can be validated/copied from a developer folder or removed; `official` plugins reserve app-data `official-plugins/` for future signed registry downloads and must not present fake install controls before the service exists.

Never block the UI thread (Tauri or legacy egui) on plugin I/O. Use async/background workers, bounded channels, cancellation, and explicit timeouts.

## Engine and scripting adapters

Each first-party adapter owns engine detection, project metadata, templates, tasks, language/debug integration, and optional asset previews:

- **Unity**: detect `ProjectSettings/ProjectVersion.txt` / `.csproj`; contribute Unity open/build/attach tasks, C# LSP, debugger attach, logs, and scene/prefab metadata.
- **Unreal Engine**: detect `.uproject`, `.Target.cs`, `.Build.cs`; contribute UBT/UAT tasks, debugger launch/attach, logs, and engine-aware project settings.
- **Godot**: detect `project.godot`, `.tscn`, `.gd`, `.tres`, GDExtension; contribute run/export/debug tasks, GDScript/C# language support, and DAP integration.
- **Cocos Creator**: detect Cocos project metadata and `assets/`; contribute TypeScript language support, preview/build tasks, and scene/asset metadata.
- **Scripts**: Python/Lua/Shell/other runtimes are plugins contributing language services, diagnostics, REPL/task runners, and terminal profiles. Core only provides generic process/task/language registries.

## Permissions and security

Use deny-by-default scopes such as `workspace:read`, `workspace:write`, `process:spawn`, `network`, `debugger`, `ui:views`, `editor:commands`, `clipboard`, and `secrets`.

- All filesystem, network, process, and debugger calls from JS/TS bridge plugins must be brokered by Rust core.
- Log redaction must protect tokens/secrets; do not give plugins ambient OS access.
- A plugin crash/hang must not crash the IDE. Enforce request timeouts, memory/queue bounds, and deterministic disable/cancel behavior.
- Plugin contributions from the market should use signed bundles and explicit engine/API compatibility checks.

## UI integration

- Plugin views, status items, settings pages, badges, and command palettes are rendered by LUMINA host components using `design/lumina/` tokens.
- Do not allow raw CSS/DOM/egui injection as the default extension model.
- Plugin-provided web/preview surfaces, if required later, must be sandboxed and clearly scoped.

## Compatibility and testing

- Version the protocol and API with semver; reject incompatible plugin majors with a clear user message.
- Generate TypeScript bridge types from Rust schema and run contract tests against the same protocol.
- Test manifest validation, permission denial, request cancellation, crash isolation, UI contribution rendering, and engine project detection using fixture repositories.
- Do not wire engine-specific logic directly into `src/app.rs`; register it through the generic plugin registry.

## Delivery order

1. Plugin manager + manifest/schema + command/task/project-detector contributions + Rust SDK + JS/TS bridge sample.
2. Language/LSP/DAP/settings/status/view contributions.
3. First-party Unity/Unreal/Godot/Cocos/script adapters.
4. Marketplace/update/signing/sandbox and advanced asset previews.
