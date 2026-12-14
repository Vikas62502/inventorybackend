import { roundInr } from './subvendorApi';
import {
  normalizeCollectFields,
  normalizePaymentModeInput,
  pickCollectInput
} from './paymentMode';
import {
  echoAccountsPaidAmount,
  serializePaymentPhaseRow,
  type PaymentPhaseRecord
} from './quotationPaymentPhases';
import { toDateOnly } from './dateOnly';
import { readBankFeesFromRow } from './bankFees';
import {
  persistableMediaReference,
  resolveBrowsableMediaUrlMap
} from './s3Service';

export const OFFICE_OUTSIDE_FILE_TYPES = ['loan', 'cash', 'mix'] as const;
export type OfficeOutsideFileTypeValue = (typeof OFFICE_OUTSIDE_FILE_TYPES)[number];

export const OFFICE_OUTSIDE_ERROR_CODES = {
  AUTH_004: 'AUTH_004',
  VAL_CUSTOMER: 'VAL_CUSTOMER',
  VAL_VENDOR: 'VAL_VENDOR',
  VAL_FILE_TYPE: 'VAL_FILE_TYPE',
  OO_404: 'OO_404',
  RECORD_404: 'OO_404',
  OO_VENDOR_REQUIRED: 'OO_VENDOR_REQUIRED',
  SUBVENDOR_404: 'SUBVENDOR_404',
  OO_DUPLICATE_CUSTOMER: 'OO_DUPLICATE_CUSTOMER',
  OO_DUPLICATE_ID: 'OO_DUPLICATE_ID'
} as const;

/** Office Inside GST: (proposal − PI) × 8.9% when PI > 0, else 0. */
export const OFFICE_OUTSIDE_GST_RATE = 0.089;

export const officeOutsideGstCharges = (proposal: unknown, pi: unknown): number => {
  const piAmt = roundInr(pi);
  if (piAmt <= 0) return 0;
  return roundInr((roundInr(proposal) - piAmt) * OFFICE_OUTSIDE_GST_RATE);
};

/** §DM — vendor cost of site includes Manage Others (`accountExpenses`); not dealer-office-other. */
export const officeOutsideCostOfSite = (
  pi: unknown,
  fileCharges: unknown,
  gstCharges: unknown,
  others: unknown,
  accountExpenses: unknown = 0
): number =>
  roundInr(pi) +
  roundInr(fileCharges) +
  roundInr(gstCharges) +
  roundInr(others) +
  roundInr(accountExpenses);

export const officeOutsideVendorProfit = (subtotal: unknown, costOfSite: unknown): number => {
  const n = roundInr(subtotal) - roundInr(costOfSite);
  return n > 0 ? n : 0;
};

/** Vendor Outside complete profit = subtotal − (PI + file + GST + others). */
export const officeOutsideCompleteProfit = officeOutsideVendorProfit;

/**
 * Vendor Outside dealer-leaser GST (SPA 9.8%). Ledger GST stays 8.9%.
 * Bill ₹0 (no bills / all basics 0) → GST ₹0.
 */
export const OFFICE_OUTSIDE_LEASER_GST_RATE = 0.098;

export const officeOutsideLeaserGst = (input: {
  billSum?: unknown;
  paidAmount?: unknown;
}): number => {
  const billSum = roundInr(input.billSum);
  if (billSum <= 0) return 0;
  const base = Math.max(0, roundInr(input.paidAmount) - billSum);
  return roundInr(base * OFFICE_OUTSIDE_LEASER_GST_RATE);
};

/** Bill ₹0 → profit ₹0; else paid − bill − charges − GST (not below 0). */
export const officeOutsideLeaserProfit = (input: {
  paidAmount?: unknown;
  billSum?: unknown;
  charges?: unknown;
  gst?: unknown;
}): number => {
  if (roundInr(input.billSum) <= 0) return 0;
  const n =
    roundInr(input.paidAmount) -
    roundInr(input.billSum) -
    roundInr(input.charges) -
    roundInr(input.gst);
  return n > 0 ? n : 0;
};

