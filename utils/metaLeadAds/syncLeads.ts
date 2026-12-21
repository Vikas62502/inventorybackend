import { randomUUID } from 'crypto';
import { QueryTypes } from 'sequelize';
import { getMetaLeadAdsConfig } from '../../config/metaLeadAds';
import sequelize from '../../config/database';
import MetaLeadAd from '../../models/MetaLeadAd';
import { logError, logInfo, logWarn } from '../loggerHelper';
import {
  getLeadFormsWithLeads,
  type MetaGraphRequestOptions,
  type MetaLeadRecord
} from './graphClient';
import { mapMetaLead, type MappedMetaLead } from './mapLead';

export type MetaLeadSyncResult = {
  fetched: number;
  inserted: number;
  updated: number;
  unchanged: number;
  failed: number;
};

export type MetaLeadAdStore = {
  upsert(record: MappedMetaLead): Promise<'inserted' | 'updated' | 'unchanged'>;
};

const META_LEAD_SYNC_LOCK_KEY = 87231001;

export class MetaLeadSyncBusyError extends Error {
  constructor() {
    super('Meta lead synchronization is already running');
    this.name = 'MetaLeadSyncBusyError';
  }
}

const lockAcquired = (value: unknown): boolean =>
  value === true || value === 't' || value === 'true' || value === 1;

/** Serialize Meta lead sync across processes that share this database. */
export const withMetaLeadSyncLock = async <T>(work: () => Promise<T>): Promise<T> => {
  return sequelize.transaction(async (transaction) => {
    const rows = (await sequelize.query(
      'SELECT pg_try_advisory_xact_lock(:lockKey) AS locked',
      {
        replacements: { lockKey: META_LEAD_SYNC_LOCK_KEY },
        transaction,
        type: QueryTypes.SELECT
      }
    )) as Array<{ locked: unknown }>;
    if (!lockAcquired(rows[0]?.locked)) {
      throw new MetaLeadSyncBusyError();
    }
    return work();
  });
};

const isUniqueConstraintError = (error: unknown): boolean => {
  const err = error as { name?: string; parent?: { code?: string }; original?: { code?: string } };
  return (
    err?.name === 'SequelizeUniqueConstraintError' ||
    err?.parent?.code === '23505' ||
    err?.original?.code === '23505'
  );
};

const valuesFromMapped = (record: MappedMetaLead) => ({
  pageId: record.pageId,
  formId: record.formId,
  formName: record.formName,
  fullName: record.fullName,
  phoneNumber: record.phoneNumber,
  email: record.email,
  fieldData: record.fieldData,
  createdTime: record.createdTime,
  adId: record.adId,
  adName: record.adName,
  campaignId: record.campaignId,
  campaignName: record.campaignName,
  adsetId: record.adsetId,
  rawResponse: record.rawResponse
});

const sameJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

const sameTime = (left: Date | string | null | undefined, right: Date | string | null | undefined): boolean => {
  if (!left && !right) return true;
  if (!left || !right) return false;
  return new Date(left).getTime() === new Date(right).getTime();
};

const storedLeadUnchanged = (
  row: MetaLeadAd,
  values: ReturnType<typeof valuesFromMapped>
): boolean =>
  row.pageId === values.pageId &&
  row.formId === values.formId &&
  row.formName === values.formName &&
  row.fullName === values.fullName &&
  row.phoneNumber === values.phoneNumber &&
  row.email === values.email &&
  sameJson(row.fieldData, values.fieldData) &&
  sameTime(row.createdTime, values.createdTime) &&
  row.adId === values.adId &&
  row.adName === values.adName &&
  row.campaignId === values.campaignId &&
  row.campaignName === values.campaignName &&
  row.adsetId === values.adsetId;

export const sequelizeMetaLeadAdStore: MetaLeadAdStore = {
  async upsert(record) {
    const existing = await MetaLeadAd.findOne({ where: { metaLeadId: record.metaLeadId } });
    if (existing) {
      const values = valuesFromMapped(record);
      if (storedLeadUnchanged(existing, values)) return 'unchanged';
      await existing.update(values);
      return 'updated';
    }
    try {
      await MetaLeadAd.create({
        id: randomUUID(),
        metaLeadId: record.metaLeadId,
        ...valuesFromMapped(record)
      });
      return 'inserted';
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const raced = await MetaLeadAd.findOne({ where: { metaLeadId: record.metaLeadId } });
      if (!raced) throw error;
      const values = valuesFromMapped(record);
      if (storedLeadUnchanged(raced, values)) return 'unchanged';
      await raced.update(values);
      return 'updated';
    }
  }
};

const isActiveForm = (status: string | null | undefined): boolean => {
  const value = String(status || '').trim().toUpperCase();
  return !value || value === 'ACTIVE';
};

export const syncMetaLeadAds = async (options?: {
  store?: MetaLeadAdStore;
  graph?: MetaGraphRequestOptions;
  fetchForms?: typeof getLeadFormsWithLeads;
}): Promise<MetaLeadSyncResult> => {
  const result: MetaLeadSyncResult = { fetched: 0, inserted: 0, updated: 0, unchanged: 0, failed: 0 };
  const store = options?.store || sequelizeMetaLeadAdStore;
  const config = options?.graph?.config || getMetaLeadAdsConfig();
  const fetchForms = options?.fetchForms || getLeadFormsWithLeads;

  let forms: Awaited<ReturnType<typeof getLeadFormsWithLeads>>;
  try {
    forms = await fetchForms({ ...options?.graph, config });
  } catch (error) {
    logError('Meta Lead Ads sync failed while fetching forms', error, {
      pageId: config.pageId
    });
    throw error;
  }

  for (const form of forms) {
    try {
      if (!isActiveForm(form.status)) continue;
      if (form.leadsError) {
        result.failed += 1;
        logWarn('Meta Lead Ads form lead pagination failed', {
          formId: form.id,
          reason: 'form_leads_failed'
        });
      }
      const leads: MetaLeadRecord[] = Array.isArray(form.leadsList) ? form.leadsList : [];
      for (const lead of leads) {
        result.fetched += 1;
        try {
          const mapped = mapMetaLead(lead, {
            pageId: config.pageId,
            formId: form.id,
            formName: form.name || null
          });
          if (!mapped) {
            result.failed += 1;
            continue;
          }
          const outcome = await store.upsert(mapped);
          if (outcome === 'inserted') result.inserted += 1;
          else if (outcome === 'unchanged') result.unchanged += 1;
          else result.updated += 1;
        } catch {
          result.failed += 1;
          logWarn('Meta Lead Ads lead upsert failed', {
            formId: form.id,
            reason: 'upsert_failed'
          });
        }
      }
    } catch {
      result.failed += 1;
      logWarn('Meta Lead Ads form sync failed', {
        formId: form?.id || null,
        reason: 'form_sync_failed'
      });
    }
  }

  logInfo('Meta Lead Ads sync completed', {
    fetched: result.fetched,
    inserted: result.inserted,
    updated: result.updated,
    unchanged: result.unchanged,
    failed: result.failed,
    formCount: forms.length
  });

  return result;
};

export const syncMetaLeadAdsSafe = async (
  options?: Parameters<typeof syncMetaLeadAds>[0]
): Promise<MetaLeadSyncResult> => {
  try {
    return await syncMetaLeadAds(options);
  } catch (error) {
    logError('Meta Lead Ads sync failed', error);
    throw error;
  }
};
