'use strict';

var assert = require('assert');
var EventEmitter = require('events');
var lifecycle = require('../clientLifecycle');

async function run() {
  var gracefulCalls = 0;
  var graceful = await lifecycle.destroyClientSafely({
    destroy: async function () {
      gracefulCalls++;
    },
    pupBrowser: {
      process: function () { return null; },
      isConnected: function () { return false; },
    },
  }, {
    destroyTimeoutMs: 20,
  });

  assert.strictEqual(graceful.method, 'graceful');
  assert.strictEqual(gracefulCalls, 1);

  var child = new EventEmitter();
  child.pid = null;
  child.exitCode = null;
  child.signalCode = null;
  child.kill = function (signal) {
    setTimeout(function () {
      child.signalCode = signal;
      child.emit('exit', null, signal);
    }, 5);
    return true;
  };

  var forced = await lifecycle.destroyClientSafely({
    destroy: function () {
      return new Promise(function () {});
    },
    pupBrowser: {
      process: function () { return child; },
      isConnected: function () { return true; },
    },
  }, {
    destroyTimeoutMs: 10,
    terminateTimeoutMs: 50,
    killTimeoutMs: 50,
  });

  assert.strictEqual(forced.method, 'forced');
  assert.strictEqual(child.signalCode, 'SIGTERM');

  var unavailableHandle = {
    destroy: function () {
      return new Promise(function () {});
    },
    pupBrowser: {
      process: function () { return null; },
      isConnected: function () { return true; },
    },
  };

  await assert.rejects(
    lifecycle.destroyClientSafely(unavailableHandle, {
      destroyTimeoutMs: 10,
    }),
    function (error) {
      return error.code === 'BROWSER_CLOSE_UNCONFIRMED';
    }
  );

  console.log('Client lifecycle shutdown tests passed.');
}

run().catch(function (error) {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
