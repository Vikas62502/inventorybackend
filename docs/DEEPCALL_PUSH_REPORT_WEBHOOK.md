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

## Employees + reports API (JWT: admin / hr / calling_reports)

| Method | Path | Purpose |
|--------|------|---------|
| GET, POST | `/api/deepcall/employees` | Proxy of Deepcall `POST /api/v2/Employee/List` (filters: `status`, `agentid`, `groupid`, `search_params`, `page`, `limit`, `getAll`, `quick`). `password` / `call_pass` are stripped. |
| POST | `/api/deepcall/employees/refresh` | Reload the employee cache (admin / hr) |
| GET | `/api/deepcall/reports` | Rows from `deepcall_call_reports`; `masterAgent` is matched to employee `unique_id` and returned as `agent`. Filters: `cType`, `callStatus`, `masterAgent`, `cNumber`, `from`, `to`, `page`, `limit`, `includePayload` |
| GET | `/api/deepcall/reports/summary` | Calls, connected calls, talk seconds per agent |

## Deepcall V2.0 gateway — all documented endpoints

Source: <https://developers.deepcall.com/docs/V2.0/>. Every one of the 59 documented POST endpoints is reachable through one route; credentials are injected server-side (any `ssid` / `userId` / `token` sent by the client is discarded).

| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/deepcall/v2` | Catalog: slug, upstream path, access level for every endpoint |
| POST | `/api/deepcall/v2/:group/:action` | Forwards the JSON body as documented by Deepcall; response `{ success, data }` |
| POST | `/api/deepcall/click-to-call` | Click-to-Call v3, validated + whitelisted. `"mode": "developer"` checks parameters without placing a call |

Slugs follow the docs URLs, e.g. `call-report/list`, `call-report/count`, `call-report/call-detail`, `call-report/pdf-download` (streams the file), `agent/live`, `group/list`, `group/group-agent-relation`, `queue/count`, `overall-count/e-counters`, `employee/profile`, `role/list`, `directory/search`, `contact/add-contact`.

**Access**
- `read` (lists, reports, lookups, export jobs) → `admin`, `hr` or `calling_reports`.
- `write` (create / update / delete, masking, DNC, sticky, barge, call takeover, CAD) → `admin` only; each write is logged with the actor.
- Click-to-Call → `admin`, `hr` or dealers (`quotation`).
- `password`, `call_pass` and `token` are removed from every JSON response.

Not proxied: Recording **Direct Stream** (a GET capability URL containing its own key) — use the URL Deepcall returns in the call report directly.

Env (server-only): `DEEPCALL_USER_ID` + `DEEPCALL_TOKEN` (or `DEEPCALL_SSID`), optional `DEEPCALL_API_BASE_URL` (default `https://v4-api.deepcall.com`), `DEEPCALL_TIMEOUT_MS`, `DEEPCALL_EMPLOYEE_CACHE_TTL_MS`.

- Missing credentials → `503 DC_001` on `/employees`; `/reports` still works with `agent: null`, `agentsEnriched: false`.
- Deepcall errors (1014 invalid token, 1015 permission denied, …) → `502 DC_003` with `deepcallCode`; 1000 → `400`; timeout → `504 DC_002`.
- The employee cache holds active + inactive + deleted agents so older reports still resolve names.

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

## Database copy of Deepcall V2.0 data (sync + audit)

Deepcall data is copied into PostgreSQL so the app keeps working from its own DB (tables are created on boot and by migration `20261216130000-create-deepcall-v2-store.js`). Passwords / tokens are never stored.

| Table | Filled by |
|---|---|
| `deepcall_call_reports` | Push webhook (`/api/webhooks/deepcall`) |
| `deepcall_employees`, `deepcall_groups`, `deepcall_roles` | `Employee/List`, `Group/list`, `role/list` via sync |
| `deepcall_call_logs` | `CallReport/list` via sync, and any `call-report/list` made through the gateway |
| `deepcall_sync_runs` | One row per sync (status, rows fetched / saved, error) |
| `deepcall_api_logs` | Audit of gateway writes, exports and Click-to-Call (who, result, Deepcall code, `callId`) |

Endpoints (JWT; `admin`, `hr` or `calling_reports` unless noted):

- `POST /api/deepcall/sync` — body `{ "resources": ["employees","groups","roles","call-logs"], "from", "to", "days", "maxPages", "wait" }` (admin / hr). Background by default (202); `wait:true` returns results (200 / 207).
- `GET /api/deepcall/sync/runs` — sync history.
- `GET /api/deepcall/db/employees | groups | roles | call-logs` — read from the DB, no Deepcall call.
- `GET /api/deepcall/logs` — audit log (admin).

Behaviour:

- A successful gateway **write** on `employee/*`, `group/*` or `role/*` re-syncs that resource in the background.
- If Deepcall is unreachable, agent names on `/api/deepcall/reports` fall back to `deepcall_employees`.
- Set `DEEPCALL_SYNC_INTERVAL_MINUTES=N` to sync everything every N minutes (off by default). Call logs re-pull the last 2 days each run (IST); use `from` / `to` for a back-fill.
- `deepcall_call_logs` rows keep Deepcall's own `CallReport/list` row in `payload`; `call_time`, `customer_number`, `call_status`, `agent_name` are best-effort extractions from the documented keys (`date`, `customerNumber`, `status`, `agent`).
