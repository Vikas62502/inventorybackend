import { Request, Response } from 'express';
import { Quotation, QuotationPaymentPhase, QuotationInstallationDoc, QuotationProduct, CustomPanel, Dealer, Customer, Visitor, Visit, QuotationDocument, Subvendor, SubvendorLedger } from '../models/index-quotation';
import { Op, fn, col, literal, Sequelize } from 'sequelize';
import {
  canAccessSection,
  hasAdminPanelAccess,
  hasDealerDirectoryReadAccess,
  parseAccessFromBody,
  parseWorkflowPermissionPatchFromBody,
  publicDealerForApi
} from '../utils/userAccess';
import { parseAddressPatchFromBody } from '../utils/userAddress';
import {
  buildWorkflowPermissionContext,
  canAccessFullAdminQuotationList,
  enforceWorkflowFieldWriteOrRespond,
  hasAdminQuotationsAccess,
  hasAnyWorkflowModuleAccess,
  resolveWorkflowListScopeFilter,
  resolveWorkflowModuleFromOperationalView,
  resolveWorkflowModuleForInstallationStatus,
  serializeModuleFieldPermissionsForApi
} from '../utils/moduleFieldPermissions';
import { logError, logInfo } from '../utils/loggerHelper';
import { normalizePaymentModeInput } from '../utils/paymentMode';
import { collectApiFields, dueDateApiFields, echoAccountsPaidAmount } from '../utils/quotationPaymentPhases';
import {
  quotationAmountApiFields,
  quotationPaymentApiFields,
  quotationAdminMetadataFields,
  quotationProductEnrichmentFields,
  readStatusHistoryFromRow,
  serializeInstallationReleaseFields,
  quotationProposalDateApiFields
} from '../utils/quotationApiJson';
import { quotationCallingLeadApiFields } from '../utils/quotationAdditionalCreate';
import { customerJourneyWorkflowApiFields } from '../utils/customerJourneyApi';
import { listQueryFromReq, stripHeavyListFields } from '../utils/listQueryFlags';
import {
  loadPiUploadFieldsMap,
  piMarkedUploadedApiFields,
  piUploadApiFields
} from '../utils/accountPiUploads';
import { buildSiteAdditionApiFields, loadSiteAdditionFields, loadSiteAdditionFieldsMap } from '../utils/siteAdditionExpenses';
import {
  buildDealerOfficeOtherExpenseApiFields,
  loadDealerOfficeOtherExpenseFields,
  loadDealerOfficeOtherExpenseFieldsMap
} from '../utils/dealerOfficeOtherExpenses';
import {
  loadStepOtpVerificationApiFields,
  loadStepOtpVerificationsMap,
  stepOtpVerificationApiFields
} from '../utils/stepOtpVerifications';
import { emitRealtime, realtimeEvents } from '../utils/realtime';
import { parseCityFilter, cityInFilterWhere } from '../utils/serviceCities';
import { expireInstallationHolds } from '../utils/installationHoldCron';
import {
  isInstallationHoldActive,
  buildReleasedToInstallerWhere,
  INSTALLER_RELEASE_STATUSES,
  INSTALLER_APPROVED_QUEUE_STATUSES,
  isReleasedToInstallerListQuery
} from '../constants/workflowQueues';
import {
  batchLoadInstallationDocsByQuotationId,
  mapInstallationDocumentsForApi
} from '../utils/installationDocumentsApi';
import {
  buildMeterDocumentApiFields,
  buildMeterDocumentApiFieldsFromResolved,
  buildMeterInstallationPendingPhotoApiFields,
  getLatestMeterDocMeta,
  METER_DOC_PRESIGN_TTL_SECONDS,
  resolveMeterStoredRef
} from '../utils/meteringMediaApi';

import { filterByListAccess, paginateRows, parseAccessQueryFromReq } from '../utils/accessLists';
import {
  METER_INSTALLATION_PENDING_STATUS,
  meteringWorkflowApiFields,
  normalizeMeteringWorkflowStatus,
  parseMeteringWccAfterDiscomFlag,
  isMeteringWorkflowStatus,
  resolvePersistedMeteringStatus,
  buildMeteringWccAfterDiscomPatch,
  buildBankProcessPatch,
  hasBankProcessRouteFields
} from '../utils/meteringWorkflowApi';
import { paymentExcelJourneyApiFields } from '../utils/paymentExcelJourneyStatus';
import { isInstallationTeamJwtRole } from '../utils/installationTeamRole';
import {
  INSTALLATION_PARTIAL_STATUS,
  installationPartialApiFields,
  isInstallationPartialApprovedStatus,
  meteringDetailsEchoFields
} from '../utils/installationPartialApi';
import {
  installationRevertPatch,
  isPendingInstallerStatus,
  normalizeInstallStatus
} from '../utils/installationRevert';
import {
  loadHasAtLeastOneSiteCompletionPhoto,
  installerApprovalMissingSitePhotoMessage
} from '../utils/installationApprovalPhotos';
import {
  applyRetrieveFromMetering,
  isRetrieveFromMeteringRequest,
  RetrieveFromMeteringError
} from '../utils/retrieveFromMetering';
import {
  applyRetrieveFromInstallation,
  RetrieveFromInstallationError
} from '../utils/retrieveFromInstallation';
import {
  buildAdminListCustomerFields,
  adminQuotationLocationApiFields,
  adminQuotationStatusUpdatedAtFields,
  adminQuotationPricingNestedFields,
  deriveLoanCashAmountFields,
  buildPrimaryVisitLocationByQuotationId
} from '../utils/adminQuotationListApi';
import {
  INSTALLATION_PENDING_STATUSES,
  buildBrandAggregates,
  isQuotationEligibleForProductNeededScope,
  parseProductNeededScope,
  resolveProductNeededDateColumn,
  serializeProductNeededRow
} from '../utils/adminProductNeeded';
import {
  resolveApproveLoanCashAmounts,
  pickQuotationSubtotalForPayments,
  parseInrAmount,
  serializeSideRemainingApiFields
} from '../utils/cashLoanAmounts';
import { pickApproveProposalRaw, resolveApproveProposalAmount } from '../utils/approveProposal';
import { readBankFeesFromRow } from '../utils/bankFees';
import { persistQuotationSystemKw } from '../utils/persistQuotationSystemKw';
import { sendQuotationApprovalEmail } from '../utils/emails/approvalemail';
import {
  APPROVAL_OTP_RECIPIENTS,
  approvalOtpRecipientLabel,
  normalizeRecipient
} from '../utils/otp/approvalOtp';
import {
  buildFinalConfirmationApiFields,
  buildFinalConfirmationApiFieldsMany
} from '../utils/finalConfirmationDocuments';
import { resolveBrowsableMediaUrlMap } from '../utils/s3Service';
import { resolveQuotationDocumentUrls } from './quotationController';

const sumPhasePaidAmounts = (phases: { paidAmount?: number }[]): number =>
  phases.reduce((sum, p) => sum + Number((p as any).paidAmount || 0), 0);

/** Quotation dealer admin or inventory / access-admin — matches `authorizeAdmin` (§AR). */
const hasAdminQuotationAccess = (req: Request): boolean => hasAdminPanelAccess(req);

/** Admin retrieve-from-installation — admin, account-management, or accounts access (§AM / Accounts read-only). */
const hasRetrieveFromInstallationAccess = (req: Request): boolean => {
  if (hasAdminQuotationAccess(req)) return true;
  if (hasAdminPanelAccess(req)) return true;
  if (req.user?.role === 'account-management' || req.user?.role === 'hr') return true;
  return canAccessSection(
    {
      role: req.user?.role ?? req.dealer?.role,
      access: (req.user as any)?.access ?? (req.dealer as any)?.access,
      username: req.user?.username ?? req.dealer?.username
    },
    'accounts'
  );
};

const respondWorkflowQuotation = async (quotation: Quotation, res: Response): Promise<void> => {
  await quotation.reload();
  const row = typeof quotation.toJSON === 'function' ? quotation.toJSON() : (quotation as any);
  const meteringFields = meteringWorkflowApiFields({
    installationStatus: quotation.installationStatus,
    meteringStatus: (quotation as any).meteringStatus,
    meteringApprovedAt: quotation.meteringApprovedAt,
    mcoAt: quotation.mcoAt,
    completionAt: quotation.completionAt,
    meterInstallationPendingAt: (quotation as any).meterInstallationPendingAt,
    meteringWccAfterDiscom: (quotation as any).meteringWccAfterDiscom,
    meteringWccAfterDiscomAt: (quotation as any).meteringWccAfterDiscomAt
  });
  // After retrieve-from-metering, echo empty metering (never installer_approved on metering_*).
  const meteringCleared = !(quotation as any).meteringStatus;
  res.json({
    success: true,
    data: {
      id: quotation.id,
      status: quotation.status,
      ...meteringFields,
      ...(meteringCleared
        ? {
            meteringStatus: null,
            metering_status: null,
            meteringStage: null,
            metering_stage: null
          }
        : {}),
      ...serializeInstallationReleaseFields(row),
      installerApprovedAt: quotation.installerApprovedAt || null,
      installer_approved_at: quotation.installerApprovedAt || null,
      ...installationPartialApiFields({
        installationStatus: quotation.installationStatus,
        installationPartialApproved: (quotation as any).installationPartialApproved,
        installationPartialApprovedAt: (quotation as any).installationPartialApprovedAt
      }),
      updatedAt: quotation.updatedAt
    }
  });
};

/** §17 — Admin / metering / installer may update WCC flag (Admin Banking uses banking access separately). */
const hasMeteringDualTrackAccess = (req: Request): boolean => {
  if (hasAdminQuotationAccess(req)) return true;
  const role = req.user?.role;
  if (!role) return false;
  return (
    role === 'metering' ||
    role === 'meter' ||
    role === 'metering-team' ||
    role === 'mco' ||
    role === 'installer' ||
    isInstallationTeamJwtRole(role)
  );
};

const userAccessLikeFromReq = (req: Request) => ({
  role: req.user?.role ?? req.dealer?.role,
  access: (req.user as any)?.access ?? (req.dealer as any)?.access,
  permissions: (req.user as any)?.permissions ?? (req.dealer as any)?.permissions,
  username: req.user?.username ?? req.dealer?.username
});

/** Admin Banking tab — access contains `banking` (or admin panel). */
const hasBankingAccess = (req: Request): boolean =>
  hasAdminPanelAccess(req) || canAccessSection(userAccessLikeFromReq(req), 'banking');

/** Bank-process PATCH: metering dual-track OR banking grant. */
const canSubmitBankProcess = (req: Request): boolean =>
  hasMeteringDualTrackAccess(req) || hasBankingAccess(req);

/**
 * Admin Send to Metering — allowed from statuses.
 * Jul 2026: include pending_installer / installer_in_progress so Admin → Quotations → All
 * "Send to Metering" works while OPS is still Pending Installer (see BACKEND_SEND_TO_METERING.ts).
 * installer_partial_approved stays blocked (Complete & Mark as Approved first).
 * Metering is written to meteringStatus only — installation_status is untouched.
 */
/** Frontend always sends these on Admin Metering handoff (lib/api.ts → sendQuotationToMetering). */

/**
 * Remaining = subtotal − discountAmount − bankFees − SUM(phase.paidAmount).
 * Matches Accounts / Dealer Payments (§CI / FE §76). Not amountAfterSubsidy.
 */
const remainingAgainstSubtotal = (
  subtotalOrBase: number | null | undefined,
  totalPaid: number,
  discountAmount: number | null | undefined = 0,
  bankFees: number | null | undefined = 0
): number => {
  const base = Number(subtotalOrBase) || 0;
  const discount = Math.max(0, Number(discountAmount) || 0);
  const fees = Math.max(0, Number(bankFees) || 0);
  const paid = Number(totalPaid);
  const safePaid = isNaN(paid) ? 0 : paid;
  return Math.max(0, base - discount - fees - safePaid);
};

const resolveDealerIdForInventoryUser = async (userId: string, username?: string): Promise<string | null> => {
  const candidate = (username || '').trim();
  const orClauses: any[] = [];
  if (candidate) {
    orClauses.push({ username: candidate });
    if (candidate.includes('@')) {
      orClauses.push({ email: candidate });
    }
    if (/^\d+$/.test(candidate)) {
      orClauses.push({ mobile: candidate });
    }
  }
  orClauses.push({ id: userId });

  const dealer = await Dealer.findOne({
    where: { [Op.or]: orClauses },
    attributes: ['id']
  });
  return dealer ? dealer.id : null;
};

const APPROVAL_PAYMENT_TYPES = ['loan', 'cash', 'mix'] as const;

function normalizeApprovalPaymentType(raw: unknown): 'loan' | 'cash' | 'mix' | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  return (APPROVAL_PAYMENT_TYPES as readonly string[]).includes(v) ? (v as 'loan' | 'cash' | 'mix') : null;
}

/** Non-empty IFSC as typed (trim + strip spaces). Do not enforce ^[A-Z]{4}0[A-Z0-9]{6}$. §DP / FE §111 */
function normalizeIfscValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/\s/g, '');
  return v.length > 0 ? v : null;
}

function normalizeFileLoginStatus(
  raw: unknown
): 'pending_for_login' | 'already_login' | 'login_now' | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase().replace(/[-\s]+/g, '_');
  if (
    v === 'pending_for_login' ||
    v === 'pending_login' ||
    v === 'pendingforlogin' ||
    v === 'pending'
  ) {
    return 'pending_for_login';
  }
  if (v === 'already_login' || v === 'already_logged_in' || v === 'alreadylogin') return 'already_login';
  if (v === 'login_now' || v === 'loginnow') return 'login_now';
  return null;
}

