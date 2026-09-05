@echo off
setlocal
cd /d "%~dp0"
title YouTube Link Converter

echo ========================================
echo   YouTube Link Converter
echo ========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js was not found, or it is not on PATH.
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm was not found, or it is not on PATH.
  pause
  exit /b 1
)

where caddy >nul 2>&1
if errorlevel 1 (
  if not exist "%~dp0caddy.exe" (
    echo [ERROR] Caddy was not found. Add caddy.exe to PATH, or place it in this folder.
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
    echo [ERROR] yt-dlp was not found.
    echo         Add yt-dlp.exe to PATH, or place it in this folder.
    pause
    exit /b 1
  )
)

where ffmpeg >nul 2>&1
if errorlevel 1 (
  if not exist "%~dp0ffmpeg.exe" (
    echo [ERROR] ffmpeg was not found.
    echo         Add ffmpeg.exe to PATH, or place it in this folder.
    pause
    exit /b 1
  )
)

if not exist "%~dp0node_modules" (
  echo [INFO] Node modules not found. Running npm install...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo [1/2] Starting NAS server (background)...
start /b "" cmd /c npm start

timeout /t 2 /nobreak >nul

echo [2/2] Starting Caddy (background)...
start /b "" cmd /c ""%CADDY_CMD%" run --config Caddyfile"

timeout /t 3 /nobreak >nul

echo Opening browser...
where chrome >nul 2>&1
if not errorlevel 1 (
    start "" chrome "https://redplane.kro.kr"
) else (
    if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
        start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" "https://redplane.kro.kr"
    ) else if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
        start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "https://redplane.kro.kr"
    ) else (
        start "" "https://redplane.kro.kr"
    )
)

echo.
echo Server is running in this window.
echo Web: https://redplane.kro.kr
echo.
echo Closing THIS window will stop both the server and Caddy.
echo Node.js and Caddy log output will appear below:
echo ----------------------------------------
pause >nul
