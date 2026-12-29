import { createServer, Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { clusterBusEnabled, isClusterLeader, onClusterMessage, publishClusterMessage } from './clusterBus';

let io: SocketIOServer | null = null;

const normalizeOrigins = (origins: string[]): Set<string> => {
  return new Set(origins.map((origin) => origin.trim()).filter(Boolean));
};

export const attachRealtimeServer = (app: any, allowedOrigins: string[]): HttpServer => {
  const httpServer = createServer(app);
  const allowed = normalizeOrigins(allowedOrigins);

  io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
        if (!origin) return callback(null, true);
        if (allowed.has(origin)) return callback(null, true);
        return callback(new Error('Not allowed by CORS'));
      },
      credentials: true
    }
  });

  io.use((socket: Socket, next: (err?: Error) => void) => {
    const authToken = socket.handshake.auth?.token;
    const headerToken = socket.handshake.headers.authorization;
    const rawToken = typeof authToken === 'string'
      ? authToken
      : (typeof headerToken === 'string' ? headerToken : '');
    const token = rawToken.startsWith('Bearer ') ? rawToken.slice(7) : rawToken;

    if (!token) {
      socket.data.identity = null;
      next();
      return;
    }

    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      socket.data.identity = null;
      next();
      return;
    }

    try {
      const decoded = jwt.verify(token, jwtSecret) as { id?: string; role?: string };
      if (decoded?.id && decoded?.role) {
        socket.data.identity = { id: decoded.id, role: decoded.role };
      } else {
        socket.data.identity = null;
      }
    } catch {
      socket.data.identity = null;
    }
    next();
  });

  io.on('connection', (socket: Socket) => {
    const identity = socket.data.identity as { id: string; role: string } | null;
    if (identity) {
      socket.join(`user:${identity.id}`);
      socket.join(`role:${identity.role}`);
      socket.join('stream:backend');
    }

    socket.on('realtime:subscribe', (roomOrRooms: string | string[]) => {
      const rooms = typeof roomOrRooms === 'string' ? [roomOrRooms] : roomOrRooms;
      if (!Array.isArray(rooms)) return;

      const roomList = rooms.map((room) => (typeof room === 'string' ? room.trim() : '')).filter(Boolean);
      for (const room of roomList) {
        // Protect role/user scoped streams.
        if (room.startsWith('role:')) {
          if (identity && room === `role:${identity.role}`) socket.join(room);
          continue;
        }
        if (room.startsWith('user:')) {
          if (identity && room === `user:${identity.id}`) socket.join(room);
          continue;
        }
        // Generic backend streams require auth.
        if (room.startsWith('stream:') && !identity) continue;
        socket.join(room);
      }
    });

    socket.on('realtime:unsubscribe', (roomOrRooms: string | string[]) => {
      if (typeof roomOrRooms === 'string') {
        socket.leave(roomOrRooms);
        return;
      }
      if (Array.isArray(roomOrRooms)) {
        for (const room of roomOrRooms) {
          if (typeof room === 'string' && room.trim()) {
            socket.leave(room.trim());
          }
        }
      }
    });
  });

  return httpServer;
};

/** Disconnect sockets and stop the HTTP server from accepting connections. Resolves once closed. */
export const closeRealtimeServer = (httpServer: HttpServer): Promise<void> =>
  new Promise((resolve) => {
    const current = io;
    io = null;
    if (current) {
      // socket.io also closes the attached HTTP server.
      current.close(() => resolve());
    } else if (httpServer.listening) {
      httpServer.close(() => resolve());
    } else {
      resolve();
    }
    httpServer.closeIdleConnections?.();
  });

export const realtimeEvents = {
  backendMutation: 'backend:mutation',
  quotationUpdated: 'quotation:updated',
  quotationsUpdated: 'quotations:updated',
  dealerDirectoryUpdated: 'dealer:directory-updated',
  callingActionsUpdated: 'calling:actions-updated',
  callingUploadsUpdated: 'calling:uploads-updated',
  visitUpdated: 'visit:updated'
} as const;

/** §DQ — every authenticated screen subscribes to at least one of these. */
export const LIVE_UI_STREAM_ROOMS = ['stream:backend', 'stream:admin', 'stream:hr', 'stream:dealers'] as const;

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const AUTH_PATH =
  /\/(?:login|logout|refresh|forgot-password|reset-password|change-password)(?:\/|$)/;

/** POST /api/hr/dealers is a filtered list, same handler as GET. Emitting would refetch-loop. */
const HR_DEALER_SEARCH = /\/api\/hr\/dealers\/?$/;

