import { Request, Response } from 'express';
import { AccountManager } from '../models';
import { Dealer, Visitor } from '../models/index-quotation';
import { AccessKey, canAccessSection, hasAdminPanelAccess } from './userAccess';
import { divisionFieldsForApi, normalizeDivisionAccess, type DivisionAccess } from './divisions';


export const OFFICE_LOCATIONS = ['Jaipur', 'Ajmer', 'Chomu'] as const;
export type OfficeLocation = string;

export type WorkflowModuleKey =
  | 'accounts'
  | 'banking'
  | 'installation'
  | 'metering'
  | 'final_confirmation'
  | 'visitor_reports'
  | 'calling_reports'
  /** §DN — Admin Quotations / PI Upload section rules (persist + echo). */
  | 'admin_quotations'
  | 'pi_upload'
  | 'project_estimated_cost'
  | 'customer_journey'
  | 'customers'
  | 'meta_lead_ads'
  | 'catalog'
  | 'subvendor';
export type ModulePermissionLevel = 'none' | 'read' | 'write';
export type ModulePermissionScope = 'everyone' | 'selected_users' | 'office_only';

export type ModulePermissionRule = {
  level: ModulePermissionLevel;
  scope: ModulePermissionScope;
  selectedUserIds: string[];
  /** Accounts only — Cost of site and Profit are visible when true. */
  showSiteProfit?: boolean;
};

export type ModuleFieldPermissions = Partial<Record<WorkflowModuleKey, ModulePermissionRule>>;

export const DEFAULT_MODULE_PERMISSION: ModulePermissionRule = {
  level: 'write',
  scope: 'everyone',
  selectedUserIds: []
};

export const WORKFLOW_MODULE_KEYS: WorkflowModuleKey[] = [
  'accounts',
  'banking',
  'installation',
  'metering',
  'final_confirmation',
  'visitor_reports',
  'calling_reports',
  'admin_quotations',
  'pi_upload',
  'project_estimated_cost',
  'customer_journey',
  'customers',
  'meta_lead_ads',
  'catalog',
  'subvendor'
];

/** Legacy DB/input → canonical scope (§AK: no dealer exclusion for everyone). */
export const normalizeScope = (raw: unknown): ModulePermissionScope => {
  const key = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (key === 'selected_users' || key === 'selected' || key === 'selected_person' || key === 'selected_persons') {
    return 'selected_users';
  }
  if (key === 'office_only' || key === 'office' || key === 'only_office' || key === 'only_there') {
    return 'office_only';
  }
  if (key === 'everyone' || key === 'all' || key === 'everyone_except_dealer') {
    return 'everyone';
  }
  return 'everyone';
};

const normalizeLevel = (raw: unknown): ModulePermissionLevel => {
  const key = String(raw || '')
    .trim()
    .toLowerCase();
  if (key === 'read' || key === 'readonly' || key === 'read_only') return 'read';
  if (key === 'write' || key === 'edit' || key === 'read_write') return 'write';
  return 'none';
};

export const normalizeOfficeLocation = (raw: unknown): OfficeLocation | null => {
  const s = String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!s || s.length > 64) return null;
  const known = (OFFICE_LOCATIONS as readonly string[]).find((loc) => loc.toLowerCase() === s.toLowerCase());
  return known || s;
};

export const normalizeModulePermissionRule = (raw: unknown): ModulePermissionRule => {
  if (!raw || typeof raw !== 'object') {
    return { level: 'none', scope: 'everyone', selectedUserIds: [] };
  }
  const o = raw as Record<string, unknown>;
  const selectedRaw = o.selectedUserIds ?? o.selected_user_ids ?? o.userIds ?? o.user_ids;
  const selectedUserIds = Array.isArray(selectedRaw)
    ? selectedRaw.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  const scope = normalizeScope(o.scope);
  const showSiteProfit =
    o.showSiteProfit === true ||
    o.show_site_profit === true ||
    o.showSiteProfit === 'true' ||
    o.show_site_profit === 'true';
  return {
    level: normalizeLevel(o.level ?? o.access ?? o.permission),
    scope,
    selectedUserIds: scope === 'selected_users' ? selectedUserIds : [],
    ...(showSiteProfit ? { showSiteProfit: true } : {})
  };
};

