'use strict';

var express = require('express');
var bodyParser = require('body-parser');
var cors = require('cors');
var mysql = require('mysql');
var crypto = require('crypto');
var path = require('path');
var sendHistory = require('./sendHistory');
var adminAccess = require('./adminAccess');
var {
  sendMessage,
  sendTestMessage,
  getGatewayStatus,
  getQrDataUrl,
  requestNewQr,
  logoutAndSwitchAccount,
  restartConnection,
  shutdownWhatsApp,
} = require('./sendMessage');

var app = express();
var port = Number(process.env.PORT || 9001);
var adminToken = process.env.GATEWAY_ADMIN_TOKEN || '';
var edpAdminUser = process.env.GATEWAY_ADMIN_EDP_USER || 'EDP';
var adminAccounts = adminAccess.createAccounts(process.env);
var adminEnabled = process.env.GATEWAY_ADMIN_ENABLED !== 'false';
var sessions = new Map();
var sessionTtl = 8 * 60 * 60 * 1000;

app.disable('x-powered-by');
app.use(cors({ origin: process.env.CORS_ORIGIN || '*', credentials: true }));
app.use(bodyParser.json({ limit: '50mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '50mb' }));

// Static dashboard assets are served separately from the protected HTML route.
app.use('/assets', express.static(path.join(__dirname, 'public', 'assets'), {
  dotfiles: 'deny',
  index: false,
  maxAge: 0,
}));

// Existing database pool retained for compatibility with the current deployment.
var db = mysql.createPool({
  host: '192.168.0.33',
  user: 'admin',
  password: 'admin3dp',
  database: 'rsiklaten',
  connectionLimit: 10,
});

function safeEqual(a, b) {
  var left = Buffer.from(String(a || ''));
  var right = Buffer.from(String(b || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sessionToken(req) {
  var auth = String(req.get('authorization') || '').replace(/^Bearer\\s+/i, '');
  var cookie = String(req.get('cookie') || '').match(/(?:^|;\\s*)wa_admin_session=([a-f0-9]{64})(?:;|$)/);
  return auth || (cookie ? cookie[1] : '');
}

function getAdminIdentity(req) {
  var token = sessionToken(req);
  if (!token) return null;

  if (adminToken && safeEqual(token, adminToken)) {
    return {
      username: edpAdminUser,
      role: 'EDP',
      permissions: adminAccess.permissionsFor('EDP'),
      token: true,
    };
  }

  var session = sessions.get(token);
  if (!session || typeof session !== 'object') return null;

  if (session.expiresAt < Date.now()) {
    sessions.delete(token);
    return null;
  }

  session.expiresAt = Date.now() + sessionTtl;
  sessions.set(token, session);

  return {
    username: session.username,
    role: session.role,
    permissions: adminAccess.permissionsFor(session.role),
  };
}

function requireAdmin(req, res, next) {
  if (!adminEnabled) {
    return res.status(404).json({
      success: false,
      message: 'Dashboard admin dinonaktifkan.',
    });
  }

  var identity = getAdminIdentity(req);

  if (!identity) {
    return res.status(401).json({
      success: false,
      message: 'Autentikasi admin diperlukan.',
    });
  }

  req.admin = identity;
  return next();
}

function requireFullAdmin(req, res, next) {
  return requireAdmin(req, res, function () {
    if (!adminAccess.canAccess(req.admin.role, 'integration')) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        message: 'Fitur ini hanya dapat diakses oleh administrator EDP.',
      });
    }

    return next();
  });
}

app.get('/', function (req, res) {
  res.redirect(302, '/admin');
});

app.get('/health', function (req, res) {
  var state = getGatewayStatus();
  res.status(state.ready ? 200 : 503).json({
    success: state.ready,
    status: state.ready ? 'online' : 'not_ready',
    state: state.state,
    ready: state.ready,
  });
});

app.get('/status', function (req, res) {
  var state = getGatewayStatus();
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

app.get('/admin', function (req, res) {
  if (!adminEnabled) return res.status(404).send('Dashboard admin dinonaktifkan.');
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.post('/admin/login', function (req, res) {
  if (!adminEnabled) {
    return res.status(404).json({
      success: false,
      message: 'Dashboard admin dinonaktifkan.',
    });
  }

  if (!adminAccounts.length && !adminToken) {
    return res.status(503).json({
      success: false,
      message: 'Atur GATEWAY_ADMIN_LAB_PASSWORD dan GATEWAY_ADMIN_EDP_PASSWORD pada .env sebelum memakai dashboard.',
    });
  }

  var username = String(req.body?.username || '').trim();
  var password = String(req.body?.password || '');
  var identity = adminAccess.authenticate(
    username,
    password,
    adminAccounts,
    adminToken,
    edpAdminUser
  );

  if (!identity) {
    return res.status(401).json({
      success: false,
      message: 'Username atau password salah.',
    });
  }

  var token = crypto.randomBytes(32).toString('hex');
  var session = {
    username: identity.username,
    role: identity.role,
    expiresAt: Date.now() + sessionTtl,
  };

  sessions.set(token, session);
  res.setHeader('Set-Cookie', 'wa_admin_session=' + token + '; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=28800');
  res.set('Cache-Control', 'no-store');

  return res.json({
    success: true,
    message: 'Login berhasil.',
    admin: {
      username: identity.username,
      role: identity.role,
      permissions: adminAccess.permissionsFor(identity.role),
    },
  });
});

app.post('/admin/logout', requireAdmin, function (req, res) {
  var token = sessionToken(req);
  if (token) sessions.delete(token);
  res.setHeader('Set-Cookie', 'wa_admin_session=; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=0');
  res.json({ success: true });
});

app.get('/admin/api/session', requireAdmin, function (req, res) {
  res.set('Cache-Control', 'no-store');
  res.json({
    success: true,
    admin: {
      username: req.admin.username,
      role: req.admin.role,
      permissions: req.admin.permissions,
    },
  });
});

app.get('/admin/api/status', requireAdmin, function (req, res) {
  var gatewayStatus = getGatewayStatus();

  // LAB needs connection state for Data Gateway and Pairing, but diagnostic
  // details are reserved for the full EDP administrator role.
  if (req.admin.role !== 'EDP') {
    gatewayStatus = {
      ...gatewayStatus,
      error: null,
      lastDisconnectReason: null,
    };
  }

  res.set('Cache-Control', 'no-store');
  return res.json({
    success: true,
    ...gatewayStatus,
  });
});

app.get('/admin/api/send-history', requireAdmin, function (req, res) {
  var limit = parseInt(req.query.limit, 10);

  if (!Number.isInteger(limit) || limit < 1) {
    limit = 100;
  }

  limit = Math.min(limit, 500);

  try {
    var records = sendHistory.ambilRiwayat(limit);

    res.set('Cache-Control', 'no-store');
    return res.json({
      success: true,
      total: records.length,
      data: records,
    });
  } catch (error) {
    console.error('Gagal mengambil riwayat pengiriman:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Riwayat pengiriman tidak dapat dibaca.',
    });
  }
});

app.delete('/admin/api/send-history/:id', requireAdmin, function (req, res) {
  var recordId = String(req.params.id || '');

  if (!/^[a-f0-9]{32}$/i.test(recordId)) {
    return res.status(400).json({
      success: false,
      message: 'ID riwayat tidak valid.',
    });
  }

  try {
    var result = sendHistory.hapusRiwayat(recordId);

    if (result.status === 'NOT_FOUND') {
      return res.status(404).json({
        success: false,
        message: 'Riwayat tidak ditemukan atau sudah dihapus.',
      });
    }

    if (result.status === 'IN_PROGRESS') {
      return res.status(409).json({
        success: false,
        message: 'Riwayat masih dalam proses pengiriman dan belum dapat dihapus.',
      });
    }

    res.set('Cache-Control', 'no-store');
    return res.json({
      success: true,
      message: 'Riwayat pengiriman berhasil dihapus.',
      id: result.id,
    });
  } catch (error) {
    console.error('Gagal menghapus riwayat pengiriman:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Riwayat pengiriman gagal dihapus.',
    });
  }
});

app.post('/admin/api/test-send', requireFullAdmin, async function (req, res) {
  var { number, text, image, pdf } = req.body || {};
  var contentTypes = [];

  if (String(text || '').trim()) contentTypes.push('text');
  if (image) contentTypes.push('image');
  if (pdf) contentTypes.push('pdf');

  if (!number || !contentTypes.length) {
    return res.status(400).json({
      success: false,
      message: 'Nomor tujuan dan minimal satu jenis pesan wajib diisi.',
    });
  }

  var fileNames = [];

  if (image && image.name) fileNames.push(path.basename(String(image.name)));
  if (pdf && pdf.name) fileNames.push(path.basename(String(pdf.name)));
  if (contentTypes.indexOf('text') !== -1) fileNames.unshift('Pesan teks');

  var historyId = null;

  try {
    historyId = sendHistory.buatRiwayat({
      number: number,
      noReg: 'UJI',
      source: 'TEST',
      contentTypes: contentTypes,
      fileName: fileNames.join(', ') || 'Uji coba WhatsApp',
    });
  } catch (historyError) {
    console.error('Gagal membuat riwayat uji coba:', historyError.message);
  }

  try {
    var result = await sendTestMessage(number, {
      text: text,
      image: image,
      pdf: pdf,
    }, function (status, detail) {
      if (!historyId) return;

      try {
        sendHistory.tambahLangkah(historyId, status, detail);
      } catch (historyError) {
        console.error('Gagal memperbarui riwayat uji coba:', historyError.message);
      }
    });

    if (historyId) {
      sendHistory.selesaikanRiwayat(
        historyId,
        'SENT',
        'Uji coba berhasil dikirim ke ' + result.numberMasked + '.'
      );
    }

    return res.json({
      success: true,
      message: 'Uji coba berhasil dikirim.',
      data: result,
    });
  } catch (error) {
    var sentTypes = Array.isArray(error.sentTypes) ? error.sentTypes : [];
    var partial = sentTypes.length > 0;
    var finalStatus = partial ? 'PARTIAL' : 'FAILED';
    var errorMessage = error.message || 'Kesalahan tidak diketahui.';
    var detailMessage = partial
      ? 'Sebagian konten berhasil dikirim (' + sentTypes.join(', ') + '). Pengiriman berikutnya gagal: ' + errorMessage
      : 'Uji coba gagal: ' + errorMessage;

    if (historyId) {
      try {
        sendHistory.selesaikanRiwayat(historyId, finalStatus, detailMessage);
      } catch (historyError) {
        console.error('Gagal menyimpan status gagal uji coba:', historyError.message);
      }
    }

    console.error('Gagal mengirim uji coba WhatsApp:', error.stack || error.message);
    return res.status(400).json({
      success: false,
      partial: partial,
      message: detailMessage,
      data: {
        sent: sentTypes,
      },
    });
  }
});

app.get('/admin/api/qr', requireAdmin, function (req, res) {
  var qr = getQrDataUrl();
  if (!qr) return res.status(404).json({ success: false, message: 'QR belum tersedia. Buat QR baru atau tunggu proses pairing.' });
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, qr });
});

app.post('/admin/api/qr', requireAdmin, async function (req, res) {
  try {
    await requestNewQr();
    res.json({ success: true, message: 'Permintaan QR baru diterima. QR akan muncul setelah proses pairing dimulai.' });
  } catch (error) {
    res.status(409).json({ success: false, message: error.message || 'Tidak dapat membuat QR baru.' });
  }
});

app.post('/admin/api/restart', requireAdmin, async function (req, res) {
  try {
    await restartConnection();
    res.json({ success: true, message: 'Pengiriman aktif telah selesai. Koneksi WhatsApp sedang diinisialisasi ulang.' });
  } catch (error) {
    var statusCode = error.code === 'SEND_IN_PROGRESS' ? 409 : 500;
    res.status(statusCode).json({
      success: false,
      code: error.code || 'RESTART_FAILED',
      message: error.message || 'Restart gagal.',
    });
  }
});

app.post('/admin/api/logout-account', requireAdmin, async function (req, res) {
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

app.post('/send', async function (req, res) {
  var { numbers, message } = req.body || {};
  if (!numbers || !message) {
    return res.status(400).json({ success: false, message: 'numbers dan message wajib diisi' });
  }
  try {
    var results = await sendMessage(numbers, message);
    var allSuccess = results.length > 0 && results.every(function (item) {
      return item.status === 1;
    });
    return res.status(allSuccess ? 200 : 207).json({ success: allSuccess, data: results });
  } catch (error) {
    console.error('❌ Error /send:', error.stack || error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.use(function (req, res) {
  res.status(404).json({ success: false, message: 'Endpoint tidak ditemukan' });
});

var server = app.listen(port, process.env.HOST || '0.0.0.0', function () {
  console.log('\\n' + '='.repeat(60));
  console.log('🚀 WhatsApp Gateway Server');
  console.log('📡 http://192.168.0.18:' + port);
  console.log('🖥️ Admin dashboard: http://192.168.0.93:' + port + '/admin');
  console.log('📨 POST /send');
  console.log('❤️  GET  /health');
  if (!adminAccounts.length && !adminToken) console.warn('⚠️ Dashboard admin terkunci: set GATEWAY_ADMIN_LAB_PASSWORD dan GATEWAY_ADMIN_EDP_PASSWORD pada .env');
  console.log('='.repeat(60) + '\\n');
});

server.on('error', function (error) {
  if (error.code === 'EADDRINUSE') {
    console.error('❌ Port ' + port + ' sedang digunakan proses lain. Jangan jalankan server.js kedua kali.');
  } else {
    console.error('❌ Server error:', error);
  }
});

var shutdownPromise = null;

async function shutdown() {
  if (shutdownPromise) return shutdownPromise;

  shutdownPromise = (async function () {
    console.log('🛑 Menghentikan HTTP server dan WhatsApp reconnect supervisor...');

    try {
      await shutdownWhatsApp();
    } catch (error) {
      console.error('❌ WhatsApp shutdown error:', error.message);
    }

    try {
      if (typeof db.end === 'function') db.end();
    } catch (_) {}

    server.close(function () {
      process.exit(0);
    });
  })();

  return shutdownPromise;
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { app, server, db };