function parseOptionalTimestamp(value: unknown): Date | null {
  if (value === undefined || value === null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// Get all quotations (admin + workflow everyone scope)
export const getAllQuotations = async (req: Request, res: Response): Promise<void> => {
  try {
    const isQuotationAdmin = req.dealer && req.dealer.role === 'admin';
    const isQuotationDealer = req.dealer && req.dealer.role !== 'admin';
    const isInventoryAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'super-admin' || req.user.role === 'super-admin-manager');
    const isInventoryAgent = req.user && (req.user.role === 'agent' || req.user.role === 'account');
    const permCtx = await buildWorkflowPermissionContext(req);
    const accessUser = {
      role: req.user?.role ?? req.dealer?.role,
      access: (req.user as any)?.access ?? (req.dealer as any)?.access,
      username: req.user?.username ?? req.dealer?.username,
      viewerIsAdmin: permCtx.viewerIsAdmin
    };
    const hasFullWorkflowList = canAccessFullAdminQuotationList(
      permCtx.moduleFieldPermissions,
      accessUser
    );
    const hasWorkflowModuleAccess = hasAnyWorkflowModuleAccess(
      permCtx.moduleFieldPermissions,
      accessUser
    );

    // §DN — admin_quotations grant opens Admin Quotations (view-only filter below).
    const hasAdminQuotationsGrant = canAccessSection(accessUser, 'admin_quotations');
    if (
      !isQuotationAdmin &&
      !isInventoryAdmin &&
      !hasFullWorkflowList &&
      !hasWorkflowModuleAccess &&
      !hasAdminPanelAccess(req) &&
      !canAccessSection(accessUser, 'banking') &&
      !hasAdminQuotationsGrant &&
      !isInventoryAgent &&
      !isQuotationDealer
    ) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const preferredModule =
      resolveWorkflowModuleFromOperationalView(String(req.query.operationalView || '')) ||
      resolveWorkflowModuleForInstallationStatus(String(req.query.installationStatus || ''));
    const listScope = resolveWorkflowListScopeFilter(
      permCtx.moduleFieldPermissions,
      accessUser,
      permCtx,
      preferredModule
    );

    const skipDealerScope =
      hasFullWorkflowList ||
      isQuotationAdmin ||
      isInventoryAdmin ||
      hasAdminPanelAccess(req) ||
      listScope.kind === 'everyone' ||
      listScope.kind === 'dealerIds' ||
      listScope.kind === 'office' ||
      listScope.kind === 'self';

    await expireInstallationHolds();
    const page = parseInt(req.query.page as string) || 1;
    const limitParam = req.query.limit as string | undefined;
    const wantsReleasedInstallerList = isReleasedToInstallerListQuery(req.query as Record<string, unknown>);
    const scope = String(req.query.scope || '').toLowerCase();
    const status = req.query.status as string;
    const installationStatusQuery = req.query.installationStatus as string;
    const operationalView = String(req.query.operationalView || '').toLowerCase();
    // §7.4 — always bound list pages (never unbounded all-time serialization).
    // Meter/Installer/Baldev operational views need a high default so Meter Process
    // chip counts + tab rows survive hard refresh (FE often omits limit).
    const limit = limitParam
      ? Math.min(parseInt(limitParam, 10) || 20, 1000)
      : wantsReleasedInstallerList ||
          operationalView === 'metering' ||
          operationalView === 'installer' ||
          operationalView === 'baldev'
        ? 1000
        : 100;
    const offset = (page - 1) * limit;
    const dealerId = req.query.dealerId as string;
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;
    const search = String(req.query.search || req.query.q || '').trim();
    // §86 / §CQ — honor FE includeMedia=false (do not force media for operational views).
    const { includeMedia, includeVisits } = listQueryFromReq(req);

    const where: any = {};

    const statusNorm = String(status || '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const includePendingRaw = String(
      req.query.includePending ?? req.query.include_pending ?? ''
    )
      .trim()
      .toLowerCase();
    const includePending =
      includePendingRaw === 'true' ||
      includePendingRaw === '1' ||
      includePendingRaw === 'yes' ||
      includePendingRaw === 'all';
    /** Admin Quotations “All”: approved/completed OR file-login pending (not unapproved Pending). */
    const approvedOrPendingLogin =
      statusNorm === 'approved_or_pending_login' ||
      statusNorm === 'approved_and_pending_login' ||
      statusNorm === 'approved_pending_login';

    const isFullQuotationAdmin =
      Boolean(isQuotationAdmin) ||
      Boolean(isInventoryAdmin) ||
      canAccessSection(accessUser, 'admin');

    if (status && scope !== 'installer_queue' && !approvedOrPendingLogin) {
      where.status = status;
    }
    if (dealerId) where.dealerId = dealerId;
    if (installationStatusQuery) {
      const statuses = installationStatusQuery
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (statuses.length > 1) {
        where.installationStatus = { [Op.in]: statuses };
      } else if (statuses.length === 1) {
        where.installationStatus = statuses[0];
      }
    }

    const installerForwardStates = [...INSTALLER_RELEASE_STATUSES];
    const meteringStates = [
      'pending_metering',
      'metering_in_progress',
      'metering_approved',
      METER_INSTALLATION_PENDING_STATUS,
      'mco'
    ];
    const baldevStates = ['installer_approved', 'pending_baldev', 'baldev_approved', 'completed'];

    // View-only Quotations (e.g. Baldev / admin_quotations without Admin): do not return
    // unapproved Pending rows. Full Admin keeps the Pending approve queue unless they ask
    // for approved_or_pending_login.
    const applyApprovedOrPendingLogin =
      approvedOrPendingLogin ||
      (!status &&
        !operationalView &&
        scope !== 'installer_queue' &&
        !wantsReleasedInstallerList &&
        !includePending &&
        !isFullQuotationAdmin);
    if (applyApprovedOrPendingLogin) {
      where[Op.and] = [
        ...(where[Op.and] || []),
        {
          [Op.or]: [
            { status: { [Op.in]: ['approved', 'completed'] } },
            { fileLoginStatus: 'pending_for_login' }
          ]
        }
      ];
    }

    if (operationalView === 'installer' || (wantsReleasedInstallerList && scope !== 'installer_queue')) {
      where.status = 'approved';
      where[Op.and] = [
        ...(where[Op.and] || []),
        buildReleasedToInstallerWhere()
      ];
    } else if (operationalView === 'metering') {
      where.status = 'approved';
      where[Op.and] = [
        ...(where[Op.and] || []),
        {
          [Op.or]: [
            { meteringStatus: { [Op.in]: meteringStates } },
            { installationStatus: { [Op.in]: meteringStates } },
            { installationReadyForInstaller: true }
          ]
        }
      ];
    } else if (operationalView === 'baldev') {
      where[Op.and] = [
        ...(where[Op.and] || []),
        { installationStatus: { [Op.in]: baldevStates } }
      ];
    }

    if (scope === 'installer_queue') {
      const installerStatusRaw = String(status || '').trim().toLowerCase();
      let installerStatuses: string[] = installerForwardStates;
      if (installerStatusRaw === 'pending_installer') {
        installerStatuses = ['pending_installer'];
      } else if (installerStatusRaw === 'approved') {
        installerStatuses = [...INSTALLER_APPROVED_QUEUE_STATUSES];
      } else if (installerStatusRaw) {
        installerStatuses = installerStatusRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }

      where.status = 'approved';
      const installerStatusClause =
        installerStatuses.length > 1
          ? { installationStatus: { [Op.in]: installerStatuses } }
          : { installationStatus: installerStatuses[0] };
      where[Op.and] = [
        ...(where[Op.and] || []),
        buildReleasedToInstallerWhere(),
        installerStatusClause
      ];
    }

    if (listScope.kind === 'none') {
      res.json({
        success: true,
        data: {
          quotations: [],
          pagination: { page, limit, total: 0, totalPages: 0 }
        }
      });
      return;
    }
    if (listScope.kind === 'dealerIds') {
      where.dealerId = { [Op.in]: listScope.dealerIds };
    } else if (listScope.kind === 'office') {
      where.officeLocation = listScope.officeLocation;
    } else if (listScope.kind === 'self') {
      where.dealerId = listScope.dealerId;
    } else if (isQuotationDealer && req.dealer && !skipDealerScope) {
      where.dealerId = req.dealer.id;
    } else if (isInventoryAgent && req.user && !skipDealerScope) {
      const mappedDealerId = await resolveDealerIdForInventoryUser(req.user.id, req.user.username);
      if (!mappedDealerId) {
        res.json({
          success: true,
          data: {
            quotations: [],
            pagination: {
              page,
              limit,
              total: 0,
              totalPages: 0
            }
          }
        });
        return;
      }
      where.dealerId = mappedDealerId;
    }

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt[Op.gte] = new Date(startDate);
      if (endDate) where.createdAt[Op.lte] = new Date(endDate);
    }

    if (search) {
      where[Op.and] = [
        ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
        {
          [Op.or]: [
            { id: { [Op.iLike]: `%${search}%` } },
            Sequelize.where(Sequelize.col('customer.firstName'), { [Op.iLike]: `%${search}%` }),
            Sequelize.where(Sequelize.col('customer.lastName'), { [Op.iLike]: `%${search}%` }),
            Sequelize.where(Sequelize.col('customer.mobile'), { [Op.iLike]: `%${search}%` }),
            Sequelize.where(Sequelize.col('customer.email'), { [Op.iLike]: `%${search}%` }),
            Sequelize.where(Sequelize.col('dealer.firstName'), { [Op.iLike]: `%${search}%` }),
            Sequelize.where(Sequelize.col('dealer.lastName'), { [Op.iLike]: `%${search}%` })
          ]
        }
      ];
    }

    const cities = parseCityFilter(req.query as Record<string, unknown>);

    const quotations = await Quotation.findAndCountAll({
      where,
      include: [
        {
          model: Dealer,
          as: 'dealer',
          attributes: ['id', 'firstName', 'lastName', 'email', 'mobile', 'username', 'role']
        },
        {
          model: Customer,
          as: 'customer',
          required: cities.length > 0,
          attributes: [
            'id',
            'firstName',
            'lastName',
            'mobile',
            'email',
            'streetAddress',
            'city',
            'state',
            'pincode'
          ],
          ...(cities.length ? { where: cityInFilterWhere(cities, 'city') } : {})
        },
        {
          model: QuotationProduct,
          as: 'products',
          required: false
        }
      ],
      limit,
      offset,
      order: wantsReleasedInstallerList
        ? [['installationReleasedAt', 'DESC'], ['approvedAt', 'DESC'], ['createdAt', 'DESC']]
        : [['createdAt', 'DESC']]
    });
    const quotationIds = quotations.rows.map((q: any) => String(q.id));
    const [
      phaseRows,
      installationDocMap,
      quotationDocRows,
      visitRows,
      customPanelRows
    ] = await Promise.all([
      quotationIds.length
        ? QuotationPaymentPhase.findAll({
            where: { quotationId: { [Op.in]: quotationIds } },
            order: [['quotationId', 'ASC'], ['phaseNumber', 'ASC']]
          })
        : Promise.resolve([]),
      includeMedia
        ? batchLoadInstallationDocsByQuotationId(quotationIds)
        : Promise.resolve(new Map<string, any[]>()),
      includeMedia && quotationIds.length
        ? QuotationDocument.findAll({
            where: { quotationId: { [Op.in]: quotationIds } },
            attributes: [
              'quotationId',
              'customerFinalBillFile',
              'panelWarrantyFile',
              'inverterWarrantyFile',
              'workCompletionWarrantyFile'
            ]
          })
        : Promise.resolve([]),
      // Location-only visit fetch when visits omitted but Address column still needed.
      (includeMedia || includeVisits) && quotationIds.length
        ? Visit.findAll({
            where: { quotationId: { [Op.in]: quotationIds } },
            attributes: ['quotationId', 'location', 'visitDate', 'visitTime'],
            order: [
              ['visitDate', 'ASC'],
              ['visitTime', 'ASC']
            ]
          })
        : Promise.resolve([]),
      quotationIds.length
        ? CustomPanel.findAll({
            where: { quotationId: { [Op.in]: quotationIds } }
          })
        : Promise.resolve([])
    ]);
    const customPanelsByQuotationId = new Map<string, any[]>();
    for (const panel of customPanelRows as any[]) {
      const qid = String(panel.quotationId);
      if (!customPanelsByQuotationId.has(qid)) customPanelsByQuotationId.set(qid, []);
      customPanelsByQuotationId.get(qid)!.push(panel);
    }
    const finalConfirmationByQuotationId = includeMedia
      ? await buildFinalConfirmationApiFieldsMany(quotationDocRows as any[])
      : new Map<string, Record<string, unknown>>();
    const visitLocationByQuotationId = buildPrimaryVisitLocationByQuotationId(
      visitRows.map((v) =>
        typeof (v as any).toJSON === 'function' ? (v as any).toJSON() : v
      )
    );

    // §CQ lean lists: skip OTP timeline when includeMedia=false.
    // §DO — always load PI URLs on approved lists (Uploaded tab / includeMedia=true).
    // Keep site-addition / dealer-office-other (Accounts Expenses + cost of site).
    const needListOtp = includeMedia;
    const needListPi =
      includeMedia ||
      String(status || '')
        .trim()
        .toLowerCase() === 'approved';
    const [stepOtpByQuotationId, piByQuotationId, siteAdditionByQuotationId, dealerOfficeOtherByQuotationId] = await Promise.all([
      needListOtp ? loadStepOtpVerificationsMap(quotationIds) : Promise.resolve(new Map()),
      needListPi ? loadPiUploadFieldsMap(quotationIds) : Promise.resolve(new Map()),
      loadSiteAdditionFieldsMap(quotationIds),
      loadDealerOfficeOtherExpenseFieldsMap(quotationIds)
    ]);

    const phaseMap = new Map<string, any[]>();
    for (const phase of phaseRows as any[]) {
      const qid = String(phase.quotationId);
      if (!phaseMap.has(qid)) phaseMap.set(qid, []);
      phaseMap.get(qid)!.push({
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

    const meterRefByQuotationId = new Map<string, { ref: string | null; name: string | null }>();
    for (const q of quotations.rows) {
      const rawInstallationDocs = includeMedia
        ? installationDocMap.get(String((q as any).id)) || []
        : [];
      const latestMeterDoc = includeMedia
        ? getLatestMeterDocMeta(rawInstallationDocs)
        : { name: null as string | null, storedRef: null as string | null };
      const storedRef =
        resolveMeterStoredRef(
          (q as any).meterDocumentImageUrl,
          includeMedia ? rawInstallationDocs : []
        ) || ((q as any).meterDocumentImageUrl as string | null) || null;
      meterRefByQuotationId.set(String((q as any).id), {
        ref: typeof storedRef === 'string' && storedRef.trim() ? storedRef.trim() : null,
        name: latestMeterDoc.name
      });
    }
    // §CQ — skip meter S3 when lean list; keep for metering ops + includeMedia (§AF).
    const needMeterUrls =
      includeMedia ||
      operationalView === 'metering' ||
      String(installationStatusQuery || '')
        .toLowerCase()
        .includes('meter');
    const meterUrlMap = needMeterUrls
      ? await resolveBrowsableMediaUrlMap(
          [...meterRefByQuotationId.values()].map((entry) => entry.ref),
          METER_DOC_PRESIGN_TTL_SECONDS
        )
      : new Map<string, string>();

    res.json({
      success: true,
      data: {
        quotations: await Promise.all(quotations.rows.map(async (q) => {
          const qAny = q as any;
          const phases = phaseMap.get(String(q.id)) || qAny.paymentPhases || [];
          const remainingBaseSubtotal = pickQuotationSubtotalForPayments(
            (typeof qAny.get === 'function'
              ? (qAny.get({ plain: true }) as Record<string, unknown>)
              : (q as unknown as Record<string, unknown>))
          );
          const totalPaidForRemaining = sumPhasePaidAmounts(phases);
          const discountAmt = Number((q as any).discountAmount || 0);
          const bankFeesAmt = readBankFeesFromRow(q as any);
          const settlementAmt = Number((q as any).finalSettlementAmount);
          const settled =
            !!(q as any).finalSettlementApplied ||
            (Number.isFinite(settlementAmt) && settlementAmt > 0);
          let remainingAmount = settled
            ? 0
            : remainingAgainstSubtotal(
                remainingBaseSubtotal,
                totalPaidForRemaining,
                discountAmt,
                bankFeesAmt
              );
          let paymentStatusOut = q.paymentStatus;
          if (settled) {
            remainingAmount = 0;
            paymentStatusOut = 'completed';
          } else if (remainingAmount > 0.01) {
            paymentStatusOut = totalPaidForRemaining <= 0.01 ? 'pending' : 'partial';
          } else if (
            q.paymentStatus === 'completed' ||
            totalPaidForRemaining > 0.01 ||
            bankFeesAmt > 0.01
          ) {
            remainingAmount = 0;
            paymentStatusOut = 'completed';
          } else {
            remainingAmount = 0;
          }
          const row =
            typeof qAny.get === 'function'
              ? (qAny.get({ plain: true }) as Record<string, unknown>)
              : (q as unknown as Record<string, unknown>);
          const rawInstallationDocs = includeMedia
            ? installationDocMap.get(String(q.id)) || []
            : [];
          const installationPayload = includeMedia
            ? await mapInstallationDocumentsForApi(rawInstallationDocs, String(q.id))
            : {
                documents: {},
                installationDocuments: {},
                installationPhotoUrls: [] as string[],
                siteCompletionImages: [] as any[],
                installationFieldUrls: {}
              };
          const meterMeta = meterRefByQuotationId.get(String(q.id)) || {
            ref: null as string | null,
            name: null as string | null
          };
          // §AF — always echo browsable meter document URLs on admin list (not gated on includeMedia).
          const meterDocumentFields = buildMeterDocumentApiFieldsFromResolved(
            meterMeta.ref,
            meterMeta.ref ? meterUrlMap.get(meterMeta.ref) ?? null : null,
            meterMeta.name
          );
          const productListFields = quotationProductEnrichmentFields(
            qAny.products,
            customPanelsByQuotationId.get(String(q.id)) || [],
            q.systemType,
            (q as any).systemKw ?? row.system_kw
          );
          const amountFields = quotationAmountApiFields(row);
          const filePaymentType = String(
            (q as any).filePaymentType ?? (q as any).file_payment_type ?? ''
          ).trim();
          const loanCashFields = deriveLoanCashAmountFields(
            filePaymentType || (q as any).paymentType,
            amountFields.subtotal,
            phases,
            {
              loanAmount: (q as any).loanAmount,
              cashAmount: (q as any).cashAmount,
              loan_amount: (q as any).loan_amount,
              cash_amount: (q as any).cash_amount
            }
          );
          const effectiveLoanAmount =
            loanCashFields.loanAmount ??
            parseInrAmount((q as any).loanAmount ?? (q as any).loan_amount);
          const effectiveCashAmount =
            loanCashFields.cashAmount ??
            parseInrAmount((q as any).cashAmount ?? (q as any).cash_amount);
          const listRow = {
            id: q.id,
            dealerId: q.dealerId,
            dealer_id: q.dealerId,
            division: (q as any).officeLocation ?? null,
            dealer: qAny.dealer ? {
              id: qAny.dealer.id,
              firstName: qAny.dealer.firstName,
              lastName: qAny.dealer.lastName,
              email: qAny.dealer.email ?? null,
              mobile: qAny.dealer.mobile ?? null,
              phone: qAny.dealer.mobile ?? null,
              username: qAny.dealer.username ?? null,
              role: qAny.dealer.role ?? null
            } : null,
            ...buildAdminListCustomerFields(qAny.customer),
            ...adminQuotationLocationApiFields(
              visitLocationByQuotationId.get(String(q.id)),
              qAny.customer
            ),
            ...productListFields,
            systemType: q.systemType,
            ...quotationPaymentApiFields(row),
            ...quotationAdminMetadataFields(row),
            ...stepOtpVerificationApiFields(stepOtpByQuotationId.get(String(q.id))),
            ...(piByQuotationId.get(String(q.id)) || piUploadApiFields([])),
            ...piMarkedUploadedApiFields(row as Record<string, unknown>),
            ...(siteAdditionByQuotationId.get(String(q.id)) || buildSiteAdditionApiFields({})),
            ...(dealerOfficeOtherByQuotationId.get(String(q.id)) || buildDealerOfficeOtherExpenseApiFields(null)),
            ...amountFields,
            ...adminQuotationPricingNestedFields(amountFields),
            ...loanCashFields,
            ...serializeSideRemainingApiFields({
              loanAmount: effectiveLoanAmount,
              cashAmount: effectiveCashAmount,
              bankFees: bankFeesAmt,
              phases
            }),
            ...adminQuotationStatusUpdatedAtFields({
              updatedAt: (q as any).updatedAt,
              meteringActionAt: (q as any).meteringActionAt,
              meteringApprovedAt: (q as any).meteringApprovedAt,
              installerApprovedAt: (q as any).installerApprovedAt,
              approvedAt: (q as any).approvedAt,
              mcoAt: (q as any).mcoAt
            }),
            paymentStatus: paymentStatusOut || null,
            paidAmount: echoAccountsPaidAmount(phases, q.paidAmount),
            paid_amount: echoAccountsPaidAmount(phases, q.paidAmount),
            remaining: remainingAmount,
            remainingAmount,
            remaining_amount: remainingAmount,
            installments: phases,
            paymentPhases: phases,
            payment_phases: phases,
            status: q.status,
            ...serializeInstallationReleaseFields(row),
            approvedAt: (q as any).approvedAt || null,
            installerApprovedAt: (q as any).installerApprovedAt || null,
            installer_approved_at: (q as any).installerApprovedAt || null,
            ...installationPartialApiFields({
              installationStatus: (q as any).installationStatus || 'pending_installer',
              installationPartialApproved: (q as any).installationPartialApproved,
              installationPartialApprovedAt: (q as any).installationPartialApprovedAt
            }),
            ...meteringWorkflowApiFields({
              installationStatus: (q as any).installationStatus || 'pending_installer',
              meteringStatus: (q as any).meteringStatus,
              meteringApprovedAt: (q as any).meteringApprovedAt,
              mcoAt: (q as any).mcoAt,
              completionAt: (q as any).completionAt,
              meterInstallationPendingAt: (q as any).meterInstallationPendingAt,
              meteringWccAfterDiscom: (q as any).meteringWccAfterDiscom,
              meteringWccAfterDiscomAt: (q as any).meteringWccAfterDiscomAt
            }),
            ...customerJourneyWorkflowApiFields({
              status: q.status,
              installationStatus: (q as any).installationStatus || 'pending_installer',
              meteringStatus: (q as any).meteringStatus,
              completionAt: (q as any).completionAt,
              statusApprovedAt: (q as any).statusApprovedAt,
              approvedAt: (q as any).approvedAt
            }),
            ...paymentExcelJourneyApiFields({
              ...(typeof (q as any).get === 'function'
                ? ((q as any).get({ plain: true }) as Record<string, unknown>)
                : ((q as unknown) as Record<string, unknown>)),
              installationStatus: (q as any).installationStatus || 'pending_installer',
              meteringWccAfterDiscom: (q as any).meteringWccAfterDiscom,
              installationPartialApproved: (q as any).installationPartialApproved,
              installerApprovedAt: (q as any).installerApprovedAt
            }),
            dealerName: qAny.dealer
              ? `${qAny.dealer.firstName || ''} ${qAny.dealer.lastName || ''}`.trim() || null
              : null,
            dealer_name: qAny.dealer
              ? `${qAny.dealer.firstName || ''} ${qAny.dealer.lastName || ''}`.trim() || null
              : null,
            dealerMobile: qAny.dealer?.mobile ?? null,
            dealer_mobile: qAny.dealer?.mobile ?? null,
            ...meteringDetailsEchoFields({
              meteringRemarks: (q as any).meteringRemarks,
              meteringAuthorizedRepresentative: (q as any).meteringAuthorizedRepresentative,
              discomName: (q as any).discomName,
              discomLocation: (q as any).discomLocation,
              loanStatus: (q as any).loanStatus,
              cashStatus: (q as any).cashStatus
            }),
            ...(includeMedia
              ? await buildMeterInstallationPendingPhotoApiFields({
                  meterInstallationPhotoUrl: (q as any).meterInstallationPhotoUrl,
                  meterInstallationPhotoName: (q as any).meterInstallationPhotoName,
                  plantLivePhotoUrl: (q as any).plantLivePhotoUrl,
                  plantLivePhotoName: (q as any).plantLivePhotoName
                })
              : {}),
            meterType: (q as any).meterType || null,
            meterNo: (q as any).meterNo || null,
            solarMeterNo: (q as any).solarMeterNo || null,
            netMeterNo: (q as any).netMeterNo || null,
            ...meterDocumentFields,
            ...(includeMedia ? finalConfirmationByQuotationId.get(String(q.id)) || {} : {}),
            ...(includeMedia
              ? {
                  documents: {
                    ...(finalConfirmationByQuotationId.get(String(q.id)) || {}),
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
            ...quotationProposalDateApiFields(q),
            ...quotationCallingLeadApiFields(row)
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
          totalPages: Math.max(1, Math.ceil(quotations.count / limit)),
          hasNext: page < Math.ceil(quotations.count / limit),
          hasPrev: page > 1
        }
      }
    });
  } catch (error) {
    const errMessage = error instanceof Error ? error.message : String(error);
    logError('Get all quotations error', error, { message: errMessage });
    res.status(500).json({
      success: false,
      error: {
        code: 'SYS_001',
        message: 'Internal server error',
        ...(process.env.NODE_ENV === 'development' ? { detail: errMessage } : {})
      }
    });
  }
};

// Update quotation status (admin) — see BACKEND_ADMIN_QUOTATION_STATUS.ts
export const updateQuotationStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.dealer && !req.user) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'Authentication required' }
      });
      return;
    }
    if (!(await hasAdminQuotationsAccess(req, 'write'))) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const { quotationId } = req.params;
    if (!quotationId) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Quotation ID required' }
      });
      return;
    }

    const body = req.body as {
      status: 'pending' | 'approved' | 'rejected' | 'completed';
      statusApprovedAt?: string;
      status_approved_at?: string;
      approvedAt?: string;
      approved_at?: string;
      paymentType?: 'loan' | 'cash' | 'mix';
      paymentMode?: 'loan' | 'cash' | 'mix';
      loanAmount?: number | string;
      loan_amount?: number | string;
      cashAmount?: number | string;
      cash_amount?: number | string;
      proposal?: number | string;
      proposalAmount?: number | string;
      proposal_amount?: number | string;
      bankName?: string;
      bankIfsc?: string;
      bank_ifsc?: string;
      subsidyChequeDetails?: string;
      subsidy_cheque_details?: string;
      approvalOtpRecipient?: string;
      approval_otp_recipient?: string;
      otpRecipient?: string;
      otp_recipient?: string;
      otpVerifiedBy?: string;
      otp_verified_by?: string;
      approvedByOtp?: string;
      approved_by_otp?: string;
    };
    const statusRaw = body.status;
    const allowed = ['pending', 'approved', 'rejected', 'completed'] as const;
    if (!allowed.includes(statusRaw as (typeof allowed)[number])) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_002', message: `status must be one of: ${allowed.join(', ')}` }
      });
      return;
    }

    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }
    if (!(await hasAdminQuotationsAccess(req, 'write', quotation))) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const plainBefore = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    const prevHistory = readStatusHistoryFromRow(plainBefore);
    const at = new Date().toISOString();
    const manualApprovedAt =
      parseOptionalTimestamp(
        body.statusApprovedAt ??
        body.status_approved_at ??
        body.approvedAt ??
        body.approved_at
      );

    // OTP verifier (Kamlesh / Sunil / HR) — Status timeline. Prefer body, else last verify on quotation.
    const otpRecipientRaw =
      body.approvalOtpRecipient ??
      body.approval_otp_recipient ??
      body.otpRecipient ??
      body.otp_recipient ??
      body.otpVerifiedBy ??
      body.otp_verified_by ??
      body.approvedByOtp ??
      body.approved_by_otp ??
      plainBefore.approvalOtpVerifiedBy ??
      plainBefore.approval_otp_verified_by;
    const historyEntry: Record<string, unknown> = { status: statusRaw, at };
    if (statusRaw === 'approved' && otpRecipientRaw != null && String(otpRecipientRaw).trim()) {
      const recipientKey = normalizeRecipient(otpRecipientRaw);
      const recipient = APPROVAL_OTP_RECIPIENTS[recipientKey];
      historyEntry.by = recipientKey;
      historyEntry.byLabel = approvalOtpRecipientLabel(recipientKey);
      historyEntry.otpRecipient = recipientKey;
      historyEntry.otpMobile = recipient.mobileNumber;
    }

    const updateData: Record<string, unknown> = {
      status: statusRaw,
      statusHistory: [...prevHistory, historyEntry]
    };
    if (statusRaw === 'approved') {
      // Clear one-shot verify stash after recording on history
      updateData.approvalOtpVerifiedBy = null;
      updateData.approvalOtpVerifiedAt = null;
    }

    if (statusRaw === 'approved') {
      const paymentTypeResolved =
        normalizeApprovalPaymentType(body.paymentType) ?? normalizeApprovalPaymentType(body.paymentMode);
      if (!paymentTypeResolved) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_003',
            message: 'paymentType or paymentMode required (loan, cash, mix)'
          }
        });
        return;
      }

      updateData.paymentMode = paymentTypeResolved;
      updateData.paymentType = paymentTypeResolved;
      updateData.filePaymentType = paymentTypeResolved;
      updateData.statusApprovedAt = manualApprovedAt || new Date();

      const amountResult = resolveApproveLoanCashAmounts({
        paymentType: paymentTypeResolved,
        loanAmountRaw: body.loanAmount ?? body.loan_amount,
        cashAmountRaw: body.cashAmount ?? body.cash_amount,
        quotationSubtotal: pickQuotationSubtotalForPayments(
          quotation.get({ plain: true }) as unknown as Record<string, unknown>
        )
      });
      if (!amountResult.ok) {
        res.status(400).json({
          success: false,
          error: { code: amountResult.code, message: amountResult.message }
        });
        return;
      }
      updateData.loanAmount = amountResult.loanAmount;
      updateData.cashAmount = amountResult.cashAmount;

      const proposalResult = resolveApproveProposalAmount({
        paymentType: paymentTypeResolved,
        proposalRaw: pickApproveProposalRaw(body as unknown as Record<string, unknown>),
        quotationSubtotal: pickQuotationSubtotalForPayments(
          quotation.get({ plain: true }) as unknown as Record<string, unknown>
        )
      });
      if (!proposalResult.ok) {
        res.status(400).json({
          success: false,
          error: { code: proposalResult.code, message: proposalResult.message }
        });
        return;
      }
      updateData.proposal = proposalResult.proposal;

      if (paymentTypeResolved === 'loan' || paymentTypeResolved === 'mix') {
        const bankName = typeof body.bankName === 'string' ? body.bankName.trim() : '';
        const ifsc = normalizeIfscValue(body.bankIfsc ?? body.bank_ifsc);
        if (!bankName) {
          res.status(400).json({
            success: false,
            error: { code: 'VAL_004', message: 'bankName required for loan/mix' }
          });
          return;
        }
        if (!ifsc) {
          res.status(400).json({
            success: false,
            error: { code: 'VAL_005', message: 'bankIfsc required for loan/mix' }
          });
          return;
        }
        updateData.bankName = bankName;
        updateData.bankIfsc = ifsc;
      } else {
        updateData.bankName = null;
        updateData.bankIfsc = null;
      }

      const subsidyRaw =
        typeof body.subsidyChequeDetails === 'string'
          ? body.subsidyChequeDetails.trim()
          : typeof body.subsidy_cheque_details === 'string'
            ? body.subsidy_cheque_details.trim()
            : '';
      if (paymentTypeResolved === 'loan') {
        updateData.subsidyChequeDetails = null;
      } else if (paymentTypeResolved === 'cash' || paymentTypeResolved === 'mix') {
        updateData.subsidyChequeDetails = subsidyRaw || null;
      }

      updateData.installationStatus = 'pending_installer';
      updateData.approvedAt = manualApprovedAt || new Date();
    } else if (statusRaw === 'rejected') {
      updateData.bankName = null;
      updateData.bankIfsc = null;
      updateData.paymentMode = null;
      updateData.paymentType = null;
      updateData.loanAmount = null;
      updateData.cashAmount = null;
      updateData.proposal = null;
      updateData.subsidyChequeDetails = null;
      updateData.subsidyCheques = [];
      updateData.remainingAmount = null;
    }

    await quotation.update(updateData);
    if (statusRaw === 'approved') {
      try {
        await persistQuotationSystemKw(quotationId, quotation.systemType);
      } catch (persistErr) {
        logError('Persist system_kw on approve failed (non-fatal)', persistErr, { quotationId });
      }
      try {
        const ledgerPatch: Record<string, unknown> = {
          proposal: updateData.proposal,
          updatedBy: req.dealer?.id || req.user?.id || null
        };
        if (updateData.loanAmount != null) ledgerPatch.loanAmount = updateData.loanAmount;
        const defaults: Record<string, unknown> = {
          quotationId: quotation.id,
          ...ledgerPatch
        };
        if (quotation.dealerId) {
          const insideVendor = await Subvendor.findOne({
            where: { kind: 'office_inside', dealerId: quotation.dealerId },
            attributes: ['id']
          });
          if (insideVendor) defaults.vendorId = insideVendor.id;
        }
        const [row] = await SubvendorLedger.findOrCreate({
          where: { quotationId: quotation.id },
          defaults: defaults as any
        });
        await row.update(ledgerPatch as any);
      } catch (ledgerErr) {
        logError('Upsert subvendor ledger proposal on approve failed (non-fatal)', ledgerErr, {
          quotationId
        });
      }
    }
    await quotation.reload();

    const rowAfter = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    res.json({
      success: true,
      data: {
        id: quotationId,
        status: quotation.status,
        ...quotationPaymentApiFields(rowAfter),
        ...quotationAdminMetadataFields(rowAfter)
      }
    });

    // Send email after responding so approve API is not blocked by Puppeteer/Gmail
    if (statusRaw === 'approved') {
      void sendQuotationApprovalEmail({ quotationId: quotation.id })
        .then((mailResult) => {
          logInfo('Quotation approval email sent', {
            quotationId,
            to: mailResult.to
          });
        })
        .catch((mailErr) => {
          logError('Quotation approval email failed (non-fatal)', mailErr, { quotationId });
        });
    }

    logInfo('Quotation status updated by admin', {
      quotationId: quotation.id,
      adminId: req.dealer?.id || req.user?.id,
      status: quotation.status,
      paymentMode: quotation.paymentMode,
      bankName: quotation.bankName ?? null,
      bankIfsc: quotation.bankIfsc ?? null,
      statusApprovedAt: quotation.statusApprovedAt,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logError('Update quotation status error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal error' }
    });
  }
};

