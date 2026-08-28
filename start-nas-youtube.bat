@echo off
setlocal EnableExtensions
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
    echo [ERROR] Caddy를 찾을 수 없습니다.
    pause
    exit /b 1
  ) else (
    set "CADDY_CMD=%~dp0caddy.exe"
  )
) else (
  set "CADDY_CMD=caddy"
)

rem Resolve executables explicitly so Node does not fail with ENOENT.
where yt-dlp >nul 2>&1
if errorlevel 1 (
  if exist "%~dp0yt-dlp.exe" (
    set "YTDLP_BIN=%~dp0yt-dlp.exe"
  ) else if exist "%USERPROFILE%\bin\yt-dlp.exe" (
    set "YTDLP_BIN=%USERPROFILE%\bin\yt-dlp.exe"
  ) else (
    echo [ERROR] yt-dlp.exe를 찾을 수 없습니다.
    echo         PATH 또는 NAS 폴더에 yt-dlp.exe를 넣으세요.
    pause
    exit /b 1
  )
) else (
  for /f "delims=" %%I in ('where yt-dlp') do if not defined YTDLP_BIN set "YTDLP_BIN=%%I"
)

where ffmpeg >nul 2>&1
if errorlevel 1 (
  if exist "%~dp0ffmpeg.exe" (
    set "FFMPEG_BIN=%~dp0ffmpeg.exe"
  ) else if exist "%USERPROFILE%\bin\ffmpeg.exe" (
    set "FFMPEG_BIN=%USERPROFILE%\bin\ffmpeg.exe"
  ) else (
    echo [ERROR] ffmpeg.exe를 찾을 수 없습니다.
    pause
    exit /b 1
  )
) else (
  for /f "delims=" %%I in ('where ffmpeg') do if not defined FFMPEG_BIN set "FFMPEG_BIN=%%I"
)

where ffprobe >nul 2>&1
if errorlevel 1 (
  if exist "%~dp0ffprobe.exe" (
    set "FFPROBE_BIN=%~dp0ffprobe.exe"
  ) else if exist "%USERPROFILE%\bin\ffprobe.exe" (
    set "FFPROBE_BIN=%USERPROFILE%\bin\ffprobe.exe"
  ) else (
    echo [ERROR] ffprobe.exe를 찾을 수 없습니다.
    pause
    exit /b 1
  )
) else (
  for /f "delims=" %%I in ('where ffprobe') do if not defined FFPROBE_BIN set "FFPROBE_BIN=%%I"
)

set "YTDLP_BIN=%YTDLP_BIN:\=/%"
set "FFMPEG_BIN=%FFMPEG_BIN:\=/%"
set "FFPROBE_BIN=%FFPROBE_BIN:\=/%"

echo [OK] yt-dlp: %YTDLP_BIN%
echo [OK] ffmpeg:  %FFMPEG_BIN%
echo [OK] ffprobe: %FFPROBE_BIN%
echo.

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
start "Redplane NAS" cmd /k "cd /d "%~dp0" && set "YTDLP_BIN=%YTDLP_BIN%" && set "FFMPEG_BIN=%FFMPEG_BIN%" && set "FFPROBE_BIN=%FFPROBE_BIN%" && npm start"

timeout /t 2 /nobreak >nul

echo [2/2] Caddy 시작...
start "Redplane Caddy" cmd /k "cd /d "%~dp0" && "%CADDY_CMD%" run --config Caddyfile"

echo.
echo 서버 시작 명령을 실행했습니다.
echo 웹: https://redplane.kro.kr
pause
