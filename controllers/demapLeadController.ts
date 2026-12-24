import { Request, Response } from 'express';
import { logError } from '../utils/loggerHelper';
import {
  DemapNotEligibleError,
  demapLeads,
  listDemapHistory,
  listDemapLeadsCached,
  listOpenDemappedMobiles,
  parseDemapDateRange,
  readDemapRequest
} from '../utils/demapLeads';

type DemapActor = { id?: string; name?: string; username?: string; email?: string; firstName?: string; lastName?: string };

const actorOf = (req: Request): DemapActor =>
  ((req as Request & { user?: DemapActor; dealer?: DemapActor }).user ||
    (req as Request & { dealer?: DemapActor }).dealer ||
    {}) as DemapActor;

const actorId = (req: Request): string => String(actorOf(req).id || 'unknown').slice(0, 50);

const actorName = (req: Request): string => {
  const actor = actorOf(req);
  const full = [actor.firstName, actor.lastName].filter(Boolean).join(' ').trim();
  return String(actor.name || full || actor.username || actor.email || actor.id || 'unknown').slice(0, 120);
};

export const getDemapLeads = async (req: Request, res: Response): Promise<void> => {
  try {
    const range = parseDemapDateRange(req.query as Record<string, unknown>);
    if (!range) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'fromDate and toDate must be YYYY-MM-DD, and fromDate cannot be after toDate' }
      });
      return;
    }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
    const [mobiles, allRows] = await Promise.all([listOpenDemappedMobiles(), listDemapLeadsCached(range)]);
    const start = (page - 1) * limit;
    const rows = allRows.slice(start, start + limit);
    res.json({
      success: true,
      fromDate: range.fromDate,
      toDate: range.toDate,
      count: allRows.length,
      page,
      limit,
      mobiles,
      rows,
      data: { mobiles, rows, count: allRows.length, page, limit }
    });
  } catch (error) {
    logError('List demap leads error', error, { userId: actorId(req) });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: error instanceof Error ? error.message : 'Failed to list demap leads' }
    });
  }
};

export const postDemapLeads = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const request = readDemapRequest(body, actorId(req), actorName(req));
    if (!request.range && !request.leadIds.length && !request.mobiles.length) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Send a date range, leadIds, or mobiles' }
      });
      return;
    }
    if ((body.date || body.fromDate || body.toDate) && !request.range) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'date, fromDate, and toDate must be YYYY-MM-DD' }
      });
      return;
    }

    const result = await demapLeads(request);
    res.json({
      success: true,
      demapped: result.demapped,
      leadIds: result.leadIds,
      otpRequired: false,
      data: { demapped: result.demapped, leadIds: result.leadIds }
    });
  } catch (error) {
    if (error instanceof DemapNotEligibleError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'DEMAP_NOT_ELIGIBLE',
          message: error.message,
          mobiles: error.mobiles
        }
      });
      return;
    }
    logError('Demap leads error', error, { userId: actorId(req) });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: error instanceof Error ? error.message : 'Failed to demap leads' }
    });
  }
};

export const getDemapHistory = async (req: Request, res: Response): Promise<void> => {
  try {
    const rows = await listDemapHistory(Number(req.query.limit) || 50);
    res.json({ success: true, rows, data: { rows } });
  } catch (error) {
    logError('List demap history error', error, { userId: actorId(req) });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: error instanceof Error ? error.message : 'Failed to list demap history' }
    });
  }
};
