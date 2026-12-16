import type { NextFunction, Request, Response } from 'express';
import { logInfo } from '../utils/loggerHelper';
import { requireAnyAccess } from '../utils/userAccess';
import {
  DEEPCALL_V2_ENDPOINTS,
  findDeepcallEndpoint
} from '../utils/deepcall/v2Registry';
import {
  DeepcallApiError,
  callDeepcall,
  isDeepcallConfigured,
  redactDeepcallSecrets,
  stripAuthKeys
} from '../utils/deepcall/v2Client';
import { logDeepcallApi, upsertCallLogs } from '../utils/deepcall/store';
import { syncInBackground, syncResourceForSlug } from '../utils/deepcall/sync';
import { handleDeepcallError, sendError } from './deepcallController';

const readGuard = requireAnyAccess(['admin', 'hr', 'calling_reports']);
const writeGuard = requireAnyAccess(['admin']);

const actorOf = (req: Request): { id: string | null; role: string | null } => {
  const a = (req.user ?? req.dealer ?? req.visitor) as { id?: unknown; role?: unknown } | undefined;
  return { id: a?.id == null ? null : String(a.id), role: a?.role == null ? null : String(a.role) };
};

/** GET /api/deepcall/v2 — catalog of every proxied Deepcall V2.0 endpoint. */
export const listCatalog = (_req: Request, res: Response): void => {
  res.status(200).json({
    success: true,
    data: {
      configured: isDeepcallConfigured(),
      endpoints: DEEPCALL_V2_ENDPOINTS.map((ep) => ({
        slug: ep.slug,
        group: ep.group,
        title: ep.title,
        access: ep.access,
        binary: ep.binary === true,
        url: `/api/deepcall/v2/${ep.slug}`,
        upstream: ep.path
      }))
    }
  });
};

const proxy = async (req: Request, res: Response, slug: string): Promise<void> => {
  const ep = DEEPCALL_V2_ENDPOINTS.find((x) => x.slug === slug);
  if (!ep) {
    sendError(res, 404, 'DC_404', 'Unknown Deepcall endpoint');
    return;
  }
  const body = req.body;
  if (body != null && (typeof body !== 'object' || Array.isArray(body))) {
    sendError(res, 400, 'VAL_001', 'Request body must be a JSON object');
    return;
  }

  const actor = actorOf(req);
  const started = Date.now();
  const requestBody = stripAuthKeys((body ?? {}) as Record<string, unknown>);
  try {
    const result = await callDeepcall(ep.path, (body ?? {}) as Record<string, unknown>);
    if (ep.access === 'write') {
      logInfo('Deepcall write call', { slug: ep.slug, actorId: actor.id, actorRole: actor.role });
    }

    // Persist what we learned so the database stays the system of record.
    if (result.kind === 'json') {
      if (ep.slug === 'call-report/list' && Array.isArray(result.json.data)) {
        void upsertCallLogs(result.json.data as unknown[]).catch(() => undefined);
      }
      const resource = ep.access === 'write' ? syncResourceForSlug(ep.slug) : null;
      if (resource) syncInBackground(resource, { triggeredBy: `gateway:${ep.slug}` });
    }

    // Reads are high-volume and already live in Deepcall; audit writes and exports only.
    if (ep.access === 'write' || ep.binary) {
      void logDeepcallApi({
        slug: ep.slug,
        actorId: actor.id,
        actorRole: actor.role,
        success: true,
        httpStatus: result.httpStatus,
        durationMs: Date.now() - started,
        request: requestBody,
        response: result.kind === 'json' ? result.json : { binary: true, contentType: result.contentType }
      });
    }

    if (result.kind === 'binary') {
      res.status(200);
      res.setHeader('Content-Type', result.contentType);
      if (result.contentDisposition) res.setHeader('Content-Disposition', result.contentDisposition);
      res.send(result.body);
      return;
    }
    res.status(200).json({ success: true, data: redactDeepcallSecrets(result.json) });
  } catch (error) {
    if (ep.access === 'write' || ep.binary) {
      void logDeepcallApi({
        slug: ep.slug,
        actorId: actor.id,
        actorRole: actor.role,
        success: false,
        httpStatus: error instanceof DeepcallApiError ? error.httpStatus : null,
        deepcallCode: error instanceof DeepcallApiError ? error.deepcallCode : null,
        durationMs: Date.now() - started,
        request: requestBody,
        error: error instanceof Error ? error.message : String(error)
      });
    }
    handleDeepcallError(res, error, ep.slug);
  }
};

