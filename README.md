# Redplane NAS

`redplane.kro.kr`에서 사용할 수 있는 개인용 NAS / 파일 공유 서버입니다.

## 기능

- 파일 업로드
- 드래그 앤 드롭 업로드
- 업로드 진행률 표시
- 파일 검색
- 이름 / 크기 / 최근 수정순 정렬
- 파일 다운로드
- 공유 링크 복사
- 파일 삭제
- 저장 공간 사용량 표시
- 반응형 모바일 UI
- 선택적인 `ADMIN_KEY` 보호
- Caddy 리버스 프록시를 통한 HTTPS

## 구조

```text
Internet
  -> redplane.kro.kr:443
  -> Caddy
  -> 127.0.0.1:3000
  -> Node.js / Express
  -> uploads/
```

## 서버 실행

Node.js 18 이상이 필요합니다.

```bash
npm install
npm start
```

기본 포트는 `3000`입니다.

## 환경설정

`.env.example`을 복사해서 `.env`로 만들고 필요한 값을 설정합니다.

```text
PORT=3000
PUBLIC_URL=https://redplane.kro.kr
UPLOAD_DIR=./uploads
MAX_FILE_SIZE=21474836480
STORAGE_LIMIT=0
ADMIN_KEY=
```

`.env`는 Git에 커밋하지 마세요.

`ADMIN_KEY`를 설정하면 파일 목록 조회, 업로드, 삭제에 관리자 키가 필요합니다. 웹 페이지에서 한 번 입력하면 브라우저의 localStorage에 저장됩니다.

## Caddy

저장소의 `Caddyfile`을 Caddy 설정으로 사용합니다.

```text
redplane.kro.kr {
    encode gzip
    reverse_proxy 127.0.0.1:3000
}
```

공유기에서는 다음 포트를 NAS PC로 전달해야 합니다.

```text
TCP 80  -> 192.168.0.175:80
TCP 443 -> 192.168.0.175:443
```

Caddy가 80/443을 직접 받아 HTTPS 인증서를 자동으로 관리합니다.

## 데이터

실제 업로드 파일은 `uploads/`에 저장됩니다. 이 디렉터리는 Git에 올라가지 않도록 `.gitignore`에 등록되어 있습니다.

## API

- `GET /api/config` 서버 공개 설정 조회
- `GET /api/files` 파일 목록
- `POST /api/upload` 파일 업로드 (`multipart/form-data`, field: `file`)
- `GET /f/:id` 공유/다운로드 링크
- `DELETE /api/files/:id` 파일 삭제
- `GET /api/health` 헬스 체크
