import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { withRedis } from '../utils/redisListCache';
import { onClusterMessage, publishClusterMessage } from '../utils/clusterBus';

type Bucket = { count: number; resetAt: number };

const memory = new Map<string, Bucket>();
const MAX_MEMORY_KEYS = 20_000;

const intEnv = (name: string, fallback: number): number => {
  const n = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const WINDOW_SECONDS = intEnv('LOGIN_RATE_LIMIT_WINDOW_SECONDS', 15 * 60);

function memoryHit(key: string, windowSeconds: number, delta = 1): Bucket {
  const now = Date.now();
  let bucket = memory.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (memory.size >= MAX_MEMORY_KEYS) {
      for (const [k, b] of memory) if (b.resetAt <= now) memory.delete(k);
      if (memory.size >= MAX_MEMORY_KEYS) memory.delete(memory.keys().next().value as string);
    }
    bucket = { count: 0, resetAt: now + windowSeconds * 1000 };
    memory.set(key, bucket);
  }
  bucket.count += delta;
  return bucket;
}

onClusterMessage('ratelimit:hit', (msg: { key: string; windowSeconds: number; delta: number }) => {
  memoryHit(msg.key, msg.windowSeconds, msg.delta);
});
onClusterMessage('ratelimit:reset', (key: string) => {
  memory.delete(key);
});

async function hit(key: string, windowSeconds: number): Promise<Bucket> {
  const remote = await withRedis(async (client) => {
    const results = await client.multi().incr(key).ttl(key).exec();
    const count = Number(results?.[0]?.[1] || 0);
    let ttl = Number(results?.[1]?.[1] || -1);
    if (ttl < 0) {
      await client.expire(key, windowSeconds);
      ttl = windowSeconds;
    }
    return { count, resetAt: Date.now() + ttl * 1000 };
  });
  if (remote) return remote;
  publishClusterMessage('ratelimit:hit', { key, windowSeconds, delta: 1 });
  return memoryHit(key, windowSeconds);
}

async function refund(key: string, windowSeconds: number): Promise<void> {
  const remote = await withRedis(async (client) => {
    const next = await client.decr(key);
    if (next <= 0) await client.del(key);
    return true;
  });
  if (remote) return;
  const bucket = memory.get(key);
  if (bucket && bucket.count > 0) {
    bucket.count -= 1;
    publishClusterMessage('ratelimit:hit', { key, windowSeconds, delta: -1 });
  }
}

async function reset(key: string): Promise<void> {
  memory.delete(key);
  publishClusterMessage('ratelimit:reset', key);
  await withRedis((client) => client.del(key));
}

const isPrivateAddress = (ip: string): boolean =>
  /^(::1|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|fc|fd)/i.test(ip);

const normalizeIp = (raw: string): string => raw.trim().replace(/^::ffff:/, '');

/**
 * Client address behind our own reverse proxy. Forwarded headers are only read
 * when the direct peer is a private/loopback proxy, and the right-most public
 * hop is used so a caller cannot spoof its way past the limit.
 */
export function clientIp(req: Request): string {
  const peer = normalizeIp(req.socket.remoteAddress || req.ip || 'unknown');
  if (!isPrivateAddress(peer)) return peer;
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map(normalizeIp)
    .filter(Boolean);
  for (let i = forwarded.length - 1; i >= 0; i--) {
    if (!isPrivateAddress(forwarded[i])) return forwarded[i];
  }
  const real = normalizeIp(String(req.headers['x-real-ip'] || ''));
  return real || forwarded[0] || peer;
}

const hash = (value: string): string => crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);

function accountKey(req: Request): string {
  const body = (req.body || {}) as Record<string, unknown>;
  const raw = String(body.username ?? body.email ?? body.mobile ?? '').trim().toLowerCase();
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  const normalized = /^[+\d\s()-]+$/.test(raw) && digits.length >= 10 ? digits.slice(-10) : raw;
  return hash(normalized);
}

type LimitOptions = {
  name: string;
  perAccount: number;
  perIp: number;
  windowSeconds?: number;
  /** Count only failed attempts and clear the account counter on success. */
  failuresOnly?: boolean;
};

export function createLoginRateLimit(options: LimitOptions) {
  const windowSeconds = options.windowSeconds ?? WINDOW_SECONDS;
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (process.env.LOGIN_RATE_LIMIT_DISABLED === 'true') {
      next();
      return;
    }
    try {
      const ip = clientIp(req);
      const account = accountKey(req);
      const ipKey = `ratelimit:${options.name}:ip:${hash(ip)}`;
      const acctKey = account ? `ratelimit:${options.name}:acct:${account}` : '';
      // A private address means we could not see the real client; do not lock out everyone.
      const useIp = !isPrivateAddress(ip);

      const [acctBucket, ipBucket] = await Promise.all([
        acctKey ? hit(acctKey, windowSeconds) : Promise.resolve(null),
        useIp ? hit(ipKey, windowSeconds) : Promise.resolve(null)
      ]);

      const blocked =
        acctBucket && acctBucket.count > options.perAccount
          ? acctBucket
          : ipBucket && ipBucket.count > options.perIp
            ? ipBucket
            : null;

      if (acctBucket) {
        res.setHeader('X-RateLimit-Limit', String(options.perAccount));
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.perAccount - acctBucket.count)));
      }

      if (blocked) {
        const retryAfter = Math.max(1, Math.ceil((blocked.resetAt - Date.now()) / 1000));
        const minutes = Math.ceil(retryAfter / 60);
        res.setHeader('Retry-After', String(retryAfter));
        res.status(429).json({
          success: false,
          error: {
            code: 'RATE_002',
            message: `Too many login attempts. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`
          }
        });
        return;
      }

      if (options.failuresOnly) {
        res.on('finish', () => {
          if (res.statusCode < 400) {
            if (acctKey) void reset(acctKey);
            if (useIp) void refund(ipKey, windowSeconds);
          } else if (res.statusCode >= 500) {
            // Server errors are not the caller's fault.
            if (acctKey) void refund(acctKey, windowSeconds);
            if (useIp) void refund(ipKey, windowSeconds);
          }
        });
      }
      next();
    } catch {
      next();
    }
  };
}

export const loginRateLimit = createLoginRateLimit({
  name: 'login',
  perAccount: intEnv('LOGIN_RATE_LIMIT_ACCOUNT', 10),
  perIp: intEnv('LOGIN_RATE_LIMIT_IP', 100),
  failuresOnly: true
});

export const loginOtpSendRateLimit = createLoginRateLimit({
  name: 'login-otp-send',
  perAccount: intEnv('LOGIN_OTP_SEND_LIMIT', 5),
  perIp: intEnv('LOGIN_OTP_SEND_IP_LIMIT', 60)
});

export const loginOtpVerifyRateLimit = createLoginRateLimit({
  name: 'login-otp-verify',
  perAccount: intEnv('LOGIN_OTP_VERIFY_LIMIT', 8),
  perIp: intEnv('LOGIN_RATE_LIMIT_IP', 100),
  failuresOnly: true
});

export const passwordResetRateLimit = createLoginRateLimit({
  name: 'password-reset',
  perAccount: intEnv('PASSWORD_RESET_LIMIT', 5),
  perIp: intEnv('PASSWORD_RESET_IP_LIMIT', 40)
});
