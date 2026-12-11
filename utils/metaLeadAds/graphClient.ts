import { createHash } from 'crypto';
import {
  buildMetaGraphUrl,
  getMetaLeadAdsConfig,
  type MetaLeadAdsConfig
} from '../../config/metaLeadAds';
import { logWarn } from '../loggerHelper';
import { isMetaNumericId } from './metaIds';

export type MetaGraphPaging = {
  cursors?: { before?: string; after?: string };
  next?: string;
  previous?: string;
};

export type MetaGraphListResponse<T> = {
  data: T[];
  paging?: MetaGraphPaging;
};

export type MetaLeadForm = {
  id: string;
  name?: string | null;
  status?: string | null;
  leads?: {
    data?: MetaLeadRecord[];
    paging?: MetaGraphPaging;
  } | null;
};

export type MetaLeadField = {
  name?: string;
  values?: string[];
};

export type MetaLeadRecord = {
  id: string;
  created_time?: string | null;
  field_data?: MetaLeadField[] | null;
  ad_id?: string | null;
  form_id?: string | null;
  campaign_id?: string | null;
  adset_id?: string | null;
  ad_name?: string | null;
  campaign_name?: string | null;
};

export type MetaPageIdentity = {
  id: string;
  name?: string | null;
};

export type MetaPageAccount = {
  id: string;
  name?: string | null;
  access_token?: string | null;
  tasks?: string[] | null;
};

export class MetaGraphApiError extends Error {
  readonly status: number | null;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly graphType: string | null;
  readonly fbtraceId: string | null;
  readonly retryable: boolean;
  readonly kind:
    | 'not_configured'
    | 'expired_token'
    | 'wrong_token_type'
    | 'page_not_accessible'
    | 'missing_lead_task'
    | 'permission'
    | 'rate_limit'
    | 'graph_error'
    | 'timeout'
    | 'network';

  constructor(input: {
    message: string;
    status?: number | null;
    code?: number | null;
    subcode?: number | null;
    graphType?: string | null;
    fbtraceId?: string | null;
    retryable?: boolean;
    kind: MetaGraphApiError['kind'];
  }) {
    super(input.message);
    this.name = 'MetaGraphApiError';
    this.status = input.status ?? null;
    this.code = input.code ?? null;
    this.subcode = input.subcode ?? null;
    this.graphType = input.graphType ?? null;
    this.fbtraceId = input.fbtraceId ?? null;
    this.retryable = Boolean(input.retryable);
    this.kind = input.kind;
  }
}

export type MetaGraphRequestOptions = {
  config?: MetaLeadAdsConfig;
  fetchImpl?: typeof fetch;
};

const LEAD_FIELDS = [
  'id',
  'created_time',
  'field_data',
  'ad_id',
  'form_id',
  'campaign_id',
  'adset_id',
  'ad_name',
  'campaign_name'
].join(',');

const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80004]);

const redactUrl = (url: string): string =>
  url.replace(/access_token=[^&]+/gi, 'access_token=[redacted]');

const sanitizeGraphMessage = (message: unknown): string | null => {
  const text = String(message ?? '').trim();
  if (!text) return null;
  return text
    .replace(/access_token=[^&\s]+/gi, 'access_token=[redacted]')
    .replace(/EAA[A-Za-z0-9]{10,}/g, '[redacted]')
    .slice(0, 300);
};

const WRONG_TOKEN_TYPE_PATTERN = /must be called with a page access token/i;

type GraphErrorBody = {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  fbtrace_id?: string;
};

const classifyGraphError = (
  status: number,
  payload: unknown
): MetaGraphApiError => {
  const error =
    payload && typeof payload === 'object'
      ? (payload as { error?: GraphErrorBody }).error
      : undefined;
  const details = {
    status,
    code: typeof error?.code === 'number' ? error.code : null,
    subcode: typeof error?.error_subcode === 'number' ? error.error_subcode : null,
    graphType: typeof error?.type === 'string' ? error.type : null,
    fbtraceId: typeof error?.fbtrace_id === 'string' ? error.fbtrace_id : null
  };
  const { code } = details;
  const graphMessage = String(error?.message || '');

  if (code === 190 && WRONG_TOKEN_TYPE_PATTERN.test(graphMessage)) {
    return new MetaGraphApiError({
      ...details,
      message: 'Meta Lead Ads requires a Page access token',
      kind: 'wrong_token_type'
    });
  }
  if (code === 190 || status === 401) {
    return new MetaGraphApiError({
      ...details,
      message: 'Meta access token is invalid or expired',
      kind: 'expired_token'
    });
  }
  if (status === 429 || (code != null && RATE_LIMIT_CODES.has(code))) {
    return new MetaGraphApiError({
      ...details,
      message: 'Meta Graph API rate limit reached',
      retryable: true,
      kind: 'rate_limit'
    });
  }
  if (code === 10 || code === 200 || status === 403) {
    return new MetaGraphApiError({
      ...details,
      message: 'Meta Graph API permission denied for this page token',
      kind: 'permission'
    });
  }
  return new MetaGraphApiError({
    ...details,
    message: sanitizeGraphMessage(graphMessage) || `Meta Graph API request failed with status ${status}`,
    retryable: status >= 500,
    kind: 'graph_error'
  });
};

