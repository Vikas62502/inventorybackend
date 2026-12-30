import { Request, Response } from 'express';
import AWS from 'aws-sdk';
import crypto from 'crypto';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { Op } from 'sequelize';
import { Quotation, QuotationInstallationDoc, QuotationPaymentPhase, Dealer, Customer, QuotationProduct, Visit, VisitAssignment, Visitor, CustomPanel, QuotationDocument } from '../models/index-quotation';
import { enforceWorkflowFieldWriteOrRespond } from '../utils/moduleFieldPermissions';
import { logError, logInfo } from '../utils/loggerHelper';
import {
  buildReleasedToInstallerWhere,
  INSTALLER_RELEASE_STATUSES,
  isInstallationHoldActive,
  resolveInstallerQueueStatuses
} from '../constants/workflowQueues';
import { expireInstallationHolds } from '../utils/installationHoldCron';
import { toDateOnlyStringOrNull, quotationPaymentApiFields } from '../utils/quotationApiJson';
import { collectApiFields, dueDateApiFields } from '../utils/quotationPaymentPhases';
import { listQueryFromReq, stripHeavyListFields } from '../utils/listQueryFlags';
import {
  loadStepOtpVerificationsMap,
  stepOtpVerificationApiFields
} from '../utils/stepOtpVerifications';
import {
  buildSiteAdditionApiFields,
  loadSiteAdditionFields,
  loadSiteAdditionFieldsMap,
  parseSiteAdditionLines,
  upsertSiteAdditionStage
} from '../utils/siteAdditionExpenses';
import { resolveSiteAdditionActor } from './siteAdditionExpenseController';
import { normalizePaymentModeInput } from '../utils/paymentMode';
import { getInstallationTeamIdFromRequest } from '../utils/installationTeamRole';
import {
  buildPublicWorkflowFileUrl,
  mapInstallationDocumentsForApi,
  resolveInstallationMediaViewUrl
} from '../utils/installationDocumentsApi';
import {
  loadHasAtLeastOneSiteCompletionPhoto,
  installerApprovalMissingSitePhotoMessage
} from '../utils/installationApprovalPhotos';
import {
  buildMcoDocApiFields,
  buildMeterDocumentApiFields,
  buildMeterDocumentApiFieldsFromResolved,
  buildMeterInstallationPendingPhotoApiFields,
  getLatestMcoDocMeta,
  getLatestMeterDocMeta,
  MCO_DOC_FIELDS,
  METER_DOC_PRESIGN_TTL_SECONDS,
  resolveMeterStoredRef
} from '../utils/meteringMediaApi';
import {
  METER_INSTALLATION_PENDING_STATUS,
  meteringWorkflowApiFields,
  normalizeMeteringWorkflowStatus,
  resolvePersistedMeteringStatus
} from '../utils/meteringWorkflowApi';
import { paymentExcelJourneyApiFields } from '../utils/paymentExcelJourneyStatus';
import { resolveImageContentTypeForUpload } from '../utils/uploadMimeTypes';
import {
  INSTALLATION_PARTIAL_STATUS,
  installationPartialApiFields,
  isInstallationPartialApprovedStatus,
  meteringDetailsEchoFields,
  parseTruthyFlag
} from '../utils/installationPartialApi';
import { buildFinalConfirmationApiFields, buildFinalConfirmationApiFieldsMany } from '../utils/finalConfirmationDocuments';
import { resolveBrowsableMediaUrl, resolveBrowsableMediaUrlMap } from '../utils/s3Service';
import { assertInstallationUploadAllowed } from '../utils/installationUploadState';

const assertInstallationTeamQuotationScope = (req: Request, quotation: Quotation, res: Response): boolean => {
  const tid = getInstallationTeamIdFromRequest(req);
  if (!tid) return true;
  const qtid = quotation.installationTeamId ?? null;
  if (qtid !== tid) {
    res.status(403).json({
      success: false,
      error: { code: 'AUTH_004', message: 'Insufficient permissions' }
    });
    return false;
  }
  return true;
};

const normalizeWorkflowRole = (role: string | undefined): string =>
  String(role || '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');

/**
 * Admin Installation tab completion uploader (§6.4.C): quotation `dealer` admins and inventory admins.
 * Relaxed file / leg requirements vs installer in `installerUploadDocuments`.
 */
const isInstallerCompletionAdmin = (req: Request): boolean => {
  if (req.dealer?.role === 'admin') return true;
  const r = normalizeWorkflowRole(req.user?.role);
  return r === 'admin' || r === 'superadmin' || r === 'super_admin' || r === 'super_admin_manager';
};

const workflowActorId = (req: Request): string => String(req.user?.id || req.dealer?.id || 'unknown');

const workflowActorRole = (req: Request): string =>
  String(req.user?.role || req.dealer?.role || 'unknown');

const normalizeAwsEnvValue = (value: string | undefined, fallback = ''): string => {
  const normalized = String(value || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '');

  if (!normalized) return fallback;

  const lower = normalized.toLowerCase();
  if (lower === 'undefined' || lower === 'null') {
    return fallback;
  }

  return normalized;
};

const getS3Client = () => {
  const region = normalizeAwsEnvValue(process.env.AWS_REGION, 'ap-south-1');
  const accessKeyId = normalizeAwsEnvValue(process.env.AWS_ACCESS_KEY || process.env.AWS_ACCESS_KEY_ID);
  const secretAccessKey = normalizeAwsEnvValue(process.env.AWS_SECRET_KEY || process.env.AWS_SECRET_ACCESS_KEY);
  if (accessKeyId && secretAccessKey) {
    return new AWS.S3({ region, accessKeyId, secretAccessKey });
  }
  return new AWS.S3({ region });
};

const uploadFileToS3 = async (
  file: Express.Multer.File,
  quotationId: string,
  docType: string,
  slot?: string
) => {
  const bucket = normalizeAwsEnvValue(process.env.AWS_BUCKET_NAME, 'cbpl-bajaj-node');
  if (!bucket) throw new Error('AWS_BUCKET_NAME is not configured');
  const ext = path.extname(file.originalname || '') || '.jpg';
  const safeSlot = String(slot || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 64);
  const key =
    docType === 'site_completion_image' && safeSlot
      ? `quotation-workflow/${quotationId}/site_completion_image-${safeSlot}-${Date.now()}${ext}`
      : `quotation-workflow/${quotationId}/${docType}-${Date.now()}-${Math.round(Math.random() * 1e8)}${ext}`;
  await getS3Client()
    .putObject({
      Bucket: bucket,
      Key: key,
      Body: file.buffer,
      ContentType: resolveImageContentTypeForUpload(file)
    })
    .promise();
  return key;
};

const normalizeWorkflowFileUrl = (value: unknown): string | null => buildPublicWorkflowFileUrl(value);

const mapWorkflowDocumentsForFrontend = async (docs: any[], quotationId?: string) =>
  (await mapInstallationDocumentsForApi(docs, quotationId)).documents;

const mapAssignedVisitors = (assignments: any[]) =>
  (assignments || []).map((a: any) => {
    const visitor = a.visitor;
    if (visitor) {
      return {
        visitorId: visitor.id,
        username: visitor.username,
        firstName: visitor.firstName,
        lastName: visitor.lastName,
        fullName: `${visitor.firstName || ''} ${visitor.lastName || ''}`.trim(),
        mobile: visitor.mobile || null,
        email: visitor.email || null
      };
    }
    return {
      visitorId: a.visitorId || null,
      fullName: a.visitorName || null
    };
  });

const mapInstallerProducts = (products: any, customPanels: any[]) => {
  if (!products) return null;
  return {
    systemType: products.systemType || null,
    phase: products.phase || null,
    panelBrand: products.panelBrand || null,
    panelSize: products.panelSize || null,
    panelQuantity: products.panelQuantity ?? null,
    dcrPanelBrand: products.dcrPanelBrand || null,
    dcrPanelSize: products.dcrPanelSize || null,
    dcrPanelQuantity: products.dcrPanelQuantity ?? null,
    nonDcrPanelBrand: products.nonDcrPanelBrand || null,
    nonDcrPanelSize: products.nonDcrPanelSize || null,
    nonDcrPanelQuantity: products.nonDcrPanelQuantity ?? null,
    customPanels: (customPanels || []).map((p: any) => ({
      brand: p.brand || null,
      size: p.size || null,
      quantity: p.quantity ?? null,
      type: p.type || null,
      price: p.price !== undefined && p.price !== null ? Number(p.price) : null
    })),
    inverterType: products.inverterType || null,
    inverterBrand: products.inverterBrand || null,
    inverterSize: products.inverterSize || null,
    hybridInverter: products.hybridInverter || null,
    batteryCapacity: products.batteryCapacity || null,
    batteryPrice: products.batteryPrice !== undefined && products.batteryPrice !== null ? Number(products.batteryPrice) : null,
    includeLithiumBattery: Boolean(products.includeLithiumBattery),
    structureType: products.structureType || null,
    structureSize: products.structureSize || null,
    meterBrand: products.meterBrand || null,
    acCableBrand: products.acCableBrand || null,
    acCableSize: products.acCableSize || null,
    dcCableBrand: products.dcCableBrand || null,
    dcCableSize: products.dcCableSize || null,
    acdb: products.acdb || null,
    dcdb: products.dcdb || null,
    earthingWireSize: products.earthingWireSize || products.earthing_wire_size || null,
    earthingWireBrand: products.earthingWireBrand || products.earthing_wire_brand || null
  };
};

