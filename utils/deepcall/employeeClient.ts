import { getDeepcallConfig } from '../../config/deepcall';
import sequelize from '../../config/database';
import { QueryTypes } from 'sequelize';
import { logWarn } from '../loggerHelper';
import { DeepcallApiError, callDeepcall, isDeepcallConfigured } from './v2Client';

// Re-exported so existing imports keep working.
export { DeepcallApiError, isDeepcallConfigured };

/** Subset of the Deepcall Employee object we rely on; the rest passes through untouched. */
export type DeepcallEmployee = {
  unique_id: number;
  name?: string;
  email?: string;
  phone?: string;
  dest_type?: string;
  dest_value?: string;
  role?: string;
  roleName?: string;
  parent?: string;
  parentName?: string;
  group?: number[];
  groupNames?: Array<Record<string, string>>;
  status?: number;
  isDeleted?: number;
  type?: string;
  working?: unknown[];
  [key: string]: unknown;
};

export type DeepcallEmployeeListParams = {
  agentid?: string | number;
  status?: 'active' | 'inactive' | 'deleted';
  search_params?: Record<string, unknown>;
  page?: number;
  limit?: number;
  getAll?: boolean;
  groupid?: string | number;
  quick?: boolean;
};

export type DeepcallEmployeeListResult = {
  response: DeepcallEmployee[];
  agtLimit: number;
  currentPage: number;
  totalPages: number;
  totalRecords: number;
};

const toNum = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** POST /api/v2/Employee/List — see Deepcall Employee API v2. */
export async function listDeepcallEmployees(
  params: DeepcallEmployeeListParams = {}
): Promise<DeepcallEmployeeListResult> {
  const body: Record<string, unknown> = {};
  if (params.agentid != null && params.agentid !== '') body.agentid = String(params.agentid);
  if (params.status) body.status = params.status;
  if (params.search_params && Object.keys(params.search_params).length) {
    body.search_params = params.search_params;
  }
  if (params.page != null) body.page = params.page;
  if (params.limit != null) body.limit = params.limit;
  if (params.getAll) body.getAll = true;
  if (params.groupid != null && params.groupid !== '') body.groupid = String(params.groupid);
  if (params.quick) body.quick = true;

  const result = await callDeepcall('/api/v2/Employee/List', body);
  if (result.kind !== 'json' || !Array.isArray(result.json.response)) {
    throw new DeepcallApiError('bad_response', 'Deepcall response missing "response" array', {
      httpStatus: result.httpStatus
    });
  }
  const json = result.json;
  return {
    response: json.response as DeepcallEmployee[],
    agtLimit: toNum(json.agtLimit),
    currentPage: toNum(json.currentPage),
    totalPages: toNum(json.totalPages),
    totalRecords: toNum(json.totalRecords)
  };
}

/** Last synced copy (deepcall_employees) — used when the live API cannot be reached. */
async function loadStoredEmployees(): Promise<Map<number, DeepcallEmployee>> {
  const out = new Map<number, DeepcallEmployee>();
  try {
    const rows = await sequelize.query<{ payload: DeepcallEmployee }>(
      'SELECT payload FROM deepcall_employees',
      { type: QueryTypes.SELECT }
    );
    for (const r of rows) {
      const id = Number(r.payload?.unique_id);
      if (Number.isFinite(id)) out.set(id, r.payload);
    }
  } catch {
    // table missing / DB error — treat as empty
  }
  return out;
}

type EmployeeCache = { at: number; byId: Map<number, DeepcallEmployee> };
let employeeCache: EmployeeCache | null = null;
let inflight: Promise<EmployeeCache> | null = null;

export const clearDeepcallEmployeeCache = (): void => {
  employeeCache = null;
  inflight = null;
};

/**
 * unique_id → employee for every status (active + inactive + deleted), so old
 * call reports still resolve to a name. Cached; concurrent callers share one fetch.
 */
export async function getDeepcallEmployeeMap(
  opts: { force?: boolean } = {}
): Promise<Map<number, DeepcallEmployee>> {
  const ttl = getDeepcallConfig().employeeCacheTtlMs;
  if (!opts.force && employeeCache && Date.now() - employeeCache.at < ttl) {
    return employeeCache.byId;
  }
  if (inflight) return (await inflight).byId;

  inflight = (async () => {
    const byId = new Map<number, DeepcallEmployee>();
    try {
      // Later statuses must not overwrite an active record for the same id.
      for (const status of ['deleted', 'inactive', 'active'] as const) {
        const result = await listDeepcallEmployees({ status, getAll: true });
        for (const emp of result.response) {
          const id = Number(emp.unique_id);
          if (Number.isFinite(id)) byId.set(id, emp);
        }
      }
    } catch (error) {
      // Deepcall unreachable / not configured: fall back to the last synced copy in the DB.
      const stored = await loadStoredEmployees();
      if (stored.size === 0) throw error;
      logWarn('Deepcall employee list unavailable; using synced deepcall_employees', {
        message: error instanceof Error ? error.message : String(error),
        stored: stored.size
      });
      const next: EmployeeCache = { at: Date.now(), byId: stored };
      employeeCache = next;
      return next;
    }
    const next: EmployeeCache = { at: Date.now(), byId };
    employeeCache = next;
    return next;
  })();

  try {
    return (await inflight).byId;
  } finally {
    inflight = null;
  }
}

/** Public-safe agent shape: strips password / call_pass / user_id from reports enrichment. */
export const toAgentSummary = (emp: DeepcallEmployee | undefined | null) =>
  emp
    ? {
        agentId: Number(emp.unique_id),
        name: emp.name ?? null,
        email: emp.email ?? null,
        phone: emp.phone ?? null,
        roleName: emp.roleName ?? null,
        parentName: emp.parentName ?? null,
        type: emp.type ?? null,
        status: emp.status ?? null,
        isDeleted: emp.isDeleted ?? 0,
        groupNames: emp.groupNames ?? []
      }
    : null;
