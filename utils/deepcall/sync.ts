import { logError, logInfo, logWarn } from '../loggerHelper';
import { clearDeepcallEmployeeCache, listDeepcallEmployees } from './employeeClient';
import {
  callLogIdOf,
  failStaleSyncRuns,
  finishSyncRun,
  startSyncRun,
  upsertCallLogs,
  upsertEmployees,
  upsertGroups,
  upsertRoles
} from './store';
import { persistDeepcallCallReport } from './persistReport';
import { DeepcallApiError, callDeepcall, isDeepcallConfigured } from './v2Client';

export const SYNC_RESOURCES = ['employees', 'groups', 'roles', 'call-logs'] as const;
export type SyncResource = (typeof SYNC_RESOURCES)[number];

export type SyncOptions = {
  /** call-logs only: window start/end (date or ISO). Default: last `days` days. */
  from?: string;
  to?: string;
  days?: number;
  /** call-logs only: hard cap on pages per run (100 rows each). */
  maxPages?: number;
  triggeredBy?: string | null;
};

export type SyncResult = {
  resource: SyncResource;
  runId: string;
  status: 'success' | 'failed';
  fetched: number;
  upserted: number;
  error?: string;
};

const PAGE_CAP = 50;
const CALL_LOG_PAGE_SIZE = 100;
const DEFAULT_CALL_LOG_MAX_PAGES = 100;

const running = new Set<SyncResource>();
export const isSyncRunning = (r: SyncResource): boolean => running.has(r);

const asObj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

// ───────────────────────── date helpers (Deepcall uses panel / IST time) ─────────────────────────

const IST_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

