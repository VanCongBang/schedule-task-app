const crypto = require('crypto');
const { TASK_STATUSES } = require('../domain/schedule.domain');

class InMemoryScheduleRepository {
  constructor() {
    this.tasks = new Map();
    this.idempotencyIndex = new Map();
    this.executions = [];
    this.importedRecords = [];
    this.emailLogs = [];
  }

  async createTask(taskEntity) {
    if (
      taskEntity.idempotencyKey &&
      this.idempotencyIndex.has(taskEntity.idempotencyKey)
    ) {
      const existingId = this.idempotencyIndex.get(taskEntity.idempotencyKey);
      return { task: structuredClone(this.tasks.get(existingId)), created: false };
    }

    const stored = structuredClone(taskEntity);
    this.tasks.set(stored.id, stored);
    if (stored.idempotencyKey) {
      this.idempotencyIndex.set(stored.idempotencyKey, stored.id);
    }

    return { task: structuredClone(stored), created: true };
  }

  async findById(id) {
    const task = this.tasks.get(id);
    return task ? structuredClone(task) : null;
  }

  async findByIdempotencyKey(key) {
    if (!key) return null;
    const id = this.idempotencyIndex.get(key);
    return id ? this.findById(id) : null;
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
    let items = Array.from(this.tasks.values());

    if (status) items = items.filter((t) => t.status === status);
    if (type) items = items.filter((t) => t.type === type);
    if (source) items = items.filter((t) => t.source === source);

    items.sort((a, b) => {
      const av = a[sortBy] instanceof Date ? a[sortBy].getTime() : String(a[sortBy] || '');
      const bv = b[sortBy] instanceof Date ? b[sortBy].getTime() : String(b[sortBy] || '');
      if (av === bv) return a.id.localeCompare(b.id);
      return sortOrder === 'asc' ? (av > bv ? 1 : -1) : (av < bv ? 1 : -1);
    });

    const total = items.length;
    const start = (page - 1) * limit;
    const paged = items.slice(start, start + limit).map((t) => structuredClone(t));

    return { items: paged, total };
  }

  async updateStatus(id, nextStatus, extra = {}) {
    const task = this.tasks.get(id);
    if (!task) return null;

    if (
      Array.isArray(extra.allowedStatuses) &&
      !extra.allowedStatuses.includes(task.status)
    ) {
      return null;
    }

    task.status = nextStatus;
    if (Object.prototype.hasOwnProperty.call(extra, 'nextRunAt')) {
      task.nextRunAt = extra.nextRunAt;
    }
    task.updatedAt = new Date();
    return structuredClone(task);
  }

  async claimDueTasks(limit, workerId) {
    const now = Date.now();
    const due = Array.from(this.tasks.values())
      .filter(
        (t) =>
          (t.status === TASK_STATUSES.PENDING ||
            t.status === TASK_STATUSES.RETRYING) &&
          t.nextRunAt &&
          new Date(t.nextRunAt).getTime() <= now
      )
      .sort((a, b) => new Date(a.nextRunAt) - new Date(b.nextRunAt))
      .slice(0, limit);

    const claimed = [];
    for (const task of due) {
      task.status = TASK_STATUSES.RUNNING;
      task.lockedBy = workerId;
      task.lockedAt = new Date();
      task.updatedAt = new Date();
      claimed.push(structuredClone(task));
    }

    return claimed;
  }

  async recoverStaleLocks(graceMs) {
    const now = Date.now();
    let recovered = 0;

    for (const task of this.tasks.values()) {
      if (task.status !== TASK_STATUSES.RUNNING || !task.lockedAt) continue;
      const staleAfter =
        new Date(task.lockedAt).getTime() + task.timeoutMs + graceMs;
      if (now > staleAfter) {
        if (task.retryCount < task.maxRetries) {
          task.status = TASK_STATUSES.RETRYING;
          task.retryCount += 1;
          task.nextRunAt = new Date();
        } else {
          task.status = TASK_STATUSES.FAILED;
          task.nextRunAt = null;
        }
        task.lockedBy = null;
        task.lockedAt = null;
        task.lastError = 'Recovered from stale worker lock';
        task.updatedAt = new Date();
        recovered += 1;
      }
    }

    return recovered;
  }

