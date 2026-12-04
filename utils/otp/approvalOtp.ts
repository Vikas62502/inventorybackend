import { Op } from 'sequelize';
import ApprovalOtp, {
  type ApprovalOtpPurpose,
  type ApprovalOtpRecipient
} from '../../models/ApprovalOtp';
import { Quotation, QuotationProduct } from '../../models/index-quotation';
import {
  buildOtpContext,
  formatOtpAmount,
  formatOtpPhase,
  formatOtpSystemSet,
  formatOtpSystemSize,
  sendSms
} from './sms';
import { computeSystemKwFromProducts } from '../quotationSystemKw';

export const APPROVAL_OTP_RECIPIENTS: Record<
  ApprovalOtpRecipient,
  { label: string; mobileNumber: string }
> = {
  kamlesh: { label: 'Kamlesh Sir', mobileNumber: '9269666646' },
  sunil: { label: 'Sunil Sir', mobileNumber: '9251666646' },
  hr: { label: 'HR', mobileNumber: '9251005610' }
};

const OTP_TTL_MS = 30 * 60 * 1000;

const normalizeRecipient = (raw: unknown): ApprovalOtpRecipient => {
  const key = String(raw || 'kamlesh').trim().toLowerCase();
  if (key === 'sunil') return 'sunil';
  if (key === 'hr') return 'hr';
  return 'kamlesh';
};

/** approve | file_login_unlock (FE also sends otpPurpose alias). */
export const normalizePurpose = (raw: unknown): ApprovalOtpPurpose => {
  const p = String(raw || 'approve')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  if (
    p === 'file_login_unlock' ||
    p === 'fileloginunlock' ||
    p === 'unlock_file_login' ||
    p === 'file_login'
  ) {
    return 'file_login_unlock';
  }
  return 'approve';
};

/** Same 2FA template; unlock uses a short context (approve keeps size/amt/set/phase). */
const smsMessageContext = (
  purpose: ApprovalOtpPurpose,
  approveContext: string
): string => {
  if (purpose === 'file_login_unlock') return 'file login unlock';
  return approveContext || 'quotation approval';
};

const generateFourDigitOtp = (): string => {
  const n = Math.floor(1000 + Math.random() * 9000);
  return String(n);
};

/** Drop existing OTP for this quotation + purpose (new send replaces old). */
const clearQuotationOtps = async (
  quotationId: string,
  purpose: ApprovalOtpPurpose
): Promise<void> => {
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
  recipientKey: ApprovalOtpRecipient;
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
  purpose?: string;
  otpPurpose?: string;
}): Promise<SendApprovalOtpResult> => {
  const quotationId = String(input.quotationId || '').trim();
  if (!quotationId) throw new Error('quotationId is required');

  const purpose = normalizePurpose(input.purpose ?? input.otpPurpose);
  const smsParts = await resolveOtpSmsPartsFromQuotation(quotationId);

  const recipientKey = normalizeRecipient(input.recipient);
  const recipient = APPROVAL_OTP_RECIPIENTS[recipientKey];
  const otp = generateFourDigitOtp();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  const approveContext = buildOtpContext({
    systemSize: smsParts.systemSize,
    amount: smsParts.amount,
    systemSet: smsParts.systemSet,
    phase: smsParts.phase
  });
  const context = smsMessageContext(purpose, approveContext);

  await clearQuotationOtps(quotationId, purpose);
  await purgeExpiredApprovalOtps();

  await ApprovalOtp.create({
    quotationId,
    otp,
    recipientKey,
    mobileNumber: recipient.mobileNumber,
    purpose,
    expiresAt
  });

  // Template: Your OTP for ChairBord ${context} is: ${otp} .Please do not share...
  await sendSms(recipient.mobileNumber, context, otp, '2FA_AUTH');

  return {
    quotationId,
    recipientKey,
    recipientLabel: recipient.label,
    mobileNumber: recipient.mobileNumber,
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
  verified: true;
  purpose: ApprovalOtpPurpose;
  /** Who received the OTP (for status timeline / approve audit). */
  recipientKey: ApprovalOtpRecipient;
  recipientLabel: string;
  mobileNumber: string;
};

export const verifyApprovalOtp = async (input: {
  quotationId: string;
  otp: string;
  purpose?: string;
  otpPurpose?: string;
}): Promise<VerifyApprovalOtpResult> => {
  const quotationId = String(input.quotationId || '').trim();
  const otp = String(input.otp || '').trim();
  const purpose = normalizePurpose(input.purpose ?? input.otpPurpose);
  if (!quotationId) throw new Error('quotationId is required');
  if (!/^\d{4}$/.test(otp)) throw new Error('OTP must be a 4-digit code');

  await purgeExpiredApprovalOtps();

  const row = await ApprovalOtp.findOne({ where: { quotationId, purpose } });
  if (!row) {
    throw new Error('OTP not found or expired. Please send a new OTP.');
  }
  if (new Date(row.expiresAt).getTime() < Date.now()) {
    await clearQuotationOtps(quotationId, purpose);
    throw new Error('OTP expired. Please send a new OTP.');
  }
  if (row.otp !== otp) {
    throw new Error('Incorrect OTP');
  }

  const recipientKey = normalizeRecipient(row.recipientKey);
  const recipient = APPROVAL_OTP_RECIPIENTS[recipientKey];
  const mobileNumber = row.mobileNumber || recipient.mobileNumber;

  // Correct OTP → erase this purpose row only
  await clearQuotationOtps(quotationId, purpose);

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
    verified: true,
    purpose,
    recipientKey,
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
