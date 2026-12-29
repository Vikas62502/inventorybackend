import type { Request, Response } from 'express';
import Redis from 'ioredis';
import zlib from 'zlib';
import { clusterBusEnabled, publishClusterMessage, onClusterMessage } from './clusterBus';

const CACHE_TTL_SECONDS = 600;
const MAX_CACHE_BYTES = 8_000_000;
const VERSION_PREFIX = 'quotation:list-cache:version:';
const VERSION_FRESH_MS = 250;
const MEMORY_LIMIT = 400;
const MEMORY_MAX_BYTES = Math.max(8, Number(process.env.LIST_CACHE_MEMORY_MB || 96)) * 1024 * 1024;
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

type MemoryEntry = { expiresAt: number; payload: string; gzip?: Buffer; bytes: number };

const memory = new Map<string, MemoryEntry>();
let memoryBytes = 0;
const stats = { hits: 0, misses: 0 };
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

let redisConnecting: Promise<void> | null = null;

export async function withRedis<T>(task: (client: Redis) => Promise<T>): Promise<T | null> {
  const client = getRedis();
  if (!client) return null;
  try {
    if (!redisConnecting && (client.status === 'wait' || client.status === 'end')) {
      redisConnecting = client.connect().finally(() => {
        redisConnecting = null;
      });
    }
    if (redisConnecting) await redisConnecting;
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

function forgetMemory(key: string): void {
  const entry = memory.get(key);
  if (!entry) return;
  memoryBytes -= entry.bytes;
  memory.delete(key);
}

function rememberMemory(key: string, payload: string): MemoryEntry {
  forgetMemory(key);
  const entry: MemoryEntry = { payload, expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000, bytes: payload.length * 2 };
  memory.set(key, entry);
  memoryBytes += entry.bytes;
  while (memory.size > 1 && (memory.size > MEMORY_LIMIT || memoryBytes > MEMORY_MAX_BYTES)) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    forgetMemory(oldest);
  }
  if (payload.length >= 1024) {
    // Compress once so later hits skip both JSON work and gzip.
    zlib.gzip(payload, { level: 5 }, (error, compressed) => {
      if (error || memory.get(key) !== entry) return;
      entry.gzip = compressed;
      entry.bytes += compressed.length;
      memoryBytes += compressed.length;
    });
  }
  return entry;
}

function readMemory(key: string): MemoryEntry | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    forgetMemory(key);
    return null;
  }
  // Refresh LRU position.
  memory.delete(key);
  memory.set(key, hit);
  return hit;
}

export function listCacheStats() {
  return { ...stats, entries: memory.size, memoryBytes };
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
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    wait,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, FLIGHT_WAIT_MS);
    })
  ]);
  if (timer) clearTimeout(timer);
}

function sendCachedPayload(req: Request, res: Response, entry: MemoryEntry, source: 'memory' | 'redis'): boolean {
  stats.hits += 1;
  res.setHeader('X-List-Cache', source);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const wantsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
  if (wantsGzip && entry.gzip) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.send(entry.gzip);
  } else if (wantsGzip && entry.payload.length >= 1024) {
    zlib.gzip(entry.payload, { level: 5 }, (error, compressed) => {
      if (res.headersSent) return;
      if (error) {
        res.send(entry.payload);
        return;
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.send(compressed);
    });
  } else {
    res.send(entry.payload);
  }
  return true;
}

export async function sendCachedList(req: Request, res: Response, scope: string): Promise<boolean> {
  const version = await cacheVersion(listCacheFamily(scope));
  const key = cacheKey(req, scope, version);
  const local = readMemory(key);
  if (local) return sendCachedPayload(req, res, local, 'memory');

  const remote = await withRedis((client) => client.get(key));
  if (!remote) {
    stats.misses += 1;
    return false;
  }
  return sendCachedPayload(req, res, rememberMemory(key, remote), 'redis');
}

export function rememberListResponse(
  req: Request,
  res: Response,
  scope: string,
  onStored?: () => void,
  flightKey?: string
): void {
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode < 400) {
      void (async () => {
        try {
          const payload = JSON.stringify(body);
          if (payload.length > MAX_CACHE_BYTES) return;
          // Store under the version seen when the read started, so a write that
          // landed mid-read cannot be hidden behind stale data.
          const key = flightKey || cacheKey(req, scope, await cacheVersion(listCacheFamily(scope)));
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
      forgetMemory(key);
    }
  }
}

function bumpLocalVersions(families: string[]): void {
  for (const family of families) {
    const nextMemory = memoryVersion(family) + 1;
    memoryVersions.set(family, nextMemory);
    cachedVersions.set(family, { value: String(nextMemory), at: Date.now() });
    dropFamilyMemory(family);
  }
}

onClusterMessage('cache:bump', (families) => {
  if (!Array.isArray(families)) return;
  bumpLocalVersions(families.map(String));
  for (const family of families) cachedVersions.delete(String(family));
});

export async function bumpListCacheVersion(families: string[] = QUOTATION_FAMILIES): Promise<void> {
  const unique = Array.from(new Set(families.filter(Boolean)));
  bumpLocalVersions(unique);
  await withRedis(async (client) => {
    const pipeline = client.pipeline();
    for (const family of unique) pipeline.incr(`${VERSION_PREFIX}${family}`);
    const results = (await pipeline.exec()) || [];
    results.forEach(([error, next], index) => {
      if (!error && next != null) cachedVersions.set(unique[index], { value: String(next), at: Date.now() });
    });
    return unique.length;
  });
  if (clusterBusEnabled()) publishClusterMessage('cache:bump', unique);
}

export function listCacheFamiliesToBump(method: string, path: string): string[] {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return [];
  const clean = String(path || '').split('?')[0];
  if (!clean.startsWith('/api/')) return [];
  if (clean.startsWith('/api/auth')) return [];
  if (clean.startsWith('/api/inventory-auth')) return [];
  if (clean.startsWith('/api/webhooks/')) return [];
  if (clean.startsWith('/api/location')) return [];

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
