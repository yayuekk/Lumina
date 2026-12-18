#!/usr/bin/env node
import { join } from "node:path";
import { ROOT, runCargo, runNodeScript, runNpm, withVite } from "./verify-common.mjs";

const runUi = process.argv.includes("--ui");
const started = performance.now();

async function main() {
  runCargo("cargo fmt --all -- --check", ["fmt", "--all", "--", "--check"]);
  runCargo("cargo check (scoped)", [
    "check",
    "-p",
    "lumina-protocol",
    "-p",
    "lumina-core",
    "-p",
    "lumina-desktop",
  ]);
  runCargo("cargo test (core crates)", [
    "test",
    "-p",
    "lumina-protocol",
    "-p",
    "lumina-core",
  ]);
  runNpm("frontend build", ["--prefix", "apps/desktop", "run", "build"]);

  if (runUi) {
    await withVite(async () => {
      runNodeScript("browser verify-ui", join(ROOT, "scripts", "verify-ui.mjs"));
    });
  }

  console.log(`\nverify-fast: PASS (${((performance.now() - started) / 1000).toFixed(1)}s)`);
}

main().catch((error) => {
  console.error(`\nverify-fast: FAIL — ${error.message}`);
  process.exit(1);
});
