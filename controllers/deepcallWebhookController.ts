import { Request, Response } from 'express';
import { logError, logInfo, logWarn } from '../utils/loggerHelper';
import { persistDeepcallCallReport } from '../utils/deepcall/persistReport';

/** Deepcall panel verification string — must be exact plain text. */
export const DEEPCALL_WEBHOOK_OK = 'GODBLESSYOU';

const sendOk = (res: Response): void => {
  res.status(200).type('text/plain').send(DEEPCALL_WEBHOOK_OK);
};

/**
 * GET /api/webhooks/deepcall — panel URL verification.
 * Deepcall activates the webhook only when the body is exactly GODBLESSYOU.
 */
export const verifyDeepcallWebhook = (_req: Request, res: Response): void => {
  sendOk(res);
};

/**
 * POST /api/webhooks/deepcall — receive push call reports (JSON).
 * Always acknowledge with GODBLESSYOU so the panel stays active; persist when callId present.
 */
export const receiveDeepcallWebhook = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body;
    const empty =
      body == null ||
      (typeof body === 'object' && !Array.isArray(body) && Object.keys(body as object).length === 0);

    if (empty) {
      sendOk(res);
      return;
    }

    const result = await persistDeepcallCallReport(body);
    if (!result.ok) {
      logWarn('Deepcall webhook report not persisted', { reason: result.reason });
      // Still GODBLESSYOU so Deepcall does not deactivate the URL on probe POSTs.
      sendOk(res);
      return;
    }

    logInfo('Deepcall call report received', {
      callId: result.callId,
      created: result.created,
      callStatus: (body as Record<string, unknown>)?.callStatus,
      cType: (body as Record<string, unknown>)?.cType,
      cNumber: (body as Record<string, unknown>)?.cNumber
    });
    sendOk(res);
  } catch (error) {
    logError('Deepcall webhook failed', error instanceof Error ? error : new Error(String(error)));
    // 500 so Deepcall can retry; body is not GODBLESSYOU on hard failure.
    res.status(500).json({
      success: false,
      error: { code: 'SRV_001', message: 'Failed to persist Deepcall report' }
    });
  }
};
