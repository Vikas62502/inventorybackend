import { QueryTypes } from 'sequelize';
import sequelize from '../config/database';
import { Subvendor } from '../models/index-quotation';

export const OTHER_EXPENSE_VERIFICATION = ['pending', 'approved', 'rejected'] as const;
export type OtherExpenseVerification = (typeof OTHER_EXPENSE_VERIFICATION)[number];

export interface DealerOfficeOtherExpenseLine {
  description: string;
  amount: number;
  proofUrl: string | null;
  proof_url: string | null;
  proofName: string | null;
  proof_name: string | null;
}

export interface DealerOfficeOtherExpenseRow {
  quotation_id: string;
  dealer_id: string;
  lines_json: unknown;
  total: number;
  proof_url: string | null;
  proof_name: string | null;
  verification: OtherExpenseVerification;
  submitted_at: Date | string;
  submitted_by_label: string | null;
  verified_at: Date | string | null;
  verified_by_label: string | null;
  verify_remarks: string | null;
}

export interface DealerOfficeOtherExpenseApiRecord {
  quotationId: string;
  dealerId: string;
  lines: DealerOfficeOtherExpenseLine[];
  total: number;
  proofUrl: string | null;
  proof_url: string | null;
  proofName: string | null;
  proof_name: string | null;
  verification: OtherExpenseVerification;
  submittedAt: string | null;
  submittedByLabel: string | null;
  verifiedAt: string | null;
  verifiedByLabel: string | null;
  verifyRemarks: string | null;
}

export interface DealerOfficeOtherExpenseApiFields {
  dealerOfficeOtherExpenses: DealerOfficeOtherExpenseApiRecord | null;
  dealer_office_other_expenses: DealerOfficeOtherExpenseApiRecord | null;
  dealerOfficeOtherExpenseTotal: number;
  dealer_office_other_expense_total: number;
}

