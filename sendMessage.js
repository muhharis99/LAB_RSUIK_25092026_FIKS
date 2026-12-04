'use strict';

var fs = require('fs');
var path = require('path');
var axios = require('axios');
var qrcodeTerminal = require('qrcode-terminal');
var QRCode = require('qrcode');
var sendHistory = require('./sendHistory');
var reconnectPolicy = require('./reconnectPolicy');
var clientLifecycle = require('./clientLifecycle');

/**
 * whatsapp-web.js 1.34.7 currently has a media-send regression where the
 * enumerable MediaData.__x_id can overwrite the outgoing Msg model id.
 * The upstream issue documents deleting message.__x_id after message
 * construction as the workaround.
 *
 * This patch is applied automatically so this project does not require a
 * manual edit inside node_modules every time the gateway is installed.
 */
function patchWhatsAppWebMediaBug() {
  var utilsPath = path.join(
    __dirname,
    'node_modules',
    'whatsapp-web.js',
    'src',
    'util',
    'Injected',
    'Utils.js'
  );

  if (!fs.existsSync(utilsPath)) {
    console.warn('⚠️ Utils.js whatsapp-web.js tidak ditemukan; patch media dilewati.');
    return;
  }

  var source = fs.readFileSync(utilsPath, 'utf8');

  if (source.includes('delete message.__x_id;')) {
    console.log('✅ Patch media whatsapp-web.js sudah aktif');
    return;
  }

  var markerRegex = /(\.\.\.extraOptions,\r?\n\s*\};)/;
  var match = source.match(markerRegex);

  if (!match) {
    console.warn('⚠️ Marker Utils.js tidak cocok; patch media tidak diterapkan.');
    return;
  }

  var backupPath = `${utilsPath}.backup`;
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(utilsPath, backupPath);
  }

  source = source.replace(
    markerRegex,
    `$1\n        // Workaround whatsapp-web.js media regression (MediaData.__x_id)\n        delete message.__x_id;`
  );

  fs.writeFileSync(utilsPath, source, 'utf8');
  console.log('✅ Patch media whatsapp-web.js berhasil diterapkan');
}

// Apply patch BEFORE whatsapp-web.js is initialized.
patchWhatsAppWebMediaBug();

var { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');

var client = null;
var clientReady = false;
var isResetting = false;
var initializing = false;
var currentState = 'STARTING';
var qrDataUrl = null;
var lastError = null;
var lastQrAt = null;
var connectedAt = null;
var lastDisconnectReason = null;
var reconnectTimer = null;
var watchdogTimer = null;
var reconnectAttempt = 0;
var reconnectRunning = false;
var watchdogRunning = false;
var shuttingDown = false;
var reconnectAt = null;
var reconnectReason = null;
var lastClientInitAt = 0;
var lifecycleGeneration = 0;
var activeLifecycleOperation = null;
var activeDeliveryCount = 0;
var restartRequested = false;

var config = {
  PORT: 9001,
  MESSAGE_DELAY: 4000,
  READY_TIMEOUT: 60000,
  DOWNLOAD_TIMEOUT: 30000,
  PDF_MAX_MB: 16,
  PDF_URL_BASE:
    'http://192.168.0.16/serverx/assets/rme/pdf/172.16.18.18/Hasil-Pemeriksaan-Laboratorium-',
  RECONNECT_BASE_DELAY_MS: 5000,
  RECONNECT_MAX_DELAY_MS: 60000,
  WATCHDOG_INTERVAL_MS: 15000,
  RESTART_SEND_DRAIN_TIMEOUT_MS: 20000,
  CLIENT_DESTROY_TIMEOUT_MS: 8000,
  CLIENT_FORCE_TERMINATE_TIMEOUT_MS: 4000,
};

function delay(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

async function tungguPengirimanAktif(timeoutMs) {
  var start = Date.now();
  var timeout = timeoutMs || config.RESTART_SEND_DRAIN_TIMEOUT_MS;

  if (activeDeliveryCount === 0) {
    return true;
  }

  console.log(
    '⏳ Menunggu ' + activeDeliveryCount +
    ' pengiriman aktif selesai sebelum restart WhatsApp...'
  );

  while (activeDeliveryCount > 0 && Date.now() - start < timeout) {
    await delay(250);
  }

  if (activeDeliveryCount > 0) {
    var error = new Error(
      'Masih ada ' + activeDeliveryCount +
      ' pengiriman yang aktif. Restart dibatalkan agar pesan tidak terputus. Tunggu pengiriman selesai, lalu coba lagi.'
    );
    error.code = 'SEND_IN_PROGRESS';
    throw error;
  }

  console.log('✅ Semua pengiriman selesai. Gateway siap mereset koneksi WhatsApp.');
  return true;
}

async function tutupClientWhatsApp(targetClient, label) {
  if (!targetClient) {
    return { method: 'no-client' };
  }

  console.log('🔒 Menutup client WhatsApp lama (' + (label || 'lifecycle') + ')...');

  var result = await clientLifecycle.destroyClientSafely(targetClient, {
    label: label || 'WhatsApp client',
    destroyTimeoutMs: config.CLIENT_DESTROY_TIMEOUT_MS,
    terminateTimeoutMs: config.CLIENT_FORCE_TERMINATE_TIMEOUT_MS,
    killTimeoutMs: config.CLIENT_FORCE_TERMINATE_TIMEOUT_MS,
  });

  console.log(
    '✅ Client WhatsApp lama ditutup (' + result.method +
    (result.browserPid ? ', Chromium PID ' + result.browserPid : '') + ').'
  );

  return result;
}

async function jalankanPengirimanAktif(jenis, callback) {
  if (restartRequested) {
    var restartError = new Error('Gateway sedang memulai restart WhatsApp. Coba kirim kembali setelah status READY.');
    restartError.code = 'GATEWAY_RESTARTING';
    throw restartError;
  }

  if (shuttingDown) {
    var shutdownError = new Error('Gateway sedang dihentikan. Pengiriman baru ditolak.');
    shutdownError.code = 'GATEWAY_STOPPING';
    throw shutdownError;
  }

  activeDeliveryCount++;

  console.log('📨 Pengiriman ' + jenis + ' dimulai. Pengiriman aktif: ' + activeDeliveryCount + '.');

  try {
    return await callback();
  } finally {
    activeDeliveryCount = Math.max(0, activeDeliveryCount - 1);
    console.log('📨 Pengiriman ' + jenis + ' selesai. Pengiriman aktif: ' + activeDeliveryCount + '.');
  }
}


function mulaiOperasiLifecycle(nama, generation) {
  var token = typeof generation === 'number' ? generation : ++lifecycleGeneration;
  var resolveDone = null;
  var done = new Promise(function (resolve) {
    resolveDone = resolve;
  });

  var operation = {
    name: nama,
    generation: token,
    done: done,
    resolve: resolveDone,
  };

  activeLifecycleOperation = operation;
  isResetting = true;

  return operation;
}

function lifecycleMasihAktif(operation) {
  return Boolean(
    operation &&
    reconnectPolicy.isGenerationCurrent(lifecycleGeneration, operation.generation) &&
    !shuttingDown
  );
}

function selesaikanOperasiLifecycle(operation) {
  if (!operation) {
    return;
  }

  if (activeLifecycleOperation === operation) {
    activeLifecycleOperation = null;
    isResetting = false;
  }

  if (typeof operation.resolve === 'function') {
    operation.resolve();
  }
}

function tungguPromiseDenganTimeout(promise, timeoutMs) {
  return new Promise(function (resolve, reject) {
    var timeoutTimer = setTimeout(function () {
      resolve({ timedOut: true, value: null });
    }, timeoutMs || 15000);

    Promise.resolve(promise).then(function (value) {
      clearTimeout(timeoutTimer);
      resolve({ timedOut: false, value: value });
    }).catch(function (error) {
      clearTimeout(timeoutTimer);
      reject(error);
    });
  });
}

async function tungguOperasiLifecycle(operation, timeoutMs) {
  if (!operation || !operation.done) {
    return true;
  }

  var hasil = await tungguPromiseDenganTimeout(operation.done, timeoutMs || 15000);
  return !hasil.timedOut;
}


async function initializeClientWithTimeout(targetClient) {
  var timeoutTimer = null;
  var timeoutPromise = new Promise(function (resolve, reject) {
    timeoutTimer = setTimeout(function () {
      reject(new Error('WhatsApp initialize timeout setelah ' + config.READY_TIMEOUT + ' ms.'));
    }, config.READY_TIMEOUT);
  });

  try {
    return await Promise.race([
      targetClient.initialize(),
      timeoutPromise,
    ]);
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
  }
}

function hapusJadwalReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  reconnectAt = null;
}

function bolehReconnect() {
  return reconnectPolicy.canReconnect(currentState, {
    shuttingDown: shuttingDown,
    isResetting: isResetting,
    clientReady: clientReady,
  });
}

function jadwalkanReconnect(reason) {
  if (!bolehReconnect() || reconnectTimer || reconnectRunning) {
    return false;
  }

  reconnectAttempt++;
  var waitMs = reconnectPolicy.getReconnectDelay(
    reconnectAttempt,
    config.RECONNECT_BASE_DELAY_MS,
    config.RECONNECT_MAX_DELAY_MS
  );

  reconnectReason = String(reason || 'Koneksi WhatsApp terputus.');
  lastError = reconnectReason;
  currentState = 'RECONNECTING';
  reconnectAt = new Date(Date.now() + waitMs).toISOString();

  console.warn(
    '🔁 Reconnect WhatsApp dijadwalkan dalam ' +
    Math.ceil(waitMs / 1000) +
    ' detik (percobaan ' + reconnectAttempt + '). Alasan: ' +
    reconnectReason
  );

  reconnectTimer = setTimeout(function () {
    reconnectTimer = null;
    reconnectAt = null;

    jalankanReconnectOtomatis().catch(function (error) {
      console.error('❌ Reconnect otomatis gagal:', error.message);
    });
  }, waitMs);

  if (typeof reconnectTimer.unref === 'function') {
    reconnectTimer.unref();
  }

  return true;
}

async function jalankanReconnectOtomatis() {
  if (!bolehReconnect() || reconnectRunning) {
    return false;
  }

  reconnectRunning = true;
  var reconnectGeneration = lifecycleGeneration;
  var retryNeeded = false;
  var retryReason = reconnectReason || 'Pemulihan koneksi WhatsApp.';
  var reconnectClient = null;

  try {
    var oldClient = client;
    client = null;
    clientReady = false;
    currentState = 'RECONNECTING';

    if (oldClient) {
      await tutupClientWhatsApp(oldClient, 'automatic reconnect');
    }

    if (!reconnectPolicy.isGenerationCurrent(lifecycleGeneration, reconnectGeneration) || shuttingDown || isResetting) {
      return false;
    }

    await delay(1500);

    if (!reconnectPolicy.isGenerationCurrent(lifecycleGeneration, reconnectGeneration) || shuttingDown || isResetting) {
      return false;
    }

    var nextClient = createClient();
    reconnectClient = nextClient;
    client = nextClient;
    lastClientInitAt = Date.now();

    console.log('🔄 Membuat ulang WhatsApp client menggunakan sesi LocalAuth yang tersimpan...');
    await initializeClientWithTimeout(nextClient);

    if (!reconnectPolicy.isGenerationCurrent(lifecycleGeneration, reconnectGeneration) || shuttingDown || isResetting) {
      if (client === nextClient) {
        client = null;
        clientReady = false;
        await tutupClientWhatsApp(nextClient, 'cancelled reconnect client');
      }
      return false;
    }

    if (nextClient === client && currentState === 'RECONNECTING') {
      console.log('⏳ Client diinisialisasi; menunggu READY atau QR pairing.');
    }

    return true;
  } catch (error) {
    if (!reconnectPolicy.isGenerationCurrent(lifecycleGeneration, reconnectGeneration)) {
      if (reconnectClient && client === reconnectClient) {
        client = null;
        await tutupClientWhatsApp(reconnectClient, 'failed reconnect client');
      }
      return false;
    }

    if (reconnectClient && client === reconnectClient && currentState !== 'QR' && currentState !== 'AUTH_FAILURE') {
      client = null;
      await tutupClientWhatsApp(reconnectClient, 'failed reconnect client');
    }

    if (!shuttingDown && !isResetting && currentState !== 'QR' && currentState !== 'AUTH_FAILURE') {
      currentState = 'ERROR';
      clientReady = false;
      lastError = error.message || String(error);
      retryNeeded = true;
      retryReason = 'Inisialisasi ulang gagal: ' + lastError;
    }

    return false;
  } finally {
    if (
      reconnectPolicy.isGenerationCurrent(lifecycleGeneration, reconnectGeneration) &&
      !clientReady &&
      currentState === 'DISCONNECTED' &&
      !shuttingDown &&
      !isResetting
    ) {
      retryNeeded = true;
      retryReason = reconnectReason || 'Client terputus kembali saat proses reconnect.';
    }

    reconnectRunning = false;

    if (retryNeeded && reconnectPolicy.isGenerationCurrent(lifecycleGeneration, reconnectGeneration) && !shuttingDown && !isResetting) {
      jadwalkanReconnect(retryReason);
    }
  }
}

function mulaiConnectionWatchdog() {
  if (watchdogTimer) {
    return;
  }

  watchdogTimer = setInterval(async function () {
    if (
      watchdogRunning ||
      shuttingDown ||
      isResetting ||
      reconnectRunning ||
      !client ||
      currentState === 'QR' ||
      currentState === 'AUTH_FAILURE' ||
      currentState === 'LOGGING_OUT' ||
      currentState === 'STOPPING'
    ) {
      return;
    }

    var monitoredClient = client;
    watchdogRunning = true;

    try {
      var state = await monitoredClient.getState();

      if (monitoredClient !== client || shuttingDown || isResetting) {
        return;
      }

      if (state === 'CONNECTED') {
        if (!clientReady) {
          clientReady = true;
          currentState = 'READY';
          lastError = null;
          reconnectAttempt = 0;
          reconnectReason = null;
          hapusJadwalReconnect();
          connectedAt = connectedAt || new Date().toISOString();
          console.log('🟢 Watchdog mendeteksi WhatsApp CONNECTED.');
        }

        return;
      }

      if (
        state === 'UNPAIRED' ||
        state === 'UNPAIRED_IDLE' ||
        clientReady ||
        currentState === 'READY' ||
        Date.now() - lastClientInitAt >= config.READY_TIMEOUT
      ) {
        clientReady = false;
        currentState = 'DISCONNECTED';
        lastDisconnectReason = String(state || 'WhatsApp tidak merespons watchdog.');
        jadwalkanReconnect('Watchdog mendeteksi koneksi tidak aktif: ' + lastDisconnectReason);
      }
    } catch (error) {
      if (monitoredClient !== client || shuttingDown || isResetting) {
        return;
      }

      if (
        clientReady ||
        currentState === 'READY' ||
        Date.now() - lastClientInitAt >= config.READY_TIMEOUT
      ) {
        clientReady = false;
        currentState = 'DISCONNECTED';
        lastDisconnectReason = error.message || 'Watchdog gagal memeriksa koneksi.';
        jadwalkanReconnect('Watchdog gagal memeriksa koneksi: ' + lastDisconnectReason);
      }
    } finally {
      watchdogRunning = false;
    }
  }, config.WATCHDOG_INTERVAL_MS);

  if (typeof watchdogTimer.unref === 'function') {
    watchdogTimer.unref();
  }
}

async function tungguReconnectOtomatis(timeoutMs) {
  var start = Date.now();
  var timeout = timeoutMs || (config.READY_TIMEOUT * 2);

  while (Date.now() - start < timeout) {
    if (clientReady && client) {
      return true;
    }

    if (currentState === 'QR') {
      throw new Error('WhatsApp memerlukan scan QR untuk menghubungkan akun.');
    }

    if (currentState === 'AUTH_FAILURE') {
      throw new Error('Autentikasi WhatsApp gagal. Gunakan Logout & Ganti Nomor untuk pairing ulang.');
    }

    if (shuttingDown) {
      throw new Error('Gateway sedang dihentikan.');
    }

    await delay(500);
  }

  return Boolean(clientReady && client);
}


function normalizeNumber(number) {
  var n = String(number || '').replace(/\D/g, '');

  if (!n) return '';
  if (n.startsWith('0')) return '62' + n.slice(1);
  if (n.startsWith('8')) return '62' + n;
  if (n.startsWith('62')) return n;

  return n;
}

function isProtocolError(err) {
  var msg = String(err?.message || '');

  return (
    msg.includes('Target closed') ||
    msg.includes('Protocol error') ||
    msg.includes('Session closed') ||
    msg.includes('Execution context was destroyed') ||
    err?.name === 'ProtocolError'
  );
}

async function downloadPDF(url, noReg) {
  var res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: config.DOWNLOAD_TIMEOUT,
    validateStatus: function (status) {
      return status >= 200 && status < 300;
    },
  });

  var buffer = Buffer.from(res.data);

  if (!buffer.length) {
    throw new Error(`PDF kosong untuk no_reg ${noReg}`);
  }

  if (buffer.length / 1024 / 1024 > config.PDF_MAX_MB) {
    throw new Error(`PDF lebih dari ${config.PDF_MAX_MB}MB`);
  }

  // PDF normally begins with %PDF. Do not hard-fail if the server omits the
  // signature, but make an HTML/error response obvious in logs.
  var header = buffer.subarray(0, 4).toString('ascii');
  if (header !== '%PDF') {
    console.warn(`⚠️ Respons PDF ${noReg} tidak diawali %PDF (header: ${JSON.stringify(header)})`);
  }

  return new MessageMedia(
    'application/pdf',
    buffer.toString('base64'),
    `Hasil-Pemeriksaan-Laboratorium-${noReg}.pdf`
  );
}