export const updateQuotationInstallationStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    if (!quotationId) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Quotation ID required' }
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const pickStatus = (...keys: string[]): string | null => {
      for (const key of keys) {
        const v = body[key];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      return null;
    };
    const requested =
      pickStatus('installationStatus', 'installation_status') ||
      pickStatus('meteringStatus', 'metering_status', 'status') ||
      null;
    const wccAfterDiscomFlag = parseMeteringWccAfterDiscomFlag(body);

    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    // Dedicated retrieve — clear metering_status; never copy installer_approved onto metering.
    // SPA may hit installation-status / metering-handoff with retrieveFromMetering: true.
    if (isRetrieveFromMeteringRequest(body)) {
      if (!hasAdminQuotationAccess(req)) {
        res.status(403).json({
          success: false,
          error: { code: 'AUTH_004', message: 'Insufficient permissions. Admin access required.' }
        });
        return;
      }
      try {
        await applyRetrieveFromMetering(quotation, body);
        await respondWorkflowQuotation(quotation, res);
      } catch (error) {
        if (error instanceof RetrieveFromMeteringError) {
          res.status(error.status).json({
            success: false,
            error: { code: error.code, message: error.message }
          });
          return;
        }
        throw error;
      }
      return;
    }

    const workflowModule =
      resolveWorkflowModuleForInstallationStatus(requested) ||
      (wccAfterDiscomFlag !== undefined || hasBankProcessRouteFields(body) ? 'metering' : null);

    if (!hasAdminQuotationAccess(req)) {
      if (!workflowModule) {
        res.status(403).json({
          success: false,
          error: { code: 'AUTH_004', message: 'Insufficient permissions. Admin access required.' }
        });
        return;
      }
      if (!(await enforceWorkflowFieldWriteOrRespond(req, res, workflowModule, quotation))) {
        return;
      }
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

    // §17 SPA fallback: installation-status body with only bank-process fields → bank-process handler
    if (!requested && wccAfterDiscomFlag === undefined && hasBankProcessRouteFields(body)) {
      await updateQuotationBankProcess(req, res);
      return;
    }

    if (!requested && wccAfterDiscomFlag === undefined) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'installationStatus is required' }
      });
      return;
    }

    // §17 Parallel bank track — may accompany a metering stage change; never moves stage itself.
    const bankPatch = buildBankProcessPatch(body, quotation as any);
    if (Object.keys(bankPatch).length > 0) {
      await quotation.update(bankPatch as any);
    }

    const currentStatus = String(quotation.installationStatus || 'pending_installer').trim();
    const now = new Date();

    const respondWithQuotation = async () => {
      await quotation.reload();
      const row = typeof quotation.toJSON === 'function' ? quotation.toJSON() : (quotation as any);
      res.json({
        success: true,
        data: {
          id: quotation.id,
          status: quotation.status,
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
          ...quotationPaymentApiFields(row),
          // Explicit after spreads so revert always clears approved_at for the UI
          installationStatus: quotation.installationStatus || null,
          installation_status: quotation.installationStatus || null,
          meteringStatus: (quotation as any).meteringStatus || null,
          metering_status: (quotation as any).meteringStatus || null,
          installerApprovedAt: quotation.installerApprovedAt || null,
          installer_approved_at: quotation.installerApprovedAt || null,
          ...installationPartialApiFields({
            installationStatus: quotation.installationStatus,
            installationPartialApproved: (quotation as any).installationPartialApproved,
            installationPartialApprovedAt: (quotation as any).installationPartialApprovedAt
          }),
          updatedAt: quotation.updatedAt
        }
      });
    };

    // Flag-only update — auto-promote early/empty → metering_approved then set flag.
    if (!requested && wccAfterDiscomFlag !== undefined) {
      const applied = buildMeteringWccAfterDiscomPatch(quotation as any, wccAfterDiscomFlag, {
        now,
        isPartialApproved: isInstallationPartialApprovedStatus
      });
      if (!applied.ok) {
        res.status(applied.status).json({
          success: false,
          error: {
            code: applied.status === 409 ? 'WF_003' : 'VAL_001',
            message: applied.message,
            details: [{ field: 'meteringWccAfterDiscom', message: applied.message }]
          }
        });
        return;
      }
      const patch: Record<string, unknown> = {
        ...applied.patch,
        ...buildBankProcessPatch(body, quotation as any)
      };
      await quotation.update(patch as any);
      await respondWithQuotation();
      return;
    }

    const nextStatus =
      normalizeMeteringWorkflowStatus(requested) || requested!;

    // §AH — Admin Revert: always allow (incl. leaked pending_metering on installation_status).
    // Write installation_status only; leave metering_status unchanged.
    if (isPendingInstallerStatus(nextStatus)) {
      await quotation.update(installationRevertPatch() as any);
      await respondWithQuotation();
      return;
    }

    // Metering stages → meteringStatus column only (never overwrite installation_status).
    if (isMeteringWorkflowStatus(nextStatus)) {
      const currentMetering =
        resolvePersistedMeteringStatus({
          meteringStatus: (quotation as any).meteringStatus,
          installationStatus: currentStatus
        }) || '';

      if (nextStatus === 'pending_metering') {
        if (currentMetering === 'pending_metering') {
          await respondWithQuotation();
          return;
        }
        const installNorm = normalizeInstallStatus(currentStatus);
        if (isInstallationPartialApprovedStatus(currentStatus)) {
          res.status(400).json({
            success: false,
            error: {
              code: 'VAL_001',
              message: `Cannot send to metering from installation status "${currentStatus}"`,
              details: [
                {
                  field: 'installationStatus',
                  message:
                    'Complete & Mark as Approved first (installer_partial_approved cannot go to metering)'
                }
              ]
            }
          });
          return;
        }
        const tooLate = new Set([
          'metering_approved',
          METER_INSTALLATION_PENDING_STATUS,
          'mco',
          'completed'
        ]);
        if (tooLate.has(currentMetering)) {
          res.status(400).json({
            success: false,
            error: {
              code: 'VAL_001',
              message: `Cannot send to metering from metering status "${currentMetering}"`,
              details: [
                {
                  field: 'meteringStatus',
                  message: 'Quotation is already past Meter Pending'
                }
              ]
            }
          });
          return;
        }
        // Do not require installer_approved — Send to Metering is independent.
        void installNorm;
      }

      if (nextStatus === METER_INSTALLATION_PENDING_STATUS) {
        if (
          currentMetering !== 'metering_approved' &&
          currentMetering !== METER_INSTALLATION_PENDING_STATUS
        ) {
          res.status(400).json({
            success: false,
            error: {
              code: 'VAL_001',
              message: `Cannot move to meter_installation_pending from "${currentMetering || currentStatus}"`,
              details: [
                {
                  field: 'meteringStatus',
                  message: 'Allowed only from metering_approved'
                }
              ]
            }
          });
          return;
        }
      }

      if (nextStatus === 'mco') {
        const allowedToMco = new Set([
          METER_INSTALLATION_PENDING_STATUS,
          'metering_approved'
        ]);
        if (!allowedToMco.has(currentMetering) && currentMetering !== 'mco') {
          res.status(400).json({
            success: false,
            error: {
              code: 'VAL_001',
              message: `Cannot move to mco from "${currentMetering || currentStatus}"`,
              details: [
                {
                  field: 'meteringStatus',
                  message: 'To MCO requires meter_installation_pending (or legacy metering_approved)'
                }
              ]
            }
          });
          return;
        }
      }

      const meteringPatch: Record<string, unknown> = {
        meteringStatus: nextStatus
      };
      // Heal leaked metering value off installation_status when present
      if (isMeteringWorkflowStatus(currentStatus)) {
        meteringPatch.installationStatus = quotation.installerApprovedAt
          ? 'installer_approved'
          : 'pending_installer';
      }

      if (nextStatus === 'pending_metering') {
        meteringPatch.meteringActionAt = now;
        meteringPatch.meteringWccAfterDiscom = false;
        meteringPatch.meteringWccAfterDiscomAt = null;
      }
      if (nextStatus === METER_INSTALLATION_PENDING_STATUS) {
        meteringPatch.meterInstallationPendingAt =
          (quotation as any).meterInstallationPendingAt || now;
        meteringPatch.meteringWccAfterDiscom = false;
        meteringPatch.meteringWccAfterDiscomAt = null;
      }
      if (nextStatus === 'mco') {
        meteringPatch.mcoAt = quotation.mcoAt || now;
        if (!quotation.meteringApprovedAt) {
          meteringPatch.meteringApprovedAt = now;
        }
        meteringPatch.meteringWccAfterDiscom = false;
        meteringPatch.meteringWccAfterDiscomAt = null;
      }
      if (nextStatus === 'metering_approved') {
        meteringPatch.meteringApprovedAt = quotation.meteringApprovedAt || now;
        if (currentMetering === 'pending_metering' || currentMetering === 'metering_in_progress') {
          meteringPatch.meteringWccAfterDiscom = false;
          meteringPatch.meteringWccAfterDiscomAt = null;
        }
      }
      if (
        nextStatus === 'pending_metering' ||
        nextStatus === 'metering_in_progress'
      ) {
        meteringPatch.meteringApprovedAt = null;
        meteringPatch.mcoAt = null;
        meteringPatch.meterInstallationPendingAt = null;
        meteringPatch.meteringWccAfterDiscom = false;
        meteringPatch.meteringWccAfterDiscomAt = null;
      }

      if (wccAfterDiscomFlag !== undefined && nextStatus === 'metering_approved') {
        const applied = buildMeteringWccAfterDiscomPatch(
          {
            ...(quotation as any),
            meteringStatus: 'metering_approved',
            installationStatus: currentStatus
          },
          wccAfterDiscomFlag,
          {
            now,
            isPartialApproved: isInstallationPartialApprovedStatus
          }
        );
        if (!applied.ok) {
          res.status(applied.status).json({
            success: false,
            error: {
              code: applied.status === 409 ? 'WF_003' : 'VAL_001',
              message: applied.message,
              details: [{ field: 'meteringWccAfterDiscom', message: applied.message }]
            }
          });
          return;
        }
        Object.assign(meteringPatch, applied.patch);
      }

      await quotation.update(meteringPatch as any);
      await respondWithQuotation();
      return;
    }

    // Installation-only transitions (never write metering stages onto installationStatus).
    // Do not clear metering_status or metering timestamps — pipelines are independent.
    const patch: Record<string, unknown> = {
      installationStatus: nextStatus
    };

    if (nextStatus === INSTALLATION_PARTIAL_STATUS) {
      patch.installationPartialApproved = true;
      patch.installationPartialApprovedAt =
        (quotation as any).installationPartialApprovedAt || now;
      patch.installerApprovedAt = null;
    }

    if (nextStatus === 'installer_approved') {
      // Complete from Pending only — never from payment save. Require ≥1 site photo.
      // Does NOT set pending_metering / meteringStatus.
      const earlyInstall = new Set([
        'pending_installer',
        'installer_in_progress',
        'installer_partial_approved',
        'partial_approved',
        ''
      ]);
      if (earlyInstall.has(normalizeInstallStatus(currentStatus)) || !quotation.installerApprovedAt) {
        const hasSitePhoto = await loadHasAtLeastOneSiteCompletionPhoto(quotationId);
        if (!hasSitePhoto) {
          res.status(400).json({
            success: false,
            error: {
              code: 'WF_002',
              message: installerApprovalMissingSitePhotoMessage,
              details: [
                {
                  field: 'installationStatus',
                  message:
                    'Approved Installation requires Complete from Pending with ≥1 site photo (payment save cannot approve)'
                }
              ]
            }
          });
          return;
        }
      }
      if (!quotation.installerApprovedAt) {
        patch.installerApprovedAt = now;
      }
      patch.installationPartialApproved = false;
      patch.installationPartialApprovedAt = null;
    }
    if (nextStatus === 'completed' && !quotation.completionAt) {
      patch.completionAt = now;
    }
    if (nextStatus === 'pending_baldev') {
      patch.baldevActionAt = quotation.baldevActionAt || now;
    }

    // WCC flag: auto-promote early/empty → metering_approved, then set flag (Sep 2026).
    if (wccAfterDiscomFlag !== undefined) {
      const applied = buildMeteringWccAfterDiscomPatch(quotation as any, wccAfterDiscomFlag, {
        now,
        isPartialApproved: isInstallationPartialApprovedStatus
      });
      if (!applied.ok) {
        res.status(applied.status).json({
          success: false,
          error: {
            code: applied.status === 409 ? 'WF_003' : 'VAL_001',
            message: applied.message,
            details: [{ field: 'meteringWccAfterDiscom', message: applied.message }]
          }
        });
        return;
      }
      Object.assign(patch, applied.patch);
    }

    await quotation.update(patch as any);
    await respondWithQuotation();
  } catch (error) {
    logError('Update quotation installation status error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal error' }
    });
  }
};

