import { AsyncLocalStorage } from 'async_hooks';
import crypto from 'crypto';

/**
 * Database topology and CAP policy.
 *
 * CP (consistency): every write, transaction, login, payment, OTP and queue
 * allocation reads from the primary.
 * AP (availability): read-only list and report GETs may use a read replica.
 * If replicas are missing or unhealthy, reads fall back to the primary.
 */
export type DbEndpoint = { host: string; port: number; database?: string; username?: string; password?: string };

const splitList = (raw: string | undefined): string[] =>
  String(raw || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

export function parseEndpoint(raw: string, defaultPort = 5432): DbEndpoint {
  if (/^postgres(ql)?:\/\//i.test(raw)) {
    const url = new URL(raw);
    return {
      host: url.hostname,
      port: Number(url.port) || defaultPort,
      database: decodeURIComponent(url.pathname.replace(/^\//, '')) || undefined,
      username: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined
    };
  }
  const [host, port] = raw.split(':');
  return { host, port: Number(port) || defaultPort };
}

export const readReplicas = (): DbEndpoint[] =>
  process.env.NODE_ENV === 'test'
    ? []
    : splitList(process.env.DB_READ_HOSTS).map((v) => parseEndpoint(v, Number(process.env.DB_PORT) || 5432));

export const shardEndpoints = (): DbEndpoint[] =>
  process.env.NODE_ENV === 'test'
    ? []
    : splitList(process.env.DB_SHARD_URLS).map((v) => parseEndpoint(v, Number(process.env.DB_PORT) || 5432));

/** Paths that must always see the latest committed data. */
const STRONG_CONSISTENCY =
  /auth|login|otp|payment|installment|settle|leaser|ledger|bank|stock|inventory|serial|sales|calling-queue|lead-queue|next|users|unlock|approval/i;

const EVENTUAL_READS =
  /^\/api\/(quotations|customers|visits|visitors|config|notifications|location|installer|metering|baldev)(\/|$)/i;

export type ConsistencyMode = 'strong' | 'eventual';

export function consistencyFor(method: string, path: string): ConsistencyMode {
  if (method !== 'GET' && method !== 'HEAD') return 'strong';
  const clean = path.split('?')[0];
  if (STRONG_CONSISTENCY.test(clean)) return 'strong';
  return EVENTUAL_READS.test(clean) ? 'eventual' : 'strong';
}

type RequestContext = { mode: ConsistencyMode; actor: string };
export const dbContext = new AsyncLocalStorage<RequestContext>();

const READ_YOUR_WRITES_MS = Math.max(0, Number(process.env.DB_READ_YOUR_WRITES_MS || 10_000));
const recentWrites = new Map<string, number>();
let replicaDownUntil = 0;

export function noteWrite(actor: string): void {
  if (!actor) return;
  if (recentWrites.size > 10_000) recentWrites.clear();
  recentWrites.set(actor, Date.now());
}

export function markReplicaDown(): void {
  replicaDownUntil = Date.now() + 30_000;
}

export function shouldUsePrimary(): boolean {
  const ctx = dbContext.getStore();
  if (!ctx || ctx.mode !== 'eventual') return true;
  if (Date.now() < replicaDownUntil) return true;
  const wroteAt = ctx.actor ? recentWrites.get(ctx.actor) : undefined;
  return wroteAt !== undefined && Date.now() - wroteAt < READ_YOUR_WRITES_MS;
}

/** Sequelize replication option, or nothing when no replicas are configured. */
export function replicationOptions(host: string, port: number | string) {
  const replicas = readReplicas();
  return replicas.length ? { replication: { write: { host, port }, read: replicas } } : {};
}

/** Routes reads per the CAP policy and falls back to the primary if a replica fails. */
export function attachReplicaRouting(sequelize: any): void {
  if (!readReplicas().length) return;
  sequelize.addHook('beforePoolAcquire', (options: any) => {
    if (options.useMaster === undefined) options.useMaster = shouldUsePrimary();
  });
  const originalQuery = sequelize.query.bind(sequelize);
  sequelize.query = async (sql: any, options: any = {}) => {
    const ctx = dbContext.getStore();
    if (ctx && ctx.mode === 'eventual' && (options.transaction || (options.type && options.type !== 'SELECT'))) {
      // A GET that writes must read its own changes from the primary.
      ctx.mode = 'strong';
    }
    if (options.transaction || options.useMaster !== undefined || options.type !== 'SELECT' || shouldUsePrimary()) {
      return originalQuery(sql, options);
    }
    try {
      return await originalQuery(sql, { ...options, useMaster: false });
    } catch (error: any) {
      const name = String(error?.name || '');
      if (!/Connection|Timeout|AccessDenied|HostNot/i.test(name)) throw error;
      markReplicaDown();
      return originalQuery(sql, { ...options, useMaster: true });
    }
  };
}

/** Stable hash shard for a key. */
export function shardIndex(key: string, count: number): number {
  if (count <= 1) return 0;
  return crypto.createHash('md5').update(key).digest().readUInt32BE(0) % count;
}