function createClient() {
  var newClient = new Client({
    authStrategy: new LocalAuth({
      dataPath: path.join(__dirname, '.wwebjs_auth'),
    }),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-first-run',
        '--no-zygote',
        '--single-process',
      ],
    },
    bypassCSP: true,
    takeoverOnConflict: true,
    takeoverTimeoutMs: 0,
    patchMessageBeforeSending: function (message) {
      if (message?.markedUnread !== undefined) {
        delete message.markedUnread;
      }
      return message;
    },
  });

  newClient.on('qr', async function (qr) {
    if (newClient !== client || shuttingDown) return;

    hapusJadwalReconnect();
    reconnectAttempt = 0;
    reconnectReason = null;
    currentState = 'QR';
    clientReady = false;
    qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 1 }).catch(function (error) {
      lastError = error.message || String(error);
      return null;
    });

    if (newClient !== client || shuttingDown) return;
    lastQrAt = new Date().toISOString();
    console.log('\n📸 Scan QR berikut untuk login WhatsApp:\n');
    qrcodeTerminal.generate(qr, { small: true });
    try {
      await QRCode.toFile(path.join(__dirname, 'qr_code.png'), qr);
      console.log('🖼️ QR disimpan: ./qr_code.png');
    } catch (err) {
      console.error('❌ Gagal simpan QR:', err.message);
    }
  });

  newClient.on('authenticated', function () {
    if (newClient !== client || shuttingDown) return;
    currentState = 'AUTHENTICATED';
    qrDataUrl = null;
    lastError = null;
    console.log('🔐 WhatsApp authenticated');
  });

  newClient.on('ready', function () {
    if (newClient !== client || shuttingDown) return;
    hapusJadwalReconnect();
    reconnectAttempt = 0;
    reconnectReason = null;
    clientReady = true;
    currentState = 'READY';
    qrDataUrl = null;
    lastError = null;
    connectedAt = new Date().toISOString();
    console.log('ℹ️ Event ready terpanggil');
    console.log('🟢 WhatsApp CONNECTED & SIAP KIRIM');
  });

  newClient.on('auth_failure', function (msg) {
    if (newClient !== client || shuttingDown) return;
    hapusJadwalReconnect();
    clientReady = false;
    currentState = 'AUTH_FAILURE';
    lastError = String(msg || 'Authentication failure');
    console.error('❌ Auth failure:', msg);
  });

  newClient.on('disconnected', function (reason) {
    if (newClient !== client || shuttingDown || isResetting || currentState === 'QR') return;

    clientReady = false;
    currentState = 'DISCONNECTED';
    qrDataUrl = null;
    lastDisconnectReason = String(reason || 'Disconnected');
    lastError = lastDisconnectReason;

    console.warn('⚠️ WhatsApp disconnected:', reason);
    jadwalkanReconnect('Event disconnected: ' + lastDisconnectReason);
  });

  newClient.on('change_state', function (state) {
    if (newClient !== client || shuttingDown) return;

    if (state === 'CONNECTED') {
      hapusJadwalReconnect();
      reconnectAttempt = 0;
      reconnectReason = null;
      clientReady = true;
      currentState = 'READY';
      connectedAt = connectedAt || new Date().toISOString();
    } else if (state === 'UNPAIRED' || state === 'UNPAIRED_IDLE') {
      clientReady = false;

      if (currentState === 'QR') {
        return;
      }

      currentState = 'DISCONNECTED';
      lastDisconnectReason = String(state);
      jadwalkanReconnect('WhatsApp berada pada status ' + state + '.');
    }
  });

  return newClient;
}

