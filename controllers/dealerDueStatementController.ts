import { Request, Response } from 'express';
import { logError } from '../utils/loggerHelper';
import { sendWhatsAppTemplate, whatsappCommConfigured } from '../utils/whatsappComm';
import {
  adminPasswordMatches,
  clearUnlockFailures,
  dealerPasswordMatches,
  dealerStatementButtonParam,
  dealerStatementUrl,
  ensureAdminDueStatement,
  ensureDealerDueStatement,
  findDealerDueStatement,
  findDealerDueStatementByToken,
  formatStatementDate,
  istYmd,
  buildDealerDueSnapshot,
  dealerDueStatementHasBalance,
  listActiveDealersForStatements,
  markDealerDueWhatsApp,
  normalizeWhatsAppMobile,
  recordUnlockFailure,
  refreshStatementIfToday,
  statementMatchesLink,
  statementWhatsAppAmounts,
  unlockAttemptAllowed,
  ADMIN_DUE_STATEMENT_ID,
  type DealerDueStatementRow
} from '../utils/dealerDueStatement';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function fail(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ success: false, error: { code, message } });
}

function publicMeta(statement: DealerDueStatementRow) {
  return {
    locked: true,
    dealerId: statement.dealerId,
    statementDate: statement.statementDate,
    dealerName: statement.dealerName,
    url: dealerStatementUrl(statement)
  };
}

function unlockedPayload(statement: DealerDueStatementRow) {
  return {
    locked: false,
    dealerId: statement.dealerId,
    statementDate: statement.statementDate,
    dealerName: statement.dealerName,
    url: dealerStatementUrl(statement),
    snapshot: statement.snapshot
  };
}

async function loadStatementFromRequest(req: Request): Promise<DealerDueStatementRow | null> {
  const token = String(req.params.token || req.query.token || req.body?.token || '').trim();
  if (!token) return null;
  const statement = await findDealerDueStatementByToken(token);
  if (!statement) return null;
  const dealerId = String(req.params.dealerId || req.query.dealerId || req.body?.dealerId || '').trim();
  const statementDate = String(req.params.date || req.query.date || req.body?.date || '').trim();
  if (!statementMatchesLink(statement, dealerId || undefined, statementDate || undefined)) return null;
  return statement;
}

export const getLockedDealerDueStatement = async (req: Request, res: Response): Promise<void> => {
  try {
    const statement = await loadStatementFromRequest(req);
    if (!statement) {
      fail(res, 404, 'STMT_404', 'Statement link is invalid');
      return;
    }
    // Dealer links open directly (the random token is the access key). The all-dealers admin link stays password-locked.
    if (statement.dealerId === ADMIN_DUE_STATEMENT_ID) {
      res.json({ success: true, data: publicMeta(statement) });
      return;
    }
    const fresh = await refreshStatementIfToday(statement);
    res.json({ success: true, data: unlockedPayload(fresh) });
  } catch (error) {
    logError('Could not load dealer due statement', error);
    fail(res, 500, 'STMT_500', 'Could not load statement');
  }
};

export const unlockDealerDueStatement = async (req: Request, res: Response): Promise<void> => {
  try {
    const statement = await loadStatementFromRequest(req);
    if (!statement) {
      fail(res, 404, 'STMT_404', 'Statement link is invalid');
      return;
    }
    if (!unlockAttemptAllowed(statement.token)) {
      fail(res, 429, 'STMT_429', 'Too many password attempts. Try again later.');
      return;
    }
    const password = String(req.body?.password || '');
    const matches = statement.dealerId === ADMIN_DUE_STATEMENT_ID
      ? await adminPasswordMatches(password)
      : await dealerPasswordMatches(statement.dealerId, password);
    if (!matches) {
      recordUnlockFailure(statement.token);
      fail(res, 401, 'STMT_401', 'Incorrect portal password');
      return;
    }
    clearUnlockFailures(statement.token);
    const fresh = await refreshStatementIfToday(statement);
    res.json({ success: true, data: unlockedPayload(fresh) });
  } catch (error) {
    logError('Could not unlock dealer due statement', error);
    fail(res, 500, 'STMT_500', 'Could not unlock statement');
  }
};

export const getMyDealerDueStatement = async (req: Request, res: Response): Promise<void> => {
  try {
    const dealerId = String(req.dealer?.id || '').trim();
    if (!dealerId) {
      fail(res, 401, 'AUTH_003', 'User not authenticated');
      return;
    }
    const statementDate = istYmd();
    const existing = await findDealerDueStatement(dealerId, statementDate);
    if (!existing) {
      res.json({ success: true, data: null });
      return;
    }
    const fresh = await refreshStatementIfToday(existing);
    res.json({
      success: true,
      data: {
        ...publicMeta(fresh),
        locked: false,
        snapshot: fresh.snapshot,
        whatsappStatus: fresh.whatsappStatus
      }
    });
  } catch (error) {
    logError('Could not load dealer due statement for dealer', error);
    fail(res, 500, 'STMT_500', 'Could not load statement');
  }
};

export const prepareMyDealerDueStatement = async (req: Request, res: Response): Promise<void> => {
  try {
    const dealerId = String(req.dealer?.id || '').trim();
    if (!dealerId) {
      fail(res, 401, 'AUTH_003', 'User not authenticated');
      return;
    }
    const statement = await ensureDealerDueStatement(dealerId, istYmd(), true);
    res.json({
      success: true,
      data: {
        ...publicMeta(statement),
        locked: false,
        snapshot: statement.snapshot,
        whatsappStatus: statement.whatsappStatus
      }
    });
  } catch (error) {
    logError('Could not prepare dealer due statement', error);
    fail(res, 500, 'STMT_500', 'Could not prepare statement');
  }
};

