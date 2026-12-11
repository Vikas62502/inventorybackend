# Meta Lead Ads webhook

Receives Meta Lead Ads `leadgen` notifications, stores them durably in `meta_webhook_events`, then fetches each lead from the Graph API and upserts it into `meta_lead_ads`. Nothing in this flow writes to `calling_leads` or assigns leads to Calling Data.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/webhooks/meta` | Verify token | Meta subscription verification |
| POST | `/api/webhooks/meta` | `X-Hub-Signature-256` | Signed leadgen event receiver |
| GET | `/api/meta/webhook-events/status` | JWT, HR or admin | Queue counts, failures, worker and auth-pause state |
| POST | `/api/meta/webhook-events/requeue` | JWT, HR or admin | Requeue explicit failed events |
| POST | `/api/meta/sync-leads` | JWT, HR or admin | Manual Graph sync (recovery) |

Webhook GET/POST need no JWT. Admin endpoints use the same `authenticate` + HR/admin access check as the other `/api/meta` routes. Unauthenticated callers get 401 `AUTH_003`; other roles get 403 `AUTH_004`.

## Environment variables

```env
META_WEBHOOK_VERIFY_TOKEN=
META_APP_SECRET=
META_PAGE_ID=
META_SYSTEM_USER_ACCESS_TOKEN=
META_PAGE_ACCESS_TOKEN=
META_API_VERSION=v27.0
META_GRAPH_API_VERSION=v27.0
META_LEAD_ADS_TIMEOUT_MS=15000
META_LEAD_WEBHOOK_WORKER=true
META_LEAD_WEBHOOK_POLL_MS=30000
META_LEAD_WEBHOOK_AUTH_RECHECK_MS=300000
```

- `META_WEBHOOK_VERIFY_TOKEN` — shared secret entered in the Meta App webhook setup. Compared with `hub.verify_token` using `crypto.timingSafeEqual`.
- `META_APP_SECRET` — Meta App Secret (App Dashboard → Settings → Basic). HMAC key for `X-Hub-Signature-256`. Not the verify token, App ID, or Conversions API token.
- `META_PAGE_ID` — the only Page whose leadgen events are processed. Other pages are stored and marked `ignored` with `unexpected_page`.
- `META_SYSTEM_USER_ACCESS_TOKEN` — preferred Lead Ads token. Never reuse `META_CAPI_ACCESS_TOKEN`.
- `META_PAGE_ACCESS_TOKEN` — used only when no system user token is set. Must be a Page token.
- `META_LEAD_WEBHOOK_WORKER=false` — disables the in-process worker. Use this when a local process is pointed at the shared development database.
- `META_LEAD_WEBHOOK_POLL_MS` — poll interval (default 30000, minimum 5000).
- `META_LEAD_WEBHOOK_AUTH_RECHECK_MS` — while paused on an authentication failure, how often Page access is rechecked (default 300000, minimum 60000).

Do not expose any of these values to the frontend. Tokens are never logged or returned. `.env` changes are not picked up by `nodemon`; restart after changing tokens.

## System User token and permissions

Lead forms and leads must be read with a Page access token. With a system user token the backend calls `GET /me/accounts?fields=id,name,access_token,tasks`, selects `META_PAGE_ID`, requires the `MANAGE_LEADS` task, and uses that Page token for form and lead requests. The Page token is cached in memory only and re-resolved once if Meta returns error 190.

The system user must be assigned the Page in Business Settings with lead access. Required permissions: `leads_retrieval`, `pages_show_list`, `pages_manage_ads`, and `pages_read_engagement`.

| Code | Meaning |
| --- | --- |
| `META_002` | Token invalid or expired |
| `META_003` | Permission denied, or the page lacks the `MANAGE_LEADS` task |
| `META_006` | The configured page is not in the system user's `/me/accounts` |
| `META_007` | A non-Page token was sent to a Page-only endpoint |
| `META_008` | Requeue referenced an event id that does not exist; nothing was changed |

## Verification example

```http
GET /api/webhooks/meta?hub.mode=subscribe&hub.verify_token=YOUR_VERIFY_TOKEN&hub.challenge=1158201444
```

Success returns the challenge as plain text with HTTP 200. Invalid or missing values return HTTP 403.

## Event example

```http
POST /api/webhooks/meta
Content-Type: application/json
X-Hub-Signature-256: sha256=<hmac of the exact raw body>
```

```json
{
  "object": "page",
  "entry": [
    {
      "id": "PAGE_ID",
      "time": 1765360000,
      "changes": [
        {
          "field": "leadgen",
          "value": {
            "leadgen_id": "LEAD_ID",
            "page_id": "PAGE_ID",
            "form_id": "FORM_ID",
            "ad_id": "AD_ID"
          }
        }
      ]
    }
  ]
}
```

The signature is HMAC-SHA256 of the raw request bytes with `META_APP_SECRET`. The route is mounted with `express.raw` before `express.json`, so a proxy must forward the original body unchanged.

Valid events are written to `meta_webhook_events` with `processing_status = pending` before HTTP 200. Duplicate `leadgen_id` notifications are ignored. Persistence failures return HTTP 500 so Meta can retry. The worker is then woken; it does not run inside the request.

## Database

Migrations (additive):

- `database/migrations/20261210140000-create-meta-webhook-events.js`
- `database/migrations/20261211120000-meta-webhook-event-processing.js` — `next_attempt_at`, `processing_started_at`, `updated_at`, queue index
- `database/migrations/20261211150000-meta-webhook-event-requeue-audit.js` — `requeue_count`, `last_requeued_at`, `last_requeued_by`

```bash
npm run migrate
```

The table and these columns are also ensured at boot if they are missing. Boot does not delete webhook events.

## Leadgen event processing

After a verified `leadgen` event is stored and HTTP 200 is sent, the in-process worker (`utils/metaLeadAds/webhookLeadWorker.ts`) claims events and processes them one at a time. The worker starts after the database bootstrap, when the HTTP server is listening. It does not start when `NODE_ENV=test` or `META_LEAD_WEBHOOK_WORKER=false`.

Lifecycle:

| Status | Meaning |
| --- | --- |
| `pending` | Waiting. `next_attempt_at` delays retries. |
| `processing` | Claimed. `processing_started_at` is the lease start. |
| `processed` | Lead stored in `meta_lead_ads`. `processed_at` set. |
| `failed` | Permanent error or attempts exhausted. `last_error` holds sanitized codes only. |
| `ignored` | Not processable (`missing_leadgen_id`, `missing_page_id`, `unexpected_page`). |

Processing rules:

- `leadgen_id` must match `^\d{1,32}$`. When `form_id` is present it must match the same pattern. Malformed ids fail immediately as `invalid_leadgen_id` or `invalid_form_id` and are not sent to the Graph API. `getLeadById` also refuses a non-numeric id before any request.
- The Graph response must be a single object with a non-empty `id` exactly equal to the requested `leadgen_id`. Missing id, mismatch, arrays, and list-style `{ data: [...] }` responses fail as `missing_response_id`, `lead_id_mismatch`, or `invalid_graph_response`.
- Claims take one event at a time with a `MATERIALIZED` CTE and `FOR UPDATE SKIP LOCKED`, so a later event is not left sitting in `processing` while an earlier one runs.
- Each claim increments `attempts`. Status updates are fenced by `id`, `processing_status = 'processing'`, and the claimed `attempts` value. Zero updated rows means the lease was lost; the outcome is discarded, counted as `lease_lost`, and is not logged as processed.
- Claims older than 10 minutes are returned to `pending` (`processing_timeout`), or marked `failed` if attempts are already exhausted. This covers crashes and shutdowns that leave an event in `processing`.
- While Lead Ads is not configured, events stay `pending` and no attempts are used.

### Retry schedule

Default maximum is 8 attempts. After attempt `n` fails with a retryable error, the next attempt is scheduled at `next_attempt_at = now + min(1 hour, 1 minute * 2^(n-1))`:

| Failed attempt | Delay before next attempt |
| --- | --- |
| 1 | 1 minute |
| 2 | 2 minutes |
| 3 | 4 minutes |
| 4 | 8 minutes |
| 5 | 16 minutes |
| 6 | 32 minutes |
| 7 | 60 minutes (cap) |
| 8 | marked `failed` with `attempts exhausted` |

Retryable: rate limits, network errors, timeouts, Meta HTTP 5xx, and transient database errors.

Permanent (fail immediately, no retry): permission errors, missing `MANAGE_LEADS`, inaccessible Page, wrong token type, invalid lead id reported by Graph, malformed ids, invalid Graph responses, and database data/constraint errors.

### Authentication pause

An expired or invalid token (`expired_token`) or a missing configuration discovered during fetch (`not_configured`) pauses claiming for the whole worker:

1. The current event is returned to `pending`, the attempt just consumed by the claim is restored, and `last_error` is set to `auth_paused; graph:...`.
2. Later events in the batch are left untouched, so their attempts are not spent while credentials are unusable.
3. The worker stops claiming. About every `META_LEAD_WEBHOOK_AUTH_RECHECK_MS` it calls `getPageIdentity`. A successful check resumes claiming automatically.
4. Pause state is visible on the status endpoint (`authPause`). Reasons contain error kinds and codes only. Tokens are never logged.

Permission failures are per-event permanent errors and do not pause the worker.

### Shutdown

`SIGTERM` and `SIGINT` stop worker scheduling, clear timers, and wait up to 5.5 seconds for the in-flight event. If it is still running, the row stays `processing` and stale recovery returns it to the queue after 10 minutes. The HTTP server and database connection are then closed. A second signal during shutdown is ignored. The container image starts `node dist/server.js` directly so the process receives these signals. `docker stop` allows 10 seconds by default.

## Operator endpoints

`GET /api/meta/webhook-events/status` returns:

- counts per status for `leadgen` events
- oldest pending age, plus due and scheduled pending counts
- failed and ignored counts grouped by sanitized reason
- a 24-hour summary of received, processed, and failed events
- recent requeue candidates (failed events, and ignored events whose reason is `unexpected_page`)
- worker enabled/started/running state and the last batch summary
- authentication pause state

Responses never include payloads, contact details, or tokens.

`POST /api/meta/webhook-events/requeue` body:

```json
{ "eventIds": ["00000000-0000-4000-8000-000000000000"] }
```

- 1 to 100 event UUIDs. All ids are validated before any row changes.
- An unknown id returns 404 `META_008` and changes nothing.
- Only `failed` events, and `ignored` events whose reason is `unexpected_page`, are requeued.
- `processed`, `pending`, `processing`, and other `ignored` events are left unchanged and listed in `skipped`.
- Requeue sets `pending`, `attempts = 0`, clears `last_error`, `processed_at`, `processing_started_at`, and sets `next_attempt_at` to now. It records `last_requeued_by`, `last_requeued_at`, and increments `requeue_count`.
- The whole change runs in one transaction. The response contains requeued ids and skipped ids only.
- A successful requeue wakes the worker.

Correct `META_PAGE_ID` before requeueing `unexpected_page` events. Otherwise they are ignored again.

## Manual Sync Leads as recovery

`POST /api/meta/sync-leads` remains the existing manual sync. It reads active forms from Graph and upserts into `meta_lead_ads` by Meta lead id. Use it when webhook delivery was missed, after fixing credentials, or to backfill leads that arrived while the worker was disabled. It does not change webhook event rows. Concurrent sync returns 409 `META_005`.

## Retention

Webhook events are an operational inbox, not the lead record. `meta_lead_ads` is the stored lead and is never deleted by retention.

- `pending`, `processing`, and `failed` events are never deleted automatically, regardless of age.
- Nothing is deleted at process startup.
- Cleanup is manual, dry-run by default, and only removes `processed` or `ignored` events older than the chosen age. The minimum age is 30 days; the default is 90 days. Age is measured from `processed_at`, otherwise `updated_at`, otherwise `received_at`.

```bash
# Dry run (default). Prints matched count and deletes nothing.
npm run meta:webhook-events:cleanup -- --older-than-days=90