/** Bill ₹0 → remaining ₹0; else profit − leaser paid (not below 0). */
export const officeOutsideLeaserRemaining = (input: {
  profit?: unknown;
  leaserPaid?: unknown;
  billSum?: unknown;
}): number => {
  if (roundInr(input.billSum) <= 0) return 0;
  const n = roundInr(input.profit) - roundInr(input.leaserPaid);
  return n > 0 ? n : 0;
};

/** Last 10 digits. Empty / non-digits → ''. Unique index only applies when length is 10. */
export const normalizeOfficeOutsideMobile = (raw: unknown): string =>
  String(raw ?? '').replace(/\D/g, '').slice(-10);

export const isTenDigitMobile = (mobile: unknown): boolean =>
  normalizeOfficeOutsideMobile(mobile).length === 10;

/**
 * §DA — Unique Quotation ID. Prefer stored OO-/QT- ids as-is.
 * Legacy UUID PKs → OO- + first 8 hex. Never echo a bare UUID as the public id.
 */
export const officeOutsidePublicId = (id: unknown): string => {
  const raw = String(id || '').trim();
  if (!raw) return '';
  if (/^(OO|QT)-[A-Z0-9]+$/i.test(raw)) return raw.toUpperCase();
  const hex = raw.replace(/-/g, '').slice(0, 8).toUpperCase();
  return hex ? `OO-${hex}` : '';
};

export const parseOfficeOutsidePublicIdPrefix = (raw: unknown): string | null => {
  const m = String(raw || '').trim().match(/^OO-([0-9A-Fa-f]{8})$/i);
  return m ? m[1].toLowerCase() : null;
};

/** Unique Quotation ID — always OO- + 8 uppercase hex. Never a bare UUID. */
export const newOfficeOutsideId = (): string => {
  const hex =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase().slice(0, 8);
  return `OO-${hex}`;
};

/** Accept FE-sent OO-… / QT-…; otherwise mint OO- + 8 hex. Never invent a UUID. */
export const normalizeOfficeOutsideCreateId = (raw: unknown): string => {
  const id = String(raw ?? '').trim();
  if (/^(OO|QT)-[A-Z0-9]+$/i.test(id)) return id.toUpperCase();
  return newOfficeOutsideId();
};

export const isOfficeOutsidePrefixedId = (raw: unknown): boolean =>
  /^(OO|QT)-[A-Z0-9]+$/i.test(String(raw ?? '').trim());

/** §DB — stored PI keys/urls from the OO record (never blob:/data:). */
export const parseOfficeOutsidePiKeys = (row: Record<string, any> | null | undefined): string[] => {
  if (!row) return [];
  const multi = row.piUploadUrls ?? row.pi_upload_urls;
  const out: string[] = [];
  if (Array.isArray(multi)) {
    for (const v of multi) {
      const key = persistableMediaReference(v);
      if (key) out.push(key);
    }
  }
  if (!out.length) {
    const one = persistableMediaReference(row.piUploadUrl ?? row.pi_upload_url);
    if (one) out.push(one);
  }
  const seen = new Set<string>();
  return out.filter((k) => (seen.has(k) ? false : (seen.add(k), true)));
};

export const officeOutsidePiApiFields = (urls: string[]) => {
  const piUploadUrls = urls.filter((u) => /^https?:\/\//i.test(u));
  const piUploadUrl = piUploadUrls[0] ?? null;
  return {
    piUploadUrl,
    pi_upload_url: piUploadUrl,
    piUploadUrls,
    pi_upload_urls: piUploadUrls
  };
};

/** §DO — Send to uploaded flag on OO records. */
export const officeOutsidePiMarkedUploadedFields = (row: Record<string, unknown> | null | undefined) => {
  const marked = Boolean(row?.piMarkedUploaded ?? row?.pi_marked_uploaded);
  return {
    piMarkedUploaded: marked,
    pi_marked_uploaded: marked
  };
};

/** Presign stored keys → browsable https URLs. Never throws. */
export const resolveOfficeOutsidePiFields = async (
  keys: string[]
): Promise<ReturnType<typeof officeOutsidePiApiFields>> => {
  try {
    const urlMap = await resolveBrowsableMediaUrlMap(keys);
    const urls = keys.map((k) => urlMap.get(k.trim()) || null).filter((u): u is string => !!u);
    return officeOutsidePiApiFields(urls);
  } catch {
    return officeOutsidePiApiFields([]);
  }
};

const str = (value: unknown): string => (value == null ? '' : String(value).trim());

const pick = (body: Record<string, unknown>, ...keys: string[]): unknown => {
  for (const key of keys) {
    if (body[key] !== undefined) return body[key];
  }
  return undefined;
};

export const normalizeOfficeOutsideFileType = (raw: unknown): OfficeOutsideFileTypeValue | null => {
  const key = str(raw).toLowerCase().replace(/[\s-]+/g, '_');
  if (key === 'loan') return 'loan';
  if (key === 'cash') return 'cash';
  if (key === 'mix' || key === 'mixed' || key === 'loan_cash' || key === 'cash_loan') return 'mix';
  return null;
};

export const normalizeFileType = normalizeOfficeOutsideFileType;
export const normalizeMobile = normalizeOfficeOutsideMobile;

export const parseSystemKw = (raw: unknown): number | undefined => {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 1000) / 1000;
};

