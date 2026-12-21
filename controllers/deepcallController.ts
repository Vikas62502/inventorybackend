import type { Request, Response } from 'express';
import { Op, QueryTypes, type WhereOptions } from 'sequelize';
import sequelize from '../config/database';
import DeepcallCallReport from '../models/DeepcallCallReport';
import CallingLead from '../models/CallingLead';
import DealerLeadAssignment from '../models/DealerLeadAssignment';
import { logError } from '../utils/loggerHelper';
import { canAccessSection, hasAdminPanelAccess } from '../utils/userAccess';
import { deepcallCallAtIso, deepcallCallDuration } from '../utils/deepcall/callDetails';
import { fillMissingDeepcallRecordings, recordingsFromDeepcallPayload } from '../utils/deepcall/recordingLookup';
import { redactDeepcallSecrets } from '../utils/deepcall/v2Client';
import {
  DeepcallApiError,
  clearDeepcallEmployeeCache,
  getDeepcallEmployeeMap,
  isDeepcallConfigured,
  listDeepcallEmployees,
  toAgentSummary,
  type DeepcallEmployee,
  type DeepcallEmployeeListParams
} from '../utils/deepcall/employeeClient';

export const sendError = (res: Response, status: number, code: string, message: string, extra?: object): void => {
  res.status(status).json({ success: false, error: { code, message, ...(extra ?? {}) } });
};

/** Map client errors to HTTP. Deepcall 1014/1015/1000 are upstream problems, not caller auth. */
export const handleDeepcallError = (res: Response, error: unknown, context: string): void => {
  if (error instanceof DeepcallApiError) {
    if (error.kind === 'not_configured') {
      sendError(res, 503, 'DC_001', error.message);
      return;
    }
    if (error.kind === 'timeout') {
      sendError(res, 504, 'DC_002', error.message);
      return;
    }
    if (error.kind === 'upstream') {
      const code = error.deepcallCode;
      sendError(res, code === 1000 ? 400 : 502, 'DC_003', error.message, { deepcallCode: code });
      return;
    }
    sendError(res, 502, 'DC_004', error.message);
    return;
  }
  logError(`Deepcall ${context} failed`, error instanceof Error ? error : new Error(String(error)));
  sendError(res, 500, 'SYS_001', `Deepcall ${context} failed`);
};

/** Never forward agent login/call passwords to the browser. */
const stripSecrets = (emp: DeepcallEmployee): Omit<DeepcallEmployee, 'password' | 'call_pass'> => {
  const { password: _p, call_pass: _c, ...rest } = emp;
  return redactDeepcallSecrets(rest);
};

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

const posInt = (v: unknown, fallback: number, max: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), max);
};

const flag = (v: unknown): boolean => v === true || v === 'true' || v === '1' || v === 1;

const lastTenDigits = (value: unknown): string => String(value ?? '').replace(/\D/g, '').slice(-10);

type DeepcallLeadMatch = {
  customerName: string | null;
  leadSource: string | null;
  nextFollowUpAt: string | null;
  followUpStage: number | null;
};

const listDeepcallFollowUpLastTens = async (): Promise<string[]> => {
  const rows = (await sequelize.query(
    `SELECT DISTINCT right(regexp_replace(COALESCE(l."mobileNormalized", ''), '\\D', '', 'g'), 10) AS last
     FROM calling_leads l
     JOIN LATERAL (
       SELECT "nextFollowUpAt"
       FROM dealer_lead_assignments
       WHERE "leadId" = l.id
       ORDER BY "assignedAt" DESC, "createdAt" DESC
       LIMIT 1
     ) a ON true
     WHERE a."nextFollowUpAt" IS NOT NULL
       AND length(right(regexp_replace(COALESCE(l."mobileNormalized", ''), '\\D', '', 'g'), 10)) = 10`,
    { type: QueryTypes.SELECT }
  )) as Array<{ last?: string }>;
  return rows.map((row) => String(row.last || '')).filter((value) => value.length === 10);
};

