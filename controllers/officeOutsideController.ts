import { Request, Response } from 'express';
import { Op, QueryTypes, Sequelize, UniqueConstraintError, WhereOptions } from 'sequelize';
import {
  OfficeOutsideLedger,
  OfficeOutsideRecord,
  Subvendor
} from '../models/index-quotation';
import { logError } from '../utils/loggerHelper';
import { isUuid, parseLedgerAmountPatch, roundInr } from '../utils/subvendorApi';
import { normalizePaymentModeInput } from '../utils/paymentMode';
import {
  OFFICE_OUTSIDE_ERROR_CODES,
  applyOfficeOutsideLedgerAmounts,
  echoOfficeOutsideLoanCash,
  isOfficeOutsidePrefixedId,
  isTenDigitMobile,
  newOfficeOutsideId,
  normalizeOfficeOutsideCreateId,
  normalizeOfficeOutsideMobile,
  normalizeOfficeOutsidePhases,
  officeOutsideLoanCashAmounts,
  officeOutsidePiApiFields,
  officeOutsidePublicId,
  parseOfficeOutsidePiKeys,
  parseOfficeOutsidePublicIdPrefix,
  parseOfficeOutsideRecordPatch,
  paymentStatusFromPhases,
  publicOfficeOutsideLedger,
  publicOfficeOutsideRecord,
  resolveOfficeOutsidePiFields
} from '../utils/officeOutsideApi';
import { deleteFileFromS3IfExists } from '../middleware/upload';
import {
  persistableMediaReference,
  resolveBrowsableMediaUrls,
  uploadBufferToS3Key
} from '../utils/s3Service';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { echoAccountsPaidAmount } from '../utils/quotationPaymentPhases';
import {
  bodyMentionsBankFees,
  parseBankFeesAmount,
  pickBankFeesRaw,
  readBankFeesFromRow,
  resolvePersistedBankFees
} from '../utils/bankFees';

const fail = (res: Response, status: number, code: string, message: string): void => {
  res.status(status).json({ success: false, error: { code, message } });
};

const internalError = (res: Response): void => fail(res, 500, 'SYS_001', 'Internal error');

const actorId = (req: Request): string | null =>
  (req.dealer as any)?.id || (req.user as any)?.id || null;

const recordInclude = [
  { model: Subvendor, as: 'vendor', attributes: ['id', 'name', 'kind', 'mobile', 'contactName'], required: false }
];

const findOfficeOutsideVendor = async (vendorId: string | null | undefined) => {
  if (!vendorId) return { ok: true as const, vendor: null };
  if (!isUuid(vendorId)) {
    return {
      ok: false as const,
      status: 400,
      code: OFFICE_OUTSIDE_ERROR_CODES.VAL_VENDOR,
      message: 'outsideVendorId must be an office_outside subvendor'
    };
  }
  const vendor = await Subvendor.findByPk(vendorId);
  if (!vendor || vendor.kind !== 'office_outside') {
    return {
      ok: false as const,
      status: 400,
      code: OFFICE_OUTSIDE_ERROR_CODES.VAL_VENDOR,
      message: 'outsideVendorId must be an office_outside subvendor'
    };
  }
  return { ok: true as const, vendor };
};

/**
 * §DA — accept OO-* / QT-* and legacy UUID PKs.
 * Exact PK first; OO-XXXXXXXX also matches a legacy UUID that starts with those hex digits;
 * a UUID still resolves after backfill via OO-{first8}.
 */
const loadRecord = async (id: string) => {
  const raw = String(id || '').trim();
  if (!raw) return null;
  const include = { include: recordInclude };
  let row: OfficeOutsideRecord | null = await OfficeOutsideRecord.findByPk(raw, include as any);
  if (row) return row;
  const upper = raw.toUpperCase();
  if (upper !== raw) {
    row = await OfficeOutsideRecord.findByPk(upper, include as any);
    if (row) return row;
  }
  const prefix = parseOfficeOutsidePublicIdPrefix(raw);
  if (prefix) {
    row = await OfficeOutsideRecord.findOne({
      where: Sequelize.where(
        Sequelize.cast(Sequelize.col('OfficeOutsideRecord.id'), 'text'),
        { [Op.iLike]: `${prefix}-%` }
      ),
      include: recordInclude
    });
    if (row) return row;
  }
  if (isUuid(raw)) {
    const oo = officeOutsidePublicId(raw);
    if (oo) {
      row = await OfficeOutsideRecord.findByPk(oo, include as any);
      if (row) return row;
    }
  }
  return null;
};

