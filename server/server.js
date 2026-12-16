// ระบบหลังบ้าน "คุณภาพไซต์งาน"
// รันด้วย: node server.js   แล้วเปิด http://localhost:3000
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const driveExport = require('./drive-export');

const PORT = Number(process.env.PORT || 3000);
const BASE_DIR = process.pkg ? path.dirname(process.execPath) : __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(BASE_DIR, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- หมวดรูปภาพ ----------
const CATEGORIES = [
  { key: 'selfie', label: 'รูปตัวเองกับไซต์งาน', slots: 1, required: true },
  { key: 'front', label: '1. หน้าเป้าหมาย', slots: 3, required: true },
  { key: 'right', label: '2. ด้านขวาของเป้าหมาย', slots: 3, required: true },
  { key: 'left', label: '3. ด้านซ้ายของเป้าหมาย', slots: 3, required: true },
  { key: 'opposite', label: '4. ตรงข้ามเป้าหมาย', slots: 3, required: true },
  { key: 'soi_left', label: '5. ซอยด้านซ้าย', slots: 3, required: false },
  { key: 'soi_right', label: '6. ซอยด้านขวา', slots: 3, required: false },
  { key: 'stall', label: '7. แผงลอย', slots: 3, required: false },
  { key: 'market', label: '8. ตลาด', slots: 3, required: false },
];
const CAT_MAP = Object.fromEntries(CATEGORIES.map(c => [c.key, c]));

// ---------- ฐานข้อมูล (ไฟล์ JSON) ----------
function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(pw), salt, 64).toString('hex') };
}
function checkPassword(pw, user) {
  const { hash } = hashPassword(pw, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}
const newId = () => crypto.randomBytes(8).toString('hex');

let db;
if (fs.existsSync(DB_FILE)) {
  db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
} else {
  const { salt, hash } = hashPassword('admin1234');
  db = {
    users: [{ id: newId(), username: 'admin', name: 'ผู้ดูแลระบบ', role: 'admin', salt, hash, active: true, createdAt: new Date().toISOString() }],
    sessions: {},
    sites: [],
  };
}
function saveDb() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, DB_FILE);
}
db.settings = db.settings || { driveFolder: '' };
saveDb();

const publicUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role, active: u.active, createdAt: u.createdAt });

// ---------- แอป ----------
const app = express();
app.use(cors());
app.use(express.json({ limit: '30mb' }));

function getToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)sq_token=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
function auth(req, res, next) {
  const token = getToken(req);
  const s = token && db.sessions[token];
  const user = s && db.users.find(u => u.id === s.userId && u.active);
  if (!user) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
  req.user = user;
  next();
}
function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบ' });
  next();
}