/** POST /admin/quotations/:id/revert-installation — §AH dedicated alias. */
export const revertQuotationInstallationToPending = async (req: Request, res: Response): Promise<void> => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  req.body = {
    ...body,
    installationStatus: 'pending_installer',
    installation_status: 'pending_installer',
    force: body.force ?? true,
    adminOverride: body.adminOverride ?? true,
    allowRevert: body.allowRevert ?? true,
    allowFromMetering: body.allowFromMetering ?? true,
    independentInstallation: body.independentInstallation ?? true,
    skipMeteringGuard: body.skipMeteringGuard ?? true,
    source: body.source ?? 'admin-install-revert'
  };
  await updateQuotationInstallationStatus(req, res);
};

/**
 * Preferred Admin "Send to Metering" — writes meteringStatus only.
 * Does not require installer_approved. Does not overwrite installation_status.
 * If body has retrieveFromMetering / allowRevert pull-back → retrieve instead.
 */
export const sendQuotationToMetering = async (req: Request, res: Response): Promise<void> => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if (isRetrieveFromMeteringRequest(body)) {
    await retrieveQuotationFromMetering(req, res);
    return;
  }
  req.body = {
    ...body,
    meteringStatus: 'pending_metering',
    metering_status: 'pending_metering',
    // Prefer meteringStatus key so installationStatus is not forced to pending_metering
    installationStatus: undefined,
    installation_status: undefined,
    force: body.force ?? true,
    adminOverride: body.adminOverride ?? true,
    allowFromPendingInstaller: body.allowFromPendingInstaller ?? true,
    handoff: body.handoff ?? 'metering',
    target: body.target ?? 'pending_metering',
    source: body.source ?? 'admin-quotations-send-to-metering'
  };
  // Ensure pickStatus finds meteringStatus
  if (!req.body.meteringStatus) req.body.meteringStatus = 'pending_metering';
  await updateQuotationInstallationStatus(req, res);
};

