import { Request, Response } from 'express';
import AWS from 'aws-sdk';
import path from 'path';
import archiver from 'archiver';
import { v4 as uuidv4 } from 'uuid';
import XLSX from 'xlsx';
import { Quotation, QuotationProduct, QuotationPaymentPhase, CustomPanel, Customer, Visit, VisitAssignment, SystemConfig, Dealer, QuotationDocument, QuotationInstallationDoc } from '../models/index-quotation';
import { Product } from '../models';
import { Op, Sequelize } from 'sequelize';
import { logError, logInfo } from '../utils/loggerHelper';
import {
  applyRetrieveFromInstallation,
  isRetrieveFromInstallationRequest,
  RetrieveFromInstallationError
} from '../utils/retrieveFromInstallation';
import { deleteFileFromS3IfExists } from '../middleware/upload';
import {
  decodeS3UrlPathToKey,
  generatePublicUrl,
  isPresignedS3GetUrl,
  persistableMediaReference,
  resolveBrowsableMediaUrlMap,
  resolveBrowsableMediaUrls,
  uploadBufferToS3Key
} from '../utils/s3Service';
import {
  normalizePaymentModeInput,
  normalizeCollectFields,
  pickCollectInput,
  isLoanOnlyPaymentType,
  FINAL_SETTLEMENT_LOAN_ONLY_MESSAGE
} from '../utils/paymentMode';
import { toDateOnly } from '../utils/dateOnly';
import {
  normalizePaymentType,
  isPhaseModeAllowedForPaymentType,
  pickAmInstallmentPaymentCap,
  pickQuotationSubtotalForPayments,
  parseSiteCostFromBody
} from '../utils/cashLoanAmounts';
import {
  bodyMentionsBankFees,
  parseBankFeesAmount,
  pickBankFeesRaw,
  readBankFeesFromRow,
  resolvePersistedBankFees
} from '../utils/bankFees';
import {
  quotationAmountApiFields,
  quotationPaymentApiFields,
  quotationAdminMetadataFields,
  quotationProductEnrichmentFields,
  serializeInstallationReleaseFields,
  computeQuotationValidUntil,
  quotationProposalDateApiFields,
  touchQuotationProposalValidity
} from '../utils/quotationApiJson';
import {
  loadPiUploadFieldsMap,
  parsePiMarkedUploaded,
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
import {
  parseOptionalFinalSettlementRemarks,
  readFinalSettlementRemarksFromRow
} from '../utils/quotationSettlementRemarks';
import {
  buildFinalSettlementPersistPatch,
  isFinalSettlementRequestBody
} from '../utils/quotationFinalSettlementPersist';
import {
  pushSystemHistory,
  swapSystemHistory,
  shouldPushSystemHistoryOnProductsPatch,
  quotationSystemHistoryApiFields,
  type QuotationSystemHistoryEntry
} from '../utils/quotationSystemHistory';
import {
  isAdditionalQuotationRequest,
  resolveSourceQuotationId,
  resolveQuotationCreateNotes,
  markQuotationAsCurrentForCustomer,
  quotationCurrentApiFields,
  resolveCallingLeadId,
  quotationCallingLeadApiFields
} from '../utils/quotationAdditionalCreate';
import {
  normalizeQuotationLeadSource,
  resolveLeadSourceForCallingLeadId
} from '../utils/quotationLeadSource';
import { listQueryFromReq, stripHeavyListFields } from '../utils/listQueryFlags';
import { persistQuotationSystemKw } from '../utils/persistQuotationSystemKw';
import {
  mapInstallationDocumentsForApi,
  quotationIdFromInstallationMediaRef,
  resolveInstallationMediaViewUrl
} from '../utils/installationDocumentsApi';
import {
  buildMeterDocumentApiFields,
  buildMeterDocumentApiFieldsFromResolved,
  getLatestMeterDocMeta,
  METER_DOC_PRESIGN_TTL_SECONDS,
  resolveMeterStoredRef
} from '../utils/meteringMediaApi';
import { meteringWorkflowApiFields } from '../utils/meteringWorkflowApi';
import { customerJourneyWorkflowApiFields } from '../utils/customerJourneyApi';
import { paymentExcelJourneyApiFields } from '../utils/paymentExcelJourneyStatus';
import { installationPartialApiFields } from '../utils/installationPartialApi';
import { omitInstallationFieldsFromPaymentPatch } from '../utils/paymentInstallationGuard';
import { lookupQuotationCustomerByPhone } from '../utils/customerPhoneLookup';
import {
  loadQuotationPaymentPhases,
  replaceQuotationPaymentPhases,
  serializePaymentPhaseRow,
  shouldReplacePaymentPhases,
  upsertQuotationPaymentPhases,
  type PaymentPhaseRecord
} from '../utils/quotationPaymentPhases';
import {
  buildReleasedToInstallerWhere,
  isReleasedToInstallerListQuery
} from '../constants/workflowQueues';
import { extractS3KeyOrStoredPath } from '../utils/s3Service';
import { isOpsAccountManagerView, canAccessSection, hasAdminPanelAccess } from '../utils/userAccess';
import { hasAdminQuotationsAccess } from '../utils/moduleFieldPermissions';
import { isInstallationTeamJwtRole } from '../utils/installationTeamRole';
import {
  buildWorkflowPermissionContext,
  enforceWorkflowFieldWriteOrRespond,
  quotationOfficeLocationApiFields,
  resolveAccountsListScopeFilter
} from '../utils/moduleFieldPermissions';
import { parseCityFilter, cityInFilterWhere } from '../utils/serviceCities';
import {
  buildQuotationProductPdfPersistFields,
  buildQuotationProductPdfPersistFieldsForUpdate,
  buildQuotationProductInaPersistFields,
  buildQuotationProductInaPersistFieldsForUpdate,
  normalizeInaPackageProductFields,
  pickQuotationProductPersistPayload,
  hasPdfPanelRangeKey,
  isAllowedInverterBrandForCatalog,
  isAllowedMeterBrandForCatalog,
  isPdfPanelRangeDisplaySize,
  isCommercialRequestBody,
  readCommercialFlag,
  resolveCommercialFlag,
  commercialFlagDefinedInBody,
  parseInaDcrPackageFlag
} from '../utils/quotationProductPdfDisplay';
import {
  FINAL_CONFIRMATION_DOCUMENT_FIELDS,
  isFinalConfirmationDocumentField,
  buildFinalConfirmationApiFields
} from '../utils/finalConfirmationDocuments';
import {
  isPanelSizeAllowed,
  isAllowedPanelBrandForCatalog,
  isAllowedAcdbOption,
  isAllowedDcdbOption,
  normalizeAcdbOption,
  normalizeDcdbOption,
  normalizeProductCatalog
} from '../utils/productCatalogNormalize';
import {
  GI_STRUCTURE,
  isMonoRealStructure,
  normalizeStructureType,
} from '../utils/structureType';
import { isAllowedDisplayCableSize, isAsPerTheSet } from '../utils/productDisplayValues';
import {
  isTataDcrPackageSet,
  validateTataDcrProductSelection
} from '../utils/quotationTataDcrValidation';
import {
  isCromptonDcrSet,
  preserveCromptonSetIdentity,
  resolveDcrSetPriceForProducts,
  validateCromptonDcrProductSelection
} from '../utils/quotationCromptonDcr';
import { validateSubsidyForSystemType } from '../validations/quotationValidations';
import {
  isAllowedStandardImageOrPdfUpload,
  isAllowedStandardImageUpload,
  isAllowedPdfUpload,
  pdfOnlyValidationMessage,
  resolveImageContentTypeForUpload,
  standardImageOrPdfValidationMessage,
  standardImageValidationMessage
} from '../utils/uploadMimeTypes';

const PRODUCT_CATALOG_CACHE_TTL_MS = 60 * 1000;
let productCatalogCacheValue: any | null = null;
let productCatalogCacheUntil = 0;

/** Accounts Payment Management mutations — role OR access[] includes accounts. */
const hasAccountsPaymentMutatorAccess = (req: Request): boolean => {
  const role = req.user?.role;
  if (role === 'account-management' || role === 'hr') return true;
  if (role === 'admin' || role === 'super-admin' || role === 'super-admin-manager') return true;
  if (req.dealer?.role === 'admin') return true;
  if (hasAdminPanelAccess(req)) return true;
  return canAccessSection(
    {
      role: req.user?.role ?? req.dealer?.role,
      access: (req.user as any)?.access ?? (req.dealer as any)?.access,
      username: req.user?.username ?? req.dealer?.username
    },
    'accounts'
  );
};

// Helper function to get product catalog
const getProductCatalogData = async (): Promise<any> => {
  try {
    const now = Date.now();
    if (productCatalogCacheValue && productCatalogCacheUntil > now) {
      return productCatalogCacheValue;
    }

    const config = await SystemConfig.findByPk('product_catalog');
    if (!config) {
      const normalized = normalizeProductCatalog(null);
      productCatalogCacheValue = normalized;
      productCatalogCacheUntil = now + PRODUCT_CATALOG_CACHE_TTL_MS;
      return normalized;
    }
    const catalog = typeof config.configValue === 'string' 
      ? JSON.parse(config.configValue) 
      : config.configValue;
    const normalized = normalizeProductCatalog(catalog);
    productCatalogCacheValue = normalized;
    productCatalogCacheUntil = now + PRODUCT_CATALOG_CACHE_TTL_MS;
    return normalized;
  } catch (error) {
    logError('Failed to get product catalog', error);
    return normalizeProductCatalog(null);
  }
};

/** PATCH may send partial products — merge DB row so PDF keys / brands validate correctly. */
const mergeProductsForValidation = (
  incoming: Record<string, unknown>,
  existing: unknown
): Record<string, unknown> => {
  if (!existing || typeof existing !== 'object') return incoming;
  const plain =
    typeof (existing as { toJSON?: () => Record<string, unknown> }).toJSON === 'function'
      ? (existing as { toJSON: () => Record<string, unknown> }).toJSON()
      : (existing as Record<string, unknown>);
  return { ...plain, ...incoming };
};

const shouldSkipPanelSizeCatalogCheck = (
  products: Record<string, unknown>,
  pdfRangeActive: boolean,
  panelSize: unknown
): boolean => {
  if (pdfRangeActive) return true;
  if (isAsPerTheSet(panelSize)) return true;
  if (isPdfPanelRangeDisplaySize(panelSize)) return true;
  const brand = String(products.panelBrand ?? products.panel_brand ?? '').trim().toLowerCase();
  if (brand === 'ina' && Boolean(products.pdfUsePanelSizeRange ?? products.pdf_use_panel_size_range)) {
    return true;
  }
  return false;
};

// Get product catalog for product selection
export const getProductCatalog = async (_req: Request, res: Response): Promise<void> => {
  try {
    const catalog = await getProductCatalogData();

    if (!catalog) {
      // Return default empty structure if no catalog exists
      const defaultCatalog = normalizeProductCatalog(null);
      res.json({
        success: true,
        data: defaultCatalog
      });
      return;
    }

    res.json({
      success: true,
      data: catalog
    });
  } catch (error) {
    logError('Get product catalog error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Helper function to validate product selection against catalog
const validateProductSelection = (products: any, catalog: any): { isValid: boolean; errors: string[] } => {
  const errors: string[] = [];

  if (!catalog) {
    // If no catalog exists, skip validation (allow any products)
    return { isValid: true, errors: [] };
  }

  if (isTataDcrPackageSet(products)) {
    const tataErrors = validateTataDcrProductSelection(products, catalog);
    return { isValid: tataErrors.length === 0, errors: tataErrors };
  }

  if (isCromptonDcrSet(products)) {
    const cromptonErrors = validateCromptonDcrProductSelection(products, catalog);
    return { isValid: cromptonErrors.length === 0, errors: cromptonErrors };
  }

  const pdfRangeActive = hasPdfPanelRangeKey(products);

  // Validate panel selection
  if (
    products.panelBrand &&
    catalog.panels?.brands &&
    !isAllowedPanelBrandForCatalog(products.panelBrand, catalog.panels.brands)
  ) {
    errors.push(`Invalid panel brand: ${products.panelBrand}`);
  }
  if (
    products.panelSize &&
    !shouldSkipPanelSizeCatalogCheck(products, pdfRangeActive, products.panelSize) &&
    catalog.panels?.sizes &&
    !isPanelSizeAllowed(products.panelSize, catalog.panels.sizes)
  ) {
    errors.push(`Invalid panel size: ${products.panelSize}`);
  }

  // Validate DCR panel selection
  if (
    products.dcrPanelBrand &&
    catalog.panels?.brands &&
    !isAllowedPanelBrandForCatalog(products.dcrPanelBrand, catalog.panels.brands)
  ) {
    errors.push(`Invalid DCR panel brand: ${products.dcrPanelBrand}`);
  }
  if (
    products.dcrPanelSize &&
    !shouldSkipPanelSizeCatalogCheck(products, pdfRangeActive, products.dcrPanelSize) &&
    catalog.panels?.sizes &&
    !isPanelSizeAllowed(products.dcrPanelSize, catalog.panels.sizes)
  ) {
    errors.push(`Invalid DCR panel size: ${products.dcrPanelSize}`);
  }

  // Validate non-DCR panel selection
  if (
    products.nonDcrPanelBrand &&
    catalog.panels?.brands &&
    !isAllowedPanelBrandForCatalog(products.nonDcrPanelBrand, catalog.panels.brands)
  ) {
    errors.push(`Invalid non-DCR panel brand: ${products.nonDcrPanelBrand}`);
  }
  if (
    products.nonDcrPanelSize &&
    !shouldSkipPanelSizeCatalogCheck(products, pdfRangeActive, products.nonDcrPanelSize) &&
    catalog.panels?.sizes &&
    !isPanelSizeAllowed(products.nonDcrPanelSize, catalog.panels.sizes)
  ) {
    errors.push(`Invalid non-DCR panel size: ${products.nonDcrPanelSize}`);
  }

  // Validate inverter selection
  // Only validate if catalog has defined options and allow custom values
  if (products.inverterType && catalog.inverters?.types && catalog.inverters.types.length > 0 && !catalog.inverters.types.includes(products.inverterType)) {
    errors.push(`Invalid inverter type: ${products.inverterType}`);
  }
  if (
    products.inverterBrand &&
    catalog.inverters?.brands &&
    catalog.inverters.brands.length > 0 &&
    !isAllowedInverterBrandForCatalog(products.inverterBrand, catalog.inverters.brands)
  ) {
    errors.push(`Invalid inverter brand: ${products.inverterBrand}`);
  }
  // Allow custom inverter sizes - only validate if catalog has sizes and user wants strict validation
  // For now, we allow any size to be entered even if not in catalog
  // if (products.inverterSize && catalog.inverters?.sizes && catalog.inverters.sizes.length > 0 && !catalog.inverters.sizes.includes(products.inverterSize)) {
  //   errors.push(`Invalid inverter size: ${products.inverterSize}`);
  // }

  // Validate structure selection
  if (
    products.structureType &&
    !isMonoRealStructure(products.structureType) &&
    catalog.structures?.types?.length > 0 &&
    !catalog.structures.types.includes(products.structureType)
  ) {
    errors.push(`Invalid structure type: ${products.structureType}`);
  }
  // Allow custom structure sizes even if not in catalog
  // if (products.structureSize && catalog.structures?.sizes && !catalog.structures.sizes.includes(products.structureSize)) {
  //   errors.push(`Invalid structure size: ${products.structureSize}`);
  // }

  // Validate meter selection
  if (
    products.meterBrand &&
    catalog.meters?.brands &&
    catalog.meters.brands.length > 0 &&
    !isAllowedMeterBrandForCatalog(products.meterBrand, catalog.meters.brands)
  ) {
    errors.push(`Invalid meter brand: ${products.meterBrand}`);
  }

  // Validate AC cable selection
  if (
    products.acCableBrand &&
    catalog.cables?.brands?.length > 0 &&
    !catalog.cables.brands.includes(products.acCableBrand)
  ) {
    errors.push(`Invalid AC cable brand: ${products.acCableBrand}`);
  }
  if (
    products.acCableSize &&
    catalog.cables?.sizes &&
    !isAllowedDisplayCableSize(products.acCableSize, catalog.cables.sizes)
  ) {
    errors.push(`Invalid AC cable size: ${products.acCableSize}`);
  }

  // Validate DC cable selection
  if (
    products.dcCableBrand &&
    catalog.cables?.brands?.length > 0 &&
    !catalog.cables.brands.includes(products.dcCableBrand)
  ) {
    errors.push(`Invalid DC cable brand: ${products.dcCableBrand}`);
  }
  if (
    products.dcCableSize &&
    catalog.cables?.sizes &&
    !isAllowedDisplayCableSize(products.dcCableSize, catalog.cables.sizes)
  ) {
    errors.push(`Invalid DC cable size: ${products.dcCableSize}`);
  }

  // Validate ACDB / DCDB — allow empty / “As per the set”; alias plain Havells (§85)
  if (products.acdb && !isAsPerTheSet(products.acdb)) {
    products.acdb = normalizeAcdbOption(products.acdb);
    if (catalog.acdb?.options?.length > 0 && !isAllowedAcdbOption(products.acdb, catalog.acdb.options)) {
      errors.push(`Invalid ACDB option: ${products.acdb}`);
    }
  }

  if (products.dcdb && !isAsPerTheSet(products.dcdb)) {
    products.dcdb = normalizeDcdbOption(products.dcdb);
    if (catalog.dcdb?.options?.length > 0 && !isAllowedDcdbOption(products.dcdb, catalog.dcdb.options)) {
      errors.push(`Invalid DCDB option: ${products.dcdb}`);
    }
  }

  // Validate custom panels if systemType is 'customize'
  if (products.systemType === 'customize' && products.customPanels) {
    for (const panel of products.customPanels) {
      if (panel.brand && catalog.panels?.brands && !isAllowedPanelBrandForCatalog(panel.brand, catalog.panels.brands)) {
        errors.push(`Invalid custom panel brand: ${panel.brand}`);
      }
      if (panel.size && catalog.panels?.sizes && !isPanelSizeAllowed(panel.size, catalog.panels.sizes)) {
        errors.push(`Invalid custom panel size: ${panel.size}`);
      }
    }
  }

  return {
    isValid: errors.length === 0,
    errors
  };
};

// Helper function to generate quotation ID
const generateQuotationId = (): string => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = 'QT-';
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

// Helper function to calculate pricing
const calculatePricing = (products: any, discount: number = 0, discountAmountOverride?: number) => {
  const panelPrice = Number(products.panelPrice || 0);
  const inverterPrice = Number(products.inverterPrice || 0);
  const structurePrice = Number(products.structurePrice || 0);
  const meterPrice = Number(products.meterPrice || 0);
  const acCablePrice = Number(products.acCablePrice || 0);
  const dcCablePrice = Number(products.dcCablePrice || 0);
  const acdbPrice = Number(products.acdbPrice || 0);
  const dcdbPrice = Number(products.dcdbPrice || 0);
  const batteryPrice = Number(products.batteryPrice || 0);

  const cablePrice = acCablePrice + dcCablePrice;
  const acdbDcdbPrice = acdbPrice + dcdbPrice;

  const subtotal = panelPrice + inverterPrice + structurePrice + meterPrice + 
                   cablePrice + acdbDcdbPrice + batteryPrice;

  const centralSubsidy = Number(products.centralSubsidy || 0);
  const stateSubsidy = Number(products.stateSubsidy || 0);
  const totalSubsidy = centralSubsidy + stateSubsidy;

  // Total subsidies
  const totalSubsidyAmount = totalSubsidy;
  // Amount after subsidies
  const amountAfterSubsidy = subtotal - totalSubsidy;
  // Discount is applied to amount after subsidy
  const hasDiscountAmountOverride =
    discountAmountOverride !== undefined && discountAmountOverride !== null && !isNaN(Number(discountAmountOverride));
  const discountAmount = hasDiscountAmountOverride
    ? Number(discountAmountOverride)
    : (amountAfterSubsidy * discount) / 100;
  const totalAmount = amountAfterSubsidy - discountAmount;
  const finalAmount = totalAmount;

  return {
    panelPrice,
    inverterPrice,
    structurePrice,
    meterPrice,
    cablePrice,
    acdbDcdbPrice,
    subtotal,
    centralSubsidy,
    stateSubsidy,
    totalSubsidy: totalSubsidyAmount,
    totalAmount,
    amountAfterSubsidy,
    discountAmount,
    finalAmount
  };
};

const calculatePaymentStatus = (paidAmount: number | null | undefined, totalAmount: number) => {
  const paid = Number(paidAmount);
  if (isNaN(paid) || paid <= 0) {
    return 'pending';
  }
  if (paid >= totalAmount) {
    return 'completed';
  }
  return 'partial';
};

/** Total paid across installment phases (normalized rows). */
const sumPhasePaidAmounts = (phases: PaymentPhaseRecord[]): number =>
  phases.reduce((sum, p) => sum + Number(p.paidAmount || 0), 0);

/**
 * Remaining = subtotal − discountAmount − bankFees − SUM(phase.paidAmount).
 * Matches Account Management / Dealer Payments (§CI / FE §76).
 * Do NOT use amountAfterSubsidy (stale completed / after-subsidy zero while installment gap remains).
 */
const remainingPaymentAgainstSubtotal = (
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

/** Optional server guard: Final Settlement only for cash / mix (Cash + loan), not loan-only. */
const rejectLoanOnlyFinalSettlement = (quotation: unknown, res: Response): boolean => {
  if (!isLoanOnlyPaymentType(quotation as any)) return false;
  res.status(400).json({
    success: false,
    error: {
      code: 'VAL_016',
      message: FINAL_SETTLEMENT_LOAN_ONLY_MESSAGE,
      details: [
        {
          field: 'paymentType',
          message: 'Allowed payment types for final settlement: cash, mix'
        }
      ]
    }
  });
  return true;
};

/** Effective payable after subsidy + discount write-off (cap for paid totals). */
const effectivePayableCap = (
  amountAfterSubsidyOrSubtotal: number | null | undefined,
  discountAmount: number | null | undefined = 0
): number => {
  const base = Number(amountAfterSubsidyOrSubtotal) || 0;
  const discount = Math.max(0, Number(discountAmount) || 0);
  return Math.max(0, base - discount);
};

/** Resolve remaining + status for API. Never claim completed / remaining 0 while unpaid gap exists.
 * Base = quotation subtotal (same as Accounts). When final settlement applied → remaining 0 + completed (§BB). */
const reconcilePaymentRemainingStatus = (
  storedStatus: string | null | undefined,
  subtotal: number,
  totalPaid: number,
  discountAmount: number,
  finalSettlementApplied?: boolean,
  finalSettlementAmount?: number | null,
  bankFees?: number | null
): { remaining: number; paymentStatus: 'pending' | 'partial' | 'completed' } => {
  const settlementAmountNum = Number(finalSettlementAmount);
  const settled =
    finalSettlementApplied === true ||
    (Number.isFinite(settlementAmountNum) && settlementAmountNum > 0);
  if (settled) {
    return { remaining: 0, paymentStatus: 'completed' };
  }
  const fees = Math.max(0, Number(bankFees) || 0);
  const remaining = remainingPaymentAgainstSubtotal(
    subtotal,
    totalPaid,
    discountAmount,
    fees
  );
  const paid = Number(totalPaid) || 0;
  if (remaining > 0.01) {
    return {
      remaining,
      paymentStatus: paid <= 0.01 ? 'pending' : 'partial'
    };
  }
  if (paid > 0.01 || fees > 0.01) {
    return { remaining: 0, paymentStatus: 'completed' };
  }
  if (storedStatus === 'completed') {
    return { remaining: 0, paymentStatus: 'completed' };
  }
  const payable = effectivePayableCap(subtotal, discountAmount);
  const derived = calculatePaymentStatus(paid, payable) as 'pending' | 'partial' | 'completed';
  return { remaining: 0, paymentStatus: derived };
};

/** Resolve amount-after-subsidy from quotation columns or subtotal − subsidies. */
const resolveAmountAfterSubsidy = (
  quotation: {
    subtotal?: number | null;
    amountAfterSubsidy?: number | null;
    centralSubsidy?: number | null;
    stateSubsidy?: number | null;
  },
  products?: { centralSubsidy?: number | null; stateSubsidy?: number | null } | null,
  subtotalOverride?: number
): number => {
  const subtotal =
    subtotalOverride !== undefined
      ? subtotalOverride
      : Number(quotation.subtotal || 0);
  const rawStored = (quotation as any).amountAfterSubsidy;
  const stored = Number(rawStored);
  // Prefer persisted amountAfterSubsidy unless it looks unset (0 while subtotal > 0).
  if (
    subtotalOverride === undefined &&
    rawStored !== undefined &&
    rawStored !== null &&
    Number.isFinite(stored) &&
    !(stored === 0 && subtotal > 0)
  ) {
    return Math.max(0, stored);
  }
  const central = Number(
    products?.centralSubsidy ?? quotation.centralSubsidy ?? 0
  );
  const state = Number(products?.stateSubsidy ?? quotation.stateSubsidy ?? 0);
  return Math.max(0, subtotal - central - state);
};

const calculatePhaseStatus = (paidAmount: number, amount: number): 'pending' | 'partial' | 'completed' => {
  if (paidAmount <= 0) return 'pending';
  if (amount > 0 && paidAmount >= amount) return 'completed';
  return 'partial';
};

const normalizeDateString = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
};

const normalizePaymentPhases = (phases: any[], updatedBy: string | null): PaymentPhaseRecord[] => {
  return phases
    .map((phase) => {
      const amount = Number(phase.amount ?? 0);
      const paidAmountRaw =
        phase.paidAmount ??
        phase.paid_amount ??
        phase.paidAmt ??
        phase.paid;
      const paidAmount = Number(paidAmountRaw ?? 0);
      const paymentMode = normalizePaymentModeInput(phase.paymentMode) ?? null;
      const computedStatus = calculatePhaseStatus(
        Number.isFinite(paidAmount) ? paidAmount : 0,
        Number.isFinite(amount) ? amount : 0
      );
      const inputStatus = phase.status ? String(phase.status) : undefined;
      const status: PaymentPhaseRecord['status'] =
        inputStatus && ['pending', 'partial', 'completed'].includes(inputStatus)
          ? (inputStatus as PaymentPhaseRecord['status'] === computedStatus ? (inputStatus as PaymentPhaseRecord['status']) : computedStatus)
          : computedStatus;

      const transactionIdRaw = phase.transactionId ?? phase.transaction_id;
      const noteRaw = phase.note;
      return {
        phaseNumber: Number(phase.phaseNumber),
        phaseName: String(phase.phaseName || '').trim(),
        amount: Number.isFinite(amount) ? amount : 0,
        paidAmount: Number.isFinite(paidAmount) ? paidAmount : 0,
        status,
        dueDate: toDateOnly(phase.dueDate ?? phase.due_date) ?? null,
        paymentDate: normalizeDateString(phase.paymentDate),
        paymentMode,
        transactionId: transactionIdRaw ? String(transactionIdRaw) : null,
        note:
          noteRaw === undefined || noteRaw === null || String(noteRaw).trim() === ''
            ? null
            : String(noteRaw).trim(),
        ...normalizeCollectFields(
          pickCollectInput(phase),
          paymentMode,
          Number.isFinite(paidAmount) ? paidAmount : 0
        ),
        updatedBy,
        updatedAt: new Date().toISOString()
      } as PaymentPhaseRecord;
    })
    .sort((a, b) => a.phaseNumber - b.phaseNumber);
};

const fetchPaymentPhasesByQuotationIds = async (quotationIds: string[]): Promise<Map<string, PaymentPhaseRecord[]>> => {
  const map = new Map<string, PaymentPhaseRecord[]>();
  if (!quotationIds.length) return map;

  const rows = await QuotationPaymentPhase.findAll({
    where: { quotationId: { [Op.in]: quotationIds } },
    order: [['quotationId', 'ASC'], ['phaseNumber', 'ASC']]
  });

  for (const row of rows as any[]) {
    const qId = String(row.quotationId);
    if (!map.has(qId)) map.set(qId, []);
    map.get(qId)!.push(serializePaymentPhaseRow(row));
  }

  return map;
};

const resolveActorForAudit = (req: Request): { actorId: string | null; actorRole: string | null } => {
  if (req.user?.id) return { actorId: req.user.id, actorRole: req.user.role || null };
  if (req.dealer?.id) return { actorId: req.dealer.id, actorRole: req.dealer.role || null };
  return { actorId: null, actorRole: null };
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

const normalizePhoneDigits = (value: unknown): string | null => {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length > 10) return digits.slice(-10);
  return null;
};

const resolveSellingPriceByName = async (name: string | null | undefined): Promise<number | null> => {
  if (!name) return null;
  const trimmed = String(name).trim();
  if (!trimmed) return null;
  const product = await Product.findOne({
    where: {
      name: {
        [Op.iLike]: trimmed
      }
    }
  });
  const sellingPrice = product?.selling_price;
  if (sellingPrice !== undefined && sellingPrice !== null) {
    return Number(sellingPrice);
  }
  const unitPrice = product?.unit_price;
  return unitPrice !== undefined && unitPrice !== null ? Number(unitPrice) : null;
};

const applySellingPricesForAgent = async (products: any): Promise<any> => {
  if (!products || typeof products !== 'object') {
    return products;
  }
  // Crompton DCR set uses package set-price from FE — do not overwrite with SKU matrix.
  if (isCromptonDcrSet(products)) {
    return products;
  }
  const updated = { ...products };

  const panelPrice = await resolveSellingPriceByName(products.panelBrand);
  if (panelPrice !== null) {
    const qty = Number(products.panelQuantity || 1);
    updated.panelPrice = panelPrice * (isNaN(qty) || qty <= 0 ? 1 : qty);
  }

  const inverterPrice = await resolveSellingPriceByName(products.inverterBrand);
  if (inverterPrice !== null) {
    updated.inverterPrice = inverterPrice;
  }

  let structurePrice = await resolveSellingPriceByName(products.structureType || products.structureSize);
  if (structurePrice === null && isMonoRealStructure(products.structureType)) {
    structurePrice = await resolveSellingPriceByName(GI_STRUCTURE);
  }
  if (structurePrice !== null) {
    updated.structurePrice = structurePrice;
  }

  const meterPrice = await resolveSellingPriceByName(products.meterBrand);
  if (meterPrice !== null) {
    updated.meterPrice = meterPrice;
  }

  const acCablePrice = await resolveSellingPriceByName(products.acCableBrand);
  if (acCablePrice !== null) {
    updated.acCablePrice = acCablePrice;
  }

  const dcCablePrice = await resolveSellingPriceByName(products.dcCableBrand);
  if (dcCablePrice !== null) {
    updated.dcCablePrice = dcCablePrice;
  }

  const acdbPrice = await resolveSellingPriceByName(products.acdb);
  if (acdbPrice !== null) {
    updated.acdbPrice = acdbPrice;
  }

  const dcdbPrice = await resolveSellingPriceByName(products.dcdb);
  if (dcdbPrice !== null) {
    updated.dcdbPrice = dcdbPrice;
  }

  const batteryPrice = await resolveSellingPriceByName(products.batteryCapacity);
  if (batteryPrice !== null) {
    updated.batteryPrice = batteryPrice;
  }

  if (Array.isArray(products.customPanels)) {
    updated.customPanels = await Promise.all(products.customPanels.map(async (panel: any) => {
      const panelUnitPrice = await resolveSellingPriceByName(panel.brand);
      if (panelUnitPrice === null) return panel;
      const qty = Number(panel.quantity || 1);
      return {
        ...panel,
        price: panelUnitPrice * (isNaN(qty) || qty <= 0 ? 1 : qty)
      };
    }));
  }

  return updated;
};

// Create quotation
export const createQuotation = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.dealer) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    let { 
      customerId, 
      customer, 
      products, 
      discount = 0,
      subtotal,           // Set price (complete package price) - MUST BE SAVED
      centralSubsidy,      // Individual central subsidy
      stateSubsidy,        // Individual state subsidy
      totalSubsidy,       // Total subsidy (central + state)
      amountAfterSubsidy,  // Amount after subsidy
      discountAmount,      // Discount amount
      totalAmount,         // Amount after discount (Subtotal - Subsidy - Discount) - MUST BE SAVED
      finalAmount,         // Final amount (Subtotal - Subsidy, discount NOT applied) - MUST BE SAVED
      pricing: bodyPricing,
      paymentMode,
      paidAmount,
      paymentDate,
      paymentStatus
    } = req.body;
    
    // Log entire request body for debugging (excluding sensitive data)
    logInfo('Create quotation request received', {
      hasCustomerId: !!customerId,
      hasCustomer: !!customer,
      hasProducts: !!products,
      discount,
      subtotal: subtotal,
      subtotalValue: typeof subtotal,
      totalAmount: totalAmount,
      totalAmountType: typeof totalAmount,
      finalAmount: finalAmount,
      finalAmountType: typeof finalAmount,
      centralSubsidy: centralSubsidy,
      stateSubsidy: stateSubsidy,
      totalSubsidy: totalSubsidy,
      hasPricingObject: !!bodyPricing,
      requestBodyKeys: Object.keys(req.body),
      productsSystemPrice: products?.systemPrice,
      productsSystemPriceType: typeof products?.systemPrice,
      // Log raw values from req.body to see what was actually received
      rawSubtotal: req.body.subtotal,
      rawTotalAmount: req.body.totalAmount,
      rawFinalAmount: req.body.finalAmount,
      rawProductsSystemPrice: req.body.products?.systemPrice,
      paymentMode,
      paidAmount,
      paymentDate,
      paymentStatus
    });

    const requestedDealerId = String(
      (req.body as any)?.dealerId ?? (req.body as any)?.dealer_id ?? (req.body as any)?.forDealerId ?? ''
    ).trim();
    let ownerDealerId = String(req.dealer.id);
    if (requestedDealerId && requestedDealerId !== ownerDealerId) {
      const targetDealer = await Dealer.findByPk(requestedDealerId);
      if (!targetDealer || targetDealer.role !== 'dealer' || targetDealer.isActive === false) {
        res.status(400).json({
          success: false,
          error: { code: 'VAL_DEALER', message: 'Select a valid dealer' }
        });
        return;
      }
      ownerDealerId = String(targetDealer.id);
    }

    // Handle customer creation if customer object is provided
    let finalCustomerId = customerId;
    if (customer && !customerId) {
      const normalizedLastName = (customer.lastName ?? '').trim();
      const normalizedEmail = (customer.email ?? '').trim();
      // Check if customer exists by mobile
      const customerNotes = String(customer.notes ?? customer.remarks ?? '').trim() || null;
      let existingCustomer = await Customer.findOne({ where: { mobile: customer.mobile } });
      if (!existingCustomer) {
        try {
          existingCustomer = await Customer.create({
            id: uuidv4(),
            firstName: customer.firstName,
            lastName: normalizedLastName,
            mobile: customer.mobile,
            email: normalizedEmail !== '' ? normalizedEmail : null,
            streetAddress: customer.address.street,
            city: customer.address.city,
            state: customer.address.state,
            pincode: customer.address.pincode,
            notes: customerNotes,
            dealerId: ownerDealerId
          });
        } catch (createErr: any) {
          const msg = String(createErr?.parent?.message || createErr?.message || '');
          if (customerNotes && /column\s+"notes"/i.test(msg)) {
            existingCustomer = await Customer.create({
              id: uuidv4(),
              firstName: customer.firstName,
              lastName: normalizedLastName,
              mobile: customer.mobile,
              email: normalizedEmail !== '' ? normalizedEmail : null,
              streetAddress: customer.address.street,
              city: customer.address.city,
              state: customer.address.state,
            pincode: customer.address.pincode,
            dealerId: ownerDealerId
          });
          } else {
            throw createErr;
          }
        }
      } else {
        const updatePayload: Record<string, unknown> = {
          firstName: customer.firstName,
          lastName: normalizedLastName,
          email: normalizedEmail !== '' ? normalizedEmail : null,
          streetAddress: customer.address.street,
          city: customer.address.city,
          state: customer.address.state,
          pincode: customer.address.pincode
        };
        if (customerNotes) {
          updatePayload.notes = customerNotes;
        }
        try {
          await existingCustomer.update(updatePayload);
        } catch (updateErr: any) {
          const msg = String(updateErr?.parent?.message || updateErr?.message || '');
          if (customerNotes && /column\s+"notes"/i.test(msg)) {
            delete updatePayload.notes;
            await existingCustomer.update(updatePayload);
          } else {
            throw updateErr;
          }
        }
      }
      finalCustomerId = existingCustomer.id;
    }

    if (!finalCustomerId) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_002',
          message: 'Customer ID or customer object is required'
        }
      });
      return;
    }

    // Verify customer belongs to the creating dealer, the selected dealer, or admin.
    const customerRecord = await Customer.findByPk(finalCustomerId);
    const customerDealerId = String(customerRecord?.dealerId || '');
    const customerAllowed =
      Boolean(customerRecord) &&
      (req.dealer.role === 'admin' ||
        customerDealerId === String(req.dealer.id) ||
        customerDealerId === ownerDealerId);

    if (!customerRecord || !customerAllowed) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Customer not found' }
      });
      return;
    }

    if (customerDealerId !== ownerDealerId) {
      await customerRecord.update({ dealerId: ownerDealerId });
    }

    // Source-of-truth duplicate guard: prevent creating another active quotation
    // for the same customer mobile/customer record — unless §23 additional/revise flags.
    const allowAdditional = isAdditionalQuotationRequest(req.body as Record<string, unknown>);
    const sourceQuotationId = resolveSourceQuotationId(req.body as Record<string, unknown>);
    const callingLeadId = resolveCallingLeadId(req.body as Record<string, unknown>);
    const bodyLeadSource = normalizeQuotationLeadSource(
      (req.body as any)?.leadSource ??
        (req.body as any)?.lead_source ??
        (req.body as any)?.sourceType ??
        (req.body as any)?.source_type
    );
    const leadSource =
      bodyLeadSource || (await resolveLeadSourceForCallingLeadId(callingLeadId));

    if (allowAdditional && sourceQuotationId) {
      const sourceWhere: any = { id: sourceQuotationId };
      if (req.dealer.role !== 'admin') {
        sourceWhere.dealerId = req.dealer.id;
      }
      const sourceQuotation = await Quotation.findOne({
        where: sourceWhere,
        attributes: ['id', 'dealerId', 'customerId']
      });
      if (!sourceQuotation) {
        res.status(400).json({
          success: false,
          error: {
            code: 'SOURCE_QUOTATION_MISSING',
            message: `sourceQuotationId ${sourceQuotationId} not found`
          }
        });
        return;
      }
      if (
        req.dealer.role !== 'admin' &&
        String(sourceQuotation.dealerId) !== String(req.dealer.id)
      ) {
        res.status(403).json({
          success: false,
          error: {
            code: 'SOURCE_QUOTATION_FORBIDDEN',
            message: 'sourceQuotationId is not owned by this dealer'
          }
        });
        return;
      }
    }

    if (!allowAdditional) {
      const duplicateWhere: any = {
        customerId: customerRecord.id,
        status: { [Op.notIn]: ['rejected', 'completed'] }
      };
      if (req.dealer.role !== 'admin') {
        duplicateWhere.dealerId = ownerDealerId;
      }
      const duplicateQuotation = await Quotation.findOne({
        where: duplicateWhere,
        attributes: ['id', 'status']
      });
      if (duplicateQuotation) {
        res.status(409).json({
          success: false,
          error: {
            code: 'CONFLICT_001',
            message: 'An active quotation already exists for this customer mobile',
            details: [{ field: 'customer.mobile', message: `Existing quotation: ${duplicateQuotation.id}` }]
          }
        });
        return;
      }
    }

    // Validate product selection against catalog
    const catalog = await getProductCatalogData();
    const validation = validateProductSelection(products, catalog);
    if (!validation.isValid) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_PRODUCT',
          message: 'Invalid product selection',
          details: validation.errors.map(error => ({ message: error }))
        }
      });
      return;
    }

    const isAgentPricing = req.user?.role === 'agent' || (req.user?.role === 'dealer' && req.dealer?.role !== 'admin');
    if (isAgentPricing) {
      try {
        products = await applySellingPricesForAgent(products);
      } catch (agentPriceError) {
        logError('Agent selling price lookup failed; using submitted product prices', agentPriceError, {
          dealerId: req.dealer?.id
        });
      }
    }

    const discountAmountInput = discountAmount ?? req.body.pricing?.discountAmount;
    // Calculate pricing breakdown first (needed for fallback calculation)
    const pricing = calculatePricing(products, discount, discountAmountInput);
    
    // Check multiple possible locations for pricing fields
    // Priority: frontend value (root level) > pricing object > products.systemPrice > products.subtotal > calculated value
    // Values are at root level: req.body.subtotal, req.body.totalAmount, req.body.finalAmount
    // Helper to check if value is valid (not undefined, not null, and > 0)
    const isValidValue = (val: any): boolean => {
      if (val === undefined || val === null || val === '') {
        return false;
      }
      const numVal = Number(val);
      return !isNaN(numVal) && numVal > 0;
    };
    
    // Helper to check if value is valid number (including 0, for finalAmount)
    const isValidNumber = (val: any): boolean => {
      if (val === undefined || val === null || val === '') {
        return false;
      }
      const numVal = Number(val);
      return !isNaN(numVal) && numVal >= 0;
    };
    
    // Log what we're checking for subtotal extraction
    logInfo('Extracting subtotal value - checking all sources', {
      'req.body.subtotal': req.body.subtotal,
      'req.body.subtotal type': typeof req.body.subtotal,
      'req.body.pricing?.subtotal': req.body.pricing?.subtotal,
      'products?.systemPrice': products?.systemPrice,
      'products?.systemPrice type': typeof products?.systemPrice,
      'products?.subtotal': products?.subtotal,
      'products?.totalAmount': products?.totalAmount,
      'pricing.subtotal (calculated)': pricing.subtotal,
      'isValidValue(req.body.subtotal)': isValidValue(req.body.subtotal),
      'isValidValue(products?.systemPrice)': isValidValue(products?.systemPrice),
      'extracted subtotal (from destructuring)': subtotal
    });
    
    const cromptonSetPrice = resolveDcrSetPriceForProducts(products as Record<string, unknown>);
    const subtotalValue = isValidValue(subtotal)
      ? Number(subtotal)
      : (isValidValue(req.body.pricing?.subtotal)
          ? Number(req.body.pricing.subtotal)
          : (isValidValue(products?.systemPrice)
              ? Number(products.systemPrice)
              : (isValidValue(products?.subtotal)
                  ? Number(products.subtotal)
                  : (isValidValue(products?.totalAmount)
                      ? Number(products.totalAmount)
                      : (cromptonSetPrice !== null
                          ? cromptonSetPrice
                          : pricing.subtotal)))));
    
    logInfo('Subtotal extraction result', {
      subtotalValue,
      source: isValidValue(subtotal) ? 'req.body.subtotal' 
        : isValidValue(req.body.pricing?.subtotal) ? 'req.body.pricing.subtotal'
        : isValidValue(products?.systemPrice) ? 'products.systemPrice'
        : isValidValue(products?.subtotal) ? 'products.subtotal'
        : isValidValue(products?.totalAmount) ? 'products.totalAmount'
        : 'calculated (pricing.subtotal)'
    });
    
    const totalAmountValue = isValidNumber(totalAmount)
      ? Number(totalAmount)
      : (isValidNumber(req.body.pricing?.totalAmount)
          ? Number(req.body.pricing.totalAmount)
          : (isValidNumber(products?.totalAmount)
              ? Number(products.totalAmount)
              : null));
    
    const finalAmountValue = isValidNumber(finalAmount)
      ? Number(finalAmount)
      : (isValidNumber(req.body.pricing?.finalAmount)
          ? Number(req.body.pricing.finalAmount)
          : (isValidNumber(products?.finalAmount)
              ? Number(products.finalAmount)
              : null));
    
    // Log received values for debugging
    logInfo('Quotation pricing validation', {
      subtotalFromBody: subtotal,
      totalAmountFromBody: totalAmount,
      finalAmountFromBody: finalAmount,
      subtotalType: typeof subtotal,
      totalAmountType: typeof totalAmount,
      finalAmountType: typeof finalAmount,
      subtotalFromPricing: req.body.pricing?.subtotal,
      totalAmountFromPricing: req.body.pricing?.totalAmount,
      finalAmountFromPricing: req.body.pricing?.finalAmount,
      productsSystemPrice: products?.systemPrice,
      productsSubtotal: products?.subtotal,
      productsTotalAmount: products?.totalAmount,
      calculatedSubtotal: pricing.subtotal,
      finalSubtotalValue: subtotalValue,
      finalTotalAmountValue: totalAmountValue,
      finalFinalAmountValue: finalAmountValue,
      reqBodyRaw: JSON.stringify({
        subtotal: req.body.subtotal,
        totalAmount: req.body.totalAmount,
        finalAmount: req.body.finalAmount,
        productsSystemPrice: req.body.products?.systemPrice
      })
    });
    
    // Validate subtotal - use the extracted value (which already has fallback logic)
    const validatedSubtotal = Number(subtotalValue);
    
    // Check if subtotal is valid
    if (isNaN(validatedSubtotal)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Subtotal is required and must be a valid number',
          details: [{
            field: 'subtotal',
            message: `Subtotal must be a number. Received: ${subtotalValue}, Type: ${typeof subtotalValue}`
          }]
        }
      });
      return;
    }
    
    if (validatedSubtotal <= 0) {
      // Provide detailed error message showing what was received
      const receivedValues = {
        'req.body.subtotal': req.body.subtotal,
        'req.body.pricing?.subtotal': req.body.pricing?.subtotal,
        'products.subtotal': products?.subtotal,
        'products.systemPrice': products?.systemPrice,
        'products.totalAmount': products?.totalAmount,
        'calculated (pricing.subtotal)': pricing.subtotal,
        'extracted subtotalValue': subtotalValue
      };
      
      // Log the full request body for debugging (excluding sensitive data)
      logError('Subtotal validation failed', {
        receivedValues,
        requestBodyKeys: Object.keys(req.body),
        productsKeys: products ? Object.keys(products) : null,
        subtotalValue,
        validatedSubtotal
      });
      
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Subtotal is required and must be greater than 0',
          details: [{
            field: 'subtotal',
            message: `Subtotal must be greater than 0. Please provide 'subtotal' in the request body at the root level. Current value: ${validatedSubtotal}, Calculated from components: ${pricing.subtotal}`,
            receivedValues: receivedValues,
            suggestion: 'Send subtotal at root level: { "subtotal": 240000, "totalAmount": 162000, "finalAmount": 162000, ... }',
            help: 'The subtotal field must be included at the root level of the request body, not nested in products or pricing objects.'
          }]
        }
      });
      return;
    }

    // Commercial DCR/BOTH have no subsidy: force 0 and do not deduct from subtotal.
    const isCommercial = isCommercialRequestBody(req.body);
    const normalizedCentralSubsidy = isCommercial
      ? 0
      : Number(centralSubsidy ?? req.body.pricing?.centralSubsidy ?? products?.centralSubsidy ?? 0);
    const normalizedStateSubsidy = isCommercial
      ? 0
      : Number(stateSubsidy ?? req.body.pricing?.stateSubsidy ?? products?.stateSubsidy ?? 0);
    const normalizedTotalSubsidy = isCommercial
      ? 0
      : Number(totalSubsidy ?? req.body.pricing?.totalSubsidy ?? (normalizedCentralSubsidy + normalizedStateSubsidy));
    const normalizedAmountAfterSubsidy = isCommercial
      ? validatedSubtotal
      : Number(amountAfterSubsidy ?? req.body.pricing?.amountAfterSubsidy ?? (validatedSubtotal - normalizedTotalSubsidy));
    const parsedDiscountAmount = discountAmountInput !== undefined && discountAmountInput !== null && discountAmountInput !== ''
      ? Number(discountAmountInput)
      : NaN;
    const computedDiscountAmount = !isNaN(parsedDiscountAmount)
      ? parsedDiscountAmount
      : (normalizedAmountAfterSubsidy * Number(discount || 0)) / 100;
    const computedTotalAmount = normalizedAmountAfterSubsidy - computedDiscountAmount;
    const computedFinalAmount = computedTotalAmount;

    const validatedTotalAmount = totalAmountValue !== undefined && totalAmountValue !== null
      ? Number(totalAmountValue)
      : computedTotalAmount;
    const validatedFinalAmount = finalAmountValue !== undefined && finalAmountValue !== null
      ? Number(finalAmountValue)
      : computedFinalAmount;

    if (isNaN(validatedTotalAmount) || isNaN(validatedFinalAmount)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_002',
          message: 'Total amount or final amount is invalid',
          details: [{
            field: 'pricing',
            message: 'Total amount and final amount must be valid numbers'
          }]
        }
      });
      return;
    }

    // Use computed values so discountAmount always applies
    const finalPricing = {
      ...pricing,
      subtotal: validatedSubtotal,                    // Set price (complete package price)
      totalAmount: validatedTotalAmount,             // Amount after discount (Subtotal - Subsidy - Discount)
      finalAmount: validatedFinalAmount,              // Final amount after discount
      centralSubsidy: normalizedCentralSubsidy,
      stateSubsidy: normalizedStateSubsidy,
      totalSubsidy: normalizedTotalSubsidy,
      amountAfterSubsidy: normalizedAmountAfterSubsidy,
      discountAmount: computedDiscountAmount
    };

    // Generate quotation ID
    let quotationId = generateQuotationId();
    // Ensure unique ID
    while (await Quotation.findByPk(quotationId)) {
      quotationId = generateQuotationId();
    }

    const validUntil = computeQuotationValidUntil(new Date());

    const normalizedPaidAmount = paidAmount !== undefined && paidAmount !== null
      ? Number(paidAmount)
      : null;
    const normalizedPaymentStatus = normalizedPaidAmount !== null
      ? calculatePaymentStatus(normalizedPaidAmount, validatedTotalAmount)
      : (paymentStatus ?? null);

    const quotationCreateNotes = resolveQuotationCreateNotes(
      req.body as Record<string, unknown>,
      sourceQuotationId
    );

    const dealerOfficeRow = await Dealer.findByPk(ownerDealerId, { attributes: ['officeLocation'] });
    const officeLocation = (dealerOfficeRow as any)?.officeLocation ?? null;

    // Create quotation - MUST save all pricing fields from frontend
    const quotation = await Quotation.create({
      id: quotationId,
      dealerId: ownerDealerId,
      customerId: finalCustomerId,
      officeLocation,
      systemType: products.systemType,
      status: 'pending',
      discount,
      subtotal: finalPricing.subtotal,                    // Set price (complete package price)
      totalAmount: finalPricing.totalAmount,             // Amount after discount (Subtotal - Subsidy - Discount)
      finalAmount: finalPricing.finalAmount,              // Final amount (Subtotal - Subsidy, discount NOT applied)
      centralSubsidy: finalPricing.centralSubsidy,       // Central government subsidy
      stateSubsidy: finalPricing.stateSubsidy,           // State subsidy
      totalSubsidy: finalPricing.totalSubsidy,           // Total subsidy (central + state)
      amountAfterSubsidy: finalPricing.amountAfterSubsidy, // Amount after subsidy
      discountAmount: finalPricing.discountAmount,       // Discount amount
      paymentMode: paymentMode ?? null,
      paidAmount: normalizedPaidAmount,
      paymentDate: paymentDate ?? null,
      paymentStatus: normalizedPaymentStatus,
      sourceQuotationId: sourceQuotationId || null,
      callingLeadId: callingLeadId || null,
      leadSource,
      notes: quotationCreateNotes,
      isCurrent: true,
      validUntil
    });

    // §23: new row is Current; demote other quotations for same customer (keep old rows)
    try {
      await markQuotationAsCurrentForCustomer(finalCustomerId, quotation.id);
    } catch (currentErr) {
      logError('Mark quotation current on create failed (non-fatal)', currentErr, {
        quotationId: quotation.id,
        customerId: finalCustomerId
      });
    }

    const normalizedPhase = products.phase || '1-Phase';

    // Create quotation products
    logInfo('Saving quotation products phase', {
      quotationId: quotation.id,
      phase: normalizedPhase
    });
    const packageProducts = preserveCromptonSetIdentity(
      normalizeInaPackageProductFields(products as Record<string, unknown>)
    );
    const pdfPersistFields = buildQuotationProductPdfPersistFields(packageProducts);
    const inaPersistFields = buildQuotationProductInaPersistFields(packageProducts);

    await QuotationProduct.create({
      id: uuidv4(),
      quotationId: quotation.id,
      systemType: products.systemType,
      phase: normalizedPhase,
      ...pdfPersistFields,
      ...inaPersistFields,
      panelBrand: packageProducts.panelBrand ?? products.panelBrand,
      panelSize: products.panelSize,
      panelQuantity: products.panelQuantity, // extra +1 allowed when pdfPanelRangeKey is set (§BI) — never clamp
      panelPrice: products.panelPrice,
      dcrPanelBrand: packageProducts.dcrPanelBrand ?? products.dcrPanelBrand,
      dcrPanelSize: products.dcrPanelSize,
      dcrPanelQuantity: products.dcrPanelQuantity,
      nonDcrPanelBrand: products.nonDcrPanelBrand,
      nonDcrPanelSize: products.nonDcrPanelSize,
      nonDcrPanelQuantity: products.nonDcrPanelQuantity,
      inverterType: products.inverterType,
      inverterBrand: packageProducts.inverterBrand ?? products.inverterBrand,
      inverterSize: packageProducts.inverterSize ?? products.inverterSize,
      inverterPrice: products.inverterPrice,
      structureType: normalizeStructureType(products.structureType ?? products.structure_type),
      structureSize: products.structureSize,
      structurePrice: products.structurePrice,
      meterBrand: products.meterBrand,
      meterPrice: products.meterPrice,
      acCableBrand: products.acCableBrand,
      acCableSize: products.acCableSize,
      acCablePrice: products.acCablePrice,
      dcCableBrand: products.dcCableBrand,
      dcCableSize: products.dcCableSize,
      dcCablePrice: products.dcCablePrice,
      acdb: packageProducts.acdb ?? products.acdb,
      acdbPrice: products.acdbPrice,
      dcdb: packageProducts.dcdb ?? products.dcdb,
      dcdbPrice: products.dcdbPrice,
      earthingWireSize:
        String(products.earthingWireSize ?? products.earthing_wire_size ?? '').trim() || 'As per Set',
      earthingWireBrand:
        String(products.earthingWireBrand ?? products.earthing_wire_brand ?? '').trim() || 'JMP',
      hybridInverter: products.hybridInverter ?? products.hybrid_inverter,
      batteryCapacity: products.batteryCapacity ?? products.battery_capacity,
      batteryPrice: products.batteryPrice ?? products.battery_price,
      includeLithiumBattery:
        parseInaDcrPackageFlag(products.includeLithiumBattery ?? products.include_lithium_battery) ??
        Boolean(
          String(products.batteryCapacity ?? products.battery_capacity ?? '').trim() ||
            Number(products.batteryPrice ?? products.battery_price ?? 0) > 0
        ),
      centralSubsidy: finalPricing.centralSubsidy,
      stateSubsidy: finalPricing.stateSubsidy,
      subtotal: finalPricing.subtotal,        // Set price (complete package price)
      totalAmount: finalPricing.totalAmount,  // Amount after discount (Subtotal - Subsidy - Discount)
      finalAmount: finalPricing.finalAmount   // Final amount (Subtotal - Subsidy, discount NOT applied)
    });

    // Handle custom panels if systemType is 'customize'
    if (products.systemType === 'customize' && products.customPanels) {
      for (const panel of products.customPanels) {
        await CustomPanel.create({
          id: uuidv4(),
          quotationId: quotation.id,
          brand: panel.brand,
          size: panel.size,
          quantity: panel.quantity,
          type: panel.type,
          price: panel.price
        });
      }
    }

    try {
      await persistQuotationSystemKw(quotation.id, quotation.systemType);
    } catch (persistErr) {
      logError('Persist system_kw on create failed (non-fatal)', persistErr, { quotationId: quotation.id });
    }

    logInfo('Quotation created', { quotationId: quotation.id, dealerId: quotation.dealerId });

    res.status(201).json({
      success: true,
      data: {
        id: quotation.id,
        dealerId: quotation.dealerId,
        customerId: quotation.customerId,
        systemType: quotation.systemType,
        status: quotation.status,
        discount: quotation.discount,
        paymentMode: quotation.paymentMode,
        paymentType: (quotation as any).paymentType || null,
        paidAmount: quotation.paidAmount ? Number(quotation.paidAmount) : null,
        paymentDate: quotation.paymentDate,
        paymentStatus: quotation.paymentStatus,
        pricing: {
          subtotal: Number(quotation.subtotal),              // Set price (complete package price)
          totalAmount: Number(quotation.totalAmount),       // Amount after discount (Subtotal - Subsidy - Discount)
          finalAmount: Number(quotation.finalAmount),       // Final amount (Subtotal - Subsidy, discount NOT applied)
          centralSubsidy: Number((quotation as any).centralSubsidy || finalPricing.centralSubsidy || 0),
          stateSubsidy: Number((quotation as any).stateSubsidy || finalPricing.stateSubsidy || 0),
          totalSubsidy: Number((quotation as any).totalSubsidy || finalPricing.totalSubsidy || 0),
          amountAfterSubsidy: Number((quotation as any).amountAfterSubsidy || finalPricing.amountAfterSubsidy || 0),
          discountAmount: Number((quotation as any).discountAmount || finalPricing.discountAmount || 0),
          // Component prices for display
          panelPrice: finalPricing.panelPrice,
          inverterPrice: finalPricing.inverterPrice,
          structurePrice: finalPricing.structurePrice,
          meterPrice: finalPricing.meterPrice,
          cablePrice: finalPricing.cablePrice,
          acdbDcdbPrice: finalPricing.acdbDcdbPrice
        },
        sourceQuotationId: (quotation as any).sourceQuotationId || null,
        source_quotation_id: (quotation as any).sourceQuotationId || null,
        ...quotationCallingLeadApiFields(quotation as any),
        notes: (quotation as any).notes || null,
        isCurrent: true,
        is_current: true,
        ...quotationProposalDateApiFields(quotation)
      }
    });
  } catch (error) {
    const errMessage = error instanceof Error ? error.message : String(error);
    logError('Create quotation error', error, {
      dealerId: req.dealer?.id,
      message: errMessage
    });
    const exposeDetail = process.env.NODE_ENV === 'development' || process.env.EXPOSE_API_ERRORS === 'true';
    res.status(500).json({
      success: false,
      error: {
        code: 'SYS_001',
        message: exposeDetail ? errMessage : 'Internal server error'
      }
    });
  }
};