export const normalizeModuleFieldPermissions = (raw: unknown): ModuleFieldPermissions => {
  if (!raw || typeof raw !== 'object') return {};
  const o = raw as Record<string, unknown>;
  const out: ModuleFieldPermissions = {};
  if (o.accounts != null) out.accounts = normalizeModulePermissionRule(o.accounts);
  if (o.banking != null) out.banking = normalizeModulePermissionRule(o.banking);
  if (out.banking == null && o.bank != null) out.banking = normalizeModulePermissionRule(o.bank);
  if (out.banking == null && o.bank_process != null) {
    out.banking = normalizeModulePermissionRule(o.bank_process);
  }
  if (o.installation != null) out.installation = normalizeModulePermissionRule(o.installation);
  if (o.metering != null) out.metering = normalizeModulePermissionRule(o.metering);
  if (o.final_confirmation != null) out.final_confirmation = normalizeModulePermissionRule(o.final_confirmation);
  if (o.finalConfirmation != null) out.final_confirmation = normalizeModulePermissionRule(o.finalConfirmation);
  if (o.visitor_reports != null) out.visitor_reports = normalizeModulePermissionRule(o.visitor_reports);
  if (o.visitorReports != null) out.visitor_reports = normalizeModulePermissionRule(o.visitorReports);
  if (o.calling_reports != null) out.calling_reports = normalizeModulePermissionRule(o.calling_reports);
  if (o.callingReports != null) out.calling_reports = normalizeModulePermissionRule(o.callingReports);
  // §DN — Admin Users section rules (do not drop unknown → 400; store known grant keys)
  if (o.admin_quotations != null) out.admin_quotations = normalizeModulePermissionRule(o.admin_quotations);
  if (o.adminQuotations != null) out.admin_quotations = normalizeModulePermissionRule(o.adminQuotations);
  if (o.pi_upload != null) out.pi_upload = normalizeModulePermissionRule(o.pi_upload);
  if (o.piUpload != null) out.pi_upload = normalizeModulePermissionRule(o.piUpload);
  if (o.project_estimated_cost != null) {
    out.project_estimated_cost = normalizeModulePermissionRule(o.project_estimated_cost);
  }
  if (o.projectEstimatedCost != null) {
    out.project_estimated_cost = normalizeModulePermissionRule(o.projectEstimatedCost);
  }
  if (o.customer_journey != null) out.customer_journey = normalizeModulePermissionRule(o.customer_journey);
  if (o.customerJourney != null) out.customer_journey = normalizeModulePermissionRule(o.customerJourney);
  if (o.customers != null) out.customers = normalizeModulePermissionRule(o.customers);
  if (o.meta_lead_ads != null) out.meta_lead_ads = normalizeModulePermissionRule(o.meta_lead_ads);
  if (o.metaLeadAds != null) out.meta_lead_ads = normalizeModulePermissionRule(o.metaLeadAds);
  if (o.catalog != null) out.catalog = normalizeModulePermissionRule(o.catalog);
  if (o.subvendor != null) out.subvendor = normalizeModulePermissionRule(o.subvendor);
  return out;
};

export const parseOfficeLocationFromBody = (body: Record<string, unknown>): OfficeLocation | null | undefined => {
  if (body.officeLocation === undefined && body.office_location === undefined) return undefined;
  const raw = body.officeLocation ?? body.office_location;
  if (raw === null || raw === '') return null;
  const normalized = normalizeOfficeLocation(raw);
  if (!normalized) {
    throw new Error('Division name is required');
  }
  return normalized;
};

export const parseModuleFieldPermissionsFromBody = (
  body: Record<string, unknown>
): ModuleFieldPermissions | undefined => {
  const raw =
    body.moduleFieldPermissions ??
    body.modulePermissions ??
    body.module_permissions ??
    body.moduleFieldPermissionsJson;
  if (raw === undefined) return undefined;
  return normalizeModuleFieldPermissions(raw);
};

