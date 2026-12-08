/**
 * ScheduleRepositoryPort defines the persistence contract required by
 * ScheduleService, SchedulerEngine, and task handlers.
 *
 * Implementations:
 *  - PgScheduleRepository (PostgreSQL production adapter)
 *  - InMemoryScheduleRepository (fast deterministic adapter for unit tests)
 *
 * Required methods:
 *  - createTask(taskEntity) -> Promise<{ task, created }>
 *  - findById(id) -> Promise<task | null>
 *  - findByIdempotencyKey(key) -> Promise<task | null>
 *  - listTasks(filters) -> Promise<{ items, total }>
 *  - updateStatus(id, nextStatus, extraFields?) -> Promise<task | null>
 *  - claimDueTasks(limit, workerId) -> Promise<task[]>
 *  - recoverStaleLocks(graceMs) -> Promise<number>
 *  - createExecution(executionEntity) -> Promise<execution>
 *  - completeExecution(executionId, updates) -> Promise<execution | null>
 *  - markTaskSucceeded(taskId, updates) -> Promise<task | null>
 *  - markTaskForRetry(taskId, updates) -> Promise<task | null>
 *  - markTaskFailed(taskId, updates) -> Promise<task | null>
 *  - saveImportedRecords(taskId, executionId, sourceFile, records) -> Promise<number>
 *  - saveEmailLog(logEntity) -> Promise<emailLog>
 *  - getExecutionsByTaskId(taskId) -> Promise<execution[]>
 */
module.exports = {};
