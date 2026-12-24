import { QueryTypes } from 'sequelize';
import { v4 as uuidv4 } from 'uuid';
import { sequelize } from '../models';
import {
  classifyDemapEligibility,
  isDemapEligible,
  type DemapActionInput,
  type DemapEligibility
} from './demapLeadEligibility';

export type DemapDateRange = { fromDate: string; toDate: string };

export type DemapLeadRow = {
  id: string;
  leadId: string;
  name: string;
  mobile: string;
  city: string | null;
  state: string | null;
  dealerId: string | null;
  dealerName: string | null;
  action: string | null;
  statusText: string | null;
  eligibility: DemapEligibility;
  createdAt: string | null;
  actionAt: string | null;
};

type LeadRecord = {
  id: string;
  name: string;
  mobile: string;
  mobileNormalized: string;
  city: string | null;
  state: string | null;
  createdAt: Date | string | null;
};

type AssignmentRecord = {
  leadId: string;
  dealerId: string;
  assignedBy: string;
  status: string;
  action: string | null;
  callRemark: string | null;
  nextFollowUpAt: Date | string | null;
  actionAt: Date | string | null;
  followUpStage: number | null;
};

type HistoryRecord = DemapActionInput & {
  leadId: string;
  actionAt: Date | string | null;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const parseDemapDateRange = (input: {
  date?: unknown;
  fromDate?: unknown;
  toDate?: unknown;
  from_date?: unknown;
  to_date?: unknown;
}): DemapDateRange | null => {
  const single = String(input.date ?? '').trim();
  const from = String(input.fromDate ?? input.from_date ?? single).trim();
  const to = String(input.toDate ?? input.to_date ?? single ?? from).trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) return null;
  return { fromDate: from, toDate: to };
};

export const normalizeDemapMobile = (value: unknown): string | null => {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length > 10) return digits.slice(-10);
  return null;
};

const asIso = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const inRange = (value: Date | string | null | undefined, range: DemapDateRange): boolean => {
  if (!value) return false;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
  return day >= range.fromDate && day <= range.toDate;
};

const nextYmd = (ymd: string): string => {
  const [year, month, day] = ymd.split('-').map((part) => Number(part));
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return next.toISOString().slice(0, 10);
};

const rangeBounds = (range: DemapDateRange): { fromTs: string; toTs: string } => ({
  fromTs: `${range.fromDate}T00:00:00+05:30`,
  toTs: `${nextYmd(range.toDate)}T00:00:00+05:30`
});

export const listOpenDemappedMobiles = async (): Promise<string[]> => {
  const rows = await sequelize.query<{ mobileNormalized: string }>(
    `SELECT "mobile_normalized" AS "mobileNormalized"
       FROM calling_lead_demaps
      WHERE "resumed_at" IS NULL`,
    { type: QueryTypes.SELECT }
  );
  return [...new Set(rows.map((row) => String(row.mobileNormalized || '')).filter(Boolean))];
};

const loadOpenDemappedMobiles = async (): Promise<Set<string>> => {
  return new Set(await listOpenDemappedMobiles());
};

const loadLeadsByIdsOrMobiles = async (leadIds: string[], mobiles: string[]): Promise<LeadRecord[]> => {
  const ids = [...new Set(leadIds.map((id) => String(id || '').trim()).filter(Boolean))];
  const phones = [...new Set(mobiles.map((mobile) => String(mobile || '').trim()).filter(Boolean))];
  if (!ids.length && !phones.length) return [];
  const clauses: string[] = [];
  const replacements: Record<string, unknown> = {};
  if (ids.length) {
    clauses.push('id IN (:leadIds)');
    replacements.leadIds = ids;
  }
  if (phones.length) {
    clauses.push('"mobileNormalized" IN (:mobiles)');
    replacements.mobiles = phones;
  }
  return sequelize.query<LeadRecord>(
    `SELECT id, name, mobile, "mobileNormalized", city, state, "createdAt"
       FROM calling_leads
      WHERE ${clauses.join(' OR ')}`,
    { replacements, type: QueryTypes.SELECT }
  );
};

