import { QueryTypes } from 'sequelize';
import { sequelize } from '../../models';

export type MetaFormLeadsRevision = {
  revision: string;
  total: number;
};

const stamp = (value: unknown): string => {
  if (!value) return '0';
  const time = new Date(value as string | number | Date).getTime();
  return Number.isFinite(time) ? String(time) : '0';
};

const countOf = (value: unknown): number => {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
};

/** Form-wide fingerprint of stored leads plus calling assignment changes. */
export const readMetaFormLeadsRevision = async (formId: string): Promise<MetaFormLeadsRevision> => {
  const leadRows = (await sequelize.query(
    `SELECT COUNT(*)::int AS count,
            MAX(updated_at) AS max_updated,
            MAX(created_at) AS max_created
     FROM meta_lead_ads
     WHERE form_id = :formId`,
    { replacements: { formId }, type: QueryTypes.SELECT }
  )) as Array<{ count?: unknown; max_updated?: unknown; max_created?: unknown }>;

  const lead = leadRows[0] || {};
  const total = countOf(lead.count);

  let assignmentCount = 0;
  let assignmentUpdated = '0';
  let callingUpdated = '0';
  try {
    const assignmentRows = (await sequelize.query(
      `SELECT COUNT(dla.id)::int AS assignment_count,
              MAX(dla."updatedAt") AS assignment_updated,
              MAX(dla."assignedAt") AS assignment_assigned,
              MAX(cl."updatedAt") AS calling_updated
       FROM meta_lead_ads m
       LEFT JOIN calling_leads cl ON cl."externalId" = m.meta_lead_id
       LEFT JOIN dealer_lead_assignments dla ON dla."leadId" = cl.id
       WHERE m.form_id = :formId`,
      { replacements: { formId }, type: QueryTypes.SELECT }
    )) as Array<{
      assignment_count?: unknown;
      assignment_updated?: unknown;
      assignment_assigned?: unknown;
      calling_updated?: unknown;
    }>;
    const assignment = assignmentRows[0] || {};
    assignmentCount = countOf(assignment.assignment_count);
    assignmentUpdated = stamp(assignment.assignment_updated || assignment.assignment_assigned);
    callingUpdated = stamp(assignment.calling_updated);
  } catch {
    assignmentCount = 0;
  }

  return {
    total,
    revision: [
      'v1',
      String(total),
      stamp(lead.max_updated),
      stamp(lead.max_created),
      String(assignmentCount),
      assignmentUpdated,
      callingUpdated
    ].join('.')
  };
};

/** Meta lead ids whose stored row or calling assignment changed after `since`. */
export const listMetaLeadIdsChangedSince = async (
  formId: string,
  since: Date
): Promise<string[]> => {
  const rows = (await sequelize.query(
    `SELECT DISTINCT m.meta_lead_id AS meta_lead_id
     FROM meta_lead_ads m
     LEFT JOIN calling_leads cl ON cl."externalId" = m.meta_lead_id
     LEFT JOIN dealer_lead_assignments dla ON dla."leadId" = cl.id
     WHERE m.form_id = :formId
       AND (
         m.updated_at > :since
         OR m.created_at > :since
         OR cl."updatedAt" > :since
         OR dla."updatedAt" > :since
         OR dla."assignedAt" > :since
       )`,
    { replacements: { formId, since }, type: QueryTypes.SELECT }
  )) as Array<{ meta_lead_id?: unknown }>;

  return rows
    .map((row) => String(row.meta_lead_id || '').trim())
    .filter(Boolean);
};
