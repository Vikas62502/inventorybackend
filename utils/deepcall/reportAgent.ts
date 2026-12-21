import Dealer from '../../models/Dealer';
import { loadAgentDealerMap } from './agentDealers';

const lastTen = (value: unknown): string => String(value ?? '').replace(/\D/g, '').slice(-10);

/** Dealer mobiles that receive DeepCall data for Harshita, Sanju, and Himani. */
export const DEEPCALL_DEALER_MOBILES = ['9251005606', '7014814733', '9672120012'] as const;

type AgentLookup = {
  mobileToAgent: Map<string, number>;
  mappedAgents: Set<number>;
};

let cachedLookup: { at: number; value: AgentLookup } | null = null;

const payloadOf = (payload: unknown): Record<string, unknown> =>
  payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};

const agentIdsIn = (value: unknown): number[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => Number(item))
    .filter((id) => Number.isInteger(id) && id > 0);
};

async function loadAgentLookup(): Promise<AgentLookup> {
  if (cachedLookup && Date.now() - cachedLookup.at < 30_000) return cachedLookup.value;
  const [dealers, map] = await Promise.all([
    Dealer.findAll({
      where: { role: 'dealer', isActive: true },
      attributes: ['id', 'mobile']
    }),
    loadAgentDealerMap()
  ]);
  const dealerByMobile = new Map<string, string>();
  for (const dealer of dealers) {
    const mobile = lastTen(dealer.mobile);
    if (mobile.length === 10 && !dealerByMobile.has(mobile)) dealerByMobile.set(mobile, dealer.id);
  }
  const mobileToAgent = new Map<string, number>();
  const mappedAgents = new Set<number>();
  for (const row of map.values()) {
    if (!row.dealerId) continue;
    mappedAgents.add(row.agentId);
    const dealer = dealers.find((item) => item.id === row.dealerId);
    const mobile = lastTen(dealer?.mobile);
    if (mobile.length === 10) mobileToAgent.set(mobile, row.agentId);
  }
  for (const mobile of DEEPCALL_DEALER_MOBILES) {
    if (mobileToAgent.has(mobile)) continue;
    const dealerId = dealerByMobile.get(mobile);
    if (!dealerId) continue;
    for (const row of map.values()) {
      if (row.dealerId === dealerId) mobileToAgent.set(mobile, row.agentId);
    }
  }
  const value = { mobileToAgent, mappedAgents };
  cachedLookup = { at: Date.now(), value };
  return value;
}

/**
 * Agent id for one DeepCall report.
 * Prefer the stored master agent, then the agent mobile, then a single mapped agent on the call.
 */
export async function resolveDeepcallReportAgent(report: {
  masterAgent?: number | null;
  payload?: object | null;
}): Promise<number | null> {
  const master = Number(report.masterAgent);
  if (Number.isInteger(master) && master > 0) return master;

  const payload = payloadOf(report.payload);
  const lookup = await loadAgentLookup();
  const fromMobile = lookup.mobileToAgent.get(lastTen(payload.masterAgentNumber));
  if (fromMobile) return fromMobile;

  const hits = [...new Set(agentIdsIn(payload.aH).filter((id) => lookup.mappedAgents.has(id)))];
  if (hits.length === 1) return hits[0];
  return null;
}
