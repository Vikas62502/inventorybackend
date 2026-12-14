import { Request, Response } from 'express';
import { Quotation } from '../models/index-quotation';
import { logError } from '../utils/loggerHelper';
import { canAccessSection, hasAdminPanelAccess } from '../utils/userAccess';
import { resolveSiteAdditionActor } from './siteAdditionExpenseController';
import {
  buildDealerOfficeOtherExpenseApiFields,
  isDealerOfficeInside,
  listDealerOfficeOtherExpenses,
  normalizeOtherExpenseLines,
  OTHER_EXPENSE_VERIFICATION,
  upsertDealerOfficeOtherExpense,
  verifyDealerOfficeOtherExpense,
  type OtherExpenseVerification
} from '../utils/dealerOfficeOtherExpenses';

const fail = (res: Response, status: number, code: string, message: string): void => {
  res.status(status).json({ success: false, error: { code, message } });
};

const accessLike = (req: Request) => ({
  role: req.user?.role ?? req.dealer?.role,
  access: (req.user as any)?.access ?? (req.dealer as any)?.access,
  permissions: (req.user as any)?.permissions,
  username: req.user?.username ?? req.dealer?.username
});

const isAccountsOrAdmin = (req: Request): boolean => {
  if (hasAdminPanelAccess(req) || req.dealer?.role === 'admin') return true;
  const role = String(req.user?.role ?? req.dealer?.role ?? '').trim().toLowerCase();
  if (role === 'account-management' || role === 'account_management' || role === 'account') return true;
  return canAccessSection(accessLike(req), 'accounts');
};

/**
 * GET /api/dealers/me/dealer-office
 * True only when a subvendors row exists with kind = 'office_inside' AND dealer_id = this dealer.
 */
export const getMyDealerOfficeStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const dealerId = String(req.dealer?.id ?? req.user?.id ?? '').trim();
    const isOffice = dealerId ? await isDealerOfficeInside(dealerId) : false;
    res.json({
      success: true,
      dealerOffice: isOffice,
      officeInside: isOffice,
      isDealerOffice: isOffice,
      data: {
        dealerOffice: isOffice,
        officeInside: isOffice,
        isDealerOffice: isOffice
      }
    });
  } catch (error) {
    logError('GET /dealers/me/dealer-office failed', error, { dealerId: req.dealer?.id ?? req.user?.id });
    fail(res, 500, 'SYS_001', 'Failed to check Dealer Office status');
  }
};

/**
 * POST /api/quotations/:quotationId/dealer-office-other-expenses
 * Dealer-only, own quotation, office_inside subvendor only.
 */