export const serializeModuleFieldPermissionsForApi = (
  raw: unknown
): ModuleFieldPermissions => normalizeModuleFieldPermissions(raw ?? {});

export const workflowPermissionFieldsForApi = (row: Record<string, unknown>) => {
  const officeLocation = normalizeOfficeLocation(row.officeLocation ?? row.office_location);
  const moduleFieldPermissions = serializeModuleFieldPermissionsForApi(
    row.moduleFieldPermissions ?? row.module_field_permissions ?? {}
  );
  return {
    officeLocation,
    office_location: officeLocation,
    ...divisionFieldsForApi({ ...row, officeLocation }),
    moduleFieldPermissions,
    modulePermissions: moduleFieldPermissions,
    module_permissions: moduleFieldPermissions
  };
};

export const quotationOfficeLocationApiFields = (row: Record<string, unknown>) => {
  const officeLocation = normalizeOfficeLocation(row.officeLocation ?? row.office_location);
  return {
    officeLocation,
    office_location: officeLocation
  };
};

export type ModulePermissionContext = {
  userId?: string;
  username?: string;
  officeLocation?: OfficeLocation | null;
  recordOfficeLocation?: OfficeLocation | null;
  recordUserId?: string;
  viewerIsAdmin?: boolean;
};

export const getModulePermissionRule = (
  permissions: ModuleFieldPermissions | undefined,
  module: WorkflowModuleKey
): ModulePermissionRule => permissions?.[module] ?? { ...DEFAULT_MODULE_PERMISSION };

export const WORKFLOW_MODULE_ACCESS_KEYS: Array<{ module: WorkflowModuleKey; accessKey: AccessKey }> = [
  { module: 'accounts', accessKey: 'accounts' },
  { module: 'banking', accessKey: 'banking' },
  { module: 'installation', accessKey: 'installation' },
  { module: 'metering', accessKey: 'metering' },
  { module: 'final_confirmation', accessKey: 'final_confirmation' },
  { module: 'visitor_reports', accessKey: 'visitor_reports' },
  { module: 'calling_reports', accessKey: 'calling_reports' }
];

const scopeAllows = (rule: ModulePermissionRule, ctx: ModulePermissionContext): boolean => {
  if (ctx.viewerIsAdmin) return true;
  const scope = normalizeScope(rule.scope);
  if (scope === 'everyone') return true;
  if (scope === 'office_only') return true;
  if (scope === 'selected_users') return rule.selectedUserIds.length > 0;
  return true;
};

const recordScopeAllows = (rule: ModulePermissionRule, ctx: ModulePermissionContext): boolean => {
  if (ctx.viewerIsAdmin) return true;
  const scope = normalizeScope(rule.scope);
  if (scope === 'everyone') return true;
  if (scope === 'selected_users') {
    if (!rule.selectedUserIds.length) return false;
    const recordUserId = String(ctx.recordUserId || '').trim();
    return Boolean(recordUserId && rule.selectedUserIds.includes(recordUserId));
  }
  if (scope === 'office_only') {
    const recordUserId = String(ctx.recordUserId || '').trim();
    const viewerId = String(ctx.userId || '').trim();
    if (ctx.officeLocation && ctx.recordOfficeLocation) {
      return ctx.officeLocation === ctx.recordOfficeLocation;
    }
    return Boolean(viewerId && recordUserId && recordUserId === viewerId);
  }
  return true;
};

export const recordMatchesWorkflowScope = (
  permissions: ModuleFieldPermissions | undefined,
  module: WorkflowModuleKey,
  ctx: ModulePermissionContext
): boolean => {
  if (ctx.viewerIsAdmin) return true;
  const rule = getModulePermissionRule(permissions, module);
  if (rule.level === 'none') return false;
  if (!scopeAllows(rule, ctx)) return false;
  return recordScopeAllows(rule, ctx);
};

export const canViewWorkflowRecord = (
  permissions: ModuleFieldPermissions | undefined,
  module: WorkflowModuleKey,
  ctx: ModulePermissionContext
): boolean => recordMatchesWorkflowScope(permissions, module, ctx);