const loadLatestActions = async (leadIds: string[]): Promise<Map<string, HistoryRecord>> => {
  const latest = new Map<string, HistoryRecord>();
  if (!leadIds.length) return latest;
  const rows = await sequelize.query<HistoryRecord>(
    `SELECT DISTINCT ON ("leadId")
            "leadId", action, "statusLabel", "statusReason", "statusCategory",
            "reasonCategory", "callRemark", "actionAt"
       FROM calling_action_history
      WHERE "leadId" IN (:leadIds)
      ORDER BY "leadId", "actionAt" DESC`,
    { replacements: { leadIds }, type: QueryTypes.SELECT }
  );
  for (const row of rows) latest.set(String(row.leadId), row);
  return latest;
};

const loadAssignments = async (leadIds: string[]): Promise<Map<string, AssignmentRecord>> => {
  const map = new Map<string, AssignmentRecord>();
  if (!leadIds.length) return map;
  const rows = await sequelize.query<AssignmentRecord>(
    `SELECT "leadId", "dealerId", "assignedBy", status, action, "callRemark",
            "nextFollowUpAt", "actionAt", follow_up_stage AS "followUpStage"
       FROM dealer_lead_assignments
      WHERE "leadId" IN (:leadIds)`,
    { replacements: { leadIds }, type: QueryTypes.SELECT }
  );
  for (const row of rows) map.set(String(row.leadId), row);
  return map;
};

const loadQuotationLeadIds = async (leadIds: string[]): Promise<Set<string>> => {
  if (!leadIds.length) return new Set();
  const rows = await sequelize.query<{ callingLeadId: string }>(
    `SELECT DISTINCT calling_lead_id AS "callingLeadId"
       FROM quotations
      WHERE calling_lead_id IN (:leadIds)`,
    { replacements: { leadIds }, type: QueryTypes.SELECT }
  );
  return new Set(rows.map((row) => String(row.callingLeadId)).filter(Boolean));
};

const toRow = (
  lead: LeadRecord,
  assignment: AssignmentRecord | undefined,
  history: HistoryRecord | undefined,
  eligibility: DemapEligibility,
  dealerName: string | null = null
): DemapLeadRow => ({
  id: lead.id,
  leadId: lead.id,
  name: lead.name,
  mobile: lead.mobileNormalized || lead.mobile,
  city: lead.city,
  state: lead.state,
  dealerId: assignment?.dealerId || null,
  dealerName,
  action: history?.action || assignment?.action || null,
  statusText: history?.statusLabel || history?.statusReason || null,
  eligibility,
  createdAt: asIso(lead.createdAt),
  actionAt: asIso(history?.actionAt || assignment?.actionAt || null)
});

type DemapListRecord = LeadRecord & {
  dealerId: string | null;
  dealerName: string | null;
  action: string | null;
  statusLabel: string | null;
  statusReason: string | null;
  statusCategory: string | null;
  reasonCategory: string | null;
  callRemark: string | null;
  actionAt: Date | string | null;
  assignmentAction: string | null;
  assignmentRemark: string | null;
  assignmentActionAt: Date | string | null;
  hasQuotation: boolean;
};

const yieldToEventLoop = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

