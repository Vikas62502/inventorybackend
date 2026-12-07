// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Installation submit OTP (`purpose: installation_submit`)  (Dec 7 2026)
 * =============================================================================
 * Frontend:
 *   - /dashboard/installer  → handleApproveInstallation  (Approved + Partial Approved submit)
 *   - Admin → Installation  → submitAdminInstallationUpload (Approved + Partial Approved)
 *   The OTP is asked AFTER validation and right BEFORE the completion upload / stage change.
 *   Cancelling the OTP dialog aborts the submit.
 *
 *   OTP goes to the ASSIGNED PERSON: the dialog lists active users who have the
 *   **Installation** access checkbox (name + mobile). Operator picks one → Send OTP → Verify.
 *   (Installer page: if the list cannot load, the logged-in installer is offered as the recipient.)
 *
 * Same design / endpoints as the metering step OTP (BACKEND_METERING_STEP_OTP.ts):
 *   POST /api/approval-otp/send
 *   POST /api/approval-otp/verify
 *   GET  /api/approval-otp/assignees?access=installation|metering    (NEW, generic)
 *        (`/approval-otp/metering-assignees` stays as an alias for access=metering)
 *
 * HANDOFF §92 · REQUIRED §CW
 * =============================================================================
 */

/*
-- No new columns beyond BACKEND_METERING_STEP_OTP.ts (recipient_user_id). Unique (quotation_id, purpose).
*/

type ApprovalOtpPurpose =
  | "approve" | "file_login_unlock" | "metering_step" | "visit_action" | "installation_submit"

/** Unknown purpose → 400. NEVER fall back to "approve". */
function normalizePurpose(raw: unknown): ApprovalOtpPurpose {
  const p = String(raw ?? "approve").trim().toLowerCase().replace(/[\s-]+/g, "_")
  if (["approve", "file_login_unlock", "metering_step", "visit_action", "installation_submit"].includes(p)) return p
  throw new HttpError(400, `Unsupported OTP purpose: ${p}`)
}
// SMS context: installation_submit → "installation submit"

/**
 * GET /api/approval-otp/assignees?access=installation|metering
 *   Active users with that access key (access[] / permissions[] / legacy role installer|metering)
 *   AND a valid 10-digit mobile. Auth: any authenticated user with that section (or admin).
 *   200: { success: true, data: { assignees: [{ id, username, firstName, lastName, mobile }] } }
 *   Union dealers / account managers / installers / visitors like Admin → Users.
 *   Unknown `access` → 400.
 *
 * POST /api/approval-otp/send  (installation_submit)
 *   { quotationId, purpose: "installation_submit", otpPurpose, recipient: "assignee", recipientUserId, recipientUsername? }
 *   - Resolve the mobile from the users table — NEVER from the client.
 *   - 400/404 if the user is missing, inactive, lacks Installation access, or has no valid mobile.
 *   - Row key (quotation_id, purpose); 4 digits; 30 min; replace on resend; SMS "installation submit".
 *
 * POST /api/approval-otp/verify
 *   { quotationId, otp, purpose: "installation_submit" } → purpose MUST match; erase on success.
 *   Recommended: stamp quotation installationOtpVerifiedByUserId / installationOtpVerifiedAt.
 *
 * Optional hardening: POST /installer/quotations/:id/completion-documents (and the admin
 * operational-status → installer_approved / installer_partial_approved transitions) require a
 * recent (≤ 30 min, single-use) verified installation_submit OTP → else 403
 * "Verify installation submit OTP first".
 */

/*
Checklist
[x] normalizePurpose accepts installation_submit (unknown → 400)
[x] GET /approval-otp/assignees?access=… (+ metering-assignees alias)
[x] send: recipient "assignee" + recipientUserId; mobile from DB; user must have Installation access
[x] verify requires matching purpose; OTP never echoed; SMS "installation submit"
[ ] (optional, NOT implemented in inventorybackend yet) completion upload / approve transitions require a recent verified OTP
*/
