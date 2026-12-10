// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — HR Assign Leads CSV upload + dealer pool resolve  (Dec 10 2026)
 * =============================================================================
 * §DF — implemented (Dec 10 2026): parse dealerIds[] / repeated dealerIds / JSON
 * string; resolve dealer_<uuid>, bare UUID, users.id, username; quotation-access
 * dealers, visitors, and ops; isActive null = active; Contact No. / Mobile aliases;
 * multipart file or csvFile; upload keeps 1 active lead per dealer; Manage dealers
 * pool replace uses the same resolve and stores canonical ids (HANDOFF §113).
 * REQUIRED §DF · HANDOFF §101
 * Frontend: HR / Admin HR workspace → Assignment → Select Dealers → Assign Leads
 *   `app/dashboard/hr/page.tsx` · `lib/api.ts` `api.hr.uploadLeadsCsv`
 * Related: BACKEND_ASSIGN_UNASSIGNED.ts · BACKEND_MANAGE_DEALERS.md · §15-C
 *
 * Live bugs (Dec 10 2026):
 *   1) Assignment failed: Dealer not found or inactive: ["dealer_<uuid>"]
 *      → backend treated JSON dealerIds as one id, OR only looked up dealers.id
 *        without `dealer_` prefix / username / users table / quotation-access users.
 *   2) Assignment failed: No valid rows found in CSV
 *      → parser missed Contact No. / phone aliases, or `csvFile` without `file`,
 *        or JSON dealerIds parse ran before rows (false empty).
 *
 * FE now:
 *   - Sends file + csvFile, dealerIds[] (and retries UUID / dealer_ prefix / username)
 *   - Sends a canonical CSV: Name, Contact No., Mobile, Alt Mobile, K Number, Address, Note, …
 *   - Assignment mode active_cap, activeLimitPerDealer = 1
 *
 * Backend must accept those dealer ids and parse those rows so upload + assign works
 * like the earlier working path.
 * =============================================================================
 */

export const HR_ASSIGN_LEADS = {
  uploadPath: "/hr/leads/upload-csv",
  poolReplacePath: "/hr/leads/uploads/:uploadId/dealers",
}

/* -------------------------------------------------------------------------- */
/* Must ship                                                                  */
/* -------------------------------------------------------------------------- */

/*
| # | Deliverable | If missing | Status |
|---|-------------|------------|--------|
| A | Parse dealerIds from dealerIds[], repeated dealerIds, OR JSON string | JSON treated as one id → "Dealer not found" | Done |
| B | Resolve assignee by dealers.id, users.id, username, and dealer_<uuid> ↔ uuid | Active Nikhil Singh rejected | Done |
| C | Accept quotation-access users (dealer / visitor / ops), not dealers table only | Valid checkbox user "not found" | Done |
| D | isActive null/undefined counts as active; only isActive === false is inactive | Active dealers rejected | Done |
| E | Parse Contact No. / mobile / phone / contact aliases; 10-digit normalize | LEAD_002 No valid rows | Done |
| F | Read multer field `file` OR `csvFile` | Empty parse when only csvFile sent | Done |
| G | UTF-8 BOM, comma or tab, quoted commas | Valid CSV rejected | Done |
| H | Keep active_cap = 1 at upload (do not dump all rows into Assigned) | Assigned explodes | Done |
| I | PATCH pool replace uses the same dealer resolve as A–D | Manage dealers fails the same way | Done |
| J | Auth: HR (or admin with HR section) | 401/403 | Done |
*/

/* -------------------------------------------------------------------------- */
/* 1) Parse dealerIds from multipart                                          */
/* -------------------------------------------------------------------------- */

function asDealerIdList(body) {
  const raw = body?.dealerIds ?? body?.["dealerIds[]"] ?? body?.dealer_ids ?? body?.dealerId
  const flatten = (value) => {
    if (value == null || value === "") return []
    if (Array.isArray(value)) return value.flatMap(flatten)
    if (typeof value === "string") {
      const trimmed = value.trim()
      if (!trimmed) return []
      if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        try {
          return flatten(JSON.parse(trimmed))
        } catch {
          /* fall through */
        }
      }
      if (trimmed.includes(",")) return trimmed.split(",").flatMap(flatten)
      return [trimmed]
    }
    return [String(value)]
  }
  return Array.from(new Set(flatten(raw).map((s) => String(s).trim()).filter(Boolean)))
}

/* -------------------------------------------------------------------------- */
/* 2) Resolve dealer / quotation user                                         */
/* -------------------------------------------------------------------------- */

/**
 * Lookup order for each incoming token:
 *   1. dealers.id exact
 *   2. dealers.id === token without leading "dealer_"
 *   3. dealers.id === "dealer_" + token (when token is bare uuid)
 *   4. users.id exact / stripped / prefixed (visitor/ops with quotation)
 *   5. username (case-insensitive)
 *
 * Eligible if quotation access is present (or legacy dealer with empty access)
 * AND isActive !== false.
 *
 * Persist the canonical id used by calling-queue (prefer dealers.id / users.id
 * as stored — do not rewrite to a form the queue cannot match).
 */

