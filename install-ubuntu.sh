#!/usr/bin/env bash
# Oracle Cloud (Ubuntu) 전용 설치 스크립트
# 사용법: chmod +x install-oracle.sh && ./install-oracle.sh
set -euo pipefail

if [ "$(id -u)" -eq 0 ]; then
  echo "[ERROR] root로 직접 실행하지 마세요. 일반 사용자로 실행하면 필요할 때 sudo를 요청합니다."
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "설치 경로: $APP_DIR"

echo "[1/6] 패키지 목록 업데이트..."
sudo apt-get update -y

echo "[2/6] Node.js 20.x 설치..."
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
else
  echo "Node.js 이미 설치됨: $(node -v)"
fi

echo "[3/6] ffmpeg 설치 (ffmpeg + ffprobe 포함)..."
sudo apt-get install -y ffmpeg

echo "[4/6] yt-dlp 설치..."
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
sudo chmod a+rx /usr/local/bin/yt-dlp

echo "[5/6] Caddy 설치 (공식 저장소)..."
if ! command -v caddy >/dev/null 2>&1; then
  sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
  sudo apt-get update -y
  sudo apt-get install -y caddy
else
  echo "Caddy 이미 설치됨: $(caddy version)"
fi

echo "[6/6] npm 의존성 설치..."
cd "$APP_DIR"
npm install --omit=dev

if [ ! -f "$APP_DIR/.env" ]; then
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  echo "[안내] .env 파일을 새로 만들었습니다. 아래 값을 직접 채워 넣으세요:"
  echo "       - SESSION_SECRET  (openssl rand -hex 32 로 생성)"
  echo "       - LOGIN_PASS_HASH (원하는 새 비밀번호로 바꾸고 싶다면)"
fi

echo
echo "=========================================="
echo " 설치 완료. 다음 단계:"
echo " 1) .env 파일 확인/수정: nano $APP_DIR/.env"
echo " 2) Caddyfile을 시스템 경로에 복사:"
echo "    sudo cp $APP_DIR/Caddyfile /etc/caddy/Caddyfile"
echo "    sudo systemctl reload caddy"
echo " 3) systemd 서비스 등록: ./setup-systemd.sh"
echo " 4) Oracle Cloud 콘솔에서 VCN 보안 목록(Security List)에 80, 443번 포트(TCP, 0.0.0.0/0) 열기"
echo " 5) 서버 안 방화벽도 확인: sudo ufw allow 80,443/tcp (ufw 사용 중이라면)"
echo "=========================================="
