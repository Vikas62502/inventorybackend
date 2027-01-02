import { Op } from 'sequelize';
import sequelize from '../../config/database';
import ApprovalOtp, {
  type ApprovalOtpPurpose,
  type ApprovalOtpRecipient,
  type ApprovalOtpRecipientKey
} from '../../models/ApprovalOtp';
import { listQuotationAssignable, type QuotationAssignable } from '../assignableQuotation';
import {
  Customer,
  Dealer,
  Quotation,
  QuotationProduct,
  Visit,
  VisitAssignment,
  Visitor
} from '../../models/index-quotation';
import type { AccessKey } from '../userAccess';
import { recordStepOtpVerification } from '../stepOtpVerifications';
import {
  buildOtpContext,
  formatOtpAmount,
  formatOtpPhase,
  formatOtpSystemSet,
  formatOtpSystemSize,
  sendSms
} from './sms';
import { computeSystemKwFromProducts } from '../quotationSystemKw';

/** §DC — Accounts Cost of site / Profit unlock (sentinel, not a dealer QT). */
export const ACCOUNTS_PROFIT_UNLOCK_PURPOSE = 'accounts_profit_unlock' as const;
export const ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID = 'ACCOUNTS-SITE-PROFIT';

export const isAccountsProfitUnlockScope = (quotationId: string, purpose: ApprovalOtpPurpose): boolean =>
  purpose === ACCOUNTS_PROFIT_UNLOCK_PURPOSE &&
  String(quotationId || '').trim().toUpperCase() === ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID;

export const APPROVAL_OTP_RECIPIENTS: Record<
  ApprovalOtpRecipient,
  { label: string; mobileNumber: string }
> = {
  kamlesh: { label: 'Kamlesh Sir', mobileNumber: '9269666646' },
  sunil: { label: 'Sunil Sir', mobileNumber: '9251666646' },
  hr: { label: 'HR', mobileNumber: '9251005610' },
  mohan: { label: 'Mohan Sir', mobileNumber: '7737015235' }
};

const OTP_TTL_MS = 30 * 60 * 1000;

const normalizeRecipient = (raw: unknown, purpose?: ApprovalOtpPurpose): ApprovalOtpRecipient => {
  const key = String(raw || 'kamlesh').trim().toLowerCase();
  if (key === 'sunil') return 'sunil';
  if (purpose === ACCOUNTS_PROFIT_UNLOCK_PURPOSE) {
    // §DC — Accounts profit unlock uses Mohan Sir (7737015235), never HR (9251005610).
    if (key === 'mohan' || key === 'hr') return 'mohan';
    return 'kamlesh';
  }
  if (key === 'mohan') return 'mohan';
  if (key === 'hr') return 'hr';
  return 'kamlesh';
};

/** Thrown for bad input (route maps to 400). */
export class ApprovalOtpValidationError extends Error {}
export class ApprovalOtpForbiddenError extends Error {}
export class ApprovalOtpNotFoundError extends Error {}

/**
 * approve | file_login_unlock | metering_step | installation_submit | visit_action |
 * accounts_profit_unlock (FE also sends otpPurpose alias).
 * Missing/empty → approve. Unknown → 400 (never default to approve: an approve OTP
 * must not be able to pass a metering step / profit unlock).
 */
export const normalizePurpose = (raw: unknown): ApprovalOtpPurpose => {
  const p = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  if (!p || p === 'approve') return 'approve';
  if (p === 'metering_step' || p === 'meteringstep' || p === 'metering') {
    return 'metering_step';
  }
  if (p === 'installation_submit' || p === 'installationsubmit' || p === 'installation') {
    return 'installation_submit';
  }
  if (p === 'visit_action' || p === 'visitaction' || p === 'visit') {
    return 'visit_action';
  }
  if (
    p === 'file_login_unlock' ||
    p === 'fileloginunlock' ||
    p === 'unlock_file_login' ||
    p === 'file_login'
  ) {
    return 'file_login_unlock';
  }
  if (
    p === 'accounts_profit_unlock' ||
    p === 'accounts_site_profit_unlock' ||
    p === 'cost_of_site_unlock' ||
    p === 'profit_unlock' ||
    p === 'accountsprofitunlock'
  ) {
    return 'accounts_profit_unlock';
  }
  if (
    p === 'customer_transfer' ||
    p === 'customertransfer' ||
    p === 'quotation_edit' ||
    p === 'customer_edit'
  ) {
    return 'customer_transfer';
  }
  throw new ApprovalOtpValidationError(`Unsupported OTP purpose: ${p}`);
};

