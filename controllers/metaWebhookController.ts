import { Request, Response } from 'express';
import { getMetaWebhookConfig } from '../config/metaWebhook';
import { logError, logInfo, logWarn } from '../utils/loggerHelper';
import { inspectMetaHubSignature, verifyMetaWebhookToken } from '../utils/metaWebhook/cryptoSafe';
import { extractMetaWebhookEvents } from '../utils/metaWebhook/parsePayload';
import {
  persistMetaWebhookEvents,
  type PersistMetaWebhookEvents
} from '../utils/metaWebhook/persistEvents';
import { notifyMetaLeadWebhookEvents } from '../utils/metaLeadAds/webhookLeadWorker';

export type OnMetaWebhookEventsPersisted = () => void;

const queryString = (value: unknown): string | null => {
  if (typeof value === 'string') return value;
  return null;
};

const readRawBody = (req: Request): Buffer | null => {
  if (Buffer.isBuffer(req.body)) return req.body;
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  if (Buffer.isBuffer(raw)) return raw;
  return null;
};

/**
 * GET /api/webhooks/meta — Meta webhook verification handshake.
 */
export const verifyMetaWebhook = (req: Request, res: Response): void => {
  const mode = queryString(req.query['hub.mode']);
  const token = queryString(req.query['hub.verify_token']);
  const challenge = queryString(req.query['hub.challenge']);
  const { verifyToken } = getMetaWebhookConfig();

  if (mode !== 'subscribe' || !token || challenge == null || !verifyMetaWebhookToken(token, verifyToken)) {
    res.status(403).type('text/plain').send('Forbidden');
    return;
  }

  res.status(200).type('text/plain').send(challenge);
};

/**
 * POST /api/webhooks/meta — persist leadgen notifications, acknowledge, then
 * wake the lead processor. Graph API fetching never happens inside the request.
 */
export const createReceiveMetaWebhook = (
  persist: PersistMetaWebhookEvents = persistMetaWebhookEvents,
  onPersisted: OnMetaWebhookEventsPersisted = notifyMetaLeadWebhookEvents
) => {
  return async (req: Request, res: Response): Promise<void> => {
    const { appSecret } = getMetaWebhookConfig();
    const rawBody = readRawBody(req);
    const signatureHeader = req.get('x-hub-signature-256');
    const signatureDiagnostics = {
      hasSignatureHeader: Boolean(signatureHeader),
      appSecretConfigured: Boolean(appSecret),
      rawBodyBytes: rawBody ? rawBody.length : 0,
      rawBodyIsBuffer: Buffer.isBuffer(req.body)
    };

    if (!appSecret) {
      logWarn('Meta webhook rejected — META_APP_SECRET is not configured', {
        ...signatureDiagnostics,
        signatureValid: false
      });
      res.status(503).json({
        success: false,
        error: { code: 'CFG_001', message: 'Webhook is not configured' }
      });
      return;
    }

    if (!rawBody || rawBody.length === 0) {
      logWarn('Meta webhook rejected — missing raw body', {
        ...signatureDiagnostics,
        signatureValid: false
      });
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Missing request body' }
      });
      return;
    }

    if (!signatureHeader) {
      logWarn('Meta webhook rejected — missing signature', {
        ...signatureDiagnostics,
        signatureValid: false
      });
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'Missing signature' }
      });
      return;
    }

    const inspection = inspectMetaHubSignature(rawBody, signatureHeader, appSecret);
    if (!inspection.valid) {
      logWarn('Meta webhook rejected — invalid signature', {
        ...signatureDiagnostics,
        receivedSignatureHexLength: inspection.receivedHexLength,
        localSignatureHexLength: inspection.localHexLength,
        signatureValid: false,
        failureReason: inspection.reason
      });
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'Invalid signature' }
      });
      return;
    }

    logInfo('Meta webhook signature accepted', {
      ...signatureDiagnostics,
      receivedSignatureHexLength: inspection.receivedHexLength,
      localSignatureHexLength: inspection.localHexLength,
      signatureValid: true,
      failureReason: null
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      logWarn('Meta webhook received invalid JSON');
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Invalid JSON payload' }
      });
      return;
    }

    const events = extractMetaWebhookEvents(parsed);

    let inserted = 0;
    try {
      const result = await persist(events);
      inserted = result.inserted;
      logInfo('Meta webhook events persisted', {
        eventCount: events.length,
        inserted: result.inserted,
        duplicates: result.duplicates,
        leadgenCount: events.filter((event) => Boolean(event.leadgenId)).length
      });
      res.status(200).json({ success: true });
    } catch (error) {
      logError('Meta webhook persistence failed', error, {
        eventCount: events.length
      });
      res.status(500).json({
        success: false,
        error: { code: 'SRV_001', message: 'Failed to persist webhook event' }
      });
      return;
    }

    if (inserted > 0 && events.some((event) => event.processingStatus === 'pending')) {
      try {
        onPersisted();
      } catch {
        logWarn('Meta webhook processor notification failed');
      }
    }
  };
};

export const receiveMetaWebhook = createReceiveMetaWebhook();
