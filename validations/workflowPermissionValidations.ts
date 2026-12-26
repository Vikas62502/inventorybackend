import { z } from 'zod';

/** Legacy everyone_except_dealer → everyone (§AK / §AL). */
export const modulePermissionScopeSchema = z.preprocess(
  (val) => (val === 'everyone_except_dealer' ? 'everyone' : val),
  z.enum(['everyone', 'selected_users', 'office_only'])
);

const coerceModuleLevel = (val: unknown): unknown => {
  const key = String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (key === 'readonly' || key === 'read_only' || key === 'view') return 'read';
  if (key === 'edit' || key === 'read_write' || key === 'full') return 'write';
  return val;
};

const showSiteProfitFlag = z.union([z.boolean(), z.enum(['true', 'false'])]).optional().nullable();

export const modulePermissionRuleSchema = z
  .object({
    level: z.preprocess(coerceModuleLevel, z.enum(['none', 'read', 'write'])),
    scope: modulePermissionScopeSchema,
    selectedUserIds: z
      .preprocess((v) => (v == null ? [] : v), z.array(z.string()))
      .optional()
      .default([]),
    selected_user_ids: z.array(z.string()).optional().nullable(),
    userIds: z.array(z.string()).optional().nullable(),
    user_ids: z.array(z.string()).optional().nullable(),
    showSiteProfit: showSiteProfitFlag,
    show_site_profit: showSiteProfitFlag
  })
  .passthrough();

export const moduleFieldPermissionsSchema = z
  .object({
    accounts: modulePermissionRuleSchema.optional(),
    banking: modulePermissionRuleSchema.optional(),
    bank: modulePermissionRuleSchema.optional(),
    bank_process: modulePermissionRuleSchema.optional(),
    installation: modulePermissionRuleSchema.optional(),
    metering: modulePermissionRuleSchema.optional(),
    final_confirmation: modulePermissionRuleSchema.optional(),
    finalConfirmation: modulePermissionRuleSchema.optional(),
    visitor_reports: modulePermissionRuleSchema.optional(),
    visitorReports: modulePermissionRuleSchema.optional(),
    calling_reports: modulePermissionRuleSchema.optional(),
    callingReports: modulePermissionRuleSchema.optional(),
    // §DN — Quotations / PI Upload (+ other Admin checkboxes)
    admin_quotations: modulePermissionRuleSchema.optional(),
    adminQuotations: modulePermissionRuleSchema.optional(),
    pi_upload: modulePermissionRuleSchema.optional(),
    piUpload: modulePermissionRuleSchema.optional(),
    project_estimated_cost: modulePermissionRuleSchema.optional(),
    projectEstimatedCost: modulePermissionRuleSchema.optional(),
    customer_journey: modulePermissionRuleSchema.optional(),
    customerJourney: modulePermissionRuleSchema.optional(),
    customers: modulePermissionRuleSchema.optional(),
    meta_lead_ads: modulePermissionRuleSchema.optional(),
    metaLeadAds: modulePermissionRuleSchema.optional(),
    catalog: modulePermissionRuleSchema.optional(),
    subvendor: modulePermissionRuleSchema.optional()
  })
  .passthrough()
  .optional();

export const workflowPermissionFieldsSchema = {
  officeLocation: z
    .preprocess((v) => (v === '' ? null : v), z.string().trim().min(1).max(64).nullable())
    .optional(),
  office_location: z
    .preprocess((v) => (v === '' ? null : v), z.string().trim().min(1).max(64).nullable())
    .optional(),
  division: z.string().trim().min(1).max(64).optional(),
  divisionAccess: z.enum(['none', 'everyone', 'selected', 'select', 'select_one']).optional(),
  division_access: z.enum(['none', 'everyone', 'selected', 'select', 'select_one']).optional(),
  moduleFieldPermissions: moduleFieldPermissionsSchema,
  modulePermissions: moduleFieldPermissionsSchema,
  module_permissions: moduleFieldPermissionsSchema
};
