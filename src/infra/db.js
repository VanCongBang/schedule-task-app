const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { logger } = require('../common/logger');

function createDb(databaseUrl) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

  pool.on('error', (err) => {
    logger.error({ msg: 'Unexpected PostgreSQL pool error', err });
  });

  return pool;
}

async function runMigrations(pool) {
  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await pool.query(sql);
    logger.info({ msg: 'Applied database migration', file });
  }
}

async function checkHealth(pool) {
  await pool.query('SELECT 1');
  return true;
}

async function closePool(pool) {
  if (pool) {
    await pool.end();
  }
}

module.exports = {
  createDb,
  runMigrations,
  checkHealth,
  closePool,
};
