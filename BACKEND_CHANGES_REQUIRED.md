# Backend Changes Required

## Metering — sync and persistence

- Metering tab placement and modal data come **only from the backend** (no local/session storage for metering stage or saved details).
- After **Save details**, **Move to Approved**, or **Move to MCO**, `GET /api/metering/quotations` (and related list/detail) must return updated `installationStatus` / `meteringStatus`, `meteringApprovedAt`, and `mcoAt` so **Approved** and **MCO** tabs match the database after refresh.

## Metering queue vs actions (`WF_003`)

- **Rule:** Do not return rows in `GET /api/metering/quotations` that a metering user cannot legally complete with the documented API, **or** allow the documented approval path from those stages.
- **Processing tab** (`status=processing`): maps to `pending_metering`, `metering_in_progress` only.
- **Approval path:** For rows the metering UI shows, backend supports at least one of:
  - `PATCH .../status` with `{ "action": "approve" }`, or
  - `{ "action": "start" }` then `{ "action": "approve" }`.
- **Pre-metering fallback:** `start` / `approve` are also allowed from `pending_installer` and `installer_in_progress` so a chained `start` → `approve` does not fail with `WF_003` if such rows ever appear in client state.

## Frontend retry contract (backend support)

Preferred order on the client:

1. `PATCH /api/metering/quotations/{id}/status` with `{ "action": "approve" }`.
2. On `409` / `WF_003`: `{ "action": "start" }` then `{ "action": "approve" }` again.
3. On continued failure: **direct status body** (same semantics as approve / send_to_mco):
   - `PATCH /api/metering/quotations/{id}/status` **or**
   - `PATCH /api/quotations/{id}/metering-status`  
   JSON example:
   ```json
   {
     "installationStatus": "metering_approved",
     "meteringStatus": "metering_approved"
   }
   ```
   For MCO:
   ```json
   { "installationStatus": "mco", "meteringStatus": "mco" }
   ```
   Allowed direct targets when `action` is omitted: **`metering_approved`** | **`mco`** (same guards as `approve` / `send_to_mco`).

## Detail save (`POST /api/metering/quotations/{id}/details`)

- Allowed stages include pre-metering workflow states so users can persist S3 + DB without waiting for a later stage.
- If save is not allowed for the current stage, return **`409`** with `WF_003` and a clear message — **no** “save locally and retry later”; the client should show an error until the stage allows save.

## Modal prefill (queue / save response)

Queue and save responses should expose metering fields consistently (camelCase **and** snake_case aliases where listed):

- `discomName`, `meterType`, `meterNo`, `solarMeterNo`, `netMeterNo`
- `meterDocumentImageUrl`, `meterDocumentUrl`, `meter_document_url`
- `meterDocumentName`, `meter_document_name`

## References (frontend)

- Metering dashboard save/status: `app/dashboard/metering/page.tsx`
- Primary metering API: `PATCH /api/metering/quotations/{id}/status`
- Quotation-scoped fallback: `PATCH /api/quotations/{id}/metering-status`

---

## Installer completion upload — §6.4.C (implemented in API)

**Routes (equivalent):**

- `POST /api/installer/quotations/{quotationId}/documents` (multipart)
- `POST /api/quotations/{quotationId}/installer-documents` (multipart) — same handler; use when the client must call a quotation-prefixed URL.

**Auth:** `authorizeInstallerOrAdmin` — quotation **dealer** admins (`req.dealer.role === admin`), inventory **admin** / **super-admin** / **super-admin-manager**, **installer**, and **installation-team** JWTs.

Single-file slot uploads also accept `POST /api/quotations/{quotationId}/installer-documents/upload` (same as installer-prefixed single upload; uses installer multer limits).

### §6.4.C.1 — Admin vs installer file validation

- **Installer / installation-team:** unchanged — at least one of files, URL doc refs, site dimensions (cm/feet), or `extraExpensesJson` is required (`VAL_002` when empty). When `installationStatus=installer_approved`, at least one existing `site_completion_image` doc is required (`WF_002`).
- **Admin:** multipart may contain **no files**. A payload is accepted when it includes any of: files, URL docs, site/feet signals, parsed extra expenses, **or** (metadata-only) `installationStatus`, `installerRemarks`, or `remarks` text fields. When `installationStatus=installer_approved`, **do not** require site completion images (`WF_002` skipped for admin).

### §6.4.C.2 — Leg validation (cm)

- **Installer / installation-team:** if any cm leg field is non-empty, **both** back and front legs must be positive numbers; optional mid must be positive when provided (existing behavior).
- **Admin:** empty `siteLength` / `siteHeight` / `siteWidth` (and `*LegCm` aliases) are treated as omitted — no `400` for “missing legs” when all are empty. When a leg field **is** provided, that value alone must be a positive number (partial updates).

### Audit / FK note

- On admin-driven `installer_approved`, `installerId` on the quotation is **not** overwritten with the admin user id (preserves the real installer when present).
- `QuotationInstallationDoc.uploadedBy*` uses `req.user?.id` / `req.dealer?.id` and matching role for attribution.

### §6.4.C.3 — Partial Approved + multi PI (Jul 2026)

**Handoff:** `BACKEND_INSTALLATION_PARTIAL_AND_METERING.md`.

- `installationStatus=installer_partial_approved` (or flags `installationPartialApproved=true`) — partial photo set; **not** Approved Installation; **Send to Metering blocked**.
- Full approve clears partial flags and sets `installer_approved` + `installerApprovedAt`.
- Optional text: `existingInstallationImageUrlsJson`, `existingPiUploadUrl`, `existingPiUploadUrlsJson`; merge with new `installerCompletionImages` / repeated `piUpload`.
- GET returns `piUploadUrls[]` (keep singular `piUploadUrl`).
- Metering details POST/GET: `remarks` + `authorizedRepresentative` / `authorized_representative`.

### Meter Installation Pending + WCC (Jul 2026)

**Handoff:** `BACKEND_METER_INSTALLATION_PENDING.md`.

- Status `meter_installation_pending` from `metering_approved`; GET returns it as `meteringStatus`.
- To MCO: `meter_installation_pending` → `mco` (legacy from `metering_approved` still allowed).
- Details POST accepts `meterInstallationPhoto` / `plantLivePhoto` (+ snake_case), `discomLocation`, WCC fields; echoes browsable URLs + names.

### L.2 Meter in Discom → WCC Pending → Meter Installation Pending (Jul 2026) — IMPLEMENTED

**Handoff:** `BACKEND_METERING_DISCOM_WCC_METER_INSTALL.md`.

| # | Change | Status |
|---|--------|--------|
| 1 | Persist `meter_installation_pending` on ops PATCH; echo on GET | Done |
| 2 | Allow `metering_approved` → `meter_installation_pending` (idempotent) | Done |
| 3 | Allow `meter_installation_pending` → `mco` (no false `WF_003`) | Done |
| 4 | Persist `meteringWccAfterDiscom` (+ At); clear on MIP / MCO / pending_metering | Done |
| 5 | WCC save outcomes via status PATCH: entry → `pending_metering`; post-Discom → MIP | Done (accept both) |
| 6 | Admin list row payload (Address, Discom, Remarks, Assigned, `pricing`, `statusUpdatedAt`) | Done — handoff §8 |

**Set flag:** `PATCH /api/admin/quotations/{id}/metering-wcc-after-discom` `{ "meteringWccAfterDiscom": true }`  
or same fields on `installation-status` / `workflow-status` while stage is `metering_approved`.  
**Reject** if installation not fully approved (`installer_partial_approved` / missing `installerApprovedAt`).

---

## §X — Quotation PDF display (panel range keys, May 2026)

**Handoff summary:** `BACKEND_CHANGES_HANDOFF.md` §2, §2.5, §2.6, §2.7. **Status: implemented** (incl. Tata DCR `tata_530_570`, commercial PDF flag, proposal PDF dates + refetch-before-download contract). See also **§X.9** (unchanged PDF flags).

### X.1 — Persist on `quotation_products`

| Field | Scope |
|-------|--------|
| `pdfPanelRangeKey` | Single / DCR / Non-DCR panel line |
| `pdfDcrPanelRangeKey` | BOTH — DCR |
| `pdfNonDcrPanelRangeKey` | BOTH — Non-DCR |
| `pdfCommercialSet` | Commercial set — hide page 3 T&C subsidy rows (Central/State Subsidy, disclaimer, consent; “subsidy” stripped from agreement text). App pricing unchanged. Boolean; snake_case `pdf_commercial_set`. **Implemented** — checkbox persists via GET `products`. |

**Allowed keys** (`PDF_PANEL_RANGE_KEYS`):

| Key | PDF label |
|-----|-----------|
| `waaree_540_560_bifacial` | 540-560W Bifacial |
| `waaree_580_700_bifacial_topcon` | 580-700W Bifacial Topcon |
| **`waaree_580_620`** | **580W - 620W N-Type Bifacial Topcon** (replaces legacy `waaree_580_630`; legacy still accepted on GET/PATCH and mapped → new key on save) |
| `adani_540_580_bifacial` | 540-580W Bifacial |
| `adani_610_625_bifacial_topcon` | 610-625W Bifacial Topcon |
| `premier_600_625_bifacial_topcon` | 600-625W Bifacial Topcon |
| **`tata_530_570`** | **530W - 570W** (Tata DCR only) |
| **`premier_energy_600_610`** | **600W - 610W Topcon Bifacial** (Crompton DCR set — §27) |

Snake_case: `pdf_panel_range_key`, `pdf_dcr_panel_range_key`, `pdf_non_dcr_panel_range_key`.

**PATCH clear:** send `pdfPanelRangeKey: ""` / `null` — `buildQuotationProductPdfPersistFieldsForUpdate` clears DB values; omitted keys unchanged on partial PATCH. For `pdfCommercialSet`, send `false` or explicit field to clear (defaults `false` on create).

**Migration:** `20260607120000-add-pdf-commercial-set-to-quotation-products.js`.

**Endpoints:** `POST /api/quotations`, `PATCH /api/quotations/{id}/products`, `GET` list/detail — echo camelCase + snake_case via `quotationProductPdfDisplayApiFields`.

### X.2 — PDF display semantics (client-generated; keys must round-trip)

- Range key set → panel line uses **range label**, not “As per the set” for wattage.
- **Tata DCR** + `tata_530_570` → inverter PDF line = **“As per the set”** (package BOM) regardless of stored catalog inverter fields.
- TOPCon technology note when key contains `topcon`.

### X.3 — Combined brand strings

- `inverterBrand`: `Vsole/Xwatt/Saatvik`, `Vsole/Xwatt`, **`Crompton`** (Crompton DCR set), catalog brands, **`As per the set`** (Tata DCR only)
- `meterBrand`: `L&T/HPL/Genus/Secure` (+ catalog brands)

### X.4 — Panel quantity

`panelQuantity` / `dcrPanelQuantity` / `nonDcrPanelQuantity` may be **0** when matching `pdf*PanelRangeKey` is set (`hasPdfPanelRangeKey` in Zod). Tata DCR package sets also bypass strict qty when `isTataDcrPackageSet`. Crompton DCR set bypasses via `isCromptonDcrSet` (§27).

### X.5 — Not used in pricing

PDF keys are **not** passed into `calculatePricing` or catalog SKU pricing validation.

### X.6 — `VAL_003` exceptions (Tata DCR package sets)

When `systemType === 'dcr'` and `panelBrand === 'Tata'`, `validateProductSelection` delegates to `validateTataDcrProductSelection` (`utils/quotationTataDcrValidation.ts`):

```typescript
// Pseudocode — see utils/quotationTataDcrValidation.ts
if (isTataDcrPackageSet(products)) {
  // Allow: As per the set / As per Set, 530W, qty 0 with tata_530_570,
  // structure 3.1kW / 5.1kW / 3–10kW, Vsole/Xwatt inverter placeholders
  return validateTataDcrProductSelection(products, catalog);
}
```

**Example persisted `products` after Tata 5.1kW save:**

```json
{
  "systemType": "dcr",
  "phase": "1-Phase",
  "panelBrand": "Tata",
  "panelSize": "530W",
  "panelQuantity": 10,
  "inverterBrand": "Vsole/Xwatt",
  "inverterSize": "5kW",
  "structureSize": "5kW",
  "systemPrice": 310000,
  "pdfPanelRangeKey": "tata_530_570",
  "pdf_panel_range_key": "tata_530_570"
}
```

### X.7 — Pricing tables API (optional)

`GET /api/quotations/pricing-tables` — when DB `dcr` empty, defaults include Tata DCR rows (`utils/defaultPricingTables.ts`, 3.1/5.1/6/8/10 kW; 5.1kW 1-Phase = ₹3,10,000).

**Legacy:** `pdfUsePanelSizeRange`, `pdfUseInverterBrandOptions` — old rows only.

**Migration:** `20260521120000-add-pdf-panel-range-keys-to-quotation-products.js`, `20260607120000-add-pdf-commercial-set-to-quotation-products.js`.

**Code:** `utils/quotationProductPdfDisplay.ts`, `utils/quotationTataDcrValidation.ts`, `controllers/quotationController.ts`.

### X.8 — Proposal PDF dates (`updatedAt`, `validUntil`) (Jun 2026)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §2.7. **Status: implemented.**

**Frontend:** `lib/quotation-proposal-document.ts` (`normalizeQuotationTimestamps`, `resolveProposalQuotationDates`), `components/quotation-details-dialog.tsx` (refetches `GET /quotations/{id}` before Download PDF), `components/quotation-proposal-pdf.tsx`.

**Frontend → PDF field mapping** (`PROPOSAL_VALIDITY_DAYS = 7`):

| PDF field | Frontend resolves from |
|-----------|-------------------------|
| **Updated** | `updatedAt` → else `createdAt` → else `validUntil − 7 days` |
| **Valid Until** | Updated date + 7 days |

**Backend must** return accurate timestamps on `GET /api/quotations/{id}` (the download path refetches by id, not list cache).

| Field | When set / returned |
|-------|---------------------|
| `createdAt` / `created_at` | Always on GET list, GET by id, create response |
| `updatedAt` / `updated_at` | GET list + GET by id; bumped on products/pricing/discount PATCH |
| `validUntil` / `valid_until` | `updatedAt + 7 days` on create and on products/pricing/discount update |

**PATCH handlers that bump `updated_at`:**

| Method | Path |
|--------|------|
| `PATCH` | `/api/quotations/{id}/products` |
| `PATCH` | `/api/quotations/{id}/pricing` |
| `PATCH` | `/api/quotations/{id}/discount` (if still used) |

Each PATCH response includes the new `updatedAt` (and `validUntil` when recomputed).

**Helpers:** `utils/quotationApiJson.ts` — `QUOTATION_PROPOSAL_VALIDITY_DAYS` (7), `computeQuotationValidUntil`, `quotationProposalDateApiFields`, `touchQuotationProposalValidity`.

**Does not affect:** subsidy amounts, `centralSubsidy` / `stateSubsidy`, or catalog pricing — dates are PDF-display only.

**No new endpoints** — existing quotation routes only.

**Example GET by id** (used immediately before PDF download):

```json
{
  "id": "QT-HTIV24",
  "createdAt": "2026-04-20T10:00:00.000Z",
  "updatedAt": "2026-04-27T09:30:00.000Z",
  "validUntil": "2026-05-04T09:30:00.000Z",
  "products": {
    "pdfCommercialSet": false,
    "pdf_commercial_set": false
  }
}
```

### X.9 — Existing PDF flags (unchanged, still required)

| Item | Status |
|------|--------|
| `pdfPanelRangeKey`, `pdfDcrPanelRangeKey`, `pdfNonDcrPanelRangeKey` | Persist + GET echo |
| `PATCH …/products` after `POST` create | Required for PDF keys |
| Clear range keys on `""` / `null` | `buildQuotationProductPdfPersistFieldsForUpdate` |
| `dealer` on GET by id | List + detail |
| Do not strip unknown products keys on partial PATCH | Same as range keys |

### X.10 — Proposal PDF pricing breakdown (Jul 2026) — no API change

Frontend-only PDF display (see frontend `BACKEND_CHANGES_REQUIRED.md` §I):

- Pricing table shows **Central Subsidy only** (not State Subsidy).
- Label **Total price After subsidy** = `subtotal − centralSubsidy` (state is **not** deducted in that footer).
- Blank middle page with state subsidy present was a frontend pagination bug (fixed in `quotation-details-dialog.tsx`).

**Backend:** keep returning numeric `centralSubsidy`, `stateSubsidy`, `totalSubsidy`, `amountAfterSubsidy`, `finalAmount` on GET. Do not drop `stateSubsidy` from the API. **No new endpoints.**

**Related (required, separate):** Commercial DCR/BOTH must not require `centralSubsidy` — `BACKEND_COMMERCIAL_DCR_SUBSIDY.md` / create + products/pricing PATCH.

---

## §Y — Quick handoff (May 2026)

| Priority | Topic | Status |
|----------|--------|--------|
| **High** | Payment Management → Installation release | **Done** — §M.0, HANDOFF §17, `BACKEND_INSTALLATION_RELEASE.md` |
| **High** | Final confirmation document uploads | **Done** — §M, HANDOFF §20 |
| **High** | Quotations tab → Send to Metering (`pending_metering`) | **Done** — §L.1, HANDOFF §21 |
| **High** | Meter in Discom → WCC → Meter Installation Pending | **Done** — §L.2, `BACKEND_METERING_DISCOM_WCC_METER_INSTALL.md` |
| **High** | Final Settlement (absolute discountAmount + remaining) | **Done** — §AD, `BACKEND_FINAL_SETTLEMENT.md` |
| **High** | Inventory decimal prices + `products.unit` + kg→pieces | **Done** — §N, HANDOFF §18, `BACKEND_CHANGES_DECIMAL_PRICE_KG_TO_PIECES.md` |
| **Medium** | Admin Visitor Reports `GET /api/admin/visits` | **Done** — §Z, HANDOFF §19 |
| **High** | Tata DCR + `tata_530_570` + `VAL_003` fix | **Done** — §X.6, HANDOFF §2.6 |
| **Medium** | Commercial PDF flag `pdfCommercialSet` | **Done** — §X.1, HANDOFF §2.5 |
| **High** | Commercial DCR/BOTH skip `centralSubsidy` required | **Done** — `BACKEND_COMMERCIAL_DCR_SUBSIDY.md` (`6851388` + local Zod/controller harden) |
| **Medium** | Proposal PDF dates (`updatedAt`, `validUntil` +7d) | **Done** — §X.8, HANDOFF §2.7 |
| **Info** | PDF pricing: central-only / total after subsidy | **No API change** — §X.10 |
| **High** | Persist/return `pdf_panel_range_key` on GET | **Done** |
| **High** | HR upload live counts | **Done** — §7.8 |
| **High** | Calling queue `LEAD_004` + remarks | **Done** — §E |
| **High** | In-progress lead stays `currentLead` until Submit | **Done** — §E.1, HANDOFF §4.5.1 |
| **High** | Reschedule / Decision Pending Submit (no 500) | **Done** — §E.2, HANDOFF §4.5.2 |
| **Medium** | Tata pricing in `GET /pricing-tables` | **Done** (defaults) |

Until GET echoes `pdf_panel_range_key`, frontend overview/PDF may show wrong panel text after full reload despite client-side inference.

---

## §7.9 — Dealer dashboard Total Value (approved quotations)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §6.

- `GET /api/quotations` (dealer): each row has `status`, `finalAmount`, `totalAmount`, `pricing.*` amounts.
- `GET /api/dealers/me/dashboard-stats`: `approvedQuotationCount`, `approvedQuotationValue` (approved rows only).
- Admin approve sets `status: approved` (existing `updateQuotationStatus`).

---

## Visitor complete visit + quotation documents (implemented)

| Feature | Path | Notes |
|---------|------|--------|
| Complete visit | `PATCH /api/visits/{id}/complete` | S3 multipart, presigned URLs on GET |
| KYC documents | `PATCH /api/quotations/{id}/documents` | Partial multipart, allowlisted fields |
| Documents ZIP | `GET /api/quotations/{id}/documents/zip` | Server-side S3 fetch; skips missing files |
| Presign | `GET /api/quotations/{id}/documents/view-url` | Private bucket browse |

### `propertyDocumentPdf` — optional (Jul 2026)

Admin/dealer **Document Submission** may submit without Property Documents (PDF). **No new endpoint** — existing partial PATCH behavior.

| Item | Backend behavior |
|------|------------------|
| Validation | `propertyDocumentPdf` is **not** required on document submit (`quotationDocumentsSchema` + controller) |
| Partial update | Omitted file part → keep existing URL/key; never uploaded → `null` |
| Storage | `quotation_documents.propertyDocumentPdf` nullable |
| When uploaded | PDF only (`application/pdf`); replaces stored reference |
| ZIP download | Skips missing property PDF (non-fatal; noted in manifest) |
| Unchanged | Field name `propertyDocumentPdf` / `property_document_pdf`; other required fields (`phoneNumber`, `emailId`, `electricityKno` for dealer KYC) unchanged |

**Quick test:** Submit from admin without Property Documents → expect **200**, not **400** mentioning property PDF.

**If 400 persists:** Check error `details[]` — likely missing KYC text (`phoneNumber` / `emailId` / `electricityKno`), not the property PDF.

---

## Payment Management — installment count filter (client-side)

**No new API work** is required for the Account Management **installment count** dropdown. The SPA filters loaded rows by `phases.length` (aliases: `installments`, `paymentPhases`, `payment_phases`).

### What the backend must already return

- **`GET /api/quotations?status=approved`** (account-management JWT): each quotation includes the current installment/phase array under all three keys above.
- After **`PATCH` / `PUT` `/api/quotations/{quotationId}/installments`** (or `payment-details` / `payment-mode` aliases), the next **GET** must reflect saved phases (read-after-write).

### Troubleshooting wrong counts in UI

- Usually **missing or stale `installments[]`** on list/detail GET, not frontend filter logic.
- Verify `quotation_payment_phases` (or equivalent) rows exist for that `quotationId`.

### Optional (performance only)

- `GET /api/quotations?status=approved&installmentCount=2` — server-side filter if approved list grows very large.

### Related (optional, separate features)

| Area | Note |
|------|------|
| Dealers by Revenue | `statusApprovedAt` / `approved_at` when admin approves |
| Active dealers | `GET /api/dealers?isActive=true` |
| Duplicate customer search | Return `dealer` / `dealerName` on quotation rows |
| Compliant senior | When `isCompliantSenior=true`, require contact + 4 compliant images only (text bank/PAN fields optional) — **implemented** |

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §12.

---

## §6.5 — Account Management list fields (Payment Management + Overview)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §12, §13.

### Payment Management (`GET /api/quotations?status=approved`, account-management JWT)

Each row must include:

| Field | Notes |
|-------|--------|
| `dealerId`, `dealer_id`, `dealer` | Client-side dealer filter |
| `statusApprovedAt`, `fileLoginAt` | Date-range filters |
| `paymentType`, `paymentStatus`, `paymentMode`, `bankName`, `bankIfsc` | Payment filters |
| `installments`, `paymentPhases`, `payment_phases` | Installment count = array length |
| `subtotal`, `remaining`, `remainingAmount` | Amounts |

**Installment count filter:** frontend-only — no `?installmentCount=` unless list performance requires it.

---

## §AB — Installment replace on save (Account Management)