async function sendStatementWhatsApp(
  statement: DealerDueStatementRow,
  resend = false
): Promise<'sent' | 'skipped' | 'failed'> {
  if (!dealerDueStatementHasBalance(statement.snapshot)) return 'skipped';
  if (!resend && statement.whatsappStatus === 'sent') return 'skipped';
  const to = normalizeWhatsAppMobile(statement.dealerMobile);
  if (!to) {
    await markDealerDueWhatsApp(statement.id, 'missing_mobile');
    return 'failed';
  }
  if (!whatsappCommConfigured()) {
    await markDealerDueWhatsApp(statement.id, 'not_configured');
    return 'failed';
  }
  const [totalDue, cashDue, loanDue] = statementWhatsAppAmounts(statement.snapshot);
  const result = await sendWhatsAppTemplate({
    to,
    template: 'dealer_due_statement_with_link',
    language: 'en',
    category: 'utility',
    parameters: [
      formatStatementDate(statement.statementDate),
      statement.dealerName,
      totalDue,
      cashDue,
      loanDue
    ],
    buttonParameters: [dealerStatementButtonParam(statement)],
    idempotencyKey: `dealer-due-link-${statement.dealerId}-${statement.statementDate}-${resend ? Date.now() : 'once'}`
  });
  await markDealerDueWhatsApp(statement.id, result.ok ? 'sent' : 'failed');
  return result.ok ? 'sent' : 'failed';
}

export const previewDealerDueStatements = async (_req: Request, res: Response): Promise<void> => {
  try {
    const statementDate = istYmd();
    const dealers = await listActiveDealersForStatements();
    const eligible: Array<Record<string, unknown>> = [];
    for (const dealer of dealers) {
      const snapshot = await buildDealerDueSnapshot(dealer.id);
      if (!dealerDueStatementHasBalance(snapshot)) continue;
      eligible.push({
        dealerId: dealer.id,
        dealerName: dealer.name,
        customerCount: snapshot.customerCount,
        remainingAmount: snapshot.remainingAmount,
        cashDue: snapshot.cashDue,
        loanDue: snapshot.loanDue,
        inactive: dealer.isActive === false,
        whatsappTo: dealer.whatsappName,
        representativeMissing: dealer.representativeMissing
      });
    }
    res.json({
      success: true,
      data: {
        statementDate,
        eligibleCount: eligible.length,
        dealers: eligible
      }
    });
  } catch (error) {
    logError('Could not preview dealer due statements', error);
    fail(res, 500, 'STMT_500', 'Could not preview statements');
  }
};

export const dispatchDealerDueStatements = async (req: Request, res: Response): Promise<void> => {
  try {
    const statementDate = String(req.body?.date || istYmd()).trim();
    if (!DATE_RE.test(statementDate)) {
      fail(res, 400, 'VAL_001', 'date must be YYYY-MM-DD');
      return;
    }
    const sendWhatsApp = req.body?.sendWhatsApp === true;
    const resend = sendWhatsApp;
    const dealerId = String(req.body?.dealerId || '').trim();
    const statementDealers = await listActiveDealersForStatements();
    const dealerIds = dealerId ? [dealerId] : statementDealers.map((row) => row.id);
    const dealerById = new Map(statementDealers.map((row) => [row.id, row]));
    const results: Array<Record<string, unknown>> = [];
    let skippedZero = 0;
    for (const id of dealerIds) {
      try {
        const statement = await ensureDealerDueStatement(id, statementDate, statementDate === istYmd());
        if (!dealerDueStatementHasBalance(statement.snapshot)) {
          skippedZero += 1;
          continue;
        }
        let whatsapp: string = 'not_requested';
        const listed = dealerById.get(id);
        if (sendWhatsApp && listed?.representativeMissing) whatsapp = 'missing_representative';
        else if (sendWhatsApp) whatsapp = await sendStatementWhatsApp(statement, resend);
        results.push({
          dealerId: statement.dealerId,
          dealerName: statement.dealerName,
          statementDate: statement.statementDate,
          url: dealerStatementUrl(statement),
          customerCount: statement.snapshot.customerCount,
          remainingAmount: statement.snapshot.remainingAmount,
          whatsapp
        });
      } catch (error) {
        results.push({
          dealerId: id,
          statementDate,
          whatsapp: 'failed',
          error: error instanceof Error ? error.message : 'Could not prepare statement'
        });
      }
    }
    let adminWhatsApp = 'not_requested';
    let adminUrl = '';
    if (!dealerId) {
      const adminStatement = await ensureAdminDueStatement(statementDate, statementDate === istYmd());
      adminUrl = dealerStatementUrl(adminStatement);
      if (sendWhatsApp) adminWhatsApp = await sendStatementWhatsApp(adminStatement, resend);
    }
    res.json({ success: true, data: { statementDate, sendWhatsApp, skippedZero, adminWhatsApp, adminUrl, results } });
  } catch (error) {
    logError('Could not dispatch dealer due statements', error);
    fail(res, 500, 'STMT_500', 'Could not dispatch statements');
  }
};
