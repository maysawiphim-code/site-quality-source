/* แอป "คุณภาพไซต์งาน" — ถ่าย/อัปโหลดรูปไซต์งาน พร้อมพิกัด GPS */
'use strict';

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

const Cap = window.Capacitor;
const P = (Cap && Cap.Plugins) || {};
const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const fmtD = s => s ? new Date(s + 'T00:00:00').toLocaleDateString('th-TH', { dateStyle: 'medium' }) : '-';
const fmtDs = d => (d.captureDates || [d.captureDate]).filter(Boolean).map(fmtD).join(', ') || '-';
const fmtDT = s => s ? new Date(s).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '-';
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---------- การตั้งค่า (localStorage) ----------
const cfg = {
  get server() { return localStorage.getItem('sq_server') || ''; },
  set server(v) { localStorage.setItem('sq_server', v); },
  get token() { return localStorage.getItem('sq_token') || ''; },
  set token(v) { v ? localStorage.setItem('sq_token', v) : localStorage.removeItem('sq_token'); },
  get user() { try { return JSON.parse(localStorage.getItem('sq_user')); } catch { return null; } },
  set user(v) { v ? localStorage.setItem('sq_user', JSON.stringify(v)) : localStorage.removeItem('sq_user'); },
};

// ---------- ฐานข้อมูลในเครื่อง (IndexedDB) เก็บแบบร่างและรูป ----------
const idb = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('site-quality', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('sites', { keyPath: 'clientId' });
      r.onsuccess = () => { this._db = r.result; res(r.result); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('sites', mode); const st = t.objectStore('sites');
      const req = fn(st); t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    });
  },
  all() { return this.tx('readonly', s => s.getAll()); },
  get(id) { return this.tx('readonly', s => s.get(id)); },
  put(o) { return this.tx('readwrite', s => s.put(o)); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); },
};

// ---------- เครือข่าย ----------
async function api(path, body, timeoutMs = 60000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try {
    r = await fetch(cfg.server.replace(/\/+$/, '') + path, {
      method: body ? 'POST' : 'GET', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', ...(cfg.token ? { Authorization: 'Bearer ' + cfg.token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ต/Wi-Fi และที่อยู่เซิร์ฟเวอร์');
  } finally { clearTimeout(t); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/login') { const e = new Error('หมดเวลาการเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่'); e.auth = true; throw e; }
  if (!r.ok) throw new Error(j.error || 'เกิดข้อผิดพลาด (' + r.status + ')');
  return j;
}

// ---------- UI ช่วยเหลือ ----------
function toast(msg, ms = 2500) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.add('hidden'), ms); }
function busy(text, pct) {
  if (text === false) return $('#busy').classList.add('hidden');
  $('#busy').classList.remove('hidden'); $('#busy-text').textContent = text;
  $('#busy-bar').parentElement.style.display = pct == null ? 'none' : ''; $('#busy-bar').style.width = (pct || 0) + '%';
}
function sheet(html) {
  closeSheet();
  const bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.id = 'sheet';
  bg.innerHTML = `<div class="sheet">${html}</div>`;
  bg.onclick = e => { if (e.target === bg) closeSheet(); };
  document.body.appendChild(bg); return bg;
}
function closeSheet() { const s = $('#sheet'); if (s) { s.remove(); return true; } return false; }

// ---------- GPS ----------
async function getLocation() {
  try {
    if (P.Geolocation) {
      try { await P.Geolocation.requestPermissions(); } catch {}
      const p = await P.Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
      return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
    }
    if (navigator.geolocation) {
      return await new Promise(res => navigator.geolocation.getCurrentPosition(
        p => res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        () => res(null), { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 }));
    }
  } catch (e) { console.warn('GPS', e); }
  return null;
}
function parseExifCoord(v, ref) {
  if (v == null) return null;
  let n;
  if (typeof v === 'number') n = v;
  else {
    const parts = String(v).split(/[,\s]+/).filter(Boolean).map(x => { const [a, b] = x.split('/').map(Number); return b ? a / b : a; });
    if (!parts.length || parts.some(isNaN)) return null;
    n = parts[0] + (parts[1] || 0) / 60 + (parts[2] || 0) / 3600;
  }
  if (/[SW]/i.test(ref || '')) n = -Math.abs(n);
  return isFinite(n) && n !== 0 ? n : null;
}
function exifDate(exif) {
  const s = exif && (exif.DateTimeOriginal || exif.DateTime);
  const m = s && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(s);
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).toISOString() : null;
}

