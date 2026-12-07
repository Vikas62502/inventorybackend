// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Customer timeline: who verified the OTP at each step  (Dec 7 2026)
 * =============================================================================
 * Frontend shows, in the customer's Status timeline (Admin + Installer) and in the Customer
 * Journey timeline, one row per verified step OTP:
 *     [Metering] Move to WCC Pending
 *     Verified by Govind Swami · 98xxxxxxxx           07 Dec 2026, 2:10 pm
 * Covers purposes: metering_step · installation_submit · visit_action
 * (approve OTP already stores by / byLabel on statusHistory — unchanged.)
 *
 * Until the backend echoes these rows, FE keeps a browser-local record
 * (`quotationStepOtpVerifications`) so only the browser that verified sees them.
 * Backend persistence makes it visible to every user.
 *
 * HANDOFF §93 · REQUIRED §CX · builds on BACKEND_METERING_STEP_OTP.ts,
 * BACKEND_INSTALLATION_SUBMIT_OTP.ts, BACKEND_VISIT_ACTION_OTP.ts
 * =============================================================================
 */

/*
CREATE TABLE IF NOT EXISTS quotation_step_otp_verifications (
  id               BIGSERIAL PRIMARY KEY,
  quotation_id     VARCHAR(64) NOT NULL,
  purpose          VARCHAR(40) NOT NULL,        -- metering_step | installation_submit | visit_action
  step_label       VARCHAR(160) NOT NULL,       -- "Move to WCC Pending", "Submit installation (Approved)", "Complete visit"
  visit_id         VARCHAR(64) NULL,
  verified_by_user_id VARCHAR(64) NULL,         -- OTP recipient (assigned person / visitor)
  verified_by_label   VARCHAR(160) NOT NULL,    -- "Govind Swami"
  verified_by_mobile  VARCHAR(20)  NULL,
  verified_at      TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS qsov_quotation_idx ON quotation_step_otp_verifications (quotation_id, verified_at);
*/

/**
 * 1) POST /api/approval-otp/send
 *    FE now also sends `stepLabel` (alias `step_label`) — store it with the pending OTP row
 *    (approval_otps.step_label) so verify can copy it into the history row.
 *
 * 2) POST /api/approval-otp/verify  (purpose metering_step | installation_submit | visit_action)
 *    On success, INSERT a quotation_step_otp_verifications row:
 *      quotation_id, purpose, step_label (from the OTP row), visit_id,
 *      verified_by_user_id = otp.recipient_user_id, verified_by_label = recipient full name,
 *      verified_by_mobile = otp.mobile_number, verified_at = NOW().
 *    Response data MUST include `recipientLabel` (full name) and `mobileNumber`
 *    (FE reads data.recipientLabel / data.mobileNumber when recording locally).
 *
 * 3) Echo on every quotation payload that feeds timelines
 *    (GET /quotations, /quotations/:id, /admin/quotations, installer queue rows):
 *      stepOtpVerifications: [
 *        { id, purpose, stepLabel, at, byLabel, byMobile, byUserId, visitId }
 *      ]
 *    (FE also accepts snake_case / `otpVerifications`: step_label, verified_at, recipientLabel…)
 *    Oldest → newest; FE de-duplicates against its local record by purpose + stepLabel + minute.
 *    Keep list queries light: include it only on detail + the timeline endpoint if lists are heavy,
 *    or add GET /api/quotations/:id/step-otp-verifications and FE will be pointed at it on request.
 *
 * 4) Optional: also append a statusHistory row ({ status: "otp_verified:<step>", at, by, byLabel })
 *    so legacy readers of statusHistory see it.
 */

/*
Checklist
[x] approval_otps.step_label stored on send (stepLabel | step_label)
[x] verify inserts quotation_step_otp_verifications row; returns recipientLabel + mobileNumber
[x] quotation detail / admin list / installer rows echo stepOtpVerifications[]
[x] visit_action rows carry visitId; visitor name as verified_by_label
(optional, NOT implemented in inventorybackend) statusHistory row "otp_verified:<step>" — skipped: statusHistory drives status readers
*/
