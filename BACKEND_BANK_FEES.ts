// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Account Management Bank fees (loan / cash+loan)  (Oct 27 / Dec 12 2026)
 * =============================================================================
 *
 * APPLY THIS. Persist `quotations.bank_fees` on PATCH payment-details AND on
 * PUT/PATCH installments, then echo it on every GET.
 *
 * Dec 12 2026 live bug (HANDOFF §116 / REQUIRED §DI / FE §104):
 *   Manage → enter Bank fees → Submit → refresh shows the previous amount.
 *   Root causes fixed:
 *     1. Admin PATCH …/payment-details routed fee-only bodies to bank-process (200, no write).
 *     2. Missing PATCH …/bank-fees aliases.
 *     3. Fee-only status path used stale quotation.paidAmount → VAL_013 → FE fell through.
 *
 * Routes:
 *   PATCH /quotations/:id/payment-details
 *   PUT|PATCH /quotations/:id/installments
 *   PATCH /quotations/:id/bank-fees
 *   PATCH /admin/quotations/:id/payment-details   (accounts body → payment-details, not bank-process)
 *   PATCH /admin/quotations/:id/bank-fees
 *   PATCH /admin/office-outside/:id/payment-details
 *
 * Fees-only body (replaceInstallments: false — do not wipe installments):
 * {
 *   "bankFees": 2215,
 *   "bank_fees": 2215,
 *   "replaceInstallments": false,
 *   "remaining": 0,
 *   "remainingAmount": 0,
 *   "paymentStatus": "completed"
 * }
 *
 *   ALTER TABLE quotations ADD COLUMN IF NOT EXISTS bank_fees NUMERIC(14,2) DEFAULT 0;
 *   ALTER TABLE office_outside_records ADD COLUMN IF NOT EXISTS bank_fees NUMERIC(14,2) NOT NULL DEFAULT 0;
 *
 *   paid      = SUM(installment.paidAmount)     // never add fees
 *   remaining = subtotal − discount − bankFees − paid
 *   completed when remaining ≤ 0 && (paid > 0 || bankFees > 0 || discount > 0)
 *
 * Cash paymentType / fileType forces bankFees = 0.
 * Explicit bankFees: 0 clears. Omitted field keeps the stored value.
 * Do not 400 VAL_012 / VAL_013 when paid + fees == subtotal.
 * Do not treat fees as Final Settlement d.
 * Do not use localStorage — database is source of truth.
 *
 * Echo bankFees / bank_fees on GET list/detail (incl. includeMedia=false), AM list, OO list.
 *
 * Handoff: FE §104 / §DI · REQUIRED §DI · HANDOFF §116 · earlier §CE / §86
 */

export function pickBankFeesRaw(body) {
  if (!body || typeof body !== 'object') return undefined
  return body.bankFees ?? body.bank_fees ?? body.bankFee ?? body.bank_fee
}

export function bodyMentionsBankFees(body) {
  if (!body || typeof body !== 'object') return false
  return (
    body.bankFees !== undefined ||
    body.bank_fees !== undefined ||
    body.bankFee !== undefined ||
    body.bank_fee !== undefined
  )
}

export function parseBankFeesAmount(raw) {
  if (raw === undefined || raw === null || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[₹,\s]/g, ''))
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n)
}

export function resolvePersistedBankFees({ paymentType, requested, existing }) {
  const t = String(paymentType || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_+-]+/g, '')
  if (t === 'cash') return 0
  if (requested != null) return requested
  return Math.max(0, Math.round(Number(existing) || 0))
}

/**
 * CHANGELOG Dec 12 2026 — Bank fees must save on Submit  ← APPLY THIS (§DI)
 *   Persist on installments PUT/PATCH + payment-details + /bank-fees aliases.
 *   Admin payment-details routes accounts bodies (bankFees) to payment handler.
 *   Fee-only remaining uses SUM(phase.paidAmount). Echo on every GET.
 */