const getWorkflowQueue = async (
  req: Request,
  res: Response,
  targetStatus: string,
  extraWhere: Record<string, unknown> = {}
) => {
  try {
    await expireInstallationHolds();
    const page = parseInt(req.query.page as string) || 1;
    // Metering queue needs a higher default so Meter Process tabs/counts survive refresh.
    const defaultLimit = extraWhere.meteringQueue === true ? 1000 : 20;
    const limit = Math.min(parseInt(req.query.limit as string) || defaultLimit, 1000);
    const offset = (page - 1) * limit;
    const status = (req.query.status as string) || targetStatus;
    const sortBy = (req.query.sortBy as string) || 'createdAt';
    const sortOrder = ((req.query.sortOrder as string) || 'desc').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    const search = (req.query.search as string | undefined)?.trim();

    const requestedStatuses = status
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const releaseRequired = extraWhere.installationReadyForInstaller === true;
    const meteringQueue = extraWhere.meteringQueue === true;
    const where: any = {};
    const installationStatusFilter =
      requestedStatuses.length > 1
        ? { [Op.in]: requestedStatuses }
        : requestedStatuses[0] || targetStatus;

    if (meteringQueue) {
      // BACKEND_METERING_QUEUE_PARITY: full queue for any authorizeMetering JWT.
      // Do NOT add dealerId / officeLocation / selectedUserIds / moduleFieldPermissions
      // office_only|selected_users list filters here — Admin count must equal Metering-access.
      // Metering queue reads meteringStatus (independent of installation_status).
      // Legacy fallback: also match installationStatus still holding a metering stage.
      const meteringClause =
        requestedStatuses.length > 1
          ? {
              [Op.or]: [
                { meteringStatus: { [Op.in]: requestedStatuses } },
                { installationStatus: { [Op.in]: requestedStatuses } }
              ]
            }
          : {
              [Op.or]: [
                { meteringStatus: requestedStatuses[0] || targetStatus },
                { installationStatus: requestedStatuses[0] || targetStatus }
              ]
            };
      where[Op.and] = [...(where[Op.and] || []), meteringClause];
    } else if (releaseRequired) {
      // Source-of-truth: only rows sent from Payment Management (flag or release timestamp).
      where[Op.and] = [
        ...(where[Op.and] || []),
        buildReleasedToInstallerWhere(),
        { installationStatus: installationStatusFilter }
      ];
    } else {
      where.installationStatus = installationStatusFilter;
    }

    const sanitizedExtraWhere = { ...extraWhere };
    delete (sanitizedExtraWhere as any).installationReadyForInstaller;
    delete (sanitizedExtraWhere as any).meteringQueue;
    Object.assign(where, sanitizedExtraWhere);
    const scopedTeamId = getInstallationTeamIdFromRequest(req);
    if (scopedTeamId) {
      where.installationTeamId = scopedTeamId;
    }
    if (search) {
      const searchOr = [
        { id: { [Op.iLike]: `%${search}%` } },
        { '$customer.firstName$': { [Op.iLike]: `%${search}%` } },
        { '$customer.lastName$': { [Op.iLike]: `%${search}%` } },
        { '$customer.mobile$': { [Op.iLike]: `%${search}%` } }
      ];
      where[Op.and] = [...(where[Op.and] || []), { [Op.or]: searchOr }];
    }

    const allowedSortFields = new Set(['createdAt', 'approvedAt', 'installerApprovedAt', 'updatedAt']);
    const orderByField = allowedSortFields.has(sortBy) ? sortBy : 'createdAt';
    // §86 / §CQ — list default false (FE always sends includeMedia=false).
    const { includeMedia, includeVisits } = listQueryFromReq(req);

    const includes: any[] = [
      { model: Dealer, as: 'dealer', attributes: ['id', 'firstName', 'lastName', 'username', 'email', 'mobile'] },
      {
        model: Customer,
        as: 'customer',
        attributes: ['id', 'firstName', 'lastName', 'mobile', 'email', 'streetAddress', 'city', 'state', 'pincode']
      },
      { model: QuotationProduct, as: 'products', required: false }
    ];
    // §M — Final confirmation only when media opted in.
    if (includeMedia) {
      includes.push({
        model: QuotationDocument,
        as: 'documents',
        required: false,
        attributes: [
          'customerFinalBillFile',
          'panelWarrantyFile',
          'inverterWarrantyFile',
          'workCompletionWarrantyFile'
        ]
      });
      includes.push({
        model: QuotationInstallationDoc,
        as: 'installationDocs',
        required: false,
        separate: true
      });
    }
    if (includeVisits) {
      includes.push({
        model: Visit,
        as: 'visits',
        required: false,
        separate: true,
        attributes: [
          'id',
          'visitDate',
          'visitTime',
          'location',
          'locationLink',
          'status',
          'createdAt',
          'length',
          'width',
          'height',
          'unit',
          'backLegFeet',
          'midLegFeet',
          'frontLegFeet',
          'notes'
        ],
        include: [
          {
            model: VisitAssignment,
            as: 'assignments',
            required: false,
            attributes: ['visitorId', 'visitorName'],
            include: [
              {
                model: Visitor,
                as: 'visitor',
                required: false,
                attributes: ['id', 'username', 'firstName', 'lastName', 'mobile', 'email']
              }
            ]
          }
        ]
      });
    }

    const [queueRows, queueCount] = await Promise.all([
      Quotation.findAll({ where, include: includes, order: [[orderByField, sortOrder]], limit, offset }),
      Quotation.count({
        where,
        include: search ? [{ model: Customer, as: 'customer', attributes: [], required: false }] : []
      })
    ]);
    const quotations = { rows: queueRows, count: queueCount };
    const queueIds = queueRows.map((q: any) => String(q.id));
    const [customPanelRows, siteAdditionByQuotationId] = await Promise.all([
      queueIds.length ? CustomPanel.findAll({ where: { quotationId: { [Op.in]: queueIds } } }) : Promise.resolve([]),
      loadSiteAdditionFieldsMap(queueIds)
    ]);
    const customPanelsByQuotationId = new Map<string, any[]>();
    for (const panel of customPanelRows as any[]) {
      const qid = String(panel.quotationId);
      const list = customPanelsByQuotationId.get(qid);
      if (list) list.push(panel);
      else customPanelsByQuotationId.set(qid, [panel]);
    }

    // Metering Remaining / Loan·Cash due need Accounts installments (same as Admin list).
    const meteringPaymentPhaseMap = new Map<string, any[]>();
    if (meteringQueue && quotations.rows.length > 0) {
      const phaseRows = await QuotationPaymentPhase.findAll({
        where: { quotationId: { [Op.in]: quotations.rows.map((q: any) => String(q.id)) } },
        order: [
          ['quotationId', 'ASC'],
          ['phaseNumber', 'ASC']
        ]
      });
      for (const phase of phaseRows as any[]) {
        const qid = String(phase.quotationId);
        if (!meteringPaymentPhaseMap.has(qid)) meteringPaymentPhaseMap.set(qid, []);
        meteringPaymentPhaseMap.get(qid)!.push({
          phaseNumber: Number(phase.phaseNumber),
          phaseName: phase.phaseName,
          amount: Number(phase.amount || 0),
          paidAmount: Number(phase.paidAmount || 0),
          paid_amount: Number(phase.paidAmount || 0),
          status: phase.status,
          ...dueDateApiFields(phase.dueDate),
          paymentDate: phase.paymentDate ? new Date(phase.paymentDate).toISOString() : null,
          paymentMode: normalizePaymentModeInput(phase.paymentMode) ?? null,
          transactionId: phase.transactionId || null,
          note: phase.note || null,
          ...collectApiFields(phase)
        });
      }
    }

    const finalConfirmationByQuotationId = includeMedia
      ? await buildFinalConfirmationApiFieldsMany(
          quotations.rows.map((q: any) => ({
            quotationId: q.id,
            ...(typeof q.documents?.toJSON === 'function' ? q.documents.toJSON() : q.documents || {})
          }))
        )
      : new Map<string, Record<string, unknown>>();
    // §CQ — skip OTP timeline on lean lists; detail GET still loads full timeline.
    const stepOtpByQuotationId = includeMedia
      ? await loadStepOtpVerificationsMap(quotations.rows.map((q: any) => String(q.id)))
      : new Map();
    const meterRefByQuotationId = new Map<string, { ref: string | null; name: string | null }>();
    for (const q of quotations.rows as any[]) {
      const rawInstallationDocs = includeMedia
        ? (q.installationDocs || []).map((doc: any) =>
            typeof doc.toJSON === 'function' ? doc.toJSON() : doc
          )
        : [];
      const latestMeterDoc = includeMedia
        ? getLatestMeterDocMeta(rawInstallationDocs)
        : { name: null as string | null, storedRef: null as string | null };
      const meterStoredRef =
        resolveMeterStoredRef(q.meterDocumentImageUrl, includeMedia ? rawInstallationDocs : []) ||
        (typeof q.meterDocumentImageUrl === 'string' ? q.meterDocumentImageUrl : null);
      meterRefByQuotationId.set(String(q.id), {
        ref: typeof meterStoredRef === 'string' && meterStoredRef.trim() ? meterStoredRef.trim() : null,
        name: latestMeterDoc.name
      });
    }
    const meterUrlMap = await resolveBrowsableMediaUrlMap(
      [...meterRefByQuotationId.values()].map((entry) => entry.ref),
      METER_DOC_PRESIGN_TTL_SECONDS
    );

    res.json({
      success: true,
      data: {
        quotations: await Promise.all(quotations.rows.map(async (q: any) => {
          const rawVisits = includeVisits && Array.isArray(q.visits) ? q.visits : [];
          const sortedVisits = [...rawVisits].sort((a: any, b: any) => {
            const da = new Date(`${a.visitDate || ''} ${a.visitTime || '00:00'}`).getTime();
            const db = new Date(`${b.visitDate || ''} ${b.visitTime || '00:00'}`).getTime();
            return da - db;
          });
          const visits = sortedVisits.map((v: any) => {
            const assignedVisitors = mapAssignedVisitors(v.assignments || []);
            const backLegFeet = v.backLegFeet != null ? Number(v.backLegFeet) : null;
            const midLegFeet = v.midLegFeet != null ? Number(v.midLegFeet) : null;
            const frontLegFeet = v.frontLegFeet != null ? Number(v.frontLegFeet) : null;
            return {
              id: v.id,
              visitDate: v.visitDate || null,
              visitTime: v.visitTime || null,
              status: v.status || null,
              location: v.location || null,
              visitLocation: v.location || null,
              locationLink: v.locationLink || null,
              length: v.length != null ? Number(v.length) : null,
              width: v.width != null ? Number(v.width) : null,
              height: v.height != null ? Number(v.height) : null,
              unit: v.unit || null,
              backLegFeet,
              midLegFeet,
              frontLegFeet,
              back_leg_feet: backLegFeet,
              mid_leg_feet: midLegFeet,
              front_leg_feet: frontLegFeet,
              siteDimensions: {
                siteLength: v.length != null ? Number(v.length) : null,
                siteWidth: v.width != null ? Number(v.width) : null,
                siteHeight: v.height != null ? Number(v.height) : null,
                backLegFeet,
                midLegFeet,
                frontLegFeet
              },
              visitors: assignedVisitors,
              assignedVisitors
            };
          });
          const primaryVisit = visits[0] || null;
          const rawInstallationDocs = includeMedia
            ? (q.installationDocs || []).map((doc: any) =>
                typeof doc.toJSON === 'function' ? doc.toJSON() : doc
              )
            : [];
          const installationPayload = includeMedia
            ? await mapInstallationDocumentsForApi(rawInstallationDocs, q.id)
            : {
                documents: {},
                installationDocuments: {},
                installationPhotoUrls: [] as string[],
                siteCompletionImages: [] as any[],
                installationFieldUrls: {}
              };
          const mcoDocFields = includeMedia
            ? await buildMcoDocApiFields(rawInstallationDocs)
            : {};
          const meterMeta = meterRefByQuotationId.get(String(q.id)) || {
            ref: null as string | null,
            name: null as string | null
          };
          // §AF — always echo meter document public URLs (re-presign from stored key), even when includeMedia=false.
          const meterDocumentFields = buildMeterDocumentApiFieldsFromResolved(
            meterMeta.ref,
            meterMeta.ref ? meterUrlMap.get(meterMeta.ref) ?? null : null,
            meterMeta.name
          );
          const finalConfirmationFields = includeMedia
            ? finalConfirmationByQuotationId.get(String(q.id)) ||
              (await buildFinalConfirmationApiFields(q.documents))
            : {};
          const listRow = {
            id: q.id,
            status: q.status,
            installationReadyForInstaller: Boolean(q.installationReadyForInstaller),
            installation_ready_for_installer: Boolean(q.installationReadyForInstaller),
            installationReleasedAt: q.installationReleasedAt || null,
            installation_released_at: q.installationReleasedAt || null,
            installationHoldAt: q.installationHoldAt || null,
            installation_hold_at: q.installationHoldAt || null,
            installationScheduledAt: toDateOnlyStringOrNull(q.installationScheduledAt ?? (q as any).installation_scheduled_at),
            installation_scheduled_at: toDateOnlyStringOrNull(q.installationScheduledAt ?? (q as any).installation_scheduled_at),
            installationTeamId: q.installationTeamId ?? null,
            installation_team_id: q.installationTeamId ?? null,
            ...stepOtpVerificationApiFields(stepOtpByQuotationId.get(String(q.id))),
            ...(siteAdditionByQuotationId.get(String(q.id)) || buildSiteAdditionApiFields({})),
            meteringId: q.meteringId || null,
            meteringActionAt: q.meteringActionAt || null,
            ...meteringDetailsEchoFields({
              meteringRemarks: q.meteringRemarks,
              meteringAuthorizedRepresentative: (q as any).meteringAuthorizedRepresentative,
              discomName: q.discomName,
              discomLocation: (q as any).discomLocation,
              loanStatus: (q as any).loanStatus,
              cashStatus: (q as any).cashStatus
            }),
            ...installationPartialApiFields({
              installationStatus: q.installationStatus,
              installationPartialApproved: (q as any).installationPartialApproved,
              installationPartialApprovedAt: (q as any).installationPartialApprovedAt
            }),
            ...meteringWorkflowApiFields({
              installationStatus: q.installationStatus,
              meteringStatus: (q as any).meteringStatus,
              meteringApprovedAt: q.meteringApprovedAt,
              mcoAt: q.mcoAt,
              completionAt: q.completionAt,
              meterInstallationPendingAt: (q as any).meterInstallationPendingAt,
              meteringWccAfterDiscom: (q as any).meteringWccAfterDiscom,
              meteringWccAfterDiscomAt: (q as any).meteringWccAfterDiscomAt
            }),
            ...paymentExcelJourneyApiFields({
              ...(typeof q.toJSON === 'function' ? q.toJSON() : (q as any)),
              installationStatus: q.installationStatus,
              meteringWccAfterDiscom: (q as any).meteringWccAfterDiscom,
              installationPartialApproved: (q as any).installationPartialApproved,
              installerApprovedAt: q.installerApprovedAt
            }),
            ...quotationPaymentApiFields(
              typeof q.toJSON === 'function' ? q.toJSON() : (q as any)
            ),
            ...(() => {
              if (!meteringQueue) return {};
              const phases = meteringPaymentPhaseMap.get(String(q.id)) || [];
              const paid = phases.reduce(
                (sum: number, p: any) => sum + Number(p.paidAmount || 0),
                0
              );
              const subtotal = Number(q.subtotal || q.totalAmount || q.finalAmount || 0);
              const discount = Number((q as any).discountAmount || 0);
              const bankFees = Number((q as any).bankFees || (q as any).bank_fees || 0);
              const settled = Boolean(
                (q as any).finalSettlementApplied || (q as any).final_settlement_applied
              );
              const remainingAmount = settled
                ? 0
                : Math.max(0, Math.round(subtotal - discount - bankFees - paid));
              return {
                paymentPhases: phases,
                payment_phases: phases,
                installments: phases,
                paidAmount: paid,
                paid_amount: paid,
                remainingAmount,
                remaining_amount: remainingAmount,
                remaining: remainingAmount
              };
            })(),
            ...(includeMedia
              ? await buildMeterInstallationPendingPhotoApiFields({
                  meterInstallationPhotoUrl: (q as any).meterInstallationPhotoUrl,
                  meterInstallationPhotoName: (q as any).meterInstallationPhotoName,
                  plantLivePhotoUrl: (q as any).plantLivePhotoUrl,
                  plantLivePhotoName: (q as any).plantLivePhotoName
                })
              : {}),
            discomName: q.discomName || null,
            meterType: q.meterType || null,
            meterNo: q.meterNo || null,
            solarMeterNo: q.solarMeterNo || null,
            netMeterNo: q.netMeterNo || null,
            ...meterDocumentFields,
            ...mcoDocFields,
            ...finalConfirmationFields,
            dealer: q.dealer
              ? {
                id: q.dealer.id,
                firstName: q.dealer.firstName || null,
                lastName: q.dealer.lastName || null,
                name: `${q.dealer.firstName || ''} ${q.dealer.lastName || ''}`.trim() || null,
                username: (q.dealer as any).username || null,
                mobile: q.dealer.mobile || null,
                email: q.dealer.email || null
              }
              : null,
            dealerName: q.dealer
              ? `${q.dealer.firstName || ''} ${q.dealer.lastName || ''}`.trim() || null
              : null,
            dealer_name: q.dealer
              ? `${q.dealer.firstName || ''} ${q.dealer.lastName || ''}`.trim() || null
              : null,
            dealerMobile: q.dealer?.mobile || null,
            dealer_mobile: q.dealer?.mobile || null,
            customer: q.customer
              ? {
                id: q.customer.id,
                firstName: q.customer.firstName || null,
                lastName: q.customer.lastName || null,
                mobile: q.customer.mobile || null,
                email: q.customer.email || null,
                address: {
                  street: q.customer.streetAddress || null,
                  city: q.customer.city || null,
                  state: q.customer.state || null,
                  pincode: q.customer.pincode || null
                },
                location: [q.customer.city, q.customer.state].filter(Boolean).join(', ') || null
              }
              : null,
            ...(includeVisits
              ? {
                  visits,
                  visitors: primaryVisit?.visitors || [],
                  otherVisitors: primaryVisit?.assignedVisitors || [],
                  assignedVisitors: primaryVisit?.assignedVisitors || []
                }
              : {}),
            location: primaryVisit?.location || null,
            visitLocation: primaryVisit?.visitLocation || null,
            locationLink: primaryVisit?.locationLink || null,
            products: mapInstallerProducts(q.products, customPanelsByQuotationId.get(String(q.id)) || []),
            pricing: {
              subtotal: Number(q.subtotal || 0),
              totalAmount: Number(q.totalAmount || 0),
              finalAmount: Number(q.finalAmount || 0)
            },
            approvedAt: q.approvedAt || null,
            installerApprovedAt: q.installerApprovedAt || null,
            ...(includeMedia
              ? {
                  documents: {
                    ...finalConfirmationFields,
                    ...installationPayload.documents
                  },
                  installationDocuments: installationPayload.installationDocuments,
                  installationPhotoUrls: installationPayload.installationPhotoUrls,
                  installation_photo_urls: installationPayload.installationPhotoUrls,
                  siteCompletionImages: installationPayload.siteCompletionImages,
                  site_completion_images: installationPayload.siteCompletionImages,
                  ...installationPayload.installationFieldUrls
                }
              : {}),
            createdAt: q.createdAt,
            validUntil: q.validUntil,
            // Nested alias for clients that read `row.quotation.*` (must echo team id for field-team portals).
            quotation: {
              id: q.id,
              status: q.status,
              ...meteringWorkflowApiFields({
                installationStatus: q.installationStatus,
                meteringStatus: (q as any).meteringStatus,
                meteringApprovedAt: q.meteringApprovedAt,
                mcoAt: q.mcoAt,
                completionAt: q.completionAt,
                meterInstallationPendingAt: (q as any).meterInstallationPendingAt,
                meteringWccAfterDiscom: (q as any).meteringWccAfterDiscom,
                meteringWccAfterDiscomAt: (q as any).meteringWccAfterDiscomAt
              }),
              installationTeamId: q.installationTeamId ?? null,
              installation_team_id: q.installationTeamId ?? null,
              installationReadyForInstaller: Boolean(q.installationReadyForInstaller),
              installation_ready_for_installer: Boolean(q.installationReadyForInstaller),
              installationReleasedAt: q.installationReleasedAt || null,
              installation_released_at: q.installationReleasedAt || null,
              installationHoldAt: q.installationHoldAt || null,
              installation_hold_at: q.installationHoldAt || null,
              installationScheduledAt: toDateOnlyStringOrNull(q.installationScheduledAt ?? (q as any).installation_scheduled_at),
              installation_scheduled_at: toDateOnlyStringOrNull(q.installationScheduledAt ?? (q as any).installation_scheduled_at)
            }
          };
          return stripHeavyListFields(listRow as Record<string, unknown>, {
            includeMedia,
            includeVisits
          });
        })),
        pagination: {
          page,
          limit,
          total: quotations.count,
          totalPages: Math.ceil(quotations.count / limit),
          hasNext: page < Math.ceil(quotations.count / limit),
          hasPrev: page > 1
        }
      }
    });
  } catch (error) {
    logError('Get workflow queue error', error, { targetStatus });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const getInstallerQueue = async (req: Request, res: Response): Promise<void> => {
  req.query.status = resolveInstallerQueueStatuses(req.query.status as string | undefined) as any;
  await getWorkflowQueue(req, res, INSTALLER_RELEASE_STATUSES.join(','), {
    installationReadyForInstaller: true
  });
};

/**
 * Approved-installation queue rows for one dealer. Accounts merges these onto its list,
 * so the dealer leaser needs the same rows to show matching figures.
 */
export const loadDealerInstallerApprovedQueue = async (dealerId: string): Promise<unknown[]> => {
  const fakeReq = {
    query: { status: resolveInstallerQueueStatuses('approved'), page: '1', limit: '1000' }
  } as unknown as Request;
  let body: any = null;
  const fakeRes = {
    status() {
      return fakeRes;
    },
    json(payload: unknown) {
      body = payload;
      return fakeRes;
    }
  } as unknown as Response;
  await getWorkflowQueue(fakeReq, fakeRes, INSTALLER_RELEASE_STATUSES.join(','), {
    installationReadyForInstaller: true,
    dealerId
  });
  if (!body?.success) throw new Error('Failed to load installer queue for dealer leaser');
  return Array.isArray(body.data?.quotations) ? body.data.quotations : [];
};

export const getBaldevQueue = async (req: Request, res: Response): Promise<void> => {
  // Include handoff-ready records while keeping explicit status filter support.
  // `?status=pending_baldev` will still return only pending_baldev items.
  await getWorkflowQueue(req, res, 'pending_baldev,installer_approved');
};

/**
 * GET /api/metering/quotations — full Meter Process queue (Admin parity).
 * Do NOT apply moduleFieldPermissions office_only / selected_users list filters here.
 * Metering-access JWTs must see the same Meter Pending set as Admin.
 * See BACKEND_METERING_QUEUE_PARITY.ts
 */
export const getMeteringQueue = async (req: Request, res: Response): Promise<void> => {
  const status = String(req.query.status || '').toLowerCase();
  const aliasMap: Record<string, string> = {
    // Processing must only include stages metering can actively work on.
    processing: 'pending_metering,metering_in_progress',
    pending: 'pending_metering,metering_in_progress',
    approved: 'metering_approved',
    meter_installation_pending: METER_INSTALLATION_PENDING_STATUS,
    meter_install_pending: METER_INSTALLATION_PENDING_STATUS,
    mco: 'mco'
  };
  if (aliasMap[status]) {
    req.query.status = aliasMap[status] as any;
  }
  await getWorkflowQueue(req, res, 'pending_metering,metering_in_progress,metering_approved,meter_installation_pending,mco', {
    meteringQueue: true
  });
};

const collectMeteringApproveErrors = async (
  quotation: Quotation,
  quotationId: string
): Promise<Array<{ field: string; message: string }>> => {
  const discomName = parseTrimmedString((quotation as any).discomName);
  const meterType = parseTrimmedString((quotation as any).meterType);
  const meterNo = parseTrimmedString((quotation as any).meterNo);
  const solarMeterNo = parseTrimmedString((quotation as any).solarMeterNo);
  const netMeterNo = parseTrimmedString((quotation as any).netMeterNo);

  const meterDocCount = await QuotationInstallationDoc.count({
    where: { quotationId, docType: 'meter_doc' }
  });
  const hasMeterDocument =
    Boolean(parseTrimmedString((quotation as any).meterDocumentImageUrl)) || meterDocCount > 0;

  const detailsErrors: Array<{ field: string; message: string }> = [];
  if (!discomName) detailsErrors.push({ field: 'discomName', message: 'discomName is required' });
  if (!meterType || !['solar', 'net', 'both'].includes(meterType)) {
    detailsErrors.push({ field: 'meterType', message: 'meterType must be solar, net, or both' });
  }
  if (meterType === 'both') {
    if (!solarMeterNo) detailsErrors.push({ field: 'solarMeterNo', message: 'solarMeterNo is required for meterType=both' });
    if (!netMeterNo) detailsErrors.push({ field: 'netMeterNo', message: 'netMeterNo is required for meterType=both' });
  } else if (!meterNo) {
    detailsErrors.push({ field: 'meterNo', message: 'meterNo is required for meterType solar/net' });
  }
  if (!hasMeterDocument) {
    detailsErrors.push({ field: 'meterDocumentImage', message: 'Meter document is required before approve action' });
  }
  return detailsErrors;
};

export const meteringStatusUpdate = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const body = req.body as Record<string, unknown>;
    const action = body.action as string | undefined;
    const remarks = body.remarks as string | undefined;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'metering', quotation))) {
      return;
    }

    if (isInstallationHoldActive(quotation as any)) {
      res.status(409).json({
        success: false,
        error: {
          code: 'WF_HOLD_001',
          message: 'This file is on hold. Send it to Installation again to continue from the same step.'
        }
      });
      return;
    }

    const current =
      resolvePersistedMeteringStatus({
        meteringStatus: (quotation as any).meteringStatus,
        installationStatus: quotation.installationStatus
      }) ||
      quotation.installationStatus ||
      '';
    const valid: Record<string, string[]> = {
      // Metering actions validate against meteringStatus (legacy install fallback via resolve).
      start: ['pending_metering', 'pending_installer', 'installer_in_progress', 'installer_approved'],
      approve: [
        'metering_in_progress',
        'pending_metering',
        'pending_installer',
        'installer_in_progress',
        'installer_approved'
      ],
      // Primary path: Meter Installation Pending → MCO; legacy: metering_approved → mco
      send_to_mco: [METER_INSTALLATION_PENDING_STATUS, 'metering_approved'],
      mark_completed: ['mco', 'metering_approved', METER_INSTALLATION_PENDING_STATUS],
      move_back: [
        'metering_in_progress',
        'metering_approved',
        METER_INSTALLATION_PENDING_STATUS,
        'mco'
      ]
    };

    const patch: Record<string, unknown> = {
      meteringId: req.user?.id || req.dealer?.id || quotation.meteringId || null,
      meteringActionAt: new Date()
    };
    // Heal leaked metering stage off installation_status when advancing metering
    if (
      ['pending_metering', 'metering_in_progress', 'metering_approved', METER_INSTALLATION_PENDING_STATUS, 'mco'].includes(
        String(quotation.installationStatus || '')
      )
    ) {
      patch.installationStatus = quotation.installerApprovedAt
        ? 'installer_approved'
        : 'installer_approved';
    }
    if (remarks !== undefined) {
      patch.meteringRemarks = (remarks as string | undefined) || null;
    }

    const wf003Message = (act: string, stage: string): string => {
      if (act === 'send_to_mco' && !valid.send_to_mco.includes(stage)) {
        return 'To MCO requires meter_installation_pending (or legacy metering_approved).';
      }
      if (act === 'approve' && !valid.approve.includes(stage)) {
        return 'Metering approve is not allowed for the current metering stage.';
      }
      return 'Metering action not allowed for current stage';
    };

    if (action) {
      if (!valid[action] || !valid[action].includes(current)) {
        res.status(409).json({
          success: false,
          error: { code: 'WF_003', message: wf003Message(action, current) }
        });
        return;
      }

      if (action === 'start') patch.meteringStatus = 'metering_in_progress';
      if (action === 'approve') {
        const detailsErrors = await collectMeteringApproveErrors(quotation, quotationId);
        if (detailsErrors.length > 0) {
          res.status(400).json({
            success: false,
            error: {
              code: 'WF_002',
              message: 'Metering details are incomplete for approve action.',
              details: detailsErrors
            }
          });
          return;
        }
        patch.meteringStatus = 'metering_approved';
        patch.meteringApprovedAt = new Date();
        // Land in Meter in Discom (not WCC Pending)
        patch.meteringWccAfterDiscom = false;
        patch.meteringWccAfterDiscomAt = null;
      }
      if (action === 'send_to_mco') {
        patch.meteringStatus = 'mco';
        patch.mcoAt = new Date();
        patch.meteringWccAfterDiscom = false;
        patch.meteringWccAfterDiscomAt = null;
      }
      if (action === 'mark_completed') {
        const docs = await QuotationInstallationDoc.findAll({
          where: { quotationId, docType: 'other' },
          order: [['uploadedAt', 'DESC'], ['createdAt', 'DESC']]
        });
        const latestMcoDocs = getLatestMcoDocMeta(docs.map((d) => (typeof (d as any).toJSON === 'function' ? (d as any).toJSON() : d)));
        const missingMcoDocs: Array<{ field: string; message: string }> = [];
        if (!latestMcoDocs.workCompleteReportImageUrl) {
          missingMcoDocs.push({ field: 'workCompleteReportImage', message: 'workCompleteReportImage is required' });
        }
        if (!latestMcoDocs.meterInstalledPhotoUrl) {
          missingMcoDocs.push({ field: 'meterInstalledPhoto', message: 'meterInstalledPhoto is required' });
        }
        if (!latestMcoDocs.completeDcrReportImageUrl) {
          missingMcoDocs.push({ field: 'completeDcrReportImage', message: 'completeDcrReportImage is required' });
        }
        if (missingMcoDocs.length > 0) {
          res.status(400).json({
            success: false,
            error: {
              code: 'WF_002',
              message: 'Required MCO documents are missing before completion.',
              details: missingMcoDocs
            }
          });
          return;
        }
        // Final confirmation handoff — installation column only; clear metering terminal
        patch.installationStatus = 'pending_baldev';
        patch.meteringStatus = 'mco';
      }
      if (action === 'move_back') {
        if (current === METER_INSTALLATION_PENDING_STATUS) {
          patch.meteringStatus = 'metering_approved';
        } else {
          patch.meteringStatus = current === 'mco' ? 'metering_approved' : 'pending_metering';
        }
      }
    } else {
      // Direct body fallback: metering_approved | meter_installation_pending | mco
      const rawTarget =
        parseTrimmedString(body.meteringStatus) ||
        parseTrimmedString(body.metering_status) ||
        parseTrimmedString(body.installationStatus) ||
        parseTrimmedString(body.installation_status) ||
        parseTrimmedString(body.status);
      const target = normalizeMeteringWorkflowStatus(rawTarget) || '';

      if (!['metering_approved', METER_INSTALLATION_PENDING_STATUS, 'mco'].includes(target)) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message:
              'Direct status must be metering_approved, meter_installation_pending, or mco when action is omitted',
            details: [
              {
                field: 'meteringStatus',
                message:
                  'Use action enum, or meteringStatus = metering_approved | meter_installation_pending | mco'
              }
            ]
          }
        });
        return;
      }

      if (target === 'metering_approved') {
        // Undo from Meter Installation Pending → Meter in Discom, or approve path
        if (current === METER_INSTALLATION_PENDING_STATUS) {
          patch.meteringStatus = 'metering_approved';
        } else {
          if (!valid.approve.includes(current)) {
            res.status(409).json({
              success: false,
              error: { code: 'WF_003', message: wf003Message('approve', current) }
            });
            return;
          }
          const detailsErrors = await collectMeteringApproveErrors(quotation, quotationId);
          if (detailsErrors.length > 0) {
            res.status(400).json({
              success: false,
              error: {
                code: 'WF_002',
                message: 'Metering details are incomplete for approve action.',
                details: detailsErrors
              }
            });
            return;
          }
          patch.meteringStatus = 'metering_approved';
          patch.meteringApprovedAt = new Date();
          patch.meteringWccAfterDiscom = false;
          patch.meteringWccAfterDiscomAt = null;
        }
      } else if (target === METER_INSTALLATION_PENDING_STATUS) {
        if (current !== 'metering_approved' && current !== METER_INSTALLATION_PENDING_STATUS) {
          res.status(409).json({
            success: false,
            error: {
              code: 'WF_003',
              message: 'meter_installation_pending requires metering_approved'
            }
          });
          return;
        }
        patch.meteringStatus = METER_INSTALLATION_PENDING_STATUS;
        patch.meterInstallationPendingAt =
          (quotation as any).meterInstallationPendingAt || new Date();
        patch.meteringWccAfterDiscom = false;
        patch.meteringWccAfterDiscomAt = null;
      } else if (target === 'mco') {
        if (!valid.send_to_mco.includes(current) && current !== 'mco') {
          res.status(409).json({
            success: false,
            error: { code: 'WF_003', message: wf003Message('send_to_mco', current) }
          });
          return;
        }
        patch.meteringStatus = 'mco';
        patch.mcoAt = quotation.mcoAt || new Date();
        patch.meteringWccAfterDiscom = false;
        patch.meteringWccAfterDiscomAt = null;
      }
    }

    await quotation.update(patch as any);
    await quotation.reload();

    // §94 / §CY — metering expenses are stored as PENDING (Accounts approves).
    if (['approve', 'send_to_mco', 'mark_completed'].includes(String(action))) {
      const rawMeteringExpenses =
        body.meteringExtraExpensesJson ?? body.metering_extra_expenses_json;
      if (rawMeteringExpenses !== undefined && rawMeteringExpenses !== null) {
        await upsertSiteAdditionStage(
          String(quotation.id),
          'metering',
          parseSiteAdditionLines(rawMeteringExpenses),
          await resolveSiteAdditionActor(req),
          { sourceStatus: `metering_${String(action)}` }
        );
      }
    }

    res.json({
      success: true,
      data: {
        id: quotation.id,
        ...meteringWorkflowApiFields({
          installationStatus: quotation.installationStatus,
          meteringStatus: (quotation as any).meteringStatus,
          meteringApprovedAt: quotation.meteringApprovedAt,
          mcoAt: quotation.mcoAt,
          completionAt: quotation.completionAt,
          meterInstallationPendingAt: (quotation as any).meterInstallationPendingAt,
          meteringWccAfterDiscom: (quotation as any).meteringWccAfterDiscom,
          meteringWccAfterDiscomAt: (quotation as any).meteringWccAfterDiscomAt
        }),
        meteringId: quotation.meteringId || null,
        meteringActionAt: quotation.meteringActionAt || null,
        ...meteringDetailsEchoFields({
          meteringRemarks: quotation.meteringRemarks,
          meteringAuthorizedRepresentative: (quotation as any).meteringAuthorizedRepresentative,
          discomName: quotation.discomName,
          discomLocation: (quotation as any).discomLocation,
          loanStatus: (quotation as any).loanStatus,
          cashStatus: (quotation as any).cashStatus
        }),
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Metering status update error', error, { quotationId: req.params.quotationId });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};

export const installerDecision = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const { action, remarks } = req.body;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    if (!assertInstallationTeamQuotationScope(req, quotation, res)) {
      return;
    }

    if (!['pending_installer', 'installer_in_progress'].includes(quotation.installationStatus || '')) {
      res.status(409).json({ success: false, error: { code: 'WF_001', message: 'Invalid workflow transition' } });
      return;
    }

    if (action === 'start') {
      if (quotation.installationStatus !== 'pending_installer') {
        res.status(409).json({ success: false, error: { code: 'WF_001', message: 'Invalid workflow transition' } });
        return;
      }
      await quotation.update({
        installationStatus: 'installer_in_progress',
        installerId: req.user?.id || null,
        installerActionAt: new Date(),
        installerInProgressAt: new Date(),
        installerRemarks: remarks || quotation.installerRemarks || null
      });
    } else if (action === 'approve') {
      if (!['pending_installer', 'installer_in_progress'].includes(quotation.installationStatus || '')) {
        res.status(409).json({ success: false, error: { code: 'WF_001', message: 'Invalid workflow transition' } });
        return;
      }
      const siteImages = await QuotationInstallationDoc.count({
        where: { quotationId, docType: 'site_completion_image' }
      });
      if (siteImages < 1) {
        res.status(400).json({ success: false, error: { code: 'WF_002', message: 'Required documents missing for transition' } });
        return;
      }
      await quotation.update({
        installationStatus: 'pending_baldev',
        installerId: req.user?.id || null,
        installerActionAt: new Date(),
        installerApprovedAt: new Date(),
        installerRemarks: remarks || null
      });
    } else {
      if (!['pending_installer', 'installer_in_progress'].includes(quotation.installationStatus || '')) {
        res.status(409).json({ success: false, error: { code: 'WF_001', message: 'Invalid workflow transition' } });
        return;
      }
      await quotation.update({
        installationStatus: 'installer_rejected',
        installerId: req.user?.id || null,
        installerActionAt: new Date(),
        installerRemarks: remarks || null
      });
    }

    res.json({
      success: true,
      data: {
        id: quotation.id,
        installationStatus: quotation.installationStatus,
        installerId: quotation.installerId,
        installerActionAt: quotation.installerActionAt,
        installerInProgressAt: quotation.installerInProgressAt || null,
        installerApprovedAt: quotation.installerApprovedAt || null,
        installerRemarks: quotation.installerRemarks,
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Installer decision error', error, { quotationId: req.params.quotationId });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};

export const baldevDecision = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const { action, remarks, markCompleted } = req.body;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    if (!['installer_approved', 'pending_baldev', 'baldev_approved'].includes(quotation.installationStatus || '')) {
      res.status(409).json({ success: false, error: { code: 'WF_001', message: 'Invalid workflow transition' } });
      return;
    }

    if (action === 'reject') {
      await quotation.update({
        installationStatus: 'baldev_rejected',
        baldevId: req.user?.id || null,
        baldevActionAt: new Date(),
        baldevRemarks: remarks || null
      });
    } else {
      // If installer step left it at installer_approved, move it into Baldev pending state first.
      if (quotation.installationStatus === 'installer_approved') {
        await quotation.update({
          installationStatus: 'pending_baldev'
        });
      }

      const warrantyCount = await QuotationInstallationDoc.count({ where: { quotationId, docType: 'warranty_doc' } });
      const meterCount = await QuotationInstallationDoc.count({ where: { quotationId, docType: 'meter_doc' } });
      if (warrantyCount < 1 || meterCount < 1) {
        res.status(400).json({ success: false, error: { code: 'WF_002', message: 'Required documents missing for transition' } });
        return;
      }

      await quotation.update({
        installationStatus: markCompleted === true ? 'completed' : 'baldev_approved',
        baldevId: req.user?.id || null,
        baldevActionAt: new Date(),
        baldevRemarks: remarks || null,
        completionAt: markCompleted === true ? new Date() : quotation.completionAt
      });

      // §94 / §CY — final-confirmation expenses are stored as PENDING (Accounts approves).
      const rawFinalExpenses =
        req.body?.finalConfirmationExtraExpensesJson ?? req.body?.final_confirmation_extra_expenses_json;
      if (rawFinalExpenses !== undefined && rawFinalExpenses !== null) {
        await upsertSiteAdditionStage(
          String(quotation.id),
          'final_confirmation',
          parseSiteAdditionLines(rawFinalExpenses),
          await resolveSiteAdditionActor(req),
          { sourceStatus: markCompleted === true ? 'completed' : 'baldev_approved' }
        );
      }
    }

    res.json({
      success: true,
      data: {
        id: quotation.id,
        installationStatus: quotation.installationStatus,
        baldevId: quotation.baldevId,
        baldevActionAt: quotation.baldevActionAt,
        baldevRemarks: quotation.baldevRemarks,
        completionAt: quotation.completionAt,
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Baldev decision error', error, { quotationId: req.params.quotationId });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};

const INSTALLER_FIELD_DOC_MAP: Record<
  string,
  { docType: 'installer_po' | 'installer_pi' | 'additional_expense' | 'site_completion_image'; slot?: string }
> = {
  installerCompletionImages: { docType: 'site_completion_image' },
  files: { docType: 'site_completion_image' },
  homeFrontPhoto: { docType: 'site_completion_image', slot: 'homeFrontPhoto' },
  homeWithPersonPhoto: { docType: 'site_completion_image', slot: 'homeWithPersonPhoto' },
  inverterWithCustomerPhoto: { docType: 'site_completion_image', slot: 'inverterWithCustomerPhoto' },
  plantWithCustomerPhoto: { docType: 'site_completion_image', slot: 'plantWithCustomerPhoto' },
  inverterSerialNumberPhoto: { docType: 'site_completion_image', slot: 'inverterSerialNumberPhoto' },
  panelSerialNumberPhoto: { docType: 'site_completion_image', slot: 'panelSerialNumberPhoto' },
  geoTagPlantPhoto: { docType: 'site_completion_image', slot: 'geoTagPlantPhoto' },
  otherImages: { docType: 'site_completion_image', slot: 'otherImages' },
  piUpload: { docType: 'installer_pi' },
  installerPo: { docType: 'installer_po' }
};

/** Role string for §29 upload gate (admin JWT / dealer admin / installer). */
const installationUploadGateRole = (req: Request): string => {
  if (isInstallerCompletionAdmin(req)) return 'admin';
  return String(req.user?.role || req.dealer?.role || '').toLowerCase();
};

/** §29 — reject completion upload only when state is blocked (not for pending_installer). */
const rejectIfInstallationUploadNotAllowed = (
  req: Request,
  quotation: Quotation,
  res: Response
): boolean => {
  const gate = assertInstallationUploadAllowed({
    quotation,
    role: installationUploadGateRole(req),
    body: (req.body || {}) as Record<string, unknown>
  });
  if (gate.ok) return false;
  res.status(gate.status).json({
    success: false,
    error: { code: gate.code, message: gate.message }
  });
  return true;
};

const parseTrimmedString = (v: unknown): string | undefined => {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s === '' ? undefined : s;
};

const parseStringList = (raw: unknown): string[] => {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v).trim()).filter(Boolean);
      }
    } catch {
      return [trimmed];
    }
    return [trimmed];
  }
  return [String(raw).trim()].filter(Boolean);
};

const parsePositiveDecimal = (v: unknown): number | null => {
  const s = parseTrimmedString(v);
  if (s === undefined) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return NaN;
  return n;
};

const parseOptionalPositiveDecimal = (v: unknown): number | null | undefined => {
  const s = parseTrimmedString(v);
  if (s === undefined) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) return NaN;
  if (n <= 0) return NaN;
  return n;
};

const parseOptionalNonNegativeDecimal = (v: unknown): number | null | undefined => {
  const s = parseTrimmedString(v);
  if (s === undefined) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return n;
};

const parseExtraExpensesJson = (
  raw: unknown
):
  | {
      lines: Array<{
        description: string;
        amount: number;
        proofUrl?: string;
        proof_url?: string;
        proofName?: string;
        proof_name?: string;
      }>;
      total: number;
    }
  | 'invalid'
  | 'empty' => {
  const str = parseTrimmedString(raw);
  if (str === undefined) return 'empty';
  try {
    const arr = JSON.parse(str);
    if (!Array.isArray(arr)) return 'invalid';
    const lines = arr.map((row: any) => {
      const proofUrl = String(row?.proofUrl ?? row?.proof_url ?? '').trim();
      const proofName = String(row?.proofName ?? row?.proof_name ?? '').trim();
      return {
        description: typeof row?.description === 'string' ? row.description : '',
        amount: Math.max(0, Number(row?.amount) || 0),
        ...(proofUrl ? { proofUrl, proof_url: proofUrl } : {}),
        ...(proofName ? { proofName, proof_name: proofName } : {})
      };
    });
    const total = lines.reduce((sum, l) => sum + l.amount, 0);
    return { lines, total };
  } catch {
    return 'invalid';
  }
};

const flattenMulterFiles = (req: Request): Express.Multer.File[] => {
  const raw = (req as any).files as Express.Multer.File[] | Record<string, Express.Multer.File[]> | undefined;
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return Object.values(raw).flat();
};

/** Field names allowed in `installerCompletionImageFieldOrderJson` (aligned with admin aggregate upload). */
const INSTALLER_AGGREGATE_ORDER_KEYS = new Set([
  'homeFrontPhoto',
  'homeWithPersonPhoto',
  'inverterWithCustomerPhoto',
  'plantWithCustomerPhoto',
  'inverterSerialNumberPhoto',
  'panelSerialNumberPhoto',
  'geoTagPlantPhoto',
  'otherImages',
  'piUpload'
]);

const parseInstallerCompletionImageFieldOrderJson = (body: Record<string, unknown>): string[] | null => {
  const raw =
    body.installerCompletionImageFieldOrderJson ?? body.installer_completion_image_field_order_json;
  const s = parseTrimmedString(raw);
  if (s === undefined) return null;
  try {
    const parsed = JSON.parse(s) as unknown;
    if (!Array.isArray(parsed)) return null;
    const keys = parsed.map((x) => String(x).trim()).filter(Boolean);
    return keys.length ? keys : null;
  } catch {
    return null;
  }
};

/**
 * Deterministic file order: known per-field parts first (stable UI order), then repeated
 * `installerCompletionImages` in multipart order (matches `installerCompletionImageFieldOrderJson`).
 * Supports Multer `.fields()` (Record) and `.any()` (File[]).
 */
const buildOrderedInstallerMultipartFiles = (req: Request): Express.Multer.File[] => {
  const raw = (req as any).files as Express.Multer.File[] | Record<string, Express.Multer.File[]> | undefined;
  if (!raw) return [];

  const asRecord = (files: Express.Multer.File[]): Record<string, Express.Multer.File[]> => {
    const out: Record<string, Express.Multer.File[]> = {};
    for (const f of files) {
      if (!out[f.fieldname]) out[f.fieldname] = [];
      out[f.fieldname].push(f);
    }
    return out;
  };

  const byField: Record<string, Express.Multer.File[]> = Array.isArray(raw) ? asRecord(raw) : raw;
  const pick = (name: string): Express.Multer.File[] =>
    Array.isArray(byField[name]) ? byField[name] : [];
  const nonAggregateOrder = [
    'homeFrontPhoto',
    'homeWithPersonPhoto',
    'inverterWithCustomerPhoto',
    'plantWithCustomerPhoto',
    'inverterSerialNumberPhoto',
    'panelSerialNumberPhoto',
    'geoTagPlantPhoto',
    'otherImages',
    'piUpload',
    'installerPo',
    'files'
  ];
  const ordered: Express.Multer.File[] = [];
  for (const name of nonAggregateOrder) {
    ordered.push(...pick(name));
  }
  ordered.push(...pick('installerCompletionImages'));
  return ordered;
};

type InstallerUrlDocCandidate = {
  fieldName: string;
  url: string;
  docType: 'installer_po' | 'installer_pi' | 'additional_expense' | 'site_completion_image';
  slot?: string;
  /** Provenance for retained URL rows (admin partial re-upload). */
  urlSource?:
    | 'existing_installation_image_urls_json'
    | 'existing_pi_upload_url'
    | 'existing_pi_upload_urls_json'
    | 'url_submit';
};

/** Logical keys allowed inside `existingInstallationImageUrlsJson` (per-field URL retention). */
const INSTALLER_EXISTING_URL_BLOB_KEYS = new Set([
  'homeFrontPhoto',
  'homeWithPersonPhoto',
  'inverterWithCustomerPhoto',
  'plantWithCustomerPhoto',
  'inverterSerialNumberPhoto',
  'panelSerialNumberPhoto',
  'geoTagPlantPhoto',
  'otherImages',
  'piUpload',
  'installerPo'
]);

const parseExistingInstallationImageUrlsJson = (
  body: Record<string, unknown>
): { candidates: InstallerUrlDocCandidate[]; parseError: string | null } => {
  const raw =
    body.existingInstallationImageUrlsJson ?? body.existing_installation_image_urls_json;
  const s = parseTrimmedString(raw);
  if (s === undefined) {
    return { candidates: [], parseError: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(s);
  } catch {
    return { candidates: [], parseError: 'existingInstallationImageUrlsJson is not valid JSON' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { candidates: [], parseError: 'existingInstallationImageUrlsJson must be a JSON object' };
  }
  const picked = new Map<string, InstallerUrlDocCandidate>();
  for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
    if (!INSTALLER_EXISTING_URL_BLOB_KEYS.has(key)) {
      continue;
    }
    const map = INSTALLER_FIELD_DOC_MAP[key];
    if (!map) continue;
    const list = Array.isArray(val) ? val : val !== undefined && val !== null ? [val] : [];
    for (const item of list) {
      const url = normalizeWorkflowFileUrl(item);
      if (!url) continue;
      const dedupeKey = `${map.docType}:${url}`;
      const candidate: InstallerUrlDocCandidate = {
        fieldName: key,
        url,
        docType: map.docType,
        urlSource: 'existing_installation_image_urls_json',
        ...(map.slot ? { slot: map.slot } : {})
      };
      const existing = picked.get(dedupeKey);
      if (!existing || (!existing.slot && candidate.slot)) {
        picked.set(dedupeKey, candidate);
      }
    }
  }
  return { candidates: [...picked.values()], parseError: null };
};

const buildExistingPiUploadUrlCandidate = (body: Record<string, unknown>): InstallerUrlDocCandidate | null => {
  const url = normalizeWorkflowFileUrl(body.existingPiUploadUrl ?? body.existing_pi_upload_url);
  if (!url) return null;
  return {
    fieldName: 'piUpload',
    url,
    docType: 'installer_pi',
    urlSource: 'existing_pi_upload_url'
  };
};

const parseExistingPiUploadUrlsJson = (
  body: Record<string, unknown>
): { candidates: InstallerUrlDocCandidate[]; parseError: string | null } => {
  const raw = body.existingPiUploadUrlsJson ?? body.existing_pi_upload_urls_json;
  const s = parseTrimmedString(raw);
  if (s === undefined) {
    return { candidates: [], parseError: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(s);
  } catch {
    return { candidates: [], parseError: 'existingPiUploadUrlsJson is not valid JSON' };
  }
  if (!Array.isArray(parsed)) {
    return { candidates: [], parseError: 'existingPiUploadUrlsJson must be a JSON array' };
  }
  const candidates: InstallerUrlDocCandidate[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    const url = normalizeWorkflowFileUrl(item);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    candidates.push({
      fieldName: 'piUpload',
      url,
      docType: 'installer_pi',
      urlSource: 'existing_pi_upload_urls_json'
    });
  }
  return { candidates, parseError: null };
};

const mergeInstallerUrlDocCandidates = (lists: InstallerUrlDocCandidate[][]): InstallerUrlDocCandidate[] => {
  const byKey = new Map<string, InstallerUrlDocCandidate>();
  for (const list of lists) {
    for (const c of list) {
      const dedupeKey = `${c.docType}:${c.url}`;
      const existing = byKey.get(dedupeKey);
      if (!existing || (!existing.slot && c.slot)) {
        byKey.set(dedupeKey, c);
      }
    }
  }
  return [...byKey.values()];
};

const buildInstallerUrlDocCandidates = (
  body: Record<string, unknown>,
  bodyDocType:
    | 'installer_po'
    | 'installer_pi'
    | 'additional_expense'
    | 'site_completion_image'
    | undefined
): InstallerUrlDocCandidate[] => {
  const orderedFields = [
    'homeFrontPhoto',
    'homeWithPersonPhoto',
    'inverterWithCustomerPhoto',
    'plantWithCustomerPhoto',
    'inverterSerialNumberPhoto',
    'panelSerialNumberPhoto',
    'geoTagPlantPhoto',
    'otherImages',
    'piUpload',
    'installerPo',
    'installerCompletionImages',
    'files'
  ];

  const picked = new Map<string, InstallerUrlDocCandidate>();
  for (const fieldName of orderedFields) {
    const map = INSTALLER_FIELD_DOC_MAP[fieldName];
    if (!map) continue;
    const values = parseStringList(body[fieldName]);
    for (const value of values) {
      const url = normalizeWorkflowFileUrl(value);
      if (!url) continue;
      let docType = map.docType;
      if (fieldName === 'files' && bodyDocType && ['installer_po', 'installer_pi', 'additional_expense', 'site_completion_image'].includes(bodyDocType)) {
        docType = bodyDocType;
      }
      const dedupeKey = `${docType}:${url}`;
      const candidate: InstallerUrlDocCandidate = {
        fieldName,
        url,
        docType,
        urlSource: 'url_submit',
        ...(map.slot ? { slot: map.slot } : {})
      };
      const existing = picked.get(dedupeKey);
      if (!existing || (!existing.slot && candidate.slot)) {
        picked.set(dedupeKey, candidate);
      }
    }
  }
  return [...picked.values()];
};

export const uploadInstallerDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    if (!assertInstallationTeamQuotationScope(req, quotation, res)) {
      return;
    }

    if (rejectIfInstallationUploadNotAllowed(req, quotation, res)) {
      return;
    }

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'installation', quotation))) {
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const saveMediaOnly =
      parseTruthyFlag(body.saveMediaOnly) === true ||
      parseTruthyFlag(body.persistImagesOnly) === true ||
      parseTruthyFlag(body.save_media_only) === true ||
      parseTruthyFlag(body.persist_images_only) === true;

    const allowedFields = new Set([
      'homeFrontPhoto',
      'homeWithPersonPhoto',
      'inverterWithCustomerPhoto',
      'plantWithCustomerPhoto',
      'inverterSerialNumberPhoto',
      'panelSerialNumberPhoto',
      'geoTagPlantPhoto',
      'otherImages',
      'piUpload'
    ]);

    const allFiles = flattenMulterFiles(req);
    let fieldName = parseTrimmedString(body.field) || parseTrimmedString(body.slot);
    let file: Express.Multer.File | undefined =
      (req.file as Express.Multer.File | undefined) ||
      allFiles.find((f) => f.fieldname === 'file') ||
      undefined;

    // Per-field part: homeFrontPhoto=<binary>
    if (!file) {
      const perField = allFiles.find((f) => allowedFields.has(f.fieldname));
      if (perField) {
        file = perField;
        if (!fieldName) fieldName = perField.fieldname;
      }
    }

    // Aggregate bag + order JSON: installerCompletionImages + ["homeFrontPhoto"]
    if (!file || !fieldName) {
      const order =
        parseInstallerCompletionImageFieldOrderJson(body) ||
        parseStringList(body.installerCompletionImageFieldOrderJson);
      const bag = allFiles.filter((f) => f.fieldname === 'installerCompletionImages');
      if (bag.length > 0) {
        file = bag[0];
        const orderKey = order[0];
        if (orderKey && allowedFields.has(orderKey)) fieldName = orderKey;
        else if (!fieldName) fieldName = 'otherImages';
      }
    }

    if (!fieldName || !allowedFields.has(fieldName)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'field must be a supported installer upload slot',
          details: [{ field: 'field', message: 'Invalid installer upload field' }]
        }
      });
      return;
    }

    if (!file?.buffer) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'file is required',
          details: [{ field: 'file', message: 'file is required' }]
        }
      });
      return;
    }

    const map = INSTALLER_FIELD_DOC_MAP[fieldName];
    const docType = map.docType;
    const slot = map.slot || fieldName;
    const key = await uploadFileToS3(file, quotationId, docType, slot);

    const actorId = workflowActorId(req);
    const actorRole = workflowActorRole(req);
    const doc = await QuotationInstallationDoc.create({
      id: uuidv4(),
      quotationId,
      docType: docType as any,
      fileUrl: key,
      uploadedByUserId: actorId,
      uploadedByRole: actorRole,
      remarks: parseTrimmedString(body.installerRemarks) || parseTrimmedString(body.remarks) || null,
      metadata: {
        originalName: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
        field: fieldName,
        slot,
        uploadField: file.fieldname,
        saveMediaOnly: saveMediaOnly || undefined
      },
      uploadedAt: new Date()
    });

    // Merge already-saved URLs from SPA without wiping other slots.
    const existingRaw =
      body.existingInstallationImageUrlsJson ?? body.existing_installation_image_urls_json;
    if (typeof existingRaw === 'string' && existingRaw.trim()) {
      try {
        const parsed = JSON.parse(existingRaw) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [slotKey, val] of Object.entries(parsed)) {
            if (!allowedFields.has(slotKey) || slotKey === fieldName) continue;
            const urls = Array.isArray(val) ? val : val != null ? [val] : [];
            for (const item of urls) {
              const url = normalizeWorkflowFileUrl(item);
              if (!url) continue;
              const exists = await QuotationInstallationDoc.count({
                where: { quotationId, fileUrl: url }
              });
              if (exists > 0) continue;
              const slotMap = INSTALLER_FIELD_DOC_MAP[slotKey];
              if (!slotMap) continue;
              await QuotationInstallationDoc.create({
                id: uuidv4(),
                quotationId,
                docType: slotMap.docType as any,
                fileUrl: url,
                uploadedByUserId: actorId,
                uploadedByRole: actorRole,
                remarks: 'existingInstallationImageUrlsJson',
                metadata: { field: slotKey, slot: slotMap.slot || slotKey, source: 'existing_urls_json' },
                uploadedAt: new Date()
              });
            }
          }
        }
      } catch {
        // ignore invalid JSON — primary upload already saved
      }
    }

    // Immediate pick-upload: never set installer_approved. Status stays pending_installer
    // so leftover photos after Revert do not put the row back on Approved.

    const publicUrl =
      (await resolveInstallationMediaViewUrl(key)) ||
      (await resolveInstallationMediaViewUrl(doc.fileUrl));
    if (!publicUrl) {
      res.status(500).json({
        success: false,
        error: { code: 'SYS_001', message: 'Uploaded but could not generate a browsable publicUrl' }
      });
      return;
    }

    const urlKey = `${fieldName}Url`;
    res.status(200).json({
      success: true,
      data: {
        field: fieldName,
        slot,
        key,
        url: publicUrl,
        publicUrl,
        public_url: publicUrl,
        fileUrl: publicUrl,
        [urlKey]: publicUrl,
        installationStatus: quotation.installationStatus || 'pending_installer',
        installation_status: quotation.installationStatus || 'pending_installer',
        installerApprovedAt: (quotation as any).installerApprovedAt || null,
        documents: {
          [fieldName]: publicUrl
        }
      }
    });
  } catch (error) {
    logError('Upload installer document error', error, {
      quotationId: req.params.quotationId,
      field: req.body?.field
    });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};

