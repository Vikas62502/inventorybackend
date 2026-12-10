// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Admin Completion details: Row diagram + Visitor geotag open  (Dec 10 2026)
 * =============================================================================
 * §DE — implemented (Dec 10 2026): distinct rowDiagram/meter/geotag/images[] as
 * openable https (TTL ≥ 1h); never images[0] fallback; upload+complete echo URLs;
 * GET /media/presign-url (+ /files/presigned-url) (HANDOFF §112).
 * REQUIRED §DE · HANDOFF §100
 * Frontend (shipped): Admin Visitor Reports → Details → **Completion details**
 *   `components/admin-visit-details-dialog.tsx` · `lib/visit-details.ts`
 * Related: BACKEND_VISIT_METER_GEOTAG.ts · visit complete / upload routes
 *
 * Bug (FE observed)
 *   Meter + site images open; **Row diagram** shows broken img; **Visitor geotag
 *   (person image)** missing or not openable. Usually private S3 object URLs /
 *   raw keys echoed without presign/CDN, or geotag omitted from GET visits.
 *
 * FE now:
 *   - Maps geotagImage (+ aliases) and rowDiagramImage from visit GET
 *   - Resolves via toPublicOpenHref + GET media/presign (+ quotation view-url)
 *   - Shows Open link; tries auth blob download as last resort
 *
 * Backend priority = echo **browser-openable** HTTPS URLs on visit list/detail.
 * =============================================================================
 */

export const VISIT_COMPLETION_MEDIA = {
  fields: ["images", "rowDiagramImage", "meterImage", "geotagImage"] as const,
  uploadPath: "/visits/:id/upload",
  completePath: "/visits/:id/complete",
  listByQuotation: "/quotations/:quotationId/visits", // + admin aliases FE already uses
}

/* -------------------------------------------------------------------------- */
/* Must ship                                                                  */
/* -------------------------------------------------------------------------- */

/*
| # | Deliverable | If missing |
|---|-------------|------------|
| A | Persist distinct columns: rowDiagramImage, meterImage, geotagImage, images[] | Fields blank after refresh |
| B | Never fall back geotag/meter/rowDiagram ← images[0] | Wrong photo / missing visitor person |
| C | GET visits (by quotation / admin) echo all four as **https** openable URLs | Broken img / Preview unavailable |
| D | Prefer public CDN or SigV4 presigned GET (TTL ≥ 1h) — not raw private S3 | AccessDenied in browser |
| E | POST /visits/:id/upload field=rowDiagramImage\|geotagImage\|meterImage\|images returns { url } openable | Upload succeeds but Admin cannot open |
| F | PATCH complete accepts geotagImage / existingGeotagImage + rowDiagram / existingRowDiagramImage | Geotag lost on complete |
| G | Optional: GET /media/presign-url?url=… (or quotation documents/view-url) for private keys | FE resolvePublicOpenMediaUrl fails |
| H | Auth: admin \| superadmin \| visitor (own) \| account-management as already scoped | 403 on Admin Details |
*/

/* -------------------------------------------------------------------------- */
/* 1) Schema (already expected from BACKEND_VISIT_METER_GEOTAG)                 */
/* -------------------------------------------------------------------------- */

/*
ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS "meterImage" VARCHAR(1000) NULL,
  ADD COLUMN IF NOT EXISTS "geotagImage" VARCHAR(1000) NULL,
  ADD COLUMN IF NOT EXISTS "rowDiagramImage" VARCHAR(1000) NULL;
-- images[] already JSON/JSONB or parallel table — keep as array of https URLs
*/

/* -------------------------------------------------------------------------- */
/* 2) Serialize visit for Admin Completion details                            */
/* -------------------------------------------------------------------------- */

/**
 * Every visit object returned to Admin MUST include (camelCase + snake OK):
 *
 *   {
 *     id, quotationId, status, notes, …
 *     length, width, backLegFeet, midLegFeet, frontLegFeet, unit,
 *     images: ["https://…"],                 // site photos only
 *     rowDiagramImage: "https://…",          // or null
 *     meterImage: "https://…",               // or null — NOT images[0]
 *     geotagImage: "https://…",              // visitor person / geotag — NOT images[0]
 *   }
 *
 * URL rules:
 *   - Always absolute https (or https CDN)
 *   - If bucket is private → SigV4 query params on every GET response
 *     (or rewrite to CloudFront / NEXT_PUBLIC_MEDIA_BASE_URL public base)
 *   - Do NOT return bare keys like "visits/{id}/row-diagram.jpg" without a base
 *   - Do NOT return s3://… without converting
 */

