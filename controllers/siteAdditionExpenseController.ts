import { Request, Response } from 'express';
import { Dealer, Quotation, Visit, VisitAssignment, Visitor } from '../models/index-quotation';
import { AccountManager, User } from '../models';
import { Op } from 'sequelize';
import { assignmentVisitorIdsForRequest } from '../utils/assignableVisitors';
import { isInstallationTeamJwtRole } from '../utils/installationTeamRole';
import { logError } from '../utils/loggerHelper';
import {
  loadSiteAdditionFields,
  normalizeSiteAdditionStage,
  parseSiteAdditionLines,
  upsertSiteAdditionStage,
  verifySiteAdditionStage,
  type SiteAdditionActor,
  type SiteAdditionStage
} from '../utils/siteAdditionExpenses';
import { canAccessSection, hasAdminPanelAccess } from '../utils/userAccess';

const fail = (res: Response, status: number, code: string, message: string): void => {
  res.status(status).json({ success: false, error: { code, message } });
};

const accessLike = (req: Request) => ({
  role: req.user?.role ?? req.dealer?.role,
  access: (req.user as any)?.access ?? (req.dealer as any)?.access,
  permissions: (req.user as any)?.permissions,
  username: req.user?.username ?? req.dealer?.username
});

/** Caller identity from the login token — never from the request body. */
export const resolveSiteAdditionActor = async (req: Request): Promise<SiteAdditionActor> => {
  const userId = String(req.user?.id ?? req.dealer?.id ?? req.visitor?.id ?? '').trim() || null;
  const role = String(req.user?.role ?? req.dealer?.role ?? (req.visitor ? 'visitor' : '')).trim();
  let label = '';
  if (userId) {
    const candidates: Array<() => Promise<any>> = [
      () => Dealer.findByPk(userId),
      () => Visitor.findByPk(userId),
      () => AccountManager.findByPk(userId),
      () => (User as any).findByPk(userId)
    ];
    for (const find of candidates) {
      try {
        const row: any = await find();
        if (!row) continue;
        label =
          `${row.firstName || ''} ${row.lastName || ''}`.trim() ||
          String(row.name || row.username || '').trim();
        if (label) break;
      } catch {
        // try next table
      }
    }
  }
  if (!label) label = String(req.user?.username ?? req.dealer?.username ?? req.visitor?.username ?? '').trim();
  return { userId, label, role };
};

/** Who may submit for which stage (admins: any stage). */
const canSubmitStage = async (
  req: Request,
  stage: SiteAdditionStage,
  quotation: { id: string; dealerId?: string | null }
): Promise<boolean> => {
  if (hasAdminPanelAccess(req) || req.dealer?.role === 'admin') return true;
  const access = accessLike(req);
  switch (stage) {
    case 'dealer':
      return (
        (req.dealer?.role === 'dealer' || canAccessSection(access, 'quotation')) &&
        Boolean(req.dealer?.id) &&
        String(quotation.dealerId) === String(req.dealer!.id)
      );
    case 'visitor': {
      const ids = assignmentVisitorIdsForRequest(req);
      if (!ids.length) return false;
      const visits = await Visit.findAll({
        where: { quotationId: String(quotation.id) },
        attributes: ['id'],
        include: [
          {
            model: VisitAssignment,
            as: 'assignments',
            attributes: ['visitorId'],
            required: true,
            where: { visitorId: { [Op.in]: ids } }
          }
        ]
      });
      return visits.length > 0;
    }
    case 'installation':
      return canAccessSection(access, 'installation') || isInstallationTeamJwtRole(req.user?.role);
    case 'metering':
      return canAccessSection(access, 'metering');
    case 'final_confirmation':
      return canAccessSection(access, 'final_confirmation');
    default:
      return false;
  }
};

/** Accounts write: account-management / hr / Accounts access / admin. */
export const hasAccountsWriteAccess = (req: Request): boolean => {
  const role = String(req.user?.role ?? '').trim().toLowerCase();
  return (
    role === 'account-management' ||
    role === 'hr' ||
    canAccessSection(accessLike(req), 'accounts') ||
    hasAdminPanelAccess(req) ||
    req.dealer?.role === 'admin'
  );
};

