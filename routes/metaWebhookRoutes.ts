import express, { Router } from 'express';
import {
  createReceiveMetaWebhook,
  verifyMetaWebhook,
  type OnMetaWebhookEventsPersisted
} from '../controllers/metaWebhookController';
import type { PersistMetaWebhookEvents } from '../utils/metaWebhook/persistEvents';

export const createMetaWebhookRouter = (
  persist?: PersistMetaWebhookEvents,
  onPersisted?: OnMetaWebhookEventsPersisted
): Router => {
  const router: Router = express.Router();
  router.get('/', verifyMetaWebhook);
  router.post('/', createReceiveMetaWebhook(persist, onPersisted));
  return router;
};

const router = createMetaWebhookRouter();

export default router;