/** Everyone scope (or admin) → fetch full admin quotation list (all dealers). */
export const canAccessFullAdminQuotationList = (
  permissions: ModuleFieldPermissions | undefined,
  user: { role?: string | null; access?: unknown; username?: string | null; viewerIsAdmin?: boolean }
): boolean => {
  if (user.viewerIsAdmin) return true;
  for (const { module, accessKey } of WORKFLOW_MODULE_ACCESS_KEYS) {
    if (
      !canAccessSection(
        { role: user.role, access: user.access, username: user.username },
        accessKey
      )
    ) {
      continue;
    }
    const rule = getModulePermissionRule(permissions, module);
    if (rule.level === 'none') continue;
    if (normalizeScope(rule.scope) === 'everyone') return true;
  }
  return false;
};

/** True when user has any workflow module with level ≠ none. */
export const hasAnyWorkflowModuleAccess = (
  permissions: ModuleFieldPermissions | undefined,
  user: { role?: string | null; access?: unknown; username?: string | null }
): boolean => {
  for (const { module, accessKey } of WORKFLOW_MODULE_ACCESS_KEYS) {
    if (
      !canAccessSection(
        { role: user.role, access: user.access, username: user.username },
        accessKey
      )
    ) {
      continue;
    }
    if (getModulePermissionRule(permissions, module).level !== 'none') return true;
  }
  return false;
};

export const resolveWorkflowModuleFromOperationalView = (
  operationalView: string | null | undefined
): WorkflowModuleKey | null => {
  const key = String(operationalView || '').trim().toLowerCase();
  if (key === 'installer' || key === 'installation') return 'installation';
  if (key === 'metering' || key === 'meter') return 'metering';
  if (key === 'baldev' || key === 'final_confirmation' || key === 'final-confirmation') {
    return 'final_confirmation';
  }
  if (key === 'accounts' || key === 'account') return 'accounts';
  if (key === 'banking' || key === 'bank' || key === 'bank_process') return 'banking';
  return null;
};

export type WorkflowListScopeFilter =
  | { kind: 'everyone' }
  | { kind: 'none' }
  | { kind: 'dealerIds'; dealerIds: string[] }
  | { kind: 'office'; officeLocation: OfficeLocation }
  | { kind: 'self'; dealerId: string };

/**
 * Resolve SQL-friendly scope for workflow list GETs (selected_users / office_only).
 */
export const resolveWorkflowListScopeFilter = (
  permissions: ModuleFieldPermissions | undefined,
  user: { role?: string | null; access?: unknown; username?: string | null; viewerIsAdmin?: boolean },
  ctx: Pick<ModulePermissionContext, 'userId' | 'officeLocation' | 'viewerIsAdmin'>,
  preferredModule?: WorkflowModuleKey | null
): WorkflowListScopeFilter => {
  if (user.viewerIsAdmin || ctx.viewerIsAdmin) return { kind: 'everyone' };

  const candidates: WorkflowModuleKey[] = [];
  if (preferredModule) candidates.push(preferredModule);
  for (const { module } of WORKFLOW_MODULE_ACCESS_KEYS) {
    if (!candidates.includes(module)) candidates.push(module);
  }

  for (const module of candidates) {
    const accessKey = WORKFLOW_MODULE_ACCESS_KEYS.find((row) => row.module === module)?.accessKey;
    if (
      !accessKey ||
      !canAccessSection(
        { role: user.role, access: user.access, username: user.username },
        accessKey
      )
    ) {
      continue;
    }
    const rule = getModulePermissionRule(permissions, module);
    if (rule.level === 'none') continue;
    const scope = normalizeScope(rule.scope);
    if (scope === 'everyone') return { kind: 'everyone' };
    if (scope === 'selected_users') {
      if (!rule.selectedUserIds.length) return { kind: 'none' };
      return { kind: 'dealerIds', dealerIds: rule.selectedUserIds };
    }
    if (scope === 'office_only') {
      if (ctx.officeLocation) return { kind: 'office', officeLocation: ctx.officeLocation };
      const selfId = String(ctx.userId || '').trim();
      if (selfId) return { kind: 'self', dealerId: selfId };
      return { kind: 'none' };
    }
  }

  return { kind: 'everyone' };
};