/** Allowed ORDER BY columns for quotation lists (avoids invalid column SQL errors). */
const QUOTATION_LIST_SORT_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'id',
  'status',
  'validUntil',
  'dealerId',
  'subtotal',
  'totalAmount',
  'finalAmount',
  'discount',
  'approvedAt',
  'installationStatus',
  'installationReleasedAt'
]);

/** Everyone scope — all approved quotations across dealers (Payment Management). */
export const getAccountManagementQuotations = async (req: Request, res: Response): Promise<void> => {
  (req as Request & { __accountsAllApprovedQuotations?: boolean }).__accountsAllApprovedQuotations = true;
  if (!req.query.status) {
    req.query.status = 'approved';
  }
  return getQuotations(req, res);
};

// Get quotations with pagination
export const getQuotations = async (req: Request, res: Response): Promise<void> => {
  try {
    // Authorization is handled by middleware (authorizeDealerAdminOrVisitor)
    const listAllApprovedAccounts = !!(req as Request & { __accountsAllApprovedQuotations?: boolean })
      .__accountsAllApprovedQuotations;
    const page = parseInt(req.query.page as string) || 1;
    const limitParam = req.query.limit as string | undefined;
    const wantsReleasedInstallerList = isReleasedToInstallerListQuery(req.query as Record<string, unknown>);
    // §CQ — default 250 (match FE progressive pages); never unbounded.
    const limit = limitParam
      ? Math.min(Math.max(parseInt(limitParam, 10) || 20, 1), 1000)
      : 250;
    const offset = limit ? (page - 1) * limit : undefined;
    // §86 / §CQ — list GETs default includeMedia/includeVisits false
    const { includeMedia, includeVisits } = listQueryFromReq(req);
    const status = req.query.status as string;
    const search = req.query.search as string;
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;
    const paymentType = (req.query.paymentType as string | undefined) || (req.query.paymentMode as string | undefined);
    const paymentStatus = req.query.paymentStatus as string | undefined;
    const requestedSortBy = ((req.query.sortBy as string) || 'createdAt').trim();
    const safeSortBy = QUOTATION_LIST_SORT_FIELDS.has(requestedSortBy) ? requestedSortBy : 'createdAt';
    const sortDirRaw = ((req.query.sortOrder as string) || 'desc').toUpperCase();
    const sortOrder = sortDirRaw === 'ASC' ? 'ASC' : 'DESC';

    // Account-management approved list — not the dealer quotation dashboard (§G).
    const isAccountManager = isOpsAccountManagerView(req);
    if (isAccountManager && status && status !== 'approved') {
      res.status(403).json({
        success: false,
        error: {
          code: 'AUTH_004',
          message: 'Insufficient permissions. Only approved quotations are available.'
        }
      });
      return;
    }

    // Admins can see all quotations, dealers only see their own, visitors see quotations from their visits
    // Account managers only see approved quotations
    let where: any = {};
    if (listAllApprovedAccounts) {
      where.status = 'approved';
    } else if (isAccountManager) {
      // Account managers can only see approved quotations
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      // Prefer dealer scope when access includes quotation (even if visitor is also attached).
      where = { dealerId: req.dealer.id };
    } else if (req.visitor) {
      // Visitors can only see quotations from their assigned visits
      const visitorAssignments = await VisitAssignment.findAll({
        where: { visitorId: req.visitor.id },
        attributes: ['visitId']
      });
      const visitIds = visitorAssignments.map(a => a.visitId);
      if (visitIds.length === 0) {
        // No visits assigned, return empty result
        res.json({
          success: true,
          data: {
            quotations: [],
            pagination: {
              page,
              limit,
              total: 0,
              totalPages: 0,
              hasNext: false,
              hasPrev: false
            }
          }
        });
        return;
      }
      const visits = await Visit.findAll({
        where: { id: visitIds },
        attributes: ['quotationId']
      });
      const quotationIds = visits.map(v => (v as any).quotationId).filter(Boolean);
      if (quotationIds.length === 0) {
        res.json({
          success: true,
          data: {
            quotations: [],
            pagination: {
              page,
              limit,
              total: 0,
              totalPages: 0,
              hasNext: false,
              hasPrev: false
            }
          }
        });
        return;
      }
      where.id = quotationIds;
    } else if (req.dealer) {
      // Dealers and admins
      where = req.dealer.role === 'admin' ? {} : { dealerId: req.dealer.id };
    } else if (req.user) {
      const isInventoryAdmin = req.user.role === 'admin' || req.user.role === 'super-admin' || req.user.role === 'super-admin-manager';
      const isInventoryAgent = req.user.role === 'agent' || req.user.role === 'account';
      if (isInventoryAdmin) {
        where = {};
      } else if (isInventoryAgent) {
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
                totalPages: 0,
                hasNext: false,
                hasPrev: false
              }
            }
          });
          return;
        }
        where.dealerId = mappedDealerId;
      }
    }

    // Account managers / accounts-everyone list cannot override status filter - approved only.
    // For others, allow status filter from query params.
    // §CG / FE §CB — dealer Payments: status=approved includes settled / completed / remaining 0.
    // Never filter finalSettlementApplied / paymentStatus unless the client sends paymentStatus=.
    // Keep paymentPhases even when includeMedia=false (phases are not media).
    if (!isAccountManager && !listAllApprovedAccounts && status) {
      where.status = status;
    }

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt[Op.gte] = new Date(startDate);
      if (endDate) where.createdAt[Op.lte] = new Date(endDate);
    }
    if (paymentType) {
      where[Op.or] = [
        ...(Array.isArray(where[Op.or]) ? where[Op.or] : []),
        { paymentType },
        { paymentMode: paymentType }
      ];
    }
    if (paymentStatus) {
      where.paymentStatus = paymentStatus;
    }

    // Accounts list: Everyone sees every dealer. Selected one / Only there do not.
    if (listAllApprovedAccounts || isAccountManager) {
      const permCtx = await buildWorkflowPermissionContext(req);
      const accountsScope = resolveAccountsListScopeFilter(permCtx.moduleFieldPermissions, permCtx);
      if (accountsScope.kind === 'none') {
        res.json({
          success: true,
          data: {
            quotations: [],
            pagination: {
              page,
              limit,
              total: 0,
              totalPages: 0,
              hasNext: false,
              hasPrev: false
            }
          }
        });
        return;
      }
      if (accountsScope.kind === 'dealerIds') {
        where.dealerId = { [Op.in]: accountsScope.dealerIds };
      } else if (accountsScope.kind === 'self') {
        where.dealerId = accountsScope.dealerId;
      } else if (accountsScope.kind === 'office') {
        const selfId = String(permCtx.userId || '').trim();
        where[Op.and] = [
          ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
          {
            [Op.or]: [
              { officeLocation: accountsScope.officeLocation },
              ...(selfId
                ? [
                    {
                      dealerId: selfId,
                      [Op.or]: [{ officeLocation: null }, { officeLocation: '' }]
                    }
                  ]
                : [])
            ]
          }
        ];
      }
      if (!permCtx.viewerIsAdmin && permCtx.divisionAccess === 'none') {
        res.json({
          success: true,
          data: {
            quotations: [],
            pagination: {
              page,
              limit,
              total: 0,
              totalPages: 0,
              hasNext: false,
              hasPrev: false
            }
          }
        });
        return;
      }
      if (!permCtx.viewerIsAdmin && permCtx.divisionAccess === 'selected') {
        if (!permCtx.officeLocation) {
          res.json({
            success: true,
            data: {
              quotations: [],
              pagination: {
                page,
                limit,
                total: 0,
                totalPages: 0,
                hasNext: false,
                hasPrev: false
              }
            }
          });
          return;
        }
        where[Op.and] = [
          ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
          Sequelize.where(
            Sequelize.fn('lower', Sequelize.col('Quotation.officeLocation')),
            String(permCtx.officeLocation).toLowerCase()
          )
        ];
      }
    }

    // §84 — Ad Source filter (social | normal | all)
    const adSourceRaw = String(
      req.query.adSource ?? req.query.ad_source ?? req.query.leadSource ?? req.query.lead_source ?? 'all'
    )
      .trim()
      .toLowerCase();
    if (adSourceRaw === 'social' || adSourceRaw === 'social_media' || adSourceRaw === 'ad') {
      where.leadSource = 'social';
    } else if (
      adSourceRaw === 'normal' ||
      adSourceRaw === 'calling' ||
      adSourceRaw === 'calling_data'
    ) {
      where[Op.and] = [
        ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
        {
          [Op.or]: [
            { leadSource: { [Op.is]: null } },
            { leadSource: { [Op.ne]: 'social' } }
          ]
        }
      ];
    }
    if (wantsReleasedInstallerList) {
      if (!where.status) where.status = 'approved';
      where[Op.and] = [
        ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
        buildReleasedToInstallerWhere()
      ];
    }

    const listOrder: [string, string][] =
      wantsReleasedInstallerList && safeSortBy === 'createdAt'
        ? [['installationReleasedAt', 'DESC'], ['createdAt', 'DESC']]
        : [[safeSortBy, sortOrder]];

    const cities = parseCityFilter(req.query as Record<string, unknown>);

    const listIncludes = [
      {
        model: Customer,
        as: 'customer',
        attributes: ['id', 'firstName', 'lastName', 'mobile', 'email', 'streetAddress', 'city', 'state', 'pincode'],
        required: cities.length > 0,
        ...(cities.length ? { where: cityInFilterWhere(cities, 'city') } : {})
      },
      {
        model: QuotationProduct,
        as: 'products',
        required: false
      },
      // customPanels batched after find (avoid Sequelize separate:true N+1)
      ...(includeMedia
        ? [
            {
              model: QuotationDocument,
              as: 'documents',
              required: false
            }
          ]
        : []),
      {
        model: Dealer,
        as: 'dealer',
        attributes: ['id', 'firstName', 'lastName', 'email', 'mobile', 'username', 'role'],
        required: false
      }
    ];

    // Count and page run together; the count skips joins it does not filter on.
    const findPage = async (pageWhere: any, countIncludes: any[]) => {
      const [rows, count] = await Promise.all([
        Quotation.findAll({
          where: pageWhere,
          include: listIncludes,
          limit,
          offset,
          order: listOrder,
          attributes: { exclude: ['systemHistory', 'subsidyCheques'] }
        }),
        Quotation.count({ where: pageWhere, include: countIncludes })
      ]);
      return { rows, count };
    };
    const customerCountIncludes = [{ ...listIncludes[0], attributes: [] }];
    let quotations;
    if (search) {
      // Search by quotation ID or customer name/mobile
      const whereWithSearch: any = {
        ...where,
        [Op.and]: [
          ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
          {
            [Op.or]: [
              { id: { [Op.iLike]: `%${search}%` } },
              Sequelize.where(Sequelize.col('customer.firstName'), { [Op.iLike]: `%${search}%` }),
              Sequelize.where(Sequelize.col('customer.lastName'), { [Op.iLike]: `%${search}%` }),
              Sequelize.where(Sequelize.col('customer.mobile'), { [Op.iLike]: `%${search}%` })
            ]
          }
        ]
      };
      quotations = await findPage(whereWithSearch, customerCountIncludes);
    } else {
      quotations = await findPage(where, cities.length ? customerCountIncludes : []);
    }

    const quotationIds = quotations.rows.map((q: any) => String(q.id));
    // Accounts Manage needs PI echo even when includeMedia=false; dealer lists skip S3.
    const needListPi = includeMedia || isAccountManager || listAllApprovedAccounts;
    const needListOtp = includeMedia;
    const needMeterUrls = includeMedia;
    const [phaseMap, documentUrlByValue, meterUrlMap, stepOtpByQuotationId, piByQuotationId, siteAdditionByQuotationId, dealerOfficeOtherByQuotationId, customPanelRows] = await Promise.all([
      fetchPaymentPhasesByQuotationIds(quotationIds),
      includeMedia
        ? prefetchQuotationDocumentSignedUrls(quotations.rows.map((q: any) => (q as any).documents))
        : Promise.resolve(new Map()),
      needMeterUrls
        ? resolveBrowsableMediaUrlMap(
            quotations.rows.map((q: any) => (q as any).meterDocumentImageUrl),
            METER_DOC_PRESIGN_TTL_SECONDS
          )
        : Promise.resolve(new Map()),
      needListOtp ? loadStepOtpVerificationsMap(quotationIds) : Promise.resolve(new Map()),
      needListPi ? loadPiUploadFieldsMap(quotationIds) : Promise.resolve(new Map()),
      loadSiteAdditionFieldsMap(quotationIds),
      loadDealerOfficeOtherExpenseFieldsMap(quotationIds),
      quotationIds.length
        ? CustomPanel.findAll({ where: { quotationId: { [Op.in]: quotationIds } } })
        : Promise.resolve([])
    ]);
    const customPanelsByQuotationId = new Map<string, any[]>();
    for (const panel of customPanelRows as any[]) {
      const qid = String(panel.quotationId);
      if (!customPanelsByQuotationId.has(qid)) customPanelsByQuotationId.set(qid, []);
      customPanelsByQuotationId.get(qid)!.push(panel);
    }

    const formattedQuotations = await Promise.all(quotations.rows.map(async q => {
      const customer = (q as any).customer;
      const products = (q as any).products;
      const dealer = (q as any).dealer;
      const documents = includeMedia ? (q as any).documents : null;
      const phaseRows = phaseMap.get(String(q.id)) || ((q as any).paymentPhases || []);
      const resolvedDocuments = includeMedia
        ? await resolveQuotationDocumentUrls(documents, {
            urlByValue: documentUrlByValue
          })
        : {};
      
      // Calculate pricing if products exist
      const pricing = products 
        ? calculatePricing(products, q.discount, (q as any).discountAmount)
        : null;

      const remainingBaseSubtotal = pickQuotationSubtotalForPayments(
        (typeof (q as any).get === 'function'
          ? (q as any).get({ plain: true })
          : q) as Record<string, unknown>
      );
      const totalPaidForRemaining = sumPhasePaidAmounts(phaseRows as PaymentPhaseRecord[]);
      const { remaining: remainingAmount, paymentStatus: reconciledPaymentStatus } =
        reconcilePaymentRemainingStatus(
          q.paymentStatus,
          remainingBaseSubtotal,
          totalPaidForRemaining,
          Number((q as any).discountAmount || 0),
          !!(q as any).finalSettlementApplied,
          (q as any).finalSettlementAmount != null
            ? Number((q as any).finalSettlementAmount)
            : null,
          readBankFeesFromRow(q as any)
        );
      const qAny = q as any;
      const row =
        typeof qAny.get === 'function'
          ? (qAny.get({ plain: true }) as Record<string, unknown>)
          : (q as unknown as Record<string, unknown>);
      const resolvedDocsAny = (resolvedDocuments || {}) as any;
      const prefillPhoneNumber =
        resolvedDocsAny.phoneNumber ??
        resolvedDocsAny.phone_number ??
        customer?.mobile ??
        null;
      const prefillEmailId =
        resolvedDocsAny.emailId ??
        resolvedDocsAny.email_id ??
        customer?.email ??
        null;
      const prefillElectricityKno =
        resolvedDocsAny.electricityKno ??
        resolvedDocsAny.electricity_kno ??
        null;
      const customerTypeValue =
        (row as any).customerType ??
        (row as any).customer_type ??
        null;

      const installationPayload = {
        documents: {},
        installationDocuments: {},
        installationFieldUrls: {},
        installationPhotoUrls: [] as string[],
        siteCompletionImages: [] as any[]
      };
      const meterRef =
        typeof (q as any).meterDocumentImageUrl === 'string' && (q as any).meterDocumentImageUrl.trim()
          ? String((q as any).meterDocumentImageUrl).trim()
          : (q as any).meterDocumentImageUrl || null;
      const meterDocumentFields = buildMeterDocumentApiFieldsFromResolved(
        meterRef,
        typeof meterRef === 'string' ? meterUrlMap.get(meterRef) ?? null : null
      );

      const productListFields = quotationProductEnrichmentFields(
        products,
        customPanelsByQuotationId.get(String(q.id)) || [],
        q.systemType,
        (q as any).systemKw
      );

      const dealerName = dealer
        ? `${dealer.firstName || ''} ${dealer.lastName || ''}`.trim() || null
        : null;
      const dealerIdOut = q.dealerId != null ? String(q.dealerId) : null;
      const listRow = {
        id: q.id,
        dealerId: dealerIdOut,
        dealer_id: dealerIdOut,
        ...quotationOfficeLocationApiFields(row),
        customerType: customerTypeValue,
        customer_type: customerTypeValue,
        dealer: dealer
          ? {
              id: String(dealer.id),
              name: dealerName,
              firstName: dealer.firstName,
              lastName: dealer.lastName,
              email: dealer.email,
              mobile: dealer.mobile,
              phone: dealer.mobile,
              username: dealer.username,
              role: dealer.role
            }
          : null,
        dealerName,
        dealer_name: dealerName,
        dealerMobile: dealer?.mobile ?? null,
        dealer_mobile: dealer?.mobile ?? null,
        customer: customer ? {
          id: customer.id,
          firstName: customer.firstName,
          lastName: customer.lastName ?? '',
          mobile: customer.mobile,
          email: customer.email ?? '',
          city: customer.city || '',
          customerCity: customer.city || '',
          customer_city: customer.city || '',
          address: {
            street: customer.streetAddress || '',
            city: customer.city || '',
            state: customer.state || '',
            pincode: customer.pincode || ''
          }
        } : null,
        ...productListFields,
        systemType: q.systemType,
        ...quotationPaymentApiFields(row),
        ...quotationAdminMetadataFields(row),
        ...stepOtpVerificationApiFields(stepOtpByQuotationId.get(String(q.id))),
        // Account Management PI files — always echoed (not media-stripped) so Manage survives refresh.
        ...(piByQuotationId.get(String(q.id)) || piUploadApiFields([])),
        ...piMarkedUploadedApiFields(row as Record<string, unknown>),
        ...(siteAdditionByQuotationId.get(String(q.id)) || buildSiteAdditionApiFields({})),
        ...(dealerOfficeOtherByQuotationId.get(String(q.id)) || buildDealerOfficeOtherExpenseApiFields(null)),
        ...serializeInstallationReleaseFields(row),
        ...installationPartialApiFields({
          installationStatus: (q as any).installationStatus || 'pending_installer',
          installationPartialApproved: (q as any).installationPartialApproved,
          installationPartialApprovedAt: (q as any).installationPartialApprovedAt
        }),
        ...quotationAmountApiFields(row, pricing),
        paidAmount: sumPhasePaidAmounts(phaseRows as PaymentPhaseRecord[]),
        remaining: remainingAmount,
        remainingAmount,
        paymentDate: q.paymentDate,
        paymentStatus: reconciledPaymentStatus,
        // §BB — explicit PostgreSQL settlement echo (FE requires these on every GET)
        finalSettlementApplied: !!(q as any).finalSettlementApplied,
        final_settlement_applied: !!(q as any).finalSettlementApplied,
        finalSettlementAmount:
          (q as any).finalSettlementAmount != null
            ? Number((q as any).finalSettlementAmount)
            : null,
        final_settlement_amount:
          (q as any).finalSettlementAmount != null
            ? Number((q as any).finalSettlementAmount)
            : null,
        finalSettlementRemarks: readFinalSettlementRemarksFromRow(row),
        final_settlement_remarks: readFinalSettlementRemarksFromRow(row),
        discountAmount: Number((q as any).discountAmount || 0),
        discount_amount: Number((q as any).discountAmount || 0),
        installments: phaseRows,
        paymentPhases: phaseRows,
        payment_phases: phaseRows,
        installerApprovedAt: (q as any).installerApprovedAt || null,
        installer_approved_at: (q as any).installerApprovedAt || null,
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
          ...row,
          installationStatus: (q as any).installationStatus || 'pending_installer',
          meteringWccAfterDiscom: (q as any).meteringWccAfterDiscom,
          installationPartialApproved: (q as any).installationPartialApproved,
          installerApprovedAt: (q as any).installerApprovedAt
        }),
        discomName: (q as any).discomName || null,
        meterType: (q as any).meterType || null,
        meterNo: (q as any).meterNo || null,
        solarMeterNo: (q as any).solarMeterNo || null,
        netMeterNo: (q as any).netMeterNo || null,
        ...meterDocumentFields,
        ...(includeMedia
          ? {
              installationDocuments: installationPayload.installationDocuments,
              installationPhotoUrls: installationPayload.installationPhotoUrls,
              installation_photo_urls: installationPayload.installationPhotoUrls,
              siteCompletionImages: installationPayload.siteCompletionImages,
              site_completion_images: installationPayload.siteCompletionImages,
              documents: {
                ...(resolvedDocuments || {}),
                ...installationPayload.documents
              },
              ...installationPayload.installationFieldUrls
            }
          : {}),
        phoneNumber: prefillPhoneNumber,
        phone_number: prefillPhoneNumber,
        emailId: prefillEmailId,
        email_id: prefillEmailId,
        electricityKno: prefillElectricityKno,
        electricity_kno: prefillElectricityKno,
        pricing: pricing ? {
          subtotal: (q as any).subtotal !== undefined && (q as any).subtotal !== null 
            ? Number((q as any).subtotal) 
            : pricing.subtotal,
          totalAmount: (q as any).totalAmount !== undefined && (q as any).totalAmount !== null
            ? Number((q as any).totalAmount)
            : pricing.totalAmount,
          finalAmount: (q as any).finalAmount !== undefined && (q as any).finalAmount !== null
            ? Number((q as any).finalAmount)
            : pricing.finalAmount,
          amountAfterSubsidy: pricing.amountAfterSubsidy,
          discountAmount: Number((q as any).discountAmount ?? pricing.discountAmount ?? 0),
          discount_amount: Number((q as any).discountAmount ?? pricing.discountAmount ?? 0),
          totalSubsidy: pricing.totalSubsidy,
          centralSubsidy: pricing.centralSubsidy,
          stateSubsidy: pricing.stateSubsidy,
          finalSettlementApplied: !!(q as any).finalSettlementApplied,
          finalSettlementAmount:
            (q as any).finalSettlementAmount != null ? Number((q as any).finalSettlementAmount) : null,
          finalSettlementRemarks: readFinalSettlementRemarksFromRow(row)
        } : null,
        status: q.status,
        discount: q.discount,
        ...quotationProposalDateApiFields(q),
        ...quotationCurrentApiFields(row),
        ...quotationCallingLeadApiFields(row)
      };
      return stripHeavyListFields(listRow as Record<string, unknown>, {
        includeMedia,
        includeVisits
      });
    }));

    const pagination = {
      page,
      limit: limit || quotations.count,
      total: quotations.count,
      totalPages: limit ? Math.ceil(quotations.count / limit) : 1,
      hasNext: limit ? page < Math.ceil(quotations.count / limit) : false,
      hasPrev: limit ? page > 1 : false
    };
    res.json({
      success: true,
      quotations: formattedQuotations,
      data: {
        quotations: formattedQuotations,
        pagination
      },
      pagination
    });
  } catch (error) {
    logError('Get quotations error', error, { dealerId: req.dealer?.id });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const downloadQuotationsExcel = async (req: Request, res: Response): Promise<void> => {
  try {
    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;
    const paymentType = (req.query.paymentType as string | undefined) || (req.query.paymentMode as string | undefined);
    const paymentStatus = req.query.paymentStatus as string | undefined;

    const isAccountManager = isOpsAccountManagerView(req);
    const where: any = {};

    if (isAccountManager) {
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    } else if (req.visitor) {
      const visitorAssignments = await VisitAssignment.findAll({
        where: { visitorId: req.visitor.id },
        attributes: ['visitId']
      });
      const visitIds = visitorAssignments.map(a => a.visitId);
      if (visitIds.length === 0) {
        res.status(200).json({ success: true, data: { message: 'No data to export' } });
        return;
      }
      const visits = await Visit.findAll({
        where: { id: visitIds },
        attributes: ['quotationId']
      });
      const quotationIds = visits.map(v => (v as any).quotationId).filter(Boolean);
      if (quotationIds.length === 0) {
        res.status(200).json({ success: true, data: { message: 'No data to export' } });
        return;
      }
      where.id = quotationIds;
    } else if (req.dealer) {
      where.dealerId = req.dealer.role === 'admin' ? { [Op.ne]: null } : req.dealer.id;
      if (req.dealer.role === 'admin') delete where.dealerId;
    } else if (req.user) {
      const isInventoryAdmin = req.user.role === 'admin' || req.user.role === 'super-admin' || req.user.role === 'super-admin-manager';
      const isInventoryAgent = req.user.role === 'agent' || req.user.role === 'account';
      if (isInventoryAgent && !isInventoryAdmin) {
        const mappedDealerId = await resolveDealerIdForInventoryUser(req.user.id, req.user.username);
        if (!mappedDealerId) {
          res.status(200).json({ success: true, data: { message: 'No data to export' } });
          return;
        }
        where.dealerId = mappedDealerId;
      }
    }

    if (!isAccountManager && status) where.status = status;
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt[Op.gte] = new Date(startDate);
      if (endDate) where.createdAt[Op.lte] = new Date(endDate);
    }
    if (paymentType) {
      where[Op.or] = [
        { paymentType },
        { paymentMode: paymentType }
      ];
    }
    if (paymentStatus) {
      where.paymentStatus = paymentStatus;
    }

    if (isAccountManager) {
      const permCtx = await buildWorkflowPermissionContext(req);
      const accountsScope = resolveAccountsListScopeFilter(permCtx.moduleFieldPermissions, permCtx);
      if (accountsScope.kind === 'none') {
        res.status(200).json({ success: true, data: { message: 'No data to export' } });
        return;
      }
      if (accountsScope.kind === 'dealerIds') {
        where.dealerId = { [Op.in]: accountsScope.dealerIds };
      } else if (accountsScope.kind === 'self') {
        where.dealerId = accountsScope.dealerId;
      } else if (accountsScope.kind === 'office') {
        const selfId = String(permCtx.userId || '').trim();
        where[Op.and] = [
          ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
          {
            [Op.or]: [
              { officeLocation: accountsScope.officeLocation },
              ...(selfId
                ? [
                    {
                      dealerId: selfId,
                      [Op.or]: [{ officeLocation: null }, { officeLocation: '' }]
                    }
                  ]
                : [])
            ]
          }
        ];
      }
      if (!permCtx.viewerIsAdmin && permCtx.divisionAccess === 'none') {
        res.status(200).json({ success: true, data: { message: 'No data to export' } });
        return;
      }
      if (!permCtx.viewerIsAdmin && permCtx.divisionAccess === 'selected') {
        if (!permCtx.officeLocation) {
          res.status(200).json({ success: true, data: { message: 'No data to export' } });
          return;
        }
        where[Op.and] = [
          ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
          Sequelize.where(
            Sequelize.fn('lower', Sequelize.col('Quotation.officeLocation')),
            String(permCtx.officeLocation).toLowerCase()
          )
        ];
      }
    }

    const include: any[] = [
      {
        model: Customer,
        as: 'customer',
        attributes: ['firstName', 'lastName', 'mobile'],
        required: false
      },
      {
        model: Dealer,
        as: 'dealer',
        attributes: ['firstName', 'lastName', 'mobile'],
        required: false
      }
    ];

    const whereWithSearch: any = search
      ? {
        ...where,
        [Op.and]: [
          ...(Array.isArray(where[Op.and]) ? where[Op.and] : []),
          {
            [Op.or]: [
              { id: { [Op.iLike]: `%${search}%` } },
              Sequelize.where(Sequelize.col('customer.firstName'), { [Op.iLike]: `%${search}%` }),
              Sequelize.where(Sequelize.col('customer.lastName'), { [Op.iLike]: `%${search}%` }),
              Sequelize.where(Sequelize.col('customer.mobile'), { [Op.iLike]: `%${search}%` })
            ]
          }
        ]
      }
      : where;

    const quotations = await Quotation.findAll({
      where: whereWithSearch,
      include,
      order: [['createdAt', 'DESC']]
    });

    const rows = quotations.map((q: any) => ({
      'Quotation ID': q.id,
      'Customer Name': `${q.customer?.firstName || ''} ${q.customer?.lastName || ''}`.trim(),
      'Mobile': q.customer?.mobile || '',
      'Payment Type': q.paymentType || q.paymentMode || '',
      'Bank & IFSC': (() => {
        const b = (q.bankName || '').trim();
        const i = (q.bankIfsc || '').trim();
        if (b && i) return `${b} · ${i}`;
        return b || i || '';
      })(),
      'Payment Status': q.paymentStatus || '',
      'Installments': Array.isArray(q.paymentPhases)
        ? q.paymentPhases.map((phase: any) => `${phase.phaseName || `Phase ${phase.phaseNumber}`}: ${Number(phase.paidAmount || 0)}/${Number(phase.amount || 0)} (${phase.status || ''})`).join(' | ')
        : '',
      'Subtotal': Number(q.subtotal || 0),
      'Paid': q.paidAmount !== null && q.paidAmount !== undefined ? Number(q.paidAmount) : 0,
      'Remaining': Math.max(0, Number(q.subtotal || 0) - Number(q.paidAmount || 0))
    }));

    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Payment Management');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    const stamp = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="payment-management-${stamp}.xlsx"`);
    res.send(buffer);
  } catch (error) {
    logError('Download quotations excel error', error, { userId: req.user?.id, dealerId: req.dealer?.id });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Lookup customer + address from latest quotation by mobile (inventory B2C prefill)
export const getQuotationCustomerByPhone = async (req: Request, res: Response): Promise<void> => {
  try {
    const normalizedPhone = normalizePhoneDigits(req.query.phone);
    if (!normalizedPhone) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Valid phone query is required' }
      });
      return;
    }

    const result = await lookupQuotationCustomerByPhone(req, req.query.phone);
    if (!result) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Customer not found for this phone' }
      });
      return;
    }

    res.json(result);
  } catch (error) {
    logError('Get quotation customer by phone error', error, {
      phone: req.query.phone as string | undefined
    });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

/** GET /quotations/:quotationId/step-otp-verifications — §93 / §CX timeline rows (oldest → newest). */
export const getQuotationStepOtpVerifications = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const quotation = await Quotation.findByPk(quotationId, { attributes: ['id', 'dealerId'] });
    if (!quotation) {
      res.status(404).json({ success: false, error: { code: 'RES_001', message: 'Quotation not found' } });
      return;
    }
    if (
      req.dealer?.role === 'dealer' &&
      !req.user &&
      !hasAdminPanelAccess(req) &&
      String(quotation.dealerId) !== String(req.dealer.id)
    ) {
      res.status(403).json({ success: false, error: { code: 'AUTH_004', message: 'Insufficient permissions' } });
      return;
    }
    const fields = await loadStepOtpVerificationApiFields(String(quotation.id));
    res.json({ success: true, ...fields, data: fields });
  } catch (error) {
    logError('Get quotation step OTP verifications error', error, { quotationId: req.params.quotationId });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Internal server error' } });
  }
};