export const parseSlipItems = (raw: unknown): unknown[] | undefined => {
  if (raw === undefined) return undefined;
  if (raw === null) return [];
  if (Array.isArray(raw)) return raw;
  return undefined;
};

export type OfficeOutsideRecordPatch = {
  vendorId?: string | null;
  customerName?: string;
  customerMobile?: string;
  address?: string;
  city?: string;
  systemKw?: number;
  subtotal?: number;
  loanAmount?: number;
  cashAmount?: number;
  fileType?: OfficeOutsideFileTypeValue;
  notes?: string;
  slipItems?: unknown[];
  slipNotes?: string;
  /** §DO — Send to uploaded / Move back (does not clear piUploadUrls). */
  piMarkedUploaded?: boolean;
  /** PATCH fallback for retrieve: `{ sentToAccountsAt: null }` (clears both hops). */
  sentToAccountsAt?: null;
  /** Accounts revert of Send to Outside: `{ sentToOutsideAt: null }` (keep accounts timestamp). */
  sentToOutsideAt?: null;
  status?: 'draft';
  sentToAccountsBy?: null;
};

/** Only keys present in the body (camel or snake). Extra keys ignored. */
export const parseOfficeOutsideRecordPatch = (
  body: Record<string, unknown> | null | undefined
): OfficeOutsideRecordPatch => {
  const out: OfficeOutsideRecordPatch = {};
  if (!body) return out;

  const vendorRaw = pick(
    body,
    'outsideVendorId',
    'outside_vendor_id',
    'vendorId',
    'vendor_id',
    'subvendorId',
    'subvendor_id'
  );
  if (vendorRaw !== undefined) {
    const id = str(vendorRaw);
    out.vendorId = id || null;
  }

  const customerName = pick(body, 'customerName', 'customer_name', 'name');
  if (customerName !== undefined) out.customerName = str(customerName);

  const customerMobile = pick(body, 'customerMobile', 'customer_mobile', 'mobile');
  if (customerMobile !== undefined) out.customerMobile = normalizeOfficeOutsideMobile(customerMobile);

  const address = pick(body, 'address', 'customerAddress', 'customer_address');
  if (address !== undefined) out.address = str(address);

  const city = pick(body, 'city');
  if (city !== undefined) out.city = str(city);

  const systemKw = pick(body, 'systemKw', 'system_kw', 'kw', 'systemSize');
  if (systemKw !== undefined) out.systemKw = parseSystemKw(systemKw) ?? 0;

  const subtotal = pick(body, 'subtotal', 'amount', 'displayAmount', 'display_amount', 'totalAmount', 'total_amount');
  if (subtotal !== undefined) out.subtotal = roundInr(subtotal);

  const loanAmount = pick(body, 'loanAmount', 'loan_amount');
  if (loanAmount !== undefined && loanAmount !== null && loanAmount !== '') {
    const n = roundInr(loanAmount);
    if (n > 0) out.loanAmount = n;
  }

  const cashAmount = pick(body, 'cashAmount', 'cash_amount');
  if (cashAmount !== undefined && cashAmount !== null && cashAmount !== '') {
    const n = roundInr(cashAmount);
    if (n > 0) out.cashAmount = n;
  }

  const fileType = pick(body, 'fileType', 'file_type', 'paymentType', 'payment_type');
  if (fileType !== undefined) {
    const normalized = normalizeOfficeOutsideFileType(fileType);
    if (normalized) out.fileType = normalized;
  }

  const notes = pick(body, 'notes');
  if (notes !== undefined) out.notes = str(notes);

  const slipItems = pick(body, 'slipItems', 'slip_items', 'items');
  const parsedItems = parseSlipItems(slipItems);
  if (parsedItems !== undefined) out.slipItems = parsedItems;

  const slipNotes = pick(body, 'slipNotes', 'slip_notes');
  if (slipNotes !== undefined) out.slipNotes = str(slipNotes);

  const piMarked = pick(body, 'piMarkedUploaded', 'pi_marked_uploaded');
  if (piMarked !== undefined) {
    if (piMarked === null || piMarked === '') out.piMarkedUploaded = false;
    else if (typeof piMarked === 'boolean') out.piMarkedUploaded = piMarked;
    else {
      const s = String(piMarked).trim().toLowerCase();
      out.piMarkedUploaded = s === 'true' || s === '1' || s === 'yes' || s === 'on';
    }
  }

  const sentAt = pick(body, 'sentToAccountsAt', 'sent_to_accounts_at');
  if (sentAt !== undefined && (sentAt === null || sentAt === '' || sentAt === false)) {
    out.sentToAccountsAt = null;
    out.sentToOutsideAt = null;
    out.status = 'draft';
    out.sentToAccountsBy = null;
  }

  const sentOutsideAt = pick(body, 'sentToOutsideAt', 'sent_to_outside_at');
  if (
    sentOutsideAt !== undefined &&
    (sentOutsideAt === null || sentOutsideAt === '' || sentOutsideAt === false) &&
    out.sentToAccountsAt !== null
  ) {
    out.sentToOutsideAt = null;
  }

  return out;
};