**Status:** Implemented — `utils/quotationPaymentPhases.ts`, `updateQuotationPaymentDetails`  
**Reference:** `BACKEND_INSTALLMENT_REPLACE.ts`

### Problem

Removing installments and submitting caused deleted rows to return on refresh (upsert-by-`phase_number` left orphans).

### Fix

| Trigger | Behavior |
|---------|----------|
| `PUT /api/quotations/{id}/installments` | Always replace (delete all + insert body) |
| `PATCH …/installments` | Always replace |
| `PATCH …/payment-details` + `replaceInstallments: true` or `replace: true` | Replace |
| `PATCH …/payment-details` without replace flags | Legacy upsert |
| `PATCH …/installation-release` only | Does **not** touch installments |

`phases: []` clears all installment rows.

### QA

| # | Action | Expected |
|---|--------|----------|
| 1 | 3 phases → save 2 | GET returns 2 rows |
| 2 | Save `phases: []` | GET returns 0 rows |
| 3 | Hard refresh | Count unchanged |
| 4 | Release-only PATCH | Installments unchanged |

---

## §AD — Final Settlement (Account Management) — IMPLEMENTED

**Handoff:** `BACKEND_FINAL_SETTLEMENT.md`.

Settlement amount = **Remaining only** → absolute `discountAmount`. **Do not** rewrite installments.

**FE call order:** (1) `PATCH /pricing` `{ discountAmount }` (no `subtotal`) → (2) `PATCH /payment-details` **without phases** (`paymentStatus=completed`, `remaining=0`, `finalSettlement*`) → refresh.

| # | Behavior |
|---|----------|
| 1 | `PATCH /pricing` absolute `discountAmount`; `subtotal` optional |
| 2 | Status-only `payment-details` skips VAL_012 (paid vs payable) — no phase rewrite |
| 3 | `remaining = amountAfterSubsidy − discountAmount − paid` |
| 4 | Never return `remaining:0` / `completed` while unpaid gap exists without discount |
| 5 | GET returns `discountAmount`, remaining, `paymentStatus`, installments |
| 6 | `account-management` on pricing + payment-details (+ optional `POST /final-settlement`) |

Optional: `POST /quotations/{id}/final-settlement` `{ "amount": 2000 }`.

---

## §AC — Payment Excel Customer Journey columns (Account Management)

**Status:** Implemented — `utils/paymentExcelJourneyStatus.ts`  
**Reference:** `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts`  
**No new endpoint** — CSV export is client-side.

### Required on `GET /api/quotations?status=approved`

| Field | Purpose |
|-------|---------|
| `status` | Admin Approval stage |
| `installationStatus` / `installation_status` | Installation stage + File Status derivation |
| `meteringStatus` / `meteringStage` / `mcoStatus` | Metering stage |
| `installments` / `paymentPhases` | Installment count |

Missing `installationStatus` → Excel shows **Workflow Pending** for all rows after refresh.

### Optional pre-computed labels

```json
{
  "journeyStageProgress": {
    "adminApproval": "completed",
    "installation": "in_progress",
    "metering": "not_started",
    "finalConfirmation": "not_started"
  },
  "fileStatus": "Pending Metering",
  "adminApprovalStatus": "Approved",
  "installationStatusLabel": "Pending Metering",
  "meteringStatusLabel": "Pending",
  "finalConfirmationStatusLabel": "Approved"
}
```

### QA

| # | Check |
|---|--------|
| 1 | Approved list row includes `installationStatus` + `meteringStatus` |
| 2 | After workflow PATCH, GET reflects new `installationStatus` |
| 3 | `installments.length` matches saved phase count |
| 4 | `fileStatus` not always `Workflow Pending` when installation progressed |

---

## §AD — Super Admin on Quotation Admin Login + Inventory data (Jul 2026)

**Status:** Implemented — `utils/inventoryRole.ts`, `quotationAuthController.login`, `authorizeAdmin`, inventory `authenticate`  
**Reference:** `BACKEND_SUPER_ADMIN_QUOTATION_LOGIN.ts`  
**Frontend:** `/login` → Admin Panel → Accounts → Open Inventory (`/dashboard/inventory`)

### Requirements

| # | Requirement |
|---|-------------|
| 1 | `POST /api/auth/login` accepts inventory `users` with super-admin credentials |
| 2 | Response `user.role` is canonical **`super-admin`** (normalize `superadmin` / `super_admin`) |
| 3 | JWT access + refresh claims use the same canonical role |
| 4 | `/api/admin/*` allows `super-admin` the same as admin — **do not** require `username === "admin"` |
| 5 | Same Bearer from `/auth/login` works on inventory routes (`middleware/auth.ts`) — no separate inventory-only login for this SPA |
| 6 | Super-admin inventory scope is **full** (all products, admins, stock-requests, sales, stock-returns) |

### Inventory endpoints (super-admin full scope)

| Method | Path |
|--------|------|
| GET | `/api/products`, `/api/users?role=admin`, `/api/users` (agents), `/api/stock-requests`, `/api/sales`, `/api/stock-returns` |
| POST/PATCH | create product / add stock / create+dispatch stock-request / approve sale / process return (existing role gates) |

### Auth notes

- Quotation admin JWT (`req.dealer.role === 'admin'`) remains valid for `/admin/*`.
- Inventory super-admin JWT is accepted via `authorizeAdmin` → `isInventoryAdminLikeRole`.
- Shared secret: `JWT_SECRET` (same for quotation + inventory).

### QA

| # | Check |
|---|--------|
| 1 | Login as `superadmin` → `data.user.role === "super-admin"` |
| 2 | Decode JWT → `role: "super-admin"` |
| 3 | `GET /api/admin/quotations` with that token → 200 |
| 4 | `GET /api/products` + `GET /api/users?role=admin` with same token → non-empty (full scope) |
| 5 | No 403 solely because username is not `"admin"` |

### AD.5.1 — Known SPA error: `Invalid token or user inactive` on `GET /users`

**Status:** Fixed — `tryAuthenticateQuotationAdminForInventory` in `middleware/auth.ts`

| Item | Detail |
|------|--------|
| Symptom | Accounts → Open Inventory shows red banner; `GET /users` → 401 `Invalid token or user inactive` while `GET /products` works |
| Why products work | `GET /api/products` is public (no auth middleware) |
| Why /users failed | Inventory `authenticate` only loaded `users` by JWT `id`. Quotation Admin JWT `id` is a **Dealer** id |
| Fix | Accept Dealer JWT with `role: "admin"` + `isActive` → inventory session with **`req.user.role = "super-admin"`**, `authSource: "quotation-admin"` |
| Allow-list | Inventory `super-admin` **and** quotation Admin (Dealer) — same inventory capabilities |
| Scope | Quotation Admin ≡ Super Admin on `/users`, `/products`, `/stock-requests`, `/sales`, `/stock-returns`, `/admin-inventory`, etc. |

**QA:** Quotation Admin token → `GET /api/users` and `GET /api/users/agents` → **200** (not 401).  
**No second login:** Same token → `GET /api/inventory-auth/me` → 200 with `requiresInventoryLogin: false` (do not force `/inventory-auth/login`).

### Review & Dispatch — `dispatched_by_id` FK (Jul 2026) — IMPLEMENTED

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §16 · **Ref:** `BACKEND_STOCK_REQUESTS_DISPATCHED_BY.ts`

`POST /api/stock-requests/:id/dispatch` resolves/upserts an inventory `users` row before writing `dispatched_by_id` (body id → JWT id → upsert). Missing actor → **400 `INV_USER_MISSING`** (never raw `stock_requests_dispatched_by_id_fkey`).

### Agent Record Sale — `sales_created_by_fkey` (Jul 2026) — IMPLEMENTED

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §20 · **Ref:** `BACKEND_SALES_CREATED_BY.ts`

`POST /api/sales` resolves/upserts an inventory `users` row before writing `sales.created_by` (body `created_by` / `createdBy` / `created_by_id` / `createdById` → JWT id → upsert). Missing actor → **400 `INV_USER_MISSING`** (never raw `sales_created_by_fkey`).

### Agent sell-from-admin — use `admin_inventory` (Jul 2026) — IMPLEMENTED

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §21 · **Ref:** `BACKEND_SALES_ADMIN_STOCK.ts`

When body has `admin_id` / `adminId` / `sell_from_admin_id` / `stock_admin_id` (or `stock_source: "admin"` / `use_admin_stock`), `POST /api/sales` checks and deducts **`admin_inventory` only** — never central `products.quantity`. Short → **400 `INSUFFICIENT_ADMIN_STOCK`**. Persists `sales.admin_id`.

### Sale line items — qty / unit_price (Jul 2026) — IMPLEMENTED

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §22 · **Ref:** `BACKEND_SALES_LINE_ITEMS.ts`

`POST /sales` persists each line's `quantity`, `unit_price`, `gst_rate`, and line amount (`line_total` / `subtotal`). `GET /sales` and `GET /sales/:id` return those as numbers plus aliases and nested `product: { id, name }`.

### Quotations — revise system + revert (Jul 2026) — IMPLEMENTED

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §23 · **Ref:** `BACKEND_QUOTATION_SYSTEM_HISTORY.ts`

`quotations.systemHistory` JSONB. `PATCH /quotations/:id/products` pushes `{ products, pricing, label, savedAt }` before overwrite (cap 10). Pricing-only PATCH does not push. `GET /quotations/:id` returns `systemHistory` / `canRevertSystem` / `previousSystemLabel`. `POST /quotations/:id/revert-system` swaps current ↔ last history (same id; customer unchanged).

### Quotations — additional quotation same customer (Jul 2026) — IMPLEMENTED

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §23 · **Ref:** `BACKEND_QUOTATION_SYSTEM_HISTORY.ts`

`POST /quotations` with `allowAdditionalQuotation` / `allowDuplicateMobile` / `sourceQuotationId` (aliases) **skips** duplicate-mobile 409 and creates a **new** row (same `customer_id`; old quotation unchanged). Optional `sourceQuotationId` + `notes` persisted. Without flags, duplicate protection remains.

`quotations.isCurrent`: new additional create → new row current, siblings previous. Restore via `POST /quotations/:id/restore-current` (also `POST …/set-current` and `PATCH /quotations/:id` with `{ isCurrent: true }`). `GET /quotations` returns `isCurrent` / `is_current` (+ `sourceQuotationId`). List UI: one current row + History/Restore.

### Payment Excel / FILE STATUS (§24–§25) — IMPLEMENTED

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §24–§25 · **Ref:** `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts`

- **Metering:** Pending / In Progress / Completed (WCC via `meteringWccAfterDiscom`)
- **Installation:** Pending / In Progress / Approved — `installer_in_progress` stays Pending; Partial → In Progress; `installer_approved` → Approved  
- `GET /quotations?status=approved` returns release flags, `installationPartialApproved`, `installerApprovedAt`, plus `journeyStageProgress` / `installationFileStatus` / `meteringFileStatus`

### Installation completion Multer (§26) — IMPLEMENTED

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §26 · **Ref:** `BACKEND_INSTALLATION_COMPLETION_MULTER.ts`

Installer-completion POST uses Multer `.any()` (aggregate `installerCompletionImages` + `piUpload` + per-field). Admin/installer routes share the handler. `POST /quotations/:id/documents` routes completion payloads to that handler (do not use KYC PATCH for this).

---

### Admin Overview kW — verify list payload (no new endpoint)

**Frontend computes kW client-side** from the admin quotation list (`GET /api/admin/quotations`). No mandatory new API unless you add optional server aggregates or a stored `system_kw` column.

**Confirm each approved row includes one of:**

- **`products`** with `systemType`, panel size/qty (DCR, BOTH, or `customPanels[]`), optional `inverterSize` — **preferred; implemented** via `quotationProductsApiFields()`
- Flat root fields (`panel_size`, …) — not on `quotations` table; rely on `products`
- Precomputed `systemKw` / `system_kw` — **implemented** on list + detail; persisted in `quotations.system_kw` on product save / approve

**Also on list rows (revenue + filters):** `status`, `statusApprovedAt` / `approved_at`, `dealerId`, `dealer`, `subtotal`.

| Verification | Status |
|--------------|--------|
| Full `products` on admin list | ✅ |
| `statusApprovedAt` on approve | ✅ |
| Root `dealerId` + nested `dealer` | ✅ |
| `system_kw` column + backfill | ✅ `database/migrations/add_system_kw_to_quotations.sql` |

**kW still 0 after frontend fix?** Check API row: `products.panelSize` / `panelQuantity` (or BOTH/customize fields) — usually missing product data, not a missing endpoint.

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §13.

---

## §6.5.1 — Admin Overview dealer capacity (kW sum)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §13.

**Feature:** Admin **Overview → Dealers by Revenue** shows per-dealer **total kW** = sum of system size from **approved** quotations in the selected date range. **No new endpoint** if `GET /api/admin/quotations` rows include product/size data.

**Frontend:** `lib/merge-quotation-products.ts`, `lib/quotation-system-kw.ts`, `app/dashboard/admin/page.tsx`.

### Required on `GET /api/admin/quotations` (each row)

| Field | Purpose |
|-------|---------|
| `status` | Must be `approved` for kW to count |
| `statusApprovedAt` / `status_approved_at` / `approvedAt` | Approval-date filter |
| `dealerId` / `dealer_id` | Group by dealer |
| Product / size data | See sources below |
| `subtotal` | Revenue |

### Product data — at least one source populated

Frontend merges (priority order handled in `lib/merge-quotation-products.ts`):

| Source | Example | Backend |
|--------|---------|---------|
| `products` | `{ "systemType": "non-dcr", "panelSize": "550W", "panelQuantity": 12 }` | ✅ |
| `quotationProduct` | Same as joined row | ✅ alias of `products` |
| `quotationProducts[]` | First row used | ✅ `[merged]` |
| Flat root fields | `panel_size`, `panel_quantity`, … | ❌ not on quotations table |
| Precomputed | `systemKw: 6.6` or `systemSize: "6.6kW"` | ✅ computed on list |

**Anti-pattern:** `products: {}` with no panel fields anywhere → **0 kW** while revenue works.

### Fields by system type

| `systemType` | Fields for kW |
|--------------|---------------|
| `dcr` / `non-dcr` | `panelSize`, `panelQuantity` |
| `both` | `dcrPanelSize`, `dcrPanelQuantity`, `nonDcrPanelSize`, `nonDcrPanelQuantity` |
| `customize` | `customPanels[]` `{ size, quantity }` |
| Fallback | `inverterSize`, `structureSize` |

### kW calculation

```
kW = (parseW(panelSize) × panelQuantity) / 1000
```

BOTH: sum DCR + Non-DCR. CUSTOMIZE: sum all custom panel rows.

### Backend checklist

| Item | Status |
|------|--------|
| List includes product data (`products` / `quotationProduct`) | ✅ |
| Empty `products: {}` only when no `quotation_products` row | Verify data |
| `statusApprovedAt` on approve | ✅ |
| Return `systemKw` / `system_kw` on list | ✅ |
| Persist `system_kw` DB column | Optional |
| `GET /admin/overview/dealer-stats` | Optional |

### Optional SQL

```sql
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS system_kw NUMERIC(10,2) NULL;
```

Set on create/update from products; return as `systemKw` / `system_kw` on list (frontend uses first when present).

---

## §6.5.2 — Admin Overview first paint and stats endpoint optimization

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §7.2.

### Problem

On first Admin Overview load, cards may render as `0` / `₹0.0L` while full quotation list APIs are still loading.

### Required backend behavior

| Item | Requirement |
|------|-------------|
| Endpoint | Keep `GET /api/admin/statistics` lightweight and dedicated for card counters |
| Response shape | Stable keys for quick frontend mapping: `overview.totalQuotations`, `overview.totalRevenue`, `thisMonth.quotations`, `thisMonth.revenue`, `thisMonth.approvedCustomers` |
| Query model | DB-side aggregates only (`COUNT`, `SUM`, `COUNT DISTINCT`, grouped queries); avoid full-row serialization for stats |
| Isolation | Card counters must not depend on heavy `/api/admin/quotations` response timing |

### Query plan (recommended)

- Parallelize independent stats with `Promise.all`.
- Use grouped queries for status and top-dealer blocks.
- Keep date-window filters index-friendly and avoid non-sargable expressions.

### Caching

| Topic | Requirement |
|-------|-------------|
| TTL | Short cache (recommended 10–30s; acceptable up to 60s) |
| Scope | Key by request filters (`startDate`, `endDate`, dealer filter) |
| Invalidation | Clear or refresh cache after writes that affect overview counters |

### Index guidance

Recommended indexes (or equivalents):
- `quotations(status, createdAt)`
- `quotations(statusApprovedAt)` for approval-window metrics
- `quotations(dealerId, createdAt)`
- `quotations(paymentStatus, createdAt)`
- optional: `visitors(createdAt, isActive)`

### Performance SLO

- `GET /api/admin/statistics` target p95: **< 300ms** in production-like load.

### QA

1. Cold hard-refresh: Overview cards populate quickly with non-zero values.
2. Stats endpoint returns before full list APIs in common path.
3. Values are consistent with DB aggregates for the same filter window.
4. Post-write consistency: counters update within cache TTL/invalidation policy.
5. Large data volume: endpoint remains fast and stable (no timeout/spike regressions).

---

## §6.5.3 — Admin Quotations tab first page performance

**Frontend:** `app/dashboard/admin/page.tsx` → Quotations tab  
**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §7.4.

### Problem

Admin Quotations tab can feel slow when list rendering waits on heavy row enrichment/media payloads.

### Required backend behavior

| Item | Requirement |
|------|-------------|
| First page speed | Optimize `GET /api/admin/quotations?page=1&limit=...` for fast first paint |
| Lightweight rows | Return fields needed for immediate table render; avoid loading heavy optional detail/media in critical path |
| Pagination contract | Return stable metadata (`total`, `pagination.totalPages`, page/limit/hasNext/hasPrev) |
| Default ordering | Deterministic newest-first order (`createdAt DESC`) unless explicit sort is passed |
| Progressive loading | Keep page-1 response fast; next pages should not require first-page blocking enrichments |

### List payload guidance

- Prioritize core table columns (id, status, customer/dealer identity, primary amounts, key timestamps/workflow badges).
- Avoid expensive joins for optional nested objects on page-1 query path.
- Keep detail/media-heavy enrichment in quotation detail endpoints or lazy follow-up calls.

### Performance SLO

| Path | Target |
|------|--------|
| First page p95 | **< 300ms** |
| Next pages p95 | **< 400ms** |

### QA

1. Cold-load Quotations tab: first page rows appear quickly.
2. Pagination (page 2/3/...) remains responsive with stable ordering.
3. Bounded `limit` does not trigger unbounded heavy serialization.
4. `total` and `pagination.totalPages` stay accurate under filters/search.
5. Opening row details still returns full enriched payload from detail path.

---

## §6.5.4 — Admin Installation queue + list fields (first-load)

**Frontend:** Admin Installation tab + installer dashboard  
**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §7.5.

### Problem

Installation UIs re-fetch detail per row when list omits release/status fields, and queue lists are slow when every row resolves media/visits.

### Required backend behavior

| Item | Requirement |
|------|-------------|
| List fields | Admin quotation rows include release + `installationStatus` (+ scheduled/team when set) |
| Installer queue | Fast first page; skip heavy media/visits by default |
| Media opt-in | `?includeMedia=true` when thumbnails are required |
| SLO | Installer queue p95 **< 300ms** |

### Optional

`GET /api/admin/installation/quotations?status=pending_installer|partial|approved&page=&limit=&search=`

### QA

1. List rows alone are enough for Pending / Partial / Approved tab filters.
2. Queue without `includeMedia` returns quickly with empty/omitted photo arrays.
3. Detail endpoint still returns full media when opening a job.

---

## §L.1 — Quotations tab → Send to Metering (`pending_metering`)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §21 (frontend pack may label §11). **Status: implemented.** **No new route.**

### L.1.1 — Endpoint (existing)

`PATCH /api/admin/quotations/{quotationId}/installation-status`

Alias: `PATCH /api/admin/quotations/{quotationId}/workflow-status`

**Body (camelCase + snake_case):**

```json
{
  "installationStatus": "pending_metering",
  "installation_status": "pending_metering",
  "meteringStatus": "pending_metering",
  "metering_status": "pending_metering"
}
```

Frontend fallback: `lib/api.ts` → `patchOperationalWorkflowStatus` (metering status PATCH aliases).

### L.1.2 — Backend requirements

| # | Requirement | Implementation |
|---|-------------|----------------|
| 1 | Admin JWT can PATCH `pending_metering` | `authorizeAdmin` + `hasAdminQuotationAccess()` (quotation dealer admin **or** inventory admin) |
| 2 | Persist stage | `quotations.installation_status = pending_metering`; GET derives `meteringStatus` via `deriveMeteringStatus()` |
| 3 | GET `/admin/quotations` reflects save | `meteringWorkflowApiFields()` on list rows |
| 4 | GET `/metering/quotations` includes row | `getMeteringQueue` — `?status=processing` → `pending_metering,metering_in_progress`; **no** release gate on metering pipeline |
| 5 | Leaves Installation lists | `INSTALLER_RELEASE_STATUSES` excludes `pending_metering` |
| 6 | No auto-advance on photo upload | Installer upload sets `installer_approved` only |
| 7 | Idempotent re-send | Already `pending_metering` → **200** with current state |

### L.1.3 — Transition rules (admin Send to Metering)

| From | Allowed |
|------|---------|
| `pending_installer`, `installer_in_progress` | **Yes** — Admin early handoff (Jul 2026; `BACKEND_SEND_TO_METERING.ts`) |
| `installer_approved` | **Yes** |
| `pending_baldev`, `baldev_*` | Yes |
| `metering_in_progress` | Yes — reset to `pending_metering` |
| `pending_metering` | Yes — idempotent **200** |
| `installer_partial_approved` | **No** — Complete & Mark as Approved first |
| `metering_approved`, `mco`, `completed` | **400** `VAL_001` with clear message |

**Preferred endpoint:** `PATCH|POST /api/admin/quotations/:id/send-to-metering`  
**Fallback:** `PATCH .../installation-status` with `force` / `adminOverride` / `source: "admin"`.

**Quotation `status`:** Admin may send while quotation is still `pending` (no block).

**Release gate:** Admin override — PATCH does **not** require `installationReadyForInstaller` / `installationReleasedAt`.

See also `BACKEND_SEND_TO_METERING.ts`, `BACKEND_INSTALLATION_PARTIAL_AND_METERING.md`.

### L.1.4 — Response (200)

```json
{
  "success": true,
  "data": {
    "id": "…",
    "installationStatus": "pending_metering",
    "installation_status": "pending_metering",
    "meteringStatus": "pending_metering",
    "metering_status": "pending_metering",
    "updatedAt": "2026-06-06T12:00:00.000Z"
  }
}
```

### L.1.5 — Errors

| Case | Status | Code |
|------|--------|------|
| Non-admin JWT | 403 | `AUTH_004` |
| Invalid transition | 400 | `VAL_001` |
| Quotation not found | 404 | `RES_001` |

### L.1.6 — QA

1. Admin PATCH from `pending_installer` → **200**; GET admin list shows `pending_metering`.
2. `GET /api/metering/quotations?status=processing` includes the row (even without PM release).
3. Row absent from `GET /api/admin/quotations?scope=installer_queue`.
4. Re-send PATCH → **200**, same state.
5. Installer photo upload alone → `installer_approved`, not `pending_metering`.