// ---------- กล้อง / คลังรูป ----------
function resizeDataUrl(dataUrl, max = 1600, q = 0.78) {
  return new Promise(res => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', q));
    };
    img.onerror = () => res(dataUrl); img.src = dataUrl;
  });
}
function pickFileBrowser(id) {
  return new Promise(res => {
    const inp = document.getElementById(id); inp.value = '';
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return res(null);
      const r = new FileReader(); r.onload = async () => res({ dataUrl: await resizeDataUrl(r.result), exif: null }); r.readAsDataURL(f);
    };
    inp.click();
  });
}
async function getPhoto(source, front) {
  if (P.Camera) {
    try {
      const p = await P.Camera.getPhoto({
        quality: 75, width: 1600, height: 1600, resultType: 'dataUrl', correctOrientation: true, saveToGallery: false,
        source: source === 'camera' ? 'CAMERA' : 'PHOTOS', direction: front ? 'FRONT' : 'REAR', allowEditing: false,
      });
      return { dataUrl: p.dataUrl, exif: p.exif || null };
    } catch (e) {
      if (/cancel/i.test(e.message || '')) return null;
      throw e;
    }
  }
  return pickFileBrowser(source === 'camera' ? 'file-camera' : 'file-gallery');
}

// ---------- หน้าจอ ----------
let screen = 'home', draft = null, dirty = false;