const requireConfig = (config: MetaLeadAdsConfig): void => {
  const hasToken = Boolean(config.systemUserAccessToken || config.pageAccessToken);
  if (!config.configured || !hasToken || !config.pageId) {
    throw new MetaGraphApiError({
      message: 'Meta Lead Ads Graph API is not configured',
      kind: 'not_configured'
    });
  }
};

const graphGet = async <T>(
  url: string,
  options: MetaGraphRequestOptions = {}
): Promise<T> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  const fetchImpl = options.fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal
    });
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const error = classifyGraphError(response.status, payload);
      const graphError =
        payload && typeof payload === 'object'
          ? (payload as { error?: GraphErrorBody }).error
          : undefined;
      logWarn('Meta Lead Ads Graph API request failed', {
        status: response.status,
        kind: error.kind,
        code: error.code,
        subcode: error.subcode,
        type: error.graphType,
        fbtraceId: error.fbtraceId,
        metaMessage: sanitizeGraphMessage(graphError?.message),
        url: redactUrl(url)
      });
      throw error;
    }

    return payload as T;
  } catch (error) {
    if (error instanceof MetaGraphApiError) throw error;
    const aborted = error instanceof Error && error.name === 'AbortError';
    logWarn('Meta Lead Ads Graph API request error', {
      kind: aborted ? 'timeout' : 'network',
      url: redactUrl(url)
    });
    throw new MetaGraphApiError({
      message: aborted ? 'Meta Graph API request timed out' : 'Meta Graph API request failed',
      kind: aborted ? 'timeout' : 'network',
      retryable: true
    });
  } finally {
    clearTimeout(timer);
  }
};

const withToken = (url: string, token: string): string => {
  const parsed = new URL(url);
  if (!parsed.searchParams.has('access_token')) {
    parsed.searchParams.set('access_token', token);
  }
  return parsed.toString();
};

const fetchAllPages = async <T>(
  firstUrl: string,
  options: MetaGraphRequestOptions = {},
  token?: string
): Promise<T[]> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  const accessToken = token || (config.pageAccessToken as string);
  const items: T[] = [];
  let nextUrl: string | null = withToken(firstUrl, accessToken);
  let pages = 0;

  while (nextUrl && pages < 100) {
    const page: MetaGraphListResponse<T> = await graphGet<MetaGraphListResponse<T>>(nextUrl, {
      ...options,
      config
    });
    if (Array.isArray(page?.data)) items.push(...page.data);
    const following: string | undefined = page?.paging?.next;
    nextUrl = following ? withToken(following, accessToken) : null;
    pages += 1;
  }

  return items;
};

const LEAD_ACCESS_TASK = 'MANAGE_LEADS';
const pageTokenCache = new Map<string, string>();

const pageTokenCacheKey = (config: MetaLeadAdsConfig): string =>
  createHash('sha256')
    .update(`${config.apiVersion}|${config.pageId}|${config.systemUserAccessToken}`)
    .digest('hex');

export const clearMetaPageTokenCache = (): void => {
  pageTokenCache.clear();
};

/** Lists the pages a system user can access. Results include page access tokens: never log them. */
export const getSystemUserPageAccounts = async (
  options: MetaGraphRequestOptions = {}
): Promise<MetaPageAccount[]> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  if (!config.systemUserAccessToken) {
    throw new MetaGraphApiError({
      message: 'Meta system user access token is not configured',
      kind: 'not_configured'
    });
  }
  const url = new URL(buildMetaGraphUrl('me/accounts', config));
  url.searchParams.set('fields', 'id,name,access_token,tasks');
  url.searchParams.set('limit', '100');
  return fetchAllPages<MetaPageAccount>(
    url.toString(),
    { ...options, config },
    config.systemUserAccessToken
  );
};

