// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Metering queue parity (Admin 34 = Metering-access 34)  (Nov 28 2026)
 * =============================================================================
 * Deploy: inventorybackend — restart API after pull.
 * Mirror: create-quotation-flow/BACKEND_METERING_QUEUE_PARITY.ts
 *
 * Problem
 *   Admin → Metering → Meter Pending shows N (e.g. 34).
 *   Metering-access dashboard showed fewer (e.g. 29) when FE applied Field Access
 *   office_only / selected_users or loaded the wrong list endpoint.
 *
 * Contract (API — already shipped; do not regress)
 *   GET /api/metering/quotations
 *   - Auth: authenticate + authorizeMetering
 *     (metering / meter / metering-team / mco / admin / super-admin
 *      OR access includes "metering")
 *   - Return the FULL Meter Process queue — same rows Admin sees.
 *   - Do NOT filter the list by moduleFieldPermissions.scope
 *     (everyone | selected_users | office_only). Scope may still gate WRITES.
 *   - Default limit ≥ 1000 when meteringQueue: true (getWorkflowQueue).
 *
 * Status query aliases (getMeteringQueue)
 *   processing | pending → pending_metering,metering_in_progress
 *   approved             → metering_approved
 *   meter_installation_pending | meter_install_pending → meter_installation_pending
 *   mco                  → mco
 *   (omit status)        → all of the above
 *
 * Where (meteringQueue: true)
 *   meteringStatus OR installationStatus in requested stages
 *   — no dealerId / officeLocation / selectedUserIds WHERE
 *
 * Files
 *   routes/meteringRoutes.ts          → GET /quotations → getMeteringQueue
 *   controllers/workflowController.ts → getMeteringQueue + getWorkflowQueue
 *   middleware/authQuotation.ts       → authorizeMetering
 *
 * FE
 *   api.metering.getQueue → GET /metering/quotations
 *   Meter Pending must not drop rows via filterQuotationsByWorkflowPermission
 *
 * Acceptance
 *   [ ] Restart API
 *   [ ] Admin Meter Pending count = N
 *   [ ] Metering-access: GET /api/metering/quotations?status=processing&limit=1000
 *       same pending_metering | metering_in_progress set as Admin
 *   [ ] office_only Field Access still lists all queue rows
 *   [ ] Write routes still 403 when Field Access is none / read-only
 * =============================================================================
 */

export const METERING_QUEUE_STATUS_ALIASES: Record<string, string> = {
  processing: "pending_metering,metering_in_progress",
  pending: "pending_metering,metering_in_progress",
  approved: "metering_approved",
  meter_installation_pending: "meter_installation_pending",
  meter_install_pending: "meter_installation_pending",
  mco: "mco",
}

export const METERING_QUEUE_DEFAULT_STATUSES =
  "pending_metering,metering_in_progress,metering_approved,meter_installation_pending,mco"

/** List scope: always full pipeline for authorized metering JWTs. */
export function meteringQueueListScopeAllows(_user: unknown): boolean {
  return true
}
