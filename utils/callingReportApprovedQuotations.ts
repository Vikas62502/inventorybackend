/**
 * Calling Reports — synthetic rows for approved / completed quotations (§83 / §CK).
 * Merged into GET /admin/calling-actions so conversions show without FE quotation paging.
 */
import { Op, Sequelize } from 'sequelize';
import { Customer, Dealer, Quotation } from '../models/index-quotation';
import CallingLead from '../models/CallingLead';
import CallingLeadUploadBatch from '../models/CallingLeadUploadBatch';
import { callingActionSourceFields } from './callingQueueSocialFields';
import {
  applyDeepcallSourceToCallingRows,
  callingRowMatchesSourceFilter,
  type CallingReportSourceFilter
} from './deepcall/callingReportSource';

export type ApprovedQuotationSyntheticFilter = {
  dealerId?: string;
  rangeStart?: Date | null;
  rangeEnd?: Date | null;
  search?: string;
  source?: CallingReportSourceFilter | null;
  limit?: number;
};

const SOCIAL_SOURCE_TYPES = new Set([
  'google_sheet',
  'social_media',
  'social',
  'meta',
  'facebook',
  'google',
  'sheet',
  'ads'
]);

const SOCIAL_PLATFORMS = new Set(['ig', 'fb', 'meta', 'instagram', 'facebook']);

const textOrNull = (value: unknown): string | null => {
  const s = String(value ?? '').trim();
  return s ? s : null;
};

