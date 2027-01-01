import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import sequelize from '../config/database';
import { Customer, Dealer, Quotation, QuotationPaymentPhase } from '../models/index-quotation';
import { dueStatementWhatsAppTarget } from './dealerRepresentatives';

export type DealerDueCustomer = {
  quotationId: string;
  customerName: string;
  customerMobile: string;
  paymentType: string;
  subtotal: number;
  paidAmount: number;
  cashDue: number;
  loanDue: number;
  remainingAmount: number;
};

export type DealerDueSnapshot = {
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  cashDue: number;
  loanDue: number;
  customerCount: number;
  customers: DealerDueCustomer[];
};

export type AdminDueDealer = {
  dealerId: string;
  dealerName: string;
  customerCount: number;
  remainingAmount: number;
  cashDue: number;
  loanDue: number;
  customers: DealerDueCustomer[];
};

export type AdminDueSnapshot = {
  kind: 'admin';
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  cashDue: number;
  loanDue: number;
  customerCount: number;
  dealerCount: number;
  customers: DealerDueCustomer[];
  dealers: AdminDueDealer[];
};

export const ADMIN_DUE_STATEMENT_ID = 'admin';

export type DealerDueStatementRow = {
  id: string;
  dealerId: string;
  statementDate: string;
  token: string;
  dealerName: string;
  dealerMobile: string | null;
  snapshot: DealerDueSnapshot | AdminDueSnapshot;
  whatsappStatus: string | null;
  whatsappSentAt: string | null;
};

const METERING_ONLY = new Set([
  'pending_metering',
  'metering_in_progress',
  'metering_approved',
  'meter_installation_pending',
  'meter_install_pending',
  'meter_install',
  'mco'
]);

const INSTALLATION_DONE = new Set(['installer_approved', 'pending_baldev', 'baldev_approved']);

const unlockAttempts = new Map<string, { count: number; resetAt: number }>();