app.get('/api/ping', (req, res) => res.json({ ok: true, app: 'site-quality' }));
app.get('/api/categories', (req, res) => res.json(CATEGORIES));

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = db.users.find(u => u.username.toLowerCase() === String(username || '').trim().toLowerCase());
  if (!user || !user.active || !checkPassword(password || '', user)) {
    return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  db.sessions[token] = { userId: user.id, createdAt: new Date().toISOString() };
  saveDb();
  res.setHeader('Set-Cookie', `sq_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
  res.json({ token, user: publicUser(user) });
});
app.post('/api/logout', auth, (req, res) => {
  delete db.sessions[getToken(req)];
  saveDb();
  res.setHeader('Set-Cookie', 'sq_token=; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/me', auth, (req, res) => res.json(publicUser(req.user)));
app.post('/api/me/password', auth, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!checkPassword(oldPassword || '', req.user)) return res.status(400).json({ error: 'รหัสผ่านเดิมไม่ถูกต้อง' });
  if (!newPassword || String(newPassword).length < 4) return res.status(400).json({ error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร' });
  Object.assign(req.user, hashPassword(newPassword));
  saveDb();
  res.json({ ok: true });
});

// ----- จัดการผู้ใช้ (admin) -----
app.get('/api/users', auth, adminOnly, (req, res) => {
  res.json(db.users.map(u => ({ ...publicUser(u), siteCount: db.sites.filter(s => s.userId === u.id && s.status === 'submitted').length })));
});
app.post('/api/users', auth, adminOnly, (req, res) => {
  const { username, password, name, role } = req.body || {};
  const un = String(username || '').trim();
  if (!/^[A-Za-z0-9_.-]{3,30}$/.test(un)) return res.status(400).json({ error: 'ชื่อผู้ใช้ต้องเป็นภาษาอังกฤษ/ตัวเลข 3-30 ตัว' });
  if (!password || String(password).length < 4) return res.status(400).json({ error: 'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร' });
  if (db.users.some(u => u.username.toLowerCase() === un.toLowerCase())) return res.status(400).json({ error: 'ชื่อผู้ใช้นี้มีอยู่แล้ว' });
  const u = { id: newId(), username: un, name: String(name || un).trim(), role: role === 'admin' ? 'admin' : 'staff', ...hashPassword(password), active: true, createdAt: new Date().toISOString() };
  db.users.push(u);
  saveDb();
  res.json(publicUser(u));
});
app.put('/api/users/:id', auth, adminOnly, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
  const { name, password, active, role } = req.body || {};
  if (name !== undefined) u.name = String(name).trim() || u.name;
  if (password) {
    if (String(password).length < 4) return res.status(400).json({ error: 'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร' });
    Object.assign(u, hashPassword(password));
    for (const [t, s] of Object.entries(db.sessions)) if (s.userId === u.id) delete db.sessions[t];
  }
  if (active !== undefined) {
    if (u.id === req.user.id && !active) return res.status(400).json({ error: 'ปิดใช้งานบัญชีตัวเองไม่ได้' });
    u.active = !!active;
  }
  if (role && u.id !== req.user.id) u.role = role === 'admin' ? 'admin' : 'staff';
  saveDb();
  res.json(publicUser(u));
});
app.delete('/api/users/:id', auth, adminOnly, (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'ลบบัญชีตัวเองไม่ได้' });
  const i = db.users.findIndex(x => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
  db.users.splice(i, 1);
  for (const [t, s] of Object.entries(db.sessions)) if (s.userId === req.params.id) delete db.sessions[t];
  saveDb();
  res.json({ ok: true });
});

// ----- ไซต์งาน (จากแอปมือถือ) -----
function findSiteForWrite(req, res) {
  const site = db.sites.find(s => s.id === req.params.id);
  if (!site || site.userId !== req.user.id) { res.status(404).json({ error: 'ไม่พบไซต์งาน' }); return null; }
  if (site.status === 'submitted') { res.status(400).json({ error: 'ไซต์งานนี้ส่งแล้ว แก้ไขไม่ได้' }); return null; }
  return site;
}

// สร้าง/อัปเดตไซต์งาน (ใช้ clientId จากมือถือ ป้องกันการสร้างซ้ำเมื่อส่งซ้ำ)
app.post('/api/sites', auth, (req, res) => {
  const { clientId, siteName, code, captureDate, captureDates, summary } = req.body || {};
  const dates = (Array.isArray(captureDates) ? captureDates : [captureDate]).map(d => String(d || '').trim()).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 3);
  if (!clientId) return res.status(400).json({ error: 'missing clientId' });
  let site = db.sites.find(s => s.clientId === clientId && s.userId === req.user.id);
  if (site && site.status === 'submitted') return res.json({ id: site.id, status: site.status });
  if (!site) {
    site = { id: newId(), clientId, userId: req.user.id, status: 'uploading', photos: [], createdAt: new Date().toISOString() };
    db.sites.push(site);
  }
  Object.assign(site, {
    siteName: String(siteName || '').trim(),
    code: String(code || '').trim(),
    captureDate: dates[0] || '',
    captureDates: dates,
    summary: String(summary || ''),
    updatedAt: new Date().toISOString(),
  });
  saveDb();
  res.json({ id: site.id, status: site.status });
});

app.post('/api/sites/:id/photos', auth, (req, res) => {
  const site = findSiteForWrite(req, res);
  if (!site) return;
  const { category, slot, dataUrl, lat, lng, accuracy, takenAt, locationSource } = req.body || {};
  const cat = CAT_MAP[category];
  const n = Number(slot);
  if (!cat || !(n >= 0 && n < cat.slots)) return res.status(400).json({ error: 'หมวดรูปไม่ถูกต้อง' });
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/s.exec(dataUrl || '');
  if (!m) return res.status(400).json({ error: 'ไฟล์รูปไม่ถูกต้อง' });
  const ext = m[1] === 'jpg' ? 'jpeg' : m[1];
  const dir = path.join(UPLOAD_DIR, site.id);
  fs.mkdirSync(dir, { recursive: true });
  const file = `${category}_${n + 1}_${Date.now()}.${ext === 'jpeg' ? 'jpg' : ext}`;
  fs.writeFileSync(path.join(dir, file), Buffer.from(m[2], 'base64'));
  const old = site.photos.find(p => p.category === category && p.slot === n);
  if (old) { try { fs.unlinkSync(path.join(dir, old.file)); } catch {} }
  site.photos = site.photos.filter(p => !(p.category === category && p.slot === n));
  const num = v => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
  site.photos.push({ category, slot: n, file, lat: num(lat), lng: num(lng), accuracy: num(accuracy), takenAt: takenAt || null, locationSource: locationSource || null, uploadedAt: new Date().toISOString() });
  saveDb();
  res.json({ ok: true });
});

// ----- บันทึกลง Google Drive (อัตโนมัติ) -----
const DEFAULT_FOLDER_ID = '13P0IfRHy6i7mL9DTBcV-QxfHpQeYd2s7';
db.settings.folderId = db.settings.folderId || DEFAULT_FOLDER_ID;
db.settings.gasKey = db.settings.gasKey || crypto.randomBytes(18).toString('hex');
saveDb();
const driveOn = () => !!(db.settings.gasUrl || db.settings.driveFolder);
function localTarget() {
  const t = (db.settings.driveFolder || '').trim();
  if (!t) return null;
  if (!fs.existsSync(t)) throw new Error('ไม่พบโฟลเดอร์ในเครื่อง: ' + t);
  return t;
}
async function doExport(sites) {
  if (!driveOn()) return { skipped: true };
  let ok = 0, fail = 0;
  for (const site of sites) {
    if (!db.sites.includes(site) || site.status !== 'submitted') continue;
    try {
      if (db.settings.gasUrl) {
        await driveExport.uploadSiteGas(site, { db, categories: CATEGORIES, uploadDir: UPLOAD_DIR, gasUrl: db.settings.gasUrl, gasKey: db.settings.gasKey });
      }
      const t = localTarget();
      if (t) driveExport.exportSiteLocal(site, { db, categories: CATEGORIES, uploadDir: UPLOAD_DIR, target: t });
      site.driveFolder = driveExport.folderName(site);
      site.driveExportedAt = new Date().toISOString(); site.driveError = null; ok++;
      console.log('บันทึกลง Drive แล้ว:', site.siteName);
    } catch (e) {
      site.driveError = e.message; fail++;
      console.error('บันทึกลง Drive ไม่สำเร็จ (จะลองใหม่อัตโนมัติ):', site.siteName, '-', e.message);
    }
    saveDb();
  }
  try {
    const t = localTarget();
    if (t) { await driveExport.writeSummaryLocal({ db, target: t }); }
    db.settings.summaryError = null;
  } catch (e) {
    db.settings.summaryError = e.message;
    console.error('สร้างไฟล์สรุปในเครื่องไม่ได้ (ถ้าเปิดไฟล์สรุปค้างไว้ใน Excel ให้ปิดก่อน):', e.message);
  }
  db.settings.lastSyncAt = new Date().toISOString();
  saveDb();
  return { ok, fail, summaryError: db.settings.summaryError };
}
// ทำงานทีละชุดตามลำดับ ไม่ให้ส่งซ้อนกัน
let driveQueue = Promise.resolve();
function exportToDrive(sites) {
  const job = driveQueue.then(() => doExport(sites));
  driveQueue = job.catch(() => {});
  return job;
}
const pendingSites = () => db.sites.filter(s => s.status === 'submitted' && !s.driveExportedAt);
// ลองส่งไซต์ที่ค้างอยู่ใหม่อัตโนมัติทุก 5 นาที (เช่น ตอนเน็ตหลุด)
let retrying = false;
setInterval(async () => {
  if (retrying || !driveOn()) return;
  const list = pendingSites();
  if (!list.length) return;
  retrying = true;
  try { await exportToDrive(list); } finally { retrying = false; }
}, 5 * 60 * 1000);

function gasScriptText() {
  return fs.readFileSync(path.join(__dirname, 'apps-script.gs'), 'utf8')
    .replace('__FOLDER_ID__', db.settings.folderId).replace('__SECRET_KEY__', db.settings.gasKey);
}
app.get('/api/drive/script', auth, adminOnly, (req, res) => res.type('text/plain').send(gasScriptText()));
app.get('/api/settings', auth, adminOnly, (req, res) => {
  const { gasKey, ...rest } = db.settings;
  res.json({ ...rest, pending: pendingSites().length });
});
app.put('/api/settings', auth, adminOnly, async (req, res) => {
  const body = req.body || {};
  if (body.folderId !== undefined) {
    const m = String(body.folderId).match(/folders\/([A-Za-z0-9_-]+)/);
    const id = m ? m[1] : String(body.folderId).trim();
    if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return res.status(400).json({ error: 'ลิงก์หรือรหัสโฟลเดอร์ไม่ถูกต้อง' });
    if (id !== db.settings.folderId) { db.settings.folderId = id; db.settings.gasUrl = ''; db.settings.gasFolderName = ''; }
  }
  if (body.gasUrl !== undefined) {
    const u = String(body.gasUrl).trim();
    if (u) {
      if (!process.env.SQ_ALLOW_ANY_GAS_URL && !/^https:\/\/script\.google\.com\/.+\/exec$/.test(u)) return res.status(400).json({ error: 'URL ต้องขึ้นต้นด้วย https://script.google.com/ และลงท้ายด้วย /exec' });
      try {
        const r = await driveExport.gasCall(u, db.settings.gasKey, { action: 'ping' }, 30000);
        db.settings.gasFolderName = r.folderName; db.settings.gasFolderUrl = r.folderUrl;
      } catch (e) { return res.status(400).json({ error: 'เชื่อมต่อไม่สำเร็จ: ' + e.message }); }
    }
    db.settings.gasUrl = u;
  }
  if (body.driveFolder !== undefined) {
    const f = String(body.driveFolder).trim();
    if (f && !fs.existsSync(f)) return res.status(400).json({ error: 'ไม่พบโฟลเดอร์นี้ในเครื่อง' });
    if (f) {
      try { const t = path.join(f, '.sq-write-test'); fs.writeFileSync(t, 'ok'); fs.rmSync(t); }
      catch (e) { return res.status(400).json({ error: 'เขียนไฟล์ลงโฟลเดอร์นี้ไม่ได้: ' + e.message }); }
    }
    db.settings.driveFolder = f;
  }
  saveDb();
  if (driveOn() && pendingSites().length) exportToDrive(pendingSites()).catch(() => {});
  const { gasKey, ...rest } = db.settings;
  res.json({ ...rest, pending: pendingSites().length });
});
app.post('/api/drive/export-all', auth, adminOnly, async (req, res) => {
  if (!driveOn()) return res.status(400).json({ error: 'ยังไม่ได้เชื่อมต่อ Google Drive' });
  const list = db.sites.filter(s => s.status === 'submitted');
  list.forEach(s => { s.driveExportedAt = null; });
  res.json({ ...(await exportToDrive(list)) });
});
app.post('/api/sites/:id/drive', auth, adminOnly, async (req, res) => {
  const s = db.sites.find(x => x.id === req.params.id && x.status === 'submitted');
  if (!s) return res.status(404).json({ error: 'ไม่พบไซต์งาน' });
  if (!driveOn()) return res.status(400).json({ error: 'ยังไม่ได้เชื่อมต่อ Google Drive' });
  s.driveExportedAt = null;
  await exportToDrive([s]);
  res.json({ ok: !s.driveError, driveError: s.driveError });
});

app.post('/api/sites/:id/submit', auth, (req, res) => {
  const site = findSiteForWrite(req, res);
  if (!site) return;
  // ลบรูปที่ผู้ใช้ลบออกจากแบบร่างหลังจากเคยอัปโหลดไปแล้ว
  const keep = (req.body || {}).keep;
  if (Array.isArray(keep)) {
    const ks = new Set(keep);
    for (const p of site.photos.filter(p => !ks.has(`${p.category}:${p.slot}`))) {
      try { fs.unlinkSync(path.join(UPLOAD_DIR, site.id, p.file)); } catch {}
    }
    site.photos = site.photos.filter(p => ks.has(`${p.category}:${p.slot}`));
  }
  const missing = [];
  if (!site.siteName) missing.push('ชื่อไซต์งาน');
  if (!site.code) missing.push('รหัสจับตัวเลข');
  if (!site.captureDate) missing.push('วันที่จับตัวเลข (วันที่ 1)');
  for (const c of CATEGORIES.filter(c => c.required)) {
    const have = site.photos.filter(p => p.category === c.key).length;
    if (have < c.slots) missing.push(`${c.label} (${have}/${c.slots})`);
  }
  if (missing.length) return res.status(400).json({ error: 'ข้อมูลไม่ครบ: ' + missing.join(', ') });
  site.status = 'submitted';
  site.submittedAt = new Date().toISOString();
  saveDb();
  res.json({ ok: true, id: site.id });
  exportToDrive([site]).catch(e => console.error('Drive export:', e.message));
});

app.get('/api/my-sites', auth, (req, res) => {
  res.json(db.sites.filter(s => s.userId === req.user.id && s.status === 'submitted')
    .map(s => ({ id: s.id, clientId: s.clientId, siteName: s.siteName, code: s.code, captureDate: s.captureDate, submittedAt: s.submittedAt })));
});

// ----- ไซต์งาน (หลังบ้าน) -----
function siteSummary(s) {
  const u = db.users.find(x => x.id === s.userId);
  const sp = s.photos.find(p => p.category === 'selfie') || s.photos.find(p => p.lat != null);
  return {
    id: s.id, siteName: s.siteName, code: s.code, captureDate: s.captureDate, captureDates: s.captureDates || (s.captureDate ? [s.captureDate] : []), status: s.status,
    summary: s.summary, submittedAt: s.submittedAt, createdAt: s.createdAt,
    user: u ? { id: u.id, username: u.username, name: u.name } : { name: '(ผู้ใช้ถูกลบ)' },
    photoCount: s.photos.length,
    thumb: sp ? `/uploads/${s.id}/${sp.file}` : null,
    lat: sp ? sp.lat : null, lng: sp ? sp.lng : null,
    driveFolder: s.driveExportedAt ? s.driveFolder : null, driveUrl: s.gasFolderUrl || null, driveExportedAt: s.driveExportedAt || null, driveError: s.driveError || null,
  };
}
app.get('/api/sites', auth, adminOnly, (req, res) => {
  const { q, userId, status, from, to } = req.query;
  let list = db.sites.slice();
  if (status !== 'all') list = list.filter(s => s.status === (status || 'submitted'));
  if (userId) list = list.filter(s => s.userId === userId);
  const ds = s => (s.captureDates && s.captureDates.length ? s.captureDates : [s.captureDate || '']);
  if (from) list = list.filter(s => ds(s).some(d => d >= from));
  if (to) list = list.filter(s => ds(s).some(d => d && d <= to));
  if (q) {
    const k = String(q).toLowerCase();
    list = list.filter(s => (s.siteName + ' ' + s.code + ' ' + s.summary).toLowerCase().includes(k));
  }
  list.sort((a, b) => String(b.submittedAt || b.updatedAt).localeCompare(String(a.submittedAt || a.updatedAt)));
  res.json(list.map(siteSummary));
});
app.get('/api/sites/:id', auth, adminOnly, (req, res) => {
  const s = db.sites.find(x => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'ไม่พบไซต์งาน' });
  const photos = s.photos.map(p => ({ ...p, url: `/uploads/${s.id}/${p.file}`, categoryLabel: CAT_MAP[p.category]?.label }));
  res.json({ ...siteSummary(s), photos, categories: CATEGORIES });
});
app.delete('/api/sites/:id', auth, adminOnly, (req, res) => {
  const i = db.sites.findIndex(x => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'ไม่พบไซต์งาน' });
  fs.rmSync(path.join(UPLOAD_DIR, db.sites[i].id), { recursive: true, force: true });
  const removed = db.sites.splice(i, 1)[0];
  saveDb();
  res.json({ ok: true });
  // เอาแถวออกจากไฟล์สรุป (โฟลเดอร์รูปในไดรฟ์ยังเก็บไว้)
  if (removed.driveExportedAt && db.settings.gasUrl) {
    driveQueue = driveQueue.then(() => driveExport.gasCall(db.settings.gasUrl, db.settings.gasKey, { action: 'deleteSummary', siteId: removed.id })).catch(e => console.error(e.message));
  }
  if (removed.driveExportedAt && db.settings.driveFolder) exportToDrive([]).catch(() => {});
});

// ส่งออก CSV (เปิดด้วย Excel ได้)
app.get('/api/export.csv', auth, adminOnly, (req, res) => {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['ชื่อไซต์งาน', 'รหัสจับตัวเลข', 'วันที่จับตัวเลข', 'ผู้ส่ง', 'วันเวลาที่ส่ง', 'หมวดรูป', 'ลำดับ', 'ละติจูด', 'ลองจิจูด', 'ความแม่นยำ(ม.)', 'เวลาถ่าย', 'Google Maps', 'สรุปไซต์งาน']];
  for (const s of db.sites.filter(x => x.status === 'submitted')) {
    const u = db.users.find(x => x.id === s.userId);
    for (const p of s.photos) {
      rows.push([s.siteName, s.code, (s.captureDates || [s.captureDate]).join(' / '), u ? u.name : '', s.submittedAt, CAT_MAP[p.category]?.label, p.slot + 1,
        p.lat ?? '', p.lng ?? '', p.accuracy != null ? Math.round(p.accuracy) : '', p.takenAt || '',
        p.lat != null ? `https://www.google.com/maps?q=${p.lat},${p.lng}` : '', s.summary]);
    }
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="site-quality-export.csv"');
  res.send('﻿' + rows.map(r => r.map(esc).join(',')).join('\r\n'));
});

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}
app.get('/api/server-info', auth, adminOnly, (req, res) => {
  res.json({ port: PORT, addresses: lanAddresses().map(a => `http://${a}:${PORT}`), dataDir: DATA_DIR });
});

