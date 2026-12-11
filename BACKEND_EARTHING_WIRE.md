# Backend — Earthing wire brand + size on quotations

**Status: implemented (Dec 11 2026)** — HANDOFF §115 · REQUIRED §DH (FE §103)

**Frontend (live):** Quotation product form → **Earthing Wire**. Default brand **JMP**, default size **As per Set**. The user can pick Polycab (or any brand) and 2mm / 4mm / 6mm / any size. After they change it, that string is what create, update, and GET must keep.  
**FE code:** `components/product-selection-form.tsx` · `lib/quotation-api-payload.ts` · `lib/quotation-proposal-document.ts`  
**BE repo:** `inventorybackend` · table `quotation_products`

---

## Must ship

| # | Deliverable | Status |
|---|-------------|--------|
| **E1** | Columns `earthingWireSize` + `earthingWireBrand` (`STRING(100)`, nullable) | Done |
| **E2** | Create + update accept camelCase **and** snake_case | Done |
| **E3** | GET quotation returns both on `products` (camelCase + snake_case; defaults `JMP` / `As per Set` when null) | Done |
| **E4** | Free-text allowed (no cable-catalog enum check) | Done |
| **E5** | Update path persists the new string (e.g. `JMP` → `Polycab`, `As per Set` → `4mm`) | Done |
| **E6** | Do not rewrite `JMP` to `Polycab`, or a chosen size back to `As per Set` (including proposal PDF) | Done |
