// บันทึกข้อมูลไซต์งานลง Google Drive
// วิธีหลัก (อัตโนมัติ): ผ่าน Google Apps Script เว็บแอป ที่ผูกกับโฟลเดอร์ Drive
// วิธีสำรอง: เขียนลงโฟลเดอร์ Google Drive for desktop ที่ซิงก์อยู่ในเครื่อง
//
// โครงสร้างในโฟลเดอร์ Drive:
//   สรุปไซต์งาน (Google Sheet หรือ .xlsx)
//   <วันที่>_<รหัส>_<ชื่อไซต์>/  รายละเอียด.txt + รูปทั้งหมด
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const SUMMARY_NAME = 'สรุปไซต์งาน';
const SUMMARY_HEADERS = ['ลำดับ', 'ชื่อไซต์งาน', 'รหัสจับตัวเลข', 'วันที่จับตัวเลข (สูงสุด 3 วัน)', 'ผู้ส่ง', 'วันเวลาที่ส่ง',
  'จำนวนรูป', 'พิกัด (รูปตัวเองกับไซต์)', 'แผนที่', 'โฟลเดอร์ไซต์', 'สรุปไซต์งาน'];

const clean = s => String(s || '').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '-';
const th = s => (s ? new Date(s).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '-');
const mapLink = p => (p && p.lat != null ? `https://www.google.com/maps?q=${p.lat},${p.lng}` : '');
const datesOf = s => (s.captureDates && s.captureDates.length ? s.captureDates : [s.captureDate]).filter(Boolean);

function folderName(site) {
  return `${site.captureDate || 'ไม่ระบุวันที่'}_${clean(site.code)}_${clean(site.siteName)}_${site.id.slice(0, 4)}`;
}

// รายการรูปพร้อมชื่อไฟล์ที่จะใช้ในไดรฟ์ เรียงตามหมวด
function photoEntries(site, categories) {
  const idx = k => categories.findIndex(c => c.key === k);
  return site.photos.slice().sort((a, b) => idx(a.category) - idx(b.category) || a.slot - b.slot).map(p => {
    const cat = categories[idx(p.category)];
    const label = cat.label.replace(/^\d+\.\s*/, '');
    const ext = path.extname(p.file);
    const name = `${String(idx(p.category)).padStart(2, '0')}_${clean(label)}${cat.slots > 1 ? `_${p.slot + 1}` : ''}${ext}`;
    return { p, name, mime: ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg' };
  });
}

function detailsText(site, db, categories) {
  const user = db.users.find(u => u.id === site.userId);
  const lines = [
    `ชื่อไซต์งาน: ${site.siteName}`,
    `รหัสจับตัวเลข: ${site.code}`,
    `วันที่จับตัวเลข: ${datesOf(site).map((d, i) => `วันที่ ${i + 1} = ${d}`).join(', ')}`,
    `ผู้ส่ง: ${user ? `${user.name} (${user.username})` : '-'}`,
    `วันเวลาที่ส่ง: ${th(site.submittedAt)}`,
    '', 'สรุปไซต์งาน:', site.summary || '-', '', '===== รายการรูปและพิกัด =====',
  ];
  for (const { p, name } of photoEntries(site, categories)) {
    lines.push(name, `   เวลาถ่าย: ${th(p.takenAt)}`);
    lines.push(p.lat != null
      ? `   พิกัด: ${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}${p.accuracy != null ? ` (±${Math.round(p.accuracy)} ม.)` : ''}  ${mapLink(p)}`
      : '   พิกัด: ไม่มี');
  }
  return lines.join('\r\n');
}

function summaryInfo(site, db) {
  const u = db.users.find(x => x.id === site.userId);
  const p = site.photos.find(x => x.category === 'selfie' && x.lat != null) || site.photos.find(x => x.lat != null);
  return {
    siteName: site.siteName, code: site.code, dates: datesOf(site).join(' / '), user: u ? u.name : '-',
    submittedAt: th(site.submittedAt), photoCount: site.photos.length,
    coords: p ? `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}` : '-', mapUrl: mapLink(p), summary: site.summary || '',
  };
}

// ================= วิธีหลัก: Google Apps Script =================
async function gasCall(url, key, body, timeoutMs = 120000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let text;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key, ...body }), redirect: 'follow', signal: ctl.signal });
    text = await r.text();
  } catch (e) {
    throw new Error('ติดต่อ Google ไม่ได้ (ตรวจสอบอินเทอร์เน็ต): ' + (e.cause?.code || e.message));
  } finally { clearTimeout(t); }
  let j;
  try { j = JSON.parse(text); } catch {
    throw new Error('Apps Script ตอบกลับไม่ถูกต้อง — ตรวจสอบว่า Deploy เป็น "เว็บแอป" และตั้ง "ผู้ที่มีสิทธิ์เข้าถึง: ทุกคน"');
  }
  if (j.error) throw new Error('Apps Script: ' + j.error);
  return j;
}