/**
 * POST /api/deepcall/v2/:group/:action
 * Authorization depends on the endpoint: read → admin|hr|calling_reports, write → admin.
 * Unknown endpoints 404 before any auth decision leaks anything.
 */
export const gateway = (req: Request, res: Response, next: NextFunction): void => {
  const ep = findDeepcallEndpoint(String(req.params.group), String(req.params.action));
  if (!ep) {
    sendError(res, 404, 'DC_404', 'Unknown Deepcall endpoint. GET /api/deepcall/v2 lists them.');
    return;
  }
  const guard = ep.access === 'write' ? writeGuard : readGuard;
  guard(req, res, (err?: unknown) => {
    if (err) {
      next(err);
      return;
    }
    void proxy(req, res, ep.slug);
  });
};

// ───────────────────────── Click to Call (API v3) ─────────────────────────

const digits = (v: unknown): string => String(v ?? '').replace(/[^\d]/g, '');
const isPhone = (d: string): boolean => d.length >= 10 && d.length <= 12;

const intInRange = (v: unknown, min: number, max: number): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

const ENUMS: Record<string, readonly string[]> = {
  sticky: ['yes', 'no'],
  stickyTimeType: ['min', 'hour', 'day', 'month', 'permanent'],
  stickyAgentBusy: ['retrySame', 'retryNewSticky', 'retryTemp'],
  sticky_level: ['cli', 'group', 'cli_group', '*'],
  webLogin: ['yes', 'no', 'na'],
  callLogin: ['yes', 'no', 'na'],
  mode: ['live', 'developer', 'Live']
};

/** Optional integer params and their allowed ranges (from the Deepcall CTC doc). */
const INT_PARAMS: Record<string, [number, number]> = {
  customerRingTime: [0, 600],
  agentRingTime: [0, 600],
  customerRetryCount: [0, 3],
  agentRetryCount: [0, 3],
  stickyTimeValue: [0, 100_000],
  sticky_groupId: [0, 2_147_483_647],
  queueTimeout: [0, 3600],
  callFlow_id: [0, 2_147_483_647],
  timeLimit: [0, 86_400]
};

const PASSTHROUGH_STRINGS = ['customerCLI', 'agentCLI', 'ringTone', 'timeLimtAlert', 'sticky_cli'] as const;

type CtcOk = { ok: true; payload: Record<string, unknown> };
type CtcBad = { ok: false; message: string };

