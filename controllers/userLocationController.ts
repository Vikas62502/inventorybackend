import { Request, Response } from 'express';
import { QueryTypes } from 'sequelize';
import { allLocationStores, shardFor } from '../config/shards';
import { Dealer } from '../models/index-quotation';
import { logError } from '../utils/loggerHelper';

const MAX_POINTS_PER_REQUEST = 200;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NAME_TTL_MS = 10 * 60 * 1000;
const nameCache = new Map<string, { name: string; at: number }>();

function fail(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ success: false, error: { code, message } });
}

const istFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

function istYmd(date: Date): string {
  return istFormatter.format(date);
}

async function resolveUserName(req: Request): Promise<string> {
  const user = (req.user || {}) as { id?: string; username?: string; firstName?: string; lastName?: string; teamName?: string };
  const id = String(user.id || req.dealer?.id || '');
  const cached = nameCache.get(id);
  if (cached && Date.now() - cached.at < NAME_TTL_MS) return cached.name;
  let name = `${user.firstName || ''} ${user.lastName || ''}`.trim() || String(user.teamName || '').trim();
  if (!name && req.dealer?.id) {
    const dealer = await Dealer.findByPk(req.dealer.id, { attributes: ['firstName', 'lastName', 'username'] });
    if (dealer) name = `${dealer.firstName || ''} ${dealer.lastName || ''}`.trim() || dealer.username;
  }
  if (!name) name = String(user.username || req.dealer?.username || id);
  nameCache.set(id, { name, at: Date.now() });
  return name;
}

type IncomingPoint = { latitude?: unknown; longitude?: unknown; accuracy?: unknown; recordedAt?: unknown };

function cleanPoint(raw: IncomingPoint, now: number) {
  const latitude = Number(raw.latitude);
  const longitude = Number(raw.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  if (latitude === 0 && longitude === 0) return null;
  const accuracyNum = Number(raw.accuracy);
  const accuracy = Number.isFinite(accuracyNum) && accuracyNum >= 0 ? Math.min(accuracyNum, 100000) : null;
  let recorded = new Date(String(raw.recordedAt || ''));
  // Device clocks drift; keep points within the last 3 days and never in the future.
  if (Number.isNaN(recorded.getTime()) || recorded.getTime() > now + 5 * 60 * 1000 || recorded.getTime() < now - 3 * 86400000) {
    recorded = new Date(now);
  }
  return { latitude, longitude, accuracy, recordedAt: recorded };
}

/** POST /api/location/points — any logged-in user saves their own GPS points. */
export const saveMyLocationPoints = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.id || req.dealer?.id || '').trim();
    if (!userId) {
      fail(res, 401, 'AUTH_003', 'User not authenticated');
      return;
    }
    const rawPoints: IncomingPoint[] = Array.isArray(req.body?.points) ? req.body.points : [req.body || {}];
    const now = Date.now();
    const points = rawPoints
      .slice(0, MAX_POINTS_PER_REQUEST)
      .map((p) => cleanPoint(p || {}, now))
      .filter((p): p is NonNullable<ReturnType<typeof cleanPoint>> => Boolean(p));
    if (points.length === 0) {
      res.json({ success: true, data: { saved: 0 } });
      return;
    }
    const source = String(req.body?.source || '').trim().toLowerCase() === 'apk' ? 'apk' : 'web';
    const userRole = String(req.user?.role || req.dealer?.role || '').slice(0, 40) || null;
    const userName = (await resolveUserName(req)).slice(0, 255);

    const values: string[] = [];
    const replacements: Record<string, unknown> = { userId, userRole, userName, source };
    points.forEach((p, i) => {
      values.push(`(:userId, :userRole, :userName, :lat${i}, :lng${i}, :acc${i}, :source, :at${i}, :day${i})`);
      replacements[`lat${i}`] = p.latitude;
      replacements[`lng${i}`] = p.longitude;
      replacements[`acc${i}`] = p.accuracy;
      replacements[`at${i}`] = p.recordedAt.toISOString();
      replacements[`day${i}`] = istYmd(p.recordedAt);
    });
    const store = await shardFor(userId);
    await store.query(
      `INSERT INTO user_location_points
        (user_id, user_role, user_name, latitude, longitude, accuracy, source, recorded_at, day_ist)
       VALUES ${values.join(', ')}`,
      { replacements, type: QueryTypes.INSERT }
    );
    res.json({ success: true, data: { saved: points.length } });
  } catch (error) {
    logError('Could not save location points', error);
    fail(res, 500, 'LOC_500', 'Could not save location');
  }
};

type PointRow = {
  user_id: string;
  user_role: string | null;
  user_name: string | null;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  source: string | null;
  recorded_at: Date | string;
};

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** GET /api/location/admin/day?date=YYYY-MM-DD — every user's road map for that IST day (admin only). */
export const getAdminLocationDay = async (req: Request, res: Response): Promise<void> => {
  try {
    const date = String(req.query.date || '').trim() || istYmd(new Date());
    if (!DATE_RE.test(date)) {
      fail(res, 400, 'LOC_400', 'date must be YYYY-MM-DD');
      return;
    }
    const stores = await allLocationStores();
    const parts = await Promise.all(
      stores.map((store) =>
        store.query<PointRow>(
          `SELECT user_id, user_role, user_name, latitude, longitude, accuracy, source, recorded_at
             FROM user_location_points
            WHERE day_ist = :date
            ORDER BY user_id, recorded_at`,
          { replacements: { date }, type: QueryTypes.SELECT }
        )
      )
    );
    const rows = parts.length === 1 ? parts[0] : parts.flat();
    if (parts.length > 1) {
      rows.sort(
        (a, b) =>
          a.user_id.localeCompare(b.user_id) ||
          new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime()
      );
    }

    const byUser = new Map<
      string,
      {
        userId: string;
        name: string;
        role: string | null;
        sources: Set<string>;
        points: Array<{ lat: number; lng: number; accuracy: number | null; at: string }>;
        distanceKm: number;
      }
    >();
    for (const row of rows) {
      let entry = byUser.get(row.user_id);
      if (!entry) {
        entry = { userId: row.user_id, name: row.user_name || row.user_id, role: row.user_role, sources: new Set(), points: [], distanceKm: 0 };
        byUser.set(row.user_id, entry);
      }
      if (row.user_name) entry.name = row.user_name;
      if (row.source) entry.sources.add(row.source);
      const point = {
        lat: Number(row.latitude),
        lng: Number(row.longitude),
        accuracy: row.accuracy == null ? null : Number(row.accuracy),
        at: new Date(row.recorded_at).toISOString()
      };
      const prev = entry.points[entry.points.length - 1];
      // Skip noisy fixes (worse than 200 m) for distance; still keep them on the route.
      if (prev && (point.accuracy == null || point.accuracy <= 200)) {
        entry.distanceKm += haversineKm(prev, point);
      }
      entry.points.push(point);
    }

    const users = [...byUser.values()]
      .map((u) => ({
        userId: u.userId,
        name: u.name,
        role: u.role,
        sources: [...u.sources],
        pointCount: u.points.length,
        firstAt: u.points[0]?.at || null,
        lastAt: u.points[u.points.length - 1]?.at || null,
        distanceKm: Math.round(u.distanceKm * 10) / 10,
        points: u.points
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json({ success: true, data: { date, users } });
  } catch (error) {
    logError('Could not load admin location day', error);
    fail(res, 500, 'LOC_500', 'Could not load location map');
  }
};
