---
name: rust-build-speed
description: Diagnose and optimize LUMINA Rust/Tauri and frontend build speed without weakening final verification. Use when builds or agent turns feel slow, when tuning Cargo profiles/crate-type/verification scripts, or when deciding whether to split crates or add sccache/linker options.
metadata:
  short-description: Single-target fast/full Rust and Tauri build workflow
---

# Rust / Tauri Build Speed

Use this skill to keep LUMINA builds fast while preserving the mandatory final verification. The fastest, safest default is one warm workspace `target/`, scoped checks during iteration, and a single release build + real Tauri verification at the end.

## Mental model

- `cargo check` is the fast Rust feedback loop; it type-checks without producing final binaries.
- `cargo test -p ...` and `cargo check -p ...` avoid rebuilding unrelated workspace members.
- `tauri build` is a release build and invokes the frontend build plus final Rust linking. It is expensive because of the full dependency graph, LTO/codegen settings, Tauri resources, and final executable linking.
- Tauri `--debug` produces `target/debug/lumina-desktop.exe` and is appropriate for bridge/native verification during iteration; reserve release for final acceptance.
- The release executable itself is small; the expensive part is compiling/linking dependencies and the Tauri host, not the 193-line Tauri entry crate.
- Splitting crates can help incremental work when there is a stable, heavily changed boundary, but it does not remove the final Tauri link or third-party dependency compilation. Measure before splitting.

## Default workflow

### 1. Fast loop during editing

```powershell
node scripts/verify-fast.mjs
```

This runs formatting check, scoped Rust checks/tests (`lumina-protocol`, `lumina-core`, `lumina-desktop`), and the frontend build. It never creates a release binary and never creates another target directory.

For browser UI interaction checks, let the script start/reuse Vite and run `verify-ui.mjs`:

```powershell
node scripts/verify-fast.mjs --ui
```

If you want to run the underlying commands manually:

```powershell
cargo check -p lumina-protocol -p lumina-core -p lumina-desktop
cargo test -p lumina-protocol -p lumina-core
npm --prefix apps/desktop run build
```

Do not use `cargo build --workspace` or `tauri build -- --no-bundle` after every intermediate edit.

### 2. Tauri-specific verification during iteration

When the change actually touches Tauri IPC, native dialogs, filesystem paths, terminal events, or persisted settings, use a debug Tauri build:

```powershell
npm --prefix apps/desktop run tauri build -- --debug --no-bundle
```

