# 오라클 클라우드(Oracle Linux 9)에서 배포하기

지금 사용 중인 이미지: **Oracle Linux 9.7 Minimal**
Windows용 `start-nas.bat` / `start-nas-youtube.bat`는 여기서 쓰지 않습니다.
**`install-ubuntu.sh`가 아니라 `install-oracle-linux.sh`를 써야 합니다.**

기본 SSH 계정은 `opc`입니다 (`ubuntu` 아님).

## 0. 사전 준비 (오라클 클라우드 콘솔에서)

1. 인스턴스의 **VCN(가상 클라우드 네트워크) > 보안 목록(Security List)**에서 인바운드 규칙 추가:
   - `TCP 22` — SSH 접속용 (보통 기본으로 열려 있음)
   - `TCP 80` (0.0.0.0/0) — Caddy 자동 HTTPS 인증서 발급용
   - `TCP 443` (0.0.0.0/0) — 실제 HTTPS 트래픽
   - **이거 빠뜨리면 서버가 완벽하게 잘 떠 있어도 밖에서 절대 접속 안 됩니다.** 서버 안 `firewalld` 설정과는 별개로, 오라클 클라우드 콘솔 쪽 보안목록도 반드시 열어야 함.
2. 도메인(`redplane.kro.kr`)의 A 레코드를 이 인스턴스의 퍼블릭 IP(`161.33.164.19`)로 지정

## 1. SSH 접속 (Windows PowerShell에서)

```powershell
ssh -i "C:\Users\knim0.REDPLANE\Downloads\ssh-key-2026-08-25.key" opc@161.33.164.19
```

권한 오류가 뜨면:
```powershell
icacls "C:\Users\knim0.REDPLANE\Downloads\ssh-key-2026-08-25.key" /inheritance:r
icacls "C:\Users\knim0.REDPLANE\Downloads\ssh-key-2026-08-25.key" /grant:r "$($env:USERNAME):(R)"
```

## 2. 파일 업로드

로컬 PowerShell(서버 아님)에서:
```powershell
scp -i "C:\Users\knim0.REDPLANE\Downloads\ssh-key-2026-08-25.key" "C:\Users\knim0.REDPLANE\Downloads\NAS-main.zip" opc@161.33.164.19:~/
```

서버(SSH 접속한 터미널)에서:
```bash
sudo dnf install -y unzip
unzip NAS-main.zip -d youtube-link-converter
cd youtube-link-converter
```

## 3. 설치 스크립트 실행

```bash
chmod +x install-oracle-linux.sh setup-systemd.sh
./install-oracle-linux.sh
```
Node.js, ffmpeg/ffprobe(정적 빌드), yt-dlp, Caddy를 자동 설치하고 `firewalld`도 열어줍니다.

## 4. .env 설정

```bash
nano .env
```
- `SESSION_SECRET` 채우기: `openssl rand -hex 32`
- 비밀번호 바꾸려면:
  ```bash
  node -e "console.log(require('bcryptjs').hashSync('새비밀번호',12))"
  ```
  결과값을 `LOGIN_PASS_HASH=`에 붙여넣기

## 5. Caddy 설정 적용

```bash
sudo cp Caddyfile /etc/caddy/Caddyfile
sudo systemctl enable caddy
sudo systemctl restart caddy
sudo systemctl status caddy
```

## 6. 서버를 systemd 서비스로 등록

```bash
./setup-systemd.sh
```

## 7. 접속 확인

```bash
curl -I https://redplane.kro.kr
```
브라우저로 `https://redplane.kro.kr` 접속해서 로그인 페이지가 뜨는지 확인.

## 운영 명령어 모음

| 목적 | 명령어 |
|---|---|
| 서버 상태 확인 | `sudo systemctl status youtube-link-converter` |
| 서버 로그 실시간 보기 | `sudo journalctl -u youtube-link-converter -f` |
| 서버 재시작 | `sudo systemctl restart youtube-link-converter` |
| Caddy 로그 보기 | `sudo journalctl -u caddy -f` |
| 방화벽 상태 확인 | `sudo firewall-cmd --list-all` |
| 코드 업데이트 | 새 zip 업로드 → 압축 해제 → `sudo systemctl restart youtube-link-converter` |

## 문제 해결 (Oracle Linux 9 특유 이슈)

- **SELinux 관련 오류가 뜨는 경우** (Caddy가 Node 서버로 프록시 연결을 못 하는 등):
  ```bash
  sudo sestatus                 # enforcing인지 확인
  sudo setenforce 0             # 임시로 꺼서 SELinux 문제인지 확인 (테스트 목적으로만!)
  ```
  이걸로 해결되면 SELinux 문제가 맞는 거고, 나중에 정확한 정책을 잡아주는 게 안전합니다 (계속 꺼두는 건 보안상 권장 안 함). 이 경우 알려주면 정확한 `semanage`/`setsebool` 명령어를 맞춰드릴게요.
- **`dnf module enable nodejs:20` 실패 시**: `sudo dnf module reset nodejs` 먼저 실행 후 재시도
- **오라클 클라우드 콘솔 보안목록은 열었는데도 접속 안 될 때**: 서버 안 `firewalld`도 확인 (`sudo firewall-cmd --list-all`에 80/443이 있는지)

## 주의사항

- `.login-failures.json`, `.env`, `uploads/`, SSH 키 파일(`.key`)은 절대 남한테 공유하지 마세요.
- Always Free 인스턴스는 사양이 낮을 수 있어서 `.env`의 `MAX_YOUTUBE_JOBS=1` 유지 권장.
- 디스크 용량은 `df -h`로 주기적으로 확인하세요.
