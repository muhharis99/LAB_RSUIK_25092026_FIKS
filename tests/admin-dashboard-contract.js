'use strict';

const assert = require('assert');
const fs = require('fs');

const server = fs.readFileSync('server.js', 'utf8');
const gateway = fs.readFileSync('sendMessage.js', 'utf8');

assert.match(server, /app\.post\('\/send'/, 'Existing PDF /send endpoint must remain.');
assert.match(server, /process\.env\.PORT \|\| 9001/, 'Default gateway port must be 9001.');
assert.match(server, /app\.get\('\/health'/, 'Health endpoint must remain.');
assert.match(server, /app\.get\('\/admin'/, 'Admin dashboard route must exist.');
assert.match(server, /app\.get\('\/admin\/api\/qr', requireAdmin/, 'QR retrieval must require admin.');
assert.match(server, /app\.post\('\/admin\/api\/logout-account', requireAdmin/, 'Account logout must require admin.');
assert.match(server, /app\.post\('\/admin\/api\/restart', requireAdmin/, 'Restart must require admin.');
assert.match(gateway, /PORT: 9001/, 'Gateway default port must be 9001.');
assert.match(gateway, /function getQrDataUrl\(/, 'QR state accessor must exist.');
assert.match(gateway, /async function logoutAndSwitchAccount\(/, 'Account switching lifecycle must exist.');
assert.match(gateway, /const sendMessage = async \(numbers, message\)/, 'Original PDF send contract must remain.');

console.log('Admin dashboard contracts passed.');