/**
 * PATCH|POST /admin/quotations/:quotationId/metering-handoff
 * Send to Metering OR retrieve-from-metering when retrieveFromMetering: true.
 */
export const meteringHandoff = async (req: Request, res: Response): Promise<void> => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if (isRetrieveFromMeteringRequest(body)) {
    await retrieveQuotationFromMetering(req, res);
    return;
  }
  await sendQuotationToMetering(req, res);
};

/**
 * PATCH|POST /admin/quotations/:quotationId/retrieve-from-metering
 * Meter Pending → installer_approved (§AN / HANDOFF §40). See BACKEND_RETRIEVE_FROM_METERING.ts.
 */
export const retrieveQuotationFromMetering = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasAdminQuotationAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions. Admin access required.' }
      });
      return;
    }

    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    await applyRetrieveFromMetering(
      quotation,
      (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
    );
    await respondWorkflowQuotation(quotation, res);
  } catch (error) {
    if (error instanceof RetrieveFromMeteringError) {
      res.status(error.status).json({
        success: false,
        error: { code: error.code, message: error.message }
      });
      return;
    }
    logError('Retrieve from metering error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal error' }
    });
  }
};

/**
 * PATCH|POST /admin/quotations/:quotationId/retrieve-from-installation
 * Undo Send to Installer — clear release flags (§AM / HANDOFF §41). See BACKEND_RETRIEVE_FROM_INSTALLATION.ts.
 */
export const retrieveQuotationFromInstallation = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasRetrieveFromInstallationAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const { quotationId } = req.params;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const force =
      body.force === true ||
      body.force === 'true' ||
      body.adminOverride === true ||
      body.adminOverride === 'true' ||
      body.allowRevert === true ||
      body.allowRevert === 'true';

    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'accounts', quotation))) {
      return;
    }

    await applyRetrieveFromInstallation(quotation, { force });
    await respondWorkflowQuotation(quotation, res);
  } catch (error) {
    if (error instanceof RetrieveFromInstallationError) {
      res.status(error.status).json({
        success: false,
        error: { code: error.code, message: error.message }
      });
      return;
    }
    logError('Retrieve from installation error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal error' }
    });
  }
};

/**
 * PATCH /admin/quotations/:quotationId/metering-wcc-after-discom
 * Mark Meter in Discom → WCC Pending (server flag; survives refresh).
 */
export const updateMeteringWccAfterDiscom = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasMeteringDualTrackAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions. Admin access required.' }
      });
      return;
    }

    const { quotationId } = req.params;
    const flag = parseMeteringWccAfterDiscomFlag(req.body as Record<string, unknown>);
    if (flag === undefined) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'meteringWccAfterDiscom is required',
          details: [{ field: 'meteringWccAfterDiscom', message: 'boolean required' }]
        }
      });
      return;
    }

    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'metering', quotation))) {
      return;
    }

    const now = new Date();
    const applied = buildMeteringWccAfterDiscomPatch(quotation as any, flag, {
      now,
      isPartialApproved: isInstallationPartialApprovedStatus
    });
    if (!applied.ok) {
      res.status(applied.status).json({
        success: false,
        error: {
          code: applied.status === 409 ? 'WF_003' : 'VAL_001',
          message: applied.message,
          details: [{ field: 'meteringWccAfterDiscom', message: applied.message }]
        }
      });
      return;
    }

    await quotation.update(applied.patch as any);
    await quotation.reload();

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
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Update metering WCC after discom error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal error' }
    });
  }
};

/**
 * §17 / Admin Banking §41 — save bank details + optional mark submitted.
 * Does NOT change metering/installation stage. Re-submit when already done → 200.
 * PATCH /admin/quotations/:id/bank-process (also payment-details / quotations PATCH fallbacks).
 */
export const updateQuotationBankProcess = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!canSubmitBankProcess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const { quotationId } = req.params;
    const body = (req.body || {}) as Record<string, unknown>;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    // Admin Banking field access uses module `banking`; metering dual-track uses `metering`.
    const writeModule = canAccessSection(userAccessLikeFromReq(req), 'banking')
      ? 'banking'
      : 'metering';
    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, writeModule, quotation))) {
      return;
    }

    const patch = buildBankProcessPatch(body, quotation as any);

    if (Object.keys(patch).length === 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message:
            'Provide bankName, bankIfsc, paymentType, bankProcessDone, and/or bank assigned person / remarks / location / document names'
        }
      });
      return;
    }

    await quotation.update(patch as any);
    await quotation.reload();

    const row = typeof quotation.toJSON === 'function' ? quotation.toJSON() : (quotation as any);
    res.json({
      success: true,
      data: {
        id: quotation.id,
        ...quotationPaymentApiFields(row),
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
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Update quotation bank process error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal error' }
    });
  }
};

