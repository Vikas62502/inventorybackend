import { v4 as uuidv4 } from 'uuid';
import type { Transaction } from 'sequelize';
import sequelize from '../config/database';

/**
 * §94 / §CY — Accounts → Expenses "Cost of site addition".
 * Stages: dealer | visitor | installation | metering | final_confirmation.
 * Every submission is `pending`; only Accounts-approved stages count.
 * Row per line in quotation_site_addition_expenses; stage-level metadata is repeated per row.
 */

export const SITE_ADDITION_STAGES = [
  'dealer',
  'visitor',
  'installation',
  'metering',
  'final_confirmation'
] as const;
export type SiteAdditionStage = (typeof SITE_ADDITION_STAGES)[number];
export type SiteAdditionVerification = 'pending' | 'approved' | 'rejected';
export type SiteAdditionLine = {
  description: string;
  amount: number;
  proofUrl?: string;
  proof_url?: string;
  proofName?: string;
  proof_name?: string;
};

export const isSiteAdditionStage = (v: unknown): v is SiteAdditionStage =>
  (SITE_ADDITION_STAGES as readonly string[]).includes(String(v));

export const normalizeSiteAdditionStage = (raw: unknown): SiteAdditionStage | null => {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (s === 'final' || s === 'finalconfirmation' || s === 'baldev') return 'final_confirmation';
  if (s === 'installer') return 'installation';
  return isSiteAdditionStage(s) ? s : null;
};

const money = (v: unknown): number => Math.round((Number(v) || 0) * 100) / 100;

/** Accepts an array or a JSON string; drops lines without a positive amount. */
export const parseSiteAdditionLines = (raw: unknown): SiteAdditionLine[] => {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!t) return [];
    try {
      parsed = JSON.parse(t);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const out: SiteAdditionLine[] = [];
  for (const row of parsed as any[]) {
    if (!row || typeof row !== 'object') continue;
    const amount = money(row.amount);
    if (!(amount > 0)) continue;
    const proofUrl = String(row.proofUrl ?? row.proof_url ?? '').trim();
    const proofName = String(row.proofName ?? row.proof_name ?? '').trim();
    out.push({
      description: String(row.description ?? '').trim().slice(0, 500) || 'Expense',
      amount,
      ...(proofUrl ? { proofUrl, proof_url: proofUrl } : {}),
      ...(proofName ? { proofName, proof_name: proofName } : {})
    });
  }
  return out;
};

export const sumSiteAdditionLines = (lines: SiteAdditionLine[]): number =>
  money(lines.reduce((s, l) => s + l.amount, 0));

export type SiteAdditionActor = {
  userId: string | null;
  label: string;
  role: string;
};

type StageRow = {
  id: string;
  stage: SiteAdditionStage;
  description: string;
  amount: number;
  submittedAt: string;
  verification: SiteAdditionVerification;
  submittedByUserId: string | null;
  submittedByLabel: string;
  submittedByRole: string;
  verifiedAt: string | null;
  verifiedByLabel: string;
  verifyRemarks: string;
  proofUrl: string;
  proofName: string;
};

export type SiteAdditionStageApi = {
  lines: SiteAdditionLine[];
  total: number;
  /** Submitted time (kept as `approvedAt` for FE compatibility). */
  approvedAt: string;
  verification: SiteAdditionVerification;
  submittedByLabel: string;
  submittedByRole: string;
  verifiedAt: string;
  verifiedByLabel: string;
  verifyRemarks: string;
  proofUrl: string;
  proof_url: string;
  proofName: string;
  proof_name: string;
};

const emptyStage = (): SiteAdditionStageApi => ({
  lines: [],
  total: 0,
  approvedAt: '',
  verification: 'pending',
  submittedByLabel: '',
  submittedByRole: '',
  verifiedAt: '',
  verifiedByLabel: '',
  verifyRemarks: '',
  proofUrl: '',
  proof_url: '',
  proofName: '',
  proof_name: ''
});

const toIso = (v: unknown): string => {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
};

const mapRow = (r: any): StageRow => ({
  id: String(r.id),
  stage: r.stage,
  description: String(r.description ?? ''),
  amount: money(r.amount),
  submittedAt: toIso(r.approved_at),
  verification: (['approved', 'rejected'].includes(r.verification) ? r.verification : 'pending') as SiteAdditionVerification,
  submittedByUserId: r.submitted_by_user_id ? String(r.submitted_by_user_id) : null,
  submittedByLabel: String(r.submitted_by_label ?? ''),
  submittedByRole: String(r.submitted_by_role ?? ''),
  verifiedAt: toIso(r.verified_at) || null,
  verifiedByLabel: String(r.verified_by_label ?? ''),
  verifyRemarks: String(r.verify_remarks ?? ''),
  proofUrl: String(r.proof_url ?? '').trim(),
  proofName: String(r.proof_name ?? '').trim()
});

