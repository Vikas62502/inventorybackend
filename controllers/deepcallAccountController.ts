import type { Request, Response } from 'express';
import { QueryTypes } from 'sequelize';
import sequelize from '../config/database';
import Dealer from '../models/Dealer';
import { getDeepcallConfig } from '../config/deepcall';
import { handleDeepcallError, sendError } from './deepcallController';
import { isDeepcallConfigured } from '../utils/deepcall/v2Client';
import {
  assignDeepcallAgentDealer,
  autoAssignDeepcallAgents,
  countDeepcallCalls,
  loadAgentDealerMap,
  loadDeepcallAgents,
  readAgentCallStats
} from '../utils/deepcall/agentDealers';
import { DEEPCALL_VISIBLE_REPORT_RAW_SQL, isExcludedDeepcallMobile } from '../utils/deepcall/dealerMobiles';

const ymd = (value: unknown): string | undefined => {
  const text = String(value ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined;
};

const dealerName = (dealer: Dealer | undefined): string | null => {
  if (!dealer) return null;
  return `${dealer.firstName || ''} ${dealer.lastName || ''}`.trim() || dealer.username || null;
};

/** GET /api/deepcall/account — panel login status, total calls, and each agent id assigned to a dealer. */
export const getDeepcallAccount = async (req: Request, res: Response): Promise<void> => {
  if (!isDeepcallConfigured()) {
    res.status(200).json({
      success: true,
      data: {
        loggedIn: false,
        configured: false,
        userId: null,
        totalCalls: 0,
        connectedCalls: 0,
        countsReady: false,
        agents: []
      }
    });
    return;
  }
  const from = ymd(req.query.from);
  const to = ymd(req.query.to);
  if ((req.query.from && !from) || (req.query.to && !to)) {
    sendError(res, 400, 'VAL_001', 'from/to must be YYYY-MM-DD');
    return;
  }

  try {
    const agents = await loadDeepcallAgents();
    await autoAssignDeepcallAgents(agents);
    const [assignments, dealers, stats] = await Promise.all([
      loadAgentDealerMap(),
      Dealer.findAll({ where: { role: 'dealer' }, attributes: ['id', 'firstName', 'lastName', 'username', 'mobile'] }),
      readAgentCallStats(from, to)
    ]);
    let totalCalls = stats?.totalCalls ?? 0;
    try {
      totalCalls = await countDeepcallCalls(from, to);
    } catch (error) {
      if (!stats) throw error;
    }
    const hiddenConds = [`NOT ${DEEPCALL_VISIBLE_REPORT_RAW_SQL}`];
    const hiddenRepl: Record<string, unknown> = {};
    if (from) {
      hiddenConds.push('received_at >= :from');
      hiddenRepl.from = new Date(`${from}T00:00:00.000Z`);
    }
    if (to) {
      hiddenConds.push('received_at <= :to');
      hiddenRepl.to = new Date(`${to}T23:59:59.999Z`);
    }
    const hidden = (await sequelize.query<{ total_calls: string; connected_calls: string }>(
      `SELECT COUNT(*)::text AS total_calls,
              COUNT(*) FILTER (WHERE COALESCE(talk_duration, 0) > 0)::text AS connected_calls
         FROM deepcall_call_reports
        WHERE ${hiddenConds.join(' AND ')}`,
      { replacements: hiddenRepl, type: QueryTypes.SELECT }
    ))[0];
    totalCalls = Math.max(0, totalCalls - (Number(hidden?.total_calls) || 0));
    const connectedCalls = Math.max(0, (stats?.connectedCalls ?? 0) - (Number(hidden?.connected_calls) || 0));
    const dealerById = new Map(dealers.map((dealer) => [dealer.id, dealer]));

    const cfg = getDeepcallConfig();
    res.status(200).json({
      success: true,
      data: {
        loggedIn: true,
        userId: cfg.userId,
        totalCalls,
        connectedCalls,
        countsReady: true,
        agents: agents
          .filter((agent) => {
            const assignment = assignments.get(Number(agent.unique_id));
            const dealer = assignment?.dealerId ? dealerById.get(assignment.dealerId) : undefined;
            return !isExcludedDeepcallMobile(dealer?.mobile) && !isExcludedDeepcallMobile(agent.phone || agent.dest_value);
          })
          .map((agent) => {
            const agentId = Number(agent.unique_id);
            const assignment = assignments.get(agentId);
            const dealer = assignment?.dealerId ? dealerById.get(assignment.dealerId) : undefined;
            return {
              agentId,
              name: agent.name || null,
              email: agent.email || null,
              phone: agent.phone || agent.dest_value || null,
              status: Number(agent.status) === 1 ? 'active' : 'inactive',
              dealerId: assignment?.dealerId || null,
              dealerName: dealerName(dealer),
              dealerMobile: dealer?.mobile || null,
              assignedBy: assignment?.assignedBy || null,
              totalCalls: stats?.byAgent?.[String(agentId)] ?? 0
            };
          })
          .sort((a, b) => a.agentId - b.agentId)
      }
    });
  } catch (error) {
    handleDeepcallError(res, error, 'account');
  }
};

/** PUT /api/deepcall/agents/:agentId/dealer — assign one DeepCall agent id to a dealer. */
export const assignDeepcallAgent = async (req: Request, res: Response): Promise<void> => {
  const agentId = Number(req.params.agentId);
  if (!Number.isInteger(agentId) || agentId <= 0) {
    sendError(res, 400, 'VAL_001', 'agentId must be a DeepCall agent id');
    return;
  }
  const raw = req.body?.dealerId ?? req.body?.dealer_id;
  const dealerId = raw == null || raw === '' ? null : String(raw).trim();
  try {
    await assignDeepcallAgentDealer(agentId, dealerId);
    const { backfillDeepcallCallsIntoCalling } = await import('../utils/deepcall/callingImport');
    await backfillDeepcallCallsIntoCalling();
    res.status(200).json({ success: true, data: { agentId, dealerId } });
  } catch (error) {
    if (error instanceof Error && error.message === 'Dealer not found') {
      sendError(res, 404, 'NOT_FOUND', 'Dealer not found');
      return;
    }
    if (error instanceof Error && error.message === 'Dealer is not available for DeepCall') {
      sendError(res, 400, 'VAL_001', 'Dealer is not available for DeepCall');
      return;
    }
    handleDeepcallError(res, error, 'agent dealer assignment');
  }
};
