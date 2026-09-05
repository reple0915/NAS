#!/usr/bin/env bash
# systemd 서비스로 등록해서, 서버 재부팅 시 자동 시작 + 죽으면 자동 재시작되게 함.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CURRENT_USER="$(whoami)"
NODE_BIN="$(command -v node)"

echo "앱 경로: $APP_DIR"
echo "실행 사용자: $CURRENT_USER"
echo "node 경로: $NODE_BIN"

sudo tee /etc/systemd/system/youtube-link-converter.service > /dev/null <<EOF
[Unit]
Description=YouTube Link Converter (NAS)
After=network.target

[Service]
Type=simple
User=$CURRENT_USER
WorkingDirectory=$APP_DIR
ExecStart=$NODE_BIN $APP_DIR/server.js
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable youtube-link-converter
sudo systemctl restart youtube-link-converter

echo
echo "=========================================="
echo " 서비스 등록 완료."
echo " 상태 확인:   sudo systemctl status youtube-link-converter"
echo " 로그 보기:   sudo journalctl -u youtube-link-converter -f"
echo " 재시작:      sudo systemctl restart youtube-link-converter"
echo " 중지:        sudo systemctl stop youtube-link-converter"
echo "=========================================="
