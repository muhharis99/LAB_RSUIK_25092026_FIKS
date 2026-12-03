'use strict';

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');

var temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'rsuik-send-history-'));
process.env.SEND_HISTORY_FILE = path.join(temporaryDirectory, 'data', 'send-history.json');
process.env.SEND_HISTORY_MAX_RECORDS = '100';

var sendHistory = require('../sendHistory');

try {
  var recordId = sendHistory.buatRiwayat({
    number: '081234567890',
    noReg: '0123456',
    fileName: 'Hasil-Pemeriksaan-Laboratorium-0123456.pdf',
  });

  assert.ok(recordId, 'A send history record must receive an ID.');

  sendHistory.tambahLangkah(recordId, 'PDF_DOWNLOADING', 'Mengambil PDF nomor registrasi 0123456.');
  sendHistory.tambahLangkah(recordId, 'PDF_READY', 'PDF berhasil diunduh.');
  sendHistory.tambahLangkah(recordId, 'RECIPIENT_RESOLVED', 'Recipient berhasil ditemukan: 0812*****890.');
  sendHistory.selesaikanRiwayat(recordId, 'SENT', 'Terkirim ke 0812*****890.');

  var records = sendHistory.ambilRiwayat(10);

  assert.strictEqual(records.length, 1, 'History must contain one record.');
  assert.strictEqual(records[0].id, recordId, 'History ID must match.');
  assert.strictEqual(records[0].noReg, '0123456', 'Registration number must be saved.');
  assert.strictEqual(records[0].numberMasked, '0812*****890', 'Recipient number must be masked.');
  assert.strictEqual(records[0].status, 'SENT', 'Final status must be SENT.');
  assert.strictEqual(records[0].steps.length, 5, 'All send stages must be recorded.');
  assert.ok(records[0].fileName.endsWith('.pdf'), 'PDF filename must be recorded.');
  assert.ok(!JSON.stringify(records).includes('081234567890'), 'Full recipient number must not be persisted.');
  assert.ok(fs.existsSync(process.env.SEND_HISTORY_FILE), 'History must persist to disk.');

  console.log('Send history persistence tests passed.');
} finally {
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
}