async function waitUntilConnected(targetClient, operationGeneration) {
  var activeClient = targetClient || client;
  var start = Date.now();

  while (Date.now() - start < config.READY_TIMEOUT) {
    if (
      typeof operationGeneration === 'number' &&
      !reconnectPolicy.isGenerationCurrent(lifecycleGeneration, operationGeneration)
    ) {
      throw new Error('Proses koneksi dibatalkan oleh tindakan administrator.');
    }

    if (activeClient !== client) {
      throw new Error('Client berubah saat proses koneksi berlangsung');
    }

    if (clientReady) {
      return true;
    }

    if (currentState === 'QR') {
      return false;
    }

    if (currentState === 'AUTH_FAILURE') {
      throw new Error('Autentikasi WhatsApp gagal. Pairing ulang diperlukan.');
    }

    try {
      var state = await activeClient.getState();

      if (
        typeof operationGeneration === 'number' &&
        !reconnectPolicy.isGenerationCurrent(lifecycleGeneration, operationGeneration)
      ) {
        throw new Error('Proses koneksi dibatalkan oleh tindakan administrator.');
      }

      if (state === 'CONNECTED') {
        clientReady = true;
        currentState = 'READY';
        reconnectAttempt = 0;
        reconnectReason = null;
        hapusJadwalReconnect();
        console.log('🟢 WhatsApp CONNECTED & SIAP KIRIM');
        return true;
      }
    } catch (_) {
      // Tunggu percobaan berikutnya.
    }

    await delay(1000);
  }

  throw new Error('Timeout: WhatsApp tidak CONNECTED');
}

async function initializeClient() {
  if (initializing) return;

  initializing = true;

  try {
    if (!client) {
      client = createClient();
    }

    await initializeClientWithTimeout(client);
  } catch (err) {
    clientReady = false;
    console.error('❌ Gagal initialize WhatsApp:', err.message);
    throw err;
  } finally {
    initializing = false;
  }
}