/** POST /quotations/:quotationId/site-addition-expenses */
export const submitSiteAdditionExpenses = async (req: Request, res: Response): Promise<void> => {
  try {
    const quotationId = String(req.params.quotationId || req.params.id || '').trim();
    const body = (req.body || {}) as Record<string, unknown>;
    const stage = normalizeSiteAdditionStage(body.stage);
    if (!stage) {
      fail(res, 400, 'VAL_001', 'stage must be one of dealer, visitor, installation, metering, final_confirmation');
      return;
    }
    if (body.lines !== undefined && !Array.isArray(body.lines) && typeof body.lines !== 'string') {
      fail(res, 400, 'VAL_001', 'lines must be an array of { description, amount }');
      return;
    }
    const quotation = await Quotation.findByPk(quotationId, { attributes: ['id', 'dealerId'] });
    if (!quotation) {
      fail(res, 404, 'RES_001', 'Quotation not found');
      return;
    }
    if (!(await canSubmitStage(req, stage, quotation as any))) {
      fail(res, 403, 'AUTH_004', 'Insufficient permissions for this expense stage');
      return;
    }
    const lines = parseSiteAdditionLines(body.lines);
    const proofUrlRaw = body.proofUrl ?? body.proof_url;
    const proofNameRaw = body.proofName ?? body.proof_name;
    const proofUrl = proofUrlRaw !== undefined ? String(proofUrlRaw || '').trim() || null : undefined;
    const proofName = proofNameRaw !== undefined ? String(proofNameRaw || '').trim() || null : undefined;
    const actor = await resolveSiteAdditionActor(req);
    const result = await upsertSiteAdditionStage(String(quotation.id), stage, lines, actor, {
      sourceStatus: 'submitted',
      proofUrl,
      proofName
    });
    const fields = await loadSiteAdditionFields(String(quotation.id));
    const stageApi = fields.siteAdditionExpenses[stage];
    res.json({
      success: true,
      quotationId: quotation.id,
      stage,
      changed: result.changed,
      verification: result.verification,
      ...fields,
      data: { quotationId: quotation.id, stage, ...stageApi, ...fields }
    });
  } catch (error) {
    logError('Submit site addition expenses error', error, { quotationId: req.params.quotationId });
    fail(res, 500, 'SYS_001', 'Internal server error');
  }
};

/** POST /quotations/:quotationId/site-addition-expenses/verify (Accounts only) */
export const verifySiteAdditionExpenses = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasAccountsWriteAccess(req)) {
      fail(res, 403, 'AUTH_004', 'Insufficient permissions');
      return;
    }
    const quotationId = String(req.params.quotationId || req.params.id || '').trim();
    const body = (req.body || {}) as Record<string, unknown>;
    const stage = normalizeSiteAdditionStage(body.stage);
    if (!stage) {
      fail(res, 400, 'VAL_001', 'stage must be one of dealer, visitor, installation, metering, final_confirmation');
      return;
    }
    const decision = String(body.decision ?? '').trim().toLowerCase();
    if (decision !== 'approved' && decision !== 'rejected') {
      fail(res, 400, 'VAL_001', 'decision must be "approved" or "rejected"');
      return;
    }
    const quotation = await Quotation.findByPk(quotationId, { attributes: ['id'] });
    if (!quotation) {
      fail(res, 404, 'RES_001', 'Quotation not found');
      return;
    }
    const actor = await resolveSiteAdditionActor(req);
    const ok = await verifySiteAdditionStage(
      String(quotation.id),
      stage,
      decision,
      actor,
      body.remarks != null ? String(body.remarks) : null
    );
    if (!ok) {
      fail(res, 404, 'RES_001', 'No expenses found for this stage to verify');
      return;
    }
    const fields = await loadSiteAdditionFields(String(quotation.id));
    const stageApi = fields.siteAdditionExpenses[stage];
    res.json({
      success: true,
      quotationId: quotation.id,
      stage,
      ...fields,
      data: { quotationId: quotation.id, stage, ...stageApi, ...fields }
    });
  } catch (error) {
    logError('Verify site addition expenses error', error, { quotationId: req.params.quotationId });
    fail(res, 500, 'SYS_001', 'Internal server error');
  }
};