// PATCH /admin/quotations/:quotationId/file-login — admin
// PATCH /quotations/:quotationId/file-login — dealer (own quotation) or admin
export const updateQuotationFileLogin = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.dealer) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'Authentication required' }
      });
      return;
    }

    const { quotationId } = req.params;
    if (!quotationId) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Quotation ID required' }
      });
      return;
    }

    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    // Admin, or a Quotations login with write access, may update any in-scope row.
    // A dealer without that grant may update only their own file.
    const isAdmin = await hasAdminQuotationsAccess(req, 'write', quotation);
    const isOwner = String(quotation.dealerId) === String(req.dealer.id);
    if (!isAdmin && !isOwner) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Not allowed to update file login for this quotation' }
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const manualFileLoginAt = parseOptionalTimestamp(
      body.fileLoginAt ?? body.file_login_at
    );
    const currentStatus = normalizeFileLoginStatus(
      quotation.fileLoginStatus ?? (quotation as any).file_login_status
    );

    /** Locked for dealer when admin set already_login / login_now. Unlock = Not set or Pending. */
    const isDealerLockedStatus =
      currentStatus === 'already_login' || currentStatus === 'login_now';

    if (!isAdmin && isDealerLockedStatus) {
      res.status(403).json({
        success: false,
        error: {
          code: 'AUTH_004',
          message:
            'File login is locked (Already login / Login now). Ask admin to set Not set or Pending for login.'
        }
      });
      return;
    }

    if (body.resetFileLogin === true) {
      if (!isAdmin && isDealerLockedStatus) {
        res.status(403).json({
          success: false,
          error: {
            code: 'AUTH_004',
            message:
              'Cannot revert locked file login. Ask admin to set Not set or Pending for login.'
          }
        });
        return;
      }
      await quotation.update({
        fileLoginStatus: null,
        filePaymentType: null,
        fileBankName: null,
        fileBankIfsc: null,
        fileSubsidyChequeDetails: null,
        fileLoginAt: null,
        fileLoginDealerEditAccess: false
      });
      await quotation.reload();
      res.json({
        success: true,
        data: {
          id: quotationId,
          reset: true,
          fileLoginStatus: null,
          fileLoginAt: null,
          fileLoginDealerEditAccess: false
        }
      });
      return;
    }

    const fls = normalizeFileLoginStatus(body.fileLoginStatus ?? body.file_login_status);
    if (!fls) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_006',
          message: 'fileLoginStatus must be pending_for_login, already_login, or login_now'
        }
      });
      return;
    }

    // Dealer may only set pending_for_login (admin unlocks by Not set / Pending).
    if (!isAdmin && fls !== 'pending_for_login') {
      res.status(403).json({
        success: false,
        error: {
          code: 'AUTH_004',
          message: 'Dealers can only send Pending for login'
        }
      });
      return;
    }

    const paymentType =
      normalizeApprovalPaymentType(body.filePaymentType) ??
      normalizeApprovalPaymentType(body.paymentMode) ??
      normalizeApprovalPaymentType(body.file_payment_type);
    if (!paymentType) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_007',
          message: 'filePaymentType or paymentMode required (loan, cash, mix)'
        }
      });
      return;
    }

    const updatePayload: Record<string, unknown> = {
      fileLoginStatus: fls,
      filePaymentType: paymentType,
      fileLoginAt: manualFileLoginAt || new Date()
    };

    // already_login / login_now → dealer locked until admin sets Not set / Pending.
    updatePayload.fileLoginDealerEditAccess = false;

    if (paymentType === 'loan' || paymentType === 'mix') {
      const bankNameRaw = body.fileBankName ?? body.file_bank_name ?? body.bankName;
      const bankName = typeof bankNameRaw === 'string' ? bankNameRaw.trim() : '';
      const ifsc = normalizeIfscValue(
        body.fileBankIfsc ?? body.file_bank_ifsc ?? body.bankIfsc ?? body.bank_ifsc
      );
      if (!bankName) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_008',
            message: 'Bank name required for loan / cash + loan file login'
          }
        });
        return;
      }
      if (!ifsc) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_009',
            message: 'IFSC required for loan / cash + loan file login'
          }
        });
        return;
      }
      updatePayload.fileBankName = bankName;
      updatePayload.fileBankIfsc = ifsc;
    } else {
      updatePayload.fileBankName = null;
      updatePayload.fileBankIfsc = null;
    }

    const chequeRaw =
      typeof body.fileSubsidyChequeDetails === 'string'
        ? body.fileSubsidyChequeDetails.trim()
        : typeof body.file_subsidy_cheque_details === 'string'
          ? String(body.file_subsidy_cheque_details).trim()
          : '';
    updatePayload.fileSubsidyChequeDetails =
      chequeRaw && (paymentType === 'cash' || paymentType === 'mix') ? chequeRaw : null;

    if (isAdmin) {
      const { findDivision, normalizeDivisionName } = await import('../utils/divisions');
      const requested = normalizeDivisionName(
        body.division ?? body.officeLocation ?? body.office_location
      );
      if (!requested) {
        res.status(400).json({
          success: false,
          error: { code: 'VAL_010', message: 'Division is required for file login' }
        });
        return;
      }
      const division = await findDivision(requested);
      if (!division) {
        res.status(400).json({
          success: false,
          error: { code: 'VAL_011', message: 'Division is not in the list. Add it first.' }
        });
        return;
      }
      updatePayload.officeLocation = division;
    }

    await quotation.update(updatePayload);
    await quotation.reload();
    const plain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;

    res.json({
      success: true,
      data: {
        id: quotationId,
        fileLoginStatus: plain.fileLoginStatus ?? null,
        filePaymentType: plain.filePaymentType ?? null,
        fileBankName: plain.fileBankName ?? null,
        fileBankIfsc: plain.fileBankIfsc ?? null,
        fileSubsidyChequeDetails: plain.fileSubsidyChequeDetails ?? null,
        fileLoginAt: plain.fileLoginAt
          ? new Date(plain.fileLoginAt as Date).toISOString()
          : null,
        fileLoginDealerEditAccess: Boolean(plain.fileLoginDealerEditAccess),
        file_login_dealer_edit_access: Boolean(plain.fileLoginDealerEditAccess),
        officeLocation: plain.officeLocation ?? null,
        office_location: plain.officeLocation ?? null,
        division: plain.officeLocation ?? null
      }
    });

    logInfo('Quotation file-login updated', {
      quotationId: quotation.id,
      actorId: req.dealer.id,
      actorRole: req.dealer.role,
      fileLoginStatus: plain.fileLoginStatus
    });
  } catch (error) {
    logError('Update quotation file-login error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal error' }
    });
  }
};