const loadDeepcallLeadMatches = async (numbers: Array<string | null | undefined>): Promise<Map<string, DeepcallLeadMatch>> => {
  const matches = new Map<string, DeepcallLeadMatch>();
  const lasts = Array.from(new Set(numbers.map(lastTenDigits).filter((value) => value.length === 10)));
  if (!lasts.length) return matches;

  const leads = await CallingLead.findAll({
    where: {
      [Op.or]: lasts.flatMap((last) => [
        { mobileNormalized: last },
        { mobileNormalized: { [Op.like]: `%${last}` } }
      ])
    },
    attributes: ['id', 'name', 'mobileNormalized', 'leadSource']
  });
  if (!leads.length) return matches;

  const leadIds = leads.map((lead) => lead.id);
  const assignments = await DealerLeadAssignment.findAll({
    where: { leadId: { [Op.in]: leadIds } },
    attributes: ['leadId', 'nextFollowUpAt', 'followUpStage', 'assignedAt', 'createdAt'],
    order: [
      ['assignedAt', 'DESC'],
      ['createdAt', 'DESC']
    ]
  });
  const followUpByLead = new Map<string, DealerLeadAssignment>();
  for (const assignment of assignments) {
    if (!followUpByLead.has(assignment.leadId)) followUpByLead.set(assignment.leadId, assignment);
  }

  for (const lead of leads) {
    const key = lastTenDigits(lead.mobileNormalized);
    if (!key || matches.has(key)) continue;
    const assignment = followUpByLead.get(lead.id);
    const followUpAt = assignment?.nextFollowUpAt ? new Date(assignment.nextFollowUpAt) : null;
    matches.set(key, {
      customerName: lead.name || null,
      leadSource: lead.leadSource || null,
      nextFollowUpAt: followUpAt && !Number.isNaN(followUpAt.getTime()) ? followUpAt.toISOString() : null,
      followUpStage: assignment?.followUpStage ?? null
    });
  }
  return matches;
};

const parseEmployeeParams = (src: Record<string, unknown>): { ok: true; value: DeepcallEmployeeListParams } | { ok: false; message: string } => {
  const value: DeepcallEmployeeListParams = {};
  const status = str(src.status);
  if (status) {
    if (!['active', 'inactive', 'deleted'].includes(status)) {
      return { ok: false, message: 'status must be active, inactive or deleted' };
    }
    value.status = status as DeepcallEmployeeListParams['status'];
  }
  const agentid = str(src.agentid) ?? (typeof src.agentid === 'number' ? String(src.agentid) : undefined);
  if (agentid) value.agentid = agentid;
  const groupid = str(src.groupid) ?? (typeof src.groupid === 'number' ? String(src.groupid) : undefined);
  if (groupid) value.groupid = groupid;
  if (src.page != null) value.page = posInt(src.page, 1, 100_000);
  if (src.limit != null) value.limit = posInt(src.limit, 10, 500);
  if (flag(src.getAll)) value.getAll = true;
  if (flag(src.quick)) value.quick = true;

  let search = src.search_params ?? src.searchParams;
  if (typeof search === 'string' && search.trim()) {
    try {
      search = JSON.parse(search);
    } catch {
      return { ok: false, message: 'search_params must be valid JSON' };
    }
  }
  if (search != null) {
    if (typeof search !== 'object' || Array.isArray(search)) {
      return { ok: false, message: 'search_params must be an object' };
    }
    value.search_params = search as Record<string, unknown>;
  }
  return { ok: true, value };
};

/**
 * GET|POST /api/deepcall/employees — Deepcall Employee/List proxy (passwords stripped).
 * Query (GET) or body (POST): agentid, status, search_params, page, limit, getAll, groupid, quick.
 */