export const submitDealerOfficeOtherExpenses = async (req: Request, res: Response): Promise<void> => {
  try {
    const quotationId = String(req.params.quotationId || req.params.id || '').trim();
    if (!quotationId) {
      fail(res, 404, 'QUOTATION_NOT_FOUND', 'Quotation not found');
      return;
    }

    const quotation = await Quotation.findByPk(quotationId, { attributes: ['id', 'dealerId'] });
    if (!quotation) {
      fail(res, 404, 'QUOTATION_NOT_FOUND', 'Quotation not found');
      return;
    }

    const callerId = String(req.dealer?.id ?? req.user?.id ?? '').trim();
    if (!callerId || String(quotation.dealerId || '') !== callerId) {
      fail(res, 403, 'OTHER_EXPENSE_FORBIDDEN', 'Only the quotation dealer may submit Dealer Office other expenses');
      return;
    }

    const isOffice = await isDealerOfficeInside(callerId);
    if (!isOffice) {
      fail(res, 403, 'DEALER_OFFICE_ONLY', 'Only Dealer Office (office_inside) dealers may submit other expenses');
      return;
    }

    const lines = normalizeOtherExpenseLines(req.body?.lines);
    if (!lines.length) {
      fail(res, 400, 'OTHER_EXPENSE_EMPTY', 'At least one positive line amount is required');
      return;
    }

    const missingLineProof = lines.some((line) => !line.proofUrl || !/^https?:\/\//i.test(line.proofUrl));
    if (missingLineProof) {
      fail(
        res,
        400,
        'OTHER_EXPENSE_PROOF',
        'Every expense line with a positive amount requires its own http(s) proofUrl'
      );
      return;
    }

    const bodyLabel = String(req.body?.submittedByLabel ?? req.body?.submitted_by_label ?? '').trim();
    const actor = bodyLabel ? { label: bodyLabel } : await resolveSiteAdditionActor(req);

    const row = await upsertDealerOfficeOtherExpense({
      quotationId: String(quotation.id),
      dealerId: callerId,
      lines,
      submittedByLabel: actor.label || null,
      proofUrl: lines[0].proofUrl,
      proofName: lines[0].proofName
    });

    const fields = buildDealerOfficeOtherExpenseApiFields(row);
    res.json({
      success: true,
      ...fields,
      data: {
        quotationId: String(quotation.id),
        ...fields
      }
    });
  } catch (error) {
    logError('POST /quotations/:id/dealer-office-other-expenses failed', error, {
      quotationId: req.params.quotationId
    });
    fail(res, 500, 'SYS_001', 'Failed to save Dealer Office other expenses');
  }
};

/**
 * POST /api/quotations/:quotationId/dealer-office-other-expenses/verify
 * Accounts or admin only.
 */
export const verifyDealerOfficeOtherExpenses = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isAccountsOrAdmin(req)) {
      fail(res, 403, 'OTHER_EXPENSE_FORBIDDEN', 'Only Accounts or Admin may verify Dealer Office other expenses');
      return;
    }

    const quotationId = String(req.params.quotationId || req.params.id || '').trim();
    if (!quotationId) {
      fail(res, 404, 'QUOTATION_NOT_FOUND', 'Quotation not found');
      return;
    }

    const decisionRaw = String(req.body?.decision ?? '').trim().toLowerCase();
    if (decisionRaw !== 'approved' && decisionRaw !== 'rejected') {
      fail(res, 400, 'OTHER_EXPENSE_DECISION', 'decision must be approved or rejected');
      return;
    }

    const quotation = await Quotation.findByPk(quotationId, { attributes: ['id'] });
    if (!quotation) {
      fail(res, 404, 'QUOTATION_NOT_FOUND', 'Quotation not found');
      return;
    }

    const actor = await resolveSiteAdditionActor(req);
    const remarksRaw = req.body?.remarks ?? req.body?.verifyRemarks ?? req.body?.verify_remarks;
    const verifyRemarks = remarksRaw !== undefined && remarksRaw !== null ? String(remarksRaw).trim() || null : null;

    const row = await verifyDealerOfficeOtherExpense({
      quotationId: String(quotation.id),
      decision: decisionRaw,
      verifiedByLabel: actor.label || null,
      verifyRemarks
    });

    if (!row) {
      fail(res, 404, 'OTHER_EXPENSE_NOT_FOUND', 'No Dealer Office other expense submitted for this quotation');
      return;
    }

    const fields = buildDealerOfficeOtherExpenseApiFields(row);
    res.json({
      success: true,
      ...fields,
      data: {
        quotationId: String(quotation.id),
        ...fields
      }
    });
  } catch (error) {
    logError('POST /quotations/:id/dealer-office-other-expenses/verify failed', error, {
      quotationId: req.params.quotationId
    });
    fail(res, 500, 'SYS_001', 'Failed to verify Dealer Office other expenses');
  }
};

/**
 * GET /api/quotations/dealer-office-other-expenses?verification=pending|approved|rejected
 * Optional Accounts / Admin list.
 */
export const listDealerOfficeOtherExpensesForAccounts = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isAccountsOrAdmin(req)) {
      fail(res, 403, 'OTHER_EXPENSE_FORBIDDEN', 'Only Accounts or Admin may list Dealer Office other expenses');
      return;
    }

    const vRaw = String(req.query.verification || '').trim().toLowerCase();
    const verification = (OTHER_EXPENSE_VERIFICATION as readonly string[]).includes(vRaw)
      ? (vRaw as OtherExpenseVerification)
      : undefined;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(
      Math.max(parseInt(String(req.query.limit || '250'), 10) || 250, 1),
      1000
    );

    const { items, pagination } = await listDealerOfficeOtherExpenses({
      verification,
      page,
      limit
    });
    res.json({
      success: true,
      data: {
        items,
        records: items,
        total: pagination.total,
        pagination
      }
    });
  } catch (error) {
    logError('GET /quotations/dealer-office-other-expenses failed', error);
    fail(res, 500, 'SYS_001', 'Failed to list Dealer Office other expenses');
  }
};