/** Loan file with loan 0 → use the amount. A saved loan > 0 stays as-is. */
export const resolveOfficeOutsideLoanAmount = ({
  fileType,
  loanAmount,
  amount
}: {
  fileType?: unknown;
  loanAmount?: unknown;
  amount?: unknown;
}): number => {
  const saved = roundInr(loanAmount);
  if (saved > 0) return saved;
  if (normalizeOfficeOutsideFileType(fileType) === 'loan') return roundInr(amount);
  return saved;
};

/** Ledger loan 0 fills from the record; loan file still 0 → subtotal. */
export const echoOfficeOutsideLoanCash = ({
  fileType,
  amount,
  loanAmount,
  cashAmount,
  recordLoanAmount,
  recordCashAmount
}: {
  fileType?: unknown;
  amount?: unknown;
  loanAmount?: unknown;
  cashAmount?: unknown;
  recordLoanAmount?: unknown;
  recordCashAmount?: unknown;
}): { loanAmount: number; cashAmount: number } => {
  const ledgerLoan = roundInr(loanAmount);
  const recordLoan = roundInr(recordLoanAmount);
  const loan = resolveOfficeOutsideLoanAmount({
    fileType,
    loanAmount: ledgerLoan > 0 ? ledgerLoan : recordLoan,
    amount
  });
  const ledgerCash = roundInr(cashAmount);
  const recordCash = roundInr(recordCashAmount);
  return {
    loanAmount: loan,
    cashAmount: ledgerCash > 0 ? ledgerCash : recordCash
  };
};

export const officeOutsideLoanCashAmounts = (row: {
  fileType?: unknown;
  file_type?: unknown;
  subtotal?: unknown;
  amount?: unknown;
  loanAmount?: unknown;
  loan_amount?: unknown;
  cashAmount?: unknown;
  cash_amount?: unknown;
}) =>
  echoOfficeOutsideLoanCash({
    fileType: row.fileType ?? row.file_type,
    amount: row.subtotal ?? row.amount,
    loanAmount: row.loanAmount ?? row.loan_amount,
    cashAmount: row.cashAmount ?? row.cash_amount
  });

type RowLike = Record<string, any>;

