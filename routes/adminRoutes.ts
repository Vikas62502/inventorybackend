import { redisGetCache } from '../middleware/redisGetCache';
import express, { Router } from 'express';
import multer, { MulterError } from 'multer';
import {
  getAllQuotations,
  getAdminQuotationById,
  updateQuotationStatus,
  updateQuotationInstallationStatus,
  sendQuotationToMetering,
  meteringHandoff,
  revertQuotationInstallationToPending,
  retrieveQuotationFromMetering,
  retrieveQuotationFromInstallation,
  updateMeteringWccAfterDiscom,
  updateQuotationBankProcess,
  updateQuotationFileLogin,
  updateAdminQuotationOwnership,
  getAllDealers,
  updateDealer,
  activateDealer,
  getSystemStatistics,
  getAdminProductNeeded
} from '../controllers/adminController';
import { createDivision, getDivisions } from '../controllers/divisionController';
import {
  listSubvendors,
  createSubvendor,
  updateSubvendor,
  deleteSubvendor,
  listSubvendorLedger,
  upsertSubvendorLedger,
  listLeaserPayments,
  getVendorLeaser,
  replaceVendorLeaser,
  listSubvendorBills,
  getVendorBills,
  replaceVendorBills
} from '../controllers/subvendorController';
import {
  listOfficeOutside,
  getOfficeOutside,
  createOfficeOutside,
  updateOfficeOutside,
  deleteOfficeOutside,
  sendOfficeOutsideToAccounts,
  sendOfficeOutsideToOutside,
  retrieveOfficeOutsideFromAccounts,
  saveOfficeOutsideSlip,
  listOfficeOutsideLedger,
  getOfficeOutsideLedger,
  updateOfficeOutsideLedger,
  updateOfficeOutsidePaymentDetails,
  uploadOfficeOutsidePi
} from '../controllers/officeOutsideController';
import { getAccountsPiUploadQueue } from '../controllers/accountsPiUploadQueueController';
import {
  updateQuotationInstallationRelease,
  updateQuotationInstallationScheduledAt,
  updateQuotationPaymentDetails,
  saveFinalConfirmationDocuments,
  uploadQuotationDocument,
  getQuotationDocumentViewUrl
} from '../controllers/quotationController';
import {
  handleFinalConfirmationDocumentsMultipart,
  handleSingleQuotationDocumentUpload
} from './quotationRoutes';
import {
  createVisitor,
  getAllVisitors,
  getVisitorById,
  updateVisitor,
  updateVisitorPassword,
  deleteVisitor
} from '../controllers/adminVisitorController';
import { getAdminCallingActions, getAdminCallingActionsSummary, getHrLeadsSearchByMobile, getHrLeadUploadBatchRows, assignHrUploadUnassigned, updateHrUploadDealerPool } from '../controllers/callingLeadController';
import { assignUnassignedLeadsSchema, updateUploadDealerPoolSchema } from '../validations/callingLeadValidations';
import {
  listInstallationTeams,
  createInstallationTeam,
  patchInstallationTeam,
  patchInstallationTeamPassword,
  deleteInstallationTeam,
  patchQuotationInstallationTeam
} from '../controllers/installationTeamController';
import {
  authenticate,
  authorizeAdmin,
  authorizeAccountManagerOrAdminPayment,
  authorizeMeteringOrAdmin,
  authorizeBankingOrMeteringOrAdmin
} from '../middleware/authQuotation';
import { getDemapHistory, getDemapLeads, postDemapLeads } from '../controllers/demapLeadController';
import { requireAdminAccess, requireAnyAccess } from '../utils/userAccess';
import { dispatchDealerDueStatements, previewDealerDueStatements } from '../controllers/dealerDueStatementController';
import { validate } from '../middleware/validate';
import { handleInstallerMultipart, handleSingleInstallerUploadMultipart } from './installerRoutes';
import { installerUploadDocuments, meteringStatusUpdate, uploadInstallerDocument } from '../controllers/workflowController';
import { meteringStatusSchema } from '../validations/workflowValidations';
import { installerUploadMetaSchema } from '../validations/workflowValidations';
import {
  updateStatusSchema,
  updateInstallationStatusSchema,
  sendToMeteringSchema,
  retrieveFromMeteringSchema,
  retrieveFromInstallationSchema,
  meteringWccAfterDiscomSchema,
  bankProcessSchema,
  fileLoginSchema,
  createVisitorSchema,
  updateVisitorSchema,
  updateVisitorPasswordSchema,
  createInstallationTeamSchema,
  patchInstallationTeamSchema,
  patchQuotationInstallationTeamSchema,
  patchInstallationTeamPasswordSchema
} from '../validations/adminValidations';
import {
  updateInstallationReleaseSchema,
  updateInstallationScheduledAtSchema,
  updatePaymentDetailsSchema
} from '../validations/quotationValidations';
import { adminUpdateDealerSchema } from '../validations/dealerValidations';
import { getAdminVisits } from '../controllers/visitController';
import { hasBankProcessRouteFields } from '../utils/meteringWorkflowApi';

