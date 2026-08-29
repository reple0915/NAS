@echo off
setlocal
cd /d "%~dp0"
title YouTube Link Converter

echo ========================================
echo        YouTube Link Converter Server
echo ========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js was not found.
    echo Please install Node.js and try again.
    pause
    exit /b 1
)

if not exist "server.js" (
    echo [ERROR] server.js was not found.
    echo Put this BAT file inside the NAS project folder.
    pause
    exit /b 1
)

where caddy >nul 2>&1
if errorlevel 1 (
    if not exist "%~dp0caddy.exe" (
        echo [ERROR] Caddy was not found.
        echo Add caddy.exe to PATH, or place it in this folder.
        pause
        exit /b 1
    ) else (
        set "CADDY_CMD=%~dp0caddy.exe"
    )
) else (
    set "CADDY_CMD=caddy"
)

echo [1/2] Starting Node.js NAS server (background)...
start /b "" cmd /c npm start

ping 127.0.0.1 -n 2 >nul

echo [2/2] Starting Caddy HTTPS reverse proxy (background)...
start /b "" cmd /c ""%CADDY_CMD%" run --config Caddyfile"

ping 127.0.0.1 -n 3 >nul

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
echo ========================================
echo Server is running in this window.
echo.
echo NAS:   https://redplane.kro.kr
echo Local: http://127.0.0.1:3000
echo ========================================
echo.
echo Closing THIS window will stop both the server and Caddy.
echo Press Ctrl+C or close this window to stop.
echo.
echo Node.js and Caddy log output will appear below:
echo ----------------------------------------
pause >nul
endlocal