# Delete eligible processed/ignored rows only.
npm run meta:webhook-events:cleanup -- --older-than-days=90 --execute
```

From a built image: `node dist/utils/metaWebhook/retention.js --older-than-days=90`.

## Local to production

Local development previously used a tunnel or localhost callback. Production callback:

`https://api.inventory.chairbordsolar.com/api/webhooks/meta`

Saving that URL in the Meta App Dashboard is not the same as subscribing the Page. Three separate steps are required:

1. **Callback verification.** Meta sends `GET` to the callback URL with `hub.mode`, `hub.verify_token`, and `hub.challenge`. The server returns the challenge only when the token matches `META_WEBHOOK_VERIFY_TOKEN`.
2. **App field subscription.** The Meta app must subscribe to the Page object's `leadgen` field, with the callback URL above.
3. **Page subscription to the app.** The Page must be subscribed to this app (typically `POST /{page-id}/subscribed_apps` with `subscribed_fields=leadgen`, done in the Meta dashboard or by an operator with Page manage rights). Until the Page is subscribed, Meta does not deliver that Page's leads to the callback.

After those steps, a real lead or the Lead Ads Testing Tool delivers a signed `POST`. Confirm a row appears in `meta_webhook_events` and then in `meta_lead_ads`. Do not point a local process at production, and do not change the production callback as part of local testing.

