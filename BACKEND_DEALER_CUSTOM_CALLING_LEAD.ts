// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Dealer custom calling lead (manual / walk-in)  (Dec 3 / Dec 12 2026)
 * =============================================================================
 * Frontend (Dealer → Calling Data):
 *   "Create custom lead" opens a form (name, lead source, mobile, K number,
 *   city, state, address, note). On save, FE calls createCustomCallingLead and
 *   shows the new lead on Current Lead (assigned to the logged-in dealer).
 *
 * Preferred route:
 *   POST /api/dealers/me/calling-queue/custom-leads
 *
 * Aliases FE also tries:
 *   POST /api/dealers/me/calling-leads/custom
 *   POST /api/dealers/me/leads/custom
 *   POST /api/dealers/me/calling-queue/leads
 *
 * Auth: dealer JWT (same as calling-queue). Assign lead to req.dealer.id.
 *
 * Body:
 *   name          string  required
 *   mobile        string  required (10+ digits; normalize IN mobile)
 *   kNumber?      string
 *   city?         string
 *   state?        string
 *   address?      string
 *   customerNote? string
 *   altMobile?    string
 *   email?        string
 *   leadSource    required dropdown (FE sends leadSource + lead_source):
 *                   social_media | reference | deepcall | whatsapp_ads
 *                   labels: Social Media, Reference, DeepCall, Whats app ads
 *   sourceType    "custom" (FE sends sourceType + source_type)
 *                 Do NOT overwrite source_type with the dropdown. The dropdown
 *                 is lead_source. source_type stays custom.
 *
 * Behavior:
 *   1. Validate name + mobile + leadSource
 *   2. Insert calling_leads row:
 *        status = assigned
 *        assigned_dealer_id = current dealer
 *        source_type = 'custom'  (NOT social / google_sheet)
 *        lead_source = body.leadSource || body.lead_source
 *          one of: social_media | reference | deepcall | whatsapp_ads
 *        created_at / assigned_at = now
 *   3. Return the lead JSON in the same shape as GET calling-queue/current|next
 *      (id, name, mobile, kNumber, city, state, address, customerNote,
 *       assignedDealerId, status, sourceType, leadSource, lead_source, …)
 *
 * 200:
 *   { success: true, data: { lead: { … } } }
 *   or { lead: { … } } / { currentLead: { … } }
 *
 * 400: missing name/mobile, invalid mobile, missing or unknown leadSource
 * 409: optional duplicate mobile already assigned to this dealer (or return existing)
 *
 * curl:
 *   curl -s -X POST http://localhost:3050/api/dealers/me/calling-queue/custom-leads \
 *     -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
 *     -d '{"name":"Walk-in Customer","mobile":"9876543210","city":"Jaipur","sourceType":"custom","leadSource":"deepcall","lead_source":"deepcall"}'
 *
 * Checklist
 * [x] POST custom-leads creates assigned lead for JWT dealer
 * [x] source_type = custom (shows as Calling data, not Social)
 * [x] lead_source stored and echoed (social_media | reference | deepcall | whatsapp_ads)
 * [x] Social Media dropdown does NOT set source_type to social
 * [x] Appears on GET /dealers/me/calling-queue/current|next for that dealer, with leadSource
 * [ ] Admin Calling Reports can see later actions on this lead
 * [x] Restart API after deploy
 *
 * Code: controllers/callingLeadController.ts → createDealerCustomCallingLead
 *       utils/customCallingLeadSource.ts · models/CallingLead.ts
 *       routes/dealerRoutes.ts (preferred + 3 aliases)
 *
 * FE: lib/api.ts → dealers.createCustomCallingLead
 *     app/dashboard/calling-data/page.tsx
 * Mirror: create-quotation-flow/BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts
 * HANDOFF §82 / §117 · REQUIRED §CJ / §DJ (FE §105)
 * =============================================================================
 */

export {}
