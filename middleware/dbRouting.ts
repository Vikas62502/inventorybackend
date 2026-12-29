import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { consistencyFor, dbContext, noteWrite, readReplicas } from '../config/dataTopology';
import { onClusterMessage, publishClusterMessage } from '../utils/clusterBus';

const enabled = readReplicas().length > 0;

if (enabled) onClusterMessage('db:write', (actor: string) => noteWrite(String(actor)));

/** Tags each request with its CAP consistency mode for read-replica routing. */
export function dbRouting(req: Request, res: Response, next: NextFunction): void {
  if (!enabled) {
    next();
    return;
  }
  const auth = String(req.headers.authorization || '');
  const actor = auth ? crypto.createHash('sha1').update(auth).digest('hex') : '';
  const path = req.originalUrl || req.url;
  const mode = consistencyFor(req.method, path);
  if (
    req.method !== 'GET' &&
    req.method !== 'HEAD' &&
    req.method !== 'OPTIONS' &&
    actor &&
    !path.startsWith('/api/location')
  ) {
    const mark = () => {
      noteWrite(actor);
      publishClusterMessage('db:write', actor);
    };
    mark();
    res.on('finish', mark);
  }
  dbContext.run({ mode, actor }, next);
}
