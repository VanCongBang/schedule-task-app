const os = require('os');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ quiet: true });

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).trim().toLowerCase() === 'true';
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function loadConfig(env = process.env) {
  const projectRoot = path.resolve(__dirname, '../..');
  const rawAllowedDir = env.ALLOWED_DATA_DIR || path.join(projectRoot, 'data');
  const allowedDataDir = path.isAbsolute(rawAllowedDir)
    ? path.resolve(rawAllowedDir)
    : path.resolve(projectRoot, rawAllowedDir);

  return {
    env: env.NODE_ENV || 'development',
    port: parsePositiveInt(env.PORT, 3000),
    logLevel: env.LOG_LEVEL || (env.NODE_ENV === 'test' ? 'silent' : 'info'),
    databaseUrl:
      env.DATABASE_URL ||
      'postgres://scheduler:scheduler_pass@127.0.0.1:5439/scheduler_db',
    allowedDataDir,
    scheduler: {
      enabled: parseBoolean(env.SCHEDULER_ENABLED, true),
      pollIntervalMs: parsePositiveInt(env.SCHEDULER_POLL_INTERVAL_MS, 1000),
      batchSize: parsePositiveInt(env.SCHEDULER_BATCH_SIZE, 5),
      maxConcurrency: parsePositiveInt(env.SCHEDULER_MAX_CONCURRENCY, 5),
      staleLockGraceMs: parsePositiveInt(env.SCHEDULER_STALE_LOCK_GRACE_MS, 5000),
      workerId:
        env.WORKER_ID || `worker-${os.hostname()}-${process.pid}`,
    },
    defaults: {
      maxRetries: parsePositiveInt(env.DEFAULT_MAX_RETRIES, 3),
      retryDelayMs: parsePositiveInt(env.DEFAULT_RETRY_DELAY_MS, 2000),
      retryMaxDelayMs: parsePositiveInt(env.DEFAULT_RETRY_MAX_DELAY_MS, 60000),
      timeoutMs: parsePositiveInt(env.DEFAULT_TIMEOUT_MS, 10000),
    },
    smtp: {
      mode: (env.SMTP_MODE || 'smtp').toLowerCase() === 'mock' ? 'mock' : 'smtp',
      host: env.SMTP_HOST || '127.0.0.1',
      port: parsePositiveInt(env.SMTP_PORT, 1026),
      secure: parseBoolean(env.SMTP_SECURE, false),
      user: env.SMTP_USER || '',
      pass: env.SMTP_PASS || '',
      from: env.SMTP_FROM || 'scheduler@example.local',
    },
  };
}

module.exports = {
  loadConfig,
  config: loadConfig(),
};
