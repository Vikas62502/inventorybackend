# Backend changes handoff (May 2026)

**Single handoff doc for the API team.** Full specs: `BACKEND_CHANGES_REQUIRED.md` (§7.8–§7.9, dealer queue **§E.1 / §E.2** / §E–§H, §J, §M–§N, §X, §Y). **Quotation PDF (Jun 2026):** **§2.5** (`pdfCommercialSet`), **§2.7** (`updatedAt` / `validUntil` +7d, refetch before Download PDF). **Calling queue:** **§4.5.1** / **§E.1** (active lead until Submit); **§4.5.2** / **§E.2** (reschedule / Decision Pending — no 500). Reference contracts: `BACKEND_ADMIN_QUOTATION_STATUS.ts`, `BACKEND_INSTALLATION_RELEASE.md`, `BACKEND_CHANGES_DECIMAL_PRICE_KG_TO_PIECES.md`. Implementation: `controllers/callingLeadController.ts`, `controllers/quotationController.ts`, `controllers/productController.ts`, `controllers/visitController.ts`, `controllers/customerController.ts`, `utils/quotationProductPdfDisplay.ts`, `utils/quotationApiJson.ts`, `utils/productUnit.ts`, `utils/s3Service.ts`.

## Sprint checklist (copy for tracking)

| # | Priority | Area | Status | Handoff § |
|---|----------|------|--------|-----------|
| 1 | High | HR upload GET live counts | **Done** | §1 |
| 2 | High | PATCH calling action + remarks | **Done** | §4.1 |
| 3 | High | Queue GET tab buckets | **Done** | §4.4 |
| 4 | High | `start` without `nextLead` | **Done** | §4.5 |
| 4b | High | In-progress lead stays `currentLead` until Submit | **Done** | §4.5.1 / §E.1 |
| 4c | High | Reschedule / Decision Pending Submit (no 500) | **Done** | §4.5.2 / §E.2 |
| 5 | High | Claim on `start` / `LEAD_004` | **Done** | §3 |
| 6 | High | HR + Admin calling-actions GET | **Done** | §4.8 / §J |
| 7 | Medium | Customer note on lead PATCH | **Done** | §4.2 |
| 8 | Medium | `POST /customers` `notes` / `remarks` | **Done** | §4.3 |
| 9 | Medium | PDF panel range keys on products (not in validation) | **Done** | §2 |
| 10 | Medium | Quotation create stability | **Done** | §5 |
| 11 | High | Visitor complete visit (S3 + presigned URLs) | **Done** | §6 |
| 12 | High | Quotation documents PATCH + ZIP | **Done** | §7 |
| 13 | Medium | `meterBrand` combined label + `validUntil` +7d | **Done** | §2 |
| 14 | Medium | Dealer dashboard **Total Value** (approved only) | **Done** | §6 |
| 15 | High | HR Dealer Actions summary buckets (`statusText`) | **Done** | §7 / §J.1 |
| 16 | High | Dealer Customer Journey fields on `GET /quotations` | **Done** | §9 |
| 17 | Medium | HEIC/HEIF on multipart uploads | **Done** | §9 |
| 18 | Medium | Manual approve / file-login timestamps | **Done** | §10 |
| 19 | Medium | Admin dealers `includeInactive` + pagination | **Done** | §10 |
| 20 | Medium | Payment Management list fields (dealer, phases, dates) | **Done** | §12 |
| 21 | Medium | Admin Overview kW — `products` + `systemKw` on list | **Done** | §13 |
| 22 | High | Pricing tables GET + admin PUT (Aug 2026 FE seed, Waaree Topcon) | **Done** | §2.6.4 / `BACKEND_PRICING_TABLES.md` |
| 22b | Medium | Commercial PDF flag `pdfCommercialSet` | **Done** | §2.5 |
| 22c | Medium | Proposal PDF dates (`updatedAt`, `validUntil` +7d) | **Done** | §2.7 |
| 23 | High | Payment Management → Admin Installation release gate | **Done** | §17 |
| 24 | High | Inventory — decimal prices + `products.unit` + kg→pieces contract | **Done** | §18 |
| 25 | Medium | Admin Visitor Reports — `GET /api/admin/visits` | **Done** | §19 |
| 26 | High | Final confirmation document uploads | **Done** | §20 / §M |
| 27 | High | Quotations tab → Send to Metering | **Done** | §21 / §L.1 |
| 28 | High | Admin Overview → Product Needed (installation-pending brands) | **Done** | §13 / `BACKEND_ADMIN_PRODUCT_NEEDED.ts` |
| 29 | High | Inventory Tally import — `POST /products` without serials + clear errors | **Done** | §14 |
| 30 | High | Calling FCFS + `/current` never 500 + assign-unassigned (`active_cap` default) | **Done** | §15 / `BACKEND_ASSIGN_UNASSIGNED.ts` |
| 31 | High | Inventory Review & Dispatch — `dispatched_by_id` FK (Quotation Admin) | **Done** | §16 / `BACKEND_STOCK_REQUESTS_DISPATCHED_BY.ts` |
| 32 | High | Inventory Agent sale — `sales_created_by_fkey` | **Done** | §20 / `BACKEND_SALES_CREATED_BY.ts` |
| 33 | High | Inventory Agent sale — admin stock (not central) | **Done** | §21 / `BACKEND_SALES_ADMIN_STOCK.ts` |
| 34 | High | Inventory sale lines — persist/return qty + unit_price | **Done** | §22 / `BACKEND_SALES_LINE_ITEMS.ts` |
| 35 | High | Quotations — additional create + is_current / restore | **Done** | §23 / `BACKEND_QUOTATION_SYSTEM_HISTORY.ts` |
| 36 | High | Metering FILE STATUS — Pending / In Progress / Completed | **Done** | §24 / `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts` |
| 37 | High | Installation FILE STATUS — Pending / In Progress / Approved | **Done** | §25 / `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts` |
| 38 | High | Installation completion Multer — unexpected file fields | **Done** | §26 / `BACKEND_INSTALLATION_COMPLETION_MULTER.ts` |
| 39 | High | Metering dual track — Bank process + installer auth | **Done** | §17 / `BACKEND_METERING_DUAL_TRACK.md` |
| 40 | High | Document Submission — Property Documents PDF optional | **Done** | §18 / `BACKEND_PROPERTY_DOCUMENT_OPTIONAL.md` |
| 41 | High | Non-DCR 80kW set — Renew Energy / Waaree / Adani | **Done** | §19 / `BACKEND_NON_DCR_80KW.md` |
| 42 | High | Crompton DCR set — Premier Energy 600–610W + Crompton 3.6kW | **Done** | §27 / `BACKEND_CROMPTON_DCR_SET.md` |
| 43 | High | Cash + loan amounts on approve + GET echo | **Done** | §28 / `BACKEND_CASH_LOAN_AMOUNTS.md` |
| 44 | High | Installation completion upload from pending_installer | **Done** | §29 / `BACKEND_INSTALLATION_UPLOAD_STATE.ts` |
| 45 | High | Account Management siteCost (DB-only, no localStorage) + AM installment cap | **Done** | §30–§31 / `BACKEND_ACCOUNT_PAYMENT_MANAGEMENT.md` |
| 46 | High | Dealer Payments tab (read-only approved list + payment fields) | **Done** | §32 / `BACKEND_DEALER_PAYMENTS.md` |
| 47 | High | HR Manage dealers — replace pool + active_cap assign (1/dealer) | **Done** | §15-D / `BACKEND_MANAGE_DEALERS.md` |
| 48 | High | Admin Users tab — `access[]` CRUD + login JWT (A–E) | **Done** | `BACKEND_USER_ACCESS.md` |
| 49 | High | Multi-access guards — Quotation/Visitor even if role is `hr` (F–G) | **Done** | `BACKEND_USER_ACCESS.md` §F–§G |
| 50 | High | Unified Users create/edit + city persist/`?cities=` (H–I) | **Done** | `BACKEND_UNIFIED_USERS_AND_CITY_FILTER.md` |
| 51 | High | Visit dropdown = Visitor-checkbox users (e.g. Saurav/`aman4119`); single assign; Transfer on Assign form + visit cards | **Done** | `BACKEND_VISIT_TRANSFER.md` |
| 52 | High | Dealer/visitor lists from Admin checkboxes — quotation union (HR/Jagdish) + visitor union (visits/Saurav) | **Done** | `BACKEND_ACCESS_BASED_LISTS.md` |
| 53 | High | Non-DCR Waaree 125kW @ ₹35,62,500 + catalog 125kW / 705W | **Done** | `BACKEND_NON_DCR_125KW_WAAREE.md` |
| 54 | High | Customer Journey — calling history + `callingLeadId` | **Done** | §33 / `BACKEND_CUSTOMER_JOURNEY.ts` / §AE |
| 55 | High | Meter document public view link (Metering Details) | **Done** | §34 / `BACKEND_METER_DOCUMENT_PUBLIC_URL.ts` / §AF |
| 56 | High | Customer Journey bulk calling-actions ISO `actionAt` + mobile join | **Done** | §35 / `BACKEND_CUSTOMER_JOURNEY.ts` / §AG |
| 57 | High | Admin Installation Revert (approved → pending_installer) | **Done** | §36 / `BACKEND_INSTALLATION_REVERT.ts` / §AH |
| 58 | High | Calling Reports exact Total Calls by `action_at` date | **Done** | §37 / `BACKEND_CALLING_REPORTS_COUNTS.ts` / §AI |
| 59 | High | Google Maps proxy (reverse-geocode + static map) | **Done** | §38 / `BACKEND_GOOGLE_MAPS_PROXY.ts` / maps proxy |
| 60 | High | User office location + workflow field permissions | **Done** | §39 / `BACKEND_USER_FIELD_PERMISSIONS.ts` / §AL |
| 61 | High | Retrieve from Metering (Meter Pending → installer_approved) | **Done** | §40 / `BACKEND_RETRIEVE_FROM_METERING.ts` / §AN |
| 62 | High | Retrieve from Installation (undo Send to Installer) | **Done** | §41 / `BACKEND_RETRIEVE_FROM_INSTALLATION.ts` / §AM |
| 63 | High | Google Sheets → HR Social Media leads | **Done** | §42 / `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` / §AO |
| 64 | High | Social Media sheet socket (`calling:uploads-updated` → stream:hr + dealers) | **Done** | §42 / REQUIRED §AP |
| 65 | High | Google Sheet write-back (Assigned Dealer + calling status) | **Done** | §42 / REQUIRED §AQ / `utils/hrSheetWriteBack.ts` |
| 66 | High | Admin Users — Update 403 + Active-only + read/write | **Done** | §46 / REQUIRED §AR / `BACKEND_USER_ACCESS.ts` |
| 67 | High | Admin Users — Address save + echo on Edit | **Done** | §47 / REQUIRED §AS / `normalizeDealerAddress` |
| 68 | High | Calling queue priority — in_progress → Social Media | **Done** | §4.5.3 / REQUIRED §AT / `BACKEND_CALLING_QUEUE_CURRENT.ts` |
| 69 | High | Update User Zod — `visitor_reports` + `calling_reports` | **Done** | §46 / REQUIRED §AU / `ACCESS_KEYS` |
| 70 | High | Field access round-trip — `moduleFieldPermissions` | **Done** | §46 / REQUIRED §AV / `publicDealerForApi` |
| 71 | High | Workspace report cards — login echo report keys | **Done** | §46 / REQUIRED §AW |
| 72 | High | Calling/Visitor Reports API auth (`AUTH_004`) | **Done** | §46 / REQUIRED §AX / `requireAnyAccess` |
| 73 | High | Dealer Call Analytics live (`calling:actions-updated`) | **Done** | §48 / REQUIRED §AY |
| 74 | High | Sheet auto-sync cron every **30 min** | **Done** | §48 / REQUIRED §AZ / `sheetAutoSyncCron` |
| 75 | High | PDF panel range clear on uncheck (INA / Waaree) | **Done** | §48.3 / REQUIRED §BA (FE HANDOFF §48) |
| 76 | High | Final settlement → PostgreSQL — gap-only `d`, absolute SET, Completed survives refresh, Revert | **Done** | §49 / REQUIRED §BB |
| 77 | High | Admin Banking list GET — installments + loanRemaining for client-side hide | **Done** | §50 / dual-track §B |
| 78 | High | Admin Banking Filters — Installation Approved (FE-only) | **Done** | §52 / dual-track §B |
| 79 | High | Admin Banking access key `banking` + field permissions | **Done** | §53 / `BACKEND_USER_ACCESS.ts` / field perms |
| 80 | High | Subvendors + office-inside ledger (DB, not localStorage) | **Done** | §54 / REQUIRED §BD / `BACKEND_SUBVENDORS.ts` |
| 81 | Medium | Subvendor profit ratio on create/edit | **Done** | §55 / REQUIRED §BE / `BACKEND_SUBVENDORS.ts` |
| 82 | High | Accept ACDB/DCDB `As per the set` (Tata save 400) + `VAL_PRODUCT` | **Done** | §56 / REQUIRED §BF / `BACKEND_QUOTATION_ACDB_LITHIUM.ts` |
| 83 | Medium | Persist include lithium battery on quotation products | **Done** | §56 / REQUIRED §BG / `BACKEND_QUOTATION_ACDB_LITHIUM.ts` |
| 84 | Medium | Structure type `Mono rail` (catalog, validation, GI pricing) | **Done** | §57 / REQUIRED §BH / `BACKEND_QUOTATION_MONO_REAL.ts` |
| 85 | High | PDF range extra panel (8 → 9) — persist qty, no clamp | **Done** (verified) | §58 / REQUIRED §BI / `BACKEND_QUOTATION_EXTRA_PANEL.ts` |
| 86 | Medium | Subvendor file cost per kW + leaser paid / remaining | **Done** | §59 / REQUIRED §BJ / `BACKEND_SUBVENDORS.ts` |
| 87 | High | Dealer leaser payments table + GET/PUT routes | **Done** | §60 / REQUIRED §BK / `BACKEND_SUBVENDOR_LEASER.ts` |
| 88 | Medium | Office Inside Excel — nested dealer (mobile / phone) + install / meter dates | **Done** | §61 / REQUIRED §BL / `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts` |
| 89 | High | Office Inside "Collected by" — phase destination / kind / self + Chairbord split + TEXT leaser ids | **Done** | §62 / REQUIRED §BM / `BACKEND_COLLECT_SELF_LEASER.ts` |
| 90 | High | Crompton set inverter 3kW / 5kW (no 3.6kW requirement) | **Done** | §63 / REQUIRED §BN / `BACKEND_CROMPTON_DCR_SET.md` |
| 91 | Medium | Office Inside table `siteCost` (PI + others) vs ledger vendor `costOfSite` (PI + file + GST + others) | **Done** (verified) | §64 / REQUIRED §BO / `BACKEND_SUBVENDOR_LEASER.ts` |
| 92 | High | Google Sheets credential errors: MISSING (503) vs INVALID / 403 / API (500) | **Done** | §65 / REQUIRED §BP / `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` |
| 93 | High | Dealer leaser date = installment Due Date; dates echoed `YYYY-MM-DD` | **Done** | §66 / REQUIRED §BQ / `BACKEND_SUBVENDOR_LEASER.ts` |
| 94 | High | Calling Data tabs overlap (Scheduled ⊂ Connected, Dialled incl. scheduled) + 3-outcome PATCH | **Done** | §67 / REQUIRED §BR / `BACKEND_CALLING_DATA_TABS.ts` |
| 95 | High | Calling actions echo Social Media vs Calling data source (snapshot at PATCH) | **Done** | §68 / REQUIRED §BS / `BACKEND_CALLING_SOCIAL_SOURCE.ts` |
| 96 | Medium | Calling Reports list filter `source` / `connection` / `search`; cards unchanged | **Done** | §69 / REQUIRED §BT / `BACKEND_CALLING_SOCIAL_SOURCE.ts` |
| 97 | High | Installment Collect = Other (office subvendor) + `collectVendorId` persist / echo | **Done** | §70 / REQUIRED §BU / `BACKEND_COLLECT_SELF_LEASER.ts` |
| 98 | High | Calling PATCH persists Final Decision + 2nd Call Response; sheet write-back | **Done** | §71 / REQUIRED §BV / `BACKEND_CALLING_DATA_TABS.ts` |
| 99 | High | Meta form email + Q&A on Current Lead (email / formAnswers / raw) | **Done** | §72 / REQUIRED §BW / `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` |
| 100 | High | Office Outside separate dataset (not quotations) + slip + ledger | **Done** | §73 / REQUIRED §BX / `BACKEND_OFFICE_OUTSIDE.ts` |
| 101 | High | OO installments, GST/cost ledger, sent-list, outside leaser | **Done** | §74 / REQUIRED §BX / `BACKEND_OFFICE_OUTSIDE.ts` |
| 102 | High | OO one customer = one row (mobile unique, POST upsert, live GET) | **Done** | §75 / REQUIRED §BX / `BACKEND_OFFICE_OUTSIDE.ts` |
| 103 | High | OO Send to Accounts: persist vendor, UUID/:id, sent list | **Done** | §76 / REQUIRED §BX / `BACKEND_OFFICE_OUTSIDE.ts` |
| 104 | High | OO Revert / retrieve-from-accounts (null sentToAccountsAt) | **Done** | §77 / REQUIRED §BX / `BACKEND_OFFICE_OUTSIDE.ts` |
| 105 | High | Sheet CREATED ≠ calling status; assign-created + queue echo | **Done** | §78 / REQUIRED §AO / `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` |
| 106 | High | OO amount / loanAmount persist on record + ledger | **Done** | §79 / REQUIRED §BX / `BACKEND_OFFICE_OUTSIDE.ts` |
| 107 | High | OO Accounts → Vendor Outside hop (`sent_to_outside_at`) | **Done** | §80 / REQUIRED §BX / `BACKEND_OFFICE_OUTSIDE.ts` |
| 108 | High | Vendor Outside bills persist (GET/PUT `/admin/subvendors/:id/bills`) | **Done** | §81 / REQUIRED §BX / `BACKEND_SUBVENDOR_BILLS.ts` |
| 109 | High | Vendor Office / Outside Paid = SUM(installment paidAmount) | **Done** | §82 / REQUIRED §BX / `BACKEND_INSTALLMENT_REPLACE.ts` |
| 110 | High | Vendor Outside bill ₹0 → GST / profit / remaining ₹0 | **Done** | §83 / REQUIRED §CB / `BACKEND_SUBVENDOR_LEASER.ts` |
| 111 | High | Jaipur/Ajmer sheet + 10-min pull + 2-hour write-back (plain status_text) | **Done** | §84 / REQUIRED §CC / `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` |
| 112 | High | Accounts Proposal persisted on admin approve | **Done** | §85 / REQUIRED §CD / `BACKEND_APPROVE_PROPOSAL.ts` |
| 113 | High | Bank fees persist on payment-details (DB not localStorage) | **Done** (see also §116 / §DI Dec 12 Submit fix) | §86 / REQUIRED §CE / FE §70 / §BX / `BACKEND_BANK_FEES.ts` |
| 114 | High | Approve 400 even when Proposal amount is filled | **Done** | §87 / REQUIRED §CF / FE §71 / §BY / `BACKEND_APPROVE_PROPOSAL_FIX.ts` |
| 115 | High | Dealer Payments: all approved files incl. settled | **Done** | §88 / REQUIRED §CG / FE §74 / §CB / `BACKEND_DEALER_PAYMENTS_ALL.ts` |
| 116 | High | Status timeline OTP approver name (Kamlesh / Sunil / HR) | **Done** | §89 / REQUIRED §CH / FE §75 / §CC / `BACKEND_STATUS_TIMELINE_OTP_APPROVER.ts` |
| 117 | High | Dealer Payments remaining must match Accounts (subtotal − discount − fees − paid) | **Done** | §90 / REQUIRED §CI / FE §76 / §CD / `BACKEND_DEALER_PAYMENTS_REMAINING.ts` |
| 118 | High | Proposal PDF uses system Chrome (PUPPETEER_EXECUTABLE_PATH) | **Done** | §91 / REQUIRED §CJ / FE §77 / §CE / `BACKEND_PROPOSAL_PDF_CHROME.ts` |
| 119 | High | Dealer create/revise is_current + restore-current | **Done** | §92 / REQUIRED §CK / FE §78 / §CF / `BACKEND_DEALER_CURRENT_QUOTATION.ts` |
| 120 | High | File login unlock OTP — Already Login / Loggined → Not set / Pending | **Done** | §93 / REQUIRED §CL / FE §81 / §CI / `BACKEND_FILE_LOGIN_UNLOCK_OTP.ts` |
| 121 | High | Dealer custom calling lead (walk-in / manual) | **Done** | §94 / REQUIRED §CM / FE §82 / §CJ / `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts` |
| 122 | High | Calling Reports include approved/completed quotations | **Done** | §95 / REQUIRED §CN / FE §83 / §CK / `BACKEND_CALLING_REPORTS_APPROVED.ts` |
| 123 | High | Quotation Ad Source (social / normal) persist + filter | **Done** | §96 / REQUIRED §CO / FE §84 / §CL / `BACKEND_QUOTATION_AD_SOURCE.ts` |
| 124 | High | ACDB/DCDB catalog Havells+Elmex / Elmex (+ Havells alias) | **Done** | §97 / REQUIRED §CP / FE §85 / §CN / `BACKEND_ACDB_DCDB_CATALOG.ts` |
| 125 | High | Admin load performance — lean lists + pagination | **Done** | §98 / REQUIRED §CQ / FE §86 / §CQ / `BACKEND_ADMIN_LOAD_PERF.ts` |
| 126 | High | Subvendor fileCostPerKw allow explicit 0 | **Done** | §99 / REQUIRED §CR / FE §87 / §CR / `BACKEND_FILE_COST_ZERO.ts` |
| 127 | High | Calling Submit returns a DIFFERENT next lead; queue excludes closed | **Done** | §100 / REQUIRED §CS / FE §89 / §CT / `BACKEND_CALLING_SUBMIT_NEXT_LEAD.ts` |
| 128 | High | Metering step OTP (`metering_step`) to assigned person | **Done** (stage-endpoint gate optional, not enforced) | §101 / REQUIRED §CT / FE §90 / §CU / `BACKEND_METERING_STEP_OTP.ts` |
| 129 | High | Visitor visit-action OTP (`visit_action`, per-visit key) | **Done** (stage gate optional, not enforced) | §102 / REQUIRED §CU / FE §91 / §CV / `BACKEND_VISIT_ACTION_OTP.ts` |
| 130 | High | Installation submit OTP (`installation_submit`) + `GET /approval-otp/assignees` | **Done** (completion gate optional, not enforced) | §103 / REQUIRED §CV / FE §92 / §CW / `BACKEND_INSTALLATION_SUBMIT_OTP.ts` |
| 131 | High | Step OTP timeline: store `stepLabel`, history table, echo `stepOtpVerifications[]` | **Done** | §104 / REQUIRED §CW / FE §93 / §CX / `BACKEND_STEP_OTP_TIMELINE.ts` |
| 132 | High | Account PI upload: full list on POST + echo on quotation reads; wider write access | **Done** | §105 / REQUIRED §CX / `BACKEND_ACCOUNT_PI_UPLOAD.md` |
| 133 | High | Site-addition expenses: dealer/visitor/installation/metering/final stages, submit + Accounts verify, echo, pending-only | **Done** | §106 / REQUIRED §CY / FE §94 / `BACKEND_SITE_ADDITION_EXPENSES.ts` |
| 134 | High | Vendor leaser Debit/Credit (`entry_type`); leaser_paid = Debit − Credit | **Done** | §107 / REQUIRED §CZ / FE §95 / `BACKEND_SUBVENDOR_LEASER.ts` |
| 135 | High | Office Outside unique Quotation ID `OO-XXXXXXXX` (STRING PK, create + backfill) | **Done** | §108 / REQUIRED §DA / FE §96 / `BACKEND_OFFICE_OUTSIDE.ts` |
| 136 | High | Office Outside Accounts PI upload on OO id (`pi_upload_urls`, S3 `office-outside-pi/…`) | **Done** | §109 / REQUIRED §DB / FE §97 / `BACKEND_OFFICE_OUTSIDE.ts` |
| 137 | High | Accounts Cost of site / Profit unlock OTP (`accounts_profit_unlock`, sentinel `ACCOUNTS-SITE-PROFIT`) | **Done** | §110 / REQUIRED §DC / FE §98 / `BACKEND_ACCOUNTS_PROFIT_UNLOCK_OTP.ts` |
| 138 | High | Accounts PI Upload tab: list echoes + lean `pi-upload-queue` (sent-to-installer ∪ sent-to-outside) | **Done** | §111 / REQUIRED §DD / FE §99 / `BACKEND_ACCOUNTS_PI_UPLOAD_TAB.ts` |
| 139 | High | Admin Completion details: openable rowDiagramImage + geotagImage (distinct from images[]) | **Done** | §112 / REQUIRED §DE / FE §100 / `BACKEND_VISIT_COMPLETION_MEDIA_OPEN.ts` |
| 140 | High | Bank fees must save on Submit (persist + GET echo; no localStorage) | **Done** | §116 / REQUIRED §DI / FE §104 / §DI / `BACKEND_BANK_FEES.ts` |
| 141 | High | Custom calling lead source dropdown (`lead_source` column) | **Done** | §117 / REQUIRED §DJ / FE §105 / §DJ / `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts` |
| 142 | High | Customer Journey complete flow (filters + stage fields) | **Done** | §118 / REQUIRED §DK / FE §106 / §DK / `BACKEND_CUSTOMER_JOURNEY.ts` |
| 143 | High | Customer Journey approved only + calling history search | **Done** | §119 / REQUIRED §DL / FE §107 / §DL / `BACKEND_CUSTOMER_JOURNEY.ts` |
| 144 | High | Accounts Vendor expenses / Office expenses tabs + ledger Others | **Done** | §120 / REQUIRED §DM / FE §108 / §DM / `BACKEND_DEALER_OFFICE_OTHER_EXPENSES.ts` · `BACKEND_SITE_ADDITION_EXPENSES.ts` · `BACKEND_SUBVENDORS.ts` |
| 145 | High | Users access stays after reload (Quotations, PI Upload) | **Done** | §121 / REQUIRED §DN / FE §109 / §DN / `BACKEND_USER_ACCESS.ts` |
| 146 | High | PI Upload Uploaded tab + Send to uploaded (persist flag) | **Done** | §122 / REQUIRED §DO / FE §110 / §DO / `BACKEND_ACCOUNTS_PI_UPLOAD_TAB.ts` |
| 147 | High | IFSC saved as typed (no ^[A-Z]{4}0…$ reject on approve / file login) | **Done** | §123 / REQUIRED §DP / FE §111 / §DP / `BACKEND_ADMIN_QUOTATION_STATUS.ts` |
| 148 | High | Customer Journey: calling-actions + lead search by phone **or** name; `altMobile`; `callingLeadId` echo | **Done** | §124 / REQUIRED §DQ / FE §112 / `BACKEND_CUSTOMER_JOURNEY.ts` |
| 140 | High | HR Assign Leads CSV: parse dealerIds[], resolve dealer_/UUID/users.id/username, Contact No. aliases | **Done** | §113 / REQUIRED §DF / FE §101 / `BACKEND_HR_ASSIGN_LEADS_CSV.ts` |
| 141 | High | Dealer Office Other expense (`office_inside` check, submit, Accounts verify, quotation GET echo) | **Done** | §114 / REQUIRED §DG / FE §102 / `BACKEND_DEALER_OFFICE_OTHER_EXPENSES.ts` |
| 142 | Medium | Earthing wire brand (`JMP`) + size (`As per Set`) on quotations: store exact string, echo camel+snake, no JMP→Polycab rewrite | **Done** | §115 / REQUIRED §DH / FE §103 / `BACKEND_EARTHING_WIRE.md` |

**Deploy before QA:**

```bash
yarn migrate
```

| Migration | Purpose |
|-----------|---------|
| `20260519120000-add-pdf-display-flags-to-quotation-products.js` | Legacy booleans (old quotations) |
| `20260521120000-add-pdf-panel-range-keys-to-quotation-products.js` | `pdfPanelRangeKey`, `pdfDcrPanelRangeKey`, `pdfNonDcrPanelRangeKey` |
| `20260520120000-add-notes-to-customers.js` | `customers.notes` for calling → quotation prefill |
| `database/migrations/add_system_kw_to_quotations.sql` (or bootstrap) | `quotations.system_kw` for admin kW + list `systemKw` |
| `20260415100000-add-installation-release-fields-to-quotations.js` | `installationReadyForInstaller`, `installationReleasedAt` (bootstrap also ensures) |
| `20260605120000-add-unit-column-to-products.js` | `products.unit` for stock display (Meters, Quantity, Pieces; bootstrap also ensures) |
| `20260606120000-ensure-calling-remark-text-columns.js` | `callRemark` TEXT on assignments + action history (§E.2) |
| `20260725120000-bank-process-done.js` | `bankProcessDone` / `bankProcessDoneAt` for Metering dual track (§17) |
| `20260924120000-add-bank-process-detail-fields.js` | Admin Banking assigned person / remarks / location / document names (§17 / dual-track §B) |
| `20260803120000-add-loan-cash-amount-to-quotations.js` | `loan_amount` / `cash_amount` for Cash + loan approve (§28) |
| `20260806120000-add-site-cost-to-quotations.js` | `site_cost` for Account Management Cost of site (§30) |
| `20260808120000-seed-pricing-tables-aug-2026.js` | Seed Aug 2026 FE pricing catalog into `system_config.pricing_tables` (§2.6.4) |
| `20260817160000-add-non-dcr-waaree-125kw-pricing.js` | Merge Non-DCR Waaree 125kW @ ₹35,62,500 + catalog `125kW` / `705W` |
| `20260821160000-add-calling-lead-id-to-quotations.js` | `quotations.calling_lead_id` for Customer Journey (§33 / §AE) |
| `20260831160000-add-office-location-and-module-field-permissions.js` | `officeLocation` + `moduleFieldPermissions` on users; quotation office scope (§39 / §AL) |
| `20260916120000-add-settlement-remarks-to-quotations.js` | Settlement columns + `finalSettlementRemarks` (§BB / §49) |
| `20260916140000-heal-settled-remaining-zero.js` | Heal applied=true rows → `remainingAmount=0` + `paymentStatus=completed` |
| `20261031150000-add-bank-fees-to-quotations-and-office-outside.js` | `quotations.bank_fees` + `office_outside_records.bank_fees` (§86 / FE §70) |

After migrate, optional backfill: `npx ts-node scripts/backfill-system-kw.ts`

Optional: `TZ=Asia/Kolkata` if weekly HR reports must match SPA Mon–Sun in IST.

**Not required on backend:** logout console noise (frontend); dealer analytics date filter (client-side on queue `recentActions`); **Payment Management installment-count filter** (client-side on loaded `phases` — see §12); account-management hooks / infinite scroll (see §14).

### Backend ticket checklist (Account Management + Admin Overview)

| Item | Status |
|------|--------|
| Approved list: `dealerId`, `dealer_id`, `dealer`, payment fields, full `installments` / `paymentPhases` | ✅ `getQuotations` |
| `statusApprovedAt`, `fileLoginAt` on approved rows | ✅ `quotationAdminMetadataFields` |
| `statusApprovedAt` set on approve transition | ✅ `PATCH /api/admin/quotations/:id/status` |
| Admin list: `products` / `quotationProduct` + `systemKw` | ✅ `quotationProductListApiFields` |
| PATCH payment phases → next GET shows updated phase array | ✅ `updateQuotationPaymentDetails` + `fetchPaymentPhasesByQuotationIds` |
| **Installment remove persists** (`replaceInstallments` / `PUT /installments` deletes orphans) | ✅ `utils/quotationPaymentPhases.ts` — see `BACKEND_INSTALLMENT_REPLACE.ts` |
| **Payment Excel journey columns** (`installationStatus`, metering fields on approved list) | ✅ `utils/paymentExcelJourneyStatus.ts` — see `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts` |
| **Final Settlement** (remaining → `discountAmount`; `POST /final-settlement` atomic; status-only payment-details; persisted `finalSettlementApplied`) | ✅ `BACKEND_FINAL_SETTLEMENT.md` + `BACKEND_FINAL_SETTLEMENT.ts` / §AD |
| **Super Admin quotation login + inventory JWT** (`role: super-admin` shared token) | ✅ `utils/inventoryRole.ts` — see `BACKEND_SUPER_ADMIN_QUOTATION_LOGIN.ts` / §AD |
| **Admin Product Needed** (`GET /admin/product-needed?scope=installation_pending` + brand aggregates) | ✅ `controllers/adminController.ts` → `getAdminProductNeeded` — see **§13** / `BACKEND_ADMIN_PRODUCT_NEEDED.ts` |
| **Tally Purchase import** (`POST /products` without serials; attach serials on PUT) | ✅ `controllers/productController.ts` — see **§14** |
| `?dealerId=` / `?installmentCount=` on approved list | ❌ Optional |
| `GET /admin/overview/dealer-stats` | ❌ Optional |
| Persist `system_kw` column on create/update | ✅ `persistQuotationSystemKw` + migration |

---

## 1. HR uploaded leads — live counts (§7.8)

**Status: implemented**

| Method | Path | Notes |
|--------|------|--------|
| `GET` | `/api/hr/leads/uploads` | Live `assignedCount`, `unassignedCount`, `completedCount` (SQL, not upload-time `assigned`) |
| `GET` | `/api/hr/leads/uploads/:uploadId` | Full-batch counts + paginated rows with assignee fields; optional `?mobile=` / `q` / `search` |
| `GET` | `/api/hr/leads/search?mobile=` | Global mobile search across all uploads (`q` / `search` aliases); see `getHrLeadsSearchByMobile` |
| `POST` | `/api/hr/leads/upload-csv` | `assignedAtUpload` / `queuedAtUpload` only on POST |

**Invariant:** `assignedCount + unassignedCount + completedCount === leadCount`  
(`leadCount` may be lower than CSV `rowCount` when duplicates were skipped.)

**Bucket rules (Jul 2026):**
- `rowCount` / `uploadedRowCount` — CSV rows parsed at upload (e.g. 2600 for “2401 to 5K”, not 5000)
- `leadCount` / `createdCount` — leads created in DB
- `skippedDuplicate` — duplicate/invalid CSV rows not created as leads
- `assignedCount` — only open callable work: `assigned` / `in_progress` / `active` / dealer-owned `queued`
- `completedCount` — `completed` / `done` / `closed` **and** `rescheduled` (follow-ups are not “Assigned”)
- `unassignedCount` — residual on leads (pool / no assignee)

**QA:** Upload 1000, 3 at upload → GET `assignedCount: 3`, `unassignedCount: 997`; modal queued rows match header. Batch with only completed + rescheduled → `assignedCount: 0`, `unassignedCount: 0`. File “2401 to 5K” → `rowCount: 2600`, `leadCount: 2407`, `skippedDuplicate: 193`.

---

## 2. Quotation PDF display — panel range keys (§X, May 2026 update)

**Status: implemented** — run `yarn migrate` (includes range-key columns).

### No backend change needed (frontend-only)