// Get quotation by ID
export const getQuotationById = async (req: Request, res: Response): Promise<void> => {
  try {
    // Authorization is handled by middleware (authorizeDealerAdminOrVisitor)
    const { quotationId } = req.params;
    const where: any = { id: quotationId };

    const userAccess = {
      role: req.user?.role ?? req.dealer?.role,
      access: (req.user as any)?.access ?? (req.dealer as any)?.access,
      permissions: (req.user as any)?.permissions,
      username: req.user?.username ?? req.dealer?.username
    };
    const role = String(req.user?.role || '').trim().toLowerCase();

    /** Installer / metering / baldev / installation-team — must not be scoped to synthetic dealerId. */
    const isWorkflowOpsViewer =
      hasAdminPanelAccess(req) ||
      req.dealer?.role === 'admin' ||
      isInstallationTeamJwtRole(req.user?.role) ||
      role === 'installer' ||
      role === 'baldev' ||
      role === 'confirmation' ||
      role === 'metering' ||
      role === 'meter' ||
      role === 'metering-team' ||
      role === 'mco' ||
      canAccessSection(userAccess, 'installation') ||
      canAccessSection(userAccess, 'metering') ||
      canAccessSection(userAccess, 'final_confirmation');

    const isAccountsViewer =
      role === 'account-management' ||
      role === 'hr' ||
      canAccessSection(userAccess, 'accounts');

    if (isWorkflowOpsViewer) {
      // Full quotation by id (Installer Dashboard detail fill / operational queues).
    } else if (isAccountsViewer || isOpsAccountManagerView(req)) {
      // Account managers can only see approved quotations
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    } else if (req.visitor) {
      // Visitors can only see quotations from their assigned visits
      const visitorAssignments = await VisitAssignment.findAll({
        where: { visitorId: req.visitor.id },
        attributes: ['visitId']
      });
      const visitIds = visitorAssignments.map(a => a.visitId);
      if (visitIds.length > 0) {
        const visits = await Visit.findAll({
          where: { id: visitIds, quotationId },
          attributes: ['quotationId']
        });
        if (visits.length === 0) {
          res.status(403).json({
            success: false,
            error: { code: 'AUTH_004', message: 'Insufficient permissions' }
          });
          return;
        }
      } else {
        res.status(403).json({
          success: false,
          error: { code: 'AUTH_004', message: 'Insufficient permissions' }
        });
        return;
      }
    } else if (req.dealer) {
      // Admins can see all quotations, dealers only see their own
      if (req.dealer.role !== 'admin') {
        where.dealerId = req.dealer.id;
      }
    } else if (req.user) {
      const isInventoryAdmin = req.user.role === 'admin' || req.user.role === 'super-admin' || req.user.role === 'super-admin-manager';
      const isInventoryAgent = req.user.role === 'agent' || req.user.role === 'account';
      if (!isInventoryAdmin && isInventoryAgent) {
        const mappedDealerId = await resolveDealerIdForInventoryUser(req.user.id, req.user.username);
        if (!mappedDealerId) {
          res.status(403).json({
            success: false,
            error: { code: 'AUTH_004', message: 'Insufficient permissions' }
          });
          return;
        }
        where.dealerId = mappedDealerId;
      }
    }
    const quotation = await Quotation.findOne({
      where,
      include: [
        {
          model: Customer,
          as: 'customer'
        },
        {
          model: QuotationProduct,
          as: 'products'
        },
        {
          model: CustomPanel,
          as: 'customPanels'
        },
        {
          model: QuotationDocument,
          as: 'documents'
        },
        {
          model: QuotationInstallationDoc,
          as: 'installationDocs'
        },
        {
          model: Visit,
          as: 'visits',
          required: false,
          attributes: ['id', 'visitDate', 'visitTime', 'location', 'locationLink', 'status', 'createdAt'],
          include: [
            {
              model: VisitAssignment,
              as: 'assignments',
              required: false,
              attributes: ['visitorId', 'visitorName']
            }
          ]
        },
        {
          model: Dealer,
          as: 'dealer',
          attributes: ['id', 'firstName', 'lastName', 'email', 'mobile', 'username', 'role']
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
    const phaseMap = await fetchPaymentPhasesByQuotationIds([String(quotation.id)]);
    const phaseRows = phaseMap.get(String(quotation.id)) || (quotationAny.paymentPhases || []);
    const products = quotationAny.products;
    const customer = quotationAny.customer;
    const dealer = quotationAny.dealer;
    const documents = quotationAny.documents;
    const installationDocs = quotationAny.installationDocs || [];
    const visits = quotationAny.visits || [];
    const resolvedDocuments = await resolveQuotationDocumentUrls(documents);
    
    // Calculate pricing breakdown (component prices for display)
    const pricing = calculatePricing(products || {}, quotation.discount, (quotation as any).discountAmount);
    
    // Use saved subtotal, totalAmount, and finalAmount from database (not recalculated)
    const finalPricing = {
      ...pricing,
      subtotal: Number(quotation.subtotal || pricing.subtotal),
      totalAmount: Number(quotation.totalAmount || pricing.totalAmount),
      finalAmount: Number(quotation.finalAmount || pricing.finalAmount),
      discountAmount: Number((quotation as any).discountAmount ?? pricing.discountAmount ?? 0),
      discount_amount: Number((quotation as any).discountAmount ?? pricing.discountAmount ?? 0),
      finalSettlementApplied: !!(quotation as any).finalSettlementApplied,
      finalSettlementAmount:
        (quotation as any).finalSettlementAmount != null
          ? Number((quotation as any).finalSettlementAmount)
          : null,
      finalSettlementRemarks: readFinalSettlementRemarksFromRow(
        quotation.get({ plain: true }) as unknown as Record<string, unknown>
      )
    };

    const remainingBaseSubtotal = pickQuotationSubtotalForPayments(
      quotation.get({ plain: true }) as unknown as Record<string, unknown>
    );
    const totalPaidForRemaining = sumPhasePaidAmounts(phaseRows as PaymentPhaseRecord[]);
    const { remaining: remainingAmount, paymentStatus: reconciledPaymentStatus } =
      reconcilePaymentRemainingStatus(
        quotation.paymentStatus,
        remainingBaseSubtotal,
        totalPaidForRemaining,
        Number((quotation as any).discountAmount || 0),
        !!(quotation as any).finalSettlementApplied,
        (quotation as any).finalSettlementAmount != null
          ? Number((quotation as any).finalSettlementAmount)
          : null,
        readBankFeesFromRow(quotation as any)
      );
    const rowById = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    const resolvedDocsAny = (resolvedDocuments || {}) as any;
    const prefillPhoneNumber =
      resolvedDocsAny.phoneNumber ??
      resolvedDocsAny.phone_number ??
      customer?.mobile ??
      null;
    const prefillEmailId =
      resolvedDocsAny.emailId ??
      resolvedDocsAny.email_id ??
      customer?.email ??
      null;
    const prefillElectricityKno =
      resolvedDocsAny.electricityKno ??
      resolvedDocsAny.electricity_kno ??
      null;
    const customerTypeValue =
      (rowById as any).customerType ??
      (rowById as any).customer_type ??
      null;

    const serializedVisits = (visits as any[]).map((visit: any) => {
      const assignedVisitors = (visit.assignments || []).map((a: any) => ({
        visitorId: a.visitorId || null,
        visitorName: a.visitorName || null,
        fullName: a.visitorName || null
      }));
      return {
        id: visit.id,
        visitDate: visit.visitDate || null,
        visitTime: visit.visitTime || null,
        status: visit.status || null,
        location: visit.location || null,
        visitLocation: visit.location || null,
        locationLink: visit.locationLink || null,
        visitors: assignedVisitors,
        assignedVisitors
      };
    });
    const primaryVisit = serializedVisits[0] || null;
    const rawInstallationDocs = installationDocs.map((doc: any) =>
      typeof doc.toJSON === 'function' ? doc.toJSON() : doc
    );
    const installationPayload = await mapInstallationDocumentsForApi(
      rawInstallationDocs,
      quotation.id
    );
    const latestMeterDoc = getLatestMeterDocMeta(rawInstallationDocs);
    const meterDocumentFields = await buildMeterDocumentApiFields(
      resolveMeterStoredRef(quotationAny.meterDocumentImageUrl, rawInstallationDocs),
      latestMeterDoc.name
    );

    res.json({
      success: true,
      data: {
        id: quotation.id,
        dealerId: quotation.dealerId,
        dealer_id: quotation.dealerId,
        customerType: customerTypeValue,
        customer_type: customerTypeValue,
        dealer: dealer ? {
          id: dealer.id,
          firstName: dealer.firstName,
          lastName: dealer.lastName,
          email: dealer.email,
          mobile: dealer.mobile,
          phone: dealer.mobile,
          username: dealer.username,
          role: dealer.role
        } : null,
        customer: customer ? {
          id: customer.id,
          firstName: customer.firstName,
          lastName: customer.lastName ?? '',
          mobile: customer.mobile,
          email: customer.email ?? '',
          address: {
            street: customer.streetAddress,
            city: customer.city,
            state: customer.state,
            pincode: customer.pincode
          }
        } : null,
        systemType: quotation.systemType,
        ...quotationProductEnrichmentFields(
          products,
          quotationAny.customPanels,
          quotation.systemType,
          quotationAny.systemKw
        ),
        pricing: finalPricing,
        ...quotationAmountApiFields(rowById, finalPricing),
        status: quotation.status,
        ...serializeInstallationReleaseFields(rowById),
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
        ...customerJourneyWorkflowApiFields({
          status: quotation.status,
          installationStatus: quotationAny.installationStatus || 'pending_installer',
          meteringStatus: (quotationAny as any).meteringStatus,
          completionAt: quotationAny.completionAt,
          statusApprovedAt: quotationAny.statusApprovedAt,
          approvedAt: quotationAny.approvedAt
        }),
        ...paymentExcelJourneyApiFields({
          ...rowById,
          installationStatus: quotationAny.installationStatus || 'pending_installer',
          meteringWccAfterDiscom: quotationAny.meteringWccAfterDiscom,
          installationPartialApproved: quotationAny.installationPartialApproved,
          installerApprovedAt: quotationAny.installerApprovedAt
        }),
        discomName: quotationAny.discomName || null,
        meterType: quotationAny.meterType || null,
        meterNo: quotationAny.meterNo || null,
        solarMeterNo: quotationAny.solarMeterNo || null,
        netMeterNo: quotationAny.netMeterNo || null,
        ...meterDocumentFields,
        discount: quotation.discount,
        installationDocuments: installationPayload.installationDocuments,
        installationPhotoUrls: installationPayload.installationPhotoUrls,
        installation_photo_urls: installationPayload.installationPhotoUrls,
        siteCompletionImages: installationPayload.siteCompletionImages,
        site_completion_images: installationPayload.siteCompletionImages,
        ...installationPayload.installationFieldUrls,
        visits: serializedVisits,
        location: primaryVisit?.location || null,
        visitLocation: primaryVisit?.visitLocation || null,
        locationLink: primaryVisit?.locationLink || null,
        visitors: primaryVisit?.visitors || [],
        otherVisitors: primaryVisit?.assignedVisitors || [],
        assignedVisitors: primaryVisit?.assignedVisitors || [],
        documents: {
          ...(resolvedDocuments || {}),
          ...installationPayload.documents
        },
        ...(await buildFinalConfirmationApiFields(resolvedDocuments)),
        phoneNumber: prefillPhoneNumber,
        phone_number: prefillPhoneNumber,
        emailId: prefillEmailId,
        email_id: prefillEmailId,
        electricityKno: prefillElectricityKno,
        electricity_kno: prefillElectricityKno,
        ...quotationPaymentApiFields(rowById),
        ...quotationAdminMetadataFields(rowById),
        ...(await loadStepOtpVerificationApiFields(String(quotation.id))),
        ...(await loadSiteAdditionFields(String(quotation.id))),
        ...(await loadDealerOfficeOtherExpenseFields(String(quotation.id))),
        ...((await loadPiUploadFieldsMap([String(quotation.id)])).get(String(quotation.id)) ||
          piUploadApiFields([])),
        ...piMarkedUploadedApiFields(rowById as Record<string, unknown>),
        subtotal: Number(quotation.subtotal || finalPricing.subtotal),
        paidAmount: sumPhasePaidAmounts(phaseRows as PaymentPhaseRecord[]),
        remaining: remainingAmount,
        remainingAmount,
        paymentDate: quotation.paymentDate,
        paymentStatus: reconciledPaymentStatus,
        // §BB — explicit PostgreSQL settlement echo (POST confirm + hard refresh)
        finalSettlementApplied: !!(quotation as any).finalSettlementApplied,
        final_settlement_applied: !!(quotation as any).finalSettlementApplied,
        finalSettlementAmount:
          (quotation as any).finalSettlementAmount != null
            ? Number((quotation as any).finalSettlementAmount)
            : null,
        final_settlement_amount:
          (quotation as any).finalSettlementAmount != null
            ? Number((quotation as any).finalSettlementAmount)
            : null,
        finalSettlementRemarks: readFinalSettlementRemarksFromRow(rowById),
        final_settlement_remarks: readFinalSettlementRemarksFromRow(rowById),
        discountAmount: Number((quotation as any).discountAmount || 0),
        discount_amount: Number((quotation as any).discountAmount || 0),
        installments: phaseRows,
        paymentPhases: phaseRows,
        payment_phases: phaseRows,
        ...quotationProposalDateApiFields(quotation),
        ...quotationSystemHistoryApiFields(rowById),
        ...quotationCurrentApiFields(rowById),
        ...quotationCallingLeadApiFields(rowById),
        notes: (rowById as any).notes ?? null
      }
    });
  } catch (error) {
    logError('Get quotation by ID error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Update quotation discount
export const updateQuotationDiscount = async (req: Request, res: Response): Promise<void> => {
  try {
    const isAccountManager = req.user && (req.user.role === 'account-management' || req.user.role === 'hr');
    const isInventoryAdmin =
      req.user &&
      (req.user.role === 'admin' ||
        req.user.role === 'super-admin' ||
        req.user.role === 'super-admin-manager');
    const isAccountsOps = hasAccountsPaymentMutatorAccess(req);
    if (!req.dealer && !isAccountManager && !isInventoryAdmin && !isAccountsOps) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    let discountAmount =
      req.body.discountAmount !== undefined && req.body.discountAmount !== null && req.body.discountAmount !== ''
        ? Number(req.body.discountAmount)
        : null;

    if (discountAmount !== null && (isNaN(discountAmount) || discountAmount < 0)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Discount amount must be a non-negative number',
          details: [{ field: 'discountAmount', message: 'Discount amount must be a non-negative number' }]
        }
      });
      return;
    }

    // Admins / AM / accounts can update approved quotations; dealers only their own
    const where: any = { id: quotationId };
    if (isAccountManager || (isAccountsOps && !req.dealer)) {
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    }
    const quotation = await Quotation.findOne({
      where,
      include: [{ model: QuotationProduct, as: 'products' }]
    });

    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    if (
      String(quotation.status || '').toLowerCase() === 'approved' &&
      !(await enforceWorkflowFieldWriteOrRespond(req, res, 'accounts', quotation))
    ) {
      return;
    }

    // Absolute INR discount used by Final Settlement fallback — block loan-only.
    const rawForSettlementGuard = req.body.discount;
    const absoluteInrDiscount =
      (typeof rawForSettlementGuard === 'number' && rawForSettlementGuard > 100) ||
      (typeof rawForSettlementGuard === 'string' &&
        Number.isFinite(Number(rawForSettlementGuard)) &&
        Number(rawForSettlementGuard) > 100) ||
      req.body?.finalSettlementApplied === true;
    if (absoluteInrDiscount && rejectLoanOnlyFinalSettlement(quotation, res)) {
      return;
    }

    // Handle both number and string inputs. Convention: discount ≤ 100 → %; > 100 → absolute INR.
    const rawDiscount = req.body.discount;
    let discount: number =
      typeof rawDiscount === 'string'
        ? parseFloat(rawDiscount)
        : typeof rawDiscount === 'number'
          ? rawDiscount
          : NaN;

    if (!isNaN(discount) && discount > 100 && discountAmount === null) {
      // Absolute INR sent as `discount` (Final Settlement / edit dialog).
      discountAmount = discount;
    }

    if (discountAmount !== null && (rawDiscount === undefined || rawDiscount === null || rawDiscount === '')) {
      discount = Number(quotation.discount ?? 0);
    }
    if (discountAmount === null) {
      if (isNaN(discount) || discount < 0 || discount > 100) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_001',
            message: 'Discount must be between 0 and 100 (percentage), or > 100 for absolute INR',
            details: [{ field: 'discount', message: 'Discount must be between 0 and 100, or > 100 for absolute INR' }]
          }
        });
        return;
      }
    } else if (!isNaN(discount) && discount > 0 && discount <= 100 && rawDiscount !== undefined && rawDiscount !== null && rawDiscount !== '') {
      // Percentage provided alongside amount — keep % for storage only when not absolute.
    } else if (!isNaN(discount) && discount < 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Discount must be a non-negative number',
          details: [{ field: 'discount', message: 'Discount must be a non-negative number' }]
        }
      });
      return;
    }

    // Recalculate pricing with new discount — use saved amountAfterSubsidy when present
    const quotationAny = quotation as any;
    const savedSubtotal = Number(quotation.subtotal || 0);
    const centralSubsidy = Number(
      quotationAny.centralSubsidy ?? quotationAny.products?.centralSubsidy ?? 0
    );
    const stateSubsidy = Number(
      quotationAny.stateSubsidy ?? quotationAny.products?.stateSubsidy ?? 0
    );
    const totalSubsidy = centralSubsidy + stateSubsidy;
    const amountAfterSubsidy = resolveAmountAfterSubsidy(
      quotation as any,
      quotationAny.products
    );

    const percentForCalc =
      discountAmount === null
        ? discount
        : (!isNaN(discount) && discount >= 0 && discount <= 100 ? discount : 0);
    const computedDiscountAmount =
      discountAmount !== null
        ? discountAmount
        : (amountAfterSubsidy * percentForCalc) / 100;
    const newTotalAmount = Math.max(0, amountAfterSubsidy - computedDiscountAmount);
    const newFinalAmount = newTotalAmount;

    // Persist absolute INR on both fields when absolute; keep % when percentage-only.
    const discountFieldToStore =
      discountAmount !== null && (isNaN(discount) || discount > 100)
        ? computedDiscountAmount
        : discountAmount !== null && !isNaN(discount) && discount <= 100
          ? discount
          : discount;

    const body = (req.body || {}) as Record<string, unknown>;
    const settling = isFinalSettlementRequestBody(body);
    if (settling && rejectLoanOnlyFinalSettlement(quotation, res)) {
      return;
    }

    if (settling) {
      const phases = await loadQuotationPaymentPhases(quotation.id);
      const paid =
        phases.length > 0
          ? sumPhasePaidAmounts(phases)
          : Number(quotation.paidAmount || 0);
      const { actorId } = resolveActorForAudit(req);
      const plain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
      const alreadyApplied = !!(quotation as any).finalSettlementApplied;
      const patch = buildFinalSettlementPersistPatch({
        amountAfterSubsidy,
        originalSubtotal: pickQuotationSubtotalForPayments(plain) || Number(quotation.subtotal || amountAfterSubsidy),
        paid,
        existingDiscount: Number((quotation as any).discountAmount || 0),
        alreadyApplied,
        existingSettlementAmount: (quotation as any).finalSettlementAmount,
        // Pass original body — do not inject computedDiscountAmount (avoids double-add on retry)
        body,
        actorId
      });
      await quotation.update({
        ...patch,
        paymentPlanUpdatedBy: actorId,
        paymentPlanUpdatedAt: new Date(),
        validUntil: computeQuotationValidUntil(new Date())
      });
    } else {
      await quotation.update({
        discount: discountFieldToStore,
        totalAmount: newTotalAmount,
        finalAmount: newFinalAmount,
        discountAmount: computedDiscountAmount,
        remainingAmount: remainingPaymentAgainstSubtotal(
          pickQuotationSubtotalForPayments(
            quotation.get({ plain: true }) as unknown as Record<string, unknown>
          ) || Number(quotation.subtotal || 0),
          Number(quotation.paidAmount || 0),
          computedDiscountAmount,
          readBankFeesFromRow(quotation as any)
        ),
        validUntil: computeQuotationValidUntil(new Date())
      });
    }

    await quotation.reload();
    const qAny = quotation as any;

    res.json({
      success: true,
      data: {
        id: quotation.id,
        discount: quotation.discount,
        discountAmount: Number(qAny.discountAmount || computedDiscountAmount),
        discount_amount: Number(qAny.discountAmount || computedDiscountAmount),
        finalAmount: quotation.finalAmount,
        remaining: settling ? 0 : (qAny.remainingAmount ?? null),
        remainingAmount: settling ? 0 : (qAny.remainingAmount ?? null),
        paymentStatus: settling ? 'completed' : qAny.paymentStatus,
        finalSettlementApplied: !!qAny.finalSettlementApplied,
        final_settlement_applied: !!qAny.finalSettlementApplied,
        finalSettlementAmount:
          qAny.finalSettlementAmount != null ? Number(qAny.finalSettlementAmount) : null,
        finalSettlementRemarks: readFinalSettlementRemarksFromRow(
          quotation.get({ plain: true }) as unknown as Record<string, unknown>
        ),
        pricing: {
          subtotal: savedSubtotal,
          totalAmount: settling ? Number(qAny.totalAmount || newTotalAmount) : newTotalAmount,
          finalAmount: settling ? Number(qAny.finalAmount || newFinalAmount) : newFinalAmount,
          amountAfterSubsidy: amountAfterSubsidy,
          discountAmount: Number(qAny.discountAmount || computedDiscountAmount),
          totalSubsidy: totalSubsidy,
          centralSubsidy: centralSubsidy,
          stateSubsidy: stateSubsidy,
          finalSettlementApplied: !!qAny.finalSettlementApplied,
          finalSettlementAmount:
            qAny.finalSettlementAmount != null ? Number(qAny.finalSettlementAmount) : null
        },
        ...quotationProposalDateApiFields(quotation)
      }
    });
  } catch (error) {
    logError('Update quotation discount error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Update quotation products/system configuration
export const updateQuotationProducts = async (req: Request, res: Response): Promise<void> => {
  try {
    const isAccountManager = req.user && (req.user.role === 'account-management' || req.user.role === 'hr');
    const isInventoryAdmin =
      req.user &&
      (req.user.role === 'admin' ||
        req.user.role === 'super-admin' ||
        req.user.role === 'super-admin-manager');
    if (!req.dealer && !isAccountManager && !isInventoryAdmin) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    const { products } = req.body;

    // Admins can update all quotations, dealers only their own, account managers only approved
    const where: any = { id: quotationId };
    if (isAccountManager) {
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    }
    const quotation = await Quotation.findOne({
      where,
      include: [
        { model: QuotationProduct, as: 'products' },
        { model: CustomPanel, as: 'customPanels' }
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

    // Validate product selection against catalog (merge saved row + PATCH body)
    const catalog = await getProductCatalogData();
    const productsForValidation = mergeProductsForValidation(
      products as Record<string, unknown>,
      quotationAny.products
    );
    const validation = validateProductSelection(productsForValidation, catalog);
    if (!validation.isValid) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_PRODUCT',
          message: 'Invalid product selection',
          details: validation.errors.map(error => ({ message: error }))
        }
      });
      return;
    }

    const existingProduct = quotationAny.products as { centralSubsidy?: number; stateSubsidy?: number; systemType?: string } | null;
    const effectiveSystemTypeForSubsidy =
      products.systemType || existingProduct?.systemType || quotation.systemType;
    const subsidyFieldsTouched =
      products.systemType !== undefined ||
      products.centralSubsidy !== undefined ||
      products.stateSubsidy !== undefined;
    if (subsidyFieldsTouched) {
      const existingProductRecord =
        existingProduct && typeof (existingProduct as { toJSON?: () => unknown }).toJSON === 'function'
          ? ((existingProduct as { toJSON: () => Record<string, unknown> }).toJSON() as Record<string, unknown>)
          : (existingProduct as Record<string, unknown> | null);
      const commercialForProducts =
        isCommercialRequestBody(req.body) ||
        readCommercialFlag(products as Record<string, unknown>) ||
        readCommercialFlag(existingProductRecord);
      // Commercial DCR/BOTH: force subsidies to 0 before persist / subsidy check.
      if (commercialForProducts) {
        products.centralSubsidy = 0;
        products.stateSubsidy = 0;
      }
      const subsidyCheck = validateSubsidyForSystemType(
        effectiveSystemTypeForSubsidy,
        Number(products.centralSubsidy ?? existingProduct?.centralSubsidy ?? quotation.centralSubsidy ?? 0),
        Number(products.stateSubsidy ?? existingProduct?.stateSubsidy ?? quotation.stateSubsidy ?? 0),
        commercialForProducts
      );
      if (!subsidyCheck.valid) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_001',
            message: 'Validation error',
            details: subsidyCheck.details
          }
        });
        return;
      }
    }

    const normalizedProducts = preserveCromptonSetIdentity(
      normalizeInaPackageProductFields(products as Record<string, unknown>)
    );
    const productPayload = pickQuotationProductPersistPayload(normalizedProducts);
    const pdfPersistFields = buildQuotationProductPdfPersistFieldsForUpdate(normalizedProducts);
    const inaPersistFields = {
      ...buildQuotationProductInaPersistFields(normalizedProducts),
      ...buildQuotationProductInaPersistFieldsForUpdate(normalizedProducts)
    };

    // §23: snapshot current products+pricing before overwrite (pricing-only PATCH does not push)
    if (
      shouldPushSystemHistoryOnProductsPatch(
        req.body as Record<string, unknown>,
        req.query as Record<string, unknown>
      )
    ) {
      const nextHistory = pushSystemHistory(
        quotation.get({ plain: true }) as unknown as Record<string, unknown>,
        quotationAny.products,
        quotationAny.customPanels
      );
      await quotation.update({ systemHistory: nextHistory });
    }

    // Update quotation system type if provided
    if (products.systemType) {
      await quotation.update({ systemType: products.systemType });
    }

    // Get or create quotation products record
    let quotationProduct = quotationAny.products || await QuotationProduct.findOne({
      where: { quotationId: quotation.id } 
    });

    if (!quotationProduct) {
      // Ensure required fields are present
      const phaseToSave = products.phase || '1-Phase';
      logInfo('Creating quotation products with phase', {
        quotationId: quotation.id,
        phase: phaseToSave
      });
      quotationProduct = await QuotationProduct.create({
        id: uuidv4(),
        quotationId: quotation.id,
        systemType: products.systemType || quotation.systemType,
        subtotal: Number(quotation.subtotal || 0),
        totalAmount: Number(quotation.totalAmount || 0),
        ...productPayload,
        ...buildQuotationProductPdfPersistFields(normalizedProducts),
        ...buildQuotationProductInaPersistFields(normalizedProducts),
        phase: phaseToSave
      });
    } else {
      logInfo('Updating quotation products phase', {
        quotationId: quotation.id,
        phase: products.phase || quotationProduct.phase || '1-Phase'
      });
      await quotationProduct.update({
        ...productPayload,
        ...pdfPersistFields,
        ...inaPersistFields,
        phase: products.phase || quotationProduct.phase || '1-Phase'
      });
    }

    const effectiveSystemType = products.systemType || quotationProduct?.systemType || quotation.systemType;

    // Handle custom panels updates safely for partial product updates
    if (effectiveSystemType === 'customize') {
      if (products.customPanels !== undefined) {
        await CustomPanel.destroy({ where: { quotationId: quotation.id } });
        if (Array.isArray(products.customPanels) && products.customPanels.length > 0) {
          await CustomPanel.bulkCreate(
            products.customPanels.map((panel: any) => ({
              id: uuidv4(),
              quotationId: quotation.id,
              brand: panel.brand,
              size: panel.size,
              quantity: panel.quantity,
              type: panel.type,
              price: panel.price
            }))
          );
        }
      }
    } else if (products.systemType !== undefined && products.systemType !== 'customize') {
      // Clear custom panels only when caller explicitly switches away from customize
      await CustomPanel.destroy({ where: { quotationId: quotation.id } });
    }

    // Recalculate pricing if needed (optional - can be done separately via pricing endpoint)
    // For now, we'll just update the products without recalculating pricing

    // Refresh quotation to get updated timestamp
    await quotation.reload();

    // Fetch updated quotation with all relations
    const updatedQuotation = await Quotation.findByPk(quotation.id, {
      include: [
        { model: QuotationProduct, as: 'products' },
        { model: CustomPanel, as: 'customPanels' }
      ]
    });

    try {
      await persistQuotationSystemKw(quotation.id, effectiveSystemType);
    } catch (persistErr) {
      logError('Persist system_kw on product update failed (non-fatal)', persistErr, {
        quotationId: quotation.id
      });
    }

    await touchQuotationProposalValidity(quotation);
    await updatedQuotation?.reload();

    const updatedQuotationAny = updatedQuotation as any;
    const productsRow = updatedQuotationAny?.products;
    const customPanelsData = updatedQuotationAny?.customPanels?.map((cp: any) => cp.toJSON()) || [];
    const productEnrichment = quotationProductEnrichmentFields(
      productsRow,
      customPanelsData,
      updatedQuotation?.systemType,
      updatedQuotationAny.systemKw
    );
    const mergedProducts = productEnrichment.products
      ? {
          ...productEnrichment.products,
          customPanels: customPanelsData.length > 0 ? customPanelsData : undefined
        }
      : null;

    const updatedPlain = updatedQuotation
      ? (updatedQuotation.get({ plain: true }) as unknown as Record<string, unknown>)
      : (quotation.get({ plain: true }) as unknown as Record<string, unknown>);

    res.json({
      success: true,
      data: {
        id: updatedQuotation?.id,
        systemType: updatedQuotation?.systemType,
        ...productEnrichment,
        products: mergedProducts,
        quotationProduct: mergedProducts,
        ...quotationProposalDateApiFields(updatedQuotation || quotation),
        ...quotationSystemHistoryApiFields(updatedPlain)
      }
    });
  } catch (error) {
    logError('Update quotation products error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

/**
 * POST /quotations/:id/revert-system — restore last system_history entry (HANDOFF §23).
 * Same quotation id; customer unchanged; swaps current ↔ previous.
 */
export const revertQuotationSystem = async (req: Request, res: Response): Promise<void> => {
  try {
    const isAccountManager = req.user && (req.user.role === 'account-management' || req.user.role === 'hr');
    const isInventoryAdmin =
      req.user &&
      (req.user.role === 'admin' ||
        req.user.role === 'super-admin' ||
        req.user.role === 'super-admin-manager');
    if (!req.dealer && !isAccountManager && !isInventoryAdmin) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    const where: any = { id: quotationId };
    if (isAccountManager) {
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    }

    const quotation = await Quotation.findOne({
      where,
      include: [
        { model: QuotationProduct, as: 'products' },
        { model: CustomPanel, as: 'customPanels' },
        { model: Customer, as: 'customer' }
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
    const { previous, nextHistory } = swapSystemHistory(
      quotation.get({ plain: true }) as unknown as Record<string, unknown>,
      quotationAny.products,
      quotationAny.customPanels
    );

    if (!previous) {
      res.status(400).json({
        success: false,
        error: {
          code: 'NO_SYSTEM_HISTORY',
          message: 'No previous system configuration to revert to'
        }
      });
      return;
    }

    const restored = previous as QuotationSystemHistoryEntry;
    const prevProducts = { ...(restored.products || {}) } as Record<string, unknown>;
    const customPanelsSrc =
      restored.customPanels ||
      (Array.isArray(prevProducts.customPanels) ? (prevProducts.customPanels as Array<Record<string, unknown>>) : []);
    delete prevProducts.customPanels;

    const p = restored.pricing || {};
    const newSubtotal = Number(p.subtotal ?? quotation.subtotal ?? 0);
    const newStateSubsidy = Number(p.stateSubsidy ?? 0);
    const newCentralSubsidy = Number(p.centralSubsidy ?? 0);
    const newDiscountAmount = Number(p.discountAmount ?? quotation.discountAmount ?? 0);
    const newTotalAmount = Number(p.totalAmount ?? quotation.totalAmount ?? 0);
    const newFinalAmount = Number(p.finalAmount ?? quotation.finalAmount ?? newTotalAmount);
    const newTotalSubsidy = newStateSubsidy + newCentralSubsidy;
    const newAmountAfterSubsidy = Math.max(0, newSubtotal - newTotalSubsidy);
    const systemType = String(
      prevProducts.systemType || prevProducts.system_type || quotation.systemType
    ) as typeof quotation.systemType;

    const paidForRemaining = Number(quotation.paidAmount || 0);
    const computedRemaining = remainingPaymentAgainstSubtotal(
      newSubtotal,
      paidForRemaining,
      newDiscountAmount,
      readBankFeesFromRow(quotation as any)
    );

    await quotation.update({
      systemType,
      systemHistory: nextHistory,
      subtotal: newSubtotal,
      stateSubsidy: newStateSubsidy,
      centralSubsidy: newCentralSubsidy,
      totalSubsidy: newTotalSubsidy,
      amountAfterSubsidy: newAmountAfterSubsidy,
      discountAmount: newDiscountAmount,
      discount: newDiscountAmount,
      totalAmount: newTotalAmount,
      finalAmount: newFinalAmount,
      remainingAmount: computedRemaining,
      validUntil: computeQuotationValidUntil(new Date())
    });

    const normalizedProducts = preserveCromptonSetIdentity(
      normalizeInaPackageProductFields(prevProducts)
    );
    const productPayload = pickQuotationProductPersistPayload(normalizedProducts);
    const pdfPersistFields = {
      ...buildQuotationProductPdfPersistFields(normalizedProducts),
      ...buildQuotationProductPdfPersistFieldsForUpdate(normalizedProducts)
    };
    const inaPersistFields = {
      ...buildQuotationProductInaPersistFields(normalizedProducts),
      ...buildQuotationProductInaPersistFieldsForUpdate(normalizedProducts)
    };
    if (p.pdfCommercialSet !== undefined) {
      (productPayload as any).pdfCommercialSet = Boolean(p.pdfCommercialSet);
    }

    let quotationProduct =
      quotationAny.products ||
      (await QuotationProduct.findOne({ where: { quotationId: quotation.id } }));

    if (!quotationProduct) {
      quotationProduct = await QuotationProduct.create({
        id: uuidv4(),
        quotationId: quotation.id,
        systemType,
        subtotal: newSubtotal,
        totalAmount: newTotalAmount,
        finalAmount: newFinalAmount,
        stateSubsidy: newStateSubsidy,
        centralSubsidy: newCentralSubsidy,
        ...productPayload,
        ...pdfPersistFields,
        ...inaPersistFields,
        phase: (prevProducts.phase as string) || '1-Phase'
      });
    } else {
      await quotationProduct.update({
        systemType,
        subtotal: newSubtotal,
        totalAmount: newTotalAmount,
        finalAmount: newFinalAmount,
        stateSubsidy: newStateSubsidy,
        centralSubsidy: newCentralSubsidy,
        ...productPayload,
        ...pdfPersistFields,
        ...inaPersistFields,
        phase: (prevProducts.phase as string) || quotationProduct.phase || '1-Phase'
      });
    }

    await CustomPanel.destroy({ where: { quotationId: quotation.id } });
    if (systemType === 'customize' && Array.isArray(customPanelsSrc) && customPanelsSrc.length > 0) {
      await CustomPanel.bulkCreate(
        customPanelsSrc.map((panel: any) => ({
          id: uuidv4(),
          quotationId: quotation.id,
          brand: panel.brand,
          size: panel.size,
          quantity: panel.quantity,
          type: panel.type,
          price: panel.price
        }))
      );
    }

    try {
      await persistQuotationSystemKw(quotation.id, systemType);
    } catch (persistErr) {
      logError('Persist system_kw on system revert failed (non-fatal)', persistErr, {
        quotationId: quotation.id
      });
    }

    await touchQuotationProposalValidity(quotation);

    const updatedQuotation = await Quotation.findByPk(quotation.id, {
      include: [
        { model: QuotationProduct, as: 'products' },
        { model: CustomPanel, as: 'customPanels' },
        { model: Customer, as: 'customer' }
      ]
    });
    const updatedAny = updatedQuotation as any;
    const productsRow = updatedAny?.products;
    const customPanelsData = updatedAny?.customPanels?.map((cp: any) => cp.toJSON()) || [];
    const productEnrichment = quotationProductEnrichmentFields(
      productsRow,
      customPanelsData,
      updatedQuotation?.systemType,
      updatedAny?.systemKw
    );
    const mergedProducts = productEnrichment.products
      ? {
          ...productEnrichment.products,
          customPanels: customPanelsData.length > 0 ? customPanelsData : undefined
        }
      : null;
    const pricing = calculatePricing(
      productsRow || {},
      updatedQuotation!.discount,
      (updatedQuotation as any).discountAmount
    );
    const finalPricing = {
      ...pricing,
      subtotal: Number(updatedQuotation!.subtotal || pricing.subtotal),
      totalAmount: Number(updatedQuotation!.totalAmount || pricing.totalAmount),
      finalAmount: Number(updatedQuotation!.finalAmount || pricing.finalAmount)
    };
    const plain = updatedQuotation!.get({ plain: true }) as unknown as Record<string, unknown>;

    res.json({
      success: true,
      message: `Reverted to ${restored.label || 'previous system'}`,
      data: {
        id: updatedQuotation!.id,
        systemType: updatedQuotation!.systemType,
        ...productEnrichment,
        products: mergedProducts,
        quotationProduct: mergedProducts,
        pricing: finalPricing,
        ...quotationAmountApiFields(plain, finalPricing),
        customer: updatedAny.customer
          ? {
              id: updatedAny.customer.id,
              firstName: updatedAny.customer.firstName,
              lastName: updatedAny.customer.lastName ?? '',
              mobile: updatedAny.customer.mobile,
              email: updatedAny.customer.email ?? ''
            }
          : null,
        ...quotationProposalDateApiFields(updatedQuotation!),
        ...quotationSystemHistoryApiFields(plain)
      }
    });
  } catch (error) {
    logError('Revert quotation system error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

/**
 * POST /quotations/:id/restore-current — make this quotation Current (HANDOFF §23).
 * Other same-customer quotations become Previous. No rows deleted.
 */
export const restoreQuotationCurrent = async (req: Request, res: Response): Promise<void> => {
  try {
    const isAccountManager = req.user && (req.user.role === 'account-management' || req.user.role === 'hr');
    const isInventoryAdmin =
      req.user &&
      (req.user.role === 'admin' ||
        req.user.role === 'super-admin' ||
        req.user.role === 'super-admin-manager');
    if (!req.dealer && !isAccountManager && !isInventoryAdmin) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    const body = (req.body || {}) as Record<string, unknown>;

    // §BB — SPA finalizeSettlement fallback: PATCH /quotations/:id with settlement body
    if (
      String(req.method || '').toUpperCase() === 'PATCH' &&
      isFinalSettlementRequestBody(body)
    ) {
      await submitQuotationFinalSettlement(req, res);
      return;
    }

    // §DO — Send to uploaded / Move back (no file; do not wipe PI URLs).
    if (String(req.method || '').toUpperCase() === 'PATCH') {
      const markedRaw = body.piMarkedUploaded ?? body.pi_marked_uploaded;
      if (markedRaw !== undefined) {
        const marked = parsePiMarkedUploaded(markedRaw);
        if (marked === undefined) {
          res.status(400).json({
            success: false,
            error: { code: 'VAL_001', message: 'piMarkedUploaded must be true or false' }
          });
          return;
        }
        const whereFlag: any = { id: quotationId };
        if (isAccountManager) {
          whereFlag.status = 'approved';
        } else if (req.dealer && req.dealer.role !== 'admin') {
          whereFlag.dealerId = req.dealer.id;
        }
        const target = await Quotation.findOne({ where: whereFlag, attributes: ['id', 'piMarkedUploaded'] });
        if (!target) {
          res.status(404).json({
            success: false,
            error: { code: 'RES_001', message: 'Quotation not found' }
          });
          return;
        }
        await target.update({ piMarkedUploaded: marked });
        const fields = piMarkedUploadedApiFields({ piMarkedUploaded: marked });
        res.json({
          success: true,
          data: {
            id: String(target.id),
            ...fields
          },
          ...fields
        });
        return;
      }
    }

    // PATCH fallback from FE restoreAsCurrent: require { isCurrent: true }.
    if (String(req.method || '').toUpperCase() === 'PATCH') {
      const wantsCurrent =
        body.isCurrent === true ||
        body.is_current === true ||
        body.setAsCurrent === true ||
        body.set_as_current === true;
      if (!wantsCurrent) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_001',
            message:
              'PATCH /quotations/:id supports restoring current via { isCurrent: true }, Final Settlement fields, or { piMarkedUploaded: true|false }'
          }
        });
        return;
      }
    }

    const where: any = { id: quotationId };
    if (isAccountManager) {
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    }

    const quotation = await Quotation.findOne({
      where,
      include: [
        { model: QuotationProduct, as: 'products' },
        { model: Customer, as: 'customer' }
      ]
    });

    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    await markQuotationAsCurrentForCustomer(quotation.customerId, quotation.id);
    await quotation.reload();

    const plain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    const quotationAny = quotation as any;
    const productEnrichment = quotationProductEnrichmentFields(
      quotationAny.products,
      quotationAny.customPanels,
      quotation.systemType,
      quotationAny.systemKw
    );

    res.json({
      success: true,
      message: `${quotation.id} restored as current quotation`,
      data: {
        id: quotation.id,
        customerId: quotation.customerId,
        systemType: quotation.systemType,
        status: quotation.status,
        ...productEnrichment,
        ...quotationCurrentApiFields(plain),
        ...quotationProposalDateApiFields(quotation)
      }
    });
  } catch (error) {
    logError('Restore quotation current error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Update quotation pricing
export const updateQuotationPricing = async (req: Request, res: Response): Promise<void> => {
  try {
    const isAccountManager = req.user && (req.user.role === 'account-management' || req.user.role === 'hr');
    const isInventoryAdmin =
      req.user &&
      (req.user.role === 'admin' ||
        req.user.role === 'super-admin' ||
        req.user.role === 'super-admin-manager');
    const isAccountsOps = hasAccountsPaymentMutatorAccess(req);
    if (!req.dealer && !isAccountManager && !isInventoryAdmin && !isAccountsOps) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    const { 
      subtotal, 
      stateSubsidy, 
      centralSubsidy, 
      discount,
      discountAmount,
      finalAmount,
      paymentMode,
      paidAmount,
      paymentDate,
      paymentStatus
    } = req.body;

    const toFiniteNumber = (value: unknown): number | undefined => {
      if (value === undefined || value === null) return undefined;
      if (typeof value === 'string' && value.trim() === '') return undefined;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    };

    const details: Array<{ field: string; message: string }> = [];
    if (subtotal !== undefined && toFiniteNumber(subtotal) === undefined) {
      details.push({ field: 'subtotal', message: 'subtotal must be a valid number' });
    }
    if (stateSubsidy !== undefined && toFiniteNumber(stateSubsidy) === undefined) {
      details.push({ field: 'stateSubsidy', message: 'stateSubsidy must be a valid number' });
    }
    if (centralSubsidy !== undefined && toFiniteNumber(centralSubsidy) === undefined) {
      details.push({ field: 'centralSubsidy', message: 'centralSubsidy must be a valid number' });
    }
    if (discount !== undefined && toFiniteNumber(discount) === undefined) {
      details.push({ field: 'discount', message: 'discount must be a valid number' });
    }
    if (discountAmount !== undefined && toFiniteNumber(discountAmount) === undefined) {
      details.push({ field: 'discountAmount', message: 'discountAmount must be a valid number' });
    }
    if (finalAmount !== undefined && toFiniteNumber(finalAmount) === undefined) {
      details.push({ field: 'finalAmount', message: 'finalAmount must be a valid number' });
    }
    if (paidAmount !== undefined && toFiniteNumber(paidAmount) === undefined) {
      details.push({ field: 'paidAmount', message: 'paidAmount must be a valid number' });
    }
    if (details.length > 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Validation error',
          details
        }
      });
      return;
    }

    // Account managers / accounts access edit pricing for approved quotations

    // Admins can update all quotations, dealers only their own
    const where: any = { id: quotationId };
    if (isAccountManager || (isAccountsOps && !req.dealer)) {
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    }
    const quotation = await Quotation.findOne({
      where,
      include: [{ model: QuotationProduct, as: 'products' }]
    });

    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    if (
      String(quotation.status || '').toLowerCase() === 'approved' &&
      !(await enforceWorkflowFieldWriteOrRespond(req, res, 'accounts', quotation))
    ) {
      return;
    }

    // Settlement-style pricing write (FE finalizeSettlement fallback): block loan-only.
    const looksLikeSettlementPricing = isFinalSettlementRequestBody(
      (req.body || {}) as Record<string, unknown>
    ) || (discountAmount !== undefined && subtotal === undefined && finalAmount !== undefined);
    if (looksLikeSettlementPricing && rejectLoanOnlyFinalSettlement(quotation, res)) {
      return;
    }

    const quotationAny = quotation as any;
    const currentProducts = quotationAny.products || {};

    // Commercial DCR/BOTH have no subsidy: force 0 and do not deduct from subtotal.
    const isCommercial = resolveCommercialFlag(req.body, currentProducts as Record<string, unknown>);

    // Get current values or use provided values — subtotal optional (Final Settlement omits it)
    const newSubtotal = subtotal !== undefined ? Number(toFiniteNumber(subtotal)) : Number(quotation.subtotal || 0);
    const newStateSubsidy = isCommercial
      ? 0
      : (stateSubsidy !== undefined
        ? Number(toFiniteNumber(stateSubsidy))
        : Number(currentProducts.stateSubsidy ?? (quotation as any).stateSubsidy ?? 0));
    const newCentralSubsidy = isCommercial
      ? 0
      : (centralSubsidy !== undefined
        ? Number(toFiniteNumber(centralSubsidy))
        : Number(currentProducts.centralSubsidy ?? (quotation as any).centralSubsidy ?? 0));
    const newDiscountRaw = discount !== undefined 
      ? Number(toFiniteNumber(discount))
      : Number(quotation.discount || 0);
    const newFinalAmount = finalAmount !== undefined ? Number(toFiniteNumber(finalAmount)) : undefined;
    let newDiscountAmount = discountAmount !== undefined && discountAmount !== null && discountAmount !== ''
      ? Number(toFiniteNumber(discountAmount))
      : undefined;

    // Convention: discount > 100 without discountAmount → absolute INR
    if (newDiscountAmount === undefined && discount !== undefined && newDiscountRaw > 100) {
      newDiscountAmount = newDiscountRaw;
    }
    const newDiscount = newDiscountRaw;

    // Validate discount range
    if (newDiscountAmount !== undefined && (isNaN(newDiscountAmount) || newDiscountAmount < 0)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Discount amount must be a non-negative number',
          details: [{ field: 'discountAmount', message: 'Discount amount must be a non-negative number' }]
        }
      });
      return;
    }

    if (
      newDiscountAmount === undefined &&
      discount !== undefined &&
      (isNaN(newDiscount) || newDiscount < 0 || newDiscount > 100)
    ) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Discount must be between 0 and 100 (percentage), or > 100 for absolute INR',
          details: [{ field: 'discount', message: 'Discount must be between 0 and 100, or > 100 for absolute INR' }]
        }
      });
      return;
    }

    // Validate subtotal only when explicitly sent
    if (subtotal !== undefined && (isNaN(newSubtotal) || newSubtotal <= 0)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Subtotal must be greater than 0',
          details: [{ field: 'subtotal', message: 'Subtotal must be greater than 0' }]
        }
      });
      return;
    }

    // Validate subsidies don't exceed subtotal
    const totalSubsidy = newStateSubsidy + newCentralSubsidy;
    if (totalSubsidy > newSubtotal) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Total subsidy cannot exceed subtotal',
          details: [{ field: 'subsidy', message: `Total subsidy (${totalSubsidy}) cannot exceed subtotal (${newSubtotal})` }]
        }
      });
      return;
    }

    // Prefer stored amountAfterSubsidy when only discount/finalAmount are patched (Final Settlement).
    const amountAfterSubsidy = resolveAmountAfterSubsidy(
      quotation as any,
      { centralSubsidy: newCentralSubsidy, stateSubsidy: newStateSubsidy },
      subtotal !== undefined || stateSubsidy !== undefined || centralSubsidy !== undefined
        ? newSubtotal
        : undefined
    );
    // Persist explicit discountAmount (INR); do not overwrite from %
    const effectiveDiscountAmount = newDiscountAmount !== undefined
      ? newDiscountAmount
      : (amountAfterSubsidy * (newDiscount <= 100 ? newDiscount : 0)) / 100;
    const calculatedTotalAmount = Math.max(0, amountAfterSubsidy - effectiveDiscountAmount);
    const calculatedFinalAmount = calculatedTotalAmount;
    // Prefer client finalAmount when provided (Final Settlement sends effective payable)
    const finalFinalAmount = newFinalAmount !== undefined ? newFinalAmount : calculatedFinalAmount;
    const bodyTotalAmount = req.body.totalAmount !== undefined ? toFiniteNumber(req.body.totalAmount) : undefined;
    const persistedTotalAmount =
      bodyTotalAmount !== undefined ? Number(bodyTotalAmount) : calculatedTotalAmount;

    // Validate finalAmount against stored/computed amountAfterSubsidy
    // Settlement writes may send AM-cap finalAmount that differs slightly from AAS — clamp, don't 400.
    if (
      newFinalAmount !== undefined &&
      (isNaN(newFinalAmount) || newFinalAmount < 0)
    ) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Final amount must be a non-negative number',
          details: [{ field: 'finalAmount', message: 'Final amount must be a non-negative number' }]
        }
      });
      return;
    }
    if (
      !looksLikeSettlementPricing &&
      newFinalAmount !== undefined &&
      newFinalAmount > amountAfterSubsidy + 0.01
    ) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Final amount must be between 0 and amount after subsidy',
          details: [{ field: 'finalAmount', message: `Final amount must be between 0 and ${amountAfterSubsidy}` }]
        }
      });
      return;
    }

    const normalizedPaidAmount = paidAmount !== undefined && paidAmount !== null
      ? Number(toFiniteNumber(paidAmount))
      : undefined;
    const paidForRemaining =
      normalizedPaidAmount !== undefined
        ? normalizedPaidAmount
        : Number(quotation.paidAmount || 0);
    const computedRemaining = looksLikeSettlementPricing
      ? 0
      : remainingPaymentAgainstSubtotal(
          pickQuotationSubtotalForPayments(
            quotation.get({ plain: true }) as unknown as Record<string, unknown>
          ) || Number(quotation.subtotal || 0),
          paidForRemaining,
          effectiveDiscountAmount,
          readBankFeesFromRow(quotation as any)
        );
    const normalizedPaymentStatus = looksLikeSettlementPricing
      ? 'completed'
      : normalizedPaidAmount !== undefined
        ? calculatePaymentStatus(normalizedPaidAmount, persistedTotalAmount)
        : (paymentStatus ?? undefined);

    // When absolute discountAmount is set, store it on `discount` too (FE: discount > 100 ⇒ INR).
    const discountFieldToStore =
      newDiscountAmount !== undefined
        ? effectiveDiscountAmount
        : newDiscount;

    const { actorId } = resolveActorForAudit(req);

    // Update quotation — settlement-shaped PATCH /pricing uses shared §BB persist helper.
    if (looksLikeSettlementPricing) {
      const phases = await loadQuotationPaymentPhases(quotation.id);
      const paid =
        phases.length > 0 ? sumPhasePaidAmounts(phases) : paidForRemaining;
      const plain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
      const alreadyApplied = !!(quotation as any).finalSettlementApplied;
      const settlementPatch = buildFinalSettlementPersistPatch({
        amountAfterSubsidy,
        originalSubtotal: pickQuotationSubtotalForPayments(plain) || Number(quotation.subtotal || amountAfterSubsidy),
        paid,
        existingDiscount: Number((quotation as any).discountAmount || 0),
        alreadyApplied,
        existingSettlementAmount: (quotation as any).finalSettlementAmount,
        // Original body only — do not re-inject effectiveDiscountAmount (retry would double)
        body: (req.body || {}) as Record<string, unknown>,
        actorId
      });
      await quotation.update({
        subtotal: newSubtotal,
        ...settlementPatch,
        paymentMode: paymentMode !== undefined ? paymentMode : quotation.paymentMode,
        paidAmount: normalizedPaidAmount !== undefined ? normalizedPaidAmount : quotation.paidAmount,
        paymentDate: paymentDate !== undefined ? paymentDate : quotation.paymentDate,
        validUntil: computeQuotationValidUntil(new Date())
      });
    } else {
      await quotation.update({
        subtotal: newSubtotal,
        discount: discountFieldToStore,
        totalAmount: persistedTotalAmount,
        finalAmount: finalFinalAmount,
        discountAmount: effectiveDiscountAmount,
        remainingAmount: computedRemaining,
        paymentMode: paymentMode !== undefined ? paymentMode : quotation.paymentMode,
        paidAmount: normalizedPaidAmount !== undefined ? normalizedPaidAmount : quotation.paidAmount,
        paymentDate: paymentDate !== undefined ? paymentDate : quotation.paymentDate,
        paymentStatus: normalizedPaymentStatus !== undefined ? normalizedPaymentStatus : quotation.paymentStatus,
        validUntil: computeQuotationValidUntil(new Date())
      });
    }

    // Update products with subsidies and/or the commercial flag if provided
    const commercialFlagProvided = commercialFlagDefinedInBody(req.body);
    if (stateSubsidy !== undefined || centralSubsidy !== undefined || commercialFlagProvided) {
      let quotationProduct = quotationAny.products || await QuotationProduct.findOne({ 
        where: { quotationId: quotation.id } 
      });

      const commercialPersistFields = commercialFlagProvided
        ? { pdfCommercialSet: isCommercial }
        : {};

      if (!quotationProduct) {
        // Get systemType and pricing from quotation
        quotationProduct = await QuotationProduct.create({
          id: uuidv4(),
          quotationId: quotation.id,
          systemType: quotation.systemType,
          subtotal: Number(quotation.subtotal || 0),
          totalAmount: Number(quotation.totalAmount || 0),
          stateSubsidy: newStateSubsidy,
          centralSubsidy: newCentralSubsidy,
          ...commercialPersistFields
        });
      } else {
        await quotationProduct.update({
          stateSubsidy: newStateSubsidy,
          centralSubsidy: newCentralSubsidy,
          ...commercialPersistFields
        });
      }
    }

    await quotation.reload();
    const qPricingAny = quotation as any;

    res.json({
      success: true,
      data: {
        id: quotation.id,
        paymentMode: quotation.paymentMode,
        paidAmount: quotation.paidAmount ? Number(quotation.paidAmount) : null,
        paymentDate: quotation.paymentDate,
        paymentStatus: looksLikeSettlementPricing ? 'completed' : quotation.paymentStatus,
        finalSettlementApplied: !!qPricingAny.finalSettlementApplied,
        final_settlement_applied: !!qPricingAny.finalSettlementApplied,
        finalSettlementAmount:
          qPricingAny.finalSettlementAmount != null
            ? Number(qPricingAny.finalSettlementAmount)
            : null,
        finalSettlementRemarks: readFinalSettlementRemarksFromRow(
          quotation.get({ plain: true }) as unknown as Record<string, unknown>
        ),
        pricing: {
          subtotal: newSubtotal,
          totalSubsidy: totalSubsidy,
          stateSubsidy: newStateSubsidy,
          centralSubsidy: newCentralSubsidy,
          amountAfterSubsidy: amountAfterSubsidy,
          discount: discountFieldToStore,
          discountAmount: effectiveDiscountAmount,
          totalAmount: persistedTotalAmount,
          finalAmount: finalFinalAmount,
          finalSettlementApplied: !!qPricingAny.finalSettlementApplied,
          finalSettlementAmount:
            qPricingAny.finalSettlementAmount != null
              ? Number(qPricingAny.finalSettlementAmount)
              : null
        },
        discount: discountFieldToStore,
        discountAmount: effectiveDiscountAmount,
        discount_amount: effectiveDiscountAmount,
        subtotal: newSubtotal,
        totalAmount: persistedTotalAmount,
        finalAmount: finalFinalAmount,
        remaining: computedRemaining,
        remainingAmount: computedRemaining,
        ...quotationProposalDateApiFields(quotation)
      }
    });
  } catch (error) {
    logError('Update quotation pricing error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const updateQuotationPaymentDetails = async (req: Request, res: Response): Promise<void> => {
  try {
    // Payment / installment save only — never mutates installation_status / installer_approved_at.
    // paymentStatus=completed is not installer Complete (POST …/documents).
    const { quotationId } = req.params;
    const {
      paymentMode,
      paymentType: paymentTypeBody,
      paymentStatus: paymentStatusFromBody,
      subsidyCheques,
      remaining: remainingFromBody,
      remainingAmount: remainingAmountFromBody,
      finalSettlementAmount,
      finalSettlementApplied
    } = req.body as {
      paymentType?: 'loan' | 'cash' | 'mix';
      paymentMode?: 'cash' | 'upi' | 'loan' | 'netbanking' | 'bank_transfer' | 'cheque' | 'card' | 'mix';
      paymentStatus?: 'pending' | 'partial' | 'completed';
      phases?: any[];
      installments?: any[];
      paymentPhases?: any[];
      remaining?: number;
      remainingAmount?: number;
      finalSettlementAmount?: number;
      finalSettlementApplied?: boolean;
      subsidyCheques?: Array<{
        id: string;
        details: string;
        amount: number;
        status: 'pending' | 'cleared';
        clearedAt?: string;
      }>;
    };
    const paymentType =
      paymentTypeBody ||
      (paymentMode && ['loan', 'cash', 'mix'].includes(paymentMode) ? (paymentMode as 'loan' | 'cash' | 'mix') : undefined);
    const phasePayload = req.body.phases ?? req.body.installments ?? req.body.paymentPhases;
    // Only rewrite phases when the client explicitly sent a phase array (Final Settlement does not).
    const hasPhasePayload = Array.isArray(phasePayload);

    if (!hasAccountsPaymentMutatorAccess(req)) {
      res.status(403).json({
        success: false,
        error: {
          code: 'AUTH_004',
          message: 'Insufficient permissions. Payment details are Account Management only.'
        }
      });
      return;
    }

    const where: any = { id: quotationId, status: 'approved' };

    const quotation = await Quotation.findOne({ where });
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

    // Loan-only cannot apply Final Settlement (cash / mix only) — even via payment-details flag.
    const body = (req.body || {}) as Record<string, unknown>;
    const settlingRequest =
      finalSettlementApplied === true || isFinalSettlementRequestBody(body);
    if (settlingRequest && rejectLoanOnlyFinalSettlement(quotation, res)) {
      return;
    }

    const { actorId } = resolveActorForAudit(req);
    const siteCostParsed = parseSiteCostFromBody(body);
    const siteCostFields =
      siteCostParsed !== undefined ? { siteCost: siteCostParsed } : {};
    const paymentTypeForFees =
      paymentType ||
      normalizePaymentType((quotation as any).paymentType) ||
      normalizePaymentType((quotation as any).paymentMode);
    const requestedBankFees = parseBankFeesAmount(pickBankFeesRaw(body));
    const bodyHasBankFees = bodyMentionsBankFees(body);
    const bankFeesFields =
      bodyHasBankFees || paymentTypeForFees === 'cash'
        ? {
            bankFees: resolvePersistedBankFees({
              paymentType: paymentTypeForFees,
              requested: requestedBankFees,
              existing: (quotation as any).bankFees
            })
          }
        : {};
    const feesForRemaining =
      bankFeesFields.bankFees ?? readBankFeesFromRow(quotation as any, paymentTypeForFees);
    const settlementRemarksParsed = parseOptionalFinalSettlementRemarks(body);
    const settlementFields = {
      ...(finalSettlementAmount !== undefined
        ? { finalSettlementAmount: Number(finalSettlementAmount) }
        : {}),
      ...(settlingRequest
        ? {
            finalSettlementApplied: true,
            finalSettlementAt: new Date(),
            finalSettlementBy: actorId
          }
        : finalSettlementApplied !== undefined
          ? { finalSettlementApplied: !!finalSettlementApplied }
          : {}),
      ...(settlementRemarksParsed !== undefined
        ? { finalSettlementRemarks: settlementRemarksParsed }
        : {})
    };

    if (hasPhasePayload) {
      const normalizedPhases = normalizePaymentPhases(phasePayload, actorId);
      // Optional §28: reject phase paymentMode not allowed for quotation paymentType
      const qPaymentType =
        paymentType ||
        normalizePaymentType((quotation as any).paymentType) ||
        normalizePaymentType((quotation as any).paymentMode);
      if (qPaymentType) {
        for (const ph of normalizedPhases) {
          if (!ph.paymentMode) continue;
          if (!isPhaseModeAllowedForPaymentType(qPaymentType, ph.paymentMode)) {
            res.status(400).json({
              success: false,
              error: {
                code: 'VAL_PHASE_MODE',
                message: `paymentMode "${ph.paymentMode}" not allowed for paymentType "${qPaymentType}" (phase ${ph.phaseNumber})`
              }
            });
            return;
          }
        }
      }
      const replacePhases = shouldReplacePaymentPhases(req, true);
      if (replacePhases) {
        await replaceQuotationPaymentPhases(quotation.id, normalizedPhases, actorId);
      } else {
        await upsertQuotationPaymentPhases(quotation.id, normalizedPhases, actorId);
      }

      const mergedPhases = await loadQuotationPaymentPhases(quotation.id);
      const totalPaidAmount = sumPhasePaidAmounts(mergedPhases);
      const plainQ = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
      const discountAmt = Number((quotation as any).discountAmount || 0);
      // §31: AM installment cap = subtotal − discount (not amountAfterSubsidy − discount)
      const paymentCap = pickAmInstallmentPaymentCap(plainQ);
      const amGross = pickQuotationSubtotalForPayments(plainQ);
      if (totalPaidAmount > paymentCap + 0.01) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_012',
            message: `Total paid (${totalPaidAmount}) cannot exceed subtotal (${paymentCap})`
          }
        });
        return;
      }
      const reconciled = reconcilePaymentRemainingStatus(
        paymentStatusFromBody ?? quotation.paymentStatus,
        amGross || paymentCap,
        totalPaidAmount,
        discountAmt,
        undefined,
        undefined,
        feesForRemaining
      );
      const settlingNow = settlingRequest;
      // Final settlement with phases: never VAL_013 — flag + remaining 0 must persist (§BB).
      if (
        paymentStatusFromBody === 'completed' &&
        reconciled.remaining > 0.01 &&
        !settlingNow
      ) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_013',
            message:
              `Cannot mark payment completed while unpaid remaining (${reconciled.remaining}) exists. Apply remaining as discountAmount via PATCH /pricing first.`
          }
        });
        return;
      }
      const remainingStored =
        settlingNow || (paymentStatusFromBody === 'completed' && reconciled.remaining <= 0.01)
          ? 0
          : reconciled.remaining;
      const resolvedPaymentStatus =
        settlingNow || (paymentStatusFromBody === 'completed' && reconciled.remaining <= 0.01)
          ? 'completed'
          : paymentStatusFromBody !== undefined && paymentStatusFromBody !== null && reconciled.remaining <= 0.01
            ? paymentStatusFromBody
            : reconciled.paymentStatus;

      const latestPaymentDate = mergedPhases
        .map((phase) => phase.paymentDate)
        .filter((value): value is string => !!value)
        .sort()
        .pop() || null;

      // When settling via payment-details+phases, clear AAS payable via shared §BB helper.
      let settlementDiscountPatch: Record<string, unknown> = {};
      if (settlingNow) {
        const amountAfterSubsidyCap = resolveAmountAfterSubsidy(quotation as any);
        const alreadyApplied = !!(quotation as any).finalSettlementApplied;
        settlementDiscountPatch = buildFinalSettlementPersistPatch({
          amountAfterSubsidy: amountAfterSubsidyCap,
          originalSubtotal: amGross || paymentCap || amountAfterSubsidyCap,
          paid: totalPaidAmount,
          existingDiscount: discountAmt,
          alreadyApplied,
          existingSettlementAmount: (quotation as any).finalSettlementAmount,
          body,
          actorId
        });
      }

      await quotation.update(
        omitInstallationFieldsFromPaymentPatch({
          paymentMode: paymentMode !== undefined ? paymentMode : quotation.paymentMode,
          paymentType: paymentType !== undefined ? paymentType : (quotation as any).paymentType,
          paymentStatus: resolvedPaymentStatus,
          paidAmount: totalPaidAmount,
          paymentDate: latestPaymentDate ? new Date(latestPaymentDate) : quotation.paymentDate,
          paymentPhases: mergedPhases,
          remainingAmount: remainingStored,
          ...settlementDiscountPatch,
          ...siteCostFields,
          ...bankFeesFields,
          ...(settlingNow ? {} : settlementFields),
          ...(subsidyCheques !== undefined ? { subsidyCheques } : {}),
          paymentPlanUpdatedBy: actorId,
          paymentPlanUpdatedAt: new Date()
        }) as any
      );
    } else if (settlingRequest) {
      // Flag-only / settlement-shaped Final Settlement (fallback): persist the write-off itself so
      // this call alone settles even if PATCH /pricing never ran. Do NOT touch installments.
      const existingDiscount = Number((quotation as any).discountAmount || 0);
      const amountAfterSubsidyCap = resolveAmountAfterSubsidy(quotation as any);
      const paidAmt =
        Number(quotation.paidAmount || 0) ||
        sumPhasePaidAmounts(await loadQuotationPaymentPhases(quotation.id));
      const plainSettle = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
      const alreadyApplied = !!(quotation as any).finalSettlementApplied;
      const settlementPatch = buildFinalSettlementPersistPatch({
        amountAfterSubsidy: amountAfterSubsidyCap,
        originalSubtotal:
          pickQuotationSubtotalForPayments(plainSettle) ||
          Number(quotation.subtotal || amountAfterSubsidyCap),
        paid: paidAmt,
        existingDiscount,
        alreadyApplied,
        existingSettlementAmount: (quotation as any).finalSettlementAmount,
        body,
        actorId
      });

      await quotation.update(
        omitInstallationFieldsFromPaymentPatch({
          paymentMode: paymentMode !== undefined ? paymentMode : quotation.paymentMode,
          paymentType: paymentType !== undefined ? paymentType : (quotation as any).paymentType,
          ...settlementPatch,
          ...siteCostFields,
          ...bankFeesFields,
          ...(subsidyCheques !== undefined ? { subsidyCheques } : {}),
          paymentPlanUpdatedBy: actorId,
          paymentPlanUpdatedAt: new Date()
        }) as any
      );
    } else {
      // Status-only / bank-fees / site-cost — do not touch installments; skip VAL_012.
      // Paid must match GET (SUM phases). Stale quotation.paidAmount caused VAL_013 on
      // fee-only PATCH when Accounts marked completed after fees covered the gap (§DI).
      const discountAmt = Number((quotation as any).discountAmount || 0);
      const remainingBaseSubtotal = pickQuotationSubtotalForPayments(
        quotation.get({ plain: true }) as unknown as Record<string, unknown>
      );
      const phasePaidSum = sumPhasePaidAmounts(await loadQuotationPaymentPhases(quotation.id));
      const paidAmt =
        phasePaidSum > 0.01 ? phasePaidSum : Number(quotation.paidAmount || 0);
      const reconciled = reconcilePaymentRemainingStatus(
        paymentStatusFromBody ?? quotation.paymentStatus,
        remainingBaseSubtotal,
        paidAmt,
        discountAmt,
        undefined,
        undefined,
        feesForRemaining
      );

      // Guard: don't fake completion when an unpaid gap exists and no settlement flag was sent.
      if (paymentStatusFromBody === 'completed' && reconciled.remaining > 0.01) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VAL_013',
            message:
              `Cannot mark payment completed while unpaid remaining (${reconciled.remaining}) exists. Apply remaining as discountAmount via PATCH /pricing first, or send finalSettlementApplied: true.`
          }
        });
        return;
      }

      const bodyRemaining =
        remainingFromBody !== undefined
          ? Number(remainingFromBody)
          : remainingAmountFromBody !== undefined
            ? Number(remainingAmountFromBody)
            : undefined;

      // Bank fees reduce remaining. The Accounts client still sends the gross gap
      // (fees not subtracted), so a fee save must keep the fee-adjusted remaining.
      const remainingStored =
        bankFeesFields.bankFees !== undefined
          ? reconciled.remaining
          : paymentStatusFromBody === 'completed' || (bodyRemaining !== undefined && bodyRemaining <= 0.01)
            ? 0
            : bodyRemaining !== undefined
              ? Math.max(0, bodyRemaining)
              : reconciled.remaining;

      const resolvedPaymentStatus =
        bankFeesFields.bankFees !== undefined
          ? reconciled.paymentStatus
          : paymentStatusFromBody === 'completed' && remainingStored <= 0.01
            ? 'completed'
            : paymentStatusFromBody !== undefined
              ? paymentStatusFromBody
              : reconciled.paymentStatus;

      await quotation.update(
        omitInstallationFieldsFromPaymentPatch({
          paymentMode: paymentMode !== undefined ? paymentMode : quotation.paymentMode,
          paymentType: paymentType !== undefined ? paymentType : (quotation as any).paymentType,
          ...(paymentStatusFromBody !== undefined ||
          bodyRemaining !== undefined ||
          bankFeesFields.bankFees !== undefined
            ? { paymentStatus: resolvedPaymentStatus, remainingAmount: remainingStored }
            : {}),
          ...siteCostFields,
          ...bankFeesFields,
          ...settlementFields,
          ...(subsidyCheques !== undefined ? { subsidyCheques } : {}),
          paymentPlanUpdatedBy: actorId,
          paymentPlanUpdatedAt: new Date()
        }) as any
      );
    }

    await quotation.reload();
    const responsePhases = await loadQuotationPaymentPhases(quotation.id);
    const totalPaidSaved =
      quotation.paidAmount != null
        ? Number(quotation.paidAmount)
        : sumPhasePaidAmounts(responsePhases);
    const remainingBaseOut = pickQuotationSubtotalForPayments(
      quotation.get({ plain: true }) as unknown as Record<string, unknown>
    );
    const discountAmtOut = Number((quotation as any).discountAmount || 0);
    const qAny = quotation as any;
    const reconciledOut = reconcilePaymentRemainingStatus(
      quotation.paymentStatus,
      remainingBaseOut,
      totalPaidSaved,
      discountAmtOut,
      !!qAny.finalSettlementApplied,
      qAny.finalSettlementAmount != null ? Number(qAny.finalSettlementAmount) : null,
      readBankFeesFromRow(quotation as any)
    );
    const subsidyChequesOut = Array.isArray(qAny.subsidyCheques) ? qAny.subsidyCheques : [];
    const rowPlain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;

    res.json({
      success: true,
      data: {
        id: quotation.id,
        quotationId: quotation.id,
        ...quotationPaymentApiFields(rowPlain),
        ...quotationAdminMetadataFields(rowPlain),
        ...quotationAmountApiFields(rowPlain),
        // Echo install fields unchanged so clients keep payment vs install independent.
        installationStatus: (quotation as any).installationStatus || null,
        installation_status: (quotation as any).installationStatus || null,
        installerApprovedAt: (quotation as any).installerApprovedAt || null,
        installer_approved_at: (quotation as any).installerApprovedAt || null,
        paymentStatus: reconciledOut.paymentStatus,
        subtotal: Number(quotation.subtotal || 0),
        discountAmount: discountAmtOut,
        discount_amount: discountAmtOut,
        paidAmount: totalPaidSaved,
        remaining: reconciledOut.remaining,
        remainingAmount: reconciledOut.remaining,
        finalSettlementAmount:
          qAny.finalSettlementAmount != null ? Number(qAny.finalSettlementAmount) : null,
        finalSettlementApplied: !!qAny.finalSettlementApplied,
        finalSettlementAt: qAny.finalSettlementAt || null,
        subsidyCheques: subsidyChequesOut,
        subsidy_cheques: subsidyChequesOut,
        installments: responsePhases,
        paymentPhases: responsePhases,
        payment_phases: responsePhases,
        paymentPlanUpdatedBy: (quotation as any).paymentPlanUpdatedBy || null,
        paymentPlanUpdatedAt: (quotation as any).paymentPlanUpdatedAt || null,
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Update quotation payment details error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

/**
 * Optional one-shot Final Settlement: write off remaining as discountAmount, mark completed.
 * Prefer FE sequence (PATCH pricing → status-only payment-details); this is a convenience.
 * §BB: always persist applied/amount/completed/remaining=0 so hard refresh stays settled.
 */
export const submitQuotationFinalSettlement = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasAccountsPaymentMutatorAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const { quotationId } = req.params;
    const body = (req.body || {}) as Record<string, unknown>;
    // Client sends amount / settlementAmount (= Remaining write-off) and absolute discountAmount.
    const settlementRaw =
      body.amount ?? body.settlementAmount ?? body.finalSettlementAmount;
    const absoluteDiscountRaw = body.discountAmount;
    const settlementParsed =
      settlementRaw !== undefined && settlementRaw !== null && String(settlementRaw).trim() !== ''
        ? Number(settlementRaw)
        : NaN;
    const absoluteDiscountParsed =
      absoluteDiscountRaw !== undefined &&
      absoluteDiscountRaw !== null &&
      String(absoluteDiscountRaw).trim() !== ''
        ? Number(absoluteDiscountRaw)
        : NaN;

    if (
      (!Number.isFinite(settlementParsed) || settlementParsed < 0) &&
      (!Number.isFinite(absoluteDiscountParsed) || absoluteDiscountParsed < 0)
    ) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'amount must be a non-negative number (settlement = remaining only)'
        }
      });
      return;
    }

    const quotation = await Quotation.findOne({
      where: { id: quotationId, status: 'approved' },
      include: [{ model: QuotationProduct, as: 'products' }]
    });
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

    const phases = await loadQuotationPaymentPhases(quotation.id);
    const remarksParsed = parseOptionalFinalSettlementRemarks(body);

    const buildSettlementResponse = (qRow: typeof quotation, phaseRows: typeof phases) => {
      const qAny = qRow as any;
      const remarksEcho = readFinalSettlementRemarksFromRow(
        qRow.get({ plain: true }) as unknown as Record<string, unknown>
      );
      return {
        id: qRow.id,
        discountAmount: Number(qAny.discountAmount || 0),
        discount_amount: Number(qAny.discountAmount || 0),
        remaining: 0,
        remainingAmount: 0,
        paymentStatus: 'completed' as const,
        finalSettlementAmount:
          qAny.finalSettlementAmount != null ? Number(qAny.finalSettlementAmount) : null,
        finalSettlementApplied: true,
        final_settlement_applied: true,
        finalSettlementAt: qAny.finalSettlementAt || null,
        finalSettlementBy: qAny.finalSettlementBy || null,
        finalSettlementRemarks: remarksEcho,
        final_settlement_remarks: remarksEcho,
        installments: phaseRows,
        paymentPhases: phaseRows
      };
    };

    // Idempotent: if already settled, heal remaining/status/doubled d; never ADD discount again.
    if ((quotation as any).finalSettlementApplied === true) {
      const paidHeal =
        phases.length > 0
          ? sumPhasePaidAmounts(phases)
          : Number(quotation.paidAmount || 0);
      const aasHeal = resolveAmountAfterSubsidy(
        quotation as any,
        (quotation as any).products
      );
      const plainHeal = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
      const { actorId: actorHeal } = resolveActorForAudit(req);
      const healPatch = buildFinalSettlementPersistPatch({
        amountAfterSubsidy: aasHeal,
        originalSubtotal:
          pickQuotationSubtotalForPayments(plainHeal) ||
          Number(quotation.subtotal || aasHeal),
        paid: paidHeal,
        existingDiscount: Number((quotation as any).discountAmount || 0),
        alreadyApplied: true,
        existingSettlementAmount: (quotation as any).finalSettlementAmount,
        body,
        actorId: actorHeal
      });
      const heal: Record<string, unknown> = {
        remainingAmount: 0,
        paymentStatus: 'completed',
        finalSettlementApplied: true,
        finalSettlementAmount: healPatch.finalSettlementAmount,
        discountAmount: healPatch.discountAmount,
        discount: healPatch.discountAmount,
        totalAmount: healPatch.totalAmount,
        finalAmount: healPatch.finalAmount
      };
      if (remarksParsed !== undefined) heal.finalSettlementRemarks = remarksParsed;
      else if (healPatch.finalSettlementRemarks !== undefined) {
        heal.finalSettlementRemarks = healPatch.finalSettlementRemarks;
      }
      await quotation.update(heal);
      await quotation.reload();
      res.json({
        success: true,
        data: buildSettlementResponse(quotation, phases)
      });
      return;
    }

    if (rejectLoanOnlyFinalSettlement(quotation, res)) return;

    const paid =
      phases.length > 0
        ? sumPhasePaidAmounts(phases)
        : Number(quotation.paidAmount || 0);
    const amountAfterSubsidy = resolveAmountAfterSubsidy(
      quotation as any,
      (quotation as any).products
    );
    const existingDiscount = Number((quotation as any).discountAmount || 0);
    const { actorId } = resolveActorForAudit(req);
    const plainSettle = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    const patch = buildFinalSettlementPersistPatch({
      amountAfterSubsidy,
      originalSubtotal:
        pickQuotationSubtotalForPayments(plainSettle) ||
        Number(quotation.subtotal || amountAfterSubsidy),
      paid,
      existingDiscount,
      alreadyApplied: false, // caller already returned early when applied
      existingSettlementAmount: (quotation as any).finalSettlementAmount,
      body,
      actorId
    });

    logInfo('Final settlement persist', {
      quotationId,
      paid,
      amountAfterSubsidy,
      originalSubtotal: pickQuotationSubtotalForPayments(plainSettle) || Number(quotation.subtotal || 0),
      existingDiscount,
      gap: patch.finalSettlementAmount,
      newDiscountAmount: patch.discountAmount,
      remarks: patch.finalSettlementRemarks ?? remarksParsed ?? null
    });

    await quotation.update({
      ...patch,
      paymentPlanUpdatedBy: actorId,
      paymentPlanUpdatedAt: new Date(),
      validUntil: computeQuotationValidUntil(new Date())
    });

    await quotation.reload();
    const qAny = quotation as any;
    if (qAny.finalSettlementApplied !== true) {
      logError(
        'Final settlement flag did not persist after update',
        new Error('finalSettlementApplied not true after reload'),
        { quotationId }
      );
      res.status(500).json({
        success: false,
        error: {
          code: 'SYS_001',
          message:
            'Settlement write did not persist finalSettlementApplied — check quotations.finalSettlementApplied column mapping'
        }
      });
      return;
    }

    const responsePhases = await loadQuotationPaymentPhases(quotation.id);
    res.json({
      success: true,
      data: buildSettlementResponse(quotation, responsePhases)
    });
  } catch (error) {
    logError('Submit final settlement error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

/**
 * Revert final settlement.
 * Clears settlement audit fields and recomputes discount/finalAmount/remaining/paymentStatus
 * while keeping installment/phases rows unchanged.
 */
export const revertQuotationFinalSettlement = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!hasAccountsPaymentMutatorAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const { quotationId } = req.params;
    const quotation = await Quotation.findOne({
      where: { id: quotationId, status: 'approved' },
      include: [{ model: QuotationProduct, as: 'products' }]
    });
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

    const phases = await loadQuotationPaymentPhases(quotation.id);
    const paid =
      phases.length > 0
        ? sumPhasePaidAmounts(phases)
        : Number((quotation as any).paidAmount || 0);

    const amountAfterSubsidy = resolveAmountAfterSubsidy(
      quotation as any,
      (quotation as any).products
    );

    const settlementAmount = Number((quotation as any).finalSettlementAmount || 0);
    const currentDiscountAmount = Number((quotation as any).discountAmount || 0);

    // Required discount (server-side) to clear remaining based on amountAfterSubsidy and paid.
    const discountToClear = Math.max(
      0,
      amountAfterSubsidy - Math.min(paid, amountAfterSubsidy)
    );

    // Revert discount:
    // - If current discount is already higher than what's required to clear the balance,
    //   assume settlement did not change discount; keep it.
    // - Otherwise, derive the "pre-settlement" discount using AM audit settlementAmount
    //   and the AM-visible cap (quotation.subtotal).
    let newDiscountAmount = currentDiscountAmount;
    if (settlementAmount > 0) {
      const likelyDiscountWasTouched = currentDiscountAmount <= discountToClear + 0.01;
      if (likelyDiscountWasTouched) {
        const amCap = Number(quotation.subtotal || 0) || amountAfterSubsidy;
        const derivedPreDiscount = amCap - paid - settlementAmount;
        if (Number.isFinite(derivedPreDiscount)) {
          newDiscountAmount = Math.max(
            0,
            Math.min(currentDiscountAmount, derivedPreDiscount)
          );
        }
      }
    }

    newDiscountAmount = Math.max(0, Math.min(newDiscountAmount, amountAfterSubsidy));
    const finalAmount = Math.max(0, amountAfterSubsidy - newDiscountAmount);
    const bankFeesAmt = readBankFeesFromRow(quotation as any);
    const remainingAmount = remainingPaymentAgainstSubtotal(
      Number(quotation.subtotal || 0) || amountAfterSubsidy,
      paid,
      newDiscountAmount,
      bankFeesAmt
    );

    const epsilon = 0.01;
    const paymentStatus =
      remainingAmount > epsilon
        ? paid > epsilon
          ? 'partial'
          : 'pending'
        : paid > epsilon || newDiscountAmount > epsilon || bankFeesAmt > epsilon
          ? 'completed'
          : 'pending';

    const { actorId } = resolveActorForAudit(req);
    await quotation.update({
      discountAmount: newDiscountAmount,
      discount: newDiscountAmount,
      totalAmount: finalAmount,
      finalAmount: finalAmount,
      amountAfterSubsidy: amountAfterSubsidy,
      remainingAmount,
      paymentStatus,

      // Clear settlement audit fields + remarks (§BB)
      finalSettlementApplied: false,
      finalSettlementAmount: 0,
      finalSettlementAt: null,
      finalSettlementBy: null,
      finalSettlementRemarks: null,

      paymentPlanUpdatedBy: actorId,
      paymentPlanUpdatedAt: new Date()
    });

    await quotation.reload();
    const responsePhases = await loadQuotationPaymentPhases(quotation.id);
    const qAny = quotation as any;

    res.json({
      success: true,
      data: {
        id: quotation.id,
        quotationId: quotation.id,
        discountAmount: Number(qAny.discountAmount || 0),
        discount_amount: Number(qAny.discountAmount || 0),
        remaining: remainingAmount,
        remainingAmount: remainingAmount,
        paymentStatus,
        finalSettlementAmount: 0,
        finalSettlementApplied: false,
        finalSettlementAt: null,
        finalSettlementBy: null,
        finalSettlementRemarks: null,
        final_settlement_remarks: null,
        installments: responsePhases,
        paymentPhases: responsePhases
      }
    });
  } catch (error) {
    logError('Revert final settlement error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const updateQuotationInstallationScheduledAt = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const { installationScheduledAt } = req.body as { installationScheduledAt: string | null };

    const quotation = await Quotation.findByPk(quotationId);
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    await quotation.update({
      installationScheduledAt
    });

    const rowPlain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    res.json({
      success: true,
      data: {
        id: quotation.id,
        quotationId: quotation.id,
        ...quotationAdminMetadataFields(rowPlain),
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Update quotation installation scheduled date error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const updateQuotationInstallationRelease = async (req: Request, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const body = req.body as {
      installationReadyForInstaller?: boolean;
      installation_ready_for_installer?: boolean;
      installationReleasedAt?: string | null;
      installation_released_at?: string | null;
      retrieveFromInstallation?: boolean;
      allowRevert?: boolean;
      force?: boolean;
      adminOverride?: boolean;
      source?: string;
    };

    const installationReadyForInstaller =
      body.installationReadyForInstaller ?? body.installation_ready_for_installer;
    const installationReleasedAt = body.installationReleasedAt ?? body.installation_released_at;

    if (typeof installationReadyForInstaller !== 'boolean') {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'installationReadyForInstaller (or installation_ready_for_installer) must be boolean'
        }
      });
      return;
    }

    // Account-management / accounts access / admin; dealer-admin JWT kept for backward compatibility.
    if (!hasAccountsPaymentMutatorAccess(req)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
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

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'accounts', quotation))) {
      return;
    }

    const role = req.user?.role;
    const isRetrieve =
      installationReadyForInstaller === false &&
      isRetrieveFromInstallationRequest(body as Record<string, unknown>);

    if (isRetrieve) {
      try {
        const force =
          body.force === true ||
          body.adminOverride === true ||
          body.allowRevert === true ||
          body.retrieveFromInstallation === true;
        await applyRetrieveFromInstallation(quotation, { force });
      } catch (error) {
        if (error instanceof RetrieveFromInstallationError) {
          res.status(error.status).json({
            success: false,
            error: { code: error.code, message: error.message }
          });
          return;
        }
        throw error;
      }
    } else {
      const releaseTimestamp =
        installationReadyForInstaller === true
          ? (installationReleasedAt ? new Date(installationReleasedAt) : new Date())
          : null;

      const existingHistory = Array.isArray((quotation as any).statusHistory)
        ? ([...(quotation as any).statusHistory] as Array<{
            status: string;
            at: string;
            actorRole?: string | null;
            actorId?: string | null;
          }>)
        : [];
      existingHistory.push({
        status: installationReadyForInstaller ? 'installation_released' : 'installation_release_revoked',
        at: new Date().toISOString(),
        actorRole: role || req.dealer?.role || null,
        actorId: req.user?.id || req.dealer?.id || null
      });

      const currentInstall = String(quotation.installationStatus || '').trim();
      await quotation.update({
        installationReadyForInstaller,
        installationReleasedAt: releaseTimestamp,
        installationHoldAt: null,
        // Sending again keeps the step the file was on. Only a fresh file starts at pending.
        installationStatus: (installationReadyForInstaller
          ? currentInstall || 'pending_installer'
          : quotation.installationStatus) as typeof quotation.installationStatus,
        statusHistory: existingHistory
      });
    }

    await quotation.reload();

    const rowPlain = quotation.get({ plain: true }) as unknown as Record<string, unknown>;
    res.json({
      success: true,
      data: {
        id: quotation.id,
        quotationId: quotation.id,
        ...serializeInstallationReleaseFields(rowPlain),
        ...quotationAdminMetadataFields(rowPlain),
        updatedAt: quotation.updatedAt
      }
    });
  } catch (error) {
    logError('Update quotation installation release error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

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

const buildS3Url = (key: string) => {
  const publicBase = process.env.AWS_S3_PUBLIC_URL;
  if (publicBase) {
    return `${publicBase.replace(/\/$/, '')}/${key}`;
  }
  const bucket = normalizeAwsEnvValue(process.env.AWS_BUCKET_NAME, 'cbpl-bajaj-node');
  const region = normalizeAwsEnvValue(process.env.AWS_REGION, 'ap-south-1');
  const host = region === 'us-east-1' ? 's3.amazonaws.com' : `s3.${region}.amazonaws.com`;
  return `https://${bucket}.${host}/${key}`;
};

const uploadFileToS3 = async (file: Express.Multer.File, quotationId: string, fieldName: string) => {
  const bucket = normalizeAwsEnvValue(process.env.AWS_BUCKET_NAME, 'cbpl-bajaj-node');
  if (!bucket) {
    throw new Error('AWS_BUCKET_NAME is not configured');
  }
  const ext = path.extname(file.originalname || '');
  const safeBase = path
    .basename(file.originalname || 'proof', ext)
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 60) || 'proof';
  const key =
    fieldName === 'expenseProof'
      ? `quotations/${quotationId}/expense-proofs/${uuidv4()}-${safeBase}${ext}`
      : `quotation-documents/${quotationId}/${fieldName}-${Date.now()}${ext}`;

  const s3 = getS3Client();
  await s3
    .putObject({
      Bucket: bucket,
      Key: key,
      Body: file.buffer,
      ContentType: resolveImageContentTypeForUpload(file)
    })
    .promise();

  return buildS3Url(key);
};

const wrapQuotationDocumentUploadError = (fieldName: string, error: any): never => {
  const message = typeof error?.message === 'string' ? error.message : 'Upload failed';
  const code = typeof error?.code === 'string' ? error.code : undefined;
  const statusCode = code === 'AccessDenied' ? 403 : 502;
  const errorCode = code === 'AccessDenied' ? 'AUTH_004' : 'SYS_001';

  const wrapped: any = new Error(message);
  wrapped.statusCode = statusCode;
  wrapped.errorPayload = {
    success: false,
    error: {
      code: errorCode,
      message: `Failed to upload ${fieldName}. ${message}`,
      details: [
        { field: fieldName, message },
        ...(code ? [{ field: 's3Code', message: code }] : [])
      ]
    }
  };
  throw wrapped;
};

const uploadDocumentFieldFileSafe = async (
  file: Express.Multer.File,
  fieldName: string,
  quotationId: string
): Promise<string> => {
  try {
    return await uploadFileToS3(file, quotationId, fieldName);
  } catch (error: any) {
    return wrapQuotationDocumentUploadError(fieldName, error);
  }
};

const getUploadedFileUrlSafe = async (
  req: Request,
  fieldName: string,
  quotationId: string
): Promise<string | undefined> => {
  const files = (req as any).files;
  const fieldFiles = files?.[fieldName];
  if (!Array.isArray(fieldFiles) || fieldFiles.length === 0) {
    return undefined;
  }
  const file = fieldFiles[0] as Express.Multer.File;
  return uploadDocumentFieldFileSafe(file, fieldName, quotationId);
};

const extractS3KeyFromDocumentUrl = (value: string): string | null => {
  if (!value) return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/')) {
    return null;
  }

  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return trimmed.startsWith('quotation-documents/') ? trimmed : null;
  }

  const publicBase = process.env.AWS_S3_PUBLIC_URL?.replace(/\/$/, '');
  if (publicBase && trimmed.startsWith(publicBase)) {
    const raw = trimmed.slice(publicBase.length + 1).split('?')[0];
    return decodeS3UrlPathToKey(raw) || raw || null;
  }

  try {
    const parsed = new URL(trimmed);
    const isS3Host = parsed.hostname.includes('amazonaws.com') || parsed.hostname.startsWith('s3.');
    if (!isS3Host) {
      return null;
    }
    return decodeS3UrlPathToKey(parsed.pathname) || null;
  } catch {
    return null;
  }
};

