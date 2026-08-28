@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Redplane NAS - YouTube Edition

echo ========================================
echo   Redplane NAS - YouTube Edition
echo ========================================
echo.

where node >nul 2>&1
if errorlevel 1 goto :NO_NODE
where npm >nul 2>&1
if errorlevel 1 goto :NO_NODE

set "YTDLP_BIN="
where yt-dlp >nul 2>&1
if not errorlevel 1 for /f "delims=" %%I in ('where yt-dlp') do if not defined YTDLP_BIN set "YTDLP_BIN=%%I"
if not defined YTDLP_BIN if exist "%~dp0yt-dlp.exe" set "YTDLP_BIN=%~dp0yt-dlp.exe"
if not defined YTDLP_BIN if exist "%USERPROFILE%\bin\yt-dlp.exe" set "YTDLP_BIN=%USERPROFILE%\bin\yt-dlp.exe"
if not defined YTDLP_BIN goto :NO_YTDLP

set "FFMPEG_BIN="
where ffmpeg >nul 2>&1
if not errorlevel 1 for /f "delims=" %%I in ('where ffmpeg') do if not defined FFMPEG_BIN set "FFMPEG_BIN=%%I"
if not defined FFMPEG_BIN if exist "%~dp0ffmpeg.exe" set "FFMPEG_BIN=%~dp0ffmpeg.exe"
if not defined FFMPEG_BIN if exist "%USERPROFILE%\bin\ffmpeg.exe" set "FFMPEG_BIN=%USERPROFILE%\bin\ffmpeg.exe"
if not defined FFMPEG_BIN goto :NO_FFMPEG

set "FFPROBE_BIN="
where ffprobe >nul 2>&1
if not errorlevel 1 for /f "delims=" %%I in ('where ffprobe') do if not defined FFPROBE_BIN set "FFPROBE_BIN=%%I"
if not defined FFPROBE_BIN if exist "%~dp0ffprobe.exe" set "FFPROBE_BIN=%~dp0ffprobe.exe"
if not defined FFPROBE_BIN if exist "%USERPROFILE%\bin\ffprobe.exe" set "FFPROBE_BIN=%USERPROFILE%\bin\ffprobe.exe"
if not defined FFPROBE_BIN goto :NO_FFPROBE

set "CADDY_CMD="
where caddy >nul 2>&1
if not errorlevel 1 set "CADDY_CMD=caddy"
if not defined CADDY_CMD if exist "%~dp0caddy.exe" set "CADDY_CMD=%~dp0caddy.exe"
if not defined CADDY_CMD goto :NO_CADDY

echo yt-dlp: %YTDLP_BIN%
echo ffmpeg:  %FFMPEG_BIN%
echo ffprobe: %FFPROBE_BIN%
echo caddy:   %CADDY_CMD%
echo.

if not exist "%~dp0node_modules" (
  echo Installing Node modules...
  call npm install
  if errorlevel 1 goto :NPM_ERROR
)

echo Starting NAS server...
start "Redplane NAS" cmd /k "cd /d "%~dp0" && npm start"

timeout /t 2 /nobreak >nul

echo Starting Caddy...
start "Redplane Caddy" cmd /k "cd /d "%~dp0" && %CADDY_CMD% run --config Caddyfile"

echo.
echo NAS: https://redplane.kro.kr
echo Close this window after the two server windows have started.
pause
exit /b 0

:NO_NODE
echo ERROR: Node.js or npm was not found in PATH.
pause
exit /b 1
:NO_YTDLP
echo ERROR: yt-dlp was not found. Install it or put yt-dlp.exe in this folder.
pause
exit /b 1
:NO_FFMPEG
echo ERROR: ffmpeg was not found. Install it or put ffmpeg.exe in this folder.
pause
exit /b 1
:NO_FFPROBE
echo ERROR: ffprobe was not found. Install it or put ffprobe.exe in this folder.
pause
exit /b 1
:NO_CADDY
echo ERROR: Caddy was not found in PATH or this folder.
pause
exit /b 1
:NPM_ERROR
echo ERROR: npm install failed.
pause
exit /b 1