async function resetClientInternal() {
  if (reconnectRunning) {
    var reconnectStopped = await tungguReconnectBerjalan(config.READY_TIMEOUT * 2);

    if (clientReady || currentState === 'QR') {
      return true;
    }

    if (!reconnectStopped) {
      throw new Error('Reconnect otomatis masih berjalan. Coba kembali setelah beberapa saat.');
    }
  }

  if (isResetting) {
    var activeOperation = activeLifecycleOperation;

    if (activeOperation && activeOperation.name === 'LOGOUT') {
      throw new Error('Logout & Ganti Nomor sedang berjalan. Tunggu sampai QR baru tersedia.');
    }

    var operationStopped = await tungguOperasiLifecycle(activeOperation, config.READY_TIMEOUT * 2);

    if (clientReady || currentState === 'QR') {
      return true;
    }

    if (!operationStopped || isResetting) {
      throw new Error('Proses reset sebelumnya belum selesai. Coba kembali setelah beberapa saat.');
    }
  }

  hapusJadwalReconnect();

  var operation = mulaiOperasiLifecycle('RESET');
  var operationGeneration = operation.generation;
  clientReady = false;
  currentState = 'RECONNECTING';

  console.log('🔄 Mereset WhatsApp client...');

  var oldClient = client;
  client = null;

  try {
    if (oldClient) {
      await tutupClientWhatsApp(oldClient, 'manual restart');
    }

    if (!lifecycleMasihAktif(operation)) {
      return false;
    }

    await delay(1500);

    if (!lifecycleMasihAktif(operation)) {
      return false;
    }

    var nextClient = createClient();
    client = nextClient;
    lastClientInitAt = Date.now();
    await initializeClientWithTimeout(nextClient);

    if (!lifecycleMasihAktif(operation)) {
      if (client === nextClient) {
        client = null;
        await tutupClientWhatsApp(nextClient, 'cancelled replacement client');
      }
      return false;
    }

    var connected = await waitUntilConnected(nextClient, operationGeneration);

    if (connected) {
      reconnectAttempt = 0;
      reconnectReason = null;
      console.log('✅ Client berhasil direset & reconnected');
    } else if (currentState === 'QR') {
      console.log('📸 Sesi tidak tersedia. QR pairing baru sudah disiapkan.');
    }

    return true;
  } catch (error) {
    if (!lifecycleMasihAktif(operation)) {
      return false;
    }

    clientReady = false;
    currentState = 'ERROR';
    lastError = error.message || String(error);

    if (client && !clientReady) {
      var failedClient = client;
      client = null;
      await tutupClientWhatsApp(failedClient, 'failed reset client');
    }

    throw error;
  } finally {
    var operationStillActive = lifecycleMasihAktif(operation);
    selesaikanOperasiLifecycle(operation);

    if (operationStillActive && !clientReady && currentState !== 'QR' && currentState !== 'AUTH_FAILURE' && !shuttingDown) {
      jadwalkanReconnect('Reset koneksi gagal; mencoba pemulihan otomatis.');
    }
  }
}

async function ensureReady() {
  if (clientReady && client) return true;

  if (currentState === 'QR') {
    throw new Error('WhatsApp belum terhubung. Scan QR pada dashboard terlebih dahulu.');
  }

  if (currentState === 'AUTH_FAILURE') {
    throw new Error('Autentikasi WhatsApp gagal. Lakukan pairing ulang melalui dashboard.');
  }

  if (reconnectTimer || reconnectRunning || currentState === 'DISCONNECTED' || currentState === 'RECONNECTING' || currentState === 'ERROR') {
    if (!reconnectTimer && !reconnectRunning) {
      jadwalkanReconnect('Permintaan pengiriman memicu pemulihan koneksi.');
    }

    if (await tungguReconnectOtomatis(config.READY_TIMEOUT * 2)) {
      return true;
    }

    throw new Error('WhatsApp belum siap setelah percobaan reconnect otomatis.');
  }

  if (!client) {
    client = createClient();
    lastClientInitAt = Date.now();
    await initializeClientWithTimeout(client);
  }

  try {
    await waitUntilConnected(client);
  } catch (error) {
    if (currentState === 'QR' || currentState === 'AUTH_FAILURE') {
      throw error;
    }

    console.warn('⚠️ Client belum ready, menjadwalkan reconnect otomatis:', error.message);
    jadwalkanReconnect(error.message);

    if (!await tungguReconnectOtomatis(config.READY_TIMEOUT * 2)) {
      throw new Error('WhatsApp belum siap setelah percobaan reconnect otomatis.');
    }
  }

  return true;
}

async function sendToOneNumber(number, message, onProgress) {
  var noReg = String(message || '').substring(0, 7);
  var caption = String(message || '').substring(7).trim();
  var intl = normalizeNumber(number);

  if (!intl) {
    throw new Error('Nomor WhatsApp kosong atau tidak valid');
  }

  var pdfFileName = `Hasil-Pemeriksaan-Laboratorium-${noReg}.pdf`;
  var pdfUrl = `${config.PDF_URL_BASE}${noReg}.pdf`;

  console.log(`📄 Mengambil PDF no_reg ${noReg} dari ${pdfUrl}`);

  if (typeof onProgress === 'function') {
    onProgress('PDF_DOWNLOADING', `Mengambil PDF ${pdfFileName}.`);
  }

  var media = await downloadPDF(pdfUrl, noReg);

  if (typeof onProgress === 'function') {
    onProgress('PDF_READY', `PDF berhasil diunduh: ${pdfFileName}.`);
  }

  // Resolve the actual WhatsApp ID first. This avoids constructing a stale or
  // invalid recipient id manually when WhatsApp Web has changed addressing.
  var resolved = await client.getNumberId(intl);

  if (!resolved) {
    throw new Error(`Nomor ${number} (${intl}) tidak terdaftar di WhatsApp`);
  }

  var chatId = resolved._serialized || `${intl}@c.us`;
  var nomorMask = sendHistory.samarkanNomor(intl);

  console.log(`📱 Recipient resolved: ${chatId}`);

  if (typeof onProgress === 'function') {
    onProgress('RECIPIENT_RESOLVED', `Recipient berhasil ditemukan: ${nomorMask}.`);
  }

  var sentMessage = await client.sendMessage(chatId, media, {
    caption,
    sendSeen: false,
    sendMediaAsDocument: true,
  });

  if (typeof onProgress === 'function') {
    onProgress('SENT', `Terkirim ke ${nomorMask}.`);
  }

  return sentMessage;
}