function renderSetup() {
  screen = 'setup';
  $('#app').innerHTML = `<div class="top"><h1>ตั้งค่าเซิร์ฟเวอร์</h1>${cfg.server && cfg.token ? '<button id="back">ปิด</button>' : ''}</div>
  <div class="wrap"><div class="card">
    <label class="f">ที่อยู่เซิร์ฟเวอร์ (ดูได้จากหน้า "ตั้งค่า" ในระบบหลังบ้าน)</label>
    <input id="srv" inputmode="url" placeholder="เช่น http://192.168.1.10:3000" value="${esc(cfg.server)}">
    <div class="err" id="err"></div>
    <button class="btn" id="save">ทดสอบและบันทึก</button>
  </div></div>`;
  if ($('#back')) $('#back').onclick = renderHome;
  $('#save').onclick = async () => {
    let v = $('#srv').value.trim(); if (!v) return;
    if (!/^https?:\/\//i.test(v)) v = 'http://' + v;
    const old = cfg.server; cfg.server = v;
    busy('กำลังทดสอบการเชื่อมต่อ...');
    try {
      const r = await api('/api/ping', null, 8000);
      if (r.app !== 'site-quality') throw new Error('ที่อยู่นี้ไม่ใช่เซิร์ฟเวอร์คุณภาพไซต์งาน');
      busy(false); toast('เชื่อมต่อสำเร็จ');
      if (old !== v) { cfg.token = ''; cfg.user = null; }
      cfg.token ? renderHome() : renderLogin();
    } catch (e) { busy(false); cfg.server = old; $('#err').textContent = e.message; }
  };
}

function renderLogin() {
  screen = 'login';
  $('#app').innerHTML = `<div class="top"><h1>คุณภาพไซต์งาน</h1></div>
  <div class="wrap"><div class="card">
    <h2>เข้าสู่ระบบ</h2>
    <label class="f">ชื่อผู้ใช้</label><input id="u" autocapitalize="off" autocomplete="username">
    <label class="f">รหัสผ่าน</label><input id="p" type="password" autocomplete="current-password">
    <div class="err" id="err"></div>
    <button class="btn" id="go">เข้าสู่ระบบ</button>
    <p class="mut" style="margin-top:14px">เซิร์ฟเวอร์: ${esc(cfg.server)} · <a href="#" id="chg">เปลี่ยน</a></p>
  </div></div>`;
  $('#chg').onclick = e => { e.preventDefault(); renderSetup(); };
  const go = async () => {
    busy('กำลังเข้าสู่ระบบ...');
    try {
      const r = await api('/api/login', { username: $('#u').value.trim(), password: $('#p').value }, 15000);
      cfg.token = r.token; cfg.user = r.user; busy(false); renderHome();
    } catch (e) { busy(false); $('#err').textContent = e.message; }
  };
  $('#go').onclick = go; $('#p').onkeydown = e => e.key === 'Enter' && go();
}

function countPhotos(d) {
  let have = 0, need = 0, missing = [];
  for (const c of CATEGORIES) {
    const n = (d.photos[c.key] || []).filter(Boolean).length; have += n;
    if (c.required) { need += c.slots; if (n < c.slots) missing.push(`${c.label} (${n}/${c.slots})`); }
  }
  return { have, need, missing };
}

async function renderHome() {
  screen = 'home'; draft = null; dirty = false;
  const u = cfg.user || {};
  const list = (await idb.all()).filter(d => !d.owner || d.owner === u.username)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const drafts = list.filter(d => d.status !== 'sent'), sent = list.filter(d => d.status === 'sent');
  const item = d => {
    const th = d.status === 'sent' ? d.thumb : d.photos.selfie?.[0]?.dataUrl;
    return `<div class="item" data-id="${d.clientId}">${th ? `<img src="${th}">` : '<div class="ph0"></div>'}
      <div class="t"><b>${esc(d.siteName) || '(ยังไม่ตั้งชื่อ)'}</b><span class="mut">รหัส ${esc(d.code) || '-'} · ${fmtDs(d)}</span>
      <div class="progress">${d.status === 'sent' ? 'ส่งเมื่อ ' + fmtDT(d.sentAt) : `รูป ${countPhotos(d).have} รูป · แก้ไขล่าสุด ${fmtDT(d.updatedAt)}`}</div></div>
      <span class="tag ${d.status === 'sent' ? 'sent' : 'draft'}">${d.status === 'sent' ? 'ส่งแล้ว' : 'แบบร่าง'}</span></div>`;
  };
  $('#app').innerHTML = `<div class="top"><h1>คุณภาพไซต์งาน</h1><button id="menu">${esc(u.name || u.username || 'เมนู')} ▾</button></div>
  <div class="wrap">
    <div class="card"><h2>แบบร่าง (${drafts.length})</h2>${drafts.map(item).join('') || '<div class="empty">ไม่มีแบบร่าง</div>'}</div>
    <div class="card"><h2>ส่งแล้ว (${sent.length})</h2>${sent.map(item).join('') || '<div class="empty">ยังไม่มีงานที่ส่ง</div>'}</div>
  </div>
  <button class="btn fab" id="new">+ สร้างไซต์งาน</button>`;
  $('#new').onclick = () => openForm(null);
  document.querySelectorAll('.item').forEach(el => el.onclick = async () => {
    const d = list.find(x => x.clientId === el.dataset.id);
    if (d.status === 'sent') {
      const s = sheet(`<h2 style="margin-top:0">${esc(d.siteName)}</h2><p>รหัสจับตัวเลข: ${esc(d.code)}<br>วันที่จับตัวเลข: ${fmtDs(d)}<br>ส่งเมื่อ: ${fmtDT(d.sentAt)}</p>
        <p class="mut" style="white-space:pre-wrap">${esc(d.summary)}</p><button class="btn ghost" id="rm">ลบออกจากรายการในเครื่อง</button><button class="btn sec" id="cl">ปิด</button>`);
      s.querySelector('#cl').onclick = closeSheet;
      s.querySelector('#rm').onclick = async () => { await idb.del(d.clientId); closeSheet(); renderHome(); };
    } else openForm(d.clientId);
  });
  $('#menu').onclick = () => {
    const s = sheet(`<p class="mut" style="margin-top:0">เข้าสู่ระบบเป็น ${esc(u.name)} (${esc(u.username)})<br>เซิร์ฟเวอร์: ${esc(cfg.server)}</p>
      <button class="btn sec" id="m1">ตั้งค่าเซิร์ฟเวอร์</button><button class="btn sec" id="m2">ออกจากระบบ</button><button class="btn ghost" id="m3">ปิด</button>`);
    s.querySelector('#m1').onclick = () => { closeSheet(); renderSetup(); };
    s.querySelector('#m2').onclick = async () => {
      if (!confirm('ออกจากระบบ? (แบบร่างในเครื่องยังเก็บไว้)')) return;
      api('/api/logout', {}).catch(() => {}); cfg.token = ''; cfg.user = null; closeSheet(); renderLogin();
    };
    s.querySelector('#m3').onclick = closeSheet;
  };
}

async function openForm(id) {
  draft = id ? await idb.get(id) : {
    clientId: uuid(), owner: cfg.user?.username, status: 'draft', siteName: '', code: '', captureDates: [today(), '', ''], summary: '',
    photos: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  if (!draft.captureDates) draft.captureDates = [draft.captureDate || '', '', ''];
  dirty = !id;
  renderForm();
  getLocation(); // ขออนุญาตและอุ่นเครื่อง GPS ล่วงหน้า
}

function slotHtml(c, i) {
  const p = (draft.photos[c.key] || [])[i];
  if (!p) return `<div class="slot" data-c="${c.key}" data-i="${i}"><span class="plus">+</span>${c.slots > 1 ? `รูปที่ ${i + 1}` : 'ถ่าย / อัปโหลด'}</div>`;
  return `<div class="slot filled" data-c="${c.key}" data-i="${i}"><img src="${p.dataUrl}">
    <span class="gps ${p.lat == null ? 'no' : ''}">${p.lat == null ? 'ไม่มีพิกัด' : '📍 GPS'}</span></div>`;
}
function catHtml(c) {
  const n = (draft.photos[c.key] || []).filter(Boolean).length;
  const badge = n >= c.slots ? '<span class="done">ครบ</span>' : c.required ? '<span class="req">บังคับ</span>' : '<span class="opt">ไม่บังคับ</span>';
  return `<div class="card" id="cat-${c.key}"><h2>${esc(c.label)} ${badge}<span class="mut" style="margin-left:auto">${n}/${c.slots}</span></h2>
    <div class="slots ${c.slots === 1 ? 'one' : ''}">${Array.from({ length: c.slots }, (_, i) => slotHtml(c, i)).join('')}</div></div>`;
}

function renderForm() {
  screen = 'form';
  const [selfie, ...rest] = CATEGORIES;
  $('#app').innerHTML = `<div class="top"><button id="back">←</button><h1>${draft.siteName ? esc(draft.siteName) : 'สร้างไซต์งาน'}</h1></div>
  <div class="wrap">
    ${catHtml(selfie)}
    <div class="card"><h2>ข้อมูลไซต์งาน</h2>
      <label class="f">รหัสจับตัวเลข *</label><input id="code" value="${esc(draft.code)}">
      <label class="f">ชื่อไซต์งาน *</label><input id="siteName" value="${esc(draft.siteName)}">
      <label class="f">วันที่จับตัวเลข (ใส่ได้ 3 วัน)</label>
      ${[0, 1, 2].map(i => `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><span class="mut" style="width:64px">วันที่ ${i + 1}${i === 0 ? ' *' : ''}</span>
        <input class="cd" data-i="${i}" type="date" value="${esc(draft.captureDates[i] || '')}" style="flex:1">${i > 0 ? `<button class="btn ghost" data-clr="${i}" style="width:auto;padding:8px">ล้าง</button>` : ''}</div>`).join('')}
    </div>
    <div id="cats">${rest.map(catHtml).join('')}</div>
    <div class="card"><h2>สรุปไซต์งาน</h2><textarea id="summary" placeholder="สรุปรายละเอียดไซต์งาน...">${esc(draft.summary)}</textarea></div>
    <button class="btn ghost" id="delDraft">ลบแบบร่างนี้</button>
  </div>
  <div class="bottom"><button class="btn sec" id="save">บันทึกแบบร่าง</button><button class="btn" id="send">ส่งงาน</button></div>`;
  document.querySelectorAll('.cd').forEach(el => el.oninput = () => { draft.captureDates[+el.dataset.i] = el.value; dirty = true; });
  document.querySelectorAll('[data-clr]').forEach(b => b.onclick = () => { const i = +b.dataset.clr; draft.captureDates[i] = ''; document.querySelector(`.cd[data-i="${i}"]`).value = ''; dirty = true; });
  for (const k of ['code', 'siteName', 'summary']) $('#' + k).oninput = e => { draft[k] = e.target.value; dirty = true; };
  bindSlots();
  $('#back').onclick = leaveForm;
  $('#save').onclick = async () => { await saveDraft(); toast('บันทึกแบบร่างแล้ว'); };
  $('#send').onclick = submit;
  $('#delDraft').onclick = async () => {
    if (!confirm('ลบแบบร่างนี้และรูปทั้งหมดในแบบร่าง?')) return;
    await idb.del(draft.clientId); dirty = false; renderHome();
  };
}
function refreshCat(key) {
  const c = CATEGORIES.find(x => x.key === key);
  const el = document.getElementById('cat-' + key); el.outerHTML = catHtml(c); bindSlots();
}
function bindSlots() {
  document.querySelectorAll('.slot').forEach(el => el.onclick = () => slotAction(el.dataset.c, +el.dataset.i));
}

async function saveDraft() {
  draft.updatedAt = new Date().toISOString();
  await idb.put(draft); dirty = false;
}
async function leaveForm() {
  if (closeSheet()) return;
  if (dirty) {
    if (confirm('บันทึกเป็นแบบร่างก่อนออกหรือไม่?\n\nตกลง = บันทึกแบบร่าง\nยกเลิก = ออกโดยไม่บันทึก')) await saveDraft();
  }
  renderHome();
}

function slotAction(key, i) {
  const c = CATEGORIES.find(x => x.key === key);
  const p = (draft.photos[key] || [])[i];
  const title = `${c.label}${c.slots > 1 ? ' — รูปที่ ' + (i + 1) : ''}`;
  const s = sheet(`<h2 style="margin:0 0 10px;font-size:16px">${esc(title)}</h2>
    ${p ? `<img src="${p.dataUrl}"><p class="mut">ถ่ายเมื่อ ${fmtDT(p.takenAt)}<br>${p.lat != null ? `พิกัด ${p.lat.toFixed(6)}, ${p.lng.toFixed(6)} (±${Math.round(p.accuracy || 0)} ม.)` : 'ไม่มีพิกัด GPS'}</p>` : ''}
    <button class="btn" id="cam">📷 ${p ? 'ถ่ายใหม่' : 'ถ่ายรูป'}</button>
    <button class="btn sec" id="gal">🖼 ${p ? 'เลือกรูปอื่นจากเครื่อง' : 'อัปโหลดจากเครื่อง'}</button>
    ${p ? '<button class="btn ghost" id="del" style="color:var(--red)">ลบรูปนี้</button>' : ''}
    <button class="btn ghost" id="cl">ยกเลิก</button>`);
  s.querySelector('#cl').onclick = closeSheet;
  s.querySelector('#cam').onclick = () => { closeSheet(); capture(key, i, 'camera'); };
  s.querySelector('#gal').onclick = () => { closeSheet(); capture(key, i, 'gallery'); };
  if (p) s.querySelector('#del').onclick = () => {
    draft.photos[key][i] = null; dirty = true; closeSheet(); refreshCat(key);
  };
}

async function capture(key, i, source) {
  let photo;
  try { photo = await getPhoto(source, key === 'selfie'); }
  catch (e) { toast('เปิดกล้อง/คลังรูปไม่ได้: ' + e.message, 4000); return; }
  if (!photo) return;
  busy('กำลังอ่านพิกัด GPS...');
  let loc = null, locationSource = null, takenAt = new Date().toISOString();
  if (source === 'gallery' && photo.exif) {
    const lat = parseExifCoord(photo.exif.GPSLatitude, photo.exif.GPSLatitudeRef);
    const lng = parseExifCoord(photo.exif.GPSLongitude, photo.exif.GPSLongitudeRef);
    if (lat != null && lng != null) { loc = { lat, lng, accuracy: null }; locationSource = 'exif'; }
    takenAt = exifDate(photo.exif) || takenAt;
  }
  if (!loc) {
    loc = await getLocation();
    if (loc) locationSource = source === 'camera' ? 'device' : 'device-upload';
  }
  busy(false);
  if (!loc) toast('ไม่ได้พิกัด GPS — ตรวจสอบว่าเปิดตำแหน่ง (Location) และอนุญาตให้แอปเข้าถึงแล้ว', 4500);
  const c = CATEGORIES.find(x => x.key === key);
  draft.photos[key] = draft.photos[key] || Array(c.slots).fill(null);
  draft.photos[key][i] = { dataUrl: photo.dataUrl, lat: loc?.lat ?? null, lng: loc?.lng ?? null, accuracy: loc?.accuracy ?? null, takenAt, locationSource, uploaded: false };
  dirty = true;
  refreshCat(key);
  saveDraft().catch(() => {}); // กันรูปหายถ้าแอปปิดกะทันหัน
}

function makeThumb(dataUrl) { return dataUrl ? resizeDataUrl(dataUrl, 140, 0.7) : Promise.resolve(null); }

async function submit() {
  const missing = [];
  if (!draft.code.trim()) missing.push('รหัสจับตัวเลข');
  if (!draft.siteName.trim()) missing.push('ชื่อไซต์งาน');
  if (!draft.captureDates[0]) missing.push('วันที่จับตัวเลข (วันที่ 1)');
  missing.push(...countPhotos(draft).missing);
  if (missing.length) { alert('ยังส่งไม่ได้ ข้อมูลไม่ครบ:\n\n• ' + missing.join('\n• ')); return; }
  if (!confirm(`ยืนยันส่งงานไซต์ "${draft.siteName}"?\nส่งแล้วจะแก้ไขไม่ได้`)) return;
  await saveDraft();
  const items = [];
  for (const c of CATEGORIES) (draft.photos[c.key] || []).forEach((p, i) => p && items.push({ c, i, p }));
  try {
    busy('กำลังสร้างไซต์งานบนเซิร์ฟเวอร์...', 0);
    const r = await api('/api/sites', { clientId: draft.clientId, siteName: draft.siteName.trim(), code: draft.code.trim(), captureDates: draft.captureDates.filter(Boolean), summary: draft.summary });
    draft.serverId = r.id;
    if (r.status !== 'submitted') {
      let n = 0;
      for (const { c, i, p } of items) {
        n++;
        if (!p.uploaded) {
          busy(`กำลังอัปโหลดรูป ${n}/${items.length}`, (n - 1) / items.length * 100);
          await api(`/api/sites/${r.id}/photos`, { category: c.key, slot: i, dataUrl: p.dataUrl, lat: p.lat, lng: p.lng, accuracy: p.accuracy, takenAt: p.takenAt, locationSource: p.locationSource }, 120000);
          p.uploaded = true; await idb.put(draft);
        }
      }
      busy('กำลังยืนยันการส่งงาน...', 100);
      await api(`/api/sites/${r.id}/submit`, { keep: items.map(({ c, i }) => `${c.key}:${i}`) });
    }
    const thumb = await makeThumb(draft.photos.selfie?.[0]?.dataUrl);
    const sentRec = { clientId: draft.clientId, owner: draft.owner, status: 'sent', serverId: r.id, siteName: draft.siteName, code: draft.code,
      captureDates: draft.captureDates.filter(Boolean), summary: draft.summary, photos: {}, thumb, sentAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await idb.put(sentRec);
    busy(false); dirty = false;
    alert('ส่งงานเรียบร้อยแล้ว ✅');
    renderHome();
  } catch (e) {
    busy(false);
    await idb.put(draft).catch(() => {});
    if (e.auth) { alert(e.message + '\n\nงานของคุณถูกบันทึกเป็นแบบร่างแล้ว'); cfg.token = ''; renderLogin(); return; }
    alert('ส่งไม่สำเร็จ: ' + e.message + '\n\nข้อมูลยังเก็บเป็นแบบร่างในเครื่อง กด "ส่งงาน" ใหม่ได้ (รูปที่อัปโหลดแล้วจะไม่ส่งซ้ำ)');
  }
}

// ---------- ปุ่มย้อนกลับของ Android ----------
if (P.App) {
  P.App.addListener('backButton', () => {
    if (!$('#busy').classList.contains('hidden')) return;
    if (closeSheet()) return;
    if (screen === 'form') return leaveForm();
    if (screen === 'setup' && cfg.token) return renderHome();
    P.App.exitApp();
  });
}

// ---------- เริ่มต้น ----------
(function start() {
  if (!cfg.server) return renderSetup();
  if (!cfg.token) return renderLogin();
  renderHome();
})();