Launch `target/debug/lumina-desktop.exe` with WebView2 remote debugging:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9334 --remote-allow-origins=* --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"
target\debug\lumina-desktop.exe
node scripts\verify-tauri.mjs
```

Close the app before rebuilding; Windows locks the running executable.

### 3. Final acceptance once

When implementation is stable, run:

```powershell
node scripts/verify-full.mjs
```

`verify-full.mjs` is the single final command. It runs, in order:

1. `cargo fmt --all -- --check`
2. `cargo check --workspace`
3. `cargo build --workspace`
4. `cargo test --workspace`
5. `npm --prefix apps/desktop run build`
6. `verify-ui.mjs` against a temporary/reused Vite server
7. one `npm --prefix apps/desktop run tauri build -- --no-bundle`
8. launch `target/release/lumina-desktop.exe` with WebView2 DevTools
9. `verify-tauri.mjs`
10. `capture-tauri-screens.mjs` for the three acceptance screenshots

If a step fails, fix the issue and rerun `verify-fast.mjs` for quick feedback, then rerun the relevant part of `verify-full.mjs` once. Do not create another target directory to avoid a lock or retry a build.

## Single-target rules

- Use the workspace default: `D:\Rust_Project\Code-IDE\target`.
- Never pass `--target-dir` for verification or copy `target/` to `target/final` / `target/verify-tauri`.
- If you need a runnable snapshot while rebuilding, copy only the executable:

```powershell
Copy-Item target\release\lumina-desktop.exe $env:TEMP\lumina-desktop-snapshot.exe -Force
```

- Do not run concurrent Cargo commands that write the same target; they block on the Cargo lock and can hide the real bottleneck.
- Pause or avoid background rust-analyzer checks while running a large build/test batch.

## Build configuration baseline

Root `Cargo.toml` uses a speed-oriented release profile:

```toml
[profile.release]
opt-level = 2
lto = false
codegen-units = 16
strip = true
panic = "abort"
```

Third-party dev debug info is suppressed while keeping workspace crate debug info:

```toml
[profile.dev.package."*"]
debug = 0
```

The desktop-only Tauri host uses:

```toml
[lib]
name = "lumina_desktop_lib"
crate-type = ["rlib"]
```

Do not restore `staticlib`/`cdylib` unless Android/iOS targets are actually added. Tauri desktop binaries link the Rust library as an `rlib`.

If a distribution build needs maximum optimization, prefer a clearly named, one-off workflow and record the cost. For example, an environment override can enable LTO without changing the default profile:

```powershell
$env:CARGO_PROFILE_RELEASE_LTO = "thin"
npm --prefix apps/desktop run tauri build -- --no-bundle
```

Return to the default profile after the distribution build; do not leave expensive settings on for ordinary verification.

## Benchmarking changes

Measure before and after without creating extra target directories.

Warm incremental release timing:

```powershell
$elapsed = Measure-Command { npm --prefix apps/desktop run tauri build -- --no-bundle }
"Tauri release build: {0:N1}s" -f $elapsed.TotalSeconds
```

Target size:

```powershell
$bytes = (Get-ChildItem -LiteralPath target -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
"target: {0:N2} GiB" -f ($bytes / 1GB)
```

If you explicitly need a cold release benchmark, use `cargo clean --release` (never manually delete `target/`) and warn that the next release build will be cold. Follow `rust-cargo-cleanup` for scheduled cleanup; do not clean mid-iteration just because a build is slow.

## Diagnostics

| Symptom | Action |
|---|---|
| Release build takes minutes repeatedly | Check for alternate `--target-dir`, copied target caches, or repeated `tauri build` runs. |
| `lumina-desktop.exe` is locked | Close the running app. Do not copy the target directory; rebuild in place. |
| `:1420` is already in use | Reuse the existing Vite server or stop the old dev server, then rerun the UI check. |
| `:9334` already has a target | Close the existing Tauri/WebView2 process before `verify-full.mjs`. |
| WebView2 exits with `0xC0000409` / `3221226505` | WebView2 could not initialize (often restricted AppData/sandbox access or a locked profile). Close running Lumina instances and run `verify-full.mjs` outside a restricted sandbox. |
| `target/` is large | Run the `rust-cargo-cleanup` check. Cleanup is allowed only when idle and due per policy. |
| Build is still slow after workflow fixes | Measure scoped vs workspace checks, inspect profile/codegen units, then consider linker or `sccache` changes with before/after timings. |

## Lower-priority options

Only evaluate these after fixing target reuse and release frequency:

- `sccache` — useful for repeated cold builds, CI, or multiple projects; adds overhead and setup for a warm local target.
- Faster linker (`rust-lld` / `lld-link`) — test with the actual Tauri build and verify script; record link timings.
- Windows Defender exclusions for `target/` and Cargo registry — security tradeoff; requires administrator approval.
- Splitting `lumina-core` into domain crates (`workspace`, `terminal`, `settings`, `agent`, `debug`, `plugin`) — possible incremental/parallel benefit, but not a fix for Tauri final linking and should be a separate measured refactor.

## Completion checklist

- [ ] Only the default workspace `target/` is used; no copied release target directories exist.
- [ ] Iteration used `verify-fast.mjs` / scoped Cargo commands; release build ran at most once at the end.
- [ ] `verify-full.mjs` completed with all mandatory checks, browser verification, Tauri verification, and screenshot capture.
- [ ] Any profile/crate-type/script change has measured before/after timings and target size.
- [ ] `rust-cargo-cleanup` policy was respected; no manual target deletion.
