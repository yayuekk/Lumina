---
name: rust-cargo-cleanup
description: Keep this Rust project's target directory from growing indefinitely by checking and running cargo clean on a schedule. Use when starting a new coding session in this repository, after long debug/release build sessions, when target/ or disk usage grows large, or when the user asks about cargo clean, build cache cleanup, or freeing disk space.
metadata:
  short-description: Periodically run cargo clean safely
---

# Rust Cargo Cleanup

Keep the Rust `target/` directory bounded without risking unrelated files or making every agent turn rebuild from scratch.

## Default policy

- Cleanup interval: **7 days** per project.
- Emergency threshold: clean immediately when `target/` exceeds **8 GiB**, even if the interval has not elapsed.
- Record the last successful cleanup in `.git/cargo-cleanup.last` (untracked). If the repository has no `.git` directory, use `.cargo-cleanup.last` at the repository root.
- Always use `cargo clean`; never manually delete `target/` or any other path.
- Do not run cleanup while a build, test, `cargo run`, or rust-analyzer is actively writing to `target/`. Wait until it finishes, or report that cleanup was skipped.

## When to check

Run the cleanup check:

1. At the start of a new Codex/Claude Code session in this repository.
2. After a long debug session, release build, or `cargo clean` request.
3. When the user mentions disk usage, memory pressure, or build-cache growth.

If the check says the project is not due, do not clean; report the next eligible date and continue the user's task.

## Preferred command

Windows:

```powershell
powershell -ExecutionPolicy Bypass -File .agents\skills\rust-cargo-cleanup\scripts\cargo-cleanup.ps1
```

macOS / Linux:

```bash
bash .agents/skills/rust-cargo-cleanup/scripts/cargo-cleanup.sh
```

Claude Code uses the same script under `.claude/skills/rust-cargo-cleanup/scripts/`.

Use `-DryRun` (PowerShell) or `--dry-run` (shell) when the user only wants to inspect whether cleanup is due. Use `-Force` / `--force` or `-IntervalDays 7` / `--interval-days 7` only when the user explicitly requests a different policy.

## Safety checklist

1. Work from the repository root.
2. Confirm the target directory comes from `cargo metadata` (`target_directory`) or `CARGO_TARGET_DIR`; never clean an arbitrary path.
3. Do not touch `Cargo.toml`, `Cargo.lock`, source files, or Git history.
4. Run `cargo clean` only when the script reports `due` or the user explicitly asks.
5. After a successful clean, verify the state file was updated and report:
   - target size before/after,
   - reason for cleanup (interval elapsed or threshold exceeded),
   - next eligible cleanup date.
6. If `cargo clean` fails because files are locked, tell the user to close running builds/IDE/rust-analyzer and retry; do not force-delete files.

## Script policy

The bundled scripts:

- resolve the repository root and Cargo target directory,
- measure `target/` size,
- check `.git/cargo-cleanup.last` (or fallback state file),
- run `cargo clean` only when due or `--force`,
- write the current UTC timestamp after a successful clean,
- never delete paths manually.

Do not replace these scripts with blanket `cargo clean` on every turn; that destroys incremental caches and makes normal development much slower.
