# Deepcall Push Report Webhook

Receives Deepcall (Sarv) push call reports and activates in the Deepcall panel via the required `GODBLESSYOU` handshake.

Docs: [Sarv Push Report Webhook](https://www.sarv.com/docs/guides/voice/deepcall-push-report-webhook/)

## Endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/webhooks/deepcall` | none | Panel URL verification — body must be exactly `GODBLESSYOU` |
| POST | `/api/webhooks/deepcall` | none | Call report JSON; response body still `GODBLESSYOU` |

Swagger UI: tag **Webhooks - Deepcall** at `/api-docs` (Try it out for GET verify + POST sample report).

## Panel setup

1. In Deepcall → Manage → Webhooks, add:
   - Local: `http://localhost:3050/api/webhooks/deepcall`
   - Production: `https://api.inventory.chairbordsolar.com/api/webhooks/deepcall`
2. Deepcall verifies the URL; activation requires plain-text response `GODBLESSYOU`.
3. After activation, call reports POST as JSON (see sample in Sarv docs).

## Behaviour

- **Verify:** GET (and empty POST) → `200` + `text/plain` body `GODBLESSYOU`.
- **Report:** POST JSON with `callId` → upsert into `deepcall_call_reports` (full payload in `payload` JSONB) → `GODBLESSYOU`.
- Duplicate `callId` updates the existing row.
- Persist failure → `500` so Deepcall can retry.

## Indexed fields

`call_id`, `call_status`, `c_type`, `did`, `camp_id`, `user_id`, `c_number`, `master_agent`, `first_attended`, `talk_duration`, `last_first_duration`, `ivr_s_time`, `ivr_e_time`, `exit_code`, plus full `payload`.

## Smoke test

```bash
# Verify handshake
curl -sS http://localhost:3050/api/webhooks/deepcall
# → GODBLESSYOU

# Sample report (trimmed)
curl -sS -X POST http://localhost:3050/api/webhooks/deepcall \
  -H 'Content-Type: application/json' \
  -d '{
    "callId": "test-call-001",
    "callStatus": 3,
    "cType": "QC",
    "campId": -1,
    "cNumber": "919000000000",
    "talkDuration": 235,
    "ivrSTime": "2021-04-16 17:00:50",
    "ivrETime": "2021-04-16 17:04:45"
  }'
# → GODBLESSYOU
```
