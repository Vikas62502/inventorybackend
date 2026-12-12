// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Dealer Office “Other expense”  (Dec 11 2026)
 * =============================================================================
 * HANDOFF §102 · REQUIRED §DG
 * Dec 12 2026 (HANDOFF §120 / REQUIRED §DM / FE §108):
 *   Accounts → Expenses → tab "Vendor expenses" is THIS record
 *   (dealer-office-other-expenses). It is not the Manage field labeled
 *   Vendor expense (ledger others) and not Manage Others (accountExpenses).
 *   Accounts → Expenses → tab "Office expenses" is site-addition only.
 *
 * §DG — implemented (Dec 11 2026): GET /dealers/me/dealer-office (controls
 * quotation Add expenses button; no dealer nav tab); POST /quotations/:id/documents/upload
 * accepts field=expenseProof (once per row, image/PDF, browser-openable presigned URL, all
 * submitting roles); POST /quotations/:id/dealer-office-other-expenses (office_inside dealer
 * only; every line with amount > 0 requires its own http(s) proofUrl → 400 OTHER_EXPENSE_PROOF;
 * unchanged lines keep decision, any description/amount/proofUrl change resets to pending);
 * POST /quotations/:id/dealer-office-other-expenses/verify (Accounts/Admin); optional
 * GET /quotations/dealer-office-other-expenses; quotation GET echoes dealerOfficeOtherExpenses
 * with per-line proofUrl/proof_url/proofName + dealerOfficeOtherExpenseTotal (approved only);
 * site-addition stages + installation completion extraExpensesJson store and echo per-line
 * proofUrl/proof_url/proofName (HANDOFF §114).
 *
 * Product rule
 *   A Dealer Office person (subvendors.kind = office_inside for that dealer_id)
 *   submits via Quotations Add expenses. Accounts → Expenses → Vendor expenses
 *   approves or rejects it. Only an approved total is ADDED to that file’s profit.
 *   It is not a site-addition expense. It does not write cost of site, PI,
 *   others, accountExpenses, file charges, GST, or leaser.
 *   Normal dealers and Vendor Outside (office_outside) never see this and
 *   never get the amount added to profit.
 *
 * Frontend (shipped) — these calls are live
 *   GET  /dealers/me/dealer-office
 *   POST /quotations/:id/dealer-office-other-expenses
 *   POST /quotations/:id/dealer-office-other-expenses/verify
 *   lib/dealer-office-other-expenses.ts
 *   Accounts → Expenses → Vendor expenses (default tab)
 * =============================================================================
 */

export const OTHER_EXPENSE_VERIFICATION = ["pending", "approved", "rejected"] as const

export function normalizeOtherExpenseLines(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const row of raw) {
    if (!row || typeof row !== "object") continue
    const amount = Math.round(Number(row.amount) || 0)
    if (!(amount > 0)) continue
    const proofUrl = String(row.proofUrl || row.proof_url || "").trim()
    const proofName = String(row.proofName || row.proof_name || "").trim()
    out.push({
      description: String(row.description || "").trim(),
      amount,
      ...(proofUrl ? { proofUrl, proof_url: proofUrl } : {}),
      ...(proofName ? { proofName, proof_name: proofName } : {}),
    })
  }
  return out
}

export function otherExpenseTotal(lines) {
  return normalizeOtherExpenseLines(lines).reduce((sum, line) => sum + line.amount, 0)
}

/** Approved profit add. Pending / rejected / missing → 0. */
export function approvedOtherExpenseProfit(record) {
  if (!record || record.verification !== "approved") return 0
  const total = Math.round(Number(record.total) || 0)
  return total > 0 ? total : 0
}

export function linesUnchanged(prevLines, nextLines) {
  const a = normalizeOtherExpenseLines(prevLines)
  const b = normalizeOtherExpenseLines(nextLines)
  if (a.length !== b.length) return false
  return a.every(
    (line, index) =>
      line.description === b[index].description &&
      line.amount === b[index].amount &&
      (line.proofUrl || "") === (b[index].proofUrl || ""),
  )
}