export const publicOfficeOutsideRecord = (row: RowLike) => {
  const rawId = String(row.id || '');
  // §DA — never return a bare UUID as Quotation ID; prefer stored OO-/QT- or derived OO-{8 hex}.
  const id = /^(OO|QT)-[A-Z0-9]+$/i.test(rawId)
    ? rawId.toUpperCase()
    : officeOutsidePublicId(rawId) || rawId;
  const vendorId = row.vendorId || row.vendor_id || null;
  const vendorName = row.vendor?.name ?? row.vendorName ?? row.vendor_name ?? null;
  const vendorMobile =
    row.vendor?.mobile ?? row.vendorMobile ?? row.vendor_mobile ?? row.outsideVendorMobile ?? null;
  const vendorContactName =
    row.vendor?.contactName ??
    row.vendor?.contact_name ??
    row.vendorContactName ??
    row.vendor_contact_name ??
    null;
  const customerName = row.customerName || row.customer_name || '';
  const customerMobile = row.customerMobile || row.customer_mobile || '';
  const systemKw = Number(row.systemKw ?? row.system_kw ?? 0) || 0;
  const subtotal = roundInr(row.subtotal);
  const fileType = normalizeOfficeOutsideFileType(row.fileType ?? row.file_type);
  const { loanAmount, cashAmount } = echoOfficeOutsideLoanCash({
    fileType,
    amount: subtotal,
    loanAmount: row.loanAmount ?? row.loan_amount,
    cashAmount: row.cashAmount ?? row.cash_amount
  });
  const status = String(row.status || 'draft');
  const paymentStatus = String(row.paymentStatus || row.payment_status || 'pending');
  const paymentMode =
    normalizePaymentModeInput(row.paymentMode ?? row.payment_mode) ?? null;
  const installmentsRaw = row.installmentsJson ?? row.installments_json ?? row.installments ?? [];
  const installments = Array.isArray(installmentsRaw)
    ? installmentsRaw.map((phase) => {
        const serialized = serializePaymentPhaseRow(phase as any);
        const paymentDate = toDateOnly((phase as any)?.paymentDate ?? (phase as any)?.payment_date) ?? null;
        const paidAmount = roundInr(serialized.paidAmount);
        return {
          ...serialized,
          paidAmount,
          paid_amount: paidAmount,
          paymentDate,
          payment_date: paymentDate
        };
      })
    : [];
  const paidAmount = echoAccountsPaidAmount(installments, row.paidAmount ?? row.paid_amount);
  const bankFees = readBankFeesFromRow(row, fileType);
  const remaining = Math.max(0, subtotal - bankFees - paidAmount);
  const paymentStatusOut =
    remaining <= 0.01 && (paidAmount > 0.01 || bankFees > 0.01)
      ? 'completed'
      : remaining > 0.01
        ? paidAmount <= 0.01
          ? 'pending'
          : 'partial'
        : paymentStatus;
  const publicId = officeOutsidePublicId(rawId) || id;
  const slipItems = Array.isArray(row.slipItems)
    ? row.slipItems
    : Array.isArray(row.slip_items)
      ? row.slip_items
      : [];
  const slipNotes = row.slipNotes || row.slip_notes || '';
  const sentAtRaw = row.sentToAccountsAt ?? row.sent_to_accounts_at ?? null;
  const sentToAccountsAt = sentAtRaw || null;
  const sentOutsideRaw = row.sentToOutsideAt ?? row.sent_to_outside_at ?? null;
  const sentToOutsideAt = sentOutsideRaw || null;
  const sent = sentToAccountsAt != null;
  const outside = sentToOutsideAt != null;
  const createdAt = row.createdAt || row.created_at;
  const updatedAt = row.updatedAt || row.updated_at;
  return {
    id,
    recordId: id,
    record_id: id,
    publicId,
    public_id: publicId,
    // Compatibility aliases — this is NOT a quotations row.
    quotationId: id,
    quotation_id: id,
    ooId: publicId,
    oo_id: publicId,
    vendorId,
    vendor_id: vendorId,
    outsideVendorId: vendorId,
    outside_vendor_id: vendorId,
    vendorName,
    vendor_name: vendorName,
    outsideVendorName: vendorName,
    outside_vendor_name: vendorName,
    vendorMobile: vendorMobile ? String(vendorMobile) : null,
    vendor_mobile: vendorMobile ? String(vendorMobile) : null,
    outsideVendorMobile: vendorMobile ? String(vendorMobile) : null,
    outside_vendor_mobile: vendorMobile ? String(vendorMobile) : null,
    vendorContactName: vendorContactName ? String(vendorContactName) : null,
    vendor_contact_name: vendorContactName ? String(vendorContactName) : null,
    dealerName: vendorName,
    dealer_name: vendorName,
    dealerMobile: vendorMobile ? String(vendorMobile) : null,
    dealer_mobile: vendorMobile ? String(vendorMobile) : null,
    customerName,
    customer_name: customerName,
    customerMobile,
    customer_mobile: customerMobile,
    mobile: customerMobile,
    address: row.address || '',
    city: row.city || '',
    systemKw,
    system_kw: systemKw,
    kw: systemKw,
    subtotal,
    amount: subtotal,
    displayAmount: subtotal,
    display_amount: subtotal,
    totalAmount: subtotal,
    total_amount: subtotal,
    loanAmount,
    loan_amount: loanAmount,
    cashAmount,
    cash_amount: cashAmount,
    fileType,
    file_type: fileType,
    paymentType: fileType,
    payment_type: fileType,
    paymentStatus: paymentStatusOut,
    payment_status: paymentStatusOut,
    paidAmount,
    paid_amount: paidAmount,
    bankFees,
    bank_fees: bankFees,
    remaining,
    remainingAmount: remaining,
    remaining_amount: remaining,
    paymentMode,
    payment_mode: paymentMode,
    installments,
    installmentsJson: installments,
    installments_json: installments,
    paymentPhases: installments,
    phases: installments,
    status,
    sent,
    outside,
    sentToOutside: outside,
    sent_to_outside: outside,
    sentToAccountsAt,
    sent_to_accounts_at: sentToAccountsAt,
    sentToOutsideAt,
    sent_to_outside_at: sentToOutsideAt,
    slipItems,
    slip_items: slipItems,
    items: slipItems,
    slipNotes,
    slip_notes: slipNotes,
    notes: row.notes || '',
    // §DB — filled with browsable URLs by recordPayload / list (keys live on the row).
    ...officeOutsidePiApiFields([]),
    ...officeOutsidePiMarkedUploadedFields(row),
    createdAt,
    created_at: createdAt,
    updatedAt,
    updated_at: updatedAt
  };
};