function getGatewayStatus() {
  var account = { number: null, name: null, platform: null };
  try {
    var info = client?.info;
    account = {
      number: info?.wid?.user ? String(info.wid.user) : null,
      name: info?.pushname ? String(info.pushname) : null,
      platform: info?.platform ? String(info.platform) : null,
    };
  } catch (_) {}
  return {
    state: currentState,
    ready: Boolean(clientReady && client),
    autoReconnect: true,
    reconnectAttempt: reconnectAttempt,
    reconnectAt: reconnectAt,
    reconnectReason: reconnectReason,
    qrAvailable: Boolean(qrDataUrl),
    account,
    lastQrAt,
    connectedAt,
    lastDisconnectReason,
    error: lastError,
  };
}

function getQrDataUrl() {
  return qrDataUrl;
}

async function tungguReconnectBerjalan(timeoutMs) {
  var start = Date.now();
  var timeout = timeoutMs || (config.READY_TIMEOUT * 2);

  while (reconnectRunning && Date.now() - start < timeout) {
    await delay(500);
  }

  return !reconnectRunning;
}

async function requestNewQr() {
  if (clientReady) throw new Error('WhatsApp sudah READY. Logout akun saat ini untuk scan nomor baru.');

  if (isResetting) {
    var activeOperation = activeLifecycleOperation;

    if (activeOperation && activeOperation.name === 'LOGOUT') {
      throw new Error('Logout & Ganti Nomor sedang berjalan. QR baru akan muncul setelah proses selesai.');
    }

    throw new Error('Proses reset sedang berjalan.');
  }

  if (!await tungguReconnectBerjalan(15000)) {
    throw new Error('Reconnect otomatis masih berjalan. Coba kembali setelah beberapa saat.');
  }

  hapusJadwalReconnect();

  var operation = mulaiOperasiLifecycle('NEW_QR');
  clientReady = false;
  currentState = 'STARTING';
  qrDataUrl = null;

  var oldClient = client;
  client = null;

  try {
    if (oldClient) {
      await tutupClientWhatsApp(oldClient, 'new QR pairing');
    }

    if (!lifecycleMasihAktif(operation)) return false;

    await delay(1000);
    if (!lifecycleMasihAktif(operation)) return false;

    var nextClient = createClient();
    client = nextClient;
    lastClientInitAt = Date.now();
    await initializeClientWithTimeout(nextClient);

    return lifecycleMasihAktif(operation);
  } catch (error) {
    if (!lifecycleMasihAktif(operation)) return false;
    currentState = 'ERROR';
    lastError = error.message || String(error);
    throw error;
  } finally {
    var operationStillActive = lifecycleMasihAktif(operation);
    selesaikanOperasiLifecycle(operation);

    if (operationStillActive && currentState === 'ERROR' && !clientReady && !shuttingDown) {
      jadwalkanReconnect('Pembuatan QR baru gagal; mencoba inisialisasi ulang.');
    }
  }
}

async function logoutAndSwitchAccount() {
  if (shuttingDown) {
    throw new Error('Gateway sedang dihentikan. Logout tidak dapat dilakukan saat shutdown.');
  }

  // Administrator logout has priority over a running reset or auto-reconnect.
  // Advance the generation first so older operations stop at their next await.
  var previousLifecycle = activeLifecycleOperation;
  var logoutGeneration = ++lifecycleGeneration;
  hapusJadwalReconnect();

  reconnectAttempt = 0;
  reconnectReason = null;
  reconnectAt = null;
  clientReady = false;
  currentState = 'LOGGING_OUT';
  qrDataUrl = null;

  var operation = mulaiOperasiLifecycle('LOGOUT', logoutGeneration);
  var oldClient = client;
  client = null;

  try {
    if (oldClient) {
      // Destroying the active browser also interrupts an initialize() call
      // owned by the reset/reconnect operation that this logout supersedes.
      var logoutResult = await tungguPromiseDenganTimeout(
        oldClient.logout().catch(function (error) {
          lastError = error.message || String(error);
        }),
        5000
      );

      if (logoutResult.timedOut) {
        console.warn('⚠️ Logout WhatsApp melewati 5 detik; client akan ditutup paksa.');
      }

      await tutupClientWhatsApp(oldClient, 'logout and switch number');
    }

    if (
      previousLifecycle &&
      previousLifecycle !== operation &&
      !await tungguOperasiLifecycle(previousLifecycle, 15000)
    ) {
      throw new Error('Proses reset sebelumnya belum berhenti. Tunggu beberapa detik, lalu tekan Logout & Ganti Nomor kembali.');
    }

    if (!await tungguReconnectBerjalan(15000)) {
      throw new Error('Proses reconnect lama belum berhenti. Tunggu beberapa detik, lalu tekan Logout & Ganti Nomor kembali.');
    }

    if (!lifecycleMasihAktif(operation)) {
      return false;
    }

    var authPath = path.join(__dirname, '.wwebjs_auth');

    if (fs.existsSync(authPath)) {
      fs.rmSync(authPath, { recursive: true, force: true });
    }

    await delay(1000);

    if (!lifecycleMasihAktif(operation)) {
      return false;
    }

    currentState = 'STARTING';

    var nextClient = createClient();
    client = nextClient;
    lastClientInitAt = Date.now();

    await initializeClientWithTimeout(nextClient);

    if (!lifecycleMasihAktif(operation)) {
      if (client === nextClient) {
        client = null;
        await tutupClientWhatsApp(nextClient, 'cancelled logout replacement client');
      }
      return false;
    }

    console.log('✅ Sesi akun lama dihapus. Menunggu QR untuk nomor WhatsApp pengganti.');
    return true;
  } catch (error) {
    if (!lifecycleMasihAktif(operation)) {
      return false;
    }

    currentState = 'ERROR';
    clientReady = false;
    lastError = error.message || String(error);
    throw error;
  } finally {
    var operationStillActive = lifecycleMasihAktif(operation);
    selesaikanOperasiLifecycle(operation);

    if (operationStillActive && currentState === 'ERROR' && !clientReady && !shuttingDown) {
      jadwalkanReconnect('Inisialisasi akun pengganti gagal.');
    }
  }
}

