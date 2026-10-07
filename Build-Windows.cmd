@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or newer, then run this file again.
  pause
  exit /b 1
)
call npm ci
if errorlevel 1 goto failed
call npm run dist:portable
if errorlevel 1 goto failed
echo Built: release\Deylan-0.4.0.exe
pause
exit /b 0
:failed
echo Build failed. The first error above explains why.
pause
exit /b 1