const stageFromRows = (rows: StageRow[]): SiteAdditionStageApi => {
  if (!rows.length) return emptyStage();
  const head = rows[0];
  const lines: SiteAdditionLine[] = rows.map((r) => ({
    description: r.description,
    amount: r.amount,
    ...(r.proofUrl ? { proofUrl: r.proofUrl, proof_url: r.proofUrl } : {}),
    ...(r.proofName ? { proofName: r.proofName, proof_name: r.proofName } : {})
  }));
  const proofUrl = head.proofUrl || rows.find((r) => r.proofUrl)?.proofUrl || '';
  const proofName = head.proofName || rows.find((r) => r.proofName)?.proofName || '';
  return {
    lines,
    total: sumSiteAdditionLines(lines),
    approvedAt: head.submittedAt,
    verification: head.verification,
    submittedByLabel: head.submittedByLabel,
    submittedByRole: head.submittedByRole,
    verifiedAt: head.verifiedAt || '',
    verifiedByLabel: head.verifiedByLabel,
    verifyRemarks: head.verifyRemarks,
    proofUrl,
    proof_url: proofUrl,
    proofName,
    proof_name: proofName
  };
};

export type SiteAdditionApiFields = ReturnType<typeof buildSiteAdditionApiFields>;

export const buildSiteAdditionApiFields = (
  stages: Partial<Record<SiteAdditionStage, SiteAdditionStageApi>>
) => {
  const siteAdditionExpenses = {} as Record<SiteAdditionStage, SiteAdditionStageApi>;
  let approved = 0;
  let pending = 0;
  for (const stage of SITE_ADDITION_STAGES) {
    const s = stages[stage] || emptyStage();
    siteAdditionExpenses[stage] = s;
    if (s.total > 0) {
      if (s.verification === 'approved') approved += s.total;
      else if (s.verification === 'pending') pending += s.total;
    }
  }
  approved = money(approved);
  pending = money(pending);
  // Legacy flat fields = installation stage with its stored verification (default pending).
  const inst = siteAdditionExpenses.installation;
  return {
    siteAdditionExpenses,
    site_addition_expenses: siteAdditionExpenses,
    siteAdditionTotal: approved,
    site_addition_total: approved,
    siteAdditionPendingTotal: pending,
    site_addition_pending_total: pending,
    extraExpenses: inst.lines,
    extra_expenses: inst.lines,
    extraExpensesTotal: inst.total,
    extra_expenses_total: inst.total
  };
};

/** One query for a whole page. Never throws (missing table → empty payloads). */
export const loadSiteAdditionFieldsMap = async (
  quotationIds: Array<string | number>
): Promise<Map<string, SiteAdditionApiFields>> => {
  const out = new Map<string, SiteAdditionApiFields>();
  const ids = Array.from(new Set(quotationIds.map((i) => String(i)).filter(Boolean)));
  if (!ids.length) return out;
  const byQuotation = new Map<string, Map<SiteAdditionStage, StageRow[]>>();
  try {
    const rows = (await sequelize.query(
      `SELECT id, quotation_id, stage, description, amount, approved_at, verification,
              submitted_by_user_id, submitted_by_label, submitted_by_role,
              verified_at, verified_by_label, verify_remarks, proof_url, proof_name
         FROM quotation_site_addition_expenses
        WHERE quotation_id IN (:ids)
        ORDER BY created_at ASC, id ASC`,
      { replacements: { ids }, type: 'SELECT' as any }
    )) as any[];
    for (const r of rows) {
      const qid = String(r.quotation_id);
      if (!byQuotation.has(qid)) byQuotation.set(qid, new Map());
      const m = byQuotation.get(qid)!;
      if (!m.has(r.stage)) m.set(r.stage, []);
      m.get(r.stage)!.push(mapRow(r));
    }
  } catch {
    // table missing / transient — echo empty
  }
  for (const id of ids) {
    const m = byQuotation.get(id);
    const stages: Partial<Record<SiteAdditionStage, SiteAdditionStageApi>> = {};
    if (m) for (const [stage, rows] of m) stages[stage] = stageFromRows(rows);
    out.set(id, buildSiteAdditionApiFields(stages));
  }
  return out;
};

export const loadSiteAdditionFields = async (quotationId: string): Promise<SiteAdditionApiFields> =>
  (await loadSiteAdditionFieldsMap([quotationId])).get(String(quotationId)) ||
  buildSiteAdditionApiFields({});

const sameLines = (a: SiteAdditionLine[], b: SiteAdditionLine[]): boolean =>
  a.length === b.length &&
  a.every(
    (l, i) =>
      l.description === b[i].description &&
      money(l.amount) === money(b[i].amount) &&
      String(l.proofUrl ?? l.proof_url ?? '').trim() === String(b[i].proofUrl ?? b[i].proof_url ?? '').trim()
  );