| Area | Why |
|------|-----|
| Inverter dropdown (Goodwe, Vsole, Xwatt, Saatvik, …) | Still `products.inverterBrand` string from catalog |
| Combined labels (`Vsole/Xwatt/Saatvik`, `Vsole/Xwatt`) | Same field — allowed extra strings (see below) |
| Removed `pdfUseInverterBrandOptions` checkbox | PDF uses `inverterBrand` directly; flag not sent on new quotes |
| Pricing / subsidies / system size | Unchanged — PDF fields must not affect calculations |

### New optional fields on `products` JSON (persist + echo)

| Field | When set |
|-------|----------|
| `pdfPanelRangeKey` | DCR / Non-DCR / single panel line |
| `pdfDcrPanelRangeKey` | BOTH — DCR line |
| `pdfNonDcrPanelRangeKey` | BOTH — Non-DCR line |

**Allowed values:** `waaree_540_560_bifacial`, `waaree_580_700_bifacial_topcon`, **`waaree_580_620`** (legacy alias **`waaree_580_630`** → maps to `waaree_580_620` on save), `adani_540_580_bifacial`, `adani_610_625_bifacial_topcon`, **`adani_600_630`**, `premier_600_625_bifacial_topcon`, **`tata_530_570`** (`530W - 570W`, Tata DCR packages only), **`ina_500_600_bifacial`** (`500W - 600W`, INA DCR), **`renew_energy_600_630`** (`600W - 630W`, Non-DCR 80kW Renew Energy), **`premier_energy_600_610`** (`600W - 610W Topcon Bifacial`, Crompton DCR set — §27). Unknown keys stored as `null`.

**PDF display (client-generated; keys must round-trip on GET):**

- When a range key is set, panel line uses the **range label** (e.g. `530W - 570W` for `tata_530_570`), not generic “As per the set” for panels.
- **Tata DCR** (`panelBrand` = `Tata`, `systemType` = `dcr`) + `tata_530_570`: inverter line on PDF is **“As per the set”** even if DB stores catalog placeholders (`Vsole/Xwatt`, `5kW`).
- TOPCon note on PDF only when range key contains `topcon` (e.g. `adani_610_625_bifacial_topcon`).

**Clear on uncheck (critical):** `PATCH …/products` uses `buildQuotationProductPdfPersistFieldsForUpdate` — only overwrites PDF columns **present in the body**. Explicit `""`, `null`, or `false` clears DB values; omitted keys are left unchanged (no accidental wipe on partial PATCH). **§BA / FE HANDOFF §48:** empty key (or `pdfUsePanelSizeRange: false`) must clear a prior INA/Waaree range — explicit clear on either camel or snake wins (no `??` resurrect).

**Snake_case aliases:** `pdf_panel_range_key`, `pdf_dcr_panel_range_key`, `pdf_non_dcr_panel_range_key`.

**Endpoints:** `POST /api/quotations`, `PATCH /api/quotations/{id}/products`, `GET` list/detail — same as before.

**Deprecated (legacy quotations only):** `pdfUsePanelSizeRange` / `pdf_use_panel_size_range` — still stored/echoed; frontend maps to a default range when loading old data. `pdfUseInverterBrandOptions` — ignore on new quotes.

**Example:**

```json
{
  "panelBrand": "Adani",
  "panelSize": "610W",
  "panelQuantity": 0,
  "inverterBrand": "Vsole/Xwatt/Saatvik",
  "pdfPanelRangeKey": "adani_610_625_bifacial_topcon"
}
```

**Validation tweaks:**

- `panelQuantity` / `dcrPanelQuantity` / `nonDcrPanelQuantity` may be **0** (nonnegative) when a range key is used for PDF-only rows.
- `inverterBrand` catalog check allows **`Vsole/Xwatt/Saatvik`**, **`Vsole/Xwatt`**, and **`Crompton`** (Crompton DCR set — §27) in addition to catalog brands.
- `meterBrand` catalog check allows **`L&T/HPL/Genus/Secure`** in addition to catalog brands.
- Range keys are **not** passed into `validateProductSelection` or `calculatePricing`.
- **`validUntil`** on create defaults to **`createdAt + 7 days`** (was 5). Recomputed on products/pricing PATCH — see **§2.7**.

**Server PDFs:** use `utils/quotationProductPdfDisplay.ts` (`PDF_PANEL_RANGE_KEYS`, `extractPdfPanelRangeKeysFromProducts`).

**Frontend flow:** create may omit PDF keys on POST; follow-up `PATCH …/products` with range keys — backend must accept that PATCH (this implementation).

**Pricing tables (required):** `GET` + admin `PUT /api/quotations/pricing-tables` — Aug 2026 FE seed in `system_config.pricing_tables` (`BACKEND_PRICING_TABLES_SEED.json`, HANDOFF **§2.6.4**). Empty DB falls back to that seed (incl. **Waaree Topcon**).

**New quotes:** frontend is **DCR-only**; legacy rows may remain `non-dcr` / `both`. **GET is source of truth** for `pdf_panel_range_key` after save (not browser `localStorage`).

### 2.5 Commercial PDF flag — `pdfCommercialSet` (Jun 2026)

**Status: implemented** — migration `20260607120000-add-pdf-commercial-set-to-quotation-products.js`. Checkbox state **persists after reload** when GET returns the flag on `products`.

**What changes:** When **Commercial project** is checked, subsidy content is omitted from the proposal PDF **Terms & Conditions (page 3)** only. **Pricing in the app is unchanged** — `centralSubsidy` / `stateSubsidy` stay in DB; this is PDF display only.

**Hidden on PDF when `pdfCommercialSet: true`:**

| PDF section | Hidden content |
|-------------|----------------|
| Terms & Conditions (page 3) | Central Subsidy row |
| | State Subsidy row |
| | Subsidy disclaimer row |
| | Consent line (bottom) |
| | The word “subsidy” removed from agreement text |

**Not hidden (by design):** Page 2 **Panel Technology Note** may still say “subsidy-eligible” for DCR panels. Optional frontend follow-up: commercial wording on page 2 when Commercial is checked (no backend change).

**Frontend flows:**

| Flow | Steps |
|------|--------|
| **Create** | Configure DCR set → check Commercial project → continue → generate/download PDF. Flag saved as `pdfCommercialSet: true` via `PATCH …/products`. |
| **Edit** | Open quotation → Edit System Configuration → check Commercial → Save → download PDF. Checkbox restored from `products.pdfCommercialSet` on GET. |

**Frontend code:**

| Piece | Role |
|-------|------|
| Checkbox | `formData.pdfCommercialSet` (`product-selection-form.tsx`) |
| PDF gate | `shouldShowSubsidyTermsInPdf()` → `false` when `isPdfCommercialSet(products)` |
| PDF build | Subsidy T&C rows skipped in `buildTermsRows()` (`quotation-proposal-document.ts`) |

| Field | Type | Purpose |
|-------|------|---------|
| `pdfCommercialSet` | boolean | Commercial project — hide subsidy T&C on proposal PDF page 3 |
| `pdf_commercial_set` | boolean | snake_case mirror |

**Endpoints (no new routes):**

| Method | Path | Behavior |
|--------|------|----------|
| `PATCH` | `/api/quotations/{id}/products` | Persist flag (after create and on edit save) |
| `GET` | `/api/quotations`, `/api/quotations/{id}` | Echo flag on `products` so checkbox survives reload |

**Rules:**

- PDF-only — does **not** change pricing or `centralSubsidy` / `stateSubsidy` in DB.
- On uncheck: accept `false` and clear stored value (`buildQuotationProductPdfPersistFieldsForUpdate`).
- Do **not** strip unknown PDF keys on partial PATCH (same as `pdfPanelRangeKey`).

**Required GET/PATCH shape** (`products`):

```json
{
  "panelBrand": "Premier Energies",
  "pdfPanelRangeKey": "premier_600_625_bifacial_topcon",
  "pdfCommercialSet": true,
  "pdf_commercial_set": true
}
```

**Checklist:**

- [x] Persist `pdfCommercialSet` / `pdf_commercial_set` on `quotation_products`
- [x] Clear commercial flag on `false`
- [x] Return on GET list + GET by id (`quotationProductPdfDisplayApiFields`)
- [x] `dealer` on GET quotation (list + detail — unchanged)

**Code:** `utils/quotationProductPdfDisplay.ts`, `validations/quotationValidations.ts`, `controllers/quotationController.ts` → `updateQuotationProducts`.

### 2.6 Tata DCR package sets — `VAL_003` fix (**implemented**)

**Code:** `utils/quotationTataDcrValidation.ts`, `utils/quotationProductPdfDisplay.ts` (`PDF_PANEL_RANGE_KEYS`, `PDF_PANEL_RANGE_LABELS`), `controllers/quotationController.ts` → `validateProductSelection`.

**Do not return `VAL_003` for valid Tata DCR when:**

| Rule | Allowed |
|------|---------|
| `systemType` | `dcr` |
| `panelBrand` | `Tata` |
| `panelSize` | `As per the set`, `530W`, or catalog placeholder |
| `panelQuantity` | `0` or omitted when `pdf_panel_range_key` = `tata_530_570` |
| `inverterBrand` / `inverterSize` | `As per the set`, `Vsole/Xwatt`, `Vsole/Xwatt/Saatvik`, `3kW`–`30kW` |
| `structureSize` | `3.1kW`, `5.1kW`, `3kW`, `5kW`, `6kW`, `8kW`, `10kW` |
| PDF key | `pdfPanelRangeKey` / `pdf_panel_range_key` = **`tata_530_570`** |

**PATCH shapes (both accepted):**

1. **Display + PDF key** — `PATCH /api/quotations/{id}/products` with `pdfPanelRangeKey: "tata_530_570"` (and snake_case).
2. **Catalog-normalized** — `panelSize: "530W"`, `panelQuantity: 10`, `inverterBrand: "Vsole/Xwatt"`, `inverterSize: "5kW"`, `structureSize: "5kW"` plus PDF key on same or follow-up PATCH.

**Required GET shape after save** (`products` on list/detail):

```json
{
  "systemType": "dcr",
  "panelBrand": "Tata",
  "panelSize": "530W",
  "panelQuantity": 10,
  "inverterBrand": "Vsole/Xwatt",
  "inverterSize": "5kW",
  "structureSize": "5kW",
  "pdfPanelRangeKey": "tata_530_570",
  "pdf_panel_range_key": "tata_530_570"
}
```

**Checklist (Tata):**

- [x] `tata_530_570` in PDF range enum + Zod schema
- [x] Persist on `quotation_products` via `PATCH …/products` (`buildQuotationProductPdfPersistFieldsForUpdate`)
- [x] Always return `pdf_panel_range_key` on GET (`quotationProductPdfDisplayApiFields`)
- [x] `validateProductSelection` Tata path — no `VAL_003` for package payloads
- [x] `panelQuantity` 0 when range key set (Zod `hasPdfPanelRangeKey` + Tata package bypass)
- [x] `As per the set` / `As per Set` on panel, inverter, cables
- [x] Structure `3.1kW` / `5.1kW`
- [x] (Optional) Tata DCR rows in `GET /api/quotations/pricing-tables` defaults

### 2.6.1 INA DCR — catalog + PDF range + pricing (**implemented**)

**Minimum fix for `Invalid product selection` on INA save:**

| Area | Change |
|------|--------|
| `GET /api/quotations/product-catalog` | `panels.brands` includes **`INA`**; sizes include **500W–600W** (`utils/defaultProductCatalog.ts` merged via `normalizeProductCatalog`) |
| PDF range key | **`ina_500_600_bifacial`** → label `500W - 600W` (`PDF_PANEL_RANGE_KEYS`, Zod, swagger) |
| `PATCH …/products` / GET | Persist + return `pdfPanelRangeKey` / `pdf_panel_range_key` (same as other brands) |
| `panelQuantity` | `0` or omitted when any `pdf*PanelRangeKey` is set (`hasPdfPanelRangeKey`) |
| Inverter | **Non-Tata** — catalog `Vsole`/`Xwatt` + concrete kW; no forced “As per the set” |
| `GET /api/quotations/pricing-tables` | INA DCR rows + `dcrMatrix[].ina` column (defaults mirror Premier until overridden) |
| `panelType` / `inaDcrPackage` | Persist on `quotation_products`; echo on GET (`panel_type`, `ina_dcr_package`) — no Adani alias overwrite |
| Migration | `20260622120000-add-ina-package-fields-to-quotation-products.js` |

**Example PATCH** — see §2.6.2 below.

**Code:** `utils/defaultProductCatalog.ts`, `utils/quotationProductPdfDisplay.ts`, `utils/defaultPricingTables.ts` (`buildDcrPricingMatrix`), `controllers/configController.ts`, `controllers/quotationController.ts`.

### 2.6.2 INA DCR — native round-trip (June 2026, **implemented**)

Frontend no longer needs Adani catalog alias when API returns:

```json
{
  "panelBrand": "INA",
  "panelType": "INA",
  "inaDcrPackage": true,
  "pdfPanelRangeKey": "ina_500_600_bifacial",
  "pdfUsePanelSizeRange": true
}
```

| Endpoint | Requirement |
|----------|-------------|
| `GET /api/quotations/product-catalog` | `INA` in `panels.brands`; sizes 500W–600W |
| `GET /api/quotations/pricing-tables` | `dcr[].panelType: "INA"` + `dcrMatrix[].ina` |
| `PATCH /api/quotations/{id}/products` | Accept + persist `panelType`, `inaDcrPackage`, PDF keys |
| `GET /api/quotations/{id}` | Echo all fields above on `products` |

### 2.6.3 Dealer calling reports + reschedule remarks (June 2026, **implemented**)

| # | Endpoint | Behavior |
|---|----------|----------|
| 1 | `GET /api/dealers/me/calling-actions` | Dealer JWT — same shape as admin (`actions`, `callingActions`, date filters) |
| 1b | `GET /api/dealers/me/calling-queue/actions` | Alias of (1) |
| 2 | `GET /api/dealers/me/calling-queue/next` & `/current` | `scheduledLeads` deduped; remark fields on rows |
| 3 | `PATCH …/calling-queue/{leadId}/action` | Persist `callRemark`, `statusCategory`, `statusText`, `nextFollowUpAt`; `rescheduled` status |

See §4.4–§4.5.1 for queue tab arrays and active-lead rules.

**Code:** `controllers/callingLeadController.ts`, `routes/dealerRoutes.ts`.

### 2.6.4 Pricing tables — Aug 2026 FE seed + GET/PUT (**required**, implemented)

**Docs:** `BACKEND_PRICING_TABLES.md` · `BACKEND_PRICING_TABLES_CONTROLLER.ts` · `BACKEND_PRICING_TABLES_API.md` · `BACKEND_PRICING_TABLES_SEED.json` / `.ts`  
**Code:** `utils/pricingTablesSeed.ts`, `controllers/configController.ts`, migration `20260808120000-seed-pricing-tables-aug-2026.js`  
**Routes:** `GET` + admin `PUT /api/quotations/pricing-tables` (alias `GET/PUT /api/config/pricing`)

| Endpoint | Auth | Behavior |
|----------|------|----------|
| `GET /api/quotations/pricing-tables` | dealers / admins / visitors | Saved JSON (`system_config.pricing_tables`); seed if empty |
| `PUT /api/quotations/pricing-tables` | **admin only** | Admin → Pricing → **Save**; **replace** each of `dcr` / `nonDcr` / `both` when sent (no append) |

**Admin UI:** Add/Delete are **draft-only**; only Save PUTs. Empty arrays after delete-all are kept (not refilled from seed).  
**PUT response + next GET:** same `data` shape (`PricingTablesData`).  
**Seed:** ~97 DCR (incl. **Waaree Topcon**) + Non-DCR + BOTH + `systemConfigs` + components. Validity `2026-08-04` → `2026-08-31`.  
**Source:** FE `lib/pricing-tables.ts` → regenerate seed JSON → upsert DB.

- [x] Storage (`system_config.pricing_tables`)
- [x] Seed from `BACKEND_PRICING_TABLES_SEED.json`
- [x] GET returns saved / seed
- [x] PUT admin-only; replaces `dcr` / `nonDcr` / `both`
- [x] Echo saved payload on PUT + subsequent GET
- [x] Spot-checks (Waaree Topcon etc.)

### 2.7 Proposal PDF dates — `updatedAt` and `validUntil` (Jun 2026)

**Status: implemented**

**Frontend:** `lib/quotation-proposal-document.ts` (`normalizeQuotationTimestamps`, `resolveProposalQuotationDates`), `components/quotation-details-dialog.tsx` (**refetches `GET /api/quotations/{id}` before Download PDF**), `components/quotation-proposal-pdf.tsx`.

**PDF download flow:** The details dialog does **not** trust list-cache timestamps. On **Download PDF** it calls `GET /api/quotations/{id}` first, then builds the PDF from the fresh payload (including `products.pdfCommercialSet` and date fields).

**Frontend date resolution** (`resolveProposalQuotationDates`, `PROPOSAL_VALIDITY_DAYS = 7`):

| PDF field | Frontend source |
|-----------|-----------------|
| **Updated** | `updatedAt` → else `createdAt` → else `validUntil − 7 days` |
| **Valid Until** | Updated date **+ 7 days** |

Backend should keep `validUntil ≈ updatedAt + 7 days` so the third fallback is rarely needed (legacy rows only).

**Database** (`quotations` table — already present):

| Column | Notes |
|--------|--------|
| `updated_at` | `TIMESTAMP`, Sequelize `updatedAt`; bumped on quotation row save |
| `valid_until` | `TIMESTAMP NULL`; recommended — set on create and products/pricing updates |

**Backend contract:**

| Requirement | Implementation |
|-------------|----------------|
| GET list + GET by id | Return `createdAt`, `updatedAt`, `validUntil` on **every** quotation (camelCase + snake_case) |
| PATCH responses | Include fresh `updatedAt` / `validUntil` on `…/products`, `…/pricing`, `…/discount` |
| Bump `updated_at` | `PATCH /api/quotations/{id}/products`, `…/pricing`, `…/discount` |
| `validUntil` | `updatedAt + 7 days` on create (not 5) and on products/pricing/discount update |

**Endpoints that bump validity (no new routes):**

| Method | Path | Implementation |
|--------|------|----------------|
| `PATCH` | `/api/quotations/{id}/products` | `touchQuotationProposalValidity(quotation)` after product save |
| `PATCH` | `/api/quotations/{id}/pricing` | `validUntil: computeQuotationValidUntil(now)` on quotation update |
| `PATCH` | `/api/quotations/{id}/discount` | same as pricing (if still used) |

**Example GET response** (minimum for PDF dates to work):

```json
{
  "id": "QT-HTIV24",
  "createdAt": "2026-04-20T10:00:00.000Z",
  "created_at": "2026-04-20T10:00:00.000Z",
  "updatedAt": "2026-04-27T09:30:00.000Z",
  "updated_at": "2026-04-27T09:30:00.000Z",
  "validUntil": "2026-05-04T09:30:00.000Z",
  "valid_until": "2026-05-04T09:30:00.000Z"
}
```

**Checklist:**

- [x] Return `updatedAt` on GET list + GET by id
- [x] Bump `updated_at` on products/pricing/discount PATCH; return `updatedAt` in PATCH response
- [x] `validUntil` = `updatedAt + 7 days` on create and on products/pricing update
- [x] Return `dealer` on GET quotation (list + detail)
- [x] Existing PDF panel range keys + PATCH-after-create (§2, unchanged)

**Code:** `utils/quotationApiJson.ts` (`QUOTATION_PROPOSAL_VALIDITY_DAYS`, `computeQuotationValidUntil`, `quotationProposalDateApiFields`, `touchQuotationProposalValidity`), `controllers/quotationController.ts`.

---

## 3. Dealer calling queue — `LEAD_004` (Priority 1)

**Status: implemented**

### Problem

Dealer sees a lead from `/next` but `PATCH …/action` returned **403 / `LEAD_004`** when `assigned_dealer_id` was missing or owned by another dealer. Frontend may hide the error optimistically; **call outcomes still need a real assignment in DB**.

### Implemented options

| Option | Endpoint | Behavior |
|--------|----------|----------|
| **A** | `PATCH /api/dealers/me/calling-queue/:leadId/action` | On `start` (and outcome actions), auto-claim eligible pool lead → assign → transition |
| **B — claim** | `POST /api/dealers/me/calling-queue/:leadId/claim` | Assign pool lead to JWT dealer |
| **B — assign** | `POST /api/dealers/me/calling-queue/:leadId/assign` | Body `{ assignedDealerId, status: "assigned" }` |
| **B — patch** | `PATCH /api/dealers/me/calling-queue/:leadId` | Same body as assign |
| **C** | `GET …/calling-queue/next` & `/current` | `promoteQueuedLeadIfSlotAvailable` before building queue |

### Optional body on `start` / assign

```json
{
  "action": "start",
  "claim": true,
  "autoAssign": true,
  "assignedDealerId": "<dealer-uuid-from-jwt>"
}
```

Assign/claim endpoints reject a different dealer’s `assignedDealerId`; **`PATCH …/action`** auto-claims on `start` (no early body-id 403).

### Field rules

| Field | Use |
|-------|-----|
| `assignedDealerId` / `assigned_dealer_id` | Calling assignee (must match JWT when set) |
| `assignedDealerName` | From `dealers` join |
| `dealerId` / `dealerName` on lead | CRM/uploader only — **not** calling assignee |

### Rules

- Another dealer’s lead → **`LEAD_004`** (no steal)
- Pool lead + eligible batch → create assignment for this dealer
- Outcome actions (`called`, `follow_up`, …) also auto-claim when needed so saves persist after Start Call

### Submit payload (Not Connected → Call Unanswered)

```http
PATCH /api/dealers/me/calling-queue/{leadId}/action
Authorization: Bearer <dealer-jwt>
```

```json
{
  "action": "not_interested",
  "actionAt": "2026-06-05T10:30:00.000Z",
  "callRemark": "[part_1_call_and_lead] Call Unanswered",
  "call_remark": "[part_1_call_and_lead] Call Unanswered",
  "statusCategory": "part_1_call_and_lead",
  "status_category": "part_1_call_and_lead",
  "statusText": "Call Unanswered",
  "status_text": "Call Unanswered"
}
```

**200 must:** `assigned_dealer_id` = current dealer (if was pool) · persist remark fields · `status = completed` · return `nextLead`.

### Pool / unassigned assignees

Treat as unassigned: `null`, `unassigned`, `pool`, `open`, `none`, etc. (`isPoolOrUnassignedAssigneeId`). Claimed on `GET …/next` promote and on `PATCH …/action` `start`/submit.

### QA

1. HR uploads CSV with dealer pool (e.g. includes sanju shekhawat)
2. Dealer opens Calling Data → sees lead (e.g. DEEPA KANWAR)
3. **Start Call** → **200**, `in_progress`, no `LEAD_004`
4. Submit (Not Connected → Call Unanswered) → **200**, remark saved, `nextLead` returned
5. Admin → Calling Reports shows action with correct dealer name
6. Second dealer cannot claim same `in_progress` lead (`LEAD_004`)
7. `POST …/assign` with `{ assignedDealerId, status: "assigned" }` → **200** (frontend retry path)

**Quick ref:** `BACKEND_TEAM_SUMMARY.md` (Priority 1).

---

## 4. Calling remarks, queue tabs & start vs submit

**Status: implemented**

### 4.1 Remarks on `PATCH …/calling-queue/{leadId}/action`

Accepts: `callRemark` / `call_remark`, `statusCategory` / `status_category`, `statusText` / `status_text`, `statusLabel`, `remark`, tagged `[category] label | free text`.

| Field | Aliases | Notes |
|-------|---------|--------|
| Follow-up datetime | `nextFollowUpAt`, `next_follow_up_at` | ISO UTC; **required** for `rescheduled` |
| Status category | `statusCategory`, `statusCategoryKey`, `status_category` | e.g. `schedule` for Callback Scheduled |
| Status label | `statusText`, `status_text`, `statusLabel` | e.g. `Callback Scheduled` |
| Free remark | `remark`, tail after `\|` in `callRemark` | Stored in history `statusReason` |

- **`start`:** remark optional; sets `in_progress` + assignee.
- **Outcomes** (`called`, `follow_up`, `not_interested`, `rescheduled`): require `callRemark` **or** `statusCategory` + `statusText` (unless `editMode`).
- **`follow_up` + `nextFollowUpAt`** → treated as **`rescheduled`** (assignment `status: rescheduled`, not `completed`).
- Persists on assignment + `calling_action_history`; echoed on GET queue/history.
- **`call_remark`:** replace with one tagged string — do **not** append nested `[schedule] …` chains.

### 4.2 Customer note

`PATCH /api/dealers/me/calling-queue/{leadId}` with body `{ "customerNote": "..." }` only (no assign fields) → updates `calling_leads.customerNote`.

### 4.3 Quotation prefill

`POST /api/customers` accepts optional `notes` and `remarks` (same value). Migration: `20260520120000-add-notes-to-customers.js`.

### 4.4 Queue tab arrays (`GET …/next` & `/current`)

| Key | Tab |
|-----|-----|
| `scheduledLeads` | Scheduled (future **or overdue** `nextFollowUpAt`; one row per lead) |
| `upcomingFollowUps`, `rescheduledLeads` | Empty aliases — use `scheduledLeads` only (no duplicate rows) |
| `dialledActions` | Dialled (excludes future scheduled follow-ups) |
| `connectedActions` / `notConnectedActions` | Connected / Not connected subsets |
| `recentActions` / `actionHistory` | Analytics / history |

### 4.5 `start` vs completion response

| Action | Response |
|--------|----------|
| `start` | `lead` + `currentLead` (same row, `in_progress`) + `counts` — **no** `nextLead`, **no** full queue snapshot |
| Outcomes | Full queue snapshot + `nextLead` = new queue head after promote |

### 4.5.1 Active lead must stay `in_progress` until Submit (§E.1)

**Status: implemented** — fixes “current lead disappears before Submit” when FIFO queue head ≠ open call.

| Rule | Backend behavior |
|------|------------------|
| `PATCH …/action` **`start`** | Return **same** lead as `in_progress`; **omit** `nextLead`; auto-claim pool lead via **LEAD_004** when unassigned |
| `GET …/calling-queue/current` | Dealer’s open `in_progress` assignment **must** be `currentLead` (not FIFO head if different) |
| `GET …/calling-queue/next` | **Do not** return a different head lead while `in_progress` is open — `nextLead: null` |
| Completion (`called` / `follow_up` / `not_interested` / `rescheduled`) | Persist remarks/status, close assignment, promote queue, return `nextLead` = new head |
| Concurrency | **One open call per dealer** — `promoteQueuedLeadIfSlotAvailable` skips while `in_progress` exists |

**Wrong (FIFO head steals UI while call is open):**

```json
{
  "success": true,
  "data": {
    "currentLead": { "leadId": "aaa", "status": "assigned", "name": "Earlier lead" },
    "nextLead": { "leadId": "bbb", "status": "assigned", "name": "Queue peek" }
  }
}
```

Dealer started **`bbb`** (`in_progress`) but GET returns **`aaa`** because `assignedAt` is earlier.

**Correct (open call wins):**

```json
{
  "success": true,
  "data": {
    "currentLead": { "leadId": "bbb", "status": "in_progress", "name": "Active call" },
    "nextLead": null
  }
}
```

After Submit on **`bbb`**:

```json
{
  "success": true,
  "data": {
    "currentLead": { "leadId": "aaa", "status": "assigned" },
    "nextLead": { "leadId": "aaa", "status": "assigned" }
  }
}
```

**SQL guard sketch (one open call):**

```sql
-- Before promoting or returning nextLead, ensure no other in_progress for dealer
SELECT 1 FROM dealer_lead_assignments
WHERE "dealerId" = :dealerId AND status = 'in_progress'
LIMIT 1;
```

**Code:** `resolveDealerQueueHead()` + `promoteQueuedLeadIfSlotAvailable` early return in `controllers/callingLeadController.ts`.

### 4.5.3 Queue priority — Social before raw when Start Call not done (§AT) — Sep 2026

**Status: implemented** — REQUIRED §AT · `BACKEND_CALLING_QUEUE_CURRENT.ts`

**Product:**
1. `in_progress` stays Current until Submit (§E.1).
2. **Start Call not done** → Current / `nextLead` = Social / Google Sheet when any exist (assigned or pool) — not older raw CSV.
3. After Submit → same social-before-raw priority.

| Priority | Rule |
|----------|------|
| 1 | `status = in_progress` |
| 2 | Social / sheet (`sheetSourceId` / `sourceType` / Meta `platform`) |
| 3 | Raw CSV |
| 4 | FIFO `COALESCE(assignedAt, createdAt)` |

Pool claim uses the same social CASE. When nothing is `in_progress` and only raw is at slot cap, still claim one social from the pool.

Echo `sheet_source_id`, `source_type`, `platform` on every lead row.

#### QA

1. `in_progress` raw + social assigned → Current = in-progress until Submit.
2. **Start Call not done** + social assigned/pool → `/current` + `/next` return social (not raw).
3. After Submit → next = social if any remain.
4. No social → oldest assigned / pool as before.

### 4.5.2 Reschedule / Decision Pending Submit (§E.2)

**Status: implemented** — fixes **500** on Connected → Decision Pending → Callback Scheduled + datetime.

| Requirement | Backend behavior |
|-------------|------------------|
| Actions | Accept `rescheduled` (preferred); `follow_up` + `nextFollowUpAt` → same as `rescheduled` |
| Datetime | Read `nextFollowUpAt` **and** `next_follow_up_at` (ISO UTC) |
| Assignment status | `rescheduled` — **not** `completed` |
| Remarks | `status_category: schedule`, `statusText: Callback Scheduled`; single tagged `call_remark` |
| Replace | `buildTaggedCallRemark()` — no nested `[schedule] [schedule] …` append |
| Columns | `callRemark` / `call_remark` as **TEXT** (migration `20260606120000`) |
| Errors | Missing datetime → **400** `VAL_001`; bad transition → **409** `LEAD_005`; never uncaught **500** |
| Transition | `in_progress` → `rescheduled` for assignee |
| Response | `lead`, `nextLead`, row in `scheduledLeads` when `nextFollowUpAt` is in the future |

**Example PATCH body (frontend):**

```json
{
  "action": "rescheduled",
  "callRemark": "[schedule] Callback Scheduled | 6 kw panels",
  "statusCategory": "schedule",
  "statusText": "Callback Scheduled",
  "nextFollowUpAt": "2026-06-11T05:07:00.000Z",
  "next_follow_up_at": "2026-06-11T05:07:00.000Z"
}
```

**Common 500 causes (now guarded):**

| Cause | Fix |
|-------|-----|
| `rescheduled` missing from action enum | In Zod + DB enum |
| Ignoring `nextFollowUpAt` / snake_case alias | `resolveNextFollowUpAtFromRequest()` + Zod transform |
| `call_remark` VARCHAR overflow | TEXT migration + replace-not-append |
| Uncaught transition / DB errors | `LEAD_005` + `VAL_001` handlers |

**Code:** `validations/callingLeadValidations.ts`, `updateDealerCallingQueueAction` in `controllers/callingLeadController.ts`.

### QA

1. Submit with remarks → visible in history GET.
2. Scheduled tab ≠ Dialled (no future follow-ups only under Dialled).
3. Double **Start** → same lead until Submit.
4. **Create Quotation** from calling → customer `notes` saved.
5. `PATCH` customer note on lead → echoed on next queue GET.
6. **Start** lead B while lead A is still `assigned` with earlier `assignedAt` → `GET /current` shows B as `currentLead`, `nextLead: null` until Submit.
7. After Submit on B → `nextLead` advances to A (or next callable row); no stuck `in_progress`.
8. **Reschedule** with datetime → **200**, assignment `status: rescheduled`, lead appears in `scheduledLeads`, no **500**.
9. Submit with only `next_follow_up_at` (no camelCase) → **200** (alias read).
10. `follow_up` + `nextFollowUpAt` → same as `rescheduled` (frontend fallback path).

### 4.8 HR / Admin — `GET` calling-actions (date & dealer filters) — **§J**

**Status: implemented**

| Role | Paths |
|------|--------|
| HR | `GET /api/hr/calling-actions`, `GET /api/hr/calling-queue/actions` |
| Admin | `GET /api/admin/calling-actions`, `GET /api/admin/calling-queue/actions`, `GET /api/admin/leads/actions` |

**Query params:** `limit` (default 20, max **2000**), optional `dealerId` / `dealer_id`, `range` (`daily` \| `weekly` \| `monthly` \| `last_month` \| `all` \| **`custom`**), `startDate` / `endDate` / snake_case mirrors.

**Filtering**

- When **`startDate` and `endDate`** are both present, rows are filtered to **`action_at`** (with fallback to `created_at` for legacy rows missing `action_at`) within that inclusive window — including when `range=all` or `range=custom`.
- **`range=all`** with no dates → no date filter (subject to `limit` / pagination).
- **`range=weekly`** with no dates → **Monday 00:00:00** through **Sunday 23:59:59.999** in the **server’s local timezone** (document TZ in ops runbooks; align with `lib/calling-report-date-range.ts` on the frontend).
- **`range=custom`** relies on `startDate` / `endDate`; if omitted, no date window is applied.

**Response:** same handler returns `actions`, **`callingActions`**, `list`, `rows`, `items`, **`logs`**, plus `summary`, `dealers`, `pagination`.

---

## 5. Quotation create stability (sprint #10)

**Status: implemented**

- `POST /api/quotations` — product catalog validation returns **400** `VAL_003` with `details[]` (not unhandled throw).
- `pdfUsePanelSizeRange` / `pdfUseInverterBrandOptions` extracted via `extractPdfDisplayFlagsFromProducts`; **not** passed into `validateProductSelection` or `calculatePricing`.
- Agent selling-price lookup wrapped in try/catch so pricing service failures do not abort create.
- Customer embed on create uses `notes` / `remarks` with fallback if `customers.notes` column missing (run migration).

---

## 6. Dealer dashboard — Total Value (approved quotations only) — §7.9

**Status: implemented**

**Frontend:** `app/dashboard/page.tsx` — sums approved rows using **`subtotal` → `totalAmount` → `finalAmount`** (same as AMOUNT column / set price).

### `GET /api/quotations` (dealer JWT)

Each row includes **`status`**, **`subtotal`**, **`totalAmount`**, **`finalAmount`** (root and/or `pricing.*`).

### Optional — `GET /api/dealers/me/dashboard-stats`

```json
{
  "success": true,
  "data": {
    "totalQuotations": 27,
    "uniqueCustomers": 23,
    "thisMonthQuotations": 0,
    "approvedQuotationCount": 5,
    "approvedQuotationValue": 1250000
  }
}
```

`approvedQuotationValue` = sum of `ABS(COALESCE(subtotal, totalAmount, finalAmount, 0))` where `LOWER(TRIM(status)) = 'approved'` for the authenticated dealer.

**Also on** `GET /api/dealers/me/statistics`: `approvedQuotationCount`, `approvedQuotationValue`, `uniqueCustomers`, `thisMonthQuotations`.

### Admin approve

`PATCH` admin quotation status with `status: "approved"` persists **`approvedAt`** / **`statusApprovedAt`** (existing).

**Code:** `utils/quotationApiJson.ts` → `quotationAmountApiFields`, `approvedQuotationValueFromRow`; `controllers/dealerController.ts` → `getDealerDashboardStats`.

---

## 7. HR Dealer Actions — summary buckets (§J.1)