const router: Router = express.Router();

/** §30 — body is Cost-of-site only (no bank-process fields). */
function isSiteCostOnlyPaymentDetailsBody(body: Record<string, unknown> | null | undefined): boolean {
  if (!body || typeof body !== 'object') return false;
  const hasSite =
    body.siteCost !== undefined ||
    body.site_cost !== undefined ||
    body.costOfSite !== undefined ||
    body.cost_of_site !== undefined;
  if (!hasSite) return false;
  const hasBank = hasBankProcessRouteFields(body);
  return !hasBank;
}

/**
 * §DI / FE §104 — Account Management payment-details (bank fees, installments, remaining)
 * must not fall through to bank-process. Fee-only follow-up was returning 200 without
 * writing `quotations.bank_fees`.
 */
function isAccountsPaymentDetailsBody(body: Record<string, unknown> | null | undefined): boolean {
  if (!body || typeof body !== 'object') return false;
  if (
    body.bankFees !== undefined ||
    body.bank_fees !== undefined ||
    body.bankFee !== undefined ||
    body.bank_fee !== undefined
  ) {
    return true;
  }
  if (isSiteCostOnlyPaymentDetailsBody(body)) return true;
  const hasPaymentShape =
    Array.isArray(body.phases) ||
    Array.isArray(body.installments) ||
    Array.isArray(body.paymentPhases) ||
    body.replaceInstallments !== undefined ||
    body.replace !== undefined ||
    body.paymentStatus !== undefined ||
    body.payment_status !== undefined ||
    body.remaining !== undefined ||
    body.remainingAmount !== undefined ||
    body.remaining_amount !== undefined ||
    body.paymentType !== undefined ||
    body.payment_type !== undefined ||
    body.paymentMode !== undefined ||
    body.payment_mode !== undefined;
  if (!hasPaymentShape) return false;
  return !hasBankProcessRouteFields(body);
}

// All routes require authentication
router.use(authenticate);
router.use(redisGetCache);

/**
 * @swagger
 * /api/admin/quotations:
 *   get:
 *     summary: Get all quotations (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */
router.get('/quotations', getAllQuotations);
router.get('/quotations/:quotationId', getAdminQuotationById);

/** Quotations write grant can change status and file login without full Admin access. */
const authorizeAdminQuotationsWrite = requireAnyAccess(['admin', 'admin_quotations']);
router.patch(
  '/quotations/:quotationId/status',
  authorizeAdminQuotationsWrite,
  validate(updateStatusSchema),
  updateQuotationStatus
);
router.patch(
  '/quotations/:quotationId/file-login',
  authorizeAdminQuotationsWrite,
  validate(fileLoginSchema),
  updateQuotationFileLogin
);
router.patch(
  '/quotations/:quotationId/ownership',
  authorizeAdminQuotationsWrite,
  updateAdminQuotationOwnership
);
router.get('/divisions', requireAnyAccess(['admin', 'admin_quotations']), getDivisions);

/**
 * §17 Metering dual-track — WCC flag + bank process.
 * Accessible to admin / metering / installer (Installer → Metering tab).
 * Must stay before `authorizeAdmin` so installer JWTs are not AUTH_004'd.
 */
