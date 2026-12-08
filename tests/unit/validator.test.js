const { ValidationError } = require('../../src/common/errors');
const {
  validateCreateSchedule,
  validatePushSchedule,
  validateListSchedulesQuery,
  validateTaskId,
} = require('../../src/modules/schedules/schedule.validator');

describe('schedule.validator', () => {
  describe('validateCreateSchedule', () => {
    test('accepts valid FILE_READ schedule with scheduleAt', () => {
      const result = validateCreateSchedule({
        name: 'Read note',
        type: 'FILE_READ',
        scheduleAt: '2026-12-08T15:00:00Z',
        payload: { filePath: 'samples/sample-note.txt' },
      });

      expect(result.type).toBe('FILE_READ');
      expect(result.payload.encoding).toBe('utf8');
      expect(result.payload.maxPreviewChars).toBe(500);
    });

    test('accepts valid FILE_IMPORT schedule with cronExpr', () => {
      const result = validateCreateSchedule({
        type: 'FILE_IMPORT',
        cronExpr: '*/5 * * * *',
        payload: {
          files: ['samples/employees.csv', { path: 'samples/departments.json', format: 'json' }],
        },
      });

      expect(result.cronExpr).toBe('*/5 * * * *');
      expect(result.payload.continueOnError).toBe(true);
    });

    test('accepts valid FORM_FILL and EMAIL payloads', () => {
      const formResult = validateCreateSchedule({
        type: 'FORM_FILL',
        scheduleAt: '2026-12-08T15:00:00+07:00',
        payload: {
          template: { hello: '{{name}}' },
          data: { name: 'An' },
        },
      });
      expect(formResult.payload.strict).toBe(true);

      const emailResult = validateCreateSchedule({
        type: 'EMAIL',
        scheduleAt: '2026-12-08T15:00:00Z',
        payload: {
          recipients: ['user@example.local'],
          subject: 'Test',
          body: 'Hello',
        },
      });
      expect(emailResult.payload.isHtml).toBe(false);
    });

    test('rejects when neither scheduleAt nor cronExpr is provided', () => {
      expect(() =>
        validateCreateSchedule({
          type: 'FILE_READ',
          payload: { filePath: 'samples/sample-note.txt' },
        })
      ).toThrow(ValidationError);
    });

    test('rejects when both scheduleAt and cronExpr are provided', () => {
      expect(() =>
        validateCreateSchedule({
          type: 'FILE_READ',
          scheduleAt: '2026-12-08T15:00:00Z',
          cronExpr: '*/5 * * * *',
          payload: { filePath: 'samples/sample-note.txt' },
        })
      ).toThrow(ValidationError);
    });

    test('rejects invalid cronExpr and invalid task payload', () => {
      expect(() =>
        validateCreateSchedule({
          type: 'FILE_READ',
          cronExpr: 'not a cron',
          payload: { filePath: 'samples/sample-note.txt' },
        })
      ).toThrow(ValidationError);

      expect(() =>
        validateCreateSchedule({
          type: 'EMAIL',
          scheduleAt: '2026-12-08T15:00:00Z',
          payload: {
            recipients: ['not-an-email'],
            subject: '',
            body: 'Body',
          },
        })
      ).toThrow(ValidationError);

      expect(() =>
        validateCreateSchedule({
          type: 'FORM_FILL',
          scheduleAt: '2026-12-08T15:00:00Z',
          payload: { data: { a: 1 } },
        })
      ).toThrow(ValidationError);
    });
  });

  describe('validatePushSchedule', () => {
    test('allows omitting both scheduleAt and cronExpr for immediate execution', () => {
      const result = validatePushSchedule({
        type: 'EMAIL',
        payload: {
          recipients: ['a@example.local'],
          subject: 'Now',
          body: 'Run now',
        },
      });

      expect(result.scheduleAt).toBeUndefined();
      expect(result.cronExpr).toBeUndefined();
    });

    test('rejects when both scheduleAt and cronExpr are provided', () => {
      expect(() =>
        validatePushSchedule({
          type: 'FILE_READ',
          scheduleAt: '2026-12-08T15:00:00Z',
          cronExpr: '* * * * *',
          payload: { filePath: 'samples/sample-note.txt' },
        })
      ).toThrow(ValidationError);
    });
  });

  describe('validateListSchedulesQuery & validateTaskId', () => {
    test('parses defaults and validates UUID', () => {
      const q = validateListSchedulesQuery({ page: '2', limit: '10', status: 'pending' });
      expect(q.page).toBe(2);
      expect(q.limit).toBe(10);
      expect(q.status).toBe('pending');

      const validId = '550e8400-e29b-41d4-a716-446655440000';
      expect(validateTaskId(validId)).toBe(validId);
      expect(() => validateTaskId('invalid-id')).toThrow(ValidationError);
    });
  });
});