export const normalizeMobile10 = (raw: unknown): string => {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length > 10 ? d.slice(-10) : d;
};

const fullNameOf = (u: Pick<QuotationAssignable, 'fullName' | 'username'>): string =>
  u.fullName || u.username || 'Assignee';

/** Purposes whose OTP goes to an "assignee" picked from an access-checkbox directory. */
export const ASSIGNEE_PURPOSE_ACCESS: Partial<Record<ApprovalOtpPurpose, AccessKey>> = {
  metering_step: 'metering',
  installation_submit: 'installation'
};

const ACCESS_LABEL: Record<string, string> = { metering: 'Metering', installation: 'Installation' };

/** `?access=installation|metering` → access key; anything else → 400. */
export const parseAssigneeAccess = (raw: unknown): AccessKey => {
  const v = String(Array.isArray(raw) ? raw[0] : raw ?? '')
    .trim()
    .toLowerCase();
  if (v === 'metering') return 'metering';
  if (v === 'installation' || v === 'installer') return 'installation';
  throw new ApprovalOtpValidationError('access must be "installation" or "metering"');
};

export type ApprovalOtpAssignee = {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  mobile: string;
};

/** Active users with the given access checkbox AND a valid 10-digit mobile. */
export const listApprovalOtpAssignees = async (accessKey: AccessKey): Promise<ApprovalOtpAssignee[]> => {
  const rows = await listQuotationAssignable({ isActive: true, accessKey });
  return rows
    .map((u) => ({
      id: u.id,
      username: u.username,
      firstName: u.firstName,
      lastName: u.lastName,
      mobile: normalizeMobile10(u.mobile)
    }))
    .filter((u) => /^\d{10}$/.test(u.mobile));
};

/** Resolve the recipient from the DB (id, then username fallback). Never trusts a client mobile. */
const resolveAssigneeRecipient = async (
  accessKey: AccessKey,
  recipientUserId?: string,
  recipientUsername?: string
): Promise<{ user: QuotationAssignable; mobile: string }> => {
  const id = String(recipientUserId || '').trim();
  const username = String(recipientUsername || '').trim().toLowerCase();
  if (!id && !username) {
    throw new ApprovalOtpValidationError('recipientUserId is required for recipient "assignee"');
  }
  const rows = await listQuotationAssignable({ isActive: true, accessKey });
  const user =
    (id && rows.find((r) => r.id === id)) ||
    (!id && username && rows.find((r) => String(r.username || '').toLowerCase() === username)) ||
    null;
  if (!user) {
    throw new ApprovalOtpValidationError(
      `Recipient must be an active user with ${ACCESS_LABEL[accessKey] || accessKey} access`
    );
  }
  const mobile = normalizeMobile10(user.mobile);
  if (!/^\d{10}$/.test(mobile)) {
    throw new ApprovalOtpValidationError('Recipient has no valid 10-digit mobile number');
  }
  return { user, mobile };
};

export type OtpActor = { ids: string[]; isAdmin: boolean };

/**
 * visit_action: recipient = the visit's assigned visitor. The caller must be that
 * visitor (JWT id matches an assignment) or an admin (first assignment). Mobile from DB only.
 */
const resolveVisitRecipient = async (
  visitId: string,
  actor: OtpActor
): Promise<{ visit: Visit; userId: string; label: string; mobile: string }> => {
  if (!visitId) throw new ApprovalOtpValidationError('visitId is required for visit_action');
  const visit = await Visit.findByPk(visitId, {
    include: [{ model: VisitAssignment, as: 'assignments' }]
  });
  if (!visit) throw new ApprovalOtpNotFoundError('Visit not found');
  const assignments: any[] = (visit as any).assignments || [];
  const ids = new Set(actor.ids.map((i) => String(i)));
  const mine = assignments.find((a) => ids.has(String(a.visitorId || '')));
  const target = mine || (actor.isAdmin ? assignments[0] : null);
  if (!target) {
    throw new ApprovalOtpForbiddenError('You are not assigned to this visit');
  }
  const userId = String(target.visitorId);
  const person: any = (await Visitor.findByPk(userId)) || (await Dealer.findByPk(userId));
  const mobile = normalizeMobile10(person?.mobile);
  if (!/^\d{10}$/.test(mobile)) {
    throw new ApprovalOtpValidationError('Visitor has no valid 10-digit mobile number');
  }
  const label =
    `${person?.firstName || ''} ${person?.lastName || ''}`.trim() ||
    String(target.visitorName || person?.username || 'Visitor');
  return { visit, userId, label, mobile };
};

