// @ts-nocheck
/**
 * =============================================================================
 * BACKEND — Loan / Cash status text (Meter Installation Pending)  (Nov 28 2026)
 * =============================================================================
 * Deploy: inventorybackend — restart API after pull (bootstrap adds columns).
 * Source also in create-quotation-flow/BACKEND_METERING_LOAN_CASH_STATUS.ts
 *
 * UI
 *   Admin → Metering → Meter Installation Pending → Update
 *   Text fields: Loan status / Cash status (by payment type loan | cash | mix)
 *
 * API
 *   POST /api/metering/quotations/:id/details  (multipart)
 *   Fields: loanStatus | loan_status, cashStatus | cash_status
 *   Empty string clears; omit key to leave unchanged.
 *
 * Columns (quotations)
 *   "loanStatus" TEXT NULL
 *   "cashStatus" TEXT NULL
 *   Auto: sequelizeBootstrap ensureLoanCashStatusColumns
 *
 * Files
 *   models/Quotation.ts
 *   config/sequelizeBootstrap.ts
 *   controllers/workflowController.ts
 *   controllers/adminController.ts
 *   utils/installationPartialApi.ts
 *
 * Acceptance
 *   [ ] Restart API
 *   [ ] Save Loan/Cash status → reload persists
 *   [ ] Queue/list echoes loanStatus / cashStatus
 * =============================================================================
 */
