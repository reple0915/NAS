const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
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
const STORAGE_LIMIT = Number.parseInt(process.env.STORAGE_LIMIT || '0', 10);
const ADMIN_KEY = process.env.ADMIN_KEY || '';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) return next();
  if ((req.get('x-admin-key') || '') !== ADMIN_KEY) {
    return res.status(401).json({ error: '관리자 인증이 필요합니다.' });
  }
  next();
}

function sanitizeName(name) {
  const clean = String(name || 'file')
    .replace(/[\\/]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 240);
  return clean || 'file';
}

function makeId() {
  return crypto.randomBytes(12).toString('base64url');
}

function parseStoredName(name) {
  const i = name.indexOf('__');
  if (i <= 0) return null;
  return { id: name.slice(0, i), originalName: name.slice(i + 2) };
}

function findFile(id) {
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(id)) return null;
  const prefix = `${id}__`;
  const entry = fs.readdirSync(UPLOAD_DIR, { withFileTypes: true })
    .find(e => e.isFile() && e.name.startsWith(prefix));
  return entry ? path.join(UPLOAD_DIR, entry.name) : null;
}

function contentType(name) {
  const ext = path.extname(name).toLowerCase();
  const types = {
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg', '.ogg': 'video/ogg', '.mov': 'video/quicktime',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8'
  };
  return types[ext] || 'application/octet-stream';
}

function listFiles() {
  return fs.readdirSync(UPLOAD_DIR, { withFileTypes: true })
    .filter(e => e.isFile())
    .map(e => {
      const parsed = parseStoredName(e.name);
      if (!parsed) return null;
      const filePath = path.join(UPLOAD_DIR, e.name);
      const stat = fs.statSync(filePath);
      const id = encodeURIComponent(parsed.id);
      const name = encodeURIComponent(parsed.originalName);
      return {
        id: parsed.id,
        name: parsed.originalName,
        size: stat.size,
        createdAt: stat.birthtime.toISOString(),
        updatedAt: stat.mtime.toISOString(),
        shareUrl: `${PUBLIC_URL}/f/${id}`,
        vrchatUrl: `${PUBLIC_URL}/v/${id}/${name}`,
        downloadUrl: `${PUBLIC_URL}/download/${id}`
      };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

function totalBytes() {
  return listFiles().reduce((sum, file) => sum + file.size, 0);
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, `${makeId()}__${sanitizeName(file.originalname)}`)
});
const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE, files: 1 } });

function serveMedia(req, res, id) {
  const filePath = findFile(id);
  if (!filePath) return res.status(404).send('파일을 찾을 수 없습니다.');
  const parsed = parseStoredName(path.basename(filePath));
  if (!parsed) return res.status(404).send('파일을 찾을 수 없습니다.');

  let stat;
  try { stat = fs.statSync(filePath); } catch { return res.status(404).send('파일을 찾을 수 없습니다.'); }

  const total = stat.size;
  const type = contentType(parsed.originalName);
  const range = req.headers.range;

  res.setHeader('Content-Type', type);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=3600');

  if (!range) {
    res.setHeader('Content-Length', total);
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(filePath).pipe(res);
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match) return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();

  let start = match[1] ? Number.parseInt(match[1], 10) : NaN;
  let end = match[2] ? Number.parseInt(match[2], 10) : NaN;

  if (Number.isNaN(start)) {
    const suffix = end;
    if (!Number.isFinite(suffix) || suffix <= 0) return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
    start = Math.max(total - suffix, 0);
    end = total - 1;
  } else if (Number.isNaN(end) || end >= total) {
    end = total - 1;
  }

  if (start < 0 || start >= total || end < start) return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();

  res.status(206);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  res.setHeader('Content-Length', end - start + 1);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath, { start, end }).pipe(res);
}

app.get('/api/config', (_req, res) => res.json({
  publicUrl: PUBLIC_URL,
  authRequired: Boolean(ADMIN_KEY),
  maxFileSize: MAX_FILE_SIZE,
  storageLimit: STORAGE_LIMIT
}));

app.get('/api/files', requireAdmin, (_req, res) => {
  const files = listFiles();
  res.json({
    files,
    totalFiles: files.length,
    usedBytes: files.reduce((sum, file) => sum + file.size, 0),
    storageLimit: STORAGE_LIMIT
  });
});

app.post('/api/upload', requireAdmin, (req, res) => {
  const before = totalBytes();
  upload.single('file')(req, res, err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: '파일 크기 제한을 초과했습니다.' });
      return res.status(400).json({ error: err.message || '업로드에 실패했습니다.' });
    }
    if (!req.file) return res.status(400).json({ error: '파일이 없습니다.' });
    if (STORAGE_LIMIT > 0 && before + req.file.size > STORAGE_LIMIT) {
      return fs.unlink(req.file.path, () => res.status(413).json({ error: '저장 공간이 부족합니다.' }));
    }

    const id = req.file.filename.split('__')[0];
    const encodedId = encodeURIComponent(id);
    const encodedName = encodeURIComponent(req.file.originalname);
    res.status(201).json({
      id,
      name: req.file.originalname,
      size: req.file.size,
      shareUrl: `${PUBLIC_URL}/f/${encodedId}`,
      vrchatUrl: `${PUBLIC_URL}/v/${encodedId}/${encodedName}`,
      downloadUrl: `${PUBLIC_URL}/download/${encodedId}`
    });
  });
});

app.get('/api/share/:id', (req, res) => {
  const filePath = findFile(req.params.id);
  if (!filePath) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  const parsed = parseStoredName(path.basename(filePath));
  const stat = fs.statSync(filePath);
  const encodedId = encodeURIComponent(parsed.id);
  const encodedName = encodeURIComponent(parsed.originalName);
  res.json({
    id: parsed.id,
    name: parsed.originalName,
    size: stat.size,
    updatedAt: stat.mtime.toISOString(),
    type: contentType(parsed.originalName),
    streamUrl: `${PUBLIC_URL}/v/${encodedId}/${encodedName}`,
    vrchatUrl: `${PUBLIC_URL}/v/${encodedId}/${encodedName}`,
    downloadUrl: `/download/${encodedId}`,
    shareUrl: `${PUBLIC_URL}/f/${encodedId}`
  });
});

app.get('/v/:id/:filename', (req, res) => serveMedia(req, res, req.params.id));
app.head('/v/:id/:filename', (req, res) => serveMedia(req, res, req.params.id));

app.get('/stream/:id', (req, res) => serveMedia(req, res, req.params.id));
app.head('/stream/:id', (req, res) => serveMedia(req, res, req.params.id));

app.get('/download/:id', (req, res) => {
  const filePath = findFile(req.params.id);
  if (!filePath) return res.status(404).send('파일을 찾을 수 없습니다.');
  const parsed = parseStoredName(path.basename(filePath));
  res.download(filePath, parsed.originalName);
});

app.get('/f/:id', (req, res) => {
  if (!findFile(req.params.id)) return res.status(404).send('파일을 찾을 수 없습니다.');
  res.sendFile(path.join(__dirname, 'public', 'share.html'));
});

app.delete('/api/files/:id', requireAdmin, (req, res) => {
  const filePath = findFile(req.params.id);
  if (!filePath) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  fs.unlink(filePath, err => {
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
