// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Calling Reports: include approved / completed quotations  (Dec 4 2026)
 * =============================================================================
 * Frontend (Admin → Calling Reports):
 *   FE merges approved + completed quotations into the report (Connected /
 *   Interested style rows) so converted customers still appear when calling-
 *   action history was truncated or never logged.
 *   Helper: lib/calling-report-approved.ts
 *   Load path: GET /admin/quotations?status=approved|completed (paged) →
 *   approvedQuotationsToCallingActions → merge with GET /admin/calling-actions.
 *
 * Why BE should help:
 *   FE workaround is heavy (extra quotation list pages) and can miss rows
 *   when the admin role cannot list quotations. Prefer server-side completeness.
 *
 * Preferred options (pick one):
 *
 * A) GET /api/admin/calling-actions  (and HR alias)
 *    Query: same date / dealer / source / connection / search filters as today.
 *    Also return synthetic rows for approved|completed quotations in range:
 *      {
 *        id: "approved-qt-{quotationId}",
 *        leadId: callingLeadId || quotationId,
 *        dealerId, dealerName,
 *        customerName, customerMobile,
 *        action: "connected",          // or "interested"
 *        callRemark: "Approved quotation",
 *        statusCategory: "Connected",
 *        statusText: "Approved",
 *        actionAt: statusApprovedAt || approvedAt || updatedAt,
 *        quotationId,
 *        fromApprovedQuotation: true
 *      }
 *    Deduplicate by customerMobile + quotationId against real calling_actions.
 *
 * B) Persist a calling_action on approve/complete (status transition):
 *    action = connected | interested, link quotationId + leadId.
 *    Then existing GET calling-actions already covers reports — no synthetic merge.
 *
 * Filters (already partially shipped — HANDOFF §65 / §BS):
 *   source=social|calling|all
 *   connection=connected|not_connected|all
 *   search= name|mobile|remark
 *   startDate / endDate / dealerId
 *
 * Checklist
 * [x] Approved QT in date range appears on Calling Reports without FE merge
 * [x] fromApprovedQuotation echoed (optional) so FE can badge the row
 * [x] calling_reports permission can read these rows (not admin-only)
 * [x] Dedup: same mobile+day does not double-count action + approved QT
 *
 * FE: app/dashboard/admin/page.tsx · lib/calling-report-approved.ts
 * Related: BACKEND_CALLING_REPORTS_COUNTS.ts · HANDOFF §64–§65
 * HANDOFF §83 · REQUIRED §CK
 * =============================================================================
 */

export {}
