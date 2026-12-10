import express, { Router } from 'express';
import {
  createReceiveMetaWebhook,
  verifyMetaWebhook
} from '../controllers/metaWebhookController';
import type { PersistMetaWebhookEvents } from '../utils/metaWebhook/persistEvents';

export const createMetaWebhookRouter = (persist?: PersistMetaWebhookEvents): Router => {
  const router: Router = express.Router();
  router.get('/', verifyMetaWebhook);
  router.post('/', persist ? createReceiveMetaWebhook(persist) : createReceiveMetaWebhook());
  return router;
};

const router = createMetaWebhookRouter();

export default router;