**Code:** `controllers/adminController.ts` → `sendQuotationToMetering`, `updateQuotationInstallationStatus`; `routes/adminRoutes.ts` → `PATCH|POST .../send-to-metering`; `controllers/workflowController.ts` → `getMeteringQueue`; `utils/meteringWorkflowApi.ts`. **Reference:** `BACKEND_SEND_TO_METERING.ts`.

---

## §M — Final confirmation document uploads (June 2026)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §20. **Reference:** `BACKEND_ADMIN_QUOTATION_STATUS.ts` → `postAdminFinalConfirmationDocuments`. **Status: implemented.**

### M.1 — Root cause (do not use KYC PATCH)

`PATCH /api/quotations/{id}/documents` is the **KYC** route. When a dealer JWT is used, missing `phoneNumber` / `emailId` / `electricityKno` returns **400** `Invalid quotation document payload` even if only final-confirmation files are sent.

**Use the dedicated final-confirmation route** (below). KYC PATCH remains unchanged for dealer KYC uploads.

### M.2 — Preferred endpoint

`POST /api/admin/quotations/{quotationId}/final-confirmation-documents`

| Item | Detail |
|------|--------|
| Content-Type | `multipart/form-data` |
| Roles | `admin`, `super-admin`, `super-admin-manager`, `baldev`, `confirmation` |
| Partial saves | One or more files per request OK |

**Baldev alias:** `POST /api/baldev/quotations/{quotationId}/final-confirmation-documents`

**Shared fallback:** `POST /api/quotations/{quotationId}/final-confirmation-documents`

### M.3 — Multipart field names

| Multipart key | DB column | GET alias |
|---------------|-----------|-----------|
| `customerFinalBillFile` | `customerFinalBillFile` | `customerFinalBillFileUrl` |
| `panelWarrantyFile` | `panelWarrantyFile` | `panelWarrantyFileUrl` |
| `inverterWarrantyFile` | `inverterWarrantyFile` | `inverterWarrantyFileUrl` |
| `workCompletionWarrantyFile` | `workCompletionWarrantyFile` | `workCompletionWarrantyFileUrl` |

Image or PDF per file (max **30 MB** each). S3 path: `quotation-documents/{quotationId}/{field}-{timestamp}.{ext}`.

### M.4 — Fallback single-file upload

If batch route missing (**404**), frontend retries:

`POST /api/admin/quotations/{id}/final-confirmation-documents/upload`  
`POST /api/quotations/{id}/documents/upload`

Body: `field` = one of the four keys above + single `file` part. Persists to `quotation_documents` for operational roles.

### M.5 — Persistence & GET

- Upsert `quotation_documents` row (partial update — other KYC columns untouched).
- `GET /api/admin/quotations`, `GET /api/quotations/{id}` → `documents` object includes presigned/browsable URLs + `*FileUrl` aliases via `resolveQuotationDocumentUrls()`.

### M.6 — Success response (200)

```json
{
  "success": true,
  "data": {
    "quotationId": "…",
    "documents": { "customerFinalBillFile": "https://…", "customerFinalBillFileUrl": "https://…", "…": "…" },
    "customerFinalBillFile": "https://…",
    "customerFinalBillFileUrl": "https://…"
  }
}
```

### M.7 — Errors

| Case | Status | Code |
|------|--------|------|
| No files in request | 400 | `VALIDATION_ERROR` |
| Wrong multipart field name | 400 | `VALIDATION_ERROR` |
| File too large | 413 | `VALIDATION_ERROR` |
| Quotation not found | 404 | `RES_001` |
| Wrong role | 403 | `AUTH_004` |

### M.8 — QA (curl sketch)

```bash
curl -X POST "$API/api/admin/quotations/$QT_ID/final-confirmation-documents" \
  -H "Authorization: Bearer $ADMIN_JWT" \
  -F "customerFinalBillFile=@bill.pdf" \
  -F "panelWarrantyFile=@panel.pdf"
```

1. Partial upload (one file) → **200**, other slots unchanged on GET.
2. Second upload adds another slot → **200**.
3. KYC PATCH with only final-confirmation files + dealer JWT → **200** (no KYC text required) — but prefer dedicated POST.
4. Baldev JWT on `/api/baldev/…/final-confirmation-documents` → **200**.

**Code:** `controllers/quotationController.ts` → `saveFinalConfirmationDocuments`, `uploadQuotationDocument`; `routes/adminRoutes.ts`, `routes/baldevRoutes.ts`, `utils/finalConfirmationDocuments.ts`.

---

## §M.0 — Payment Management → Admin Installation (June 2026)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §17, `BACKEND_INSTALLATION_RELEASE.md`. **Status: implemented.**

### M.0.1 — Release endpoint

`PATCH /api/quotations/{id}/installation-release` — sets `installation_ready_for_installer`, `installation_released_at`, `installation_status = pending_installer`.

### M.0.2 — Installer queue gate

Row visible only when released flag or `installation_released_at` is set.

### M.0.3 — No auto-advance to metering

Photo upload stays `installer_approved` until admin explicitly advances.

---

## §N — Decimal prices & kg → pieces inventory (June 2025)

**Full spec:** `BACKEND_CHANGES_DECIMAL_PRICE_KG_TO_PIECES.md`. **Status: implemented.**

| Topic | Backend action |
|-------|----------------|
| Decimal prices | `DECIMAL` columns; `roundProductPrice()`; accept `85.45`, `153.00` (per-piece) |
| Product `unit` | `products.unit` VARCHAR(50); POST/PUT all products; GET returns unit (Meters, Quantity, Pieces, …) |
| Kg products | Frontend converts weight **and** price; API gets integer pieces + per-piece `unit_price` |
| Unit validation | Display names + codes; Pieces for ex-KGS; omit `unit` on update → unchanged |
| Stock | `stock_to_add` adds integer pieces; structural/KGS items — no serials |
| GET | `formatProductForApi` — 2dp prices + `unit` on every row |
| No backend conversion | Store final values only unless audit columns added later |

**Endpoints:** `POST /api/products`, `PUT /api/products/:id`, `GET /api/products`, `GET /api/products/:id`

---

## §6 — Meter products — serial numbers optional (June 2026)

**Full spec:** [`BACKEND_CHANGES_METER_SERIAL_OPTIONAL.md`](./BACKEND_CHANGES_METER_SERIAL_OPTIONAL.md). **Status: implemented.**

| Topic | Rule |
|-------|------|
| Panels / Inverters | Serials required on create (qty > 0), add stock, dispatch |
| Meters | Never require serials — create, edit, add stock, dispatch by quantity |
| Others | Serials optional |
| Helper | `requiresSerialNumbers(category, productName)` in `utils/productSerialLookup.ts` |
| Error copy | `Serial numbers are required for Panels and Inverters.` |

**Dispatch:** Omit meter lines from `serial_numbers` map — see [`BACKEND_CHANGES_STOCK_REQUEST_DISPATCH.md`](./BACKEND_CHANGES_STOCK_REQUEST_DISPATCH.md) §5.

---

## §Z — Admin Visitor Reports (`GET /api/admin/visits`)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §19. **Status: implemented.**

### Z.1 — Endpoint

`GET /api/admin/visits` — admin / super-admin only (`authorizeAdmin`).

Fallback: `GET /api/visits` when quotation dealer JWT has `role=admin` (delegates to same handler).

### Z.2 — Auth

| Role | `/api/admin/visits` | `/api/visits` |
|------|---------------------|---------------|
| Quotation admin / inventory admin | 200 | 200 (admin fallback) |
| Dealer (non-admin) | 403 | Own `dealerId` rows |
| Visitor | 403 | 403 |

### Z.3 — Query: `status`

Values: `pending`, `approved`, `completed`, `incomplete`, `rejected`, `rescheduled`, `all` (default all when omitted). Aliases `approve`/`complete`/`reject`/`reschedule` map to DB variants.

### Z.4 — Query: `visitorId`

Filters visits that have a `visit_assignments` row for that visitor.

### Z.5 — Query: `startDate` / `endDate`

Inclusive filter on `visits.visitDate` (`DATE`), format `YYYY-MM-DD`.

### Z.6 — Query: `search`

Case-insensitive match on: visit id, quotation id, location, customer name/mobile, dealer name, visitor name.

### Z.7 — Query: `page` / `limit`

Default `page=1`, `limit=20`, max `limit=2000`. Frontend loads `limit=2000&status=all` for client-side tab filters.

### Z.8 — Response shape

```json
{
  "success": true,
  "data": {
    "visits": [
      {
        "id": "visit-uuid",
        "quotationId": "QT-XXXX",
        "dealerId": "dealer-uuid",
        "visitDate": "2026-06-05",
        "visitTime": "10:00 - 11:00",
        "location": "Jaipur",
        "status": "pending",
        "visitors": [{ "visitorId": "…", "visitorName": "Rahul Kumar" }],
        "customer": { "firstName": "Amit", "lastName": "Sharma", "mobile": "9876543210" },
        "dealer": { "id": "…", "firstName": "JAGDISH", "lastName": "YADAV" },
        "rejectionReason": null,
        "notes": null
      }
    ],
    "pagination": { "page": 1, "limit": 2000, "total": 42, "totalPages": 1, "hasNext": false, "hasPrev": false }
  }
}
```

### Z.9 — Includes / joins

`visit_assignments` + `visitors`, `quotations` + `customers` + `dealers`. Media URLs presigned via `resolveBrowsableMediaUrl(s)` when present.

### Z.10 — Caching

`Cache-Control: no-store` on list responses.

### Z.11 — Details modal: `GET /quotations/{id}/visits`

**No separate completion endpoint.** Admin Details modal uses per-quotation visits (same as frontend fallback today).

**Auth:** `authorizeDealerAdminOrVisitor` — quotation **admin** sees any quotation; dealer sees own.

**Each visit must include (completion + names):**

| Field | Notes |
|-------|--------|
| `notes`, `length`, `width`, `height`, `unit` | Site / completion |
| `backLegFeet`, `midLegFeet`, `frontLegFeet` | + snake_case aliases |
| `images`, `rowDiagramImage`, `meterImage` | Presigned/browsable URLs (§U pattern) |
| `visitors[]` | `visitorId`, **`visitorName`**, `firstName`, `lastName` |
| `customer` | `firstName`, `lastName`, `mobile`, `fullName` |
| `quotationId`, `dealerId`, `status` | Top-level ids |

**Code:** `formatVisitCompletionPayload()` in `utils/visitApiFormat.ts`; called from `getVisitsForQuotation`.

### Z.12 — Admin list performance

- `GET /admin/visits` default: **no** completion images on list rows (names only).
- Optional `?includeMedia=true` if list needs thumbnails.
- Modal loads media via `GET /quotations/{id}/visits`.

### Z.13 — Test plan

1. Admin `GET /admin/visits?limit=2000&status=all` → visits with `visitorName` + customer names (not UUID-only / N/A)
2. Dealer JWT → 403 on `/admin/visits`
3. `GET /quotations/{qtId}/visits` → `notes`, dimensions, presigned `rowDiagramImage` / `images`
4. `visitorId` filter → subset only
5. `search` matches customer or dealer name
6. Quotation admin `GET /visits?limit=2000` → same list shape as `/admin/visits`

**Code:** `controllers/visitController.ts` → `getAdminVisits`, `getVisitsForQuotation`; `routes/adminRoutes.ts`; `utils/visitApiFormat.ts`

---

## §E — Dealer calling queue (remarks, tabs, LEAD_004)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` §3–§4, §4.8. **Quick ref:** `BACKEND_TEAM_SUMMARY.md` (Priority 1). **Status: implemented.**

### Problem

Dealer sees lead from `GET /dealers/me/calling-queue/next` but `PATCH …/action` returned **403 `LEAD_004`** when `assigned_dealer_id` was null, pool sentinel, or another dealer. Frontend may hide the error; **reports still need a real DB assignment**.

### Required fix (Option A — primary)

| `action` | Backend |
|----------|---------|
| `start` | Pool/unassigned + dealer in HR `dealerIds` → assignee = JWT dealer, `in_progress` |
| Outcomes | Auto-claim if needed → persist remark → close → `nextLead` |
| Any | Another dealer’s lead → **403 `LEAD_004`** |

Also: Option B (`POST …/claim`, `POST …/assign`, `PATCH …/:leadId`) · Option C (promote on `GET …/next`).

| Area | Endpoints | Notes |
|------|-----------|--------|
| Claim / assign | `POST …/claim`, `POST …/assign`, `PATCH …/:leadId` | Pool lead → dealer assignment; **LEAD_004** when owned by another dealer |
| Action PATCH | `PATCH …/calling-queue/{leadId}/action` | `start`, outcomes, tagged remarks — `part_1_call_and_lead` → `call_connectivity` |
| Queue GET | `GET …/calling-queue/current`, `GET …/calling-queue/next` | Don’t return leads this dealer can’t PATCH; `assignedDealerName` on every row |
| HR / Admin history | `GET /api/hr/calling-actions`, `GET /api/admin/calling-actions` | `dealerId`, `range`, `startDate`/`endDate` |

**Lead fields:** `assignedDealerId` = calling assignee · `dealerId` = null on queue (HR/uploader only).

**Reference:** `BACKEND_ADMIN_QUOTATION_STATUS.ts` (`patchDealerCallingQueueAction`, `callingActionToApiJson`).

---

## §J.2 — Dealer Calling Data: backend source of truth (no local-cache counting)

**Frontend:** `app/dashboard/calling-data/page.tsx` (dealer analytics summary + flow tabs)

Goal: one submit = one action row = one count increment. Counts/history must come from backend rows only.

### Required backend behavior

1. Provide canonical dealer action rows via API:
   - `GET /api/dealers/calling-actions` (or current equivalent), and/or queue action arrays used by dealer page.
2. Ensure each logical action event is returned once (no duplicates for retry/reload).
3. Return per-row fields:
   - `id` (stable action id)
   - `leadId`
   - `action` (`called` / `follow_up` / `not_interested` / `rescheduled` / `start`)
   - `actionAt`
   - `callRemark` / `call_remark`
   - recommended: `statusCategory` / `statusText` (+ snake_case aliases)
4. Write path should be idempotent for retries (do not create duplicate inserts).

### Persist on PATCH submit

When dealer submits an outcome, persist structured status fields:
- `status_category`
- `status_text`
- `call_remark`
- `action` + `action_at`

Accepted `statusCategory` values should align with:
`call_connectivity`, `lead_validity`, `customer_intent`, `financial`, `schedule`, `competition`, `other`.

### Classification note

Do not classify buckets with naive string includes. Use explicit status mapping (same status sets used by HR cards and dealer page):
- Interested
- Follow Up
- Not Interested
- Others

### QA

1. Submit **Interested** once → Interested bucket increments by 1.
2. Submit **Already Installed Solar** once → Not Interested increments, Interested unchanged.
3. Submit **Callback Later** (with follow-up datetime) → Follow Up increments.
4. Refresh and open another tab/device → totals unchanged (no duplicate increments).
5. History endpoint shows exactly one row for each submit event.

### Optional quick staging curls

Use one lead and repeat submit payload twice quickly. Expected: single persisted logical event (idempotent response).

```bash
# Submit action once
curl -s -X PATCH "$BASE/api/dealers/me/calling-queue/$LEAD_ID/action" \
  -H "Authorization: Bearer $DEALER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"action":"called","statusCategory":"customer_intent","statusText":"Interested","callRemark":"[customer_intent] Interested | test"}'

# Retry same submit (simulate network retry/double click)
curl -s -X PATCH "$BASE/api/dealers/me/calling-queue/$LEAD_ID/action" \
  -H "Authorization: Bearer $DEALER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"action":"called","statusCategory":"customer_intent","statusText":"Interested","callRemark":"[customer_intent] Interested | test"}'

# Verify history (should not duplicate same logical event)
curl -s "$BASE/api/dealers/calling-actions?limit=50" \
  -H "Authorization: Bearer $DEALER_JWT"
```

---

## §J.2.1 — Admin Calling Reports first-load optimization

**Frontend:** `app/dashboard/admin/page.tsx` → Calling Reports (`Employee Calling Actions` cards)

### Problem

Admin Calling Reports first paint can feel slow when counters wait on heavy action list fetch/parse.

### Required backend behavior

| Item | Requirement |
|------|-------------|
| List API | Optimize `GET /api/admin/calling-actions` for filtered fetch (`dealerId`, `startDate`, `endDate`, `range`) |
| Limit-aware first paint | When `limit` is present (frontend uses bounded first fetch, currently `limit=1000`), return quickly without scanning/serializing unbounded all-time rows |
| Default ordering | `actionAt DESC` (newest first) for instant recent-first render |
| Stable row fields | Return `id`, `leadId`, `dealerId`, `dealerName`, `action`, `actionAt`, `callRemark`, `statusText`/`status_text`, `statusCategory`/`status_category` |
| De-duplication | Prevent duplicate logical events in list output and counting path |
| Classification support | Keep status fields consistent so frontend can classify cards instantly without extra transforms |
| Join strategy | Avoid expensive joins in the critical path unless required for the card/list contract |

### Filter-first API behavior

- Prioritize server-side filters (`dealerId`, `startDate`, `endDate`) before serialization.
- Respect bounded `limit` for first paint and keep default behavior pagination-friendly.
- Avoid returning unbounded all-time rows by default.

### Optional summary endpoint

`GET /api/admin/calling-actions/summary?dealerId=&startDate=&endDate=`

Recommended response:

```json
{
  "success": true,
  "data": {
    "summary": {
      "interested": 0,
      "followUp": 0,
      "notInterested": 0,
      "others": 0,
      "total": 0
    }
  }
}
```

### Caching + SLO

| Area | Target |
|------|--------|
| Summary API p95 | **< 200ms** |
| Filtered list API p95 | **< 400ms** |
| Cache TTL | 10–30s recommended (max 60s) |

Cache key should include `dealerId`, date window, and `range`. Invalidate/refresh on action writes if strict freshness is needed.

### Pagination-friendly response (recommended)

- Return first chunk fast with metadata:
  - page mode: `page`, `limit`, `total`, `totalPages`
  - or cursor mode: `nextCursor`
- Ensure metadata calculation does not block first-response latency for bounded `limit` requests.

### QA

1. First load: counters render quickly, before or alongside list.
2. Dealer/date filters: counters and list both update with low latency.
3. Summary counts match list classification for same filters.
4. Re-open within TTL: faster response with consistent values.
5. Retry/double-submit does not create duplicate rows or double counter increments.
6. `GET /api/admin/calling-actions?limit=1000` does not trigger full-table heavy serialization and returns fast.

---

## §E.1 — Active lead until Submit (`in_progress` must not disappear)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` **§4.5.1**. **Status: implemented.**

Fixes dealer UI bug: after **Start Call**, the active row vanished because `GET /current` returned FIFO queue head (`assigned`) instead of the open `in_progress` assignment.

### E.1.1 — Endpoint contract

| Endpoint | When dealer has open `in_progress` | When no open call |
|----------|-------------------------------------|-------------------|
| `PATCH …/action` `start` | `lead` + `currentLead` (same, `in_progress`), `counts` — **no** `nextLead` | Same; claim via LEAD_004 if pool lead |
| `GET …/current` | `currentLead` = open `in_progress` row; `nextLead: null` | `currentLead` / `nextLead` = callable FIFO head |
| `GET …/next` | Same as `/current` (alias) — **no** different head | Callable FIFO head |
| `PATCH …/action` outcome | Close row → promote → full snapshot; `nextLead` = new head | Same |

### E.1.2 — Response shapes

**`start` (200):**

```json
{
  "success": true,
  "data": {
    "lead": { "leadId": "…", "status": "in_progress" },
    "currentLead": { "leadId": "…", "status": "in_progress" },
    "pendingCount": 1,
    "counts": { "pending": 1, "queued": 0, "scheduled": 0, "completed": 12 }
  }
}
```

**`GET /current` while call open:**

```json
{
  "success": true,
  "data": {
    "currentLead": { "leadId": "…", "status": "in_progress" },
    "nextLead": null,
    "queue": [ "... includes in_progress and other callable rows ..." ]
  }
}
```

**Outcome Submit (200):**

```json
{
  "success": true,
  "data": {
    "leadId": "…",
    "status": "called",
    "assignmentStatus": "completed",
    "currentLead": { "leadId": "next-…", "status": "assigned" },
    "nextLead": { "leadId": "next-…", "status": "assigned" }
  }
}
```

### E.1.3 — Concurrency

- **Recommended:** one open `in_progress` per dealer.
- `promoteQueuedLeadIfSlotAvailable` returns early when any `in_progress` exists for that dealer (prevents queue skip during active call).

### E.1.4 — Checklist

| # | Item | Status |
|---|------|--------|
| 1 | `start` omits `nextLead` | Done |
| 2 | `GET /current` prefers `in_progress` over FIFO head | Done — `resolveDealerQueueHead()` |
| 3 | `GET /next` does not peek past open call | Done — `nextLead: null` |
| 4 | Completion returns `nextLead` after close + promote | Done |
| 5 | Pool claim on `start` (LEAD_004) | Done — §3 |
| 6 | No promote while `in_progress` open | Done |

### E.1.5 — QA

1. Assign leads A (earlier `assignedAt`) and B to same dealer; **Start** B → UI keeps B until Submit.
2. `GET /current` after Start → `currentLead.status === "in_progress"`, `nextLead === null`.
3. Submit **called** on B → `nextLead` is A or next callable row; B not in pending queue.
4. Dealer B cannot steal dealer A’s `in_progress` lead (`LEAD_004`).
5. Double **Start** on same lead → idempotent `in_progress`, same `currentLead`.

**Code:** `controllers/callingLeadController.ts` — `resolveDealerQueueHead`, `buildDealerQueueSnapshot`, `updateDealerCallingQueueAction`, `promoteQueuedLeadIfSlotAvailable`.

---

## §E.2 — Reschedule / Decision Pending Submit (no 500)

**Handoff:** `BACKEND_CHANGES_HANDOFF.md` **§4.5.2**. **Status: implemented.**

Fixes **500** when dealer submits **Connected → Decision Pending → Callback Scheduled** with a datetime on `PATCH /api/dealers/me/calling-queue/{leadId}/action`.

### E.2.1 — Request contract

| Field | Aliases | Required |
|-------|---------|----------|
| `action` | — | `rescheduled` (preferred) or `follow_up` when `nextFollowUpAt` set |
| `nextFollowUpAt` | `next_follow_up_at` | Yes for reschedule (ISO UTC) |
| `statusCategory` | `status_category`, `statusCategoryKey` | `schedule` for Callback Scheduled |
| `statusText` | `status_text`, `statusLabel` | e.g. `Callback Scheduled` |
| `callRemark` | `call_remark` | `[schedule] Callback Scheduled \| free text` |

**Example body:**

```json
{
  "action": "rescheduled",
  "callRemark": "[schedule] Callback Scheduled | 6 kw panels",
  "statusCategory": "schedule",
  "statusText": "Callback Scheduled",
  "nextFollowUpAt": "2026-06-11T05:07:00.000Z",
  "next_follow_up_at": "2026-06-11T05:07:00.000Z"
}
```

### E.2.2 — Backend behavior

