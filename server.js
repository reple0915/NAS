const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const UPLOAD_DIR = path.join(__dirname, 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const app = express();
// Caddy/Nginx 같은 리버스 프록시 뒤에서 HTTPS를 올바르게 인식하도록 설정
app.set('trust proxy', 1);
app.use(express.json());

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const id = crypto.randomBytes(6).toString('hex');
    const safeOriginal = file.originalname.replace(/[/\\]/g, '_');
    cb(null, `${id}__${safeOriginal}`);
  }
});

const upload = multer({ storage });
app.use(express.static(path.join(__dirname, 'public')));

function getPublicBaseUrl(req) {
  return PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}

function listFiles(req) {
  return fs.readdirSync(UPLOAD_DIR)
    .filter((name) => name.includes('__'))
    .map((name) => {
      const split = name.indexOf('__');
      const id = name.slice(0, split);
      const originalName = name.slice(split + 2);
      const stat = fs.statSync(path.join(UPLOAD_DIR, name));
      return {
        id,
        name: originalName,
        size: stat.size,
        updatedAt: stat.mtime.toISOString(),
        url: `${getPublicBaseUrl(req)}/f/${id}`
      };
    })
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

app.get('/api/files', (req, res) => {
  const files = listFiles(req);
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  res.json({ files, totalSize });
});

app.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '파일이 없습니다.' });
  }

  const id = req.file.filename.split('__')[0];
  const url = `${getPublicBaseUrl(req)}/f/${id}`;
  res.json({
    url,
    id,
    name: req.file.originalname,
    size: req.file.size
  });
});

app.get('/f/:id', (req, res) => {
  const { id } = req.params;
  const files = fs.readdirSync(UPLOAD_DIR);
  const match = files.find((f) => f.startsWith(id + '__'));
  if (!match) return res.status(404).send('파일을 찾을 수 없습니다.');

  const originalName = match.slice(id.length + 2);
  res.download(path.join(UPLOAD_DIR, match), originalName);
});

app.delete('/api/files/:id', (req, res) => {
  const { id } = req.params;
  const files = fs.readdirSync(UPLOAD_DIR);
  const match = files.find((f) => f.startsWith(id + '__'));

  if (!match) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  fs.unlinkSync(path.join(UPLOAD_DIR, match));
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`NAS 파일 서버 실행: http://0.0.0.0:${PORT}`);
  if (PUBLIC_URL) console.log(`공유 링크 기준 주소: ${PUBLIC_URL}`);
});