const notFound = (res: Response): void =>
  fail(res, 404, OFFICE_OUTSIDE_ERROR_CODES.OO_404, 'Office outside record not found');

const sentListWhere = (): WhereOptions => ({ sentToAccountsAt: { [Op.ne]: null } });

const outsideListWhere = (): WhereOptions => ({ sentToOutsideAt: { [Op.ne]: null } });

const pendingListWhere = (): WhereOptions => ({
  sentToAccountsAt: { [Op.is]: null },
  sentToOutsideAt: { [Op.is]: null }
});

/** All Outside retrieve — clear both hops so the row returns to Pending. */
const retrieveToPending = async (row: OfficeOutsideRecord, actor: string | null) => {
  await row.update({
    status: 'draft',
    sentToAccountsAt: null,
    sentToAccountsBy: null,
    sentToOutsideAt: null,
    updatedBy: actor
  } as any);
  await row.reload({ include: recordInclude });
  return row;
};

/** Accounts revert of Send to Outside — keep sent_to_accounts_at. */
const clearSentToOutside = async (row: OfficeOutsideRecord, actor: string | null) => {
  if (!row.sentToOutsideAt) return row;
  await row.update({
    sentToOutsideAt: null,
    status: row.sentToAccountsAt ? 'sent_to_accounts' : 'draft',
    updatedBy: actor
  } as any);
  await row.reload({ include: recordInclude });
  return row;
};

const recordPayload = async (row: OfficeOutsideRecord) => {
  const plain = row.get({ plain: true }) as Record<string, any>;
  const base = publicOfficeOutsideRecord(plain);
  const pi = await resolveOfficeOutsidePiFields(parseOfficeOutsidePiKeys(plain));
  return { ...base, ...pi };
};

const ensureLedger = async (record: OfficeOutsideRecord, updatedBy: string | null) => {
  const [row] = await OfficeOutsideLedger.findOrCreate({
    where: { recordId: record.id },
    defaults: {
      recordId: record.id,
      vendorId: record.vendorId,
      updatedBy
    } as any
  });
  return row;
};

const ledgerPayload = (row: Record<string, unknown>) => publicOfficeOutsideLedger(row);

const findByTenDigitMobile = async (mobile: string) => {
  if (!isTenDigitMobile(mobile)) return null;
  return OfficeOutsideRecord.findOne({
    where: { customerMobile: normalizeOfficeOutsideMobile(mobile) },
    include: recordInclude
  });
};

const isMobileUniqueError = (error: unknown): boolean => {
  if (!(error instanceof UniqueConstraintError)) return false;
  const constraint = String((error as any).parent?.constraint || (error as any).index || '');
  if (constraint.includes('office_outside_mobile_unique')) return true;
  const fields = (error.fields || {}) as Record<string, unknown>;
  return 'customerMobile' in fields || 'customer_mobile' in fields;
};

const duplicateCustomer = async (res: Response, existing: OfficeOutsideRecord): Promise<void> => {
  const record = await recordPayload(existing);
  res.status(409).json({
    success: false,
    error: {
      code: OFFICE_OUTSIDE_ERROR_CODES.OO_DUPLICATE_CUSTOMER,
      message: 'A record already exists for this mobile',
      existingId: existing.id,
      existing_id: existing.id,
      publicId: record.publicId,
      public_id: record.publicId
    },
    data: { existingId: existing.id, existing_id: existing.id, record, item: record }
  });
};

const syncLoanCashToLedger = async (
  row: OfficeOutsideRecord,
  actor: string | null,
  opts?: { force?: boolean; patch?: Record<string, unknown> }
) => {
  const patch = opts?.patch || {};
  const shouldSync =
    opts?.force === true ||
    patch.loanAmount !== undefined ||
    patch.cashAmount !== undefined ||
    patch.subtotal !== undefined ||
    patch.fileType !== undefined;
  if (!shouldSync) return;
  const filled = echoOfficeOutsideLoanCash({
    fileType: row.fileType,
    amount: row.subtotal,
    loanAmount: row.loanAmount,
    cashAmount: row.cashAmount
  });
  if (
    filled.loanAmount !== roundInr(row.loanAmount) ||
    filled.cashAmount !== roundInr(row.cashAmount)
  ) {
    await row.update({
      loanAmount: filled.loanAmount,
      cashAmount: filled.cashAmount,
      updatedBy: actor
    } as any);
  }
  await OfficeOutsideLedger.update(
    {
      loanAmount: filled.loanAmount,
      cashAmount: filled.cashAmount,
      updatedBy: actor
    } as any,
    { where: { recordId: row.id } }
  );
};