### Testing delivery

- Confirm `GET` verification succeeds against the deployed URL.
- Send a signed test POST only with the app secret that the target environment uses. A bad signature must return 401 and store nothing.
- Inspect `GET /api/meta/webhook-events/status` as an HR or admin user.
- If events stay `pending`, check that the worker is enabled, Lead Ads is configured, and `authPause.paused` is false.
- If events are `failed`, read the sanitized reason, fix the cause, then requeue the explicit event ids.
- If delivery never arrives, check Page subscription and app `leadgen` subscription before requeueing or syncing.

## Production configuration checklist

Before enabling the worker in production, confirm the runtime environment has:

- `META_PAGE_ID`
- `META_SYSTEM_USER_ACCESS_TOKEN`, or `META_PAGE_ACCESS_TOKEN` as the fallback
- `META_APP_SECRET`
- `META_WEBHOOK_VERIFY_TOKEN`
- `META_LEAD_WEBHOOK_WORKER` unset or `true` (set `false` only to disable processing)
- Graph version `v27.0` via `META_API_VERSION` or `META_GRAPH_API_VERSION`
- Migrations applied, including the two Meta webhook processing migrations, before the new process serves traffic
- Worker start only after database initialization

The production deploy workflow writes `.env` from GitHub secrets with mode 600 and does not print secret values. It preserves existing `META_CAPI_*`, `META_WEBHOOK_VERIFY_TOKEN`, and `META_APP_SECRET` lines from the current server `.env`. It runs `npm run migrate` in a one-off container and stops the healthy container only after that migration succeeds. A failed start or health check restores the previous container. `META_PAGE_ID` and `META_SYSTEM_USER_ACCESS_TOKEN` must be non-empty or the running container is left in place.