/** Same 2FA template; unlock uses a short context (approve keeps size/amt/set/phase). */
const smsMessageContext = (
  purpose: ApprovalOtpPurpose,
  approveContext: string
): string => {
  if (purpose === 'file_login_unlock') return 'file login unlock';
  if (purpose === 'metering_step') return 'metering step';
  if (purpose === 'installation_submit') return 'installation submit';
  if (purpose === 'visit_action') return 'visit action';
  if (purpose === 'accounts_profit_unlock') return 'accounts cost of site unlock';
  if (purpose === 'customer_transfer') return approveContext || 'customer transfer';
  return approveContext || 'quotation approval';
};

const otpSmsName = (raw: unknown): string =>
  String(raw || '')
    .replace(/[^a-zA-Z0-9 .]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);

/**
 * Same dealer → "<customer name> price modification".
 * Different dealer → "<customer name> transfer to <dealer name>".
 */
const resolveCustomerTransferSmsContext = async (
  quotationId: string,
  dealerIdRaw?: string
): Promise<string> => {
  const quotation = await Quotation.findByPk(quotationId);
  if (!quotation) throw new Error(`Quotation ${quotationId} not found`);
  const customer = quotation.customerId ? await Customer.findByPk(quotation.customerId) : null;
  const customerName =
    otpSmsName(`${customer?.firstName || ''} ${customer?.lastName || ''}`) || 'customer';
  const dealerId = String(dealerIdRaw || quotation.dealerId || '').trim();
  const customerQuotations = quotation.customerId
    ? await Quotation.findAll({
        where: { customerId: quotation.customerId },
        attributes: ['dealerId']
      })
    : [quotation];
  const dealerUnchanged =
    Boolean(dealerId) &&
    customerQuotations.every((row) => String(row.dealerId || '').trim() === dealerId);
  if (!dealerId || dealerUnchanged) {
    return `${customerName} price modification`;
  }
  const dealer = await Dealer.findByPk(dealerId);
  const dealerName =
    otpSmsName(`${dealer?.firstName || ''} ${dealer?.lastName || ''}`) ||
    otpSmsName(dealer?.username) ||
    'dealer';
  return `${customerName} transfer to ${dealerName}`;
};

const generateFourDigitOtp = (): string => {
  const n = Math.floor(1000 + Math.random() * 9000);
  return String(n);
};

/**
 * Drop existing OTP for this quotation + purpose (new send replaces old).
 * visit_action is keyed by (purpose, visit_id): a quotation can have several visits.
 */
const clearQuotationOtps = async (
  quotationId: string,
  purpose: ApprovalOtpPurpose,
  visitId?: string | null
): Promise<void> => {
  if (purpose === 'visit_action' && visitId) {
    await ApprovalOtp.destroy({ where: { purpose, visitId } });
    return;
  }
  await ApprovalOtp.destroy({ where: { quotationId, purpose } });
};

/** Periodic-style cleanup: erase expired OTPs. */
export const purgeExpiredApprovalOtps = async (): Promise<void> => {
  await ApprovalOtp.destroy({
    where: {
      expiresAt: { [Op.lt]: new Date() }
    }
  }).catch(() => undefined);
};

export type SendApprovalOtpResult = {
  quotationId: string;
  visitId: string | null;
  recipientKey: ApprovalOtpRecipientKey;
  recipientUserId: string | null;
  recipientLabel: string;
  mobileNumber: string;
  expiresAt: string;
  purpose: ApprovalOtpPurpose;
  /** DLT message var (no OTP) */
  context: string;
  systemSize: string;
  amount: string;
  systemSet: string;
  phase: string;
};