// รูปภาพ (ต้องเข้าสู่ระบบ)
app.use('/uploads', auth, adminOnly, express.static(UPLOAD_DIR));
// หน้าเว็บหลังบ้าน
const LEAFLET_DIR = fs.existsSync(path.join(__dirname, 'vendor', 'leaflet')) ? path.join(__dirname, 'vendor', 'leaflet') : path.join(__dirname, 'node_modules', 'leaflet', 'dist');
app.use('/vendor/leaflet', express.static(LEAFLET_DIR));
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, '0.0.0.0', () => {
  console.log('==============================================');
  console.log('  ระบบหลังบ้าน "คุณภาพไซต์งาน" พร้อมใช้งาน');
  console.log(`  เปิดหน้าจัดการบนเครื่องนี้:  http://localhost:${PORT}`);
  console.log('  ที่อยู่เซิร์ฟเวอร์สำหรับกรอกในแอปมือถือ:');
  for (const a of lanAddresses()) console.log(`     http://${a}:${PORT}`);
  console.log(`  ข้อมูลเก็บที่: ${DATA_DIR}`);
  console.log(`  Google Drive: ${db.settings.gasUrl ? 'เชื่อมต่อแล้ว (' + (db.settings.gasFolderName || '') + ')' : 'ยังไม่เชื่อมต่อ — ตั้งค่าในหน้า "ตั้งค่า"'}`);
  console.log('  (ปิดหน้าต่างนี้ = ปิดระบบ)');
  console.log('==============================================');
  if (driveOn() && pendingSites().length) exportToDrive(pendingSites()).catch(() => {});
});
