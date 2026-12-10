# Meta Lead Ads webhook (milestone 1)

Receives Meta Lead Ads notifications and stores them durably. This milestone does **not** fetch lead details from the Graph API and does **not** change CRM lead tables.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/webhooks/meta` | Meta subscription verification |
| POST | `/api/webhooks/meta` | Signed leadgen event receiver |

No JWT is required. POST requests must include a valid `X-Hub-Signature-256`.

## Environment variables

```env
META_WEBHOOK_VERIFY_TOKEN=
META_APP_SECRET=
```

- `META_WEBHOOK_VERIFY_TOKEN` — shared secret you enter in the Meta App webhook setup. Compared with `hub.verify_token` using `crypto.timingSafeEqual`.
- `META_APP_SECRET` — Meta **App Secret** from App Dashboard → Settings → Basic. This is the HMAC key for `X-Hub-Signature-256`. It is not the webhook verify token, App ID, or Conversions API access token. A mismatched secret makes Meta POST deliveries return 401.

Do not reuse `META_CAPI_ACCESS_TOKEN` as the webhook secret. Do not expose either value to the frontend.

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

Valid events are written to `meta_webhook_events` with `processing_status = pending` before HTTP 200. Duplicate `leadgen_id` notifications are ignored. Persistence failures return HTTP 500 so Meta can retry.

There is no BullMQ/Redis queue in this project. Downstream Graph API fetch is out of scope for this milestone.

## Database

Migration: `database/migrations/20261210140000-create-meta-webhook-events.js`

```bash
npm run migrate
npm run dev
```

The table is also created at boot if it is missing.
