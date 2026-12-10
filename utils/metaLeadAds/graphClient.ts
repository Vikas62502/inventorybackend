import {
  buildMetaGraphUrl,
  getMetaLeadAdsConfig,
  type MetaLeadAdsConfig
} from '../../config/metaLeadAds';
import { logWarn } from '../loggerHelper';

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

export class MetaGraphApiError extends Error {
  readonly status: number | null;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly retryable: boolean;
  readonly kind:
    | 'not_configured'
    | 'expired_token'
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
    retryable?: boolean;
    kind: MetaGraphApiError['kind'];
  }) {
    super(input.message);
    this.name = 'MetaGraphApiError';
    this.status = input.status ?? null;
    this.code = input.code ?? null;
    this.subcode = input.subcode ?? null;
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

const classifyGraphError = (
  status: number,
  payload: unknown
): MetaGraphApiError => {
  const error =
    payload && typeof payload === 'object'
      ? (payload as { error?: { message?: string; code?: number; error_subcode?: number } }).error
      : undefined;
  const code = typeof error?.code === 'number' ? error.code : null;
  const subcode = typeof error?.error_subcode === 'number' ? error.error_subcode : null;
  const message = error?.message || `Meta Graph API request failed with status ${status}`;

  if (code === 190 || status === 401) {
    return new MetaGraphApiError({
      message: 'Meta page access token is invalid or expired',
      status,
      code,
      subcode,
      kind: 'expired_token'
    });
  }
  if (status === 429 || (code != null && RATE_LIMIT_CODES.has(code))) {
    return new MetaGraphApiError({
      message: 'Meta Graph API rate limit reached',
      status,
      code,
      subcode,
      retryable: true,
      kind: 'rate_limit'
    });
  }
  if (code === 10 || code === 200 || status === 403) {
    return new MetaGraphApiError({
      message: 'Meta Graph API permission denied for this page token',
      status,
      code,
      subcode,
      kind: 'permission'
    });
  }
  return new MetaGraphApiError({
    message,
    status,
    code,
    subcode,
    retryable: status >= 500,
    kind: 'graph_error'
  });
};

const requireConfig = (config: MetaLeadAdsConfig): void => {
  if (!config.configured || !config.pageAccessToken || !config.pageId) {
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
      logWarn('Meta Lead Ads Graph API request failed', {
        status: response.status,
        kind: error.kind,
        code: error.code,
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
  options: MetaGraphRequestOptions = {}
): Promise<T[]> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  const items: T[] = [];
  let nextUrl: string | null = withToken(firstUrl, config.pageAccessToken as string);
  let pages = 0;

  while (nextUrl && pages < 100) {
    const page: MetaGraphListResponse<T> = await graphGet<MetaGraphListResponse<T>>(nextUrl, {
      ...options,
      config
    });
    if (Array.isArray(page?.data)) items.push(...page.data);
    const following: string | undefined = page?.paging?.next;
    nextUrl = following ? withToken(following, config.pageAccessToken as string) : null;
    pages += 1;
  }

  return items;
};

export const getPageIdentity = async (
  options: MetaGraphRequestOptions = {}
): Promise<MetaPageIdentity> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  const url = new URL(buildMetaGraphUrl(config.pageId as string, config));
  url.searchParams.set('fields', 'id,name');
  return graphGet<MetaPageIdentity>(withToken(url.toString(), config.pageAccessToken as string), {
    ...options,
    config
  });
};

export const getLeadForms = async (
  options: MetaGraphRequestOptions = {}
): Promise<MetaLeadForm[]> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  const url = new URL(buildMetaGraphUrl(`${config.pageId}/leadgen_forms`, config));
  url.searchParams.set('fields', 'id,name,status');
  url.searchParams.set('limit', '100');
  return fetchAllPages<MetaLeadForm>(url.toString(), { ...options, config });
};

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
): Promise<Array<MetaLeadForm & { leadsList: MetaLeadRecord[]; leadsError?: string }>> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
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
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  const id = String(formId || '').trim();
  if (!id) {
    throw new MetaGraphApiError({
      message: 'formId is required',
      kind: 'graph_error'
    });
  }
  const url = new URL(buildMetaGraphUrl(`${id}/leads`, config));
  url.searchParams.set('fields', LEAD_FIELDS);
  url.searchParams.set('limit', '100');
  return fetchAllPages<MetaLeadRecord>(url.toString(), { ...options, config });
};

export const getLeadById = async (
  leadId: string,
  options: MetaGraphRequestOptions = {}
): Promise<MetaLeadRecord> => {
  const config = options.config || getMetaLeadAdsConfig();
  requireConfig(config);
  const id = String(leadId || '').trim();
  if (!id) {
    throw new MetaGraphApiError({
      message: 'leadId is required',
      kind: 'graph_error'
    });
  }
  const url = new URL(buildMetaGraphUrl(id, config));
  url.searchParams.set('fields', LEAD_FIELDS);
  return graphGet<MetaLeadRecord>(withToken(url.toString(), config.pageAccessToken as string), {
    ...options,
    config
  });
};
