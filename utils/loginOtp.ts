import crypto from 'crypto';
import { Op } from 'sequelize';
import LoginOtp from '../models/LoginOtp';
import { sendSms, smsConfigured } from './otp/sms';
import { sendLoginOtpEmail } from './emails/loginOtpEmail';
import {
  findLoginAccounts,
  isKamleshLogin,
  normalizeLoginId,
  resolveOtpDestination,
  type LoginAccount
} from './loginIdentity';

const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_WAIT_MS = 45 * 1000;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export class LoginOtpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const otpSecret = () => process.env.JWT_SECRET || process.env.LOGIN_OTP_SECRET || 'login-otp';

const hashOtp = (otp: string) => crypto.createHmac('sha256', otpSecret()).update(otp).digest('hex');

const newOtp = () => String(crypto.randomInt(1000, 10000));

export async function sendLoginOtp(rawIdentifier: unknown): Promise<{
  channel: 'sms' | 'email';
  destination: string;
  expiresInSeconds: number;
}> {
  const identifier = normalizeLoginId(rawIdentifier);
  if (!identifier) throw new LoginOtpError(400, 'VAL_002', 'Enter username, email, or contact number');

  const matches = await findLoginAccounts(identifier);
  if (!matches.length) throw new LoginOtpError(404, 'AUTH_006', 'No account found for this username, email, or contact number');
  const accounts = matches.filter((item) => item.active);
  if (!accounts.length) throw new LoginOtpError(401, 'AUTH_005', matches[0].inactiveMessage);

  const account = accounts.find((item) => isKamleshLogin(identifier, item))
    || accounts.find((item) => resolveOtpDestination(identifier, item))
    || accounts[0];
  const destination = resolveOtpDestination(identifier, account);
  if (!destination) {
    throw new LoginOtpError(
      400,
      'AUTH_007',
      'This account has no email or contact number for OTP. Login with password.'
    );
  }
  if (destination.channel === 'sms' && !smsConfigured()) {
    throw new LoginOtpError(503, 'AUTH_012', 'OTP SMS is not configured on this server. Login with password.');
  }
  if (destination.channel === 'email' && !(process.env.EMAIL_USER && process.env.EMAIL_PASSWORD)) {
    throw new LoginOtpError(503, 'AUTH_013', 'OTP email is not configured on this server. Login with password.');
  }

  const accountFilter = accounts.map((item) => ({ accountType: item.kind, accountId: item.id }));
  const primary = accounts[0];
  const sinceHour = new Date(Date.now() - 60 * 60 * 1000);
  const recentCount = await LoginOtp.count({
    where: {
      accountType: primary.kind,
      accountId: primary.id,
      createdAt: { [Op.gte]: sinceHour }
    }
  });
  if (recentCount >= MAX_SENDS_PER_HOUR) {
    throw new LoginOtpError(429, 'AUTH_008', 'Too many OTP requests. Try again later.');
  }

  const latest = await LoginOtp.findOne({
    where: { accountType: primary.kind, accountId: primary.id },
    order: [['createdAt', 'DESC']]
  });
  if (latest && Date.now() - latest.createdAt.getTime() < RESEND_WAIT_MS) {
    throw new LoginOtpError(429, 'AUTH_009', 'Please wait before requesting another OTP.');
  }

  const otp = newOtp();
  await LoginOtp.update(
    { consumedAt: new Date() },
    {
      where: {
        [Op.or]: accountFilter,
        consumedAt: null
      }
    }
  );
  const savedRows = await Promise.all(accounts.map((item) => LoginOtp.create({
    accountType: item.kind,
    accountId: item.id,
    otpHash: hashOtp(otp),
    channel: destination.channel,
    destinationMasked: destination.masked,
    attempts: 0,
    expiresAt: new Date(Date.now() + OTP_TTL_MS)
  })));

  try {
    const kamlesh = accounts.some((item) => isKamleshLogin(identifier, item));
    if (destination.channel === 'sms') {
      await sendSms(destination.to, kamlesh ? 'admin login' : 'login', otp, '2FA_AUTH');
    } else {
      await sendLoginOtpEmail(destination.to, otp);
    }
  } catch (error) {
    await Promise.all(savedRows.map((row) => row.destroy()));
    const message = error instanceof Error ? error.message : 'Could not send OTP';
    throw new LoginOtpError(503, 'AUTH_014', message);
  }

  return {
    channel: destination.channel,
    destination: destination.masked,
    expiresInSeconds: Math.round(OTP_TTL_MS / 1000)
  };
}

export async function verifyLoginOtp(rawIdentifier: unknown, rawOtp: unknown): Promise<LoginAccount> {
  const identifier = normalizeLoginId(rawIdentifier);
  const otp = String(rawOtp ?? '').trim();
  if (!identifier || !/^\d{4}$/.test(otp)) {
    throw new LoginOtpError(400, 'VAL_002', 'Enter the 4-digit OTP');
  }

  const matches = await findLoginAccounts(identifier);
  if (!matches.length) throw new LoginOtpError(401, 'AUTH_001', 'Invalid OTP');
  const accounts = matches.filter((item) => item.active);
  if (!accounts.length) throw new LoginOtpError(401, 'AUTH_005', matches[0].inactiveMessage);

  const accountFilter = accounts.map((item) => ({ accountType: item.kind, accountId: item.id }));
  const row = await LoginOtp.findOne({
    where: {
      [Op.or]: accountFilter,
      consumedAt: null
    },
    order: [['createdAt', 'DESC']]
  });
  if (!row || row.expiresAt.getTime() < Date.now()) {
    throw new LoginOtpError(401, 'AUTH_010', 'OTP expired. Request a new OTP.');
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    await LoginOtp.update(
      { consumedAt: new Date() },
      { where: { [Op.or]: accountFilter, consumedAt: null } }
    );
    throw new LoginOtpError(401, 'AUTH_011', 'Too many incorrect OTP attempts. Request a new OTP.');
  }

  const otpMatches = row.otpHash === hashOtp(otp);
  if (!otpMatches) {
    const attempts = row.attempts + 1;
    await LoginOtp.update(
      {
        attempts,
        ...(attempts >= MAX_ATTEMPTS ? { consumedAt: new Date() } : {})
      },
      { where: { [Op.or]: accountFilter, otpHash: row.otpHash, consumedAt: null } }
    );
    throw new LoginOtpError(401, 'AUTH_001', 'Invalid OTP');
  }

  await LoginOtp.update(
    { consumedAt: new Date() },
    {
      where: {
        [Op.or]: accountFilter,
        otpHash: row.otpHash,
        consumedAt: null
      }
    }
  );
  return accounts[0];
}
