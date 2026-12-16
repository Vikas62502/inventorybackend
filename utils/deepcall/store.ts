import { randomUUID } from 'crypto';
import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';
import { redactDeepcallSecrets } from './v2Client';

/**
 * Persistence for the Deepcall V2.0 integration (tables created in sequelizeBootstrap):
 * deepcall_employees / _groups / _roles / _call_logs (synced), _sync_runs, _api_logs (audit).
 * Everything stored is passed through redactDeepcallSecrets first — no passwords or tokens in the DB.
 */

const asStr = (v: unknown, max = 255): string | null => {
  if (typeof v === 'string') {
    const t = v.trim();
    return t ? t.slice(0, max) : null;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v).slice(0, max);
  return null;
};

const asInt = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

const json = (v: unknown): string => JSON.stringify(v ?? null);

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

// ───────────────────────────── upserts ─────────────────────────────

export async function upsertEmployees(rows: Array<Record<string, unknown>>): Promise<number> {
  let n = 0;
  for (const raw of rows) {
    const id = asInt(raw.unique_id);
    if (id == null) continue;
    const emp = redactDeepcallSecrets(raw);
    await sequelize.query(
      `INSERT INTO deepcall_employees
         (unique_id, name, email, phone, role_name, parent_name, type, status, is_deleted, group_ids, payload, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,NOW())
       ON CONFLICT (unique_id) DO UPDATE SET
         name = EXCLUDED.name, email = EXCLUDED.email, phone = EXCLUDED.phone,
         role_name = EXCLUDED.role_name, parent_name = EXCLUDED.parent_name, type = EXCLUDED.type,
         status = EXCLUDED.status, is_deleted = EXCLUDED.is_deleted, group_ids = EXCLUDED.group_ids,
         payload = EXCLUDED.payload, synced_at = NOW()`,
      {
        bind: [
          id,
          asStr(emp.name),
          asStr(emp.email),
          asStr(emp.phone, 64),
          asStr(emp.roleName, 128),
          asStr(emp.parentName),
          asStr(emp.type, 64),
          asInt(emp.status),
          asInt(emp.isDeleted) ?? 0,
          json(Array.isArray(emp.group) ? emp.group : []),
          json(emp)
        ],
        type: QueryTypes.INSERT
      }
    );
    n += 1;
  }
  return n;
}

export async function upsertGroups(rows: Array<Record<string, unknown>>): Promise<number> {
  let n = 0;
  for (const raw of rows) {
    const id = asInt(raw.unique_id);
    if (id == null) continue;
    const g = redactDeepcallSecrets(raw);
    await sequelize.query(
      `INSERT INTO deepcall_groups (unique_id, name, status, agents, payload, synced_at)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,NOW())
       ON CONFLICT (unique_id) DO UPDATE SET
         name = EXCLUDED.name, status = EXCLUDED.status, agents = EXCLUDED.agents,
         payload = EXCLUDED.payload, synced_at = NOW()`,
      {
        bind: [id, asStr(g.name), asInt(g.status), json(Array.isArray(g.agents) ? g.agents : []), json(g)],
        type: QueryTypes.INSERT
      }
    );
    n += 1;
  }
  return n;
}

export async function upsertRoles(rows: Array<Record<string, unknown>>): Promise<number> {
  let n = 0;
  for (const raw of rows) {
    const id = asInt(raw.unique_id);
    if (id == null) continue;
    const r = redactDeepcallSecrets(raw);
    await sequelize.query(
      `INSERT INTO deepcall_roles (unique_id, name, status, agent_count, payload, synced_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,NOW())
       ON CONFLICT (unique_id) DO UPDATE SET
         name = EXCLUDED.name, status = EXCLUDED.status, agent_count = EXCLUDED.agent_count,
         payload = EXCLUDED.payload, synced_at = NOW()`,
      {
        bind: [id, asStr(r.name), asInt(r.status), asInt(r.agCount), json(r)],
        type: QueryTypes.INSERT
      }
    );
    n += 1;
  }
  return n;
}

const pick = (row: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) {
    if (row[k] != null && row[k] !== '') return row[k];
  }
  return undefined;
};

/** Deepcall renders dates as "YYYY-MM-DD HH:mm:ss" (IST panel time) or epoch s/ms. */
const toDate = (v: unknown): Date | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || (typeof v === 'string' && /^\d{9,13}$/.test(v.trim()))) {
    const n = Number(v);
    const d = new Date(n < 1e12 ? n * 1000 : n);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === 'string') {
    const t = v.trim();
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec(t);
    // Zone-less panel time is India Standard Time.
    const d = new Date(m ? `${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}+05:30` : t);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
};

export const callLogIdOf = (row: unknown): string | null =>
  isObj(row) ? asStr(pick(row, ['callId', 'call_id', 'clId', 'callid', 'id']), 128) : null;