const normalizeStoredDocumentReference = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return null;
  }
  const possibleKey = extractS3KeyFromDocumentUrl(trimmed);
  if (possibleKey) {
    return possibleKey;
  }
  return trimmed.length <= 255 ? trimmed : null;
};

const resolveDocumentImageUrl = async (value: string | null | undefined): Promise<string | null> => {
  if (!value) return null;

  const key = extractS3KeyFromDocumentUrl(value);
  if (!key) {
    return value;
  }

  try {
    return await generatePublicUrl(key, 7 * 24 * 60 * 60);
  } catch (error) {
    logError('Failed to generate signed URL for quotation document', error, { key });
    return value;
  }
};

const QUOTATION_DOCUMENT_MEDIA_FIELDS = [
  'aadharFront',
  'aadharBack',
  'panImage',
  'electricityBillImage',
  'bankPassbookImage',
  'geotagRoofPhoto',
  'customerWithHousePhoto',
  'propertyDocumentPdf',
  'compliantAadharFront',
  'compliantAadharBack',
  'compliantPanImage',
  'compliantBankPassbookImage',
  'customerFinalBillFile',
  'panelWarrantyFile',
  'inverterWarrantyFile',
  'workCompletionWarrantyFile'
] as const;

const buildEmptyResolvedQuotationDocuments = () => {
  const empty: Record<string, string | null> = {};
  for (const field of QUOTATION_DOCUMENT_MEDIA_FIELDS) {
    empty[field] = null;
  }
  return empty;
};

