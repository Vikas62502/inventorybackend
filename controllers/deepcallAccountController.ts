import type { Request, Response } from 'express';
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
    const dealerById = new Map(dealers.map((dealer) => [dealer.id, dealer]));

    const cfg = getDeepcallConfig();
    res.status(200).json({
      success: true,
      data: {
        loggedIn: true,
        userId: cfg.userId,
        totalCalls,
        connectedCalls: stats?.connectedCalls ?? 0,
        countsReady: true,
        agents: agents
          .map((agent) => {
            const agentId = Number(agent.unique_id);
            const assignment = assignments.get(agentId);
            const dealer = assignment?.dealerId ? dealerById.get(assignment.dealerId) : undefined;
            return {
              agentId,
              name: agent.name || null,
              email: agent.email || null,
              phone: agent.phone || null,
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
    handleDeepcallError(res, error, 'agent dealer assignment');
  }
};