export const listEmployees = async (req: Request, res: Response): Promise<void> => {
  const src = (req.method === 'GET' ? req.query : req.body) as Record<string, unknown>;
  const parsed = parseEmployeeParams(src || {});
  if (!parsed.ok) {
    sendError(res, 400, 'VAL_001', parsed.message);
    return;
  }
  try {
    const result = await listDeepcallEmployees(parsed.value);
    res.status(200).json({
      success: true,
      data: {
        employees: result.response.map(stripSecrets),
        agtLimit: result.agtLimit,
        pagination: {
          currentPage: result.currentPage,
          totalPages: result.totalPages,
          totalRecords: result.totalRecords
        }
      }
    });
  } catch (error) {
    handleDeepcallError(res, error, 'employee list');
  }
};

/** POST /api/deepcall/employees/refresh — drop the report-enrichment cache and reload from Deepcall. */
export const refreshEmployeeCache = async (_req: Request, res: Response): Promise<void> => {
  try {
    clearDeepcallEmployeeCache();
    const map = await getDeepcallEmployeeMap({ force: true });
    res.status(200).json({ success: true, data: { employeesCached: map.size } });
  } catch (error) {
    handleDeepcallError(res, error, 'employee refresh');
  }
};

/** Best-effort employee map: reports must still load when Deepcall is down or unconfigured. */
const loadAgentMapSafe = async (): Promise<{
  map: Map<number, DeepcallEmployee>;
  enriched: boolean;
  warning?: string;
}> => {
  if (!isDeepcallConfigured()) {
    return { map: new Map(), enriched: false, warning: 'Deepcall credentials not configured' };
  }
  try {
    return { map: await getDeepcallEmployeeMap(), enriched: true };
  } catch (error) {
    return {
      map: new Map(),
      enriched: false,
      warning: error instanceof Error ? error.message : 'Deepcall employee lookup failed'
    };
  }
};

const asIntArray = (v: unknown): number[] =>
  Array.isArray(v) ? v.map((x) => Number(x)).filter((n) => Number.isFinite(n)) : [];

/** Parse a YYYY-MM-DD or ISO date; date-only `to` includes the whole day. */
const parseRangeDate = (v: unknown, endOfDay: boolean): Date | null => {
  const s = str(v);
  if (!s) return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(dateOnly ? `${s}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z` : s);
  return Number.isNaN(d.getTime()) ? null : d;
};

const buildReportWhere = (
  q: Record<string, unknown>
): { ok: true; where: WhereOptions } | { ok: false; message: string } => {
  const and: WhereOptions[] = [];

  const cType = str(q.cType);
  if (cType) and.push({ cType: cType.toUpperCase() });

  if (q.callStatus != null && q.callStatus !== '') {
    const n = Number(q.callStatus);
    if (!Number.isInteger(n)) return { ok: false, message: 'callStatus must be an integer' };
    and.push({ callStatus: n });
  }
  if (q.masterAgent != null && q.masterAgent !== '') {
    const n = Number(q.masterAgent);
    if (!Number.isInteger(n)) return { ok: false, message: 'masterAgent must be an integer' };
    and.push({ masterAgent: n });
  }
  if (q.dealerId != null && q.dealerId !== '') {
    const dealerId = String(q.dealerId).trim();
    if (!dealerId) return { ok: false, message: 'dealerId is required' };
    and.push(
      sequelize.literal(`"master_agent" IN (
        SELECT agent_id FROM deepcall_agent_dealers WHERE dealer_id = ${sequelize.escape(dealerId)}
      )`)
    );
  }
  const number = str(q.cNumber) ?? str(q.search);
  if (number) {
    const digits = number.replace(/[^\d]/g, '');
    if (digits) and.push({ cNumber: { [Op.like]: `%${digits}%` } });
  }
  const from = parseRangeDate(q.from, false);
  const to = parseRangeDate(q.to, true);
  if (q.from && !from) return { ok: false, message: 'from must be YYYY-MM-DD or ISO date' };
  if (q.to && !to) return { ok: false, message: 'to must be YYYY-MM-DD or ISO date' };
  if (from) and.push({ receivedAt: { [Op.gte]: from } });
  if (to) and.push({ receivedAt: { [Op.lte]: to } });

  return { ok: true, where: and.length ? { [Op.and]: and } : {} };
};