const QUOTATION_DOCUMENT_IMAGE_ONLY_FIELDS = new Set([
  'aadharFront',
  'aadharBack',
  'panImage',
  'bankPassbookImage',
  'geotagRoofPhoto',
  'customerWithHousePhoto',
  'compliantAadharFront',
  'compliantAadharBack',
  'compliantPanImage',
  'compliantBankPassbookImage'
]);

const QUOTATION_DOCUMENT_IMAGE_OR_PDF_FIELDS = new Set([
  'customerFinalBillFile',
  'panelWarrantyFile',
  'inverterWarrantyFile',
  'workCompletionWarrantyFile'
]);

const QUOTATION_DOCUMENT_PDF_ONLY_FIELDS = new Set(['propertyDocumentPdf', 'electricityBillImage']);

/**
 * §18 Document Submission — optional media (Jul 2026).
 * Never 400 solely because these are omitted or still null after save.
 * Keep allowlisted so uploads are accepted when present.
 */
export const OPTIONAL_QUOTATION_DOCUMENT_MEDIA_FIELDS = new Set([
  'propertyDocumentPdf',
  'geotagRoofPhoto',
  'customerWithHousePhoto'
]);

const ensureQuotationDocumentUploadFieldIsValid = (
  fieldName: string,
  file: Express.Multer.File
): { valid: true } | { valid: false; message: string } => {
  if (fieldName === 'expenseProof') {
    return isAllowedStandardImageOrPdfUpload(file)
      ? { valid: true }
      : { valid: false, message: standardImageOrPdfValidationMessage(fieldName) };
  }
  if (!(QUOTATION_DOCUMENT_MEDIA_FIELDS as readonly string[]).includes(fieldName)) {
    return { valid: false, message: 'Invalid document field' };
  }

  if (QUOTATION_DOCUMENT_IMAGE_ONLY_FIELDS.has(fieldName)) {
    return isAllowedStandardImageUpload(file)
      ? { valid: true }
      : { valid: false, message: standardImageValidationMessage(fieldName) };
  }
  if (QUOTATION_DOCUMENT_IMAGE_OR_PDF_FIELDS.has(fieldName)) {
    return isAllowedStandardImageOrPdfUpload(file)
      ? { valid: true }
      : { valid: false, message: standardImageOrPdfValidationMessage(fieldName) };
  }
  if (QUOTATION_DOCUMENT_PDF_ONLY_FIELDS.has(fieldName)) {
    return isAllowedPdfUpload(file)
      ? { valid: true }
      : { valid: false, message: pdfOnlyValidationMessage(fieldName) };
  }
  return file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf'
    ? { valid: true }
    : { valid: false, message: 'Only image or PDF uploads are allowed' };
};

