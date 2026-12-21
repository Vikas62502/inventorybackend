import { Request, Response } from 'express';
import { Op } from 'sequelize';
import { getMetaLeadAdsConfig } from '../config/metaLeadAds';
import MetaLeadAd from '../models/MetaLeadAd';
import { logError, logInfo, logWarn } from '../utils/loggerHelper';
import {
  listMetaLeadIdsChangedSince,
  readMetaFormLeadsRevision
} from '../utils/metaLeadAds/formLeadsRevision';
import {
  getLeadForms,
  getPageIdentity,
  MetaGraphApiError,
  type MetaLeadForm
} from '../utils/metaLeadAds/graphClient';
import {
  MetaLeadSyncBusyError,
  syncMetaLeadAds,
  withMetaLeadSyncLock,
  type MetaLeadSyncResult
} from '../utils/metaLeadAds/syncLeads';
import {
  parseMetaLeadFormId,
  parseMetaLeadLeadsQuery
} from '../validations/metaLeadAdsValidations';
import {
  assignmentFieldsForMetaLeads,
  metaLeadPriority,
  readMetaFormAssignment,
  saveMetaFormAssignment,
  syncEnabledMetaFormsIntoCalling,
  syncMetaFormIntoCalling
} from '../utils/metaLeadAds/callingImport';
import { resolveAssignedByUserId } from './callingLeadController';
import { sequelize } from '../models';

export type StoredMetaLeadRow = {
  id: string;
  metaLeadId: string;
  pageId: string | null;
  formId: string | null;
  formName: string | null;
  fullName: string | null;
  phoneNumber: string | null;
  email: string | null;
  fieldData: object | null;
  createdTime: Date | null;
  adId: string | null;
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  createdAt: Date;
  updatedAt: Date;
  assignedDealerId?: string | null;
  assignedDealerName?: string | null;
  priority?: string | null;
};

export type MetaLeadAdsControllerDeps = {
  listForms?: () => Promise<MetaLeadForm[]>;
  listStoredLeads?: (
    formId: string,
    page: number,
    limit: number
  ) => Promise<{ rows: StoredMetaLeadRow[]; count: number }>;
  listChangedLeads?: (
    formId: string,
    since: Date,
    limit: number
  ) => Promise<{ rows: StoredMetaLeadRow[]; count: number; truncated: boolean }>;
  readFormRevision?: (formId: string) => Promise<{ revision: string; total: number }>;
  syncLeads?: () => Promise<MetaLeadSyncResult>;
  getPageIdentity?: () => Promise<{ id: string; name?: string | null }>;
};

const sendError = (
  res: Response,
  status: number,
  code: string,
  message: string
): void => {
  res.status(status).json({
    success: false,
    error: { code, message }
  });
};

const mapUpstreamError = (
  error: unknown
): { status: number; code: string; message: string } => {
  if (error instanceof MetaGraphApiError) {
    if (error.kind === 'not_configured') {
      return { status: 503, code: 'CFG_001', message: 'Meta Lead Ads is not configured' };
    }
    if (error.kind === 'expired_token') {
      return { status: 502, code: 'META_002', message: 'Meta page authentication failed' };
    }
    if (error.kind === 'permission' || error.kind === 'missing_lead_task') {
      return { status: 502, code: 'META_003', message: 'Meta Lead Ads permission denied' };
    }
    if (error.kind === 'page_not_accessible') {
      return {
        status: 502,
        code: 'META_006',
        message: 'Meta page is not accessible with the configured system user'
      };
    }
    if (error.kind === 'wrong_token_type') {
      return {
        status: 502,
        code: 'META_007',
        message: 'Meta Lead Ads requires a Page access token'
      };
    }
    if (error.kind === 'rate_limit') {
      return { status: 429, code: 'META_004', message: 'Meta Lead Ads rate limit reached' };
    }
    return { status: 502, code: 'META_001', message: 'Meta Lead Ads request failed' };
  }
  return { status: 500, code: 'SYS_001', message: 'Internal server error' };
};