/** CallReport/list `data` rows → deepcall_call_logs (upsert by call_id). Returns rows saved. */
export async function upsertCallLogs(rows: unknown[]): Promise<number> {
  let n = 0;
  for (const raw of rows) {
    if (!isObj(raw)) continue;
    const callId = callLogIdOf(raw);
    if (!callId) continue;
    const row = redactDeepcallSecrets(raw);
    const when = toDate(pick(row, ['date', 'callDate', 'dateTime', 'startTime', 'time', 'cTime', 'created_at']));
    const agent = pick(row, ['agent', 'agentName', 'agent_name', 'agt']);
    await sequelize.query(
      `INSERT INTO deepcall_call_logs
         (call_id, call_time, customer_number, call_status, agent_name, payload, first_synced_at, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW(),NOW())
       ON CONFLICT (call_id) DO UPDATE SET
         call_time = COALESCE(EXCLUDED.call_time, deepcall_call_logs.call_time),
         customer_number = EXCLUDED.customer_number, call_status = EXCLUDED.call_status,
         agent_name = EXCLUDED.agent_name, payload = EXCLUDED.payload, synced_at = NOW()`,
      {
        bind: [
          callId,
          when,
          asStr(pick(row, ['customerNumber', 'cNumber', 'c_number', 'cNum', 'customer', 'mobile']), 64),
          asStr(pick(row, ['status', 'callStatus', 'call_status', 'st']), 64),
          typeof agent === 'string' ? asStr(agent) : null,
          json(row)
        ],
        type: QueryTypes.INSERT
      }
    );
    n += 1;
  }
  return n;
}

// ───────────────────────────── sync runs ─────────────────────────────

export type SyncRunRow = {
  id: string;
  resource: string;
  status: 'running' | 'success' | 'failed';
  fetched: number;
  upserted: number;
  params: unknown;
  error: string | null;
  triggeredBy: string | null;
  startedAt: string;
  finishedAt: string | null;
};

export async function startSyncRun(
  resource: string,
  params: unknown,
  triggeredBy: string | null
): Promise<string> {
  const id = randomUUID();
  await sequelize.query(
    `INSERT INTO deepcall_sync_runs (id, resource, status, params, triggered_by)
     VALUES ($1,$2,'running',$3::jsonb,$4)`,
    { bind: [id, resource, json(params), triggeredBy], type: QueryTypes.INSERT }
  );
  return id;
}

export async function finishSyncRun(
  id: string,
  result: { status: 'success' | 'failed'; fetched: number; upserted: number; error?: string | null }
): Promise<void> {
  await sequelize.query(
    `UPDATE deepcall_sync_runs
        SET status = $2, fetched = $3, upserted = $4, error = $5, finished_at = NOW()
      WHERE id = $1`,
    {
      bind: [id, result.status, result.fetched, result.upserted, result.error?.slice(0, 2000) ?? null],
      type: QueryTypes.UPDATE
    }
  );
}

/** A server restart mid-sync leaves 'running' rows behind — close them on boot. */
export async function failStaleSyncRuns(): Promise<void> {
  await sequelize.query(
    `UPDATE deepcall_sync_runs
        SET status = 'failed', error = 'Interrupted (server restarted)', finished_at = NOW()
      WHERE status = 'running'`,
    { type: QueryTypes.UPDATE }
  );
}

// ───────────────────────────── audit log ─────────────────────────────

const MAX_LOGGED_JSON = 20_000;

const boundedJson = (v: unknown): string | null => {
  if (v == null) return null;
  const s = JSON.stringify(redactDeepcallSecrets(v));
  return s.length <= MAX_LOGGED_JSON ? s : JSON.stringify({ truncated: true, bytes: s.length });
};

export type DeepcallApiLogInput = {
  slug: string;
  actorId: string | null;
  actorRole: string | null;
  success: boolean;
  httpStatus?: number | null;
  deepcallCode?: number | null;
  durationMs?: number | null;
  callId?: string | null;
  request?: unknown;
  response?: unknown;
  error?: string | null;
};

/** Best-effort audit row — never throws into the request path. */
export async function logDeepcallApi(input: DeepcallApiLogInput): Promise<void> {
  try {
    await sequelize.query(
      `INSERT INTO deepcall_api_logs
         (id, slug, actor_id, actor_role, success, http_status, deepcall_code, duration_ms, call_id, request, response, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12)`,
      {
        bind: [
          randomUUID(),
          input.slug.slice(0, 96),
          input.actorId,
          input.actorRole,
          input.success,
          input.httpStatus ?? null,
          input.deepcallCode ?? null,
          input.durationMs ?? null,
          input.callId ?? null,
          boundedJson(input.request),
          boundedJson(input.response),
          input.error?.slice(0, 1000) ?? null
        ],
        type: QueryTypes.INSERT
      }
    );
  } catch {
    // Audit logging must not break the API.
  }
}