router.patch(
  '/quotations/:quotationId/metering-wcc-after-discom',
  authorizeMeteringOrAdmin,
  validate(meteringWccAfterDiscomSchema),
  updateMeteringWccAfterDiscom
);
router.patch(
  '/quotations/:quotationId/bank-process',
  authorizeBankingOrMeteringOrAdmin,
  validate(bankProcessSchema),
  updateQuotationBankProcess
);
/**
 * §17 Bank process OR §30/§DI Accounts payment-details (FE Cost-of-site + bank fees fallbacks).
 * Bank fees / installments / remaining / siteCost → payment-details (does not wipe phases
 * when replaceInstallments: false). Otherwise → bank process.
 */
router.patch('/quotations/:quotationId/payment-details', (req, res) => {
  if (isAccountsPaymentDetailsBody(req.body as Record<string, unknown>)) {
    return authorizeAccountManagerOrAdminPayment(req, res, () => {
      validate(updatePaymentDetailsSchema)(req, res, () => {
        void updateQuotationPaymentDetails(req, res);
      });
    });
  }
  return authorizeBankingOrMeteringOrAdmin(req, res, () => {
    validate(bankProcessSchema)(req, res, () => {
      void updateQuotationBankProcess(req, res);
    });
  });
});

/** §30 optional alias — Account Management Cost of site (hard refresh / multi-device). */
router.patch(
  '/quotations/:quotationId/site-cost',
  authorizeAccountManagerOrAdminPayment,
  validate(updatePaymentDetailsSchema),
  updateQuotationPaymentDetails
);

/** §DI / FE §104 — Bank fees alias (same handler; replaceInstallments: false). */
router.patch(
  '/quotations/:quotationId/bank-fees',
  authorizeAccountManagerOrAdminPayment,
  validate(updatePaymentDetailsSchema),
  updateQuotationPaymentDetails
);

/**
 * §AX — Visitor Reports + Calling Reports (GET-only for report grants).
 * Must stay before `router.use(authorizeAdmin)` so report JWTs are not AUTH_004'd.
 */
router.get(
  '/visits',
  requireAnyAccess(['admin', 'visitor_reports']),
  getAdminVisits
);
router.get(
  '/calling-actions/summary',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getAdminCallingActionsSummary
);
router.get(
  '/calling-actions',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getAdminCallingActions
);
router.get(
  '/calling-queue/actions',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getAdminCallingActions
);
router.get(
  '/leads/actions',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getAdminCallingActions
);
/** §DQ — Customer Journey / Calling Reports: find a calling lead by phone or name (GET only). */
router.get(
  '/leads/search',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getHrLeadsSearchByMobile
);
router.get(
  '/calling-leads/search',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getHrLeadsSearchByMobile
);
/** Employee filter for Calling Reports — read-only dealer directory. */
router.get(
  '/dealers',
  requireAnyAccess(['admin', 'calling_reports']),
  getAllDealers
);

/** §BX — Office Outside (admin or accounts JWT). Retrieve must not sit behind admin-only. */
const authorizeAdminOrAccounts = requireAnyAccess(['admin', 'accounts', 'pi_upload']);
router.get('/office-outside/ledger', authorizeAdminOrAccounts, listOfficeOutsideLedger);
router.get('/office-outside/ledger/:id', authorizeAdminOrAccounts, getOfficeOutsideLedger);
router.patch('/office-outside/ledger/:id', authorizeAdminOrAccounts, updateOfficeOutsideLedger);
router.post('/office-outside/:id/send-to-accounts', authorizeAdminOrAccounts, sendOfficeOutsideToAccounts);
router.post('/office-outside/:id/send-to-outside', authorizeAdminOrAccounts, sendOfficeOutsideToOutside);
router.post(
  '/office-outside/:id/retrieve-from-accounts',
  authorizeAdminOrAccounts,
  retrieveOfficeOutsideFromAccounts
);
router.patch('/office-outside/:id/payment-details', authorizeAdminOrAccounts, updateOfficeOutsidePaymentDetails);
router.patch('/office-outside/:id/slip', authorizeAdminOrAccounts, saveOfficeOutsideSlip);
router.get('/office-outside', authorizeAdminOrAccounts, listOfficeOutside);
/** §DD — lean PI Upload tab queue (alias of /account-management/pi-upload-queue). */
router.get('/pi-upload-queue', authorizeAdminOrAccounts, getAccountsPiUploadQueue);
router.post('/office-outside', authorizeAdminOrAccounts, createOfficeOutside);
router.get('/office-outside/:id', authorizeAdminOrAccounts, getOfficeOutside);
router.patch('/office-outside/:id', authorizeAdminOrAccounts, updateOfficeOutside);

