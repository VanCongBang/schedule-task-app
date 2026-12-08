const crypto = require('crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { logger } = require('./logger');

const correlationStorage = new AsyncLocalStorage();

function getCorrelationId() {
  return correlationStorage.getStore()?.correlationId;
}

function runWithCorrelationId(correlationId, fn) {
  const activeId = correlationId || crypto.randomUUID();
  return correlationStorage.run({ correlationId: activeId }, () => fn(activeId));
}

function correlationIdMiddleware(req, res, next) {
  const startedAt = process.hrtime.bigint();
  const headerId =
    req.headers['x-correlation-id'] || req.headers['x-request-id'];
  const correlationId =
    typeof headerId === 'string' && headerId.trim()
      ? headerId.trim()
      : crypto.randomUUID();

  req.correlationId = correlationId;
  res.setHeader('x-correlation-id', correlationId);
  req.logger = logger.child({ correlationId });

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    req.logger.info({
      msg: 'HTTP request completed',
      method: req.method,
      path: req.originalUrl || req.path,
      statusCode: res.statusCode,
      durationMs: Number(durationMs.toFixed(2)),
    });
  });

  correlationStorage.run({ correlationId }, next);
}

module.exports = {
  correlationStorage,
  correlationIdMiddleware,
  getCorrelationId,
  runWithCorrelationId,
};