/**
 * Accounts approved-list scope. Everyone (or admin) sees every dealer.
 * Selected one / Only there stay limited to that scope.
 */
export const resolveAccountsListScopeFilter = (
  permissions: ModuleFieldPermissions | undefined,
  ctx: Pick<ModulePermissionContext, 'userId' | 'officeLocation' | 'viewerIsAdmin'>
): WorkflowListScopeFilter => {
  if (ctx.viewerIsAdmin) return { kind: 'everyone' };
  const rule = getModulePermissionRule(permissions, 'accounts');
  if (rule.level === 'none') return { kind: 'none' };
  const scope = normalizeScope(rule.scope);
  if (scope === 'everyone') return { kind: 'everyone' };
  if (scope === 'selected_users') {
    if (!rule.selectedUserIds.length) return { kind: 'none' };
    return { kind: 'dealerIds', dealerIds: rule.selectedUserIds };
  }
  if (scope === 'office_only') {
    if (ctx.officeLocation) return { kind: 'office', officeLocation: ctx.officeLocation };
    const selfId = String(ctx.userId || '').trim();
    if (selfId) return { kind: 'self', dealerId: selfId };
    return { kind: 'none' };
  }
  return { kind: 'everyone' };
};

export const resolveWorkflowModuleForInstallationStatus = (
  status: string | null | undefined
): WorkflowModuleKey | null => {
  const key = String(status || '').trim().toLowerCase();
  if (!key) return null;
  if (
    [
      'pending_installer',
      'installer_in_progress',
      'installer_partial_approved',
      'installer_approved',
      'installer_rejected'
    ].includes(key)
  ) {
    return 'installation';
  }
  if (
    [
      'pending_metering',
      'metering_in_progress',
      'metering_approved',
      'meter_installation_pending',
      'mco'
    ].includes(key)
  ) {
    return 'metering';
  }
  if (['pending_baldev', 'baldev_approved', 'baldev_rejected', 'completed'].includes(key)) {
    return 'final_confirmation';
  }
  return null;
};

export const canWriteWorkflowModule = (
  permissions: ModuleFieldPermissions | undefined,
  module: WorkflowModuleKey,
  ctx: ModulePermissionContext
): boolean => {
  if (ctx.viewerIsAdmin) return true;
  const rule = getModulePermissionRule(permissions, module);
  if (rule.level !== 'write') return false;
  if (!scopeAllows(rule, ctx)) return false;
  return recordScopeAllows(rule, ctx);
};

export const quotationRecordPermissionContext = (quotation: {
  dealerId?: string | null;
  officeLocation?: string | null;
  office_location?: string | null;
}): Pick<ModulePermissionContext, 'recordOfficeLocation' | 'recordUserId'> => ({
  recordOfficeLocation: normalizeOfficeLocation(
    quotation.officeLocation ?? quotation.office_location
  ),
  recordUserId: String(quotation.dealerId || '').trim() || undefined
});

/**
 * Admin Quotations grant. Admins always pass. A Quotations login needs the
 * admin_quotations section, and write also needs that module set to write.
 * When a quotation is given, the record must also match the user's scope.
 */
export const hasAdminQuotationsAccess = async (
  req: Request,
  level: 'read' | 'write',
  quotation?: { dealerId?: string | null; officeLocation?: string | null; office_location?: string | null }
): Promise<boolean> => {
  if (isViewerAdmin(req)) return true;
  const accessUser = {
    role: req.user?.role ?? req.dealer?.role,
    access: (req.user as any)?.access ?? (req.dealer as any)?.access,
    username: req.user?.username ?? req.dealer?.username
  };
  if (!canAccessSection(accessUser, 'admin_quotations') && !canAccessSection(accessUser, 'admin')) {
    return false;
  }
  const permCtx = await buildWorkflowPermissionContext(req);
  const rule = getModulePermissionRule(permCtx.moduleFieldPermissions, 'admin_quotations');
  if (rule.level === 'none') return false;
  if (level === 'write' && rule.level !== 'write') return false;
  if (!quotation) return true;
  const ctx: ModulePermissionContext = {
    userId: permCtx.userId,
    username: permCtx.username,
    officeLocation: permCtx.officeLocation,
    viewerIsAdmin: false,
    ...quotationRecordPermissionContext(quotation)
  };
  if (level === 'write') return canWriteWorkflowModule(permCtx.moduleFieldPermissions, 'admin_quotations', ctx);
  return canViewWorkflowRecord(permCtx.moduleFieldPermissions, 'admin_quotations', ctx);
};