/** §DB — Accounts PI upload on Office Outside quotation id (multipart, same as quotations PI). */
const OO_PI_MAX_BYTES = 25 * 1024 * 1024;
const OO_PI_MAX_COUNT = 20;
const officeOutsidePiMulter = multer({
  storage: multer.memoryStorage(),
  fileFilter: (_req, file, cb) => {
    try {
      const original = String(file.originalname || '');
      const lowerName = original.toLowerCase();
      const extOk = /\.(pdf|jpe?g|png|webp|gif|heic|heif)$/.test(lowerName);
      const mime = String(file.mimetype || '').toLowerCase();
      const isPdf = mime === 'application/pdf' || (extOk && lowerName.endsWith('.pdf'));
      const isImgExt = /\.(jpe?g|png|webp|gif|heic|heif)$/.test(lowerName);
      const allowedImageMimes = new Set([
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/gif',
        'image/heic',
        'image/heif'
      ]);
      const mimeOk =
        (isPdf && (mime === 'application/pdf' || mime === 'application/octet-stream' || mime === '')) ||
        (isImgExt &&
          (allowedImageMimes.has(mime) || mime === 'application/octet-stream' || mime === ''));
      if (extOk && mimeOk) {
        cb(null, true);
        return;
      }
      cb(new Error('Only PDF or images (.pdf, .jpg/.jpeg, .png, .webp, .gif, .heic/.heif) are allowed'));
    } catch {
      cb(new Error('Only PDF or images are allowed'));
    }
  },
  limits: { fileSize: OO_PI_MAX_BYTES, files: OO_PI_MAX_COUNT }
});

const handleOfficeOutsidePiMultipart = (
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void => {
  officeOutsidePiMulter.array('piUpload', OO_PI_MAX_COUNT)(req, res, (err?: unknown) => {
    if (!err) {
      next();
      return;
    }
    const e = err as MulterError;
    if ((e as any).code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        success: false,
        error: { code: 'VAL_001', message: 'One or more PI files exceed the maximum upload size' }
      });
      return;
    }
    if ((e as any).code === 'LIMIT_FILE_COUNT') {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Too many PI files in this request (max 20)' }
      });
      return;
    }
    res.status(400).json({
      success: false,
      error: { code: 'VAL_002', message: (err as any)?.message || 'Invalid piUpload files' }
    });
  });
};

router.post(
  '/office-outside/:id/pi-upload',
  authorizeAdminOrAccounts,
  handleOfficeOutsidePiMultipart,
  uploadOfficeOutsidePi
);
router.post(
  '/office-outside/:id/pi-documents',
  authorizeAdminOrAccounts,
  handleOfficeOutsidePiMultipart,
  uploadOfficeOutsidePi
);
router.patch(
  '/office-outside/:id/pi-upload',
  authorizeAdminOrAccounts,
  handleOfficeOutsidePiMultipart,
  uploadOfficeOutsidePi
);
router.patch(
  '/office-outside/:id/pi-documents',
  authorizeAdminOrAccounts,
  handleOfficeOutsidePiMultipart,
  uploadOfficeOutsidePi
);

router.delete('/office-outside/:id', authorizeAdminOrAccounts, deleteOfficeOutside);

// All routes below require admin authorization
router.use(authorizeAdmin);

/** §120 — Admin Demap: date-range list and demap with no OTP. */
router.get('/leads/demap/history', getDemapHistory);
router.get('/leads/demap', getDemapLeads);
router.post('/leads/demap', postDemapLeads);

