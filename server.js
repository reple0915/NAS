const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const express = require('express');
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
const YTDLP_BIN = process.env.YTDLP_BIN || (process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const FFMPEG_BIN = process.env.FFMPEG_BIN || 'ffmpeg';
const YOUTUBE_COOKIES_FILE = process.env.YOUTUBE_COOKIES_FILE || '';
const YOUTUBE_EXTRACTOR_ARGS = process.env.YOUTUBE_EXTRACTOR_ARGS || '';
const MAX_YOUTUBE_JOBS = Math.max(1, Number.parseInt(process.env.MAX_YOUTUBE_JOBS || '1', 10));
const JOB_TTL_MS = 60 * 60 * 1000;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(TEMP_DIR, { recursive: true });
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) return next();
  if ((req.get('x-admin-key') || '') !== ADMIN_KEY) return res.status(401).json({ error: '관리자 인증이 필요합니다.' });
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
  const a=['--no-playlist','--newline','--progress','--progress-template','[download] %(progress._percent_str)s|%(progress._downloaded_bytes)s|%(progress.total_bytes)s|%(progress.speed)s|%(progress.eta)s','--ffmpeg-location',FFMPEG_BIN,'-f','bv*+ba/b','--merge-output-format','mp4','--windows-filenames','--no-part','-o',`${tempBase}.%(ext)s`,url];
  if(YOUTUBE_COOKIES_FILE)a.splice(a.length-1,0,'--cookies',YOUTUBE_COOKIES_FILE); if(YOUTUBE_EXTRACTOR_ARGS)a.splice(a.length-1,0,'--extractor-args',YOUTUBE_EXTRACTOR_ARGS); return a;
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
    const source=candidates.find(p=>p.toLowerCase().endsWith('.mp4'))||candidates[0], ext=path.extname(source).toLowerCase()||'.mp4', finalId=makeId(), base=sanitizeName(job.title||path.basename(source,ext)||'youtube-video'), finalPath=path.join(UPLOAD_DIR,`${finalId}__${base}${ext}`);
    try{if(STORAGE_LIMIT>0&&totalBytes()+fs.statSync(source).size>STORAGE_LIMIT)throw new Error('저장 공간이 부족합니다.');fs.renameSync(source,finalPath);job.result=makeFileRecord(finalId,`${base}${ext}`,fs.statSync(finalPath));finishJob(job,true)}catch(e){finishJob(job,false,e.message)}finally{cleanupTemp(job.id);pumpQueue()}
  });
}
function pumpQueue(){while(runningJobs<MAX_YOUTUBE_JOBS){const next=[...jobs.values()].find(j=>j.status==='queued');if(!next)break;startJob(next)}}
setInterval(()=>{const now=Date.now();for(const[id,j]of jobs)if((j.status==='completed'||j.status==='failed')&&now-j.updatedAt>JOB_TTL_MS)jobs.delete(id);pumpQueue()},30000).unref();