async function resetClient(options) {
  var resetOptions = options || {};

  if (resetOptions.skipSendDrain === true) {
    return resetClientInternal();
  }

  if (restartRequested) {
    throw new Error('Restart WhatsApp sudah diminta dan sedang berjalan.');
  }

  restartRequested = true;

  try {
    await tungguPengirimanAktif(config.RESTART_SEND_DRAIN_TIMEOUT_MS);
    return await resetClientInternal();
  } finally {
    restartRequested = false;
  }
}

async function restartConnection() {
  await resetClient();
  return true;
}

async function shutdownWhatsApp() {
  if (shuttingDown) return true;

  shuttingDown = true;
  restartRequested = true;
  hapusJadwalReconnect();

  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }

  clientReady = false;
  currentState = 'STOPPING';

  try {
    await tungguPengirimanAktif(10000);
  } catch (error) {
    console.warn('⚠️ Shutdown melanjutkan penutupan setelah batas drain pengiriman: ' + error.message);
  }

  var oldClient = client;
  client = null;

  if (oldClient) {
    await tutupClientWhatsApp(oldClient, 'system shutdown');
  }

  currentState = 'STOPPED';
  console.log('🛑 WhatsApp reconnect supervisor dihentikan.');
  return true;
}

function siapkanFileUji(file, allowedMimeTypes, maxBytes, jenisFile) {
  if (!file || typeof file !== 'object') {
    throw new Error('File ' + jenisFile + ' tidak valid.');
  }

  var mimeType = String(file.mimeType || '').toLowerCase();
  var fileName = path.basename(String(file.name || jenisFile));
  var data = String(file.data || '').replace(/^data:[^,]*;base64,/i, '');

  if (allowedMimeTypes.indexOf(mimeType) === -1) {
    throw new Error('Format ' + jenisFile + ' tidak didukung.');
  }

  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    throw new Error('Data file ' + jenisFile + ' tidak valid.');
  }

  var buffer = Buffer.from(data, 'base64');

  if (!buffer.length) {
    throw new Error('File ' + jenisFile + ' kosong.');
  }

  if (buffer.length > maxBytes) {
    throw new Error('Ukuran file ' + jenisFile + ' melebihi batas.');
  }

  if (jenisFile === 'PDF' && buffer.subarray(0, 4).toString('ascii') !== '%PDF') {
    throw new Error('File yang dipilih bukan dokumen PDF yang valid.');
  }

  return {
    name: fileName,
    mimeType: mimeType,
    buffer: buffer,
  };
}

async function sendTestMessageInternal(number, payload, onProgress) {
  var intl = normalizeNumber(number);
  var testPayload = payload || {};
  var textMessage = String(testPayload.text || '').trim();
  var imageFile = null;
  var pdfFile = null;

  if (!intl || intl.length < 9 || intl.length > 15) {
    throw new Error('Nomor WhatsApp tujuan uji tidak valid.');
  }

  if (textMessage.length > 4000) {
    throw new Error('Pesan teks maksimal 4.000 karakter.');
  }

  if (testPayload.image) {
    imageFile = siapkanFileUji(
      testPayload.image,
      ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
      8 * 1024 * 1024,
      'gambar'
    );
  }

  if (testPayload.pdf) {
    pdfFile = siapkanFileUji(
      testPayload.pdf,
      ['application/pdf'],
      config.PDF_MAX_MB * 1024 * 1024,
      'PDF'
    );
  }

  if (!textMessage && !imageFile && !pdfFile) {
    throw new Error('Isi pesan teks atau pilih gambar/PDF yang akan diuji.');
  }

  await ensureReady();

  var resolved = await client.getNumberId(intl);

  if (!resolved) {
    throw new Error('Nomor tujuan tidak terdaftar di WhatsApp.');
  }

  var chatId = resolved._serialized || intl + '@c.us';
  var nomorMask = sendHistory.samarkanNomor(intl);
  var sentTypes = [];

  if (textMessage) {
    if (typeof onProgress === 'function') {
      onProgress('TEXT_SENDING', 'Mengirim pesan teks ke ' + nomorMask + '.');
    }

    try {
      await client.sendMessage(chatId, textMessage, {
        sendSeen: false,
      });
    } catch (sendError) {
      sendError.sentTypes = sentTypes.slice();
      throw sendError;
    }

    sentTypes.push('text');

    if (typeof onProgress === 'function') {
      onProgress('TEXT_SENT', 'Pesan teks berhasil dikirim ke ' + nomorMask + '.');
    }
  }

  if (imageFile) {
    var imageMedia = new MessageMedia(
      imageFile.mimeType,
      imageFile.buffer.toString('base64'),
      imageFile.name
    );

    if (typeof onProgress === 'function') {
      onProgress('IMAGE_SENDING', 'Mengirim gambar ' + imageFile.name + '.');
    }

    try {
      await client.sendMessage(chatId, imageMedia, {
        caption: String(testPayload.image.caption || '').substring(0, 1000),
        sendSeen: false,
        sendMediaAsDocument: false,
      });
    } catch (sendError) {
      sendError.sentTypes = sentTypes.slice();
      throw sendError;
    }

    sentTypes.push('image');

    if (typeof onProgress === 'function') {
      onProgress('IMAGE_SENT', 'Gambar berhasil dikirim: ' + imageFile.name + '.');
    }
  }

  if (pdfFile) {
    var pdfMedia = new MessageMedia(
      'application/pdf',
      pdfFile.buffer.toString('base64'),
      pdfFile.name
    );

    if (typeof onProgress === 'function') {
      onProgress('PDF_SENDING', 'Mengirim dokumen PDF ' + pdfFile.name + '.');
    }

    try {
      await client.sendMessage(chatId, pdfMedia, {
        caption: String(testPayload.pdf.caption || '').substring(0, 1000),
        sendSeen: false,
        sendMediaAsDocument: true,
      });
    } catch (sendError) {
      sendError.sentTypes = sentTypes.slice();
      throw sendError;
    }

    sentTypes.push('pdf');

    if (typeof onProgress === 'function') {
      onProgress('PDF_SENT', 'Dokumen PDF berhasil dikirim: ' + pdfFile.name + '.');
    }
  }

  return {
    number: intl,
    numberMasked: nomorMask,
    sent: sentTypes,
  };
}