const persistRecordPatch = async (
  row: OfficeOutsideRecord,
  patch: Record<string, unknown>,
  actor: string | null
) => {
  await row.update({ ...patch, updatedBy: actor } as any);
  if (patch.vendorId !== undefined) {
    await OfficeOutsideLedger.update(
      { vendorId: patch.vendorId as string | null },
      { where: { recordId: row.id } }
    );
  }
  await ensureLedger(row, actor);
  await row.reload({ include: recordInclude });
  await syncLoanCashToLedger(row, actor, { patch });
  await row.reload({ include: recordInclude });
};

/** GET /admin/office-outside */
export const listOfficeOutside = async (req: Request, res: Response): Promise<void> => {
  try {
    const vendorId = String(
      req.query.outsideVendorId ??
        req.query.outside_vendor_id ??
        req.query.vendorId ??
        req.query.vendor_id ??
        ''
    ).trim();
    const search = String(req.query.search ?? req.query.q ?? '').trim();
    const status = String(req.query.status ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    const mobile = normalizeOfficeOutsideMobile(
      req.query.mobile ?? req.query.customerMobile ?? req.query.customer_mobile
    );

    const and: WhereOptions[] = [];
    if (vendorId) and.push({ vendorId });
    if (status === 'draft' || status === 'pending') and.push(pendingListWhere());
    if (status === 'sent' || status === 'sent_to_accounts' || status === 'accounts') {
      and.push(sentListWhere());
    }
    if (status === 'outside' || status === 'sent_to_outside' || status === 'vendor_outside') {
      and.push(outsideListWhere());
    }
    if (mobile) and.push({ customerMobile: mobile });
    if (search && !mobile) {
      const like = `%${search}%`;
      and.push({
        [Op.or]: [
          { customerName: { [Op.iLike]: like } },
          { customerMobile: { [Op.iLike]: like } },
          { city: { [Op.iLike]: like } },
          { '$vendor.name$': { [Op.iLike]: like } },
          Sequelize.where(
            Sequelize.cast(Sequelize.col('OfficeOutsideRecord.id'), 'text'),
            { [Op.iLike]: like }
          )
        ]
      });
    }

    const [rows, countRows] = await Promise.all([
      OfficeOutsideRecord.findAll({
        where: and.length ? { [Op.and]: and } : {},
        include: recordInclude,
        order: [['updatedAt', 'DESC'], ['createdAt', 'DESC']]
      }),
      OfficeOutsideRecord.sequelize!.query<{
        total_count: string | number;
        pending: string | number;
        sent: string | number;
        outside: string | number;
      }>(
        `
        SELECT
          COUNT(*)::int AS total_count,
          COALESCE(SUM(CASE WHEN sent_to_accounts_at IS NULL AND sent_to_outside_at IS NULL THEN 1 ELSE 0 END), 0)::int AS pending,
          COALESCE(SUM(CASE WHEN sent_to_accounts_at IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS sent,
          COALESCE(SUM(CASE WHEN sent_to_outside_at IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS outside
        FROM office_outside_records
        `,
        { type: QueryTypes.SELECT }
      )
    ]);
    const records = await Promise.all(rows.map((row) => recordPayload(row)));
    const countRow = countRows[0] || { total_count: 0, pending: 0, sent: 0, outside: 0 };
    const all = Number(countRow.total_count) || 0;
    const pending = Number(countRow.pending) || 0;
    const sent = Number(countRow.sent) || 0;
    const outside = Number(countRow.outside) || 0;
    res.status(200).json({
      success: true,
      data: {
        records,
        items: records,
        officeOutside: records,
        counts: { all, pending, sent, outside }
      }
    });
  } catch (error) {
    logError('List office-outside error', error);
    internalError(res);
  }
};

/** GET /admin/office-outside/:id */
export const getOfficeOutside = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }
    const record = await recordPayload(row);
    res.status(200).json({ success: true, data: { record, item: record } });
  } catch (error) {
    logError('Get office-outside error', error, { id: req.params.id });
    internalError(res);
  }
};

