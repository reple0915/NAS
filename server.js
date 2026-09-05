const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');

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

const app = express();
const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://redplane.kro.kr').replace(/\/$/, '');
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, 'uploads'));
const TEMP_DIR = path.join(UPLOAD_DIR, '.youtube-tmp');
const MAX_FILE_SIZE = Number.parseInt(process.env.MAX_FILE_SIZE || String(20 * 1024 * 1024 * 1024), 10);
const STORAGE_LIMIT = Number.parseInt(process.env.STORAGE_LIMIT || '0', 10);
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const LOGIN_USER = process.env.LOGIN_USER || 'kmin0915';
// 비밀번호는 평문으로 저장하지 않고 bcrypt 해시로 저장/비교함. (cost factor 12: 시도당 연산 시간을 늘려 무차별 대입 공격을 어렵게 함)
// 기본값은 '@kmin0915'의 해시. .env에 LOGIN_PASS_HASH를 넣으면 그 값을 우선 사용함.
// 새 해시 생성 방법: node -e "console.log(require('bcryptjs').hashSync('새비밀번호',12))"
const DEFAULT_LOGIN_PASS_HASH = '$2b$12$Vl.n6Ve9/JEg9x3KNleKbub8NYmqAQhGWVaYm5KHvooPdIA/RUoWy';
const LOGIN_PASS_HASH = process.env.LOGIN_PASS_HASH || DEFAULT_LOGIN_PASS_HASH;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_NAME = 'nas_session';
const YTDLP_BIN = process.env.YTDLP_BIN || (process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const FFMPEG_BIN = process.env.FFMPEG_BIN || 'ffmpeg';
// yt-dlp의 --ffmpeg-location은 버전에 따라 "실행 파일 경로" 또는 "실행 파일이 있는 폴더"를 요구함.
// 절대/상대 경로로 지정된 경우(파일명이 아닌 경로 구분자가 포함된 경우) 폴더 경로를 넘겨 호환성을 높임.
const FFMPEG_LOCATION = (FFMPEG_BIN.includes('/') || FFMPEG_BIN.includes('\\')) ? path.dirname(FFMPEG_BIN) : FFMPEG_BIN;
// ffprobe는 보통 ffmpeg와 같은 폴더에 있음. FFMPEG_BIN이 경로를 포함하면 같은 폴더에서 ffprobe를 찾음.
const FFPROBE_BIN = process.env.FFPROBE_BIN || ((FFMPEG_BIN.includes('/') || FFMPEG_BIN.includes('\\'))
  ? path.join(path.dirname(FFMPEG_BIN), path.basename(FFMPEG_BIN).replace(/ffmpeg/i, 'ffprobe'))
  : 'ffprobe');
const YOUTUBE_COOKIES_FILE = process.env.YOUTUBE_COOKIES_FILE || '';
const YOUTUBE_EXTRACTOR_ARGS = process.env.YOUTUBE_EXTRACTOR_ARGS || '';
const MAX_YOUTUBE_JOBS = Math.max(1, Number.parseInt(process.env.MAX_YOUTUBE_JOBS || '1', 10));
const JOB_TTL_MS = 60 * 60 * 1000;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(TEMP_DIR, { recursive: true });
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// --- 보안 헤더 (#17) ---
app.use((req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy','geolocation=(), microphone=(), camera=()');
  if(req.secure) res.setHeader('Strict-Transport-Security','max-age=15552000; includeSubDomains');
  // 이 앱은 인라인 <script>를 쓰는 단일 페이지들이라 script-src에 unsafe-inline이 필요함.
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; media-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  next();
});

// --- 간단한 인메모리 Rate limiting (#11) ---
function makeRateLimiter(windowMs,max){
  const hits=new Map();
  setInterval(()=>{const now=Date.now();for(const[k,v]of hits)if(now-v.start>windowMs)hits.delete(k)},windowMs).unref();
  return (req,res,next)=>{
    const key=req.ip||'unknown', now=Date.now();
    let rec=hits.get(key);
    if(!rec||now-rec.start>windowMs){rec={start:now,count:0};hits.set(key,rec)}
    rec.count++;
    if(rec.count>max)return res.status(429).json({error:'요청이 너무 많습니다. 잠시 후 다시 시도하세요.'});
    next();
  };
}
const loginLimiter=makeRateLimiter(15*60*1000,10); // 로그인 시도: 15분당 10회
const apiLimiter=makeRateLimiter(60*1000,120); // 일반 API: 분당 120회
app.use('/api/',apiLimiter);

// --- 로그인 전용 지수 백오프 잠금 ---
// 5회 연속 실패부터 IP를 잠그고, 실패할수록 잠금 시간이
// 10분 -> 30분 -> 1시간 -> 10시간 -> 1일 -> 1개월 -> 1년 -> 10년 순으로 늘어남.
// 로그인에 성공하면 즉시 초기화됨. 서버 재시작 후에도 유지되도록 파일에 저장함.
const LOCKOUT_STAGES_SEC = [
  10*60,           // 10분
  30*60,           // 30분
  60*60,           // 1시간
  10*60*60,        // 10시간
  24*60*60,        // 1일
  30*24*60*60,     // 1개월(30일)
  365*24*60*60,    // 1년
  10*365*24*60*60, // 10년
];
const LOGIN_FAILURES_FILE = path.join(__dirname, '.login-failures.json');
let loginFailures = new Map();
(function loadLoginFailures(){
  try{
    if(fs.existsSync(LOGIN_FAILURES_FILE)){
      const raw = JSON.parse(fs.readFileSync(LOGIN_FAILURES_FILE,'utf8'));
      loginFailures = new Map(Object.entries(raw));
    }
  }catch(e){ console.warn('[WARN] 로그인 잠금 기록을 불러오지 못했습니다:', e.message); }
})();
let saveLoginFailuresTimer=null;
function saveLoginFailures(){
  clearTimeout(saveLoginFailuresTimer);
  saveLoginFailuresTimer=setTimeout(()=>{
    try{ fs.writeFileSync(LOGIN_FAILURES_FILE, JSON.stringify(Object.fromEntries(loginFailures))); }
    catch(e){ console.warn('[WARN] 로그인 잠금 기록 저장 실패:', e.message); }
  },100);
}
setInterval(()=>{
  const now=Date.now(); let changed=false;
  for(const[k,v]of loginFailures){
    // 잠금이 끝났고(lockedUntil 지남) 1일 이상 추가 시도가 없었던 기록만 정리함.
    // (긴 잠금 기간 동안은 절대 지우지 않음)
    if(v.lockedUntil<now && now-v.lastAt>24*60*60*1000){ loginFailures.delete(k); changed=true; }
  }
  if(changed) saveLoginFailures();
},60*60*1000).unref();
function loginBruteForceGuard(req,res,next){
  const key=req.ip||'unknown', rec=loginFailures.get(key);
  if(rec&&rec.lockedUntil&&Date.now()<rec.lockedUntil){
    const waitSec=Math.ceil((rec.lockedUntil-Date.now())/1000);
    return res.status(429).json({error:`로그인 실패 횟수가 많아 잠시 잠겼습니다. ${formatWait(waitSec)} 후 다시 시도하세요.`});
  }
  next();
}
function formatWait(sec){
  if(sec<60)return `${sec}초`;
  if(sec<3600)return `${Math.ceil(sec/60)}분`;
  if(sec<86400)return `${Math.ceil(sec/3600)}시간`;
  if(sec<86400*30)return `${Math.ceil(sec/86400)}일`;
  if(sec<86400*365)return `약 ${Math.ceil(sec/(86400*30))}개월`;
  return `약 ${Math.ceil(sec/(86400*365))}년`;
}
function recordLoginResult(req,success){
  const key=req.ip||'unknown';
  if(success){ if(loginFailures.delete(key))saveLoginFailures(); return }
  const rec=loginFailures.get(key)||{count:0,lockedUntil:0,lastAt:0};
  rec.count++; rec.lastAt=Date.now();
  if(rec.count>=5){
    const stageIndex=Math.min(rec.count-5,LOCKOUT_STAGES_SEC.length-1);
    rec.lockedUntil=Date.now()+LOCKOUT_STAGES_SEC[stageIndex]*1000;
  }
  loginFailures.set(key,rec);
  saveLoginFailures();
}

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) return next();
  if ((req.get('x-admin-key') || '') !== ADMIN_KEY) return res.status(401).json({ error: '관리자 인증이 필요합니다.' });
  next();
}

