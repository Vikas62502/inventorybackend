import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';

export const DEEPCALL_LAST_TEN_SQL = `right(regexp_replace(COALESCE(c_number, ''), '[^0-9]', '', 'g'), 10)`;

export const deepcallLastTen = (value: unknown): string => String(value ?? '').replace(/\D/g, '').slice(-10);

/** Stored DeepCall numbers are usually 91XXXXXXXXXX. These variants can use the c_number index. */
export const deepcallNumberVariants = (lasts: string[]): string[] => {
  const out = new Set<string>();
  for (const last of lasts) {
    if (last.length !== 10) continue;
    out.add(last);
    out.add(`91${last}`);
    out.add(`+91${last}`);
    out.add(`0${last}`);
    out.add(`+${last}`);
  }
  return Array.from(out);
};

export type DeepcallReportMatchRow = {
  call_id?: string;
  c_number?: string | null;
  last?: string;
  talk_duration?: number | null;
  last_first_duration?: number | null;
  received_at?: Date | string | null;
  payload?: Record<string, unknown> | null;
};

const withLast = (row: DeepcallReportMatchRow): DeepcallReportMatchRow => ({
  ...row,
  last: deepcallLastTen(row.c_number || row.last)
});

/** Latest DeepCall reports for these mobiles. Index lookup first, regex only for leftovers. */
export const loadDeepcallReportsForLasts = async (
  lasts: string[],
  options?: { includePayload?: boolean }
): Promise<DeepcallReportMatchRow[]> => {
  const unique = Array.from(new Set(lasts.filter((value) => value.length === 10)));
  if (!unique.length) return [];

  const includePayload = options?.includePayload !== false;
  const columns = includePayload
    ? 'call_id, c_number, talk_duration, last_first_duration, received_at, payload'
    : 'call_id, c_number';
  const variants = deepcallNumberVariants(unique);
  const matched = variants.length
    ? ((await sequelize.query(
        `SELECT ${columns}
         FROM deepcall_call_reports
         WHERE c_number IN (:variants)
         ORDER BY received_at DESC`,
        { replacements: { variants }, type: QueryTypes.SELECT }
      )) as DeepcallReportMatchRow[])
    : [];

  const found = new Set(matched.map((row) => deepcallLastTen(row.c_number)).filter((value) => value.length === 10));
  const missing = unique.filter((last) => !found.has(last));
  if (!missing.length) return matched.map(withLast);

  const fallback = (await sequelize.query(
    `SELECT ${columns}, ${DEEPCALL_LAST_TEN_SQL} AS last
     FROM deepcall_call_reports
     WHERE ${DEEPCALL_LAST_TEN_SQL} IN (:missing)
     ORDER BY received_at DESC`,
    { replacements: { missing }, type: QueryTypes.SELECT }
  )) as DeepcallReportMatchRow[];

  return [...matched, ...fallback].map(withLast);
};

export const findDeepcallLastTens = async (lasts: string[]): Promise<Set<string>> => {
  const rows = await loadDeepcallReportsForLasts(lasts, { includePayload: false });
  return new Set(rows.map((row) => String(row.last || '')).filter((value) => value.length === 10));
};
