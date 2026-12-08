const { AppError } = require('./errors');
const { getCorrelationId } = require('./correlation-middleware');
const { logger } = require('./logger');

function buildErrorBody(code, message, details, correlationId) {
  return {
    ok: false,
    error: {
      code,
      message,
      ...(details !== null && details !== undefined ? { details } : {}),
    },
    correlationId: correlationId || null,
    timestamp: new Date().toISOString(),
  };
}

function notFoundMiddleware(req, res) {
  const correlationId = req.correlationId || getCorrelationId();
  return res
    .status(404)
    .json(
      buildErrorBody(
        'ROUTE_NOT_FOUND',
        `Route ${req.method} ${req.originalUrl || req.path} not found`,
        null,
        correlationId
      )
    );
}

function errorMiddleware(err, req, res, _next) {
  const correlationId = req.correlationId || getCorrelationId();
  const log = req.logger || logger.child({ correlationId });

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    log.warn({ msg: 'Malformed JSON payload', err: err.message });
    return res
      .status(400)
      .json(buildErrorBody('INVALID_JSON', 'Malformed JSON request body', null, correlationId));
  }

  if (err instanceof AppError) {
    const level = err.statusCode >= 500 ? 'error' : 'warn';
    log[level]({
      msg: 'Handled application error',
      code: err.code,
      statusCode: err.statusCode,
      error: err.message,
      details: err.details,
    });
    return res
      .status(err.statusCode)
      .json(buildErrorBody(err.code, err.message, err.details, correlationId));
  }

  log.error({
    msg: 'Unhandled application error',
    err,
  });

  return res
    .status(500)
    .json(buildErrorBody('INTERNAL_ERROR', 'Internal server error', null, correlationId));
}

module.exports = {
  notFoundMiddleware,
  errorMiddleware,
};
