// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Accounts Expenses / cost of site addition  (Dec 5 2026)
 * =============================================================================
 * HANDOFF §88 · REQUIRED §CS · installer multipart §6.4.C.3 · siteCost §30
 * Dec 12 2026 (HANDOFF §120 / REQUIRED §DM / FE §108):
 *   These rows are Accounts → Expenses → tab "Office expenses".
 *   They are not the Vendor expenses tab and not ledger accountExpenses
 *   (Manage label "Others").
 *
 * Product rule
 *   Extra expenses entered at Visitor / Installation / Metering / Final confirmation
 *   become Accounts → Expenses → Office expenses **only after that
 *   stage is approved**. Amount adds on top of PI + others + accountExpenses
 *   (do NOT fold into ledger `others` / `accountExpenses` / overwrite `siteCost`,
 *   and do NOT mix with dealer-office-other-expenses).
 *
 * Frontend (shipped)
 *   lib/site-addition-expenses.ts — durable map until GET echoes
 *   Installer / Admin installation upload → FormData extraExpensesJson
 *   Metering Details + Final confirmation UI → same shape, stage-scoped
 *   Accounts → Expenses → Office expenses + Manage cost of site
 *   Cost of site display = PI + others + siteAdditionTotal + accountExpenses
 *
 * =============================================================================
 * MUST
 * =============================================================================
 *
 * 1) Installation upload (already partially specified in §6.4.C.3)
 *    POST /api/installer/quotations/:id/documents
 *    POST /api/admin/.../installer-documents (admin caller)
 *    Multipart fields:
 *      extraExpensesJson  = '[{"description":"Transport","amount":1200},...]'
 *      extraExpensesTotal  = '1200'   // recompute server-side; optional reject mismatch
 *
 *    Persist when status is installer_partial_approved OR installer_approved
 *    (FE sends expenses on both Partial Approved and Complete).
 *
 * 2) Storage (pick one)
 *    A) Child table (preferred):
 *         quotation_site_addition_expenses (
 *           id, quotation_id, stage, description, amount,
 *           approved_at, source_status, created_at
 *         )
 *       stage ∈ 'installation' | 'metering' | 'final_confirmation'
 *    B) JSON columns on quotations:
 *         extra_expenses_json / extra_expenses_total          — installation
 *         metering_extra_expenses_json / _total               — metering
 *         final_confirmation_extra_expenses_json / _total    — final
 *
 * 3) GET echo (approved list + quotation detail — Accounts hydrate)
 *    {
 *      "extraExpenses": [{ "description": "Transport", "amount": 1200 }],
 *      "extra_expenses": [...],
 *      "extraExpensesTotal": 1200,
 *      "extra_expenses_total": 1200,
 *      "siteAdditionExpenses": {
 *        "installation": {
 *          "lines": [{ "description": "Transport", "amount": 1200 }],
 *          "total": 1200,
 *          "approvedAt": "2026-12-05T06:30:00.000Z"
 *        },
 *        "metering": { "lines": [], "total": 0 },
 *        "final_confirmation": { "lines": [], "total": 0 }
 *      },
 *      "siteAdditionTotal": 1200,
 *      "site_addition_total": 1200
 *    }
 *    FE parseApprovedExpensesFromQuotation also reads flat extraExpenses /
 *    extra_expenses_json. Prefer siteAdditionExpenses when present.
 *
 * 4) Metering / Final confirmation write paths
 *    Accept JSON body or multipart text fields:
 *      meteringExtraExpensesJson / metering_extra_expenses_json
 *      finalConfirmationExtraExpensesJson / final_confirmation_extra_expenses_json
 *    Persist only when the stage transition is an approve / complete
 *    (e.g. metering_approved / move to Discom, baldev_approved / final approved).
 *    Saving draft-only without approve MUST NOT appear in Accounts.
 *
 * 5) Accounts / payment-details
 *    Do NOT auto-write site addition into:
 *      others, siteCost, costOfSite, ledger.others
 *    FE adds site addition client-side on top of PI + others.
 *    Optional later: expose siteAdditionTotal on GET payment-details for reports.
 *
 * 6) Multer / body allow-list
 *    Keep extraExpensesJson + extraExpensesTotal on installation completion
 *    (see BACKEND_INSTALLATION_COMPLETION_MULTER.ts).
 *    Add metering / final field names to the relevant parsers.
 *
 * =============================================================================
 * Copy-paste helpers
 * =============================================================================
 */