export type LiveUiMutationPayload = {
  method: string;
  path: string;
  domain: string;
  statusCode: number;
  timestamp: string;
  actor?: { id?: string; role?: string; username?: string };
};

const cleanPath = (requestPath: string): string => requestPath.split('?')[0].toLowerCase();

/** Successful writes only. GET, login/auth, and failed responses stay quiet. */
export const shouldEmitLiveUi = (method: string, requestPath: string, statusCode: number): boolean => {
  if (!MUTATION_METHODS.has(String(method || '').toUpperCase())) return false;
  if (statusCode < 200 || statusCode >= 400) return false;
  const path = cleanPath(requestPath);
  if (!path.startsWith('/api/')) return false;
  if (AUTH_PATH.test(path)) return false;
  // GPS pings arrive constantly; the road map polls on its own.
  if (path.startsWith('/api/location')) return false;
  if (String(method).toUpperCase() === 'POST' && HR_DEALER_SEARCH.test(path)) return false;
  return true;
};

const isQuotationFamilyWrite = (path: string): boolean =>
  /\/quotations(\/|$)/.test(path) ||
  /file-login|file_login/.test(path) ||
  /pi-upload|pi-document/.test(path) ||
  /installation/.test(path) ||
  /office-outside|office_outside/.test(path) ||
  /payment/.test(path);

const isCallingUploadWrite = (path: string): boolean =>
  /sheet-sources\/(?:sync-all|.+\/sync|.+\/assign-created)/.test(path) ||
  /upload-csv/.test(path) ||
  /\/leads\/uploads(\/|$)/.test(path) ||
  /\/calling-uploads(\/|$)/.test(path) ||
  /\/uploads\/[^/]+/.test(path);

const isCallingActionWrite = (path: string): boolean =>
  /calling-queue|lead-queue|calling-actions|\/calling(\/|$)|\/leads\/demap/.test(path);

const isDirectoryWrite = (path: string): boolean => {
  if (isCallingUploadWrite(path) || isCallingActionWrite(path)) return false;
  if (/\/visits(\/|$)/.test(path)) return false;
  return (
    /^\/api\/users(\/|$)/.test(path) ||
    /^\/api\/visitors(\/|$)/.test(path) ||
    /^\/api\/dealer-requests(\/|$)/.test(path) ||
    /^\/api\/dealers(\/|$)/.test(path) ||
    /^\/api\/admin\/dealers(\/|$)/.test(path) ||
    /^\/api\/admin\/visitors(\/|$)/.test(path) ||
    /^\/api\/hr\/dealers(\/|$)/.test(path)
  );
};

const uploadReason = (path: string): string => {
  if (path.includes('sync-all')) return 'sheet_auto_sync';
  if (path.includes('assign-created')) return 'sheet_assign_created';
  if (path.includes('/sync')) return 'sheet_sync';
  if (path.includes('upload-csv')) return 'csv_upload';
  return 'upload_updated';
};

/** Event names a successful write should broadcast. Empty when the request must stay silent. */
export const liveUiEventsForMutation = (
  method: string,
  requestPath: string,
  statusCode: number
): string[] => {
  if (!shouldEmitLiveUi(method, requestPath, statusCode)) return [];
  const path = cleanPath(requestPath);
  const events: string[] = [realtimeEvents.backendMutation];
  if (isQuotationFamilyWrite(path)) {
    events.push(realtimeEvents.quotationUpdated, realtimeEvents.quotationsUpdated);
  }
  if (isDirectoryWrite(path)) events.push(realtimeEvents.dealerDirectoryUpdated);
  if (isCallingUploadWrite(path)) events.push(realtimeEvents.callingUploadsUpdated);
  else if (isCallingActionWrite(path)) events.push(realtimeEvents.callingActionsUpdated);
  return events;
};

/**
 * §DQ — after a successful POST/PUT/PATCH/DELETE, tell every open Admin, HR,
 * Accounts, quotation, and Calling screen to reload.
 */
export const emitLiveUiMutation = (payload: LiveUiMutationPayload): void => {
  const events = liveUiEventsForMutation(payload.method, payload.path, payload.statusCode);
  if (!events.length) return;

  const domainRoom = `stream:${payload.domain}`;
  const rooms = LIVE_UI_STREAM_ROOMS.includes(domainRoom as (typeof LIVE_UI_STREAM_ROOMS)[number])
    ? [...LIVE_UI_STREAM_ROOMS]
    : [...LIVE_UI_STREAM_ROOMS, domainRoom];
  const path = cleanPath(payload.path);

  for (const event of events) {
    let body: Record<string, unknown> = { ...payload };
    if (event === realtimeEvents.callingUploadsUpdated) {
      body = { ...body, reason: uploadReason(path), syncedAt: payload.timestamp };
    } else if (event === realtimeEvents.callingActionsUpdated) {
      body = { ...body, reason: 'mutation', actionAt: payload.timestamp };
    }
    emitRealtime(event, body, rooms);
  }
};

