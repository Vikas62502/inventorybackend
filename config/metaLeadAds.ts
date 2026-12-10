/**
 * Meta Lead Ads Graph API configuration.
 * Page access token stays server-side — never log or return it.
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

export type MetaLeadAdsConfig = {
  pageId: string | null;
  pageAccessToken: string | null;
  apiVersion: string;
  timeoutMs: number;
  configured: boolean;
};

export const getMetaLeadAdsConfig = (): MetaLeadAdsConfig => {
  const pageId = trimOrNull(process.env.META_PAGE_ID);
  const pageAccessToken = trimOrNull(process.env.META_PAGE_ACCESS_TOKEN);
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
    apiVersion,
    timeoutMs,
    configured: Boolean(pageId && pageAccessToken)
  };
};

export const buildMetaGraphUrl = (
  path: string,
  config: MetaLeadAdsConfig = getMetaLeadAdsConfig()
): string => {
  const cleanPath = String(path || '').replace(/^\/+/, '');
  return `https://graph.facebook.com/${config.apiVersion}/${cleanPath}`;
};
