import type { Request, Response } from 'express';
import Redis from 'ioredis';

const CACHE_TTL_SECONDS = 600;
const MAX_CACHE_BYTES = 8_000_000;
const VERSION_PREFIX = 'quotation:list-cache:version:';
const VERSION_FRESH_MS = 250;
const MEMORY_LIMIT = 400;
const FLIGHT_WAIT_MS = 20_000;

const QUOTATION_FAMILIES = [
  'admin',
  'quotations',
  'installer',
  'metering',
  'baldev',
  'visits',
  'visitors',
  'customers',
  'dealers',
  'account-management',
  'hr',
  'config'
];

type MemoryEntry = { expiresAt: number; payload: string };

const memory = new Map<string, MemoryEntry>();
const memoryVersions = new Map<string, number>();
const cachedVersions = new Map<string, { value: string; at: number }>();
const inflight = new Map<string, Promise<void>>();
let redis: Redis | null = null;
let redisRetryAt = 0;

function redisUrl(): string {
  return String(process.env.REDIS_URL || 'redis://127.0.0.1:6379').trim();
}

function getRedis(): Redis | null {
  if (process.env.REDIS_DISABLED === 'true') return null;
  if (Date.now() < redisRetryAt) return null;
  if (!redis) {
    redis = new Redis(redisUrl(), {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 700,
      retryStrategy: () => null
    });
    redis.on('error', () => {
      redisRetryAt = Date.now() + 5000;
    });
  }
  return redis;
}

async function withRedis<T>(task: (client: Redis) => Promise<T>): Promise<T | null> {
  const client = getRedis();
  if (!client) return null;
  try {
    if (client.status === 'wait' || client.status === 'end') await client.connect();
    return await task(client);
  } catch {
    redisRetryAt = Date.now() + 5000;
    return null;
  }
}

function actorId(req: Request): string {
  const anyReq = req as Request & {
    dealer?: { id?: string };
    user?: { id?: string };
    installer?: { id?: string };
    visitor?: { id?: string };
  };
  return String(
    anyReq.dealer?.id || anyReq.user?.id || anyReq.installer?.id || anyReq.visitor?.id || 'anon'
  );
}

export function hasListCacheActor(req: Request): boolean {
  return actorId(req) !== 'anon';
}

export function listCacheFamily(path: string): string {
  const clean = String(path || '').split('?')[0];
  const parts = clean.split('/').filter(Boolean);
  if (parts[0] === 'api') return parts[1] || 'api';
  return parts[0] || 'api';
}

function rememberMemory(key: string, payload: string): void {
  if (memory.size >= MEMORY_LIMIT) {
    const oldest = memory.keys().next().value;
    if (oldest) memory.delete(oldest);
  }
  memory.set(key, { payload, expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000 });
}

function readMemory(key: string): string | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    memory.delete(key);
    return null;
  }
  return hit.payload;
}

function memoryVersion(family: string): number {
  return memoryVersions.get(family) || 1;
}

async function cacheVersion(family: string): Promise<string> {
  const cached = cachedVersions.get(family);
  if (cached && Date.now() - cached.at < VERSION_FRESH_MS) return cached.value;
  const remote = await withRedis((client) => client.get(`${VERSION_PREFIX}${family}`));
  const value = remote || String(memoryVersion(family));
  cachedVersions.set(family, { value, at: Date.now() });
  return value;
}

function cacheKey(req: Request, scope: string, version: string): string {
  return `quotation:list:${scope}:v${version}:${actorId(req)}:${req.originalUrl || req.url}`;
}

export async function listCacheFlightKey(req: Request, scope: string): Promise<string> {
  const version = await cacheVersion(listCacheFamily(scope));
  return cacheKey(req, scope, version);
}

export function beginListCacheFlight(key: string): { wait: Promise<void> | null; release: () => void } {
  const existing = inflight.get(key);
  if (existing) {
    return { wait: existing, release: () => undefined };
  }
  let releaseWait: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    releaseWait = resolve;
  });
  inflight.set(key, pending);
  let released = false;
  return {
    wait: null,
    release: () => {
      if (released) return;
      released = true;
      inflight.delete(key);
      releaseWait();
    }
  };
}

export async function waitForListCacheFlight(wait: Promise<void>): Promise<void> {
  await Promise.race([
    wait,
    new Promise<void>((resolve) => {
      setTimeout(resolve, FLIGHT_WAIT_MS);
    })
  ]);
}

function sendCachedPayload(res: Response, raw: string, source: 'memory' | 'redis'): boolean {
  try {
    res.setHeader('X-List-Cache', source);
    res.json(JSON.parse(raw));
    return true;
  } catch {
    return false;
  }
}

export async function sendCachedList(req: Request, res: Response, scope: string): Promise<boolean> {
  const version = await cacheVersion(listCacheFamily(scope));
  const key = cacheKey(req, scope, version);
  const local = readMemory(key);
  if (local) return sendCachedPayload(res, local, 'memory');

  const remote = await withRedis((client) => client.get(key));
  if (!remote) return false;
  rememberMemory(key, remote);
  return sendCachedPayload(res, remote, 'redis');
}

export function rememberListResponse(
  req: Request,
  res: Response,
  scope: string,
  onStored?: () => void
): void {
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode < 400) {
      void (async () => {
        try {
          const payload = JSON.stringify(body);
          if (payload.length > MAX_CACHE_BYTES) return;
          const version = await cacheVersion(listCacheFamily(scope));
          const key = cacheKey(req, scope, version);
          rememberMemory(key, payload);
          await withRedis((client) => client.set(key, payload, 'EX', CACHE_TTL_SECONDS));
        } catch {
          // A cache write failure must not change the API response.
        } finally {
          onStored?.();
        }
      })();
    } else {
      onStored?.();
    }
    return originalJson(body);
  }) as Response['json'];
}

function dropFamilyMemory(family: string): void {
  const needle = `quotation:list:/api/${family}`;
  for (const key of memory.keys()) {
    if (key.startsWith(needle) || key.includes(`:/api/${family}/`) || key.includes(`:/api/${family}:`)) {
      memory.delete(key);
    }
  }
}

export async function bumpListCacheVersion(families: string[] = QUOTATION_FAMILIES): Promise<void> {
  const unique = Array.from(new Set(families.filter(Boolean)));
  for (const family of unique) {
    const nextMemory = memoryVersion(family) + 1;
    memoryVersions.set(family, nextMemory);
    cachedVersions.set(family, { value: String(nextMemory), at: Date.now() });
    dropFamilyMemory(family);
  }
  await withRedis(async (client) => {
    for (const family of unique) {
      const next = await client.incr(`${VERSION_PREFIX}${family}`);
      cachedVersions.set(family, { value: String(next), at: Date.now() });
    }
    return unique.length;
  });
}

export function listCacheFamiliesToBump(method: string, path: string): string[] {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return [];
  const clean = String(path || '').split('?')[0];
  if (!clean.startsWith('/api/')) return [];
  if (clean.startsWith('/api/auth')) return [];
  if (clean.startsWith('/api/inventory-auth')) return [];
  if (clean.startsWith('/api/webhooks/')) return [];

  const family = listCacheFamily(clean);
  const touchesQuotations =
    QUOTATION_FAMILIES.includes(family) ||
    /quotation|install|meter|visit|customer|dealer|calling|payment|baldev/i.test(clean);
  if (touchesQuotations) {
    return Array.from(new Set([...QUOTATION_FAMILIES, family]));
  }
  return [family];
}

export function isListCacheMutation(method: string, path: string): boolean {
  return listCacheFamiliesToBump(method, path).length > 0;
}
