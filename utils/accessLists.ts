import { Request } from 'express';
import { col, fn, where as sqlWhere } from 'sequelize';
import { AccountManager, User } from '../models';
import { Dealer, Visitor } from '../models/index-quotation';
import { ensureDealerRowForAssignment, type QuotationAssignable } from './assignableQuotation';
import { canAccessSection, normalizeAccess, resolveAccess, type AccessKey } from './userAccess';

/**
 * §DF — dealerIds from dealerIds[], repeated dealerIds, JSON string, CSV, or aliases.
 * A JSON array string must become ids, never one lookup token.
 */
export const asDealerIdList = (value: unknown): string[] => {
  const flatten = (raw: unknown): string[] => {
    if (raw == null || raw === '') return [];
    if (Array.isArray(raw)) return raw.flatMap(flatten);
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return [];
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        try {
          return flatten(JSON.parse(trimmed));
        } catch {
          /* fall through */
        }
      }
      if (trimmed.includes(',')) return trimmed.split(',').flatMap(flatten);
      return [trimmed];
    }
    if (typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      if (obj.id != null) return flatten(obj.id);
      if (obj.dealerId != null) return flatten(obj.dealerId);
      const values = Object.values(obj);
      if (
        values.length &&
        values.every((v) => v == null || typeof v === 'string' || typeof v === 'number' || Array.isArray(v))
      ) {
        return values.flatMap(flatten);
      }
    }
    return [String(raw).trim()].filter(Boolean);
  };
  return Array.from(new Set(flatten(value).map((s) => String(s).trim()).filter(Boolean)));
};

/** Collect dealer ids from multipart / JSON body aliases. */
export const dealerIdsFromBody = (body: Record<string, unknown> | null | undefined): string[] => {
  const b = body || {};
  return Array.from(
    new Set([
      ...asDealerIdList(b.dealerIds),
      ...asDealerIdList(b['dealerIds[]']),
      ...asDealerIdList(b.dealer_ids),
      ...asDealerIdList(b.dealerId)
    ])
  );
};

export type ListUserLike = {
  id?: string;
  role?: string | null;
  access?: unknown;
  permissions?: unknown;
  username?: string | null;
  isActive?: boolean | null;
};

/** Parse `?access=quotation` / `?access=visitor` (comma-separated takes the first known key). */
export const parseAccessQuery = (raw: unknown): AccessKey | null => {
  const first = String(raw || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!first) return null;
  const keys = normalizeAccess([first]);
  return keys[0] || null;
};

export const parseAccessQueryFromReq = (req: Request): AccessKey | null =>
  parseAccessQuery(req.query.access ?? req.query.accessKey);

export const includeAccessUsersFromReq = (req: Request): boolean => {
  const raw = String(req.query.includeAccessUsers ?? req.query.include_access_users ?? '')
    .trim()
    .toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
};

/**
 * Directory / dropdown eligibility from Admin access checkboxes.
 * Empty access falls back to legacy role defaults (dealer → quotation, visitor → visitor).
 */
export const hasListAccess = (user: ListUserLike, key: AccessKey, opts?: { allowInactive?: boolean }): boolean => {
  if (!opts?.allowInactive && user.isActive === false) return false;
  return canAccessSection(
    {
      role: user.role,
      access: user.access,
      permissions: user.permissions,
      username: user.username
    },
    key
  );
};

export const filterByListAccess = <T extends ListUserLike>(
  rows: T[],
  key: AccessKey | null,
  opts?: { allowInactive?: boolean }
): T[] => {
  if (!key) return rows;
  return rows.filter((row) => hasListAccess(row, key, opts));
};

export const paginateRows = <T>(rows: T[], page: number, limit: number) => {
  const safePage = Math.max(1, page);
  const safeLimit = Math.max(1, limit);
  const offset = (safePage - 1) * safeLimit;
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / safeLimit) || 1);
  return {
    rows: rows.slice(offset, offset + safeLimit),
    total,
    page: safePage,
    limit: safeLimit,
    totalPages,
    hasNext: safePage < totalPages,
    hasPrev: safePage > 1
  };
};

export type QuotationDealerCheck = {
  dealers: Dealer[];
  missing: string[];
  ineligible: string[];
};

/** isActive null/undefined counts as active; only explicit false is inactive. */
const isAssignableActive = (row: { isActive?: unknown; is_active?: unknown } | null): boolean => {
  if (!row) return false;
  const flag = row.isActive !== undefined ? row.isActive : row.is_active;
  if (flag === false || flag === 0 || flag === 'false' || flag === '0') return false;
  return true;
};

const dealerIdCandidates = (token: string): string[] => {
  const raw = String(token || '').trim();
  if (!raw) return [];
  const stripped = raw.replace(/^dealer_/i, '');
  const prefixed = /^dealer_/i.test(raw) ? raw : `dealer_${stripped || raw}`;
  return Array.from(new Set([raw, stripped, prefixed].filter(Boolean)));
};

type FoundAssignable = {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  isActive: boolean;
  role: string;
  access: unknown;
  permissions: unknown;
  emailVerified?: boolean;
};

const profileFromRow = (row: any, fallbackRole: string): FoundAssignable => ({
  id: String(row.id),
  username: String(row.username || ''),
  firstName: String(row.firstName || row.name || row.username || ''),
  lastName: String(row.lastName || ''),
  email: String(row.email || ''),
  mobile: String(row.mobile || ''),
  isActive: isAssignableActive(row),
  role: String(row.role || fallbackRole),
  access: row.access,
  permissions: row.permissions,
  emailVerified: row.emailVerified
});