/** §BD — Subvendors + office-inside ledger (see BACKEND_SUBVENDORS.ts). */
router.get('/subvendors/ledger', listSubvendorLedger);
router.patch('/subvendors/ledger/:quotationId', upsertSubvendorLedger);
router.get('/subvendors/leaser', listLeaserPayments);
router.get('/subvendors/:id/leaser', getVendorLeaser);
router.put('/subvendors/:id/leaser', replaceVendorLeaser);
router.get('/subvendors/bills', listSubvendorBills);
router.get('/subvendors/:id/bills', getVendorBills);
router.put('/subvendors/:id/bills', replaceVendorBills);
router.get('/subvendors', listSubvendors);
router.post('/subvendors', createSubvendor);
router.patch('/subvendors/:id', updateSubvendor);
router.delete('/subvendors/:id', deleteSubvendor);

/**
 * Admin Product Needed — installation-pending or file-login (not approved) aggregates.
 * GET /api/admin/product-needed?scope=installation_pending|file_login
 */
router.get('/product-needed', getAdminProductNeeded);

/**
 * @swagger
 * /api/admin/quotations/{quotationId}/status:
 *   patch:
 *     summary: Update quotation status (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */

/**
 * Installer completion multipart (same as POST /api/installer/quotations/:id/documents).
 * Admin UI tries these URLs before POST /api/quotations/:id/documents — that route uses KYC-only Multer
 * and rejects `installerCompletionImages` with "Unexpected or too many file fields".
 */
router.post(
  '/quotations/:quotationId/documents',
  handleInstallerMultipart,
  validate(installerUploadMetaSchema),
  installerUploadDocuments
);
router.post(
  '/quotations/:quotationId/installer-documents',
  handleInstallerMultipart,
  validate(installerUploadMetaSchema),
  installerUploadDocuments
);
router.post(
  '/installer/quotations/:quotationId/documents',
  handleInstallerMultipart,
  validate(installerUploadMetaSchema),
  installerUploadDocuments
);
router.post(
  '/quotations/:quotationId/installer-documents/upload',
  handleSingleInstallerUploadMultipart,
  uploadInstallerDocument
);
router.post(
  '/quotations/:quotationId/documents/upload',
  handleSingleInstallerUploadMultipart,
  uploadInstallerDocument
);
router.get(
  '/quotations/:quotationId/documents/view-url',
  getQuotationDocumentViewUrl
);
router.get(
  '/quotations/:quotationId/documents/presign-url',
  getQuotationDocumentViewUrl
);

/** §M — Final confirmation document uploads (admin / baldev; not KYC PATCH). */
router.post(
  '/quotations/:quotationId/final-confirmation-documents',
  handleFinalConfirmationDocumentsMultipart,
  saveFinalConfirmationDocuments
);
router.post(
  '/quotations/:quotationId/final-confirmation-documents/upload',
  handleSingleQuotationDocumentUpload,
  uploadQuotationDocument
);

