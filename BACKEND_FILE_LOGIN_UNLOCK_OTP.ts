// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — File login unlock OTP (`purpose: file_login_unlock`)  (Dec 1 2026)
 * =============================================================================
 * Frontend (Admin quotations table — File login column):
 *   Labels (FE only; API values unchanged):
 *     already_login → **Already Login**
 *     login_now     → **Loggined**
 *     Not set / Pending for login unchanged (API: unset / pending_for_login)
 *   Gate:   when status is Already Login or Loggined and admin picks
 *           Not set (reset) or Pending for login → OTP modal (same UI as Approve)
 *           → Send OTP → Verify OTP → then unlock (reset or open Pending dialog).
 *
 * Same endpoints as Approve OTP — **change the purpose value**, keep format:
 *   POST /api/approval-otp/send
 *   POST /api/approval-otp/verify
 *
 * Body (FE already sends both keys):
 *   purpose:    "approve" | "file_login_unlock"   (default "approve")
 *   otpPurpose: same as purpose (alias for older handlers)
 *
 * Recipients (unchanged — match live approvalOtp.ts):
 *   kamlesh  Kamlesh Sir  (default)
 *   sunil    Sunil Sir
 *   hr       HR
 *
 * OTP rules (same as approve):
 *   - Random 4 digits every send
 *   - Store 30 minutes then erase
 *   - New send for same quotation+purpose replaces previous row
 *   - Correct verify → erase immediately
 *   - Never return OTP digits in JSON
 *   - purpose MUST match on verify (approve OTP cannot unlock file login, and
 *     file_login_unlock OTP cannot be used to approve)
 *
 * SMS: same 2FA_AUTH DLT template / format; change the context string value, e.g.
 *   approve           → "quotation approval"
 *   file_login_unlock → "file login unlock"
 * Template still: Your OTP for ChairBord {context} is: {otp} …
 *
 * After verify (FE):
 *   Not set  → PATCH /api/admin/quotations/:id/file-login  { resetFileLogin: true }
 *   Pending  → PATCH file-login with fileLoginStatus: "pending_for_login" (+ payment etc.)
 * Admin-only. Dealer lock rules unchanged (BACKEND_DEALER_FILE_LOGIN.ts).
 *
 * Related: BACKEND_APPROVAL_OTP.ts · BACKEND_DEALER_FILE_LOGIN.ts
 * Mirror: create-quotation-flow/BACKEND_FILE_LOGIN_UNLOCK_OTP.ts
 * HANDOFF §81 · REQUIRED §CI
 * =============================================================================
 */

/* -------------------------------------------------------------------------- */
/* 1) Schema — add purpose to approval_otps                                   */
/* -------------------------------------------------------------------------- */

/*
-- Prefer one row per (quotation_id, purpose). If table is still UNIQUE(quotation_id)
-- only, migrate to composite unique so approve + unlock OTPs can coexist.

ALTER TABLE approval_otps
  ADD COLUMN IF NOT EXISTS purpose VARCHAR(40) NOT NULL DEFAULT 'approve';

-- Drop old unique on quotation_id if present, then:
CREATE UNIQUE INDEX IF NOT EXISTS approval_otps_quotation_purpose_uidx
  ON approval_otps (quotation_id, purpose);

CREATE INDEX IF NOT EXISTS approval_otps_expires_at_idx ON approval_otps (expires_at);

-- Example row shape:
-- quotation_id | otp  | recipient_key | mobile_number | purpose            | expires_at
-- QT-…         | 4821 | kamlesh      | …             | file_login_unlock  | now+30m
*/

type ApprovalOtpPurpose = "approve" | "file_login_unlock"

function normalizePurpose(raw: unknown): ApprovalOtpPurpose {
  const p = String(raw || "approve").trim().toLowerCase()
  if (p === "file_login_unlock" || p === "file-login-unlock" || p === "unlock_file_login") {
    return "file_login_unlock"
  }
  return "approve"
}

function smsContextForPurpose(purpose: ApprovalOtpPurpose): string {
  return purpose === "file_login_unlock" ? "file login unlock" : "quotation approval"
}

/* -------------------------------------------------------------------------- */
/* 2) POST /api/approval-otp/send                                             */
/* -------------------------------------------------------------------------- */

