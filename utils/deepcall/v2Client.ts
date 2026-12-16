import { getDeepcallAuthFields, getDeepcallConfig } from '../../config/deepcall';

/** Error carrying Deepcall's own error code (1000, 1014, 1015, …) for the caller to map. */
export class DeepcallApiError extends Error {
  readonly kind: 'not_configured' | 'upstream' | 'network' | 'timeout' | 'bad_response';
  readonly deepcallCode: number | null;
  readonly httpStatus: number | null;

  constructor(
    kind: DeepcallApiError['kind'],
    message: string,
    opts: { deepcallCode?: number | null; httpStatus?: number | null } = {}
  ) {
    super(message);
    this.name = 'DeepcallApiError';
    this.kind = kind;
    this.deepcallCode = opts.deepcallCode ?? null;
    this.httpStatus = opts.httpStatus ?? null;
  }
}

export type DeepcallCallResult =
  | { kind: 'json'; json: Record<string, unknown>; httpStatus: number }
  | { kind: 'binary'; httpStatus: number; contentType: string; contentDisposition: string | null; body: Buffer };

/** Keys the caller must never control — credentials are always injected from env. */
const AUTH_KEYS = new Set(['ssid', 'userId', 'userid', 'user_id', 'token']);

export const stripAuthKeys = (body: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    if (!AUTH_KEYS.has(k)) out[k] = v;
  }
  return out;
};

/** Never forward agent login / call passwords or tokens to a browser. */
const SECRET_KEYS = new Set(['password', 'call_pass', 'token', 'ssid']);

export const redactDeepcallSecrets = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map((v) => redactDeepcallSecrets(v)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.has(k)) continue;
      out[k] = redactDeepcallSecrets(v);
    }
    return out as T;
  }
  return value;
};

/**
 * Deepcall reports failures as 200 + { status: "error", code, message }.
 * `code` alone is not an error signal on success payloads, so require status:"error"
 * or a status-less body whose code is in Deepcall's 1000–1999 error range.
 */
const upstreamErrorOf = (json: Record<string, unknown>): { code: number | null; message: string } | null => {
  const code = json.code != null ? Number(json.code) : null;
  const isErrorStatus = json.status === 'error';
  const isBareErrorCode =
    json.status === undefined && code != null && Number.isFinite(code) && code >= 1000 && code < 2000;
  if (!isErrorStatus && !isBareErrorCode) return null;
  return {
    code: code != null && Number.isFinite(code) ? code : null,
    message: typeof json.message === 'string' ? json.message : 'Deepcall rejected the request'
  };
};

export const isDeepcallConfigured = (): boolean => getDeepcallAuthFields() != null;

/**
 * POST JSON to Deepcall. `path` is the full path including `/api/v2/...` (or `/api/v3/...`).
 * Credentials come from env. `auth: 'ctc'` uses the user_id/token field names of Click-to-Call.
 */
export async function callDeepcall(
  path: string,
  payload: Record<string, unknown> = {},
  opts: { auth?: 'v2' | 'ctc'; timeoutMs?: number } = {}
): Promise<DeepcallCallResult> {
  const cfg = getDeepcallConfig();
  const auth = getDeepcallAuthFields(cfg);
  if (!auth) {
    throw new DeepcallApiError(
      'not_configured',
      'Deepcall credentials missing. Set DEEPCALL_USER_ID + DEEPCALL_TOKEN (or DEEPCALL_SSID).'
    );
  }

  let authFields: Record<string, string> = auth;
  if (opts.auth === 'ctc') {
    if (!cfg.userId || !cfg.token) {
      throw new DeepcallApiError(
        'not_configured',
        'Click-to-Call needs DEEPCALL_USER_ID + DEEPCALL_TOKEN (ssid is not supported).'
      );
    }
    authFields = { user_id: cfg.userId, token: cfg.token };
  }

  const body = { ...stripAuthKeys(payload), ...authFields };
  const timeoutMs = opts.timeoutMs ?? cfg.timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (error) {
    clearTimeout(timer);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new DeepcallApiError('timeout', `Deepcall request timed out after ${timeoutMs}ms`);
    }
    throw new DeepcallApiError(
      'network',
      `Deepcall request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  try {
    const contentType = res.headers.get('content-type') || '';
    if (!/json/i.test(contentType) && res.ok && contentType) {
      // PDF / CSV / audio downloads.
      const buf = Buffer.from(await res.arrayBuffer());
      return {
        kind: 'binary',
        httpStatus: res.status,
        contentType,
        contentDisposition: res.headers.get('content-disposition'),
        body: buf
      };
    }

    let json: Record<string, unknown>;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      throw new DeepcallApiError('bad_response', 'Deepcall returned a non-JSON response', {
        httpStatus: res.status
      });
    }

    const err = upstreamErrorOf(json);
    if (err) {
      throw new DeepcallApiError('upstream', err.message, {
        deepcallCode: err.code,
        httpStatus: res.status
      });
    }
    return { kind: 'json', json, httpStatus: res.status };
  } finally {
    clearTimeout(timer);
  }
}
