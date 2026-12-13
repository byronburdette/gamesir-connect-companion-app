@echo off
rem GameSir Connect Companion App CLI (installed copy). Runs the CLI on the app's own Electron in Node mode.
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0GameSir Connect Companion.exe" "%~dp0resources\app.asar\out\cli\index.js" %*
