// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Accounts / Admin “PI Upload” tab  (Dec 10 2026 + §DO Dec 14)
 * =============================================================================
 * §DD — implemented (Dec 10 2026): reuse QT/OO PI upload routes; list echoes
 * installationReadyForInstaller / sentToOutsideAt + piUploadUrls + dealer/vendor
 * mobile; lean GET /account-management/pi-upload-queue (+ /admin alias) (HANDOFF §111).
 *
 * Dec 14 2026 — HANDOFF §122 / REQUIRED §DO / FE §110:
 *   Tabs: Not uploaded | Uploaded.
 *   Uploaded iff piUploadUrls.length > 0 OR piMarkedUploaded === true.
 *   Column pi_marked_uploaded on quotations + office_outside_records (default false).
 *   PATCH /quotations/:id                 { piMarkedUploaded: true|false }
 *   PATCH /admin/office-outside/:id       { piMarkedUploaded: true|false }
 *   Do not clear piUploadUrls when the flag changes.
 *   Echo piMarkedUploaded / pi_marked_uploaded on list GETs + get-by-id + queue.
 *   Approved QT list with includeMedia=true (or status=approved) echoes openable
 *   piUploadUrls / piUploadUrl so Uploaded survives refresh.
 *
 * REQUIRED §DD · HANDOFF §99 · §DO / HANDOFF §122
 * Related: BACKEND_ACCOUNT_PI_UPLOAD.md · BACKEND_OFFICE_OUTSIDE.ts §DB
 * =============================================================================
 */

export const ACCOUNTS_PI_UPLOAD_TAB = {
  optionalListPath: "/account-management/pi-upload-queue",
  optionalAdminQueue: "/admin/pi-upload-queue",
  quotationPiUpload: "/quotations/:id/pi-upload",
  officeOutsidePiUpload: "/admin/office-outside/:id/pi-upload",
  markUploadedPatch: "/quotations/:id",
  markUploadedOoPatch: "/admin/office-outside/:id",
}

export const PI_MARKED_UPLOADED_FIELD = "piMarkedUploaded"
export const PI_MARKED_UPLOADED_SNAKE = "pi_marked_uploaded"
