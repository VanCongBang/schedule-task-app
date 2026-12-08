const { ConflictError, NotFoundError } = require('../../src/common/errors');
const { logger } = require('../../src/common/logger');
const {
  InMemoryScheduleRepository,
} = require('../../src/modules/schedules/infra/in-memory-schedule.repository');
const {
  ScheduleService,
} = require('../../src/modules/schedules/application/schedule.service');

describe('ScheduleService (unit with InMemoryScheduleRepository)', () => {
  let repository;
  let service;

  beforeEach(() => {
    repository = new InMemoryScheduleRepository();
    service = new ScheduleService({
      repository,
      defaults: {
        maxRetries: 3,
        retryDelayMs: 1000,
        retryMaxDelayMs: 10000,
        timeoutMs: 5000,
      },
      logger,
    });
  });

  test('creates schedule and enforces idempotency key without duplicates', async () => {
    const body = {
      name: 'Daily read',
      type: 'FILE_READ',
      scheduleAt: '2026-12-08T15:00:00Z',
      payload: { filePath: 'samples/sample-note.txt' },
    };

    const first = await service.createSchedule(
      body,
      { 'idempotency-key': 'key-123' },
      'corr-1'
    );
    expect(first.created).toBe(true);
    expect(first.idempotentReplay).toBe(false);
    expect(first.task.source).toBe('API');
    expect(first.task.status).toBe('pending');

    const second = await service.createSchedule(
      body,
      { 'idempotency-key': 'key-123' },
      'corr-2'
    );
    expect(second.created).toBe(false);
    expect(second.idempotentReplay).toBe(true);
    expect(second.task.id).toBe(first.task.id);

    const listed = await service.listSchedules({});
    expect(listed.pagination.total).toBe(1);
  });

  test('pushSchedule creates immediate PUSH task and supports body idempotencyKey', async () => {
    const res1 = await service.pushSchedule(
      {
        type: 'EMAIL',
        idempotencyKey: 'push-key-1',
        payload: {
          recipients: ['dev@example.local'],
          subject: 'Build ready',
          body: 'Done',
        },
      },
      {},
      'corr-push-1'
    );

    expect(res1.created).toBe(true);
    expect(res1.task.source).toBe('PUSH');
    expect(res1.task.scheduleType).toBe('ONCE');

    const res2 = await service.pushSchedule(
      {
        type: 'EMAIL',
        idempotencyKey: 'push-key-1',
        payload: {
          recipients: ['dev@example.local'],
          subject: 'Build ready',
          body: 'Done',
        },
      },
      {},
      'corr-push-2'
    );

    expect(res2.created).toBe(false);
    expect(res2.idempotentReplay).toBe(true);
    expect(res2.task.id).toBe(res1.task.id);
  });

  test('pause -> resume -> cancel lifecycle and 409 on invalid transitions', async () => {
    const { task } = await service.createSchedule(
      {
        type: 'FILE_READ',
        scheduleAt: '2099-01-01T00:00:00Z',
        payload: { filePath: 'samples/sample-note.txt' },
      },
      {},
      'corr-life'
    );

    const paused = await service.pauseSchedule(task.id);
    expect(paused.status).toBe('paused');

    await expect(service.pauseSchedule(task.id)).rejects.toThrow(ConflictError);

    const resumed = await service.resumeSchedule(task.id);
    expect(resumed.status).toBe('pending');

    await expect(service.resumeSchedule(task.id)).rejects.toThrow(ConflictError);

    const cancelled = await service.cancelSchedule(task.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.nextRunAt).toBeNull();

    await expect(service.cancelSchedule(task.id)).rejects.toThrow(ConflictError);
  });

  test('getScheduleById returns task with executions and throws 404 when missing', async () => {
    const { task } = await service.pushSchedule(
      {
        type: 'FILE_READ',
        payload: { filePath: 'samples/sample-note.txt' },
      },
      {},
      'corr-detail'
    );

    await repository.createExecution({
      taskId: task.id,
      attempt: 1,
      status: 'success',
      startedAt: new Date(),
      correlationId: 'corr-detail',
    });

    const detail = await service.getScheduleById(task.id);
    expect(detail.id).toBe(task.id);
    expect(detail.executions).toHaveLength(1);

    await expect(
      service.getScheduleById('550e8400-e29b-41d4-a716-446655440000')
    ).rejects.toThrow(NotFoundError);
  });
});