**Status: implemented**

**Frontend:** `lib/calling-action-summary.ts`, HR **Dealer Actions** tab.

### PATCH `/api/dealers/me/calling-queue/{leadId}/action`

On submit (`called` / `follow_up` / `not_interested` / `rescheduled`), persists **`statusCategory`**, **`statusLabel`** (picker text), **`statusReason`**, **`callRemark`** (tagged format supported).

### GET HR/Admin calling-actions

`GET /api/hr/calling-actions`, `/api/admin/calling-actions` (and aliases) return per row:

- `statusText` / `status_text`, `statusCategory` / `status_category`, `callRemark` / `call_remark`
- Optional **`summary`**: `{ interested, followUp, notInterested, others, total }` — computed from **statusText** (not `action: called` → Interested).

**Code:** `utils/callingActionSummary.ts`, `controllers/callingLeadController.ts` → `buildCallingActionsResponse`, `updateDealerCallingQueueAction`.

---

### 7.1 Dealer Calling Data — backend-only history and single-count totals

**Frontend:** `app/dashboard/calling-data/page.tsx` (analytics cards + tabs)

Goal: dealer Calling Data counts/history must come from backend action rows only, with each submit counted exactly once (no local cache dependency).

Required backend behavior:
- `GET /api/dealers/calling-actions` (or wired equivalent) returns canonical action rows.
- No duplicate rows for one logical submit event.
- Every row includes at least: `id`, `leadId`, `action`, `actionAt`, `callRemark` (`call_remark` alias).
- Prefer structured classification fields: `statusCategory`/`status_category`, `statusText`/`status_text`.
- PATCH submit path persists those fields on write (same event model as HR/Admin actions).

Suggested dedupe guard:
- enforce idempotency key, or
- unique constraint / dedupe policy for duplicate retries (return existing row with safe 200/409 semantics instead of a second insert).

Quick QA:
1. Submit one action once → connected/not-connected + outcome bucket increments by exactly 1.
2. Refresh / open on another tab/device → counts unchanged (no second increment).
3. History endpoint shows one row for that submit.

---

### 7.2 Admin Overview — first-load optimization (instant cards)

**Frontend issue observed:** on first Admin Panel open, Overview cards briefly show `0` / `₹0.0L` while heavy list calls are still in-flight.

Goal: make `GET /api/admin/statistics` a lightweight aggregated endpoint so Overview cards paint with real values immediately.

#### Required backend contract

- Keep endpoint: `GET /api/admin/statistics` (no frontend route change).
- Keep stable response shape (fast parse, no extra transforms):
  - `data.overview.totalQuotations`
  - `data.overview.totalRevenue`
  - `data.thisMonth.quotations`
  - `data.thisMonth.revenue`
  - `data.thisMonth.approvedCustomers` (alias support accepted when wired)
- Use SQL aggregates/grouping at DB layer (no full quotation row materialization in Node for stats).

#### Query strategy (recommended)

- Use aggregate queries (`COUNT`, `SUM`, `COUNT DISTINCT`, grouped status/dealer queries) instead of `findAll + reduce`.
- Run independent aggregates in parallel (`Promise.all`) for:
  - overview totals
  - this-month totals
  - status breakdown
  - top dealers
  - visitor counters
- Keep heavy list endpoints (`/api/admin/quotations`) separate from card counters.

#### Caching and invalidation

- Add short TTL cache on statistics response (recommended: 10–30s; max 60s for low-change windows).
- Invalidate/refresh cache on writes that impact counters:
  - quotation create/update/status/payment changes
  - visitor create/activation changes
- Keep cache scoped to filter set (`startDate`, `endDate`, dealer filters if present).

#### Index guidance

Recommended DB indexes for common stats filters:
- `quotations(status, createdAt)`
- `quotations(statusApprovedAt)` when approval-window metrics are used
- `quotations(dealerId, createdAt)`
- `quotations(paymentStatus, createdAt)`
- optional: `calling_action_history(dealerId, action, actionAt)` for related overview widgets

#### Performance target

- Target `GET /api/admin/statistics` p95 < **300ms** under normal production load.
- Cold start should still paint non-zero card values before heavy list/table requests complete.

#### QA checklist

1. Hard refresh Admin Panel → Overview cards show real values quickly (no prolonged `0` placeholder state).
2. Values from statistics endpoint match totals derived from filtered DB data.
3. Refresh and second open within TTL returns fast response.
4. After quotation/visitor writes, counters reflect updated values within cache policy.
5. High-volume dataset test: no timeouts; endpoint remains significantly faster than full quotations list.

---

### 7.3 Admin Calling Reports — first-load optimization (instant counters)

**Frontend:** `app/dashboard/admin/page.tsx` → **Calling Reports** tab (`Employee Calling Actions` cards)

Goal: first load should show counters quickly, without waiting for large action-history payloads.

#### Required backend contract

- Optimize `GET /api/admin/calling-actions` for fast filtered fetch (`dealerId`, `startDate`, `endDate`, `range`).
- Make the critical path `limit`-aware for first paint (frontend requests this tab independently with bounded `limit=1000`).
- Support low-latency first-page responses when `limit` is present (avoid unbounded all-time fetch by default).
- Default sort: `actionAt DESC` (newest first) for fast recent-first rendering.
- Avoid expensive joins in the critical path when they are not needed for counters/classification.
- Keep stable fields for instant client-side classification:
  - `id`, `leadId`, `dealerId`, `dealerName`
  - `action`, `actionAt`, `callRemark`
  - `statusText` / `status_text`
  - `statusCategory` / `status_category`
- Ensure logical event de-duplication (no duplicate action rows on retries/reloads).
- Support fast server-side filtering for `dealerId`, `startDate`, `endDate` so frontend does not process very large all-time datasets on first render.

#### Optional fast summary endpoint

- `GET /api/admin/calling-actions/summary?dealerId=&startDate=&endDate=`
- Return only aggregated counters needed by cards:
  - `interested`, `followUp`, `notInterested`, `others`, `total`
- Keep this endpoint lightweight and independent of paginated detail list.

#### Pagination-friendly list response (recommended)

- Return first chunk fast (bounded by `limit`) with pagination metadata.
- Include either `total` + page metadata or cursor metadata (`nextCursor`) so frontend can fetch more lazily.
- Do not block first response on heavy full-table serialization when bounded `limit` is provided.

#### Caching + performance targets

- Add short TTL cache for summary responses (recommended 10–30s; max 60s).
- Scope cache key by filters (`dealerId`, date window, `range`).
- Invalidate/refresh on new action writes if strict freshness is required.
- Targets:
  - summary p95 < **200ms**
  - filtered list p95 < **400ms**

#### QA checklist

1. First open of Calling Reports shows counters quickly (no long zero/empty delay).
2. Dealer/date filter change updates counters and list quickly.
3. Counter totals match list rows for same filter window.
4. Repeat open within TTL is faster and returns consistent values.
5. No duplicate increments from retry/double-submit events.
6. `GET /api/admin/calling-actions?limit=1000` returns quickly without full-table heavy serialization behavior.

---

### 7.4 Admin Quotations tab — first-load optimization (instant list)

**Frontend:** `app/dashboard/admin/page.tsx` → **Quotations** tab

Goal: first page should render quickly with a lightweight list payload, then progressively load additional pages/details.

#### Required backend contract

- Optimize `GET /api/admin/quotations?page=1&limit=...` for fast first paint.
- Keep lightweight row fields required for immediate list render (id/status/customer/dealer/amount/date and key workflow badges).
- Keep pagination metadata stable:
  - `total`
  - `pagination.totalPages`
  - `pagination.page`, `pagination.limit`, `pagination.hasNext`, `pagination.hasPrev`
- Default deterministic sort recommendation:
  - newest first (`createdAt DESC`) unless explicit filter/sort is requested.

#### List payload guidance

- Keep list endpoint focused on tab-render fields.
- Move or defer heavy detail/media enrichment from list critical path when not required for first-page draw.
- Avoid expensive joins for optional detail objects on page-1 query path.
- Keep detail/media-heavy data in quotation detail endpoint(s) or lazy follow-up fetches.

#### Performance targets

- p95 first page (`page=1`) < **300ms**
- p95 next pages < **400ms**

#### QA checklist

1. Cold open of Quotations tab loads first page quickly with visible rows.
2. Pagination to next pages remains responsive and deterministic.
3. Sorting/filtering does not cause heavy full-table serialization for bounded `limit`.
4. `total` and `pagination.totalPages` remain accurate with active filters.
5. Detail/media views still work via detail endpoint/lazy loading path.

---

### 7.5 Admin Installation — queue + list fields (first-load)

**Frontend:** Admin Panel → **Installation** tab; installer dashboard queue.

Goal: Installation tabs should not fire N× detail calls to discover release/status; queue lists should stay fast without heavy media.

#### Required on Admin quotations list rows

Echo on `GET /api/admin/quotations` (and installer-scoped variants):

- `installationReadyForInstaller` / `installation_ready_for_installer`
- `installationReleasedAt` / `installation_released_at`
- `installationStatus` / `installation_status`
- `installationScheduledAt`, `installationTeamId` when set

#### Installer queue

- `GET /api/installer/quotations` (and aliases) — fast first page; **no heavy media** on critical path by default.
- Include status, customer, dealer, release flags.
- Optional `?includeMedia=true` for photo URLs when needed.
- Target p95 < **300ms**.

#### Optional dedicated list

`GET /api/admin/installation/quotations?status=pending_installer|partial|approved&page=&limit=&search=`

#### QA

1. Installation tabs populate from list fields without per-row detail fetches.
2. Installer queue first page is fast; photos load via detail or `includeMedia`.
3. Release flags match Payment Management “Sent to installer” state.

---

## 9. Dealer Customer Journey + HEIC uploads

**Status: implemented**

### Dealer Customer Journey (no new route)

**Frontend:** dealer dashboard journey panel uses existing **`GET /api/quotations`** (dealer-scoped).

Each quotation object includes:

| Field | Aliases | Used for |
|-------|---------|----------|
| `status` | — | Admin approval step |
| `installationStatus` | `installation_status` | Installation pipeline + current holder |
| `meteringStatus` | `metering_status`, `meteringStage` | Metering sub-step (derived from `installationStatus`) |
| `statusApprovedAt` | `status_approved_at`, `approvedAt`, `approved_at` | Optional approve date display |
| `fileLoginAt` | `file_login_at` | Optional file-login date display |
| `dealer` | nested object | `id`, `firstName`, `lastName`, `email`, `mobile`, `username`, `role` |

**`installationStatus` values:** `pending_installer`, `installer_in_progress`, `installer_approved`, `pending_metering`, `metering_in_progress`, `metering_approved`, `mco`, `pending_baldev`, `baldev_approved`, `completed`, etc.

**Code:** `utils/meteringWorkflowApi.ts` → `meteringWorkflowApiFields`; `utils/quotationApiJson.ts` → `quotationAdminMetadataFields`; `controllers/quotationController.ts` → `getQuotations`, `getQuotationById`.

**Note:** Journey UI should treat **`status`** (e.g. `pending` / `approved`) before **`installationStatus`** — new rows default `installationStatus` to `pending_installer` in DB even before admin approval.

### HEIC / HEIF image uploads

On multipart routes (quotation documents, visitor/dealer visit complete, metering meter doc):

- **MIME:** `image/heic`, `image/heif` (also `application/octet-stream` when filename ends with `.heic` / `.heif`)
- **Extensions:** `.heic`, `.heif`
- Unsupported types → **400** with clear message (not generic **500**)
- S3 `Content-Type` normalized via `resolveImageContentTypeForUpload` in `utils/uploadMimeTypes.ts`

**Browser preview:** HEIC may still not render in all browsers without client-side conversion (optional server JPEG/WebP transcode not implemented).

**Routes updated:** `routes/quotationRoutes.ts`, `routes/visitRoutes.ts`, `routes/visitorRoutes.ts`, `routes/meteringRoutes.ts`, `controllers/quotationController.ts` (document validation + S3), `controllers/workflowController.ts` (workflow S3).

---

## 10. Admin timestamps + dealers list

**Status: implemented**

| Endpoint | Behavior |
|----------|----------|
| `PATCH /api/admin/quotations/:id/status` | Optional `statusApprovedAt` / `approvedAt` (+ snake_case); persisted when `status=approved` |
| `PATCH /api/admin/quotations/:id/file-login` | Optional `fileLoginAt` / `file_login_at`; persisted on file-login save |
| `GET /api/admin/dealers` | `includeInactive=true` (or `1`) skips active-only filter; `pagination.totalPages` returned |

**Code:** `controllers/adminController.ts`, `validations/adminValidations.ts`.

---

## 11. Visitor complete visit — S3 multipart (§P–§U)

**Status: implemented**

| Method | Path | Auth |
|--------|------|------|
| `PATCH` | `/api/visits/{visitId}/complete` | Visitor (assigned) |
| `PATCH` | `/api/visitors/me/visits/{visitId}/complete` | Visitor alias |
| `PATCH` | `/api/visitors/visits/{visitId}/complete` | Visitor alias |

**Multipart fields:** `length`, `width`, `height`, `unit` (`feet` \| `cm`), `backLegFeet`, `midLegFeet` (optional), `frontLegFeet`, `notes`, `images[]`, `rowDiagramImage`, `existingImages` (JSON array string), `existingRowDiagramImage`.

**Behavior:** uploads to S3 via `uploadToS3FromMemory('visits')`; merges `existingImages` + new files; preserves `existingRowDiagramImage` when no new file; `status = completed`; response + **`GET /api/visitors/me/visits`** return **presigned/browsable URLs** (`resolveBrowsableMediaUrl`), not raw private S3 URLs.

**Response `data`:** `id`, `status`, `length`, `width`, `height`, `unit`, `backLegFeet`, `midLegFeet`, `frontLegFeet`, `images`, `rowDiagramImage`, `notes`, `updatedAt`.

---

## 8. Quotation customer documents — `PATCH` / `POST` + ZIP

**Status: implemented**

### `PATCH` / `POST` `/api/quotations/{quotationId}/documents`