/** POST /admin/office-outside — upsert by last-10 mobile; never mint a second OO-* for that customer. */
export const createOfficeOutside = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const patch = parseOfficeOutsideRecordPatch(body);
    const customerName = patch.customerName || '';
    if (!customerName) {
      fail(res, 400, OFFICE_OUTSIDE_ERROR_CODES.VAL_CUSTOMER, 'customerName is required');
      return;
    }
    const vendorCheck = await findOfficeOutsideVendor(patch.vendorId);
    if (!vendorCheck.ok) {
      fail(res, vendorCheck.status, vendorCheck.code, vendorCheck.message);
      return;
    }

    const actor = actorId(req);
    const mobile = patch.customerMobile || '';
    const respond = async (row: OfficeOutsideRecord, created: boolean) => {
      const record = await recordPayload(row);
      res.status(created ? 201 : 200).json({ success: true, data: { record, item: record } });
    };

    const upsertExisting = async (existing: OfficeOutsideRecord) => {
      await persistRecordPatch(existing, patch as Record<string, unknown>, actor);
      await respond(existing, false);
    };

    if (isTenDigitMobile(mobile)) {
      const existing = await findByTenDigitMobile(mobile);
      if (existing) {
        await upsertExisting(existing);
        return;
      }
    }

    const bodyIdRaw = body.id ?? body.recordId ?? body.record_id ?? body.quotationId ?? body.quotation_id;
    const clientSentPrefixedId = isOfficeOutsidePrefixedId(bodyIdRaw);
    let createId = normalizeOfficeOutsideCreateId(bodyIdRaw);
    const existingById = await OfficeOutsideRecord.findByPk(createId);
    if (existingById) {
      if (clientSentPrefixedId) {
        fail(res, 409, OFFICE_OUTSIDE_ERROR_CODES.OO_DUPLICATE_ID, 'Office outside id already exists');
        return;
      }
      createId = newOfficeOutsideId();
    }

    try {
      const row = await OfficeOutsideRecord.create({
        id: createId,
        vendorId: patch.vendorId ?? null,
        customerName,
        customerMobile: mobile,
        address: patch.address || '',
        city: patch.city || '',
        systemKw: patch.systemKw ?? 0,
        subtotal: patch.subtotal ?? 0,
        loanAmount: patch.loanAmount ?? 0,
        cashAmount: patch.cashAmount ?? 0,
        fileType: patch.fileType ?? null,
        notes: patch.notes || '',
        slipItems: patch.slipItems ?? [],
        slipNotes: patch.slipNotes || '',
        createdBy: actor,
        updatedBy: actor
      } as any);
      await ensureLedger(row, actor);
      await syncLoanCashToLedger(row, actor, { force: true });
      const loaded = await loadRecord(row.id);
      await respond(loaded || row, true);
    } catch (error) {
      if (!isMobileUniqueError(error)) throw error;
      const existing = await findByTenDigitMobile(mobile);
      if (existing) {
        await upsertExisting(existing);
        return;
      }
      fail(
        res,
        409,
        OFFICE_OUTSIDE_ERROR_CODES.OO_DUPLICATE_CUSTOMER,
        'A record already exists for this mobile'
      );
    }
  } catch (error) {
    logError('Create office-outside error', error);
    internalError(res);
  }
};

/** PATCH /admin/office-outside/:id */
export const updateOfficeOutside = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }
    const patch = parseOfficeOutsideRecordPatch((req.body || {}) as Record<string, unknown>);
    if (patch.vendorId !== undefined) {
      const vendorCheck = await findOfficeOutsideVendor(patch.vendorId);
      if (!vendorCheck.ok) {
        fail(res, vendorCheck.status, vendorCheck.code, vendorCheck.message);
        return;
      }
    }
    if (patch.customerMobile !== undefined && isTenDigitMobile(patch.customerMobile)) {
      const other = await findByTenDigitMobile(patch.customerMobile);
      if (other && other.id !== row.id) {
        await duplicateCustomer(res, other);
        return;
      }
    }
    // Sent rows stay editable for vendor + fileType — never OO_ALREADY_SENT.
    const actor = actorId(req);
    if (patch.sentToAccountsAt === null) {
      // Full retrieve: both timestamps null → All Outside Pending.
      await retrieveToPending(row, actor);
    } else if (patch.sentToOutsideAt === null) {
      // Accounts revert of Send to Outside — keep sent_to_accounts_at.
      await clearSentToOutside(row, actor);
    }
    try {
      await persistRecordPatch(row, patch as Record<string, unknown>, actor);
    } catch (error) {
      if (!isMobileUniqueError(error)) throw error;
      const other = await findByTenDigitMobile(String(patch.customerMobile || ''));
      if (other && other.id !== row.id) {
        await duplicateCustomer(res, other);
        return;
      }
      fail(
        res,
        409,
        OFFICE_OUTSIDE_ERROR_CODES.OO_DUPLICATE_CUSTOMER,
        'A record already exists for this mobile'
      );
      return;
    }
    const record = await recordPayload(row);
    res.status(200).json({ success: true, data: { record, item: record } });
  } catch (error) {
    logError('Update office-outside error', error, { id: req.params.id });
    internalError(res);
  }
};