export const listDemapLeads = async (range: DemapDateRange): Promise<DemapLeadRow[]> => {
  const demapped = await loadOpenDemappedMobiles();
  const bounds = rangeBounds(range);
  const leads = await sequelize.query<DemapListRecord>(
    `WITH range_ids AS (
       SELECT id
         FROM calling_leads
        WHERE "createdAt" >= :fromTs AND "createdAt" < :toTs
       UNION
       SELECT "leadId" AS id
         FROM calling_action_history
        WHERE "actionAt" >= :fromTs AND "actionAt" < :toTs
     ),
     range_leads AS (
       SELECT cl.id, cl.name, cl.mobile, cl."mobileNormalized", cl.city, cl.state, cl."createdAt"
         FROM calling_leads cl
         JOIN range_ids r ON r.id = cl.id
     ),
     latest AS (
       SELECT DISTINCT ON (h."leadId")
              h."leadId", h.action, h."statusLabel", h."statusReason", h."statusCategory",
              h."reasonCategory", h."callRemark", h."actionAt"
         FROM calling_action_history h
         JOIN range_ids r ON r.id = h."leadId"
        ORDER BY h."leadId", h."actionAt" DESC
     )
     SELECT r.id, r.name, r.mobile, r."mobileNormalized", r.city, r.state, r."createdAt",
            a."dealerId",
            NULLIF(TRIM(CONCAT(COALESCE(d."firstName", ''), ' ', COALESCE(d."lastName", ''))), '') AS "dealerName",
            l.action, l."statusLabel", l."statusReason", l."statusCategory", l."reasonCategory", l."callRemark", l."actionAt",
            a.action AS "assignmentAction", a."callRemark" AS "assignmentRemark", a."actionAt" AS "assignmentActionAt",
            EXISTS (
              SELECT 1 FROM quotations q WHERE q.calling_lead_id = r.id
            ) AS "hasQuotation"
       FROM range_leads r
       LEFT JOIN latest l ON l."leadId" = r.id
       LEFT JOIN dealer_lead_assignments a ON a."leadId" = r.id
       LEFT JOIN dealers d ON d.id = a."dealerId"
      ORDER BY r.name ASC`,
    { replacements: bounds, type: QueryTypes.SELECT }
  );

  const rows: DemapLeadRow[] = [];
  for (let index = 0; index < leads.length; index += 1) {
    const lead = leads[index];
    if (index > 0 && index % 400 === 0) await yieldToEventLoop();
    if (demapped.has(String(lead.mobileNormalized))) continue;
    const history = lead.action || lead.statusLabel || lead.callRemark
      ? {
          leadId: lead.id,
          action: lead.action,
          statusLabel: lead.statusLabel,
          statusReason: lead.statusReason,
          statusCategory: lead.statusCategory,
          reasonCategory: lead.reasonCategory,
          callRemark: lead.callRemark,
          actionAt: lead.actionAt
        }
      : undefined;
    const assignment = lead.dealerId || lead.assignmentAction || lead.assignmentRemark
      ? {
          leadId: lead.id,
          dealerId: lead.dealerId || '',
          assignedBy: '',
          status: '',
          action: lead.assignmentAction,
          callRemark: lead.assignmentRemark,
          nextFollowUpAt: null,
          actionAt: lead.assignmentActionAt,
          followUpStage: null
        }
      : undefined;
    const dated = inRange(lead.createdAt, range) || inRange(history?.actionAt || assignment?.actionAt, range);
    if (!dated) continue;
    const eligibility = classifyDemapEligibility(history || assignment || null, Boolean(lead.hasQuotation));
    if (!isDemapEligible(eligibility)) continue;
    rows.push(toRow(lead, assignment, history, eligibility, lead.dealerName || null));
  }
  return rows;
};

let demapListCache: { key: string; at: number; rows: DemapLeadRow[] } | null = null;
let demapListInflight: { key: string; promise: Promise<DemapLeadRow[]> } | null = null;

export const clearDemapListCache = (): void => {
  demapListCache = null;
};

export const listDemapLeadsCached = async (range: DemapDateRange): Promise<DemapLeadRow[]> => {
  const key = `${range.fromDate}:${range.toDate}`;
  if (demapListCache && demapListCache.key === key && Date.now() - demapListCache.at < 120000) {
    return demapListCache.rows;
  }
  if (demapListInflight && demapListInflight.key === key) return demapListInflight.promise;
  const promise = listDemapLeads(range)
    .then((rows) => {
      demapListCache = { key, at: Date.now(), rows };
      return rows;
    })
    .finally(() => {
      if (demapListInflight?.promise === promise) demapListInflight = null;
    });
  demapListInflight = { key, promise };
  return promise;
};

export type DemapRequest = {
  range: DemapDateRange | null;
  leadIds: string[];
  mobiles: string[];
  resumeJourneyOnReupload: boolean;
  demappedBy: string;
  demappedByName: string;
  historyBatchId: string;
  historySource: string;
  historyFileName: string;
  historyRequestedCount: number;
};