export const SITE_ADDITION_STAGES = [
  "installation",
  "metering",
  "final_confirmation",
] as const

export type SiteAdditionStage = (typeof SITE_ADDITION_STAGES)[number]

export type SiteAdditionLine = { description: string; amount: number }

export function parseExtraExpensesJson(raw: unknown): SiteAdditionLine[] {
  let parsed = raw
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    if (!trimmed) return []
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []
  const out = []
  for (const row of parsed) {
    if (!row || typeof row !== "object") continue
    const description = String(row.description || "").trim() || "Expense"
    const amount = Math.round(Number(row.amount) || 0)
    if (!(amount > 0)) continue
    out.push({ description, amount })
  }
  return out
}

export function sumExtraExpenses(lines: SiteAdditionLine[]): number {
  return lines.reduce((s, row) => s + Math.max(0, Math.round(Number(row.amount) || 0)), 0)
}

/**
 * Call from installation documents handler after successful upload when
 * installationStatus is installer_approved or installer_partial_approved.
 *
 *   const lines = parseExtraExpensesJson(req.body.extraExpensesJson)
 *   await upsertSiteAdditionExpenses(quotationId, 'installation', lines, {
 *     sourceStatus: req.body.installationStatus,
 *   })
 *
 * Call from metering / final approve handlers with their JSON fields.
 */

/*
 * SQL sketch (Postgres)
 *
 * CREATE TABLE IF NOT EXISTS quotation_site_addition_expenses (
 *   id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 *   quotation_id UUID NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
 *   stage TEXT NOT NULL CHECK (stage IN ('installation','metering','final_confirmation')),
 *   description TEXT NOT NULL,
 *   amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
 *   approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 *   source_status TEXT NULL,
 *   created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
 * );
 * CREATE INDEX ON quotation_site_addition_expenses (quotation_id, stage);
 *
 * Replace strategy per stage on approve:
 *   DELETE WHERE quotation_id = $1 AND stage = $2;
 *   INSERT lines...
 * Empty lines on approve → delete stage rows (clear).
 *
 * Checklist
 * [x] Persist extraExpensesJson on installer / admin completion upload
 * [x] Echo extraExpenses + extraExpensesTotal on GET detail + approved-for-accounts list
 * [x] Echo siteAdditionExpenses / siteAdditionTotal (all stages)
 * [x] Metering approve accepts meteringExtraExpensesJson
 * [x] Final approve accepts finalConfirmationExtraExpensesJson
 * [x] Do not overwrite ledger others / siteCost with these amounts
 * [x] Restart API after deploy
 *
 * FE: lib/site-addition-expenses.ts · account-management Expenses tab
 *     installer/admin installation upload · metering modal · final confirmation
 * HANDOFF §88 · REQUIRED §CS · §6.4.C.3 · §30
 */

