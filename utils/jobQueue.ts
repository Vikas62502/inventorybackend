import { randomUUID } from 'crypto';
import logger from '../config/logger';
import { withRedis } from './redisListCache';

/**
 * Background job queue. Jobs go to a Redis list when Redis is up, otherwise to
 * an in-process queue. A fixed number of workers keeps heavy work (PDF, email)
 * from piling onto the API.
 */
type Job = { id: string; name: string; payload: unknown; attempts: number; maxAttempts: number };
type Handler = (payload: any) => Promise<void>;

const NAMESPACE = `jobs:${process.env.NODE_ENV || 'development'}`;
const QUEUE_KEY = `${NAMESPACE}:queue`;
const DEAD_KEY = `${NAMESPACE}:dead`;
const CONCURRENCY = Math.max(1, Number(process.env.JOB_QUEUE_CONCURRENCY || 2));
const POLL_MS = 1000;

const handlers = new Map<string, Handler>();
const local: Job[] = [];
let active = 0;
let timer: NodeJS.Timeout | null = null;
let stopped = false;
const stats = { completed: 0, failed: 0 };

export function registerJob<T>(name: string, handler: (payload: T) => Promise<void>): void {
  handlers.set(name, handler as Handler);
}

async function push(job: Job): Promise<void> {
  const stored = await withRedis((client) => client.lpush(QUEUE_KEY, JSON.stringify(job)));
  if (stored == null) local.push(job);
}

async function take(): Promise<Job | null> {
  const next = local.shift();
  if (next) return next;
  const raw = await withRedis((client) => client.rpop(QUEUE_KEY));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Job;
  } catch {
    return null;
  }
}

async function run(job: Job): Promise<void> {
  const handler = handlers.get(job.name);
  if (!handler) {
    logger.error('Unknown background job', { name: job.name, id: job.id });
    return;
  }
  try {
    await handler(job.payload);
    stats.completed += 1;
  } catch (error) {
    job.attempts += 1;
    const message = error instanceof Error ? error.message : String(error);
    if (job.attempts < job.maxAttempts && !stopped) {
      setTimeout(() => void push(job).then(pump), 2000 * job.attempts).unref();
      return;
    }
    stats.failed += 1;
    logger.error('Background job failed', { name: job.name, id: job.id, error: message });
    await withRedis(async (client) => {
      await client.lpush(DEAD_KEY, JSON.stringify({ ...job, error: message }));
      await client.ltrim(DEAD_KEY, 0, 199);
      return true;
    });
  }
}

let pumping = false;
async function pump(): Promise<void> {
  if (pumping || stopped) return;
  pumping = true;
  try {
    while (!stopped && active < CONCURRENCY) {
      const job = await take();
      if (!job) break;
      active += 1;
      void run(job).finally(() => {
        active -= 1;
        void pump();
      });
    }
  } finally {
    pumping = false;
  }
}

export async function enqueueJob<T>(name: string, payload: T, maxAttempts = 1): Promise<string> {
  const job: Job = { id: randomUUID(), name, payload, attempts: 0, maxAttempts };
  await push(job);
  void pump();
  return job.id;
}

export function startJobQueue(): void {
  if (timer) return;
  stopped = false;
  timer = setInterval(() => void pump(), POLL_MS);
  timer.unref();
}

export async function stopJobQueue(timeoutMs = 1000): Promise<void> {
  stopped = true;
  if (timer) clearInterval(timer);
  timer = null;
  const until = Date.now() + timeoutMs;
  while (active > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
}

export function jobQueueStats() {
  return { ...stats, active, waitingLocal: local.length, concurrency: CONCURRENCY };
}
