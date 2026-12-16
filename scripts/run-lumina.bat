@echo off
setlocal
cd /d "%~dp0.."

if exist "releases\lumina-desktop.exe" (
  start "" "releases\lumina-desktop.exe" %*
  exit /b 0
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm was not found in PATH.
  echo Install Node.js, or build the Tauri release first.
  pause
  exit /b 1
)

echo LUMINA release executable not found; starting Tauri dev...
npm --prefix apps\desktop run tauri dev
endlocal