| Rule | Implementation |
|------|----------------|
| `follow_up` + datetime | Normalized to `rescheduled` in Zod + controller |
| Assignment status | `rescheduled` (not `completed`) |
| `call_remark` | **Replace** via `buildTaggedCallRemark()` — no nested tag append |
| Column type | `callRemark` TEXT — migration `20260606120000-ensure-calling-remark-text-columns.js` |
| Missing datetime | **400** `VAL_001` |
| Bad transition | **409** `LEAD_005` |
| DB string overflow | **400** `VAL_001` (not 500) |
| Transition | `in_progress` → `rescheduled` for assignee |
| Response | Full queue snapshot: `lead`, `nextLead`, `scheduledLeads` includes row when follow-up is future |

### E.2.3 — Common 500 causes (addressed)

1. `rescheduled` missing from action enum — Zod + Sequelize ENUM include it.
2. Ignoring camelCase `nextFollowUpAt` / snake_case `next_follow_up_at` — resolved in validation transform.
3. `call_remark` VARCHAR overflow from appended history — TEXT migration + replace semantics.
4. Uncaught exception in transition validator — explicit `LEAD_005` / `VAL_001`; Sequelize length errors mapped to 400.

### E.2.4 — Checklist

| # | Item | Status |
|---|------|--------|
| 1 | Accept `rescheduled` + `follow_up` alias with datetime | Done |
| 2 | Read `nextFollowUpAt` + `next_follow_up_at` | Done |
| 3 | Set assignment `status: rescheduled` | Done |
| 4 | Persist `schedule` / Callback Scheduled remarks | Done |
| 5 | Replace `call_remark` (no append) | Done |
| 6 | TEXT columns for remarks | Done (+ migrate) |
| 7 | VAL_001 / LEAD_005 instead of 500 | Done |
| 8 | Response includes `scheduledLeads` | Done |

### E.2.5 — QA

1. Submit reschedule from `in_progress` → **200**, not **500**.
2. `GET /current` → lead in `scheduledLeads`, not `currentLead`.
3. Only `next_follow_up_at` in body → **200**.
4. `follow_up` + datetime (frontend retry) → same as `rescheduled`.
5. Missing datetime → **400** `VAL_001`.
6. Long remark (≤ 4000 chars) → **200** after migrate.

**Code:** `validations/callingLeadValidations.ts`, `controllers/callingLeadController.ts` (`buildTaggedCallRemark`, `resolveNextFollowUpAtFromRequest`).

---

## §AE — Customer Journey (Calling → Final Confirmation) — Aug 2026

**Status: implemented** — see `BACKEND_CUSTOMER_JOURNEY.ts`, HANDOFF **§33**.

| Item | Status |
|------|--------|
| Calling-actions GET `range=all` + limit ≤2000 | Done |
| Action rows: `leadId`, `mobile`, `name`, `dealerId`, `dealerName`, `actionAt`, remarks/status | Done |
| Queue + actions list: dialled/connected/notConnected/recent buckets | Done |
| Persist + echo `callingLeadId` on quotation create/GET | Done |
| Mobile search last-10 digits | Done |
| Migration `calling_lead_id` | Done (`20260821160000-…`) |

Optional dedicated `GET …/customer-journey` not shipped (FE merges client-side).

---

## §AF — Meter Document public view link (Metering Details) — Aug 2026

**Status: implemented** — see `BACKEND_METER_DOCUMENT_PUBLIC_URL.ts`, HANDOFF **§34** (FE §33).

| Item | Status |
|------|--------|
| Multipart aliases (`meterDocument`, `file`, …) | Done |
| Auth: metering + admin | Done (`authorizeMetering`) |
| Save: presigned `meterDocumentPublicUrl` + name + key | Done |
| Admin + metering list GET always echo (re-presign) | Done |

### QA

1. Upload PDF → Save → Open public link.
2. Hard refresh → link still works.

---

## §AG — Customer Journey calling stage timestamps on bulk GET — Aug 2026

**Status: implemented** — see `BACKEND_CUSTOMER_JOURNEY.ts` (Timestamps + speed), HANDOFF **§35** (FE §34).

| Item | Status |
|------|--------|
| ISO `actionAt` on every bulk calling-action row | Done (`COALESCE` createdAt; echo `calledAt`) |
| Join lead `mobile` + `leadId` | Done |
| `range=all` + `limit` ≤ 2000 + `pagination.total` | Done (default limit 2000 when range=all) |
| Default journey list does not require `?search=` | Done |

Optional dedicated `GET …/customer-journey` with `stageDates` not shipped.

---

## §AH — Admin Installation **Revert** (Approved → Pending) — Aug 2026

**Status: implemented** — see `BACKEND_INSTALLATION_REVERT.ts`, HANDOFF **§36** (FE §35).

| Item | Status |
|------|--------|
| Admin PATCH `installer_approved` / partial → `pending_installer` | Done |
| Do not write `pending_installer` onto quotation `status` | Done |
| Clear `installer_approved_at` + partial flags; keep photos | Done |
| `POST …/revert-installation` | Done |
| Installer queue `?status=approved` excludes reverted rows | Done (filters on `installationStatus`) |

### Upload-on-pick (immediate S3, not batch on Complete) — Sep 2026

| Item | Status |
|------|--------|
| `POST /api/installer/quotations/:id/documents/upload` (+ admin aliases) | Done |
| Multipart: `field`+`file` / bag+order / per-slot; `saveMediaOnly` / `persistImagesOnly` / `force` / `allowFromPendingInstaller` | Done |
| S3 key `quotation-workflow/{id}/site_completion_image-{field}-{ts}.ext`; merge slots; no wipe | Done |
| Do **not** set `installer_approved`; status stays `pending_installer` | Done |
| Response `{ url, publicUrl, field }` (presigned GET) | Done |
| Complete: ≥1 site photo → `installer_approved`; PI-only not enough | Done |

### Payment save ≠ Approved Installation — Sep 2026

| Item | Status |
|------|--------|
| PUT/PATCH installments, payment-details, payment-mode never write install fields | Done |
| `paymentStatus=completed` does not set `installer_approved` | Done |
| `GET ?status=approved` = `installer_approved` only | Done |
| Journey label ignores leftover `installerApprovedAt` while still pending | Done |

### Installation ⟂ Metering columns — Sep 2026

| Item | Status |
|------|--------|
| `meteringStatus` column (migration `20260921170000`) | Done |
| Never store `pending_metering` on `installation_status` | Done |
| Revert from leaked `pending_metering` → 200; leave `metering_status` | Done |
| Complete → `installer_approved` only (no Meter Pending) | Done |
| Send to Metering → `metering_status=pending_metering` only | Done |
| Metering queues filter `meteringStatus` | Done |

---

## §AI — Admin Calling Reports **exact counts** by date filter — Aug 2026

**Status: implemented** — see `BACKEND_CALLING_REPORTS_COUNTS.ts`, HANDOFF **§37** (FE §36).

| Item | Status |
|------|--------|
| Honour `range` + `startDate`/`endDate` + `fromDate`/`toDate` | Done |
| Filter on history `action_at` (COALESCE createdAt), not lead `created_at` | Done |
| Weekly Mon–Sun / monthly calendar month in **Asia/Kolkata** | Done |
| Exclude `action=start`; honour `page`/`limit`; `pagination.total` filtered | Done |
| ISO `actionAt` on every row | Done |
| `GET …/calling-actions/summary` with `totalCalls === connected + notConnected` | Done |

---

## §AK — Google Maps proxy (geotag) — Aug 2026

**Status: implemented** — see `BACKEND_GOOGLE_MAPS_PROXY.ts`, HANDOFF **§38**.

| Item | Status |
|------|--------|
| `GOOGLE_MAPS_API_KEY` server env | Done (set value in `.env` / deploy secrets) |
| `GET /api/maps/reverse-geocode` → `{ title, address, countryCode }` | Done |
| `GET /api/maps/static` streams Google Static Map image | Done |
| Auth + rate limit on both routes | Done |
| Optional capture meta on installation photos | Not in this change (see §AJ) |

FE should call these with Bearer instead of Google directly.

---

## §AL — User office location + workflow field permissions — Aug 2026

**Status: implemented** — see `BACKEND_USER_FIELD_PERMISSIONS.ts`, HANDOFF **§39** (FE §AK / HANDOFF §38).

| Item | Status |
|------|--------|
| `officeLocation` + `moduleFieldPermissions` on users (account_managers, dealers, visitors) | Done |
| User CRUD accept + echo | Done |
| Login echo | Done |
| Quotation `officeLocation` on GET + copy from dealer on create | Done |
| Write enforcement (`FIELD_PERMISSION_DENIED`) on install / metering / final confirmation | Done |
| Scope `everyone` (legacy `everyone_except_dealer` → `everyone`; dealers not blocked) | Done |

---

## §AN — Admin **Retrieve from Metering** — Sep 2026

**Status: implemented** — see `BACKEND_RETRIEVE_FROM_METERING.ts`, HANDOFF **§40** (FE §AL / FE HANDOFF §39). Hardened **§BC**.

| Item | Status |
|------|--------|
| `PATCH\|POST /api/admin/quotations/:id/retrieve-from-metering` | Done |
| `PATCH\|POST …/metering-handoff` + `retrieveFromMetering: true` | Done |
| `installation-status` with `retrieveFromMetering` → clear metering (not install-only) | Done |
| Early / empty + force → `installer_approved`; clear `metering_status` | Done |
| Keep release flags + `quotations.status` | Done |
| Late metering (Discom / WCC / MCO) → **409** | Done |
| GET echoes cleared metering; Meter Pending excludes row after refresh | Done |

---

## §BC — Retrieve from Metering must persist (no overlay-only) — Sep 2026

**Problem:** SPA `markAdminMeteringRetrieved` hides the row in one browser; refresh restores Meter Pending when GET still returns `pending_metering`.

**Required write (same transaction):**

| Field | Value |
|-------|--------|
| `installation_status` | `installer_approved` |
| `metering_status` / stage | **null** (not `installer_approved`, not `pending_metering`) |
| metering timestamps / WCC flag | cleared |
| `installation_ready_for_installer` | unchanged |
| `quotations.status` | unchanged (`approved`) |

Honour `force` / `retrieveFromMetering` when `meteringStage` is empty → **200**. **409** only for Discom / WCC / MCO.

Generic `PATCH …/installation-status` with `installer_approved` alone must **not** copy that value onto `metering_status` or clear metering — dedicated retrieve (or `retrieveFromMetering: true`) is required.

---

## §AM — **Retrieve from Installation** (undo Send to Installer) — Sep 2026

**Status: implemented** — see `BACKEND_RETRIEVE_FROM_INSTALLATION.ts`, HANDOFF **§41** (FE HANDOFF §40).

| Item | Status |
|------|--------|
| `PATCH\|POST /api/admin/quotations/:id/retrieve-from-installation` | Done |
| `PATCH /api/quotations/:id/installation-release` merge (`retrieveFromInstallation`) | Done |
| Clear release flags; do not wipe installments | Done |
| Late metering → **409** | Done |
| Installer + Admin Installation queues exclude until re-released | Done |

**Distinction:** §AH Revert on Approved tab = workflow `installer_approved` → `pending_installer` (release flags stay).

---

## §AO — Google Sheets → HR Social Media Leads — Sep 2026

**Status: implemented** — send to API team with `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` + HANDOFF **§42** (FE HANDOFF §41 / §44).

### 1. Routes

| Method | Path |
|--------|------|
| `GET` | `/hr/sheet-sources` |
| `POST` | `/hr/sheet-sources/discover` (upsert + **delete** stale tabs) |
| `PATCH` | `/hr/sheet-sources/:id` |
| `POST` | `/hr/sheet-sources/:id/sync` |
| `POST` | `/hr/sheet-sources/sync-all` ← cron / HR |
| `GET` | `/hr/sheet-sources/:id/leads` |
| `POST` | `/hr/sheet-sources/:id/assign-created` leftover Meta CREATED → dealer pool |

**Auth:** `hr`. For `sync-all` also allow `x-cron-secret: $CRON_SECRET`.

### 2. Meta columns (map these)

| Sheet | DB | |
|-------|-----|--|
| `phone_number` | `mobile` (last 10) | **Required** |
| `id` | `external_id` | **Required** |
| `full_name` | `name` | **Required** |
| `lead_status` | `lead_status` | **Required** (`CREATED` = New) |
| `platform`, `campaign_name`, `ad_name`, `created_time` | same | Optional |
| `ad_id`, `adset_*`, `campaign_id`, `form_id`, `is_organic` | — | Ignore (raw OK) |

Assign from `dealer_ids` on the source (`active_cap` 1/dealer) — **not** from the sheet.

### 3. After each sync

1. Import → `calling_leads` + `calling_lead_upload_batches` (`source_type=google_sheet`)
2. Assign unassigned via `active_cap`
3. Emit `calling:uploads-updated`

### 4. Cron (P0)

```bash
*/15 * * * *  curl -sS -X POST "$API_BASE/hr/sheet-sources/sync-all" \
  -H "x-cron-secret: $CRON_SECRET" -H "Content-Type: application/json" -d '{}'
```

**Env:** `GOOGLE_SERVICE_ACCOUNT_JSON` (or credentials path), `GOOGLE_SHEETS_SPREADSHEET_ID`, `CRON_SECRET`

### 5. Echo on lead APIs

`mobile`, `name`, `leadStatus`, `finalDecision`, `remarks`, `platform`, `campaignName`, `adName`, `assignedDealerId`, `assignedDealerName`, `externalId`

### Checklist status

| Item | Status |
|------|--------|
| Routes (incl. discover prune + sync-all) | Done |
| Meta column map (P0) | Done |
| `active_cap` assign after sync | Done |
| Socket `calling:uploads-updated` → `stream:hr` + `stream:dealers` | Done |
| Cron + `CRON_SECRET` | Done (ops must schedule) |

---

## §AP — Social Media sheet socket (`calling:uploads-updated`) — Sep 2026

**Status: implemented** — SPA listens on `stream:hr`; without this emit the Social Media tab will not live-update.

### Emit after every sheet sync (P0)

After `POST /hr/sheet-sources/:id/sync` and `POST /hr/sheet-sources/sync-all` (**after assign completes**):

```js
io.to("stream:hr").to("stream:dealers").emit("calling:uploads-updated", {
  reason: "sheet_sync",        // manual Sync now
  // reason: "sheet_auto_sync", // cron / sync-all
  spreadsheetId,
  sourceId,                    // optional for single-tab sync
  syncedAt: new Date().toISOString(),
})
```

Optional companion:

```js
io.to("stream:backend").emit("backend:mutation", {
  domain: "hr",
  path: "/hr/sheet-sources/sync", // or sync-all
  reason: "sheet_sync",
})
```

| Do | Don’t |
|----|--------|
| Same event name as CSV: `calling:uploads-updated` | Rename / invent `sheet:*` only |
| Rooms: `stream:hr` + `stream:dealers` | Emit only to admin |
| Emit on cron sync-all too | Skip emit on cron |
| Emit after assign completes | Emit before DB commit |

### Also required

| Item | Detail |
|------|--------|
| `POST /hr/sheet-sources/sync-all` | Enabled tabs only; auth HR JWT or `x-cron-secret` |
| Cron every 15 min | Calls sync-all then emits socket above |
| Env | `CRON_SECRET`, Google SA credentials |

**Code:** `emitSheetSyncUploadsUpdated` in `utils/realtime.ts`; used by `utils/hrSheetSourceSync.ts` + `controllers/hrSheetSourceController.ts`.

---

## §AQ — Google Sheet write-back (assigned dealer + calling status) — Sep 2026

**Status: implemented** — `writeBackHrLeadToSheet` in `utils/hrSheetWriteBack.ts` · HANDOFF §42 · FE HANDOFF §41.

### 1. Google auth (write)

```text
scope: https://www.googleapis.com/auth/spreadsheets
```

Share spreadsheet with SA email as **Editor**.

### 2. After every CRM update on a sheet lead

Call `writeBackHrLeadToSheet` / `scheduleHrLeadSheetWriteBack(leadId)` when:

- Round-robin / `active_cap` assign
- Dealer calling submit / complete / reschedule / not interested
- Claim / PATCH assignment / customer note on sheet leads

Match row by `external_id` (sheet `id`) or `sheet_row_index`.

### 3. Columns to write (add header if missing)

| Sheet column | DB / CRM field |
|--------------|----------------|
| `Assigned Dealer` | dealer display name |
| `Assignment Status` / truncated `Assignment Stat` | `status` (queued / completed / …) |
| `lead_status` | CREATED → IN_PROGRESS → COMPLETED |
| `Remarks` / `Remarks 2` | `remarks` |
| `1st Call Response` / truncated `1st Call Respon` | call notes |
| `2nd Call Response` | call notes |
| `Final Decision` + reason | `final_decision` / `final_decision_reason` |
| `Address` | lead address (+ city/state); **create column if missing** |

Header match: exact normalize **or** prefix match for truncated headers (`findHeaderIndex` in `hrSheetWriteBack.ts`).

Do **not** change Meta columns (`id`, `phone_number`, `full_name`, ads, …).

### 4. Pull sync rule

For existing `(sheet_source_id, external_id)`: **do not** clear CRM assignment/status from blank sheet cells. Only import **new** Meta rows. Also do **not** overwrite DB `final_decision` / call-response fields from older or empty sheet cells (see **§BV**).

### Still required (if not live)

| Item | Detail |
|------|--------|
| Emit `calling:uploads-updated` | → `stream:hr` + `stream:dealers` after sync (§AP) |
| Cron 15 min | `POST /hr/sheet-sources/sync-all` + socket |

**Follow-up (Oct 22 2026) — Meta CREATED:** `lead_status` stays CREATED; calling status is `queued`/`assigned`. `POST /hr/sheet-sources/:id/assign-created` round-robins leftover CREATED rows to the tab dealer pool. `/calling-queue/current` and `/next` echo `lead_status` separately and treat leftover `status=created` as open.

---

## §AR — Users: Active-only + Update User 403 + read/write — Sep 2026

**Status: implemented** — HANDOFF **§46** · `BACKEND_USER_ACCESS.ts` · `BACKEND_USER_FIELD_PERMISSIONS.ts`

### 1. Fix Update User 403

On Admin Users routes, use **`requireAccess("admin")` / `hasAdminPanelAccess`** (not `role === "admin"` only):

- `PUT /admin/dealers/:id`
- `PUT /admin/account-managers/:id`
- `PUT /admin/visitors/:id` (+ create / list / get / password / delete)

Allow if JWT role is admin/super-admin **or** `access[]` includes `"admin"`.

Persist on update: `access`, `officeLocation`, `moduleFieldPermissions`.

### 2. Active users only

`GET /admin/dealers` (+ account-managers / visitors):

| Query | Behaviour |
|-------|-----------|
| default | `isActive=true` only |
| `?includeInactive=true` | include pending/inactive |

### 3. Data by access + read / write

| Field | Rule |
|-------|------|
| `access[]` | Which dashboards they can open |
| `moduleFieldPermissions.<module>.level = read` | View only — GET OK; PATCH/POST → 403 |
| `level = write` | View + edit |
| `level = none` | No module data |
| `scope` | Filter rows: `everyone` / `selected_users` / `office_only` |

Person only gets rows matching their scope (`resolveWorkflowListScopeFilter` on admin quotation lists).

### 4. Accounts read-only (Payment Management)

When `moduleFieldPermissions.accounts.level === "read"` (and `access` includes `"accounts"`):

| Allow | Deny (403 `FIELD_PERMISSION_DENIED`) |
|-------|--------------------------------------|
| GET approved quotations / payment list | PUT/PATCH installments, PATCH payment-details / site-cost |
| Read-only GETs | updateSiteCost / site cost writes |
| | Release / retrieve installer |
| | Final settlement submit / revert; pricing/discount on approved; subsidy mutate |

Enforcement: `enforceWorkflowFieldWriteOrRespond(req, res, 'accounts', quotation)` / `canWriteWorkflowModule('accounts')` — same pattern as Installation / Metering.

`level: write` → full Manage + cost of site / profit mutations. `level: none` → no Accounts access.

Login / user CRUD echo `moduleFieldPermissions.accounts`.

### QA checklist

- [x] Update User as Admin succeeds (no Admin-access toast)
- [x] GET dealers default = Active only
- [x] Read user can open dashboard but cannot mutate (`enforceWorkflowFieldWriteOrRespond`)
- [x] Write user can mutate
- [x] `selected_users` / `office_only` filter list GETs
- [x] Accounts `level: read` → mutation APIs 403; login echoes `accounts.level: "read"`
- [x] Metering `level: read` → Update User **200**; login echoes `metering.level: "read"`; metering mutate → 403

**Code:** `utils/userAccess.ts` (`requireAccess`, `hasAdminPanelAccess`, `resolveAccess` keeps role-admin), `middleware/authQuotation.ts` (`authorizeAdmin`), `controllers/adminVisitorController.ts`, `controllers/adminController.ts`, `controllers/accountManagerController.ts`, `controllers/quotationController.ts` (payment / settlement / release), `controllers/workflowController.ts` (metering write), `utils/moduleFieldPermissions.ts`

---

## §AS — Users: Address save + echo on Edit — Sep 2026

**Status: implemented** — HANDOFF **§47** · `BACKEND_USER_ACCESS.ts` (`normalizeDealerAddress`) · `utils/userAddress.ts`

### Problem

Admin → Users → Update User saves Address, but re-open Edit shows empty Street / City / State / Pincode — GET listed flat `addressStreet` columns without nested `address`.

### P0

1. **PUT** `/admin/dealers/:id` — persist from nested `{ address: { street, city, state, pincode } }` **or** flat `address_street` / `addressStreet` / top-level `street` / `streetAddress` / `city` / `state` / `pincode`. Writes flat DB columns.
2. **GET** `/admin/dealers` (+ PUT response) — always return nested `address` via `normalizeDealerAddress` / `publicDealerForApi`. Never `address: null` when columns have values.
3. Same pattern for **account-managers** / **visitors**.

### QA checklist

- [x] PUT with nested `address` persists
- [x] PUT with flat `address_street`… persists
- [x] GET returns nested `address` (Edit form prefills)
- [x] AM / visitor GET/PUT echo nested `address`

**Code:** `utils/userAddress.ts`, `utils/userAccess.ts` (`publicDealerForApi`, `publicAccountManagerForApi`), `utils/userProfile.ts`, `controllers/adminController.ts` (`updateDealer`), validations (dealer / AM / visitor)

---

## §AT — Calling queue priority: in_progress → Social Media — Sep 2026

**Status: implemented** — HANDOFF **§4.5.3** · `BACKEND_CALLING_QUEUE_CURRENT.ts` · `findOpenAssignedLeadsForDealer`

### Product

1. Open `in_progress` (CSV or social) stays Current until Submit (§E.1).
2. **Start Call not done** → Current / `nextLead` = Social / Google Sheet when any exist — not older raw CSV.
3. After Submit → next head prefers social/sheet over older CSV assigned rows.

### Routes

`GET /api/dealers/me/calling-queue/next` and `/current` — both via `buildCallableQueue` → `findOpenAssignedLeadsForDealer` + social-first pool claim.

### ORDER BY

```
in_progress first
→ Social / sheet (sheetSourceId OR sourceType in google_sheet|social_media|social|meta OR Meta platform)
→ Raw CSV / other assigned
→ FIFO COALESCE(assignedAt, createdAt) ASC
```

