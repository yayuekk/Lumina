#!/usr/bin/env node
import { join } from "node:path";
import {
  ROOT,
  fetchWithin,
  launchTauriRelease,
  runCargo,
  runNodeScript,
  runNpm,
  stopChild,
  waitForCdp,
  withVite,
} from "./verify-common.mjs";

const started = performance.now();

async function main() {
  runCargo("cargo fmt --all -- --check", ["fmt", "--all", "--", "--check"]);
  runCargo("cargo check --workspace", ["check", "--workspace"]);
  runCargo("cargo build --workspace", ["build", "--workspace"]);
  runCargo("cargo test --workspace", ["test", "--workspace"]);
  runNpm("frontend build", ["--prefix", "apps/desktop", "run", "build"]);

  await withVite(async () => {
    runNodeScript("browser verify-ui", join(ROOT, "scripts", "verify-ui.mjs"));
  });

  runNpm("Tauri release build (no bundle)", [
    "--prefix",
    "apps/desktop",
    "run",
    "tauri",
    "build",
    "--",
    "--no-bundle",
  ]);

  if (await fetchWithin("http://127.0.0.1:9334/json/list")) {
    throw new Error("Port 9334 already has a Tauri/WebView2 target. Close the running LUMINA app before verify-full.");
  }

  const { child, exe, workspace } = launchTauriRelease();
  console.log(`[verify] Tauri workspace: ${workspace}`);
  try {
    await waitForCdp(9334, 30000, child);
    runNodeScript("Tauri verify-tauri", join(ROOT, "scripts", "verify-tauri.mjs"));
    runNodeScript("Tauri capture screenshots", join(ROOT, "scripts", "capture-tauri-screens.mjs"));
  } finally {
    await stopChild(child);
    console.log(`[verify] Tauri process stopped: ${exe}`);
  }

  console.log(`\nverify-full: PASS (${((performance.now() - started) / 1000).toFixed(1)}s)`);
}

main().catch((error) => {
  console.error(`\nverify-full: FAIL — ${error.message}`);
  process.exit(1);
});
