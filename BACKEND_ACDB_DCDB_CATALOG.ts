// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — ACDB / DCDB catalog (Polycab / L&T / HPL + Havells aliases)
 * =============================================================================
 * Date: Dec 4 2026 · HANDOFF §85 · REQUIRED §CN · BE notes §97 / §CP
 *
 * Problem
 *   FE dropdown offers Polycab / L&T / HPL / Crompton / Havells+Elmex / Elmex.
 *   Live catalog only allowed Havells+Elmex / Elmex / Crompton → VAL_PRODUCT
 *   "Invalid ACDB/DCDB option" when saving Polycab (etc.).
 *
 * Wire into
 *   utils/defaultProductCatalog.ts   — DEFAULT_ACDB_OPTIONS / DEFAULT_DCDB_OPTIONS
 *   utils/productCatalogNormalize.ts — normalizeAcdbOption / normalizeDcdbOption /
 *                                      isAllowedAcdbOption / isAllowedDcdbOption
 *   validateProductSelection (quotation create + PATCH products)
 *   GET product-catalog (mergeUniqueStrings already merges DEFAULT_* into response)
 *
 * After deploy: restart API.
 *
 * FE (shipped): lib/pricing-tables.ts · product-selection-form · quotation-api-payload
 * Mirror: inventorybackend/BACKEND_ACDB_DCDB_CATALOG.ts
 * =============================================================================
 */

/* -------------------------------------------------------------------------- */
/* 1) defaultProductCatalog.ts — expand allowlists                            */
/* -------------------------------------------------------------------------- */

export const DEFAULT_ACDB_OPTIONS = [
  "Havells+Elmex (1-Phase)",
  "Havells+Elmex (3-Phase)",
  "Polycab (1-Phase)",
  "Polycab (3-Phase)",
  "L&T (1-Phase)",
  "L&T (3-Phase)",
  "HPL (1-Phase)",
  "HPL (3-Phase)",
  "Crompton (1-Phase)",
  "Crompton (3-Phase)",
] as const

export const DEFAULT_DCDB_OPTIONS = [
  "Elmex (1-Phase)",
  "Elmex (3-Phase)",
  "Polycab (1-Phase)",
  "Polycab (3-Phase)",
  "L&T (1-Phase)",
  "L&T (3-Phase)",
  "HPL (1-Phase)",
  "HPL (3-Phase)",
  "Crompton (1-Phase)",
  "Crompton (3-Phase)",
] as const

/* -------------------------------------------------------------------------- */
/* 2) productCatalogNormalize.ts — aliases + allow check                      */
/* -------------------------------------------------------------------------- */

/** Plain Havells → catalog brands (FE sometimes still sends these). */
export function normalizeAcdbOption(raw: unknown): string {
  const value = String(raw || "").trim()
  if (!value) return value
  const lower = value.toLowerCase().replace(/\s+/g, " ")
  if (lower === "havells (1-phase)" || lower === "havells 1-phase") {
    return "Havells+Elmex (1-Phase)"
  }
  if (lower === "havells (3-phase)" || lower === "havells 3-phase") {
    return "Havells+Elmex (3-Phase)"
  }
  return value
}

export function normalizeDcdbOption(raw: unknown): string {
  const value = String(raw || "").trim()
  if (!value) return value
  const lower = value.toLowerCase().replace(/\s+/g, " ")
  if (lower === "havells (1-phase)" || lower === "havells 1-phase") {
    return "Elmex (1-Phase)"
  }
  if (lower === "havells (3-phase)" || lower === "havells 3-phase") {
    return "Elmex (3-Phase)"
  }
  return value
}

/**
 * In validateProductSelection:
 *   if (isAsPerSetLabel(products.acdb)) skip allowlist
 *   else products.acdb = normalizeAcdbOption(products.acdb)
 *        if catalog has options && !isAllowedAcdbOption(...) → 400
 * Same for dcdb.
 *
 * isAllowed* must fall back to DEFAULT_* so stale DB catalog rows still accept
 * Polycab / L&T / HPL after this deploy.
 */
export function isAllowedAcdbOption(
  raw: unknown,
  catalogOptions: string[] | undefined,
): boolean {
  const normalized = normalizeAcdbOption(raw)
  if (!normalized) return true
  if (!catalogOptions?.length) return true
  if (catalogOptions.includes(normalized) || catalogOptions.includes(String(raw || "").trim())) {
    return true
  }
  return (DEFAULT_ACDB_OPTIONS as readonly string[]).includes(normalized)
}

export function isAllowedDcdbOption(
  raw: unknown,
  catalogOptions: string[] | undefined,
): boolean {
  const normalized = normalizeDcdbOption(raw)
  if (!normalized) return true
  if (!catalogOptions?.length) return true
  if (catalogOptions.includes(normalized) || catalogOptions.includes(String(raw || "").trim())) {
    return true
  }
  return (DEFAULT_DCDB_OPTIONS as readonly string[]).includes(normalized)
}

/* -------------------------------------------------------------------------- */
/* 3) Checklist                                                               */
/* -------------------------------------------------------------------------- */

/*
[x] DEFAULT_ACDB_OPTIONS / DEFAULT_DCDB_OPTIONS include Polycab, L&T, HPL, Crompton
[x] Plain Havells (1|3-Phase) normalizes to Havells+Elmex / Elmex
[x] POST/PATCH quotation products with Polycab (1-Phase) ACDB + DCDB → 200
[x] L&T / HPL / Crompton / Havells+Elmex / Elmex → 200
[x] Tata "As per the set" still accepted (§BF)
[x] GET /quotations/product-catalog echoes expanded options (merge defaults)
[x] Restart API after deploy
*/

export {}
