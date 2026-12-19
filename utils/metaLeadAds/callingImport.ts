import { randomUUID } from 'crypto';
import { Op } from 'sequelize';
import CallingLead from '../../models/CallingLead';
import CallingLeadUploadBatch from '../../models/CallingLeadUploadBatch';
import DealerLeadAssignment from '../../models/DealerLeadAssignment';
import MetaLeadAd from '../../models/MetaLeadAd';
import MetaLeadFormAssignment from '../../models/MetaLeadFormAssignment';
import { User } from '../../models';
import { Dealer } from '../../models/index-quotation';
import { buildFormCustomerNote, humanizeFormAnswer, type FormAnswer } from '../callingLeadFormFields';
import { emitCallingUploadsUpdated } from '../realtime';
import { logError, logInfo, logWarn } from '../loggerHelper';

const POOL_DEALER_ID = 'unassigned';
const OPEN_STATUSES = ['assigned', 'active', 'in_progress'];
const IDENTITY_FIELDS = new Set([
  'full_name',
  'phone_number',
  'email',
  'inbox_url',
  'phone_number_verified'
]);

export type MetaFormAssignmentView = {
  formId: string;
  formName: string | null;
  enabled: boolean;
  dealerIds: string[];
  activeLimitPerDealer: number;
  batchId: string | null;
  imported: number;
  assigned: number;
  unassigned: number;
};

const normalizeMobile = (value: unknown): string | null => {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length > 10) return digits.slice(-10);
  return null;
};

const fieldKey = (name: unknown): string =>
  String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

const questionLabel = (name: string): string =>
  name
    .replace(/[_?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (ch) => ch.toUpperCase());

export const metaLeadFormAnswers = (fieldData: unknown): FormAnswer[] => {
  if (!Array.isArray(fieldData)) return [];
  const answers: FormAnswer[] = [];
  for (const entry of fieldData) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as { name?: unknown; values?: unknown };
    const key = fieldKey(row.name);
    if (!key || IDENTITY_FIELDS.has(key)) continue;
    const values = Array.isArray(row.values)
      ? row.values.map((item) => humanizeFormAnswer(item)).filter(Boolean)
      : [];
    if (!values.length) continue;
    answers.push({ question: questionLabel(String(row.name || key)), answer: values.join(', ') });
  }
  return answers;
};

export const metaLeadPriority = (fieldData: unknown, formAnswers?: FormAnswer[]): string | null => {
  const answers = formAnswers || metaLeadFormAnswers(fieldData);
  const timeline = answers.find((row) => /planning to install|install solar/i.test(row.question));
  if (timeline?.answer) return timeline.answer;
  return null;
};

const dealerIdList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((item) => String(item || '').trim())
        .filter((id) => id && id.toLowerCase() !== POOL_DEALER_ID)
    )
  );
};