export const publicOfficeOutsideLedger = (row: RowLike) => {
  const recordId = row.recordId || row.record_id;
  const vendorId = row.vendorId || row.vendor_id || null;
  const record = row.record || {};
  const subtotal = roundInr(row.subtotal ?? record.subtotal);
  const fileType = normalizeOfficeOutsideFileType(
    row.fileType ?? row.file_type ?? record.fileType ?? record.file_type
  );
  const { loanAmount, cashAmount } = echoOfficeOutsideLoanCash({
    fileType,
    amount: subtotal,
    loanAmount: row.loanAmount ?? row.loan_amount,
    cashAmount: row.cashAmount ?? row.cash_amount,
    recordLoanAmount: row.recordLoanAmount ?? record.loanAmount ?? record.loan_amount,
    recordCashAmount: row.recordCashAmount ?? record.cashAmount ?? record.cash_amount
  });
  const receivedAmount = roundInr(row.receivedAmount ?? row.received_amount);
  const pi = roundInr(row.pi);
  const proposal = roundInr(row.proposal);
  const fileCharges = roundInr(row.fileCharges ?? row.file_charges);
  const others = roundInr(row.others);
  const accountExpenses = roundInr(row.accountExpenses ?? row.account_expenses);
  const gstCharges = officeOutsideGstCharges(proposal, pi);
  const costOfSite = officeOutsideCostOfSite(pi, fileCharges, gstCharges, others, accountExpenses);
  const remaining = roundInr(row.remaining);
  const profit = officeOutsideVendorProfit(subtotal, costOfSite);
  const updatedAt = row.updatedAt || row.updated_at;
  return {
    recordId,
    record_id: recordId,
    quotationId: recordId,
    quotation_id: recordId,
    vendorId,
    vendor_id: vendorId,
    loanAmount,
    loan_amount: loanAmount,
    cashAmount,
    cash_amount: cashAmount,
    receivedAmount,
    received_amount: receivedAmount,
    paidAmount: receivedAmount,
    paid_amount: receivedAmount,
    remaining,
    proposal,
    costOfSite,
    cost_of_site: costOfSite,
    fileCharges,
    file_charges: fileCharges,
    pi,
    gstCharges,
    gst_charges: gstCharges,
    others,
    otherCharges: others,
    other_charges: others,
    accountExpenses,
    account_expenses: accountExpenses,
    profit,
    vendorProfit: profit,
    vendor_profit: profit,
    officeOutsideCompleteProfit: profit,
    office_outside_complete_profit: profit,
    updatedAt,
    updated_at: updatedAt
  };
};

