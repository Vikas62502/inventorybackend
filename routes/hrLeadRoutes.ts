import { redisGetCache } from '../middleware/redisGetCache';
import express, { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/authQuotation';
import { Request, Response, NextFunction } from 'express';
import {
  uploadCallingLeadsCsv,
  getHrDealersForAssignment,
  getHrDealerAssignmentStats,
  getHrCallingActions,
  getHrCallingActionsSummary,
  getHrLeadUploadBatches,
  getHrLeadUploadBatchRows,
  getHrLeadsSearchByMobile,
  assignHrUploadUnassigned,
  updateHrUploadDealerPool
} from '../controllers/callingLeadController';
import {
  listHrSheetSources,
  discoverHrSheetTabs,
  patchHrSheetSource,
  postHrSheetSourceSync,
  postHrSheetSourcesSyncAll,
  postHrSheetSourcesWriteBackAll,
  postHrSheetSourceAssignCreated,
  getHrSheetSourceLeads
} from '../controllers/hrSheetSourceController';
import { validate } from '../middleware/validate';
import {
  uploadCallingLeadsSchema,
  assignUnassignedLeadsSchema,
  updateUploadDealerPoolSchema
} from '../validations/callingLeadValidations';
import {
  discoverHrSheetTabsSchema,
  patchHrSheetSourceSchema,
  hrSheetSourceLeadsQuerySchema
} from '../validations/hrSheetSourceValidations';
import { getDemapHistory, getDemapLeads, postDemapLeads } from '../controllers/demapLeadController';
import { requireAnyAccess } from '../utils/userAccess';

const router: Router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

/** Admin + HR (super-admin via hasAdminPanelAccess inside requireAnyAccess). */
const authorizeHrOrAdmin = requireAnyAccess(['hr', 'admin']);

/** HR/admin JWT or `x-cron-secret` matching `CRON_SECRET` (sheet auto-sync). */
const authenticateHrOrCron = (req: Request, res: Response, next: NextFunction): void => {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const headerSecret = String(req.headers['x-cron-secret'] || '').trim();
  if (cronSecret && headerSecret && headerSecret === cronSecret) {
    (req as Request & { isCronSheetSync?: boolean }).isCronSheetSync = true;
    next();
    return;
  }
  authenticate(req, res, () => authorizeHrOrAdmin(req, res, next));
};

/**
 * P0 auto-sync — must be registered BEFORE authenticate + `/:id` routes
 * so cron can call with x-cron-secret only (no JWT).
 */
router.post('/sheet-sources/sync-all', authenticateHrOrCron, postHrSheetSourcesSyncAll);
router.post('/sheet-sources/write-back-all', authenticateHrOrCron, postHrSheetSourcesWriteBackAll);

router.use(authenticate);
router.use(redisGetCache);

/** §AX — Calling Reports may use HR calling-actions alias (GET only). */
router.get(
  '/calling-actions/summary',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getHrCallingActionsSummary
);
router.get(
  '/calling-actions',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getHrCallingActions
);
router.get(
  '/calling-queue/actions',
  requireAnyAccess(['admin', 'calling_reports', 'hr']),
  getHrCallingActions
);

router.use(authorizeHrOrAdmin);

/** §120 — HR alias of Admin Demap. */
router.get('/leads/demap/history', getDemapHistory);
router.get('/leads/demap', getDemapLeads);
router.post('/leads/demap', postDemapLeads);

router.get('/dealers', getHrDealersForAssignment);
/** Same list handler — SPA may POST search/filters in body. */
router.post('/dealers', getHrDealersForAssignment);
router.get('/assignable-dealers', getHrDealersForAssignment);
router.get('/dealer-pool', getHrDealersForAssignment);
router.get('/assignment/dealers', getHrDealersForAssignment);
router.get('/dealers/assignment-stats', getHrDealerAssignmentStats);
// calling-actions* registered above (§AX)
/** Global calling-lead mobile search (SPA HR Uploaded Data search). */
router.get('/leads/search', getHrLeadsSearchByMobile);
/** §DQ — same handler: phone or name. */
router.get('/calling-leads/search', getHrLeadsSearchByMobile);
router.get('/leads/uploads', getHrLeadUploadBatches);
router.get('/leads/uploads/:batchId', getHrLeadUploadBatchRows);
/** §15-D — Manage dealers: replace (or add) upload dealer pool */
router.patch(
  '/leads/uploads/:uploadId/dealers',
  validate(updateUploadDealerPoolSchema),
  updateHrUploadDealerPool
);
router.patch(
  '/leads/uploads/:uploadId',
  validate(updateUploadDealerPoolSchema),
  updateHrUploadDealerPool
);
router.put(
  '/uploads/:uploadId/dealers',
  validate(updateUploadDealerPoolSchema),
  updateHrUploadDealerPool
);
router.patch(
  '/calling-uploads/:uploadId/dealers',
  validate(updateUploadDealerPoolSchema),
  updateHrUploadDealerPool
);
router.post(
  '/leads/uploads/:uploadId/add-dealers',
  validate(updateUploadDealerPoolSchema),
  updateHrUploadDealerPool
);
router.post(
  '/calling-uploads/:uploadId/add-dealers',
  validate(updateUploadDealerPoolSchema),
  updateHrUploadDealerPool
);
// §15-C — drain Unassigned → 0 for an existing batch (round-robin onto dealer pool)
router.post(
  '/leads/uploads/:uploadId/assign-unassigned',
  validate(assignUnassignedLeadsSchema),
  assignHrUploadUnassigned
);
// Alias routes used by different frontend builds
router.get('/calling-uploads/:batchId', getHrLeadUploadBatchRows);
router.get('/uploads/:batchId', getHrLeadUploadBatchRows);
router.post(
  '/uploads/:uploadId/assign-unassigned',
  validate(assignUnassignedLeadsSchema),
  assignHrUploadUnassigned
);
router.post(
  '/calling-uploads/:uploadId/assign-unassigned',
  validate(assignUnassignedLeadsSchema),
  assignHrUploadUnassigned
);
router.post('/leads/upload-csv', upload.fields([{ name: 'file', maxCount: 1 }, { name: 'csvFile', maxCount: 1 }]), validate(uploadCallingLeadsSchema), uploadCallingLeadsCsv);

/** Google Sheets → Social Media leads (§42 / BACKEND_GOOGLE_SHEETS_SOCIAL_LEADS.ts) */
router.get('/sheet-sources', listHrSheetSources);
router.post('/sheet-sources/discover', validate(discoverHrSheetTabsSchema), discoverHrSheetTabs);
// sync-all is registered above authenticate (cron + HR)
router.patch('/sheet-sources/:id', validate(patchHrSheetSourceSchema), patchHrSheetSource);
router.post('/sheet-sources/:id/sync', postHrSheetSourceSync);
router.post('/sheet-sources/:id/assign-created', postHrSheetSourceAssignCreated);
router.get('/sheet-sources/:id/leads', validate(hrSheetSourceLeadsQuerySchema), getHrSheetSourceLeads);

export default router;
