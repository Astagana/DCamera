// Menambah izin kamera, mikrofon, dan simpan media ke AndroidManifest.xml
const fs = require('fs');
const f = 'android/app/src/main/AndroidManifest.xml';
let x = fs.readFileSync(f, 'utf8');
const perms = [
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="32'
];
let add = '';
perms.forEach(p => { if (!x.includes(p.split('"')[0])) add += `    <uses-permission android:name="${p}" />\n`; });
if (!x.includes('android.hardware.camera')) add += '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n';
x = x.replace('</manifest>', add + '</manifest>');
fs.writeFileSync(f, x);
console.log('AndroidManifest.xml diperbarui');
