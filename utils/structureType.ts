/**
 * Structure types:
 * - Mono rail (alias Mono Rail / Mono Real) — priced like GI Structure
 * - HDGI Structure (hot-dip) — priced like GI Structure; PDF omits kW on Leg-72*72
 */

export const MONO_REAL_STRUCTURE = 'Mono rail';
export const GI_STRUCTURE = 'GI Structure';
export const HDGI_STRUCTURE = 'HDGI Structure';

/** Dropped from catalog defaults / UI (legacy quotations may still store them). */
export const REMOVED_STRUCTURE_TYPES = ['Aluminum Structure', 'MS Structure'] as const;

const key = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

export const isMonoRealStructure = (value: unknown): boolean => {
  const k = key(value);
  return k === 'monoreal' || k === 'monorail';
};

export const isHdgiStructure = (value: unknown): boolean => {
  const k = key(value);
  return k === 'hdgistructure' || k === 'hdgi' || k === 'hotdipstructure' || k === 'hotdip';
};

/** True when validation should accept the type even if missing from stored catalog. */
export const isAllowedExtraStructureType = (value: unknown): boolean =>
  isMonoRealStructure(value) || isHdgiStructure(value);

export const isRemovedStructureType = (value: unknown): boolean => {
  const k = key(value);
  return (
    k === 'msstructure' ||
    k === 'ms' ||
    k === 'aluminumstructure' ||
    k === 'aluminiumstructure' ||
    k === 'aluminum' ||
    k === 'aluminium'
  );
};

/** Aliases map to the canonical label; everything else is returned verbatim. */
export const normalizeStructureType = <T>(value: T): T | string => {
  if (isMonoRealStructure(value)) return MONO_REAL_STRUCTURE;
  if (isHdgiStructure(value)) return HDGI_STRUCTURE;
  return value;
};

type StructurePriceRow = { type?: unknown; size?: unknown; price?: unknown; [k: string]: unknown };

const cloneGiRowsAs = (
  out: StructurePriceRow[],
  rows: StructurePriceRow[],
  targetType: string,
  isTarget: (value: unknown) => boolean
): void => {
  const sizeKey = (size: unknown) => key(size);
  const existing = new Set(
    out.filter((r) => r && isTarget(r.type)).map((r) => sizeKey(r.size))
  );
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (String(row.type ?? '').trim() !== GI_STRUCTURE) continue;
    if (existing.has(sizeKey(row.size))) continue;
    out.push({ ...row, type: targetType });
    existing.add(sizeKey(row.size));
  }
};

/**
 * Pricing `structures[]`:
 * - Drop Aluminum / MS rows from the published matrix
 * - Ensure Mono rail + HDGI rows exist for every GI size (same price)
 */
export const withMonoRealPricingRows = (rows: unknown): unknown => {
  if (!Array.isArray(rows)) return rows;
  const filtered = (rows as StructurePriceRow[]).filter(
    (row) => !(row && typeof row === 'object' && isRemovedStructureType(row.type))
  );
  const out = filtered.map((row) => {
    if (!row || typeof row !== 'object') return row;
    if (isMonoRealStructure(row.type)) return { ...row, type: MONO_REAL_STRUCTURE };
    if (isHdgiStructure(row.type)) return { ...row, type: HDGI_STRUCTURE };
    return row;
  }) as StructurePriceRow[];

  cloneGiRowsAs(out, filtered, MONO_REAL_STRUCTURE, isMonoRealStructure);
  cloneGiRowsAs(out, filtered, HDGI_STRUCTURE, isHdgiStructure);
  return out;
};