/** DELETE /admin/office-outside/:id — ledger row cascades. */
export const deleteOfficeOutside = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }
    await row.destroy();
    res.json({ success: true, data: { id: row.id, deleted: true } });
  } catch (error) {
    logError('Delete office-outside error', error, { id: req.params.id });
    internalError(res);
  }
};

/** POST /admin/office-outside/:id/send-to-accounts — All Outside → Accounts. Do not set sentToOutsideAt. */
export const sendOfficeOutsideToAccounts = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }
    if (!row.vendorId) {
      fail(
        res,
        400,
        OFFICE_OUTSIDE_ERROR_CODES.OO_VENDOR_REQUIRED,
        'outsideVendorId is required before send to accounts'
      );
      return;
    }
    officeOutsideLoanCashAmounts(row);
    // All Outside → Accounts. Do not set sentToOutsideAt (Vendor Outside is a later step).
    if (!row.sentToAccountsAt) {
      await row.update({
        status: 'sent_to_accounts',
        sentToAccountsAt: new Date(),
        sentToAccountsBy: actorId(req),
        updatedBy: actorId(req)
      } as any);
      await row.reload({ include: recordInclude });
    }
    const record = await recordPayload(row);
    res.status(200).json({ success: true, data: { record, item: record } });
  } catch (error) {
    logError('Send office-outside to accounts error', error, { id: req.params.id });
    internalError(res);
  }
};

/** POST /admin/office-outside/:id/send-to-outside — Accounts → Vendor Outside. Keep sentToAccountsAt. */
export const sendOfficeOutsideToOutside = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }
    officeOutsideLoanCashAmounts(row);
    // Accounts → Vendor Outside. Keep sentToAccountsAt so the file stays on Accounts.
    if (!row.sentToOutsideAt) {
      await row.update({
        status: 'sent_to_outside',
        sentToOutsideAt: new Date(),
        updatedBy: actorId(req)
      } as any);
      await row.reload({ include: recordInclude });
    }
    const record = await recordPayload(row);
    res.status(200).json({ success: true, data: { record, item: record } });
  } catch (error) {
    logError('Send office-outside to outside error', error, { id: req.params.id });
    internalError(res);
  }
};

/** POST /admin/office-outside/:id/retrieve-from-accounts — clear both timestamps. Row → Pending. */
export const retrieveOfficeOutsideFromAccounts = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }
    await retrieveToPending(row, actorId(req));
    const record = await recordPayload(row);
    res.status(200).json({ success: true, data: { record, item: record } });
  } catch (error) {
    logError('Retrieve office-outside from accounts error', error, { id: req.params.id });
    internalError(res);
  }
};

/** PATCH /admin/office-outside/:id/slip — 1-page requirement slip (no Chairbord branding). */
export const saveOfficeOutsideSlip = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const patch = parseOfficeOutsideRecordPatch(body);
    const values: Record<string, unknown> = { updatedBy: actorId(req) };
    if (patch.slipItems !== undefined) values.slipItems = patch.slipItems;
    const slipNotes =
      patch.slipNotes !== undefined
        ? patch.slipNotes
        : body.notes !== undefined
          ? String(body.notes ?? '').trim()
          : undefined;
    if (slipNotes !== undefined) values.slipNotes = slipNotes;
    await row.update(values as any);
    await row.reload({ include: recordInclude });
    const record = await recordPayload(row);
    res.json({ success: true, data: { record, item: record } });
  } catch (error) {
    logError('Save office-outside slip error', error, { id: req.params.id });
    internalError(res);
  }
};

