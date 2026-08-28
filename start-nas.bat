@echo off
setlocal
cd /d "%~dp0"

echo ========================================
echo        Redplane NAS Server
 echo ========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js를 찾을 수 없습니다.
    echo Node.js를 설치한 뒤 다시 실행하세요.
    pause
    exit /b 1
)

if not exist "server.js" (
    echo [ERROR] server.js를 찾을 수 없습니다.
    echo 이 BAT 파일을 NAS 프로젝트 폴더에 넣어주세요.
    pause
    exit /b 1
)

where caddy >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Caddy를 찾을 수 없습니다.
    echo Caddy 설치 후 다시 실행하세요.
    pause
    exit /b 1
)

echo [1/2] Node.js NAS 서버 시작...
start "Redplane NAS - Node.js" cmd /k "cd /d "%~dp0" && npm start"

ping 127.0.0.1 -n 2 >nul

echo [2/2] Caddy HTTPS 리버스 프록시 시작...
start "Redplane NAS - Caddy" cmd /k "cd /d "%~dp0" && caddy run --config Caddyfile"

echo.
echo ========================================
echo 서버 시작 명령을 실행했습니다.
echo.
echo NAS:   https://redplane.kro.kr
echo Local: http://127.0.0.1:3000
 echo ========================================
echo.
echo Node.js와 Caddy 창을 닫으면 서버가 종료됩니다.
echo.
pause
endlocal
