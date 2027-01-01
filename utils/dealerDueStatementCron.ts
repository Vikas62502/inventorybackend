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

/** Deployed servers (production / staging) run the daily job by default; local dev stays off. */
function deployedEnv(): boolean {
  const env = String(process.env.NODE_ENV || '').trim().toLowerCase();
  return env === 'production' || env === 'staging';
}

/** Explicit true/false wins; unset defaults to on for deployed servers only. */
function envFlag(name: string): boolean {
  const raw = String(process.env[name] ?? '')
    .trim()
    .toLowerCase();
  if (!raw) return deployedEnv();
  return !['false', '0', 'off', 'no'].includes(raw);
}

/** Last IST hour a missed daily run may still catch up (server restarted / deployed after 10 AM). */
const CATCH_UP_UNTIL_HOUR = 20;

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
  let failed = 0;
  // One dealer failing (bad data / send error) must not stop the rest of today's messages.
  for (const dealer of dealers) {
    try {
      const statement = await ensureDealerDueStatement(dealer.id, statementDate, true);
      if (dealer.representativeMissing) {
        await markDealerDueWhatsApp(statement.id, 'missing_representative');
        continue;
      }
      await sendOne(statement);
    } catch (error) {
      failed += 1;
      logError('Dealer due statement failed for dealer', error, { dealerId: dealer.id, statementDate });
    }
  }
  try {
    const adminStatement = await ensureAdminDueStatement(statementDate, true);
    if (adminStatement.dealerId === ADMIN_DUE_STATEMENT_ID) await sendOne(adminStatement);
  } catch (error) {
    failed += 1;
    logError('Admin due statement failed', error, { statementDate });
  }
  logInfo('Dealer due statement job finished', {
    statementDate,
    dealers: dealers.length,
    failed,
    whatsappSend: envFlag('DEALER_DUE_WHATSAPP_SEND'),
    whatsappConfigured: whatsappCommConfigured()
  });
}

/**
 * Daily remaining-amount statement + WhatsApp at 10:00 AM IST.
 * On by default — set DEALER_DUE_STATEMENT_CRON=false to stop the job, DEALER_DUE_WHATSAPP_SEND=false to stop WhatsApp.
 * If the server was down at 10 AM, it catches up once later the same day (until 8 PM IST).
 * Already-sent statements are skipped, so restarts never send twice.
 */
export const startDealerDueStatementCron = (): void => {
  if (!envFlag('DEALER_DUE_STATEMENT_CRON')) {
    logInfo('Dealer due statement cron disabled (DEALER_DUE_STATEMENT_CRON=false)');
    return;
  }
  if (!whatsappCommConfigured()) {
    logInfo('Dealer due statement WhatsApp not configured: set WHATSAPP_COMM_API_KEY or WHATSAPP_COMM_BEARER_TOKEN');
  }

  const targetHour = Math.min(23, Math.max(0, Number(process.env.DEALER_DUE_STATEMENT_HOUR || 10) || 10));
  let lastRunDate = '';
  let running = false;

  const tick = async () => {
    if (running) return;
    const today = istYmd();
    const { hour } = istHourMinute();
    if (lastRunDate === today) return;
    if (hour < targetHour || hour > Math.max(targetHour, CATCH_UP_UNTIL_HOUR)) return;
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

  logInfo('Dealer due statement cron started', {
    hourIst: targetHour,
    whatsappSend: envFlag('DEALER_DUE_WHATSAPP_SEND'),
    whatsappConfigured: whatsappCommConfigured()
  });
  setInterval(() => {
    void tick();
  }, CHECK_MS);
  void tick();
};
