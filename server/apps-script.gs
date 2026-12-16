/**
 * คุณภาพไซต์งาน — ตัวเชื่อม Google Drive อัตโนมัติ
 * วางโค้ดนี้ใน script.google.com แล้ว Deploy เป็น "เว็บแอป"
 *   - เรียกใช้ในฐานะ: ฉัน (บัญชีที่แก้ไขโฟลเดอร์ปลายทางได้)
 *   - ผู้ที่มีสิทธิ์เข้าถึง: ทุกคน
 * (ระบบป้องกันด้วยรหัสลับ SECRET_KEY — อย่าเผยแพร่โค้ดนี้)
 */
const FOLDER_ID = '__FOLDER_ID__';
const SECRET_KEY = '__SECRET_KEY__';
const SUMMARY_NAME = 'สรุปไซต์งาน';

function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents);
    if (b.key !== SECRET_KEY) return out_({ error: 'รหัสลับไม่ถูกต้อง' });
    const root = DriveApp.getFolderById(FOLDER_ID);
    switch (b.action) {
      case 'ping':
        return out_({ ok: true, folderName: root.getName(), folderUrl: root.getUrl() });
      case 'folder': return out_(folder_(root, b));
      case 'file': return out_(file_(b));
      case 'summary': return out_(withLock_(() => summary_(root, b)));
      case 'deleteSummary': return out_(withLock_(() => deleteSummary_(root, b)));
      default: return out_({ error: 'unknown action' });
    }
  } catch (err) {
    return out_({ error: String(err && err.message || err) });
  }
}

function doGet() {
  return out_({ ok: true, app: 'site-quality-drive' });
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// สร้างโฟลเดอร์ไซต์ หรือถ้ามีอยู่แล้ว ล้างไฟล์เดิมเพื่อส่งใหม่
function folder_(root, b) {
  let f = null;
  if (b.folderId) {
    try { f = DriveApp.getFolderById(b.folderId); if (f.isTrashed()) f = null; } catch (e) { f = null; }
  }
  if (f) {
    f.setName(b.name);
    const files = f.getFiles();
    while (files.hasNext()) files.next().setTrashed(true);
  } else {
    f = root.createFolder(b.name);
  }
  return { folderId: f.getId(), url: f.getUrl() };
}

function file_(b) {
  const folder = DriveApp.getFolderById(b.folderId);
  const blob = b.text != null
    ? Utilities.newBlob('﻿' + b.text, 'text/plain', b.name)
    : Utilities.newBlob(Utilities.base64Decode(b.data), b.mimeType || 'image/jpeg', b.name);
  const file = folder.createFile(blob);
  return { ok: true, id: file.getId() };
}

function getSheet_(root, headers) {
  const it = root.getFilesByName(SUMMARY_NAME);
  let ss = null;
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed() && f.getMimeType() === MimeType.GOOGLE_SHEETS) { ss = SpreadsheetApp.openById(f.getId()); break; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create(SUMMARY_NAME);
    DriveApp.getFileById(ss.getId()).moveTo(root);
  }
  const sh = ss.getSheets()[0];
  if (headers && sh.getLastRow() === 0) {
    const all = headers.concat(['รหัสอ้างอิงระบบ']);
    sh.getRange(1, 1, 1, all.length).setValues([all]).setFontWeight('bold').setFontColor('#ffffff').setBackground('#0f6b5c');
    sh.setFrozenRows(1);
    [50, 220, 120, 200, 140, 150, 80, 170, 90, 260, 320].forEach((w, i) => sh.setColumnWidth(i + 1, w));
    sh.hideColumns(all.length);
  }
  return sh;
}

function findRow_(sh, siteId) {
  const last = sh.getLastRow();
  if (last < 2) return -1;
  const col = sh.getLastColumn();
  const ids = sh.getRange(2, col, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === siteId) return i + 2;
  return -1;
}

const q_ = s => String(s).replace(/"/g, '""');

function summary_(root, b) {
  const sh = getSheet_(root, b.headers);
  const x = b.info;
  let row = findRow_(sh, b.siteId);
  if (row < 0) row = sh.getLastRow() + 1;
  const values = [[
    row - 1, x.siteName, "'" + x.code, x.dates, x.user, x.submittedAt, x.photoCount, x.coords,
    x.mapUrl ? '=HYPERLINK("' + q_(x.mapUrl) + '","เปิดแผนที่")' : '-',
    '=HYPERLINK("' + q_(b.folderUrl) + '","' + q_(b.folderName) + '")',
    x.summary, b.siteId,
  ]];
  sh.getRange(row, 1, 1, values[0].length).setValues(values).setVerticalAlignment('top').setWrap(true);
  return { ok: true, row: row };
}

function deleteSummary_(root, b) {
  const sh = getSheet_(root, null);
  const row = findRow_(sh, b.siteId);
  if (row > 0) {
    sh.deleteRow(row);
    const last = sh.getLastRow();
    if (last >= 2) sh.getRange(2, 1, last - 1, 1).setValues(Array.from({ length: last - 1 }, (_, i) => [i + 1]));
  }
  return { ok: true };
}
