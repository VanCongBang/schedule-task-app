const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { TaskExecutionError } = require('../../src/common/errors');
const { logger } = require('../../src/common/logger');
const { createMailer } = require('../../src/infra/mailer');
const {
  InMemoryScheduleRepository,
} = require('../../src/modules/schedules/infra/in-memory-schedule.repository');
const { createHandlerRegistry } = require('../../src/modules/scheduler/handlers');

describe('Task Handlers (FILE_READ, FILE_IMPORT, FORM_FILL, EMAIL)', () => {
  let tempDir;
  let repository;
  let handlers;

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sched-handlers-'));
    await fs.writeFile(
      path.join(tempDir, 'hello.txt'),
      'Hello World\nSecond line\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'people.csv'),
      'id,name,role\n1,"Van, Cong Bang",Dev\n2,Binh,QA\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'items.json'),
      JSON.stringify([{ sku: 'A1', qty: 3 }]),
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'template.json'),
      JSON.stringify({
        greeting: 'Hi {{user.name}}',
        active: '{{user.active}}',
        env: '{{env}}',
      }),
      'utf8'
    );
  });

  afterAll(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  beforeEach(() => {
    repository = new InMemoryScheduleRepository();
    const mailer = createMailer({ mode: 'mock', from: 'test@example.local' });
    handlers = createHandlerRegistry({
      allowedDataDir: tempDir,
      repository,
      mailer,
    });
  });

  test('FILE_READ returns metadata & preview and blocks path traversal', async () => {
    const result = await handlers.FILE_READ.execute(
      {
        id: 't1',
        payload: { filePath: 'hello.txt', encoding: 'utf8', maxPreviewChars: 11 },
      },
      { executionId: 'e1', correlationId: 'c1', logger }
    );

    expect(result.fileName).toBe('hello.txt');
    expect(result.lineCount).toBe(3);
    expect(result.wordCount).toBe(4);
    expect(result.truncated).toBe(true);
    expect(result.preview).toBe('Hello World');
    expect(result.sha256).toHaveLength(64);

    await expect(
      handlers.FILE_READ.execute(
        { id: 't2', payload: { filePath: '../../etc/passwd' } },
        { executionId: 'e2', correlationId: 'c2', logger }
      )
    ).rejects.toThrow(TaskExecutionError);
  });

  test('FILE_IMPORT imports CSV + JSON and reports partial failures when continueOnError=true', async () => {
    const report = await handlers.FILE_IMPORT.execute(
      {
        id: 't-imp',
        payload: {
          files: ['people.csv', 'items.json', 'missing.csv'],
          continueOnError: true,
        },
      },
      { executionId: 'e-imp', correlationId: 'c-imp', logger }
    );

    expect(report.totalFiles).toBe(3);
    expect(report.succeededFiles).toBe(2);
    expect(report.failedFiles).toBe(1);
    expect(report.totalRecordsImported).toBe(3);
    expect(repository.importedRecords).toHaveLength(3);
    expect(repository.importedRecords[0].data.name).toBe('Van, Cong Bang');

    await expect(
      handlers.FILE_IMPORT.execute(
        {
          id: 't-imp-fail',
          payload: {
            files: ['missing1.csv', 'missing2.json'],
            continueOnError: true,
          },
        },
        { executionId: 'e-imp-2', correlationId: 'c-imp-2', logger }
      )
    ).rejects.toThrow(TaskExecutionError);
  });

  test('FORM_FILL fills templatePath, preserves native types, enforces strict, and writes outputFile', async () => {
    const res = await handlers.FORM_FILL.execute(
      {
        id: 't-form',
        payload: {
          templatePath: 'template.json',
          data: { user: { name: 'Linh', active: true } },
          defaults: { env: 'staging' },
          strict: true,
          outputFile: 'out/filled.json',
        },
      },
      { executionId: 'e-form', correlationId: 'c-form', logger }
    );

    expect(res.filledData).toEqual({
      greeting: 'Hi Linh',
      active: true,
      env: 'staging',
    });
    expect(res.missingFields).toEqual([]);
    const written = JSON.parse(
      await fs.readFile(path.join(tempDir, 'out/filled.json'), 'utf8')
    );
    expect(written).toEqual(res.filledData);

    await expect(
      handlers.FORM_FILL.execute(
        {
          id: 't-form-missing',
          payload: {
            template: { requiredField: '{{missing.key}}' },
            data: {},
            strict: true,
          },
        },
        { executionId: 'e-form-2', correlationId: 'c-form-2', logger }
      )
    ).rejects.toThrow(TaskExecutionError);
  });

  test('EMAIL sends email and logs both sent and failed deliveries in email_logs', async () => {
    const sent = await handlers.EMAIL.execute(
      {
        id: 't-mail',
        payload: {
          recipients: ['alice@example.local'],
          subject: 'Hello',
          body: 'World',
        },
      },
      { executionId: 'e-mail', correlationId: 'corr-mail-1', logger }
    );

    expect(sent.status).toBe('sent');
    expect(repository.emailLogs).toHaveLength(1);
    expect(repository.emailLogs[0].status).toBe('sent');
    expect(repository.emailLogs[0].correlationId).toBe('corr-mail-1');

    const failingHandlers = createHandlerRegistry({
      allowedDataDir: tempDir,
      repository,
      mailer: {
        async sendMail() {
          throw new Error('SMTP connection refused');
        },
      },
    });

    await expect(
      failingHandlers.EMAIL.execute(
        {
          id: 't-mail-fail',
          payload: {
            recipients: ['bob@example.local'],
            subject: 'Fail',
            body: 'Body',
          },
        },
        { executionId: 'e-mail-2', correlationId: 'corr-mail-2', logger }
      )
    ).rejects.toThrow('SMTP connection refused');

    expect(repository.emailLogs).toHaveLength(2);
    expect(repository.emailLogs[1].status).toBe('failed');
    expect(repository.emailLogs[1].errorMessage).toBe('SMTP connection refused');
  });
});
