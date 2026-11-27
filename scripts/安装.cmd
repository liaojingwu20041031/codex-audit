@echo off
setlocal
where node >nul 2>nul
if not errorlevel 1 (
  node "%~dp0install.mjs" %*
) else (
  set ELECTRON_RUN_AS_NODE=1
  "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe" "%~dp0install.mjs" %*
)
if errorlevel 1 pause