export type DemapHistoryRow = {
  id: string;
  source: string;
  fileName: string | null;
  fromDate: string | null;
  toDate: string | null;
  requestedCount: number;
  demappedCount: number;
  demappedBy: string | null;
  demappedByName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

const stringList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item || '').trim()).filter(Boolean);
};

const clip = (value: unknown, max: number): string => String(value ?? '').trim().slice(0, max);

export const readDemapRequest = (
  body: Record<string, unknown>,
  demappedBy: string,
  demappedByName = ''
): DemapRequest => ({
  range: parseDemapDateRange(body),
  leadIds: stringList(body.leadIds ?? body.lead_ids),
  mobiles: stringList(body.mobiles)
    .map((mobile) => normalizeDemapMobile(mobile))
    .filter((mobile): mobile is string => Boolean(mobile)),
  resumeJourneyOnReupload: body.resumeJourneyOnReupload !== false && body.resume_journey_on_reupload !== false,
  demappedBy,
  demappedByName: clip(demappedByName || body.demappedByName, 120),
  historyBatchId: clip(body.historyBatchId ?? body.history_batch_id, 50),
  historySource: clip(body.historySource ?? body.source, 20) || 'list',
  historyFileName: clip(body.historyFileName ?? body.fileName ?? body.file_name, 255),
  historyRequestedCount: Math.max(0, Number(body.historyRequestedCount ?? body.requestedCount) || 0)
});

export class DemapNotEligibleError extends Error {
  code = 'DEMAP_NOT_ELIGIBLE';
  mobiles: string[];
  constructor(mobiles: string[]) {
    super('These leads are follow-up or interested and cannot be demapped');
    this.mobiles = mobiles;
  }
}

export const demapLeads = async (request: DemapRequest): Promise<{ demapped: number; leadIds: string[] }> => {
  let targets: DemapLeadRow[];
  if (request.leadIds.length || request.mobiles.length) {
    const leads = await loadLeadsByIdsOrMobiles(request.leadIds, request.mobiles);
    const leadIds = leads.map((lead) => String(lead.id));
    const [history, assignments, quotations] = await Promise.all([
      loadLatestActions(leadIds),
      loadAssignments(leadIds),
      loadQuotationLeadIds(leadIds)
    ]);
    const pool = leads.map((lead) => {
      const latest = history.get(String(lead.id));
      const assignment = assignments.get(String(lead.id));
      const eligibility = classifyDemapEligibility(latest || assignment || null, quotations.has(String(lead.id)));
      return toRow(lead, assignment, latest, eligibility);
    });
    const poolById = new Map(pool.map((row) => [row.leadId, row]));
    const poolByMobile = new Map<string, DemapLeadRow>();
    for (const row of pool) {
      const key = normalizeDemapMobile(row.mobile);
      if (key) poolByMobile.set(key, row);
    }
    const selected: DemapLeadRow[] = [];
    const blocked: string[] = [];
    const addSelected = (row: DemapLeadRow) => {
      if (!selected.some((item) => item.leadId === row.leadId)) selected.push(row);
    };

    if (request.leadIds.length) {
      for (const id of request.leadIds) {
        const row = poolById.get(id);
        if (!row || !isDemapEligible(row.eligibility)) blocked.push(row?.mobile || id);
        else addSelected(row);
      }
    }
    if (request.mobiles.length) {
      for (const mobile of request.mobiles) {
        const row = poolByMobile.get(mobile);
        if (!row) {
          if (!request.leadIds.length) blocked.push(mobile);
          continue;
        }
        if (!isDemapEligible(row.eligibility)) blocked.push(mobile);
        else addSelected(row);
      }
    }
    if (blocked.length) throw new DemapNotEligibleError([...new Set(blocked)]);
    targets = selected;
  } else {
    targets = request.range ? await listDemapLeads(request.range) : [];
  }

  if (!targets.length) return { demapped: 0, leadIds: [] };

  const leadIds = targets.map((row) => row.leadId);
  const demappedBy = String(request.demappedBy || 'unknown').slice(0, 50);
  const batchSize = 100;
  for (let index = 0; index < targets.length; index += batchSize) {
    const batch = targets.slice(index, index + batchSize);
    const batchIds = batch.map((row) => row.leadId);
    const assignments = await loadAssignments(batchIds);
    const history = await loadLatestActions(batchIds);
    await sequelize.transaction(async (transaction) => {
      for (const row of batch) {
        const assignment = assignments.get(row.leadId) || null;
        const latest = history.get(row.leadId) || null;
        await sequelize.query(
          `INSERT INTO calling_lead_demaps
             (id, lead_id, mobile_normalized, journey_snapshot, demapped_at, demapped_by, resume_on_reupload, resumed_at, batch_id)
           VALUES (:id, :leadId, :mobile, CAST(:snapshot AS jsonb), NOW(), :demappedBy, :resume, NULL, :batchId)`,
          {
            replacements: {
              id: uuidv4(),
              leadId: row.leadId,
              mobile: row.mobile,
              snapshot: JSON.stringify({
                leadId: row.leadId,
                assignment,
                latestAction: latest
              }),
              demappedBy,
              resume: request.resumeJourneyOnReupload,
              batchId: request.historyBatchId || null
            },
            transaction
          }
        );
        await sequelize.query(`DELETE FROM dealer_lead_assignments WHERE "leadId" = :leadId`, {
          replacements: { leadId: row.leadId },
          transaction
        });
      }
    });
  }

  clearDemapListCache();
  await recordDemapHistory(request, targets.length);
  return { demapped: targets.length, leadIds };
};

