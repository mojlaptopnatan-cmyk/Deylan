@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\electron (
  echo Run Build-Windows.cmd first to install development dependencies.
  pause
  exit /b 1
)
call npm start
if errorlevel 1 (
  echo Startup failed. See the first error above.
  pause
  exit /b 1
)