app.get('/api/config',(_r,res)=>res.json({publicUrl:PUBLIC_URL,authRequired:Boolean(ADMIN_KEY),maxFileSize:MAX_FILE_SIZE,storageLimit:STORAGE_LIMIT,youtubeImport:true}));
app.get('/api/files',requireAdmin,(_r,res)=>{const files=listFiles();res.json({files,totalFiles:files.length,usedBytes:files.reduce((s,f)=>s+f.size,0),storageLimit:STORAGE_LIMIT})});
app.post('/api/upload',requireAdmin,(req,res)=>{const before=totalBytes();upload.single('file')(req,res,err=>{if(err){if(err.code==='LIMIT_FILE_SIZE')return res.status(413).json({error:'파일 크기 제한을 초과했습니다.'});return res.status(400).json({error:err.message||'업로드에 실패했습니다.'})}if(!req.file)return res.status(400).json({error:'파일이 없습니다.'});if(STORAGE_LIMIT>0&&before+req.file.size>STORAGE_LIMIT)return fs.unlink(req.file.path,()=>res.status(413).json({error:'저장 공간이 부족합니다.'}));res.status(201).json(makeFileRecord(req.file.filename.split('__')[0],req.file.originalname,fs.statSync(req.file.path)))})});
app.post('/api/youtube/import',requireAdmin,(req,res)=>{const url=String(req.body?.url||'').trim();if(!/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(url))return res.status(400).json({error:'올바른 YouTube URL을 입력하세요.'});const queued=[...jobs.values()].filter(j=>j.status==='queued'||j.status==='downloading').length;if(queued>=MAX_YOUTUBE_JOBS+4)return res.status(429).json({error:'가져오기 작업이 너무 많이 대기 중입니다.'});const job={id:makeId(),url,status:'queued',phase:'대기 중',percent:0,downloaded:0,total:0,speed:'',eta:'',title:'',error:null,result:null,createdAt:Date.now(),updatedAt:Date.now(),pid:null};jobs.set(job.id,job);pumpQueue();res.status(202).json({jobId:job.id,status:job.status})});
app.get('/api/youtube/jobs/:id',requireAdmin,(req,res)=>{const j=jobs.get(req.params.id);if(!j)return res.status(404).json({error:'가져오기 작업을 찾을 수 없습니다.'});res.json({id:j.id,status:j.status,phase:j.phase,percent:j.percent,downloaded:j.downloaded,total:j.total,speed:j.speed,eta:j.eta,error:j.error,result:j.result})});
app.get('/api/share/:id',(req,res)=>{const fp=findFile(req.params.id);if(!fp)return res.status(404).json({error:'파일을 찾을 수 없습니다.'});const p=parseStoredName(path.basename(fp)),s=fs.statSync(fp),id=encodeURIComponent(p.id),n=encodeURIComponent(p.originalName);res.json({id:p.id,name:p.originalName,size:s.size,updatedAt:s.mtime.toISOString(),type:contentType(p.originalName),streamUrl:`${PUBLIC_URL}/v/${id}/${n}`,vrchatUrl:`${PUBLIC_URL}/v/${id}/${n}`,downloadUrl:`${PUBLIC_URL}/download/${id}`,shareUrl:`${PUBLIC_URL}/f/${id}`})});
app.get('/v/:id/:filename',(req,res)=>serveMedia(req,res,req.params.id));app.head('/v/:id/:filename',(req,res)=>serveMedia(req,res,req.params.id));
app.get('/stream/:id',(req,res)=>serveMedia(req,res,req.params.id));app.head('/stream/:id',(req,res)=>serveMedia(req,res,req.params.id));
app.get('/download/:id',(req,res)=>{const fp=findFile(req.params.id);if(!fp)return res.status(404).send('파일을 찾을 수 없습니다.');const p=parseStoredName(path.basename(fp));res.download(fp,p.originalName)});
app.get('/f/:id',(req,res)=>{if(!findFile(req.params.id))return res.status(404).send('파일을 찾을 수 없습니다.');res.sendFile(path.join(__dirname,'public','share.html'))});
app.delete('/api/files/:id',requireAdmin,(req,res)=>{const fp=findFile(req.params.id);if(!fp)return res.status(404).json({error:'파일을 찾을 수 없습니다.'});fs.unlink(fp,e=>e?res.status(500).json({error:'파일 삭제에 실패했습니다.'}):res.json({ok:true}))});
app.get('/api/health',(_r,res)=>res.json({ok:true,uptime:process.uptime()}));
app.use(express.static(path.join(__dirname,'public'),{extensions:['html']}));
app.use((err,_req,res,_next)=>{console.error(err);if(!res.headersSent)res.status(500).json({error:'서버 오류가 발생했습니다.'})});
app.listen(PORT,'0.0.0.0',()=>{console.log(`Redplane NAS listening on 0.0.0.0:${PORT}`);console.log(`Public URL: ${PUBLIC_URL}`);console.log(`YouTube importer: ${YTDLP_BIN}`)});
