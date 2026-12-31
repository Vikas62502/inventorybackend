import { randomUUID } from 'crypto';
import { Op, Sequelize } from 'sequelize';
import CallingLead from '../../models/CallingLead';
import CallingLeadUploadBatch from '../../models/CallingLeadUploadBatch';
import DealerLeadAssignment from '../../models/DealerLeadAssignment';
import User from '../../models/User';
import { logWarn } from '../loggerHelper';
import { emitCallingUploadsUpdated } from '../realtime';
import Dealer from '../../models/Dealer';
import { autoAssignDeepcallAgents, loadAgentDealerMap, loadDeepcallAgents } from './agentDealers';
import { isAllowedDeepcallDealerMobile } from './dealerMobiles';
import { resolveDeepcallReportAgent } from './reportAgent';

const DEEPCALL_BATCH_ID = 'deepcall-calling';
const POOL_DEALER_ID = 'unassigned';
const OPEN_STATUSES = new Set(['queued', 'active', 'assigned', 'in_progress', 'rescheduled']);

const sequelizeWhereMappedAgent = () =>
  Sequelize.literal(`(
    jsonb_typeof(payload->'aH') = 'array'
    AND jsonb_array_length(payload->'aH') > 0
  ) OR length(right(regexp_replace(COALESCE(payload->>'masterAgentNumber', ''), '[^0-9]', '', 'g'), 10)) = 10`);

export type DeepcallCallingImportResult = {
  imported: number;
  assigned: number;
  labeled: number;
  skipped: number;
};

const lastTen = (value: unknown): string => {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(-10);
};

const text = (value: unknown): string => String(value ?? '').trim();

const contactName = (payload: Record<string, unknown>, mobile: string): string => {
  const contact = payload.contactInfo && typeof payload.contactInfo === 'object'
    ? (payload.contactInfo as Record<string, unknown>)
    : null;
  const name = text(contact?.name || contact?.firstName || payload.cName || payload.customerName);
  return name || `DeepCall ${mobile}`;
};

async function systemAssignedBy(): Promise<string> {
  const admin = await User.findOne({
    where: { role: { [Op.in]: ['super-admin', 'super-admin-manager', 'admin'] }, is_active: true },
    attributes: ['id'],
    order: [['created_at', 'ASC']]
  });
  if (!admin) throw new Error('No active admin user found for DeepCall assignment');
  return admin.id;
}

async function ensureDeepcallBatch(assignedBy: string, dealerId: string): Promise<void> {
  const existing = await CallingLeadUploadBatch.findByPk(DEEPCALL_BATCH_ID);
  if (!existing) {
    await CallingLeadUploadBatch.create({
      id: DEEPCALL_BATCH_ID,
      fileName: 'deepcall',
      uploadedBy: assignedBy,
      uploadedAt: new Date(),
      rowCount: 0,
      assignedDealers: [dealerId],
      sourceType: 'deepcall'
    });
    return;
  }
  const dealers = Array.isArray(existing.assignedDealers) ? existing.assignedDealers : [];
  if (!dealers.includes(dealerId)) {
    await existing.update({ assignedDealers: [...dealers, dealerId] });
  }
}

async function latestAssignment(leadId: string): Promise<DealerLeadAssignment | null> {
  return DealerLeadAssignment.findOne({
    where: { leadId },
    order: [['assignedAt', 'DESC'], ['id', 'DESC']]
  });
}