const prefetchQuotationDocumentSignedUrls = async (
  documentsList: unknown[]
): Promise<Map<string, string | null>> => {
  const values: string[] = [];
  for (const documents of documentsList) {
    if (!documents || typeof documents !== 'object') continue;
    const json =
      typeof (documents as { toJSON?: () => Record<string, unknown> }).toJSON === 'function'
        ? (documents as { toJSON: () => Record<string, unknown> }).toJSON()
        : (documents as Record<string, unknown>);
    for (const field of QUOTATION_DOCUMENT_MEDIA_FIELDS) {
      const value = json[field];
      if (typeof value === 'string' && value.trim()) values.push(value.trim());
    }
  }
  const unique = [...new Set(values)];
  const map = new Map<string, string | null>();
  await Promise.all(
    unique.map(async (value) => {
      map.set(value, await resolveDocumentImageUrl(value));
    })
  );
  return map;
};

export const resolveQuotationDocumentUrls = async (
  documents: any,
  options?: { sign?: boolean; urlByValue?: Map<string, string | null> }
) => {
  const json = documents
    ? (typeof documents.toJSON === 'function' ? documents.toJSON() : { ...documents })
    : buildEmptyResolvedQuotationDocuments();
  const mediaFields = QUOTATION_DOCUMENT_MEDIA_FIELDS;

  if (options?.sign !== false) {
    const urlByValue = options?.urlByValue;
    await Promise.all(
      mediaFields.map(async (field) => {
        const raw = json[field];
        const trimmed = typeof raw === 'string' ? raw.trim() : '';
        if (urlByValue && trimmed && urlByValue.has(trimmed)) {
          json[field] = urlByValue.get(trimmed) ?? raw;
          return;
        }
        json[field] = await resolveDocumentImageUrl(json[field]);
      })
    );
  }

  // Keep signed GET URLs (or stored keys) for View. Do not replace with unsigned
  // bucket URLs — private buckets return AccessDenied without X-Amz-* params.
  for (const field of mediaFields) {
    const value = json[field] ?? null;
    const urlKey = `${field}Url`;
    const publicUrlKey = `${field}PublicUrl`;
    const nameKey = `${field}Name`;
    const snakeField = field.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
    const snakeUrlKey = `${snakeField}_url`;
    const snakePublicUrlKey = `${snakeField}_public_url`;
    const snakeNameKey = `${snakeField}_name`;
    const resolvedName =
      typeof value === 'string' && value.trim()
        ? (() => {
            const clean = value.split('?')[0];
            const base = clean.split('/').pop() || null;
            return base || null;
          })()
        : null;
    json[urlKey] = value;
    json[publicUrlKey] = value;
    json[snakeUrlKey] = value;
    json[snakePublicUrlKey] = value;
    json[nameKey] = resolvedName;
    json[snakeNameKey] = resolvedName;
  }

  return json;
};