const phaseStatus = (paidAmount: number, amount: number, input?: string): PaymentPhaseRecord['status'] => {
  if (amount > 0 && paidAmount >= amount) return 'completed';
  if (paidAmount <= 0) return 'pending';
  if (input && ['pending', 'partial', 'completed'].includes(input)) {
    return input as PaymentPhaseRecord['status'];
  }
  return 'partial';
};

export const normalizeOfficeOutsidePhases = (
  phases: unknown[],
  updatedBy: string | null
): PaymentPhaseRecord[] =>
  phases
    .map((raw, index) => {
      const phase = (raw || {}) as Record<string, unknown>;
      const amount = Number(phase.amount ?? 0);
      const paidAmount = roundInr(
        phase.paidAmount ?? phase.paid_amount ?? phase.paidAmt ?? phase.paid
      );
      const paymentMode = normalizePaymentModeInput(phase.paymentMode ?? phase.payment_mode) ?? null;
      const paid = paidAmount;
      const amt = Number.isFinite(amount) ? Math.round(amount) : 0;
      return {
        phaseNumber: Number(phase.phaseNumber ?? phase.phase_number) || index + 1,
        phaseName: String(phase.phaseName ?? phase.phase_name ?? '').trim(),
        amount: amt,
        paidAmount: paid,
        status: phaseStatus(paid, amt, phase.status ? String(phase.status) : undefined),
        dueDate: toDateOnly(phase.dueDate ?? phase.due_date) ?? null,
        paymentDate: toDateOnly(phase.paymentDate ?? phase.payment_date) ?? null,
        paymentMode,
        transactionId: (() => {
          const tid = phase.transactionId ?? phase.transaction_id;
          return tid === undefined || tid === null || tid === '' ? null : String(tid);
        })(),
        note:
          phase.note === undefined || phase.note === null || String(phase.note).trim() === ''
            ? null
            : String(phase.note).trim(),
        ...normalizeCollectFields(pickCollectInput(phase), paymentMode, paid),
        updatedBy,
        updatedAt: new Date().toISOString()
      } as PaymentPhaseRecord;
    })
    .filter((p) => p.phaseNumber > 0)
    .sort((a, b) => a.phaseNumber - b.phaseNumber);

export const paymentStatusFromPhases = (
  phases: PaymentPhaseRecord[]
): 'pending' | 'partial' | 'completed' => {
  if (!phases.length) return 'pending';
  if (phases.every((p) => p.status === 'completed' || (p.amount > 0 && p.paidAmount >= p.amount))) {
    return 'completed';
  }
  if (phases.every((p) => p.status === 'pending' || p.paidAmount <= 0)) return 'pending';
  return 'partial';
};

export const applyOfficeOutsideLedgerAmounts = (
  existing: Record<string, unknown>,
  patch: Record<string, unknown>
) => {
  const merged = {
    loanAmount: roundInr(existing.loanAmount ?? existing.loan_amount),
    cashAmount: roundInr(existing.cashAmount ?? existing.cash_amount),
    receivedAmount: roundInr(existing.receivedAmount ?? existing.received_amount),
    remaining: roundInr(existing.remaining),
    proposal: roundInr(existing.proposal),
    fileCharges: roundInr(existing.fileCharges ?? existing.file_charges),
    pi: roundInr(existing.pi),
    others: roundInr(existing.others),
    accountExpenses: roundInr(existing.accountExpenses ?? existing.account_expenses),
    ...patch
  };
  const gstCharges = officeOutsideGstCharges(merged.proposal, merged.pi);
  const costOfSite = officeOutsideCostOfSite(
    merged.pi,
    merged.fileCharges,
    gstCharges,
    merged.others,
    merged.accountExpenses
  );
  return { ...merged, gstCharges, costOfSite };
};