/** Put one answered DeepCall call into the dealer mapped to that DeepCall agent id. */
export async function importDeepcallReportIntoCalling(report: {
  callId?: string | null;
  cNumber?: string | null;
  masterAgent?: number | null;
  payload?: object | null;
}): Promise<'imported' | 'assigned' | 'labeled' | 'skipped'> {
  const agentId = (await resolveDeepcallReportAgent(report)) || 0;
  const mobile = lastTen(report.cNumber);
  if (!Number.isInteger(agentId) || agentId <= 0 || mobile.length !== 10) return 'skipped';

  const dealerId = (await loadAgentDealerMap()).get(agentId)?.dealerId || null;
  if (!dealerId) return 'skipped';
  const dealer = await Dealer.findByPk(dealerId, { attributes: ['id', 'mobile'] });
  if (!dealer || !isAllowedDeepcallDealerMobile(dealer.mobile)) return 'skipped';

  const assignedBy = await systemAssignedBy();
  await ensureDeepcallBatch(assignedBy, dealerId);

  const payload = report.payload && typeof report.payload === 'object'
    ? (report.payload as Record<string, unknown>)
    : {};
  let lead = await CallingLead.findOne({
    where: { [Op.or]: [{ mobileNormalized: mobile }, { mobile }] }
  });
  let created = false;
  if (!lead) {
    lead = await CallingLead.create({
      id: randomUUID(),
      batchId: DEEPCALL_BATCH_ID,
      name: contactName(payload, mobile),
      mobile,
      mobileNormalized: mobile,
      leadSource: 'deepcall',
      platform: 'deepcall',
      externalId: report.callId ? `deepcall:${report.callId}` : null,
      rawPayload: { sourceType: 'deepcall', leadSource: 'deepcall', callId: report.callId || null, masterAgent: agentId }
    } as any);
    created = true;
  }

  const current = await latestAssignment(lead.id);
  const status = String(current?.status || '').toLowerCase();
  const owner = String(current?.dealerId || '');
  const open = Boolean(current && OPEN_STATUSES.has(status));

  if (open && owner && owner !== POOL_DEALER_ID && owner !== dealerId) {
    const ownerDealer = await Dealer.findByPk(owner, { attributes: ['id', 'mobile'] });
    const fromCallReport = Boolean(report.callId) || String(lead.externalId || '').startsWith('deepcall:');
    if (!fromCallReport || isAllowedDeepcallDealerMobile(ownerDealer?.mobile)) return 'skipped';
    await current!.update({ dealerId });
    return 'assigned';
  }

  if (!lead.leadSource && (!current || owner === dealerId || owner === POOL_DEALER_ID || !owner)) {
    await lead.update({ leadSource: 'deepcall' });
  }

  if (open && owner === dealerId) return lead.leadSource === 'deepcall' || created ? 'labeled' : 'skipped';
  if (current && status === 'completed') {
    return lead.leadSource === 'deepcall' ? 'labeled' : 'skipped';
  }

  if (current && (owner === POOL_DEALER_ID || !owner)) {
    await current.update({
      dealerId,
      status: 'assigned',
      assignedAt: new Date(),
      assignedBy,
      action: null,
      callRemark: null,
      nextFollowUpAt: null,
      actionAt: null
    });
  } else if (!current) {
    await DealerLeadAssignment.create({
      id: randomUUID(),
      leadId: lead.id,
      dealerId,
      assignedBy,
      assignedAt: new Date(),
      status: 'assigned'
    });
  } else {
    return 'skipped';
  }

  if (!lead.leadSource) await lead.update({ leadSource: 'deepcall' });
  return created ? 'imported' : 'assigned';
}

/** Existing answered DeepCall reports whose agent id is mapped to a dealer. */
export async function backfillDeepcallCallsIntoCalling(): Promise<DeepcallCallingImportResult> {
  const result: DeepcallCallingImportResult = { imported: 0, assigned: 0, labeled: 0, skipped: 0 };
  try {
    const agents = await loadDeepcallAgents();
    await autoAssignDeepcallAgents(agents);
  } catch (error) {
    logWarn('DeepCall agent dealer match skipped before calling import', {
      message: error instanceof Error ? error.message : String(error)
    });
  }

  const DeepcallCallReport = (await import('../../models/DeepcallCallReport')).default;
  const reports = await DeepcallCallReport.findAll({
    where: {
      [Op.or]: [
        { masterAgent: { [Op.ne]: null } },
        sequelizeWhereMappedAgent()
      ]
    },
    order: [['receivedAt', 'ASC']]
  });

  let changed = 0;
  for (const report of reports) {
    try {
      const agentId = await resolveDeepcallReportAgent({
        masterAgent: report.masterAgent,
        payload: report.payload
      });
      if (!agentId) {
        result.skipped += 1;
        continue;
      }
      if (report.masterAgent !== agentId) await report.update({ masterAgent: agentId });
      const outcome = await importDeepcallReportIntoCalling({
        callId: report.callId,
        cNumber: report.cNumber,
        masterAgent: agentId,
        payload: report.payload
      });
      result[outcome] += 1;
      if (outcome === 'imported' || outcome === 'assigned') changed += 1;
    } catch (error) {
      result.skipped += 1;
      logWarn('DeepCall calling import skipped', {
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  if (changed > 0) {
    const batch = await CallingLeadUploadBatch.findByPk(DEEPCALL_BATCH_ID);
    if (batch) {
      const rowCount = await CallingLead.count({ where: { batchId: DEEPCALL_BATCH_ID } });
      await batch.update({ rowCount });
    }
    emitCallingUploadsUpdated({
      reason: 'deepcall_assign',
      imported: result.imported,
      assigned: result.assigned,
      alertKind: 'new_lead',
      voiceText: 'New lead received',
      syncedAt: new Date().toISOString()
    });
  }
  return result;
}
