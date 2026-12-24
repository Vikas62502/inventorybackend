import type { NextFunction, Request, Response } from 'express';
import { hasListCacheActor, rememberListResponse, sendCachedList } from '../utils/redisListCache';

const SKIP_PATH =
  /download|export|zip|stream|pdf|excel|recording|upload|webhook|calling-queue\/next|lead-queue\/next/i;

export async function redisGetCache(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    next();
    return;
  }
  const path = req.originalUrl || req.url || '';
  if (SKIP_PATH.test(path) || !hasListCacheActor(req)) {
    next();
    return;
  }
  const scope = path.split('?')[0] || 'get';
  if (await sendCachedList(req, res, scope)) return;
  rememberListResponse(req, res, scope);
  next();
}