/** GET /admin/office-outside/ledger */
export const listOfficeOutsideLedger = async (req: Request, res: Response): Promise<void> => {
  try {
    const vendorId = String(req.query.vendorId ?? req.query.vendor_id ?? '').trim();
    const where: WhereOptions = vendorId ? { vendorId } : {};
    const rows = await OfficeOutsideLedger.findAll({
      where,
      include: [
        {
          model: OfficeOutsideRecord,
          as: 'record',
          attributes: [
            'id',
            'customerName',
            'customerMobile',
            'subtotal',
            'fileType',
            'status',
            'loanAmount',
            'cashAmount'
          ],
          required: false
        }
      ],
      order: [['updatedAt', 'DESC']]
    });
    const items = rows.map((row) => {
      const plain = row.get({ plain: true }) as Record<string, any>;
      const record = plain.record || null;
      return {
        ...publicOfficeOutsideLedger({ ...plain, subtotal: record?.subtotal }),
        customerName: record?.customerName ?? null,
        customer_name: record?.customerName ?? null,
        customerMobile: record?.customerMobile ?? null,
        customer_mobile: record?.customerMobile ?? null,
        subtotal: record ? Number(record.subtotal) || 0 : null,
        fileType: record?.fileType ?? null,
        file_type: record?.fileType ?? null,
        status: record?.status ?? null
      };
    });
    res.json({ success: true, data: { items, ledgers: items } });
  } catch (error) {
    logError('List office-outside ledger error', error);
    internalError(res);
  }
};

/** GET /admin/office-outside/ledger/:id */
export const getOfficeOutsideLedger = async (req: Request, res: Response): Promise<void> => {
  try {
    const record = await loadRecord(req.params.id);
    if (!record) {
      notFound(res);
      return;
    }
    const row = await ensureLedger(record, actorId(req));
    const item = ledgerPayload({
      ...(row.get({ plain: true }) as any),
      subtotal: record.subtotal,
      fileType: record.fileType,
      recordLoanAmount: record.loanAmount,
      recordCashAmount: record.cashAmount
    });
    res.json({ success: true, data: { item, ledger: item } });
  } catch (error) {
    logError('Get office-outside ledger error', error, { id: req.params.id });
    internalError(res);
  }
};