Same order on **pool claim** (`promoteQueuedLeadIfSlotAvailable`). When nothing is `in_progress` and only raw is assigned at slot cap, still claim one social from the pool.

### Also

Echo `customerNote` + `customer_note`, and always `sheet_source_id` / `source_type` / `platform` on lead objects.

### QA checklist

- [x] `in_progress` always Current while open
- [x] **Start Call not done** + social assigned/pool → `lead` / `nextLead` is social
- [x] After completion → next head is social/sheet when present
- [x] No social → oldest assigned / pool as before
- [x] `customerNote` + social identity fields echoed on GET

**Code:** `controllers/callingLeadController.ts` (`findOpenAssignedLeadsForDealer`, `promoteQueuedLeadIfSlotAvailable`, `sortCallableQueueLeads`, `mapAssignmentRowsToQueueLeads`)

---

## §AU — Update User Zod: `visitor_reports` + `calling_reports` — Sep 2026

**Status: implemented** — HANDOFF **§46** · `BACKEND_USER_ACCESS.ts` · `utils/userAccess.ts` `ACCESS_KEYS`

### Symptom

Update User toast: `Invalid option: expected one of "admin"|"quotation"|…` when Visitor Reports / Calling Reports checked.

### P0

Zod `access` / `permissions` enum includes **`visitor_reports`** and **`calling_reports`**. Persist JSONB; echo on GET/login.

### QA checklist

- [x] Update User with Visitor Reports and/or Calling Reports → **200**
- [x] GET dealer / login returns those keys in `access`

**Code:** `utils/userAccess.ts`, `validations/dealerValidations.ts`, `validations/accountManagerValidations.ts`

---

## §AV — Field access round-trip (`moduleFieldPermissions`) — Sep 2026

**Status: implemented** — HANDOFF **§46** · `BACKEND_USER_ACCESS.ts` `publicDealer` / `updateDealer`

### Product

When Accounts / Installation / Metering / Final confirmation / Visitor Reports / Calling Reports are checked, **Field access** (Write / Read only / No access) + **Which to access** must save and return on reopen + login.

### P0

1. PUT dealers / AM / visitors — accept `moduleFieldPermissions` (alias `modulePermissions`) + `officeLocation`
2. Module keys: `accounts` \| `installation` \| `metering` \| `final_confirmation` \| `visitor_reports` \| `calling_reports`
3. `level`: `none` \| `read` \| `write`
4. Echo on GET list / GET one / login via `workflowPermissionFieldsForApi` / `publicDealerForApi`
5. Enforce: `read` → mutations 403; `write` → view + mutate (existing workflow modules)

### QA checklist

- [x] Set Accounts/Installation/Metering Write → Update User **200**
- [x] Re-open Edit → Field access from API
- [x] Login returns same `moduleFieldPermissions`
- [x] `visitor_reports` / `calling_reports` in access + mfp → **200**

**Code:** `utils/moduleFieldPermissions.ts`, `validations/workflowPermissionValidations.ts`, `controllers/adminController.ts`, `controllers/accountManagerController.ts`, `controllers/adminVisitorController.ts`

---

## §AW — Workspace: Visitor Reports + Calling Reports cards — Sep 2026

**Status: implemented** — HANDOFF **§46** · `BACKEND_USER_ACCESS.ts`

### P0

1. Persist + login echo `visitor_reports` / `calling_reports` in `access` (§AU).
2. Echo `moduleFieldPermissions` for those keys (§AV).
3. **Do not** set primary `role` to `admin` only because reports are granted — `primaryRoleFromAccess` skips report keys.

### QA checklist

- [x] Update User with both report checkboxes → **200**, GET returns both keys
- [x] Login → `access` includes both keys
- [x] Primary role unchanged when only reports added

---

## §AX — Calling / Visitor Reports API auth (`AUTH_004`) — Sep 2026

**Status: implemented** — HANDOFF **§46** · `requireAnyAccess`

### P0

| Route | Allow |
|-------|--------|
| `GET /api/admin/calling-actions` (+ summary, queue/actions, leads/actions) | `admin` \| `calling_reports` \| `hr` |
| `GET /api/hr/calling-actions` (+ aliases) | same |
| `GET /api/admin/visits` | `admin` \| `visitor_reports` |
| `GET /api/admin/dealers` | `admin` \| `calling_reports` (employee filter) |

GET-only for report grants. Mutations stay behind `authorizeAdmin` / `requireAdminAccess`.

### QA checklist

- [x] `calling_reports` only → Calling Reports actions **200**
- [x] `visitor_reports` only → Visitor Reports list **200**
- [x] Full admin still works
- [x] Report users cannot PUT Users / mutate quotations

**Code:** `utils/userAccess.ts` (`requireAnyAccess`), `routes/adminRoutes.ts`, `routes/hrLeadRoutes.ts`, `controllers/visitController.ts`, `controllers/adminController.ts`

---

## §AY — Dealer Call Analytics live update after Current Lead action — Sep 2026

**Status: implemented** — HANDOFF **§48** / **§5**

### P0

1. PATCH outcome → persist one history row; echo `callingAction` / `actionRow` in response.
2. Emit `calling:actions-updated` to **stream:dealers** + **stream:hr** (`reason: dealer_action`).
3. GET `…/calling-actions?range=all&limit=2000` returns full history with ISO `actionAt` + social identity fields.

### QA checklist

- [x] Submit outcome → PATCH **200** + row persisted
- [x] GET calling-actions includes that row
- [x] Socket emit to dealers + hr
- [x] Stable action `id` (no double-count)

**Code:** `utils/realtime.ts` (`emitCallingActionsUpdated`), `controllers/callingLeadController.ts`

---

## §AZ — HR Social Media auto-sync every 30 min — Sep 2026

