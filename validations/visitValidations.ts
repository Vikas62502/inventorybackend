import { z } from 'zod';

const timeRangeRegex = /^([01]\d|2[0-3]):([0-5]\d)\s-\s([01]\d|2[0-3]):([0-5]\d)$/;
const hhmmRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;

const isValidTimeRange = (value: string): boolean => {
  const match = value.match(timeRangeRegex);
  if (!match) return false;
  const startHour = Number(match[1]);
  const startMinute = Number(match[2]);
  const endHour = Number(match[3]);
  const endMinute = Number(match[4]);
  const startTotal = startHour * 60 + startMinute;
  const endTotal = endHour * 60 + endMinute;
  return endTotal > startTotal;
};

const normalizeVisitTimeFields = (
  data: {
    visitTime?: string;
    visitStartTime?: string;
    visitEndTime?: string;
    visitTimeRange?: string;
  },
  ctx: z.RefinementCtx,
  requireTime: boolean
) => {
  const visitTime = data.visitTime?.trim();
  const visitStartTime = data.visitStartTime?.trim();
  const visitEndTime = data.visitEndTime?.trim();
  const visitTimeRange = data.visitTimeRange?.trim();

  const hasRange =
    typeof visitTime === 'string' && visitTime !== '' &&
    timeRangeRegex.test(visitTime) &&
    isValidTimeRange(visitTime);
  const hasExplicitRange =
    typeof visitTimeRange === 'string' && visitTimeRange !== '' &&
    timeRangeRegex.test(visitTimeRange) &&
    isValidTimeRange(visitTimeRange);
  const hasStartEnd = !!visitStartTime && !!visitEndTime;

  if (requireTime && !hasRange && !hasExplicitRange && !hasStartEnd) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['visitTime'],
      message: 'Provide visitTime (HH:MM - HH:MM), visitTimeRange, or visitStartTime + visitEndTime'
    });
    return null;
  }

  if ((visitStartTime && !visitEndTime) || (!visitStartTime && visitEndTime)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['visitStartTime'],
      message: 'visitStartTime and visitEndTime must be provided together'
    });
    return null;
  }

  if (visitStartTime && !hhmmRegex.test(visitStartTime)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['visitStartTime'],
      message: 'visitStartTime must be in HH:MM format'
    });
    return null;
  }

  if (visitEndTime && !hhmmRegex.test(visitEndTime)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['visitEndTime'],
      message: 'visitEndTime must be in HH:MM format'
    });
    return null;
  }

  let finalStart: string | undefined;
  let finalEnd: string | undefined;
  let finalRange: string | undefined;

  if (hasRange) {
    const [start, end] = visitTime!.split(' - ');
    finalStart = start;
    finalEnd = end;
    finalRange = visitTime!;
  } else if (hasExplicitRange) {
    const [start, end] = visitTimeRange!.split(' - ');
    finalStart = start;
    finalEnd = end;
    finalRange = visitTimeRange!;
  } else if (hasStartEnd) {
    const startTotal = Number(visitStartTime!.slice(0, 2)) * 60 + Number(visitStartTime!.slice(3, 5));
    const endTotal = Number(visitEndTime!.slice(0, 2)) * 60 + Number(visitEndTime!.slice(3, 5));
    if (endTotal <= startTotal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['visitEndTime'],
        message: 'visitEndTime must be after visitStartTime'
      });
      return null;
    }
    finalStart = visitStartTime!;
    finalEnd = visitEndTime!;
    finalRange = `${visitStartTime} - ${visitEndTime}`;
  }

  return {
    visitStartTime: finalStart,
    visitEndTime: finalEnd,
    visitTimeRange: finalRange,
    visitTime: finalRange
  };
};

const emptyToUndefined = (value: unknown) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
};

export const createVisitSchema = z.object({
  quotationId: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  quotation_id: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  customerName: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  customer_name: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  customerMobile: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  customer_mobile: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  visitTime: z.string().optional(),
  visitStartTime: z.string().optional(),
  visitEndTime: z.string().optional(),
  visitTimeRange: z.string().optional(),
  location: z.string().min(1),
  locationLink: z.string().optional(),
  notes: z.string().optional(),
  visitorId: z.string().min(1).optional(),
  visitor_id: z.string().min(1).optional(),
  visitors: z.array(z.object({
    visitorId: z.string().min(1).optional(),
    visitor_id: z.string().min(1).optional(),
    visitorName: z.string().optional(),
    id: z.string().optional()
  })).optional()
}).superRefine((data, ctx) => {
  normalizeVisitTimeFields(data, ctx, true);
  const visitorId = String(data.visitorId || data.visitor_id || '').trim();
  const fromArray = Array.isArray(data.visitors) && data.visitors.some((v) =>
    String(v.visitorId || v.visitor_id || v.id || '').trim()
  );
  if (!visitorId && !fromArray) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['visitors'],
      message: 'Exactly one visitor is required'
    });
  }
  const quotationId = String(data.quotationId || data.quotation_id || '').trim();
  if (!quotationId) {
    const customerName = String(data.customerName || data.customer_name || '').trim();
    const customerMobile = String(data.customerMobile || data.customer_mobile || '').trim();
    if (!customerName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customerName'],
        message: 'Customer name is required when the visit has no quotation'
      });
    }
    if (!customerMobile) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customerMobile'],
        message: 'Customer mobile is required when the visit has no quotation'
      });
    }
  }
}).transform((data, ctx) => {
  const normalized = normalizeVisitTimeFields(data, ctx, true);
  const quotationId = String(data.quotationId || data.quotation_id || '').trim() || undefined;
  const customerName = String(data.customerName || data.customer_name || '').trim() || undefined;
  const customerMobile = String(data.customerMobile || data.customer_mobile || '').trim() || undefined;
  return normalized
    ? { ...data, ...normalized, quotationId, customerName, customerMobile }
    : { ...data, quotationId, customerName, customerMobile };
}).refine((data) => {
  // If locationLink is provided and not empty, it must be a valid URL
  if (data.locationLink && data.locationLink.trim() !== '') {
    try {
      new URL(data.locationLink);
      return true;
    } catch {
      return false;
    }
  }
  return true;
}, {
  message: 'locationLink must be a valid URL if provided',
  path: ['locationLink']
});