const isAdminDealer = (dealer: { username?: string | null; role?: string | null }): boolean => {
  const username = String(dealer.username || '')
    .trim()
    .toLowerCase();
  const role = String(dealer.role || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  return username === 'admin' || role === 'admin' || role === 'super-admin' || role === 'superadmin';
};

const callingDealerIds = async (value: unknown): Promise<string[]> => {
  const ids = dealerIdList(value);
  if (!ids.length) return [];
  const rows = await Dealer.findAll({
    where: { id: { [Op.in]: ids } },
    attributes: ['id', 'username', 'role']
  });
  const adminIds = new Set(rows.filter((row) => isAdminDealer(row)).map((row) => String(row.id)));
  return ids.filter((id) => !adminIds.has(id));
};

const shuffle = <T>(items: T[]): T[] => {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
};

const resolveAssignedBy = async (): Promise<string> => {
  const admin = await User.findOne({
    where: { role: { [Op.in]: ['super-admin', 'super-admin-manager', 'admin'] }, is_active: true },
    attributes: ['id'],
    order: [['created_at', 'ASC']]
  });
  return admin?.id || '1';
};

const ensurePoolDealer = async (): Promise<void> => {
  const existing = await Dealer.findByPk(POOL_DEALER_ID, { attributes: ['id'] });
  if (!existing) {
    throw new Error('Calling pool dealer is missing');
  }
};

const campaignForMetaLead = (lead: MetaLeadAd): string | null => {
  const formName = String(lead.formName || '').trim();
  if (formName) return formName;
  const campaign = String(lead.campaignName || '').trim();
  return campaign || null;
};

const ensureFormBatch = async (
  assignment: MetaLeadFormAssignment,
  assignedBy: string
): Promise<CallingLeadUploadBatch> => {
  if (assignment.batchId) {
    const existing = await CallingLeadUploadBatch.findByPk(assignment.batchId);
    if (existing) {
      await existing.update({
        assignedDealers: await callingDealerIds(assignment.dealerIds),
        sourceType: 'meta',
        sourceSheetTab: assignment.formName || existing.sourceSheetTab,
        fileName: `Meta · ${assignment.formName || assignment.formId}`
      });
      return existing;
    }
  }

  const batch = await CallingLeadUploadBatch.create({
    id: randomUUID(),
    fileName: `Meta · ${assignment.formName || assignment.formId}`,
    uploadedBy: assignedBy,
    uploadedAt: new Date(),
    rowCount: 0,
    assignedDealers: await callingDealerIds(assignment.dealerIds),
    sourceType: 'meta',
    sourceSheetTab: assignment.formName || assignment.formId
  });
  await assignment.update({ batchId: batch.id });
  return batch;
};

const latestAssignment = async (leadId: string): Promise<DealerLeadAssignment | null> =>
  DealerLeadAssignment.findOne({
    where: { leadId },
    order: [
      ['assignedAt', 'DESC'],
      ['createdAt', 'DESC']
    ]
  });

const importOneMetaLead = async (
  lead: MetaLeadAd,
  batch: CallingLeadUploadBatch,
  assignedBy: string
): Promise<'imported' | 'updated' | 'skipped'> => {
  const mobile = normalizeMobile(lead.phoneNumber);
  if (!mobile) return 'skipped';

  const formAnswers = metaLeadFormAnswers(lead.fieldData);
  const priority = metaLeadPriority(lead.fieldData, formAnswers);
  const campaignName = campaignForMetaLead(lead);
  const email = String(lead.email || '').trim() || null;
  const addressField = Array.isArray(lead.fieldData)
    ? (lead.fieldData as Array<{ name?: string; values?: string[] }>).find(
        (row) => fieldKey(row?.name) === 'street_address'
      )
    : null;
  const address = addressField?.values?.map((item) => String(item || '').trim()).filter(Boolean).join(', ') || null;
  const customerNote = buildFormCustomerNote(email || '', formAnswers, [campaignName || ''].filter(Boolean));
  const rawPayload = {
    sourceType: 'meta',
    source_type: 'meta',
    metaLeadId: lead.metaLeadId,
    formId: lead.formId,
    formName: lead.formName,
    campaignName,
    adName: lead.adName,
    priority,
    fieldData: lead.fieldData
  };

  const existing =
    (await CallingLead.findOne({ where: { externalId: lead.metaLeadId } })) ||
    (await CallingLead.findOne({ where: { mobileNormalized: mobile } }));

  if (existing) {
    const patch: Record<string, unknown> = {};
    if (!existing.formAnswers && formAnswers.length) patch.formAnswers = formAnswers;
    if (!existing.email && email) patch.email = email;
    if (!existing.address && address) patch.address = address;
    if (!existing.customerNote && customerNote) patch.customerNote = customerNote;
    if (campaignName && existing.campaignName !== campaignName) patch.campaignName = campaignName;
    if (!existing.adName && lead.adName) patch.adName = lead.adName;
    if (!existing.platform) patch.platform = 'meta';
    if (!existing.leadSource) patch.leadSource = 'social_media';
    if (!existing.externalId) patch.externalId = lead.metaLeadId;
    if (!existing.batchId) patch.batchId = batch.id;
    if (!existing.rawPayload) patch.rawPayload = rawPayload;
    if (!existing.sheetLeadStatus) patch.sheetLeadStatus = 'CREATED';
    if (Object.keys(patch).length) await existing.update(patch);

    const assignment = await latestAssignment(existing.id);
    if (!assignment) {
      await DealerLeadAssignment.create({
        id: randomUUID(),
        leadId: existing.id,
        dealerId: POOL_DEALER_ID,
        assignedBy,
        assignedAt: new Date(),
        status: 'assigned'
      });
    }
    return 'updated';
  }

  const created = await CallingLead.create({
    id: randomUUID(),
    batchId: batch.id,
    name: String(lead.fullName || '').trim() || 'Meta lead',
    mobile,
    mobileNormalized: mobile,
    address,
    customerNote,
    email,
    leadSource: 'social_media',
    formAnswers: formAnswers.length ? formAnswers : null,
    rawPayload,
    externalId: lead.metaLeadId,
    platform: 'meta',
    campaignName,
    adName: lead.adName || null,
    sheetLeadStatus: 'CREATED',
    sheetCreatedTime: lead.createdTime || null
  });

  await DealerLeadAssignment.create({
    id: randomUUID(),
    leadId: created.id,
    dealerId: POOL_DEALER_ID,
    assignedBy,
    assignedAt: new Date(),
    status: 'assigned'
  });
  return 'imported';
};

const openCountByDealer = async (dealerIds: string[]): Promise<Map<string, number>> => {
  const counts = new Map<string, number>();
  for (const id of dealerIds) counts.set(id, 0);
  if (!dealerIds.length) return counts;

  const rows = await DealerLeadAssignment.findAll({
    where: {
      dealerId: { [Op.in]: dealerIds },
      status: { [Op.in]: OPEN_STATUSES }
    },
    attributes: ['dealerId']
  });
  for (const row of rows) {
    const id = String(row.dealerId);
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
};

export const assignMetaFormLeads = async (
  formId: string,
  assignedByUserId?: string
): Promise<{ assigned: number }> => {
  const assignment = await MetaLeadFormAssignment.findByPk(formId);
  if (!assignment?.enabled) return { assigned: 0 };
  const dealerIds = await callingDealerIds(assignment.dealerIds);
  if (!dealerIds.length || !assignment.batchId) return { assigned: 0 };

  await ensurePoolDealer();
  const assignedBy = assignedByUserId || (await resolveAssignedBy());
  const limit = Math.max(1, Math.min(50, assignment.activeLimitPerDealer || 1));
  const openCounts = await openCountByDealer(dealerIds);

  const leads = await CallingLead.findAll({
    where: { batchId: assignment.batchId },
    order: [
      ['createdAt', 'ASC'],
      ['id', 'ASC']
    ]
  });

  let assigned = 0;
  for (const lead of leads) {
    const current = await latestAssignment(lead.id);
    if (!current) continue;
    const status = String(current.status || '').toLowerCase();
    if (status === 'completed' || status === 'closed' || status === 'done') continue;
    if (current.dealerId && current.dealerId !== POOL_DEALER_ID) continue;

    const available = shuffle(dealerIds.filter((id) => (openCounts.get(id) || 0) < limit));
    const picked = available[0];
    if (!picked) break;

    await current.update({
      dealerId: picked,
      status: 'assigned',
      assignedAt: new Date(),
      assignedBy,
      action: null,
      callRemark: null,
      nextFollowUpAt: null,
      actionAt: null
    });
    openCounts.set(picked, (openCounts.get(picked) || 0) + 1);
    assigned += 1;
  }

  return { assigned };
};

export const syncMetaFormIntoCalling = async (
  formId: string,
  opts?: { assignedByUserId?: string; emitSocket?: boolean }
): Promise<MetaFormAssignmentView> => {
  const assignment = await MetaLeadFormAssignment.findByPk(formId);
  if (!assignment) {
    return {
      formId,
      formName: null,
      enabled: false,
      dealerIds: [],
      activeLimitPerDealer: 1,
      batchId: null,
      imported: 0,
      assigned: 0,
      unassigned: 0
    };
  }

  let imported = 0;
  if (assignment.enabled && (await callingDealerIds(assignment.dealerIds)).length) {
    await ensurePoolDealer();
    const assignedBy = opts?.assignedByUserId || (await resolveAssignedBy());
    const batch = await ensureFormBatch(assignment, assignedBy);
    const stored = await MetaLeadAd.findAll({
      where: { formId },
      order: [
        ['createdTime', 'ASC'],
        ['createdAt', 'ASC']
      ]
    });
    for (const lead of stored) {
      try {
        const outcome = await importOneMetaLead(lead, batch, assignedBy);
        if (outcome === 'imported') imported += 1;
      } catch (error) {
        logWarn('Meta lead calling import skipped', {
          formId,
          reason: error instanceof Error ? error.message : 'import_failed'
        });
      }
    }
    const leadCount = await CallingLead.count({ where: { batchId: batch.id } });
    await batch.update({ rowCount: leadCount });
    await assignMetaFormLeads(formId, assignedBy);
  }

  const view = await readMetaFormAssignment(formId);
  if (opts?.emitSocket !== false && (imported > 0 || view.assigned > 0)) {
    emitCallingUploadsUpdated({
      reason: 'meta_assign',
      formId,
      imported,
      assigned: view.assigned,
      social: true,
      alertKind: 'new_lead',
      voiceText: 'New lead social media',
      syncedAt: new Date().toISOString()
    });
  }
  return { ...view, imported };
};

export const syncEnabledMetaFormsIntoCalling = async (): Promise<void> => {
  const rows = await MetaLeadFormAssignment.findAll({ where: { enabled: true } });
  for (const row of rows) {
    try {
      await syncMetaFormIntoCalling(row.formId, { emitSocket: true });
    } catch (error) {
      logError('Meta form calling sync failed', error, { formId: row.formId });
    }
  }
};

export const importMetaLeadIfFormEnabled = async (metaLeadId: string): Promise<void> => {
  const lead = await MetaLeadAd.findOne({ where: { metaLeadId } });
  if (!lead?.formId) return;
  const assignment = await MetaLeadFormAssignment.findByPk(lead.formId);
  if (!assignment?.enabled || !(await callingDealerIds(assignment.dealerIds)).length) return;
  await syncMetaFormIntoCalling(lead.formId, { emitSocket: true });
};

export const readMetaFormAssignment = async (formId: string): Promise<MetaFormAssignmentView> => {
  const assignment = await MetaLeadFormAssignment.findByPk(formId);
  const batchId = assignment?.batchId || null;
  let assigned = 0;
  let unassigned = 0;
  if (batchId) {
    const leads = await CallingLead.findAll({ where: { batchId }, attributes: ['id'] });
    for (const lead of leads) {
      const current = await latestAssignment(lead.id);
      if (current?.dealerId && current.dealerId !== POOL_DEALER_ID) assigned += 1;
      else unassigned += 1;
    }
  }
  return {
    formId,
    formName: assignment?.formName || null,
    enabled: Boolean(assignment?.enabled),
    dealerIds: await callingDealerIds(assignment?.dealerIds),
    activeLimitPerDealer: assignment?.activeLimitPerDealer || 1,
    batchId,
    imported: assigned + unassigned,
    assigned,
    unassigned
  };
};

export const saveMetaFormAssignment = async (opts: {
  formId: string;
  formName?: string | null;
  enabled?: boolean;
  dealerIds?: unknown;
  activeLimitPerDealer?: unknown;
  assignedByUserId?: string;
}): Promise<MetaFormAssignmentView> => {
  const formId = String(opts.formId || '').trim();
  const [assignment] = await MetaLeadFormAssignment.findOrCreate({
    where: { formId },
    defaults: {
      formId,
      formName: opts.formName || null,
      enabled: false,
      dealerIds: [],
      activeLimitPerDealer: 1
    }
  });

  const nextDealers =
    opts.dealerIds !== undefined ? await callingDealerIds(opts.dealerIds) : await callingDealerIds(assignment.dealerIds);
  const limitRaw = Number(opts.activeLimitPerDealer);
  const nextLimit =
    opts.activeLimitPerDealer !== undefined && Number.isFinite(limitRaw)
      ? Math.max(1, Math.min(50, Math.floor(limitRaw)))
      : assignment.activeLimitPerDealer || 1;

  await assignment.update({
    formName: opts.formName || assignment.formName,
    enabled: opts.enabled !== undefined ? Boolean(opts.enabled) : assignment.enabled,
    dealerIds: nextDealers,
    activeLimitPerDealer: nextLimit
  });

  const view = await syncMetaFormIntoCalling(formId, {
    assignedByUserId: opts.assignedByUserId,
    emitSocket: true
  });
  logInfo('Meta form assignment saved', {
    formId,
    enabled: view.enabled,
    dealerCount: view.dealerIds.length,
    assigned: view.assigned,
    unassigned: view.unassigned
  });
  return view;
};

export const assignmentFieldsForMetaLeads = async (
  metaLeadIds: string[]
): Promise<Map<string, { assignedDealerId: string | null; assignedDealerName: string | null; priority: string | null }>> => {
  const result = new Map<string, { assignedDealerId: string | null; assignedDealerName: string | null; priority: string | null }>();
  const ids = metaLeadIds.map((id) => String(id || '').trim()).filter(Boolean);
  if (!ids.length) return result;

  const leads = await CallingLead.findAll({
    where: { externalId: { [Op.in]: ids } },
    attributes: ['id', 'externalId', 'formAnswers', 'rawPayload']
  });
  const dealerIds = new Set<string>();
  const assignmentByLead = new Map<string, DealerLeadAssignment>();
  for (const lead of leads) {
    const current = await latestAssignment(lead.id);
    if (current) assignmentByLead.set(lead.id, current);
    if (current?.dealerId && current.dealerId !== POOL_DEALER_ID) dealerIds.add(current.dealerId);
  }
  const dealers = dealerIds.size
    ? await Dealer.findAll({
        where: { id: { [Op.in]: Array.from(dealerIds) } },
        attributes: ['id', 'firstName', 'lastName']
      })
    : [];
  const dealerName = new Map(
    dealers.map((dealer) => [dealer.id, `${dealer.firstName || ''} ${dealer.lastName || ''}`.trim()])
  );

  for (const lead of leads) {
    const current = assignmentByLead.get(lead.id);
    const assignedDealerId =
      current?.dealerId && current.dealerId !== POOL_DEALER_ID ? current.dealerId : null;
    const raw = lead.rawPayload && typeof lead.rawPayload === 'object' ? (lead.rawPayload as Record<string, unknown>) : null;
    result.set(String(lead.externalId), {
      assignedDealerId,
      assignedDealerName: assignedDealerId ? dealerName.get(assignedDealerId) || null : null,
      priority: raw?.priority ? String(raw.priority) : metaLeadPriority(null, Array.isArray(lead.formAnswers) ? (lead.formAnswers as FormAnswer[]) : [])
    });
  }
  return result;
};