async function uploadSiteGas(site, { db, categories, uploadDir, gasUrl, gasKey }) {
  const f = await gasCall(gasUrl, gasKey, { action: 'folder', name: folderName(site), folderId: site.gasFolderId || null });
  site.gasFolderId = f.folderId;
  site.gasFolderUrl = f.url;
  for (const { p, name, mime } of photoEntries(site, categories)) {
    const data = fs.readFileSync(path.join(uploadDir, site.id, p.file)).toString('base64');
    await gasCall(gasUrl, gasKey, { action: 'file', folderId: f.folderId, name, mimeType: mime, data });
  }
  await gasCall(gasUrl, gasKey, { action: 'file', folderId: f.folderId, name: 'รายละเอียด.txt', text: detailsText(site, db, categories) });
  await gasCall(gasUrl, gasKey, { action: 'summary', siteId: site.id, folderUrl: f.url, folderName: folderName(site), headers: SUMMARY_HEADERS, info: summaryInfo(site, db) });
}

// ================= วิธีสำรอง: โฟลเดอร์ในเครื่อง =================
function exportSiteLocal(site, { db, categories, uploadDir, target }) {
  const dir = path.join(target, folderName(site));
  if (site.driveFolder && site.driveFolder !== path.basename(dir)) {
    fs.rmSync(path.join(target, site.driveFolder), { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  const keep = new Set(['รายละเอียด.txt']);
  for (const { p, name } of photoEntries(site, categories)) {
    fs.copyFileSync(path.join(uploadDir, site.id, p.file), path.join(dir, name));
    keep.add(name);
  }
  fs.writeFileSync(path.join(dir, 'รายละเอียด.txt'), '﻿' + detailsText(site, db, categories), 'utf8');
  for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.rmSync(path.join(dir, f), { force: true });
  site.driveFolder = path.basename(dir);
}

async function writeSummaryLocal({ db, target }) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(SUMMARY_NAME, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = SUMMARY_HEADERS.map((h, i) => ({ header: h, width: [7, 30, 16, 34, 20, 22, 10, 26, 14, 45, 50][i] }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F6B5C' } };
  const sites = db.sites.filter(s => s.status === 'submitted' && s.driveFolder)
    .sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
  sites.forEach((s, i) => {
    const x = summaryInfo(s, db);
    const row = ws.addRow([i + 1, x.siteName, x.code, x.dates, x.user, x.submittedAt, x.photoCount, x.coords,
      x.mapUrl ? { text: 'เปิดแผนที่', hyperlink: x.mapUrl } : '-', s.driveFolder, x.summary]);
    row.alignment = { vertical: 'top', wrapText: true };
    if (x.mapUrl) row.getCell(9).font = { color: { argb: 'FF1155CC' }, underline: true };
  });
  const file = SUMMARY_NAME + '.xlsx';
  const tmp = path.join(target, '~' + file);
  await wb.xlsx.writeFile(tmp);
  fs.renameSync(tmp, path.join(target, file));
}

module.exports = { gasCall, uploadSiteGas, exportSiteLocal, writeSummaryLocal, folderName };