export const getAdminQuotationById = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!(await hasAdminQuotationsAccess(req, 'read'))) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId, {
      include: [
        {
          model: Dealer,
          as: 'dealer',
          attributes: ['id', 'firstName', 'lastName', 'email', 'mobile', 'username', 'role']
        },
        {
          model: Customer,
          as: 'customer',
          attributes: ['id', 'firstName', 'lastName', 'mobile', 'email', 'streetAddress', 'city', 'state', 'pincode']
        },
        {
          model: QuotationProduct,
          as: 'products',
          required: false
        },
        {
          model: CustomPanel,
          as: 'customPanels',
          required: false
        },
        {
          model: QuotationDocument,
          as: 'documents',
          required: false
        }
      ]
    });

    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    const quotationAny = quotation as any;
    const resolvedDocuments = await resolveQuotationDocumentUrls(quotationAny.documents);
    const finalConfirmationFields = await buildFinalConfirmationApiFields(resolvedDocuments);
    const phaseRows = await QuotationPaymentPhase.findAll({
      where: { quotationId: quotation.id },
      order: [['phaseNumber', 'ASC']]
    });
    const phases = (phaseRows as any[]).map((phase) => ({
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
    }));
    const remainingBaseSubtotal = pickQuotationSubtotalForPayments(
      quotation.get({ plain: true }) as unknown as Record<string, unknown>
    );
    const totalPaidForRemaining = sumPhasePaidAmounts(phases);
    const discountAmt = Number((quotation as any).discountAmount || 0);
    const bankFeesAmt = readBankFeesFromRow(quotationAny);
    const settlementAmt = Number(quotationAny.finalSettlementAmount);
    const settled =
      !!quotationAny.finalSettlementApplied ||
      (Number.isFinite(settlementAmt) && settlementAmt > 0);
    let remainingAmount = settled
      ? 0
      : remainingAgainstSubtotal(
          remainingBaseSubtotal,
          totalPaidForRemaining,
          discountAmt,
          bankFeesAmt
        );
    let paymentStatusOut = quotationAny.paymentStatus;
    if (settled) {
      remainingAmount = 0;
      paymentStatusOut = 'completed';
    } else if (remainingAmount > 0.01) {
      paymentStatusOut = totalPaidForRemaining <= 0.01 ? 'pending' : 'partial';
    } else if (
      quotationAny.paymentStatus === 'completed' ||
      totalPaidForRemaining > 0.01 ||
      bankFeesAmt > 0.01
    ) {
      remainingAmount = 0;
      paymentStatusOut = 'completed';
    } else {
      remainingAmount = 0;
    }
    const row = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    const installationDocs = await QuotationInstallationDoc.findAll({
      where: { quotationId: quotation.id },
      order: [
        ['uploadedAt', 'ASC'],
        ['createdAt', 'ASC']
      ]
    });
    const rawInstallationDocs = installationDocs.map((doc) =>
      typeof (doc as { toJSON?: () => Record<string, unknown> }).toJSON === 'function'
        ? (doc as { toJSON: () => Record<string, unknown> }).toJSON()
        : (doc as unknown as Record<string, unknown>)
    );
    const installationPayload = await mapInstallationDocumentsForApi(rawInstallationDocs, quotation.id);
    const latestMeterDoc = getLatestMeterDocMeta(rawInstallationDocs);
    const meterDocumentFields = await buildMeterDocumentApiFields(
      resolveMeterStoredRef(quotationAny.meterDocumentImageUrl, rawInstallationDocs),
      latestMeterDoc.name
    );
    const productFields = quotationProductEnrichmentFields(
      quotationAny.products,
      quotationAny.customPanels,
      quotation.systemType,
      quotationAny.systemKw ?? row.system_kw
    );
    const amountFields = quotationAmountApiFields(row);
    const filePaymentType = String(
      quotationAny.filePaymentType ?? quotationAny.file_payment_type ?? ''
    ).trim();
    const loanCashFields = deriveLoanCashAmountFields(
      filePaymentType || quotationAny.paymentType,
      amountFields.subtotal,
      phases,
      {
        loanAmount: quotationAny.loanAmount,
        cashAmount: quotationAny.cashAmount,
        loan_amount: quotationAny.loan_amount,
        cash_amount: quotationAny.cash_amount
      }
    );
    const effectiveLoanAmount =
      loanCashFields.loanAmount ??
      parseInrAmount(quotationAny.loanAmount ?? quotationAny.loan_amount);
    const effectiveCashAmount =
      loanCashFields.cashAmount ??
      parseInrAmount(quotationAny.cashAmount ?? quotationAny.cash_amount);

    res.json({
      success: true,
      data: {
        id: quotation.id,
        dealerId: quotation.dealerId,
        dealer_id: quotation.dealerId,
        division: (quotation as any).officeLocation ?? null,
        status: quotation.status,
        systemType: quotation.systemType,
        ...productFields,
        ...quotationPaymentApiFields(row),
        ...quotationAdminMetadataFields(row),
        ...quotationCallingLeadApiFields(row),
        ...(await loadStepOtpVerificationApiFields(String(quotation.id))),
        ...(await loadSiteAdditionFields(String(quotation.id))),
        ...(await loadDealerOfficeOtherExpenseFields(String(quotation.id))),
        ...((await loadPiUploadFieldsMap([String(quotation.id)])).get(String(quotation.id)) ||
          piUploadApiFields([])),
        ...piMarkedUploadedApiFields(row as Record<string, unknown>),
        ...amountFields,
        ...loanCashFields,
        ...serializeSideRemainingApiFields({
          loanAmount: effectiveLoanAmount,
          cashAmount: effectiveCashAmount,
          bankFees: bankFeesAmt,
          phases
        }),
        paymentStatus: paymentStatusOut || null,
        paidAmount: echoAccountsPaidAmount(phases, quotation.paidAmount),
        paid_amount: echoAccountsPaidAmount(phases, quotation.paidAmount),
        remaining: remainingAmount,
        remainingAmount,
        remaining_amount: remainingAmount,
        installments: phases,
        paymentPhases: phases,
        payment_phases: phases,
        dealer: quotationAny.dealer
          ? { ...quotationAny.dealer.get({ plain: true }), phone: quotationAny.dealer.mobile ?? null }
          : null,
        customer: quotationAny.customer || null,
        createdAt: quotation.createdAt,
        approvedAt: quotationAny.approvedAt || null,
        installerApprovedAt: quotationAny.installerApprovedAt || null,
        installer_approved_at: quotationAny.installerApprovedAt || null,
        ...installationPartialApiFields({
          installationStatus: quotationAny.installationStatus || 'pending_installer',
          installationPartialApproved: quotationAny.installationPartialApproved,
          installationPartialApprovedAt: quotationAny.installationPartialApprovedAt
        }),
        ...meteringWorkflowApiFields({
          installationStatus: quotationAny.installationStatus || 'pending_installer',
          meteringStatus: (quotationAny as any).meteringStatus,
          meteringApprovedAt: quotationAny.meteringApprovedAt,
          mcoAt: quotationAny.mcoAt,
          completionAt: quotationAny.completionAt,
          meterInstallationPendingAt: quotationAny.meterInstallationPendingAt,
          meteringWccAfterDiscom: quotationAny.meteringWccAfterDiscom,
          meteringWccAfterDiscomAt: quotationAny.meteringWccAfterDiscomAt
        }),
        installationReadyForInstaller: Boolean(quotationAny.installationReadyForInstaller),
        installation_ready_for_installer: Boolean(quotationAny.installationReadyForInstaller),
        ...meteringDetailsEchoFields({
          meteringRemarks: quotationAny.meteringRemarks,
          meteringAuthorizedRepresentative: quotationAny.meteringAuthorizedRepresentative,
          discomName: quotationAny.discomName,
          discomLocation: quotationAny.discomLocation,
          loanStatus: quotationAny.loanStatus,
          cashStatus: quotationAny.cashStatus
        }),
        ...(await buildMeterInstallationPendingPhotoApiFields({
          meterInstallationPhotoUrl: quotationAny.meterInstallationPhotoUrl,
          meterInstallationPhotoName: quotationAny.meterInstallationPhotoName,
          plantLivePhotoUrl: quotationAny.plantLivePhotoUrl,
          plantLivePhotoName: quotationAny.plantLivePhotoName
        })),
        meterType: quotationAny.meterType || null,
        meterNo: quotationAny.meterNo || null,
        solarMeterNo: quotationAny.solarMeterNo || null,
        netMeterNo: quotationAny.netMeterNo || null,
        ...meterDocumentFields,
        ...finalConfirmationFields,
        documents: {
          ...(resolvedDocuments || {}),
          ...finalConfirmationFields,
          ...installationPayload.documents
        },
        aadharFront: (resolvedDocuments as any)?.aadharFront || null,
        aadharBack: (resolvedDocuments as any)?.aadharBack || null,
        panImage: (resolvedDocuments as any)?.panImage || null,
        electricityBillImage: (resolvedDocuments as any)?.electricityBillImage || null,
        bankPassbookImage: (resolvedDocuments as any)?.bankPassbookImage || null,
        geotagRoofPhoto: (resolvedDocuments as any)?.geotagRoofPhoto || null,
        customerWithHousePhoto: (resolvedDocuments as any)?.customerWithHousePhoto || null,
        propertyDocumentPdf: (resolvedDocuments as any)?.propertyDocumentPdf || null,
        installationDocuments: installationPayload.installationDocuments,
        installationPhotoUrls: installationPayload.installationPhotoUrls,
        installation_photo_urls: installationPayload.installationPhotoUrls,
        siteCompletionImages: installationPayload.siteCompletionImages,
        site_completion_images: installationPayload.siteCompletionImages,
        ...installationPayload.installationFieldUrls,
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Get admin quotation by id error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Get all dealers (admin + Calling Reports employee filter §AX)
export const getAllDealers = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasDealerDirectoryReadAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions. Admin access required.' }
      });
      return;
    }

    const page = parseInt(req.query.page as string) || 1;
    // §CQ — lean default (FE progressive pages); cap 1000.
    const limit = Math.min(parseInt(req.query.limit as string) || 250, 1000);
    const search = req.query.search as string;
    const isActive = req.query.isActive as string;
    const includeInactiveRaw = String(
      req.query.includeInactive ?? req.query.include_inactive ?? ''
    )
      .trim()
      .toLowerCase();
    const includeInactive = includeInactiveRaw === 'true' || includeInactiveRaw === '1';

    const where: any = { role: 'dealer' };

    // §AR — default Active only; ?includeInactive=true shows pending/inactive
    if (!includeInactive) {
      if (isActive !== undefined) {
        where.isActive = isActive === 'true' || isActive === '1';
      } else {
        where.isActive = true;
      }
    }

    // Search by name, email, mobile, username
    if (search) {
      where[Op.or] = [
        { firstName: { [Op.iLike]: `%${search}%` } },
        { lastName: { [Op.iLike]: `%${search}%` } },
        { email: { [Op.iLike]: `%${search}%` } },
        { mobile: { [Op.iLike]: `%${search}%` } },
        { username: { [Op.iLike]: `%${search}%` } },
        { company: { [Op.iLike]: `%${search}%` } }
      ];
    }

    const accessKey = parseAccessQueryFromReq(req);
    const dealers = await Dealer.findAll({
      where,
      // Skip KYC image blobs on directory list (§CQ lean projection).
      attributes: { exclude: ['password', 'governmentIdImage'] },
      order: [['createdAt', 'DESC']]
    });

    const mappedDealers = dealers.map((dealer) => {
      const dealerData = dealer.toJSON() as any;
      return publicDealerForApi(dealerData) as any;
    });

    const eligible = filterByListAccess(mappedDealers, accessKey);
    const paged = paginateRows(eligible, page, limit);

    const pageIds = paged.rows.map((d: { id: string }) => String(d.id)).filter(Boolean);
    const statsByDealerId = new Map<string, { quotationCount: number; totalRevenue: number }>();
    if (pageIds.length) {
      const statsRows = (await Quotation.findAll({
        attributes: [
          'dealerId',
          [fn('COUNT', col('id')), 'quotationCount'],
          [fn('COALESCE', fn('SUM', col('finalAmount')), 0), 'totalRevenue']
        ],
        where: { dealerId: { [Op.in]: pageIds } },
        group: ['dealerId'],
        raw: true
      })) as unknown as Array<{
        dealerId: string;
        quotationCount: string | number;
        totalRevenue: string | number;
      }>;
      for (const row of statsRows) {
        const id = String(row.dealerId || '');
        if (!id) continue;
        statsByDealerId.set(id, {
          quotationCount: Number(row.quotationCount) || 0,
          totalRevenue: Number(row.totalRevenue) || 0
        });
      }
    }

    const dealersWithStats = paged.rows.map((dealerData: { id: string }) => {
      const stats = statsByDealerId.get(String(dealerData.id)) || {
        quotationCount: 0,
        totalRevenue: 0
      };
      return {
        ...dealerData,
        quotationCount: stats.quotationCount,
        totalRevenue: stats.totalRevenue
      };
    });

    res.json({
      success: true,
      data: {
        dealers: dealersWithStats,
        pagination: {
          page: paged.page,
          limit: paged.limit,
          total: paged.total,
          totalPages: paged.totalPages
        }
      }
    });
  } catch (error) {
    logError('Get all dealers error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Update dealer (admin)
export const updateDealer = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasAdminPanelAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions. Admin access required.' }
      });
      return;
    }

    const { dealerId } = req.params;
    const updateData: any = {};

    const dealer = await Dealer.findByPk(dealerId);
    if (!dealer) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Dealer not found' }
      });
      return;
    }

    // Update basic fields
    if (req.body.firstName !== undefined) updateData.firstName = req.body.firstName;
    if (req.body.lastName !== undefined) updateData.lastName = req.body.lastName;
    if (req.body.email !== undefined) {
      // Check if email is already taken by another dealer
      const existingDealer = await Dealer.findOne({ 
        where: { email: req.body.email, id: { [Op.ne]: dealerId } } 
      });
      if (existingDealer) {
        res.status(400).json({
          success: false,
          error: {
            code: 'RES_002',
            message: 'Email already exists',
            details: [{ field: 'email', message: 'Email already exists' }]
          }
        });
        return;
      }
      updateData.email = req.body.email;
    }
    if (req.body.mobile !== undefined) {
      // Check if mobile is already taken by another dealer
      const existingDealer = await Dealer.findOne({ 
        where: { mobile: req.body.mobile, id: { [Op.ne]: dealerId } } 
      });
      if (existingDealer) {
        res.status(400).json({
          success: false,
          error: {
            code: 'RES_002',
            message: 'Mobile number already exists',
            details: [{ field: 'mobile', message: 'Mobile number already exists' }]
          }
        });
        return;
      }
      updateData.mobile = req.body.mobile;
    }
    if (req.body.gender !== undefined) updateData.gender = req.body.gender;
    if (req.body.dateOfBirth !== undefined) updateData.dateOfBirth = new Date(req.body.dateOfBirth);
    if (req.body.fatherName !== undefined) updateData.fatherName = req.body.fatherName;
    if (req.body.fatherContact !== undefined) updateData.fatherContact = req.body.fatherContact;
    if (req.body.governmentIdType !== undefined) updateData.governmentIdType = req.body.governmentIdType;
    if (req.body.governmentIdNumber !== undefined) updateData.governmentIdNumber = req.body.governmentIdNumber;
    if (req.body.governmentIdImage !== undefined) updateData.governmentIdImage = req.body.governmentIdImage;
    if (req.body.company !== undefined) updateData.company = req.body.company;
    if (req.body.isActive !== undefined) updateData.isActive = req.body.isActive;
    if (req.body.emailVerified !== undefined) updateData.emailVerified = req.body.emailVerified;

    const accessParse = parseAccessFromBody(req.body || {});
    if (accessParse.error) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: accessParse.error }
      });
      return;
    }
    if (accessParse.access) {
      updateData.access = accessParse.access;
    }

    const permPatch = parseWorkflowPermissionPatchFromBody(req.body || {});
    if ('error' in permPatch) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: permPatch.error }
      });
      return;
    }
    if (req.body.representativeIds !== undefined || req.body.representative_ids !== undefined || req.body.seniorRepresentativeId !== undefined || req.body.senior_representative_id !== undefined) {
      const { normalizeRepresentativeIds, normalizeSeniorRepresentativeId } = await import('../utils/dealerRepresentatives');
      const representativeIds = normalizeRepresentativeIds(
        req.body.representativeIds ?? req.body.representative_ids ?? dealer.representativeIds
      ).filter((id) => id !== dealerId);
      updateData.representativeIds = representativeIds;
      updateData.seniorRepresentativeId = normalizeSeniorRepresentativeId(
        req.body.seniorRepresentativeId ?? req.body.senior_representative_id ?? dealer.seniorRepresentativeId,
        representativeIds
      );
    }
    if (permPatch.officeLocation !== undefined) updateData.officeLocation = permPatch.officeLocation;
    if (permPatch.divisionAccess !== undefined) updateData.divisionAccess = permPatch.divisionAccess;
    if (permPatch.moduleFieldPermissions !== undefined) {
      // §AV — persist normalized Field access object (SPA sends full module map).
      updateData.moduleFieldPermissions = serializeModuleFieldPermissionsForApi(
        permPatch.moduleFieldPermissions
      );
    }

    Object.assign(updateData, parseAddressPatchFromBody(req.body || {}));

    await dealer.update(updateData);

    const updatedDealer = await Dealer.findByPk(dealerId, {
      attributes: { exclude: ['password'] }
    });

    const dealerData = updatedDealer?.toJSON() as any;
    const responseData: any = publicDealerForApi(dealerData);

    res.json({
      success: true,
      data: responseData,
      message: 'Dealer updated successfully'
    });

    if (updateData.isActive !== undefined || updateData.emailVerified !== undefined) {
      emitRealtime(realtimeEvents.dealerDirectoryUpdated, {
        dealerId,
        isActive: responseData.isActive,
        emailVerified: responseData.emailVerified,
        updatedAt: responseData.updatedAt || new Date().toISOString()
      });
    }
  } catch (error) {
    logError('Update dealer error', error, { dealerId: req.params.dealerId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Activate dealer (admin)
export const activateDealer = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasAdminPanelAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions. Admin access required.' }
      });
      return;
    }

    const { dealerId } = req.params;

    const dealer = await Dealer.findByPk(dealerId);
    if (!dealer) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Dealer not found' }
      });
      return;
    }

    await dealer.update({ isActive: true });

    res.json({
      success: true,
      message: 'Dealer activated successfully',
      data: {
        id: dealer.id,
        isActive: true,
        updatedAt: dealer.updatedAt
      }
    });

    emitRealtime(realtimeEvents.dealerDirectoryUpdated, {
      dealerId: dealer.id,
      isActive: true,
      updatedAt: dealer.updatedAt || new Date().toISOString()
    });
  } catch (error) {
    logError('Activate dealer error', error, { dealerId: req.params.dealerId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

/**
 * GET /api/admin/product-needed?scope=installation_pending|file_login
 * Procurement dashboard for Pending Installation jobs, or file-login (not approved).
 * Rejected quotations are never included.
 */
export const getAdminProductNeeded = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = parseProductNeededScope(req.query);

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(
      2000,
      Math.max(1, parseInt(String(req.query.limit || '500'), 10) || 500)
    );
    const dealerId = req.query.dealerId ? String(req.query.dealerId) : null;
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const dateField = resolveProductNeededDateColumn(req.query.dateField, scope);
    const startDate = req.query.startDate ? new Date(String(req.query.startDate)) : null;
    const endDate = req.query.endDate ? new Date(String(req.query.endDate)) : null;

    const where: any =
      scope === 'file_login'
        ? {
            status: { [Op.notIn]: ['rejected', 'reject', 'approved', 'completed'] },
            [Op.or]: [
              { fileLoginStatus: { [Op.in]: ['pending_for_login', 'already_login', 'login_now'] } },
              { fileLoginAt: { [Op.ne]: null } }
            ]
          }
        : {
            status: 'approved',
            installerApprovedAt: null,
            [Op.or]: [
              { installationReadyForInstaller: true },
              { installationReleasedAt: { [Op.ne]: null } },
              { installationStatus: { [Op.in]: [...INSTALLATION_PENDING_STATUSES] } }
            ]
          };
    if (dealerId) where.dealerId = dealerId;
    if (startDate || endDate) {
      where[dateField] = {};
      if (startDate && !Number.isNaN(startDate.getTime())) where[dateField][Op.gte] = startDate;
      if (endDate && !Number.isNaN(endDate.getTime())) where[dateField][Op.lte] = endDate;
    }

    const rows = await Quotation.findAll({
      where,
      include: [
        { model: QuotationProduct, as: 'products', required: false },
        {
          model: CustomPanel,
          as: 'customPanels',
          required: false
        },
        {
          model: Dealer,
          as: 'dealer',
          attributes: ['id', 'firstName', 'lastName', 'email', 'mobile', 'username', 'role']
        },
        {
          model: Customer,
          as: 'customer',
          attributes: ['id', 'firstName', 'lastName', 'mobile', 'streetAddress', 'city', 'state', 'pincode']
        }
      ],
      order:
        scope === 'file_login'
          ? [['fileLoginAt', 'DESC'], ['createdAt', 'DESC']]
          : [['installationReleasedAt', 'DESC'], ['createdAt', 'DESC']]
    });

    let all = rows
      .map((q: any) => (typeof q.toJSON === 'function' ? q.toJSON() : q))
      .map((q: any) => {
        // Merge customPanels into products blob for customize system types
        if (Array.isArray(q.customPanels) && q.customPanels.length) {
          const products =
            q.products && typeof q.products === 'object'
              ? { ...q.products, customPanels: q.customPanels }
              : { customPanels: q.customPanels };
          return { ...q, products };
        }
        return q;
      })
      .filter((q: Record<string, unknown>) => isQuotationEligibleForProductNeededScope(q, scope))
      .map(serializeProductNeededRow);

    if (search) {
      all = all.filter((r) => {
        const blob = [r.customerName, r.customerMobile, r.dealerName, r.quotationId, r.panels, r.inverter]
          .join(' ')
          .toLowerCase();
        return blob.includes(search);
      });
    }

    const aggregates = buildBrandAggregates(all);
    const total = all.length;
    const offset = (page - 1) * limit;
    const pageRows = all.slice(offset, offset + limit);

    res.json({
      success: true,
      data: {
        scope,
        rows: pageRows,
        quotations: pageRows,
        aggregates,
        brandCards: aggregates.panels,
        totals: {
          jobs: aggregates.jobCount,
          panelQuantity: aggregates.totalPanels,
          inverterQuantity: aggregates.totalInverters
        },
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit))
        }
      }
    });
  } catch (error) {
    logError('Get admin product-needed error', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'SYS_001',
        message: error instanceof Error ? error.message : 'Internal server error'
      }
    });
  }
};