export const saveMeteringDetails = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'metering', quotation))) {
      return;
    }

    const allowedStatuses = new Set([
      'pending_installer',
      'installer_in_progress',
      'installer_partial_approved',
      'installer_approved',
      'pending_baldev',
      'baldev_approved',
      'pending_metering',
      'metering_in_progress',
      'metering_approved',
      METER_INSTALLATION_PENDING_STATUS,
      'mco'
    ]);
    if (!allowedStatuses.has(quotation.installationStatus || '')) {
      res.status(409).json({
        success: false,
        error: { code: 'WF_003', message: 'Metering details are not allowed for current stage' }
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const meterType = parseTrimmedString(body.meterType);
    const meterNo = parseTrimmedString(body.meterNo);
    const solarMeterNo = parseTrimmedString(body.solarMeterNo);
    const netMeterNo = parseTrimmedString(body.netMeterNo);
    const meteringRemarks =
      parseTrimmedString(body.remarks) ?? parseTrimmedString(body.meteringRemarks);
    const authorizedRepresentative =
      parseTrimmedString(body.authorizedRepresentative) ??
      parseTrimmedString(body.authorized_representative);
    const discomLocation =
      parseTrimmedString(body.discomLocation) ?? parseTrimmedString(body.discom_location);
    // Empty string clears; missing key leaves existing value.
    const loanStatusRaw = body.loanStatus ?? body.loan_status;
    const cashStatusRaw = body.cashStatus ?? body.cash_status;
    const loanStatus =
      loanStatusRaw === undefined || loanStatusRaw === null
        ? undefined
        : String(loanStatusRaw).trim() || null;
    const cashStatus =
      cashStatusRaw === undefined || cashStatusRaw === null
        ? undefined
        : String(cashStatusRaw).trim() || null;

    if (meterType && !['solar', 'net', 'both'].includes(meterType)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'meterType must be one of: solar, net, both',
          details: [{ field: 'meterType', message: 'Invalid meter type' }]
        }
      });
      return;
    }

    if (meterType === 'both' && (!solarMeterNo || !netMeterNo)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'solarMeterNo and netMeterNo are required when meterType is both',
          details: [
            { field: 'solarMeterNo', message: 'Required for meterType=both' },
            { field: 'netMeterNo', message: 'Required for meterType=both' }
          ]
        }
      });
      return;
    }

    const allFiles = flattenMulterFiles(req);
    const pickFirst = (...names: string[]) =>
      allFiles.find((f) => names.includes(f.fieldname)) || null;

    const meterDocFile = pickFirst(
      'meterDocumentImage',
      'meter_document_image',
      'meterDocument',
      'meter_document',
      'meterDocumentFile',
      'file'
    );
    const meterInstallPhotoFile = pickFirst(
      'meterInstallationPhoto',
      'meter_installation_photo'
    );
    const plantLivePhotoFile = pickFirst('plantLivePhoto', 'plant_live_photo');

    let meterDocumentImageUrl = quotation.meterDocumentImageUrl || null;
    let meterDocumentName: string | null = null;
    let meterInstallationPhotoUrl = (quotation as any).meterInstallationPhotoUrl || null;
    let meterInstallationPhotoName = (quotation as any).meterInstallationPhotoName || null;
    let plantLivePhotoUrl = (quotation as any).plantLivePhotoUrl || null;
    let plantLivePhotoName = (quotation as any).plantLivePhotoName || null;

    const actorId = req.user?.id || req.dealer?.id || 'unknown';
    const actorRole = req.user?.role || req.dealer?.role || 'unknown';

    if (meterDocFile) {
      meterDocumentImageUrl = await uploadFileToS3(meterDocFile, quotationId, 'meter_doc');
      meterDocumentName = meterDocFile.originalname || null;
      await QuotationInstallationDoc.create({
        id: uuidv4(),
        quotationId,
        docType: 'meter_doc',
        fileUrl: meterDocumentImageUrl,
        uploadedByUserId: actorId,
        uploadedByRole: actorRole,
        remarks: parseTrimmedString(body.remarks) || 'metering_detail_upload',
        metadata: {
          originalName: meterDocFile.originalname,
          mimeType: meterDocFile.mimetype,
          size: meterDocFile.size,
          field: meterDocFile.fieldname
        },
        uploadedAt: new Date()
      });
    }

    if (meterInstallPhotoFile) {
      meterInstallationPhotoUrl = await uploadFileToS3(
        meterInstallPhotoFile,
        quotationId,
        'meter_installation_photo'
      );
      meterInstallationPhotoName = meterInstallPhotoFile.originalname || null;
      await QuotationInstallationDoc.create({
        id: uuidv4(),
        quotationId,
        docType: 'other',
        fileUrl: meterInstallationPhotoUrl,
        uploadedByUserId: actorId,
        uploadedByRole: actorRole,
        remarks: parseTrimmedString(body.remarks) || 'meter_installation_photo',
        metadata: {
          originalName: meterInstallPhotoFile.originalname,
          mimeType: meterInstallPhotoFile.mimetype,
          size: meterInstallPhotoFile.size,
          field: 'meterInstallationPhoto',
          meteringField: 'meterInstallationPhoto'
        },
        uploadedAt: new Date()
      });
    }

    if (plantLivePhotoFile) {
      plantLivePhotoUrl = await uploadFileToS3(
        plantLivePhotoFile,
        quotationId,
        'plant_live_photo'
      );
      plantLivePhotoName = plantLivePhotoFile.originalname || null;
      await QuotationInstallationDoc.create({
        id: uuidv4(),
        quotationId,
        docType: 'other',
        fileUrl: plantLivePhotoUrl,
        uploadedByUserId: actorId,
        uploadedByRole: actorRole,
        remarks: parseTrimmedString(body.remarks) || 'plant_live_photo',
        metadata: {
          originalName: plantLivePhotoFile.originalname,
          mimeType: plantLivePhotoFile.mimetype,
          size: plantLivePhotoFile.size,
          field: 'plantLivePhoto',
          meteringField: 'plantLivePhoto'
        },
        uploadedAt: new Date()
      });
    }

    const currentMetering =
      resolvePersistedMeteringStatus({
        meteringStatus: (quotation as any).meteringStatus,
        installationStatus: quotation.installationStatus
      }) || '';
    const statusPatch: Record<string, unknown> = {};
    if (currentMetering !== 'mco') {
      // WCC save in metering path should land in Meter Installation Pending.
      statusPatch.meteringStatus = METER_INSTALLATION_PENDING_STATUS;
      statusPatch.meterInstallationPendingAt =
        (quotation as any).meterInstallationPendingAt || new Date();
      statusPatch.meteringWccAfterDiscom = false;
      statusPatch.meteringWccAfterDiscomAt = null;
      if (
        ['pending_metering', 'metering_in_progress', 'metering_approved', METER_INSTALLATION_PENDING_STATUS, 'mco'].includes(
          String(quotation.installationStatus || '')
        )
      ) {
        statusPatch.installationStatus = 'installer_approved';
      }
    }

    await quotation.update({
      discomName: parseTrimmedString(body.discomName) ?? quotation.discomName,
      meterType: meterType ?? quotation.meterType,
      meterNo: meterNo ?? quotation.meterNo,
      solarMeterNo: solarMeterNo ?? quotation.solarMeterNo,
      netMeterNo: netMeterNo ?? quotation.netMeterNo,
      meterDocumentImageUrl,
      meterInstallationPhotoUrl,
      meterInstallationPhotoName,
      plantLivePhotoUrl,
      plantLivePhotoName,
      ...(discomLocation !== undefined ? { discomLocation } : {}),
      ...(meteringRemarks !== undefined ? { meteringRemarks } : {}),
      ...(authorizedRepresentative !== undefined
        ? { meteringAuthorizedRepresentative: authorizedRepresentative }
        : {}),
      ...(loanStatus !== undefined ? { loanStatus } : {}),
      ...(cashStatus !== undefined ? { cashStatus } : {}),
      ...statusPatch
    } as any);

    await quotation.reload();
    if (!meterDocumentName) {
      const latestMeterDoc = await QuotationInstallationDoc.findOne({
        where: { quotationId, docType: 'meter_doc' },
        order: [['uploadedAt', 'DESC'], ['createdAt', 'DESC']]
      });
      const metadata: any = latestMeterDoc?.metadata || {};
      meterDocumentName =
        (typeof metadata.originalName === 'string' && metadata.originalName.trim()) ||
        (typeof metadata.original_name === 'string' && metadata.original_name.trim()) ||
        null;
    }

    const meterDocumentFields = await buildMeterDocumentApiFields(
      quotation.meterDocumentImageUrl,
      meterDocumentName
    );
    const mipPhotoFields = await buildMeterInstallationPendingPhotoApiFields({
      meterInstallationPhotoUrl: (quotation as any).meterInstallationPhotoUrl,
      meterInstallationPhotoName: (quotation as any).meterInstallationPhotoName,
      plantLivePhotoUrl: (quotation as any).plantLivePhotoUrl,
      plantLivePhotoName: (quotation as any).plantLivePhotoName
    });

    res.json({
      success: true,
      data: {
        id: quotation.id,
        quotationId: quotation.id,
        ...meteringWorkflowApiFields({
          installationStatus: quotation.installationStatus,
          meteringStatus: (quotation as any).meteringStatus,
          meteringApprovedAt: quotation.meteringApprovedAt,
          mcoAt: quotation.mcoAt,
          completionAt: quotation.completionAt,
          meterInstallationPendingAt: (quotation as any).meterInstallationPendingAt,
          meteringWccAfterDiscom: (quotation as any).meteringWccAfterDiscom,
          meteringWccAfterDiscomAt: (quotation as any).meteringWccAfterDiscomAt
        }),
        ...meteringDetailsEchoFields({
          meteringRemarks: quotation.meteringRemarks,
          meteringAuthorizedRepresentative: (quotation as any).meteringAuthorizedRepresentative,
          discomName: quotation.discomName,
          discomLocation: (quotation as any).discomLocation,
          loanStatus: (quotation as any).loanStatus,
          cashStatus: (quotation as any).cashStatus
        }),
        meterType: quotation.meterType || null,
        meterNo: quotation.meterNo || null,
        solarMeterNo: quotation.solarMeterNo || null,
        netMeterNo: quotation.netMeterNo || null,
        ...meterDocumentFields,
        ...mipPhotoFields,
        meteringApprovedAt: quotation.meteringApprovedAt || null,
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Save metering details error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const saveMeteringMcoDocuments = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'metering', quotation))) {
      return;
    }

    const files = flattenMulterFiles(req);
    const acceptedFields = new Set<string>(MCO_DOC_FIELDS);
    const relevantFiles = files.filter((f) => acceptedFields.has(f.fieldname as any));
    if (relevantFiles.length === 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'At least one MCO document file is required',
          details: MCO_DOC_FIELDS.map((field) => ({ field, message: 'Upload one or more MCO document images' }))
        }
      });
      return;
    }

    for (const file of relevantFiles) {
      const fileUrl = await uploadFileToS3(file, quotationId, 'mco_doc');
      await QuotationInstallationDoc.create({
        id: uuidv4(),
        quotationId,
        docType: 'other',
        fileUrl,
        uploadedByUserId: req.user?.id || 'unknown',
        uploadedByRole: req.user?.role || 'unknown',
        remarks: parseTrimmedString((req.body as any)?.remarks) || 'metering_mco_document',
        metadata: {
          mcoField: file.fieldname,
          originalName: file.originalname,
          mimeType: file.mimetype,
          size: file.size
        },
        uploadedAt: new Date()
      });
    }

    const docs = await QuotationInstallationDoc.findAll({
      where: { quotationId, docType: 'other' },
      order: [['uploadedAt', 'DESC'], ['createdAt', 'DESC']]
    });
    const docRows = docs.map((d) => (typeof (d as any).toJSON === 'function' ? (d as any).toJSON() : d));
    const mcoDocFields = await buildMcoDocApiFields(docRows);

    res.json({
      success: true,
      data: {
        id: quotation.id,
        quotationId: quotation.id,
        ...mcoDocFields,
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Save metering MCO documents error', error, { quotationId: req.params.quotationId });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};

export const installerUploadDocuments = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    if (!assertInstallationTeamQuotationScope(req, quotation, res)) {
      return;
    }

    if (rejectIfInstallationUploadNotAllowed(req, quotation, res)) {
      return;
    }

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'installation', quotation))) {
      return;
    }

    const isAdmin = isInstallerCompletionAdmin(req);

    const body = req.body as Record<string, unknown>;
    const bodyDocType = parseTrimmedString(body.docType) as
      | 'installer_po'
      | 'installer_pi'
      | 'additional_expense'
      | 'site_completion_image'
      | undefined;

    const cmSignal = [
      body.siteLength,
      body.siteWidth,
      body.siteHeight,
      body.backLegCm,
      body.midLegCm,
      body.frontLegCm
    ].some((v) => parseTrimmedString(v) !== undefined);

    const feetSignal = [body.backLegFeet, body.midLegFeet, body.frontLegFeet].some(
      (v) => parseTrimmedString(v) !== undefined
    );

    const siteSignal = cmSignal || feetSignal;

    const backCmRaw = body.siteLength ?? body.backLegCm;
    const frontCmRaw = body.siteHeight ?? body.frontLegCm;
    const midCmRaw = body.siteWidth ?? body.midLegCm;

    if (cmSignal) {
      if (!isAdmin) {
        const backCm = parsePositiveDecimal(backCmRaw);
        const frontCm = parsePositiveDecimal(frontCmRaw);
        if (backCm === null || frontCm === null || Number.isNaN(backCm) || Number.isNaN(frontCm)) {
          res.status(400).json({
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Back and front site legs (cm) are required and must be positive numbers',
              details: [
                { field: 'siteLength', message: 'Required positive number (back leg cm)' },
                { field: 'siteHeight', message: 'Required positive number (front leg cm)' }
              ]
            }
          });
          return;
        }
        const midCm = parseOptionalPositiveDecimal(midCmRaw);
        if (midCm !== undefined && Number.isNaN(midCm)) {
          res.status(400).json({
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Mid leg (cm) must be a positive number when provided',
              details: [{ field: 'siteWidth', message: 'Invalid mid leg value' }]
            }
          });
          return;
        }
      } else {
        const hasBackInput = parseTrimmedString(backCmRaw) !== undefined;
        const hasFrontInput = parseTrimmedString(frontCmRaw) !== undefined;
        const hasMidInput = parseTrimmedString(midCmRaw) !== undefined;
        if (hasBackInput) {
          const backCm = parsePositiveDecimal(backCmRaw);
          if (backCm === null || Number.isNaN(backCm)) {
            res.status(400).json({
              success: false,
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Back leg (cm) must be a positive number when provided',
                details: [{ field: 'siteLength', message: 'Invalid back leg value' }]
              }
            });
            return;
          }
        }
        if (hasFrontInput) {
          const frontCm = parsePositiveDecimal(frontCmRaw);
          if (frontCm === null || Number.isNaN(frontCm)) {
            res.status(400).json({
              success: false,
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Front leg (cm) must be a positive number when provided',
                details: [{ field: 'siteHeight', message: 'Invalid front leg value' }]
              }
            });
            return;
          }
        }
        if (hasMidInput) {
          const midCm = parseOptionalPositiveDecimal(midCmRaw);
          if (midCm === undefined || Number.isNaN(midCm)) {
            res.status(400).json({
              success: false,
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Mid leg (cm) must be a positive number when provided',
                details: [{ field: 'siteWidth', message: 'Invalid mid leg value' }]
              }
            });
            return;
          }
        }
      }
    }

    let extraParsed: { lines: Array<{ description: string; amount: number }>; total: number } | null = null;
    const extraRaw = body.extraExpensesJson;
    if (extraRaw !== undefined && parseTrimmedString(extraRaw) !== undefined) {
      const parsed = parseExtraExpensesJson(extraRaw);
      if (parsed === 'invalid') {
        res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'extraExpensesJson must be a JSON array of { description, amount }',
            details: [{ field: 'extraExpensesJson', message: 'Invalid JSON' }]
          }
        });
        return;
      }
      if (parsed !== 'empty') {
        extraParsed = parsed;
        const stated = parseOptionalNonNegativeDecimal(body.extraExpensesTotal);
        if (
          typeof stated === 'number' &&
          Number.isFinite(stated) &&
          Math.abs(stated - parsed.total) > 0.01
        ) {
          res.status(400).json({
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'extraExpensesTotal does not match sum of extraExpensesJson lines',
              details: [
                { field: 'extraExpensesTotal', message: `Expected ${parsed.total}` }
              ]
            }
          });
          return;
        }
      }
    }

    const { candidates: urlCandidatesFromExistingBlob, parseError: existingUrlsParseError } =
      parseExistingInstallationImageUrlsJson(body);
    if (existingUrlsParseError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: existingUrlsParseError,
          details: [{ field: 'existingInstallationImageUrlsJson', message: existingUrlsParseError }]
        }
      });
      return;
    }

    const { candidates: existingPiUrlsFromJson, parseError: existingPiUrlsParseError } =
      parseExistingPiUploadUrlsJson(body);
    if (existingPiUrlsParseError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: existingPiUrlsParseError,
          details: [{ field: 'existingPiUploadUrlsJson', message: existingPiUrlsParseError }]
        }
      });
      return;
    }

    const fieldOrder = parseInstallerCompletionImageFieldOrderJson(body);
    let aggregateImageIndex = 0;
    const files = buildOrderedInstallerMultipartFiles(req);
    const existingPiUrlCandidate = buildExistingPiUploadUrlCandidate(body);
    const urlDocs = mergeInstallerUrlDocCandidates([
      buildInstallerUrlDocCandidates(body, bodyDocType),
      urlCandidatesFromExistingBlob,
      existingPiUrlsFromJson,
      existingPiUrlCandidate ? [existingPiUrlCandidate] : []
    ]);
    const adminMetaPayload =
      isAdmin &&
      (parseTrimmedString(body.installationStatus) !== undefined ||
        parseTrimmedString(body.installerRemarks) !== undefined ||
        parseTrimmedString(body.remarks) !== undefined ||
        parseTruthyFlag(body.installationPartialApproved) !== undefined ||
        parseTruthyFlag(body.installation_partial_approved) !== undefined);
    if (files.length === 0 && urlDocs.length === 0 && !siteSignal && !extraParsed && !adminMetaPayload) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_002', message: 'Provide at least one file, site dimensions, or extra expenses' }
      });
      return;
    }

    const seenHashes = new Set<string>();
    const seenUrls = new Set<string>();
    const createdDocs: any[] = [];

    // Prefer reusing already-persisted URL docs on partial re-upload (avoid duplicates).
    const priorDocs = await QuotationInstallationDoc.findAll({
      where: {
        quotationId,
        docType: { [Op.in]: ['site_completion_image', 'installer_pi', 'installer_po', 'additional_expense'] }
      },
      attributes: ['fileUrl', 'docType']
    });
    for (const d of priorDocs) {
      const url = normalizeWorkflowFileUrl(d.fileUrl);
      if (url) seenUrls.add(`${d.docType}:${url}`);
    }

    for (const file of files) {
      const baseMap = INSTALLER_FIELD_DOC_MAP[file.fieldname];
      if (!baseMap) {
        continue;
      }
      let docType = baseMap.docType;
      let slot = baseMap.slot;
      let logicalField = file.fieldname;

      if (file.fieldname === 'installerCompletionImages' && fieldOrder && fieldOrder.length > 0) {
        const keyRaw = fieldOrder[aggregateImageIndex] ?? '';
        aggregateImageIndex += 1;
        if (keyRaw && INSTALLER_AGGREGATE_ORDER_KEYS.has(keyRaw)) {
          const sub = INSTALLER_FIELD_DOC_MAP[keyRaw];
          docType = sub.docType;
          slot = sub.slot;
          logicalField = keyRaw;
        } else {
          const fallback = INSTALLER_FIELD_DOC_MAP.otherImages;
          docType = fallback.docType;
          slot = fallback.slot;
          logicalField = 'otherImages';
        }
      }

      if (file.fieldname === 'files' && bodyDocType && ['installer_po', 'installer_pi', 'additional_expense', 'site_completion_image'].includes(bodyDocType)) {
        docType = bodyDocType;
      }
      const hash = crypto.createHash('sha256').update(file.buffer).digest('hex');
      if (seenHashes.has(hash)) {
        continue;
      }
      seenHashes.add(hash);

      const fileUrl = await uploadFileToS3(file, quotationId, docType);
      const metadata: Record<string, unknown> = {
        originalName: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
        field: logicalField,
        uploadField: file.fieldname
      };
      if (slot) {
        metadata.slot = slot;
      }
      const doc = await QuotationInstallationDoc.create({
        id: uuidv4(),
        quotationId,
        docType: docType as any,
        fileUrl,
        uploadedByUserId: workflowActorId(req),
        uploadedByRole: workflowActorRole(req),
        remarks: (parseTrimmedString(body.installerRemarks) || parseTrimmedString(body.remarks)) || null,
        metadata,
        uploadedAt: new Date()
      });
      createdDocs.push(doc);
    }

    for (const ref of urlDocs) {
      const dedupeKey = `${ref.docType}:${ref.url}`;
      if (seenUrls.has(dedupeKey)) {
        continue;
      }
      seenUrls.add(dedupeKey);
      const metadata: Record<string, unknown> = {
        field: ref.fieldName,
        source: ref.urlSource || 'url_submit'
      };
      if (ref.slot) {
        metadata.slot = ref.slot;
      }
      const doc = await QuotationInstallationDoc.create({
        id: uuidv4(),
        quotationId,
        docType: ref.docType as any,
        fileUrl: ref.url,
        uploadedByUserId: workflowActorId(req),
        uploadedByRole: workflowActorRole(req),
        remarks: (parseTrimmedString(body.installerRemarks) || parseTrimmedString(body.remarks)) || null,
        metadata,
        uploadedAt: new Date()
      });
      createdDocs.push(doc);
    }

    const quotationPatch: Record<string, unknown> = {};

    if (cmSignal) {
      const backCm = parsePositiveDecimal(body.siteLength ?? body.backLegCm);
      const frontCm = parsePositiveDecimal(body.siteHeight ?? body.frontLegCm);
      if (backCm !== null && !Number.isNaN(backCm)) quotationPatch.siteLengthCm = backCm;
      if (frontCm !== null && !Number.isNaN(frontCm)) quotationPatch.siteHeightCm = frontCm;
      const midCm = parseOptionalPositiveDecimal(body.siteWidth ?? body.midLegCm);
      if (midCm !== undefined && !Number.isNaN(midCm)) {
        quotationPatch.siteWidthCm = midCm;
      } else if (parseTrimmedString(body.siteWidth) === '' && parseTrimmedString(body.midLegCm) === '') {
        quotationPatch.siteWidthCm = null;
      }
    }

    if (feetSignal) {
      const bf = parseOptionalNonNegativeDecimal(body.backLegFeet);
      const mf = parseOptionalNonNegativeDecimal(body.midLegFeet);
      const ff = parseOptionalNonNegativeDecimal(body.frontLegFeet);
      if (bf !== undefined && !Number.isNaN(bf)) quotationPatch.backLegFt = bf;
      if (mf !== undefined && !Number.isNaN(mf)) quotationPatch.midLegFt = mf;
      if (ff !== undefined && !Number.isNaN(ff)) quotationPatch.frontLegFt = ff;
    }

    if (extraParsed) {
      quotationPatch.extraExpensesJson = extraParsed.lines;
      quotationPatch.extraExpensesTotal = extraParsed.total;
    }

    const rem = parseTrimmedString(body.installerRemarks) || parseTrimmedString(body.remarks);
    if (rem !== undefined) {
      quotationPatch.installerRemarks = rem;
    }

    if (Object.keys(quotationPatch).length > 0) {
      await quotation.update(quotationPatch as any);
    }

    // §94 / §CY + §DG — installation expenses are stored as PENDING (Accounts approves; never auto-approved).
    // Also capture expenseProofUrl / expenseProof file on installation site-addition (never as a completion photo).
    if (extraParsed) {
      let installProofUrl: string | null | undefined =
        parseTrimmedString(body.expenseProofUrl ?? body.expense_proof_url ?? body.proofUrl ?? body.proof_url) ||
        undefined;
      let installProofName: string | null | undefined =
        parseTrimmedString(body.expenseProofName ?? body.expense_proof_name ?? body.proofName ?? body.proof_name) ||
        undefined;
      const expenseProofFile = files.find((f) => f.fieldname === 'expenseProof');
      if (expenseProofFile) {
        if (!installProofName && expenseProofFile.originalname) {
          installProofName = expenseProofFile.originalname;
        }
        if (!installProofUrl) {
          const uploadedKeyOrUrl = await uploadFileToS3(expenseProofFile, String(quotation.id), 'additional_expense');
          installProofUrl =
            (await resolveBrowsableMediaUrl(uploadedKeyOrUrl, 7 * 24 * 60 * 60)) || uploadedKeyOrUrl;
        }
      }
      await upsertSiteAdditionStage(
        String(quotation.id),
        'installation',
        parseSiteAdditionLines(extraParsed.lines),
        await resolveSiteAdditionActor(req),
        {
          sourceStatus: 'installation_upload',
          proofUrl: installProofUrl,
          proofName: installProofName
        }
      );
    }

    const requestedInstallStatus = parseTrimmedString(body.installationStatus);
    const saveMediaOnly =
      parseTruthyFlag(body.saveMediaOnly) === true ||
      parseTruthyFlag(body.persistImagesOnly) === true ||
      parseTruthyFlag(body.save_media_only) === true ||
      parseTruthyFlag(body.persist_images_only) === true;
    const partialFlag =
      parseTruthyFlag(body.installationPartialApproved) === true ||
      parseTruthyFlag(body.installation_partial_approved) === true ||
      isInstallationPartialApprovedStatus(requestedInstallStatus);
    // Immediate pick / saveMediaOnly must not flip to installer_approved.
    const markInstallerApproved =
      !saveMediaOnly && requestedInstallStatus === 'installer_approved';
    const markInstallerPartial =
      !markInstallerApproved &&
      !saveMediaOnly &&
      (requestedInstallStatus === INSTALLATION_PARTIAL_STATUS || partialFlag);

    if (markInstallerApproved) {
      // Any single site photo is enough (admin and installer). PI-only is not.
      // saveMediaOnly / persistImagesOnly uploads must NOT set installer_approved by themselves.
      const slotsThisRequest: string[] = [];
      for (const doc of createdDocs) {
        const meta = (doc.metadata || {}) as Record<string, unknown>;
        const slot = meta.slot ?? meta.field;
        if (typeof slot === 'string' && slot.trim()) slotsThisRequest.push(slot.trim());
        else if (String(doc.docType || '') === 'site_completion_image') {
          slotsThisRequest.push('otherImages');
        }
      }
      for (const ref of urlDocs) {
        if (ref.slot && String(ref.slot).trim()) slotsThisRequest.push(String(ref.slot).trim());
        else if (ref.docType === 'site_completion_image') slotsThisRequest.push('otherImages');
      }
      const hasSitePhoto = await loadHasAtLeastOneSiteCompletionPhoto(
        quotationId,
        slotsThisRequest
      );
      if (!hasSitePhoto) {
        res.status(400).json({
          success: false,
          error: {
            code: 'WF_002',
            message: installerApprovalMissingSitePhotoMessage,
            details: [
              {
                field: 'siteCompletionPhoto',
                message: 'At least one site photo required before Complete & Mark as Approved'
              }
            ]
          }
        });
        return;
      }
      await quotation.update({
        installationStatus: 'installer_approved',
        installerId: isAdmin ? quotation.installerId : req.user?.id || quotation.installerId,
        installerActionAt: new Date(),
        installerApprovedAt: new Date(),
        installerRemarks: rem || quotation.installerRemarks || null,
        installationPartialApproved: false,
        installationPartialApprovedAt: null
      } as any);
    } else if (markInstallerPartial) {
      await quotation.update({
        installationStatus: INSTALLATION_PARTIAL_STATUS,
        installerId: isAdmin ? quotation.installerId : req.user?.id || quotation.installerId,
        installerActionAt: new Date(),
        // Do not set installerApprovedAt for partial — keeps row out of Approved Installation
        installerApprovedAt: null,
        installerRemarks: rem || quotation.installerRemarks || null,
        installationPartialApproved: true,
        installationPartialApprovedAt: new Date()
      } as any);
    } else if (!saveMediaOnly) {
      // §29: upload from pending without target status → at least move to in_progress.
      // Immediate pick / saveMediaOnly must keep pending_installer (no approve, no bump).
      const currentAfter =
        String(quotation.installationStatus || '')
          .trim()
          .toLowerCase() || 'pending_installer';
      if (currentAfter === 'pending_installer' || currentAfter === '') {
        await quotation.update({
          installationStatus: 'installer_in_progress',
          installerId: isAdmin ? quotation.installerId : req.user?.id || quotation.installerId,
          installerActionAt: new Date(),
          installerInProgressAt: (quotation as any).installerInProgressAt || new Date(),
          installerRemarks: rem || quotation.installerRemarks || null
        } as any);
      }
    }

    await quotation.reload();
    const allDocs = await QuotationInstallationDoc.findAll({
      where: { quotationId },
      order: [['uploadedAt', 'ASC'], ['createdAt', 'ASC']]
    });

    logInfo('Installer workflow documents uploaded', {
      quotationId,
      newFiles: createdDocs.length,
      installationStatus: quotation.installationStatus
    });

    const installDocsPayload = await mapWorkflowDocumentsForFrontend(
      allDocs.map((doc: any) => (typeof doc.toJSON === 'function' ? doc.toJSON() : doc)),
      quotationId
    );

    res.status(createdDocs.length > 0 ? 201 : 200).json({
      success: true,
      data: {
        quotationId,
        id: quotation.id,
        installationStatus: quotation.installationStatus,
        installation_status: quotation.installationStatus,
        ...installationPartialApiFields({
          installationStatus: quotation.installationStatus,
          installationPartialApproved: (quotation as any).installationPartialApproved,
          installationPartialApprovedAt: (quotation as any).installationPartialApprovedAt
        }),
        installerInProgressAt: quotation.installerInProgressAt || null,
        installerApprovedAt: quotation.installerApprovedAt || null,
        installerRemarks: quotation.installerRemarks || null,
        siteLengthCm: quotation.siteLengthCm != null ? Number(quotation.siteLengthCm) : null,
        siteWidthCm: quotation.siteWidthCm != null ? Number(quotation.siteWidthCm) : null,
        siteHeightCm: quotation.siteHeightCm != null ? Number(quotation.siteHeightCm) : null,
        site_length_cm: quotation.siteLengthCm != null ? Number(quotation.siteLengthCm) : null,
        site_width_cm: quotation.siteWidthCm != null ? Number(quotation.siteWidthCm) : null,
        site_height_cm: quotation.siteHeightCm != null ? Number(quotation.siteHeightCm) : null,
        backLegFt: quotation.backLegFt != null ? Number(quotation.backLegFt) : null,
        midLegFt: quotation.midLegFt != null ? Number(quotation.midLegFt) : null,
        frontLegFt: quotation.frontLegFt != null ? Number(quotation.frontLegFt) : null,
        back_leg_ft: quotation.backLegFt != null ? Number(quotation.backLegFt) : null,
        mid_leg_ft: quotation.midLegFt != null ? Number(quotation.midLegFt) : null,
        front_leg_ft: quotation.frontLegFt != null ? Number(quotation.frontLegFt) : null,
        extraExpensesJson: quotation.extraExpensesJson || null,
        ...(await loadSiteAdditionFields(String(quotation.id))),
        documents: installDocsPayload,
        piUploadUrl: (installDocsPayload as any)?.piUploadUrl ?? null,
        piUploadUrls: (installDocsPayload as any)?.piUploadUrls ?? []
      }
    });
  } catch (error) {
    logError('Installer upload documents error', error, { quotationId: req.params.quotationId });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};

