import type { NextFunction, Request, Response } from 'express';
import {
  beginListCacheFlight,
  hasListCacheActor,
  listCacheFlightKey,
  rememberListResponse,
  sendCachedList,
  waitForListCacheFlight
} from '../utils/redisListCache';

const SKIP_PATH =
  /download|export|zip|stream|pdf|excel|recording|upload|webhook|calling-queue\/next|lead-queue\/next/i;

export async function redisGetCache(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    next();
    return;
  }
  const path = req.originalUrl || req.url || '';
  if (SKIP_PATH.test(path) || path.startsWith('/api/location') || !hasListCacheActor(req)) {
    next();
    return;
  }
  const scope = path.split('?')[0] || 'get';
  if (await sendCachedList(req, res, scope)) return;

  const flightKey = await listCacheFlightKey(req, scope);
  const flight = beginListCacheFlight(flightKey);
  if (flight.wait) {
    await waitForListCacheFlight(flight.wait);
    if (await sendCachedList(req, res, scope)) return;
  }

  const release = flight.wait ? () => undefined : flight.release;
  rememberListResponse(req, res, scope, release, flightKey);
  res.on('close', release);
  next();
}