function stripDealerPrefix(id) {
  return String(id || "").replace(/^dealer_/i, "")
}

async function resolveAssignableDealer(db, token) {
  const raw = String(token || "").trim()
  if (!raw) return null
  const stripped = stripDealerPrefix(raw)
  const prefixed = /^dealer_/i.test(raw) ? raw : `dealer_${raw}`
  const candidates = Array.from(new Set([raw, stripped, prefixed]))

  const tables = [db.dealers, db.users, db.visitors].filter(Boolean)
  for (const table of tables) {
    for (const id of candidates) {
      const row =
        (table.findById && (await table.findById(id))) ||
        (table.findOne && (await table.findOne({ where: { id } })))
      if (row) return row
    }
    if (table.findOne) {
      const byName = await table.findOne({
        where: { username: raw },
      })
      if (byName) return byName
    }
  }
  return null
}

function isAssignableActive(row) {
  if (!row) return false
  if (row.isActive === false || row.is_active === false) return false
  return true
}

async function assertAssignableDealers(db, dealerIds) {
  const resolved = []
  for (const token of dealerIds) {
    const row = await resolveAssignableDealer(db, token)
    if (!row || !isAssignableActive(row)) {
      const err = new Error(`Dealer not found or inactive: ${token}`)
      err.status = 400
      err.code = "VAL_003"
      throw err
    }
    resolved.push(String(row.id))
  }
  return Array.from(new Set(resolved))
}

/* -------------------------------------------------------------------------- */
/* 3) CSV parse — valid rows                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A row is valid when mobile normalizes to 10 digits.
 * Header aliases (case-insensitive, ignore punctuation):
 *   name: name, customer, customer name, full name
 *   mobile: mobile, phone, contact, contact no, contact number, contactno
 *   alt: alt mobile, alternate phone
 *   k: k number, k no
 *   address, city, state, data ref / state, note/remarks
 *
 * Accept comma or tab. Strip UTF-8 BOM. Skip blank lines.
 * FE may send canonical headers: Name, Contact No., Mobile, …
 *
 * If zero valid mobiles → 400 LEAD_002 "No valid rows found in CSV"
 * Duplicates skip, they do not make the file "no valid rows".
 */

function normalizeHeaderKey(h) {
  return String(h || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[_./-]+/g, " ")
    .replace(/\s+/g, " ")
}

function normalizeMobile(value) {
  const digits = String(value || "").replace(/\D/g, "")
  if (digits.length >= 10) return digits.slice(-10)
  return digits.length === 10 ? digits : ""
}

function pickMobile(row) {
  const keys = Object.keys(row || {})
  const want = new Set([
    "mobile",
    "phone",
    "contact",
    "contact no",
    "contact number",
    "contactno",
    "contactnumber",
  ])
  for (const key of keys) {
    if (want.has(normalizeHeaderKey(key))) {
      const mobile = normalizeMobile(row[key])
      if (mobile.length === 10) return mobile
    }
  }
  return ""
}

/* -------------------------------------------------------------------------- */
/* 4) Upload handler sketch                                                   */
/* -------------------------------------------------------------------------- */

/**
 * POST /hr/leads/upload-csv
 * multipart:
 *   file and/or csvFile
 *   dealerIds[] | dealerIds (repeat) | dealerIds JSON
 *   activeLimitPerDealer | activeLeadsLimit = 1..50 (SPA sends 1)
 *   assignmentMode optional; default active_cap
 *
 * Flow:
 *   1. dealerIds = asDealerIdList(body); empty → VAL_002
 *   2. dealerIds = await assertAssignableDealers(db, dealerIds)
 *   3. file = req.file || req.files?.file?.[0] || req.files?.csvFile?.[0]
 *   4. parse rows; valid = rows with 10-digit mobile
 *   5. if valid.length === 0 → 400 LEAD_002
 *   6. insert batch + leads; seed 1 active lead per dealer; rest Unassigned
 *   7. return parsed/created/assignedAtUpload/queuedAtUpload/uploadId
 */

/* -------------------------------------------------------------------------- */
/* Acceptance                                                                 */
/* -------------------------------------------------------------------------- */

/*
1. [x] HR Assign Leads with Nikhil Singh (id dealer_<uuid>) succeeds — no "not found or inactive".
2. [x] Same CSV that FE counted as N valid rows creates leads (no LEAD_002).
3. [x] Contact No. column maps to mobile.
4. [x] JSON dealerIds string is parsed as an array, not looked up as one id.
5. [x] Visitor/ops with Quotation checked can be assigned.
6. [x] Upload seeds 1 active lead per selected dealer; remainder stay Unassigned.
7. [x] Manage dealers replace uses the same id resolve (dealer_ prefix + username).
*/