/**
 * GET /api/deepcall/reports — stored push reports (deepcall_call_reports) with the
 * answering agent resolved from the Deepcall Employee list (masterAgent = employee unique_id).
 * Filters: cType, callStatus, masterAgent, cNumber|search, from, to; page, limit; includePayload=true.
 */
export const listReports = async (req: Request, res: Response): Promise<void> => {
  const q = req.query as Record<string, unknown>;
  const built = buildReportWhere(q);
  if (!built.ok) {
    sendError(res, 400, 'VAL_001', built.message);
    return;
  }
  const page = posInt(q.page, 1, 100_000);
  const limit = posInt(q.limit, 20, 200);
  const includePayload = flag(q.includePayload);
  const followUpOnly = flag(q.followUp) || flag(q.follow_up);

  try {
    let where: WhereOptions = built.where;
    if (followUpOnly) {
      const lasts = await listDeepcallFollowUpLastTens();
      if (!lasts.length) {
        res.status(200).json({
          success: true,
          data: {
            reports: [],
            pagination: { page, limit, total: 0, totalPages: 0 },
            agentsEnriched: false
          }
        });
        return;
      }
      where = {
        [Op.and]: [
          built.where,
          sequelize.where(
            sequelize.fn(
              'right',
              sequelize.fn('regexp_replace', sequelize.col('c_number'), '[^0-9]', '', 'g'),
              10
            ),
            { [Op.in]: lasts }
          )
        ]
      };
    }
    const [{ rows, count }, agents] = await Promise.all([
      DeepcallCallReport.findAndCountAll({
        where,
        order: [['receivedAt', 'DESC']],
        limit,
        offset: (page - 1) * limit
      }),
      loadAgentMapSafe()
    ]);
    const leadMatches = await loadDeepcallLeadMatches(rows.map((row) => row.cNumber)).catch(
      () => new Map<string, DeepcallLeadMatch>()
    );

    const data = rows.map((row) => {
      const plain = row.get({ plain: true }) as DeepcallCallReport;
      const payload = (plain.payload ?? {}) as Record<string, unknown>;
      const aH = asIntArray(payload.aH);
      const lead = leadMatches.get(lastTenDigits(plain.cNumber));
      return {
        id: plain.id,
        callId: plain.callId,
        callStatus: plain.callStatus,
        cType: plain.cType,
        did: plain.did,
        campId: plain.campId,
        cNumber: plain.cNumber,
        customerName: lead?.customerName ?? null,
        leadSource: lead?.leadSource || 'deepcall',
        nextFollowUpAt: lead?.nextFollowUpAt ?? null,
        followUpStage: lead?.followUpStage ?? null,
        masterAgent: plain.masterAgent,
        agent: toAgentSummary(plain.masterAgent != null ? agents.map.get(plain.masterAgent) : null),
        agentsCalled: aH.map((id) => ({
          agentId: id,
          name: agents.map.get(id)?.name ?? null
        })),
        firstAttended: plain.firstAttended,
        talkDuration: plain.talkDuration,
        lastFirstDuration: plain.lastFirstDuration,
        callDuration: deepcallCallDuration(
          plain.talkDuration,
          plain.lastFirstDuration,
          Number.isFinite(Number(payload.callFlowDuration)) ? Math.max(0, Math.floor(Number(payload.callFlowDuration))) : null
        ),
        callTime: typeof payload.callTime === 'string' ? payload.callTime : null,
        callAt: deepcallCallAtIso(payload.callTime, plain.receivedAt),
        ivrSTime: plain.ivrSTime,
        ivrETime: plain.ivrETime,
        exitCode: plain.exitCode,
        recordings: recordingsFromDeepcallPayload(payload),
        recordingUrl: recordingsFromDeepcallPayload(payload)[0]?.url ?? null,
        recording_url: recordingsFromDeepcallPayload(payload)[0]?.url ?? null,
        deepcallCallId: plain.callId,
        deepcall_call_id: plain.callId,
        receivedAt: plain.receivedAt,
        ...(includePayload ? { payload } : {})
      };
    });

    await fillMissingDeepcallRecordings(data);

    res.status(200).json({
      success: true,
      data: {
        reports: data,
        pagination: { page, limit, total: count, totalPages: Math.ceil(count / limit) },
        agentsEnriched: agents.enriched,
        ...(agents.warning ? { agentsWarning: agents.warning } : {})
      }
    });
  } catch (error) {
    logError('Deepcall reports list failed', error instanceof Error ? error : new Error(String(error)));
    sendError(res, 500, 'SYS_001', 'Failed to load Deepcall reports');
  }
};

