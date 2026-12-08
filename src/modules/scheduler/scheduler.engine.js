const crypto = require('crypto');
const { runWithCorrelationId } = require('../../common/correlation-middleware');
const { withTimeout, calculateBackoffDelay } = require('../../common/resilience');
const { TaskExecutionError } = require('../../common/errors');
const {
  TASK_STATUSES,
  SCHEDULE_TYPES,
  computeNextCronRun,
} = require('../schedules/domain/schedule.domain');

function createSchedulerEngine({ repository, handlers, config, logger }) {
  let timer = null;
  let running = false;
  let ticking = false;
  const activeJobs = new Set();

  async function executeTask(task) {
    const correlationId = task.correlationId || crypto.randomUUID();

    return runWithCorrelationId(correlationId, async () => {
      const executionId = crypto.randomUUID();
      const attempt = (task.retryCount || 0) + 1;
      const scheduledFor = task.nextRunAt ? new Date(task.nextRunAt) : null;
      const startedAt = new Date();
      const jobLogger = logger.child({
        correlationId,
        taskId: task.id,
        executionId,
        taskType: task.type,
        attempt,
      });

      await repository.createExecution({
        id: executionId,
        taskId: task.id,
        attempt,
        status: 'running',
        scheduledFor,
        startedAt,
        correlationId,
        workerId: config.scheduler.workerId,
      });

      jobLogger.info({
        msg: 'Task execution started',
        scheduledFor: scheduledFor ? scheduledFor.toISOString() : null,
        startedAt: startedAt.toISOString(),
        timeoutMs: task.timeoutMs,
      });

      const handler = handlers[task.type];

      try {
        if (!handler) {
          throw new TaskExecutionError(
            'UNSUPPORTED_TASK_TYPE',
            `No handler registered for task type ${task.type}`
          );
        }

        const result = await withTimeout(
          (signal) =>
            handler.execute(task, {
              executionId,
              correlationId,
              signal,
              logger: jobLogger,
            }),
          task.timeoutMs,
          `Task ${task.id} (${task.type})`
        );

        const finishedAt = new Date();
        const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());

        await repository.completeExecution(executionId, {
          status: 'success',
          finishedAt,
          durationMs,
          result,
        });

        const isCron = task.scheduleType === SCHEDULE_TYPES.CRON && task.cronExpr;
        const nextStatus = isCron ? TASK_STATUSES.PENDING : TASK_STATUSES.SUCCESS;
        const nextRunAt = isCron
          ? computeNextCronRun(task.cronExpr, finishedAt, task.timezone)
          : null;

        await repository.markTaskSucceeded(task.id, {
          nextStatus,
          nextRunAt,
          lastRunAt: finishedAt,
          lastResult: result,
        });

        jobLogger.info({
          msg: 'Task execution succeeded',
          finishedAt: finishedAt.toISOString(),
          durationMs,
          nextStatus,
          nextRunAt: nextRunAt ? nextRunAt.toISOString() : null,
        });
      } catch (err) {
        const finishedAt = new Date();
        const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
        const errorCode = err.code || 'TASK_EXECUTION_ERROR';
        const errorMessage = err.message || 'Unknown task execution error';

        await repository.completeExecution(executionId, {
          status: 'failed',
          finishedAt,
          durationMs,
          result: err.details || null,
          errorCode,
          errorMessage,
        });

        if (attempt <= (task.maxRetries || 0)) {
          const delayMs = calculateBackoffDelay(
            attempt,
            task.retryDelayMs || config.defaults.retryDelayMs,
            config.defaults.retryMaxDelayMs
          );
          const nextRetryAt = new Date(finishedAt.getTime() + delayMs);

          await repository.markTaskForRetry(task.id, {
            retryCount: attempt,
            nextRunAt: nextRetryAt,
            lastRunAt: finishedAt,
            lastError: errorMessage,
          });

          jobLogger.warn({
            msg: 'Task execution failed, scheduled for retry',
            errorCode,
            errorMessage,
            durationMs,
            retryDelayMs: delayMs,
            nextRunAt: nextRetryAt.toISOString(),
          });
        } else {
          await repository.markTaskFailed(task.id, {
            retryCount: attempt,
            lastRunAt: finishedAt,
            lastError: errorMessage,
            lastResult: err.details || null,
          });

          jobLogger.error({
            msg: 'Task execution permanently failed after exhausting retries',
            errorCode,
            errorMessage,
            durationMs,
            attempts: attempt,
          });
        }
      }
    });
  }

  async function tick() {
    if (ticking) return 0;
    ticking = true;

    try {
      const recovered = await repository.recoverStaleLocks(
        config.scheduler.staleLockGraceMs
      );
      if (recovered > 0) {
        logger.warn({ msg: 'Recovered stale task locks', count: recovered });
      }

      const availableSlots = config.scheduler.maxConcurrency - activeJobs.size;
      if (availableSlots <= 0) {
        return 0;
      }

      const limit = Math.min(config.scheduler.batchSize, availableSlots);
      const claimedTasks = await repository.claimDueTasks(
        limit,
        config.scheduler.workerId
      );

      for (const task of claimedTasks) {
        const jobPromise = executeTask(task)
          .catch((err) => {
            logger.error({
              msg: 'Unexpected scheduler execution error',
              taskId: task.id,
              err,
            });
          })
          .finally(() => {
            activeJobs.delete(jobPromise);
          });

        activeJobs.add(jobPromise);
      }

      return claimedTasks.length;
    } catch (err) {
      logger.error({ msg: 'Scheduler tick error', err });
      return 0;
    } finally {
      ticking = false;
    }
  }

  async function waitForActiveJobs() {
    if (activeJobs.size === 0) return;
    await Promise.allSettled(Array.from(activeJobs));
  }

  function start() {
    if (running) return;
    running = true;
    logger.info({
      msg: 'Scheduler engine started',
      pollIntervalMs: config.scheduler.pollIntervalMs,
      batchSize: config.scheduler.batchSize,
      maxConcurrency: config.scheduler.maxConcurrency,
      workerId: config.scheduler.workerId,
    });

    timer = setInterval(() => {
      if (running) {
        tick();
      }
    }, config.scheduler.pollIntervalMs);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  async function stop() {
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    await waitForActiveJobs();
    logger.info({ msg: 'Scheduler engine stopped cleanly' });
  }

  return {
    start,
    stop,
    tick,
    waitForActiveJobs,
    isRunning: () => running,
    activeJobCount: () => activeJobs.size,
  };
}

module.exports = {
  createSchedulerEngine,
};
