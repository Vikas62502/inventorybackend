import crypto from 'crypto';
import sequelize from '../config/database';

export const DEFAULT_DIVISIONS = ['Jaipur', 'Ajmer', 'Chomu'] as const;

export type DivisionAccess = 'none' | 'everyone' | 'selected';

export const normalizeDivisionName = (raw: unknown): string | null => {
  const name = String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!name || name.length > 64) return null;
  return name;
};

export const normalizeDivisionAccess = (raw: unknown): DivisionAccess => {
  const key = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (key === 'none' || key === 'no' || key === 'no_access') return 'none';
  if (key === 'selected' || key === 'select' || key === 'select_one' || key === 'one') return 'selected';
  return 'everyone';
};

export async function listDivisions(): Promise<string[]> {
  const [rows] = await sequelize.query(
    `SELECT name FROM divisions ORDER BY lower(name) ASC`
  );
  const names = (Array.isArray(rows) ? rows : [])
    .map((row) => normalizeDivisionName((row as { name?: unknown }).name))
    .filter((name): name is string => Boolean(name));
  return names.length ? names : [...DEFAULT_DIVISIONS];
}

export async function findDivision(raw: unknown): Promise<string | null> {
  const name = normalizeDivisionName(raw);
  if (!name) return null;
  const [rows] = await sequelize.query(
    `SELECT name FROM divisions WHERE lower(name) = lower(:name) LIMIT 1`,
    { replacements: { name } }
  );
  const found = Array.isArray(rows) && rows[0] ? normalizeDivisionName((rows[0] as { name?: unknown }).name) : null;
  return found;
}

export async function addDivision(raw: unknown): Promise<string> {
  const name = normalizeDivisionName(raw);
  if (!name) throw new Error('Division name is required');
  const existing = await findDivision(name);
  if (existing) return existing;
  await sequelize.query(
    `INSERT INTO divisions (id, name) VALUES (:id, :name)`,
    { replacements: { id: crypto.randomUUID(), name } }
  );
  return name;
}

export function divisionFieldsForApi(row: Record<string, unknown>): {
  divisionAccess: DivisionAccess;
  division_access: DivisionAccess;
  division: string | null;
} {
  const divisionAccess = normalizeDivisionAccess(row.divisionAccess ?? row.division_access);
  const division = normalizeDivisionName(row.officeLocation ?? row.office_location ?? row.division);
  return {
    divisionAccess,
    division_access: divisionAccess,
    division: divisionAccess === 'selected' ? division : division
  };
}