const publicForm = (form: MetaLeadForm) => ({
  id: form.id,
  name: form.name ?? null,
  status: form.status ?? null
});

const publicStoredLead = (row: StoredMetaLeadRow) => ({
  id: row.id,
  metaLeadId: row.metaLeadId,
  pageId: row.pageId,
  formId: row.formId,
  formName: row.formName,
  fullName: row.fullName,
  phoneNumber: row.phoneNumber,
  email: row.email,
  fieldData: row.fieldData,
  createdTime: row.createdTime,
  adId: row.adId,
  adName: row.adName,
  campaignId: row.campaignId,
  campaignName: row.formName || row.campaignName,
  adsetId: row.adsetId,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  assignedDealerId: row.assignedDealerId ?? null,
  assignedDealerName: row.assignedDealerName ?? null,
  priority: row.priority ?? null
});

const mapStoredLeadRow = (row: MetaLeadAd): StoredMetaLeadRow => ({
  id: row.id,
  metaLeadId: row.metaLeadId,
  pageId: row.pageId,
  formId: row.formId,
  formName: row.formName,
  fullName: row.fullName,
  phoneNumber: row.phoneNumber,
  email: row.email,
  fieldData: row.fieldData,
  createdTime: row.createdTime,
  adId: row.adId,
  adName: row.adName,
  campaignId: row.campaignId,
  campaignName: row.campaignName,
  adsetId: row.adsetId,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt
});

const leadOrder: Array<[string, string]> = [
  ['createdTime', 'DESC'],
  ['createdAt', 'DESC']
];

const defaultListStoredLeads = async (
  formId: string,
  page: number,
  limit: number
): Promise<{ rows: StoredMetaLeadRow[]; count: number }> => {
  const { rows, count } = await MetaLeadAd.findAndCountAll({
    where: { formId },
    order: leadOrder,
    offset: (page - 1) * limit,
    limit
  });
  return {
    count,
    rows: rows.map(mapStoredLeadRow)
  };
};

const CHANGED_LEAD_CAP = 100;

const defaultListChangedLeads = async (
  formId: string,
  since: Date,
  limit: number
): Promise<{ rows: StoredMetaLeadRow[]; count: number; truncated: boolean }> => {
  const total = await MetaLeadAd.count({ where: { formId } });
  const changedIds = await listMetaLeadIdsChangedSince(formId, since);
  if (changedIds.length > Math.max(limit, CHANGED_LEAD_CAP)) {
    return { rows: [], count: total, truncated: true };
  }
  if (!changedIds.length) return { rows: [], count: total, truncated: false };
  const rows = await MetaLeadAd.findAll({
    where: { formId, metaLeadId: { [Op.in]: changedIds } },
    order: leadOrder
  });
  return { rows: rows.map(mapStoredLeadRow), count: total, truncated: false };
};

