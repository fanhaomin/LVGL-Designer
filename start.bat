@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title LVGL Designer Launcher

echo ============================================================
echo   LVGL Designer - launcher
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js not found.
  echo Install Node.js 18+ from https://nodejs.org, then run this again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] Installing dependencies (first run only)...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [ERROR] npm install failed. Check your network and retry.
    echo.
    pause
    exit /b 1
  )
)

echo [2/3] Checking simulator server on 127.0.0.1:5178 ...
netstat -ano | findstr ":5178" | findstr "LISTENING" >nul
if errorlevel 1 (
  echo Starting server...
  start "LVGL Designer Server" /min cmd /c "node sim\server.js"
  call :wait_server
  if errorlevel 1 (
    echo [ERROR] Server did not come up. Run "node sim\server.js" to see the error.
    echo.
    pause
    exit /b 1
  )
) else (
  echo Server is already running.
)

echo [3/3] Opening http://127.0.0.1:5178/ ...
start "" "http://127.0.0.1:5178/"

echo.
echo Done. Editor is at http://127.0.0.1:5178/
echo To stop the simulator: close the "LVGL Designer Server" window.
echo.
timeout /t 5 >nul
exit /b 0

:wait_server
set /a n=0
:wait_loop
set /a n+=1
timeout /t 1 /nobreak >nul
netstat -ano | findstr ":5178" | findstr "LISTENING" >nul
if not errorlevel 1 exit /b 0
if !n! LSS 20 goto wait_loop
exit /b 1
