// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — File login lock (Send / Pending / Already / Login now)  (Nov 27 2026)
 * Updated Dec 1 2026 — Admin unlock from Already Login / Loggined requires OTP (purpose scoped)
 * =============================================================================
 * Deploy: inventorybackend — restart API after pull.
 * Mirror: create-quotation-flow/BACKEND_DEALER_FILE_LOGIN.ts
 *
 * Rules
 *   Not set / pending_for_login → dealer can edit
 *   already_login / login_now   → dealer gets 403 AUTH_004
 *   FE labels: already_login → Already Login; login_now → Loggined (display only)
 *   Not set / Pending for login labels unchanged
 *   Admin unlocks by Not set (resetFileLogin: true) or Pending for login
 *   Admin UI: leaving Already Login / Loggined → Not set / Pending requires OTP first
 *     (POST /approval-otp/send|verify with purpose: "file_login_unlock")
 *     See BACKEND_FILE_LOGIN_UNLOCK_OTP.ts · HANDOFF §81 · REQUIRED §CI
 *   Dealer may only write fileLoginStatus = pending_for_login
 *   Admin always can edit
 *
 * API
 *   PATCH /api/quotations/:id/file-login        (dealer own / admin)
 *   PATCH /api/admin/quotations/:id/file-login  (admin)
 *
 * Bodies
 *   Send:   { fileLoginStatus:"pending_for_login", filePaymentType:"cash"|"loan"|"mix", … }
 *   Unlock: { resetFileLogin: true }   // admin Not set — also clears payment/bank
 *   Admin Pending unlock:
 *           { fileLoginStatus:"pending_for_login", filePaymentType:"…", … }
 *   Admin lock:
 *           { fileLoginStatus:"already_login"|"login_now", filePaymentType:"…", … }
 *
 * Column (leftover; lock is status-based — always written false):
 *   quotations.fileLoginDealerEditAccess BOOLEAN DEFAULT FALSE
 *   Boot: config/sequelizeBootstrap.ts → ensureFileLoginDealerEditAccessColumn
 *
 * Echo: fileLoginStatus, filePaymentType, fileBank*, fileLoginAt (+ grant flag false)
 *
 * Files
 *   controllers/adminController.ts — updateQuotationFileLogin
 *   routes/quotationRoutes.ts
 *   routes/adminRoutes.ts
 *   models/Quotation.ts
 *   config/sequelizeBootstrap.ts
 *   utils/quotationApiJson.ts
 *   validations/adminValidations.ts
 *
 * FE: lib/api.ts → quotations.updateFileLogin / admin.updateFileLogin
 *   Lock UI on already_login | login_now; unlock via admin Not set / Pending
 *   (+ unlock OTP modal before those transitions)
 *
 * curl — unlock (Not set):
 *   curl -s -X PATCH "http://localhost:3050/api/admin/quotations/QT-XXX/file-login" \
 *     -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
 *     -d '{"resetFileLogin":true}'
 *
 * Acceptance
 * [ ] Restart API
 * [ ] Dealer send pending → 200
 * [ ] Locked status → dealer 403
 * [ ] Admin reset → dealer can send again
 * [ ] approval-otp send/verify with purpose=file_login_unlock works
 * =============================================================================
 */
