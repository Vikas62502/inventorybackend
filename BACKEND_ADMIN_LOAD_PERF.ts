// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Admin / list load performance  (Dec 4 2026)
 * =============================================================================
 * HANDOFF §86 · REQUIRED §CQ · related §69 / §BW
 * Mirror: inventorybackend/BACKEND_ADMIN_LOAD_PERF.ts
 *
 * =============================================================================
 * FRONTEND OPTIMIZE — code reference (already shipped)
 * =============================================================================
 *
 * 1) Overview light bootstrap (no full QT fan-out on first paint)
 *    File: app/dashboard/admin/page.tsx
 *    - useEffect → loadData(requestId, { mode: "light" })
 *    - mode === "light": GET /admin/statistics + dealers only; return early
 *    - pricing tables: void pricingPromise (does not block Overview)
 *    - Heavy load deferred until operational tab:
 *      quotations | installation | metering | payments | banking | subvendor |
 *      customers | customer-journey | dealers | hr | catalog
 *      → loadData(..., { mode: "full" })
 *
 * 2) Progressive quotation pages (paint page 1 first)
 *    File: lib/fetch-paginated-quotation-list.ts
 *      fetchAllPaginatedQuotationListPages(fetchPage, {
 *        pageSize: 250,
 *        onFirstPage, onPage, shouldCancel
 *      })
 *    File: app/dashboard/admin/page.tsx (full bootstrap)
 *      pageSize: 250
 *      onFirstPage / onPage → paintQuotationPreview(...) via startTransition
 *
 * 3) List GETs always skip media/visits
 *    File: lib/api.ts
 *      defaultListQueryFlags → includeMedia: false, includeVisits: false
 *      Applied on admin/dealer/installer quotation list helpers
 *
 * 4) Code-split heavy admin panels (smaller initial JS)
 *    File: app/dashboard/admin/page.tsx
 *      next/dynamic + ssr:false for:
 *        AdminSubvendorPanel, HrWorkspace, AdminProductManagement,
 *        AdminPricingTablesManagement, AdminCatalogComponentPricing,
 *        AdminProjectEstimatedCost, AdminProductNeededPanel,
 *        AdminBankingPanel, OfficeOutsideAdminPanel,
 *        CustomerJourneyPanel, FullCustomerJourneyPanel
 *
 * 5) Related FE (reports — avoid full QT merge when BE ready)
 *    File: lib/calling-report-approved.ts
 *    File: BACKEND_CALLING_REPORTS_APPROVED.ts (§83 / §CK)
 *
 * =============================================================================
 * BACKEND MUST
 * =============================================================================
 *
 * -----------------------------------------------------------------------------
 * 1) Honor includeMedia / includeVisits  (REQUIRED §BW — copy: BACKEND_LIST_FAST_PATH.ts)
 * -----------------------------------------------------------------------------
 * Endpoints:
 *   GET /admin/quotations
 *   GET /quotations
 *   GET /account-management/quotations
 *   GET /installer/quotations
 *   GET /installer/queue
 *
 * Query:
 *   includeMedia=false → omit documents, photos, completion image blobs
 *   includeVisits=false → omit visit / visitHistory arrays
 * Treat "false" | "0" | "no" as false. Missing on LIST = false (FE default).
 *
 * Still return identity + workflow:
 *   id, status, paymentType, proposal, subtotal, finalAmount,
 *   customer { firstName, lastName, mobile, email, address },
 *   dealer { id, firstName, lastName, username },
 *   products summary, fileLogin*, installationStatus / installation_status,
 *   installationReadyForInstaller, meteringStatus, meteringStage, mcoStatus
 *
 * Do NOT strip on GET /quotations/:id or /admin/quotations/:id (detail stays full).
 *
 * -----------------------------------------------------------------------------
 * 2) Lean list projection
 * -----------------------------------------------------------------------------
 * Even with includeMedia=false, avoid fat nested JSON:
 *   - no KYC / government-id blobs on dealer
 *   - no full BOQ / media on products
 *   - no completion photo URL maps
 * Target: < 150–200 KB JSON per page of 250 rows; page1 < ~300ms.
 *
 * -----------------------------------------------------------------------------
 * 3) Pagination metadata (required for progressive FE)
 * -----------------------------------------------------------------------------
 * Always echo:
 *   {
 *     "success": true,
 *     "quotations": [ ... ],
 *     "pagination": {
 *       "page": 1,
 *       "limit": 250,
 *       "total": 1842,
 *       "totalPages": 8,
 *       "hasNext": true
 *     }
 *   }
 * Missing totalPages forces FE to walk pages blindly (slower).
 *
 * -----------------------------------------------------------------------------
 * 4) Admin statistics (Overview)
 * -----------------------------------------------------------------------------
 * GET /admin/statistics — pre-aggregated counts/revenue only.
 * Do not join/scan full quotation JSONB for Overview.
 * Target < 200ms.
 *
 * -----------------------------------------------------------------------------
 * 5) Optional follow-ups
 * -----------------------------------------------------------------------------
 * - Calling Reports: synthetic approved-QT rows on GET /admin/calling-actions
 *   → BACKEND_CALLING_REPORTS_APPROVED.ts (§83 / §CK)
 * - Quotation Ad Source field on list rows → BACKEND_QUOTATION_AD_SOURCE.ts (§84)
 *
 * =============================================================================
 * CHECKLIST
 * =============================================================================
 * [x] includeMedia=false omits photo/document payloads on list GETs
 * [x] includeVisits=false omits visit arrays
 * [x] pagination.total + totalPages always present on list responses
 * [~] GET /admin/quotations?page=1&limit=250 — leaner (skip OTP/PI/meter S3 when
 *     includeMedia=false; keep expenses); dealers directory uses one GROUP BY stats query
 * [x] GET /admin/statistics does not scan all quotation blobs
 * [x] Detail GET by id still returns full media when opened
 * [x] Restart API after deploy
 * Dec 14 2026: default AM list limit 250; batch customPanels; S3 map concurrency 12
 * Code: utils/listQueryFlags.ts · adminController / quotationController / workflowController / s3Service
 *
 * Related copy-paste:
 *   BACKEND_LIST_FAST_PATH.ts     (§69 / §BW)
 *   BACKEND_ADMIN_LOAD_PERF.ts    (§86 / §CQ)  ← this file
 *   BACKEND_CALLING_REPORTS_APPROVED.ts (§83 / §CK)
 * =============================================================================
 */

