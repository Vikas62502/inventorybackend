import { canLoginDeepcallPanel, getDeepcallConfig } from '../../config/deepcall';
import { logWarn } from '../loggerHelper';

export class DeepcallPanelLoginError extends Error {
  readonly kind: 'not_configured' | 'upstream' | 'network';

  constructor(kind: DeepcallPanelLoginError['kind'], message: string) {
    super(message);
    this.name = 'DeepcallPanelLoginError';
    this.kind = kind;
  }
}

type PanelSession = { ssid: string; at: number };

const SESSION_TTL_MS = 20 * 60_000;
let session: PanelSession | null = null;
let inflight: Promise<string> | null = null;

const cookieHeader = (jar: Map<string, string>): string =>
  [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');

const absorbCookies = (jar: Map<string, string>, res: Response): void => {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const rows = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const row of rows) {
    const pair = row.split(';', 1)[0] || '';
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
};

const readSsid = (html: string): string | null => {
  const match = html.match(/const ssid = `([^`]+)`/) || html.match(/['"]ssid['"]\s*:\s*['"]([^'"]+)['"]/);
  const ssid = match?.[1]?.trim();
  return ssid && ssid.length >= 16 ? ssid : null;
};

async function panelFetch(
  url: string,
  jar: Map<string, string>,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (jar.size) headers.set('Cookie', cookieHeader(jar));
  const res = await fetch(url, { ...init, headers, redirect: 'manual' });
  absorbCookies(jar, res);
  return res;
}

async function followToDashboard(start: Response, jar: Map<string, string>, panelUrl: string): Promise<string> {
  let res = start;
  for (let hop = 0; hop < 6; hop += 1) {
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) break;
      const next = new URL(location, panelUrl).toString();
      res = await panelFetch(next, jar, { method: 'GET' });
      continue;
    }
    const html = await res.text();
    const ssid = readSsid(html);
    if (ssid) return ssid;
    break;
  }
  const dashboard = await panelFetch(`${panelUrl}/user/telephony/0/dashboard`, jar, { method: 'GET' });
  const html = await dashboard.text();
  const ssid = readSsid(html);
  if (!ssid) {
    throw new DeepcallPanelLoginError('upstream', 'DeepCall login did not return a session');
  }
  return ssid;
}

async function loginDeepcallPanel(): Promise<string> {
  const cfg = getDeepcallConfig();
  if (!canLoginDeepcallPanel(cfg) || !cfg.userId || !cfg.password) {
    throw new DeepcallPanelLoginError('not_configured', 'DeepCall login is not configured');
  }
  const jar = new Map<string, string>();
  const body = new URLSearchParams({
    username: cfg.userId,
    password: cfg.password,
    submit: 'Login'
  });
  let res: Response;
  try {
    res = await panelFetch(`${cfg.panelUrl}/manager/login/login/loginSubmit`, jar, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
  } catch (error) {
    throw new DeepcallPanelLoginError(
      'network',
      `DeepCall login failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  return followToDashboard(res, jar, cfg.panelUrl);
}

export const clearDeepcallPanelSession = (): void => {
  session = null;
};

/** Session id from the DeepCall panel login. Cached; the password never leaves the server. */
export async function getDeepcallPanelSsid(opts: { force?: boolean } = {}): Promise<string> {
  if (!opts.force && session && Date.now() - session.at < SESSION_TTL_MS) return session.ssid;
  if (inflight) return inflight;
  inflight = (async () => {
    const ssid = await loginDeepcallPanel();
    session = { ssid, at: Date.now() };
    return ssid;
  })();
  try {
    return await inflight;
  } catch (error) {
    logWarn('DeepCall panel login failed', {
      message: error instanceof Error ? error.message : String(error)
    });
    throw error;
  } finally {
    inflight = null;
  }
}

export const deepcallPanelLoginConfigured = (): boolean => canLoginDeepcallPanel();
