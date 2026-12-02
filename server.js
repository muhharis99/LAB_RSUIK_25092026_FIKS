'use strict';

const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const mysql = require('mysql');
const crypto = require('crypto');
const {
  sendMessage,
  getGatewayStatus,
  getQrDataUrl,
  requestNewQr,
  logoutAndSwitchAccount,
  restartConnection,
} = require('./sendMessage');

const app = express();
const port = Number(process.env.PORT || 9000);
const adminUser = process.env.GATEWAY_ADMIN_USER || 'admin';
const adminPassword = process.env.GATEWAY_ADMIN_PASSWORD || '';
const adminToken = process.env.GATEWAY_ADMIN_TOKEN || '';
const adminEnabled = process.env.GATEWAY_ADMIN_ENABLED !== 'false';
const sessions = new Map();
const SESSION_TTL = 8 * 60 * 60 * 1000;

app.disable('x-powered-by');
app.use(cors({ origin: process.env.CORS_ORIGIN || '*', credentials: true }));
app.use(bodyParser.json({ limit: '50mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '50mb' }));

// Existing database pool retained for compatibility with the current deployment.
const db = mysql.createPool({
  host: '192.168.0.33',
  user: 'admin',
  password: 'admin3dp',
  database: 'rsiklaten',
  connectionLimit: 10,
});

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sessionToken(req) {
  const auth = String(req.get('authorization') || '').replace(/^Bearer\\s+/i, '');
  const cookie = String(req.get('cookie') || '').match(/(?:^|;\\s*)wa_admin_session=([a-f0-9]{64})(?:;|$)/);
  return auth || (cookie ? cookie[1] : '');
}

function authenticated(req) {
  const token = sessionToken(req);
  if (!token) return false;
  if (adminToken && safeEqual(token, adminToken)) return true;
  const expires = sessions.get(token);
  if (!expires) return false;
  if (expires < Date.now()) {
    sessions.delete(token);
    return false;
  }
  sessions.set(token, Date.now() + SESSION_TTL);
  return true;
}

function requireAdmin(req, res, next) {
  if (!adminEnabled) return res.status(404).json({ success: false, message: 'Dashboard admin dinonaktifkan.' });
  if (!authenticated(req)) return res.status(401).json({ success: false, message: 'Autentikasi admin diperlukan.' });
  return next();
}

app.get('/', (req, res) => {
  res.redirect(302, '/admin');
});

app.get('/health', (req, res) => {
  const state = getGatewayStatus();
  res.status(state.ready ? 200 : 503).json({
    success: state.ready,
    status: state.ready ? 'online' : 'not_ready',
    state: state.state,
    ready: state.ready,
  });
});

app.get('/status', (req, res) => {
  const state = getGatewayStatus();
  res.json({
    success: true,
    state: state.state,
    ready: state.ready,
    qrAvailable: state.qrAvailable,
    account: state.account,
    lastQrAt: state.lastQrAt,
    connectedAt: state.connectedAt,
    lastDisconnectReason: state.lastDisconnectReason,
    error: state.error,
  });
});

app.get('/admin', (req, res) => {
  if (!adminEnabled) return res.status(404).send('Dashboard admin dinonaktifkan.');
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  res.type('html').send(renderAdminDashboard());
});

app.post('/admin/login', (req, res) => {
  if (!adminEnabled) return res.status(404).json({ success: false, message: 'Dashboard admin dinonaktifkan.' });
  if (!adminPassword && !adminToken) {
    return res.status(503).json({ success: false, message: 'Atur GATEWAY_ADMIN_PASSWORD atau GATEWAY_ADMIN_TOKEN pada .env sebelum memakai dashboard.' });
  }
  const username = String(req.body?.username || '');
  const password = String(req.body?.password || '');
  const validPassword = adminPassword && safeEqual(password, adminPassword);
  const validToken = adminToken && safeEqual(password, adminToken);
  if (!safeEqual(username, adminUser) || (!validPassword && !validToken)) {
    return res.status(401).json({ success: false, message: 'Username atau password salah.' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_TTL);
  res.setHeader('Set-Cookie', 'wa_admin_session=' + token + '; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=28800');
  res.json({ success: true, message: 'Login berhasil.' });
});

app.post('/admin/logout', requireAdmin, (req, res) => {
  const token = sessionToken(req);
  if (token) sessions.delete(token);
  res.setHeader('Set-Cookie', 'wa_admin_session=; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=0');
  res.json({ success: true });
});

app.get('/admin/api/status', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...getGatewayStatus() });
});

app.get('/admin/api/qr', requireAdmin, (req, res) => {
  const qr = getQrDataUrl();
  if (!qr) return res.status(404).json({ success: false, message: 'QR belum tersedia. Buat QR baru atau tunggu proses pairing.' });
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, qr });
});