async function sendMessageInternal(numbers, message) {
  if (!numbers || !String(message || '').trim()) {
    throw new Error('numbers dan message wajib diisi');
  }

  var list = String(numbers)
    .split(',')
    .map(function (n) {
      return n.trim();
    })
    .filter(Boolean);

  if (!list.length) {
    throw new Error('Tidak ada nomor WhatsApp yang valid');
  }

  var noReg = String(message || '').substring(0, 7);
  var pdfFileName = `Hasil-Pemeriksaan-Laboratorium-${noReg}.pdf`;
  var historyIds = [];
  var results = [];

  for (var index = 0; index < list.length; index++) {
    var historyId = null;

    try {
      historyId = sendHistory.buatRiwayat({
        number: list[index],
        noReg: noReg,
        fileName: pdfFileName,
      });
    } catch (historyError) {
      console.error('Gagal menyimpan awal riwayat pengiriman:', historyError.message);
    }

    historyIds.push(historyId);
  }

  try {
    await ensureReady();
  } catch (readyError) {
    for (var readyIndex = 0; readyIndex < list.length; readyIndex++) {
      var failedNumber = normalizeNumber(list[readyIndex]);

      if (historyIds[readyIndex]) {
        try {
          sendHistory.selesaikanRiwayat(
            historyIds[readyIndex],
            'FAILED',
            `Gateway belum siap: ${readyError.message}`
          );
        } catch (historyError) {
          console.error('Gagal memperbarui riwayat pengiriman:', historyError.message);
        }
      }

      results.push({
        number: failedNumber,
        status: 2,
        message: readyError.message,
      });
    }

    return results;
  }

  for (var numberIndex = 0; numberIndex < list.length; numberIndex++) {
    var number = list[numberIndex];
    var currentHistoryId = historyIds[numberIndex];
    var retries = 2;

    while (retries >= 0) {
      try {
        await ensureReady();

        await sendToOneNumber(number, message, function (status, detail) {
          if (!currentHistoryId) {
            return;
          }

          try {
            sendHistory.tambahLangkah(currentHistoryId, status, detail);
          } catch (historyError) {
            console.error('Gagal mencatat tahapan pengiriman:', historyError.message);
          }
        });

        var intl = normalizeNumber(number);
        console.log(`✅ Terkirim ke ${intl}`);

        results.push({
          number: intl,
          status: 1,
          message: 'Terkirim',
        });

        break;
      } catch (err) {
        console.error(`❌ Gagal ke ${number}: ${err.message}`);

        if (isProtocolError(err) && retries > 0) {
          console.warn(
            `⚠️ ProtocolError ke ${number}, reset client... (sisa retry: ${retries})`
          );

          if (currentHistoryId) {
            try {
              sendHistory.tambahLangkah(
                currentHistoryId,
                'RETRYING',
                `Gangguan koneksi WhatsApp. Mencoba ulang, sisa percobaan: ${retries}.`
              );
            } catch (historyError) {
              console.error('Gagal mencatat retry pengiriman:', historyError.message);
            }
          }

          try {
            await resetClient({ skipSendDrain: true });
          } catch (resetErr) {
            console.error('❌ Reset gagal:', resetErr.message);

            if (currentHistoryId) {
              try {
                sendHistory.selesaikanRiwayat(
                  currentHistoryId,
                  'FAILED',
                  `Reset koneksi gagal: ${resetErr.message}`
                );
              } catch (historyError) {
                console.error('Gagal menyimpan status gagal:', historyError.message);
              }
            }

            results.push({
              number: number,
              status: 2,
              message: resetErr.message,
            });

            break;
          }

          retries--;
          continue;
        }

        if (currentHistoryId) {
          try {
            sendHistory.selesaikanRiwayat(
              currentHistoryId,
              'FAILED',
              `Pengiriman gagal: ${err.message}`
            );
          } catch (historyError) {
            console.error('Gagal menyimpan status gagal:', historyError.message);
          }
        }

        results.push({
          number: number,
          status: 2,
          message: err.message,
        });

        break;
      }
    }

    if (list.length > 1) {
      await delay(config.MESSAGE_DELAY);
    }
  }

  return results;
}

async function sendTestMessage(number, payload, onProgress) {
  return jalankanPengirimanAktif('uji coba', function () {
    return sendTestMessageInternal(number, payload, onProgress);
  });
}

async function sendMessage(numbers, message) {
  return jalankanPengirimanAktif('laboratorium', function () {
    return sendMessageInternal(numbers, message);
  });
}

// Start WhatsApp and the automatic reconnect supervisor when this module loads.
client = createClient();
lastClientInitAt = Date.now();
mulaiConnectionWatchdog();

initializeClientWithTimeout(client).catch(async function (error) {
  var failedClient = client;
  client = null;
  clientReady = false;
  currentState = 'ERROR';
  lastError = error.message || String(error);

  if (failedClient) {
    await tutupClientWhatsApp(failedClient, 'initialization failure');
  }

  console.error('❌ Initialisasi WhatsApp gagal:', error.message);
  jadwalkanReconnect('Inisialisasi awal gagal: ' + lastError);
});

module.exports = {
  sendMessage,
  sendTestMessage,
  getGatewayStatus,
  getQrDataUrl,
  requestNewQr,
  logoutAndSwitchAccount,
  restartConnection,
  shutdownWhatsApp,
};