---
name: codex-claude-sync
description: Keep project rules and skills synchronized between Codex and Claude Code. Use whenever the user asks to add, update, remove, or review a rule or skill, especially when they say "添加 rule 和 skill", "加一个 rule 和 skill", or "add rule and skill".
metadata:
  short-description: Mirror rules and skills to Codex and Claude Code
---

# Codex ↔ Claude Code Rule / Skill Sync

When the user says **“添加 rule 和 skill”**, **“加一个 rule 和 skill”**, **“add rule and skill”**, or asks to add/update a project rule or skill, treat it as a request to update **both Codex and Claude Code** unless the user explicitly says only one agent.

## Canonical locations

| Artifact | Codex | Claude Code |
|---|---|---|
| Project entrypoint | `AGENTS.md` | `CLAUDE.md` |
| Rule document | `.agents/rules/<name>.md` | `.claude/rules/<name>.md` |
| Skill | `.agents/skills/<name>/SKILL.md` | `.claude/skills/<name>/SKILL.md` |
| Skill metadata | `.agents/skills/<name>/agents/openai.yaml` | Optional mirror |
| Skill resources | `.agents/skills/<name>/{references,scripts,assets}/` | `.claude/skills/<name>/{references,scripts,assets}/` |

If the repository has a Claude-compatible shared rule path, still keep the `.claude/rules/` mirror so Claude Code can follow it directly.

## Required workflow

1. Read the existing rule/skill and any related entrypoint sections first.
2. Create or update the Codex copy and the Claude Code copy with the same core instructions.
3. Create or update the matching rule file in both rule directories when the request includes a rule.
4. Add or update a short pointer in both `AGENTS.md` and `CLAUDE.md`.
5. Mirror any scripts, references, assets, and metadata needed by the skill. For executable scripts, the `.agents` and `.claude` copies should be byte-identical.
6. Verify parity with file hashes or diffs, then report both target paths and the verification result.

## Current mirrored items in this repository

- `lumina-ide-ui` — LUMINA interface design and implementation rules
- `rust-cargo-cleanup` — periodic `cargo clean` policy and scripts
- `lumina-plugin-system` — plugin system, JS/TS bridge, and engine/script adapters
- `codex-claude-sync` — this synchronization convention
- `rust-build-speed` — single-target fast/full Rust and Tauri build workflow

## Rules

- Do **not** silently create a rule or skill in only `.agents/` or only `.claude/`.
- Do **not** point Claude Code at a Codex-only file when a `.claude/` mirror can exist; keep mirrors explicit and easy to discover.
- If the user edits one side manually, mirror the intended change to the other side on the next sync task.
- Preserve agent-specific metadata (`agents/openai.yaml` for Codex) while keeping the main `SKILL.md` body and scripts aligned.
- If a genuine platform difference is required, document the difference in both copies rather than allowing accidental drift.
- When adding scripts, prefer cross-platform PowerShell + POSIX shell pairs, and place identical copies in both skill directories.

