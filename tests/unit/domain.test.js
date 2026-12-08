const { TimeoutError } = require('../../src/common/errors');
const { withTimeout, calculateBackoffDelay } = require('../../src/common/resilience');
const {
  TASK_STATUSES,
  canCancel,
  canPause,
  canResume,
  computeNextCronRun,
} = require('../../src/modules/schedules/domain/schedule.domain');

describe('schedule.domain & resilience', () => {
  test('state transition guards work as expected', () => {
    expect(canCancel(TASK_STATUSES.PENDING)).toBe(true);
    expect(canCancel(TASK_STATUSES.RETRYING)).toBe(true);
    expect(canCancel(TASK_STATUSES.PAUSED)).toBe(true);
    expect(canCancel(TASK_STATUSES.RUNNING)).toBe(false);
    expect(canCancel(TASK_STATUSES.SUCCESS)).toBe(false);
    expect(canCancel(TASK_STATUSES.FAILED)).toBe(false);

    expect(canPause(TASK_STATUSES.PENDING)).toBe(true);
    expect(canPause(TASK_STATUSES.RETRYING)).toBe(true);
    expect(canPause(TASK_STATUSES.PAUSED)).toBe(false);
    expect(canPause(TASK_STATUSES.RUNNING)).toBe(false);

    expect(canResume(TASK_STATUSES.PAUSED)).toBe(true);
    expect(canResume(TASK_STATUSES.PENDING)).toBe(false);
    expect(canResume(TASK_STATUSES.CANCELLED)).toBe(false);
  });

  test('computeNextCronRun returns a Date strictly after fromDate', () => {
    const base = new Date('2026-12-08T10:00:00Z');
    const next = computeNextCronRun('*/5 * * * *', base, 'UTC');
    expect(next).toBeInstanceOf(Date);
    expect(next.toISOString()).toBe('2026-12-08T10:05:00.000Z');
  });

  test('calculateBackoffDelay grows exponentially and stays bounded by maxDelayMs', () => {
    const d1 = calculateBackoffDelay(1, 1000, 5000);
    const d2 = calculateBackoffDelay(2, 1000, 5000);
    const d4 = calculateBackoffDelay(4, 1000, 5000);

    expect(d1).toBeGreaterThanOrEqual(1000);
    expect(d1).toBeLessThanOrEqual(1200);
    expect(d2).toBeGreaterThanOrEqual(2000);
    expect(d2).toBeLessThanOrEqual(2400);
    expect(d4).toBe(5000);
  });

  test('withTimeout resolves fast promises and rejects slow ones with TimeoutError', async () => {
    const ok = await withTimeout(async () => 'done', 500, 'fast-op');
    expect(ok).toBe('done');

    await expect(
      withTimeout(
        (signal) =>
          new Promise((resolve, reject) => {
            const t = setTimeout(() => resolve('late'), 500);
            signal.addEventListener('abort', () => {
              clearTimeout(t);
              reject(signal.reason);
            });
          }),
        30,
        'slow-op'
      )
    ).rejects.toThrow(TimeoutError);
  });
});
