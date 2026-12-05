@echo off
rem Sherlock AI Desk: start from the source code (double-click). The first time it installs and builds (a few minutes).
rem Installed with the Setup .exe instead? Use the Desktop or Start menu shortcut, not this file.
setlocal
cd /d "%~dp0control-center"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org/en/download and run this again.
  pause
  exit /b 1
)

if not exist "node_modules\electron\install.js" (
  echo First start: installing what Sherlock needs...
  call npm install --no-audit --no-fund
  if errorlevel 1 ( echo npm install failed. & pause & exit /b 1 )
)

rem Electron 44 downloads its program on first use; do it now, so the window can open.
if not exist "node_modules\electron\dist\electron.exe" (
  echo Downloading Electron, the window Sherlock runs in...
  node node_modules\electron\install.js
  if errorlevel 1 ( echo The Electron download failed. Check the internet and run this again. & pause & exit /b 1 )
)

if not exist "dist\index.html" (
  echo Building the window...
  call npm run build
  if errorlevel 1 ( echo The build failed. & pause & exit /b 1 )
)

start "" "node_modules\electron\dist\electron.exe" .
endlocal
