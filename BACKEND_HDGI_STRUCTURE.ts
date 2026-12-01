// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — HDGI Structure + remove MS / Aluminum (§CH) — Dec 2026
 * =============================================================================
 * Deploy: inventorybackend — REDEPLOY if live still 400s HDGI or returns MS/Aluminum.
 * Mirror: create-quotation-flow/BACKEND_HDGI_STRUCTURE.ts
 * Handoff index: create-quotation-flow/BACKEND_CHANGES_HANDOFF.md §80 / §CH
 *
 * Frontend (shipped)
 *   Structure Type dropdown: GI Structure | HDGI Structure | Mono Rail
 *   MS Structure + Aluminum Structure hidden even if catalog still returns them
 *   HDGI PDF: Tata HDGI + Leg-72*72 (no kW on dimension); capacity size pricing-only
 *   FE keeps HDGI through browse/save (must not rewrite to GI)
 *
 * Live risk without this deploy
 *   PATCH/POST structureType "HDGI Structure" → 400 Invalid structure type
 *   Catalog allowlist only GI / Mono / legacy MS / Aluminum
 *
 * Contract
 *   Accept & persist HDGI Structure — never rewrite to GI Structure
 *   Catalog types: GI + HDGI + Mono rail; drop MS / Aluminum on GET
 *   Price HDGI like GI (clone GI sizes; selling-price fallback to GI product)
 *   GET create/PATCH echo structureType + structure_type verbatim
 *
 * Canonical: "HDGI Structure"
 * Aliases → normalize: hdgi | HDGI | hot dip | hot-dip structure
 *
 * -----------------------------------------------------------------------------
 * Already shipped in this repo (do not regress)
 * -----------------------------------------------------------------------------
 *   utils/structureType.ts
 *     HDGI_STRUCTURE, isHdgiStructure, isAllowedExtraStructureType,
 *     isRemovedStructureType, normalizeStructureType, withMonoRealPricingRows
 *   utils/defaultProductCatalog.ts
 *     DEFAULT_STRUCTURE_TYPES = ['GI Structure', 'HDGI Structure', 'Mono rail']
 *   utils/productCatalogNormalize.ts
 *     merge defaults + filter(!isRemovedStructureType)
 *   controllers/quotationController.ts
 *     validateProductSelection — isAllowedExtraStructureType (HDGI/Mono)
 *     create/PATCH — normalizeStructureType(…)
 *     applySellingPricesForAgent — HDGI/Mono → GI_STRUCTURE fallback
 *   utils/quotationTataDcrValidation.ts — same allowlist
 *   config/swagger.ts + routes examples — types list includes HDGI
 *
 * -----------------------------------------------------------------------------
 * 1) Allowlist helpers — utils/structureType.ts
 * -----------------------------------------------------------------------------
 */

export const HDGI_STRUCTURE = "HDGI Structure"
export const GI_STRUCTURE = "GI Structure"
export const MONO_REAL_STRUCTURE = "Mono rail"
export const REMOVED_STRUCTURE_TYPES = ["Aluminum Structure", "MS Structure"] as const

const key = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "")

export function isHdgiStructure(value) {
  const k = key(value)
  return k === "hdgistructure" || k === "hdgi" || k === "hotdipstructure" || k === "hotdip"
}

export function isMonoRealStructure(value) {
  const k = key(value)
  return k === "monoreal" || k === "monorail"
}

export function isAllowedExtraStructureType(value) {
  return isMonoRealStructure(value) || isHdgiStructure(value)
}

export function isRemovedStructureType(value) {
  const k = key(value)
  return (
    k === "msstructure" ||
    k === "ms" ||
    k === "aluminumstructure" ||
    k === "aluminiumstructure" ||
    k === "aluminum" ||
    k === "aluminium"
  )
}

/** Never map HDGI → GI. Only canonicalize aliases. */
export function normalizeStructureType(value) {
  if (isMonoRealStructure(value)) return MONO_REAL_STRUCTURE
  if (isHdgiStructure(value)) return HDGI_STRUCTURE
  return value
}

/**
 * validateProductSelection + quotationTataDcrValidation:
 *
 *   if (
 *     products.structureType &&
 *     !isAllowedExtraStructureType(products.structureType) &&
 *     catalog.structures?.types?.length &&
 *     !catalog.structures.types.includes(products.structureType)
 *   ) {
 *     errors.push(`Invalid structure type: ${products.structureType}`)
 *   }
 *
 * Create / PATCH persist:
 *   structureType: normalizeStructureType(products.structureType ?? products.structure_type)
 *
 * GET echo structureType + structure_type as stored ("HDGI Structure").
 */

/**
 * -----------------------------------------------------------------------------
 * 2) Product catalog defaults + GET normalize
 * -----------------------------------------------------------------------------
 *
 * DEFAULT_STRUCTURE_TYPES = ['GI Structure', 'HDGI Structure', 'Mono rail']
 *   — remove 'Aluminum Structure', 'MS Structure'
 *
 * normalizeProductCatalog structures.types:
 *   mergeUniqueStrings(..., DEFAULT_STRUCTURE_TYPES)
 *     .filter((type) => !isRemovedStructureType(type))
 *
 * PUT may still accept legacy types for old rows; GET must not offer them.
 */

export const DEFAULT_STRUCTURE_TYPES = ["GI Structure", "HDGI Structure", "Mono rail"]

/**
 * -----------------------------------------------------------------------------
 * 3) Pricing — HDGI like GI; drop Aluminum / MS rows
 * -----------------------------------------------------------------------------
 *
 * withMonoRealPricingRows(structures[]):
 *   1. Filter out isRemovedStructureType(row.type)
 *   2. Normalize Mono / HDGI labels
 *   3. For every GI size missing HDGI (and Mono) row, clone GI row with that type
 *
 * Agent selling price:
 *   if structurePrice == null && (isMonoRealStructure(type) || isHdgiStructure(type))
 *     → resolveSellingPriceByName(GI_STRUCTURE)
 */

export const HDGI_STRUCTURE_PRICE_SEED = [
  { type: "HDGI Structure", size: "1kW", price: 8000 },
  { type: "HDGI Structure", size: "3kW", price: 24000 },
  { type: "HDGI Structure", size: "5kW", price: 40000 },
  { type: "HDGI Structure", size: "10kW", price: 80000 },
]

/**
 * -----------------------------------------------------------------------------
 * 4) Acceptance
 * -----------------------------------------------------------------------------
 * [ ] Redeploy inventorybackend
 * [ ] GET product-catalog → types includes HDGI Structure; no MS / Aluminum
 * [ ] PATCH …/products { structureType: "HDGI Structure", structureSize: "5kW" } → 200
 * [ ] GET quotation → products.structureType === "HDGI Structure" (not GI)
 * [ ] structureType "GI Structure" still round-trips as GI
 * [ ] Proposal PDF mounting: Tata HDGI… / Leg-72*72 without "kW" on dimension
 * =============================================================================
 */
