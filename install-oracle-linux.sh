#!/usr/bin/env bash
# Oracle Cloud (Oracle Linux 9 Minimal) 전용 설치 스크립트
# 사용법: chmod +x install-oracle-linux.sh && ./install-oracle-linux.sh
set -euo pipefail

if [ "$(id -u)" -eq 0 ]; then
  echo "[ERROR] root로 직접 실행하지 마세요. 일반 사용자(opc)로 실행하면 필요할 때 sudo를 요청합니다."
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARCH="$(uname -m)"
echo "설치 경로: $APP_DIR"
echo "아키텍처: $ARCH"

echo "[1/7] 패키지 목록 업데이트..."
sudo dnf makecache -y

echo "[2/7] Node.js 20 설치 (AppStream 모듈)..."
if ! command -v node >/dev/null 2>&1; then
  sudo dnf module reset -y nodejs || true
  sudo dnf module enable -y nodejs:20
  sudo dnf install -y nodejs
else
  echo "Node.js 이미 설치됨: $(node -v)"
fi

echo "[3/7] ffmpeg + ffprobe 설치 (정적 빌드, Oracle Linux 기본 저장소엔 없음)..."
if ! command -v ffmpeg >/dev/null 2>&1; then
  case "$ARCH" in
    x86_64)  FF_URL="https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz" ;;
    aarch64) FF_URL="https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linuxarm64-gpl.tar.xz" ;;
    *) echo "[ERROR] 지원하지 않는 아키텍처: $ARCH"; exit 1 ;;
  esac
  TMP_DIR="$(mktemp -d)"
  curl -L "$FF_URL" -o "$TMP_DIR/ffmpeg.tar.xz"
  tar -xf "$TMP_DIR/ffmpeg.tar.xz" -C "$TMP_DIR"
  FF_BIN_DIR="$(find "$TMP_DIR" -maxdepth 1 -type d -name 'ffmpeg-*')/bin"
  sudo cp "$FF_BIN_DIR/ffmpeg" "$FF_BIN_DIR/ffprobe" /usr/local/bin/
  sudo chmod a+rx /usr/local/bin/ffmpeg /usr/local/bin/ffprobe
  rm -rf "$TMP_DIR"
else
  echo "ffmpeg 이미 설치됨: $(ffmpeg -version | head -1)"
fi

echo "[4/7] yt-dlp 설치..."
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
sudo chmod a+rx /usr/local/bin/yt-dlp

echo "[5/7] Caddy 설치 (COPR 저장소)..."
if ! command -v caddy >/dev/null 2>&1; then
  sudo dnf install -y 'dnf-command(copr)'
  sudo dnf copr enable -y @caddy/caddy
  sudo dnf install -y caddy
else
  echo "Caddy 이미 설치됨: $(caddy version)"
fi

echo "[6/7] 방화벽(firewalld) 포트 개방..."
if command -v firewall-cmd >/dev/null 2>&1; then
  sudo firewall-cmd --permanent --add-port=80/tcp
  sudo firewall-cmd --permanent --add-port=443/tcp
  sudo firewall-cmd --reload
else
  echo "[안내] firewalld가 없습니다. 방화벽 설정을 직접 확인하세요."
fi

echo "[7/7] npm 의존성 설치..."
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
echo "    sudo systemctl enable caddy"
echo "    sudo systemctl restart caddy"
echo " 3) systemd 서비스 등록: ./setup-systemd.sh"
echo " 4) Oracle Cloud 콘솔에서 VCN 보안 목록(Security List)에 80, 443번 포트(TCP, 0.0.0.0/0) 열기"
echo "    (이 서버 안 firewalld는 이미 열었지만, 오라클 클라우드 콘솔 쪽 보안목록은 따로 열어야 함!)"
echo "=========================================="
