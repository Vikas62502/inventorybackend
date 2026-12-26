import { logError, logInfo } from './loggerHelper';
import {
  dealerDueStatementHasBalance,
  ensureDealerDueStatement,
  istYmd,
  listActiveDealersForStatements,
  markDealerDueWhatsApp,
  normalizeWhatsAppMobile,
  formatStatementDate,
  dealerStatementButtonParam,
  statementWhatsAppAmounts,
  ensureAdminDueStatement,
  ADMIN_DUE_STATEMENT_ID
} from './dealerDueStatement';
import { sendWhatsAppTemplate, whatsappCommConfigured } from './whatsappComm';

const CHECK_MS = 60 * 1000;

function envFlag(name: string): boolean {
  return String(process.env[name] || '')
    .trim()
    .toLowerCase() === 'true';
}

function istHourMinute(date = new Date()): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value || 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value || 0);
  return { hour, minute };
}

async function sendOne(statement: Awaited<ReturnType<typeof ensureDealerDueStatement>>): Promise<void> {
  if (!dealerDueStatementHasBalance(statement.snapshot)) return;
  if (statement.whatsappStatus === 'sent') return;
  if (!envFlag('DEALER_DUE_WHATSAPP_SEND')) return;
  const to = normalizeWhatsAppMobile(statement.dealerMobile);
  if (!to || !whatsappCommConfigured()) {
    await markDealerDueWhatsApp(statement.id, !to ? 'missing_mobile' : 'not_configured');
    return;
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
    idempotencyKey: `dealer-due-link-${statement.dealerId}-${statement.statementDate}`
  });
  await markDealerDueWhatsApp(statement.id, result.ok ? 'sent' : 'failed');
}

export async function runDealerDueStatementJob(statementDate = istYmd()): Promise<void> {
  const dealers = await listActiveDealersForStatements();
  for (const dealer of dealers) {
    const statement = await ensureDealerDueStatement(dealer.id, statementDate, true);
    await sendOne(statement);
  }
  const adminStatement = await ensureAdminDueStatement(statementDate, true);
  if (adminStatement.dealerId === ADMIN_DUE_STATEMENT_ID) await sendOne(adminStatement);
  logInfo('Dealer due statement job finished', {
    statementDate,
    dealers: dealers.length,
    whatsappSend: envFlag('DEALER_DUE_WHATSAPP_SEND')
  });
}

/** Daily statement job at 10:00 AM IST. Off unless DEALER_DUE_STATEMENT_CRON=true. WhatsApp stays off unless DEALER_DUE_WHATSAPP_SEND=true. */
export const startDealerDueStatementCron = (): void => {
  if (!envFlag('DEALER_DUE_STATEMENT_CRON')) {
    logInfo('Dealer due statement cron disabled (DEALER_DUE_STATEMENT_CRON is not true)');
    return;
  }

  const targetHour = Math.min(23, Math.max(0, Number(process.env.DEALER_DUE_STATEMENT_HOUR || 10) || 10));
  let lastRunDate = '';
  let running = false;

  const tick = async () => {
    if (running) return;
    const today = istYmd();
    const { hour } = istHourMinute();
    if (hour !== targetHour || lastRunDate === today) return;
    running = true;
    try {
      await runDealerDueStatementJob(today);
      lastRunDate = today;
    } catch (error) {
      logError('Dealer due statement cron failed', error);
    } finally {
      running = false;
    }
  };

  logInfo('Dealer due statement cron started', { hourIst: targetHour });
  setInterval(() => {
    void tick();
  }, CHECK_MS);
  void tick();
};