/**
 * =============================================================================
 * UPDATE Dec 7 2026 (2) — Dealer / Visitor / Final-confirmation expenses + ACCOUNTS VERIFICATION
 * =============================================================================
 * Product rule (replaces "counts after the stage is approved"):
 *   Expenses can be added by DEALER, VISITOR, INSTALLATION, METERING and FINAL CONFIRMATION.
 *   Every submission goes to Accounts → Expenses as PENDING. Accounts verifies (Approve / Reject).
 *   ONLY Accounts-approved amounts add to Cost of site AND Cost of site vendor.
 *
 * Stages: 'dealer' | 'visitor' | 'installation' | 'metering' | 'final_confirmation'
 * Verification: 'pending' (default) | 'approved' | 'rejected'
 *
 * 1) Submit (dealer / visitor / final confirmation / metering — any logged-in role that owns the step)
 *    POST /api/quotations/:id/site-addition-expenses
 *    { stage, lines:[{description, amount}], total, submittedByLabel, submittedByRole }
 *    - Replace that stage's lines for the quotation; set verification='pending'
 *      (if lines unchanged and already approved/rejected keep the decision; if changed → pending).
 *    - Resolve submitter from the auth token (do not trust submittedBy* from the client).
 *    - Dealer: only for own quotations; visitor: only for quotations of assigned visits.
 *    - Installation upload (extraExpensesJson) / metering / final approve payloads keep working but
 *      now ALSO create the stage row as PENDING (never auto-approved).
 *
 * 2) Verify (Accounts / account-management / hr / Accounts-access / admin)
 *    POST /api/quotations/:id/site-addition-expenses/verify
 *    { stage, decision:'approved'|'rejected', remarks? }
 *    - Store verification, verified_at, verified_by_user_id/label, verify_remarks.
 *    - 404 if the stage has no pending/rejected row; 403 for roles without Accounts write.
 *
 * 3) Echo on quotation detail + approved-for-accounts list (+ dealer/visitor reads so they see status):
 *    siteAdditionExpenses: {
 *      dealer:  { lines:[…], total, approvedAt(=submittedAt), verification, submittedByLabel,
 *                 submittedByRole, verifiedAt, verifiedByLabel, verifyRemarks },
 *      visitor: {…}, installation: {…}, metering: {…}, final_confirmation: {…}
 *    }
 *    siteAdditionTotal       = SUM of APPROVED stages only   (+ site_addition_total)
 *    siteAdditionPendingTotal = SUM of pending stages        (+ site_addition_pending_total)
 *    Legacy flat extraExpenses / extraExpensesTotal: keep echoing, but treat as installation stage
 *    with its stored verification (default pending).
 *
 * 4) Table sketch
 *    ALTER TABLE quotation_site_addition_expenses
 *      DROP CONSTRAINT IF EXISTS quotation_site_addition_expenses_stage_check,
 *      ADD CONSTRAINT quotation_site_addition_expenses_stage_check
 *        CHECK (stage IN ('dealer','visitor','installation','metering','final_confirmation')),
 *      ADD COLUMN IF NOT EXISTS verification TEXT NOT NULL DEFAULT 'pending'
 *        CHECK (verification IN ('pending','approved','rejected')),
 *      ADD COLUMN IF NOT EXISTS submitted_by_user_id TEXT NULL,
 *      ADD COLUMN IF NOT EXISTS submitted_by_label TEXT NULL,
 *      ADD COLUMN IF NOT EXISTS submitted_by_role TEXT NULL,
 *      ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ NULL,
 *      ADD COLUMN IF NOT EXISTS verified_by_user_id TEXT NULL,
 *      ADD COLUMN IF NOT EXISTS verified_by_label TEXT NULL,
 *      ADD COLUMN IF NOT EXISTS verify_remarks TEXT NULL;
 *    Existing rows: set verification='approved' (they already counted before this rule) — or 'pending'
 *    if Accounts should re-verify them.
 *
 * 5) Cost formulas (FE already does this; reports should match)
 *    Cost of site         = PI + others + siteAdditionTotal(approved)
 *    Cost of site vendor  = PI + file + GST + others + siteAdditionTotal(approved)
 *    Profit / Profit vendor = subtotal − the matching cost
 *
 * Checklist
 * [x] POST /quotations/:id/site-addition-expenses (dealer, visitor, final, metering)
 * [x] POST /quotations/:id/site-addition-expenses/verify (Accounts only)
 * [x] Echo siteAdditionExpenses{stage→verification…}, siteAdditionTotal(approved), siteAdditionPendingTotal
 * [x] Installation/metering/final stage approve → rows created as PENDING
 * [x] stage CHECK + verification columns migrated
 * FE: lib/site-addition-expenses.ts · components/site-addition-expense-submit-dialog.tsx ·
 *     dealer quotations page · visitor dashboard · final-confirmation panel · Accounts → Expenses tab
 */