const isOperationalDocumentsEditorRole = (role: string | undefined): boolean =>
  role === 'baldev' ||
  role === 'confirmation' ||
  role === 'admin' ||
  role === 'super-admin' ||
  role === 'super-admin-manager';

const requestHasUploadedFinalConfirmationFiles = (req: Request): boolean => {
  const files = (req as any).files;
  if (!files || typeof files !== 'object') return false;
  return FINAL_CONFIRMATION_DOCUMENT_FIELDS.some((field) => {
    const part = files[field];
    return Array.isArray(part) && part.length > 0;
  });
};

/** PATCH KYC route used with only final-confirmation file parts — skip phone/email/kno checks (§M). */
const requestIsFinalConfirmationOnlyUpload = (req: Request): boolean => {
  if (!requestHasUploadedFinalConfirmationFiles(req)) return false;
  const files = (req as any).files || {};
  const uploadedKeys = Object.keys(files).filter(
    (key) => Array.isArray(files[key]) && (files[key] as unknown[]).length > 0
  );
  if (!uploadedKeys.every((key) => isFinalConfirmationDocumentField(key))) return false;

  const body: Record<string, unknown> = req.body || {};
  const kycTextFields = [
    'phoneNumber',
    'emailId',
    'electricityKno',
    'aadharNumber',
    'panNumber',
    'bankAccountNumber',
    'bankIfsc',
    'compliantContactPhone'
  ];
  const hasKycText = kycTextFields.some((field) => {
    const value = body[field];
    return value !== undefined && value !== null && String(value).trim() !== '';
  });
  return !hasKycText;
};

const buildFinalConfirmationResponseExtras = async (
  resolved: Record<string, unknown>
): Promise<Record<string, string | null>> => buildFinalConfirmationApiFields(resolved);

const upsertFinalConfirmationDocumentFields = async (
  quotationId: string,
  fieldUpdates: Partial<Record<(typeof FINAL_CONFIRMATION_DOCUMENT_FIELDS)[number], string | null>>,
  existing: QuotationDocument | null
): Promise<QuotationDocument> => {
  if (existing) {
    for (const [field, newValue] of Object.entries(fieldUpdates)) {
      const oldValue = (existing as any)[field];
      if (newValue && oldValue && newValue !== oldValue) {
        await deleteFileFromS3IfExists(oldValue);
      }
    }
    return existing.update(fieldUpdates);
  }

  return QuotationDocument.create({
    id: uuidv4(),
    quotationId,
    isCompliantSenior: false,
    ...fieldUpdates
  });
};

/** POST …/final-confirmation-documents — admin / baldev partial uploads (§M). */
export const saveFinalConfirmationDocuments = async (req: Request, res: Response): Promise<void> => {
  try {
    const role = req.user?.role || req.dealer?.role;
    if (!isOperationalDocumentsEditorRole(role)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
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

    if (!(await enforceWorkflowFieldWriteOrRespond(req, res, 'final_confirmation', quotation))) {
      return;
    }

    const body: Record<string, unknown> = req.body || {};
    const existing = await QuotationDocument.findOne({ where: { quotationId: quotation.id } });
    const fieldUpdates: Partial<
      Record<(typeof FINAL_CONFIRMATION_DOCUMENT_FIELDS)[number], string | null>
    > = {};
    let anyInput = false;

    for (const field of FINAL_CONFIRMATION_DOCUMENT_FIELDS) {
      const uploadedUrl = await getUploadedFileUrlSafe(req, field, quotation.id);
      if (uploadedUrl !== undefined) {
        const files = (req as any).files?.[field];
        const file = Array.isArray(files) ? (files[0] as Express.Multer.File) : undefined;
        if (file) {
          const fieldValidation = ensureQuotationDocumentUploadFieldIsValid(field, file);
          if (!fieldValidation.valid) {
            res.status(400).json({
              success: false,
              error: {
                code: 'VALIDATION_ERROR',
                message: fieldValidation.message,
                details: [{ field, message: fieldValidation.message }]
              }
            });
            return;
          }
        }
        anyInput = true;
        fieldUpdates[field] = normalizeStoredDocumentReference(uploadedUrl) || uploadedUrl;
        continue;
      }

      const snakeField = field.replace(/[A-Z]/g, (match) => `_${match.toLowerCase()}`);
      const bodyValue = body[field] ?? body[`${field}Url`] ?? body[snakeField] ?? body[`${snakeField}_url`];
      if (bodyValue !== undefined) {
        anyInput = true;
        if (bodyValue === '' || bodyValue === null) {
          fieldUpdates[field] = null;
        } else {
          fieldUpdates[field] =
            normalizeStoredDocumentReference(String(bodyValue)) || ((existing as any)?.[field] ?? null);
        }
      }
    }

    if (!anyInput) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'At least one final confirmation document is required',
          details: [{
            field: 'files',
            message:
              'Upload one or more of: customerFinalBillFile, panelWarrantyFile, inverterWarrantyFile, workCompletionWarrantyFile'
          }]
        }
      });
      return;
    }

    const documents = await upsertFinalConfirmationDocumentFields(quotation.id, fieldUpdates, existing);
    const resolvedSavedDocuments = await resolveQuotationDocumentUrls(documents);
    const finalConfirmationFields = await buildFinalConfirmationResponseExtras(resolvedSavedDocuments);

    res.json({
      success: true,
      data: {
        quotationId: quotation.id,
        documents: {
          ...resolvedSavedDocuments,
          ...finalConfirmationFields
        },
        ...finalConfirmationFields
      }
    });
  } catch (error: any) {
    logError('Save final confirmation documents error', error, { quotationId: req.params.quotationId });
    if (error?.errorPayload) {
      res.status(error.statusCode || 500).json(error.errorPayload);
      return;
    }
    const message = error instanceof Error ? error.message : String(error || '');
    if (message.includes('value too long for type character varying')) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Document reference is too long to store',
          details: [{ field: 'documents', message: 'Use S3 keys or short stored references' }]
        }
      });
      return;
    }
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const uploadQuotationDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const role = req.user?.role;
    const fieldName = typeof req.body?.field === 'string' ? req.body.field.trim() : '';
    const isAccountManager = role === 'account-management' || role === 'hr';
    const isOperationalDocumentsEditor =
      role === 'baldev' ||
      role === 'confirmation' ||
      role === 'admin' ||
      role === 'super-admin' ||
      role === 'super-admin-manager';
    const isExpenseProofUploader =
      fieldName === 'expenseProof' &&
      Boolean(
        req.visitor ||
          role === 'visitor' ||
          role === 'installer' ||
          role === 'installation-team' ||
          role === 'metering' ||
          req.user
      );

    if (!req.dealer && !isAccountManager && !isOperationalDocumentsEditor && !isExpenseProofUploader) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    const where: any = { id: quotationId };
    if (isAccountManager && fieldName !== 'expenseProof') {
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    }

    const quotation = await Quotation.findOne({ where });
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    const file = req.file as Express.Multer.File | undefined;

    if (!fieldName) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'field is required',
          details: [{ field: 'field', message: 'field is required' }]
        }
      });
      return;
    }

    if (!file) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'file is required',
          details: [{ field: 'file', message: 'file is required' }]
        }
      });
      return;
    }

    const fieldValidation = ensureQuotationDocumentUploadFieldIsValid(fieldName, file);
    if (!fieldValidation.valid) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: fieldValidation.message,
          details: [{ field: fieldName, message: fieldValidation.message }]
        }
      });
      return;
    }

    const uploadedReference = await uploadDocumentFieldFileSafe(file, fieldName, quotation.id);
    const storedValue = normalizeStoredDocumentReference(uploadedReference) || uploadedReference;
    const usableUrl = (await resolveDocumentImageUrl(storedValue)) || uploadedReference;
    const urlKey = `${fieldName}Url`;
    const publicUrlKey = `${fieldName}PublicUrl`;

    let persistedDocuments: Record<string, unknown> | null = null;
    if (isFinalConfirmationDocumentField(fieldName) && isOperationalDocumentsEditorRole(role)) {
      const existing = await QuotationDocument.findOne({ where: { quotationId: quotation.id } });
      const documents = await upsertFinalConfirmationDocumentFields(
        quotation.id,
        { [fieldName]: storedValue },
        existing
      );
      persistedDocuments = await resolveQuotationDocumentUrls(documents);
    }

    res.status(200).json({
      success: true,
      data: {
        field: fieldName,
        url: usableUrl,
        publicUrl: usableUrl,
        public_url: usableUrl,
        fileUrl: usableUrl,
        location: usableUrl,
        storedValue,
        [urlKey]: usableUrl,
        [publicUrlKey]: usableUrl,
        [fieldName]: usableUrl,
        documents: persistedDocuments ?? {
          [fieldName]: usableUrl,
          [urlKey]: usableUrl,
          [publicUrlKey]: usableUrl
        },
        ...(persistedDocuments
          ? await buildFinalConfirmationResponseExtras(persistedDocuments)
          : {})
      }
    });
  } catch (error: any) {
    logError('Upload quotation document error', error, {
      quotationId: req.params.quotationId,
      field: req.body?.field
    });
    if (error?.errorPayload) {
      res.status(error.statusCode || 500).json(error.errorPayload);
      return;
    }
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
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
    if (!Array.isArray(parsed)) return { values: [], error: 'existingPiUploadUrlsJson must be a JSON array' };
    return { values: parsed.map((v) => String(v).trim()).filter(Boolean) };
  } catch {
    return { values: [], error: 'existingPiUploadUrlsJson is not valid JSON' };
  }
};

const parseBooleanFromBody = (raw: unknown, defaultValue = false): boolean => {
  if (raw === undefined) return defaultValue;
  if (raw === null) return defaultValue;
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
    const key = String(v);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
};

/** `[a-z0-9._-]` stem, max 80 chars (extension kept separately, lowercased). */
const sanitizePiFileStem = (originalName: string): string => {
  const base = path.basename(String(originalName || '').trim() || 'pi');
  const ext = path.extname(base);
  const stem = (ext ? base.slice(0, -ext.length) : base)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 80)
    .replace(/[-._]+$/g, '');
  return stem || 'pi';
};

/** quotations/{quotationId}/pi/{timestamp}-{uuid8}-{sanitizedName}.{ext} */
export const buildQuotationPiS3Key = (quotationId: string, originalName: string): string => {
  const ext = path.extname(String(originalName || '')).toLowerCase().replace(/[^a-z0-9.]/g, '');
  return `quotations/${quotationId}/pi/${Date.now()}-${uuidv4().slice(0, 8)}-${sanitizePiFileStem(originalName)}${ext}`;
};

/**
 * Account Management PI upload — multiple PDFs/images per quotation.
 * Persists into `quotation_installation_docs` with `docType='installer_pi'`,
 * so GET /quotations?status=approved echoes `piUploadUrls` via installationDocumentsApi.
 */
