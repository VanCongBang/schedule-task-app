const pino = require('pino');

const nodeEnv = process.env.NODE_ENV || 'development';
const usePretty = nodeEnv !== 'production' && nodeEnv !== 'test';

const logger = pino({
  level: process.env.LOG_LEVEL || (nodeEnv === 'test' ? 'silent' : 'info'),
  base: { service: 'schedule-task-app' },
  transport: usePretty
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      }
    : undefined,
});

function createChildLogger(bindings = {}) {
  return logger.child(bindings);
}

module.exports = {
  logger,
  createChildLogger,
};