const saveDocs = async (req: Request, res: Response, allowedTypes: string[]) => {
  try {
    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    const docType = req.body.docType as string;
    const remarks = req.body.remarks as string | undefined;
    if (!docType || !allowedTypes.includes(docType)) {
      res.status(400).json({ success: false, error: { code: 'VAL_001', message: 'Validation error', details: [{ field: 'docType', message: 'Invalid document type' }] } });
      return;
    }

    const files = flattenMulterFiles(req).filter((f) => f.fieldname === 'files' || f.fieldname === 'installerCompletionImages');
    if (files.length === 0) {
      res.status(400).json({ success: false, error: { code: 'VAL_002', message: 'At least one file is required' } });
      return;
    }

    const createdDocs = [];
    for (const file of files) {
      const fileUrl = await uploadFileToS3(file, quotationId, docType);
      const doc = await QuotationInstallationDoc.create({
        id: uuidv4(),
        quotationId,
        docType: docType as any,
        fileUrl,
        uploadedByUserId: req.user?.id || 'unknown',
        uploadedByRole: req.user?.role || 'unknown',
        remarks: remarks || null,
        metadata: { originalName: file.originalname, mimeType: file.mimetype, size: file.size },
        uploadedAt: new Date()
      });
      createdDocs.push(doc);
    }

    const allDocs = await QuotationInstallationDoc.findAll({
      where: { quotationId },
      order: [['uploadedAt', 'ASC'], ['createdAt', 'ASC']]
    });

    logInfo('Workflow documents uploaded', { quotationId, docType, count: createdDocs.length });
    res.status(201).json({
      success: true,
      data: {
        quotationId,
        docType,
        installationStatus: quotation.installationStatus,
        installerInProgressAt: quotation.installerInProgressAt || null,
        installerApprovedAt: quotation.installerApprovedAt || null,
        documents: await mapWorkflowDocumentsForFrontend(
          allDocs.map((doc: any) => (typeof doc.toJSON === 'function' ? doc.toJSON() : doc))
        )
      }
    });
  } catch (error) {
    logError('Save workflow docs error', error, { quotationId: req.params.quotationId });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};

export const baldevUploadDocuments = async (req: Request, res: Response): Promise<void> => {
  await saveDocs(req, res, ['warranty_doc', 'meter_doc', 'other']);
};

export const getWorkflowHistory = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }

    const docs = await QuotationInstallationDoc.findAll({
      where: { quotationId },
      order: [['uploadedAt', 'ASC'], ['createdAt', 'ASC']]
    });

    const timeline = [
      { event: 'quotation_created', at: quotation.createdAt, actorId: null, actorRole: null, remarks: null },
      quotation.status === 'approved' ? { event: 'quotation_approved', at: quotation.approvedAt || quotation.updatedAt, actorId: null, actorRole: 'admin', remarks: null } : null,
      quotation.installerInProgressAt
        ? {
            event: 'installer_in_progress',
            at: quotation.installerInProgressAt,
            actorId: quotation.installerId,
            actorRole: 'installer',
            remarks: quotation.installerRemarks || null
          }
        : null,
      quotation.installerApprovedAt
        ? {
            event: 'installer_approved',
            at: quotation.installerApprovedAt,
            actorId: quotation.installerId,
            actorRole: 'installer',
            remarks: quotation.installerRemarks || null
          }
        : null,
      quotation.installerActionAt && quotation.installationStatus === 'installer_rejected'
        ? {
            event: 'installer_rejected',
            at: quotation.installerActionAt,
            actorId: quotation.installerId,
            actorRole: 'installer',
            remarks: quotation.installerRemarks || null
          }
        : null,
      quotation.baldevActionAt
        ? {
            event: quotation.installationStatus === 'baldev_rejected' ? 'baldev_rejected' : 'baldev_approved',
            at: quotation.baldevActionAt,
            actorId: quotation.baldevId,
            actorRole: 'baldev',
            remarks: quotation.baldevRemarks || null
          }
        : null,
      quotation.meteringActionAt
        ? {
            event:
              quotation.installationStatus === 'metering_in_progress'
                ? 'metering_in_progress'
                : quotation.installationStatus === 'metering_approved'
                  ? 'metering_approved'
                  : quotation.installationStatus === 'mco'
                    ? 'mco'
                    : 'metering_action',
            at: quotation.meteringActionAt,
            actorId: quotation.meteringId,
            actorRole: 'metering',
            remarks: quotation.meteringRemarks || null
          }
        : null,
      quotation.mcoAt
        ? {
            event: 'mco',
            at: quotation.mcoAt,
            actorId: quotation.meteringId,
            actorRole: 'metering',
            remarks: quotation.meteringRemarks || null
          }
        : null,
      quotation.completionAt
        ? {
            event: 'completed',
            at: quotation.completionAt,
            actorId: quotation.meteringId || quotation.baldevId,
            actorRole: quotation.meteringId ? 'metering' : 'baldev',
            remarks: quotation.meteringRemarks || quotation.baldevRemarks || null
          }
        : null
    ].filter(Boolean);

    res.json({
      success: true,
      data: {
        quotationId,
        status: quotation.status,
        installationStatus: quotation.installationStatus,
        approvedAt: quotation.approvedAt || null,
        installerApprovedAt: quotation.installerApprovedAt || null,
        timeline,
        documents: await mapWorkflowDocumentsForFrontend(docs.map((d: any) => d.toJSON()))
      }
    });
  } catch (error) {
    logError('Get workflow history error', error, { quotationId: req.params.quotationId });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};
