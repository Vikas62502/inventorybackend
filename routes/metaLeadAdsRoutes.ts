import express, { Router } from 'express';
import { authenticate } from '../middleware/authQuotation';
import { requireAnyAccess } from '../utils/userAccess';
import {
  createMetaLeadAdsController,
  metaLeadAdsController,
  type MetaLeadAdsControllerDeps
} from '../controllers/metaLeadAdsController';

const authorizeHrOrAdmin = requireAnyAccess(['hr', 'admin']);

export const createMetaLeadAdsRouter = (deps?: MetaLeadAdsControllerDeps): Router => {
  const router: Router = express.Router();
  const controller = deps ? createMetaLeadAdsController(deps) : metaLeadAdsController;

  router.use(authenticate);
  router.use(authorizeHrOrAdmin);

  router.get('/lead-forms', controller.listLeadForms);
  router.get('/lead-forms/:formId/leads', controller.listFormLeads);
  router.post('/sync-leads', controller.syncMetaLeads);
  router.get('/page-auth', controller.pageAuth);

  return router;
};

const router = createMetaLeadAdsRouter();

export default router;