export const buildClickToCallPayload = (src: Record<string, unknown>): CtcOk | CtcBad => {
  const callFirst = String(src.callFirst ?? '').trim().toLowerCase();
  if (callFirst !== 'customer' && callFirst !== 'agent') {
    return { ok: false, message: 'callFirst must be "customer" or "agent"' };
  }

  const customer = digits(src.customer);
  if (!isPhone(customer)) {
    return { ok: false, message: 'customer must be a single 10–12 digit phone number' };
  }

  const agentType = String(src.agentType ?? '').trim();
  const payload: Record<string, unknown> = { callFirst, customer, agentType };

  if (agentType === 'agent_number') {
    const n = digits(src.agent_number);
    if (!isPhone(n)) return { ok: false, message: 'agent_number must be a single 10–12 digit phone number' };
    payload.agent_number = n;
  } else if (agentType === 'agent_id') {
    const id = intInRange(src.agent_id, 1, 2_147_483_647);
    if (id == null) return { ok: false, message: 'agent_id must be a positive integer' };
    payload.agent_id = id;
  } else if (agentType === 'group_id') {
    const id = intInRange(src.group_id, 1, 2_147_483_647);
    if (id == null) return { ok: false, message: 'group_id must be a positive integer' };
    payload.group_id = id;
  } else {
    return { ok: false, message: 'agentType must be agent_number, agent_id or group_id' };
  }

  for (const [key, [min, max]] of Object.entries(INT_PARAMS)) {
    if (src[key] == null || src[key] === '') continue;
    const n = intInRange(src[key], min, max);
    if (n == null) return { ok: false, message: `${key} must be an integer between ${min} and ${max}` };
    payload[key] = n;
  }
  for (const [key, allowed] of Object.entries(ENUMS)) {
    if (src[key] == null || src[key] === '') continue;
    const v = String(src[key]).trim();
    if (!allowed.includes(v)) return { ok: false, message: `${key} must be one of: ${allowed.join(', ')}` };
    payload[key] = key === 'mode' ? v.toLowerCase() : v;
  }
  for (const key of PASSTHROUGH_STRINGS) {
    if (src[key] == null || src[key] === '') continue;
    const v = String(src[key]).trim();
    if (v.length > 128 || /[\r\n]/.test(v)) return { ok: false, message: `${key} is invalid` };
    payload[key] = v;
  }
  if (src.timeLimitHangup != null && src.timeLimitHangup !== '') {
    payload.timeLimitHangup = src.timeLimitHangup === true || src.timeLimitHangup === 'true';
  }
  return { ok: true, payload };
};

/**
 * POST /api/deepcall/click-to-call — Deepcall Click-to-Call v3.
 * Validates and whitelists parameters; credentials are injected server-side.
 * Pass `"mode": "developer"` to validate against Deepcall without placing a call.
 */
export const clickToCall = async (req: Request, res: Response): Promise<void> => {
  const built = buildClickToCallPayload((req.body ?? {}) as Record<string, unknown>);
  if (!built.ok) {
    sendError(res, 400, 'VAL_001', built.message);
    return;
  }

  const actor = actorOf(req);
  const started = Date.now();
  try {
    const result = await callDeepcall('/api/v3/clickToCall/para', built.payload, { auth: 'ctc' });
    if (result.kind !== 'json') {
      throw new DeepcallApiError('bad_response', 'Unexpected Click-to-Call response', {
        httpStatus: result.httpStatus
      });
    }
    const callId = result.json.callid == null ? null : String(result.json.callid);
    logInfo('Deepcall click-to-call', {
      actorId: actor.id,
      actorRole: actor.role,
      callId,
      mode: built.payload.mode ?? 'live'
    });
    void logDeepcallApi({
      slug: 'click-to-call',
      actorId: actor.id,
      actorRole: actor.role,
      success: true,
      httpStatus: result.httpStatus,
      durationMs: Date.now() - started,
      callId,
      request: built.payload,
      response: result.json
    });
    res.status(200).json({
      success: true,
      data: { callId: result.json.callid ?? null, mode: built.payload.mode ?? 'live', raw: result.json }
    });
  } catch (error) {
    void logDeepcallApi({
      slug: 'click-to-call',
      actorId: actor.id,
      actorRole: actor.role,
      success: false,
      httpStatus: error instanceof DeepcallApiError ? error.httpStatus : null,
      deepcallCode: error instanceof DeepcallApiError ? error.deepcallCode : null,
      durationMs: Date.now() - started,
      request: built.payload,
      error: error instanceof Error ? error.message : String(error)
    });
    // Deepcall CTC 15xx (other than 1501 connection) are caller-input problems → 400.
    if (
      error instanceof DeepcallApiError &&
      error.kind === 'upstream' &&
      error.deepcallCode != null &&
      error.deepcallCode >= 1502 &&
      error.deepcallCode < 1600
    ) {
      sendError(res, 400, 'DC_CTC', error.message, { deepcallCode: error.deepcallCode });
      return;
    }
    handleDeepcallError(res, error, 'click-to-call');
  }
};