const FALSEY = new Set(["false", "0", "no", "off"])

/** Parse includeMedia / includeVisits query flags. LIST default = false. */
export function queryFlagEnabled(raw, defaultValue = false) {
  if (raw === undefined || raw === null || raw === "") return defaultValue
  if (typeof raw === "boolean") return raw
  const s = String(raw).trim().toLowerCase()
  if (FALSEY.has(s)) return false
  if (s === "true" || s === "1" || s === "yes" || s === "on") return true
  return defaultValue
}

/** Keys to strip from list rows when includeMedia=false. */
export const LIST_MEDIA_OMIT_KEYS = [
  "documents",
  "document",
  "installationCompletion",
  "installerCompletion",
  "siteCompletionImages",
  "homeFrontPhoto",
  "homeWithPersonPhoto",
  "inverterWithCustomerPhoto",
  "plantWithCustomerPhoto",
  "inverterSerialNumberPhoto",
  "panelSerialNumberPhoto",
  "geoTagPlantPhoto",
  "otherImages",
  "installationImageUrls",
]

export const LIST_VISIT_OMIT_KEYS = ["visits", "visitHistory", "visitorVisits"]

/**
 * Example strip helper — call after building each list row:
 *
 *   if (!queryFlagEnabled(req.query.includeMedia, false)) {
 *     for (const k of LIST_MEDIA_OMIT_KEYS) delete row[k]
 *   }
 *   if (!queryFlagEnabled(req.query.includeVisits, false)) {
 *     for (const k of LIST_VISIT_OMIT_KEYS) delete row[k]
 *   }
 */

export {}
