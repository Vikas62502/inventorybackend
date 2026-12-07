// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Metering step OTP sent to the assigned person (`purpose: metering_step`)  (Dec 7 2026)
 * =============================================================================
 * Frontend (Admin → Metering and /dashboard/metering):
 *   Every FORWARD metering step asks for a 4-digit OTP before it proceeds:
 *     Meter Pending            → Meter in Discom        (incl. "Save & To Discom")
 *     Meter in Discom          → WCC Pending
 *     WCC Pending              → Meter Installation Pending (WCC save)
 *     Meter Installation Pending → Final Step
 *     Final Step               → Confirmation
 *   Backward moves (To Pending / To Discom from Final Step) do NOT use OTP.
 *
 *   The OTP is NOT sent to Kamlesh / Sunil / HR. The dialog lists active users who
 *   have the **Metering** access checkbox (name + mobile). The person assigned on the
 *   file is preselected when the name matches. Operator picks one → Send OTP → Verify.
 *
 * Same endpoints as Approve OTP — new purpose value + new recipient mode:
 *   POST /api/approval-otp/send
 *   POST /api/approval-otp/verify
 *   GET  /api/approval-otp/metering-assignees      (NEW — recipient list)
 *
 * Related: BACKEND_APPROVAL_OTP.ts · BACKEND_FILE_LOGIN_UNLOCK_OTP.ts
 * HANDOFF §90 · REQUIRED §CU
 * =============================================================================
 */

/* -------------------------------------------------------------------------- */
/* 1) Schema                                                                  */
/* -------------------------------------------------------------------------- */

/*
-- approval_otps already has (quotation_id, purpose) unique from file_login_unlock work.
-- Add who the OTP was sent to (audit + status timeline). Nullable for old rows.

ALTER TABLE approval_otps
  ADD COLUMN IF NOT EXISTS recipient_user_id VARCHAR(64) NULL;

-- Example row:
-- quotation_id | otp  | recipient_key | recipient_user_id | mobile_number | purpose        | expires_at
-- QT-…         | 4821 | assignee      | 1d3f…             | 98xxxxxxxx    | metering_step  | now+30m

-- Optional audit on quotations (set on successful verify):
-- ALTER TABLE quotations
--   ADD COLUMN IF NOT EXISTS metering_otp_verified_by_user_id VARCHAR(64) NULL,
--   ADD COLUMN IF NOT EXISTS metering_otp_verified_at TIMESTAMP NULL;
*/

/* -------------------------------------------------------------------------- */
/* 2) Purpose + SMS context                                                   */
/* -------------------------------------------------------------------------- */

type ApprovalOtpPurpose = "approve" | "file_login_unlock" | "metering_step"

/** Unknown purpose → 400. NEVER fall back to "approve" (an approve OTP must not unlock metering). */
function normalizePurpose(raw: unknown): ApprovalOtpPurpose {
  const p = String(raw ?? "approve").trim().toLowerCase().replace(/[\s-]+/g, "_")
  if (p === "approve") return "approve"
  if (p === "file_login_unlock" || p === "unlock_file_login") return "file_login_unlock"
  if (p === "metering_step" || p === "metering") return "metering_step"
  throw new HttpError(400, `Unsupported OTP purpose: ${p}`)
}

function smsContextForPurpose(purpose: ApprovalOtpPurpose): string {
  if (purpose === "file_login_unlock") return "file login unlock"
  if (purpose === "metering_step") return "metering step"
  return "quotation approval"
}

/* -------------------------------------------------------------------------- */
/* 3) GET /api/approval-otp/metering-assignees   (NEW)                        */
/* -------------------------------------------------------------------------- */

/**
 * Auth: any authenticated admin / user with Metering access.
 *
 * Returns active users who have the Metering access key AND a valid 10-digit mobile.
 * Access = users.access[] / permissions[] includes "metering" OR legacy role "metering".
 * (Primary admin account has no Metering checkbox → not listed unless explicitly granted.)
 *
 * 200:
 *   {
 *     success: true,
 *     data: {
 *       assignees: [
 *         { id: "1d3f…", username: "govind", firstName: "Govind", lastName: "Swami", mobile: "98xxxxxxxx" }
 *       ]
 *     }
 *   }
 *
 * FE reads res.assignees ?? res.users ?? res.data.assignees ?? res.data (array).
 *
 * Sketch:
 *   const rows = await User.findAll({ where: { isActive: true } })
 *   const assignees = rows
 *     .filter((u) => hasMeteringAccess(u) && /^\d{10}$/.test(normalizeMobile(u.mobile)))
 *     .map((u) => ({ id: u.id, username: u.username, firstName: u.firstName,
 *                    lastName: u.lastName, mobile: normalizeMobile(u.mobile) }))
 *
 * NOTE: dealers / account managers / visitors live in different tables on some deployments —
 * union them (same union as Admin → Users list) so every person with the checkbox appears.
 */

function hasMeteringAccess(user: any): boolean {
  const access = [...(user.access || []), ...(user.permissions || [])]
    .map((k) => String(k).trim().toLowerCase())
  if (access.includes("metering")) return true
  return String(user.role || "").trim().toLowerCase() === "metering"
}

function normalizeMobile(raw: unknown): string {
  const d = String(raw ?? "").replace(/\D/g, "")
  return d.length > 10 ? d.slice(-10) : d
}

