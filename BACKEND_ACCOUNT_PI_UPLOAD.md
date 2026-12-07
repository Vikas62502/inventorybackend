# Backend — Account Management PI upload (multiple PDF / images)

**Frontend:** Account Management → Payment Management modal → below **Cost of site / Profit** → **PI upload (multiple)**  
**Code:** `app/dashboard/account-management/page.tsx` · `lib/api.ts` → `api.quotations.uploadPiDocuments`  
**Related:** Installation multi-PI (`BACKEND_INSTALLATION_PARTIAL_AND_METERING.md` §2) — same storage fields preferred

Account Management must upload **one or many** proforma / PI files (PDF or images) per quotation, list them, and remove individual files. Same `piUploadUrls` used elsewhere is preferred so Admin/Installer already see the files.

---

## Must ship

| # | Deliverable | If missing |
|---|-------------|------------|
| **A** | `POST /quotations/:id/pi-upload` (multipart) for **account-management** (+ admin) | Toast: PI upload failed / 404 |
| **B** | Accept **repeated** `piUpload` file parts (`maxCount` ≥ **20**) | Only first file saved |
| **C** | Allow **PDF + images** (see MIME list) | 400 on valid JPG/PDF |
| **D** | Persist `piUploadUrls[]` (+ singular `piUploadUrl` = first) | List empty after refresh |
| **E** | Echo URLs on `GET /quotations?status=approved` (AM list) | Files vanish on reload |
| **F** | Honor `existingPiUploadUrlsJson` + `replacePiUploads` for remove/sync | Remove does not stick |

---

## A) Preferred endpoint

```http
POST /api/quotations/:quotationId/pi-upload
Authorization: Bearer <account-management | admin token>
Content-Type: multipart/form-data
```

### Aliases FE tries on 404/403/405/501

1. `POST /quotations/:id/pi-documents`
2. `POST /account-management/quotations/:id/pi-upload`
3. `POST /admin/quotations/:id/pi-upload`
4. `POST /admin/quotations/:id/installer-documents` (PI-only body OK)
5. `POST /quotations/:id/documents`
6. `POST /installer/quotations/:id/documents` (only if AM role allowed)

Ship **one** primary route; aliases are fallbacks.

### Auth

Allow roles: **`account-management`**, **`admin`**, **`superadmin`** (and installer if you reuse the same handler).

---

## B) Multipart fields

| Field | Type | Required | Notes |
|-------|------|----------|--------|
| `piUpload` | **file**, **repeatable** | At least one file **or** a replace/sync of URLs | Multer `maxCount` ≥ **20** |
| `existingPiUploadUrlsJson` | text | Optional | JSON string array of URLs to **keep** |
| `existingPiUploadUrl` | text | Optional | Singular when exactly one retained URL |
| `replacePiUploads` / `replace_pi_uploads` | text `"true"` \| `"false"` | Optional | Default `false` = **append** new files to retained + existing DB list |

### Modes

**1) Upload (append)** — FE default when selecting new files:

```
piUpload=<file1>
piUpload=<file2>
…
existingPiUploadUrlsJson=["https://…/already-saved-1.pdf"]
replacePiUploads=false
```

→ `next = unique([…existingFromDbOrJson, …newlyUploadedUrls])`

**2) Remove / replace list** — FE after user deletes a file (may send **zero** new files):

```
existingPiUploadUrlsJson=["https://…/kept.pdf"]
replacePiUploads=true
```

→ `next = unique(parsed existingPiUploadUrlsJson)` (overwrite stored list)

Optional JSON fallback FE may try:

```http
PATCH /api/quotations/:quotationId/pi-upload
{ "piUploadUrls": ["…"], "replacePiUploads": true }
```

---

## C) Allowed file types

Accept (case-insensitive):

| Kind | MIME / ext |
|------|------------|
| PDF | `application/pdf`, `.pdf` |
| Images | `image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/heic`, `image/heif`, `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.heic`, `.heif` |

Reject others with **400** `VAL_002` and a clear message.  
Suggested max size per file: **15–25 MB** (align with other document uploads).

---

## D) Storage

Prefer the **same columns** as installation PI:

```sql
-- Example (adapt to your schema)
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS pi_upload_url TEXT;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS pi_upload_urls JSONB; -- or TEXT[] / JSON
```

Or store under `documents.piUploadUrls` / `documents.pi_upload_urls` — FE reads both.

Rules:

1. Upload files to S3 / storage; store **public or signed URLs** FE can open.
2. Always set:
   - `piUploadUrls` / `pi_upload_urls` = full array
   - `piUploadUrl` / `pi_upload_url` = `urls[0]` or null if empty
3. Do **not** wipe unrelated payment / installment fields.