/** Resolve size / amount / set from quotation, then merge into one `context` string. */
const resolveOtpSmsPartsFromQuotation = async (quotationId: string) => {
  const quotation = await Quotation.findByPk(quotationId, {
    include: [{ model: QuotationProduct, as: 'products', required: false }]
  });
  if (!quotation) throw new Error(`Quotation ${quotationId} not found`);

  const products = (quotation as any).products;
  const productPlain =
    products && typeof products.get === 'function'
      ? (products.get({ plain: true }) as Record<string, unknown>)
      : (products as Record<string, unknown> | null);

  const systemType = String(
    productPlain?.systemType || quotation.systemType || ''
  ).toLowerCase();

  let systemKw = Number((quotation as any).systemKw);
  if (!Number.isFinite(systemKw) || systemKw <= 0) {
    const customPanels =
      productPlain?.customPanels ?? productPlain?.custom_panels ?? null;
    systemKw =
      computeSystemKwFromProducts(
        productPlain,
        Array.isArray(customPanels) ? customPanels : null,
        quotation.systemType
      ) || 0;
  }

  const subtotal = Number(
    quotation.subtotal ?? productPlain?.subtotal ?? quotation.totalAmount ?? 0
  );

  const phaseRaw = String(
    productPlain?.phase || (quotation as any).phase || ''
  );

  const systemSize = formatOtpSystemSize(systemKw);
  const amount = formatOtpAmount(subtotal);
  const systemSet = formatOtpSystemSet(systemType);
  const phase = formatOtpPhase(phaseRaw);

  return { systemSize, amount, systemSet, phase };
};

export const sendApprovalOtp = async (input: {
  quotationId: string;
  recipient?: string;
  recipientUserId?: string;
  recipientUsername?: string;
  mobileNumber?: string;
  purpose?: string;
  otpPurpose?: string;
  /** visit_action only */
  visitId?: string;
  visitAction?: string;
  /** FE step name (alias step_label) stored with the pending OTP. */
  stepLabel?: string;
  /** customer_transfer: dealer the customer is being moved to. */
  dealerId?: string;
  /** Caller identity (JWT) — used by visit_action to enforce "caller is that visitor or admin". */
  actor?: OtpActor;
}): Promise<SendApprovalOtpResult> => {
  const purpose = normalizePurpose(input.purpose ?? input.otpPurpose);
  const visitIdInput = String(input.visitId || '').trim();
  let quotationId = String(input.quotationId || '').trim();
  if (!quotationId && purpose === 'visit_action') quotationId = visitIdInput;
  if (!quotationId) throw new Error('quotationId is required');

  // §DC — Accounts profit unlock uses sentinel ACCOUNTS-SITE-PROFIT (no quotations row).
  if (purpose === 'accounts_profit_unlock') {
    if (quotationId.toUpperCase() !== ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID) {
      throw new ApprovalOtpValidationError(
        'accounts_profit_unlock requires quotationId ACCOUNTS-SITE-PROFIT'
      );
    }
    quotationId = ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID;
  }

  // visit_action / accounts_profit_unlock do not need a quotations row.
  const smsParts =
    purpose === 'visit_action' ||
    purpose === 'accounts_profit_unlock' ||
    purpose === 'customer_transfer'
      ? { systemSize: '', amount: '', systemSet: '', phase: '' }
      : await resolveOtpSmsPartsFromQuotation(quotationId);
  let visitId: string | null = null;

  let recipientKey: ApprovalOtpRecipientKey;
  let recipientUserId: string | null = null;
  let recipientLabel: string;
  let recipientMobile: string;
  const assigneeAccess = ASSIGNEE_PURPOSE_ACCESS[purpose];
  if (assigneeAccess) {
    if (String(input.recipient || '').trim().toLowerCase() !== 'assignee') {
      throw new ApprovalOtpValidationError(`${purpose} requires recipient "assignee"`);
    }
    const { user, mobile } = await resolveAssigneeRecipient(
      assigneeAccess,
      input.recipientUserId,
      input.recipientUsername
    );
    recipientKey = 'assignee';
    recipientUserId = user.id;
    recipientLabel = fullNameOf(user);
    recipientMobile = mobile;
  } else if (purpose === 'visit_action') {
    const resolved = await resolveVisitRecipient(
      visitIdInput,
      input.actor || { ids: [], isAdmin: false }
    );
    visitId = String(resolved.visit.id);
    if (resolved.visit.quotationId) quotationId = String(resolved.visit.quotationId);
    recipientKey = 'visitor';
    recipientUserId = resolved.userId;
    recipientLabel = resolved.label;
    recipientMobile = resolved.mobile;
  } else {
    recipientKey = normalizeRecipient(input.recipient, purpose);
    const staticRecipient = APPROVAL_OTP_RECIPIENTS[recipientKey];
    recipientLabel = staticRecipient.label;
    recipientMobile = staticRecipient.mobileNumber;
    if (purpose === ACCOUNTS_PROFIT_UNLOCK_PURPOSE && input.mobileNumber) {
      const digits = String(input.mobileNumber).replace(/\D/g, '').slice(-10);
      if (digits.length === 10 && digits !== APPROVAL_OTP_RECIPIENTS.hr.mobileNumber) {
        recipientMobile = digits;
      }
    }
  }
  const otp = generateFourDigitOtp();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  const approveContext =
    purpose === 'customer_transfer'
      ? await resolveCustomerTransferSmsContext(quotationId, input.dealerId)
      : buildOtpContext({
          systemSize: smsParts.systemSize,
          amount: smsParts.amount,
          systemSet: smsParts.systemSet,
          phase: smsParts.phase
        });
  const context = smsMessageContext(purpose, approveContext);

  await clearQuotationOtps(quotationId, purpose, visitId);
  await purgeExpiredApprovalOtps();

  await ApprovalOtp.create({
    quotationId,
    otp,
    recipientKey,
    recipientUserId,
    visitId,
    stepLabel:
      String(input.stepLabel || input.visitAction || '')
        .trim()
        .slice(0, 160) || null,
    mobileNumber: recipientMobile,
    purpose,
    expiresAt
  });

  // Template: Your OTP for ChairBord ${context} is: ${otp} .Please do not share...
  await sendSms(recipientMobile, context, otp, '2FA_AUTH');

  return {
    quotationId,
    visitId,
    recipientKey,
    recipientUserId,
    recipientLabel,
    mobileNumber: recipientMobile,
    expiresAt: expiresAt.toISOString(),
    purpose,
    context,
    systemSize: smsParts.systemSize,
    amount: smsParts.amount,
    systemSet: smsParts.systemSet,
    phase: smsParts.phase
  };
};