/** One query for all candidate ids, returned in the caller's priority order. */
const rowsInIdOrder = async <T extends { id: any }>(model: any, ids: string[]): Promise<T[]> => {
  if (!ids.length) return [];
  const rows = (await model.findAll({ where: { id: ids } })) as T[];
  const byId = new Map(rows.map((row) => [String(row.id), row]));
  return ids.map((id) => byId.get(id)).filter((row): row is T => Boolean(row));
};

const findByIds = async (ids: string[], skipDealers = false): Promise<FoundAssignable | null> => {
  if (!skipDealers) {
    const [dealer] = await rowsInIdOrder<any>(Dealer, ids);
    if (dealer) return profileFromRow(dealer, 'dealer');
  }
  const [visitor] = await rowsInIdOrder<any>(Visitor, ids);
  if (visitor) return profileFromRow(visitor, 'visitor');
  const [ops] = await rowsInIdOrder<any>(AccountManager, ids);
  if (ops) return profileFromRow(ops, ops.role || 'account-management');
  const users = await rowsInIdOrder<any>(User, ids).catch(() => []);
  for (const user of users) {
    const byName = await findByUsername(String(user.username || ''));
    if (byName) return byName;
  }
  return null;
};

const usernameEquals = (username: string) =>
  sqlWhere(fn('lower', col('username')), username.trim().toLowerCase());

const findByUsername = async (username: string): Promise<FoundAssignable | null> => {
  const name = String(username || '').trim();
  if (!name) return null;
  const where = usernameEquals(name);
  const dealer = await Dealer.findOne({ where });
  if (dealer) return profileFromRow(dealer, 'dealer');
  const visitor = await Visitor.findOne({ where });
  if (visitor) return profileFromRow(visitor, 'visitor');
  const ops = await AccountManager.findOne({ where });
  if (ops) return profileFromRow(ops, ops.role || 'account-management');
  const user = await User.findOne({ where }).catch(() => null);
  if (user && String(user.username || '').trim().toLowerCase() !== name.toLowerCase()) {
    return findByUsername(String(user.username || ''));
  }
  if (user) {
    const mappedName = String(user.username || '').trim();
    if (mappedName) {
      const mappedWhere = usernameEquals(mappedName);
      const mappedDealer = await Dealer.findOne({ where: mappedWhere });
      if (mappedDealer) return profileFromRow(mappedDealer, 'dealer');
      const mappedVisitor = await Visitor.findOne({ where: mappedWhere });
      if (mappedVisitor) return profileFromRow(mappedVisitor, 'visitor');
      const mappedOps = await AccountManager.findOne({ where: mappedWhere });
      if (mappedOps) return profileFromRow(mappedOps, mappedOps.role || 'account-management');
    }
  }
  return null;
};

const hasQuotationAccess = (row: FoundAssignable): boolean =>
  canAccessSection(
    {
      role: row.role,
      access: row.access,
      permissions: row.permissions,
      username: row.username
    },
    'quotation'
  );

/**
 * Resolve dealer_<uuid>, bare UUID, users.id, and username.
 * Accepts quotation-access dealers, visitors, and ops. isActive null = active.
 * Materializes a dealers row for the calling-queue FK.
 */
export const loadQuotationEligibleDealers = async (ids: string[]): Promise<QuotationDealerCheck> => {
  const unique = asDealerIdList(ids);
  if (!unique.length) return { dealers: [], missing: [], ineligible: [] };

  const missing: string[] = [];
  const ineligible: string[] = [];
  const profiles: QuotationAssignable[] = [];
  const seen = new Set<string>();

  const candidatesByToken = new Map(unique.map((token) => [token, dealerIdCandidates(token)]));
  const allCandidates = Array.from(new Set(Array.from(candidatesByToken.values()).flat()));
  const knownDealers = new Map(
    (await rowsInIdOrder<any>(Dealer, allCandidates)).map((row) => [String(row.id), row])
  );

  for (const token of unique) {
    const candidates = candidatesByToken.get(token) || [];
    const knownId = candidates.find((id) => knownDealers.has(id));
    const found = knownId
      ? profileFromRow(knownDealers.get(knownId), 'dealer')
      : (await findByIds(candidates, true)) || (await findByUsername(token));
    if (!found || !found.isActive) {
      missing.push(token);
      continue;
    }
    if (!hasQuotationAccess(found)) {
      ineligible.push(token);
      continue;
    }
    if (seen.has(found.id)) continue;
    seen.add(found.id);
    const access = resolveAccess({
      role: found.role,
      access: found.access,
      permissions: found.permissions,
      username: found.username
    });
    profiles.push({
      id: found.id,
      username: found.username,
      firstName: found.firstName,
      lastName: found.lastName,
      email: found.email,
      mobile: found.mobile,
      isActive: true,
      role: found.role,
      access,
      permissions: access,
      fullName: `${found.firstName || ''} ${found.lastName || ''}`.trim(),
      emailVerified: found.emailVerified
    });
  }

  const dealers: Dealer[] = [];
  for (const profile of profiles) {
    dealers.push(await ensureDealerRowForAssignment(profile));
  }

  return { dealers, missing, ineligible };
};

export const quotationEligibilityHttpError = (check: QuotationDealerCheck) => {
  if (check.missing.length) {
    return {
      status: 400,
      body: {
        success: false,
        error: {
          code: 'VAL_001',
          message: `Dealer not found or inactive: ${check.missing[0]}`,
          details: check.missing.map((id) => ({ field: 'dealerIds', message: `Invalid dealer id: ${id}` }))
        }
      }
    };
  }
  if (check.ineligible.length) {
    return {
      status: 400,
      body: {
        success: false,
        error: {
          code: 'VAL_001',
          message: 'Dealer does not have Quotation access',
          details: check.ineligible.map((id) => ({
            field: 'dealerIds',
            message: `Dealer ${id} is missing access: quotation`
          }))
        }
      }
    };
  }
  return null;
};
