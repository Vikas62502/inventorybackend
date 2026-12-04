// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Subvendor fileCostPerKw: allow explicit 0  (Dec 4 2026)
 * =============================================================================
 * HANDOFF §87 · REQUIRED §CR · related subvendors §BJ (file_cost_per_kw column)
 *
 * Problem
 *   Admin → Office Inside → Edit Dealer Office → File cost (₹ / kW) set to 0.
 *   Save / reopen still showed 1000 because roundFileCostPerKw used:
 *     roundInr(value) || DEFAULT_FILE_COST_PER_KW
 *   so 0 was treated as missing.
 *
 * Frontend (shipped)
 *   lib/admin-subvendors.ts — parseFileCostPerKw / formatFileCostPerKwInput
 *     empty/invalid → 1000; explicit 0 kept
 *   resolveLedgerFileCharges — rate 0 → file charges 0 (ignore stale ledger)
 *   components/admin-subvendor-panel.tsx — Edit Dealer Office form
 *
 * Wire into (inventorybackend — already patched in-repo)
 *   utils/subvendorApi.ts — roundFileCostPerKw, parseSubvendorRateFields, publicSubvendor
 *   POST/PATCH /api/admin/subvendors (and aliases)
 *   GET list/detail must echo fileCostPerKw: 0 when stored
 *
 * =============================================================================
 * MUST
 * =============================================================================
 *
 * 1) roundFileCostPerKw
 *    - missing / null / '' / invalid / negative → 1000 (create default only)
 *    - explicit 0 → 0
 *    - positive → Math.round(n)
 *
 * 2) PATCH body
 *    { "fileCostPerKw": 0 }  or  { "file_cost_per_kw": 0 }
 *    → persist 0 on subvendors.file_cost_per_kw
 *
 * 3) GET echo
 *    publicSubvendor must NOT coerce stored 0 back to 1000
 *    {
 *      "fileCostPerKw": 0,
 *      "file_cost_per_kw": 0
 *    }
 *
 * 4) DB
 *    file_cost_per_kw NUMERIC NOT NULL DEFAULT 1000  — DEFAULT only for new rows;
 *    updates to 0 are valid (no CHECK that forces > 0).
 *
 * =============================================================================
 * Copy-paste: roundFileCostPerKw
 * =============================================================================
 */

export const DEFAULT_FILE_COST_PER_KW = 1000

/**
 * File cost per kW in whole INR.
 * Missing / empty / invalid → 1000 (create default).
 * Explicit 0 is valid (no file charges).
 */
export function roundFileCostPerKw(value: unknown): number {
  if (value === undefined || value === null || value === "") return DEFAULT_FILE_COST_PER_KW
  const n = Math.round(Number(value))
  if (!Number.isFinite(n) || n < 0) return DEFAULT_FILE_COST_PER_KW
  return n
}

/*
 * In parseSubvendorRateFields:
 *   if (body.fileCostPerKw !== undefined || body.file_cost_per_kw !== undefined)
 *     out.fileCostPerKw = roundFileCostPerKw(body.fileCostPerKw ?? body.file_cost_per_kw)
 *
 * Checklist
 * [x] PATCH { fileCostPerKw: 0 } → DB 0, GET returns 0
 * [x] POST without fileCostPerKw → 1000
 * [x] PATCH { fileCostPerKw: 1200 } → 1200
 * [x] Restart API after deploy
 *
 * Code: utils/subvendorApi.ts → roundFileCostPerKw (no `n || 1000`)
 * FE: lib/admin-subvendors.ts · components/admin-subvendor-panel.tsx
 * Related: BACKEND_SUBVENDORS.ts · BACKEND_SUBVENDOR_LEASER.ts
 * Mirror: create-quotation-flow/BACKEND_FILE_COST_ZERO.ts
 * BE notes §99 / §CR
 */

export {}
