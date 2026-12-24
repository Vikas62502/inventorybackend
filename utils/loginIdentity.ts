import { Op, col, fn, where, type Model, type ModelStatic } from 'sequelize';
import { Dealer, Visitor, InstallationTeam } from '../models/index-quotation';
import { AccountManager, User } from '../models';

export type LoginAccountKind = 'dealer' | 'visitor' | 'installation-team' | 'account-manager' | 'user';

export type LoginAccount = {
  kind: LoginAccountKind;
  id: string;
  username: string;
  password: string;
  email: string;
  mobile: string;
  active: boolean;
  inactiveMessage: string;
  record: Model;
};

const lower = (value: string) => value.trim().toLowerCase();

export const normalizeLoginId = (value: unknown): string => String(value ?? '').trim();

export const mobileKey = (value: string): string => {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length > 10) return digits.slice(-10);
  return digits;
};

const looksLikeEmail = (value: string) => value.includes('@');
const looksLikeMobile = (value: string) => mobileKey(value).length === 10 && /^[\d\s+\-()]+$/.test(value);

const usernameWhere = (identifier: string) => where(fn('LOWER', col('username')), lower(identifier));
const emailWhere = (identifier: string) => where(fn('LOWER', col('email')), lower(identifier));
const mobileWhere = (digits: string) =>
  where(fn('RIGHT', fn('REGEXP_REPLACE', col('mobile'), '[^0-9]', '', 'g'), 10), digits);

const matchRank = (identifier: string, username: string, email: string, mobile: string): number => {
  if (lower(username) === lower(identifier)) return 0;
  if (email && lower(email) === lower(identifier)) return 1;
  if (mobile && looksLikeMobile(identifier) && mobileKey(mobile) === mobileKey(identifier)) return 2;
  return 3;
};

async function findPeople<M extends Model>(model: ModelStatic<M>, identifier: string): Promise<M[]> {
  const clauses: unknown[] = [usernameWhere(identifier)];
  if (looksLikeEmail(identifier)) clauses.push(emailWhere(identifier));
  if (looksLikeMobile(identifier)) clauses.push(mobileWhere(mobileKey(identifier)));
  return model.findAll({ where: { [Op.or]: clauses as any } });
}

async function findUsernames<M extends Model>(model: ModelStatic<M>, identifier: string): Promise<M[]> {
  return model.findAll({ where: usernameWhere(identifier) });
}

const dealerAccount = (dealer: InstanceType<typeof Dealer>): LoginAccount => ({
  kind: 'dealer',
  id: dealer.id,
  username: dealer.username,
  password: dealer.password,
  email: dealer.email || '',
  mobile: dealer.mobile || '',
  active: dealer.isActive !== false,
  inactiveMessage: 'Account is pending approval. Please contact administrator.',
  record: dealer
});

const visitorAccount = (visitor: InstanceType<typeof Visitor>): LoginAccount => ({
  kind: 'visitor',
  id: visitor.id,
  username: visitor.username,
  password: visitor.password,
  email: visitor.email || '',
  mobile: visitor.mobile || '',
  active: visitor.isActive !== false,
  inactiveMessage: 'Account suspended',
  record: visitor
});

const installationAccount = (team: InstanceType<typeof InstallationTeam>): LoginAccount => ({
  kind: 'installation-team',
  id: team.id,
  username: team.username,
  password: team.password,
  email: '',
  mobile: '',
  active: team.isActive !== false,
  inactiveMessage: 'Account is inactive',
  record: team
});

const accountManagerAccount = (manager: InstanceType<typeof AccountManager>): LoginAccount => ({
  kind: 'account-manager',
  id: manager.id,
  username: manager.username,
  password: manager.password,
  email: manager.email || '',
  mobile: manager.mobile || '',
  active: manager.isActive !== false,
  inactiveMessage: 'Account is deactivated',
  record: manager
});

const userAccount = (user: InstanceType<typeof User>): LoginAccount => {
  const username = user.username || '';
  return {
    kind: 'user',
    id: user.id,
    username,
    password: user.password,
    email: looksLikeEmail(username) ? username : '',
    mobile: looksLikeMobile(username) ? mobileKey(username) : '',
    active: user.is_active !== false,
    inactiveMessage: 'Account is inactive',
    record: user
  };
};

const kindOrder: Record<LoginAccount['kind'], number> = {
  dealer: 0,
  visitor: 1,
  'installation-team': 2,
  'account-manager': 3,
  user: 4
};

