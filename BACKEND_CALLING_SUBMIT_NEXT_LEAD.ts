// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Calling Data: Submit must close the lead & return a DIFFERENT next lead
 * (Dec 7 2026)
 * =============================================================================
 * HANDOFF §89 · REQUIRED §CT · related §4.5.1 / §E.1 · BACKEND_CALLING_QUEUE_CURRENT.ts
 *
 * Problem
 *   Dealer Calling Data → Current Lead → Submit (Connected / Not Connected / any
 *   outcome). The SAME lead appeared again as Current Lead right after Submit.
 *
 * Frontend (shipped — safety net only)
 *   app/dashboard/calling-data/page.tsx
 *     - Marks submitted lead completed/rescheduled locally
 *     - Prefers response.nextLead over response.lead
 *     - Blocks submitted id from Current Lead / re-pin for ~12s + on next refetch
 *   Backend must still be correct; FE guard should not be the only fix.
 *
 * =============================================================================
 * MUST — PATCH /dealers/me/calling-queue/:leadId/action
 * =============================================================================
 * (also aliases already used by FE: /dealers/me/lead-queue/:leadId/action)
 *
 * Body actions the FE sends on Submit:
 *   not_interested | called | rescheduled | follow_up   (+ callRemark, actionAt,
 *   nextFollowUpAt for rescheduled)
 * `start` is NOT a submit — it only sets in_progress.
 *
 * 1) Close the submitted lead in the SAME transaction before reading the queue:
 *      called / not_interested → status = 'completed'  (or your closed enum)
 *      rescheduled / follow_up  → status = 'rescheduled', next_follow_up_at set,
 *                                 assigned_dealer_id kept (do NOT leave in_progress)
 *    Clear any `in_progress` flag / current_call lock for this dealer + lead.
 *
 * 2) Response shape (always 200 on success):
 *      {
 *        "success": true,
 *        "lead": <submitted lead, status completed|rescheduled>,
 *        "nextLead": <DIFFERENT open lead or null>,
 *        "currentLead": <same as nextLead or null>,   // optional alias
 *        "counts": { pending, queued, scheduled, completed }
 *      }
 *    RULES:
 *      - nextLead.id MUST NOT equal the submitted leadId.
 *      - If no other open lead exists → nextLead: null (not the submitted lead).
 *      - Do NOT put the submitted lead in queue / leads / pendingLeads as open.
 *
 * 3) Next-lead selection (after step 1 committed)
 *      a) another open assigned/in_progress row for this dealer (id != submitted), else
 *      b) FCFS claim from pool (SKIP LOCKED), id != submitted
 *    Use the same allocator as GET /calling-queue/next but pass excludeLeadId.
 *
 * =============================================================================
 * MUST — GET /dealers/me/calling-queue/next  and  /current
 * =============================================================================
 *   findOpenAssignedToDealer MUST exclude:
 *      status IN ('completed','closed','done','rescheduled' with future follow-up)
 *   Never return a lead the dealer just submitted as `lead` / `nextLead` /
 *   `currentLead` unless it is due-reschedule (nextFollowUpAt <= now) and
 *   status = 'rescheduled' (callable again by product rule).
 *
 *   Optional query for race safety:
 *     GET .../next?excludeLeadId=<uuid>
 *     GET .../current?excludeLeadId=<uuid>
 *   FE may start sending excludeLeadId after Submit; backend should honor if present.
 *
 * =============================================================================
 * Copy-paste helpers
 * =============================================================================
 */

const CLOSED_STATUSES = new Set(["completed", "closed", "done"])

export function isLeadClosedForQueue(lead) {
  const st = String(lead?.status || "").trim().toLowerCase()
  if (CLOSED_STATUSES.has(st)) return true
  if (st === "rescheduled") {
    const at = lead?.next_follow_up_at || lead?.nextFollowUpAt
    const ms = at ? new Date(at).getTime() : NaN
    return !(Number.isFinite(ms) && ms <= Date.now())
  }
  return false
}

/**
 * Pseudocode for PATCH action handler (transaction):
 *
 *   BEGIN;
 *   UPDATE hr_leads SET
 *     status = CASE WHEN action IN ('rescheduled','follow_up') THEN 'rescheduled' ELSE 'completed' END,
 *     last_action = :action, call_remark = :callRemark, action_at = COALESCE(:actionAt, NOW()),
 *     next_follow_up_at = :nextFollowUpAt,
 *     updated_at = NOW()
 *   WHERE id = :leadId AND assigned_dealer_id = :dealerId;
 *   -- insert calling action history row
 *   COMMIT;
 *
 *   nextRow = findNextForDealer(dealerId, { excludeLeadId: leadId })
 *   return { success: true, lead: serialize(completed), nextLead: serialize(nextRow) }
 */

/*
 * SQL sketch — open lead for dealer (exclude submitted):
 *
 * SELECT * FROM hr_leads
 * WHERE assigned_dealer_id = :dealerId
 *   AND id <> :excludeLeadId
 *   AND LOWER(status) IN ('assigned','in_progress','queued','pending','created')
 * ORDER BY CASE WHEN LOWER(status)='in_progress' THEN 0 ELSE 1 END,
 *          COALESCE(assigned_at, queued_at, created_at) ASC
 * LIMIT 1;
 *
 * QA (implemented in inventorybackend — HANDOFF BE §100 / REQUIRED §CS)
 * [x] Submit Not Connected → PATCH 200; lead.status completed; nextLead.id != leadId
 * [x] Submit Connected / Interested → same
 * [x] Submit Decision pending (rescheduled) → lead.status rescheduled; nextLead != leadId
 * [x] Single lead left → nextLead null; GET /next returns no lead (not the submitted one)
 * [x] Immediate GET /next after PATCH never returns submitted lead as open
 * [x] Two quick submits do not re-open the first lead
 * [x] `start` still sets in_progress and returns that lead as lead/currentLead
 * [x] Restart API after deploy
 *
 * FE: app/dashboard/calling-data/page.tsx (finalizeSubmittedLeadAction, applyQueueResponse)
 * HANDOFF §89 · REQUIRED §CT · BACKEND_CALLING_QUEUE_CURRENT.ts
 */
