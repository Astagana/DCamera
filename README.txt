KAMERA LIVE - versi aplikasi Android (Capacitor) + web

A. BUAT APK (butuh Node 18+, Android Studio / Android SDK, JDK 17)
   1. npm install
   2. npm run android:add      (membuat folder android + menambah izin kamera/mikrofon)
   3. npm run apk              (hasil: android/app/build/outputs/apk/debug/app-debug.apk)
      atau npm run open        (buka di Android Studio, lalu Run di HP)
   Setiap ubah file di www/, jalankan npm run sync.

B. WEB (Vercel, statis)
   vercel --prod    (outputDirectory sudah diatur ke www)

Live Photo:
- Di aplikasi Android, tiap jepretan Live otomatis masuk galeri HP sebagai
  Motion Photo (satu file .jpg, bergerak di Google Photos / galeri Samsung).
- Di web, tombol Simpan mengunduh file Motion Photo yang sama.
- Live Photo asli iPhone (.HEIC + .MOV) butuh plugin Swift native, belum ada di sini.

C. BUILD APK TANPA ANDROID STUDIO (GitHub Actions)
   1. Upload ISI folder ini ke repo GitHub (branch main).
   2. Tab Actions > Build APK > tunggu selesai (sekitar 5-8 menit).
   3. Buka run terakhir > Artifacts > kamera-live-apk > unduh app-debug.apk.
   Vercel hanya untuk hosting versi web, tidak bisa membuat APK.
