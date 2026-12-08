const crypto = require('crypto');
const { TASK_STATUSES } = require('../domain/schedule.domain');

function mapTaskRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    payload: row.payload,
    source: row.source,
    idempotencyKey: row.idempotency_key,
    scheduleType: row.schedule_type,
    scheduleAt: row.schedule_at,
    cronExpr: row.cron_expr,
    timezone: row.timezone,
    nextRunAt: row.next_run_at,
    status: row.status,
    maxRetries: row.max_retries,
    retryCount: row.retry_count,
    retryDelayMs: row.retry_delay_ms,
    timeoutMs: row.timeout_ms,
    correlationId: row.correlation_id,
    lockedBy: row.locked_by,
    lockedAt: row.locked_at,
    lastRunAt: row.last_run_at,
    lastResult: row.last_result,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapExecutionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    taskId: row.task_id,
    attempt: row.attempt,
    status: row.status,
    scheduledFor: row.scheduled_for,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    result: row.result,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    correlationId: row.correlation_id,
    workerId: row.worker_id,
  };
}

const SORT_COLUMN_MAP = {
  createdAt: 'created_at',
  nextRunAt: 'next_run_at',
  updatedAt: 'updated_at',
  status: 'status',
};

class PgScheduleRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async createTask(taskEntity) {
    const sql = `
      INSERT INTO scheduled_tasks (
        id, name, type, payload, source, idempotency_key,
        schedule_type, schedule_at, cron_expr, timezone, next_run_at,
        status, max_retries, retry_count, retry_delay_ms, timeout_ms,
        correlation_id, locked_by, locked_at, last_run_at, last_result,
        last_error, created_at, updated_at
      )
      VALUES (
        $1, $2, $3, $4::jsonb, $5, $6,
        $7, $8, $9, $10, $11,
        $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21::jsonb,
        $22, $23, $24
      )
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING *
    `;

    const params = [
      taskEntity.id,
      taskEntity.name,
      taskEntity.type,
      JSON.stringify(taskEntity.payload),
      taskEntity.source,
      taskEntity.idempotencyKey,
      taskEntity.scheduleType,
      taskEntity.scheduleAt,
      taskEntity.cronExpr,
      taskEntity.timezone,
      taskEntity.nextRunAt,
      taskEntity.status,
      taskEntity.maxRetries,
      taskEntity.retryCount,
      taskEntity.retryDelayMs,
      taskEntity.timeoutMs,
      taskEntity.correlationId,
      taskEntity.lockedBy,
      taskEntity.lockedAt,
      taskEntity.lastRunAt,
      taskEntity.lastResult ? JSON.stringify(taskEntity.lastResult) : null,
      taskEntity.lastError,
      taskEntity.createdAt,
      taskEntity.updatedAt,
    ];

    const result = await this.pool.query(sql, params);
    if (result.rowCount > 0) {
      return { task: mapTaskRow(result.rows[0]), created: true };
    }

