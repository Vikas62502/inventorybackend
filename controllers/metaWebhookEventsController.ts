import type { Request, Response } from 'express';
import { logError, logInfo } from '../utils/loggerHelper';
import {
  getMetaWebhookEventStatusReport,
  requeueMetaWebhookEvents,
  type MetaWebhookEventStatusReport,
  type MetaWebhookRequeueActor,
  type MetaWebhookRequeueResult
} from '../utils/metaLeadAds/webhookEventAdmin';
import {
  getMetaLeadWebhookWorkerStatus,
  notifyMetaLeadWebhookEvents
} from '../utils/metaLeadAds/webhookLeadWorker';
import { parseMetaWebhookRequeueBody } from '../validations/metaLeadAdsValidations';

export type MetaWebhookEventsControllerDeps = {
  getStatusReport?: () => Promise<MetaWebhookEventStatusReport>;
  getWorkerStatus?: typeof getMetaLeadWebhookWorkerStatus;
  requeue?: (eventIds: string[], actor: MetaWebhookRequeueActor) => Promise<MetaWebhookRequeueResult>;
  onRequeued?: () => void;
};

const sendError = (res: Response, status: number, code: string, message: string, data?: object): void => {
  res.status(status).json({
    success: false,
    error: { code, message },
    ...(data ? { data } : {})
  });
};

const actorFrom = (req: Request): MetaWebhookRequeueActor => {
  const source = (req.user ?? req.dealer ?? req.visitor) as { id?: unknown; role?: unknown } | undefined;
  return {
    id: source?.id == null ? null : String(source.id),
    role: source?.role == null ? null : String(source.role)
  };
};

export const createMetaWebhookEventsController = (deps: MetaWebhookEventsControllerDeps = {}) => {
  const getStatusReport = deps.getStatusReport || getMetaWebhookEventStatusReport;
  const getWorkerStatus = deps.getWorkerStatus || getMetaLeadWebhookWorkerStatus;
  const requeue = deps.requeue || requeueMetaWebhookEvents;
  const onRequeued = deps.onRequeued || notifyMetaLeadWebhookEvents;

  const status = async (_req: Request, res: Response): Promise<void> => {
    try {
      const report = await getStatusReport();
      const worker = getWorkerStatus();
      res.status(200).json({
        success: true,
        data: {
          ...report,
          worker: {
            enabled: worker.enabled,
            started: worker.started,
            running: worker.running,
            stopping: worker.stopping,
            intervalMs: worker.intervalMs,
            lastRunAt: worker.lastRunAt,
            lastSummary: worker.lastSummary,
            totals: worker.totals
          },
          authPause: worker.authPause
        }
      });
    } catch {
      logError('Meta webhook event status failed', new Error('webhook_status_failed'));
      sendError(res, 500, 'SYS_001', 'Internal server error');
    }
  };

  const requeueEvents = async (req: Request, res: Response): Promise<void> => {
    const parsed = parseMetaWebhookRequeueBody(req.body);
    if ('error' in parsed) {
      sendError(res, 400, 'VAL_001', parsed.error);
      return;
    }

    const actor = actorFrom(req);
    let result: MetaWebhookRequeueResult;
    try {
      result = await requeue(parsed.eventIds, actor);
    } catch {
      logError('Meta webhook event requeue failed', new Error('webhook_requeue_failed'), {
        actorId: actor.id,
        requested: parsed.eventIds.length
      });
      sendError(res, 500, 'SYS_001', 'Internal server error');
      return;
    }

    if (!result.ok) {
      sendError(res, 404, 'META_008', 'One or more webhook events were not found; nothing was requeued', {
        notFound: result.notFound
      });
      return;
    }

    logInfo('Meta webhook events requeued', {
      actorId: actor.id,
      actorRole: actor.role,
      requeued: result.requeued,
      skipped: result.skipped.map((item) => item.id)
    });

    if (result.requeued.length) {
      try {
        onRequeued();
      } catch {
        // The worker also polls; a failed wake-up only delays processing.
      }
    }

    res.status(200).json({
      success: true,
      data: { requeued: result.requeued, skipped: result.skipped }
    });
  };

  return { status, requeueEvents };
};

export const metaWebhookEventsController = createMetaWebhookEventsController();
