const crypto = require('crypto');
const cronParser = require('cron-parser');

const TASK_STATUSES = Object.freeze({
  PENDING: 'pending',
  RUNNING: 'running',
  SUCCESS: 'success',
  FAILED: 'failed',
  RETRYING: 'retrying',
  PAUSED: 'paused',
  CANCELLED: 'cancelled',
});

const TASK_TYPES = Object.freeze({
  FILE_READ: 'FILE_READ',
  FILE_IMPORT: 'FILE_IMPORT',
  FORM_FILL: 'FORM_FILL',
  EMAIL: 'EMAIL',
});

const TASK_SOURCES = Object.freeze({
  API: 'API',
  PUSH: 'PUSH',
});

const SCHEDULE_TYPES = Object.freeze({
  ONCE: 'ONCE',
  CRON: 'CRON',
});

function isValidCronExpression(cronExpr, timezone = 'UTC') {
  try {
    cronParser.parseExpression(cronExpr, { tz: timezone });
    return true;
  } catch (_err) {
    return false;
  }
}

function isValidTimezone(timezone) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return true;
  } catch (_err) {
    return false;
  }
}

function computeNextCronRun(cronExpr, fromDate = new Date(), timezone = 'UTC') {
  const interval = cronParser.parseExpression(cronExpr, {
    currentDate: fromDate,
    tz: timezone || 'UTC',
  });
  return interval.next().toDate();
}

function canCancel(status) {
  return [
    TASK_STATUSES.PENDING,
    TASK_STATUSES.RETRYING,
    TASK_STATUSES.PAUSED,
  ].includes(status);
}

function canPause(status) {
  return [TASK_STATUSES.PENDING, TASK_STATUSES.RETRYING].includes(status);
}

function canResume(status) {
  return status === TASK_STATUSES.PAUSED;
}

function buildNewTaskEntity(input, defaults, correlationId, source = TASK_SOURCES.API) {
  const now = new Date();
  const isCron = Boolean(input.cronExpr);
  const scheduleType = isCron ? SCHEDULE_TYPES.CRON : SCHEDULE_TYPES.ONCE;
  const timezone = input.timezone || 'UTC';
  const scheduleAt = isCron
    ? null
    : new Date(input.scheduleAt || now.toISOString());

  const nextRunAt = isCron
    ? computeNextCronRun(input.cronExpr, now, timezone)
    : scheduleAt;

  return {
    id: crypto.randomUUID(),
    name: input.name || `${input.type.toLowerCase()}-${now.toISOString()}`,
    type: input.type,
    payload: input.payload,
    source,
    idempotencyKey: input.idempotencyKey || null,
    scheduleType,
    scheduleAt,
    cronExpr: isCron ? input.cronExpr : null,
    timezone,
    nextRunAt,
    status: TASK_STATUSES.PENDING,
    maxRetries:
      input.maxRetries !== undefined ? input.maxRetries : defaults.maxRetries,
    retryCount: 0,
    retryDelayMs:
      input.retryDelayMs !== undefined
        ? input.retryDelayMs
        : defaults.retryDelayMs,
    timeoutMs:
      input.timeoutMs !== undefined ? input.timeoutMs : defaults.timeoutMs,
    correlationId: correlationId || crypto.randomUUID(),
    lockedBy: null,
    lockedAt: null,
    lastRunAt: null,
    lastResult: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

module.exports = {
  TASK_STATUSES,
  TASK_TYPES,
  TASK_SOURCES,
  SCHEDULE_TYPES,
  isValidCronExpression,
  isValidTimezone,
  computeNextCronRun,
  canCancel,
  canPause,
  canResume,
  buildNewTaskEntity,
};