/** PATCH /admin/office-outside/ledger/:id — partial upsert by record id. */
export const updateOfficeOutsideLedger = async (req: Request, res: Response): Promise<void> => {
  try {
    const record = await loadRecord(req.params.id);
    if (!record) {
      notFound(res);
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const amounts = parseLedgerAmountPatch(body);
    const cashRaw = body.cashAmount ?? body.cash_amount;
    const cashInPatch = cashRaw !== undefined && cashRaw !== null;
    if (cashInPatch) {
      (amounts as any).cashAmount = roundInr(cashRaw);
    }
    const loanInPatch = amounts.loanAmount !== undefined;
    const vendorRaw = body.vendorId !== undefined ? body.vendorId : body.vendor_id;
    let vendorId = record.vendorId;
    if (vendorRaw !== undefined) {
      const vendorCheck = await findOfficeOutsideVendor(vendorRaw ? String(vendorRaw) : null);
      if (!vendorCheck.ok) {
        fail(res, vendorCheck.status, vendorCheck.code, vendorCheck.message);
        return;
      }
      vendorId = vendorCheck.vendor?.id ?? null;
    }
    const row = await ensureLedger(record, actorId(req));
    const computed = applyOfficeOutsideLedgerAmounts(row.get({ plain: true }) as any, amounts as any);
    const filled = echoOfficeOutsideLoanCash({
      fileType: record.fileType,
      amount: record.subtotal,
      loanAmount: computed.loanAmount,
      cashAmount: computed.cashAmount,
      recordLoanAmount: record.loanAmount,
      recordCashAmount: record.cashAmount
    });
    if (loanInPatch) computed.loanAmount = filled.loanAmount;
    if (cashInPatch) computed.cashAmount = filled.cashAmount;
    const actor = actorId(req);
    await row.update({
      ...computed,
      vendorId,
      updatedBy: actor
    } as any);
    if (loanInPatch || cashInPatch) {
      await record.update({
        ...(loanInPatch ? { loanAmount: computed.loanAmount } : {}),
        ...(cashInPatch ? { cashAmount: computed.cashAmount } : {}),
        updatedBy: actor
      } as any);
      await record.reload({ include: recordInclude });
    }
    await row.reload();
    const item = ledgerPayload({
      ...(row.get({ plain: true }) as any),
      subtotal: record.subtotal,
      fileType: record.fileType,
      recordLoanAmount: record.loanAmount,
      recordCashAmount: record.cashAmount
    });
    res.json({ success: true, data: { item, ledger: item } });
  } catch (error) {
    logError('Update office-outside ledger error', error, { id: req.params.id });
    internalError(res);
  }
};

/** PATCH /admin/office-outside/:id/payment-details — same installment body as quotations; not written to quotations. */
export const updateOfficeOutsidePaymentDetails = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const phasePayload = body.phases ?? body.installments ?? body.paymentPhases ?? body.installments_json;
    const actor = actorId(req);
    const values: Record<string, unknown> = { updatedBy: actor };

    if (Array.isArray(phasePayload)) {
      // Full replace — including [] to clear. Do not mint a pay-full 1-installment row.
      const phases = normalizeOfficeOutsidePhases(phasePayload, actor);
      values.installmentsJson = phases;
      values.paymentStatus = paymentStatusFromPhases(phases);
      const modeFromPhase = phases.map((p) => p.paymentMode).find(Boolean);
      if (modeFromPhase) values.paymentMode = modeFromPhase;
      const paidSum = echoAccountsPaidAmount(phases);
      const ledger = await ensureLedger(row, actor);
      await ledger.update({
        receivedAmount: paidSum,
        updatedBy: actor
      } as any);
    }

    const paymentMode = normalizePaymentModeInput(body.paymentMode ?? body.payment_mode);
    if (paymentMode) values.paymentMode = paymentMode;

    const statusRaw = body.paymentStatus ?? body.payment_status;
    if (statusRaw !== undefined && ['pending', 'partial', 'completed'].includes(String(statusRaw))) {
      values.paymentStatus = String(statusRaw);
    }

    const fileTypePatch = parseOfficeOutsideRecordPatch(body);
    if (fileTypePatch.fileType) values.fileType = fileTypePatch.fileType;

    const fileTypeForFees = (values.fileType as string | undefined) || row.fileType;
    const requestedBankFees = parseBankFeesAmount(pickBankFeesRaw(body));
    const bodyHasBankFees = bodyMentionsBankFees(body);
    if (bodyHasBankFees || fileTypeForFees === 'cash') {
      values.bankFees = resolvePersistedBankFees({
        paymentType: fileTypeForFees,
        requested: requestedBankFees,
        existing: (row as any).bankFees
      });
    }

    const phasesForRemaining = Array.isArray(values.installmentsJson)
      ? (values.installmentsJson as any[])
      : Array.isArray(row.installmentsJson)
        ? (row.installmentsJson as any[])
        : [];
    const paidSum = echoAccountsPaidAmount(phasesForRemaining, (row as any).paidAmount);
    const feesForRemaining =
      (values.bankFees as number | undefined) ?? readBankFeesFromRow(row as any, fileTypeForFees);
    const remaining = Math.max(0, roundInr(row.subtotal) - feesForRemaining - paidSum);
    if (remaining <= 0.01 && (paidSum > 0.01 || feesForRemaining > 0.01)) {
      values.paymentStatus = 'completed';
    } else if (remaining > 0.01) {
      values.paymentStatus = paidSum <= 0.01 ? 'pending' : 'partial';
    }

    await row.update(values as any);
    await row.reload({ include: recordInclude });
    const record = await recordPayload(row);
    res.json({
      success: true,
      data: {
        record,
        item: record,
        installments: record.installments,
        paymentPhases: record.installments,
        paidAmount: record.paidAmount,
        paid_amount: record.paidAmount,
        bankFees: record.bankFees,
        bank_fees: record.bankFees,
        remaining: record.remaining,
        remainingAmount: record.remaining,
        paymentStatus: record.paymentStatus
      }
    });
  } catch (error) {
    logError('Update office-outside payment details error', error, { id: req.params.id });
    internalError(res);
  }
};


/** §DB — S3 key: office-outside-pi/{OO-id}/{timestamp}-{uuid8}-{stem}{ext} */
const buildOfficeOutsidePiS3Key = (recordId: string, originalName: string): string => {
  const base = path.basename(String(originalName || '').trim() || 'pi');
  const ext = path.extname(base).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
  const stem = (ext ? base.slice(0, -ext.length) : base)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 80)
    .replace(/[-._]+$/g, '') || 'pi';
  return `office-outside-pi/${recordId}/${Date.now()}-${uuidv4().slice(0, 8)}-${stem}${ext}`;
};

const parseJsonStringArray = (raw: unknown): { values: string[]; error?: string } => {
  if (raw === undefined || raw === null || raw === '') return { values: [] };
  if (Array.isArray(raw)) {
    return { values: raw.map((v) => String(v).trim()).filter(Boolean) };
  }
  if (typeof raw !== 'string') return { values: [], error: 'Expected a JSON array string' };
  const trimmed = raw.trim();
  if (!trimmed) return { values: [] };
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return { values: [], error: 'must be a JSON array' };
    return { values: parsed.map((v) => String(v).trim()).filter(Boolean) };
  } catch {
    return { values: [], error: 'not valid JSON' };
  }
};