app.post('/admin/api/qr', requireAdmin, async (req, res) => {
  try {
    await requestNewQr();
    res.json({ success: true, message: 'Permintaan QR baru diterima. QR akan muncul setelah proses pairing dimulai.' });
  } catch (error) {
    res.status(409).json({ success: false, message: error.message || 'Tidak dapat membuat QR baru.' });
  }
});

app.post('/admin/api/restart', requireAdmin, async (req, res) => {
  try {
    await restartConnection();
    res.json({ success: true, message: 'Koneksi WhatsApp sedang diinisialisasi ulang.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Restart gagal.' });
  }
});

app.post('/admin/api/logout-account', requireAdmin, async (req, res) => {
  if (String(req.body?.confirm || '') !== 'LOGOUT') {
    return res.status(400).json({ success: false, message: 'Ketik LOGOUT untuk mengonfirmasi pergantian nomor.' });
  }
  try {
    await logoutAndSwitchAccount();
    res.json({ success: true, message: 'Sesi lama dihapus. Scan QR baru menggunakan nomor WhatsApp pengganti.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Logout akun gagal.' });
  }
});

app.post('/send', async (req, res) => {
  const { numbers, message } = req.body || {};
  if (!numbers || !message) {
    return res.status(400).json({ success: false, message: 'numbers dan message wajib diisi' });
  }
  try {
    const results = await sendMessage(numbers, message);
    const allSuccess = results.length > 0 && results.every((item) => item.status === 1);
    return res.status(allSuccess ? 200 : 207).json({ success: allSuccess, data: results });
  } catch (error) {
    console.error('❌ Error /send:', error.stack || error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Endpoint tidak ditemukan' });
});

const server = app.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log('\\n' + '='.repeat(60));
  console.log('🚀 WhatsApp Gateway Server');
  console.log('📡 http://192.168.0.93:' + port);
  console.log('🖥️ Admin dashboard: http://192.168.0.93:' + port + '/admin');
  console.log('📨 POST /send');
  console.log('❤️  GET  /health');
  if (!adminPassword && !adminToken) console.warn('⚠️ Dashboard admin terkunci: set GATEWAY_ADMIN_PASSWORD/GATEWAY_ADMIN_TOKEN pada .env');
  console.log('='.repeat(60) + '\\n');
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error('❌ Port ' + port + ' sedang digunakan proses lain. Jangan jalankan server.js kedua kali.');
  } else {
    console.error('❌ Server error:', error);
  }
});