export async function findLoginAccounts(rawIdentifier: unknown): Promise<LoginAccount[]> {
  const identifier = normalizeLoginId(rawIdentifier);
  if (!identifier) return [];

  const [dealers, visitors, teams, managers, users] = await Promise.all([
    findPeople(Dealer, identifier),
    findPeople(Visitor, identifier),
    findUsernames(InstallationTeam, identifier),
    findPeople(AccountManager, identifier),
    findUsernames(User, identifier)
  ]);

  const accounts = [
    ...dealers.map(dealerAccount),
    ...visitors.map(visitorAccount),
    ...teams.map(installationAccount),
    ...managers.map(accountManagerAccount),
    ...users.map(userAccount)
  ];

  return accounts.sort((left, right) => {
    const kindDiff = kindOrder[left.kind] - kindOrder[right.kind];
    if (kindDiff) return kindDiff;
    return matchRank(identifier, left.username, left.email, left.mobile)
      - matchRank(identifier, right.username, right.email, right.mobile);
  });
}

export async function findLoginAccount(rawIdentifier: unknown): Promise<LoginAccount | null> {
  const accounts = await findLoginAccounts(rawIdentifier);
  return accounts[0] || null;
}

export async function matchPasswordLoginAccount(
  rawIdentifier: unknown,
  password: string,
  compare: (plain: string, hash: string) => Promise<boolean>
): Promise<{ account: LoginAccount | null; inactive: LoginAccount | null }> {
  const accounts = await findLoginAccounts(rawIdentifier);
  let inactive: LoginAccount | null = null;
  for (const account of accounts) {
    if (!account.password) continue;
    const matches = await compare(password, account.password);
    if (!matches) continue;
    if (!account.active) {
      if (!inactive) inactive = account;
      continue;
    }
    return { account, inactive: null };
  }
  return { account: null, inactive };
}

export type OtpDestination = {
  channel: 'sms' | 'email';
  to: string;
  masked: string;
};

const maskMobile = (mobile: string) => {
  const digits = mobileKey(mobile);
  if (digits.length < 4) return 'your contact number';
  return `******${digits.slice(-4)}`;
};

const maskEmail = (email: string) => {
  const [name, domain] = email.split('@');
  if (!name || !domain) return 'your email';
  const visible = name.slice(0, 1);
  return `${visible}***@${domain}`;
};

/** Kamlesh Sir receives the login OTP only when the login belongs to him. */
export const KAMLESH_LOGIN_OTP_MOBILE = '9269666646';

const hasKamlesh = (value: unknown): boolean => String(value || '').toLowerCase().includes('kamlesh');

export function isKamleshLogin(identifier: string, account: LoginAccount): boolean {
  const typed = normalizeLoginId(identifier);
  if (mobileKey(typed) === KAMLESH_LOGIN_OTP_MOBILE || hasKamlesh(typed)) return true;
  if (mobileKey(account.mobile) === KAMLESH_LOGIN_OTP_MOBILE || mobileKey(account.username) === KAMLESH_LOGIN_OTP_MOBILE) {
    return true;
  }
  const record = account.record as {
    username?: unknown;
    email?: unknown;
    mobile?: unknown;
    firstName?: unknown;
    lastName?: unknown;
    name?: unknown;
  };
  return [account.username, account.email, account.mobile, record.username, record.email, record.mobile, record.firstName, record.lastName, record.name]
    .some(hasKamlesh);
}

/** Send OTP to the id the user typed when it is an email or contact, otherwise to the registered contact. */
export function resolveOtpDestination(identifier: string, account: LoginAccount): OtpDestination | null {
  if (isKamleshLogin(identifier, account)) {
    return {
      channel: 'sms',
      to: KAMLESH_LOGIN_OTP_MOBILE,
      masked: 'Kamlesh Sir'
    };
  }
  const typed = normalizeLoginId(identifier);
  const email = account.email.trim();
  const mobile = account.mobile.trim();

  if (looksLikeEmail(typed) && email && lower(email) === lower(typed)) {
    return { channel: 'email', to: email, masked: maskEmail(email) };
  }
  if (looksLikeMobile(typed) && mobile && mobileKey(mobile) === mobileKey(typed)) {
    return { channel: 'sms', to: mobileKey(mobile), masked: maskMobile(mobile) };
  }
  if (looksLikeEmail(typed) && looksLikeEmail(account.username) && lower(account.username) === lower(typed)) {
    return { channel: 'email', to: account.username, masked: maskEmail(account.username) };
  }
  if (looksLikeMobile(typed) && looksLikeMobile(account.username) && mobileKey(account.username) === mobileKey(typed)) {
    return { channel: 'sms', to: mobileKey(account.username), masked: maskMobile(account.username) };
  }
  if (mobileKey(mobile).length === 10) {
    return { channel: 'sms', to: mobileKey(mobile), masked: maskMobile(mobile) };
  }
  if (email && looksLikeEmail(email)) {
    return { channel: 'email', to: email, masked: maskEmail(email) };
  }
  return null;
}