/** GET /api/deepcall/reports/summary — per-agent call counts + talk time, named from the Employee list. */
const roleAllowsAnyRecording = (req: Request): boolean => {
  if (hasAdminPanelAccess(req)) return true;
  const userLike = {
    role: req.user?.role ?? req.dealer?.role ?? req.visitor?.role,
    access: (req.user as { access?: unknown } | undefined)?.access ?? (req.dealer as { access?: unknown } | undefined)?.access ?? (req.visitor as { access?: unknown } | undefined)?.access,
    permissions:
      (req.user as { permissions?: unknown } | undefined)?.permissions ??
      (req.dealer as { permissions?: unknown } | undefined)?.permissions ??
      (req.visitor as { permissions?: unknown } | undefined)?.permissions,
    username: req.user?.username ?? req.dealer?.username ?? req.visitor?.username
  };
  return (
    canAccessSection(userLike, 'admin') ||
    canAccessSection(userLike, 'hr') ||
    canAccessSection(userLike, 'calling_reports')
  );
};

/** GET /api/deepcall/recordings/stream?callId=&index= — audio bytes for the web app and the APK. */
export const streamDeepcallRecording = async (req: Request, res: Response): Promise<void> => {
  const callId = String(req.query.callId || req.query.call_id || '').trim();
  const index = Math.max(0, Math.floor(Number(req.query.index || 0)) || 0);
  if (!callId) {
    sendError(res, 400, 'VAL_001', 'callId is required');
    return;
  }

  try {
    const report = await DeepcallCallReport.findOne({ where: { callId } });
    if (!report) {
      sendError(res, 404, 'DC_404', 'Recording not found');
      return;
    }
    const payload = (report.payload ?? {}) as Record<string, unknown>;
    const { lookupDeepcallRecordings } = await import('../utils/deepcall/recordingLookup');
    let recordings = recordingsFromDeepcallPayload(payload);
    if (!recordings.length) {
      recordings = await lookupDeepcallRecordings(callId);
    }
    const recording = recordings[index];
    if (!recording) {
      sendError(res, 404, 'DC_404', 'Recording not found');
      return;
    }

    if (!roleAllowsAnyRecording(req)) {
      const dealerId = String(req.dealer?.id || '').trim();
      const last = lastTenDigits(report.cNumber);
      if (!dealerId || last.length !== 10) {
        sendError(res, 403, 'AUTH_004', 'Recording is not available for this account');
        return;
      }
      const assigned = (await sequelize.query(
        `SELECT 1
         FROM dealer_lead_assignments dla
         JOIN calling_leads cl ON cl.id = dla."leadId"
         WHERE dla."dealerId" = :dealerId
           AND right(regexp_replace(COALESCE(cl."mobileNormalized", cl.mobile, ''), '[^0-9]', '', 'g'), 10) = :last
         LIMIT 1`,
        { replacements: { dealerId, last }, type: QueryTypes.SELECT }
      )) as unknown[];
      if (!assigned.length) {
        sendError(res, 403, 'AUTH_004', 'Recording is not available for this account');
        return;
      }
    }

    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const upstream = await fetch(recording.url, {
      headers: range ? { Range: range } : undefined
    });
    if (!upstream.ok && upstream.status !== 206) {
      sendError(res, 502, 'DC_003', 'DeepCall did not return the recording');
      return;
    }
    const upstreamType = String(upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const path = recording.url.toLowerCase();
    const contentType = path.includes('.wav') || path.includes('/wav/')
      ? 'audio/wav'
      : path.includes('.ogg') || path.includes('/ogg/')
        ? 'audio/ogg'
        : path.includes('.mp3') || path.includes('/mp3/') || upstreamType.startsWith('audio/')
          ? (upstreamType.startsWith('audio/') ? upstreamType : 'audio/mpeg')
          : 'audio/mpeg';
    res.status(upstream.status === 206 ? 206 : 200);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=60');
    const length = upstream.headers.get('content-length');
    const contentRange = upstream.headers.get('content-range');
    if (length) res.setHeader('Content-Length', length);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const body = Buffer.from(await upstream.arrayBuffer());
    res.send(body);
  } catch (error) {
    logError('Deepcall recording stream failed', error instanceof Error ? error : new Error(String(error)));
    sendError(res, 500, 'SYS_001', 'Failed to load recording');
  }
};

export const reportsSummary = async (req: Request, res: Response): Promise<void> => {
  const q = req.query as Record<string, unknown>;
  const from = parseRangeDate(q.from, false);
  const to = parseRangeDate(q.to, true);
  if ((q.from && !from) || (q.to && !to)) {
    sendError(res, 400, 'VAL_001', 'from/to must be YYYY-MM-DD or ISO date');
    return;
  }
  const cType = str(q.cType)?.toUpperCase();

  const conds: string[] = [];
  const repl: Record<string, unknown> = {};
  if (from) {
    conds.push('received_at >= :from');
    repl.from = from;
  }
  if (to) {
    conds.push('received_at <= :to');
    repl.to = to;
  }
  if (cType) {
    conds.push('c_type = :cType');
    repl.cType = cType;
  }
  const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

  try {
    const [rows, agents] = await Promise.all([
      sequelize.query<{
        master_agent: number | null;
        total_calls: string;
        connected_calls: string;
        talk_seconds: string;
      }>(
        `SELECT master_agent,
                COUNT(*)::text AS total_calls,
                COUNT(*) FILTER (WHERE COALESCE(talk_duration, 0) > 0)::text AS connected_calls,
                COALESCE(SUM(talk_duration), 0)::text AS talk_seconds
           FROM deepcall_call_reports
           ${whereSql}
          GROUP BY master_agent
          ORDER BY COUNT(*) DESC`,
        { replacements: repl, type: QueryTypes.SELECT }
      ),
      loadAgentMapSafe()
    ]);

    const summary = rows.map((r) => {
      const total = Number(r.total_calls);
      const talk = Number(r.talk_seconds);
      const connected = Number(r.connected_calls);
      return {
        masterAgent: r.master_agent,
        agent: toAgentSummary(r.master_agent != null ? agents.map.get(r.master_agent) : null),
        totalCalls: total,
        connectedCalls: connected,
        talkSeconds: talk,
        avgTalkSeconds: connected > 0 ? Math.round(talk / connected) : 0
      };
    });

    res.status(200).json({
      success: true,
      data: {
        agents: summary,
        agentsEnriched: agents.enriched,
        ...(agents.warning ? { agentsWarning: agents.warning } : {})
      }
    });
  } catch (error) {
    logError('Deepcall reports summary failed', error instanceof Error ? error : new Error(String(error)));
    sendError(res, 500, 'SYS_001', 'Failed to build Deepcall summary');
  }
};