const ADMIN_STATS_CACHE_TTL_MS = 30 * 1000;
const adminStatsCache = new Map<string, { expiresAt: number; payload: any }>();

// Get system statistics (admin)
export const getSystemStatistics = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.dealer || req.dealer.role !== 'admin') {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;
    const cacheKey = `stats:${startDate || ''}:${endDate || ''}`;
    const cached = adminStatsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const where: any = {};
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt[Op.gte] = new Date(startDate);
      if (endDate) where.createdAt[Op.lte] = new Date(endDate);
    }

    // This month's data
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const thisMonthWhere = {
      ...where,
      [Op.and]: [
        ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
        { createdAt: { [Op.gte]: startOfMonth } }
      ]
    };

    const thisMonthApprovedWhere = {
      status: 'approved',
      [Op.or]: [
        { statusApprovedAt: { [Op.gte]: startOfMonth } },
        {
          statusApprovedAt: null,
          approvedAt: { [Op.gte]: startOfMonth }
        },
        {
          statusApprovedAt: null,
          approvedAt: null,
          createdAt: { [Op.gte]: startOfMonth }
        }
      ]
    };

    const [
      totalQuotations,
      overviewAggregate,
      approvedRevenueAggregate,
      thisMonthAggregate,
      thisMonthApprovedAggregate,
      statusRows,
      topDealersRaw,
      totalVisitors,
      activeVisitors,
      newVisitors
    ] = await Promise.all([
      Quotation.count({ where }),
      Quotation.findOne({
        where,
        raw: true,
        attributes: [
          [fn('COALESCE', fn('SUM', col('finalAmount')), 0), 'totalRevenue'],
          [fn('COUNT', fn('DISTINCT', col('customerId'))), 'totalCustomers'],
          [fn('COUNT', fn('DISTINCT', col('dealerId'))), 'activeDealers']
        ]
      }),
      Quotation.findOne({
        where: { ...where, status: 'approved' },
        raw: true,
        attributes: [[fn('COALESCE', fn('SUM', col('finalAmount')), 0), 'totalRevenue']]
      }),
      Quotation.findOne({
        where: thisMonthWhere,
        raw: true,
        attributes: [
          [fn('COUNT', col('id')), 'quotations'],
          [fn('COALESCE', fn('SUM', col('finalAmount')), 0), 'revenue'],
          [fn('COUNT', fn('DISTINCT', col('customerId'))), 'newCustomers']
        ]
      }),
      Quotation.findOne({
        where: thisMonthApprovedWhere,
        raw: true,
        attributes: [
          [fn('COUNT', col('id')), 'approvedQuotations'],
          [fn('COALESCE', fn('SUM', col('finalAmount')), 0), 'approvedRevenue'],
          [fn('COUNT', fn('DISTINCT', col('customerId'))), 'approvedCustomers']
        ]
      }),
      Quotation.findAll({
        where,
        raw: true,
        attributes: ['status', [fn('COUNT', col('id')), 'count']],
        group: ['status']
      }),
      Quotation.findAll({
        where,
        raw: true,
        attributes: [
          'dealerId',
          [fn('COUNT', col('id')), 'quotationCount'],
          [fn('COALESCE', fn('SUM', col('finalAmount')), 0), 'revenue']
        ],
        group: ['dealerId'],
        order: [[literal('"revenue"'), 'DESC']],
        limit: 10
      }),
      Visitor.count(),
      Visitor.count({ where: { isActive: true } }),
      Visitor.count({ where: { createdAt: { [Op.gte]: startOfMonth } } })
    ]);

    const statusMap = new Map<string, number>();
    for (const row of statusRows as any[]) {
      statusMap.set(String(row.status || '').toLowerCase(), Number(row.count || 0));
    }
    const statusBreakdown = {
      pending: statusMap.get('pending') || 0,
      approved: statusMap.get('approved') || 0,
      rejected: statusMap.get('rejected') || 0,
      completed: statusMap.get('completed') || 0
    };

    const dealerIds = (topDealersRaw as any[])
      .map((row) => String(row.dealerId || ''))
      .filter(Boolean);
    const dealers = dealerIds.length
      ? await Dealer.findAll({
          where: { id: { [Op.in]: dealerIds } },
          attributes: ['id', 'firstName', 'lastName'],
          raw: true
        })
      : [];
    const dealerNameById = new Map<string, string>();
    for (const dealer of dealers as any[]) {
      dealerNameById.set(
        String(dealer.id),
        `${String(dealer.firstName || '').trim()} ${String(dealer.lastName || '').trim()}`.trim() || 'Unknown'
      );
    }
    const topDealersWithNames = (topDealersRaw as any[]).map((row) => {
      const dealerId = String(row.dealerId || '');
      return {
        dealerId,
        dealerName: dealerNameById.get(dealerId) || 'Unknown',
        quotationCount: Number(row.quotationCount || 0),
        revenue: Number(row.revenue || 0)
      };
    });

    const approvedCustomers = Number((thisMonthApprovedAggregate as any)?.approvedCustomers || 0);
    const thisMonth = {
      quotations: Number((thisMonthAggregate as any)?.quotations || 0),
      revenue: Number(
        (thisMonthApprovedAggregate as any)?.approvedRevenue ??
          (thisMonthAggregate as any)?.revenue ??
          0
      ),
      newCustomers: Number((thisMonthAggregate as any)?.newCustomers || 0),
      approvedCustomers,
      approved_customers: approvedCustomers,
      approvedQuotations: Number((thisMonthApprovedAggregate as any)?.approvedQuotations || 0),
      newVisitors
    };

    const payload = {
      success: true,
      data: {
        overview: {
          totalQuotations,
          totalRevenue: Number(
            (approvedRevenueAggregate as any)?.totalRevenue ??
              (overviewAggregate as any)?.totalRevenue ??
              0
          ),
          totalCustomers: Number((overviewAggregate as any)?.totalCustomers || 0),
          activeDealers: Number((overviewAggregate as any)?.activeDealers || 0),
          totalVisitors,
          activeVisitors
        },
        thisMonth,
        statusBreakdown,
        topDealers: topDealersWithNames
      }
    };

    adminStatsCache.set(cacheKey, {
      expiresAt: Date.now() + ADMIN_STATS_CACHE_TTL_MS,
      payload
    });
    res.json(payload);
  } catch (error) {
    logError('Get system statistics error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

/** Admin edit: move a quotation to another dealer and/or change loan or cash amount. */
export const updateAdminQuotationOwnership = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.dealer && !req.user) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'Authentication required' }
      });
      return;
    }

    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }
    if (!(await hasAdminQuotationsAccess(req, 'write', quotation))) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const nextDealerId = String(body.dealerId ?? body.dealer_id ?? '').trim();
    const loanRaw = body.loanAmount ?? body.loan_amount;
    const cashRaw = body.cashAmount ?? body.cash_amount;
    const wantsAmounts = loanRaw !== undefined || cashRaw !== undefined;
    const previousDealerId = String(quotation.dealerId || '').trim();
    const wantsDealer = Boolean(nextDealerId) && nextDealerId !== previousDealerId;

    if (!wantsDealer && !wantsAmounts) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Select a dealer or enter a loan or cash amount' }
      });
      return;
    }

    let targetDealer: Dealer | null = null;
    if (wantsDealer) {
      targetDealer = await Dealer.findByPk(nextDealerId);
      if (!targetDealer || targetDealer.role !== 'dealer') {
        res.status(400).json({
          success: false,
          error: { code: 'VAL_002', message: 'Select a valid dealer' }
        });
        return;
      }
    }

    const paymentType =
      normalizeApprovalPaymentType((quotation as any).paymentType) ??
      normalizeApprovalPaymentType((quotation as any).paymentMode) ??
      normalizeApprovalPaymentType((quotation as any).filePaymentType);

    const amountPatch: { loanAmount?: number | null; cashAmount?: number | null } = {};
    if (wantsAmounts) {
      if (!paymentType) {
        res.status(400).json({
          success: false,
          error: { code: 'VAL_003', message: 'Set the payment type before changing loan or cash amount' }
        });
        return;
      }
      const subtotal = pickQuotationSubtotalForPayments(
        quotation.get({ plain: true }) as unknown as Record<string, unknown>
      );
      if (paymentType === 'cash') {
        const cashAmount = parseInrAmount(cashRaw);
        if (cashAmount == null || cashAmount <= 0) {
          res.status(400).json({
            success: false,
            error: { code: 'VAL_CASH_AMT', message: 'Enter a cash amount' }
          });
          return;
        }
        amountPatch.loanAmount = null;
        amountPatch.cashAmount = cashAmount;
      } else {
        const amountResult = resolveApproveLoanCashAmounts({
          paymentType,
          loanAmountRaw: loanRaw,
          cashAmountRaw: cashRaw,
          quotationSubtotal: subtotal
        });
        if (!amountResult.ok) {
          res.status(400).json({
            success: false,
            error: { code: amountResult.code, message: amountResult.message }
          });
          return;
        }
        amountPatch.loanAmount = amountResult.loanAmount;
        amountPatch.cashAmount = amountResult.cashAmount;
      }
    }

    const transferredQuotationIds: string[] = [];
    const sequelize = Quotation.sequelize;
    if (!sequelize) {
      throw new Error('Database unavailable');
    }

    await sequelize.transaction(async (transaction) => {
      if (wantsDealer && targetDealer) {
        await quotation.update({ dealerId: targetDealer.id }, { transaction });
        transferredQuotationIds.push(quotation.id);

        if (quotation.customerId) {
          await Customer.update(
            { dealerId: targetDealer.id },
            { where: { id: quotation.customerId }, transaction }
          );
          const siblings = await Quotation.findAll({
            where: {
              customerId: quotation.customerId,
              id: { [Op.ne]: quotation.id }
            },
            attributes: ['id'],
            transaction
          });
          if (siblings.length > 0) {
            const siblingIds = siblings.map((row) => row.id);
            await Quotation.update(
              { dealerId: targetDealer.id },
              { where: { id: { [Op.in]: siblingIds } }, transaction }
            );
            transferredQuotationIds.push(...siblingIds);
          }
        }
      }

      if (wantsAmounts) {
        await quotation.update(amountPatch, { transaction });
      }
    });

    if (wantsAmounts && amountPatch.loanAmount != null) {
      try {
        const ledger = await SubvendorLedger.findOne({ where: { quotationId: quotation.id } });
        if (ledger) await ledger.update({ loanAmount: amountPatch.loanAmount });
      } catch (ledgerErr) {
        logError('Update ledger loan amount after admin edit failed (non-fatal)', ledgerErr, {
          quotationId
        });
      }
    }

    await quotation.reload();
    const dealer = wantsDealer && targetDealer
      ? targetDealer
      : quotation.dealerId
        ? await Dealer.findByPk(quotation.dealerId, { attributes: ['id', 'firstName', 'lastName', 'username'] })
        : null;

    res.json({
      success: true,
      data: {
        id: quotation.id,
        dealerId: quotation.dealerId,
        dealer_id: quotation.dealerId,
        dealer: dealer
          ? {
              id: dealer.id,
              firstName: dealer.firstName,
              lastName: dealer.lastName,
              username: dealer.username
            }
          : null,
        loanAmount: (quotation as any).loanAmount ?? null,
        loan_amount: (quotation as any).loanAmount ?? null,
        cashAmount: (quotation as any).cashAmount ?? null,
        cash_amount: (quotation as any).cashAmount ?? null,
        transferredQuotationIds
      }
    });
  } catch (error) {
    logError('Admin quotation ownership edit error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};


