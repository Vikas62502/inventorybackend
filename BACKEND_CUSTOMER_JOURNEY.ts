// @ts-nocheck
/**
 * =============================================================================
 * BACKEND REFERENCE — Customer Journey (Calling Data → Final Confirmation)
 * =============================================================================
 *
 * Dec 16 2026 (HANDOFF §124 / REQUIRED §DQ / FE §112):
 *   Calling row stored under the customer's NAME or another phone must still be found.
 *   GET /admin|hr/calling-actions?range=all honours `search` and `mobile` (OR-ed):
 *     phone → last-10 on history mobile + lead mobile/altMobile; name → every word, any order.
 *     Optional `leadId`. Rows add `altMobile`.
 *   GET /hr/leads/search, /hr/calling-leads/search, /admin/leads/search, /admin/calling-leads/search
 *     take mobile | search | q | name (phone or name). Admin QT detail echoes callingLeadId.
 *   Code: controllers/callingLeadController.ts → buildCallingActionSearchClauses, buildCallingLeadSearchWhere
 *
 * Dec 12 2026 (HANDOFF §119 / REQUIRED §DL / FE §107):
 *   Customer Journey lists only quotations with status "approved".
 *   Calling Data and Calling Action stay Pending unless a calling-action
 *   row matches that customer. The SPA does not invent a call from approval.
 *
 *   1. Quotation GET keeps status "approved" after approval.
 *   2. GET calling-actions?search=<last10>&range=all&limit=200 returns only
 *      that lead's actions (older months included). Do not ignore search.
 *      Do not 400. Last-10 digit match on history.customerMobile + lead.mobile.
 *   3. Each row: mobile, leadId, name, action, ISO actionAt, statusText.
 *   4. Quotation stores calling_lead_id and echoes callingLeadId === leadId.
 *   5. Approval must not hide or delete those calling-actions.
 *
 * Dec 12 2026 (HANDOFF §118 / REQUIRED §DK / FE §106):
 *   Full path + filters (date, dealer, source, connection, calling action,
 *   journey step). Honour range=daily|weekly|monthly|last_month|all|custom.
 *   range=daily is Today. range=all is paginated history (pagination.total).
 *
 * Frontend:
 *   - Admin: `/dashboard/admin` → tab **Customer Journey**
 *   - Dealer: `/dashboard/customer-journey`
 *   - SPA filters quotations to status=approved; merges calling-actions by
 *     callingLeadId↔leadId else last-10 mobile.
 *
 * Endpoints:
 *   GET /api/admin/calling-actions?search=9829756256&range=all&limit=200
 *   GET /api/dealers/me/calling-actions?search=…&range=all&limit=200
 *   GET /api/quotations + GET /api/admin/quotations (echo status + callingLeadId)
 *
 * Code:
 *   controllers/callingLeadController.ts → buildCallingActionsFilter (search)
 *   utils/customerJourneyApi.ts → baldevApprovedAt / finalConfirmationStatus
 *   utils/quotationAdditionalCreate.ts → callingLeadId persist + echo
 *
 * Checklist
 * [x] status stays approved | pending | rejected (Journey uses approved only on FE)
 * [x] search=<last10>&range=all returns that customer's calls (incl. older months)
 * [x] Action rows: mobile, leadId, name, action, ISO actionAt, statusText
 * [x] calling_lead_id persisted + echoed as callingLeadId
 * [x] Approve quotation does not delete calling_action_history rows
 *
 * HANDOFF §33 / §35 / §118 / §119 · REQUIRED §AE / §AG / §DK / §DL · FE §106 / §107
 * =============================================================================
 */

export {}
