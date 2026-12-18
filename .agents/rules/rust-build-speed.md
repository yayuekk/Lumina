# Rust / Tauri Build Speed Rule

LUMINA 的 Rust + Tauri 构建必须复用单一 `target/` 和增量依赖缓存；不能为了省时间而跳过最终验收。

## 适用范围

- 所有 Rust workspace、`crates/lumina-core`、`crates/lumina-protocol`、`apps/desktop/src-tauri`、Tauri debug/release 构建，以及 `verify-ui` / `verify-tauri` / `capture-tauri-screens` 相关流程。
- 修改 Cargo profile、`crate-type`、验证脚本或 Agent 构建流程时必须遵守本规则。

## 硬约束

1. **只使用默认 `target/`**
   - 禁止使用 `--target-dir target/final`、`target/verify-tauri` 或其他独立目录做验证构建。
   - 禁止复制整个 `target/` 来保留缓存；需要可运行副本时，只复制 `target/release/lumina-desktop.exe` 到临时目录。
   - 不要用多个 target 目录并行绕过 Cargo lock；同一时间只允许一个进程写入默认 `target/`。
   - `CARGO_TARGET_DIR` 不应指向仓库默认 `target/` 之外的位置。

2. **快迭代与最终验收分离**
   - 日常 Rust/前端迭代使用 `node scripts/verify-fast.mjs`；需要浏览器 UI 交互时使用 `node scripts/verify-fast.mjs --ui`。
   - 需要验证 Tauri bridge、原生对话框或设置持久化时，先用 `npm --prefix apps/desktop run tauri build -- --debug --no-bundle`，再运行 `node scripts/verify-tauri.mjs`；不要为一次小改动直接跑 release。
   - 不要在每次 UI/CSS/文案微调后运行 `cargo build --workspace` 或 `tauri build -- --no-bundle`。
   - 代码稳定后只运行一次 `node scripts/verify-full.mjs` 完成最终验收；它负责单一 release 构建、`verify-ui`、`verify-tauri`、三模式截图和全部强制检查。

3. **最终检查不可省略，但只做一次**
   - `verify-full.mjs` 必须覆盖：`cargo fmt --all -- --check`、`cargo check --workspace`、`cargo build --workspace`、`cargo test --workspace`、`npm --prefix apps/desktop run build`、`node scripts/verify-ui.mjs`、一次 `npm --prefix apps/desktop run tauri build -- --no-bundle`、`node scripts/verify-tauri.mjs`、`node scripts/capture-tauri-screens.mjs`。
   - 某一步失败时，修复后只重跑失败步骤和必要最终链路；不得通过增加 target 目录或恢复高成本 LTO 来绕过问题。

4. **当前构建配置基线**
   - 根 `Cargo.toml` 的 `[profile.release]` 以构建速度优先：`opt-level = 2`、`lto = false`、`codegen-units = 16`、`strip = true`、`panic = "abort"`。
   - 只有明确的正式分发任务才考虑临时启用 LTO 或更小 `codegen-units`，并记录收益与代价。
   - `[profile.dev.package."*"] debug = 0` 减少第三方依赖的调试信息；workspace crate 保留自身调试信息。
   - `apps/desktop/src-tauri/Cargo.toml` 在纯桌面阶段使用 `crate-type = ["rlib"]`；只有实际引入 Android/iOS 目标时才恢复 `cdylib`/`staticlib`。

5. **优化顺序**
   - 先修 target 复用、release 频率和 profile；再考虑 `sccache`、linker 或拆 crate。
   - 不要仅为“可能变快”而拆 crate；必须提供可复现的增量编译/链接前后数据。
   - 遵循 `rust-cargo-cleanup`：不得在构建、测试或 rust-analyzer 写入 `target/` 时清理；不得手动删除 `target/`；清理必须使用 `cargo clean` 或 cleanup skill 脚本。

6. **记录结果**
   - 修改构建配置或脚本后，保存至少一次 `verify-fast` / `verify-full` 的实际耗时和 `target/` 体积变化。
   - 纯构建优化不得意外改变界面；UI 变更仍需遵守 `lumina-ide-ui` 的截图和视觉检查要求。