export const toDeepcallDateTime = (d: Date): string => {
  const p: Record<string, string> = {};
  for (const part of IST_FMT.formatToParts(d)) p[part.type] = part.value;
  const hour = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day} ${hour}:${p.minute}:${p.second}`;
};

/** "2026-12-16" → whole-day bound in IST; full ISO / datetime strings pass through as instants. */
export const parseSyncBound = (raw: string | undefined, edge: 'start' | 'end'): Date | null => {
  if (!raw) return null;
  const t = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const d = new Date(`${t}T${edge === 'start' ? '00:00:00' : '23:59:59'}+05:30`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec(t);
  const d = new Date(m ? `${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}+05:30` : t);
  return Number.isNaN(d.getTime()) ? null : d;
};

// ───────────────────────────── per-resource fetchers ─────────────────────────────

async function syncEmployees(): Promise<{ fetched: number; upserted: number }> {
  let fetched = 0;
  let upserted = 0;
  // deleted → inactive → active so an active record always wins for the same id.
  for (const status of ['deleted', 'inactive', 'active'] as const) {
    const res = await listDeepcallEmployees({ status, getAll: true });
    fetched += res.response.length;
    upserted += await upsertEmployees(res.response as Array<Record<string, unknown>>);
  }
  clearDeepcallEmployeeCache();
  return { fetched, upserted };
}

/** Group/list returns `response` as an object keyed by id (docs) — accept an array too. */
const groupRows = (response: unknown): Array<Record<string, unknown>> => {
  if (Array.isArray(response)) return response.filter((x): x is Record<string, unknown> => !!asObj(x));
  const obj = asObj(response);
  if (!obj) return [];
  const rows: Array<Record<string, unknown>> = [];
  for (const [key, value] of Object.entries(obj)) {
    const g = asObj(value);
    if (g) rows.push({ ...g, unique_id: g.unique_id ?? key });
  }
  return rows;
};

async function syncGroups(): Promise<{ fetched: number; upserted: number }> {
  const seen = new Map<number, Record<string, unknown>>();
  let totalPages = 1;
  for (let page = 1; page <= Math.min(totalPages, PAGE_CAP); page += 1) {
    const result = await callDeepcall('/api/v2/Group/list', page === 1 ? {} : { page });
    if (result.kind !== 'json') throw new DeepcallApiError('bad_response', 'Unexpected Group/list response');
    totalPages = Math.max(totalPages, num(result.json.totalPages, 1));
    const before = seen.size;
    for (const g of groupRows(result.json.response)) seen.set(num(g.unique_id, NaN), g);
    if (page > 1 && seen.size === before) break; // upstream ignores `page` — avoid a loop
  }
  seen.delete(NaN);
  const rows = [...seen.values()];
  return { fetched: rows.length, upserted: await upsertGroups(rows) };
}

async function syncRoles(): Promise<{ fetched: number; upserted: number }> {
  const seen = new Map<number, Record<string, unknown>>();
  let totalPages = 1;
  for (let page = 1; page <= Math.min(totalPages, PAGE_CAP); page += 1) {
    const result = await callDeepcall('/api/v2/role/list', { page, limit: 200 });
    if (result.kind !== 'json' || !Array.isArray(result.json.response)) {
      throw new DeepcallApiError('bad_response', 'Deepcall role/list response missing "response" array');
    }
    totalPages = Math.max(totalPages, num(result.json.totalPages, 1));
    const before = seen.size;
    for (const r of result.json.response as unknown[]) {
      const o = asObj(r);
      if (o) seen.set(num(o.unique_id, NaN), o);
    }
    if (page > 1 && seen.size === before) break;
  }
  seen.delete(NaN);
  const rows = [...seen.values()];
  return { fetched: rows.length, upserted: await upsertRoles(rows) };
}

async function syncCallLogs(opts: SyncOptions): Promise<{ fetched: number; upserted: number }> {
  const now = new Date();
  const days = Math.min(Math.max(Math.floor(num(opts.days, 2)), 1), 366);
  const end = parseSyncBound(opts.to, 'end') ?? now;
  const start = parseSyncBound(opts.from, 'start') ?? new Date(end.getTime() - days * 86_400_000);
  if (start.getTime() > end.getTime()) throw new Error('`from` must be before `to`');

  const maxPages = Math.min(Math.max(Math.floor(num(opts.maxPages, DEFAULT_CALL_LOG_MAX_PAGES)), 1), 1000);
  const filter = { dtGte: toDeepcallDateTime(start), dtLte: toDeepcallDateTime(end) };

  const seen = new Set<string>();
  let fetched = 0;
  let upserted = 0;
  let cursor: unknown[] = [];
  let page = 0;

  for (let i = 0; i < maxPages; i += 1) {
    const result = await callDeepcall('/api/v2/CallReport/list', {
      filter,
      sz: CALL_LOG_PAGE_SIZE,
      page,
      sAftr: cursor
    });
    if (result.kind !== 'json') throw new DeepcallApiError('bad_response', 'Unexpected CallReport/list response');
    const data = Array.isArray(result.json.data) ? (result.json.data as unknown[]) : [];
    if (data.length === 0) break;

    const fresh = data.filter((row) => {
      const id = callLogIdOf(row);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    fetched += data.length;
    // A page with nothing new means the cursor / page param is not advancing — stop, don't loop.
    if (fresh.length === 0) break;
    upserted += await upsertCallLogs(fresh);
    // Call logs also become calling-data reports so new DeepCall customers appear without a manual sync.
    for (const row of fresh) {
      try {
        const callId = callLogIdOf(row);
        const payload = row && typeof row === 'object' && !Array.isArray(row)
          ? { ...(row as Record<string, unknown>), callId: callId || (row as Record<string, unknown>).callId }
          : row;
        await persistDeepcallCallReport(payload);
      } catch (error) {
        logWarn('Deepcall call log was stored but not added to calling data', {
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }

    const total = num(result.json.cnt, 0);
    if (data.length < CALL_LOG_PAGE_SIZE || (total > 0 && seen.size >= total)) break;

    const next = result.json.next;
    if (Array.isArray(next) && next.length > 0) {
      cursor = next; // search-after pagination
    } else {
      page += 1; // offset pagination
    }
  }
  return { fetched, upserted };
}

// ───────────────────────────── public API ─────────────────────────────

export async function runSync(resource: SyncResource, opts: SyncOptions = {}): Promise<SyncResult> {
  if (!isDeepcallConfigured()) {
    throw new DeepcallApiError(
      'not_configured',
      'Deepcall credentials missing. Set DEEPCALL_USER_ID + DEEPCALL_TOKEN (or DEEPCALL_SSID).'
    );
  }
  if (running.has(resource)) {
    return { resource, runId: '', status: 'failed', fetched: 0, upserted: 0, error: 'Sync already running' };
  }
  running.add(resource);
  const params =
    resource === 'call-logs' ? { from: opts.from ?? null, to: opts.to ?? null, days: opts.days ?? null } : null;
  const runId = await startSyncRun(resource, params, opts.triggeredBy ?? null);
  try {
    const r =
      resource === 'employees'
        ? await syncEmployees()
        : resource === 'groups'
          ? await syncGroups()
          : resource === 'roles'
            ? await syncRoles()
            : await syncCallLogs(opts);
    await finishSyncRun(runId, { status: 'success', ...r });
    logInfo('Deepcall sync finished', { resource, runId, ...r });
    return { resource, runId, status: 'success', ...r };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishSyncRun(runId, { status: 'failed', fetched: 0, upserted: 0, error: message });
    logWarn('Deepcall sync failed', { resource, runId, message });
    return { resource, runId, status: 'failed', fetched: 0, upserted: 0, error: message };
  } finally {
    running.delete(resource);
  }
}

/** Resources run one after another (Deepcall rate-limits per account). */
export async function runSyncMany(resources: SyncResource[], opts: SyncOptions = {}): Promise<SyncResult[]> {
  const out: SyncResult[] = [];
  for (const r of resources) out.push(await runSync(r, opts));
  return out;
}

/** After a successful write through the gateway, refresh the matching local copy. */
export const syncResourceForSlug = (slug: string): SyncResource | null => {
  const group = slug.split('/')[0];
  if (group === 'employee') return 'employees';
  if (group === 'group') return 'groups';
  if (group === 'role') return 'roles';
  return null;
};

export const syncInBackground = (resource: SyncResource, opts: SyncOptions = {}): void => {
  void runSync(resource, opts).catch((error) => logError('Deepcall background sync failed', error));
};

// ───────────────────────────── scheduler ─────────────────────────────

/**
 * Periodic DeepCall sync. Default every 5 minutes when credentials exist.
 * Set DEEPCALL_SYNC_INTERVAL_MINUTES=0 to turn it off.
 * Call logs re-pull the last 2 days and are imported into dealer calling data.
 */
export function startDeepcallSyncScheduler(): void {
  void failStaleSyncRuns().catch(() => undefined);
  const raw = process.env.DEEPCALL_SYNC_INTERVAL_MINUTES;
  const minutes = raw == null || String(raw).trim() === '' ? 5 : Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  const intervalMs = Math.max(minutes, 1) * 60_000;

  const tick = (): void => {
    if (!isDeepcallConfigured()) return;
    void runSyncMany([...SYNC_RESOURCES], { triggeredBy: 'scheduler' }).catch((error) =>
      logError('Deepcall scheduled sync failed', error)
    );
  };
  setTimeout(tick, 15_000).unref();
  setInterval(tick, intervalMs).unref();
  logInfo('Deepcall sync scheduler enabled', { everyMinutes: minutes });
}