export const emitRealtime = (event: string, payload: unknown, room?: string | string[]): void => {
  if (clusterBusEnabled() && !isClusterLeader()) {
    publishClusterMessage('realtime', { event, payload, room });
    return;
  }
  emitLocal(event, payload, room);
};

onClusterMessage('realtime', (msg: { event: string; payload: unknown; room?: string | string[] }) => {
  if (isClusterLeader()) emitLocal(msg.event, msg.payload, msg.room);
});

const emitLocal = (event: string, payload: unknown, room?: string | string[]): void => {
  if (!io) return;
  if (!room) {
    io.emit(event, payload);
    return;
  }
  const rooms = (Array.isArray(room) ? room : [room])
    .map((r) => String(r || '').trim())
    .filter(Boolean);
  if (!rooms.length) {
    io.emit(event, payload);
    return;
  }
  // Socket.IO: chained .to() = union of rooms (HR ∪ dealers), not intersection.
  let target: ReturnType<SocketIOServer['to']> | SocketIOServer = io;
  for (const r of rooms) {
    target = target.to(r);
  }
  target.emit(event, payload);
};

/** HR Social Media + dealer calling queues (same event as CSV uploads). */
export const CALLING_UPLOADS_STREAM_ROOMS = ['stream:hr', 'stream:dealers'] as const;

/** Call Analytics live refresh (§AY) — dealers + HR. */
export const CALLING_ACTIONS_STREAM_ROOMS = ['stream:dealers', 'stream:hr'] as const;

export const emitCallingUploadsUpdated = (
  payload: Record<string, unknown>,
  rooms: readonly string[] = CALLING_UPLOADS_STREAM_ROOMS
): void => {
  emitRealtime(realtimeEvents.callingUploadsUpdated, payload, [...rooms]);
};

/** §AY — after dealer Current Lead Submit (and HR/admin outcome edits). */
export const emitCallingActionsUpdated = (payload: {
  reason?: string;
  dealerId?: string | null;
  leadId?: string | null;
  action?: string | null;
  actionAt?: string | null;
  [key: string]: unknown;
}): void => {
  const actionAt = payload.actionAt || new Date().toISOString();
  emitRealtime(
    realtimeEvents.callingActionsUpdated,
    {
      reason: payload.reason || 'dealer_action',
      dealerId: payload.dealerId || null,
      leadId: payload.leadId || null,
      action: payload.action || null,
      actionAt,
      ...payload
    },
    [...CALLING_ACTIONS_STREAM_ROOMS]
  );
  emitRealtime(
    realtimeEvents.backendMutation,
    {
      domain: 'dealer',
      path: '/dealers/me/calling-queue/action',
      reason: payload.reason || 'dealer_action',
      dealerId: payload.dealerId || null,
      leadId: payload.leadId || null,
      action: payload.action || null,
      actionAt
    },
    'stream:backend'
  );
};

export type SheetSyncSocketReason = 'sheet_sync' | 'sheet_auto_sync' | 'sheet_assign_created';

/** P0: emit after sheet sync/assign so SPA HR Social Media live-updates. */
export const emitSheetSyncUploadsUpdated = (opts: {
  reason: SheetSyncSocketReason;
  spreadsheetId: string;
  sourceId?: string | null;
  path?: string;
}): void => {
  const syncedAt = new Date().toISOString();
  const payload: Record<string, unknown> = {
    reason: opts.reason,
    spreadsheetId: opts.spreadsheetId,
    syncedAt
  };
  if (opts.sourceId) payload.sourceId = opts.sourceId;

  emitCallingUploadsUpdated(payload);

  const path =
    opts.path ||
    (opts.reason === 'sheet_auto_sync' ? '/hr/sheet-sources/sync-all' : '/hr/sheet-sources/sync');
  emitRealtime(
    realtimeEvents.backendMutation,
    {
      domain: 'hr',
      path,
      reason: opts.reason,
      syncedAt,
      ...(opts.sourceId ? { sourceId: opts.sourceId } : {})
    },
    'stream:backend'
  );
};