function renderAdminDashboard() {
  return String.raw`<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RSUIK · WhatsApp LAB Gateway</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.8/dist/css/bootstrap.min.css" rel="stylesheet">
<link href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css" rel="stylesheet">
<style>
:root{--green:#168b55;--soft:#eaf6ef;--ink:#23312b;--muted:#738078;--line:#e4ebe6}
body{background:#f4f7f5;color:var(--ink);font:14px Arial,sans-serif}.top{background:#fff;border-bottom:1px solid var(--line)}
.brand{width:40px;height:40px;background:var(--soft);border-radius:12px;color:var(--green);display:grid;place-items:center;font-size:22px}
.shell{max-width:1180px;margin:auto;padding:30px 18px}.eyebrow{font-size:11px;letter-spacing:.12em;color:var(--green);font-weight:bold}
.card{border:1px solid var(--line);border-radius:15px;box-shadow:0 4px 18px #10251a08}.metric{font-size:25px;font-weight:700;letter-spacing:-.04em}.muted{color:var(--muted)}
.dot{height:9px;width:9px;border-radius:50%;background:#aab4ad;display:inline-block}.dot.ready{background:#16a05b}.dot.bad{background:#d34b4b}
.qrbox{min-height:290px;border:1px dashed #cbd9cf;border-radius:13px;display:grid;place-items:center;background:#fbfdfb;padding:16px}
.qrbox img{width:260px;max-width:100%;background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px}
.btn-success{background:var(--green);border-color:var(--green)}.hidden{display:none!important}
</style></head><body>
<header class="top"><div class="container py-3 d-flex justify-content-between align-items-center">
<div class="d-flex align-items-center gap-3"><div class="brand"><i class="bi bi-whatsapp"></i></div><div><b>RSUIK · WhatsApp Gateway</b><div class="small muted">Laboratorium · Control Center</div></div></div><span class="small muted">Admin Console</span></div></header>
<main class="shell">
<section id="login" class="card p-4 mx-auto" style="max-width:430px"><div class="eyebrow mb-2">AUTENTIKASI</div><h1 class="h4 fw-bold">Masuk ke Gateway</h1><p class="muted">Kelola perangkat WhatsApp laboratorium.</p>
<form id="loginForm"><label class="form-label">Username</label><input class="form-control mb-3" name="username" value="admin" autocomplete="username" required><label class="form-label">Password / Token</label><input class="form-control mb-3" name="password" type="password" autocomplete="current-password" required><button class="btn btn-success w-100">Masuk</button><div id="loginError" class="text-danger small mt-3"></div></form></section>
<section id="dash" class="hidden">
<div class="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-4"><div><div class="eyebrow mb-2">MONITORING PERANGKAT</div><h1 class="h3 fw-bold mb-1">Kontrol WhatsApp Laboratorium</h1><p class="muted mb-0">Status koneksi, pairing akun, dan diagnostik gateway.</p></div><div class="d-flex gap-2"><button id="refresh" class="btn btn-outline-secondary">Refresh</button><button id="logoutAdmin" class="btn btn-outline-danger">Keluar</button></div></div>
<div class="row g-3 mb-3">
<div class="col-md-4"><div class="card p-3 h-100"><div class="muted small">STATUS WHATSAPP</div><div class="d-flex align-items-center gap-2 mt-2"><span id="dot" class="dot"></span><span id="state" class="metric">STARTING</span></div><div id="hint" class="small muted mt-2">Memeriksa koneksi...</div></div></div>
<div class="col-md-4"><div class="card p-3 h-100"><div class="muted small">NOMOR AKUN TERTAUT</div><div id="number" class="metric mt-2">—</div><div id="name" class="small muted mt-2">Belum terhubung</div></div></div>
<div class="col-md-4"><div class="card p-3 h-100"><div class="muted small">GATEWAY API</div><div class="metric mt-2">PORT 9000</div><div class="small muted mt-2">POST /send · GET /health</div></div></div></div>
<div class="row g-3">
<div class="col-lg-7"><div class="card p-4 h-100"><div class="d-flex justify-content-between mb-3"><div><h2 class="h5 fw-bold mb-1">QR Pairing</h2><div class="small muted">QR hanya dapat dilihat admin yang login.</div></div><span id="qrStatus" class="badge text-bg-light">Menunggu</span></div>
<div class="qrbox"><div id="qrPlaceholder" class="text-center muted"><i class="bi bi-qr-code fs-1 d-block mb-2"></i>QR belum tersedia. Klik Buat QR Baru.</div><img id="qrImage" class="hidden" alt="WhatsApp QR"></div>
<div class="small muted mt-3">WhatsApp di HP → Perangkat tertaut → Tautkan perangkat.</div><div class="d-flex gap-2 mt-3"><button id="newQr" class="btn btn-success">Buat QR Baru</button><button id="getQr" class="btn btn-outline-secondary">Ambil QR</button></div></div></div>
<div class="col-lg-5"><div class="card p-4 h-100"><h2 class="h5 fw-bold">Manajemen Akun</h2><p class="small muted">Ganti nomor dengan melepas sesi akun saat ini, lalu scan akun baru.</p>
<div class="alert alert-warning small">Logout akan menghapus sesi perangkat WhatsApp yang sekarang tertaut.</div><button id="switch" class="btn btn-outline-danger w-100 mb-2">Logout & Ganti Nomor</button><button id="restart" class="btn btn-outline-success w-100">Restart Koneksi</button></div></div>
<div class="col-12"><div class="card p-4"><div class="d-flex justify-content-between"><h2 class="h5 fw-bold">Diagnostik</h2><button id="refreshDiag" class="btn btn-outline-secondary btn-sm">Perbarui</button></div>
<div class="row g-3 mt-1"><div class="col-md-3"><div class="small muted">QR TERAKHIR</div><b id="lastQr">—</b></div><div class="col-md-3"><div class="small muted">TERHUBUNG SEJAK</div><b id="connected">—</b></div><div class="col-md-6"><div class="small muted">ERROR TERAKHIR</div><b id="error" class="text-danger">Tidak ada</b></div></div><hr><span class="small muted">Health check:</span> <b id="health">Memeriksa...</b></div></div>
</div></section></main>
<script src="https://code.jquery.com/jquery-3.7.1.min.js"></script><script src="https://cdn.jsdelivr.net/npm/sweetalert2@11"></script>
<script>
$(function(){
 let timer=null;
 const api=o=>$.ajax($.extend({cache:false,dataType:'json'},o));
 const fmt=v=>v?new Date(v).toLocaleString('id-ID'):'—';
 function showDash(){ $('#login').addClass('hidden');$('#dash').removeClass('hidden');refresh();timer=setInterval(refresh,4000); }
 function showLogin(msg){if(timer)clearInterval(timer);$('#dash').addClass('hidden');$('#login').removeClass('hidden');$('#loginError').text(msg||'');}
 function qr(){api({url:'/admin/api/qr'}).done(d=>{$('#qrImage').attr('src',d.qr).removeClass('hidden');$('#qrPlaceholder').addClass('hidden');}).fail(x=>Swal.fire('QR belum tersedia',x.responseJSON?.message||'Tunggu QR dibuat.','info'));}
 function refresh(){api({url:'/admin/api/status'}).done(d=>{
 $('#state').text(d.state);$('#dot').toggleClass('ready',d.ready).toggleClass('bad',['ERROR','AUTH_FAILURE'].includes(d.state));
 $('#hint').text(d.ready?'WhatsApp siap mengirim PDF.':(d.qrAvailable?'QR tersedia untuk dipindai.':'Menunggu proses koneksi.'));
 $('#number').text(d.account?.number?'+'+d.account.number:'—');$('#name').text(d.account?.name||'Belum terhubung');
 $('#lastQr').text(fmt(d.lastQrAt));$('#connected').text(fmt(d.connectedAt));$('#error').text(d.error||'Tidak ada');
 $('#qrStatus').text(d.qrAvailable?'QR tersedia':(d.ready?'READY':d.state));$('#health').text(d.ready?'READY':'BELUM READY');
 if(d.qrAvailable)qr();else if(d.ready){$('#qrImage').addClass('hidden');$('#qrPlaceholder').removeClass('hidden').text('WhatsApp sudah terhubung.');}
 }).fail(x=>{if(x.status===401)showLogin('Sesi admin berakhir. Silakan login kembali.');});}
 function action(url,data,title){Swal.fire({title,text:'Tindakan ini memengaruhi koneksi WhatsApp.',icon:'warning',showCancelButton:true,confirmButtonText:'Lanjutkan',cancelButtonText:'Batal'}).then(r=>{if(!r.isConfirmed)return;api({url,type:'POST',contentType:'application/json',data:JSON.stringify(data||{})}).done(d=>{Swal.fire('Perintah diterima',d.message||'Berhasil.','success');setTimeout(refresh,1200);}).fail(x=>Swal.fire('Gagal',x.responseJSON?.message||'Permintaan gagal.','error'));});}
 $('#loginForm').on('submit',function(e){e.preventDefault();api({url:'/admin/login',type:'POST',contentType:'application/json',data:JSON.stringify({username:$('[name=username]').val(),password:$('[name=password]').val()})}).done(showDash).fail(x=>$('#loginError').text(x.responseJSON?.message||'Login gagal.'));});
 $('#refresh,#refreshDiag').on('click',refresh);$('#getQr').on('click',qr);
 $('#newQr').on('click',()=>action('/admin/api/qr',{},'Buat QR baru?'));
 $('#restart').on('click',()=>action('/admin/api/restart',{},'Restart koneksi WhatsApp?'));
 $('#switch').on('click',()=>Swal.fire({title:'Ganti nomor WhatsApp?',html:'Sesi akun sekarang akan dihapus. Ketik <b>LOGOUT</b> untuk melanjutkan.',input:'text',inputPlaceholder:'LOGOUT',icon:'warning',showCancelButton:true,confirmButtonText:'Logout & Ganti Nomor',preConfirm:v=>{if(v!=='LOGOUT'){Swal.showValidationMessage('Ketik LOGOUT dengan tepat.');return false;}return v;}}).then(r=>{if(!r.isConfirmed)return;api({url:'/admin/api/logout-account',type:'POST',contentType:'application/json',data:JSON.stringify({confirm:r.value})}).done(d=>{Swal.fire('Sesi dilepas',d.message,'success');setTimeout(refresh,1200);}).fail(x=>Swal.fire('Gagal',x.responseJSON?.message||'Logout gagal.','error'));}));
 $('#logoutAdmin').on('click',()=>api({url:'/admin/logout',type:'POST'}).always(()=>showLogin('Anda sudah keluar.')));
 api({url:'/admin/api/status'}).done(showDash).fail(()=>showLogin('Silakan login untuk mengelola gateway.'));
});
</script></body></html>`;
}

const server = app.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log('\\n' + '='.repeat(60));
  console.log('🚀 WhatsApp Gateway Server');
  console.log('📡 http://192.168.0.93:' + port);
  console.log('🖥️ Admin dashboard: http://192.168.0.93:' + port + '/admin');
  console.log('📨 POST /send');
  console.log('❤️  GET  /health');
  if (!adminPassword && !adminToken) console.warn('⚠️ Dashboard admin terkunci: set GATEWAY_ADMIN_PASSWORD/GATEWAY_ADMIN_TOKEN pada .env');
  console.log('='.repeat(60) + '\\n');
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error('❌ Port ' + port + ' sedang digunakan proses lain. Jangan jalankan server.js kedua kali.');
  } else {
    console.error('❌ Server error:', error);
  }
});

async function shutdown() {
  try {
    if (typeof db.end === 'function') db.end();
  } catch (_) {}
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { app, server, db };
