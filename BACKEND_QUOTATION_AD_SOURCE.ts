// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Quotation Ad Source (Social vs Calling / normal)  (Dec 4 2026)
 * =============================================================================
 * Frontend (Admin → Quotation Filters → Ad Source):
 *   Filter values: all | social | normal
 *   FE currently infers “social / ad” by matching quotation → calling lead
 *   (leadId / mobile) against Google Sheet / HR social leads.
 *   Helper: lib/quotation-ad-source.ts
 *
 * Problem: without a durable field on the quotation, filter is best-effort
 * (misses if lead id not linked or social list not loaded).
 *
 * Backend must (preferred):
 *
 * 1. Persist on quotation (create / when linked from calling lead):
 *      leadSource / lead_source:  "social" | "calling" | "custom" | "direct" | …
 *      OR sourceType / source_type (same vocabulary as calling leads)
 *      OR nested lead: { id, sourceType, source_type }
 *
 * 2. Echo on GET /api/admin/quotations and GET /api/quotations/:id
 *    (camelCase first; snake alias OK):
 *      {
 *        "id": "QT-…",
 *        "leadId": "…",
 *        "lead_id": "…",
 *        "leadSource": "social",
 *        "lead_source": "social",
 *        "sourceType": "social",
 *        "source_type": "social",
 *        "lead": { "id": "…", "sourceType": "social", "source_type": "social" }
 *      }
 *
 * 3. When quotation is created from a calling lead:
 *    - Copy lead.source_type onto quotation.lead_source / source_type
 *    - Persist leadId / callingLeadId so FE can still join
 *
 * 4. Optional query filter (nice-to-have):
 *    GET /api/admin/quotations?adSource=social|normal|all
 *    (or leadSource=…) so FE does not page-filter client-side.
 *
 * Social detection rules (align with FE isSocialMediaCallingLead):
 *   source_type / sourceType in { social, social_media, meta, facebook, google,
 *   google_sheet, sheet, ads, … } OR lead flagged from HR sheet sync.
 *
 * Custom dealer walk-in leads (BACKEND_DEALER_CUSTOM_CALLING_LEAD):
 *   source_type = custom → Ad Source filter treats as **normal** (not social).
 *
 * Checklist
 * [x] New QT from social lead → GET echoes leadSource/sourceType = social
 * [x] New QT from calling / custom → not social
 * [x] Admin Ad Source = Social Media shows only social-linked quotations
 * [x] Admin Ad Source = Calling data / Normal excludes social
 *
 * FE: lib/quotation-ad-source.ts · app/dashboard/admin/page.tsx (filterAdSource)
 * Related: BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.md · §CJ custom lead
 * HANDOFF §84 · REQUIRED §CL
 * =============================================================================
 */

export {}