router.patch('/quotations/:quotationId/installation-status', validate(updateInstallationStatusSchema), updateQuotationInstallationStatus);
router.post(
  '/quotations/:quotationId/revert-installation',
  revertQuotationInstallationToPending
);
router.post(
  '/quotations/:quotationId/installation-revert',
  revertQuotationInstallationToPending
);
router.patch(
  '/quotations/:quotationId/send-to-metering',
  validate(sendToMeteringSchema),
  sendQuotationToMetering
);
router.post(
  '/quotations/:quotationId/send-to-metering',
  validate(sendToMeteringSchema),
  sendQuotationToMetering
);
router.patch(
  '/quotations/:quotationId/metering-handoff',
  validate(sendToMeteringSchema),
  meteringHandoff
);
router.post(
  '/quotations/:quotationId/metering-handoff',
  validate(sendToMeteringSchema),
  meteringHandoff
);
router.patch(
  '/quotations/:quotationId/retrieve-from-metering',
  validate(retrieveFromMeteringSchema),
  retrieveQuotationFromMetering
);
router.post(
  '/quotations/:quotationId/retrieve-from-metering',
  validate(retrieveFromMeteringSchema),
  retrieveQuotationFromMetering
);
router.patch(
  '/quotations/:quotationId/retrieve-from-installation',
  validate(retrieveFromInstallationSchema),
  retrieveQuotationFromInstallation
);
router.post(
  '/quotations/:quotationId/retrieve-from-installation',
  validate(retrieveFromInstallationSchema),
  retrieveQuotationFromInstallation
);
router.patch(
  '/quotations/:quotationId/installation-release',
  validate(updateInstallationReleaseSchema),
  updateQuotationInstallationRelease
);
router.patch('/quotations/:quotationId/workflow-status', validate(updateInstallationStatusSchema), updateQuotationInstallationStatus);
router.patch(
  '/quotations/:quotationId/metering-status',
  validate(meteringStatusSchema),
  meteringStatusUpdate
);
router.patch('/quotations/:quotationId/installation-scheduled-at', validate(updateInstallationScheduledAtSchema), updateQuotationInstallationScheduledAt);
router.patch('/quotations/:quotationId/installation-schedule', validate(updateInstallationScheduledAtSchema), updateQuotationInstallationScheduledAt);
router.patch(
  '/quotations/:quotationId/installation-team',
  validate(patchQuotationInstallationTeamSchema),
  patchQuotationInstallationTeam
);
router.patch(
  '/quotations/:quotationId/installation_team',
  validate(patchQuotationInstallationTeamSchema),
  patchQuotationInstallationTeam
);
router.get('/installation-teams', listInstallationTeams);
router.post('/installation-teams', validate(createInstallationTeamSchema), createInstallationTeam);
router.patch('/installation-teams/:teamId', validate(patchInstallationTeamSchema), patchInstallationTeam);
router.patch(
  '/installation-teams/:teamId/password',
  validate(patchInstallationTeamPasswordSchema),
  patchInstallationTeamPassword
);
router.patch(
  '/installation-teams/:teamId/reset-password',
  validate(patchInstallationTeamPasswordSchema),
  patchInstallationTeamPassword
);
router.delete('/installation-teams/:teamId', deleteInstallationTeam);
// Compatibility aliases used by some frontend builds.
router.get('/installation/team-logins', listInstallationTeams);
router.get('/installation-team-logins', listInstallationTeams);
router.post('/installation/team-logins', validate(createInstallationTeamSchema), createInstallationTeam);
router.post('/installation-team-logins', validate(createInstallationTeamSchema), createInstallationTeam);
router.patch('/installation/team-logins/:teamId', validate(patchInstallationTeamSchema), patchInstallationTeam);
router.patch('/installation-team-logins/:teamId', validate(patchInstallationTeamSchema), patchInstallationTeam);
router.patch(
  '/installation/team-logins/:teamId/password',
  validate(patchInstallationTeamPasswordSchema),
  patchInstallationTeamPassword
);
router.patch(
  '/installation-team-logins/:teamId/password',
  validate(patchInstallationTeamPasswordSchema),
  patchInstallationTeamPassword
);
router.patch(
  '/installation/team-logins/:teamId/reset-password',
  validate(patchInstallationTeamPasswordSchema),
  patchInstallationTeamPassword
);
router.patch(
  '/installation-team-logins/:teamId/reset-password',
  validate(patchInstallationTeamPasswordSchema),
  patchInstallationTeamPassword
);
router.delete('/installation/team-logins/:teamId', deleteInstallationTeam);
router.delete('/installation-team-logins/:teamId', deleteInstallationTeam);
router.get('/leads/uploads/:batchId', getHrLeadUploadBatchRows);
router.patch(
  '/leads/uploads/:uploadId/dealers',
  validate(updateUploadDealerPoolSchema),
  updateHrUploadDealerPool
);
router.post(
  '/leads/uploads/:uploadId/assign-unassigned',
  validate(assignUnassignedLeadsSchema),
  assignHrUploadUnassigned
);

/**
 * @swagger
 * /api/admin/dealers:
 *   get:
 *     summary: Get all dealers (admin)
 *     description: Retrieve all dealers with complete registration information, statistics, and filtering options
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *         description: Items per page (max 100)
 *       - in: query
 *         name: isActive
 *         schema:
 *           type: boolean
 *         description: Filter by active status (true/false)
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Search by name, email, mobile, username
 *     responses:
 *       200:
 *         description: Dealers retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     dealers:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Dealer'
 *                     pagination:
 *                       $ref: '#/components/schemas/Pagination'
 */
// GET /dealers registered before authorizeAdmin (§AX — calling_reports read-only directory).

