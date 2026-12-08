#!/usr/bin/env bash
set -euo pipefail

APP_URL="${APP_URL:-http://127.0.0.1:3100}"
RUN_TAG="smoke-$(date +%s)"

echo "==> 1. Checking /health and /ready on $APP_URL"
curl -fsS "$APP_URL/health"
echo ""
curl -fsS "$APP_URL/ready"
echo ""

echo "==> 2. Pushing FILE_READ task with Idempotency-Key"
PUSH_FILE_READ=$(curl -fsS -X POST "$APP_URL/api/schedules/push" \
  -H "Content-Type: application/json" \
  -H "X-Correlation-Id: corr-${RUN_TAG}-read" \
  -H "Idempotency-Key: idem-${RUN_TAG}-read" \
  -d '{
    "name": "Smoke File Read",
    "type": "FILE_READ",
    "payload": {
      "filePath": "samples/sample-note.txt",
      "maxPreviewChars": 120
    }
  }')
echo "$PUSH_FILE_READ"

echo "==> 3. Replaying same Idempotency-Key (must return idempotentReplay: true)"
REPLAY_RES=$(curl -fsS -X POST "$APP_URL/api/schedules/push" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: idem-${RUN_TAG}-read" \
  -d '{
    "name": "Smoke File Read",
    "type": "FILE_READ",
    "payload": {
      "filePath": "samples/sample-note.txt",
      "maxPreviewChars": 120
    }
  }')
echo "$REPLAY_RES"
node -e "const r = JSON.parse(process.argv[1]); if (!r.idempotentReplay) process.exit(1);" "$REPLAY_RES"

echo "==> 4. Pushing FILE_IMPORT, FORM_FILL, and EMAIL tasks"
curl -fsS -X POST "$APP_URL/api/schedules/push" \
  -H "Content-Type: application/json" \
  -H "X-Correlation-Id: corr-${RUN_TAG}-import" \
  -d '{
    "name": "Smoke File Import",
    "type": "FILE_IMPORT",
    "payload": {
      "files": ["samples/employees.csv", "samples/departments.json"],
      "continueOnError": true
    }
  }'
echo ""

curl -fsS -X POST "$APP_URL/api/schedules/push" \
  -H "Content-Type: application/json" \
  -H "X-Correlation-Id: corr-${RUN_TAG}-form" \
  -d '{
    "name": "Smoke Form Fill",
    "type": "FORM_FILL",
    "payload": {
      "templatePath": "samples/onboarding-template.json",
      "data": {
        "employee": { "name": "Smoke Tester", "email": "smoke@example.local" },
        "department": "QA",
        "role": "Automation Engineer",
        "equipment": { "laptop": true }
      },
      "outputFile": "outputs/smoke-onboarding.json"
    }
  }'
echo ""

curl -fsS -X POST "$APP_URL/api/schedules/push" \
  -H "Content-Type: application/json" \
  -H "X-Correlation-Id: corr-${RUN_TAG}-email" \
  -d '{
    "name": "Smoke Email",
    "type": "EMAIL",
    "payload": {
      "recipients": ["qa@example.local"],
      "subject": "Smoke Test Email",
      "body": "Automated smoke test completed."
    }
  }'
echo ""

echo "==> 5. Creating future schedule & testing pause -> resume -> cancel"
FUTURE_RES=$(curl -fsS -X POST "$APP_URL/api/schedules" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Future Cancellable Task",
    "type": "FILE_READ",
    "scheduleAt": "2099-01-01T00:00:00Z",
    "payload": { "filePath": "samples/sample-note.txt" }
  }')
TASK_ID=$(node -e "console.log(JSON.parse(process.argv[1]).data.id)" "$FUTURE_RES")
echo "Created future task: $TASK_ID"

curl -fsS -X PATCH "$APP_URL/api/schedules/$TASK_ID/pause"
echo ""
curl -fsS -X PATCH "$APP_URL/api/schedules/$TASK_ID/resume"
echo ""
curl -fsS -X PATCH "$APP_URL/api/schedules/$TASK_ID/cancel"
echo ""

echo "==> 6. Waiting 3s for pushed tasks to execute and checking task list"
sleep 3
curl -fsS "$APP_URL/api/schedules?limit=10"
echo ""
echo "Smoke test finished successfully."
