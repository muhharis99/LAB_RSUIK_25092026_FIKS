# RSUIK — WhatsApp LAB Gateway

Gateway WhatsApp khusus pengiriman hasil pemeriksaan laboratorium dalam bentuk dokumen PDF. Aplikasi menggunakan **Node.js 20+, Express, dan whatsapp-web.js**, dilengkapi dashboard admin untuk memantau koneksi, melakukan pairing, restart koneksi, dan mengganti akun WhatsApp.

> **Port default: 9001.** Port ini dipilih agar tidak berbenturan dengan layanan lama yang sudah menggunakan port 9000. Gateway ini berjalan sebagai service Node.js, bukan halaman PHP/Apache. Buka dashboard melalui port 9001.

## Daftar Isi

- [Fitur](#fitur)
- [Arsitektur dan alur pengiriman](#arsitektur-dan-alur-pengiriman)
- [Persyaratan](#persyaratan)
- [Instalasi di Ubuntu](#instalasi-di-ubuntu)
- [Konfigurasi environment](#konfigurasi-environment)
- [Menjalankan gateway](#menjalankan-gateway)
- [Dashboard admin dan pairing WhatsApp](#dashboard-admin-dan-pairing-whatsapp)
- [API](#api)
- [Format nomor dan PDF](#format-nomor-dan-pdf)
- [Pembaruan aplikasi](#pembaruan-aplikasi)
- [Menjalankan sebagai service systemd](#menjalankan-sebagai-service-systemd)
- [Troubleshooting](#troubleshooting)
- [Struktur repository](#struktur-repository)
- [Keamanan dan catatan operasional](#keamanan-dan-catatan-operasional)
- [Pemeriksaan otomatis](#pemeriksaan-otomatis)

## Fitur

- Dashboard admin pada `/admin`, dengan autentikasi username dan password.
- Monitoring status WhatsApp, nomor akun tertaut, nama akun, waktu pairing/koneksi, dan error terakhir.
- Menampilkan QR pairing secara privat setelah admin login.
- Meminta QR baru ketika WhatsApp belum siap.
- Restart client WhatsApp tanpa sengaja menghapus sesi perangkat.
- Logout akun dan menghapus sesi lokal untuk mengganti nomor WhatsApp.
- Endpoint kompatibel dengan klien laboratorium lama: `POST /send`.
- Mengunduh hasil pemeriksaan PDF dari server dokumen internal, kemudian mengirimkannya sebagai dokumen WhatsApp dengan caption.
- Normalisasi nomor ponsel Indonesia: awalan `0` atau `8` dikonversi menjadi kode negara `62`.
- LocalAuth menyimpan sesi agar pairing tidak perlu diulang setiap proses restart normal.

## Arsitektur dan alur pengiriman

```text
Aplikasi/JavaScript Laboratorium
        |
        | POST http://SERVER_IP:9001/send
        v
Express API (server.js)
        |
        v
sendMessage.js
        |
        +---- Unduh PDF dari server dokumen internal
        |
        +---- Resolve nomor penerima di WhatsApp
        |
        v
whatsapp-web.js + Puppeteer
        |
        v
WhatsApp penerima (dokumen PDF + caption)
```

Dashboard admin dan API gateway berjalan pada proses Node.js yang sama. Apache pada port 80 tidak menyajikan dashboard ini. Jangan membuka folder repository lewat URL seperti `http://SERVER_IP/NAMA_FOLDER`; gunakan `http://SERVER_IP:9001/admin`.

## Persyaratan

- Ubuntu/Linux server yang dapat mengakses jaringan WhatsApp dan server PDF internal.
- Node.js **20 atau lebih baru** dan npm.
- Git.
- Akses jaringan dari klien ke port TCP 9001.
- Akun WhatsApp yang akan ditautkan melalui Linked Devices.
- Puppeteer/Chromium sesuai instalasi dependency.
- Akses HTTP dari gateway menuju sumber PDF internal yang dikonfigurasi di `sendMessage.js`.

Periksa versi:

```bash
node --version
npm --version
git --version
```

## Instalasi di Ubuntu

### 1. Clone repository

Pilih direktori aplikasi di home user, bukan direktori publik Apache:

```bash
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/muhharis99/LAB_RSUIK_25092026_FIKS.git
cd LAB_RSUIK_25092026_FIKS
```

Lokasi contoh untuk user `rsik`:

```text
/home/rsik/apps/LAB_RSUIK_25092026_FIKS
```

### 2. Install dependency

```bash
npm install
```

Peringatan dependency deprecated atau audit vulnerability dari npm bukan berarti instalasi otomatis gagal. Baca hasil `npm audit` dan lakukan penanganan dependency secara terencana. Hindari `npm audit fix --force` tanpa meninjau dampak breaking changes.

### 3. Buat file konfigurasi

```bash
cp .env.example .env
nano .env
```

Atur dua akun dashboard pada file `.env` di server. Password hanya disimpan di server dan tidak dimasukkan ke repository:

```dotenv
PORT=9001
HOST=0.0.0.0
GATEWAY_ADMIN_ENABLED=true

GATEWAY_ADMIN_LAB_USER=LAB
GATEWAY_ADMIN_LAB_PASSWORD=ISI_PASSWORD_LAB

GATEWAY_ADMIN_EDP_USER=EDP
GATEWAY_ADMIN_EDP_PASSWORD=ISI_PASSWORD_EDP_YANG_KUAT

GATEWAY_ADMIN_TOKEN=
```

Hak akses:
- **LAB**: Data Gateway, Pengaturan Pairing WhatsApp, dan Riwayat Pengiriman. Termasuk aksi QR, restart/logout pairing, serta pengelolaan catatan riwayat.
- **EDP**: akses penuh ke seluruh tab, termasuk Diagnostik Gateway dan Integrasi Laboratorium/uji coba kirim.

Kode masih mendukung `GATEWAY_ADMIN_USER` dan `GATEWAY_ADMIN_PASSWORD` sebagai alias lama untuk akun LAB, tetapi utamakan variabel khusus `GATEWAY_ADMIN_LAB_*` dan `GATEWAY_ADMIN_EDP_*`. Jangan memakai placeholder untuk server operasional. Simpan file `.env` dan jangan commit ke Git.

### 4. Periksa sintaks konfigurasi

File `.env` dibaca melalui shell pada instruksi menjalankan di bawah; source ini bukan parser dotenv. Jika file diedit dari Windows dan memiliki CRLF, rapikan terlebih dahulu:

```bash
sed -i 's/\r$//' .env
bash -n .env
```

Jika `bash -n .env` tidak mengeluarkan error, muat variabel:

```bash
set -a
source ./.env
set +a
```

Pastikan nilai penting tersedia tanpa mencetak password:

```bash
printf 'PORT=%s\nHOST=%s\nADMIN_USER=%s\n' "$PORT" "$HOST" "$GATEWAY_ADMIN_USER"
if [ -n "$GATEWAY_ADMIN_PASSWORD" ]; then echo "ADMIN_PASSWORD terisi"; else echo "ADMIN_PASSWORD kosong"; fi
```

> Jangan menjalankan `cat .env` lalu membagikan output-nya. File tersebut memuat password.

### 5. Periksa port

Gateway baru menggunakan port 9001. Periksa apakah port tersedia:

```bash
sudo ss -ltnp | grep ':9001'
```

Jika tidak ada output, tidak terlihat proses yang sedang listen pada port tersebut. Jika sudah digunakan proses lain, identifikasi prosesnya dahulu dan jangan mematikannya secara sembarang.

Port 9000 yang digunakan layanan lama tidak perlu dihentikan atau diubah.

### 6. Jalankan pemeriksaan kode

```bash
npm run check
```

Pemeriksaan ini menjalankan `node --check` untuk `server.js` dan `sendMessage.js`, lalu pengujian kontrak dashboard.

### 7. Jalankan gateway

Dari direktori repository dan terminal yang sama, setelah `.env` dimuat:

```bash
node server.js
```

Biarkan proses tetap berjalan. Log awal menampilkan informasi server. Jika port digunakan, Node.js akan mengeluarkan pesan `EADDRINUSE`.

## Konfigurasi environment

Contoh file konfigurasi terdapat pada [`.env.example`](.env.example).

| Variabel | Nilai contoh/default | Keterangan |
|---|---|---|
| `PORT` | `9001` | Port HTTP gateway. |
| `HOST` | `0.0.0.0` | Bind ke seluruh interface agar dapat diakses dari LAN. |
| `LOG_LEVEL` | `info` | Contoh level log; tidak seluruh opsi konfigurasi pada contoh dipakai oleh kode saat ini. |
| `API_KEY` | placeholder | Ada pada contoh environment, tetapi jangan menganggapnya melindungi endpoint `/send`; autentikasi API key belum diterapkan pada route tersebut. |
| `CORS_ORIGIN` | `*` | Asal CORS yang digunakan Express. Batasi untuk lingkungan operasional sesuai asal klien yang benar-benar diperlukan. |
| `JSON_LIMIT` | `2mb` | Ada pada contoh; body parser di `server.js` saat ini menetapkan limit 50mb secara langsung. |
| `WHATSAPP_SESSION_PATH` | `./tokens/session01` | Ada pada contoh; sesi LocalAuth yang digunakan kode saat ini disimpan pada direktori `.wwebjs_auth` di folder repository. |
| `MESSAGE_DELAY_MS` | `1500` | Ada pada contoh; kode pengiriman saat ini memakai jeda internal 4000 ms antar penerima jika ada lebih dari satu nomor. |
| `MAX_RECONNECT_DELAY_MS` | `30000` | Ada pada contoh; bukan konfigurasi aktif yang dibaca oleh `sendMessage.js` saat ini. |
| `READY_TIMEOUT_MS` | `60000` | Ada pada contoh; waktu tunggu koneksi di kode saat ini ditetapkan 60000 ms secara langsung. |
| `GATEWAY_ADMIN_ENABLED` | `true` | Mengaktifkan dashboard admin; nilai literal `false` menonaktifkannya. |
| `GATEWAY_ADMIN_LAB_USER` | `LAB` | Username dengan akses Data Gateway, Pairing, dan Riwayat. |
| `GATEWAY_ADMIN_LAB_PASSWORD` | wajib diatur di server | Password akun LAB. |
| `GATEWAY_ADMIN_EDP_USER` | `EDP` | Username administrator dengan akses penuh. |
| `GATEWAY_ADMIN_EDP_PASSWORD` | wajib diatur di server | Password akun EDP. Gunakan password kuat. |
| `GATEWAY_ADMIN_USER` / `GATEWAY_ADMIN_PASSWORD` | alias lama | Tetap didukung sebagai fallback kredensial LAB bila variabel khusus LAB belum diisi. |
| `GATEWAY_ADMIN_TOKEN` | kosong | Token programatik opsional dengan hak akses penuh EDP. Simpan secara rahasia. |

**Penting:** `.env.example` juga memuat beberapa variabel kompatibilitas/rencana konfigurasi yang belum dibaca oleh kode saat ini. Nilai operasional yang benar-benar dipakai harus mengikuti `server.js` dan `sendMessage.js`, bukan asumsi dari nama variabel saja.

## Menjalankan gateway

Perintah standar setelah environment dimuat:

```bash
cd ~/apps/LAB_RSUIK_25092026_FIKS
set -a
source ./.env
set +a
node server.js
```

Alamat dari komputer lain pada LAN (sesuaikan IP server):

- Dashboard: `http://192.168.0.18:9001/admin`
- Root: `http://192.168.0.18:9001/` (redirect ke dashboard)
- Health: `http://192.168.0.18:9001/health`
- Status: `http://192.168.0.18:9001/status`

Gunakan IP aktual server Anda. Contoh `192.168.0.18` adalah alamat instalasi yang digunakan dalam panduan deployment ini, bukan alamat yang ditetapkan otomatis oleh aplikasi.

### Akses firewall

Jika UFW aktif dan klien LAN perlu mengakses dashboard, izinkan hanya jaringan internal yang sesuai. Contoh (sesuaikan subnet):

```bash
sudo ufw status
sudo ufw allow from 192.168.0.0/24 to any port 9001 proto tcp
```

Jangan membuka port dashboard ke internet publik tanpa reverse proxy HTTPS, pembatasan akses, dan hardening keamanan.

## Tema antarmuka

Dashboard menggunakan tema yang diadaptasi dari stylesheet Bootstrap 3.1.0 yang disediakan untuk proyek ini, sambil mempertahankan layout responsif dan komponen Bootstrap 5 yang sudah digunakan oleh halaman.

- Font utama: `"Helvetica Neue", Helvetica, Arial, sans-serif`.
- Ukuran dasar: `12px`, line-height `1.428571`, warna teks `#333`, latar `#F5F5F5`.
- Skala heading: H1 36px, H2 28px, H3 24px, H4 15px, H5 14px, H6 12px.
- Input: tinggi 24px, padding horizontal 6px, font 12px, border `#ccc`, dengan inset shadow.
- Tombol primary/coral: `#fd7c55`, hover `#e06d4a`.
- Tombol success: `#5cb85c`, hover `#47a447`.
- Tombol info: `#2196F3`, hover `#1976D2`.
- Tombol danger: `#e84646`, hover `#bd2929`.
- Tabel memakai garis `#ddd/#ccc`, padding 8px, dan line-height yang sama dengan body.

Warna hijau pada section bar rumah sakit dan komposisi dua kolom tetap mengikuti tampilan formulir RSUIK yang telah dipilih. Login menggunakan skala heading dan input dari stylesheet tema yang sama.

## Uji coba pengiriman dari dashboard admin

Tab **Integrasi Laboratorium** menyediakan form uji coba untuk satu nomor WhatsApp tujuan, pesan teks, dan/atau file gambar serta PDF. Satu atau beberapa jenis konten dapat dikirim dalam satu submit dengan urutan teks, gambar, kemudian PDF. Gambar dikirim sebagai media gambar, sedangkan PDF dikirim sebagai dokumen.

Tombol **Simpan** menampilkan konfirmasi sebelum benar-benar mengirim. Pengiriman menggunakan endpoint admin-protected `POST /admin/api/test-send`; autentikasi admin wajib. Endpoint ini terpisah dari kontrak produksi `POST /send`, sehingga aplikasi rumah sakit yang sudah memakai `numbers` dan `message` tidak berubah.

Batas file: gambar JPG/PNG/WEBP/GIF maksimal 8 MB; PDF maksimal 16 MB; pesan teks maksimal 4.000 karakter. Caption gambar dan PDF opsional. Gunakan nomor uji yang Anda miliki atau nomor yang sudah memberikan izin menerima pesan. Pengiriman mengirim pesan WhatsApp sungguhan dan dapat tercatat di ponsel penerima.

Hasil uji ikut dicatat di Riwayat Pengiriman dengan label **UJI COBA**, nomor tujuan tersamarkan, jenis konten, status, dan tahapan proses. Isi pesan teks/caption tidak disimpan. File upload hanya diproses dalam memori dan tidak disimpan sebagai file permanen di server.

## Pemulihan koneksi WhatsApp otomatis

Gateway menjalankan supervisor reconnect otomatis di dalam proses Node.js. Supervisor bekerja terpisah dari systemd dan memulihkan sesi WhatsApp tanpa menghentikan HTTP server pada port 9001.

Perilaku pemulihan:
- Event `disconnected` menandai client tidak READY dan menjadwalkan pembuatan ulang client.
- Watchdog memeriksa status koneksi setiap 15 detik. Jika client READY tetapi `getState()` gagal atau tidak lagi `CONNECTED`, supervisor memulai pemulihan.
- Kegagalan inisialisasi saat startup maupun saat reconnect juga dijadwalkan ulang.
- Jarak retry bertahap: 5, 10, 20, 40, lalu maksimal 60 detik. Hanya satu proses reconnect yang boleh berjalan dalam satu waktu.
- Client baru memakai direktori LocalAuth yang sama. Jika sesi tersimpan masih valid, WhatsApp dapat kembali READY tanpa scan QR.
- Jika sesi tidak valid atau akun telah logout, event QR menghentikan retry otomatis dan dashboard menampilkan QR untuk pairing manual.
- Jika terjadi `AUTH_FAILURE`, sistem tidak membuat loop Chromium tanpa batas; admin perlu melakukan pairing ulang.
- Event dari client lama yang sudah diganti diabaikan agar tidak menimpa status client baru.

Tombol **Restart Koneksi** tetap melakukan reset client terkontrol. Tombol **Logout & Ganti Nomor** tetap menghapus sesi lama dan memulai pairing baru; supervisor tidak mencoba menyambungkan kembali akun lama saat proses logout berlangsung. Penghentian systemd melalui SIGTERM/SIGINT membersihkan timer watchdog/reconnect dan menutup client WhatsApp sebelum proses berakhir.

Dashboard menampilkan status `RECONNECTING`, jumlah percobaan, dan perkiraan waktu retry berikutnya. Status kembali `READY` setelah koneksi berhasil.

Restart manual juga menjaga pengiriman yang sedang berlangsung. Gateway menahan permintaan kirim baru, menunggu pengiriman aktif selesai maksimal 20 detik, lalu menutup client WhatsApp. Penutupan Puppeteer diberi batas 8 detik; jika Chromium tidak merespons, proses browser lama dihentikan dan diverifikasi telah keluar sebelum client baru dibuat. Bila pengiriman belum selesai dalam batas waktu, restart dibatalkan dengan HTTP 409 agar pesan tidak sengaja terputus. Pengiriman otomatis internal yang sedang memulihkan ProtocolError dapat menjalankan reset tanpa menunggu dirinya sendiri.

## Riwayat pengiriman PDF LAB

Dashboard admin menyediakan tab **Riwayat Pengiriman** dengan DataTables untuk menampilkan hasil pengiriman dari endpoint `POST /send`.

Informasi yang ditampilkan:
- Waktu permintaan pengiriman.
- Nomor registrasi (7 karakter awal `message`).
- Nomor tujuan dalam bentuk tersamarkan.
- Nama file PDF.
- Status: diproses, terkirim, atau gagal.
- Proses terakhir serta detail tahapan pengiriman.

Tahapan yang dicatat meliputi permintaan diterima, pengambilan PDF, PDF berhasil diunduh, penerima WhatsApp ditemukan, retry ketika terjadi gangguan protokol, dan hasil akhir pengiriman. Riwayat diperbarui otomatis saat tab terbuka dan dapat dicari, diurutkan, serta dipaginasi melalui DataTables.

Administrator dapat menghapus satu catatan melalui tombol **Hapus** pada kolom Aksi. Penghapusan meminta konfirmasi SweetAlert, hanya berlaku untuk catatan berstatus akhir (`SENT`, `FAILED`, atau `PARTIAL`), serta ditolak untuk pengiriman yang masih berlangsung. Penghapusan hanya menghapus catatan dari `data/send-history.json`; tidak menghapus file PDF sumber dan tidak membatalkan pesan WhatsApp yang sudah terkirim. Endpoint `DELETE /admin/api/send-history/:id` dilindungi sesi admin.

Penyimpanan memakai file lokal `data/send-history.json` pada server gateway (bukan tabel database). Maksimal 1.000 catatan terbaru disimpan secara default; jumlahnya dapat diubah melalui `SEND_HISTORY_MAX_RECORDS`. File riwayat tidak masuk Git. Nomor tujuan disamarkan dan isi pesan/caption tidak disimpan. Endpoint pembacaan riwayat `GET /admin/api/send-history` dilindungi autentikasi administrator.

Riwayat mulai tercatat setelah fitur ini dipasang. Pengiriman yang terjadi sebelum pemasangan tidak dapat ditampilkan secara retroaktif karena sebelumnya hanya dicetak ke terminal.

## Konvensi penulisan script

Kode browser dan backend mengikuti pola penulisan yang digunakan pada script RME/Askep Kerohanian sebagai referensi proyek:

- JavaScript browser dibungkus dengan `jQuery(function ($) { ... })` dan menggunakan `'use strict';`.
- Variabel menggunakan `var` dan nama fungsi/variabel menggunakan camelCase yang jelas.
- Fungsi utama ditulis sebagai deklarasi fungsi bernama, bukan callback arrow yang sulit ditelusuri.
- Request AJAX menyimpan referensi `xhr`, memakai blok `success`, `error`, dan `complete`, serta dapat dibatalkan ketika request sebelumnya masih aktif.
- Penanganan pesan error dipusatkan pada helper agar respons `message` atau `pesan` dapat ditampilkan konsisten.
- Struktur view, stylesheet, dan JavaScript dipisahkan menjadi file masing-masing.

Pada Node.js, pola yang sama diterapkan sejauh sesuai dengan CommonJS dan Express; kontrak route, payload, lifecycle WhatsApp, serta pengiriman PDF tetap dipertahankan.

## Dashboard admin dan pairing WhatsApp

1. Pastikan proses `node server.js` berjalan.
2. Buka `http://SERVER_IP:9001/admin` dari browser klien yang dapat menjangkau server.
3. Login dengan akun **LAB** atau **EDP** sesuai peran yang diberikan.
4. Dashboard memuat menu sesuai peran login. Server juga memeriksa peran pada endpoint; menyembunyikan tab di browser bukan satu-satunya lapisan pengamanan.
5. Dashboard menampilkan status koneksi, nomor dan nama akun bila tersedia, QR pairing, waktu QR/koneksi, dan error terakhir.
5. Jika QR tersedia, buka WhatsApp pada ponsel: **Settings/Pengaturan → Linked devices/Perangkat tertaut → Link a device/Tautkan perangkat**, lalu scan QR.
6. Tunggu status menjadi `READY`. Status ini menunjukkan client WhatsApp siap digunakan oleh kode gateway.

Navigasi dashboard berada pada tab di bagian atas konten: **Data Gateway**, **Pengaturan Pairing WhatsApp**, **Diagnostik Gateway**, **Integrasi Laboratorium**, dan **Riwayat Pengiriman**. Menu yang tampil mengikuti role akun: LAB hanya melihat tiga menu operasional, sedangkan EDP melihat seluruh menu. Sidebar hanya menampilkan informasi unit, status koneksi, serta akun WhatsApp; tombol **Keluar** tersedia di header administrator.

Fungsi dashboard:

- **Refresh:** memperbarui status.
- **Buat QR Baru:** meminta proses pairing baru jika WhatsApp belum `READY`.
- **Ambil QR:** mengambil QR privat yang tersedia.
- **Restart Koneksi:** menjalankan reset/re-inisialisasi client tanpa sengaja menghapus LocalAuth.
- **Logout & Ganti Nomor:** mengakhiri sesi akun saat ini, menghapus direktori sesi `.wwebjs_auth`, lalu memulai pairing akun baru. Tindakan ini memutus akun WhatsApp yang tertaut; lakukan hanya ketika memang ingin mengganti akun.
- **Keluar:** mengakhiri sesi login dashboard.

**Pembagian hak akses dashboard:**

| Menu/Fungsi | LAB | EDP |
|---|:---:|:---:|
| Data Gateway | ✓ | ✓ |
| Pengaturan Pairing WhatsApp (QR, Restart, Logout/Ganti Nomor) | ✓ | ✓ |
| Riwayat Pengiriman (Detail dan Hapus catatan selesai) | ✓ | ✓ |
| Diagnostik Gateway | — | ✓ |
| Integrasi Laboratorium dan Uji Coba Kirim | — | ✓ |

Hak akses diperiksa di backend. Akun LAB menerima HTTP 403 bila mencoba memanggil endpoint uji kirim secara langsung; menyembunyikan tab di browser bukan satu-satunya pengaman. Respons status untuk akun LAB juga tidak menyertakan detail error/disconnect diagnostik EDP.

Sesi admin disimpan di memori proses dan memiliki masa berlaku 8 jam. Restart proses menghapus sesi admin sehingga admin harus login kembali. Sesi perangkat WhatsApp disimpan terpisah melalui LocalAuth.

### Konfirmasi logout dashboard

Tombol **Keluar** menampilkan dialog konfirmasi SweetAlert2 terlebih dahulu. Pilihan **Tidak** membatalkan logout dan mempertahankan sesi dashboard. Pilihan **Ya** menjalankan `POST /admin/logout`, menghapus sesi admin di server, lalu mengembalikan tampilan ke halaman login awal dan mereset form serta tab dashboard.

## API

Base URL contoh: `http://192.168.0.18:9001`.

### Endpoint monitoring

| Method | Path | Autentikasi | Keterangan |
|---|---|---|---|
| GET | `/` | Tidak ada | Redirect ke `/admin`. |
| GET | `/health` | Tidak ada | HTTP 200 jika client WhatsApp ready; HTTP 503 jika belum ready. |
| GET | `/status` | Tidak ada | Status runtime, QR tersedia/tidak, data akun dan informasi koneksi. |

### Endpoint dashboard

| Method | Path | Autentikasi | Keterangan |
|---|---|---|---|
| GET | `/admin` | Halaman login | Mengirim halaman dashboard. |
| POST | `/admin/login` | Kredensial login | Membuat sesi admin dan cookie `wa_admin_session`. |
| POST | `/admin/logout` | Sesi admin | Mengakhiri sesi admin. |
| GET | `/admin/api/status` | Sesi admin | Status WhatsApp dan data diagnostik. |
| GET | `/admin/api/qr` | Sesi admin | Mengambil QR pairing privat jika tersedia. |
| POST | `/admin/api/qr` | Sesi admin | Meminta QR baru saat belum ready. |
| POST | `/admin/api/restart` | Sesi admin | Restart koneksi WhatsApp. |
| POST | `/admin/api/logout-account` | Sesi admin | Menghapus sesi akun tertaut setelah konfirmasi. |

Route administrasi yang dilindungi memerlukan cookie sesi admin yang diterbitkan saat login. Login mengembalikan cookie `HttpOnly`, `SameSite=Strict`, dengan masa berlaku 8 jam.

Contoh body login:

```json
{
  "username": "admin",
  "password": "PASSWORD_ADMIN_ANDA"
}
```

Contoh body logout akun WhatsApp:

```json
{
  "confirm": "LOGOUT"
}
```

### Endpoint pengiriman hasil laboratorium

`POST /send` menerima body JSON:

```json
{
  "numbers": "081234567890",
  "message": "1234567Assalamualaikum, hasil pemeriksaan laboratorium Anda terlampir."
}
```

Ketentuan:

- `numbers` wajib berisi nomor tujuan. Beberapa nomor dapat dipisahkan dengan koma.
- `message` wajib diisi.
- Tujuh karakter pertama pada `message` dipakai sebagai `no_reg`.
- Sisa teks setelah tujuh karakter pertama menjadi caption dokumen.
- Gateway mengunduh file bernama `Hasil-Pemeriksaan-Laboratorium-{no_reg}.pdf`, lalu mengirim sebagai dokumen.
- Respons HTTP 200 menunjukkan seluruh penerima berhasil; 207 menunjukkan hasil sebagian/tidak seluruhnya sukses; 400 untuk input wajib yang kosong; 500 untuk error proses.

Contoh pemanggilan dengan cURL:

```bash
curl -i -X POST http://127.0.0.1:9001/send \
  -H 'Content-Type: application/json' \
  --data '{
    "numbers": "081234567890",
    "message": "1234567Assalamualaikum, hasil pemeriksaan Anda terlampir."
  }'
```

Contoh beberapa nomor:

```json
{
  "numbers": "081234567890, 082233445566",
  "message": "1234567Hasil pemeriksaan laboratorium terlampir."
}
```

**Catatan autentikasi:** pada kode saat ini, route `POST /send` belum menggunakan middleware API key. Variabel `API_KEY` pada `.env.example` tidak boleh dianggap sebagai proteksi aktif untuk endpoint ini. Batasi akses jaringan ke endpoint tersebut sampai autentikasi dan pembatasan akses diterapkan.

### Endpoint yang tidak tersedia pada implementasi saat ini

Dokumentasi lama pernah menyebut `GET /qr`, `POST /send-message`, `POST /send-bulk`, dan `POST /logout`. Route tersebut tidak terdaftar dalam `server.js` yang ada di branch `main` saat dokumentasi ini diperbarui. Gunakan endpoint yang tercantum pada tabel di atas.

## Format nomor dan PDF

### Normalisasi nomor

Kode normalisasi saat ini:

- Nomor dengan awalan `0`: awalan diganti menjadi `62`.
- Nomor dengan awalan `8`: ditambah awalan `62`.
- Nomor dengan awalan `62`: dipertahankan.
- Karakter selain angka dihapus sebelum normalisasi.

Contoh:

| Input | Hasil |
|---|---|
| `081234567890` | `6281234567890` |
| `81234567890` | `6281234567890` |
| `6281234567890` | `6281234567890` |
| `+6281234567890` | `6281234567890` |

Setelah normalisasi, client menggunakan resolusi nomor WhatsApp untuk mendapatkan ID penerima sebelum mengirim dokumen.

### Sumber file PDF

Saat ini URL dasar PDF ditetapkan langsung pada `sendMessage.js`:

```text
http://192.168.0.16/serverx/assets/rme/pdf/172.16.18.18/Hasil-Pemeriksaan-Laboratorium-
```

Gateway menambahkan `{no_reg}.pdf` pada bagian akhir URL tersebut. Contohnya:

```text
Hasil-Pemeriksaan-Laboratorium-1234567.pdf
```

Persyaratan operasional:

- Server gateway harus dapat mengakses alamat sumber PDF.
- File harus tersedia dan dapat diunduh oleh user/proses Node.js.
- Timeout pengunduhan saat ini 30 detik.
- Ukuran PDF maksimal 16 MB.
- Respons yang tidak diawali signature `%PDF` dicatat sebagai peringatan pada log (tidak otomatis ditolak oleh pemeriksaan signature tersebut).

Jika alamat server atau struktur direktori PDF berubah, sesuaikan konstanta `PDF_URL_BASE` di `sendMessage.js`, lakukan review, pengujian, dan deployment kembali.

## Pembaruan aplikasi

Sebelum update, simpan perubahan lokal penting dan pastikan Anda berada pada folder repository.

```bash
cd ~/apps/LAB_RSUIK_25092026_FIKS
git status
git fetch origin
git checkout main
git pull --ff-only origin main
npm install
npm run check
```

File `.env` dan sesi WhatsApp lokal tidak masuk Git karena dikecualikan oleh `.gitignore`. Hindari menghapus `.wwebjs_auth` ketika melakukan pembaruan biasa; direktori tersebut menyimpan sesi WhatsApp yang telah ditautkan.

Jika `git pull` menolak karena terdapat perubahan lokal, jangan langsung memakai `git reset --hard`. Periksa `git status` dan simpan atau tinjau perubahan tersebut terlebih dahulu.

## Menjalankan sebagai service systemd

**Mode operasional yang direkomendasikan adalah systemd.** Service ini menjaga proses Node.js tetap berjalan setelah terminal dan sesi desktop ditutup, serta menjalankan gateway otomatis ketika Ubuntu boot. Service akan otomatis dimulai lagi jika proses Node.js gagal secara tidak terduga.

### Installer otomatis

Setelah repository diperbarui dan konfigurasi `.env` serta dependency sudah tersedia, jalankan:

```bash
cd /home/rsik/apps/LAB_RSUIK_25092026_FIKS

sudo bash scripts/install-systemd.sh
```

Installer memeriksa file `.env`, direktori dependency, user service, hak akses direktori aplikasi/LocalAuth, port 9001, dan instance gateway yang sedang aktif. Installer tidak mematikan instance gateway aktif secara otomatis karena dapat memutus sesi WhatsApp atau membuat dua proses memakai LocalAuth yang sama.

Default deployment:
- User service: `rsik`.
- Direktori aplikasi: `/home/rsik/apps/LAB_RSUIK_25092026_FIKS`.
- Environment: `/home/rsik/apps/LAB_RSUIK_25092026_FIKS/.env`.
- User service: `rsik`.
- Direktori aplikasi: `/home/rsik/apps/LAB_RSUIK_25092026_FIKS`.
- Environment: `/home/rsik/apps/LAB_RSUIK_25092026_FIKS/.env`.
- Node.js: dideteksi dari login shell user service; instalasi NVM didukung.
- Unit file: `/etc/systemd/system/rsuik-lab-gateway.service`.

Installer menjalankan `command -v node` dalam login shell milik user service, memvalidasi binary Node sebagai user tersebut, lalu mengisi template unit dengan path absolut Node.js, direktori NVM, home user, group, dan direktori aplikasi. Dengan demikian, service tidak bergantung pada PATH milik root atau terminal interaktif.

Jika deteksi otomatis gagal, tentukan path absolut yang diperoleh dari `command -v node` sebagai user aplikasi. Contoh untuk instalasi saat ini:

```bash
sudo env NODE_BIN=/home/rsik/.nvm/versions/node/v24.23.0/bin/node bash scripts/install-systemd.sh
```

Variabel `APP_USER`, `APP_DIR`, dan `NODE_BIN` dapat diatur untuk deployment lain. Installer tidak perlu memakai `nvm use` saat service berjalan karena unit memakai path absolut ke binary Node.js.

### Pemeriksaan dan kontrol

```bash
sudo systemctl status rsuik-lab-gateway --no-pager
sudo journalctl -u rsuik-lab-gateway -f
sudo systemctl restart rsuik-lab-gateway
sudo systemctl stop rsuik-lab-gateway
sudo systemctl start rsuik-lab-gateway
sudo systemctl disable rsuik-lab-gateway
```

- `enable`: otomatis berjalan saat boot.
- `restart`: restart seluruh gateway dan proses WhatsApp; sesi LocalAuth tetap dipertahankan.
- `stop`: menghentikan HTTP gateway dan koneksi WhatsApp seluruhnya.
- `disable`: menonaktifkan auto-start ketika boot.

### Perilaku tombol dashboard

Tombol **Logout** hanya mengakhiri sesi administrator dashboard. Tombol **Logout & Ganti Nomor** hanya melepas akun WhatsApp lama, menghapus sesi LocalAuth, lalu menginisialisasi client baru agar QR nomor pengganti dapat dipindai. Kedua tombol tersebut **tidak menghentikan systemd service atau proses HTTP Node.js**. Gateway tetap hidup pada port 9001 agar admin dapat login kembali dan melakukan pairing.

Untuk menghentikan seluruh service, gunakan `sudo systemctl stop rsuik-lab-gateway`. Jangan gunakan tombol pergantian nomor sebagai cara mematikan server.

### Catatan keamanan dan operasional

- Jangan menjalankan `node server.js` manual bersamaan dengan systemd service; keduanya memakai port dan direktori LocalAuth yang sama.
- `EnvironmentFile` systemd harus memakai format assignment `KEY=value` sederhana; jangan menggunakan `source`, `export`, command substitution, atau sintaks shell lain di file tersebut.
- File `.env` harus dapat dibaca oleh user service. Batasi permission dan aksesnya.
- Pastikan user service dapat menulis direktori repository yang dipakai LocalAuth, terutama `.wwebjs_auth`.
- Proses Chromium/Puppeteer berjalan sebagai user service `rsik`; jangan menjalankan service dengan root hanya untuk mengatasi masalah browser.
- Untuk instalasi NVM, installer menggunakan path absolut Node.js yang terdeteksi dari login shell user service serta menambah direktori binary itu ke PATH service.
- Restart otomatis hanya berlaku untuk kegagalan proses; penghentian manual melalui `systemctl stop` tidak memicu restart.


## Troubleshooting

### Dashboard menampilkan pesan bahwa password admin belum diatur

Penyebab umum: proses Node.js tidak menerima `GATEWAY_ADMIN_PASSWORD`.

Jika dijalankan secara manual:

```bash
cd ~/apps/LAB_RSUIK_25092026_FIKS
set -a
source ./.env
set +a
node server.js
```

Pastikan `.env` berisi password dan variabel tidak kosong. Jika menggunakan systemd, periksa `EnvironmentFile` dan log service.

### `source .env` menghasilkan `: command not found`

File mungkin memakai CRLF atau ada baris bukan assignment shell.

```bash
sed -i 's/\r$//' .env
bash -n .env
```

Periksa setiap baris harus berbentuk `NAMA_VARIABEL=nilai`. Jangan menampilkan atau membagikan password saat mengirim log troubleshooting.

### Port 9001 sudah digunakan

```bash
sudo ss -ltnp | grep ':9001'
```

Identifikasi proses yang memakai port. Jangan menghentikan proses yang tidak dikenal atau layanan gateway lain tanpa memastikan fungsinya. Port 9000 milik service lama tidak perlu diubah oleh instalasi ini.

### Browser menampilkan Forbidden dari Apache

Anda kemungkinan membuka alamat port 80 atau URL berbasis folder Apache. Gunakan:

```text
http://SERVER_IP:9001/admin
```

### Login berhasil tetapi dashboard meminta login lagi

Pastikan browser menerima cookie, hostname/IP yang dipakai konsisten, dan waktu sistem server benar. Sesi admin berada di memori proses dan akan hilang jika proses Node.js restart.

### QR belum tersedia

Tunggu proses WhatsApp melakukan inisialisasi. Periksa log terminal atau:

```bash
curl -i http://127.0.0.1:9001/status
curl -i http://127.0.0.1:9001/health
```

Route `/health` akan memberi HTTP 503 ketika WhatsApp belum ready. Dashboard admin dapat mengambil QR ketika QR tersedia dan admin telah login.

### WhatsApp tidak menjadi READY

Periksa konektivitas internet, proses Chromium/Puppeteer, izin direktori sesi, dan log Node.js. Hindari menghapus `.wwebjs_auth` sebagai langkah awal karena tindakan tersebut dapat memaksa pairing ulang. Gunakan fitur restart dashboard dahulu; logout akun hanya jika memang perlu menautkan akun baru.

### PDF gagal dikirim

Periksa:
- `no_reg` 7 karakter pertama pada `message` benar.
- File PDF tersedia di server dokumen internal.
- Server gateway dapat mengakses URL PDF.
- Ukuran file tidak melebihi 16 MB.
- WhatsApp berstatus `READY`.
- Nomor tujuan terdaftar di WhatsApp.

## Struktur repository

```text
LAB_RSUIK_25092026_FIKS/
├── .github/
│   └── workflows/
├── tests/
│   └── admin-dashboard-contract.js
├── .env.example
├── .gitignore
├── README.md
├── package.json
├── package-lock.json
├── public/
│   ├── admin.html
│   └── assets/
│       ├── admin.css
│       └── admin.js
├── sendMessage.js
└── server.js
```

- `server.js`: Express HTTP server, route dashboard dan API, autentikasi admin, monitoring, serta static route khusus untuk asset dashboard pada `/assets`.
- `public/admin.html`: struktur view dashboard dan halaman login.
- `public/assets/admin.css`: theme RSUIK, typography, form control, warna, layout, dan responsivitas.
- `public/assets/admin.js`: interaksi dashboard berbasis jQuery, login, pemantauan status, QR pairing, aksi koneksi, diagnostik, dan integrasi API.
- `sendMessage.js`: client `whatsapp-web.js`, LocalAuth, pairing QR, pengunduhan PDF, normalisasi nomor, pengiriman dokumen, dan fungsi pengelolaan koneksi.
- `.env.example`: contoh variabel environment.
- `tests/admin-dashboard-contract.js`: pengujian kontrak endpoint dan fitur dashboard.
- `.github/workflows/ci.yml`: workflow pemeriksaan otomatis.

## Keamanan dan catatan operasional

**Periksa poin berikut sebelum mengoperasikan gateway di jaringan produksi:**

1. **Kredensial database:** `server.js` saat ini memuat host, username, password, dan nama database MySQL secara langsung di source code. Pindahkan kredensial ke environment/secret, rotasi password yang pernah tersimpan di repository, dan batasi hak akses database. Jangan menyalin nilai kredensial ke dokumentasi.
2. **Proteksi endpoint pengiriman:** route `POST /send` saat ini belum meminta API key/session admin. Batasi akses hanya dari host/aplikasi yang memerlukan dan implementasikan autentikasi sebelum membuka akses yang lebih luas.
3. **CORS:** contoh `CORS_ORIGIN=*` terlalu luas untuk layanan internal produksi. Atur allowlist origin yang benar-benar dibutuhkan.
4. **HTTP dan cookie:** dashboard saat ini menggunakan cookie `HttpOnly` dan `SameSite=Strict`, tetapi cookie belum diberi atribut `Secure`. Tempatkan di belakang HTTPS sebelum akses melalui jaringan yang tidak sepenuhnya tepercaya.
5. **Jaringan:** batasi port 9001 ke subnet/host internal yang memerlukan. Jangan publish port langsung ke internet.
6. **Sesi WhatsApp:** lindungi direktori `.wwebjs_auth` karena berisi kredensial sesi tertaut. Jangan mengunggahnya ke Git atau membagikannya.
7. **Backup dan pergantian akun:** backup konfigurasi secara aman. Logout akun melalui dashboard menghapus sesi lokal dan membutuhkan scan QR baru.
8. **Dependency:** tinjau hasil `npm audit` dan release dependency secara terpisah. Jangan menggunakan `npm audit fix --force` tanpa membaca perubahan versi dan risiko kompatibilitas.

Gateway ini memakai otomasi WhatsApp Web melalui `whatsapp-web.js`; dokumentasi ini tidak menyatakan bahwa sistem merupakan WhatsApp Business Platform/API resmi Meta.

## Pemeriksaan otomatis

GitHub Actions menjalankan workflow CI pada push ke `main`/branch fitur yang dikonfigurasi dan pada pull request menuju `main`. Perintah pemeriksaan lokal:

```bash
npm run check
```

Tes ini memvalidasi sintaks JavaScript dan kontrak dasar endpoint/dashboard. Tes tersebut **bukan** pengujian end-to-end terhadap WhatsApp aktif, QR pairing nyata, database produksi, akses server PDF, atau keberhasilan pengiriman dokumen ke nomor penerima.

---

## Informasi deployment contoh

| Item | Nilai |
|---|---|
| Repository | `muhharis99/LAB_RSUIK_25092026_FIKS` |
| Direktori contoh | `/home/rsik/apps/LAB_RSUIK_25092026_FIKS` |
| Port gateway | `9001` |
| URL dashboard contoh | `http://192.168.0.18:9001/admin` |
| Endpoint kirim PDF | `POST /send` |
| Sesi WhatsApp | `.wwebjs_auth/` |
| Teknologi | Node.js, Express, whatsapp-web.js, Puppeteer |