**Status: implemented** — HANDOFF **§48** / **§AP** · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts`

### P0

| Item | Detail |
|------|--------|
| Route | `POST /api/hr/sheet-sources/sync-all` |
| Auth | HR JWT or `x-cron-secret: $CRON_SECRET` |
| Cron | In-process every **30 min** (`sheetAutoSyncCron`) + optional external crontab |
| Socket | `calling:uploads-updated` `{ reason: "sheet_auto_sync" }` |
| Manual | `POST …/:id/sync` → `sheet_sync` |

### QA checklist

- [x] sync-all with cron secret → **200** + socket
- [x] In-process cron starts with server
- [x] Manual Sync now still works

**Code:** `controllers/hrSheetSourceController.ts` (`runHrSheetSourcesSyncAll`), `utils/sheetAutoSyncCron.ts`, `server.ts`

---

## §BA — PDF panel range unchecked must persist (clear on save) — Sep 2026

**Status: implemented** — HANDOFF **§48.3** (FE HANDOFF **§48**) · Quotation PDF optional INA / Waaree ranges

### Product

INA **500–600W Bifacial** and Waaree **580W N-Topcon** (and related) range checkboxes are **optional**. Unchecked → PDF shows the entered wattage (e.g. **620W**), not the range label. Save + reopen must stay unchecked.

| Field | Unchecked | Checked |
|-------|-----------|---------|
| `pdfPanelRangeKey` / `pdf_panel_range_key` | `""` or `null` — **clear** previous | e.g. `ina_500_600_bifacial`, `waaree_580_620`, `waaree_580_700_bifacial_topcon` |
| `pdfUsePanelSizeRange` | `false` | `true` |

### P0 rules

1. `PATCH …/quotations/{id}/products` — empty/`null` key **must overwrite** the old DB value (do not ignore empties; do not resurrect via camel/snake `??` fallback).
2. Explicit `pdfUsePanelSizeRange: false` also clears `pdfPanelRangeKey` when key fields are omitted.
3. **Do not** default INA → `ina_500_600_bifacial` when the key is missing/empty.
4. GET list/detail must echo cleared state (`pdfPanelRangeKey: null`, `pdfUsePanelSizeRange: false`) via `quotationProductPdfDisplayApiFields`.
5. Allowlist includes `ina_500_600_bifacial`, `waaree_580_620`, `waaree_580_700_bifacial_topcon` (+ existing §X keys).

### QA checklist

- [x] INA + 620W + box unchecked → PATCH → GET empty key + `pdfUsePanelSizeRange: false`
- [x] Reopen stays unchecked; PDF shows **620W**, not 500–600W range
- [x] Same for Waaree 580 Topcon unchecked + custom W
- [x] Checked range still persists allowlisted keys

**Code:** `utils/quotationProductPdfDisplay.ts` (`buildQuotationProductPdfPersistFieldsForUpdate`, `resolveSentPdfPanelRangeKey`), `controllers/quotationController.ts` (products PATCH), Zod `PDF_PANEL_RANGE_KEYS` in `validations/quotationValidations.ts`

---

## §BB — Final settlement persist in PostgreSQL (Completed + Revert) — Sep 2026

**Status: implemented** — HANDOFF **§49** · `BACKEND_SETTLEMENT_REMARKS.md` · `BACKEND_FINAL_SETTLEMENT.ts` · `BACKEND_REVERT_SETTLEMENT.md`

### Product / UI (SPA) — working conditions

| UI | Behavior |
|----|----------|
| Remaining | **₹0** |
| Subtotal | ~~original~~ → **net** (after `d`) |
| `d` | unpaid gap only (`originalSubtotal − paid`) |
| Status | **Completed only** — must survive hard refresh (not Pending & Partial) |
| Actions | **Hide Submit**, show **Revert** only |

Without GET echo of `finalSettlementApplied`, settle looks fine then refresh → Pending (e.g. JYOTI ₹5,000).

### Math (must match SPA — server authoritative)

```
d / settlementAmount / finalSettlementAmount = originalSubtotal − paid   // gap ONLY
discountAmount                               = ABSOLUTE SET to d         // never ADD
remaining = 0 · paymentStatus = completed · finalSettlementApplied = true
```

| Case | Subtotal | Paid | `d` |
|------|----------|------|-----|
| JYOTI | 2,75,000 | 2,70,000 | **5,000** |
| ARTI | 2,90,000 | 2,89,000 | **1,000** (not 2,000) |

Body amounts are ignored for `d` so SPA retries cannot double.

### 1) Migration

```sql
ALTER TABLE quotations
  ADD COLUMN IF NOT EXISTS final_settlement_applied BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS final_settlement_amount  NUMERIC(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS final_settlement_at      TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS final_settlement_by      UUID NULL,
  ADD COLUMN IF NOT EXISTS final_settlement_remarks TEXT NULL,
  ADD COLUMN IF NOT EXISTS remaining_amount         NUMERIC(12,2) DEFAULT 0;
```

**This repo:** camelCase columns (`finalSettlementApplied`, …) via Sequelize `underscored: false`. Migration `20260916120000-add-settlement-remarks-to-quotations.js` is idempotent.

### 2) Settle — `POST /api/quotations/:id/final-settlement`

| Field | Value |
|-------|--------|
| `finalSettlementApplied` | `true` |
| `finalSettlementAmount` | `d` = `originalSubtotal − paid` (gap only) |
| `finalSettlementRemarks` | optional |
| `discountAmount` | **absolute SET** to `d` — never ADD on retries |
| `paymentStatus` | `completed` |
| `remaining` / `remainingAmount` | **0** |

**Do not** change installment paid rows. Idempotent (no double `d`); heals previously doubled rows.

**SPA fallbacks** (same persist): `PATCH /pricing`, `PATCH /discount`, `PATCH /payment-details`, `PATCH /quotations/:id` — `utils/quotationFinalSettlementPersist.ts`.

### 3) GET must echo (approved list + by-id)

Return the same fields so hard refresh stays Completed, Remaining ₹0, correct `d`, Revert-only.

When applied **or** `finalSettlementAmount > 0` → force `remaining=0` + `paymentStatus=completed` in reconcile.

### 4) Revert — `POST /api/quotations/:id/revert-final-settlement`

Also: `DELETE /api/quotations/:id/final-settlement`.

Clear applied / amount / remarks / at / by; restore `discountAmount`, `remaining`, `paymentStatus`. Installments unchanged.

### Done when

- [x] Settle → refresh still **Completed**, Remaining **₹0**, correct `d` (JYOTI 5,000 / ARTI 1,000)
- [x] Not in Pending & Partial after refresh
- [x] Submit hidden · Revert only
- [x] Revert restores balance
- [x] Installment paid rows never rewritten

**Code:** `controllers/quotationController.ts`, `utils/quotationFinalSettlementPersist.ts`, `utils/quotationApiJson.ts`, `utils/quotationSettlementRemarks.ts`, `models/Quotation.ts`, `validations/quotationValidations.ts`

---

## §BD — Subvendors + office-inside ledger (DB, not localStorage) — Sep 2026

**Status: implemented** — HANDOFF **§54** · `BACKEND_SUBVENDORS.ts`

New tables `subvendors` + `subvendor_ledger` and admin-only APIs so the Subvendor page persists server-side.

### Endpoints (admin JWT)

- `GET /api/admin/subvendors` (optional `?kind=office_inside|office_outside`) → `{ success, data: { subvendors: [...] } }`
- `POST /api/admin/subvendors` → 201
- `PATCH /api/admin/subvendors/:id` · `DELETE /api/admin/subvendors/:id` (ledger rows kept, `vendor_id` → null)
- `GET /api/admin/subvendors/ledger?vendorId=&search=` → `{ success, data: { items: [...] } }`
  - `vendorId` = linked dealer id (matches `subvendors.dealer_id` or the quotation's dealer); a subvendor UUID is also accepted
  - `search` = customer name / mobile, vendor name, quotation id (ILIKE)
- `PATCH /api/admin/subvendors/ledger/:quotationId` — **partial upsert**: only keys present are written; missing keys never reset columns. Amounts rounded to whole INR. `vendor_id` = `office_inside` subvendor whose `dealer_id = quotation.dealerId` (or explicit valid `vendorId`)

### Validation

| Kind | Rule |
|------|------|
| `office_inside` | `dealerId` required + must exist (`VAL_DEALER`); blank name / mobile / email / city filled from dealer; one per dealer → 409 `SUBVENDOR_DUP` |
| `office_outside` | `name` required (`VAL_NAME`); `dealerId` forced null |

Input accepts camelCase or snake_case (`dealer_id`, `contact_name`, `loan_amount`, `received_amount`, `cost_of_site`, `file_charges`, `gst_charges`). Responses echo both.

Errors: `AUTH_004` (403 non-admin) · `VAL_KIND` · `VAL_DEALER` · `VAL_NAME` · `SUBVENDOR_DUP` · `SUBVENDOR_404` · `QUOTATION_404`.

**Oct 2026 — cost-of-site breakdown (verified, no change):** FE sends office inside `{ proposal, fileCharges, pi, gstCharges, others, costOfSite }` and normal vendor `{ pi, others, costOfSite }`. Ledger PATCH upserts by `quotation_id` even when the dealer has no office-inside subvendor (`vendor_id` null); omitted keys keep their values. GET ledger LEFT JOINs the vendor, so null-vendor rows are returned (with `vendorId=<dealerId>` they match via the quotation's dealer). `quotations.site_cost` (`PATCH /quotations/:id/payment-details { siteCost, site_cost }`, §30) is a **separate** amount — the Office Inside table Cost of site (PI + others), not the ledger `costOfSite` (see §BO). GST `(proposal − PI) × 8.9%` and Profit `subtotal − cost of site` stay FE-only.

### Done when

- [x] Vendors + ledger survive refresh / other browsers
- [x] Ledger PATCH with one field leaves others unchanged
- [x] Duplicate office inside → 409
- [x] Delete vendor keeps ledger rows
- [x] Non-admin → 403

**Code:** `models/Subvendor.ts`, `models/SubvendorLedger.ts`, `utils/subvendorApi.ts`, `controllers/subvendorController.ts`, `routes/adminRoutes.ts`, `database/migrations/20260928120000-create-subvendors-and-ledger.js`, `config/sequelizeBootstrap.ts`

---

## §BE — Subvendor profit ratio on create/edit — Sep 2026

**Status: implemented** — HANDOFF **§55** · `BACKEND_SUBVENDORS.ts` (`roundProfitRatio`, `publicSubvendor`)

No new route; same `/api/admin/subvendors` APIs as §BD (admin JWT).

### Migration

```sql
ALTER TABLE subvendors
  ADD COLUMN IF NOT EXISTS profit_ratio NUMERIC(6, 2) NOT NULL DEFAULT 0;
```

`20260929120000-add-profit-ratio-to-subvendors.js` (also applied at boot by `ensureSubvendorTables()`).

### Contract

- Percent 0–100 (clamped), two decimals. Empty / invalid → 0.
- `POST /admin/subvendors` — saves `profitRatio` / `profit_ratio`.
- `PATCH /admin/subvendors/:id` — updates only when the key is sent; omitted never resets to 0.
- GET list / POST / PATCH responses always echo `{ "profitRatio": 10, "profit_ratio": 10 }`.

### Done when

- [x] Create with 12.5 → refresh / other device shows 12.5
- [x] Edit other fields → profit ratio unchanged
- [x] Legacy rows → `profitRatio: 0` (never omitted)

**Code:** `models/Subvendor.ts`, `utils/subvendorApi.ts`, `controllers/subvendorController.ts`, `config/sequelizeBootstrap.ts`

---

## §BF — Accept ACDB/DCDB `As per the set` (catalog validation) — Sep 2026

**Status: implemented** — HANDOFF **§56** · `BACKEND_QUOTATION_ACDB_LITHIUM.ts`

**Live 400 on save / revise** (Tata package, final amount already filled): `Invalid ACDB option: As per the set`.

- Root cause: the Tata DCR package validator (`utils/quotationTataDcrValidation.ts`) checked `acdb` / `dcdb` strictly against the catalog. The generic `validateProductSelection` already allowed the placeholder.
- `As per the set` / `As per Set` now valid for `acdb` and `dcdb` on every path (same as inverter / panel). Persisted and echoed as sent.
- Catalog failures return **`VAL_PRODUCT`** (`Invalid product selection` + `details`) instead of `VAL_003`, so the SPA no longer shows "Final amount is required" for them. POST `/api/quotations` and PATCH `/api/quotations/:id/products`.

### Done when

- [x] Tata package with ACDB/DCDB `As per the set` → save / revise 200; GET echoes it
- [x] Unknown ACDB → 400 `VAL_PRODUCT`

---

## §BG — Persist include lithium battery on quotation products — Sep 2026

**Status: implemented** — HANDOFF **§56** · `BACKEND_QUOTATION_ACDB_LITHIUM.ts`

On `POST /api/quotations` and `PATCH /api/quotations/:id/products`, save and echo:

```json
{
  "includeLithiumBattery": true,
  "batteryCapacity": "100kWh",
  "hybridInverter": "Vsole",
  "batteryPrice": 2006000
}
```

- New column `quotation_products."includeLithiumBattery" BOOLEAN NOT NULL DEFAULT FALSE` — migration `20260930120000-add-include-lithium-battery-to-quotation-products.js` + boot ensure; one-time backfill TRUE where battery capacity / price already set.
- Snake aliases accepted (`include_lithium_battery`, `battery_capacity`, `hybrid_inverter`, `battery_price`); GET echoes camel + snake.
- POST without the flag infers it from battery fields; PATCH writes it only when the key is sent.

### Done when

- [x] Tick + values → refresh keeps them
- [x] PATCH without the flag keeps it; untick persists `false`

---

## §BH — Structure type `Mono rail` — Oct 2026

**Status: implemented** — HANDOFF **§57** · `BACKEND_QUOTATION_MONO_REAL.ts` · helper `utils/structureType.ts`

Canonical label **`Mono rail`**. No new route.

- `validateProductSelection` (create + PATCH `…/products`, generic and Tata paths) accepts `Mono rail` even if the saved catalog lists only GI. Alias `Mono Rail` → stored as `Mono rail`. Never 400 `Invalid structure type` for it.
- Persisted verbatim (never rewritten to `GI Structure`). GET echoes `structureType` / `structure_type` (+ `structurePrice` / `structure_price`).
- `GET /api/quotations/product-catalog` always includes `Mono rail` in `structures.types` (`DEFAULT_STRUCTURE_TYPES`, merged on every read).
- Pricing `structures[]` — same INR as GI: Mono rail 1kW 8000 · 3kW 24000 · 5kW 40000 · 10kW 80000 (seed). On GET, any GI size missing a Mono rail row gets one at the GI price. Agent price lookup falls back to the GI product. No 400.
- Catalog failures → `VAL_PRODUCT`, not `VAL_003` (§BF).

```json
{
  "structureType": "Mono rail",
  "structure_type": "Mono rail",
  "structureSize": "5kW",
  "structurePrice": 40000
}
```

### Done when

- [x] Catalog lists Mono rail
- [x] Save / revise with Mono rail → 200; refresh still Mono rail
- [x] Mono rail 5kW priced 40000

---

## §BI — PDF range checkbox allows +1 extra panel — Oct 2026

**Status: verified (already compliant)** — HANDOFF **§58** · `BACKEND_QUOTATION_EXTRA_PANEL.ts`

Dealer Panel Quantity is capped to the package (nominal kW + 400W). Example: Adani **620W** on a **5kW / 5.4kW** package → **8** panels (4,960W). Checking a PDF range allows **9**.

No new field or route — the PDF range key is the flag.

- `panelQuantity` saved as sent; 9 stays 9 (never rewritten to 8 / 0 because a range is on).
- No server-side DC-watt cap exists. If added: with `pdfPanelRangeKey` (or DCR / Non-DCR twin) set, `maxW = systemKw × 1000 + 400 + panelW`.
- GET echoes `panelQuantity: 9` + range key; quantity never recomputed on GET.
- Extra panel does not change package price / subsidy.
- Failures → `VAL_PRODUCT`, not `VAL_003`.

```json
{
  "panelBrand": "Adani",
  "panelSize": "620W",
  "panelQuantity": 9,
  "pdfPanelRangeKey": "adani_610_625_bifacial_topcon",
  "pdfUsePanelSizeRange": true
}
```

### Done when

- [x] Range checked + 9 → save 200 → refresh 9
- [x] Price / subsidy unchanged

---

## §BJ — Subvendor file cost per kW + leaser paid / remaining — Oct 2026

**Status: implemented** — HANDOFF **§59** · `BACKEND_SUBVENDORS.ts`

Same routes (`POST` / `PATCH /admin/subvendors[/:id]`, `GET /admin/subvendors`), admin JWT.

```sql
ALTER TABLE subvendors
  ADD COLUMN IF NOT EXISTS file_cost_per_kw NUMERIC(14,2) NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS leaser_paid      NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS leaser_remaining NUMERIC(14,2) NOT NULL DEFAULT 0;
```

Migration `20261005120000-add-file-cost-and-leaser-to-subvendors.js` + boot ensure.

- Accept camelCase + snake_case (`fileCostPerKw` / `file_cost_per_kw`, `leaserPaid` / `leaser_paid`, `leaserRemaining` / `leaser_remaining`).
- Amounts rounded to whole INR, >= 0. `fileCostPerKw` missing / 0 / invalid → 1000. Leaser fields 0 on POST when omitted.
- PATCH partial: omitted keys keep stored values (never reset to 0 / 1000).
- GET / POST / PATCH always echo all four (`profitRatio`, `fileCostPerKw`, `leaserPaid`, `leaserRemaining`) camel + snake.
- FE-only: kW rounding, file charges `round(kW) × fileCostPerKw` (saved to ledger `fileCharges` on Submit Manage), profit amount `proposal × profit ratio`.

### Done when

- [x] Save → refresh / other login keeps file cost + leaser values
- [x] PATCH of another field keeps them

---

## §BK — Dealer leaser payments (DB, not localStorage) — Oct 2026

**Status: implemented** — HANDOFF **§60** · `BACKEND_SUBVENDOR_LEASER.ts` (FE notes may label this §BG; §BG here is lithium battery)

| What | Detail |
|------|--------|
| `subvendors` columns | `file_cost_per_kw` (1000), `leaser_paid` (0), `leaser_remaining` (0) — §BJ |
| New table | `subvendor_leaser_payments` — `date`, `amount`, `type`, `remark`, `customer_ids` JSONB, `sort_order` (FK `vendor_id` → subvendors, CASCADE) |
| `GET /admin/subvendors/leaser` | All payments (`?vendorId=` optional) + per-vendor `balances` |
| `GET /admin/subvendors/:id/leaser` | One vendor + `currentBalance` + payments |
| `PUT /admin/subvendors/:id/leaser` | Replace all payments for that vendor (transaction); optional `leaserRemaining` |

- `:id` / `vendorId` = subvendor UUID or dealer id (→ office_inside subvendor).
- **Current balance starts at 0 and equals `SUM(payment.amount)`**; PUT stores it on `leaser_paid`. Never derived from file cost × kW.
- Amounts whole INR ≥ 0; `sortOrder` missing → position. Bad date / missing array → 400 `VAL_LEASER`.
- Migration `20261007120000-create-subvendor-leaser-payments.js` + boot ensure. Admin JWT.

### Done when

- [x] Save → refresh / other login / other browser shows the same payments + balance
- [x] No payments → balance 0

---

## §BL — Office Inside Download Excel: dealer + install / meter date-or-status — Oct 2026

**Status: implemented** — HANDOFF **§61** · `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts` (FE notes may label this §BJ; §BJ here is subvendor file cost / leaser)

No new download API — Excel is built in the browser from the list GETs.

On `GET /api/quotations?status=approved` and `GET /api/admin/quotations`:

- Always nest `dealer` with `id`, `firstName`, `lastName`, `mobile` (+ alias `phone`). Flat `dealerName` / `dealerMobile` (+ snake) also echoed on both lists.
- Installation date: `installerApprovedAt` is persisted when installation is approved (already).
- Metering date: `mcoAt` (and `meteringApprovedAt`) persisted when metering completes (already).
- `installationStatus` + metering status still echoed so the SPA shows date only when approved, else Pending / In Progress.
- Payment status, file login and installment fields stay on GET (cards use them).

### Done when

- [x] Excel Dealer Name / Mobile filled for every row
- [x] Installation / Metering columns show approval dates after refresh

---

## §BM — Office Inside Collect self / To Chairbord — Oct 2026

**Status: implemented** — HANDOFF **§62** · `BACKEND_COLLECT_SELF_LEASER.ts` (FE notes may label this §BK / HANDOFF §57; those numbers are taken here)

No new routes — two persist changes.

1. **Installment "Collected by"** — `PUT /quotations/:id/installments` and `PATCH /payment-details` accept per phase (camel or snake):
   - `collectDestination` — `self` | `chairbord` (**default chairbord**)
   - `collectKind` — `complete` (default) | `partial`, only when self (else null)
   - `collectSelfAmount` / `collectChairbordAmount` — whole INR, always sum to `paidAmount` (chairbord → 0 / paid; self + complete → paid / 0; self + partial → sent self ≤ paid, chairbord = remainder)

   Stored on `quotation_payment_phases` (`collectDestination`, `collectKind`, `collectSelfAmount`, `collectChairbordAmount`) for Cash/UPI only; loan / bank / missing mode → all null. Extra phase keys are stripped, never 400. Echoed (camel + snake) on every phase in quotation + admin GETs; legacy Cash/UPI rows read back as chairbord. The installment handler does not create leaser rows (SPA: chairbord → none; self + complete → paid; self + partial → self amount).
2. **Leaser ids stay `lp-self-…`** — `subvendor_leaser_payments.id` is TEXT; `PUT /admin/subvendors/:id/leaser` keeps client ids (`lp-self-{quotationId}-{phaseNumber}`) as sent, so re-saves replace instead of duplicating. Missing id → server UUID.

3. **Leaser responses** also echo `totalPayment` / `total_payment` (= `leaser_paid` = SUM of payments). Statement CSV totals are FE-only (Total remaining = Total profit − Total payment).

Migrations `20261008120000-collect-destination-and-leaser-text-id.js`, `20261009120000-add-collect-kind-and-split-to-payment-phases.js` + boot ensure.

### Done when

- [x] Cash/UPI phases keep self / chairbord after refresh; loan → null
- [x] Self + Partial keeps kind + split amounts after refresh; missing destination → chairbord
- [x] Saving twice leaves one leaser row per `lp-self` id

---

## §BN — Crompton set inverter follows the set (3kW / 5kW) — Oct 2026

**Status: implemented** — HANDOFF **§63** · `BACKEND_CROMPTON_DCR_SET.md` / `BACKEND_CROMPTON_DCR_SET.ts` (FE notes may label this §BM / HANDOFF §59; those numbers are taken here)

No new routes. Persist what the SPA sends.

| Set | inverterBrand | inverterSize | Price |
|-----|---------------|--------------|-------|
| 3 kW / 1-Phase | Crompton | 3kW | ₹2,10,000 |
| 5 kW / 1-Phase | Crompton | 5kW | ₹2,95,000 |

1. **Validation** — Crompton set skips the generic catalog check (`validateCromptonDcrProductSelection`: 1-Phase + Crompton brand only); inverter size is never checked. `isAllowedCromptonInverterSize` accepts 3kW / 5kW / legacy 3.6kW. No 400 for 3kW / 5kW.
2. **Persist / echo** — `preserveCromptonSetIdentity` keeps the sent `inverterSize` (3kW / 5kW / old 3.6kW); only fills it from `systemSize` when missing (was hard-coded 3.6kW).
3. **Set price** — `resolveDcrSetPriceForProducts`: `panelType === "Crompton set"` + `systemSize` + 1-Phase → 210000 / 295000; `inverterSize` ignored, so old 3.6kW files price the same.
4. **Pricing tables** — defaults + seed: Crompton dcr rows and presets use 3kW → 3kW, 5kW → 5kW; Crompton inverter component row 3.6kW → 3kW (₹42,000). `GET /pricing-tables` also rewrites stored Crompton set dcr rows / presets still on 3.6kW to the set size (and the legacy Crompton 3.6kW inverter row → 3kW unless a 3kW row exists). Admin PUT stores what is sent.

### Done when

- [x] Crompton 3kW set with 3kW inverter and 5kW set with 5kW inverter save and GET-echo unchanged
- [x] Old 3.6kW quotations still echo 3.6kW and price 210000 / 295000
- [x] Pricing-tables presets show 3kW / 5kW Crompton inverters

---

## §BO — Office Inside table cost/profit vs vendor cost/profit — Oct 2026

**Status: verified, no code change** — HANDOFF **§64** · `BACKEND_SUBVENDOR_LEASER.ts` (FE notes label this §BN / HANDOFF §60; those numbers are taken here)

No new routes. Two amounts stay separate:

| Where | Persisted on | Formula (FE) |
|-------|--------------|--------------|
| Office Inside table / Excel | `quotations.site_cost` (`siteCost` / `site_cost`) | PI + others; Profit = subtotal − that |
| Subvendor dealer leaser | ledger `cost_of_site` (`costOfSite`) | PI + file + GST + others; Profit vendor = subtotal − that |
| Total remaining | FE (or `leaser_remaining` if sent) | Profit vendor − Total payment |

- `siteCost` echoed (camel + snake) on quotation + admin list / by-id (`quotationPaymentApiFields`).
- Ledger GET echoes `pi`, `others`, `fileCharges`, `gstCharges`, `proposal`, `costOfSite` (camel + snake).
- `PATCH /payment-details` writes only `quotations.site_cost`; `PATCH /admin/subvendors/ledger/:quotationId` writes only the ledger row — neither copies into the other.
- `leaser_remaining` is stored only when sent on `PUT /admin/subvendors/:id/leaser`; never derived from `profit_ratio`.
- Example: PI 153775, file 3000, GST 5004 → table `siteCost` 153775, vendor `costOfSite` 161779.
- Note: `payment-details` still accepts the legacy §30 alias `costOfSite` for `siteCost` when `siteCost` / `site_cost` are absent — the SPA should send `siteCost` there.

---

## §BP — Google Sheets: credentials missing vs invalid vs Google 403 — Oct 2026

**Status: implemented** — HANDOFF **§65** · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` (FE notes label this §BO / HANDOFF §61; those numbers are taken here)

Before: invalid `GOOGLE_SERVICE_ACCOUNT_JSON` threw the same "not configured" error as a missing env (503 `CFG_GOOGLE_SHEETS`), and Google 403 / JWT failures came back as 500 `SYS_001`, so the SPA showed "Google credentials pending" even with the env set.

No new routes. `POST /hr/sheet-sources/discover`, `POST /hr/sheet-sources/:id/sync`, `POST /hr/sheet-sources/sync-all` return `{ success: false, error: { code, message } }`:

| When | HTTP | error.code |
|------|------|------------|
| `GOOGLE_SERVICE_ACCOUNT_JSON` and `GOOGLE_APPLICATION_CREDENTIALS` both empty (and no `secrets/` key file) | 503 | `GOOGLE_SHEETS_CREDENTIALS_MISSING` |
| JSON set but not valid / not a service account key; or credentials path missing | 500 | `GOOGLE_SHEETS_CREDENTIALS_INVALID` |
| Google 403 | 500 | `GOOGLE_SHEETS_PERMISSION_DENIED` — Google's message + "share with `<client_email>` as Editor" |
| Other Google API / JWT error | 500 | `GOOGLE_SHEETS_API_ERROR` — Google's message |

- `getSheetsClient` (`utils/hrSheetGoogleAuth.ts`) is the single helper; `googleSheetsErrorResponse` maps errors.
- dotenv-expanded newlines in the private key are re-escaped before `JSON.parse`.
- Sync failures still write `lastSyncStatus: 'error'` / `lastSyncError` (except MISSING). Sync-all per-tab rows add `errorCode` / `error_code`.
- Ops: restart the API after `.env` changes; share the spreadsheet with the service account email as **Editor**.

---

## §BQ — Dealer leaser payment date = Accounts installment Due Date — Oct 2026

**Status: implemented** — HANDOFF **§66** · `BACKEND_COLLECT_SELF_LEASER.ts` / `BACKEND_SUBVENDOR_LEASER.ts` (FE notes label this §BP / HANDOFF §62; those numbers are taken here)

No new routes.

1. **Leaser PUT** (`/admin/subvendors/:id/leaser`) — `date` / `paymentDate` / `payment_date` stored DATEONLY: `YYYY-MM-DD` exactly as sent; `DD/MM/YYYY` and timestamps → India calendar day. Never NOW(), `created_at` or installment `paymentDate`.
2. **Leaser GET** — each payment echoes `date`, `paymentDate`, `payment_date` as `"YYYY-MM-DD"`.
3. **Installment GETs** (quotation list / by-id, admin list / by-id) — `dueDate` + `due_date` as `"YYYY-MM-DD"` (India calendar day; was a UTC ISO datetime). Input accepts `dueDate` or `due_date` (YYYY-MM-DD / DD/MM/YYYY / ISO). `paymentDate` unchanged (ISO).
4. Installment handler does not set leaser dates or create leaser rows (SPA PUTs leaser).

Helper: `utils/dateOnly.ts` (`toDateOnly`).

### Done when

- [x] Due Date 18/09/2026, Collect self saved today → GET leaser date `2026-09-18`; installments `dueDate` `2026-09-18`

---

## §BR — Calling Data tabs: Scheduled ⊂ Connected, Dialled includes scheduled, 3-outcome PATCH — Oct 2026

**Status: implemented** — HANDOFF **§67** · `BACKEND_CALLING_DATA_TABS.ts` (FE notes label this §BQ / HANDOFF §63; those numbers are taken here)

No new routes. Tabs overlap; one row per lead, by its latest action:

| Tab | Who belongs |
|-----|-------------|
| Scheduled | Connected + Decision Pending only |
| Dialled | All connected + not-connected, including scheduled |
| Connected | Connected, including Decision Pending |
| Not Connected | Not-connected reasons only |

- `GET /dealers/me/calling-actions/dialled|connected|not-connected` — latest action per lead (was every history row, minus scheduled ones); filters / search / pagination totals are per lead. Not-connected = `classifyCallingConnection` (status text / category), no longer a free-remark text match.
- `GET /dealers/me/calling-queue/scheduled` + `counts.scheduled` — rescheduled assignments whose latest status is connected.
- Snapshot on `GET …/calling-queue/next|current` uses the same rules.
- `PATCH …/calling-queue/:leadId/action`: Interested `called` / Not Interested `not_interested` / Decision Pending `follow_up` + `nextFollowUpAt`. Allowed from Scheduled before the follow-up is due (was `LEAD_005`). On a completed lead (Connected / Not Connected Move) the latest history row takes the new outcome and Decision Pending sets the assignment back to `rescheduled` + `nextFollowUpAt`.

### Done when

- [x] Dialled = Connected + Not Connected (verified on dev for the 3 largest dealers); no lead on both
- [x] Every Scheduled lead is on Connected → Decision Pending
- [x] Move from Not Connected → lead leaves Not Connected

---

## §BS — Calling actions echo Social Media vs Calling data source — Oct 2026

**Status: implemented** — HANDOFF **§68** · `BACKEND_CALLING_SOCIAL_SOURCE.ts` (FE notes label this §BR / HANDOFF §64; those numbers are taken here)

No new routes. Every calling-action row and queue lead returns (camel + snake): `sourceType`, `platform`, `campaignName`, `sheetSourceId`, `uploadFileName`, `externalId`, plus `isSocialMedia` and `leadSource` (`social_media` / `calling_data`).

- `GET /dealers/me/calling-queue/next|current` (incl. tab arrays) — from the lead + upload batch (already in place).
- `GET /dealers/me/calling-actions` (+ dialled / connected / not-connected), `GET /admin/calling-actions`, `GET /hr/calling-actions` — snapshot on the action first, then the joined lead.
- `PATCH /dealers/me/calling-queue/:leadId/action` — copies the six fields onto the history row, so history stays Social after refresh even if the lead changes.
- Social = `sheetSourceId` set, `sourceType` `google_sheet` / meta, or platform ig / fb / meta. CSV uploads stay `csv`.
- Existing history backfilled at boot (`ensureCallingActionSourceColumns`) and by migration `20261013120000-add-source-to-calling-action-history.js`.

### Done when

- [x] Social lead action → `sourceType: google_sheet`, `platform`, `campaignName`, `sheetSourceId` echoed on dealer, admin and HR lists
- [x] CSV lead action → `sourceType: csv`, `uploadFileName` = CSV file name
- [x] Rows saved before the snapshot still classify via the lead

---

## §BT — Calling Reports list filter: source / connection / search — Oct 2026

**Status: implemented** — HANDOFF **§69** · `BACKEND_CALLING_SOCIAL_SOURCE.ts` §6 (FE notes label this §BS / HANDOFF §65)

`GET /admin/calling-actions` (also `/hr/calling-actions`, `/dealers/me/calling-actions`):

```
?range=&startDate=&endDate=&dealerId=&source=all|social|normal&connection=all|connected|not_connected&search=
```

- `source` — Social per §BS (snapshot on the action, else the lead); `normal` = everything else.
- `connection` — `classifyCallingConnection`, the same rule as the Connected / Not Connected cards.
- `search` — unchanged (name, last-10 mobile, dealer, status / remark).
- Six cards (`/calling-actions/summary`, list `summary` with `summaryScope=full`) stay date + employee only.
- Unknown values / extra params ignored (no 400). Auth per §AX (admin / calling_reports / hr).

### Done when

- [x] social + normal = all; connected + not_connected = all (dev: 221 + 116,883; 49,533 + 67,571 of 117,104)
- [x] Summary totals identical with and without source / connection / search

---

## §BU — Payment management Office: Chairbord / Other (office subvendor) — Oct 2026

**Status: implemented** — HANDOFF **§70** · `BACKEND_COLLECT_SELF_LEASER.ts` (extends §BM; FE notes label this §BK / HANDOFF §57)

Installment replace (`PUT /quotations/:id/installments`, `PATCH …/payment-details`) stores and echoes per phase:

| Field | Values |
|-------|--------|
| `collectDestination` | `chairbord` (default) \| `other` \| `self` |
| `collectVendorId` | office-inside subvendor id when `other` (alias `collect_vendor_id`); null otherwise |
| `collectSelfAmount` | amount going to that leaser (Other) or self |
| `collectChairbordAmount` | `paidAmount − collectSelfAmount` |
| `collectKind` | `complete` \| `partial` |

- Cash/UPI only; loan / bank → all null. Snake case accepted; extra phase keys stripped (no 400).
- `GET /quotations` (+ by-id, admin list / by-id) echo the same keys in camel + snake, so the dialog reopens as Other + office + amount.
- Leaser `PUT /admin/subvendors/:id/leaser` keeps client TEXT ids (`lp-collect-{quotationId}-{phaseNumber}`, old `lp-self-…`).
- The installment save never creates leaser rows.
- New column `quotation_payment_phases."collectVendorId"` VARCHAR(64) — boot ensure + migration `20261014120000`.

### Done when

- [x] Cash + Other partial 20000 of 50000 → GET `other` / vendor id / `partial` / 20000 / 30000 (verified on dev, rolled back)
- [x] Loan phase with Other sent → all null; Self + Complete unchanged

---

## §BV — Calling PATCH → Final Decision + sheet write-back — Oct 2026

**Status: implemented** — HANDOFF **§71** · `BACKEND_CALLING_DATA_TABS.ts` §3 · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` · `utils/callingSheetDecision.ts`

No new routes. On Connected outcomes / Move to Connected, `PATCH /dealers/me/calling-queue/:leadId/action` persists on `calling_leads`:

| Field | Value |
|-------|--------|
| `finalDecision` / `final_decision` | `Interested` / `Not Interested` / `Pending` (body or tagged `status_text` / action) |
| `finalDecisionReason` / `final_decision_reason` | free remark (e.g. `Transferred from Not Connected: {msg}`) |
| `secondCallResponse` / `second_call_response` | full tagged `callRemark` |

- SPA may send `finalDecision` / `secondCallResponse` (camel + snake).
- Not Connected (`statusCategory = call_connectivity`) → omit Final Decision.
- Transfer remark shape: `[customer_intent] Interested \| Transferred from Not Connected: {msg}` (legacy `Transfer Reason:` still OK).
- After PATCH, if `sheetSourceId` set → `scheduleHrLeadSheetWriteBack(leadId)` → `writeBackHrLeadToSheet` (immediate; cron sync-all is the ≤1h fallback).
- Pull sync: existing `(sheet_source_id, external_id)` skipped — never overwrite DB final_decision / call fields from empty/older sheet cells.

### Done when

- [x] Connected Interested / Not Interested / Pending → DB fields set; Not Connected omit
- [x] Move transfer remark → `final_decision_reason`
- [x] Sheet write-back scheduled after outcome PATCH (already wired; prefers persisted lead fields)

---

## §BW — Meta form email + Q&A on Current Lead — Oct 2026

**Status: implemented** — HANDOFF **§72** · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` · `utils/callingLeadFormFields.ts`

Table in this repo is `calling_leads` (FE docs say `hr_leads`). Columns (boot ensure + migration `20261017120000`):

```sql
ALTER TABLE calling_leads
  ADD COLUMN IF NOT EXISTS email VARCHAR(256) NULL,
  ADD COLUMN IF NOT EXISTS "formAnswers" JSONB NULL,
  ADD COLUMN IF NOT EXISTS "rawPayload" JSONB NULL;  -- already present on most DBs
```

Sheet sync (`rowToLeadObject` / `syncSheetTabSource`) maps:

| Sheet column | DB field |
|--------------|----------|
| `email` | `email` |
| `what_is_your_average_monthly_electricity_bill?` | `formAnswers[]` |
| `when_are_you_planning_to_install_solar?` | `formAnswers[]` |
| `do_you_have_an_open_rooftop?` | `formAnswers[]` |
| full row | `rawPayload` |

`formAnswers` shape: `[{ question, answer }, …]` with humanized answers (`_-_` → ` - `, `_` → space).  
`customerNote` = `Email: … · Average monthly electricity bill: … · When planning to install solar: … · Open rooftop: …`.

API echo (camel + snake) on dealer queue `currentLead` / next / lists, calling actions, and HR upload rows: `email`, `formAnswers` / `form_answers`, `raw` / `raw_json`, `customerNote` / `customer_note`. Falls back to parsing `rawPayload` when columns are empty (leads imported before the migration). Existing sheet leads get empty email/formAnswers filled on the next sync without overwriting CRM call fields.

### Done when

- [x] Migration / boot ensure adds columns
- [x] Sync persists email + formAnswers + customerNote + rawPayload
- [x] Queue / HR list echo fields

---

## §BX — Office Outside is a separate dataset (not All quotations) — Oct 2026

**Status: implemented** — HANDOFF **§73** · `BACKEND_OFFICE_OUTSIDE.ts`

Office Outside files live in `office_outside_records` + `office_outside_ledger`. They are **not** quotations and never appear on `GET /admin/quotations`.

### Endpoints (admin JWT)

- `GET/POST /api/admin/office-outside`
- `GET/PATCH/DELETE /api/admin/office-outside/:id`
- `POST /api/admin/office-outside/:id/send-to-accounts` — status `sent_to_accounts` only (no quotation insert)
- `PATCH /api/admin/office-outside/:id/slip` — `{ items, notes }`; 1-page slip, no Chairbord branding
- `GET /api/admin/office-outside/ledger` · `GET/PATCH /api/admin/office-outside/ledger/:id` (id = record id)

`GET /admin/subvendors?kind=office_outside` is still the vendor list. `vendorId` on a record/ledger must be an `office_outside` subvendor (`VAL_VENDOR`). Display amount is `subtotal` (whole INR). `fileType` is `loan` | `cash` | `mix`. Extra body keys ignored.

Echo `recordId` / `record_id` and compatibility `quotationId` (same UUID — not a quotations row).

### Done when

- [x] Create + list do not show in All quotations
- [x] Ledger PATCH is partial; slip persists items + notes
- [x] office_inside vendorId → 400

**Follow-up (Oct 2026):** installments_json / payment_status / payment_mode; `PATCH …/:id/payment-details`; GST + cash_amount + cost_of_site on OO ledger; `?status=sent`; leaser allows office_outside + OO-* customerIds. Sent-row vendor/fileType PATCH is allowed (no `OO_ALREADY_SENT`). fileType omitted on create is not 400.

**Follow-up (Oct 2026) — one customer = one row:** last-10 `customer_mobile` unique (`office_outside_mobile_unique`); POST upserts the same `OO-*`; PATCH mobile collision → `409 OO_DUPLICATE_CUSTOMER` + `existingId`; `GET ?mobile=` exact lookup; empty list is `200 { records: [] }` (never 204). Persist only in `office_outside_records`.

**Follow-up (Oct 21 2026) — Send to Accounts (no new route):** persist `outsideVendorId` on PATCH/GET; `:id` is UUID PK or `OO-*` (do not 404 UUID-only ids); Send sets `sentToAccountsAt` and returns the row; empty vendor → `400 OO_VENDOR_REQUIRED`; missing id → `404 OO_404`; `GET ?status=sent` is `sentToAccountsAt IS NOT NULL`.

**Follow-up (Oct 21 2026) — Revert / retrieve-from-accounts:** `POST /admin/office-outside/:id/retrieve-from-accounts` (admin or accounts JWT) sets `sent_to_accounts_at = NULL`, does not delete the row, echoes `sentToAccountsAt: null`. Idempotent 200 if already pending. Fallback `PATCH { sentToAccountsAt: null }`. After revert, `?status=sent` omits it; all / pending show Send again. Never `OO_VENDOR_REQUIRED` / `OO_ALREADY_SENT` on retrieve.

**Follow-up (Oct 23 2026) — Amount / loan persist:** `loan_amount` / `cash_amount` on `office_outside_records` and ledger. `PATCH /admin/office-outside/:id` saves `subtotal` / `amount` / `loanAmount` / `cashAmount`. Ledger PATCH is partial (Save `{ proposal, loanAmount, cashAmount }` keeps PI/file/GST) and copies loan/cash onto the record. GET record + ledger echo both. Loan file with loan 0 uses the amount; a saved loan > 0 stays. Mount `/ledger` before `/:id`.

**Follow-up (Oct 23 2026) — Accounts → Vendor Outside hop:** `sent_to_outside_at`. `POST …/send-to-accounts` sets accounts timestamp only. `POST …/send-to-outside` (admin or accounts JWT) sets outside timestamp and keeps `sent_to_accounts_at`. `POST …/retrieve-from-accounts` clears **both**. `PATCH { sentToOutsideAt: null }` clears only outside. GET `?status=sent` = accounts timestamp set; `?status=outside` = outside timestamp set; `?status=pending` = both null.

**Follow-up (Oct 23 2026) — Vendor Outside bills:** `GET/PUT /admin/subvendors/:id/bills` and `GET /admin/subvendors/bills`. Full replace on Save payments (`date`, `basic`, `paymentMode`, `customerIds` OO-* or UUID, file data URL max 2.5 MB). Bills stay off leaser PUT. Loan/cash `0` is unset; a saved amount > 0 sticks. See `BACKEND_SUBVENDOR_BILLS.ts`.

**Follow-up (Oct 24 2026) — Paid amount (Accounts Paid, no new route):** Vendor Outside = `SUM(installments.paidAmount)` on the OO record (GET list/by-id must echo installments + scalar `paidAmount`; payment-details replace persists paid and sets ledger `received_amount`). Vendor Office = `SUM(installment.paidAmount)` on that dealer’s quotations. Do not mint a pay-full 1-installment row. Profit vendor on Outside is paid − bill − charges − GST.

**Follow-up (Oct 24 2026) — Bill ₹0 zeros GST / profit / remaining (HANDOFF §83 / FE §66 / their §BT):** If bill is ₹0, GST, profit vendor, and remaining are all ₹0. PUT leaser persists `leaserRemaining` as sent. Omitted remaining on `office_outside`: `billSum <= 0` → 0, else profit − leaser paid. GET/PUT bills echo `billSum: 0` when empty; no GST/profit on that route. See **§CB**.

---

## §CB — Vendor Outside: bill ₹0 → GST 0, profit 0, remaining 0 — Oct 2026

**Status: implemented** — HANDOFF **§83** · `BACKEND_SUBVENDOR_LEASER.ts` · `BACKEND_SUBVENDOR_BILLS.ts` · `BACKEND_OFFICE_OUTSIDE.ts`

Account Management → Vendor Outside → Dealer leaser. Bill is `SUM(subvendor_bills.basic_amount)` for that vendor. No new HTTP route. Office Inside leaser is unchanged. Payments-first then Bills is UI only — do not reorder GET leaser / GET bills.

| Route | Behaviour |
|-------|-----------|
| `PUT /admin/subvendors/:id/leaser` | Persist `leaserRemaining` as sent (SPA sends 0 when bill is 0). Do not overwrite with `(paid − bill − charges − GST) − leaser_paid` if bill is still 0 |
| PUT remaining omitted + `office_outside` | `billSum = SUM(bills.basicAmount)`; `billSum <= 0` → `leaser_remaining = 0`; else remaining = profit − leaser paid |
| `GET /admin/subvendors/:id/leaser` | Echo `billSum` / `gst` / `profit` (0 when `billSum <= 0`). Remaining echo 0 when bill is 0 |
| `GET/PUT /admin/subvendors/:id/bills` | Echo `billSum: 0` when there are no bills. Do not compute GST / profit |

Helpers (live in `utils/officeOutsideApi.ts`, copy-paste in `BACKEND_SUBVENDOR_LEASER.ts`): `officeOutsideLeaserGst`, `officeOutsideLeaserProfit`, `officeOutsideLeaserRemaining`.

Example: paid ₹1,70,000, bill ₹0 → GST ₹0, profit ₹0, remaining ₹0.

### Done when

- [x] Bill ₹0 → GET leaser gst / profit / remaining all 0
- [x] PUT remaining 0 persisted as sent
- [x] GET/PUT bills echo `billSum: 0` when empty
- [x] Office Inside leaser unchanged

---

## §CC — Jaipur / Ajmer sheet + 10-min pull + 2-hour write-back — Oct 26 2026

**Status: implemented** — HANDOFF **§84** (FE notes §67 / their §BU) · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` · `BACKEND_ADMIN_QUOTATION_STATUS.ts`

`GOOGLE_SHEETS_SPREADSHEET_ID=1XOBfLVkqJ6NHe8s1t-FAZXhwWUFwGfp3WwSYdHBriqk`. Share that sheet with the service account as Editor.

| Item | Behaviour |
|------|-----------|
| Discover | Upsert only tabs named **Jaipur** and **Ajmer**. Disable sources where spreadsheet id ≠ this one |
| Pull | Every **10 min** `POST /api/hr/sheet-sources/sync-all` (`x-cron-secret`) |
| Write-back | Every **2 hours** `POST /api/hr/sheet-sources/write-back-all` — Assigned Dealer, status, Remarks, 1st/2nd Call, Final Decision, Address. Immediate after assign / call / revert |
| Call columns | `first_call_response` / `second_call_response` = plain `status_text` (`Call Unanswered`, `Interested`). Never `[call_connectivity] Call Unanswered` |
| CREATED | Still import and assign to that tab's dealer pool. Assignment Status is not left blank |
| Stale reassign | Assigned, no action, dealer not live in 24h → random other dealer in the same tab pool who was live in 24h |

SQL (one-shot, also on boot):

```sql
UPDATE calling_lead_sheet_sources
SET enabled = false, "updatedAt" = NOW()
WHERE "spreadsheetId" <> '1XOBfLVkqJ6NHe8s1t-FAZXhwWUFwGfp3WwSYdHBriqk';
```

### Done when

- [x] Discover returns Jaipur / Ajmer only
- [x] Old spreadsheet sources disabled
- [x] Sync-all every 10 min; write-back-all every 2 hours
- [x] Sheet 1st/2nd Call is plain status_text
- [x] CREATED rows still import and assign

---

## §CD — Accounts Proposal on admin approve — Oct 26 2026

**Status: implemented** — HANDOFF **§85** (FE notes §68 / their §BV) · `BACKEND_APPROVE_PROPOSAL.ts` · `BACKEND_ADMIN_QUOTATION_STATUS.ts`

No new HTTP path. Column: `quotations.proposal NUMERIC(14,2)`. `subvendor_ledger.proposal` already exists.

`PATCH /admin/quotations/:quotationId/status`

| Payment type | Persist |
|--------------|---------|
| Loan / Cash + loan | `body.proposal` (or `proposalAmount`) required, INR > 0. Else 400 `VAL_PROPOSAL` |
| Cash | `quotations.proposal` = quotation subtotal. Body may omit proposal |
| Reject | `quotations.proposal = null`. Do not delete the ledger row |

Then upsert ledger: set only `proposal` (and loan if saved). Do not wipe PI / GST / others. If the ledger upsert fails, still return 200 for the approve.

Echo `proposal` on PATCH, GET list (`status=approved`), and GET detail.

### Done when

- [x] Loan/mix without proposal → 400 `VAL_PROPOSAL`
- [x] Cash approve stores subtotal as proposal
- [x] Ledger proposal upsert is partial and non-fatal
- [x] GET list/detail echo `proposal`

---

## §CE — Bank fees (loan / cash+loan; DB not localStorage) — Oct 30 2026

**Status: implemented** — HANDOFF **§86** (FE notes §70 / their §BX) · `BACKEND_BANK_FEES.ts` · Dec 12 Submit must stick → **§DI** / HANDOFF **§116**

No new HTTP path. Columns: `quotations.bank_fees`, `office_outside_records.bank_fees`.

`PATCH /quotations/:id/payment-details` and `PATCH /admin/office-outside/:id/payment-details` persist `bankFees` / `bank_fees`. Echo on GET. Cash = 0.

| Rule | Persist |
|------|---------|
| paid | `SUM(installment.paidAmount)` — never add fees |
| remaining | subtotal − discount − bankFees − paid |
| completed | remaining ≤ 0 |
| VAL_012 / VAL_013 | Do not 400 when paid + fees == subtotal |
| Final Settlement | Do not treat fees as write-off `d` |

### Done when

- [x] `bank_fees` column on quotations + office-outside
- [x] PATCH payment-details persists and GET echoes `bankFees`
- [x] Cash stores 0
- [x] Remaining subtracts fees; paid + fees == subtotal completes without 400

---

## §CF — Approve 400 even when Proposal amount is filled — Oct 30 2026

**Status: implemented** — HANDOFF **§87** (FE notes §71 / their §BY) · `BACKEND_APPROVE_PROPOSAL_FIX.ts`

Live `PATCH /admin/quotations/:id/status` returned `VAL_PROPOSAL` (“proposal required for loan/mix approval (INR > 0)”) while the dialog already had ₹1,60,000. Zod/Joi `pick()` stripped `proposal` / `proposalAmount` / `proposal_amount`.

Must read any of those keys as a number or numeric string. Do not reject with `typeof !== "number"`. Add the keys to the schema / `pick()` (and `.passthrough()`) so they are not stripped.

Loan / mix 400 only when none of them is INR > 0. Cash still stores subtotal. Persist and echo `quotations.proposal`. Upsert ledger proposal only.

### Done when

- [x] Filled `proposal` / `proposalAmount` / `"1,60,000"` survives validate()
- [x] Loan/mix with INR > 0 no longer 400s `VAL_PROPOSAL`
- [x] Cash approve still stores subtotal

---

## §CG — Dealer Payments: all approved files (incl. settled) — Nov 24 2026

**Status: implemented** — HANDOFF **§88** (FE notes §74 / their §CB) · `BACKEND_DEALER_PAYMENTS_ALL.ts`

`GET /api/quotations?status=approved` for a dealer JWT must:

| Rule | Behavior |
|------|----------|
| Scope | `dealerId = req.dealer.id` only |
| Pagination | Real `total` / `hasNext`; limit up to 1000 |
| Phases | Keep `paymentPhases` when `includeMedia=false` |
| Settled | Include completed / remaining 0 / `finalSettlementApplied` rows |

Do **not** add `paymentStatus` / settlement filters unless the client sends `paymentStatus=`.

### Done when

- [x] Dealer approved list scoped to agent
- [x] Pagination covers full agent set
- [x] Phases always on list rows
- [x] Settled approved files still returned

---

## §CH — Status timeline: OTP approver name (Kamlesh / Sunil / HR) — Nov 24 2026

**Status: implemented** — HANDOFF **§89** (FE notes §75 / their §CC) · `BACKEND_STATUS_TIMELINE_OTP_APPROVER.ts`

Admin Status timeline must show who verified the approve OTP. Refetch detail when opening timeline.

| Step | Backend must |
|------|----------------|
| Verify OTP | Stash `approvalOtpVerifiedBy` (+ `approvalOtpVerifiedAt`) on quotation; return `recipientKey` / `recipientLabel` / mobile; never return OTP digits |
| Approve | Write `statusHistory` with `by` / `byLabel` / `otpRecipient` / `otpMobile` (body `approvalOtpRecipient` **or** stash); clear stash |
| GET | Echo those fields (don’t strip to `{ status, at }`) |

| Piece | Behavior |
|-------|----------|
| Recipients | `kamlesh` Kamlesh Sir **9269666646** · `sunil` Sunil Sir **9251666646** · `hr` HR **9251005610** |
| Columns | `quotations.approvalOtpVerifiedBy` / `approvalOtpVerifiedAt` (bootstrap + migration) |
| Approve aliases | `approvalOtpRecipient`, `approval_otp_recipient`, `otpRecipient`, `otpVerifiedBy`, `approvedByOtp` |

Restart the API after deploy so names persist.

### Done when

- [x] Verify stashes recipient on quotation
- [x] Approve PATCH stores OTP verifier on approved history rows (body or stash)
- [x] Approve clears stash
- [x] GET list/detail preserves `by` / `byLabel` / `otpMobile`
- [x] Phones match FE handoff (9269666646 / 9251666646 / 9251005610)

---

## §CI — Dealer Payments remaining must match Accounts — Nov 24 2026

**Status: implemented** — HANDOFF **§90** (FE notes §76 / their §CD) · `BACKEND_DEALER_PAYMENTS_REMAINING.ts`

Dealer Payments must not show Remaining ₹0 while Accounts still has a balance.

| Rule | Behavior |
|------|----------|
| Formula | `remaining = max(0, subtotal − discountAmount − bankFees − SUM(phase.paidAmount))` |
| Base | Quotation **subtotal** (not `amountAfterSubsidy`) |
| Status | `pending` / `partial` / `completed` derived from that remaining |
| Zero only when | `finalSettlementApplied` or `finalSettlementAmount > 0` |
| Do not | Force ₹0 from stale `paymentStatus: completed` or after-subsidy remaining while installment gap > 0 |

Example: subtotal ₹1,86,000 − paid ₹1,30,200 → remaining ₹55,800 (`partial`).

### Done when

- [x] Dealer + admin list/detail remaining uses subtotal − discount − bankFees − paid
- [x] Stale completed does not zero a positive installment gap
- [x] Settlement still forces remaining 0 + completed

---

## §CJ — Proposal PDF uses system Chrome (consent email) — Nov 25 2026

**Status: implemented** — HANDOFF **§91** (FE notes §77 / their §CE) · `BACKEND_PROPOSAL_PDF_CHROME.ts`

`utils/emails/generateProposalPdf.ts` launches Chrome in order: `PUPPETEER_EXECUTABLE_PATH` → system paths → `channel:chrome` → bundled.

Docker Alpine runner installs `chromium` and sets `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium`.

### Done when

- [x] PDF generation prefers system / env Chrome
- [x] Docker image includes Chromium for approval/consent email PDF

---

## §CK — Dealer create/revise → is_current + restore-current — Nov 25 2026

**Status: implemented** — HANDOFF **§92** (FE notes §78 / their §CF) · `BACKEND_DEALER_CURRENT_QUOTATION.ts` · related §23

| Action | Behavior |
|--------|----------|
| Create / additional revise | New row `isCurrent=true`; siblings demoted via `markQuotationAsCurrentForCustomer` |
| Restore | `POST …/restore-current`, `POST …/set-current`, `PATCH { isCurrent: true }` |
| GET | Echo `isCurrent` / `is_current` (+ `sourceQuotationId`) for Admin Current badge |

### Done when

- [x] Create marks current + demotes siblings
- [x] Restore endpoints flip Current without deleting rows
- [x] List/detail echo `isCurrent` for Admin

---

## §CL — File login unlock OTP (`purpose: file_login_unlock`) — Dec 1 2026

**Status: implemented** — HANDOFF **§93** (FE notes **§81** / their **§CI**) · `BACKEND_FILE_LOGIN_UNLOCK_OTP.ts` · related `BACKEND_DEALER_FILE_LOGIN.ts`

Admin File login: **Already Login** (`already_login`) / **Loggined** (`login_now`) → **Not set** / **Pending for login** requires OTP. Same send/verify endpoints as Approve; **purpose value changes**. Display labels are FE-only — do **not** rename API enums.

### Must

1. `approval_otps.purpose` (`approve` default | `file_login_unlock`); unique `(quotation_id, purpose)`.
2. `POST /api/approval-otp/send` — accept `purpose` / `otpPurpose`; SMS context **file login unlock** vs **quotation approval** (same 2FA_AUTH template).
3. `POST /api/approval-otp/verify` — match OTP **and** purpose; return `recipientKey` / `recipientLabel` / `purpose` (never OTP digits).
4. Wrong purpose or wrong OTP → 400; expired → erase + 400.
5. FE then PATCHes admin file-login (`resetFileLogin: true` or `pending_for_login`). Optional: require recent unlock verify server-side before that PATCH.

### Done when

- [x] purpose column + unique `(quotation_id, purpose)`
- [x] send/verify accept `purpose` / `otpPurpose` and match on verify
- [x] SMS context **file login unlock** for unlock purpose
- [x] Admin unlock PATCH still works after FE verify (no API enum rename)

**Copy-paste:** `BACKEND_FILE_LOGIN_UNLOCK_OTP.ts` · HANDOFF **§93** · FE **§81** / **§CI**

---

## §CM — Dealer custom calling lead — Dec 3 2026

**Status: implemented** — HANDOFF **§94** (FE notes **§82** / their **§CJ**) · `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts`

Dealer Calling Data can create a walk-in / manual lead and call it immediately.

### Must

1. `POST /api/dealers/me/calling-queue/custom-leads` — body `name`, `mobile` required; optional `kNumber`, `city`, `state`, `address`, `customerNote`; **§DJ** requires `leadSource`.
2. Assign to JWT dealer; `source_type = custom` (not social).
3. Echo lead on GET calling-queue current/next (incl. `leadSource`).
4. Aliases: `/calling-leads/custom`, `/leads/custom`, `/calling-queue/leads`.

### Done when

- [x] POST creates assigned `calling_leads` + assignment for JWT dealer
- [x] `source_type = custom` (Calling data, not Social)
- [x] Appears on GET current/next for that dealer
- [x] `lead_source` persisted + echoed (§DJ)

**Copy-paste:** `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts` · HANDOFF **§94** / **§117** · FE **§82** / **§105**

---

## §CN — Calling Reports include approved quotations — Dec 4 2026

**Status: implemented** — HANDOFF **§95** (FE notes **§83** / their **§CK**) · `BACKEND_CALLING_REPORTS_APPROVED.ts`

Synthetic Connected/Approved rows on `GET /admin/calling-actions` for approved|completed quotations (`fromApprovedQuotation`, `quotationId`). Dedup by mobile+day.

---

## §CO — Quotation Ad Source (social vs normal) — Dec 4 2026

**Status: implemented** — HANDOFF **§96** (FE notes **§84** / their **§CL**) · `BACKEND_QUOTATION_AD_SOURCE.ts`

`quotations.lead_source` persisted on create; echoed as `leadSource` / `sourceType` / `leadId`. Filter `?adSource=social|normal|all`.

---

## §CP — ACDB/DCDB catalog Havells+Elmex / Elmex — Dec 4 2026

**Status: implemented** — HANDOFF **§97** (FE notes **§85** / their **§CN**) · `BACKEND_ACDB_DCDB_CATALOG.ts`

Keep catalog Havells+Elmex / Elmex; alias plain Havells in validation; Tata As per the set unchanged.

---

## §CQ — Admin load performance (lean lists) — Dec 4 2026

**Status: implemented** — HANDOFF **§98** (FE notes **§86** / their **§CQ**) · `BACKEND_ADMIN_LOAD_PERF.ts` · `utils/listQueryFlags.ts`

Honor `includeMedia=false` / `includeVisits=false` on list GETs; lean projection; always `pagination.total`/`totalPages`; `/admin/statistics` pre-aggregated.

---

## §CR — Subvendor fileCostPerKw allow 0 — Dec 4 2026

**Status: implemented** — HANDOFF **§99** (FE notes **§87** / their **§CR**) · `BACKEND_FILE_COST_ZERO.ts` · `utils/subvendorApi.ts`

Missing/invalid → 1000; explicit `0` persists and echoes as `0` (do not use `n || 1000`).

---

## §CS — Calling Submit returns a different next lead — Dec 7 2026

**Status: implemented** — HANDOFF **§100** (FE notes **§89** / their **§CT**) · `BACKEND_CALLING_SUBMIT_NEXT_LEAD.ts` · `controllers/callingLeadController.ts`

PATCH action (non-`start`) closes the lead (`completed` / `rescheduled`+`nextFollowUpAt`) before picking the next; response `{ lead: submitted, nextLead: other|null, counts }`, `nextLead.id !== leadId`. GET `next`/`current` never return closed or future-rescheduled leads and honor `?excludeLeadId=`.

---

## §CT — Metering step OTP (`metering_step`) — Dec 7 2026

**Status: implemented** (optional stage-endpoint gate not enforced) — HANDOFF **§101** (FE notes **§90** / their **§CU**) · `BACKEND_METERING_STEP_OTP.ts`

New OTP purpose `metering_step`; unknown purposes → 400. Send to `recipient: "assignee"` + `recipientUserId` with the mobile taken from the DB. `GET /approval-otp/metering-assignees`. `approval_otps.recipient_user_id` stored and returned on verify.

---

## §CU — Visitor visit-action OTP (`visit_action`) — Dec 7 2026

**Status: implemented** (optional gate not enforced) — HANDOFF **§102** (FE notes **§91** / their **§CV**) · `BACKEND_VISIT_ACTION_OTP.ts`

Per-visit OTP (`approval_otps.visit_id`, unique `(quotation_id, purpose, visit_id)`) sent to the visit's visitor's mobile from the DB; caller must be that visitor or admin.

---

## §CV — Installation submit OTP + `/approval-otp/assignees` — Dec 7 2026

**Status: implemented** (optional gate not enforced) — HANDOFF **§103** (FE notes **§92** / their **§CW**) · `BACKEND_INSTALLATION_SUBMIT_OTP.ts`

`purpose: installation_submit` to an Installation-access assignee (mobile from DB). `GET /approval-otp/assignees?access=installation|metering`; `metering-assignees` kept as an alias.

---

## §CW — Step OTP timeline (who verified) — Dec 7 2026

**Status: implemented** — HANDOFF **§104** (FE notes **§93** / their **§CX**) · `BACKEND_STEP_OTP_TIMELINE.ts`

`approval_otps.step_label`; verify writes `quotation_step_otp_verifications`; `stepOtpVerifications[]` echoed on quotation detail / lists / workflow queues; `GET /quotations/:id/step-otp-verifications`.

---

## §CX — Account PI upload echo + permissions — Dec 7 2026

**Status: implemented** — HANDOFF **§105** · `BACKEND_ACCOUNT_PI_UPLOAD.md`

POST returns the full http(s) `piUploadUrls`; lists/detail echo them; `replacePiUploads=true` sets the exact list; Accounts-access users may upload/remove.

## §CY — Site-addition expenses: stages + Accounts verification — Dec 7 2026

**Status: implemented** — HANDOFF **§106** · `BACKEND_SITE_ADDITION_EXPENSES.ts`

`POST /quotations/:id/site-addition-expenses` (dealer / visitor / installation / metering / final_confirmation; always saved pending) and `POST …/verify` (Accounts only); reads echo `siteAdditionExpenses`, `siteAdditionTotal` (approved only) and `siteAdditionPendingTotal`; stage approvals create pending rows; table + CHECK + verification columns migrated in bootstrap (legacy installation rows imported as pending).

## §CZ — Vendor leaser Debit / Credit (`entry_type`) — Dec 9 2026

**Status: implemented** — HANDOFF **§107** · `BACKEND_SUBVENDOR_LEASER.ts`

`entry_type` column (default Debit); PUT stores Debit|Credit; GET echoes `entryType`/`entry_type`; `leaser_paid` = Debit − Credit. Payment mode unchanged (Cash/Bank/UPI/Cheque/Other).

## §DA — Office Outside unique Quotation ID (`OO-XXXXXXXX`) — Dec 9 2026

**Status: implemented** — HANDOFF **§108** · `BACKEND_OFFICE_OUTSIDE.ts`

`office_outside_records.id` is STRING(64); create accepts/generates `OO-XXXXXXXX`; GET echoes OO- ids (never bare UUID); legacy UUID rows backfilled.

## §DB — Office Outside Accounts PI upload — Dec 9 2026

**Status: implemented** — HANDOFF **§109** · `BACKEND_OFFICE_OUTSIDE.ts`

`POST/PATCH /admin/office-outside/:id/pi-upload` persists PI under the OO record id; columns `pi_upload_urls` / `pi_upload_url`; S3 `office-outside-pi/{id}/…`; GET echoes `piUploadUrls`.

## §DC — Accounts Cost of site / Profit unlock OTP — Dec 10 2026

**Status: implemented** — HANDOFF **§110** · `BACKEND_ACCOUNTS_PROFIT_UNLOCK_OTP.ts`

Purpose `accounts_profit_unlock` on `/approval-otp/send` + `/verify` with sentinel `quotationId` `ACCOUNTS-SITE-PROFIT`; SMS to Kamlesh/Sunil/**Mohan Sir** (`mohan` `7737015235`, never HR `9251005610`; approve/file-login still use HR); 4-digit / 30 min; auth Accounts/admin. **Unlock all** and **single unlock** share that same OTP — which rows clear after verify is frontend-only (no per-row OTP id, no lock route). **Dec 11:** ₹0 Cost of site / Profit is shown in the browser with no OTP; amounts > ₹0 stay locked until the same verify. Accounts rows keep returning numeric Cost of site and Profit, including `0` (never omit, null, or mask `0`); no lock flag and no new route. **Dec 21 §EC:** the same OTP lock applies to a non-admin Accounts user with `showSiteProfit`.

## §DD — Accounts PI Upload tab (sent to installer / Outside only) — Dec 10 2026

**Status: implemented** — HANDOFF **§111** · `BACKEND_ACCOUNTS_PI_UPLOAD_TAB.ts`

Reuse QT/OO PI upload routes; list echoes flags + `piUploadUrls` + dealer/vendor mobile; optional lean `GET /account-management/pi-upload-queue` (A∪B).

## §DE — Admin Completion details: Row diagram + Visitor geotag openable — Dec 10 2026

**Status: implemented** — HANDOFF **§112** · `BACKEND_VISIT_COMPLETION_MEDIA_OPEN.ts`

Distinct openable https for `rowDiagramImage` / `geotagImage` / `meterImage` / `images[]` on visit GET; upload+complete keep returning them; optional `GET /media/presign-url`.

## §DF — HR Assign Leads CSV upload + dealer pool resolve — Dec 10 2026

**Status: implemented** — HANDOFF **§113** · `BACKEND_HR_ASSIGN_LEADS_CSV.ts`

Parse `dealerIds[]` / repeated `dealerIds` / JSON string; resolve `dealer_<uuid>`, bare UUID, `users.id`, and username; accept quotation-access dealers, visitors, and ops; treat `isActive` null as active; parse Contact No. / Mobile aliases; read multipart `file` or `csvFile`; keep upload at 1 active lead per dealer; Manage dealers pool replace uses the same resolve.

## §DG — Dealer Office Other expense (approval, then add to profit) — Dec 11 2026

**Status: implemented** — HANDOFF **§114** · `BACKEND_DEALER_OFFICE_OTHER_EXPENSES.ts`

`GET /dealers/me/dealer-office` (`office_inside` subvendor check for quotation Add expenses button; no dealer nav tab), `POST /quotations/:id/documents/upload` (`field=expenseProof`, once per row, browser-openable URL), `POST /quotations/:id/dealer-office-other-expenses` (own dealer + `office_inside` only; per-line `proofUrl` required on every positive line → `400 OTHER_EXPENSE_PROOF`; unchanged lines keep decision, any line change resets to `pending`), `POST /quotations/:id/dealer-office-other-expenses/verify` (Accounts/Admin), optional `GET /quotations/dealer-office-other-expenses`; quotation GET echoes `dealerOfficeOtherExpenses.lines[]` with per-line `proofUrl`/`proofName` + `dealerOfficeOtherExpenseTotal` (approved only); site-addition stages + `extraExpensesJson` store and echo per-line `proofUrl`/`proofName`.

## §DH — Earthing wire brand + size on quotations — Dec 11 2026

**Status: implemented** — HANDOFF **§115** · `BACKEND_EARTHING_WIRE.md`

Store `products.earthingWireBrand` (`earthing_wire_brand`, default `JMP`) and `products.earthingWireSize` (`earthing_wire_size`, default `As per Set`) exactly as sent on create/update; echo both camelCase and snake_case on GET; no `JMP → Polycab` rewrite in proposal PDF.

## §DI — Bank fees must save on Submit — Dec 12 2026

**Status: implemented** — HANDOFF **§116** · `BACKEND_BANK_FEES.ts` · FE **§104** · earlier §CE / §86

Persist `quotations.bank_fees` on installment Submit (`PUT|PATCH /quotations/:id/installments`) and fee-only follow-up (`PATCH …/payment-details` with `replaceInstallments: false`, plus `PATCH …/bank-fees` and `/admin/…` twins). Office Outside: `PATCH /admin/office-outside/:id/payment-details`. Admin `payment-details` must not send bank-fees bodies to bank-process. Cash → 0; `bankFees: 0` clears; omit keeps stored. GET list/detail/AM/OO echo `bankFees` / `bank_fees`. Remaining = subtotal − discount − bankFees − paid (fees not paid). Do not 400 when paid + fees covers subtotal. No localStorage.

## §DJ — Custom calling lead source — Dec 12 2026

**Status: implemented** — HANDOFF **§117** · `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts` · FE **§105** · earlier §CM / §CJ

Add `calling_leads.lead_source` (do not reuse `source_type`). `POST /api/dealers/me/calling-queue/custom-leads` (+ aliases) requires `leadSource` ∈ `social_media` | `reference` | `deepcall` | `whatsapp_ads` (missing/unknown → 400). Keep `source_type = custom`. Echo `leadSource` / `lead_source` on create and GET current/next.

## §DK — Customer Journey complete flow — Dec 12 2026

**Status: implemented** — HANDOFF **§118** · `BACKEND_CUSTOMER_JOURNEY.ts` · FE **§106** · earlier §AE / §AG · Dec 12 approved+search → **§DL**

`GET /admin/calling-actions` + `GET /dealers/me/calling-actions` honour range (daily=Today, all=paginated `pagination.total`), dates, page/limit, dealerId; every row has leadId/mobile/actionAt/sourceType. Quotations persist/echo `callingLeadId` and workflow statuses/timestamps (installation, metering, final confirmation incl. `baldevApprovedAt`). SPA matches `callingLeadId`→`leadId` else last-10 mobile; does not invent completed stages.

## §DL — Customer Journey approved only + calling history — Dec 12 2026

**Status: implemented** — HANDOFF **§119** · `BACKEND_CUSTOMER_JOURNEY.ts` · FE **§107**

Quotation GET keeps `status: "approved"` after approval. `GET …/calling-actions?search=<last10>&range=all&limit=200` returns that customer’s calls (older months; last-10 digit match; include `start` when searching). Action rows have mobile/leadId/name/action/actionAt/statusText. Persist/echo `callingLeadId`. Approving a quotation must not delete calling-action history. FE lists approved quotations only; Calling stages stay Pending until a matching action exists.

## §DM — Accounts Vendor expense, Others, and two Expenses tabs — Dec 12 2026

**Status: implemented** — HANDOFF **§120** · `BACKEND_DEALER_OFFICE_OTHER_EXPENSES.ts` · `BACKEND_SITE_ADDITION_EXPENSES.ts` · `BACKEND_SUBVENDORS.ts` · FE **§108**

Four amounts stay separate (label renames do not merge streams):

| Stream | API / storage | Accounts UI |
|--------|---------------|-------------|
| Ledger `others` / `other_charges` | `subvendor_ledger.others` (+ OO ledger) | Manage **Vendor expense** |
| Ledger `accountExpenses` / `account_expenses` | `subvendor_ledger.account_expenses` (new column) | Manage **Others** (last amount; survives refresh) |
| `dealer-office-other-expenses` | `quotation_dealer_office_other_expenses` (`office_inside` only) | Expenses → **Vendor expenses** (default tab); approve → **profit** only |
| site-addition (`visitor` / `installation` / `metering` / `final_confirmation`) | `quotation_site_addition_expenses` | Expenses → **Office expenses**; approve → **cost of site** |

Cost of site vendor = PI + file + GST + `others` + approved office site-addition + `accountExpenses`. Table cost of site = PI + `others` + approved office site-addition + `accountExpenses`. Dealer-office approve must not write `others`, `accountExpenses`, or site-addition. Each Expenses tab list returns only its own rows.

## §DN — Users access stays after reload (Quotations, PI Upload) — Dec 14 2026

**Status: implemented** — HANDOFF **§121** · `BACKEND_USER_ACCESS.ts` · `utils/userAccess.ts` · FE **§109**

- Zod / `ACCESS_KEYS` include `admin_quotations`, `pi_upload`, and every other Admin Users checkbox key.
- PUT dealers / account-managers / visitors persist the full `access` / `permissions` array (also merges `address.dashboardAccess`).
- GET list + `POST /auth/login` echo `access`, `permissions`, `address.dashboardAccess`, and `moduleFieldPermissions` (incl. `admin_quotations` / `pi_upload`).
- `admin_quotations` opens Admin Quotations (view-only filter); `pi_upload` opens PI upload + queue without full Accounts.

## §DO — PI Upload Uploaded tab + Send to uploaded — Dec 14 2026

**Status: implemented** — HANDOFF **§122** · `BACKEND_ACCOUNTS_PI_UPLOAD_TAB.ts` · FE **§110**

- Approved QT + OO lists echo openable `piUploadUrls` / `piUploadUrl` (incl. `includeMedia=true`).
- `pi_marked_uploaded` on quotations + office_outside_records (default false).
- `PATCH /quotations/:id` and `PATCH /admin/office-outside/:id` set `{ piMarkedUploaded }` without wiping PI files.
- List / get-by-id / lean queue echo `piMarkedUploaded`. Uploaded = URLs **or** flag.

## §DP — IFSC saved as typed — Dec 14 2026

**Status: implemented** — HANDOFF **§123** · `BACKEND_ADMIN_QUOTATION_STATUS.ts` · FE **§111**

- Loan / cash+loan approve + file login: bank name still required; IFSC must be non-empty only.
- Do not enforce `^[A-Z]{4}0[A-Z0-9]{6}$` (accept e.g. `BARBOBEGASX`). Persist as typed; echo on list + detail.
- `bankIfsc` / `fileBankIfsc` → VARCHAR(32). Blank IFSC still 400.

---

## §DQ — Customer Journey: calling data by phone or name — Dec 16 2026

**Status: implemented** — HANDOFF **§124** · `BACKEND_CUSTOMER_JOURNEY.ts` · FE **§112**

- `GET /admin/calling-actions` + `/hr/calling-actions`, `range=all`: `search` and `mobile` OR-ed. Phone → last-10 on history mobile, lead mobile / **altMobile**. Name → all words, any order (`om pra` → `OM PRAKASH SHARMA`). Optional `leadId`.
- Rows: `name`, `leadId`, `mobile`, `altMobile`, `action`, `actionAt`, `statusText`.
- `GET /hr/leads/search`, `/hr/calling-leads/search`, `/admin/leads/search`, `/admin/calling-leads/search`: phone **or** name (`mobile` | `search` | `q` | `name`).
- Quotation keeps echoing `callingLeadId` even when phones differ (incl. admin detail).

---

## §DY — Dealer Calling Data DeepCall tab — Dec 21 2026

**Status: implemented** — HANDOFF **§125** · FE **§120** · `utils/deepcall/callingQueueTab.ts`

| # | Deliverable |
|---|-------------|
| **A** | `GET /api/dealers/me/calling-queue/next` and `/current` return `deepcallLeads` and `deepcallCount` |
| **B** | Each row is an open DeepCall customer with `leadSource: "deepcall"` and no follow-up |
| **C** | A DeepCall follow-up stays in `scheduledLeads` with `leadSource: "deepcall"` |

**Accept:** The dealer DeepCall tab is filled from `deepcallLeads`. DeepCall follow-ups stay on the follow-up list with source DeepCall.

---

## §DZ — DeepCall call time, duration, and recording — Dec 21 2026

**Status: implemented** — HANDOFF **§126** · `utils/deepcall/callDetails.ts`

| # | Deliverable |
|---|-------------|
| **A** | Dealer DeepCall leads include `callAt`, `callDuration`, `talkDuration`, `recordings`, and `recordingUrl` |
| **B** | Admin `GET /api/deepcall/reports` includes `callAt`, `callDuration`, and recording URLs |
| **C** | Recording URL is the HTTPS DeepCall direct-stream link from the stored push report |

**Accept:** Dealer Calling Data and admin DeepCall both show call time, duration, and the recording when one was stored.

---

## §EA — Accounts Which to access + profit checkbox — Dec 21 2026

**Status: implemented** — HANDOFF **§127** · `controllers/quotationController.ts` · `utils/moduleFieldPermissions.ts`

| # | Deliverable |
|---|-------------|
| **A** | `GET /api/account-management/quotations` filters by `accounts` scope: everyone / selected_users / office_only |
| **B** | Accounts Excel export uses the same scope |
| **C** | `accounts.showSiteProfit` is stored and echoed on user save and login. Update validation keeps the flag |
| **D** | List rows echo `dealerId` and `officeLocation` |

**Accept:** Selected one does not return other dealers. Everyone returns every approved dealer. `showSiteProfit` survives reload. When the checkbox is on, profit lock follows **§EC**.

---

## §EB — Bank fees deduct from loan remaining, not cash — Dec 21 2026

**Status: implemented** — `utils/cashLoanAmounts.ts` · `controllers/adminController.ts`

| # | Deliverable |
|---|-------------|
| **A** | `loanRemaining` = max(0, loanAmount − bankFees − loan paid) |
| **B** | `cashRemaining` = max(0, cashAmount − cash paid). Bank fees are not subtracted from cash |
| **C** | Admin list and detail echo `loanRemaining` / `cashRemaining`. Total remaining stays `subtotal − discount − bankFees − paid` |

**Accept:** Bank fees lower loan remaining. Cash remaining is unchanged by the fee.

---

## §EC — Accounts profit and cost locked like admin — Dec 21 2026

**Status: implemented** — HANDOFF **§129** · `server.ts` · `utils/otp/approvalOtp.ts` · `utils/cashLoanAmounts.ts`

| # | Deliverable |
|---|-------------|
| **A** | `accounts_profit_unlock` send/verify allow admin or **Accounts** access, including a non-admin Accounts login |
| **B** | List, detail, and ledger keep numeric Cost of site and profit inputs, including `0`. No mask for a locked viewer |
| **C** | Login and user GET echo `accounts.showSiteProfit` |
| **D** | No new route. ₹0 visible, unlock scope, and idle re-lock stay in the browser |

**Accept:** A non-admin with Accounts access can verify the profit OTP. ₹0 is returned as `0`. Non-zero amounts are returned as numbers.

---

## §ED — DeepCall recording stream and missing recording lookup — Dec 21 2026

**Status: implemented** — HANDOFF **§130** · `utils/deepcall/recordingLookup.ts` · `GET /api/deepcall/recordings/stream`

| # | Deliverable |
|---|-------------|
| **A** | `GET /api/deepcall/recordings/stream?callId=&index=` returns audio bytes. Admin, HR, and calling reports may stream any recording. A dealer may stream only a recording for an assigned mobile |
| **B** | Stream `Content-Type` is `audio/mpeg`, `audio/wav`, or `audio/ogg` |
| **C** | Connected calls with no stored playable recording are looked up with Call Detail `clId` + `rType: "rcrd"` when DeepCall login is configured, and the HTTPS DeepCall URL is saved on the report |

**Accept:** The app and APK can play a stored DeepCall recording through the stream. A connected call with no DeepCall file stays without a player.

---

## §EE — Calling Data load time — Dec 22 2026

**Status: implemented** — HANDOFF **§131** · FE **§121** · `controllers/callingLeadController.ts`

| # | Deliverable |
|---|-------------|
| **A** | `GET /api/dealers/me/calling-queue/next` and `/current` reuse one dealer snapshot for 1.5 seconds |
| **B** | Queue, counts, follow-ups, and recent actions load together |
| **C** | A dealer who already has an open Social Media lead skips the pool allocation transaction on that read |
| **D** | Submit, claim, assign, and custom-lead create clear that dealer's cached snapshot |

**Accept:** A repeat queue GET within 1.5 seconds returns the current lead from the shared snapshot. After Submit, the next GET returns the following lead.

---

## File index (May–June 2026 handoff)

| Doc / code | Topics |
|------------|--------|
| `BACKEND_CHANGES_HANDOFF.md` | Sprint checklist, §1 HR counts, §3–§4 calling, **§4.5.1**, §17 installation, §18 products, §19 visits |
| `BACKEND_CHANGES_REQUIRED.md` | §X PDF, §Y priority, **§L.1** send to metering, **§M** final confirmation, §M.0 install, §N/**§6** meter serials, §Z, **§E** calling queue |
| `BACKEND_CHANGES_METER_SERIAL_OPTIONAL.md` | Meter create/edit/add-stock; `requiresSerialNumbers()` |
| `BACKEND_CUSTOMER_JOURNEY.ts` | Journey calling data by phone or name, lead search, altMobile (§DQ / FE §112) |
| `BACKEND_ADMIN_QUOTATION_STATUS.ts` | HR upload reference, `patchDealerCallingQueueAction`; IFSC as typed (§DP / FE §111) |
| `BACKEND_APPROVE_PROPOSAL_FIX.ts` | Approve 400 when proposal is filled (§CF / FE §71) |
| `BACKEND_BANK_FEES.ts` | Bank fees persist + GET echo (§DI / FE §104; earlier §CE / FE §70) |
| `BACKEND_DEALER_PAYMENTS_ALL.ts` | Dealer Payments all approved files (§CG / FE §74) |
| `BACKEND_STATUS_TIMELINE_OTP_APPROVER.ts` | Status timeline OTP approver (§CH / FE §75) |
| `BACKEND_DEALER_PAYMENTS_REMAINING.ts` | Dealer Payments remaining = Accounts (§CI / FE §76) |
| `BACKEND_PROPOSAL_PDF_CHROME.ts` | Proposal PDF system Chrome (§CJ / FE §77) |
| `BACKEND_DEALER_CURRENT_QUOTATION.ts` | Dealer is_current + restore (§CK / FE §78) |
| `BACKEND_FILE_LOGIN_UNLOCK_OTP.ts` | File login unlock OTP (§CL / FE §81 / §CI) |
| `BACKEND_DEALER_FILE_LOGIN.ts` | File login lock + unlock OTP pointer (§CL) |
| `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts` | Dealer custom calling lead + lead_source (§DJ / FE §105; earlier §CM / §CJ) |
| `BACKEND_CUSTOMER_JOURNEY.ts` | Customer Journey (§DK / §DL / FE §106–§107; earlier §AE / §AG) |
| `BACKEND_CALLING_REPORTS_APPROVED.ts` | Calling Reports approved QT rows (§CN / FE §83 / §CK) |
| `BACKEND_QUOTATION_AD_SOURCE.ts` | Quotation Ad Source (§CO / FE §84 / §CL) |
| `BACKEND_ACDB_DCDB_CATALOG.ts` | ACDB/DCDB Havells aliases (§CP / FE §85 / §CN) |
| `BACKEND_ADMIN_LOAD_PERF.ts` | Admin lean lists (§CQ / FE §86) |
| `BACKEND_LIST_FAST_PATH.ts` | includeMedia/includeVisits (§BW / FE §69) |
| `utils/listQueryFlags.ts` | Shared list media/visit strip helpers |
| `BACKEND_FILE_COST_ZERO.ts` | Subvendor fileCostPerKw allow 0 (§CR / FE §87) |
| `BACKEND_CALLING_SUBMIT_NEXT_LEAD.ts` | Calling Submit next lead (§CS / FE §89 / §CT) |
| `BACKEND_METERING_STEP_OTP.ts` | Metering step OTP (§CT / FE §90 / §CU) |
| `BACKEND_VISIT_ACTION_OTP.ts` | Visitor visit-action OTP (§CU / FE §91 / §CV) |
| `BACKEND_INSTALLATION_SUBMIT_OTP.ts` | Installation submit OTP + assignees (§CV / FE §92 / §CW) |
| `BACKEND_STEP_OTP_TIMELINE.ts` | Step OTP timeline rows (§CW / FE §93 / §CX) |
| `BACKEND_ACCOUNT_PI_UPLOAD.md` | Account PI upload echo + permissions (§CX) |
| `BACKEND_SITE_ADDITION_EXPENSES.ts` | Site-addition / Office expenses tab (§DM / FE §108; earlier §CY / FE §94) |
| `BACKEND_SUBVENDOR_LEASER.ts` | Vendor leaser Debit/Credit entry_type (§CZ / FE §95) |
| `BACKEND_OFFICE_OUTSIDE.ts` | Office Outside OO-XXXXXXXX (§DA) + Accounts PI upload (§DB / FE §97) |
| `BACKEND_ACCOUNTS_PI_UPLOAD_TAB.ts` | Accounts PI Upload tab lean queue (§DD / FE §99) |
| `BACKEND_VISIT_COMPLETION_MEDIA_OPEN.ts` | Visit completion media openability (§DE / FE §100) |
| `BACKEND_HR_ASSIGN_LEADS_CSV.ts` | HR Assign Leads CSV + dealer pool resolve (§DF / FE §101) |
| `BACKEND_DEALER_OFFICE_OTHER_EXPENSES.ts` | Dealer Office / Vendor expenses tab (§DM / FE §108; earlier §DG / FE §102) |
| `BACKEND_SUBVENDORS.ts` | Subvendor ledger + `accountExpenses` (§DM / FE §108; earlier §BD) |
| `BACKEND_USER_ACCESS.ts` | Users access keys + Quotes/PI Upload persist (§DN / FE §109; earlier §AU) |
| `BACKEND_ACCOUNTS_PI_UPLOAD_TAB.ts` | PI Upload Uploaded tab + Send to uploaded (§DO / FE §110; earlier §DD) |
| `BACKEND_EARTHING_WIRE.md` | Earthing wire brand + size on quotations (§DH / FE §103) |
| `controllers/callingLeadController.ts` | Calling queue implementation |
