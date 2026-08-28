@echo off
setlocal
cd /d "%~dp0"
title Redplane NAS - YouTube Edition

echo ========================================
echo   Redplane NAS - YouTube Edition
echo ========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js가 설치되어 있지 않거나 PATH에 없습니다.
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm이 설치되어 있지 않거나 PATH에 없습니다.
  pause
  exit /b 1
)

where caddy >nul 2>&1
if errorlevel 1 (
  if not exist "%~dp0caddy.exe" (
    echo [ERROR] Caddy를 찾을 수 없습니다. caddy.exe를 PATH에 추가하거나 이 폴더에 넣으세요.
    pause
    exit /b 1
  ) else (
    set "CADDY_CMD=%~dp0caddy.exe"
  )
) else (
  set "CADDY_CMD=caddy"
)

where yt-dlp >nul 2>&1
if errorlevel 1 (
  if not exist "%~dp0yt-dlp.exe" (
    echo [ERROR] yt-dlp를 찾을 수 없습니다.
    echo         yt-dlp.exe를 PATH에 추가하거나 이 폴더에 넣으세요.
    pause
    exit /b 1
  )
)

where ffmpeg >nul 2>&1
if errorlevel 1 (
  if not exist "%~dp0ffmpeg.exe" (
    echo [ERROR] ffmpeg를 찾을 수 없습니다.
    echo         ffmpeg.exe를 PATH에 추가하거나 이 폴더에 넣으세요.
    pause
    exit /b 1
  )
)

if not exist "%~dp0node_modules" (
  echo [INFO] Node 모듈이 없어 npm install을 실행합니다...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install 실패
    pause
    exit /b 1
  )
)

echo [1/2] NAS 서버 시작...
start "Redplane NAS" cmd /k "cd /d "%~dp0" && npm start"

timeout /t 2 /nobreak >nul

echo [2/2] Caddy 시작...
start "Redplane Caddy" cmd /k "cd /d "%~dp0" && "%CADDY_CMD%" run --config Caddyfile"

echo.
echo 서버 시작 명령을 실행했습니다.
echo 웹: https://redplane.kro.kr
pause
