import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';

export type DeepcallRecording = {
  url: string;
  nodeId: string | null;
};

export type DeepcallCallDetails = {
  callAt: string | null;
  callTime: string | null;
  talkDuration: number | null;
  callDuration: number | null;
  recordings: DeepcallRecording[];
  recordingUrl: string | null;
};

const lastTenDigits = (value: unknown): string => String(value ?? '').replace(/\D/g, '').slice(-10);

const rowMobile = (row: Record<string, any>): string =>
  lastTenDigits(row.customerMobile || row.mobile || row.lead?.mobileNormalized || row.lead?.mobile);

const isDeepcallRow = (row: Record<string, any>): boolean => {
  const source = String(row.leadSource || row.lead_source || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return source === 'deepcall' || source === 'deep_call';
};

const asInt = (value: unknown): number | null => {
  const next = Number(value);
  return Number.isFinite(next) ? Math.max(0, Math.floor(next)) : null;
};

/** Talk seconds when the call was answered, otherwise last-first or call-flow duration. */
export const deepcallCallDuration = (
  talkDuration: number | null,
  lastFirst: number | null,
  callFlow: number | null
): number | null => (talkDuration && talkDuration > 0 ? talkDuration : lastFirst ?? callFlow ?? talkDuration);

/** DeepCall callTime is an IST wall clock, e.g. `2026-12-21 13:54:02`. */
export const deepcallCallAtIso = (callTime: unknown, receivedAt: unknown): string | null => {
  const raw = String(callTime ?? '').trim();
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/);
  if (match) {
    const time = match[2].length === 5 ? `${match[2]}:00` : match[2];
    const parsed = new Date(`${match[1]}T${time}+05:30`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  if (receivedAt instanceof Date && !Number.isNaN(receivedAt.getTime())) return receivedAt.toISOString();
  const received = String(receivedAt ?? '').trim();
  if (!received) return null;
  const parsed = new Date(received);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

export const deepcallRecordingsFromPayload = (payload: unknown): DeepcallRecording[] => {
  const recordings =
    payload && typeof payload === 'object' && Array.isArray((payload as { recordings?: unknown }).recordings)
      ? ((payload as { recordings: unknown[] }).recordings)
      : [];
  const out: DeepcallRecording[] = [];
  const seen = new Set<string>();
  for (const item of recordings) {
    const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : null;
    const raw = typeof item === 'string' ? item : String(row?.file || row?.url || row?.recording || '');
    const url = raw.trim();
    if (!/^https:\/\//i.test(url) || seen.has(url)) continue;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host !== 'deepcall.com' && !host.endsWith('.deepcall.com')) continue;
    } catch {
      continue;
    }
    seen.add(url);
    const nodeId = String(row?.nodeId || row?.nodeid || '').trim();
    out.push({ url, nodeId: nodeId || null });
  }
  return out;
};

const detailsFromReport = (row: {
  talk_duration?: number | null;
  last_first_duration?: number | null;
  received_at?: Date | string | null;
  payload?: Record<string, unknown> | null;
}): DeepcallCallDetails => {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const talkDuration = asInt(row.talk_duration ?? payload.talkDuration);
  const lastFirst = asInt(row.last_first_duration ?? payload.lastFirstDuration);
  const callFlow = asInt(payload.callFlowDuration);
  const callDuration = deepcallCallDuration(talkDuration, lastFirst, callFlow);
  const callTime = String(payload.callTime ?? '').trim() || null;
  const recordings = deepcallRecordingsFromPayload(payload);
  return {
    callAt: deepcallCallAtIso(callTime, row.received_at),
    callTime,
    talkDuration,
    callDuration,
    recordings,
    recordingUrl: recordings[0]?.url ?? null
  };
};

const applyDetails = (row: Record<string, any>, details: DeepcallCallDetails) => {
  row.callAt = details.callAt;
  row.call_at = details.callAt;
  row.callTime = details.callTime;
  row.call_time = details.callTime;
  row.talkDuration = details.talkDuration;
  row.talk_duration = details.talkDuration;
  row.callDuration = details.callDuration;
  row.call_duration = details.callDuration;
  row.recordings = details.recordings;
  row.recordingUrl = details.recordingUrl;
  row.recording_url = details.recordingUrl;
};

/**
 * Attach the latest DeepCall call time, duration, and recording to this dealer's DeepCall leads.
 * Recording comes from the latest report that includes one when the newest report has none.
 */
export const attachDeepcallCallDetails = async <T extends Record<string, any>>(rows: T[]): Promise<T[]> => {
  if (!rows.length) return rows;
  const targets = rows.filter((row) => isDeepcallRow(row) && rowMobile(row).length === 10);
  const lasts = Array.from(new Set(targets.map(rowMobile)));
  if (!lasts.length) return rows;

  try {
    const reports = (await sequelize.query(
      `SELECT right(regexp_replace(COALESCE(c_number, ''), '[^0-9]', '', 'g'), 10) AS last,
              talk_duration, last_first_duration, received_at, payload
       FROM deepcall_call_reports
       WHERE right(regexp_replace(COALESCE(c_number, ''), '[^0-9]', '', 'g'), 10) IN (:lasts)
       ORDER BY received_at DESC`,
      { replacements: { lasts }, type: QueryTypes.SELECT }
    )) as Array<{
      last?: string;
      talk_duration?: number | null;
      last_first_duration?: number | null;
      received_at?: Date | string | null;
      payload?: Record<string, unknown> | null;
    }>;

    const latest = new Map<string, DeepcallCallDetails>();
    const recording = new Map<string, DeepcallRecording[]>();
    for (const report of reports) {
      const last = String(report.last || '');
      if (last.length !== 10) continue;
      const details = detailsFromReport(report);
      if (!latest.has(last)) latest.set(last, details);
      if (!recording.has(last) && details.recordings.length) recording.set(last, details.recordings);
    }

    for (const row of targets) {
      const details = latest.get(rowMobile(row));
      if (!details) continue;
      const recordings = details.recordings.length ? details.recordings : recording.get(rowMobile(row)) || [];
      applyDetails(row, {
        ...details,
        recordings,
        recordingUrl: recordings[0]?.url ?? null
      });
    }
  } catch {
    return rows;
  }
  return rows;
};