const resolvePageAccessToken = async (
  options: MetaGraphRequestOptions & { config: MetaLeadAdsConfig },
  forceRefresh: boolean
): Promise<{ token: string; fromCache: boolean }> => {
  const key = pageTokenCacheKey(options.config);
  const cached = forceRefresh ? undefined : pageTokenCache.get(key);
  if (cached) return { token: cached, fromCache: true };

  const accounts = await getSystemUserPageAccounts(options);
  const account = accounts.find((item) => String(item?.id) === options.config.pageId);
  if (!account || !account.access_token) {
    logWarn('Meta system user cannot access the configured page', {
      pageId: options.config.pageId,
      accessiblePageCount: accounts.length
    });
    throw new MetaGraphApiError({
      message: 'Meta page is not accessible with the configured system user',
      kind: 'page_not_accessible'
    });
  }
  if (Array.isArray(account.tasks) && !account.tasks.includes(LEAD_ACCESS_TASK)) {
    logWarn('Meta system user lacks lead access on the configured page', {
      pageId: options.config.pageId,
      tasks: account.tasks
    });
    throw new MetaGraphApiError({
      message: 'Meta system user lacks MANAGE_LEADS on the configured page',
      kind: 'missing_lead_task'
    });
  }

  pageTokenCache.set(key, account.access_token);
  return { token: account.access_token, fromCache: false };
};

/**
 * Runs a page-scoped request with a Page access token. With a system user token,
 * the Page token is resolved from /me/accounts and re-resolved once on error 190.
 */
const withPageAccess = async <T>(
  options: MetaGraphRequestOptions,
  run: (pageOptions: MetaGraphRequestOptions & { config: MetaLeadAdsConfig }) => Promise<T>
): Promise<T> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  if (!config.systemUserAccessToken) {
    return run({ ...options, config });
  }

  const attempt = async (forceRefresh: boolean): Promise<{ value?: T; error?: unknown; fromCache: boolean }> => {
    const { token, fromCache } = await resolvePageAccessToken({ ...options, config }, forceRefresh);
    const pageConfig: MetaLeadAdsConfig = {
      ...config,
      pageAccessToken: token,
      systemUserAccessToken: null,
      tokenSource: 'page',
      configured: true
    };
    try {
      return { value: await run({ ...options, config: pageConfig }), fromCache };
    } catch (error) {
      return { error, fromCache };
    }
  };

  const first = await attempt(false);
  if (!('error' in first)) return first.value as T;
  const staleToken =
    first.fromCache && first.error instanceof MetaGraphApiError && first.error.code === 190;
  if (!staleToken) throw first.error;

  pageTokenCache.delete(pageTokenCacheKey(config));
  const second = await attempt(true);
  if ('error' in second) throw second.error;
  return second.value as T;
};

export const getPageIdentity = async (
  options: MetaGraphRequestOptions = {}
): Promise<MetaPageIdentity> =>
  withPageAccess(options, async ({ config, ...rest }) => {
    const url = new URL(buildMetaGraphUrl(config.pageId as string, config));
    url.searchParams.set('fields', 'id,name');
    return graphGet<MetaPageIdentity>(withToken(url.toString(), config.pageAccessToken as string), {
      ...rest,
      config
    });
  });

export const getLeadForms = async (
  options: MetaGraphRequestOptions = {}
): Promise<MetaLeadForm[]> =>
  withPageAccess(options, async ({ config, ...rest }) => {
    const url = new URL(buildMetaGraphUrl(`${config.pageId}/leadgen_forms`, config));
    url.searchParams.set('fields', 'id,name,status');
    url.searchParams.set('limit', '100');
    return fetchAllPages<MetaLeadForm>(url.toString(), { ...rest, config });
  });

const NESTED_LEAD_FIELDS =
  'id,created_time,field_data,ad_id,form_id,campaign_id,adset_id,ad_name,campaign_name';