const isViewerAdmin = (req: Request): boolean => {
  if (req.dealer?.role === 'admin') return true;
  if (hasAdminPanelAccess(req)) return true;
  const role = String(req.user?.role || '').toLowerCase();
  return role === 'admin' || role === 'super-admin' || role === 'super-admin-manager';
};

export const buildWorkflowPermissionContext = async (
  req: Request
): Promise<ModulePermissionContext & { moduleFieldPermissions: ModuleFieldPermissions; divisionAccess: DivisionAccess }> => {
  const userId = req.user?.id || req.dealer?.id || req.visitor?.id || '';
  const username = req.user?.username || req.dealer?.username || req.visitor?.username || '';
  const viewerIsAdmin = isViewerAdmin(req);

  let officeLocation: OfficeLocation | null = null;
  let moduleFieldPermissions: ModuleFieldPermissions = {};
  let divisionAccess: DivisionAccess = 'everyone';

  if (req.dealer?.id) {
    const dealer = await Dealer.findByPk(req.dealer.id, {
      attributes: ['officeLocation', 'moduleFieldPermissions', 'role', 'divisionAccess']
    });
    if (dealer) {
      officeLocation = normalizeOfficeLocation((dealer as any).officeLocation);
      divisionAccess = normalizeDivisionAccess((dealer as any).divisionAccess);
      moduleFieldPermissions = serializeModuleFieldPermissionsForApi(
        (dealer as any).moduleFieldPermissions
      );
    }
  } else if (req.visitor?.id) {
    const visitor = await Visitor.findByPk(req.visitor.id, {
      attributes: ['officeLocation', 'moduleFieldPermissions', 'divisionAccess']
    });
    if (visitor) {
      officeLocation = normalizeOfficeLocation((visitor as any).officeLocation);
      divisionAccess = normalizeDivisionAccess((visitor as any).divisionAccess);
      moduleFieldPermissions = serializeModuleFieldPermissionsForApi(
        (visitor as any).moduleFieldPermissions
      );
    }
  } else if (req.user?.id) {
    const am = await AccountManager.findByPk(req.user.id, {
      attributes: ['officeLocation', 'moduleFieldPermissions', 'divisionAccess']
    });
    if (am) {
      officeLocation = normalizeOfficeLocation((am as any).officeLocation);
      divisionAccess = normalizeDivisionAccess((am as any).divisionAccess);
      moduleFieldPermissions = serializeModuleFieldPermissionsForApi(
        (am as any).moduleFieldPermissions
      );
    }
  }

  return {
    userId,
    username,
    officeLocation,
    divisionAccess,
    viewerIsAdmin,
    moduleFieldPermissions
  };
};

/** Returns false and sends 403 when write is denied. */
export const enforceWorkflowFieldWriteOrRespond = async (
  req: Request,
  res: Response,
  module: WorkflowModuleKey,
  quotation: { dealerId?: string | null; officeLocation?: string | null; office_location?: string | null }
): Promise<boolean> => {
  const baseCtx = await buildWorkflowPermissionContext(req);
  const recordCtx = quotationRecordPermissionContext(quotation);
  const ctx: ModulePermissionContext = {
    userId: baseCtx.userId,
    username: baseCtx.username,
    officeLocation: baseCtx.officeLocation,
    viewerIsAdmin: baseCtx.viewerIsAdmin,
    ...recordCtx
  };

  if (canWriteWorkflowModule(baseCtx.moduleFieldPermissions, module, ctx)) {
    return true;
  }

  res.status(403).json({
    success: false,
    error: {
      code: 'FIELD_PERMISSION_DENIED',
      message: `Write access denied for ${module.replace('_', ' ')} on this quotation`
    }
  });
  return false;
};
