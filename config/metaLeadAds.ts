/**
 * Meta Lead Ads Graph API configuration.
 * Page and system user access tokens stay server-side — never log or return them.
 * Separate from Conversions API (`META_CAPI_*`) and webhook secrets.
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

export type MetaLeadAdsTokenSource = 'system_user' | 'page';

export type MetaLeadAdsConfig = {
  pageId: string | null;
  pageAccessToken: string | null;
  /** When set, the Page token is resolved from GET /me/accounts and takes precedence. */
  systemUserAccessToken?: string | null;
  tokenSource?: MetaLeadAdsTokenSource | null;
  apiVersion: string;
  timeoutMs: number;
  configured: boolean;
};

export const getMetaLeadAdsConfig = (): MetaLeadAdsConfig => {
  const pageId = trimOrNull(process.env.META_PAGE_ID);
  const pageAccessToken = trimOrNull(process.env.META_PAGE_ACCESS_TOKEN);
  const systemUserAccessToken = trimOrNull(process.env.META_SYSTEM_USER_ACCESS_TOKEN);
  const tokenSource: MetaLeadAdsTokenSource | null = systemUserAccessToken
    ? 'system_user'
    : pageAccessToken
      ? 'page'
      : null;
  const apiVersion =
    trimOrNull(process.env.META_API_VERSION) ||
    trimOrNull(process.env.META_GRAPH_API_VERSION) ||
    'v27.0';
  const timeoutRaw = Number(process.env.META_LEAD_ADS_TIMEOUT_MS || 15000);
  const timeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 15000;

  return {
    pageId,
    pageAccessToken,
    systemUserAccessToken,
    tokenSource,
    apiVersion,
    timeoutMs,
    configured: Boolean(pageId && tokenSource)
  };
};

export const buildMetaGraphUrl = (
  path: string,
  config: MetaLeadAdsConfig = getMetaLeadAdsConfig()
): string => {
  const cleanPath = String(path || '').replace(/^\/+/, '');
  return `https://graph.facebook.com/${config.apiVersion}/${cleanPath}`;
};