/* -------------------------------------------------------------------------- */
/* 4) POST /api/approval-otp/send                                             */
/* -------------------------------------------------------------------------- */

/**
 * Body (metering_step):
 *   quotationId        string  required
 *   purpose            "metering_step"   (otpPurpose = same)
 *   recipient          "assignee"
 *   recipientUserId    string  required for assignee  (alias recipient_user_id)
 *   recipientUsername  string  optional (display / fallback lookup only)
 *
 * Behavior:
 *   1. Quotation exists (404)
 *   2. purpose = normalizePurpose(body.purpose ?? body.otpPurpose)
 *   3. If purpose === "metering_step":
 *        - recipient MUST be "assignee" → else 400
 *        - user = findUserById(recipientUserId) (fallback: by username)
 *        - 400/404 if missing, inactive, or !hasMeteringAccess(user)
 *        - mobile = normalizeMobile(user.mobile) FROM THE DATABASE — 400 if invalid
 *        - SECURITY: IGNORE any mobile in the request body. Never let the client
 *          choose the number, or anyone could send the OTP to their own phone.
 *      Else (approve / file_login_unlock): unchanged — kamlesh | sunil | hr
 *   4. Delete existing row for (quotationId, purpose); purge expired rows
 *   5. Insert: otp (random 4 digits), recipient_key "assignee", recipient_user_id,
 *      mobile_number, purpose, expires_at = now + 30m
 *   6. SMS: sendSms(mobile, smsContextForPurpose(purpose), otp, "2FA_AUTH")
 *
 * 200:
 *   {
 *     success: true,
 *     message: "OTP sent to Govind Swami",
 *     data: {
 *       quotationId, purpose: "metering_step", recipient: "assignee",
 *       recipientUserId, recipientLabel: "Govind Swami", mobileNumber, expiresAt
 *       // do NOT include otp
 *     }
 *   }
 *
 * curl:
 *   curl -s -X POST http://localhost:3050/api/approval-otp/send \
 *     -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" \
 *     -d '{"quotationId":"QT-AHY7X5","purpose":"metering_step","otpPurpose":"metering_step","recipient":"assignee","recipientUserId":"<user-id>"}'
 */

/* -------------------------------------------------------------------------- */
/* 5) POST /api/approval-otp/verify                                           */
/* -------------------------------------------------------------------------- */

/**
 * Body: { quotationId, otp (4 digits), purpose: "metering_step", otpPurpose }
 * (FE does not send the recipient on verify.)
 *
 * Behavior (same as existing verify):
 *   1. purpose = normalizePurpose(...)
 *   2. Purge expired; load row by (quotationId, purpose) — missing → 400
 *   3. expired → delete → 400; mismatch → 400 (keep row); match → delete row → 200
 *   4. 200 data: { quotationId, verified: true, purpose: "metering_step",
 *                  recipientKey: "assignee", recipientUserId, recipientLabel, mobileNumber }
 *   5. Audit (recommended): stamp on quotation
 *        meteringOtpVerifiedByUserId = row.recipient_user_id
 *        meteringOtpVerifiedAt       = NOW()
 *      and surface in the status timeline ("Metering step verified by <name>").
 *
 * Purpose MUST match: approve / file_login_unlock OTPs cannot pass a metering step
 * and vice versa.
 */

/* -------------------------------------------------------------------------- */
/* 6) Optional hardening — enforce on the stage endpoints                     */
/* -------------------------------------------------------------------------- */

/**
 * FE verifies the OTP and then calls the normal stage endpoints. To stop a direct API
 * call from skipping the OTP, require a recent verify (≤ 30 min, single use) on:
 *   - metering updateStatus (approve / start / mark_completed)
 *   - admin forceAdvanceToMco
 *   - setMeteringWccAfterDiscom(true)
 *   - updateOperationalStatus("meter_installation_pending")
 * Reject with 403 "Verify metering step OTP first". Clear the stamp after the move.
 * Do NOT require it for backward moves (move_back / to Pending / to Discom from Final Step).
 */

/* -------------------------------------------------------------------------- */
/* 7) Files (inventorybackend)                                                */
/* -------------------------------------------------------------------------- */

/**
 *   models/ApprovalOtp.ts          — recipient_user_id column
 *   utils/otp/approvalOtp.ts       — normalizePurpose (+ metering_step, 400 on unknown),
 *                                    assignee recipient resolution, SMS context
 *   routes/approvalOtp.ts          — GET /metering-assignees
 *   config/sequelizeBootstrap.ts   — migrate recipient_user_id
 *   metering / admin controllers   — optional OTP gate (section 6)
 *   Swagger SMS tag                — document purpose + assignee recipient
 */

/* -------------------------------------------------------------------------- */
/* 8) Checklist                                                               */
/* -------------------------------------------------------------------------- */

/*
[x] normalizePurpose accepts metering_step; unknown purpose → 400 (no default to approve)
[x] POST /approval-otp/send: recipient "assignee" + recipientUserId; mobile read from DB only
[x] 400 if user inactive / no Metering access / no valid mobile
[x] GET /approval-otp/metering-assignees → active users with Metering access + mobile
[x] recipient_user_id stored on the OTP row; surfaced on verify
[x] verify requires matching purpose; OTP never echoed; 4-digit; 30 min; replace on resend
[x] SMS context "metering step" (same 2FA_AUTH template)
[ ] (optional, NOT implemented in inventorybackend yet) metering stage endpoints require recent verified metering_step OTP
*/
