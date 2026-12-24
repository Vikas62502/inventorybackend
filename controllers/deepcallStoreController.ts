import type { Request, Response } from 'express';
import { QueryTypes } from 'sequelize';
import sequelize from '../config/database';
import { logError } from '../utils/loggerHelper';
import { isDeepcallConfigured } from '../utils/deepcall/v2Client';
import {
  SYNC_RESOURCES,
  isSyncRunning,
  parseSyncBound,
  runSyncMany,
  type SyncOptions,
  type SyncResource
} from '../utils/deepcall/sync';
import { handleDeepcallError, sendError } from './deepcallController';

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

const posInt = (v: unknown, fallback: number, max: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), max);
};

const flag = (v: unknown): boolean => v === true || v === 'true' || v === '1' || v === 1;

const pageOf = (q: Record<string, unknown>, defLimit = 20, maxLimit = 200) => {
  const page = posInt(q.page, 1, 1_000_000);
  const limit = posInt(q.limit, defLimit, maxLimit);
  return { page, limit, offset: (page - 1) * limit };
};

const pagination = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: Math.max(1, Math.ceil(total / limit))
});

const actorOf = (req: Request): string | null => {
  const a = (req.user ?? req.dealer ?? req.visitor) as { id?: unknown } | undefined;
  return a?.id == null ? null : String(a.id);
};

const accessOf = (req: Request): string[] => {
  const raw = (req.user as { access?: unknown } | undefined)?.access ?? (req.dealer as { access?: unknown } | undefined)?.access;
  return Array.isArray(raw) ? raw.map((item) => String(item)) : [];
};

const canRunFullDeepcallSync = (req: Request): boolean => {
  const access = accessOf(req);
  const role = String((req.user as { role?: unknown } | undefined)?.role ?? (req.dealer as { role?: unknown } | undefined)?.role ?? '');
  return access.includes('admin') || access.includes('hr') || role === 'admin' || role === 'super-admin' || role === 'hr';
};

let lastCallLogSyncAt = 0;