const positiveNumberFromBody = z
  .union([z.number(), z.string()])
  .transform((value) => Number(value))
  .pipe(z.number().positive());

const optionalPositiveNumberFromBody = z.preprocess((value) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}, positiveNumberFromBody.optional());

const mergeCompleteVisitBody = (raw: unknown): unknown => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const o = raw as Record<string, unknown>;
  return {
    ...o,
    backLegFeet: o.backLegFeet ?? o.back_leg_feet,
    midLegFeet: o.midLegFeet ?? o.mid_leg_feet,
    frontLegFeet: o.frontLegFeet ?? o.front_leg_feet,
    rowDiagramImage: o.rowDiagramImage ?? o.row_diagram_image ?? o.rowDiagram ?? o.row_diagram,
    meterImage: o.meterImage ?? o.meter_image,
    geotagImage:
      o.geotagImage ??
      o.geotag_image ??
      o.visitorGeotagImage ??
      o.visitor_geotag_image ??
      o.visitorPersonImage ??
      o.visitor_person_image,
    existingImages: o.existingImages ?? o.existing_images ?? o.existingImagesJson ?? o.existing_images_json,
    existingRowDiagramImage: o.existingRowDiagramImage ?? o.existing_row_diagram_image,
    existingMeterImage: o.existingMeterImage ?? o.existing_meter_image,
    existingGeotagImage:
      o.existingGeotagImage ?? o.existing_geotag_image ?? o.existingVisitorGeotagImage ?? o.existing_visitor_geotag_image,
    images: o.images ?? o.siteImages ?? o.site_images
  };
};

export const completeVisitSchema = z.preprocess(
  mergeCompleteVisitBody,
  z.object({
    length: optionalPositiveNumberFromBody,
    width: optionalPositiveNumberFromBody,
    height: optionalPositiveNumberFromBody,
    unit: z.enum(['feet', 'cm']).optional(),
    backLegFeet: optionalPositiveNumberFromBody,
    midLegFeet: optionalPositiveNumberFromBody,
    frontLegFeet: optionalPositiveNumberFromBody,
    images: z.union([z.array(z.string()), z.string()]).optional(),
    rowDiagramImage: z.string().optional(),
    meterImage: z.string().optional(),
    geotagImage: z.string().optional(),
    existingImages: z.union([z.array(z.string()), z.string()]).optional(),
    existingRowDiagramImage: z.string().optional(),
    existingMeterImage: z.string().optional(),
    existingGeotagImage: z.string().optional(),
    notes: z.string().optional()
  })
);

export const incompleteVisitSchema = z.object({
  reason: z.string().min(1, 'Reason is required')
});

const mergeRescheduleBodySnakeCase = (raw: unknown): unknown => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const o = raw as Record<string, unknown>;
  return {
    ...o,
    visitDate: o.visitDate ?? o.visit_date,
    visitTime: o.visitTime ?? o.visit_time,
    visitStartTime: o.visitStartTime ?? o.visit_start_time,
    visitEndTime: o.visitEndTime ?? o.visit_end_time,
    visitTimeRange: o.visitTimeRange ?? o.visit_time_range
  };
};

export const rescheduleVisitSchema = z.preprocess(
  mergeRescheduleBodySnakeCase,
  z
    .object({
      reason: z.string().min(1, 'Reason is required'),
      visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'visitDate must be in YYYY-MM-DD format').optional(),
      visitTime: z.string().optional(),
      visitStartTime: z.string().optional(),
      visitEndTime: z.string().optional(),
      visitTimeRange: z.string().optional()
    })
    .superRefine((data, ctx) => {
      normalizeVisitTimeFields(data, ctx, false);
    })
    .transform((data, ctx) => {
      const normalized = normalizeVisitTimeFields(data, ctx, false);
      return normalized ? { ...data, ...normalized } : data;
    })
);

export const rejectVisitSchema = z.object({
  rejectionReason: z.string().min(1, 'Rejection reason is required')
});

const optionalNumericField = z.preprocess((v) => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : undefined;
}, z.number().optional());

export const patchVisitSiteSchema = z
  .object({
    unit: z.enum(['feet', 'cm']).optional(),
    length: optionalNumericField,
    width: optionalNumericField,
    height: optionalNumericField,
    siteLength: optionalNumericField,
    siteWidth: optionalNumericField,
    siteHeight: optionalNumericField,
    backLegFeet: optionalNumericField,
    midLegFeet: optionalNumericField,
    frontLegFeet: optionalNumericField
  })
  .refine((o) => Object.values(o).some((v) => v !== undefined), {
    message: 'At least one field is required'
  });

