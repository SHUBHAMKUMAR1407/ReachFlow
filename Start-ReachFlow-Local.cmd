@echo off
setlocal
cd /d "%~dp0"
node --import tsx "scripts\start-local.ts"
if errorlevel 1 pause
endlocal
