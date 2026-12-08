# Schedule Task Application

Node.js Schedule Task service built with clean layered architecture (`routes -> controller -> validator -> service -> domain -> repository`), PostgreSQL-backed durable scheduler & idempotency, Pino structured logging with `correlationId`, Swagger/OpenAPI docs, and isolated Docker Compose setup.

## Isolated Ports & Zero Workspace Side Effects

All services run inside this folder (`schedule-task-app`) with isolated Docker Compose project name, network, volume, and **non-conflicting localhost-only ports**:

| Service | Host Port (Default) | Container Port | Notes |
|---|---|---|---|
| API & Swagger UI | `127.0.0.1:3100` | `3000` | Avoids host port `3000` |
| PostgreSQL 16 | `127.0.0.1:5439` | `5432` | Avoids host port `5432` |
| Mailpit SMTP | `127.0.0.1:1026` | `1025` | Captures outgoing emails locally |
| Mailpit Web UI | `127.0.0.1:8026` | `8025` | Inspect sent emails in browser |

## Quick Start (Docker Compose — Recommended)

```bash
cd schedule-task-app
docker compose up -d --build --wait
```

Verify readiness & OpenAPI docs:
- Health: `http://127.0.0.1:3100/health`
- Readiness: `http://127.0.0.1:3100/ready`
- Swagger UI: `http://127.0.0.1:3100/api-docs`
- Mailpit Web UI: `http://127.0.0.1:8026`

## Local Run (without containerizing the Node app)

```bash
cp .env.example .env
npm install
# Ensure PostgreSQL is running on 127.0.0.1:5439 (e.g. docker compose up -d postgres mailpit)
npm run migrate
npm start
```

## API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/schedules` | Create scheduled task (`scheduleAt` or `cronExpr`) |
| `POST` | `/api/schedules/push` | Push task from external system (immediate if no schedule provided) |
| `GET` | `/api/schedules` | List tasks (`status`, `type`, `source`, `page`, `limit`, `sortBy`, `sortOrder`) |
| `GET` | `/api/schedules/:id` | Get task detail + `executions` history |
| `PATCH` | `/api/schedules/:id/cancel` | Cancel task (`pending`, `retrying`, `paused`) |
| `PATCH` | `/api/schedules/:id/pause` | Pause task (`pending`, `retrying`) |
| `PATCH` | `/api/schedules/:id/resume` | Resume `paused` task |
| `GET` | `/health` | Liveness probe |
| `GET` | `/ready` | Readiness probe (PostgreSQL + Scheduler) |
| `GET` | `/api-docs` | Interactive Swagger UI |

### Supported Task Types

1. **`FILE_READ`**: Reads a file under `ALLOWED_DATA_DIR` and stores size, line/word/char count, SHA-256, and preview.
2. **`FILE_IMPORT`**: Parses multiple `.csv`, `.json`, or `.ndjson` files, saves rows into `imported_records`, and reports succeeded/failed files.
3. **`FORM_FILL`**: Fills `{{key.path}}` placeholders in a template object or `templatePath` using `data` + `defaults`, optionally writing `outputFile`.
4. **`EMAIL`**: Sends email via Nodemailer (Mailpit SMTP or mock transport) and persists audit log in `email_logs`.

## Running Tests

```bash
# Unit tests (no DB required — uses InMemoryScheduleRepository & mock mailer)
npm run test:unit

# Integration tests (requires PostgreSQL, e.g. from docker compose)
DATABASE_URL=postgres://scheduler:scheduler_pass@127.0.0.1:5439/scheduler_db \
MAILPIT_API_URL=http://127.0.0.1:8026 \
npm run test:integration

# Curl smoke test against running container
APP_URL=http://127.0.0.1:3100 bash docs/curl-examples.sh
```

## Deliverables

- Architecture (1-page): [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- OpenAPI Spec: [docs/openapi.yaml](docs/openapi.yaml)
- Postman Collection: [docs/postman_collection.json](docs/postman_collection.json)
- Curl Smoke Script: [docs/curl-examples.sh](docs/curl-examples.sh)
- Test Report: [docs/TEST_REPORT.md](docs/TEST_REPORT.md)

## Easy Cleanup

To stop containers only (keep DB data):
```bash
npm run docker:down
```

To completely remove containers, networks, named volumes, and local Docker images created by this assignment:
```bash
npm run cleanup
# or
./scripts/cleanup.sh
```

Then delete the directory when you no longer need the code:
```bash
rm -rf schedule-task-app
```