const recordDemapHistory = async (request: DemapRequest, demappedCount: number): Promise<void> => {
  if (!demappedCount) return;
  const id = request.historyBatchId || uuidv4();
  const requested = request.historyRequestedCount || demappedCount;
  try {
    await sequelize.query(
      `INSERT INTO calling_lead_demap_batches
         (id, source, file_name, from_date, to_date, requested_count, demapped_count, demapped_by, demapped_by_name, created_at, updated_at)
       VALUES
         (:id, :source, :fileName, :fromDate, :toDate, :requested, :demapped, :demappedBy, :demappedByName, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE SET
         demapped_count = calling_lead_demap_batches.demapped_count + EXCLUDED.demapped_count,
         requested_count = GREATEST(calling_lead_demap_batches.requested_count, EXCLUDED.requested_count),
         updated_at = NOW()`,
      {
        replacements: {
          id,
          source: request.historySource || 'list',
          fileName: request.historyFileName || null,
          fromDate: request.range?.fromDate || null,
          toDate: request.range?.toDate || null,
          requested,
          demapped: demappedCount,
          demappedBy: String(request.demappedBy || 'unknown').slice(0, 50),
          demappedByName: request.demappedByName || null
        }
      }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('Could not store demap history', message);
  }
};

export const listDemapHistory = async (limit = 50): Promise<DemapHistoryRow[]> => {
  const rows = await sequelize.query<{
    id: string;
    source: string;
    fileName: string | null;
    fromDate: string | null;
    toDate: string | null;
    requestedCount: number;
    demappedCount: number;
    demappedBy: string | null;
    demappedByName: string | null;
    createdAt: Date | string | null;
    updatedAt: Date | string | null;
  }>(
    `SELECT id, source, file_name AS "fileName", from_date AS "fromDate", to_date AS "toDate",
            requested_count AS "requestedCount", demapped_count AS "demappedCount",
            demapped_by AS "demappedBy", demapped_by_name AS "demappedByName",
            created_at AS "createdAt", updated_at AS "updatedAt"
       FROM calling_lead_demap_batches
      ORDER BY created_at DESC
      LIMIT :limit`,
    { replacements: { limit: Math.min(100, Math.max(1, limit)) }, type: QueryTypes.SELECT }
  );
  return rows.map((row) => ({
    id: String(row.id),
    source: String(row.source || 'list'),
    fileName: row.fileName,
    fromDate: row.fromDate,
    toDate: row.toDate,
    requestedCount: Number(row.requestedCount) || 0,
    demappedCount: Number(row.demappedCount) || 0,
    demappedBy: row.demappedBy,
    demappedByName: row.demappedByName,
    createdAt: asIso(row.createdAt),
    updatedAt: asIso(row.updatedAt)
  }));
};

export const findOpenDemappedMobiles = async (mobiles: string[]): Promise<Set<string>> => {
  const normalized = mobiles.map((mobile) => normalizeDemapMobile(mobile)).filter((mobile): mobile is string => Boolean(mobile));
  if (!normalized.length) return new Set();
  const rows = await sequelize.query<{ mobileNormalized: string }>(
    `SELECT "mobile_normalized" AS "mobileNormalized"
       FROM calling_lead_demaps
      WHERE "resumed_at" IS NULL
        AND "resume_on_reupload" = true
        AND "mobile_normalized" IN (:mobiles)`,
    { replacements: { mobiles: normalized }, type: QueryTypes.SELECT }
  );
  return new Set(rows.map((row) => String(row.mobileNormalized)));
};

type DemapSnapshot = {
  assignment?: AssignmentRecord | null;
};

export const resumeDemappedLead = async (mobile: string): Promise<string | null> => {
  const normalized = normalizeDemapMobile(mobile);
  if (!normalized) return null;
  const rows = await sequelize.query<{ id: string; leadId: string; journeySnapshot: DemapSnapshot | string }>(
    `SELECT id, lead_id AS "leadId", journey_snapshot AS "journeySnapshot"
       FROM calling_lead_demaps
      WHERE "mobile_normalized" = :mobile
        AND "resumed_at" IS NULL
        AND "resume_on_reupload" = true
      ORDER BY "demapped_at" DESC
      LIMIT 1`,
    { replacements: { mobile: normalized }, type: QueryTypes.SELECT }
  );
  const demap = rows[0];
  if (!demap) return null;

  const snapshot =
    typeof demap.journeySnapshot === 'string'
      ? (JSON.parse(demap.journeySnapshot) as DemapSnapshot)
      : demap.journeySnapshot;
  const assignment = snapshot?.assignment || null;

  await sequelize.transaction(async (transaction) => {
    if (assignment?.dealerId) {
      await sequelize.query(
        `INSERT INTO dealer_lead_assignments
           (id, "leadId", "dealerId", "assignedBy", "assignedAt", status, action, "callRemark",
            "nextFollowUpAt", "actionAt", follow_up_stage, "createdAt", "updatedAt")
         VALUES
           (:id, :leadId, :dealerId, :assignedBy, NOW(), :status, :action, :callRemark,
            :nextFollowUpAt, :actionAt, :followUpStage, NOW(), NOW())
         ON CONFLICT ("leadId") DO UPDATE SET
           "dealerId" = EXCLUDED."dealerId",
           status = EXCLUDED.status,
           action = EXCLUDED.action,
           "callRemark" = EXCLUDED."callRemark",
           "nextFollowUpAt" = EXCLUDED."nextFollowUpAt",
           "actionAt" = EXCLUDED."actionAt",
           follow_up_stage = EXCLUDED.follow_up_stage,
           "updatedAt" = NOW()`,
        {
          replacements: {
            id: uuidv4(),
            leadId: demap.leadId,
            dealerId: assignment.dealerId,
            assignedBy: assignment.assignedBy || assignment.dealerId,
            status: assignment.status || 'assigned',
            action: assignment.action,
            callRemark: assignment.callRemark,
            nextFollowUpAt: assignment.nextFollowUpAt,
            actionAt: assignment.actionAt,
            followUpStage: assignment.followUpStage
          },
          transaction
        }
      );
    }
    await sequelize.query(
      `UPDATE calling_lead_demaps SET "resumed_at" = NOW() WHERE id = :id`,
      { replacements: { id: demap.id }, transaction }
    );
  });

  return demap.leadId;
};