export const normalizeOtherExpenseLines = (raw: unknown): DealerOfficeOtherExpenseLine[] => {
  const arr =
    typeof raw === 'string'
      ? (() => {
          try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
      : Array.isArray(raw)
        ? raw
        : [];
  const out: DealerOfficeOtherExpenseLine[] = [];
  for (const row of arr) {
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const amount = Math.round(Number(obj.amount) || 0);
    if (!(amount > 0)) continue;
    const proofUrl = String(obj.proofUrl ?? obj.proof_url ?? '').trim() || null;
    const proofName = String(obj.proofName ?? obj.proof_name ?? '').trim() || null;
    out.push({
      description: String(obj.description ?? '').trim(),
      amount,
      proofUrl,
      proof_url: proofUrl,
      proofName,
      proof_name: proofName
    });
  }
  return out;
};

export const otherExpenseTotal = (lines: unknown): number =>
  normalizeOtherExpenseLines(lines).reduce((sum, line) => sum + line.amount, 0);

export const linesUnchanged = (prevLines: unknown, nextLines: unknown): boolean => {
  const a = normalizeOtherExpenseLines(prevLines);
  const b = normalizeOtherExpenseLines(nextLines);
  if (a.length !== b.length) return false;
  return a.every(
    (line, idx) =>
      line.description === b[idx].description &&
      line.amount === b[idx].amount &&
      (line.proofUrl || '') === (b[idx].proofUrl || '')
  );
};

export const approvedOtherExpenseProfit = (
  record: { verification?: unknown; total?: unknown } | null | undefined
): number => {
  if (!record || record.verification !== 'approved') return 0;
  const total = Math.round(Number(record.total) || 0);
  return total > 0 ? total : 0;
};

const toIsoOrNull = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
};

const normalizeVerification = (raw: unknown): OtherExpenseVerification => {
  const s = String(raw || 'pending').trim().toLowerCase();
  if (s === 'approved' || s === 'rejected' || s === 'pending') return s;
  return 'pending';
};

export const rowToApiRecord = (
  row: DealerOfficeOtherExpenseRow | null | undefined
): DealerOfficeOtherExpenseApiRecord | null => {
  if (!row) return null;
  const lines = normalizeOtherExpenseLines(row.lines_json);
  const total = Math.round(Number(row.total) || otherExpenseTotal(lines));
  const firstLineProofUrl = lines[0]?.proofUrl || null;
  const firstLineProofName = lines[0]?.proofName || null;
  const proofUrl = firstLineProofUrl || (row.proof_url ? String(row.proof_url).trim() || null : null);
  const proofName = firstLineProofName || (row.proof_name ? String(row.proof_name).trim() || null : null);
  return {
    quotationId: String(row.quotation_id),
    dealerId: String(row.dealer_id),
    lines,
    total,
    proofUrl,
    proof_url: proofUrl,
    proofName,
    proof_name: proofName,
    verification: normalizeVerification(row.verification),
    submittedAt: toIsoOrNull(row.submitted_at),
    submittedByLabel: row.submitted_by_label ? String(row.submitted_by_label) : null,
    verifiedAt: toIsoOrNull(row.verified_at),
    verifiedByLabel: row.verified_by_label ? String(row.verified_by_label) : null,
    verifyRemarks: row.verify_remarks ? String(row.verify_remarks) : null
  };
};

export const buildDealerOfficeOtherExpenseApiFields = (
  row: DealerOfficeOtherExpenseRow | null | undefined
): DealerOfficeOtherExpenseApiFields => {
  const record = rowToApiRecord(row);
  const approvedTotal = approvedOtherExpenseProfit(record);
  return {
    dealerOfficeOtherExpenses: record,
    dealer_office_other_expenses: record,
    dealerOfficeOtherExpenseTotal: approvedTotal,
    dealer_office_other_expense_total: approvedTotal
  };
};

/** True only when a subvendors row exists with kind = 'office_inside' AND dealer_id = dealerId. */
export const isDealerOfficeInside = async (dealerId: string | null | undefined): Promise<boolean> => {
  const id = String(dealerId || '').trim();
  if (!id) return false;
  const row = await Subvendor.findOne({
    where: { kind: 'office_inside', dealerId: id },
    attributes: ['id']
  });
  return Boolean(row);
};

export const loadDealerOfficeOtherExpenseFieldsMap = async (
  quotationIds: string[]
): Promise<Map<string, DealerOfficeOtherExpenseApiFields>> => {
  const map = new Map<string, DealerOfficeOtherExpenseApiFields>();
  const uniqueIds = Array.from(new Set(quotationIds.map((id) => String(id || '').trim()).filter(Boolean)));
  if (!uniqueIds.length) return map;

  try {
    const rows = await sequelize.query<DealerOfficeOtherExpenseRow>(
      `SELECT quotation_id, dealer_id, lines_json, total, proof_url, proof_name, verification,
              submitted_at, submitted_by_label, verified_at, verified_by_label, verify_remarks
         FROM quotation_dealer_office_other_expenses
        WHERE quotation_id IN (:ids)`,
      {
        replacements: { ids: uniqueIds },
        type: QueryTypes.SELECT
      }
    );
    for (const row of rows) {
      map.set(String(row.quotation_id), buildDealerOfficeOtherExpenseApiFields(row));
    }
  } catch {
    // Table may not exist yet in a fresh test DB; default to null/0.
  }

  for (const id of uniqueIds) {
    if (!map.has(id)) map.set(id, buildDealerOfficeOtherExpenseApiFields(null));
  }
  return map;
};

export const loadDealerOfficeOtherExpenseFields = async (
  quotationId: string
): Promise<DealerOfficeOtherExpenseApiFields> => {
  const map = await loadDealerOfficeOtherExpenseFieldsMap([quotationId]);
  return map.get(String(quotationId)) || buildDealerOfficeOtherExpenseApiFields(null);
};

export const upsertDealerOfficeOtherExpense = async (params: {
  quotationId: string;
  dealerId: string;
  lines: DealerOfficeOtherExpenseLine[];
  submittedByLabel: string | null;
  proofUrl?: string | null;
  proofName?: string | null;
}): Promise<DealerOfficeOtherExpenseRow> => {
  const total = otherExpenseTotal(params.lines);
  const storedLines = params.lines.map((line) => ({
    description: line.description,
    amount: line.amount,
    proofUrl: line.proofUrl || null,
    proofName: line.proofName || null
  }));
  const firstProofUrl = storedLines[0]?.proofUrl || (params.proofUrl ? String(params.proofUrl).trim() || null : null);
  const firstProofName = storedLines[0]?.proofName || (params.proofName ? String(params.proofName).trim() || null : null);
  const existingRows = await sequelize.query<DealerOfficeOtherExpenseRow>(
    `SELECT quotation_id, dealer_id, lines_json, total, proof_url, proof_name, verification,
            submitted_at, submitted_by_label, verified_at, verified_by_label, verify_remarks
       FROM quotation_dealer_office_other_expenses
      WHERE quotation_id = :quotationId
      LIMIT 1`,
    {
      replacements: { quotationId: params.quotationId },
      type: QueryTypes.SELECT
    }
  );
  const existing = existingRows[0] || null;
  const unchanged = existing ? linesUnchanged(existing.lines_json, params.lines) : false;

  if (existing && unchanged) {
    const [updated] = await sequelize.query<DealerOfficeOtherExpenseRow>(
      `UPDATE quotation_dealer_office_other_expenses
          SET submitted_by_label = COALESCE(:submittedByLabel, submitted_by_label),
              lines_json = :linesJson::jsonb,
              proof_url = COALESCE(:proofUrl, proof_url),
              proof_name = COALESCE(:proofName, proof_name)
        WHERE quotation_id = :quotationId
        RETURNING quotation_id, dealer_id, lines_json, total, proof_url, proof_name, verification,
                  submitted_at, submitted_by_label, verified_at, verified_by_label, verify_remarks`,
      {
        replacements: {
          quotationId: params.quotationId,
          submittedByLabel: params.submittedByLabel || null,
          linesJson: JSON.stringify(storedLines),
          proofUrl: firstProofUrl,
          proofName: firstProofName
        },
        type: QueryTypes.SELECT
      }
    );
    return updated || existing;
  }

  const [upserted] = await sequelize.query<DealerOfficeOtherExpenseRow>(
    `INSERT INTO quotation_dealer_office_other_expenses (
        quotation_id, dealer_id, lines_json, total, proof_url, proof_name, verification,
        submitted_at, submitted_by_label, verified_at, verified_by_label, verify_remarks
      ) VALUES (
        :quotationId, :dealerId, :linesJson::jsonb, :total, :proofUrl, :proofName, 'pending',
        NOW(), :submittedByLabel, NULL, NULL, NULL
      )
      ON CONFLICT (quotation_id) DO UPDATE SET
        dealer_id = EXCLUDED.dealer_id,
        lines_json = EXCLUDED.lines_json,
        total = EXCLUDED.total,
        proof_url = EXCLUDED.proof_url,
        proof_name = EXCLUDED.proof_name,
        verification = 'pending',
        submitted_at = NOW(),
        submitted_by_label = EXCLUDED.submitted_by_label,
        verified_at = NULL,
        verified_by_label = NULL,
        verify_remarks = NULL
      RETURNING quotation_id, dealer_id, lines_json, total, proof_url, proof_name, verification,
                submitted_at, submitted_by_label, verified_at, verified_by_label, verify_remarks`,
    {
      replacements: {
        quotationId: params.quotationId,
        dealerId: params.dealerId,
        linesJson: JSON.stringify(storedLines),
        total,
        proofUrl: firstProofUrl,
        proofName: firstProofName,
        submittedByLabel: params.submittedByLabel || null
      },
      type: QueryTypes.SELECT
    }
  );
  return upserted;
};

export const verifyDealerOfficeOtherExpense = async (params: {
  quotationId: string;
  decision: 'approved' | 'rejected';
  verifiedByLabel: string | null;
  verifyRemarks: string | null;
}): Promise<DealerOfficeOtherExpenseRow | null> => {
  const rows = await sequelize.query<DealerOfficeOtherExpenseRow>(
    `UPDATE quotation_dealer_office_other_expenses
        SET verification = :decision,
            verified_at = NOW(),
            verified_by_label = :verifiedByLabel,
            verify_remarks = :verifyRemarks
      WHERE quotation_id = :quotationId
      RETURNING quotation_id, dealer_id, lines_json, total, proof_url, proof_name, verification,
                submitted_at, submitted_by_label, verified_at, verified_by_label, verify_remarks`,
    {
      replacements: {
        quotationId: params.quotationId,
        decision: params.decision,
        verifiedByLabel: params.verifiedByLabel || null,
        verifyRemarks: params.verifyRemarks || null
      },
      type: QueryTypes.SELECT
    }
  );
  return rows[0] || null;
};

export const listDealerOfficeOtherExpenses = async (opts?: {
  verification?: OtherExpenseVerification;
  page?: number;
  limit?: number;
}) => {
  const whereClause = opts?.verification ? 'WHERE e.verification = :verification' : '';
  const page = Math.max(1, Number(opts?.page) || 1);
  const limit = Math.min(Math.max(Number(opts?.limit) || 250, 1), 1000);
  const offset = (page - 1) * limit;
  const replacements: Record<string, unknown> = {
    limit,
    offset,
    ...(opts?.verification ? { verification: opts.verification } : {})
  };

  const countRows = await sequelize.query<{ total: string | number }>(
    `SELECT COUNT(*)::int AS total
       FROM quotation_dealer_office_other_expenses e
       ${whereClause}`,
    {
      replacements: opts?.verification ? { verification: opts.verification } : {},
      type: QueryTypes.SELECT
    }
  );
  const total = Number(countRows[0]?.total) || 0;

  const rows = await sequelize.query<
    DealerOfficeOtherExpenseRow & {
      customer_name: string | null;
      customer_mobile: string | null;
      dealer_first_name: string | null;
      dealer_last_name: string | null;
    }
  >(
    `SELECT e.quotation_id, e.dealer_id, e.lines_json, e.total, e.proof_url, e.proof_name, e.verification,
            e.submitted_at, e.submitted_by_label, e.verified_at, e.verified_by_label, e.verify_remarks,
            CONCAT_WS(' ', NULLIF(c."firstName", ''), NULLIF(c."lastName", '')) AS customer_name,
            c."mobile" AS customer_mobile,
            d."firstName" AS dealer_first_name,
            d."lastName" AS dealer_last_name
       FROM quotation_dealer_office_other_expenses e
       LEFT JOIN quotations q ON q.id = e.quotation_id
       LEFT JOIN customers c ON c.id = q."customerId"
       LEFT JOIN dealers d ON d.id = e.dealer_id
       ${whereClause}
      ORDER BY e.submitted_at DESC
      LIMIT :limit OFFSET :offset`,
    {
      replacements,
      type: QueryTypes.SELECT
    }
  );

  const items = rows.map((row) => {
    const apiFields = buildDealerOfficeOtherExpenseApiFields(row);
    const dealerName = `${row.dealer_first_name || ''} ${row.dealer_last_name || ''}`.trim() || null;
    return {
      ...apiFields,
      quotationId: String(row.quotation_id),
      dealerId: String(row.dealer_id),
      customerName: row.customer_name ? String(row.customer_name).trim() : null,
      customerMobile: row.customer_mobile ? String(row.customer_mobile).trim() : null,
      dealerName
    };
  });

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
      hasNext: page * limit < total
    }
  };
};
