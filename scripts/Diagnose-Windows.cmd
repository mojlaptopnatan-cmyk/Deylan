@echo off
setlocal
title Deylan diagnostics - report in 15 seconds
cd /d "%~dp0"
set "report=%~dp0Deylan-Diagnostic-Report.txt"
echo Collecting Deylan diagnostics. This takes about 15 seconds.
echo You do not need to close Deylan for this check to finish.
call :collect > "%report%" 2>&1
echo.
type "%report%"
echo.
echo Send Deylan-Diagnostic-Report.txt from this folder.
pause
exit /b

:collect
echo DEYLAN DIAGNOSTICS 0.4.1
ver
echo Architecture: %PROCESSOR_ARCHITECTURE%
echo Date/time: %date% %time%
echo.
echo === EXE VERSION CHECK ===
if not exist "%~dp0Deylan.exe" (
  echo Deylan.exe is missing from this folder.
  echo Download the app and name it Deylan.exe, then run this check again.
  dir /b "%~dp0Deylan*.exe"
  exit /b
)
certutil -hashfile "%~dp0Deylan.exe" SHA256
echo.
echo === PROCESSES BEFORE LAUNCH ===
powershell.exe -NoLogo -NoProfile -Command "Get-Process -Name Deylan,MyAI,MyAI-Desktop -ErrorAction SilentlyContinue | Select-Object Id,Responding,MainWindowTitle,Path | Format-List"
if defined ELECTRON_RUN_AS_NODE echo ELECTRON_RUN_AS_NODE was set; clearing it for this launch.
if defined NODE_OPTIONS echo NODE_OPTIONS was set; clearing it for this launch.
set "ELECTRON_RUN_AS_NODE="
set "NODE_OPTIONS="
set "ELECTRON_ENABLE_LOGGING=1"
set "ELECTRON_LOG_FILE=%~dp0Deylan-Chromium.log"
echo.
echo === LAUNCH ===
start "" "%~dp0Deylan.exe" --enable-logging=file --log-file="%~dp0Deylan-Chromium.log"
echo Launch request sent; collecting logs after 15 seconds.
timeout /t 5 /nobreak >nul
timeout /t 5 /nobreak >nul
timeout /t 5 /nobreak >nul
echo.
echo === PROCESSES AFTER LAUNCH ===
powershell.exe -NoLogo -NoProfile -Command "Get-Process -Name Deylan,MyAI,MyAI-Desktop -ErrorAction SilentlyContinue | Select-Object Id,Responding,MainWindowTitle,Path | Format-List"
echo.
echo === STARTUP LOGS ===
if exist "%APPDATA%\MyAI\startup.log" type "%APPDATA%\MyAI\startup.log"
if exist "%APPDATA%\myai-workspace\startup.log" type "%APPDATA%\myai-workspace\startup.log"
if exist "%APPDATA%\Electron\startup.log" type "%APPDATA%\Electron\startup.log"
if not exist "%APPDATA%\MyAI\startup.log" if not exist "%APPDATA%\myai-workspace\startup.log" if not exist "%APPDATA%\Electron\startup.log" echo No startup log found. The executable may not have reached the app code.
echo.
echo === CHROMIUM LOG (LAST 60 LINES) ===
if exist "%~dp0Deylan-Chromium.log" powershell.exe -NoLogo -NoProfile -Command "Get-Content -LiteralPath $env:ELECTRON_LOG_FILE -Tail 60"
if not exist "%~dp0Deylan-Chromium.log" echo No Chromium log found.
echo.
echo === END OF REPORT ===
exit /b
