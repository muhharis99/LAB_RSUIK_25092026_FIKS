'use strict';

function getReconnectDelay(attempt, baseDelay, maxDelay) {
  var safeAttempt = Math.max(1, parseInt(attempt, 10) || 1);
  var safeBase = Math.max(1000, parseInt(baseDelay, 10) || 5000);
  var safeMax = Math.max(safeBase, parseInt(maxDelay, 10) || 60000);

  return Math.min(safeBase * Math.pow(2, safeAttempt - 1), safeMax);
}

function isGenerationCurrent(currentGeneration, operationGeneration) {
  return currentGeneration === operationGeneration;
}

function canReconnect(state, options) {
  var settings = options || {};

  if (settings.shuttingDown || settings.isResetting || settings.clientReady) {
    return false;
  }

  return ['QR', 'AUTH_FAILURE', 'LOGGING_OUT', 'STOPPING', 'STOPPED'].indexOf(state) === -1;
}

module.exports = {
  getReconnectDelay,
  canReconnect,
  isGenerationCurrent,
};