- **Content-Type:** `multipart/form-data` (allowlisted fields only — stray fields → **400**, not **500**).
- **Auth:** dealer, admin, account-management, hr, baldev/confirmation (see `authorizeQuotationDocumentsEditor`).
- **Partial updates:** missing file parts keep existing S3 keys/URLs.
- **Storage:** `quotation-documents/{quotationId}/{field}-{timestamp}.{ext}` on S3.
- **Response:** `resolveQuotationDocumentUrls` — presigned GET URLs for UI “View file”.
- **Validation:** `phoneNumber`, `emailId`, `electricityKno` when provided; **`VALIDATION_ERROR`** + `details[]` on bad input; S3/DB errors mapped to **400**/**413** where possible.

**File fields (KYC):** `aadharFront`, `aadharBack`, `compliantAadharFront`, `compliantAadharBack`, `compliantPanImage`, `compliantBankPassbookImage`, `panImage`, `electricityBillImage`, `bankPassbookImage`, `geotagRoofPhoto`, `customerWithHousePhoto`, `propertyDocumentPdf` (**PDF optional** — Jul 2026; omit on submit without **400**).

**Final confirmation (use §20 POST — not KYC PATCH):** `customerFinalBillFile`, `panelWarrantyFile`, `inverterWarrantyFile`, `workCompletionWarrantyFile`.

**Text fields:** `isCompliantSenior`, `aadharNumber`, `phoneNumber`, `emailId`, `panNumber`, `electricityKno`, bank block, compliant block, etc.

**Partial updates:** missing file part on PATCH → keep existing stored key/URL. `propertyDocumentPdf` may remain null if never uploaded.

**Electricity bill:** `electricityBillImage` — **PDF only** (`application/pdf`, `.pdf`), max **30 MB** per file (multer limit).

**Compliant senior (`isCompliantSenior === true`):** required — `compliantContactPhone`, `compliantAadharFront`, `compliantAadharBack`, `compliantPanImage`, `compliantBankPassbookImage`. Optional text — `compliantAadharNumber`, `compliantPanNumber`, compliant bank fields (format-validated only when provided). When `false`, compliant required checks are skipped.

### `GET /api/quotations/{quotationId}/documents/zip`

- **Auth:** dealer (own rows) / admin; account-management/hr on approved quotations.
- Streams ZIP via S3 IAM (`fetchS3ObjectBuffer`); includes manifest `document-details.txt`; missing files noted, not fatal.
- **Headers:** `Content-Type: application/zip`, `Content-Disposition: attachment; filename="<Customer>-<QuotationId>.zip"`, `Cache-Control: no-store`.

### Presign helper (optional client refresh)

- `GET /api/quotations/{quotationId}/documents/view-url?url=…`
- `GET /api/quotations/{quotationId}/documents/presign-url?url=…`

---

## 12. Account Management — Payment Management (May 2026)

### Installment count filter — **no new backend endpoint**

**Frontend-only:** filters by `payment.phases.length` (aliases: `installments`, `paymentPhases`, `payment_phases`) after loading approved quotations. No `?installmentCount=` required unless the approved list grows very large.

### Required on `GET /api/quotations?status=approved` (account-management)

**Status: implemented** — each row includes:

| Field | Purpose |
|-------|---------|
| `dealerId` / `dealer_id` | Dealer filter dropdown (both keys on list rows) |
| `dealer` | `{ id, firstName, lastName, mobile, email, username, role }` |
| `statusApprovedAt` / `approved_at` | Approve-date range filter |
| `fileLoginAt` / `file_login_at` | File-login date filter |
| `paymentType`, `paymentStatus`, `paymentMode`, `bankName`, `bankIfsc` | Payment filters |
| `installments` / `paymentPhases` / `payment_phases` | Installment **count** filter (array length) |
| `subtotal`, `remaining`, `remainingAmount` | Payment amounts |
| `status` | Admin Approval column |
| `installationStatus` / `installation_status` | Installation + File Status columns |
| `meteringStatus` / `meteringStage` / `mcoStatus` | Metering column (derived from `installationStatus`) |
| `journeyStageProgress`, `fileStatus` (optional) | Pre-computed Excel labels |

### 12.5 — Payment Excel Customer Journey columns (July 2026)

**No new endpoint** — Account Management exports CSV client-side. Backend must echo workflow fields on **`GET /api/quotations?status=approved`** after refresh.

**Status:** Implemented — `utils/paymentExcelJourneyStatus.ts` → `paymentExcelJourneyApiFields` on list + detail.

| Excel column | API source |
|--------------|------------|
| Installment Count | `installments.length` |
| Admin Approval Status | `status` / `adminApprovalStatus` |
| Installation Status | `installationStatus` / `installationStatusLabel` |
| Metering Status | `meteringStatus` / `meteringStatusLabel` |
| Final Confirmation Status | `finalConfirmationStatusLabel` |
| File Status (last) | `fileStatus` |

If **`installationStatus` is missing** from GET, Excel shows **Workflow Pending** for every row — verify list payload includes `installationStatus` (defaults to `pending_installer` when null in DB).

### Metering FILE STATUS (§24)

`journeyStageProgress.metering` / `meteringStatusLabel` follow Admin Metering tabs: Meter Pending→**Pending**; Discom / WCC / Meter Install→**In Progress**; Final Step (`mco`)→**Completed**. Lists must echo `meteringWccAfterDiscom` for WCC.

### Installation FILE STATUS (§25)

`journeyStageProgress.installation` / `installationFileStatus`: Pending Install→**Pending**; Partial→**In Progress**; Approved Install→**Approved**. Do **not** map `installer_in_progress` → In Progress. Lists must echo release flags + `installationPartialApproved` + `installerApprovedAt`.

**Reference:** `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts`, `BACKEND_CHANGES_REQUIRED.md` §AC, HANDOFF §24–§25.

**Code:** `utils/meteringWorkflowApi.ts`, `controllers/quotationController.ts` → `getQuotations`.

After **`PATCH` / `PUT` `/api/quotations/{id}/installments`** (or `payment-details` / `payment-mode`), the next **GET** must echo updated phases (read-after-write).

**Installment remove:** when frontend sends `replaceInstallments: true`, `replace: true`, or uses **`PUT /installments`**, backend must **delete all** `quotation_payment_phases` rows for that quotation and insert only the request array (`phases: []` clears all). Do not upsert-by-`phase_number` only — that leaves orphan rows. See **`BACKEND_INSTALLMENT_REPLACE.ts`** and §AB below.

If the UI shows the wrong installment count, debug **stale or empty `installments[]`**, not the filter.

### Dealer filter — **client-side today**

Dropdown filters (`All Dealers` / specific dealer / `Unassigned`) run in the browser on loaded rows. No new endpoint required if `dealerId` + nested `dealer` are present.

### Optional (performance only)

| Param | Behavior |
|-------|----------|
| `?dealerId={uuid}` | Server-side dealer filter on approved list |
| `?dealerId=unassigned` | Rows with null/empty `dealer_id` |
| `?installmentCount=2` | Exact phase-row count match |

**Code:** `controllers/quotationController.ts` → `getQuotations`, `updateQuotationPaymentDetails`.

### 12.6 — Final Settlement (July 2026)

**Spec:** [`BACKEND_FINAL_SETTLEMENT.md`](./BACKEND_FINAL_SETTLEMENT.md) · **Copy-paste controllers:** [`BACKEND_FINAL_SETTLEMENT.ts`](./BACKEND_FINAL_SETTLEMENT.ts) · `BACKEND_CHANGES_REQUIRED.md` §AD

Client calls **`api.quotations.finalizeSettlement`**, which **persists to the DB and throws if nothing saved** (no localStorage fallback when the API is on). Settlement amount = **Remaining only** → `discountAmount` (`d`).

**Try-order:** (1) **`POST /final-settlement`** (preferred, atomic, idempotent) → else (2) `PATCH /pricing` (absolute `discountAmount`, no `subtotal`) + `PATCH /payment-details` **without phases** (`paymentStatus=completed`, `remaining=0`, `finalSettlementAmount`) → else (3) `PATCH /discount` (absolute INR).

**Do not** re-PUT installments (that caused `Total paid (290000) cannot exceed payable after discount (212000)`). GET must return **`finalSettlementApplied: true`** (and/or `finalSettlementAmount > 0`) so the button stays hidden after refresh on any device/role. Never return `remaining:0`/`completed` while an unpaid gap exists without discount.

---

## 12c. Revert Final Settlement (undo) (Jul 2026)

Backend must support undoing a previously persisted final settlement by clearing settlement audit fields and recomputing pricing/payment aggregates (`discountAmount`, `finalAmount`, `remaining/remainingAmount`, `paymentStatus`) without modifying installment rows.

**Endpoints (same behavior):**
- `POST /api/quotations/:id/revert-final-settlement` (preferred)
- fallback: `DELETE /api/quotations/:id/final-settlement`

**Auth:** `account-management` and `admin` (quotation admin = dealer `role: admin` also allowed by handler).

**Must clear:**
- `finalSettlementApplied = false`
- `finalSettlementAmount = 0`
- `finalSettlementAt = null`
- `finalSettlementBy = null`

**Must recompute/persist:**
- `discountAmount`, `discount`
- `finalAmount` and `totalAmount`
- `remaining/remainingAmount`
- `paymentStatus` (pending/partial/completed derived from remaining + paid)

**Must keep:** `installments/paymentPhases` unchanged.

**Docs:** `BACKEND_REVERT_SETTLEMENT.md`.

---

## 12b. Super Admin — Quotation login + Inventory data (Jul 2026)

**Status: implemented** — `BACKEND_CHANGES_REQUIRED.md` §AD, `BACKEND_SUPER_ADMIN_QUOTATION_LOGIN.ts`

**Frontend:** `/login` → Admin Panel → **Accounts** → **Open Inventory** (`/dashboard/inventory`).

| Requirement | Behavior |
|-------------|----------|
| `POST /api/auth/login` | Accepts inventory `users` including `super-admin`; returns `user.role: "super-admin"` |
| Role normalize | `superadmin` / `super_admin` → `super-admin` in JWT + response |
| `/api/admin/*` | Same access as admin via `authorizeAdmin` — any super-admin username |
| Shared token | Same Bearer works on inventory routes (`/products`, `/users`, `/stock-requests`, `/sales`, `/stock-returns`) |
| **Quotation Admin on inventory** | Dealer `role: admin` JWT → inventory session as **super-admin** (§AD.5.1) — no token errors; same access as Super Admin panel |
| Scope | Super-admin + quotation Admin see **all** inventory rows / can manage products, users, stock, sales |

**Code:** `utils/inventoryRole.ts`, `controllers/quotationAuthController.ts`, `middleware/authQuotation.ts`, `middleware/auth.ts` (`tryAuthenticateQuotationAdminForInventory`), `controllers/userController.ts`.

---

## 13. Admin Overview — total kW (capacity) by dealer (May 2026)

> **Related (Jul 2026):** Admin Overview → **Product Needed** is documented below as **§13b** (frontend §13). This section remains the kW / Dealers by Revenue contract.

### 13.1 — 0 kW bug — backend ticket (JAGDISH / revenue-only rows)

**Symptom:** Dealers by Revenue shows correct **₹ revenue** (from `subtotal`) but **0 kW** — e.g. JAGDISH ₹2.7L, Nikhil ₹1.9L, capacity 0.

**Cause:** Frontend sums kW only when the API returns **panel config** or **`systemKw`**. Revenue works from `subtotal` alone.

**Fix (implemented in this repo):**

| Endpoint | Change |
|----------|--------|
| `GET /api/admin/quotations` | `products` + `quotationProduct` + **`systemKw`** + root `panelSize` / `panel_quantity` |
| `GET /api/quotations?status=approved` | Same enrichment |
| `GET /api/quotations/{id}` | Same as list (was missing `systemKw` on detail) |
| `GET /api/admin/quotations/{id}` | **Added `quotation_products` join** (was missing entirely) |
| Approve + product save | Persist `quotations.system_kw` |

**Migration:** `database/migrations/add_system_kw_to_quotations.sql`  
**Backfill:** `npx ts-node scripts/backfill-system-kw.ts`

**Example row:**

```json
{
  "status": "approved",
  "statusApprovedAt": "2026-05-15T10:00:00.000Z",
  "dealerId": "dealer-uuid",
  "subtotal": 270000,
  "systemKw": 5,
  "products": { "systemType": "dcr", "panelSize": "555W", "panelQuantity": 9 }
}
```

**QA:** Network tab → JAGDISH approved row must show `systemKw > 0` or `products.panelSize` + `panelQuantity`. Filter “this month” uses **`statusApprovedAt`**, not `createdAt`.

---

**No new endpoint required.** Admin **Overview → Dealers by Revenue** sums **system kW** from each dealer’s **approved** quotations (same approval-date + dealer filters as revenue). Example: 12 approved quotes this month → **total kW = sum of all 12 system sizes**.

**Frontend:** `lib/merge-quotation-products.ts`, `lib/quotation-system-kw.ts`, `app/dashboard/admin/page.tsx`.

**Endpoint used today:** `GET /api/admin/quotations` (full list; client-side sum).

### Required — list row fields

| Field | Why |
|-------|-----|
| `status` = `approved` | Only approved rows count |
| `statusApprovedAt` / `status_approved_at` / `approvedAt` | Date filter (this month, etc.) |
| `dealerId` / `dealer_id` + nested `dealer` | Per-dealer grouping |
| Product / size data | Compute kW |
| `subtotal` | Revenue (unchanged) |

### Product data — at least one source (frontend merges all)

| Source | Backend status |
|--------|----------------|
| **`products`** (preferred) | ✅ `quotationProductsApiFields()` |
| **`quotationProduct`** (joined-row alias) | ✅ Same merged object as `products` |
| **`quotationProducts[]`** | ✅ `[merged]` when product row exists |
| Flat root `panelSize` / `panel_quantity` | ❌ Not on `quotations` table |
| Precomputed **`systemKw` / `system_kw`** | ✅ Computed on list (`utils/quotationSystemKw.ts`) |

**Anti-pattern (0 kW in production):** `{ "products": {}, "subtotal": 297000, "status": "approved" }` — revenue works, kW does not.

### Fields by system type (camelCase or snake_case)

| System type | Fields |
|-------------|--------|
| DCR / Non-DCR | `systemType`, `panelSize`, `panelQuantity` |
| BOTH | `dcrPanelSize`, `dcrPanelQuantity`, `nonDcrPanelSize`, `nonDcrPanelQuantity` |
| CUSTOMIZE | `customPanels[]` `{ size, quantity }` |
| Fallback | `inverterSize`, then `structureSize` |

### kW formula (match if precomputing `system_kw`)

```
kW = (panelSizeW × panelQuantity) / 1000
```

BOTH: DCR kW + Non-DCR kW. CUSTOMIZE: sum all custom panel rows.

### Backend verification checklist

| Check | Status |
|-------|--------|
| List includes `products` **or** `quotationProduct` with panel fields | ✅ |
| Not empty `products: {}` without panel data elsewhere | ⚠️ Data issue if `quotation_products` row missing |
| `statusApprovedAt` set on approve | ✅ |
| `dealerId` on every row | ✅ |
| Return `systemKw` / `system_kw` on list | ✅ Precomputed per row |
| Persist `system_kw` DB column | ✅ Migration + save on product update / approve |

**If revenue correct but kW still 0:** (1) Deploy API with `systemKw` on list rows; (2) confirm frontend hits updated API; (3) inspect Network — missing `products` **and** `systemKw` usually means stale production or empty `quotation_products` row.

### Optional (performance / accuracy)

| Change | Benefit |
|--------|---------|
| `system_kw` column on create/update | Fast kW; frontend prefers when present |
| `GET /api/admin/overview/dealer-stats?range=this_month` | Server aggregates for large volumes |

**Code:** `utils/quotationSystemKw.ts` → `computeSystemKwFromProducts`; `utils/quotationApiJson.ts` → `quotationProductListApiFields` (adds `systemKw`); `controllers/adminController.ts` → `getAllQuotations`; `controllers/quotationController.ts` → `getQuotations`.

**Reference:** `BACKEND_CHANGES_REQUIRED.md` §6.5.1.

### QA

1. Dealer with known approved count → Overview kW **> 0** when rows have panel config.
2. Manual sum `(panelSize × panelQuantity) / 1000` per approved row ≈ dealer total.
3. Revenue correct, kW 0 → API row lacks product/size fields.

---

## 14. Account Management hooks / scroll — no API change (May 2026)

| Item | Backend |
|------|---------|
| React hooks fix on account-management page | **No change** — frontend only |
| Payment list infinite scroll (batch 15) | **No change** — client slices already-fetched `GET /api/quotations?status=approved` list |
| Admin installation/metering infinite scroll | **No change** — same client-side pattern |

**Backend still responsible:** full approved list payload (§12) and fresh `installments` / `paymentPhases` after payment PATCH.

---

## 15. Mobile app — API URL (HTTPS)

**No API code change** if production serves HTTPS on `https://api.inventory.chairbordsolar.com/api`.

- HTTP → HTTPS redirect breaks Android WebView POST login; frontend uses HTTPS directly.
- Ensure CORS allows `https://quotation.chairbordsolar.com` (and dev origins if needed).

---

## Appendix — Frontend reference (implemented)

| File | Role |
|------|------|
| `lib/calling-lead-assignee.ts` | Assignee + `LEAD_004` detection |
| `lib/calling-remark-payload.ts` | Remark PATCH body enrichment |
| `lib/api.ts` | `claimCallingLead`, `assignCallingLeadToMe`, action retries |
| `app/dashboard/calling-data/page.tsx` | Queue tabs, remarks, Start/Submit |
| `lib/hr-upload-lead-display.ts` | HR count/table labels |
| `lib/quotation-pdf-display.ts` | PDF display helpers |
| `lib/phone-dialer.ts` | Desktop: copy number (no `tel:` app picker) |

---

## Priority summary for backend team

| Priority | Topic | Status |
|----------|--------|--------|
| **1** | Calling queue `LEAD_004` | **Done** — A + B (claim/assign/patch) + C |
| **2** | HR upload live counts | **Done** |
| **3** | PDF panel range keys on products (incl. **`tata_530_570`**, Tata `VAL_003`) | **Done** (+ migrate) |
| **4** | Remarks, tabs, start vs submit, customer note | **Done** (+ customer `notes` migrate) |
| **4b** | In-progress lead stays `currentLead` until Submit | **Done** — §4.5.1 / §E.1 |
| **4c** | Reschedule / Decision Pending Submit | **Done** — §4.5.2 / §E.2 |
| **5** | HR/Admin `GET` calling-actions (`dealerId`, dates, `custom`, aliases) | **Done** — §4.8 |
| **6** | Quotation create stability | **Done** — §5 |
| **7** | Quotations tab → Send to Metering | **Done** — §21 / §L.1 |

### HR/Admin GET example

```http
GET /api/hr/calling-actions?limit=2000&dealerId={uuid}&range=weekly&startDate=2026-05-19T00:00:00.000Z&endDate=2026-05-25T23:59:59.999Z
```

When both `startDate` and `endDate` are sent, filtering uses that window on `action_at` (legacy rows may fall back to `created_at`). `range=weekly` without dates uses **Mon–Sun** in server local TZ.

**Assignee rule:** `assignedDealerId` = who is calling; `dealerId` on lead = uploader/CRM only.

---

## 15A. Latest consolidated handoff (Must-have vs Optional)

### Must-have (blocking)

| Area | Requirement |
|------|-------------|
| Calling queue auth stability | Dealer JWT must be accepted on `GET /api/dealers/me/calling-queue/next` (and `/current` if kept). If no lead exists, return **200** with empty queue payload, not 401/403. |
| Calling submit + assignment | `PATCH /api/dealers/me/calling-queue/:leadId/action` supports `action`, `callRemark`/`call_remark`, `statusCategory`/`status_category`, `statusText`/`status_text`, `nextFollowUpAt`, `actionAt`; auto-assign pool/unassigned rows on `start`/submit to prevent valid-flow `LEAD_004`. |
| Calling remarks persistence | Persist `call_remark` in DB and echo it in queue responses (`next`/`current`) and history arrays (`recentActions`, `dialledActions`, `connectedActions`, `notConnectedActions`, etc.). Frontend local storage remains fallback only. |
| Quotation system types | Support `systemType: dcr | non-dcr | both` on create/update/read, and ensure `GET /api/quotations/pricing-tables` includes pricing for all three system types. |
| PDF/commercial metadata | Persist and return `pdfCommercialSet`; return `updatedAt` and (optional) `validUntil` for PDF workflows. |
| Admin quotations endpoint | Keep `GET /api/admin/quotations` working and properly role-authorized for dashboard flows. |

### Optional / recommended

| Area | Recommendation |
|------|----------------|
| Admin dashboard counters | Add/keep `GET /api/admin/statistics` with counters (`overview.totalQuotations`, `thisMonth.quotations`). |
| Calling queue response contract | Keep compatibility aliases in both camelCase and snake_case on action/queue payloads to avoid client regressions. |

---

## 16. Troubleshooting — Admin API errors & 0 kW after deploy

### `[API] ===== API ERROR DETECTED =====` on admin `loadData`

| Check | Action |
|-------|--------|
| API process | `yarn dev` — default **PORT=3050** (see `.env`) |
| Frontend base URL | `NEXT_PUBLIC_API_URL=http://localhost:3050/api` — **not** `localhost:3000` (Next.js does not proxy this backend) |
| Auth | Valid admin JWT; `GET /api/admin/quotations` without token → **401** |
| Migrations | `yarn migrate` + `system_kw` column (bootstrap also runs `ensureSystemKwColumn`) |

**Typical causes:** connection refused (wrong port), **401** (expired token), **500** (missing column before migrate).

### Revenue correct, kW still 0

1. Network tab: approved row must include **`systemKw` > 0** and/or **`products.panelSize` + `panelQuantity`**.
2. Confirm response is from **deployed** API (not cached old build).
3. If `products: {}` and no `systemKw`: missing `quotation_products` row — run product save or backfill script.
4. Date filter on Overview uses **`statusApprovedAt`**, not `createdAt`.

---

## 17. Payment Management → Admin Installation (June 2026)

**Status: implemented in repo.** **Production blocker:** if Installation tab is empty after hard refresh, production API is missing this deploy and/or DB columns — see **`BACKEND_INSTALLATION_RELEASE.md`** (SQL, curl QA, deploy checklist).

Account team releases approved quotations to the installer pipeline; admin Installation tabs and the installer dashboard only show **released** rows. Metering advance is **manual** (admin “Send to Metering”).

### 17.1 — Send to Installer (Account / Payment Management)

`PATCH /api/quotations/{id}/installation-release` (account-manager or dealer admin)

```json
{
  "installationReadyForInstaller": true,
  "installationReleasedAt": "2026-06-05T10:30:00.000Z"
}
```

Persists:

| Column | Value |
|--------|--------|
| `installation_ready_for_installer` | `true` |
| `installation_released_at` | ISO timestamp (body or server `now`) |
| `installation_status` | `pending_installer` |

**Code:** `controllers/quotationController.ts` → `updateQuotationInstallationRelease`.

### 17.2 — List GET must echo release + installation fields

| Endpoint | Consumers |
|----------|-----------|
| `GET /api/admin/quotations` | Admin → Installation tab; optional `?operationalView=installer` |
| `GET /api/quotations?status=approved` | Account Management — “Sent to installer” badge |
| `GET /api/installer/quotations` | Installer dashboard |

Each row includes (camelCase + snake_case aliases where noted):

- `installationReadyForInstaller` / `installation_ready_for_installer`
- `installationReleasedAt` / `installation_released_at`
- `installationStatus` / `installation_status`
- `installationScheduledAt`, `installationTeamId` (when set)
- Installation photo URLs after upload (`installationPhotoUrls`, `documents`, `installationFieldUrls`)

**Code:** `quotationAdminMetadataFields`, `meteringWorkflowApiFields`, `mapInstallationDocumentsForApi`.

### 17.3 — Release gate (installer queue)

Include a quotation **only if**:

```
installation_ready_for_installer = true
OR installation_released_at IS NOT NULL
```

**Do not** include approved quotations that were never sent from Payment Management (default `installation_status = pending_installer` alone is **not** enough).

**Code:** `constants/workflowQueues.ts` → `buildReleasedToInstallerWhere()`; used by:

- `GET /api/installer/quotations` (`getInstallerQueue`)
- `GET /api/admin/quotations?operationalView=installer`
- `GET /api/admin/quotations?scope=installer_queue`

### 17.4 — Pending vs Approved (Installation tabs)

| Tab | Backend filter (client may refine) |
|-----|-------------------------------------|
| **Pending Installation** | Released + `pending_installer` / `installer_in_progress` / no completion photos |
| **Approved Installation** | Released + `installer_approved` (or completion image URLs on GET) |

`?status=approved` on installer/admin installer queue maps to **`installer_approved` only** (not Baldev/metering).

### 17.5 — Manual metering (no auto-advance)

| Event | `installation_status` |
|-------|------------------------|
| Installer uploads photos + submits | `installer_approved` (**not** `pending_metering` / `pending_baldev`) |
| Admin clicks **Send to Metering** | `pending_metering` via `PATCH /api/admin/quotations/{id}/installation-status` or metering status PATCH |

`deriveMeteringStatus` returns `null` until the row is actually in `pending_metering`+ so Installation rows do not appear in Metering tabs prematurely.

### 17.6 — QA checklist

| Scenario | Expected |
|----------|----------|
| Approve but don’t send | **Not** in Installation / installer queue |
| Send from Payment Management | Appears in **Pending Installation** |
| Refresh / different browser | Still visible (server persistence) |
| Upload photos | Moves to **Approved Installation** (`installer_approved`) |
| Send to Metering | Leaves Installation; shows in Metering queue |

### 17.7 — DB columns (optional migration already applied)

`installation_ready_for_installer`, `installation_released_at`, `installation_status`, `installation_scheduled_at`, `installation_team_id` on `quotations`.

**Full spec:** `BACKEND_INSTALLATION_RELEASE.md`

---

## 21. Quotations tab → Send to Metering (§L.1)

**Status: implemented** — dedicated route + early handoff from `pending_installer` (Jul 2026).

### Symptom → fix

| Issue | Cause | Fix |
|-------|-------|-----|
| PATCH returns **403** | Handler required quotation `req.dealer` admin only | Inventory admin JWT allowed via `hasAdminQuotationAccess()` |
| PATCH **200** but Metering empty | Metering queue required PM release | `getMeteringQueue` — no release gate for metering pipeline rows |
| Installation still shows row | Wrong filter | `pending_metering` ∉ `INSTALLER_RELEASE_STATUSES` |
| **400** `Cannot send to metering from installation status 'pending_installer'` | Allowed-from set required `installer_approved` | Allow `pending_installer` / `installer_in_progress` for admin; preferred `.../send-to-metering` |

### Minimum deliverable

**Preferred:** `PATCH|POST /api/admin/quotations/{quotationId}/send-to-metering`

**Fallback:** `PATCH /api/admin/quotations/{quotationId}/installation-status`

```json
{
  "installationStatus": "pending_metering",
  "meteringStatus": "pending_metering",
  "force": true,
  "adminOverride": true,
  "allowFromPendingInstaller": true,
  "source": "admin"
}
```

| Item | Detail |
|------|--------|
| Auth | Quotation admin **or** inventory `admin` / `super-admin` |
| Persist | `installation_status = pending_metering` |
| GET | `meteringStatus` derived on list/detail |
| Early send | From `pending_installer` OK (no `installer_approved` required) |
| Idempotent | Re-send → **200** |
| Photo upload | `installer_approved` only until explicit PATCH |
| Partial | `installer_partial_approved` still **400** |

### Frontend retry order

`lib/api.ts` → `sendQuotationToMetering` → `/send-to-metering` → installation-status / workflow-status / metering-status aliases → 2-step promote.

### QA

1. Send while `pending_installer` → **200**.
2. `GET /api/metering/quotations?status=processing` includes row (without PM release).
3. Absent from installer queue.
4. Double Send → **200**.
5. Admin Metering + Metering-role login both show Meter Pending.

**Full spec:** `BACKEND_CHANGES_REQUIRED.md` §L.1. **Reference:** `BACKEND_SEND_TO_METERING.ts` (+ `BACKEND_ADMIN_QUOTATION_STATUS.ts`).

---

## 18. Inventory — decimal prices, product unit, kg → pieces (June 2025)

**Status: implemented in repo.** **Full spec:** `BACKEND_CHANGES_DECIMAL_PRICE_KG_TO_PIECES.md`

Product Manager / Super Admin **Add Product** and **Add Stock**: decimal prices, `unit` on every product, kg catalog items saved as **Pieces** with integer quantity and per-piece price.

### 18.1 — Decimal prices

- `unit_price`, `selling_price`, `default_price`, `cost_price` → `DECIMAL(10,2)` (products may use `DECIMAL(12,2)`).
- Accept `85.45`, `153.00`; reject negatives only.
- **Code:** `utils/productUnit.ts` → `roundProductPrice()`; `validations/productValidations.ts`

### 18.2 — Product `unit` column (required)

```sql
ALTER TABLE products ADD COLUMN IF NOT EXISTS unit VARCHAR(50);
```

| Operation | Behavior |
|-----------|----------|
| `POST /api/products` | Accept `unit`: `Meters`, `Quantity`, `Pieces`, `Kilograms`, … |
| `PUT /api/products/:id` | Accept `unit`; `PUT { "unit": "Quantity" }` only is valid |
| `GET /api/products` | Return `unit` on every row (e.g. `900 Meters`, `69 Quantity`) |

Codes normalized on save: `PCS`→`Pieces`, `KGS`→`Kilograms`, `MTR`→`Meters`, `NOS`→`Quantity`.

**Code:** `models/Product.ts`, `controllers/productController.ts`, `utils/productApiFormat.ts`

### 18.3 — Kg → pieces (frontend only; backend stores finals)

| User enters | API receives |
|-------------|--------------|
| 10.5 kg | `quantity: 23` (pieces) |
| ₹340/kg × 0.45 kg/piece | `unit_price: 153.00` (per piece) |
| Catalog KGS | `unit: "Pieces"` |

**Not sent:** `total_weight_kg`, `weight_per_piece_kg`, `price_per_kg`. No server-side conversion.

### 18.4 — Unit validation (fixes 400)

- Accept display names + codes; **no** catalog-unit mismatch (ex-KGS → `Pieces` OK).
- Omit `unit` on update → leave unchanged.

### 18.5 — Stock rules

- `stock_to_add` = integer pieces; `new_qty = current + stock_to_add`.
- Structural/KGS items (nut bolts, J hooks) — serial numbers optional.

### 18.6 — QA checklist

| Test | Expected |
|------|----------|
| Create `unit_price: 85.45` | GET returns `85.45` |
| Create kg product `quantity: 23`, `unit: "Pieces"`, `unit_price: 153.00` | 201, no 400 |
| `stock_to_add: 11` | Quantity +11 pieces |
| Custom product `unit: "Meters"` | GET returns `unit` |
| `PUT` only `{ "unit": "Quantity" }` | Unit updates |

---

## 19. Admin Visitor Reports — `GET /api/admin/visits` (June 2026)

**Status: implemented.** Admin panel **Visitor Reports** tab loads all visits with filters. Until deployed, frontend shows “endpoint not available”.

### 19.1 — Endpoint

```
GET /api/admin/visits
Authorization: Bearer {admin_token}
```

**Fallback:** `GET /api/visits` when JWT is quotation **dealer admin** (`role=admin`) — same payload.

| Actor | `/admin/visits` | `/visits` |
|-------|-----------------|-----------|
| Quotation / inventory admin | ✅ | ✅ (fallback) |
| Dealer (non-admin) | 403 | Own dealer visits only |
| Visitor | 403 | 403 |

### 19.2 — Query parameters

| Param | Purpose |
|-------|---------|
| `status` | `pending`, `approved`, `completed`, `incomplete`, `rejected`, `rescheduled`, or `all` |
| `visitorId` | Filter by `visit_assignments.visitorId` |
| `startDate` / `endDate` | `YYYY-MM-DD` on `visitDate` |
| `search` | Customer, quotation id, location, visitor/dealer name |
| `page` / `limit` | Pagination (`limit` max **2000** — frontend uses `limit=2000&status=all`) |

### 19.3 — Response row (each visit)

`id`, `quotationId`, `dealerId`, `visitDate`, `visitTime`, `location`, `status`, `visitors[]` → `{ visitorId, visitorName }`, `customer` → `{ firstName, lastName, mobile }`, `dealer` → `{ id, firstName, lastName }`, `rejectionReason`, `notes` (when set). Shape mirrors `GET /api/visitors/me/visits` summary, scoped to all visits.

**Code:** `controllers/visitController.ts` → `getAdminVisits`; `utils/visitApiFormat.ts` → `formatAdminVisitReportRow`

### 19.4 — Details modal (no separate endpoint)

Admin **Details** reuses existing:

```
GET /api/quotations/{quotationId}/visits
```

Returns full **completion payload** per visit: `notes`, `length`, `width`, `height`, `unit`, `backLegFeet`, `midLegFeet`, `frontLegFeet`, `images`, `rowDiagramImage`, `meterImage`, presigned URLs (`resolveBrowsableMediaUrl`), `visitors[].visitorName`, `customer.firstName` / `lastName`.

Frontend fallback (works today): same per-quotation GET in a loop — `GET /admin/visits` replaces that for the **list**.

### 19.5 — List vs modal fields

| Endpoint | Media URLs | Names |
|----------|------------|-------|
| `GET /admin/visits` (default) | Omitted (faster) | `visitors[].visitorName`, `customer.*`, `dealer.*` |
| `GET /admin/visits?includeMedia=true` | Included | Same |
| `GET /quotations/{id}/visits` | Included (modal) | Full completion + names |

### 19.6 — QA

| Test | Expected |
|------|----------|
| Admin `GET /admin/visits?limit=2000&status=all` | 200, `data.visits[]` with names (no broken S3 on list) |
| `GET /quotations/{id}/visits` as admin | Completion fields + browsable image URLs |
| Dealer token on `/admin/visits` | 403 |
| `visitorId={uuid}` | Only visits with that assignment |
| `search=JAGDISH` | Rows matching dealer/visitor/customer/location |

**Full spec:** `BACKEND_CHANGES_REQUIRED.md` §Z / §Z.11

---

## 20. Final confirmation document uploads (§M)

**Status: implemented**

### Symptom → cause

Admin **Final Confirmation** tab uploads fail with **400** `Invalid quotation document payload` when the client uses **`PATCH /api/quotations/{id}/documents`** — that route enforces KYC text fields (`phoneNumber`, `emailId`, `electricityKno`) for dealer JWTs.

### Minimum deliverable

| Item | Implementation |
|------|----------------|
| **Preferred** | `POST /api/admin/quotations/{id}/final-confirmation-documents` |
| **Baldev** | `POST /api/baldev/quotations/{id}/final-confirmation-documents` |
| **Roles** | `admin`, `super-admin`, `super-admin-manager`, `baldev`, `confirmation` |
| **Fields** | `customerFinalBillFile`, `panelWarrantyFile`, `inverterWarrantyFile`, `workCompletionWarrantyFile` |
| **Partial** | Any subset per request |
| **Storage** | S3 + `quotation_documents` columns; GET returns `*FileUrl` presigned aliases |
| **KYC PATCH** | Unchanged — do **not** use for final confirmation |

### Frontend retry order

1. `POST /api/admin/quotations/{id}/final-confirmation-documents` (batch multipart)
2. On **404**: `POST /api/admin/quotations/{id}/final-confirmation-documents/upload` (`field` + `file`)
3. On **404**: `POST /api/quotations/{id}/documents/upload` (`field` = one of four keys + `file`)

### QA

1. Upload one PDF → **200**; `GET /api/admin/quotations/{id}` shows `customerFinalBillFileUrl`.
2. Upload second slot in separate request → prior slot preserved.
3. Baldev JWT on `/api/baldev/…/final-confirmation-documents` → **200**.
4. Wrong field name `finalBill` → **400** (not **500**).
5. KYC PATCH with only `panelWarrantyFile` + dealer JWT → **200** (skip KYC when final-confirmation-only).

**Full spec:** `BACKEND_CHANGES_REQUIRED.md` §M. **Reference:** `BACKEND_ADMIN_QUOTATION_STATUS.ts` → `postAdminFinalConfirmationDocuments`.

---

## 13. Installation Partial Approved + multi PI + Metering fields (Jul 2026)

**Full handoff:** `BACKEND_INSTALLATION_PARTIAL_AND_METERING.md`.

| Area | Backend |
|------|---------|
| Status | `installer_partial_approved` + flags `installationPartialApproved` / `At` |
| Upload | Accepts status + `existingInstallationImageUrlsJson` + `existingPiUploadUrl(s)Json` |
| Multi PI | Repeated `piUpload`; GET returns `piUploadUrls[]` (+ singular) |
| Metering | Persist `meteringRemarks` + `meteringAuthorizedRepresentative`; echo on lists |
| Send to Metering | **Blocked** until `installer_approved` (partial cannot advance) |

### QA

1. Partial upload → Partial Approved tab; not Approved Installation.
2. Complete & Approve → `installer_approved`; partial flags cleared.
3. Partial → Send to Metering → **400**.
4. 2+ PI → `piUploadUrls.length >= 2` on GET.
5. Metering remarks + authorized representative survive refresh.

---

## 14. Meter Installation Pending + WCC fields (Jul 2026)

**Full handoff:** `BACKEND_METER_INSTALLATION_PENDING.md`.

| Area | Backend |
|------|---------|
| Status | `meter_installation_pending` (+ `meterInstallationPendingAt`) |
| From | `metering_approved` → MIP via admin/metering PATCH |
| To MCO | `meter_installation_pending` → `mco` (legacy `metering_approved` still allowed) |
| Details POST | `meterInstallationPhoto`, `plantLivePhoto`, `discomLocation`, WCC fields |
| GET echo | Public/presigned photo URLs + names; `discomLocation` |

### QA

1. Meter in Discom → To Meter Installation Pending → status survives refresh.
2. MIP Update uploads 2 photos → GET returns browsable URLs.
3. WCC save Discom + Assigned + optional location → Meter Pending after stage set.
4. MIP → To MCO → `mco`.

---

## 13b / §13 (frontend) — Admin Product Needed (installation-pending brand dashboard) (Jul 2026)

**Frontend:** Admin Panel → Overview → **Product Needed**  
**API:** `GET /admin/product-needed` via `api.admin.productNeeded.getAll`  
**Reference:** [`BACKEND_ADMIN_PRODUCT_NEEDED.ts`](./BACKEND_ADMIN_PRODUCT_NEEDED.ts)  
**Client:** `lib/admin-product-needed.ts`, `lib/load-admin-product-needed.ts`

### Goal

Procurement dashboard for **installation-pending jobs only** (same gate as Admin → Pending Installation):

- One **brand card** per panel brand with wattage / set lines
- One **brand card** per inverter brand with kW / set lines
- “As per the set” with missing qty → **1 set per job** (2 Tata jobs = **2 sets**)

SPA already aggregates from `GET /admin/quotations` when this route is missing.

### Required backend

1. **`GET /admin/product-needed`** (admin JWT only)
2. Query params:

| Param | Notes |
|-------|--------|
| `scope` | `installation_pending` (default). **Do not** require `tab=file_login` |
| `dealerId`, `search`, `startDate`, `endDate` | Optional |
| `dateField` | `installation_released` (default) or `created` |
| `page`, `limit` | Default 500, max 2000 |

3. **Eligibility** (Pending Installation only):
   - Released / sent to installer
   - Status in `pending_installer`, `installer_in_progress`
   - **Exclude** partial approved, `installer_approved`, metering, baldev/completed, `installerApprovedAt`
4. Each row: structured **`panelLines`** + **`inverterBrand` / `inverterSize` / `inverterQuantity`**
5. Optional **`data.aggregates`** on the **full filtered set** before pagination (`buildBrandAggregates`)
6. Keep `GET /admin/quotations` release flags + products for SPA fallback

### Response shape (minimum)

```json
{
  "success": true,
  "data": {
    "rows": [
      {
        "quotationId": "QT-…",
        "dealerId": "…",
        "customerName": "…",
        "customerMobile": "…",
        "dealerName": "…",
        "systemKw": "5kW",
        "systemType": "DCR",
        "panels": "Waaree 540W × 10",
        "inverter": "Vsole/Xwatt · 5kW",
        "panelLines": [{ "brand": "Waaree", "size": "540W", "quantity": 10 }],
        "inverterBrand": "Vsole/Xwatt",
        "inverterSize": "5kW",
        "inverterQuantity": 1,
        "installationReleasedAt": "2026-07-01T10:00:00.000Z",
        "quotationStatus": "approved"
      }
    ],
    "aggregates": {
      "jobCount": 22,
      "totalPanels": 151,
      "totalInverters": 22,
      "panels": [
        {
          "brand": "Waaree",
          "totalQuantity": 63,
          "jobCount": 8,
          "sizes": [
            { "size": "540W", "quantity": 54, "jobCount": 7, "unit": "panels" },
            { "size": "560W", "quantity": 9, "jobCount": 1, "unit": "panels" }
          ]
        },
        {
          "brand": "Tata",
          "totalQuantity": 2,
          "jobCount": 2,
          "sizes": [
            { "size": "As per the set", "quantity": 2, "jobCount": 2, "unit": "sets" }
          ]
        }
      ],
      "inverters": []
    },
    "pagination": { "page": 1, "limit": 2000, "total": 22, "totalPages": 1 }
  }
}
```

### Checklist

- [ ] `GET /admin/product-needed?scope=installation_pending` → **200** (admin)
- [ ] Dealer / visitor → **403**
- [ ] Only Pending Installation jobs
- [ ] `panelLines` + wattage normalized (`540W`)
- [ ] Set packages qty `0` → **sets** (1 per job)
- [ ] Optional `aggregates.panels` / `aggregates.inverters`
- [ ] `dealerId` + date filters server-side
- [ ] SPA works if route **404** (quotation-list fallback)

### QA

1. Send to installer → appears; approve installation → leaves.
2. Two Adani jobs (540W×10, 620W×5) → **one Adani card**, two size lines.
3. Two Tata “As per the set” qty 0 → **2 sets**.
4. Filter by dealer → totals for that dealer only.
5. Non-admin → **403**.

---

## 16. Inventory — Review & Dispatch `dispatched_by_id` FK (Jul 2026)

**Frontend:** Inventory → Review & Dispatch  
**Failing call (before fix):** `POST /api/stock-requests/:id/dispatch` → FK `stock_requests_dispatched_by_id_fkey`

**Cause:** Quotation Admin JWT `sub` is a Dealer id, not an inventory `users.id`.

**Shipped:**

| Piece | Implementation |
|-------|----------------|
| Resolve/upsert before update | `resolveInventoryDispatchedBy` in `utils/resolveInventoryCreatedBy.ts` |
| Dispatch handler | `controllers/stockRequestController.ts` → `dispatchStockRequest` |
| Missing actor | **400** `INV_USER_MISSING` (never raw Postgres FK as sole message) |

**Order:** body `dispatched_by_id` / `dispatched_by` / `dispatchedById` / `dispatchedBy` (if in users) → JWT id if in users → upsert JWT into users → else `INV_USER_MISSING`.

**Ref:** `BACKEND_STOCK_REQUESTS_DISPATCHED_BY.ts` (same bridge idea as §14 `created_by`).

**QA:** Quotation Admin → Review & Dispatch → **200** `status: dispatched`; `dispatched_by_id` exists in `users`; no FK error.

---

## 20. Inventory — `sales_created_by_fkey` on POST /sales (Jul 2026)

**Frontend:** Quotation Admin → Inventory → Agent → **New B2B / B2C Sale** → **Record Sale**  
**Failing call (before fix):** `POST /api/sales` → **500**  
**Live error:** `insert or update on table "sales" violates foreign key constraint "sales_created_by_fkey"`

### Root cause

Same as §14 / §16: Quotation Admin JWT `sub` is written to `sales.created_by`, but that id is **not** in inventory `users`.

### Shipped

| Piece | Implementation |
|-------|----------------|
| Resolve/upsert before INSERT | `resolveInventorySaleCreatedBy` in `utils/resolveInventoryCreatedBy.ts` |
| Create handler | `controllers/salesController.ts` → `createSale` |
| Missing actor / FK | **400** `INV_USER_MISSING` (never raw Postgres FK as sole message) |

**Order:** body `created_by` / `createdBy` / `created_by_id` / `createdById` (if in users) → JWT id if in users → upsert JWT into users → else `INV_USER_MISSING`.

**Ref:** `BACKEND_SALES_CREATED_BY.ts`, `BACKEND_PRODUCTS_CREATED_BY.ts`, `BACKEND_STOCK_REQUESTS_DISPATCHED_BY.ts`

### QA

1. Quotation Admin → Agent → New B2B Sale → Record Sale → **201**
2. Row `created_by` exists in inventory `users`
3. No `sales_created_by_fkey` in response
4. Body `created_by` accepted when JWT user missing
5. After first success, `SELECT * FROM users WHERE id = '<jwt-sub>';` → row exists (upsert path)

---

## 21. Inventory — Agent sale uses admin stock, not central (Jul 2026)

**Frontend:** Inventory → Agent → Sell from admin (e.g. CHAIRBORD HEAD OFFICE) → **Record Sale**  
**Failing call (before fix):** `POST /api/sales` → **400** `Insufficient central inventory for sale`

### Root cause

UI checks `admin_inventory` (Available > 0) and sends `adminId` / `sell_from_admin_id` / `stock_source: "admin"`, but Zod stripped those fields and the handler only read `admin_id` — then deducted `products.quantity` (central).

### Shipped

| Piece | Implementation |
|-------|----------------|
| Keep body aliases | `validations/salesValidations.ts` (+ `.passthrough()`) |
| Resolve admin warehouse | `parseSaleAdminIdFromBody` / `wantsAdminStockSource` in `salesController.ts` |
| Deduct admin only | `tryReduceAdminInventory` — never touch central when admin path |
| Persist warehouse | `sales.admin_id` (+ migration `20260729160000-add-admin-id-to-sales.js`) |
| Short stock | **400** `INSUFFICIENT_ADMIN_STOCK` (not the central message) |

**Ref:** `BACKEND_SALES_ADMIN_STOCK.ts`

### QA

1. Admin stock Available 130, central 0 → Record Sale → **201**
2. `admin_inventory.quantity` decreases; `products.quantity` unchanged
3. Sale without `admin_id` still uses central rules / central error message

**Deploy:** `yarn migrate` (adds `sales.admin_id`)

---

## 22. Inventory — Sale line items must persist & return qty / unit_price (Jul 2026)

**Frontend:** Quotation Admin → Inventory → **Agent** → Sales History → **View items**  
(also Approvals → Pending Sales → View items)

**Live UI bug (before fix):** Expanded items show `Qty 0.00 × ₹0 = ₹104` — amount present, qty/price missing or zero.

### Root cause

POST/GET either ignored `items[].quantity` / `unit_price` aliases (`subtotal` as line amount), or returned DECIMAL fields without numeric coerce / `subtotal` aliases the UI expects.

### Shipped

| Piece | Implementation |
|-------|----------------|
| Incoming aliases | `normalizeIncomingSaleItem` — `qty` / `unitPrice` / `subtotal` → `line_total` |
| Persist on create | `SaleItem.create` writes `quantity`, `unit_price`, `gst_rate`, `line_total` as numbers |
| Sale money | `resolveSaleMoneyFields` — body `subtotal` / `tax_amount` / `total_amount` or recompute |
| GET serialize | `serializeSaleItemApi` — numbers + `subtotal`/`qty`/`rate` aliases + nested `product: { id, name }` |
| DECIMAL getters | `models/SaleItem.ts` return Numbers |

**Ref:** `BACKEND_SALES_LINE_ITEMS.ts`, `utils/saleLineItemsApi.ts`

### QA

1. Agent → New B2B Sale → qty 2 @ ₹100 → Record Sale → **201**
2. `GET /sales/:id` → `items[0].quantity === 2`, `unit_price === 100`, `subtotal === 200`
3. Sales History → View items → **not** `0.00 × ₹0`
4. Stock deduct (§21) uses the same persisted quantity

---

## 23. Quotations — Additional quotation + restore current (Jul 2026)

**Frontend:** Quotations → Actions → **Create another quotation** opens New Quotation with customer locked; save creates a **new** row; old stays.  
**List UI:** One visible row per customer (current); **History** dialog lists older versions and **Restore as current**.

### Root cause

`POST /quotations` rejected a second quotation for the same mobile. Without `is_current` / restore API, Create another hit **409** and Restore only worked via `localStorage` on that device.

### Shipped

| Piece | Implementation |
|-------|----------------|
| Migration | `isCurrent` BOOLEAN NOT NULL DEFAULT true + backfill newest-per-customer; `sourceQuotationId` / `notes` |
| Allow second create | `allowAdditionalQuotation` / `allowDuplicateMobile` / `sourceQuotationId` → skip 409; insert new row; do not overwrite old |
| Current flag | New row `isCurrent=true`; siblings for same customer `false`; store `sourceQuotationId` when sent |
| Restore | `POST …/restore-current` (+ `POST …/set-current`, `PATCH …/:id` `{ isCurrent: true }` fallbacks) |
| GET list/detail | `isCurrent` / `is_current` + optional `sourceQuotationId` on every row |

**Ref:** `BACKEND_QUOTATION_SYSTEM_HISTORY.ts`, `utils/quotationAdditionalCreate.ts`

### QA

1. Create another quotation (new system) → **201** new id; old kept; new `isCurrent=true`  
2. List returns both; History can Restore old → old current, new previous  
3. Same mobile **without** flags → still **409**  
4. No rows deleted; products unchanged per id  

**Deploy:** `yarn migrate`

---

## 24. Metering FILE STATUS (Payment Management + dashboards) (Jul 2026)

**Frontend:** Account → Payment Management **FILE STATUS → Metering**; dealer journey panel uses the same rules (`resolveMeteringJourneyStatus`).

### Mapping

| Admin Metering tab | Persist / return | UI label |
|--------------------|------------------|----------|
| Meter Pending | `pending_metering` | **Pending** |
| Meter in Discom | `metering_approved` | **In Progress** |
| WCC Pending | `meteringWccAfterDiscom: true` | **In Progress** |
| Meter Installation Pending | `meter_installation_pending` | **In Progress** |
| Final Step | `mco` | **Completed** |

### Shipped

| Piece | Implementation |
|-------|----------------|
| Persist stages + WCC | Existing metering PATCH / admin WCC routes |
| List GET fields | `meteringStatus` / `meteringWccAfterDiscom` on `/quotations`, `/admin/quotations`, `/metering/quotations` |
| Pre-computed journey | `journeyStageProgress.metering` + `meteringStatusLabel` / `meteringFileStatus` via `deriveMeteringStage` (§24 rules) |

**Ref:** `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts`, `utils/paymentExcelJourneyStatus.ts`

### QA

1. Meter Pending → Metering **Pending**  
2. Discom / WCC / Meter Installation → **In Progress**  
3. Final Step → **Completed**  
4. Refresh on another device — labels from API  

---

## 25. Installation FILE STATUS + Account filter = Admin Installation tabs (Aug 2026)

**Frontend:** Account → Payment Management **FILE STATUS → Installation** + filter  
(`installation:pending` / `installation:in_progress` / `installation:completed`)

### Problem

Admin **Pending Installation** (~27) vs Account **Installation · Pending** (~2) — list omitted release/partial flags, or mapped `installer_in_progress` → In Progress instead of Pending.

### Mapping

| Admin tab | Persist / return | UI label |
|-----------|------------------|----------|
| Pending Installation | `pending_installer` / `installer_in_progress` + release flags | **Pending** |
| Partial Approved | `installer_partial_approved` / `installationPartialApproved` | **In Progress** |
| Approved Installation | `installer_approved` + `installerApprovedAt` | **Approved** |

`installer_in_progress` stays **Pending** (not In Progress).

### Shipped

| Piece | Implementation |
|-------|----------------|
| Send to Installer | `PATCH …/installation-release` → release flags + prefer `pending_installer` |
| Partial / Approve | Existing workflow uploads persist partial + `installer_approved` / `installerApprovedAt` |
| GET approved list | `installationStatus`, release flags, `installationPartialApproved`, `installerApprovedAt` |
| Pre-computed | `journeyStageProgress.installation` + `installationFileStatus` via `deriveInstallationStage` (§25) |

**Ref:** `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts`, `utils/paymentExcelJourneyStatus.ts`

### QA

1. Send N files to installer → Admin Pending = N  
2. Account → Installation · Pending → **same N**  
3. Partial Approved → leaves Pending; under In Progress  
4. Complete & Approve → **Approved**; Pending count −1  

---

## 26. Installation completion upload — Multer “Unexpected or too many file fields” (Aug 2026)

**Frontend:** Admin / Installer → **Complete & Mark as Approved** / **Partial Approved**  
**Toast:** `Upload failed — Unexpected or too many file fields`

### Cause

Completion `POST …/documents` used a Multer allow-list that rejected client field names, or FE fell through to KYC `POST /quotations/:id/documents`.

### Shipped

| Piece | Implementation |
|-------|----------------|
| Multer | `handleInstallerMultipart` uses `.any()` + `limits.files: 250` (no LIMIT_UNEXPECTED_FILE by field name) |
| Routes | `POST /api/installer/quotations/:id/documents` (admin OK); `POST /api/admin/quotations/:id/installer-documents` (+ aliases) |
| Fallback | `POST /api/quotations/:id/documents` detects completion multipart → installer handler (KYC stays on **PATCH**) |
| Field order | `installerCompletionImageFieldOrderJson` maps aggregate files → columns |
| Persist | `installer_approved` / `installer_partial_approved` + media URLs on GET |

**Ref:** `BACKEND_INSTALLATION_COMPLETION_MULTER.ts`, `routes/installerRoutes.ts`

### QA

1. Admin upload photos → Complete & Approve → **200**, no Multer toast  
2. Partial Approved → **200**, status `installer_partial_approved`  
3. Keep existing URLs + add one photo → **200**  
4. Installer JWT on `/installer/…/documents` → **200**  

---

## 14. Inventory — Tally Purchase import `POST /products` (Jul 2026)

**Frontend:** Inventory → Add New Product → **Import stock from Tally Purchase JSON**  
**Failing call (before fix):** `POST /api/products` → **500** `{ error: "Server error" }`

### Frontend mitigation (already shipped)

1. `POST /products` — name, model, category, qty, unit (`NOS`), cost — **no** `serial_numbers`
2. `PUT /products/:id` — `stock_to_add: 0` + `serial_numbers` JSON string

### Backend (implemented in this repo)

| Change | File |
|--------|------|
| Allow create **without** serials for Panels/Inverters (attach on PUT) | `controllers/productController.ts` |
| Accept `serial_numbers` as JSON **string or array** | `validations/productValidations.ts` |
| Return real error message/`code` on create failure (not bare `"Server error"`) | `createProduct` catch |
| Units `NOS` / `PCS` / `MTR` / `KGS` (+ display aliases) | `utils/productUnit.ts` |
| Do not init S3 unless an image file is present | already |

### Checklist

- [x] `POST /products` JSON without image → **201**
- [x] Create Inverter/Panel with qty and **no** serials → **201**
- [x] `PUT /products/:id` with `serial_numbers` string → attaches serials
- [x] Duplicate serial → **400** with clear message
- [x] 500 responses include exception message / `code`

### QA

1. Import Tally Purchase JSON with Inverter + 2 serials → product + both serials.
2. Same voucher twice → clear duplicate error (no opaque 500).
3. Create without photo works when AWS is misconfigured.

---

## 28. Admin — Product Needed (alias)

> Canonical section is **§13b / frontend §13** above. Kept for older links that pointed at §28.

**Reference:** `BACKEND_ADMIN_PRODUCT_NEEDED.ts`

---

## 15. Calling / HR uploads — FCFS + Unassigned → 0 (Jul 2026)

**Symptom:** `/current` 500; HR Unassigned badges (193, 97, …) stuck; dealers see empty Current Lead.

**Shipped:**

| Piece | Implementation |
|-------|----------------|
| `/current` + `/next` always **200** | `getDealerCallingQueueCurrent` / `Next` — empty on error, never SYS_001 |
| FCFS allocate | `promoteQueuedLeadIfSlotAvailable` + SKIP LOCKED; stuck reclaim |
| **`POST …/assign-unassigned`** | Default **`active_cap`** (1 open / dealer) + **`rebalance`**; opt-in `round_robin_all` |
| Upload `assignmentMode=round_robin_all` | Assign **every** new row (ignore `activeLimitPerDealer` leftovers) |
| Upload Zod | `activeLimitPerDealer` / `activeLeadsLimit` **1..50** (SPA sends `1`; do **not** send >50 — use `round_robin_all` to assign all) |

**Refs:** `BACKEND_ASSIGN_UNASSIGNED.ts`, `BACKEND_CALLING_QUEUE_CURRENT.ts`, `BACKEND_MANAGE_DEALERS.md`

**QA (Manage dealers):** 7 dealers / ~4918 rows → Assigned ≈ **7**, Unassigned ≈ **4910** (not Assigned 4916). `/next` after Complete claims next Unassigned.

### §15-D — HR Manage dealers / Add dealers (replace pool) — **Done**

**Full handoff:** **`BACKEND_MANAGE_DEALERS.md`** · reference **`BACKEND_ASSIGN_UNASSIGNED.ts`**

| Piece | Implementation |
|-------|----------------|
| `PATCH …/uploads/:uploadId/dealers` `{ dealerIds, mode: "replace" }` | `updateHrUploadDealerPool` — overwrites `calling_lead_upload_batches.assignedDealers` |
| Aliases | calling-uploads PATCH, uploads PUT, admin PATCH, POST add-dealers |
| Does not reassign | Completed leads untouched; pool replace does not change lead assignees |
| Then FE | `POST …/assign-unassigned` `{ assignmentMode: "active_cap", activeLimitPerDealer: 1, rebalance: true }` — **not** `round_robin_all` |
| GET uploads | Echoes `dealerIds` + dealers with `name` |

**Code:** `controllers/callingLeadController.ts` (`activeCapAssignUnassignedLeadsForBatch`, `assignHrUploadUnassigned`), `routes/hrLeadRoutes.ts`, `routes/adminRoutes.ts`

### §15-C-2 — Upload CSV must never 500 on Assign Leads (Jul 2026)

**Symptom:** `POST /api/hr/leads/upload-csv` → delay → **500 Internal server error**. Zod is fine (`activeLimitPerDealer=1`).

**Shipped in `uploadCallingLeadsCsv`:**

| # | Fix |
|---|-----|
| 1 | Unknown dealers → **400 VAL_002** before insert |
| 2 | CSV parse try/catch → **400 VAL_001** |
| 3 | Per-row insert + **SAVEPOINT** — unique → `skippedDuplicate`, continue |
| 4 | **Chunked inserts (500)** — avoids large-CSV timeout |
| 5 | Per-assign SAVEPOINT — try next / pool |
| 6 | Outer **SYS_001** includes truncated `e.message` |
| 7 | Zod max **50**; `assignmentMode=round_robin_all` ignores numeric cap |

**QA:**
```bash
curl -sS -X POST "$API/hr/leads/upload-csv" \
  -H "Authorization: Bearer $HR_JWT" \
  -F "file=@leads.csv" \
  -F "dealerIds[]=$DEALER1" \
  -F "activeLimitPerDealer=1"
# Expect 201 with created/assigned — NEVER 500
```

---

## 17. Metering — dual track (Meter process left + Bank process right)

**Frontend:** Admin → Metering, `/dashboard/metering`, Installer → Metering  
**Full handoff:** **`BACKEND_METERING_DUAL_TRACK.md`**  
**Meter stages:** `BACKEND_METERING_DISCOM_WCC_METER_INSTALL.md`

| Track | Tabs |
|-------|------|
| **Meter** (left) | Meter Pending → Discom → WCC Pending → Meter Installation Pending → Final Step |
| **Bank** (right, parallel, loan/mix only) | Bank Process → Pending Payment |

**Shipped:**

| Piece | Implementation |
|-------|----------------|
| Columns | `bankProcessDone`, `bankProcessDoneAt` — `20260725120000-bank-process-done.js`; Admin Banking details (`bankAssignedPersonName`, `bankRemarks`, `bankLocation`, `bankDocumentNames`) — `20260924120000-add-bank-process-detail-fields.js` |
| GET echo | `quotationPaymentApiFields` → `paymentType`, `bankProcessDone`(+At), bank name/IFSC, assigned person / remarks / location / document names; list also echoes `installments`/`paymentPhases` + `loanRemaining` for Admin Banking hide-rules (§50) |
| PATCH bank | `updateQuotationBankProcess` — `/admin|metering|quotations/…/bank-process` (+ payment-details + `PATCH /quotations/:id` fallbacks) |
| Installer auth | `authorizeMetering` / `authorizeMeteringOrAdmin` allow `installer` + installation-team; WCC + bank routes before admin-only gate |

**QA:** Loan row in Meter + Bank Process; mark bank done → Pending Payment, same Meter tab after refresh; Installer Metering queue no AUTH_004.

---

## 18. Document Submission — Property Documents (PDF) optional

**Frontend:** Dashboard / Quotations Document Submission — label has no `*`; client no longer blocks Submit when PDF is missing.

**Backend:** **`BACKEND_PROPERTY_DOCUMENT_OPTIONAL.md`**

### Required API change

On `PATCH /api/quotations/{quotationId}/documents` (KYC / customer documents):

1. Remove `propertyDocumentPdf` from any **required** file list (Zod / manual checks).
2. Do **not** return **400** when the property PDF part is omitted or when the quotation has never stored one.
3. Still accept and store the PDF when uploaded; leave null when never provided.
4. Keep `geotagRoofPhoto` / `customerWithHousePhoto` optional as today.

**Shipped:** KYC hard-requires only `phoneNumber` / `emailId` / `electricityKno`; `OPTIONAL_QUOTATION_DOCUMENT_MEDIA_FIELDS` documents the optional set; Zod uses `optionalMediaRef` so empty multipart values do not 400.

### QA

1. Submit documents without Property Documents PDF → **200**.
2. Later upload PDF only → persists; reopen shows View link.

---

## 19. Non-DCR 80kW set — Renew Energy / Waaree / Adani (Vsole/Xwatt)

**Frontend:** Non-DCR browse + PDF proposal  
**Full handoff:** **`BACKEND_NON_DCR_80KW.md`**

### Set prices (3-Phase, inverter 80kW Vsole/Xwatt)

| Panel brand | Set price |
|-------------|-----------|
| **Renew Energy** | ₹25,10,000 |
| **Waaree** | ₹25,90,000 |
| **Adani** | ₹25,90,000 |

### PDF panel ranges (persist `pdfPanelRangeKey`)

| Brand | Key | Label |
|-------|-----|-------|
| Renew Energy | `renew_energy_600_630` | 600W - 630W |
| Waaree | `waaree_580_620` (legacy `waaree_580_630`) | 580W - 620W N-Type Bifacial Topcon |
| Adani | `adani_600_630` | 600W - 630W |

### Other

- Allow brand **`Renew Energy`** (do not coerce to RenewSys / Adani).
- ≥20kW PDF: CT / BT + “As per the set” is **frontend-only**.
- `GET /quotations/pricing-tables` includes the three 80kW `nonDcr` rows + system presets.

### QA (short)

1. Save 80kW Renew Energy → GET echoes brand + `renew_energy_600_630` + subtotal 2510000.
2. Waaree / Adani same with their keys/prices.
3. Empty range key clears on PATCH.

---

## 27. Crompton DCR set — Premier Energy 600–610W + Crompton 3.6kW (1-Phase)

**Frontend:** DCR Browse → **Crompton set**  
**Full handoff:** **`BACKEND_CROMPTON_DCR_SET.md`** · helpers **`BACKEND_CROMPTON_DCR_SET.ts`** · impl **`utils/quotationCromptonDcr.ts`**

| System | Inverter | Set price |
|--------|----------|-----------|
| **3kW** | Crompton **3.6kW** | **₹2,10,000** |
| **5kW** | Crompton **3.6kW** | **₹2,95,000** |

### Package identity (persist + echo — do not coerce)

| Field | Value |
|-------|--------|
| `panelBrand` / `dcrPanelBrand` | **`Premier Energy`** |
| `panelType` (package marker) | **`Crompton set`** |
| PDF key | **`premier_energy_600_610`** → `600W - 610W Topcon Bifacial` |
| `inverterBrand` / `inverterSize` | **`Crompton`** / **`3.6kW`** |
| `acdb` / `dcdb` | **`Crompton (1-Phase)`** |

### Backend delivered

- [x] Allowlist `Premier Energy`, `panelType: Crompton set`, `Crompton`, `3.6kW`, `premier_energy_600_610`
- [x] `preserveCromptonSetIdentity` keeps Premier Energy brand + Crompton set marker (never Premier Energies Topcon)
- [x] Set-price by `panelType === "Crompton set"`: 3kW→210000, 5kW→295000; FE `subtotal` / `systemPrice` preferred; agent SKU overwrite skipped
- [x] `GET /quotations/pricing-tables` — Crompton DCR rows + system presets
- [x] Premier Energies Topcon column unchanged (`premier_600_625_bifacial_topcon`)

### QA (short)

1. Save Crompton set 3kW → GET: `panelBrand: "Premier Energy"`, `panelType: "Crompton set"`, Crompton inverter/ACDB, `premier_energy_600_610`, subtotal **210000**.
2. 5kW → **295000**.
3. Brand is not rewritten to Premier Energies.

---

## 28. Cash + loan amounts & installment payment modes (Account / Approve)

**Frontend:** Admin Approve + Approved list; Account Payment Management + Excel  
**Full handoff:** **`BACKEND_CASH_LOAN_AMOUNTS.md`** · helpers **`BACKEND_CASH_LOAN_AMOUNTS.ts`** · impl **`utils/cashLoanAmounts.ts`**  
**Also touch:** approve in `controllers/adminController.ts`, GET via `quotationPaymentApiFields`, installments in `updateQuotationPaymentDetails`

**Bug fixed:** Approve mix loan ₹2,00,000 + cash ₹70,000 (total ₹2,70,000) was showing as Loan ₹2,70,000 — amounts were not persisted.

### Rules

| `paymentType` | Persist | Phase `paymentMode` |
|---------------|---------|---------------------|
| **loan** | `loanAmount`; clear `cashAmount` | `loan` only |
| **cash** | clear both | cash / upi / cheque (no loan) |
| **mix** | both; sum === subtotal | loan **and** cash/upi/cheque |

### DB

```sql
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS loan_amount NUMERIC(14,2);
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS cash_amount NUMERIC(14,2);
```

Migration: `20260803120000-add-loan-cash-amount-to-quotations.js`

### Backend delivered

- [x] Approve persists `loanAmount` / `cashAmount`; mix validates sum === subtotal (**400** otherwise)
- [x] `paymentType` = `paymentMode` = body type; sync `filePaymentType`
- [x] Never store full subtotal as loan when mix was sent
- [x] GET list/detail echo `paymentType`, `loanAmount`, `cashAmount` (camel + snake)
- [x] Installment replace keeps loan/cash amounts; persists per-phase `paymentMode`; optional allowlist by type

### QA

1. Approve mix 200000 + 70000 on 270000 → GET both amounts + `paymentType: "mix"`.
2. Approve loan → `loanAmount` set, `cashAmount` null.
3. Approve cash → both null.
4. Reject mix when loan+cash ≠ subtotal.

---

## 29. Installation completion upload — “not allowed for this quotation state”

**Frontend:** Admin / Installer → **Complete & Mark as Approved** / **Partial Approved** (from **Pending**)  
**Toast:** `Upload failed — Installation upload not allowed for this quotation state`  
**File:** **`BACKEND_INSTALLATION_UPLOAD_STATE.ts`** · impl **`utils/installationUploadState.ts`** (also §26 Multer)

### Cause

`POST …/documents` rejected when `installation_status` was still **`pending_installer`** (or empty / `installer_partial_approved`) without force bypass.

### Backend delivered

- [x] Allow upload from `pending_installer` / empty / `installer_in_progress` / `installer_partial_approved` / `installer_approved` (re-edit)
- [x] Honor `force` / `adminOverride` / `allowFromPendingInstaller` **or** admin JWT
- [x] Persist body `installationStatus` = `installer_approved` | `installer_partial_approved` without requiring prior Start
- [x] If still pending and no target status → set `installer_in_progress`
- [x] Keep Multer allow-list from §26

### QA

1. Pending row → Admin Complete → **200**, not state toast → GET `installer_approved`.
2. Installer JWT from pending → **200**.
3. Already in metering without force → may still **409**.

---

## 30. Account Management — Cost of site (`siteCost`) — **no localStorage** (required for hard refresh)

**Frontend:** Account Management → Payment Management — Manage modal + payment **grid** (Cost of site / Profit)  
**Full handoff:** **`BACKEND_SITE_COST.md`** · pack: **`BACKEND_ACCOUNT_PAYMENT_MANAGEMENT.md`**  
**Code:** `utils/cashLoanAmounts.ts` (`parseSiteCostFromBody`, `serializeSiteCostFields`), `quotationPaymentApiFields`, `updateQuotationPaymentDetails`

**Why:** After Submit, Cost of site shows in the grid, but **hard refresh resets to ₹0** until GET echoes `siteCost` from DB.  
**No localStorage** — reload needs GET echo for **everyone** (all users/devices). Profit = FE-only `subtotal − siteCost` (do not store).

### Backend delivered (must ship — fixes hard refresh → ₹0)

- [x] DB column `site_cost` (`20260806120000-add-site-cost-to-quotations.js`)
- [x] `PATCH …/payment-details` `{ siteCost, replaceInstallments: false }` — save, **don’t wipe** installments
- [x] Same on `PATCH …/site-cost` + admin aliases (`/admin/quotations/:id/site-cost`, site-cost-only `/admin/…/payment-details`)
- [x] **GET** list/detail echo `siteCost` / `site_cost`
- [x] Accept `siteCost` on installment Submit with `phases`
- [x] Profit stays FE-only (`subtotal − siteCost`) — not stored

### Acceptance

Save ₹2,00,000 → GET returns it → **hard refresh** still shows Cost of site + Profit.

---

## 31. Account Management — Installment paid vs AM subtotal

**Bug:** `Total paid (126000) cannot exceed payable after discount (117000)` while AM Subtotal shows 126000.  
**Full handoff:** **`BACKEND_ACCOUNT_PAYMENT_MANAGEMENT.md` §D**

- [x] Cap = `subtotal − discountAmount` (not `amountAfterSubsidy − discount`)
- [x] Error: `Total paid (X) cannot exceed subtotal (Y)`
- [x] Status-only / site-cost PATCH (`replaceInstallments: false`, no phases): skip paid-vs-cap; do not wipe phases

### QA

Submit installments with total paid = AM subtotal → **200**. Refresh → phases persist.

---

## 32. Dealer Payments tab — read-only (`GET` approved list)

**Frontend:** Dealer nav → **Payments** (`/dashboard/payments`)  
**Full handoff:** **`BACKEND_DEALER_PAYMENTS.md`**  
**No new write API** — reuses Account Management–saved payment data.

### Backend delivered

- [x] `GET /api/quotations?status=approved` — dealer-scoped (`dealerId = auth.dealer.id`)
- [x] List echoes `paymentType`, `loanAmount` / `cashAmount`, `remaining` / `remainingAmount`, `installments` + `paymentPhases` (`paidAmount`, `paymentMode`)
- [x] Regular dealers **403** on `PATCH …/payment-details` (and installments / site-cost) via `authorizeAccountManagerOrAdminPayment`
- [x] AM / inventory admin / quotation-system admin still write as before

### QA

1. Dealer A → Payments → only A’s approved rows; Paid / Remaining / Cash+loan match AM.
2. Dealer PATCH payment-details → **403**.
3. After AM installment Save → dealer refresh updates Paid/Remaining (no localStorage).

---

## 33. Admin Users + multi-access Quotation / HR / Visitor (A–G)

**Frontend:** Admin → **Users** · access checkboxes · single `/login` · switch (Quotation / HR / Visitor / …)  
**Full handoff:** **`BACKEND_USER_ACCESS.md`** · **`BACKEND_USER_ACCESS.ts`**

**FE-only (no API):** nav header merge, Quotation dropdown, removing navbar **New Quotation**.

**Must ship A–G** (this repo: **Done**):

| # | What |
|---|------|
| **A–D** | Persist/return `access` on dealers + account-managers CRUD |
| **E** | Login returns `user.access` + JWT `access[]` |
| **F** | Guard by `role` **or** `access` |
| **G** | Quotation + Visitor APIs allow when `access` has those keys even if `role` is `hr` |

Example: `{ "role": "hr", "access": ["hr","quotation","visitor"] }` must open dealer/quotation and visitor APIs without **AUTH_004**; keep primary role as-is.

### Backend delivered

- [x] `access` on `dealers` + `account_managers`; GET/PUT dealers; GET/POST/PUT account-managers
- [x] `POST /auth/login` → `user.access` + JWT claim (role unchanged)
- [x] Middleware: allow if `role` **or** `access` matches section
- [x] `attachMultiAccessActors` — `req.dealer` / `req.visitor` from JWT `id` or same username/email
- [x] `GET /quotations` dealer-scoped when acting as quotation (not AM approved-only)
- [x] `GET /dealers/me` **200** even without a `dealers` row
- [x] HR-only (`access: ["hr"]`) still **403** on quotation/visitor APIs

### QA

1. Users tab badges persist after Edit checkboxes + reload.
2. `["hr","quotation"]` → `GET /quotations` **200** (own/empty, not AUTH_004); create quotation; calling-queue **200** or empty lead.
3. `["hr","visitor"]` → `GET /visitors/me/visits?status=all` **200** (empty `[]` OK).
4. `["hr"]` only → quotation/visitor APIs **403**.
5. Pure dealer / pure visitor unchanged.

---

## Related docs

| Doc | Section |
|-----|---------|
| `BACKEND_CHANGES_REQUIRED.md` | §7.7–7.8, dealer queue, §J, §X, **§L.1**, **§M**, **§N**, **§Z** |
| `API_ENDPOINTS_SUMMARY.md` | `GET /admin/visits` |
| `API_SPECIFICATION.txt` | §K Admin Visitor Reports |
| `BACKEND_INSTALLATION_RELEASE.md` | Installation release PATCH + GET contract |
| `BACKEND_INSTALLATION_PARTIAL_AND_METERING.md` | Partial Approved, multi PI, metering remarks |
| `BACKEND_METER_INSTALLATION_PENDING.md` | Meter Installation Pending + WCC / MIP photos |
| `BACKEND_CHANGES_DECIMAL_PRICE_KG_TO_PIECES.md` | Decimal prices + unit + kg→pieces |
| `BACKEND_ADMIN_QUOTATION_STATUS.ts` | Reference contracts |
| **`BACKEND_ADMIN_PRODUCT_NEEDED.ts`** | **§13** Admin Product Needed — installation-pending + brand aggregates |
| `BACKEND_SUPER_ADMIN_QUOTATION_LOGIN.ts` | Super-admin `/auth/login` + shared JWT for inventory |
| `BACKEND_FINAL_SETTLEMENT.ts` / `.md` | Final Settlement persist + GET |
| `BACKEND_SEND_TO_METERING.ts` | Admin pending_installer → pending_metering |
| **§14** (this file) | Inventory Tally import — `POST /products` + serial attach on PUT |
| **§15** (this file) | Calling `/current` 500 + FCFS + Unassigned → 0 |
| **`BACKEND_ASSIGN_UNASSIGNED.ts`** | **§15-C** `POST …/assign-unassigned` + upload `round_robin_all` |
| **`BACKEND_MANAGE_DEALERS.md`** | **§15-D** HR Add dealers — replace pool + assign-unassigned |
| **`BACKEND_CALLING_QUEUE_CURRENT.ts`** | **§15** `/calling-queue/current` + `/next` (never SYS_001) |
| **§17** (this file) | Metering dual track — Meter left + Bank right |
| **`BACKEND_METERING_DUAL_TRACK.md`** | **§17** `bank_process_done` + installer auth on metering routes |
| **`BACKEND_METERING_DISCOM_WCC_METER_INSTALL.md`** | Meter Pending → Discom → WCC → MIP → Final Step |
| **§18** (this file) | Document Submission — Property Documents PDF optional |
| **`BACKEND_PROPERTY_DOCUMENT_OPTIONAL.md`** | **§18** stop requiring `propertyDocumentPdf` on PATCH …/documents |
| **§19** (this file) | Non-DCR 80kW set — Renew Energy / Waaree / Adani |
| **`BACKEND_NON_DCR_80KW.md`** | **§19** PDF range keys + pricing-tables 80kW rows |
| **`BACKEND_NON_DCR_125KW_WAAREE.md`** | Non-DCR Waaree **125kW** @ ₹35,62,500 + catalog `125kW` / `705W` |
| **§27** (this file) | Crompton DCR set — Premier Energy 600–610W + Crompton 3.6kW |
| **`BACKEND_PRICING_TABLES.md`** | **§2.6.4** Admin Pricing GET + PUT |
| **`BACKEND_PRICING_TABLES_CONTROLLER.ts`** | **§2.6.4** copy-paste GET/PUT handlers |
| **`BACKEND_PRICING_TABLES_SEED.json`** | **§2.6.4** Aug 2026 FE catalog seed |
| **`BACKEND_CROMPTON_DCR_SET.md`** | **§27** full Crompton set prices, range key, pricing-tables |
| **`BACKEND_CROMPTON_DCR_SET.ts`** | **§27** allowlist helpers + pricing/preset migrate |
| **§28** (this file) | Cash + loan amounts + installment payment modes |
| **`BACKEND_CASH_LOAN_AMOUNTS.md`** | **§28** approve/GET/installment + Excel fields |
| **`BACKEND_CASH_LOAN_AMOUNTS.ts`** | **§28** amount validation + remaining-by-side helpers |
| **§29** (this file) | Installation upload — not allowed for this quotation state |
| **`BACKEND_INSTALLATION_UPLOAD_STATE.ts`** | **§29** allow `pending_installer` completion upload + gate helper |
| **`BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts`** | **§24–§25** journey helpers + required GET fields |
| **§30** (this file) | Account Management Cost of site |
| **`BACKEND_SITE_COST.md`** | **§30** `siteCost` persist + GET echo |
| **§31** (this file) | AM installment paid vs subtotal (not payable-after-discount) |
| **`BACKEND_ACCOUNT_PAYMENT_MANAGEMENT.md`** | **§30–§31** pack — site cost + installment payment cap |
| **`BACKEND_DEALER_PAYMENTS.md`** | **§32** Dealer Payments tab (read-only) |
| **`BACKEND_USER_ACCESS.md`** | Admin Users `access[]` (A–G) + multi-access Quotation/HR/Visitor |
| **§33** (this file) | Customer Journey — calling history + `callingLeadId` |
| **`BACKEND_CUSTOMER_JOURNEY.ts`** | **§33 / §AE** full Customer Journey backend spec |
| **§34** (this file) | Meter document public view link |
| **`BACKEND_METER_DOCUMENT_PUBLIC_URL.ts`** | **§34 / §AF** meter document public view link |
| **§35** (this file) | Customer Journey bulk timestamps + mobile join |
| **`BACKEND_CUSTOMER_JOURNEY.ts`** | **§35 / §AG** timestamps + speed (also §33 / §AE) |
| **§36** (this file) | Admin Installation Revert |
| **`BACKEND_INSTALLATION_REVERT.ts`** | **§36 / §AH** approved → pending_installer |
| **§37** (this file) | Calling Reports exact counts by date |
| **`BACKEND_CALLING_REPORTS_COUNTS.ts`** | **§37 / §AI** action_at filter + summary cards |
| **§38** (this file) | Google Maps geotag proxy |
| **`BACKEND_GOOGLE_MAPS_PROXY.ts`** | **§38** reverse-geocode + static map |
| **§39** (this file) | User office location + field permissions |
| **`BACKEND_USER_FIELD_PERMISSIONS.ts`** | **§39 / §AL** office + moduleFieldPermissions |

---

## 33. Customer Journey (Calling Data → Final Confirmation) — Aug 2026

**Status: implemented** — `BACKEND_CHANGES_REQUIRED.md` §AE, `BACKEND_CUSTOMER_JOURNEY.ts`

### Problem

Quotations from Calling Data show later stages complete, but **Calling Data** / **Calling Action** stay Pending when action history is thin or not matchable.

### Shipped

| Item | Detail |
|------|--------|
| Calling-actions GET | Dealer + admin honour `range=all`, `limit` ≤ 2000 |
| Action row fields | `leadId`, `mobile`, `name`, `dealerId`, `dealerName`, `action`, `actionAt`, `callRemark`, `statusText`, `statusCategory` |
| Queue buckets | `dialledActions` / `connectedActions` / `notConnectedActions` / `recentActions` on queue + actions list |
| Quotation link | Persist `callingLeadId` from `callingLeadId` \| `prefillLeadId` \| `leadId` on create; echo on list/detail |
| Mobile search | Last-10 digit compare on calling-actions `?search=` |
| Migration | `20260821160000-add-calling-lead-id-to-quotations.js` → `quotations.calling_lead_id` |

### Optional (not shipped)

`GET /api/admin/customer-journey` and `GET /api/dealers/me/customer-journey` — FE still merges client-side.

### QA

1. Call lead → Submit → Create Quotation Prefill → save (body includes `callingLeadId`).
2. Customer Journey search by mobile → Calling Data + Calling Action **Completed**.
3. Admin same mobile → same stages + dealer name.

---

## 34. Metering Details — meter document public view link (Aug 2026)

**Status: implemented** — FE HANDOFF §33 / `BACKEND_CHANGES_REQUIRED.md` §AF, `BACKEND_METER_DOCUMENT_PUBLIC_URL.ts`

### Problem

Upload + Save still showed **“No meter document on file yet.”** — multer rejected SPA file aliases (`LIMIT_UNEXPECTED_FILE`), and list GET omitted browsable URLs when `includeMedia=false`.

### Shipped

| Item | Detail |
|------|--------|
| Multipart aliases | `meterDocumentImage`, `meter_document_image`, `meterDocument`, `meter_document`, `meterDocumentFile`, `file` |
| Auth | `authorizeMetering` — metering + admin (+ installer dual-track) |
| Save | Store S3 **key** on `meterDocumentImageUrl`; response includes **presigned** `meterDocumentPublicUrl` / `meterDocumentUrl` / `meterDocumentName` / `meterDocumentKey` |
| List GET | Admin + metering queues **always** re-presign meter document fields (not gated on `includeMedia`) |

### QA

1. Upload PDF in Metering Details → Save → **Open public link** visible.
2. Hard refresh → link still works.

---

## 35. Customer Journey — Calling Data / Calling Action date+time on bulk GET (Aug 2026)

**Status: implemented** — FE HANDOFF §34 / `BACKEND_CHANGES_REQUIRED.md` §AG, `BACKEND_CUSTOMER_JOURNEY.ts`

### Problem

Green Calling Data / Calling Action chips showed **"—"** until a mobile search. SPA then fired many `GET .../calling-actions?search=<mobile>` calls.

Cause: bulk `GET ?range=all&limit=2000` omitted ISO `actionAt` and/or `mobile` (no lead join).

### Shipped

| Item | Detail |
|------|--------|
| `actionAt` | ISO-8601 on every row (`COALESCE(actionAt, createdAt)`); also `action_at` / `calledAt` |
| Join | `CallingLead` included — `mobile` + `name` even when history denormalized fields are empty |
| Pagination | `limit` ≤ 2000; `range=all` defaults to 2000; `pagination.total` always returned |
| Search | Last-10 digits on history + `lead.mobileNormalized` — not required for default journey list |

### Optional (not shipped)

`GET /api/admin/customer-journey` / `GET /api/dealers/me/customer-journey` with pre-merged `stageDates`.

### QA

1. Open Customer Journey **without** searching a number.
2. Converted leads show Calling Data + Calling Action **Completed** with times.
3. Network: one (or paginated) list call, not dozens of `?search=` calls.

---

## 36. Admin Installation **Revert** (Approved → Pending) — Aug 2026

**Status: implemented** — FE HANDOFF §35 / `BACKEND_CHANGES_REQUIRED.md` §AH, `BACKEND_INSTALLATION_REVERT.ts`

### Shipped

| Item | Detail |
|------|--------|
| PATCH | `PATCH /api/admin/quotations/:id/installation-status` accepts `pending_installer` from admin |
| Dedicated | `POST /api/admin/quotations/:id/revert-installation` |
| Column | `installation_status` only — quotation `status` unchanged |
| Clear | `installerApprovedAt=null`, `installationPartialApproved=false` |
| Photos | Kept |
| Queues | Approved installer GET excludes; pending includes |

### QA

1. Approved Installation → Revert → Yes.
2. Row leaves Approved; appears under Pending Installation.
3. GET-by-id still has photos; quotation `status` is still `approved`.

### Upload-on-pick (immediate) — Sep 2026

| Item | Detail |
|------|--------|
| Single upload | `POST …/documents/upload` (installer + admin `…/installer-documents/upload`) |
| Flags | `saveMediaOnly` / `persistImagesOnly` / `force` / `allowFromPendingInstaller` |
| S3 | `quotation-workflow/{id}/site_completion_image-{field}-{ts}.ext` |
| Status | Stays `pending_installer` (never flips Approved on pick) |
| Response | Presigned `url` + `publicUrl` + `field` |
| Complete | `POST …/documents` with status + existing URLs; ≥1 site photo |

### QA (revert + pick)

1. Approved → Revert → Pending; photos still visible; refresh stays Pending.
2. Pending → Retrieve from Installation → gone from Installation; Accounts shows Send again.
3. On Pending, pick one photo → **200** + public URL before Complete; status still pending.
4. Complete → Approved (fast; no re-upload of that file).
5. Second slot upload does not delete the first.

---

## 37. Admin Calling Reports — exact Total Calls by date (§AI) — Aug 2026

**Status: implemented** — FE HANDOFF §36 / `BACKEND_CHANGES_REQUIRED.md` §AI, `BACKEND_CALLING_REPORTS_COUNTS.ts`

### Problem

Monthly/Weekly Total Calls stuck at a page cap or ignored the selected date window (all-time dump / wrong field).

### Shipped

| Item | Detail |
|------|--------|
| Date filter | `COALESCE(actionAt, createdAt)` on **history** only — never lead `created_at` |
| Aliases | `startDate`/`endDate` (ISO) + `fromDate`/`toDate` (`YYYY-MM-DD` Asia/Kolkata) |
| Presets | Weekly Mon–Sun Asia/Kolkata; monthly 1st–last day; daily IST day bounds |
| Exclude | `action=start` (`REPORT_ACTIONS` only) |
| Pagination | Honour `page` + `limit` (max 2000); `pagination.total` = filtered count |
| `actionAt` | ISO-8601 on every row |
| Summary | `GET /api/admin/calling-actions/summary` (+ HR) → `totalCalls`, `connected`, `notConnected`, connected* buckets; `totalCalls === connected + notConnected` |

### QA

1. Monthly vs Weekly vs Daily Total Calls differ and match SQL `COUNT(*)` on effective `action_at` in that window (exclude `start`).
2. `?page=2&limit=250` returns different rows than page 1.
3. Summary: `totalCalls === connected + notConnected`.

---

## 38. Google Maps proxy (geotag Live photo) — Aug 2026

**Status: implemented** — `BACKEND_CHANGES_REQUIRED.md` §AK, `BACKEND_GOOGLE_MAPS_PROXY.ts`

### Shipped

| Item | Detail |
|------|--------|
| Env | `GOOGLE_MAPS_API_KEY` (server-only) |
| Reverse geocode | `GET /api/maps/reverse-geocode?lat=&lng=` → `{ title, address, countryCode }` |
| Static map | `GET /api/maps/static?lat=&lng=&zoom=18` → image stream |
| Auth | Bearer via `authenticateInventoryOrQuotation` |
| Rate limit | In-memory per user/IP (`MAPS_RATE_LIMIT_*`) |

### Not in this change

Structured `installationImageCaptureMetaJson` persist (§AJ) — optional follow-up.

### QA

1. Set `GOOGLE_MAPS_API_KEY` and restart.
2. Authenticated `GET /api/maps/reverse-geocode?lat=26.9124&lng=75.7873` → `success` + title/address.
3. Authenticated `GET /api/maps/static?lat=26.9124&lng=75.7873` → `image/*` bytes.
4. Without Bearer → 401; without key → 503.

---

## 39. User office location + workflow field permissions (§AL) — Aug 2026

**Status: implemented** — FE REQUIRED §AK / `BACKEND_USER_FIELD_PERMISSIONS.ts` (inventory handoff **§39**; FE HANDOFF §38)

### Shipped (P0)

| Item | Detail |
|------|--------|
| DB | `officeLocation`, `moduleFieldPermissions` on `account_managers`, `dealers`, `visitors`; `officeLocation` on `quotations` |
| User CRUD | Accept + echo on admin account-managers / dealers / visitors POST/PUT/GET |
| Login | `POST /auth/login` echoes `officeLocation`, `moduleFieldPermissions` on `user` |
| Quotations | GET list/detail echo `officeLocation` / `office_location`; set from dealer on create |
| Enforcement (P1) | 403 `FIELD_PERMISSION_DENIED` on install upload, metering status PATCH, final-confirmation docs |
| Scope | `everyone` \| `selected_users` \| `office_only`; legacy `everyone_except_dealer` → `everyone` on save/GET (dealers allowed) |

### Migration

`20260831160000-add-office-location-and-module-field-permissions.js`

### QA

1. **Everyone** + installation **write** → dealer with installation access can upload (no dealer block).
2. Legacy JSON with `everyone_except_dealer` → GET normalizes to `everyone`.
3. Save user in Admin → GET returns same `moduleFieldPermissions` + `officeLocation`.
4. Login echoes permissions (no localStorage override needed).

---

## 40. Admin **Retrieve from Metering** (Meter Pending → Installation approved) — Sep 2026

**Status: implemented** — FE REQUIRED §AN / §BC / `BACKEND_RETRIEVE_FROM_METERING.ts` (FE HANDOFF §39 / §AL)

SPA `markAdminMeteringRetrieved` is **browser overlay only**. Persist on the server so refresh does not put the row back on Meter Pending.

| Item | Detail |
|------|--------|
| Route | `PATCH\|POST /api/admin/quotations/:id/retrieve-from-metering` |
| Alt | `PATCH\|POST …/metering-handoff` with `retrieveFromMetering: true` |
| Also | `installation-status` / `workflow-status` with `retrieveFromMetering: true` → same clear write (not install-only) |
| From | `pending_metering`, `metering_in_progress`, empty metering + `installer_approved`, or force / `retrieveFromMetering` when `meteringStage` missing |
| Write | `installation_status = installer_approved`; `metering_status` / stage = **null**; clear WCC + metering timestamps |
| Keep | `installation_ready_for_installer`, `installation_released_at`, `quotations.status` (approved) |
| Block | Discom / WCC / MCO (`metering_approved`, MIP, `mco`, …) → **409** |
| Auth | Admin (quotation admin or inventory admin) |

**Do not** copy `installer_approved` onto `metering_status` via generic `PATCH …/installation-status`. Dedicated retrieve (or `retrieveFromMetering: true`) clears metering.

Meter Pending queue = `pending_metering` / `metering_in_progress` only — **not** `installer_approved` with empty metering.

**Code:** `utils/retrieveFromMetering.ts`, `controllers/adminController.ts` → `retrieveQuotationFromMetering` / `meteringHandoff` / installation-status intercept

### QA

1. Send to Metering → GET echoes `pending_metering`.
2. Retrieve → **200**; GET echoes `installer_approved`, `meteringStatus` null/empty.
3. Hard refresh → row **not** on Meter Pending; Send to Metering available again.
4. Empty `meteringStage` + `retrieveFromMetering` / `force` → **200** (not 409).
5. Retrieve when `metering_approved` / MCO → **409**.
6. Plain `PATCH installationStatus=installer_approved` without retrieve flag does **not** clear metering.
---

## 41. **Retrieve from Installation** (undo Send to Installer) — Sep 2026

**Status: implemented** — FE REQUIRED §AM / `BACKEND_RETRIEVE_FROM_INSTALLATION.ts` (FE HANDOFF §40)

| Item | Detail |
|------|--------|
| Route | `PATCH\|POST /api/admin/quotations/:id/retrieve-from-installation` |
| Fallback | `PATCH /api/quotations/:id/installation-release` with `false` + `retrieveFromInstallation` |
| Clear | `installation_ready_for_installer = false`, `installation_released_at = null` |
| Keep | `quotations.status`, installments, photo URLs |
| Block | Late metering (`metering_approved`+) → **409** |
| Auth | `admin`, `account-management` |

**Not the same as:** Approved-tab **Revert** (`installer_approved` → `pending_installer`) — `BACKEND_INSTALLATION_REVERT.ts` / §AH.

**Code:** `utils/retrieveFromInstallation.ts`, `controllers/adminController.ts` → `retrieveQuotationFromInstallation`; `quotationController.ts` → `updateQuotationInstallationRelease` merge path.

### QA

1. Send to Installer → row in Admin Installation.
2. Revert (↺) → **200**; GET `installationReadyForInstaller: false`.
3. Installer queue excludes row until re-released.
4. Late metering → **409**.

---

## 42. Google Sheets → HR Social Media Leads — Sep 2026

**Status: implemented** — FE REQUIRED §AO / `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` (FE HANDOFF §41 / §44)

| Item | Detail |
|------|--------|
| Spreadsheet | `1XOBfLVkqJ6NHe8s1t-FAZXhwWUFwGfp3WwSYdHBriqk` (Jaipur / Ajmer). Old `18zqPIpa…` disabled |
| Env | `GOOGLE_SHEETS_SPREADSHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`, `CRON_SECRET` |
| DB | `calling_lead_sheet_sources`; extend `calling_lead_upload_batches`, `calling_leads` |
| Routes | `GET /hr/sheet-sources`, `POST discover`, `PATCH :id`, `POST :id/sync`, `POST sync-all`, `GET :id/leads` |
| Discover prune (P0) | After reading Google tab titles, upsert those rows, then **DELETE** sources for that `spreadsheet_id` whose `sheet_tab_name` is **not** in the live list |
| Sync mapper (P0) | Meta: `phone_number`→`mobile` (last 10), `id`→`external_id`, `full_name`→`name`, `lead_status`→`lead_status`; optional `platform`/`campaign_name`/`ad_name`/`created_time`; ignore `ad_id`/`adset_*`/`campaign_id`/`form_id`/`is_organic` (raw OK) |
| Assign | `dealer_ids` + `active_cap` on source — **not** sheet columns |
| Lead API echo | `mobile`, `name`, `leadStatus`, `finalDecision`, `remarks`, `platform`, `campaignName`, `adName`, `assignedDealerId`, `assignedDealerName`, `externalId` |
| Auto-sync | Cron **10 min** → `POST /hr/sheet-sources/sync-all` + `calling:uploads-updated` |
| Socket (P0) | After assign: `io.to("stream:hr").to("stream:dealers").emit("calling:uploads-updated", { reason: sheet_sync \| sheet_auto_sync, spreadsheetId, sourceId?, syncedAt })` + optional `backend:mutation` → `stream:backend`. See REQUIRED **§AP**. |
| Write-back (P0) | Immediate after assign / call / revert; cron **2 hours** → `POST /hr/sheet-sources/write-back-all` + stale reassign. Call columns = plain `status_text` only. See REQUIRED **§CC**. |

**Live tabs:** `Jaipur`, `Ajmer` only. Discover does not upsert other tabs. See **§84**.

**Code:** `controllers/hrSheetSourceController.ts`, `utils/hrSheetSourceSync.ts`, `utils/hrSheetWriteBack.ts`, `utils/hrSheetGoogleAuth.ts`, `utils/hrSheetSourceApi.ts`, `utils/realtime.ts` (`emitSheetSyncUploadsUpdated`), `routes/hrLeadRoutes.ts`

### Migration

`20260902120000-add-google-sheets-social-leads.js`

### QA

1. `POST /hr/sheet-sources/discover` → exactly the live Google tab titles (no stale hiring/302012 rows).
2. `GET /hr/sheet-sources` → same set as Discover for the configured spreadsheet.
3. Rename/delete a Google tab → Discover again → old name gone from GET.
4. `PATCH` enabled + dealer pool → saved.
5. `POST …/sync` imports valid mobiles; re-sync skips duplicates.
6. `POST /hr/sheet-sources/sync-all` with `x-cron-secret` syncs all enabled tabs + emits socket.
7. Dealer Calling Data shows assigned leads.


## 46. Admin Users — Active-only + Update User 403 + read/write — Sep 2026

**Status: implemented** — FE REQUIRED §AR / `BACKEND_USER_ACCESS.ts` / `BACKEND_USER_FIELD_PERMISSIONS.ts`

| Item | Detail |
|------|--------|
| Auth | `authorizeAdmin` / `requireAccess("admin")` / `hasAdminPanelAccess` — not `role === "admin"` only |
| Visitors | All admin visitor handlers use `hasAdminPanelAccess` |
| Persist | `access`, `officeLocation`, `moduleFieldPermissions` on dealer / AM / visitor PUT |
| List | Default Active only; `?includeInactive=true` optional |
| Dealer GET echo | `publicDealerForApi` includes office + moduleFieldPermissions |
| Read/write | `enforceWorkflowFieldWriteOrRespond` — read → 403 on mutations |
| Scope | `resolveWorkflowListScopeFilter` on admin quotation lists (`selected_users` / `office_only`) |
| Accounts read | `moduleFieldPermissions.accounts.level: "read"` → GET payment list OK; installments / site-cost / release / retrieve / settlement / approved pricing → **403** |
| **§AU** | Zod `ACCESS_KEYS` includes **`visitor_reports`** + **`calling_reports`** |
| **§AV** | Persist + echo Field access for `accounts\|installation\|metering\|final_confirmation\|visitor_reports\|calling_reports` |
| **§AW** | Login/GET echo report keys; **do not** elevate primary `role` to admin from reports |
| **§AX** | `GET /admin/calling-actions*` → `requireAnyAccess([admin, calling_reports, hr])`; visits → `[admin, visitor_reports]` |

### Routes (explicit)

- `PUT /api/admin/dealers/:dealerId` → `authenticate` → `authorizeAdmin`/`requireAdminAccess()` → `updateDealer`
- Same for AM `PUT /api/account-managers/:id` and visitors `PUT /api/admin/visitors/:id`

### FE until deploy

On AUTH_004, Update User may soft-save Metering read-only in browser localStorage (“Saved on this browser”). That does **not** replace server persist — other devices / fresh logins need this backend shipped.

### QA

1. Update User as Admin (role or `access` includes admin) succeeds — no Admin-access toast.
2. `GET /admin/dealers` default = Active only; `includeInactive=true` shows inactive.
3. Metering/Installation user with **read** can open dashboard but cannot mutate.
4. Same user with **write** can mutate.
5. `selected_users` / `office_only` scopes filter list GETs.
6. Accounts **read** → login echoes `accounts.level: "read"`; Payment mutations 403; **write** → Manage + site cost work.

---

## 47. Admin Users — Address save + echo on Edit — Sep 2026

**Status: implemented** — FE REQUIRED §AS / `BACKEND_USER_ACCESS.ts` (`normalizeDealerAddress`)

| Item | Detail |
|------|--------|
| Persist | PUT dealers / AM / visitors accept nested `address` **or** flat `address_street`… / `street` / `streetAddress` |
| Echo | GET + PUT always return `address: { street, city, state, pincode }` via `normalizeDealerAddress` |
| Dealers | `publicDealerForApi` nests address from flat columns (was the Edit-empty bug) |
| AM / visitors | Same nested echo via `publicAccountManagerForApi` / `publicVisitorForApi` |

**Code:** `utils/userAddress.ts`, `utils/userAccess.ts`, `controllers/adminController.ts`

### QA

1. PUT nested address → persists; GET list shows nested `address`.
2. PUT flat `address_street`… → persists.
3. Re-open Update User → Street / City / State / Pincode prefilled.

---

## 48. Dealer Call Analytics live + HR sheet auto-sync 30 min — Sep 2026

**Status: implemented** — REQUIRED **§AY** / **§AZ** · FE HANDOFF §47

### 48.1 Call Analytics after Current Lead action (§AY)

| Item | Detail |
|------|--------|
| PATCH `…/calling-queue/{leadId}/action` | Persist one `CallingActionHistory` row; echo as `callingAction` / `actionRow` |
| Socket | `emitCallingActionsUpdated` → `stream:dealers` + `stream:hr` + optional `backend:mutation` |
| Payload | `{ reason: "dealer_action", dealerId, leadId, action, actionAt }` |
| GET `…/calling-actions` | `range=all` default limit **2000**; ISO `actionAt`; social fields on rows |

### 48.2 HR Social Media auto-sync (§AZ / §AP)

| Item | Detail |
|------|--------|
| Route | `POST /hr/sheet-sources/sync-all` (HR JWT or `x-cron-secret`) |
| In-process cron | `utils/sheetAutoSyncCron.ts` every **30 min** → `runHrSheetSourcesSyncAll` |
| Socket | `calling:uploads-updated` `{ reason: "sheet_auto_sync" }` to stream:hr + stream:dealers |
| Manual | `POST …/:id/sync` still emits `sheet_sync` |
| Disable | `SHEET_AUTO_SYNC_CRON=false` |

**Code:** `utils/realtime.ts` (`emitCallingActionsUpdated`), `controllers/callingLeadController.ts`, `controllers/hrSheetSourceController.ts` (`runHrSheetSourcesSyncAll`), `utils/sheetAutoSyncCron.ts`, `server.ts`

### QA

1. Submit Connected/Not Connected → PATCH 200 + action row; GET calling-actions includes it; second tab updates via socket.
2. Wait ~30 min (or trigger sync-all) → sheet tabs refresh + `calling:uploads-updated`.
3. Manual Sync now still works.

---

## 48.3 PDF panel range optional + clear on save (§BA) — Sep 2026

**Status: implemented** — REQUIRED **§BA** · FE HANDOFF **§48**

Optional PDF range checkboxes (INA 500–600W Bifacial, Waaree 580W N-Topcon / related). Unchecked → exact entered W on PDF; cleared keys must stick on save/reopen.

| Item | Detail |
|------|--------|
| PATCH `…/products` | `pdfPanelRangeKey` / `pdf_panel_range_key` `""` or `null` → DB `null` (explicit clear wins over sibling alias) |
| Flag | `pdfUsePanelSizeRange: false` → also clears primary key if key omitted |
| Defaults | **No** auto `ina_500_600_bifacial` when key empty |
| GET | `quotationProductPdfDisplayApiFields` echoes `null` key + `false` flag |
| Allowlist | `ina_500_600_bifacial`, `waaree_580_620`, `waaree_580_700_bifacial_topcon` (+ §X) |

**Code:** `utils/quotationProductPdfDisplay.ts` (`buildQuotationProductPdfPersistFieldsForUpdate`)

### QA

1. INA + 620W + Show 500–600W unchecked → save → GET empty key → reopen unchecked → PDF **620W**.
2. Waaree Topcon unchecked + custom W → same.
3. Checked range still round-trips allowlisted key.

---

## 49. Final settlement → PostgreSQL Completed + Revert (§BB) — Sep 2026

**Status: implemented** — REQUIRED **§BB** · FE HANDOFF **§49** · `BACKEND_SETTLEMENT_REMARKS.md` · `BACKEND_FINAL_SETTLEMENT.ts` · `BACKEND_REVERT_SETTLEMENT.md`

**Working UI (needs DB):** Remaining ₹0 · Subtotal ~~original~~ → net · `d` = unpaid gap only · **Completed only** · hide Submit · show Revert · **hard refresh keeps Completed**.

Persists Final Settlement in **PostgreSQL** so Account Management UI can:

1. **Remaining ₹0**
2. **Subtotal** original → strikethrough, show net (after discount `d`)
3. **Hide Submit**, show **Revert only**
4. Stay **Completed** after hard refresh (no browser session bridge)
5. Not appear under **Pending & Partial** after refresh

### Math (must match SPA — server authoritative)

```
d / settlementAmount / finalSettlementAmount = originalSubtotal − paid   // gap ONLY
discountAmount                               = ABSOLUTE SET to d         // never ADD
remaining                                    = 0
paymentStatus                                = completed
finalSettlementApplied                       = true
```

| Case | Subtotal | Paid | `d` |
|------|----------|------|-----|
| JYOTI | 2,75,000 | 2,70,000 | **5,000** |
| ARTI | 2,90,000 | 2,89,000 | **1,000** (not 2,000) |

Body `amount` / `discountAmount` are **ignored for `d`** so SPA retries cannot double.

### Migration

Idempotent: `20260916120000-add-settlement-remarks-to-quotations.js`  
(This DB uses camelCase columns; spec SQL may show `final_settlement_*`.)

| Column | Purpose |
|--------|---------|
| `finalSettlementApplied` | authoritative settled flag |
| `finalSettlementAmount` | write-off `d` (gap only) |
| `finalSettlementAt` / `finalSettlementBy` | audit |
| `finalSettlementRemarks` | optional notes |
| `remainingAmount` | must be **0** after settle |

### Settle — `POST /api/quotations/:id/final-settlement`

| Field | Value |
|-------|--------|
| `finalSettlementApplied` | `true` |
| `finalSettlementAmount` | `d` = `originalSubtotal − paid` (gap only) |
| `finalSettlementRemarks` | optional |
| `discountAmount` | **absolute SET** to `d` — never ADD on SPA retries |
| `paymentStatus` | `completed` |
| `remaining` / `remainingAmount` | **0** |

**Do not** rewrite installment paid rows. **Idempotent** (no double `d`); heals previously doubled rows.

### SPA fallbacks (same persist)

SPA also tries these; each must persist the same columns via `buildFinalSettlementPersistPatch`:

- `PATCH /api/quotations/:id/pricing`
- `PATCH /api/quotations/:id/discount`
- `PATCH /api/quotations/:id/payment-details`
- `PATCH /api/quotations/:id` (settlement-shaped body → delegates to settle)

Shared helper: `utils/quotationFinalSettlementPersist.ts`

### GET (approved list + by-id)

Must echo the same fields so SPA can Remaining ₹0, strikethrough Subtotal → net, hide Submit / show Revert, survive refresh (Completed only — not Pending & Partial).

### Revert — `POST …/revert-final-settlement` (also `DELETE …/final-settlement`)

Clear `finalSettlementApplied` / amount / remarks / at / by; restore `discountAmount`, `remaining`, `paymentStatus`. Installments unchanged.

**Code:** `submitQuotationFinalSettlement`, `revertQuotationFinalSettlement`, `quotationPaymentApiFields`, `utils/quotationFinalSettlementPersist.ts`, `utils/quotationSettlementRemarks.ts`

### QA / Done when

1. Settle → hard refresh → still **Completed**, Remaining **₹0**, correct `d` (JYOTI 5,000 / ARTI 1,000), Submit hidden, Revert visible.
2. Not in **Pending & Partial** after refresh.
3. Revert → refresh → Pending/Partial again, Remaining restored, Submit visible.

---

## 50. Admin Banking list GET — fields for client-side hide (§B) — Sep 2026

**Status: implemented** — dual-track **§B** · keep existing Banking submit (`PATCH …/bank-process`, echo `bankProcessDone` + assigned person / docs)

Admin Banking (**Pending / Submitted / Completed**) filters and Download stay on the **frontend**. No new Banking tab APIs and **no server-side tab filtering**.

### What `GET /api/admin/quotations` must return (do not strip)

| Field(s) | Banking UI use |
|----------|----------------|
| `installments` / `paymentPhases` / `payment_phases` with phase `paidAmount` + `paymentMode` | Loan-side phase 1 `paidAmount` — 1st installment ₹0 stays **out** of Pending/Submitted |
| `remaining` / `remainingAmount` / `remaining_amount` | Overall remaining |
| `loanRemaining` / `loan_remaining` | `loanAmount − sum(paidAmount where paymentMode === loan)`; Pending/Submitted need remaining > 0; **Completed** = loan remaining ₹0 (no extra complete flag) |

Also keep: `paymentType` / `payment_type`, `bankProcessDone` / `bank_process_done`, bank detail fields (assigned person, remarks, location, document names).

### Admin Banking tabs (client-side)

| Tab | Rules |
|-----|--------|
| Pending | payment ∈ `{loan, mix}` **and** `bankProcessDone !== true` **and** 1st loan installment paid > 0 **and** loan remaining > 0 |
| Submitted | `bankProcessDone === true` **and** 1st loan installment paid > 0 **and** loan remaining > 0 |
| Completed | loan remaining ₹0 |

Filters + Download: frontend only.

### Code

- `controllers/adminController.ts` → `getAllQuotations` / `getAdminQuotationById` — always attach phases + remaining + `serializeSideRemainingApiFields`
- `utils/cashLoanAmounts.ts` → `remainingBySide` / `serializeSideRemainingApiFields`
- `utils/quotationApiJson.ts` → `quotationPaymentApiFields` (bank process echo; does not strip installments)
- Docs: `BACKEND_METERING_DUAL_TRACK.md` §B

### QA / Done when

1. List GET includes `installments`/`paymentPhases` with `paidAmount`/`paymentMode` and `loanRemaining`/`remainingAmount` (not stripped for metering or other `operationalView`).
2. FE can hide unpaid-1st and zero-remaining rows client-side; Completed shows loan remaining ₹0.
3. `PATCH …/bank-process` still echoes `bankProcessDone` + assigned person / docs.

---

## 52. Admin **Banking** Filters — Installation Approved (FE-only) — Sep 2026

**Status: no backend change** — frontend Admin → **Banking** → Filters · `components/admin-banking-panel.tsx` · `isInstallationApprovedForAdminTab`

No new API. The **Installation Approved** filter is client-side (same rule as the Installation tab).

### What `GET /api/admin/quotations` must keep echoing (do not strip)

| Field(s) | Banking filter use |
|----------|--------------------|
| `installationStatus` / `installation_status` | Treat as approved when ∈ `{installer_approved, pending_baldev, baldev_approved}` |
| `installerApprovedAt` / `installer_approved_at` | Same Approved signal as Installation tab (timestamp present) |

Already returned by `getAllQuotations` via `meteringWorkflowApiFields` + explicit `installerApprovedAt` (same payload as Installation). Do **not** strip for Banking / metering / other `operationalView`.

### Not required

- No `?installationApproved=` (or similar) query param
- No server-side Banking filter endpoints

### Code (echo only — unchanged for this ticket)

- `controllers/adminController.ts` → `getAllQuotations`
- `utils/meteringWorkflowApi.ts` → `meteringWorkflowApiFields`
- Docs: `BACKEND_METERING_DUAL_TRACK.md` §B

### QA / Done when

1. List GET includes `installationStatus` / `installation_status` and `installerApprovedAt` / `installer_approved_at` on Banking-loaded rows.
2. FE Installation Approved filter can match `installer_approved` / `pending_baldev` / `baldev_approved` without a new API.

---

## 53. Admin **Banking** access key + field permissions — Sep 2026

**Status: implemented** — `BACKEND_USER_ACCESS.ts` · `BACKEND_USER_FIELD_PERMISSIONS.ts` · dual-track §B

No new Banking routes. Persist `banking` on user access, echo on login, allow Banking users on existing Admin quotation list + bank-process PATCH.

### P0 — Zod / ACCESS_KEYS

`access` / `permissions` arrays must accept `banking` (aliases `bank` / `bank_process` → `banking`).

Do **not** invent role `"banking"`. Keep existing role (`dealer` / `account-management` / …). Only-banking users stay `account-management`.

### Persist + echo

On `PUT /admin/dealers/:id` and `PUT /admin/account-managers/:id`:

```json
{
  "access": ["quotation", "banking"],
  "permissions": ["quotation", "banking"],
  "moduleFieldPermissions": {
    "banking": {
      "level": "write",
      "scope": "selected_users",
      "selectedUserIds": ["dealer-uuid-1", "dealer-uuid-2"]
    }
  }
}
```

Echo on GET dealers / account-managers and `POST /auth/login` (`user.access` + `user.moduleFieldPermissions.banking`).

### Routes

| Action | Allow |
|--------|--------|
| Load Banking list | `admin` **or** `access` has `banking` on `GET /admin/quotations` (workflow module + selected_users scope) |
| Submit bank process | `PATCH …/bank-process` — `authorizeBankingOrMeteringOrAdmin`; field write via `moduleFieldPermissions.banking` |
| Field access read | GET 200; PATCH 403 |
| Field access write | GET + PATCH 200 |
| `scope: selected_users` | Only those dealer IDs (server filters list + PATCH record scope) |

Body unchanged (§41 / dual-track §B): `bankProcessDone`, `bankAssignedPersonName`, …

### Code

- `utils/userAccess.ts` — `ACCESS_KEYS` + aliases
- `utils/moduleFieldPermissions.ts` — `banking` module key + list scope
- `validations/workflowPermissionValidations.ts` — Zod `banking`
- `middleware/authQuotation.ts` — `authorizeBankingOrMeteringOrAdmin`
- `controllers/adminController.ts` — bank-process write module `banking` when access has banking
- `routes/adminRoutes.ts` / `routes/quotationRoutes.ts` — bank-process auth

### QA

1. Edit User → check Banking + Field access Write → Update 200; re-open → still checked / Write.
2. Login → `access` includes `"banking"` → Banking tab opens.
3. Selected one → only those dealers’ loan files.
4. Read only → list OK, Submit bank process **403**.

---

## 54. Subvendors + office-inside ledger (§BD) — Sep 2026

**Status: implemented** — REQUIRED **§BD** · `BACKEND_SUBVENDORS.ts`

FE `/dashboard/subvendors` no longer relies on localStorage. All routes are **admin JWT** (mounted after `router.use(authorizeAdmin)` → non-admin **403 `AUTH_004`**).

### Migration

`20260928120000-create-subvendors-and-ledger.js` (also ensured idempotently at boot by `ensureSubvendorTables()` in `config/sequelizeBootstrap.ts`).

| Table | Notes |
|-------|-------|
| `subvendors` | UUID `id`, `kind` (`office_inside` / `office_outside`), `dealer_id` → `dealers.id` (SET NULL), `name`, `contact_name`, `mobile`, `email`, `city`, `category` (default `Other`), `notes`. Partial unique index: one `office_inside` per dealer |
| `subvendor_ledger` | `quotation_id` UNIQUE → `quotations.id` (CASCADE), `vendor_id` → `subvendors.id` (SET NULL), `DECIMAL(14,2)` amounts, `updated_by` |

### Endpoints (`/api/admin`)

| Method | Path | Response |
|--------|------|----------|
| GET | `/subvendors?kind=` | `{ success, data: { subvendors } }` |
| POST | `/subvendors` | 201 `{ success, data: { subvendor } }` |
| PATCH | `/subvendors/:id` | `{ success, data: { subvendor } }` |
| DELETE | `/subvendors/:id` | ledger rows kept; `vendor_id` → null |
| GET | `/subvendors/ledger?vendorId=&search=` | `{ success, data: { items } }` |
| PATCH | `/subvendors/ledger/:quotationId` | partial upsert → `{ success, data: { item } }` |

Errors: `VAL_KIND`, `VAL_DEALER`, `VAL_NAME` (400) · `SUBVENDOR_DUP` (409) · `SUBVENDOR_404` / `QUOTATION_404` (404).

### Code

- `models/Subvendor.ts`, `models/SubvendorLedger.ts`, associations in `models/index-quotation.ts`
- `utils/subvendorApi.ts` — `publicSubvendor`, `publicLedger`, `roundInr`, partial ledger parser
- `controllers/subvendorController.ts`, `routes/adminRoutes.ts`

### QA

1. Add office inside (pick dealer) → 201; same dealer again → 409 `SUBVENDOR_DUP`.
2. Add office outside without name → 400 `VAL_NAME`.
3. Edit ledger Loan only → other columns unchanged after refresh.
4. Delete vendor → ledger rows still listed, `vendorId: null`.
5. Dealer / visitor JWT → 403.

---

## 55. Subvendor profit ratio (§BE) — Sep 2026

**Status: implemented** — REQUIRED **§BE** · `BACKEND_SUBVENDORS.ts`

| Item | Detail |
|------|--------|
| Column | `subvendors.profit_ratio NUMERIC(6,2) NOT NULL DEFAULT 0` — migration `20260929120000-add-profit-ratio-to-subvendors.js` + boot ensure |
| Input | `profitRatio` / `profit_ratio` on `POST` / `PATCH /admin/subvendors[/:id]`; `roundProfitRatio` → 0–100, 2 dp, empty / invalid → 0 |
| PATCH | Key omitted → stored value kept |
| Output | `publicSubvendor` always echoes `profitRatio` + `profit_ratio` (0 when unset) |

QA: POST 12.345 → 12.35; PATCH `{ notes }` → still 12.35; PATCH `{ profitRatio: "" }` → 0.

---

## 56. Quotation ACDB/DCDB `As per the set` (§BF) + lithium battery (§BG) — Sep 2026

**Status: implemented** — REQUIRED **§BF** / **§BG** · `BACKEND_QUOTATION_ACDB_LITHIUM.ts`

| Item | Detail |
|------|--------|
| §BF cause | Tata DCR validator rejected `acdb` / `dcdb` = `As per the set`; now uses `isAsPerTheSet` like the generic path |
| §BF error code | Catalog failures → `VAL_PRODUCT` (was `VAL_003`) on POST `/quotations` + PATCH `…/products` |
| §BG column | `quotation_products."includeLithiumBattery"` BOOLEAN default false; migration `20260930120000-…` + boot ensure (one-time backfill) |
| §BG input | `includeLithiumBattery` / `include_lithium_battery` (+ snake battery aliases); POST infers from battery fields when omitted; PATCH only when sent |
| §BG output | `products.includeLithiumBattery` + `include_lithium_battery`, battery fields camel + snake |

QA: Tata package with ACDB/DCDB `As per the set` → save 200; tick lithium battery (100kWh / Vsole / 2006000) → refresh keeps values.

---

## 57. Structure type `Mono rail` (§BH) — Oct 2026

**Status: implemented** — REQUIRED **§BH** · `BACKEND_QUOTATION_MONO_REAL.ts` (FE notes may call this "Handoff §54"; §54 here is Subvendors)

| Item | Detail |
|------|--------|
| Catalog | `DEFAULT_STRUCTURE_TYPES` + `Mono rail` → always in `structures.types` |
| Validation | Generic + Tata validators skip the catalog check for Mono rail / Mono Rail; other failures `VAL_PRODUCT` |
| Persist | `normalizeStructureType` on create + `pickQuotationProductPersistPayload` (Mono Rail → Mono rail); otherwise verbatim |
| GET | `structureType` + `structure_type`, `structurePrice` + `structure_price` |
| Pricing | Seed Mono rail rows (= GI); `withMonoRealPricingRows` fills missing sizes from GI on GET pricing tables; agent lookup falls back to GI product |

Code: `utils/structureType.ts`, `utils/defaultProductCatalog.ts`, `controllers/quotationController.ts`, `controllers/configController.ts`, `utils/quotationTataDcrValidation.ts`, `utils/quotationProductPdfDisplay.ts`, `utils/quotationApiJson.ts`, `validations/quotationValidations.ts`, `BACKEND_PRICING_TABLES_SEED.json`.

---

## 58. PDF range checkbox — extra panel 8 → 9 (§BI) — Oct 2026

**Status: verified — no logic change needed** — REQUIRED **§BI** · `BACKEND_QUOTATION_EXTRA_PANEL.ts` (FE notes may call this "Handoff §55"; §55 here is Subvendor profit ratio)

| Layer | Behaviour with `panelQuantity: 9` + `pdfPanelRangeKey` |
|-------|--------------------------------------------------------|
| Zod (create + PATCH) | Passes; panel-qty refinement skipped when a range key is set |
| `validateProductSelection` | Panel-size catalog check skipped; no DC-watt cap |
| Persist | Saved as sent (create + `pickQuotationProductPersistPayload`) |
| GET | Echoes 9 + range key; not recomputed. `system_kw` (display) = 5.58 |
| Price / subsidy | From request + set-price by system size — unaffected |

---

## 59. Subvendor file cost per kW + leaser paid / remaining (§BJ) — Oct 2026

**Status: implemented** — REQUIRED **§BJ** · `BACKEND_SUBVENDORS.ts`

| Item | Detail |
|------|--------|
| Columns | `subvendors.file_cost_per_kw` (default 1000), `leaser_paid`, `leaser_remaining` (default 0), `NUMERIC(14,2)` — migration `20261005120000-…` + boot ensure |
| Input | camel + snake on `POST` / `PATCH /admin/subvendors[/:id]`; whole INR >= 0; `fileCostPerKw` 0 / invalid → 1000 |
| PATCH | `parseSubvendorRateFields` — only sent keys written |
| Output | `publicSubvendor` always echoes all three + `profitRatio`, camel + snake |

Code: `models/Subvendor.ts`, `utils/subvendorApi.ts`, `controllers/subvendorController.ts`, `config/sequelizeBootstrap.ts`.

---

## 60. Dealer leaser payments (§BK) — Oct 2026

**Status: implemented** — REQUIRED **§BK** · `BACKEND_SUBVENDOR_LEASER.ts`

| Item | Detail |
|------|--------|
| Table | `subvendor_leaser_payments` (UUID, `vendor_id` FK CASCADE, `date`, `amount`, `type`, `remark`, `customer_ids` JSONB, `sort_order`, `updated_by`) — migration `20261007120000-…` + boot ensure |
| Routes | `GET /admin/subvendors/leaser` · `GET /admin/subvendors/:id/leaser` · `PUT /admin/subvendors/:id/leaser` (admin JWT) |
| Balance | `currentBalance` = `leaserPaid` = SUM(amount); PUT persists `leaser_paid`; optional `leaserRemaining` |
| Vendor id | Subvendor UUID or dealer id (office_inside) |

QA: new vendor → balance 0; PUT 20,000 + 30,000 → 50,000 after refresh; PUT `[]` → 0; bad date → 400 `VAL_LEASER`, old rows kept.

Code: `models/SubvendorLeaserPayment.ts`, `models/index-quotation.ts`, `utils/subvendorApi.ts`, `controllers/subvendorController.ts`, `routes/adminRoutes.ts`, `config/sequelizeBootstrap.ts`.

---

## 61. Office Inside Excel — dealer + install / meter date-or-status (§BL) — Oct 2026

**Status: implemented** — REQUIRED **§BL** · `BACKEND_PAYMENT_EXCEL_JOURNEY_STATUS.ts`

| Item | Detail |
|------|--------|
| Nested `dealer` | Already on both lists with `mobile`; added `phone` alias (lists + by-id) |
| Flat dealer | `dealerName` / `dealerMobile` (+ snake) — admin list already; added to `GET /api/quotations` |
| Dates | `installerApprovedAt`, `mcoAt`, `meteringApprovedAt` already stamped by the workflow and echoed |
| Kept | `paymentStatus`, `fileLoginStatus`, installments — unchanged |

Code: `controllers/quotationController.ts`, `controllers/adminController.ts`.

---

## 62. Office Inside Collect self / To Chairbord (§BM) — Oct 2026

**Status: implemented** — REQUIRED **§BM** · `BACKEND_COLLECT_SELF_LEASER.ts`

| Item | Detail |
|------|--------|
| Phase columns | `quotation_payment_phases`: `collectDestination` / `collectKind` VARCHAR(16), `collectSelfAmount` / `collectChairbordAmount` NUMERIC(14,2) — Cash/UPI only, else null |
| Input | camel or snake on PUT `…/installments` + PATCH `…/payment-details`; destination default `chairbord`; kind `complete` / `partial` only when self; extra keys stripped (no 400) |
| Split | chairbord → self 0 / chairbord paid; self + complete → paid / 0; self + partial → sent self (≤ paid) / remainder |
| GET | Every phase echoes all four (camel + snake), quotation + admin list / by-id; legacy null → chairbord |
| Leaser GET/PUT | Also echoes `totalPayment` / `total_payment` (= `leaser_paid` = SUM) |
| Leaser id | `subvendor_leaser_payments.id` UUID → TEXT; client `lp-self-{quotationId}-{phase}` kept; re-save replaces; id owned by another vendor moves (their `leaser_paid` recomputed) |
| Not done | Installment handler does not create leaser rows (SPA PUTs leaser) |

Migrations `20261008120000-collect-destination-and-leaser-text-id.js`, `20261009120000-add-collect-kind-and-split-to-payment-phases.js` + boot ensure.

## 63. Crompton set inverter follows the set — 3kW / 5kW (§BN) — Oct 2026

**Status: implemented** — REQUIRED **§BN** · `BACKEND_CROMPTON_DCR_SET.md` / `BACKEND_CROMPTON_DCR_SET.ts`

| Item | Detail |
|------|--------|
| Validation | No 3.6kW requirement; Crompton set skips catalog size checks; 3kW / 5kW / legacy 3.6kW all accepted |
| Persist / echo | `inverterSize` kept as sent; never rewritten to / from 3.6kW; filled from `systemSize` only when missing |
| Set price | `panelType === "Crompton set"` + `systemSize` + 1-Phase → 210000 / 295000; `inverterSize` ignored |
| Pricing tables | Defaults + seed: 3kW set → 3kW inverter, 5kW set → 5kW; GET rewrites stored Crompton set rows / presets still on 3.6kW; Crompton inverter component 3.6kW → 3kW (₹42,000) |

Code: `utils/quotationCromptonDcr.ts`, `utils/defaultPricingTables.ts`, `controllers/configController.ts`, `BACKEND_PRICING_TABLES_SEED.json`. No migration.

## 64. Office Inside table cost/profit vs vendor cost/profit (§BO) — Oct 2026

**Status: verified, no code change** — REQUIRED **§BO** · `BACKEND_SUBVENDOR_LEASER.ts`

| Item | Detail |
|------|--------|
| Table Cost of site | `quotations.site_cost` = PI + others (`PATCH …/payment-details { siteCost }`); echoed on quotation + admin list / by-id |
| Vendor Cost of site | ledger `cost_of_site` = PI + file + GST + others (`PATCH /admin/subvendors/ledger/:quotationId`); GET echoes pi / others / fileCharges / gstCharges / proposal / costOfSite |
| Separation | Neither handler writes the other column |
| Total remaining | FE: Profit vendor − Total payment; `leaser_remaining` stored only when sent, never from `profit_ratio` |
| Example | PI 153775, file 3000, GST 5004 → siteCost 153775, costOfSite 161779 |

## 65. Google Sheets — credentials missing vs invalid vs Google 403 (§BP) — Oct 2026

**Status: implemented** — REQUIRED **§BP** · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts`

| When | HTTP | error.code |
|------|------|------------|
| Both credential env vars empty (no key file) | 503 | `GOOGLE_SHEETS_CREDENTIALS_MISSING` |
| JSON invalid / not a service account key / path missing | 500 | `GOOGLE_SHEETS_CREDENTIALS_INVALID` |
| Google 403 | 500 | `GOOGLE_SHEETS_PERMISSION_DENIED` (+ share-with-email hint) |
| Other Google / JWT | 500 | `GOOGLE_SHEETS_API_ERROR` (Google's message) |

Discover / Sync / Sync-all body: `{ success: false, error: { code, message } }`. Code: `utils/hrSheetGoogleAuth.ts`, `controllers/hrSheetSourceController.ts`, `utils/sheetAutoSyncCron.ts`. Restart API after `.env` edits.

## 66. Dealer leaser date = Accounts Due Date (§BQ) — Oct 2026

**Status: implemented** — REQUIRED **§BQ** · `BACKEND_COLLECT_SELF_LEASER.ts` / `BACKEND_SUBVENDOR_LEASER.ts`

| Item | Detail |
|------|--------|
| Leaser PUT | `date` / `payment_date` DATEONLY as sent (YYYY-MM-DD); DD/MM/YYYY / ISO → India day; never NOW() / paymentDate |
| Leaser GET | `date`, `paymentDate`, `payment_date` = `"YYYY-MM-DD"` |
| Installment GET | `dueDate` + `due_date` = `"YYYY-MM-DD"` (was UTC ISO datetime); input accepts `due_date` too |
| Installment save | Does not touch leaser rows / dates |

Code: `utils/dateOnly.ts`, `utils/subvendorApi.ts`, `utils/quotationPaymentPhases.ts`, `controllers/adminController.ts`, `controllers/quotationController.ts`, `validations/quotationValidations.ts`.

## 67. Calling Data tabs — Scheduled ⊂ Connected, Dialled includes scheduled (§BR) — Oct 2026

**Status: implemented** — REQUIRED **§BR** · `BACKEND_CALLING_DATA_TABS.ts`

| Item | Detail |
|------|--------|
| Lists | Dialled / Connected / Not Connected = latest action per lead; future `nextFollowUpAt` no longer hides a lead |
| Scheduled | Rescheduled assignments with a connected latest status only (not-connected callbacks excluded); `counts.scheduled` matches |
| PATCH outcomes | `called` Interested · `not_interested` Not Interested Currently · `follow_up` Follow-up Pending + `nextFollowUpAt` |
| Scheduled PATCH | Allowed before due (was `LEAD_005`) |
| Move / Connected edit | Completed lead: latest history row updated; Decision Pending → assignment `rescheduled` |

Code: `controllers/callingLeadController.ts`. ~1–1.5 s per list for dealers with 15–20k called leads.

## 68. Calling actions — Social Media vs Calling data source (§BS) — Oct 2026

**Status: implemented** — REQUIRED **§BS** · `BACKEND_CALLING_SOCIAL_SOURCE.ts` (FE notes label this §BR / HANDOFF §64; those numbers are taken here)

| Item | Detail |
|------|--------|
| Fields (camel + snake) | `sourceType`, `platform`, `campaignName`, `sheetSourceId`, `uploadFileName`, `externalId` + `isSocialMedia`, `leadSource` (`social_media` / `calling_data`) |
| Endpoints | `GET /dealers/me/calling-queue/next\|current` (incl. tab arrays), `GET /dealers/me/calling-actions` (+ `/dialled\|connected\|not-connected`), `GET /admin/calling-actions`, `GET /hr/calling-actions`, PATCH response |
| Snapshot | `PATCH …/calling-queue/:leadId/action` copies the lead + upload batch source onto the history row |
| Schema | 6 nullable columns on `calling_action_history`; boot ensure + migration `20261013120000` backfill from `calling_leads` + `calling_lead_upload_batches` |
| Rule | Social = `sheetSourceId` set / `google_sheet` / meta / ig / fb; CSV stays `csv` |

Code: `models/CallingActionHistory.ts`, `utils/callingQueueSocialFields.ts`, `controllers/callingLeadController.ts`, `config/sequelizeBootstrap.ts`. Dev backfill: 215 `google_sheet` (fb 158, ig 57), 116,661 `csv`.

Note: the admin / HR / dealer `calling-actions` list has its own row mapper — it now spreads `callingActionSourceFields(row)` too (this was the reason Calling Reports showed Social 0).

## 69. Calling Reports — list filter source / connection / search (§BT) — Oct 2026

**Status: implemented** — REQUIRED **§BT** · `BACKEND_CALLING_SOCIAL_SOURCE.ts` §6 (FE notes label this §BS / HANDOFF §65)

| Query | Detail |
|-------|--------|
| `source=all\|social\|normal` | SQL on the action snapshot, falling back to the lead |
| `connection=all\|connected\|not_connected` | Same classifier as the cards (`classifyCallingConnection`); unanswered / switched off / … = not connected |
| `search` | Unchanged — name, last-10 mobile, dealer, status / remark |
| Cards | `/calling-actions/summary` and list `summary` (full scope) ignore source / connection / search |
| Bad values | Ignored, no 400 |
| Auth | §AX — admin / calling_reports / hr JWT (already in place) |

Applies to `GET /admin/calling-actions`, `/hr/calling-actions`, `/dealers/me/calling-actions`. `connection` loads the filtered ids then pages in JS (~1.5–2 s on all 117k rows; < 0.5 s once date / source narrows it).

## 70. Payment management Office — Chairbord / Other (§BU) — Oct 2026

**Status: implemented** — REQUIRED **§BU** · `BACKEND_COLLECT_SELF_LEASER.ts` (FE notes label this §BK / HANDOFF §57)

| Item | Detail |
|------|--------|
| Destination | `chairbord` (default) \| `other` \| `self` — Cash/UPI only, else null |
| Other office | `collectVendorId` / `collect_vendor_id` stored as sent; null unless `other` |
| Split | `collectSelfAmount` = Other/self share, `collectChairbordAmount` = remainder; `collectKind` complete / partial |
| Echo | All five keys camel + snake on quotation + admin GETs |
| Leaser ids | `lp-collect-…` / `lp-self-…` kept verbatim (TEXT); installment save creates no leaser rows |
| Schema | `quotation_payment_phases."collectVendorId"` VARCHAR(64) — boot ensure + migration `20261014120000` |

Code: `utils/paymentMode.ts`, `utils/quotationPaymentPhases.ts`, `models/QuotationPaymentPhase.ts`, `validations/quotationValidations.ts`, `config/sequelizeBootstrap.ts`.

## 71. Calling PATCH → Final Decision + sheet write-back (§BV) — Oct 2026

**Status: implemented** — REQUIRED **§BV** · `BACKEND_CALLING_DATA_TABS.ts` §3 · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` · `utils/callingSheetDecision.ts`

| Item | Detail |
|------|--------|
| Persist | Connected / Move → `finalDecision` (`Interested` \| `Not Interested` \| `Pending`), `finalDecisionReason`, `secondCallResponse` on `calling_leads` |
| Source | Body `finalDecision` / `secondCallResponse` (camel + snake), else tagged `status_text` / action |
| Omit | `statusCategory = call_connectivity` (Not Connected reasons) — no Final Decision |
| Transfer | Free remark `Transferred from Not Connected: {msg}` (legacy `Transfer Reason:` OK) |
| Write-back | After outcome PATCH → `scheduleHrLeadSheetWriteBack` when `sheetSourceId` set (immediate; cron ≤1h fallback) |
| Pull sync | Existing sheet leads skipped — never overwrite DB final_decision / call fields from empty/older cells |

Code: `utils/callingSheetDecision.ts`, `controllers/callingLeadController.ts` (`updateDealerCallingQueueAction`), `utils/hrSheetWriteBack.ts`, `utils/hrSheetSourceSync.ts`.

## 72. Meta form email + Q&A on Current Lead (§BW) — Oct 2026

**Status: implemented** — REQUIRED **§BW** · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` · `utils/callingLeadFormFields.ts`

| Item | Detail |
|------|--------|
| Schema | `calling_leads.email`, `"formAnswers"` JSONB, `"rawPayload"` JSONB — boot ensure + migration `20261017120000` |
| Sync | Sheet `email` + 3 Meta Q&A columns → `formAnswers[{question,answer}]`; full row → `rawPayload`; `customerNote` human-readable summary |
| Echo | Dealer queue current/next/lists, calling actions, HR upload rows — `email`, `formAnswers`/`form_answers`, `raw`/`raw_json`, `customerNote`/`customer_note` |
| Fallback | API derives from `rawPayload` when columns empty; sync fills empty email/formAnswers on existing sheet leads without touching CRM call fields |

Code: `models/CallingLead.ts`, `utils/callingLeadFormFields.ts`, `utils/hrSheetSourceSync.ts`, `utils/callingQueueSocialFields.ts`, `controllers/callingLeadController.ts`.

## 73. Office Outside records — not All quotations (§BX) — Oct 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_OFFICE_OUTSIDE.ts`

| Item | Detail |
|------|--------|
| Dataset | `office_outside_records` + `office_outside_ledger` — never written into `quotations` |
| Vendors | `GET /admin/subvendors?kind=office_outside` only; `vendorId` must be that kind |
| Amount | `subtotal` is the display amount (whole INR) |
| File type | `loan` \| `cash` \| `mix` |
| Slip | `PATCH …/:id/slip` `{ items, notes }` — no Chairbord branding / PDF logo |
| Send | `POST …/:id/send-to-accounts` → `sent_to_accounts`; still absent from All quotations |
| Ledger | `GET/PATCH /admin/office-outside/ledger/:id` keyed by record id; extra `GET …/ledger` list |

Code: `models/OfficeOutsideRecord.ts`, `models/OfficeOutsideLedger.ts`, `utils/officeOutsideApi.ts`, `controllers/officeOutsideController.ts`, `routes/adminRoutes.ts`, `config/sequelizeBootstrap.ts`, migration `20261020120000`.

## 74. Office Outside installments + GST ledger + outside leaser (§BX) — Oct 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_OFFICE_OUTSIDE.ts`

| Item | Detail |
|------|--------|
| Columns | `installments_json`, `payment_status`, `payment_mode`; `file_type` nullable; ledger `cash_amount` |
| Payment | `PATCH /admin/office-outside/:id/payment-details` — quotation installment body, stored on the OO record (not quotations) |
| Sent rows | PATCH vendor / fileType still allowed (no `OO_ALREADY_SENT`); create without fileType is 201 |
| Accounts | `GET /admin/office-outside?status=sent` — never mixed into quotations GET |
| Ledger | GST `(proposal − PI) × 8.9%` if PI > 0 else 0; `costOfSite = PI + file + GST + others`; persist loan/cash/remaining |
| Leaser | `office_outside` vendors 200; `customerIds` may be `OO-*`; profit = subtotal − costOfSite (ignore `profit_ratio`) |
| Collect Other | SPA PUTs the outside vendor, not Office Inside |

Code: same as §73 + migration `20261020140000`.

## 75. Office Outside one customer = one row (§BX) — Oct 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_OFFICE_OUTSIDE.ts`

| Item | Detail |
|------|--------|
| Storage | `office_outside_records` only — never quotations, never SPA localStorage |
| Mobile | Last 10 digits on every write; unique index `office_outside_mobile_unique` where length = 10 |
| Dedupe | Keep newest `updated_at` before creating the index |
| POST | If that mobile exists, update the same id / `OO-*`. Unique race → upsert or `409 OO_DUPLICATE_CUSTOMER` + `existingId` |
| PATCH | Moving a 10-digit mobile onto another row → same 409 |
| GET | `?mobile=` exact one-customer lookup; `?status=sent` Accounts; empty list `200 { records: [] }` (never 204) |

Code: same as §73–§74 + migration `20261021120000`.

## 76. Office Outside Send to Accounts (no new route) — Oct 21 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_OFFICE_OUTSIDE.ts`

SPA Send button is frontend-only. Same `POST /admin/office-outside/:id/send-to-accounts`.

| Item | Detail |
|------|--------|
| Vendor | PATCH `outsideVendorId` (kind `office_outside`) persisted as `vendor_id`; GET echoes `outsideVendorId` / `vendorId` |
| Send | Sets `sentToAccountsAt` + `sent_to_accounts`; returns the row. Empty vendor → `400 OO_VENDOR_REQUIRED` |
| `:id` | UUID PK first, then `OO-*`. Do not 404 because the id is not OO-prefixed. Missing → `404 OO_404` |
| Accounts | `GET ?status=sent` = `sentToAccountsAt IS NOT NULL` (and status sent) |

## 77. Office Outside Revert / retrieve-from-accounts — Oct 21 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_OFFICE_OUTSIDE.ts`

| Item | Detail |
|------|--------|
| Route | `POST /admin/office-outside/:id/retrieve-from-accounts` — admin or accounts JWT |
| `:id` | UUID PK or `OO-*` (same as Send). Missing → `404 OO_404` |
| Write | `sent_to_accounts_at = NULL`, status `draft`. Do not delete the row. Keep vendor / file type / ledger |
| Echo | `sentToAccountsAt: null` (key present). `sent: false` |
| Lists | After revert, `GET ?status=sent` omits it; GET all / `?status=pending` includes it |
| Idempotent | Already pending → 200. Never `OO_VENDOR_REQUIRED` / `OO_ALREADY_SENT` |
| Fallback | `PATCH /admin/office-outside/:id { "sentToAccountsAt": null }` |

## 78. Sheet CREATED is not calling status — Oct 22 2026

**Status: implemented** — REQUIRED **§AO** · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` · `BACKEND_CALLING_QUEUE_CURRENT.ts`

| Item | Detail |
|------|--------|
| Persist | Meta `lead_status=CREATED` stays on `calling_leads.sheetLeadStatus` only |
| Calling status | `queued` or `assigned` — never `CREATED`. One-shot remaps leftover `created`/`open`/`pending` |
| Assign | `POST /hr/sheet-sources/:id/assign-created` round-robins leftover CREATED / blank-Final rows to the tab dealer pool (or another enabled tab on the same spreadsheet). Sync also runs this after active_cap |
| Queue | `GET /dealers/me/calling-queue/current` + `/next` return those assigned rows; echo `lead_status` / `sheetLeadStatus` separately |

## 79. Office Outside amount / loan persist — Oct 23 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_OFFICE_OUTSIDE.ts`

| Item | Detail |
|------|--------|
| Columns | `loan_amount` / `cash_amount` on `office_outside_records` and `office_outside_ledger` |
| Record PATCH | `PATCH /admin/office-outside/:id` saves `subtotal` / `amount` / `loanAmount` / `cashAmount` (partial) |
| Ledger PATCH | Same loan/cash; omitted keys stay (All Outside Save `{ proposal, loanAmount, cashAmount }` keeps PI/file/GST) |
| Copy | Ledger loan/cash written onto the record so GET list echoes them |
| Echo | GET record and ledger return `loanAmount` / `cashAmount` |
| Fill | Loan file with loan 0 → use the amount. A saved loan > 0 stays as-is |

## 80. Office Outside Accounts → Vendor Outside hop — Oct 23 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_OFFICE_OUTSIDE.ts`

| Item | Detail |
|------|--------|
| Column | `sent_to_outside_at TIMESTAMPTZ NULL` |
| Send to Accounts | `POST …/send-to-accounts` sets `sent_to_accounts_at` only — never `sent_to_outside_at` |
| Send to Outside | `POST …/send-to-outside` (admin or accounts JWT) sets `sent_to_outside_at`; keeps `sent_to_accounts_at` |
| Retrieve | `POST …/retrieve-from-accounts` clears **both** timestamps and echoes them as `null` |
| PATCH | `{ sentToOutsideAt: null }` clears only outside; `{ sentToAccountsAt: null }` clears both |
| GET | `?status=sent` = accounts timestamp set; `?status=outside` = outside timestamp set; `?status=pending` = both null |

## 81. Vendor Outside bills persist — Oct 23 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_SUBVENDOR_BILLS.ts`

| Item | Detail |
|------|--------|
| Table | `subvendor_bills` — date, basic_amount, payment_mode, remark, customer_ids, bill file name/data/url |
| Routes | `GET /admin/subvendors/bills` · `GET/PUT /admin/subvendors/:id/bills` (admin JWT; mount `/bills` before `/:id`) |
| PUT | Full replace on Save payments. Same id without a new file keeps the previous file. File max 2.5 MB; body 5 MB |
| Not leaser | PUT `/admin/subvendors/:id/leaser` does not write bills |
| Loan/cash | `0` is unset on PATCH record; a saved amount > 0 sticks |

## 82. Vendor Office / Vendor Outside Paid amount — Oct 24 2026

**Status: implemented** — REQUIRED **§BX** · `BACKEND_INSTALLMENT_REPLACE.ts` · `BACKEND_OFFICE_OUTSIDE.ts`

| Item | Detail |
|------|--------|
| No new route | Accounts Paid = SUM of installment `paidAmount` |
| Vendor Outside | GET `/admin/office-outside` (list + by id, `status=outside` / `sent`) echoes `installments` with `paidAmount` plus scalar `paidAmount` |
| PATCH payment-details | Full replace of phases; persist each `paidAmount`; ledger `received_amount` = that sum. Do not mint a 1-installment pay-full row |
| Vendor Office | GET `/admin/quotations` + by id: `paidAmount` = SUM of that quotation’s installment `paidAmount` |
| Separate | Bills = `/admin/subvendors/:id/bills`. Leaser = `/admin/subvendors/:id/leaser`. Profit vendor (Outside) = paid − bill − charges − GST |

## 83. Vendor Outside bill ₹0 zeros GST / profit / remaining — Oct 24 2026

**Status: implemented** — REQUIRED **§CB** (FE notes §66 / their §BT) · `BACKEND_SUBVENDOR_LEASER.ts` · `BACKEND_SUBVENDOR_BILLS.ts` · `BACKEND_OFFICE_OUTSIDE.ts`

No new route. Payments-first then Bills is UI only — do not reorder GET leaser / GET bills. Office Inside leaser is unchanged.

| Item | Detail |
|------|--------|
| Bill | `billSum` = `SUM(subvendor_bills.basic_amount)`. No bills / all basics 0 → `billSum: 0` |
| PUT leaser | Persist `leaserRemaining` as sent (SPA sends 0 when bill is 0). Do not overwrite with `(paid − bill − charges − GST) − leaser_paid` while bill is still 0 |
| Omitted remaining | `office_outside` only: `billSum <= 0` → `leaser_remaining = 0`; else remaining = profit − leaser paid |
| GET leaser | Echo `billSum` / `gst` / `profit` (all 0 when `billSum <= 0`). Remaining echo 0 when bill is 0 |
| GET/PUT bills | Echo `billSum` (0 when empty). Do not compute GST / profit on this route |
| Helpers | `officeOutsideLeaserGst` / `officeOutsideLeaserProfit` / `officeOutsideLeaserRemaining` |
| Example | Paid ₹1,70,000, bill ₹0 → GST ₹0, profit ₹0, remaining ₹0 |

## 84. Jaipur / Ajmer sheet + 10-min pull + 2-hour write-back — Oct 26 2026

**Status: implemented** — REQUIRED **§CC** (FE notes §67 / their §BU) · `BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts` · `BACKEND_ADMIN_QUOTATION_STATUS.ts`

| Item | Detail |
|------|--------|
| Spreadsheet | `GOOGLE_SHEETS_SPREADSHEET_ID=1XOBfLVkqJ6NHe8s1t-FAZXhwWUFwGfp3WwSYdHBriqk` — share with the service account as Editor |
| Discover | Upsert only tabs named Jaipur and Ajmer. Disable sources on any other spreadsheet id |
| Pull | Every **10 min** `POST /hr/sheet-sources/sync-all` (`x-cron-secret`) |
| Write-back | Every **2 hours** `POST /hr/sheet-sources/write-back-all` — Assigned Dealer, status, Remarks, 1st/2nd Call, Final Decision, Address. Immediate after assign / call / revert |
| Call columns | `first_call_response` / `second_call_response` = DB `status_text` (`Call Unanswered`, `Interested`). Never `[call_connectivity] …` |
| CREATED | Still import and assign to that tab's dealer pool (Assignment Status not left blank) |
| Stale reassign | Assigned, no action, dealer not live in 24h → random other dealer in the same tab pool who was live in 24h |

Code: `utils/hrSheetGoogleAuth.ts`, `utils/sheetAutoSyncCron.ts`, `utils/sheetWriteBackCron.ts`, `utils/hrSheetWriteBack.ts`, `utils/callingSheetDecision.ts`, `controllers/hrSheetSourceController.ts`, `controllers/callingLeadController.ts`, `routes/hrLeadRoutes.ts`.

## 85. Accounts Proposal on admin approve — Oct 26 2026

**Status: implemented** — REQUIRED **§CD** (FE notes §68 / their §BV) · `BACKEND_APPROVE_PROPOSAL.ts`

No new route. `PATCH /admin/quotations/:quotationId/status`.

| Payment type | Persist |
|--------------|---------|
| Loan / Cash + loan | `body.proposal` (or `proposalAmount`) required, INR > 0. Else 400 `VAL_PROPOSAL` |
| Cash | `quotations.proposal` = quotation subtotal. Body may omit proposal |
| Reject | `quotations.proposal = null`. Do not delete the ledger row |

Then upsert `subvendor_ledger` for that quotation: set only `proposal` (and loan if saved). Do not wipe PI / GST / others. Ledger failure is non-fatal (approve still 200). Echo `proposal` on PATCH, GET list (`status=approved`), and GET detail.

## 86. Bank fees (loan / cash+loan; DB not localStorage) — Oct 30 2026

**Status: implemented** — REQUIRED **§CE** (FE notes §70 / their §BX) · `BACKEND_BANK_FEES.ts` · **Dec 12 Submit fix → §116 / §DI**

`yarn migrate` (or bootstrap `ADD COLUMN IF NOT EXISTS`).

`ALTER TABLE quotations ADD COLUMN IF NOT EXISTS bank_fees NUMERIC(14,2) DEFAULT 0;`
`ALTER TABLE office_outside_records ADD COLUMN IF NOT EXISTS bank_fees NUMERIC(14,2) NOT NULL DEFAULT 0;`

`PATCH /quotations/:id/payment-details`, installments PUT/PATCH, `/bank-fees` aliases, and `PATCH /admin/office-outside/:id/payment-details` persist `bankFees` / `bank_fees`. Echo on GET. Cash `paymentType` / `fileType` stores `0`.

- `paid` = `SUM(installment.paidAmount)` — never add fees
- `remaining` = subtotal − discount − bankFees − paid (quotations remaining uses amountAfterSubsidy as the base)
- `completed` when remaining ≤ 0
- Do not 400 `VAL_012` / `VAL_013` when paid + fees == subtotal
- Do not treat fees as Final Settlement `d`
- Do not use localStorage

## 87. Approve 400 even when Proposal amount is filled — Oct 30 2026

**Status: implemented** — REQUIRED **§CF** (FE notes §71 / their §BY) · `BACKEND_APPROVE_PROPOSAL_FIX.ts`

Live bug: Admin Approve (Loan) with Proposal amount ₹1,60,000 still returned `VAL_PROPOSAL` because Zod `pick()` stripped `proposal` / `proposalAmount` / `proposal_amount`.

`PATCH /admin/quotations/:id/status` reads any of those keys as a number or numeric string (`₹` / commas OK). Do not reject with `typeof !== "number"`. Schema is `.passthrough()` so the keys are not stripped.

Loan / mix 400 only when none of them is INR > 0. Cash still stores subtotal. Persist and echo `quotations.proposal`. Upsert ledger proposal only.

## 88. Dealer Payments — all agent approved files (incl. settled) — Nov 24 2026

**Status: implemented** — REQUIRED **§CG** (FE notes §74 / their §CB) · `BACKEND_DEALER_PAYMENTS_ALL.ts`

`GET /api/quotations?status=approved&limit=1000&includeMedia=false` (dealer JWT):

- Scope: `dealerId = req.dealer.id` only
- Pagination: real `total` / `totalPages` / `hasNext` (limit up to 1000)
- Always echo `installments` / `paymentPhases` (do not strip when `includeMedia=false`)
- **Do not** drop settled / completed / remaining 0 rows from `status=approved`
- Echo `dealerId` / `dealer_id` as string; `dealer.name` for FE match

Code: `controllers/quotationController.ts` → `getQuotations`.

## 93. File login unlock OTP — Already Login / Loggined → Not set / Pending (**§CL**) — Dec 1 2026

**Status: implemented** — REQUIRED **§CL** (FE notes **§81** / their **§CI**) · `BACKEND_FILE_LOGIN_UNLOCK_OTP.ts` · related `BACKEND_DEALER_FILE_LOGIN.ts`

**FE labels (no API rename):** `already_login` → **Already Login**; `login_now` → **Loggined**; Not set / Pending for login unchanged.

**Backend:**

1. `approval_otps.purpose`: `approve` | `file_login_unlock` — unique `(quotation_id, purpose)`.
2. `POST /api/approval-otp/send` + `/verify` accept `purpose` / `otpPurpose`.
3. Verify must match purpose (approve OTP ≠ unlock OTP).
4. Same 2FA SMS template; context **file login unlock** vs **quotation approval**.
5. After verify, admin file-login PATCH (`resetFileLogin` or `pending_for_login`) works as today.
6. Optional harden: require recent unlock verify before leaving Already Login / Loggined.

**Copy-paste:** `BACKEND_FILE_LOGIN_UNLOCK_OTP.ts` · REQUIRED **§CL** · FE **§81** / **§CI**

## 94. Dealer custom calling lead (**§CM**) — Dec 3 2026

**Status: implemented** — REQUIRED **§CM** (FE notes **§82** / their **§CJ**) · `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts` · Dec 12 lead source → **§117** / **§DJ**

`POST /api/dealers/me/calling-queue/custom-leads` (+ aliases `/calling-leads/custom`, `/leads/custom`, `/calling-queue/leads`):

1. Body: `name` + `mobile` required; optional `kNumber`, `city`, `state`, `address`, `customerNote`; **§DJ** also requires `leadSource`
2. Insert `calling_leads` + `dealer_lead_assignments` for JWT dealer (`status: assigned`)
3. Batch `sourceType = custom` so queue / reports show Calling data (not Social)
4. Return lead in same shape as calling-queue current/next; lead appears on GET current/next

**Copy-paste:** `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts` · REQUIRED **§CM** · FE **§82** / **§CJ**

## 95. Calling Reports — approved / completed quotations (**§CN**) — Dec 4 2026

**Status: implemented** — REQUIRED **§CN** (FE notes **§83** / their **§CK**) · `BACKEND_CALLING_REPORTS_APPROVED.ts`

`GET /api/admin/calling-actions` (and HR alias) merges synthetic Connected/Approved rows for `status IN (approved, completed)` quotations in the same date/dealer/source/search window. Echoes `fromApprovedQuotation: true` + `quotationId`. Dedups against real actions by mobile+day.

## 96. Quotation Ad Source — social vs normal (**§CO**) — Dec 4 2026

**Status: implemented** — REQUIRED **§CO** (FE notes **§84** / their **§CL**) · `BACKEND_QUOTATION_AD_SOURCE.ts`

Persist `quotations.lead_source` (`social` | `calling` | `custom` | `direct`) on create from calling lead. Echo `leadSource` / `sourceType` / `leadId`. Filter: `?adSource=social|normal|all`.

## 97. ACDB / DCDB catalog — Havells+Elmex / Elmex (**§CP**) — Dec 4 2026

**Status: implemented** — REQUIRED **§CP** (FE notes **§85** / their **§CN**) · `BACKEND_ACDB_DCDB_CATALOG.ts`

Catalog defaults keep Havells+Elmex / Elmex. `validateProductSelection` aliases plain `Havells (1|3-Phase)` → ACDB Havells+Elmex / DCDB Elmex. Tata `As per the set` unchanged.

## 98. Admin load performance — lean lists + pagination (**§CQ**) — Dec 4 2026

**Status: implemented** — REQUIRED **§CQ** (FE notes **§86** / their **§CQ**) · `BACKEND_ADMIN_LOAD_PERF.ts` · related `BACKEND_LIST_FAST_PATH.ts`

1. `includeMedia=false` / `includeVisits=false` on `GET /admin/quotations`, `/quotations`, installer/queue (shared `utils/listQueryFlags.ts`).
2. Skip document joins + final-confirmation / installation photo payloads when media off; strip fat keys from list rows.
3. Pagination always includes `total` + `totalPages`.
4. `GET /admin/statistics` remains pre-aggregated (cached counts). Detail GET by id unchanged (full media).

## 99. Subvendor File cost ₹/kW — allow explicit 0 (**§CR**) — Dec 4 2026

**Status: implemented** — REQUIRED **§CR** (FE notes **§87** / their **§CR**) · `BACKEND_FILE_COST_ZERO.ts` · `utils/subvendorApi.ts`

`roundFileCostPerKw`: missing/invalid → `1000`; **explicit `0` stays `0`** (never `n || 1000`). PATCH `{ fileCostPerKw: 0 }` persists; GET echoes `0`.

## 100. Calling Submit — close lead, return a DIFFERENT next lead (**§CS**) — Dec 7 2026

**Status: implemented** — REQUIRED **§CS** (FE notes **§89** / their **§CT**) · `BACKEND_CALLING_SUBMIT_NEXT_LEAD.ts` · `controllers/callingLeadController.ts`

- `PATCH /dealers/me/calling-queue/:leadId/action` (+ alias `/me/lead-queue/:leadId/action`), any action except `start`: assignment closed in the transaction first — `called` / `not_interested` → `completed`; `rescheduled` / `follow_up` (with `nextFollowUpAt`) → `rescheduled` + `next_follow_up_at`. Never left `in_progress`. `start` unchanged.
- Response (root and `data`): `{ success, lead: <submitted lead>, nextLead: <other lead|null>, currentLead: <same as nextLead>, counts, queue, leads, pendingLeads, ... }`. The snapshot is built **after commit** with `excludeLeadId = leadId`, so `nextLead.id !== leadId` and the submitted lead is not in `queue/leads/pendingLeads`.
- `GET /calling-queue/next|current` (+ `/lead-queue/*`): optional `?excludeLeadId=` (alias `exclude_lead_id`); `findOpenAssignedLeadsForDealer` additionally drops `completed|closed|done` and `rescheduled` with a future follow-up.
- Note: `follow_up` without a `nextFollowUpAt` still completes (unchanged legacy rule).

## 101. Metering step OTP sent to the assigned person (**§CT**) — Dec 7 2026

**Status: implemented** (items 1–4; optional hardening 5 not enforced) — REQUIRED **§CT** (FE notes **§90** / their **§CU**) · `BACKEND_METERING_STEP_OTP.ts` · `utils/otp/approvalOtp.ts` · `server.ts` · `models/ApprovalOtp.ts`

- `normalizePurpose`: `approve | file_login_unlock | metering_step`; **unknown purpose → 400** (no fallback to `approve`).
- `POST /api/approval-otp/send` with `purpose: metering_step` requires `recipient: "assignee"` + `recipientUserId` (alias `recipient_user_id`; `recipientUsername` fallback). Recipient and mobile are resolved from the DB (Dealer / Visitor / AccountManager union with the Metering access key); client mobile is ignored. 400 if inactive / no Metering access / no valid 10-digit mobile. SMS context `metering step`. Metering purpose requires a JWT with admin/Metering access (same as `authorizeMeteringOrAdmin`).
- `GET /api/approval-otp/metering-assignees` → `{ assignees, data: { assignees } }` (`id, username, firstName, lastName, mobile`); auth: admin / Metering access.
- `approval_otps.recipient_user_id` (bootstrap migration) stored on send, returned on send + verify (`recipientUserId`, `recipientLabel`). Verify stamps `quotations."meteringOtpVerifiedByUserId"` / `"meteringOtpVerifiedAt"` (columns added in bootstrap).
- `listQuotationAssignable` gained an `accessKey` option (default `quotation`).
- Not done: gating forward metering stage endpoints on a recent verified OTP (the `meteringOtpVerifiedAt` stamp is ready for it).

## 102. Visitor visit-action OTP (**§CU**) — Dec 7 2026

**Status: implemented** (items 1–4; optional gate 5 not enforced) — REQUIRED **§CU** (FE notes **§91** / their **§CV**) · `BACKEND_VISIT_ACTION_OTP.ts` · `utils/otp/approvalOtp.ts` · `server.ts`

- `purpose: "visit_action"` on `/approval-otp/send` + `/verify`, `visitId` (alias `visit_id`); `quotationId` optional (falls back to the visit id). Needs a login; caller must be a visitor assigned to the visit (JWT id matches an assignment) or an admin (→ first assignment) else **403**; unknown visit **404**.
- Recipient = the visit's assigned visitor; mobile read from `visitors` (fallback `dealers`) — never from the request; 400 if no valid 10-digit mobile. SMS "visit action"; 30 min.
- `approval_otps.visit_id` added; unique index is now `(quotation_id, purpose, COALESCE(visit_id,''))` (`approval_otps_quotation_purpose_visit_uidx`; old two-column index dropped). Verify looks up by `(purpose, visit_id)`, so an OTP for visit A cannot act on visit B. Verify stamps `visits."otpVerifiedBy"` / `"otpVerifiedAt"`.

## 103. Installation submit OTP + generic assignees list (**§CV**) — Dec 7 2026

**Status: implemented** (optional completion gate not enforced) — REQUIRED **§CV** (FE notes **§92** / their **§CW**) · `BACKEND_INSTALLATION_SUBMIT_OTP.ts`

- `purpose: "installation_submit"`: same design as `metering_step` — `recipient: "assignee"` + `recipientUserId`, mobile from DB, 400 if inactive / no **Installation** access / no valid mobile. SMS "installation submit"; 30 min. Needs admin or Installation-access login. Verify stamps `quotations."installationOtpVerifiedByUserId"` / `"installationOtpVerifiedAt"`.
- `GET /api/approval-otp/assignees?access=installation|metering` (unknown → 400; auth by section); `/approval-otp/metering-assignees` is now an alias.
- Unknown purposes → 400 for all of: `approve | file_login_unlock | metering_step | installation_submit | visit_action`.
- Not done: gating `/installer/quotations/:id/completion-documents`, the approve/partial-approve transitions, and the visitor visit endpoints on a recent verified OTP (stamps are in place).

## 104. Customer timeline — who verified each step OTP (**§CW**) — Dec 7 2026

**Status: implemented** — REQUIRED **§CW** (FE notes **§93** / their **§CX**) · `BACKEND_STEP_OTP_TIMELINE.ts` · `utils/stepOtpVerifications.ts` · `utils/otp/approvalOtp.ts`

- `POST /approval-otp/send`: `stepLabel` (alias `step_label`; falls back to `visitAction`) stored in `approval_otps.step_label`.
- `POST /approval-otp/verify` (`metering_step | installation_submit | visit_action`): inserts a `quotation_step_otp_verifications` row (quotation_id, purpose, step_label, visit_id, verified_by_user_id / _label / _mobile from the OTP recipient in the DB, `verified_at`). Response already returns `recipientLabel` + `mobileNumber`. Table + index created in bootstrap (applied).
- `stepOtpVerifications: [{ id, purpose, stepLabel, at, byLabel, byMobile, byUserId, visitId }]` (+ `step_otp_verifications`), oldest → newest, on: `GET /quotations` list, `GET /quotations/:id`, `GET /admin/quotations` list, admin quotation detail, and the workflow queues (installer / metering / baldev rows). Lists use one batched query per page.
- `GET /quotations/:id/step-otp-verifications` also available (same auth as detail; a dealer can only read their own quotations).
- Not done (optional #4): the extra `statusHistory` row — skipped on purpose because status readers use the history to derive state.

## 105. Account Management PI upload — echo + permissions (**§CX**) — Dec 7 2026

**Status: implemented** — REQUIRED **§CX** · `BACKEND_ACCOUNT_PI_UPLOAD.md` ("Update — Dec 7 2026") · `controllers/quotationController.ts` (`uploadAccountPiDocuments`) · `utils/accountPiUploads.ts`

Full `piUploadUrls` list (real http(s) URLs) on the POST response; `piUploadUrls` / `piUploadUrl` echoed on `GET /quotations` (+ AM list), `GET /quotations/:id` and the admin list (one batched query per page, not media-stripped); `replacePiUploads=true` with no files = exact `existingPiUploadUrlsJson`, `blob:` ignored; writers = account-management / hr / Accounts-access / admin (no 403 for those). Vendor cost / profit are not stored by the backend.
- **(2) S3 layout:** PI objects now live at `quotations/{QT-id}/pi/{timestamp}-{uuid8}-{sanitized-name}.{ext}` (`utils/s3Service.ts` → `uploadBufferToS3Key`, `buildQuotationPiS3Key`); links are presigned on every read and opened inline; removed files are deleted from S3 after the DB commit. Original name kept in `metadata.originalName`.
- **(3) Bug fix:** `GET /quotations/:id` returned empty `piUploadUrls` (the `piUpload` image-slot loop in `utils/installationDocumentsApi.ts` overwrote the PI fields). Fixed and verified; this was the "Preview only" cause.

---

## 106. Site-addition expenses — 5 stages, Accounts verification (**§CY**) — Dec 7 2026

**Status: implemented** — REQUIRED **§CY** (FE notes **§94**) · `BACKEND_SITE_ADDITION_EXPENSES.ts` ("UPDATE Dec 7 2026 (2)") · `utils/siteAdditionExpenses.ts` · `controllers/siteAdditionExpenseController.ts`

Stages: `dealer | visitor | installation | metering | final_confirmation`. Every submission is saved **pending**; only Accounts-approved stages count toward `siteAdditionTotal` (Cost of site / vendor).

- **Submit** `POST /quotations/:id/site-addition-expenses` `{stage, lines:[{description,amount}], total?, submittedByLabel?, submittedByRole?}` — replaces the stage's lines. Same lines → earlier approve/reject kept (`changed:false`); changed lines → `pending`; empty lines clear the stage. Submitter id/label/role come from the **login token** (body labels ignored); `total` is recomputed server-side. Per-stage access: dealer = own quotation; visitor = quotation on one of the caller's assigned visits; installation / metering / final_confirmation = that section's access (installation team role too); admin = any stage. Otherwise **403**.
- **Verify** `POST /quotations/:id/site-addition-expenses/verify` `{stage, decision:"approved"|"rejected", remarks?}` — `account-management`, `hr`, Accounts access or admin only (else **403**); stores decision, time, who, remarks; **404** when the stage has no rows; **400** on bad stage/decision.
- **Echo** (`GET /quotations`, `GET /quotations/:id`, admin list + detail, visitor assigned-visits (`visit.quotation`), installer/metering/final queue rows, installation upload response): `siteAdditionExpenses{stage:{lines,total,approvedAt(=submitted time),verification,submittedByLabel,submittedByRole,verifiedAt,verifiedByLabel,verifyRemarks}}`, `siteAdditionTotal` (approved only), `siteAdditionPendingTotal` (+ snake_case). Legacy `extraExpenses` / `extraExpensesTotal` = the installation stage with its stored status. One batched query per page.
- **Stage approvals create PENDING rows:** installer upload (`extraExpensesJson`), metering `approve | send_to_mco | mark_completed` (`meteringExtraExpensesJson` / `metering_extra_expenses_json`), final approve (`finalConfirmationExtraExpensesJson` / `final_confirmation_extra_expenses_json`, accepted by `baldevDecisionSchema`). Nothing is auto-approved.
- **DB:** `quotation_site_addition_expenses` created in `config/sequelizeBootstrap.ts` with the 5-stage CHECK + `verification`, `submitted_by_*`, `verified_*`, `verify_remarks`; index `(quotation_id, stage)`. **Existing rows decision:** legacy `quotations.extraExpensesJson` lines are imported once as `installation` / **pending** (Accounts re-verifies; matches the FE treating old browser rows as pending).
- Verified against dev with minted JWTs: submit → pending, other-stage 403, other dealer 403, dealer verify 403, admin approve → totals move pending→approved, unchanged resubmit keeps decision, changed resubmit resets, empty stage verify 404 (test rows removed).

---

## 107. Vendor leaser Debit / Credit (`entry_type`) (**§CZ**) — Dec 9 2026

**Status: implemented** — REQUIRED **§CZ** (FE notes **§95**) · `BACKEND_SUBVENDOR_LEASER.ts` · `models/SubvendorLeaserPayment.ts` · `utils/subvendorApi.ts` · `controllers/subvendorController.ts`

- **Column:** `subvendor_leaser_payments.entry_type VARCHAR(16) NOT NULL DEFAULT 'Debit'` (bootstrap + migration `20261209120000-add-leaser-entry-type.js`). Model field `entryType`.
- **PUT** `/admin/subvendors/:id/leaser` accepts `entryType` / `entry_type` (Debit | Credit; missing / unknown → Debit). Payment mode stays `paymentType` / `payment_type` / `type` → Cash|Bank|UPI|Cheque|Other (unknown → Cash); FE label change only — no new mode values.
- **GET** echoes `entryType` + `entry_type` and `paymentType` + `payment_type` on each payment (plus legacy `type`).
- **Totals:** `leaser_paid` / `currentBalance` / `totalPayment` = sum(Debit amounts) − sum(Credit amounts). Legacy rows without `entry_type` count as Debit. `leaserRemaining` still persisted as sent (office_outside bill-zero rule unchanged).
- No backend change for Price set Brand removal (UI only).

---

## 108. Office Outside unique Quotation ID (`OO-XXXXXXXX`) (**§DA**) — Dec 9 2026

**Status: implemented** — REQUIRED **§DA** (FE notes **§96**) · `BACKEND_OFFICE_OUTSIDE.ts` ("CHANGELOG Dec 9 2026") · `models/OfficeOutsideRecord.ts` · `utils/officeOutsideApi.ts` · `controllers/officeOutsideController.ts`

- **PK:** `office_outside_records.id` is `STRING(64)` / `VARCHAR(64)` — no `UUIDV4` default. `office_outside_ledger.record_id` matches.
- **Create** `POST /admin/office-outside`: `id = normalizeOfficeOutsideCreateId(body.id)` — accept FE `OO-…` / `QT-…`, else mint `OO-` + 8 uppercase hex. Never invent a UUID. Client-sent id that already exists → **409** `OO_DUPLICATE_ID`; server-mint collision regenerates once. Mobile unique upsert unchanged.
- **GET** list / by id echo `id` as `OO-…` (bare UUID never returned). Search ILIKE includes id. `:id` routes accept OO-* and legacy UUID (exact PK, OO→UUID prefix match, UUID→OO-{first8} after backfill).
- **Backfill:** legacy UUID rows rewritten to `OO-` + first 8 hex (12 hex on collision); ledger `record_id` + leaser/bill `customer_ids` updated in bootstrap / migration `20261209140000-office-outside-oo-string-id.js`.

---

## 109. Office Outside Accounts PI upload (**§DB**) — Dec 9 2026

**Status: implemented** — REQUIRED **§DB** (FE notes **§97**) · `BACKEND_OFFICE_OUTSIDE.ts` · `controllers/officeOutsideController.ts` (`uploadOfficeOutsidePi`) · `routes/adminRoutes.ts`

- **Columns:** `office_outside_records.pi_upload_urls` JSONB default `[]`, `pi_upload_url` TEXT. Model `piUploadUrls` / `piUploadUrl`.
- **Route:** `POST|PATCH /admin/office-outside/:id/pi-upload` (+ `/pi-documents` alias), multipart repeatable `piUpload`, `existingPiUploadUrlsJson`, `replacePiUploads`. Auth: admin / Accounts (`authorizeAdminOrAccounts`). `:id` accepts OO-* and legacy UUID via `loadRecord`.
- **Storage:** S3 keys under `office-outside-pi/{recordId}/…` (DB stores keys; reads re-presign). Removals with `replacePiUploads=true` delete orphaned S3 objects. Does **not** require a dealer `quotations` row.
- **Echo:** `piUploadUrls` / `piUploadUrl` (+ snake_case) on GET list + by id (including `?status=sent`).

---

## 110. Accounts Cost of site / Profit unlock OTP (**§DC**) — Dec 10 2026

**Status: implemented** — REQUIRED **§DC** (FE notes **§98**) · `BACKEND_ACCOUNTS_PROFIT_UNLOCK_OTP.ts` · `utils/otp/approvalOtp.ts` · `server.ts`

- **Purpose:** `accounts_profit_unlock` (aliases: `accounts_site_profit_unlock`, `cost_of_site_unlock`, `profit_unlock`) on existing `POST /api/approval-otp/send` + `/verify`.
- **Scope id:** `quotationId` must be sentinel `ACCOUNTS-SITE-PROFIT` (no QT / OO row). Wrong id → **400** `VAL_OTP_SCOPE`.
- **OTP:** 4-digit, 30 min, replaces prior row for `(quotation_id, purpose)`, erased on verify. Recipients for `accounts_profit_unlock`: `kamlesh` (`9269666646`), `sunil` (`9251666646`), `mohan` (**Mohan Sir**, `7737015235`, also reads `mobileNumber`/`mobile_number`; never texts HR `9251005610`). Approve and file-login OTP still use `hr`. SMS context: `accounts cost of site unlock`. Never returns OTP digits in JSON.
- **Auth:** account-management / Accounts access / admin (`authenticate` + `requireAnyAccess(['admin','accounts'])`). Approve OTP cannot verify this purpose (purpose must match).
- **Unlock all vs single row:** **SPA only** after the same verify — no extra BE route, no per-row OTP id. FE always sends the sentinel for both toolbar Unlock all and row/Manage single unlock; which rows clear is frontend state.
- **Idle / Lock profit:** SPA-only (1 min idle or manual lock) — **no** backend lock route.
- **₹0 vs above ₹0 (Dec 11 2026):** **SPA only.** ₹0 Cost of site / Profit is shown with no OTP; amounts **> ₹0** stay locked until the same `accounts_profit_unlock` verify on `ACCOUNTS-SITE-PROFIT`. Accounts list/detail keep returning numeric Cost of site and Profit, including `0` (never omit, null, or mask `0`). No lock flag and no new route.
- **Dec 21 2026 §EC / §129:** the same OTP lock applies to a non-admin Accounts user with `showSiteProfit`. Auth stays admin or Accounts access.

---

## 111. Accounts PI Upload tab (**§DD**) — Dec 10 2026

**Status: implemented** — REQUIRED **§DD** (FE notes **§99**) · `BACKEND_ACCOUNTS_PI_UPLOAD_TAB.ts` · `controllers/accountsPiUploadQueueController.ts`

- **Uploads (reuse):** `POST /quotations/:id/pi-upload` (dealer QT) · `POST /admin/office-outside/:id/pi-upload` (§DB). No new upload route.
- **List echoes:** Accounts quotation lists already return customer + dealer (name/mobile), `installationReadyForInstaller` / `sentToInstaller`, and `piUploadUrls`. OO list/by-id echo `customerName`/`customerMobile`, `sentToOutsideAt`, `piUploadUrls`, plus **vendor mobile** (`vendorMobile` / `outsideVendorMobile` / `dealerMobile` aliases).
- **Lean queue (optional):** `GET /account-management/pi-upload-queue` and `GET /admin/pi-upload-queue` — A∪B only (`installationReadyForInstaller` / released ∪ `sentToOutsideAt` set). Query `search` (name/mobile/dealer/vendor). Shape: `{ id, source, customerName, customerMobile, dealerName, dealerMobile, sentToInstaller?, sentToOutside?, piUploadUrls, piUploadUrl }`.
- **Auth:** account-management / Accounts access / admin.

---

## 112. Admin Completion details — Row diagram + Visitor geotag openable (**§DE**) — Dec 10 2026

**Status: implemented** — REQUIRED **§DE** (FE notes **§100**) · `BACKEND_VISIT_COMPLETION_MEDIA_OPEN.ts` · `utils/visitApiFormat.ts` · `controllers/visitController.ts` · `controllers/mediaPresignController.ts`

- **Echo:** Visit GET / list / complete / upload return distinct `images[]`, `rowDiagramImage`, `meterImage`, `geotagImage` (+ snake_case / visitorGeotag aliases) as **https** openable URLs. Never fall back geotag/row/meter ← `images[0]`.
- **Presign TTL:** ≥ 1 hour (`VISIT_MEDIA_PRESIGN_TTL_SECONDS`, default 7d).
- **Upload / complete:** `POST /visits/:id/upload` field=`rowDiagramImage|geotagImage|meterImage|images` returns openable `{ url, visitId }`. Complete accepts `existingGeotagImage` / `existingRowDiagramImage` (+ snake_case aliases) and echoes openable URLs.
- **Optional:** `GET /api/media/presign-url?url=` (+ `/api/files/presigned-url`) for private keys (not quotation-scoped). Quotation `documents/view-url` / `presign-url` remain.
- **Schema:** ensure `visits.rowDiagramImage` / `meterImage` / `geotagImage` columns.

---

## 113. HR Assign Leads CSV upload + dealer pool resolve (**§DF**) — Dec 10 2026

**Status: implemented** — REQUIRED **§DF** (FE notes **§101**) · `BACKEND_HR_ASSIGN_LEADS_CSV.ts` · `utils/accessLists.ts` · `utils/assignableQuotation.ts` · `validations/callingLeadValidations.ts` · `controllers/callingLeadController.ts` · `routes/hrLeadRoutes.ts`

- **Parse:** `dealerIds[]`, repeated `dealerIds`, JSON string (including a JSON string already wrapped as one array item), comma lists, `dealer_ids`, `dealerId`. A JSON array string is ids, not one lookup token.
- **Resolve:** `dealer_<uuid>`, bare UUID, `users.id` (map inventory user → quotation profile by username), and username (case-insensitive). Persist the stored assignment id used by the calling queue.
- **Eligibility:** quotation-access dealers, visitors, and ops. `isActive` null/undefined counts as active; only explicit `false` is inactive.
- **CSV:** multipart `file` or `csvFile`. UTF-8 BOM, comma or tab, quoted commas. Headers match Contact No. / Mobile / phone / contact aliases with punctuation-insensitive keys. 10-digit normalize. Zero valid mobiles → `400 LEAD_002`.
- **Cap:** upload keeps `active_cap` (SPA sends `activeLimitPerDealer = 1`); remainder stay Unassigned.
- **Pool:** `PATCH /hr/leads/uploads/:uploadId/dealers` (and aliases, including admin) uses the same resolve and stores canonical ids.
- **Auth:** HR or admin (`requireAnyAccess(['hr', 'admin'])`).

---

## 114. Dealer Office “Other expense” (**§DG**) — Dec 11 2026

**Status: implemented** — REQUIRED **§DG** (FE notes **§102**) · `BACKEND_DEALER_OFFICE_OTHER_EXPENSES.ts` · `utils/dealerOfficeOtherExpenses.ts` · `controllers/dealerOfficeOtherExpenseController.ts` · `utils/siteAdditionExpenses.ts` · `controllers/siteAdditionExpenseController.ts` · `controllers/quotationController.ts` · `controllers/workflowController.ts` · `routes/dealerRoutes.ts` · `routes/quotationRoutes.ts`

- **Dealer Office check:** `GET /api/dealers/me/dealer-office` returns `200` `{ dealerOffice, officeInside, isDealerOffice, data: { dealerOffice, officeInside, isDealerOffice } }` — `true` only when `subvendors` has `kind = 'office_inside'` for that `dealer_id`, else `false`. Controls only the quotation Add expenses button (no dealer nav tab).
- **Proof upload:** `POST /api/quotations/:id/documents/upload` accepts `field=expenseProof` (called once per expense row, image or PDF) from any expense-submitting JWT (dealer, visitor, installer, metering, baldev, accounts, admin) and returns a browser-openable presigned/public URL (7d TTL).
- **Submit:** `POST /api/quotations/:id/dealer-office-other-expenses` (quotation's own dealer + `office_inside` only; non-office → `403 DEALER_OFFICE_ONLY`, other dealer → `403 OTHER_EXPENSE_FORBIDDEN`, empty positive lines → `400 OTHER_EXPENSE_EMPTY`). Every line with `amount > 0` requires its own `http(s)` `proofUrl` (`400 OTHER_EXPENSE_PROOF` if any line is missing one; top-level `proofUrl` is first line only). One row per quotation in `quotation_dealer_office_other_expenses` (`lines_json` holds `{ description, amount, proofUrl, proofName }` per line); if every line's description/amount/proofUrl is unchanged, the Accounts decision is kept, else reset to `pending`. Never writes cost of site, PI, others, or site-addition expenses.
- **Verify:** `POST /api/quotations/:id/dealer-office-other-expenses/verify` (Accounts or admin; `decision: "approved" | "rejected"`, optional `remarks`; missing row → `404 OTHER_EXPENSE_NOT_FOUND`).
- **List (optional):** `GET /api/quotations/dealer-office-other-expenses?verification=pending|approved|rejected` (Accounts or admin).
- **Quotation GET echo:** `dealerOfficeOtherExpenses` (`dealer_office_other_expenses`, echoing per-line `proofUrl`/`proof_url`/`proofName`/`proof_name` inside `lines[]` plus top-level first-line `proofUrl`) and `dealerOfficeOtherExpenseTotal` (`dealer_office_other_expense_total`, approved total only; pending/rejected/missing → `0`) on dealer & admin quotation list/detail.
- **Site-addition proof:** Visitor, Installation, Metering, and Final confirmation stages (including `extraExpensesJson`) store and echo per-line `proofUrl`/`proof_url`/`proofName`/`proof_name` on each line in `siteAdditionExpenses[stage].lines` (and top-level first-line `proofUrl` on the stage bundle); installation completion also accepts `expenseProof`/`expenseProofUrl` without saving as a completion photo.

---

## 115. Earthing wire brand + size on quotations (**§DH**) — Dec 11 2026

**Status: implemented** — REQUIRED **§DH** (FE notes **§103**) · `BACKEND_EARTHING_WIRE.md` · `controllers/quotationController.ts` · `utils/quotationApiJson.ts` · `utils/emails/buildProposalDocument.ts` · `utils/quotationProductPdfDisplay.ts`

- **Store exact string:** `products.earthingWireBrand` / `earthing_wire_brand` (default `'JMP'` if omitted) and `products.earthingWireSize` / `earthing_wire_size` (default `'As per Set'` if omitted) on quotation create and update. Free-text allowed (no catalog enum check).
- **No rewrite:** `JMP` stays `JMP` (removed the `JMP → Polycab` rewrite in `utils/emails/buildProposalDocument.ts`); chosen sizes like `4mm` stay as saved.
- **GET echo:** Both camelCase and snake_case keys echoed on `products` (`earthingWireBrand`, `earthing_wire_brand`, `earthingWireSize`, `earthing_wire_size`).

---

## 116. Bank fees must save on Submit (**§DI**) — Dec 12 2026

**Status: implemented** — REQUIRED **§DI** (FE notes **§104**) · `BACKEND_BANK_FEES.ts` · earlier §86 / §CE

Live bug: Accounts entered bank fees → Submit 200 → refresh showed ₹0. Database is source of truth (no localStorage).

- **Persist** `quotations.bank_fees` on `PUT|PATCH /quotations/:id/installments`, `PATCH /quotations/:id/payment-details`, `PATCH /quotations/:id/bank-fees`, and admin twins. OO: `PATCH /admin/office-outside/:id/payment-details`.
- **Admin fix:** fee-only / accounts payment bodies on `PATCH /admin/quotations/:id/payment-details` route to `updateQuotationPaymentDetails` (not bank-process).
- **Fee-only remaining:** use `SUM(phase.paidAmount)` so `paymentStatus: completed` after fees does not 400 `VAL_013`.
- **Cash** stores `0`. Explicit `bankFees: 0` clears; omit keeps stored.
- **Math:** `paid` = phase sum (fees never added); `remaining` = subtotal − discount − bankFees − paid. Do not 400 when paid + fees covers subtotal.
- **GET** list/detail/AM/OO echo `bankFees` / `bank_fees` (including `includeMedia=false`).

---

## 117. Custom calling lead source (**§DJ**) — Dec 12 2026

**Status: implemented** — REQUIRED **§DJ** (FE notes **§105**) · `BACKEND_DEALER_CUSTOM_CALLING_LEAD.ts` · earlier §94 / §CM

- **Column:** `calling_leads.lead_source` (VARCHAR) — distinct from batch `source_type`.
- **POST** `/api/dealers/me/calling-queue/custom-leads` (+ aliases) requires `leadSource` / `lead_source` ∈ `social_media` | `reference` | `deepcall` | `whatsapp_ads`. Missing/unknown → `400 VAL_LEAD_SOURCE`.
- **Keep** `source_type = custom` always (Social Media dropdown must not make the lead a sheet/social queue lead).
- **Echo** `leadSource` / `lead_source` on create response and GET `/dealers/me/calling-queue/current` + `/next`.

---

## 118. Customer Journey complete flow (**§DK**) — Dec 12 2026

**Status: implemented** — REQUIRED **§DK** (FE notes **§106**) · `BACKEND_CUSTOMER_JOURNEY.ts` · earlier §33 / §35 / §AE / §AG · Dec 12 approved+search → **§119** / **§DL**

Admin Customer Journey merges calling-actions + quotations; stages stay Pending unless API fields match.

- **GET** `/api/admin/calling-actions` and `/api/dealers/me/calling-actions`: `range=daily|weekly|monthly|last_month|all|custom`, `startDate`/`endDate`/`fromDate`/`toDate`, `page`/`limit`, `dealerId`. `daily` = Today; `all` returns `pagination.total`. Top-level + nested `actions` / `pagination`.
- **Action rows:** `id`, `leadId`, `mobile` (lead join), `name`, `dealerId`, `dealerName`, `action`, ISO `actionAt`, `statusText`, `statusCategory`, `callRemark`, `sourceType`.
- **Quotations:** persist/echo `callingLeadId`; echo `status`, installation/metering/final-confirmation statuses + timestamps (`baldevApprovedAt` / `completionAt`). Match Journey by `callingLeadId`↔`leadId` else last-10 mobile.

---

## 119. Customer Journey approved only + calling history (**§DL**) — Dec 12 2026

**Status: implemented** — REQUIRED **§DL** (FE notes **§107**) · `BACKEND_CUSTOMER_JOURNEY.ts` · earlier §118 / §DK

- **Quotations:** after approve, GET keeps `status: "approved"` (pending/rejected unchanged). FE lists approved only.
- **Search:** `GET …/calling-actions?search=<last10>&range=all&limit=200` returns that customer’s actions across months (last-10 digit match on `customerMobile` + lead mobile/alt/normalized). Never ignore `search`; never 400 for a normal mobile search.
- **Rows:** `mobile`, `leadId`, `name`, real `action`, ISO `actionAt`, `statusText`.
- **Link:** create from Calling Data stores `calling_lead_id`; GET echoes `callingLeadId` matching action `leadId`.
- **Approve does not** delete or hide `calling_action_history` for that lead.

---

## 120. Accounts Vendor expenses / Office expenses / Manage Others (**§DM**) — Dec 12 2026

**Status: implemented** — REQUIRED **§DM** (FE notes **§108**) · `BACKEND_DEALER_OFFICE_OTHER_EXPENSES.ts` · `BACKEND_SITE_ADDITION_EXPENSES.ts` · `BACKEND_SUBVENDORS.ts` · `models/SubvendorLedger.ts` · migration `20261212153000-add-account-expenses-to-ledgers.js`

- **Ledger:** `others` = Manage Vendor expense; new `account_expenses` / `accountExpenses` = Manage Others. PATCH/GET keep both; omitted keys unchanged. Aliases: `other_charges`, `account_expenses`.
- **Expenses → Vendor expenses:** `dealer-office-other-expenses` only (`office_inside`). Approve adds to **profit**; does not write `others`, `accountExpenses`, or site-addition.
- **Expenses → Office expenses:** site-addition stages `visitor` / `installation` / `metering` / `final_confirmation`. Approve adds to **cost of site** via `siteAdditionTotal`.
- **Cost of site:** vendor = PI + file + GST + others + approved site-addition + accountExpenses; table = PI + others + approved site-addition + accountExpenses.
- **Lists:** each tab’s rows stay on their own API/table (no cross-write).
- **Accept:** Vendor expense ₹500 + Others ₹200 survive refresh; Dealer Office row only on Vendor tab; approved visitor only on Office tab.

---

## 121. Users access stays after reload — Quotations / PI Upload (**§DN**) — Dec 14 2026

**Status: implemented** — REQUIRED **§DN** (FE notes **§109**) · `BACKEND_USER_ACCESS.ts` · `utils/userAccess.ts` · `utils/moduleFieldPermissions.ts` · validations dealer/AM/visitor

- **ACCESS_KEYS** Zod enum includes `admin_quotations`, `pi_upload`, and every Admin Users checkbox key.
- PUT merges `access` / `permissions` with `address.dashboardAccess`; stores the full array.
- GET list + login echo `access`, `permissions`, `address.dashboardAccess`, and `moduleFieldPermissions` (incl. Quotations / PI Upload rules).
- **Guards:** `admin_quotations` → Admin Quotations list; `pi_upload` → PI upload + `pi-upload-queue` (without requiring full Accounts).

---

## 122. PI Upload Uploaded tab + Send to uploaded (**§DO**) — Dec 14 2026

**Status: implemented** — REQUIRED **§DO** (FE notes **§110**) · `BACKEND_ACCOUNTS_PI_UPLOAD_TAB.ts` · migration `20261214150000-add-pi-marked-uploaded.js`

- **Echo:** approved QT lists (`includeMedia=true` / `status=approved`) + OO lists return openable `piUploadUrls` / `piUploadUrl`.
- **Column:** `pi_marked_uploaded` (boolean, default false) on `quotations` and `office_outside_records`.
- **PATCH:** `/quotations/:id` and `/admin/office-outside/:id` accept `{ piMarkedUploaded: true|false }` with no file; never clears PI URLs.
- **Uploaded** = urls present OR flag true. **Move back** sets flag false only.

---

## 123. IFSC saved as typed (**§DP**) — Dec 14 2026

**Status: implemented** — REQUIRED **§DP** (FE notes **§111**) · `BACKEND_ADMIN_QUOTATION_STATUS.ts` · migration `20261214160000-widen-quotation-ifsc-columns.js`

- Approve (`PATCH …/status`) and file login (`PATCH …/file-login`) for loan/mix: require bank name + **non-empty** IFSC.
- Do **not** reject codes that fail `^[A-Z]{4}0[A-Z0-9]{6}$` (e.g. `BARBOBEGASX`). Store as typed (trim / strip spaces only).
- Columns `bankIfsc` / `fileBankIfsc` widened to VARCHAR(32). List + detail echo the same code after refresh.

---

## 124. Customer Journey — calling data by phone **or** name (**§DQ**) — Dec 16 2026

**Status: implemented** — REQUIRED **§DQ** (FE notes **§112**) · `BACKEND_CUSTOMER_JOURNEY.ts`

Problem: OM PRAKASH SHARMA's call is stored under his name / another phone, not quotation phone `9829756256`, so Journey stayed Pending.

- `GET /api/admin/calling-actions` and `GET /api/hr/calling-actions` (also `/calling-queue/actions`, `/leads/actions`), with `range=all`, honour **`search`** and **`mobile`** (alias `phone`). They are OR-ed.
  - Phone (7+ digits): last-10 digits on history mobile, lead `mobile`, **`altMobile`**, `mobileNormalized`.
  - Name: whole text **or every word** in any order on `customerName` / lead `name` (`om pra` → `OM PRAKASH SHARMA`).
  - Optional exact filter: `leadId` (alias `callingLeadId`).
- Each row: `name`, `leadId`, `mobile`, **`altMobile`** (+`alt_mobile`), `action`, `actionAt`, `statusText`.
- Lead search returns the same person by phone **or** name (`mobile` | `search` | `q` | `name`, OR-ed; 400 only when all are empty):
  `GET /api/hr/leads/search`, `/api/hr/calling-leads/search`, `/api/admin/leads/search`, `/api/admin/calling-leads/search`.
  Admin routes allow `admin | calling_reports | hr` (GET only).
- Quotation stores and echoes `callingLeadId` (+`calling_lead_id`, `leadId`) regardless of phone match: create, list, dealer detail, and now **admin detail** (`GET /admin/quotations/:id`).

---

## 125. Dealer Calling Data DeepCall tab (**§DY**) — Dec 21 2026

**Status: implemented** — REQUIRED **§DY** (FE notes **§120**) · `utils/deepcall/callingQueueTab.ts` · `controllers/callingLeadController.ts`

- `GET /api/dealers/me/calling-queue/next` and `/current` return `deepcallLeads` / `deepcall_leads` and `deepcallCount` / `deepcall_count`.
- `deepcallLeads` is this dealer's open DeepCall customers with `leadSource: "deepcall"` and no follow-up.
- A DeepCall follow-up stays in `scheduledLeads` with `leadSource: "deepcall"`.
- Queue order: in-progress, Social Media, normal Calling Data, then DeepCall.

**Accept:** Harshita's queue returns her open DeepCall customers in `deepcallLeads`. A DeepCall follow-up stays on `scheduledLeads` with source DeepCall.

---

## 126. DeepCall call time, duration, and recording (**§DZ**) — Dec 21 2026

**Status: implemented** — REQUIRED **§DZ** · `utils/deepcall/callDetails.ts` · `controllers/callingLeadController.ts` · `controllers/deepcallController.ts`

- Dealer `deepcallLeads` and DeepCall `scheduledLeads` include `callAt`, `callTime`, `talkDuration`, `callDuration`, `recordings` (`{ url, nodeId }`), and `recordingUrl`.
- `callAt` is the DeepCall `callTime` (IST) when present, otherwise `receivedAt`.
- `callDuration` is talk seconds when talk time is greater than 0, otherwise last-first or call-flow duration.
- Recording `url` is the HTTPS DeepCall direct-stream URL from the push report. If the latest call has no recording, the latest earlier recording for that mobile is returned.
- `GET /api/deepcall/reports` also returns `callAt`, `callTime`, `callDuration`, and `recordings` as `{ url, nodeId }`.
- Dealers still cannot call `GET /api/deepcall/reports`. Their Calling Data queue is limited to their own assigned DeepCall mobiles.
- `GET /api/deepcall/account` returns `200` with `loggedIn: false` and `configured: false` when DeepCall login is not configured, so the admin DeepCall tab can still load stored reports.

**Accept:** A dealer DeepCall card shows call time, duration, and a playable recording when DeepCall stored one. Admin DeepCall reports show the same call time, duration, and recording.

---

## 127. Accounts Which to access and profit checkbox (**§EA**) — Dec 21 2026

**Frontend:** Users → Accounts scope and **Show profit and cost of site**.

**Backend (implemented):**

- `GET /api/account-management/quotations?status=approved` applies `accounts` scope. Everyone returns all approved dealers. Selected one returns only those `dealerId`s. Only there returns that office, or the viewer’s own rows when office is missing.
- Accounts Excel export uses the same filter.
- `moduleFieldPermissions.accounts.showSiteProfit` is saved and returned on login. User update validation keeps the flag.
- List rows include `dealerId` and `officeLocation`.

**Accept:** A Selected one user does not receive other dealers’ approved quotations. Everyone does. The profit checkbox persists. Lock behavior is **§129**.

---

## 128. Bank fees deduct from loan remaining, not cash (**§EB**) — Dec 21 2026

**Backend (implemented):**

- `loanRemaining` = max(0, loanAmount − bankFees − loan paid).
- `cashRemaining` = max(0, cashAmount − cash paid). Bank fees are not subtracted from cash.
- Admin quotation list and detail echo `loanRemaining` / `loan_remaining` and `cashRemaining` / `cash_remaining`.
- Total remaining stays `max(0, subtotal − discountAmount − bankFees − paid)`.

**Accept:** Cash+loan bank fees reduce the loan side only. Cash remaining is unchanged.

---

## 129. Accounts profit and cost locked like admin (**§EC**) — Dec 21 2026

**Status: implemented** — REQUIRED **§EC** · FE **§123** · `server.ts` · `utils/otp/approvalOtp.ts`

**Frontend:** A checked Accounts user sees Cost of site and Profit locked like admin. ₹0 stays visible. Non-zero amounts unlock with the existing profit OTP.

**Backend (implemented):**

- `POST /api/approval-otp/send` and `/verify` with `accounts_profit_unlock` allow admin or Accounts access. A non-admin Accounts login is allowed.
- Accounts responses keep numeric Cost of site and the amounts used for Profit, including `0`. The API does not mask locked amounts.
- Login and user GET echo `accounts.showSiteProfit`.
- No new route. ₹0 visible and idle re-lock stay in the browser.

**Accept:** A checked non-admin Accounts user can unlock with the same OTP as admin. ₹0 is returned as `0`.

---

## 130. DeepCall recording stream and missing recording lookup (**§ED**) — Dec 21 2026

**Status: implemented** — REQUIRED **§ED** · `utils/deepcall/recordingLookup.ts` · `controllers/deepcallController.ts`

- `GET /api/deepcall/recordings/stream?callId=&index=` returns the recording audio for the web app and the APK. Admin, HR, and calling reports can stream any stored recording. A dealer can stream a recording only for a mobile assigned to that dealer.
- The stream response uses `audio/mpeg`, `audio/wav`, or `audio/ogg` so the Android WebView can play it.
- When a connected call has no playable recording on the stored push report, and DeepCall login is configured, the API asks `POST /api/v2/CallReport/detail` with `clId` and `rType: "rcrd"`, then stores the returned DeepCall HTTPS recording URL.
- A later webhook with an empty recordings list keeps the previously stored recording.

**Accept:** A connected call with a DeepCall recording shows a player on admin DeepCall and dealer Calling Data, and the player loads through the app stream. Missing recordings stay marked when DeepCall login is not configured or DeepCall has no file for that call.

---

## 131. Calling Data load time (**§EE**) — Dec 22 2026

**Status: implemented** — REQUIRED **§EE** · FE **§121** · `controllers/callingLeadController.ts`

- `/calling-queue/next` and `/current` reuse one dealer snapshot for 1.5 seconds.
- Queue, counts, follow-ups, and recent actions load together.
- A dealer who already has an open Social Media lead skips the pool allocation transaction on that read.
- Submit, claim, assign, and custom-lead create clear that dealer's cached snapshot.
- Default queue recent actions: 200. Full history remains on calling-actions.

**Accept:** A repeat queue GET within 1.5 seconds returns the current lead from the shared snapshot.