type Where = { sql: string; bind: unknown[] };
const where = (): { clauses: string[]; bind: unknown[]; add: (clause: string, value: unknown) => void; build: () => Where } => {
  const clauses: string[] = [];
  const bind: unknown[] = [];
  return {
    clauses,
    bind,
    add: (clause, value) => {
      bind.push(value);
      clauses.push(clause.replace('?', `$${bind.length}`));
    },
    build: () => ({ sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', bind })
  };
};

async function pagedSelect(
  table: string,
  columns: string,
  w: Where,
  orderBy: string,
  limit: number,
  offset: number
): Promise<{ rows: Array<Record<string, unknown>>; total: number }> {
  const [{ count }] = await sequelize.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM ${table} ${w.sql}`,
    { bind: w.bind, type: QueryTypes.SELECT }
  );
  const rows = await sequelize.query<Record<string, unknown>>(
    `SELECT ${columns} FROM ${table} ${w.sql} ORDER BY ${orderBy} LIMIT ${limit} OFFSET ${offset}`,
    { bind: w.bind, type: QueryTypes.SELECT }
  );
  return { rows, total: Number(count) };
}

// ───────────────────────────── sync ─────────────────────────────

/**
 * POST /api/deepcall/sync  { resources?: ["employees","groups","roles","call-logs"], from?, to?, days?, maxPages?, wait? }
 * Default: runs in the background and returns 202; `wait: true` waits and returns the results.
 */
export const startSync = async (req: Request, res: Response): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;

  let resources: SyncResource[] = [...SYNC_RESOURCES];
  if (!canRunFullDeepcallSync(req)) {
    resources = ['call-logs'];
  } else if (body.resources != null) {
    if (!Array.isArray(body.resources) || body.resources.length === 0) {
      sendError(res, 400, 'VAL_001', `resources must be a non-empty array of: ${SYNC_RESOURCES.join(', ')}`);
      return;
    }
    const bad = body.resources.filter((r) => !SYNC_RESOURCES.includes(r as SyncResource));
    if (bad.length) {
      sendError(res, 400, 'VAL_001', `Unknown resource(s): ${bad.join(', ')}. Use: ${SYNC_RESOURCES.join(', ')}`);
      return;
    }
    resources = [...new Set(body.resources as SyncResource[])];
  }

  const opts: SyncOptions = { triggeredBy: actorOf(req) };
  if (resources.includes('call-logs')) {
    const from = str(body.from);
    const to = str(body.to);
    if (from && !parseSyncBound(from, 'start')) {
      sendError(res, 400, 'VAL_001', 'from must be YYYY-MM-DD or an ISO datetime');
      return;
    }
    if (to && !parseSyncBound(to, 'end')) {
      sendError(res, 400, 'VAL_001', 'to must be YYYY-MM-DD or an ISO datetime');
      return;
    }
    opts.from = from;
    opts.to = to;
    if (body.days != null) opts.days = posInt(body.days, 2, 366);
    if (body.maxPages != null) opts.maxPages = posInt(body.maxPages, 100, 1000);
  }

  if (!isDeepcallConfigured()) {
    sendError(res, 503, 'DC_001', 'Deepcall credentials missing. Set DEEPCALL_USER_ID + DEEPCALL_TOKEN (or DEEPCALL_SSID).');
    return;
  }

  const busy = resources.filter(isSyncRunning);
  if (busy.length === resources.length) {
    sendError(res, 409, 'DC_409', `Sync already running for: ${busy.join(', ')}`);
    return;
  }

  // Calling Data and the DeepCall screen ask for a pull while they stay open. Reuse a recent pull.
  if (
    !flag(body.wait) &&
    resources.length === 1 &&
    resources[0] === 'call-logs' &&
    Date.now() - lastCallLogSyncAt < 60_000
  ) {
    res.status(202).json({ success: true, data: { started: [], message: 'DeepCall sync already ran in the last minute.' } });
    return;
  }
  if (resources.includes('call-logs')) lastCallLogSyncAt = Date.now();

  try {
    if (flag(body.wait)) {
      const results = await runSyncMany(resources, opts);
      const failed = results.some((r) => r.status === 'failed');
      res.status(failed ? 207 : 200).json({ success: !failed, data: { results } });
      return;
    }
    void runSyncMany(resources, opts).catch((error) => logError('Deepcall sync failed', error));
    res.status(202).json({ success: true, data: { started: resources, message: 'Sync started. GET /api/deepcall/sync/runs for progress.' } });
  } catch (error) {
    handleDeepcallError(res, error, 'sync');
  }
};

/** GET /api/deepcall/sync/runs?resource=&status=&limit= */
export const listSyncRuns = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const w = where();
    const resource = str(q.resource);
    const status = str(q.status);
    if (resource) w.add('resource = ?', resource);
    if (status) w.add('status = ?', status);
    const { limit, offset, page } = pageOf(q, 20, 100);
    const { rows, total } = await pagedSelect(
      'deepcall_sync_runs',
      `id, resource, status, fetched, upserted, params, error, triggered_by AS "triggeredBy",
       started_at AS "startedAt", finished_at AS "finishedAt"`,
      w.build(),
      'started_at DESC',
      limit,
      offset
    );
    res.status(200).json({
      success: true,
      data: {
        configured: isDeepcallConfigured(),
        running: SYNC_RESOURCES.filter(isSyncRunning),
        runs: rows,
        pagination: pagination(page, limit, total)
      }
    });
  } catch (error) {
    logError('List Deepcall sync runs failed', error);
    sendError(res, 500, 'SYS_001', 'Failed to list sync runs');
  }
};

// ───────────────────────────── stored data (no Deepcall call) ─────────────────────────────

/** GET /api/deepcall/db/employees?q=&status=active|inactive|deleted&groupId=&page=&limit= */
export const dbEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const w = where();
    const search = str(q.q);
    if (search) {
      w.bind.push(`%${search}%`);
      const n = w.bind.length;
      w.clauses.push(`(name ILIKE $${n} OR email ILIKE $${n} OR phone ILIKE $${n})`);
    }
    const status = str(q.status);
    if (status === 'deleted') w.clauses.push('is_deleted = 1');
    else if (status === 'active') w.clauses.push('is_deleted = 0 AND status = 1');
    else if (status === 'inactive') w.clauses.push('is_deleted = 0 AND (status IS NULL OR status <> 1)');
    else if (status) {
      sendError(res, 400, 'VAL_001', 'status must be active, inactive or deleted');
      return;
    }
    const groupId = Number(q.groupId);
    if (str(q.groupId) && Number.isFinite(groupId)) w.add('group_ids @> ?::jsonb', JSON.stringify([groupId]));
    const agent = Number(q.agentId);
    if (str(q.agentId) && Number.isFinite(agent)) w.add('unique_id = ?', Math.trunc(agent));

    const { page, limit, offset } = pageOf(q);
    const { rows, total } = await pagedSelect(
      'deepcall_employees',
      `unique_id AS "agentId", name, email, phone, role_name AS "roleName", parent_name AS "parentName",
       type, status, is_deleted AS "isDeleted", group_ids AS "groupIds", synced_at AS "syncedAt"
       ${flag(q.includePayload) ? ', payload' : ''}`,
      w.build(),
      'name ASC NULLS LAST, unique_id ASC',
      limit,
      offset
    );
    res.status(200).json({ success: true, data: { employees: rows, pagination: pagination(page, limit, total) } });
  } catch (error) {
    logError('Deepcall DB employees failed', error);
    sendError(res, 500, 'SYS_001', 'Failed to list stored employees');
  }
};

/** GET /api/deepcall/db/groups?q= */
export const dbGroups = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const w = where();
    const search = str(q.q);
    if (search) w.add('name ILIKE ?', `%${search}%`);
    const { page, limit, offset } = pageOf(q, 50);
    const { rows, total } = await pagedSelect(
      'deepcall_groups',
      `unique_id AS "groupId", name, status, agents, synced_at AS "syncedAt" ${flag(q.includePayload) ? ', payload' : ''}`,
      w.build(),
      'name ASC NULLS LAST',
      limit,
      offset
    );
    res.status(200).json({ success: true, data: { groups: rows, pagination: pagination(page, limit, total) } });
  } catch (error) {
    logError('Deepcall DB groups failed', error);
    sendError(res, 500, 'SYS_001', 'Failed to list stored groups');
  }
};

/** GET /api/deepcall/db/roles?q= */
export const dbRoles = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const w = where();
    const search = str(q.q);
    if (search) w.add('name ILIKE ?', `%${search}%`);
    const { page, limit, offset } = pageOf(q, 50);
    const { rows, total } = await pagedSelect(
      'deepcall_roles',
      `unique_id AS "roleId", name, status, agent_count AS "agentCount", synced_at AS "syncedAt" ${flag(q.includePayload) ? ', payload' : ''}`,
      w.build(),
      'name ASC NULLS LAST',
      limit,
      offset
    );
    res.status(200).json({ success: true, data: { roles: rows, pagination: pagination(page, limit, total) } });
  } catch (error) {
    logError('Deepcall DB roles failed', error);
    sendError(res, 500, 'SYS_001', 'Failed to list stored roles');
  }
};

/** GET /api/deepcall/db/call-logs?q=&status=&agent=&from=&to=&page=&limit=&includePayload= */
export const dbCallLogs = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const w = where();
    const search = str(q.q);
    if (search) {
      w.bind.push(`%${search}%`);
      const n = w.bind.length;
      w.clauses.push(`(call_id ILIKE $${n} OR customer_number ILIKE $${n} OR agent_name ILIKE $${n})`);
    }
    const status = str(q.status);
    if (status) w.add('call_status ILIKE ?', status);
    const agent = str(q.agent);
    if (agent) w.add('agent_name ILIKE ?', `%${agent}%`);
    const digits = str(q.customerNumber)?.replace(/\D/g, '');
    if (digits) w.add('customer_number LIKE ?', `%${digits}%`);
    const from = str(q.from);
    const to = str(q.to);
    if (from) {
      const d = parseSyncBound(from, 'start');
      if (!d) {
        sendError(res, 400, 'VAL_001', 'from must be YYYY-MM-DD or an ISO datetime');
        return;
      }
      w.add('call_time >= ?', d);
    }
    if (to) {
      const d = parseSyncBound(to, 'end');
      if (!d) {
        sendError(res, 400, 'VAL_001', 'to must be YYYY-MM-DD or an ISO datetime');
        return;
      }
      w.add('call_time <= ?', d);
    }
    const { page, limit, offset } = pageOf(q);
    const { rows, total } = await pagedSelect(
      'deepcall_call_logs',
      `call_id AS "callId", call_time AS "callTime", customer_number AS "customerNumber",
       call_status AS "callStatus", agent_name AS "agentName", synced_at AS "syncedAt"
       ${flag(q.includePayload) ? ', payload' : ''}`,
      w.build(),
      'call_time DESC NULLS LAST, call_id DESC',
      limit,
      offset
    );
    res.status(200).json({ success: true, data: { callLogs: rows, pagination: pagination(page, limit, total) } });
  } catch (error) {
    logError('Deepcall DB call logs failed', error);
    sendError(res, 500, 'SYS_001', 'Failed to list stored call logs');
  }
};

/** GET /api/deepcall/logs?slug=&success=&from=&to= — audit trail of gateway / click-to-call usage. */
export const listApiLogs = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const w = where();
    const slug = str(q.slug);
    if (slug) w.add('slug = ?', slug);
    if (q.success === 'true' || q.success === 'false') w.add('success = ?', q.success === 'true');
    const actor = str(q.actorId);
    if (actor) w.add('actor_id = ?', actor);
    const from = parseSyncBound(str(q.from), 'start');
    const to = parseSyncBound(str(q.to), 'end');
    if (from) w.add('created_at >= ?', from);
    if (to) w.add('created_at <= ?', to);
    const { page, limit, offset } = pageOf(q, 20, 100);
    const { rows, total } = await pagedSelect(
      'deepcall_api_logs',
      `id, slug, actor_id AS "actorId", actor_role AS "actorRole", success, http_status AS "httpStatus",
       deepcall_code AS "deepcallCode", duration_ms AS "durationMs", call_id AS "callId", error,
       created_at AS "createdAt" ${flag(q.includeBodies) ? ', request, response' : ''}`,
      w.build(),
      'created_at DESC',
      limit,
      offset
    );
    res.status(200).json({ success: true, data: { logs: rows, pagination: pagination(page, limit, total) } });
  } catch (error) {
    logError('Deepcall API logs failed', error);
    sendError(res, 500, 'SYS_001', 'Failed to list Deepcall API logs');
  }
};
