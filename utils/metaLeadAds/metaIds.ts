/** Meta Graph object ids (leadgen, form, page) are decimal strings. */
export const META_NUMERIC_ID_PATTERN = /^\d{1,32}$/;

export const isMetaNumericId = (value: unknown): value is string =>
  typeof value === 'string' && META_NUMERIC_ID_PATTERN.test(value);