const parseBooleanFromBody = (raw: unknown, defaultValue = false): boolean => {
  if (raw === undefined || raw === null) return defaultValue;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1;
  const s = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'on'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'off'].includes(s)) return false;
  return defaultValue;
};

const uniquePreserveOrder = (values: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
};

/**
 * POST|PATCH /admin/office-outside/:id/pi-upload
 * Multipart same as quotations PI — persists on the OO record id (not a dealer quotation).
 */
export const uploadOfficeOutsidePi = async (req: Request, res: Response): Promise<void> => {
  try {
    const row = await loadRecord(req.params.id);
    if (!row) {
      notFound(res);
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const replacePiUploads = parseBooleanFromBody(
      body.replacePiUploads ?? body.replace_pi_uploads,
      false
    );

    const { values: existingFromJson, error: jsonParseError } = parseJsonStringArray(
      body.existingPiUploadUrlsJson ?? body.existing_pi_upload_urls_json
    );
    if (jsonParseError) {
      fail(res, 400, 'VAL_002', 'existingPiUploadUrlsJson must be a JSON array of URL/keys');
      return;
    }
    // PATCH remove-sync may send piUploadUrls directly.
    const { values: existingFromArray } = parseJsonStringArray(
      body.piUploadUrls ?? body.pi_upload_urls
    );
    const existingOne = String(body.existingPiUploadUrl ?? body.existing_pi_upload_url ?? '').trim();

    const retainedRaw = existingFromJson.length
      ? existingFromJson
      : existingFromArray.length
        ? existingFromArray
        : existingOne
          ? [existingOne]
          : [];

    const retainedKeys = uniquePreserveOrder(
      retainedRaw
        .filter((v) => !/^\s*(blob|data|file):/i.test(String(v)))
        .map((v) => persistableMediaReference(v))
        .filter((k): k is string => !!k)
    );

    const uploadedFiles = Array.isArray((req as any).files)
      ? (((req as any).files as Express.Multer.File[]).filter((f) => !!f?.buffer && f.buffer.length > 0))
      : [];

    if (!replacePiUploads && uploadedFiles.length === 0 && retainedKeys.length === 0) {
      fail(
        res,
        400,
        'VAL_002',
        'piUpload files are required (or send replacePiUploads=true with existingPiUploadUrlsJson)'
      );
      return;
    }

    const newUploadedKeys: string[] = [];
    for (const file of uploadedFiles.slice(0, 20)) {
      const key = buildOfficeOutsidePiS3Key(String(row.id), String(file.originalname || ''));
      const storedKey = await uploadBufferToS3Key(file.buffer, key, String(file.originalname || ''));
      newUploadedKeys.push(storedKey);
    }

    const prevKeys = parseOfficeOutsidePiKeys(row.get({ plain: true }) as any);
    const nextKeys = replacePiUploads
      ? uniquePreserveOrder([...retainedKeys, ...newUploadedKeys])
      : uniquePreserveOrder([
          ...(retainedKeys.length > 0 ? retainedKeys : prevKeys),
          ...newUploadedKeys
        ]);

    const nextSet = new Set(nextKeys);
    const keysToDelete = prevKeys.filter((k) => !nextSet.has(k));

    await row.update({
      piUploadUrls: nextKeys,
      piUploadUrl: nextKeys[0] || null,
      updatedBy: actorId(req)
    } as any);

    if (keysToDelete.length) {
      await Promise.all(keysToDelete.map((k) => deleteFileFromS3IfExists(k).catch(() => undefined)));
    }

    const piUploadUrls = await resolveBrowsableMediaUrls(nextKeys);
    const piUploadUrl = piUploadUrls[0] ?? null;
    await row.reload({ include: recordInclude });
    const record = await recordPayload(row);
    const piFields = officeOutsidePiApiFields(piUploadUrls);
    // Prefer freshly resolved URLs (recordPayload also resolves; keep response explicit).
    const payload = {
      ...piFields,
      piUploadUrl,
      pi_upload_url: piUploadUrl,
      piUploadUrls,
      pi_upload_urls: piUploadUrls,
      piMarkedUploaded: Boolean((row as any).piMarkedUploaded),
      pi_marked_uploaded: Boolean((row as any).piMarkedUploaded)
    };

    res.json({
      success: true,
      ...payload,
      data: {
        record: { ...record, ...payload },
        item: { ...record, ...payload },
        ...payload
      }
    });
  } catch (error) {
    logError('Office Outside PI upload error', error, { id: req.params.id });
    internalError(res);
  }
};