    const existing = await this.findByIdempotencyKey(taskEntity.idempotencyKey);
    return { task: existing, created: false };
  }

  async findById(id) {
    const result = await this.pool.query(
      'SELECT * FROM scheduled_tasks WHERE id = $1',
      [id]
    );
    return mapTaskRow(result.rows[0]);
  }

  async findByIdempotencyKey(key) {
    if (!key) return null;
    const result = await this.pool.query(
      'SELECT * FROM scheduled_tasks WHERE idempotency_key = $1',
      [key]
    );
    return mapTaskRow(result.rows[0]);
  }

  async listTasks({
    status,
    type,
    source,
    page = 1,
    limit = 20,
    sortBy = 'createdAt',
    sortOrder = 'desc',
  }) {
    const conditions = [];
    const params = [];

    if (status) {
      params.push(status);
      conditions.push(`status = $${params.length}`);
    }
    if (type) {
      params.push(type);
      conditions.push(`type = $${params.length}`);
    }
    if (source) {
      params.push(source);
      conditions.push(`source = $${params.length}`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const sortColumn = SORT_COLUMN_MAP[sortBy] || 'created_at';
    const orderDirection = sortOrder === 'asc' ? 'ASC' : 'DESC';

    const countResult = await this.pool.query(
      `SELECT COUNT(*)::int AS total FROM scheduled_tasks ${whereClause}`,
      params
    );
    const total = countResult.rows[0]?.total || 0;

    const offset = (page - 1) * limit;
    const dataParams = [...params, limit, offset];
    const itemsResult = await this.pool.query(
      `SELECT * FROM scheduled_tasks ${whereClause}
       ORDER BY ${sortColumn} ${orderDirection}, id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      dataParams
    );

    return {
      items: itemsResult.rows.map(mapTaskRow),
      total,
    };
  }

  async updateStatus(id, nextStatus, extra = {}) {
    const sets = ['status = $2', 'updated_at = NOW()'];
    const params = [id, nextStatus];

    if (Object.prototype.hasOwnProperty.call(extra, 'nextRunAt')) {
      params.push(extra.nextRunAt);
      sets.push(`next_run_at = $${params.length}`);
    }

    let whereExtra = '';
    if (Array.isArray(extra.allowedStatuses) && extra.allowedStatuses.length > 0) {
      params.push(extra.allowedStatuses);
      whereExtra = ` AND status = ANY($${params.length}::text[])`;
    }

    const result = await this.pool.query(
      `UPDATE scheduled_tasks SET ${sets.join(', ')} WHERE id = $1${whereExtra} RETURNING *`,
      params
    );

    return mapTaskRow(result.rows[0]);
  }

  async claimDueTasks(limit, workerId) {
    const sql = `
      WITH due AS (
        SELECT id
        FROM scheduled_tasks
        WHERE status IN ('pending', 'retrying')
          AND next_run_at IS NOT NULL
          AND next_run_at <= NOW()
        ORDER BY next_run_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT $1
      )
      UPDATE scheduled_tasks AS t
      SET status = $2,
          locked_by = $3,
          locked_at = NOW(),
          updated_at = NOW()
      FROM due
      WHERE t.id = due.id
      RETURNING t.*
    `;

    const result = await this.pool.query(sql, [
      limit,
      TASK_STATUSES.RUNNING,
      workerId,
    ]);
    return result.rows.map(mapTaskRow);
  }

  async recoverStaleLocks(graceMs) {
    const sql = `
      UPDATE scheduled_tasks
      SET status = CASE
            WHEN retry_count < max_retries THEN $1
            ELSE $2
          END,
          retry_count = CASE
            WHEN retry_count < max_retries THEN retry_count + 1
            ELSE retry_count
          END,
          next_run_at = CASE
            WHEN retry_count < max_retries THEN NOW()
            ELSE NULL
          END,
          locked_by = NULL,
          locked_at = NULL,
          last_error = 'Recovered from stale worker lock',
          updated_at = NOW()
      WHERE status = $3
        AND locked_at IS NOT NULL
        AND locked_at < NOW() - ((timeout_ms::bigint + $4::bigint) * INTERVAL '1 millisecond')
    `;

    const result = await this.pool.query(sql, [
      TASK_STATUSES.RETRYING,
      TASK_STATUSES.FAILED,
      TASK_STATUSES.RUNNING,
      graceMs,
    ]);
    return result.rowCount;
  }

  async createExecution(execution) {
    const sql = `
      INSERT INTO task_executions (
        id, task_id, attempt, status, scheduled_for, started_at,
        correlation_id, worker_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `;

    const result = await this.pool.query(sql, [
      execution.id || crypto.randomUUID(),
      execution.taskId,
      execution.attempt,
      execution.status,
      execution.scheduledFor,
      execution.startedAt,
      execution.correlationId,
      execution.workerId,
    ]);
    return mapExecutionRow(result.rows[0]);
  }

  async completeExecution(executionId, updates) {
    const sql = `
      UPDATE task_executions
      SET status = $2,
          finished_at = $3,
          duration_ms = $4,
          result = $5::jsonb,
          error_code = $6,
          error_message = $7
      WHERE id = $1
      RETURNING *
    `;

    const result = await this.pool.query(sql, [
      executionId,
      updates.status,
      updates.finishedAt,
      updates.durationMs,
      updates.result !== undefined && updates.result !== null
        ? JSON.stringify(updates.result)
        : null,
      updates.errorCode || null,
      updates.errorMessage || null,
    ]);
    return mapExecutionRow(result.rows[0]);
  }

  async markTaskSucceeded(taskId, { nextStatus, nextRunAt, lastRunAt, lastResult }) {
    const sql = `
      UPDATE scheduled_tasks
      SET status = $2,
          next_run_at = $3,
          retry_count = 0,
          locked_by = NULL,
          locked_at = NULL,
          last_run_at = $4,
          last_result = $5::jsonb,
          last_error = NULL,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;

    const result = await this.pool.query(sql, [
      taskId,
      nextStatus,
      nextRunAt || null,
      lastRunAt,
      lastResult !== undefined && lastResult !== null
        ? JSON.stringify(lastResult)
        : null,
    ]);
    return mapTaskRow(result.rows[0]);
  }

  async markTaskForRetry(taskId, { retryCount, nextRunAt, lastRunAt, lastError }) {
    const sql = `
      UPDATE scheduled_tasks
      SET status = $2,
          retry_count = $3,
          next_run_at = $4,
          locked_by = NULL,
          locked_at = NULL,
          last_run_at = $5,
          last_error = $6,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;

    const result = await this.pool.query(sql, [
      taskId,
      TASK_STATUSES.RETRYING,
      retryCount,
      nextRunAt,
      lastRunAt,
      lastError,
    ]);
    return mapTaskRow(result.rows[0]);
  }

  async markTaskFailed(taskId, { retryCount, lastRunAt, lastError, lastResult = null }) {
    const sql = `
      UPDATE scheduled_tasks
      SET status = $2,
          retry_count = $3,
          next_run_at = NULL,
          locked_by = NULL,
          locked_at = NULL,
          last_run_at = $4,
          last_result = $5::jsonb,
          last_error = $6,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;

    const result = await this.pool.query(sql, [
      taskId,
      TASK_STATUSES.FAILED,
      retryCount,
      lastRunAt,
      lastResult !== null ? JSON.stringify(lastResult) : null,
      lastError,
    ]);
    return mapTaskRow(result.rows[0]);
  }

  async saveImportedRecords(taskId, executionId, sourceFile, records) {
    if (!records.length) return 0;

    const values = [];
    const params = [];
    let idx = 1;

    for (let i = 0; i < records.length; i += 1) {
      values.push(
        `($${idx}, $${idx + 1}, $${idx + 2}, $${idx + 3}, $${idx + 4}, $${idx + 5}::jsonb)`
      );
      params.push(
        crypto.randomUUID(),
        taskId,
        executionId,
        sourceFile,
        i,
        JSON.stringify(records[i])
      );
      idx += 6;
    }

    const sql = `
      INSERT INTO imported_records (id, task_id, execution_id, source_file, row_index, data)
      VALUES ${values.join(', ')}
    `;
    await this.pool.query(sql, params);
    return records.length;
  }

  async saveEmailLog(logEntity) {
    const sql = `
      INSERT INTO email_logs (
        id, task_id, execution_id, recipients, subject, status,
        provider_message_id, error_message, correlation_id, sent_at
      )
      VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `;

    const result = await this.pool.query(sql, [
      logEntity.id || crypto.randomUUID(),
      logEntity.taskId,
      logEntity.executionId,
      JSON.stringify(logEntity.recipients),
      logEntity.subject,
      logEntity.status,
      logEntity.providerMessageId || null,
      logEntity.errorMessage || null,
      logEntity.correlationId || null,
      logEntity.sentAt || new Date(),
    ]);
    return result.rows[0];
  }

  async getExecutionsByTaskId(taskId) {
    const result = await this.pool.query(
      `SELECT * FROM task_executions WHERE task_id = $1 ORDER BY started_at DESC, attempt DESC`,
      [taskId]
    );
    return result.rows.map(mapExecutionRow);
  }
}

module.exports = {
  PgScheduleRepository,
};
