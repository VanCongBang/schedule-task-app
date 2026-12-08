const { logger } = require('../../src/common/logger');
const {
  InMemoryScheduleRepository,
} = require('../../src/modules/schedules/infra/in-memory-schedule.repository');
const {
  buildNewTaskEntity,
  TASK_SOURCES,
} = require('../../src/modules/schedules/domain/schedule.domain');
const {
  createSchedulerEngine,
} = require('../../src/modules/scheduler/scheduler.engine');

function createTestConfig(overrides = {}) {
  return {
    scheduler: {
      pollIntervalMs: 50,
      batchSize: 5,
      maxConcurrency: 5,
      staleLockGraceMs: 500,
      workerId: 'test-worker-1',
      ...overrides.scheduler,
    },
    defaults: {
      maxRetries: 2,
      retryDelayMs: 20,
      retryMaxDelayMs: 200,
      timeoutMs: 200,
      ...overrides.defaults,
    },
  };
}

describe('SchedulerEngine (unit)', () => {
  test('executes due ONCE task, propagates correlationId, and prevents double execution on concurrent ticks', async () => {
    const repository = new InMemoryScheduleRepository();
    const config = createTestConfig();
    const observedCorrelations = [];
    let executionCount = 0;

    const task = buildNewTaskEntity(
      {
        name: 'Slow once task',
        type: 'FILE_READ',
        scheduleAt: new Date(Date.now() - 1000).toISOString(),
        payload: { filePath: 'samples/sample-note.txt' },
      },
      config.defaults,
      'corr-engine-1',
      TASK_SOURCES.API
    );
    await repository.createTask(task);

    const engine = createSchedulerEngine({
      repository,
      config,
      logger,
      handlers: {
        FILE_READ: {
          async execute(_t, { correlationId }) {
            executionCount += 1;
            observedCorrelations.push(correlationId);
            await new Promise((r) => setTimeout(r, 40));
            return { ok: true };
          },
        },
      },
    });

    await Promise.all([engine.tick(), engine.tick()]);
    await engine.waitForActiveJobs();

    const updated = await repository.findById(task.id);
    const executions = await repository.getExecutionsByTaskId(task.id);

    expect(executionCount).toBe(1);
    expect(observedCorrelations).toEqual(['corr-engine-1']);
    expect(updated.status).toBe('success');
    expect(updated.lastResult).toEqual({ ok: true });
    expect(executions).toHaveLength(1);
    expect(executions[0].durationMs).toBeGreaterThanOrEqual(30);
  });

  test('retries failed task with backoff up to maxRetries then marks failed', async () => {
    const repository = new InMemoryScheduleRepository();
    const config = createTestConfig();

    const task = buildNewTaskEntity(
      {
        type: 'EMAIL',
        maxRetries: 2,
        retryDelayMs: 10,
        payload: { recipients: ['a@b.com'], subject: 's', body: 'b' },
      },
      config.defaults,
      'corr-retry',
      TASK_SOURCES.PUSH
    );
    await repository.createTask(task);

    const engine = createSchedulerEngine({
      repository,
      config,
      logger,
      handlers: {
        EMAIL: {
          async execute() {
            throw new Error('Transient error');
          },
        },
      },
    });

    // Attempt 1 -> retrying
    await engine.tick();
    await engine.waitForActiveJobs();
    let current = await repository.findById(task.id);
    expect(current.status).toBe('retrying');
    expect(current.retryCount).toBe(1);

    // Wait for backoff window, Attempt 2 -> retrying
    await new Promise((r) => setTimeout(r, 30));
    await engine.tick();
    await engine.waitForActiveJobs();
    current = await repository.findById(task.id);
    expect(current.status).toBe('retrying');
    expect(current.retryCount).toBe(2);

    // Wait for backoff window, Attempt 3 (final) -> failed
    await new Promise((r) => setTimeout(r, 50));
    await engine.tick();
    await engine.waitForActiveJobs();
    current = await repository.findById(task.id);
    expect(current.status).toBe('failed');
    expect(current.lastError).toBe('Transient error');

    const executions = await repository.getExecutionsByTaskId(task.id);
    expect(executions).toHaveLength(3);
  });

  test('enforces per-task timeoutMs and records TIMEOUT_ERROR', async () => {
    const repository = new InMemoryScheduleRepository();
    const config = createTestConfig();

    const task = buildNewTaskEntity(
      {
        type: 'FILE_READ',
        maxRetries: 0,
        timeoutMs: 30,
        payload: { filePath: 'samples/sample-note.txt' },
      },
      config.defaults,
      'corr-timeout',
      TASK_SOURCES.PUSH
    );
    await repository.createTask(task);

    const engine = createSchedulerEngine({
      repository,
      config,
      logger,
      handlers: {
        FILE_READ: {
          async execute(_t, { signal }) {
            return new Promise((resolve, reject) => {
              const t = setTimeout(() => resolve({ ok: true }), 500);
              signal.addEventListener('abort', () => {
                clearTimeout(t);
                reject(signal.reason);
              });
            });
          },
        },
      },
    });

    await engine.tick();
    await engine.waitForActiveJobs();

    const updated = await repository.findById(task.id);
    const executions = await repository.getExecutionsByTaskId(task.id);
    expect(updated.status).toBe('failed');
    expect(executions[0].errorCode).toBe('TIMEOUT_ERROR');
  });

  test('re-schedules CRON task back to pending with updated nextRunAt after success', async () => {
    const repository = new InMemoryScheduleRepository();
    const config = createTestConfig();

    const task = buildNewTaskEntity(
      {
        type: 'FILE_READ',
        cronExpr: '*/5 * * * *',
        payload: { filePath: 'samples/sample-note.txt' },
      },
      config.defaults,
      'corr-cron',
      TASK_SOURCES.API
    );
    // Force nextRunAt into the past so it is due now
    task.nextRunAt = new Date(Date.now() - 5000);
    await repository.createTask(task);

    const engine = createSchedulerEngine({
      repository,
      config,
      logger,
      handlers: {
        FILE_READ: {
          async execute() {
            return { read: true };
          },
        },
      },
    });

    await engine.tick();
    await engine.waitForActiveJobs();

    const updated = await repository.findById(task.id);
    expect(updated.status).toBe('pending');
    expect(updated.retryCount).toBe(0);
    expect(new Date(updated.nextRunAt).getTime()).toBeGreaterThan(Date.now());
    expect(updated.lastResult).toEqual({ read: true });
  });
});