export type VerifyApprovalOtpResult = {
  quotationId: string;
  visitId: string | null;
  verified: true;
  purpose: ApprovalOtpPurpose;
  /** Who received the OTP (for status timeline / approve audit). */
  recipientKey: ApprovalOtpRecipientKey;
  recipientUserId: string | null;
  recipientLabel: string;
  mobileNumber: string;
};

export const verifyApprovalOtp = async (input: {
  quotationId: string;
  otp: string;
  purpose?: string;
  otpPurpose?: string;
  /** visit_action only */
  visitId?: string;
  actor?: OtpActor;
}): Promise<VerifyApprovalOtpResult> => {
  const otp = String(input.otp || '').trim();
  const purpose = normalizePurpose(input.purpose ?? input.otpPurpose);
  const visitIdInput = String(input.visitId || '').trim();
  let quotationId = String(input.quotationId || '').trim();
  if (!quotationId && purpose === 'visit_action') quotationId = visitIdInput;
  if (!quotationId) throw new Error('quotationId is required');
  if (purpose === 'visit_action' && !visitIdInput) {
    throw new ApprovalOtpValidationError('visitId is required for visit_action');
  }
  if (purpose === 'accounts_profit_unlock') {
    if (quotationId.toUpperCase() !== ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID) {
      throw new ApprovalOtpValidationError(
        'accounts_profit_unlock requires quotationId ACCOUNTS-SITE-PROFIT'
      );
    }
    quotationId = ACCOUNTS_PROFIT_UNLOCK_SCOPE_ID;
  }
  if (!/^\d{4}$/.test(otp)) throw new Error('OTP must be a 4-digit code');

  await purgeExpiredApprovalOtps();

  // visit_action rows are keyed by (purpose, visit_id); an OTP for visit A cannot act on visit B.
  const row = await ApprovalOtp.findOne({
    where: purpose === 'visit_action' ? { purpose, visitId: visitIdInput } : { quotationId, purpose }
  });
  if (!row) {
    throw new Error('OTP not found or expired. Please send a new OTP.');
  }
  if (purpose === 'visit_action' && row.recipientUserId) {
    const actor = input.actor;
    if (!actor || !(actor.isAdmin || actor.ids.includes(String(row.recipientUserId)))) {
      throw new ApprovalOtpForbiddenError('You are not assigned to this visit');
    }
  }
  const rowVisitId = row.visitId || null;
  if (new Date(row.expiresAt).getTime() < Date.now()) {
    await clearQuotationOtps(row.quotationId, purpose, rowVisitId);
    throw new Error('OTP expired. Please send a new OTP.');
  }
  if (row.otp !== otp) {
    throw new Error('Incorrect OTP');
  }

  // Correct OTP → erase this purpose row only
  await clearQuotationOtps(row.quotationId, purpose, rowVisitId);
  quotationId = row.quotationId;

  const assigneeAccess = ASSIGNEE_PURPOSE_ACCESS[purpose];
  if (assigneeAccess || purpose === 'visit_action') {
    const recipientUserId = row.recipientUserId || null;
    let recipientLabel = purpose === 'visit_action' ? 'Visitor' : 'Assignee';
    if (recipientUserId) {
      try {
        if (assigneeAccess) {
          const rows = await listQuotationAssignable({ accessKey: assigneeAccess });
          const user = rows.find((r) => r.id === recipientUserId);
          if (user) recipientLabel = fullNameOf(user);
        } else {
          const person: any =
            (await Visitor.findByPk(recipientUserId)) || (await Dealer.findByPk(recipientUserId));
          const name = `${person?.firstName || ''} ${person?.lastName || ''}`.trim();
          if (name) recipientLabel = name;
        }
      } catch (err) {
        console.warn('Could not resolve OTP recipient label (non-fatal)', err);
      }
      // Audit stamp (also the hook for the optional stage-endpoint gates).
      try {
        if (purpose === 'visit_action') {
          await sequelize.query(
            `UPDATE visits
                SET "otpVerifiedBy" = :userId, "otpVerifiedAt" = NOW()
              WHERE id = :visitId`,
            { replacements: { userId: recipientUserId, visitId: rowVisitId } }
          );
        } else {
          const prefix = purpose === 'metering_step' ? 'metering' : 'installation';
          await sequelize.query(
            `UPDATE quotations
                SET "${prefix}OtpVerifiedByUserId" = :userId,
                    "${prefix}OtpVerifiedAt" = NOW()
              WHERE id = :quotationId`,
            { replacements: { userId: recipientUserId, quotationId } }
          );
        }
      } catch (err) {
        console.warn('Could not persist OTP audit (non-fatal)', err);
      }
    }
    // §93 / §CX — history row for the customer timeline. Verifier = OTP recipient (from the DB).
    try {
      await recordStepOtpVerification({
        quotationId,
        purpose,
        stepLabel: row.stepLabel,
        visitId: rowVisitId,
        verifiedByUserId: recipientUserId,
        verifiedByLabel: recipientLabel,
        verifiedByMobile: row.mobileNumber
      });
    } catch (err) {
      console.warn('Could not persist step OTP verification history (non-fatal)', err);
    }
    return {
      quotationId,
      visitId: rowVisitId,
      verified: true,
      purpose,
      recipientKey: purpose === 'visit_action' ? 'visitor' : 'assignee',
      recipientUserId,
      recipientLabel,
      mobileNumber: row.mobileNumber
    };
  }

  const recipientKey = normalizeRecipient(row.recipientKey, purpose);
  const recipient = APPROVAL_OTP_RECIPIENTS[recipientKey];
  const mobileNumber = row.mobileNumber || recipient.mobileNumber;

  // Approve flow: stash verifier for statusHistory. Unlock: FE then PATCHes file-login.
  if (purpose === 'approve') {
    try {
      await Quotation.update(
        {
          approvalOtpVerifiedBy: recipientKey,
          approvalOtpVerifiedAt: new Date()
        } as any,
        { where: { id: quotationId } }
      );
    } catch (err) {
      console.warn('Could not persist approvalOtpVerifiedBy (non-fatal)', err);
    }
  }

  return {
    quotationId,
    visitId: null,
    verified: true,
    purpose,
    recipientKey,
    recipientUserId: null,
    recipientLabel: recipient.label,
    mobileNumber
  };
};

/** Resolve display label for OTP verifier stored on status history / approve body. */
export const approvalOtpRecipientLabel = (raw: unknown): string => {
  const key = normalizeRecipient(raw);
  return APPROVAL_OTP_RECIPIENTS[key].label;
};

export { normalizeRecipient };
