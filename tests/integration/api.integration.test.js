const fs = require('fs/promises');
const path = require('path');
const request = require('supertest');
const { loadConfig } = require('../../src/common/config');
const { logger } = require('../../src/common/logger');
const {
  createDb,
  runMigrations,
  checkHealth,
  closePool,
} = require('../../src/infra/db');
const { createMailer } = require('../../src/infra/mailer');
const {
  PgScheduleRepository,
} = require('../../src/modules/schedules/infra/pg-schedule.repository');
const {
  ScheduleService,
} = require('../../src/modules/schedules/application/schedule.service');
const { createHandlerRegistry } = require('../../src/modules/scheduler/handlers');
const {
  createSchedulerEngine,
} = require('../../src/modules/scheduler/scheduler.engine');
const { createHealthService } = require('../../src/modules/health/health.service');
const { createApp } = require('../../src/app');

const MAILPIT_API_URL = process.env.MAILPIT_API_URL || '';

async function waitFor(fn, { timeoutMs = 10000, intervalMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Schedule Task API & Scheduler Integration (PostgreSQL)', () => {
  let pool;
  let repository;
  let scheduler;
  let app;
  let cfg;
  const createdIds = [];
  const generatedFiles = [];

  beforeAll(async () => {
    cfg = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL:
        process.env.DATABASE_URL ||
        'postgres://scheduler:scheduler_pass@127.0.0.1:5439/scheduler_db',
      SMTP_MODE: MAILPIT_API_URL ? 'smtp' : 'mock',
      SMTP_HOST: process.env.SMTP_HOST || '127.0.0.1',
      SMTP_PORT: process.env.SMTP_PORT || '1026',
      SCHEDULER_POLL_INTERVAL_MS: '150',
    });

    pool = createDb(cfg.databaseUrl);
    await runMigrations(pool);

    repository = new PgScheduleRepository(pool);
    const mailer = createMailer(cfg.smtp);
    const handlers = createHandlerRegistry({
      allowedDataDir: cfg.allowedDataDir,
      repository,
      mailer,
    });

    const scheduleService = new ScheduleService({
      repository,
      defaults: cfg.defaults,
      logger,
    });

    scheduler = createSchedulerEngine({
      repository,
      handlers,
      config: cfg,
      logger,
    });

    const healthService = createHealthService({
      checkDatabase: () => checkHealth(pool),
      scheduler,
      schedulerEnabled: true,
    });

    app = createApp({ scheduleService, healthService });
    scheduler.start();
  });

  afterAll(async () => {
    if (scheduler) {
      await scheduler.stop();
    }
    if (pool && createdIds.length > 0) {
      await pool.query('DELETE FROM scheduled_tasks WHERE id = ANY($1::uuid[])', [
        createdIds,
      ]);
    }
    for (const relPath of generatedFiles) {
      await fs.rm(path.join(cfg.allowedDataDir, relPath), { force: true });
    }
    if (pool) {
      await closePool(pool);
    }
  });

  test('GET /health, /ready, and /api-docs.json return expected status', async () => {
    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.ok).toBe(true);
    expect(healthRes.body.status).toBe('alive');

    const readyRes = await request(app).get('/ready');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.ok).toBe(true);
    expect(readyRes.body.checks.database).toBe('up');
    expect(readyRes.body.checks.scheduler).toBe('running');

    const docsRes = await request(app).get('/api-docs.json');
    expect(docsRes.status).toBe(200);
    expect(docsRes.body.openapi).toBe('3.0.3');
  });

  test('enforces DB-backed Idempotency-Key even under concurrent requests', async () => {
    const key = `concurrent-idem-${Date.now()}`;
    const payload = {
      name: 'Concurrent Idempotency Test',
      type: 'FILE_READ',
      scheduleAt: '2099-01-01T00:00:00Z',
      payload: { filePath: 'samples/sample-note.txt' },
    };

    const responses = await Promise.all([
      request(app)
        .post('/api/schedules')
        .set('Idempotency-Key', key)
        .set('X-Correlation-Id', 'corr-idem-1')
        .send(payload),
      request(app)
        .post('/api/schedules')
        .set('Idempotency-Key', key)
        .set('X-Correlation-Id', 'corr-idem-2')
        .send(payload),
      request(app)
        .post('/api/schedules')
        .set('Idempotency-Key', key)
        .set('X-Correlation-Id', 'corr-idem-3')
        .send(payload),
    ]);

    const createdResponses = responses.filter((r) => r.status === 201);
    const replayResponses = responses.filter((r) => r.status === 200);

    expect(createdResponses).toHaveLength(1);
    expect(replayResponses).toHaveLength(2);
    expect(replayResponses.every((r) => r.body.idempotentReplay === true)).toBe(true);

    const uniqueTaskIds = new Set(responses.map((r) => r.body.data.id));
    expect(uniqueTaskIds.size).toBe(1);

    createdIds.push(createdResponses[0].body.data.id);
  });

  test('executes pushed FILE_READ, FILE_IMPORT, FORM_FILL, and EMAIL tasks and stores results', async () => {
    const runTag = `int-${Date.now()}`;
    const formOutputFile = `outputs/integration-${runTag}.json`;
    generatedFiles.push(formOutputFile);

    const fileReadRes = await request(app)
      .post('/api/schedules/push')
      .set('X-Correlation-Id', `corr-read-${runTag}`)
      .send({
        name: 'Integration File Read',
        type: 'FILE_READ',
        payload: { filePath: 'samples/sample-note.txt', maxPreviewChars: 80 },
      });
    expect(fileReadRes.status).toBe(202);
    expect(fileReadRes.headers['x-correlation-id']).toBe(`corr-read-${runTag}`);
    createdIds.push(fileReadRes.body.data.id);

    const fileImportRes = await request(app)
      .post('/api/schedules/push')
      .set('X-Correlation-Id', `corr-import-${runTag}`)
      .send({
        name: 'Integration File Import',
        type: 'FILE_IMPORT',
        payload: {
          files: ['samples/employees.csv', 'samples/departments.json'],
          continueOnError: true,
        },
      });
    expect(fileImportRes.status).toBe(202);
    createdIds.push(fileImportRes.body.data.id);

    const formFillRes = await request(app)
      .post('/api/schedules/push')
      .set('X-Correlation-Id', `corr-form-${runTag}`)
      .send({
        name: 'Integration Form Fill',
        type: 'FORM_FILL',
        payload: {
          templatePath: 'samples/onboarding-template.json',
          data: {
            employee: { name: 'Integration User', email: 'int@example.local' },
            department: 'Platform',
            role: 'Senior Engineer',
            equipment: { laptop: true },
          },
          outputFile: formOutputFile,
        },
      });
    expect(formFillRes.status).toBe(202);
    createdIds.push(formFillRes.body.data.id);

    const emailSubject = `Integration Email ${runTag}`;
    const emailRes = await request(app)
      .post('/api/schedules/push')
      .set('X-Correlation-Id', `corr-email-${runTag}`)
      .send({
        name: 'Integration Email',
        type: 'EMAIL',
        payload: {
          recipients: ['integration@example.local'],
          subject: emailSubject,
          body: 'Integration test email delivery check.',
        },
      });
    expect(emailRes.status).toBe(202);
    createdIds.push(emailRes.body.data.id);

    const targetIds = [
      fileReadRes.body.data.id,
      fileImportRes.body.data.id,
      formFillRes.body.data.id,
      emailRes.body.data.id,
    ];

    await waitFor(async () => {
      const { rows } = await pool.query(
        'SELECT id, status FROM scheduled_tasks WHERE id = ANY($1::uuid[])',
        [targetIds]
      );
      return rows.length === 4 && rows.every((r) => r.status === 'success');
    });

    const readDetail = await request(app).get(`/api/schedules/${fileReadRes.body.data.id}`);
    expect(readDetail.status).toBe(200);
    expect(readDetail.body.data.status).toBe('success');
    expect(readDetail.body.data.lastResult.fileName).toBe('sample-note.txt');
    expect(readDetail.body.data.executions).toHaveLength(1);
    expect(readDetail.body.data.executions[0].correlationId).toBe(`corr-read-${runTag}`);

    const importedCount = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM imported_records WHERE task_id = $1',
      [fileImportRes.body.data.id]
    );
    expect(importedCount.rows[0].cnt).toBe(5);

    const filledFileContent = JSON.parse(
      await fs.readFile(path.join(cfg.allowedDataDir, formOutputFile), 'utf8')
    );
    expect(filledFileContent.employee.name).toBe('Integration User');
    expect(filledFileContent.employee.laptopRequired).toBe(true);

    const emailLogRows = await pool.query(
      'SELECT status, correlation_id FROM email_logs WHERE task_id = $1',
      [emailRes.body.data.id]
    );
    expect(emailLogRows.rowCount).toBe(1);
    expect(emailLogRows.rows[0].status).toBe('sent');
    expect(emailLogRows.rows[0].correlation_id).toBe(`corr-email-${runTag}`);

    if (MAILPIT_API_URL) {
      const mailpitRes = await fetch(
        `${MAILPIT_API_URL}/api/v1/search?query=${encodeURIComponent(emailSubject)}`
      );
      expect(mailpitRes.ok).toBe(true);
      const mailpitJson = await mailpitRes.json();
      expect(mailpitJson.total).toBeGreaterThanOrEqual(1);
    }
  });

  test('supports list filtering/pagination and pause/resume/cancel lifecycle with 409 guards', async () => {
    const createRes = await request(app)
      .post('/api/schedules')
      .send({
        name: 'Future Lifecycle Task',
        type: 'FILE_READ',
        scheduleAt: '2099-06-01T00:00:00Z',
        payload: { filePath: 'samples/sample-note.txt' },
      });
    expect(createRes.status).toBe(201);
    const taskId = createRes.body.data.id;
    createdIds.push(taskId);

    const listRes = await request(app).get(
      '/api/schedules?status=pending&type=FILE_READ&page=1&limit=10'
    );
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.some((t) => t.id === taskId)).toBe(true);

    const pauseRes = await request(app).patch(`/api/schedules/${taskId}/pause`);
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.data.status).toBe('paused');

    const resumeRes = await request(app).patch(`/api/schedules/${taskId}/resume`);
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.data.status).toBe('pending');

    const cancelRes = await request(app).patch(`/api/schedules/${taskId}/cancel`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('cancelled');

    const cancelAgainRes = await request(app).patch(`/api/schedules/${taskId}/cancel`);
    expect(cancelAgainRes.status).toBe(409);
    expect(cancelAgainRes.body.ok).toBe(false);
    expect(cancelAgainRes.body.error.code).toBe('INVALID_STATE_TRANSITION');
  });

  test('returns standard 400 validation error for invalid payload without crashing', async () => {
    const res = await request(app)
      .post('/api/schedules')
      .send({
        type: 'EMAIL',
        scheduleAt: '2099-01-01T00:00:00Z',
        payload: {
          recipients: ['bad-email'],
          subject: '',
          body: '',
        },
      });

    expect(res.status).toBe(400);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.correlationId).toBeTruthy();
  });
});
