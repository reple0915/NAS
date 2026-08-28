# Redplane NAS — YouTube Edition

`redplane.kro.kr`에서 사용할 수 있는 개인용 NAS / 파일 공유 서버의 실험 브랜치입니다.

## 기능

- 파일 업로드 / 드래그 앤 드롭
- 업로드 진행률, 속도, 예상 남은 시간 표시
- 파일 검색 및 정렬
- 최근 7일 파일 보기
- 공개 공유 페이지
- VRChat용 직접 미디어 URL
- 파일 다운로드 / 삭제
- 저장 공간 사용량 표시
- 반응형 웹 UI
- 선택적인 `ADMIN_KEY` 보호
- Caddy 리버스 프록시를 통한 HTTPS
- **YouTube URL → 서버 다운로드 → NAS 저장**
- YouTube 가져오기 작업의 진행률 / 속도 / ETA 표시

## 구조

```text
Internet
  -> redplane.kro.kr:443
  -> Caddy
  -> 127.0.0.1:3000
  -> Node.js / Express
  -> uploads/
```

## 기본 실행

Node.js 18 이상이 필요합니다.

```bash
npm install
npm start
```

Windows에서는 `start-nas-youtube.bat`을 더블클릭하여 Node.js NAS와 Caddy를 함께 실행할 수 있습니다.

## YouTube 가져오기 준비

서버 PC에 다음 두 프로그램이 PATH에 있어야 합니다.

```text
yt-dlp.exe
ffmpeg.exe
```

또는 `start-nas-youtube.bat`과 같은 폴더에 두면 됩니다.

`.env.example`에서 필요하면 다음 값을 설정할 수 있습니다.

```text
YTDLP_BIN=yt-dlp.exe
FFMPEG_BIN=ffmpeg
MAX_YOUTUBE_JOBS=1
YOUTUBE_COOKIES_FILE=
YOUTUBE_EXTRACTOR_ARGS=
```

브라우저에서 YouTube URL을 붙여 넣고 `가져오기`를 누르면 서버가 비동기 작업으로 다운로드합니다. 완료되면 일반 공유 링크와 VRChat 직접 재생 링크가 생성됩니다.

## YouTube 관련 주의

YouTube의 현재 다운로드 정책은 계속 변경되고 있습니다. yt-dlp 공식 문서에 따르면 일부 YouTube 클라이언트/요청에는 PO Token이 필요할 수 있고, 이에 따라 일부 영상이나 형식은 추가 설정 없이 다운로드되지 않을 수 있습니다.

이 기능은 사용자가 다운로드 및 저장할 권리가 있는 콘텐츠를 대상으로 사용하는 것을 전제로 합니다.

## 환경설정

`.env.example`을 복사해서 `.env`로 만들고 필요한 값을 설정합니다.

```text
PORT=3000
PUBLIC_URL=https://redplane.kro.kr
UPLOAD_DIR=./uploads
MAX_FILE_SIZE=21474836480
STORAGE_LIMIT=0
ADMIN_KEY=

YTDLP_BIN=yt-dlp.exe
FFMPEG_BIN=ffmpeg
MAX_YOUTUBE_JOBS=1
YOUTUBE_COOKIES_FILE=
YOUTUBE_EXTRACTOR_ARGS=
```

`.env`는 Git에 커밋하지 마세요.

`ADMIN_KEY`를 설정하면 파일 목록 조회, 업로드, 삭제 및 YouTube 가져오기에 관리자 키가 필요합니다.

## Caddy

저장소의 `Caddyfile`을 사용합니다.

```text
redplane.kro.kr {
    encode gzip
    reverse_proxy 127.0.0.1:3000
}
```

공유기에서는 다음 포트를 NAS PC로 전달합니다.

```text
TCP 80  -> 192.168.0.175:80
TCP 443 -> 192.168.0.175:443
```

## API

- `GET /api/config` 서버 설정
- `GET /api/files` 파일 목록
- `POST /api/upload` 파일 업로드
- `POST /api/youtube/import` YouTube 가져오기 작업 시작
- `GET /api/youtube/jobs/:id` YouTube 작업 상태
- `GET /api/share/:id` 공개 공유 메타데이터
- `GET /f/:id` 공개 공유 페이지
- `GET /v/:id/:filename` 직접 미디어 스트리밍
- `GET /download/:id` 파일 다운로드
- `DELETE /api/files/:id` 파일 삭제
- `GET /api/health` 헬스 체크

## 데이터

실제 파일은 `uploads/`에 저장되며 Git에는 올라가지 않습니다. YouTube 임시 파일도 `uploads/.youtube-tmp/` 아래에 생성되고 작업 완료 후 정리됩니다.
