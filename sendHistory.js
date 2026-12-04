'use strict';

var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

var historyFile = path.resolve(
  process.env.SEND_HISTORY_FILE || path.join(__dirname, 'data', 'send-history.json')
);
var maxRecords = parseInt(process.env.SEND_HISTORY_MAX_RECORDS || '1000', 10);

if (!Number.isInteger(maxRecords) || maxRecords < 100) {
  maxRecords = 1000;
}

function bacaRiwayat() {
  if (!fs.existsSync(historyFile)) {
    return [];
  }

  try {
    var content = fs.readFileSync(historyFile, 'utf8');
    var records = JSON.parse(content);

    return Array.isArray(records) ? records : [];
  } catch (error) {
    console.error('Gagal membaca riwayat pengiriman:', error.message);
    return [];
  }
}

function simpanRiwayat(records) {
  var directory = path.dirname(historyFile);
  var temporaryFile = historyFile + '.' + process.pid + '.tmp';

  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(temporaryFile, JSON.stringify(records, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(temporaryFile, historyFile);
  fs.chmodSync(historyFile, 0o600);
}

function samarkanNomor(number) {
  var digits = String(number || '').replace(/\D/g, '');

  if (!digits) {
    return '-';
  }

  if (digits.length <= 7) {
    return digits.substring(0, 2) + '***' + digits.slice(-2);
  }

  return digits.substring(0, 4) + '*****' + digits.slice(-3);
}

function bersihkanPesan(message) {
  return String(message || '')
    .replace(/[\r\n\t]+/g, ' ')
    .substring(0, 500);
}

function buatRiwayat(data) {
  var records = bacaRiwayat();
  var now = new Date().toISOString();
  var noReg = String(data.noReg || '').substring(0, 7);
  var record = {
    id: crypto.randomBytes(16).toString('hex'),
    createdAt: now,
    updatedAt: now,
    noReg: noReg,
    source: data.source || 'LAB_PDF',
    contentTypes: Array.isArray(data.contentTypes) ? data.contentTypes.slice(0, 5) : ['pdf'],
    numberMasked: samarkanNomor(data.number),
    fileName: path.basename(String(data.fileName || '')),
    status: 'PROCESSING',
    lastMessage: 'Permintaan diterima oleh gateway.',
    steps: [
      {
        at: now,
        status: 'PROCESSING',
        message: 'Permintaan diterima oleh gateway.',
      },
    ],
  };

  records.push(record);

  if (records.length > maxRecords) {
    records = records.slice(-maxRecords);
  }

  simpanRiwayat(records);

  return record.id;
}

function tambahLangkah(recordId, status, message) {
  if (!recordId) {
    return false;
  }

  var records = bacaRiwayat();
  var index = records.findIndex(function (record) {
    return record.id === recordId;
  });

  if (index === -1) {
    return false;
  }

  var record = records[index];
  var now = new Date().toISOString();

  record.updatedAt = now;
  record.status = status || record.status;
  record.lastMessage = bersihkanPesan(message);

  if (!Array.isArray(record.steps)) {
    record.steps = [];
  }

  record.steps.push({
    at: now,
    status: record.status,
    message: record.lastMessage,
  });

  if (record.steps.length > 30) {
    record.steps = record.steps.slice(-30);
  }

  records[index] = record;
  simpanRiwayat(records);

  return true;
}

function selesaikanRiwayat(recordId, status, message) {
  return tambahLangkah(recordId, status, message);
}

function hapusRiwayat(recordId) {
  var id = String(recordId || '').trim();

  if (!/^[a-f0-9]{32}$/i.test(id)) {
    return { status: 'NOT_FOUND' };
  }

  var records = bacaRiwayat();
  var index = records.findIndex(function (record) {
    return record.id === id;
  });

  if (index === -1) {
    return { status: 'NOT_FOUND' };
  }

  var record = records[index];
  var status = String(record.status || '').toUpperCase();
  var statusAkhir = ['SENT', 'FAILED', 'PARTIAL'];

  if (statusAkhir.indexOf(status) === -1) {
    return {
      status: 'IN_PROGRESS',
      currentStatus: status || 'PROCESSING',
    };
  }

  records.splice(index, 1);
  simpanRiwayat(records);

  return {
    status: 'DELETED',
    id: id,
  };
}

function ambilRiwayat(limit) {
  var records = bacaRiwayat();
  var jumlah = parseInt(limit, 10);

  if (!Number.isInteger(jumlah) || jumlah < 1) {
    jumlah = 100;
  }

  jumlah = Math.min(jumlah, maxRecords);

  return records.slice(-jumlah).reverse();
}

module.exports = {
  buatRiwayat,
  tambahLangkah,
  selesaikanRiwayat,
  hapusRiwayat,
  ambilRiwayat,
  samarkanNomor,
};
