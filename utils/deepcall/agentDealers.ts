import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';
import Dealer from '../../models/Dealer';
import { callDeepcall } from './v2Client';
import { DEEPCALL_EXCLUDED_DEALER_MOBILES, isExcludedDeepcallMobile } from './dealerMobiles';
import { listDeepcallEmployees, type DeepcallEmployee } from './employeeClient';
import { logWarn } from '../loggerHelper';

export type DeepcallAgentDealerRow = {
  agentId: number;
  dealerId: string | null;
  assignedBy: 'auto' | 'manual';
};

const lastTen = (value: unknown): string => String(value ?? '').replace(/\D/g, '').slice(-10);

const firstNameKey = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)[0] || '';

export async function ensureDeepcallAgentDealerTable(): Promise<void> {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS deepcall_agent_dealers (
      agent_id INTEGER PRIMARY KEY,
      dealer_id VARCHAR(50) NULL,
      assigned_by VARCHAR(16) NOT NULL DEFAULT 'auto',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS deepcall_agent_call_stats (
      range_key VARCHAR(64) PRIMARY KEY,
      total_calls INTEGER NOT NULL DEFAULT 0,
      connected_calls INTEGER NOT NULL DEFAULT 0,
      by_agent JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

export async function loadDeepcallAgents(): Promise<DeepcallEmployee[]> {
  const byId = new Map<number, DeepcallEmployee>();
  for (const status of ['deleted', 'inactive', 'active'] as const) {
    const result = await listDeepcallEmployees({ status, getAll: true });
    for (const emp of result.response) {
      const id = Number(emp.unique_id);
      if (Number.isFinite(id)) byId.set(id, emp);
    }
  }
  return [...byId.values()].filter((emp) => Number(emp.isDeleted || 0) !== 1);
}

export async function loadAgentDealerMap(): Promise<Map<number, DeepcallAgentDealerRow>> {
  await ensureDeepcallAgentDealerTable();
  const rows = (await sequelize.query<{
    agent_id: number;
    dealer_id: string | null;
    assigned_by: string;
  }>('SELECT agent_id, dealer_id, assigned_by FROM deepcall_agent_dealers', {
    type: QueryTypes.SELECT
  })) as Array<{ agent_id: number; dealer_id: string | null; assigned_by: string }>;
  const map = new Map<number, DeepcallAgentDealerRow>();
  for (const row of rows) {
    map.set(Number(row.agent_id), {
      agentId: Number(row.agent_id),
      dealerId: row.dealer_id,
      assignedBy: row.assigned_by === 'manual' ? 'manual' : 'auto'
    });
  }
  return map;
}

async function saveAssignment(agentId: number, dealerId: string | null, assignedBy: 'auto' | 'manual'): Promise<void> {
  await sequelize.query(
    `INSERT INTO deepcall_agent_dealers (agent_id, dealer_id, assigned_by, updated_at)
     VALUES (:agentId, :dealerId, :assignedBy, NOW())
     ON CONFLICT (agent_id) DO UPDATE SET
       dealer_id = EXCLUDED.dealer_id,
       assigned_by = EXCLUDED.assigned_by,
       updated_at = NOW()`,
    { replacements: { agentId, dealerId, assignedBy } }
  );
}

/** Match each DeepCall agent id to a dealer by mobile, then by first name. Manual links stay. */
export async function autoAssignDeepcallAgents(agents: DeepcallEmployee[]): Promise<void> {
  await ensureDeepcallAgentDealerTable();
  const [dealers, existing] = await Promise.all([
    Dealer.findAll({
      where: { role: 'dealer', isActive: true },
      attributes: ['id', 'firstName', 'lastName', 'mobile']
    }),
    loadAgentDealerMap()
  ]);

  const excludedMobiles = new Set<string>(DEEPCALL_EXCLUDED_DEALER_MOBILES);
  const excludedDealerIds = new Set(
    dealers.filter((dealer) => excludedMobiles.has(lastTen(dealer.mobile))).map((dealer) => dealer.id)
  );
  const byPhone = new Map<string, string>();
  const byName = new Map<string, string[]>();
  for (const dealer of dealers) {
    const phone = lastTen(dealer.mobile);
    if (excludedDealerIds.has(dealer.id)) continue;
    if (phone.length === 10 && !byPhone.has(phone)) byPhone.set(phone, dealer.id);
    const name = firstNameKey(dealer.firstName);
    if (!name) continue;
    const list = byName.get(name) || [];
    list.push(dealer.id);
    byName.set(name, list);
  }

  for (const agent of agents) {
    const agentId = Number(agent.unique_id);
    if (!Number.isFinite(agentId)) continue;
    const current = existing.get(agentId);
    if (current?.assignedBy === 'manual') continue;
    const phone = lastTen(agent.phone || agent.dest_value);
    if (isExcludedDeepcallMobile(phone)) continue;
    const nameMatches = byName.get(firstNameKey(agent.name)) || [];
    const dealerId = (phone.length === 10 ? byPhone.get(phone) : undefined) || (nameMatches.length === 1 ? nameMatches[0] : null);
    if (!dealerId || excludedDealerIds.has(dealerId)) continue;
    if (current?.dealerId === dealerId && current.assignedBy === 'auto') continue;
    await saveAssignment(agentId, dealerId, 'auto');
  }
}

export async function assignDeepcallAgentDealer(agentId: number, dealerId: string | null): Promise<void> {
  await ensureDeepcallAgentDealerTable();
  if (dealerId) {
    const dealer = await Dealer.findByPk(dealerId, { attributes: ['id', 'role', 'mobile'] });
    if (!dealer || dealer.role !== 'dealer') {
      throw new Error('Dealer not found');
    }
    if (isExcludedDeepcallMobile(dealer.mobile)) {
      throw new Error('Dealer is not available for DeepCall');
    }
  }
  await saveAssignment(agentId, dealerId, 'manual');
}

export type DeepcallAgentCallCounts = {
  totalCalls: number;
  connectedCalls: number;
  byAgent: Record<string, number>;
  updatedAt: string | null;
};

const rangeKey = (from?: string, to?: string): string => `${from || 'all'}|${to || 'all'}`;

export async function readAgentCallStats(from?: string, to?: string): Promise<DeepcallAgentCallCounts | null> {
  await ensureDeepcallAgentDealerTable();
  const rows = (await sequelize.query<{
    total_calls: number;
    connected_calls: number;
    by_agent: Record<string, number> | string;
    updated_at: Date;
  }>(
    `SELECT total_calls, connected_calls, by_agent, updated_at
       FROM deepcall_agent_call_stats
      WHERE range_key = :rangeKey`,
    { replacements: { rangeKey: rangeKey(from, to) }, type: QueryTypes.SELECT }
  )) as Array<{
    total_calls: number;
    connected_calls: number;
    by_agent: Record<string, number> | string;
    updated_at: Date;
  }>;
  const row = rows[0];
  if (!row) return null;
  const byAgent = typeof row.by_agent === 'string' ? JSON.parse(row.by_agent) : row.by_agent || {};
  return {
    totalCalls: Number(row.total_calls) || 0,
    connectedCalls: Number(row.connected_calls) || 0,
    byAgent,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null
  };
}

async function saveAgentCallStats(from: string | undefined, to: string | undefined, stats: DeepcallAgentCallCounts): Promise<void> {
  await sequelize.query(
    `INSERT INTO deepcall_agent_call_stats (range_key, total_calls, connected_calls, by_agent, updated_at)
     VALUES (:rangeKey, :totalCalls, :connectedCalls, :byAgent::jsonb, NOW())
     ON CONFLICT (range_key) DO UPDATE SET
       total_calls = EXCLUDED.total_calls,
       connected_calls = EXCLUDED.connected_calls,
       by_agent = EXCLUDED.by_agent,
       updated_at = NOW()`,
    {
      replacements: {
        rangeKey: rangeKey(from, to),
        totalCalls: stats.totalCalls,
        connectedCalls: stats.connectedCalls,
        byAgent: JSON.stringify(stats.byAgent)
      }
    }
  );
}

const dateFilter = (from?: string, to?: string): Record<string, string> | undefined => {
  if (!from && !to) return undefined;
  const filter: Record<string, string> = {};
  if (from) filter.dtGte = `${from} 00:00:00`;
  if (to) filter.dtLte = `${to} 23:59:59`;
  return filter;
};

export async function countDeepcallCalls(from?: string, to?: string): Promise<number> {
  const filter = dateFilter(from, to);
  const result = await callDeepcall('/api/v2/CallReport/reportCount', filter ? { filter } : {});
  if (result.kind !== 'json') return 0;
  const count = Number(result.json.cnt);
  return Number.isFinite(count) ? count : 0;
}

const inflightCounts = new Map<string, Promise<DeepcallAgentCallCounts>>();

/** Page DeepCall call logs and attribute connected calls to the master agent id. */
export async function refreshAgentCallCounts(from?: string, to?: string): Promise<DeepcallAgentCallCounts> {
  const key = rangeKey(from, to);
  const running = inflightCounts.get(key);
  if (running) return running;

  const job = (async () => {
    const filter = dateFilter(from, to);
    const byAgent: Record<string, number> = {};
    let connectedCalls = 0;
    let totalCalls = 0;
    const detailIds: string[] = [];

    for (let page = 0; page < 1200; page += 1) {
      const result = await callDeepcall('/api/v2/CallReport/list', {
        sz: 100,
        page,
        ...(filter ? { filter } : {})
      });
      if (result.kind !== 'json') break;
      const rows = Array.isArray(result.json.data) ? (result.json.data as Array<Record<string, unknown>>) : [];
      if (!rows.length) break;
      totalCalls += rows.length;
      for (const row of rows) {
        if (Number(row.tAgtCnt || 0) <= 0) continue;
        const callId = String(row.clId || '').trim();
        if (callId) detailIds.push(callId);
      }
      const total = Number(result.json.cnt);
      if (rows.length < 100 || (Number.isFinite(total) && totalCalls >= total)) break;
    }

    for (const callId of detailIds) {
      try {
        const detail = await callDeepcall('/api/v2/CallReport/detail', { clId: callId });
        if (detail.kind !== 'json') continue;
        const data = (detail.json.data || {}) as Record<string, unknown>;
        const agentId = Number(data.mAgt);
        if (!Number.isFinite(agentId) || agentId <= 0) continue;
        connectedCalls += 1;
        byAgent[String(agentId)] = (byAgent[String(agentId)] || 0) + 1;
      } catch (error) {
        logWarn('DeepCall call detail lookup failed', {
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }

    const counted = await countDeepcallCalls(from, to).catch(() => totalCalls);
    const stats: DeepcallAgentCallCounts = {
      totalCalls: counted || totalCalls,
      connectedCalls,
      byAgent,
      updatedAt: new Date().toISOString()
    };
    await saveAgentCallStats(from, to, stats);
    return stats;
  })();

  inflightCounts.set(key, job);
  try {
    return await job;
  } finally {
    inflightCounts.delete(key);
  }
}

export const agentCallCountsRunning = (from?: string, to?: string): boolean => inflightCounts.has(rangeKey(from, to));
