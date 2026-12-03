# WhatsApp Gateway — whatsapp-web.js

Stable Node.js WhatsApp Gateway using Express and whatsapp-web.js.

## Requirements

- Node.js 20+
- A WhatsApp account for device linking
- Chromium/Chrome managed by Puppeteer, installed by `whatsapp-web.js`

## Install

```bash
git clone https://github.com/muhharis99/lab_wa_new.git
cd lab_wa_new
npm install
cp .env.example .env
```

Keep the existing gateway network settings in `.env`, especially `PORT=9001` and `HOST=0.0.0.0`.

## Run

```bash
npm start
```

On the first run, scan the QR code shown in the terminal from WhatsApp → Settings → Linked devices → Link a device. The LocalAuth session is persisted under `WHATSAPP_SESSION_PATH` and reused after restart.

## API

### GET /health

Returns HTTP 200 only when WhatsApp is connected and ready; otherwise HTTP 503.

### GET /status

Returns the current gateway state.

### GET /qr

Returns whether a QR login is currently required. The QR is also rendered in the terminal.

### POST /send

This endpoint is kept compatible with the existing laboratory JavaScript client. It accepts the same payload format used by the old gateway:

```json
{
  "numbers": "081234567890",
  "message": "1234567Assalamualaikum..."
}
```

The first 7 digits of `message` are treated as `no_reg`. The gateway then downloads the laboratory PDF from `LAB_PDF_BASE_URL` using the filename `Hasil-Pemeriksaan-Laboratorium-{no_reg}.pdf` and sends that PDF with the remaining message as the caption.

Default PDF source:

```text
http://192.168.0.16/serverx/assets/rme/pdf/172.16.18.18
```

The laboratory JavaScript can therefore continue calling:

```text
http://192.168.0.93:9001/send
```

without opening `wa.me` when the gateway is ready and the PDF is available.

### POST /send-message

Headers:

```http
X-API-KEY: your-secret
Content-Type: application/json
```

Body:

```json
{
  "phone": "081234567890",
  "message": "Test pesan"
}
```

Supported phone formats include `081234567890`, `6281234567890`, and `+6281234567890`.

### POST /send-bulk

```json
{
  "numbers": ["081234567890", "62812345678901"],
  "message": "Test pesan",
  "delayMs": 1500
}
```

### POST /logout

Logs out the currently connected WhatsApp account, clears the LocalAuth session, and requires a new QR/login afterwards.

## Architecture

```text
Existing Lab JavaScript
        ↓
POST http://192.168.0.93:9001/send
        ↓
Express API
        ↓
WhatsAppManager
        ↓
Single whatsapp-web.js Client
        ↓
WhatsApp Web
```

Connection state is centralized. Only one client instance is maintained at a time, reconnect uses bounded exponential backoff, and messages are rejected until the `ready` event has established an operational client.

## Environment

See `.env.example`. Do not commit `.env`, session directories, `node_modules`, or logs.


## Admin dashboard — WhatsApp LAB

Dashboard control tersedia pada `/admin` di port gateway saat ini (default 9000). Halaman ini menyediakan status koneksi, nomor akun, QR pairing, restart, logout/ganti akun, dan health diagnostics.

Atur password admin yang kuat pada file `.env` sebelum membuka dashboard di jaringan:

```env
GATEWAY_ADMIN_ENABLED=true
GATEWAY_ADMIN_USER=admin
GATEWAY_ADMIN_PASSWORD=GANTI_DENGAN_PASSWORD_ACAK_YANG_KUAT
```

Jangan gunakan nilai placeholder dari `.env.example` sebagai password produksi.

Endpoint administrasi (semua API selain login memerlukan sesi admin):

- `GET /admin` — dashboard
- `POST /admin/login` — login
- `GET /admin/api/status` — status koneksi dan akun
- `GET /admin/api/qr` — QR privat
- `POST /admin/api/qr` — meminta QR baru ketika belum terhubung
- `POST /admin/api/restart` — restart client tanpa menghapus sesi
- `POST /admin/api/logout-account` — logout dan hapus sesi lama; body wajib `{"confirm":"LOGOUT"}`

Endpoint LAB yang sudah digunakan tetap dipertahankan: `POST /send`, body `{numbers,message}`, dan port 9001. Halaman root `/` diarahkan ke dashboard agar QR tidak tampil secara publik.

Pergantian nomor mengakhiri sesi WhatsApp yang tertaut saat ini. Setelah logout, pindai QR yang baru menggunakan akun pengganti. Lakukan deployment dari branch yang sudah ditinjau, kemudian uji QR, health, dan pengiriman PDF di server.
