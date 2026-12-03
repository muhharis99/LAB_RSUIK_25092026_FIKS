'use strict';

const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const mysql = require('mysql');
const crypto = require('crypto');
const path = require('path');
const {
  sendMessage,
  getGatewayStatus,
  getQrDataUrl,
  requestNewQr,
  logoutAndSwitchAccount,
  restartConnection,
} = require('./sendMessage');

const app = express();
const port = Number(process.env.PORT || 9001);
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
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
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
  console.log('📡 http://192.168.0.18:' + port);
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