const last10 = (mobile: unknown): string => {
  const digits = String(mobile ?? '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const isSocialLead = (
  lead: CallingLead | null | undefined,
  batch: CallingLeadUploadBatch | null | undefined
): boolean => {
  if (!lead) return false;
  const sourceType = String(batch?.sourceType || '').trim().toLowerCase();
  const platform = String(lead.platform || '').trim().toLowerCase();
  return (
    SOCIAL_SOURCE_TYPES.has(sourceType) ||
    Boolean(lead.sheetSourceId) ||
    SOCIAL_PLATFORMS.has(platform) ||
    sourceType.includes('social') ||
    sourceType.includes('sheet') ||
    sourceType.includes('meta')
  );
};

/** Load approved|completed quotations as Calling Reports–shaped rows. */
export const loadApprovedQuotationSyntheticActions = async (
  filter: ApprovedQuotationSyntheticFilter
): Promise<Record<string, unknown>[]> => {
  const limit = Math.min(Math.max(filter.limit ?? 2000, 1), 2000);
  const where: any = {
    status: { [Op.in]: ['approved', 'completed'] }
  };
  if (filter.dealerId) {
    where.dealerId = filter.dealerId;
  }

  const effectiveApprovedAt = Sequelize.fn(
    'COALESCE',
    Sequelize.col('Quotation.statusApprovedAt'),
    Sequelize.col('Quotation.approvedAt'),
    Sequelize.col('Quotation.updatedAt')
  );
  const andClauses: any[] = [];
  if (filter.rangeStart || filter.rangeEnd) {
    const bound: Record<symbol | string, Date> = {};
    if (filter.rangeStart) bound[Op.gte] = filter.rangeStart;
    if (filter.rangeEnd) bound[Op.lte] = filter.rangeEnd;
    andClauses.push(Sequelize.where(effectiveApprovedAt, bound));
  }

  const search = String(filter.search || '').trim();
  if (search) {
    const digits = search.replace(/\D/g, '');
    const needle = digits.length >= 7 ? digits.slice(-10) : '';
    const orClauses: any[] = [
      { id: { [Op.iLike]: `%${search}%` } },
      { '$customer.name$': { [Op.iLike]: `%${search}%` } },
      { '$customer.mobile$': { [Op.iLike]: `%${search}%` } }
    ];
    if (needle) {
      orClauses.push({ '$customer.mobile$': { [Op.iLike]: `%${needle}%` } });
    }
    andClauses.push({ [Op.or]: orClauses });
  }
  if (andClauses.length) {
    where[Op.and] = andClauses;
  }

  const quotations = await Quotation.findAll({
    where,
    include: [
      {
        model: Customer,
        as: 'customer',
        attributes: ['id', 'name', 'mobile'],
        required: false
      }
    ],
    attributes: [
      'id',
      'dealerId',
      'callingLeadId',
      'status',
      'statusApprovedAt',
      'approvedAt',
      'updatedAt'
    ],
    order: [[effectiveApprovedAt, 'DESC']],
    limit
  });

  if (!quotations.length) return [];

  const dealerIds = [
    ...new Set(quotations.map((q) => String(q.dealerId || '').trim()).filter(Boolean))
  ];
  const leadIds = [
    ...new Set(
      quotations.map((q) => String(q.callingLeadId || '').trim()).filter(Boolean)
    )
  ];

  const [dealers, leads] = await Promise.all([
    dealerIds.length
      ? Dealer.findAll({
          where: { id: { [Op.in]: dealerIds } },
          attributes: ['id', 'firstName', 'lastName'],
          raw: true
        })
      : Promise.resolve([]),
    leadIds.length
      ? CallingLead.findAll({
          where: { id: { [Op.in]: leadIds } },
          attributes: [
            'id',
            'batchId',
            'sheetSourceId',
            'platform',
            'campaignName',
            'externalId',
            'name',
            'mobile',
            'altMobile',
            'leadSource'
          ]
        })
      : Promise.resolve([])
  ]);

  const dealerNameMap = new Map<string, string>();
  for (const d of dealers as any[]) {
    dealerNameMap.set(
      String(d.id),
      `${d.firstName || ''} ${d.lastName || ''}`.trim()
    );
  }

  const leadMap = new Map<string, CallingLead>();
  const batchIds: string[] = [];
  for (const lead of leads as CallingLead[]) {
    leadMap.set(lead.id, lead);
    if (lead.batchId) batchIds.push(lead.batchId);
  }

  const batches = batchIds.length
    ? await CallingLeadUploadBatch.findAll({
        where: { id: { [Op.in]: [...new Set(batchIds)] } },
        attributes: ['id', 'fileName', 'sourceType', 'sourceSheetTab']
      })
    : [];
  const batchMap = new Map<string, CallingLeadUploadBatch>();
  for (const b of batches) batchMap.set(b.id, b);

  const rows: Record<string, unknown>[] = [];
  for (const q of quotations) {
    const customer = (q as any).customer || null;
    const dealerId = String(q.dealerId || '');
    const dealerName = dealerNameMap.get(dealerId) || '';
    const leadId = textOrNull(q.callingLeadId) || q.id;
    const lead = q.callingLeadId ? leadMap.get(String(q.callingLeadId)) : null;
    const batch = lead?.batchId ? batchMap.get(lead.batchId) || null : null;
    const social = isSocialLead(lead, batch);

    const actionAt =
      q.statusApprovedAt || q.approvedAt || q.updatedAt || new Date();
    const actionAtIso =
      actionAt instanceof Date ? actionAt.toISOString() : new Date(actionAt).toISOString();
    const name = textOrNull(customer?.name) || textOrNull(lead?.name) || '';
    const mobile = textOrNull(customer?.mobile) || textOrNull(lead?.mobile) || '';

    const sourceFields = callingActionSourceFields({
      sourceType: batch?.sourceType || (social ? 'google_sheet' : 'csv'),
      source_type: batch?.sourceType || (social ? 'google_sheet' : 'csv'),
      sheetSourceId: lead?.sheetSourceId || null,
      platform: lead?.platform || null,
      campaignName: lead?.campaignName || null,
      uploadFileName: batch?.fileName || null,
      externalId: lead?.externalId || null,
      lead: lead
        ? {
            sheetSourceId: lead.sheetSourceId,
            platform: lead.platform,
            campaignName: lead.campaignName,
            externalId: lead.externalId,
            leadSource: lead.leadSource
          }
        : null
    });

    rows.push({
      id: `approved-qt-${q.id}`,
      leadId,
      dealerId,
      dealer_id: dealerId,
      dealerName,
      dealer_name: dealerName,
      name,
      mobile,
      altMobile: lead?.altMobile ? String(lead.altMobile).replace(/\D/g, '').slice(-10) || null : null,
      alt_mobile: lead?.altMobile ? String(lead.altMobile).replace(/\D/g, '').slice(-10) || null : null,
      action: 'called',
      reasonCategory: 'interested',
      callRemark: 'Approved quotation',
      call_remark: 'Approved quotation',
      statusCategory: 'Connected',
      status_category: 'Connected',
      statusText: 'Approved',
      status_text: 'Approved',
      statusLabel: 'Approved',
      statusReason: 'Approved',
      remark: 'Approved',
      isCustomReason: false,
      statusCategoryKey: 'Connected',
      statusCategoryLabel: 'Approved',
      actionAt: actionAtIso,
      action_at: actionAtIso,
      calledAt: actionAtIso,
      called_at: actionAtIso,
      nextFollowUpAt: null,
      customerName: name,
      customerMobile: mobile,
      customerAddress: null,
      createdAt: actionAtIso,
      quotationId: q.id,
      quotation_id: q.id,
      fromApprovedQuotation: true,
      from_approved_quotation: true,
      ...sourceFields
    });
  }

  await applyDeepcallSourceToCallingRows(rows);
  if (!filter.source) return rows;
  return rows.filter((row) => callingRowMatchesSourceFilter(row, filter.source as CallingReportSourceFilter));
};

/** Drop synthetics already covered by a real calling-action (same mobile last-10 + day, or same lead). */
export const dedupeApprovedSyntheticsAgainstActions = (
  synthetics: Record<string, unknown>[],
  actionRows: Record<string, unknown>[]
): Record<string, unknown>[] => {
  const actionKeys = new Set<string>();
  for (const row of actionRows) {
    const mobile = last10(row.customerMobile ?? row.mobile);
    const day = String(row.actionAt || row.action_at || '').slice(0, 10);
    if (mobile && day) actionKeys.add(`${mobile}|${day}`);
    const leadId = textOrNull(row.leadId);
    if (leadId) actionKeys.add(`lead:${leadId}`);
    const qid = textOrNull(row.quotationId ?? row.quotation_id);
    if (qid) actionKeys.add(`qt:${qid}`);
  }

  return synthetics.filter((row) => {
    const qid = textOrNull(row.quotationId ?? row.quotation_id);
    if (qid && actionKeys.has(`qt:${qid}`)) return false;
    const leadId = textOrNull(row.leadId);
    if (leadId && !String(leadId).startsWith('QT-') && actionKeys.has(`lead:${leadId}`)) {
      // Same lead already has an action — still keep approved row if mobile+day differs.
      // Prefer mobile+day dedupe for double-count prevention.
    }
    const mobile = last10(row.customerMobile ?? row.mobile);
    const day = String(row.actionAt || row.action_at || '').slice(0, 10);
    if (mobile && day && actionKeys.has(`${mobile}|${day}`)) return false;
    return true;
  });
};
