import type { Request, Response } from 'express';
import Redis from 'ioredis';

const CACHE_TTL_SECONDS = 60;
const MAX_CACHE_BYTES = 8_000_000;
const VERSION_KEY = 'quotation:list-cache:version';
const VERSION_FRESH_MS = 250;
const MEMORY_LIMIT = 400;

type MemoryEntry = { expiresAt: number; payload: string };

const memory = new Map<string, MemoryEntry>();
let memoryVersion = 1;
let redis: Redis | null = null;
let redisRetryAt = 0;
let cachedVersion = '1';
let cachedVersionAt = 0;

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

async function cacheVersion(): Promise<string> {
  if (Date.now() - cachedVersionAt < VERSION_FRESH_MS) return cachedVersion;
  const remote = await withRedis((client) => client.get(VERSION_KEY));
  cachedVersion = remote || String(memoryVersion);
  cachedVersionAt = Date.now();
  return cachedVersion;
}

function cacheKey(req: Request, scope: string, version: string): string {
  return `quotation:list:${scope}:v${version}:${actorId(req)}:${req.originalUrl || req.url}`;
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
  const version = await cacheVersion();
  const key = cacheKey(req, scope, version);
  const local = readMemory(key);
  if (local) return sendCachedPayload(res, local, 'memory');

  const remote = await withRedis((client) => client.get(key));
  if (!remote) return false;
  rememberMemory(key, remote);
  return sendCachedPayload(res, remote, 'redis');
}

export function rememberListResponse(req: Request, res: Response, scope: string): void {
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode < 400) {
      void (async () => {
        try {
          const payload = JSON.stringify(body);
          if (payload.length > MAX_CACHE_BYTES) return;
          const version = await cacheVersion();
          const key = cacheKey(req, scope, version);
          rememberMemory(key, payload);
          await withRedis((client) => client.set(key, payload, 'EX', CACHE_TTL_SECONDS));
        } catch {
          // A cache write failure must not change the API response.
        }
      })();
    }
    return originalJson(body);
  }) as Response['json'];
}

export async function bumpListCacheVersion(): Promise<void> {
  memoryVersion += 1;
  memory.clear();
  cachedVersion = String(memoryVersion);
  cachedVersionAt = Date.now();
  await withRedis(async (client) => {
    const next = await client.incr(VERSION_KEY);
    cachedVersion = String(next);
    cachedVersionAt = Date.now();
    return next;
  });
}

export function isListCacheMutation(method: string, path: string): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  const clean = String(path || '').split('?')[0];
  if (!clean.startsWith('/api/')) return false;
  if (clean.startsWith('/api/auth')) return false;
  if (clean.startsWith('/api/inventory-auth')) return false;
  if (clean.startsWith('/api/webhooks/')) return false;
  return true;
}
