const { z } = require('zod');
const { ValidationError } = require('../../common/errors');
const {
  TASK_STATUSES,
  TASK_TYPES,
  TASK_SOURCES,
  isValidCronExpression,
  isValidTimezone,
} = require('./domain/schedule.domain');

const fileReadPayloadSchema = z
  .object({
    filePath: z.string().trim().min(1, 'filePath is required'),
    encoding: z.enum(['utf8', 'ascii', 'latin1']).default('utf8'),
    maxPreviewChars: z.number().int().min(1).max(10000).default(500),
  })
  .strict();

const fileImportItemSchema = z.union([
  z.string().trim().min(1, 'file path must not be empty'),
  z
    .object({
      path: z.string().trim().min(1, 'file path is required'),
      format: z.enum(['csv', 'json', 'ndjson']).optional(),
    })
    .strict(),
]);

const fileImportPayloadSchema = z
  .object({
    files: z.array(fileImportItemSchema).min(1, 'files must contain at least 1 item').max(50),
    continueOnError: z.boolean().default(true),
  })
  .strict();

const formFillPayloadSchema = z
  .object({
    template: z.record(z.any()).optional(),
    templatePath: z.string().trim().min(1).optional(),
    data: z.record(z.any()),
    defaults: z.record(z.any()).optional(),
    strict: z.boolean().default(true),
    outputFile: z.string().trim().min(1).optional(),
  })
  .strict()
  .refine((val) => Boolean(val.template || val.templatePath), {
    message: 'Either template or templatePath is required for FORM_FILL',
    path: ['template'],
  });

const emailPayloadSchema = z
  .object({
    recipients: z
      .array(z.string().trim().email('Invalid recipient email'))
      .min(1, 'At least one recipient is required')
      .max(50),
    cc: z.array(z.string().trim().email('Invalid cc email')).optional(),
    bcc: z.array(z.string().trim().email('Invalid bcc email')).optional(),
    subject: z.string().trim().min(1, 'subject is required').max(255),
    body: z.string().min(1, 'body is required'),
    isHtml: z.boolean().default(false),
    from: z.string().trim().email('Invalid sender email').optional(),
  })
  .strict();

const payloadSchemasByType = {
  [TASK_TYPES.FILE_READ]: fileReadPayloadSchema,
  [TASK_TYPES.FILE_IMPORT]: fileImportPayloadSchema,
  [TASK_TYPES.FORM_FILL]: formFillPayloadSchema,
  [TASK_TYPES.EMAIL]: emailPayloadSchema,
};

const baseTaskSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  type: z.enum([
    TASK_TYPES.FILE_READ,
    TASK_TYPES.FILE_IMPORT,
    TASK_TYPES.FORM_FILL,
    TASK_TYPES.EMAIL,
  ]),
  payload: z.record(z.any(), {
    required_error: 'payload is required',
    invalid_type_error: 'payload must be an object',
  }),
  scheduleAt: z
    .string()
    .datetime({ offset: true, message: 'scheduleAt must be a valid ISO-8601 datetime with timezone offset or Z' })
    .optional(),
  cronExpr: z.string().trim().min(1).max(128).optional(),
  timezone: z.string().trim().min(1).max(64).default('UTC'),
  idempotencyKey: z.string().trim().min(1).max(255).optional(),
  maxRetries: z.number().int().min(0).max(10).optional(),
  retryDelayMs: z.number().int().min(100).max(300000).optional(),
  timeoutMs: z.number().int().min(100).max(300000).optional(),
});

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.join('.') || 'body',
    message: issue.message,
  }));
}

function validateTaskRequest(rawBody, { requireSchedule }) {
  const body = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody) ? rawBody : {};
  const baseResult = baseTaskSchema.safeParse(body);

  if (!baseResult.success) {
    throw new ValidationError(
      'Invalid schedule request',
      formatZodIssues(baseResult.error.issues)
    );
  }

  const value = baseResult.data;
  const errors = [];

  if (!isValidTimezone(value.timezone)) {
    errors.push({ path: 'timezone', message: `Invalid timezone: ${value.timezone}` });
  }

  const hasScheduleAt = Boolean(value.scheduleAt);
  const hasCronExpr = Boolean(value.cronExpr);

  if (requireSchedule && !hasScheduleAt && !hasCronExpr) {
    errors.push({
      path: 'scheduleAt',
      message: 'Either scheduleAt or cronExpr is required',
    });
  }

  if (hasScheduleAt && hasCronExpr) {
    errors.push({
      path: 'cronExpr',
      message: 'Provide either scheduleAt or cronExpr, not both',
    });
  }

  if (hasCronExpr && !isValidCronExpression(value.cronExpr, value.timezone)) {
    errors.push({
      path: 'cronExpr',
      message: `Invalid cron expression: ${value.cronExpr}`,
    });
  }

  const payloadSchema = payloadSchemasByType[value.type];
  const payloadResult = payloadSchema.safeParse(value.payload);
  if (!payloadResult.success) {
    for (const issue of payloadResult.error.issues) {
      errors.push({
        path: ['payload', ...issue.path].join('.'),
        message: issue.message,
      });
    }
  }

  if (errors.length > 0) {
    throw new ValidationError('Invalid schedule payload', errors);
  }

  return {
    ...value,
    payload: payloadResult.data,
  };
}

function validateCreateSchedule(body) {
  return validateTaskRequest(body, { requireSchedule: true });
}

function validatePushSchedule(body) {
  return validateTaskRequest(body, { requireSchedule: false });
}

const listQuerySchema = z.object({
  status: z
    .enum(Object.values(TASK_STATUSES))
    .optional(),
  type: z
    .enum(Object.values(TASK_TYPES))
    .optional(),
  source: z
    .enum(Object.values(TASK_SOURCES))
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z
    .enum(['createdAt', 'nextRunAt', 'updatedAt', 'status'])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

function validateListSchedulesQuery(query = {}) {
  const result = listQuerySchema.safeParse(query);
  if (!result.success) {
    throw new ValidationError(
      'Invalid query parameters',
      formatZodIssues(result.error.issues)
    );
  }
  return result.data;
}

const uuidSchema = z.string().uuid('Task id must be a valid UUID');

function validateTaskId(id) {
  const result = uuidSchema.safeParse(id);
  if (!result.success) {
    throw new ValidationError(
      'Invalid task id',
      formatZodIssues(result.error.issues)
    );
  }
  return result.data;
}

module.exports = {
  validateCreateSchedule,
  validatePushSchedule,
  validateListSchedulesQuery,
  validateTaskId,
};
