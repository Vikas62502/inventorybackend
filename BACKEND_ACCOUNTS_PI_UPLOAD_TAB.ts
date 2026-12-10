// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Accounts “PI Upload” tab  (Dec 10 2026)
 * =============================================================================
 * §DD — implemented (Dec 10 2026): reuse QT/OO PI upload routes; list echoes
 * installationReadyForInstaller / sentToOutsideAt + piUploadUrls + dealer/vendor
 * mobile; lean GET /account-management/pi-upload-queue (+ /admin alias) (HANDOFF §111).
 * Frontend (Account Management → top tab **PI Upload**):
 *   Lists only files that are:
 *     A) Dealer quotations already **Sent to installer**
 *        (installationReadyForInstaller / installation_ready_for_installer / release map), OR
 *     B) Office Outside records with **Sent to Outside**
 *        (sentToOutsideAt / sent_to_outside_at set).
 *   Each row shows: customer name + mobile, dealer/vendor name + mobile, PI upload.
 *   No ledger / profit / installments on this tab.
 *
 * Upload routes (already specified — reuse):
 *   Dealer QT  → POST /quotations/:id/pi-upload          (BACKEND_ACCOUNT_PI_UPLOAD.md)
 *   Office OO  → POST /admin/office-outside/:id/pi-upload (§DB / BACKEND_OFFICE_OUTSIDE.ts)
 *
 * APPLY (minimum — no new upload route required if A–D already work):
 *
 *   1. GET account-management / approved quotation lists MUST echo:
 *        - customer name + mobile
 *        - dealer name + mobile (or dealerId resolvable on FE)
 *        - installationReadyForInstaller / installation_ready_for_installer (true when
 *          Accounts has sent the file to installer)
 *        - piUploadUrls[] + piUploadUrl (presigned/public https)
 *
 *   2. GET /admin/office-outside?status=sent (and outside list used by Accounts) MUST echo:
 *        - customerName, mobile, outsideVendorName / vendor mobile
 *        - sentToOutsideAt / sent_to_outside_at when sent to Vendor Outside
 *        - piUploadUrls[] + piUploadUrl (§DB)
 *
 *   3. Optional dedicated lean list (nice-to-have, not required if 1+2 are solid):
 *        GET /account-management/pi-upload-queue
 *        or GET /admin/pi-upload-queue
 *      Query: search? (name/mobile/dealer)
 *      Returns only A∪B rows, shape:
 *        {
 *          id, source: "quotation" | "office_outside",
 *          customerName, customerMobile,
 *          dealerName, dealerMobile,
 *          sentToInstaller?: boolean,
 *          sentToOutside?: boolean,
 *          piUploadUrls, piUploadUrl
 *        }[]
 *
 *   4. Auth: account-management | admin | superadmin
 *
 * FE today filters client-side from existing Accounts payment lists + OO sent records.
 * Backend priority = reliable flags + PI URL echo so the tab is correct after refresh.
 *
 * REQUIRED §DD · HANDOFF §99
 * Related: BACKEND_ACCOUNT_PI_UPLOAD.md · BACKEND_OFFICE_OUTSIDE.ts §DB
 * =============================================================================
 */

export const ACCOUNTS_PI_UPLOAD_TAB = {
  optionalListPath: "/account-management/pi-upload-queue",
  quotationPiUpload: "/quotations/:id/pi-upload",
  officeOutsidePiUpload: "/admin/office-outside/:id/pi-upload",
}