---

## E) Success response

```json
{
  "success": true,
  "quotationId": "<uuid>",
  "piUploadUrl": "https://…/first.pdf",
  "piUploadUrls": [
    "https://…/first.pdf",
    "https://…/second.jpg"
  ],
  "pi_upload_url": "https://…/first.pdf",
  "pi_upload_urls": [
    "https://…/first.pdf",
    "https://…/second.jpg"
  ]
}
```

FE also accepts nested `data` / `documents` with the same keys.

---

## F) GET approved list (required echo)

```http
GET /api/quotations?status=approved
Authorization: Bearer <account-management>
```

Each quotation (or nested `documents`) must include:

- `piUploadUrls` / `pi_upload_urls` (array)
- `piUploadUrl` / `pi_upload_url` (first, optional)

Without this, Manage modal shows no files after refresh.

---

## G) Errors

| Status | Code | When |
|--------|------|------|
| 401 | `AUTH_003` | Not logged in |
| 403 | `AUTH_004` | Role not allowed — **also fix allow-list for account-management** |
| 404 | `NOT_001` | Quotation missing |
| 400 | `VAL_002` | Bad MIME / empty when replace=false and no files |
| 413 | — | File too large |

---

## Acceptance checklist

- [ ] AM opens Manage → Upload PI (multiple) → select **2+ PDFs/images** → all appear in list
- [ ] Refresh page → same URLs still listed
- [ ] Remove one file → list updates and stays after refresh
- [ ] Append more files → previous URLs kept
- [ ] Invalid type rejected with clear 400
- [ ] Admin / Installation views that already read `piUploadUrls` see the same files (if shared storage)

---

## Reference (Multer sketch)

```js
const upload = multer({
  storage, // disk or memory → S3
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    const ok =
      file.mimetype === "application/pdf" ||
      file.mimetype.startsWith("image/") ||
      /\.(pdf|jpe?g|png|webp|gif|heic|heif)$/i.test(file.originalname || "")
    cb(ok ? null : new Error("Only PDF or images allowed"), ok)
  },
}).array("piUpload", 20)

// POST /quotations/:id/pi-upload
// 1) Parse existingPiUploadUrlsJson
// 2) Upload req.files → URLs
// 3) If replacePiUploads === "true" → save retained (+ new)
//    else → merge with DB urls + new
// 4) Persist piUploadUrls + piUploadUrl
// 5) Return arrays above
```

---

## Update — Dec 7 2026: echo PI links after upload + on every quotation read

**Problem:** FE showed "No PI documents uploaded yet" after a successful upload because the response/quotation had no file links. FE now falls back to re-reading `GET /quotations/:id`, then to a browser-only preview (lost on refresh) — backend must make this real.

**Required**
1. `POST /quotations/:id/pi-upload` (multipart `piUpload` files, `existingPiUploadUrlsJson`, `replacePiUploads`) must return the FULL list after saving:
   ```json
   { "success": true, "piUploadUrls": ["https://…/a.pdf", "https://…/b.jpg"], "piUploadUrl": "https://…/a.pdf" }
   ```
   (also accepted: `data.piUploadUrls`, `documents.piUploadUrls`, snake_case `pi_upload_urls`, or objects with `url`.) Return public/presignable http(s) URLs, not bare keys.
2. Echo the same `piUploadUrls` / `piUploadUrl` on `GET /quotations`, `GET /quotations/:id`, and the account-management list rows, so Manage shows them after refresh.
3. `replacePiUploads=true` with no files = set the stored list to exactly `existingPiUploadUrlsJson` (removals). FE never sends browser `blob:` URLs.
4. Any role with Account Management write access can upload/remove (not only dealer/installer) — avoid 403.

**Cost of site vendor / Profit vendor:** now computed on FE as PI + file + GST + others + approved site-addition expenses (and Profit vendor = subtotal − that). If backend stores/returns vendor cost or profit, use the same formula; site-addition total comes from `siteAdditionExpenses` (see `BACKEND_SITE_ADDITION_EXPENSES.ts`).

**Backend status (Dec 7 2026): implemented** (inventorybackend HANDOFF §105 / REQUIRED §CX)
- POST returns the full list as real http(s) URLs (`piUploadUrls`, `piUploadUrl`, snake_case, `data.*`, `data.documents.*`).
- `piUploadUrls` / `piUploadUrl` (+ snake_case) echoed on `GET /quotations` (incl. `?status=approved`, `/account-management/quotations`), `GET /quotations/:id` and the admin quotation list — always, even with `includeMedia=false`.
- `replacePiUploads=true` + no files sets the stored list to exactly `existingPiUploadUrlsJson`; `blob:` / `data:` / `file:` entries are ignored, never stored.
- Allowed writers: role `account-management` / `hr`, any login with the **Accounts** access checkbox, and admins. Others still get 403. Account-management-only writers are limited to `approved` quotations (else 404); admins are not.
- Vendor cost / Profit vendor: the backend neither stores nor returns these, so nothing to change.


