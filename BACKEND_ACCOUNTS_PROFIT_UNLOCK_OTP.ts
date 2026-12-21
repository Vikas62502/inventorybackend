// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Accounts Cost of site / Profit unlock OTP  (Dec 10 2026)
 * =============================================================================
 * §DC — implemented (Dec 10 2026): purpose accounts_profit_unlock on
 * /approval-otp/send + /verify; quotationId ACCOUNTS-SITE-PROFIT (no QT/OO row);
 * SMS "accounts cost of site unlock"; auth admin/Accounts (HANDOFF §110).
 * Unlock all vs single row = SPA only after the same verify — no extra BE route.
 * UPDATE Dec 11 2026 — ₹0 is always visible (no OTP); amounts > ₹0 stay locked.
 *   SPA rule only. Accounts rows keep returning numeric Cost of site + Profit
 *   (including 0) — never omit, null, or mask 0. No lock flag and no new route.
 * UPDATE Dec 21 2026 — §EC: a non-admin with Accounts access and
 *   showSiteProfit uses this same OTP lock. Auth stays admin OR Accounts.
 *   ₹0 still returns as 0. No new route.
 * Frontend (Accounts → Payments):
 *   Cost of site + Profit (table, Total Profit card, Manage modal) are blurred.
 *   Two SPA unlock modes (same OTP gate — no extra backend route):
 *     1) Unlock all  → after verify, all rows + Total Profit clear
 *     2) Single unlock (row / Manage) → after verify, only that quotationId clear
 *   Idle 1 min → SPA re-locks everything (no backend lock endpoint).
 *
 * Same endpoints as Approve / File login unlock — **new purpose value only**:
 *   POST /api/approval-otp/send
 *   POST /api/approval-otp/verify
 *
 * Body (FE always sends — both Unlock all and single unlock):
 *   quotationId: "ACCOUNTS-SITE-PROFIT"   ← sentinel, NOT a dealer QT / OO id
 *   recipient:   "kamlesh" | "sunil" | "hr"  (default kamlesh)
 *   purpose:     "accounts_profit_unlock"
 *   otpPurpose:  same as purpose (alias)
 *
 * Do NOT require FE to send the customer quotationId for OTP.
 * Which row(s) become visible is SPA state after verify succeeds.
 *
 * Recipients (must match FE lib/approval-otp-recipients.ts):
 *   kamlesh  Kamlesh Sir  9269666646  (default)
 *   sunil    Sunil Sir    9251666646
 *   mohan    Mohan Sir    7737015235  (accounts_profit_unlock only; never HR 9251005610)
 *
 * OTP rules (same as approve / file_login_unlock):
 *   - Random 4 digits every send
 *   - Store 30 minutes then erase
 *   - New send for same (quotation_id, purpose) replaces previous row
 *   - Correct verify → erase immediately
 *   - Never return OTP digits in JSON
 *   - purpose MUST match on verify (approve OTP cannot unlock profit columns)
 *
 * SMS context (DLT 2FA_AUTH template):
 *   accounts_profit_unlock → "accounts cost of site unlock"
 *   Example: Your OTP for ChairBord accounts cost of site unlock is: {otp} …
 *
 * Auth: account-management | admin | superadmin
 *
 * REQUIRED §DC · HANDOFF §98
 * Related: BACKEND_APPROVAL_OTP.ts · BACKEND_FILE_LOGIN_UNLOCK_OTP.ts
 * =============================================================================
 */

export const ACCOUNTS_PROFIT_UNLOCK_PURPOSE = "accounts_profit_unlock"
export const ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID = "ACCOUNTS-SITE-PROFIT"

/* -------------------------------------------------------------------------- */
/* 1) Schema — already have purpose on approval_otps (from file_login_unlock) */
/* -------------------------------------------------------------------------- */

/*
ALTER TABLE approval_otps
  ADD COLUMN IF NOT EXISTS purpose VARCHAR(40) NOT NULL DEFAULT 'approve';

CREATE UNIQUE INDEX IF NOT EXISTS approval_otps_quotation_purpose_uidx
  ON approval_otps (quotation_id, purpose);

-- quotation_id for this flow is the sentinel string ACCOUNTS-SITE-PROFIT (VARCHAR ok).
-- Example:
-- quotation_id           | otp  | recipient_key | mobile_number | purpose                 | expires_at
-- ACCOUNTS-SITE-PROFIT   | 4821 | kamlesh      | 9269666646    | accounts_profit_unlock  | now+30m
*/