export const createMetaLeadAdsController = (deps: MetaLeadAdsControllerDeps = {}) => {
  const listForms = deps.listForms || (() => getLeadForms());
  const listStoredLeads = deps.listStoredLeads || defaultListStoredLeads;
  const listChangedLeads = deps.listChangedLeads || defaultListChangedLeads;
  const readFormRevision = deps.readFormRevision || readMetaFormLeadsRevision;
  const syncLeads = deps.syncLeads || (() => withMetaLeadSyncLock(() => syncMetaLeadAds()));
  const readPageIdentity = deps.getPageIdentity || (() => getPageIdentity());
  let syncInFlight = false;

  const listLeadForms = async (_req: Request, res: Response): Promise<void> => {
    try {
      const forms = await listForms();
      const data = forms.map(publicForm);
      logInfo('Meta lead forms listed', { formCount: data.length });
      res.status(200).json({
        success: true,
        data: { forms: data }
      });
    } catch (error) {
      const mapped = mapUpstreamError(error);
      logWarn('Meta lead forms listing failed', {
        kind: error instanceof MetaGraphApiError ? error.kind : 'unexpected',
        status: mapped.status
      });
      sendError(res, mapped.status, mapped.code, mapped.message);
    }
  };

  const listFormLeads = async (req: Request, res: Response): Promise<void> => {
    const formId = parseMetaLeadFormId(req.params.formId);
    if (!formId) {
      sendError(res, 400, 'VAL_001', 'formId is invalid');
      return;
    }

    const query = parseMetaLeadLeadsQuery(req.query);
    if ('error' in query) {
      sendError(res, 400, 'VAL_001', query.error);
      return;
    }

    const checkedAt = new Date();
    const paginationFor = (total: number) => ({
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit)
    });

    const enrichLeads = async (rows: StoredMetaLeadRow[]) => {
      const assignmentByMetaId = await assignmentFieldsForMetaLeads(rows.map((row) => row.metaLeadId)).catch(
        () => new Map()
      );
      return rows.map((row) => {
        const assignment = assignmentByMetaId.get(row.metaLeadId);
        return publicStoredLead({
          ...row,
          campaignName: row.formName || row.campaignName,
          assignedDealerId: assignment?.assignedDealerId ?? null,
          assignedDealerName: assignment?.assignedDealerName ?? null,
          priority: assignment?.priority ?? metaLeadPriority(row.fieldData)
        });
      });
    };

    try {
      let revision = '';
      let revisionTotal = 0;
      try {
        const snapshot = await readFormRevision(formId);
        revision = snapshot.revision;
        revisionTotal = snapshot.total;
      } catch {
        revision = '';
      }

      if (query.revision && revision && query.revision === revision) {
        logInfo('Meta stored leads unchanged', { formId, page: query.page, limit: query.limit });
        res.status(200).json({
          success: true,
          data: {
            formId,
            unchanged: true,
            delta: false,
            revision,
            checkedAt: checkedAt.toISOString(),
            leads: [],
            pagination: paginationFor(revisionTotal)
          }
        });
        return;
      }

      let delta = false;
      let rows: StoredMetaLeadRow[] = [];
      let count = 0;
      if (query.since && query.page === 1) {
        const changed = await listChangedLeads(formId, query.since, query.limit);
        if (!changed.truncated) {
          delta = true;
          rows = changed.rows;
          count = changed.count;
        }
      }
      if (!delta) {
        const pageResult = await listStoredLeads(formId, query.page, query.limit);
        rows = pageResult.rows;
        count = pageResult.count;
      }

      const leads = await enrichLeads(rows);
      logInfo('Meta stored leads listed', {
        formId,
        page: query.page,
        limit: query.limit,
        total: count,
        delta,
        returned: leads.length
      });
      res.status(200).json({
        success: true,
        data: {
          formId,
          unchanged: false,
          delta,
          revision: revision || null,
          checkedAt: checkedAt.toISOString(),
          leads,
          pagination: paginationFor(count)
        }
      });
    } catch {
      logError('Meta stored leads listing failed', new Error('stored_leads_failed'), { formId });
      sendError(res, 500, 'SYS_001', 'Internal server error');
    }
  };

  const syncMetaLeads = async (_req: Request, res: Response): Promise<void> => {
    if (syncInFlight) {
      sendError(res, 409, 'META_005', 'Meta lead synchronization is already running');
      return;
    }

    syncInFlight = true;
    try {
      const result = await syncLeads();
      try {
        await syncEnabledMetaFormsIntoCalling();
      } catch (assignError) {
        logWarn('Meta lead calling assign after sync failed', {
          reason: assignError instanceof Error ? assignError.message : 'assign_failed'
        });
      }
      logInfo('Meta lead synchronization finished', {
        fetched: result.fetched,
        inserted: result.inserted,
        updated: result.updated,
        unchanged: result.unchanged || 0,
        failed: result.failed
      });
      res.status(200).json({
        success: true,
        data: {
          fetched: result.fetched,
          inserted: result.inserted,
          updated: result.updated,
          unchanged: result.unchanged || 0,
          failed: result.failed
        }
      });
    } catch (error) {
      if (error instanceof MetaLeadSyncBusyError) {
        sendError(res, 409, 'META_005', 'Meta lead synchronization is already running');
        return;
      }
      const mapped = mapUpstreamError(error);
      logWarn('Meta lead synchronization failed', {
        kind: error instanceof MetaGraphApiError ? error.kind : 'unexpected',
        status: mapped.status
      });
      sendError(res, mapped.status, mapped.code, mapped.message);
    } finally {
      syncInFlight = false;
    }
  };

  const pageAuth = async (_req: Request, res: Response): Promise<void> => {
    const config = getMetaLeadAdsConfig();
    if (!config.configured) {
      res.status(200).json({
        success: true,
        data: {
          configured: false,
          authenticated: false,
          pageId: config.pageId,
          pageName: null,
          tokenSource: null,
          reason: 'not_configured'
        }
      });
      return;
    }

    try {
      const identity = await readPageIdentity();
      res.status(200).json({
        success: true,
        data: {
          configured: true,
          authenticated: true,
          pageId: identity.id || config.pageId,
          pageName: identity.name ?? null,
          tokenSource: config.tokenSource ?? null,
          reason: null
        }
      });
    } catch (error) {
      const reason = error instanceof MetaGraphApiError ? error.kind : 'unavailable';
      logWarn('Meta page authentication check failed', {
        reason,
        tokenSource: config.tokenSource ?? null,
        status: error instanceof MetaGraphApiError ? error.status : null,
        code: error instanceof MetaGraphApiError ? error.code : null,
        subcode: error instanceof MetaGraphApiError ? error.subcode : null
      });
      res.status(200).json({
        success: true,
        data: {
          configured: true,
          authenticated: false,
          pageId: config.pageId,
          pageName: null,
          tokenSource: config.tokenSource ?? null,
          reason
        }
      });
    }
  };

  const getFormAssignment = async (req: Request, res: Response): Promise<void> => {
    const formId = parseMetaLeadFormId(req.params.formId);
    if (!formId) {
      sendError(res, 400, 'VAL_001', 'formId is invalid');
      return;
    }
    try {
      const data = await readMetaFormAssignment(formId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      logError('Meta form assignment read failed', error, { formId });
      sendError(res, 500, 'SYS_001', 'Internal server error');
    }
  };

  const putFormAssignment = async (req: Request, res: Response): Promise<void> => {
    const formId = parseMetaLeadFormId(req.params.formId);
    if (!formId) {
      sendError(res, 400, 'VAL_001', 'formId is invalid');
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    try {
      const assignedByUserId = await sequelize.transaction((transaction) =>
        resolveAssignedByUserId(req, transaction)
      );
      const data = await saveMetaFormAssignment({
        formId,
        formName: typeof body.formName === 'string' ? body.formName : typeof body.form_name === 'string' ? body.form_name : null,
        enabled: body.enabled === undefined ? undefined : body.enabled === true || body.enabled === 'true',
        dealerIds: body.dealerIds ?? body.dealer_ids,
        activeLimitPerDealer: body.activeLimitPerDealer ?? body.active_limit_per_dealer,
        assignedByUserId
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      logError('Meta form assignment save failed', error, { formId });
      sendError(res, 500, 'SYS_001', 'Internal server error');
    }
  };

  const postFormAssign = async (req: Request, res: Response): Promise<void> => {
    const formId = parseMetaLeadFormId(req.params.formId);
    if (!formId) {
      sendError(res, 400, 'VAL_001', 'formId is invalid');
      return;
    }
    try {
      const assignedByUserId = await sequelize.transaction((transaction) =>
        resolveAssignedByUserId(req, transaction)
      );
      const data = await syncMetaFormIntoCalling(formId, { assignedByUserId, emitSocket: true });
      res.status(200).json({ success: true, data });
    } catch (error) {
      logError('Meta form assign failed', error, { formId });
      sendError(res, 500, 'SYS_001', 'Internal server error');
    }
  };

  return {
    listLeadForms,
    listFormLeads,
    syncMetaLeads,
    pageAuth,
    getFormAssignment,
    putFormAssignment,
    postFormAssign
  };
};

export const metaLeadAdsController = createMetaLeadAdsController();