export const uploadAccountPiDocuments = async (req: Request, res: Response): Promise<void> => {
  try {
    const role = req.user?.role;
    // Anyone with Account Management write access: role account-management / hr, or the
    // Accounts access checkbox on a multi-access login; plus admins.
    const accessLike = {
      role: req.user?.role ?? req.dealer?.role,
      access: (req.user as any)?.access ?? (req.dealer as any)?.access,
      permissions: (req.user as any)?.permissions,
      username: req.user?.username ?? req.dealer?.username
    };
    const hasAccountsGrant = canAccessSection(accessLike, 'accounts');
    // §DN — PI Upload checkbox opens this route without full Accounts.
    const hasPiUploadGrant = canAccessSection(accessLike, 'pi_upload');
    const isAccountManager = role === 'account-management' || role === 'hr' || hasAccountsGrant;
    const isInventoryAdmin =
      role === 'super-admin' || role === 'super-admin-manager' || role === 'admin' || hasAdminPanelAccess(req);
    const isQuotationAdmin = req.dealer?.role === 'admin';
    if (!isAccountManager && !isInventoryAdmin && !isQuotationAdmin && !hasPiUploadGrant) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    const quotationId = String(req.params.id || req.params.quotationId || '').trim();
    if (!quotationId) {
      res.status(400).json({
        success: false,
        error: { code: 'RES_001', message: 'quotationId is required' }
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const replacePiUploads = parseBooleanFromBody(body.replacePiUploads ?? body.replace_pi_uploads, false);

    const { values: existingPiUploadUrlsJsonRaw, error: jsonParseError } = parseJsonStringArray(
      body.existingPiUploadUrlsJson ?? body.existing_pi_upload_urls_json
    );
    if (jsonParseError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_002',
          message: 'existingPiUploadUrlsJson must be a JSON array of URL/keys',
          details: [{ field: 'existingPiUploadUrlsJson', message: jsonParseError }]
        }
      });
      return;
    }

    // Never persist browser-only previews (blob:/data:) as if they were storage keys.
    const jsonPiKeys = uniquePreserveOrder(
      existingPiUploadUrlsJsonRaw
        .filter((v) => !/^\s*(blob|data|file):/i.test(String(v)))
        .map((v) => persistableMediaReference(v))
        .filter((k): k is string => !!k)
    );

    const uploadedFiles = Array.isArray((req as any).files)
      ? (((req as any).files as Express.Multer.File[]).filter((f) => !!f?.buffer && f.buffer.length > 0))
      : [];

    // Access-controlled quotation rows:
    // - account-management writes only for approved quotations
    // - admin/superadmin can write regardless
    const where: any = { id: quotationId };
    if (isAccountManager && !isInventoryAdmin && !isQuotationAdmin) where.status = 'approved';

    const quotation = await Quotation.findOne({ where });
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_001', message: 'Quotation not found' }
      });
      return;
    }

    // §CX (2) — one S3 folder per quotation, PI in its own sub-folder:
    //   quotations/{QT-id}/pi/{timestamp}-{uuid8}-{sanitized-name}.{ext}
    // Looked up first so a 404 never leaves orphan objects behind.
    const newUploadedKeys: string[] = [];
    const originalNameByKey = new Map<string, string>();
    const newFiles = uploadedFiles.slice(0, 50);
    for (const file of newFiles) {
      const key = buildQuotationPiS3Key(String(quotation.id), String(file.originalname || ''));
      const storedKey = await uploadBufferToS3Key(file.buffer, key, String(file.originalname || ''));
      newUploadedKeys.push(storedKey);
      originalNameByKey.set(storedKey, String(file.originalname || ''));
    }

    const existingDocs = await QuotationInstallationDoc.findAll({
      where: { quotationId, docType: 'installer_pi' },
      order: [['uploadedAt', 'ASC'], ['createdAt', 'ASC']]
    });
    const existingKeys = existingDocs.map((d) => String(d.fileUrl));

    // What the next stored list should be (ordered, unique).
    let nextKeysOrdered: string[];
    if (replacePiUploads) {
      nextKeysOrdered = jsonPiKeys;
    } else {
      nextKeysOrdered = uniquePreserveOrder([
        ...existingKeys,
        ...jsonPiKeys,
        ...newUploadedKeys
      ]);
    }

    if (!nextKeysOrdered.length && !replacePiUploads) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_002',
          message: 'piUpload files are required (or send replacePiUploads=true with existingPiUploadUrlsJson)'
        }
      });
      return;
    }

    const nextKeysSet = new Set(nextKeysOrdered);
    const keysToDelete = existingKeys.filter((k) => !nextKeysSet.has(k));
    const keysToAdd = nextKeysOrdered.filter((k) => !existingKeys.includes(k));

    const sequelizeInstance = QuotationInstallationDoc.sequelize;
    if (!sequelizeInstance) {
      res.status(500).json({ success: false, error: { code: 'SYS_001', message: 'Sequelize unavailable' } });
      return;
    }

    await sequelizeInstance.transaction(async (transaction) => {
      if (keysToDelete.length) {
        // Remove DB rows first, then best-effort delete S3 objects.
        await QuotationInstallationDoc.destroy(
          { where: { quotationId, docType: 'installer_pi', fileUrl: { [Op.in]: keysToDelete } }, transaction }
        );
      }

      if (keysToAdd.length) {
        const uploaderId = String(req.user?.id ?? req.dealer?.id ?? '');
        const uploaderRole = String(req.user?.role ?? req.dealer?.role ?? 'account-management');
        await Promise.all(
          keysToAdd.map((fileUrl) =>
            QuotationInstallationDoc.create(
              {
                id: uuidv4(),
                quotationId,
                docType: 'installer_pi',
                fileUrl,
                uploadedByUserId: uploaderId || quotation.dealerId || 'unknown',
                uploadedByRole: uploaderRole || 'account-management',
                remarks: null,
                // Keep the real file name for display; the S3 name is sanitized.
                metadata: originalNameByKey.has(fileUrl)
                  ? { originalName: originalNameByKey.get(fileUrl) }
                  : null
              },
              { transaction }
            )
          )
        );
      }
    });

    // Removed files: delete the S3 objects only after the DB rows are gone (never re-listed).
    if (keysToDelete.length) {
      await Promise.all(keysToDelete.map((k) => deleteFileFromS3IfExists(k).catch(() => undefined)));
    }

    const piUploadUrls = await resolveBrowsableMediaUrls(nextKeysOrdered);
    const piUploadUrl = piUploadUrls[0] ?? null;
    const markedFields = piMarkedUploadedApiFields(
      (quotation as any).get
        ? ((quotation as any).get({ plain: true }) as Record<string, unknown>)
        : ((quotation as unknown) as Record<string, unknown>)
    );

    const responsePayload = {
      quotationId,
      piUploadUrl,
      piUploadUrls,
      pi_upload_url: piUploadUrl,
      pi_upload_urls: piUploadUrls,
      ...markedFields
    };

    res.json({
      success: true,
      ...responsePayload,
      data: {
        ...responsePayload,
        documents: {
          piUploadUrl,
          piUploadUrls,
          pi_upload_url: piUploadUrl,
          pi_upload_urls: piUploadUrls
        }
      }
    });
  } catch (error) {
    logError('Account PI upload error', error, { quotationId: req.params.quotationId || req.params.id });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Save quotation documents (upsert)
export const saveQuotationDocuments = async (req: Request, res: Response): Promise<void> => {
  try {
    const role = req.user?.role;
    const isAccountManager = role === 'account-management' || role === 'hr';
    const isOperationalDocumentsEditor =
      role === 'baldev' ||
      role === 'confirmation' ||
      role === 'admin' ||
      role === 'super-admin' ||
      role === 'super-admin-manager';
    if (!req.dealer && !isAccountManager && !isOperationalDocumentsEditor) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    const where: any = { id: quotationId };
    if (isAccountManager) {
      where.status = 'approved';
    } else if (req.dealer && req.dealer.role !== 'admin') {
      where.dealerId = req.dealer.id;
    }

    const quotation = await Quotation.findOne({ where });
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    const body: any = req.body || {};
    const existing = await QuotationDocument.findOne({ where: { quotationId: quotation.id } });
    const hasIsCompliantSenior = body.isCompliantSenior !== undefined && body.isCompliantSenior !== null;
    const isCompliantSenior = hasIsCompliantSenior
      ? body.isCompliantSenior === true ||
        body.isCompliantSenior === 'true' ||
        body.isCompliantSenior === 1 ||
        body.isCompliantSenior === '1'
      : !!existing?.isCompliantSenior;

    const aadharFrontUrl = await getUploadedFileUrlSafe(req, 'aadharFront', quotation.id);
    const aadharBackUrl = await getUploadedFileUrlSafe(req, 'aadharBack', quotation.id);
    const panImageUrl = await getUploadedFileUrlSafe(req, 'panImage', quotation.id);
    const electricityBillImageUrl = await getUploadedFileUrlSafe(req, 'electricityBillImage', quotation.id);
    const bankPassbookImageUrl = await getUploadedFileUrlSafe(req, 'bankPassbookImage', quotation.id);
    const geotagRoofPhotoUrl = await getUploadedFileUrlSafe(req, 'geotagRoofPhoto', quotation.id);
    const customerWithHousePhotoUrl = await getUploadedFileUrlSafe(req, 'customerWithHousePhoto', quotation.id);
    const propertyDocumentPdfUrl = await getUploadedFileUrlSafe(req, 'propertyDocumentPdf', quotation.id);
    const compliantAadharFrontUrl = await getUploadedFileUrlSafe(req, 'compliantAadharFront', quotation.id);
    const compliantAadharBackUrl = await getUploadedFileUrlSafe(req, 'compliantAadharBack', quotation.id);
    const compliantPanImageUrl = await getUploadedFileUrlSafe(req, 'compliantPanImage', quotation.id);
    const compliantBankPassbookImageUrl = await getUploadedFileUrlSafe(req, 'compliantBankPassbookImage', quotation.id);
    const customerFinalBillFileUrl = await getUploadedFileUrlSafe(req, 'customerFinalBillFile', quotation.id);
    const panelWarrantyFileUrl = await getUploadedFileUrlSafe(req, 'panelWarrantyFile', quotation.id);
    const inverterWarrantyFileUrl = await getUploadedFileUrlSafe(req, 'inverterWarrantyFile', quotation.id);
    const workCompletionWarrantyFileUrl = await getUploadedFileUrlSafe(req, 'workCompletionWarrantyFile', quotation.id);

    logInfo('Quotation document uploads processed', {
      quotationId: quotation.id,
      aadharFrontUrl,
      aadharBackUrl,
      panImageUrl,
      electricityBillImageUrl,
      bankPassbookImageUrl,
      geotagRoofPhotoUrl,
      customerWithHousePhotoUrl,
      propertyDocumentPdfUrl,
      compliantAadharFrontUrl,
      compliantAadharBackUrl,
      compliantPanImageUrl,
      compliantBankPassbookImageUrl,
      customerFinalBillFileUrl,
      panelWarrantyFileUrl,
      inverterWarrantyFileUrl,
      workCompletionWarrantyFileUrl
    });

    if (existing) {
      const replacements = [
        { newUrl: aadharFrontUrl, oldUrl: existing.aadharFront },
        { newUrl: aadharBackUrl, oldUrl: existing.aadharBack },
        { newUrl: panImageUrl, oldUrl: existing.panImage },
        { newUrl: electricityBillImageUrl, oldUrl: existing.electricityBillImage },
        { newUrl: bankPassbookImageUrl, oldUrl: existing.bankPassbookImage },
        { newUrl: geotagRoofPhotoUrl, oldUrl: existing.geotagRoofPhoto },
        { newUrl: customerWithHousePhotoUrl, oldUrl: existing.customerWithHousePhoto },
        { newUrl: propertyDocumentPdfUrl, oldUrl: existing.propertyDocumentPdf },
        { newUrl: compliantAadharFrontUrl, oldUrl: existing.compliantAadharFront },
        { newUrl: compliantAadharBackUrl, oldUrl: existing.compliantAadharBack },
        { newUrl: compliantPanImageUrl, oldUrl: existing.compliantPanImage },
        { newUrl: compliantBankPassbookImageUrl, oldUrl: existing.compliantBankPassbookImage },
        { newUrl: customerFinalBillFileUrl, oldUrl: (existing as any).customerFinalBillFile },
        { newUrl: panelWarrantyFileUrl, oldUrl: (existing as any).panelWarrantyFile },
        { newUrl: inverterWarrantyFileUrl, oldUrl: (existing as any).inverterWarrantyFile },
        { newUrl: workCompletionWarrantyFileUrl, oldUrl: (existing as any).workCompletionWarrantyFile }
      ];

      for (const { newUrl, oldUrl } of replacements) {
        if (newUrl && oldUrl && newUrl !== oldUrl) {
          await deleteFileFromS3IfExists(oldUrl);
        }
      }
    }

    const resolveValue = (
      uploadedUrl: string | undefined,
      bodyValue: any,
      existingValue: any
    ): any => {
      if (uploadedUrl !== undefined) return uploadedUrl;
      if (bodyValue !== undefined) return bodyValue === '' ? null : bodyValue;
      return existingValue ?? null;
    };

    const resolveMediaValue = (
      uploadedUrl: string | undefined,
      bodyValue: any,
      existingValue: any
    ): string | null => {
      if (uploadedUrl !== undefined) {
        return normalizeStoredDocumentReference(uploadedUrl) || (existingValue ?? null);
      }
      if (bodyValue === undefined) return existingValue ?? null;
      if (bodyValue === '' || bodyValue === null) return null;
      return normalizeStoredDocumentReference(bodyValue) || (existingValue ?? null);
    };

    const payload = {
      quotationId: quotation.id,
      aadharNumber: resolveValue(undefined, body.aadharNumber, existing?.aadharNumber),
      aadharFront: resolveMediaValue(aadharFrontUrl, body.aadharFront, existing?.aadharFront),
      aadharBack: resolveMediaValue(aadharBackUrl, body.aadharBack, existing?.aadharBack),
      phoneNumber: resolveValue(undefined, body.phoneNumber, existing?.phoneNumber),
      emailId: resolveValue(undefined, body.emailId, existing?.emailId),
      panNumber: resolveValue(
        undefined,
        body.panNumber ? String(body.panNumber).toUpperCase() : body.panNumber,
        existing?.panNumber
      ),
      panImage: resolveMediaValue(panImageUrl, body.panImage, existing?.panImage),
      electricityKno: resolveValue(undefined, body.electricityKno, existing?.electricityKno),
      electricityBillImage: resolveMediaValue(
        electricityBillImageUrl,
        body.electricityBillImage,
        existing?.electricityBillImage
      ),
      bankAccountNumber: resolveValue(undefined, body.bankAccountNumber, existing?.bankAccountNumber),
      bankIfsc: resolveValue(undefined, body.bankIfsc, existing?.bankIfsc),
      bankName: resolveValue(undefined, body.bankName, existing?.bankName),
      bankBranch: resolveValue(undefined, body.bankBranch, existing?.bankBranch),
      bankPassbookImage: resolveMediaValue(
        bankPassbookImageUrl,
        body.bankPassbookImage,
        existing?.bankPassbookImage
      ),
      geotagRoofPhoto: resolveMediaValue(
        geotagRoofPhotoUrl,
        body.geotagRoofPhoto,
        existing?.geotagRoofPhoto
      ),
      customerWithHousePhoto: resolveMediaValue(
        customerWithHousePhotoUrl,
        body.customerWithHousePhoto,
        existing?.customerWithHousePhoto
      ),
      propertyDocumentPdf: resolveMediaValue(
        propertyDocumentPdfUrl,
        body.propertyDocumentPdf,
        existing?.propertyDocumentPdf
      ),
      isCompliantSenior: isCompliantSenior ? true : false,
      compliantAadharNumber: resolveValue(
        undefined,
        body.compliantAadharNumber,
        existing?.compliantAadharNumber
      ),
      compliantAadharFront: resolveMediaValue(
        compliantAadharFrontUrl,
        body.compliantAadharFront,
        existing?.compliantAadharFront
      ),
      compliantAadharBack: resolveMediaValue(
        compliantAadharBackUrl,
        body.compliantAadharBack,
        existing?.compliantAadharBack
      ),
      compliantContactPhone: resolveValue(
        undefined,
        body.compliantContactPhone,
        existing?.compliantContactPhone
      ),
      compliantPanNumber: resolveValue(
        undefined,
        body.compliantPanNumber ? String(body.compliantPanNumber).toUpperCase() : body.compliantPanNumber,
        existing?.compliantPanNumber
      ),
      compliantPanImage: resolveMediaValue(
        compliantPanImageUrl,
        body.compliantPanImage,
        existing?.compliantPanImage
      ),
      compliantBankAccountNumber: resolveValue(
        undefined,
        body.compliantBankAccountNumber,
        existing?.compliantBankAccountNumber
      ),
      compliantBankIfsc: resolveValue(
        undefined,
        body.compliantBankIfsc,
        existing?.compliantBankIfsc
      ),
      compliantBankName: resolveValue(
        undefined,
        body.compliantBankName,
        existing?.compliantBankName
      ),
      compliantBankBranch: resolveValue(
        undefined,
        body.compliantBankBranch,
        existing?.compliantBankBranch
      ),
      compliantBankPassbookImage: resolveMediaValue(
        compliantBankPassbookImageUrl,
        body.compliantBankPassbookImage,
        existing?.compliantBankPassbookImage
      ),
      customerFinalBillFile: resolveMediaValue(
        customerFinalBillFileUrl,
        body.customerFinalBillFile,
        (existing as any)?.customerFinalBillFile
      ),
      panelWarrantyFile: resolveMediaValue(
        panelWarrantyFileUrl,
        body.panelWarrantyFile,
        (existing as any)?.panelWarrantyFile
      ),
      inverterWarrantyFile: resolveMediaValue(
        inverterWarrantyFileUrl,
        body.inverterWarrantyFile,
        (existing as any)?.inverterWarrantyFile
      ),
      workCompletionWarrantyFile: resolveMediaValue(
        workCompletionWarrantyFileUrl,
        body.workCompletionWarrantyFile,
        (existing as any)?.workCompletionWarrantyFile
      )
    };

    // KYC form validation (dealer/account-management upload flow). Final-confirmation-only uploads
    // should remain partial and not require base KYC fields (use POST …/final-confirmation-documents).
    // §18: propertyDocumentPdf / geotagRoofPhoto / customerWithHousePhoto are optional — do not
    // require them here (null when never uploaded is valid). See OPTIONAL_QUOTATION_DOCUMENT_MEDIA_FIELDS.
    const isKycEditor = Boolean(req.dealer) || isAccountManager;
    if (isKycEditor && !requestIsFinalConfirmationOnlyUpload(req)) {
      const details: Array<{ field: string; message: string }> = [];
      if (!payload.phoneNumber || !String(payload.phoneNumber).trim()) {
        details.push({ field: 'phoneNumber', message: 'phoneNumber is required' });
      }
      if (!payload.electricityKno || !String(payload.electricityKno).trim()) {
        details.push({ field: 'electricityKno', message: 'electricityKno is required' });
      }
      if (!payload.emailId || !String(payload.emailId).trim()) {
        details.push({ field: 'emailId', message: 'emailId is required' });
      } else {
        const email = String(payload.emailId).trim();
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
          details.push({ field: 'emailId', message: 'Invalid email format' });
        }
      }
      if (details.length > 0) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid quotation document payload',
            details
          }
        });
        return;
      }
    }

    if (payload.isCompliantSenior) {
      const compliantRequiredMissing =
        !payload.compliantContactPhone ||
        !payload.compliantAadharFront ||
        !payload.compliantAadharBack ||
        !payload.compliantPanImage ||
        !payload.compliantBankPassbookImage;
      if (compliantRequiredMissing) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Compliant documents are required when isCompliantSenior is true',
            details: [
              {
                field: 'isCompliantSenior',
                message:
                  'Set to true requires compliantContactPhone, compliantAadharFront, compliantAadharBack, compliantPanImage, and compliantBankPassbookImage'
              }
            ]
          }
        });
        return;
      }

      const compliantDetails: Array<{ field: string; message: string }> = [];
      const phoneRegex = /^\d{10}$/;
      const aadharRegex = /^\d{12}$/;
      const panRegex = /^[A-Z]{5}\d{4}[A-Z]$/;

      if (payload.compliantContactPhone && !phoneRegex.test(String(payload.compliantContactPhone).trim())) {
        compliantDetails.push({ field: 'compliantContactPhone', message: 'Compliant phone number must be 10 digits' });
      }
      if (payload.compliantAadharNumber && !aadharRegex.test(String(payload.compliantAadharNumber).trim())) {
        compliantDetails.push({ field: 'compliantAadharNumber', message: 'Compliant Aadhar number must be 12 digits' });
      }
      if (payload.compliantPanNumber && !panRegex.test(String(payload.compliantPanNumber).trim().toUpperCase())) {
        compliantDetails.push({ field: 'compliantPanNumber', message: 'PAN must be in format ABCDE1234F' });
      }
      if (compliantDetails.length > 0) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid compliant document payload',
            details: compliantDetails
          }
        });
        return;
      }
    }

    let documents;
    if (existing) {
      documents = await existing.update(payload);
    } else {
      documents = await QuotationDocument.create({
        id: uuidv4(),
        ...payload
      });
    }

    const resolvedSavedDocuments = await resolveQuotationDocumentUrls(documents);

    res.json({
      success: true,
      data: {
        quotationId: quotation.id,
        documents: resolvedSavedDocuments
      }
    });
  } catch (error) {
    logError('Save quotation documents error', error, { quotationId: req.params.quotationId });
    const statusCode = (error as any)?.statusCode;
    const errorPayload = (error as any)?.errorPayload;
    if (statusCode && errorPayload) {
      res.status(statusCode).json(errorPayload);
      return;
    }
    const message = error instanceof Error ? error.message : String(error || '');
    if (message.includes('value too long for type character varying')) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'One or more document values are too long to store',
          details: [
            {
              field: 'documents',
              message: 'Send persisted document URLs/keys only. Temporary signed URLs should not be stored.'
            }
          ]
        }
      });
      return;
    }
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

// Download quotation PDF (placeholder - implement PDF generation later)
// Download quotation PDF
export const downloadQuotationPDF = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.dealer && !req.visitor) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    
    // Check permissions (same logic as getQuotationById)
    let quotation;
    if (req.visitor) {
      // Visitors can only download PDFs for quotations from their assigned visits
      const visitorAssignments = await VisitAssignment.findAll({
        where: { visitorId: req.visitor.id },
        attributes: ['visitId']
      });
      const visitIds = visitorAssignments.map(a => a.visitId);
      if (visitIds.length > 0) {
        const visits = await Visit.findAll({
          where: { id: visitIds, quotationId },
          attributes: ['quotationId']
        });
        if (visits.length === 0) {
          res.status(403).json({
            success: false,
            error: { code: 'AUTH_004', message: 'Insufficient permissions' }
          });
          return;
        }
      } else {
        res.status(403).json({
          success: false,
          error: { code: 'AUTH_004', message: 'Insufficient permissions' }
        });
        return;
      }
      quotation = await Quotation.findOne({ 
        where: { id: quotationId }
      });
    } else if (req.dealer) {
      // Dealers can download their own quotations, admins can download all
      const where: any = { id: quotationId };
      if (req.dealer.role !== 'admin') {
        where.dealerId = req.dealer.id;
      }
      quotation = await Quotation.findOne({ 
        where
      });
    }

    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    // PDF generation feature - to be implemented
    res.status(501).json({
      success: false,
      error: { code: 'SYS_002', message: 'PDF generation not yet implemented' }
    });
  } catch (error) {
    logError('Download quotation PDF error', error, { quotationId: req.params.quotationId });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

const getFileExtFromDocumentValue = (value: string | null | undefined, fallback = '.bin'): string => {
  if (!value) return fallback;
  const clean = value.split('?')[0];
  const ext = path.extname(clean);
  return ext || fallback;
};

/** Ops and Quotations grants can open another dealer's files. A plain dealer stays on their own. */
const quotationDocumentViewerSeesAll = (req: Request): boolean => {
  if (hasAdminPanelAccess(req) || req.dealer?.role === 'admin') return true;
  const user = {
    role: req.user?.role ?? req.dealer?.role,
    access: (req.user as any)?.access ?? (req.dealer as any)?.access,
    username: req.user?.username ?? req.dealer?.username
  };
  return (
    canAccessSection(user, 'admin_quotations') ||
    canAccessSection(user, 'installation') ||
    canAccessSection(user, 'metering') ||
    canAccessSection(user, 'final_confirmation') ||
    canAccessSection(user, 'accounts') ||
    canAccessSection(user, 'banking') ||
    canAccessSection(user, 'pi_upload')
  );
};

const fetchS3ObjectBuffer = async (key: string): Promise<Buffer | null> => {
  const bucket = process.env.AWS_BUCKET_NAME;
  if (!bucket) return null;
  try {
    const result = await getS3Client().getObject({ Bucket: bucket, Key: key }).promise();
    if (!result.Body) return null;
    return Buffer.isBuffer(result.Body) ? result.Body : Buffer.from(result.Body as any);
  } catch (error) {
    logError('Failed to fetch S3 object for zip', error, { key });
    return null;
  }
};

const isQuotationScopedMediaRef = (urlOrKey: string, quotationId: string): boolean => {
  if (quotationIdFromInstallationMediaRef(urlOrKey, quotationId)) {
    return true;
  }
  const key = extractS3KeyOrStoredPath(urlOrKey);
  if (!key) return false;
  return (
    key.includes(`quotation-documents/${quotationId}/`) ||
    key.startsWith(`quotations/${quotationId}/documents/`)
  );
};

/** Presigned GET for private S3 installation/KYC media (§6.4.C.8). */
export const getQuotationDocumentViewUrl = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.dealer && !req.user && !req.visitor) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    let urlParam = String(req.query.url ?? req.query.fileUrl ?? req.query.file_url ?? '').trim();
    const fieldParam = String(req.query.field ?? req.query.fileField ?? '').trim();
    if (!urlParam && !fieldParam) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'url or field query parameter is required',
          details: [{ field: 'url', message: 'Provide url (encoded private S3 URL or object key) or field (aadharBack, …)' }]
        }
      });
      return;
    }

    if (isPresignedS3GetUrl(urlParam) && isQuotationScopedMediaRef(urlParam, quotationId)) {
      res.json({
        success: true,
        data: {
          publicUrl: urlParam,
          url: urlParam,
          public_url: urlParam
        }
      });
      return;
    }

    const where: Record<string, unknown> = { id: quotationId };
    if (req.dealer && req.dealer.role !== 'admin' && !quotationDocumentViewerSeesAll(req)) {
      where.dealerId = req.dealer.id;
    }
    if (req.user) {
      const isInventoryAdmin =
        req.user.role === 'admin' ||
        req.user.role === 'super-admin' ||
        req.user.role === 'super-admin-manager';
      const isInventoryAgent = req.user.role === 'agent' || req.user.role === 'account';
      if (!isInventoryAdmin && isInventoryAgent && !quotationDocumentViewerSeesAll(req)) {
        const mappedDealerId = await resolveDealerIdForInventoryUser(req.user.id, req.user.username);
        if (!mappedDealerId) {
          res.status(403).json({
            success: false,
            error: { code: 'AUTH_004', message: 'Insufficient permissions' }
          });
          return;
        }
        where.dealerId = mappedDealerId;
      }
    }

    const quotation = await Quotation.findOne({ where: where as any });
    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }

    if (fieldParam && (!urlParam || !isQuotationScopedMediaRef(urlParam, quotationId))) {
      const docs = await QuotationDocument.findOne({ where: { quotationId: quotation.id } });
      const stored = docs ? (docs as any)[fieldParam] : null;
      if (typeof stored === 'string' && stored.trim()) {
        urlParam = stored.trim();
      }
    }

    if (!urlParam) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Could not resolve a stored file for this quotation'
        }
      });
      return;
    }

    if (!isQuotationScopedMediaRef(urlParam, quotationId)) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Media URL is not scoped to this quotation' }
      });
      return;
    }

    const publicUrl = await resolveInstallationMediaViewUrl(urlParam);
    if (!publicUrl) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'Could not resolve a viewable URL for the provided media reference' }
      });
      return;
    }

    res.json({
      success: true,
      data: {
        publicUrl,
        url: publicUrl,
        public_url: publicUrl
      }
    });
  } catch (error) {
    logError('Get quotation document view URL error', error, {
      quotationId: req.params.quotationId
    });
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const downloadQuotationDocumentsZip = async (req: Request, res: Response): Promise<void> => {
  try {
    // Visitors are intentionally blocked from ZIP export.
    if (req.visitor) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }
    if (!req.dealer && !req.user) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const { quotationId } = req.params;
    const where: any = { id: quotationId };
    if (req.dealer && req.dealer.role !== 'admin' && !quotationDocumentViewerSeesAll(req)) {
      where.dealerId = req.dealer.id;
    }
    if (req.user && (req.user.role === 'account-management' || req.user.role === 'hr')) {
      where.status = 'approved';
    }

    const quotation = await Quotation.findOne({
      where,
      include: [
        { model: Customer, as: 'customer', required: false },
        { model: QuotationDocument, as: 'documents', required: false },
        { model: QuotationInstallationDoc, as: 'installationDocs', required: false }
      ]
    });

    if (!quotation) {
      res.status(404).json({
        success: false,
        error: { code: 'RES_001', message: 'Quotation not found' }
      });
      return;
    }
    const isOwner = Boolean(req.dealer && String(quotation.dealerId) === String(req.dealer.id));
    const quotesGrant = await hasAdminQuotationsAccess(req, 'read', quotation);
    const opsViewer =
      quotationDocumentViewerSeesAll(req) &&
      !canAccessSection(
        {
          role: req.user?.role ?? req.dealer?.role,
          access: (req.user as any)?.access ?? (req.dealer as any)?.access,
          username: req.user?.username ?? req.dealer?.username
        },
        'admin_quotations'
      );
    if (!hasAdminPanelAccess(req) && req.dealer?.role !== 'admin' && !isOwner && !quotesGrant && !opsViewer) {
      res.status(403).json({
        success: false,
        error: { code: 'AUTH_004', message: 'Insufficient permissions' }
      });
      return;
    }

    // No QuotationDocument row yet: still stream a ZIP (manifest only + empty slots) per product contract.
    const doc =
      (quotation as any).documents ||
      ({
        aadharFront: null,
        aadharBack: null,
        compliantAadharFront: null,
        compliantAadharBack: null,
        panImage: null,
        compliantPanImage: null,
        electricityBillImage: null,
        bankPassbookImage: null,
        compliantBankPassbookImage: null,
        geotagRoofPhoto: null,
        customerWithHousePhoto: null,
        propertyDocumentPdf: null
      } as Record<string, string | null>);
    const fields: Array<{ source: string; outputBase: string; fallbackExt?: string }> = [
      { source: 'aadharFront', outputBase: 'aadhar-front' },
      { source: 'aadharBack', outputBase: 'aadhar-back' },
      { source: 'compliantAadharFront', outputBase: 'compliant-aadhar-front' },
      { source: 'compliantAadharBack', outputBase: 'compliant-aadhar-back' },
      { source: 'panImage', outputBase: 'pan' },
      { source: 'compliantPanImage', outputBase: 'compliant-pan' },
      { source: 'electricityBillImage', outputBase: 'electricity-bill' },
      { source: 'bankPassbookImage', outputBase: 'bank-passbook' },
      { source: 'compliantBankPassbookImage', outputBase: 'compliant-bank-passbook' },
      { source: 'geotagRoofPhoto', outputBase: 'geotag-roof' },
      { source: 'customerWithHousePhoto', outputBase: 'customer-with-house' },
      { source: 'propertyDocumentPdf', outputBase: 'property-document', fallbackExt: '.pdf' },
      { source: 'customerFinalBillFile', outputBase: 'customer-final-bill', fallbackExt: '.pdf' },
      { source: 'panelWarrantyFile', outputBase: 'panel-warranty', fallbackExt: '.pdf' },
      { source: 'inverterWarrantyFile', outputBase: 'inverter-warranty', fallbackExt: '.pdf' },
      { source: 'workCompletionWarrantyFile', outputBase: 'work-completion-warranty', fallbackExt: '.pdf' }
    ];

    const archive = archiver('zip', { zlib: { level: 9 } });
    const customerName = `${(quotation as any).customer?.firstName || 'Customer'} ${(quotation as any).customer?.lastName || ''}`.trim().replace(/\s+/g, '-');
    const safeCustomer = customerName.replace(/[^a-zA-Z0-9-_]/g, '') || 'Customer';
    const zipName = `${safeCustomer}-${quotation.id}.zip`;

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);
    res.setHeader('Cache-Control', 'no-store');

    archive.on('error', (error) => {
      logError('Quotation documents zip archive error', error, { quotationId });
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          error: { code: 'SYS_001', message: 'Failed to generate ZIP' }
        });
      }
    });
    archive.pipe(res);

    const detailsLines: string[] = [
      `Quotation ID: ${quotation.id}`,
      `Customer: ${(quotation as any).customer?.firstName || ''} ${(quotation as any).customer?.lastName || ''}`.trim(),
      `Generated At: ${new Date().toISOString()}`,
      ''
    ];
    if (!(quotation as any).documents) {
      detailsLines.push(
        'Note: No quotation_documents row on file yet; slots appear as MISSING until KYC documents are saved.',
        ''
      );
    }
    detailsLines.push('Documents:');

    for (const field of fields) {
      const rawValue = doc[field.source] as string | null | undefined;
      if (!rawValue) {
        detailsLines.push(`- ${field.source}: MISSING`);
        continue;
      }
      const key = extractS3KeyOrStoredPath(rawValue) || extractS3KeyFromDocumentUrl(rawValue);
      if (!key) {
        detailsLines.push(`- ${field.source}: SKIPPED (non-S3 value)`);
        continue;
      }
      const fileBuffer = await fetchS3ObjectBuffer(key);
      if (!fileBuffer) {
        detailsLines.push(`- ${field.source}: MISSING/UNREADABLE (${key})`);
        continue;
      }
      const ext = getFileExtFromDocumentValue(rawValue, field.fallbackExt || '.bin');
      const outputName = `${field.outputBase}${ext}`;
      archive.append(fileBuffer, { name: outputName });
      detailsLines.push(`- ${field.source}: INCLUDED as ${outputName}`);
    }

    const meterRef = String((quotation as any).meterDocumentImageUrl || '').trim();
    if (meterRef) {
      const key = extractS3KeyOrStoredPath(meterRef) || extractS3KeyFromDocumentUrl(meterRef);
      const fileBuffer = key ? await fetchS3ObjectBuffer(key) : null;
      if (fileBuffer) {
        const outputName = `meter-document${getFileExtFromDocumentValue(meterRef, '.bin')}`;
        archive.append(fileBuffer, { name: outputName });
        detailsLines.push(`- meterDocument: INCLUDED as ${outputName}`);
      } else {
        detailsLines.push('- meterDocument: MISSING/UNREADABLE');
      }
    }

    const installationDocs = Array.isArray((quotation as any).installationDocs)
      ? (quotation as any).installationDocs
      : [];
    const usedNames = new Set<string>();
    for (let i = 0; i < installationDocs.length; i++) {
      const row = installationDocs[i];
      const rawValue = String(row?.fileUrl || row?.file_url || '').trim();
      const docType = String(row?.docType || row?.doc_type || 'installation').trim() || 'installation';
      if (!rawValue) continue;
      const key = extractS3KeyOrStoredPath(rawValue) || extractS3KeyFromDocumentUrl(rawValue);
      const fileBuffer = key ? await fetchS3ObjectBuffer(key) : null;
      if (!fileBuffer) {
        detailsLines.push(`- ${docType}: MISSING/UNREADABLE`);
        continue;
      }
      const ext = getFileExtFromDocumentValue(rawValue, '.bin');
      let outputName = `${docType}-${i + 1}${ext}`;
      while (usedNames.has(outputName)) outputName = `${docType}-${i + 1}-${usedNames.size}${ext}`;
      usedNames.add(outputName);
      archive.append(fileBuffer, { name: `installation/${outputName}` });
      detailsLines.push(`- ${docType}: INCLUDED as installation/${outputName}`);
    }

    archive.append(detailsLines.join('\n'), { name: 'document-details.txt' });
    await archive.finalize();
  } catch (error) {
    logError('Download quotation documents zip error', error, { quotationId: req.params.quotationId });
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        error: { code: 'SYS_001', message: 'Internal server error' }
      });
    }
  }
};



