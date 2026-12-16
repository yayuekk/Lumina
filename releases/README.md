# Lumina Desktop Releases

- `lumina-desktop.exe` — portable standalone executable (requires Microsoft Edge WebView2 Runtime, already present on current Windows 11).
- `Lumina-0.1.0-x64-setup.exe` — NSIS installer.
- `Lumina-0.1.0-x64.msi` — MSI installer.

These files are produced from `npm --prefix apps/desktop run tauri build` (release profile).

`scripts/run-lumina.bat` prefers `target/release/lumina-desktop.exe` when present and only falls back to `releases/lumina-desktop.exe`. Refresh the portable copy after a new build with:

```powershell
Copy-Item target\release\lumina-desktop.exe releases\lumina-desktop.exe -Force
```