---

## Update — Dec 7 2026 (2): S3 folder per quotation + public link

Store PI files in S3 like the other quotation documents — **one folder per quotation id, PI in its own sub-folder**:

```
s3://<bucket>/quotations/{quotationId}/pi/{timestamp}-{uuid}-{sanitizedOriginalName}.{ext}
e.g. quotations/QT-AHY7X5/pi/1765102345123-3f2a9c1e-proforma-invoice.pdf
```

(matches `quotations/{quotationId}/documents/…` and `quotations/{quotationId}/final-confirmation/…` used elsewhere.)

Rules
1. `{quotationId}` = the quotation's public id (`QT-…`), never a customer name / file name.
2. Sanitize the original name (`[a-z0-9._-]`, max ~80 chars); keep the real original name in DB if you want to show it.
3. Return and store the **public, directly-openable https link** for each file (public-read object / CDN / bucket URL, or a long-lived presigned URL) — not the bare key. Example: `https://<bucket>.s3.<region>.amazonaws.com/quotations/QT-AHY7X5/pi/1765102345123-…-proforma-invoice.pdf`.
   If the bucket is private, make the stored value a presign-on-read link via the same `/quotations/:id/documents/presign-url` mechanism other documents use — but the list endpoints must still return an openable http(s) URL.
4. Append mode adds new objects to the same `quotations/{id}/pi/` folder; removal (`replacePiUploads=true`) drops the URL from the list and should delete the S3 object (or leave it, but never re-list it).
5. `piUploadUrls[]` (+ `piUploadUrl` first) keep the full public links, echoed on every quotation read (already done).

**Frontend (shipped):** Manage → PI list now shows each file name (opens the public link), the full public URL under it (select-all), and a **Copy link** button. Browser-only previews are labelled "Preview only — not saved on server yet".

Checklist
- [x] Upload creates `quotations/{quotationId}/pi/…` objects
- [x] Response + GET return public https links to those objects
- [x] Link opens in a new tab without login (or via presign) for PDF + images

**Backend status (Dec 7 2026, 2): implemented** (inventorybackend HANDOFF §105 / REQUIRED §CX)
- Objects are written to `quotations/{QT-id}/pi/{timestamp}-{uuid8}-{sanitized-name}.{ext}` (`[a-z0-9._-]`, stem ≤ 80 chars); `{QT-id}` is the quotation's own id. The quotation is looked up first, so a 404 leaves no orphan objects. Real file name kept in `quotation_installation_docs.metadata.originalName`.
- DB stores the object key; **every response and read re-presigns** it (same mechanism as the other documents; TTL `AWS_S3_SIGNED_URL_TTL_SECONDS`, default 7 days) so `piUploadUrls[]` are always openable https links. Objects are stored `Content-Disposition: inline` with the extension's MIME type so PDFs and images open in a new tab. Set `AWS_S3_USE_PUBLIC_READ_ACL=true` if you also want public-read objects.
- Removal (`replacePiUploads=true`) deletes the DB row, then the S3 object, and the file is never re-listed.

**Backend fix (Dec 7 2026, 3):** `GET /quotations/:id` (and installer rows built by `mapInstallationDocumentsForApi`) returned `piUploadUrls: []` even when PI files existed — `piUpload` is also an installation image slot and the slot loop overwrote the PI fields with an empty list. Fixed in `utils/installationDocumentsApi.ts`; verified against real data: detail, `GET /quotations?status=approved` and `/account-management/quotations` now all return the presigned https links. This was the cause of "Preview only".


---

## Dec 7 2026 (3): "PI visible in S3 but gone after refresh" — root cause was FRONTEND

Backend was already correct: upload stores the S3 key (`quotations/{id}/pi/…`) in `quotation_installation_docs` (`docType='installer_pi'`) and every list/detail read echoes presigned https links as `piUploadUrls` / `piUploadUrl` (+ snake_case). **No backend change required.**

The Account Management page whitelisted fields when mapping the list response and dropped `piUploadUrls`, so links vanished on refresh. Fixed in `create-quotation-flow/app/dashboard/account-management/page.tsx` (list mapping keeps `piUploadUrls`/`piUploadUrl`; the installer-queue merge can no longer wipe them).

Only requirement for backend: keep echoing `piUploadUrls` (https, presigned or public) on `GET /account-management/quotations` — already done.