/**
 * @swagger
 * /api/admin/dealers/{dealerId}:
 *   put:
 *     summary: Update dealer (admin)
 *     description: Update dealer information including activation status
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: dealerId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               firstName:
 *                 type: string
 *               lastName:
 *                 type: string
 *               email:
 *                 type: string
 *               mobile:
 *                 type: string
 *               gender:
 *                 type: string
 *                 enum: [Male, Female, Other]
 *               dateOfBirth:
 *                 type: string
 *                 format: date
 *               fatherName:
 *                 type: string
 *               fatherContact:
 *                 type: string
 *               governmentIdType:
 *                 type: string
 *               governmentIdNumber:
 *                 type: string
 *               address:
 *                 type: object
 *               isActive:
 *                 type: boolean
 *               emailVerified:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Dealer updated successfully
 *       400:
 *         description: Validation error
 *       404:
 *         description: Dealer not found
 */
// §46 — Update User: role admin/super-admin OR access includes "admin" (not role===admin only).
// `router.use(authorizeAdmin)` already covers this; explicit requireAdminAccess matches HANDOFF.
router.put(
  '/dealers/:dealerId',
  requireAdminAccess(),
  validate(adminUpdateDealerSchema),
  updateDealer
);

/**
 * @swagger
 * /api/admin/dealers/{dealerId}/activate:
 *   patch:
 *     summary: Activate dealer (admin)
 *     description: Convenience endpoint to activate/approve a pending dealer
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: dealerId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Dealer activated successfully
 *       404:
 *         description: Dealer not found
 */
router.patch('/dealers/:dealerId/activate', activateDealer);

/**
 * @swagger
 * /api/admin/statistics:
 *   get:
 *     summary: Get system statistics (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */
router.get('/statistics', getSystemStatistics);
// calling-actions* registered before authorizeAdmin (§AX)

/**
 * @swagger
 * /api/admin/visitors:
 *   post:
 *     summary: Create visitor (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */
router.post('/visitors', validate(createVisitorSchema), createVisitor);

/**
 * @swagger
 * /api/admin/visitors:
 *   get:
 *     summary: Get all visitors (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */
router.get('/visitors', getAllVisitors);

/**
 * @swagger
 * /api/admin/visitors/{visitorId}:
 *   get:
 *     summary: Get visitor by ID (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */
router.get('/visitors/:visitorId', getVisitorById);

/**
 * @swagger
 * /api/admin/visitors/{visitorId}:
 *   put:
 *     summary: Update visitor (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */
router.put(
  '/visitors/:visitorId',
  requireAdminAccess(),
  validate(updateVisitorSchema),
  updateVisitor
);

/**
 * @swagger
 * /api/admin/visitors/{visitorId}/password:
 *   put:
 *     summary: Update visitor password (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */
router.put('/visitors/:visitorId/password', validate(updateVisitorPasswordSchema), updateVisitorPassword);

/**
 * @swagger
 * /api/admin/visitors/{visitorId}:
 *   delete:
 *     summary: Deactivate visitor (admin)
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 */
router.delete('/visitors/:visitorId', deleteVisitor);

/**
 * @swagger
 * /api/admin/dealer-due-statements/preview:
 *   post:
 *     summary: List dealers with installation-done remaining above zero
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dealer list with remaining amount. Does not send WhatsApp.
 */
router.post('/dealer-due-statements/preview', previewDealerDueStatements);

/**
 * @swagger
 * /api/admin/dealer-due-statements/dispatch:
 *   post:
 *     summary: Create daily dealer due statements and optionally send WhatsApp
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sendWhatsApp:
 *                 type: boolean
 *                 description: Set true to send the Meta template dealer_due_statement_with_link
 *               dealerId:
 *                 type: string
 *                 description: Send or prepare one dealer. Omit to include every dealer.
 *               date:
 *                 type: string
 *                 example: "2026-12-26"
 *     responses:
 *       200:
 *         description: Statement results. whatsapp is sent, skipped, failed, or not_requested.
 */
router.post('/dealer-due-statements/dispatch', dispatchDealerDueStatements);

router.post('/divisions', createDivision);

export default router;


