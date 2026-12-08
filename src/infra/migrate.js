const { config } = require('../common/config');
const { logger } = require('../common/logger');
const { createDb, runMigrations, closePool } = require('./db');

async function main() {
  const pool = createDb(config.databaseUrl);
  try {
    await runMigrations(pool);
    logger.info({ msg: 'Migrations completed successfully' });
  } finally {
    await closePool(pool);
  }
}

main().catch((err) => {
  logger.error({ msg: 'Migration failed', err });
  process.exit(1);
});
