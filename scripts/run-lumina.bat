@echo off
setlocal
cd /d "%~dp0.."

set "BUILD_EXE=target\release\lumina-desktop.exe"
set "RELEASE_EXE=releases\lumina-desktop.exe"

rem Prefer the latest local release build; releases\ is the portable fallback.
if exist "%BUILD_EXE%" (
  start "" "%BUILD_EXE%" %*
  exit /b 0
)

if exist "%RELEASE_EXE%" (
  start "" "%RELEASE_EXE%" %*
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
