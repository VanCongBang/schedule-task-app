# Test & Verification Report — Schedule Task Application

## 1. Summary

| Check | Command | Result | Scope |
|---|---|---|---|
| Unit Tests | `npm run test:unit` | **25/25 passed** (5 suites, `0.897s`) | Validator, domain transitions, cron calculation, timeout/backoff, `ScheduleService` (with `InMemoryScheduleRepository`), 4 task handlers (`FILE_READ`, `FILE_IMPORT`, `FORM_FILL`, `EMAIL`), `SchedulerEngine` (concurrency lock, retry backoff, timeout, cron reschedule) |
| Integration Tests | `DATABASE_URL=... MAILPIT_API_URL=http://127.0.0.1:8026 npm run test:integration` | **5/5 passed** (1 suite, `1.195s`) | Real PostgreSQL 16 + Mailpit SMTP/API + Express + Scheduler Engine: `/health`, `/ready`, `/api-docs.json`, concurrent `Idempotency-Key` race test, real execution of all 4 task types, `imported_records` & `email_logs` persistence, `pause`/`resume`/`cancel` & `409`, `400 VALIDATION_ERROR` |
| Live Container Smoke Test | `APP_URL=http://127.0.0.1:3100 bash docs/curl-examples.sh` | **Passed (exit 0)** | Verified live Dockerized `app` (`127.0.0.1:3100`), `postgres` (`127.0.0.1:5439`), and `mailpit` (`127.0.0.1:1026` / `8026`) end-to-end |

---

## 2. Unit Test Output (`npm run test:unit`)

```text
> schedule-task-app@1.0.0 test:unit
> jest tests/unit --runInBand

PASS tests/unit/scheduler.engine.test.js
PASS tests/unit/handlers.test.js
PASS tests/unit/domain.test.js
PASS tests/unit/validator.test.js
PASS tests/unit/schedule.service.test.js

Test Suites: 5 passed, 5 total
Tests:       25 passed, 25 total
Snapshots:   0 total
Time:        0.897 s, estimated 1 s
Ran all test suites matching /tests\/unit/i.
```

---

## 3. Integration Test Output (`npm run test:integration`)

Executed against PostgreSQL 16 (`127.0.0.1:5439`) and Mailpit (`127.0.0.1:1026` / `http://127.0.0.1:8026`):

```text
> schedule-task-app@1.0.0 test:integration
> jest tests/integration --runInBand

PASS tests/integration/api.integration.test.js
  Schedule Task API & Scheduler Integration (PostgreSQL)
    ✓ GET /health, /ready, and /api-docs.json return expected status (22 ms)
    ✓ enforces DB-backed Idempotency-Key even under concurrent requests (41 ms)
    ✓ executes pushed FILE_READ, FILE_IMPORT, FORM_FILL, and EMAIL tasks and stores results (454 ms)
    ✓ supports list filtering/pagination and pause/resume/cancel lifecycle with 409 guards (27 ms)
    ✓ returns standard 400 validation error for invalid payload without crashing (4 ms)

Test Suites: 1 passed, 1 total
Tests:       5 passed, 5 total
Snapshots:   0 total
Time:        1.195 s
Ran all test suites matching /tests\/integration/i.
```

---

## 4. Live Docker Smoke & Structured Correlation Log Sample

Container status during live verification (host `postgres-iipnew` on `5432` untouched):

```text
NAMES                          STATUS                    PORTS
schedule-task-app-app-1        Up 7 seconds (healthy)    127.0.0.1:3100->3000/tcp
schedule-task-app-postgres-1   Up 12 seconds (healthy)   127.0.0.1:5439->5432/tcp
schedule-task-app-mailpit-1    Up 12 seconds (healthy)   1110/tcp, 127.0.0.1:1026->1025/tcp, 127.0.0.1:8026->8025/tcp
postgres-iipnew                Up 4 days                 0.0.0.0:5432->5432/tcp, [::]:5432->5432/tcp
```

Captured Pino structured JSON logs showing `correlationId` propagation from HTTP push through async task execution and actual execution duration:

```json
{"level":30,"time":1796716044591,"service":"schedule-task-app","correlationId":"corr-smoke-1796716043-import","taskId":"f67f2f04-c080-43ba-8ab9-a507aba3c480","executionId":"061d03a4-4734-41ee-ae2c-0c84ce2334b2","taskType":"FILE_IMPORT","attempt":1,"msg":"Task execution started","scheduledFor":"2026-12-08T07:47:23.666Z","startedAt":"2026-12-08T07:47:24.589Z","timeoutMs":10000}
{"level":30,"time":1796716044596,"service":"schedule-task-app","correlationId":"corr-smoke-1796716043-import","taskId":"f67f2f04-c080-43ba-8ab9-a507aba3c480","executionId":"061d03a4-4734-41ee-ae2c-0c84ce2334b2","taskType":"FILE_IMPORT","attempt":1,"msg":"FILE_IMPORT completed","totalFiles":2,"succeededFiles":2,"failedFiles":0,"totalRecordsImported":5}
{"level":30,"time":1796716044603,"service":"schedule-task-app","correlationId":"corr-smoke-1796716043-import","taskId":"f67f2f04-c080-43ba-8ab9-a507aba3c480","executionId":"061d03a4-4734-41ee-ae2c-0c84ce2334b2","taskType":"FILE_IMPORT","attempt":1,"msg":"Task execution succeeded","finishedAt":"2026-12-08T07:47:24.596Z","durationMs":7,"nextStatus":"success","nextRunAt":null}
{"level":30,"time":1796716044610,"service":"schedule-task-app","correlationId":"corr-smoke-1796716043-form","taskId":"e1b86f2f-eda0-4814-b287-6ad31199025b","executionId":"2789d092-47c9-4fa5-a8c8-71db87cf5498","taskType":"FORM_FILL","attempt":1,"msg":"FORM_FILL completed","placeholdersResolved":6,"missingFieldsCount":0,"outputFile":"outputs/smoke-onboarding.json"}
{"level":30,"time":1796716044660,"service":"schedule-task-app","correlationId":"corr-smoke-1796716043-email","taskId":"70898e9b-17c2-47b5-91cf-1213c600df19","executionId":"943a905d-3ff8-4496-a217-e5a74956821b","taskType":"EMAIL","attempt":1,"msg":"EMAIL task delivered","recipientsCount":1,"subject":"Smoke Test Email","messageId":"<80f00dfb-29b7-8b34-43ee-1d2a37979d25@example.local>"}
```

---

## 5. Verification Screenshots

### 5.1 Unit Tests (25/25) & Integration Tests (5/5) — `NFR-06`
![Unit and Integration Tests](screenshots/01-tests-unit-integration.png)

### 5.2 Docker Compose Healthy & `/health`, `/ready` — `NFR-07`
![Docker Compose and Health Probes](screenshots/02-docker-health-ready.png)

### 5.3 OpenAPI / Swagger UI (`/api-docs`) — `NFR-08`
![Swagger UI](screenshots/03-swagger-ui.png)

### 5.4 Live API Flow (4 Task Types, Idempotency Replay, Pause/Resume/Cancel) — `FR-01` → `FR-10`
![API Flow Smoke](screenshots/04-api-flow-smoke.png)

### 5.5 Delivered Email Verification in Mailpit UI — `FR-07`
![Mailpit Inbox](screenshots/05-mailpit-email.png)

### 5.6 Structured Pino Logs (`correlationId` & Execution Timings) — `FR-03`, `NFR-02`
![Structured Logs with Correlation ID](screenshots/06-structured-logs-correlation.png)