/**
 * Body:
 *   quotationId  string  required
 *   recipient    string  optional  kamlesh | sunil | hr  (default kamlesh)
 *   purpose      string  optional  approve | file_login_unlock  (default approve)
 *   otpPurpose   string  optional  alias of purpose (FE sends both)
 *
 * Behavior:
 *   1. Ensure quotation exists (404 if not)
 *   2. purpose = normalizePurpose(body.purpose ?? body.otpPurpose)
 *   3. Delete existing OTP row for (quotationId, purpose)
 *   4. Purge global expired rows
 *   5. Insert: otp, recipient_key, mobile_number, purpose, expires_at = now+30m
 *   6. SMS: sendSms(mobile, smsContextForPurpose(purpose), otp, "2FA_AUTH")
 *
 * Auth: admin (same as approve OTP)
 *
 * 200:
 *   {
 *     success: true,
 *     message: "OTP sent to Kamlesh Sir",
 *     data: {
 *       quotationId, recipient, recipientLabel, mobileNumber, expiresAt,
 *       purpose: "file_login_unlock"
 *       // do NOT include otp
 *     }
 *   }
 *
 * curl (unlock):
 *   curl -s -X POST http://localhost:3050/api/approval-otp/send \
 *     -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" \
 *     -d '{"quotationId":"QT-WYLZT8","recipient":"kamlesh","purpose":"file_login_unlock","otpPurpose":"file_login_unlock"}'
 */

/* -------------------------------------------------------------------------- */
/* 3) POST /api/approval-otp/verify                                           */
/* -------------------------------------------------------------------------- */

/**
 * Body:
 *   quotationId  string  required
 *   otp          string  required  exactly 4 digits
 *   purpose      string  optional  approve | file_login_unlock  (default approve)
 *   otpPurpose   string  optional  alias
 *
 * Behavior:
 *   1. purpose = normalizePurpose(...)
 *   2. Purge expired
 *   3. Load row by (quotationId, purpose) — missing → 400
 *   4. expires_at < now → delete → 400 expired
 *   5. otp mismatch → 400 keep row
 *   6. Match → delete row → 200
 *
 * 200:
 *   {
 *     success: true,
 *     message: "OTP verified",
 *     data: {
 *       quotationId,
 *       verified: true,
 *       purpose: "file_login_unlock",
 *       recipientKey, recipientLabel, mobileNumber
 *     }
 *   }
 *
 * curl (unlock):
 *   curl -s -X POST http://localhost:3050/api/approval-otp/verify \
 *     -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" \
 *     -d '{"quotationId":"QT-WYLZT8","otp":"4821","purpose":"file_login_unlock","otpPurpose":"file_login_unlock"}'
 */

/* -------------------------------------------------------------------------- */
/* 4) Optional harden — unlock OTP before leaving Already Login / Loggined    */
/* -------------------------------------------------------------------------- */

/**
 * FE verifies OTP then calls file-login PATCH (same pattern as Approve).
 * Recommended (parity with approvalOtpVerifiedBy):
 *
 * On successful verify with purpose=file_login_unlock:
 *   stash on quotation:
 *     fileLoginUnlockOtpVerifiedBy = recipientKey
 *     fileLoginUnlockOtpVerifiedAt = NOW()
 *
 * On PATCH /api/admin/quotations/:id/file-login when current status is
 * already_login | login_now AND body is:
 *   - { resetFileLogin: true }  OR
 *   - { fileLoginStatus: "pending_for_login", ... }
 * then require a recent unlock verify (e.g. within 30 min). Else 403/400:
 *   "Verify file login unlock OTP first"
 *
 * Clear stash after successful unlock PATCH.
 *
 * If you skip server enforcement for now, still implement purpose-scoped
 * send/verify + SMS context so FE unlock modal works end-to-end.
 */

/* -------------------------------------------------------------------------- */
/* 5) Files (inventorybackend)                                                */
/* -------------------------------------------------------------------------- */

/**
 *   models/ApprovalOtp.ts              — purpose column + composite unique
 *   utils/otp/approvalOtp.ts           — sendApprovalOtp / verifyApprovalOtp
 *                                        read purpose; SMS context string
 *   config/sequelizeBootstrap.ts       — migrate purpose + unique index
 *   controllers (admin file-login)     — optional unlock-OTP gate above
 *   Swagger SMS tag                    — document purpose on send/verify
 */

/* -------------------------------------------------------------------------- */
/* 6) Checklist                                                               */
/* -------------------------------------------------------------------------- */

/*
[x] purpose column on approval_otps (default approve)
[x] UNIQUE (quotation_id, purpose) — approve + unlock can coexist
[x] POST /approval-otp/send accepts purpose | otpPurpose
[x] POST /approval-otp/verify requires matching purpose
[x] SMS context: "quotation approval" vs "file login unlock" (same template)
[x] OTP never echoed; 4-digit; 30 min; replace on resend; erase on verify
[x] Admin file-login reset / pending from Already Login still works after FE verify
[x] Admin unlock from Already Login / Loggined → Not set / Pending after FE verify
[x] Do NOT rename API enums — Already Login / Loggined are FE display only
[ ] (Optional) server gate: recent file_login_unlock verify before unlock PATCH
[x] Restart API after deploy
*/

export {}