  async createExecution(execution) {
    const record = {
      id: execution.id || crypto.randomUUID(),
      taskId: execution.taskId,
      attempt: execution.attempt,
      status: execution.status,
      scheduledFor: execution.scheduledFor || null,
      startedAt: execution.startedAt || new Date(),
      finishedAt: null,
      durationMs: null,
      result: null,
      errorCode: null,
      errorMessage: null,
      correlationId: execution.correlationId || null,
      workerId: execution.workerId || null,
    };
    this.executions.push(record);
    return structuredClone(record);
  }

  async completeExecution(executionId, updates) {
    const record = this.executions.find((e) => e.id === executionId);
    if (!record) return null;

    record.status = updates.status;
    record.finishedAt = updates.finishedAt;
    record.durationMs = updates.durationMs;
    record.result = updates.result !== undefined ? updates.result : null;
    record.errorCode = updates.errorCode || null;
    record.errorMessage = updates.errorMessage || null;
    return structuredClone(record);
  }

  async markTaskSucceeded(taskId, { nextStatus, nextRunAt, lastRunAt, lastResult }) {
    const task = this.tasks.get(taskId);
    if (!task) return null;
    task.status = nextStatus;
    task.nextRunAt = nextRunAt || null;
    task.retryCount = 0;
    task.lockedBy = null;
    task.lockedAt = null;
    task.lastRunAt = lastRunAt;
    task.lastResult = lastResult !== undefined ? lastResult : null;
    task.lastError = null;
    task.updatedAt = new Date();
    return structuredClone(task);
  }

  async markTaskForRetry(taskId, { retryCount, nextRunAt, lastRunAt, lastError }) {
    const task = this.tasks.get(taskId);
    if (!task) return null;
    task.status = TASK_STATUSES.RETRYING;
    task.retryCount = retryCount;
    task.nextRunAt = nextRunAt;
    task.lockedBy = null;
    task.lockedAt = null;
    task.lastRunAt = lastRunAt;
    task.lastError = lastError;
    task.updatedAt = new Date();
    return structuredClone(task);
  }

  async markTaskFailed(taskId, { retryCount, lastRunAt, lastError, lastResult = null }) {
    const task = this.tasks.get(taskId);
    if (!task) return null;
    task.status = TASK_STATUSES.FAILED;
    task.retryCount = retryCount;
    task.nextRunAt = null;
    task.lockedBy = null;
    task.lockedAt = null;
    task.lastRunAt = lastRunAt;
    task.lastResult = lastResult;
    task.lastError = lastError;
    task.updatedAt = new Date();
    return structuredClone(task);
  }

  async saveImportedRecords(taskId, executionId, sourceFile, records) {
    records.forEach((data, rowIndex) => {
      this.importedRecords.push({
        id: crypto.randomUUID(),
        taskId,
        executionId,
        sourceFile,
        rowIndex,
        data: structuredClone(data),
        createdAt: new Date(),
      });
    });
    return records.length;
  }

  async saveEmailLog(logEntity) {
    const record = {
      id: logEntity.id || crypto.randomUUID(),
      ...structuredClone(logEntity),
      sentAt: logEntity.sentAt || new Date(),
    };
    this.emailLogs.push(record);
    return structuredClone(record);
  }

  async getExecutionsByTaskId(taskId) {
    return this.executions
      .filter((e) => e.taskId === taskId)
      .sort((a, b) => {
        const diff = new Date(b.startedAt) - new Date(a.startedAt);
        return diff !== 0 ? diff : b.attempt - a.attempt;
      })
      .map((e) => structuredClone(e));
  }
}

module.exports = {
  InMemoryScheduleRepository,
};
