const logger = require('./logger');

const connections = new Map();

function addConnection(sessionId, res) {
  const existing = connections.get(sessionId);
  if (existing) {
    try { existing.end(); } catch (_) {}
  }
  connections.set(sessionId, res);
  logger.info(`SSE connection opened: ${sessionId}`);
}

function removeConnection(sessionId) {
  connections.delete(sessionId);
  logger.info(`SSE connection closed: ${sessionId}`);
}

function push(sessionId, eventType, data) {
  const res = connections.get(sessionId);
  if (!res) return false;
  try {
    res.write(`event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch (e) {
    logger.warn(`SSE push failed for ${sessionId}: ${e.message}`);
    removeConnection(sessionId);
    return false;
  }
}

function isConnected(sessionId) {
  return connections.has(sessionId);
}

module.exports = { addConnection, removeConnection, push, isConnected };