// --- 로그인 세션 (외부 의존성 없이 서명된 쿠키 사용) ---
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function sign(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value).digest('base64url');
}
function makeSessionToken(username) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Date.now() + SESSION_MAX_AGE_MS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}
function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  let expected;
  try { expected = sign(payload); } catch { return null; }
  if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
  if (!data || typeof data.exp !== 'number' || Date.now() > data.exp) return null;
  return data;
}
function requireLogin(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[COOKIE_NAME]);
  if (!session) {
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: '로그인이 필요합니다.' });
    return res.redirect('/login');
  }
  next();
}
function sanitizeName(name) {
  return (String(name || 'file').replace(/[\\/]/g, '_').replace(/[<>:"|?*\u0000-\u001f\u007f]/g, '').trim().slice(0, 180) || 'file');
}
function makeId() { return crypto.randomBytes(12).toString('base64url'); }
function parseStoredName(name) { const i = name.indexOf('__'); return i <= 0 ? null : { id: name.slice(0, i), originalName: name.slice(i + 2) }; }
function findFile(id) {
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(id)) return null;
  const prefix = `${id}__`;
  const e = fs.readdirSync(UPLOAD_DIR, { withFileTypes: true }).find(x => x.isFile() && x.name.startsWith(prefix));
  return e ? path.join(UPLOAD_DIR, e.name) : null;
}
function contentType(name) {
  const ext = path.extname(name).toLowerCase();
  return ({
    '.mp4':'video/mp4','.webm':'video/webm','.ogv':'video/ogg','.ogg':'video/ogg','.mov':'video/quicktime',
    '.mp3':'audio/mpeg','.wav':'audio/wav','.m4a':'audio/mp4','.aac':'audio/aac','.flac':'audio/flac',
    '.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif','.webp':'image/webp','.svg':'image/svg+xml',
    '.pdf':'application/pdf','.txt':'text/plain; charset=utf-8','.json':'application/json; charset=utf-8'
  })[ext] || 'application/octet-stream';
}
function makeFileRecord(id, name, stat) {
  const i = encodeURIComponent(id), n = encodeURIComponent(name);
  return { id, name, size: stat.size, createdAt: stat.birthtime.toISOString(), updatedAt: stat.mtime.toISOString(), shareUrl:`${PUBLIC_URL}/f/${i}`, vrchatUrl:`${PUBLIC_URL}/v/${i}/${n}`, downloadUrl:`${PUBLIC_URL}/download/${i}` };
}
function listFiles() {
  return fs.readdirSync(UPLOAD_DIR, { withFileTypes:true }).filter(e=>e.isFile()).map(e=>{
    const p=parseStoredName(e.name); if(!p) return null;
    const fp=path.join(UPLOAD_DIR,e.name); return makeFileRecord(p.id,p.originalName,fs.statSync(fp));
  }).filter(Boolean).sort((a,b)=>new Date(b.updatedAt)-new Date(a.updatedAt));
}
function totalBytes(){ return listFiles().reduce((s,f)=>s+f.size,0); }

const storage=multer.diskStorage({ destination:(_r,_f,cb)=>cb(null,UPLOAD_DIR), filename:(_r,f,cb)=>cb(null,`${makeId()}__${sanitizeName(f.originalname)}`) });
// 업로드 가능한 파일 형식에 제한을 두지 않음 (fileFilter 미설정) — 모든 확장자 업로드 가능.
const upload=multer({ storage, limits:{fileSize:MAX_FILE_SIZE,files:1} });

function serveMedia(req,res,id){
  const fp=findFile(id); if(!fp) return res.status(404).send('파일을 찾을 수 없습니다.');
  const p=parseStoredName(path.basename(fp)); let stat; try{stat=fs.statSync(fp)}catch{return res.status(404).end()}
  const total=stat.size, type=contentType(p.originalName), range=req.headers.range;
  res.setHeader('Content-Type',type); res.setHeader('Accept-Ranges','bytes'); res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Cross-Origin-Resource-Policy','cross-origin'); res.setHeader('X-Content-Type-Options','nosniff'); res.setHeader('Cache-Control','public, max-age=3600');
  if(!range){res.setHeader('Content-Length',total); if(req.method==='HEAD') return res.end(); return fs.createReadStream(fp).pipe(res)}
  const m=/^bytes=(\d*)-(\d*)$/.exec(range); if(!m) return res.status(416).setHeader('Content-Range',`bytes */${total}`).end();
  let start=m[1]?Number.parseInt(m[1],10):NaN, end=m[2]?Number.parseInt(m[2],10):NaN;
  if(Number.isNaN(start)){const suffix=end;if(!Number.isFinite(suffix)||suffix<=0)return res.status(416).setHeader('Content-Range',`bytes */${total}`).end();start=Math.max(total-suffix,0);end=total-1}else if(Number.isNaN(end)||end>=total)end=total-1;
  if(start<0||start>=total||end<start)return res.status(416).setHeader('Content-Range',`bytes */${total}`).end();
  res.status(206); res.setHeader('Content-Range',`bytes ${start}-${end}/${total}`); res.setHeader('Content-Length',end-start+1); if(req.method==='HEAD')return res.end(); fs.createReadStream(fp,{start,end}).pipe(res);
}

const jobs=new Map(); let runningJobs=0;
function parseProgress(line,job){
  const m=/^\[download\]\s+(.+?)\|(.+?)\|(.+?)\|(.+?)\|(.+?)\s*$/.exec(line.trim()); if(!m)return;
  const pct=Number.parseFloat(m[1].replace('%','').replace(',','.')), dl=Number(m[2]), total=Number(m[3]);
  if(Number.isFinite(pct))job.percent=pct; if(Number.isFinite(dl))job.downloaded=dl; if(Number.isFinite(total))job.total=total; job.speed=m[4].trim(); job.eta=m[5].trim(); job.updatedAt=Date.now();
}
function cleanupTemp(jobId){for(const e of fs.readdirSync(TEMP_DIR,{withFileTypes:true})){if(e.isFile()&&e.name.startsWith(`${jobId}.`)){try{fs.unlinkSync(path.join(TEMP_DIR,e.name))}catch{}}}}
function finishJob(job,ok,error){if(job.status==='completed'||job.status==='failed')return;runningJobs=Math.max(0,runningJobs-1);job.status=ok?'completed':'failed';job.percent=ok?100:job.percent;job.error=error||null;job.finishedAt=Date.now();job.updatedAt=Date.now();job.pid=null;}
function buildArgs(url,tempBase){
  const a=['--no-playlist','--newline','--progress','--progress-template','[download] %(progress._percent_str)s|%(progress._downloaded_bytes)s|%(progress.total_bytes)s|%(progress.speed)s|%(progress.eta)s','--ffmpeg-location',FFMPEG_LOCATION,'-f','bv*+ba/b','--merge-output-format','mp4','--windows-filenames','--no-part','-o',`${tempBase}.%(ext)s`,url];
  if(YOUTUBE_COOKIES_FILE)a.splice(a.length-1,0,'--cookies',YOUTUBE_COOKIES_FILE); if(YOUTUBE_EXTRACTOR_ARGS)a.splice(a.length-1,0,'--extractor-args',YOUTUBE_EXTRACTOR_ARGS); return a;
}
function probeHasStream(file,streamType){
  const res=spawnSync(FFPROBE_BIN,['-v','error','-select_streams',streamType[0]+':0','-show_entries','stream=index','-of','csv=p=0',file],{windowsHide:true});
  return res.status===0 && res.stdout && res.stdout.toString().trim().length>0;
}
function mergeIfSplit(job,candidates){
  // yt-dlp가 ffmpeg 병합에 실패하면 비디오 전용/오디오 전용 스트림이 분리된 채로 남을 수 있음.
  // 확장자로 추측하지 않고 ffprobe로 실제 스트림 종류를 확인해서 정확히 판별한 뒤, 필요하면 서버가 직접 병합함.
  if(candidates.length<2)return null;
  const info=candidates.map(p=>({p,hasVideo:probeHasStream(p,'video'),hasAudio:probeHasStream(p,'audio')}));
  const complete=info.find(i=>i.hasVideo&&i.hasAudio);
  if(complete)return complete.p; // 이미 영상+오디오가 다 있는 파일이 존재함 (다른 파일은 부산물)
  const videoOnly=info.find(i=>i.hasVideo&&!i.hasAudio);
  const audioOnly=info.find(i=>i.hasAudio&&!i.hasVideo);
  if(!videoOnly||!audioOnly)return null;
  const mergedPath=path.join(TEMP_DIR,`${job.id}.merged.mp4`);
  const args=['-y','-i',videoOnly.p,'-i',audioOnly.p,'-c:v','copy','-c:a','aac','-map','0:v:0','-map','1:a:0',mergedPath];
  const res=spawnSync(FFMPEG_BIN,args,{cwd:__dirname,windowsHide:true});
  if(res.status===0&&fs.existsSync(mergedPath))return mergedPath;
  try{fs.unlinkSync(mergedPath)}catch{}
  return null;
}
function startJob(job){
  runningJobs++; job.status='downloading'; job.phase='YouTube 다운로드 중'; job.startedAt=Date.now();
  const tempBase=path.join(TEMP_DIR,job.id); const child=spawn(YTDLP_BIN,buildArgs(job.url,tempBase),{cwd:__dirname,windowsHide:true}); job.pid=child.pid||null; let out='',err='';
  const handle=chunk=>{out+=chunk.toString();const lines=out.split(/\r?\n/);out=lines.pop()||'';for(const l of lines)parseProgress(l,job)};
  child.stdout.on('data',handle); child.stderr.on('data',chunk=>{err+=chunk.toString();const lines=chunk.toString().split(/\r?\n/);for(const l of lines)parseProgress(l,job);});
  child.on('error',e=>{finishJob(job,false,`yt-dlp 실행 실패: ${e.message}`);cleanupTemp(job.id);pumpQueue()});
  child.on('close',code=>{
    if(job.status==='failed'||job.status==='completed')return;
    if(code!==0){finishJob(job,false,err.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ')||`yt-dlp 종료 코드 ${code}`);cleanupTemp(job.id);pumpQueue();return}
    const candidates=fs.readdirSync(TEMP_DIR,{withFileTypes:true}).filter(e=>e.isFile()&&e.name.startsWith(`${job.id}.`)).map(e=>path.join(TEMP_DIR,e.name)).filter(p=>!p.endsWith('.part'));
    if(!candidates.length){finishJob(job,false,'다운로드된 파일을 찾지 못했습니다.');pumpQueue();return}
    const merged=mergeIfSplit(job,candidates);
    const source=merged||candidates.find(p=>p.toLowerCase().endsWith('.mp4'))||candidates[0], ext=path.extname(source).toLowerCase()||'.mp4', finalId=makeId(), base=sanitizeName(job.title||path.basename(source,ext)||'youtube-video'), finalPath=path.join(UPLOAD_DIR,`${finalId}__${base}${ext}`);
    try{if(STORAGE_LIMIT>0&&totalBytes()+fs.statSync(source).size>STORAGE_LIMIT)throw new Error('저장 공간이 부족합니다.');fs.renameSync(source,finalPath);job.result=makeFileRecord(finalId,`${base}${ext}`,fs.statSync(finalPath));finishJob(job,true)}catch(e){finishJob(job,false,e.message)}finally{cleanupTemp(job.id);pumpQueue()}
  });
}
function pumpQueue(){while(runningJobs<MAX_YOUTUBE_JOBS){const next=[...jobs.values()].find(j=>j.status==='queued');if(!next)break;startJob(next)}}
setInterval(()=>{const now=Date.now();for(const[id,j]of jobs)if((j.status==='completed'||j.status==='failed')&&now-j.updatedAt>JOB_TTL_MS)jobs.delete(id);pumpQueue()},30000).unref();

app.post('/api/login',loginLimiter,loginBruteForceGuard,(req,res)=>{
  const { username, password } = req.body || {};
  const userOk = String(username||'') === LOGIN_USER;
  const passOk = bcrypt.compareSync(String(password||''), LOGIN_PASS_HASH);
  if (!userOk || !passOk) {
    recordLoginResult(req,false);
    return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  }
  recordLoginResult(req,true);
  const token = makeSessionToken(username);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${Math.floor(SESSION_MAX_AGE_MS/1000)}; SameSite=Strict${req.secure?'; Secure':''}`);
  res.json({ ok: true });
});
app.post('/api/logout',(req,res)=>{
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Strict${req.secure?'; Secure':''}`);
  res.json({ ok: true });
});
app.get('/login',(req,res)=>{
  const cookies = parseCookies(req.headers.cookie);
  if (verifySessionToken(cookies[COOKIE_NAME])) return res.redirect('/');
  res.sendFile(path.join(__dirname,'public','login.html'));
});
app.get('/api/config',(_r,res)=>res.json({publicUrl:PUBLIC_URL,authRequired:Boolean(ADMIN_KEY),maxFileSize:MAX_FILE_SIZE,storageLimit:STORAGE_LIMIT,youtubeImport:true}));
app.get('/api/files',requireLogin,requireAdmin,(_r,res)=>{const files=listFiles();res.json({files,totalFiles:files.length,usedBytes:files.reduce((s,f)=>s+f.size,0),storageLimit:STORAGE_LIMIT})});
app.post('/api/upload',requireLogin,requireAdmin,(req,res)=>{const before=totalBytes();upload.single('file')(req,res,err=>{if(err){if(err.code==='LIMIT_FILE_SIZE')return res.status(413).json({error:'파일 크기 제한을 초과했습니다.'});return res.status(400).json({error:err.message||'업로드에 실패했습니다.'})}if(!req.file)return res.status(400).json({error:'파일이 없습니다.'});if(STORAGE_LIMIT>0&&before+req.file.size>STORAGE_LIMIT)return fs.unlink(req.file.path,()=>res.status(413).json({error:'저장 공간이 부족합니다.'}));res.status(201).json(makeFileRecord(req.file.filename.split('__')[0],req.file.originalname,fs.statSync(req.file.path)))})});
app.post('/api/youtube/import',requireLogin,requireAdmin,(req,res)=>{const url=String(req.body?.url||'').trim();if(!/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(url))return res.status(400).json({error:'올바른 YouTube URL을 입력하세요.'});const queued=[...jobs.values()].filter(j=>j.status==='queued'||j.status==='downloading').length;if(queued>=MAX_YOUTUBE_JOBS+4)return res.status(429).json({error:'가져오기 작업이 너무 많이 대기 중입니다.'});const job={id:makeId(),url,status:'queued',phase:'대기 중',percent:0,downloaded:0,total:0,speed:'',eta:'',title:'',error:null,result:null,createdAt:Date.now(),updatedAt:Date.now(),pid:null};jobs.set(job.id,job);pumpQueue();res.status(202).json({jobId:job.id,status:job.status})});
app.get('/api/youtube/jobs/:id',requireLogin,requireAdmin,(req,res)=>{const j=jobs.get(req.params.id);if(!j)return res.status(404).json({error:'가져오기 작업을 찾을 수 없습니다.'});res.json({id:j.id,status:j.status,phase:j.phase,percent:j.percent,downloaded:j.downloaded,total:j.total,speed:j.speed,eta:j.eta,error:j.error,result:j.result})});
app.get('/api/share/:id',(req,res)=>{const fp=findFile(req.params.id);if(!fp)return res.status(404).json({error:'파일을 찾을 수 없습니다.'});const p=parseStoredName(path.basename(fp)),s=fs.statSync(fp),id=encodeURIComponent(p.id),n=encodeURIComponent(p.originalName);res.json({id:p.id,name:p.originalName,size:s.size,updatedAt:s.mtime.toISOString(),type:contentType(p.originalName),streamUrl:`${PUBLIC_URL}/v/${id}/${n}`,vrchatUrl:`${PUBLIC_URL}/v/${id}/${n}`,downloadUrl:`${PUBLIC_URL}/download/${id}`,shareUrl:`${PUBLIC_URL}/f/${id}`})});
app.get('/v/:id/:filename',(req,res)=>serveMedia(req,res,req.params.id));app.head('/v/:id/:filename',(req,res)=>serveMedia(req,res,req.params.id));
app.get('/stream/:id',(req,res)=>serveMedia(req,res,req.params.id));app.head('/stream/:id',(req,res)=>serveMedia(req,res,req.params.id));
app.get('/download/:id',(req,res)=>{const fp=findFile(req.params.id);if(!fp)return res.status(404).send('파일을 찾을 수 없습니다.');const p=parseStoredName(path.basename(fp));res.download(fp,p.originalName)});
app.get('/f/:id',(req,res)=>{if(!findFile(req.params.id))return res.status(404).send('파일을 찾을 수 없습니다.');res.sendFile(path.join(__dirname,'public','share.html'))});
app.delete('/api/files/:id',requireLogin,requireAdmin,(req,res)=>{const fp=findFile(req.params.id);if(!fp)return res.status(404).json({error:'파일을 찾을 수 없습니다.'});fs.unlink(fp,e=>e?res.status(500).json({error:'파일 삭제에 실패했습니다.'}):res.json({ok:true}))});
app.get('/api/health',(_r,res)=>res.json({ok:true,uptime:process.uptime()}));
app.get('/',requireLogin,(_r,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.get('/index.html',requireLogin,(_r,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.use(express.static(path.join(__dirname,'public'),{extensions:['html'],index:false}));
app.use((err,_req,res,_next)=>{console.error(err);if(!res.headersSent)res.status(500).json({error:'서버 오류가 발생했습니다.'})});
app.listen(PORT,'0.0.0.0',()=>{
  console.log(`YouTube Link Converter listening on 0.0.0.0:${PORT}`);
  console.log(`Public URL: ${PUBLIC_URL}`);
  console.log(`YouTube importer: ${YTDLP_BIN}`);
  const ffCheck=spawnSync(FFMPEG_BIN,['-version'],{windowsHide:true});
  if(ffCheck.error||ffCheck.status!==0){
    console.warn(`[WARN] ffmpeg를 실행할 수 없습니다 (FFMPEG_BIN=${FFMPEG_BIN}). YouTube 가져오기 시 영상에 소리가 없을 수 있습니다. .env의 FFMPEG_BIN 경로를 확인하세요.`);
  }else{
    console.log(`ffmpeg OK: ${FFMPEG_BIN}`);
  }
  const fpCheck=spawnSync(FFPROBE_BIN,['-version'],{windowsHide:true});
  if(fpCheck.error||fpCheck.status!==0){
    console.warn(`[WARN] ffprobe를 실행할 수 없습니다 (FFPROBE_BIN=${FFPROBE_BIN}). 영상/오디오 분리 여부를 판별하지 못해 병합 복구 기능이 동작하지 않을 수 있습니다.`);
  }else{
    console.log(`ffprobe OK: ${FFPROBE_BIN}`);
  }
});