GitHub production secrets for the Meta Lead Ads variables must exist before a deploy can succeed. This document does not set them.

## Nginx checks

Nginx configuration is not in this repository. On the production host, confirm manually:

- `GET` and `POST` to `/api/webhooks/meta` reach the backend (host port 3050 mapped to container port 3000).
- The proxy forwards the raw body bytes unchanged. Do not enable a body rewrite, JSON normalization, or a WAF rule that alters the payload; signature verification hashes the exact bytes Meta signed.
- `client_max_body_size` is at least 2 MB for this path (the app limit is `2mb`).
- Proxy read and send timeouts are long enough for Meta's delivery, and the app still returns quickly because processing happens after the response.
- The public URL is HTTPS. Meta requires HTTPS for the callback.
- `/api/meta/*` remains behind the normal API path and is not exposed without authentication.

## Test database

Tests must not use the shared development database or production.

1. Copy `.env.test.example` to `.env.test` (gitignored). Tests read only `TEST_DB_*` and never fall back to `.env`.
2. Use a database whose name contains a `test` segment, for example `inventory_test`, on localhost. A remote host is refused unless `TEST_DB_ALLOW_REMOTE=true`, which is only for a dedicated CI service.
3. Start a throwaway PostgreSQL:

```bash
docker run -d --name inventory-test-db -e POSTGRES_DB=inventory_test -e POSTGRES_USER=inventory_test -e POSTGRES_PASSWORD=<local-only-password> -p 127.0.0.1:55432:5432 postgres:15-alpine
```

4. Run `npm test`. The suite creates only the tables it needs on that database and deletes only rows it created. The webhook worker does not start during tests.

If the test database is missing or is not clearly a test database, the run fails. It does not fall back to another database. Do not run this suite against the shared development database.

Historical application migrations are not all replayable on an empty database, so the test helper applies the Meta migrations and syncs the auth tables the Meta tests need.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Status shows `authPause.paused` with `graph:expired_token` | Replace the expired system user or Page token, restart so the new value is loaded, and wait for the automatic recheck. Events released during the pause stay `pending`. |
| Events `ignored` with `unexpected_page` | `META_PAGE_ID` does not match the Page that sent the lead. Fix the id, restart, then requeue those event ids. |
| `failed` with `graph:permission`, `graph:missing_lead_task`, `graph:page_not_accessible`, or `graph:wrong_token_type` | Assign the Page to the system user with lead access and `MANAGE_LEADS`. Use a system user token, not a user token, as `META_SYSTEM_USER_ACCESS_TOKEN`. |
| `failed` with `invalid_leadgen_id` or `invalid_form_id` | The stored id is not a Meta numeric id. Do not requeue until the source payload is understood. |
| `pending` with `graph:rate_limit` | Meta rate-limited the app. The worker retries on the schedule above, up to 8 attempts. |
| POST returns 401 | `META_APP_SECRET` does not match the app, or a proxy changed the body bytes. |
| GET verification returns 403 | `META_WEBHOOK_VERIFY_TOKEN` does not match the token entered in the Meta App webhook setup. |
| No events arrive | Callback URL alone does not subscribe the Page. Confirm app `leadgen` subscription and Page subscription to the app. Use manual Sync Leads to recover missed leads. |

Failed Graph requests are logged with HTTP status, `code`, `subcode`, `type`, `fbtrace_id`, and Meta's message with any token redacted.
