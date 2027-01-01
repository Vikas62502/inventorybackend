import { AccountManager } from '../models';
import { Dealer, Visitor } from '../models/index-quotation';

export type DealerRepresentative = {
  id: string;
  name: string;
  mobile: string;
  isActive: boolean;
};

export function normalizeRepresentativeIds(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string' && value.trim().startsWith('[')
      ? (() => {
          try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
      : [];
  return Array.from(
    new Set(
      raw
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
  );
}

export function normalizeSeniorRepresentativeId(value: unknown, representativeIds: string[]): string | null {
  const senior = String(value || '').trim();
  if (senior && representativeIds.includes(senior)) return senior;
  if (representativeIds.length === 1) return representativeIds[0];
  return null;
}

const personName = (row: { firstName?: string | null; lastName?: string | null; username?: string | null; id: string }): string =>
  `${row.firstName || ''} ${row.lastName || ''}`.trim() || row.username || row.id;

export async function findRepresentative(id: string): Promise<DealerRepresentative | null> {
  const key = String(id || '').trim();
  if (!key) return null;
  const dealer = await Dealer.findByPk(key, { attributes: ['id', 'firstName', 'lastName', 'username', 'mobile', 'isActive'] });
  if (dealer) {
    return {
      id: dealer.id,
      name: personName(dealer),
      mobile: dealer.mobile || '',
      isActive: dealer.isActive !== false
    };
  }
  const visitor = await Visitor.findByPk(key, { attributes: ['id', 'firstName', 'lastName', 'username', 'mobile', 'isActive'] });
  if (visitor) {
    return {
      id: visitor.id,
      name: personName(visitor),
      mobile: visitor.mobile || '',
      isActive: visitor.isActive !== false
    };
  }
  const ops = await AccountManager.findByPk(key, { attributes: ['id', 'firstName', 'lastName', 'username', 'mobile', 'isActive'] });
  if (!ops) return null;
  return {
    id: ops.id,
    name: personName(ops),
    mobile: ops.mobile || '',
    isActive: ops.isActive !== false
  };
}

export async function resolveSeniorRepresentative(dealer: {
  id: string;
  representativeIds?: unknown;
  seniorRepresentativeId?: unknown;
}): Promise<DealerRepresentative | null> {
  const representativeIds = normalizeRepresentativeIds(dealer.representativeIds).filter((id) => id !== dealer.id);
  const seniorId = normalizeSeniorRepresentativeId(dealer.seniorRepresentativeId, representativeIds);
  if (!seniorId) return null;
  const senior = await findRepresentative(seniorId);
  if (!senior || !senior.isActive) return null;
  return senior;
}

/** Active dealers keep their own mobile. Inactive dealers use the senior representative's mobile. */
export async function dueStatementWhatsAppTarget(dealer: {
  id: string;
  mobile?: string | null;
  isActive?: boolean | null;
  representativeIds?: unknown;
  seniorRepresentativeId?: unknown;
}): Promise<{ mobile: string | null; representative: DealerRepresentative | null; representativeMissing: boolean }> {
  if (dealer.isActive !== false) {
    return { mobile: dealer.mobile || null, representative: null, representativeMissing: false };
  }
  const representative = await resolveSeniorRepresentative(dealer);
  return {
    mobile: representative?.mobile || null,
    representative,
    representativeMissing: !representative
  };
}