export function istYmd(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

export function formatStatementDate(ymd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export function formatIndianAmount(amount: number): string {
  return Math.round(Math.max(0, Number(amount) || 0)).toLocaleString('en-IN');
}

export function publicStatementBaseUrl(): string {
  return String(process.env.DEALER_STATEMENT_PUBLIC_BASE_URL || 'https://quotation.chairbordsolar.com').replace(/\/+$/, '');
}

export function dealerStatementUrl(row: Pick<DealerDueStatementRow, 'dealerId' | 'statementDate' | 'token'>): string {
  if (row.dealerId === ADMIN_DUE_STATEMENT_ID) {
    return `${publicStatementBaseUrl()}/dealer-statement/admin/${encodeURIComponent(row.statementDate)}/${encodeURIComponent(row.token)}`;
  }
  return `${publicStatementBaseUrl()}/dealer-statement/${encodeURIComponent(row.token)}`;
}

/**
 * WhatsApp URL button. The approved template opens the site root plus this value,
 * so the value includes the statement path.
 */
export function dealerStatementButtonParam(row: Pick<DealerDueStatementRow, 'dealerId' | 'statementDate' | 'token'>): string {
  if (row.dealerId === ADMIN_DUE_STATEMENT_ID) {
    return `dealer-statement/admin/${row.statementDate}/${row.token}`;
  }
  return `dealer-statement/${row.token}`;
}

export function normalizeWhatsAppMobile(mobile: string | null | undefined): string | null {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length >= 12) return digits;
  return null;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function truthy(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  return false;
}

function paymentTypeOf(q: Record<string, unknown>): 'loan' | 'cash' | 'mix' | 'unknown' {
  const raw = String(q.paymentType || q.paymentMode || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_+-]+/g, '');
  if (raw === 'loan') return 'loan';
  if (raw === 'cash') return 'cash';
  if (raw === 'mix' || raw === 'cashloan' || raw === 'cashandloan') return 'mix';
  return 'unknown';
}

function discountAmountOf(q: Record<string, unknown>): number {
  const fromAmount = num(q.discountAmount);
  if (fromAmount > 0) return fromAmount;
  const discount = num(q.discount);
  if (discount > 100) return discount;
  if (discount > 0 && discount <= 100) {
    const subtotal = num(q.subtotal) || num(q.totalAmount) || num(q.finalAmount);
    return Math.round(subtotal * (discount / 100));
  }
  return 0;
}

function originalSubtotalOf(q: Record<string, unknown>): number {
  return Math.max(0, Math.round(num(q.subtotal) || num(q.totalAmount) || num(q.finalAmount)));
}

function settledOf(q: Record<string, unknown>): boolean {
  if (truthy(q.finalSettlementApplied)) return true;
  return num(q.finalSettlementAmount) > 0;
}

export function installationDoneForDealerStatement(q: Record<string, unknown>): boolean {
  let install = String(q.installationStatus || '').trim().toLowerCase();
  if (METERING_ONLY.has(install)) {
    if (q.installerApprovedAt) install = 'installer_approved';
    else if (q.installationPartialApproved) install = 'installer_partial_approved';
    else install = 'pending_installer';
  }
  if (!install || install === 'pending_installer' || install === 'installer_in_progress' || install === 'in_progress') {
    return false;
  }
  if (install === 'installer_partial_approved' || install === 'partial_approved') return false;
  if (q.installationPartialApproved === true) return false;
  return INSTALLATION_DONE.has(install);
}

function phasePaid(phases: Array<Record<string, unknown>>): {
  paid: number;
  loanPaid: number;
  cashPaid: number;
} {
  let paid = 0;
  let loanPaid = 0;
  let cashPaid = 0;
  for (const phase of phases) {
    const amount = Math.max(0, Math.round(num(phase.paidAmount)));
    paid += amount;
    const mode = String(phase.paymentMode || '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    if (mode === 'loan') loanPaid += amount;
    else if (amount > 0) cashPaid += amount;
  }
  return { paid, loanPaid, cashPaid };
}

export function summarizeDealerDueQuotation(
  q: Record<string, unknown>,
  phases: Array<Record<string, unknown>>
): DealerDueCustomer | null {
  if (!installationDoneForDealerStatement(q)) return null;
  const paymentType = paymentTypeOf(q);
  const subtotal = originalSubtotalOf(q);
  const discount = discountAmountOf(q);
  const bankFees =
    paymentType === 'loan' || paymentType === 'mix' ? Math.max(0, Math.round(num(q.bankFees))) : 0;
  const capBeforeFees = Math.max(0, subtotal - discount);
  const cap = Math.max(0, capBeforeFees - bankFees);
  const { paid, loanPaid, cashPaid } = phasePaid(phases);
  const phaseGap = Math.max(0, cap - paid);
  const settled = settledOf(q) || (discount > 0 && phaseGap <= discount + 0.5);
  const remainingAmount = settled ? 0 : phaseGap;
  if (remainingAmount <= 0) return null;

  const loanAmountRaw = Math.max(0, Math.round(num(q.loanAmount)));
  const cashAmountRaw = Math.max(0, Math.round(num(q.cashAmount)));
  let loanAmount = 0;
  let cashAmount = 0;
  if (paymentType === 'mix') {
    if (loanAmountRaw > 0) loanAmount = Math.min(loanAmountRaw, capBeforeFees);
    if (cashAmountRaw > 0) cashAmount = Math.min(cashAmountRaw, capBeforeFees);
    if (loanAmount >= capBeforeFees) cashAmount = 0;
    else if (cashAmount >= capBeforeFees && loanAmount <= 0) {
      loanAmount = 0;
      cashAmount = capBeforeFees;
    } else if (loanAmount > 0 && cashAmount > 0 && loanAmount + cashAmount !== capBeforeFees) {
      cashAmount = Math.max(0, capBeforeFees - loanAmount);
    } else if (loanAmount <= 0 && cashAmount > 0 && cashAmount < capBeforeFees) {
      loanAmount = Math.max(0, capBeforeFees - cashAmount);
    } else if (cashAmount <= 0 && loanAmount > 0) {
      cashAmount = Math.max(0, capBeforeFees - loanAmount);
    } else if (loanAmount <= 0 && cashAmount <= 0 && capBeforeFees > 0) {
      cashAmount = capBeforeFees;
    }
    loanAmount = Math.max(0, loanAmount - bankFees);
  } else if (paymentType === 'loan') {
    loanAmount = loanAmountRaw > 0 ? Math.min(loanAmountRaw, cap) : cap;
  } else if (paymentType === 'cash') {
    cashAmount = cashAmountRaw > 0 ? Math.min(cashAmountRaw, capBeforeFees) : capBeforeFees;
  }

  const loanRemaining = settled
    ? 0
    : paymentType === 'mix' || paymentType === 'loan'
      ? Math.max(0, loanAmount - loanPaid)
      : 0;
  const cashRemaining = settled
    ? 0
    : paymentType === 'mix' || paymentType === 'cash'
      ? Math.max(0, cashAmount - cashPaid)
      : 0;
  let cashDue =
    paymentType === 'cash' ? (cashRemaining > 0 ? cashRemaining : remainingAmount) : paymentType === 'mix' ? cashRemaining : 0;
  let loanDue =
    paymentType === 'loan' ? (loanRemaining > 0 ? loanRemaining : remainingAmount) : paymentType === 'mix' ? loanRemaining : 0;
  cashDue = Math.min(Math.max(0, cashDue), remainingAmount);
  loanDue = Math.min(Math.max(0, loanDue), Math.max(0, remainingAmount - cashDue));
  if (cashDue + loanDue < remainingAmount) {
    if (paymentType === 'loan' || (paymentType === 'mix' && loanDue > 0 && cashDue === 0)) {
      loanDue = remainingAmount - cashDue;
    } else {
      cashDue = remainingAmount - loanDue;
    }
  }

  const customer = (q.customer || {}) as Record<string, unknown>;
  const customerName = `${String(customer.firstName || '').trim()} ${String(customer.lastName || '').trim()}`.trim() || 'Unknown customer';

  return {
    quotationId: String(q.id || ''),
    customerName,
    customerMobile: String(customer.mobile || '').trim() || '—',
    paymentType,
    subtotal: cap > 0 ? cap : subtotal,
    paidAmount: paid,
    cashDue,
    loanDue,
    remainingAmount
  };
}

export async function buildDealerDueSnapshot(dealerId: string): Promise<DealerDueSnapshot> {
  const quotations = await Quotation.findAll({
    where: { dealerId, status: 'approved' },
    include: [{ model: Customer, as: 'customer', attributes: ['firstName', 'lastName', 'mobile'], required: false }]
  });
  const ids = quotations.map((row) => String(row.id));
  const phaseRows = ids.length
    ? await QuotationPaymentPhase.findAll({
        where: { quotationId: { [Op.in]: ids } },
        order: [
          ['quotationId', 'ASC'],
          ['phaseNumber', 'ASC']
        ]
      })
    : [];
  const phasesByQuotation = new Map<string, Array<Record<string, unknown>>>();
  for (const phase of phaseRows) {
    const key = String(phase.quotationId);
    const list = phasesByQuotation.get(key) || [];
    list.push(phase.get({ plain: true }) as unknown as Record<string, unknown>);
    phasesByQuotation.set(key, list);
  }

  const customers: DealerDueCustomer[] = [];
  for (const quotation of quotations) {
    const plain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    const tablePhases = phasesByQuotation.get(String(quotation.id)) || [];
    const stored = Array.isArray(plain.paymentPhases) ? (plain.paymentPhases as Array<Record<string, unknown>>) : [];
    const summary = summarizeDealerDueQuotation(plain, tablePhases.length ? tablePhases : stored);
    if (summary) customers.push(summary);
  }
  customers.sort((a, b) => b.remainingAmount - a.remainingAmount);

  return customers.reduce<DealerDueSnapshot>(
    (sum, row) => {
      sum.totalAmount += row.subtotal;
      sum.paidAmount += row.paidAmount;
      sum.remainingAmount += row.remainingAmount;
      sum.cashDue += row.cashDue;
      sum.loanDue += row.loanDue;
      sum.customerCount += 1;
      sum.customers.push(row);
      return sum;
    },
    { totalAmount: 0, paidAmount: 0, remainingAmount: 0, cashDue: 0, loanDue: 0, customerCount: 0, customers: [] }
  );
}

function mapDealerSnapshot(snapshot: DealerDueSnapshot): DealerDueSnapshot {
  return {
    totalAmount: num(snapshot.totalAmount),
    paidAmount: num(snapshot.paidAmount),
    remainingAmount: num(snapshot.remainingAmount),
    cashDue: num(snapshot.cashDue),
    loanDue: num(snapshot.loanDue),
    customerCount: num(snapshot.customerCount),
    customers: Array.isArray(snapshot.customers) ? snapshot.customers : []
  };
}

function mapStatement(row: Record<string, unknown>): DealerDueStatementRow {
  const raw = (row.snapshot || {}) as AdminDueSnapshot;
  const dealerId = String(row.dealer_id);
  const snapshot = dealerId === ADMIN_DUE_STATEMENT_ID || raw.kind === 'admin'
    ? {
        kind: 'admin' as const,
        totalAmount: num(raw.totalAmount),
        paidAmount: num(raw.paidAmount),
        remainingAmount: num(raw.remainingAmount),
        cashDue: num(raw.cashDue),
        loanDue: num(raw.loanDue),
        customerCount: num(raw.customerCount),
        dealerCount: num(raw.dealerCount),
        customers: [],
        dealers: Array.isArray(raw.dealers) ? raw.dealers : []
      }
    : mapDealerSnapshot(raw);
  return {
    id: String(row.id),
    dealerId,
    statementDate: String(row.statement_date).slice(0, 10),
    token: String(row.token),
    dealerName: String(row.dealer_name || ''),
    dealerMobile: row.dealer_mobile ? String(row.dealer_mobile) : null,
    snapshot,
    whatsappStatus: row.whatsapp_status ? String(row.whatsapp_status) : null,
    whatsappSentAt: row.whatsapp_sent_at ? String(row.whatsapp_sent_at) : null
  };
}

export async function findDealerDueStatementByToken(token: string): Promise<DealerDueStatementRow | null> {
  const [rows] = await sequelize.query(
    `SELECT id, dealer_id, statement_date, token, dealer_name, dealer_mobile, snapshot, whatsapp_status, whatsapp_sent_at
     FROM dealer_due_statements
     WHERE token = :token
     LIMIT 1`,
    { replacements: { token } }
  );
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  return row ? mapStatement(row) : null;
}

export async function findDealerDueStatement(dealerId: string, statementDate: string): Promise<DealerDueStatementRow | null> {
  const [rows] = await sequelize.query(
    `SELECT id, dealer_id, statement_date, token, dealer_name, dealer_mobile, snapshot, whatsapp_status, whatsapp_sent_at
     FROM dealer_due_statements
     WHERE dealer_id = :dealerId AND statement_date = :statementDate
     LIMIT 1`,
    { replacements: { dealerId, statementDate } }
  );
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  return row ? mapStatement(row) : null;
}

export async function ensureDealerDueStatement(dealerId: string, statementDate: string, refreshSnapshot: boolean): Promise<DealerDueStatementRow> {
  const dealer = await Dealer.findByPk(dealerId);
  if (!dealer || dealer.role !== 'dealer') {
    throw new Error('Dealer not found');
  }
  const existing = await findDealerDueStatement(dealerId, statementDate);
  const dealerName = `${dealer.firstName || ''} ${dealer.lastName || ''}`.trim() || dealer.username;
  if (existing && !refreshSnapshot) return existing;

  const snapshot = await buildDealerDueSnapshot(dealerId);
  const recipient = await dueStatementWhatsAppTarget(dealer);
  const dealerMobile = recipient.mobile;
  if (existing) {
    await sequelize.query(
      `UPDATE dealer_due_statements
       SET dealer_name = :dealerName,
           dealer_mobile = :dealerMobile,
           snapshot = CAST(:snapshot AS jsonb),
           updated_at = NOW()
       WHERE id = :id`,
      {
        replacements: {
          id: existing.id,
          dealerName,
          dealerMobile,
          snapshot: JSON.stringify(snapshot)
        }
      }
    );
    return { ...existing, dealerName, dealerMobile, snapshot };
  }

  const id = crypto.randomUUID();
  const token = crypto.randomBytes(24).toString('base64url');
  await sequelize.query(
    `INSERT INTO dealer_due_statements
      (id, dealer_id, statement_date, token, dealer_name, dealer_mobile, snapshot)
     VALUES
      (:id, :dealerId, :statementDate, :token, :dealerName, :dealerMobile, CAST(:snapshot AS jsonb))`,
    {
      replacements: {
        id,
        dealerId,
        statementDate,
        token,
        dealerName,
        dealerMobile,
        snapshot: JSON.stringify(snapshot)
      }
    }
  );
  const created = await findDealerDueStatement(dealerId, statementDate);
  if (!created) throw new Error('Could not create dealer due statement');
  return created;
}

export async function refreshStatementIfToday(statement: DealerDueStatementRow): Promise<DealerDueStatementRow> {
  if (statement.statementDate !== istYmd()) return statement;
  if (statement.dealerId === ADMIN_DUE_STATEMENT_ID) {
    return ensureAdminDueStatement(statement.statementDate, true);
  }
  return ensureDealerDueStatement(statement.dealerId, statement.statementDate, true);
}

export function statementMatchesLink(
  statement: DealerDueStatementRow,
  dealerId?: string,
  statementDate?: string
): boolean {
  if (dealerId && dealerId !== statement.dealerId) return false;
  if (statementDate && statementDate !== statement.statementDate) return false;
  return true;
}

export function unlockAttemptAllowed(token: string): boolean {
  const now = Date.now();
  const current = unlockAttempts.get(token);
  if (!current || current.resetAt <= now) {
    unlockAttempts.set(token, { count: 0, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  return current.count < 8;
}

export function recordUnlockFailure(token: string): void {
  const now = Date.now();
  const current = unlockAttempts.get(token);
  if (!current || current.resetAt <= now) {
    unlockAttempts.set(token, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return;
  }
  current.count += 1;
}

export function clearUnlockFailures(token: string): void {
  unlockAttempts.delete(token);
}

export async function dealerPasswordMatches(dealerId: string, password: string): Promise<boolean> {
  const dealer = await Dealer.findByPk(dealerId);
  if (!dealer?.password || !password) return false;
  return bcrypt.compare(password, dealer.password);
}

export async function adminPasswordMatches(password: string): Promise<boolean> {
  if (!password) return false;
  const admin = await Dealer.findOne({ where: { username: 'admin' } });
  if (!admin?.password) return false;
  return bcrypt.compare(password, admin.password);
}

export async function buildAdminDueSnapshot(): Promise<AdminDueSnapshot> {
  const dealers = await listActiveDealersForStatements();
  const rows: AdminDueDealer[] = [];
  for (const dealer of dealers) {
    const snapshot = await buildDealerDueSnapshot(dealer.id);
    if (!dealerDueStatementHasBalance(snapshot)) continue;
    rows.push({
      dealerId: dealer.id,
      dealerName: dealer.statementName,
      customerCount: snapshot.customerCount,
      remainingAmount: snapshot.remainingAmount,
      cashDue: snapshot.cashDue,
      loanDue: snapshot.loanDue,
      customers: snapshot.customers
    });
  }
  rows.sort((a, b) => b.remainingAmount - a.remainingAmount);
  return rows.reduce<AdminDueSnapshot>(
    (sum, row) => {
      sum.remainingAmount += row.remainingAmount;
      sum.cashDue += row.cashDue;
      sum.loanDue += row.loanDue;
      sum.customerCount += row.customerCount;
      sum.dealerCount += 1;
      sum.dealers.push(row);
      return sum;
    },
    {
      kind: 'admin',
      totalAmount: 0,
      paidAmount: 0,
      remainingAmount: 0,
      cashDue: 0,
      loanDue: 0,
      customerCount: 0,
      dealerCount: 0,
      customers: [],
      dealers: []
    }
  );
}

export async function ensureAdminDueStatement(statementDate: string, refreshSnapshot: boolean): Promise<DealerDueStatementRow> {
  const existing = await findDealerDueStatement(ADMIN_DUE_STATEMENT_ID, statementDate);
  if (existing && !refreshSnapshot) return existing;
  const snapshot = await buildAdminDueSnapshot();
  const admin = await Dealer.findOne({ where: { username: 'admin' }, attributes: ['mobile'] });
  const dealerName = 'All dealers';
  const dealerMobile = admin?.mobile || null;
  if (existing) {
    await sequelize.query(
      `UPDATE dealer_due_statements
       SET dealer_name = :dealerName,
           dealer_mobile = :dealerMobile,
           snapshot = CAST(:snapshot AS jsonb),
           updated_at = NOW()
       WHERE id = :id`,
      {
        replacements: {
          id: existing.id,
          dealerName,
          dealerMobile,
          snapshot: JSON.stringify(snapshot)
        }
      }
    );
    return { ...existing, dealerName, dealerMobile, snapshot };
  }
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(24).toString('base64url');
  await sequelize.query(
    `INSERT INTO dealer_due_statements
      (id, dealer_id, statement_date, token, dealer_name, dealer_mobile, snapshot)
     VALUES
      (:id, :dealerId, :statementDate, :token, :dealerName, :dealerMobile, CAST(:snapshot AS jsonb))`,
    {
      replacements: {
        id,
        dealerId: ADMIN_DUE_STATEMENT_ID,
        statementDate,
        token,
        dealerName,
        dealerMobile,
        snapshot: JSON.stringify(snapshot)
      }
    }
  );
  const created = await findDealerDueStatement(ADMIN_DUE_STATEMENT_ID, statementDate);
  if (!created) throw new Error('Could not create admin due statement');
  return created;
}

export async function markDealerDueWhatsApp(id: string, status: string): Promise<void> {
  await sequelize.query(
    `UPDATE dealer_due_statements
     SET whatsapp_status = :status,
         whatsapp_sent_at = CASE WHEN :status = 'sent' THEN NOW() ELSE whatsapp_sent_at END,
         updated_at = NOW()
     WHERE id = :id`,
    { replacements: { id, status } }
  );
}

export type StatementDealer = {
  id: string;
  name: string;
  statementName: string;
  isActive: boolean;
  whatsappName: string;
  representativeMissing: boolean;
};

export async function listActiveDealersForStatements(): Promise<StatementDealer[]> {
  const dealers = await Dealer.findAll({
    where: { role: 'dealer' },
    attributes: ['id', 'firstName', 'lastName', 'username', 'mobile', 'isActive', 'representativeIds', 'seniorRepresentativeId']
  });
  const rows: StatementDealer[] = [];
  for (const dealer of dealers) {
    if (dealer.id === 'unassigned') continue;
    const name = `${dealer.firstName || ''} ${dealer.lastName || ''}`.trim() || dealer.username || dealer.id;
    const active = dealer.isActive !== false;
    if (!active) {
      const recipient = await dueStatementWhatsAppTarget(dealer);
      const seniorName = recipient.representative?.name || '';
      rows.push({
        id: dealer.id,
        name,
        statementName: seniorName ? `${name} (inactive) · ${seniorName}` : `${name} (inactive)`,
        isActive: false,
        whatsappName: seniorName,
        representativeMissing: recipient.representativeMissing
      });
      continue;
    }
    rows.push({
      id: dealer.id,
      name,
      statementName: name,
      isActive: true,
      whatsappName: name,
      representativeMissing: false
    });
  }
  return rows;
}

export function dealerDueStatementHasBalance(snapshot: DealerDueSnapshot | AdminDueSnapshot): boolean {
  return snapshot.customerCount > 0 && snapshot.remainingAmount > 0;
}

export function statementWhatsAppAmounts(snapshot: DealerDueSnapshot | AdminDueSnapshot): [string, string, string] {
  return [
    formatIndianAmount(snapshot.remainingAmount),
    formatIndianAmount(snapshot.cashDue),
    formatIndianAmount(snapshot.loanDue)
  ];
}
