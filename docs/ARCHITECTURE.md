# Architecture Overview — Schedule Task Application

## 1. Design Goals & Context
The Schedule Task Application accepts scheduled or pushed automation jobs (`FILE_READ`, `FILE_IMPORT`, `FORM_FILL`, `EMAIL`), stores them durably, executes them on time without duplicate runs, retries transient failures with backoff/timeout guards, and exposes full status observability with `correlationId` tracing.

## 2. Layered Component Architecture

```mermaid
flowchart LR
  Client["External Caller / Cron Client"] -->|"HTTP + X-Correlation-Id + Idempotency-Key"| Express["Express API Layer<br/>(Routes + Controller + Zod Validator)"]
  Express --> Service["Application Layer<br/>(ScheduleService + Domain Rules)"]
  Service --> RepoPort["Repository Port"]
  RepoPort --> PgRepo["PostgreSQL Adapter<br/>(PgScheduleRepository)"]
  PgRepo --> PG[("PostgreSQL 16<br/>scheduled_tasks / task_executions<br/>imported_records / email_logs")]

  Engine["Scheduler Engine<br/>(Poll + FOR UPDATE SKIP LOCKED)"] -->|"Claim & Execute"| PgRepo
  Engine -->|"withTimeout + correlationId"| Handlers["Task Handlers<br/>FILE_READ | FILE_IMPORT | FORM_FILL | EMAIL"]
  Handlers -->|"Safe Path Guard"| DataDir["Sandbox Data Dir (./data)"]
  Handlers -->|"Nodemailer"| Mailpit["SMTP / Mailpit"]
```

## 3. Task Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> pending: POST /api/schedules or /push
  pending --> paused: PATCH /:id/pause
  paused --> pending: PATCH /:id/resume
  pending --> cancelled: PATCH /:id/cancel
  retrying --> cancelled: PATCH /:id/cancel
  paused --> cancelled: PATCH /:id/cancel
  pending --> running: Claimed by Scheduler
  retrying --> running: Claimed on retry window
  running --> success: ONCE task succeeded
  running --> pending: CRON task succeeded (nextRunAt updated)
  running --> retrying: Error or Timeout (attempt <= maxRetries)
  running --> failed: Retries exhausted
```

## 4. Key Architectural Decisions & Trade-offs

1. **PostgreSQL as Durable Queue & Lock Manager (`FOR UPDATE SKIP LOCKED`)**
   - *Why*: Avoids adding a separate broker while still guaranteeing atomic single-owner job claiming across concurrent pollers/instances and durability across restarts.
   - *Stale Lock Recovery*: If a worker crashes mid-job (`status = 'running'`), `recoverStaleLocks()` reclaims locks older than `timeout_ms + graceMs` into `retrying` or `failed`.
2. **DB-Backed Idempotency (`UNIQUE (idempotency_key)` + `ON CONFLICT DO NOTHING`)**
   - *Why*: Prevents duplicate task creation even under concurrent identical requests (`POST /api/schedules` and `POST /api/schedules/push`), returning `200 OK` with `idempotentReplay: true`.
3. **Clean Layer Separation & Port/Adapter Testing**
   - `ScheduleService` depends on the repository contract, allowing fast deterministic unit tests via `InMemoryScheduleRepository` alongside full PostgreSQL integration tests via `PgScheduleRepository`.
4. **Resilience & Observability**
   - Every task runs inside `withTimeout` (`AbortController`) and `AsyncLocalStorage` (`correlationId`) with Pino JSON logs recording `scheduledFor`, `startedAt`, `finishedAt`, and `durationMs`.
   - Trade-off: Polling interval (`1000ms` default) introduces up to ~1s trigger latency; suitable for internal automation while keeping infrastructure simple and easily cleanable.
