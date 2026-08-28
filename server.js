const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Load .env without an extra runtime dependency.
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index < 1) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!process.env[key]) process.env[key] = value;
  }
}

const express = require('express');
const multer = require('multer');

const app = express();
const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://redplane.kro.kr').replace(/\/$/, '');
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, 'uploads'));
const MAX_FILE_SIZE = Number.parseInt(process.env.MAX_FILE_SIZE || String(20 * 1024 * 1024 * 1024), 10);
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const STORAGE_LIMIT = Number.parseInt(process.env.STORAGE_LIMIT || '0', 10);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) return next();
  const key = req.get('x-admin-key') || '';
  if (key !== ADMIN_KEY) return res.status(401).json({ error: '관리자 인증이 필요합니다.' });
  next();
}

function sanitizeOriginalName(name) {
  const cleaned = String(name || 'file')
    .replace(/[\\/]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  return cleaned.slice(0, 240) || 'file';
}

function makeId() {
  return crypto.randomBytes(9).toString('base64url');
}

function parseStoredName(storedName) {
  const marker = storedName.indexOf('__');
  if (marker <= 0) return null;
  return { id: storedName.slice(0, marker), name: storedName.slice(marker + 2) };
}

function findStoredFile(id) {
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(id)) return null;
  const prefix = `${id}__`;
  const match = fs.readdirSync(UPLOAD_DIR, { withFileTypes: true })
    .find((entry) => entry.isFile() && entry.name.startsWith(prefix));
  return match ? path.join(UPLOAD_DIR, match.name) : null;
}

function getFiles() {
  return fs.readdirSync(UPLOAD_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const parsed = parseStoredName(entry.name);
      if (!parsed) return null;
      const fullPath = path.join(UPLOAD_DIR, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        id: parsed.id,
        name: parsed.name,
        size: stat.size,
        createdAt: stat.birthtime.toISOString(),
        updatedAt: stat.mtime.toISOString(),
        url: `${PUBLIC_URL}/f/${encodeURIComponent(parsed.id)}`
      };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

function totalBytes() {
  return getFiles().reduce((sum, file) => sum + file.size, 0);
}

function contentTypeFor(name) {
  const ext = path.extname(name).toLowerCase();
  const types = {
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogg': 'video/ogg', '.ogv': 'video/ogg', '.mov': 'video/quicktime',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
    '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json; charset=utf-8'
  };
  return types[ext] || 'application/octet-stream';
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, `${makeId()}__${sanitizeOriginalName(file.originalname)}`)
});

const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE, files: 1 } });

app.get('/api/config', (_req, res) => {
  res.json({ publicUrl: PUBLIC_URL, authRequired: Boolean(ADMIN_KEY), maxFileSize: MAX_FILE_SIZE, storageLimit: STORAGE_LIMIT });
});

app.get('/api/files', requireAdmin, (_req, res) => {
  const files = getFiles();
  const usedBytes = files.reduce((sum, file) => sum + file.size, 0);
  res.json({ files, usedBytes, totalFiles: files.length, storageLimit: STORAGE_LIMIT });
});

app.post('/api/upload', requireAdmin, (req, res) => {
  const currentUsed = totalBytes();
  upload.single('file')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `파일 크기 제한(${MAX_FILE_SIZE} bytes)을 초과했습니다.` });
      return res.status(400).json({ error: err.message || '업로드에 실패했습니다.' });
    }
    if (!req.file) return res.status(400).json({ error: '파일이 없습니다.' });
    if (STORAGE_LIMIT > 0 && currentUsed + req.file.size > STORAGE_LIMIT) {
      fs.unlink(req.file.path, () => {});
      return res.status(413).json({ error: '저장 공간이 부족합니다.' });
    }
    const id = req.file.filename.split('__')[0];
    res.status(201).json({ id, name: req.file.originalname, size: req.file.size, url: `${PUBLIC_URL}/f/${encodeURIComponent(id)}` });
  });
});

// Public share metadata. This endpoint is deliberately not protected by ADMIN_KEY.
app.get('/api/share/:id', (req, res) => {
  const filePath = findStoredFile(req.params.id);
  if (!filePath) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  const parsed = parseStoredName(path.basename(filePath));
  if (!parsed) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  const stat = fs.statSync(filePath);
  res.json({
    id: parsed.id,
    name: parsed.name,
    size: stat.size,
    updatedAt: stat.mtime.toISOString(),
    type: contentTypeFor(parsed.name),
    streamUrl: `/stream/${encodeURIComponent(parsed.id)}`,
    downloadUrl: `/download/${encodeURIComponent(parsed.id)}`,
    shareUrl: `${PUBLIC_URL}/f/${encodeURIComponent(parsed.id)}`
  });
});

// Public media endpoint with HTTP Range support so browsers can seek/stream large files.
app.get('/stream/:id', (req, res) => {
  const filePath = findStoredFile(req.params.id);
  if (!filePath) return res.status(404).send('파일을 찾을 수 없습니다.');
  const parsed = parseStoredName(path.basename(filePath));
  if (!parsed) return res.status(404).send('파일을 찾을 수 없습니다.');

  const stat = fs.statSync(filePath);
  const total = stat.size;
  const type = contentTypeFor(parsed.name);
  const range = req.headers.range;

  res.setHeader('Content-Type', type);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (!range) {
    res.setHeader('Content-Length', total);
    return fs.createReadStream(filePath).pipe(res);
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match) return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();

  let start = match[1] ? Number.parseInt(match[1], 10) : NaN;
  let end = match[2] ? Number.parseInt(match[2], 10) : NaN;

  if (Number.isNaN(start)) {
    const suffixLength = end;
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
    start = Math.max(total - suffixLength, 0);
    end = total - 1;
  } else if (Number.isNaN(end) || end >= total) {
    end = total - 1;
  }

  if (start < 0 || start >= total || end < start) return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();

  res.status(206);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  res.setHeader('Content-Length', end - start + 1);
  fs.createReadStream(filePath, { start, end }).pipe(res);
});

app.get('/download/:id', (req, res) => {
  const filePath = findStoredFile(req.params.id);
  if (!filePath) return res.status(404).send('파일을 찾을 수 없습니다.');
  const parsed = parseStoredName(path.basename(filePath));
  if (!parsed) return res.status(404).send('파일을 찾을 수 없습니다.');
  res.download(filePath, parsed.name);
});

// Public share page: opening /f/:id no longer starts a download.
app.get('/f/:id', (req, res) => {
  const filePath = findStoredFile(req.params.id);
  if (!filePath) return res.status(404).send('파일을 찾을 수 없습니다.');
  res.sendFile(path.join(__dirname, 'public', 'share.html'));
});

app.delete('/api/files/:id', requireAdmin, (req, res) => {
  const filePath = findStoredFile(req.params.id);
  if (!filePath) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  fs.unlink(filePath, (err) => {
    if (err) return res.status(500).json({ error: '파일 삭제에 실패했습니다.' });
    res.json({ ok: true });
  });
});

app.get('/api/health', (_req, res) => res.json({ ok: true, uptime: process.uptime() }));

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.use((err, _req, res, _next) => {
  console.error(err);
  if (!res.headersSent) res.status(500).json({ error: '서버 오류가 발생했습니다.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Redplane NAS listening on 0.0.0.0:${PORT}`);
  console.log(`Public URL: ${PUBLIC_URL}`);
});
