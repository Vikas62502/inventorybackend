// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Visitor panel action OTP (`purpose: visit_action`)  (Dec 7 2026)
 * =============================================================================
 * Frontend (/visitor/dashboard):
 *   Every visitor action asks for a 4-digit OTP first, sent to the VISITOR's mobile:
 *     Accept (approve) visit      → api.visits.approve
 *     Cancel (reject) visit       → api.visits.reject          (reject dialog + reschedule dialog "Reject")
 *     Mark visit incomplete       → api.visits.incomplete
 *     Reschedule visit            → api.visits.reschedule
 *     Complete visit              → api.visits.complete        (OTP asked on the final Submit)
 *   OTP is asked AFTER the form is filled, right before the API call. Cancelling the
 *   OTP dialog aborts the action.
 *
 * Same endpoints as Approve OTP — new purpose + recipient mode:
 *   POST /api/approval-otp/send
 *   POST /api/approval-otp/verify
 *
 * Related: BACKEND_APPROVAL_OTP.ts · BACKEND_FILE_LOGIN_UNLOCK_OTP.ts · BACKEND_METERING_STEP_OTP.ts
 * HANDOFF §91 · REQUIRED §CV
 * =============================================================================
 */

/* -------------------------------------------------------------------------- */
/* 1) Schema                                                                  */
/* -------------------------------------------------------------------------- */

/*
-- approval_otps is keyed (quotation_id, purpose). A quotation can have several visits, so
-- add the visit to the key for this purpose.

ALTER TABLE approval_otps ADD COLUMN IF NOT EXISTS visit_id VARCHAR(64) NULL;
ALTER TABLE approval_otps ADD COLUMN IF NOT EXISTS recipient_user_id VARCHAR(64) NULL; -- shared w/ metering_step

DROP INDEX IF EXISTS approval_otps_quotation_purpose_uidx;
CREATE UNIQUE INDEX IF NOT EXISTS approval_otps_quotation_purpose_visit_uidx
  ON approval_otps (quotation_id, purpose, COALESCE(visit_id, ''));
*/

type ApprovalOtpPurpose = "approve" | "file_login_unlock" | "metering_step" | "visit_action"

/** Unknown purpose → 400. NEVER fall back to "approve". */
function normalizePurpose(raw: unknown): ApprovalOtpPurpose {
  const p = String(raw ?? "approve").trim().toLowerCase().replace(/[\s-]+/g, "_")
  if (["approve", "file_login_unlock", "metering_step", "visit_action"].includes(p)) return p
  throw new HttpError(400, `Unsupported OTP purpose: ${p}`)
}

function smsContextForPurpose(purpose: ApprovalOtpPurpose): string {
  if (purpose === "visit_action") return "visit action"
  if (purpose === "metering_step") return "metering step"
  if (purpose === "file_login_unlock") return "file login unlock"
  return "quotation approval"
}

/* -------------------------------------------------------------------------- */
/* 2) POST /api/approval-otp/send                                             */
/* -------------------------------------------------------------------------- */

/**
 * Body (visit_action):
 *   quotationId   string  visit.quotationId (FE falls back to the visit id if the visit has none)
 *   purpose       "visit_action"  (otpPurpose = same)
 *   recipient     "visitor"
 *   visitId       string  required (alias visit_id)
 *   visitAction   string  optional label for audit/SMS ("Complete visit", "Reschedule visit", …)
 *
 * Behavior:
 *   1. visit = findVisitById(visitId) → 404 if missing
 *   2. Caller must be the visit's visitor (JWT user id === visit.visitorId) or an admin → else 403
 *   3. Recipient = the VISIT'S VISITOR. Resolve mobile from the users/visitors table —
 *      NEVER from the request body (the client could otherwise redirect the OTP).
 *      400 if the visitor has no valid 10-digit mobile.
 *   4. Delete existing row for (quotationId, purpose, visitId); purge expired rows
 *   5. Insert: otp (random 4 digits), recipient_key "visitor", recipient_user_id, visit_id,
 *      mobile_number, purpose, expires_at = now + 30m
 *   6. SMS: sendSms(mobile, smsContextForPurpose(purpose), otp, "2FA_AUTH")
 *
 * 200: { success: true, message: "OTP sent to <visitor name>",
 *        data: { visitId, purpose: "visit_action", recipientLabel, mobileNumber, expiresAt } }   // never the otp
 *
 * curl:
 *   curl -s -X POST http://localhost:3050/api/approval-otp/send \
 *     -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" \
 *     -d '{"quotationId":"QT-X","visitId":"<visit-id>","purpose":"visit_action","otpPurpose":"visit_action","recipient":"visitor","visitAction":"Complete visit"}'
 */

/* -------------------------------------------------------------------------- */
/* 3) POST /api/approval-otp/verify                                           */
/* -------------------------------------------------------------------------- */

/**
 * Body: { quotationId, visitId, otp (4 digits), purpose: "visit_action", otpPurpose }
 *   1. Load row by (quotationId, purpose, visitId) — missing → 400
 *   2. expired → delete → 400; mismatch → 400 (keep row); match → delete row → 200
 *   3. 200 data: { visitId, verified: true, purpose: "visit_action", recipientUserId }
 *   4. Recommended: stamp visit.otpVerifiedAt / otpVerifiedBy and surface in the visit timeline.
 * Purpose + visitId MUST match: an OTP for visit A cannot act on visit B.
 */

/* -------------------------------------------------------------------------- */
/* 4) Optional hardening — enforce on the visit endpoints                     */
/* -------------------------------------------------------------------------- */

/**
 * FE verifies then calls the normal visit endpoints. To stop direct API calls skipping the OTP,
 * require a recent (≤ 30 min, single-use) verified visit_action OTP for that visit on:
 *   POST /visits/:id/approve | reject | incomplete | reschedule | complete
 * (visitor role only; admin / dealer visit-management flows are unchanged).
 * Reject with 403 "Verify visit action OTP first". Clear the stamp after the action.
 */

/* -------------------------------------------------------------------------- */
/* 5) Checklist                                                               */
/* -------------------------------------------------------------------------- */

/*
[x] normalizePurpose accepts visit_action; unknown purpose → 400 (no default to approve)
[x] approval_otps: visit_id column + unique (quotation_id, purpose, visit_id)
[x] send: recipient "visitor"; mobile read from DB for the visit's visitor; never from client
[x] send/verify: caller must be that visitor (or admin); 404 unknown visit
[x] verify requires matching purpose + visitId; OTP never echoed; 4-digit; 30 min; replace on resend
[x] SMS context "visit action" (same 2FA_AUTH template)
[ ] (optional, NOT implemented in inventorybackend yet) visitor visit endpoints require a recent verified visit_action OTP
*/
