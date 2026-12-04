'use strict';

var assert = require('assert');
var reconnectPolicy = require('../reconnectPolicy');

assert.strictEqual(reconnectPolicy.getReconnectDelay(1, 5000, 60000), 5000);
assert.strictEqual(reconnectPolicy.getReconnectDelay(2, 5000, 60000), 10000);
assert.strictEqual(reconnectPolicy.getReconnectDelay(3, 5000, 60000), 20000);
assert.strictEqual(reconnectPolicy.getReconnectDelay(4, 5000, 60000), 40000);
assert.strictEqual(reconnectPolicy.getReconnectDelay(5, 5000, 60000), 60000);
assert.strictEqual(reconnectPolicy.getReconnectDelay(10, 5000, 60000), 60000);

assert.strictEqual(reconnectPolicy.isGenerationCurrent(10, 10), true);
assert.strictEqual(reconnectPolicy.isGenerationCurrent(11, 10), false);

assert.strictEqual(reconnectPolicy.canReconnect('DISCONNECTED', {}), true);
assert.strictEqual(reconnectPolicy.canReconnect('ERROR', {}), true);
assert.strictEqual(reconnectPolicy.canReconnect('QR', {}), false);
assert.strictEqual(reconnectPolicy.canReconnect('AUTH_FAILURE', {}), false);
assert.strictEqual(reconnectPolicy.canReconnect('LOGGING_OUT', {}), false);
assert.strictEqual(reconnectPolicy.canReconnect('STOPPING', {}), false);
assert.strictEqual(reconnectPolicy.canReconnect('DISCONNECTED', { shuttingDown: true }), false);
assert.strictEqual(reconnectPolicy.canReconnect('DISCONNECTED', { isResetting: true }), false);
assert.strictEqual(reconnectPolicy.canReconnect('DISCONNECTED', { clientReady: true }), false);

console.log('Automatic reconnect policy tests passed.');