/**
 * Replace a stage's lines. Always `pending` unless the lines are unchanged and an
 * approve/reject decision already exists (then it is kept). Empty lines clear the stage.
 * Never auto-approves.
 */
export const upsertSiteAdditionStage = async (
  quotationId: string,
  stage: SiteAdditionStage,
  lines: SiteAdditionLine[],
  actor: SiteAdditionActor,
  opts?: {
    sourceStatus?: string | null;
    transaction?: Transaction;
    proofUrl?: string | null;
    proofName?: string | null;
  }
): Promise<{ changed: boolean; verification: SiteAdditionVerification }> => {
  const nextProofUrl = opts?.proofUrl !== undefined ? String(opts.proofUrl || '').trim() || null : undefined;
  const nextProofName = opts?.proofName !== undefined ? String(opts.proofName || '').trim() || null : undefined;
  const run = async (transaction: Transaction) => {
    const existing = (await sequelize.query(
      `SELECT id, stage, description, amount, approved_at, verification,
              submitted_by_user_id, submitted_by_label, submitted_by_role,
              verified_at, verified_by_user_id, verified_by_label, verify_remarks,
              proof_url, proof_name
         FROM quotation_site_addition_expenses
        WHERE quotation_id = :quotationId AND stage = :stage
        ORDER BY created_at ASC, id ASC
        FOR UPDATE`,
      { replacements: { quotationId, stage }, type: 'SELECT' as any, transaction }
    )) as any[];
    const prev = existing.map(mapRow);
    const prevLines: SiteAdditionLine[] = prev.map((r) => ({
      description: r.description,
      amount: r.amount,
      ...(r.proofUrl ? { proofUrl: r.proofUrl } : {}),
      ...(r.proofName ? { proofName: r.proofName } : {})
    }));
    const normalizedNextLines: SiteAdditionLine[] = lines.map((line, idx) => {
      const lineProofUrl =
        String(line.proofUrl ?? line.proof_url ?? '').trim() ||
        (idx === 0 && nextProofUrl ? nextProofUrl : '');
      const lineProofName =
        String(line.proofName ?? line.proof_name ?? '').trim() ||
        (idx === 0 && nextProofName ? nextProofName : '');
      return {
        description: line.description,
        amount: line.amount,
        ...(lineProofUrl ? { proofUrl: lineProofUrl } : {}),
        ...(lineProofName ? { proofName: lineProofName } : {})
      };
    });
    const unchanged = sameLines(prevLines, normalizedNextLines);

    if (unchanged && prev.length) {
      // Same lines and proofs: keep the earlier decision (and submitter) untouched.
      return { changed: false, verification: prev[0].verification };
    }
    await sequelize.query(
      'DELETE FROM quotation_site_addition_expenses WHERE quotation_id = :quotationId AND stage = :stage',
      { replacements: { quotationId, stage }, transaction }
    );
    for (const line of normalizedNextLines) {
      await sequelize.query(
        `INSERT INTO quotation_site_addition_expenses
           (id, quotation_id, stage, description, amount, approved_at, source_status, created_at,
            verification, submitted_by_user_id, submitted_by_label, submitted_by_role, proof_url, proof_name)
         VALUES (:id, :quotationId, :stage, :description, :amount, NOW(), :sourceStatus, clock_timestamp(),
                 'pending', :userId, :label, :role, :proofUrl, :proofName)`,
        {
          replacements: {
            id: uuidv4(),
            quotationId,
            stage,
            description: line.description,
            amount: line.amount,
            sourceStatus: opts?.sourceStatus || null,
            userId: actor.userId,
            label: actor.label || null,
            role: actor.role || null,
            proofUrl: line.proofUrl || null,
            proofName: line.proofName || null
          },
          transaction
        }
      );
    }
    return { changed: true, verification: 'pending' as SiteAdditionVerification };
  };
  if (opts?.transaction) return run(opts.transaction);
  return sequelize.transaction(run);
};

/** Accounts decision. Returns null when the stage has no rows (→ 404). */
export const verifySiteAdditionStage = async (
  quotationId: string,
  stage: SiteAdditionStage,
  decision: 'approved' | 'rejected',
  actor: SiteAdditionActor,
  remarks?: string | null
): Promise<boolean> => {
  const [, meta] = (await sequelize.query(
    `UPDATE quotation_site_addition_expenses
        SET verification = :decision,
            verified_at = NOW(),
            verified_by_user_id = :userId,
            verified_by_label = :label,
            verify_remarks = :remarks
      WHERE quotation_id = :quotationId AND stage = :stage`,
    {
      replacements: {
        decision,
        userId: actor.userId,
        label: actor.label || null,
        remarks: remarks ? String(remarks).slice(0, 2000) : null,
        quotationId,
        stage
      }
    }
  )) as any;
  const count = Number(meta?.rowCount ?? meta ?? 0);
  return count > 0;
};
