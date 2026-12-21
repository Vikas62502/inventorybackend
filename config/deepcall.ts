/**
 * Deepcall (Sarv) API configuration. Secrets stay server-side — never log or return them.
 *
 * Auth (per Deepcall Employee API): either ssid, or userId + token (never both).
 */

const trimOrNull = (value: unknown): string | null => {
  let s = String(value ?? '').trim();
  if (
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2) ||
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2)
  ) {
    s = s.slice(1, -1).trim();
  }
  return s ? s : null;
};

export type DeepcallConfig = {
  baseUrl: string;
  panelUrl: string;
  ssid: string | null;
  userId: string | null;
  token: string | null;
  password: string | null;
  timeoutMs: number;
  employeeCacheTtlMs: number;
};

export const getDeepcallConfig = (): DeepcallConfig => {
  const rawBase = trimOrNull(process.env.DEEPCALL_API_BASE_URL) || 'https://v4-api.deepcall.com';
  const baseUrl = rawBase.replace(/\/+$/, '');
  const rawPanel = trimOrNull(process.env.DEEPCALL_PANEL_URL) || 'https://app.deepcall.com';
  const panelUrl = rawPanel.replace(/\/+$/, '');
  const timeoutMs = Number(process.env.DEEPCALL_TIMEOUT_MS);
  const ttl = Number(process.env.DEEPCALL_EMPLOYEE_CACHE_TTL_MS);
  return {
    baseUrl: /^https?:\/\//i.test(baseUrl) ? baseUrl : `https://${baseUrl}`,
    panelUrl: /^https?:\/\//i.test(panelUrl) ? panelUrl : `https://${panelUrl}`,
    ssid: trimOrNull(process.env.DEEPCALL_SSID),
    userId: trimOrNull(process.env.DEEPCALL_USER_ID) || trimOrNull(process.env.DEEPCALL_LOGIN_USER_ID),
    token: trimOrNull(process.env.DEEPCALL_TOKEN),
    password: trimOrNull(process.env.DEEPCALL_PASSWORD),
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15_000,
    employeeCacheTtlMs: Number.isFinite(ttl) && ttl >= 0 ? ttl : 5 * 60_000
  };
};

/** Auth fields to merge into a Deepcall request body. Token pair wins; ssid must not be sent with it. */
export const getDeepcallAuthFields = (
  cfg: DeepcallConfig = getDeepcallConfig()
): Record<string, string> | null => {
  if (cfg.userId && cfg.token) return { userId: cfg.userId, token: cfg.token };
  if (cfg.ssid) return { ssid: cfg.ssid };
  return null;
};

export const canLoginDeepcallPanel = (cfg: DeepcallConfig = getDeepcallConfig()): boolean =>
  Boolean(cfg.userId && cfg.password);
