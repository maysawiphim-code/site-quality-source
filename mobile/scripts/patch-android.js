// เพิ่มสิทธิ์ กล้อง/ตำแหน่ง/รูปภาพ และอนุญาตเชื่อมต่อ http ใน AndroidManifest.xml
const fs = require('fs');
const path = require('path');
const f = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
let s = fs.readFileSync(f, 'utf8');
const perms = [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.READ_MEDIA_IMAGES',
];
const lines = perms.filter(p => !s.includes(`"${p}"`)).map(p => `    <uses-permission android:name="${p}" />`);
lines.push('    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />');
lines.push('    <uses-feature android:name="android.hardware.location.gps" android:required="false" />');
lines.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
if (!s.includes('READ_EXTERNAL_STORAGE')) s = s.replace('</manifest>', lines.join('\n') + '\n</manifest>');
if (!s.includes('usesCleartextTraffic')) s = s.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
fs.writeFileSync(f, s);
console.log('AndroidManifest.xml patched');
