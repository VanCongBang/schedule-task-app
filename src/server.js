const fs = require('fs');
const path = require('path');
const { config } = require('./common/config');
const { logger } = require('./common/logger');
const {
  createDb,
  runMigrations,
  checkHealth,
  closePool,
} = require('./infra/db');
const { createMailer } = require('./infra/mailer');
const {
  PgScheduleRepository,
} = require('./modules/schedules/infra/pg-schedule.repository');
const {
  ScheduleService,
} = require('./modules/schedules/application/schedule.service');
const { createHandlerRegistry } = require('./modules/scheduler/handlers');
const { createSchedulerEngine } = require('./modules/scheduler/scheduler.engine');
const { createHealthService } = require('./modules/health/health.service');
const { createApp } = require('./app');

async function startServer() {
  fs.mkdirSync(config.allowedDataDir, { recursive: true });
  fs.mkdirSync(path.join(config.allowedDataDir, 'outputs'), { recursive: true });

  const pool = createDb(config.databaseUrl);
  await runMigrations(pool);

  const repository = new PgScheduleRepository(pool);
  const mailer = createMailer(config.smtp);
  const handlers = createHandlerRegistry({
    allowedDataDir: config.allowedDataDir,
    repository,
    mailer,
  });

  const scheduleService = new ScheduleService({
    repository,
    defaults: config.defaults,
    logger,
  });

  const scheduler = createSchedulerEngine({
    repository,
    handlers,
    config,
    logger,
  });

  const healthService = createHealthService({
    checkDatabase: () => checkHealth(pool),
    scheduler,
    schedulerEnabled: config.scheduler.enabled,
  });

  const app = createApp({ scheduleService, healthService });

  if (config.scheduler.enabled) {
    scheduler.start();
  }

  const server = app.listen(config.port, () => {
    logger.info({
      msg: 'Schedule Task Application listening',
      port: config.port,
      env: config.env,
      allowedDataDir: config.allowedDataDir,
      smtpMode: config.smtp.mode,
    });
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ msg: 'Graceful shutdown initiated', signal });

    server.close(async () => {
      try {
        await scheduler.stop();
        await closePool(pool);
        logger.info({ msg: 'Shutdown completed cleanly' });
        process.exit(0);
      } catch (err) {
        logger.error({ msg: 'Error during shutdown', err });
        process.exit(1);
      }
    });

    setTimeout(() => {
      logger.error({ msg: 'Forced shutdown after timeout' });
      process.exit(1);
    }, 10000).unref();
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error({ msg: 'Unhandled promise rejection', reason });
  });

  process.on('uncaughtException', (err) => {
    logger.error({ msg: 'Uncaught exception', err });
    shutdown('uncaughtException');
  });

  return { app, server, pool, scheduler };
}

if (require.main === module) {
  startServer().catch((err) => {
    logger.error({ msg: 'Failed to start server', err });
    process.exit(1);
  });
}

module.exports = {
  startServer,
};
