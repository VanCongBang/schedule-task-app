CREATE TABLE IF NOT EXISTS scheduled_tasks (
  id UUID PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  type VARCHAR(32) NOT NULL,
  payload JSONB NOT NULL,
  source VARCHAR(16) NOT NULL DEFAULT 'API',
  idempotency_key VARCHAR(255) UNIQUE,
  schedule_type VARCHAR(16) NOT NULL,
  schedule_at TIMESTAMPTZ,
  cron_expr VARCHAR(128),
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  next_run_at TIMESTAMPTZ,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  max_retries INT NOT NULL DEFAULT 3,
  retry_count INT NOT NULL DEFAULT 0,
  retry_delay_ms INT NOT NULL DEFAULT 2000,
  timeout_ms INT NOT NULL DEFAULT 10000,
  correlation_id VARCHAR(128),
  locked_by VARCHAR(128),
  locked_at TIMESTAMPTZ,
  last_run_at TIMESTAMPTZ,
  last_result JSONB,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_due
  ON scheduled_tasks (status, next_run_at);

CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_type_status
  ON scheduled_tasks (type, status);

CREATE TABLE IF NOT EXISTS task_executions (
  id UUID PRIMARY KEY,
  task_id UUID NOT NULL REFERENCES scheduled_tasks(id) ON DELETE CASCADE,
  attempt INT NOT NULL,
  status VARCHAR(16) NOT NULL,
  scheduled_for TIMESTAMPTZ,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  duration_ms INT,
  result JSONB,
  error_code VARCHAR(64),
  error_message TEXT,
  correlation_id VARCHAR(128),
  worker_id VARCHAR(128)
);

CREATE INDEX IF NOT EXISTS idx_task_executions_task_id
  ON task_executions (task_id, started_at DESC);

CREATE TABLE IF NOT EXISTS imported_records (
  id UUID PRIMARY KEY,
  task_id UUID NOT NULL REFERENCES scheduled_tasks(id) ON DELETE CASCADE,
  execution_id UUID NOT NULL REFERENCES task_executions(id) ON DELETE CASCADE,
  source_file VARCHAR(512) NOT NULL,
  row_index INT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_imported_records_task_id
  ON imported_records (task_id);

CREATE TABLE IF NOT EXISTS email_logs (
  id UUID PRIMARY KEY,
  task_id UUID NOT NULL REFERENCES scheduled_tasks(id) ON DELETE CASCADE,
  execution_id UUID NOT NULL REFERENCES task_executions(id) ON DELETE CASCADE,
  recipients JSONB NOT NULL,
  subject VARCHAR(255) NOT NULL,
  status VARCHAR(16) NOT NULL,
  provider_message_id VARCHAR(255),
  error_message TEXT,
  correlation_id VARCHAR(128),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_logs_task_id
  ON email_logs (task_id);
