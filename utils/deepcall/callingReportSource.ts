import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';

const lastTenDigits = (value: unknown): string => String(value ?? '').replace(/\D/g, '').slice(-10);

const rowMobile = (row: Record<string, any>): string =>
  lastTenDigits(row.customerMobile || row.mobile || row.lead?.mobileNormalized || row.lead?.mobile);

const currentSource = (row: Record<string, any>): string =>
  String(row.leadSource || row.lead_source || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

export type CallingReportSourceFilter = 'social' | 'normal' | 'deepcall' | 'reference' | 'whatsapp_ads';

const ACTION_MOBILE_LAST_TEN_SQL = `right(regexp_replace(COALESCE(NULLIF("CallingActionHistory"."customerMobile", ''), "lead"."mobileNormalized", "lead"."mobile", ''), '[^0-9]', '', 'g'), 10)`;

const LEAD_SOURCE_SQL = `LOWER(COALESCE("lead"."lead_source", ''))`;

const DEEPCALL_MOBILE_MATCH_SQL = `${ACTION_MOBILE_LAST_TEN_SQL} IN (
  SELECT DISTINCT right(regexp_replace(COALESCE(c_number, ''), '[^0-9]', '', 'g'), 10)
  FROM deepcall_call_reports
  WHERE length(right(regexp_replace(COALESCE(c_number, ''), '[^0-9]', '', 'g'), 10)) = 10
)`;

const CUSTOM_SOURCE_SQL = `${LEAD_SOURCE_SQL} IN ('reference', 'whatsapp_ads', 'deepcall', 'social_media', 'social')`;

/** SQL for Calling Reports `source`. Social SQL is the existing social-media match. */
export const callingActionSourceFilterSql = (
  source: CallingReportSourceFilter,
  socialSql: string
): string => {
  if (source === 'social') return socialSql;
  if (source === 'reference') return `${LEAD_SOURCE_SQL} = 'reference'`;
  if (source === 'whatsapp_ads') return `${LEAD_SOURCE_SQL} = 'whatsapp_ads'`;
  if (source === 'deepcall') {
    return `(
      NOT ${socialSql}
      AND ${LEAD_SOURCE_SQL} NOT IN ('reference', 'whatsapp_ads', 'social_media', 'social')
      AND (${LEAD_SOURCE_SQL} = 'deepcall' OR ${DEEPCALL_MOBILE_MATCH_SQL})
    )`;
  }
  return `(
    NOT ${socialSql}
    AND NOT (${CUSTOM_SOURCE_SQL})
    AND NOT (${DEEPCALL_MOBILE_MATCH_SQL})
  )`;
};

export const callingRowMatchesSourceFilter = (
  row: Record<string, any>,
  source: CallingReportSourceFilter
): boolean => {
  const leadSource = currentSource(row);
  const social =
    row.isSocialMedia === true ||
    row.is_social_media === true ||
    leadSource === 'social_media' ||
    leadSource === 'social';
  if (source === 'social') return social;
  if (source === 'reference') return leadSource === 'reference';
  if (source === 'whatsapp_ads') return leadSource === 'whatsapp_ads';
  if (source === 'deepcall') return leadSource === 'deepcall';
  return !social && leadSource !== 'reference' && leadSource !== 'whatsapp_ads' && leadSource !== 'deepcall';
};

/** Calling-data rows whose mobile is on a DeepCall report are named DeepCall. Social and custom sources stay. */
export const applyDeepcallSourceToCallingRows = async <T extends Record<string, any>>(rows: T[]): Promise<T[]> => {
  if (!rows.length) return rows;
  const lasts = Array.from(new Set(rows.map(rowMobile).filter((value) => value.length === 10)));
  if (!lasts.length) return rows;
  try {
    const found = (await sequelize.query(
      `SELECT DISTINCT right(regexp_replace(COALESCE(c_number, ''), '[^0-9]', '', 'g'), 10) AS last
       FROM deepcall_call_reports
       WHERE right(regexp_replace(COALESCE(c_number, ''), '[^0-9]', '', 'g'), 10) IN (:lasts)`,
      { replacements: { lasts }, type: QueryTypes.SELECT }
    )) as Array<{ last?: string }>;
    const matched = new Set(found.map((row) => String(row.last || '')).filter((value) => value.length === 10));
    if (!matched.size) return rows;
    for (const row of rows) {
      if (!matched.has(rowMobile(row))) continue;
      const source = currentSource(row);
      if (source && source !== 'calling_data' && source !== 'calling') continue;
      const sourced = row as T & { leadSource?: string; lead_source?: string };
      sourced.leadSource = 'deepcall';
      sourced.lead_source = 'deepcall';
    }
  } catch {
    return rows;
  }
  return rows;
};
