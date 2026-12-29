import { Request, Response } from 'express';
import { Op } from 'sequelize';
import {
  Customer,
  Quotation,
  Subvendor,
  SubvendorLedger,
  SubvendorLeaserPayment
} from '../models/index-quotation';
import { logError } from '../utils/loggerHelper';
import { publicLeaserPayment, publicLedger, publicSubvendor, roundInr } from '../utils/subvendorApi';
import { loadSiteAdditionFieldsMap } from '../utils/siteAdditionExpenses';
import { loadDealerOfficeOtherExpenseFieldsMap } from '../utils/dealerOfficeOtherExpenses';
import { loadDealerInstallerApprovedQueue } from './workflowController';

const fail = (res: Response, status: number, code: string, message: string): void => {
  res.status(status).json({ success: false, error: { code, message } });
};

const paidFromPhases = (phases: unknown): number => {
  if (!Array.isArray(phases)) return 0;
  return phases.reduce((sum, phase) => {
    const paid = roundInr((phase as { paidAmount?: unknown; paid_amount?: unknown })?.paidAmount
      ?? (phase as { paid_amount?: unknown })?.paid_amount);
    return sum + Math.max(0, paid);
  }, 0);
};

/**
 * GET /api/dealers/me/leaser
 * Read-only Dealer Office leaser for the logged-in dealer.
 * Includes every approved current file. Remaining balance does not hide a file.
 */
export const getMyDealerLeaser = async (req: Request, res: Response): Promise<void> => {
  const dealerId = String(req.dealer?.id ?? req.user?.id ?? '').trim();
  try {
    if (!dealerId) {
      fail(res, 403, 'DEALER_OFFICE_ONLY', 'Dealer Office leaser is only for Dealer Office logins');
      return;
    }
    const vendor = await Subvendor.findOne({
      where: { kind: 'office_inside', dealerId }
    });
    if (!vendor) {
      res.json({
        success: true,
        data: { dealerOffice: false, vendor: null, payments: [], ledger: [], files: [] }
      });
      return;
    }

    const quotations = await Quotation.findAll({
      where: {
        dealerId,
        status: 'approved',
        isCurrent: true
      },
      include: [{ model: Customer, as: 'customer', attributes: ['firstName', 'lastName', 'mobile'], required: false }],
      order: [['createdAt', 'DESC']]
    });
    const ids = quotations.map((row) => String(row.id));
    // Accounts picks the current file per customer itself, so cover every approved file of this dealer.
    const approvedRows = await Quotation.findAll({
      where: { dealerId, status: 'approved' },
      attributes: ['id'],
      raw: true
    });
    const ledgerIds = approvedRows.map((row) => String(row.id));
    const [ledgerRows, payments, siteAddition, otherExpenses, installerQueue] = await Promise.all([
      ledgerIds.length
        ? SubvendorLedger.findAll({ where: { quotationId: { [Op.in]: ledgerIds } } })
        : Promise.resolve([]),
      SubvendorLeaserPayment.findAll({
        where: { vendorId: vendor.id },
        order: [
          ['sortOrder', 'ASC'],
          ['createdAt', 'ASC']
        ]
      }),
      loadSiteAdditionFieldsMap(ids),
      loadDealerOfficeOtherExpenseFieldsMap(ids),
      loadDealerInstallerApprovedQueue(dealerId)
    ]);
    const ledgerById = new Map(ledgerRows.map((row) => [String(row.quotationId), row]));

    const files = quotations.map((quotation) => {
      const plain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
      const customer = (plain.customer || {}) as Record<string, unknown>;
      const ledger = ledgerById.get(String(quotation.id));
      const site = siteAddition.get(String(quotation.id));
      const other = otherExpenses.get(String(quotation.id));
      const paidAmount = paidFromPhases(plain.paymentPhases);
      const subtotal = roundInr(plain.subtotal);
      const discount = roundInr(plain.discountAmount);
      const bankFees = roundInr(plain.bankFees);
      const name = `${String(customer.firstName || '').trim()} ${String(customer.lastName || '').trim()}`.trim();
      return {
        quotationId: String(quotation.id),
        customerName: name || 'Unknown customer',
        customerMobile: String(customer.mobile || '').trim(),
        systemKw: Number(plain.systemKw) || 0,
        subtotal,
        discountAmount: discount,
        bankFees,
        paidAmount,
        paymentType: plain.paymentType || plain.paymentMode || '',
        loanAmount: roundInr(plain.loanAmount),
        cashAmount: roundInr(plain.cashAmount),
        proposal: roundInr(ledger?.proposal ?? plain.proposal),
        pi: roundInr(ledger?.pi),
        fileCharges: roundInr(ledger?.fileCharges),
        others: roundInr(ledger?.others),
        accountExpenses: roundInr(ledger?.accountExpenses),
        officeExpenses: roundInr(site?.siteAdditionTotal),
        otherExpense: roundInr(other?.dealerOfficeOtherExpenseTotal),
        finalSettlementApplied: Boolean(plain.finalSettlementApplied)
      };
    });

    res.json({
      success: true,
      data: {
        dealerOffice: true,
        vendor: publicSubvendor(vendor.get({ plain: true })),
        payments: payments.map((row) => publicLeaserPayment(row.get({ plain: true }))),
        // Same ledger rows Accounts reads, limited to this dealer's files.
        ledger: ledgerRows.map((row) => ({
          ...publicLedger(row.get({ plain: true })),
          dealerId,
          dealer_id: dealerId
        })),
        installerQueue,
        files
      }
    });
  } catch (error) {
    logError('GET /dealers/me/leaser failed', error, { dealerId });
    fail(res, 500, 'SYS_001', 'Failed to load Dealer Office leaser');
  }
};
