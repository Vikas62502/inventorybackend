import { redisGetCache } from '../middleware/redisGetCache';
import express, { Router } from 'express';
import { authenticate } from '../middleware/authQuotation';
import { requireAnyAccess } from '../utils/userAccess';
import {
  createMetaLeadAdsController,
  metaLeadAdsController,
  type MetaLeadAdsControllerDeps
} from '../controllers/metaLeadAdsController';
import {
  createMetaWebhookEventsController,
  metaWebhookEventsController,
  type MetaWebhookEventsControllerDeps
} from '../controllers/metaWebhookEventsController';

const authorizeHrOrAdmin = requireAnyAccess(['hr', 'admin']);

export const createMetaLeadAdsRouter = (
  deps?: MetaLeadAdsControllerDeps,
  webhookEventDeps?: MetaWebhookEventsControllerDeps
): Router => {
  const router: Router = express.Router();
  const controller = deps ? createMetaLeadAdsController(deps) : metaLeadAdsController;
  const webhookEvents = webhookEventDeps
    ? createMetaWebhookEventsController(webhookEventDeps)
    : metaWebhookEventsController;

  router.use(authenticate);
  router.use(authorizeHrOrAdmin);
router.use(redisGetCache);

  router.get('/lead-forms', controller.listLeadForms);
  router.get('/lead-forms/:formId/leads', controller.listFormLeads);
  router.get('/lead-forms/:formId/assignment', controller.getFormAssignment);
  router.put('/lead-forms/:formId/assignment', controller.putFormAssignment);
  router.post('/lead-forms/:formId/assign', controller.postFormAssign);
  router.post('/sync-leads', controller.syncMetaLeads);
  router.get('/page-auth', controller.pageAuth);
  router.get('/webhook-events/status', webhookEvents.status);
  router.post('/webhook-events/requeue', webhookEvents.requeueEvents);

  return router;
};

const router = createMetaLeadAdsRouter();

export default router;
