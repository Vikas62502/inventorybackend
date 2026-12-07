import sequelize from '../config/database';

/**
 * §93 / §CX — customer timeline: who verified the OTP at each step.
 * Purposes: metering_step | installation_submit | visit_action.
 * Table: quotation_step_otp_verifications (created in sequelizeBootstrap).
 */

export type StepOtpVerificationApi = {
  id: string;
  purpose: string;
  stepLabel: string;
  at: string;
  byLabel: string;
  byMobile: string | null;
  byUserId: string | null;
  visitId: string | null;
};

export const STEP_OTP_PURPOSES = ['metering_step', 'installation_submit', 'visit_action'];

const toIso = (v: unknown): string => {
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

const mapRow = (r: any): StepOtpVerificationApi => ({
  id: String(r.id),
  purpose: String(r.purpose),
  stepLabel: String(r.step_label ?? ''),
  at: toIso(r.verified_at),
  byLabel: String(r.verified_by_label ?? ''),
  byMobile: r.verified_by_mobile ? String(r.verified_by_mobile) : null,
  byUserId: r.verified_by_user_id ? String(r.verified_by_user_id) : null,
  visitId: r.visit_id ? String(r.visit_id) : null
});

/** Insert one verification row. Values come from the OTP row / DB, never the client. */
export const recordStepOtpVerification = async (input: {
  quotationId: string;
  purpose: string;
  stepLabel: string | null | undefined;
  visitId?: string | null;
  verifiedByUserId?: string | null;
  verifiedByLabel: string;
  verifiedByMobile?: string | null;
}): Promise<void> => {
  await sequelize.query(
    `INSERT INTO quotation_step_otp_verifications
       (quotation_id, purpose, step_label, visit_id,
        verified_by_user_id, verified_by_label, verified_by_mobile, verified_at)
     VALUES (:quotationId, :purpose, :stepLabel, :visitId,
             :userId, :label, :mobile, NOW())`,
    {
      replacements: {
        quotationId: input.quotationId,
        purpose: input.purpose,
        stepLabel: String(input.stepLabel || '').trim().slice(0, 160) || input.purpose,
        visitId: input.visitId || null,
        userId: input.verifiedByUserId || null,
        label: String(input.verifiedByLabel || '').trim().slice(0, 160) || 'Unknown',
        mobile: input.verifiedByMobile ? String(input.verifiedByMobile).slice(0, 20) : null
      }
    }
  );
};

/** One query for a whole page of quotations. Oldest → newest. Never throws. */
export const loadStepOtpVerificationsMap = async (
  quotationIds: Array<string | number>
): Promise<Map<string, StepOtpVerificationApi[]>> => {
  const out = new Map<string, StepOtpVerificationApi[]>();
  const ids = Array.from(new Set(quotationIds.map((id) => String(id)).filter(Boolean)));
  if (!ids.length) return out;
  try {
    const rows = (await sequelize.query(
      `SELECT id, quotation_id, purpose, step_label, visit_id, verified_by_user_id,
              verified_by_label, verified_by_mobile, verified_at
         FROM quotation_step_otp_verifications
        WHERE quotation_id IN (:ids)
        ORDER BY verified_at ASC, id ASC`,
      { replacements: { ids }, type: 'SELECT' as any }
    )) as any[];
    for (const r of rows) {
      const key = String(r.quotation_id);
      if (!out.has(key)) out.set(key, []);
      out.get(key)!.push(mapRow(r));
    }
  } catch {
    // table missing / transient error: timeline rows are non-critical
  }
  return out;
};

export const stepOtpVerificationApiFields = (entries?: StepOtpVerificationApi[] | null) => {
  const list = entries || [];
  return {
    stepOtpVerifications: list,
    step_otp_verifications: list
  };
};

export const loadStepOtpVerificationApiFields = async (quotationId: string) => {
  const map = await loadStepOtpVerificationsMap([quotationId]);
  return stepOtpVerificationApiFields(map.get(String(quotationId)));
};