type ApprovalOtpPurposeExtended =
  | "approve"
  | "file_login_unlock"
  | "accounts_profit_unlock"

function normalizePurpose(raw: unknown): ApprovalOtpPurposeExtended {
  const p = String(raw || "approve").trim().toLowerCase().replace(/-/g, "_")
  if (p === "file_login_unlock" || p === "unlock_file_login") return "file_login_unlock"
  if (
    p === "accounts_profit_unlock" ||
    p === "accounts_site_profit_unlock" ||
    p === "cost_of_site_unlock" ||
    p === "profit_unlock"
  ) {
    return "accounts_profit_unlock"
  }
  return "approve"
}

function smsContextForPurpose(purpose: ApprovalOtpPurposeExtended): string {
  if (purpose === "file_login_unlock") return "file login unlock"
  if (purpose === "accounts_profit_unlock") return "accounts cost of site unlock"
  return "quotation approval"
}

function isAccountsProfitUnlockScope(quotationId: string, purpose: ApprovalOtpPurposeExtended) {
  return (
    purpose === "accounts_profit_unlock" &&
    String(quotationId || "").trim().toUpperCase() === ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID
  )
}

/* -------------------------------------------------------------------------- */
/* 2) POST /api/approval-otp/send  — patch into existing handler              */
/* -------------------------------------------------------------------------- */

/**
 * After reading body.quotationId / purpose / otpPurpose / recipient:
 *
 *   const purpose = normalizePurpose(body.purpose ?? body.otpPurpose)
 *   const quotationId = String(body.quotationId || body.quotation_id || "").trim()
 *
 *   if (purpose === "accounts_profit_unlock") {
 *     if (quotationId.toUpperCase() !== ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID) {
 *       return res.status(400).json({
 *         success: false,
 *         error: {
 *           code: "VAL_OTP_SCOPE",
 *           message: "accounts_profit_unlock requires quotationId ACCOUNTS-SITE-PROFIT",
 *         },
 *       })
 *     }
 *     // DO NOT quotations.findByPk — sentinel is not a QT row
 *   } else {
 *     // existing: require quotation exists
 *   }
 *
 *   // delete existing row for (quotationId, purpose)
 *   // insert otp, recipient_key, mobile, purpose, expires_at = now+30m
 *   // SMS with smsContextForPurpose(purpose)
 *
 * 200 data: { quotationId, recipient, recipientLabel, mobileNumber, expiresAt, purpose }
 * never include otp
 */

/* -------------------------------------------------------------------------- */
/* 3) POST /api/approval-otp/verify                                           */
/* -------------------------------------------------------------------------- */

/**
 * Body: { quotationId, otp, purpose?, otpPurpose? }
 *
 *   purpose = normalizePurpose(body.purpose ?? body.otpPurpose)
 *   Find row WHERE quotation_id = quotationId AND purpose = purpose AND expires_at > now
 *   Match otp → delete row → 200 { verified: true, purpose, recipientKey, recipientLabel }
 *   Wrong / expired → 400 VAL_OTP
 *
 * For accounts_profit_unlock, FE unlocks UI in-session; no further PATCH required.
 */

/* -------------------------------------------------------------------------- */
/* 4) Acceptance                                                              */
/* -------------------------------------------------------------------------- */

/*
- [ ] Send with purpose accounts_profit_unlock + quotationId ACCOUNTS-SITE-PROFIT → SMS to Kamlesh/Sunil/HR
- [ ] Wrong quotationId with this purpose → 400
- [ ] Verify correct 4-digit → verified:true, purpose echoed; OTP erased
- [ ] Approve OTP cannot verify accounts_profit_unlock (and vice versa)
- [ ] Never return otp in JSON
- [ ] account-management role allowed (not admin-only)
*/

export {
  normalizePurpose,
  smsContextForPurpose,
  isAccountsProfitUnlockScope,
}
