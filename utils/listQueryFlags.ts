/**
 * List GET fast-path flags (§86 / §CQ · §69 / §BW).
 * FE always sends includeMedia=false&includeVisits=false on list endpoints.
 * Detail GET by id must NOT use stripHeavyListFields.
 *
 * Lean list enrichment (Dec 14 2026):
 * - Skip step-OTP timeline + PI S3 on admin lists when includeMedia=false
 * - Skip meter S3 except metering ops / includeMedia
 * - Accounts lists still load PI (Manage) + site-addition / dealer-office-other
 * - Default list page size 250; dealers directory batches COUNT/SUM in one query
 */

const FALSEY = new Set(['false', '0', 'no', 'off']);

/** Parse includeMedia / includeVisits. LIST default = false. */
export const queryFlagEnabled = (raw: unknown, defaultValue = false): boolean => {
  if (raw === undefined || raw === null || raw === '') return defaultValue;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (FALSEY.has(s)) return false;
  if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
  return defaultValue;
};

export const LIST_MEDIA_OMIT_KEYS = [
  'documents',
  'document',
  'installationCompletion',
  'installerCompletion',
  'installerInstallation',
  'installationDocuments',
  'installationPhotoUrls',
  'installation_photo_urls',
  'siteCompletionImages',
  'site_completion_images',
  'homeFrontPhoto',
  'home_front_photo',
  'homeWithPersonPhoto',
  'home_with_person_photo',
  'inverterWithCustomerPhoto',
  'inverter_with_customer_photo',
  'plantWithCustomerPhoto',
  'plant_with_customer_photo',
  'inverterSerialNumberPhoto',
  'inverter_serial_number_photo',
  'panelSerialNumberPhoto',
  'panel_serial_number_photo',
  'geoTagPlantPhoto',
  'geo_tag_plant_photo',
  'otherImages',
  'other_images',
  'installationImageUrls',
  'installation_image_urls',
  'meterInstallationPhotoUrl',
  'meterInstallationPhotoName',
  'plantLivePhotoUrl',
  'plantLivePhotoName',
  'customerFinalBillFile',
  'panelWarrantyFile',
  'inverterWarrantyFile',
  'workCompletionWarrantyFile'
] as const;

export const LIST_VISIT_OMIT_KEYS = [
  'visits',
  'visitHistory',
  'visit_history',
  'visitorVisits',
  'visitor_visits'
] as const;

export type ListQueryFlags = {
  includeMedia: boolean;
  includeVisits: boolean;
};

export const listQueryFromReq = (req: {
  query?: Record<string, unknown>;
}): ListQueryFlags => {
  const q = (req?.query || {}) as Record<string, unknown>;
  return {
    includeMedia: queryFlagEnabled(q.includeMedia ?? q.include_media, false),
    includeVisits: queryFlagEnabled(q.includeVisits ?? q.include_visits, false)
  };
};

/** Strip fat media/visit keys from a list row (mutates + returns). */
export const stripHeavyListFields = <T extends Record<string, unknown>>(
  row: T | null | undefined,
  flags: ListQueryFlags
): T => {
  if (!row || typeof row !== 'object') {
    return (row ?? ({} as T)) as T;
  }
  if (!flags.includeMedia) {
    for (const key of LIST_MEDIA_OMIT_KEYS) {
      if (key in row) delete (row as Record<string, unknown>)[key];
    }
  }
  if (!flags.includeVisits) {
    for (const key of LIST_VISIT_OMIT_KEYS) {
      if (key in row) delete (row as Record<string, unknown>)[key];
    }
  }
  return row;
};

export const mapQuotationListItem = <T extends Record<string, unknown>>(
  row: T,
  req: { query?: Record<string, unknown> }
): T => stripHeavyListFields(row, listQueryFromReq(req));