const followLeadPages = async (
  firstNext: string | undefined,
  options: MetaGraphRequestOptions,
  config: MetaLeadAdsConfig
): Promise<MetaLeadRecord[]> => {
  const leads: MetaLeadRecord[] = [];
  let nextUrl: string | null = firstNext
    ? withToken(firstNext, config.pageAccessToken as string)
    : null;
  let pages = 0;
  while (nextUrl && pages < 100) {
    const page: MetaGraphListResponse<MetaLeadRecord> = await graphGet<MetaGraphListResponse<MetaLeadRecord>>(
      nextUrl,
      { ...options, config }
    );
    if (Array.isArray(page?.data)) leads.push(...page.data);
    nextUrl = page?.paging?.next
      ? withToken(page.paging.next, config.pageAccessToken as string)
      : null;
    pages += 1;
  }
  return leads;
};

/**
 * Fetch lead forms with nested leads using the Graph API Explorer query shape.
 * Paginates forms and nested lead pages.
 */
export const getLeadFormsWithLeads = async (
  options: MetaGraphRequestOptions = {}
): Promise<Array<MetaLeadForm & { leadsList: MetaLeadRecord[]; leadsError?: string }>> =>
  withPageAccess(options, (pageOptions) => fetchLeadFormsWithLeads(pageOptions));

const fetchLeadFormsWithLeads = async (
  options: MetaGraphRequestOptions & { config: MetaLeadAdsConfig }
): Promise<Array<MetaLeadForm & { leadsList: MetaLeadRecord[]; leadsError?: string }>> => {
  const { config } = options;
  const url = new URL(buildMetaGraphUrl(`${config.pageId}/leadgen_forms`, config));
  url.searchParams.set(
    'fields',
    `id,name,status,leads.limit(100){${NESTED_LEAD_FIELDS}}`
  );
  url.searchParams.set('limit', '100');

  const forms: Array<MetaLeadForm & { leadsList: MetaLeadRecord[]; leadsError?: string }> = [];
  let nextUrl: string | null = withToken(url.toString(), config.pageAccessToken as string);
  let pages = 0;

  while (nextUrl && pages < 100) {
    const page: MetaGraphListResponse<MetaLeadForm> = await graphGet<MetaGraphListResponse<MetaLeadForm>>(
      nextUrl,
      { ...options, config }
    );
    for (const form of page?.data || []) {
      if (form.leads == null) {
        try {
          const fetched = await getLeadsByFormId(form.id, { ...options, config });
          forms.push({ ...form, leadsList: fetched });
        } catch {
          forms.push({ ...form, leadsList: [], leadsError: 'form_leads_failed' });
        }
        continue;
      }
      const nested = Array.isArray(form.leads?.data) ? [...form.leads!.data!] : [];
      try {
        const extra = await followLeadPages(form.leads?.paging?.next, options, config);
        forms.push({ ...form, leadsList: nested.concat(extra) });
      } catch {
        forms.push({
          ...form,
          leadsList: nested,
          leadsError: 'nested_leads_failed'
        });
      }
    }
    nextUrl = page?.paging?.next
      ? withToken(page.paging.next, config.pageAccessToken as string)
      : null;
    pages += 1;
  }

  return forms;
};

export const getLeadsByFormId = async (
  formId: string,
  options: MetaGraphRequestOptions = {}
): Promise<MetaLeadRecord[]> => {
  const id = String(formId || '').trim();
  if (!id) {
    throw new MetaGraphApiError({
      message: 'formId is required',
      kind: 'graph_error'
    });
  }
  return withPageAccess(options, async ({ config, ...rest }) => {
    const url = new URL(buildMetaGraphUrl(`${id}/leads`, config));
    url.searchParams.set('fields', LEAD_FIELDS);
    url.searchParams.set('limit', '100');
    return fetchAllPages<MetaLeadRecord>(url.toString(), { ...rest, config });
  });
};

export const getLeadById = async (
  leadId: string,
  options: MetaGraphRequestOptions = {}
): Promise<MetaLeadRecord> => {
  const id = String(leadId || '').trim();
  if (!id) {
    throw new MetaGraphApiError({
      message: 'leadId is required',
      kind: 'graph_error'
    });
  }
  if (!isMetaNumericId(id)) {
    throw new MetaGraphApiError({
      message: 'leadId is not a valid Meta id',
      kind: 'graph_error'
    });
  }
  return withPageAccess(options, async ({ config, ...rest }) => {
    const url = new URL(buildMetaGraphUrl(id, config));
    url.searchParams.set('fields', LEAD_FIELDS);
    return graphGet<MetaLeadRecord>(withToken(url.toString(), config.pageAccessToken as string), {
      ...rest,
      config
    });
  });
};
