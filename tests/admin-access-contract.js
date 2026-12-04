'use strict';

var assert = require('assert');
var adminAccess = require('../adminAccess');

var accounts = adminAccess.createAccounts({
  GATEWAY_ADMIN_LAB_USER: 'LAB',
  GATEWAY_ADMIN_LAB_PASSWORD: 'LAB_TEST_ONLY',
  GATEWAY_ADMIN_EDP_USER: 'EDP',
  GATEWAY_ADMIN_EDP_PASSWORD: 'EDP_TEST_ONLY',
});

assert.strictEqual(accounts.length, 2, 'Exactly two configured role accounts must be loaded.');

var lab = adminAccess.authenticate('LAB', 'LAB_TEST_ONLY', accounts, '', 'EDP');
var edp = adminAccess.authenticate('EDP', 'EDP_TEST_ONLY', accounts, '', 'EDP');

assert.strictEqual(lab.role, 'LAB');
assert.strictEqual(edp.role, 'EDP');
assert.strictEqual(adminAccess.authenticate('LAB', 'EDP_TEST_ONLY', accounts, '', 'EDP'), null);
assert.strictEqual(adminAccess.authenticate('EDP', 'LAB_TEST_ONLY', accounts, '', 'EDP'), null);

['dataGateway', 'pairing', 'history', 'historyDelete'].forEach(function (permission) {
  assert.strictEqual(adminAccess.canAccess('LAB', permission), true, 'LAB must access ' + permission + '.');
});

['diagnostics', 'integration', 'testSend'].forEach(function (permission) {
  assert.strictEqual(adminAccess.canAccess('LAB', permission), false, 'LAB must not access ' + permission + '.');
});

['dataGateway', 'pairing', 'history', 'historyDelete', 'diagnostics', 'integration', 'testSend'].forEach(function (permission) {
  assert.strictEqual(adminAccess.canAccess('EDP', permission), true, 'EDP must access ' + permission + '.');
});

var legacyAccounts = adminAccess.createAccounts({
  GATEWAY_ADMIN_USER: 'LAB',
  GATEWAY_ADMIN_PASSWORD: 'LEGACY_LAB_TEST_ONLY',
});
assert.strictEqual(legacyAccounts.length, 1);
assert.strictEqual(
  adminAccess.authenticate('LAB', 'LEGACY_LAB_TEST_ONLY', legacyAccounts, '', 'EDP').role,
  'LAB',
  'Legacy single-account credentials must continue as LAB access only.'
);

var tokenLogin = adminAccess.authenticate('EDP', 'PROGRAMMATIC_TOKEN_TEST', accounts, 'PROGRAMMATIC_TOKEN_TEST', 'EDP');
assert.strictEqual(tokenLogin.role, 'EDP', 'Programmatic admin token must retain full EDP access.');

console.log('Admin role access tests passed.');
