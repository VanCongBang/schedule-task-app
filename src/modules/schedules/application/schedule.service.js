const { ConflictError, NotFoundError } = require('../../../common/errors');
const {
  TASK_SOURCES,
  TASK_STATUSES,
  SCHEDULE_TYPES,
  buildNewTaskEntity,
  canCancel,
  canPause,
  canResume,
  computeNextCronRun,
} = require('../domain/schedule.domain');
const {
  validateCreateSchedule,
  validatePushSchedule,
  validateListSchedulesQuery,
  validateTaskId,
} = require('../schedule.validator');

class ScheduleService {
  constructor({ repository, defaults, logger }) {
    this.repository = repository;
    this.defaults = defaults;
    this.logger = logger;
  }

  extractIdempotencyKey(headers = {}, body = {}) {
    const headerKey =
      headers['idempotency-key'] || headers['Idempotency-Key'];
    if (typeof headerKey === 'string' && headerKey.trim()) {
      return headerKey.trim();
    }
    if (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) {
      return body.idempotencyKey.trim();
    }
    return null;
  }

  async createSchedule(body, headers, correlationId) {
    const validated = validateCreateSchedule(body);
    validated.idempotencyKey =
      this.extractIdempotencyKey(headers, body) || validated.idempotencyKey;

    const entity = buildNewTaskEntity(
      validated,
      this.defaults,
      correlationId,
      TASK_SOURCES.API
    );

    const { task, created } = await this.repository.createTask(entity);

    this.logger.info({
      msg: created
        ? 'Scheduled task created'
        : 'Idempotent replay for scheduled task',
      taskId: task.id,
      type: task.type,
      source: task.source,
      idempotencyKey: task.idempotencyKey,
      correlationId,
    });

    return {
      task,
      created,
      idempotentReplay: !created,
    };
  }

  async pushSchedule(body, headers, correlationId) {
    const validated = validatePushSchedule(body);
    validated.idempotencyKey =
      this.extractIdempotencyKey(headers, body) || validated.idempotencyKey;

    const entity = buildNewTaskEntity(
      validated,
      this.defaults,
      correlationId,
      TASK_SOURCES.PUSH
    );

    const { task, created } = await this.repository.createTask(entity);

    this.logger.info({
      msg: created
        ? 'Push task accepted'
        : 'Idempotent replay for push task',
      taskId: task.id,
      type: task.type,
      source: task.source,
      idempotencyKey: task.idempotencyKey,
      correlationId,
    });

    return {
      task,
      created,
      idempotentReplay: !created,
    };
  }

  async listSchedules(query) {
    const validatedQuery = validateListSchedulesQuery(query);
    const { items, total } = await this.repository.listTasks(validatedQuery);

    return {
      items,
      pagination: {
        page: validatedQuery.page,
        limit: validatedQuery.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / validatedQuery.limit)),
      },
    };
  }

  async getScheduleById(rawId) {
    const id = validateTaskId(rawId);
    const task = await this.repository.findById(id);
    if (!task) {
      throw new NotFoundError(`Schedule task ${id} not found`);
    }

    const executions = await this.repository.getExecutionsByTaskId(id);
    return {
      ...task,
      executions,
    };
  }

  async cancelSchedule(rawId) {
    const id = validateTaskId(rawId);
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundError(`Schedule task ${id} not found`);
    }

    if (!canCancel(existing.status)) {
      throw new ConflictError(
        `Cannot cancel task in '${existing.status}' status`,
        { id, status: existing.status },
        'INVALID_STATE_TRANSITION'
      );
    }

    const updated = await this.repository.updateStatus(
      id,
      TASK_STATUSES.CANCELLED,
      {
        nextRunAt: null,
        allowedStatuses: [
          TASK_STATUSES.PENDING,
          TASK_STATUSES.RETRYING,
          TASK_STATUSES.PAUSED,
        ],
      }
    );

    if (!updated) {
      throw new ConflictError(
        'Task status changed concurrently and could not be cancelled',
        { id },
        'INVALID_STATE_TRANSITION'
      );
    }

    this.logger.info({ msg: 'Schedule task cancelled', taskId: id });
    return updated;
  }

  async pauseSchedule(rawId) {
    const id = validateTaskId(rawId);
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundError(`Schedule task ${id} not found`);
    }

    if (!canPause(existing.status)) {
      throw new ConflictError(
        `Cannot pause task in '${existing.status}' status`,
        { id, status: existing.status },
        'INVALID_STATE_TRANSITION'
      );
    }

    const updated = await this.repository.updateStatus(id, TASK_STATUSES.PAUSED, {
      allowedStatuses: [TASK_STATUSES.PENDING, TASK_STATUSES.RETRYING],
    });

    if (!updated) {
      throw new ConflictError(
        'Task status changed concurrently and could not be paused',
        { id },
        'INVALID_STATE_TRANSITION'
      );
    }

    this.logger.info({ msg: 'Schedule task paused', taskId: id });
    return updated;
  }

  async resumeSchedule(rawId) {
    const id = validateTaskId(rawId);
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundError(`Schedule task ${id} not found`);
    }

    if (!canResume(existing.status)) {
      throw new ConflictError(
        `Cannot resume task in '${existing.status}' status`,
        { id, status: existing.status },
        'INVALID_STATE_TRANSITION'
      );
    }

    const now = new Date();
    let nextRunAt = existing.nextRunAt ? new Date(existing.nextRunAt) : now;

    if (existing.scheduleType === SCHEDULE_TYPES.CRON && existing.cronExpr) {
      if (nextRunAt <= now) {
        nextRunAt = computeNextCronRun(existing.cronExpr, now, existing.timezone);
      }
    } else if (nextRunAt < now) {
      nextRunAt = now;
    }

    const updated = await this.repository.updateStatus(
      id,
      TASK_STATUSES.PENDING,
      {
        nextRunAt,
        allowedStatuses: [TASK_STATUSES.PAUSED],
      }
    );

    if (!updated) {
      throw new ConflictError(
        'Task status changed concurrently and could not be resumed',
        { id },
        'INVALID_STATE_TRANSITION'
      );
    }

    this.logger.info({ msg: 'Schedule task resumed', taskId: id });
    return updated;
  }
}

module.exports = {
  ScheduleService,
};
