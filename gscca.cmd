@echo off
rem GameSir Connect Companion App CLI. Runs on Electron's own Node so there is one node-hid binary.
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0node_modules\electron\dist\electron.exe" "%~dp0out\cli\index.js" %*