function toOpenableHttps(stored /* string | null */, { signS3 } = {}) {
  if (!stored) return null
  const raw = String(stored).trim()
  if (!raw) return null
  if (/^https?:\/\//i.test(raw)) {
    // If already presigned, keep query. If private object URL, re-sign.
    if (/[?&]X-Amz-Signature=/i.test(raw)) return raw
    if (/\.amazonaws\.com\//i.test(raw) && typeof signS3 === "function") {
      return signS3(raw, { expiresIn: 3600 })
    }
    return raw
  }
  if (raw.startsWith("s3://") && typeof signS3 === "function") {
    return signS3(raw, { expiresIn: 3600 })
  }
  // object key → public base or signed
  const base = process.env.MEDIA_PUBLIC_BASE_URL || process.env.S3_PUBLIC_BASE_URL || ""
  if (base) return `${String(base).replace(/\/+$/, "")}/${raw.replace(/^\/+/, "")}`
  if (typeof signS3 === "function") return signS3(raw, { expiresIn: 3600 })
  return raw
}

function serializeVisitCompletionMedia(row, { signS3 } = {}) {
  const images = Array.isArray(row.images || row.siteImages)
    ? (row.images || row.siteImages).map((u) => toOpenableHttps(u, { signS3 })).filter(Boolean)
    : []
  const rowDiagramImage = toOpenableHttps(
    row.rowDiagramImage || row.row_diagram_image || row.rowDiagram || row.row_diagram,
    { signS3 },
  )
  const meterImage = toOpenableHttps(row.meterImage || row.meter_image, { signS3 })
  const geotagImage = toOpenableHttps(
    row.geotagImage ||
      row.geotag_image ||
      row.visitorGeotagImage ||
      row.visitor_geotag_image ||
      row.visitorPersonImage ||
      row.visitor_person_image,
    { signS3 },
  )
  return {
    images,
    rowDiagramImage,
    row_diagram_image: rowDiagramImage,
    meterImage,
    meter_image: meterImage,
    geotagImage,
    geotag_image: geotagImage,
  }
}

/* -------------------------------------------------------------------------- */
/* 3) Upload + complete (reuse existing routes)                               */
/* -------------------------------------------------------------------------- */

/**
 * POST /visits/:id/upload
 * multipart: field = "rowDiagramImage" | "geotagImage" | "meterImage" | "images"
 *            file  = binary
 * Persist immediately on visits row / images array.
 * Response:
 *   { success: true, data: { url: "https://…openable…", field, visitId } }
 *
 * PATCH /visits/:id/complete
 * Accept JSON or multipart:
 *   geotagImage | existingGeotagImage
 *   rowDiagramImage | existingRowDiagramImage
 *   meterImage | existingMeterImage
 *   images[] | existingImagesJson
 * Echo same openable URLs on the completed visit payload.
 */

/* -------------------------------------------------------------------------- */
/* 4) Optional presign helper FE already calls                                */
/* -------------------------------------------------------------------------- */

/**
 * FE resolvePublicOpenMediaUrl tries (in order):
 *   GET /quotations/:quotationId/documents/view-url?url=
 *   GET /quotations/:quotationId/documents/presign-url?url=
 *   GET /admin/quotations/:quotationId/documents/view-url?url=
 *   GET /media/presign-url?url=
 *   GET /files/presigned-url?url=
 *
 * Response shape FE accepts:
 *   { success: true, data: { publicUrl | signedUrl | viewUrl | url: "https://…" } }
 *
 * Implement at least ONE. Prefer /media/presign-url so visit media works even
 * when the object is not under quotation-documents/.
 */

/* -------------------------------------------------------------------------- */
/* Acceptance                                                                 */
/* -------------------------------------------------------------------------- */

/*
1. Visitor uploads Row diagram + Geotag (person) + Meter + Site images → complete.
2. Admin → Visitor Reports → Details → Completion details:
   - Row diagram preview loads (or Open link works)
   - Visitor geotag (person image) is visible and opens
   - Meter + site images still work and stay distinct
3. Hard refresh — all four still open (presign regenerated on GET or CDN public).
4. Geotag / row diagram never equal site images[0] unless that was the only upload.
*/
