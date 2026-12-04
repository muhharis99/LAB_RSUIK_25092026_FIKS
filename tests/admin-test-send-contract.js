'use strict';

var assert = require('assert');
var fs = require('fs');

var server = fs.readFileSync('server.js', 'utf8');
var sender = fs.readFileSync('sendMessage.js', 'utf8');
var history = fs.readFileSync('sendHistory.js', 'utf8');
var dashboard = fs.readFileSync('public/admin.html', 'utf8');
var adminScript = fs.readFileSync('public/assets/admin.js', 'utf8');

assert.match(server, /app\.post\('\/admin\/api\/test-send', requireAdmin/, 'Test-send endpoint must require admin authentication.');
assert.ok(server.includes('await sendTestMessage(number'), 'Test-send API must call the dedicated test-send service.');
assert.ok(sender.includes('async function sendTestMessage(number, payload, onProgress)'), 'WhatsApp service must expose a test-send function.');
assert.ok(sender.includes("['image/jpeg', 'image/png', 'image/webp', 'image/gif']"), 'Test-send must allow only supported image types.');
assert.ok(sender.includes("['application/pdf']"), 'Test-send must validate PDF MIME type.');
assert.ok(sender.includes('sendMediaAsDocument: true'), 'Test PDF must be sent as a document.');
assert.ok(sender.includes('sendMediaAsDocument: false'), 'Test image must be sent as an image.');
assert.ok(sender.includes('await client.sendMessage(chatId, textMessage'), 'Test-send must support plain text messages.');
assert.ok(dashboard.includes('id="testSendForm"'), 'Dashboard must provide a test-send form.');
assert.ok(dashboard.includes('id="testSendNumber"') && dashboard.includes('id="testSendText"'), 'Test-send form must include recipient and text fields.');
assert.ok(dashboard.includes('id="testSendImage"') && dashboard.includes('id="testSendPdf"'), 'Test-send form must include image and PDF uploads.');
assert.ok(dashboard.includes('id="testSendButton"') && dashboard.includes('Simpan'), 'Test-send form must include a Simpan button.');
assert.ok(adminScript.includes("url: '/admin/api/test-send'"), 'Test-send form must use the protected test-send API.');
assert.ok(adminScript.includes('function konfirmasiSimpanUjiCoba(payload)'), 'Test-send must ask for confirmation before sending.');
assert.ok(adminScript.includes('fileKeDataUji(imageFile)') && adminScript.includes('fileKeDataUji(pdfFile)'), 'Test-send must encode selected files before submission.');
assert.ok(history.includes("source: data.source || 'LAB_PDF'"), 'History must distinguish test sends from laboratory sends.');
assert.ok(adminScript.includes("record.source === 'TEST' ? 'UJI COBA'"), 'Test-send history must be labeled separately.');

assert.ok(sender.includes('sendError.sentTypes = sentTypes.slice();'), 'Test-send must retain successful content types when a later media send fails.');
assert.ok(server.includes("var finalStatus = partial ? 'PARTIAL' : 'FAILED';"), 'Test-send API must mark partially successful sends separately.');
assert.ok(server.includes('return res.status(400).json({') && !server.includes('res.status(partial ? 207 : 400)'), 'Partial results must use the AJAX error path, not a 2xx response.');
assert.ok(adminScript.includes("PARTIAL: { label: 'PARSIAL'"), 'History table must display partial sends accurately.');

console.log('Admin test-send contracts passed.');
